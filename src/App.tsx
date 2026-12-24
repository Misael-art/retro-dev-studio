import { useCodeFocusStore, logicSelectionKey } from "./core/codeFocusStore";
import { deserializeNodeGraph } from "./core/nodegraph/nodeDefinitions";
import { summarizeRules } from "./core/nodegraph/ruleSummary";
import { inspectRule } from "./core/nodegraph/blockRules";
import WorkspaceActivityBar, { WORKSPACE_ITEMS } from "./components/common/WorkspaceActivityBar";
import PlatformPortDialog from "./components/common/PlatformPortDialog";
import { useSmsProject, type SmsMode } from "./components/common/SmsForgeProject";
import { sceneHardwareSummary, type StudioVideoTarget } from "./core/studioVideoMode";
import { SmsPoseBrowser, SmsRoundFields } from "./components/common/SmsAuthoring";
import type { SmsRoundProfile } from "./core/smsFightScene";
import CommandHint from "./components/common/CommandHint";
import ProjectStartWizard from "./components/common/ProjectStartWizard";
import ImageIngress from "./components/artstudio/ImageIngress";
import RomDropDecompile from "./components/tools/RomDropDecompile";
import Icon, { type IconName } from "./components/common/Icon";
import StudioAppearancePicker from "./components/common/StudioAppearancePicker";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useFloatingStudioPanels } from "./components/common/useFloatingStudioPanels";
import { APP_COMMAND_EVENT, requestAppCommand, useSceneAttentionStore } from "./core/sceneAttentionStore";
import { dispatchTilemapHistory } from "./core/tilemapCells";
import { dispatchGraphHistory } from "./core/nodegraph/graphHistory";
import { open } from "@tauri-apps/plugin-dialog";
import { MugenCompatibilityPanel } from "./components/common/MugenCompatibilityPanel";
import MugenSourceReviewPanel from "./components/common/MugenSourceReviewPanel";
import Dialog from "./components/common/Dialog";
import type { MugenReviewOptions } from "./core/mugenReview";
import {
  loadMugenImportReports,
  summarizeLosses,
  type LoadedMugenReport,
} from "./core/mugenCompatibility";
import {
  Group,
  Panel,
  type GroupImperativeHandle,
  type PanelImperativeHandle,
  useDefaultLayout,
} from "react-resizable-panels";
import Console from "./components/common/Console";
import LayoutSplitter, { type LayoutResizeIntent } from "./components/common/LayoutSplitter";
import WorkspaceTabs from "./components/common/WorkspaceTabs";
import SceneWorkspaceDock from "./components/common/SceneWorkspaceDock";
import { useTransientProjectPane } from "./components/common/useTransientProjectPane";
import { PaletteSummary } from "./components/inspector/PalettePanel";
import { StudioContextBar } from "./components/common/StudioContextBar";
import SceneHistoryDialog from "./components/common/SceneHistoryDialog";
import DeliveryPanel from "./components/tools/DeliveryPanel";
import UnifiedTopBar, {
  type UnifiedTopBarSection,
} from "./components/common/UnifiedTopBar";
import HierarchyPanel from "./components/hierarchy/HierarchyPanel";
import { buildTilemapAuthoringBrush } from "./core/entityAuthoring";
import { parseRuntimeLink } from "./core/runtimeLink";
import { setNextAudioImportPath } from "./core/audioImport";
import { setNextImageImportPath } from "./core/sceneryImport";
import LayerPanel from "./components/hierarchy/LayerPanel";
import type { ToolTab, ToolWorkspace } from "./components/tools/ToolsPanel";
import { buildProject, generateCCode, validateProject } from "./core/ipc/buildService";
import {
  emulatorGetCoreEpoch,
  emulatorLoadRom,
  emulatorObserve,
  emulatorStop,
  emulatorVramUsage,
  captureRomScene,
  getAudioOutputTelemetry,
  emulatorInputObservation,
  readReceivedAudioSamples,
  type AudioOutputTelemetry,
  type EmulatorVramUsage,
} from "./core/ipc/emulatorService";
import { joinInputConsumption, type InputConsumption } from "./core/inputConsumption";
import { inspectRomMastering } from "./core/ipc/projectCapabilityService";
import { getHwStatus } from "./core/ipc/hwService";
import {
  authorizeProjectAssetScope,
  createProjectFromTemplate,
  importExternalProject,
  importSgdkProject,
  listExternalImportProfiles,
  listProjectTemplates,
  openProjectDialog,
  openProjectPath,
  openProjectSourcePath,
  previewProjectDestination,
  suggestProjectBaseDir,
  type ExternalImportProfileSummary,
  type ProjectDestinationPreview,
  type ProjectSettingsPayload,
  type ProjectSettingsSnapshot,
  type ProjectTemplateSummary,
  getProjectSettings,
  setProjectTarget,
  updateProjectSettings,
} from "./core/ipc/projectService";
import { pollProjectAssetChanges } from "./core/ipc/projectWatcherService";
import {
  getSceneData,
  switchScene,
  type Entity,
  type Scene,
} from "./core/ipc/sceneService";
import {
  useEditorStore,
  type EditorWorkspace,
  type JoypadObservation,
  type JoypadTransition,
} from "./core/store/editorStore";
import {
  clearSceneDraft,
  flushPendingEdits,
  hydrateSceneResult,
  loadSceneDraft,
  persistActiveScene,
  reloadSceneFromDisk,
  restoreSceneDraft,
  saveActiveSceneDraft,
  sceneDraftDiffersFromActiveSource,
  SCENE_DRAFT_DELAY_MS,
  type SceneDraftRecord,
} from "./core/scenePersistence";
import {
  detectRomDependency,
  getThirdPartyStatus,
  installThirdPartyDependency,
  listProjectAssets,
  type ThirdPartyDependencyId,
} from "./core/ipc/toolsService";
import {
  getLiveBuildBlockReason,
  getLiveToolbarIndicator,
  getLiveBuildWarningSummary,
  isLiveValidationStateMatchingRevision,
  isValidSceneDraftReceipt,
  useLiveValidationController,
} from "./core/validation/liveValidationController";
import {
  buildAreaForTarget,
  createFallbackDiagnostic,
  importAreaForProfile,
  normalizeBuildDiagnostics,
  type ActionableDiagnostic,
} from "./core/diagnostics";
import { classifyImageAssetInstantiation } from "./core/assetInstantiation";
import {
  createSpriteEntityFromAsset,
  createTilemapEntityFromAsset,
} from "./core/editorEntityFactory";
import { getEntityDisplayName } from "./core/entityDisplay";
import { nativeAnimationNames } from "./core/characterTimeline";
import { parseStudioContext } from "./core/studioContext";
import {
  getPreferredSceneEntity,
  resolveSceneWorkspaceContext,
} from "./core/sceneWorkspaceContext";
import { resolveSceneWorldMetrics } from "./core/sceneWorldModel";
import {
  DEFAULT_SHORTCUTS,
  assetPathFromCommand,
  contextualToolCommands,
  resolveToolControl,
  getPaletteCommands,
  findShortcutConflicts,
  formatShortcutKeys,
  getShortcutLabel,
  getShortcutTitle,
  groupShortcutsByGroup,
  loadShortcutCustomizations,
  projectAssetCommands,
  resetShortcutCustomizations,
  resolveShortcutCommand,
  saveShortcutCustomizations,
  searchCommands,
  updateShortcutBinding,
  type CommandSearchResult,
  type ShortcutCommand,
  type ShortcutConflict,
} from "./core/shortcuts";
import {
  DEFAULT_SCENE_DESK,
  defaultSceneDocks,
  moveSceneDockPanel,
  getLayoutStorageKeyForDensity,
  getShellDensity,
  normalizeTimelinePercent,
  placeScenePanels,
  readWorkspaceLayout,
  readWorkspaceLayoutProfiles,
  saveWorkspaceLayoutProfile,
  type WorkspaceLayoutSnapshot,
  resolveWorkspaceShellConfig,
  fitWorkspaceLayout,
  type LayoutMap,
  type ProjectPanelTab,
  type SceneDesk,
  type SceneDeskPreferences,
} from "./core/workspaceLayout";
import {
  SHELL_PERSONAS,
  getShellPersonaLabel,
  isSurfaceVisibleForPersona,
  loadShellPersona,
  saveShellPersona,
  type ShellPersona,
} from "./core/surfaceRegistry";
import {
  getPersonaSuggestion,
  getProductMetricsSnapshot,
  recordProductMetric,
  type ProductMetricEvent,
} from "./core/productMetrics";
import {
  buildSgdkCapabilityMatrix,
  formatSgdkImportSummaryKind,
  type CapabilityTone,
  type SgdkImportSummary,
} from "./core/sgdkLogicDiagnostics";

const ExplorerWorkspace = lazy(() => import("./components/explorer/ExplorerWorkspace"));
const InspectorPanel = lazy(() => import("./components/inspector/InspectorPanel"));
const ToolsPanel = lazy(() => import("./components/tools/ToolsPanel"));
const ViewportPanel = lazy(() => import("./components/viewport/ViewportPanel"));
const CharacterTimelinePanel = lazy(() => import("./components/artstudio/CharacterTimelinePanel"));
const SmsRoundTimeline = lazy(() => import("./components/artstudio/SmsRoundTimeline"));

function looksLikeRuntimeDependencyFailure(message: string): boolean {
  const lower = message.toLowerCase();
  return [
    "toolchain",
    "sgdk",
    "pvsneslib",
    "java",
    "jdk",
    "libretro",
    "make",
    "bash",
    "msvc",
    "cl.exe",
    "webdriver",
    "tauri-driver",
  ].some((token) => lower.includes(token));
}

function formatBuildFailureSummary(errorLines: string[]): string {
  const tail = errorLines.slice(-6).join("\n");
  if (tail.length === 0) {
    return "Build falhou sem linhas de erro no log. Acesse a aba Runtime Setup (Debug > Ferramentas > Runtime Setup), clique Revalidar e verifique o Console para o historico completo.";
  }
  const setupHint = looksLikeRuntimeDependencyFailure(tail)
    ? "\n\nAcao: abra a aba Runtime Setup (Debug > Ferramentas > Runtime Setup), clique Revalidar e corrija a dependencia indicada antes de tentar novamente."
    : "\n\nAcao: revise as mensagens de erro acima, corrija o problema no projeto e clique Build & Run novamente.";
  return `Build falhou. Erros:\n${tail}${setupHint}`;
}

function formatEmulatorFailureMessage(message: string): string {
  if (looksLikeRuntimeDependencyFailure(message)) {
    return `Emulador: ${message}\n\nAcao: acesse a aba Runtime Setup (Debug > Ferramentas > Runtime Setup), clique Revalidar e confirme que o core Libretro esta instalado antes de carregar a ROM novamente.`;
  }
  return `Emulador: ${message}`;
}

