import type { ReactNode } from "react";
import Icon, { type IconName } from "./Icon";
import { SURFACE_REGISTRY, getSurfaceBadge, type ShellPersona } from "../../core/surfaceRegistry";
import type { EditorWorkspace } from "../../core/store/editorStore";

type WorkspaceGroupId = "core" | "authoring" | "advanced";
/**
 * Itens do rail derivados do Surface Registry (fonte unica das superficies
 * de workspace): rotulo, dominio, badge de maturidade e persona minima vem
 * de `src/core/surfaceRegistry.ts`.
 */
export const WORKSPACE_ITEMS: {
  id: EditorWorkspace;
  label: string;
  icon: IconName;
  description: string;
  group: WorkspaceGroupId;
  badge?: string;
  minPersona: ShellPersona;
}[] = SURFACE_REGISTRY.map((surface) => ({
  id: surface.id,
  label: surface.id === "scene" ? "Construir" : surface.label,
  icon: surface.icon,
  description: surface.description,
  group: surface.domain,
  badge: getSurfaceBadge(surface),
  minPersona: surface.minPersona,
}));

const WORKSPACE_GROUPS: {
  id: WorkspaceGroupId;
  label: string;
}[] = [
  { id: "core", label: "Projeto" },
  { id: "authoring", label: "Autoria" },
  { id: "advanced", label: "Avançado" },
];

function WorkspaceRailButton({
  icon,
  label,
  active,
  disabled,
  title,
  onClick,
  badge,
  testId,
  workspace,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  workspace: EditorWorkspace;
  badge?: string;
  testId?: string;
}) {
  const control = (
    <button
      type="button"
      aria-label={`${label}: ${title}`}
      aria-current={active ? "page" : undefined}
      title={title}
      disabled={disabled}
      data-testid={testId}
      onClick={onClick}
      data-workspace={workspace}
      className="rds-workspace-button"
    >
      <span aria-hidden="true" className="rds-workspace-icon">
        <Icon name={icon} size={32} />
      </span>
      <span className="rds-workspace-label">{label}</span>
      {badge ? (
        <span
          aria-hidden="true"
          className="rounded border border-[#fab387]/35 bg-[#fab387]/10 px-1 py-px text-[9px] font-semibold uppercase tracking-[0.1em] text-[#fab387]"
        >
          {badge}
        </span>
      ) : null}
    </button>
  );
  return disabled ? <span tabIndex={0} title={title} aria-label={label + ". " + title}>{control}</span> : control;
}

export default function WorkspaceActivityBar({ activeWorkspace, handleWorkspaceSelect, visible = () => true, unavailable, projectControls, children }: {
  activeWorkspace: EditorWorkspace;
  handleWorkspaceSelect: (id: EditorWorkspace) => void;
  visible?: (surface: typeof WORKSPACE_ITEMS[number]) => boolean;
  unavailable?: (id: EditorWorkspace) => string | undefined;
  projectControls?: ReactNode;
  children?: ReactNode;
}) {
  return (
        <aside
          data-testid="workspace-activity-bar"
          aria-label="Áreas do projeto"
          className="flex w-[88px] shrink-0 flex-col border-r border-[var(--rds-border-subtle)] bg-[var(--rds-surface-base)]"
        >
          {projectControls}
          <div className="flex flex-1 flex-col gap-3.5 overflow-x-hidden overflow-y-auto px-1.5 py-3">
            {WORKSPACE_GROUPS.map((group) => {
              const groupItems = WORKSPACE_ITEMS.filter(
                (workspace) =>
                  workspace.group === group.id &&
                  visible(workspace)
              );
              if (groupItems.length === 0) {
                return null;
              }
              return (
                <div
                  key={group.id}
                  data-testid={`workspace-rail-group-${group.id}`}
                  className="shrink-0 overflow-hidden rounded-2xl border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel-strong)] px-1 py-1.5"
                >
                  <p
                    className="truncate px-1 text-center text-[9px] font-semibold uppercase tracking-[0.08em] text-[var(--rds-text-muted)]"
                    title={group.label}
                  >
                    {group.label}
                  </p>
                  <div className="mt-1 flex flex-col items-center gap-2.5">
                    {groupItems.map((workspace) => (
                      <WorkspaceRailButton
                        key={workspace.id}
                        icon={workspace.icon}
                        label={workspace.label}
                        active={activeWorkspace === workspace.id}
                        title={unavailable?.(workspace.id) || workspace.description}
                        disabled={Boolean(unavailable?.(workspace.id))}
                        workspace={workspace.id}
                        badge={workspace.badge}
                        testId={`workspace-rail-${workspace.id}`}
                        onClick={() => handleWorkspaceSelect(workspace.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {children}
        </aside>
  );
}
