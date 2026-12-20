import { UNDO_STACK_LIMIT, useEditorStore } from "../../core/store/editorStore";
import { revertLastFileOperation } from "../../core/projectFileOps";
import { getEntityDisplayName } from "../../core/entityDisplay";
import { buildScopeIssue, describeBuildFreshness, type BuildFreshness } from "../../core/buildFreshness";
import { requestCameraConfiguration } from "../../core/cameraWorkflow";
import { STUDIO_TASK_LABEL, effectiveStudioTask, type StudioTask } from "../../core/studioContext";
import Icon from "./Icon";

type FlowEntity = { components: { sprite?: unknown; hud?: unknown; camera?: unknown } };

/** Os destinos do fluxo de trabalho para o objeto selecionado, na ordem Cena → Arte → Lógica. */
const FLOW_STEPS: { task: StudioTask; testId: string; label: string; hint: string; when: (e: FlowEntity) => boolean }[] = [
  { task: "scene", testId: "scene", label: "Cena", hint: "Ver o objeto na cena, posicionar e conferir o resultado", when: () => true },
  {
    task: "character",
    testId: "character",
    label: "Arte e animação",
    hint: "Editar o sprite, os quadros e as animações deste objeto",
    when: (e) => Boolean(e.components.sprite),
  },
  { task: "actions", testId: "actions", label: "Lógica", hint: "Editar o comportamento em Blocos ou Nós", when: () => true },
  { task: "interface", testId: "interface", label: "Interface", hint: "Editar este texto de HUD", when: (e) => Boolean(e.components.hud) },
];

/**
 * Faixa de contexto compartilhado (Experimental): mostra o que está em foco na tarefa atual e
 * oferece retorno à origem com seleção e câmera preservadas. Some quando não há nada a mostrar.
 */
