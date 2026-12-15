import { useEffect, useMemo, useRef, useState } from "react";
import { loadPixelArtDoc, savePixelArtAsset } from "../../core/ipc/artStudioService";
import type { TilemapComponent } from "../../core/ipc/sceneService";
import { readProjectAssetBytes } from "../../core/ipc/toolsService";
import { deserializePixelDoc, exportSheetPng, serializePixelDoc } from "../../core/pixelEditor";
import { entityEditLock, entityLockScopeKey } from "../../core/sceneComposition";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEditorStore } from "../../core/store/editorStore";
import { isAuthoredTilemapAtlas, TILEMAP_CELL_EMPTY, TILEMAP_HISTORY_EVENT, TILESET_UPDATED_EVENT, type TilesetUpdate } from "../../core/tilemapCells";
import {
  countTilemapPatterns, createTilemapPixelDraft, drawTilemapPixels, flipTilemapPixels, optimizeTilemapDraft,
  newTilemapAtlasName, packSharedTilemapDraft, packTilemapDraft, sharedTilemapEditBlocked, tilemapDraftPixel, tilemapDraftRgba, type TilemapPixelDraft,
} from "../../core/tilemapPixelEditing";
import type { ViewportAssetCacheEntry } from "./sceneArtworkRenderer";

type Point = { x: number; y: number };
type Session = {
  key: string; map: TilemapComponent; initial: TilemapPixelDraft; draft: TilemapPixelDraft; rawDoc: string; sharedBlocked?: string;
  past: TilemapPixelDraft[]; future: TilemapPixelDraft[]; editId?: number;
};
type SharedEdit = TilesetUpdate & { name: string; previousDoc: string; previousPng: Uint8Array; publishedDoc: string; projectSessionId: number };

function refreshSharedTileset(project: string, tileset: string) {
  const state = useEditorStore.getState();
  if (state.activeProjectDir === project) {
    state.setLastBuildArtifact(null);
    state.requestHwValidationRefresh();
  }
  window.dispatchEvent(new CustomEvent<TilesetUpdate>(TILESET_UPDATED_EVENT, { detail: { project, tileset } }));
}

