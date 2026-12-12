/** Image operations over the canonical indexed document. No second editor state. */
import { addLayer, alignToTile, analyzeTiles, channelToMd, compositeFrame, enabledPixelPalettes, isPixelLayerLocked, isPixelLayerVisible, mdLevelTo8, newPixelId, packPixel, pixelFrameHeight, pixelIndex, pixelLine, pixelMaskBounds, pixelPaletteUsage, pixelTileHeight, quantizeRgba, readSpriteField, requireUnlockedPixelLayers, tilePixels, tileVariants, validPixelZoomOptions, writeSpriteField, type MdColor, type PixelDoc, type PixelRect, type PixelZoomOptions, type PixelZoomTrack, type PixelEditScope, type SpriteField } from "./pixelEditor";
export type { PixelEditScope } from "./pixelEditor";

/** Publish through the existing writer under a new name; the prior resource
 * remains usable by other occurrences and scenes. Name and pixels share Undo. */
export function copyPixelDoc(doc: PixelDoc): PixelDoc {
  return { ...doc, name: `${doc.name.split("_copy_")[0].slice(0, 48)}_${newPixelId("copy")}` };
}

export function enablePixelPalette(doc: PixelDoc, line: number): PixelDoc {
  if (line < 0 || line > 3 || !Number.isInteger(line)) throw new Error("Escolha uma das quatro paletas do Mega Drive.");
  if (enabledPixelPalettes(doc).includes(line)) return doc;
  return { ...doc, paletteLines: [...enabledPixelPalettes(doc), line].sort(), palettes: doc.palettes.map((p, i) => i === line ? p.map((_, slot) => slot ? [0, 0, 0] as MdColor : [7, 0, 7] as MdColor) : p) };
}

export function clearUnusedPixelColors(doc: PixelDoc, line: number): PixelDoc {
  const used = pixelPaletteUsage(doc)[line];
  let changed = false;
  const palette = doc.palettes[line].map((c, slot) => {
    if (!slot || used.has(slot) || c.every(channel => channel === 0)) return c;
    changed = true; return [0, 0, 0] as MdColor;
  });
  return changed ? { ...doc, palettes: doc.palettes.map((p, i) => i === line ? palette : p) } : doc;
}

export function disablePixelPalette(doc: PixelDoc, line: number): PixelDoc {
  if (pixelPaletteUsage(doc)[line].size) throw new Error("Esta paleta ainda colore pixels. Use Unificar paletas para juntar as cores antes de retirá-la.");
  const lines = enabledPixelPalettes(doc).filter(l => l !== line);
  if (!lines.length) throw new Error("Mantenha pelo menos uma paleta para desenhar.");
  return { ...clearUnusedPixelColors(doc, line), paletteLines: lines };
}

/** Explicit whole-resource conversion, including hidden layers and all frames.
 * The preview makes the 15-color reduction reversible before publishing a PNG. */
export function unifyPixelPalettes(doc: PixelDoc): PixelDoc {
  requireUnlockedPixelLayers(doc);
  const counts = new Uint32Array(64);
  doc.frames.forEach(frame => frame.cels.forEach(cel => { for (const value of cel) if (pixelIndex(value)) counts[value]++; }));
  const colors = new Map<string, { rgb: number[]; count: number }>();
  counts.forEach((count, value) => {
    if (!count) return;
    const rgb = rgbOf(doc, value), key = rgb.join(","), old = colors.get(key);
    colors.set(key, { rgb, count: count + (old?.count ?? 0) });
  });
  // There are at most 60 visible source entries. Pass distinct colors in
  // frequency order to the canonical quantizer instead of expanding 64 MP to RGBA.
  const ranked = [...colors.values()].sort((a, b) => b.count - a.count);
  const quantized = quantizeRgba(Uint8Array.from(ranked.flatMap(c => [...c.rgb, 255])), ranked.length, 1, 0);
  const mapped = new Map(ranked.map((color, i) => [color.rgb.join(","), quantized.pixels[i]]));
  const lookup = Array.from(counts, (count, value) => count ? mapped.get(rgbOf(doc, value).join(",")) ?? 0 : 0);
  return { ...doc, paletteLines: [0], palettes: doc.palettes.map((p, i) => i === 0 ? quantized.palette : p.map((_, slot) => slot ? [0, 0, 0] as MdColor : [7, 0, 7] as MdColor)),
    frames: doc.frames.map(frame => ({ ...frame, cels: frame.cels.map(cel => cel.map(value => lookup[value])) })) };
}

export type PixelEffect = "grayscale" | "sepia" | "invert" | "fire" | "cold" | "lightning" | "xray" | "glow" | "radioactive" | "cel" | "saturate" | "blur" | "pixelate" | "adjust";
export const PIXEL_EFFECTS: { id: PixelEffect; name: string; hint: string }[] = [
  { id: "grayscale", name: "Preto e branco", hint: "Tons de cinza" },
  { id: "sepia", name: "Sépia", hint: "Tons quentes de fotografia antiga" },
  { id: "invert", name: "Invertido", hint: "Inverte os canais de cor" },
  { id: "fire", name: "Fogo", hint: "Rampa de preto, vermelho e amarelo" },
  { id: "cold", name: "Frio", hint: "Rampa azul e ciano" },
  { id: "lightning", name: "Raio", hint: "Realça arestas em azul elétrico" },
  { id: "xray", name: "Raio X", hint: "Negativo monocromático azulado" },
  { id: "glow", name: "Luz", hint: "Halo nas áreas claras" },
  { id: "radioactive", name: "Radioativo", hint: "Rampa verde luminosa" },
  { id: "cel", name: "Anime / cel shading", hint: "Posterização e contornos escuros; não redesenha personagens" },
  { id: "saturate", name: "Saturação", hint: "Reforça as diferenças de cor" },
  { id: "blur", name: "Desfoque gaussiano", hint: "Suaviza com um núcleo gaussiano de 3×3" },
  { id: "pixelate", name: "Pixels maiores", hint: "Agrupa pixels em blocos, sem aumentar o canvas" },
];

