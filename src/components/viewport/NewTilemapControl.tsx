import { useRef, useState, type FormEvent } from "react";
import { insertImageEntity } from "../../core/imageIngress";
import { savePixelArtAsset } from "../../core/ipc/artStudioService";
import type { Entity } from "../../core/ipc/sceneService";
import { exportSheetPng, serializePixelDoc } from "../../core/pixelEditor";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEditorStore } from "../../core/store/editorStore";
import { createEmptyTilemap, newTilemapAtlasName, TILEMAP_AUTHORING_LIMIT } from "../../core/tilemapPixelEditing";
import Icon from "../common/Icon";

const button = "inline-flex min-h-7 items-center gap-1 rounded border border-[var(--rds-border-default)] px-2 text-[11px] disabled:opacity-40";
const input = "rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-default)] px-1";

export default function NewTilemapControl({ blocked, onCreated }: { blocked?: string; onCreated: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const publishing = useRef(false);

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
        && !current.pendingHistorySnapshot ? current : null;
    };
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name") ?? "").trim();
    const columns = Number(fields.get("columns"));
    const rows = Number(fields.get("rows"));
    if (!name) { setStatus("Informe um nome para o mapa."); return; }
    publishing.current = true;
    setBusy(true);
    setStatus("");
    try {
      const { document, cells } = createEmptyTilemap(newTilemapAtlasName(name), columns, rows);
      const { png } = await exportSheetPng(document);
      if (!currentScene()) { setStatus("A cena mudou. Abra Novo mapa na cena de destino."); return; }
      const saved = await savePixelArtAsset(project, document.name, png, serializePixelDoc(document));
      const current = currentScene();
      const resolved = current?.activeScene;
      const source = current?.activeSceneSource ?? resolved;
      if (!current || !resolved || !source || resolved.scene_id !== activeScene.scene_id
        || source.scene_id !== (activeSceneSource ?? activeScene).scene_id) {
        setStatus("A cena mudou durante a gravação. O atlas vazio ficou disponível na biblioteca do projeto original.");
        return;
      }
      const id = `tilemap_${crypto.randomUUID().replace(/-/g, "")}`;
      const entity: Entity = { entity_id: id, display_name: name, transform: { x: 0, y: 0 }, components: {
        tilemap: { tileset: saved.png_relative, map_width: columns, map_height: rows, cells },
      } };
      current.replaceScenesWithHistory({ ...resolved, entities: insertImageEntity(resolved.entities, entity) },
        { ...source, entities: insertImageEntity(source.entities, entity) });
      current.setSelectedEntityId(id);
      setExpanded(false);
      onCreated(id);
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

  return <div className="shrink-0 border-b border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] px-2 py-1">
    <button type="button" data-testid="tilemap-new-toggle" className={button} aria-expanded={expanded} disabled={Boolean(blocked) || busy}
      title={blocked} onClick={() => { setExpanded(!expanded); setStatus(""); }}><Icon name="tilemap" size={14} /> Novo mapa de tiles</button>
    {expanded && <form onSubmit={event => void create(event)} className="mt-1 flex flex-wrap items-end gap-2 text-[11px]" aria-label="Criar mapa de tiles">
      <label className="grid gap-0.5">Nome<input autoFocus className={input} name="name" maxLength={80} defaultValue="Novo mapa" required disabled={busy} /></label>
      <label className="grid gap-0.5">Colunas<input className={`${input} w-16`} name="columns" type="number" min={1} max={TILEMAP_AUTHORING_LIMIT} defaultValue={32} required disabled={busy} /></label>
      <label className="grid gap-0.5">Linhas<input className={`${input} w-16`} name="rows" type="number" min={1} max={TILEMAP_AUTHORING_LIMIT} defaultValue={24} required disabled={busy} /></label>
      <span className="self-end py-1 text-[var(--rds-text-secondary)]">Tiles de 8 × 8 · Biblioteca vazia · Experimental</span>
      <button type="submit" className={button} disabled={busy || Boolean(blocked)}>{busy ? "Criando…" : "Criar mapa"}</button>
    </form>}
    {status && <p role="status" className="text-[11px]">{status}</p>}
  </div>;
}
