import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sceneScroll } from "./sceneScroll";
import RetroFXDesigner from "./RetroFXDesigner";
import { useEditorStore } from "../../core/store/editorStore";

const mocks = vi.hoisted(() => ({
  persistActiveScene: vi.fn(),
}));

vi.mock("../../core/scenePersistence", () => ({
  persistActiveScene: mocks.persistActiveScene,
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function flush() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  );
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function findButton(container: HTMLElement, matcher: string | RegExp): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button")).find((element) => {
    const text = element.textContent?.trim() ?? "";
    return typeof matcher === "string" ? text === matcher : matcher.test(text);
  });

  if (!(button instanceof HTMLButtonElement)) {
    throw new Error(`Button not found: ${String(matcher)}`);
  }

  return button;
}

describe("RetroFXDesigner", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalRequestAnimationFrame: typeof window.requestAnimationFrame;
  let originalCancelAnimationFrame: typeof window.cancelAnimationFrame;

  beforeEach(async () => {
    vi.clearAllMocks();

    originalRequestAnimationFrame = window.requestAnimationFrame;
    originalCancelAnimationFrame = window.cancelAnimationFrame;

    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      writable: true,
      value: vi.fn(() => 1),
    });
    Object.defineProperty(window, "cancelAnimationFrame", {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });

    mocks.persistActiveScene.mockImplementation(async () => {
      const state = useEditorStore.getState();
      state.setSceneSaveState({ status: "saved", at: null, revision: state.sceneRevision, message: null });
      return true;
    });

    useEditorStore.setState({
      activeProjectDir: "F:/Projects/RetroDevStudio/demo",
      activeProjectName: "Demo",
      retroFXDrafts: {},
      activeScenePath: "scenes/main.json",
      activeViewportTab: "retrofx",
      activeTarget: "megadrive",
      sceneRevision: 1,
      sceneSaveState: { status: "saved", at: null, revision: 1, message: null },
      emulatorLoaded: false,
      emulPaused: false,
      hwStatus: null,
      hwValidationState: "idle",
      hwValidatedRevision: 0,
      hwValidationError: null,
      hwValidationRefreshTick: 0,
      selectedEntityId: null,
      consoleEntries: [],
      consoleVisible: true,
      activeScene: {
        scene_id: "main_scene",
        display_name: "Main Scene",
        background_layers: [],
        entities: [],
        retrofx: {
          parallax_layers: [
            { id: "p0", name: "BG1", speed_x: 1, speed_y: 0, enabled: true },
            { id: "p1", name: "BG2", speed_x: 3, speed_y: 0, enabled: true },
            { id: "p2", name: "BG3", speed_x: 5, speed_y: 0, enabled: true },
          ],
          raster_lines: [{ id: "r0", scanline: 128, offset_x: 4, enabled: true }],
        },
      },
      activeSceneSource: {
        scene_id: "main_scene",
        display_name: "Main Scene",
        background_layers: [],
        entities: [],
        retrofx: {
          parallax_layers: [
            { id: "p0", name: "BG1", speed_x: 1, speed_y: 0, enabled: true },
            { id: "p1", name: "BG2", speed_x: 3, speed_y: 0, enabled: true },
            { id: "p2", name: "BG3", speed_x: 5, speed_y: 0, enabled: true },
          ],
          raster_lines: [{ id: "r0", scanline: 128, offset_x: 4, enabled: true }],
        },
      },
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(<RetroFXDesigner />);
      await flush();
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await flush();
    });
    container.remove();

    Object.defineProperty(window, "requestAnimationFrame", {
      configurable: true,
      writable: true,
      value: originalRequestAnimationFrame,
    });
    Object.defineProperty(window, "cancelAnimationFrame", {
      configurable: true,
      writable: true,
      value: originalCancelAnimationFrame,
    });
  });

  it("combina faixas, Y global e raster na linha exata emitida pelo Mega Drive", () => {
    const scene = useEditorStore.getState().activeScene!;
    const config = structuredClone(scene.retrofx!);
    config.parallax_layers[0].speed_y = -2;
    config.parallax_layers[1].enabled = false;
    config.raster_lines.push({ id: "soma", enabled: true, scanline: 128, offset_x: 1 });
    const scroll = sceneScroll(scene, config, "mapa", { width: 320, height: 224 }, 10);
    expect(scroll.y).toBe(20);
    expect(scroll.bands).toEqual([
      { top: 0, height: 112, x: -10 },
      { top: 112, height: 16, x: -50 },
      { top: 128, height: 1, x: -45 },
      { top: 129, height: 95, x: -50 },
    ]);
  });

  it("edita setas, nomes e velocidades nos dois eixos em um só rascunho", async () => {
    const map = { entity_id: "mapa", transform: { x: 0, y: 0 }, components: {
      tilemap: { tileset: "mapa.ppm", map_width: 40, map_height: 28 },
    } };
    const source = { ...useEditorStore.getState().activeSceneSource!, retrofx: null, entities: [map] };
    await act(async () => {
      useEditorStore.setState({ activeSceneSource: source, activeScene: source });
      await flush();
    });
    const input = (id: string) => container.querySelector<HTMLInputElement>(`[data-testid="retrofx-${id}"]`)!;
    const click = async (id: string) => act(async () => { input(id).click(); await flush(); });
    const type = async (id: string, value: string) => act(async () => setInputValue(input(id), value));
    await click("add-row");
    expect(input("marker-name").value).toBe("Faixa 1");
    await type("marker-name", "Nuvens");
    await click("direction-direita");
    await type("marker-speed", "4");
    expect(input("speed-x-number").value).toBe("-4");
    await click("add-column");
    await type("layer-name", "Cachoeira");
    expect(input("marker-name").value).toBe("Cachoeira");
    await click("direction-baixo");
    expect(input("speed-y-number").value).toBe("-1");
    await click("add-column");
    await click("direction-parar");
    expect(input("speed-y-number").value).toBe("0");
    const arrows = container.querySelectorAll<HTMLButtonElement>(".rds-fx-slot button");
    expect(Array.from(arrows, b => b.textContent)).toEqual(["1→Nuvens", "2↓Cachoeira", "3•Faixa 3"]);
    await act(async () => arrows[0].click());
    expect(input("layer-name").value).toBe("Nuvens");
    await click("direction-esquerda");
    expect(input("speed-x-number").value).toBe("4");
    expect(useEditorStore.getState().activeSceneSource?.retrofx).toBeNull();
    await click("save");
    const fx = useEditorStore.getState().activeSceneSource!.retrofx!;
    expect(fx.scroll_entity_id).toBe("mapa");
    expect(fx.parallax_layers).toMatchObject([
      { name: "Nuvens", speed_x: 4, speed_y: 0 },
      { name: "Cachoeira", vertical_strip: true, speed_y: -1 },
      { name: "Faixa 3", vertical_strip: true, speed_y: 0 },
    ]);
  });

  it.each([320, 256])("separa colunas em passos de 16 pixels e conserva o Y do plano em %i", width => {
    const scene = useEditorStore.getState().activeScene!;
    const layer = scene.retrofx!.parallax_layers[0];
    const fx = { parallax_layers: [
      { ...layer, speed_y: -2 },
      ...[1, -2, 0, 4].map((speed_y, index) => ({
        ...layer, id: "col" + index, vertical_strip: true, enabled: index !== 3, speed_y,
      })),
    ], raster_lines: [] };
    const scroll = sceneScroll(scene, fx, "mapa", { width, height: 224 }, 7);
    expect(scroll.bands).toEqual([{ top: 0, height: 224, x: -7 }]);
    expect(scroll.y).toEqual(14);
    expect(scroll.columns.map(c => c.y)).toEqual([-7, 14, 0]);
    expect(scroll.columns.map(c => c.width)).toEqual(width === 320 ? [96, 112, 112] : [80, 80, 96]);
  });

  it("vincula o fundo herdado do jogo de plataforma sem materializar o prefab", async () => {
    const source = { ...useEditorStore.getState().activeSceneSource!, retrofx: null,
      entities: [{ entity_id: "reference_tilemap", display_name: "Ground and Tilemap",
        prefab: "reference_tilemap.json", transform: { x: 0, y: 0 }, components: {} }] };
    const map = { ...source.entities[0], components: { tilemap: {
      tileset: "assets/tilesets/reference_level.ppm", map_width: 40, map_height: 28,
    } } };
    await act(async () => {
      useEditorStore.setState({ activeSceneSource: source, activeScene: { ...source, entities: [map] }, selectedEntityId: "player" });
      await flush();
    });
    expect(container.textContent).toContain("Ground and Tilemap");
    expect(container.textContent).toContain("Plano B");
    expect(container.querySelector('[data-testid="configure-camera"]')).toBeTruthy();
    expect(container.querySelector('svg[data-testid="retrofx-scene"]')).toBeTruthy();
    await act(async () => findButton(container, "Animar o céu").click());
    expect(useEditorStore.getState().activeSceneSource?.retrofx).toBeNull();
    await act(async () => { findButton(container, "Salvar RetroFX").click(); await flush(); });
    const saved = useEditorStore.getState().activeSceneSource!;
    expect(saved.retrofx?.scroll_entity_id).toBe(map.entity_id);
    expect(saved.retrofx?.parallax_layers.map(l => l.speed_x)).toEqual([1, 0]);
    expect(saved.entities).toEqual(source.entities);
    await act(async () => findButton(container, "Ver em Construir").click());
    expect(useEditorStore.getState()).toMatchObject({ activeViewportTab: "scene", selectedEntityId: map.entity_id });
    await act(async () => useEditorStore.setState({ activeScene: { ...saved, entities: [{ ...map, entity_id: "outro" }] } }));
    expect(container.textContent).toContain("Fundo indisponível");
    expect(findButton(container, "Salvar RetroFX").disabled).toBe(true);
  });

  it("renders the visual-first parallax workspace with pedagogical labels", () => {
    expect(container.textContent).toContain("Editor visual de profundidade e movimento");
    expect(container.textContent).toContain(
      "Camadas mais distantes se movem mais devagar"
    );
    expect(container.textContent).toContain("Far");
    expect(container.textContent).toContain("Mid");
    expect(container.textContent).toContain("Near");
    expect(findButton(container, "Pausar")).toBeInstanceOf(HTMLButtonElement);
  });

  it("UX10 moves the selected layer without dragging, restores focus and saves the same order", async () => {
    const button = (id: string) => container.querySelector<HTMLButtonElement>(`[data-testid="retrofx-${id}"]`)!;
    const layers = () => Array.from(container.querySelectorAll<HTMLElement>("[data-testid^='retrofx-layer-p']"), e => e.dataset.testid);
    expect(button("move-up-p0").disabled).toBe(true);
    expect(button("move-down-p2").disabled).toBe(true);
    await act(async () => { button("move-down-p1").click(); await flush(); });
    expect(layers()).toEqual(["retrofx-layer-p0", "retrofx-layer-p2", "retrofx-layer-p1"]);
    expect(document.activeElement).toBe(button("select-p1"));
    expect(button("select-p1").getAttribute("aria-pressed")).toBe("true");
    expect(mocks.persistActiveScene).not.toHaveBeenCalled();
    await act(async () => { button("save").click(); await flush(); });
    expect(useEditorStore.getState().activeSceneSource?.retrofx?.parallax_layers.map(layer => layer.id)).toEqual(["p0", "p2", "p1"]);
  });

  it("UX10 names the two ways to adjust each speed and pauses when reduced motion is requested", async () => {
    const range = container.querySelector<HTMLInputElement>('[data-testid="retrofx-speed-x-range"]')!;
    const number = container.querySelector<HTMLInputElement>('[data-testid="retrofx-speed-x-number"]')!;
    expect(range.getAttribute("aria-label")).toContain("Velocidade X");
    expect(number.getAttribute("aria-label")).toContain("Velocidade X");
    expect(range.getAttribute("aria-describedby")).toBeTruthy();
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal("matchMedia", () => media);
    try {
      await act(async () => root.render(<RetroFXDesigner key="motion" />));
      const toggle = container.querySelector<HTMLButtonElement>('[data-testid="retrofx-preview-play"]')!;
      expect(toggle.textContent).toBe("Reproduzir");
      act(() => toggle.click());
      expect(toggle.textContent).toBe("Pausar");
      act(() => media.dispatchEvent(new Event("change")));
      expect(toggle.textContent).toBe("Reproduzir");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("updates speed controls immediately for the selected layer", async () => {
    const range = container.querySelector(
      "[data-testid='retrofx-speed-x-range']"
    ) as HTMLInputElement | null;
    const number = container.querySelector(
      "[data-testid='retrofx-speed-x-number']"
    ) as HTMLInputElement | null;

    expect(range).toBeInstanceOf(HTMLInputElement);
    expect(number).toBeInstanceOf(HTMLInputElement);

    await act(async () => {
      setInputValue(number!, "7");
      await flush();
    });

    expect(number?.value).toBe("7");
    expect(container.textContent).toContain("X 7");
  });

  it.each([null, { parallax_layers: [], raster_lines: [] }])("separates a simulation from empty SMS data %j", async retrofx => {
    const scene = { ...useEditorStore.getState().activeScene!, retrofx };
    await act(async () => useEditorStore.setState({ activeScene: scene, activeSceneSource: scene, activeTarget: "sms" }));
    expect(container.querySelector('[data-testid="retrofx-build-plan"]')?.textContent).toContain("0 parallax / 0 raster");
    expect(container.textContent).toContain("Master System");
    expect(findButton(container, "Ondular").getAttribute("aria-disabled")).toBe("true");
    await act(async () => findButton(container, "Ondular").click());
    expect(container.querySelector('[data-testid="retrofx-build-plan"]')).toBeTruthy();
    await act(async () => findButton(container, "Simular exemplo").click());
    expect(container.textContent).toContain("Simulação · exemplo");
    expect(findButton(container, "Salvar RetroFX").disabled).toBe(true);
    await act(async () => findButton(container, "Cancelar").click());
    expect(container.querySelector('[data-testid="retrofx-layer-p0"]')).toBeNull();
    expect(useEditorStore.getState().activeScene?.retrofx).toEqual(retrofx);
    expect(mocks.persistActiveScene).not.toHaveBeenCalled();
  });

  it("recovers a local draft on return and refuses to overwrite an externally changed configuration", async () => {
    const input = () => container.querySelector<HTMLInputElement>('[data-testid="retrofx-speed-x-number"]')!;
    await act(async () => setInputValue(input(), "8"));
    await act(async () => root.render(null));
    await act(async () => root.render(<RetroFXDesigner />));
    expect(input().value).toBe("8");
    const scene = structuredClone(useEditorStore.getState().activeScene!);
    scene.retrofx!.parallax_layers[0].speed_x = 3;
    await act(async () => useEditorStore.setState({ activeScene: scene, activeSceneSource: scene }));
    expect(input().value).toBe("8");
    expect(findButton(container, "Salvar RetroFX").disabled).toBe(true);
    await act(async () => findButton(container, "Cancelar").click());
    expect(input().value).toBe("3");
    expect(mocks.persistActiveScene).not.toHaveBeenCalled();
  });

  it("preserves the change for retry on failed persistence without claiming sync", async () => {
    mocks.persistActiveScene.mockResolvedValueOnce(false);
    await act(async () => setInputValue(container.querySelector<HTMLInputElement>('[data-testid="retrofx-speed-x-number"]')!, "6"));
    await act(async () => findButton(container, "Salvar RetroFX").click());
    expect(container.textContent).toContain("Falha ao salvar");
    expect(container.textContent).not.toContain("Scene JSON sincronizado");
    expect(useEditorStore.getState().activeSceneSource?.retrofx?.parallax_layers[0].speed_x).toBe(6);
    await act(async () => findButton(container, "Salvar RetroFX").click());
    expect(container.textContent).toContain("Scene JSON sincronizado");
  });

  it("keeps build-readiness honest while retrofx changes are only local", async () => {
    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "scenes/main.json"
    );
    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "Scene JSON sincronizado"
    );

    const number = container.querySelector(
      "[data-testid='retrofx-speed-x-number']"
    ) as HTMLInputElement | null;

    await act(async () => {
      setInputValue(number!, "8");
      await flush();
    });

    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "Alteracoes locais ainda nao salvas"
    );
    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "Salve o RetroFX para levar estas alteracoes ao scene JSON antes do build."
    );
  });

  it("toggles the animated preview state without losing the pedagogical workspace", async () => {
    await act(async () => {
      findButton(container, "Pausar").click();
      await flush();
    });

    expect(findButton(container, "Reproduzir")).toBeInstanceOf(HTMLButtonElement);
    expect(container.textContent).toContain("LoopPausado");
  });

  it("shows the same emission contract on the raster tab", async () => {
    await act(async () => {
      findButton(container, "Raster").click();
      await flush();
    });

    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "Build local pode consumir a configuracao salva atual do scene JSON."
    );
    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "3 parallax / 1 raster"
    );
  });

  it("persists retrofx changes into both active scene copies", async () => {
    const number = container.querySelector(
      "[data-testid='retrofx-speed-x-number']"
    ) as HTMLInputElement | null;

    await act(async () => {
      setInputValue(number!, "6");
      await flush();
    });

    await act(async () => {
      findButton(container, "Salvar RetroFX").click();
      await flush();
      await flush();
    });

    expect(useEditorStore.getState().activeSceneSource?.retrofx?.parallax_layers[0].name).toBe("BG1");
    expect(mocks.persistActiveScene).toHaveBeenCalledWith(
      "F:/Projects/RetroDevStudio/demo",
      "RetroFX",
      "Configuracao salva no scene JSON. Emissao para build continua experimental."
    );
    expect(container.querySelector("[data-testid='retrofx-build-plan']")?.textContent).toContain(
      "Scene JSON sincronizado"
    );
    expect(
      useEditorStore.getState().activeScene?.retrofx?.parallax_layers[0]?.speed_x
    ).toBe(6);
    expect(
      useEditorStore.getState().activeSceneSource?.retrofx?.parallax_layers[0]?.speed_x
    ).toBe(6);
  });
});
