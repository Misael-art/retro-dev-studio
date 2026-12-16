import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Icon from "../common/Icon";
import { usePreviewPlayback } from "../common/usePreviewPlayback";
import { studioFrame, studioVideoModes } from "../../core/studioVideoMode";
import { nodeTranslationReason } from "../../core/nodegraph/nodeEngine";
import { persistActiveScene } from "../../core/scenePersistence";
import { useEditorStore } from "../../core/store/editorStore";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { activeVisualCamera } from "../../core/cameraWorkflow";
import { entityEditLock, entityLockScopeKey, resolvedTilemapPlanes } from "../../core/sceneComposition";
import CameraConfigurator from "../inspector/CameraConfigurator";
import SceneArtwork from "../viewport/SceneArtwork";
import ParallaxCanvas from "./ParallaxCanvas";
import { sceneScroll, stripEdge } from "./sceneScroll";
import WaveBandEditor, { wavePreviewTick } from "./WaveBandEditor";
import type {
  RetroFXConfig,
  RetroFXParallaxLayer,
  RetroFXRasterLine,
} from "../../core/ipc/sceneService";

let fxCounter = 0;

const PARALLAX_LOOP_WIDTH = 720;

const DEFAULT_PARALLAX: RetroFXParallaxLayer[] = [
  { id: "p0", name: "Far", speed_x: 1, speed_y: 0, enabled: true },
  { id: "p1", name: "Mid", speed_x: 3, speed_y: 0, enabled: true },
  { id: "p2", name: "Near", speed_x: 5, speed_y: 0, enabled: true },
];

const DEFAULT_RASTER: RetroFXRasterLine[] = [
  { id: "r0", scanline: 128, offset_x: 4, enabled: true },
  { id: "r1", scanline: 160, offset_x: -4, enabled: false },
];

const PARALLAX_ROLE_COPY = [
  {
    label: "Distante",
    subtitle: "fundo",
    accent: "#7dd3fc",
    borderClass: "border-[#7dd3fc]/35",
    bgClass: "bg-[#7dd3fc]/10",
    pattern:
      "radial-gradient(circle at 18% 40%, rgba(226,232,240,0.45) 0 18%, transparent 20%), radial-gradient(circle at 58% 34%, rgba(226,232,240,0.35) 0 12%, transparent 15%), linear-gradient(180deg, rgba(103,232,249,0.2), rgba(15,23,42,0))",
    patternSize: "280px 100%, 260px 100%, 100% 100%",
    top: 24,
    height: 104,
  },
  {
    label: "Intermediária",
    subtitle: "plano médio",
    accent: "#cba6f7",
    borderClass: "border-[#cba6f7]/35",
    bgClass: "bg-[#cba6f7]/10",
    pattern:
      "linear-gradient(160deg, transparent 0 35%, rgba(168,85,247,0.35) 35% 63%, transparent 63% 100%), linear-gradient(200deg, transparent 0 42%, rgba(147,51,234,0.4) 42% 68%, transparent 68% 100%), linear-gradient(180deg, rgba(30,41,59,0.05), rgba(15,23,42,0.45))",
    patternSize: "220px 100%, 180px 100%, 100% 100%",
    top: 132,
    height: 110,
  },
  {
    label: "Próxima",
    subtitle: "primeiro plano",
    accent: "#f9e2af",
    borderClass: "border-[#f9e2af]/35",
    bgClass: "bg-[#f9e2af]/10",
    pattern:
      "linear-gradient(90deg, rgba(245,158,11,0.24) 0 20%, transparent 20% 40%, rgba(251,191,36,0.24) 40% 58%, transparent 58% 76%, rgba(245,158,11,0.24) 76% 100%), linear-gradient(180deg, rgba(251,191,36,0.35), rgba(120,53,15,0.55))",
    patternSize: "120px 100%, 100% 100%",
    top: 242,
    height: 96,
  },
];

function newId(existingIds: string[]) {
  do {
    fxCounter += 1;
  } while (existingIds.includes(`fx_${fxCounter}`));

  return `fx_${fxCounter}`;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function normalizeLayerName(name: string, index: number): string {
  const normalized = name.trim().toLowerCase();
  if (normalized === "bg1" || normalized === "bg1 (far)") {
    return "Far";
  }
  if (normalized === "bg2" || normalized === "bg2 (mid)") {
    return "Mid";
  }
  if (normalized === "bg3" || normalized === "bg3 (near)") {
    return "Near";
  }
  return name.trim() || `Layer ${index + 1}`;
}

function cloneRetroFXConfig(config?: RetroFXConfig | null): RetroFXConfig {
  return structuredClone({
    scroll_entity_id: config?.scroll_entity_id ?? null,
    parallax_layers:
      config?.parallax_layers?.map((layer, index) => ({
        ...layer,
        name: normalizeLayerName(layer.name, index),
      })) ?? [],
    raster_lines: config?.raster_lines ?? [],
  });
}

function serializeRetroFXConfig(config: RetroFXConfig): string {
  return JSON.stringify({
    scroll_entity_id: config.scroll_entity_id ?? null,
    parallax_layers: config.parallax_layers.map((layer, index) => ({
      ...layer,
      name: normalizeLayerName(layer.name, index),
    })),
    raster_lines: config.raster_lines,
  });
}

function moveArrayItem<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) {
    return items;
  }

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function getRoleDescriptor(index: number) {
  return PARALLAX_ROLE_COPY[index] ?? {
    label: `Camada ${index + 1}`,
    subtitle: "camada adicional",
    accent: "#94a3b8",
    borderClass: "border-[#94a3b8]/35",
    bgClass: "bg-[#94a3b8]/10",
    pattern:
      "linear-gradient(90deg, rgba(148,163,184,0.18) 0 25%, transparent 25% 50%, rgba(148,163,184,0.18) 50% 75%, transparent 75% 100%), linear-gradient(180deg, rgba(148,163,184,0.18), rgba(15,23,42,0.35))",
    patternSize: "160px 100%, 100% 100%",
    top: 72 + index * 40,
    height: 92,
  };
}

function getDepthPercent(index: number, total: number): number {
  if (total <= 1) {
    return 50;
  }
  return Math.round((index / (total - 1)) * 100);
}

function wrapOffset(value: number, size: number): number {
  if (!Number.isFinite(value) || size <= 0) {
    return 0;
  }
  return ((value % size) + size) % size;
}

function wrapSignedOffset(value: number, size: number): number {
  if (!Number.isFinite(value) || size <= 0) {
    return 0;
  }
  return (((value % size) + size) % size) - size / 2;
}

interface SpeedControlProps {
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  testId: string;
  onChange: (value: number) => void;
}

