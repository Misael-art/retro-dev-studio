import { useCallback, useRef, useState, type PointerEvent, type ReactNode } from "react";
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
} from "../../core/workspaceLayout";

const PANELS: Record<SceneDockPanel, [string, IconName]> = {
  project: ["Projeto", "studio-files"],
  layers: ["Camadas", "layers"],
  colors: ["Cores", "palette"],
  properties: ["Propriedades", "settings"],
  timeline: ["Timeline", "film"],
};
const TARGETS: Record<SceneDockTarget, string> = {
  left: "Esquerda", right: "Direita", top: "Acima", bottom: "Abaixo",
  floating: "Flutuante", hidden: "Oculto",
};
type DockGesture = { id: number; panel: SceneDockPanel; x: number; y: number; moved: boolean };

function PanelHost({ host }: { host: HTMLElement }) {
  const mount = useCallback((node: HTMLDivElement | null) => {
    if (node) node.append(host);
  }, [host]);
  return <div ref={mount} className="rds-dock-content" />;
}

export default function SceneWorkspaceDock({ layout, onChange, onReset, canvas, panels, showProjectPanels = true, projectHosts }: {
  layout: SceneDockPreferences;
  onChange: (layout: SceneDockPreferences, selected?: SceneDockPanel) => void;
  onReset: () => void;
  canvas: ReactNode;
  panels: Record<SceneDockPanel, ReactNode>;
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
  const [positions, setPositions] = useState<Partial<Record<SceneDockPanel, SceneDockPosition>>>({});
  const [front, setFront] = useState<SceneDockPanel | null>(null);
  const grid = useRef<HTMLDivElement>(null);

  const gesture = useRef<DockGesture | null>(null);
  const suppressClick = useRef<HTMLButtonElement | null>(null);

  function hostFor(panel: SceneDockPanel) {
    return projectHosts && (panel === "project" || panel === "layers") ? projectHosts[panel] : hosts[panel];
  }

  function dropTarget(x: number, y: number): SceneDockTarget | undefined {
    const destination = document.elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-rds-dock-drop]")?.dataset.rdsDockDrop;
    return destination && Object.prototype.hasOwnProperty.call(TARGETS, destination)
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
            setPositions((current) => ({ ...current, [panel]: point }));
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
    return <section key={edge} className="rds-dock-group" data-edge={edge} data-collapsed={collapsed}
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

  function moveFloating(event: PointerEvent<HTMLDivElement>, panel: SceneDockPanel) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const frame = event.currentTarget.parentElement;
    const bounds = frame?.offsetParent?.getBoundingClientRect();
    if (!frame || !bounds) return;
    const movement = frame.getBoundingClientRect();
    setPositions((current) => ({ ...current, [panel]: {
      x: Math.max(0, Math.min(bounds.width - 80, movement.left - bounds.left + event.movementX)),
      y: Math.max(0, Math.min(bounds.height - 40, movement.top - bounds.top + event.movementY)),
    } }));
  }

  return <div id="scene-custom-docks" className="rds-dock-workspace" data-testid="scene-workspace-dock"
    onClickCapture={(event) => {
      if (event.target instanceof Node && suppressClick.current?.contains(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <header className="rds-dock-toolbar">
      <details className="rds-dock-menu">
        <summary><Icon name="dock-layout" size={17} /> Espaço de trabalho</summary>
        <div className="rds-dock-menu-items">
          {SCENE_DOCK_PANELS.map((panel) => <label key={panel}>
            <Icon name={PANELS[panel][1]} size={17} /> {PANELS[panel][0]}
            <select aria-label={`Destino de ${PANELS[panel][0]}`} value={layout.destinations[panel]} onChange={(event) => {
              const target = event.target.value as SceneDockTarget;
              if (target === "floating") setFront(panel);
              onChange(moveSceneDockPanel(layout, panel, target), panel);
            }}>
              {Object.entries(TARGETS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>)}
          <button type="button" onClick={onReset}>Restaurar disposição padrão</button>
        </div>
      </details>
    </header>
    <div ref={grid} className="rds-dock-grid">
      {SCENE_DOCK_EDGES.map(renderEdge)}
      <div className="rds-dock-canvas" data-rds-dock-drop="floating">{canvas}</div>
      {visiblePanels.filter((key) => layout.destinations[key] === "floating").map((panel, index) => {
        const position = positions[panel] ?? layout.floatingPositions?.[panel];
        return <section key={panel} role="dialog" aria-label={PANELS[panel][0]} className="rds-dock-floating"
          data-front={front === panel} onPointerDownCapture={() => setFront(panel)}
          style={position ? { left: `min(${position.x}px, calc(100% - 8rem))`, top: `min(${position.y}px, calc(100% - 4rem))` } : { left: `min(${18 + index * 7}%, 45%)`, top: `min(${12 + index * 7}%, 55%)` }}>
          <div className="rds-dock-floating-heading" onPointerDown={(event) => {
            if (event.button === 0 && !(event.target as Element).closest("button")) event.currentTarget.setPointerCapture(event.pointerId);
          }} onPointerMove={(event) => moveFloating(event, panel)}
            onPointerUp={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId) || !positions[panel]) return;
              onChange({ ...layout, floatingPositions: { ...layout.floatingPositions, [panel]: positions[panel] } });
            }}>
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