const clamp = (n: number, max = 255) => Math.max(0, Math.min(max, n));
const luma = (rgb: number[]) => rgb[0] * .299 + rgb[1] * .587 + rgb[2] * .114;
const rgbOf = (doc: PixelDoc, value: number) => doc.palettes[pixelLine(value)][pixelIndex(value)].map(mdLevelTo8);
export function inPixelScope(doc: PixelDoc, scope: PixelEditScope, frame: number, layer: number, index: number): boolean {
  if (layer !== scope.layer || (!scope.allFrames && frame !== scope.frame)) return false;
  const rect = scope.rect, x = index % doc.width, y = Math.floor(index / doc.width);
  if (rect && (x < rect.x || y < rect.y || x >= rect.x + rect.w || y >= rect.y + rect.h)) return false;
  if (scope.mask && !scope.mask[index]) return false;
  return scope.color == null || doc.frames[frame].cels[layer][index] === scope.color;
}

function clearScopedPixels(doc: PixelDoc, scope: PixelEditScope, everyOther: 0 | 1 | null): PixelDoc {
  if (isPixelLayerLocked(doc, scope.layer)) return doc;
  let changed = false;
  const frames = doc.frames.map((frame, fi) => {
    const cel = frame.cels[scope.layer];
    if (!cel || (!scope.allFrames && scope.frame !== fi)) return frame;
    let output: Uint8Array | null = null;
    for (let index = 0; index < cel.length; index++) {
      const x = index % doc.width, y = Math.floor(index / doc.width);
      if ((everyOther !== null && (x + y) % 2 !== everyOther) || !pixelIndex(cel[index])
          || !inPixelScope(doc, scope, fi, scope.layer, index)) continue;
      output ??= cel.slice();
      output[index] = 0;
    }
    const edited = output;
    if (!edited) return frame;
    changed = true;
    return { ...frame, cels: frame.cels.map((pixels, index) => index === scope.layer ? edited : pixels) };
  });
  return changed ? { ...doc, frames } : doc;
}

/** Mega Drive uses index zero as transparency. Keep the original opaque palette entries. */
export function ditherTransparency(doc: PixelDoc, scope: PixelEditScope, phase: 0 | 1): PixelDoc {
  return clearScopedPixels(doc, scope, phase);
}

export function makeColorTransparent(doc: PixelDoc, scope: PixelEditScope, value: number): PixelDoc {
  if (!pixelIndex(value) || (scope.color != null && scope.color !== value)) return doc;
  return clearScopedPixels(doc, { ...scope, color: value }, null);
}

export function rotateIndexedSelection(doc: PixelDoc, scope: PixelEditScope, degrees: number, pivot: { x: number; y: number }): PixelDoc {
  if (isPixelLayerLocked(doc, scope.layer)) return doc;
  if (![degrees, pivot.x, pivot.y].every(Number.isFinite)) throw new Error("Informe ângulo e pivô numéricos.");
  const angle = (degrees % 360) * Math.PI / 180;
  if (angle === 0) return doc;
  const rect = scope.rect ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const contains = (x: number, y: number) => x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h
    && x >= 0 && y >= 0 && x < doc.width && y < doc.height;
  let changed = false;
  const frames = doc.frames.map((frame, fi) => {
    const cel = frame.cels[scope.layer];
    if (!cel || (!scope.allFrames && scope.frame !== fi)) return frame;
    const next = cel.map((value, index) => {
      const x = index % doc.width, y = Math.floor(index / doc.width);
      if (!contains(x, y) || (scope.mask && !scope.mask[index]) || (scope.color != null && value !== 0 && value !== scope.color)) return value;
      const dx = x - pivot.x, dy = y - pivot.y;
      const sourceX = Math.round(pivot.x + cos * dx + sin * dy);
      const sourceY = Math.round(pivot.y - sin * dx + cos * dy);
      const sourceIndex = sourceY * doc.width + sourceX;
      const source = contains(sourceX, sourceY) && (!scope.mask || scope.mask[sourceIndex]) ? cel[sourceIndex] : 0;
      return scope.color == null || source === scope.color ? source : 0;
    });
    if (!next.some((value, index) => value !== cel[index])) return frame;
    changed = true;
    return { ...frame, cels: frame.cels.map((pixels, index) => index === scope.layer ? next : pixels) };
  });
  return changed ? { ...doc, frames } : doc;
}

/** Transform in RGB, then allocate only slots unused by pixels OUTSIDE the edit.
 * Hidden layers/other frames count as consumers, so a local filter cannot recolor them. */
