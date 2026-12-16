import { describe, expect, it } from "vitest";
import { addFrame, addLayer, analyzeHardware, analyzeTileReuse, compositeFrame, createPixelDoc, deserializePixelDoc, flipCel, floodFill, pixelCss, pixelIndex, removePixelBackground, serializePixelDoc } from "./pixelEditor";
import { addPixelBorder, addPixelSilhouette, applyPixelEffect, applyPixelZoom, buildPixelZoomTable, DEFAULT_PIXEL_ZOOM, collagePixelDoc, cropPixelDoc, ditherTransparency, duplicatePixelLayer, erasePixelRegion, makeColorTransparent, mergePixelLayerDown, pixelZoomSource, planPixelZoom, remapPixelIndices, PIXEL_EFFECTS, rotateIndexedSelection, rotatePixelDoc, scalePixelDoc, unifyPixelPalettes, fitPixelDoc, enablePixelPalette, disablePixelPalette, clearUnusedPixelColors } from "./pixelImageOps";

function artwork() {
  let doc = createPixelDoc(16, 8);
  doc.palettes[0][1] = [7, 0, 0]; doc.palettes[0][2] = [0, 0, 7];
  doc.frames[0].cels[0][0] = 1; doc.frames[0].cels[0][1] = 1; doc.frames[0].cels[0][2] = 2;
  doc = addFrame(doc, 0, true); doc.frames[0].durationMs = 123; doc.frames[1].durationMs = 267;
  doc = addLayer(doc, "Oculta"); doc.layers[1].visible = false; doc.frames[0].cels[1][0] = 1;
  return doc;
}

