import Icon from "../common/Icon";
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";

import {
  addOccurrenceBox,
  addSoundEvent,
  alignPoseSupport,
  assignPhases,
  describeAnimationRate,
  describeOccurrences,
  editNativeOccurrence,
  frameDataDiagnostics,
  groundGapPx,
  nativeAnimationNames,
  moveBoxBy,
  nudgeOccurrenceOffsets,
  occurrencePhases,
  phaseInUse,
  phaseSummary,
  removeOccurrenceBox,
  replaceOccurrenceImage,
  setAerial,
  setAnimationBaseFps,
  setOccurrenceBox,
  setOccurrencesDuration,
  snapBasesToPivot,
  type BoxKind,
  type CombatPhase,
  moveOccurrence,
  occurrenceBoxes,
  occurrenceIds,
  occurrenceSocket,
  removeEvent,
  retimeEventsToFit,
  setOccurrenceDuration,
  totalTicks,
  type TimelineOccurrence,
  type TimelineResult,
} from "../../core/characterTimeline";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { resolveLinkedPixelAsset } from "../../core/entityAuthoring";
import { useCodeFocusStore } from "../../core/codeFocusStore";
import type { AnimationDef, Entity, MugenAnimationFrame, MugenCollisionBox, Scene, SpriteComponent, Transform } from "../../core/ipc/sceneService";
import { describeTicks, isMugenAnimation } from "../../core/mugenAnimationTiming";
import { useEditorStore } from "../../core/store/editorStore";
import { useProjectAssetVisualState } from "../../core/useProjectAssetVisualState";
import { chooseAndImportAudio, sfxActionFromPath } from "../../core/audioImport";
import { readProjectAssetBytes } from "../../core/ipc/toolsService";
import PoseSocketEditor from "./PoseSocketEditor";

/** Entidades que usam o mesmo personagem (mesmo asset): a animação MUGEN é do modelo. */
export function modelUsers(entities: Entity[], sprite: SpriteComponent): Entity[] {
  return entities.filter((entity) => entity.components.sprite?.asset === sprite.asset);
}

type PixelBounds = { left: number; top: number; right: number; bottom: number };
type SheetGeometry = {
  width: number;
  height: number;
  src: string;
  bounds: (image: number, width: number, height: number) => PixelBounds | null;
} | null;

const TICK_PIXELS = 12;
/** Célula de sprite do Mega Drive é múltiplo de 8 px. A grade da bancada usa esse passo. */
const MD_CELL = 8;
const PHASE_COLOR: Record<string, string> = {
  startup: "#F59E0B",
  active: "#EF4444",
  recovery: "#3B82F6",
};
const PHASE_LABEL = { startup: "Startup", active: "Active", recovery: "Recovery" };
const CANDIDATES_PER_PAGE = 12;

function useSheetGeometry(src: string | null): SheetGeometry {
  const [size, setSize] = useState<SheetGeometry>(null);
  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    const image = new Image();
    let canReadPixels = true;
    image.crossOrigin = "anonymous";
    image.onerror = () => {
      if (cancelled || !canReadPixels) return;
      canReadPixels = false;
      image.removeAttribute("crossorigin");
      image.src = src;
    };
    image.onload = () => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      const cache = new Map<string, PixelBounds | null>();
      setSize({
        width: image.naturalWidth, height: image.naturalHeight, src,
        bounds(index, width, height) {
          const key = `${index}/${width}/${height}`;
          if (cache.has(key)) return cache.get(key) ?? null;
          const columns = Math.ceil(image.naturalWidth / width);
          const x = (index % columns) * width;
          const y = Math.floor(index / columns) * height;
          const cropWidth = Math.min(width, image.naturalWidth - x);
          const cropHeight = Math.min(height, image.naturalHeight - y);
          let bounds: PixelBounds | null = null;
          if (canReadPixels && index >= 0 && cropWidth > 0 && cropHeight > 0 && width * height <= 262144) {
            canvas.width = cropWidth;
            canvas.height = cropHeight;
            try {
              const context = canvas.getContext("2d", { willReadFrequently: true });
              if (context) {
                context.drawImage(image, x, y, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
                const { data } = context.getImageData(0, 0, cropWidth, cropHeight);
                const extents = { left: cropWidth, top: cropHeight, right: 0, bottom: 0 };
                for (let row = 0; row < cropHeight; row += 1) {
                  for (let col = 0; col < cropWidth; col += 1) {
                    if (!data[(row * cropWidth + col) * 4 + 3]) continue;
                    extents.left = Math.min(extents.left, col);
                    extents.top = Math.min(extents.top, row);
                    extents.right = Math.max(extents.right, col + 1);
                    extents.bottom = row + 1;
                  }
                }
                if (extents.bottom) bounds = extents;
              }
            } catch {
              canReadPixels = false;
            }
          }
          cache.set(key, bounds);
          return bounds;
        },
      });
    };
    image.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);
  return size?.src === src ? size : null;
}

function SocketPreview({ entity, projectDir, x, y, scale }: {
  entity: Entity; projectDir: string | null; x: number; y: number; scale: number;
}) {
  const sprite = entity.components.sprite!;
  const { src } = useProjectAssetVisualState({ projectDir, relativePath: sprite.asset });
  const sheet = useSheetGeometry(src);
  const animations = sprite.animations ?? {};
  const initial = animations[Object.keys(animations).sort()[0]]?.frames[0] ?? 0;
  return <div data-testid={"pose-socket-preview-" + entity.entity_id} aria-hidden="true"
    className="pointer-events-none absolute"
    style={{ left: x, top: y, ...cellStyle(src, sheet, sprite, initial, scale) }} />;
}

function cellStyle(
  src: string | null,
  sheet: SheetGeometry,
  sprite: SpriteComponent,
  image: number,
  scale: number
): React.CSSProperties {
  if (!src || !sheet) return {};
  const columns = Math.max(1, Math.ceil(sheet.width / sprite.frame_width));
  const col = image % columns;
  const row = Math.floor(image / columns);
  return {
    width: sprite.frame_width * scale,
    height: sprite.frame_height * scale,
    backgroundImage: `url("${src}")`,
    backgroundRepeat: "no-repeat",
    backgroundSize: `${sheet.width * scale}px ${sheet.height * scale}px`,
    backgroundPosition: `${-col * sprite.frame_width * scale}px ${-row * sprite.frame_height * scale}px`,
    imageRendering: "pixelated",
  };
}

function boxRect(box: unknown): { x: number; y: number; w: number; h: number } | null {
  if (!box || typeof box !== "object") return null;
  const b = box as Record<string, number>;
  if (![b.x1, b.y1, b.x2, b.y2].every((v) => Number.isFinite(v))) return null;
  return {
    x: Math.min(b.x1, b.x2),
    y: Math.min(b.y1, b.y2),
    w: Math.abs(b.x2 - b.x1),
    h: Math.abs(b.y2 - b.y1),
  };
}

/**
 * Linha do tempo por ocorrência. A autoria Mega Drive edita a instância
 * selecionada. Animações importadas pelo perfil MUGEN editam o modelo.
 */
export type TimelineAtlasPose = { id: string; label: string; image: number };

export interface CharacterTimelineInspection {
  animation: string;
  poses: readonly TimelineAtlasPose[];
  preview: (pose: TimelineAtlasPose, zoom: number) => ReactNode;
  controls?: (pose: TimelineAtlasPose, select: (pose: TimelineAtlasPose) => void) => ReactNode;
  properties?: ReactNode;
  reason: string;
}

interface Props {
  entity: Entity;
  authored?: boolean;
  onAnimateInScene?: () => void;
  inspection?: CharacterTimelineInspection;
}

function TimelineLayout({ entity, animation, occurrence, children, panelRef }: {
  entity: Entity; animation: string; occurrence?: string; children: ReactNode; panelRef?: Ref<HTMLDivElement>;
}) {
  return <div className="character-workspace"><div
    data-testid="character-timeline"
    ref={panelRef}
    data-entity-id={entity.entity_id}
    data-animation={animation}
    data-occurrence-id={occurrence ?? ""}
    className="character-workspace-grid"
  >{children}</div></div>;
}

function TimelineStrip({ children }: { children: ReactNode }) {
  return <section aria-label="Linha do tempo" className="character-filmstrip">
    <ol className="flex gap-1" data-testid="character-occurrences">{children}</ol>
  </section>;
}

