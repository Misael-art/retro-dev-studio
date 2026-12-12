import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import SceneWorkspaceDock from "./SceneWorkspaceDock";
import { defaultSceneDocks, moveSceneDockPanel, type WorkspaceLayoutSnapshot } from "../../core/workspaceLayout";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("moves a panel to another tab group, collapses it and keeps its input when floated", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Example() {
    const [layout, change] = useState(() => defaultSceneDocks("compose", false, "scene"));
    return <SceneWorkspaceDock layout={layout} onChange={change} onReset={() => undefined}
      canvas={<div>Canvas</div>}
      panels={{ project: <input defaultValue="editado" />, properties: "P", layers: "L", colors: "C", timeline: "T" }} />;
  }
  const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  let hit: Element | null = null;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => hit });
  try {
    await act(async () => root.render(<Example />));
    const input = container.querySelector("input")!;
    input.value = "marca do operador";
    const drag = async (node: Element, type: string, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x });
      Object.defineProperty(event, "pointerId", { value: 1 });
      await act(async () => node.dispatchEvent(event));
    };
    const tab = container.querySelector<HTMLButtonElement>("#rds-scene-dock-left-tab-project")!;
    tab.setPointerCapture = () => undefined;
    await drag(tab, "pointerdown", 30);
    hit = container.querySelector('[data-edge="right"]');
    await drag(tab, "pointermove", 200);
    const right = container.querySelector('[data-target="right"]')!;
    expect(right.getAttribute("data-active")).toBe("true");
    hit = right;
    await drag(tab, "pointerup", 200);
    expect(container.querySelector("#rds-scene-dock-right-tab-project")?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector("#rds-scene-dock-right-tab-properties")).not.toBeNull();
    expect(container.querySelector("input")).toBe(input);

    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Recolher painéis · Direita"]')!.click());
    expect(container.querySelector('[data-edge="right"]')?.getAttribute("data-collapsed")).toBe("true");
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Abrir Projeto"]')!.click());
    expect(container.querySelector("input")?.value).toBe("marca do operador");

    const select = container.querySelector<HTMLSelectElement>(".rds-dock-menu select")!;
    await act(async () => {
      select.value = "floating";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"][aria-label="Projeto"] input')).toBe(input);
  } finally {
    if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
    else Reflect.deleteProperty(document, "elementFromPoint");
    await act(async () => root.unmount());
    container.remove();
  }
});

it("restores the floating geometry when choosing a saved profile", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const start = defaultSceneDocks("animate", false, "scene");
  const floating = moveSceneDockPanel(start, "properties", "floating");
  const profile: WorkspaceLayoutSnapshot = {
    name: "Inspeção", layout: { left: 18, center: 60, right: 22 }, timelinePercent: 35,
    scene: {
      desk: "animate", propertiesLeft: false, projectTab: "scene",
      docks: {
        ...floating, floatingPositions: { properties: { x: 36, y: 80 } },
        floatingSizes: { properties: { width: 340, height: 315 } },
      },
    },
  };
  function Example() {
    const [layout, change] = useState(start);
    return <SceneWorkspaceDock layout={layout} onChange={change} onReset={() => change(start)}
      canvas={<div>Canvas</div>} panels={{ properties: <input aria-label="Nome do objeto" /> }}
      profiles={[profile]} onLoadProfile={(saved) => change(saved.scene.docks ?? start)} />;
  }
  try {
    await act(async () => root.render(<Example />));
    const input = container.querySelector("input");
    const chooser = container.querySelector<HTMLSelectElement>("[data-testid=dock-profile-select]")!;
    await act(async () => {
      chooser.value = profile.name;
      chooser.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const frame = container.querySelector<HTMLElement>('[role="dialog"][aria-label="Propriedades"]')!;
    expect(frame.querySelector("input")).toBe(input);
    expect(frame.style.getPropertyValue("--rds-floating-x")).toBe("36px");
    expect(frame.style.getPropertyValue("--rds-floating-width")).toBe("340px");

    await act(async () => { frame.style.width = "420px"; frame.style.height = "380px"; });
    expect(frame.style.width).toBe("");
    expect(frame.style.getPropertyValue("--rds-floating-width")).toBe("420px");
    expect(frame.style.getPropertyValue("--rds-floating-height")).toBe("380px");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