describe("indexed image operations preserve the editing contract", () => {
  it("makes only the requested colors and checkerboard phase transparent", () => {
    const doc = artwork();
    doc.frames[0].cels[0][3] = 1;
    const scope = { frame: 0, layer: 0, allFrames: false, rect: { x: 0, y: 0, w: 3, h: 1 } };
    const ghost = ditherTransparency(doc, scope, 0);
    const threshold = makeColorTransparent(doc, scope, 1);
    expect([...ghost.frames[0].cels[0].slice(0, 4)]).toEqual([0, 1, 0, 1]);
    expect([...threshold.frames[0].cels[0].slice(0, 4)]).toEqual([0, 0, 2, 1]);
    for (const candidate of [ghost, threshold]) {
      expect(candidate.palettes).toBe(doc.palettes);
      expect(candidate.frames[1]).toBe(doc.frames[1]);
      expect(candidate.frames[0].cels[1]).toBe(doc.frames[0].cels[1]);
    }
    expect([...doc.frames[0].cels[0].slice(0, 4)]).toEqual([1, 1, 2, 1]);
    expect(makeColorTransparent(doc, scope, 0)).toBe(doc);
    expect(makeColorTransparent(doc, { ...scope, color: 2 }, 1)).toBe(doc);
  });

  it("rotates indexed pixels around the numeric pivot within the selected area", () => {
    const doc = artwork();
    doc.frames[0].cels[0][3] = 2;
    const scope = { frame: 0, layer: 0, allFrames: false, rect: { x: 0, y: 0, w: 3, h: 3 } };
    const pivot = { x: 1, y: 1 };
    const rotated = rotateIndexedSelection(doc, scope, 90, pivot);
    const cel = rotated.frames[0].cels[0];
    expect([cel[0], cel[1], cel[2], cel[3], cel[18], cel[34]]).toEqual([0, 0, 1, 2, 1, 2]);
    expect(rotated.frames[1]).toBe(doc.frames[1]);
    expect(rotated.frames[0].cels[1]).toBe(doc.frames[0].cels[1]);
    expect(rotated.palettes).toBe(doc.palettes);
    expect(rotateIndexedSelection(doc, scope, 360, pivot)).toBe(doc);
  });

  it("fits every cel inside a smaller frame and keeps sparse and hidden content recoverable", () => {
    const doc = createPixelDoc(64, 56, { frames: 53 });
    doc.originalSource = "original.gif";
    doc.frames.forEach((f, i) => { f.cels[0][55 * 64 + 63] = i % 15 + 1; f.durationMs = 40 + i * 10; });
    const before = serializePixelDoc(doc);
    for (const [w, h] of [[8, 8], [32, 16], [320, 224]]) {
      const next = fitPixelDoc(doc, w, h);
      expect(next.frames).toHaveLength(53);
      expect(next.frames.every(f => f.cels.every(c => c.some(v => v > 0)))).toBe(true);
      expect(next.frames.map(f => f.durationMs)).toEqual(doc.frames.map(f => f.durationMs));
      expect(next.originalSource).toBe("original.gif");
    }
    expect(serializePixelDoc(fitPixelDoc(doc, 64, 56))).toBe(before);
    expect(serializePixelDoc(doc)).toBe(before);
    expect(() => fitPixelDoc(doc, Infinity, 8)).toThrow();
  });

  it("only clears unused palette colors and refuses removing banks used in hidden or later frames", () => {
    let doc = artwork(); doc.palettes[0][15] = [7, 7, 7];
    doc = enablePixelPalette(doc, 2);
    expect(doc.palettes[2].slice(1).every(c => c.every(v => v === 0))).toBe(true);
    expect(disablePixelPalette(doc, 2).paletteLines).toEqual([0]);
    doc.frames[1].cels[1][10] = 33; doc.palettes[2][1] = [0, 7, 0];
    const before = serializePixelDoc(doc), next = clearUnusedPixelColors(doc, 0);
    expect(next.palettes[0][1]).toEqual([7, 0, 0]);
    expect(next.palettes[0][15]).toEqual([0, 0, 0]);
    expect(next.frames).toEqual(doc.frames);
    expect(() => disablePixelPalette(doc, 2)).toThrow();
    expect(serializePixelDoc(doc)).toBe(before);
    const unified = unifyPixelPalettes(doc);
    expect(unified.paletteLines).toEqual([0]);
    expect(unified.palettes[2].slice(1).every(c => c.every(v => v === 0))).toBe(true);
    expect(() => disablePixelPalette(createPixelDoc(8, 8), 0)).toThrow();
  });
  it("unifies different banks without losing alpha, hidden cels, frame timing or provenance", () => {
    const doc = artwork(); doc.originalSource = ".rds/art-sources/source.png";
    doc.palettes[2][1] = [0, 7, 0]; doc.frames[1].cels[1][2] = 33;
    const before = serializePixelDoc(doc), next = unifyPixelPalettes(doc);
    expect(serializePixelDoc(doc)).toBe(before);
    expect(next.originalSource).toBe(doc.originalSource);
    expect(next.layers[1].visible).toBe(false);
    expect(next.frames.map(f => f.durationMs)).toEqual([123, 267]);
    next.frames.forEach((frame, fi) => frame.cels.forEach((cel, li) => cel.forEach((value, i) => {
      expect(value).toBeLessThan(16);
      expect(Boolean(value)).toBe(Boolean(doc.frames[fi].cels[li][i]));
      if (value) expect(pixelCss(next, value)).toBe(pixelCss(doc, doc.frames[fi].cels[li][i]));
    })));
  });
  it("filters only the region/color and protects other frames and hidden layers", () => {
    const doc = artwork(), before = serializePixelDoc(doc);
    const result = applyPixelEffect(doc, { frame: 0, layer: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, color: 1 }, "invert").doc;
    expect(pixelCss(result, result.frames[0].cels[0][0])).toBe("#00ffff");
    expect(pixelCss(result, result.frames[0].cels[0][1])).toBe("#ff0000");
    expect(pixelCss(result, result.frames[0].cels[0][2])).toBe("#0000ff");
    expect(pixelCss(result, result.frames[1].cels[0][0])).toBe("#ff0000");
    expect(pixelCss(result, result.frames[0].cels[1][0])).toBe("#ff0000");
    expect(result.frames.map(f => f.durationMs)).toEqual([123, 267]);
    expect(serializePixelDoc(doc)).toBe(before);
  });

  it("approximates when protected colors occupy every slot instead of recoloring consumers", () => {
    const doc = createPixelDoc(8, 8);
    for (let i = 1; i < 16; i++) doc.palettes[0][i] = [i % 8, 0, 0];
    doc.frames[0].cels[0].set(Array.from({ length: 64 }, (_, i) => i % 15 + 1));
    const result = applyPixelEffect(doc, { frame: 0, layer: 0, rect: { x: 0, y: 0, w: 1, h: 1 } }, "invert");
    expect(result.doc.palettes).toEqual(doc.palettes);
    expect(result.approximated).toBe(1);
    expect(result.doc.frames[0].cels[0].slice(1)).toEqual(doc.frames[0].cels[0].slice(1));
  });

  it("all presets preserve transparency, geometry and unedited frame timings", () => {
    const doc = artwork();
    for (const effect of PIXEL_EFFECTS) {
      const next = applyPixelEffect(doc, { frame: 0, layer: 0 }, effect.id).doc;
      expect([next.width, next.height]).toEqual([16, 8]);
      expect(next.frames.map(f => f.durationMs)).toEqual([123, 267]);
      expect(next.frames[0].cels[0][30]).toBe(0);
      expect(next.palettes.flat(2).every(c => Number.isInteger(c) && c >= 0 && c <= 7)).toBe(true);
    }
    const large = createPixelDoc(512, 512);
    large.frames = Array.from({length:17}, () => large.frames[0]);
    expect(() => applyPixelEffect(large, { frame: 0, layer: 0, allFrames: true }, "blur")).toThrow("4 milhões");
  });

  it("crop pads only the selected rectangle and scales/rotates every animation cel", () => {
    const doc = artwork(); doc.originalSource = ".rds/art-sources/preserved.png";
    const cropped = cropPixelDoc(doc, { x: 1, y: 0, w: 2, h: 3 });
    expect([cropped.width, cropped.height]).toEqual([8, 8]);
    expect([...cropped.frames[0].cels[0].slice(0, 3)]).toEqual([1, 2, 0]);
    const scaled = scalePixelDoc(doc, 32, 16);
    expect([...scaled.frames[0].cels[0].slice(0, 6)]).toEqual([1, 1, 1, 1, 2, 2]);
    const rotated = rotatePixelDoc(doc);
    expect([rotated.width, rotated.height]).toEqual([8, 16]);
    expect(rotated.frames[0].cels[0][7]).toBe(1);
    expect(rotated.originalSource).toBe(doc.originalSource);
    expect(rotated.frames[1].durationMs).toBe(267);
    expect(() => scalePixelDoc(doc, Infinity, 16)).toThrow();
    expect(() => scalePixelDoc(doc, 8192, 8192)).toThrow();
  });

  it("duplicates independent cels and merging visible layers preserves the composite", () => {
    const doc = artwork(); doc.layers[1].visible = true; doc.frames[0].cels[1][2] = 1;
    const copy = duplicatePixelLayer(doc, 0);
    copy.frames[0].cels[1][0] = 2;
    expect(doc.frames[0].cels[0][0]).toBe(1);
    const merged = mergePixelLayerDown(doc, 1);
    expect(compositeFrame(merged, 0)).toEqual(compositeFrame(doc, 0));
    doc.layers[1].visible = false;
    expect(() => mergePixelLayerDown(doc, 1)).toThrow(/ocultas/);
  });

  it("color erasure keeps enclosed holes and respects frame/region scope", () => {
    const doc = createPixelDoc(8, 8); doc.frames[0].cels[0].fill(1);
    for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) if (y === 2 || y === 5 || x === 2 || x === 5) doc.frames[0].cels[0][y * 8 + x] = 2;
    const next = erasePixelRegion(doc, { frame: 0, layer: 0 }, 0, 0, 0);
    expect(next.frames[0].cels[0][0]).toBe(0);
    expect(next.frames[0].cels[0][3 * 8 + 3]).toBe(1);
    expect(doc.frames[0].cels[0][0]).toBe(1);
    expect(erasePixelRegion(doc, { frame: 0, layer: 0, color: 2 }, 0, 0, 0)).toBe(doc);
  });

  it("automatic background removal honors the current frame/layer while protecting other consumers", () => {
    let doc = createPixelDoc(8, 8, { frames: 2 });
    doc.frames.forEach(f => { f.cels[0].fill(1); f.cels[0][27] = 2; });
    doc = addLayer(doc, "Protect"); doc.frames.forEach(f => f.cels[1].fill(1));
    const next = removePixelBackground(doc, 0, { frame: 0, layer: 0 });
    expect(next.frames[0].cels[0][0]).toBe(0); expect(next.frames[0].cels[0][27]).toBe(2);
    expect(next.frames[1].cels[0]).toEqual(doc.frames[1].cels[0]);
    expect(next.frames[0].cels[1]).toEqual(doc.frames[0].cels[1]);
  });

  it("bucket cannot escape a selection and enter it again around an external wall", () => {
    const pixels = new Uint8Array(64).fill(1);
    for (let y = 0; y < 5; y++) pixels[y * 8 + 3] = 2;
    const filled = floodFill(pixels, 8, 8, 0, 0, 3, { x: 0, y: 0, w: 8, h: 4 });
    expect(filled[0]).toBe(3); expect(filled[4]).toBe(1); expect(filled[7 * 8]).toBe(1);
  });

  it("collage and border are independent layers without replacing existing colors", () => {
    const doc = artwork(), source = createPixelDoc(8, 8); source.originalSource = "preserved-input"; source.frames[0].cels[0][0] = 1;
    const next = collagePixelDoc(doc, source, 0, 0);
    expect(next.layers.length).toBe(doc.layers.length + 1);
    expect(next.layers[next.layers.length - 1].originalSource).toBe("preserved-input");
    expect(next.palettes).toEqual(doc.palettes);
    expect(next.frames[1].cels[next.layers.length - 1].some(v => v > 0)).toBe(false);
    const bordered = addPixelBorder(doc, { frame: 0, layer: 0 }, 2, 1, false);
    expect(bordered.frames[0].cels[0]).toEqual(doc.frames[0].cels[0]);
    expect(bordered.frames[0].cels[2][0]).toBe(2);
    expect(bordered.frames[0].cels[2][3 * 16 + 3]).toBe(0);
    expect(() => collagePixelDoc(doc, addFrame(addFrame(source, 0, true), 0, true), 0, 0)).toThrow(/quantidade de quadros/);
    expect(() => collagePixelDoc(doc, addFrame(source, 0, true), 0, 0)).toThrow(/durações diferentes/);
  });

  it("maps exact, mirrored and bank-independent tile reuse without mutating the image", () => {
    const doc = createPixelDoc(24, 8), pixels = doc.frames[0].cels[0];
    const pattern = new Uint8Array(64); pattern[0] = 1; pattern[1] = 2; pattern[9] = 3;
    const mirror = flipCel(pattern, 8, 8, true);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { pixels[y * 24 + x] = pattern[y * 8 + x]; pixels[y * 24 + 8 + x] = mirror[y * 8 + x]; pixels[y * 24 + 16 + x] = pattern[y * 8 + x] ? pattern[y * 8 + x] + 16 : 0; }
    const before = new Uint8Array(pixels), tiles = analyzeTileReuse(doc, pixels);
    expect(tiles.map(t => t.pattern)).toEqual([0, 0, 0]);
    expect(tiles[1].flip).toBe("horizontal");
    expect(tiles[0].copies).toBe(3);
    expect(analyzeHardware(doc, 0).uniqueTiles).toBe(1);
    expect(pixels).toEqual(before);
  });
});