export function StudioContextBar({ compact = false, buildFreshness, fileBreadcrumb }: {
  compact?: boolean;
  buildFreshness?: BuildFreshness;
  fileBreadcrumb?: string | null;
} = {}) {
  const studio = useEditorStore((state) => state.studio);
  const activeWorkspace = useEditorStore((state) => state.activeWorkspace);
  const activeScene = useEditorStore((state) => state.activeScene);
  const selectedEntityId = useEditorStore((state) => state.selectedEntityId);
  const openStudioEditor = useEditorStore((state) => state.openStudioEditor);
  const returnToStudioOrigin = useEditorStore((state) => state.returnToStudioOrigin);
  const logMessage = useEditorStore((state) => state.logMessage);
  const lastFileBackup = useEditorStore((state) => state.lastFileBackup);
  const undoDepth = useEditorStore((state) => state.undoStack.length);
  const artifact = useEditorStore((state) => state.lastBuildArtifact);
  const mappedRomSha = useEditorStore((state) => state.lastBuildSourceMap?.artifact.sha256 ?? null);
  const nativeCodeRevision = useEditorStore((state) => state.nativeCodeRevision);
  const scopeIssue = useEditorStore(buildScopeIssue);
  const workspaceBuild = describeBuildFreshness({
    scopeIssue,
    sceneRevision: useEditorStore((state) => state.sceneRevision),
    lastBuildSceneRevision: useEditorStore((state) => state.lastBuildSceneRevision),
    builtRomSha256: artifact?.sha256 ?? mappedRomSha,
    runningRomSha256: useEditorStore((state) => state.emulatorRomIdentity?.sha256 ?? null),
    testedBuild: useEditorStore((state) => state.lastBuildTest),
    nativeCode: artifact?.nativeCodeRevision != null ? { revision: nativeCodeRevision, builtRevision: artifact.nativeCodeRevision } : null,
  });
  const freshness = buildFreshness ?? workspaceBuild;

  const origin = studio.returnStack[studio.returnStack.length - 1] ?? null;
  const task = effectiveStudioTask(activeWorkspace, studio.focus.task);
  const focus = studio.focus;
  const entity = selectedEntityId
    ? activeScene?.entities.find((candidate) => candidate.entity_id === selectedEntityId) ?? null
    : null;

  if (!scopeIssue && !origin && !entity && !fileBreadcrumb && !lastFileBackup && undoDepth < UNDO_STACK_LIMIT) {
    return null;
  }

  const crumbs = task === "files" ? [STUDIO_TASK_LABEL[task], fileBreadcrumb].filter(Boolean) : [
    STUDIO_TASK_LABEL[task],
    entity ? getEntityDisplayName(entity) : null,
    entity?.entity_id === focus.entityId ? focus.animation : null,
    entity?.entity_id === focus.entityId && focus.occurrenceId ? `Ocorrência ${focus.occurrenceId}` : null,
    entity?.entity_id === focus.entityId && focus.eventId ? `Evento ${focus.eventId}` : null,
  ].filter((value): value is string => Boolean(value));

  function handleReturn() {
    const result = returnToStudioOrigin();
    if (!result.ok) {
      logMessage("warn", `[Studio] ${result.reason}`);
      return;
    }
    if (result.droppedEntity) {
      logMessage("warn", "[Studio] A entidade de origem não existe mais; seleção de origem descartada.");
    }
  }

  return (
    <nav
      aria-label="Contexto do Studio"
      data-testid="studio-context-bar"
      data-task={task}
      data-entity-id={selectedEntityId ?? ""}
      data-animation={focus.animation ?? ""}
      data-occurrence-id={focus.occurrenceId ?? ""}
      data-return-depth={studio.returnStack.length}
      className={`flex min-h-[30px] items-center gap-2 border-b border-[#27272a] bg-[#0b1120] px-3 py-1 text-[11px] text-[#cbd5e1] ${compact ? "flex-nowrap overflow-x-auto" : "flex-wrap"}`}
    >
      <span className="rounded bg-[#1e293b] px-1.5 py-0.5 text-[9px] font-semibold uppercase text-[#94a3b8]">
        Experimental
      </span>
      <ol className="flex min-w-0 flex-1 items-center gap-1 truncate" data-testid="studio-context-crumbs">
        {crumbs.map((crumb, index) => (
          <li key={`${index}-${crumb}`} className="flex items-center gap-1 truncate">
            {index > 0 ? <span aria-hidden="true">›</span> : null}
            <span className={index === crumbs.length - 1 ? "font-semibold text-[#cdd6f4]" : undefined}>{crumb}</span>
          </li>
        ))}
      </ol>
      {entity && task !== "pixels" && task !== "files" ? (
        <div
          role="group"
          aria-label={`Trabalhar em ${getEntityDisplayName(entity)}`}
          data-testid="studio-flow"
          className={`flex items-center overflow-hidden rounded-md border border-[#334155] ${compact ? "shrink-0" : ""}`}
        >
          {FLOW_STEPS.filter((step) => step.when(entity)).map((step) => {
            const current = task === step.task;
            return (
              <button
                key={step.task}
                type="button"
                data-studio-command={step.task === "interface" ? "hud" : undefined} data-testid={`studio-open-${step.testId}`}
                aria-current={current ? "page" : undefined}
                disabled={current}
                title={current ? "Esta área já está aberta." : step.hint}
                onClick={() => openStudioEditor({ focus: { task: step.task, entityId: entity.entity_id } })}
                className={`border-l border-[#334155] px-2 py-1 first:border-l-0 ${
                  current ? "bg-[#1e3a5f] font-semibold text-white" : "text-[#93c5fd] hover:bg-[#1e293b]"
                }`}
              >
                {step.label}
              </button>
            );
          })}
          {entity.components.camera ? (
            <button
              type="button"
              data-studio-command="camera" data-testid="studio-open-camera"
              title="Editar padrão, alvo, enquadramento, limites e suavidade desta câmera"
              onClick={() => {
                if (task !== "scene") openStudioEditor({ focus: { task: "scene", entityId: entity.entity_id } });
                // The Scene toolbar mounts the configurator; wait one frame after switching.
                window.requestAnimationFrame(() => {
                  if (!requestCameraConfiguration(entity.entity_id)) logMessage("warn", "[Câmera] Abra a Cena para configurar esta câmera.");
                });
              }}
              className="border-l border-[#334155] px-2 py-1 font-semibold text-[#f9e2af] hover:bg-[#1e293b]"
            >
              Configurar câmera
            </button>
          ) : null}
        </div>
      ) : null}
      {undoDepth >= UNDO_STACK_LIMIT ? (
        <span data-testid="studio-history-limit" className="whitespace-nowrap text-[10px] text-[#fbbf24]" title="O desfazer guarda os últimos passos; os mais antigos foram descartados">
          Desfazer: últimos {UNDO_STACK_LIMIT} passos
        </span>
      ) : null}
      {lastFileBackup ? (
        <button
          type="button"
          data-testid="studio-revert-file-op"
          title={`Restaura os arquivos de antes de: ${lastFileBackup.reason}`}
          onClick={() => void revertLastFileOperation()}
          className="rounded border border-[#fbbf24]/60 px-2 py-0.5 text-[10px] text-[#fbbf24]"
        >
          Reverter: {lastFileBackup.reason}
        </button>
      ) : null}
      <span
        data-testid="studio-build-freshness"
        data-kind={freshness.kind}
        title="Estado da última mudança em relação à ROM"
        className={`inline-flex items-center gap-1 text-[10px] ${compact ? "shrink-0 whitespace-nowrap" : ""} ${freshness.kind === "confirmed" || freshness.kind === "tested" ? "text-[#a6e3a1]" : "text-[#fbbf24]"}`}
      >
        <Icon name={freshness.kind === "confirmed" ? "check-circle" : "clock"} size={12} />
        {freshness.label}
      </span>
      {origin ? (
        <button
          type="button"
          data-testid="studio-return-origin"
          title={`${origin.label}: restaura a seleção e a câmera de onde você saiu`}
          onClick={handleReturn}
          className="min-h-6 rounded border border-[#334155] px-2 py-0.5 text-[11px] text-[#93c5fd] hover:bg-[#1e293b] focus:outline focus:outline-2 focus:outline-[#60a5fa]"
        >
          ← {origin.workspace === "scene" && activeWorkspace === "logic" ? "Voltar à cena" : origin.label}
        </button>
      ) : null}
    </nav>
  );
}