export function applyPixelEffect(doc: PixelDoc, scope: PixelEditScope, effect: PixelEffect, options: {
  brightness?: number; contrast?: number; block?: number; bayer?: 2 | 4; strength?: number;
} = {}): { doc: PixelDoc; approximated: number; masks: Map<number, Uint8Array> } {
  const masks = new Map<number, Uint8Array>();
  if (isPixelLayerLocked(doc, scope.layer)) return { doc, approximated: 0, masks };
  if (doc.width * doc.height * (scope.allFrames ? doc.frames.length : 1) > 4 * 1024 * 1024)
    throw new Error("O filtro excede 4 milhões de pixels de trabalho. Edite um quadro por vez ou reduza a imagem; o documento foi preservado.");
  const selected: { fi: number; rgba: Uint8ClampedArray; mask: Uint8Array }[] = [];
  const reserved = Array.from({ length: 4 }, () => new Set<number>());
  doc.frames.forEach((frame, fi) => frame.cels.forEach((cel, li) => {
    for (let i = 0; i < cel.length; i++) if (pixelIndex(cel[i]) && !inPixelScope(doc, scope, fi, li, i)) reserved[pixelLine(cel[i])].add(pixelIndex(cel[i]));
  }));
  doc.frames.forEach((frame, fi) => {
    if (!scope.allFrames && fi !== scope.frame) return;
    const cel = frame.cels[scope.layer];
    if (!cel) return;
    const rgba = new Uint8ClampedArray(cel.length * 4), mask = new Uint8Array(cel.length);
    const at = (x: number, y: number, fallback: number) => {
      const index = clamp(Math.round(y), doc.height - 1) * doc.width + clamp(Math.round(x), doc.width - 1);
      // Spatial filters never sample outside the chosen region/color.
      return inPixelScope(doc, scope, fi, scope.layer, index) && pixelIndex(cel[index]) ? rgbOf(doc, cel[index]) : rgbOf(doc, fallback);
    };
    for (let i = 0; i < cel.length; i++) {
      if (!pixelIndex(cel[i]) || !inPixelScope(doc, scope, fi, scope.layer, i)) continue;
      const x = i % doc.width, y = Math.floor(i / doc.width), rgb = rgbOf(doc, cel[i]);
      const average = [0, 0, 0];
      if (["blur", "glow"].includes(effect)) {
        const weights = [1, 2, 1];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const sample = at(x + dx, y + dy, cel[i]), weight = weights[dx + 1] * weights[dy + 1] / 16;
          for (let c = 0; c < 3; c++) average[c] += sample[c] * weight;
        }
      }
      const edge = Math.abs(luma(at(x + 1, y, cel[i])) - luma(at(x - 1, y, cel[i]))) + Math.abs(luma(at(x, y + 1, cel[i])) - luma(at(x, y - 1, cel[i])));
      const color = effectRgb(rgb, effect, options, average, edge);
      if (effect === "pixelate") {
        const block = Math.max(2, Math.min(16, Math.round(options.block ?? 4)));
        const originX = scope.rect?.x ?? 0, originY = scope.rect?.y ?? 0;
        color.splice(0, 3, ...at(originX + Math.floor((x - originX) / block) * block, originY + Math.floor((y - originY) / block) * block, cel[i]));
      }
      rgba.set([...color.map(c => Math.round(clamp(c))), 255], i * 4); mask[i] = 1;
    }
    selected.push({ fi, rgba, mask });
  });
  const palettes = doc.palettes.map(p => p.map(c => [...c] as MdColor));
  const replacements = new Map<number, Uint8Array>();
  let approximated = 0;
  for (let line = 0; line < 4; line++) {
    const strip = new Uint8ClampedArray(doc.width * doc.height * selected.length * 4);
    selected.forEach((s, n) => {
      const cel = doc.frames[s.fi].cels[scope.layer];
      for (let i = 0; i < cel.length; i++) if (s.mask[i] && pixelLine(cel[i]) === line) strip.set(s.rgba.subarray(i * 4, i * 4 + 4), (n * cel.length + i) * 4);
    });
    if (!strip.some((v, i) => i % 4 === 3 && v)) continue;
    const result = quantizeRgba(strip, doc.width, doc.height * selected.length, line, palettes[line], { lockedSlots: options.bayer && (options.strength ?? 0) > 0 ? Array.from({ length: 15 }, (_, i) => i + 1) : [...reserved[line]] });
    palettes[line] = result.palette;
    const bayer = options.bayer && (options.strength ?? 0) > 0 ? options.bayer : undefined;
    const colors = bayer ? palettes[line].map(rgb => rgb.map(mdLevelTo8)) : null;
    const ordered = new Map<number, number[]>();
    selected.forEach((s, n) => {
      const cel = replacements.get(s.fi) ?? new Uint8Array(doc.frames[s.fi].cels[scope.layer]);
      for (let i = 0; i < cel.length; i++) if (s.mask[i] && pixelLine(doc.frames[s.fi].cels[scope.layer][i]) === line) {
        cel[i] = result.pixels[n * cel.length + i];
        if (bayer && colors) {
          const start = i * 4, r = channelToMd(s.rgba[start]), g = channelToMd(s.rgba[start + 1]), b = channelToMd(s.rgba[start + 2]);
          const key = (r << 6) | (g << 3) | b;
          let pair = ordered.get(key);
          if (!pair) {
            pair = bayerPair(colors, [r, g, b].map(mdLevelTo8), clamp(options.strength ?? 0, 1));
            ordered.set(key, pair);
          }
          const matrix = bayer === 2 ? BAYER_2 : BAYER_4;
          const cell = Math.floor(i / doc.width) % bayer * bayer + (i % doc.width) % bayer;
          cel[i] = packPixel(line, (matrix[cell] + .5) / matrix.length < pair[2] ? pair[1] : pair[0]);
        }
        const actual = palettes[line][pixelIndex(cel[i])];
        if (actual.some((c, ch) => c !== channelToMd(s.rgba[i * 4 + ch]))) {
          let frameMask = masks.get(s.fi);
          if (!frameMask) { frameMask = new Uint8Array(cel.length); masks.set(s.fi, frameMask); }
          frameMask[i] = 1;
          approximated++;
        }
      }
      replacements.set(s.fi, cel);
    });
  }
  if (!replacements.size) return { doc, approximated: 0, masks };
  return { doc: { ...doc, palettes, frames: doc.frames.map((f, fi) => replacements.has(fi) ? { ...f, cels: f.cels.map((c, li) => li === scope.layer ? replacements.get(fi)! : c) } : f) }, approximated, masks };
}

const BAYER_2 = [0, 2, 3, 1];
const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function bayerPair(colors: number[][], rgb: number[], strength: number): number[] {
  const distance = (color: number[]) => color.reduce((sum, c, i) => sum + (c - rgb[i]) ** 2, 0);
  let nearest = 1;
  for (let slot = 2; slot < colors.length; slot++) if (distance(colors[slot]) < distance(colors[nearest])) nearest = slot;
  const base = colors[nearest];
  let error = distance(base), second = nearest, ratio = 0;
  for (let slot = 1; slot < colors.length; slot++) {
    const direction = colors[slot].map((value, i) => value - base[i]);
    const length = direction.reduce((sum, d) => sum + d * d, 0);
    if (!length) continue;
    const projection = direction.reduce((sum, d, i) => sum + d * (rgb[i] - base[i]), 0);
    const mix = strength * clamp(projection / length, 1);
    const blended = distance(base.map((value, i) => value + direction[i] * mix));
    if (blended < error) { error = blended; second = slot; ratio = mix; }
  }
  return [nearest, second, ratio];
}

