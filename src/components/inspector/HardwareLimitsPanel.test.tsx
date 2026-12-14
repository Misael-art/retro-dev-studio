import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Scene } from "../../core/ipc/sceneService";
import HardwareLimitsPanel from "./HardwareLimitsPanel";
import { useEditorStore } from "../../core/store/editorStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

function flush() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("HardwareLimitsPanel", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    useEditorStore.setState({
      activeTarget: "snes",
      hwStatus: null,
      hwValidationState: "idle",
      hwValidatedRevision: 0,
      hwValidationError: null,
      sceneRevision: 0,
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await flush();
    });
    container.remove();
  });

  it("uses SNES hardware budgets while live validation is idle", async () => {
    await act(async () => {
      root.render(<HardwareLimitsPanel />);
      await flush();
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Sprites / tela0 / 128");
    expect(text).toContain("Sprites / scanline0 / 32");
    expect(text).toContain("DMA / frame0.0 KB / 8 KB");
    expect(text).toContain("Palette Banks0 / 8");
    expect(text).toContain("Fundos do perfil geral0 / 4");
    expect(container.querySelector("[data-testid='scanline-flicker-map']")?.textContent).toContain("Nenhum sprite na cena");
  });

  it("separates instances, hardware pieces, peak per line and editorial layers on SMS", async () => {
    const scene = {
      scene_id: "room", background_layers: [], layers: [],
      entities: ["left", "right"].map((entity_id, i) => ({
        entity_id, transform: { x: 32 + i * 64, y: 64 },
        components: { sprite: { asset: "atlas", frame_width: 32, frame_height: 32 } },
      })),
    } as Scene;
    useEditorStore.setState({ activeTarget: "sms", activeScene: scene, sceneRevision: 4 });
    useEditorStore.getState().setHwValidationResult(4, {
      sprite_count: 16, sprite_limit: 64, scanline_sprite_peak: 8, scanline_sprite_limit: 8,
      vram_used: 1024, vram_limit: 16384, bg_layers: 0, bg_layers_limit: 1,
      dma_used: 0, dma_limit: 0, errors: [], warnings: [], palette_banks_used: 2, palette_banks_limit: 2,
    });
    await act(async () => root.render(<HardwareLimitsPanel />));
    const summary = () => container.querySelector('[data-testid="scene-hardware-summary"]')?.textContent;
    expect(summary()).toContain("2 instâncias · 16/64 peças");
    expect(summary()).toContain("Pico por linha 8/8");
    expect(summary()).toContain("1 fundo");
    expect(summary()).toContain("Camadas de edição 0");
    expect(container.textContent).not.toContain("0.0 KB / 0 KB");
    await act(async () => useEditorStore.getState().setHwValidationPending(5));
    expect(summary()).not.toContain("16/64");
  });

  it("highlights the authored lines that would flicker on Mega Drive", async () => {
    const scene = {
      scene_id: "crowd",
      entities: Array.from({ length: 21 }, (_, index) => ({
        entity_id: `s${index}`,
        transform: { x: index * 8, y: 40 },
        components: { sprite: { asset: "hero", frame_width: 8, frame_height: 8 } },
      })),
      background_layers: [],
    } as Scene;
    useEditorStore.setState({
      activeTarget: "megadrive",
      activeScene: scene,
      hwStatus: {
        vram_used: 0,
        vram_limit: 65536,
        sprite_count: 21,
        sprite_limit: 80,
        scanline_sprite_peak: 21,
        scanline_sprite_limit: 20,
        dma_used: 0,
        dma_limit: 7372,
        palette_banks_used: 0,
        palette_banks_limit: 4,
        bg_layers: 0,
        bg_layers_limit: 3,
        errors: [],
        warnings: [],
      },
    });
    await act(async () => {
      root.render(<HardwareLimitsPanel />);
      await flush();
    });
    const rows = [...container.querySelectorAll("[data-testid='scanline-flicker-row']")];
    expect(rows[0]?.getAttribute("data-line")).toBe("40");
    expect(rows[0]?.textContent).toContain("21/20 sprites");
    expect(rows[0]?.textContent).toContain("flicker previsto");
    expect(container.textContent).toContain("O core ainda não confirmou");
    expect(container.querySelector("[data-testid='scanline-camera-cull']")?.textContent).toContain("Sem câmera");
  });

  it("keeps an off-camera sprite out of the flicker prediction", async () => {
    const scene = {
      scene_id: "room",
      entities: [
        {
          entity_id: "cam",
          display_name: "Câmera",
          transform: { x: 0, y: 0 },
          components: { camera: { offset_x: 0, offset_y: 0 } },
        },
        {
          entity_id: "near",
          transform: { x: 16, y: 40 },
          components: { sprite: { asset: "hero", frame_width: 16, frame_height: 16 } },
        },
        {
          entity_id: "far",
          transform: { x: 400, y: 40 },
          components: { sprite: { asset: "hero", frame_width: 16, frame_height: 16 } },
        },
      ],
      background_layers: [],
    } as Scene;
    useEditorStore.setState({ activeTarget: "megadrive", activeScene: scene, hwStatus: null });
    await act(async () => {
      root.render(<HardwareLimitsPanel compact />);
      await flush();
    });
    const cull = container.querySelector("[data-testid='scanline-camera-cull']")?.textContent ?? "";
    expect(cull).toContain("1 na janela");
    expect(cull).toContain("1 fora");
    expect(container.querySelector("[data-testid='scanline-flicker-row']")).toBeNull();
    expect(container.querySelector("[data-testid='scanline-flicker-clear']")?.textContent).toContain("Pico 1");
  });

  it("counts the hardware cells of a wide sprite instead of one metasprite or an 8x8 grid", async () => {
    const scene = {
      scene_id: "wide",
      entities: [
        {
          entity_id: "boss",
          transform: { x: 8, y: 48 },
          components: { sprite: { asset: "boss", frame_width: 40, frame_height: 16, meta_sprite: true } },
        },
      ],
      background_layers: [],
    } as Scene;
    useEditorStore.setState({ activeTarget: "megadrive", activeScene: scene, hwStatus: null });
    await act(async () => {
      root.render(<HardwareLimitsPanel />);
      await flush();
    });
    expect(container.querySelector("[data-testid='hardware-sprite-slice']")?.textContent).toContain("2 sprites de hardware, 10 no corte de 8×8");
    expect(container.querySelector("[data-testid='scanline-flicker-clear']")?.textContent).toContain("Pico 2");
    expect(container.querySelector("[data-testid='scanline-flicker-meta']")).toBeNull();
  });
});
