// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  addFrame,
  addLayer,
  analyzeHardware,
  buildSheetIndices,
  compositeFrame,
  constrainLine,
  createPixelDoc,
  createPixelLayerGroup,
  deserializePixelDoc,
  drawEllipse,
  drawRect,
  drawStroke,
  enableSpriteFields,
  encodeIndexedPng,
  exportPixelAsset,
  exportSheetPng,
  flipCel,
  floodFill,
  mdColorToCram,
  movePixelLayerGroup,
  packIndexedScanlines,
  packPixel,
  paletteToC,
  pixelFrameHeight,
  quantizeRgba,
  readSpriteField,
  removePixelBackground,
  replaceCel,
  resLine,
  resizeDoc,
  rotateCel,
  serializePixelDoc,
  selectPixelColor,
  selectPixelPolygon,
  shadeValue,
  shiftCel,
  setPixelLayerGroup,
  transformDoc,
  ungroupPixelLayers,
  writeSpriteField,
} from "./pixelEditor";
import { applyPixelEffect, cropPixelDoc, erasePixelRegion, fitPixelDoc, mergePixelLayerDown } from "./pixelImageOps";

describe("pixelEditor", () => {
  it("N04 projects the PNG to RGB222 only on request and preserves editable colors", async () => {
    const doc = createPixelDoc(8, 8);
    doc.palettes[0][1] = [2, 4, 7];
    doc.frames[0].cels[0].fill(1);
    const original = await exportPixelAsset(doc);
    const sms = await exportPixelAsset(doc, "rgb222");
    // PNG signature + IHDR + length/type of PLTE, then transparent slot 0.
    expect(Array.from(original.png.slice(44, 47))).toEqual([73, 146, 255]);
    expect(Array.from(sms.png.slice(44, 47))).toEqual([85, 170, 255]);
    expect(sms.document).toEqual(original.document);
    expect((await exportPixelAsset(deserializePixelDoc(sms.document))).png).toEqual(original.png);
    await expect(exportPixelAsset(enableSpriteFields(doc), "rgb222")).rejects.toThrow("entrelaçados");
  });

  it("persists independently edited sprite fields and keeps the scene PNG at logical size", async () => {
    const original = createPixelDoc(8, 8, { frames: 2 });
    original.frames[0].cels[0].fill(1);
    let doc = enableSpriteFields(original);
    const cel = doc.frames[0].cels[0];
    const odd = readSpriteField(cel, 8, 1);
    odd.set([2, 0]);
    doc = replaceCel(doc, 0, 0, writeSpriteField(cel, 8, 1, odd));
    expect(readSpriteField(doc.frames[0].cels[0], 8, 0)).toEqual(original.frames[0].cels[0]);
    const saved = await exportPixelAsset(doc);
    expect([saved.width, saved.height]).toEqual([16, 8]);
    const raw = JSON.parse(saved.document);
    expect(atob(raw.spriteFieldData).charCodeAt(8)).toBe(0x20);
    const reopened = deserializePixelDoc(saved.document);
    expect(reopened.frames.map(f => f.id)).toEqual(original.frames.map(f => f.id));
    expect(readSpriteField(reopened.frames[0].cels[0], 8, 1)).toEqual(odd);
    const enlarged = fitPixelDoc(reopened, 16, 32);
    expect(pixelFrameHeight(enlarged)).toBe(16);
    expect(readSpriteField(enlarged.frames[0].cels[0], 16, 0)[0]).toBe(1);
    expect(readSpriteField(enlarged.frames[0].cels[0], 16, 1)[0]).toBe(2);
    expect(analyzeHardware(doc, 0).vramBytes).toBe(64);
  });

  it("clips indexed pixels through the layer below on each frame without changing the editable drawings", () => {
    const doc = addLayer(createPixelDoc(8, 8, { frames: 2 }), "Brilho");
    doc.frames[0].cels[0][0] = 1;
    doc.frames[1].cels[0][1] = 1;
    doc.frames.forEach(frame => frame.cels[1].set([2, 2, 2]));
    doc.layers[1].clipToBelow = true;
    expect([...compositeFrame(doc, 0).slice(0, 3)]).toEqual([2, 0, 0]);
    expect([...compositeFrame(doc, 1).slice(0, 3)]).toEqual([0, 2, 0]);
    expect(buildSheetIndices(doc).indices[8 + 1]).toBe(2);
    const chain = addLayer(doc, "Reflexo");
    chain.layers[2].clipToBelow = true;
    chain.frames[0].cels[2].set([3, 3, 3]);
    expect([...compositeFrame(chain, 0).slice(0, 3)]).toEqual([3, 0, 0]);
    doc.layers[0].visible = false;
    expect(compositeFrame(doc, 1).every(value => value === 0)).toBe(true);
    expect([...doc.frames[1].cels[1].slice(0, 3)]).toEqual([2, 2, 2]);
  });

  it("keeps each frame's drawing with its layer when adding, moving and leaving groups", () => {
    let doc = createPixelLayerGroup(createPixelDoc(8, 8, { frames: 2 }), 0);
    const group = doc.layerGroups![0];
    doc = addLayer(doc, "Roupa", group.id);
    doc = addLayer(doc, "Poeira");
    doc = addLayer(doc, "Arma");
    for (const [frame, { cels }] of doc.frames.entries()) cels.forEach((cel, i) => { cel[0] = 4 * frame + i + 1; });
    doc = setPixelLayerGroup(doc, 3, group.id);
    expect(doc.layers.map(layer => layer.name)).toEqual(["Sprite", "Roupa", "Arma", "Poeira"]);
    doc = movePixelLayerGroup(doc, group.id, 1);
    expect(doc.layers.map(layer => layer.name)).toEqual(["Poeira", "Sprite", "Roupa", "Arma"]);
    expect(doc.frames.map(frame => frame.cels.map(cel => cel[0]))).toEqual([[3, 1, 2, 4], [7, 5, 6, 8]]);
    doc = setPixelLayerGroup(doc, 1);
    expect(doc.layers.map(layer => layer.name)).toEqual(["Poeira", "Roupa", "Arma", "Sprite"]);
    expect(movePixelLayerGroup(doc, group.id, -1).frames[1].cels.map(cel => cel[0])).toEqual([6, 8, 7, 5]);
  });

  it("saves and reopens group metadata while protecting the cels of locked groups", () => {
    const original = createPixelDoc(8, 8);
    expect(serializePixelDoc(original)).toContain("retrodev.pixel/v1");
    let doc = createPixelLayerGroup(deserializePixelDoc(serializePixelDoc(original)), 0);
    const group = doc.layerGroups![0];
    doc = addLayer(doc, "Detalhes", group.id);
    doc.frames[0].cels[0][0] = 1;
    doc.frames[0].cels[1][0] = 2;
    group.visible = false;
    group.locked = true;
    const saved = serializePixelDoc(doc);
    expect(saved).toContain("retrodev.pixel/v2");
    const reopened = deserializePixelDoc(saved);
    expect(compositeFrame(reopened, 0)[0]).toBe(0);
    expect(replaceCel(reopened, 0, 1, new Uint8Array(64))).toBe(reopened);
    const scope = { frame: 0, layer: 1, allFrames: true };
    expect(erasePixelRegion(reopened, scope, 0, 0, 0)).toBe(reopened);
    expect(applyPixelEffect(reopened, scope, "invert").doc).toBe(reopened);
    expect(transformDoc(reopened, "all", cel => cel.map(() => 0))).toBe(reopened);
    expect(() => mergePixelLayerDown(reopened, 1)).toThrow("Desbloqueie");
    expect(() => cropPixelDoc(reopened, { x: 0, y: 0, w: 4, h: 4 })).toThrow("Desbloqueie");
    const ungrouped = ungroupPixelLayers(reopened, group.id);
    expect(ungrouped.layerGroups).toBeUndefined();
    expect(ungrouped.layers.every(layer => !layer.visible && layer.locked)).toBe(true);
    expect(ungrouped.frames[0].cels[1][0]).toBe(2);
  });

  it("refuses a PNG that would silently recolor conflicting banks while retaining compatible aliases", async () => {
    const doc = createPixelDoc(8, 8);
    doc.palettes[0][1] = [7, 0, 0]; doc.palettes[2][1] = [0, 0, 7];
    doc.frames[0].cels[0][0] = 1; doc.frames[0].cels[0][1] = 33;
    const before = serializePixelDoc(doc);
    await expect(exportSheetPng(doc)).rejects.toThrow("Unificar paletas");
    expect(serializePixelDoc(doc)).toBe(before);
    doc.palettes[2][1] = [7, 0, 0];
    // Compatible aliases are lossless; check the canonical sheet keeps both pixels.
    expect([...buildSheetIndices(doc).indices.slice(0, 2)]).toEqual([1, 1]);
  });
  it("retains original provenance and refuses incomplete or unbounded native documents before allocating pixels",()=>{
    const doc=createPixelDoc(8,8);doc.originalSource=".rds/art-sources/source.png";
    expect(deserializePixelDoc(serializePixelDoc(doc)).originalSource).toBe(doc.originalSource);
    const raw=JSON.parse(serializePixelDoc(doc));raw.width=65536;raw.height=65536;
    expect(()=>deserializePixelDoc(JSON.stringify(raw))).toThrow("64 MP");
    raw.width=8;raw.height=8;raw.frames[0].cels[0]=btoa("short");
    expect(()=>deserializePixelDoc(JSON.stringify(raw))).toThrow("incompleto");
  });
  it("removing an opaque background reveals lower artwork and preserves hidden layers", () => {
    let doc=createPixelDoc(8,8);
    doc.palettes[0][1]=[7,0,0];doc.palettes[0][2]=[7,7,7];
    doc.frames[0].cels[0][3*8+3]=1;
    doc=addLayer(doc,"Background");doc.frames[0].cels[1].fill(2);doc.frames[0].cels[1][2*8+2]=1;
    doc=addLayer(doc,"Hidden");doc.layers[2].visible=false;doc.frames[0].cels[2].fill(2);
    const removed=removePixelBackground(doc);
    expect(compositeFrame(removed,0)[3*8+3]).toBe(1);
    expect(removed.frames[0].cels[2]).toEqual(doc.frames[0].cels[2]);
  });
  it("removes connected uniform background in every frame, preserves enclosed details and the source document", () => {
    const doc = createPixelDoc(8, 8, { frames: 2 });
    doc.palettes[0][1] = [7, 7, 7]; doc.palettes[0][2] = [7, 0, 0];
    for (const frame of doc.frames) {
      frame.cels[0].fill(1);
      for (let y = 2; y <= 5; y++) for (let x = 2; x <= 5; x++) frame.cels[0][y * 8 + x] = 2;
      frame.cels[0][3 * 8 + 3] = 1;
    }
    const before = serializePixelDoc(doc);
    const removed = removePixelBackground(doc);
    for (const frame of removed.frames) {
      expect(frame.cels[0][0]).toBe(0);
      expect(frame.cels[0][2 * 8 + 2]).toBe(2);
      expect(frame.cels[0][3 * 8 + 3]).toBe(1);
    }
    expect(serializePixelDoc(doc)).toBe(before);
    doc.frames.forEach(f => f.cels[0].fill(1));
    expect(removePixelBackground(doc)).toBe(doc); // Never erase a solid object.
  });
  it("aligns canvas to 8x8 tiles and starts transparent", () => {
    const doc = createPixelDoc(20, 9);
    expect([doc.width, doc.height]).toEqual([24, 16]);
    expect(compositeFrame(doc, 0).every((v) => v === 0)).toBe(true);
    expect(resizeDoc(doc, 33, 8).width).toBe(40);
  });

  it("draws strokes with brush size and vertical mirror", () => {
    const doc = createPixelDoc(8, 8);
    const red = packPixel(0, 5);
    const cel = drawStroke(doc.frames[0].cels[0], 8, 8, [[1, 1]], red, { size: 1, mirrorX: true });
    expect(cel[1 * 8 + 1]).toBe(red);
    expect(cel[1 * 8 + 6]).toBe(red);
    const big = drawStroke(doc.frames[0].cels[0], 8, 8, [[4, 4]], red, { size: 3 });
    expect(big.filter((v) => v === red).length).toBe(9);
  });

  it("constrains lines to 0/45/90 degrees", () => {
    expect(constrainLine(0, 0, 7, 1)).toEqual([7, 0]);
    expect(constrainLine(0, 0, 4, 5)).toEqual([5, 5]);
  });

  it("fills contiguous area only, and draws rect/ellipse outlines", () => {
    const value = packPixel(1, 3);
    const wall = drawRect(new Uint8Array(64), 8, 8, [0, 0], [7, 7], value, false);
    const filled = floodFill(wall, 8, 8, 3, 3, packPixel(1, 4));
    expect(filled[3 * 8 + 3]).toBe(packPixel(1, 4));
    expect(filled[0]).toBe(value);
    const ring = drawEllipse(new Uint8Array(64), 8, 8, [0, 0], [7, 7], value, false);
    expect(ring[3 * 8 + 3]).toBe(0);
    expect(ring.some((v) => v === value)).toBe(true);
  });

  it("flips, rotates and shifts with wrap", () => {
    const cel = new Uint8Array(16);
    cel[0] = 1;
    expect(flipCel(cel, 4, 4, true)[3]).toBe(1);
    expect(flipCel(cel, 4, 4, false)[12]).toBe(1);
    expect(rotateCel(cel, 4, 4)[3]).toBe(1);
    expect(shiftCel(cel, 4, 4, -1, 0, true)[3]).toBe(1);
    expect(shiftCel(cel, 4, 4, -1, 0, false).every((v) => v === 0)).toBe(true);
  });

  it("lightens inside the same palette line by luminance", () => {
    const doc = createPixelDoc(8, 8);
    const darker = packPixel(1, 2);
    const lighter = shadeValue(doc, darker, true);
    expect(lighter >> 4).toBe(1);
    expect(lighter).not.toBe(darker);
    expect(shadeValue(doc, lighter, false)).toBe(darker);
  });

  it("reports tiles mixing palette lines and dedupes flipped tiles", () => {
    let doc = createPixelDoc(16, 8);
    const cel = new Uint8Array(16 * 8);
    cel[0] = packPixel(0, 1);
    cel[7] = packPixel(0, 2);
    // Tile 2 = flip horizontal do tile 1.
    cel[15] = packPixel(0, 1);
    cel[8] = packPixel(0, 2);
    doc = replaceCel(doc, 0, 0, cel);
    let report = analyzeHardware(doc, 0);
    expect(report.totalTiles).toBe(2);
    expect(report.uniqueTiles).toBe(1);
    expect(report.conflictTiles).toHaveLength(0);
    expect(report.lineUsage).toEqual([{ line: 0, colors: 2 }]);

    cel[1] = packPixel(2, 1);
    doc = replaceCel(doc, 0, 0, new Uint8Array(cel));
    report = analyzeHardware(doc, 0);
    expect(report.conflictTiles).toHaveLength(1);
    expect(report.warnings.join(" ")).toContain("misturam linhas de paleta");
  });

  it("counts hardware sprite pieces and scanline load", () => {
    let doc = createPixelDoc(64, 32);
    const cel = new Uint8Array(64 * 32);
    cel[0] = packPixel(0, 1);
    cel[40] = packPixel(0, 1);
    doc = replaceCel(doc, 0, 0, cel);
    const report = analyzeHardware(doc, 0);
    expect(report.hwSpritesPerFrame).toBe(2);
    expect(report.spritesPerScanline).toBe(2);
  });

  it("quantizes RGBA to 9-bit and to at most 15 colors of one line", () => {
    const width = 64;
    const rgba = new Uint8Array(width * 4);
    for (let i = 0; i < width; i += 1) {
      rgba[i * 4] = (i % 8) * 36;
      rgba[i * 4 + 1] = Math.floor(i / 8) * 36;
      rgba[i * 4 + 2] = (i % 3) * 120;
      rgba[i * 4 + 3] = i === 0 ? 0 : 255;
    }
    const result = quantizeRgba(rgba, width, 1, 2);
    expect(result.pixels[0]).toBe(0);
    expect([...result.pixels].slice(1).every((v) => v >> 4 === 2 && (v & 15) > 0)).toBe(true);
    expect(new Set([...result.pixels].slice(1)).size).toBeLessThanOrEqual(15);
    expect(result.sourceColors).toBeGreaterThan(15);
    expect(result.warnings).toHaveLength(1);
  });

  it("exports a horizontal sheet, CRAM palette, .res line and 4-bit PNG", () => {
    let doc = createPixelDoc(8, 8, { name: "Ken Soco" });
    doc = addFrame(doc, 0, false);
    const cel = new Uint8Array(64);
    cel[0] = packPixel(1, 9);
    doc = replaceCel(doc, 1, 0, cel);
    const sheet = buildSheetIndices(doc);
    expect([sheet.width, sheet.height, sheet.line]).toEqual([16, 8, 1]);
    expect(sheet.indices[8]).toBe(9);
    expect(mdColorToCram([7, 0, 0])).toBe(0x000e);
    expect(mdColorToCram([0, 0, 7])).toBe(0x0e00);
    expect(paletteToC("pal_x", doc.palettes[0])).toContain("const u16 pal_x[16]");
    expect(resLine(doc, "pixel/ken_soco.png")).toBe('SPRITE spr_ken_soco "pixel/ken_soco.png" 1 1 FAST 6');
    expect(resLine(doc, "pixel/ken_soco.png", 50)).toContain("FAST 5");
    const raw = packIndexedScanlines(sheet.indices, sheet.width, sheet.height);
    expect(raw.length).toBe((8 + 1) * 8);
    expect(raw[1 + 4]).toBe(0x90);
    const png = encodeIndexedPng(16, 8, doc.palettes[1], new Uint8Array([1, 2, 3]));
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png[24]).toBe(4);
    expect(png[25]).toBe(3);
  });

  it("round-trips the native document format", () => {
    let doc = createPixelDoc(8, 8, { name: "x" });
    const cel = new Uint8Array(64);
    cel[10] = packPixel(3, 15);
    doc = replaceCel(doc, 0, 0, cel);
    const back = deserializePixelDoc(serializePixelDoc(doc));
    expect(back.frames[0].cels[0][10]).toBe(packPixel(3, 15));
    expect(back.palettes).toEqual(doc.palettes);
    expect(() => deserializePixelDoc('{"schema":"other"}')).toThrow();
  });
});