export function remapPixelIndices(doc: PixelDoc, scope: PixelEditScope, line: number, slots: number[]): PixelDoc {
  return mapScopedCel(doc, scope, (cel, index) => {
    const value = cel[index], slot = pixelIndex(value);
    const next = slots[slot - 1];
    return slot && pixelLine(value) === line && next >= 1 && next <= 15 ? packPixel(line, next) : value;
  });
}

export function addPixelSilhouette(doc: PixelDoc, scope: PixelEditScope, value: number, offsets: [number, number][]): PixelDoc {
  if (!pixelIndex(value)) return doc;
  const next = mapScopedCel(doc, { ...scope, color: null }, (cel, index, frame) => {
    if (pixelIndex(cel[index])) return cel[index];
    const x = index % doc.width, y = Math.floor(index / doc.width);
    const source = offsets.some(([dx, dy]) => {
      const sx = x - dx, sy = y - dy, source = sy * doc.width + sx;
      return sx >= 0 && sx < doc.width && sy >= 0 && sy < doc.height
        && pixelIndex(cel[source]) && inPixelScope(doc, scope, frame, scope.layer, source)
        && pixelLine(cel[source]) === pixelLine(value);
    });
    return source ? value : cel[index];
  });
  assertNoNewTileConflicts(doc, next, scope);
  return next;
}

function assertNoNewTileConflicts(doc: PixelDoc, next: PixelDoc, scope: PixelEditScope) {
  for (const [frame, previous] of doc.frames.entries()) {
    if (next.frames[frame] === previous || (!scope.allFrames && frame !== scope.frame)) continue;
    const before = analyzeTiles(doc, compositeFrame(doc, frame));
    if (analyzeTiles(next, compositeFrame(next, frame)).some((tile, i) => tile.lines.length > 1 && before[i].lines.length < 2)) {
      throw new Error("O tratamento mistura bancos em um tile. Escolha uma cor compatível ou unifique as paletas.");
    }
  }
}

function mapScopedCel(doc: PixelDoc, scope: PixelEditScope, map: (cel: Uint8Array, index: number, frame: number) => number): PixelDoc {
  if (isPixelLayerLocked(doc, scope.layer)) return doc;
  const frames = doc.frames.map((frame, fi) => {
    if (!scope.allFrames && fi !== scope.frame) return frame;
    const cel = frame.cels[scope.layer];
    const next = cel.map((value, i) => inPixelScope(doc, scope, fi, scope.layer, i) ? map(cel, i, fi) : value);
    return next.some((value, i) => value !== cel[i]) ? { ...frame, cels: frame.cels.map((c, i) => i === scope.layer ? next : c) } : frame;
  });
  return frames.some((frame, i) => frame !== doc.frames[i]) ? { ...doc, frames } : doc;
}

export function effectRgb(rgb: number[], effect: PixelEffect, options: { brightness?: number; contrast?: number } = {}, blurred = rgb, edge = 0): number[] {
  const [r, g, b] = rgb, y = luma(rgb), t = y / 255;
  switch (effect) {
    case "grayscale": return [y, y, y];
    case "sepia": return [.393 * r + .769 * g + .189 * b, .349 * r + .686 * g + .168 * b, .272 * r + .534 * g + .131 * b];
    case "invert": return [255 - r, 255 - g, 255 - b];
    case "fire": return [clamp(t * 3, 1) * 255, clamp(t * 3 - 1, 1) * 255, clamp(t * 3 - 2, 1) * 255];
    case "cold": return [y * .3, y * .85, Math.min(255, y * 1.3)];
    case "xray": return [(255 - y) * .65, (255 - y) * .9, 255 - y];
    case "radioactive": return [y * .4, Math.min(255, y * 1.4), y * .15];
    case "lightning": return [Math.min(255, y * .3 + edge * .7), Math.min(255, y * .6 + edge), Math.min(255, y + edge)];
    case "glow": return rgb.map((c, i) => c + Math.max(0, blurred[i] - 100) * .6);
    case "blur": return blurred;
    case "cel": return edge > 100 ? [0, 0, 0] : rgb.map(c => Math.round(c / 85) * 85);
    case "saturate": return rgb.map(c => y + (c - y) * 1.7);
    case "adjust": return rgb.map(c => (c - 127.5) * (1 + (options.contrast ?? 0) / 100) + 127.5 + (options.brightness ?? 0) * 2.55);
    default: return [...rgb];
  }
}

function dimensions(doc: PixelDoc, width: number, height: number): [number, number] {
  requireUnlockedPixelLayers(doc);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width > 512 || height > 512) throw new Error("Use medidas de 1 a 512 pixels. O resultado se alinha a tiles de 8 pixels.");
  const w = alignToTile(width), h = alignToTile(height);
  if (w * h * doc.frames.length * doc.layers.length > 64 * 1024 * 1024) throw new Error("Esta edição ultrapassa 64 milhões de pixels somando quadros e camadas.");
  return [w, h];
}

/** Geometry is expressed over logical sprite rows. Resampling either field
 * independently keeps alternating lines intact after a resize or rotation. */
function transformSpriteFields(doc: PixelDoc, transform: (field: PixelDoc) => PixelDoc): PixelDoc {
  const fieldDoc = (field: SpriteField) => transform({
    ...doc, spriteFields: undefined, height: pixelFrameHeight(doc),
    frames: doc.frames.map(frame => ({ ...frame, cels: frame.cels.map(cel => readSpriteField(cel, doc.width, field)) })),
  });
  const even = fieldDoc(0), odd = fieldDoc(1);
  if (even.width > 128 || even.height > 128 || even.width * even.height * even.frames.length * even.layers.length * 2 > 64 * 1024 * 1024)
    throw new Error("Escolha até 128 × 128 pixels lógicos e 64 milhões de pixels somando os dois campos.");
  return { ...even, spriteFields: true, height: even.height * 2,
    frames: even.frames.map((frame, index) => ({ ...frame, cels: frame.cels.map((cel, layer) => {
      const rows = new Uint8Array(cel.length * 2);
      for (let start = 0; start < cel.length; start += even.width) rows.set(cel.subarray(start, start + even.width), start * 2);
      return writeSpriteField(rows, even.width, 1, odd.frames[index].cels[layer]);
    }) })),
  };
}

