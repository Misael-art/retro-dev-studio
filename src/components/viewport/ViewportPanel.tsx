import { createPortal } from "react-dom";
import { fighterPositions, smsApronScroll, smsFightArtwork, type ArenaArt } from "../../core/smsFightScene";
import { megadriveDmaBudget, sceneHardwareSummary, studioVideoMode } from "../../core/studioVideoMode";
import MdRomHardwarePanel from "../inspector/MdRomHardwarePanel";
import { CanvasAuthoringBar, type CanvasPathTool } from "./CanvasAuthoringBar";
import { entityLockScopeKey } from "../../core/sceneComposition";
import { loadSceneArtworkAsset, drawRepeatedAsset, drawTilemapArtworkBand, sampleSceneArtwork, type SceneArtworkOrigin, type SceneArtworkPass, type ViewportAssetCacheEntry } from "./sceneArtworkRenderer";
import Icon, { type IconName } from "../common/Icon";
import Dialog from "../common/Dialog";
import Button from "../common/Button";
import EmulatorSaveJourneyDialog from "./EmulatorSaveJourneyDialog";
import CameraConfigurator from "../inspector/CameraConfigurator";
import { hudBand, mdHudGrid } from "../../core/hudText";
import { cellsOnLine, isAuthoredTilemapAtlas, stampTilemapCells, terrainFromBrush, tilemapEraseCell, tilemapPatternHeight, TILESET_UPDATED_EVENT, type TerrainBrush, type TilesetUpdate } from "../../core/tilemapCells";
import { defaultPath, dropOffset, ellipsePath, hitPathHandleOrControl, pathBlockedReason, pathIssue, pathWorldPoints, removePoint, sampleSegment, withPoint } from "../../core/objectPath";
import { describeEntityEditLock, entityEditLock, escapeExitsIsolation, layerCompositionEntities, resolvedTilemapPlanes, restoreTemplateEntityPositions, translateCollisionMap, tilePriorityBands, priorityRegionBetween, type TemplatePositionChange } from "../../core/sceneComposition";
import { type ReactNode, Suspense, lazy, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import Tabs from "../common/Tabs";
import { useEditorStore } from "../../core/store/editorStore";
import {
  JOYPAD_DEFAULT,
  acceptsFrame,
  emulatorLoadState,
  emulatorObserve,
  emulatorPlayReplay,
  emulatorRewindStep,
  emulatorSaveState,
  emulatorSendInput,
  emulatorStartRecording,
  emulatorStopRecording,
  keyToJoypad,
  listenToAudioStream,
  listenToFrames,
  recordAudioOutput,
  recordReceivedAudioSamples,
  runSingleFrame,
  startFrameLoop,
  type AudioPayload,
  type FramePayload,
  type FramePresentation,
  type JoypadState,
} from "../../core/ipc/emulatorService";
import { listenToProjectAssetChanges } from "../../core/ipc/projectWatcherService";
import { getReferenceTemplateComposition, type CollisionMap, type Entity, type PathComponent, type Scene, type TilePriorityRegion } from "../../core/ipc/sceneService";
import { persistActiveScene } from "../../core/scenePersistence";
import { constrainSpriteFrameSize, ONBOARDING_SPRITE_SIZE } from "../../core/sceneConstraints";
import {
  DEFAULT_TILEMAP_LEGACY_FALLBACK_DETAIL,
  hasCanonicalTilemapCells,
  type AssetVisualLoadStatus,
} from "../../core/assetVisualState";
import { createSpriteEntityFromAsset } from "../../core/editorEntityFactory";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { nativeAnimationNames, unavailableAnimationReason, occurrenceIds, occurrenceSocket } from "../../core/characterTimeline";
import { resolveImportedEntityContext } from "../../core/importedEntityContext";
import { resolveProjectAssetPath } from "../../core/pathUtils";
import { summarizeSceneAssetHealth } from "../../core/sceneAssetHealth";
import { resolveSceneWorkspaceContext } from "../../core/sceneWorkspaceContext";
import {
  buildTilemapAuthoringBrush,
  entityHasLogicWorkspace,
  resolvePrimaryAuthoringSurface,
  resolveEntitySourceRefs,
} from "../../core/entityAuthoring";
import {
  buildCreatorWorkflowContext,
  resolveEntityFocusTreatment,
} from "../../core/creatorWorkflow";
import { openProjectSourcePath } from "../../core/ipc/projectService";
import {
  clampViewportPan,
  getSceneEntityBounds as getEntityBounds,
  getViewportPanForWorldPoint,
  megadriveArtworkRank,
  resolveSceneWorldMetrics,
  sceneArtworkEntities,
} from "../../core/sceneWorldModel";
import SceneAssetHealthBadge from "./SceneAssetHealthBadge";
import SceneAttentionPanel from "./SceneAttentionPanel";
import { requestAppCommand, useSceneAttentionStore } from "../../core/sceneAttentionStore";
import { TilePalette, TilemapToolButtons } from "../tools/ContextualPalette";
import { countTilemapReferences, sampleTilemapCell, tilemapPixelBlocked } from "../../core/tilemapPixelEditing";
import TilemapWorkbench from "./TilemapWorkbench";
import LevelSizeControl from "./LevelSizeControl";
import SceneArtwork from "./SceneArtwork";
import NewTilemapControl from "./NewTilemapControl";
import { useTilemapPixelEditing } from "./useTilemapPixelEditing";
import { getGameViewportScale } from "./gameViewportScale";
import { paintGameFrame } from "./gameFramePresentation";
import RuntimeInspectOverlay from "./RuntimeInspectOverlay";
import MotionTracePanel from "./MotionTracePanel";
import { gameMayTakeKeyDown } from "../../core/keyboardFocus";
import { HudExtremes } from "../inspector/HudTextInspector";
import TestAdjustPanel from "./TestAdjustPanel";
import PoseDurationField from "../artstudio/PoseDurationField";
import ScenePointInspector, { type ScenePointProbe, type SceneProbePoint } from "./ScenePointInspector";
import { sceneVisibility, type SceneVisibilityId } from "./sceneVisibility";
import ViewportDiagnostics from "./ViewportDiagnostics";
import SceneGuideControls, { type SceneGuide, type SceneGuideOrientation } from "./SceneGuideControls";
import MaterialBrushPanel from "./MaterialBrushPanel";
const GameCodeLogic = lazy(() => import("../nodegraph/GameCodeLogic").then((m) => ({ default: m.GameCodeLogic })));
const LogicAuthoringWorkspace = lazy(() => import("../nodegraph/LogicAuthoringWorkspace"));
import { bankLetter, entityPaletteMarks } from "../../core/palettePlan";
import { layoutTags } from "./viewportTagLayout";
import { useCodeFocusStore } from "../../core/codeFocusStore";
import { usePalettePlanStore } from "../../core/palettePlanStore";

const VIEWPORT_TABS = [
  { id: "scene", label: "Cena", icon: "SC" },
  { id: "game", label: "Jogo", icon: "GM" },
  { id: "logic", label: "Logic", icon: "LG" },
  { id: "retrofx", label: "RetroFX", icon: "FX" },
  { id: "artstudio", label: "ArtStudio", icon: "AT" },
];

const NodeGraphEditor = lazy(() => import("../nodegraph/NodeGraphEditor"));
const ArtStudioPanel = lazy(() => import("../artstudio/ArtStudioPanel"));
const CharacterTimelinePanel = lazy(() => import("../artstudio/CharacterTimelinePanel"));
const RetroFXDesigner = lazy(() => import("../retrofx/RetroFXDesigner"));

const MD_WIDTH = 320;
const MD_HEIGHT = 224;
const GRID_SNAP_SIZE = 8;
const SUB_GRID_SIZE = 4;
const ZOOM_STEP = 0.25;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4.0;
const AUDIO_QUEUE_TARGET_FRAMES = 3;
const RESIZE_HANDLE_SIZE = 8;
const MIN_ENTITY_SIZE = GRID_SNAP_SIZE;
const SCENE_RULER_SIZE = 18;
const GUIDE_SCREEN_TOLERANCE = 6;
const GAME_VIEWPORT_PADDING = 24;

type ResizeHandle = "nw" | "ne" | "sw" | "se";

type QueuedAudioChunk = {
  left: Float32Array;
  right: Float32Array;
  offset: number;
};


type GuideDragState = SceneGuide & { storageKey: string };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toAssetVisualLoadStatus(entry?: ViewportAssetCacheEntry): AssetVisualLoadStatus {
  if (!entry) {
    return "loading";
  }
  if (entry.status === "loaded") {
    return "loaded";
  }
  if (entry.status === "loading") {
    return "loading";
  }
  if (entry.status === "missing") {
    return "missing";
  }
  return "failed";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tagName = target.tagName;
  return (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    target.isContentEditable
  );
}

function snapToGrid(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function getGuideStorageKey(projectDir: string, scenePath: string | null | undefined): string | null {
  if (!projectDir || !scenePath) {
    return null;
  }

  return `rds:scene-guides:${encodeURIComponent(projectDir)}:${encodeURIComponent(scenePath)}`;
}

function loadSceneGuides(storageKey: string | null): SceneGuide[] {
  if (!storageKey) {
    return [];
  }

  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .filter((item): item is SceneGuide => {
        return (
          typeof item === "object" &&
          item !== null &&
          typeof (item as SceneGuide).id === "string" &&
          ((item as SceneGuide).orientation === "horizontal"
            || (item as SceneGuide).orientation === "vertical") &&
          Number.isFinite((item as SceneGuide).position)
        );
      })
      .map((guide) => ({
        id: guide.id,
        orientation: guide.orientation,
        position: Math.round(guide.position),
      }));
  } catch {
    return [];
  }
}

function saveSceneGuides(storageKey: string | null, guides: SceneGuide[]) {
  if (!storageKey) {
    return;
  }

  try {
    localStorage.setItem(storageKey, JSON.stringify(guides));
  } catch {
    // Ignore localStorage quota / privacy failures in the editor shell.
  }
}

function createSceneGuideId() {
  return `guide_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function WorkspaceViewportFallback({ label }: { label: string }) {
  return (
    <div className="flex h-full w-full items-center justify-center bg-[#09090b] px-4 text-center text-[11px] text-[#64748b]">
      {label}
    </div>
  );
}

function getSgdkOnboardingContent(projectSourceKind: string) {
  if (projectSourceKind === "external_sgdk") {
    return {
      title: "Projeto SGDK legado em overlay",
      body:
        "Este workspace usa um overlay rds/ sobre o host SGDK. Codigo e manifests do host seguem somente leitura, e Build & Run continua delegado ao Makefile do host. Avisos de hardware nesta cena sao informativos, nao bloqueantes.",
    };
  }

  if (projectSourceKind === "imported_sgdk") {
    return {
      title: "Projeto importado de SGDK",
      body:
        "Este projeto ja foi convertido para o formato nativo do RetroDev, mas meta-sprites, VRAM e DMA ainda seguem a semantica do ResComp/SGDK. Avisos de hardware nesta cena continuam informativos, nao bloqueantes.",
    };
  }

  return {
    title: "Projeto vindo de SGDK",
    body:
      "Este projeto veio de uma origem SGDK. Revise warnings de hardware como orientacao de integracao, nao como bloqueio imediato.",
  };
}

function getRulerStep(zoom: number) {
  const options = [4, 8, 16, 32, 64, 128];
  return options.find((step) => step * zoom >= 48) ?? 256;
}

function buildSceneDensityStatus(scene: { entities: Entity[] } | null) {
  const sprites = (scene?.entities ?? []).filter((entity) => Boolean(entity.components?.sprite));
  const counts = new Map<string, number>();
  for (const entity of sprites) {
    const key = `${entity.transform.x}:${entity.transform.y}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const maxStack = Math.max(0, ...Array.from(counts.values()));
  const overlaps = Array.from(counts.values()).filter((value) => value >= 3).length;
  return {
    spriteCount: sprites.length,
    maxStack,
    overlaps,
    shouldSuggestStaging: sprites.length >= 10 && (maxStack >= 3 || overlaps >= 2),
  };
}


function entityDisplayLabel(entity: Entity): string {
  return getEntityDisplayName(entity);
}

function releaseViewportAsset(entry: ViewportAssetCacheEntry) {
  if (
    entry.source &&
    typeof entry.source === "object" &&
    "close" in entry.source &&
    typeof (entry.source as { close?: () => void }).close === "function"
  ) {
    (entry.source as { close: () => void }).close();
  }
}

function drawResizeHandle(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  fillStyle: string
) {
  const half = RESIZE_HANDLE_SIZE / 2;
  context.fillStyle = fillStyle;
  context.fillRect(x - half, y - half, RESIZE_HANDLE_SIZE, RESIZE_HANDLE_SIZE);
  context.strokeStyle = "#11111b";
  context.lineWidth = 1;
  context.strokeRect(x - half, y - half, RESIZE_HANDLE_SIZE, RESIZE_HANDLE_SIZE);
}


export default function ViewportPanel({
  smsArt, adapterCode, adapterTest, adapterPalettes, adapterAnimation, adapterLibrary, adapterFx, roundMotion,
  showWorkspaceTabs = true,
  compactTools = false,
  onAnimateInScene,
  stopSessionButton,
  materialDock,
  canvasToolsHost,
  canvasToolsDocked = false,
}: {
  smsArt?: ArenaArt;
  adapterCode?: ReactNode;
  adapterTest?: ReactNode;
  adapterPalettes?: ReactNode;
  adapterAnimation?: ReactNode;
  adapterLibrary?: ReactNode;
  adapterFx?: { impact: ReactNode; openMotion: () => void };
  roundMotion?: { controls: ReactNode; move: (delta: number) => void };
  showWorkspaceTabs?: boolean;
  compactTools?: boolean;
  onAnimateInScene?: () => void;
  stopSessionButton?: ReactNode;
  materialDock?: HTMLElement | null;
  canvasToolsHost?: HTMLElement;
  canvasToolsDocked?: boolean;
}) {
  const mountInlineSceneTools = useCallback((node: HTMLDivElement | null) => {
    if (node && canvasToolsHost) node.append(canvasToolsHost);
  }, [canvasToolsHost]);
  const {
    activeViewportTab,
    setActiveViewportTab,
    setActiveWorkspace,
    logMessage,
    activeScene,
    activeScenePath,
    activeProjectDir,
    projectSessionId,
    hwStatus,
    hwValidationState, hwValidatedRevision, sceneRevision,
    emulatorLoaded,
    coreEpoch,
    setEmulatorLoaded,
    emulatorRomIdentity,
    lastBuildArtifact,
    lastJoypadRequest,
    lastJoypadAck,
    selectedEntityId,
    setSelectedEntityId,
    updateEntity,
    beginHistoryCapture,
    commitHistoryCapture,
    cancelHistoryCapture,
    activeTarget,
    megadriveVideoWidth,
    megadriveVideoHeight,
    megadriveVideoInterlace,
    projectFps,
    emulPaused,
    setEmulPaused,
    viewportZoom,
    setViewportZoom,
    resetViewportZoom,
    editorMode,
    setEditorMode,
    activeBrush,
    addEntity,
    removeEntity,
    setActiveBrush,
    updateCollisionMap,
    setCollisionMap,
    activeLayerId,
    assignEntityToLayer,
    tilePaintTool,
    activeTilemapId,
    tilePaintSize,
    tilePaintRectPreview,
    setTilePaintRectPreview,
    setActiveTilemapId,
    paintTilemapCell,
    fillTilemapRect,
    fillTilemapFlood,
    studio,
    openStudioEditor,
    rememberWorkspaceCamera,
    rexCopyRun,
  } = useEditorStore();

  const frameTarget = smsArt ? "sms" : activeTarget;
  const projectVideoMode = studioVideoMode(activeTarget, megadriveVideoWidth, megadriveVideoHeight);
  const preparedArtwork = useMemo(() => smsArt && smsFightArtwork(smsArt), [smsArt]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gameFrameSize, setGameFrameSize] = useState({ width: MD_WIDTH, height: MD_HEIGHT });
  // Genesis Plus GX weaves two fields into a double-height buffer. Keep the active
  // field's proportions in the view while retaining every line in the canvas.
  const gameDisplayHeight = activeTarget === "megadrive" &&
    (gameFrameSize.height === 448 || gameFrameSize.height === 480)
    ? gameFrameSize.height / 2 : gameFrameSize.height;
  const gameViewportStageRef = useRef<HTMLDivElement>(null);
  const sceneStageRef = useRef<HTMLDivElement>(null);
  const sceneCanvasRef = useRef<HTMLCanvasElement>(null);
  const artworkPasses = useRef<SceneArtworkPass[]>([]);
  const [sceneDiagnosticsOpen, setSceneDiagnosticsOpen] = useState(false);
  const [gameDiagnosticsOpen, setGameDiagnosticsOpen] = useState(false);
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState<HTMLDivElement | null>(null);
  const [runtimeToolbar, setRuntimeToolbar] = useState<HTMLDivElement | null>(null);
  const [sceneToolOptions, setSceneToolOptions] = useState<HTMLDivElement | null>(null);
  const [sceneProbe, setSceneProbe] = useState<ScenePointProbe | null>(null);
  const [sceneProbeArmed, setSceneProbeArmed] = useState(false);
  const sceneOverlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const [priorityBrush, setPriorityBrush] = useState<{ scope: string; high: boolean } | null>(null);
  const [priorityPreview, setPriorityPreview] = useState<TilePriorityRegion | null>(null);
  const priorityDrag = useRef<{ start: { x: number; y: number }; area: TilePriorityRegion } | null>(null);
  /** Ciclo Alt+clique em sprites sobrepostos (cena densa). */
  const densePickRef = useRef<{ mx: number; my: number; ids: string[]; idx: number } | null>(null);
  const lastLockedHitRef = useRef<Entity | null>(null);
  // A path gesture previews locally, then commits exactly once; cancellation never uses Undo.
  const [pathTool, setPathTool] = useState<CanvasPathTool>("edit");
  const [pathPreview, setPathPreview] = useState<PathComponent | null>(null);
  const [activePathHandle, setActivePathHandle] = useState<{ index: number; kind: "point" | "control" } | null>(null);
  const pathDragRef = useRef<{
    projectDir: string; scenePath: string; revision: number; entityId: string;
    index: number; kind: "point" | "control" | "line" | "curve" | "ellipse";
    base: PathComponent; draft: PathComponent; moved: boolean;
  } | null>(null);
  const sceneRulerTopRef = useRef<HTMLCanvasElement>(null);
  const sceneRulerLeftRef = useRef<HTMLCanvasElement>(null);
  const [sceneStageSize, setSceneStageSize] = useState({ width: 0, height: 0 });
  const [renderedFrameCount, setRenderedFrameCount] = useState(0);
  const stopLoopRef = useRef<(() => void) | null>(null);
  const renderedFrameCounterRef = useRef(0);
  // Pausado, o contador exposto é exato (o throttle de 10 quadros vale só durante a execução).
  useEffect(() => {
    if (emulPaused) {
      setRenderedFrameCount(renderedFrameCounterRef.current);
    }
  }, [emulPaused]);
  const loopStartingRef = useRef(false);
  const loopTokenRef = useRef(0);
  const activeTabRef = useRef(activeViewportTab);
  const pausedRef = useRef(emulPaused);
  const joypadRef = useRef<JoypadState>(JOYPAD_DEFAULT);
  const joypadPlatformRef = useRef<"megadrive" | "snes" | "sms">("megadrive");
  joypadPlatformRef.current = activeTarget === "snes" ? "snes" : activeTarget === "sms" ? "sms" : "megadrive";
  const joypadSeqRef = useRef(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioGainRef = useRef<GainNode | null>(null);
  const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const audioUnlistenRef = useRef<(() => void) | null>(null);
  const audioQueueRef = useRef<QueuedAudioChunk[]>([]);
  const assetCacheRef = useRef<Map<string, ViewportAssetCacheEntry>>(new Map());
  // Fallback Image() e benigno (assets acabam renderizando); um unico aviso evita
  // poluir o console com uma linha por asset em cenas importadas densas.
  const dragRef = useRef<{
    mode: "move" | "resize";
    scope?: "entity" | "layer";
    layerId?: string;
    layerMembers?: { id: string; x: number; y: number }[];
    originalCollisionMap?: CollisionMap;
    projectDir?: string | null;
    scenePath?: string;
    entityId: string;
    handle?: ResizeHandle;
    startMx: number;
    startMy: number;
    origX: number;
    origY: number;
    origWidth: number;
    origHeight: number;
    lastX: number;
    lastY: number;
    lastWidth: number;
    lastHeight: number;
    historyCommitted: boolean;
  } | null>(null);
  const paintDragRef = useRef<{
    lastPaintCell: string;
    paintedInDrag: boolean;
  } | null>(null);
  const eraseDragRef = useRef<{
    erasedIds: Set<string>;
    erasedInDrag: boolean;
  } | null>(null);
  const collisionDragRef = useRef<{
    lastPaintTile: number;
    paintedInDrag: boolean;
    /** 1 = paint solid, 0 = erase */
    value: 0 | 1;
    material?: string | null;
    pointerFrame: ReturnType<typeof canvasPointerFrame>;
  } | null>(null);
  const tileDragRef = useRef<{
    entityId: string;
    tool: "pencil" | "eraser" | "rect";
    /** Para pencil/eraser: último (col,row) pintado — dedup durante drag. */
    lastCellKey: string | null;
    /** Para rect: origem do retângulo. */
    rectOrigin: { col: number; row: number } | null;
    /** Tile a ser aplicado (0 = apaga). */
    tileIndex: number;
    terrain?: TerrainBrush;
    pointerFrame: ReturnType<typeof canvasPointerFrame>;
    paintedInDrag: boolean;
  } | null>(null);

  const [emulatorActive, setEmulatorActive] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [gridSnap, setGridSnap] = useState(true);
  const [moveScope, setMoveScope] = useState<"entity" | "layer">("entity");
  const [roundMotionOpen, setRoundMotionOpen] = useState(false);
  const roundDrag = useRef<{ id: number; x: number } | null>(null);
  const roundMotionAvailable = Boolean(roundMotion && selectedEntityId === "arena");
  const movingRoundBand = roundMotionAvailable && roundMotionOpen;
  const [moveGlobalCollisionMap, setMoveGlobalCollisionMap] = useState(false);
  const [collisionPaintValue, setCollisionPaintValue] = useState<0 | 1>(1);
  const [showMaterialBrush, setShowMaterialBrush] = useState(false);
  const [materialBrush, setMaterialBrush] = useState<string | null>();
  const [tilePaletteOpen, setTilePaletteOpen] = useState<boolean | null>(null);
  const [showTilemapGrid, setShowTilemapGrid] = useState(true);
  const [dismissedTilemap, setDismissedTilemap] = useState<string | null>(null);
  const [newTilemapId, setNewTilemapId] = useState<string | null>(null);
  const [templateCompositionBaseline, setTemplateCompositionBaseline] = useState<Scene | null>(null);
  const [templateCompositionPreview, setTemplateCompositionPreview] = useState<{
    projectDir: string;
    projectSessionId: number;
    scenePath: string;
    revision: number;
    changes: TemplatePositionChange[];
    missing: string[];
  } | null>(null);
  useEffect(() => {
    let current = true;
    setTemplateCompositionBaseline(null);
    setTemplateCompositionPreview(null);
    if (activeProjectDir && activeScenePath) {
      void getReferenceTemplateComposition(activeProjectDir, activeScenePath)
        .then((baseline) => { if (current) setTemplateCompositionBaseline(baseline); })
        .catch(() => { /* Other project templates have no reference composition. */ });
    }
    return () => { current = false; };
  }, [activeProjectDir, activeScenePath]);
  useEffect(() => {
    setMoveScope("entity");
    setMoveGlobalCollisionMap(false);
    setCollisionPaintValue(1);
    setShowMaterialBrush(false);
    setMaterialBrush(undefined);
  }, [activeProjectDir, activeScenePath]);
  useEffect(() => setMoveGlobalCollisionMap(false), [activeLayerId]);
  useEffect(() => {
    setSceneProbe(null);
    setSceneProbeArmed(false);
  }, [activeProjectDir, activeScenePath, activeViewportTab]);
  const [showGrid, setShowGrid] = useState(false);
  const [showSubGrid, setShowSubGrid] = useState(false);
  const [hiddenSceneGroups, setHiddenSceneGroups] = useState<Partial<Record<SceneVisibilityId, boolean>>>({});
  const visibility = useMemo(() => sceneVisibility(frameTarget, activeScene), [frameTarget, activeScene]);
  const backdropVisible = !hiddenSceneGroups.backdrop;
  const tilemapVisible = useCallback((id: string) => !hiddenSceneGroups[visibility.tilemapGroups.get(id) ?? "artwork"],
    [hiddenSceneGroups, visibility]);
  const [showTilemaps, setShowTilemaps] = useState(true);
  const [showSprites, setShowSprites] = useState(true);
  const nativeCProject = hwStatus?.analysis_mode === "native_c";
  const logicSource = useCodeFocusStore((s) => s.logicSource);
  const setLogicSource = useCodeFocusStore((s) => s.setLogicSource);
  const paletteMapEnabled = usePalettePlanStore((s) => s.mapEnabled);
  const paletteBankFilter = usePalettePlanStore((s) => s.bankFilter);
  const palettePlan = usePalettePlanStore((s) => s.plan);
  const paletteMarks = useMemo(() => (palettePlan ? entityPaletteMarks(palettePlan) : null), [palettePlan]);
  /** Objetos fora dos bancos escolhidos no filtro A–D do painel de paletas. */
  const paletteFilteredOut = useCallback(
    (entityId: string) => {
      if (!paletteMarks || paletteBankFilter.length === 4) return false;
      const bank = paletteMarks.get(entityId)?.bank;
      return bank !== undefined && !paletteBankFilter.includes(bank);
    },
    [paletteMarks, paletteBankFilter]
  );
  const attentionFocus = useSceneAttentionStore((s) => s.focus);
  const setAttentionFocus = useSceneAttentionStore((s) => s.setFocus);
  const [showCollisionOverlay, setShowCollisionOverlay] = useState(false);
  const [showCameraOverlay, setShowCameraOverlay] = useState(true);
  const [showEntityBounds, setShowEntityBounds] = useState(true);
  const [entityLabelPreference, setEntityLabelPreference] = useState<boolean | null>(null);
  const showEntityLabels = entityLabelPreference ?? !compactTools;
  const labelFocusedEntity = compactTools && entityLabelPreference === null;
  const [showStagingOverlay, setShowStagingOverlay] = useState(false);
  const [showViewportWarnings, setShowViewportWarnings] = useState(false);
  const [showSceneNavigator, setShowSceneNavigator] = useState(false);
  // Composition tools remain available from the toolbar without covering the canvas on entry.
  const [showCommandDock, setShowCommandDock] = useState(false);
  const [showKeyColor, setShowKeyColor] = useState(false);
  const [guideSnap, setGuideSnap] = useState(true);
  const [gameViewLight, setGameViewLight] = useState(false);
  const [guideDragState, setGuideDrag] = useState<GuideDragState | null>(null);
  const [saveStateBusy, setSaveStateBusy] = useState(false);
  const [loadStateBusy, setLoadStateBusy] = useState(false);
  const [showSaveJourney, setShowSaveJourney] = useState(false);
  const [rewindBusy, setRewindBusy] = useState(false);
  const [stepBusy, setStepBusy] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const [playReplayBusy, setPlayReplayBusy] = useState(false);
  const [gameViewportScale, setGameViewportScale] = useState(1);
  const [replayRecording, setReplayRecording] = useState(false);
  const [lastReplayPath, setLastReplayPath] = useState<string | null>(null);
  const [audioMuted, setAudioMuted] = useState(false);
  const [assetHotReloadNotice, setAssetHotReloadNotice] = useState<string | null>(null);
  const [showPerformanceOverlay, setShowPerformanceOverlay] = useState(true);
  const [assetCacheVersion, setAssetCacheVersion] = useState(0);
  const [sceneMousePos, setSceneMousePos] = useState<{ x: number; y: number } | null>(null);
  const rememberedSceneCamera = studio.cameras.scene;
  const canResumeSceneView = rememberedSceneCamera && activeScenePath
    && (rememberedSceneCamera.scenePath ?? studio.savedScenePath) === activeScenePath;
  const sceneViewKey = `${activeProjectDir}:${activeScenePath}:${activeScene?.scene_id ?? ""}`;
  const [viewportPan, setViewportPan] = useState(() => canResumeSceneView
    ? { x: rememberedSceneCamera.panX, y: rememberedSceneCamera.panY }
    : { x: 0, y: 0 });
  const latestSceneCamera = useRef({ zoom: viewportZoom, panX: viewportPan.x, panY: viewportPan.y });
  if (activeViewportTab === "scene") latestSceneCamera.current = { zoom: viewportZoom, panX: viewportPan.x, panY: viewportPan.y };
  // Debounce panning while the scene is visible. Flush the latest pose of the
  // editor camera when another workspace replaces the viewport.
  useEffect(() => {
    if (activeViewportTab !== "scene" || !activeScenePath) return;
    const handle = window.setTimeout(() => rememberWorkspaceCamera("scene", {
      scenePath: activeScenePath, zoom: viewportZoom, panX: viewportPan.x, panY: viewportPan.y,
    }), 120);
    return () => window.clearTimeout(handle);
  }, [activeScenePath, activeViewportTab, rememberWorkspaceCamera, viewportPan.x, viewportPan.y, viewportZoom]);
  useEffect(() => {
    if (activeViewportTab !== "scene" || !activeScenePath) return;
    return () => {
      const state = useEditorStore.getState();
      if (state.activeProjectDir === activeProjectDir && state.activeScenePath === activeScenePath
          && state.studio.restoreSeq === studio.restoreSeq) {
        rememberWorkspaceCamera("scene", { scenePath: activeScenePath, ...latestSceneCamera.current });
      }
    };
  }, [activeProjectDir, activeScenePath, activeViewportTab, rememberWorkspaceCamera, studio.restoreSeq]);
  const initialSceneFocusRef = useRef<string | null>(canResumeSceneView ? sceneViewKey : null);
  const autoFitRef = useRef<{ zoom: number; width: number; height: number; touched: boolean } | null>(null);
  const lastAppliedRestoreSeq = useRef(studio.restoreSeq);
  useEffect(() => {
    if (lastAppliedRestoreSeq.current === studio.restoreSeq) {
      return;
    }
    lastAppliedRestoreSeq.current = studio.restoreSeq;
    const camera = studio.cameras.scene;
    if (camera && (!camera.scenePath || camera.scenePath === activeScenePath)) {
      initialSceneFocusRef.current = sceneViewKey;
      autoFitRef.current = null;
      setViewportPan({ x: camera.panX, y: camera.panY });
    }
  }, [activeScenePath, sceneViewKey, studio.cameras.scene, studio.restoreSeq]);
  const [clampViewportToWorld, setClampViewportToWorld] = useState(true);
  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{ startX: number; startY: number; startPanX: number; startPanY: number } | null>(null);
  const [sgdkOnboardingDismissed, setSgdkOnboardingDismissed] = useState(
    () => localStorage.getItem("rds:sgdk-onboarding-dismissed") === "1"
  );
  const projectSourceKind = useEditorStore((state) => state.projectSourceKind);
  const isSgdkProject = projectSourceKind === "external_sgdk" || projectSourceKind === "imported_sgdk";
  const hasEmulatorSession = emulatorLoaded || emulatorActive;
  const importedSceneHasAuthoringContent = Boolean(
    activeScene &&
      (activeScene.entities.length > 0 ||
        activeScene.background_layers.length > 0 ||
        (activeScene.layers?.some((layer) => layer.entity_ids.length > 0) ?? false))
  );
  const showSgdkOnboarding =
    isSgdkProject && !sgdkOnboardingDismissed && !importedSceneHasAuthoringContent;
  const sgdkOnboarding = getSgdkOnboardingContent(projectSourceKind);
  const sceneContext = resolveSceneWorkspaceContext({
    scene: activeScene,
    scenePath: activeScenePath,
    projectSourceKind,
  });
  const selectedEntity =
    selectedEntityId && !selectedEntityId.startsWith("layer::")
      ? activeScene?.entities.find((entity) => entity.entity_id === selectedEntityId) ?? null
      : null;
  const priorityScope = JSON.stringify([projectSessionId, activeScenePath, selectedEntityId, useEditorStore.getState().sceneRevision]);
  const drawingPriority = priorityBrush?.scope === priorityScope && editorMode === "select"
    && activeTarget === "megadrive" && activeViewportTab === "scene";

  function cancelPriorityDrawing() {
    priorityDrag.current = null;
    setPriorityPreview(null);
    setPriorityBrush(null);
  }
  const nativeAnimations = nativeAnimationNames(selectedEntity?.components.sprite, activeTarget, projectSourceKind);
  const showNativePoses = studio.focus.entityId === selectedEntityId
    && nativeAnimations.includes(studio.focus.animation ?? "");
  const selectedSprite = selectedEntity?.components.sprite;
  const importedAnimations = Object.entries(selectedSprite?.animations ?? {})
    .filter(([, animation]) => animation.frames.length > 0 && Array.isArray(animation.mugen_frames))
    .map(([name]) => name);
  const animationNames = nativeAnimations.length > 0 ? nativeAnimations : importedAnimations;
  const pixelBlock = !activeProjectDir ? "Abra um projeto para editar pixels."
    : adapterPalettes ? "A arte deste round é editada no painel de recursos do Master System." : null;
  const animationBlock = !selectedSprite ? "Selecione um sprite na Cena."
    : animationNames.length === 0 && !adapterAnimation ? unavailableAnimationReason(selectedSprite, projectVideoMode.label)
    : null;
  function switchCanvasWorkspace(task: "scene" | "pixels" | "character") {
    if (activeViewportTab === "scene") {
      rememberWorkspaceCamera("scene", { ...latestSceneCamera.current, scenePath: activeScenePath ?? undefined });
    }
    const background = task === "pixels" && !selectedSprite
      ? activeScene?.background_layers.find(layer => selectedEntityId === `layer::${layer.layer_id}`) : undefined;
    const pixelEntity = selectedSprite ? selectedEntity : activeScene?.entities.find(entity => entity.components.sprite?.asset);
    const defaultBackground = task === "pixels" && !pixelEntity ? activeScene?.background_layers[0] : undefined;
    const pixelBackground = background ?? defaultBackground;
    const entityId = task === "pixels" ? (pixelBackground ? null : pixelEntity?.entity_id ?? null) : selectedEntity?.entity_id ?? null;
    if (task === "pixels" && activeViewportTab === "scene") {
      useEditorStore.getState().setArtStudioAssetPath(pixelBackground?.tileset ?? null);
    }
    const focus = studio.focus;
    const animation = task === "character" && !animationNames.includes(focus.animation ?? "")
      ? animationNames[0] ?? null : focus.animation;
    openStudioEditor({ mode: "switch", focus: {
      task, entityId, animation,
      ...(animation === focus.animation ? {} : { occurrenceId: null, boxKey: null, eventId: null }),
    } });
  }
  const compositionLayer = activeScene?.layers?.find((layer) => layer.id === activeLayerId) ?? null;
  const compositionMembers = compositionLayer && activeScene
    ? layerCompositionEntities(compositionLayer, activeScene.entities)
    : null;
  function previewTemplateComposition() {
    if (!templateCompositionBaseline || !activeScene || !activeProjectDir || !activeScenePath) return;
    const preview = restoreTemplateEntityPositions(activeScene, templateCompositionBaseline);
    if (!preview) return;
    setTemplateCompositionPreview({
      projectDir: activeProjectDir,
      projectSessionId,
      scenePath: activeScenePath,
      revision: useEditorStore.getState().sceneRevision,
      changes: preview.changes,
      missing: preview.missing,
    });
  }

  function applyTemplateComposition() {
    const preview = templateCompositionPreview;
    const baseline = templateCompositionBaseline;
    const state = useEditorStore.getState();
    if (!preview || !baseline || !state.activeScene || !state.activeSceneSource ||
      state.activeProjectDir !== preview.projectDir || state.activeScenePath !== preview.scenePath ||
      state.projectSessionId !== preview.projectSessionId ||
      state.sceneRevision !== preview.revision) {
      setTemplateCompositionPreview(null);
      logMessage("warn", "[Viewport] A cena mudou; abra uma nova prévia antes de restaurar.");
      return;
    }
    const resolved = restoreTemplateEntityPositions(state.activeScene, baseline);
    const source = restoreTemplateEntityPositions(state.activeSceneSource, baseline);
    if (!resolved || !source) return;
    setTemplateCompositionPreview(null);
    if (resolved.changes.length === 0 && source.changes.length === 0) return;
    state.replaceScenesWithHistory(resolved.scene, source.scene);
    void persistActiveScene(preview.projectDir, "Viewport", "Posições do template restauradas.")
      .catch((error) => logMessage("error", `[Viewport] Falha ao salvar a composição restaurada: ${String(error)}`));
  }
  const sceneWorld = resolveSceneWorldMetrics(activeScene, frameTarget, megadriveVideoWidth, megadriveVideoHeight);
  const hudBandInfo = useMemo(() => activeTarget === "megadrive"
    ? hudBand(activeScene, mdHudGrid(megadriveVideoWidth, megadriveVideoHeight))
    : null, [activeScene, activeTarget, megadriveVideoWidth, megadriveVideoHeight]);
  const selectedImportedContext = selectedEntity
    ? resolveImportedEntityContext(selectedEntity)
    : null;
  const selectedEntitySourceRefs = selectedEntity ? resolveEntitySourceRefs(selectedEntity) : [];
  const hotReloadNoticeTimerRef = useRef<number | null>(null);
  const assetIssueLogRef = useRef<Set<string>>(new Set());
  const [shortcutHint, setShortcutHint] = useState<{ key: string; label: string } | null>(null);
  const shortcutHintTimerRef = useRef<number | null>(null);
  /** Lista contextual de entidades sob o ponteiro (Shift+clique em pilha densa). */
  const [denseStackPicker, setDenseStackPicker] = useState<{
    clientX: number;
    clientY: number;
    stack: Entity[];
  } | null>(null);
  const [denseStackFilter, setDenseStackFilter] = useState<"all" | "sprite" | "tilemap" | "camera" | "imported">(
    "all"
  );
  const [denseStackSpotlight, setDenseStackSpotlight] = useState(false);
  const [denseStackPickerIndex, setDenseStackPickerIndex] = useState(0);
  const [denseStackPreviewEntityId, setDenseStackPreviewEntityId] = useState<string | null>(null);
  const [soloEntityId, setSoloEntityId] = useState<string | null>(null);
  const lastOverlayHwStatusRef = useRef(
    hwStatus ? { sessionId: projectSessionId, status: hwStatus } : null
  );
  const frameTimingRef = useRef<{ windowStartAt: number; frames: number }>({ windowStartAt: 0, frames: 0 });
  const presentationObservation = useEditorStore((state) => state.presentationObservation);
  const sceneWidth = sceneWorld.worldWidth;
  const sceneHeight = sceneWorld.worldHeight;
  const sceneFrameWidth = sceneWorld.frame.width;
  const sceneFrameHeight = sceneWorld.frame.height;
  const creatorWorkflow = useMemo(
    () =>
      buildCreatorWorkflowContext({
        scene: activeScene,
        target: activeTarget,
        megadriveWidth: megadriveVideoWidth,
        megadriveHeight: megadriveVideoHeight,
        selectedEntityId,
        activeTilemapId,
        editorMode,
        activeBrushTileIndex: activeBrush?.kind === "tile" ? activeBrush.tileIndex ?? 0 : null,
        tilePaintTool,
        soloEntityId,
      }),
    [
      activeBrush,
      activeScene,
      activeTarget,
      activeTilemapId,
      editorMode,
      megadriveVideoWidth,
      megadriveVideoHeight,
      selectedEntityId,
      soloEntityId,
      tilePaintTool,
    ]
  );
  const sceneWorldMinX = sceneWorld.bounds.minX;
  const sceneWorldMinY = sceneWorld.bounds.minY;
  const sceneWorldMaxX = sceneWorld.bounds.maxX;
  const sceneWorldMaxY = sceneWorld.bounds.maxY;
  const sceneScaleWidth = Math.round(sceneWidth * viewportZoom);
  const sceneScaleHeight = Math.round(sceneHeight * viewportZoom);
  const sceneChromeOffset = gameViewLight ? 0 : SCENE_RULER_SIZE;
  const sceneGuideStorageKey = getGuideStorageKey(
    activeProjectDir,
    activeScenePath || activeScene?.scene_id || null
  );
  const guideDrag = guideDragState?.storageKey === sceneGuideStorageKey ? guideDragState : null;
  const [guideState, setGuideState] = useState(() => ({
    storageKey: sceneGuideStorageKey,
    guides: loadSceneGuides(sceneGuideStorageKey),
  }));
  const guideBounds = useMemo(() => ({
    vertical: { min: Math.ceil(sceneWorldMinX), max: Math.floor(sceneWorldMaxX) },
    horizontal: { min: Math.ceil(sceneWorldMinY), max: Math.floor(sceneWorldMaxY) },
  }), [sceneWorldMaxX, sceneWorldMaxY, sceneWorldMinX, sceneWorldMinY]);
  const sceneGuides = useMemo(() => {
    if (guideState.storageKey !== sceneGuideStorageKey) return [];
    return guideState.guides
      .map((guide) => ({
        ...guide,
        position: clamp(guide.position, guideBounds[guide.orientation].min, guideBounds[guide.orientation].max),
      }))
      .sort((left, right) => left.position - right.position);
  }, [guideBounds, guideState, sceneGuideStorageKey]);
  const updateSceneGuides = useCallback((update: (guides: SceneGuide[]) => SceneGuide[]) => {
    setGuideState((current) => current.storageKey === sceneGuideStorageKey
      ? { ...current, guides: update(current.guides) }
      : current);
  }, [sceneGuideStorageKey]);
  const saveSceneGuide = useCallback((id: string | null, orientation: SceneGuideOrientation, position: number) => {
    const guide = { id: id ?? createSceneGuideId(), orientation, position };
    updateSceneGuides((current) => [...current.filter((item) => item.id !== guide.id), guide]);
  }, [updateSceneGuides]);
  const removeSceneGuide = useCallback((id: string) => {
    updateSceneGuides((current) => current.filter((item) => item.id !== id));
  }, [updateSceneGuides]);
  const sceneDensityStatus = useMemo(() => buildSceneDensityStatus(activeScene), [activeScene]);
  const activeTilemapEntityForPalette = useMemo(() => {
    if (!activeScene) {
      return null;
    }
    const id =
      activeTilemapId ??
      (selectedEntity?.components?.tilemap ? selectedEntity.entity_id : null);
    if (!id) {
      return null;
    }
    return activeScene.entities.find((e) => e.entity_id === id && e.components.tilemap) ?? null;
  }, [activeScene, activeTilemapId, selectedEntity]);
  const workbenchEntity = activeTilemapEntityForPalette;
  const workbenchMap = workbenchEntity?.components.tilemap;
  const workbenchId = workbenchEntity?.entity_id;
  const tileEditing = useTilemapPixelEditing(activeProjectDir, activeScenePath, workbenchId, workbenchMap);
  const { preview: tilePixelPreview } = tileEditing;
  const tilemapPlacement = editorMode === "paint" && activeBrush?.kind === "tile";
  const tileLibraryVisible = tilePaletteOpen ?? tilemapPlacement;
  const workbenchVisible = !!workbenchMap && !smsArt && !gameViewLight
    && (dismissedTilemap !== workbenchId || tilemapPlacement || Boolean(tileEditing.draft));
  const tilemapLocked = !!workbenchId && entityEditLock(workbenchId, activeScene?.layers,
    useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? []).locked;
  const tilemapHidden = activeScene?.layers?.some(layer => !layer.visible && layer.entity_ids.includes(workbenchId ?? ""));
  const tilePixelBlock = !activeProjectDir ? "Abra um projeto para editar o atlas."
    : tilemapLocked ? "Desbloqueie a camada para editar os pixels."
      : tilemapHidden ? "Mostre a camada para desenhar sobre o mapa."
        : activeTarget !== "megadrive" ? "Edição de pixels no mapa disponível para planos indexados do Mega Drive."
          : workbenchMap ? tilemapPixelBlocked(workbenchMap) : undefined;
  const openTilePixels = tileEditing.open;
  const nativeTilePixels = workbenchMap?.pattern_height === 16;
  const sceneFieldScale = activeTarget === "megadrive" && megadriveVideoInterlace === 2 ? 2 : 1;
  const openTilePixelsAtEditingZoom = useCallback(() => {
    if (nativeTilePixels && useEditorStore.getState().viewportZoom < 2) setViewportZoom(2);
    void openTilePixels();
  }, [nativeTilePixels, setViewportZoom, openTilePixels]);
  useEffect(() => {
    if (!newTilemapId || newTilemapId !== workbenchId) return;
    setNewTilemapId(null);
    if (!tilePixelBlock) openTilePixelsAtEditingZoom();
  }, [newTilemapId, workbenchId, tilePixelBlock, openTilePixelsAtEditingZoom]);
  const mapTools = workbenchVisible && (!!tileEditing.draft || activeBrush?.kind === "tile" ||
    (!activeBrush && workbenchId === selectedEntityId));
  const mapToolBlock = tileEditing.busy ? "Aguarde a operação no mapa."
    : tilemapLocked ? "Desbloqueie o mapa para editar."
    : tilemapHidden ? "Mostre a camada para editar o mapa." : undefined;
  const chooseMapTool = (tool: "pencil" | "eraser" | "picker" | "rect" | "fill") => {
    if (!workbenchId || mapToolBlock) return;
    cancelPriorityDrawing();
    setSceneProbeArmed(false);
    setShowTilemaps(true);
    if (tileEditing.draft) {
      if (tool !== "rect" && tool !== "fill") tileEditing.setTool(tool);
    } else {
      useEditorStore.getState().activateTilemapTool(workbenchId, tool);
    }
  };
  const roundReasonId = useId();
  const roundToolReason = smsArt
    ? "Master System · A receita deste round permite editar as posições dos lutadores. Use Selecionar (V)."
    : undefined;
  const mapShortcut = useEffectEvent((key: string) => {
    if (roundToolReason && ["b", "e", "c"].includes(key)) return roundToolReason;
    if (workbenchVisible && tileEditing.busy && ["v", "c", "p", "b", "e", "escape"].includes(key)) return mapToolBlock;
    if (!mapTools) return;
    if (key === "b" || key === "e") {
      chooseMapTool(key === "b" ? "pencil" : "eraser");
      return mapToolBlock ?? (tileEditing.draft ? "Pixels do mapa" : "Células do mapa");
    }
    if (tileEditing.draft && ["v", "c", "p", "escape"].includes(key)) {
      if (tileEditing.dirty || tileEditing.busy) return "Aplique ou cancele a prévia do mapa primeiro.";
      tileEditing.close();
      if (key === "escape") return "Edição de pixels fechada";
    }
  });
  const startTilePixelMode = () => {
    if (!workbenchId || tilePixelBlock || tileEditing.busy) return;
    setActiveTilemapId(workbenchId);
    cancelPriorityDrawing();
    setSceneProbeArmed(false);
    setShowTilemaps(true);
    setEditorMode("select");
    openTilePixelsAtEditingZoom();
  };
  const startTilePlacement = () => {
    if (!workbenchId || !workbenchMap || tileEditing.dirty || tileEditing.busy) return;
    tileEditing.close();
    useEditorStore.getState().activateTilemapTool(workbenchId, "pencil");
    setTilePaletteOpen(true);
  };
  const worldToSceneCanvasX = useCallback(
    (worldX: number) => Math.round((worldX - sceneWorldMinX) * viewportZoom),
    [sceneWorldMinX, viewportZoom]
  );
  const worldToSceneCanvasY = useCallback(
    (worldY: number) => Math.round((worldY - sceneWorldMinY) * viewportZoom),
    [sceneWorldMinY, viewportZoom]
  );
  const scaleSceneDimension = useCallback(
    (worldValue: number) => Math.round(worldValue * viewportZoom),
    [viewportZoom]
  );

  useEffect(() => {
    if (!denseStackPicker) {
      setDenseStackFilter("all");
      setDenseStackSpotlight(false);
      setDenseStackPickerIndex(0);
      setDenseStackPreviewEntityId(null);
      return;
    }
    function handleDocPointerDown(ev: PointerEvent) {
      const root = document.querySelector('[data-testid="viewport-dense-stack-picker"]');
      if (root instanceof HTMLElement && !root.contains(ev.target as Node)) {
        setDenseStackPicker(null);
      }
    }
    document.addEventListener("pointerdown", handleDocPointerDown, true);
    return () => document.removeEventListener("pointerdown", handleDocPointerDown, true);
  }, [denseStackPicker]);
  const denseStackFiltered = useMemo(() => {
    if (!denseStackPicker) {
      return [] as Entity[];
    }
    return denseStackPicker.stack.filter((entity) => {
      if (denseStackFilter === "all") {
        return true;
      }
      if (denseStackFilter === "sprite") {
        return Boolean(entity.components?.sprite);
      }
      if (denseStackFilter === "tilemap") {
        return Boolean(entity.components?.tilemap);
      }
      if (denseStackFilter === "camera") {
        return Boolean(entity.components?.camera);
      }
      return resolveImportedEntityContext(entity).isImported;
    });
  }, [denseStackFilter, denseStackPicker]);
  useEffect(() => {
    if (!soloEntityId) {
      return;
    }
    if (!activeScene?.entities.some((entity) => entity.entity_id === soloEntityId)) {
      setSoloEntityId(null);
    }
  }, [activeScene?.entities, soloEntityId]);
  // R3-02: isolation is a derived editor view; switching scene exits it without touching authoring.
  useEffect(() => {
    setSoloEntityId(null);
  }, [activeScenePath]);
  useEffect(() => {
    if (!soloEntityId) return;
    const onKey = (event: KeyboardEvent) => {
      if (!escapeExitsIsolation(event)) return;
      event.preventDefault();
      setSoloEntityId(null);
      logMessage("info", "[Viewport] Isolamento encerrado (Esc). Visibilidade escolhida preservada.");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [logMessage, soloEntityId]);
  useEffect(() => {
    if (!denseStackPicker) {
      return;
    }
    const safeIndex = clamp(denseStackPickerIndex, 0, Math.max(0, denseStackFiltered.length - 1));
    if (safeIndex !== denseStackPickerIndex) {
      setDenseStackPickerIndex(safeIndex);
      return;
    }
    const previewEntityId = denseStackFiltered[safeIndex]?.entity_id ?? null;
    if (previewEntityId !== denseStackPreviewEntityId) {
      setDenseStackPreviewEntityId(previewEntityId);
    }
  }, [denseStackFiltered, denseStackPicker, denseStackPickerIndex, denseStackPreviewEntityId]);
  useEffect(() => {
    if (!denseStackPicker) {
      return;
    }
    const picker = denseStackFiltered;
    function handleDensePickerKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDenseStackPicker(null);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setDenseStackPickerIndex((current) =>
          picker.length > 0 ? (current + 1) % picker.length : 0
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setDenseStackPickerIndex((current) =>
          picker.length > 0
            ? (current - 1 + picker.length) % picker.length
            : 0
        );
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const candidate = picker[denseStackPickerIndex];
        if (!candidate) {
          return;
        }
        setSelectedEntityId(candidate.entity_id);
        setDenseStackPicker(null);
        logMessage("info", `[Viewport] Selecionado da pilha: ${getEntityDisplayName(candidate)}.`);
      }
    }
    window.addEventListener("keydown", handleDensePickerKeyDown);
    return () => window.removeEventListener("keydown", handleDensePickerKeyDown);
  }, [denseStackFiltered, denseStackPicker, denseStackPickerIndex, logMessage, setSelectedEntityId]);
  const collisionOversizedForConsole = useMemo(() => {
    const sz = sceneWorld.collisionWorldSize;
    if (!sz) {
      return false;
    }
    return sz.width > sceneFrameWidth || sz.height > sceneFrameHeight;
  }, [sceneFrameHeight, sceneFrameWidth, sceneWorld.collisionWorldSize]);
  const collisionAuthoringWarnings = useMemo(() => {
    const lines = hwStatus?.warnings ?? [];
    return lines.filter((w) => /collision|colis|mapa/i.test(w)).slice(0, 3);
  }, [hwStatus?.warnings]);
  const showWorldAuthoringStrip =
    activeViewportTab === "scene" &&
    !gameViewLight &&
    Boolean(activeScene) &&
    (sceneWorld.largeWorld || collisionOversizedForConsole);
  const visibleWorldRect = useMemo(() => {
    if (sceneStageSize.width <= 0 || sceneStageSize.height <= 0 || viewportZoom <= 0) {
      return null;
    }
    const contentWidth = sceneScaleWidth + sceneChromeOffset;
    const contentHeight = sceneScaleHeight + sceneChromeOffset;
    const contentLeft =
      sceneStageSize.width / 2 - contentWidth / 2 + viewportPan.x + sceneChromeOffset;
    const contentTop =
      sceneStageSize.height / 2 - contentHeight / 2 + viewportPan.y + sceneChromeOffset;
    const minX = sceneWorld.bounds.minX + (0 - contentLeft) / viewportZoom;
    const minY = sceneWorld.bounds.minY + (0 - contentTop) / viewportZoom;
    const maxX = sceneWorld.bounds.minX + (sceneStageSize.width - contentLeft) / viewportZoom;
    const maxY = sceneWorld.bounds.minY + (sceneStageSize.height - contentTop) / viewportZoom;
    return {
      x: Math.max(sceneWorld.bounds.minX, minX),
      y: Math.max(sceneWorld.bounds.minY, minY),
      width: Math.min(sceneWorld.bounds.maxX, maxX) - Math.max(sceneWorld.bounds.minX, minX),
      height: Math.min(sceneWorld.bounds.maxY, maxY) - Math.max(sceneWorld.bounds.minY, minY),
    };
  }, [
    sceneChromeOffset,
    sceneScaleHeight,
    sceneScaleWidth,
    sceneStageSize.height,
    sceneStageSize.width,
    sceneWorld.bounds.maxX,
    sceneWorld.bounds.maxY,
    sceneWorld.bounds.minX,
    sceneWorld.bounds.minY,
    viewportPan.x,
    viewportPan.y,
    viewportZoom,
  ]);
  const cameraWindowRect = useMemo(() => {
    const cameraX = sceneWorld.camera?.x ?? Math.round(sceneWorld.centerX - sceneFrameWidth / 2);
    const cameraY = sceneWorld.camera?.y ?? Math.round(sceneWorld.centerY - sceneFrameHeight / 2);
    return {
      left: (cameraX - sceneWorld.bounds.minX) * viewportZoom + sceneChromeOffset,
      top: (cameraY - sceneWorld.bounds.minY) * viewportZoom + sceneChromeOffset,
      width: sceneFrameWidth * viewportZoom,
      height: sceneFrameHeight * viewportZoom,
    };
  }, [
    sceneChromeOffset,
    sceneFrameHeight,
    sceneFrameWidth,
    sceneWorld.bounds.minX,
    sceneWorld.bounds.minY,
    sceneWorld.camera?.x,
    sceneWorld.camera?.y,
    sceneWorld.centerX,
    sceneWorld.centerY,
    viewportZoom,
  ]);
  const clampPanToStage = useCallback(
    (pan: { x: number; y: number }, zoom = viewportZoom) => {
      const stageRect = sceneStageRef.current?.getBoundingClientRect();
      if (!stageRect) {
        return pan;
      }
      return clampViewportPan({
        enabled: clampViewportToWorld,
        pan,
        stageWidth: stageRect.width,
        stageHeight: stageRect.height,
        contentWidth: Math.round(sceneWidth * zoom) + sceneChromeOffset,
        contentHeight: Math.round(sceneHeight * zoom) + sceneChromeOffset,
      });
    },
    [clampViewportToWorld, sceneChromeOffset, sceneHeight, sceneWidth, viewportZoom]
  );
  const focusWorldPoint = useCallback(
    (pointX: number, pointY: number, nextZoom = viewportZoom) => {
      const nextPan = getViewportPanForWorldPoint({
        pointX,
        pointY,
        zoom: nextZoom,
        worldBounds: sceneWorld.bounds,
        worldWidth: sceneWidth,
        worldHeight: sceneHeight,
        contentOffset: sceneChromeOffset,
      });
      setViewportPan(clampPanToStage(nextPan, nextZoom));
    },
    [clampPanToStage, sceneChromeOffset, sceneHeight, sceneWidth, sceneWorld.bounds, viewportZoom]
  );
  const focusEntityInViewport = useCallback(
    (entity: Entity) => {
      const bounds = getEntityBounds(entity, frameTarget, activeScene?.entities ?? [], megadriveVideoWidth, megadriveVideoHeight);
      focusWorldPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    },
    [activeScene?.entities, frameTarget, focusWorldPoint, megadriveVideoWidth, megadriveVideoHeight]
  );
  const focusSelectedEntity = useCallback(() => {
    if (!selectedEntity) {
      return;
    }
    focusEntityInViewport(selectedEntity);
  }, [focusEntityInViewport, selectedEntity]);
  const focusActiveTilemapEntity = useCallback(() => {
    if (!activeTilemapEntityForPalette) {
      logMessage("warn", "[Viewport] Nenhum tilemap ativo para focar.");
      return;
    }
    focusEntityInViewport(activeTilemapEntityForPalette);
    logMessage(
      "info",
      `[Viewport] Tilemap ativo focado: ${getEntityDisplayName(activeTilemapEntityForPalette)}.`
    );
  }, [activeTilemapEntityForPalette, focusEntityInViewport, logMessage]);
  const selectDenseStackEntity = useCallback(
    (entity: Entity, options: { focus?: boolean; solo?: boolean } = {}) => {
      setSelectedEntityId(entity.entity_id);
      if (options.solo) {
        setSoloEntityId(entity.entity_id);
      }
      if (options.focus) {
        focusEntityInViewport(entity);
      }
      setDenseStackPicker(null);
      logMessage(
        "info",
        `[Viewport] Selecionado da pilha: ${getEntityDisplayName(entity)}${options.solo ? " (solo ativo)" : ""}.`
      );
    },
    [focusEntityInViewport, logMessage, setSelectedEntityId]
  );
  const toggleSelectedEntitySolo = useCallback(() => {
    if (!selectedEntity) {
      return;
    }
    setSoloEntityId((current) => {
      const next = current === selectedEntity.entity_id ? null : selectedEntity.entity_id;
      logMessage(
        "info",
        next
          ? `[Viewport] Solo temporario ligado para '${getEntityDisplayName(selectedEntity)}'.`
          : "[Viewport] Solo temporario desligado."
      );
      return next;
    });
  }, [logMessage, selectedEntity]);
  const openSelectedEntityLogic = useCallback(() => {
    if (!selectedEntity || !entityHasLogicWorkspace(selectedEntity)) {
      return;
    }
    openStudioEditor({ focus: { task: "actions", entityId: selectedEntity.entity_id } });
    logMessage(
      "info",
      `[Viewport] Navegando para Logic Workspace: ${getEntityDisplayName(selectedEntity)}.`
    );
  }, [logMessage, selectedEntity, setActiveViewportTab, setActiveWorkspace, setSelectedEntityId]);
  const openSelectedEntityArt = useCallback(() => {
    if (!selectedEntity?.components.sprite) {
      return;
    }
    openStudioEditor({ focus: { task: "character", entityId: selectedEntity.entity_id } });
    logMessage(
      "info",
      `[Viewport] Navegando para Art Workspace: ${getEntityDisplayName(selectedEntity)}.`
    );
  }, [logMessage, selectedEntity, setActiveViewportTab, setActiveWorkspace, setSelectedEntityId]);
  const openSelectedEntityTilemap = useCallback(() => {
    if (!selectedEntity?.components.tilemap) {
      return;
    }
    setActiveWorkspace("scene");
    setActiveViewportTab("scene");
    setSelectedEntityId(selectedEntity.entity_id);
    setActiveTilemapId(selectedEntity.entity_id);
    setEditorMode("paint");
    const brush = buildTilemapAuthoringBrush(selectedEntity);
    if (brush) {
      setActiveBrush(brush);
    }
    logMessage(
      "info",
      `[Viewport] Tilemap '${getEntityDisplayName(selectedEntity)}' travado para pintura no stage.`
    );
  }, [
    logMessage,
    selectedEntity,
    setActiveBrush,
    setActiveTilemapId,
    setActiveViewportTab,
    setActiveWorkspace,
    setEditorMode,
    setSelectedEntityId,
  ]);
  const openSelectedEntityPrimarySource = useCallback(async () => {
    if (!activeProjectDir) {
      logMessage("warn", "[Viewport] Abra um projeto antes de abrir a fonte real.");
      return;
    }
    const primarySourceRef = selectedEntitySourceRefs[0]?.trim();
    if (!primarySourceRef) {
      logMessage("warn", "[Viewport] Nenhuma fonte rastreavel para a entidade selecionada.");
      return;
    }
    try {
      const result = await openProjectSourcePath(activeProjectDir, primarySourceRef);
      if (!result?.ok) {
        throw new Error(result?.message ?? "Falha ao abrir a fonte no host.");
      }
      logMessage("info", `[Viewport] Fonte aberta: ${primarySourceRef}`);
    } catch (error) {
      logMessage(
        "error",
        `[Viewport] Falha ao abrir '${primarySourceRef}': ${describeError(error)}`
      );
    }
  }, [activeProjectDir, logMessage, selectedEntitySourceRefs]);
  const centerViewportOnCamera = useCallback(() => {
    focusWorldPoint(sceneWorld.centerX, sceneWorld.centerY);
  }, [focusWorldPoint, sceneWorld.centerX, sceneWorld.centerY]);
  const resetSceneView = useCallback(() => {
    const stage = sceneStageRef.current?.getBoundingClientRect();
    if (!stage?.width || !stage.height) return null;
    const zoom = Math.max(0.25, Math.min(1.75, (stage.width - 48) / sceneWidth, (stage.height - 48) / sceneHeight));
    setViewportZoom(zoom);
    focusWorldPoint(sceneWorld.bounds.minX + sceneWidth / 2, sceneWorld.bounds.minY + sceneHeight / 2, zoom);
    return zoom;
  }, [focusWorldPoint, sceneHeight, sceneWidth, sceneWorld.bounds.minX, sceneWorld.bounds.minY, setViewportZoom]);
  const expandedMap = useRef(false);
  useEffect(() => {
    if (!expandedMap.current) return;
    expandedMap.current = false;
    resetSceneView();
  }, [activeScene, resetSceneView]);

  const focusCollisionMapCenter = useCallback(() => {
    const sz = sceneWorld.collisionWorldSize;
    if (sz) {
      focusWorldPoint(sz.width / 2, sz.height / 2);
      logMessage(
        "info",
        "[Viewport] Centro do mapa de colisao focado (ferramenta de autoria: mundo maior que a janela MD)."
      );
    } else {
      focusWorldPoint(sceneWorld.centerX, sceneWorld.centerY);
      logMessage("info", "[Viewport] Sem collision_map dimensionado; foco no centro do mundo.");
    }
  }, [focusWorldPoint, logMessage, sceneWorld.centerX, sceneWorld.centerY, sceneWorld.collisionWorldSize]);
  const applyAuthoringStagingLayout = useCallback(() => {
    if (!activeScene) {
      return;
    }
    const spriteEntities = activeScene.entities.filter((entity) => entity.components?.sprite);
    if (spriteEntities.length < 2) {
      logMessage("info", "[Viewport] Cena sem densidade suficiente para staging de autoria.");
      return;
    }
    beginHistoryCapture();
    try {
      spriteEntities.forEach((entity, index) => {
        const row = Math.floor(index / 8);
        const col = index % 8;
        const nextX = sceneWorld.bounds.minX + 40 + col * 56;
        const nextY = sceneWorld.bounds.minY + 48 + row * 56;
        const semantics = entity.components.logic?.imported_semantics;
        const auditFlags = Array.from(
          new Set([...(semantics?.audit_flags ?? []), "position:staging_layout"])
        );
        updateEntity(
          entity.entity_id,
          {
            transform: {
              ...entity.transform,
              x: nextX,
              y: nextY,
            },
            components: {
              ...entity.components,
              logic: entity.components.logic
                ? {
                    ...entity.components.logic,
                    imported_semantics: semantics
                      ? { ...semantics, audit_flags: auditFlags }
                      : entity.components.logic.imported_semantics,
                  }
                : entity.components.logic,
            },
          },
          { recordHistory: false }
        );
      });
      commitHistoryCapture();
      logMessage(
        "info",
        `[Viewport] Staging de autoria aplicado em ${spriteEntities.length} sprite(s) para remover sobreposicao densa.`
      );
    } catch (error) {
      cancelHistoryCapture();
      logMessage("error", `[Viewport] Falha ao aplicar staging de autoria: ${describeError(error)}`);
    }
  }, [
    activeScene,
    beginHistoryCapture,
    cancelHistoryCapture,
    commitHistoryCapture,
    logMessage,
    sceneWorld.bounds.minX,
    sceneWorld.bounds.minY,
    updateEntity,
  ]);

  activeTabRef.current = activeViewportTab;
  pausedRef.current = emulPaused;

  useEffect(() => {
    for (const entry of assetCacheRef.current.values()) {
      releaseViewportAsset(entry);
    }
    assetCacheRef.current.clear();
    setAssetCacheVersion((current) => current + 1);
  }, [activeProjectDir]);

  useEffect(() => {
    if (activeViewportTab !== "scene") {
      panDragRef.current = null;
      setIsPanning(false);
    }
  }, [activeViewportTab]);

  useEffect(() => {
    if (activeViewportTab !== "scene") {
      return;
    }
    const stage = sceneStageRef.current;
    if (!stage) {
      return;
    }
    const syncSize = () => {
      const rect = stage.getBoundingClientRect();
      setSceneStageSize({ width: rect.width, height: rect.height });
    };
    syncSize();
    const observer = new ResizeObserver(syncSize);
    observer.observe(stage);
    window.addEventListener("resize", syncSize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncSize);
    };
  }, [activeViewportTab]);

  useEffect(() => {
    setViewportPan((current) => {
      const next = clampPanToStage(current);
      return next.x === current.x && next.y === current.y ? current : next;
    });
  }, [clampPanToStage]);

  const viewportZoomRef = useRef(viewportZoom);
  viewportZoomRef.current = viewportZoom;
  useEffect(() => {
    if (activeViewportTab !== "scene" || !activeScene?.scene_id || !sceneStageSize.width || !sceneStageSize.height) {
      return;
    }
    // O painel pode mudar de tamanho depois do primeiro enquadramento (layout reaplicado ao
    // abrir o projeto); reenquadra so ate a primeira interacao na cena, para nao mover o que o usuario mira.
    const fit = autoFitRef.current;
    if (initialSceneFocusRef.current === sceneViewKey) {
      if (!fit || fit.touched || fit.zoom !== viewportZoomRef.current) return;
      if (Math.abs(fit.width - sceneStageSize.width) < 2 && Math.abs(fit.height - sceneStageSize.height) < 2) return;
    }
    initialSceneFocusRef.current = sceneViewKey;
    const zoom = resetSceneView();
    autoFitRef.current = zoom === null ? null : { zoom, width: sceneStageSize.width, height: sceneStageSize.height, touched: false };
  }, [activeScene?.scene_id, activeViewportTab, resetSceneView, sceneStageSize, sceneViewKey]);

  useEffect(() => {
    setGuideState({ storageKey: sceneGuideStorageKey, guides: loadSceneGuides(sceneGuideStorageKey) });
  }, [sceneGuideStorageKey]);

  useEffect(() => {
    setGuideDrag(null);
  }, [activeViewportTab, gameViewLight, sceneGuideStorageKey]);

  useEffect(() => {
    if (guideState.storageKey === sceneGuideStorageKey) {
      saveSceneGuides(sceneGuideStorageKey, guideState.guides);
    }
  }, [guideState, sceneGuideStorageKey]);

  useEffect(() => {
    if (gameViewLight) {
      setSceneMousePos(null);
    }
  }, [gameViewLight]);

  useEffect(() => {
    for (const entry of assetCacheRef.current.values()) {
      releaseViewportAsset(entry);
    }
    assetCacheRef.current.clear();
    setAssetCacheVersion((current) => current + 1);
  }, [showKeyColor, preparedArtwork]);

  const getViewportAsset = useCallback(
    (relativePath?: string | null): ViewportAssetCacheEntry | null => {
      if ((!activeProjectDir && !preparedArtwork) || !relativePath) {
        return null;
      }

      const absolutePath = resolveProjectAssetPath(activeProjectDir, relativePath);
      const cached = assetCacheRef.current.get(absolutePath);
      if (cached) {
        return cached;
      }

      const cacheEntry: ViewportAssetCacheEntry = { status: "loading" };
      assetCacheRef.current.set(absolutePath, cacheEntry);
      const markLoaded = (source: CanvasImageSource, width: number, height: number) => {
        assetCacheRef.current.set(absolutePath, {
          status: "loaded",
          source,
          width,
          height,
        });
        setAssetCacheVersion((current) => current + 1);
      };
      const markFailure = (status: "missing" | "error", detail?: string) => {
        const issueKey = `${absolutePath}::${status}`;
        const message =
          status === "missing"
            ? `[Viewport] Asset ausente: '${relativePath}' (${absolutePath}).`
            : `[Viewport] Falha ao carregar asset: '${relativePath}' (${absolutePath}).`;
        const fullMessage = detail ? `${message} ${detail}` : message;
        if (!assetIssueLogRef.current.has(issueKey)) {
          assetIssueLogRef.current.add(issueKey);
          logMessage(status === "missing" ? "warn" : "error", fullMessage);
        }
        assetCacheRef.current.set(absolutePath, { status, errorMessage: fullMessage });
        setAssetCacheVersion((current) => current + 1);
      };
      if (preparedArtwork) {
        const image = new Image();
        image.onload = () => {
          if (assetCacheRef.current.get(absolutePath) === cacheEntry) markLoaded(image, image.naturalWidth, image.naturalHeight);
        };
        image.onerror = () => {
          if (assetCacheRef.current.get(absolutePath) === cacheEntry) markFailure("error");
        };
        const source = preparedArtwork[relativePath];
        if (source) image.src = source; else markFailure("missing");
        return cacheEntry;
      }
      void loadSceneArtworkAsset(activeProjectDir, relativePath, showKeyColor)
        .then(asset => {
          if (assetCacheRef.current.get(absolutePath) === cacheEntry) markLoaded(asset.source!, asset.width!, asset.height!);
          else releaseViewportAsset(asset);
        })
        .catch(err => {
          if (assetCacheRef.current.get(absolutePath) !== cacheEntry) return;
          const detail = describeError(err);
          markFailure(/not found|nao encontrad|No such file|os error 2/i.test(detail) ? "missing" : "error", detail);
        });
      return cacheEntry;
    },
    [activeProjectDir, logMessage, showKeyColor, preparedArtwork]
  );

  useEffect(() => {
    const refresh = (event: Event) => {
      const update = (event as CustomEvent<TilesetUpdate>).detail;
      if (update.project !== activeProjectDir) return;
      const path = resolveProjectAssetPath(update.project, update.tileset);
      const cached = assetCacheRef.current.get(path);
      if (cached) releaseViewportAsset(cached);
      assetCacheRef.current.delete(path);
      setAssetCacheVersion(version => version + 1);
    };
    window.addEventListener(TILESET_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(TILESET_UPDATED_EVENT, refresh);
  }, [activeProjectDir]);

  // Pré-carregamento de assets da cena para garantir WYSIWYG no primeiro frame
  useEffect(() => {
    if (activeViewportTab !== "scene" || !activeScene || (!activeProjectDir && !preparedArtwork)) return;
    activeScene.entities.forEach((entity) => {
      const sprite = entity.components?.sprite;
      if (sprite?.asset) {
        getViewportAsset(sprite.asset);
      }
      const tilemap = entity.components?.tilemap;
      if (tilemap?.tileset) {
        getViewportAsset(tilemap.tileset);
      }
    });
    activeScene.background_layers.forEach((layer) => {
      const backgroundAsset = layer.tilemap ?? layer.tileset;
      if (backgroundAsset) {
        getViewportAsset(backgroundAsset);
      }
    });
  }, [activeViewportTab, activeScene, activeProjectDir, preparedArtwork, getViewportAsset]);

  const getGuideSnapStep = useCallback(() => {
    return showSubGrid ? SUB_GRID_SIZE : GRID_SNAP_SIZE;
  }, [showSubGrid]);

  const snapPositionToGuides = useCallback(
    (value: number, orientation: SceneGuideOrientation) => {
      if (!guideSnap || sceneGuides.length === 0) {
        return value;
      }

      const threshold = GUIDE_SCREEN_TOLERANCE / Math.max(viewportZoom, 0.25);
      let best = value;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (const guide of sceneGuides) {
        if (guide.orientation !== orientation) {
          continue;
        }
        const distance = Math.abs(guide.position - value);
        if (distance <= threshold && distance < bestDistance) {
          best = guide.position;
          bestDistance = distance;
        }
      }

      return best;
    },
    [guideSnap, sceneGuides, viewportZoom]
  );

  const getSceneCoordsFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const frame = sceneOverlayCanvasRef.current ?? sceneCanvasRef.current;
      if (!frame) {
        return null;
      }

      const rect = frame.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return null;
      }

      return {
        x: sceneWorldMinX + clamp(((clientX - rect.left) / rect.width) * sceneWidth, 0, sceneWidth),
        y: sceneWorldMinY + clamp(((clientY - rect.top) / rect.height) * sceneHeight, 0, sceneHeight),
      };
    },
    [sceneHeight, sceneWidth, sceneWorldMinX, sceneWorldMinY]
  );

  const handleSceneStageWheel = useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (activeViewportTab !== "scene") {
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        const nextZoom = clamp(
          viewportZoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP),
          ZOOM_MIN,
          ZOOM_MAX
        );
        if (nextZoom === viewportZoom) {
          return;
        }
        const worldPoint = getSceneCoordsFromClient(event.clientX, event.clientY);
        setViewportZoom(nextZoom);
        if (worldPoint) {
          window.requestAnimationFrame(() => {
            focusWorldPoint(worldPoint.x, worldPoint.y, nextZoom);
          });
        }
        return;
      }

      if (!sceneWorld.largeWorld && clampViewportToWorld) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setViewportPan((current) =>
        clampPanToStage(
          {
            x: current.x - event.deltaX,
            y: current.y - event.deltaY,
          },
          viewportZoom
        )
      );
    },
    [
      activeViewportTab,
      clampPanToStage,
      clampViewportToWorld,
      focusWorldPoint,
      getSceneCoordsFromClient,
      sceneWorld.largeWorld,
      setViewportZoom,
      viewportZoom,
    ]
  );

  const startGuideDrag = useCallback(
    (orientation: SceneGuideOrientation, clientX: number, clientY: number) => {
      const coords = getSceneCoordsFromClient(clientX, clientY);
      if (!coords || !sceneGuideStorageKey) {
        return;
      }

      const { min, max } = guideBounds[orientation];
      const axisValue = orientation === "vertical" ? coords.x : coords.y;
      const snapStep = getGuideSnapStep();
      const snapped = guideSnap ? snapToGrid(axisValue, snapStep) : axisValue;
      setGuideDrag({
        id: createSceneGuideId(),
        orientation,
        position: clamp(Math.round(snapped), min, max),
        storageKey: sceneGuideStorageKey,
      });
    },
    [getGuideSnapStep, getSceneCoordsFromClient, guideBounds, guideSnap, sceneGuideStorageKey]
  );

  const getGuideHit = useCallback(
    (mx: number, my: number) => {
      const tolerance = GUIDE_SCREEN_TOLERANCE / Math.max(viewportZoom, 0.25);
      let bestGuide: SceneGuide | null = null;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (const guide of sceneGuides) {
        const distance = guide.orientation === "vertical"
          ? Math.abs(mx - guide.position)
          : Math.abs(my - guide.position);
        if (distance <= tolerance && distance < bestDistance) {
          bestGuide = guide;
          bestDistance = distance;
        }
      }

      return bestGuide;
    },
    [sceneGuides, viewportZoom]
  );

  const lastPresentedFrameRef = useRef<FramePresentation | null>(null);
  const paintedEpochs = useRef(new WeakMap<HTMLCanvasElement, number>());
  const renderFrame = useCallback((payload: FramePayload) => {
    const current = useEditorStore.getState();
    if (!acceptsFrame(payload, current.joypadSessionHold ? null : current.coreEpoch, current.emulatorRomIdentity?.sha256, lastPresentedFrameRef.current)) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!paintGameFrame(canvas, payload)) return;
    paintedEpochs.current.set(canvas, payload.core_epoch!);
    current.recordBuildTestFrame(payload.core_epoch!, payload.rom_sha256!, payload.frame_index ?? 0);
    setGameFrameSize((current) => current.width === payload.width && current.height === payload.height
      ? current : { width: payload.width, height: payload.height });
    lastPresentedFrameRef.current = { epoch: payload.core_epoch!, sequence: payload.frame_sequence! };

    renderedFrameCounterRef.current += 1;
    if (renderedFrameCounterRef.current % 10 === 0) {
      setRenderedFrameCount(renderedFrameCounterRef.current);
    }

    const now = performance.now();
    const timing = frameTimingRef.current;
    if (timing.windowStartAt === 0) timing.windowStartAt = now;
    timing.frames += 1;
    const durationMs = now - timing.windowStartAt;
    if (durationMs >= 1000 && timing.frames >= 2) {
      useEditorStore.getState().setPresentationObservation({
        romSha256: payload.rom_sha256!,
        coreEpoch: payload.core_epoch!,
        frames: timing.frames - 1,
        durationMs,
        measuredAt: Date.now(),
      });
      timing.windowStartAt = now;
      timing.frames = 1;
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const sha = emulatorRomIdentity?.sha256;
    if (!canvas || activeViewportTab !== "game" || !emulatorLoaded || !emulPaused
      || !sha || coreEpoch === null || paintedEpochs.current.get(canvas) === coreEpoch) return;
    let cancelled = false;
    // Reopening Test recreates its canvas. Read the paused core without advancing it.
    void emulatorObserve().then((snapshot) => {
      const current = useEditorStore.getState();
      if (cancelled || canvasRef.current !== canvas || !current.emulPaused || current.joypadSessionHold
        || current.coreEpoch !== coreEpoch || current.emulatorRomIdentity?.sha256 !== sha
        || paintedEpochs.current.get(canvas) === coreEpoch || !snapshot.ok || snapshot.rom_sha256 !== sha) return;
      const width = snapshot.framebuffer_width;
      const height = snapshot.framebuffer_height;
      if (paintGameFrame(canvas, { width, height, rgba: snapshot.framebuffer_rgba })) {
        paintedEpochs.current.set(canvas, coreEpoch);
        setGameFrameSize({ width, height });
      }
    }).catch((error: unknown) => {
      if (!cancelled) console.error("Falha ao recuperar o quadro pausado", error);
    });
    return () => { cancelled = true; };
  }, [activeViewportTab, coreEpoch, emulatorLoaded, emulatorRomIdentity?.sha256, emulPaused]);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenToFrames((payload) => {
      const current = useEditorStore.getState();
      if (!disposed && current.emulatorLoaded && current.activeViewportTab === "game" && current.emulPaused) {
        renderFrame(payload);
      }
    }).then((unsubscribe) => {
      if (disposed) unsubscribe();
      else stop = unsubscribe;
    }).catch((error: unknown) => {
      if (!disposed) console.error("Falha ao observar frames pausados", error);
    });
    return () => { disposed = true; stop?.(); };
  }, [renderFrame]);

  useEffect(() => {
    renderedFrameCounterRef.current = 0;
    setRenderedFrameCount(0);
    frameTimingRef.current = { windowStartAt: 0, frames: 0 };
  }, [emulatorRomIdentity?.sha256]);

  useEffect(() => {
    // Pausa não compõe a janela de apresentação da próxima execução.
    frameTimingRef.current = { windowStartAt: 0, frames: 0 };
  }, [emulPaused]);

  const clearAudioQueue = useCallback(() => {
    audioQueueRef.current = [];
  }, []);

  const fillAudioOutput = useCallback((left: Float32Array, right: Float32Array) => {
    for (let index = 0; index < left.length; index += 1) {
      let chunk = audioQueueRef.current[0];
      while (chunk && chunk.offset >= chunk.left.length) {
        audioQueueRef.current.shift();
        chunk = audioQueueRef.current[0];
      }

      if (!chunk) {
        left[index] = 0;
        right[index] = 0;
        continue;
      }

      left[index] = chunk.left[chunk.offset] ?? 0;
      right[index] = chunk.right[chunk.offset] ?? 0;
      chunk.offset += 1;
    }
    let nonZero = 0;
    let peak = 0;
    for (let index = 0; index < left.length; index += 1) {
      const magnitude = Math.max(Math.abs(left[index]), Math.abs(right[index]));
      if (magnitude > 0) nonZero += 1;
      if (magnitude > peak) peak = magnitude;
    }
    recordAudioOutput({
      addRendered: { frames: left.length, nonZero, peak },
      contextState: audioContextRef.current?.state ?? null,
    });
  }, []);

  const disposeAudioPlayback = useCallback(() => {
    clearAudioQueue();
    audioUnlistenRef.current?.();
    audioUnlistenRef.current = null;

    if (audioProcessorRef.current) {
      audioProcessorRef.current.disconnect();
      audioProcessorRef.current.onaudioprocess = null;
      audioProcessorRef.current = null;
    }
    if (audioGainRef.current) {
      audioGainRef.current.disconnect();
      audioGainRef.current = null;
    }

    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context) {
      void context.close().catch(() => {});
    }
  }, [clearAudioQueue]);

  const ensureAudioPlayback = useCallback(
    async (sampleRate: number) => {
      if (audioContextRef.current) {
        return audioContextRef.current;
      }

      const AudioContextCtor = window.AudioContext
        ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) {
        return null;
      }

      const context = new AudioContextCtor({
        sampleRate,
      });
      const gainNode = context.createGain();
      gainNode.gain.value = audioMuted ? 0 : 1;

      const processor = context.createScriptProcessor(1024, 0, 2);
      processor.onaudioprocess = (event) => {
        fillAudioOutput(
          event.outputBuffer.getChannelData(0),
          event.outputBuffer.getChannelData(1)
        );
      };

      processor.connect(gainNode);
      gainNode.connect(context.destination);

      audioContextRef.current = context;
      recordAudioOutput({ contextSampleRate: context.sampleRate, muted: audioMuted });
      audioGainRef.current = gainNode;
      audioProcessorRef.current = processor;

      if (pausedRef.current) {
        await context.suspend();
      } else {
        await context.resume();
      }

      return context;
    },
    [audioMuted, fillAudioOutput]
  );

  const enqueueAudio = useCallback((payload: AudioPayload) => {
    const frameCount = Math.floor(payload.samples.length / 2);
    if (frameCount === 0) {
      return;
    }

    const left = new Float32Array(frameCount);
    const right = new Float32Array(frameCount);
    let nonZero = 0;
    for (let index = 0; index < frameCount; index += 1) {
      left[index] = (payload.samples[index * 2] ?? 0) / 32768;
      right[index] = (payload.samples[(index * 2) + 1] ?? 0) / 32768;
      if (left[index] !== 0 || right[index] !== 0) nonZero += 1;
    }
    recordAudioOutput({ addReceived: { frames: frameCount, nonZero } });
    recordReceivedAudioSamples(payload.samples, payload.sample_rate);

    audioQueueRef.current.push({ left, right, offset: 0 });
    const maxQueuedFrames = Math.max(
      Math.floor((payload.sample_rate / 60) * AUDIO_QUEUE_TARGET_FRAMES),
      1
    );
    let queuedFrames = audioQueueRef.current.reduce(
      (total, chunk) => total + (chunk.left.length - chunk.offset),
      0
    );
    while (queuedFrames > maxQueuedFrames && audioQueueRef.current.length > 0) {
      const dropped = audioQueueRef.current.shift();
      queuedFrames -= dropped ? dropped.left.length - dropped.offset : 0;
    }
  }, []);

  const stopFrameLoop = useCallback(() => {
    loopTokenRef.current += 1;
    loopStartingRef.current = false;

    if (stopLoopRef.current) {
      stopLoopRef.current();
      stopLoopRef.current = null;
    }

    setEmulatorActive(false);
  }, []);

  const detachViewportRuntime = useCallback(() => {
    stopFrameLoop();
    disposeAudioPlayback();
  }, [disposeAudioPlayback, stopFrameLoop]);

  const showHotReloadNotice = useCallback((message: string) => {
    setAssetHotReloadNotice(message);
    if (hotReloadNoticeTimerRef.current !== null) {
      window.clearTimeout(hotReloadNoticeTimerRef.current);
    }
    hotReloadNoticeTimerRef.current = window.setTimeout(() => {
      setAssetHotReloadNotice(null);
      hotReloadNoticeTimerRef.current = null;
    }, 4000);
  }, []);

  const startEmulatorLoop = useCallback(
    (logStartup: boolean) => {
      if (!emulatorLoaded || loopStartingRef.current || stopLoopRef.current) return;
      // Sessão carregada pausada não inicia o loop livre: o primeiro frame só
      // executa via controle visível (Step/Retomar). Sem este gate, uma carga
      // programática pausada teria frames fantasma antes da primeira ação.
      if (pausedRef.current) return;

      const token = loopTokenRef.current + 1;
      loopTokenRef.current = token;
      loopStartingRef.current = true;

      startFrameLoop(renderFrame, (message) => {
        if (loopTokenRef.current !== token) {
          return;
        }
        stopFrameLoop();
        if (message.includes("Nenhum core Libretro")) {
          setEmulatorLoaded(false);
        }
        logMessage("error", `Falha durante loop do emulador: ${message}`);
      })
        .then((stopFn) => {
          loopStartingRef.current = false;

          if (
            loopTokenRef.current !== token ||
            activeTabRef.current !== "game" ||
            pausedRef.current
          ) {
            stopFn();
            return;
            }

            stopLoopRef.current = stopFn;
            setEmulatorActive(true);
            if (logStartup) {
            logMessage("info", "Loop do emulador iniciado.");
          }
        })
        .catch((error: unknown) => {
          loopStartingRef.current = false;
          if (loopTokenRef.current !== token) return;
          logMessage("error", `Falha ao iniciar emulador: ${describeError(error)}`);
        });
    },
    [emulatorLoaded, logMessage, renderFrame, setEmulatorLoaded, stopFrameLoop]
  );

  const handleSaveState = useCallback(async () => {
    setSaveStateBusy(true);
    try {
      const result = await emulatorSaveState();
      if (!result.ok) {
        logMessage("error", `[Emulador] ${result.message}`);
        return;
      }
      logMessage("success", `[Emulador] ${result.message}`);
    } catch (error: unknown) {
      logMessage("error", `[Emulador] Falha ao salvar state: ${describeError(error)}`);
    } finally {
      setSaveStateBusy(false);
    }
  }, [logMessage]);

  const handleLoadState = useCallback(async () => {
    setLoadStateBusy(true);
    try {
      const result = await emulatorLoadState();
      if (!result.ok) {
        logMessage("error", `[Emulador] ${result.message}`);
        return;
      }
      logMessage("success", `[Emulador] ${result.message}`);
    } catch (error: unknown) {
      logMessage("error", `[Emulador] Falha ao carregar state: ${describeError(error)}`);
    } finally {
      setLoadStateBusy(false);
    }
  }, [logMessage]);

  const handleRewind = useCallback(async () => {
    if (!emulPaused || rewindBusy) {
      return;
    }

    setRewindBusy(true);
    try {
      const result = await emulatorRewindStep();
      if (!result.ok) {
        logMessage("warn", `[Rewind] ${result.message}`);
        return;
      }
      logMessage("success", `[Rewind] ${result.message}`);
    } catch (error: unknown) {
      logMessage("error", `[Rewind] Falha ao restaurar snapshot: ${describeError(error)}`);
    } finally {
      setRewindBusy(false);
    }
  }, [emulPaused, logMessage, rewindBusy]);

  const handlePause = useCallback(() => {
    if (!hasEmulatorSession || emulPaused) {
      return;
    }

    setEmulPaused(true);
    logMessage("info", "Emulador pausado.");
  }, [emulPaused, hasEmulatorSession, logMessage, setEmulPaused]);

  const handleResume = useCallback(() => {
    if (!hasEmulatorSession || !emulPaused) {
      return;
    }

    setEmulPaused(false);
    logMessage("info", "Emulador retomado.");
  }, [emulPaused, hasEmulatorSession, logMessage, setEmulPaused]);

  const handleStartRecording = useCallback(async () => {
    if (!emulatorLoaded || recordBusy || replayRecording) {
      return;
    }

    setRecordBusy(true);
    try {
      const result = await emulatorStartRecording();
      if (!result.ok) {
        logMessage("error", `[Replay] ${result.message}`);
        return;
      }
      setReplayRecording(true);
      logMessage("success", `[Replay] ${result.message}`);
    } catch (error: unknown) {
      logMessage("error", `[Replay] Falha ao iniciar gravacao: ${describeError(error)}`);
    } finally {
      setRecordBusy(false);
    }
  }, [emulatorLoaded, logMessage, recordBusy, replayRecording]);

  const handleStopRecording = useCallback(async () => {
    if (!activeProjectDir || recordBusy || !replayRecording) {
      return;
    }

    setRecordBusy(true);
    try {
      const result = await emulatorStopRecording(activeProjectDir);
      if (!result.ok) {
        logMessage("error", `[Replay] ${result.message}`);
        return;
      }
      setReplayRecording(false);
      setLastReplayPath(result.replay_path || null);
      logMessage(
        "success",
        `[Replay] ${result.frames_recorded} frame(s) salvos em ${result.replay_path}`
      );
    } catch (error: unknown) {
      logMessage("error", `[Replay] Falha ao finalizar gravacao: ${describeError(error)}`);
    } finally {
      setRecordBusy(false);
    }
  }, [activeProjectDir, logMessage, recordBusy, replayRecording]);

  const handleStepFrame = useCallback(async () => {
    if (!hasEmulatorSession || !emulPaused || stepBusy) {
      return;
    }

    setStepBusy(true);
    try {
      await runSingleFrame((payload) => {
        renderFrame(payload);
        // Em passo a passo o contador visível acompanha cada quadro (não só a cada 10).
        setRenderedFrameCount(renderedFrameCounterRef.current);
      });
      logMessage("info", "Frame unico executado.");
    } catch (error: unknown) {
      logMessage("error", `Falha ao executar frame unico: ${describeError(error)}`);
    } finally {
      setStepBusy(false);
    }
  }, [emulPaused, hasEmulatorSession, logMessage, renderFrame, stepBusy]);

  const handlePlayReplay = useCallback(async () => {
    if (!lastReplayPath || playReplayBusy || replayRecording || !emulPaused) {
      return;
    }

    setPlayReplayBusy(true);
    try {
      const result = await emulatorPlayReplay(lastReplayPath);
      if (!result.ok) {
        logMessage("error", `[Replay] ${result.message}`);
        return;
      }
      logMessage(
        result.framebuffer_match === false ? "warn" : "success",
        `[Replay] ${result.message}`
      );
    } catch (error: unknown) {
      logMessage("error", `[Replay] Falha ao reproduzir replay: ${describeError(error)}`);
    } finally {
      setPlayReplayBusy(false);
    }
  }, [emulPaused, lastReplayPath, logMessage, playReplayBusy, replayRecording]);

  useEffect(() => {
    if (activeViewportTab !== "game") {
      stopFrameLoop();
      disposeAudioPlayback();
      return;
    }

    if (!emulatorLoaded) {
      stopFrameLoop();
      disposeAudioPlayback();
      return;
    }

    if (!pausedRef.current) {
      startEmulatorLoop(true);
    } else {
      stopFrameLoop();
    }

    return () => {
      stopFrameLoop();
      disposeAudioPlayback();
    };
  }, [activeViewportTab, disposeAudioPlayback, emulatorLoaded, startEmulatorLoop, stopFrameLoop]);

  useEffect(() => {
    if (activeViewportTab !== "game" || !emulatorLoaded) return;

    if (emulPaused) {
      stopFrameLoop();
    } else {
      startEmulatorLoop(false);
    }
  }, [activeViewportTab, emulatorLoaded, emulPaused, startEmulatorLoop, stopFrameLoop]);

  useEffect(() => {
    return () => {
      detachViewportRuntime();
    };
  }, [detachViewportRuntime]);

  useEffect(() => {
    if (activeViewportTab !== "game" || !hasEmulatorSession) return;
    const transportKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || !gameMayTakeKeyDown(event)) return;
      if (event.key === "F8") {
        event.preventDefault();
        if (emulPaused) handleResume();
        else handlePause();
      } else if (event.key === "F10" && emulPaused && !stepBusy) {
        event.preventDefault();
        void handleStepFrame();
      }
    };
    window.addEventListener("keydown", transportKey);
    return () => window.removeEventListener("keydown", transportKey);
  }, [activeViewportTab, emulPaused, handlePause, handleResume, handleStepFrame, hasEmulatorSession, stepBusy]);

  useEffect(() => {
    if (activeViewportTab !== "game") return;

    // A confirmação só é registrada quando o backend responde `ok: true`.
    // `emulator_send_input` sinaliza falha por valor resolvido, não por
    // rejeição, então tratar apenas o catch deixaria recusa passar como
    // sucesso. A sequência descarta ack atrasado de transição anterior.
    function sendJoypad(updated: JoypadState) {
      // A sessão é capturada aqui, no fechamento do envio: se um stop ou uma
      // recarga de ROM ocorrer antes da resolução, a resposta chega carregando
      // a época antiga e é descartada pelo store.
      const inputState = useEditorStore.getState();
      const sessionId = inputState.joypadSessionId;
      if (!sessionId || inputState.joypadSessionHold) {
        // Envio durante carga/stop: bloqueado e contado — nunca registrado
        // como request nem aceito como ack na janela de transição.
        inputState.recordJoypadBlocked();
        return;
      }
      const seq = (joypadSeqRef.current += 1);
      const snapshot: Record<string, boolean> = { ...updated };
      useEditorStore.getState().recordJoypadRequest(sessionId, seq, snapshot);
      // A época do core vai junto: se uma recarga acontecer no meio do voo,
      // o backend RECUSA (ok: false) em vez de aplicar input ao core novo.
      emulatorSendInput(updated, useEditorStore.getState().coreEpoch ?? undefined).then(
        (result) => {
          if (result?.ok) {
            // ACEITA pelo backend (com época, geração e quadro). Aceitação não é consumo pelo core.
            useEditorStore.getState().recordJoypadAck(sessionId, seq, snapshot, {
              epoch: result.epoch ?? null,
              generation: result.generation ?? null,
              appliedAtFrame: result.applied_at_frame ?? null,
            });
          } else {
            useEditorStore
              .getState()
              .recordJoypadSendError(
                sessionId,
                seq,
                result?.message || "emulator_send_input retornou ok: false",
              );
          }
        },
        (sendError: unknown) => {
          useEditorStore
            .getState()
            .recordJoypadSendError(
              sessionId,
              seq,
              sendError instanceof Error ? sendError.message : String(sendError),
            );
        },
      );
    }

    const gameKeys = new Set<string>();
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !gameMayTakeKeyDown(event)) return;
      if (
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === "KeyR"
      ) {
        event.preventDefault();
        void handleRewind();
        return;
      }

      const updated = keyToJoypad(joypadRef.current, event.code, true, joypadPlatformRef.current);
      if (!updated) return;

      event.preventDefault();
      gameKeys.add(event.code);
      joypadRef.current = updated;
      sendJoypad(updated);
    }

    function onKeyUp(event: KeyboardEvent) {
      if (!gameKeys.delete(event.code)) return;
      const updated = keyToJoypad(joypadRef.current, event.code, false, joypadPlatformRef.current);
      if (!updated) return;

      joypadRef.current = updated;
      sendJoypad(updated);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [activeViewportTab, handleRewind]);

  useEffect(() => {
    if (activeViewportTab !== "game") {
      return;
    }

    function updateGameScale() {
      const stage = gameViewportStageRef.current;
      if (!stage) {
        setGameViewportScale(1);
        return;
      }

      const rect = stage.getBoundingClientRect();
      const nextScale = getGameViewportScale(
        rect.width - GAME_VIEWPORT_PADDING,
        rect.height - GAME_VIEWPORT_PADDING,
        gameFrameSize.width,
        gameDisplayHeight
      );

      setGameViewportScale((current) => (current === nextScale ? current : nextScale));
    }

    updateGameScale();

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(() => {
        updateGameScale();
      });

      const stage = gameViewportStageRef.current;
      if (stage) {
        observer.observe(stage);
      }

      return () => observer.disconnect();
    }

    window.addEventListener("resize", updateGameScale);
    return () => window.removeEventListener("resize", updateGameScale);
  }, [activeViewportTab, gameFrameSize.width, gameDisplayHeight]);

  useEffect(() => {
    if (activeViewportTab !== "game") {
      disposeAudioPlayback();
      return;
    }

    let cancelled = false;

    void listenToAudioStream(async (payload) => {
      if (cancelled || activeTabRef.current !== "game" || pausedRef.current) {
        return;
      }

      try {
        const context = await ensureAudioPlayback(payload.sample_rate);
        if (!context || cancelled || pausedRef.current) {
          return;
        }
        enqueueAudio(payload);
        if (context.state === "suspended") {
          await context.resume();
        }
      } catch (error: unknown) {
        logMessage("error", `Falha ao reproduzir audio do emulador: ${describeError(error)}`);
      }
    }).then((unlisten) => {
      if (cancelled) {
        unlisten();
        return;
      }
      audioUnlistenRef.current = unlisten;
    }).catch((error: unknown) => {
      logMessage("error", `Falha ao assinar audio do emulador: ${describeError(error)}`);
    });

    return () => {
      cancelled = true;
      disposeAudioPlayback();
    };
  }, [activeViewportTab, disposeAudioPlayback, enqueueAudio, ensureAudioPlayback, logMessage]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void listenToProjectAssetChanges((payload) => {
      if (
        cancelled ||
        payload.project_dir !== activeProjectDir ||
        activeTabRef.current !== "game"
      ) {
        return;
      }

      const preview = payload.changed_paths.slice(0, 2).join(", ");
      const suffix = payload.changed_paths.length > 2 ? "..." : "";
      showHotReloadNotice(
        `${payload.changed_paths.length} asset(s) alterado(s): ${preview}${suffix}`
      );
    }).then((stop) => {
      if (cancelled) {
        stop();
        return;
      }
      unlisten = stop;
    }).catch((error: unknown) => {
      logMessage("warn", `[Hot Reload] Falha ao assinar eventos de assets: ${describeError(error)}`);
    });

    return () => {
      cancelled = true;
      unlisten?.();
      if (hotReloadNoticeTimerRef.current !== null) {
        window.clearTimeout(hotReloadNoticeTimerRef.current);
        hotReloadNoticeTimerRef.current = null;
      }
    };
  }, [activeProjectDir, logMessage, showHotReloadNotice]);

  useEffect(() => {
    if (activeViewportTab !== "scene") return;

    function showHint(key: string, label: string) {
      if (shortcutHintTimerRef.current !== null) clearTimeout(shortcutHintTimerRef.current);
      setShortcutHint({ key, label });
      shortcutHintTimerRef.current = window.setTimeout(() => {
        setShortcutHint(null);
        shortcutHintTimerRef.current = null;
      }, 1500);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isEditableTarget(event.target)) return;
      if (event.code === "Space") {
        if (event.target instanceof Element && event.target.closest('button, summary, [role="button"], [role="tab"]')) return;
        event.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const key = event.key.toLowerCase();
        const mapHint = mapShortcut(key);
        if (mapHint) {
          event.preventDefault();
          showHint(key.toUpperCase(), mapHint);
          return;
        }
        if (key === "g") {
          event.preventDefault();
          setGridSnap((current) => !current);
          showHint("G", gridSnap ? "Snap Livre" : "Snap 8px");
          return;
        }
        if (key === "p") {
          event.preventDefault();
          const owner = useEditorStore.getState().activeScene?.entities.find((entity) => entity.entity_id === useEditorStore.getState().selectedEntityId);
          setPathTool(owner?.components.path ? "edit" : "line");
          setEditorMode("path");
          showHint("P", "Trajeto no Canvas");
          return;
        }
        if (key === "v") {
          event.preventDefault();
          setEditorMode("select");
          showHint("V", "Selecionar");
          return;
        }
        if (key === "b") {
          event.preventDefault();
          setEditorMode("paint");
          showHint("B", "Pintar");
          return;
        }
        if (key === "e") {
          event.preventDefault();
          setEditorMode("erase");
          showHint("E", "Apagar");
          return;
        }
        if (key === "c") {
          event.preventDefault();
          setEditorMode("collision");
          showHint("C", "Colis\u00e3o");
          return;
        }
        if (key === "escape") {
          // Only consume Esc when there is a tool/brush to cancel; otherwise let it
          // cascade to the derived isolation exit (R3-02).
          const tool = useEditorStore.getState();
          if (tool.editorMode === "select" && !tool.activeBrush) return;
          event.preventDefault();
          setActiveBrush(null);
          setEditorMode("select");
          return;
        }
      }

      if ((event.ctrlKey || event.metaKey) && !event.repeat) {
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          setViewportZoom(Math.min(ZOOM_MAX, viewportZoom + ZOOM_STEP));
        } else if (event.key === "-") {
          event.preventDefault();
          setViewportZoom(Math.max(ZOOM_MIN, viewportZoom - ZOOM_STEP));
        } else if (event.key === "0") {
          event.preventDefault();
          resetViewportZoom();
        }
      }
    }

    function onKeyUp(event: KeyboardEvent) {
      if (event.code === "Space") {
        // WebKit activates a focused button on keyup. Pan already consumes its own keydown.
        setSpacePressed(false);
        if (panDragRef.current) {
          panDragRef.current = null;
          setIsPanning(false);
        }
      }
    }

    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      const { viewportZoom: current } = useEditorStore.getState();
      useEditorStore.getState().setViewportZoom(current + delta);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("wheel", onWheel);
    };
  }, [activeViewportTab, gridSnap, resetViewportZoom, setViewportZoom, viewportZoom]);

  useEffect(() => {
    return useEditorStore.subscribe((state) => {
      if (
        state.hwStatus &&
        (
          state.hwStatus.sprite_count > 0 ||
          state.hwStatus.dma_used > 0 ||
          state.hwStatus.palette_banks_used > 0 ||
          state.hwStatus.bg_layers > 0 ||
          state.hwStatus.errors.length > 0 ||
          state.hwStatus.warnings.length > 0 ||
          lastOverlayHwStatusRef.current?.sessionId !== state.projectSessionId
        )
      ) {
        lastOverlayHwStatusRef.current = { sessionId: state.projectSessionId, status: state.hwStatus };
      }
    });
  }, []);

  useEffect(() => {
    if (activeViewportTab !== "scene" || !panDragRef.current) return;

    function onPanMove(event: MouseEvent) {
      const pan = panDragRef.current;
      if (!pan) return;
      setViewportPan({
        x: pan.startPanX + (event.clientX - pan.startX),
        y: pan.startPanY + (event.clientY - pan.startY),
      });
    }

    function onPanUp() {
      panDragRef.current = null;
      setIsPanning(false);
    }

    window.addEventListener("mousemove", onPanMove);
    window.addEventListener("mouseup", onPanUp);
    return () => {
      window.removeEventListener("mousemove", onPanMove);
      window.removeEventListener("mouseup", onPanUp);
    };
  }, [activeViewportTab]);

  useEffect(() => {
    if (activeViewportTab !== "scene" || !guideDrag) {
      return;
    }

    const activeGuideDrag = guideDrag;

    function onGuideMove(event: MouseEvent) {
      const coords = getSceneCoordsFromClient(event.clientX, event.clientY);
      if (!coords) {
        return;
      }

      const { min, max } = guideBounds[activeGuideDrag.orientation];
      const axisValue = activeGuideDrag.orientation === "vertical" ? coords.x : coords.y;
      const snapStep = getGuideSnapStep();
      const snapped = guideSnap ? snapToGrid(axisValue, snapStep) : axisValue;
      setGuideDrag((current) =>
        current
          ? {
              ...current,
              position: clamp(Math.round(snapped), min, max),
            }
          : current
      );
    }

    function onGuideUp() {
      saveSceneGuide(activeGuideDrag.id, activeGuideDrag.orientation, activeGuideDrag.position);
      cancelGuideDrag();
    }

    function cancelGuideDrag() {
      setGuideDrag(null);
    }

    function onGuideKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelGuideDrag();
      }
    }

    window.addEventListener("mousemove", onGuideMove);
    window.addEventListener("mouseup", onGuideUp);
    window.addEventListener("blur", cancelGuideDrag);
    window.addEventListener("keydown", onGuideKeyDown, true);
    return () => {
      window.removeEventListener("mousemove", onGuideMove);
      window.removeEventListener("mouseup", onGuideUp);
      window.removeEventListener("blur", cancelGuideDrag);
      window.removeEventListener("keydown", onGuideKeyDown, true);
    };
  }, [
    activeViewportTab,
    getGuideSnapStep,
    getSceneCoordsFromClient,
    guideBounds,
    guideDrag,
    guideSnap,
    saveSceneGuide,
  ]);

  useEffect(() => {
    if (activeViewportTab !== "scene") return;

    const canvas = sceneCanvasRef.current;
    if (!canvas) return;
    artworkPasses.current = [];

    canvas.width = sceneWidth;
    canvas.height = sceneHeight * sceneFieldScale;

    const context = canvas.getContext("2d");
    if (!context) return;

    context.imageSmoothingEnabled = false;
    context.scale(1, sceneFieldScale);
    context.clearRect(0, 0, sceneWidth, sceneHeight);
    if (backdropVisible) {
      context.fillStyle = "#060816";
      context.fillRect(0, 0, sceneWidth, sceneHeight);
    }

    if (!activeScene) {
      return;
    }

    context.save();
    context.translate(-sceneWorldMinX, -sceneWorldMinY);

    const compositionHiddenByLayer = new Set<string>();
    const smsPositions = movingRoundBand ? fighterPositions(activeScene) : null;
    const apronShift = smsPositions && activeScene.sms_round_profile
      ? smsApronScroll(activeScene.sms_round_profile, smsPositions)
      : 0;
    const compositionLayerDepthByEntityId = new Map<string, number>();
    const compositionLayerIdByEntityId = new Map<string, string>();
    for (const sceneLayer of activeScene.layers ?? []) {
      for (const entityId of sceneLayer.entity_ids) {
        compositionLayerDepthByEntityId.set(entityId, sceneLayer.depth ?? 0);
        compositionLayerIdByEntityId.set(entityId, sceneLayer.id);
      }
      if (!sceneLayer.visible) {
        for (const entityId of sceneLayer.entity_ids) {
          compositionHiddenByLayer.add(entityId);
        }
      }
    }

    const artworkRank = new Map(sceneArtworkEntities(activeScene, frameTarget).map((e,i)=>[e.entity_id,i]));
    const compositionEntities = activeScene.entities
      .map((entity, index) => ({
        entity,
        index,
        depth: compositionLayerDepthByEntityId.get(entity.entity_id) ?? 0,
      }))
      .filter(({ entity }) => !compositionHiddenByLayer.has(entity.entity_id) && !paletteFilteredOut(entity.entity_id))
      .sort((left, right) => {
        if (frameTarget !== "megadrive" && left.depth !== right.depth) {
          return left.depth - right.depth;
        }
        return (artworkRank.get(left.entity.entity_id) ?? left.index) - (artworkRank.get(right.entity.entity_id) ?? right.index);
      });

    const passes = artworkPasses.current;
    const planes = new Map(resolvedTilemapPlanes(activeScene.entities).map(({ entityId, plane }) => [entityId, plane]));
    if (!hiddenSceneGroups[frameTarget === "sms" ? "sms" : "artwork"]) {
      [...activeScene.background_layers]
        .sort((left, right) => left.depth - right.depth)
        .forEach((layer) => {
          const backgroundAsset = getViewportAsset(layer.tilemap ?? layer.tileset);
          if (backgroundAsset?.status !== "loaded" || !backgroundAsset.source) {
            return;
          }

          passes.push({
            id: `background-${layer.layer_id}`, name: layer.layer_id, kind: "background",
            path: layer.tilemap ?? layer.tileset,
            bounds: { x: sceneWorldMinX, y: sceneWorldMinY, width: sceneWidth, height: sceneHeight },
            draw: (surface) => {
              surface.save();
              surface.globalAlpha = 0.92;
              drawRepeatedAsset(surface, backgroundAsset, 0, 0, sceneWidth, sceneHeight, layer.scroll_speed?.x, layer.scroll_speed?.y);
              surface.restore();
            },
          });
        });
    }

    for (const { entity } of compositionEntities) {
      const { entity_id: id, components } = entity;
      const rawMap = showTilemaps && tilemapVisible(id) ? components.tilemap : null;
      const previewMap = rawMap && id === workbenchId ? tilePixelPreview : null;
      const tilemap = previewMap && rawMap ? { ...rawMap, cells: undefined } : rawMap;
      const sprite = showSprites ? components.sprite : null;
      if (!tilemap && !sprite) continue;
      let bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      if (sprite && frameTarget === "megadrive" && components.pose_attachment) {
        const link = components.pose_attachment;
        const parent = compositionEntities.find((item) => item.entity.entity_id === link.actor)?.entity;
        const clips = parent?.components.sprite?.animations ?? {};
        const selected = studio.focus.entityId === parent?.entity_id;
        const clip = clips[(selected ? studio.focus.animation : null) ?? Object.keys(clips).sort()[0]];
        if (!parent || !clip) continue;
        const ids = occurrenceIds(clip);
        const occurrence = selected && ids.includes(studio.focus.occurrenceId ?? "") ? studio.focus.occurrenceId! : ids[0];
        const point = occurrenceSocket(clip, occurrence, link.socket);
        if (!point) continue;
        const alignment = clip.pose_alignment?.[occurrence]?.offset;
        bounds = { ...bounds,
          x: parent.transform.x + point.x + (alignment?.x ?? 0) + link.offset.x - (sprite.pivot?.x ?? 0),
          y: parent.transform.y + point.y + (alignment?.y ?? 0) + link.offset.y - (sprite.pivot?.y ?? 0),
        };
      }
      const name = getEntityDisplayName(entity);
      const layerId = compositionLayerIdByEntityId.get(id);
      const tilemapAsset = previewMap ?? (tilemap ? getViewportAsset(tilemap.tileset) : null);
      if (tilemap && tilemapAsset?.status === "loaded" && tilemapAsset.source) {
        const plane = frameTarget === "megadrive" ? planes.get(id) : undefined;
        const bands = plane ? tilePriorityBands(tilemap) : null;
        const addTilemapPass = (high: boolean, band?: TilePriorityRegion[]) => {
          if (band?.length === 0) return;
          passes.push({ id: `tilemap-${id}`, entityId: id, name, layerId, kind: "tilemap", path: tilemap.tileset, plane, bounds,
            priorityRank: plane ? megadriveArtworkRank("tilemap", high, plane) : undefined,
            draw: (surface) => {
              drawTilemapArtworkBand(surface, tilemapAsset, tilemap, bounds.x, bounds.y, band);
              if (!apronShift || id !== "arena") return;
              // Classic port preview: the IRQ selects the distant scroll at
              // line 31 and restores the fixed plane at the next 80–112 IRQ.
              surface.save();
              surface.beginPath();
              surface.rect(bounds.x, bounds.y + 32, bounds.width, 64);
              surface.clip();
              for (const wrap of [-bounds.width, 0, bounds.width])
                drawTilemapArtworkBand(surface, tilemapAsset, tilemap, bounds.x + apronShift + wrap, bounds.y);
              surface.restore();
            } });
        };
        if (bands) {
          addTilemapPass(false, bands.low);
          addTilemapPass(true, bands.high);
        } else addTilemapPass(Boolean(tilemap.priority));
      }

      const spriteAsset = sprite ? getViewportAsset(sprite.asset) : null;
      const source = spriteAsset?.source;
      if (!sprite || !source || spriteAsset?.status !== "loaded") continue;
      const { frame_width: frameWidth, frame_height: frameHeight } = sprite;
      const sheetWidth = spriteAsset.width ?? frameWidth;
      const sheetHeight = spriteAsset.height ?? frameHeight;
      const definition = showNativePoses && id === studio.focus.entityId && studio.focus.animation
        ? sprite.animations?.[studio.focus.animation] : null;
      const occurrence = studio.focus.occurrenceId;
      const index = definition ? Math.max(0, occurrenceIds(definition).indexOf(occurrence ?? "")) : 0;
      const columns = Math.max(1, Math.ceil(sheetWidth / frameWidth));
      const imageIndex = definition?.frames[index] ?? 0;
      const sourceX = imageIndex % columns * frameWidth;
      const sourceY = Math.floor(imageIndex / columns) * frameHeight;
      if (sourceX >= sheetWidth || sourceY >= sheetHeight) continue;
      const sourceWidth = Math.min(frameWidth, sheetWidth - sourceX);
      const sourceHeight = Math.min(frameHeight, sheetHeight - sourceY);
      const offset = occurrence ? definition?.pose_alignment?.[occurrence]?.offset : null;
      const poseBounds = { ...bounds, x: bounds.x + (offset?.x ?? 0), y: bounds.y + (offset?.y ?? 0) };
      passes.push({ id: `sprite-${id}`, entityId: id, name, layerId, kind: "sprite", path: sprite.asset, bounds: poseBounds,
        priorityRank: megadriveArtworkRank("sprite", sprite.priority !== "background"),
        draw: (surface) => surface.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight,
          poseBounds.x, poseBounds.y, poseBounds.width, poseBounds.height) });
    }

    if (frameTarget === "megadrive") passes.sort((left, right) => (left.priorityRank ?? -1) - (right.priorityRank ?? -1));
    for (const pass of passes) pass.draw(context);
    context.restore();
    return;

    /*
    const colors = [
      "#cba6f7",
      "#89b4fa",
      "#a6e3a1",
      "#fab387",
      "#f38ba8",
      "#94e2d5",
      "#f9e2af",
      "#b4befe",
    ];

    activeScene.background_layers.forEach((layer, index) => {
      context.fillStyle = `rgba(137,180,250,${0.05 + index * 0.03})`;
      context.fillRect(0, 0, MD_WIDTH, MD_HEIGHT);
      context.fillStyle = "#45475a";
      context.font = "9px monospace";
      context.textAlign = "left";
      context.fillText(`BG: ${layer.layer_id}`, 4, 10 + index * 12);
    });

    // Build set of entity_ids hidden by a layer with visible=false
    const hiddenByLayer = new Set<string>();
    for (const sceneLayer of activeScene.layers ?? []) {
      if (!sceneLayer.visible) {
        for (const eid of sceneLayer.entity_ids) {
          hiddenByLayer.add(eid);
        }
      }
    }

    activeScene.entities.forEach((entity: Entity, index: number) => {
      if (hiddenByLayer.has(entity.entity_id)) return;

      const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      const x = bounds.x;
      const y = bounds.y;
      const width = bounds.width;
      const height = bounds.height;
      const isSelected = entity.entity_id === selectedEntityId;
      const color = colors[index % colors.length];

      if (entity.components?.tilemap) {
        const tilemap = entity.components.tilemap;
        const mapWidth = tilemap.map_width * 8;
        const mapHeight = tilemap.map_height * 8;
        const tilemapAsset = getViewportAsset(tilemap.tileset);
        const tilemapImageLoaded = tilemapAsset?.status === "loaded" && tilemapAsset.source;
        const showTilemapGizmos =
          isSelected || editorMode === "collision" || editorMode === "paint" || editorMode === "erase";

        if (tilemapImageLoaded && tilemapAsset.source) {
          const cells = tilemap.cells;
          const expectedCells = tilemap.map_width * tilemap.map_height;
          const hasCells =
            Array.isArray(cells) &&
            cells.length === expectedCells &&
            cells.some((v) => v > 0);
          context.save();
          context.globalAlpha = 0.82;
          if (hasCells) {
            // Same as the ROM: base map first, then the edited cells on top
            // (value 0 = base shows through; explicit empty = blank cell).
            context.drawImage(tilemapAsset.source, x, y, mapWidth, mapHeight);
            drawTilemapCells(
              context,
              tilemapAsset,
              x,
              y,
              tilemap.map_width,
              tilemap.map_height,
              cells as number[],
              8,
              tilemap.scroll_x ?? 0,
              tilemap.scroll_y ?? 0
            );
          } else {
            // Fallback legado: projetos importados sem cells[] mantêm draw esticado.
            context.drawImage(tilemapAsset.source, x, y, mapWidth, mapHeight);
          }
          context.restore();
        } else {
          context.fillStyle = "rgba(148,226,213,0.08)";
          context.fillRect(x, y, mapWidth, mapHeight);
          context.strokeStyle = "rgba(148,226,213,0.30)";
          context.lineWidth = 0.5;
          for (let tx = 0; tx <= mapWidth; tx += 8) {
            context.beginPath();
            context.moveTo(x + tx, y);
            context.lineTo(x + tx, y + mapHeight);
            context.stroke();
          }
          for (let ty = 0; ty <= mapHeight; ty += 8) {
            context.beginPath();
            context.moveTo(x, y + ty);
            context.lineTo(x + mapWidth, y + ty);
            context.stroke();
          }
        }

        if (showTilemapGizmos || !tilemapImageLoaded) {
          context.strokeStyle = isSelected ? "#94e2d5" : "rgba(148,226,213,0.5)";
          context.lineWidth = isSelected ? 2 : 1;
          context.strokeRect(x, y, mapWidth, mapHeight);
          context.fillStyle = "#94e2d5";
          context.font = "9px monospace";
          context.textAlign = "left";
          context.fillText(`TM ${entityDisplayLabel(entity)}`.slice(0, 16), x + 2, y + 10);
        }
        if (isSelected) {
          context.fillStyle = "rgba(148,226,213,0.15)";
          context.fillRect(x, y, mapWidth, mapHeight);
        }
        return;
      }

      if (entity.components?.camera) {
        const camera = entity.components.camera;
        const viewportWidth = projectVideoMode.width;
        const viewportHeight = projectVideoMode.height;
        const offsetX = camera.offset_x ?? 0;
        const offsetY = camera.offset_y ?? 0;

        context.save();
        context.setLineDash([4, 3]);
        context.strokeStyle = isSelected ? "#f9e2af" : "rgba(249,226,175,0.55)";
        context.lineWidth = isSelected ? 2 : 1;
        context.strokeRect(x + offsetX, y + offsetY, viewportWidth, viewportHeight);
        context.setLineDash([]);
        context.restore();

        context.fillStyle = isSelected ? "#f9e2af" : "rgba(249,226,175,0.7)";
        context.font = "9px monospace";
        context.textAlign = "left";
        context.fillText(`CAM ${entityDisplayLabel(entity)}`.slice(0, 16), x + offsetX + 2, y + offsetY + 10);

        context.strokeStyle = isSelected ? "#f9e2af" : "rgba(249,226,175,0.4)";
        context.lineWidth = 1;
        const centerX = x + offsetX + viewportWidth / 2;
        const centerY = y + offsetY + viewportHeight / 2;
        context.beginPath();
        context.moveTo(centerX - 6, centerY);
        context.lineTo(centerX + 6, centerY);
        context.stroke();
        context.beginPath();
        context.moveTo(centerX, centerY - 6);
        context.lineTo(centerX, centerY + 6);
        context.stroke();
        return;
      }

      const spriteAsset = getViewportAsset(entity.components?.sprite?.asset);
      const sprite = entity.components?.sprite;
      const spriteImageLoaded = spriteAsset?.status === "loaded" && spriteAsset.source && sprite;
      const showSpriteGizmos =
        isSelected || editorMode === "collision" || editorMode === "paint" || editorMode === "erase";

      if (spriteImageLoaded && spriteAsset.source) {
        const sourceWidth = Math.min(sprite.frame_width, spriteAsset.width ?? sprite.frame_width);
        const sourceHeight = Math.min(sprite.frame_height, spriteAsset.height ?? sprite.frame_height);
        context.drawImage(spriteAsset.source, 0, 0, sourceWidth, sourceHeight, x, y, width, height);
      } else {
        context.fillStyle = `${color}33`;
        context.fillRect(x, y, width, height);
      }

      if (showSpriteGizmos || !spriteImageLoaded) {
        context.strokeStyle = isSelected ? "#ffffff" : color;
        context.lineWidth = isSelected ? 2 : 1;
        context.strokeRect(x, y, width, height);
        context.fillStyle = isSelected ? "#ffffff" : color;
        context.font = "9px monospace";
        context.textAlign = "left";
        context.fillText(entityDisplayLabel(entity).slice(0, 14), x + 2, y + 10);
        context.fillStyle = color;
        context.beginPath();
        context.arc(x + width / 2, y + height / 2, 2, 0, Math.PI * 2);
        context.fill();
      }

      if (isSelected) {
        context.save();
        context.strokeStyle = "#f9e2af";
        context.lineWidth = 1;
        context.setLineDash([3, 2]);
        context.strokeRect(x - 2, y - 2, width + 4, height + 4);
        context.setLineDash([]);
        if (bounds.resizable) {
          drawResizeHandle(context, x, y, "#f9e2af");
          drawResizeHandle(context, x + width, y, "#f9e2af");
          drawResizeHandle(context, x, y + height, "#f9e2af");
          drawResizeHandle(context, x + width, y + height, "#f9e2af");
        }
        context.restore();
      }
    });

    // ── Collision map overlay ─────────────────────────────────────────────
    const cmap = activeScene.collision_map ?? null;
    if (cmap) {
      const tw = cmap.tile_width;
      const th = cmap.tile_height;
      context.save();
      context.fillStyle = "rgba(243,139,168,0.35)";
      for (let ti = 0; ti < cmap.data.length; ti += 1) {
        if (cmap.data[ti] === 1) {
          const tx = (ti % cmap.width) * tw;
          const ty = Math.floor(ti / cmap.width) * th;
          context.fillRect(tx, ty, tw, th);
        }
      }
      context.restore();
    }
    // Collision mode tile cursor highlight (visible even before first paint)
    if (editorMode === "collision" && sceneMousePos) {
      const tw = cmap?.tile_width ?? GRID_SNAP_SIZE;
      const th = cmap?.tile_height ?? GRID_SNAP_SIZE;
      const mapW = cmap?.width ?? (projectVideoMode.width / 8);
      const mapH = cmap?.height ?? 28;
      const tileX = Math.floor(sceneMousePos.x / tw);
      const tileY = Math.floor(sceneMousePos.y / th);
      if (tileX >= 0 && tileX < mapW && tileY >= 0 && tileY < mapH) {
        context.save();
        context.fillStyle = "rgba(243,139,168,0.55)";
        context.fillRect(tileX * tw, tileY * th, tw, th);
        context.strokeStyle = "#f38ba8";
        context.lineWidth = 1;
        context.strokeRect(tileX * tw, tileY * th, tw, th);
        context.restore();
      }
    }

    // Brush ghost preview
    if (editorMode === "paint" && activeBrush && sceneMousePos) {
      const ghostSize = constrainSpriteFrameSize(
        activeTarget,
        activeBrush.assetPath ?? activeBrush.id,
        ONBOARDING_SPRITE_SIZE,
        ONBOARDING_SPRITE_SIZE
      );
      const gx = gridSnap ? snapToGrid(sceneMousePos.x, GRID_SNAP_SIZE) : Math.round(sceneMousePos.x);
      const gy = gridSnap ? snapToGrid(sceneMousePos.y, GRID_SNAP_SIZE) : Math.round(sceneMousePos.y);
      context.save();
      context.globalAlpha = 0.25;
      context.fillStyle = "#89b4fa";
      context.fillRect(gx, gy, ghostSize.frameWidth, ghostSize.frameHeight);
      context.globalAlpha = 0.6;
      context.strokeStyle = "#89b4fa";
      context.lineWidth = 1;
      context.setLineDash([3, 2]);
      context.strokeRect(gx, gy, ghostSize.frameWidth, ghostSize.frameHeight);
      context.setLineDash([]);
      context.restore();
    }
    */
  }, [
    activeScene,
    activeTarget,
    frameTarget,
    megadriveVideoWidth,
    megadriveVideoHeight,
    projectVideoMode.width,
    activeViewportTab,
    assetCacheVersion,
    tilePixelPreview,
    sceneFieldScale,
    workbenchId,
    movingRoundBand,
    getViewportAsset,
    sceneHeight,
    sceneWidth,
    sceneWorldMinX,
    sceneWorldMinY,
    backdropVisible,
    hiddenSceneGroups,
    tilemapVisible,
    showSprites,
    showTilemaps,
    showNativePoses,
    studio.focus,
    paletteFilteredOut,
  ]);

  useEffect(() => {
    if (activeViewportTab !== "scene") return;

    const canvas = sceneOverlayCanvasRef.current;
    if (!canvas) return;

    canvas.width = Math.max(sceneScaleWidth, 1);
    canvas.height = Math.max(sceneScaleHeight, 1);

    const context = canvas.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;

    const drawVerticalLine = (position: number, color: string, width = 1) => {
      const x = worldToSceneCanvasX(position) + 0.5;
      context.strokeStyle = color;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, sceneScaleHeight);
      context.stroke();
    };

    const drawHorizontalLine = (position: number, color: string, width = 1) => {
      const y = worldToSceneCanvasY(position) + 0.5;
      context.strokeStyle = color;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(sceneScaleWidth, y);
      context.stroke();
    };

    if (!activeScene) {
      context.fillStyle = "#45475a";
      context.font = "11px monospace";
      context.textAlign = "center";
      context.fillText(
        `${sceneWidth} x ${sceneHeight} - ${frameTarget === "sms" ? "Master System" : activeTarget === "snes" ? "SNES" : "Mega Drive"} Safe Area`,
        sceneScaleWidth / 2,
        sceneScaleHeight / 2
      );
      context.fillText("Abra um projeto para ver a cena", sceneScaleWidth / 2, sceneScaleHeight / 2 + 16);
      return;
    }

    if (gameViewLight) {
      return;
    }

    const hiddenByLayer = new Set<string>();
    const layerDepthByEntityId = new Map<string, number>();
    for (const sceneLayer of activeScene.layers ?? []) {
      for (const entityId of sceneLayer.entity_ids) {
        layerDepthByEntityId.set(entityId, sceneLayer.depth ?? 0);
      }
      if (!sceneLayer.visible) {
        for (const entityId of sceneLayer.entity_ids) {
          hiddenByLayer.add(entityId);
        }
      }
    }

    const orderedEntities = activeScene.entities
      .map((entity, index) => ({
        entity,
        index,
        depth: layerDepthByEntityId.get(entity.entity_id) ?? 0,
      }))
      .filter(({ entity }) => !hiddenByLayer.has(entity.entity_id) && !paletteFilteredOut(entity.entity_id))
      .sort((left, right) => {
        if (left.depth !== right.depth) {
          return left.depth - right.depth;
        }
        return left.index - right.index;
      });

    if (showGrid) {
      const showMinorGrid = showSubGrid && SUB_GRID_SIZE * viewportZoom >= 6;
      const minorAlpha = clamp(0.03 + (viewportZoom - 0.25) * 0.03, 0.03, 0.1);
      const majorAlpha = clamp(0.09 + viewportZoom * 0.04, 0.09, 0.24);
      const worldGridStartX = Math.floor(sceneWorldMinX / SUB_GRID_SIZE) * SUB_GRID_SIZE;
      const worldGridStartY = Math.floor(sceneWorldMinY / SUB_GRID_SIZE) * SUB_GRID_SIZE;
      const worldMajorGridStartX = Math.floor(sceneWorldMinX / GRID_SNAP_SIZE) * GRID_SNAP_SIZE;
      const worldMajorGridStartY = Math.floor(sceneWorldMinY / GRID_SNAP_SIZE) * GRID_SNAP_SIZE;

      if (showMinorGrid) {
        for (let x = worldGridStartX; x <= sceneWorldMaxX; x += SUB_GRID_SIZE) {
          if (x % GRID_SNAP_SIZE === 0) continue;
          drawVerticalLine(x, `rgba(137,180,250,${minorAlpha.toFixed(3)})`);
        }
        for (let y = worldGridStartY; y <= sceneWorldMaxY; y += SUB_GRID_SIZE) {
          if (y % GRID_SNAP_SIZE === 0) continue;
          drawHorizontalLine(y, `rgba(137,180,250,${minorAlpha.toFixed(3)})`);
        }
      }

      for (let x = worldMajorGridStartX; x <= sceneWorldMaxX; x += GRID_SNAP_SIZE) {
        drawVerticalLine(x, `rgba(180,190,254,${majorAlpha.toFixed(3)})`);
      }
      for (let y = worldMajorGridStartY; y <= sceneWorldMaxY; y += GRID_SNAP_SIZE) {
        drawHorizontalLine(y, `rgba(180,190,254,${majorAlpha.toFixed(3)})`);
      }
    }

    if (editorMode === "collision" && showMaterialBrush && activeScene.collision_map) {
      const map = activeScene.collision_map;
      context.save();
      for (const [index, material] of (map.materials ?? []).entries()) {
        context.fillStyle = "hsla(" + (176 + 47 * index) + ", 85%, 62%, 0.52)";
        for (const cell of material.cells) {
          context.fillRect(worldToSceneCanvasX((cell % map.width) * map.tile_width),
            worldToSceneCanvasY(Math.floor(cell / map.width) * map.tile_height),
            scaleSceneDimension(map.tile_width), scaleSceneDimension(map.tile_height));
        }
      }
      context.restore();
    }
    if (showCollisionOverlay && activeScene.collision_map) {
      const collisionMap = activeScene.collision_map;
      const tileWidth = collisionMap.tile_width;
      const tileHeight = collisionMap.tile_height;
      context.save();
      context.fillStyle = "rgba(243,139,168,0.28)";
      for (let tileIndex = 0; tileIndex < collisionMap.data.length; tileIndex += 1) {
        if (collisionMap.data[tileIndex] !== 1) continue;
        const tileX = worldToSceneCanvasX((tileIndex % collisionMap.width) * tileWidth);
        const tileY = worldToSceneCanvasY(Math.floor(tileIndex / collisionMap.width) * tileHeight);
        context.fillRect(
          tileX,
          tileY,
          scaleSceneDimension(tileWidth),
          scaleSceneDimension(tileHeight)
        );
      }
      context.restore();

      for (let x = 0; x <= collisionMap.width * tileWidth; x += tileWidth) {
        drawVerticalLine(x, "rgba(243,139,168,0.24)");
      }
      for (let y = 0; y <= collisionMap.height * tileHeight; y += tileHeight) {
        drawHorizontalLine(y, "rgba(243,139,168,0.24)");
      }
    }

    const tags: {
      entityId: string;
      x: number;
      y: number;
      text: string;
      color: string;
      priority: number;
      pill: "donor" | "staging" | "inferred" | string | null;
    }[] = [];
    orderedEntities.forEach(({ entity, index }) => {
      const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      const x = worldToSceneCanvasX(bounds.x);
      const y = worldToSceneCanvasY(bounds.y);
      const width = scaleSceneDimension(bounds.width);
      const height = scaleSceneDimension(bounds.height);
      const isSelected = entity.entity_id === selectedEntityId;
      const focusTreatment = resolveEntityFocusTreatment(entity.entity_id, {
        soloEntityId,
        densePreviewEntityId: denseStackPreviewEntityId,
        denseSpotlight: denseStackSpotlight,
      });
      const isDensePreview = focusTreatment === "preview" && !isSelected;
      const isSoloFocus = focusTreatment === "solo";
      const showLabel = showEntityLabels || (labelFocusedEntity && (isSelected || isDensePreview || isSoloFocus));
      const color = entity.components?.tilemap
        ? "#94e2d5"
        : entity.components?.camera
          ? "#f9e2af"
          : ["#cba6f7", "#89b4fa", "#a6e3a1", "#fab387", "#f38ba8", "#94e2d5"][index % 6];

      if (entity.components?.camera) {
        if (!showCameraOverlay) return;
        context.save();
        context.setLineDash([6, 4]);
        context.strokeStyle = isSelected
          ? "#f9e2af"
          : isSoloFocus
            ? "#f9e2af"
          : isDensePreview
            ? "#fde68a"
            : "rgba(249,226,175,0.58)";
        context.lineWidth = isSelected || isDensePreview || isSoloFocus ? 2 : 1;
        context.strokeRect(x + 0.5, y + 0.5, width, height);
        context.setLineDash([]);
        context.fillStyle = isSelected || isDensePreview ? "#f9e2af" : "rgba(249,226,175,0.8)";
        context.font = "10px monospace";
        if (showLabel) {
          context.fillText(`CAM ${entityDisplayLabel(entity)}`.slice(0, 22), x + 6, y + 14);
        }
        context.restore();
        return;
      }

      if (entity.components?.tilemap) {
        if (!showTilemaps || !tilemapVisible(entity.entity_id)) return;
        context.strokeStyle = isSelected
          ? "#94e2d5"
          : isSoloFocus
            ? "#f9e2af"
          : isDensePreview
            ? "#67e8f9"
            : "rgba(148,226,213,0.58)";
        context.lineWidth = isSelected || isDensePreview || isSoloFocus ? 2 : 1;
        if (showEntityBounds || isSelected || isDensePreview || isSoloFocus) {
          context.strokeRect(x + 0.5, y + 0.5, width, height);
        }
        if (showLabel) {
          context.fillStyle = "#94e2d5";
          context.font = "10px monospace";
          context.fillText(`TM ${entityDisplayLabel(entity)}`.slice(0, 22), x + 6, y + 14);
        }
        // Selection/focus is drawn by the outline. A fill changes the perceived
        // colors of imported artwork and makes palette conversion look broken.
        return;
      }

      if (entity.components?.sprite) {
        if (!showSprites) return;
        context.strokeStyle = isSelected || isSoloFocus ? "#ffffff" : isDensePreview ? "#f9e2af" : color;
        context.lineWidth = isSelected || isDensePreview || isSoloFocus ? 2 : 1;
        if (showEntityBounds || isSelected || isDensePreview || isSoloFocus) {
          context.strokeRect(x + 0.5, y + 0.5, width, height);
        }
        const posCtx = resolveImportedEntityContext(entity);
        tags.push({
          entityId: entity.entity_id,
          x,
          y,
          text: showLabel ? entityDisplayLabel(entity) : "",
          color: isSelected || isSoloFocus ? "#ffffff" : isDensePreview ? "#f9e2af" : color,
          priority: isSelected ? 2 : isSoloFocus || isDensePreview ? 1 : 0,
          pill: showLabel && posCtx.positionMode ? posCtx.positionMode : null,
        });
        if (isSelected) {
          context.save();
          context.strokeStyle = "#f9e2af";
          context.lineWidth = 1;
          context.setLineDash([4, 3]);
          context.strokeRect(x - 2.5, y - 2.5, width + 4, height + 4);
          context.setLineDash([]);
          if (bounds.resizable) {
            drawResizeHandle(context, x, y, "#f9e2af");
            drawResizeHandle(context, x + width, y, "#f9e2af");
            drawResizeHandle(context, x, y + height, "#f9e2af");
            drawResizeHandle(context, x + width, y + height, "#f9e2af");
          }
          context.restore();
        }
        return;
      }

      if (showEntityBounds || isSelected || isDensePreview || isSoloFocus) {
        context.strokeStyle = "rgba(205,214,244,0.55)";
        context.strokeRect(x + 0.5, y + 0.5, width, height);
      }
      tags.push({
        entityId: entity.entity_id,
        x,
        y,
        text: showLabel ? entityDisplayLabel(entity) : "",
        color: "#cdd6f4",
        priority: isSelected ? 2 : 0,
        pill: null,
      });
    });

    // Etiquetas: uma por objeto (selo de paleta + nome + modo de posição), sem sobreposição.
    {
      context.save();
      const chips = tags
        .map((tag) => {
          const mark = paletteMapEnabled ? paletteMarks?.get(tag.entityId) : undefined;
          const name = tag.text.length > 18 ? `${tag.text.slice(0, 17)}…` : tag.text;
          const pill = !showStagingOverlay ? "" : tag.pill === "donor" ? "DOADOR" : tag.pill === "staging" ? "STAGING" : tag.pill ? "INFERIDA" : "";
          context.font = "10px monospace";
          const nameWidth = name ? context.measureText(name).width + 8 : 0;
          context.font = "bold 8px monospace";
          const pillWidth = pill ? context.measureText(pill).width + 10 : 0;
          const width = (mark ? 26 : 0) + nameWidth + pillWidth;
          return { tag, mark, name, pill, nameWidth, width };
        })
        .filter((chip) => chip.width > 0);
      const placed = new Map(
        layoutTags(
          chips.map((chip) => ({ id: chip.tag.entityId, x: chip.tag.x + 2, y: chip.tag.y + 2, width: chip.width, height: 14, priority: chip.tag.priority }))
        ).map((spot) => [spot.id, spot])
      );
      for (const chip of chips) {
        const spot = placed.get(chip.tag.entityId);
        if (!spot) continue;
        let cx = spot.x;
        const cy = spot.y;
        context.fillStyle = "rgba(17,17,27,0.82)";
        context.fillRect(cx, cy, chip.width, 14);
        if (chip.mark) {
          const swatch = chip.mark.bank !== undefined ? palettePlan?.banks[chip.mark.bank]?.colors.find((c, i) => i > 0 && c) : undefined;
          context.fillStyle = swatch ?? "#585b70";
          context.fillRect(cx + 1, cy + 1, 4, 12);
          context.font = "bold 10px monospace";
          context.fillStyle = "#cdd6f4";
          context.fillText(chip.mark.bank !== undefined ? bankLetter(chip.mark.bank) : "?", cx + 7, cy + 11);
          context.fillStyle = chip.mark.ok ? "#a6e3a1" : "#f38ba8";
          context.fillText(chip.mark.ok ? "✓" : "!", cx + 16, cy + 11);
          cx += 26;
        }
        if (chip.name) {
          context.font = "10px monospace";
          context.fillStyle = chip.tag.color;
          context.fillText(chip.name, cx + 4, cy + 11);
          cx += chip.nameWidth;
        }
        if (chip.pill) {
          context.fillStyle =
            chip.tag.pill === "donor" ? "rgba(166,227,161,0.92)" : chip.tag.pill === "staging" ? "rgba(250,179,135,0.95)" : "rgba(137,180,250,0.92)";
          context.fillRect(cx + 1, cy + 1, chip.width - (cx - spot.x) - 2, 12);
          context.font = "bold 8px monospace";
          context.fillStyle = "#11111b";
          context.fillText(chip.pill, cx + 5, cy + 10);
        }
      }
      context.restore();
    }

    const spotlightEntityId = soloEntityId ?? (denseStackSpotlight ? denseStackPreviewEntityId : null);
    if (spotlightEntityId) {
      const spotlightEntity = activeScene.entities.find((entity) => entity.entity_id === spotlightEntityId);
      if (spotlightEntity) {
        const sb = getEntityBounds(spotlightEntity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
        const sx = worldToSceneCanvasX(sb.x);
        const sy = worldToSceneCanvasY(sb.y);
        const sw = scaleSceneDimension(sb.width);
        const sh = scaleSceneDimension(sb.height);
        context.save();
        context.fillStyle = soloEntityId ? "rgba(0,0,0,0.48)" : "rgba(0,0,0,0.35)";
        context.fillRect(0, 0, sceneScaleWidth, sceneScaleHeight);
        context.globalCompositeOperation = "destination-out";
        context.fillRect(Math.max(0, sx - 6), Math.max(0, sy - 6), Math.max(1, sw + 12), Math.max(1, sh + 12));
        context.globalCompositeOperation = "source-over";
        context.strokeStyle = "#f9e2af";
        context.lineWidth = 2;
        context.setLineDash([6, 4]);
        context.strokeRect(sx - 2.5, sy - 2.5, sw + 4, sh + 4);
        context.setLineDash([]);
        if (soloEntityId) {
          context.font = "bold 10px monospace";
          context.fillStyle = "#f9e2af";
          context.fillText("SOLO", sx + 4, Math.max(12, sy - 8));
        }
        context.restore();
      }
    }

    // Pontos de atenção: "mostrar só esses" escurece o resto e contorna os objetos envolvidos.
    if (attentionFocus && !spotlightEntityId) {
      const focused = activeScene.entities.filter((entity) => attentionFocus.entityIds.includes(entity.entity_id));
      if (focused.length > 0) {
        const rects = focused.map((entity) => {
          const fb = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
          return {
            x: worldToSceneCanvasX(fb.x),
            y: worldToSceneCanvasY(fb.y),
            w: scaleSceneDimension(fb.width),
            h: scaleSceneDimension(fb.height),
          };
        });
        context.save();
        context.fillStyle = "rgba(0,0,0,0.55)";
        context.fillRect(0, 0, sceneScaleWidth, sceneScaleHeight);
        context.globalCompositeOperation = "destination-out";
        rects.forEach((r) => context.fillRect(Math.max(0, r.x - 4), Math.max(0, r.y - 4), Math.max(1, r.w + 8), Math.max(1, r.h + 8)));
        context.globalCompositeOperation = "source-over";
        context.strokeStyle = "#fab387";
        context.lineWidth = 2;
        rects.forEach((r) => context.strokeRect(r.x - 2.5, r.y - 2.5, r.w + 4, r.h + 4));
        context.restore();
      }
    }

    // Prateleira visual quando varios sprites importados estao em staging (cena densa / beat'em up).
    const stagingSprites = activeScene.entities.filter(
      (candidate) =>
        candidate.components?.sprite &&
        resolveImportedEntityContext(candidate).positionMode === "staging"
    );
    if (showStagingOverlay && stagingSprites.length >= 2) {
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (const ent of stagingSprites) {
        const b = getEntityBounds(ent, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.width);
        maxY = Math.max(maxY, b.y + b.height);
      }
      const pad = 12;
      const sx = worldToSceneCanvasX(minX - pad);
      const sy = worldToSceneCanvasY(minY - pad);
      const sw = scaleSceneDimension(maxX - minX + pad * 2);
      const sh = scaleSceneDimension(maxY - minY + pad * 2);
      context.save();
      context.fillStyle = "rgba(250,179,135,0.08)";
      context.fillRect(sx, sy, sw, sh);
      context.setLineDash([8, 5]);
      context.strokeStyle = "rgba(250,179,135,0.55)";
      context.lineWidth = 1.5;
      context.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
      context.setLineDash([]);
      context.fillStyle = "rgba(250,179,135,0.98)";
      context.font = "10px monospace";
      context.textAlign = "left";
      context.fillText("Prateleira / staging (autoria)", sx + 6, Math.min(sy + 14, sy + sh - 4));
      context.restore();
    }

    if (editorMode === "collision" && sceneMousePos) {
      const collisionMap = activeScene.collision_map;
      const tileWidth = collisionMap?.tile_width ?? GRID_SNAP_SIZE;
      const tileHeight = collisionMap?.tile_height ?? GRID_SNAP_SIZE;
      const mapWidth = collisionMap?.width ?? (projectVideoMode.width / 8);
      const mapHeight = collisionMap?.height ?? 28;
      const tileX = Math.floor(sceneMousePos.x / tileWidth);
      const tileY = Math.floor(sceneMousePos.y / tileHeight);
      if (tileX >= 0 && tileX < mapWidth && tileY >= 0 && tileY < mapHeight) {
        const screenX = worldToSceneCanvasX(tileX * tileWidth);
        const screenY = worldToSceneCanvasY(tileY * tileHeight);
        context.fillStyle = "rgba(243,139,168,0.55)";
        context.fillRect(
          screenX,
          screenY,
          scaleSceneDimension(tileWidth),
          scaleSceneDimension(tileHeight)
        );
        context.strokeStyle = "#f38ba8";
        context.lineWidth = 1;
        context.strokeRect(
          screenX + 0.5,
          screenY + 0.5,
          scaleSceneDimension(tileWidth),
          scaleSceneDimension(tileHeight)
        );
      }
    }

    if (editorMode === "paint" && activeBrush?.kind === "tile" && sceneMousePos) {
      // Ghost tile-sized, alinhado ao tilemap alvo.
      const tileSize = tilePaintSize > 0 ? tilePaintSize : 8;
      const target = resolveTilemapTarget(sceneMousePos.x, sceneMousePos.y);
      if (target) {
        const bounds = getEntityBounds(target.entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
        const ghostX = bounds.x + target.col * tileSize;
        const ghostY = bounds.y + target.row * tileSize;
        const screenX = worldToSceneCanvasX(ghostX);
        const screenY = worldToSceneCanvasY(ghostY);
        const screenSize = scaleSceneDimension(tileSize);
        const isEraser = tilePaintTool === "eraser" || tilePaintTool === "terrain-erase";
        context.save();
        context.globalAlpha = isEraser ? 0.18 : 0.3;
        context.fillStyle = isEraser ? "#f38ba8" : "#a6e3a1";
        context.fillRect(screenX, screenY, screenSize, screenSize);
        context.globalAlpha = 0.85;
        context.strokeStyle = isEraser ? "#f38ba8" : "#a6e3a1";
        context.lineWidth = 1;
        context.setLineDash([3, 2]);
        context.strokeRect(screenX + 0.5, screenY + 0.5, screenSize, screenSize);
        context.setLineDash([]);
        context.restore();
      }

      // Rect preview durante drag
      if (tilePaintRectPreview) {
        const target = activeTilemapId
          ? activeScene.entities.find((e) => e.entity_id === activeTilemapId)
          : null;
        if (target) {
          const bounds = getEntityBounds(target, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
          const minC = Math.min(tilePaintRectPreview.c0, tilePaintRectPreview.c1);
          const maxC = Math.max(tilePaintRectPreview.c0, tilePaintRectPreview.c1);
          const minR = Math.min(tilePaintRectPreview.r0, tilePaintRectPreview.r1);
          const maxR = Math.max(tilePaintRectPreview.r0, tilePaintRectPreview.r1);
          const x0 = bounds.x + minC * tileSize;
          const y0 = bounds.y + minR * tileSize;
          const w = (maxC - minC + 1) * tileSize;
          const h = (maxR - minR + 1) * tileSize;
          context.save();
          context.globalAlpha = 0.2;
          context.fillStyle = "#f9e2af";
          context.fillRect(
            worldToSceneCanvasX(x0),
            worldToSceneCanvasY(y0),
            scaleSceneDimension(w),
            scaleSceneDimension(h)
          );
          context.globalAlpha = 0.9;
          context.strokeStyle = "#f9e2af";
          context.lineWidth = 1.5;
          context.setLineDash([5, 3]);
          context.strokeRect(
            worldToSceneCanvasX(x0) + 0.5,
            worldToSceneCanvasY(y0) + 0.5,
            scaleSceneDimension(w),
            scaleSceneDimension(h)
          );
          context.setLineDash([]);
          context.restore();
        }
      }
    } else if (editorMode === "paint" && activeBrush && sceneMousePos) {
      const ghostSize = constrainSpriteFrameSize(
        activeTarget,
        activeBrush.assetPath ?? activeBrush.id,
        ONBOARDING_SPRITE_SIZE,
        ONBOARDING_SPRITE_SIZE
      );
      let ghostX = gridSnap ? snapToGrid(sceneMousePos.x, GRID_SNAP_SIZE) : Math.round(sceneMousePos.x);
      let ghostY = gridSnap ? snapToGrid(sceneMousePos.y, GRID_SNAP_SIZE) : Math.round(sceneMousePos.y);
      ghostX = snapPositionToGuides(ghostX, "vertical");
      ghostY = snapPositionToGuides(ghostY, "horizontal");
      const screenX = worldToSceneCanvasX(ghostX);
      const screenY = worldToSceneCanvasY(ghostY);
      const screenWidth = scaleSceneDimension(ghostSize.frameWidth);
      const screenHeight = scaleSceneDimension(ghostSize.frameHeight);
      context.save();
      context.globalAlpha = 0.25;
      context.fillStyle = "#89b4fa";
      context.fillRect(screenX, screenY, screenWidth, screenHeight);
      context.globalAlpha = 0.85;
      context.strokeStyle = "#89b4fa";
      context.lineWidth = 1;
      context.setLineDash([4, 3]);
      context.strokeRect(screenX + 0.5, screenY + 0.5, screenWidth, screenHeight);
      context.setLineDash([]);
      context.restore();
    }

    const guidesToRender = guideDrag
      ? [...sceneGuides.filter((guide) => guide.id !== guideDrag.id), guideDrag]
      : sceneGuides;
    guidesToRender.forEach((guide) => {
      const isActiveGuide = guideDrag?.id === guide.id;
      const guideColor = isActiveGuide ? "#f9e2af" : "#89dceb";
      if (guide.orientation === "vertical") {
        drawVerticalLine(guide.position, guideColor, isActiveGuide ? 2 : 1);
        context.fillStyle = guideColor;
        context.font = "10px monospace";
        context.fillText(`${guide.position}px`, worldToSceneCanvasX(guide.position) + 4, 12);
      } else {
        drawHorizontalLine(guide.position, guideColor, isActiveGuide ? 2 : 1);
        context.fillStyle = guideColor;
        context.font = "10px monospace";
        context.fillText(`${guide.position}px`, 6, worldToSceneCanvasY(guide.position) - 4);
      }
    });

    // R5: path of the selected object, with draggable handles (point 0 = the object itself).
    const pathOwner = activeScene?.entities.find((candidate) => candidate.entity_id === selectedEntityId);
    const displayedPath = pathPreview ?? pathOwner?.components.path;
    if (displayedPath && pathOwner?.components.sprite && editorMode === "path") {
      const path = displayedPath;
      const pts = pathWorldPoints(pathOwner.transform, path).map((p) => ({ x: worldToSceneCanvasX(p.x), y: worldToSceneCanvasY(p.y) }));
      context.save();
      context.setLineDash([6, 4]);
      context.lineWidth = 2;
      context.strokeStyle = "#f9e2af";
      // Same integer formula as the ROM (sampleSegment), so the preview is the executed path.
      const spawn = pathOwner.transform;
      const toCanvas = (p: { x: number; y: number }) => ({ x: worldToSceneCanvasX(spawn.x + p.x), y: worldToSceneCanvasY(spawn.y + p.y) });
      const segments: Array<[number, number]> = path.points.slice(1).map((_, i) => [i, i + 1]);
      if (path.mode === "loop") segments.push([path.points.length - 1, 0]);
      context.beginPath();
      const start = toCanvas(path.points[0]!);
      context.moveTo(start.x, start.y);
      for (const [from, to] of segments) {
        const a = path.points[from]!;
        const b = path.points[to]!;
        const head = toCanvas(a);
        context.moveTo(head.x, head.y);
        for (const sample of sampleSegment(a, b, b.frames)) {
          const c = toCanvas(sample);
          context.lineTo(c.x, c.y);
        }
      }
      context.stroke();
      context.setLineDash([]);
      // Curve controls: thin guides + diamond handles.
      path.points.forEach((p, i) => {
        if (!p.curve) return;
        const prev = i === 0 ? path.points[path.points.length - 1]! : path.points[i - 1]!;
        const c = toCanvas(p.curve);
        const a = toCanvas(prev);
        const b = toCanvas(p);
        context.lineWidth = 1;
        context.strokeStyle = "rgba(249,226,175,0.6)";
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(c.x, c.y);
        context.lineTo(b.x, b.y);
        context.stroke();
        context.beginPath();
        context.moveTo(c.x, c.y - 6);
        context.lineTo(c.x + 6, c.y);
        context.lineTo(c.x, c.y + 6);
        context.lineTo(c.x - 6, c.y);
        context.closePath();
        context.fillStyle = activePathHandle?.kind === "control" && activePathHandle.index === i ? "#89b4fa" : "#cba6f7";
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = "#1e1e2e";
        context.stroke();
      });
      context.font = "bold 10px monospace";
      pts.forEach((p, i) => {
        context.beginPath();
        context.arc(p.x, p.y, i === 0 ? 4 : 6, 0, Math.PI * 2);
        context.fillStyle = i === 0 ? "#1e1e2e" : activePathHandle?.kind === "point" && activePathHandle.index === i ? "#89b4fa" : "#f9e2af";
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = i === 0 ? "#f9e2af" : "#1e1e2e";
        context.stroke();
        if (i > 0) {
          // Point 0 is the object itself (not draggable); only path handles get a number.
          context.fillStyle = "#f9e2af";
          context.fillText(String(i), p.x + 8, p.y - 8);
        }
      });
      context.restore();
    }
  }, [
    activeBrush,
    activeScene,
    activeTarget,
    frameTarget,
    megadriveVideoWidth,
    megadriveVideoHeight,
    projectVideoMode.width,
    activeViewportTab,
    editorMode,
    gameViewLight,
    gridSnap,
    guideDrag,
    sceneGuides,
    sceneHeight,
    sceneMousePos,
    sceneScaleHeight,
    sceneScaleWidth,
    sceneWidth,
    sceneWorldMinX,
    sceneWorldMinY,
    selectedEntityId,
    denseStackPicker,
    denseStackSpotlight,
    denseStackPreviewEntityId,
    soloEntityId,
    attentionFocus,
    showCollisionOverlay,
    showMaterialBrush,
    showCameraOverlay,
    showEntityBounds,
    showEntityLabels,
    labelFocusedEntity,
    showGrid,
    showStagingOverlay,
    showSprites,
    showSubGrid,
    showTilemaps,
    tilemapVisible,
    snapPositionToGuides,
    scaleSceneDimension,
    viewportZoom,
    tilePaintTool,
    tilePaintSize,
    tilePaintRectPreview,
    activeTilemapId,
    worldToSceneCanvasX,
    worldToSceneCanvasY,
    paletteFilteredOut,
    paletteMapEnabled,
    paletteMarks,
    palettePlan,
    pathPreview,
    activePathHandle,
  ]);

  useEffect(() => {
    const topCanvas = sceneRulerTopRef.current;
    const leftCanvas = sceneRulerLeftRef.current;
    if (!topCanvas || !leftCanvas) return;

    topCanvas.width = Math.max(sceneScaleWidth, 1);
    topCanvas.height = SCENE_RULER_SIZE;
    leftCanvas.width = SCENE_RULER_SIZE;
    leftCanvas.height = Math.max(sceneScaleHeight, 1);

    const topContext = topCanvas.getContext("2d");
    const leftContext = leftCanvas.getContext("2d");
    if (!topContext || !leftContext) return;

    topContext.clearRect(0, 0, topCanvas.width, topCanvas.height);
    leftContext.clearRect(0, 0, leftCanvas.width, leftCanvas.height);

    if (activeViewportTab !== "scene" || gameViewLight) {
      return;
    }

    const rulerStep = getRulerStep(viewportZoom);
    const guideMarkers = guideDrag
      ? [...sceneGuides.filter((guide) => guide.id !== guideDrag.id), guideDrag]
      : sceneGuides;

    topContext.fillStyle = "#181825";
    topContext.fillRect(0, 0, topCanvas.width, topCanvas.height);
    topContext.strokeStyle = "#313244";
    topContext.strokeRect(0.5, 0.5, topCanvas.width - 1, topCanvas.height - 1);
    topContext.fillStyle = "#6c7086";
    topContext.font = "10px monospace";

    const rulerStartX = Math.floor(sceneWorldMinX / rulerStep) * rulerStep;
    const rulerStartY = Math.floor(sceneWorldMinY / rulerStep) * rulerStep;

    for (let pixel = rulerStartX; pixel <= sceneWorldMaxX; pixel += rulerStep) {
      const x = worldToSceneCanvasX(pixel) + 0.5;
      topContext.strokeStyle = "rgba(108,112,134,0.85)";
      topContext.beginPath();
      topContext.moveTo(x, SCENE_RULER_SIZE);
      topContext.lineTo(x, pixel % (rulerStep * 2) === 0 ? 5 : 9);
      topContext.stroke();
      topContext.fillText(`${pixel}`, Math.min(x + 3, topCanvas.width - 28), 11);
    }

    leftContext.fillStyle = "#181825";
    leftContext.fillRect(0, 0, leftCanvas.width, leftCanvas.height);
    leftContext.strokeStyle = "#313244";
    leftContext.strokeRect(0.5, 0.5, leftCanvas.width - 1, leftCanvas.height - 1);
    leftContext.fillStyle = "#6c7086";
    leftContext.font = "10px monospace";

    for (let pixel = rulerStartY; pixel <= sceneWorldMaxY; pixel += rulerStep) {
      const y = worldToSceneCanvasY(pixel) + 0.5;
      leftContext.strokeStyle = "rgba(108,112,134,0.85)";
      leftContext.beginPath();
      leftContext.moveTo(SCENE_RULER_SIZE, y);
      leftContext.lineTo(pixel % (rulerStep * 2) === 0 ? 5 : 9, y);
      leftContext.stroke();
      leftContext.fillText(`${pixel}`, 2, Math.min(y - 2, leftCanvas.height - 4));
    }

    guideMarkers.forEach((guide) => {
      if (guide.orientation === "vertical") {
        const x = worldToSceneCanvasX(guide.position);
        topContext.fillStyle = "#89dceb";
        topContext.fillRect(Math.max(0, x - 1), 0, 3, SCENE_RULER_SIZE);
      } else {
        const y = worldToSceneCanvasY(guide.position);
        leftContext.fillStyle = "#89dceb";
        leftContext.fillRect(0, Math.max(0, y - 1), SCENE_RULER_SIZE, 3);
      }
    });
  }, [
    activeViewportTab,
    gameViewLight,
    guideDrag,
    sceneGuides,
    sceneHeight,
    sceneScaleHeight,
    sceneScaleWidth,
    sceneWidth,
    sceneWorldMaxX,
    sceneWorldMaxY,
    sceneWorldMinX,
    sceneWorldMinY,
    viewportZoom,
    worldToSceneCanvasX,
    worldToSceneCanvasY,
  ]);

  useEffect(() => {
    const gainNode = audioGainRef.current;
    if (gainNode) {
      gainNode.gain.value = audioMuted ? 0 : 1;
    }
  }, [audioMuted]);

  useEffect(() => {
    if (activeViewportTab !== "game") {
      return;
    }

    const context = audioContextRef.current;
    if (!context) {
      return;
    }

    if (emulPaused) {
      clearAudioQueue();
      void context.suspend().catch(() => {});
      return;
    }

    void context.resume().catch(() => {});
  }, [activeViewportTab, clearAudioQueue, emulPaused]);

  function canvasPointerFrame() {
    const rect = sceneOverlayCanvasRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1, height: 1 };
    return { left: rect.left, top: rect.top, minX: sceneWorldMinX, minY: sceneWorldMinY,
      scaleX: sceneWidth / Math.max(rect.width, 1), scaleY: sceneHeight / Math.max(rect.height, 1) };
  }

  function canvasCoords(event: Pick<MouseEvent, "clientX" | "clientY">, frame = canvasPointerFrame()) {
    return {
      mx: frame.minX + (event.clientX - frame.left) * frame.scaleX,
      my: frame.minY + (event.clientY - frame.top) * frame.scaleY,
    };
  }

  function inspectScenePoint(point: SceneProbePoint) {
    setSceneDiagnosticsOpen(true);
    const normalized = { x: Math.floor(point.x), y: Math.floor(point.y) };
    setSceneProbeArmed(false);
    if (!Number.isFinite(normalized.x) || !Number.isFinite(normalized.y)
      || normalized.x < sceneWorldMinX || normalized.x >= sceneWorldMinX + sceneWidth
      || normalized.y < sceneWorldMinY || normalized.y >= sceneWorldMinY + sceneHeight) {
      setSceneProbe({ point, samples: [], error: "A coordenada está fora dos limites do mundo." });
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const surface = canvas.getContext("2d", { willReadFrequently: true });
    try {
      if (!surface) throw new Error("canvas indisponível");
      setSceneProbe({ point: normalized, samples: sampleSceneArtwork(surface, artworkPasses.current, normalized) });
    } catch {
      setSceneProbe({ point: normalized, samples: [], error: "O Canvas não conseguiu ler a origem desse pixel." });
    }
  }

  function openScenePointOrigin(origin: SceneArtworkOrigin, target: "asset" | "logic" | "layer" | "palette") {
    if (!sceneProbe) return;
    const { point } = sceneProbe;
    const state = useEditorStore.getState();
    const pan = clampPanToStage(getViewportPanForWorldPoint({
      pointX: point.x, pointY: point.y, zoom: viewportZoom,
      worldBounds: sceneWorld.bounds, worldWidth: sceneWidth, worldHeight: sceneHeight, contentOffset: sceneChromeOffset,
    }));
    setViewportPan(pan);
    const camera = { scenePath: activeScenePath, zoom: viewportZoom, panX: pan.x, panY: pan.y };
    latestSceneCamera.current = camera;
    rememberWorkspaceCamera("scene", camera);
    setSceneProbe(null);
    if (target === "asset") {
      state.setExplorerAssetPath(origin.path);
      openStudioEditor({ focus: { task: "files", entityId: origin.entityId } });
    } else if (target === "logic" && origin.entityId) {
      openStudioEditor({ focus: { task: "actions", entityId: origin.entityId } });
    } else if (target === "layer" && origin.layerId) {
      state.setActiveLayerId(origin.layerId);
      if (origin.entityId) state.setSelectedEntityId(origin.entityId);
    } else if (target === "palette" && origin.entityId) {
      state.setSelectedEntityId(origin.entityId);
      requestAppCommand("tools.palette");
    }
  }

  function collectEntitiesUnderPoint(mx: number, my: number): Entity[] {
    if (!activeScene) {
      return [];
    }

    const hiddenByLayer = new Set<string>();
    for (const sceneLayer of activeScene.layers ?? []) {
      if (!sceneLayer.visible) {
        for (const entityId of sceneLayer.entity_ids) {
          hiddenByLayer.add(entityId);
        }
      }
    }

    const stack: Entity[] = [];
    const lockedIds = useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? [];
    let lockedHit: Entity | null = null;
    for (let index = activeScene.entities.length - 1; index >= 0; index -= 1) {
      const entity = activeScene.entities[index];
      if (hiddenByLayer.has(entity.entity_id)) {
        continue;
      }
      if (entity.components.tilemap && (!showTilemaps || !tilemapVisible(entity.entity_id))) continue;
      if (entity.components.sprite && !showSprites) continue;
      if (entityEditLock(entity.entity_id, activeScene.layers, lockedIds).locked) {
        const b = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
        if (!lockedHit && mx >= b.x && mx <= b.x + b.width && my >= b.y && my <= b.y + b.height) lockedHit = entity;
        continue;
      }
      const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      if (
        mx >= bounds.x &&
        mx <= bounds.x + bounds.width &&
        my >= bounds.y &&
        my <= bounds.y + bounds.height
      ) {
        stack.push(entity);
      }
    }

    lastLockedHitRef.current = stack.length === 0 ? lockedHit : null;
    return stack;
  }

  function explainLockedHit() {
    const locked = lastLockedHitRef.current;
    if (!locked || !activeScene) return;
    const lock = entityEditLock(locked.entity_id, activeScene.layers, useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? []);
    logMessage("info", `[Viewport] ${getEntityDisplayName(locked)}: ${describeEntityEditLock(lock)}. Selecione ou desbloqueie pela árvore.`);
  }

  function hitTest(mx: number, my: number) {
    return collectEntitiesUnderPoint(mx, my)[0] ?? null;
  }

  function hitTestResizeHandle(mx: number, my: number): { entity: Entity; handle: ResizeHandle } | null {
    if (!activeScene || !selectedEntityId || selectedEntityId.startsWith("layer::")) {
      return null;
    }

    const entity = activeScene.entities.find((candidate) => candidate.entity_id === selectedEntityId);
    if (!entity) {
      return null;
    }

    if (entityEditLock(entity.entity_id, activeScene.layers, useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? []).locked) {
      return null;
    }
    const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
    if (!bounds.resizable) {
      return null;
    }

    const handles: Array<{ handle: ResizeHandle; x: number; y: number }> = [
      { handle: "nw", x: bounds.x, y: bounds.y },
      { handle: "ne", x: bounds.x + bounds.width, y: bounds.y },
      { handle: "sw", x: bounds.x, y: bounds.y + bounds.height },
      { handle: "se", x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    ];
    const radius = RESIZE_HANDLE_SIZE;
    const matched = handles.find((candidate) =>
      Math.abs(mx - candidate.x) <= radius && Math.abs(my - candidate.y) <= radius
    );

    return matched ? { entity, handle: matched.handle } : null;
  }

  /**
   * Resolve a tilemap entity alvo de um clique (mx,my) e converte a coordenada
   * para (col,row) dentro da malha. Usa:
   *   1) `activeTilemapId` se definido (travado pelo painel contextual),
   *   2) senão hit-test: primeira entidade-tilemap cujos bounds contêm (mx,my).
   * Retorna `null` quando o clique cai fora de qualquer tilemap válido.
   */
  function resolveTilemapTarget(
    mx: number,
    my: number
  ): { entity: Entity; col: number; row: number } | null {
    if (!activeScene) return null;
    const tileSize = tilePaintSize > 0 ? tilePaintSize : 8;
    const candidates: Entity[] = [];
    if (activeTilemapId) {
      const locked = activeScene.entities.find((e) => e.entity_id === activeTilemapId);
      if (!locked?.components.tilemap) return null;
      candidates.push(locked);
    }
    if (candidates.length === 0) {
      for (let i = activeScene.entities.length - 1; i >= 0; i--) {
        const e = activeScene.entities[i];
        if (e.components?.tilemap) candidates.push(e);
      }
    }
    for (const entity of candidates) {
      const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      if (
        mx < bounds.x ||
        my < bounds.y ||
        mx >= bounds.x + bounds.width ||
        my >= bounds.y + bounds.height
      ) {
        continue;
      }
      const col = Math.floor((mx - bounds.x) / tileSize);
      const row = Math.floor((my - bounds.y) / tileSize);
      const tm = entity.components.tilemap!;
      if (col < 0 || row < 0 || col >= tm.map_width || row >= tm.map_height) continue;
      return { entity, col, row };
    }
    return null;
  }

  function handleMouseDown(event: React.MouseEvent<HTMLCanvasElement>) {
    const isPanIntent =
      event.button === 1 || (event.button === 0 && spacePressed);
    if (isPanIntent) {
      event.preventDefault();
      panDragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startPanX: viewportPan.x,
        startPanY: viewportPan.y,
      };
      setIsPanning(true);
      return;
    }

    if (sceneProbeArmed && activeScene && event.button === 0) {
      const { mx, my } = canvasCoords(event);
      inspectScenePoint({ x: mx, y: my });
      return;
    }
    if (gameViewLight) {
      return;
    }

    if (!activeScene) return;

    const pointerFrame = canvasPointerFrame();
    const { mx, my } = canvasCoords(event, pointerFrame);

    if (drawingPriority && priorityBrush && selectedEntity?.components.tilemap && event.button === 0) {
      const start = { x: mx, y: my };
      const area = priorityRegionBetween(selectedEntity, start, start, priorityBrush.high);
      if (area) {
        priorityDrag.current = { start, area };
        setPriorityPreview(area);
      }
      return;
    }

    const guideHit = getGuideHit(mx, my);
    if (guideHit && sceneGuideStorageKey && editorMode === "select") {
      event.preventDefault();
      setGuideDrag({ ...guideHit, storageKey: sceneGuideStorageKey });
      return;
    }

    if (tileEditing.draft && workbenchEntity) {
      if (event.button === 0 || event.button === 2) {
        const bounds = getEntityBounds(workbenchEntity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
        tileEditing.start({
          x: Math.floor(mx - bounds.x),
          y: Math.floor((my - bounds.y) * tileEditing.draft.patternHeight / 8),
        }, event.button === 2);
      }
      return;
    }

    // Tile paint: pencil/eraser/picker/rect/fill sobre entidade-tilemap.
    // Acionado por `editorMode === "paint"` + `activeBrush.kind === "tile"`.
    // Sem brush tile ou sem tilemap alvo → cai para o fluxo de sprite paint.
    if (editorMode === "paint" && activeBrush?.kind === "tile") {
      const target = resolveTilemapTarget(mx, my);
      if (!target) {
        return;
      }
      const tileIndex = activeBrush.tileIndex ?? 0;
      const targetMap = target.entity.components.tilemap!;
      if (activeScene.layers?.some(layer => !layer.visible && layer.entity_ids.includes(target.entity.entity_id))) return;
      if (entityEditLock(target.entity.entity_id, activeScene.layers,
        useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? []).locked) return;
      if (tilePaintTool !== "picker" && activeBrush.assetPath && activeBrush.assetPath !== targetMap.tileset) return;
      const terrainTool = tilePaintTool === "terrain" || tilePaintTool === "terrain-erase";
      const terrain = terrainTool ? terrainFromBrush(activeBrush, tilePaintTool === "terrain-erase") : null;
      if (terrainTool && (event.button !== 0 || !terrain || tilePaintSize !== 8)) return;

      if (target.entity.entity_id === workbenchId) tileEditing.selectCell(target.col, target.row);
      if (tilePaintTool === "picker") {
        const asset = getViewportAsset(targetMap.tileset);
        const sample = sampleTilemapCell(targetMap, target.col, target.row, asset?.width ?? 0, asset?.height ?? 0);
        if (!sample) {
          logMessage("warn", "[Tile] Aguarde o carregamento do atlas para amostrar.");
          return;
        }
        useEditorStore.getState().activateTilemapTool(target.entity.entity_id, "pencil", sample, tilePaintSize);
        logMessage("info", `[Tile] Amostra da célula · ${sample.tileIndex}.`);
        return;
      }

      if (tilePaintTool === "stamp") {
        const state = useEditorStore.getState();
        if (event.button !== 0 || !state.tileStampPattern || state.pendingHistorySnapshot) return;
        const cells = stampTilemapCells(targetMap.cells, targetMap.map_width, targetMap.map_height, target.col, target.row, state.tileStampPattern);
        if (!cells) return;
        state.updateEntity(target.entity.entity_id, { components: { tilemap: { ...targetMap, cells } } });
        void persistActiveScene(activeProjectDir, "Viewport", "Carimbo de tiles aplicado.").catch(error => logMessage("error", describeError(error)));
        return;
      }

      if (tilePaintTool === "fill") {
        fillTilemapFlood(target.entity.entity_id, target.col, target.row, tileIndex);
        void (async () => {
          const { activeProjectDir: projectDir } = useEditorStore.getState();
          if (projectDir) {
            try {
              await persistActiveScene(projectDir, "Viewport", "Fill tilemap aplicado.");
            } catch (error: unknown) {
              logMessage("error", `[Viewport] Falha ao salvar fill: ${describeError(error)}`);
            }
          }
        })();
        return;
      }

      if (tilePaintTool === "rect") {
        tileDragRef.current = {
          entityId: target.entity.entity_id,
          tool: "rect",
          lastCellKey: null,
          rectOrigin: { col: target.col, row: target.row },
          tileIndex,
          pointerFrame,
          paintedInDrag: false,
        };
        setTilePaintRectPreview({
          c0: target.col,
          r0: target.row,
          c1: target.col,
          r1: target.row,
        });
        setActiveTilemapId(target.entity.entity_id);
        return;
      }

      const effectiveIndex = tilePaintTool === "eraser" ? tilemapEraseCell(targetMap.tileset) : tileIndex;
      const previousRevision = useEditorStore.getState().sceneRevision;
      beginHistoryCapture();
      paintTilemapCell(target.entity.entity_id, target.col, target.row, effectiveIndex, terrain ?? undefined);
      tileDragRef.current = {
        entityId: target.entity.entity_id,
        tool: tilePaintTool === "eraser" ? "eraser" : "pencil",
        lastCellKey: `${target.col},${target.row}`,
        rectOrigin: null,
        tileIndex: effectiveIndex,
        terrain: terrain ?? undefined,
        pointerFrame,
        paintedInDrag: !terrain || useEditorStore.getState().sceneRevision !== previousRevision,
      };
      setActiveTilemapId(target.entity.entity_id);
      return;
    }

    if (editorMode === "paint" && activeBrush) {
      const currentEntities = activeScene.entities;
      const spriteCount = currentEntities.filter((e) => e.components?.sprite).length;
      const limit = hwStatus?.sprite_limit ?? (projectVideoMode.spriteLimit);
      if (spriteCount >= limit) {
        logMessage("warn", `Limite de sprites atingido (${spriteCount}/${limit}). Remova entidades antes de pintar.`);
        return;
      }

      beginHistoryCapture();
      let paintX = gridSnap ? snapToGrid(mx, GRID_SNAP_SIZE) : Math.round(mx);
      let paintY = gridSnap ? snapToGrid(my, GRID_SNAP_SIZE) : Math.round(my);
      paintX = snapPositionToGuides(paintX, "vertical");
      paintY = snapPositionToGuides(paintY, "horizontal");
      const entity = createSpriteEntityFromAsset({
        assetPath: activeBrush.assetPath ?? activeBrush.id,
        target: activeTarget,
        existingEntityIds: currentEntities.map((e) => e.entity_id),
        suggestedName: activeBrush.id,
        x: paintX,
        y: paintY,
      });
      addEntity(entity);
      if (activeLayerId) {
        assignEntityToLayer(entity.entity_id, activeLayerId);
      }
      setSelectedEntityId(entity.entity_id);
      logMessage(
        "success",
        `Sprite '${entity.entity_id}' pintado na cena${activeLayerId ? ` (Camada: ${activeLayerId})` : ""}.`
      );
      const cellKey = `${paintX},${paintY}`;
      paintDragRef.current = { lastPaintCell: cellKey, paintedInDrag: true };
      return;
    }

    if (editorMode === "erase") {
      beginHistoryCapture();
      const erasedIds = new Set<string>();
      const entity = hitTest(mx, my);
      if (entity) {
        removeEntity(entity.entity_id);
        erasedIds.add(entity.entity_id);
        logMessage("info", `Objeto '${entity.entity_id}' removido.`);
      }
      eraseDragRef.current = { erasedIds, erasedInDrag: erasedIds.size > 0 };
      return;
    }

    if (editorMode === "collision") {
      if (event.button !== 0 && event.button !== 2) return;
      const cmap = activeScene.collision_map;
      const tw = cmap?.tile_width ?? GRID_SNAP_SIZE;
      const th = cmap?.tile_height ?? GRID_SNAP_SIZE;
      const mapW = cmap?.width ?? (projectVideoMode.width / 8);
      const tileX = Math.floor(mx / tw);
      const tileY = Math.floor(my / th);
      if (tileX < 0 || tileY < 0 || tileX >= mapW || tileY >= (cmap?.height ?? 28)) return;
      const tileIndex = tileY * mapW + tileX;
      // Right click remains a shortcut; the toolbar also makes erasure
      // available with the primary pointer and keyboard navigation.
      const tileValue: 0 | 1 = event.button === 2 ? 0 : collisionPaintValue;
      beginHistoryCapture();
      const material = showMaterialBrush && materialBrush !== undefined
        ? (event.button === 2 ? null : materialBrush)
        : undefined;
      const revision = useEditorStore.getState().sceneRevision;
      updateCollisionMap(tileIndex, tileValue, material);
      collisionDragRef.current = { lastPaintTile: tileIndex,
        paintedInDrag: useEditorStore.getState().sceneRevision !== revision, value: tileValue, material, pointerFrame };
      return;
    }

    if (event.button !== 0 || event.buttons !== 1) return;

    if (editorMode === "select" && event.shiftKey && event.button === 0) {
      const pickStack = collectEntitiesUnderPoint(mx, my);
      if (pickStack.length > 1) {
        setDenseStackPicker({ clientX: event.clientX, clientY: event.clientY, stack: pickStack });
        setDenseStackFilter("all");
        setDenseStackSpotlight(false);
        setDenseStackPickerIndex(0);
        setDenseStackPreviewEntityId(pickStack[0]?.entity_id ?? null);
        densePickRef.current = null;
        logMessage(
          "info",
          `[Viewport] ${pickStack.length} entidades sobrepostas — escolha na lista (Shift+clique).`
        );
        return;
      }
    }

    // Path intent never moves/resizes the object. All geometry writes use components.path.
    if (editorMode === "path") {
      const owner = activeScene.entities.find((candidate) => candidate.entity_id === selectedEntityId);
      if (!owner || pathBlockedReason(activeTarget, owner) || entityEditLock(owner.entity_id, activeScene.layers,
        useEditorStore.getState().lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)] ?? []).locked) return;
      const base = owner.components.path ?? defaultPath();
      const worldRadius = 7 * (sceneWidth / Math.max(sceneScaleWidth, 1));
      const handle = pathTool === "edit" ? hitPathHandleOrControl(owner.transform, base, mx, my, worldRadius) : null;
      if (handle) setActivePathHandle(handle);
      if (pathTool === "append") {
        if (base.points.length >= 16) { logMessage("warn", "[Trajeto] Máximo de 16 pontos; remova um antes de inserir."); return; }
        const point = dropOffset(owner.transform, gridSnap ? Math.round(mx / 8) * 8 : mx, gridSnap ? Math.round(my / 8) * 8 : my);
        const next = { ...base, points: owner.components.path ? [...base.points, { ...point, frames: 30, wait: 0 }] : [base.points[0]!, { ...point, frames: 60, wait: 0 }] };
        if (pathIssue(next)) return;
        updateEntity(owner.entity_id, { components: { path: next } });
        void persistActiveScene(activeProjectDir, "Viewport", "Ponto inserido no trajeto.").catch((error) => logMessage("error", String(error)));
        return;
      }
      if (pathTool === "edit" && (!handle || !owner.components.path)) return;
      pathDragRef.current = {
        projectDir: activeProjectDir, scenePath: activeScenePath, revision: useEditorStore.getState().sceneRevision,
        entityId: owner.entity_id, index: handle?.index ?? 1,
        kind: handle?.kind ?? (pathTool === "edit" ? "point" : pathTool), base, draft: base, moved: false,
      };
      sceneOverlayCanvasRef.current?.focus();
      return;
    }

    const resizeTarget = moveScope === "entity" ? hitTestResizeHandle(mx, my) : null;
    if (resizeTarget) {
      const bounds = getEntityBounds(resizeTarget.entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
      setSelectedEntityId(resizeTarget.entity.entity_id);
      dragRef.current = {
        mode: "resize",
        projectDir: activeProjectDir,
        scenePath: activeScenePath,
        entityId: resizeTarget.entity.entity_id,
        handle: resizeTarget.handle,
        startMx: mx,
        startMy: my,
        origX: bounds.x,
        origY: bounds.y,
        origWidth: bounds.width,
        origHeight: bounds.height,
        lastX: bounds.x,
        lastY: bounds.y,
        lastWidth: bounds.width,
        lastHeight: bounds.height,
        historyCommitted: false,
      };
      beginHistoryCapture();
      setIsDragging(true);
      return;
    }

    const stack = collectEntitiesUnderPoint(mx, my);
    if (stack.length === 0) {
      densePickRef.current = null;
      setSelectedEntityId(null);
      explainLockedHit();
      return;
    }

    let entity: Entity;
    if (moveScope === "entity" && event.altKey && stack.length > 1) {
      const prev = densePickRef.current;
      const nearby =
        prev &&
        Math.abs(prev.mx - mx) < 4 &&
        Math.abs(prev.my - my) < 4 &&
        prev.ids.length === stack.length &&
        prev.ids.every((id, i) => stack[i]?.entity_id === id);
      const nextIdx = nearby ? (prev.idx + 1) % stack.length : 0;
      densePickRef.current = { mx, my, ids: stack.map((e) => e.entity_id), idx: nextIdx };
      entity = stack[nextIdx]!;
      setSelectedEntityId(entity.entity_id);
      logMessage(
        "info",
        `[Viewport] Cena densa: ${nextIdx + 1}/${stack.length} — ${getEntityDisplayName(entity)} (Alt+clique para proxima sobreposicao).`
      );
      return;
    }

    densePickRef.current = null;
    entity = moveScope === "layer"
      ? stack.find((candidate) => compositionMembers?.some((member) => member.entity_id === candidate.entity_id)) ?? stack[0]!
      : stack.find((candidate) => candidate.entity_id === selectedEntityId)
        ?? stack.find((candidate) => !candidate.components?.camera)
        ?? stack[0]!;

    if (moveScope === "layer") {
      if (!compositionLayer || !compositionMembers ||
        !compositionMembers.some((member) => member.entity_id === entity.entity_id)) {
        logMessage("warn", "[Viewport] Escolha uma camada editável e arraste um objeto dela para mover a composição.");
        return;
      }
      if (moveGlobalCollisionMap && !activeScene.collision_map) {
        logMessage("warn", "[Viewport] Esta cena não tem mapa de colisão para mover.");
        return;
      }
    }

    const bounds = getEntityBounds(entity, frameTarget, activeScene.entities, megadriveVideoWidth, megadriveVideoHeight);
    setSelectedEntityId(entity.entity_id);
    if (smsArt && !entity.components.sprite) return;
    dragRef.current = {
      mode: "move",
      scope: moveScope,
      layerId: moveScope === "layer" ? compositionLayer!.id : undefined,
      layerMembers: moveScope === "layer"
        ? compositionMembers!.map((member) => ({ id: member.entity_id, x: member.transform.x, y: member.transform.y }))
        : undefined,
      originalCollisionMap: moveScope === "layer" && moveGlobalCollisionMap && activeScene.collision_map
        ? structuredClone(activeScene.collision_map)
        : undefined,
      projectDir: activeProjectDir,
      scenePath: activeScenePath,
      entityId: entity.entity_id,
      startMx: mx,
      startMy: my,
      origX: entity.transform.x,
      origY: entity.transform.y,
      origWidth: bounds.width,
      origHeight: bounds.height,
      lastX: entity.transform.x,
      lastY: entity.transform.y,
      lastWidth: bounds.width,
      lastHeight: bounds.height,
      historyCommitted: false,
    };
    beginHistoryCapture();
    setIsDragging(true);
  }

  function handleMouseMove(event: Pick<MouseEvent, "clientX" | "clientY" | "buttons">) {
    const { mx, my } = canvasCoords(event);

    if (drawingPriority && priorityBrush && selectedEntity && priorityDrag.current) {
      const drag = priorityDrag.current;
      const area = priorityRegionBetween(selectedEntity, drag.start, { x: mx, y: my }, priorityBrush.high);
      if (area && (area.x !== drag.area.x || area.y !== drag.area.y || area.width !== drag.area.width || area.height !== drag.area.height)) {
        drag.area = area;
        setPriorityPreview(area);
      }
      return;
    }

    if (gameViewLight || guideDrag) {
      return;
    }

    if (tileEditing.draft && workbenchEntity && !isPanning) {
      if (event.buttons & 3) {
        const bounds = getEntityBounds(workbenchEntity, frameTarget, activeScene?.entities);
        tileEditing.move({
          x: Math.floor(mx - bounds.x),
          y: Math.floor((my - bounds.y) * tileEditing.draft.patternHeight / 8),
        });
      }
      return;
    }

    // Track mouse position for brush ghost preview and collision cursor
    if ((editorMode === "paint" && activeBrush) || editorMode === "collision") {
      setSceneMousePos({ x: mx, y: my });
    } else if (sceneMousePos) {
      setSceneMousePos(null);
    }

    // Tile paint drag — pencil/eraser pinta célula-a-célula; rect atualiza preview.
    if (
      editorMode === "paint" &&
      activeBrush?.kind === "tile" &&
      tileDragRef.current &&
      event.buttons === 1
    ) {
      const drag = tileDragRef.current;
      // The first edit can change the height of live diagnostics. Keep the gesture's original grid.
      const point = canvasCoords(event, drag.pointerFrame);
      const target = resolveTilemapTarget(point.mx, point.my);
      if (!target || target.entity.entity_id !== drag.entityId) {
        return;
      }
      if (drag.entityId === workbenchId) tileEditing.selectCell(target.col, target.row);
      if (drag.tool === "rect" && drag.rectOrigin) {
        setTilePaintRectPreview({
          c0: drag.rectOrigin.col,
          r0: drag.rectOrigin.row,
          c1: target.col,
          r1: target.row,
        });
        return;
      }
      const cellKey = `${target.col},${target.row}`;
      if (cellKey !== drag.lastCellKey) {
        // Interpola desde a última célula: traço rápido não pula células.
        const previousRevision = useEditorStore.getState().sceneRevision;
        const [lc, lr] = (drag.lastCellKey ?? cellKey).split(",").map(Number);
        for (const cell of cellsOnLine(lc, lr, target.col, target.row)) {
          if (`${cell.col},${cell.row}` === drag.lastCellKey) continue;
          paintTilemapCell(drag.entityId, cell.col, cell.row, drag.tileIndex, drag.terrain);
        }
        drag.lastCellKey = cellKey;
        drag.paintedInDrag ||= !drag.terrain || useEditorStore.getState().sceneRevision !== previousRevision;
      }
      return;
    }

    // Paint drag — stamp entities along mouse path with grid-cell dedup
    if (editorMode === "paint" && activeBrush && paintDragRef.current && event.buttons === 1) {
      let paintX = gridSnap ? snapToGrid(mx, GRID_SNAP_SIZE) : Math.round(mx);
      let paintY = gridSnap ? snapToGrid(my, GRID_SNAP_SIZE) : Math.round(my);
      paintX = snapPositionToGuides(paintX, "vertical");
      paintY = snapPositionToGuides(paintY, "horizontal");
      const cellKey = `${paintX},${paintY}`;
      if (cellKey !== paintDragRef.current.lastPaintCell) {
        const currentEntities = useEditorStore.getState().activeScene?.entities ?? [];
        const spriteCount = currentEntities.filter((e) => e.components?.sprite).length;
        const limit = hwStatus?.sprite_limit ?? (projectVideoMode.spriteLimit);
        if (spriteCount < limit) {
          const entity = createSpriteEntityFromAsset({
            assetPath: activeBrush.assetPath ?? activeBrush.id,
            target: activeTarget,
            existingEntityIds: currentEntities.map((e) => e.entity_id),
            suggestedName: activeBrush.id,
            x: paintX,
            y: paintY,
          });
          addEntity(entity);
          setSelectedEntityId(entity.entity_id);
          paintDragRef.current.lastPaintCell = cellKey;
          paintDragRef.current.paintedInDrag = true;
        }
      }
      return;
    }

    // Erase drag — remove entities along mouse path with dedup
    if (editorMode === "erase" && eraseDragRef.current && event.buttons === 1) {
      const entity = hitTest(mx, my);
      if (entity && !eraseDragRef.current.erasedIds.has(entity.entity_id)) {
        removeEntity(entity.entity_id);
        eraseDragRef.current.erasedIds.add(entity.entity_id);
        eraseDragRef.current.erasedInDrag = true;
        logMessage("info", `Objeto '${entity.entity_id}' removido.`);
      }
      return;
    }

    // Collision drag — paint/erase tiles along mouse path with cell dedup
    const collisionDrag = collisionDragRef.current;
    if (editorMode === "collision" && collisionDrag && event.buttons !== 0) {
      const latestCmap = useEditorStore.getState().activeScene?.collision_map;
      const tw = latestCmap?.tile_width ?? GRID_SNAP_SIZE;
      const th = latestCmap?.tile_height ?? GRID_SNAP_SIZE;
      const mapW = latestCmap?.width ?? (projectVideoMode.width / 8);
      const point = canvasCoords(event, collisionDrag.pointerFrame);
      const tileX = Math.floor(point.mx / tw);
      const tileY = Math.floor(point.my / th);
      if (tileX < 0 || tileY < 0 || tileX >= mapW || tileY >= (latestCmap?.height ?? 28)) return;
      const tileIndex = tileY * mapW + tileX;
      if (tileIndex !== collisionDrag.lastPaintTile) {
        const last = collisionDrag.lastPaintTile;
        const revision = useEditorStore.getState().sceneRevision;
        for (const cell of cellsOnLine(last % mapW, Math.floor(last / mapW), tileX, tileY)) {
          const index = cell.row * mapW + cell.col;
          if (index !== last) updateCollisionMap(index, collisionDrag.value, collisionDrag.material);
        }
        collisionDrag.lastPaintTile = tileIndex;
        collisionDrag.paintedInDrag ||= useEditorStore.getState().sceneRevision !== revision;
      }
      return;
    }

    const pathDrag = pathDragRef.current;
    if (pathDrag && event.buttons === 1) {
      const state = useEditorStore.getState();
      const owner = state.activeScene?.entities.find((candidate) => candidate.entity_id === pathDrag.entityId);
      if (!owner || state.activeProjectDir !== pathDrag.projectDir || state.activeScenePath !== pathDrag.scenePath || state.sceneRevision !== pathDrag.revision) {
        pathDragRef.current = null; setPathPreview(null); return;
      }
      const snapped = gridSnap ? { x: Math.round(mx / GRID_SNAP_SIZE) * GRID_SNAP_SIZE, y: Math.round(my / GRID_SNAP_SIZE) * GRID_SNAP_SIZE } : { x: mx, y: my };
      const offset = dropOffset(owner.transform, snapped.x, snapped.y);
      let next: PathComponent;
      if (pathDrag.kind === "ellipse") {
        const rx = Math.min(1024, Math.max(1, Math.round(Math.abs(offset.x) / 2)));
        const ry = Math.min(1024, Math.max(1, Math.abs(offset.y)));
        next = { ...pathDrag.base, ...ellipsePath(rx, ry) };
      } else if (pathDrag.kind === "line" || pathDrag.kind === "curve") {
        const end = { ...offset, frames: pathDrag.base.points[1]!.frames, wait: pathDrag.base.points[1]!.wait,
          curve: pathDrag.kind === "curve" ? { x: Math.round(offset.x / 2 - offset.y / 4), y: Math.round(offset.y / 2 + offset.x / 4) } : null };
        next = { ...pathDrag.base, points: [{ ...pathDrag.base.points[0]!, curve: null }, end] };
      } else {
        next = pathDrag.kind === "control" ? withPoint(pathDrag.base, pathDrag.index, { curve: offset }) : withPoint(pathDrag.base, pathDrag.index, offset);
      }
      if (pathIssue(next)) return;
      pathDrag.draft = next;
      pathDrag.moved = JSON.stringify(next) !== JSON.stringify(pathDrag.base);
      setPathPreview(next);
      return;
    }

    // Select mode drag (existing behavior)
    const drag = dragRef.current;
    if (!drag || event.buttons !== 1) return;
    if (drag.mode === "resize") {
      const entity = activeScene?.entities.find((candidate) => candidate.entity_id === drag.entityId);
      const sprite = entity?.components?.sprite;
      if (!entity || !sprite || !drag.handle) {
        return;
      }

      let pointerX = gridSnap ? snapToGrid(mx, GRID_SNAP_SIZE) : Math.round(mx);
      let pointerY = gridSnap ? snapToGrid(my, GRID_SNAP_SIZE) : Math.round(my);
      pointerX = snapPositionToGuides(pointerX, "vertical");
      pointerY = snapPositionToGuides(pointerY, "horizontal");
      let left = drag.origX;
      let top = drag.origY;
      let right = drag.origX + drag.origWidth;
      let bottom = drag.origY + drag.origHeight;

      if (drag.handle.includes("w")) {
        left = Math.min(pointerX, right - MIN_ENTITY_SIZE);
      }
      if (drag.handle.includes("e")) {
        right = Math.max(pointerX, left + MIN_ENTITY_SIZE);
      }
      if (drag.handle.includes("n")) {
        top = Math.min(pointerY, bottom - MIN_ENTITY_SIZE);
      }
      if (drag.handle.includes("s")) {
        bottom = Math.max(pointerY, top + MIN_ENTITY_SIZE);
      }

      const rawNextWidth = Math.max(Math.round(right - left), MIN_ENTITY_SIZE);
      const rawNextHeight = Math.max(Math.round(bottom - top), MIN_ENTITY_SIZE);
      const constrained = constrainSpriteFrameSize(
        activeTarget,
        sprite.asset,
        rawNextWidth,
        rawNextHeight
      );
      const nextWidth = constrained.frameWidth;
      const nextHeight = constrained.frameHeight;
      const nextX = drag.handle.includes("w")
        ? Math.round(right - nextWidth)
        : Math.round(left);
      const nextY = drag.handle.includes("n")
        ? Math.round(bottom - nextHeight)
        : Math.round(top);

      if (
        nextX === drag.lastX &&
        nextY === drag.lastY &&
        nextWidth === drag.lastWidth &&
        nextHeight === drag.lastHeight
      ) {
        return;
      }

      if (!drag.historyCommitted) {
        commitHistoryCapture();
        drag.historyCommitted = true;
      }

      drag.lastX = nextX;
      drag.lastY = nextY;
      drag.lastWidth = nextWidth;
      drag.lastHeight = nextHeight;
      updateEntity(
        drag.entityId,
        {
          transform: { x: nextX, y: nextY },
          components: {
            ...entity.components,
            sprite: {
              ...sprite,
              frame_width: nextWidth,
              frame_height: nextHeight,
            },
          },
        },
        { recordHistory: false }
      );
      return;
    }

    if (drag.projectDir !== activeProjectDir || drag.scenePath !== activeScenePath) return;
    const dx = Math.round(mx - drag.startMx);
    const dy = Math.round(my - drag.startMy);
    const map = drag.originalCollisionMap;
    let nextX = map ? drag.origX + Math.round(dx / map.tile_width) * map.tile_width
      : gridSnap ? snapToGrid(drag.origX + dx, GRID_SNAP_SIZE) : drag.origX + dx;
    let nextY = map ? drag.origY + Math.round(dy / map.tile_height) * map.tile_height
      : gridSnap ? snapToGrid(drag.origY + dy, GRID_SNAP_SIZE) : drag.origY + dy;
    if (!map) {
      nextX = snapPositionToGuides(nextX, "vertical");
      nextY = snapPositionToGuides(nextY, "horizontal");
    }
    if (nextX === drag.lastX && nextY === drag.lastY) {
      return;
    }

    const deltaX = nextX - drag.origX;
    const deltaY = nextY - drag.origY;
    const nextMap = map ? translateCollisionMap(map, deltaX, deltaY) : null;
    if (map && !nextMap) {
      logMessage("warn", "[Viewport] Movimento recusado: a colisão sairia do mapa ou a grade é inválida.");
      return;
    }
    const latest = useEditorStore.getState().activeScene;
    if (drag.scope === "layer" && (activeLayerId !== drag.layerId ||
      !latest?.layers?.some((layer) => layer.id === drag.layerId) ||
      drag.layerMembers?.some((member) => !latest.entities.some((candidate) => candidate.entity_id === member.id)))) {
      logMessage("warn", "[Viewport] A camada mudou durante o gesto; movimento cancelado.");
      return;
    }

    if (!drag.historyCommitted) {
      commitHistoryCapture();
      drag.historyCommitted = true;
    }

    drag.lastX = nextX;
    drag.lastY = nextY;
    if (drag.scope === "layer" && drag.layerMembers) {
      for (const member of drag.layerMembers) {
        updateEntity(member.id, {
          transform: { x: member.x + deltaX, y: member.y + deltaY },
        }, { recordHistory: false });
      }
      if (nextMap) setCollisionMap(nextMap);
    } else {
      updateEntity(drag.entityId, {
        transform: { x: nextX, y: nextY },
      }, { recordHistory: false });
    }
  }

  async function handleMouseUp() {
    tileEditing.finish();
    const selection = priorityDrag.current;
    if (selection) {
      cancelPriorityDrawing();
      const state = useEditorStore.getState();
      const entity = state.activeScene?.entities.find((item) => item.entity_id === state.selectedEntityId);
      const tilemap = entity?.components.tilemap;
      const scope = JSON.stringify([state.projectSessionId, state.activeScenePath, state.selectedEntityId, state.sceneRevision]);
      if (!drawingPriority || priorityBrush?.scope !== scope || !entity || !tilemap ||
          entityEditLock(entity.entity_id, state.activeScene?.layers, state.lockedEntityIdsByScene[entityLockScopeKey(state.activeProjectDir, state.activeScenePath)] ?? []).locked) return;
      state.updateEntity(entity.entity_id, { components: { tilemap: {
        ...tilemap, priority_regions: [...(tilemap.priority_regions ?? []), selection.area],
      } } });
      try { await persistActiveScene(state.activeProjectDir, "Viewport", "Região de prioridade aplicada."); }
      catch (error) { state.logMessage("error", `[Viewport] ${describeError(error)}`); }
      return;
    }
    const pathDrag = pathDragRef.current;
    if (pathDrag) {
      pathDragRef.current = null;
      setPathPreview(null);
      const state = useEditorStore.getState();
      const owner = state.activeScene?.entities.find((candidate) => candidate.entity_id === pathDrag.entityId);
      if (!pathDrag.moved || state.activeProjectDir !== pathDrag.projectDir || state.activeScenePath !== pathDrag.scenePath ||
        state.sceneRevision !== pathDrag.revision || !owner || pathBlockedReason(state.activeTarget, owner) ||
        entityEditLock(owner.entity_id, state.activeScene?.layers, state.lockedEntityIdsByScene[entityLockScopeKey(state.activeProjectDir, state.activeScenePath)] ?? []).locked) return;
      updateEntity(owner.entity_id, { components: { path: pathDrag.draft } });
      try { await persistActiveScene(pathDrag.projectDir, "Viewport", "Trajeto ajustado no Canvas."); }
      catch (error) { logMessage("error", `[Viewport] Falha ao salvar o trajeto: ${describeError(error)}`); }
      return;
    }
    // Collision drag commit — single undo entry + persist
    const collisionDrag = collisionDragRef.current;
    if (collisionDrag) {
      collisionDragRef.current = null;
      if (collisionDrag.paintedInDrag) {
        commitHistoryCapture();
        const { activeProjectDir: projectDir } = useEditorStore.getState();
        if (projectDir) {
          try {
            await persistActiveScene(projectDir, "Viewport", "Mapa de colis\u00e3o editado.");
          } catch (error: unknown) {
            logMessage("error", `[Viewport] Falha ao salvar mapa de colis\u00e3o: ${describeError(error)}`);
          }
        }
      } else {
        cancelHistoryCapture();
      }
      return;
    }

    // Tile paint drag commit — encerra pencil/eraser OR aplica rect ao soltar
    const tileDrag = tileDragRef.current;
    if (tileDrag) {
      tileDragRef.current = null;
      if (tileDrag.tool === "rect" && tileDrag.rectOrigin) {
        const preview = useEditorStore.getState().tilePaintRectPreview;
        setTilePaintRectPreview(null);
        if (preview) {
          fillTilemapRect(
            tileDrag.entityId,
            preview.c0,
            preview.r0,
            preview.c1,
            preview.r1,
            tileDrag.tileIndex
          );
          tileDrag.paintedInDrag = true;
        }
      }
      if (tileDrag.paintedInDrag) {
        if (tileDrag.tool !== "rect") {
          commitHistoryCapture();
        }
        const { activeProjectDir: projectDir } = useEditorStore.getState();
        if (projectDir) {
          try {
            await persistActiveScene(projectDir, "Viewport", "Tiles pintados.");
          } catch (error: unknown) {
            logMessage("error", `[Viewport] Falha ao salvar apos pintar tiles: ${describeError(error)}`);
          }
        }
      } else if (tileDrag.tool !== "rect") {
        cancelHistoryCapture();
      }
      return;
    }

    // Paint drag commit
    const paintDrag = paintDragRef.current;
    if (paintDrag) {
      paintDragRef.current = null;
      if (paintDrag.paintedInDrag) {
        commitHistoryCapture();
        const { activeProjectDir: projectDir } = useEditorStore.getState();
        if (projectDir) {
          try {
            await persistActiveScene(projectDir, "Viewport", "Sprites pintados via drag.");
          } catch (error: unknown) {
            logMessage("error", `[Viewport] Falha ao salvar apos pintar: ${describeError(error)}`);
          }
        }
      } else {
        cancelHistoryCapture();
      }
      return;
    }

    // Erase drag commit — single undo entry + batch persist
    const eraseDrag = eraseDragRef.current;
    if (eraseDrag) {
      eraseDragRef.current = null;
      if (eraseDrag.erasedInDrag) {
        commitHistoryCapture();
        const { activeProjectDir: projectDir } = useEditorStore.getState();
        if (projectDir) {
          try {
            await persistActiveScene(projectDir, "Viewport", "Entidades apagadas via drag.");
          } catch (error: unknown) {
            logMessage("error", `[Viewport] Falha ao salvar apos apagar: ${describeError(error)}`);
          }
        }
      } else {
        cancelHistoryCapture();
      }
      return;
    }

    // Select drag commit (existing behavior)
    const drag = dragRef.current;
    if (!drag) return;

    dragRef.current = null;
    setIsDragging(false);
    if (drag.projectDir !== activeProjectDir || drag.scenePath !== activeScenePath) {
      cancelHistoryCapture();
      return;
    }
    if (!drag.historyCommitted) {
      cancelHistoryCapture();
      return;
    }

    const { activeProjectDir: projectDir } = useEditorStore.getState();
    if (projectDir) {
      try {
        await persistActiveScene(projectDir, "Viewport");
      } catch (error: unknown) {
        logMessage("error", `[Viewport] Falha ao salvar apos editar gizmo: ${describeError(error)}`);
      }
    }
  }

  // Finish a path outside the Canvas as well; blur/Esc/context/Undo discard only the preview.
  // No dependency array: listeners use this render's coordinate transforms and handlers.
  useEffect(() => {
    const cancel = () => { pathDragRef.current = null; setPathPreview(null); };
    const onMove = (event: MouseEvent) => {
      if (pathDragRef.current && event.target !== sceneOverlayCanvasRef.current) handleMouseMove(event);
    };
    const onUp = () => { if (pathDragRef.current) void handleMouseUp(); };
    const onKey = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (pathDragRef.current && (event.key === "Escape" || ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())))) {
        cancel();
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
        return;
      }
      const state = useEditorStore.getState();
      if (state.activeViewportTab !== "scene" || state.editorMode !== "path" || pathTool !== "edit" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target !== sceneOverlayCanvasRef.current) return;
      const owner = state.activeScene?.entities.find((entity) => entity.entity_id === state.selectedEntityId);
      const path = owner?.components.path;
      if (!owner || !path || pathBlockedReason(state.activeTarget, owner) || entityEditLock(owner.entity_id, state.activeScene?.layers,
        state.lockedEntityIdsByScene[entityLockScopeKey(state.activeProjectDir, state.activeScenePath)] ?? []).locked) return;
      const selected = activePathHandle ?? { index: 1, kind: "point" as const };
      if (event.key === "[" || event.key === "]") {
        event.preventDefault(); event.stopPropagation();
        setActivePathHandle({ index: Math.max(1, Math.min(path.points.length - 1, selected.index + (event.key === "[" ? -1 : 1))), kind: "point" });
        return;
      }
      const point = path.points[selected.index];
      if (!point) return;
      const value = selected.kind === "control" ? point.curve : point;
      if (!value) return;
      const step = event.shiftKey ? 8 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      let next: PathComponent;
      if (delta) {
        const offset = dropOffset({ x: 0, y: 0 }, value.x + delta[0]!, value.y + delta[1]!);
        next = withPoint(path, selected.index, selected.kind === "control" ? { curve: offset } : offset);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        next = selected.kind === "control" ? withPoint(path, selected.index, { curve: null }) : removePoint(path, selected.index);
      } else return;
      event.preventDefault(); event.stopPropagation();
      if (pathIssue(next) || JSON.stringify(next) === JSON.stringify(path)) return;
      state.updateEntity(owner.entity_id, { components: { path: next } });
      void persistActiveScene(state.activeProjectDir, "Viewport", "Alça do trajeto ajustada pelo teclado.").catch((error) => state.logMessage("error", String(error)));
    };
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.activeProjectDir !== previous.activeProjectDir || state.activeScenePath !== previous.activeScenePath ||
        state.sceneRevision !== previous.sceneRevision || state.selectedEntityId !== previous.selectedEntityId || state.editorMode !== previous.editorMode) cancel();
      if (state.activeProjectDir !== previous.activeProjectDir || state.activeScenePath !== previous.activeScenePath || state.selectedEntityId !== previous.selectedEntityId) setActivePathHandle(null);
    });
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
    return () => {
      unsubscribe();
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
    };
  });

  function handleMouseLeave() {
    if (priorityDrag.current) cancelPriorityDrawing();
    else if (!pathDragRef.current) void handleMouseUp();
    setSceneMousePos(null);
  }

  function handleSceneDoubleClick(event: React.MouseEvent<HTMLCanvasElement>) {
    if (tileEditing.draft) return;
    if (gameViewLight) {
      return;
    }

    const { mx, my } = canvasCoords(event);
    const guideHit = getGuideHit(mx, my);
    if (guideHit) {
      removeSceneGuide(guideHit.id);
      return;
    }

    const picked = hitTest(mx, my);
    const surface = resolvePrimaryAuthoringSurface(picked);
    if (picked && surface === "tilemap") {
      setActiveWorkspace("scene");
      setActiveViewportTab("scene");
      setSelectedEntityId(picked.entity_id);
      setActiveTilemapId(picked.entity_id);
      setEditorMode("paint");
      const brush = buildTilemapAuthoringBrush(picked);
      if (brush) {
        setActiveBrush(brush);
      }
      logMessage(
        "info",
        `[Viewport] Duplo-clique: tilemap '${getEntityDisplayName(picked)}' — modo pintura; paleta embutida no topo do stage (ou Tools > Paleta Contextual).`
      );
      return;
    }

    if (picked && surface === "artstudio") {
      openStudioEditor({ focus: { task: "character", entityId: picked.entity_id } });
      return;
    }
    if (picked && surface === "logic") {
      openStudioEditor({ focus: { task: "actions", entityId: picked.entity_id } });
    }
  }

  function handleRulerMouseDown(
    orientation: SceneGuideOrientation,
    event: React.MouseEvent<HTMLCanvasElement>
  ) {
    if (gameViewLight) {
      return;
    }

    event.preventDefault();
    startGuideDrag(orientation, event.clientX, event.clientY);
  }

  const gameStatus = !hasEmulatorSession
    ? "Carregue uma ROM para iniciar o emulador"
    : emulPaused
      ? "Emulador pausado"
      : emulatorActive
        ? "Emulador ativo"
        : emulatorLoaded
          ? "ROM carregada - aguardando emulador..."
          : "Aguardando emulador...";
  const overlayStatusLooksEmpty = Boolean(
    hwStatus &&
      hwStatus.sprite_count === 0 &&
      hwStatus.dma_used === 0 &&
      hwStatus.palette_banks_used === 0 &&
      hwStatus.bg_layers === 0 &&
      hwStatus.errors.length === 0 &&
      hwStatus.warnings.length === 0
  );
  const lastOverlay = lastOverlayHwStatusRef.current;
  const cachedOverlayStatus = lastOverlay?.sessionId === projectSessionId ? lastOverlay.status : null;
  const overlayHwStatus =
    overlayStatusLooksEmpty && cachedOverlayStatus ? cachedOverlayStatus : hwStatus ?? cachedOverlayStatus;
  const fallbackDmaBudget = activeTarget === "megadrive"
    ? megadriveDmaBudget(megadriveVideoWidth, projectFps)
    : activeTarget === "snes" ? 8192 : 0;
  const dmaBudgetBytes = overlayHwStatus?.dma_limit ?? fallbackDmaBudget;
  const dmaUsageBytes = Math.min(
    overlayHwStatus?.dma_used ?? overlayHwStatus?.vram_used ?? 0,
    dmaBudgetBytes
  );
  const dmaUsagePercent = Math.min(
    100,
    Math.round((dmaUsageBytes / Math.max(dmaBudgetBytes, 1)) * 100)
  );
  const overlayFps = presentationObservation && presentationObservation.romSha256 === emulatorRomIdentity?.sha256
    && presentationObservation.coreEpoch === useEditorStore.getState().coreEpoch
    ? (presentationObservation.frames * 1000 / presentationObservation.durationMs).toFixed(1)
    : null;
  const overlaySpriteCount = overlayHwStatus?.sprite_count ?? activeScene?.entities.filter((entity) => entity.components.sprite).length ?? 0;
  const nativeCOverlay = lastBuildArtifact?.nativeCodeRevision != null
    && lastBuildArtifact.sha256 === emulatorRomIdentity?.sha256;
  const workbenchAsset = workbenchMap && workbenchVisible ? getViewportAsset(workbenchMap.tileset) : null;
  const workbenchReferenceCount = useMemo(() => workbenchMap && workbenchAsset?.status === "loaded"
    ? countTilemapReferences(workbenchMap, Math.floor((workbenchAsset.width ?? 0) / 8),
      Math.floor((workbenchAsset.height ?? 0) / tilemapPatternHeight(workbenchMap))).size
    : undefined, [workbenchMap, workbenchAsset]);
  const sceneAssetHealth = (() => {
    if (!activeScene || (!activeProjectDir && !preparedArtwork)) {
      return summarizeSceneAssetHealth([]);
    }
    const referenced = new Set<string>();
    const fallbackByPath = new Map<string, boolean>();
    for (const entity of activeScene.entities) {
      const spriteAsset = entity.components?.sprite?.asset?.trim();
      if (spriteAsset) referenced.add(spriteAsset);
      const tilemap = entity.components?.tilemap;
      const tilemapAsset = tilemap?.tileset?.trim();
      if (tilemapAsset) {
        referenced.add(tilemapAsset);
        if (!hasCanonicalTilemapCells(tilemap)) {
          fallbackByPath.set(tilemapAsset, true);
        }
      }
    }
    for (const layer of activeScene.background_layers) {
      const layerAsset = (layer.tilemap ?? layer.tileset)?.trim();
      if (layerAsset) referenced.add(layerAsset);
    }
    const refs = [];
    for (const relativePath of referenced) {
      const absolutePath = resolveProjectAssetPath(activeProjectDir, relativePath);
      const entry = assetCacheRef.current.get(absolutePath);
      refs.push({
        relativePath,
        loadStatus: toAssetVisualLoadStatus(entry),
        legacyFallback: fallbackByPath.get(relativePath) ?? false,
        legacyFallbackDetail: DEFAULT_TILEMAP_LEGACY_FALLBACK_DETAIL,
      });
    }
    return summarizeSceneAssetHealth(refs);
  })();

  const mode = studioVideoMode(frameTarget, megadriveVideoWidth, megadriveVideoHeight);
  const targetLabel = mode.label;
  const resolution = `${mode.width}x${mode.height}`;
  const budget = sceneHardwareSummary(frameTarget, activeScene, hwStatus,
    hwValidationState === "fresh" && hwValidatedRevision === sceneRevision, Boolean(smsArt));
  const overlayInteractionBusy =
    activeViewportTab === "scene" && (isDragging || isPanning || Boolean(paintDragRef.current) || Boolean(eraseDragRef.current) || Boolean(collisionDragRef.current));
  const overlayAuthoringMode =
    activeViewportTab === "scene" &&
    (editorMode === "paint" || editorMode === "erase" || editorMode === "collision");
  const showNonCriticalSceneOverlays =
    showSceneNavigator && !gameViewLight && !overlayInteractionBusy && !overlayAuthoringMode;
  const showWorldAuthoringOverlay =
    showViewportWarnings && showWorldAuthoringStrip && !overlayInteractionBusy;

  const timelineWorkspace = studio.focus.task !== "pixels" && !!selectedSprite && (showNativePoses || importedAnimations.length > 0);
  const canvasWorkspace = activeViewportTab === "scene" ? "scene" : studio.focus.task === "pixels" ? "pixels"
    : timelineWorkspace || (studio.focus.task === "character" && adapterAnimation) ? "character" : null;
  const canvasWorkspaceSwitcher = (
    <nav className="rds-canvas-workspaces" aria-label="Bancadas de edição">
      {([
        ["scene", "Cena", "viewport-workspace-scene", null],
        ["pixels", "Pixels", "viewport-open-pixels", pixelBlock],
        ["character", "Animar", "viewport-open-animation", animationBlock],
      ] as const).map(([task, label, id, blocked]) => (
        <button key={task} type="button" data-testid={id} aria-current={canvasWorkspace === task ? "page" : undefined}
          aria-disabled={canvasWorkspace !== task && Boolean(blocked) || undefined}
          data-tool-hint={canvasWorkspace !== task && blocked ? blocked : undefined}
          title={canvasWorkspace === task ? label : blocked ?? label}
          onClick={() => { if (canvasWorkspace !== task && !blocked) switchCanvasWorkspace(task); }}>
          {label}
          {canvasWorkspace !== task && blocked ? <span className="sr-only"> — {blocked}</span> : null}
        </button>
      ))}
    </nav>
  );

  const sceneToolRail = (
    <aside className={canvasToolsDocked ? "rds-canvas-tool-rail rds-canvas-tool-rail-docked" : "rds-canvas-tool-rail"} aria-label="Ferramentas da Cena">
      {canvasWorkspaceSwitcher}
      {roundToolReason && <span id={roundReasonId} className="sr-only">{roundToolReason}</span>}
      {mapTools && workbenchMap && <TilemapToolButtons pixels={!!tileEditing.draft}
        packed={isAuthoredTilemapAtlas(workbenchMap.tileset)} blocked={mapToolBlock}
        current={tileEditing.draft ? tileEditing.tool : tilemapPlacement ? tilePaintTool : undefined}
        onChoose={chooseMapTool} />}
      <fieldset disabled={!!tileEditing.draft || tileEditing.busy} className="min-w-0 disabled:opacity-60"
        title={tileEditing.draft ? "Aplique ou feche a edição de pixels para usar as ferramentas da Cena." : undefined}>
      <div data-testid="viewport-scene-toolbar" role="group" aria-label="Editar no Canvas" className="rds-canvas-tool-buttons">
        {([
          { id: "select" as const, icon: "cursor" as IconName, label: "Selecionar (V)", activeColor: "bg-[#89b4fa]" },
          { id: "paint" as const, icon: "brush" as IconName, label: "Pintar (B)", activeColor: "bg-[#89b4fa]" },
          { id: "erase" as const, icon: "eraser" as IconName, label: "Apagar (E)", activeColor: "bg-[#89b4fa]" },
          { id: "collision" as const, icon: "collision" as IconName, label: "Colis\u00e3o (C)", activeColor: "bg-[#f38ba8]" },
        ]).filter(tool => !mapTools || (tool.id !== "paint" && tool.id !== "erase")).map((tool) => (
          <button
            key={tool.id}
            type="button"
            data-studio-command={tool.id === "collision" ? "collision" : undefined} data-testid={`viewport-tool-${tool.id}`}
            aria-disabled={tool.id !== "select" && !!roundToolReason || undefined}
            aria-describedby={tool.id !== "select" && roundToolReason ? roundReasonId : undefined}
            aria-label={tool.label}
            aria-pressed={!tileEditing.draft && editorMode === tool.id}
            onClick={() => { if (!roundToolReason || tool.id === "select") setEditorMode(tool.id); }}
            className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-[10px] font-semibold transition-all ${
              editorMode === tool.id
                ? `${tool.activeColor} text-[#11111b]`
                : "text-[#7f849c] hover:bg-[#313244] hover:text-[#cdd6f4]"
            }`}
            data-tool-hint={tool.id !== "select" && roundToolReason || tool.label}
            title={tool.id !== "select" && roundToolReason || tool.label}
          >
            <Icon name={tool.icon} size={18} /><span>{tool.label}</span>
          </button>
        ))}
        <button
          type="button"
          data-testid="viewport-move-object"
          aria-pressed={moveScope === "entity"}
          onClick={() => { setRoundMotionOpen(false); setMoveScope("entity"); setMoveGlobalCollisionMap(false); setEditorMode("select"); }}
          className={`rounded border px-2 py-1 text-[10px] font-semibold ${moveScope === "entity" ? "border-[#89b4fa] text-[#89b4fa]" : "border-[#313244] text-[#a6adc8]"}`}
          title="Selecionar: arrastar move somente o objeto; espaço+arraste ou botão central move a vista"
        >
          Mover objeto
        </button>
        <button
          type="button"
          data-testid="viewport-move-layer"
          aria-pressed={smsArt ? movingRoundBand : moveScope === "layer"}
          disabled={smsArt ? !roundMotionAvailable : !compositionMembers}
          onClick={() => {
            if (smsArt) setRoundMotionOpen(open => !open);
            else setMoveScope("layer");
            setEditorMode("select");
          }}
          className={`rounded border px-2 py-1 text-[10px] font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${moveScope === "layer" ? "border-[#fab387] text-[#fab387]" : "border-[#313244] text-[#a6adc8]"}`}
          title={smsArt
            ? roundMotionAvailable ? "Editar a rolagem da faixa distante do porto."
              : roundMotion ? "Selecione o cenário para mover a faixa de paralaxe." : "A receita fixa a composição e a rolagem."
            : compositionMembers
            ? `Arrastar um objeto da camada ${compositionLayer?.name} move os ${compositionMembers.length} objetos dessa camada`
            : "Selecione uma camada visível, desbloqueada e com objetos no painel Camadas"}
        >
          {smsArt ? "Mover faixa" : "Mover camada"}{!smsArt && compositionMembers ? ` (${compositionMembers.length})` : ""}
        </button>
        {moveScope === "layer" && (
          <button
            type="button"
            data-testid="viewport-move-collision"
            aria-pressed={moveGlobalCollisionMap}
            disabled={!activeScene?.collision_map}
            onClick={() => setMoveGlobalCollisionMap((current) => !current)}
            className={`rounded border px-2 py-1 text-[10px] font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${moveGlobalCollisionMap ? "border-[#f38ba8] text-[#f38ba8]" : "border-[#313244] text-[#a6adc8]"}`}
            title="Opcional: mover TODO o mapa de colisão global junto da camada. Grade alinhada; movimento recusado se cortar células sólidas."
          >
            Mapa global {moveGlobalCollisionMap ? "incluído" : "separado"}
          </button>
        )}
        {templateCompositionBaseline ? (
          <button type="button" data-testid="viewport-template-restore" onClick={previewTemplateComposition} className="rounded border border-[#a6e3a1]/50 px-2 py-1 text-[10px] font-semibold text-[#a6e3a1]" title="Prévia das posições originais do Reference Platformer sem sobrescrever suas edições">
            Restaurar template…
          </button>
        ) : null}
      </div>
      <CanvasAuthoringBar vertical contextTarget={sceneToolOptions} transformTools={{
        openPixels: pixelBlock ? undefined : () => switchCanvasWorkspace("pixels"),
        openAnimation: showNativePoses ? () => switchCanvasWorkspace("character") : undefined,
      }} onRoundPalette={smsArt ? () => { setActiveWorkspace("artstudio"); setActiveViewportTab("artstudio"); } : undefined} pathTool={pathTool} onPathToolChange={(tool) => { cancelPriorityDrawing(); pathDragRef.current = null; setPathPreview(null); setPathTool(tool); }}
        onDrawPriorityRegion={(high) => {
          setSceneProbeArmed(false);
          setSceneProbe(null);
          setPriorityBrush({ scope: priorityScope, high });
          sceneOverlayCanvasRef.current?.focus();
        }}
        choosingPoint={sceneProbeArmed} onInspectPoint={activeScene ? () => {
          cancelPriorityDrawing();
          if (sceneProbeArmed) setSceneProbeArmed(false);
          else inspectScenePoint(sceneMousePos ?? { x: sceneWorld.centerX, y: sceneWorld.centerY });
        } : undefined} />
      </fieldset>
    </aside>
  );

  return (
    <div className="flex h-full flex-col bg-[#1e1e2e]">
      {templateCompositionPreview && activeViewportTab === "scene" ? (
        <Dialog
          open
          title="Restaurar posições do template"
          description="A prévia altera somente a posição das entidades originais que ainda existem. Arte, lógica, propriedades, entidades criadas, camadas e mapa de colisão permanecem como estão. Uma entrada de Desfazer reverte a ação."
          onClose={() => setTemplateCompositionPreview(null)}
          testId="viewport-template-preview"
          overlayClassName="!z-[130]"
          className="max-w-lg"
        >
          <p data-testid="viewport-template-preview-count" className="text-xs font-semibold">{templateCompositionPreview.changes.length} posição(ões) a restaurar · {templateCompositionPreview.missing.length} entidade(s) original(is) ausente(s)</p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
            {templateCompositionPreview.changes.map((change) => (
              <li key={change.id}>{change.id}: ({change.from.x}, {change.from.y}) → ({change.to.x}, {change.to.y})</li>
            ))}
          </ul>
          {templateCompositionPreview.missing.length > 0 ? <p className="mt-2 text-xs">Entidades removidas não serão recriadas: {templateCompositionPreview.missing.join(", ")}.</p> : null}
          <div className="mt-4 flex justify-end gap-2">
            <Button size="sm" data-testid="viewport-template-cancel" onClick={() => setTemplateCompositionPreview(null)}>Cancelar</Button>
            <Button size="sm" variant="primary" data-testid="viewport-template-apply" disabled={templateCompositionPreview.changes.length === 0} onClick={applyTemplateComposition}>Restaurar posições</Button>
          </div>
        </Dialog>
      ) : null}
      {denseStackPicker && activeViewportTab === "scene" ? (
        <div
          data-testid="viewport-dense-stack-picker"
          className="fixed z-[120] max-h-[min(70vh,420px)] w-[min(22rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-[#89b4fa]/40 bg-[#11111b]/98 p-2 text-[11px] shadow-2xl backdrop-blur-md"
          style={{
            left: Math.min(
              typeof window !== "undefined" ? window.innerWidth - 280 : 12,
              Math.max(12, denseStackPicker.clientX - 8)
            ),
            top: Math.min(
              typeof window !== "undefined" ? window.innerHeight - 120 : 12,
              denseStackPicker.clientY + 12
            ),
          }}
        >
          <p className="border-b border-[#313244] px-1 pb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#89b4fa]">
            Entidades sob o ponteiro ({denseStackFiltered.length}/{denseStackPicker.stack.length})
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {(
              [
                ["all", "Todas"],
                ["sprite", "Sprites"],
                ["tilemap", "Tilemaps"],
                ["camera", "Cameras"],
                ["imported", "Importadas"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setDenseStackFilter(value);
                  setDenseStackPickerIndex(0);
                }}
                className={`rounded border px-1.5 py-0.5 text-[9px] transition-colors ${
                  denseStackFilter === value
                    ? "border-[#89b4fa]/70 bg-[#89b4fa]/15 text-[#89b4fa]"
                    : "border-[#313244] bg-[#181825] text-[#a6adc8] hover:border-[#89b4fa]/50"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setDenseStackSpotlight((current) => !current)}
              className={`rounded border px-1.5 py-0.5 text-[9px] transition-colors ${
                denseStackSpotlight
                  ? "border-[#f9e2af]/70 bg-[#f9e2af]/15 text-[#f9e2af]"
                  : "border-[#313244] bg-[#181825] text-[#a6adc8] hover:border-[#f9e2af]/50"
              }`}
              title="Escurece o resto da cena para focar o preview atual da pilha."
            >
              Spotlight {denseStackSpotlight ? "ON" : "OFF"}
            </button>
          </div>
          <ul className="mt-2 flex flex-col gap-1" role="listbox" aria-label="Entidades sob o ponteiro">
            {denseStackFiltered.map((ent, index) => {
              const ctx = resolveImportedEntityContext(ent);
              const isActive = index === denseStackPickerIndex;
              return (
                <li key={ent.entity_id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => {
                      setDenseStackPickerIndex(index);
                      setDenseStackPreviewEntityId(ent.entity_id);
                    }}
                    onFocus={() => {
                      setDenseStackPickerIndex(index);
                      setDenseStackPreviewEntityId(ent.entity_id);
                    }}
                    onClick={() => {
                      selectDenseStackEntity(ent);
                    }}
                    className={`flex w-full flex-col items-start rounded border px-2 py-1.5 text-left transition-colors ${
                      isActive
                        ? "border-[#89b4fa] bg-[#1e1e2e] ring-1 ring-[#89b4fa]/35"
                        : "border-[#313244] bg-[#181825] hover:border-[#89b4fa]/60 hover:bg-[#1e1e2e]"
                    }`}
                  >
                    <span className="font-semibold text-[#cdd6f4]">
                      {index + 1}. {getEntityDisplayName(ent)}
                    </span>
                    <span className="font-mono text-[9px] text-[#6c7086]">{ent.entity_id}</span>
                    {ctx.badgeLabel ? (
                      <span className="mt-0.5 rounded bg-[#313244]/80 px-1.5 py-0.5 text-[8px] text-[#a6adc8]">
                        {ctx.badgeLabel}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          {denseStackFiltered.length === 0 ? (
            <p className="mt-2 rounded border border-[#313244] bg-[#181825] px-2 py-1 text-[9px] text-[#6c7086]">
              Nenhuma entidade para o filtro atual. Troque o filtro para ver a pilha completa.
            </p>
          ) : null}
          {denseStackFiltered[denseStackPickerIndex] ? (
            <div className="mt-2 flex flex-wrap gap-1 border-t border-[#313244] px-1 pt-2">
              <button
                type="button"
                data-testid="viewport-dense-stack-focus-preview"
                onClick={() => selectDenseStackEntity(denseStackFiltered[denseStackPickerIndex], { focus: true })}
                className="rounded border border-[#89b4fa]/40 bg-[#89b4fa]/10 px-2 py-1 text-[9px] font-semibold text-[#89b4fa] hover:bg-[#89b4fa]/20"
              >
                Selecionar + foco
              </button>
              <button
                type="button"
                data-testid="viewport-dense-stack-solo-preview"
                onClick={() =>
                  selectDenseStackEntity(denseStackFiltered[denseStackPickerIndex], { focus: true, solo: true })
                }
                className="rounded border border-[#f9e2af]/40 bg-[#f9e2af]/10 px-2 py-1 text-[9px] font-semibold text-[#f9e2af] hover:bg-[#f9e2af]/20"
              >
                Isolar alvo
              </button>
            </div>
          ) : null}
          <p className="mt-2 border-t border-[#313244] px-1 pt-2 text-[9px] text-[#6c7086]">
            ↑/↓ navega · Enter seleciona · Esc fecha · Alt+clique ainda cicla sem abrir a lista.
          </p>
        </div>
      ) : null}
      {(showWorkspaceTabs || activeViewportTab === "game") && (
        <div className="flex items-center justify-between border-b border-[#313244] bg-[#181825] pr-3">
          {showWorkspaceTabs ? (
            <Tabs
              tabs={VIEWPORT_TABS}
              activeTab={activeViewportTab}
              onTabChange={setActiveViewportTab}
              className="flex-1 border-b-0"
            />
          ) : (
            <div className="min-h-8 flex-1" />
          )}
          {activeViewportTab === "game" && (
            <button
              type="button"
              onClick={() => setShowPerformanceOverlay((current) => !current)}
              className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                showPerformanceOverlay
                  ? "border-[#89b4fa] bg-[#89b4fa]/15 text-[#89b4fa]"
                  : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
              }`}
              title="Alternar métricas de desempenho do Teste"
            >
              Métricas {showPerformanceOverlay ? "ON" : "OFF"}
            </button>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#11111b]">
        <div
          className={`min-h-0 flex-1 overflow-hidden bg-[#11111b] ${
            activeViewportTab === "logic" || activeViewportTab === "retrofx" || activeViewportTab === "artstudio"
              ? "flex"
              : "flex flex-col"
          }`}
        >
          {activeViewportTab === "scene" && (
            <div className="flex flex-1 min-h-0 min-w-0">
            {canvasToolsHost ? (
              <>
                {!canvasToolsDocked && <div ref={mountInlineSceneTools} className="contents" />}
                {createPortal(sceneToolRail, canvasToolsHost)}
              </>
            ) : sceneToolRail}
            <div className="min-h-0 min-w-0 flex flex-1 flex-col">
              <div className="rds-canvas-command-row">
              <button type="button" onClick={() => setShowSaveJourney(true)} disabled={!hasEmulatorSession}
                data-testid="viewport-save-journey-open" title="Abrir os salvamentos persistentes da ROM carregada"
                className="rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-2 py-1 text-[10px] font-semibold text-[#a6e3a1] hover:bg-[#a6e3a1]/20 disabled:cursor-not-allowed disabled:opacity-40">
                Salvamentos
              </button>
              {editorMode === "collision" && (
                <div role="group" aria-label="Valor da colisão" className="flex items-center gap-1">
                  <button type="button" data-testid="viewport-collision-solid" aria-pressed={collisionPaintValue === 1 && materialBrush === undefined} onClick={() => { setMaterialBrush(undefined); setCollisionPaintValue(1); }} className={`rounded border px-2 py-1 text-[10px] font-semibold ${collisionPaintValue === 1 ? "border-[#f38ba8] text-[#f38ba8]" : "border-[#313244] text-[#a6adc8]"}`}>Sólido</button>
                  <button type="button" data-testid="viewport-collision-free" aria-pressed={collisionPaintValue === 0 && materialBrush === undefined} onClick={() => { setMaterialBrush(undefined); setCollisionPaintValue(0); }} className={`rounded border px-2 py-1 text-[10px] font-semibold ${collisionPaintValue === 0 ? "border-[#a6e3a1] text-[#a6e3a1]" : "border-[#313244] text-[#a6adc8]"}`}>Livre</button>
                </div>
              )}
              {editorMode === "collision" && activeTarget === "megadrive" && activeScene?.collision_map && (
                <button type="button" data-testid="viewport-material-brush" aria-expanded={showMaterialBrush}
                  className="rounded border border-[#313244] px-2 py-1 text-[10px] font-semibold"
                  onClick={() => { setShowMaterialBrush(!showMaterialBrush); setMaterialBrush(undefined); }}>Materiais</button>
              )}
                {editorMode === "select" && showNativePoses ? <PoseDurationField testId="canvas-pose-duration" canvas /> : null}
            {activeProjectDir && activeScene && !gameViewLight && !smsArt && <>
              <LevelSizeControl key={sceneViewKey} blocked={tileEditing.busy || tileEditing.dirty}
                getAsset={getViewportAsset} onExpanded={id => {
                  expandedMap.current = true;
                  tileEditing.close();
                  setActiveTilemapId(id);
                  setSelectedEntityId(id);
                  setShowTilemaps(true);
                  setShowCameraOverlay(true);
                  setEditorMode("select");
                  setShowSceneNavigator(true);
                }} />
              {(sceneWidth > sceneFrameWidth || sceneHeight > sceneFrameHeight) && <>
                <button type="button" className="rds-authoring-button" data-testid="level-overview"
                  onClick={resetSceneView}>Ver fase · {sceneWidth} × {sceneHeight}</button>
                <button type="button" className="rds-authoring-button" data-testid="level-minimap-toggle"
                  aria-pressed={showSceneNavigator} onClick={() => setShowSceneNavigator(!showSceneNavigator)}>Minimapa</button>
              </>}
            </>}
            {activeProjectDir && activeScene && !gameViewLight && !smsArt && <NewTilemapControl
              key={`${projectSessionId}:${activeScenePath}`}
              blocked={activeTarget !== "megadrive" ? "Criação de mapas indexados disponível para Mega Drive."
                : tileEditing.busy || tileEditing.dirty ? "Finalize a edição de pixels antes de criar outro mapa." : undefined}
              onCreated={(id, tileset) => {
                tileEditing.close();
                setActiveTilemapId(id);
                setShowTilemaps(true);
                setShowTilemapGrid(true);
                if (tileset) {
                  useEditorStore.getState().activateTilemapTool(id, "pencil", { tileIndex: 1 });
                  setTilePaletteOpen(true);
                } else {
                  setEditorMode("select");
                  setNewTilemapId(id);
                }
              }} />}
              </div>
              <div role="group" aria-label="Visibilidade na prévia da Cena" className="rds-canvas-visibility">
                {visibility.options.map(({ id, label, hint }) => {
                  const visible = id === "sprites" ? showSprites : !hiddenSceneGroups[id];
                  return <button key={id} type="button" data-testid={`viewport-show-${id}`} title={hint ?? `Mostrar ${label}`}
                    aria-pressed={visible}
                    onClick={() => {
                      if (id === "sprites") setShowSprites((current) => !current);
                      else setHiddenSceneGroups((current) => ({ ...current, [id]: !current[id] }));
                    }}>
                    <Icon name={visible ? "eye" : "eye-off"} size={15} />{label}
                  </button>;
                })}
                <button type="button" className="rds-diagnostics-toggle" data-testid="viewport-view-options"
                  aria-controls="scene-diagnostics" aria-expanded={sceneDiagnosticsOpen}
                  onClick={() => setSceneDiagnosticsOpen((open) => !open)}>
                  <Icon name="studio-debug" size={16} />Diagnóstico
                </button>
              </div>
              {movingRoundBand && roundMotion?.controls}
              <div ref={setSceneToolOptions} />
            {drawingPriority ? <div role="status" className="flex shrink-0 items-center gap-2 px-3 text-[11px] text-[#a6adc8]">
              Arraste no tilemap para marcar prioridade {priorityBrush.high ? "alta" : "baixa"}.
              <button type="button" className="rounded border border-[#45475a] px-1 focus-visible:outline focus-visible:outline-[#89b4fa]" onClick={cancelPriorityDrawing}>Cancelar</button>
            </div> : null}
            {editorMode === "path" ? <p role="status" aria-live="polite" className="shrink-0 px-3 text-[11px] text-[#a6adc8]">{activePathHandle ? `${activePathHandle.kind === "control" ? "Controle da curva" : "Ponto"} ${activePathHandle.index}` : "Alça inicial: ponto 1"} · colchetes escolhem ponto · setas movem · Shift: 8 px</p> : null}
            {workbenchVisible && workbenchEntity && workbenchMap && <TilemapWorkbench
              name={getEntityDisplayName(workbenchEntity)} map={workbenchMap} editing={tileEditing}
              tileIndex={activeBrush?.kind === "tile" && activeBrush.assetPath === workbenchMap.tileset ? activeBrush.tileIndex : undefined}
              referenceCount={workbenchReferenceCount} grid={showTilemapGrid} zoom={viewportZoom} libraryOpen={tileLibraryVisible && !tileEditing.draft}
              blocked={tilePixelBlock} positioning={tilemapPlacement}
              onLibrary={() => setTilePaletteOpen(!tileLibraryVisible)} onGrid={() => setShowTilemapGrid(!showTilemapGrid)}
              onPosition={startTilePlacement} onEdit={startTilePixelMode} onFocus={focusActiveTilemapEntity} onZoom={setViewportZoom}
              onClose={() => { tileEditing.close(); setEditorMode("select"); setActiveTilemapId(null); setDismissedTilemap(workbenchId ?? null); }} />}
            <ViewportDiagnostics name="scene" open={sceneDiagnosticsOpen} panel={<>
              <h2 className="rds-diagnostics-title">Diagnóstico da Cena</h2>
      <ScenePointInspector probe={sceneProbe} onClose={() => setSceneProbe(null)} onRead={inspectScenePoint} onOpen={openScenePointOrigin}
        onPick={() => {
          setSceneProbe(null);
          setSceneProbeArmed(true);
          window.requestAnimationFrame(() => sceneOverlayCanvasRef.current?.focus());
        }} />
              <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
              <button
                type="button"
                onClick={() => setGridSnap((current) => !current)}
                aria-pressed={gridSnap}
                className={`rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
                  gridSnap
                    ? "border border-[#94e2d5] bg-[#94e2d5]/15 text-[#94e2d5]"
                    : "border border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Snap ao grid 8px (G)"
              >
                Ajustar à grade (G)
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((current) => !current)}
                aria-pressed={showGrid}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  showGrid
                    ? "border-[#89b4fa] bg-[#89b4fa]/15 text-[#89b4fa]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Mostrar grid principal"
              >
                Grade
              </button>
              <button
                type="button"
                onClick={() => setShowSubGrid((current) => !current)}
                aria-pressed={showSubGrid}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  showSubGrid
                    ? "border-[#89b4fa] bg-[#89b4fa]/15 text-[#89b4fa]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Mostrar sub-grid"
              >
                Subgrade
              </button>
              <button
                type="button"
                onClick={() => setGuideSnap((current) => !current)}
                aria-pressed={guideSnap}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  guideSnap
                    ? "border-[#94e2d5] bg-[#94e2d5]/15 text-[#94e2d5]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Encaixar nas guias"
              >
                Guias magnéticas
              </button>
              {activeScene && sceneGuideStorageKey && !gameViewLight ? (
                <SceneGuideControls key={sceneGuideStorageKey} guides={sceneGuides} bounds={guideBounds}
                  onApply={saveSceneGuide} onRemove={removeSceneGuide} />
              ) : null}
              <button
                type="button"
                onClick={() => setShowTilemaps((current) => !current)}
                aria-pressed={showTilemaps}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  showTilemaps
                    ? "border-[#94e2d5] bg-[#94e2d5]/15 text-[#94e2d5]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Mostrar tilemaps"
              >
                Tilemaps
              </button>
              <button
                type="button"
                onClick={() => setShowCollisionOverlay((current) => !current)}
                aria-pressed={showCollisionOverlay}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  showCollisionOverlay
                    ? "border-[#f38ba8] bg-[#f38ba8]/15 text-[#f38ba8]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title={
                  activeScene?.collision_map
                    ? `Overlay de colisão (${activeScene.collision_map.width}×${activeScene.collision_map.height} tiles importados/cena)`
                    : "Mostrar overlay de colisao (sem collision_map na cena)"
                }
              >
                Colisões
              </button>
              {([
                ["Cam", showCameraOverlay, setShowCameraOverlay, "Mostrar camera e janela MD"],
                ["Bnd", showEntityBounds, setShowEntityBounds, "Mostrar bounds das entidades"],
                ["Lbl", showEntityLabels, setEntityLabelPreference, "Mostrar todos os nomes das entidades"],
                ["Stg", showStagingOverlay, setShowStagingOverlay, "Mostrar staging importado"],
                ["Warn", showViewportWarnings, setShowViewportWarnings, "Mostrar avisos de autoria no viewport"],
                ["Nav", showSceneNavigator, setShowSceneNavigator, "Mostrar navegador do mundo"],
                ["Key", showKeyColor, setShowKeyColor, "Mostrar cor-chave magenta para debug"],
                ["Dock", showCommandDock, setShowCommandDock, "Mostrar dock do objeto selecionado"],
              ] as const).map(([label, active, setter, title]) => (
                <button
                  key={label}
                  type="button"
                  data-testid={`viewport-toggle-${label.toLowerCase()}`}
                  onClick={() => setter(!active)}
                  aria-pressed={active}
                  className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                    active
                      ? "border-[#89dceb] bg-[#89dceb]/15 text-[#89dceb]"
                      : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                  }`}
                  title={title}
                >
                  {title.replace(/^Mostrar /, "")}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setGameViewLight((current) => !current)}
                aria-pressed={gameViewLight}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  gameViewLight
                    ? "border-[#f9e2af] bg-[#f9e2af]/15 text-[#f9e2af]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Game View Light"
              >
                Prévia sem guias
              </button>
              </div>
              {activeScene && !smsArt && !gameViewLight ? (
                <SceneAttentionPanel assets={{ missing: sceneAssetHealth.missing, failed: sceneAssetHealth.failed }} />
              ) : null}
            </>}>
            <div className="flex min-h-0 flex-1">
            {editorMode === "collision" && activeTarget === "megadrive" && showMaterialBrush && activeScene?.collision_map && (
              <MaterialBrushPanel dock={materialDock} map={activeScene.collision_map} entities={activeScene.entities}
                brush={materialBrush} onBrush={setMaterialBrush}
                onSave={(material) => {
                  const map = useEditorStore.getState().activeScene?.collision_map;
                  if (!map) return;
                  const materials = map.materials ?? [];
                  beginHistoryCapture();
                  setCollisionMap({ ...map, materials: materials.some((item) => item.name === material.name)
                    ? materials.map((item) => item.name === material.name ? material : item) : [...materials, material] });
                  commitHistoryCapture();
                }}
                onCell={(index) => {
                  beginHistoryCapture();
                  updateCollisionMap(index, 1, materialBrush);
                  commitHistoryCapture();
                }} />
            )}
            {/* Área de canvas com overflow para mais espaço */}
            <div
              ref={sceneStageRef}
              className="relative min-w-0 flex-1 overflow-hidden min-h-0"
              onPointerDownCapture={() => { if (autoFitRef.current) autoFitRef.current.touched = true; }}
              onWheel={handleSceneStageWheel}
              data-testid="viewport-scene-stage"
            >
            {showSgdkOnboarding && (
              <div
                data-testid="viewport-sgdk-onboarding"
                className="absolute left-1/2 top-4 z-10 -translate-x-1/2 flex max-w-[420px] items-start gap-2 rounded border border-[#fab387]/40 bg-[#fab387]/10 px-3 py-2"
              >
                <div className="flex-1">
                  <p className="text-[10px] font-semibold text-[#fab387]">
                    {sgdkOnboarding.title}
                  </p>
                  <p className="mt-1 text-[10px] leading-relaxed text-[#a6adc8]">
                    {sgdkOnboarding.body}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSgdkOnboardingDismissed(true);
                    localStorage.setItem("rds:sgdk-onboarding-dismissed", "1");
                  }}
                  className="shrink-0 rounded border border-[#fab387]/40 px-2 py-0.5 text-[10px] font-semibold text-[#fab387] transition-colors hover:bg-[#fab387]/20"
                >
                  Entendi
                </button>
              </div>
            )}
            <div
              className="absolute left-1/2 top-1/2"
              style={{
                transform: `translate(calc(-50% + ${viewportPan.x}px), calc(-50% + ${viewportPan.y}px))`,
                width: sceneScaleWidth + sceneChromeOffset,
                height: sceneScaleHeight + sceneChromeOffset,
              }}
            >
              {!gameViewLight && showCameraOverlay && (
                <div
                  className="absolute left-0 top-0 border border-[#313244] bg-[#181825]"
                  style={{ width: SCENE_RULER_SIZE, height: SCENE_RULER_SIZE }}
                />
              )}
              {!gameViewLight && (
                <canvas
                  ref={sceneRulerTopRef}
                  data-testid="viewport-scene-ruler-top"
                  width={sceneScaleWidth}
                  height={SCENE_RULER_SIZE}
                  onMouseDown={(event) => handleRulerMouseDown("vertical", event)}
                  className="absolute border border-[#313244]"
                  style={{
                    left: SCENE_RULER_SIZE,
                    top: 0,
                    width: sceneScaleWidth,
                    height: SCENE_RULER_SIZE,
                    cursor: "col-resize",
                  }}
                />
              )}
              {!gameViewLight && (
                <canvas
                  ref={sceneRulerLeftRef}
                  data-testid="viewport-scene-ruler-left"
                  width={SCENE_RULER_SIZE}
                  height={sceneScaleHeight}
                  onMouseDown={(event) => handleRulerMouseDown("horizontal", event)}
                  className="absolute border border-[#313244]"
                  style={{
                    left: 0,
                    top: SCENE_RULER_SIZE,
                    width: SCENE_RULER_SIZE,
                    height: sceneScaleHeight,
                    cursor: "row-resize",
                  }}
                />
              )}
              <canvas
                ref={sceneCanvasRef}
                data-testid="viewport-scene-canvas"
                width={sceneWidth}
                height={sceneHeight * sceneFieldScale}
                className={`absolute border border-[#45475a] ${backdropVisible ? "" : "rds-canvas-transparent"}`}
                style={{
                  // Transparent source tiles must keep a neutral stage surface
                  // even when the surrounding application uses a light theme.
                  backgroundColor: backdropVisible ? "#060816" : undefined,
                  imageRendering: "pixelated",
                  left: sceneChromeOffset,
                  top: sceneChromeOffset,
                  width: sceneScaleWidth,
                  height: sceneScaleHeight,
                }}
                title="Clique para selecionar. Arraste para mover. Espaço+arraste ou botão do meio: pan. Ctrl+Scroll: zoom."
              />
              {workbenchVisible && showTilemapGrid && workbenchEntity && workbenchMap && (
                <div aria-hidden="true" data-testid="viewport-tilemap-grid"
                  className="pointer-events-none absolute border border-[#a6e3a1]/50"
                  style={{
                    left: sceneChromeOffset + worldToSceneCanvasX(workbenchEntity.transform.x),
                    top: sceneChromeOffset + worldToSceneCanvasY(workbenchEntity.transform.y),
                    width: scaleSceneDimension(workbenchMap.map_width * 8),
                    height: scaleSceneDimension(workbenchMap.map_height * 8),
                    backgroundImage: "linear-gradient(to right, rgb(166 227 161 / 0.26) 1px, transparent 1px), linear-gradient(to bottom, rgb(166 227 161 / 0.26) 1px, transparent 1px)",
                    backgroundSize: [8 * viewportZoom + "px", 8 * viewportZoom + "px"].join(" "),
                  }} />
              )}
              {workbenchVisible && workbenchEntity && workbenchMap && tileEditing.selection !== null && (
                <div aria-hidden="true" data-testid="viewport-map-cell" className="pointer-events-none absolute"
                  style={{
                    left: sceneChromeOffset + worldToSceneCanvasX(workbenchEntity.transform.x + tileEditing.selection % workbenchMap.map_width * 8),
                    top: sceneChromeOffset + worldToSceneCanvasY(workbenchEntity.transform.y + Math.floor(tileEditing.selection / workbenchMap.map_width) * 8),
                    width: scaleSceneDimension(8), height: scaleSceneDimension(8),
                    outline: "1px solid var(--rds-focus-ring)", boxShadow: "0 0 0 2px #0009",
                  }} />
              )}
              <canvas
                ref={sceneOverlayCanvasRef}
                tabIndex={0}
                aria-label={movingRoundBand ? "Canvas de autoria. Arraste ou use as setas para mover a faixa distante."
                  : "Canvas de autoria. Em Trajeto, setas ajustam a alça; colchetes escolhem ponto; Shift usa 8 pixels; Esc cancela."}
                data-testid="viewport-scene-overlay"
                data-world-min-x={sceneWorldMinX}
                data-world-min-y={sceneWorldMinY}
                data-world-width={sceneWidth}
                data-world-height={sceneHeight}
                width={sceneScaleWidth}
                height={sceneScaleHeight}
                onPointerDown={(event) => {
                  if (movingRoundBand && event.button === 0 && !spacePressed) {
                    roundDrag.current = { id: event.pointerId, x: event.clientX };
                    event.currentTarget.setPointerCapture(event.pointerId);
                    event.currentTarget.focus();
                    event.preventDefault();
                    return;
                  }
                  if (editorMode === "collision" && !drawingPriority && !gameViewLight && !sceneProbeArmed
                      && ((event.button === 0 && !spacePressed) || event.button === 2)) {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }
                }}
                onLostPointerCapture={() => {
                  roundDrag.current = null;
                  if (collisionDragRef.current) void handleMouseUp();
                }}
                onPointerUp={event => {
                  const drag = roundDrag.current;
                  if (!drag || drag.id !== event.pointerId) return;
                  roundDrag.current = null;
                  if (movingRoundBand) roundMotion?.move(Math.round((event.clientX - drag.x) / viewportZoom));
                }}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseLeave}
                onDoubleClick={handleSceneDoubleClick}
                onKeyDown={(event) => {
                  if (tileEditing.draft && (event.ctrlKey || event.metaKey) && /^(z|y)$/i.test(event.key)) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key.toLowerCase() === "y" || event.shiftKey) tileEditing.redo();
                    else tileEditing.undo();
                    return;
                  }
                  if (workbenchVisible && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey
                    && (event.code === "Digit1" || event.code === "Digit2")) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.code === "Digit1") startTilePlacement();
                    else startTilePixelMode();
                    return;
                  }
                  if (tileEditing.draft && event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!tileEditing.dirty) tileEditing.close();
                    return;
                  }
                  if (movingRoundBand && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
                    event.preventDefault();
                    roundMotion?.move(event.key === "ArrowLeft" ? -1 : 1);
                    return;
                  }
                  if (smsArt && selectedEntity?.components.sprite && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
                    event.preventDefault();
                    const step = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 8 : 1);
                    updateEntity(selectedEntity.entity_id, { transform: { x: selectedEntity.transform.x + step, y: 0 } });
                    return;
                  }
                  if (drawingPriority && event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelPriorityDrawing();
                  }
                  if (sceneProbeArmed && event.key === "Escape") {
                    event.stopPropagation();
                    setSceneProbeArmed(false);
                  }
                }}
                onContextMenu={(event) => event.preventDefault()}
                className="absolute"
                style={{
                  left: sceneChromeOffset,
                  top: sceneChromeOffset,
                  width: sceneScaleWidth,
                  height: sceneScaleHeight,
                  cursor: sceneProbeArmed || tileEditing.draft || (tilemapPlacement && tilePaintTool === "picker") ? "crosshair" : isPanning
                    ? "grabbing"
                    : isDragging
                      ? "grabbing"
                      : gameViewLight
                        ? "grab"
                        : editorMode === "paint"
                          ? activeBrush
                            ? "copy"
                            : "not-allowed"
                          : editorMode === "erase"
                            ? "pointer"
                            : spacePressed
                              ? "grab"
                              : "crosshair",
                }}
                title="Cena: selecionar/arrastar. Espaco+arraste ou botao do meio = pan. Shift+clique com pilha = lista. Alt+clique = proxima sobreposicao. Duplo-clique: guia remove | tilemap pintura | grafo abre Logic. Ctrl+scroll = zoom."
              />
              {drawingPriority && priorityPreview && selectedEntity ? <div
                data-testid="priority-region-canvas-preview"
                className="pointer-events-none absolute border border-dashed border-[#89b4fa] bg-[#89b4fa]/25"
                style={{
                  left: sceneChromeOffset + (selectedEntity.transform.x + priorityPreview.x * 8 - sceneWorldMinX) * sceneScaleWidth / sceneWidth,
                  top: sceneChromeOffset + (selectedEntity.transform.y + priorityPreview.y * 8 - sceneWorldMinY) * sceneScaleHeight / sceneHeight,
                  width: priorityPreview.width * 8 * sceneScaleWidth / sceneWidth,
                  height: priorityPreview.height * 8 * sceneScaleHeight / sceneHeight,
                }} /> : null}
              {!gameViewLight && (
                <div
                  className="pointer-events-none absolute border-2 border-[#f9e2af]/80 bg-[#f9e2af]/8"
                  style={{
                    left: cameraWindowRect.left,
                    top: cameraWindowRect.top,
                    width: cameraWindowRect.width,
                    height: cameraWindowRect.height,
                  }}
                  title="Janela visivel Mega Drive (320x224)"
                />
              )}
              {!gameViewLight && hudBandInfo?.rows ? (
                <div
                  data-testid="viewport-hud-band"
                  data-rows={`${hudBandInfo.rows[0]}-${hudBandInfo.rows[1]}`}
                  className="pointer-events-none absolute border-y border-dashed border-[#f5c2e7]/80 bg-[#f5c2e7]/10"
                  style={{
                    left: cameraWindowRect.left,
                    top: cameraWindowRect.top + hudBandInfo.rows[0] * 8 * viewportZoom,
                    width: cameraWindowRect.width,
                    height: (hudBandInfo.rows[1] - hudBandInfo.rows[0] + 1) * 8 * viewportZoom,
                  }}
                  title="Faixa fixa do texto da interface (plano WINDOW): acompanha a tela, não o mundo; o plano A fica coberto nessas linhas"
                >
                  <span className="absolute right-1 top-0 text-[8px] text-[#f5c2e7]">HUD fixo · plano A coberto</span>
                </div>
              ) : null}
              {shortcutHint && (
                <div
                  key={shortcutHint.key}
                  className="pointer-events-none absolute left-1/2 top-1/2 z-20 flex flex-col items-center gap-1 rounded-xl border border-white/20 bg-black/55 px-5 py-3 backdrop-blur-sm"
                  style={{ animation: "rds-hint-fade-in 0.18s ease-out both" }}
                >
                  <span className="text-[11px] font-semibold tracking-wide text-white/90">
                    {shortcutHint.label}
                  </span>
                  <kbd className="rounded bg-white/15 px-2 py-0.5 font-mono text-[10px] text-white/50">
                    {shortcutHint.key.toUpperCase()}
                  </kbd>
                </div>
              )}
              {showNonCriticalSceneOverlays ? (
                <div className="pointer-events-none absolute left-2 top-2 z-20 rounded border border-[#313244] bg-[#11111b]/85 px-2 py-1 text-[9px] text-[#a6adc8]">
                  <p className="font-semibold text-[#cdd6f4]">
                    Janela {targetLabel}: {sceneFrameWidth}x{sceneFrameHeight}
                  </p>
                  <p>
                    Mundo: {sceneWidth}x{sceneHeight} px
                  </p>
                  <p>
                    Tilemap:{" "}
                    {sceneWorld.tilemapWorldSize
                      ? `${sceneWorld.tilemapWorldSize.width}x${sceneWorld.tilemapWorldSize.height}`
                      : "n/a"}
                  </p>
                  <p>
                    Collision:{" "}
                    {sceneWorld.collisionWorldSize
                      ? `${sceneWorld.collisionWorldSize.width}x${sceneWorld.collisionWorldSize.height}`
                      : "n/a"}
                  </p>
                </div>
              ) : null}
              {overlayInteractionBusy || overlayAuthoringMode ? (
                <div
                  data-testid="viewport-overlay-lane-status"
                  className="pointer-events-none absolute left-2 top-2 z-20 rounded border border-[#313244] bg-[#11111b]/88 px-2 py-1 text-[9px] font-semibold text-[#94e2d5]"
                >
                  Overlays essenciais
                </div>
              ) : null}
              {selectedEntity && showCommandDock ? (
                <div
                  data-testid="viewport-creator-command-dock"
                  className="absolute right-2 top-2 z-20 max-w-[340px] rounded border border-[#313244] bg-[#11111b]/94 px-3 py-2 text-[9px] text-[#a6adc8] shadow-lg"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-[#89b4fa]">
                        Mesa de composicao
                      </p>
                      <p className="truncate text-[11px] font-semibold text-[#cdd6f4]">
                        {creatorWorkflow.selectedLabel}
                      </p>
                      <p className="truncate font-mono text-[#6c7086]">
                        {selectedEntity.entity_id} · {creatorWorkflow.selectedBoundsLabel}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col gap-1">
                      <button
                        type="button"
                        onClick={focusSelectedEntity}
                        className="rounded border border-[#313244] bg-[#181825] px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#cdd6f4] transition-colors hover:border-[#89b4fa] hover:text-[#89b4fa]"
                      >
                        Centralizar
                      </button>
                      <button
                        type="button"
                        onClick={toggleSelectedEntitySolo}
                        className={`rounded border px-2 py-1 text-[8px] font-semibold uppercase tracking-wide transition-colors ${
                          soloEntityId === selectedEntity.entity_id
                            ? "border-[#f9e2af] bg-[#f9e2af]/15 text-[#f9e2af]"
                            : "border-[#313244] bg-[#181825] text-[#cdd6f4] hover:border-[#f9e2af] hover:text-[#f9e2af]"
                        }`}
                      >
                        {soloEntityId === selectedEntity.entity_id ? "Solo on" : "Solo"}
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 grid gap-1 rounded border border-[#313244] bg-[#0b1020]/70 p-2 font-mono text-[8px] text-[#94a3b8]">
                    <span>{creatorWorkflow.frameLabel}</span>
                    <span>{creatorWorkflow.worldLabel}</span>
                    <span>{creatorWorkflow.cameraLabel}</span>
                    <span className="font-sans text-[9px] text-[#6c7086]">
                      {creatorWorkflow.editableRegionLabel}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {selectedImportedContext?.roleLabel ? (
                      <span className="rounded-full border border-[#89b4fa]/35 bg-[#89b4fa]/10 px-2 py-0.5 text-[#89b4fa]">
                        {selectedImportedContext.roleLabel}
                      </span>
                    ) : null}
                    {selectedImportedContext?.positionLabel ? (
                      <span
                        className={`rounded-full border px-2 py-0.5 ${
                          selectedImportedContext.positionMode === "donor"
                            ? "border-[#a6e3a1]/40 bg-[#a6e3a1]/10 text-[#a6e3a1]"
                            : selectedImportedContext.positionMode === "staging"
                              ? "border-[#fab387]/40 bg-[#fab387]/10 text-[#fab387]"
                              : "border-[#89b4fa]/40 bg-[#89b4fa]/10 text-[#89b4fa]"
                        }`}
                        title={selectedImportedContext.positionDetail ?? undefined}
                      >
                        {selectedImportedContext.positionLabel}
                      </span>
                    ) : null}
                    {selectedEntitySourceRefs.length > 0 ? (
                      <span className="rounded-full border border-[#f9e2af]/35 bg-[#f9e2af]/10 px-2 py-0.5 text-[#f9e2af]">
                        {creatorWorkflow.sourceCountLabel}
                      </span>
                    ) : null}
                    <span className="rounded-full border border-[#313244] bg-[#181825] px-2 py-0.5 text-[#a6adc8]">
                      {creatorWorkflow.soloLabel}
                    </span>
                  </div>
                  {selectedImportedContext?.summary ? (
                    <p className="mt-2 leading-relaxed text-[#94a3b8]">
                      {selectedImportedContext.summary}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selectedEntity.components.tilemap ? (
                      <button
                        type="button"
                        onClick={openSelectedEntityTilemap}
                        className="rounded border border-[#94e2d5]/35 bg-[#94e2d5]/10 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#94e2d5] transition-colors hover:bg-[#94e2d5]/20"
                      >
                        Tilemap
                      </button>
                    ) : null}
                    {entityHasLogicWorkspace(selectedEntity) ? (
                      <button
                        type="button"
                        onClick={openSelectedEntityLogic}
                        className="rounded border border-[#89b4fa]/35 bg-[#89b4fa]/10 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#89b4fa] transition-colors hover:bg-[#89b4fa]/20"
                      >
                        Objeto -&gt; Logica
                      </button>
                    ) : null}
                    {selectedEntity.components.sprite ? (
                      <button
                        type="button"
                        onClick={openSelectedEntityArt}
                        className="rounded border border-[#a6e3a1]/35 bg-[#a6e3a1]/10 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#a6e3a1] transition-colors hover:bg-[#a6e3a1]/20"
                      >
                        Objeto -&gt; Art
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void openSelectedEntityPrimarySource()}
                      disabled={selectedEntitySourceRefs.length === 0}
                      className="rounded border border-[#f9e2af]/35 bg-[#f9e2af]/10 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#f9e2af] transition-colors hover:bg-[#f9e2af]/20 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Fonte real
                    </button>
                  </div>
                </div>
              ) : null}
              {showWorldAuthoringOverlay ? (
                <div
                  data-testid="viewport-world-authoring-strip"
                  className="pointer-events-auto absolute left-2 top-24 z-20 max-w-[280px] rounded border border-[#fab387]/45 bg-[#11111b]/95 px-2 py-2 text-[9px] text-[#cdd6f4] shadow-lg"
                >
                  <p className="font-semibold text-[#fab387]">Autoria: mundo vs janela MD</p>
                  <p className="mt-1 leading-relaxed text-[#a6adc8]">
                    O mundo util ou o mapa de colisao excede a area visivel ({sceneFrameWidth}×{sceneFrameHeight}).
                    Use as acoes abaixo em vez de depender apenas de avisos no log de hardware.
                  </p>
                  {collisionAuthoringWarnings.length > 0 ? (
                    <ul className="mt-1 list-inside list-disc font-mono text-[8px] text-[#94e2d5]/90">
                      {collisionAuthoringWarnings.map((w) => (
                        <li key={w} className="truncate" title={w}>
                          {w}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="mt-2 flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => void focusCollisionMapCenter()}
                      className="rounded border border-[#89b4fa]/40 bg-[#89b4fa]/15 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#89b4fa] hover:bg-[#89b4fa]/25"
                    >
                      Centro colisao
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditorMode("collision");
                        logMessage("info", "[Viewport] Modo colisao ativado (ferramenta de autoria).");
                      }}
                      className="rounded border border-[#f38ba8]/40 bg-[#f38ba8]/12 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#f38ba8] hover:bg-[#f38ba8]/22"
                    >
                      Modo colisao
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClampViewportToWorld(false);
                        logMessage("info", "[Viewport] Clamp ao mundo desligado — pan livre para navegar fora da moldura.");
                      }}
                      className="rounded border border-[#a6e3a1]/35 bg-[#a6e3a1]/10 px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#a6e3a1] hover:bg-[#a6e3a1]/18"
                    >
                      Pan livre
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClampViewportToWorld(true);
                        logMessage("info", "[Viewport] Clamp ao mundo ligado.");
                      }}
                      className="rounded border border-[#313244] bg-[#181825] px-2 py-1 text-[8px] font-semibold uppercase tracking-wide text-[#cdd6f4] hover:border-[#45475a]"
                    >
                      Clamp on
                    </button>
                  </div>
                </div>
              ) : null}
              {showNonCriticalSceneOverlays ? (
                <div className="absolute bottom-2 right-2 z-20 rounded border border-[#313244] bg-[#11111b]/92 p-2 text-[9px] text-[#a6adc8] shadow-lg">
                <div className="mb-1 flex items-center justify-between gap-1">
                  <strong className="text-xs">Minimapa</strong>
                  <button type="button" aria-label="Fechar minimapa" className="h-6 w-6 text-sm" onClick={() => setShowSceneNavigator(false)}>×</button>
                </div>
                <button
                  type="button" data-testid="level-minimap"
                  aria-label="Ampliar e centralizar no ponto da fase"
                  onClick={(event) => {
                    const target = event.currentTarget.getBoundingClientRect();
                    const ratioX = event.detail === 0 ? .5 : (event.clientX - target.left) / Math.max(target.width, 1);
                    const ratioY = event.detail === 0 ? .5 : (event.clientY - target.top) / Math.max(target.height, 1);
                    const worldX = sceneWorld.bounds.minX + ratioX * sceneWorld.worldWidth;
                    const worldY = sceneWorld.bounds.minY + ratioY * sceneWorld.worldHeight;
                    const zoom = Math.max(viewportZoom, Math.min(3, (sceneStageSize.width - 24) / sceneFrameWidth, (sceneStageSize.height - 24) / sceneFrameHeight));
                    setViewportZoom(zoom);
                    focusWorldPoint(worldX, worldY, zoom);
                  }}
                  className="relative block overflow-hidden rounded border border-[#313244] bg-[#0b1020]"
                  style={{ width: Math.min(184, 120 * sceneWidth / sceneHeight), aspectRatio: sceneWidth / sceneHeight }}
                  title="Mapa de navegacao: clique para centrar o pan no ponto. Moldura azul = area visivel no stage; amarelo = janela MD/camera quando definida."
                >
                  {activeScene && activeProjectDir && <svg className="absolute inset-0 h-full w-full" aria-hidden="true"
                    viewBox={`${sceneWorld.bounds.minX} ${sceneWorld.bounds.minY} ${sceneWidth} ${sceneHeight}`}>
                    <SceneArtwork scene={activeScene} project={activeProjectDir} target={frameTarget} />
                  </svg>}
                  <div className="absolute inset-0 border border-[#6c7086]/40" />
                  {visibleWorldRect ? (
                    <div
                      className="absolute border border-[#89b4fa] bg-[#89b4fa]/20"
                      style={{
                        left: `${((visibleWorldRect.x - sceneWorld.bounds.minX) / Math.max(sceneWorld.worldWidth, 1)) * 100}%`,
                        top: `${((visibleWorldRect.y - sceneWorld.bounds.minY) / Math.max(sceneWorld.worldHeight, 1)) * 100}%`,
                        width: `${(visibleWorldRect.width / Math.max(sceneWorld.worldWidth, 1)) * 100}%`,
                        height: `${(visibleWorldRect.height / Math.max(sceneWorld.worldHeight, 1)) * 100}%`,
                      }}
                    />
                  ) : null}
                  {sceneWorld.camera ? (
                    <div
                      className="absolute border border-[#f9e2af]/80"
                      style={{
                        left: `${((sceneWorld.camera.x - sceneWorld.bounds.minX) / Math.max(sceneWorld.worldWidth, 1)) * 100}%`,
                        top: `${((sceneWorld.camera.y - sceneWorld.bounds.minY) / Math.max(sceneWorld.worldHeight, 1)) * 100}%`,
                        width: `${(sceneWorld.camera.width / Math.max(sceneWorld.worldWidth, 1)) * 100}%`,
                        height: `${(sceneWorld.camera.height / Math.max(sceneWorld.worldHeight, 1)) * 100}%`,
                      }}
                    />
                  ) : null}
                </button>
                <p className="mt-1 text-[10px]">Clique para navegar</p>
                <p className="mt-1 text-[#6c7086]">
                  Denso: {sceneDensityStatus.spriteCount} sprites | max stack {sceneDensityStatus.maxStack}
                </p>
                </div>
              ) : null}
            </div>
            {activeScene &&
              activeScene.entities.length === 0 &&
              activeScene.background_layers.length === 0 && (
                <div className="absolute left-1/2 top-1/2 z-10 max-w-[340px] -translate-x-1/2 -translate-y-1/2 rounded border border-[#89b4fa]/30 bg-[#89b4fa]/8 px-3 py-2 text-center text-[10px] leading-relaxed text-[#89b4fa]">
                  <p className="font-semibold">
                    {sceneContext.isImportedProject ? "Cena importada sem alvo visual pronto" : "Cena vazia"}
                  </p>
                  <p className="mt-1">
                    Use <span className="font-semibold">Hierarchy &gt; Sprite Inicial</span> ou{" "}
                    <span className="font-semibold">Tools &gt; Asset Browser &gt; Instanciar</span>{" "}
                    para comecar a montar a cena.
                  </p>
                </div>
              )}
            {activeScene && sceneAssetHealth.referenced > 0 && (
              <span
                data-testid="viewport-asset-health-summary"
                data-ready={sceneAssetHealth.ready}
                data-referenced={sceneAssetHealth.referenced}
                data-failed={sceneAssetHealth.failed}
                data-missing={sceneAssetHealth.missing}
                data-loading={sceneAssetHealth.loading}
                className="sr-only"
              >
                {sceneAssetHealth.compactSummary}
              </span>
            )}
            {attentionFocus ? (
              <button
                type="button"
                data-testid="viewport-attention-clear"
                onClick={() => setAttentionFocus(null)}
                className="absolute bottom-8 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#fab387]/60 bg-[#11111b]/95 px-3 py-1 text-[10px] text-[#fab387]"
              >
                Mostrando só {attentionFocus.entityIds.length} objeto(s) com problema — mostrar tudo
              </button>
            ) : null}
            {/* Shown only when something needs attention, so it never covers a healthy scene. */}
            {activeScene &&
              sceneAssetHealth.referenced > 0 &&
              (sceneAssetHealth.failed > 0 || sceneAssetHealth.missing > 0) && (
                <SceneAssetHealthBadge health={sceneAssetHealth} />
              )}
            </div>
            {workbenchVisible && tileLibraryVisible && !tileEditing.draft && activeProjectDir && workbenchMap && workbenchId ? (
              <aside aria-label="Biblioteca de tiles" className="w-[min(30%,15rem)] min-w-32 shrink-0 overflow-y-auto border-l border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)]">
                <TilePalette projectDir={activeProjectDir} tilesetAbsolutePath={resolveProjectAssetPath(activeProjectDir, workbenchMap.tileset)}
                  tilesetRelativePath={workbenchMap.tileset} tileSize={8} tilemapEntityId={workbenchId} />
              </aside>
            ) : null}
            </div>
            </ViewportDiagnostics>
            <div className={compactTools ? "sr-only" : "min-w-0 shrink-0 truncate border-t border-[#313244] bg-[#181825] px-2 py-1"}>
            <span className="select-none text-[10px] text-[#6c7086]">
              {activeScene
                ? `${activeScene.entities.length} entidade(s) | ${activeScene.background_layers.length} layer(s) | ${sceneGuides.length} guia(s) | ${gridSnap ? "snap 8px" : "snap livre"} | ${showGrid ? "grid on" : "grid off"}${
                    gameViewLight
                      ? " | Game View Light"
                      : editorMode === "paint"
                      ? ` | Pintar${activeBrush ? ` (${activeBrush.id})` : " — selecione um brush"}`
                      : editorMode === "erase"
                        ? " | Apagar — clique/arraste para remover"
                        : editorMode === "collision"
                          ? ` | Colisão — clique: ${collisionPaintValue === 1 ? "sólido" : "livre"} · botão direito: livre · Esc: sair`
                          : smsArt ? " | Arraste o lutador na horizontal ou use as setas"
                          : ` | arraste para mover${selectedEntityId && !selectedEntityId.startsWith("layer::") ? " / handles para resize" : ""}`
                  }`
                : "Abra um projeto para visualizar a cena"}
            </span>
            </div>
            <div role="group" aria-label="Enquadramento e zoom" className="rds-viewport-framing">
              <button
                type="button"
                onClick={focusSelectedEntity}
                disabled={!selectedEntity}
                className="rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-[10px] font-semibold text-[#cdd6f4] transition-colors hover:border-[#89b4fa] hover:text-[#89b4fa] disabled:cursor-not-allowed disabled:opacity-40"
                title="Centralizar entidade selecionada"
              >
                Foco
              </button>
              <button
                type="button"
                data-testid="viewport-entity-solo-toggle"
                aria-pressed={Boolean(selectedEntity && soloEntityId === selectedEntity.entity_id)}
                onClick={toggleSelectedEntitySolo}
                disabled={!selectedEntity}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  selectedEntity && soloEntityId === selectedEntity.entity_id
                    ? "border-[#f9e2af] bg-[#f9e2af]/15 text-[#f9e2af]"
                    : "border-[#313244] bg-[#11111b] text-[#a6adc8] hover:border-[#f9e2af] hover:text-[#f9e2af]"
                }`}
                title="Isolar visualmente a entidade selecionada sem alterar a cena"
              >
                Solo
              </button>
              {soloEntityId ? (
                <span
                  data-testid="viewport-isolation-chip"
                  role="status"
                  className="inline-flex items-center gap-1 rounded border border-[#f9e2af]/60 px-2 py-0.5 text-[10px] font-semibold text-[#f9e2af]"
                >
                  Atenuado · isolamento: {(() => { const e = activeScene?.entities.find((c) => c.entity_id === soloEntityId); return e ? getEntityDisplayName(e) : soloEntityId; })()}
                  <button
                    type="button"
                    data-testid="viewport-isolation-exit"
                    onClick={() => setSoloEntityId(null)}
                    aria-label="Sair do isolamento (Esc)"
                    title="Sair do isolamento (Esc) — não altera a cena"
                    className="rounded px-1 hover:bg-[#313244] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#89b4fa]"
                  >
                    ×
                  </button>
                </span>
              ) : null}
              <button
                type="button"
                onClick={centerViewportOnCamera}
                className="rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-[10px] font-semibold text-[#f9e2af] transition-colors hover:border-[#f9e2af]"
                title="Enquadrar a janela do jogador no editor"
              >
                Enquadrar câmera
              </button>
              <CameraConfigurator entityId={sceneWorld.camera?.entityId} />
              <button
                type="button"
                onClick={resetSceneView}
                data-testid="viewport-fit-scene"
                className="rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-[10px] font-semibold text-[#a6adc8] transition-colors hover:text-[#cdd6f4]"
                title="Resetar vista (zoom + pan)"
              >
                Enquadrar cena
              </button>
              <button
                type="button"
                onClick={() => setClampViewportToWorld((current) => !current)}
                aria-pressed={clampViewportToWorld}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition-colors ${
                  clampViewportToWorld
                    ? "border-[#a6e3a1]/40 bg-[#a6e3a1]/10 text-[#a6e3a1]"
                    : "border-[#313244] bg-[#11111b] text-[#6c7086] hover:text-[#a6adc8]"
                }`}
                title="Travar pan nos limites do mundo"
              >
                Clamp
              </button>
              {sceneDensityStatus.shouldSuggestStaging ? (
                <button
                  type="button"
                  onClick={applyAuthoringStagingLayout}
                  className="rounded border border-[#fab387]/35 bg-[#fab387]/10 px-2 py-1 text-[10px] font-semibold text-[#fab387] transition-colors hover:bg-[#fab387]/20"
                  title="Distribuir cena densa em staging de autoria sem perder auditabilidade"
                >
                  Normalizar Cena
                </button>
              ) : null}
              <span
                className="hidden max-w-[10rem] truncate text-[9px] text-[#6c7086] xl:inline"
                title="Shift+clique na pilha abre lista; Alt+clique cicla"
              >
                Shift=lista · Alt=ciclo
              </span>
              <div className="mx-1 w-px bg-[#313244] self-stretch" />
              <button
                type="button"
                onClick={() => setViewportZoom(Math.max(ZOOM_MIN, viewportZoom - ZOOM_STEP))}
                data-testid="viewport-zoom-out"
                aria-label="Diminuir zoom"
                className="rounded border border-[#313244] bg-[#11111b] px-1.5 py-0.5 text-[10px] font-semibold text-[#6c7086] transition-colors hover:text-[#a6adc8] disabled:opacity-30"
                disabled={viewportZoom <= ZOOM_MIN}
                data-tool-hint="Diminuir zoom (Ctrl+-)" title="Diminuir zoom (Ctrl+-)"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => resetViewportZoom()}
                data-testid="viewport-zoom-reset"
                aria-label="Restaurar zoom"
                className="min-w-[40px] rounded border border-[#313244] bg-[#11111b] px-1.5 py-0.5 text-center text-[10px] font-semibold text-[#6c7086] transition-colors hover:text-[#a6adc8]"
                data-tool-hint="Restaurar zoom (Ctrl+0)" title="Restaurar zoom (Ctrl+0)"
              >
                {Math.round(viewportZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setViewportZoom(Math.min(ZOOM_MAX, viewportZoom + ZOOM_STEP))}
                data-testid="viewport-zoom-in"
                aria-label="Aumentar zoom"
                className="rounded border border-[#313244] bg-[#11111b] px-1.5 py-0.5 text-[10px] font-semibold text-[#6c7086] transition-colors hover:text-[#a6adc8] disabled:opacity-30"
                disabled={viewportZoom >= ZOOM_MAX}
                data-tool-hint="Aumentar zoom (Ctrl+=)" title="Aumentar zoom (Ctrl+=)"
              >
                +
              </button>
            </div>
            </div>
          </div>
        )}

        {activeViewportTab === "game" && (
          <div className="flex min-h-0 flex-1 flex-col gap-2">
            {adapterTest && <div data-testid="viewport-adapter-test" className="max-h-[45%] shrink-0 overflow-auto">{adapterTest}</div>}
            {assetHotReloadNotice && (
              <div
                data-testid="viewport-asset-hot-reload"
                className="mx-auto rounded border border-[#f9e2af]/40 bg-[#f9e2af]/10 px-3 py-1 text-[10px] font-semibold text-[#f9e2af]"
              >
                Assets alterados no disco. {assetHotReloadNotice}
              </div>
            )}
            <div className="rds-canvas-command-row">
              <div ref={setRuntimeToolbar} />
              <button type="button" data-testid="viewport-game-diagnostics-toggle" className="rds-diagnostics-toggle"
                aria-controls="game-diagnostics" aria-expanded={gameDiagnosticsOpen} onClick={() => setGameDiagnosticsOpen((open) => !open)}>
                <Icon name="studio-debug" size={16} />Diagnóstico
              </button>
              <span className="text-[10px] text-[var(--rds-text-secondary)]">{gameFrameSize.width}×{gameFrameSize.height} · {gameViewportScale}×</span>
            </div>
                {showPerformanceOverlay && (
                  <div
                    data-testid="viewport-performance-overlay"
                    data-native-c={nativeCOverlay}
                    className="flex flex-wrap gap-x-3 px-2 text-[10px] text-[var(--rds-text-secondary)]"
                  >
                    <span>FPS apresentação {overlayFps ?? "indisponível"} (janela ≥1 s)</span>
                    <span>Sprites {nativeCOverlay ? "indisponíveis (C)" : overlaySpriteCount}</span>
                    <span>DMA est. {nativeCOverlay ? "indisponível (C)" : `${Math.round(dmaUsageBytes / 1024)}KB / ${Math.round(dmaBudgetBytes / 1024)}KB (${dmaUsagePercent}%)`}</span>
                  </div>
                )}
            <ViewportDiagnostics name="game" open={gameDiagnosticsOpen} panel={<>
              <h2 className="rds-diagnostics-title">Diagnóstico do Teste</h2>
              <div ref={setRuntimeDiagnostics} />
                <TestAdjustPanel paused={emulPaused} renderedFrames={renderedFrameCount} />
                {activeTarget === "megadrive" && <MdRomHardwarePanel key={coreEpoch ?? "idle"} />}
                {activeScene?.entities.filter(entity => entity.components.hud).map(entity =>
                  <section key={entity.entity_id} className="mt-1 rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)] p-2 text-xs text-[var(--rds-text-primary)]">
                    <strong>{getEntityDisplayName(entity)}</strong>
                    <HudExtremes entity={entity} testId={"test-extremes-" + entity.entity_id} idPrefix={"test-hud-" + entity.entity_id} />
                  </section>)}
              <MotionTracePanel screen={canvasRef.current} renderedFrames={renderedFrameCount} paused={emulPaused} />
            </>}>
            <div
              ref={gameViewportStageRef}
              className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-2xl border border-[#313244] bg-[radial-gradient(circle_at_top,#111827,#05070f_72%)] p-3"
            >
              <div
                className="relative inline-block"
                data-testid="viewport-game-stage"
                style={{
                  width: gameFrameSize.width * gameViewportScale,
                  height: gameDisplayHeight * gameViewportScale,
                }}
              >
                <canvas
                  ref={canvasRef}
                  width={MD_WIDTH}
                  height={MD_HEIGHT}
                  data-testid="viewport-game-canvas"
                  className="border border-[#45475a] bg-black shadow-[0_16px_40px_rgba(0,0,0,0.35)]"
                  style={{
                    imageRendering: "pixelated",
                    width: gameFrameSize.width * gameViewportScale,
                    height: gameDisplayHeight * gameViewportScale,
                  }}
                  tabIndex={0}
                />
                <RuntimeInspectOverlay
                  canvas={canvasRef.current}
                  renderedFrames={renderedFrameCount}
                  paused={emulPaused}
                  toolbarTarget={runtimeToolbar}
                  diagnosticsTarget={runtimeDiagnostics}
                  diagnosticsOpen={gameDiagnosticsOpen}
                  onInspect={() => setGameDiagnosticsOpen(true)}
                />
              </div>
            </div>
            </ViewportDiagnostics>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <div role="group" aria-label="Controlar a ROM carregada" className="rds-command-group">
              <button
                type="button"
                onClick={() => handlePause()}
                disabled={!hasEmulatorSession || emulPaused}
                data-testid="viewport-pause" aria-label="Pausar" aria-keyshortcuts="F8" data-tool-hint="Pausar a ROM carregada (F8 no jogo)"
                className="rounded border border-[#fab387]/40 bg-[#fab387]/10 px-2 py-1 text-[10px] font-semibold text-[#fab387] transition-colors hover:bg-[#fab387]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="pause" size={16} />
              </button>
              {rexCopyRun && emulatorRomIdentity?.path === rexCopyRun.copyPath ? (
                <button
                  type="button"
                  data-testid="viewport-return-original-rom"
                  title="Reverter a execução para a ROM original (intocada), pelo mesmo carregador"
                  onClick={() => {
                    const run = useEditorStore.getState().rexCopyRun;
                    if (!run) return;
                    useEditorStore.getState().setRexCopyRun(null);
                    useEditorStore.getState().requestEmulatorLaunch(run.originalPath, "ROM original");
                  }}
                  className="rounded border border-[#f9e2af]/40 bg-[#f9e2af]/10 px-2 py-1 text-[10px] font-semibold text-[#f9e2af]"
                >
                  Voltar à ROM original
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => handleResume()}
                disabled={!hasEmulatorSession || !emulPaused}
                data-testid="viewport-resume" aria-label="Retomar" aria-keyshortcuts="F8" data-tool-hint="Retomar a ROM carregada (F8 no jogo)"
                className="rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-2 py-1 text-[10px] font-semibold text-[#a6e3a1] transition-colors hover:bg-[#a6e3a1]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="play" size={16} />
              </button>
              <button
                type="button"
                onClick={() => void handleStepFrame()}
                disabled={!hasEmulatorSession || !emulPaused || stepBusy}
                data-testid="viewport-step-frame" aria-keyshortcuts="F10" data-tool-hint="Avançar um quadro (F10 no jogo pausado)"
                className="inline-flex items-center gap-1 rounded border border-[#f9e2af]/40 bg-[#f9e2af]/10 px-2 py-1 text-[10px] font-semibold text-[#f9e2af] transition-colors hover:bg-[#f9e2af]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="next-frame" size={13} />
                {stepBusy ? "Avançando…" : "1 quadro"}
              </button>
              {stopSessionButton}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveState()}
                disabled={!hasEmulatorSession || saveStateBusy}
                data-testid="viewport-save-state"
                className="inline-flex items-center gap-1 rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-2 py-1 text-[10px] font-semibold text-[#a6e3a1] transition-colors hover:bg-[#a6e3a1]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="save" size={13} />
                {saveStateBusy ? "Salvando..." : "Salvar state"}
              </button>
              <button type="button" onClick={() => setShowSaveJourney(true)} disabled={!hasEmulatorSession}
                data-testid="viewport-save-journey-open-game" title="Histórico persistente por ROM e core"
                className="inline-flex items-center gap-1 rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-2 py-1 text-[10px] font-semibold text-[#a6e3a1] hover:bg-[#a6e3a1]/20 disabled:cursor-not-allowed disabled:opacity-40">
                <Icon name="clock" size={13} />
                Histórico
              </button>
              <button
                type="button"
                onClick={() => void handleLoadState()}
                disabled={!hasEmulatorSession || loadStateBusy}
                data-testid="viewport-load-state"
                className="inline-flex items-center gap-1 rounded border border-[#89b4fa]/40 bg-[#89b4fa]/10 px-2 py-1 text-[10px] font-semibold text-[#89b4fa] transition-colors hover:bg-[#89b4fa]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="folder" size={13} />
                {loadStateBusy ? "Carregando..." : "Carregar state"}
              </button>
              <button
                type="button"
                onClick={() => void handleRewind()}
                disabled={!hasEmulatorSession || !emulPaused || rewindBusy}
                data-testid="viewport-rewind"
                className="inline-flex items-center gap-1 rounded border border-[#f38ba8]/40 bg-[#f38ba8]/10 px-2 py-1 text-[10px] font-semibold text-[#f38ba8] transition-colors hover:bg-[#f38ba8]/20 disabled:cursor-not-allowed disabled:opacity-40"
                title="Recuar snapshots automáticos do emulador (atalho: R)"
              >
                <Icon name="rewind" size={13} />
                {rewindBusy ? "Rewind..." : "Rewind"}
              </button>
              <button
                type="button"
                onClick={() => void handleStartRecording()}
                disabled={!hasEmulatorSession || recordBusy || replayRecording}
                data-testid="viewport-replay-record"
                className="inline-flex items-center gap-1 rounded border border-[#94e2d5]/40 bg-[#94e2d5]/10 px-2 py-1 text-[10px] font-semibold text-[#94e2d5] transition-colors hover:bg-[#94e2d5]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="record" size={13} />
                {recordBusy && !replayRecording ? "Record..." : "Record"}
              </button>
              <button
                type="button"
                onClick={() => void handleStopRecording()}
                disabled={!hasEmulatorSession || recordBusy || !replayRecording || !activeProjectDir}
                data-testid="viewport-replay-stop"
                className="inline-flex items-center gap-1 rounded border border-[#f38ba8]/40 bg-[#f38ba8]/10 px-2 py-1 text-[10px] font-semibold text-[#f38ba8] transition-colors hover:bg-[#f38ba8]/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="square" size={13} />
                {recordBusy && replayRecording ? "Stop..." : "Stop"}
              </button>
              <button
                type="button"
                onClick={() => void handlePlayReplay()}
                disabled={!hasEmulatorSession || playReplayBusy || replayRecording || !lastReplayPath || !emulPaused}
                data-testid="viewport-replay-play"
                className="inline-flex items-center gap-1 rounded border border-[#89dceb]/40 bg-[#89dceb]/10 px-2 py-1 text-[10px] font-semibold text-[#89dceb] transition-colors hover:bg-[#89dceb]/20 disabled:cursor-not-allowed disabled:opacity-40"
                title="Reproduzir o ultimo replay salvo com o estado inicial gravado"
              >
                <Icon name="play" size={13} />
                {playReplayBusy ? "Play..." : "Play Replay"}
              </button>
              <button
                type="button"
                onClick={() => setAudioMuted((current) => !current)}
                data-testid="viewport-audio-mute"
                className="inline-flex items-center gap-1 rounded border border-[#cba6f7]/40 bg-[#cba6f7]/10 px-2 py-1 text-[10px] font-semibold text-[#cba6f7] transition-colors hover:bg-[#cba6f7]/20"
              >
                <Icon name={audioMuted ? "sound-off" : "sound"} size={13} />
                {audioMuted ? "Ativar audio" : "Mutar audio"}
              </button>
            </div>
            <div className="flex items-center gap-4 select-none text-[10px] text-[#6c7086]">
              <span
                data-testid="viewport-game-status"
                className={emulPaused || emulatorActive ? "text-[#a6e3a1]" : "text-[#45475a]"}
              >
                {gameStatus}
              </span>
              {replayRecording && <span className="text-[#94e2d5]">REC ativo</span>}
              {lastReplayPath && !replayRecording && (
                <span className="max-w-64 truncate text-[#89dceb]" title={lastReplayPath}>
                  Replay pronto
                </span>
              )}
              <span>Z=A | X=B | C=C | Enter=Start | Setas=D-Pad | R=Rewind (pausado)</span>
            </div>
            <div
              data-testid="viewport-emulator-identity"
              data-rom-path={emulatorRomIdentity?.path ?? ""}
              data-rom-sha256={emulatorRomIdentity?.sha256 ?? ""}
              data-rom-size={emulatorRomIdentity?.size ?? 0}
              data-core-label={emulatorRomIdentity?.coreLabel ?? ""}
              data-core-path={emulatorRomIdentity?.corePath ?? ""}
              data-rendered-frames={renderedFrameCount}
              data-last-input-request-seq={lastJoypadRequest?.seq ?? 0}
              data-last-input-ack-seq={lastJoypadAck?.seq ?? 0}
              className="break-all rounded border border-[#313244] bg-[#0b1020] px-2 py-1 font-mono text-[9px] text-[#94a3b8]"
            >
              {emulatorRomIdentity
                ? `${emulatorRomIdentity.sourceLabel} · ROM ${emulatorRomIdentity.sha256} · ${emulatorRomIdentity.size} bytes · ${emulatorRomIdentity.coreLabel} · frames renderizados ${renderedFrameCount} · input ACK ${lastJoypadAck?.seq ?? 0}`
                : "Identidade da ROM ainda não observada"}
            </div>
          </div>
        )}

        {activeViewportTab === "logic" && (
          !nativeCProject && (activeProjectDir || adapterCode) ? (
            <Suspense fallback={<WorkspaceViewportFallback label="Carregando Lógica..." />}>
              <LogicAuthoringWorkspace showNativePoses={showNativePoses} code={adapterCode} />
            </Suspense>
          ) : (
          <div className="flex h-full w-full flex-col">
            {nativeCProject && activeProjectDir ? (
              <div role="tablist" aria-label="Origem da lógica" className="flex shrink-0 items-center gap-1 border-b border-[#313244] bg-[#11111b] px-2 py-1 text-[11px]">
                {(
                  [
                    ["code", "Código do jogo (C)", "O comportamento real deste jogo, organizado por arquivo e máquina de estado"],
                    ["nodes", "Nodes do Studio", "Lógica visual das entidades da cena do Studio"],
                  ] as const
                ).map(([mode, label, hint]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    data-testid={`logic-source-${mode}`}
                    aria-selected={logicSource === mode}
                    title={hint}
                    onClick={() => setLogicSource(mode)}
                    className={`rounded px-2 py-0.5 ${logicSource === mode ? "bg-[#1e3a5f] font-semibold text-white" : "text-[#93c5fd] hover:bg-[#1e293b]"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="relative min-h-0 flex-1">
              {nativeCProject && activeProjectDir && logicSource === "code" ? (
                <Suspense fallback={<WorkspaceViewportFallback label="Carregando código..." />}>
                  <GameCodeLogic projectDir={activeProjectDir} />
                </Suspense>
              ) : (
                <Suspense fallback={<WorkspaceViewportFallback label="Carregando Logic..." />}>
                  <NodeGraphEditor />
                </Suspense>
              )}
            </div>
          </div>
          )
        )}

        {activeViewportTab === "retrofx" && (
          <div className="h-full w-full">
            <Suspense fallback={<WorkspaceViewportFallback label="Carregando RetroFX..." />}>
              <RetroFXDesigner round={adapterFx} />
            </Suspense>
          </div>
        )}

        {activeViewportTab === "artstudio" && (
          <div className="flex h-full min-w-0 w-full">
            {timelineWorkspace && selectedEntity ? (
              <>
                <aside className="rds-canvas-tool-rail rds-canvas-tool-rail-compact">{canvasWorkspaceSwitcher}</aside>
                <div className="h-full min-w-0 flex-1">
                  <Suspense fallback={<WorkspaceViewportFallback label="Carregando Personagem..." />}>
                    <CharacterTimelinePanel key={selectedEntity.entity_id} entity={selectedEntity} authored={showNativePoses} onAnimateInScene={onAnimateInScene} />
                  </Suspense>
                </div>
              </>
            ) : (
              <Suspense fallback={<WorkspaceViewportFallback label="Carregando ArtStudio..." />}>
                <ArtStudioPanel workspaceSwitcher={canvasWorkspaceSwitcher} adapterPalettes={adapterPalettes} adapterAnimation={adapterAnimation} adapterLibrary={adapterLibrary} />
              </Suspense>
            )}
          </div>
        )}
      </div>
      </div>

      <div className={compactTools ? "sr-only" : "flex min-h-6 shrink-0 flex-wrap items-center gap-x-3 border-t border-[#313244] bg-[var(--rds-surface-panel)] px-3"}>
        <span className="select-none text-[10px] text-[#45475a]">{targetLabel}</span>
        <span className="select-none text-[10px] text-[#45475a]">{resolution}{!smsArt && ` / ${projectFps}fps`}</span>
        <span data-testid="viewport-scene-sprites" title="Estimativa da cena pelo perfil. A câmera e a execução podem ter outros custos." className="shrink-0 text-[10px] text-[var(--rds-text-primary)]">
          {budget.sprites}
        </span>
        <span className="shrink-0 text-[10px] text-[var(--rds-text-primary)]">{budget.peak}</span>
        <span className="shrink-0 text-[10px] text-[var(--rds-text-primary)]">{budget.layers} · {budget.planes}</span>
        {selectedEntityId && !selectedEntityId.startsWith("layer::") && (
          <span className="ml-auto select-none text-[10px] text-[#cba6f7]">
            {(() => {
              const selectedEntity = activeScene?.entities.find(
                (entity) => entity.entity_id === selectedEntityId
              );
              if (!selectedEntity) {
                return selectedEntityId;
              }
              const importedContext = resolveImportedEntityContext(selectedEntity);
              return importedContext.roleLabel
                ? `${getEntityDisplayName(selectedEntity)} · ${importedContext.roleLabel}`
                : getEntityDisplayName(selectedEntity);
            })()}
          </span>
        )}
      </div>
      {showSaveJourney ? <EmulatorSaveJourneyDialog onClose={() => setShowSaveJourney(false)} /> : null}
    </div>
  );
}
