import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import Icon, { type IconName } from "./Icon";
import WorkspaceTabs from "./WorkspaceTabs";
import {
  moveSceneDockPanel,
  SCENE_DOCK_EDGES,
  SCENE_DOCK_PANELS,
  type SceneDockEdge,
  type SceneDockPanel,
  type SceneDockPosition,
  type SceneDockPreferences,
  type SceneDockTarget,
  type WorkspaceLayoutSnapshot,
} from "../../core/workspaceLayout";

const PANELS: Record<SceneDockPanel, [string, IconName]> = {
  project: ["Projeto", "studio-files"],
  layers: ["Camadas", "layers"],
  "canvas-tools": ["Ferramentas da Cena", "brush"],
  tools: ["Ferramentas", "studio-debug"],
  colors: ["Cores", "palette"],
  properties: ["Propriedades", "settings"],
  timeline: ["Timeline", "film"],
};
const TARGETS: Record<SceneDockTarget, string> = {
  left: "Esquerda", right: "Direita", top: "Acima", bottom: "Abaixo",
  floating: "Flutuante", hidden: "Oculto", inline: "Ao lado do Canvas",
};
type DockGesture = { id: number; panel: SceneDockPanel; x: number; y: number; moved: boolean };

function PanelHost({ host }: { host: HTMLElement }) {
  const mount = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(host);
  }, [host]);
  return <div ref={mount} className="rds-dock-content" />;
}