/** Frame size is a fit operation. Cropping is a separate, explicit tool. Keep
 * every cel/timing and retain at least one sample from each nonempty cel. */
export function fitPixelDoc(doc: PixelDoc, width: number, height: number): PixelDoc {
  if (doc.spriteFields) return transformSpriteFields(doc, field => fitPixelDoc(field, width, Math.ceil(height / 2)));
  const [w, h] = dimensions(doc, width, height), scale = Math.min(w / doc.width, h / doc.height);
  const cw = Math.max(1, Math.min(w, Math.round(doc.width * scale))), ch = Math.max(1, Math.min(h, Math.round(doc.height * scale)));
  const ox = Math.floor((w - cw) / 2), oy = Math.floor((h - ch) / 2);
  return { ...doc, width: w, height: h, frames: doc.frames.map(f => ({ ...f, cels: f.cels.map(cel => {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++)
      out[(oy + y) * w + ox + x] = cel[Math.min(doc.height - 1, Math.floor((y + .5) * doc.height / ch)) * doc.width + Math.min(doc.width - 1, Math.floor((x + .5) * doc.width / cw))];
    if (!out.some(value => pixelIndex(value))) {
      const first = cel.findIndex(value => pixelIndex(value) !== 0);
      if (first >= 0) out[(oy + Math.min(ch - 1, Math.floor(Math.floor(first / doc.width) * ch / doc.height))) * w + ox + Math.min(cw - 1, Math.floor((first % doc.width) * cw / doc.width))] = cel[first];
    }
    return out;
  }) })) };
}

export function cropPixelDoc(doc: PixelDoc, rect: PixelRect): PixelDoc {
  if (doc.spriteFields) {
    const y = Math.floor(rect.y / 2);
    return transformSpriteFields(doc, field => cropPixelDoc(field, { ...rect, y, h: Math.ceil((rect.y + rect.h) / 2) - y }));
  }
  const x = clamp(Math.floor(rect.x), doc.width - 1), y = clamp(Math.floor(rect.y), doc.height - 1);
  const cw = Math.max(1, Math.min(doc.width - x, Math.round(rect.w))), ch = Math.max(1, Math.min(doc.height - y, Math.round(rect.h)));
  const [w, h] = dimensions(doc, cw, ch);
  return { ...doc, width: w, height: h, frames: doc.frames.map(f => ({ ...f, cels: f.cels.map(c => {
    const out = new Uint8Array(w * h);
    for (let dy = 0; dy < ch; dy++) out.set(c.subarray((y + dy) * doc.width + x, (y + dy) * doc.width + x + cw), dy * w);
    return out;
  }) })) };
}

export function scalePixelDoc(doc: PixelDoc, width: number, height: number): PixelDoc {
  if (doc.spriteFields) return transformSpriteFields(doc, field => scalePixelDoc(field, width, Math.ceil(height / 2)));
  const [w, h] = dimensions(doc, width, height);
  return { ...doc, width: w, height: h, frames: doc.frames.map(f => ({ ...f, cels: f.cels.map(c => Uint8Array.from({ length: w * h }, (_, i) => c[Math.floor(Math.floor(i / w) * doc.height / h) * doc.width + Math.floor((i % w) * doc.width / w)])) })) };
}

export function rotatePixelDoc(doc: PixelDoc): PixelDoc {
  if (doc.spriteFields) return transformSpriteFields(doc, rotatePixelDoc);
  requireUnlockedPixelLayers(doc);
  return { ...doc, width: doc.height, height: doc.width, frames: doc.frames.map(f => ({ ...f, cels: f.cels.map(c => {
    const out = new Uint8Array(c.length);
    for (let y = 0; y < doc.height; y++) for (let x = 0; x < doc.width; x++) out[x * doc.height + doc.height - y - 1] = c[y * doc.width + x];
    return out;
  }) })) };
}

export function duplicatePixelLayer(doc: PixelDoc, layer: number): PixelDoc {
  if (doc.width * doc.height * doc.frames.length * (doc.layers.length + 1) > 64 * 1024 * 1024) throw new Error("A cópia ultrapassaria 64 milhões de pixels no documento. A camada original foi preservada.");
  const meta = doc.layers[layer];
  return { ...doc, layers: [...doc.layers.slice(0, layer + 1), { ...meta, id: newPixelId("layer"), name: `${meta.name} — cópia`, locked: undefined }, ...doc.layers.slice(layer + 1)], frames: doc.frames.map(f => ({ ...f, cels: [...f.cels.slice(0, layer + 1), new Uint8Array(f.cels[layer]), ...f.cels.slice(layer + 1)] })) };
}

export function pixelLayerMergeBlocked(doc: PixelDoc, layer: number): string | undefined {
  if (!doc.layers[layer - 1]) return "Selecione uma camada com outra abaixo.";
  if (isPixelLayerLocked(doc, layer) || isPixelLayerLocked(doc, layer - 1)) return "Desbloqueie as duas camadas para unir.";
  if (!isPixelLayerVisible(doc, layer) || !isPixelLayerVisible(doc, layer - 1)) return "Mostre as duas camadas antes de unir. As camadas ocultas foram preservadas.";
  if (doc.layers[layer].groupId !== doc.layers[layer - 1].groupId) return "Mova as duas camadas para o mesmo grupo ou para fora dos grupos.";
  if (doc.layers.slice(layer - 1, layer + 2).some(item => item.clipToBelow)) return "Desative os recortes nestas camadas e na camada acima antes de unir.";
}

export function mergePixelLayerDown(doc: PixelDoc, layer: number): PixelDoc {
  if (layer < 1) return doc;
  const blocked = pixelLayerMergeBlocked(doc, layer);
  if (blocked) throw new Error(blocked);
  return { ...doc, layers: doc.layers.filter((_, i) => i !== layer), frames: doc.frames.map(f => ({ ...f, cels: f.cels.filter((_, i) => i !== layer).map((c, i) => i === layer - 1 ? Uint8Array.from(c, (p, index) => pixelIndex(f.cels[layer][index]) ? f.cels[layer][index] : p) : c) })) };
}

