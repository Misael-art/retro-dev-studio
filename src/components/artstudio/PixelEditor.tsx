import { usePreviewPlayback } from "../common/usePreviewPlayback";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  MAX_SPRITES_PER_LINE,
  TILE,
  addFrame,
  analyzeHardware,
  analyzeTiles,
  analyzeTileReuse,
  compositeFrame,
  constrainLine,
  createPixelDoc,
  deserializePixelDoc,
  drawDither,
  drawEllipse,
  drawRect,
  drawShade,
  drawStroke,
  enableSpriteFields,
  enabledPixelPalettes,
  exportPixelAsset,
  exportSheetPng,
  flipCel,
  floodFill,
  isPixelLayerLocked,
  masterPalette,
  mdColorToCss,
  moveFrame,
  normalizeRect,
  packPixel,
  paletteToC,
  pixelCss,
  pixelFrameHeight,
  pixelFrameTicks,
  pixelIndex,
  pixelLine,
  pixelMaskBounds,
  pixelPaletteUsage,
  rgb222Channels,
  pixelTileHeight,
  quantizeRgba,
  readSpriteField,
  removeFrame,
  removePixelBackground,
  replaceAllColor,
  replaceCel,
  resLine,
  rotateCel,
  sanitizeSymbol,
  selectPixelColor,
  selectPixelPolygon,
  serializePixelDoc,
  shiftCel,
  transformDoc,
  writeSpriteField,
  type MdColor,
  type PixelDoc,
  type PixelRect,
  type PixelTarget,
  type PixelConversion,
  type SpriteField,
} from "../../core/pixelEditor";
import { loadPixelArtDoc, savePixelArtAsset, type SavedPixelArt } from "../../core/ipc/artStudioService";
import { useEditorStore } from "../../core/store/editorStore";
import { prepareImage } from "../../core/imageIngress";
import { clearUnusedPixelColors, copyPixelDoc, disablePixelPalette, enablePixelPalette, erasePixelRegion, fitPixelDoc, retainPixelZoomSources, type PixelEditScope } from "../../core/pixelImageOps";
import Icon, { type IconName } from "../common/Icon";
import type { SpriteSequenceBinding } from "../../core/pixelDeformation";
import PixelFrameCanvas from "./PixelFrameCanvas";
import PixelLayersPanel from "./PixelLayersPanel";
import PixelImagePanel, { PIXEL_TASKS, type PixelPreviewOverlay, type PixelTask, type PixelTileView } from "./PixelImagePanel";

const retainLayer = (current: PixelDoc, next: PixelDoc, index: number) => {
  const id = current.layers[Math.min(index, current.layers.length - 1)].id;
  const match = next.layers.findIndex(item => item.id === id);
  return match >= 0 ? match : Math.min(index, next.layers.length - 1);
};

export type PixelTool =
  | "pencil"
  | "eraser"
  | "bucket"
  | "replace"
  | "line"
  | "rect"
  | "ellipse"
  | "dither"
  | "lighten"
  | "select"
  | "move"
  | "background"
  | "transparent"
  | "picker";

export const PIXEL_TOOLS: { id: PixelTool; key: string; icon: IconName; label: string; hint: string }[] = [
  { id: "pencil", key: "P", icon: "brush", label: "Lápis", hint: "Esquerdo: cor primária · direito: secundária" },
  { id: "eraser", key: "E", icon: "eraser", label: "Borracha", hint: "Torna o pixel transparente (índice 0)" },
  { id: "bucket", key: "B", icon: "fill-color", label: "Balde", hint: "Preenche a área contígua da mesma cor" },
  { id: "replace", key: "A", icon: "swap", label: "Trocar cor", hint: "Troca os pixels da mesma cor na camada, respeitando a seleção" },
  { id: "line", key: "L", icon: "line", label: "Reta", hint: "Shift: 0/45/90 graus" },
  { id: "rect", key: "R", icon: "square", label: "Retângulo", hint: "Shift: quadrado" },
  { id: "ellipse", key: "C", icon: "circle", label: "Círculo", hint: "Shift: círculo perfeito" },
  { id: "dither", key: "D", icon: "grid", label: "Pontilhado", hint: "Alterna as duas cores para simular tons intermediários" },
  { id: "lighten", key: "U", icon: "flash", label: "Clarear", hint: "Esquerdo clareia, direito escurece (na mesma paleta)" },
  { id: "select", key: "S", icon: "maximize", label: "Seleção", hint: "Arraste para delimitar a região a editar; Esc limpa" },
  { id: "move", key: "M", icon: "drag", label: "Mover", hint: "Arraste a seleção ou a camada atual" },
  { id: "picker", key: "I", icon: "color-picker", label: "Conta-gotas", hint: "Pega a cor do canvas" },
  { id: "background", key: "K", icon: "magic-wand", label: "Apagar fundo", hint: "Clique numa região de fundo para apagar cores parecidas; ajuste a tolerância em Imagem e fundo" },
  { id: "transparent", key: "T", icon: "color-picker", label: "Cor transparente", hint: "Clique numa ilha de cor para ver o recorte transparente antes de aplicar" },
];

const SIZE_PRESETS: [number, number][] = [
  [8, 8],
  [16, 16],
  [24, 24],
  [32, 32],
  [32, 48],
  [48, 48],
  [64, 64],
];
const PLANE_PRESETS: { label: string; size: [number, number] }[] = [
  { label: "H40 320×224", size: [320, 224] },
  { label: "H32 256×224", size: [256, 224] },
];
const HISTORY_LIMIT = 80;

export interface PixelEditorSource {
  url: string;
  sourcePath: string;
  projectAsset?: string;
  name: string;
  frameWidth: number;
  frameHeight: number;
  frames: number[];
  /** Open the canonical imported document; previous edits remain in Undo. */
  autoOpen?: boolean;
  openAsCopy?: boolean;
  sessionKey?: string;
  target?: PixelTarget;
  initialFrame?: number;
  originalPath?: string;
}

interface PixelEditorProps {
  pendingSource?: string;
  workspaceSwitcher?: ReactNode;
  linkedArtPicker?: ReactNode;
  onOpenLibrary?: () => void;
  onOpenPrepare?: () => void;
  onOpenLogic?: () => void;
  onOpenPalettes?: () => void;
  binding?: SpriteSequenceBinding;
  projectDir: string | null;
  source: PixelEditorSource | null;
  log: (level: "info" | "warn" | "error" | "success", message: string) => void;
  beforeSave?: (doc: PixelDoc, previous?: PixelDoc) => void;
  onSaved: (pngAbsolute: string, doc?: PixelDoc, previous?: PixelDoc, saved?: SavedPixelArt) => void | Promise<void>;
}

