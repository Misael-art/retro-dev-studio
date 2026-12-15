import { useEffect, useRef, useState, type FormEvent } from "react";
import { insertImageEntity } from "../../core/imageIngress";
import { loadPixelArtDoc, savePixelArtAsset } from "../../core/ipc/artStudioService";
import type { Entity, TilemapComponent } from "../../core/ipc/sceneService";
import { listProjectAssets, type ProjectAssetEntry } from "../../core/ipc/toolsService";
import { deserializePixelDoc, exportSheetPng, serializePixelDoc } from "../../core/pixelEditor";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEditorStore } from "../../core/store/editorStore";
import { isAuthoredTilemapAtlas } from "../../core/tilemapCells";
import { studioFrame } from "../../core/studioVideoMode";
import { cameraTileGrid, createEmptyTilemap, createTilemapPixelDraft, emptyTilemapCells, newTilemapAtlasName, TILEMAP_AUTHORING_LIMIT } from "../../core/tilemapPixelEditing";
import Icon from "../common/Icon";

const button = "inline-flex min-h-7 items-center gap-1 rounded border border-[var(--rds-border-default)] px-2 text-[11px] disabled:opacity-40";
const input = "rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-default)] px-1";

export default function NewTilemapControl({ blocked, onCreated }: { blocked?: string; onCreated: (id: string, reusedTileset?: string) => void }) {
  const projectDir = useEditorStore(state => state.activeProjectDir);
  const videoInterlace = useEditorStore(state => state.megadriveVideoInterlace);
  const target = useEditorStore(state => state.activeTarget);
  const width = useEditorStore(state => state.megadriveVideoWidth);
  const height = useEditorStore(state => state.megadriveVideoHeight);
  const grid = cameraTileGrid(studioFrame(target, width, height));
  const [size, setSize] = useState({ columns: "32", rows: "24" });
  const covers = Number(size.columns) >= grid.columns && Number(size.rows) >= grid.rows;
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [libraries, setLibraries] = useState<ProjectAssetEntry[] | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const publishing = useRef(false);
  useEffect(() => {
    if (!projectDir || !expanded) return;
    let cancelled = false;
    setLibraries(null);
    setCatalogError(false);
    void listProjectAssets(projectDir).then(entries => {
      if (!cancelled) setLibraries(entries.filter(entry => isAuthoredTilemapAtlas(entry.relative_path) && entry.sgdk_resource?.pixel_document));
    }).catch(() => { if (!cancelled) { setLibraries([]); setCatalogError(true); } });
    return () => { cancelled = true; };
  }, [projectDir, expanded]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || publishing.current) return;
    const initial = useEditorStore.getState();
    const { activeScene, activeSceneSource, activeProjectDir: project, activeScenePath, projectSessionId } = initial;
    if (!activeScene || !project || initial.activeTarget !== "megadrive" || initial.projectSourceKind === "sms_fighter") return;
    const currentScene = () => {
      const current = useEditorStore.getState();
      return current.activeProjectDir === project && current.activeScenePath === activeScenePath
        && current.projectSessionId === projectSessionId && current.activeTarget === "megadrive"
        && current.megadriveVideoInterlace === initial.megadriveVideoInterlace
        && !current.pendingHistorySnapshot ? current : null;
    };
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const columns = Number(fields.get("columns"));
    const rows = Number(fields.get("rows"));
    const reuse = String(fields.get("tileset") ?? "");
    if (!name) { setStatus("Informe um nome para o mapa."); return; }
    publishing.current = true;
    setBusy(true);
    setStatus("");
    try {
      let tilemap: TilemapComponent;
      if (reuse) {
        const documentPath = libraries?.find(entry => entry.relative_path === reuse)?.sgdk_resource?.pixel_document;
        if (!documentPath) throw Error("Escolha um tileset da biblioteca deste projeto.");
        const document = deserializePixelDoc(await loadPixelArtDoc(project, documentPath));
        if (document.tilePatternHeight === 16 && initial.megadriveVideoInterlace !== 2) {
          throw Error("Escolha o entrelaçamento 2 nas Configurações para usar esta biblioteca de 8 × 16.");
        }
        tilemap = {
          tileset: reuse, map_width: columns, map_height: rows, cells: emptyTilemapCells(columns, rows),
          ...(document.tilePatternHeight ? { pattern_height: document.tilePatternHeight } : {}),
        };
        createTilemapPixelDraft(tilemap, document);
      } else {
        const patternHeight = initial.megadriveVideoInterlace === 2 ? 16 : 8;
        const { document, cells } = createEmptyTilemap(newTilemapAtlasName(name), columns, rows, patternHeight);
        const { png } = await exportSheetPng(document);
        if (!currentScene()) { setStatus("A cena mudou. Abra Novo mapa na cena de destino."); return; }
        const saved = await savePixelArtAsset(project, document.name, png, serializePixelDoc(document));
        tilemap = {
          tileset: saved.png_relative, map_width: columns, map_height: rows, cells,
          ...(patternHeight === 16 ? { pattern_height: 16 } : {}),
        };
      }
      const current = currentScene();
      const resolved = current?.activeScene;
      const source = current?.activeSceneSource ?? resolved;
      if (!current || !resolved || !source || resolved.scene_id !== activeScene.scene_id
        || source.scene_id !== (activeSceneSource ?? activeScene).scene_id) {
        setStatus(reuse ? "A cena mudou. Abra Novo mapa na cena de destino."
          : "A cena mudou durante a gravação. O atlas vazio ficou disponível na biblioteca do projeto original.");
        return;
      }
      const id = `tilemap_${crypto.randomUUID().replace(/-/g, "")}`;
      const entity: Entity = { entity_id: id, display_name: name, transform: { x: 0, y: 0 }, components: { tilemap } };
      current.replaceScenesWithHistory({ ...resolved, entities: insertImageEntity(resolved.entities, entity) },
        { ...source, entities: insertImageEntity(source.entities, entity) });
      current.setSelectedEntityId(id);
      setExpanded(false);
      onCreated(id, reuse || undefined);
      if (!await persistActiveScene(project, "Tilemap", "Mapa de tiles criado.")) {
        setStatus("Mapa criado na Cena. Use Salvar para gravar o vínculo.");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      publishing.current = false;
      setBusy(false);
    }
  }

  return <div className={`shrink-0 border-b border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] px-2 py-1 ${expanded ? "basis-full" : ""}`}>
    <button type="button" data-studio-command="map" data-testid="tilemap-new-toggle" className={button} aria-expanded={expanded} disabled={Boolean(blocked) || busy}
      title={busy ? "Aguarde a criação do mapa." : blocked} onClick={() => { setExpanded(!expanded); setSize({ columns: "32", rows: "24" }); setStatus(""); }}><Icon name="tilemap" size={14} /> Novo mapa de tiles</button>
    {expanded && <form onSubmit={event => void create(event)} className="mt-1 flex flex-wrap items-end gap-2 text-[11px]" aria-label="Criar mapa de tiles">
      <label className="grid gap-0.5">Nome<input autoFocus className={input} name="name" maxLength={80} defaultValue="Novo mapa" required disabled={busy} /></label>
      <label className="grid gap-0.5">Colunas<input className={`${input} w-16`} name="columns" type="number" min={1} max={TILEMAP_AUTHORING_LIMIT} value={size.columns} onChange={e => setSize({ ...size, columns: e.target.value })} required disabled={busy} /></label>
      <label className="grid gap-0.5">Linhas<input className={`${input} w-16`} name="rows" type="number" min={1} max={TILEMAP_AUTHORING_LIMIT} value={size.rows} onChange={e => setSize({ ...size, rows: e.target.value })} required disabled={busy} /></label>
      <button type="button" className={button} disabled={busy} data-testid="tilemap-cover-camera"
        onClick={() => setSize({ columns: String(Math.max(grid.columns, Number(size.columns))), rows: String(Math.max(grid.rows, Number(size.rows))) })}>
        Cobrir câmera · {grid.columns} × {grid.rows}
      </button>
      <output>{covers ? "Cobre uma tela na origem." : "Mapa menor que a tela. É possível criar assim."}</output>
      <label className="grid min-w-0 gap-0.5">Tileset<select name="tileset" className={`${input} max-w-60`} disabled={busy || libraries === null}>
        <option value="">Criar biblioteca vazia</option>
        {libraries?.map(({ relative_path: path }) => {
          const [, stem, id] = /([^/]+)_maptile_([a-f0-9]{32})\.png$/.exec(path) ?? [];
          return <option key={path} value={path} title={path}>{stem?.replace(/_/g, " ")} · {id?.slice(0, 6)}</option>;
        })}
      </select></label>
      <span className="self-end py-1 text-[var(--rds-text-secondary)]">{libraries === null ? "Carregando biblioteca…" : catalogError ? "Biblioteca indisponível" : `Novos tiles de 8 × ${videoInterlace === 2 ? 16 : 8} · Experimental`}</span>
      <button type="submit" data-testid="tilemap-new-submit" className={button} disabled={busy || Boolean(blocked)}>{busy ? "Criando…" : "Criar mapa"}</button>
    </form>}
    {status && <p role="status" className="text-[11px]">{status}</p>}
  </div>;
}