describe("authoring effects for indexed sprites", () => {
  it("uses the active bank for Bayer and marks exactly the approximated pixels of each frame", () => {
    const doc = createPixelDoc(8, 8, { frames: 2 });
    doc.palettes[0] = doc.palettes[0].map(() => [0, 0, 0]);
    doc.palettes[0][2] = [7, 7, 7];
    doc.palettes[0][3] = [7, 0, 0];
    doc.frames.forEach(frame => frame.cels[0].fill(3));
    const mask = Uint8Array.from({ length: 64 }, (_, i) => Number(i % 8 < 4));
    const scope = { frame: 0, layer: 0, allFrames: true, mask };
    const result = applyPixelEffect(doc, scope, "grayscale", { bayer: 2, strength: 1 });
    expect(result.doc.palettes).toEqual(doc.palettes);
    expect(result.approximated).toBe(64);
    expect(result.masks.get(0)).toEqual(mask);
    expect(result.masks.get(1)).toEqual(mask);
    const output = result.doc.frames[0].cels[0];
    expect(new Set([...output].filter((_, i) => mask[i]))).toEqual(new Set([1, 2]));
    expect(output[4]).toBe(3);
    expect(result.doc.frames[1].cels[0]).toEqual(output);
    expect(applyPixelEffect(doc, scope, "grayscale", { bayer: 4, strength: 1 }).doc.frames[0].cels[0]).not.toEqual(output);
  });

  it("remaps indexes simultaneously and preserves transparency, scope, and the palette", () => {
    const doc = artwork(), swap = Array.from({ length: 15 }, (_, i) => i + 1);
    swap[0] = 2; swap[1] = 1;
    doc.frames[0].cels[0][3] = 17;
    const scope = { frame: 0, layer: 0 };
    const next = remapPixelIndices(doc, scope, 0, swap);
    expect([...next.frames[0].cels[0].slice(0, 5)]).toEqual([2, 2, 1, 17, 0]);
    expect(next.frames[1]).toBe(doc.frames[1]);
    expect(next.palettes).toBe(doc.palettes);
    const presets = [{ name: "Dano", line: 0, slots: swap }];
    const reopened = deserializePixelDoc(serializePixelDoc({ ...next, paletteSwaps: presets, colorRamps: { 0: [2, 7, 1] } }));
    expect(reopened.paletteSwaps).toEqual(presets);
    expect(reopened.colorRamps).toEqual({ 0: [2, 7, 1] });
  });

  it("adds only the requested contour or shadow indexes without painting over original art", () => {
    const doc = createPixelDoc(8, 8);
    doc.frames[0].cels[0][27] = 3;
    const scope = { frame: 0, layer: 0 };
    const outline = addPixelSilhouette(doc, scope, 6, [[1, 0], [0, 1], [-1, 0], [0, -1]]);
    expect([...outline.frames[0].cels[0]].flatMap((pixel, i) => pixel === 6 ? [i] : [])).toEqual([19, 26, 28, 35]);
    const shadow = addPixelSilhouette(doc, scope, 9, [[2, 1]]);
    expect(shadow.frames[0].cels[0][37]).toBe(9);
    expect(shadow.frames[0].cels[0][27]).toBe(3);
  });

  it.each([[4, [32, 29, 26, 23]], [6, [32, 27, 22, 17]]] as const)(
    "shares monotonic %i-division cuts between manual levels, saved originals, and the tile manifest",
    (divisions, sizes) => {
      const doc = createPixelDoc(32, 32, { frames: 5 });
      doc.frames.forEach((frame, i) => { frame.cels[0].fill(i + 1); frame.durationMs = 60 + i; });
      const options = { ...DEFAULT_PIXEL_ZOOM, divisions };
      const scope = { frame: 0, layer: 0, allFrames: true };
      const track = pixelZoomSource(doc, 0);
      const plan = planPixelZoom(doc, track.sourceFrames, options);
      expect(plan.map(stage => [stage.width, stage.height])).toEqual(sizes.map(size => [size, size]));
      const table = buildPixelZoomTable(doc, 0, track, plan, options, true);
      const raw = buildPixelZoomTable(doc, 0, track, plan, options, false);
      expect(table.manifest.patterns.length).toBeLessThan(raw.manifest.patterns.length);
      let edited = doc;
      for (let level = 1; level <= 3; level++) {
        const step = plan[level], previous = plan[level - 1];
        expect(step.columns.every(i => previous.columns.includes(i))).toBe(true);
        expect(step.rows.every(i => previous.rows.includes(i))).toBe(true);
        edited = applyPixelZoom(edited, scope, pixelZoomSource(edited, 0), step, options);
        expect(edited.frames).toEqual(table.sheet.frames.slice(level * 5, level * 5 + 5));
        expect(edited.frames.every(frame => frame.cels[0].subarray(31 * 32).some(value => pixelIndex(value)))).toBe(true);
      }
      const empty = table.manifest.levels[3].frames[0].empty;
      expect(empty).toEqual(divisions === 4 ? [0, 1, 2, 3] : [0, 1, 2, 3, 7, 11, 15]);
      const reopened = deserializePixelDoc(serializePixelDoc(edited));
      expect(pixelZoomSource(reopened, 0).sourceFrames.every(source => source.level === 3)).toBe(true);
      expect(applyPixelZoom(reopened, scope, pixelZoomSource(reopened, 0), plan[0], options).frames).toEqual(doc.frames);
    },
  );

  it("keeps a single-pixel support and respects the floor and per-frame scope", () => {
    const doc = createPixelDoc(32, 32, { frames: 2 });
    doc.frames.forEach(frame => { frame.cels[0][20 * 32 + 15] = 3; });
    const options = { ...DEFAULT_PIXEL_ZOOM, minimum: 28 };
    const source = pixelZoomSource(doc, 0);
    const stages = planPixelZoom(doc, source.sourceFrames, options);
    expect(stages).toHaveLength(2);
    expect(stages[1].rows).toContain(20);
    expect(stages[1].columns).toContain(15);
    const preview = applyPixelZoom(doc, { frame: 0, layer: 0 }, source, stages[1], options);
    expect(preview.frames[0].cels[0].subarray(20 * 32, 21 * 32).some(value => value === 3)).toBe(true);
    expect(preview.frames[1]).toBe(doc.frames[1]);
  });
});

