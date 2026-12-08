import { useEffect, useMemo, useRef, useState } from "react";
import { loadPixelArtDoc, savePixelArtAsset } from "../../core/ipc/artStudioService";
import type { TilemapComponent } from "../../core/ipc/sceneService";
import { deserializePixelDoc, exportSheetPng, sanitizeSymbol, serializePixelDoc } from "../../core/pixelEditor";
import { entityEditLock, entityLockScopeKey } from "../../core/sceneComposition";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEditorStore } from "../../core/store/editorStore";
import {
  countTilemapPatterns, createTilemapPixelDraft, drawTilemapPixels, flipTilemapPixels, optimizeTilemapDraft,
  packTilemapDraft, tilemapDraftPixel, tilemapDraftRgba, type TilemapPixelDraft,
} from "../../core/tilemapPixelEditing";
import type { ViewportAssetCacheEntry } from "./sceneArtworkRenderer";

type Point = { x: number; y: number };
type Session = {
  key: string; map: TilemapComponent; initial: TilemapPixelDraft; draft: TilemapPixelDraft;
  past: TilemapPixelDraft[]; future: TilemapPixelDraft[]; editId?: number;
};

export function useTilemapPixelEditing(project: string | null, scenePath: string | null, entityId: string | undefined, map: TilemapComponent | undefined) {
  const key = JSON.stringify([project, scenePath, entityId, map?.tileset]);
  const [session, setSession] = useState<Session | null>(null);
  const [sync, setSync] = useState(false);
  const [color, setColor] = useState(1);
  const [tool, setTool] = useState<"pencil" | "picker" | "eraser">("pencil");
  const [selection, setSelection] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const currentKey = useRef(key);
  currentKey.current = key;
  const active = session?.key === key ? session : null;
  const editSequence = useRef(0);
  const stroke = useRef<{ previous: Point; value: number; editId: number } | null>(null);
  useEffect(() => () => { request.current += 1; }, []);
  useEffect(() => { stroke.current = null; }, [key]);

  const sameMap = (expected: TilemapComponent) => {
    const state = useEditorStore.getState();
    return state.activeProjectDir === project && state.activeScenePath === scenePath
      && state.activeTarget === "megadrive" && state.projectSourceKind !== "sms_fighter" && !state.pendingHistorySnapshot
      && !!entityId && !entityEditLock(entityId, state.activeScene?.layers, state.lockedEntityIdsByScene[entityLockScopeKey(project ?? "", scenePath ?? "")] ?? []).locked
      && state.activeScene?.entities.find(item => item.entity_id === entityId)?.components.tilemap === expected;
  };

  const open = async () => {
    if (!project || !map || busy || active) return;
    if (session && session.draft !== session.initial) {
      setMessage("Volte ao mapa da prévia para aplicar ou cancelar antes de editar outro mapa.");
      return;
    }
    const operation = ++request.current;
    setBusy(true);
    setMessage("");
    try {
      const data = await loadPixelArtDoc(project, map.tileset.replace(/\.png$/, ".rdspixel.json"));
      if (operation !== request.current || currentKey.current !== key || !sameMap(map)) return;
      if (!data) throw new Error("O documento indexado deste PNG não foi encontrado. Abra a arte pelo Editor de pixels e salve o plano.");
      const draft = createTilemapPixelDraft(map, deserializePixelDoc(data));
      setSession({ key, map, initial: draft, draft, past: [], future: [] });
      setSelection(null);
      setTool("pencil");
      setColor(1);
      setSync(false);
    } catch (error) {
      if (operation === request.current && currentKey.current === key) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (operation === request.current) setBusy(false);
    }
  };

  const close = () => {
    if (busy) return;
    stroke.current = null;
    setMessage("");
    setSession(null);
  };

  const edit = (apply: (draft: TilemapPixelDraft) => TilemapPixelDraft, editId = ++editSequence.current) => setSession(current => {
    if (current?.key !== key) return current;
    const draft = apply(current.draft);
    if (draft === current.draft) return current;
    const past = current.editId === editId ? current.past : [...current.past.slice(-23), current.draft];
    return { ...current, draft, past, editId, future: [] };
  });
  const restore = (redo: boolean) => {
    if (busy) return;
    stroke.current = null;
    setSession(current => {
      if (current?.key !== key) return current;
      const list = redo ? current.future : current.past;
      const draft = list[list.length - 1];
      if (!draft) return current;
      return { ...current, draft, editId: undefined,
        past: redo ? [...current.past, current.draft] : list.slice(0, -1),
        future: redo ? list.slice(0, -1) : [...current.future, current.draft],
      };
    });
  };

  const start = (point: Point, erase: boolean) => {
    if (!active || busy || !sameMap(active.map)) return;
    const { x, y } = point;
    if (x < 0 || y < 0 || x >= active.draft.columns * 8 || y >= active.draft.rows * 8) return;
    setSelection(Math.floor(y / 8) * active.draft.columns + Math.floor(x / 8));
    if (tool === "picker" && !erase) { setColor(tilemapDraftPixel(active.draft, x, y)); setTool("pencil"); return; }
    const value = erase || tool === "eraser" ? 0 : color;
    const editId = ++editSequence.current;
    stroke.current = { previous: point, value, editId };
    edit(draft => drawTilemapPixels(draft, point, point, value, sync), editId);
  };

  const move = (point: Point) => {
    const drag = stroke.current;
    if (!active || !drag || busy || !sameMap(active.map) || (drag.previous.x === point.x && drag.previous.y === point.y)) return;
    const previous = drag.previous;
    drag.previous = point;
    edit(draft => drawTilemapPixels(draft, previous, point, drag.value, sync), drag.editId);
  };

  const apply = async () => {
    if (!active || !entityId || !project || busy || active.draft === active.initial) return;
    if (!sameMap(active.map)) { setMessage("O plano mudou. Cancele a prévia e abra novamente para continuar."); return; }
    const operation = ++request.current;
    const stillCurrent = () => operation === request.current && currentKey.current === key && sameMap(active.map);
    const before = useEditorStore.getState();
    setBusy(true);
    setMessage("");
    try {
      const { document, cells } = packTilemapDraft(active.draft);
      const baseName = sanitizeSymbol(document.name.split("_maptile_")[0]).slice(0, 38);
      document.name = `${baseName}_maptile_${crypto.randomUUID().replace(/-/g, "")}`;
      const { png } = await exportSheetPng(document);
      if (!stillCurrent()) return;
      const written = await savePixelArtAsset(project, document.name, png, serializePixelDoc(document));
      if (!stillCurrent()) {
        if (currentKey.current === key) setMessage("O plano mudou durante a gravação. O PNG foi preservado como cópia sem substituir o mapa.");
        return;
      }
      const state = useEditorStore.getState();
      state.updateEntity(entityId, { components: { tilemap: { ...active.map, tileset: written.png_relative, cells } } });
      const brush = state.activeBrush;
      if (brush?.kind === "tile" && brush.assetPath === active.map.tileset) state.setActiveBrush(null);
      setSession(null);
      const saved = await persistActiveScene(project, "Tilemap", "Pixels e células do mapa salvos.");
      if (!saved && useEditorStore.getState().projectSessionId === before.projectSessionId) {
        useEditorStore.getState().logMessage("warn", "[Tilemap] O atlas foi gravado. Use Salvar para persistir o vínculo da cena.");
      }
    } catch (error) {
      if (operation === request.current) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (operation === request.current) setBusy(false);
    }
  };

  const draft = active?.draft;
  const preview = useMemo((): ViewportAssetCacheEntry | null => {
    if (!draft) return null;
    const canvas = document.createElement("canvas");
    canvas.width = draft.columns * 8;
    canvas.height = draft.rows * 8;
    const context = canvas.getContext("2d");
    if (!context) return null;
    const image = context.createImageData(canvas.width, canvas.height);
    image.data.set(tilemapDraftRgba(draft));
    context.putImageData(image, 0, 0);
    return { status: "loaded", source: canvas, width: canvas.width, height: canvas.height };
  }, [draft]);
  const unique = useMemo(() => draft ? countTilemapPatterns(draft) : 0, [draft]);

  return {
    open, close, apply, start, move, finish: () => { stroke.current = null; },
    draft, preview, unique, sync, setSync, color, setColor, tool, setTool, selection, busy, message,
    dirty: active ? active.initial !== active.draft : false,
    undo: () => restore(false), redo: () => restore(true),
    canUndo: Boolean(active?.past.length), canRedo: Boolean(active?.future.length),
    flip: (horizontal: boolean) => { if (selection !== null) edit(value => flipTilemapPixels(value, selection, horizontal, sync)); },
    optimize: () => { edit(optimizeTilemapDraft); setMessage("Biblioteca preparada com os padrões únicos em uso neste mapa."); },
  };
}