function SpeedControl({
  label,
  help,
  value,
  min,
  max,
  testId,
  onChange,
}: SpeedControlProps) {
  const helpId = useId();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#cdd6f4]">
            {label}
          </div>
          <div id={helpId} className="mt-1 text-[11px] leading-5 text-[#7f849c]" title={help}>
            {help}
          </div>
        </div>
        <div className="rounded-full border border-[#313244] bg-[#11111b] px-2.5 py-1 text-[11px] font-mono text-[#f9e2af]">
          {value}
        </div>
      </div>

      <input
        data-testid={`${testId}-range`}
        aria-label={`${label} · controle deslizante`}
        aria-describedby={helpId}
        type="range"
        value={value}
        min={min}
        max={max}
        step={1}
        className="min-h-8 w-full accent-[var(--rds-studio-accent)]"
        onChange={(event) => onChange(clampInteger(Number(event.target.value), min, max))}
      />

      <input
        data-testid={`${testId}-number`}
        data-studio-command={testId.startsWith("retrofx-speed-") ? testId : undefined}
        aria-label={`${label} · valor numérico`}
        aria-describedby={helpId}
        type="number"
        value={value}
        min={min}
        max={max}
        step={1}
        className="w-full rounded-xl border border-[#313244] bg-[#11111b] px-3 py-2 text-right text-sm font-mono text-[#cdd6f4] focus:border-[#cba6f7] focus:outline-none"
        onChange={(event) => onChange(clampInteger(Number(event.target.value), min, max))}
        onKeyDown={(event) => {
          if (
            event.key !== "ArrowUp" &&
            event.key !== "ArrowDown" &&
            event.key !== "ArrowLeft" &&
            event.key !== "ArrowRight"
          ) {
            return;
          }

          event.preventDefault();
          const direction =
            event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : -1;
          const step = event.shiftKey ? 1 : 4;
          onChange(clampInteger(value + direction * step, min, max));
        }}
      />
    </div>
  );
}

function RasterPreview({ lines }: { lines: RetroFXRasterLine[] }) {
  const height = 112;
  const width = 240;
  const activeLines = lines.filter((line) => line.enabled);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-[#313244] bg-[#050816]"
      style={{ width, height }}
    >
      {Array.from({ length: height }, (_, index) => {
        const scanline = Math.round((index / height) * 224);
        const hit = activeLines.find((line) => Math.abs(line.scanline - scanline) < 3);
        const offset = hit ? (hit.offset_x / 320) * width : 0;
        return (
          <div
            key={index}
            className={`absolute h-px w-full ${hit ? "bg-[#cba6f7]/70" : "bg-[#313244]/40"}`}
            style={{ top: index, transform: `translateX(${offset}px)` }}
          />
        );
      })}
      <div className="absolute bottom-2 right-2 rounded-full border border-[#313244] bg-[#11111b]/90 px-2 py-0.5 text-[10px] text-[#7f849c]">
        Prévia de raster
      </div>
    </div>
  );
}