/** Add a border as a separate editable layer; no destructive flattening. */
export function addPixelBorder(doc: PixelDoc, scope: PixelEditScope, value: number, thickness: number, outline: boolean, directions: 4 | 8 = 8): PixelDoc {
  const next = addLayer(doc, outline ? "Contorno" : "Moldura"), n = Math.max(1, Math.min(8, Math.round(thickness)));
  const r = scope.rect ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  for (let fi = 0; fi < doc.frames.length; fi++) {
    if (!scope.allFrames && fi !== scope.frame) continue;
    const source = doc.frames[fi].cels[scope.layer], dest = next.frames[fi].cels[next.layers.length - 1];
    for (let y = Math.max(0, r.y); y < Math.min(doc.height, r.y + r.h); y++) for (let x = Math.max(0, r.x); x < Math.min(doc.width, r.x + r.w); x++) {
      const i = y * doc.width + x;
      if (scope.mask && !scope.mask[i]) continue;
      if (!outline) { if (x < r.x + n || y < r.y + n || x >= r.x + r.w - n || y >= r.y + r.h - n) dest[i] = value; continue; }
      if (pixelIndex(source[i])) continue;
      for (let dy = -n; dy <= n && !dest[i]; dy++) for (let dx = -n; dx <= n; dx++) {
        if (directions === 4 && Math.abs(dx) + Math.abs(dy) > n) continue;
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < doc.width && yy < doc.height && pixelIndex(source[yy * doc.width + xx])
          && inPixelScope(doc, scope, fi, scope.layer, yy * doc.width + xx)) { dest[i] = value; break; }
      }
    }
  }
  return next;
}

/** Merge a prepared image into a new layer using current colors. Other layers,
 * frames and palette slots remain untouched; animation count is never truncated. */
export function collagePixelDoc(doc: PixelDoc, source: PixelDoc, frame: number, line: number): PixelDoc {
  if (source.frames.length !== 1 && source.frames.length !== doc.frames.length) throw new Error("A imagem tem outra quantidade de quadros. Abra-a como recurso separado ou use uma imagem estática na colagem.");
  if (source.frames.length > 1 && source.frames.some((f, i) => f.durationMs !== doc.frames[i].durationMs)) throw new Error("As animações têm durações diferentes. Abra a imagem como recurso separado ou alinhe os tempos antes de fazer a colagem; nenhum quadro foi alterado.");
  const next = addLayer(doc, source.name), scale = Math.min(1, doc.width / source.width, doc.height / source.height);
  next.layers[next.layers.length - 1].originalSource = source.originalSource;
  const w = Math.max(1, Math.round(source.width * scale)), h = Math.max(1, Math.round(source.height * scale));
  const offsetX = Math.floor((doc.width - w) / 2), offsetY = Math.floor((doc.height - h) / 2);
  for (let fi = 0; fi < doc.frames.length; fi++) {
    if (source.frames.length === 1 && fi !== frame) continue;
    const src = compositeFrame(source, source.frames.length === 1 ? 0 : fi);
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const at = Math.floor(y * source.height / h) * source.width + Math.floor(x * source.width / w);
      const value = src[at];
      if (pixelIndex(value)) rgba.set([...rgbOf(source, value), 255], (y * w + x) * 4);
    }
    const converted = quantizeRgba(rgba, w, h, line, doc.palettes[line], { lockedSlots: Array.from({ length: 15 }, (_, i) => i + 1) });
    const dest = next.frames[fi].cels[next.layers.length - 1];
    for (let y = 0; y < h; y++) dest.set(converted.pixels.subarray(y * w, (y + 1) * w), (offsetY + y) * doc.width + offsetX);
  }
  return next;
}

/** Connected color erasure: one click samples the background; enclosed regions
 * of the same color remain untouched. This is a color tool, not neural matting. */
export function erasePixelRegion(doc: PixelDoc, scope: PixelEditScope, x: number, y: number, tolerance: number): PixelDoc {
  if (isPixelLayerLocked(doc, scope.layer)) return doc;
  let changed = false;
  const frames = doc.frames.map((frame, fi) => {
    if (!scope.allFrames && fi !== scope.frame) return frame;
    const cel = frame.cels[scope.layer], start = y * doc.width + x;
    if (!cel || !pixelIndex(cel[start])) return frame;
    const seed = rgbOf(doc, cel[start]), queue = [start], seen = new Uint8Array(cel.length), out = new Uint8Array(cel);
    for (let n = 0; n < queue.length; n++) {
      const i = queue[n]; if (seen[i]) continue; seen[i] = 1;
      if (!pixelIndex(cel[i]) || !inPixelScope(doc, scope, fi, scope.layer, i) || rgbOf(doc, cel[i]).some((c, ch) => Math.abs(c - seed[ch]) > tolerance)) continue;
      out[i] = 0; changed = true; const px = i % doc.width, py = Math.floor(i / doc.width);
      if (px) queue.push(i - 1); if (px < doc.width - 1) queue.push(i + 1);
      if (py) queue.push(i - doc.width); if (py < doc.height - 1) queue.push(i + doc.width);
    }
    return { ...frame, cels: frame.cels.map((c, li) => li === scope.layer ? out : c) };
  });
  return changed ? { ...doc, frames } : doc;
}

export interface PixelZoomStage {
  level: number;
  columns: number[];
  rows: number[];
  width: number;
  height: number;
}

export const DEFAULT_PIXEL_ZOOM: PixelZoomOptions = { divisions: 4, maxLevels: 3, anchor: "base", axes: "xy", minimum: 8 };

export function pixelZoomSource(doc: PixelDoc, layer: number): PixelZoomTrack {
  return doc.depthZoom?.[doc.layers[layer].id] ?? {
    options: DEFAULT_PIXEL_ZOOM,
    sourceFrames: doc.frames.map(frame => ({ id: frame.id, pixels: frame.cels[layer], level: 0 })),
  };
}