export default function SceneWorkspaceDock({ layout, onChange, onReset, canvas, panels, showProjectPanels = true, projectHosts, canvasToolsHost, profiles = [], onSaveProfile, onLoadProfile }: {
  layout: SceneDockPreferences;
  onChange: (layout: SceneDockPreferences, selected?: SceneDockPanel) => void;
  onReset: () => void;
  canvas: ReactNode;
  panels: Partial<Record<SceneDockPanel, ReactNode>>;
  profiles?: WorkspaceLayoutSnapshot[];
  onSaveProfile?: () => void;
  onLoadProfile?: (profile: WorkspaceLayoutSnapshot) => void;
  canvasToolsHost?: HTMLElement;
  showProjectPanels?: boolean;
  projectHosts?: Record<"project" | "layers", HTMLElement>;
}) {
  const visiblePanels = SCENE_DOCK_PANELS.filter((panel) => showProjectPanels || (panel !== "project" && panel !== "layers"));
  const [hosts] = useState(() => {
    const result = {} as Record<SceneDockPanel, HTMLElement>;
    for (const panel of SCENE_DOCK_PANELS) {
      result[panel] = document.createElement("div");
      result[panel].className = "h-full min-h-0";
    }
    return result;
  });
  const [dragging, setDragging] = useState<SceneDockPanel | null>(null);
  const [hover, setHover] = useState<SceneDockTarget | null>(null);
  const [moving, setMoving] = useState<{ panel: SceneDockPanel; point: SceneDockPosition } | null>(null);
  const floatingDrag = useRef<{ panel: SceneDockPanel; id: number; x: number; y: number; point: SceneDockPosition } | null>(null);
  const movingPoint = useRef<SceneDockPosition | null>(null);
  const [front, setFront] = useState<SceneDockPanel | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  const gesture = useRef<DockGesture | null>(null);
  const suppressClick = useRef<HTMLButtonElement | null>(null);

  function hostFor(panel: SceneDockPanel) {
    if (panel === "canvas-tools" && canvasToolsHost) return canvasToolsHost;
    return projectHosts && (panel === "project" || panel === "layers") ? projectHosts[panel] : hosts[panel];
  }

  function dropTarget(x: number, y: number): SceneDockTarget | undefined {
    const destination = document.elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-rds-dock-drop]")?.dataset.rdsDockDrop;
    return destination && destination !== "inline" && Object.prototype.hasOwnProperty.call(TARGETS, destination)
      ? destination as SceneDockTarget : undefined;
  }

  function finishDrag() {
    gesture.current = null;
    setDragging(null);
    setHover(null);
  }

  function dragProps(panel: SceneDockPanel) {
    return {
      "data-dock-handle": true,
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0 || gesture.current) return;
        gesture.current = { id: event.pointerId, panel, x: event.clientX, y: event.clientY, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const current = gesture.current;
        if (!current || current.id !== event.pointerId) return;
        if (!current.moved) {
          if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 7) return;
          current.moved = true;
          setDragging(panel);
        }
        setHover(dropTarget(event.clientX, event.clientY) ?? null);
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const current = gesture.current;
        if (!current || current.id !== event.pointerId) return;
        finishDrag();
        if (!current.moved) return;
        suppressClick.current = event.currentTarget;
        window.setTimeout(() => { suppressClick.current = null; }, 0);
        const target = dropTarget(event.clientX, event.clientY);
        if (!target) return;
        let next = moveSceneDockPanel(layout, panel, target);
        if (target === "floating") {
          const bounds = grid.current?.getBoundingClientRect();
          if (bounds) {
            const point = {
              x: Math.max(0, Math.min(bounds.width - 140, event.clientX - bounds.left - 35)),
              y: Math.max(0, Math.min(bounds.height - 72, event.clientY - bounds.top - 16)),
            };
            next = { ...next, floatingPositions: { ...next.floatingPositions, [panel]: point } };
          }
          setFront(panel);
        }
        onChange(next, panel);
      },
      onLostPointerCapture: finishDrag,
      onPointerCancel: finishDrag,
    };
  }

  function renderEdge(edge: SceneDockEdge) {
    const members = visiblePanels.filter((panel) => layout.destinations[panel] === edge);
    if (!members.length) return null;
    const active = members.find((panel) => panel === layout.active[edge]) ?? members[0];
    const collapsed = layout.collapsed.includes(edge);
    const name = `rds-scene-dock-${edge}`;
    return <section key={edge} className="rds-dock-group" data-edge={edge} data-collapsed={collapsed} data-timeline={active === "timeline"}
      style={layout.edgeSizes?.[edge] && !collapsed ? { "--rds-dock-size": `${layout.edgeSizes[edge]}px` } as CSSProperties : undefined}
      data-drop-active={Boolean(dragging && hover === edge)}
      aria-label={`Painéis · ${TARGETS[edge]}`} data-rds-dock-drop={edge}>
      <div className="rds-dock-heading">
        <button type="button" className="rds-dock-icon-button" aria-expanded={!collapsed}
          aria-label={`${collapsed ? "Expandir" : "Recolher"} painéis · ${TARGETS[edge]}`}
          title={collapsed ? "Expandir painéis" : "Recolher para ícones"}
          onClick={() => onChange({ ...layout, collapsed: collapsed ? layout.collapsed.filter((key) => key !== edge) : [...layout.collapsed, edge] })}>
          <Icon name={collapsed ? "dock-expand" : "dock-collapse"} size={16} />
        </button>
        {collapsed ? members.map((panel) => <button key={panel} type="button" className="rds-dock-icon-button"
          aria-label={`Abrir ${PANELS[panel][0]}`} title={PANELS[panel][0]} {...dragProps(panel)}
          onClick={() => onChange(moveSceneDockPanel(layout, panel, edge), panel)}><Icon name={PANELS[panel][1]} size={19} /></button>)
          : <WorkspaceTabs name={name} label={`Abas · ${TARGETS[edge]}`}
            tabs={members.map((panel) => [panel, PANELS[panel][0]])} value={active}
            onChange={(panel) => onChange(moveSceneDockPanel(layout, panel, edge), panel)}
            tabProps={(panel) => dragProps(panel)} />}
      </div>
      {!collapsed && members.map((panel) => <div key={panel} id={`${name}-panel-${panel}`} role="tabpanel"
        aria-labelledby={`${name}-tab-${panel}`} hidden={panel !== active} className="rds-dock-content">
        <PanelHost host={hostFor(panel)} />
      </div>)}
    </section>;
  }

  function startFloating(event: PointerEvent<HTMLDivElement>, panel: SceneDockPanel) {
    if (event.button !== 0 || (event.target as Element).closest("button")) return;
    const frame = event.currentTarget.parentElement?.getBoundingClientRect();
    const bounds = grid.current?.getBoundingClientRect();
    if (!frame || !bounds) return;
    floatingDrag.current = { panel, id: event.pointerId, x: event.clientX, y: event.clientY,
      point: { x: frame.left - bounds.left, y: frame.top - bounds.top } };
    movingPoint.current = null;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveFloating(event: PointerEvent<HTMLDivElement>) {
    const drag = floatingDrag.current;
    const bounds = grid.current?.getBoundingClientRect();
    if (!drag || drag.id !== event.pointerId || !bounds) return;
    if (!movingPoint.current && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 7) return;
    const point = {
      x: Math.max(0, drag.point.x + event.clientX - drag.x),
      y: Math.max(0, drag.point.y + event.clientY - drag.y),
    };
    movingPoint.current = point;
    setMoving({ panel: drag.panel, point });
    setDragging(drag.panel);
    setHover(dropTarget(event.clientX, event.clientY) ?? null);
  }

  function finishFloating(event: PointerEvent<HTMLDivElement>, apply: boolean) {
    const drag = floatingDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (apply && movingPoint.current) {
      const target = dropTarget(event.clientX, event.clientY);
      if (target && target !== "floating") onChange(moveSceneDockPanel(layout, drag.panel, target), drag.panel);
      else onChange({ ...layout, floatingPositions: { ...layout.floatingPositions, [drag.panel]: movingPoint.current } });
    }
    floatingDrag.current = null;
    movingPoint.current = null;
    setMoving(null);
    finishDrag();
  }

  useEffect(() => {
    if (!grid.current || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver((entries) => {
      const edgeSizes = { ...layout.edgeSizes };
      const floatingSizes = { ...layout.floatingSizes };
      let changed = false;
      for (const { target } of entries) {
        if (!(target instanceof HTMLElement) || (!target.style.width && !target.style.height)) continue;
        const edge = SCENE_DOCK_EDGES.find((value) => value === target.dataset.edge);
        const panel = SCENE_DOCK_PANELS.find((value) => value === target.dataset.floatingPanel);
        if (edge && !layout.collapsed.includes(edge)) {
          const horizontal = edge === "left" || edge === "right";
          const size = parseFloat(horizontal ? target.style.width : target.style.height);
          if (Number.isFinite(size) && size >= 48 && size <= 1600) {
            edgeSizes[edge] = size;
            changed = true;
          }
        } else if (panel) {
          const width = parseFloat(target.style.width) || target.offsetWidth;
          const height = parseFloat(target.style.height) || target.offsetHeight;
          if ([width, height].every((size) => size >= 48 && size <= 1600)) {
            floatingSizes[panel] = { width, height };
            changed = true;
          }
        }
        if (edge || panel) {
          target.style.removeProperty("width");
          target.style.removeProperty("height");
        }
      }
      if (changed) onChange({ ...layout, edgeSizes, floatingSizes });
    });
    for (const panel of grid.current.querySelectorAll(".rds-dock-group, .rds-dock-floating")) {
      observer.observe(panel, { attributes: true, attributeFilter: ["style"] });
    }
    return () => observer.disconnect();
  }, [layout, onChange]);

  return <div id="scene-custom-docks" className="rds-dock-workspace" data-testid="scene-workspace-dock"
    onClickCapture={(event) => {
      if (event.target instanceof Node && suppressClick.current?.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <header className="rds-dock-toolbar">
      <details className="rds-dock-menu">
        <summary data-testid="dock-workspace-menu"><Icon name="dock-layout" size={17} /> Espaço de trabalho</summary>
        <div className="rds-dock-menu-items">
          <p>Arraste as abas ou escolha um destino para cada painel.</p>
          {onLoadProfile && profiles.length > 0 && <label className="rds-dock-profile">
            <Icon name="dock-layout" size={17} /> Perfil
            <select data-testid="dock-profile-select" aria-label="Escolher perfil de disposição" value="" onChange={(event) => {
              const profile = profiles.find(({ name }) => name === event.target.value);
              if (profile) onLoadProfile(profile);
              const menu = event.target.closest("details");
              menu?.removeAttribute("open");
              menu?.querySelector("summary")?.focus();
            }}>
              <option value="" disabled>Escolher perfil salvo</option>
              {profiles.map(({ name }) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
          {SCENE_DOCK_PANELS.map((panel) => <label key={panel}>
            <Icon name={PANELS[panel][1]} size={17} /> {PANELS[panel][0]}
            <select data-testid={`dock-destination-${panel}`} aria-label={`Destino de ${PANELS[panel][0]}`} value={layout.destinations[panel]} onChange={(event) => {
              const target = event.target.value as SceneDockTarget;
              if (target === "floating") setFront(panel);
              onChange(moveSceneDockPanel(layout, panel, target), panel);
            }}>
              {Object.entries(TARGETS).filter(([key]) => key !== "inline" || panel === "canvas-tools").map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>)}
          {onSaveProfile && <button type="button" data-testid="dock-profile-save" onClick={(event) => {
            event.currentTarget.closest("details")?.removeAttribute("open");
            onSaveProfile();
          }}>Salvar perfil de disposição…</button>}
          <button type="button" onClick={onReset}>Restaurar disposição padrão</button>
        </div>
      </details>
    </header>
    <div ref={grid} className="rds-dock-grid">
      {SCENE_DOCK_EDGES.map(renderEdge)}
      <div className="rds-dock-canvas" data-rds-dock-drop="floating">{canvas}</div>
      {visiblePanels.filter((key) => layout.destinations[key] === "floating").map((panel, index) => {
        const position = (moving?.panel === panel ? moving.point : undefined) ?? layout.floatingPositions?.[panel];
        const size = layout.floatingSizes?.[panel];
        return <section key={panel} role="dialog" aria-label={PANELS[panel][0]} className="rds-dock-floating"
          data-front={front === panel} data-floating-panel={panel} onPointerDownCapture={() => setFront(panel)}
          style={{
            "--rds-floating-x": position ? `${position.x}px` : `min(${18 + index * 7}%, 45%)`,
            "--rds-floating-y": position ? `${position.y}px` : `min(${12 + index * 7}%, 55%)`,
            ...(size ? { "--rds-floating-width": `${size.width}px`, "--rds-floating-height": `${size.height}px` } : {}),
          } as CSSProperties}>
          <div className="rds-dock-floating-heading" onPointerDown={(event) => startFloating(event, panel)}
            onPointerMove={moveFloating} onPointerUp={(event) => finishFloating(event, true)}
            onPointerCancel={(event) => finishFloating(event, false)} onLostPointerCapture={(event) => finishFloating(event, false)}>
            <Icon name={PANELS[panel][1]} size={18} /><strong>{PANELS[panel][0]}</strong>
            <button type="button" aria-label={`Arrastar ${PANELS[panel][0]} para um encaixe`} title="Arraste para encaixar" {...dragProps(panel)}><Icon name="drag" size={16} /></button>
            <button type="button" aria-label={`Ocultar ${PANELS[panel][0]}`} title="Ocultar painel"
              onClick={() => onChange(moveSceneDockPanel(layout, panel, "hidden"))}><Icon name="close" size={16} /></button>
          </div>
          <PanelHost host={hostFor(panel)} />
        </section>;
      })}
      {dragging && <div className="rds-dock-targets" aria-hidden="true">
        {([...SCENE_DOCK_EDGES, "floating"] as const).map((target) => <div key={target} data-target={target}
          data-active={hover === target} data-rds-dock-drop={target}>{TARGETS[target]}</div>)}
      </div>}
    </div>
    {visiblePanels.map((panel) => panels[panel] && createPortal(panels[panel], hosts[panel], panel))}
  </div>;
}