type Drag = {
  tool: PixelTool;
  value: number;
  secondary: number;
  right: boolean;
  start: [number, number];
  points: [number, number][];
  shift: boolean;
};

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Imagem nao carregou: ${url}`));
    image.src = url;
  });
}

/** Le os frames da folha de origem, quantiza todos juntos numa linha de paleta. */
export async function importFramesFromSheet(source: PixelEditorSource, line: number, base: PixelDoc): Promise<{ doc: PixelDoc; warnings: string[] }> {
  const image = await loadImage(source.url);
  const fw = Math.max(1, source.frameWidth);
  const fh = Math.max(1, source.frameHeight);
  const columns = Math.max(1, Math.floor(image.naturalWidth / fw));
  const frames = source.frames.length > 0 ? source.frames : [0];
  const strip = document.createElement("canvas");
  strip.width = fw * frames.length;
  strip.height = fh;
  const ctx = strip.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D indisponivel.");
  frames.forEach((frame, i) => {
    ctx.drawImage(image, (frame % columns) * fw, Math.floor(frame / columns) * fh, fw, fh, i * fw, 0, fw, fh);
  });
  const rgba = ctx.getImageData(0, 0, strip.width, strip.height).data;
  const result = quantizeRgba(rgba, strip.width, strip.height, line);
  let doc = createPixelDoc(fw, fh, { name: sanitizeSymbol(source.name), frames: frames.length, target: source.target ?? "sprite" });
  doc = { ...doc, palettes: base.palettes.map((p, i) => (i === line ? result.palette : p)) };
  doc = {
    ...doc,
    frames: doc.frames.map((frame, fi) => {
      const cel = new Uint8Array(doc.width * doc.height);
      for (let y = 0; y < fh; y += 1) for (let x = 0; x < fw; x += 1) cel[y * doc.width + x] = result.pixels[y * strip.width + fi * fw + x];
      return { ...frame, cels: [cel] };
    }),
  };
  return { doc, warnings: result.warnings };
}

export default function PixelEditor({ projectDir, source, pendingSource, binding, log, beforeSave, onSaved, workspaceSwitcher, linkedArtPicker, onOpenLibrary, onOpenPalettes, onOpenPrepare, onOpenLogic }: PixelEditorProps) {
  const projectFps = useEditorStore(state => state.projectFps);
  const sms = useEditorStore(state => state.activeTarget === "sms");
  const mode2 = useEditorStore(state => state.activeTarget === "megadrive" && state.megadriveVideoInterlace === 2);
  const managedSource = Boolean(source?.autoOpen || source?.openAsCopy);
  const resourceIdentity = source?.sessionKey ?? (source?.openAsCopy ? source.sourcePath : null);
  const projectKey = resourceIdentity ? JSON.stringify([projectDir, resourceIdentity]) : projectDir ?? "";
  const initial = useRef(useEditorStore.getState().pixelEditorSessions[projectKey]).current;
  const [loaded, setLoaded] = useState(!managedSource || Boolean(initial));
  const sourceReady = !pendingSource && loaded;
  const [doc, setDocState] = useState<PixelDoc>(() => initial?.doc ?? createPixelDoc(32, 32));
  const [past, setPast] = useState<PixelDoc[]>(initial?.past ?? []);
  const [future, setFuture] = useState<PixelDoc[]>(initial?.future ?? []);
  const [frameIndex, setFrameIndex] = useState(initial?.frameIndex ?? 0);
  const [layerIndex, setLayerIndex] = useState(initial?.layerIndex ?? 0);
  const [tool, setTool] = useState<PixelTool>("pencil");
  const [fieldView, setFieldView] = useState<SpriteField | null>(null);
  const field = doc.spriteFields ? fieldView : null;
  const canvasHeight = field === null ? doc.height : pixelFrameHeight(doc);
  const tileHeight = pixelTileHeight(doc);
  const canvasTileHeight = field === null ? tileHeight : TILE;
  const [task, setTask] = useState<PixelTask>("draw");
  const [showGrid, setShowGrid] = useState(false);
  const [isolation, setIsolation] = useState<number | null>(null);
  const [tileMap, setTileMap] = useState(false);
  const [tileView, setTileView] = useState<PixelTileView>("repeated");
  const [allImageFrames, setAllImageFrames] = useState(false);
  const [backgroundTolerance, setBackgroundTolerance] = useState(0);
  const [imagePreview, setImagePreview] = useState<PixelDoc | null>(null);
  const [previewOverlay, setPreviewOverlay] = useState<PixelPreviewOverlay | null>(null);
  const [activeLine, setActiveLine] = useState(0);
  const [primary, setPrimary] = useState(packPixel(0, 1));
  const [secondaryInk, setSecondaryInk] = useState(false);
  const [secondary, setSecondary] = useState(packPixel(0, 2));
  const [brushSize, setBrushSize] = useState(1);
  const [mirrorX, setMirrorX] = useState(false);
  const [mirrorY, setMirrorY] = useState(false);
  const [filled, setFilled] = useState(false);
  const [pixelPerfect, setPixelPerfect] = useState(false);
  const [darken, setDarken] = useState(false);
  const [wrapBrush, setWrapBrush] = useState(false);
  const [tileBanks, setTileBanks] = useState(false);
  const [lockTilePalette, setLockTilePalette] = useState(true);
  const [onion, setOnion] = useState(false);
  const [sizeHistory, setSizeHistory] = useState<{ base: PixelDoc; result: PixelDoc } | null>(null);
  const [fittedZoom, setFittedZoom] = useState(12);
  const [manualZoom, setManualZoom] = useState<number | null>(initial?.manualZoom ?? null);
  const zoom = manualZoom ?? fittedZoom;
  const adjustZoom = (step: number) => setManualZoom((current) => Math.max(1, Math.min(48, (current ?? fittedZoom) + step)));
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [selection, setSelection] = useState<PixelRect | null>(null);
  const [selectionMode, setSelectionMode] = useState<"rect" | "lasso" | "island" | "index">("rect");
  const [maskedSelection, setMaskedSelection] = useState<{ rect: PixelRect; mask: Uint8Array } | null>(null);
  const [lassoPath, setLassoPath] = useState<[number, number][] | null>(null);
  const selectionMask = maskedSelection?.rect === selection ? maskedSelection?.mask : undefined;
  const [moveAll, setMoveAll] = useState(false);
  const [wrapMove, setWrapMove] = useState(false);
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const editOrigin = useRef<HTMLButtonElement | null>(null);
  const firstChannel = useRef<HTMLInputElement | null>(null);
  function closeColorEditor() {
    setEditingSlot(null);
    editOrigin.current?.focus();
    editOrigin.current = null;
  }
  const [showMaster, setShowMaster] = useState(false);
  const [showAllPalettes, setShowAllPalettes] = useState(false);
  const [fps, setFps] = useState(10);
  const [playing, setPlaying] = usePreviewPlayback();
  const [proposalHost, setProposalHost] = useState<HTMLDivElement | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(() => window.innerWidth >= 1280);
  const [lightComparison, setLightComparison] = useState(false);
  const [solidComparison, setSolidComparison] = useState(false);
  const comparisonColor = solidComparison ? (lightComparison ? "#eadfcf" : "#18202b") : undefined;
  const [previewFrame, setPreviewFrame] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [preview, setPreview] = useState<Uint8Array | null>(null);
  const [transparencyPreview, setTransparencyPreview] = useState<{ base: PixelDoc; next: PixelDoc } | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(initial?.savedPath ?? null);
  const [savedSource, setSavedSource] = useState<string | null>(initial?.savedSource ?? null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mounted = useRef(true);
  const autoOpenedSource = useRef("");
  const importRequest = useRef(0);
  const sourceIdentity = JSON.stringify(source);
  const sourceIdentityRef = useRef(sourceIdentity);
  sourceIdentityRef.current = sourceIdentity;
  const projectIdentityRef = useRef(projectDir);
  projectIdentityRef.current = projectDir;
  const dragRef = useRef<Drag | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const optionsRef = useRef<HTMLDivElement | null>(null);
  const serialized = useMemo(() => serializePixelDoc(doc), [doc]);
  const isSaved = savedPath !== null && serialized === savedSource;
  const sourceDocument = Boolean(source && /(?:^|\/)assets\/(?:sprites|tilesets)\/pixel\/[^/]+\.png$/.test(source.sourcePath.replace(/\\/g, "/")));
  const sharedResource = Boolean(sourceDocument && source?.sourcePath.replace(/\\/g, "/").endsWith(`/${doc.name}.png`));
  const documentLabel = sharedResource ? "Editando recurso compartilhado"
    : source?.openAsCopy ? "Cópia de trabalho" : source ? "Editando outro recurso" : "Documento";
  useLayoutEffect(() => { if (optionsRef.current) optionsRef.current.scrollTop = 0; }, [task, sourceIdentity]);

  useLayoutEffect(() => {
    if (!sourceReady) return;
    useEditorStore.getState().setPixelEditorSession(projectKey, {
      doc, past, future, frameIndex, layerIndex, savedPath, savedSource, manualZoom: manualZoom ?? undefined,
    });
  }, [sourceReady, projectKey, doc, past, future, frameIndex, layerIndex, savedPath, savedSource, manualZoom]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      importRequest.current += 1;
      // A remount in StrictMode must retry the request cancelled above.
      autoOpenedSource.current = "";
    };
  }, []);

  const frame = Math.min(frameIndex, doc.frames.length - 1);
  const originalPath = source?.originalPath ?? (projectDir && doc.originalSource && /^\.rds\/art-sources\/[a-f0-9]{64}\.[a-z0-9]+$/.test(doc.originalSource) ? `${projectDir}/${doc.originalSource}` : undefined);
  const layer = Math.min(layerIndex, doc.layers.length - 1);
  const layerLocked = isPixelLayerLocked(doc, layer);
  const anyLayerLocked = doc.layers.some((_, index) => isPixelLayerLocked(doc, index));

  const docRef = useRef(doc);
  const boundDocumentRef = useRef<{ source: string; doc: PixelDoc } | null>(null);
  docRef.current = doc;
  const commit = useCallback((next: PixelDoc) => {
    const current = docRef.current;
    if (current === next) return;
    if (next.spriteFields && (next.target !== "sprite" || next.width > 128 || next.height > 256 || next.height % 16)) {
      setStatus("Escolha um tamanho alinhado a 8 × 16 pixels nativos, até 128 × 128 pixels lógicos.");
      return;
    }
    next = retainPixelZoomSources(current, next);
    setPast((p) => [...p.slice(-HISTORY_LIMIT + 1), current]);
    setFuture([]);
    docRef.current = next;
    setDocState(next);
  }, []);
  const undoneVariantFocus = useRef(new WeakMap<PixelDoc, string>());
  const undo = useCallback(() => {
    if (past.length === 0) return;
    setStatus(null);
    const current = docRef.current, previous = past[past.length - 1];
    const selected = current.frames[frame];
    if (selected?.variant && !previous.frames.some(f => f.id === selected.id)) {
      const index = previous.frames.findIndex(f => f.id === selected.variant?.sourceId);
      if (index >= 0) { undoneVariantFocus.current.set(current, selected.id); setFrameIndex(index); }
    }
    setFuture((f) => [current, ...f]);
    setLayerIndex(index => retainLayer(current, previous, index));
    setDocState(previous);
    setPast(past.slice(0, -1));
  }, [past, frame]);
  const redo = useCallback(() => {
    if (future.length === 0) return;
    setStatus(null);
    const current = docRef.current, next = future[0];
    const index = next.frames.findIndex(f => f.id === undoneVariantFocus.current.get(next));
    if (index >= 0) setFrameIndex(index);
    setPast((p) => [...p, current]);
    setLayerIndex(index => retainLayer(current, next, index));
    setDocState(next);
    setFuture(future.slice(1));
  }, [future]);

  function activateTask(next: PixelTask) {
    if (next !== "draw" && field !== null) switchField(null);
    if (next === "deform") setTool("select");
    setTask(next);
    setOptionsOpen(true);
    setTileMap(next === "tiles");
    if (optionsRef.current) optionsRef.current.scrollTop = 0;
  }

  const compareImage = Boolean(imagePreview && (doc.target === "sprite" || task === "colors" || task === "compose" || task === "tiles"));
  const fitWidth = Math.max(doc.width, imagePreview?.width ?? doc.width);
  const fitHeight = Math.max(canvasHeight, imagePreview?.height ?? canvasHeight);
  const fitCanvas = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || stage.clientWidth === 0 || stage.clientHeight === 0) return;
    const availableWidth = compareImage ? (stage.clientWidth - 32) / 2 : stage.clientWidth - 24;
    const availableHeight = stage.clientHeight - (compareImage ? 44 : 24);
    const fit = Math.floor(Math.min(availableWidth / fitWidth, availableHeight / fitHeight));
    setFittedZoom(Math.max(1, Math.min(48, fit)));
  }, [compareImage, fitWidth, fitHeight]);
  // First layout can be zero-sized while CSS/panels load. Fit again when the
  // actual stage becomes available, and keep oversized canvases scrollable.
  useEffect(() => {
    fitCanvas();
    if (typeof ResizeObserver === "undefined" || !stageRef.current) return;
    const observer = new ResizeObserver(fitCanvas); observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, [fitCanvas]);

  const report = useMemo(() => analyzeHardware(doc, frame), [doc, frame]);
  const paletteUsage = useMemo(() => pixelPaletteUsage(doc), [doc]);
  const paletteLines = useMemo(() => enabledPixelPalettes(doc), [doc]);
  useEffect(() => { setSizeHistory(null); }, [sourceIdentity]);
  const displayDoc = imagePreview ?? doc;
  const editScope: PixelEditScope = { frame, layer, allFrames: allImageFrames, rect: selection, color: isolation, mask: field === null ? selectionMask : undefined };
  useEffect(() => { setImagePreview(null); setTransparencyPreview(null); setSelection(null); setIsolation(null); }, [doc.width, doc.height, sourceIdentity]);

  // ── Desenho do canvas ──
  const composite = useMemo(() => {
    if (imagePreview) return compositeFrame(imagePreview, Math.min(frame, imagePreview.frames.length - 1));
    if (!preview) return compositeFrame(doc, frame);
    return compositeFrame(replaceCel(doc, frame, layer, preview), frame);
  }, [doc, frame, layer, preview, imagePreview]);
  const tileReuse = useMemo(() => analyzeTileReuse(displayDoc, composite), [displayDoc, composite]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = displayDoc.width * zoom;
    canvas.height = (field === null ? displayDoc.height : canvasHeight) * zoom;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const cell = Math.max(4, Math.round(zoom / 2));
    if (compareImage && comparisonColor) {
      ctx.fillStyle = comparisonColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else if (!compareImage)
    for (let y = 0; y < canvas.height; y += cell)
      for (let x = 0; x < canvas.width; x += cell) {
        ctx.fillStyle = ((x + y) / cell) % 2 === 0 ? "#1e2433" : "#272e40";
        ctx.fillRect(x, y, cell, cell);
      }
    const paint = (pixels: Uint8Array, alpha: number) => {
      ctx.globalAlpha = alpha;
      for (let i = 0; i < pixels.length; i += 1) {
        const row = Math.floor(i / displayDoc.width);
        if (field !== null && row % 2 !== field) continue;
        const css = pixelCss(displayDoc, pixels[i]);
        if (!css) continue;
        ctx.globalAlpha = !imagePreview && isolation !== null && pixels[i] !== isolation ? alpha * .18 : alpha;
        ctx.fillStyle = css;
        ctx.fillRect((i % displayDoc.width) * zoom, (field === null ? row : Math.floor(row / 2)) * zoom, zoom, zoom);
      }
      ctx.globalAlpha = 1;
    };
    if (onion && !imagePreview && doc.frames.length > 1) {
      if (frame > 0) paint(compositeFrame(doc, frame - 1), 0.22);
      if (frame < doc.frames.length - 1) paint(compositeFrame(doc, frame + 1), 0.12);
    }
    paint(composite, 1);
    if (compareImage) {
      if (previewOverlay?.mask) {
        ctx.fillStyle = "rgba(255,0,200,.78)";
        previewOverlay.mask.forEach((value, i) => {
          if (value) ctx.fillRect(i % doc.width * zoom, Math.floor(i / doc.width) * zoom, zoom, zoom);
        });
      }
      if (previewOverlay?.tiles) {
        ctx.strokeStyle = "rgba(80,190,255,.42)";
        const size = TILE * zoom, columns = doc.width / TILE;
        ctx.beginPath();
        for (const id of previewOverlay.tiles) {
          const x = id % columns * size, y = Math.floor(id / columns) * size;
          for (let step = 1; step < TILE; step++) {
            const d = step * zoom;
            ctx.moveTo(x, y + d); ctx.lineTo(x + d, y);
            ctx.moveTo(x + d, y + size); ctx.lineTo(x + size, y + d);
          }
        }
        ctx.stroke();
      }
      return;
    }
    // Tiles com mais de uma linha de paleta.
    for (const tile of analyzeTiles(displayDoc, composite))
      if (tile.lines.length > 1) {
        ctx.fillStyle = "rgba(243,139,168,0.28)";
        ctx.fillRect(tile.tx * TILE * zoom, tile.ty * canvasTileHeight * zoom, TILE * zoom, canvasTileHeight * zoom);
      }
    ctx.lineWidth = 1;
    if (showGrid && zoom >= 6) {
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      for (let x = 1; x < displayDoc.width; x += 1) {
        ctx.moveTo(x * zoom + 0.5, 0);
        ctx.lineTo(x * zoom + 0.5, canvas.height);
      }
      for (let y = 1; y < canvas.height / zoom; y += 1) {
        ctx.moveTo(0, y * zoom + 0.5);
        ctx.lineTo(canvas.width, y * zoom + 0.5);
      }
      ctx.stroke();
    }
    if (showGrid || tileMap || tileBanks) {
    ctx.strokeStyle = "rgba(125,211,252,0.35)";
    ctx.beginPath();
    for (let x = 0; x <= displayDoc.width; x += TILE) {
      ctx.moveTo(x * zoom + 0.5, 0);
      ctx.lineTo(x * zoom + 0.5, canvas.height);
    }
    for (let y = 0; y <= canvas.height / zoom; y += canvasTileHeight) {
      ctx.moveTo(0, y * zoom + 0.5);
      ctx.lineTo(canvas.width, y * zoom + 0.5);
    }
    ctx.stroke();
    }
    if (tileMap) for (const tile of tileReuse) {
      if (tile.empty) continue;
      const color = tile.lines.length > 1 ? "#f38ba8" : tileView === "exclusive" && tile.exclusiveColors ? "#f9e2af" : tileView === "mirrored" && tile.flip !== "original" ? "#cba6f7" : tileView === "repeated" && tile.copies > 1 ? "#a6e3a1" : null;
      if (!color) continue;
      ctx.globalAlpha = .2; ctx.fillStyle = color; ctx.fillRect(tile.tx * TILE * zoom, tile.ty * canvasTileHeight * zoom, TILE * zoom, canvasTileHeight * zoom); ctx.globalAlpha = 1;
      if (zoom >= 3) { ctx.fillStyle = "#111827"; ctx.fillRect(tile.tx * TILE * zoom + 1, tile.ty * canvasTileHeight * zoom + 1, TILE * zoom - 2, 10); ctx.fillStyle = color; ctx.font = "9px monospace"; ctx.fillText(String(tile.pattern + 1), tile.tx * TILE * zoom + 2, tile.ty * canvasTileHeight * zoom + 9); }
    }
    if (tileBanks && zoom >= 3) for (const tile of tileReuse) {
      if (tile.empty) continue;
      const x = tile.tx * TILE * zoom + 1, y = (tile.ty + 1) * canvasTileHeight * zoom - 11;
      ctx.fillStyle = "#111827";
      ctx.fillRect(x, y, TILE * zoom - 2, 10);
      ctx.fillStyle = tile.lines.length > 1 ? "#f38ba8" : "#a6e3a1";
      ctx.font = "9px monospace";
      const marker = tile.flip !== "original" ? " ↔" : tile.copies > 1 ? " =" : "";
      ctx.fillText(tile.lines.map(line => `P${line}`).join("+") + marker, x + 1, y + 8, TILE * zoom - 3);
    }
    if (hover && !imagePreview) {
      const [hx, hy] = hover;
      ctx.strokeStyle = "rgba(249,226,175,0.55)";
      ctx.strokeRect(Math.floor(hx / TILE) * TILE * zoom + 0.5, Math.floor(hy / canvasTileHeight) * canvasTileHeight * zoom + 0.5, TILE * zoom, canvasTileHeight * zoom);
      ctx.strokeStyle = "#ffffff";
      const size = ["pencil", "eraser", "dither", "lighten"].includes(tool) ? brushSize : 1;
      const start = -Math.floor((size - 1) / 2);
      ctx.strokeRect((hx + start) * zoom + 0.5, (hy + start) * zoom + 0.5, size * zoom - 1, size * zoom - 1);
    }
    if (selection && !imagePreview) {
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = "#f9e2af";
      ctx.strokeRect(selection.x * zoom + 0.5, selection.y * zoom + 0.5, selection.w * zoom - 1, selection.h * zoom - 1);
      ctx.setLineDash([]);
    }
    if (selectionMask && !imagePreview) {
      ctx.fillStyle = "rgba(110,210,255,.3)";
      selectionMask.forEach((value, i) => {
        if (value) ctx.fillRect(i % doc.width * zoom, Math.floor(i / doc.width) * zoom, zoom, zoom);
      });
    }
    if (lassoPath && !imagePreview) {
      ctx.strokeStyle = "#f9e2af";
      ctx.beginPath();
      lassoPath.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo((x + .5) * zoom, (y + .5) * zoom);
        else ctx.lineTo((x + .5) * zoom, (y + .5) * zoom);
      });
      ctx.stroke();
    }
  }, [doc, displayDoc, frame, composite, zoom, onion, hover, selection, selectionMask, lassoPath, tool, brushSize, imagePreview, compareImage, comparisonColor, previewOverlay, showGrid, isolation, tileMap, tileBanks, tileView, tileReuse, field, canvasHeight, canvasTileHeight]);

  // ── Preview animado ──
  useEffect(() => {
    if (!playing || doc.frames.length <= 1) {
      setPreviewFrame(frame);
      return;
    }
    const id = window.setInterval(() => setPreviewFrame((f) => (f + 1) % doc.frames.length), Math.round(1000 / Math.max(1, fps)));
    return () => window.clearInterval(id);
  }, [playing, fps, doc.frames.length, frame]);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const scale = Math.max(1, Math.floor(128 / Math.max(displayDoc.width, displayDoc.height)));
    canvas.width = displayDoc.width * scale;
    canvas.height = displayDoc.height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pixels = compositeFrame(displayDoc, Math.min(previewFrame, displayDoc.frames.length - 1));
    for (let i = 0; i < pixels.length; i += 1) {
      const css = pixelCss(displayDoc, pixels[i]);
      if (!css) continue;
      ctx.fillStyle = css;
      ctx.fillRect((i % displayDoc.width) * scale, Math.floor(i / displayDoc.width) * scale, scale, scale);
    }
  }, [displayDoc, previewFrame]);

  // ── Ferramentas ──
  const brush = useMemo(() => ({ size: brushSize, mirrorX, mirrorY, wrap: wrapBrush && doc.target === "plane" }), [brushSize, mirrorX, mirrorY, wrapBrush, doc.target]);

  const toPixel = (event: ReactPointerEvent<HTMLCanvasElement>, wrap = false): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    const limit = (value: number, size: number) => Math.max(wrap ? -size : 0, Math.min((wrap ? 2 : 1) * size - 1, value));
    return [limit(Math.floor((event.clientX - rect.left) / rect.width * doc.width), doc.width),
      limit(Math.floor((event.clientY - rect.top) / rect.height * canvasHeight), canvasHeight)];
  };

  const currentCel = doc.frames[frame].cels[layer];
  const canvasCel = useMemo(() => field === null ? currentCel : readSpriteField(currentCel, doc.width, field),
    [currentCel, doc.width, field]);
  const switchField = (next: SpriteField | null) => {
    dragRef.current = null;
    setFieldView(next);
    setSelection(null);
    setHover(null);
    setPreview(null);
    setTileMap(false);
  };
  const chooseTool = (next: PixelTool) => {
    if (field !== null && (next === "background" || next === "transparent")) switchField(null);
    setTool(next);
    setLassoPath(null);
    setTileMap(false);
  };

  const renderDrag = useCallback(
    (drag: Drag, at: [number, number]): Uint8Array | null => {
      const { width } = doc;
      const height = canvasHeight;
      switch (drag.tool) {
        case "pencil":
          return drawStroke(canvasCel, width, height, drag.points, drag.value, { ...brush, pixelPerfect });
        case "eraser":
          return drawStroke(canvasCel, width, height, drag.points, 0, brush);
        case "dither":
          return drawDither(canvasCel, width, height, drag.points, drag.value, drag.secondary, brush);
        case "lighten":
          return drawShade({ ...doc, height }, canvasCel, drag.points, darken === drag.right, brush);
        case "line": {
          const end = drag.shift ? constrainLine(drag.start[0], drag.start[1], at[0], at[1]) : at;
          return drawStroke(canvasCel, width, height, [drag.start, end], drag.value, { size: brushSize });
        }
        case "rect":
        case "ellipse": {
          let end = at;
          if (drag.shift) {
            const d = Math.max(Math.abs(at[0] - drag.start[0]), Math.abs(at[1] - drag.start[1]));
            end = [drag.start[0] + Math.sign(at[0] - drag.start[0] || 1) * d, drag.start[1] + Math.sign(at[1] - drag.start[1] || 1) * d];
          }
          return (drag.tool === "rect" ? drawRect : drawEllipse)(canvasCel, width, height, drag.start, end, drag.value, filled);
        }
        default:
          return null;
      }
    },
    [doc, canvasCel, canvasHeight, brush, brushSize, filled, pixelPerfect, darken]
  );

  /** Recusa pixels que criariam tile com duas linhas de paleta (quando a trava esta ligada). */
  const guardTiles = useCallback(
    (cel: Uint8Array): Uint8Array => {
      if (selection || selectionMask || isolation !== null) cel = Uint8Array.from(cel, (value, i) => {
        const x = i % doc.width, y = Math.floor(i / doc.width);
        return selectionMask && !selectionMask[i] || isolation !== null && canvasCel[i] !== isolation || selection && (x < selection.x || y < selection.y || x >= selection.x + selection.w || y >= selection.y + selection.h) ? canvasCel[i] : value;
      });
      if (field !== null) cel = writeSpriteField(currentCel, doc.width, field, cel);
      if (!lockTilePalette) return cel;
      const before = new Set(analyzeTiles(doc, compositeFrame(doc, frame)).filter((t) => t.lines.length > 1).map((t) => `${t.tx},${t.ty}`));
      const after = analyzeTiles(doc, compositeFrame(replaceCel(doc, frame, layer, cel), frame)).filter(
        (t) => t.lines.length > 1 && !before.has(`${t.tx},${t.ty}`)
      );
      if (after.length === 0) return cel;
      const out = new Uint8Array(cel);
      for (const tile of after)
        for (let y = 0; y < tileHeight; y += 1)
          for (let x = 0; x < TILE; x += 1) {
            const i = (tile.ty * tileHeight + y) * doc.width + tile.tx * TILE + x;
            out[i] = currentCel[i];
          }
      setStatus(`${after.length} tile(s) recusado(s): já usam outra linha de paleta. Troque a paleta ativa ou desligue a trava.`);
      return out;
    },
    [lockTilePalette, doc, frame, layer, currentCel, canvasCel, selection, selectionMask, isolation, field, tileHeight]
  );

  const previewCanvasCel = (cel: Uint8Array | null) => {
    setPreview(cel && field !== null ? writeSpriteField(currentCel, doc.width, field, cel) : cel);
  };
  const applySelectionMask = (mask: Uint8Array) => {
    const rect = pixelMaskBounds(mask, doc.width);
    setSelection(rect);
    setMaskedSelection(rect ? { rect, mask } : null);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    if (imagePreview) { setStatus("Aplique ou cancele a prévia da imagem antes de desenhar."); return; }
    rootRef.current?.focus();
    const at = toPixel(event);
    const right = event.button === 2;
    const value = right ? secondary : primary;
    const other = right ? primary : secondary;
    setStatus(null);
    if (tileMap) { setSelection({ x: Math.floor(at[0] / TILE) * TILE, y: Math.floor(at[1] / canvasTileHeight) * canvasTileHeight, w: TILE, h: canvasTileHeight }); return; }
    if (layerLocked && tool !== "select" && tool !== "picker") {
      setStatus("Desbloqueie a camada ou o grupo em Camadas para editar os pixels.");
      return;
    }
    if (tool === "transparent") {
      const next = erasePixelRegion(doc, editScope, at[0], at[1], 0);
      if (next === doc) setStatus("Escolha um pixel opaco dentro da área e da camada em edição.");
      else {
        setTransparencyPreview({ base: doc, next });
        setImagePreview(next);
      }
      return;
    }
    if (tool === "background") { const next = erasePixelRegion(doc, editScope, at[0], at[1], backgroundTolerance); commit(next); setStatus(next === doc ? "Nenhum pixel apagado nesta região. Confira a camada, a seleção e a cor isolada." : "Região apagada por cor. Ctrl+Z restaura os pixels."); return; }
    if (tool === "picker") {
      const row = field === null ? at[1] : 2 * at[1] + field;
      const picked = composite[row * doc.width + at[0]];
      if (right) setSecondary(picked);
      else setPrimary(picked);
      if (pixelIndex(picked) !== 0) setActiveLine(pixelLine(picked));
      return;
    }
    if (tool === "bucket") {
      commit(replaceCel(doc, frame, layer, guardTiles(floodFill(canvasCel, doc.width, canvasHeight, at[0], at[1], value, selection, selectionMask))));
      return;
    }
    if (tool === "replace") {
      commit(replaceCel(doc, frame, layer, guardTiles(replaceAllColor(canvasCel, canvasCel[at[1] * doc.width + at[0]], value))));
      return;
    }
    if (tool === "select" && (selectionMode === "island" || selectionMode === "index")) {
      applySelectionMask(selectPixelColor(canvasCel, doc.width, ...at, selectionMode === "island"));
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const drag: Drag = { tool, value, secondary: other, right, start: at, points: [at], shift: event.shiftKey };
    dragRef.current = drag;
    if (tool === "select") setSelection(selectionMode === "rect" ? normalizeRect(at, at, doc.width, canvasHeight) : null);
    else if (tool !== "move") previewCanvasCel(renderDrag(drag, at));
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const at = toPixel(event, Boolean(drag && brush.wrap && ["pencil", "eraser", "dither", "lighten"].includes(drag.tool)));
    setHover(toPixel(event));
    if (!drag) return;
    drag.shift = event.shiftKey;
    const last = drag.points[drag.points.length - 1];
    if (last[0] !== at[0] || last[1] !== at[1]) drag.points.push(at);
    if (drag.tool === "select") {
      if (selectionMode === "lasso") setLassoPath([...drag.points]);
      else setSelection(normalizeRect(drag.start, at, doc.width, canvasHeight));
    }
    else if (drag.tool === "move") setStatus(`Mover ${at[0] - drag.start[0]}, ${at[1] - drag.start[1]} px`);
    else previewCanvasCel(renderDrag(drag, at));
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const at = toPixel(event, Boolean(brush.wrap && ["pencil", "eraser", "dither", "lighten"].includes(drag.tool)));
    if (drag.tool === "select") {
      if (selectionMode === "lasso") {
        setLassoPath(null);
        applySelectionMask(selectPixelPolygon(doc.width, canvasHeight, [...drag.points, at]));
        return;
      }
      const rect = normalizeRect(drag.start, at, doc.width, canvasHeight);
      setSelection(rect.w > 1 || rect.h > 1 ? rect : null);
      return;
    }
    if (drag.tool === "move") {
      if (selectionMask) { setStatus("Use seleção retangular para deslocar a área."); return; }
      const dx = at[0] - drag.start[0];
      const dy = at[1] - drag.start[1];
      setStatus(null);
      if (dx === 0 && dy === 0) return;
      const rect = selection ?? undefined;
      applyTransform((cel) => shiftCel(cel, doc.width, canvasHeight, dx, dy, wrapMove, rect));
      if (selection) setSelection({ ...selection, x: selection.x + dx, y: selection.y + dy });
      return;
    }
    const last = drag.points[drag.points.length - 1];
    if (!last || last[0] !== at[0] || last[1] !== at[1]) drag.points.push(at);
    const result = renderDrag(drag, at);
    setPreview(null);
    if (result) commit(replaceCel(doc, frame, layer, guardTiles(result)));
  };

  const applyTransform = (fn: (cel: Uint8Array) => Uint8Array) => {
    if (selectionMask) { setStatus("Use seleção retangular para transformar a área."); return; }
    const next = transformDoc(doc, moveAll ? "all" : { frame, layer }, cel =>
      field === null ? fn(cel) : writeSpriteField(cel, doc.width, field, fn(readSpriteField(cel, doc.width, field))));
    if (next === doc) setStatus("Desbloqueie uma camada para transformar os pixels.");
    else commit(next);
  };
  const flip = (horizontal: boolean) => applyTransform((cel) => flipCel(cel, doc.width, canvasHeight, horizontal, selection ?? undefined));
  const rotate = () => applyTransform((cel) => rotateCel(cel, doc.width, canvasHeight, selection ?? undefined));

  const selectSlot = (line: number, slot: number, right: boolean) => {
    setActiveLine(line);
    const value = packPixel(line, slot);
    if (right) setSecondary(value);
    else setPrimary(value);
  };

  const setSlotColor = (line: number, slot: number, color: MdColor) => {
    commit({ ...doc, palettes: doc.palettes.map((p, li) => (li === line ? p.map((c, si) => (si === slot ? color : c)) : p)) });
  };

  // ── Teclado ──
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const key = event.key.toLowerCase();
    if (key === "escape" && transparencyPreview) {
      event.preventDefault();
      event.stopPropagation();
      setTransparencyPreview(null);
      setImagePreview(null);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "s") {
      event.preventDefault();
      event.stopPropagation();
      void save();
      return;
    }
    if (!sourceReady) return;
    if (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA") return;
    if ((event.ctrlKey || event.metaKey) && key === "z") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && key === "y") {
      event.preventDefault();
      event.stopPropagation();
      redo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const match = PIXEL_TOOLS.find((t) => t.key.toLowerCase() === key);
    if (match) {
      chooseTool(match.id);
      event.preventDefault();
      return;
    }
    if (key === "x") {
      setPrimary(secondary);
      setSecondary(primary);
    } else if (key === "[") setBrushSize((s) => Math.max(1, s - 1));
    else if (key === "]") setBrushSize((s) => Math.min(8, s + 1));
    else if (key === "h" && task !== "deform") flip(true);
    else if (key === "v" && task !== "deform") flip(false);
    else if (key === "escape") setSelection(null);
    else if (key === "arrowleft") setFrameIndex((f) => Math.max(0, f - 1));
    else if (key === "arrowright") setFrameIndex((f) => Math.min(doc.frames.length - 1, f + 1));
    else if (key === "+" || key === "=") adjustZoom(1);
    else if (key === "-") adjustZoom(-1);
    else return;
    event.preventDefault();
  };

  // ── Abrir / salvar ──
  const importFromArt = async (restoreDraft = false) => {
    if (!source) return;
    const request = ++importRequest.current;
    const startingDoc = docRef.current;
    const stillCurrent = () => mounted.current && request === importRequest.current
      && docRef.current === startingDoc && sourceIdentityRef.current === sourceIdentity;
    try {
      const pixelDoc = source.sourcePath.match(/(assets\/(?:sprites|tilesets)\/pixel\/[^/]+)\.png$/);
      if (pixelDoc && projectDir) {
        const json = await loadPixelArtDoc(projectDir, `${pixelDoc[1]}.rdspixel.json`);
        if (!stillCurrent()) return;
        if (json) {
          const opened = deserializePixelDoc(json);
          if (source.autoOpen) boundDocumentRef.current = { source: autoSourceIdentity, doc: opened };
          if (restoreDraft) return;
          setLoaded(true);
          if (serializePixelDoc(opened) !== serializePixelDoc(docRef.current)) {
            commit(opened);
            setLayerIndex(0);
          }
          setFrameIndex(Math.max(0, Math.min(source.initialFrame ?? 0, opened.frames.length - 1)));
          setSavedPath(`${pixelDoc[1]}.png`);
          setSavedSource(serializePixelDoc(opened));
          setStatus("Documento de pixel art reaberto com layers e frames.");
          return;
        }
      }
      if (restoreDraft) return;
      const { doc: imported, warnings } = await importFramesFromSheet(source, activeLine, doc);
      if (!stillCurrent()) return;
      setLoaded(true);
      commit(imported);
      setFrameIndex(Math.max(0, Math.min(source.initialFrame ?? 0, imported.frames.length - 1)));
      setLayerIndex(0);
      setSelection(null);
      setStatus(
        `${imported.frames.length} frame(s) de ${source.name} em PAL${activeLine}.` + (warnings.length ? ` ${warnings.join(" ")}` : "")
      );
    } catch (error) {
      if (!stillCurrent()) return;
      setStatus(error instanceof Error ? error.message : String(error));
    }
  };

  const autoSourceIdentity = `${projectDir ?? ""}|${source?.sourcePath ?? ""}`;
  const openSourceRef = useRef(importFromArt);
  openSourceRef.current = importFromArt;
  useEffect(() => {
    if ((source?.autoOpen || (source?.openAsCopy && source.url)) && autoSourceIdentity !== autoOpenedSource.current) {
      const restoreDraft = !autoOpenedSource.current && Boolean(resourceIdentity && initial);
      autoOpenedSource.current = autoSourceIdentity;
      void openSourceRef.current(restoreDraft);
    }
  }, [source?.autoOpen, source?.openAsCopy, source?.url, autoSourceIdentity, initial, resourceIdentity]);

  const reopenOriginal = async (conversion?: PixelConversion) => {
    if (!originalPath || !projectDir) return;
    const request = ++importRequest.current, snapshot = docRef.current;
    const stillCurrent = () => mounted.current && request === importRequest.current && docRef.current === snapshot && sourceIdentityRef.current === sourceIdentity;
    setStatus("Preparando novamente o original preservado…");
    try {
      const prepared = await prepareImage(projectDir,{path:originalPath,name:snapshot.name},snapshot.target === "plane" ? "background" : "sprite","keep",conversion ?? snapshot.conversionMethod);
      if (!stillCurrent() || !prepared.doc_json) return;
      const opened = deserializePixelDoc(prepared.doc_json); opened.name = snapshot.name;
      const layoutChanged = opened.width !== snapshot.width || opened.height !== snapshot.height || opened.frames.length !== snapshot.frames.length;
      commit(source?.autoOpen && layoutChanged ? copyPixelDoc(opened) : opened);setFrameIndex(0);setLayerIndex(0);setIsolation(null);setSelection(null);
      setStatus("Original reaberto com o fundo preservado. Ctrl+Z volta às edições anteriores; Salvar atualiza a cena.");
    } catch(e) { if (stillCurrent()) setStatus(e instanceof Error ? e.message : String(e)); }
  };

  const save = async (output?: "rgb222") => {
    if (!sourceReady) return;
    if (imagePreview) { setStatus("Aplique ou cancele a prévia antes de salvar."); return; }
    if (savingRef.current) return;
    if (!projectDir) {
      setStatus("Abra um projeto para salvar.");
      return;
    }
    const previous = source?.autoOpen && boundDocumentRef.current?.source === autoSourceIdentity
      ? boundDocumentRef.current.doc : undefined;
    if (source?.autoOpen && beforeSave && !previous) {
      setStatus("Recupere o documento vinculado antes de salvar.");
      return;
    }
    const stillCurrent = () => mounted.current && projectIdentityRef.current === projectDir && sourceIdentityRef.current === sourceIdentity;
    savingRef.current = true;
    setSaving(true);
    try {
      let snapshot = docRef.current;
      beforeSave?.(snapshot, previous);
      const changedSheetLayout = previous && (snapshot.width !== previous.width || pixelFrameHeight(snapshot) !== pixelFrameHeight(previous)
        || snapshot.spriteFields !== previous.spriteFields
        || snapshot.frames.length !== previous.frames.length || snapshot.frames.some((frame, index) => frame.id !== previous.frames[index]?.id));
      if (previous && changedSheetLayout && snapshot.name === previous.name) {
        snapshot = copyPixelDoc(snapshot);
        commit(snapshot);
      }
      const snapshotSource = serializePixelDoc(snapshot);
      const sheet = await exportPixelAsset(snapshot, output);
      if (!stillCurrent()) return;
      beforeSave?.(snapshot, previous);
      const saved = await savePixelArtAsset(projectDir, snapshot.name, sheet.png, sheet.document);
      if (!stillCurrent()) return;
      if (serializePixelDoc(docRef.current) === snapshotSource) {
        if (previous) await onSaved(saved.png_absolute, snapshot, previous, saved);
        else await onSaved(saved.png_absolute, snapshot);
        if (!stillCurrent()) return;
        if (source?.autoOpen) boundDocumentRef.current = { source: autoSourceIdentity, doc: snapshot };
        setStatus(output ? "PNG salvo em RGB222. O documento mantém as cores originais." : null);
      } else setStatus("A versão anterior foi salva. Há novas alterações de pixels pendentes.");
      setSavedPath(saved.png_relative);
      setSavedSource(snapshotSource);
      log("success", `[Editor de pixels] ${saved.png_relative} (${snapshot.frames.length} frame(s), PAL${sheet.line}, PNG 4-bit).`);
    } catch (error) {
      if (!mounted.current) return;
      setStatus(`Falha ao salvar: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const download = async () => {
    try {
    const sheet = await exportSheetPng(doc);
    const url = URL.createObjectURL(new Blob([sheet.png as BlobPart], { type: "image/png" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${sanitizeSymbol(doc.name)}.png`;
    anchor.click();
    URL.revokeObjectURL(url);
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  };

  const copyText = (text: string, what: string) => {
    void navigator.clipboard?.writeText(text);
    setStatus(`${what} copiado.`);
  };

  const exportLine = report.lineUsage[0]?.line ?? activeLine;
  const tileUnderCursor = hover ? report.tiles.find((t) => t.tx === Math.floor(hover[0] / TILE) && t.ty === Math.floor(hover[1] / canvasTileHeight)) : null;
  const tilePoint = selection ? [selection.x, selection.y] : hover;
  const selectedTile = tilePoint ? tileReuse.find(t => t.tx === Math.floor(tilePoint[0] / TILE) && t.ty === Math.floor(tilePoint[1] / canvasTileHeight)) : undefined;
  const usedByLine = (line: number) => paletteUsage[line].size;
  const frameSizes = new Map([...SIZE_PRESETS.map(([w, h]) => ({ label: `${w}×${h}`, size: [w, doc.spriteFields ? h * 2 : h] })), ...(doc.target === "plane" ? PLANE_PRESETS : [])].map(p => [p.size.join("x"), p]));
  if (!frameSizes.has(`${doc.width}x${doc.height}`)) frameSizes.set(`${doc.width}x${doc.height}`, { label: `${doc.width}×${pixelFrameHeight(doc)}`, size: [doc.width, doc.height] });
  if (sizeHistory && !frameSizes.has(`${sizeHistory.base.width}x${sizeHistory.base.height}`)) frameSizes.set(`${sizeHistory.base.width}x${sizeHistory.base.height}`, { label: `Antes do ajuste: ${sizeHistory.base.width}×${sizeHistory.base.height}`, size: [sizeHistory.base.width, sizeHistory.base.height] });

  const swatch = (value: number) => pixelCss(doc, value);

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-testid="pixel-editor"
      data-dirty={String(sourceReady && !isSaved)}
      className="rds-pixel-workspace h-full min-h-0 outline-none"
      onContextMenu={(e) => e.preventDefault()}
    >
        {/* Ferramentas */}
        <div className="rds-pixel-tools flex flex-col gap-1 overflow-y-auto rounded-xl border border-[#313244] bg-[#111827] p-1.5" data-testid="pixel-tools">
          {workspaceSwitcher}
          <div role="group" aria-label="Ferramentas de desenho" className="grid gap-1">
          {PIXEL_TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`pixel-tool-${t.id}`}
              data-active={tool === t.id}
              onClick={() => chooseTool(t.id)}
              data-tool-hint={`${t.label} (${t.key}) — ${t.hint}`} title={`${t.label} (${t.key}) — ${t.hint}`}
              aria-label={`${t.label} (${t.key})`}
              aria-pressed={tool === t.id}
              className={`flex min-h-8 shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7dd3fc] ${tool === t.id ? "bg-[#7dd3fc]/20 text-[#7dd3fc] ring-1 ring-[#7dd3fc]/60" : "text-[#cdd6f4] hover:bg-[#1f2937]"}`}
            >
              <Icon name={t.icon} size={21} className="shrink-0" />
              <span className="flex-1 text-left">{t.label}</span><kbd className="text-[9px] text-[#a6adc8]">{t.key}</kbd>
            </button>
          ))}
          </div>
          <div className="mt-1 border-t border-[#313244] pt-1 text-center text-[9px] text-[#94a3b8]">
            <div className="mx-auto h-7 w-7 rounded border border-[#45475a]" style={{ background: swatch(primary) ?? "transparent" }} title="Primária (clique esquerdo)" />
            <div className="mx-auto -mt-2 ml-5 h-5 w-5 rounded border border-[#45475a]" style={{ background: swatch(secondary) ?? "transparent" }} title="Secundária (clique direito)" />
            <button type="button" onClick={() => { setPrimary(secondary); setSecondary(primary); }} className="mt-1 inline-flex items-center gap-1 text-[#94a3b8] hover:text-white" title="Trocar (X)">
              <Icon name="swap" size={12} /> X
            </button>
          </div>
        </div>

      <div className="rds-pixel-main">
      <div data-testid="pixel-edit-context" data-source-asset={source?.projectAsset} className="flex min-w-0 items-center gap-2 rounded border border-[var(--rds-border-default)] px-2 py-1 text-xs text-[var(--rds-text-primary)]">
        {source?.url && <img src={source.url} alt="Imagem de origem" className="h-8 w-8 shrink-0 object-contain [image-rendering:pixelated]" />}
        <div className="min-w-0"><strong>{documentLabel}: {doc.name}</strong>
          {source && <p className="truncate" title={source.projectAsset ?? source.name}>Origem selecionada: {source.name}{!source.autoOpen ? ` · ${source.frames.length} quadros disponíveis para criar cópia` : ""}</p>}</div>
        {linkedArtPicker}
      </div>
      {/* Barra do documento */}
      <fieldset disabled={!sourceReady} className="flex min-w-0 disabled:opacity-60 flex-wrap items-center gap-2 rounded-xl border border-[#313244] bg-[#111827] px-3 py-2 text-[10px] text-[#cdd6f4]">
        <input
          data-testid="pixel-doc-name"
          aria-label="Nome da imagem"
          value={doc.name}
          onChange={(e) => commit({ ...doc, name: sanitizeSymbol(e.target.value) })}
          className="w-32 rounded border border-[#313244] bg-[#0b0f19] px-2 py-1 font-mono"
          title="Nome do recurso (vira spr_<nome> no .res)"
        />
        <select
          data-testid="pixel-doc-target"
          aria-label="Uso da imagem"
          disabled={!sourceReady || source?.autoOpen || doc.spriteFields}
          value={doc.target}
          onChange={(e) => commit({ ...doc, target: e.target.value as PixelTarget })}
          className="rounded border border-[#313244] bg-[#0b0f19] px-1 py-1"
        >
          <option value="sprite">Personagem / objeto</option>
          <option value="plane">Cenário / fundo</option>
        </select>
        <select
          data-testid="pixel-doc-size"
          value={`${doc.width}x${doc.height}`}
          onChange={(e) => {
            const [w, h] = e.target.value.split("x").map(Number);
            const current = docRef.current;
            const base = sizeHistory?.result === current ? sizeHistory.base : current;
            try {
              const fitted = fitPixelDoc(base, w, h);
              const result = source?.autoOpen ? copyPixelDoc(fitted) : fitted;
              commit(result);
              setSizeHistory({ base, result: docRef.current });
              setStatus("Quadros ajustados sem recortar o desenho. Mudanças seguidas usam a imagem antes do ajuste; Voltar ao tamanho anterior recupera seus pixels.");
            } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
          }}
          className="rounded border border-[#313244] bg-[#0b0f19] px-1 py-1"
          title="Tamanho do quadro · ajusta a imagem sem recortar"
          aria-label="Tamanho do quadro"
        >
          {[...frameSizes.values()].map((preset) => (
              <option key={preset.label} value={`${preset.size[0]}x${preset.size[1]}`}>
                {preset.label}
              </option>
            ))}
        </select>
        {sizeHistory?.result === doc && <button type="button" data-testid="pixel-restore-size" className="rounded border border-[#7dd3fc]/50 px-2 py-1" onClick={() => { if (docRef.current !== sizeHistory.result) return; commit(sizeHistory.base); setSizeHistory(null); setStatus("Tamanho e pixels anteriores recuperados. Ctrl+Z desfaz esta recuperação."); }}>Voltar ao tamanho anterior</button>}
        <button type="button" onClick={() => { switchField(null); commit(createPixelDoc(doc.width, pixelFrameHeight(doc), { target: doc.target })); }} className="rounded border border-[#313244] px-2 py-1 hover:bg-[#1f2937]">
          Novo
        </button>
        {source ? (
          <button
            type="button"
            data-testid="pixel-import-art"
            onClick={() => void importFromArt()}
            className="max-w-48 truncate rounded border border-[#7dd3fc]/45 bg-[#7dd3fc]/10 px-2 py-1 text-[#7dd3fc] hover:bg-[#7dd3fc]/20"
            title={sourceDocument ? "Reabre o documento do recurso com seus quadros, tempos e camadas" : "Cria outro recurso com os quadros indicados; preserva o arquivo, animações e referências originais"}
          >
            {sourceDocument ? "Recuperar imagem salva" : "Criar cópia dos quadros"}
          </button>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          {originalPath && <button type="button" data-testid="pixel-reopen-original" onClick={()=>void reopenOriginal()} className="rounded border border-[#313244] px-2 py-1" title="Prepara outra vez a cópia original com o fundo, sem apagar suas edições anteriores do Desfazer">Reabrir original</button>}
          <button type="button" data-testid="pixel-remove-background" onClick={() => {
            switchField(null);
            const next = removePixelBackground(doc);
            commit(next);
            setStatus(next === doc ? "Nenhum fundo uniforme seguro foi identificado nas camadas visíveis e editáveis." : "Fundo uniforme removido das camadas visíveis e editáveis. Ctrl+Z restaura os pixels.");
          }} className="rounded border border-[#313244] px-2 py-1" title="Remove a cor uniforme conectada às bordas em todos os quadros; permite desfazer">
            Remover fundo
          </button>
          <button type="button" onClick={undo} disabled={past.length === 0} className="rounded border border-[#313244] px-2 py-1 disabled:opacity-40" aria-label="Desfazer" data-tool-hint="Desfazer (Ctrl+Z)" title="Desfazer (Ctrl+Z)">
            <Icon name="undo" size={16} />
          </button>
          <button type="button" onClick={redo} disabled={future.length === 0} className="rounded border border-[#313244] px-2 py-1 disabled:opacity-40" aria-label="Refazer" data-tool-hint="Refazer (Ctrl+Y)" title="Refazer (Ctrl+Y)">
            <Icon name="redo" size={16} />
          </button>
          <button type="button" onClick={() => void download()} className="rounded border border-[#313244] px-2 py-1 hover:bg-[#1f2937]" title={doc.spriteFields ? "Folha horizontal com as linhas dos dois campos, PNG indexado de 4 bits" : "Folha horizontal, PNG indexado de 4 bits"}>
            Baixar PNG
          </button>
          {source?.autoOpen && <button type="button" data-testid="pixel-save-copy" disabled={saving || imagePreview !== null} onClick={() => { commit(copyPixelDoc(docRef.current)); void save(); }} className="rounded border border-[#313244] px-2 py-1 disabled:opacity-40" title="Cria outro recurso para a instância selecionada">Salvar cópia</button>}
          <button
            type="button"
            data-testid="pixel-save"
            disabled={!sourceReady || saving || imagePreview !== null}
            onClick={() => void save()}
            className="inline-flex items-center gap-1 rounded border border-[#a6e3a1]/50 bg-[#a6e3a1]/15 px-3 py-1 font-semibold text-[#a6e3a1] hover:bg-[#a6e3a1]/25"
          >
            {imagePreview ? "Prévia em aberto" : saving ? "Salvando…" : isSaved ? <><Icon name="check-circle" size={13} /> Salvo</> : sharedResource ? "Salvar recurso" : "Salvar no projeto"}
          </button>
        </span>
      </fieldset>
      <nav aria-label="Tarefas de edição de imagem" className="rds-pixel-taskbar flex shrink-0 flex-wrap items-center gap-1 rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)] p-1 text-xs">
        {onOpenPrepare && <button type="button" onClick={onOpenPrepare} className="rds-authoring-button">Arte e animação</button>}
        {onOpenLogic && <button type="button" onClick={onOpenLogic} className="rds-authoring-button">Lógica (nodes)</button>}
        {onOpenLibrary && <button type="button" data-testid="pixel-library" onClick={onOpenLibrary} className="rds-authoring-button"><Icon name="studio-files" size={15} /> Biblioteca de arte</button>}
        <button type="button" data-testid="pixel-task-colors" aria-pressed={task === "colors" && optionsOpen}
          className="rds-authoring-button" disabled={!sourceReady} onClick={() => activateTask("colors")}>
          <Icon name="studio-fx" size={15} /> Efeitos e paletas prontas
        </button>
        <button type="button" data-testid="pixel-toggle-options" aria-expanded={optionsOpen} onClick={() => setOptionsOpen(v => !v)} className="rds-authoring-button">Opções da tarefa</button>
        {PIXEL_TASKS.filter(t => t.id !== "colors").map(t => (
          <button type="button" key={t.id} data-testid={`pixel-task-${t.id}`} aria-pressed={task === t.id && optionsOpen}
            disabled={!sourceReady || (t.id === "deform" && doc.target !== "sprite")} title={t.id === "deform" && doc.target !== "sprite" ? "A deformação de poses usa um documento de sprite." : undefined}
            className="rds-authoring-button" onClick={() => activateTask(t.id)}>{t.label}</button>
        ))}
      </nav>
      {(mode2 || doc.spriteFields) && doc.target === "sprite" && <div className="flex shrink-0 flex-wrap items-center gap-2 rounded border border-[#313244] bg-[#111827] px-2 py-1 text-xs">
        <span>Campos do sprite · Modo 2 · Experimental</span>
        {!doc.spriteFields ? <button type="button" data-testid="pixel-enable-sprite-fields" disabled={!sourceReady || Boolean(imagePreview)}
          className="rounded border border-[#7dd3fc]/50 px-2 py-1 disabled:opacity-40" onClick={() => {
            try { commit(enableSpriteFields(doc)); switchField(0); setTask("draw"); setTool("pencil"); setStatus(null); }
            catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
          }}>Separar campos</button> : <>
          <div role="group" aria-label="Campo do sprite" className="flex gap-1">
            {([["Ambos", null], ["Par", 0], ["Ímpar", 1]] as const).map(([label, value]) =>
              <button type="button" key={label} data-testid={`pixel-sprite-field-${value ?? "both"}`}
                aria-pressed={field === value} disabled={Boolean(imagePreview)}
                title={value === null ? "Mostra as linhas pares e ímpares alternadas no mesmo canvas" : `Desenha somente no campo ${label.toLowerCase()}`}
                className="rounded border border-[#313244] px-2 py-1 aria-pressed:border-[#7dd3fc] aria-pressed:bg-[#7dd3fc]/20 disabled:opacity-40"
                onClick={() => {
                  if (value !== null) {
                    setTask("draw");
                    if (tool === "background" || tool === "transparent") setTool("pencil");
                  }
                  switchField(value);
                }}>{label}</button>)}
          </div>
          <span className="text-[#a6adc8]">{doc.width}×{pixelFrameHeight(doc)} lógico · {doc.width}×{doc.height} entrelaçado</span>
          {!mode2 && <span className="text-[#f9e2af]">O perfil atual usa a projeção em tamanho lógico.</span>}
        </>}
      </div>}

      <div inert={!sourceReady} className="rds-pixel-layout" data-options-open={optionsOpen}>
        {/* Canvas + frames */}
        <div className="rds-pixel-document flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto">
          <p className="px-1 text-xs text-[#a6adc8]" data-testid="pixel-tool-help"><strong className="text-[#cdd6f4]">{tileMap ? "Mapa de tiles" : PIXEL_TOOLS.find(t => t.id === tool)?.label}</strong> · {tileMap ? "Clique num tile para ver padrão, repetições e espelhos." : PIXEL_TOOLS.find(t => t.id === tool)?.hint}{isolation !== null ? " · Outras cores estão protegidas." : ""}</p>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#313244] bg-[#111827] px-2 py-1 text-[10px] text-[#cdd6f4]">
            <label className="flex items-center gap-1" title="Tamanho do pincel ([ e ])">
              Pincel
              <input type="range" min={1} max={8} value={brushSize} onChange={(e) => setBrushSize(Number(e.target.value))} className="w-16" />
              {brushSize}px
            </label>
            <label className="flex items-center gap-1" title="Espelha o traço no eixo vertical">
              <input type="checkbox" checked={mirrorX} onChange={(e) => setMirrorX(e.target.checked)} />
              Espelho ↔
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={mirrorY} onChange={(e) => setMirrorY(e.target.checked)} />
              Espelho ↕
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={filled} onChange={(e) => setFilled(e.target.checked)} />
              Formas cheias
            </label>
            {tool === "pencil" && <label title="Remove o pixel do meio de um canto em L no traço de 1 px">
              <input type="checkbox" disabled={brushSize !== 1} checked={pixelPerfect} onChange={e => setPixelPerfect(e.target.checked)} /> Traço pixel-perfect
            </label>}
            {tool === "lighten" && <label>Rampa
              <select aria-label="Direção da rampa" value={darken ? "darken" : "lighten"} onChange={e => setDarken(e.target.value === "darken")}>
                <option value="lighten">Clarear</option><option value="darken">Escurecer</option>
              </select>
            </label>}
            {tool === "select" && <label>Seleção
              <select aria-label="Modo de seleção" value={selectionMode} onChange={e => { setSelectionMode(e.target.value as typeof selectionMode); setSelection(null); }}>
                <option value="rect">Retângulo</option><option value="lasso">Laço</option><option value="island">Varinha · ilha contígua</option><option value="index">Varinha · mesmo índice</option>
              </select>
            </label>}
            <label className="flex items-center gap-1" title={`Impede misturar linhas de paleta no mesmo tile 8×${tileHeight}`}>
              <input type="checkbox" data-testid="pixel-lock-tile-palette" checked={lockTilePalette} onChange={(e) => setLockTilePalette(e.target.checked)} />
              Trava de paleta por tile
            </label>
            <label title="P0–P3 identificam o banco; = indica repetição; ↔ indica espelho">
              <input type="checkbox" checked={tileBanks} onChange={e => setTileBanks(e.target.checked)} /> Bancos por tile
            </label>
            {doc.target === "plane" && <label title="Ao pintar além da borda, o traço continua do lado oposto">
              <input type="checkbox" checked={wrapBrush} onChange={e => setWrapBrush(e.target.checked)} /> Pintura contínua nas bordas
            </label>}
            <div className="character-visibility" role="group" aria-label="Visibilidade da prévia">
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid="pixel-onion" checked={onion} onChange={(e) => setOnion(e.target.checked)} />
              Guia de movimento
            </label>
            {onion && <span className="text-[#f9e2af]" data-testid="pixel-onion-notice">Quadros vizinhos são só uma guia; não são salvos nem aparecem no jogo.</span>}
            <label className="flex items-center gap-1"><input type="checkbox" data-testid="pixel-grid" checked={showGrid} onChange={e => setShowGrid(e.target.checked)} />Grade</label>
            </div>
            <span className="ml-auto flex items-center gap-1">
              <button type="button" data-testid="pixel-auto-zoom" aria-pressed={manualZoom === null} title="Enquadrar automaticamente" onClick={() => { setManualZoom(null); fitCanvas(); }} className="rounded border border-[#313244] px-1.5 py-1">Auto</button>
              <button type="button" aria-label="Diminuir zoom" onClick={() => adjustZoom(-1)} className="rounded border border-[#313244] px-1.5">−</button>
              <span className="w-10 text-center" data-testid="pixel-zoom">{zoom}×</span>
              <button type="button" aria-label="Aumentar zoom" onClick={() => adjustZoom(1)} className="rounded border border-[#313244] px-1.5">+</button>
            </span>
          </div>
          {transparencyPreview ? (
            <div data-testid="pixel-transparent-preview" className="flex shrink-0 flex-wrap items-center gap-2 rounded border border-[var(--rds-border-default)] p-1 text-xs">
              <span>Prévia da ilha transparente</span>
              <button type="button" data-testid="pixel-transparent-apply" className="rounded border border-[var(--rds-action-primary)] px-2 py-1" onClick={() => {
                if (docRef.current === transparencyPreview.base) commit(source?.autoOpen ? copyPixelDoc(transparencyPreview.next) : transparencyPreview.next);
                else setStatus("A imagem mudou. Selecione novamente a ilha.");
                setTransparencyPreview(null);
                setImagePreview(null);
              }}>Aplicar</button>
              <button type="button" className="rounded border border-[var(--rds-border-default)] px-2 py-1" onClick={() => {
                setTransparencyPreview(null);
                setImagePreview(null);
              }}>Cancelar</button>
            </div>
          ) : null}
          {compareImage && <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 text-xs">
            <span>Original e tratamento · quadro {frame + 1} · {zoom}×</span>
            <label><input type="checkbox" data-testid="pixel-compare-solid" checked={solidComparison} onChange={e => setSolidComparison(e.target.checked)} /> Fundo uniforme</label>
            <label><input type="checkbox" data-testid="pixel-compare-light" checked={lightComparison} onChange={e => setLightComparison(e.target.checked)} /> Fundo claro</label>
          </div>}
          <div ref={stageRef} data-testid="pixel-stage" className="min-h-24 flex-1 overflow-auto rounded-xl border border-[#313244] bg-[var(--rds-surface-panel-strong)] p-3"><div className={compareImage ? "rds-pixel-comparison" : "flex min-h-full min-w-full w-max items-center justify-center gap-2"} data-light={lightComparison} data-solid={solidComparison}>
            {compareImage &&
              <figure style={{ backgroundColor: comparisonColor }}><figcaption>Original</figcaption><div className="rds-pixel-compare-canvas">
                <PixelFrameCanvas doc={previewOverlay?.original ?? doc} index={frame} scale={zoom} label="Pose original" cutX={previewOverlay?.cutX} cutY={previewOverlay?.cutY} /></div></figure>}
            <figure style={{ backgroundColor: compareImage ? comparisonColor : undefined }}>
            {compareImage && <figcaption>Prévia do tratamento</figcaption>}
            <div className={compareImage ? "rds-pixel-compare-canvas" : undefined}>
            <canvas
              inert={!sourceReady}
              ref={canvasRef}
              data-testid="pixel-canvas"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { dragRef.current = null; setLassoPath(null); setPreview(null); }}
              onPointerLeave={() => setHover(null)}
              onWheel={(e) => {
                if (!e.ctrlKey) return;
                adjustZoom(e.deltaY < 0 ? 1 : -1);
              }}
              className={`${layerLocked && !tileMap && tool !== "select" && tool !== "picker" ? "cursor-not-allowed" : "cursor-crosshair"} [image-rendering:pixelated]`}
            />
            </div></figure>
          </div></div>
          <div className="flex items-center gap-3 px-1 text-[10px] text-[#94a3b8]" data-testid="pixel-status">
            <span>{hover ? `x ${hover[0]} · y ${hover[1]} · tile ${Math.floor(hover[0] / TILE)},${Math.floor(hover[1] / canvasTileHeight)}` : `${doc.width}×${canvasHeight} px · ${doc.width / TILE}×${canvasHeight / canvasTileHeight} tiles`}</span>
            {tileUnderCursor ? (
              <span className={tileUnderCursor.lines.length > 1 ? "text-[#f38ba8]" : ""}>
                cores neste tile {tileUnderCursor.colors}/15 · {tileUnderCursor.lines.length === 0 ? "vazio" : tileUnderCursor.lines.map((l) => `PAL${l}`).join("+")}
              </span>
            ) : null}
            {selection ? <span>seleção {selection.w}×{selection.h}{selectionMask ? " com máscara" : ""} (Esc limpa)</span> : null}
            {status ? <span className="text-[#f9e2af]">{status}</span> : null}
          </div>
          <div ref={setProposalHost} />
          {/* Faixa de frames */}
          <div className="flex items-stretch gap-2 overflow-x-auto rounded-xl border border-[#313244] bg-[#111827] p-2" data-testid="pixel-frames">
            {doc.frames.map((f, i) => (
              <FrameThumb key={f.id} doc={doc} index={i} active={i === frame} onSelect={() => setFrameIndex(i)} />
            ))}
            <div className="flex flex-col justify-center gap-1 text-[10px]">
              <button type="button" data-testid="pixel-frame-add" disabled={source?.autoOpen && doc.target==="plane"} onClick={() => { commit(addFrame(doc, frame, false)); setFrameIndex(frame + 1); }} className="rounded border border-[#313244] px-2 py-0.5 hover:bg-[#1f2937] disabled:opacity-40">+ Novo</button>
              <button type="button" data-testid="pixel-frame-duplicate" disabled={source?.autoOpen && doc.target==="plane"} onClick={() => { commit(addFrame(doc, frame, true)); setFrameIndex(frame + 1); }} className="rounded border border-[#313244] px-2 py-0.5 hover:bg-[#1f2937] disabled:opacity-40">⧉ Duplicar</button>
            </div>
            <div className="flex flex-col justify-center gap-1 text-[10px]">
              <span className="flex gap-1">
                <button type="button" data-testid="pixel-frame-move-left" onClick={() => { commit(moveFrame(doc, frame, frame - 1)); setFrameIndex(Math.max(0, frame - 1)); }} className="rounded border border-[#313244] px-1.5" aria-label="Mover quadro para a esquerda">◀</button>
                <button type="button" data-testid="pixel-frame-move-right" onClick={() => { commit(moveFrame(doc, frame, frame + 1)); setFrameIndex(Math.min(doc.frames.length - 1, frame + 1)); }} className="rounded border border-[#313244] px-1.5" aria-label="Mover quadro para a direita">▶</button>
              </span>
              <button type="button" data-testid="pixel-frame-remove" title={anyLayerLocked ? "Desbloqueie as camadas para excluir um quadro inteiro" : "Excluir quadro"} disabled={doc.frames.length <= 1 || anyLayerLocked} onClick={() => { commit(removeFrame(doc, frame)); setFrameIndex(Math.max(0, frame - 1)); }} className="inline-flex items-center justify-center gap-1 rounded border border-[#f38ba8]/40 px-2 py-0.5 text-[#f38ba8] disabled:opacity-40"><Icon name="close" size={11} /> Excluir</button>
            </div>
          </div>
        </div>

        {/* Coluna direita */}
        <div ref={optionsRef} hidden={!optionsOpen} inert={Boolean(transparencyPreview)} aria-label="Opções da tarefa de edição" className={`rds-pixel-properties ${optionsOpen ? "flex" : "hidden"} min-h-0 flex-col gap-2 overflow-y-auto pr-1 text-xs text-[#cdd6f4]`}>
          <PixelImagePanel proposalHost={task === "colors" ? proposalHost : null} hardware={report} binding={binding} previous={boundDocumentRef.current?.source === autoSourceIdentity ? boundDocumentRef.current.doc : undefined} onFrame={setFrameIndex} task={task} doc={doc} projectDir={projectDir} scope={editScope} primary={primary} activeLine={activeLine} assetLine={report.lineUsage[0]?.line ?? pixelLine(primary)} onPrimary={value => { setPrimary(value); setActiveLine(pixelLine(value)); }} originalAvailable={Boolean(originalPath)} onReconvert={method => void reopenOriginal(method)}
            onCommit={(next, base, separate) => { if (docRef.current !== base) { setStatus("A imagem mudou. Gere uma nova prévia; seu trabalho foi preservado."); return; } commit(separate && source?.autoOpen ? copyPixelDoc(next) : next); if (!enabledPixelPalettes(next).includes(activeLine)) { const line = enabledPixelPalettes(next)[0]; setActiveLine(line); setPrimary(packPixel(line, 1)); setSecondary(packPixel(line, 2)); setEditingSlot(null); } setImagePreview(null); setIsolation(null); }}
            onPreview={(next, overlay) => { if (!transparencyPreview) { setImagePreview(next); setPreviewOverlay(overlay ?? null); } }}
            onSelectLayer={setLayerIndex} onSelectTool={next => { if (next === "select") setSelectionMode("rect"); chooseTool(next); }} onSelection={setSelection} onIsolation={setIsolation}
            tolerance={backgroundTolerance} onTolerance={setBackgroundTolerance} allFrames={allImageFrames} onAllFrames={setAllImageFrames}
            tileMap={tileMap} onTileMap={setTileMap} tileView={tileView} onTileView={setTileView} tiles={tileReuse} selectedTile={selectedTile}
            onTileTransform={type => { if (!selection) return; const cel = type === "rotate" ? rotateCel(canvasCel, doc.width, canvasHeight, selection) : flipCel(canvasCel, doc.width, canvasHeight, type === "h", selection); commit(replaceCel(doc, frame, layer, guardTiles(cel))); }} />
          <Section title="Prévia" priority={task !== "colors"}>
            <div className="flex items-center justify-center rounded bg-[repeating-conic-gradient(#1e2433_0_25%,#272e40_0_50%)] bg-[length:12px_12px] p-2">
              <canvas ref={previewRef} data-testid="pixel-preview" className="max-h-48 max-w-full [image-rendering:pixelated]" />
            </div>
            {doc.target === "plane" && doc.frames.length === 1 ? <p className="mt-2 text-[#a6adc8]">Fundo estático · um quadro</p> : <>
            <div className="mt-1 flex items-center gap-2">
              <button type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pausar prévia" : "Reproduzir prévia"} className="inline-flex items-center justify-center rounded border border-[#313244] px-2 py-1"><Icon name={playing ? "pause" : "play"} size={13} /></button>
              <input type="range" data-testid="pixel-preview-fps" aria-label="FPS da prévia" min={1} max={24} value={fps} onChange={(e) => setFps(Number(e.target.value))} className="flex-1" />
              <span className="shrink-0 text-right">{fps} FPS · prévia</span>
            </div>
            <label className="mt-2 flex items-center justify-between gap-2">Duração no documento (ms)
              <input type="number" data-testid="pixel-frame-duration" min={1} max={600000} value={doc.frames[frame].durationMs} onChange={e => {
                const ms = Math.max(1, Math.min(600000, Number(e.target.value) || 1));
                commit({ ...doc, frames: doc.frames.map((f,i) => i === frame ? { ...f, durationMs: ms } : f) });
              }} className="w-20 rounded border border-[#313244] bg-[#0b0f19] p-1"/>
            </label>
            <button
              type="button"
              className="mt-1 w-full rounded border border-[#313244] px-2 py-0.5 hover:bg-[#1f2937]"
              data-testid="pixel-apply-fps" title="Grava a duração de todos os quadros a partir do FPS"
              onClick={() => commit({ ...doc, frames: doc.frames.map((f) => ({ ...f, durationMs: Math.round(1000 / fps) })) })}
            >
              Aplicar {fps} FPS ao documento ({Math.round(1000 / fps)} ms por quadro)
            </button>
            <p data-testid="pixel-time-scope">O controle de FPS só muda a prévia. Ao criar um clipe a {projectFps} Hz,
              este quadro equivale a {pixelFrameTicks(doc.frames[frame].durationMs, projectFps)} ticks.
              Em Animar, as durações editadas por ocorrência têm prioridade.</p>
            </>}
          </Section>

          <Section title="Paleta do recurso" priority={task === "colors"}>
            {sms && doc.target === "sprite" && <details className="my-2 rounded border border-[#45475a] p-2" data-testid="sms-palette-preview">
              <summary className="cursor-pointer text-[#89b4fa]">Cores na ROM · Master System</summary>
              <p className="my-1">O banco de sprites divide 15 cores opacas entre os objetos. A conversão pode juntar tons. Confira cada cor usada antes de salvar.</p>
              {paletteUsage.flatMap((slots, line) => [...slots].filter(slot => slot !== 0).map(slot => {
                const color = doc.palettes[line][slot];
                const projected = "#" + rgb222Channels(color).map(c => c.toString(16).padStart(2, "0")).join("");
                return <div className="flex items-center gap-1 font-mono" key={line + "-" + slot}>
                  PAL{line}[{slot}]
                  <span className="h-3 w-3 border" style={{ background: mdColorToCss(color) }} />{mdColorToCss(color)}
                  {" → "}<span className="h-3 w-3 border" style={{ background: projected }} />{projected}
                </div>;
              }))}
              <p className="my-1">{doc.spriteFields ? "Esta arte usa campos entrelaçados do Mega Drive." : "O PNG compartilhado será atualizado. O documento conserva a paleta original. Salvar normalmente volta a gerar o PNG nas cores do documento."}</p>
              <button type="button" className="rds-authoring-button" data-testid="pixel-save-rgb222"
                disabled={!sourceReady || saving || imagePreview !== null || !!doc.spriteFields}
                onClick={() => void save("rgb222")}>Salvar com PNG em RGB222</button>
            </details>}
            <p className="mb-1 text-[#a6adc8]">{paletteLines.length} paleta(s) neste recurso · contagem de todos os quadros e camadas. A posição 0 é transparente. Os outros quadrados são cores disponíveis para pintar; a contagem mostra apenas as usadas.</p>
            <div className="my-2 flex flex-wrap gap-1" role="group" aria-label="Cor a escolher na paleta">
              {[primary, secondary].map((value, index) => (
                <button type="button" key={index} data-testid={index ? "pixel-ink-secondary" : "pixel-ink-primary"}
                  aria-pressed={secondaryInk === (index === 1)} onClick={() => setSecondaryInk(index === 1)}
                  className="rds-ink-choice">
                  <span aria-hidden="true" className="h-4 w-4 rounded-sm border border-current" style={{ background: swatch(value) ?? "transparent" }} />
                  {index ? "Secundária" : "Primária"} · PAL{pixelLine(value)}[{pixelIndex(value)}]
                </button>
              ))}
            </div>
            <p className="mb-1">Escolha a cor acima e depois o índice. F2 edita o índice. Clique direito escolhe a secundária. X troca as duas.</p>
            <div className="flex flex-col gap-1" data-testid="pixel-palettes">
              {doc.palettes.map((palette, line) => {
                const used = usedByLine(line);
                if (!paletteLines.includes(line)) return showAllPalettes ? <div key={line} className="rounded-lg border border-dashed border-[#313244] p-2"><p>Paleta {line + 1} · não usada · vazia</p><button type="button" data-testid={`pixel-enable-palette-${line}`} className="mt-1 rounded border border-[#313244] px-2 py-1" onClick={() => { commit(enablePixelPalette(doc, line)); setActiveLine(line); setPrimary(packPixel(line, 1)); setSecondary(packPixel(line, 2)); setEditingSlot(1); }}>Adicionar esta paleta</button></div> : null;
                return (
                  <div
                    key={line}
                    data-testid={`pixel-palette-line-${line}`}
                    data-active={activeLine === line}
                    className={`rounded-lg border p-1 ${activeLine === line ? "border-[#7dd3fc]/70 bg-[#7dd3fc]/5" : "border-[#313244]"}`}
                  >
                    <button type="button" onClick={() => setActiveLine(line)} className="flex w-full items-center justify-between text-left">
                      <span className="font-semibold">Paleta {line + 1} · {String.fromCharCode(65 + line)}</span>
                      <span className={used > 15 ? "text-[#f38ba8]" : "text-[#94a3b8]"} data-testid={`pixel-palette-count-${line}`}>
                        {used}/15 usadas · restam {Math.max(0, 15 - used)}
                      </span>
                    </button>
                    <div className="mt-1 grid grid-cols-[repeat(8,minmax(24px,1fr))] gap-0.5 overflow-x-auto">
                      {palette.map((color, slot) => {
                        const value = packPixel(line, slot);
                        const isPrimary = slot > 0 && primary === value;
                        const isSecondary = slot > 0 && secondary === value;
                        return (
                          <button
                            key={slot}
                            type="button"
                            data-testid={`pixel-slot-${line}-${slot}`}
                            onClick={(e) => { if (slot === 0) return; selectSlot(line, slot, secondaryInk && !e.shiftKey); if (e.shiftKey) setIsolation(value); }}
                            aria-label={slot === 0 ? `Paleta ${line + 1}, índice 0, transparente`
                              : `Paleta ${line + 1}, cor ${slot}, ${mdColorToCss(color)}${isPrimary ? ", primária" : ""}${isSecondary ? ", secundária" : ""}`}
                            aria-pressed={secondaryInk ? isSecondary : isPrimary}
                            onKeyDown={event => {
                              if (event.key === "F2") {
                                event.preventDefault();
                                event.stopPropagation();
                                editOrigin.current = event.currentTarget;
                                setActiveLine(line);
                                setEditingSlot(slot);
                                firstChannel.current?.focus();
                              }
                            }}
                            aria-keyshortcuts="F2"
                            onContextMenu={(e) => {
                              e.preventDefault();
                              if (slot > 0) selectSlot(line, slot, true);
                            }}
                            onDoubleClick={event => { editOrigin.current = event.currentTarget; setActiveLine(line); setEditingSlot(slot); }}
                            title={slot === 0 ? "Índice 0: transparente (em PAL0 também é a cor de fundo)" : `PAL${line}[${slot}] — F2 ou duplo clique edita`}
                            className={`relative h-6 min-w-6 rounded-sm border ${isPrimary ? "border-white" : isSecondary ? "border-[#f9e2af]" : "border-black/40"}`}
                            style={{
                              background:
                                slot === 0
                                  ? `repeating-conic-gradient(#555 0 25%, #999 0 50%) 0 0/6px 6px`
                                  : !paletteUsage[line].has(slot) && color.every(c => c === 0) ? "repeating-linear-gradient(135deg,transparent 0 4px,#7f849c33 4px 5px)" : mdColorToCss(color),
                            }}
                          >
                            {(isPrimary || isSecondary) && <span aria-hidden="true" className="rounded-sm bg-black px-0.5 text-[10px] font-bold text-white">
                              {isPrimary && isSecondary ? "1+2" : isPrimary ? "1" : "2"}
                            </span>}
                          </button>
                        );
                      })}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1"><button type="button" data-testid={`pixel-clear-unused-${line}`} className="rounded border border-[#313244] px-2 py-1" onClick={() => { commit(clearUnusedPixelColors(doc, line)); setStatus("Cores sem uso limpas. Pixels de todos os quadros e camadas preservados; Ctrl+Z desfaz."); }}>Limpar cores sem uso</button><button type="button" data-testid={`pixel-disable-palette-${line}`} disabled={used > 0 || paletteLines.length === 1} className="rounded border border-[#313244] px-2 py-1 disabled:opacity-40" title={used ? "Use Unificar paletas antes de retirar uma paleta usada pelos pixels" : "Retira esta paleta de edição"} onClick={() => { try { const next = disablePixelPalette(doc, line); commit(next); const remaining = enabledPixelPalettes(next)[0]; setActiveLine(remaining); setPrimary(packPixel(remaining, 1)); setSecondary(packPixel(remaining, 2)); setEditingSlot(null); } catch (error) { setStatus(String(error)); } }}>Retirar paleta</button></div>
                  </div>
                );
              })}
            </div>
            {onOpenPalettes && <button type="button" className="rds-authoring-button" onClick={onOpenPalettes}>Biblioteca de paletas</button>}
            <details className="mt-2 rounded border border-[var(--rds-border-subtle)] p-2">
              <summary className="cursor-pointer font-semibold">Rampa de sombreamento · PAL{activeLine}</summary>
              <form key={`${activeLine}:${doc.colorRamps?.[activeLine]?.join(",") ?? ""}`} className="grid gap-1" onSubmit={e => {
                e.preventDefault();
                const text = String(new FormData(e.currentTarget).get("slots")).trim();
                const slots = text ? text.split(/[ ,]+/).map(Number) : [];
                if (text && (slots.length < 2 || new Set(slots).size !== slots.length || slots.some(slot => !Number.isInteger(slot) || slot < 1 || slot > 15))) {
                  setStatus("Informe pelo menos dois índices diferentes entre 1 e 15, do escuro ao claro.");
                  return;
                }
                const ramps = { ...doc.colorRamps };
                if (slots.length) ramps[activeLine] = slots; else delete ramps[activeLine];
                commit({ ...doc, colorRamps: Object.keys(ramps).length ? ramps : undefined });
                setStatus(slots.length ? "Rampa salva no recurso." : "Rampa personalizada removida.");
              }}>
                <label>Índices do escuro ao claro
                  <input className="rds-authoring-input w-full" name="slots" placeholder="3, 7, 12" defaultValue={doc.colorRamps?.[activeLine]?.join(", ")} />
                </label>
                <span>Índices fora da rampa são preservados. Campo vazio restaura a ordem por luminância.</span>
                <button type="submit" className="rds-authoring-button">Salvar rampa</button>
              </form>
            </details>
            <button type="button" data-testid="pixel-show-all-palettes" aria-expanded={showAllPalettes} onClick={() => setShowAllPalettes(!showAllPalettes)} className="mt-1 rounded border border-[#313244] px-2 py-1">{showAllPalettes ? "Fechar bancos disponíveis" : "Adicionar outra paleta"}</button>
            <button type="button" className="mt-1 rounded border border-[#313244] px-2 py-1" onClick={event => { editOrigin.current = event.currentTarget; setActiveLine(pixelLine(primary)); setEditingSlot(pixelIndex(primary) || 1); }}>Editar cor selecionada</button>
            <p className="mt-1 text-[#a6adc8]">Cada tile 8×8 usa uma paleta. O PNG deste recurso sai com uma paleta; em Cores e filtros, Unificar paletas prepara as cores extras para salvar com prévia.</p>
            <div className="mt-2 flex gap-2 text-xs"><button type="button" className="rounded border border-[#313244] px-2 py-1" onClick={() => { setIsolation(primary); setTask("colors"); }}>Isolar esta cor</button>{isolation !== null && <button type="button" className="rounded border border-[#313244] px-2 py-1" onClick={() => setIsolation(null)}>Mostrar todas</button>}</div>
            {editingSlot !== null ? (
              <ColorEditor
                firstChannel={firstChannel}
                color={doc.palettes[activeLine][editingSlot]}
                label={`PAL${activeLine}[${editingSlot}]`}
                onChange={(c) => setSlotColor(activeLine, editingSlot, c)}
                onClose={closeColorEditor}
              />
            ) : (
              <p className="mt-1 text-[#a6adc8]">Clique escolhe a cor; Shift+clique isola. Duplo clique muda a cor em todos os quadros e camadas que usam esta posição.</p>
            )}
            <button type="button" onClick={() => setShowMaster((s) => !s)} className="mt-1 w-full rounded border border-[#313244] px-2 py-0.5 hover:bg-[#1f2937]">
              {showMaster ? "Ocultar" : "Ver"} as 512 cores do Mega Drive
            </button>
            {showMaster ? (
              <div className="mt-1 grid grid-cols-[repeat(32,minmax(0,1fr))] gap-px" data-testid="pixel-master-palette">
                {masterPalette().map((color) => (
                  <button
                    key={color.join(",")}
                    type="button"
                    className="aspect-square"
                    style={{ background: mdColorToCss(color) }}
                    title={`R${color[0]} G${color[1]} B${color[2]}${editingSlot !== null ? " — aplicar ao slot" : ""}`}
                    onClick={() => {
                      if (editingSlot !== null && editingSlot > 0) setSlotColor(activeLine, editingSlot, color);
                    }}
                  />
                ))}
              </div>
            ) : null}
          </Section>

          <Section title="Uso estimado da imagem">
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5" data-testid="pixel-hardware">
              <span className="text-[#94a3b8]">Cores únicas</span>
              <span>{report.uniqueColors}</span>
              <span className="text-[#94a3b8]">Tiles únicos</span>
              <span data-testid="pixel-unique-tiles">{report.uniqueTiles} de {report.totalTiles} (com flip)</span>
              <span className="text-[#94a3b8]">VRAM</span>
              <span>{(report.vramBytes / 1024).toFixed(1)} KB / 64 KB</span>
              {doc.target === "sprite" ? (
                <>
                  <span className="text-[#94a3b8]">Peças por frame</span>
                  <span>{report.hwSpritesPerFrame} (até 4×4 tiles cada)</span>
                  <span className="text-[#94a3b8]">Por scanline</span>
                  <span className={report.spritesPerScanline > MAX_SPRITES_PER_LINE ? "text-[#f38ba8]" : ""}>
                    {report.spritesPerScanline}/{MAX_SPRITES_PER_LINE}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[#94a3b8]">Mapa</span>
                  <span>{report.tilesX}×{report.tilesY} tiles</span>
                </>
              )}
            </div>
            {report.warnings.length > 0 ? (
              <ul className="mt-1 list-disc pl-4 text-[#f38ba8]" data-testid="pixel-warnings">
                {report.warnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            ) : (
              <p className="mt-1 flex items-center gap-1 text-[#a6e3a1]" data-testid="pixel-hardware-ok"><Icon name="check-circle" size={12} /> Nenhum conflito de pixels detectado</p>
            )}
          </Section>

          <Section title="Camadas" priority={task === "layers"}>
            <PixelLayersPanel doc={doc} layer={layer} onSelect={setLayerIndex} onCommit={commit} onError={setStatus} />
          </Section>

          {task !== "deform" && <Section title="Transformar">
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={() => flip(true)} className="rounded border border-[#313244] px-2 py-0.5" title="Flip horizontal (H) — gratuito no hardware">⇋ Flip H</button>
              <button type="button" onClick={() => flip(false)} className="rounded border border-[#313244] px-2 py-0.5" title="Flip vertical (V)">⇵ Flip V</button>
              <button type="button" onClick={rotate} className="rounded border border-[#313244] px-2 py-0.5" title="90° horário (área quadrada)">⟳ 90°</button>
            </div>
            <label className="mt-1 flex items-center gap-1"><input type="checkbox" checked={moveAll} onChange={(e) => setMoveAll(e.target.checked)} /> Aplicar a todos os quadros e camadas editáveis</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={wrapMove} onChange={(e) => setWrapMove(e.target.checked)} /> Mover com wrap nas bordas</label>
          </Section>}

          <Section title="Exportar para SGDK">
            <p className="text-[#94a3b8]">Folha horizontal de {doc.frames.length} frame(s), PNG 4-bit indexado com PAL{exportLine}; índice 0 transparente.</p>
            <div className="mt-1 flex flex-wrap gap-1">
              <button type="button" onClick={() => copyText(paletteToC(`pal_${sanitizeSymbol(doc.name)}`, doc.palettes[exportLine]), "Paleta CRAM em C")} className="rounded border border-[#313244] px-2 py-0.5">
                Copiar paleta (C)
              </button>
              <button type="button" onClick={() => copyText(resLine(doc, savedPath ? savedPath.replace(/^assets\//, "") : `sprites/${sanitizeSymbol(doc.name)}.png`, projectFps), "Linha do .res")} className="rounded border border-[#313244] px-2 py-0.5">
                Copiar linha .res
              </button>
            </div>
            <p>A linha .res usa o primeiro quadro como tempo fixo a {projectFps} Hz. O C da cena usa os tempos de Animar.</p>
            {savedPath ? <p className="mt-1 break-all text-[#a6e3a1]">{savedPath}</p> : null}
          </Section>
        </div>
      </div>
      <p data-testid="pixel-save-state" role="status" className="shrink-0 px-1 text-[10px] text-[#a6adc8]">
        {!sourceReady ? pendingSource ?? (status
          ? <>{status} <button type="button" className="underline" onClick={() => { setStatus(null); void importFromArt(); }}>Tentar novamente</button></>
          : `Carregando ${source?.name ?? "imagem"}…`) : imagePreview ? "Prévia não aplicada · use Aplicar ou Cancelar no painel da imagem antes de salvar." : isSaved ? `PNG e documento salvos: ${savedPath}.` : "Pixels pendentes · mantidos nesta sessão ao trocar de ferramenta. Salve antes de fechar o aplicativo."}
        {" "}{source?.autoOpen ? "Salvar recurso atualiza os usos compartilhados. Salvar cópia e alterações na estrutura do atlas usam outro recurso para esta instância. Ctrl+Z recupera edições desta sessão." : sourceDocument ? "Salvar atualiza este documento no projeto. Outros objetos podem usar o mesmo recurso. Renomeie para gravar outra cópia." : "Salvar grava este documento no projeto. A imagem de origem permanece preservada. Aplique a cópia à cena quando desejar."}
      </p>

      </div>
    </div>
  );
}

function Section({ title, children, priority = false }: { title: string; children: React.ReactNode; priority?: boolean }) {
  return (
    <section className="rounded-xl border border-[#313244] bg-[#111827] p-2" style={{ order: priority ? -10000 : 0 }}>
      <h4 className="mb-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#7dd3fc]">{title}</h4>
      {children}
    </section>
  );
}

function FrameThumb({ doc, index, active, onSelect }: { doc: PixelDoc; index: number; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid={`pixel-frame-${index}`}
      data-active={active}
      className={`relative flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border bg-[#0b0f19] ${active ? "border-[#7dd3fc]" : "border-[#313244]"}`}
    >
      <PixelFrameCanvas doc={doc} index={index} label={"Quadro " + (index + 1)} scale={Math.max(1, Math.floor(48 / Math.max(doc.width, doc.height)))} className="max-h-14 max-w-14 [image-rendering:pixelated]" />
      <span className="absolute left-1 top-0.5 text-[9px] text-[#94a3b8]">{index + 1}</span>
      <span className="absolute bottom-0.5 right-1 text-[8px] text-[#6c7086]">{doc.frames[index].durationMs}ms</span>
    </button>
  );
}

function ColorEditor({ firstChannel, color, label, onChange, onClose }: { firstChannel: React.Ref<HTMLInputElement>; color: MdColor; label: string; onChange: (c: MdColor) => void; onClose: () => void }) {
  return (
    <div className="mt-1 rounded-lg border border-[#313244] p-1" data-testid="pixel-color-editor"
      role="group" aria-label={`Editar cor ${label}`}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}>
      <div className="flex items-center gap-2">
        <span className="h-5 w-5 rounded border border-black/40" style={{ background: mdColorToCss(color) }} />
        <span className="font-mono">{label} · {mdColorToCss(color)}</span>
        <button type="button" onClick={onClose} aria-label="Fechar editor de cor" className="ml-auto inline-flex items-center text-[#94a3b8] hover:text-[#cdd6f4]"><Icon name="close" size={13} /></button>
      </div>
      {(["R", "G", "B"] as const).map((channel, i) => (
        <label key={channel} className="mt-0.5 flex items-center gap-1">
          <span className="w-3">{channel}</span>
          <input
            type="range"
            min={0}
            max={7}
            value={color[i]}
            ref={i === 0 ? firstChannel : undefined}
            autoFocus={i === 0}
            aria-label={["Vermelho", "Verde", "Azul"][i]}
            data-testid={`pixel-color-${channel}`}
            onChange={(e) => onChange(color.map((c, ci) => (ci === i ? Number(e.target.value) : c)) as MdColor)}
            className="flex-1"
          />
          <span className="w-3 text-right">{color[i]}</span>
        </label>
      ))}
    </div>
  );
}