function ToolbarButton({
  label,
  onClick,
  disabled = false,
  accent = "default",
  testId,
  title,
  describedBy,
  iconOnly = false,
  icon,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  accent?: "default" | "primary" | "success" | "danger";
  testId?: string;
  title?: string;
  iconOnly?: boolean;
  describedBy?: string;
  icon?: IconName;
}) {
  const palette =
    accent === "primary"
      ? "bg-[var(--rds-accent)] text-[var(--rds-on-accent)] hover:bg-[var(--rds-accent-hover)]"
      : accent === "success"
        ? "bg-[var(--rds-status-success)] text-[var(--rds-status-success-text)] hover:bg-[var(--rds-status-success-hover)]"
        : accent === "danger"
          ? "bg-[var(--rds-action-danger)] text-[var(--rds-on-accent)] hover:bg-[var(--rds-status-error-hover)]"
          : "bg-[var(--rds-surface-control)] text-[var(--rds-text-secondary)] hover:bg-[var(--rds-surface-control-hover)]";

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      title={title ?? label}
      data-tool-hint={iconOnly ? title ?? label : undefined}
      aria-describedby={describedBy}
      className={`inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs font-semibold leading-none transition-colors ${palette} disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {icon ? <Icon name={icon} size={18} /> : null}
      <span className={iconOnly ? "sr-only" : undefined}>{label}</span>
    </button>
  );
}



const DESKTOP_WINDOW_ACTIONS = [
  { id: "minimize", method: "minimize", label: "Minimizar janela", icon: "minus" },
  { id: "maximize", method: "toggleMaximize", label: "Maximizar ou restaurar janela", icon: "window-maximize" },
  { id: "close", method: "close", label: "Fechar RetroDev Studio", icon: "close" },
] as const satisfies readonly { id: string; method: "minimize" | "toggleMaximize" | "close"; label: string; icon: IconName }[];

const LAYOUT_STORAGE_KEY = "retrodev-shell-saved-layout";

function workspaceLayoutKey(workspace: EditorWorkspace, density: ReturnType<typeof getShellDensity>) {
  return getLayoutStorageKeyForDensity(`${LAYOUT_STORAGE_KEY}::${workspace}`, density);
}
const WORKSPACE_GUIDE_STORAGE_KEY = "retrodev-workspace-guide-expanded";
const SRAM_SIZE_OPTIONS = [2048, 8192, 16384, 32768, 65536];

function projectSettingsToPayload(
  settings: ProjectSettingsSnapshot
): ProjectSettingsPayload {
  return {
    target: settings.target,
    region: settings.region,
    video_standard: settings.video_standard,
    video_width: settings.video_width,
    video_height: settings.video_height,
    video_interlace: settings.video_interlace,
    internal_rom_name: settings.internal_rom_name,
    sram: { ...settings.sram },
    save_slots: settings.save_slots,
    debug_overlay: settings.debug_overlay,
  };
}

function projectSettingsWarnings(settings: ProjectSettingsPayload): string[] {
  const warnings: string[] = [];
  if (settings.target === "megadrive" && settings.sram.enabled) {
    warnings.push("SRAM sera declarada no header da ROM Mega Drive no proximo build.");
    warnings.push(
      "Build precisa passar antes de tratar save como funcional; runtime save depende de observacao Libretro/AAA."
    );
  } else if (settings.target === "megadrive") {
    warnings.push("SRAM off: ROM Mega Drive nao vai declarar backup RAM.");
  } else if (settings.sram.enabled) {
    warnings.push(
      "SRAM configurada fica preparada no schema, mas o build atual so aplica header SRAM no Mega Drive."
    );
  }

  warnings.push(
    "Save runtime ainda nao comprovado: use Build & Run e ROM report antes de tratar save como funcional."
  );

  if (settings.debug_overlay) {
    warnings.push(
      "Debug overlay sera tratado como contrato de build/runtime, sem prometer HUD final no jogo."
    );
  }

  return warnings;
}

function mergeProjectSettingsWarnings(
  settings: ProjectSettingsSnapshot,
  localWarnings: string[]
): ProjectSettingsSnapshot {
  const warnings = [...settings.warnings, ...localWarnings].filter(
    (warning, index, all) => all.indexOf(warning) === index
  );
  return { ...settings, warnings };
}

const EXECUTABLE_COMMAND_IDS = new Set([
  "project.open",
  "scene.save",
  "build.run",
  "build.validate",
  "code.generate",
  "edit.undo",
  "edit.redo",
  "layout.focus",
  "layout.save",
  "layout.restore",
  "commandPalette.open",
  "shortcuts.edit",
  "workspace.scene",
  "workspace.logic",
  "workspace.artstudio",
  "tools.runtimeSetup",
  "tools.assetBrowser",
  "console.open",
  "emulator.play",
  "emulator.stop",
]);

type FirstSuccessStep = {
  label: string;
  detail: string;
  tone: "info" | "warn" | "success";
};

function getTargetLabel(target: StudioVideoTarget) {
  if (target === "sms") return "Master System";
  return target === "megadrive" ? "Mega Drive" : "SNES";
}

function sanitizeProjectDirName(projectName: string) {
  const sanitized = projectName
    .trim()
    .split("")
    .map((character) =>
      /[A-Za-z0-9_-]/.test(character) ? character : "_"
    )
    .join("")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "");

  return sanitized || "Projeto";
}

function joinProjectPathPreview(baseDir: string, leafName: string) {
  if (!baseDir.trim()) {
    return leafName;
  }

  const normalizedBaseDir = baseDir.replace(/[\\/]+$/, "");
  const separator = normalizedBaseDir.includes("\\") ? "\\" : "/";
  return `${normalizedBaseDir}${separator}${leafName}`;
}

function getDefaultTemplateId(templates: ProjectTemplateSummary[]) {
  const builtinReady =
    templates.find((template) => template.id === "starter_guided" && template.available) ??
    templates.find((template) => template.id === "empty" && template.available) ??
    templates.find(
      (template) => template.available && template.source_kind !== "external_sgdk"
    );

  if (builtinReady) {
    return builtinReady.id;
  }

  const externalReady = templates.find(
    (template) => template.available && template.source_kind === "external_sgdk"
  );
  return externalReady?.id ?? templates[0]?.id ?? "";
}

function getTemplateFirstSuccessSteps({
  template,
  target,
  availability,
  donorPath,
}: {
  template: ProjectTemplateSummary;
  target: StudioVideoTarget;
  availability: {
    available: boolean;
    readyToCreate: boolean;
    reason: string;
  };
  donorPath: string;
}): FirstSuccessStep[] {
  const targetLabel = getTargetLabel(target);
  const steps: FirstSuccessStep[] = [];

  if (template.source_kind === "external_sgdk") {
    steps.push(
      donorPath.trim()
        ? {
            label: "Pasta doadora configurada",
            detail:
              "O wizard vai montar o template a partir da pasta escolhida, sem depender de caminhos absolutos deste host.",
            tone: "success",
          }
        : {
            label: "Escolher pasta doadora SGDK",
            detail:
              availability.reason ||
              "Selecione a pasta doadora antes de criar este template experimental.",
            tone: "warn",
          }
    );
  }

  steps.push({
    label: `Criar o projeto em ${targetLabel}`,
    detail: availability.readyToCreate
      ? "O projeto abre diretamente no Scene workspace, com a cena inicial hidratada no shell atual."
      : "Assim que a configuracao minima estiver pronta, o wizard cria o projeto e abre a cena inicial.",
    tone: availability.readyToCreate ? "success" : "info",
  });

  steps.push(
    template.id === "empty"
      ? {
          label: "Instanciar o primeiro asset",
          detail:
            "Abra o Asset Browser no Scene workspace para colocar o primeiro sprite ou tilemap antes do playtest.",
          tone: "info",
        }
      : {
          label: "Revisar a cena inicial",
          detail:
            "Confirme entidades, camadas e Inspector no Scene workspace antes de ir para o emulador.",
          tone: "info",
        }
  );

  steps.push({
    label: `Rodar Build & Run (${targetLabel})`,
    detail:
      "Use o Game workspace para compilar e validar a ROM no emulador integrado sem sair do fluxo canonico.",
    tone: "info",
  });

  return steps;
}

type WorkspaceGuideAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  accent?: "default" | "primary" | "success" | "danger";
  title?: string;
};

type WorkspaceGuide = {
  eyebrow: string;
  title: string;
  summary: string;
  checkpoints?: string[];
  detail: string;
  signal?: {
    tone: "info" | "warn" | "error" | "success";
    label: string;
  };
  actions: WorkspaceGuideAction[];
};

function getInitialWorkspaceGuideExpanded() {
  if (typeof localStorage === "undefined") {
    return false;
  }
  return localStorage.getItem(WORKSPACE_GUIDE_STORAGE_KEY) === "true";
}

function WorkspaceGuideCard({ guide }: { guide: WorkspaceGuide }) {
  const [expanded, setExpanded] = useState(getInitialWorkspaceGuideExpanded);
  const signalToneClass =
    guide.signal?.tone === "error"
      ? "border-[#f38ba8]/35 bg-[#f38ba8]/10 text-[#f38ba8]"
      : guide.signal?.tone === "warn"
        ? "border-[#fab387]/35 bg-[#fab387]/10 text-[#fab387]"
        : guide.signal?.tone === "success"
          ? "border-[#a6e3a1]/35 bg-[#a6e3a1]/10 text-[#a6e3a1]"
          : "border-[#89b4fa]/35 bg-[#89b4fa]/10 text-[#89b4fa]";
  const primaryActions = guide.actions.slice(0, expanded ? 2 : 1);
  const secondaryActions = expanded ? guide.actions.slice(2) : [];

  function toggleExpanded() {
    setExpanded((current) => {
      const next = !current;
      localStorage.setItem(WORKSPACE_GUIDE_STORAGE_KEY, String(next));
      return next;
    });
  }

  return (
    <section
      data-testid="workspace-guide"
      data-expanded={expanded ? "true" : "false"}
      title={`${guide.title} — ${guide.summary}`}
      className={`mx-4 mt-2 rounded-xl border border-[#313244] bg-[var(--rds-surface-panel)] px-3 shadow-[0_12px_24px_rgba(0,0,0,0.16)] ${
        expanded ? "py-2.5" : "py-1.5"
      }`}
    >
      <div className={`flex gap-2 ${expanded ? "flex-col lg:flex-row lg:items-center" : "items-center"} lg:justify-between`}>
        <div className="min-w-0 flex-1">
          <p className={`${expanded ? "block" : "hidden"} text-[10px] font-semibold uppercase tracking-[0.22em] text-[#89b4fa]`}>
            {guide.eyebrow}
          </p>
          <h2
            title={guide.title}
            className={expanded ? "mt-1 text-sm font-semibold text-[#e2e8f0]" : "mt-0.5 truncate text-xs font-semibold text-[#e2e8f0]"}
          >
            {guide.title}
          </h2>
          {expanded ? (
            <p className="mt-1 text-[11px] leading-5 text-[#cbd5e1]">{guide.summary}</p>
          ) : null}
          {expanded && guide.checkpoints?.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5" data-testid="workspace-guide-checkpoints">
              {guide.checkpoints.map((checkpoint) => (
                <span
                  key={checkpoint}
                  title={checkpoint}
                  className="inline-flex items-center rounded-full border border-[#313244] bg-black/15 px-2 py-1 text-[10px] font-medium text-[#bac2de]"
                >
                  {checkpoint}
                </span>
              ))}
            </div>
          ) : null}
          {guide.signal && (expanded || guide.signal.tone === "warn" || guide.signal.tone === "error") ? (
            <div
              data-testid="workspace-guide-signal"
              className={`mt-2 inline-flex max-w-full items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold ${signalToneClass}`}
            >
              {guide.signal.label}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 lg:max-w-[20rem] lg:justify-end">
          {primaryActions.map((action) => (
            <ToolbarButton
              key={action.label}
              label={action.label}
              onClick={action.onClick}
              disabled={action.disabled}
              accent={action.accent}
              title={action.title}
            />
          ))}
          <button
            type="button"
            onClick={toggleExpanded}
            className="rounded border border-[#313244] bg-[#11111b] px-2 py-1 text-xs font-semibold text-[#a6adc8] transition-colors hover:border-[#89b4fa] hover:text-[#89b4fa]"
          >
            {expanded ? "Compactar guia" : "Expandir guia"}
          </button>
        </div>
      </div>
      {expanded ? (
      <details className="mt-2 rounded-xl border border-[#1f2937] bg-black/10 px-3 py-2">
        <summary className="cursor-pointer text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7f849c]">
          Contexto e atalhos
        </summary>
        <p className="mt-2 text-[11px] leading-5 text-[#94a3b8]">{guide.detail}</p>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] text-[#7f849c]">
          <span className="rounded-full border border-[#1f2937] bg-black/10 px-2 py-1">
            Rail: troca workspace
          </span>
          <span className="rounded-full border border-[#1f2937] bg-black/10 px-2 py-1">
            Presets: reorganizam o shell
          </span>
          <span className="rounded-full border border-[#1f2937] bg-black/10 px-2 py-1">
            Tools: painel contextual
          </span>
        </div>
        {secondaryActions.length > 0 ? (
          <div className="mt-3 border-t border-[#1f2937] pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#64748b]">
              Mais acoes
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {secondaryActions.map((action) => (
                <ToolbarButton
                  key={action.label}
                  label={action.label}
                  onClick={action.onClick}
                  disabled={action.disabled}
                  accent={action.accent}
                  title={action.title}
                />
              ))}
            </div>
          </div>
        ) : null}
      </details>
      ) : null}
    </section>
  );
}

function TemplateFirstSuccessCard({
  templateName,
  targetLabel,
  steps,
}: {
  templateName: string;
  targetLabel: string;
  steps: FirstSuccessStep[];
}) {
  function toneClass(tone: FirstSuccessStep["tone"]) {
    if (tone === "success") {
      return "border-[#a6e3a1]/25 bg-[#a6e3a1]/10 text-[#a6e3a1]";
    }
    if (tone === "warn") {
      return "border-[#fab387]/25 bg-[#fab387]/10 text-[#fab387]";
    }
    return "border-[#89b4fa]/25 bg-[#89b4fa]/10 text-[#89b4fa]";
  }

  return (
    <div
      data-testid="template-first-success"
      className="rounded border border-[#313244] bg-[#11111b] p-3 text-[10px] text-[#7f849c]"
    >
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#94e2d5]">
            Primeiro sucesso
          </p>
          <p className="mt-1 text-[#cdd6f4]">
            Caminho recomendado para <span className="font-semibold">{templateName}</span>
          </p>
          <p className="mt-1 leading-5 text-[#94a3b8]">
            Fluxo canonico desta escolha: <span className="font-semibold text-[#cdd6f4]">Scene</span>{" "}
            primeiro, depois <span className="font-semibold text-[#cdd6f4]">Game</span> para o
            playtest em {targetLabel}.
          </p>
        </div>
        <span className="rounded-full border border-[#313244] bg-[#181825] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.16em] text-[#cdd6f4]">
          {targetLabel}
        </span>
      </div>

      <ol className="mt-3 grid gap-2 md:grid-cols-2">
        {steps.map((step, index) => (
          <li
            key={`${step.label}-${index}`}
            className="rounded border border-[#313244] bg-[#181825] px-3 py-2"
          >
            <div className="flex items-start gap-2">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0b1020] text-[9px] font-semibold text-[#cba6f7]">
                {index + 1}
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[11px] font-semibold text-[#e2e8f0]">{step.label}</p>
                  <span className={`rounded-full border px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] ${toneClass(step.tone)}`}>
                    {step.tone === "success"
                      ? "Pronto"
                      : step.tone === "warn"
                        ? "Bloqueio"
                        : "Proximo"}
                  </span>
                </div>
                <p className="mt-1 leading-5 text-[#94a3b8]">{step.detail}</p>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function sgdkCapabilityToneClass(tone: CapabilityTone): string {
  switch (tone) {
    case "supported":
      return "border-[#a6e3a1]/30 bg-[#a6e3a1]/10 text-[#a6e3a1]";
    case "bridge":
      return "border-[#f9e2af]/30 bg-[#f9e2af]/10 text-[#f9e2af]";
    case "blocked":
      return "border-[#f38ba8]/30 bg-[#f38ba8]/10 text-[#f38ba8]";
    case "experimental":
      return "border-[#cba6f7]/30 bg-[#cba6f7]/10 text-[#cba6f7]";
    case "partial":
    default:
      return "border-[#89b4fa]/30 bg-[#89b4fa]/10 text-[#89b4fa]";
  }
}

function SgdkCapabilityMatrix({ profile }: { profile: ExternalImportProfileSummary }) {
  const items = buildSgdkCapabilityMatrix(profile);
  return (
    <div
      data-testid="sgdk-capability-matrix"
      className="mt-3 rounded border border-[#313244] bg-[#0b1020] p-3 text-[10px] text-[#94a3b8]"
    >
      <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#89b4fa]">
        Matriz de capacidades SGDK
      </p>
      <div className="mt-2 grid gap-2 md:grid-cols-2">
        {items.map((item) => (
          <div key={item.id} className="rounded border border-[#313244] bg-[#11111b] px-2 py-1.5">
            <div className="flex items-start justify-between gap-2">
              <span className="font-semibold text-[#cdd6f4]">{item.label}</span>
              <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[8px] font-semibold ${sgdkCapabilityToneClass(item.tone)}`}>
                {item.statusLabel}
              </span>
            </div>
            <p className="mt-1 leading-5 text-[#7f849c]">{item.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function SgdkImportSummaryCard({ summary }: { summary: SgdkImportSummary }) {
  const entities = useEditorStore(state => state.activeScene?.entities);
  const selectedId = useEditorStore(state => state.selectedEntityId);
  const selectedEntity = entities?.find(e => e.entity_id === selectedId);
  const resourceCount = new Set(entities?.flatMap(e => [e.components.sprite?.asset, e.components.tilemap?.tileset]).filter(Boolean)).size;
  const rows = [
    ["estados detectados", summary.states_detected ?? 0],
    ["transicoes detectadas", summary.transitions_detected ?? 0],
    ["nodes gerados", summary.nodes_generated ?? 0],
    ["bridges criadas", summary.bridges_created ?? 0],
  ] as const;
  return (
    <section
      data-testid="sgdk-import-summary"
      title={`Resumo SGDK Logic — ${formatSgdkImportSummaryKind(summary)}`}
      className="mx-3 mt-1 rounded border border-[#313244] bg-transparent px-2 py-0.5 text-[10px] text-[#94a3b8]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 py-1 text-xs text-[var(--rds-text-primary)]">
        <p>{resourceCount} recurso(s) visuais na cena · composição e gameplay ainda não certificados</p>
        <div className="flex gap-2"><button type="button" data-testid="sgdk-import-view-assets" className="rounded border px-2 py-1" onClick={() => requestAppCommand("tools.assetBrowser")}>Ver recursos</button>
          {selectedEntity?.components.sprite && <button type="button" className="rounded border px-2 py-1" onClick={() => requestAppCommand("workspace.artstudio")}>Editar imagem selecionada</button>}</div>
      </div>
      <details className="max-h-[min(32vh,240px)] overflow-y-auto">
      <summary
        className="cursor-pointer text-[10px] text-[#7f849c] hover:text-[#cdd6f4]"
        title="Experimental: a equivalência com o jogo original não é certificada."
      >
        Relatório da importação {summary.blocking_gaps?.length ? `· ${summary.blocking_gaps.length} item(s) não convertido(s) ` : ""}<span className="text-[#585b70]">· Experimental</span>
      </summary>
      <dl className="my-2 grid gap-2 text-xs md:grid-cols-2">
        <div><dt className="font-semibold">Recursos</dt><dd>Imagens e arquivos disponíveis no catálogo; seleção e origem identificadas por objeto.</dd></div>
        <div><dt className="font-semibold">Composição</dt><dd>A etiqueta de posição do objeto distingue origem e área de organização aproximada.</dd></div>
        <div><dt className="font-semibold">Código C nativo</dt><dd>Arquivos mapeados preservados. A rota de compilação C é distinta do grafo visual.</dd></div>
        <div><dt className="font-semibold">Comportamento visual</dt><dd>{(summary.nodes_generated ?? 0) > 0 ? "Grafo parcial; confira hipóteses e lacunas abaixo." : "Nenhum nó convertido. Crie um comportamento autoral ou continue pelo código C."}</dd></div>
      </dl>
      <p className="mt-1 text-[#fab387]">Experimental: a equivalência com o jogo original não é certificada.</p>
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-[9px] font-semibold uppercase tracking-[0.16em] text-[#89b4fa]">
            Resumo SGDK Logic
          </p>
          <p className="mt-1 text-[#cdd6f4]">
            {formatSgdkImportSummaryKind(summary)}. Nodes funcionais, bridges e gaps ficam separados.
          </p>
        </div>
        <span className="rounded-full border border-[#f9e2af]/35 bg-[#f9e2af]/10 px-2 py-0.5 text-[8px] font-semibold uppercase tracking-[0.14em] text-[#f9e2af]">
          Equivalencia gameplay nao certificada
        </span>
      </div>
      <div className="mt-2 grid gap-2 md:grid-cols-4">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded border border-[#313244] bg-[#11111b] px-2 py-1.5">
            <p className="text-[#7f849c]">{label}</p>
            <p className="mt-1 font-mono text-sm text-[#cdd6f4]">{value}</p>
          </div>
        ))}
      </div>
      {summary.blocking_gaps?.length ? (
        <div className="mt-2 rounded border border-[#f38ba8]/30 bg-[#f38ba8]/10 px-2 py-1.5">
          <p className="font-semibold text-[#f38ba8]">gaps bloqueantes</p>
          <ul className="mt-1 list-inside list-disc text-[#f9e2af]">
            {summary.blocking_gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {summary.mapped_source_files?.length ? (
        <p className="mt-2 font-mono text-[9px] text-[#7f849c]">
          arquivos fonte mapeados: {summary.mapped_source_files.join(", ")}
        </p>
      ) : null}
      </details>
    </section>
  );
}

function WorkspacePanelPlaceholder({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-0 items-center justify-center bg-[#09090b] px-4 text-center text-[11px] text-[#64748b]">
      {label}
    </div>
  );
}

function BuildPhasePanel({
  active,
  blocked,
  warning,
  romMasteringStatus,
}: {
  active: boolean;
  blocked: boolean;
  warning: boolean;
  romMasteringStatus: string;
}) {
  if (!active) {
    return null;
  }

  const statusLabel = blocked ? "Acao necessaria" : warning ? "Seguro continuar" : "Pronto para build";
  const statusClass = blocked
    ? "border-[#f38ba8]/35 bg-[#f38ba8]/10 text-[#f38ba8]"
    : warning
      ? "border-[#fab387]/35 bg-[#fab387]/10 text-[#fab387]"
      : "border-[#a6e3a1]/30 bg-[#a6e3a1]/10 text-[#a6e3a1]";

  return (
    <div
      data-testid="build-phase-panel"
      className="hidden max-w-[21rem] items-center gap-2 rounded border border-[#313244] bg-[#0b1020] px-2 py-1 text-[9px] 2xl:flex"
      title="Fases do fluxo canonico Build -> ROM -> Emulacao."
    >
      <span className={`shrink-0 rounded-full border px-2 py-0.5 font-semibold ${statusClass}`}>
        {statusLabel}
      </span>
      <span className="truncate text-[#94a3b8]">
        Validando -&gt; Compilando -&gt; Gerando ROM -&gt; Carregando emulador
      </span>
      <span className="shrink-0 rounded border border-[#313244] bg-[#11111b] px-1.5 py-0.5 font-mono text-[#7f849c]">
        ROM {romMasteringStatus.replace(/_/g, " ")}
      </span>
    </div>
  );
}

function ToolbarVramBudget({
  used,
  limit,
  hasErrors,
  hasWarnings,
  nativeC = false,
}: {
  used: number | null;
  limit: number;
  hasErrors: boolean;
  hasWarnings: boolean;
  /** Projeto C nativo: `used` vem da VRAM real do core; `null` = jogo ainda não rodou. */
  nativeC?: boolean;
}) {
  if (used === null) {
    return (
      <div
        data-testid="toolbar-vram-budget"
        className="pointer-events-none flex h-7 min-w-[6.5rem] shrink-0 items-center gap-1 rounded border border-[#313244] bg-[#11111b] px-2"
        title="Projeto C nativo: a VRAM é alocada pelo código C e é medida no emulador enquanto o jogo roda."
      >
        <span className="text-[10px] text-[#7f849c]" title="VRAM">Memória de vídeo</span>
        <span data-testid="toolbar-vram-budget-label" className="font-mono text-[#cdd6f4]">
          — / {Math.round(limit / 1024)} KB
        </span>
      </div>
    );
  }
  const percent = Math.min(100, Math.round((used / Math.max(limit, 1)) * 100));
  const toneClass = hasErrors
    ? "bg-[#f38ba8]"
    : hasWarnings || percent >= 80
      ? "bg-[#fab387]"
      : "bg-[#a6e3a1]";

  return (
    <div
      data-testid="toolbar-vram-budget"
      className="pointer-events-none flex h-7 min-w-[6.5rem] shrink-0 items-center gap-1 rounded border border-[#313244] bg-[#11111b] px-2"
      title={`VRAM ${Math.round(used / 1024)}KB / ${Math.round(limit / 1024)}KB (${percent}%)${
        nativeC ? " — medida no emulador (tiles com dados na VRAM real)" : ""
      }`}
    >
      <span className="text-[10px] text-[#7f849c]">{nativeC ? "VRAM real" : "VRAM"}</span>
        <span data-testid="toolbar-vram-budget-label" className="font-mono text-[#cdd6f4]">
          {Math.round(used / 1024)} / {Math.round(limit / 1024)} KB
        </span>
      <div className="h-1 w-9 overflow-hidden rounded bg-[#313244]">
        <div
          data-testid="toolbar-vram-budget-bar"
          className={`h-full ${toneClass}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ToolbarScanlineBudget({
  peak,
  limit,
}: {
  peak: number;
  limit: number;
}) {
  const percent = Math.min(100, Math.round((peak / Math.max(limit, 1)) * 100));
  const toneClass =
    peak > limit
      ? "bg-[#f38ba8]"
      : percent >= 80
        ? "bg-[#fab387]"
        : "bg-[#89b4fa]";

  return (
    <div
      data-testid="toolbar-scanline-budget"
      className="pointer-events-none flex h-7 min-w-[5rem] shrink-0 items-center gap-1 rounded border border-[#313244] bg-[#11111b] px-2"
      title={`Sprites por scanline ${peak} / ${limit} (${percent}%)`}
    >
      <span className="text-[10px] text-[#7f849c]" title="Sprites por scanline">Sprites por linha</span>
        <span data-testid="toolbar-scanline-budget-label" className="font-mono text-[#cdd6f4]">
          {peak} / {limit}
        </span>
      <div className="h-1 w-7 overflow-hidden rounded bg-[#313244]">
        <div
          data-testid="toolbar-scanline-budget-bar"
          className={`h-full ${toneClass}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ToolbarPaletteBudget({
  used,
  limit,
}: {
  used: number;
  limit: number;
}) {
  const percent = Math.min(100, Math.round((used / Math.max(limit, 1)) * 100));
  const toneClass =
    used > limit
      ? "bg-[#f38ba8]"
      : percent >= 80
        ? "bg-[#fab387]"
        : "bg-[#f9e2af]";

  return (
    <div
      data-testid="toolbar-palette-budget"
      className="pointer-events-none flex h-7 min-w-[4.5rem] shrink-0 items-center gap-1 rounded border border-[#313244] bg-[#11111b] px-2"
      title={`Bancos de paleta ${used} / ${limit} (${percent}%)`}
    >
      <span className="text-[10px] text-[#7f849c]" title="Bancos de paleta (PAL)">Paletas</span>
        <span data-testid="toolbar-palette-budget-label" className="font-mono text-[#cdd6f4]">
          {used} / {limit}
        </span>
      <div className="h-1 w-7 overflow-hidden rounded bg-[#313244]">
        <div
          data-testid="toolbar-palette-budget-bar"
          className={`h-full ${toneClass}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function ToolbarWarningBadge({
  issues,
  onOpen,
}: {
  issues: string[];
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);

  if (issues.length === 0) {
    return null;
  }

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="toolbar-warning-badge"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            onOpen?.();
          }
          setOpen((current) => !current);
        }}
        className="relative flex h-7 min-w-7 items-center justify-center rounded border border-[#fab387]/45 bg-[#fab387]/14 px-2 text-[10px] font-bold text-[#fab387] shadow-[0_0_0_1px_rgba(250,179,135,0.08)]"
        title={`${issues.length} warning(s) / erro(s). Clique para detalhes.`}
      >
        !
        <span className="ml-1 font-mono">{issues.length}</span>
      </button>
      {open ? (
        <Dialog open portal={false} title="Diagnóstico do projeto" onClose={() => setOpen(false)}>
        <div
          data-testid="toolbar-warning-popover"
          className="text-[11px] text-[#cbd5e1]"
        >
          <p className="text-[10px] font-semibold uppercase text-[#fab387]">
            Diagnostico
          </p>
          <ul className="mt-2 max-h-52 space-y-2 overflow-y-auto">
            {issues.map((issue, index) => (
              <li key={`${issue}-${index}`} className="rounded border border-[#313244] bg-[#111827] px-2 py-1.5">
                {issue}
              </li>
            ))}
          </ul>
        </div>
        </Dialog>
      ) : null}
    </div>
  );
}

type AppBuildIdentity = { version: string; source_sha: string; source_dirty: boolean; debug: boolean; executable: string | null; executable_sha256: string | null };

/** PLAT01: shows which binary is actually open, not the launcher receipt. */
function BuildIdentityBadge() {
  const [identity, setIdentity] = useState<AppBuildIdentity | null>(null);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let alive = true;
    void Promise.resolve().then(() => invoke<AppBuildIdentity>("app_build_identity")).then(value => { if (alive) setIdentity(value); }, () => undefined);
    return () => { alive = false; };
  }, []);
  if (!identity) return null;
  const source = identity.source_sha.slice(0, 8) + (identity.source_dirty ? " + alterações locais" : "");
  const exe = identity.executable_sha256?.slice(0, 8) ?? "indisponível";
  return (
    <span data-testid="app-build-identity" className="hidden font-mono text-[#cdd6f4] md:inline"
      title={`Versão ${identity.version}${identity.debug ? " (debug)" : ""}\nFonte: ${identity.source_sha}${identity.source_dirty ? " (com alterações locais)" : ""}\nExecutável: ${identity.executable ?? "?"}\nSHA-256: ${identity.executable_sha256 ?? "indisponível"}`}>
      v{identity.version} · fonte {source} · exe {exe}
    </span>
  );
}

function ProductionStatusBar({
  buildStatus,
  importStatus,
  emulationStatus,
  hardwareSummary,
  lastMessage,
  onOpenDetails,
}: {
  buildStatus: string;
  importStatus: string;
  emulationStatus: string;
  hardwareSummary: string;
  lastMessage: string;
  onOpenDetails: () => void;
}) {
  return (
    <div
      data-testid="production-status-bar"
      className="flex h-7 shrink-0 items-center gap-3 border-t border-[#27272a] bg-[#0b1020] px-3 text-[10px] text-[#94a3b8]"
    >
      <span className="min-w-0 flex-1 truncate" title={lastMessage}>
        {lastMessage || "Sem alertas recentes"}
      </span>
      <span className="hidden font-mono text-[#cdd6f4] sm:inline">Prévia: {({ building: "Compilando", blocked: "Bloqueada", warn: "Com avisos", stale: "Desatualizada", ready: "Apta", idle: "Sem projeto" } as Record<string, string>)[buildStatus] ?? buildStatus}</span>
      <span className="hidden font-mono text-[#cdd6f4] md:inline">Origem: {({ builtin: "Autoral", external_sgdk: "SGDK", sgdk: "SGDK", mugen: "MUGEN" } as Record<string, string>)[importStatus] ?? importStatus}</span>
      <span className="hidden font-mono text-[#cdd6f4] md:inline">Emulação: {({ loaded: "ROM carregada", paused: "Pausada", idle: "Parada" } as Record<string, string>)[emulationStatus] ?? emulationStatus}</span>
      <span className="hidden font-mono text-[#cdd6f4] lg:inline">{hardwareSummary}</span>
      <BuildIdentityBadge />
      <button
        type="button"
        onClick={onOpenDetails}
        className="rounded border border-[#313244] bg-[#111827] px-2 py-0.5 text-[10px] font-semibold text-[#cdd6f4] transition-colors hover:border-[#89b4fa] hover:text-[#89b4fa]"
      >
        Detalhes
      </button>
    </div>
  );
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

function getShortcutConflictForCommand(
  conflicts: readonly ShortcutConflict[],
  commandId: string
) {
  return conflicts.find((conflict) => conflict.commandIds.includes(commandId));
}

function getActiveShortcutScope(workspace: EditorWorkspace): string {
  if (workspace === "game") return "emulator";
  if (workspace === "logic") return "nodegraph";
  if (workspace === "scene" || workspace === "artstudio" || workspace === "retrofx") return "scene";
  return "global";
}

export function CommandPaletteDialog({
  results,
  query,
  shortcuts,
  onQueryChange,
  onExecute,
  onClose,
  isCommandDisabled,
  fileStatus,
}: {
  results: CommandSearchResult[];
  query: string;
  shortcuts: readonly ShortcutCommand[];
  onQueryChange: (query: string) => void;
  onExecute: (commandId: string) => void;
  onClose: () => void;
  isCommandDisabled: (commandId: string) => boolean;
  fileStatus?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const activeResults = results.filter((result) => !isCommandDisabled(result.command.id));
  const activeResultCount = activeResults.length;

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    setSelectedIndex((current) => {
      if (activeResultCount === 0) {
        return 0;
      }
      return Math.min(current, activeResultCount - 1);
    });
  }, [activeResultCount]);

  useEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);

  function executeSelected() {
    if (activeResultCount === 0) {
      return;
    }
    const selected = activeResults[Math.min(selectedIndex, activeResultCount - 1)];
    if (selected) {
      onExecute(selected.command.id);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 px-3 pt-[12vh]">
      <div
        data-testid="command-palette"
        role="dialog"
        aria-modal="true"
        aria-labelledby="command-palette-title"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          event.preventDefault();
          onClose();
        }}
        className="flex w-[min(720px,calc(100vw-24px))] max-h-[72vh] flex-col overflow-hidden rounded border border-[#313244] bg-[#111827] shadow-2xl"
      >
        <div className="border-b border-[#313244] p-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 id="command-palette-title" className="text-xs font-bold uppercase tracking-[0.16em] text-[#cba6f7]">
              Comandos e arquivos
            </h2>
            <kbd className="rounded border border-[#334155] bg-[#020617] px-1.5 py-0.5 font-mono text-[10px] text-[#94a3b8]">
              Esc
            </kbd>
          </div>
          <input
            ref={inputRef}
            data-testid="command-palette-search"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                executeSelected();
              } else if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelectedIndex((current) => Math.min(current + 1, Math.max(activeResultCount - 1, 0)));
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelectedIndex((current) => Math.max(current - 1, 0));
              }
            }}
            aria-label="Buscar comando ou arquivo do projeto"
            placeholder="Buscar comando ou arquivo..."
            className="h-9 w-full rounded border border-[#334155] bg-[#020617] px-3 text-sm text-[#e2e8f0] outline-none focus:border-[#89b4fa]"
          />
        </div>
        {fileStatus && <p role="status" className="px-3 pt-2 text-xs text-[#94a3b8]">{fileStatus}</p>}
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="rounded border border-[#313244] bg-[#0b1020] px-3 py-4 text-xs text-[#94a3b8]">
              Nenhum comando ou arquivo encontrado.
            </div>
          ) : (
            <div className="grid gap-1">
              {activeResultCount === 0 ? (
                <div
                  data-testid="command-palette-no-active-results"
                  className="rounded border border-[#313244] bg-[#0b1020] px-3 py-2 text-xs text-[#94a3b8]"
                >
                  Nenhum comando disponivel neste contexto.
                </div>
              ) : null}
              {(() => {
                let activeResultIndex = -1;
                return results.map((result) => {
                  const command = result.command;
                  const disabled = isCommandDisabled(command.id);
                  const shortcut = getShortcutLabel(command.id, shortcuts);
                  const resultActiveIndex = disabled ? -1 : ++activeResultIndex;
                  const selected = resultActiveIndex === selectedIndex;
                  return (
                    <button
                      key={command.id}
                      type="button"
                      data-testid={`command-palette-item-${command.id}`}
                      data-selected={selected ? "true" : "false"}
                      disabled={disabled}
                      onMouseEnter={() => {
                        if (resultActiveIndex >= 0) {
                          setSelectedIndex(resultActiveIndex);
                        }
                      }}
                      onFocus={() => {
                        if (resultActiveIndex >= 0) {
                          setSelectedIndex(resultActiveIndex);
                        }
                      }}
                      onClick={() => {
                        if (resultActiveIndex >= 0) {
                          onExecute(command.id);
                        }
                      }}
                      className={`grid grid-cols-[1fr_auto] items-center gap-3 rounded border px-3 py-2 text-left transition-colors ${
                        selected
                          ? "border-[#89b4fa]/50 bg-[#1e293b]"
                          : "border-transparent bg-[#0b1020] hover:border-[#334155]"
                      } disabled:cursor-not-allowed disabled:opacity-45`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-semibold text-[#e2e8f0]">
                          {command.label}
                        </span>
                        <span className="block text-[11px] text-[#bac7de]">
                          {command.group}
                          {command.description ? ` · ${command.description}` : ""}
                        </span>
                      </span>
                      {shortcut ? (
                        <kbd className="rounded border border-[#334155] bg-[#020617] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#f9e2af]">
                          {shortcut}
                        </kbd>
                      ) : null}
                    </button>
                  );
                });
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ShortcutEditorDialog({
  shortcuts,
  conflicts,
  onShortcutChange,
  onResetShortcut,
  onResetAll,
  onClose,
}: {
  shortcuts: readonly ShortcutCommand[];
  conflicts: readonly ShortcutConflict[];
  onShortcutChange: (commandId: string, value: string) => void;
  onResetShortcut: (commandId: string) => void;
  onResetAll: () => void;
  onClose: () => void;
}) {
  const groups = groupShortcutsByGroup(shortcuts.filter((shortcut) => shortcut.editable !== false));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div
        data-testid="shortcut-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-editor-title"
        className="flex max-h-[86vh] w-[min(860px,calc(100vw-24px))] flex-col overflow-hidden rounded border border-[#313244] bg-[#181825] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#313244] p-3">
          <div className="min-w-0">
            <h2 id="shortcut-editor-title" className="text-sm font-bold text-[#cba6f7]">
              Atalhos
            </h2>
            <div
              data-testid="shortcut-editor-conflicts"
              className={`mt-1 text-[10px] ${
                conflicts.length > 0 ? "text-[#f38ba8]" : "text-[#a6e3a1]"
              }`}
            >
              {conflicts.length > 0
                ? `${conflicts.length} conflito(s): ${conflicts
                    .map((conflict) => `${conflict.displayKey} (${conflict.labels.join(" / ")})`)
                    .join("; ")}`
                : "Sem conflitos ativos"}
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <ToolbarButton label="Resetar padrao" onClick={onResetAll} />
            <ToolbarButton label="Fechar" onClick={onClose} />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <div className="grid gap-3 md:grid-cols-2">
            {groups.map((group) => (
              <section key={group.group} className="rounded border border-[#313244] bg-[#0f172a]/70">
                <h3 className="border-b border-[#1f2937] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7dd3fc]">
                  {group.group}
                </h3>
                <div className="divide-y divide-[#1f2937]">
                  {group.shortcuts.map((shortcut) => {
                    const conflict = getShortcutConflictForCommand(conflicts, shortcut.id);
                    return (
                      <div key={shortcut.id} className="grid gap-2 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#cdd6f4]" title={shortcut.label}>
                              {shortcut.label}
                            </div>
                            <div className="text-[10px] text-[#64748b]">Escopo: {shortcut.scope ?? "global"}</div>
                          </div>
                          <button
                            type="button"
                            data-testid={`shortcut-editor-reset-${shortcut.id}`}
                            onClick={() => onResetShortcut(shortcut.id)}
                            className="rounded border border-[#334155] bg-[#020617] px-2 py-1 text-[10px] text-[#94a3b8] hover:text-[#e2e8f0]"
                          >
                            Reset
                          </button>
                        </div>
                        <input
                          data-testid={`shortcut-editor-input-${shortcut.id}`}
                          value={formatShortcutKeys(shortcut.keys)}
                          onChange={(event) => onShortcutChange(shortcut.id, event.target.value)}
                          className={`h-8 rounded border bg-[#020617] px-2 font-mono text-[11px] text-[#f9e2af] outline-none focus:border-[#89b4fa] ${
                            conflict ? "border-[#f38ba8]" : "border-[#334155]"
                          }`}
                        />
                        {conflict ? (
                          <div className="truncate text-[10px] text-[#f38ba8]" title={conflict.labels.join(", ")}>
                            Conflito: {conflict.displayKey} com {conflict.labels.join(" / ")}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type AutomationState = {
  activeProjectDir: string;
  activeProjectName: string;
  activeTarget: "megadrive" | "snes" | "sms";
  activeViewportTab: string;
  sceneRevision: number;
  hwValidationState: string;
  hwValidatedRevision: number;
  hwValidationError: string | null;
  activeSceneEntityCount: number;
  hwStatus: {
    spriteCount: number;
    spriteLimit: number;
    errorCount: number;
    warningCount: number;
    firstError: string | null;
    firstWarning: string | null;
  } | null;
  liveSnapshot: {
    disabled: boolean;
    describedBy: string;
    reason: string;
    summary: string;
    errorSummary: string;
    pendingSummary: string;
    liveState: string;
    liveStateDetail: string;
    severity: string;
    warning: string;
    error: string;
    staleHint: string;
    hasStaleRevalidateButton: boolean;
  };
  consoleEntries: Array<{
    level: "info" | "warn" | "error" | "success";
    message: string;
    diagnostic: ActionableDiagnostic | null;
  }>;
  projectSourceKind: string;
  mugenCompatibility?: {
    open: boolean;
    characters: Array<{
      id: string;
      totals: Record<string, number> | null;
      categories: Array<{ id: string; status: string }>;
    }>;
  };
};

type AutomationApi = {
  openProject: (projectDir: string) => Promise<boolean>;
  /** Carrega uma ROM no emulador pelo mesmo caminho do controle visível
   * "Carregar ROM" (sem o diálogo nativo, que a automação não dirige).
   * `options.startPaused` deixa a sessão pausada (frame 0 definido, sem o
   * loop livre rodar) — usado para alinhar o protocolo de automação.
   * E2E / QA. */
  loadRomForEmulation: (
    romPath: string,
    options?: { startPaused?: boolean }
  ) => Promise<boolean>;
  pauseEmulator: () => boolean;
  /** Áudio core → WebAudio: recebido do core vs. entregue ao AudioContext. E2E / QA. */
  getAudioOutputTelemetry: () => AudioOutputTelemetry;
  /** Last scene revision bumps with the caller stack (QA diagnostics). */
  getSceneRevisionLog: () => { revision: number; at: number; stack: string[] }[];
  /** Core samples received by the app (ring buffer, absolute indices). E2E / QA. */
  readReceivedAudioSamples: (from: number, count: number) => ReturnType<typeof readReceivedAudioSamples>;
  /** Observação do caminho de input do produto. `lastJoypadRequest` é apenas
   * intenção registrada antes do IPC; a prova de entrega é `lastJoypadAck`,
   * gravado somente quando o backend responde `ok: true` para aquela mesma
   * sequência. Asserções de E2E devem usar o ack, nunca a request.
   * E2E / QA. */
  getLastInputObservation: () => {
    lastJoypadRequest: JoypadObservation | null;
    lastJoypadAck: JoypadObservation | null;
    lastJoypadSendError: { sessionId: string; seq: number; message: string } | null;
    joypadSessionId: string | null;
    joypadSessionHold: boolean;
    joypadBlockedCount: number;
    /** Registro limitado das transições da sessão, por sequência, com o desfecho no backend. */
    joypadLog: JoypadTransition[];
  };
  /** Junta, por época e geração, o que a UI solicitou e o backend aceitou com o que o CORE leu
   * (em que quadro, ou nunca). Aceitação não é consumo. E2E / QA. */
  getInputConsumption: () => Promise<InputConsumption>;
  /** Para o emulador pelo mesmo caminho do controle visível "Parar",
   * desligando o runtime do core — a carga seguinte parte de power-on real.
   * E2E / QA. */
  stopEmulator: () => Promise<boolean>;
  /** Importa doador SGDK para `baseDir` e abre o projeto nativo gerado; devolve o caminho absoluto. */
  importSgdkProject: (
    projectName: string,
    baseDir: string,
    sgdkDonorPath: string
  ) => Promise<string>;
  closeProject: () => Promise<void>;
  persistScene: (scope?: string, successMessage?: string) => Promise<boolean>;
  setSceneDraft: (scene: Scene) => Promise<{ ok: true; sceneRevision: number }>;
  isLiveValidationStateMatchingRevision: (
    validationState: { hwValidationState: string; hwValidatedRevision: number } | null,
    expectedState: string, expectedRevision: number
  ) => import("./core/validation/liveValidationController").LiveValidationStateMatchOutcome;
  setSelectedEntityId: (entityId: string | null) => boolean;
  setActiveLayerId: (layerId: string | null) => boolean;
  setEditorMode: (mode: "select" | "paint" | "erase" | "collision" | "path") => boolean;
  setActiveBrush: (relativeAssetPath: string | null) => boolean;
  setRightPanelMode: (mode: "inspector" | "tools") => boolean;
  openToolsWorkspace: (
    activeTool: ToolTab,
    workspace?: ToolWorkspace,
    showAdvanced?: boolean
  ) => boolean;
  selectWorkspace: (workspace: EditorWorkspace) => boolean;
  /** Abre um asset do projeto no ArtStudio, como o botão do Asset Browser. */
  openAssetInArtStudio: (relativePath: string) => boolean;
  setConsoleVisible: (visible: boolean) => boolean;
  setEntityLogicGraph: (entityId: string, graphJson: string) => boolean;
  setEntityTransform: (entityId: string, x: number, y: number) => boolean;
  /** Instancia asset de imagem na cena ativa (mesma regra canónica do Asset Browser). E2E / QA. */
  instantiateBrowserImageAsset: (relativePath: string) => Promise<{
    entityId: string;
    kind: "sprite" | "tilemap";
    reason: string;
  }>;
  getEntityLogicState: (entityId: string) => {
    entityId: string;
    source: {
      graph_ref: string | null;
      graph_origin: string | null;
      has_graph: boolean;
      graph_json: string | null;
      source_paths: string[];
      external_source_refs: string[];
    } | null;
    resolved: {
      graph_ref: string | null;
      graph_origin: string | null;
      has_graph: boolean;
      graph_json: string | null;
      source_paths: string[];
      external_source_refs: string[];
    } | null;
  } | null;
  openEntitySourcePath: (
    entityId: string,
    relativePath?: string | null
  ) => Promise<{ ok: boolean; absolute_path: string | null; relative_path: string | null }>;
  /** Proximo caminho devolvido pelo seletor de pasta da importacao externa, no lugar do
   * dialogo nativo (que a automacao nao dirige). O resto do fluxo continua visivel. E2E / QA. */
  setNextExternalImportPath: (path: string) => boolean;
  /** Substitui apenas o resultado do seletor de arquivo, preservando o fluxo de abertura. E2E / QA. */
  setNextProjectOpenFile: (path: string | null) => boolean;
  setNextAudioImportPath: (path: string) => boolean;
  setNextImageImportPath: (path: string) => boolean;
  getState: () => AutomationState;
};

declare global {
  interface Window {
    __RDS_E2E__?: AutomationApi;
  }
}

export default function App() {
  const isDesktopWindow = isTauri();
  const [needsInlineWindowControls, setNeedsInlineWindowControls] = useState(false);
  useEffect(() => {
    if (!isDesktopWindow) return;
    let active = true;
    void getCurrentWindow().isDecorated().then((decorated) => {
      if (active) setNeedsInlineWindowControls(!decorated);
    }).catch(() => {
      // The Window menu remains available if the compositor state cannot be read.
    });
    return () => { active = false; };
  }, [isDesktopWindow]);
  const [smsMode, openSms] = useState<SmsMode | null>(null);
  const {
    logMessage,
    setHwStatus,
    hwStatus,
    hwValidationError,
    hwValidationState,
    hwValidatedRevision,
    activeProjectDir,
    activeProjectName,
    activeScene,
    activeScenePath,
    projectEntryScenePath,
    activeSceneSource,
    sceneRevision,
    projectSessionId,
    sceneDiskBaseline,
    sceneDraftState,
    setActiveProject,
    activeTarget,
    setActiveTarget,
    emulatorLoaded,
    setEmulatorLoaded,
    emulatorLaunchRequest,
    clearEmulatorLaunchRequest,
    setEmulatorRomIdentity,
    setActiveScene,
    setActiveScenePath,
    activeWorkspace,
    setActiveWorkspace,
    activeViewportTab,
    setActiveViewportTab,
    setSelectedEntityId,
    selectedEntityId,
    emulPaused,
    setEmulPaused,
    requestHwValidationRefresh,
    resetHwValidation,
    undo,
    redo,
    projectSourceKind,
    projectLegacyIndex,
    setProjectSourceKind,
    setProjectLegacyIndex,
    consoleEntries,
    consoleVisible,
    toggleConsole,
    logDiagnostic,
    setArtStudioAssetPath,
    setLastBuildSourceMap,
  } = useEditorStore();

  // Projeto C nativo: a VRAM real vem do core em execução (amostrada 1x/s).
  const nativeCProject = hwStatus?.analysis_mode === "native_c";
  useEffect(() => { useSceneAttentionStore.setState({ focus: null, assetReveal: null, paletteRequest: 0 }); }, [projectSessionId, activeScenePath]);
  useEffect(() => {
    const closeWizard = () => setShowProjectWizard(false);
    window.addEventListener("rds:rom-input-open", closeWizard);
    return () => window.removeEventListener("rds:rom-input-open", closeWizard);
  }, []);

  const [measuredVram, setMeasuredVram] = useState<EmulatorVramUsage | null>(null);
  useEffect(() => {
    if (!nativeCProject || !emulatorLoaded) {
      setMeasuredVram(null);
      return;
    }
    let cancelled = false;
    const sample = () => {
      emulatorVramUsage()
        .then((usage) => {
          if (!cancelled) setMeasuredVram(usage);
        })
        .catch(() => {
          if (!cancelled) setMeasuredVram(null);
        });
    };
    sample();
    const timer = window.setInterval(sample, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [emulatorLoaded, nativeCProject]);

  const [building, setBuilding] = useState(false);
  const [romMasteringStatus, setRomMasteringStatus] = useState<string>("not_inspected");
  const [rightPanelMode, setRightPanelMode] = useState<"inspector" | "tools">("inspector");
  const [toolPanelActive, setToolPanelActive] = useState<ToolTab>("setup");
  const [toolPanelWorkspace, setToolPanelWorkspace] = useState<ToolWorkspace>("editing");
  const [toolPanelShowAdvanced, setToolPanelShowAdvanced] = useState(false);
  const [sceneDesk, setSceneDesk] = useState<SceneDeskPreferences>(() =>
    readWorkspaceLayout(localStorage.getItem(`${LAYOUT_STORAGE_KEY}::last-scene-desk`))?.scene ?? DEFAULT_SCENE_DESK
  );
  const [canvasToolsHost] = useState(() => {
    const host = document.createElement("div");
    host.className = "contents";
    return host;
  });
  const [layoutNameDraft, setLayoutNameDraft] = useState<string | null>(null);
  const [propertiesDock, setPropertiesDock] = useState<"choose" | "drag" | null>(null);
  const propertiesDrag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const propertiesDropClick = useRef(false);
  const [focusedShell, setFocusedShell] = useState(false);
  const [compactPanel, setCompactPanel] = useState<"canvas" | "inspector">("canvas");
  const [projectPeek, setProjectPeek] = useState(false);
  const projectPaneTrigger = useRef<HTMLButtonElement>(null);
  const [projectPaneHost] = useState(() => {
    const host = document.createElement("div");
    host.className = "h-full min-h-0";
    return host;
  });
  const [projectDockHosts] = useState(() => {
    const project = document.createElement("div");
    const layers = document.createElement("div");
    project.className = layers.className = "h-full min-h-0";
    return { project, layers };
  });
  const mountProjectPane = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(projectPaneHost);
    else projectPaneHost.remove();
  }, [projectPaneHost]);
  const mountProjectTree = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(projectDockHosts.project);
  }, [projectDockHosts]);
  const mountProjectLayers = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(projectDockHosts.layers);
  }, [projectDockHosts]);
  const closeProjectPeek = useCallback(() => setProjectPeek(false), []);
  const [materialDock, setMaterialDock] = useState<HTMLDivElement | null>(null);
  const [hiddenSidePanels, setHiddenSidePanels] = useState({ left: false, right: false });
  const [shellWidth, setShellWidth] = useState(
    typeof window !== "undefined"
      ? window.innerWidth / (Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1)
      : 1440
  );
  const [shellPersona, setShellPersona] = useState<ShellPersona>(() => loadShellPersona());
  const [showAllAreas, setShowAllAreas] = useState(true);
  const [personaSuggestion, setPersonaSuggestion] = useState<ShellPersona | null>(null);
  const [pendingSceneDraft, setPendingSceneDraft] = useState<SceneDraftRecord | null>(null);
  const dismissedDraftRef = useRef<{ session: number; raw?: string } | null>(null);
  const shellDensity = getShellDensity(shellWidth);
  const hasActiveSceneSource = Boolean(activeSceneSource);
  const draftConflict = sceneDraftState.status === "conflict";
  const lastRecoveryCheckRef = useRef<{ session: number; scenePath: string; baseline: string; conflict: boolean } | null>(null);

  // Metricas locais de produto (Experimental): localStorage apenas, sem rede.
  useEffect(() => {
    recordProductMetric({ kind: "session_start" });
    setPersonaSuggestion(getPersonaSuggestion(getProductMetricsSnapshot(), loadShellPersona()));
  }, []);

  // A confirmation covers only this exact scene/session/revision. Clean disk
  // hydration and an unresolved recovery must never overwrite a prior draft.
  useEffect(() => {
    const started = useEditorStore.getState();
    if (!activeProjectDir || !activeScenePath || !hasActiveSceneSource
        || !sceneDiskBaseline || sceneDiskBaseline.projectDir !== activeProjectDir
        || sceneDiskBaseline.scenePath !== activeScenePath
        || (started.sceneSaveState.revision === sceneRevision && started.sceneDraftState.status === "idle")) return;
    const handle = window.setTimeout(() => {
      const current = useEditorStore.getState();
      if (current.projectSessionId !== projectSessionId || current.activeProjectDir !== activeProjectDir
          || current.activeScenePath !== activeScenePath || current.sceneRevision !== sceneRevision
          || ["recovery", "invalid", "conflict"].includes(current.sceneDraftState.status)) return;
      void saveActiveSceneDraft(activeProjectDir);
    }, SCENE_DRAFT_DELAY_MS);
    return () => window.clearTimeout(handle);
  }, [activeProjectDir, activeScenePath, projectSessionId, sceneRevision, hasActiveSceneSource, sceneDiskBaseline]);

  useEffect(() => {
    const protect = () => {
      flushPendingEdits();
      const state = useEditorStore.getState();
      if (state.activeProjectDir && state.activeSceneSource && state.sceneRevision !== state.sceneSaveState.revision) {
        void saveActiveSceneDraft(state.activeProjectDir);
      }
    };
    window.addEventListener("pagehide", protect);
    return () => window.removeEventListener("pagehide", protect);
  }, []);

  // Detecta rascunho divergente quando a cena hidrata (recuperacao pos-crash).
  useEffect(() => {
    if (!activeProjectDir || !hasActiveSceneSource || !sceneDiskBaseline
        || sceneDiskBaseline.projectDir !== activeProjectDir || sceneDiskBaseline.scenePath !== activeScenePath) {
      setPendingSceneDraft(null);
      return;
    }
    const state = useEditorStore.getState();
    if (state.sceneSaveState.revision !== sceneRevision && state.sceneDraftState.status !== "conflict") return;
    const checked = lastRecoveryCheckRef.current;
    if (checked?.session === projectSessionId && checked.scenePath === activeScenePath && checked.baseline === sceneDiskBaseline.sourceSceneJson
        && checked.conflict === draftConflict) return;
    lastRecoveryCheckRef.current = { session: projectSessionId, scenePath: activeScenePath, baseline: sceneDiskBaseline.sourceSceneJson, conflict: draftConflict };
    let cancelled = false;
    void loadSceneDraft(activeProjectDir).then((draft) => {
      if (cancelled || useEditorStore.getState().projectSessionId !== projectSessionId) return;
      const dismissed = dismissedDraftRef.current?.session === projectSessionId
        && dismissedDraftRef.current?.raw === draft?.storageValue;
      setPendingSceneDraft(!dismissed && draft && (sceneDraftDiffersFromActiveSource(draft) || state.sceneDraftState.status === "conflict") ? draft : null);
    });
    return () => { cancelled = true; };
    // Only a loaded disk baseline/context or an explicit conflict opens recovery.
    // Ordinary edits and draft confirmations do not re-open the prompt.
  }, [activeProjectDir, activeScenePath, projectSessionId, hasActiveSceneSource, sceneDiskBaseline, sceneRevision, draftConflict]);

  function trackProductMetric(event: ProductMetricEvent) {
    recordProductMetric(event);
    setPersonaSuggestion(getPersonaSuggestion(getProductMetricsSnapshot(), shellPersona));
  }

  function handlePersonaSelect(nextPersona: ShellPersona) {
    setShellPersona(nextPersona);
    saveShellPersona(nextPersona);
    setPersonaSuggestion(getPersonaSuggestion(getProductMetricsSnapshot(), nextPersona));
    setShowAllAreas(true);
  }

  async function handleRestoreSceneDraft(acceptDiskChange = false) {
    if (!pendingSceneDraft || !activeProjectDir) {
      return;
    }
    const context = useEditorStore.getState();
    const restored = await restoreSceneDraft(activeProjectDir, pendingSceneDraft, { acceptDiskChange });
    if (restored && useEditorStore.getState().projectSessionId === context.projectSessionId
        && useEditorStore.getState().activeScenePath === context.activeScenePath) {
      setPendingSceneDraft(null);
    }
  }

  async function handleKeepSavedScene() {
    if (!pendingSceneDraft || !activeProjectDir) return;
    const context = useEditorStore.getState();
    const record = pendingSceneDraft;
    if (await reloadSceneFromDisk(activeProjectDir, "Recuperação")) {
      if (useEditorStore.getState().projectSessionId !== context.projectSessionId) return;
      dismissedDraftRef.current = { session: context.projectSessionId, raw: record.storageValue };
      setPendingSceneDraft(null);
      context.setSceneDraftState({ status: "recovery", revision: record.revision ?? null, savedAt: record.savedAt,
        message: "Arquivo salvo aberto. Rascunho anterior preservado; recupere-o ou use Salvar para proteger novas mudanças." });
    }
  }

  async function handleDiscardSceneDraft() {
    if (!activeProjectDir) {
      return;
    }
    const context = useEditorStore.getState();
    const cleared = await clearSceneDraft(activeProjectDir, undefined, activeScenePath, pendingSceneDraft ? {
      key: pendingSceneDraft.storageKey, raw: pendingSceneDraft.storageValue,
    } : undefined);
    if (useEditorStore.getState().projectSessionId !== context.projectSessionId) return;
    if (cleared) {
      setPendingSceneDraft(null);
      dismissedDraftRef.current = null;
      useEditorStore.getState().setSceneDraftState({ status: "idle", revision: null, savedAt: null, message: null });
      const state = useEditorStore.getState();
      if (state.sceneRevision !== state.sceneSaveState.revision) void saveActiveSceneDraft(activeProjectDir);
      logMessage("info", "[Recuperação] Rascunho selecionado descartado por sua escolha; arquivo salvo preservado.");
    } else logMessage("warn", "[Recuperação] Rascunho preservado: não foi possível confirmar o descarte; leia novamente.");
  }
  const [newProjName, setNewProjName] = useState("MeuProjeto");
  const [projectNameSuggestionMode, setProjectNameSuggestionMode] = useState<"auto" | "manual">(
    "auto"
  );
  const [newProjTarget, setNewProjTarget] = useState<StudioVideoTarget>("megadrive");
  const [newProjBaseDir, setNewProjBaseDir] = useState("");
  const [automaticBaseDirHint, setAutomaticBaseDirHint] = useState("");
  const [projectDestinationPreview, setProjectDestinationPreview] =
    useState<ProjectDestinationPreview | null>(null);
  const [lastExistingProjectPreview, setLastExistingProjectPreview] =
    useState<ProjectDestinationPreview | null>(null);
  const [projectTemplates, setProjectTemplates] = useState<ProjectTemplateSummary[]>([]);
  const [externalImportProfiles, setExternalImportProfiles] = useState<ExternalImportProfileSummary[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [selectedExternalImportProfileId, setSelectedExternalImportProfileId] = useState("");
  const [showExternalImportSection, setShowExternalImportSection] = useState(false);
  const [templateDonorPaths, setTemplateDonorPaths] = useState<Record<string, string>>({});
  const [lastSgdkImportSummary, setLastSgdkImportSummary] = useState<SgdkImportSummary | null>(null);
  // Compatibilidade MUGEN (Experimental): relatorios gravados pelo importador do produto.
  const [mugenReports, setMugenReports] = useState<LoadedMugenReport[]>([]);
  const [mugenReportsProjectDir, setMugenReportsProjectDir] = useState<string | null>(null);
  const [mugenPanelOpen, setMugenPanelOpen] = useState(false);
  const [mugenReviewPath, setMugenReviewPath] = useState<string | null>(null);
  const mugenStateRef = useRef({ open: false, reports: [] as LoadedMugenReport[] });
  mugenStateRef.current = { open: mugenPanelOpen, reports: mugenReports };
  // Automacao E2E: substitui SO o dialogo nativo de pasta (que o WebDriver nao dirige).
  const pendingExternalImportPathRef = useRef<string | null>(null);
  const pendingProjectOpenFileRef = useRef<{ path: string | null } | null>(null);
  const [targetReview, setTargetReview] = useState<{ target: StudioVideoTarget; session: number } | null>(null);
  const [switchingTarget, setSwitchingTarget] = useState(false);
  const [showPort, setShowPort] = useState(false);
  const [showProjectWizard, setShowProjectWizard] = useState(false);
  const sms = useSmsProject({
    mode: smsMode,
    setArea: (area) => { setActiveWorkspace(area); setActiveViewportTab(area === "explorer" ? "scene" : area); },
    onOpened: () => {
      // The previous document was persisted before showing the chooser.
      setActiveProject("", ""); setActiveScenePath(""); setActiveScene(null); setSelectedEntityId(null);
      setProjectSourceKind(""); setProjectLegacyIndex(null); setPendingSceneDraft(null); setRightPanelMode("inspector");
      setLastSgdkImportSummary(null); setShowProjectWizard(false); openSms(null);
    },
    onCancel: () => { openSms(null); if (!activeProjectDir && !useEditorStore.getState().projectSourceKind.startsWith("sms_")) setShowProjectWizard(true); },
    runInStudio: (rom, sourceLabel) => loadRomIntoEmulator(rom, { sourceLabel }),
  });
  const smsRef = useRef(sms);
  smsRef.current = sms;
  const projectDirectory = sms.project?.directory || activeProjectDir;
  const projectName = sms.project?.name || activeProjectName;
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectWizardError, setProjectWizardError] = useState("");
  const [showAbout, setShowAbout] = useState(false);
  const [showProjectSettings, setShowProjectSettings] = useState(false);
  const [showDelivery, setShowDelivery] = useState(false);
  const [showSceneHistory, setShowSceneHistory] = useState(false);
  const [projectSettings, setProjectSettings] = useState<ProjectSettingsSnapshot | null>(null);
  const [projectSettingsDraft, setProjectSettingsDraft] =
    useState<ProjectSettingsPayload | null>(null);
  const [projectSettingsLoading, setProjectSettingsLoading] = useState(false);
  const [projectSettingsSaving, setProjectSettingsSaving] = useState(false);
  const [projectSettingsMessage, setProjectSettingsMessage] = useState("");
  const [projectSettingsError, setProjectSettingsError] = useState("");
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [toolCommands, setToolCommands] = useState<ShortcutCommand[]>([]);
  const [commandPaletteQuery, setCommandPaletteQuery] = useState("");
  const [commandAssets, setCommandAssets] = useState<{ project: string; entries: ShortcutCommand[]; failed?: boolean } | null>(null);
  const commandPaletteOrigin = useRef<HTMLElement | null>(null);
  const [showShortcutEditor, setShowShortcutEditor] = useState(false);
  const [shortcuts, setShortcuts] = useState(() =>
    loadShortcutCustomizations(DEFAULT_SHORTCUTS, localStorage)
  );
  const [copiedEntity, setCopiedEntity] = useState<Entity | null>(null);
  const [explorerBreadcrumb, setExplorerBreadcrumb] = useState<string | null>(null);
  const buildInFlightRef = useRef(false);
  const panelGroupRef = useRef<GroupImperativeHandle | null>(null);
  const panelGroupElement = useRef<HTMLDivElement | null>(null);
  const leftPanelRef = useRef<PanelImperativeHandle | null>(null);
  const rightPanelRef = useRef<PanelImperativeHandle | null>(null);
  const workspaceLayoutsRef = useRef(new Map<string, LayoutMap>());
  const settledLayoutRef = useRef<string | null>(null);
  const draggedLayoutRef = useRef<string | null>(null);
  const timelinePanelRef = useRef<PanelImperativeHandle | null>(null);
  const timelineShareRef = useRef(normalizeTimelinePercent(Number(localStorage.getItem(`${LAYOUT_STORAGE_KEY}::timeline`))));
  const sidebarRestoreRef = useRef(new Map<string, number>());
  const compactBeforeFocus = useRef<typeof compactPanel>("canvas");
  const tauriInternals =
    (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  const automationEnabled =
    typeof tauriInternals !== "undefined" ||
    import.meta.env.DEV ||
    String(import.meta.env.TAURI_ENV_DEBUG ?? "").toLowerCase() === "true" ||
    String(import.meta.env.TAURI_ENV_DEBUG ?? "") === "1" ||
    new URLSearchParams(window.location.search).has("e2e");

  const { defaultLayout: legacyDefaultLayout } = useDefaultLayout({
    id: "retrodev-layout",
    storage: typeof window !== "undefined" ? localStorage : undefined,
    panelIds: ["left", "center", "right"],
  });

  const selectedTemplate =
    projectTemplates.find((template) => template.id === selectedTemplateId) ?? null;
  const importAdvancedProjectTemplates = projectTemplates.filter(
    (template) => template.source_kind !== "builtin"
  );
  const selectedTemplateMegadriveOnly = selectedTemplate?.mega_drive_only
    ?? selectedTemplate?.source_kind === "external_sgdk";
  const selectedTemplateAvailability = selectedTemplate
    ? templateAvailability(selectedTemplate)
    : null;
  const selectedTemplateDonorPath = selectedTemplate
    ? templateDonorPaths[selectedTemplate.id] || selectedTemplate.default_donor_path || ""
    : "";
  const selectedTemplateFirstSuccessSteps =
    selectedTemplate && selectedTemplateAvailability
      ? getTemplateFirstSuccessSteps({
          template: selectedTemplate,
          target: newProjTarget,
          availability: selectedTemplateAvailability,
          donorPath: selectedTemplateDonorPath,
        })
      : [];
  const selectedExternalImportProfile =
    externalImportProfiles.find((profile) => profile.id === selectedExternalImportProfileId) ?? null;
  const estimatedProjectRoot = (newProjBaseDir || automaticBaseDirHint).trim();
  const estimatedProjectDirName =
    projectDestinationPreview?.suggested_dir_name ?? sanitizeProjectDirName(newProjName);
  const estimatedProjectDestination =
    projectDestinationPreview?.resolved_path ??
    joinProjectPathPreview(estimatedProjectRoot, estimatedProjectDirName);
  const pendingSuggestedProjectName =
    projectDestinationPreview?.suggested_name &&
    projectDestinationPreview.suggested_name !== newProjName
      ? projectDestinationPreview.suggested_name
      : null;
  const detectedExistingProjectPreview =
    projectDestinationPreview?.collision_status === "existing_project"
      ? projectDestinationPreview
      : lastExistingProjectPreview &&
          lastExistingProjectPreview.suggested_name === newProjName
        ? lastExistingProjectPreview
        : null;
  const projectSettingsNameError =
    projectSettingsDraft && !projectSettingsDraft.internal_rom_name.trim()
      ? "Nome interno da ROM e obrigatorio"
      : "";
  const projectSettingsActiveWarnings = projectSettingsDraft
    ? projectSettingsWarnings(projectSettingsDraft)
    : projectSettings?.warnings ?? [];
  const workspaceMeta =
    WORKSPACE_ITEMS.find((workspace) => workspace.id === activeWorkspace) ?? WORKSPACE_ITEMS[0];
  const shellConfig = resolveWorkspaceShellConfig(activeWorkspace, shellWidth);
  const layoutKey = workspaceLayoutKey(activeWorkspace, shellDensity);
  const profilesKey = `${LAYOUT_STORAGE_KEY}::profiles::${activeWorkspace}`;
  const serializedLayoutProfiles = localStorage.getItem(profilesKey);
  const savedProfiles = useMemo(() => readWorkspaceLayoutProfiles(serializedLayoutProfiles), [serializedLayoutProfiles]);
  const compactShell = shellWidth < 960;
  const propertiesLeft = activeWorkspace === "scene" && sceneDesk.propertiesLeft;
  const projectPaneAvailable = activeWorkspace === "scene" && !focusedShell && !showProjectWizard;
  const projectPinned = projectPaneAvailable && sceneDesk.projectPinned === true;
  const projectTemporary = projectPaneAvailable && !projectPinned && projectPeek;
  const projectSide = propertiesLeft ? "right" : "left";
  const layoutRevision = `${layoutKey}:${propertiesLeft}:${focusedShell}:${projectPinned}`;
  const splitTimeline = activeWorkspace === "scene" && activeViewportTab === "scene" && sceneDesk.desk === "animate" && !focusedShell;
  const sceneDocks = activeWorkspace === "scene" && !focusedShell ? sceneDesk.docks : undefined;
  const projectDockVisible = !sceneDocks || (["project", "layers"] as const).some((panel) => {
    const target = sceneDocks.destinations[panel];
    return target === "floating" || (target !== "hidden" && target !== "inline" && !sceneDocks.collapsed.includes(target)
      && sceneDocks.active[target] === panel);
  });
  const floating = useFloatingStudioPanels(useCallback((reason: string) => {
    useEditorStore.getState().logMessage("error", "O painel não abriu em outra janela. A disposição atual foi recuperada. " + reason);
  }, []));
  const leftMinimum = propertiesLeft ? 320 : 200;
  const rightMinimum = propertiesLeft ? 200 : 320;
  const leftAvailable = propertiesLeft ? shellConfig.showRight : projectPinned;
  const rightAvailable = propertiesLeft ? projectPinned : shellConfig.showRight;
  const workspaceDefaultLayout = placeScenePanels(shellConfig.panels, propertiesLeft);
  const compactVisiblePanel = focusedShell ||
    (compactPanel === "inspector" && !shellConfig.showRight)
    ? "canvas"
    : compactPanel;
  const compactTabs: ["canvas" | "inspector", string][] = [
    ...(propertiesLeft && !focusedShell ? [["inspector", "Propriedades"]] as ["inspector", string][] : []),
    ["canvas", workspaceMeta.label],
    ...(shellConfig.showRight && !propertiesLeft && !focusedShell ? [["inspector", "Propriedades"]] as ["inspector", string][] : []),
  ];
  useEffect(() => {
    setCompactPanel(activeWorkspace === "debug" && shellConfig.showRight ? "inspector" : "canvas");
  }, [activeWorkspace, compactShell, shellConfig.showRight]);
  useEffect(() => {
    if (!projectPaneAvailable) closeProjectPeek();
  }, [projectPaneAvailable, closeProjectPeek]);
  useTransientProjectPane(projectTemporary, closeProjectPeek, projectPaneTrigger);
  const defaultRightMode = shellConfig.defaultRightMode;
  const shortcutConflicts = findShortcutConflicts(shortcuts);
  const paletteCommands = useMemo(() => getPaletteCommands(shortcuts).filter((command) =>
    EXECUTABLE_COMMAND_IDS.has(command.id)
  ), [shortcuts]);
  const searchProjectAssets = showCommandPalette && commandPaletteQuery.trim().length > 1;
  useEffect(() => {
    if (!searchProjectAssets || !activeProjectDir || commandAssets?.project === activeProjectDir) return;
    let cancelled = false;
    const pending = window.setTimeout(() => {
      void listProjectAssets(activeProjectDir).then((assets) => {
        if (!cancelled) setCommandAssets({ project: activeProjectDir, entries: projectAssetCommands(assets.map(({ relative_path }) => relative_path)) });
      }).catch(() => {
        if (!cancelled) setCommandAssets({ project: activeProjectDir, entries: [], failed: true });
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(pending);
    };
  }, [activeProjectDir, commandAssets?.project, searchProjectAssets]);
  const files = searchProjectAssets && commandAssets?.project === activeProjectDir ? commandAssets : null;
  const commandPaletteResults = useMemo(() => {
    const commands = searchCommands(commandPaletteQuery, [...paletteCommands, ...toolCommands]);
    if (!files?.entries.length) return commands;
    const matchingFiles = searchCommands(commandPaletteQuery, files.entries).slice(0, 12);
    return [...commands, ...matchingFiles].sort((a, b) => b.score - a.score);
  }, [commandPaletteQuery, files, paletteCommands, toolCommands]);

  useLiveValidationController();

  useEffect(() => {
    function handleResize() {
      const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
      setShellWidth(window.innerWidth / zoom);
    }

    window.addEventListener("resize", handleResize);
    const zoomObserver = new MutationObserver(handleResize);
    zoomObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => {
      window.removeEventListener("resize", handleResize);
      zoomObserver.disconnect();
    };
  }, []);

  function openToolsWorkspace(
    activeTool: ToolTab,
    workspace: ToolWorkspace,
    showAdvanced = false
  ) {
    if (sceneDocks) setSceneDesk((current) => {
      if (!current.docks) return current;
      const target = current.docks.destinations.tools;
      return { ...current, docks: moveSceneDockPanel(current.docks, "tools", target === "hidden" ? "right" : target) };
    });
    setRightPanelMode("tools");
    setToolPanelActive(activeTool);
    setToolPanelWorkspace(workspace);
    setToolPanelShowAdvanced(showAdvanced);
  }

  // Ponte Studio → REX: um pedido da inspeção do teste abre a ferramenta Reverse no perfil comprovado.
  const rexBridgeRequest = useEditorStore((state) => state.rexBridgeRequest);
  const lastRexBridgeSeq = useRef<number | null>(null);
  useEffect(() => {
    if (!rexBridgeRequest || lastRexBridgeSeq.current === rexBridgeRequest.seq) return;
    lastRexBridgeSeq.current = rexBridgeRequest.seq;
    setActiveWorkspace("debug");
    openToolsWorkspace("reverse", "debug", true);
  }, [rexBridgeRequest]);

  function openPropertiesWorkspace() {
    setRightPanelMode("inspector");
    if (sceneDocks) setSceneDesk((current) => {
      if (!current.docks) return current;
      const target = current.docks.destinations.properties;
      return { ...current, docks: moveSceneDockPanel(current.docks, "properties", target === "hidden" ? "right" : target) };
    });
  }

  function openRuntimeSetupForIssue() {
    setActiveWorkspace("debug");
    setActiveViewportTab("scene");
    openToolsWorkspace("setup", "debug", true);
  }

  function openToolsCommand(activeTool: ToolTab, workspace: ToolWorkspace, showAdvanced = false) {
    const currentShell = resolveWorkspaceShellConfig(activeWorkspace, shellWidth);
    setFocusedShell(false);
    if (!currentShell.showRight) {
      handleWorkspaceSelect(workspace === "debug" || activeTool === "setup" ? "debug" : "scene");
    } else if (!compactShell) {
      const side = propertiesLeft ? "left" : "right";
      if (hiddenSidePanels[side] && !focusedShell) sidebarAction(side);
    }
    if (compactShell) {
      window.requestAnimationFrame(() => setCompactPanel("inspector"));
    }
    openToolsWorkspace(activeTool, workspace, showAdvanced);
  }

  function openCommandPalette() {
    if (showCommandPalette) return;
    commandPaletteOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setToolCommands(contextualToolCommands(document));
    setCommandPaletteQuery("");
    setCommandAssets(null);
    setShowCommandPalette(true);
  }

  function closeCommandPalette() {
    setShowCommandPalette(false);
    const origin = commandPaletteOrigin.current;
    requestAnimationFrame(() => { if (origin?.isConnected) origin.focus({ preventScroll: true }); });
  }

  function executeCommandPaletteEntry(commandId: string) {
    setShowCommandPalette(false);
    if (commandId.startsWith("tool.")) {
      const { control, reason } = resolveToolControl(document, commandId);
      if (!control) {
        if (reason) logMessage("warn", reason);
        return;
      }
      for (let parent = control.parentElement; parent; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      control.focus();
      if (control.getAttribute("aria-expanded") !== "true") control.click();
      return;
    }
    const path = assetPathFromCommand(commandId);
    if (path === null) {
      executeAppCommand(commandId);
      return;
    }
    const state = useEditorStore.getState();
    if (!path || files?.project !== state.activeProjectDir || !files?.entries.some(({ id }) => id === commandId)) return;
    state.setExplorerAssetPath(path);
    state.openStudioEditor({ focus: { ...state.studio.focus, task: "files" } });
  }

  function updateShortcut(commandId: string, value: string) {
    setShortcuts((current) => {
      const next = updateShortcutBinding(current, commandId, value);
      saveShortcutCustomizations(next, DEFAULT_SHORTCUTS, localStorage);
      return next;
    });
  }

  function resetShortcut(commandId: string) {
    const defaultShortcut = DEFAULT_SHORTCUTS.find((shortcut) => shortcut.id === commandId);
    if (!defaultShortcut) {
      return;
    }
    setShortcuts((current) => {
      const next = updateShortcutBinding(current, commandId, defaultShortcut.keys);
      saveShortcutCustomizations(next, DEFAULT_SHORTCUTS, localStorage);
      return next;
    });
  }

  function resetAllShortcuts() {
    setShortcuts(resetShortcutCustomizations(DEFAULT_SHORTCUTS, localStorage));
  }

  function isCommandDisabled(commandId: string) {
    if (commandId.startsWith("tool.")) return !resolveToolControl(document, commandId).control;
    if (sms.project) {
      if (commandId === "build.run") return !sms.canBuild;
      if (commandId === "scene.save") return sms.busy || !sms.dirty;
      if (commandId === "edit.undo") return sms.busy || !sms.canUndo;
      if (commandId === "edit.redo") return sms.busy || !sms.canRedo;
      if (commandId.startsWith("workspace.")) return !!sms.unavailable(commandId.slice(10) as EditorWorkspace);
      if (!["project.open", "project.new", "layout.focus", "layout.save", "layout.restore", "commandPalette.open", "shortcuts.edit", "console.open"].includes(commandId)) return true;
    }
    if (commandId === "build.run") return building || !activeProjectDir || liveBuildBlocked;
    if (
      commandId === "scene.save" ||
      commandId === "build.validate" ||
      commandId === "code.generate" ||
      commandId === "tools.palette" ||
      commandId === "tools.assetBrowser"
    ) {
      return !activeProjectDir;
    }
    if (commandId === "emulator.stop") return !emulatorLoaded;
    return false;
  }

  // Painéis (ex.: "Próximos passos") pedem comandos canônicos sem acoplar ao shell.
  const executeAppCommandRef = useRef<(commandId: string) => void>(() => {});
  executeAppCommandRef.current = executeAppCommand;
  useEffect(() => {
    const onCommand = (event: Event) => {
      const commandId = (event as CustomEvent<{ commandId?: string }>).detail?.commandId;
      if (commandId) executeAppCommandRef.current(commandId);
    };
    window.addEventListener(APP_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(APP_COMMAND_EVENT, onCommand);
  }, []);

  function executeAppCommand(commandId: string) {
    if (isCommandDisabled(commandId)) {
      return;
    }

    switch (commandId) {
      case "project.open":
        void handleOpenProject();
        break;
      case "scene.save":
        void handleSaveScene();
        break;
      case "build.run":
        void handleBuildAndRun();
        break;
      case "build.validate":
        void handleValidate();
        break;
      case "code.generate":
        void handleGenerateC();
        break;
      case "edit.undo":
        if (sms.project) sms.stepHistory(-1); else if (!dispatchGraphHistory("undo") && !dispatchTilemapHistory("undo")) undo();
        break;
      case "edit.redo":
        if (sms.project) sms.stepHistory(1); else if (!dispatchGraphHistory("redo") && !dispatchTilemapHistory("redo")) redo();
        break;
      case "layout.focus":
        toggleFocusMode();
        break;
      case "layout.save":
        saveCurrentLayout();
        break;
      case "layout.restore":
        restoreSavedLayout();
        break;
      case "commandPalette.open":
        openCommandPalette();
        break;
      case "shortcuts.edit":
        setShowShortcutEditor(true);
        break;
      case "workspace.scene":
        handleWorkspaceSelect("scene");
        break;
      case "workspace.logic":
        handleWorkspaceSelect("logic");
        break;
      case "workspace.artstudio":
        handleWorkspaceSelect("artstudio");
        break;
      case "tools.runtimeSetup":
        openToolsCommand("setup", "debug", true);
        break;
      case "tools.assetBrowser":
        openToolsCommand("assets", "editing", true);
        break;
      case "tools.palette":
        openToolsCommand("palette", "editing");
        break;
      case "console.open":
        if (!consoleVisible) {
          toggleConsole();
        }
        break;
      case "emulator.play":
        void handlePlay();
        break;
      case "emulator.stop":
        void handleEmulatorStop();
        break;
      default:
        logMessage("warn", `[Command Palette] Comando sem executor: ${commandId}`);
    }
  }

  function applyShellLayout(nextLayout: LayoutMap) {
    const group = panelGroupRef.current;
    const element = panelGroupElement.current;
    if (!group || !element || !("center" in group.getLayout())) return;
    const width = Array.from(element.children).reduce((sum, pane) =>
      pane instanceof HTMLElement && pane.hasAttribute("data-panel") ? sum + pane.offsetWidth : sum, 0);
    let visibleLayout = nextLayout;
    if (activeWorkspace === "scene") {
      const projectWidth = nextLayout[projectSide];
      const reservedProjectWidth = projectPinned
        ? projectWidth || Math.min(nextLayout.center - 20, workspaceDefaultLayout[projectSide])
        : 0;
      visibleLayout = {
        ...nextLayout, [projectSide]: reservedProjectWidth, center: nextLayout.center + projectWidth - reservedProjectWidth,
      };
    }
    const fitted = fitWorkspaceLayout(visibleLayout, width, leftAvailable ? leftMinimum : 0, rightAvailable ? rightMinimum : 0);
    updateHiddenSidePanels(group.setLayout(fitted));
  }

  function updateHiddenSidePanels(layout: Record<string, number>) {
    const left = (layout.left ?? 0) < 0.01;
    const right = (layout.right ?? 0) < 0.01;
    setHiddenSidePanels((current) => current.left === left && current.right === right ? current : { left, right });
  }

  function getCurrentLayout(): LayoutMap | undefined {
    const layout = panelGroupRef.current?.getLayout();
    if (!layout || !("center" in layout)) return undefined;
    return { left: layout.left ?? 0, center: layout.center, right: layout.right ?? 0 };
  }

  function getRememberedLayout() {
    const remembered = workspaceLayoutsRef.current.get(layoutKey)
      ?? readWorkspaceLayout(localStorage.getItem(`${layoutKey}::current`))?.layout;
    if (remembered) return placeScenePanels(remembered, propertiesLeft);
    if (activeWorkspace !== "scene") return workspaceDefaultLayout;
    const legacy = readWorkspaceLayout(localStorage.getItem(getLayoutStorageKeyForDensity(LAYOUT_STORAGE_KEY, shellDensity)))
      ?? readWorkspaceLayout(localStorage.getItem(LAYOUT_STORAGE_KEY))
      ?? readWorkspaceLayout(JSON.stringify(legacyDefaultLayout ?? null));
    return legacy && legacy.layout.left > 0 && legacy.layout.right > 0
      ? placeScenePanels(legacy.layout, propertiesLeft)
      : workspaceDefaultLayout;
  }

  function rememberLayout(layout: LayoutMap, propertiesOnLeft = propertiesLeft) {
    const semanticWidths = placeScenePanels(layout, propertiesOnLeft);
    workspaceLayoutsRef.current.set(layoutKey, semanticWidths);
    localStorage.setItem(`${layoutKey}::current`, JSON.stringify({ layout: semanticWidths }));
  }

  function layoutWithProjectWidth(layout: LayoutMap): LayoutMap {
    if (activeWorkspace !== "scene" || projectPinned || layout[projectSide] > 0) return layout;
    const width = Math.min(layout.center - 20, getRememberedLayout()[projectSide]);
    if (width <= 0) return layout;
    return { ...layout, [projectSide]: width, center: layout.center - width };
  }

  function changeProjectPin(pinned: boolean) {
    setProjectPeek(false);
    setSceneDesk((current) => {
      const panel = current.projectTab === "layers" ? "layers" : "project";
      const target = current.docks?.destinations[panel];
      return {
        ...current,
        projectPinned: pinned,
        docks: pinned && current.docks && target
          ? moveSceneDockPanel(current.docks, panel, target === "hidden" ? projectSide : target)
          : current.docks,
      };
    });
    if (!pinned) projectPaneTrigger.current?.focus();
  }

  function changeSceneDesk(desk: SceneDesk) {
    setSceneDesk((current) => ({
      ...current, desk,
      ...(desk === "animate" && current.docks?.destinations.timeline === "hidden"
        ? { docks: moveSceneDockPanel(current.docks, "timeline", "bottom") } : {}),
    }));
    setPropertiesDock(null);
    setFocusedShell(false);
    setCompactPanel("canvas");
    if (activeWorkspace !== "scene") handleWorkspaceSelect("scene");
  }

  function moveProperties() {
    if (sceneDocks) {
      const side = sceneDocks.destinations.properties === "left" ? "right" : "left";
      setSceneDesk((current) => current.docks
        ? { ...current, docks: moveSceneDockPanel(current.docks, "properties", side) }
        : current);
      return;
    }
    const previous = getCurrentLayout() ?? getRememberedLayout();
    rememberLayout(layoutWithProjectWidth(previous));
    setSceneDesk((current) => ({ ...current, propertiesLeft: !current.propertiesLeft }));
    if (compactShell) setCompactPanel("inspector");
  }

  function closePropertiesDock(side?: "left" | "right") {
    setPropertiesDock(null);
    if (side && propertiesLeft !== (side === "left")) moveProperties();
    requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-testid="workspace-dock-properties"]')?.focus());
  }

  function sidebarAction(side: "left" | "right", intent?: LayoutResizeIntent) {
    if (activeWorkspace === "scene" && side === projectSide && !intent) {
      changeProjectPin(false);
      return;
    }
    const panel = side === "left" ? leftPanelRef.current : rightPanelRef.current;
    if (!panel) return;
    const size = panel.getSize();
    const minimum = side === "left" ? leftMinimum : rightMinimum;
    const restoreKey = `${layoutKey}:${propertiesLeft}:${side}`;
    if (!intent) {
      const layout = getCurrentLayout();
      if (!layout) return;
      const collapsed = layout[side] < 0.01;
      if (!collapsed) sidebarRestoreRef.current.set(restoreKey, layout[side]);
      const next = collapsed ? Math.min(layout.center - 20, sidebarRestoreRef.current.get(restoreKey) ?? workspaceDefaultLayout[side]) : 0;
      if (collapsed && next <= 0) panel.resize(minimum);
      else applyShellLayout({ ...layout, [side]: next, center: layout.center + layout[side] - next });
    } else if (intent.type === "step") {
      const delta = side === "left" ? intent.delta : -intent.delta;
      panel.resize(Math.max(minimum, size.inPixels + delta));
    } else if (intent.type === "minimum") {
      panel.resize(minimum);
    } else if (intent.type === "maximum") {
      panel.resize("55%");
    } else {
      panel.resize(`${workspaceDefaultLayout[side]}%`);
    }
    const layout = getCurrentLayout();
    if (layout) {
      updateHiddenSidePanels(layout);
      rememberLayout(layoutWithProjectWidth(layout));
    }
  }

  function toggleFocusMode() {
    setPropertiesDock(null);
    if (!focusedShell) {
      const currentLayout = getCurrentLayout();
      if (currentLayout) rememberLayout(layoutWithProjectWidth(currentLayout));
      compactBeforeFocus.current = compactPanel;
      setFocusedShell(true);
      if (consoleVisible) {
        toggleConsole();
      }
      return;
    }

    setFocusedShell(false);
    setCompactPanel(compactBeforeFocus.current);
  }

  function saveCurrentLayout(name?: string) {
    const current = !focusedShell && getCurrentLayout();
    const layout = current ? layoutWithProjectWidth(current) : getRememberedLayout();
    const savedName = name?.trim().slice(0, 60) || readWorkspaceLayout(localStorage.getItem(layoutKey))?.name || "Minha disposição";
    const snapshot = { layout, scene: sceneDesk, name: savedName, timelinePercent: timelineShareRef.current };
    localStorage.setItem(layoutKey, JSON.stringify(snapshot));
    localStorage.setItem(profilesKey, JSON.stringify(saveWorkspaceLayoutProfile(savedProfiles, snapshot)));
    logMessage("success", `[Layout] ${savedName} salva para a densidade ${shellDensity}.`);
  }

  function restoreSavedLayout() {
    const saved = readWorkspaceLayout(localStorage.getItem(layoutKey))
      ?? readWorkspaceLayout(localStorage.getItem(getLayoutStorageKeyForDensity(LAYOUT_STORAGE_KEY, shellDensity)))
      ?? readWorkspaceLayout(localStorage.getItem(LAYOUT_STORAGE_KEY));
    if (!saved) {
      logMessage("warn", "[Layout] Nenhum layout salvo neste host.");
      return;
    }
    restoreLayoutProfile(saved);
  }

  function restoreLayoutProfile(saved: WorkspaceLayoutSnapshot) {
    localStorage.setItem(layoutKey, JSON.stringify(saved));
    rememberLayout(saved.layout, activeWorkspace === "scene" && saved.scene.propertiesLeft);
    if (activeWorkspace === "scene") {
      setProjectPeek(false);
      setRightPanelMode("inspector");
      if (saved.scene.docks) {
        floating.dockPanel("timeline");
        floating.dockPanel("properties");
      }
      timelineShareRef.current = saved.timelinePercent;
      timelinePanelRef.current?.resize(`${saved.timelinePercent}%`);
      localStorage.setItem(`${LAYOUT_STORAGE_KEY}::timeline`, String(saved.timelinePercent));
      setSceneDesk(saved.scene);
    }
    setFocusedShell(false);
    applyShellLayout(saved.layout);
    logMessage("success", `[Layout] ${saved.name || "Disposição salva"} restaurada.`);
  }

  function restoreDefaultLayout() {
    const layout = shellConfig.panels;
    rememberLayout(layout, false);
    if (activeWorkspace === "scene") setSceneDesk(DEFAULT_SCENE_DESK);
    setCompactPanel("canvas");
    setFocusedShell(false);
    applyShellLayout(layout);
  }

  function customizeSceneDocks() {
    floating.dockPanel("timeline");
    floating.dockPanel("properties");
    setSceneDesk((current) => ({ ...current, docks: defaultSceneDocks(current.desk, current.propertiesLeft, current.projectTab) }));
  }

  useEffect(() => {
    localStorage.setItem(`${LAYOUT_STORAGE_KEY}::last-scene-desk`, JSON.stringify({
      layout: { left: 0, center: 100, right: 0 }, scene: sceneDesk,
    }));
  }, [sceneDesk]);

  useEffect(() => {
    if (compactShell) return;
    const layout = focusedShell ? shellConfig.focusLayout : getRememberedLayout();
    draggedLayoutRef.current = null;
    let secondFrame = 0;
    const frame = window.requestAnimationFrame(() => {
      applyShellLayout(layout);
      secondFrame = window.requestAnimationFrame(() => {
        applyShellLayout(layout);
        settledLayoutRef.current = layoutRevision;
      });
    });
    return () => {
      settledLayoutRef.current = null;
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [layoutRevision, compactShell, sceneDocks !== undefined, showProjectWizard]);

  useEffect(() => {
    if (focusedShell) {
      return;
    }

    if (defaultRightMode === "tools") {
      setRightPanelMode("tools");
    } else if (defaultRightMode === "inspector") {
      setRightPanelMode("inspector");
    }
  }, [activeWorkspace, focusedShell, defaultRightMode]);

  useEffect(() => {
    if (activeWorkspace === "debug" || activeWorkspace === "explorer") {
      return;
    }

    if (
      activeViewportTab === "scene" ||
      activeViewportTab === "game" ||
      activeViewportTab === "logic" ||
      activeViewportTab === "retrofx" ||
      activeViewportTab === "artstudio"
    ) {
      setActiveWorkspace(activeViewportTab);
    }
  }, [activeViewportTab, activeWorkspace, setActiveWorkspace]);

  useEffect(() => {
    if (activeWorkspace !== "explorer") {
      setExplorerBreadcrumb(null);
    }
  }, [activeWorkspace]);


  useEffect(() => {
    if (!showProjectWizard) {
      setShowExternalImportSection(false);
      return;
    }

    let cancelled = false;

    async function loadTemplates() {
      setTemplatesLoading(true);
      try {
        const [templates, profiles] = await Promise.all([
          listProjectTemplates(),
          listExternalImportProfiles(),
        ]);
        if (cancelled) {
          return;
        }
        setProjectTemplates(templates);
        setExternalImportProfiles(profiles);
        setSelectedTemplateId((current) => {
          if (templates.some((template) => template.id === current)) {
            return current;
          }
          return getDefaultTemplateId(templates);
        });
        setSelectedExternalImportProfileId((current) => {
          if (profiles.some((profile) => profile.id === current)) {
            return current;
          }
          const defaultProfile = profiles.find((profile) => profile.importable) ?? profiles[0];
          return defaultProfile?.id ?? "";
        });
      } catch (error) {
        if (!cancelled) {
          setProjectTemplates([]);
          setExternalImportProfiles([]);
          setProjectWizardError("Não foi possível carregar os modelos e formatos. Feche e abra o assistente para tentar novamente.");
          logMessage("error", `[Projeto] Falha ao carregar templates: ${describeError(error)}`);
        }
      } finally {
        if (!cancelled) {
          setTemplatesLoading(false);
        }
      }
    }

    void loadTemplates();

    return () => {
      cancelled = true;
    };
  }, [showProjectWizard, logMessage]);

  useEffect(() => {
    if (!showProjectWizard) {
      return;
    }

    let cancelled = false;

    void suggestProjectBaseDir()
      .then((path) => {
        if (!cancelled) {
          setAutomaticBaseDirHint(path);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAutomaticBaseDirHint("");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [showProjectWizard]);

  useEffect(() => {
    if (!showProjectWizard) {
      setProjectDestinationPreview(null);
      setLastExistingProjectPreview(null);
      return;
    }

    if (!estimatedProjectRoot) {
      setProjectDestinationPreview(null);
      return;
    }

    let cancelled = false;
    void previewProjectDestination(newProjName, estimatedProjectRoot)
      .then((preview) => {
        if (cancelled) {
          return;
        }

        setProjectDestinationPreview(preview);
        if (preview.collision_status === "existing_project") {
          setLastExistingProjectPreview(preview);
        }

        if (
          projectNameSuggestionMode === "auto" &&
          preview.suggested_name.trim() &&
          preview.suggested_name !== newProjName
        ) {
          setNewProjName(preview.suggested_name);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProjectDestinationPreview(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [showProjectWizard, estimatedProjectRoot, newProjName, projectNameSuggestionMode]);

  useEffect(() => {
    if (projectDirectory) {
      setShowProjectWizard(false);
      return;
    }

    setShowProjectWizard(true);
  }, [projectDirectory]);

  useEffect(() => {
    if (!activeProjectDir) {
      return;
    }

    void authorizeProjectAssetScope(activeProjectDir).catch((error) => {
      logMessage(
        "error",
        `[Assets] O asset protocol recusou o projeto ativo: ${describeError(error)}`
      );
    });
  }, [activeProjectDir, logMessage]);

  useEffect(() => {
    if (selectedTemplateMegadriveOnly && newProjTarget !== "megadrive") {
      setNewProjTarget("megadrive");
    }
  }, [newProjTarget, selectedTemplateMegadriveOnly]);

  useEffect(() => {
    if (!activeProjectDir) {
      return;
    }

    let cancelled = false;

    async function pollAssetChanges() {
      try {
        const result = await pollProjectAssetChanges(activeProjectDir);
        if (cancelled || !result.changed) {
          return;
        }

        requestHwValidationRefresh();
        const preview = result.changed_paths.slice(0, 2).join(", ");
        const suffix = result.changed_paths.length > 2 ? "..." : "";
        logMessage(
          "info",
          `[Hot Reload] ${result.changed_paths.length} asset(s) alterado(s) no disco: ${preview}${suffix}. Revalidando preview live.`
        );
      } catch (error) {
        if (!cancelled) {
          logMessage("warn", `[Hot Reload] Falha ao verificar assets do projeto: ${describeError(error)}`);
        }
      }
    }

    void pollAssetChanges();
    const intervalId = window.setInterval(() => {
      void pollAssetChanges();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [activeProjectDir, logMessage, requestHwValidationRefresh]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isEditableTarget(event.target)) {
        return;
      }

      const resolved = resolveShortcutCommand(
        event,
        shortcuts,
        EXECUTABLE_COMMAND_IDS,
        getActiveShortcutScope(activeWorkspace)
      );
      if (resolved.conflict) {
        event.preventDefault();
        logMessage(
          "warn",
          `[Atalhos] Conflito em ${resolved.conflict.displayKey}: ${resolved.conflict.labels.join(" / ")}.`
        );
        return;
      }

      if (resolved.commandId) {
        event.preventDefault();
        executeAppCommand(resolved.commandId);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeWorkspace, executeAppCommand, logMessage, shortcuts]);

  function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  function reportDiagnostic(diagnostic: ActionableDiagnostic) {
    logDiagnostic(diagnostic);
  }

  const buildDisabledReason = getLiveBuildBlockReason({
    activeProjectDir,
    building,
    hwStatus,
    hwValidationState,
  });
  const buildWarningSummary = getLiveBuildWarningSummary({
    activeProjectDir,
    building,
    hwStatus,
    hwValidationState,
  });
  const buildLiveIndicator = getLiveToolbarIndicator({
    activeProjectDir,
    hwStatus,
    hwValidationError,
    hwValidationState,
  });
  const liveBuildPendingSummary =
    buildLiveIndicator?.label === "ANALISANDO" ? buildLiveIndicator.detail : null;
  const liveBuildErrorSummary =
    buildLiveIndicator?.label === "ERRO LIVE" ? buildLiveIndicator.detail : null;
  const liveBuildBlocked =
    hwValidationState === "fresh" && Boolean(hwStatus && hwStatus.errors.length > 0);
  const toolbarIssues = [
    ...(liveBuildBlocked && buildDisabledReason ? [buildDisabledReason] : []),
    ...(!liveBuildBlocked && buildWarningSummary ? [buildWarningSummary] : []),
    ...(!liveBuildBlocked && liveBuildErrorSummary ? [`Live: ${liveBuildErrorSummary}`] : []),
    ...(hwStatus?.warnings ?? []),
  ].filter((issue, index, all) => issue && all.indexOf(issue) === index);
  const buildStatus = building
    ? "building"
    : liveBuildBlocked
      ? "blocked"
      : buildWarningSummary
        ? "warn"
        : buildLiveIndicator?.label === "DESATUAL."
          ? "stale"
          : activeProjectDir
            ? "ready"
            : "idle";
  const importStatus = projectSourceKind || "builtin";
  const emulationStatus = emulatorLoaded ? (emulPaused ? "paused" : "loaded") : "idle";
  const budget = sceneHardwareSummary(activeTarget, activeScene, hwStatus, hwValidationState === "fresh" && hwValidatedRevision === sceneRevision, Boolean(sms.project));
  const hardwareSummary = !hwStatus
    ? "hardware n/a"
    : hwStatus.analysis_mode === "native_c"
      ? measuredVram?.available
        ? `VRAM real ${Math.round(measuredVram.used_bytes / 1024)}/${Math.round(hwStatus.vram_limit / 1024)}KB (C nativo)`
        : `VRAM —/${Math.round(hwStatus.vram_limit / 1024)}KB (C nativo: medida ao rodar)`
      : `VRAM ${Math.round(hwStatus.vram_used / 1024)}/${Math.round(hwStatus.vram_limit / 1024)}KB · ${budget.sprites} · ${budget.peak}`;
  const lastConsoleMessage =
    [...consoleEntries].reverse().find((entry) => entry.level === "error" || entry.level === "warn")
      ?.message ?? consoleEntries[consoleEntries.length - 1]?.message ?? "";
  const breadcrumbItems = [
    projectName || "Sem projeto",
    activeWorkspace === "explorer"
      ? "Explorer"
      : activeScenePath || workspaceMeta.label,
    ...(activeWorkspace === "explorer" && explorerBreadcrumb ? [explorerBreadcrumb] : []),
  ];
  async function runWindowAction(action: (typeof DESKTOP_WINDOW_ACTIONS)[number]) {
    try {
      await getCurrentWindow()[action.method]();
    } catch (error) {
      logMessage("error", `[Janela] Falha ao executar “${action.label}”. ${String(error)}`);
    }
  }

  const desktopWindowMenu: UnifiedTopBarSection = {
    title: "Janela",
    actions: DESKTOP_WINDOW_ACTIONS.map((action) => ({
      label: action.label,
      onClick: () => void runWindowAction(action),
      accent: action.id === "close" ? "danger" : undefined,
      testId: `menu-action-window-${action.id}`,
    })),
  };
  const topBarMenuSections: UnifiedTopBarSection[] = [
    ...(isDesktopWindow ? [desktopWindowMenu] : []),
    {
      title: "Projeto",
      actions: [
        {
          label: "Novo Projeto",
          onClick: () => setShowProjectWizard(true),
          accent: "primary",
          shortcut: getShortcutLabel("project.new", shortcuts),
          title: getShortcutTitle("project.new", "Criar novo projeto", shortcuts),
          testId: "menu-action-project-new",
        },
        {
          label: "Abrir Projeto",
          onClick: () => void handleOpenProject(),
          shortcut: getShortcutLabel("project.open", shortcuts),
          title: getShortcutTitle("project.open", "Abrir workspace existente", shortcuts),
          testId: "menu-action-project-open",
        },
        {
          label: "Abrir Master System (SMSForge)",
          onClick: () => setSmsMode("open"),
          title: "Selecionar projeto, compilar a variante e testar no emulador do Studio",
          testId: "menu-action-smsforge",
        },
        {
          label: creatingProject ? "Importando..." : "Importar Projeto Externo",
          onClick: () => { setShowExternalImportSection(true); setShowProjectWizard(true); setProjectWizardError(""); },
          disabled: creatingProject || templatesLoading,
          title: "Importar SGDK, GameMaker, Godot, MUGEN, OpenBOR ou outro projeto externo suportado",
          testId: "menu-action-project-import-external",
        },
        {
          label: "Importar Asset",
          onClick: handleImportAsset,
          disabled: !activeProjectDir,
          title: activeProjectDir
            ? "Abrir o ArtStudio para importar imagem, command.dat e preparar assets canonicos"
            : "Abra ou crie um projeto antes de importar assets",
          testId: "menu-action-asset-import",
        },
        {
          label: "Salvar",
          onClick: () => void handleSaveScene(),
          disabled: sms.project ? !sms.dirty || sms.busy : !activeProjectDir,
          shortcut: getShortcutLabel("scene.save", shortcuts),
          title: getShortcutTitle("scene.save", "Salvar cena ativa", shortcuts),
        },
        {
          label: "Relatorio MUGEN",
          onClick: () => {
            if (activeProjectDir) void showMugenCompatibility(activeProjectDir, true);
          },
          disabled: !activeProjectDir,
          title: activeProjectDir
            ? "Reabrir o relatorio de compatibilidade da importacao MUGEN (Experimental)"
            : "Abra um projeto importado de MUGEN para ver o relatorio",
          testId: "menu-action-mugen-report",
        },
        {
          label: "Portar…",
          onClick: () => setShowPort(true),
          disabled: !projectDirectory,
          testId: "menu-action-port",
          title: "Planejar o port deste jogo para outro console",
        },
        {
          label: "Configuracoes",
          onClick: () => void handleOpenProjectSettings(),
          disabled: !activeProjectDir,
          title: "Abrir configuracoes do projeto",
          testId: "menu-action-project-settings",
        },
        {
          label: "Fechar",
          onClick: () => void handleCloseProject(),
          disabled: !projectDirectory || sms.busy,
          accent: "danger",
        },
      ],
    },
    {
      title: "Editar",
      actions: [
        {
          label: "Desfazer",
          onClick: () => executeAppCommand("edit.undo"),
          disabled: sms.project ? !sms.canUndo || sms.busy : !activeProjectDir,
          shortcut: getShortcutLabel("edit.undo", shortcuts),
          title: getShortcutTitle("edit.undo", "Desfazer a ultima alteracao (inclui a selecao daquele momento)", shortcuts),
          testId: "menu-action-undo",
        },
        {
          label: "Refazer",
          onClick: () => executeAppCommand("edit.redo"),
          disabled: sms.project ? !sms.canRedo || sms.busy : !activeProjectDir,
          shortcut: getShortcutLabel("edit.redo", shortcuts),
          title: getShortcutTitle("edit.redo", "Refazer a alteracao desfeita", shortcuts),
          testId: "menu-action-redo",
        },
        {
          label: "Histórico da cena",
          onClick: () => setShowSceneHistory(true),
          disabled: !activeProjectDir,
          testId: "menu-action-scene-history",
        },
        {
          label: "Copiar",
          onClick: handleCopyEntity,
          disabled: !selectedEntityId || selectedEntityId.startsWith("layer::"),
          shortcut: getShortcutLabel("entity.copy", shortcuts),
          title: getShortcutTitle("entity.copy", "Copiar entidade selecionada", shortcuts),
        },
        {
          label: "Colar",
          onClick: () => void handlePasteEntity(),
          disabled: !copiedEntity || !activeProjectDir,
          shortcut: getShortcutLabel("entity.paste", shortcuts),
          title: getShortcutTitle("entity.paste", "Colar entidade copiada", shortcuts),
        },
      ],
    },
    {
      title: "Compilar, testar e entregar",
      actions: [
        {
          label: "Revisar projeto",
          onClick: () => setShowDelivery(true),
          disabled: !activeProjectDir,
          title: "Revisar problemas, conferir a ROM no destino e exportar (Experimental)",
          testId: "menu-action-review",
        },

        {
          label: "Abrir ROM externa…",
          onClick: () => void handleEmulatorLoadRom(),
          disabled: building,
          title: "Escolher uma ROM do operador para executar; esta ação não compila o projeto aberto",
          testId: "menu-action-rom-open",
        },
        {
          label: "Validar",
          onClick: () => void handleValidate(),
          disabled: !activeProjectDir,
          shortcut: getShortcutLabel("build.validate", shortcuts),
          title: getShortcutTitle("build.validate", "Validar projeto ativo", shortcuts),
        },
        {
          label: "Gerar C",
          onClick: () => void handleGenerateC(),
          disabled: !activeProjectDir,
          shortcut: getShortcutLabel("code.generate", shortcuts),
          title: getShortcutTitle("code.generate", "Gerar codigo C para a cena ativa", shortcuts),
        },
      ],
    },
    {
      title: "Disposição",
      actions: [
        { label: "Compor fase", onClick: () => changeSceneDesk("compose"), testId: "workspace-preset-compose" },
        { label: "Animar", onClick: () => changeSceneDesk("animate"), testId: "workspace-preset-animate" },
        ...(activeWorkspace === "scene" && !sceneDocks && !focusedShell ? [{
          label: "Personalizar painéis da Cena", onClick: customizeSceneDocks,
        }] : []),
        { label: "Depurar", onClick: () => {
          setFocusedShell(false);
          handleWorkspaceSelect("debug");
          if (emulatorLoaded) setActiveViewportTab("game");
        }, testId: "workspace-preset-debug" },
        ...(activeWorkspace === "scene" ? [{
          label: (sceneDocks ? sceneDocks.destinations.properties === "left" : propertiesLeft)
            ? "Mover Propriedades para a direita" : "Mover Propriedades para a esquerda",
          onClick: moveProperties,
          testId: "workspace-move-properties",
        }] : []),
        {
          label: "Salvar disposição com nome…",
          onClick: () => setLayoutNameDraft(readWorkspaceLayout(localStorage.getItem(layoutKey))?.name || "Minha disposição"),
          shortcut: getShortcutLabel("layout.save", shortcuts),
          title: getShortcutTitle("layout.save", "Salvar a disposição local", shortcuts),
          testId: "workspace-save-layout",
        },
        {
          label: "Restaurar disposição salva",
          onClick: restoreSavedLayout,
          shortcut: getShortcutLabel("layout.restore", shortcuts),
          title: getShortcutTitle("layout.restore", "Restaurar disposição salva neste host", shortcuts),
          testId: "workspace-restore-layout",
        },
        ...savedProfiles.map((profile) => ({
          label: `Abrir perfil: ${profile.name}`,
          onClick: () => restoreLayoutProfile(profile),
        })),
        { label: "Restaurar disposição padrão", onClick: restoreDefaultLayout, testId: "workspace-reset-layout" },
      ],
    },
    {
      title: "Comandos",
      actions: [
        {
          label: "Comandos e arquivos",
          onClick: openCommandPalette,
          shortcut: getShortcutLabel("commandPalette.open", shortcuts),
          title: getShortcutTitle("commandPalette.open", "Buscar comandos e arquivos do projeto", shortcuts),
        },
        {
          label: "Atalhos",
          onClick: () => setShowShortcutEditor(true),
          shortcut: getShortcutLabel("shortcuts.edit", shortcuts),
          title: getShortcutTitle("shortcuts.edit", "Editar atalhos locais", shortcuts),
          testId: "menu-action-shortcuts",
        },
        {
          label: "Sobre",
          onClick: () => setShowAbout(true),
          testId: "menu-action-about",
        },
      ],
    },
  ];

  async function resetEmulatorSession(switchToScene = false) {
    // Invalidação antes do await do stop: a época morre aqui, não na resposta.
    useEditorStore.getState().beginJoypadSessionHold();
    try {
      useEditorStore.getState().releaseJoypadSessionHold();
      await emulatorStop();
    } catch {
      useEditorStore.getState().releaseJoypadSessionHold();
      // Project and target transitions should still reset local editor state even if the core is already stopped.
    }

    setEmulatorLoaded(false);
    useEditorStore.getState().setCoreEpoch(null);
    setEmulPaused(false);

    if (switchToScene) {
      setActiveViewportTab("scene");
      setActiveWorkspace("scene");
    }
  }

  async function hydrateProjectState(
    projectDir: string,
    projectName: string,
    scope: string,
    preferredScenePath?: string | null
  ) {
    if (smsRef.current.project) {
      if (smsRef.current.busy) return false;
      try { await smsRef.current.save(); } catch (error) { logMessage("error", String(error)); return false; }
    }
    flushPendingEdits();
    const previous = useEditorStore.getState();
    if (previous.activeProjectDir && previous.activeSceneSource && previous.sceneRevision !== previous.sceneSaveState.revision) {
      await saveActiveSceneDraft(previous.activeProjectDir);
    }
    await resetEmulatorSession(true);
    const hw = await getHwStatus(projectDir);
    const normalizedPreferredScene = preferredScenePath?.trim() || null;
    let sceneData = normalizedPreferredScene
      ? await getSceneData(projectDir, normalizedPreferredScene)
      : await getSceneData(projectDir);
    if (!sceneData.ok && normalizedPreferredScene) {
      logMessage(
        "warn",
        `[${scope}] Cena preferida '${normalizedPreferredScene}' indisponivel; fallback para entry_scene canonica.`
      );
      sceneData = await getSceneData(projectDir);
    }
    if (!sceneData.ok) {
      if (smsRef.current.project) { logMessage("warn", `[${scope}] ${sceneData.error}`); return false; }
      setActiveProject(projectDir, projectName);
      setSelectedEntityId(null);
      setHwStatus(hw);
      logMessage("warn", `[${scope}] ${sceneData.error}`);
      setActiveScenePath("");
      setActiveScene(null);
      setProjectSourceKind("");
      setProjectLegacyIndex(null);
      return false;
    }

    const hydrated = await hydrateSceneResult(projectDir, sceneData);
    if (!hydrated) {
      if (smsRef.current.project) { logMessage("error", `[${scope}] Falha ao reconstruir a cena do projeto.`); return false; }
      setActiveProject(projectDir, projectName);
      setSelectedEntityId(null);
      setHwStatus(hw);
      logMessage("error", `[${scope}] Falha ao reconstruir a cena do projeto.`);
      setActiveScenePath("");
      setActiveScene(null);
      setProjectSourceKind("");
      setProjectLegacyIndex(null);
      return false;
    }

    smsRef.current.reset();
    setActiveProject(projectDir, projectName);
    const localContext = useEditorStore.getState().studio;
    const remembered = localContext.savedScenePath === sceneData.scene_path
      ? localContext : parseStudioContext(sceneData.studio_context_json) ?? localContext;
    setSelectedEntityId(null);
    setHwStatus(hw);
    setActiveScenePath(sceneData.scene_path);
    setActiveScene(hydrated.resolvedScene, hydrated.sourceScene, hydrated.graphs);
    setProjectSourceKind(sceneData.source_kind ?? "");
    setProjectLegacyIndex(sceneData.legacy_sgdk_index ?? null);
    if (sceneData.target === "megadrive" || sceneData.target === "snes" || sceneData.target === "sms") {
      setActiveTarget(sceneData.target);
    }
    useEditorStore.setState({
      projectFps: sceneData.project_fps || 60,
      megadriveVideoWidth: sceneData.project_video_width ?? 320,
      megadriveVideoHeight: sceneData.project_video_height ?? 224,
      megadriveVideoInterlace: sceneData.project_video_interlace ?? 0,
    });
    setActiveWorkspace("scene");
    setActiveViewportTab("scene");
    setRightPanelMode("inspector");

    const rememberedEntity = remembered.savedScenePath === sceneData.scene_path
      ? hydrated.resolvedScene.entities.find((entity) => entity.entity_id === remembered.focus.entityId)
      : null;
    const focusedEntity = rememberedEntity ?? getPreferredSceneEntity(hydrated.resolvedScene);
    setSelectedEntityId(focusedEntity?.entity_id ?? null);
    if (rememberedEntity) {
      const focus = { ...remembered.focus, task: "scene" as const };
      const animation = focus.animation ? rememberedEntity.components.sprite?.animations?.[focus.animation] : null;
      const ids = animation?.occurrence_ids ?? animation?.frames.map((_, index) => `o${index + 1}`);
      if (!animation) focus.animation = null;
      if (!focus.occurrenceId || !ids?.includes(focus.occurrenceId)) focus.occurrenceId = null;
      useEditorStore.setState((state) => ({
        studio: { ...state.studio, focus, cameras: remembered.cameras, savedScenePath: sceneData.scene_path,
          restoreSeq: state.studio.restoreSeq + 1 },
        viewportZoom: remembered.cameras.scene?.zoom ?? state.viewportZoom,
      }));
    }

    const openReason =
      normalizedPreferredScene && sceneData.scene_path === normalizedPreferredScene
        ? `cena preferida '${normalizedPreferredScene}'`
        : "entry_scene canonica";
    logMessage(
      "info",
      `[${scope}] Cena aberta: '${sceneData.scene_path}' (${openReason}). Workspace reposicionada para Cena.`
    );
    if (focusedEntity) {
      logMessage(
        "info",
        `[${scope}] Foco inicial em '${getEntityDisplayName(focusedEntity)}' para evitar onboarding/UI vazia apos a abertura.`
      );
    } else {
      logMessage(
        "info",
        `[${scope}] Cena aberta sem entidade visual inicial; selecao permaneceu vazia por nao haver alvo relevante.`
      );
    }

    return true;
  }

  async function ensureDependencies(
    dependencyIds: (ThirdPartyDependencyId | string)[],
    reason: string
  ) {
    try {
      const report = await getThirdPartyStatus();
      const missing = report.items.filter(
        (item) => dependencyIds.includes(item.id) && !item.installed
      );
      if (missing.length === 0) return true;

      openToolsWorkspace("setup", "editing");
      const summary = missing
        .map((item) => `- ${item.label}: ${item.issues[0] ?? item.install_dir}`)
        .join("\n");

      const confirmed = window.confirm(
        `${reason}\n\nDependencias ausentes:\n${summary}\n\nInstalar automaticamente agora?`
      );
      if (!confirmed) {
        logMessage("warn", "[Setup] Operacao cancelada: dependencias externas pendentes.");
        return false;
      }

      for (const item of missing) {
        logMessage("info", `[Setup] Instalando ${item.label}...`);
        const result = await installThirdPartyDependency(item.id, (line) => {
          logMessage(line.level, `[Setup] ${line.message}`);
        });
        if (!result.ok) {
          reportDiagnostic(
            result.diagnostics?.[0] ??
              createFallbackDiagnostic({
                area: "runtime_setup",
                technicalDetail: result.message,
                sourcePath: item.install_dir || null,
                evidencePath: item.install_dir || null,
              })
          );
          return false;
        }
      }

      return true;
    } catch (error) {
      reportDiagnostic(
        createFallbackDiagnostic({
          area: "runtime_setup",
          technicalDetail: describeError(error),
        })
      );
      return false;
    }
  }

  async function setSmsMode(mode: SmsMode) {
    if (sms.busy) return;
    if (sms.project) {
      try { await sms.save(); } catch (error) { logMessage("error", String(error)); return; }
    }
    if (activeProjectDir && !(await persistActiveScene(activeProjectDir, "Master System", undefined, { onlyIfChanged: true }))) return;
    await resetEmulatorSession();
    openSms(mode);
  }

  async function handleOpenProject() {
    try {
      const result = await openProjectDialog();
      if (!result.selected) return;
      if (result.platform === "sega_master_system") { await setSmsMode({ directory: result.path }); return; }
      const hydrated = await hydrateProjectState(
        result.path,
        result.name,
        "Projeto",
        result.preferred_scene_path
      );
      setLastSgdkImportSummary(result.import_summary ?? null);
      if (hydrated) {
        logMessage("success", `Projeto aberto: ${result.name} (${result.path})`);
        if (result.notice) {
          logMessage("info", `[Projeto] ${result.notice}`);
        }
      } else {
        logMessage("warn", `[Projeto] Projeto aberto sem cena valida: ${result.name} (${result.path})`);
      }
    } catch (error) {
      logMessage("error", `[Projeto] Falha ao abrir projeto: ${describeError(error)}`);
    }
  }

  async function openProjectAtPath(projectDir: string, scope: string) {
    const result = await openProjectPath(projectDir);
    if (!result.selected) {
      throw new Error(`Projeto invalido ou incompleto: ${projectDir}`);
    }
    if (result.platform === "sega_master_system") { await setSmsMode({ directory: result.path }); return true; }
    const hydrated = await hydrateProjectState(
      result.path,
      result.name,
      scope,
      result.preferred_scene_path
    );
    setLastSgdkImportSummary(result.import_summary ?? null);
    if (!hydrated) {
      throw new Error(`Falha ao hidratar o projeto: ${result.path}`);
    }
    logMessage("success", `Projeto aberto: ${result.name} (${result.path})`);
    if (result.notice) {
      logMessage("info", `[Projeto] ${result.notice}`);
    }
    return true;
  }

  async function handleWizardOpenFile() {
    setProjectWizardError("");
    try {
      const fixture = pendingProjectOpenFileRef.current;
      pendingProjectOpenFileRef.current = null;
      const chosen = fixture ? fixture.path : await open({ title: "Abrir projeto RetroDev", directory: false, multiple: false, filters: [{ name: "Projeto RetroDev ou SMSForge", extensions: ["rds", "json"] }] });
      if (typeof chosen !== "string") return;
      const sms = /[\\/]\.mddev[\\/]project\.json$/i.exec(chosen);
      if (!sms && !/(?:^|[\\/])project\.rds$/i.test(chosen)) throw new Error("Selecione project.rds ou .mddev/project.json.");
      let directory = sms ? chosen.slice(0, sms.index) : chosen.slice(0, Math.max(chosen.lastIndexOf("/"), chosen.lastIndexOf("\\")));
      if (/^[A-Za-z]:$/.test(directory)) directory += "\\";
      if (!directory) directory = "/";
      setCreatingProject(true);
      await openProjectAtPath(directory, "Projeto");
    } catch (error) {
      const message = describeError(error); setProjectWizardError(message);
      logMessage("error", "[Projeto] Falha ao abrir: " + message);
    } finally { setCreatingProject(false); }
  }

  async function handleSwitchTarget(target: StudioVideoTarget) {
    if (!activeProjectDir || sms.project || target === activeTarget || switchingTarget || building) return;
    setSwitchingTarget(true);
    const sameSession = () => useEditorStore.getState().projectSessionId === projectSessionId;
    try {
      const result = await setProjectTarget(activeProjectDir, target);
      if (!sameSession()) return;
      if (!result.ok) {
        logMessage("error", `[Target] ${result.message}`);
        return;
      }
      const state = useEditorStore.getState();
      await resetEmulatorSession(state.activeWorkspace === "game");
      if (!sameSession()) return;
      if (state.activeViewportTab === "game") setActiveViewportTab("scene");
      setActiveTarget(target);
      const switched = useEditorStore.getState().projectSessionId;
      const hardware = await getHwStatus(activeProjectDir);
      if (useEditorStore.getState().projectSessionId !== switched) return;
      setHwStatus(hardware);
      logMessage("info", `[Console] Compilação alterada para ${getTargetLabel(target)}.`);
    } catch (error) {
      logMessage("error", `[Console] Falha ao atualizar o console ou seu orçamento: ${describeError(error)}`);
    } finally {
      setSwitchingTarget(false);
    }
  }

  async function chooseNewProjectBaseDir() {
    try {
      const selected = await open({
        title: "Escolher pasta base do projeto",
        directory: true,
        multiple: false,
      });
      if (typeof selected === "string") {
        setNewProjBaseDir(selected);
      }
    } catch (error) {
      logMessage("error", `[Projeto] Falha ao escolher pasta base: ${describeError(error)}`);
    }
  }

  function handleProjectNameChange(projectName: string) {
    setProjectNameSuggestionMode("manual");
    setLastExistingProjectPreview(null);
    setNewProjName(projectName);
  }

  function applySuggestedProjectName() {
    if (!pendingSuggestedProjectName) {
      return;
    }

    setProjectNameSuggestionMode("auto");
    setNewProjName(pendingSuggestedProjectName);
  }

  async function openDetectedExistingProject() {
    const existingProjectPath = detectedExistingProjectPreview?.existing_project_path?.trim();
    if (!existingProjectPath) {
      return;
    }

    try {
      await openProjectAtPath(existingProjectPath, "Projeto");
      setShowProjectWizard(false);
      setLastExistingProjectPreview(null);
    } catch (error) {
      logMessage(
        "error",
        `[Projeto] Falha ao abrir projeto existente: ${describeError(error)}`
      );
    }
  }

  function templateAvailability(template: ProjectTemplateSummary) {
    const donorOverride = templateDonorPaths[template.id]?.trim();
    const donorPath = donorOverride || template.default_donor_path || "";
    if (template.source_kind === "external_sgdk" && donorOverride) {
      return {
        available: true,
        readyToCreate: true,
        reason: "Usando uma pasta doadora selecionada manualmente.",
        statusLabel: "Configurado",
        tone: "success" as const,
      };
    }

    if (template.source_kind === "external_sgdk" && !donorPath) {
      return {
        available: true,
        readyToCreate: false,
        reason:
          template.availability_reason ??
          "Requer uma pasta doadora SGDK escolhida manualmente neste host.",
        statusLabel: "Requer pasta",
        tone: "warn" as const,
      };
    }

    return {
      available: template.available,
      readyToCreate: template.available,
      reason: template.availability_reason ?? "",
      statusLabel: template.available ? "Disponivel" : "Indisponivel",
      tone: template.available ? ("success" as const) : ("danger" as const),
    };
  }

  async function chooseTemplateDonorPath(templateId: string) {
    try {
      const selected = await open({
        title: "Escolher pasta doadora do template",
        directory: true,
        multiple: false,
      });
      if (typeof selected === "string") {
        setTemplateDonorPaths((current) => ({
          ...current,
          [templateId]: selected,
        }));
        setSelectedTemplateId(templateId);
        if (
          projectTemplates.find((template) => template.id === templateId)?.source_kind ===
          "external_sgdk"
        ) {
          setNewProjTarget("megadrive");
        }
      }
    } catch (error) {
      logMessage("error", `[Projeto] Falha ao escolher pasta doadora: ${describeError(error)}`);
    }
  }

  async function chooseExternalProjectPath(profile: ExternalImportProfileSummary) {
    const automationPath = pendingExternalImportPathRef.current;
    if (automationPath) {
      pendingExternalImportPathRef.current = null;
      return automationPath;
    }
    const selected = await open({
      title: `Escolher projeto ${profile.name} para importar`,
      directory: true,
      multiple: false,
    });
    return typeof selected === "string" ? selected : null;
  }

  async function confirmNewProject() {
    setProjectWizardError("");
    if (!newProjName.trim()) {
      logMessage("warn", "[Projeto] Informe um nome para o projeto.");
      return;
    }
    if (!selectedTemplate) {
      logMessage("warn", "[Projeto] Escolha um template antes de criar o projeto.");
      return;
    }

    const availability = templateAvailability(selectedTemplate);
    if (!availability.available) {
      logMessage(
        "warn",
        `[Projeto] O template '${selectedTemplate.name}' ainda nao esta disponivel: ${availability.reason}`
      );
      return;
    }
    if (!availability.readyToCreate) {
      logMessage("warn", `[Projeto] ${availability.reason}`);
      return;
    }

    setCreatingProject(true);
    let donorPathForDiagnostic: string | undefined;
    try {
      const donorPath =
        selectedTemplate.source_kind === "external_sgdk"
          ? templateDonorPaths[selectedTemplate.id]?.trim() ||
            selectedTemplate.default_donor_path ||
            undefined
          : undefined;
      donorPathForDiagnostic = donorPath;
      const result = await createProjectFromTemplate(
        newProjName.trim(),
        newProjTarget,
        newProjBaseDir.trim(),
        selectedTemplate.id,
        donorPath
      );
      setLastSgdkImportSummary(
        selectedTemplate.source_kind === "external_sgdk"
          ? result.import_summary ?? null
          : null
      );
      const hydrated = await hydrateProjectState(
        result.path,
        result.name,
        "Projeto",
        result.preferred_scene_path
      );
      if (hydrated) {
        logMessage(
          "success",
          `Novo projeto criado a partir de '${selectedTemplate.name}': ${result.name} em ${result.path}`
        );
        if (result.notice) {
          logMessage("info", `[Projeto] ${result.notice}`);
        }
      } else {
        logMessage("warn", `[Projeto] Projeto criado, mas a cena inicial nao foi hidratada: ${result.name}`);
      }
    } catch (error) {
      setProjectWizardError("Não foi possível criar o projeto. " + describeError(error));
      if (selectedTemplate.source_kind === "external_sgdk") {
        reportDiagnostic(
          createFallbackDiagnostic({
            area: "import_sgdk",
            sourcePath: donorPathForDiagnostic ?? null,
            technicalDetail: describeError(error),
          })
        );
      } else {
        logMessage("error", `[Projeto] Falha ao criar projeto: ${describeError(error)}`);
      }
    } finally {
      setCreatingProject(false);
    }
  }

  // Le sempre do disco (assets/mugen/*_import_report.json); `reopened` = pedido pelo menu
  // depois da importacao, sem depender de nada guardado pela sessao que importou.
  async function showMugenCompatibility(projectDir: string, reopened = false) {
    try {
      const reports = await loadMugenImportReports(projectDir);
      setMugenReports(reports);
      setMugenReportsProjectDir(projectDir);
      if (reports.length === 0) {
        logMessage(
          "warn",
          reopened
            ? "[MUGEN] Este projeto nao tem relatorio de compatibilidade MUGEN (nao foi importado de MUGEN/Ikemen)."
            : "[MUGEN] Importacao sem relatorio de compatibilidade: confira o console e o projeto."
        );
        return;
      }
      if (!reopened) {
        for (const loaded of reports) {
          logMessage("success", `[MUGEN] ${loaded.id} (Experimental): ${summarizeLosses(loaded.report)}.`);
        }
      }
      setMugenPanelOpen(true);
    } catch (error) {
      logMessage("warn", `[MUGEN] Relatorio de compatibilidade ilegivel: ${describeError(error)}`);
    }
  }

  async function handleImportExternalProject(review?: MugenReviewOptions, reviewedPath?: string) {
    setProjectWizardError("");
    if (!newProjName.trim()) {
      logMessage("warn", "[Projeto] Informe um nome para o projeto importado.");
      return;
    }
    if (!selectedExternalImportProfile) {
      logMessage("warn", "[Projeto] Escolha um importador externo antes de continuar.");
      return;
    }
    if (!selectedExternalImportProfile.importable) {
      logMessage(
        "warn",
        `[Projeto] O perfil '${selectedExternalImportProfile.name}' ainda nao esta importavel: ${selectedExternalImportProfile.support_status}.`
      );
      return;
    }
    if (selectedExternalImportProfile.mega_drive_only && newProjTarget !== "megadrive") {
      logMessage(
        "info",
        `[Projeto] O perfil '${selectedExternalImportProfile.name}' sera importado como projeto Mega Drive nesta wave.`
      );
    }

    let projectPath: string | null = null;
    try {
      projectPath = reviewedPath ?? await chooseExternalProjectPath(selectedExternalImportProfile);
      if (!projectPath) {
        return;
      }

      if (!reviewedPath && (selectedExternalImportProfile.id === "mugen" || selectedExternalImportProfile.id === "ikemen_go")) {
        setMugenReviewPath(projectPath);
        return;
      }

      setCreatingProject(true);
      const importArgs = [
        newProjName.trim(),
        newProjBaseDir.trim(),
        selectedExternalImportProfile.id,
        projectPath,
      ] as const;
      const result = review
        ? await importExternalProject(...importArgs, review)
        : await importExternalProject(...importArgs);
      setMugenReviewPath(null);
      setLastSgdkImportSummary(
        selectedExternalImportProfile.id === "sgdk" ? result.import_summary ?? null : null
      );
      const hydrated = await hydrateProjectState(
        result.path,
        result.name,
        "Projeto",
        result.preferred_scene_path
      );
      if (hydrated) {
        logMessage(
          "success",
          `Projeto externo (${selectedExternalImportProfile.name}) importado: ${result.name} em ${result.path}`
        );
        if (result.notice) {
          logMessage("info", `[Projeto] ${result.notice}`);
        }
        if (selectedExternalImportProfile.id === "mugen" || selectedExternalImportProfile.id === "ikemen_go") {
          await showMugenCompatibility(result.path);
        }
      } else {
        logMessage(
          "warn",
          `[Projeto] Importacao concluida, mas a cena inicial nao foi hidratada: ${result.name}`
        );
      }
    } catch (error) {
      setProjectWizardError("Não foi possível importar o projeto. " + describeError(error));
      reportDiagnostic(
        createFallbackDiagnostic({
          area: importAreaForProfile(selectedExternalImportProfile.id),
          sourcePath: projectPath,
          technicalDetail: describeError(error),
        })
      );
    } finally {
      setCreatingProject(false);
    }
  }

  function handleImportAsset() {
    if (!activeProjectDir) {
      logMessage("warn", "[Assets] Abra ou crie um projeto antes de importar assets.");
      return;
    }

    setArtStudioAssetPath(null);
    handleWorkspaceSelect("artstudio");
    logMessage(
      "info",
      "[Assets] Importar Asset aberto no ArtStudio: use Importar imagem para sprites/sheets, Importar command.dat para comandos, e mantenha audio canonico em assets/audio para aparecer no Asset Browser."
    );
  }

  async function handleOpenProjectSettings() {
    if (!activeProjectDir) {
      logMessage("warn", "[Projeto] Abra um projeto antes de editar configuracoes.");
      return;
    }

    setShowProjectSettings(true);
    setProjectSettingsLoading(true);
    setProjectSettingsMessage("");
    setProjectSettingsError("");
    setProjectSettings(null);
    setProjectSettingsDraft(null);
    try {
      const settings = await getProjectSettings(activeProjectDir);
      setProjectSettings(settings);
      setProjectSettingsDraft(projectSettingsToPayload(settings));
    } catch (error) {
      const message = describeError(error);
      setProjectSettingsError(message);
      logMessage("error", `[Projeto] Falha ao carregar configuracoes: ${message}`);
    } finally {
      setProjectSettingsLoading(false);
    }
  }

  async function handleSaveProjectSettings() {
    if (!activeProjectDir || !projectSettingsDraft) {
      return;
    }

    if (!projectSettingsDraft.internal_rom_name.trim()) {
      setProjectSettingsError("Nome interno da ROM e obrigatorio");
      return;
    }

    const payload: ProjectSettingsPayload = {
      ...projectSettingsDraft,
      internal_rom_name: projectSettingsDraft.internal_rom_name.trim(),
      save_slots: Math.max(1, Math.min(9, Math.trunc(projectSettingsDraft.save_slots || 1))),
      sram: {
        enabled: projectSettingsDraft.sram.enabled,
        size_bytes: projectSettingsDraft.sram.size_bytes,
      },
    };
    const localWarnings = projectSettingsWarnings(payload);
    const previous = useEditorStore.getState();

    setProjectSettingsSaving(true);
    setProjectSettingsMessage("");
    setProjectSettingsError("");
    try {
      const result = await updateProjectSettings(activeProjectDir, payload);
      if (useEditorStore.getState().activeProjectDir !== activeProjectDir) return;
      if (!result.ok) {
        setProjectSettingsError(result.message);
        logMessage("error", `[Projeto] ${result.message}`);
        return;
      }

      if (result.settings) {
        const settings = mergeProjectSettingsWarnings(result.settings, localWarnings);
        setProjectSettings(settings);
        setProjectSettingsDraft(projectSettingsToPayload(settings));
        if (settings.target === "megadrive" || settings.target === "snes" || settings.target === "sms") {
          const width = settings.video_width ?? 320;
          const height = settings.video_height ?? 224;
          const interlace = settings.video_interlace ?? 0;
          const fps = settings.fps ?? (settings.video_standard === "pal" ? 50 : 60);
          const mdVideoChanged = settings.target === "megadrive" && (
            width !== previous.megadriveVideoWidth ||
            height !== previous.megadriveVideoHeight ||
            interlace !== previous.megadriveVideoInterlace
          );
          if (settings.target !== previous.activeTarget || mdVideoChanged || fps !== previous.projectFps) {
            await resetEmulatorSession(true);
            useEditorStore.setState(state => ({
              projectSessionId: state.projectSessionId + 1,
              lastBuildArtifact: null,
              lastBuildSourceMap: null,
              lastBuildTest: null,
              lastBuildSceneRevision: null,
              lastRuntimeLink: null,
              hwStatus: null,
            }));
          }
          setActiveTarget(settings.target);
          useEditorStore.setState({
            megadriveVideoWidth: width,
            megadriveVideoHeight: height,
            megadriveVideoInterlace: interlace,
            projectFps: fps,
          });
        }
      } else {
        setProjectSettingsDraft(payload);
      }
      setProjectSettingsMessage(result.message);
      logMessage("success", `[Projeto] ${result.message}`);
      requestHwValidationRefresh();
    } catch (error) {
      const message = describeError(error);
      setProjectSettingsError(message);
      logMessage("error", `[Projeto] Falha ao salvar configuracoes: ${message}`);
    } finally {
      setProjectSettingsSaving(false);
    }
  }

  /** Carrega uma ROM no emulador pelo mesmo caminho do controle visível
   * "Carregar ROM" (diálogo nativo incluído). */
  async function handleEmulatorLoadRom() {
    try {
      const selected = await open({
        title: "Carregar ROM",
        filters: [{ name: "ROM", extensions: ["md", "bin", "gen", "sms", "smc", "sfc", "rom"] }],
      });
      if (!selected) return;

      const romPath = typeof selected === "string" ? selected : selected[0];
      await loadRomIntoEmulator(romPath);
    } catch (error) {
      reportDiagnostic(
        createFallbackDiagnostic({
          area: "libretro_emulation",
          technicalDetail: formatEmulatorFailureMessage(describeError(error)),
        })
      );
    }
  }

  /** Mesma sequência do controle visível "Carregar ROM" após a escolha do
   * arquivo; usada também pela automação E2E, que não consegue dirigir o
   * diálogo nativo de arquivos do sistema operacional. */
  async function loadRomIntoEmulator(
    romPath: string,
    options?: { startPaused?: boolean; sourceLabel?: string }
  ): Promise<boolean> {
    // Invalidação ANTES de qualquer await: durante a carga em voo a época
    // antiga já não existe — inputs da sessão velha são bloqueados (e
    // contados), nunca aceitos na janela de transição.
    useEditorStore.getState().beginJoypadSessionHold();
    try {
      return await loadRomIntoEmulatorInner(romPath, options);
    } finally {
      useEditorStore.getState().releaseJoypadSessionHold();
    }
  }

  async function loadRomIntoEmulatorInner(
    romPath: string,
    options?: { startPaused?: boolean; sourceLabel?: string }
  ): Promise<boolean> {
    const romDependency = await detectRomDependency(romPath);
    if (romDependency.dependency_id) {
      const ready = await ensureDependencies(
        [romDependency.dependency_id],
        "Carregar esta ROM requer o core Libretro correspondente."
      );
      if (!ready) return false;
    }

    const result = await emulatorLoadRom(romPath);
    if (!result.ok) {
      setEmulatorLoaded(false);
      const failureMessage = formatEmulatorFailureMessage(result.message);
      logMessage("error", failureMessage);
      if (result.message.includes("Nenhum core Libretro")) {
        openRuntimeSetupForIssue();
      }
      reportDiagnostic(
        result.diagnostics?.[0] ??
          createFallbackDiagnostic({
            area: "libretro_emulation",
            sourcePath: romPath,
            technicalDetail: failureMessage,
          })
      );
      return false;
    }

    // Publish the paused state before exposing the loaded core to the render
    // loop. This keeps startPaused deterministic: no free frame may execute
    // between the backend load and the controlled E2E warmup.
    if (options?.startPaused) {
      setEmulPaused(true);
    }
    setEmulatorLoaded(true);
    // Ancora a época do core para os envios de input (o backend recusa época
    // obsoleta — ver CORE_EPOCH em lib.rs).
    const coreEpoch = await emulatorGetCoreEpoch().catch(() => null);
    useEditorStore.getState().setCoreEpoch(coreEpoch);
    const identity = await emulatorObserve().catch(() => null);
    if (identity?.ok) {
      setEmulatorRomIdentity({
        path: identity.rom_path,
        size: identity.rom_size,
        sha256: identity.rom_sha256,
        coreLabel: identity.core_label,
        corePath: identity.core_path,
        sourceLabel: options?.sourceLabel ?? "ROM carregada",
      });
    }
    trackProductMetric({ kind: "rom_loaded" });
    logMessage("success", `ROM carregada: ${romPath}${options?.sourceLabel ? ` (${options.sourceLabel})` : ""}`);
    setActiveViewportTab("game");
    if (!options?.startPaused) {
      setEmulPaused(false);
    }
    return true;
  }

  useEffect(() => {
    const request = emulatorLaunchRequest;
    if (!request) return;
    clearEmulatorLaunchRequest();
    void loadRomIntoEmulator(request.romPath, { sourceLabel: request.sourceLabel });
    // The request is consumed exactly once. Loading still goes through the
    // same canonical function used by the visible ROM loader and Build & Run.
  }, [emulatorLaunchRequest, clearEmulatorLaunchRequest]);

  async function handleCaptureRomScene() {
    if (!activeProjectDir || !emulatorLoaded) return;
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    try {
      const capture = await captureRomScene(activeProjectDir, `quadro ${stamp}`);
      logMessage(
        "success",
        `[Captura ROM] Cena ${capture.scene_path}: planos A/B + ${capture.sprite_count} sprite(s), VRAM em uso ${Math.round(
          capture.vram_used_bytes / 1024
        )} KB.`
      );
      if (!(await persistActiveScene(activeProjectDir, "Captura ROM"))) return;
      const result = await switchScene(activeProjectDir, capture.scene_path);
      if (!result.ok) throw new Error(result.error);
      const hydrated = await hydrateSceneResult(activeProjectDir, result);
      if (!hydrated) throw new Error("Falha ao reidratar a cena capturada.");
      setSelectedEntityId(null);
      setActiveScenePath(result.scene_path);
      setActiveScene(hydrated.resolvedScene, hydrated.sourceScene, hydrated.graphs);
    } catch (error) {
      logMessage("error", `[Captura ROM] ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function handleEmulatorPause() {
    if (!emulatorLoaded) {
      return;
    }
    setEmulPaused(!emulPaused);
    logMessage("info", emulPaused ? "Emulador retomado." : "Emulador pausado.");
  }

  async function handleEmulatorStop() {
    try {
      await resetEmulatorSession(true);
      logMessage("info", "Emulador parado.");
    } catch (error) {
      logMessage("error", `[Emulador] Falha ao parar: ${describeError(error)}`);
    }
  }

  async function handleValidate() {
    if (!activeProjectDir) {
      logMessage("warn", "Nenhum projeto aberto.");
      return;
    }
    logMessage("info", "Validando projeto...");
    try {
      if (!(await persistActiveScene(activeProjectDir, "Validate"))) {
        return;
      }
      const result = await validateProject(activeProjectDir);
      result.errors.forEach((error) => logMessage("error", `[Validate] ${error}`));
      result.warnings.forEach((warning) => logMessage("warn", `[Validate] ${warning}`));
      if (result.ok) {
        logMessage("success", "Validacao OK - nenhum erro de hardware.");
      } else if (result.errors.length === 0) {
        logMessage("error", "[Validate] Validacao falhou sem detalhar erros.");
      }
    } catch (error) {
      logMessage("error", `[Validate] Falha inesperada: ${describeError(error)}`);
    }
  }

  async function handleGenerateC() {
    if (!activeProjectDir) {
      logMessage("warn", "Nenhum projeto aberto.");
      return;
    }
    logMessage("info", "Gerando codigo C...");
    try {
      if (!(await persistActiveScene(activeProjectDir, "CodeGen"))) {
        return;
      }
      const result = await generateCCode(activeProjectDir);
      result.errors.forEach((error) => logMessage("error", `[CodeGen] ${error}`));
      result.warnings.forEach((warning) => logMessage("warn", `[CodeGen] ${warning}`));
      if (!result.ok) {
        if (result.errors.length === 0) {
          logMessage("error", "[CodeGen] Falha sem diagnostico detalhado.");
        }
        return;
      }
      logMessage("success", "Codigo C gerado com sucesso.");
      logMessage(
        "info",
        `--- main.c ---\n${result.main_c.slice(0, 800)}${result.main_c.length > 800 ? "\n[truncado]" : ""}`
      );
    } catch (error) {
      logMessage("error", `[CodeGen] Falha inesperada: ${describeError(error)}`);
    }
  }

  async function handleSaveScene() {
    if (sms.project) { await sms.action(sms.save); return; }
    if (!activeProjectDir) {
      logMessage("warn", "Nenhum projeto aberto.");
      return;
    }

    try {
      const saved = await persistActiveScene(
        activeProjectDir,
        "Save",
        "Cena salva no projeto ativo."
      );
      if (saved) {
        requestHwValidationRefresh();
      }
    } catch (error) {
      logMessage("error", `[Save] Falha ao salvar: ${describeError(error)}`);
    }
  }

  function handleCopyEntity() {
    const { activeScene, selectedEntityId: currentSelected } = useEditorStore.getState();
    if (!currentSelected || currentSelected.startsWith("layer::") || !activeScene) return;
    const entity = activeScene.entities.find((item) => item.entity_id === currentSelected);
    if (!entity) return;
    setCopiedEntity(entity);
    logMessage("info", `[Editar] Entidade copiada: ${getEntityDisplayName(entity)}`);
  }

  async function handlePasteEntity() {
    if (!copiedEntity || !activeProjectDir) return;
    try {
      const { addEntity } = useEditorStore.getState();
      const pasted: Entity = {
        ...copiedEntity,
        entity_id: `${copiedEntity.entity_id}_copy_${Date.now()}`,
        transform: {
          x: copiedEntity.transform.x + 16,
          y: copiedEntity.transform.y + 16,
        },
      };
      addEntity(pasted);
      if (await persistActiveScene(activeProjectDir, "Editar")) {
        logMessage("success", `[Editar] Entidade colada: ${getEntityDisplayName(pasted)}`);
      }
    } catch (error) {
      logMessage("error", `[Editar] Falha ao colar entidade: ${describeError(error)}`);
      await reloadSceneFromDisk(activeProjectDir, "Editar");
    }
  }

  async function handlePlay() {
    if (!emulatorLoaded) {
      await handleBuildAndRun();
      return;
    }

    setActiveViewportTab("game");
    setActiveWorkspace("game");
    if (emulPaused) {
      handleEmulatorPause();
    }
  }

  async function handleBuildAndRun(options: { testScene?: string } = {}) {
    if (sms.project) { if (sms.canBuild) await sms.buildAndRun(); return; }
    if (!activeProjectDir) {
      logMessage("warn", "Nenhum projeto aberto. Use Abrir Projeto.");
      return;
    }
    if (building || buildInFlightRef.current) {
      return;
    }
    buildInFlightRef.current = true;
    const buildContext = useEditorStore.getState();
    const isBuildContextCurrent = () => {
      const current = useEditorStore.getState();
      return current.projectSessionId === buildContext.projectSessionId
        && current.activeProjectDir === activeProjectDir && current.activeTarget === activeTarget
        && current.activeScenePath === buildContext.activeScenePath;
    };
    const staleBuildMessage = () => logMessage("warn", "O projeto ou a cena mudou durante o build. Teste novamente para executar a revisão atual.");
    const recordBuildFailure = (messages: string[], diagnostics: ActionableDiagnostic[] = []) => {
      if (!isBuildContextCurrent()) return;
      const current = useEditorStore.getState();
      if (current.sceneRevision !== buildContext.sceneRevision) return;
      current.setLastBuildFailure({
        projectDir: activeProjectDir,
        projectSessionId: current.projectSessionId,
        scenePath: current.activeScenePath,
        sceneRevision: buildContext.sceneRevision,
        target: activeTarget,
        recordedAt: Date.now(),
        messages,
        diagnostics,
      });
    };

    try {
      const state = useEditorStore.getState();
      if (
        state.hwValidationState === "fresh" &&
        state.hwStatus &&
        state.hwStatus.errors.length > 0
      ) {
        recordBuildFailure(state.hwStatus.errors);
        state.hwStatus.errors.forEach((error) =>
          reportDiagnostic(
            createFallbackDiagnostic({
              area: "hardware",
              technicalDetail: error,
              suggestedAction:
                "Reduza os recursos marcados como fatais no painel de hardware e rode a validacao novamente.",
            })
          )
        );
        trackProductMetric({ kind: "budget_block" });
        return;
      }

      const requiredDependencies =
        activeTarget === "sms"
          ? (["sdcc", "devkitsms", "libretro_megadrive"] as const)
          : activeTarget === "megadrive"
            ? (["jdk", "sgdk", "libretro_megadrive"] as const)
            : (["pvsneslib", "sgdk", "libretro_snes"] as const);

      const dependenciesReady = await ensureDependencies(
        [...requiredDependencies],
        `Build & Run para ${getTargetLabel(activeTarget)} requer componentes de terceiros.`
      );
      if (!dependenciesReady || !isBuildContextCurrent()) return;

      setBuilding(true);
      useEditorStore.getState().setLastBuildFailure(null);
      setRomMasteringStatus("pending");
      setLastBuildSourceMap(null);
      useEditorStore.getState().setLastRuntimeLink(null);
      logMessage("info", "Iniciando build...");

      if (!(await persistActiveScene(activeProjectDir, "Build"))) {
        return;
      }
      if (!isBuildContextCurrent()) return;
      const buildRevision = useEditorStore.getState().sceneSaveState.revision;
      const nativeCodeRevision = useEditorStore.getState().nativeCodeRevision;
      if (buildRevision === null || buildRevision !== useEditorStore.getState().sceneRevision) {
        staleBuildMessage();
        return;
      }

      const savedScene = useEditorStore.getState().activeScene;
      for (const actor of savedScene?.entities ?? []) {
        const logic = actor.components.logic;
        if (!logic?.graph || logic.graph_ref) continue;
        const graph = deserializeNodeGraph(logic.graph);
        const unfinished = summarizeRules(graph).find(rule =>
          !rule.actions.length && !inspectRule(graph, rule).reason);
        if (unfinished) {
          logMessage("warn", `[Lógica] ${getEntityDisplayName(actor)} · regra ${unfinished.id} sem ação. Complete em Blocos ou Nós.`);
        }
      }

      const hwStatus = await getHwStatus(activeProjectDir);
      if (!isBuildContextCurrent()) return;
      if (buildRevision !== useEditorStore.getState().sceneRevision) {
        staleBuildMessage();
        return;
      }
      setHwStatus(hwStatus);
      if (hwStatus.errors.length > 0) {
        recordBuildFailure(hwStatus.errors);
        hwStatus.errors.forEach((error) =>
          reportDiagnostic(
            createFallbackDiagnostic({
              area: "hardware",
              technicalDetail: error,
              evidencePath: activeProjectDir,
              suggestedAction:
                "Reduza os recursos marcados como fatais no painel de hardware e rode a validacao novamente.",
            })
          )
        );
        trackProductMetric({ kind: "budget_block" });
        return;
      }
      hwStatus.warnings.forEach((warning) => logMessage("warn", `[HW] ${warning}`));

      const result = await buildProject(activeProjectDir, (line) => {
        if (isBuildContextCurrent()) logMessage(line.level, line.message);
      }, options);
      if (!isBuildContextCurrent()) return;
      setLastBuildSourceMap(result.build_source_map ?? null);
      useEditorStore.getState().setLastRuntimeLink(result.ok ? parseRuntimeLink(result.runtime_link) : null);
      useEditorStore.getState().setLastBuildSceneRevision(result.ok ? buildRevision : null);
      if (!result.ok) {
        trackProductMetric({ kind: "build_failed" });
        const errorLines = result.log
          .filter((line) => line.level === "error")
          .map((line) => line.message.trim())
          .filter((msg) => msg.length > 0);
        recordBuildFailure(
          errorLines.length > 0 ? errorLines : ["Build falhou sem detalhe no log. Abra o Console e repita o build."],
          normalizeBuildDiagnostics(result, activeTarget, activeProjectDir)
        );
        if (errorLines.some(looksLikeRuntimeDependencyFailure)) {
          openRuntimeSetupForIssue();
        }
        normalizeBuildDiagnostics(result, activeTarget, activeProjectDir).forEach(reportDiagnostic);
        if (!result.diagnostics?.length && errorLines.length > 0) {
          logMessage("error", formatBuildFailureSummary(errorLines));
        }
        return;
      }

      logMessage("success", `Build concluido. ROM: ${result.rom_path}`);
      trackProductMetric({ kind: "build_ok" });
      if (buildRevision !== useEditorStore.getState().sceneRevision) {
        staleBuildMessage();
        return;
      }
      try {
        const mastering = await inspectRomMastering(result.rom_path);
        if (!isBuildContextCurrent()) return;
        useEditorStore.getState().setLastBuildArtifact({
          path: result.rom_path,
          sha256: mastering.sha256,
          projectDir: activeProjectDir,
          projectSessionId: useEditorStore.getState().projectSessionId,
          target: activeTarget,
          nativeCodeRevision: hwStatus.analysis_mode === "native_c" ? nativeCodeRevision : null,
        });
        const nextStatus =
          mastering.blockers.length > 0
            ? "blocked"
            : mastering.warnings.length > 0
              ? "partial"
              : mastering.checksum.status;
        setRomMasteringStatus(nextStatus);
        // No playtest o bloqueio de mastering e aviso: ele so impede exportar/publicar.
        mastering.blockers.forEach((blocker) =>
          reportDiagnostic({
            ...blocker,
            severity: blocker.severity === "error" ? "warn" : blocker.severity,
            user_message: `${blocker.user_message} (bloqueia exportar, nao o teste)`,
          })
        );
        mastering.warnings.forEach((warning) => logMessage("warn", `[ROM Mastering] ${warning}`));
        logMessage(
          mastering.blockers.length > 0 ? "warn" : "info",
          `[ROM Mastering] ${mastering.platform ?? "unknown"} checksum=${mastering.checksum.status} sram=${mastering.sram.status} region=${mastering.region.status}`
        );
      } catch (error) {
        if (!isBuildContextCurrent()) return;
        setRomMasteringStatus("inspect_failed");
        logMessage("error", `[ROM Mastering] ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!isBuildContextCurrent() || buildRevision !== useEditorStore.getState().sceneRevision
        || (hwStatus.analysis_mode === "native_c" && nativeCodeRevision !== useEditorStore.getState().nativeCodeRevision)) {
        staleBuildMessage();
        return;
      }
      // Same epoch contract as loadRomIntoEmulator: the backend bumps the core epoch on
      // every load and refuses input carrying an older one, so the store must hold the
      // new epoch or every keyboard input after a rebuild is silently rejected.
      useEditorStore.getState().beginJoypadSessionHold();
      let loadResult: Awaited<ReturnType<typeof emulatorLoadRom>>;
      try {
        loadResult = await emulatorLoadRom(result.rom_path);
        if (!isBuildContextCurrent()) return;
        if (loadResult.ok) {
          const epoch = await emulatorGetCoreEpoch().catch(() => null);
          if (!isBuildContextCurrent()) return;
          useEditorStore.getState().setCoreEpoch(epoch);
        }
      } finally {
        useEditorStore.getState().releaseJoypadSessionHold();
      }
      if (!loadResult.ok) {
        setEmulatorLoaded(false);
        const failureMessage = formatEmulatorFailureMessage(loadResult.message);
        logMessage("error", failureMessage);
        if (loadResult.message.includes("Nenhum core Libretro")) {
          openRuntimeSetupForIssue();
        }
        reportDiagnostic(
          loadResult.diagnostics?.[0] ??
            createFallbackDiagnostic({
              area: "libretro_emulation",
              sourcePath: result.rom_path,
              technicalDetail: failureMessage,
            })
        );
        return;
      }

      setEmulatorLoaded(true);
      // Same identity contract as loadRomIntoEmulator: the Game View shows which ROM runs.
      const builtIdentity = await emulatorObserve().catch(() => null);
      if (!isBuildContextCurrent()) return;
      if (builtIdentity?.ok) {
        setEmulatorRomIdentity({
          path: builtIdentity.rom_path,
          size: builtIdentity.rom_size,
          sha256: builtIdentity.rom_sha256,
          coreLabel: builtIdentity.core_label,
          corePath: builtIdentity.core_path,
          sourceLabel: "Build & Run",
        });
      }
      trackProductMetric({ kind: "rom_loaded" });
      logMessage("success", "ROM carregada no emulador.");
      setEmulPaused(false);
      const current = useEditorStore.getState();
      const focus = current.studio.focus;
      const focusedActor = current.activeScene?.entities.find((entity) => entity.entity_id === focus.entityId);
      if (current.activeWorkspace !== "game" && focus.entityId === current.selectedEntityId
        && focus.animation && focus.occurrenceId
        && nativeAnimationNames(focusedActor?.components.sprite, current.activeTarget, current.projectSourceKind).includes(focus.animation)) {
        current.openStudioEditor({ focus: { ...focus, task: "test" } });
      } else {
        setActiveViewportTab("game");
        setActiveWorkspace("game");
      }
    } catch (error) {
      if (!isBuildContextCurrent()) return;
      recordBuildFailure([describeError(error)]);
      reportDiagnostic(
        createFallbackDiagnostic({
          area: buildAreaForTarget(activeTarget),
          technicalDetail: describeError(error),
          evidencePath: activeProjectDir ? `${activeProjectDir}/build/${activeTarget === "sms" ? "sms" : activeTarget === "snes" ? "snes" : "megadrive"}` : null,
        })
      );
    } finally {
      buildInFlightRef.current = false;
      setBuilding(false);
    }
  }

  function handleRevalidateLiveSnapshot() {
    if (!activeProjectDir) {
      return;
    }
    requestHwValidationRefresh();
    logMessage("info", "[Live] Revalidacao manual solicitada.");
  }

  async function handleCloseProject() {
    if (sms.project) { if (sms.busy) return; try { await sms.save(); } catch (error) { logMessage("error", String(error)); return; } sms.reset(); setShowProjectWizard(true); return; }
    const saved = await persistActiveScene(activeProjectDir, "Fechar", "Projeto salvo antes de fechar.", { onlyIfChanged: true });
    if (!saved) {
      const discard = window.confirm(
        "Falha ao salvar o projeto. Deseja descartar as alteracoes e fechar mesmo assim?"
      );
      if (!discard) {
        logMessage("info", "Fechamento cancelado apos falha de persistencia.");
        return;
      }
      logMessage("warn", "Projeto fechado com alteracoes nao salvas.");
    }
    await resetEmulatorSession(true);
    setActiveProject("", "");
    setActiveScenePath("");
    setActiveScene(null);
    setHwStatus(null);
    resetHwValidation();
    setSelectedEntityId(null);
    setLastSgdkImportSummary(null);
    setMugenPanelOpen(false);
    setMugenReports([]);
    setMugenReportsProjectDir(null);
    setShowProjectSettings(false);
    setProjectSettings(null);
    setProjectSettingsDraft(null);
    setProjectSettingsMessage("");
    setProjectSettingsError("");
    logMessage("info", "Projeto fechado.");
  }

  function handleWorkspaceSelect(workspace: EditorWorkspace) {
    if (sms.project && sms.unavailable(workspace)) return;
    setPropertiesDock(null);
    trackProductMetric({ kind: "workspace_visit", workspace });
    setActiveWorkspace(workspace);
    const config = resolveWorkspaceShellConfig(workspace, shellWidth);

    if (workspace === "debug") {
      openToolsWorkspace("projectDiagnostics", "debug", true);
      setActiveViewportTab(emulatorLoaded && useEditorStore.getState().motionTraceSession ? "game" : "scene");
      return;
    }

    if (sms.project) {
      setRightPanelMode("inspector");
    } else if (config.defaultRightMode === "tools") {
      openToolsWorkspace(
        workspace === "logic" ? "palette" : toolPanelActive,
        "editing",
        false
      );
    } else if (config.defaultRightMode === "inspector") {
      setRightPanelMode("inspector");
    } else if (config.defaultRightMode === "hidden") {
      setRightPanelMode("inspector");
    }

    if (workspace === "explorer") {
      setActiveViewportTab("scene");
      return;
    }

    setActiveViewportTab(workspace);

  }

  const workspaceGuide = activeProjectDir
    ? (() => {
        const sharedSignal = liveBuildBlocked && buildDisabledReason
          ? {
              tone: "error" as const,
              label: buildDisabledReason,
            }
          : buildWarningSummary
            ? {
                // O detalhe já aparece, com ação, em "Próximos passos" no viewport; aqui só apontamos.
                tone: "warn" as const,
                label: "Pode compilar, mas há pontos de atenção — veja “Próximos passos” na cena.",
              }
            : emulatorLoaded && activeWorkspace === "game"
              ? {
                  tone: "success" as const,
                  label: "Sessao do emulador pronta para playtest.",
                }
              : {
                  tone: "info" as const,
                  label: `Painel direito atual: ${rightPanelMode === "tools" ? "Tools" : "Inspector"}.`,
                };

        if (activeWorkspace === "explorer") {
          return {
            eyebrow: "Explorer Workspace",
            title: "Navegue pelas cenas, assets canonicos e arquivos do host legado sem sair do shell.",
            summary:
              "A arvore sintetizada usa apenas as APIs atuais do projeto e prepara o caminho para um explorer completo depois, sem mudar contratos do backend nesta wave.",
            detail:
              "Escolha uma cena para ativar, revise assets do projeto e abra o Scene Editor quando quiser voltar para a autoria no canvas.",
            signal: sharedSignal,
            actions: [
              {
                label: "Abrir Scene Editor",
                onClick: () => handleWorkspaceSelect("scene"),
                accent: "primary",
              },
              {
                label: "Abrir Asset Browser",
                onClick: () => openToolsCommand("assets", "editing"),
              },
            ],
          } satisfies WorkspaceGuide;
        }

        if (activeWorkspace === "logic") {
          return {
            eyebrow: "Logic Workspace",
            title: "Edite a logica visual da cena sem perder o contexto do projeto.",
            summary:
              "Palette a esquerda, validacao e propriedades a direita no NodeGraph; o shell global nao abre Tools neste workspace.",
            detail:
              "Selecione uma entidade na hierarquia, monte o fluxo no canvas e use o painel direito para validacao, contexto importado e atalhos de navegacao.",
            signal: sharedSignal,
            actions: [
              {
                label: "Abrir Paleta Contextual",
                onClick: () => {
                  setActiveViewportTab("logic");
                  logMessage(
                    "info",
                    "Paleta de nos na barra esquerda do NodeGraph; validacao no painel direito fixo."
                  );
                },
                accent: "primary",
              },
              {
                label: "Validar Projeto",
                onClick: () => void handleValidate(),
              },
              {
                label: "Abrir Inspector",
                onClick: () => setRightPanelMode("inspector"),
              },
            ],
          } satisfies WorkspaceGuide;
        }

        if (activeWorkspace === "game") {
          return {
            eyebrow: "Game Workspace",
            title: "Teste o runtime rapidamente e itere sem sair do editor.",
            summary:
              "Build & Run recompila a cena ativa; Runtime Setup ajuda a conferir toolchains e o profiler fica a um clique do playtest.",
            detail:
              "Quando o build estiver pronto, use o emulador integrado para validar fluxo, input e status de hardware antes de voltar para a cena.",
            signal: sharedSignal,
            actions: [
              {
                label: "Testar projeto",
                onClick: () => void handleBuildAndRun(),
                accent: "success",
                disabled: building || liveBuildBlocked,
                title: liveBuildBlocked ? buildDisabledReason ?? undefined : undefined,
              },
              {
                label: "Abrir Runtime Setup",
                onClick: () => openToolsWorkspace("setup", "editing"),
              },
              {
                label: "Abrir Profiler",
                onClick: () => openToolsWorkspace("profiler", "debug", true),
              },
            ],
          } satisfies WorkspaceGuide;
        }

        if (activeWorkspace === "retrofx") {
          return {
            eyebrow: "FX Workspace",
            title: "Ajuste profundidade, parallax e raster com feedback visual.",
            summary:
              "Use o canvas central para desenhar a leitura do efeito e o Inspector para revisar rapidamente a entidade ou cena relacionada.",
            detail:
              "Depois de mexer nos efeitos, valide o projeto e rode no emulador para confirmar o comportamento no target real.",
            signal: sharedSignal,
            actions: [
              {
                label: "Abrir Inspector",
                onClick: () => setRightPanelMode("inspector"),
                accent: "primary",
              },
              {
                label: "Validar Projeto",
                onClick: () => void handleValidate(),
              },
              {
                label: "Testar projeto",
                onClick: () => void handleBuildAndRun(),
                accent: "success",
                disabled: building || liveBuildBlocked,
                title: liveBuildBlocked ? buildDisabledReason ?? undefined : undefined,
              },
            ],
          } satisfies WorkspaceGuide;
        }

        if (activeWorkspace === "artstudio") {
          return {
            eyebrow: "Art Workspace",
            title: "Sprites, timeline e inspector integrados neste workspace.",
            summary:
              "O canvas de origem e preview dominam a area central; timeline compacta abaixo; inspector contextual fica no proprio ArtStudio.",
            detail:
              "Abra o Asset Browser para escolher a origem, use fit/zoom/pan no stage e exporte quando a sequencia estiver pronta.",
            signal: sharedSignal,
            actions: [
              {
                label: "Abrir Asset Browser",
                onClick: () => openToolsWorkspace("assets", "editing"),
                accent: "primary",
              },
              {
                label: "Ir para Cena",
                onClick: () => handleWorkspaceSelect("scene"),
              },
              {
                label: "Testar projeto",
                onClick: () => void handleBuildAndRun(),
                accent: "success",
                disabled: building || liveBuildBlocked,
                title: liveBuildBlocked ? buildDisabledReason ?? undefined : undefined,
              },
            ],
          } satisfies WorkspaceGuide;
        }

        if (activeWorkspace === "debug") {
          return {
            eyebrow: "Debug Workspace",
            title: "Analise o projeto ativo sem sair do fluxo principal.",
            summary:
              "Profiler, Memory Viewer, Runtime Setup e Reverse Workspace ficam concentrados aqui para reduzir cliques e contexto perdido.",
            detail:
              "Comece pelo profiler para localizar gargalos, use o memory viewer para inspecionar a sessao atual e mantenha o Runtime Setup por perto quando houver suspeita de ambiente.",
            signal: sharedSignal,
            actions: [
              {
                label: "Abrir Profiler",
                onClick: () => openToolsWorkspace("profiler", "debug", true),
                accent: "primary",
              },
              {
                label: "Abrir Memory Viewer",
                onClick: () => openToolsWorkspace("memory", "debug", true),
              },
              {
                label: "Abrir Runtime Setup",
                onClick: () => openToolsWorkspace("setup", "debug", true),
              },
            ],
          } satisfies WorkspaceGuide;
        }

        const sceneContext = resolveSceneWorkspaceContext({
          scene: activeScene,
          scenePath: activeScenePath,
          projectSourceKind,
          projectLegacyIndex,
        });

        return {
          eyebrow: sceneContext.eyebrow,
          title: sceneContext.title,
          summary: sceneContext.summary,
          checkpoints: sceneContext.checkpoints,
          detail: sceneContext.detail,
          signal: sharedSignal,
          actions: [
            {
              label: "Abrir Asset Browser",
              onClick: () => openToolsWorkspace("assets", "editing"),
              accent: "primary",
            },
            {
              label: "Focar Entidade Guia",
              onClick: () => setSelectedEntityId(sceneContext.focusEntityId),
              disabled: !sceneContext.focusEntityId,
            },
            {
              label: "Abrir Inspector",
              onClick: openPropertiesWorkspace,
            },
            {
              label: "Testar projeto",
              onClick: () => void handleBuildAndRun(),
              accent: "success",
              disabled: building || liveBuildBlocked,
              title: liveBuildBlocked ? buildDisabledReason ?? undefined : undefined,
            },
          ],
        } satisfies WorkspaceGuide;
      })()
    : null;

  function renderProjectTemplateCard(template: ProjectTemplateSummary) {
    const availability = templateAvailability(template);
    const isSelected = template.id === selectedTemplateId;
    const donorPath = templateDonorPaths[template.id] || template.default_donor_path || "";
    const isExternalSgdk = template.source_kind === "external_sgdk";

    return (
      <div
        key={template.id}
        className={`overflow-hidden rounded border ${
          isSelected
            ? "border-[#cba6f7] bg-[#1e1e2e]"
            : "border-[#313244] bg-[#11111b]"
        }`}
      >
        <button
          type="button"
          data-testid={`template-card-${template.id}`}
          disabled={!availability.available}
          onClick={() => {
            setSelectedTemplateId(template.id);
            if (template.source_kind === "external_sgdk") {
              setNewProjTarget("megadrive");
            }
          }}
          className="flex w-full flex-col gap-2 p-3 text-left disabled:cursor-not-allowed disabled:opacity-50"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#cdd6f4]">{template.name}</h3>
              <p className="text-[10px] uppercase tracking-wide text-[#7f849c]">
                {template.genre}
              </p>
            </div>
            {template.experimental ? (
              <span className="rounded border border-[#fab387] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#fab387]">
                Experimental
              </span>
            ) : null}
          </div>
          <p className="min-h-[3rem] text-[11px] leading-5 text-[#a6adc8]">
            {template.description}
          </p>
          <div className="flex flex-wrap gap-1">
            <span className="rounded bg-[#313244] px-1.5 py-0.5 text-[10px] text-[#cdd6f4]">
              {template.difficulty}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] ${
                availability.tone === "success"
                  ? "bg-[#a6e3a1]/15 text-[#a6e3a1]"
                  : availability.tone === "warn"
                    ? "bg-[#fab387]/15 text-[#fab387]"
                    : "bg-[#f38ba8]/15 text-[#f38ba8]"
              }`}
            >
              {availability.statusLabel}
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {template.features.length > 0 ? (
              template.features.map((feature) => (
                <span
                  key={feature}
                  className="rounded bg-[#181825] px-1.5 py-0.5 text-[10px] text-[#7f849c]"
                >
                  {feature}
                </span>
              ))
            ) : (
              <span className="text-[10px] text-[#6c7086]">Sem presets iniciais.</span>
            )}
          </div>
        </button>

        {isExternalSgdk ? (
          <div className="border-t border-[#313244] p-3 text-[10px] text-[#7f849c]">
            <div className="mb-2">
              <p className="text-[#a6adc8]">Template doador</p>
              <p className="truncate font-mono text-[#cdd6f4]">
                {donorPath || "(selecione uma pasta doadora)"}
              </p>
            </div>
            {availability.reason ? (
              <p className="mb-2 text-[#fab387]">{availability.reason}</p>
            ) : (
              <p className="mb-2 text-[#7f849c]">
                Usa assets limpos do template SGDK externo sem copiar ROM, VGM ou artefatos.
              </p>
            )}
            <ToolbarButton
              label="Escolher pasta..."
              onClick={() => void chooseTemplateDonorPath(template.id)}
            />
          </div>
        ) : null}
      </div>
    );
  }

  useEffect(() => {
    if (!automationEnabled) {
      delete window.__RDS_E2E__;
      return;
    }

    window.__RDS_E2E__ = {
      openProject: (projectDir: string) => openProjectAtPath(projectDir, "E2E"),
      setNextExternalImportPath: (path: string) => {
        pendingExternalImportPathRef.current = path;
        return true;
      },
      setNextProjectOpenFile: (path: string | null) => {
        pendingProjectOpenFileRef.current = { path };
        return true;
      },
      setNextAudioImportPath: (path: string) => {
        setNextAudioImportPath(path);
        return true;
      },
      setNextImageImportPath: (path: string) => {
        setNextImageImportPath(path);
        return true;
      },
      loadRomForEmulation: async (
        romPath: string,
        options?: { startPaused?: boolean }
      ) => {
        if (options?.startPaused) {
          // Quiesce the existing render loop before the asynchronous load so
          // the next core starts paused from its first observable frame.
          useEditorStore.getState().setEmulPaused(true);
        }
        await loadRomIntoEmulator(romPath, options);
        return useEditorStore.getState().emulatorLoaded;
      },
      pauseEmulator: () => {
        useEditorStore.getState().setEmulPaused(true);
        return useEditorStore.getState().emulPaused;
      },
      getAudioOutputTelemetry: () => getAudioOutputTelemetry(),
      getSceneRevisionLog: () => [...sceneRevisionLog],
      readReceivedAudioSamples: (from: number, count: number) => readReceivedAudioSamples(from, count),
      getLastInputObservation: () => {
        const state = useEditorStore.getState();
        return {
          lastJoypadRequest: state.lastJoypadRequest,
          lastJoypadAck: state.lastJoypadAck,
          lastJoypadSendError: state.lastJoypadSendError,
          joypadSessionId: state.joypadSessionId,
          joypadSessionHold: state.joypadSessionHold,
          joypadBlockedCount: state.joypadBlockedCount,
          coreEpoch: state.coreEpoch,
          joypadLog: state.joypadLog,
        };
      },
      getInputConsumption: async () => {
        // o registro da UI é lido ANTES e DEPOIS da consulta ao backend: se a sessão mudou no meio, a
        // junção é recusada em vez de misturar duas cargas
        const before = useEditorStore.getState();
        const backend = await emulatorInputObservation();
        return joinInputConsumption(before.joypadSessionId, useEditorStore.getState().joypadSessionId, before.joypadLog, backend);
      },
      stopEmulator: async () => {
        await handleEmulatorStop();
        return !useEditorStore.getState().emulatorLoaded;
      },
      importSgdkProject: async (projectName: string, baseDir: string, sgdkDonorPath: string) => {
        const result = await importSgdkProject(projectName, baseDir, sgdkDonorPath);
        const hydrated = await hydrateProjectState(
          result.path,
          result.name,
          "E2E SGDK",
          result.preferred_scene_path
        );
        if (!hydrated) {
          throw new Error(`Falha ao hidratar importacao SGDK em ${result.path}`);
        }
        setLastSgdkImportSummary(result.import_summary ?? null);
        return result.path;
      },
      closeProject: () => handleCloseProject(),
      persistScene: (scope = "E2E", successMessage?: string) => {
        const state = useEditorStore.getState();
        if (!state.activeProjectDir) {
          throw new Error("Nenhum projeto aberto para persistir a cena.");
        }
        return persistActiveScene(state.activeProjectDir, scope, successMessage);
      },
      setSceneDraft: async (scene: Scene) => {
        const state = useEditorStore.getState();
        if (!state.activeProjectDir) {
          throw new Error("Nenhum projeto aberto para injetar draft.");
        }

        // O draft substitui o conteúdo em memória, não o arquivo no disco.
        // Preserve o baseline observado na abertura para que o save seguro
        // compare com o arquivo real, inclusive no teste de build bloqueado.
        const diskBaseline = state.sceneDiskBaseline;
        const lastSave = state.sceneSaveState;
        state.setSelectedEntityId(null);
        state.setActiveScene(scene, scene);
        useEditorStore.setState({ sceneDiskBaseline: diskBaseline, sceneSaveState: lastSave });
        const receipt = { ok: true as const, sceneRevision: useEditorStore.getState().sceneRevision };
        if (!isValidSceneDraftReceipt(receipt)) throw new Error("setSceneDraft nao produziu recibo valido.");
        return receipt;
      },
      isLiveValidationStateMatchingRevision: (validationState, expectedState, expectedRevision) => {
        return isLiveValidationStateMatchingRevision(validationState, expectedState, expectedRevision);
      },
      setSelectedEntityId: (entityId: string | null) => {
        useEditorStore.getState().setSelectedEntityId(entityId);
        return true;
      },
      setActiveLayerId: (layerId: string | null) => {
        useEditorStore.getState().setActiveLayerId(layerId);
        return true;
      },
      setEditorMode: (mode: "select" | "paint" | "erase" | "collision" | "path") => {
        useEditorStore.getState().setEditorMode(mode);
        return true;
      },
      setActiveBrush: (relativeAssetPath: string | null) => {
        const state = useEditorStore.getState();
        state.setActiveBrush(
          relativeAssetPath
            ? {
                kind: "prefab",
                id: relativeAssetPath,
                assetPath: relativeAssetPath,
              }
            : null
        );
        if (relativeAssetPath) {
          state.setEditorMode("paint");
        }
        return true;
      },
      setRightPanelMode: (mode: "inspector" | "tools") => {
        setRightPanelMode(mode);
        return true;
      },
      openToolsWorkspace: (
        activeTool: ToolTab,
        workspace: ToolWorkspace = "editing",
        showAdvanced = false
      ) => {
        openToolsWorkspace(activeTool, workspace, showAdvanced);
        return true;
      },
      openAssetInArtStudio: (relativePath: string) => {
        const store = useEditorStore.getState();
        store.setArtStudioAssetPath(relativePath);
        store.setSelectedEntityId(null);
        store.setActiveWorkspace("artstudio");
        store.setActiveViewportTab("artstudio");
        return true;
      },
      selectWorkspace: (workspace: EditorWorkspace) => {
        handleWorkspaceSelect(workspace);
        return true;
      },
      setConsoleVisible: (visible: boolean) => {
        useEditorStore.setState({ consoleVisible: Boolean(visible) });
        return true;
      },
      setEntityLogicGraph: (entityId: string, graphJson: string) => {
        const state = useEditorStore.getState();
        const entity = state.activeScene?.entities.find((candidate) => candidate.entity_id === entityId);
        if (!entity) {
          throw new Error(`Entidade '${entityId}' nao encontrada para atualizar graph.`);
        }
        state.updateEntity(entityId, {
          components: {
            ...entity.components,
            logic: {
              ...(entity.components.logic ?? {}),
              graph: graphJson,
              graph_origin: entity.components.logic?.graph_ref
                ? "user_edited_ref"
                : entity.components.logic?.graph_origin,
            },
          },
        });
        return true;
      },
      setEntityTransform: (entityId: string, x: number, y: number) => {
        const state = useEditorStore.getState();
        const entity = state.activeScene?.entities.find((candidate) => candidate.entity_id === entityId);
        if (!entity) {
          throw new Error(`Entidade '${entityId}' nao encontrada para mover no E2E.`);
        }
        state.updateEntity(entityId, {
          transform: {
            ...entity.transform,
            x,
            y,
          },
        });
        return true;
      },
      instantiateBrowserImageAsset: async (relativePath: string) => {
        const trimmed = String(relativePath ?? "").trim();
        if (!trimmed) {
          throw new Error("instantiateBrowserImageAsset: relativePath vazio.");
        }
        const state = useEditorStore.getState();
        if (!state.activeProjectDir || !state.activeScene) {
          throw new Error("instantiateBrowserImageAsset: projeto ou cena ativa ausente.");
        }
        const asset = { kind: "image" as const, relative_path: trimmed };
        const decision = classifyImageAssetInstantiation({
          asset,
          projectSourceKind: state.projectSourceKind,
          sceneEntities: state.activeScene.entities,
        });
        const existingEntityIds = state.activeScene.entities.map((candidate) => candidate.entity_id);
        const entity =
          decision.kind === "tilemap"
            ? createTilemapEntityFromAsset({
                assetPath: trimmed,
                existingEntityIds,
              })
            : createSpriteEntityFromAsset({
                assetPath: trimmed,
                target: state.activeTarget,
                existingEntityIds,
                includeStarterLogic: false,
              });
        state.addEntity(entity);
        const saved = await persistActiveScene(
          state.activeProjectDir,
          "E2E instantiateBrowserImageAsset",
          `[E2E] Instanciado ${decision.kind} a partir de '${trimmed}' (${decision.reason}).`
        );
        if (!saved) {
          throw new Error("instantiateBrowserImageAsset: persistActiveScene falhou.");
        }
        return { entityId: entity.entity_id, kind: decision.kind, reason: decision.reason };
      },
      getEntityLogicState: (entityId: string) => {
        const state = useEditorStore.getState();
        const sourceEntity = state.activeSceneSource?.entities.find(
          (candidate) => candidate.entity_id === entityId
        );
        const resolvedEntity = state.activeScene?.entities.find(
          (candidate) => candidate.entity_id === entityId
        );
        if (!sourceEntity && !resolvedEntity) {
          return null;
        }
        return {
          entityId,
          source: sourceEntity
            ? {
                graph_ref: sourceEntity.components.logic?.graph_ref ?? null,
                graph_origin: sourceEntity.components.logic?.graph_origin ?? null,
                has_graph: Boolean(sourceEntity.components.logic?.graph?.trim()),
                graph_json: sourceEntity.components.logic?.graph ?? null,
                source_paths: [...(sourceEntity.components.logic?.imported_semantics?.source_paths ?? [])],
                external_source_refs: [...(sourceEntity.components.logic?.external_source_refs ?? [])],
              }
            : null,
          resolved: resolvedEntity
            ? {
                graph_ref: resolvedEntity.components.logic?.graph_ref ?? null,
                graph_origin: resolvedEntity.components.logic?.graph_origin ?? null,
                has_graph: Boolean(resolvedEntity.components.logic?.graph?.trim()),
                graph_json: resolvedEntity.components.logic?.graph ?? null,
                source_paths: [...(resolvedEntity.components.logic?.imported_semantics?.source_paths ?? [])],
                external_source_refs: [...(resolvedEntity.components.logic?.external_source_refs ?? [])],
              }
            : null,
        };
      },
      openEntitySourcePath: async (entityId: string, relativePath?: string | null) => {
        const state = useEditorStore.getState();
        if (!state.activeProjectDir) {
          throw new Error("Nenhum projeto aberto para abrir fonte real.");
        }
        const entity =
          state.activeScene?.entities.find((candidate) => candidate.entity_id === entityId) ??
          state.activeSceneSource?.entities.find((candidate) => candidate.entity_id === entityId) ??
          null;
        const fallbackPath =
          entity?.components.logic?.imported_semantics?.source_paths?.[0] ??
          entity?.components.logic?.external_source_refs?.[0] ??
          null;
        const nextRelativePath = String(relativePath ?? fallbackPath ?? "").trim();
        if (!nextRelativePath) {
          throw new Error(`Entidade '${entityId}' sem source_paths/external_source_refs rastreaveis.`);
        }
        const result = await openProjectSourcePath(state.activeProjectDir, nextRelativePath);
        if (!result.ok) {
          throw new Error(result.message || "Falha ao abrir fonte real no host.");
        }
        return {
          ok: true,
          absolute_path: result.absolute_path ?? null,
          relative_path: nextRelativePath,
        };
      },
      getState: () => {
        const state = useEditorStore.getState();
        const nativeSms = smsRef.current.project;
        const target = nativeSms ? "sms" : state.activeTarget;
        const sceneWorldMetrics = resolveSceneWorldMetrics(
          state.activeScene, target, state.megadriveVideoWidth, state.megadriveVideoHeight,
        );
        const currentLiveBuildBlocked =
          state.hwValidationState === "fresh" &&
          Boolean(state.hwStatus && state.hwStatus.errors.length > 0);
        const currentBuildDisabledReason =
          currentLiveBuildBlocked && state.hwStatus
            ? `Build bloqueado: ${state.hwStatus.errors[0]}`
            : null;
        const currentBuildWarningSummary =
          state.activeProjectDir &&
          !building &&
          state.hwValidationState === "fresh" &&
          state.hwStatus &&
          state.hwStatus.errors.length === 0 &&
          state.hwStatus.warnings.length > 0
            ? `Build com alerta: ${state.hwStatus.warnings[0]}`
            : null;

        let currentLiveState = "";
        let currentLiveStateDetail = "";
        if (state.activeProjectDir) {
          if (state.hwValidationState === "pending") {
            currentLiveState = "ANALISANDO";
            currentLiveStateDetail = "Preview live em analise.";
          } else if (state.hwValidationState === "stale") {
            currentLiveState = "DESATUAL.";
            currentLiveStateDetail =
              "O draft mudou depois da ultima analise live. Edite a cena para acionar a revalidacao automatica ou use Revalidar agora.";
          } else if (state.hwValidationState === "error") {
            currentLiveState = "ERRO LIVE";
            currentLiveStateDetail = state.hwValidationError ?? "Falha ao atualizar o preview live.";
          } else if (state.hwValidationState === "fresh" && state.hwStatus?.errors.length) {
            currentLiveState = "BLOQUEADO";
            currentLiveStateDetail = state.hwStatus.errors[0];
          } else if (state.hwValidationState === "fresh" && state.hwStatus?.warnings.length) {
            currentLiveState = "WARN";
            currentLiveStateDetail = state.hwStatus.warnings[0];
          } else if (state.hwValidationState === "fresh") {
            currentLiveState = "LIVE";
            currentLiveStateDetail = "Preview live sincronizado.";
          }
        }

        return {
          // Observacao do contexto compartilhado do Studio (somente leitura para o harness).
          studio: {
            focus: state.studio.focus,
            returnDepth: state.studio.returnStack.length,
            cameras: state.studio.cameras,
            restoreSeq: state.studio.restoreSeq,
          },
          viewportZoom: state.viewportZoom,
          undoDepth: state.undoStack.length,
          mugenCompatibility: {
            open: mugenStateRef.current.open,
            characters: mugenStateRef.current.reports.map((loaded) => ({
              id: loaded.id,
              totals: loaded.report.summary?.totals ?? null,
              categories: (loaded.report.summary?.categories ?? []).map((category) => ({
                id: category.id,
                status: category.status,
              })),
            })),
          },
          activeProjectDir: nativeSms?.directory ?? state.activeProjectDir,
          activeProjectName: nativeSms?.name ?? state.activeProjectName,
          activeTarget: target,
          activeWorkspace: state.activeWorkspace,
          activeViewportTab: state.activeViewportTab,
          activeScenePath: state.activeScenePath,
          emulatorLoaded: state.emulatorLoaded,
          emulatorRomIdentity: state.emulatorRomIdentity,
          emulPaused: state.emulPaused,
          sceneRevision: state.sceneRevision,
          selectedEntityId: state.selectedEntityId,
          activeLayerId: state.activeLayerId,
          editorMode: state.editorMode,
          activeTilemapId: state.activeTilemapId,
          rightPanelMode,
          hwValidationState: state.hwValidationState,
          hwValidatedRevision: state.hwValidatedRevision,
          hwValidationError: state.hwValidationError,
          activeSceneEntityCount: state.activeScene?.entities.length ?? 0,
          activeBrush: state.activeBrush
            ? {
                kind: state.activeBrush.kind,
                id: state.activeBrush.id,
                assetPath: state.activeBrush.assetPath ?? null,
              }
            : null,
          activeScene: state.activeScene
            ? {
                sceneId: state.activeScene.scene_id,
                displayName: state.activeScene.display_name ?? state.activeScene.scene_id,
                entityCount: state.activeScene.entities.length,
                palettes: structuredClone(state.activeScene.palettes ?? []),
                worldBounds: sceneWorldMetrics.bounds,
                viewportFrame: sceneWorldMetrics.frame,
                backgroundLayerCount: state.activeScene.background_layers.length,
                editorLayerCount: state.activeScene.layers?.length ?? 0,
                collisionSolidCount:
                  state.activeScene.collision_map?.data.filter((value) => value === 1).length ?? 0,
                entities: state.activeScene.entities.map((entity) => ({
                  id: entity.entity_id,
                  displayName: getEntityDisplayName(entity),
                  x: entity.transform.x,
                  y: entity.transform.y,
                  spriteAsset: entity.components.sprite?.asset ?? null,
                  camera: entity.components.camera ? structuredClone(entity.components.camera) : null,
                  tilemap: entity.components.tilemap
                    ? {
                        tileset: entity.components.tilemap.tileset,
                        mapWidth: entity.components.tilemap.map_width,
                        mapHeight: entity.components.tilemap.map_height,
                        tileWidth: 8,
                        tileHeight: 8,
                        cells: [...(entity.components.tilemap.cells ?? [])],
                      }
                    : null,
                  type: entity.components.camera
                    ? "camera"
                    : entity.components.tilemap
                      ? "tilemap"
                      : entity.components.sprite
                        ? "sprite"
                        : entity.components.audio && !entity.components.sprite
                          ? "audio"
                          : "object",
                  animationNames: Object.keys(entity.components.sprite?.animations ?? {}),
                  commandCount: entity.components.sprite?.commands?.length ?? 0,
                })),
                layers: (state.activeScene.layers ?? []).map((layer) => ({
                  id: layer.id,
                  name: layer.name,
                  kind: layer.kind,
                  visible: layer.visible,
                  locked: layer.locked,
                  depth: layer.depth,
                  entityCount: layer.entity_ids.length,
                  entityIds: [...layer.entity_ids],
                })),
              }
            : null,
          hwStatus: state.hwStatus
            ? {
                spriteCount: state.hwStatus.sprite_count,
                spriteLimit: state.hwStatus.sprite_limit,
                errorCount: state.hwStatus.errors.length,
                warningCount: state.hwStatus.warnings.length,
                firstError: state.hwStatus.errors[0] ?? null,
                firstWarning: state.hwStatus.warnings[0] ?? null,
              }
            : null,
          liveSnapshot: {
            disabled: Boolean(building || !state.activeProjectDir || currentLiveBuildBlocked),
            describedBy: currentLiveBuildBlocked ? "build-disabled-reason" : "",
            reason: currentLiveBuildBlocked ? currentBuildDisabledReason ?? "" : "",
            summary: !currentLiveBuildBlocked ? currentBuildWarningSummary ?? "" : "",
            errorSummary: !currentLiveBuildBlocked && currentLiveState === "ERRO LIVE"
              ? `Live com falha: ${currentLiveStateDetail}`
              : "",
            pendingSummary:
              !currentLiveBuildBlocked &&
              !currentBuildWarningSummary &&
              currentLiveState === "ANALISANDO"
                ? currentLiveStateDetail
              : "",
            liveState: currentLiveState,
            liveStateDetail: currentLiveStateDetail,
            severity: state.hwStatus
              ? state.hwStatus.errors.length > 0
                ? "OVERFLOW"
                : state.hwStatus.warnings.length > 0
                  ? "WARN"
                  : "OK"
              : "OK",
            warning: state.hwStatus?.warnings[0] ?? "",
            error: state.hwStatus?.errors[0] ?? "",
            staleHint: currentLiveState === "DESATUAL." ? "Edite a cena para revalidar" : "",
            hasStaleRevalidateButton: currentLiveState === "DESATUAL.",
          },
          consoleEntries: state.consoleEntries.map(({ level, message, diagnostic }) => ({
            level,
            message,
            diagnostic: diagnostic ?? null,
          })),
          projectSourceKind: state.projectSourceKind,
        };
      },
    };

    return () => {
      delete window.__RDS_E2E__;
    };
  }, [automationEnabled, rightPanelMode]);

  const hierarchyPanelContent = activeWorkspace === "scene" && !(sceneDocks && projectPinned) ? (
    <div id="workspace-project-pane" className="flex h-full min-h-0 flex-col" data-testid="workspace-project-panel" data-project-pane>
      <WorkspaceTabs<ProjectPanelTab>
        name="workspace-project"
        label="Painéis do projeto"
        tabs={[["scene", "Projeto"], ["layers", "Camadas"]]}
        value={sceneDesk.projectTab}
        onChange={(projectTab) => setSceneDesk((current) => ({ ...current, projectTab }))}
      />
      <div id="workspace-project-panel-scene" role="tabpanel" aria-labelledby="workspace-project-tab-scene"
        className="min-h-0 flex-1 overflow-hidden" hidden={sceneDesk.projectTab !== "scene"} ref={mountProjectTree} />
      <div id="workspace-project-panel-layers" role="tabpanel" aria-labelledby="workspace-project-tab-layers"
        className="min-h-0 flex-1 overflow-hidden" hidden={sceneDesk.projectTab !== "layers"} ref={mountProjectLayers} />
    </div>
  ) : null;
  const transportAtGame = activeWorkspace === "game" && activeViewportTab === "game"
    && (!compactShell || compactVisiblePanel === "canvas");
  const stopSessionButton = (
    <ToolbarButton label="Parar" icon="square" iconOnly accent="danger"
      title={getShortcutTitle("emulator.stop", "Parar emulação", shortcuts)} testId="toolbar-emulator-stop"
      onClick={() => void handleEmulatorStop()} disabled={!emulatorLoaded} />
  );
  const customPropertiesTarget = sceneDocks?.destinations.properties;
  const propertiesDockVisible = customPropertiesTarget === undefined
    ? !hiddenSidePanels[propertiesLeft ? "left" : "right"]
    : customPropertiesTarget === "floating" || (customPropertiesTarget !== "hidden" && customPropertiesTarget !== "inline"
      && !sceneDocks?.collapsed.includes(customPropertiesTarget)
      && (!sceneDocks?.active[customPropertiesTarget] || sceneDocks.active[customPropertiesTarget] === "properties"));
  const useMaterialDock = activeWorkspace === "scene" && !compactShell && !focusedShell
    && propertiesDockVisible && !floating.open.properties && rightPanelMode === "inspector";
  const roundProfile = sms.profile;
  const editRoundProfile = (patch: Partial<SmsRoundProfile>) => {
    if (!sms.busy) useEditorStore.getState().editSmsRoundProfile(patch);
  };
  const roundActor = sms.project && roundProfile
    ? activeScene?.entities.find(entity => entity.entity_id === selectedEntityId && entity.components.sprite)
    : undefined;
  const roundAnimation = sms.project && roundProfile ? (
    <div className="h-full min-h-0" data-testid="sms-round-animation">
      {roundActor ? <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando timeline…" />}>
        <SmsRoundTimeline key={`${sms.project.directory}-${roundActor.entity_id}`} directory={sms.project.directory}
          entity={roundActor} onAnimateInScene={activeWorkspace === "scene" ? undefined : () => changeSceneDesk("animate")}
          properties={<div className="grid gap-2 rounded-lg border border-[var(--rds-border-subtle)] p-2">
            <h3 className="font-semibold">Evento de contato pesado</h3>
            <p>A pausa se aplica aos golpes pesados do round quando acertam.</p>
            <SmsRoundFields profile={roundProfile} fields={["impact_ticks"]} busy={sms.busy} edit={editRoundProfile} />
            {sms.feedback}
          </div>} />
      </Suspense> : <p className="p-3 text-sm">Selecione Alis ou Eco para inspecionar a estocada.</p>}
    </div>
  ) : undefined;
  const workspaceEditor = activeWorkspace === "explorer" ? (
    <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando Explorer..." />}>
      <ExplorerWorkspace onSelectionChange={setExplorerBreadcrumb} adapterDocument={sms.project ? sms.code : undefined}
        onOpenElements={() => openToolsCommand("palette", "editing")} onOpenSceneEditor={() => handleWorkspaceSelect("scene")} />
    </Suspense>
  ) : (
    <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando Workspace..." />}>
      <ViewportPanel smsArt={sms.project?.art} adapterCode={sms.project ? sms.code : undefined}
        adapterTest={sms.project ? sms.test : undefined}
        adapterPalettes={sms.project && sms.palettes ? <>{sms.palettes}{sms.feedback}</> : undefined}
        adapterAnimation={roundAnimation}
        adapterLibrary={sms.project?.arena ? <SmsPoseBrowser key={sms.project.directory} directory={sms.project.directory} /> : undefined}
        adapterFx={roundProfile ? {
          impact: <section className="grid gap-3 p-3">
            <h3 className="font-semibold">Tremor no contato pesado</h3>
            <p className="text-sm">A receita alterna o deslocamento do defensor durante a pausa. As poses compostas no fundo conservam a posição.</p>
            <SmsRoundFields profile={roundProfile} fields={["shake_pixels"]} busy={sms.busy} edit={editRoundProfile} />
            {sms.feedback}
          </section>,
          openMotion: () => { handleWorkspaceSelect("scene"); setSelectedEntityId("arena"); },
        } : undefined}
        roundMotion={roundProfile ? {
          controls: <section className="border-b border-[var(--rds-border-subtle)] px-3 py-2 text-xs" data-testid="sms-round-motion">
            <h3 className="font-semibold">Paralaxe · faixa distante do porto</h3>
            <p>Arraste horizontalmente no Canvas ou use as setas. A prévia representa a faixa distante. A pista conserva sua rolagem nativa.</p>
            <SmsRoundFields profile={roundProfile} fields={["apron_offset", "apron_shift"]} busy={sms.busy} edit={editRoundProfile} />
          </section>,
          move: (delta) => {
            const current = useEditorStore.getState().activeScene?.sms_round_profile;
            if (current) editRoundProfile({ apron_offset: Math.max(0, Math.min(31, current.apron_offset + delta)) });
          },
        } : undefined}
        showWorkspaceTabs={false} compactTools={splitTimeline} onAnimateInScene={() => changeSceneDesk("animate")}
        canvasToolsHost={canvasToolsHost} canvasToolsDocked={Boolean(sceneDocks && sceneDocks.destinations["canvas-tools"] !== "inline")}
        materialDock={useMaterialDock ? materialDock : null} stopSessionButton={transportAtGame ? stopSessionButton : undefined} />
    </Suspense>
  );
  const animationActor = splitTimeline || floating.open.timeline || (sceneDocks && sceneDocks.destinations.timeline !== "hidden")
    ? activeScene?.entities.find((entity) => entity.entity_id === selectedEntityId) : undefined;
  const canAnimate = nativeAnimationNames(animationActor?.components.sprite, activeTarget, projectSourceKind).length > 0;
  const timelineContent = roundAnimation ?? (animationActor && canAnimate ? (
    <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando timeline…" />}>
      <CharacterTimelinePanel key={animationActor.entity_id} entity={animationActor} authored />
    </Suspense>
  ) : (
    <div className="p-3 text-sm text-[var(--rds-text-secondary)]">Selecione no Canvas um ator com animações do projeto.</div>
  ));
  const liveInspector = shellConfig.showRight && (Boolean(sceneDocks) || rightPanelMode === "inspector");
  const toolsPanelContent = <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando Ferramentas..." />}>
    <ToolsPanel onRequestInspector={openPropertiesWorkspace}
      initialActive={toolPanelActive} workspace={toolPanelWorkspace} showAdvancedByDefault={toolPanelShowAdvanced} />
  </Suspense>;
  const workspacePanelContent = (
    <Group orientation="vertical" id="workspace-editor" className="h-full min-h-0" data-testid="workspace-editor-stack"
      onLayoutChanged={(layout) => {
        const share = layout["workspace-timeline"];
        if (!splitTimeline || !(share > 0 && share <= 71)) return;
        timelineShareRef.current = share;
        localStorage.setItem(`${LAYOUT_STORAGE_KEY}::timeline`, String(share));
      }}>
      <Panel id="workspace-primary" minSize={splitTimeline ? (compactShell ? "56%" : "29%") : 0} className="overflow-hidden">
        {workspaceEditor}
      </Panel>
      {splitTimeline ? (
        <LayoutSplitter id="workspace-timeline-divider" orientation="vertical" ariaLabel="Redimensionar Canvas e timeline"
          onResizeIntent={(intent) => {
            const panel = timelinePanelRef.current;
            if (!panel) return;
            if (intent.type === "step") panel.resize(Math.max(110, panel.getSize().inPixels - intent.delta));
            else if (intent.type === "minimum") panel.resize(110);
            else if (intent.type === "maximum") panel.resize(compactShell ? "44%" : "71%");
            else panel.resize(compactShell ? "34%" : "42%");
          }} />
      ) : null}
      {splitTimeline ? (
        <Panel id="workspace-timeline" panelRef={timelinePanelRef} defaultSize={`${timelineShareRef.current}%`}
          minSize="110px" maxSize={compactShell ? "44%" : "71%"} className="overflow-hidden">
          <div className="flex h-full min-h-0 flex-col">
            {isTauri() && <div className="flex shrink-0 justify-end border-b border-[#313244] px-2">
              <button type="button" data-testid="float-timeline" className="rounded px-2 py-0.5 text-[11px]"
                onClick={() => floating.floatPanel("timeline")}>{floating.open.timeline ? "Mostrar janela da timeline" : "Destacar timeline"}</button>
            </div>}
            {floating.open.timeline && <p className="rounded border border-dashed border-[var(--rds-border-strong)] p-2 text-center text-xs">
              Encaixe da Timeline · pressione Esc na janela destacada para voltar aqui.
            </p>}
            <div className="min-h-0 flex-1 overflow-hidden" ref={floating.timelineDock} />
          </div>
        </Panel>
      ) : null}
    </Group>
  );
  const inspectorPanelContent = shellConfig.showRight ? (
    <div data-testid="workspace-properties-panel" className="flex h-full min-h-0 flex-col bg-[#09090b]">
      <div className={`flex flex-col gap-2 border-b border-[#27272a] bg-[#111827] ${compactShell ? "px-2 py-1" : "px-3 py-2"}`}>
        <div className="flex min-w-0 items-center justify-between gap-1">
          <div className={`${compactShell ? "sr-only" : "text-[10px] font-semibold uppercase tracking-[0.18em] text-[#94a3b8]"}`}>
            {rightPanelMode === "tools" ? "Ferramentas" : "Propriedades da seleção"}
          </div>
          {rightPanelMode === "inspector" && isTauri() && <button type="button" data-testid="float-properties"
            className="ml-auto rounded px-1 py-0.5 text-[11px]" onClick={() => floating.floatPanel("properties")}>
            {floating.open.properties ? "Mostrar janela" : "Destacar"}
          </button>}
          {activeWorkspace === "scene" && !focusedShell && !sceneDocks && rightPanelMode === "inspector" ? (
            <button type="button" title="Encaixar Propriedades" aria-label="Encaixar Propriedades"
              aria-expanded={propertiesDock !== null} aria-controls="workspace-properties-dock-targets"
              data-testid="workspace-dock-properties"
              onClick={() => {
                if (propertiesDropClick.current) return;
                if (propertiesDock) closePropertiesDock();
                else {
                  setPropertiesDock("choose");
                  requestAnimationFrame(() => document.getElementById(`workspace-properties-dock-${propertiesLeft ? "right" : "left"}`)?.focus());
                }
              }}
              onPointerDown={(event) => {
                if (compactShell || event.button !== 0) return;
                propertiesDrag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const drag = propertiesDrag.current;
                if (!drag || drag.id !== event.pointerId || drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
                drag.moved = true;
                setPropertiesDock("drag");
              }}
              onPointerUp={(event) => {
                const drag = propertiesDrag.current;
                if (!drag || drag.id !== event.pointerId) return;
                propertiesDrag.current = null;
                if (!drag.moved) return;
                propertiesDropClick.current = true;
                window.setTimeout(() => { propertiesDropClick.current = false; }, 0);
                const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-properties-dock-side]");
                const side = target?.getAttribute("data-properties-dock-side");
                closePropertiesDock(side === "left" || side === "right" ? side : undefined);
              }}
              onLostPointerCapture={(event) => {
                if (propertiesDrag.current?.id !== event.pointerId) return;
                if (propertiesDrag.current.moved) closePropertiesDock();
                propertiesDrag.current = null;
              }}
              className="ml-auto touch-none rounded p-1 hover:bg-[var(--rds-surface-raised)] focus-visible:ring-2 focus-visible:ring-[var(--rds-focus-ring)]">
              <Icon name="arrows" className="h-4 w-4" />
            </button>
          ) : null}
        </div>
        {shellConfig.defaultRightMode !== "hidden" ? (
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 rounded border border-[#313244] bg-[#09090b] p-0.5">
            <button
              type="button"
              data-testid="right-panel-properties"
              onClick={() => setRightPanelMode("inspector")}
              className={`min-w-[90px] flex-1 rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
                rightPanelMode === "inspector" ? "bg-[#cba6f7] text-[#111827]" : "text-[#94a3b8] hover:bg-[#1f2937] hover:text-[#e5e7eb]"
              }`}
              title="Inspector de entidade"
            >
              Propriedades
            </button>
            <button
              type="button"
              data-testid="right-panel-tools"
              disabled={Boolean(sms.project)}
              onClick={() => openToolsWorkspace(
                toolPanelActive === "setup" ? "palette" : toolPanelActive,
                activeWorkspace === "debug" ? "debug" : "editing",
                activeWorkspace === "debug" || toolPanelShowAdvanced
              )}
              className={`min-w-[90px] flex-1 rounded px-2 py-1 text-[10px] font-semibold transition-colors ${
                rightPanelMode === "tools" ? "bg-[#cba6f7] text-[#111827]" : "text-[#94a3b8] hover:bg-[#1f2937] hover:text-[#e5e7eb]"
              }`}
              title="Ferramentas contextuais"
            >
              Ferramentas
            </button>
          </div>
        ) : null}
      </div>
      <div ref={setMaterialDock} className="rds-material-dock" />
      <div className="min-h-0 flex-1 overflow-hidden">
        {rightPanelMode === "tools" ? toolsPanelContent : <div className="h-full" ref={floating.propertiesDock} />}
      </div>
    </div>
  ) : null;

  function renderSidePanel(side: "left" | "right") {
    const left = side === "left";
    const showProperties = propertiesLeft === left;
    const available = left ? leftAvailable : rightAvailable;
    return (
      <Panel key={side} id={side}
        panelRef={left ? leftPanelRef : rightPanelRef}
        defaultSize={available ? `${workspaceDefaultLayout[side]}%` : 0}
        minSize={available && !focusedShell ? (left ? leftMinimum : rightMinimum) : 0}
        collapsible={showProperties || !projectPinned || focusedShell}
        className={`overflow-hidden ${available ? left ? "border-r" : "border-l" : ""} border-[#313244]`}>
        <div className="h-full min-h-0" inert={!available || focusedShell || hiddenSidePanels[side]}>
          {showProperties ? inspectorPanelContent
            : projectPinned ? <div className="h-full" ref={mountProjectPane} /> : null}
        </div>
      </Panel>
    );
  }

  return (
    <div
      data-platform={sms.project ? "sms" : activeTarget}
      data-density={shellDensity}
      data-shell-persona={shellPersona}
      data-testid="studio-workspace-shell"
      data-scene-desk={sceneDesk.desk}
      data-properties-side={propertiesLeft ? "left" : "right"}
      data-floating-properties={floating.open.properties ? "true" : "false"}
      data-floating-timeline={floating.open.timeline ? "true" : "false"}
      className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--rds-surface-panel-strong)] text-[var(--rds-text-primary)]"
    >
      {hierarchyPanelContent && createPortal(hierarchyPanelContent, projectPaneHost, "project-pane")}
      {activeWorkspace === "scene" && createPortal(
        <HierarchyPanel onOpenProject={() => void handleOpenProject()} />, projectDockHosts.project, "project-tree",
      )}
      {activeWorkspace === "scene" && createPortal(
        <fieldset className="h-full min-w-0" disabled={Boolean(sms.project)}
          title={sms.project ? "A receita deste round fixa as camadas de cenário e lutadores." : undefined}><LayerPanel /></fieldset>,
        projectDockHosts.layers, "project-layers",
      )}
      {((splitTimeline && !sceneDocks) || floating.open.timeline) && createPortal(timelineContent, floating.hosts.timeline, "studio-timeline")}
      {(liveInspector || floating.open.properties) && createPortal(
        <Suspense fallback={<WorkspacePanelPlaceholder label="Carregando Inspector..." />}>
          <InspectorPanel round={sms.project ? {positions: sms.current, edit: sms.edit, busy: sms.busy} : undefined} />
        </Suspense>,
        floating.hosts.properties, "studio-properties",
      )}
      <Dialog open={layoutNameDraft !== null} title="Salvar disposição" onClose={() => setLayoutNameDraft(null)}
        testId="workspace-layout-name-dialog">
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!layoutNameDraft?.trim()) return;
          saveCurrentLayout(layoutNameDraft);
          setLayoutNameDraft(null);
        }} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Nome da disposição
            <input required type="text" maxLength={60} data-rds-dialog-initial-focus data-testid="workspace-layout-name"
              value={layoutNameDraft ?? ""} onChange={(event) => setLayoutNameDraft(event.target.value)}
              className="rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] px-2 py-1" />
          </label>
          <p className="text-xs text-[var(--rds-text-secondary)]">Use outro nome para criar um perfil. Salvar com o mesmo nome atualiza o perfil existente.</p>
          <div className="flex justify-end gap-2">
            <button type="button" className="rounded px-2 py-1" onClick={() => setLayoutNameDraft(null)}>Cancelar</button>
            <button type="submit" data-testid="workspace-layout-name-save" className="rounded bg-[var(--rds-action-primary)] px-2 py-1 text-[var(--rds-on-accent)]">Salvar disposição</button>
          </div>
        </form>
      </Dialog>
      {sms.chooser}
      {targetReview && targetReview.session === projectSessionId && activeProjectDir && !sms.project &&
        <PlatformPortDialog key={projectSessionId} projectDir={activeProjectDir} projectName={projectName || activeProjectDir}
          source={activeTarget} change={{ target: targetReview.target, apply: () => void handleSwitchTarget(targetReview.target) }}
          onClose={() => setTargetReview(null)} />}
      {showPort && projectDirectory && <PlatformPortDialog key={projectDirectory} projectDir={projectDirectory} projectName={projectName || projectDirectory} source={sms.project ? "sms" : activeTarget} fixedRecipe={!!sms.project} onClose={() => setShowPort(false)} />}
      {showProjectWizard && !smsMode && <ProjectStartWizard
        onNewSmsFighter={() => { setShowProjectWizard(false); setSmsMode("create"); }}
        onOpenSmsForge={() => { setShowProjectWizard(false); setSmsMode("open"); }}
        activeProject={Boolean(activeProjectDir)} busy={creatingProject} loading={templatesLoading}
        name={newProjName} target={newProjTarget} templates={projectTemplates}
        selectedTemplate={selectedTemplate} canCreateSelected={Boolean(selectedTemplateAvailability?.readyToCreate)} profiles={externalImportProfiles} selectedProfile={selectedExternalImportProfile}
        destination={estimatedProjectDestination} collision={detectedExistingProjectPreview}
        suggestedName={pendingSuggestedProjectName} error={projectWizardError}
        startInImport={showExternalImportSection}
        firstSuccess={selectedTemplate ? <TemplateFirstSuccessCard templateName={selectedTemplate.name} targetLabel={getTargetLabel(newProjTarget)} steps={selectedTemplateFirstSuccessSteps} /> : null}
        advancedTemplates={<div className="rds-start-grid">{importAdvancedProjectTemplates.map(renderProjectTemplateCard)}</div>}
        importDetails={selectedExternalImportProfile?.id === "sgdk" ? <SgdkCapabilityMatrix profile={selectedExternalImportProfile} /> : null}
        onName={handleProjectNameChange} onTarget={setNewProjTarget} onTemplate={setSelectedTemplateId}
        onProfile={id => { setSelectedExternalImportProfileId(id); const profile = externalImportProfiles.find(p => p.id === id); if (profile) setNewProjTarget(profile.recommended_target); }}
        onBegin={intent => { setProjectWizardError(""); setSelectedTemplateId(intent === "new" ? "empty" : ""); if (intent !== "import") setNewProjBaseDir(""); }}
        onCreate={() => void confirmNewProject()} onImport={() => void handleImportExternalProject()}
        onImportRom={() => { setShowProjectWizard(false); window.dispatchEvent(new Event("rds:choose-rom")); }}
        onOpen={() => void handleWizardOpenFile()} onOpenDetected={() => void openDetectedExistingProject()}
        onSuggestedName={applySuggestedProjectName} onChooseImportDestination={() => void chooseNewProjectBaseDir()}
        onClose={() => { if (!creatingProject) { setShowProjectWizard(false); setProjectWizardError(""); } }}
      />}

      {showProjectSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="project-settings-title"
            className="flex max-h-[calc(100vh-1.5rem)] w-[min(560px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded border border-[#313244] bg-[#181825] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 id="project-settings-title" className="text-sm font-bold text-[#cba6f7]">
                  Configuracoes do Projeto
                </h2>
                <p className="mt-1 text-[10px] uppercase tracking-[0.14em] text-[#7f849c]">
                  project.rds
                </p>
              </div>
              <div className="rounded border border-[#313244] bg-[#11111b] px-2.5 py-1 text-[10px] font-semibold text-[#a6adc8]">
                {activeProjectName || "Projeto ativo"}
              </div>
            </div>

            <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
              {projectSettingsLoading && !projectSettingsDraft ? (
                <div className="rounded border border-[#313244] bg-[#11111b] p-4 text-xs text-[#7f849c]">
                  Carregando configuracoes...
                </div>
              ) : projectSettingsDraft ? (
                <div className="space-y-4">
                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Target
                      </span>
                      <select
                        value={projectSettingsDraft.target}
                        onChange={(event) => {
                          const target = event.currentTarget.value;
                          if (target !== "megadrive" && target !== "snes" && target !== "sms") return;
                          setProjectSettingsDraft((current) =>
                            current ? { ...current, target } : current
                          );
                        }}
                        className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2 text-xs text-[#cdd6f4]"
                      >
                        <option value="megadrive">Mega Drive</option>
                        <option value="snes">SNES</option>
                        <option value="sms">Master System</option>
                      </select>
                    </label>

                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Regiao
                      </span>
                      <select
                        value={projectSettingsDraft.region}
                        onChange={(event) => {
                          const region = event.currentTarget.value;
                          setProjectSettingsDraft((current) =>
                            current ? { ...current, region } : current
                          );
                        }}
                        disabled={projectSettingsDraft.target === "megadrive" && projectSettingsDraft.video_height === 240}
                        className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2 text-xs text-[#cdd6f4]"
                      >
                        <option value="world">World</option>
                        <option value="japan">Japan</option>
                        <option value="usa">USA</option>
                        <option value="europe">Europe</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Nome interno da ROM
                      </span>
                      <input
                        data-testid="project-settings-internal-name"
                        value={projectSettingsDraft.internal_rom_name}
                        onInput={(event) => {
                          const internal_rom_name = event.currentTarget.value;
                          setProjectSettingsDraft((current) =>
                            current ? { ...current, internal_rom_name } : current
                          );
                        }}
                        className={`h-8 w-full rounded border bg-[#11111b] px-2 text-xs text-[#cdd6f4] ${
                          projectSettingsNameError ? "border-[#f38ba8]" : "border-[#313244]"
                        }`}
                      />
                      {projectSettingsNameError ? (
                        <span className="block text-[10px] font-semibold text-[#f38ba8]">
                          {projectSettingsNameError}
                        </span>
                      ) : null}
                    </label>

                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Video
                      </span>
                      <select
                        data-testid="project-settings-video-standard"
                        value={projectSettingsDraft.video_standard}
                        onChange={(event) => {
                          const video_standard = event.currentTarget.value;
                          setProjectSettingsDraft((current) =>
                            current ? {
                              ...current,
                              video_standard,
                              video_height: video_standard === "ntsc" && current.video_height === 240
                                ? 224 : current.video_height,
                            } : current
                          );
                        }}
                        className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2 text-xs text-[#cdd6f4]"
                      >
                        <option value="ntsc">NTSC</option>
                        <option value="pal">PAL</option>
                      </select>
                    </label>
                  </div>

                  {projectSettingsDraft.target === "megadrive" && (
                    <fieldset className="space-y-2 text-xs text-[#cdd6f4]">
                      <legend className="font-semibold">Área de vídeo · Experimental</legend>
                      <div className="grid gap-3 md:grid-cols-3">
                        <label className="space-y-1">
                          <span className="block">Largura</span>
                          <select
                            data-testid="project-settings-video-width"
                            value={projectSettingsDraft.video_width ?? 320}
                            onChange={(event) => {
                              const video_width = Number(event.currentTarget.value);
                              setProjectSettingsDraft(current => current ? { ...current, video_width } : current);
                            }}
                            className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2"
                          >
                            <option value={320}>H40 · 320 px · 80 sprites</option>
                            <option value={256}>H32 · 256 px · 64 sprites</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block">Linhas ativas</span>
                          <select data-testid="project-settings-video-height" value={projectSettingsDraft.video_height ?? 224}
                            onChange={event => {
                              const video_height = Number(event.currentTarget.value);
                              setProjectSettingsDraft(current => current ? { ...current, video_height,
                                region: video_height === 240 ? "europe" : current.region } : current);
                            }} className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2">
                            <option value={224}>224 linhas</option>
                            <option value={240} disabled={projectSettingsDraft.video_standard !== "pal"}>240 linhas · PAL Europa</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="block">Varredura</span>
                          <select data-testid="project-settings-video-interlace" value={projectSettingsDraft.video_interlace ?? 0}
                            onChange={event => {
                              const video_interlace = Number(event.currentTarget.value);
                              setProjectSettingsDraft(current => current ? { ...current, video_interlace } : current);
                            }} className="h-8 w-full rounded border border-[#313244] bg-[#11111b] px-2">
                            <option value={0}>Progressiva</option>
                            <option value={1}>Entrelaçamento 1</option>
                            <option value={2}>Entrelaçamento 2 · Tiles de 8 × 16</option>
                          </select>
                        </label>
                      </div>
                      <p className="text-[#a6adc8]">No entrelaçamento 2, novos mapas permitem pintar as 16 linhas de cada tile. Os sprites usam a arte e as animações da Cena, com as linhas duplicadas nos dois campos. Projetos C nativos controlam o VDP pelo código original.</p>
                    </fieldset>
                  )}

                  <div className="grid gap-3 rounded border border-[#313244] bg-[#11111b] p-3 md:grid-cols-[1fr_10rem_8rem]">
                    <label className="flex items-center gap-2 text-xs font-semibold text-[#cdd6f4]">
                      <input
                        data-testid="project-settings-sram-enabled"
                        type="checkbox"
                        checked={projectSettingsDraft.sram.enabled}
                        onChange={(event) => {
                          const enabled = event.currentTarget.checked;
                          setProjectSettingsDraft((current) =>
                            current
                              ? {
                                  ...current,
                                  sram: { ...current.sram, enabled },
                                }
                              : current
                          );
                        }}
                        className="h-4 w-4"
                      />
                      SRAM
                    </label>

                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Tamanho
                      </span>
                      <select
                        value={projectSettingsDraft.sram.size_bytes}
                        onChange={(event) => {
                          const size_bytes = Number(event.currentTarget.value);
                          setProjectSettingsDraft((current) =>
                            current
                              ? {
                                  ...current,
                                  sram: { ...current.sram, size_bytes },
                                }
                              : current
                          );
                        }}
                        className="h-8 w-full rounded border border-[#313244] bg-[#181825] px-2 text-xs text-[#cdd6f4]"
                      >
                        {SRAM_SIZE_OPTIONS.map((size) => (
                          <option key={size} value={size}>
                            {size / 1024} KB
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1 text-xs text-[#cdd6f4]">
                      <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#7f849c]">
                        Slots
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={9}
                        value={projectSettingsDraft.save_slots}
                        onInput={(event) => {
                          const save_slots = Number(event.currentTarget.value);
                          setProjectSettingsDraft((current) =>
                            current ? { ...current, save_slots } : current
                          );
                        }}
                        className="h-8 w-full rounded border border-[#313244] bg-[#181825] px-2 text-xs text-[#cdd6f4]"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 rounded border border-[#313244] bg-[#11111b] p-3 text-xs font-semibold text-[#cdd6f4]">
                    <input
                      type="checkbox"
                      checked={projectSettingsDraft.debug_overlay}
                      onChange={(event) => {
                        const debug_overlay = event.currentTarget.checked;
                        setProjectSettingsDraft((current) =>
                          current ? { ...current, debug_overlay } : current
                        );
                      }}
                      className="h-4 w-4"
                    />
                    Debug overlay
                  </label>

                  <div className="space-y-2">
                    {projectSettingsActiveWarnings.map((warning) => (
                      <div
                        key={warning}
                        className="rounded border border-[#f9e2af]/30 bg-[#f9e2af]/10 px-3 py-2 text-[11px] text-[#f9e2af]"
                      >
                        {warning}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded border border-[#f38ba8]/40 bg-[#f38ba8]/10 p-4 text-xs text-[#f38ba8]">
                  Configuracoes indisponiveis para o projeto ativo.
                </div>
              )}
            </div>

            {projectSettingsError ? (
              <p className="mt-3 rounded border border-[#f38ba8]/40 bg-[#f38ba8]/10 px-3 py-2 text-[11px] text-[#f38ba8]">
                {projectSettingsError}
              </p>
            ) : null}
            {projectSettingsMessage ? (
              <p className="mt-3 rounded border border-[#a6e3a1]/40 bg-[#a6e3a1]/10 px-3 py-2 text-[11px] text-[#a6e3a1]">
                {projectSettingsMessage}
              </p>
            ) : null}

            <div className="mt-4 flex justify-end gap-2 border-t border-[#313244] pt-3">
              <ToolbarButton
                label="Cancelar"
                onClick={() => {
                  setShowProjectSettings(false);
                  setProjectSettingsMessage("");
                  setProjectSettingsError("");
                }}
              />
              <ToolbarButton
                label={projectSettingsSaving ? "Salvando..." : "Salvar Configuracoes"}
                onClick={() => void handleSaveProjectSettings()}
                accent="primary"
                disabled={
                  projectSettingsSaving ||
                  projectSettingsLoading ||
                  !projectSettingsDraft ||
                  Boolean(projectSettingsNameError)
                }
              />
            </div>
          </div>
        </div>
      )}

      {showAbout && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
          <div className="flex w-80 flex-col gap-3 rounded-lg border border-[#313244] bg-[#181825] p-5 shadow-2xl">
            <h2 className="text-sm font-bold text-[#cba6f7]">RetroDev Studio</h2>
            <p className="text-xs text-[#a6adc8]">Tauri 2 · React 19 · Rust</p>
            <p className="text-[10px] text-[#45475a]">
              Plataforma desktop para desenvolvimento de jogos 16-bit.
            </p>
            <ToolbarButton label="Fechar" onClick={() => setShowAbout(false)} />
          </div>
        </div>
      )}

      <MugenCompatibilityPanel
        open={mugenPanelOpen}
        projectDir={mugenReportsProjectDir}
        reports={mugenReports}
        onClose={() => setMugenPanelOpen(false)}
      />
      {mugenReviewPath && <MugenSourceReviewPanel sourcePath={mugenReviewPath} onCancel={() => setMugenReviewPath(null)} onImport={(options) => handleImportExternalProject(options, mugenReviewPath)} />}

      {showCommandPalette && (
        <CommandPaletteDialog
          results={commandPaletteResults}
          query={commandPaletteQuery}
          shortcuts={shortcuts}
          onQueryChange={setCommandPaletteQuery}
          onExecute={executeCommandPaletteEntry}
          onClose={closeCommandPalette}
          isCommandDisabled={isCommandDisabled}
          fileStatus={searchProjectAssets && activeProjectDir
            ? !files ? "Procurando arquivos do projeto…" : files.failed ? "A busca de arquivos está indisponível." : undefined
            : undefined}
        />
      )}

      {showShortcutEditor && (
        <ShortcutEditorDialog
          shortcuts={shortcuts}
          conflicts={shortcutConflicts}
          onShortcutChange={updateShortcut}
          onResetShortcut={resetShortcut}
          onResetAll={resetAllShortcuts}
          onClose={() => setShowShortcutEditor(false)}
        />
      )}

      <CommandHint />
      <UnifiedTopBar
        appName="RetroDev Studio"
        appTagline="Workspace adaptativo para autoria, playtest e debug."
        breadcrumbs={breadcrumbItems}
        menuSections={topBarMenuSections}
        primaryContent={
          <>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Icon
                name={sms.project || activeTarget === "sms" ? "console-sms" : activeTarget === "snes" ? "console-snes" : "console-megadrive"}
                size={18}
              />
              <select
                data-testid="studio-build-target"
                aria-label="Console de compilação"
                title={sms.project ? "Receita de luta exclusiva do Master System. Use Portar para comparar destinos." : "Comparar antes de trocar o console de compilação"}
                value={sms.project ? "sms" : activeTarget}
                disabled={!activeProjectDir || !!sms.project || building || switchingTarget}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value !== "megadrive" && value !== "snes" && value !== "sms") return;
                  if (value !== activeTarget) setTargetReview({ target: value, session: projectSessionId });
                }}
                className={`h-7 shrink-0 rounded-full border px-2 text-[10px] font-bold uppercase transition-colors ${
                  activeTarget === "megadrive"
                    ? "border-[#a6e3a1]/40 bg-[#a6e3a1] text-[#1e1e2e]"
                    : "border-[#89b4fa]/40 bg-[#89b4fa] text-[#1e1e2e]"
                } disabled:cursor-not-allowed disabled:opacity-40`}
              >
                <option value="sms">{sms.project ? "SMS · receita fixa" : "SMS"}</option>
                <option value="megadrive">MD</option>
                <option value="snes">SNES</option>
              </select>
            </span>
            <ToolbarButton
              icon="playtest"
              label={building ? "Compilando…" : "Testar projeto"}
              onClick={() => void handleBuildAndRun()}
              disabled={sms.project ? !sms.canBuild : building || !activeProjectDir || liveBuildBlocked}
              accent="success"
              testId="toolbar-build-run"
              title={getShortcutTitle(
                "build.run",
                liveBuildBlocked
                  ? buildDisabledReason ?? "Build & Run"
                  : buildWarningSummary ?? "Compilar a revisão atual e iniciar sua ROM",
                shortcuts
              )}
              describedBy={liveBuildBlocked ? "build-disabled-reason" : undefined}
            />
          </>
        }
        centerContent={
          <>
            {activeScenePath && projectEntryScenePath && activeScenePath !== projectEntryScenePath ? (
              <ToolbarButton
                icon="playtest"
                label="Testar esta cena"
                onClick={() => void handleBuildAndRun({ testScene: activeScenePath })}
                disabled={sms.project ? !sms.canBuild : building || !activeProjectDir || liveBuildBlocked}
                testId="toolbar-build-run-scene"
                title={`Compila e roda começando pela entrada de '${activeScenePath}', só nesta ROM de teste. O jogo continua começando em '${projectEntryScenePath}'.`}
              />
            ) : null}
            {!transportAtGame && <div role="group" aria-label="Sessão de emulação" className="rds-command-group">
            <ToolbarButton icon="gamepad" iconOnly title={getShortcutTitle("emulator.play", "Abrir a sessão de teste atual", shortcuts)}
              label="Continuar teste"
              onClick={() => void handlePlay()}
              disabled={!emulatorLoaded || building}
            />
            {stopSessionButton}
            <ToolbarButton
              iconOnly icon={emulPaused ? "play" : "pause"}
              label={emulPaused ? "Retomar" : "Pausar"}
              testId="toolbar-emulator-pause"
              onClick={handleEmulatorPause}
              disabled={!emulatorLoaded}
            />
            </div>}
            <div role="group" aria-label="Imagens do projeto" className="rds-command-group">
            <ToolbarButton icon="camera" iconOnly
              label="Capturar cena"
              testId="toolbar-capture-rom-scene"
              onClick={() => void handleCaptureRomScene()}
              disabled={!emulatorLoaded || !activeProjectDir}
              title="Grava a tela atual do jogo (planos e sprites lidos do VDP) como cena do projeto"
            />
            <ToolbarButton icon="studio-art" iconOnly label="Imagem" testId="toolbar-add-image"
              title="Adicionar imagem: cole com Ctrl+V ou solte uma imagem/GIF na cena"
              disabled={!activeProjectDir} onClick={() => window.dispatchEvent(new Event("rds:choose-image"))} />
            </div>
            {activeProjectDir ? (
            <div data-testid="toolbar-build-status" className="relative shrink-0">
              <button type="button" popoverTarget="studio-build-details" data-testid="toolbar-build-details-open"
                className="flex h-7 cursor-pointer list-none items-center gap-1.5 rounded border border-[var(--rds-border-subtle)] px-2 text-[11px] text-[var(--rds-text-secondary)]"
                title="Status do build: validação ao vivo, avisos e fases até a ROM. Clique para detalhes."
              >
                <span
                  aria-hidden
                  className={`h-2 w-2 rounded-full ${
                    liveBuildBlocked
                      ? "bg-[#f38ba8]"
                      : buildWarningSummary || toolbarIssues.length > 0 || buildLiveIndicator?.tone === "warn"
                        ? "bg-[#fab387]"
                        : buildLiveIndicator?.tone === "info"
                          ? "bg-[#89b4fa]"
                          : "bg-[#a6e3a1]"
                  }`}
                />
                {liveBuildBlocked ? "Compilação bloqueada" : buildWarningSummary ? "Prévia com avisos" : "Verificação"}
              </button>
              <div id="studio-build-details" popover="auto" className="fixed left-4 top-24 m-0 max-h-[calc(100vh-120px)] w-[min(600px,calc(100vw-32px))] overflow-auto rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel-strong)] p-3 text-xs text-[var(--rds-text-primary)] shadow-xl">
              <div className="flex flex-wrap items-center gap-2">
            {buildLiveIndicator && (
              <span
                data-testid="build-live-state"
                className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] ${
                  buildLiveIndicator.tone === "error"
                    ? "bg-[#f38ba8]/15 text-[#f38ba8]"
                    : buildLiveIndicator.tone === "warn"
                      ? "bg-[#fab387]/15 text-[#fab387]"
                      : buildLiveIndicator.tone === "info"
                        ? "bg-[#89b4fa]/15 text-[#89b4fa]"
                        : "bg-[#a6e3a1]/15 text-[#a6e3a1]"
                }`}
                title={buildLiveIndicator.detail}
              >
                {buildLiveIndicator.label}
              </span>
            )}
            {liveBuildBlocked && buildDisabledReason && (
              <span
                id="build-disabled-reason"
                data-testid="build-disabled-reason"
                aria-live="polite"
                className="sr-only"
                title={buildDisabledReason}
              >
                {buildDisabledReason}
              </span>
            )}
            <ToolbarWarningBadge
              issues={toolbarIssues}
              onOpen={() => trackProductMetric({ kind: "diagnostics_opened" })}
            />
            {!liveBuildBlocked &&
              !buildWarningSummary &&
              !liveBuildErrorSummary &&
              liveBuildPendingSummary && (
                <span
                  data-testid="build-live-pending-summary"
                  aria-live="polite"
                  className="max-w-52 truncate text-[10px] text-[#89b4fa]"
                  title={liveBuildPendingSummary}
                >
                  Live em analise...
                </span>
              )}
            {buildLiveIndicator?.label === "DESATUAL." && (
              <>
                <span
                  data-testid="build-stale-hint"
                  className="max-w-52 truncate text-[10px] text-[#89b4fa]"
                  title="Edite a cena para acionar a revalidacao automatica ou use Revalidar agora."
                >
                  Edite a cena para revalidar
                </span>
                <ToolbarButton
                  label="Revalidar agora"
                  onClick={handleRevalidateLiveSnapshot}
                  testId="build-stale-revalidate"
                />
              </>
            )}
            <BuildPhasePanel
              active={Boolean(activeProjectDir)}
              blocked={liveBuildBlocked}
              warning={Boolean(buildWarningSummary)}
              romMasteringStatus={romMasteringStatus}
            />
              </div>
              </div>
            </div>
            ) : null}
            <ToolbarButton icon="export" label="Revisar e exportar" testId="toolbar-review" disabled={!activeProjectDir || building}
              onClick={() => setShowDelivery(true)} title="Revisar a cena, verificar a ROM e exportar (Experimental)" />
          </>
        }
        rightContent={
          <>
            {hwStatus ? (
            <div data-testid="toolbar-hardware-status" className="relative shrink-0">
              <button type="button" popoverTarget="studio-hardware-details"
                className="flex h-7 cursor-pointer list-none items-center gap-1.5 rounded border border-[var(--rds-border-subtle)] px-2 text-[11px] text-[var(--rds-text-secondary)]"
                title="Status do hardware (memória de vídeo, sprites por linha, paletas). Clique para detalhes."
              >
                <span
                  aria-hidden
                  className={`h-2 w-2 rounded-full ${
                    hwStatus.errors.length > 0 ||
                    hwStatus.scanline_sprite_peak > hwStatus.scanline_sprite_limit ||
                    hwStatus.palette_banks_used > hwStatus.palette_banks_limit
                      ? "bg-[#f38ba8]"
                      : hwStatus.warnings.length > 0
                        ? "bg-[#fab387]"
                        : "bg-[#a6e3a1]"
                  }`}
                />
                Hardware
              </button>
              <div id="studio-hardware-details" popover="auto" className="fixed left-auto right-4 top-12 m-0 max-h-[calc(100vh-80px)] max-w-[calc(100vw-32px)] overflow-auto rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel-strong)] p-3 text-xs text-[var(--rds-text-primary)] shadow-xl">
              <div className="flex flex-col gap-2">
            {hwStatus && hwStatus.vram_limit > 0 && (
              <ToolbarVramBudget
                nativeC={hwStatus.analysis_mode === "native_c"}
                used={
                  hwStatus.analysis_mode === "native_c"
                    ? (measuredVram?.available ? measuredVram.used_bytes : null)
                    : hwStatus.vram_used
                }
                limit={hwStatus.vram_limit}
                hasErrors={hwStatus.errors.length > 0}
                hasWarnings={hwStatus.warnings.length > 0}
              />
            )}
            {hwStatus && hwStatus.scanline_sprite_limit > 0 && (
              <ToolbarScanlineBudget
                peak={hwStatus.scanline_sprite_peak}
                limit={hwStatus.scanline_sprite_limit}
              />
            )}
            {hwStatus && hwStatus.palette_banks_limit > 0 && (
              <ToolbarPaletteBudget
                used={hwStatus.palette_banks_used}
                limit={hwStatus.palette_banks_limit}
              />
            )}
              </div>
              </div>
            </div>
            ) : null}
            {activeProjectDir ? <SceneSaveStatusChip /> : null}
            <ToolbarButton icon="save" iconOnly label="Salvar" testId="toolbar-save" disabled={sms.project ? sms.busy || !sms.dirty : !activeProjectDir}
              onClick={() => void handleSaveScene()} title={getShortcutTitle("scene.save", "Salvar cena ativa", shortcuts)} />
            {sceneDraftState.status === "confirmed" && sceneDraftState.savedAt && sceneDraftState.revision === sceneRevision ? (
              <span
                data-testid="scene-draft-saved-at"
                className="hidden shrink-0 text-[9px] text-[var(--rds-text-muted)] xl:inline"
                title="Rascunho local confirmado por releitura (Experimental). Arquivo salvo só muda ao usar Salvar. A confirmação não garante sobrevivência a falha do disco ou energia."
              >
                Rascunho {new Date(sceneDraftState.savedAt).toLocaleTimeString()}
              </span>
            ) : null}
            {!showProjectWizard && !focusedShell && shellPersona !== "guiado" && workspaceGuide &&
              activeWorkspace !== "artstudio" && activeWorkspace !== "retrofx" ? (
              <>
                <button type="button" popoverTarget="studio-workspace-help" data-testid="workspace-guide-open"
                  aria-label="Guia desta área" data-tool-hint="Guia desta área" className="rds-command-icon">
                  <Icon name="info-circle" size={18} />
                </button>
                <div key={workspaceMeta.id} id="studio-workspace-help" popover="auto" className="rds-guide-popover">
                  <WorkspaceGuideCard guide={workspaceGuide} />
                </div>
              </>
            ) : null}
            <StudioAppearancePicker />
            <details className="relative shrink-0">
              <summary className="cursor-pointer rounded border border-[var(--rds-border-subtle)] px-2 py-1 text-[11px] text-[var(--rds-text-secondary)]">
                Exibição: {getShellPersonaLabel(shellPersona)}
              </summary>
            <div
              data-testid="shell-persona-selector"
              role="radiogroup"
              aria-label="Modo de experiencia do shell (Experimental)"
              title="Modo de experiencia (Experimental): controla quais workspaces o rail revela. Nao altera dados do projeto."
              className="absolute right-0 top-full z-50 mt-2 flex min-w-64 flex-col gap-1 rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel-strong)] p-2 shadow-xl"
            >
              {SHELL_PERSONAS.map((persona) => (
                <button
                  key={persona}
                  type="button"
                  role="radio"
                  aria-checked={shellPersona === persona}
                  data-testid={`shell-persona-${persona}`}
                  onClick={(event) => {
                    handlePersonaSelect(persona);
                    const details = event.currentTarget.closest("details");
                    if (details) {
                      details.open = false;
                      details.querySelector("summary")?.focus();
                    }
                  }}
                  title={
                    personaSuggestion === persona
                      ? `Sugestao: seu uso recente indica o modo ${getShellPersonaLabel(persona)}.`
                      : `Modo ${getShellPersonaLabel(persona)}`
                  }
                  className={`relative w-full rounded px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    shellPersona === persona
                      ? "bg-[var(--rds-accent)] text-[var(--rds-on-accent)]"
                      : "text-[var(--rds-text-muted)] hover:text-[var(--rds-text-primary)]"
                  }`}
                >
                  {getShellPersonaLabel(persona)}
                  {personaSuggestion === persona ? (
                    <span
                      aria-hidden="true"
                      data-testid={`shell-persona-suggestion-${persona}`}
                      className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--rds-status-warning)]"
                    />
                  ) : null}
                </button>
              ))}
            </div>
            </details>
            <ToolbarButton
              iconOnly icon="dock-layout" label={focusedShell ? "Sair do modo foco" : "Focar área de trabalho"}
              onClick={toggleFocusMode}
              title={getShortcutTitle("layout.focus", "Recolher ou restaurar os painéis do editor", shortcuts)}
              testId="workspace-focus"
            />
            <ToolbarButton
              iconOnly icon="terminal" label="Console"
              onClick={toggleConsole}
              title={getShortcutTitle("console.open", "Abrir Console", shortcuts)}
            />
            {isDesktopWindow && needsInlineWindowControls && (
              <div role="group" aria-label="Controles da janela" className="flex shrink-0 items-center gap-1 border-s border-[var(--rds-border-subtle)] ps-2">
                {DESKTOP_WINDOW_ACTIONS.map((action) => (
                  <ToolbarButton key={action.id} iconOnly icon={action.icon} label={action.label}
                    testId={`toolbar-window-${action.id}`} onClick={() => void runWindowAction(action)} />
                ))}
              </div>
            )}
          </>
        }
      />

      <ImageIngress onWorkspaceSelect={handleWorkspaceSelect} onAnimate={() => changeSceneDesk("animate")} />
      <RomDropDecompile />

      {!liveBuildBlocked && buildWarningSummary ? (
        <span data-testid="build-warning-summary" className="sr-only">
          {buildWarningSummary}
        </span>
      ) : null}
      {!liveBuildBlocked && liveBuildErrorSummary ? (
        <span data-testid="build-live-error-summary" className="sr-only">
          Live com falha: {liveBuildErrorSummary}
        </span>
      ) : null}

      {pendingSceneDraft ? (
        <div
          data-testid="scene-draft-recovery"
          className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded border border-[var(--rds-status-warning)]/40 bg-[var(--rds-status-warning)]/10 px-3 py-2 text-[11px]"
        >
          <span className="font-semibold text-[var(--rds-status-warning)]">
            Rascunho local encontrado (Experimental)
          </span>
          <span className="text-[var(--rds-text-secondary)]">
            {pendingSceneDraft.scenePath} · revisão {pendingSceneDraft.revision ?? "antiga"} · {new Date(pendingSceneDraft.savedAt).toLocaleString()}.
            {pendingSceneDraft.diskConflict || sceneDraftState.status === "conflict"
              ? " O arquivo salvo diverge da base (ou a base antiga é desconhecida). Escolha qual conteúdo abrir; o rascunho será preservado."
              : " Restaurar abre uma edição pendente, com desfazer/refazer; não grava no arquivo salvo."}
          </span>
          <div className="ml-auto flex shrink-0 gap-2">
            <ToolbarButton
              label={pendingSceneDraft.diskConflict || sceneDraftState.status === "conflict" ? "Usar rascunho no editor" : "Restaurar rascunho"}
              accent="primary"
              testId="scene-draft-restore"
              onClick={() => void handleRestoreSceneDraft(Boolean(pendingSceneDraft.diskConflict || sceneDraftState.status === "conflict"))}
            />
            <ToolbarButton label="Manter arquivo salvo" testId="scene-draft-keep-disk" onClick={() => void handleKeepSavedScene()} />
            <ToolbarButton
              label="Descartar este rascunho"
              testId="scene-draft-discard"
              onClick={handleDiscardSceneDraft}
            />
          </div>
        </div>
      ) : null}

      {activeProjectDir && ["failed", "invalid", "recovery", "conflict"].includes(sceneDraftState.status) ? (
        <div data-testid="scene-draft-warning" role="alert" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded border border-[var(--rds-status-warning)]/40 px-3 py-2 text-[11px] text-[var(--rds-status-warning)]">
          <span>{sceneDraftState.message}</span>
          <ToolbarButton label={sceneDraftState.status === "invalid" ? "Reler rascunho" : "Tentar proteger novamente"}
            testId="scene-draft-retry" onClick={async () => {
              const state = useEditorStore.getState();
              if (state.sceneDraftState.status === "invalid") {
                const record = await loadSceneDraft(state.activeProjectDir);
                if (useEditorStore.getState().projectSessionId !== state.projectSessionId) return;
                if (record && sceneDraftDiffersFromActiveSource(record)) setPendingSceneDraft(record);
              }
              else await saveActiveSceneDraft(state.activeProjectDir);
            }} />
          {!pendingSceneDraft ? <ToolbarButton label="Ver rascunho preservado" testId="scene-draft-reopen" onClick={async () => {
            dismissedDraftRef.current = null;
            const context = useEditorStore.getState();
            const draft = await loadSceneDraft(context.activeProjectDir);
            if (useEditorStore.getState().projectSessionId === context.projectSessionId) setPendingSceneDraft(draft);
          }} /> : null}
          {sceneDraftState.raw ? <details className="w-full"><summary>Ver conteúdo preservado para copiar</summary>
            <textarea aria-label="Conteúdo do rascunho preservado" readOnly value={sceneDraftState.raw} className="mt-2 h-28 w-full bg-[var(--rds-surface-panel)] font-mono" />
          </details> : null}
        </div>
      ) : null}

      {lastSgdkImportSummary ? (
        <SgdkImportSummaryCard summary={lastSgdkImportSummary} />
      ) : null}

      {!showProjectWizard && shellPersona === "guiado" && activeProjectDir ? (
        <GuidedStepBar
          activeWorkspace={activeWorkspace}
          onOpenWorkspace={(workspace) => handleWorkspaceSelect(workspace)}
          onOpenPalette={() => openToolsWorkspace("palette", "editing")}
          onOpenInspector={openPropertiesWorkspace}
          onTest={() => void handleBuildAndRun()}
        />
      ) : null}
      {!showProjectWizard ? <StudioContextBar compact={compactShell} fileBreadcrumb={activeWorkspace === "explorer" ? explorerBreadcrumb : null} buildFreshness={sms.project ? sms.buildFreshness : undefined} /> : null}
      {showDelivery ? <DeliveryPanel onClose={() => setShowDelivery(false)} onBuild={() => void handleBuildAndRun()} /> : null}
      {showSceneHistory && activeProjectDir ? <SceneHistoryDialog onClose={() => setShowSceneHistory(false)} /> : null}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <WorkspaceActivityBar activeWorkspace={activeWorkspace} handleWorkspaceSelect={handleWorkspaceSelect}
          unavailable={sms.project ? sms.unavailable : undefined}
          visible={workspace => workspace.id === activeWorkspace || Boolean(sms.project) || showAllAreas || isSurfaceVisibleForPersona(workspace, shellPersona)}
          projectControls={projectPaneAvailable ? (
            <div data-project-pane className="rds-project-pane-controls">
              <button type="button" ref={projectPaneTrigger} data-testid="workspace-project-toggle"
                className="rds-dock-entry" aria-expanded={projectTemporary || (projectPinned && projectDockVisible)}
                aria-controls={projectPinned && sceneDocks ? "scene-custom-docks"
                  : projectTemporary || projectPinned ? "workspace-project-pane" : undefined}
                onClick={(event) => {
                  if (projectPinned) changeProjectPin(!projectDockVisible);
                  else if (projectTemporary) closeProjectPeek();
                  else {
                    setProjectPeek(true);
                    if (event.detail === 0) requestAnimationFrame(() => {
                      projectPaneHost.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
                    });
                  }
                }}>
                <Icon name="studio-files" size={20} /><span>Projeto e camadas</span>
              </button>
              {(projectTemporary || projectPinned) && (
                <button type="button" className="rds-project-pane-pin" aria-pressed={projectPinned}
                  data-testid="workspace-project-pin" onClick={() => changeProjectPin(!projectPinned)}>
                  <Icon name="pin" size={14} /><span>Fixar</span>
                </button>
              )}
            </div>
          ) : undefined}>
          <div className="flex shrink-0 flex-wrap justify-center gap-1 border-t border-[var(--rds-border-subtle)] p-1.5">
            {activeWorkspace === "scene" && !focusedShell && !sceneDocks && (
              <button type="button" title="Personalizar painéis do espaço de trabalho" data-testid="workspace-customize-docks"
                className="rds-dock-entry"
                onClick={customizeSceneDocks}>
                <Icon name="dock-layout" size={20} /><span>Espaço de trabalho</span>
              </button>
            )}
            {WORKSPACE_ITEMS.some((workspace) => !isSurfaceVisibleForPersona(workspace, shellPersona)) ? (
              <button type="button" aria-pressed={showAllAreas} data-testid="workspace-show-all-areas"
                onClick={() => setShowAllAreas((visible) => !visible)}
                className="w-full rounded px-1 py-1 text-[10px] font-semibold focus-visible:ring-2 focus-visible:ring-[var(--rds-focus-ring)]">
                {showAllAreas ? "Áreas do modo" : "Todas as áreas"}
              </button>
            ) : null}
            {!compactShell && !focusedShell && !sceneDocks ? (["left", "right"] as const).map((side) => {
              if (!(side === "left" ? leftAvailable : rightAvailable)) return null;
              const isProperties = propertiesLeft === (side === "left");
              if (!isProperties) return null;
              const name = activeWorkspace === "debug" ? "Ferramentas" : "Propriedades";
              const expanded = !hiddenSidePanels[side];
              const label = `${expanded ? "Recolher" : "Fixar"} ${name}`;
              return <button key={side} type="button" title={label} aria-label={label} aria-expanded={expanded} aria-controls={side}
                data-testid={`workspace-sidebar-${side}`} onClick={() => sidebarAction(side)}
                className="rounded p-1 text-[var(--rds-text-secondary)] hover:text-[var(--rds-text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--rds-focus-ring)]">
                <Icon name={expanded ? "sidebar-collapse" : "sidebar-expand"} className="h-4 w-4" />
              </button>;
            }) : null}
          </div>
        </WorkspaceActivityBar>

        {activeWorkspace === "scene" && !focusedShell && propertiesDock ? (
          <div id="workspace-properties-dock-targets" role="group" aria-label="Destino de Propriedades"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              closePropertiesDock();
            }}
            className="pointer-events-none absolute inset-x-2 top-3 z-40 ml-[88px] flex justify-between gap-2">
            {(["left", "right"] as const).map((side) => {
              const current = propertiesLeft === (side === "left");
              return <button key={side} type="button" id={`workspace-properties-dock-${side}`}
                data-properties-dock-side={side} data-current={current} aria-current={current || undefined}
                onClick={() => closePropertiesDock(side)}
                className="pointer-events-auto rounded-lg border-2 border-dashed border-[var(--rds-focus-ring)] bg-[var(--rds-surface-panel-strong)] px-3 py-2 text-xs font-semibold shadow-xl focus-visible:ring-2 focus-visible:ring-[var(--rds-focus-ring)]">
                {side === "left" ? "Encaixar à esquerda" : "Encaixar à direita"}{current ? " · atual" : ""}
              </button>;
            })}
          </div>
        ) : null}
        {sceneDocks ? (
          <SceneWorkspaceDock layout={sceneDocks} showProjectPanels={projectPinned} projectHosts={projectDockHosts}
            canvasToolsHost={canvasToolsHost} profiles={savedProfiles} onLoadProfile={restoreLayoutProfile}
            onSaveProfile={() => setLayoutNameDraft("")}
            onChange={(docks, selected) => {
              const projectTab = selected === "layers" ? "layers" : selected === "project" ? "scene" : undefined;
              const pin = (selected === "project" || selected === "layers") && docks.destinations[selected] !== "hidden";
              if (pin) closeProjectPeek();
              setSceneDesk((current) => ({
                ...current, docks,
                projectTab: projectTab ?? current.projectTab,
                projectPinned: pin || current.projectPinned,
              }));
            }}
            onReset={() => setSceneDesk((current) => ({ ...current, docks: undefined }))}
            canvas={workspaceEditor}
            panels={{
              project: null,
              layers: null,
              colors: <div className="h-full overflow-auto">{sms.project ? sms.palettes : <PaletteSummary />}</div>,
              properties: <div className="flex h-full min-h-0 flex-col">
                <div ref={setMaterialDock} className="rds-material-dock" />
                <div className="min-h-0 flex-1 overflow-hidden" ref={floating.propertiesDock} />
              </div>,
              tools: sceneDocks.destinations.tools !== "hidden" ? <div className="h-full min-h-0 overflow-auto">{toolsPanelContent}</div> : null,
              timeline: timelineContent,
            }}
          />
        ) : compactShell ? (
          <div className="flex min-w-0 flex-1">
            {projectPinned && <div className={`rds-project-pane-compact ${propertiesLeft ? "order-last" : ""}`} ref={mountProjectPane} />}
            <div data-testid="compact-workspace-shell" className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <WorkspaceTabs name="compact-shell" label="Painéis do workspace" tabs={compactTabs}
                value={compactVisiblePanel} onChange={setCompactPanel} />
              {(["canvas", "inspector"] as const).map((panel) => (
                <div key={panel} id={`compact-shell-panel-${panel}`} role="tabpanel"
                  aria-labelledby={`compact-shell-tab-${panel}`} hidden={compactVisiblePanel !== panel}
                  className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  {panel === "canvas" ? workspacePanelContent : inspectorPanelContent}
                </div>
              ))}
            </div>
          </div>
        ) : (
        <Group
          id="retrodev-layout"
          orientation="horizontal"
          groupRef={panelGroupRef}
          elementRef={panelGroupElement}
          defaultLayout={workspaceDefaultLayout}
          className="min-w-0 flex flex-1 overflow-hidden"
          onPointerDownCapture={(event) => {
            if (event.target instanceof Element && event.target.closest("[data-separator]")?.closest("[data-group]") === event.currentTarget) {
              draggedLayoutRef.current = layoutRevision;
            }
          }}
          onLayoutChanged={(layout) => {
            updateHiddenSidePanels(layout);
            if (!focusedShell && settledLayoutRef.current === layoutRevision && draggedLayoutRef.current === layoutRevision) {
              draggedLayoutRef.current = null;
              const next = { left: layout.left ?? 0, center: layout.center ?? 100, right: layout.right ?? 0 };
              rememberLayout(layoutWithProjectWidth(next));
            }
          }}
        >
          {renderSidePanel("left")}
          <LayoutSplitter key="divider-left" id="workspace-divider-left" disabled={focusedShell || !leftAvailable}
            onResizeIntent={(intent) => sidebarAction("left", intent)} />
          <Panel id="center" key="center" minSize="20%" className="overflow-hidden">
            {workspacePanelContent}
          </Panel>
          <LayoutSplitter key="divider-right" id="workspace-divider-right" disabled={focusedShell || !rightAvailable}
            onResizeIntent={(intent) => sidebarAction("right", intent)} />
          {renderSidePanel("right")}
        </Group>
        )}
        {projectTemporary && <div className="rds-project-pane-peek" data-side={projectSide}
          data-project-pane ref={mountProjectPane} />}
      </div>

      <ProductionStatusBar
        buildStatus={sms.project ? sms.busy ? "em andamento" : sms.currentCartridge ? "ROM compilada" : "pronto para compilar" : buildStatus}
        importStatus={sms.project ? "Master System · SDCC" : importStatus}
        emulationStatus={sms.project && sms.session?.source.kind === "emulicious" ? "Emulicious" : emulationStatus}
        hardwareSummary={sms.project ? "Master System · 256 × 192 · 2 paletas" : hardwareSummary}
        lastMessage={sms.project ? sms.error || sms.status : lastConsoleMessage}
        onOpenDetails={() => {
          if (!consoleVisible) {
            toggleConsole();
          }
        }}
      />
      <Console variant="drawer" />
    </div>
  );
}

/** Truthful save indicator: reflects persistActiveScene outcomes and unsaved revisions. */
const sceneRevisionLog: { revision: number; at: number; stack: string[] }[] = [];
useEditorStore.subscribe((state, previous) => {
  if (state.sceneRevision !== previous.sceneRevision) {
    sceneRevisionLog.push({
      revision: state.sceneRevision,
      at: Date.now(),
      stack: (new Error().stack ?? "").split("\n").slice(2, 12),
    });
    if (sceneRevisionLog.length > 20) sceneRevisionLog.shift();
  }
});

function SceneSaveStatusChip() {
  const saveState = useEditorStore((state) => state.sceneSaveState);
  const draftState = useEditorStore((state) => state.sceneDraftState);
  const sceneRevision = useEditorStore((state) => state.sceneRevision);
  const status =
    saveState.status === "saving"
      ? "saving"
      : saveState.status === "failed"
        ? "failed"
        : saveState.status === "saved" && saveState.revision === sceneRevision
          ? "saved"
          : saveState.status === "idle" && sceneRevision === 0
            ? "idle"
            : "dirty";
  const label = {
    saving: "Salvando…",
    saved: "Salvo",
    failed: "Falha ao salvar",
    dirty: draftState.status === "confirmed" && draftState.revision === sceneRevision
      ? "Rascunho confirmado" : "Alterações só no editor",
    idle: "Sem alterações",
  }[status];
  const tone = {
    saving: "text-[#89b4fa] border-[#89b4fa]/40",
    saved: "text-[#a6e3a1] border-[#a6e3a1]/40",
    failed: "text-[#f38ba8] border-[#f38ba8]/60",
    dirty: "text-[#f9e2af] border-[#f9e2af]/40",
    idle: "text-[var(--rds-text-muted)] border-[#313244]",
  }[status];
  return (
    <span
      data-testid="scene-save-status"
      data-status={status}
      data-revision={sceneRevision}
      data-saved-revision={saveState.revision ?? ""}
      data-draft-status={draftState.status}
      data-draft-revision={draftState.revision ?? ""}
      role="status"
      aria-live="polite"
      title={status === "failed" ? `Falha ao salvar: ${saveState.message ?? "erro desconhecido"}. As alterações continuam no editor.`
        : status === "dirty" ? `${label}. O rascunho aguarda até ${SCENE_DRAFT_DELAY_MS / 1000} segundos sem edição e confirmação por releitura. Antes disso pode haver perda; não garante recuperação após falha de energia/disco. Use Salvar para gravar o arquivo.` : label}
      className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold ${tone}`}
    >
      {label}
    </span>
  );
}

type GuidedStepId = "cenario" | "personagem" | "regras" | "sons" | "testar";

/**
 * Guided path over the existing workspaces (no parallel UI or project model): each step
 * opens the canonical surface with the relevant entity selected.
 */
function GuidedStepBar({
  activeWorkspace,
  onOpenWorkspace,
  onOpenPalette,
  onOpenInspector,
  onTest,
}: {
  activeWorkspace: string;
  onOpenWorkspace: (workspace: "scene" | "logic") => void;
  onOpenPalette: () => void;
  onOpenInspector: () => void;
  onTest: () => void;
}) {
  const scene = useEditorStore((state) => state.activeScene);
  const selectedEntityId = useEditorStore((state) => state.selectedEntityId);
  const target = useEditorStore(s => s.activeTarget);
  const view = useCodeFocusStore(s => s.logicView);
  const [guide, setGuide] = useState(false);
  const [checked, setChecked] = useState<string | null>(null);
  const selected = scene?.entities.find(e => e.entity_id === selectedEntityId);
  const logic = selected?.components.logic;
  const right = useMemo(() => {
    if (!selectedEntityId || logic?.graph_ref) return null;
    const graph = deserializeNodeGraph(logic?.graph);
    for (const rule of summarizeRules(graph)) {
      const {steps,reason} = inspectRule(graph,rule);
      if (!reason && steps.length===3 && steps[1].type==="input_held" && steps[1].params.button==="BUTTON_RIGHT"
        && steps[2].type==="sprite_move" && steps[2].params.target===selectedEntityId && steps[2].params.dy===0
        && Number(steps[2].params.dx)>0) return steps[2];
    }
    return null;
  },[logic,selectedEntityId]);
  const scenePath = useEditorStore(s => s.activeScenePath);
  const project = useEditorStore(s => s.activeProjectDir);
  const key = logicSelectionKey(project,scenePath,selectedEntityId);
  const openRules = () => {
    const state = useEditorStore.getState();
    const focus = useCodeFocusStore.getState();
    focus.setLogicView("blocks");
    if (right) focus.requestNode({ key, nodeId: right.id });
    if (activeWorkspace !== "logic") state.openStudioEditor({focus:{task:"actions",entityId:selectedEntityId}});
  };
  const back = () => {
    const state = useEditorStore.getState();
    if (state.studio.returnStack.slice(-1)[0]?.workspace === "scene" && state.returnToStudioOrigin().ok) return;
    onOpenWorkspace("scene");
  };
  const changed = right?.params.dx === 3;
  const reviewed = changed && checked === key && view === "nodes";
  const instruction = !selected ? "Selecione um personagem na cena" :
    reviewed ? activeWorkspace==="scene" ? "Testar projeto" : "Voltar à cena" :
    activeWorkspace!=="logic" || view!=="blocks" ? right ? "Abrir Andar à direita" : "Abrir Blocos" :
    !right ? "Monte uma regra ou abra um trecho avançado em Nós" :
    changed ? "Conferir em Nós" : "Altere o deslocamento X para 3 px/quadro";
  const advance = () => {
    if (!selected) {onOpenWorkspace("scene");return;}
    if (reviewed) {if(activeWorkspace==="scene") onTest(); else back();return;}
    if (activeWorkspace!=="logic" || view!=="blocks") {openRules();return;}
    if (!right) {useCodeFocusStore.getState().setLogicView("nodes");return;}
    const input = document.querySelector<HTMLInputElement>(`[data-blocks] [data-testid="block-edit-${CSS.escape(right.id)}-dx"]`);
    if (!input) {
      useCodeFocusStore.getState().requestNode({ key, nodeId: right.id });
      return;
    }
    if (changed && input.value === "3") {
      setChecked(key);
      document.querySelector<HTMLButtonElement>(`[data-blocks] [data-reveal-node="${CSS.escape(right.id)}"]`)?.click();
      return;
    }
    input?.focus();
    input?.select();
  };
  const [lastStep, setLastStep] = useState<GuidedStepId | null>(null);
  const entities = scene?.entities ?? [];
  const tilemapId = entities.find((entity) => entity.components.tilemap)?.entity_id ?? null;
  const playerId =
    entities.find((entity) => entity.components.input)?.entity_id ??
    entities.find((entity) => entity.components.physics)?.entity_id ??
    null;
  const select = (entityId: string | null) => {
    if (entityId) useEditorStore.getState().setSelectedEntityId(entityId);
  };
  const steps: { id: GuidedStepId; icon: IconName; label: string; hint: string; run: () => void }[] = [
    {
      id: "cenario",
      icon: "studio-scene",
      label: "Cenário",
      hint: "Pintar tiles e ajustar a colisão do mapa",
      run: () => {
        onOpenWorkspace("scene");
        select(tilemapId);
        if (tilemapId) {
          // Same path as the Hierarchy "Editar" action on a tilemap.
          const store = useEditorStore.getState();
          store.setActiveViewportTab("scene");
          store.setActiveTilemapId(tilemapId);
          store.setEditorMode("paint");
          const brush = buildTilemapAuthoringBrush(entities.find((entity) => entity.entity_id === tilemapId) ?? null);
          if (brush) store.setActiveBrush(brush);
          onOpenPalette();
        }
      },
    },
    {
      id: "personagem",
      icon: "studio-art",
      label: "Personagem",
      hint: "Posição, sprite e animações do jogador",
      run: () => {
        onOpenWorkspace("scene");
        useEditorStore.getState().setEditorMode("select");
        select(playerId);
        onOpenInspector();
      },
    },
    {
      id: "regras",
      icon: "studio-logic",
      label: "Regras",
      hint: "Quando → Se → Fazer, passagens e condições de vitória",
      run: () => {
        openRules();
      },
    },
    {
      id: "sons",
      icon: "music",
      label: "Sons",
      hint: "Associar efeitos sonoros aos eventos",
      run: () => {
        if (!selectedEntityId) select(playerId);
        onOpenWorkspace("logic");
        window.setTimeout(() => document.querySelector("[data-testid='nodegraph-sounds']")?.scrollIntoView({ block: "center" }), 50);
      },
    },
    { id: "testar", icon: "studio-game", label: "Testar", hint: "Compilar e jogar pelo teclado (setas; botoes e teclas em Regras)", run: onTest },
  ];
  const current: GuidedStepId | null =
    lastStep === "sons" && activeWorkspace === "logic"
      ? "sons"
      : activeWorkspace === "logic"
        ? "regras"
        : activeWorkspace === "game"
          ? "testar"
          : activeWorkspace === "scene"
            ? selectedEntityId && selectedEntityId === playerId
              ? "personagem"
              : "cenario"
            : null;
  return (
    <nav aria-label="Etapas do modo guiado" data-testid="guided-steps" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#313244] bg-[#0b1020] px-3 py-1.5">
      <button className="rounded border border-[#89b4fa] px-2 py-1 text-xs text-[#89b4fa]" onClick={()=>setGuide(!guide)}>{guide?"Sair do guia":"Guia de movimento"}</button>
      {guide && <button aria-live="polite" className="rounded border-2 border-[#f9e2af] px-2 py-1 text-xs text-[#f9e2af]" onClick={advance}>{instruction}</button>}
      {steps.filter(step=>step.id!=="sons" || target!=="sms").map((step, index) => (
        <button
          key={step.id}
          type="button"
          data-testid={`guided-step-${step.id}`}
          aria-current={current === step.id ? "step" : undefined}
          title={step.hint}
          onClick={() => {
            setLastStep(step.id);
            step.run();
          }}
          className={`inline-flex items-center gap-2 rounded-md border px-3 py-1 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#89b4fa] ${
            current === step.id
              ? "border-[#89b4fa] bg-[#89b4fa]/15 text-[#cdd6f4]"
              : "border-[#313244] text-[#a6adc8] hover:border-[#89b4fa] hover:text-[#cdd6f4]"
          }`}
        >
          <Icon name={step.icon} size={21} /> {index + 1}. {step.label}
        </button>
      ))}
      <span className="ml-auto text-[11px] text-[#7f849c]">{steps.find((step) => step.id === current)?.hint ?? "Escolha uma etapa"}</span>
    </nav>
  );
}