function TimelineInspection({ entity, inspection, onAnimateInScene }: {
  entity: Entity; inspection: CharacterTimelineInspection; onAnimateInScene?: () => void;
}) {
  const focus = useEditorStore(state => state.studio.focus);
  const refine = useEditorStore(state => state.refineStudioFocus);
  const [zoom, setZoom] = useState(1);
  const [onion, setOnion] = useState(false);
  const active = focus.entityId === entity.entity_id && focus.animation === inspection.animation;
  const index = active ? Math.max(0, inspection.poses.findIndex(pose => pose.id === focus.occurrenceId)) : 0;
  const selected = inspection.poses[index];
  if (!selected) return <p role="status" className="p-3">Aguardando poses do atlas.</p>;

  function select(pose: TimelineAtlasPose) {
    refine({ entityId: entity.entity_id, animation: inspection.animation, occurrenceId: pose.id, boxKey: null, eventId: null });
  }

  return <TimelineLayout entity={entity} animation={inspection.animation} occurrence={selected.id}>
    <aside aria-label="Animações do personagem" className="character-library">
      <h2 className="mb-2 text-xs font-semibold text-[color:var(--rds-text-primary)]">Animações</h2>
      <p className="mb-2 text-[10px] text-[#94a3b8]">{getEntityDisplayName(entity)}</p>
      <button type="button" aria-pressed="true" data-testid={`character-anim-${inspection.animation}`}
        className="w-full rounded bg-[#312e81] px-2 py-1 text-left text-white" onClick={() => select(inspection.poses[0])}>
        {inspection.animation}
      </button>
      <button type="button" data-testid="character-open-pixels" disabled title="A gravação de pixels desta receita ainda não está integrada."
        className="mt-2 rounded border border-[#45475a] px-2 py-1 disabled:opacity-50">Editar pixels do atlas</button>
    </aside>
    <section aria-label="Prévia do quadro" className="character-stage">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#27272a] px-2 py-1">
        <button type="button" data-testid="character-play" disabled title={inspection.reason}
          className="rounded border border-[#334155] px-2 py-0.5 disabled:opacity-50" aria-label="Reproduzir animação"><Icon name="play" size={16} /></button>
        <button type="button" data-testid="character-step" title="Avançar para a próxima ocorrência"
          className="rounded border border-[#334155] px-2 py-0.5"
          onClick={() => select(inspection.poses[(index + 1) % inspection.poses.length])}>Próximo quadro ▸</button>
        <label className="flex items-center gap-1">
          <input type="checkbox" data-testid="character-onion" data-studio-command="onion" checked={onion} onChange={event => setOnion(event.target.checked)} />
          Quadros vizinhos
        </label>
        <div className="flex items-center gap-1" role="group" aria-label="Zoom da prévia">
          <button type="button" aria-label="Reduzir zoom da prévia" disabled={zoom <= 1}
            onClick={() => setZoom(zoom - 1)} className="min-h-6 min-w-6 rounded border border-[#45475a] disabled:opacity-45">−</button>
          <span className="font-mono">{zoom}×</span>
          <button type="button" aria-label="Ampliar zoom da prévia" disabled={zoom >= 4}
            onClick={() => setZoom(zoom + 1)} className="min-h-6 min-w-6 rounded border border-[#45475a] disabled:opacity-45">+</button>
        </div>
        {onAnimateInScene && <button type="button" data-testid="character-preview-in-scene" className="rounded border px-2 py-1"
          onClick={onAnimateInScene} title="Abrir a cena com a timeline na mesa Animar">Ver timeline na cena</button>}
      </div>
      <div data-testid="character-preview" data-shown-occurrence={selected.id} className="grid min-h-32 flex-1 place-items-center overflow-auto">
        <div className="relative">
          {onion && index > 0 && <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-30">
            {inspection.preview(inspection.poses[index - 1], zoom)}
          </div>}
          {inspection.preview(selected, zoom)}
        </div>
      </div>
    </section>
    <aside aria-label="Propriedades da ocorrência" className="character-properties">
      <div data-testid="character-scope" className="rounded border px-2 py-1 text-[10px]">Ocorrências em leitura</div>
      <div>
        <h3 className="text-xs font-semibold">{selected.label}</h3>
        <p data-testid="character-occurrence-origin">Imagem {selected.image} · Atlas do projeto</p>
      </div>
      {inspection.controls?.(selected, select)}
      <label className="grid gap-1">Duração desta ocorrência
        <input data-testid="character-duration" disabled title={inspection.reason} placeholder="Definida no C"
          className="rounded border border-[#45475a] bg-[#11111b] px-1 disabled:opacity-55" />
      </label>
      <p className="text-[10px]">{inspection.reason}</p>
      {inspection.properties}
    </aside>
    <TimelineStrip>
      {inspection.poses.map(pose => <li key={pose.id} className="relative flex shrink-0">
        <button type="button" data-testid={`character-occurrence-${pose.id}`} aria-pressed={selected.id === pose.id}
          onClick={() => select(pose)} className={`rounded border p-2 ${selected.id === pose.id ? "border-[#a78bfa] bg-[#312e81]/40" : "border-[#27272a]"}`}>
          {pose.label}
        </button>
      </li>)}
    </TimelineStrip>
  </TimelineLayout>;
}

export default function CharacterTimelinePanel(props: Props) {
  return props.inspection
    ? <TimelineInspection entity={props.entity} inspection={props.inspection} onAnimateInScene={props.onAnimateInScene} />
    : <EditableTimeline entity={props.entity} authored={props.authored} onAnimateInScene={props.onAnimateInScene} />;
}