function ParallaxPreview({
  layers,
  previewTime,
  playing,
}: {
  layers: RetroFXParallaxLayer[];
  previewTime: number;
  playing: boolean;
}) {
  const enabledLayers = layers.filter((layer) => layer.enabled);

  return (
    <div className="relative min-h-[360px] overflow-hidden rounded-[28px] border border-[#313244] bg-[linear-gradient(180deg,#0f172a_0%,#101826_38%,#090c14_100%)] shadow-[0_28px_80px_rgba(0,0,0,0.35)]">
      <div className="absolute inset-x-0 top-0 h-40 bg-[radial-gradient(circle_at_20%_20%,rgba(125,211,252,0.24),transparent_35%),radial-gradient(circle_at_70%_10%,rgba(203,166,247,0.22),transparent_32%),linear-gradient(180deg,rgba(30,41,59,0.55),transparent)]" />
      <div className="absolute inset-x-0 bottom-0 h-24 bg-[linear-gradient(180deg,rgba(17,24,39,0),rgba(2,6,23,0.95))]" />
      <div className="absolute inset-y-0 left-1/2 w-px bg-[#f9e2af]/20" />

      <div className="absolute bottom-6 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2">
        <div className="rounded-full border border-[#f9e2af]/40 bg-[#f9e2af]/14 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#f9e2af]">
          Câmera
        </div>
        <div className="h-12 w-12 rounded-2xl border border-[#f9e2af]/30 bg-[linear-gradient(180deg,#f9e2af,#f59e0b)] shadow-[0_12px_24px_rgba(245,158,11,0.28)]" />
      </div>

      <div className="absolute left-4 top-4 rounded-2xl border border-[#313244] bg-[#11111b]/85 px-4 py-3 text-[12px] leading-5 text-[#cdd6f4] backdrop-blur-sm">
        <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#7dd3fc]">
          Prévia animada
        </div>
        <div className="mt-1">
          {playing ? "Simulando movimento contínuo" : "Prévia pausada para ajuste fino"}
        </div>
      </div>

      {enabledLayers.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-[13px] leading-6 text-[#7f849c]">
          Ative pelo menos uma camada para ver o efeito de profundidade no preview.
        </div>
      ) : (
        enabledLayers.map((layer, index) => {
          const descriptor = getRoleDescriptor(index);
          const offsetX = wrapOffset(previewTime * layer.speed_x * 0.045, PARALLAX_LOOP_WIDTH);
          const offsetY = wrapSignedOffset(previewTime * layer.speed_y * 0.015, 64);
          const layerTop = descriptor.top + offsetY;

          return (
            <div
              key={layer.id}
              className="absolute inset-x-0 overflow-hidden"
              style={{ top: layerTop, height: descriptor.height }}
            >
              <div className="absolute left-0 top-0 z-10 rounded-full border border-[#111827]/70 bg-[#111827]/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#e5e7eb]">
                {descriptor.label}
              </div>
              <div
                className="absolute inset-y-0 left-0"
                style={{
                  width: PARALLAX_LOOP_WIDTH * 2,
                  transform: `translate3d(${-offsetX}px, 0, 0)`,
                }}
              >
                <div
                  className="absolute inset-y-0 left-0"
                  style={{
                    width: PARALLAX_LOOP_WIDTH,
                    backgroundImage: descriptor.pattern,
                    backgroundSize: descriptor.patternSize,
                    backgroundRepeat: "repeat-x",
                    opacity: 0.92,
                  }}
                />
                <div
                  className="absolute inset-y-0"
                  style={{
                    left: PARALLAX_LOOP_WIDTH,
                    width: PARALLAX_LOOP_WIDTH,
                    backgroundImage: descriptor.pattern,
                    backgroundSize: descriptor.patternSize,
                    backgroundRepeat: "repeat-x",
                    opacity: 0.92,
                  }}
                />
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

interface RetroFXBuildPlanCardProps {
  scenePath: string | null;
  hasUnsavedChanges: boolean;
  enabledParallaxCount: number;
  enabledRasterCount: number;
  example: boolean;
  failed: boolean;
  saved: boolean;
}

function RetroFXBuildPlanCard({
  scenePath,
  hasUnsavedChanges,
  enabledParallaxCount,
  enabledRasterCount, example, failed, saved,
}: RetroFXBuildPlanCardProps) {
  const scene = useEditorStore(state => state.activeScene);
  const target = useEditorStore(state => state.activeTarget);
  const persistenceLabel = failed ? "Falha ao salvar · alterações mantidas no editor"
    : example ? "Simulação · exemplo fora da cena"
    : hasUnsavedChanges ? "Alteracoes locais ainda nao salvas"
    : !scene?.retrofx ? "Sem configuração na cena"
    : saved ? "Scene JSON sincronizado" : "Cena pendente de gravação";
  const buildLabel = target === "sms"
    ? nodeTranslationReason(target, "effect_parallax") + " " + nodeTranslationReason(target, "effect_raster")
    : example || failed || hasUnsavedChanges || !saved || !scene?.retrofx
      ? "A simulação não comprova emissão. Confira a configuração salva antes de compilar."
      : "Build local pode consumir a configuracao salva atual do scene JSON.";
  const nextStepLabel = !scenePath
    ? "Abra uma cena antes de validar RetroFX no build."
    : example ? "Use o exemplo como rascunho ou cancele."
    : failed ? "Tente salvar novamente ou desfaça a alteração na cena."
    : target === "sms" ? "Simulação e edição da configuração. O emissor autoral não traduz estes efeitos."
    : hasUnsavedChanges || !saved
      ? "Salve o RetroFX para levar estas alteracoes ao scene JSON antes do build."
      : enabledParallaxCount === 0 && enabledRasterCount === 0
        ? "Ative ao menos uma camada ou scanline antes de validar no build."
        : "Pronto para validar no build local, mantendo o status Experimental.";

  return (
    <div
      data-testid="retrofx-build-plan"
      className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4"
    >
      <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#a6e3a1]">
        Plano de emissao
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[12px]">
        <dt className="text-[#64748b]">Cena</dt>
        <dd className="truncate font-medium text-[#e2e8f0]">{scenePath ?? "Nenhuma cena ativa"}</dd>
        <dt className="text-[#64748b]">Persistencia</dt>
        <dd className="font-medium text-[#e2e8f0]">{persistenceLabel}</dd>
        <dt className="text-[#64748b]">Build</dt>
        <dd className="font-medium text-[#e2e8f0]">{studioVideoModes[target].label} · {buildLabel}</dd>
        <dt className="text-[#64748b]">Ativos na cena</dt>
        <dd className="font-medium text-[#e2e8f0]">
          {enabledParallaxCount} parallax / {enabledRasterCount} raster
        </dd>
        <dt className="text-[#64748b]">Proximo passo</dt>
        <dd className="font-medium text-[#e2e8f0]">{nextStepLabel}</dd>
      </dl>
    </div>
  );
}

function EffectHeader({ children }: { children: ReactNode }) {
  return <div className="border-b border-[#313244] bg-[var(--rds-surface-panel)] px-3 py-1">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xs font-semibold text-[var(--rds-text-primary)]">RetroFX <small>Experimental</small></h2>
      <div role="group" aria-label="Tipo de efeito" className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  </div>;
}

export default function RetroFXDesigner({ round }: { round?: { impact: ReactNode; openMotion: () => void } } = {}) {
  const sceneKey = useEditorStore(state => JSON.stringify([state.activeProjectDir, state.activeScenePath, state.activeScene?.scene_id]));
  if (!round) return <SceneRetroFXDesigner key={sceneKey} sceneKey={sceneKey} />;
  const rasterReason = "A receita usa faixas de raster fixas para respeitar o orçamento do VDP.";
  const waveReason = "O emissor de Ondular usa a tabela de rolagem por linha do Mega Drive.";
  return <div className="flex h-full w-full flex-col overflow-auto bg-[var(--rds-surface-panel)]">
    <EffectHeader>
      <span className="rounded-full bg-[#cba6f7] px-3 py-1.5 text-xs font-semibold text-[#111827]">Impacto</span>
      <button type="button" data-testid="retrofx-tab-parallax" className="rounded-full border px-3 py-1.5 text-xs"
        onClick={round.openMotion}>Paralaxe no Canvas</button>
      <button type="button" data-testid="retrofx-tab-raster" className="rounded-full border px-3 py-1.5 text-xs disabled:opacity-55"
        aria-disabled="true" data-tool-hint={rasterReason} title={rasterReason}>Raster livre</button>
      <button type="button" data-studio-command="wave" data-testid="retrofx-tab-wave" className="rounded-full border px-3 py-1.5 text-xs disabled:opacity-55"
        aria-disabled="true" data-tool-hint={waveReason} title={waveReason}>Ondular</button>
    </EffectHeader>
    {round.impact}
    <details className="px-3 pb-3 text-xs">
      <summary className="cursor-pointer">Disponibilidade dos efeitos neste projeto</summary>
      <dl className="mt-2 grid gap-1">
        <dt className="font-semibold">Raster livre</dt><dd>{rasterReason}</dd>
        <dt className="font-semibold">Ondular</dt><dd>{waveReason}</dd>
      </dl>
    </details>
  </div>;
}

function SceneRetroFXDesigner({ sceneKey }: { sceneKey: string }) {
  const activeProjectDir = useEditorStore((state) => state.activeProjectDir);
  const activeScene = useEditorStore((state) => state.activeScene);
  const activeScenePath = useEditorStore((state) => state.activeScenePath);
  const logMessage = useEditorStore((state) => state.logMessage);
  const [parallax, setParallax] = useState<RetroFXParallaxLayer[]>(() =>
    cloneRetroFXConfig(useEditorStore.getState().activeScene?.retrofx).parallax_layers
  );
  const [raster, setRaster] = useState<RetroFXRasterLine[]>(() =>
    cloneRetroFXConfig(useEditorStore.getState().activeScene?.retrofx).raster_lines
  );
  const target = useEditorStore((state) => state.activeTarget);
  const [tab, setTab] = useState<"parallax" | "raster" | "wave">("parallax");
  const activeTab = tab === "wave" && target !== "megadrive" ? "parallax" : tab;
  const [saving, setSaving] = useState(false);
  const [example, setExample] = useState(false);
  const [failed, setFailed] = useState(false);
  const sceneSaved = useEditorStore(state => state.sceneSaveState.status === "saved" && state.sceneSaveState.revision === state.sceneRevision);
  const waveReason = target !== "megadrive"
    ? `${studioVideoModes[target].label} · Ondular só usa o scroll por linha do Mega Drive.` : null;
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(() =>
    cloneRetroFXConfig(useEditorStore.getState().activeScene?.retrofx).parallax_layers[0]?.id ?? null
  );
  const [previewPlaying, setPreviewPlaying] = usePreviewPlayback();
  const layerList = useRef<HTMLDivElement>(null);
  const focusAfterMove = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusAfterMove.current) return;
    const moved = Array.from(layerList.current?.querySelectorAll<HTMLButtonElement>("[data-layer-id]") ?? [])
      .find(button => button.dataset.layerId === focusAfterMove.current);
    focusAfterMove.current = null;
    moved?.focus({ preventScroll: true });
    moved?.scrollIntoView?.({ block: "nearest" });
  }, [parallax]);
  const [previewTime, setPreviewTime] = useState(0);
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null);
  const previewLastTimeRef = useRef<number | null>(null);

  const selectedLayer =
    parallax.find((layer) => layer.id === selectedLayerId) ?? parallax[0] ?? null;
  const enabledParallaxCount = activeScene?.retrofx?.parallax_layers?.filter(layer => layer.enabled).length ?? 0;
  const enabledRasterCount = activeScene?.retrofx?.raster_lines?.filter(line => line.enabled).length ?? 0;
  const [boundId, setBoundId] = useState(activeScene?.retrofx?.scroll_entity_id ?? null);
  const [original, setOriginal] = useState(false);
  const selected = useEditorStore(state => state.selectedEntityId);
  const fps = useEditorStore(state => state.projectFps);
  const width = useEditorStore(state => state.megadriveVideoWidth);
  const height = useEditorStore(state => state.megadriveVideoHeight);
  const locks = useEditorStore(state => state.lockedEntityIdsByScene[entityLockScopeKey(activeProjectDir, activeScenePath)]);
  const frame = studioFrame(target, width, height);
  const md = target === "megadrive" && !example;
  const maps = md ? resolvedTilemapPlanes(activeScene?.entities ?? []).filter(m => m.plane !== "WINDOW") : [];
  const legacy = !boundId && !!(activeScene?.retrofx?.parallax_layers.length || activeScene?.retrofx?.raster_lines.length);
  const chosen = boundId ? maps.find(m => m.entityId === boundId)
    : legacy ? maps.find(m => m.plane === "BG_A")
    : maps.find(m => m.entityId === selected) ?? maps.find(m => m.plane === "BG_B") ?? maps[0];
  const background = activeScene?.entities.find(entity => entity.entity_id === chosen?.entityId);
  const unavailable = md && !!boundId && !chosen;
  const locked = !!chosen && entityEditLock(chosen.entityId, activeScene?.layers, locks ?? []).locked;
  const hidden = chosen && activeScene?.layers?.some(layer => !layer.visible && layer.entity_ids.includes(chosen.entityId));
  const enabled = parallax.filter(layer => layer.enabled);
  const rows = enabled.filter(layer => !layer.vertical_strip);
  const columns = enabled.filter(layer => layer.vertical_strip);
  const stripLimit = columns.length > frame.width / 16 || rows.length > frame.height;
  const hasEffect = enabled.length > 0 || raster.some(line => line.enabled);
  const busy = md && activeScene && hasEffect && (activeScene.retrofx?.wave ? "Ondular" : activeVisualCamera(activeScene) ? "A câmera visual" : null);
  const blocked = unavailable || locked || !!busy || (md && stripLimit);
  const currentRetroFX: RetroFXConfig = {
    ...(boundId ? { scroll_entity_id: boundId } : {}),
    parallax_layers: parallax,
    raster_lines: raster,
  };
  const persistedRetroFX = cloneRetroFXConfig(activeScene?.retrofx);
  const hasUnsavedChanges = !example &&
    serializeRetroFXConfig(currentRetroFX) !== serializeRetroFXConfig(persistedRetroFX);

  const sceneSettings = serializeRetroFXConfig(persistedRetroFX);
  const [loaded, setLoaded] = useState<{ scene: string; base: string } | null>(null);
  const conflict = !!loaded && loaded.base !== sceneSettings && hasUnsavedChanges;
  const draftSettings = serializeRetroFXConfig(currentRetroFX);
  useEffect(() => {
    const local = useEditorStore.getState().retroFXDrafts[sceneKey];
    const config = JSON.parse(local?.draft ?? sceneSettings) as RetroFXConfig;
    setLoaded({ scene: sceneSettings, base: local && local.draft !== sceneSettings ? local.base : sceneSettings });
    setExample(false);
    setBoundId(config.scroll_entity_id ?? null);
    setParallax(config.parallax_layers);
    setRaster(config.raster_lines);
  }, [sceneKey, sceneSettings]);
  useEffect(() => {
    if (loaded?.scene !== sceneSettings || !activeProjectDir || !activeScenePath || example) return;
    useEditorStore.setState(state => {
      const drafts = { ...state.retroFXDrafts };
      if (draftSettings === sceneSettings) {
        if (!drafts[sceneKey]) return state;
        delete drafts[sceneKey];
      } else {
        drafts[sceneKey] = { base: loaded.base, draft: draftSettings };
      }
      return { retroFXDrafts: drafts };
    });
  }, [activeProjectDir, activeScenePath, draftSettings, example, loaded, sceneKey, sceneSettings]);
  useEffect(() => {
    if (sceneSaved) setFailed(false);
  }, [sceneSaved]);

  function cancelDraft() {
    setLoaded({ scene: sceneSettings, base: sceneSettings });
    setExample(false);
    setBoundId(persistedRetroFX.scroll_entity_id ?? null);
    setParallax(persistedRetroFX.parallax_layers);
    setRaster(persistedRetroFX.raster_lines);
  }

  const preview = md && activeScene && activeProjectDir && (maps.length || unavailable) ? (
    <svg data-testid="retrofx-scene" role="img" aria-label={"Prévia de " + (activeScene.display_name ?? activeScene.scene_id)}
      className={`mx-auto block w-full shrink-0 rounded-lg bg-[var(--rds-surface-inset)] ${activeTab === "parallax" ? "h-full" : ""}`}
      style={{ aspectRatio: frame.width / frame.height, maxHeight: "50vh", minHeight: 160 }}
      viewBox={`0 0 ${frame.width} ${frame.height}`}>
      <SceneArtwork scene={activeScene} project={activeProjectDir} target={target}
        scroll={chosen && hasEffect && !original && !stripLimit
          ? sceneScroll(activeScene, currentRetroFX, chosen.entityId, frame, wavePreviewTick(previewTime, fps))
          : undefined} />
    </svg>
  ) : null;

  function animateSky() {
    if (!chosen || parallax.length || locked) return;
    setBoundId(chosen.entityId);
    const sky = { id: newId([]), name: "Céu", speed_x: 1, speed_y: 0, enabled: true };
    setParallax([sky, { ...sky, id: newId([sky.id]), name: "Chão", speed_x: 0 }]);
    setSelectedLayerId(sky.id);
    setOriginal(false);
    setPreviewTime(0);
    setPreviewPlaying(true);
  }

  const plan = <RetroFXBuildPlanCard scenePath={activeScenePath} example={example} failed={failed}
    saved={sceneSaved} hasUnsavedChanges={hasUnsavedChanges} enabledParallaxCount={enabledParallaxCount}
    enabledRasterCount={enabledRasterCount} />;

  useEffect(() => {
    if (!selectedLayerId || parallax.some((layer) => layer.id === selectedLayerId)) {
      return;
    }
    setSelectedLayerId(parallax[0]?.id ?? null);
  }, [parallax, selectedLayerId]);

  useEffect(() => {
    if (!previewPlaying || activeTab === "wave" || (activeTab === "raster" && !md) || (md && !hasEffect)) {
      previewLastTimeRef.current = null;
      return;
    }

    let rafId = 0;
    const tick = (now: number) => {
      if (previewLastTimeRef.current === null) {
        previewLastTimeRef.current = now;
      }
      const delta = Math.min(32, now - previewLastTimeRef.current);
      previewLastTimeRef.current = now;
      setPreviewTime((value) => value + delta);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [activeTab, previewPlaying, md, hasEffect]);

  function updateParallax(id: string, patch: Partial<RetroFXParallaxLayer>) {
    setParallax((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function reorderParallax(sourceId: string, targetId: string) {
    setParallax((items) => {
      const fromIndex = items.findIndex((item) => item.id === sourceId);
      const toIndex = items.findIndex((item) => item.id === targetId);
      return moveArrayItem(items, fromIndex, toIndex);
    });
  }

  function moveLayer(index: number, step: number) {
    const target = parallax[index + step];
    if (!target) return;
    const id = parallax[index].id;
    focusAfterMove.current = id;
    setSelectedLayerId(id);
    reorderParallax(id, target.id);
  }

  function addParallax(vertical = false) {
    if (chosen && !legacy) setBoundId(chosen.entityId);
    const id = newId(parallax.map(layer => layer.id));
    let number = parallax.length + 1;
    const prefix = preview ? "Faixa " : "Camada ";
    while (parallax.some(layer => layer.name === prefix + number)) number++;
    setParallax([...parallax, {
      id, name: prefix + number, enabled: true,
      ...(vertical ? { vertical_strip: true } : {}),
      speed_x: vertical ? 0 : 2,
      speed_y: vertical ? 1 : 0,
    }]);
    setSelectedLayerId(id);
    setOriginal(false);
    if (preview) setPreviewPlaying(true);
  }

  function removeParallax(id: string) {
    setParallax((items) => items.filter((item) => item.id !== id));
  }

  function updateRaster(id: string, patch: Partial<RetroFXRasterLine>) {
    setRaster((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function addRaster() {
    if (chosen && !legacy) setBoundId(chosen.entityId);
    setRaster((items) => [
      ...items,
      { id: newId(items.map((item) => item.id)), scanline: 100, offset_x: 2, enabled: true },
    ]);
  }

  function removeRaster(id: string) {
    setRaster((items) => items.filter((item) => item.id !== id));
  }

  async function applyFX() {
    const state = useEditorStore.getState();
    if (saving || example || conflict || blocked || !activeScene || !activeProjectDir || state.pendingHistorySnapshot
        || state.activeScene !== activeScene || state.activeProjectDir !== activeProjectDir
        || state.activeScenePath !== activeScenePath) return;
    setSaving(true);
    try {
      if (hasUnsavedChanges) {
        const source = state.activeSceneSource ?? activeScene;
        const next = { ...source.retrofx, ...structuredClone(currentRetroFX) };
        // Far/Mid/Near are display aliases. Editing speed must preserve the authored layer name.
        for (const layer of next.parallax_layers) {
          const original = source.retrofx?.parallax_layers.find(entry => entry.id === layer.id);
          const shown = persistedRetroFX.parallax_layers.find(entry => entry.id === layer.id);
          if (original && layer.name === shown?.name) layer.name = original.name;
        }
        state.beginHistoryCapture();
        useEditorStore.setState({
          activeScene: { ...activeScene, retrofx: next },
          activeSceneSource: { ...source, retrofx: structuredClone(next) },
          sceneRevision: state.sceneRevision + 1,
        });
        state.commitHistoryCapture();
      }
      const saved = await persistActiveScene(
        activeProjectDir,
        "RetroFX",
        "Configuracao salva no scene JSON. Emissao para build continua experimental."
      );
      setFailed(!saved);
    } catch (error: unknown) {
      setFailed(true);
      logMessage("error", `[RetroFX] Falha ao salvar configuracao: ${describeError(error)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rds-effects flex h-full w-full flex-col overflow-y-auto bg-[var(--rds-surface-base)]">
      <EffectHeader>
            {(["parallax", "raster", "wave"] as const).map((currentTab) => (
              <button
                key={currentTab}
                type="button"
                data-studio-command={currentTab === "wave" ? "wave" : currentTab === "parallax" ? "layers" : undefined} data-testid={`retrofx-tab-${currentTab}`}
                aria-pressed={activeTab === currentTab}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === currentTab
                    ? "bg-[#cba6f7] text-[#111827]"
                    : "text-[#94a3b8] hover:bg-[#1f2937] hover:text-[#e5e7eb]"
                }`}
                aria-disabled={currentTab === "wave" && !!waveReason}
                aria-describedby={currentTab === "wave" && waveReason ? "retrofx-wave-reason" : undefined}
                data-tool-hint={currentTab === "wave" ? waveReason ?? undefined : undefined}
                onClick={() => { if (currentTab !== "wave" || !waveReason) setTab(currentTab); }}
              >
                {{ parallax: "Paralaxe", raster: "Raster", wave: "Ondular" }[currentTab]}
              </button>
            ))}
      </EffectHeader>
      <div className="flex flex-wrap items-center gap-2 px-3 py-1 text-xs text-[var(--rds-text-primary)]">
        {conflict && <span role="alert">A configuração da cena mudou. O rascunho foi preservado. Cancele o rascunho para usar a versão da cena.</span>}
        {waveReason && <span id="retrofx-wave-reason">{waveReason}</span>}
        {activeTab !== "wave" && <>
          {preview && activeScene && <>
            <strong>{activeScene.display_name || activeScene.scene_id}</strong>
            <label className="flex items-center gap-2">Fundo
              <select data-testid="retrofx-background" aria-label="Fundo de Construir" value={chosen?.entityId ?? ""}
                className="max-w-64 rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-inset)] p-1"
                onChange={event => { setBoundId(event.target.value); setOriginal(false); }}>
                {!chosen && <option value="" disabled>Escolha o mapa</option>}
                {maps.map(map => <option value={map.entityId} key={map.entityId}>
                  {getEntityDisplayName(activeScene.entities.find(entity => entity.entity_id === map.entityId)!)} · Plano {map.plane.slice(-1)}
                </option>)}
              </select>
            </label>
            {background && <button type="button" data-testid="retrofx-open-scene" className="rds-authoring-button" onClick={() =>
              useEditorStore.getState().openStudioEditor({ focus: { task: "scene", entityId: background.entity_id } })
            }>Ver em Construir</button>}
            {legacy && <span>Configuração antiga no Plano A. Escolha o fundo para mudar o destino.</span>}
            {unavailable && <span role="alert">Fundo indisponível. Selecione outro mapa do Plano A ou B.</span>}
            {locked && <span role="alert">Desbloqueie o fundo em Construir para salvar.</span>}
            {hidden && <span role="status">O fundo está oculto em Construir.</span>}
            {hasEffect && chosen && <button type="button" className="rds-authoring-button" aria-pressed={original}
              onClick={() => setOriginal(!original)}>{original ? "Ver efeito" : "Ver original"}</button>}
          </>}
          {md && stripLimit && <span role="alert">Neste modo use até {frame.width / 16} colunas e {frame.height} faixas horizontais. Desligue as excedentes.</span>}
          {busy && <span role="alert">{busy} já controla a rolagem. Desative esse efeito ou desligue as faixas antes de salvar.</span>}
          <span role="status">{example ? "Simulação · exemplo" : hasUnsavedChanges ? "Simulação · rascunho" : "Simulação"}
            {failed && " · Falha ao salvar. Tente novamente."}</span>
          {!example && !hasUnsavedChanges && !parallax.length && !raster.length &&
            <button type="button" className="rds-authoring-button" onClick={() => {
              setExample(true);
              setParallax(structuredClone(DEFAULT_PARALLAX));
              setRaster(structuredClone(DEFAULT_RASTER));
            }}>Simular exemplo</button>}
          {example && <button type="button" className="rds-authoring-button" onClick={() => {
            if (target === "megadrive" && activeScene && !boundId) {
              const available = resolvedTilemapPlanes(activeScene.entities).filter(m => m.plane !== "WINDOW");
              setBoundId((available.find(m => m.entityId === selected) ?? available[0])?.entityId ?? null);
            }
            setExample(false);
          }}>Usar como rascunho</button>}
          {(example || hasUnsavedChanges) && <button type="button" className="rds-authoring-button" onClick={cancelDraft}>Cancelar</button>}
        </>}
      </div>

      {activeTab === "wave" ? <WaveBandEditor key={JSON.stringify([activeProjectDir, activeScenePath])} /> : activeTab === "parallax" ? (
        <div className="rds-depth-grid grid flex-1 gap-3 p-3">
          <section className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-[#313244] bg-[linear-gradient(180deg,#111827,#0b1220)] shadow-[0_18px_50px_rgba(0,0,0,0.22)]">
            <div className="border-b border-[#1f2937] px-4 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#7dd3fc]">
                {preview ? "Paralaxe por faixas" : "Editor visual de profundidade e movimento · Camadas"}
              </div>
              <div className="mt-1 text-[12px] leading-5 text-[#94a3b8]">
                {preview ? "Adicione ↔ para mover linhas ou ↕ para mover colunas. Arraste para mudar a ordem."
                  : "Camadas mais distantes se movem mais devagar. Arraste ou use as setas. O topo da lista fica mais distante."}
              </div>
            </div>

            <div ref={layerList} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
              {preview && !parallax.length && <div className="grid gap-2 text-xs leading-5">
                <button type="button" className="rounded-xl bg-[#cba6f7] px-3 py-2 text-sm font-semibold text-[#111827] disabled:opacity-50"
                  data-testid="retrofx-animate-sky" disabled={!chosen || locked || hidden} onClick={animateSky}>Animar o céu</button>
                <p>Experimente mover a metade superior do fundo e manter a inferior parada. Ajuste a velocidade e clique em Salvar RetroFX.</p>
              </div>}
              {parallax.map((layer, index) => {
                const vertical = !!layer.vertical_strip;
                const strips = vertical ? columns : rows;
                const position = strips.indexOf(layer);
                const extent = vertical ? frame.width : frame.height;
                const range = (i: number) => stripEdge(i, strips.length, extent, vertical);
                const role = getRoleDescriptor(index);
                const depthPercent = getDepthPercent(index, Math.max(parallax.length, 1));
                const isSelected = selectedLayer?.id === layer.id;

                return (
                  <div
                    key={layer.id}
                    data-testid={`retrofx-layer-${layer.id}`}
                    role="group"
                    aria-label={`Camada ${index + 1} de ${parallax.length} · ${layer.name}`}
                    draggable
                    className={`rounded-2xl border px-4 py-3 transition-colors ${
                      isSelected
                        ? `${role.borderClass} ${role.bgClass}`
                        : "border-[#1f2937] bg-[#0b1220] hover:border-[#334155]"
                    } ${draggingLayerId === layer.id ? "opacity-70" : ""}`}
                    onClick={() => setSelectedLayerId(layer.id)}
                    onDragStart={() => {
                      setDraggingLayerId(layer.id);
                      setSelectedLayerId(layer.id);
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (draggingLayerId && draggingLayerId !== layer.id) {
                        reorderParallax(draggingLayerId, layer.id);
                      }
                      setDraggingLayerId(null);
                    }}
                    onDragEnd={() => setDraggingLayerId(null)}
                  >
                    <div className="flex items-start gap-2">
                      <button type="button" data-layer-id={layer.id} data-testid={`retrofx-select-${layer.id}`}
                        aria-pressed={isSelected}
                        aria-label={`Selecionar ${layer.name}, posição ${index + 1} de ${parallax.length}`}
                        className="min-w-0 flex-1 rounded text-left">
                        <span className="block min-w-0">
                          <span className="flex flex-wrap items-center gap-2">
                            <span
                              className="rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-[#111827]"
                              style={{ backgroundColor: role.accent }}
                            >
                              {preview ? "Faixa " + (index + 1) : role.label}
                            </span>
                            <span className="text-[10px] uppercase tracking-[0.16em] text-[#64748b]">
                              {preview ? position < 0 ? "Desligada" : `${vertical ? "Colunas" : "Linhas"} ${range(position)}–${range(position + 1) - 1}` : role.subtitle}
                            </span>
                          </span>
                          <span className="mt-1 block truncate text-sm font-semibold text-[#e5e7eb]">
                            {layer.name}
                          </span>
                        </span>
                      </button>
                      <div className="flex gap-1">
                        {([-1, 1] as const).map(step => {
                          const move = step < 0 ? "Afastar" : "Aproximar";
                          const label = `${move} ${layer.name} · mover para ${step < 0 ? "cima" : "baixo"}`;
                          return <button type="button" key={step}
                            data-testid={`retrofx-move-${step < 0 ? "up" : "down"}-${layer.id}`}
                            className="rds-layer-move" disabled={!parallax[index + step]}
                            aria-label={label} data-tool-hint={label}
                            onClick={event => { event.stopPropagation(); moveLayer(index, step); }}>
                            <Icon name={step < 0 ? "chevron-up" : "chevron-down"} size={18} />
                          </button>;
                        })}
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                        <input
                          type="checkbox"
                          aria-label={`Exibir ${layer.name}`}
                          checked={layer.enabled}
                          className="accent-[#cba6f7]"
                          onChange={(event) =>
                            updateParallax(layer.id, { enabled: event.target.checked })
                          }
                          onClick={(event) => event.stopPropagation()}
                        />
                        visível
                      </label>
                      <button
                        className="rds-effect-remove"
                        type="button" aria-label={`Remover ${layer.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          removeParallax(layer.id);
                        }}
                      >
                        Remover
                      </button>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                      <span className="rounded-full border border-[#313244] bg-[#11111b] px-2 py-1 font-mono text-[#cdd6f4]">
                        X {layer.speed_x}
                      </span>
                      <span className="rounded-full border border-[#313244] bg-[#11111b] px-2 py-1 font-mono text-[#cdd6f4]">
                        Y {layer.speed_y}
                      </span>
                      <span className="text-[#64748b]">{preview ? "px/quadro" : `Profundidade ${depthPercent}%`}</span>
                    </div>

                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#11111b]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: preview ? (layer.enabled ? 100 * (range(position + 1) - range(position)) / extent : 0) + "%" : `${Math.max(18, 100 - depthPercent)}%`,
                          marginLeft: preview && layer.enabled ? 100 * range(position) / extent + "%" : undefined,
                          backgroundColor: role.accent,
                        }}
                      />
                    </div>
                  </div>
                );
              })}

              <button
                className="rounded-2xl border border-dashed border-[#334155] py-3 text-sm font-semibold text-[#94a3b8] transition-colors hover:border-[#cba6f7] hover:text-[#e9d5ff]"
                disabled={!!preview && (!chosen || locked || !!hidden || rows.length >= frame.height)}
                onClick={() => addParallax()}
              >
                + Adicionar camada
              </button>
            </div>
          </section>

          <section className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-[#313244] bg-[linear-gradient(180deg,#111827,#0b1220)] shadow-[0_18px_50px_rgba(0,0,0,0.22)]">
            <div className="border-b border-[#1f2937] px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#f9e2af]">
                    Prévia
                  </div>
                  <div className="mt-1 text-[12px] leading-5 text-[#94a3b8]">
                    {preview ? `${frame.width} × ${frame.height} · ${fps} fps · personagens no primeiro quadro` : "Observe a profundidade antes de salvar."}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    data-testid="retrofx-preview-play"
                    type="button"
                    className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                      previewPlaying
                        ? "bg-[#a6e3a1] text-[#111827]"
                        : "bg-[#1f2937] text-[#cdd6f4] hover:bg-[#2b3544]"
                    }`}
                    onClick={() => setPreviewPlaying((value) => !value)}
                  >
                    {previewPlaying ? "Pausar" : "Reproduzir"}
                  </button>
                  <button
                    type="button"
                    className="rounded-full bg-[#1f2937] px-3 py-1.5 text-xs font-semibold text-[#cdd6f4] transition-colors hover:bg-[#2b3544]"
                    onClick={() => setPreviewTime(0)}
                  >
                    Reiniciar
                  </button>
                </div>
              </div>
            </div>

            <div className={preview
              ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
              : "grid min-h-0 flex-1 gap-4 overflow-y-auto p-4"}>
              {preview ? (
                <ParallaxCanvas frame={frame} layers={parallax} selected={selectedLayer}
                  disabled={!chosen || locked || !!hidden || saving} onSelect={setSelectedLayerId}
                  onAdd={addParallax} onUpdate={updateParallax}>
                  {preview}
                </ParallaxCanvas>
              ) : <ParallaxPreview
                layers={parallax}
                previewTime={previewTime}
                playing={previewPlaying}
              />}

              <div className="grid shrink-0 gap-3 lg:grid-cols-[1fr_240px]">
                <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#f9e2af]">
                    Como ler a prévia
                  </div>
                  <div className="mt-3 grid gap-3 text-[12px] leading-6 text-[#cdd6f4]">
                    {preview ? <>
                      <p>Clique numa seta para nomear a faixa. Escolha o sentido e ajuste os pixels por quadro. Use ■ para parar.</p>
                      <p>A lateral divide a altura em linhas e a base divide a largura em blocos de 16 pixels. O Y da primeira faixa horizontal ativa soma-se a todas as colunas.</p>
                    </> : <><p title="Velocidade X (Speed X) por quadro">
                      Velocidade X controla o deslocamento horizontal da camada.
                    </p>
                    <p title="Velocidade Y (Speed Y) por quadro">
                      Velocidade Y controla o deslocamento vertical da camada.
                    </p>
                    <p>
                      Camadas mais distantes normalmente usam velocidades menores. Camadas próximas podem usar velocidades maiores para dar sensação de profundidade.
                    </p></>}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#f9e2af]">
                    Estado atual
                  </div>
                  <div className="mt-3 space-y-2 text-[12px] text-[#cdd6f4]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#94a3b8]">Camadas visiveis</span>
                      <span>{parallax.filter((layer) => layer.enabled).length}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#94a3b8]">Loop</span>
                      <span>{previewPlaying ? "Ativo" : "Pausado"}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[#94a3b8]">Dica</span>
                      <span>Shift + setas = ajuste fino</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-[#313244] bg-[linear-gradient(180deg,#111827,#0b1220)] shadow-[0_18px_50px_rgba(0,0,0,0.22)]">
            <div className="border-b border-[#1f2937] px-4 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#a6e3a1]">
                Propriedades
              </div>
              <div className="mt-1 text-[12px] leading-5 text-[#94a3b8]">
                Ajuste a camada selecionada com feedback imediato.
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
              {selectedLayer ? (
                <>
                  <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-[0.22em] text-[#64748b]">
                          Camada selecionada
                        </div>
                        <div className="mt-1 text-lg font-semibold text-[#e5e7eb]">
                          {selectedLayer.name}
                        </div>
                      </div>
                      <span className="rounded-full border border-[#313244] bg-[#11111b] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#cdd6f4]">
                        {
                          preview ? "Faixa " + (parallax.indexOf(selectedLayer) + 1) : getRoleDescriptor(
                            parallax.findIndex((layer) => layer.id === selectedLayer.id)
                          ).label
                        }
                      </span>
                    </div>
                  </div>

                  <label className="space-y-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#cdd6f4]">
                      Nome da camada
                    </span>
                    <input
                      type="text"
                      value={selectedLayer.name}
                      data-testid="retrofx-layer-name"
                      className="w-full rounded-2xl border border-[#313244] bg-[#11111b] px-4 py-3 text-sm font-semibold text-[#e5e7eb] focus:border-[#cba6f7] focus:outline-none"
                      onChange={(event) =>
                        updateParallax(selectedLayer.id, { name: event.target.value })
                      }
                    />
                  </label>

                  <label className="flex items-center justify-between rounded-2xl border border-[#1f2937] bg-[#0b1220] px-4 py-3 text-[12px] text-[#cdd6f4]">
                    <span>Camada visível na prévia</span>
                    <input
                      type="checkbox"
                      checked={selectedLayer.enabled}
                      className="accent-[#cba6f7]"
                      onChange={(event) =>
                        updateParallax(selectedLayer.id, { enabled: event.target.checked })
                      }
                    />
                  </label>

                  {(!preview || !selectedLayer.vertical_strip) && <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                    <SpeedControl
                      label="Velocidade X"
                      help={preview ? "Pixels por quadro. Um valor negativo move para a direita." : "Movimento horizontal. Quanto maior a velocidade, mais próxima parece a camada."}
                      value={selectedLayer.speed_x}
                      min={-12}
                      max={12}
                      testId="retrofx-speed-x"
                      onChange={(value) => updateParallax(selectedLayer.id, { speed_x: value })}
                    />
                  </div>}

                  <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                    <SpeedControl
                      label="Velocidade Y"
                      help={preview ? selectedLayer.vertical_strip ? "Positivo sobe, negativo desce. Soma-se ao Y do plano." : "Só o Y da primeira faixa horizontal ativa move o plano inteiro." : "Movimento vertical. Use valores pequenos para deriva ou profundidade extra."}
                      value={selectedLayer.speed_y}
                      min={-12}
                      max={12}
                      testId="retrofx-speed-y"
                      onChange={(value) => updateParallax(selectedLayer.id, { speed_y: value })}
                    />
                  </div>

                <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#cdd6f4]">
                    Leitura pedagogica
                    </div>
                    <div className="mt-3 space-y-3 text-[12px] leading-6 text-[#94a3b8]">
                      <p>
                        Camadas mais distantes geralmente usam `speed X` baixo. Camadas proximas aceitam valores maiores para reforcar a sensacao de camera.
                      </p>
                      <p>
                        O preview do centro atualiza instantaneamente. Use `Pause` para observar melhor o impacto de pequenos ajustes.
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4 text-[12px] leading-6 text-[#94a3b8]">
                  {preview ? "Comece com Animar o céu ou adicione uma camada para mover o fundo inteiro." : "Selecione uma camada na lista para editar nome, visibilidade e velocidades."}
                </div>
              )}
              {preview && <div className="rounded-xl border border-[var(--rds-border-default)] p-3 text-xs leading-5">
                <strong className="block">Câmera e cutscenes</strong>
                <p className="my-2">Para criar uma cutscene, escolha Sequência dirigida. Para acompanhar o jogador, ajuste a paralaxe por plano na câmera. Desligue e salve as faixas de paralaxe e raster antes de ativar a câmera visual.</p>
                <CameraConfigurator />
              </div>}
              {plan}
            </div>

            <div className="border-t border-[#1f2937] p-4">
              <button
                data-testid="retrofx-save"
                className={`w-full rounded-2xl py-3 text-sm font-semibold transition-colors ${
                  saving
                    ? "cursor-not-allowed bg-[#45475a] text-[#6c7086]"
                    : "bg-[#cba6f7] text-[#111827] hover:bg-[#b4a0e0]"
                }`}
                disabled={saving || example || conflict || blocked || !activeScene || !activeProjectDir || (!activeScene.retrofx && !hasUnsavedChanges)}
                onClick={() => void applyFX()}
              >
                {saving ? "Salvando..." : "Salvar RetroFX"}
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div className="rds-raster-grid grid flex-1 gap-3 p-3 xl:grid-cols-[minmax(0,1fr)_280px]">
          <section className="flex min-h-0 flex-col overflow-hidden rounded-3xl border border-[#313244] bg-[linear-gradient(180deg,#111827,#0b1220)] shadow-[0_18px_50px_rgba(0,0,0,0.22)]">
            <div className="border-b border-[#1f2937] px-4 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#cba6f7]">
                Raster
              </div>
              <div className="mt-1 text-[12px] leading-5 text-[#94a3b8]">
                Offset horizontal aplicado por scanline. Mantido como editor auxiliar.
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
              {raster.map((line) => (
                <div
                  key={line.id}
                  className={`rounded-2xl border p-4 ${
                    line.enabled
                      ? "border-[#313244] bg-[#0b1220]"
                      : "border-[#313244]/40 bg-[#0b1220]/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-[#e5e7eb]">
                        Scanline {line.scanline}
                      </div>
                      <div className="mt-1 text-[11px] text-[#94a3b8]">
                        Offset {line.offset_x}px
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                        <input
                          type="checkbox"
                          aria-label={`Exibir linha ${line.scanline}`}
                          checked={line.enabled}
                          className="accent-[#cba6f7]"
                          onChange={(event) =>
                            updateRaster(line.id, { enabled: event.target.checked })
                          }
                        />
                        visível
                      </label>
                      <button
                        className="rds-effect-remove"
                        type="button" aria-label={`Remover linha ${line.scanline}`}
                        onClick={() => removeRaster(line.id)}
                      >
                        Remover
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-3 md:grid-cols-2">
                    <SpeedControl
                      label={`Linha de varredura · ${line.id}`}
                      help="Define a linha em que o deslocamento horizontal passa a valer."
                      value={line.scanline}
                      min={0}
                      max={223}
                      testId={`retrofx-raster-scanline-${line.id}`}
                      onChange={(value) => updateRaster(line.id, { scanline: value })}
                    />
                    <SpeedControl
                      label={`Deslocamento X · linha ${line.scanline}`}
                      help="Deslocamento horizontal dessa faixa de scanlines."
                      value={line.offset_x}
                      min={-319}
                      max={319}
                      testId={`retrofx-raster-offset-${line.id}`}
                      onChange={(value) => updateRaster(line.id, { offset_x: value })}
                    />
                  </div>
                </div>
              ))}

              <button
                className="rounded-2xl border border-dashed border-[#334155] py-3 text-sm font-semibold text-[#94a3b8] transition-colors hover:border-[#cba6f7] hover:text-[#e9d5ff]"
                onClick={addRaster}
              >
                + Add Scanline
              </button>
            </div>
          </section>

          <section className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-3xl border border-[#313244] bg-[linear-gradient(180deg,#111827,#0b1220)] p-4 shadow-[0_18px_50px_rgba(0,0,0,0.22)]">
            <div className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#cba6f7]">
              Prévia de raster
            </div>
            {preview}
            <RasterPreview lines={raster} />
              <div className="rounded-2xl border border-[#1f2937] bg-[#0b1220] p-4 text-[12px] leading-6 text-[#94a3b8]">
                Use scanlines para quebrar a imagem em faixas com offsets diferentes. O efeito continua experimental e serve como apoio visual rapido.
              </div>
              {plan}
              <button
                data-testid="retrofx-save"
                className={`mt-auto w-full rounded-2xl py-3 text-sm font-semibold transition-colors ${
                saving
                  ? "cursor-not-allowed bg-[#45475a] text-[#6c7086]"
                  : "bg-[#cba6f7] text-[#111827] hover:bg-[#b4a0e0]"
              }`}
              disabled={saving || example || conflict || blocked || !activeScene || !activeProjectDir || (!activeScene.retrofx && !hasUnsavedChanges)}
              onClick={() => void applyFX()}
            >
              {saving ? "Salvando..." : "Salvar RetroFX"}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}
