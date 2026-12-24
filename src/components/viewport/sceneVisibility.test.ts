import { describe, expect, it } from "vitest";
import type { Scene } from "../../core/ipc/sceneService";
import { sceneVisibility } from "./sceneVisibility";

const scene = {
  scene_id: "main",
  background_layers: [{ layer_id: "sky" }],
  entities: [
    { entity_id: "floor", components: { tilemap: {} } },
    { entity_id: "trees", components: { tilemap: {} } },
    { entity_id: "status", components: { tilemap: {} } },
    { entity_id: "fox", components: { sprite: {} } },
  ],
} as unknown as Scene;

describe("scene preview visibility", () => {
  it("uses resolved MD planes and keeps unassigned background artwork separate", () => {
    const { options, tilemapGroups } = sceneVisibility("megadrive", scene);
    expect([...tilemapGroups]).toEqual([["floor", "BG_B"], ["trees", "BG_A"], ["status", "WINDOW"]]);
    expect(options.map(({ id }) => id)).toEqual(["sprites", "BG_A", "BG_B", "WINDOW", "artwork", "backdrop"]);
    expect(sceneVisibility("megadrive", null).options.some(({ id }) => id === "WINDOW")).toBe(false);
  });

  it("represents the SMS background and the three SNES Mode 1 slots", () => {
    const sms = sceneVisibility("sms", scene);
    expect(sms.options.map(({ id }) => id)).toEqual(["sprites", "sms", "backdrop"]);
    expect(new Set(sms.tilemapGroups.values())).toEqual(new Set(["sms"]));

    const snes = sceneVisibility("snes", scene);
    expect([...snes.tilemapGroups.values()]).toEqual(["BG1", "BG2", "BG3"]);
    expect(snes.options.map(({ id }) => id)).toEqual(["sprites", "BG1", "BG2", "BG3", "artwork", "backdrop"]);
  });
});