it("opens complementary holes in 16 × 16 sprites without touching the original or another frame", () => {
  const doc = addFrame(createPixelDoc(16, 16), 0, true);
  const source = doc.frames[0].cels[0];
  source.fill(3);
  const scope = { frame: 0, layer: 0, allFrames: false };
  const [even, odd] = ([0, 1] as const).map(phase => ditherTransparency(doc, scope, phase));
  for (const variant of [even, odd]) {
    expect(variant.frames[0].cels[0].filter(index => index === 0)).toHaveLength(128);
    expect(variant.frames[1]).toBe(doc.frames[1]);
    expect(variant.palettes).toBe(doc.palettes);
  }
  expect(source.every((pixel, i) => pixel === 3 && even.frames[0].cels[0][i] + odd.frames[0].cels[0][i] === 3)).toBe(true);
  const mask = new Uint8Array(256);
  for (const i of [0, 2, 16, 17, 34]) mask[i] = 1;
  const partial = ditherTransparency(doc, { ...scope, mask, rect: { x: 0, y: 0, w: 2, h: 2 } }, 0);
  expect([...partial.frames[0].cels[0]].flatMap((pixel, i) => pixel ? [] : [i])).toEqual([0, 17]);
  doc.layers[0].locked = true;
  expect(ditherTransparency(doc, scope, 1)).toBe(doc);
});
