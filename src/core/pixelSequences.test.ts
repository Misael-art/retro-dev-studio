// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  createPixelDoc, deserializePixelDoc, exportSheetPng, mdColorToCram, pixelMaskBounds, serializePixelDoc,
} from "./pixelEditor";
import {
  appendClassicClip, CLASSIC_SEQUENCES, classicSequenceHeader, classicSequenceManifest, classicSequenceSheet, generateClassicSequence, previewClassicStep, type ClassicEffect,
} from "./pixelSequences";
import { imageAnimations } from "./imageIngress";

function source(frames = 1) {
  const doc = createPixelDoc(32, 32, { frames });
  doc.palettes[0][9] = [7, 0, 0];
  doc.palettes[0][10] = [0, 7, 0];
  doc.palettes[0][11] = [0, 0, 7];
  doc.frames.forEach(({ cels }, fi) => {
    for (let y = 4; y <= 29; y++) for (let x = 8; x <= 23; x++) cels[0][y * 32 + x] = (x + y + fi) % 3 + 9;
  });
  return doc;
}
const scope = { frame: 0, layer: 0 };

describe("classic indexed sequences", () => {
  it("cycles only the specified slots, including a reverse ping-pong with no duplicate endpoints", () => {
    const doc = source(), effect = generateClassicSequence(doc, scope, "cycle", { dir: "reverse", pingPong: "yes" });
    if (effect.output !== "palette-ramp") throw new Error("expected palette steps");
    expect(effect.extraTiles).toBe(0);
    expect(effect.steps.map(step => step.palette[9])).toEqual([doc.palettes[0][9], doc.palettes[0][10], doc.palettes[0][11], doc.palettes[0][10]]);
    expect(effect.steps.every(step => step.palette[0] === doc.palettes[0][0] && step.palette[8] === doc.palettes[0][8])).toBe(true);
    expect(previewClassicStep(doc, 0, effect, 0, 1).frames).toBe(doc.frames);
    expect(classicSequenceManifest(effect)).toMatchObject({
      output: "palette-ramp", firstWritableIndex: 9, lastWritableIndex: 11, transparentIndex: 0,
      steps: effect.steps.map(({ phase, durationMs, palette }) => ({ phase, durationMs, colors: palette.slice(9, 12) })),
    });
    expect(classicSequenceHeader("fox", effect)).toContain(String(mdColorToCram(doc.palettes[0][9])));
    expect(() => generateClassicSequence(doc, scope, "cycle", { start: 0 })).toThrow("fora do intervalo");
  });

  it("restores PAL0 after impact and accelerates charge pulses", () => {
    const doc = source(), hit = generateClassicSequence(doc, scope, "pulse", { mode: "invert", pulses: 1, holdMs: 33 });
    const charge = generateClassicSequence(doc, scope, "pulse", { mode: "charge", pulses: 3, holdMs: 89 });
    if (hit.output !== "palette-ramp" || charge.output !== "palette-ramp") throw new Error("expected palette steps");
    expect(hit.steps.map(step => step.durationMs)).toEqual([33, 33, 33]);
    expect(hit.steps[0].palette[9]).toBe(doc.palettes[0][15]);
    expect(hit.steps[1].palette[9]).toEqual([0, 7, 7]);
    expect(hit.steps[2].palette).toBe(doc.palettes[0]);
    expect(charge.loop).toBe(true);
    expect(charge.steps[0].durationMs).toBeGreaterThan(charge.steps[4].durationMs);
  });

  it("requires a dedicated rim index to produce directional light without changing a tile", () => {
    const doc = source(2);
    expect(() => generateClassicSequence(doc, scope, "silhouette", { rimDir: "left", rimIndex: 9 })).toThrow("índice exclusivo");
    doc.frames.forEach(({ cels }) => {
      for (let y = 4; y <= 29; y++) cels[0][y * 32 + 8] = 15;
    });
    const effect = generateClassicSequence(doc, { ...scope, allFrames: true }, "silhouette", { rimDir: "left", rimIndex: 15, fillIndex: 2 });
    if (effect.output !== "palette-ramp") throw new Error("expected palette steps");
    expect(effect.steps[0].palette[9]).toBe(doc.palettes[0][2]);
    expect(effect.steps[0].palette[15]).toBe(doc.palettes[0][15]);
    expect(effect.steps[0].palette[0]).toBe(doc.palettes[0][0]);
    expect(effect.extraTiles).toBe(0);
  });

  it("bakes all requested poses and counts only patterns beyond the source atlas", () => {
    const doc = source(5);
    const all = Object.keys(CLASSIC_SEQUENCES) as ClassicEffect[];
    for (const effect of all.filter(id => CLASSIC_SEQUENCES[id].output === "baked-frames")) {
      const sequence = generateClassicSequence(doc, { ...scope, allFrames: true }, effect, { frames: effect === "shine" ? 6 : 7, stepMs: 50 });
      if (sequence.output !== "baked-frames") throw new Error("expected indexed frames");
      const phases = effect === "shine" ? 6 : 7;
      expect(sequence.frames).toHaveLength(5 * phases);
      expect(sequence.frames[phases]).toMatchObject({ sourceIndex: 1, phase: 0, durationMs: 50 });
      expect(sequence.frames.every(frame => frame.cel.length === 1024 && frame.cel.every(index => index < 16))).toBe(true);
      expect(sequence.extraTiles).toBe(sequence.patterns.length - sequence.originalTiles);
      expect(sequence.layouts.every(layout => layout.empty.length + layout.tiles.length === 16)).toBe(true);
      expect(classicSequenceManifest(sequence).output).toBe("baked-frames");
    }
  });

  it("reverses the beam for materialization, keeps the feet for squash, and preserves legs during breathing", () => {
    const doc = source();
    const read = (name: ClassicEffect, params = {}) => {
      const sequence = generateClassicSequence(doc, scope, name, params);
      if (sequence.output !== "baked-frames") throw new Error("expected indexed frames");
      return sequence;
    };
    const out = read("beam", { beamWidthPx: 2 }), materialize = read("beam", { mode: "in" });
    expect(materialize.frames.map(frame => frame.cel)).toEqual(out.frames.map(frame => frame.cel).reverse());
    expect(out.layouts[7].empty).toHaveLength(8);
    expect(out.frames[7].cel.filter(Boolean)).toHaveLength(64);
    for (const mode of ["squash", "stretch"]) {
      const pixels = read("squash", { mode }).frames[3].cel;
      const bounds = pixelMaskBounds(pixels, 32)!;
      expect(bounds.y + bounds.h - 1).toBe(29);
    }
    const breathing = read("breathe", { waistY: 16 });
    expect(breathing.frames[4].cel.slice(16 * 32)).toEqual(doc.frames[0].cels[0].slice(16 * 32));
    expect(breathing.frames[4].cel).not.toEqual(doc.frames[0].cels[0]);
  });

  it("matches the scanline formula and keeps hologram frames deterministic for a seed", () => {
    const doc = source(), wave = generateClassicSequence(doc, scope, "wave", { frames: 4, amplitudePx: 2, wavelengthPx: 8 });
    if (wave.output !== "baked-frames") throw new Error("expected indexed frames");
    expect(wave.frames[0].cel[6 * 32 + 6]).toBe(doc.frames[0].cels[0][6 * 32 + 8]);
    const sample = (seed: number) => generateClassicSequence(doc, scope, "glitch", { seed, tearRate: 100 });
    expect(sample(42)).toEqual(sample(42));
    expect(sample(42)).not.toEqual(sample(43));
  });

  it("moves a shine band through the chosen indices without changing the mask", () => {
    const doc = source();
    const sequence = generateClassicSequence(doc, scope, "shine", { frames: 6, targetIndices: "9", brightenMap: "9→15" });
    if (sequence.output !== "baked-frames") throw new Error("expected indexed frames");
    const original = doc.frames[0].cels[0];
    expect(sequence.frames[0].cel).toEqual(original);
    expect(sequence.frames[5].cel).toEqual(original);
    expect(sequence.frames[2].cel.some(value => value === 15)).toBe(true);
    expect(sequence.frames.every(frame => frame.cel.every((value, i) => value === original[i] || (original[i] === 9 && value === 15)))).toBe(true);
  });

  it("validates the contract for PAL0, the canvas, and scope", () => {
    const doc = source();
    expect(() => generateClassicSequence(createPixelDoc(16, 32), scope, "wave")).toThrow("32×32");
    expect(() => generateClassicSequence(doc, { ...scope, color: 9 }, "wave")).toThrow("isolamento");
    doc.frames[0].cels[0][0] = 17;
    expect(() => generateClassicSequence(doc, scope, "pulse")).toThrow("PAL0");
  });

  it("exports the fixed-size PNG and reopens a named clip apart from idle", async () => {
    const doc = source(2), effect = generateClassicSequence(doc, { ...scope, allFrames: true }, "slash", { frames: 3, stepMs: 50 });
    if (effect.output !== "baked-frames") throw new Error("expected indexed frames");
    const png = await exportSheetPng(classicSequenceSheet(doc, effect));
    expect([png.width, png.height, png.line]).toEqual([192, 32, 0]);
    expect(classicSequenceHeader("fox", effect)).toContain("fox_fx_slash_patterns[][32]");
    const appended = appendClassicClip(doc, 0, effect, ["fx_slash"]);
    expect(appended.frames.slice(0, 2)).toEqual(doc.frames);
    const reopened = deserializePixelDoc(serializePixelDoc(appended));
    const animations = imageAnimations(undefined, reopened);
    expect(animations.idle.frames).toEqual([0, 1]);
    expect(animations.fx_slash_2).toMatchObject({ frames: [2, 3, 4, 5, 6, 7], frame_durations: [3, 3, 3, 3, 3, 3], loop: false });
    expect(imageAnimations(animations, reopened, reopened)).toEqual(animations);
  });
});
