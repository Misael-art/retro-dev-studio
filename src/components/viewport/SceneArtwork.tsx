import { useEffect, useId, useMemo, useState } from "react";
import type { Entity, Scene, TilePriorityRegion } from "../../core/ipc/sceneService";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { resolvedTilemapPlanes, tilePriorityBands } from "../../core/sceneComposition";
import { megadriveArtworkRank, sceneArtworkEntities } from "../../core/sceneWorldModel";
import type { StudioVideoTarget } from "../../core/studioVideoMode";
import { getTilemapArtwork, loadSceneArtworkAsset, SCENE_ARTWORK_MAX_PIXELS, type ViewportAssetCacheEntry } from "./sceneArtworkRenderer";

type ArtworkImage = {
  entity: Entity;
  width: number;
  height: number;
  href: string;
  rank?: number;
  band?: TilePriorityRegion[];
};

/** Read-only artwork: the same decoder/cells as ViewportPanel, without editor gizmos. */
export default function SceneArtwork({ scene, project, target, probe, camera, scroll }: {
  scene: Scene; project: string; target: StudioVideoTarget; probe?: { id: string; x: number; y: number };
  scroll?: {
    entityId: string; width: number; planeWidth: number; planeHeight: number;
    columns: { left: number; width: number; y: number }[];
    y: number; bands: { top: number; height: number; x: number }[];
  };
  camera?: { x: number; y: number; ratios: { entity_id: string; ratio_x: number; ratio_y: number }[] };
}) {
  const [assets, setAssets] = useState<Record<string, ViewportAssetCacheEntry>>({});
  const artworkId = useId();
  useEffect(() => {
    let current = true;
    setAssets({});
    const paths = [...new Set(scene.entities.flatMap(e => e.components.tilemap?.tileset ?? e.components.sprite?.asset ?? []))];
    if (project) void Promise.all(paths.map(async path => {
      try { return [path, await loadSceneArtworkAsset(project, path)] as const; }
      catch { return [path, { status: "error" as const }] as const; }
    })).then(entries => { if (current) setAssets(Object.fromEntries(entries)); });
    return () => { current = false; };
  }, [project, scene]);
  const images = useMemo(() => {
    const planes = new Map(resolvedTilemapPlanes(scene.entities).map(({ entityId, plane }) => [entityId, plane]));
    const entries = sceneArtworkEntities(scene, target).flatMap<ArtworkImage>(entity => {
      const tilemap = entity.components.tilemap, sprite = entity.components.sprite;
      if (!tilemap && !sprite) return [];
      const asset = assets[tilemap?.tileset ?? sprite!.asset];
      const width = tilemap ? tilemap.map_width * 8 : sprite!.frame_width;
      const height = tilemap ? tilemap.map_height * 8 : sprite!.frame_height;
      if (!asset?.source || width < 1 || height < 1 || width * height > SCENE_ARTWORK_MAX_PIXELS) return [{ entity, width, height, href: "" }];
      if (tilemap) {
        const image = { entity, width, height, href: getTilemapArtwork(asset, tilemap)?.toDataURL() ?? "" };
        const plane = planes.get(entity.entity_id);
        if (target !== "megadrive") return [image];
        const bands = tilePriorityBands(tilemap);
        if (!bands || !image.href) return [{ ...image, rank: megadriveArtworkRank("tilemap", Boolean(tilemap.priority), plane) }];
        return [false, true].flatMap((high) => {
          const band = high ? bands.high : bands.low;
          return band.length ? [{ ...image, rank: megadriveArtworkRank("tilemap", high, plane), band }] : [];
        });
      }
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return [{ entity, width, height, href: "" }];
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(asset.source, 0, 0, Math.min(width, asset.width ?? width), Math.min(height, asset.height ?? height), 0, 0, width, height);
      return [{ entity, width, height, href: canvas.toDataURL(), rank: megadriveArtworkRank("sprite", sprite?.priority !== "background") }];
    });
    return target === "megadrive" ? entries.sort((left, right) => (left.rank ?? -1) - (right.rank ?? -1)) : entries;
  }, [scene, assets, target]);
  return <g aria-label="Arte da cena · primeiro quadro dos personagens">
    {images.map(({ entity, width, height, href, band, rank }, index) => {
      const hidden = scene.layers?.some(l => !l.visible && l.entity_ids.includes(entity.entity_id));
      if (hidden) return null;
      const position = probe?.id === entity.entity_id ? probe : entity.transform;
      const ratio = camera?.ratios.find(r => r.entity_id === entity.entity_id);
      const x = position.x + (camera && ratio ? camera.x * (100 - ratio.ratio_x) / 100 : 0);
      const y = position.y + (camera && ratio ? camera.y * (100 - ratio.ratio_y) / 100 : 0);
      const clip = `${artworkId}-${index}`;
      const image = href && <>
        {band ? <clipPath id={clip}>
          {band.map((area) => <rect key={`${area.x}:${area.y}`} x={area.x * 8} y={area.y * 8} width={area.width * 8} height={area.height * 8} />)}
        </clipPath> : null}
        <image href={href} width={width} height={height} preserveAspectRatio="none" clipPath={band ? `url(#${clip})` : undefined} style={{ imageRendering: "pixelated" }}><title>{getEntityDisplayName(entity)}</title></image>
      </>;
      const key = entity.entity_id + ":" + (rank ?? "default");
      if (href && scroll?.entityId === entity.entity_id && entity.components.tilemap) {
        // Repeat the painted map up to the VDP plane boundary, then wrap the plane.
        // Each strip clips the same image, retaining its original priority pass.
        const tile = clip + "-tile", plane = clip + "-plane";
        const { planeWidth, planeHeight } = scroll;
        const columns = scroll.columns.length ? scroll.columns : [{ left: 0, width: scroll.width, y: 0 }];
        return <g key={key} data-scroll-entity={entity.entity_id}>
          <defs>
            <pattern id={tile} patternUnits="userSpaceOnUse" width={width} height={height}>
              {image}
            </pattern>
            <pattern id={plane} patternUnits="userSpaceOnUse" width={planeWidth} height={planeHeight}>
              <rect width={x || y ? width : planeWidth} height={x || y ? height : planeHeight}
                fill={"url(#" + tile + ")"} transform={`translate(${x} ${y})`} />
            </pattern>
          </defs>
          {scroll.bands.flatMap(band => columns.map(column => (
            <svg key={band.top + ":" + column.left} x={column.left} y={band.top} width={column.width} height={band.height} overflow="hidden">
              <rect x={-planeWidth} y={-planeHeight} width={scroll.width + 2 * planeWidth}
                height={band.height + 2 * planeHeight} fill={"url(#" + plane + ")"}
                transform={`translate(${(band.x - column.left) % planeWidth} ${(scroll.y + column.y - band.top) % planeHeight})`} />
            </svg>
          )))}
        </g>;
      }
      return href ? <g key={key} transform={`translate(${x} ${y})`}>{image}</g>
        : <g key={entity.entity_id}><rect x={x} y={y} width={width} height={height} fill="none" stroke="currentColor" strokeDasharray="2 2"/><text x={x + 2} y={y + 12} fontSize="10" fill="currentColor">{getEntityDisplayName(entity)} · {["loaded","error","missing"].includes(assets[entity.components.tilemap?.tileset ?? entity.components.sprite!.asset]?.status ?? "loading") ? "imagem indisponível nesta prévia; veja no editor" : "carregando arte"}</text></g>;
    })}
  </g>;
}