/** Keep source poses by stable ID. A geometry change creates a new coordinate space. */
export function retainPixelZoomSources(previous: PixelDoc, next: PixelDoc): PixelDoc {
  if (!next.depthZoom) return next;
  const changedGeometry = next.width !== previous.width || next.height !== previous.height;
  const depthZoom = Object.fromEntries(Object.entries(next.depthZoom).flatMap(([id, track]) => {
    const layer = next.layers.findIndex(item => item.id === id);
    if (layer === -1 || next.spriteFields || next.target !== "sprite"
      || (changedGeometry && track === previous.depthZoom?.[id])
      || track.sourceFrames.some(frame => frame.pixels.length !== next.width * next.height)) return [];
    const sources = new Map(track.sourceFrames.map(frame => [frame.id, frame]));
    const sourceFrames = next.frames.map(frame => {
      const source = sources.get(frame.id);
      return source && source.level !== 0 ? source : { id: frame.id, pixels: frame.cels[layer], level: 0 };
    });
    return [[id, { ...track, sourceFrames }]];
  }));
  return { ...next, depthZoom: Object.keys(depthZoom).length ? depthZoom : undefined };
}

function zoomAxis(width: number, height: number, frames: Uint8Array[], source: number[], other: number[], count: number, xAxis: boolean, protectBase: boolean): number[] | null {
  if (!count) return source;
  const positions = new Set(source);
  // Aggregate protection over the animation so that every frame shares the same seams.
  const supported = frames.map(pixels => {
    const runs = other.map(cross => source.filter(axis => pixelIndex(pixels[xAxis ? cross * width + axis : axis * width + cross])).length);
    const paletteUses = new Uint32Array(64);
    pixels.forEach(value => { if (pixelIndex(value)) paletteUses[value]++; });
    const bounds = protectBase ? pixelMaskBounds(pixels.map(value => Number(pixelIndex(value) !== 0)), width) : null;
    return { pixels, runs, paletteUses, base: bounds ? bounds.y + bounds.h - 1 : -1 };
  });
  for (let cut = 1; cut <= count; cut++) {
    const seam = cut * (xAxis ? width : height) / (count + 1) - .5;
    const radius = Math.max(2, Math.min(8, Math.floor((xAxis ? width : height) / (count + 1) / 2)));
    let best = -1, bestScore = Infinity;
    const kept = [...positions];
    for (const [position, axis] of kept.entries()) {
      if (axis <= 0 || axis >= (xAxis ? width : height) - 1 || Math.abs(axis - seam) > radius) continue;
      let score = Math.abs(axis - seam) * 2;
      for (const { pixels, runs, paletteUses, base } of supported) {
        if (protectBase && axis === base) { score = Infinity; break; }
        for (let n = 0; n < other.length && score <= bestScore; n++) {
          const cross = other[n], at = xAxis ? cross * width + axis : axis * width + cross;
          const value = pixels[at];
          if (!pixelIndex(value)) continue;
          const atAxis = (coordinate: number) => xAxis ? cross * width + coordinate : coordinate * width + cross;
          const atCross = (coordinate: number) => xAxis ? coordinate * width + axis : axis * width + coordinate;
          const followsThinLine = !pixelIndex(pixels[atAxis(kept[position - 1])]) && !pixelIndex(pixels[atAxis(kept[position + 1])])
            && (pixels[atCross(other[n - 1])] === value || pixels[atCross(other[n + 1])] === value);
          // Never remove the only opaque sample on a scanline or the sole use of a detail colour.
          if (runs[n] <= 1 || paletteUses[value] <= 1 || followsThinLine) { score = Infinity; break; }
          const neighbor = xAxis ? 1 : width;
          score += !pixelIndex(pixels[at - neighbor]) || !pixelIndex(pixels[at + neighbor]) ? 5 : 1;
        }
      }
      if (score < bestScore || (score === bestScore && best >= 0 && (source.length % 2 ? axis > best : axis < best))) {
        best = axis; bestScore = score;
      }
    }
    if (best === -1) return null;
    positions.delete(best);
    for (const { pixels, runs, paletteUses } of supported) other.forEach((cross, n) => {
      const value = pixels[xAxis ? cross * width + best : best * width + cross];
      if (pixelIndex(value)) { runs[n]--; paletteUses[value]--; }
    });
  }
  return [...positions];
}

