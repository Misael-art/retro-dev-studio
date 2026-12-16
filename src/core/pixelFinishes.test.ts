// @vitest-environment node
import { describe, expect, it } from "vitest";
import { addLayer, compositeFrame, createPixelDoc, packPixel, pixelIndex } from "./pixelEditor";
import { applyPixelFinish, parseFinishIndices, parseFinishMap, type PixelFinish } from "./pixelFinishes";

const scope = { frame: 0, layer: 0 };
const outline = (placement: "outer" | "inner" | "selective", connectivity: 4 | 8 = 4): PixelFinish =>
  ({ kind: "stroke", placement, connectivity, thickness: 1, slot: 6, map: parseFinishMap("3→9") });
const set = (cel: Uint8Array, width: number, x: number, y: number, value: number) => { cel[y * width + x] = value; };
const get = (cel: Uint8Array, width: number, x: number, y: number) => cel[y * width + x];

describe("indexed layer finishes", () => {
  it("keeps outer stroke editable, distinguishes diagonals and preserves inset geometry", () => {
    const doc = createPixelDoc(8, 8);
    const cel = doc.frames[0].cels[0];
    set(cel, 8, 3, 3, 3);
    const cardinal = applyPixelFinish(doc, scope, 0, outline("outer"));
    const diagonal = applyPixelFinish(doc, scope, 0, outline("outer", 8));
    expect(cardinal.doc.layers).toHaveLength(2);
    expect(cardinal.doc.frames[0].cels[0]).toEqual(cel);
    expect(cardinal.doc.frames[0].cels[1].filter(Boolean)).toHaveLength(4);
    expect(diagonal.doc.frames[0].cels[1].filter(Boolean)).toHaveLength(8);
    const inner = applyPixelFinish(doc, scope, 0, outline("inner")).doc;
    expect(compositeFrame(inner, 0).filter(Boolean)).toEqual(Uint8Array.of(6));
    const selective = applyPixelFinish(doc, scope, 0, outline("selective")).doc;
    expect(get(compositeFrame(selective, 0), 8, 2, 3)).toBe(9);
  });

  it("reports clipping, shifts within the same frame or aligns the enlarged atlas across frames and layers", () => {
    const doc = addLayer(createPixelDoc(8, 8, {frames:2}), "Fundo");
    set(doc.frames[0].cels[0], 8, 0, 0, 3);
    set(doc.frames[1].cels[1], 8, 4, 4, 2);
    const cut = applyPixelFinish(doc, scope, 0, outline("outer"));
    expect(cut.clipped).toBe(2);
    expect(cut.doc.frames[1].cels[1]).toBe(doc.frames[1].cels[1]);
    const shifted = applyPixelFinish(doc, scope, 0, outline("outer"), "inset");
    expect(shifted.shifted).toBe(true);
    expect(get(shifted.doc.frames[0].cels[0], 8, 1, 1)).toBe(3);
    expect(get(compositeFrame(shifted.doc, 0), 8, 1, 0)).toBe(6);
    const grown = applyPixelFinish(doc, scope, 0, outline("outer"), "expand");
    expect([grown.doc.width, grown.doc.height, grown.clipped]).toEqual([16, 16, 0]);
    expect(get(grown.doc.frames[0].cels[0], 16, 8, 8)).toBe(3);
    expect(get(grown.doc.frames[1].cels[1], 16, 12, 12)).toBe(2);
    expect(doc.width).toBe(8);
  });

  it("uses directional index maps for bevel and shadow while preserving all transparent pixels", () => {
    const doc = createPixelDoc(8, 8);
    const cel = doc.frames[0].cels[0];
    for (let y=2;y<6;y++) for (let x=2;x<6;x++) set(cel,8,x,y,3);
    const bevel = compositeFrame(applyPixelFinish(doc, scope, 0, { kind:"bevel", light:[-1,0], thickness:1, highlight:parseFinishMap("3→12"), shadow:parseFinishMap("3→2") }).doc,0);
    expect([get(bevel,8,2,4), get(bevel,8,3,4), get(bevel,8,5,4)]).toEqual([12,3,2]);
    expect(bevel.filter(Boolean)).toHaveLength(16);
    const inner = compositeFrame(applyPixelFinish(doc, scope, 0, { kind:"inner-shadow", offset:[1,0], map:parseFinishMap("3→2"), dither:true }).doc,0);
    expect([get(inner,8,2,2), get(inner,8,2,3), get(inner,8,1,2)]).toEqual([2,3,0]);
  });

  it("uses Manhattan rings and indexed planar shadow with optional holes", () => {
    const doc = createPixelDoc(16, 16);
    const cel = doc.frames[0].cels[0];
    set(cel,16,6,6,3);
    const glow = compositeFrame(applyPixelFinish(doc, scope, 0, {kind:"glow",ramp:[11,9,7],mask:"none"}).doc,0);
    expect([get(glow,16,6,5),get(glow,16,6,4),get(glow,16,6,3),get(glow,16,3,3)]).toEqual([11,9,7,0]);
    for(let y=4;y<=7;y++) for(let x=4;x<=8;x++) set(cel,16,x,y,3);
    const shadow = compositeFrame(applyPixelFinish(doc, scope, 0, {kind:"shadow",mode:"skew",offset:[2,1],slot:8,checker:true}).doc,0);
    expect(get(shadow,16,6,9)).toBe(0);
    expect(get(shadow,16,7,9)).toBe(8);
    expect(get(shadow,16,6,6)).toBe(3);
  });

  it("limits pattern edits to the chosen indices, bank and selection", () => {
    const doc = createPixelDoc(8, 8, {frames:2});
    doc.frames[0].cels[0].set([3,4,3,packPixel(1,3)]);
    const mask = Uint8Array.from({length:64}, (_, i) => Number(i !== 2));
    const pattern = Array(16).fill(1);
    const result = applyPixelFinish(doc,{...scope,mask},0,{kind:"pattern",size:4,pattern,targets:[3],map:parseFinishMap("3→7")}).doc;
    expect([...result.frames[0].cels[0].slice(0,4)]).toEqual([7,4,3,19]);
    expect(result.frames[1]).toBe(doc.frames[1]);
    expect(result.palettes).toBe(doc.palettes);
    expect(() => parseFinishIndices("0, 1")).toThrow("1 e 15");
    expect(() => parseFinishMap("3→0")).toThrow("1 a 15");
  });

  it("preserves thin strokes on request, removes isolated pixels and repairs one-pixel holes", () => {
    const doc = createPixelDoc(8, 8);
    const line = doc.frames[0].cels[0];
    line.set([3,3,3], 17);
    const erosion = (preserveThin: boolean) => applyPixelFinish(doc, scope, 0, {kind:"morphology",op:"erode",connectivity:4,preserveThin}).doc;
    expect(erosion(true)).toBe(doc);
    expect(compositeFrame(erosion(false),0).every(value => !pixelIndex(value))).toBe(true);
    const shape = createPixelDoc(8, 8);
    const cel = shape.frames[0].cels[0];
    set(cel,8,7,7,3);
    for(let y=2;y<=4;y++) for(let x=2;x<=4;x++) if (x!==3 || y!==3) set(cel,8,x,y,4);
    const cleaned = compositeFrame(applyPixelFinish(shape,scope,0,{kind:"despeckle",removeOrphans:true,fillSingleHoles:true,minCluster:2,byColor:false}).doc,0);
    expect(get(cleaned,8,7,7)).toBe(0);
    expect(get(cleaned,8,3,3)).toBe(4);
    expect(cleaned.filter(Boolean)).toHaveLength(9);
  });
});