function EditableTimeline({ entity, authored = false, onAnimateInScene }: Omit<Props, "inspection">) {
  const activeProjectDir = useEditorStore((state) => state.activeProjectDir);
  const activeScene = useEditorStore((state) => state.activeScene);
  const projectFps = useEditorStore((state) => state.projectFps);
  const activeTarget = useEditorStore((state) => state.activeTarget);
  const projectSourceKind = useEditorStore((state) => state.projectSourceKind);
  const setSelectedEntityId = useEditorStore((state) => state.setSelectedEntityId);
  const studio = useEditorStore((state) => state.studio);
  const refineStudioFocus = useEditorStore((state) => state.refineStudioFocus);
  const openStudioEditor = useEditorStore((state) => state.openStudioEditor);
  const updateEntity = useEditorStore((state) => state.updateEntity);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const canUndo = useEditorStore((state) => state.undoStack.length > 0);
  const canRedo = useEditorStore((state) => state.redoStack.length > 0);
  const logMessage = useEditorStore((state) => state.logMessage);

  const sprite = entity.components.sprite!;
  const tickRate = authored ? projectFps : 60;
  const animations = useMemo(
    () =>
      Object.entries(sprite.animations ?? {})
        .filter(([, def]) => def.frames.length > 0 && authored !== isMugenAnimation(def))
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })),
    [authored, sprite.animations]
  );
  const focusAnimation =
    studio.focus.entityId === entity.entity_id && studio.focus.animation
      ? studio.focus.animation
      : null;
  const animationName =
    focusAnimation && animations.some(([name]) => name === focusAnimation) ? focusAnimation : animations[0]?.[0] ?? null;
  const def: AnimationDef | null = animationName ? sprite.animations?.[animationName] ?? null : null;
  const occurrences = useMemo(() => (def ? describeOccurrences(def, tickRate) : []), [def, tickRate]);
  const selected =
    occurrences.find((occ) => occ.id === studio.focus.occurrenceId) ?? occurrences[0] ?? null;

  const users = authored ? [entity] : modelUsers(activeScene?.entities ?? [], sprite);
  // Registro de sons é único por ROM: qualquer som do projeto pode ser usado num evento.
  const sfxSources = new Map<string, string>();
  for (const candidate of activeScene?.entities ?? []) {
    for (const [action, path] of Object.entries(candidate.components.audio?.sfx ?? {})) {
      if (path.trim() && !sfxSources.has(action)) sfxSources.set(action, path);
    }
  }
  const sfxNames = [...sfxSources.keys()].sort();

  const { src } = useProjectAssetVisualState({ projectDir: activeProjectDir, relativePath: sprite.asset });
  const sheet = useSheetGeometry(src);

  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [durationPreview, setDurationPreview] = useState<{ id: string; ticks: number } | null>(null);
  const durationDrag = useRef<{ x: number; ticks: number; id: string; revision: number } | null>(null);
  const [aligning, setAligning] = useState(false);
  const [socketMarker, setSocketMarker] = useState<Transform | null>(null);
  const [reference, setReference] = useState<{ id: string; anchor: Transform } | null>(null);
  const [anchorDraft, setAnchorDraft] = useState<{ x: string; y: string }>({ x: "", y: "" });
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string; conflicts?: string[] } | null>(null);
  const [eventTick, setEventTick] = useState("0");
  const [eventSound, setEventSound] = useState("");
  const [playing, setPlaying] = useState(false);
  const [pausedPreviewTick, setPausedPreviewTick] = useState<number | null>(null);
  const [manualPreviewZoom, setPreviewZoom] = useState<number | null>(null);
  const [previewSpace, setPreviewSpace] = useState({ width: 0, height: 0 });
  const [previewHost, setPreviewHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!previewHost || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPreviewSpace((current) => current.width === width && current.height === height ? current : { width, height });
    });
    observer.observe(previewHost);
    return () => observer.disconnect();
  }, [previewHost]);
  const [selectedBox, setSelectedBox] = useState<{ kind: BoxKind; index: number } | null>(() => {
    const [kind, index] = studio.focus.boxKey?.split(":") ?? [];
    return (kind === "clsn1" || kind === "clsn2") && /^\d+$/.test(index ?? "") ? { kind, index: Number(index) } : null;
  });
  const [drag, setDrag] = useState<{
    kind: BoxKind;
    index: number;
    mode: "move" | "resize";
    startX: number;
    startY: number;
    original: MugenCollisionBox;
    preview: MugenCollisionBox;
  } | null>(null);
  const [boxDraft, setBoxDraft] = useState<Record<string, string>>({});
  const [onion, setOnion] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showGrid, setShowGrid] = useState(false);
  const [showPivot, setShowPivot] = useState(true);
  const [showGround, setShowGround] = useState(true);
  const [showSilhouette, setShowSilhouette] = useState(false);
  const [animQuery, setAnimQuery] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [batchDx, setBatchDx] = useState("0");
  const [batchDy, setBatchDy] = useState("0");
  const [batchTicks, setBatchTicks] = useState("");
  const [candidateCell, setCandidateCell] = useState("");
  const [candidatePage, setCandidatePage] = useState(0);
  const [compareZoom, setCompareZoom] = useState(1);
  const [fpsDraft, setFpsDraft] = useState<string | null>(null);
  const draggedOccurrence = useRef<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const playTick = useRef(0);
  const [, forceRender] = useState(0);

  // Prévia aproximada nos ticks do projeto, incluindo o último quadro sem repetição.
  useEffect(() => {
    if (!playing || !def) return;
    const end = totalTicks(def, tickRate);
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const step = (now: number) => {
      acc += now - last;
      last = now;
      // Velocidade só inspeciona. O tick gravado continua 1/tickRate s.
      const elapsed = Math.floor((acc * playbackSpeed) / (1000 / tickRate));
      if (elapsed) {
        acc -= (elapsed * (1000 / tickRate)) / playbackSpeed;
        playTick.current += elapsed;
        if (end !== null && !def.loop && playTick.current >= end) {
          setPausedPreviewTick(end);
          setPlaying(false);
          return;
        }
        forceRender((v) => v + 1);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, def, tickRate, playbackSpeed]);

  async function addSound() {
    try {
      const started = useEditorStore.getState();
      const imported = await chooseAndImportAudio(activeProjectDir);
      if (!imported) return;
      const editor = useEditorStore.getState();
      if (editor.projectSessionId !== started.projectSessionId || editor.activeScenePath !== started.activeScenePath
        || editor.selectedEntityId !== entity.entity_id || editor.studio.focus.animation !== started.studio.focus.animation
        || editor.studio.focus.occurrenceId !== started.studio.focus.occurrenceId) {
        editor.logMessage("warn", "O foco mudou durante a importação. O arquivo ficou na biblioteca original, sem vínculo novo.");
        return;
      }
      const current = editor.activeScene?.entities.find((candidate) => candidate.entity_id === entity.entity_id);
      if (!current) return;
      const action = sfxActionFromPath(imported.relative_path,
        editor.activeScene?.entities.map(actor => actor.components.audio?.sfx ?? {}));
      const audio = current.components.audio ?? { sfx: {} };
      updateEntity(entity.entity_id, { components: { audio: { ...audio, sfx: { ...audio.sfx, [action]: imported.relative_path } } } });
      setEventSound(action);
      setMessage({
        tone: "info",
        text: `Som “${action}” adicionado (${imported.relative_path})${imported.report.warnings.length ? ` — ${imported.report.warnings.join("; ")}` : ""}.`,
      });
    } catch (cause) {
      setMessage({ tone: "error", text: cause instanceof Error ? cause.message : String(cause) });
    }
  }

  async function previewSound(action: string) {
    const path = sfxSources.get(action);
    if (!path) return;
    try {
      const bytes = await readProjectAssetBytes(activeProjectDir, path);
      const context = new AudioContext();
      const buffer = await context.decodeAudioData(new Uint8Array(bytes).buffer);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => void context.close();
      source.start();
    } catch (cause) {
      setMessage({ tone: "error", text: `Prévia do som falhou: ${cause instanceof Error ? cause.message : String(cause)}` });
    }
  }

  useEffect(() => {
    if (!drag) return;
    const onMove = (event: PointerEvent) => {
      const dx = Math.round((event.clientX - drag.startX) / scale);
      const dy = Math.round((event.clientY - drag.startY) / scale);
      const o = drag.original;
      setDrag((current) =>
        current && {
          ...current,
          preview: current.mode === "move" ? moveBoxBy(o, dx, dy) : { x1: Math.min(o.x1, o.x2), y1: Math.min(o.y1, o.y2), x2: Math.max(o.x1, o.x2) + dx, y2: Math.max(o.y1, o.y2) + dy },
        }
      );
    };
    const onUp = () => {
      const finished = drag;
      setDrag(null);
      if (!finished || !selected) return;
      const p = finished.preview;
      const o = finished.original;
      if (p.x1 === o.x1 && p.y1 === o.y1 && p.x2 === o.x2 && p.y2 === o.y2) return;
      commit(setOccurrenceBox(def!, selected.id, finished.kind, finished.index, p), `caixa ${finished.kind === "clsn1" ? "de ataque" : "de corpo"} ${finished.index + 1} ${finished.mode === "move" ? "movida" : "redimensionada"}`);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  });

  function selectAnimation(name: string) {
    setFpsDraft(null);
    setCandidateCell("");
    setPlaying(false);
    setPausedPreviewTick(null);
    setDurationDraft(null);
    setDurationPreview(null);
    durationDrag.current = null;
    setReference(null);
    setAnchorDraft({ x: "", y: "" });
    setMessage(null);
    const nextIds = sprite.animations?.[name] ? occurrenceIds(sprite.animations[name]) : [];
    const keep = selected && nextIds.includes(selected.id) ? selected.id : null;
    setPicked(keep ? [keep] : []);
    refineStudioFocus({ entityId: entity.entity_id, animation: name, occurrenceId: keep, eventId: null });
  }

  function selectOccurrence(occ: TimelineOccurrence, event?: { ctrlKey?: boolean; metaKey?: boolean }) {
    if (event?.ctrlKey || event?.metaKey) {
      setPicked((current) => {
        const base = current.length > 0 ? current : selected ? [selected.id] : [];
        return base.includes(occ.id) ? base.filter((id) => id !== occ.id) : [...base, occ.id];
      });
      return;
    }
    setPicked([occ.id]);
    setCandidateCell("");
    setPlaying(false);
    setPausedPreviewTick(null);
    setDurationDraft(null);
    setMessage(null);
    setSelectedBox(null);
    setBoxDraft({});
    setSocketMarker(null);
    setDrag(null);
    setEventTick("0");
    const mark = def?.pose_alignment?.[occ.id]?.anchor;
    setAnchorDraft(mark ? { x: String(mark.x), y: String(mark.y) } : { x: "", y: "" });
    refineStudioFocus({ entityId: entity.entity_id, animation: animationName, occurrenceId: occ.id, boxKey: null, eventId: null });
  }

  function stepOccurrence(delta: number) {
    if (!occurrences.length) return;
    setPlaying(false);
    setPausedPreviewTick(null);
    const index = (((selected?.index ?? 0) + delta) % occurrences.length + occurrences.length) % occurrences.length;
    const next = occurrences[index];
    if (next) selectOccurrence(next);
  }

  function togglePlay() {
    if (!def) return;
    const end = totalTicks(def, tickRate);
    if (playing) {
      setPausedPreviewTick(playTick.current);
    } else {
      playTick.current = pausedPreviewTick !== null && (def.loop || end === null || pausedPreviewTick < end)
        ? pausedPreviewTick
        : selected?.startTick ?? 0;
    }
    setPlaying(!playing);
  }

  function applyPhase(phase: CombatPhase | "") {
    if (!def) return;
    const targets = picked.length > 0 ? picked : selected ? [selected.id] : [];
    if (!targets.length) return;
    commit(assignPhases(def, targets, phase), phase ? `Fase ${phase} nas ocorrências selecionadas.` : "Fase removida das ocorrências selecionadas.");
  }

  /** Aplica a nova animação no alcance mostrado, numa só entrada de desfazer. */
  function commit(result: TimelineResult, description: string): boolean {
    if (!result.ok) {
      setMessage({ tone: "error", text: result.message, conflicts: result.conflicts });
      return false;
    }
    if (!animationName) return false;
    const editor = useEditorStore.getState();
    const scene = editor.activeScene;
    if (!scene) return false;
    const source = editor.activeSceneSource?.scene_id === scene.scene_id ? editor.activeSceneSource : scene;
    const sprites = new Map(users.map((user) => [user.entity_id, user.components.sprite!]));
    const replaceAnimation = (current: Scene): Scene => ({
      ...current, entities: current.entities.map((actor) => {
        const initial = sprites.get(actor.entity_id);
        if (!initial) return actor;
        const currentSprite = actor.components.sprite ?? initial;
        return { ...actor, components: {
          ...actor.components,
          sprite: { ...currentSprite, animations: { ...currentSprite.animations, [animationName]: result.def } },
        } };
      }),
    });
    editor.replaceScenesWithHistory(replaceAnimation(scene), replaceAnimation(source));
    setMessage({ tone: "info", text: description });
    logMessage("info", `[Personagem] ${description}${authored ? "" : ` (${users.length} uso(s) do modelo)`}`);
    return true;
  }

  useEffect(() => {
    if (!def || !animationName) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      const panel = panelRef.current;
      if (!panel || !(target instanceof Element)) return;
      if (!panel.contains(target) && (target !== document.body || document.querySelector('[data-testid="character-timeline"]') !== panel)) return;
      if (target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return;
      if (event.key === " " || event.code === "Space") {
        if (target.closest("button, input, summary")) return;
        event.preventDefault();
        togglePlay();
        return;
      }
      if (event.key === "ArrowLeft" || event.key === ",") {
        event.preventDefault();
        stepOccurrence(-1);
        return;
      }
      if (event.key === "ArrowRight" || event.key === ".") {
        event.preventDefault();
        stepOccurrence(1);
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        setPlaybackSpeed((speed) => {
          const next = event.key === "ArrowUp" ? speed * 2 : speed / 2;
          return Math.min(4, Math.max(0.25, next));
        });
        return;
      }
      if (event.key === "g" || event.key === "G") {
        event.preventDefault();
        setShowGrid((value) => !value);
        return;
      }
      if (event.key === "o" || event.key === "O") {
        event.preventDefault();
        setOnion((value) => !value);
        return;
      }
      const phaseKey: Record<string, CombatPhase> = { "1": "startup", "2": "active", "3": "recovery" };
      const phase = phaseKey[event.key];
      if (phase) {
        event.preventDefault();
        applyPhase(phase);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!def || !animationName) {
    return (
      <div data-testid="character-timeline-empty" className="p-4 text-sm text-[#a6adc8]">
        Esta entidade não tem animações com quadros editáveis.
      </div>
    );
  }

  const total = totalTicks(def, tickRate);
  const playIndex = (() => {
    if (!playing && pausedPreviewTick === null) return selected?.index ?? 0;
    const time = playing ? playTick.current : pausedPreviewTick ?? 0;
    const loopIndex = def.loop_start ?? 0;
    const loopAt = occurrences[loopIndex]?.startTick ?? 0;
    if (total && time >= total && !def.loop) return occurrences.length - 1;
    let t = total && time >= total ? loopAt + ((time - loopAt) % (total - loopAt)) : time;
    for (const occ of occurrences) {
      if (occ.ticks <= 0) return occ.index;
      if (t < occ.ticks) return occ.index;
      t -= occ.ticks;
    }
    return 0;
  })();
  const shown = occurrences[playIndex] ?? selected;
  const shownFrame: MugenAnimationFrame | undefined = def.mugen_frames?.[shown?.index ?? 0];
  const pivot = sprite.pivot ?? { x: 0, y: 0 };
  const padX = previewSpace.width ? Math.min(80, Math.max(8, Math.floor(previewSpace.width * .09))) : 80;
  const padY = previewSpace.height ? Math.min(30, Math.max(6, Math.floor(previewSpace.height * .10))) : 30;
  const fittedZoom = previewSpace.width && previewSpace.height
    ? Math.min(12, Math.max(.125, Math.floor(Math.min(
      (previewSpace.width - 2 * padX) / sprite.frame_width,
      (previewSpace.height - 2 * padY) / sprite.frame_height,
    ) * 8) / 8))
    : authored ? Math.min(5, Math.max(1, Math.floor(160 / Math.max(sprite.frame_width, sprite.frame_height)))) : 3;
  const previewZoom = manualPreviewZoom ?? (fittedZoom >= 1 ? Math.floor(fittedZoom) : fittedZoom);
  const scale = previewZoom;
  const stage = { w: sprite.frame_width * scale + 2 * padX, h: sprite.frame_height * scale + 2 * padY };
  const axis = authored ? { x: padX + pivot.x * scale, y: padY + pivot.y * scale } : { x: stage.w / 2, y: stage.h - padY };
  const currentAnchor = anchorDraft.x.trim() && anchorDraft.y.trim()
    ? { x: Number(anchorDraft.x), y: Number(anchorDraft.y) } : null;
  const alignment = authored && aligning && reference && selected && currentAnchor && reference.id !== selected.id
    ? alignPoseSupport(def, reference, { id: selected.id, anchor: currentAnchor }, { width: sprite.frame_width, height: sprite.frame_height })
    : null;
  const previewDef = alignment?.ok ? alignment.def : def;
  const imageAt = (frame: MugenAnimationFrame | undefined, occurrence: TimelineOccurrence) => {
    const offset = previewDef.pose_alignment?.[occurrence.id]?.offset ?? { x: 0, y: 0 };
    return {
      left: axis.x + ((frame?.axis?.x ?? 0) - pivot.x + offset.x) * scale,
      top: axis.y + ((frame?.axis?.y ?? 0) - pivot.y + offset.y) * scale,
    };
  };
  const previous = shown && shown.index > 0 ? occurrences[shown.index - 1] : null;
  const nextOccurrence = shown && shown.index + 1 < occurrences.length ? occurrences[shown.index + 1] : null;
  const phases = occurrencePhases(def);
  const summary = phaseSummary(def, tickRate);
  const sheetCells = sheet
    ? Math.ceil(sheet.width / sprite.frame_width) * Math.ceil(sheet.height / sprite.frame_height)
    : undefined;
  const measureBounds = (index: number) => sheet?.bounds(index, sprite.frame_width, sprite.frame_height) ?? null;
  const visibleBase = (index: number) => measureBounds(index)?.bottom ?? null;
  const bounds = shown ? measureBounds(shown.image) : null;
  const diagnostics = frameDataDiagnostics(def, {
    pivotY: pivot.y,
    frameHeight: sprite.frame_height,
    sheetFrames: sheetCells,
    visibleBase,
  });
  const shownPhase = shown ? phases[shown.index] ?? "" : "";
  const attackGated = phaseInUse(def);
  const savedAnchor = authored && shown ? def.pose_alignment?.[shown.id]?.anchor : null;
  const boxOrigin = authored && shown ? imageAt(shownFrame, shown) : { left: axis.x, top: axis.y };
  const selectedBoxData = selected && selectedBox ? occurrenceBoxes(def, selected.id, selectedBox.kind)[selectedBox.index] : null;
  const query = animQuery.trim().toLocaleLowerCase();
  const entityName = getEntityDisplayName(entity);
  const candidateIndex = candidateCell.trim() === "" ? null : Number(candidateCell);
  const candidateCount = Math.min(sheetCells ?? 0, 4096);
  const page = Math.min(candidatePage, Math.max(0, Math.ceil(candidateCount / CANDIDATES_PER_PAGE) - 1));
  const pageStart = page * CANDIDATES_PER_PAGE;
  const candidateValid = candidateIndex !== null && Number.isInteger(candidateIndex) && candidateIndex >= 0 && candidateIndex < candidateCount;
  const otherActors = authored ? (activeScene?.entities ?? []).filter((actor) =>
    actor.entity_id !== entity.entity_id && nativeAnimationNames(actor.components.sprite, activeTarget, projectSourceKind).length > 0
  ).filter((actor) => {
    const names = nativeAnimationNames(actor.components.sprite, activeTarget, projectSourceKind);
    return !query || getEntityDisplayName(actor).toLocaleLowerCase().includes(query) || names.some((name) => name.toLocaleLowerCase().includes(query));
  }) : [];

  function editSequence(occ: TimelineOccurrence, action: "duplicate" | "remove") {
    if (!def) return;
    const result = editNativeOccurrence(def, occ.id, action);
    if (commit(result, action === "duplicate" ? "Quadro duplicado." : "Quadro removido.") && result.ok) {
      const index = action === "duplicate" ? occ.index + 1 : Math.min(occ.index, result.def.frames.length - 1);
      const nextId = occurrenceIds(result.def)[index];
      setPlaying(false);
      setPausedPreviewTick(null);
      setDurationDraft(null);
      setCandidateCell("");
      setSelectedBox(null);
      setPicked([nextId]);
      refineStudioFocus({ occurrenceId: nextId, boxKey: null, eventId: null });
    }
  }

  function applyBaseFps(uniform = false) {
    if (!def) return;
    const result = setAnimationBaseFps(def, fpsDraft ?? String(def.fps), tickRate, uniform);
    if (commit(result, uniform ? "FPS base aplicado a todos os quadros." : "FPS base atualizado.")) setFpsDraft(null);
  }
  function commitTicks(occ: TimelineOccurrence, ticks: number) {
    if (ticks !== occ.ticks) {
      commit(setOccurrenceDuration(def!, occ.id, String(ticks), tickRate),
        `${animationName} ocorrência ${occ.index + 1}: ${occ.ticks} → ${ticks} ticks`);
    }
  }

  function openInspectorSection(section: string) {
    const target = panelRef.current?.querySelector<HTMLElement>(`[data-animation-section="${section}"]`);
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.scrollIntoView({ block: "start" });
    (target.querySelector("summary") ?? target).focus({ preventScroll: true });
  }

  return (
    <TimelineLayout entity={entity} animation={animationName} occurrence={selected?.id} panelRef={panelRef}>
      <aside aria-label="Animações do personagem" className="character-library">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-[color:var(--rds-text-primary)]">Animações</h2>
          <span className="rounded bg-[#1e293b] px-1 text-[9px] uppercase text-[#94a3b8]">Experimental</span>
        </div>
        <p className="mb-2 text-[10px] text-[#94a3b8]" data-testid="character-breadcrumb">
          {entityName} · {animationName} · ocorrência {selected ? selected.index + 1 : "—"}
          {authored ? "" : " · MUGEN importado"}
        </p>
        <input
          data-testid="character-anim-search"
          type="search"
          value={animQuery}
          aria-label={authored ? "Buscar personagem ou animação" : "Buscar animação"}
          placeholder={authored ? "Personagem ou animação" : "Buscar animação"}
          onChange={(event) => setAnimQuery(event.target.value)}
          className="mb-2 w-full rounded border border-[#334155] bg-[#11111b] px-1 py-0.5"
        />
        <ul className="space-y-1">
          {animations.filter(([name]) => name.toLocaleLowerCase().includes(query) || entityName.toLocaleLowerCase().includes(query)).map(([name, anim]) => (
            <li key={name}>
              <button
                type="button"
                data-testid={`character-anim-${name}`}
                aria-pressed={name === animationName}
                onClick={() => selectAnimation(name)}
                className={`w-full rounded px-2 py-1 text-left ${name === animationName ? "bg-[#312e81] text-white" : "hover:bg-[#1e293b]"}`}
              >
                {name}
                <span className="ml-1 text-[10px]">{describeAnimationRate(anim, tickRate)}</span>
              </button>
            </li>
          ))}
        </ul>
        {otherActors.length > 0 && <ul aria-label="Outros personagens" className="character-other-actors">
          {otherActors.map((actor) => {
            const names = nativeAnimationNames(actor.components.sprite, activeTarget, projectSourceKind);
            const match = query ? names.find((name) => name.toLocaleLowerCase().includes(query)) : undefined;
            return <li key={actor.entity_id}><button type="button" onClick={() => {
              setSelectedEntityId(actor.entity_id);
              refineStudioFocus({ entityId: actor.entity_id, animation: match ?? names[0], occurrenceId: null, boxKey: null, eventId: null });
            }}>{getEntityDisplayName(actor)} <small>{names.length} {names.length === 1 ? "ação" : "ações"}</small></button></li>;
          })}
        </ul>}
        {authored && selected ? <button
          type="button" data-testid="character-open-pixels"
          title="Abra o quadro no editor de pixels para tratar cores, gerar sequências clássicas e montar os estágios de profundidade do atlas"
          className="mt-2 rounded border border-[#45475a] px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#89b4fa]"
          onClick={() => openStudioEditor({ focus: { task: "pixels", entityId: entity.entity_id, animation: animationName, occurrenceId: selected.id } })}
        >{resolveLinkedPixelAsset(entity) ? "Editar pixels do atlas" : "Abrir editor de pixels"}</button> : null}
      </aside>

      <section aria-label="Prévia do quadro" className="character-stage">
        <div className="character-transport">
          <button
            type="button"
            data-testid="character-step-back"
            aria-label="Quadro anterior"
            title="Ocorrência anterior"
            onClick={() => stepOccurrence(-1)}
            className="rounded border border-[#334155] px-2 py-0.5"
          >
            <Icon name="previous-frame" size={15} />
          </button>
          <button
            type="button"
            data-testid="character-play" aria-pressed={playing}
            data-tool-hint={playing ? "Pausar animação" : "Reproduzir animação"}
            onClick={togglePlay}
            className="rounded border border-[#334155] px-2 py-0.5"
          >
            <Icon name={playing ? "pause" : "play"} size={16} />
            <span className="sr-only">{playing ? "Pausar" : "Reproduzir"}</span>
          </button>
          <button
            type="button"
            data-testid="character-step"
            title="Avançar para a próxima ocorrência"
            onClick={() => stepOccurrence(1)}
            className="rounded border border-[#334155] px-2 py-0.5"
          >
            <Icon name="next-frame" size={15} />
            <span className="sr-only">Próximo quadro</span>
          </button>
          {authored && selected ? (
            <button type="button" data-testid="character-open-duration-code"
              className="shrink-0 rounded border border-[#45475a] px-2 py-0.5"
              title="Abrir a duração da ocorrência selecionada no editor C"
              onClick={() => {
                refineStudioFocus({ entityId: entity.entity_id, animation: animationName, occurrenceId: selected.id });
                useCodeFocusStore.getState().setLogicView("code");
                openStudioEditor({ focus: { task: "actions", entityId: entity.entity_id, animation: animationName, occurrenceId: selected.id } });
              }}>
              Ver duração no C
            </button>
          ) : null}
          <label className="flex items-center gap-1">
            <span>Prévia</span>
            <select data-testid="character-speed" value={playbackSpeed}
              onChange={(event) => setPlaybackSpeed(Number(event.target.value))}
              aria-label="Velocidade da prévia" title="Altera apenas a reprodução no editor">
              {[0.25, 0.5, 1, 2, 4].map((speed) => <option key={speed} value={speed}>{speed}×</option>)}
            </select>
          </label>
          <div className="character-visibility" role="group" aria-label="Visibilidade da prévia">
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="character-onion" data-studio-command="onion" checked={onion} onChange={(e) => setOnion(e.target.checked)} />
            Quadros vizinhos
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="character-grid" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
            Grade
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="character-pivot-toggle" checked={showPivot} onChange={(e) => setShowPivot(e.target.checked)} />
            Pivô
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="character-ground-toggle" checked={showGround} onChange={(e) => setShowGround(e.target.checked)} />
            Chão
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" data-testid="character-silhouette" checked={showSilhouette} onChange={(e) => setShowSilhouette(e.target.checked)} />
            Silhueta
          </label>
          </div>
          {authored ? (
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid="character-loop" checked={def.loop}
                onChange={(event) => commit({ ok: true, def: { ...def, loop: event.target.checked } }, "Repetição da animação atualizada.")} />
              Repetir
            </label>
          ) : null}
          <div className="flex items-center gap-1" role="group" aria-label="Zoom da prévia">
            <button type="button" aria-pressed={manualPreviewZoom === null} onClick={() => setPreviewZoom(null)}
              title="Ajustar a prévia ao espaço disponível" className="rounded border border-[#45475a] px-1 py-0.5">Ajustar</button>
            <button type="button" data-testid="character-scale-1x" title={`${sprite.frame_width}×${sprite.frame_height} px nativos`}
              onClick={() => setPreviewZoom(1)} aria-pressed={manualPreviewZoom === 1} className="rounded border border-[#45475a] px-1 py-0.5">1×</button>
            <span className="font-mono text-[10px] text-[#94a3b8]">{sprite.frame_width}×{sprite.frame_height}</span>
            <button type="button" aria-label="Reduzir zoom da prévia" disabled={previewZoom <= 1}
              onClick={() => setPreviewZoom(Math.max(1, Math.ceil(previewZoom) - 1))} className="min-h-6 min-w-6 rounded border border-[#45475a] disabled:opacity-45">−</button>
            <span className="font-mono">{previewZoom}×</span>
            <button type="button" aria-label="Ampliar zoom da prévia" disabled={previewZoom >= 12}
              onClick={() => setPreviewZoom(Math.min(12, Math.floor(previewZoom) + 1))} className="min-h-6 min-w-6 rounded border border-[#45475a] disabled:opacity-45">+</button>
          </div>
          {authored && onAnimateInScene && <button type="button" data-testid="character-preview-in-scene" className="rounded border px-2 py-1"
            onClick={onAnimateInScene} title="Abrir a cena e a timeline na mesa Animar">Ver pose na cena</button>}
        </div>
        <div ref={setPreviewHost} className="character-stage-scroll" tabIndex={0} aria-label="Palco da animação">
          <div
            data-testid="character-preview"
            data-shown-occurrence={shown?.id ?? ""}
            className="character-sprite-stage"
            style={{ width: stage.w, height: stage.h }}
          >
            {showGround ? (
              <div data-testid="character-ground" aria-hidden="true" className="absolute right-0 left-0 h-px bg-[#10B981]" style={{ top: axis.y }} />
            ) : null}
            {onion && previous ? (
              <div
                aria-hidden="true"
                data-testid="character-onion-previous"
                className="character-ghost character-ghost-previous"
                style={{ ...imageAt(def.mugen_frames?.[previous.index], previous), ...cellStyle(src, sheet, sprite, previous.image, scale) }}
              />
            ) : null}
            {onion && nextOccurrence ? (
              <div
                aria-hidden="true"
                data-testid="character-onion-next"
                className="character-ghost character-ghost-next"
                style={{ ...imageAt(def.mugen_frames?.[nextOccurrence.index], nextOccurrence), ...cellStyle(src, sheet, sprite, nextOccurrence.image, scale) }}
              />
            ) : null}
            {showSilhouette && shown ? (
              <div
                aria-hidden="true"
                data-testid="character-silhouette-image"
                className="absolute"
                style={{
                  ...imageAt(shownFrame, shown),
                  left: imageAt(shownFrame, shown).left - 4,
                  ...cellStyle(src, sheet, sprite, shown.image, scale),
                  filter: "brightness(0)",
                }}
              />
            ) : null}
            {shown ? (
              <div
                data-testid="character-preview-image"
                data-image={shown.image}
                data-phase={shownPhase}
                className="absolute"
                style={{ ...imageAt(shownFrame, shown), ...cellStyle(src, sheet, sprite, shown.image, scale) }}
              />
            ) : null}
            {showGrid && shown ? (
              <div
                data-testid="character-pixel-grid"
                aria-hidden="true"
                className="pointer-events-none absolute"
                style={{
                  ...imageAt(shownFrame, shown),
                  width: sprite.frame_width * scale,
                  height: sprite.frame_height * scale,
                  backgroundImage: "linear-gradient(to right, rgba(148,163,184,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.45) 1px, transparent 1px)",
                  backgroundSize: `${MD_CELL * scale}px ${MD_CELL * scale}px`,
                }}
              />
            ) : null}
            {authored && shown && activeScene?.entities.map((accessory) => {
              const link = accessory.components.pose_attachment;
              const child = accessory.components.sprite;
              if (!child || link?.actor !== entity.entity_id) return null;
              const point = occurrenceSocket(def, shown.id, link.socket);
              if (!point) return null;
              const origin = imageAt(shownFrame, shown);
              return <SocketPreview key={accessory.entity_id} entity={accessory} projectDir={activeProjectDir}
                x={origin.left + (point.x + link.offset.x - (child.pivot?.x ?? 0)) * scale}
                y={origin.top + (point.y + link.offset.y - (child.pivot?.y ?? 0)) * scale} scale={scale} />;
            })}
            {authored && aligning && shown && shown.id === selected?.id && !playing ? (
              <button type="button" className="absolute z-10 cursor-crosshair rounded-sm focus-visible:ring-2 focus-visible:ring-[#89b4fa]"
                aria-label="Marcar o ponto de apoio na imagem"
                style={{ ...imageAt(shownFrame, shown), width: sprite.frame_width * scale, height: sprite.frame_height * scale }}
                onClick={(event) => {
                  if (event.detail === 0) {
                    document.getElementById("character-anchor-x")?.focus();
                    return;
                  }
                  const box = event.currentTarget.getBoundingClientRect();
                  setAnchorDraft({ x: String(Math.floor((event.clientX - box.left) / scale)), y: String(Math.floor((event.clientY - box.top) / scale)) });
                }}>
                {currentAnchor && Number.isInteger(currentAnchor.x) && Number.isInteger(currentAnchor.y) ? (
                  <span className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[#f59e0b]"
                    style={{ left: (currentAnchor.x + 0.5) * scale, top: (currentAnchor.y + 0.5) * scale }} />
                ) : null}
              </button>
            ) : null}
            {shown && savedAnchor && !aligning && !playing ? (
              <span className="pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white bg-[#f59e0b]"
                title="Ponto de apoio"
                style={{ left: imageAt(shownFrame, shown).left + (savedAnchor.x + 0.5) * scale,
                  top: imageAt(shownFrame, shown).top + (savedAnchor.y + 0.5) * scale }} />
            ) : null}
            {socketMarker && shown?.id === selected?.id && !playing && !aligning && (
              <button type="button" data-testid="pose-socket-mark" aria-label="Marcar encaixe na pose"
                className="absolute z-10 cursor-crosshair focus-visible:ring-2 focus-visible:ring-[#89b4fa]"
                style={{ ...imageAt(shownFrame, shown), width: sprite.frame_width * scale, height: sprite.frame_height * scale }}
                onClick={(event) => {
                  if (event.detail === 0) {
                    document.getElementById("pose-socket-x")?.focus();
                    return;
                  }
                  const rect = event.currentTarget.getBoundingClientRect();
                  setSocketMarker({ x: Math.floor((event.clientX - rect.left) / scale), y: Math.floor((event.clientY - rect.top) / scale) });
                }}>
                {Number.isInteger(socketMarker.x) && Number.isInteger(socketMarker.y) && (
                  <span className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 border border-white bg-[#22d3ee]"
                    style={{ left: (socketMarker.x + 0.5) * scale, top: (socketMarker.y + 0.5) * scale }} />
                )}
              </button>
            )}
            {shown ? (["clsn2", "clsn1"] as BoxKind[]).flatMap((kind) =>
              occurrenceBoxes(def, shown.id, kind).map((raw, i) => {
                const box = drag && drag.kind === kind && drag.index === i && !playing ? drag.preview : raw;
                const r = boxRect(box);
                if (!r) return null;
                const attack = kind === "clsn1";
                if (attack && attackGated && phases[shown.index] !== "active") return null;
                const isSelected = selectedBox?.kind === kind && selectedBox.index === i;
                const editable = !playing && shown?.id === selected?.id;
                const origin = authored ? "desta ocorrência" : shownFrame?.clsn_edited ? "editada" : "importada";
                return (
                  <div
                    key={`${kind}-${i}`}
                    data-testid={attack ? "character-box-attack" : "character-box-body"}
                    data-box={`${kind}:${i}`}
                    data-rect={`${box.x1},${box.y1},${box.x2},${box.y2}`}
                    role="button"
                    tabIndex={editable ? 0 : -1}
                    aria-label={`${attack ? "Ataque" : "Corpo"} ${i + 1} (${origin})`}
                    title={`${attack ? "Ataque" : "Corpo"}, ${origin}. Arraste para mover. Use o canto para redimensionar ou as setas para mover 1 px.`}
                    className={`absolute border-2 ${attack ? "border-dashed border-[#f97316] bg-[#f97316]/15" : "border-[#3b82f6] bg-[#3b82f6]/10"} ${isSelected ? "outline outline-2 outline-white" : ""} ${editable ? "cursor-move" : ""}`}
                    style={{ left: boxOrigin.left + r.x * scale, top: boxOrigin.top + r.y * scale, width: r.w * scale, height: r.h * scale }}
                    onPointerDown={(event) => {
                      if (!editable || !selected) return;
                      event.preventDefault();
                      setSelectedBox({ kind, index: i });
                      refineStudioFocus({ entityId: entity.entity_id, animation: animationName, occurrenceId: selected.id, boxKey: `${kind}:${i}` });
                      const target = event.target as HTMLElement;
                      setDrag({ kind, index: i, mode: target.dataset.handle ? "resize" : "move", startX: event.clientX, startY: event.clientY, original: raw, preview: raw });
                    }}
                    onKeyDown={(event) => {
                      if (!editable || !selected) return;
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedBox({ kind, index: i });
                        refineStudioFocus({ boxKey: `${kind}:${i}` });
                        requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="character-box-fields"] input')?.focus());
                        return;
                      }
                      const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
                      const d = step[event.key];
                      if (!d) return;
                      event.preventDefault();
                      commit(setOccurrenceBox(def, selected.id, kind, i, moveBoxBy(raw, d[0], d[1])), `caixa ${attack ? "de ataque" : "de corpo"} ${i + 1} movida`);
                    }}
                  >
                    {editable ? (
                      <span
                        data-handle="resize"
                        data-testid={`character-box-handle-${kind}-${i}`}
                        className="absolute -bottom-1 -right-1 h-2.5 w-2.5 cursor-se-resize bg-white"
                      />
                    ) : null}
                  </div>
                );
              })
            ) : null}
            {showPivot ? (
              <div data-testid="character-pivot" aria-hidden="true" className="absolute h-2 w-2 -translate-x-1 -translate-y-1 rounded-full bg-[#10B981]" style={{ left: axis.x, top: axis.y }} title="Pivô" />
            ) : null}
          </div>
        </div>
        <div data-testid="character-telemetry" className="character-telemetry">
          <div>
            <strong>Quadro {shown ? shown.index + 1 : "—"}/{occurrences.length}</strong>
            {shownPhase && PHASE_COLOR[shownPhase] && ` · ${PHASE_LABEL[shownPhase as CombatPhase]}`}
            {shown && (shown.ticks > 0 ? ` · ${shown.ticks} ticks · ${Math.round(shown.ticks * 1000 / tickRate)} ms` : " · Mantido")}
            <span data-testid="character-total-ticks"> · Ciclo {total === null ? "sem fim" : `${total} ticks · ${Math.round(total * 1000 / tickRate)} ms`}</span>
          </div>
          <div>Célula {shown?.image ?? "—"} · {sprite.frame_width}×{sprite.frame_height} px · Pivô {pivot.x}, {pivot.y}
            {bounds && shown ? ` · Arte ${bounds.right - bounds.left}×${bounds.bottom - bounds.top} em ${bounds.left}, ${bounds.top}${authored ? ` · Chão ${groundGapPx(def, shown.id, pivot.y, sprite.frame_height, bounds.bottom)} px` : ""}` : " · Limites da arte indisponíveis"}
          </div>
          <div>
            Ataque {attackGated && shownPhase !== "active" ? "inativo" : shown?.attackBoxes ?? 0} · Corpo {shown?.bodyBoxes ?? 0}
            {!authored && " · Ataque (Clsn1) · Corpo (Clsn2)"}
          </div>
          {attackGated && <ul className="character-combat-summary" aria-label="Tempos de combate">
            {(["startup", "active", "recovery"] as const).map((phase) => (
              <li key={phase} style={{ borderColor: PHASE_COLOR[phase] }}>
                <strong>{PHASE_LABEL[phase]}</strong> {summary.counts[phase]}q · {summary[phase]}t · {summary[`${phase}Ms`]} ms
              </li>
            ))}
          </ul>}
        </div>
      </section>

      <aside aria-label="Propriedades da ocorrência" className="character-properties character-properties-with-nav">
        <nav aria-label="Ferramentas de animação" className="character-inspector-nav character-control-group">
          <button type="button" onClick={() => openInspectorSection("frame")}>Quadro</button>
          <button type="button" onClick={() => openInspectorSection("boxes")}>Caixas</button>
          <button type="button" onClick={() => openInspectorSection("candidates")}>Candidatos</button>
          <button type="button" onClick={() => openInspectorSection("diagnostics")}>Diagnóstico{diagnostics.length > 0 ? ` (${diagnostics.length})` : ""}</button>
        </nav>
        <div className="character-properties-body">
        <div
          data-testid="character-scope"
          className="rounded border border-[color:var(--rds-border-default)] bg-[color:var(--rds-surface-active)] px-2 py-1 text-[10px] font-medium text-[color:var(--rds-text-primary)]"
          title={authored ? "A arte continua compartilhada. Cada instância tem o próprio tempo e alinhamento."
            : "Animações MUGEN pertencem ao personagem: a edição vale para todas as instâncias que o usam."}
        >
          {authored ? "Editar esta instância" : `Editar modelo — ${users.length} uso${users.length === 1 ? "" : "s"}`}
        </div>
        <div className="character-control-group" role="group" aria-label="Histórico da cena">
          <button type="button" className="inline-flex items-center gap-1" disabled={!canUndo} onClick={undo}>
            <Icon name="undo" size={14} /> Desfazer
          </button>
          <button type="button" className="inline-flex items-center gap-1" disabled={!canRedo} onClick={redo}>
            <Icon name="redo" size={14} /> Refazer
          </button>
        </div>
        {message ? (
          <div
            role={message.tone === "error" ? "alert" : "status"}
            data-testid={`character-message-${message.tone}`}
            className={`rounded border px-2 py-1 text-[10px] ${message.tone === "error" ? "border-[#f38ba8] text-[#f38ba8]" : "border-[#334155] text-[#a6e3a1]"}`}
          >
            {message.text}
            {message.conflicts && selected && durationDraft ? (
              <button
                type="button"
                data-testid="character-retime-events"
                onClick={() => {
                  const ticks = Number(durationDraft);
                  const retimed = retimeEventsToFit(def, selected.id, ticks);
                  if (commit(setOccurrenceDuration(retimed, selected.id, durationDraft, tickRate), `eventos ajustados e duração ${durationDraft}`)) {
                    setDurationDraft(null);
                  }
                }}
                className="ml-1 rounded border border-[#f38ba8] px-1"
              >
                Ajustar eventos
              </button>
            ) : null}
          </div>
        ) : null}
        {selected ? (
          <>
            {authored && <div className="character-control-group">
              <label>FPS base <input type="number" min={1} max={tickRate} data-testid="character-base-fps"
                value={fpsDraft ?? String(def.fps)} onChange={(event) => setFpsDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyBaseFps();
                  }
                }} />
              </label>
              <button type="button" disabled={fpsDraft === null || fpsDraft === String(def.fps)} onClick={() => applyBaseFps()}>
                Aplicar FPS
              </button>
              <p data-testid="character-game-time" className="w-full text-[11px]" data-ticks={selected.ticks}
                data-rate={tickRate} data-occurrence={selected.id} data-preview={playbackSpeed}>
                {nativeAnimationNames(sprite, activeTarget, projectSourceKind).includes(animationName) ? "Tempo para o C" : "Tempo da cena"}
                {" · "}{selected.ticks} ticks a {tickRate} Hz ({Math.round(selected.ticks * 1000 / tickRate)} ms).
                {" "}{def.frame_durations ? "Os tempos por ocorrência têm prioridade sobre o FPS base." : "O FPS base define a duração de todas as ocorrências."}
                {" "}Prévia a {playbackSpeed}× só no editor.
              </p>
              {def.frame_durations && <><button type="button" onClick={() => applyBaseFps(true)}>
                Usar FPS base em todos
              </button></>}
            </div>}
            <div>
              <h3 tabIndex={-1} data-animation-section="frame" className="text-xs font-semibold text-[color:var(--rds-text-primary)]">Ocorrência {selected.index + 1}</h3>
              <p className="text-[10px] text-[#94a3b8]" data-testid="character-occurrence-origin">
                id {selected.id} · imagem {selected.image}
                {selected.source ? ` · SFF ${selected.source.group},${selected.source.image} (importado)` : authored ? " · Atlas do projeto" : " (origem desconhecida)"}
              </p>
            </div>
            <label className="block">
              <span className="mb-0.5 block">Duração desta ocorrência (ticks de 1/{tickRate} s)</span>
              <input
                data-testid="character-duration"
                type="text"
                inputMode="numeric"
                value={durationDraft ?? String(selected.ticks)}
                onChange={(event) => setDurationDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.stopPropagation();
                    setDurationDraft(null);
                    setMessage(null);
                  }
                  if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                }}
                onBlur={() => {
                  if (durationDraft === null || durationDraft === String(selected.ticks)) {
                    setDurationDraft(null);
                    return;
                  }
                  const ok = commit(
                    setOccurrenceDuration(def, selected.id, durationDraft, tickRate),
                    `${animationName} ocorrência ${selected.index + 1}: ${selected.ticks} → ${durationDraft} ticks`
                  );
                  if (ok) setDurationDraft(null);
                }}
                className="w-20 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono"
              />
              <span className="ml-1 text-[10px] text-[#94a3b8]">{describeTicks(selected.ticks, tickRate)}</span>
            </label>
            <label className="block">
              <span className="mb-0.5 block">Fase (1 startup, 2 active, 3 recovery)</span>
              <select
                data-testid="character-phase"
                value={phases[selected.index] && PHASE_COLOR[phases[selected.index]] ? phases[selected.index] : ""}
                onChange={(event) => applyPhase(event.target.value as CombatPhase | "")}
                className="rounded border border-[#45475a] bg-[#11111b] px-1"
                style={{ borderColor: PHASE_COLOR[phases[selected.index]] ?? undefined }}
              >
                <option value="">Sem fase</option>
                <option value="startup">Startup</option>
                <option value="active">Active</option>
                <option value="recovery">Recovery</option>
              </select>
            </label>
            {picked.length > 1 ? (
              <div data-testid="character-batch" className="space-y-1 rounded border border-[#334155] p-1">
                <p className="text-[10px]">{picked.length} ocorrências no lote. Um desfazer.</p>
                <div className="flex flex-wrap gap-1">
                  <label>ΔX
                    <input data-testid="character-batch-dx" value={batchDx} onChange={(event) => setBatchDx(event.target.value)}
                      className="ml-1 w-10 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono" />
                  </label>
                  <label>ΔY
                    <input data-testid="character-batch-dy" value={batchDy} onChange={(event) => setBatchDy(event.target.value)}
                      className="ml-1 w-10 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono" />
                  </label>
                  <button type="button" className="rounded border border-[#334155] px-1"
                    onClick={() => commit(nudgeOccurrenceOffsets(def, picked, Number(batchDx), Number(batchDy)), `Lote deslocado ${batchDx},${batchDy} px.`)}>
                    Mover
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  <input data-testid="character-batch-ticks" value={batchTicks} placeholder="ticks" onChange={(event) => setBatchTicks(event.target.value)}
                    className="w-14 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono" />
                  <button type="button" className="rounded border border-[#334155] px-1"
                    onClick={() => commit(setOccurrencesDuration(def, picked, batchTicks, tickRate), `Duração do lote: ${batchTicks} ticks.`)}>
                    Duração
                  </button>
                  {(["startup", "active", "recovery"] as const).map((phase) => (
                    <button key={phase} type="button" className="rounded border px-1" style={{ borderColor: PHASE_COLOR[phase] }}
                      onClick={() => applyPhase(phase)}>{phase}</button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" data-testid="character-snap-ground" className="rounded border border-[#10B981] px-1 py-0.5"
                disabled={!authored || !sheet}
                title={authored ? "Alinha a última linha visível ao chão." : "O eixo do quadro importado vem do arquivo AIR."}
                onClick={() => {
                  const targets = picked.length > 0 ? picked : [selected.id];
                  commit(snapBasesToPivot(def, targets, pivot.y, sprite.frame_height, (id) => {
                    const occurrence = occurrences.find((item) => item.id === id);
                    if (!occurrence) return null;
                    return visibleBase(occurrence.image);
                  }), "Base visível encaixada no chão.");
                }}>
                Encaixar no chão
              </button>
              <label className="flex items-center gap-1">
                <input data-testid="character-aerial" type="checkbox" checked={Boolean(def.aerial)}
                  onChange={(event) => commit({ ok: true, def: setAerial(def, event.target.checked) }, event.target.checked ? "Marcada como aérea." : "Marcada como no chão.")} />
                Aérea
              </label>
            </div>
            <details className="character-disclosure" data-animation-section="candidates">
              <summary><Icon name="compare-frames" size={15} /> Comparar e trocar quadro</summary>
              {candidateCount > 0 ? <>
                <div className="character-candidate-pair">
                  <figure><figcaption>Atual · {selected.image}</figcaption><div className="character-candidate-preview">
                    <div style={cellStyle(src, sheet, sprite, selected.image, compareZoom)} />
                  </div></figure>
                  <figure><figcaption>Candidato {candidateValid ? `· ${candidateIndex}` : ""}</figcaption><div className="character-candidate-preview">
                    {candidateValid ? <div data-testid="character-candidate-preview" style={cellStyle(src, sheet, sprite, candidateIndex, compareZoom)} /> : <span>Escolha abaixo</span>}
                  </div></figure>
                </div>
                <div className="character-control-group">
                  <label>Escala <select value={compareZoom} onChange={(event) => setCompareZoom(Number(event.target.value))}>
                    <option value={1}>1×</option><option value={2}>2×</option>
                  </select></label>
                  <label>Célula <input type="number" min={0} max={candidateCount - 1} data-testid="character-candidate-cell" value={candidateCell}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setCandidateCell(raw);
                      if (raw.trim() && Number(raw) >= 0 && Number(raw) < candidateCount) setCandidatePage(Math.floor(Number(raw) / CANDIDATES_PER_PAGE));
                    }} /></label>
                </div>
                <div className="character-candidate-grid" aria-label="Células da folha">
                  {Array.from({ length: Math.min(CANDIDATES_PER_PAGE, candidateCount - pageStart) }, (_, index) => {
                    const cell = pageStart + index;
                    const zoom = Math.min(1, 28 / Math.max(sprite.frame_width, sprite.frame_height));
                    return <button type="button" key={cell} aria-label={`Célula ${cell}`} aria-pressed={candidateIndex === cell}
                      onClick={() => setCandidateCell(String(cell))}><span style={cellStyle(src, sheet, sprite, cell, zoom)} /><span>{cell}</span></button>;
                  })}
                </div>
                <div className="character-control-group">
                  <button type="button" aria-label="Células anteriores" disabled={page === 0} onClick={() => setCandidatePage(page - 1)}>‹</button>
                  <span>{pageStart + 1}–{Math.min(pageStart + CANDIDATES_PER_PAGE, candidateCount)} de {candidateCount}</span>
                  <button type="button" aria-label="Próximas células" disabled={pageStart + CANDIDATES_PER_PAGE >= candidateCount}
                    onClick={() => setCandidatePage(page + 1)}>›</button>
                </div>
                <button type="button" data-testid="character-candidate-apply" disabled={!candidateValid || selected.image === candidateIndex}
                  onClick={() => {
                    if (!candidateValid) return;
                    if (commit(replaceOccurrenceImage(def, selected.id, candidateIndex, candidateCount), `Ocorrência ${selected.index + 1} usa a célula ${candidateIndex}.`)) {
                      setPlaying(false);
                      setPausedPreviewTick(null);
                      setCandidateCell("");
                    }
                  }}>Aplicar candidato</button>
              </> : <p>Carregue a folha para comparar as células.</p>}
            </details>
            {authored ? (
              <div className="space-y-1">
                <button type="button" data-testid="character-align-poses" aria-expanded={aligning}
                  className="rounded border border-[#45475a] px-2 py-1"
                  onClick={() => { setAligning(!aligning); setPlaying(false); setPausedPreviewTick(null); }}>
                  Alinhar poses
                </button>
                {aligning ? (
                  <section aria-label="Pontos de apoio" className="space-y-2 rounded border border-[#45475a] p-2">
                    <p>{reference ? `Referência: ocorrência ${occurrences.findIndex((item) => item.id === reference.id) + 1}` : "Marque o pé e defina a referência."}</p>
                    <div className="flex gap-2">
                      {(["x", "y"] as const).map((axisName) => (
                        <label key={axisName}>{axisName.toUpperCase()} (px)
                          <input id={`character-anchor-${axisName}`} data-testid={`character-anchor-${axisName}`}
                            type="text" inputMode="numeric" value={anchorDraft[axisName]}
                            onChange={(event) => setAnchorDraft({ ...anchorDraft, [axisName]: event.target.value })}
                            className="ml-1 w-10 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono" />
                        </label>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button type="button" data-testid="character-anchor-reference" disabled={!currentAnchor}
                        className="rounded border border-[#45475a] px-1 py-0.5 disabled:opacity-50"
                        onClick={() => { if (currentAnchor) setReference({ id: selected.id, anchor: currentAnchor }); }}>
                        Usar como referência
                      </button>
                      <button type="button" data-testid="character-align-apply" disabled={!alignment?.ok}
                        className="rounded border border-[#89b4fa] px-1 py-0.5 disabled:opacity-50"
                        onClick={() => {
                          if (alignment && commit(alignment, "Pontos de apoio alinhados nesta instância.")) {
                            setAligning(false);
                            setReference(null);
                          }
                        }}>Aplicar alinhamento</button>
                      <button type="button" className="rounded border border-[#45475a] px-1"
                        onClick={() => { setAligning(false); setReference(null); }}>Cancelar</button>
                    </div>
                    {alignment && !alignment.ok ? <p role="status">{alignment.message}</p> : null}
                  </section>
                ) : null}
              </div>
            ) : null}
            {authored && activeTarget === "megadrive" && (
              <PoseSocketEditor key={animationName + "/" + selected.id} actor={entity} animation={def}
                occurrence={selected.id} entities={activeScene?.entities ?? []} marker={socketMarker}
                onMarker={setSocketMarker}
                onPoints={(points) => commit({ ok: true, def: {
                  ...def, pose_sockets: { ...def.pose_sockets, [selected.id]: points },
                } }, "Ponto de encaixe atualizado nesta pose.")} />
            )}
            <div data-testid="character-occurrence-boxes" data-animation-section="boxes" tabIndex={-1} className="space-y-1">
              <p className="text-[10px] text-[#94a3b8]">
                Caixas: {selected.bodyBoxes} corpo · {attackGated && phases[selected.index] !== "active" ? "ataque inativo" : `${selected.attackBoxes} ataque`}
              </p>
              <div className="flex gap-1">
                {(["clsn1", "clsn2"] as BoxKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    data-testid={`character-box-add-${kind}`}
                    disabled={kind === "clsn1" && attackGated && phases[selected.index] !== "active"}
                    title={kind === "clsn1" && attackGated && phases[selected.index] !== "active" ? "A caixa de ataque só entra no quadro Active." : undefined}
                    onClick={() => {
                      const initial = authored ? {
                        x1: kind === "clsn1" ? Math.floor(sprite.frame_width / 2) : 0, y1: 0,
                        x2: sprite.frame_width, y2: sprite.frame_height,
                      } : kind === "clsn1" ? { x1: 10, y1: -60, x2: 40, y2: -40 } : { x1: -20, y1: -80, x2: 20, y2: 0 };
                      const result = addOccurrenceBox(def, selected.id, kind, initial);
                      if (commit(result, `caixa ${kind === "clsn1" ? "de ataque" : "de corpo"} adicionada`) && result.ok) {
                        const index = occurrenceBoxes(result.def, selected.id, kind).length - 1;
                        setSelectedBox({ kind, index });
                        refineStudioFocus({ boxKey: `${kind}:${index}` });
                      }
                    }}
                    className="rounded border border-[#334155] px-1.5"
                  >
                    + {kind === "clsn1" ? "Ataque" : "Corpo"}
                  </button>
                ))}
              </div>
              {selectedBox && selectedBoxData ? (
                (() => {
                  const box = selectedBoxData;
                  return (
                    <div data-testid="character-box-fields" className="rounded border border-[#334155] p-1">
                      <p className="mb-0.5 text-[10px]">
                        {selectedBox.kind === "clsn1" ? "Ataque" : "Corpo"} {selectedBox.index + 1} ({authored ? "px a partir do canto da pose" : "px a partir do eixo"})
                      </p>
                      <div className="grid grid-cols-4 gap-1">
                        {(["x1", "y1", "x2", "y2"] as const).map((key) => (
                          <label key={key} className="flex flex-col text-[9px]">
                            {key}
                            <input
                              data-testid={`character-box-field-${key}`}
                              type="text"
                              inputMode="numeric"
                              value={boxDraft[key] ?? String(box[key])}
                              onChange={(e) => setBoxDraft((d) => ({ ...d, [key]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                              }}
                              onBlur={() => {
                                const raw = boxDraft[key];
                                setBoxDraft((d) => {
                                  const n = { ...d };
                                  delete n[key];
                                  return n;
                                });
                                if (raw === undefined || raw === String(box[key])) return;
                                commit(setOccurrenceBox(def, selected.id, selectedBox.kind, selectedBox.index, { ...box, [key]: Number(raw) }), `caixa ${key} = ${raw}`);
                              }}
                              className="w-full rounded border border-[#45475a] bg-[#11111b] px-1 font-mono"
                            />
                          </label>
                        ))}
                      </div>
                      <button
                        type="button"
                        data-testid="character-box-remove"
                        onClick={() => {
                          if (commit(removeOccurrenceBox(def, selected.id, selectedBox.kind, selectedBox.index), "caixa removida")) {
                            setSelectedBox(null);
                            refineStudioFocus({ boxKey: null });
                          }
                        }}
                        className="mt-1 rounded border border-[#f38ba8]/60 px-1.5 text-[#f38ba8]"
                      >
                        Remover caixa
                      </button>
                    </div>
                  );
                })()
              ) : (
                <p className="text-[9px] text-[#94a3b8]">Clique numa caixa na prévia para editar.</p>
              )}
            </div>
            <div className="character-control-group" aria-label="Organizar quadros">
              <button
                type="button"
                data-testid="character-move-left"
                disabled={selected.index === 0}
                onClick={() =>
                  commit(moveOccurrence(def, selected.id, selected.index - 1), `${animationName}: ocorrência ${selected.id} movida para ${selected.index}`)
                }
                className="rounded border border-[#334155] px-2 py-0.5 disabled:opacity-40"
              >
                ◂ Mover
              </button>
              <button
                type="button"
                data-testid="character-move-right"
                disabled={selected.index === occurrences.length - 1}
                onClick={() =>
                  commit(moveOccurrence(def, selected.id, selected.index + 1), `${animationName}: ocorrência ${selected.id} movida para ${selected.index + 2}`)
                }
                className="rounded border border-[#334155] px-2 py-0.5 disabled:opacity-40"
              >
                Mover ▸
              </button>
              {authored && <>
                <button type="button" disabled={occurrences.length >= 255} onClick={() => editSequence(selected, "duplicate")}>Duplicar quadro</button>
                <button type="button" disabled={occurrences.length <= 1} onClick={() => editSequence(selected, "remove")}>Remover quadro</button>
              </>}
            </div>
            <div>
              <h3 className="mb-1 text-xs font-semibold text-[color:var(--rds-text-primary)]">Eventos (autorais)</h3>
              <ul className="space-y-1" data-testid="character-events">
                {selected.events.map((event) => (
                  <li key={event.id} data-testid={`character-event-${event.id}`} className="flex items-center gap-1">
                    <Icon name="sound" size={12} className="text-[#fab387]" />
                    <span>
                      Som “{event.sound}” no tick {event.tick}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remover evento ${event.id}`}
                      data-testid={`character-event-remove-${event.id}`}
                      onClick={() => commit({ ok: true, def: removeEvent(def, event.id) }, `evento ${event.id} removido`)}
                      className="ml-auto inline-flex items-center justify-center rounded border border-[#334155] p-0.5 text-[#94a3b8] hover:text-[#f38ba8]"
                    >
                      <Icon name="close" size={11} />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                data-testid="character-add-sound"
                onClick={() => void addSound()}
                className="mt-1 rounded border border-[#334155] px-2 py-0.5"
              >
                + Adicionar som…
              </button>
              {sfxNames.length === 0 ? (
                <p className="mt-1 text-[10px] text-[#fbbf24]" data-testid="character-event-no-audio">
                  Adicione um som ao projeto para vinculá-lo a um quadro.
                </p>
              ) : (
                <div className="mt-1 flex flex-wrap items-end gap-1">
                  <label className="flex flex-col">
                    <span>Som</span>
                    <select
                      data-testid="character-event-sound"
                      value={eventSound}
                      onChange={(event) => setEventSound(event.target.value)}
                      className="rounded border border-[#45475a] bg-[#11111b]"
                    >
                      <option value="">—</option>
                      {sfxNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col">
                    <span>Tick local</span>
                    <input
                      data-testid="character-event-tick"
                      type="text"
                      inputMode="numeric"
                      value={eventTick}
                      onChange={(event) => setEventTick(event.target.value)}
                      className="w-12 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="character-sound-preview"
                    disabled={!eventSound}
                    title={eventSound ? `Ouvir ${sfxSources.get(eventSound)} (prévia no editor; não prova o som na ROM)` : "Escolha um som"}
                    onClick={() => void previewSound(eventSound)}
                    className="inline-flex items-center justify-center rounded border border-[#334155] px-2 py-0.5 disabled:opacity-40"
                    aria-label="Ouvir som"
                  >
                    <Icon name="play" size={12} />
                  </button>
                  <button
                    type="button"
                    data-testid="character-event-add"
                    onClick={() =>
                      commit(
                        addSoundEvent(def, selected.id, eventTick.trim() ? Number(eventTick) : Number.NaN, eventSound, tickRate),
                        `som “${eventSound}” na ocorrência ${selected.index + 1}, tick ${eventTick}`
                      )
                    }
                    className="rounded border border-[#334155] px-2 py-0.5"
                  >
                    + Som no quadro
                  </button>
                </div>
              )}
            </div>
          </>
        ) : null}
        <details className="character-disclosure" data-animation-section="diagnostics" open={diagnostics.length > 0 || undefined}>
          <summary><Icon name="studio-debug" size={15} /> Diagnóstico {diagnostics.length > 0 && `· ${diagnostics.length}`}</summary>
          <ul data-testid="character-diagnostics">
            {diagnostics.map((item) => <li key={item.code + item.message}>{item.message}</li>)}
            {diagnostics.length === 0 && <li>Sem avisos para esta animação.</li>}
          </ul>
        </details>
        <p data-testid="character-shortcuts" className="character-shortcuts">
          Espaço reproduz. Setas ou , . andam 1 quadro. Cima/baixo mudam a velocidade. G alterna a grade. O alterna os quadros vizinhos. 1/2/3 mudam a fase.
        </p>
        </div>
      </aside>

      <TimelineStrip>
          {occurrences.map((occ) => (
            <li key={occ.id} className="relative flex shrink-0"
              onDragOver={(event) => { if (draggedOccurrence.current) event.preventDefault(); }}
              onDrop={(event) => {
                const moved = draggedOccurrence.current;
                if (!moved) return;
                event.preventDefault();
                draggedOccurrence.current = null;
                if (moved !== occ.id) commit(moveOccurrence(def, moved, occ.index), "Quadro reordenado.");
              }}>
              <button
                type="button"
                data-testid={`character-occurrence-${occ.id}`}
                data-index={occ.index}
                data-ticks={occ.ticks}
                data-phase={phases[occ.index] || ""}
                data-picked={picked.includes(occ.id) ? "true" : "false"}
                aria-pressed={occ.id === selected?.id}
                aria-label={`Ocorrência ${occ.index + 1}, imagem ${occ.image}, ${occ.ticks} ticks${phases[occ.index] ? `, ${phases[occ.index]}` : ""}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("application/x-rds-occurrence", occ.id);
                  draggedOccurrence.current = occ.id;
                }}
                onDragEnd={() => { draggedOccurrence.current = null; }}
                onClick={(event) => selectOccurrence(occ, event)}
                style={{
                  borderTopColor: PHASE_COLOR[phases[occ.index]] ?? undefined,
                  borderTopWidth: PHASE_COLOR[phases[occ.index]] ? 3 : undefined,
                }}
                className={`character-frame-card rounded border ${occ.id === selected?.id ? "border-[#a78bfa] bg-[#312e81]/40" : "border-[#27272a]"} ${picked.includes(occ.id) ? "ring-1 ring-[#10B981]" : ""}`}
              >
                <span className="text-[9px] text-[#94a3b8]">{occ.index + 1}</span>
                <span style={cellStyle(src, sheet, sprite, occ.image, Math.min(1, 26 / Math.max(sprite.frame_width, sprite.frame_height)))} className="block" />
                <span className="font-mono text-[10px]">
                  {durationPreview?.id === occ.id ? `${durationPreview.ticks}t` : occ.ticks <= 0 ? "parado" : `${occ.ticks}t`}
                </span>
                <span className="character-frame-markers">
                  {occ.attackBoxes > 0 && (!attackGated || phases[occ.index] === "active") ? <span title="Tem caixa de ataque" className="inline-flex text-[#f97316]"><Icon name="sword" size={11} /></span> : null}
                  {occ.events.map((event) => (
                    <span key={event.id} title={`Som ${event.sound} no tick ${event.tick}`} className="inline-flex text-[#fab387]"><Icon name="sound" size={11} /></span>
                  ))}
                </span>
              </button>
              {authored && occ.ticks > 0 ? (
                <button type="button" data-testid={`character-duration-grip-${occ.id}`} data-tick-px={TICK_PIXELS}
                  title="Arraste ou use as setas para alterar a duração"
                  aria-label={`Alterar duração da ocorrência ${occ.index + 1}, ${occ.ticks} ticks`}
                  className="character-frame-grip inline-flex min-h-6 shrink-0 cursor-ew-resize touch-none items-center justify-center rounded-r border border-l-0 border-[#45475a] focus-visible:ring-2 focus-visible:ring-[#89b4fa]"
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    selectOccurrence(occ);
                    durationDrag.current = { x: event.clientX, ticks: occ.ticks, id: occ.id, revision: useEditorStore.getState().sceneRevision };
                    setDurationPreview({ id: occ.id, ticks: occ.ticks });
                  }}
                  onPointerMove={(event) => {
                    const gesture = durationDrag.current;
                    if (!gesture || gesture.id !== occ.id) return;
                    const ticks = Math.max(1, Math.min(255, gesture.ticks + Math.round((event.clientX - gesture.x) / TICK_PIXELS)));
                    setDurationPreview({ id: occ.id, ticks });
                  }}
                  onPointerUp={(event) => {
                    const gesture = durationDrag.current;
                    durationDrag.current = null;
                    setDurationPreview(null);
                    if (gesture?.id !== occ.id || gesture.revision !== useEditorStore.getState().sceneRevision) return;
                    const ticks = Math.max(1, Math.min(255, gesture.ticks + Math.round((event.clientX - gesture.x) / TICK_PIXELS)));
                    commitTicks(occ, ticks);
                  }}
                  onLostPointerCapture={() => { durationDrag.current = null; setDurationPreview(null); }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      durationDrag.current = null;
                      setDurationPreview(null);
                    }
                    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                      event.preventDefault();
                      selectOccurrence(occ);
                      commitTicks(occ, Math.max(1, Math.min(255, occ.ticks + (event.key === "ArrowLeft" ? -1 : 1))));
                    }
                  }}>
                  <span aria-hidden="true" className="pointer-events-none h-4 border-x border-[#94a3b8]/70 px-0.5" />
                </button>
              ) : null}
            </li>
          ))}
      </TimelineStrip>
    </TimelineLayout>
  );
}