export function useTilemapPixelEditing(project: string | null, scenePath: string | null, entityId: string | undefined, map: TilemapComponent | undefined) {
  const projectSession = useEditorStore(state => state.projectSessionId);
  const gridKey = JSON.stringify([projectSession, project, scenePath, entityId, map?.map_width, map?.map_height]);
  const key = JSON.stringify([gridKey, map?.tileset, map?.pattern_height]);
  const [session, setSession] = useState<Session | null>(null);
  const [sync, setSync] = useState(false);
  const [shared, setShared] = useState(false);
  const [sharedEdit, setSharedEdit] = useState<SharedEdit | null>(null);
  const [color, setColor] = useState(1);
  const [tool, setTool] = useState<"pencil" | "picker" | "eraser">("pencil");
  const [cellFocus, setCellFocus] = useState<{ gridKey: string; index: number } | null>(null);
  const selection = cellFocus?.gridKey === gridKey ? cellFocus.index : null;
  const selectCell = (col: number, row: number) => {
    if (!map || col < 0 || row < 0 || col >= map.map_width || row >= map.map_height) return;
    const index = row * map.map_width + col;
    if (index !== selection) setCellFocus({ gridKey, index });
  };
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
      setSession({ key, map, initial: draft, draft, rawDoc: data, past: [], future: [],
        sharedBlocked: isAuthoredTilemapAtlas(map.tileset) ? sharedTilemapEditBlocked(draft.source) : "Use uma biblioteca criada na Cena para editar em todos os mapas." });
      setTool("pencil");
      setColor(1);
      setSync(false);
      setShared(false);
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

  useEffect(() => {
    if (!active) return;
    const handleHistory = (event: Event) => {
      const state = useEditorStore.getState();
      if (event.defaultPrevented || state.activeViewportTab !== "scene" || state.activeWorkspace !== "scene"
        || state.projectSessionId !== projectSession || state.activeScenePath !== scenePath) return;
      event.preventDefault();
      restore((event as CustomEvent<string>).detail === "redo");
    };
    window.addEventListener(TILEMAP_HISTORY_EVENT, handleHistory);
    return () => window.removeEventListener(TILEMAP_HISTORY_EVENT, handleHistory);
  }, [active, busy, projectSession, scenePath]);

  const start = (point: Point, erase: boolean) => {
    if (!active || busy || !sameMap(active.map)) return;
    const { x, y } = point;
    if (x < 0 || y < 0 || x >= active.draft.columns * 8 || y >= active.draft.rows * active.draft.patternHeight) return;
    const cell = Math.floor(y / active.draft.patternHeight) * active.draft.columns + Math.floor(x / 8);
    selectCell(Math.floor(x / 8), Math.floor(y / active.draft.patternHeight));
    if (tool === "picker" && !erase) { setColor(tilemapDraftPixel(active.draft, x, y)); setTool("pencil"); return; }
    if (shared && active.draft.cells[cell] === TILEMAP_CELL_EMPTY) {
      setMessage("Posicione um tile da biblioteca nesta célula para editar todas as cópias.");
      return;
    }
    setMessage("");
    const value = erase || tool === "eraser" ? 0 : color;
    const editId = ++editSequence.current;
    stroke.current = { previous: point, value, editId };
    edit(draft => drawTilemapPixels(draft, point, point, value, shared || sync, shared), editId);
  };

  const move = (point: Point) => {
    const drag = stroke.current;
    if (!active || !drag || busy || !sameMap(active.map) || (drag.previous.x === point.x && drag.previous.y === point.y)) return;
    const previous = drag.previous;
    drag.previous = point;
    edit(draft => drawTilemapPixels(draft, previous, point, drag.value, shared || sync, shared), drag.editId);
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
      if (shared) {
        if (active.sharedBlocked) throw Error(active.sharedBlocked);
        const document = packSharedTilemapDraft(active.draft, active.initial);
        const name = active.map.tileset.split("/").pop()!.slice(0, -4);
        const previousPng = Uint8Array.from(await readProjectAssetBytes(project, active.map.tileset));
        const { png } = await exportSheetPng(document);
        const publishedDoc = serializePixelDoc(document);
        if (!stillCurrent()) return;
        await savePixelArtAsset(project, name, png, publishedDoc, active.rawDoc);
        setSharedEdit({ project, name, tileset: active.map.tileset, previousDoc: active.rawDoc, previousPng, publishedDoc,
          projectSessionId: before.projectSessionId });
        setSession(null);
        setMessage("Tileset atualizado em todos os mapas vinculados.");
        refreshSharedTileset(project, active.map.tileset);
        return;
      }
      const { document, cells } = packTilemapDraft(active.draft);
      document.name = newTilemapAtlasName(document.name);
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

  const canUndoShared = !active && sharedEdit?.project === project && sharedEdit?.tileset === map?.tileset
    && sharedEdit?.projectSessionId === useEditorStore.getState().projectSessionId;
  const undoShared = async () => {
    if (!canUndoShared || !sharedEdit || busy) return;
    setBusy(true);
    try {
      await savePixelArtAsset(sharedEdit.project, sharedEdit.name, sharedEdit.previousPng, sharedEdit.previousDoc, sharedEdit.publishedDoc);
      refreshSharedTileset(sharedEdit.project, sharedEdit.tileset);
      setSharedEdit(null);
      setMessage("Edição compartilhada revertida.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  };

  const draft = active?.draft;
  const preview = useMemo((): ViewportAssetCacheEntry | null => {
    if (!draft) return null;
    const canvas = document.createElement("canvas");
    canvas.width = draft.columns * 8;
    canvas.height = draft.rows * draft.patternHeight;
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
    draft, preview, unique, sync, setSync, shared, setShared, sharedBlocked: active?.sharedBlocked,
    canUndoShared, undoShared, color, setColor, tool, setTool, selection, selectCell, busy, message,
    dirty: active ? active.initial !== active.draft : false,
    undo: () => restore(false), redo: () => restore(true),
    canUndo: Boolean(active?.past.length), canRedo: Boolean(active?.future.length),
    flip: (horizontal: boolean) => { if (selection !== null) edit(value => flipTilemapPixels(value, selection, horizontal, shared || sync)); },
    optimize: () => { if (!shared) { edit(optimizeTilemapDraft); setMessage("Biblioteca preparada com os padrões únicos em uso neste mapa."); } },
  };
}
