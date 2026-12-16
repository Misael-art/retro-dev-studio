import { decodePpm } from "../../core/ppmImage";
import { terrainFromBrush, tilemapEraseCell, tilemapPatternHeight, tileStampFromAtlas, TILEMAP_CELL_EMPTY, TILESET_UPDATED_EVENT, type TilesetUpdate } from "../../core/tilemapCells";
import { countTilemapReferences } from "../../core/tilemapPixelEditing";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEditorStore } from "../../core/store/editorStore";
import {
  listProjectAssets,
  readProjectAssetBytes,
  type ProjectAssetEntry,
} from "../../core/ipc/toolsService";
import { resolveProjectAssetPath } from "../../core/pathUtils";
import type { ActiveBrush, EditorMode, TilePaintTool } from "../../core/store/editorStore";
import Icon, { type IconName } from "../common/Icon";
import TileSeamPreview from "./TileSeamPreview";

// ── Types ─────────────────────────────────────────────────────────────────────

type PaletteCategory = "sprites" | "tilemaps" | "audio" | "prefabs" | "other";

interface PaletteCategoryItem {
  id: string;
  label: string;
  category: PaletteCategory;
  assetPath: string;
  absolutePath: string;
  paintable: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function inferCategory(asset: ProjectAssetEntry): PaletteCategory {
  const normalized = asset.relative_path.replace(/\\/g, "/").toLowerCase();
  if (/^(assets\/)?sprites\//.test(normalized) && asset.kind === "image") return "sprites";
  if (/^(assets\/)?tilesets?\//.test(normalized)) return "tilemaps";
  if (/^(assets\/)?audio\//.test(normalized) || asset.kind === "audio") return "audio";
  if (/^prefabs?\//.test(normalized) || normalized.endsWith(".json")) return "prefabs";
  if (asset.kind === "image") return "sprites";
  return "other";
}

function displayLabel(relativePath: string): string {
  return relativePath
    .replace(/\\/g, "/")
    .replace(/^.*\//, "")
    .replace(/\.[a-z0-9]+$/i, "");
}

const CATEGORY_META: Record<PaletteCategory, { label: string; icon: string }> = {
  sprites: { label: "Sprites", icon: "\ud83d\uddbc\ufe0f" },
  tilemaps: { label: "Tilemaps", icon: "\ud83d\uddfa\ufe0f" },
  audio: { label: "Audio", icon: "\ud83d\udd0a" },
  prefabs: { label: "Prefabs", icon: "\ud83d\udce6" },
  other: { label: "Outros", icon: "\ud83d\udcc4" },
};

const CATEGORY_ORDER: PaletteCategory[] = ["sprites", "prefabs", "tilemaps", "audio", "other"];

// ── Components ────────────────────────────────────────────────────────────────

function PaletteItem({
  item,
  isActive,
  onSelect,
}: {
  item: PaletteCategoryItem;
  isActive: boolean;
  onSelect: () => void;
}) {
  const thumbnailUrl =
    item.category === "sprites" ? convertFileSrc(item.absolutePath) : null;

  return (
    <button
      onClick={onSelect}
      disabled={!item.paintable}
      className={`group/card relative flex flex-col items-center gap-1 p-1.5 rounded border transition-all ${
        isActive
          ? "bg-[#89b4fa]/20 border-[#89b4fa]"
          : item.paintable
            ? "bg-[#181825] border-[#313244] hover:border-[#45475a]"
            : "bg-[#181825] border-[#313244] opacity-50 cursor-not-allowed"
      }`}
    >
      <div
        className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-black/20 ${
          isActive ? "ring-1 ring-[#89b4fa]" : ""
        }`}
      >
        {thumbnailUrl ? (
          <img
            src={thumbnailUrl}
            alt={item.label}
            className="h-8 w-8 object-contain"
            style={{ imageRendering: "pixelated" }}
          />
        ) : (
          <span className={`text-base ${isActive ? "text-[#89b4fa]" : "text-[#7f849c]"}`}>
            {CATEGORY_META[item.category].icon}
          </span>
        )}
      </div>
      <span
        className={`min-w-0 w-full truncate text-center text-[9px] ${
          isActive ? "text-[#cdd6f4] font-semibold" : "text-[#a6adc8]"
        }`}
      >
        {item.label}
      </span>
      <div className="pointer-events-none absolute left-1/2 top-full z-10 mt-1 max-w-48 -translate-x-1/2 rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-[9px] text-[#a6adc8] opacity-0 shadow-lg transition-opacity duration-150 group-hover/card:opacity-100">
        {item.paintable ? `Clique para selecionar: ${item.assetPath}` : `${item.assetPath} (não pintável)`}
      </div>
    </button>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

// ── TilePalette (apenas quando entidade-tilemap está selecionada) ─────────────

const TILE_TOOL_META: Record<TilePaintTool, { label: string; icon: IconName; hint: string }> = {
  pencil: { label: "Lápis", icon: "brush", hint: "Pintar célula" },
  eraser: { label: "Restaurar base", icon: "eraser", hint: "Mostra o mapa-base nesta célula" },
  picker: { label: "Conta-gotas", icon: "color-picker", hint: "Capturar tile no mapa" },
  rect: { label: "Retângulo", icon: "crop", hint: "Preencher retângulo" },
  fill: { label: "Balde", icon: "fill-color", hint: "Preencher região contígua" },
  stamp: { label: "Carimbo", icon: "layers", hint: "Selecione um tile e use Shift+clique no canto oposto para montar o carimbo" },
  terrain: { label: "Terreno automático", icon: "tilemap", hint: "Pintar e recalcular as bordas da família nas células vizinhas" },
  "terrain-erase": { label: "Remover terreno", icon: "eraser", hint: "Restaurar células da família e recalcular suas bordas" },
};

const TILE_TOOL_ORDER: TilePaintTool[] = ["pencil", "eraser", "picker", "rect", "fill", "stamp", "terrain", "terrain-erase"];
type CellTool = "pencil" | "eraser" | "picker" | "rect" | "fill";

export function TilemapToolButtons({ pixels, packed, current, blocked, onChoose }: {
  pixels: boolean;
  packed: boolean;
  current?: TilePaintTool;
  blocked?: string;
  onChoose: (tool: CellTool) => void;
}) {
  const tools: CellTool[] = pixels ? ["pencil", "eraser", "picker"] : ["pencil", "eraser", "picker", "rect", "fill"];
  return <div className="rds-canvas-tool-buttons" role="group" aria-label={pixels ? "Pixels do mapa" : "Células do mapa"}>
    <span className="px-1 text-[11px] font-semibold">{pixels ? "Pixels" : "Células"}</span>
    {tools.map(tool => {
      const meta = TILE_TOOL_META[tool];
      const label = tool === "pencil" ? "Lápis (B)" : tool === "eraser"
        ? pixels ? "Borracha (E)" : packed ? "Apagar tile (E)" : "Restaurar base (E)"
        : tool === "picker" && pixels ? "Amostrar cor" : meta.label;
      const hint = blocked ?? (pixels ? `${label} · pixels do mapa` : packed && tool === "eraser" ? "Deixar a célula vazia" : meta.hint);
      const id = tool === "pencil" ? "paint" : tool === "eraser" ? "erase" : `tile-${tool}`;
      return <button type="button" key={tool} data-testid={`viewport-tool-${id}`} data-map-tool={tool}
        aria-pressed={current === tool} aria-disabled={blocked ? true : undefined}
        title={hint} data-tool-hint={hint} className="inline-flex items-center gap-1 aria-disabled:opacity-60"
        onClick={() => { if (!blocked) onChoose(tool); }}>
        <Icon name={meta.icon} size={15} /><span>{label}</span>
        {blocked && <span className="sr-only"> — {blocked}</span>}
      </button>;
    })}
  </div>;
}

const pageSize = 96;

function downloadTilemapFile(name: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TilePalette({
  projectDir,
  tilesetAbsolutePath,
  tilesetRelativePath,
  tileSize,
  tilemapEntityId,
}: {
  projectDir: string;
  tilesetAbsolutePath: string;
  /** Caminho relativo ao projeto (gravado no tilemap) — repassado ao brush para tracabilidade. */
  tilesetRelativePath: string;
  tileSize: number;
  tilemapEntityId: string;
}) {
  const activeBrush = useEditorStore((s) => s.activeBrush);
  const setEditorMode = useEditorStore((s) => s.setEditorMode);
  const editorMode = useEditorStore((s) => s.editorMode);
  const tilePaintTool = useEditorStore((s) => s.tilePaintTool);
  const setTilePaintTool = useEditorStore((s) => s.setTilePaintTool);
  const activateTilemapTool = useEditorStore((s) => s.activateTilemapTool);
  const stamp = useEditorStore((s) => s.tileStampPattern);
  const setStamp = useEditorStore((s) => s.setTileStampPattern);
  const setActiveTilemapId = useEditorStore((s) => s.setActiveTilemapId);
  const activeTilemapId = useEditorStore((s) => s.activeTilemapId);
  const map = useEditorStore((s) => s.activeScene?.entities.find((item) => item.entity_id === tilemapEntityId)?.components.tilemap);
  const scenePath = useEditorStore((s) => s.activeScenePath);
  const target = useEditorStore((s) => s.activeTarget);
  const [terrainMessage, setTerrainMessage] = useState("");
  const [showSeam, setShowSeam] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [onlyUsed, setOnlyUsed] = useState(false);
  const paletteGrid = useRef<HTMLDivElement>(null);

  const url = useMemo(() => convertFileSrc(tilesetAbsolutePath), [tilesetAbsolutePath]);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [tileImageUrl, setTileImageUrl] = useState("");
  const [tilesetVersion, setTilesetVersion] = useState(0);

  useEffect(() => {
    const refresh = (event: Event) => {
      const { project, tileset } = (event as CustomEvent<TilesetUpdate>).detail;
      if (project === projectDir && tileset === tilesetRelativePath) setTilesetVersion(version => version + 1);
    };
    window.addEventListener(TILESET_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(TILESET_UPDATED_EVENT, refresh);
  }, [projectDir, tilesetRelativePath]);

  useEffect(() => {
    if (!url) {
      setDims(null);
      setTileImageUrl("");
      return;
    }

    let cancelled = false;
    setDims(null);
    setTileImageUrl("");

    if (tilesetAbsolutePath.toLowerCase().endsWith(".ppm")) {
      void readProjectAssetBytes(projectDir, tilesetRelativePath)
        .then((bytes) => Uint8Array.from(bytes).buffer)
        .then((content) => {
          const imageData = decodePpm(content);
          if (!imageData) throw new Error("PPM P3 invalido");

          const canvas = document.createElement("canvas");
          canvas.width = imageData.width;
          canvas.height = imageData.height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Canvas indisponivel");
          context.putImageData(imageData, 0, 0);

          if (!cancelled) {
            setDims({ w: imageData.width, h: imageData.height });
            setTileImageUrl(canvas.toDataURL("image/png"));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setDims(null);
            setTileImageUrl("");
          }
        });

      return () => {
        cancelled = true;
      };
    }

    void readProjectAssetBytes(projectDir, tilesetRelativePath)
      .then((bytes) => new Blob([Uint8Array.from(bytes)]))
      .then(async (blob) => {
        if (typeof createImageBitmap === "function") {
          const bitmap = await createImageBitmap(blob);
          const canvas = document.createElement("canvas");
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Canvas indisponivel");
          context.drawImage(bitmap, 0, 0);
          bitmap.close?.();
          return {
            width: canvas.width,
            height: canvas.height,
            dataUrl: canvas.toDataURL("image/png"),
          };
        }

        if (typeof URL.createObjectURL !== "function") throw new Error("URL indisponivel");
        const objectUrl = URL.createObjectURL(blob);
        try {
          const image = await new Promise<HTMLImageElement>((resolve, reject) => {
            const element = new Image();
            element.onload = () => resolve(element);
            element.onerror = () => reject(new Error("Decode de imagem falhou"));
            element.src = objectUrl;
          });
          const canvas = document.createElement("canvas");
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Canvas indisponivel");
          context.drawImage(image, 0, 0);
          return {
            width: canvas.width,
            height: canvas.height,
            dataUrl: canvas.toDataURL("image/png"),
          };
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      })
      .then((image) => {
        if (!cancelled) {
          setDims({ w: image.width, h: image.height });
          setTileImageUrl(image.dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDims(null);
          setTileImageUrl("");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [projectDir, tilesetAbsolutePath, tilesetRelativePath, tilesetVersion, url]);

  const patternHeight = tilemapPatternHeight(map) === 16 ? 16 : tileSize;
  const grid = useMemo(() => {
    if (!dims || tileSize <= 0) return null;
    const cols = Math.max(0, Math.floor(dims.w / tileSize));
    const rows = Math.max(0, Math.floor(dims.h / patternHeight));
    if (cols === 0 || rows === 0) return null;
    return { cols, rows };
  }, [dims, tileSize, patternHeight]);
  const counts = useMemo(() => map && grid ? countTilemapReferences(map, grid.cols, grid.rows) : new Map<number, number>(), [map, grid]);
  const usedIds = useMemo(() => [...counts.keys()].sort((a, b) => a - b), [counts]);
  const slots = (grid?.cols ?? 0) * (grid?.rows ?? 0);
  const length = onlyUsed ? usedIds.length : slots;
  const pageCount = Math.max(1, Math.ceil(length / pageSize));
  const page = Math.min(pageCount - 1, pageIndex);
  const pageStart = page * pageSize;
  const tileIds = onlyUsed ? usedIds.slice(pageStart, pageStart + pageSize)
    : Array.from({ length: Math.min(pageSize, length - pageStart) }, (_, index) => pageStart + index + 1);

  function handlePickTile(tileIndex: number) {
    activateTilemapTool(tilemapEntityId, useEditorStore.getState().tilePaintTool, {
      tileIndex, tilesetTileCount: grid ? grid.cols * grid.rows : undefined,
    }, tileSize);
  }

  const activeTileIndex =
    activeBrush?.kind === "tile" && activeBrush.assetPath === tilesetRelativePath ? (activeBrush.tileIndex ?? 0) : null;

  const lockedToThisTilemap =
    activeTilemapId === tilemapEntityId && activeBrush?.kind === "tile";
  const terrainMode = tilePaintTool === "terrain" || tilePaintTool === "terrain-erase";
  const packedMap = tilemapEraseCell(tilesetRelativePath) === TILEMAP_CELL_EMPTY;
  const terrain = tileSize === 8 && activeBrush?.assetPath === tilesetRelativePath
    ? terrainFromBrush(activeBrush, tilePaintTool === "terrain-erase") : null;

  return (
    <div className="shrink-0 border-b border-[#313244] px-3 py-2">
      <div className="flex items-center justify-between">
        <h4 className="text-[10px] font-bold text-[#7f849c] uppercase tracking-wider">
          Biblioteca de tiles
        </h4>
        {lockedToThisTilemap && (
          <span className="rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-1 py-0.5 text-[8px] font-mono text-[#a6e3a1]">
            ATIVO
          </span>
        )}
      </div>

      {/* Tool toolbar (full labels) */}
      <div className="mt-2 flex flex-wrap gap-1">
        {TILE_TOOL_ORDER.map((tool) => {
          const meta = packedMap && tool === "eraser"
            ? { ...TILE_TOOL_META.eraser, label: "Apagar tile", hint: "Deixa a célula vazia" }
            : TILE_TOOL_META[tool];
          const isActive = tilePaintTool === tool;
          return (
            <button
              key={tool}
              type="button"
              data-testid={`tile-tool-${tool}`}
              aria-pressed={isActive && editorMode === "paint"}
              title={meta.hint}
              onClick={() => {
                if (tool.startsWith("terrain") && (activeBrush?.assetPath !== tilesetRelativePath || !activeBrush.tilesetTileCount)) {
                  handlePickTile(activeBrush?.assetPath === tilesetRelativePath ? (activeBrush.tileIndex ?? 1) : 1);
                }
                setTerrainMessage("");
                if (tool === "stamp" && !stamp) {
                  setTerrainMessage("Clique no primeiro tile. Use Shift+clique no canto oposto para selecionar o carimbo.");
                  return;
                }
                activateTilemapTool(tilemapEntityId, tool, undefined, tileSize);
              }}
              className={`inline-flex flex-1 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-1 text-[10px] transition-colors ${
                isActive && editorMode === "paint"
                  ? "bg-[#89b4fa]/20 border-[#89b4fa] text-[#89b4fa]"
                  : "border-[#313244] bg-[#181825] text-[#a6adc8] hover:border-[#45475a]"
              }`}
            >
              <Icon name={meta.icon} size={13} /> {meta.label}
            </button>
          );
        })}
        <button
          type="button"
          data-testid="tile-tool-collision"
          aria-pressed={editorMode === "collision"}
          title="Colisão: clique esquerdo marca a célula como sólida, clique direito libera. Tecla C."
          onClick={() => {
            setActiveTilemapId(tilemapEntityId);
            setEditorMode("collision");
          }}
          className={`flex-1 whitespace-nowrap rounded border px-1.5 py-1 text-[10px] transition-colors ${
            editorMode === "collision"
              ? "bg-[#f38ba8]/20 border-[#f38ba8] text-[#f38ba8]"
              : "border-[#313244] bg-[#181825] text-[#a6adc8] hover:border-[#45475a]"
          }`}
        >
          <Icon name="collision" size={13} className="mr-1 inline" /> Colisão
        </button>
      </div>
      {tilePaintTool === "stamp" && stamp && <p className="mt-1 text-[10px]">Carimbo {stamp.width} × {stamp.height} · clique no mapa</p>}
      {!terrainMode && terrainMessage && <p role="status" className="mt-1 text-[10px]">{terrainMessage}</p>}
      {editorMode === "collision" && (
        <p data-testid="tile-collision-hint" className="mt-1 text-[10px] text-[#f38ba8]">
          Colisão: esquerdo = sólido · direito = livre (o personagem para nas laterais e pousa em cima).
        </p>
      )}

      {/* Status readout */}
      <div className="mt-2 flex items-center justify-between text-[9px] text-[#7f849c]">
        <span>
          Tile ativo:{" "}
          <span className="font-mono text-[#cdd6f4]">
            #{activeTileIndex ?? "—"}
          </span>
        </span>
        <span>
          Tool:{" "}
          <span className="font-mono uppercase text-[#89b4fa]">
            {packedMap && tilePaintTool === "eraser" ? "Apagar tile" : TILE_TOOL_META[tilePaintTool].label}
          </span>
        </span>
      </div>

      {terrainMode && <div className="mt-2 grid gap-1 rounded border border-[var(--rds-border-subtle)] p-2 text-[10px]">
        {terrain ? <p>Família #{terrain.firstTile} a #{terrain.firstTile + 15}. Use 16 tiles consecutivos em ordem de máscara. Norte vale 1, leste 2, sul 4 e oeste 8. As células vizinhas da mesma família acompanham o traço.</p>
          : <p>Escolha o primeiro de 16 tiles consecutivos de 8 × 8.</p>}
        {terrain && map && <form data-testid="tile-terrain-position" className="flex flex-wrap gap-2" onSubmit={async (event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const state = useEditorStore.getState();
          if (state.activeProjectDir !== projectDir || state.pendingHistorySnapshot) return;
          state.beginHistoryCapture();
          state.paintTilemapCell(tilemapEntityId, Number(values.get("column")), Number(values.get("row")), terrain.firstTile, terrain);
          if (useEditorStore.getState().sceneRevision === state.sceneRevision) {
            state.cancelHistoryCapture();
            setTerrainMessage("Nenhuma célula mudou.");
            return;
          }
          state.commitHistoryCapture();
          try {
            setTerrainMessage(await persistActiveScene(projectDir, "Terreno") ? "Terreno salvo." : "A alteração está na cena. Use Salvar para gravá-la.");
          } catch {
            setTerrainMessage("A alteração está na cena. Use Salvar para gravá-la.");
          }
        }}>
          <label>Coluna <input name="column" type="number" required min={0} max={map.map_width - 1} defaultValue={0} className="w-12 rounded bg-[#11111b]" /></label>
          <label>Linha <input name="row" type="number" required min={0} max={map.map_height - 1} defaultValue={0} className="w-12 rounded bg-[#11111b]" /></label>
          <button type="submit" className="rounded border border-[var(--rds-action-primary)] px-1">{terrain.remove ? "Remover na célula" : "Pintar na célula"}</button>
        </form>}
        {terrainMessage && <p role="status">{terrainMessage}</p>}
      </div>}

      {target === "megadrive" && tileSize === 8 && map && <details data-testid="tile-seam-preview"
        className="mt-2 rounded border border-[var(--rds-border-subtle)] p-2 text-[10px]"
        onToggle={(event) => setShowSeam(event.currentTarget.open)}>
        <summary className="cursor-pointer font-semibold">Prévia de emenda <span className="text-[var(--rds-text-secondary)]">Experimental</span></summary>
        {showSeam && (patternHeight === 16 ? <p>A análise de emendas está disponível para tiles de 8 × 8.</p>
          : <TileSeamPreview key={JSON.stringify([projectDir, scenePath, tilemapEntityId, map.tileset, map.map_width, map.map_height])}
          project={projectDir} entityId={tilemapEntityId} map={map} tileCount={grid ? grid.cols * grid.rows : 0}
          onLocate={(index) => {
            setOnlyUsed(false);
            setPageIndex(Math.floor((index - 1) / pageSize));
            requestAnimationFrame(() => paletteGrid.current?.querySelector<HTMLButtonElement>(`[data-testid="tile-palette-${index}"]`)?.focus());
          }} />)}
      </details>}

      {grid ? (
        <>
          <div className="mt-2 flex flex-wrap justify-between gap-1 text-[10px]">
            <label className="flex items-center gap-1"><input type="checkbox" checked={onlyUsed} onChange={event => { setOnlyUsed(event.currentTarget.checked); setPageIndex(0); }} /> Em uso</label>
            {pageCount > 1 && <div className="flex gap-1" aria-label="Páginas da biblioteca">
              <button type="button" aria-label="Página anterior" disabled={page === 0} onClick={() => setPageIndex(page - 1)}>‹</button>
              <span>{page + 1}/{pageCount}</span>
              <button type="button" aria-label="Próxima página" disabled={page + 1 === pageCount} onClick={() => setPageIndex(page + 1)}>›</button>
            </div>}
          </div>
          <div
          ref={paletteGrid}
          className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1 rounded border border-[#313244] p-1"
        >
          {/* Célula explicitamente vazia (diferente de "Restaurar base") */}
          <button
            type="button"
            data-testid="tile-palette-empty"
            aria-label="Célula vazia"
            title="Célula vazia: apaga o tile nesta posição (na ROM vira tile em branco). Para voltar ao mapa-base use Restaurar base."
            onClick={() => { setStamp(null); setTilePaintTool("pencil"); handlePickTile(TILEMAP_CELL_EMPTY); }}
            className={`aspect-square bg-[#313244]/40 hover:bg-[#f38ba8]/20 transition-colors ${
              activeTileIndex === TILEMAP_CELL_EMPTY ? "ring-2 ring-inset ring-[#f38ba8]" : ""
            }`}
          >
            <span className="text-[7px] text-[#45475a]">×</span>
          </button>
          {tileIds.map((tileIndex) => {
            const atlasIdx = tileIndex - 1;
            const col = atlasIdx % grid.cols;
            const row = Math.floor(atlasIdx / grid.cols);
            return (
              <button
                key={tileIndex}
                type="button"
                data-testid={`tile-palette-${tileIndex}`}
                title={`Tile #${tileIndex} · ${counts.get(tileIndex) ?? 0} usos neste mapa. Shift+clique para criar carimbo.`}
                aria-label={`Tile ${tileIndex}, ${counts.get(tileIndex) ?? 0} usos`}
                aria-pressed={tileIndex === activeTileIndex || (tilePaintTool === "stamp" && stamp?.cells.includes(tileIndex))}
                onClick={event => {
                  if (event.shiftKey && activeTileIndex) {
                    const pattern = tileStampFromAtlas(activeTileIndex, tileIndex, grid.cols);
                    if (!pattern) { setTerrainMessage("Escolha dois tiles válidos. O carimbo aceita até 256 células."); return; }
                    setStamp(pattern);
                    setTilePaintTool("stamp");
                  } else {
                    setStamp(null);
                    if (tilePaintTool === "stamp") setTilePaintTool("pencil");
                  }
                  setTerrainMessage("");
                  handlePickTile(tileIndex);
                }}
                className={`overflow-hidden rounded text-[9px] aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-[#89b4fa] ${
                  activeTileIndex === tileIndex
                    ? "ring-2 ring-inset ring-[#89b4fa]"
                    : ""
                }`}
              >
                <span aria-hidden="true" className="block" style={{
                  aspectRatio: tileSize / patternHeight,
                  backgroundImage: `url(${tileImageUrl})`,
                  backgroundSize: `${grid.cols * 100}% ${grid.rows * 100}%`,
                  backgroundPosition: `${(col * 100) / Math.max(1, grid.cols - 1)}% ${
                    (row * 100) / Math.max(1, grid.rows - 1)
                  }%`,
                  backgroundRepeat: "no-repeat",
                  imageRendering: "pixelated",
                }} />
                <span aria-hidden="true" className="block truncate text-center">{tileIndex} · {counts.get(tileIndex) ?? 0}</span>
              </button>
            );
          })}
          </div>
        </>
      ) : (
        <p className="mt-2 text-[9px] text-[#45475a]">
          Carregando tileset ou dimensões incompatíveis com tiles de {tileSize} × {patternHeight} px.
        </p>
      )}
      {map && <details className="mt-2 rounded border border-[var(--rds-border-subtle)] p-2 text-[10px]">
        <summary className="cursor-pointer font-semibold">Exportar</summary>
        <div className="mt-1 flex flex-wrap gap-2">
          {tilesetRelativePath.toLowerCase().endsWith(".png") && <button type="button" onClick={async () => {
            try {
              const bytes = await readProjectAssetBytes(projectDir, tilesetRelativePath);
              downloadTilemapFile(tilesetRelativePath.split("/").pop() ?? "tileset.png", new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
            } catch { setTerrainMessage("O PNG do tileset não pôde ser exportado."); }
          }}>Tileset PNG</button>}
          <button type="button" onClick={() => {
            const scene = useEditorStore.getState().activeScene;
            const data = { schema: "retrodev.tilemap/v1", tile_size: 8, tile_order: "row-major", base_cell: 0,
              empty_cell: TILEMAP_CELL_EMPTY, ...map, collision_map: scene?.collision_map ?? null };
            downloadTilemapFile("mapa.json", new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
          }}>Mapa JSON</button>
          <button type="button" title="Exporta a matriz de índices. Use o JSON para exportar metadados, prioridade e colisão." onClick={() => {
            const rows = Array.from({ length: map.map_height }, (_, y) =>
              Array.from({ length: map.map_width }, (_, x) => map.cells?.[y * map.map_width + x] ?? 0).join(","));
            downloadTilemapFile("mapa.csv", new Blob([rows.join("\n") + "\n"], { type: "text/csv" }));
          }}>Mapa CSV</button>
        </div>
      </details>}
    </div>
  );
}

export default function ContextualPalette() {
  const activeProjectDir = useEditorStore((s) => s.activeProjectDir);
  const activeViewportTab = useEditorStore((s) => s.activeViewportTab);
  const activeBrush = useEditorStore((s) => s.activeBrush);
  const editorMode = useEditorStore((s) => s.editorMode);
  const setActiveBrush = useEditorStore((s) => s.setActiveBrush);
  const setEditorMode = useEditorStore((s) => s.setEditorMode);
  const activeScene = useEditorStore((s) => s.activeScene);
  const selectedEntityId = useEditorStore((s) => s.selectedEntityId);
  const tilePaintSize = useEditorStore((s) => s.tilePaintSize);

  const isSceneTab = activeViewportTab === "scene";

  const [assets, setAssets] = useState<ProjectAssetEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<Set<PaletteCategory>>(new Set());

  useEffect(() => {
    if (!activeProjectDir) {
      setAssets([]);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);

    void listProjectAssets(activeProjectDir)
      .then((result) => {
        if (!cancelled) {
          setAssets(result);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeProjectDir]);

  // Resolve a tilemap selecionada (se houver) e o asset do tileset
  const selectedTilemap = useMemo(() => {
    if (!selectedEntityId || !activeScene) return null;
    const entity = activeScene.entities.find((e) => e.entity_id === selectedEntityId);
    const tm = entity?.components?.tilemap;
    if (!entity || !tm) return null;
    return { entity, tileset: tm.tileset };
  }, [activeScene, selectedEntityId]);

  const selectedTilesetAsset = useMemo(() => {
    if (!selectedTilemap) return null;
    return assets.find((a) => a.relative_path === selectedTilemap.tileset) ?? null;
  }, [assets, selectedTilemap]);

  const resolvedTilesetAbsolutePath = useMemo(() => {
    if (!selectedTilemap) return "";
    if (selectedTilesetAsset?.absolute_path) {
      return selectedTilesetAsset.absolute_path;
    }
    if (!activeProjectDir) {
      return "";
    }
    return resolveProjectAssetPath(activeProjectDir, selectedTilemap.tileset);
  }, [activeProjectDir, selectedTilemap, selectedTilesetAsset]);

  const groupedItems = useMemo(() => {
    const groups = new Map<PaletteCategory, PaletteCategoryItem[]>();

    for (const asset of assets) {
      const category = inferCategory(asset);
      const paintable = category === "sprites" || category === "prefabs";
      const item: PaletteCategoryItem = {
        id: asset.relative_path,
        label: displayLabel(asset.relative_path),
        category,
        assetPath: asset.relative_path,
        absolutePath: asset.absolute_path,
        paintable,
      };
      const bucket = groups.get(category) ?? [];
      bucket.push(item);
      groups.set(category, bucket);
    }

    return groups;
  }, [assets]);

  function handleSelect(item: PaletteCategoryItem) {
    if (!item.paintable) return;

    const brush: ActiveBrush = {
      kind: "prefab",
      id: item.id,
      assetPath: item.assetPath,
    };
    setActiveBrush(brush);
    setEditorMode("paint");
  }

  function handleClearBrush() {
    setActiveBrush(null);
    setEditorMode("select");
  }

  function toggleCategory(cat: PaletteCategory) {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  }

  const modeLabel: Record<EditorMode, string> = {
    path: "Trajeto",
    select: "Sele\u00e7\u00e3o",
    paint: "Pintura",
    erase: "Borracha",
    collision: "Colis\u00e3o",
  };

  if (!isSceneTab) {
    return (
      <div className="flex flex-col h-full items-center justify-center bg-[#1e1e2e] p-6 text-center">
        <p className="text-[11px] font-semibold text-[#7f849c]">
          Abra a aba Cena para usar a paleta
        </p>
        <p className="mt-2 text-[10px] text-[#45475a] leading-relaxed">
          A paleta de sprites, prefabs e o modo colisão estão disponíveis apenas quando a aba &quot;SC Cena&quot; está ativa no viewport.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#1e1e2e] overflow-x-hidden">
      <div className="shrink-0 border-b border-[#313244] px-3 py-2">
        <h3 className="text-[10px] font-bold text-[#7f849c] uppercase tracking-wider">
          Paleta de Assets
        </h3>
        <p className="text-[9px] text-[#45475a] mt-0.5">
          Selecione um sprite ou prefab para pintar. Atalhos: V/B/E.
        </p>
      </div>

      {/* ── Tile palette (tilemap selecionado) ─────────────────────── */}
      {selectedTilemap && resolvedTilesetAbsolutePath.length > 0 && (
        <TilePalette
          projectDir={activeProjectDir}
          tilesetAbsolutePath={resolvedTilesetAbsolutePath}
          tilesetRelativePath={selectedTilemap.tileset}
          tileSize={tilePaintSize > 0 ? tilePaintSize : 8}
          tilemapEntityId={selectedTilemap.entity.entity_id}
        />
      )}

      {/* ── Collision toggle ─────────────────────────────────────── */}
      <div className="shrink-0 border-b border-[#313244] px-3 py-2">
        <div className="relative group/toggle">
          <button
            type="button"
            onClick={() => setEditorMode(editorMode === "collision" ? "select" : "collision")}
            className={`flex w-full items-center justify-center gap-1.5 rounded px-2 py-1.5 text-[10px] font-semibold transition-all ${
              editorMode === "collision"
                ? "bg-[#f38ba8]/25 border border-[#f38ba8] text-[#f38ba8] shadow-sm"
                : "border border-[#313244] bg-[#181825] text-[#a6adc8] hover:border-[#45475a] hover:bg-[#313244]/50"
            }`}
          >
            <Icon name="collision" size={13} />
            <span>{editorMode === "collision" ? "Sair do modo colisão" : "Modo colisão"}</span>
          </button>
          <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-1 -translate-x-1/2 whitespace-nowrap rounded border border-[#313244] bg-[#11111b] px-2 py-1.5 text-[9px] text-[#a6adc8] opacity-0 shadow-lg transition-opacity duration-150 group-hover/toggle:opacity-100">
            Ativar modo de colisão (atalho: C)
          </div>
        </div>
        {editorMode === "collision" && (
          <p className="mt-1 flex items-center gap-1 text-[9px] leading-snug text-[#f38ba8]/70">
            <Icon name="info-circle" size={11} /> Esq: sólido · Dir: livre · Esc: sair
          </p>
        )}
      </div>

      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-3">
        {loading && (
          <p className="text-[10px] text-[#89b4fa]">Carregando assets...</p>
        )}
        {error && (
          <p className="text-[10px] text-[#f38ba8]">{error}</p>
        )}
        {!loading && !error && assets.length === 0 && activeProjectDir && (
          <p className="text-[10px] text-[#45475a]">
            Nenhum asset encontrado. Adicione sprites em assets/sprites/.
          </p>
        )}
        {!activeProjectDir && (
          <p className="text-[10px] text-[#45475a]">
            Abra um projeto para ver os assets disponiveis.
          </p>
        )}

        {CATEGORY_ORDER.map((category) => {
          const items = groupedItems.get(category);
          if (!items || items.length === 0) return null;
          const meta = CATEGORY_META[category];
          const isCollapsed = collapsedCategories.has(category);

          return (
            <div key={category} className="mb-3">
              <button
                type="button"
                onClick={() => toggleCategory(category)}
                className="flex w-full items-center gap-1.5 py-1 text-[10px] font-bold text-[#7f849c] uppercase tracking-wider hover:text-[#a6adc8] transition-colors"
              >
                <span className="text-[8px]">{isCollapsed ? "\u25b8" : "\u25be"}</span>
                <span>{meta.icon} {meta.label}</span>
                <span className="ml-auto font-mono text-[#45475a] normal-case">{items.length}</span>
              </button>
              {!isCollapsed && (
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  {items.map((item) => (
                    <PaletteItem
                      key={item.id}
                      item={item}
                      isActive={activeBrush?.id === item.id}
                      onSelect={() => handleSelect(item)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-auto shrink-0 border-t border-[#313244] bg-[#1e1e2e] px-3 py-2">
        <div className="flex items-center justify-between text-[10px] text-[#7f849c]">
          <span>Modo: <span
            className={`font-mono uppercase ${
              editorMode === "collision" ? "text-[#f38ba8]" : "text-[#89b4fa]"
            }`}
          >{modeLabel[editorMode]}</span></span>
          {activeBrush && editorMode !== "collision" && (
            <button
              type="button"
              onClick={handleClearBrush}
              className="rounded border border-[#313244] px-1.5 py-0.5 text-[9px] text-[#f38ba8] hover:bg-[#f38ba8]/10 transition-colors"
            >
              Limpar brush
            </button>
          )}
        </div>
        {activeBrush && (
          <p className="mt-1 min-w-0 truncate text-[9px] text-[#45475a]" title={activeBrush.assetPath ?? activeBrush.id}>
            Brush: {displayLabel(activeBrush.assetPath ?? activeBrush.id)}
          </p>
        )}
      </div>
    </div>
  );
}
