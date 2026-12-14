import { describe, expect, it } from "vitest";

import type { Scene } from "./ipc/sceneService";
import { partitionSpritesByView, predictScanlineFlicker, scanlinePixelLimit, spriteSpansFromScene, VISIBLE_NTSC_LINES } from "./scanlineSpriteMap";

const budget = { spriteLimit: 20, pixelLimit: 320, visibleLines: VISIBLE_NTSC_LINES };

function span(id: string, y: number, height = 8, width = 16, x = 0) {
  return { id, x, y, height, width };
}

describe("predictScanlineFlicker", () => {
  it.each([
    ["megadrive", 256, 16], ["megadrive", 320, 20], ["sms", 256, 8], ["snes", 256, 32],
  ] as const)("compares a full line with one more piece on %s at %i px", (target, width, limit) => {
    const profile = { visibleLines: target === "sms" ? 192 : 224, spriteLimit: limit, pixelLimit: scanlinePixelLimit(target, width) };
    const pieces = Array.from({ length: limit }, (_, i) => span(String(i), 32, 8, 8, i * 8));
    const atLimit = predictScanlineFlicker(pieces, profile);
    const excess = predictScanlineFlicker([...pieces, span("extra", 32, 8, 8)], profile);
    expect(atLimit.peakSprites).toBe(limit);
    expect(atLimit.overflows).toHaveLength(0);
    expect(excess.overflows[0]).toMatchObject({ line: 32, sprites: limit + 1, reason: "sprites" });
  });

  it("flags lines with more sprites than the target and keeps the rest quiet", () => {
    const spans = Array.from({ length: 21 }, (_, index) => span(`s${index}`, 40, 8, 8));
    const map = predictScanlineFlicker(spans, budget);
    expect(map.peakSprites).toBe(21);
    expect(map.peakLine).toBe(40);
    expect(map.overflows.map((row) => row.line)).toEqual([40, 41, 42, 43, 44, 45, 46, 47]);
    expect(map.overflows[0]).toMatchObject({ sprites: 21, reason: "sprites" });
  });

  it("flags a line whose sprite widths pass the pixel budget while the count is legal", () => {
    const map = predictScanlineFlicker([span("a", 10, 8, 200), span("b", 10, 8, 200)], budget);
    expect(map.overflows).toHaveLength(8);
    expect(map.overflows[0]).toMatchObject({ line: 10, sprites: 2, pixels: 400, reason: "pixels" });
  });

  it("clips sprites that start above the screen and ignores a span that misses the visible area", () => {
    const map = predictScanlineFlicker([span("above", -4, 8, 16), span("below", 224, 16, 16)], budget);
    expect(map.peakLine).toBe(0);
    expect(map.peakSprites).toBe(1);
    expect(map.overflows).toEqual([]);
  });

  it("uses the spec pixel ceilings", () => {
    expect(scanlinePixelLimit("megadrive")).toBe(320);
    expect(scanlinePixelLimit("snes")).toBe(272);
    expect(scanlinePixelLimit("sms")).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("partitionSpritesByView", () => {
  const view = { x: 0, y: 0, width: 320, height: 224 };

  it("keeps a sprite inside the frame and one within the 32 px margin, and parks the rest", () => {
    const inside = span("in", 40, 16, 16, 10);
    const margin = span("edge", 40, 16, 16, 320);
    const far = span("far", 40, 16, 16, 400);
    const split = partitionSpritesByView([inside, margin, far], view);
    expect(split.active.map((item) => item.id)).toEqual(["in", "edge"]);
    expect(split.outside.map((item) => item.id)).toEqual(["far"]);
    const map = predictScanlineFlicker(split.active, budget);
    expect(map.peakSprites).toBe(2);
    expect(map.overflows).toEqual([]);
  });

  it("counts every sprite when the scene has no camera", () => {
    const spans = [span("a", 0, 8, 8, 900)];
    expect(partitionSpritesByView(spans, null).outside).toEqual([]);
    expect(partitionSpritesByView(spans, null).active).toEqual(spans);
  });
});

describe("spriteSpansFromScene", () => {
  it("skips a sprite on a hidden layer and counts a meta-sprite as one span", () => {
    const scene = {
      scene_id: "s",
      entities: [
        { entity_id: "shown", transform: { x: 0, y: 8 }, components: { sprite: { asset: "a", frame_width: 16, frame_height: 16 } } },
        { entity_id: "hidden", transform: { x: 0, y: 8 }, components: { sprite: { asset: "b", frame_width: 16, frame_height: 16 } } },
        { entity_id: "meta", transform: { x: 0, y: 8 }, components: { sprite: { asset: "c", frame_width: 32, frame_height: 32, meta_sprite: true } } },
      ],
      background_layers: [],
      layers: [
        { id: "on", name: "On", kind: "sprite", visible: true, locked: false, depth: 0, entity_ids: ["shown", "meta"] },
        { id: "off", name: "Off", kind: "sprite", visible: false, locked: false, depth: 1, entity_ids: ["hidden"] },
      ],
    } as Scene;
    const collected = spriteSpansFromScene(scene);
    expect(collected.spans.map((item) => item.id)).toEqual(["shown", "meta"]);
    expect(collected.metaSpriteCount).toBe(1);
  });
});