export function planPixelZoom(doc: PixelDoc, source: PixelZoomTrack["sourceFrames"], options: PixelZoomOptions): PixelZoomStage[] {
  if (!validPixelZoomOptions(options)) throw new Error("Escolha divisões, eixos, âncora e tamanho mínimo válidos.");
  if (doc.target !== "sprite" || doc.spriteFields) throw new Error("Pseudo-zoom disponível para sprites com tiles de 8 × 8.");
  if (doc.width * doc.height * source.length > 4 * 1024 * 1024) throw new Error("Use até 4 milhões de pixels na camada para calcular os estágios.");
  const frames = source.map(frame => frame.pixels);
  const fullColumns = Array.from({ length: doc.width }, (_, i) => i), fullRows = Array.from({ length: doc.height }, (_, i) => i);
  const occupiedSize = (pixels: Uint8Array, cols: number[], lines: number[]) => {
    let left = cols.length, right = -1, top = lines.length, bottom = -1;
    for (const [y, row] of lines.entries()) for (const [x, column] of cols.entries()) {
      if (!pixelIndex(pixels[row * doc.width + column])) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return [Math.max(0, right - left + 1), Math.max(0, bottom - top + 1)];
  };
  const minimumInk = frames.map(pixels => occupiedSize(pixels, fullColumns, fullRows).map(size => Math.min(size, options.minimum)));
  let columns = fullColumns, rows = fullRows;
  const stages: PixelZoomStage[] = [{ level: 0, columns, rows, width: columns.length, height: rows.length }];
  const cutX = options.axes === "y" ? 0 : options.divisions - 1, cutY = options.axes === "x" ? 0 : options.divisions - 1;
  for (let level = 1; level <= options.maxLevels; level++) {
    if (columns.length - cutX < options.minimum || rows.length - cutY < options.minimum) break;
    const nextColumns = zoomAxis(doc.width, doc.height, frames, columns, rows, cutX, true, false);
    if (!nextColumns) break;
    const nextRows = zoomAxis(doc.width, doc.height, frames, rows, nextColumns, cutY, false, options.anchor === "base");
    if (!nextRows) break;
    if (frames.some((pixels, i) => occupiedSize(pixels, nextColumns, nextRows).some((size, axis) => size < minimumInk[i][axis]))) break;
    columns = nextColumns; rows = nextRows;
    stages.push({ level, columns, rows, width: columns.length, height: rows.length });
  }
  return stages;
}

export function renderPixelZoom(doc: PixelDoc, pixels: Uint8Array, stage: PixelZoomStage, anchor: PixelZoomOptions["anchor"]): Uint8Array {
  if (stage.level === 0) return pixels;
  const out = new Uint8Array(pixels.length);
  const { x, y } = pixelZoomOffset(doc, pixels, stage, anchor);
  stage.rows.forEach((sourceY, sy) => stage.columns.forEach((sourceX, sx) => {
    out[(y + sy) * doc.width + x + sx] = pixels[sourceY * doc.width + sourceX];
  }));
  return out;
}

function pixelZoomOffset(doc: PixelDoc, pixels: Uint8Array, stage: PixelZoomStage, anchor: PixelZoomOptions["anchor"]) {
  const dx = Math.floor((doc.width - stage.width) / 2);
  let dy = Math.floor((doc.height - stage.height) / 2);
  if (anchor === "base") {
    let base = -1;
    for (let index = pixels.length - 1; index >= 0; index--) if (pixelIndex(pixels[index])) { base = Math.floor(index / doc.width); break; }
    const mapped = stage.rows.indexOf(base);
    dy = mapped < 0 ? doc.height - stage.height : base - mapped;
  }
  return { x: dx, y: dy };
}

export function applyPixelZoom(doc: PixelDoc, scope: PixelEditScope, track: PixelZoomTrack, stage: PixelZoomStage, options: PixelZoomOptions): PixelDoc {
  if (isPixelLayerLocked(doc, scope.layer)) return doc;
  const layerId = doc.layers[scope.layer].id;
  const tracks = Object.keys(doc.depthZoom ?? {}).filter(id => id !== layerId).length + 1;
  // Leave room for base64 and metadata within the native reader's 20 MiB ceiling.
  if (doc.width * doc.height * doc.frames.length * (doc.layers.length + tracks) > 14 * 1024 * 1024) {
    throw new Error("Os originais de pseudo-zoom excederiam o limite de reabertura. Reduza o número de quadros, camadas ou o tamanho do recurso.");
  }
  const sourceFrames = track.sourceFrames.map((source, i) => scope.allFrames || scope.frame === i ? { ...source, level: stage.level } : source);
  const frames = doc.frames.map((frame, index) => {
    if (!scope.allFrames && scope.frame !== index) return frame;
    const cels = frame.cels.map((cel, layer) => layer === scope.layer ? renderPixelZoom(doc, sourceFrames[index].pixels, stage, options.anchor) : cel);
    return { ...frame, cels };
  });
  const next = { ...doc, frames, depthZoom: { ...doc.depthZoom, [layerId]: { options, sourceFrames } } };
  assertNoNewTileConflicts(doc, next, scope);
  return next;
}

export function buildPixelZoomTable(doc: PixelDoc, layer: number, track: PixelZoomTrack, stages: PixelZoomStage[], options: PixelZoomOptions, deduplicate: boolean) {
  if (doc.width * doc.height * doc.frames.length * stages.length > 8 * 1024 * 1024) {
    throw new Error("A tabela excede 8 milhões de pixels. Reduza os quadros ou o número de níveis.");
  }
  const { patterns, index } = createIndexedTileTable(doc, deduplicate);
  const frames: PixelDoc["frames"] = [];
  const levels = stages.map(stage => {
    const rendered = applyPixelZoom(doc, { frame: 0, layer, allFrames: true }, track, stage, options);
    return {
      ...stage,
      cutX: Array.from({ length: doc.width }, (_, i) => i).filter(i => !stage.columns.includes(i)),
      cutY: Array.from({ length: doc.height }, (_, i) => i).filter(i => !stage.rows.includes(i)),
      frames: doc.frames.map((frame, frameIndex) => {
        frames.push(rendered.frames[frameIndex]);
        const offset = pixelZoomOffset(doc, track.sourceFrames[frameIndex].pixels, stage, options.anchor);
        return { id: frame.id, durationMs: frame.durationMs, sheetIndex: frames.length - 1, offset, ...index(compositeFrame(rendered, frameIndex)) };
      }),
    };
  });
  return { sheet: { ...doc, depthZoom: undefined, frames }, manifest: { schema: "retrodev.depth/v1", output: "baked-frames" as const, transparentIndex: 0, width: doc.width, height: doc.height, tileSize: 8, options, patterns, levels } };
}

export function createIndexedTileTable(doc: PixelDoc, deduplicate = true) {
  const patterns: number[][] = [];
  const patternIds = new Map<string, number>();
  const height = pixelTileHeight(doc);
  return { patterns, index: (pixels: Uint8Array) => {
    const empty: number[] = [];
    const tiles = analyzeTiles(doc, pixels).flatMap(({ tx, ty, lines, empty: isEmpty }, id) => {
      if (isEmpty) { empty.push(id); return []; }
      if (lines.length !== 1) throw new Error("A tabela produziria um tile com mais de uma linha de paleta.");
      const bytes = tilePixels(pixels, doc.width, tx, ty, height).map(pixelIndex);
      const variants = deduplicate ? tileVariants(bytes, height) : [];
      const flip = variants.findIndex(key => patternIds.has(key));
      if (flip >= 0) return [{ id, pattern: patternIds.get(variants[flip])!, bank: lines[0], flip }];
      const pattern = patterns.length;
      patterns.push(Array.from(bytes));
      if (deduplicate) patternIds.set(variants[0], pattern);
      return [{ id, pattern, bank: lines[0], flip: 0 }];
    });
    return { empty, tiles };
  } };
}