describe("contextual drawing tools", () => {
  it("keeps the diagonal endpoints, removes only the new L corner, and wraps the brush", () => {
    const pixels = new Uint8Array(64);
    pixels[1] = 7;
    const result = drawStroke(pixels, 8, 8, [[0, 0], [1, 0], [1, 1]], 3, { size: 1, pixelPerfect: true });
    expect([result[0], result[1], result[9]]).toEqual([3, 7, 3]);
    const wrapped = drawStroke(pixels, 8, 8, [[7, 5], [9, 5]], 2, { size: 1, wrap: true });
    expect([wrapped[47], wrapped[40], wrapped[41]]).toEqual([2, 2, 2]);
  });

  it("distinguishes exact packed index and island selections, and masks a drawn polygon", () => {
    const cel = new Uint8Array(64);
    cel[0] = cel[1] = cel[63] = 2;
    cel[8] = 18;
    const selected = (mask: Uint8Array) => [...mask].flatMap((value, i) => value ? [i] : []);
    expect(selected(selectPixelColor(cel, 8, 0, 0, true))).toEqual([0, 1]);
    expect(selected(selectPixelColor(cel, 8, 0, 0, false))).toEqual([0, 1, 63]);
    const triangle = selectPixelPolygon(8, 8, [[1, 1], [5, 1], [1, 5]]);
    expect(triangle[2 * 8 + 2]).toBe(1);
    expect(triangle[4 * 8 + 4]).toBe(0);
  });

  it("walks an explicit bank ramp in both directions and preserves slots outside it", () => {
    const doc = { ...createPixelDoc(8, 8), colorRamps: { 0: [4, 10, 2] } };
    expect(shadeValue(doc, 10, true)).toBe(2);
    expect(shadeValue(doc, 10, false)).toBe(4);
    expect(shadeValue(doc, 5, false)).toBe(5);
    expect(shadeValue(doc, 0, true)).toBe(0);
  });
});
