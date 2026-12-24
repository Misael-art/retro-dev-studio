import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { AnimationDef } from "../../core/ipc/sceneService";
import LogicActionThumb, { LogicPreviewPause } from "./LogicActionThumb";
import { clearLogicSheets } from "./logicSheetCache";
import { resetLogicClock, setLogicPreviewPaused } from "./logicClock";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://${path}`,
}));

const clip = (partial: Partial<AnimationDef> & Pick<AnimationDef, "frames" | "fps">): AnimationDef => ({
  loop: true,
  ...partial,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  clearLogicSheets();
  setLogicPreviewPaused(false);
  resetLogicClock();
});

function thumb(tick: number, platform: string, nodeType: string, params: Record<string, string | number>, animations?: Record<string, AnimationDef>, asset: string | null = "assets/sprites/hero.png") {
  act(() => {
    root.render(
      <LogicActionThumb
        projectDir="/tmp/projeto"
        asset={asset}
        frameWidth={16}
        frameHeight={16}
        animations={animations}
        node={{ id: "passo", type: nodeType, params }}
        platform={platform}
        projectFps={60}
        role="action"
        tick={tick}
      />,
    );
  });
  return container.querySelector("[data-testid='logic-thumb-passo']") as HTMLElement;
}

describe("LogicActionThumb", () => {
  it("follows the named clip tick and refuses a flip the SMS emitter does not emit", () => {
    const animations = { run: clip({ frames: [2, 3], fps: 8 }) };
    const playing = thumb(8, "sms", "sprite_anim", { anim: "run" }, animations);
    expect(playing.dataset.cadence).toBe("model");
    expect(playing.dataset.frame).toBe("3");
    expect(playing.dataset.clip).toBe("run");
    expect(playing.dataset.flip).toBe("0");

    const moved = thumb(0, "sms", "sprite_move", { dx: -3, dy: 0, face_direction: 1 }, animations);
    expect(moved.dataset.mode).toBe("refused");
    expect(moved.dataset.flip).toBe("0");
    expect(moved.dataset.shiftX).toBe("-1");
    expect(moved.title).toContain("SAT");

    const faced = thumb(0, "megadrive", "sprite_move", { dx: -3, dy: 0, face_direction: 1 }, animations);
    expect(faced.dataset.mode).toBe("static");
    expect(faced.dataset.flip).toBe("1");
    expect(faced.dataset.clip).toBe("");
  });

  it("does not invent a sprite or a clip named andar", () => {
    const missingSprite = thumb(0, "snes", "sprite_move", { dx: 2 }, undefined, null);
    expect(missingSprite.dataset.mode).toBe("absent");
    expect(missingSprite.textContent).toContain("Sem sprite");

    const missingClip = thumb(4, "snes", "set_animation_state", { state: "andar" }, {
      idle: clip({ frames: [0], fps: 4, loop: false }),
    });
    expect(missingClip.dataset.clip).toBe("");
    expect(missingClip.title).toContain("andar");
    expect(missingClip.dataset.flip).toBe("0");
  });

  it("toggles the shared preview pause", () => {
    act(() => { root.render(<LogicPreviewPause />); });
    const button = container.querySelector("[data-testid='logic-preview-pause']") as HTMLButtonElement;
    expect(button.getAttribute("aria-pressed")).toBe("false");
    act(() => { button.click(); });
    expect(button.textContent).toContain("Retomar");
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});
