import {
  addLayer, alignToTile, analyzeTiles, compositeFrame, isPixelLayerLocked, packPixel, pixelIndex, pixelLine, pixelTileHeight,
  requireUnlockedPixelLayers, shadeValue, type PixelDoc, type PixelEditScope,
} from "./pixelEditor";
import { inPixelScope } from "./pixelImageOps";

type Pair = [number, number];
type Connection = 4 | 8;
type Mapping = ReadonlyMap<number, number>;
export type EdgePolicy = "clip" | "inset" | "expand";
export type PixelFinish =
  | { kind: "stroke"; placement: "outer" | "inner" | "selective"; connectivity: Connection; thickness: number; slot: number; map: Mapping }
  | { kind: "bevel"; light: Pair; thickness: number; highlight: Mapping; shadow: Mapping }
  | { kind: "inner-shadow"; offset: Pair; map: Mapping; dither: boolean }
  | { kind: "glow"; ramp: number[]; mask: "none" | "checker" | "bayer" }
  | { kind: "shadow"; mode: "drop" | "skew"; offset: Pair; slot: number; checker: boolean }
  | { kind: "pattern"; size: 4 | 8; pattern: number[]; targets: number[]; map: Mapping }
  | { kind: "morphology"; op: "dilate" | "erode"; connectivity: Connection; preserveThin: boolean }
  | { kind: "despeckle"; removeOrphans: boolean; fillSingleHoles: boolean; minCluster: number; byColor: boolean };

const cardinal: Pair[] = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const MAX_OFFSET = 16;

export function parseFinishIndices(text: string): number[] {
  if (!text.trim()) return [];
  const values = text.trim().split(/[,\s]+/).map(Number);
  if (values.some(v => !Number.isInteger(v) || v < 1 || v > 15) || new Set(values).size !== values.length)
    throw new Error("Use índices diferentes entre 1 e 15, separados por vírgula.");
  return values;
}

export function parseFinishMap(text: string): Mapping {
  const mapping = new Map<number, number>();
  if (!text.trim()) return mapping;
  for (const pair of text.trim().split(/\s*[,;]\s*/)) {
    const match = pair.trim().match(/^(\d+)\s*(?:->|→|>)\s*(\d+)$/);
    const from = Number(match?.[1]), to = Number(match?.[2]);
    if (!match || from < 1 || from > 15 || to < 1 || to > 15 || mapping.has(from))
      throw new Error("Use trocas como 3→7, 4→8 com índices de 1 a 15 e uma troca por origem.");
    mapping.set(from, to);
  }
  return mapping;
}

export function finishShade(doc: PixelDoc, value: number, map: Mapping, lighten: boolean): number {
  const slot = map.get(pixelIndex(value));
  return slot === undefined ? (map.size ? value : shadeValue(doc, value, lighten)) : packPixel(pixelLine(value), slot);
}

function neighborhood(radius: number, connectivity: Connection): (Pair & { distance: number })[] {
  const offsets: (Pair & { distance: number })[] = [];
  for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
    const distance = connectivity === 4 ? Math.abs(x) + Math.abs(y) : Math.max(Math.abs(x), Math.abs(y));
    if (distance && distance <= radius) offsets.push(Object.assign([x, y] as Pair, { distance }));
  }
  return offsets.sort((a, b) => a.distance - b.distance);
}

function cleanupMask(cel: Uint8Array, width: number, operation: Extract<PixelFinish, {kind: "despeckle"}>) {
  const remove = new Uint8Array(cel.length), seen = new Uint8Array(cel.length);
  if (!operation.removeOrphans) return remove;
  for (let i = 0; i < cel.length; i++) {
    if (seen[i] || !pixelIndex(cel[i])) continue;
    const group = [i];
    seen[i] = 1;
    for (let cursor = 0; cursor < group.length; cursor++) {
      const index = group[cursor], x = index % width;
      for (const [dx, dy] of cardinal) {
        if (x + dx < 0 || x + dx >= width) continue;
        const next = index + dx + dy * width;
        if (next < 0 || next >= cel.length || seen[next] || !pixelIndex(cel[next]) || (operation.byColor && cel[next] !== cel[i])) continue;
        seen[next] = 1; group.push(next);
      }
    }
    if (group.length < operation.minCluster) for (const index of group) remove[index] = 1;
  }
  return remove;
}

function prepareCel(doc: PixelDoc, scope: PixelEditScope, frame: number, bank: number, effect: PixelFinish) {
  const { width, height } = doc, source = doc.frames[frame].cels[scope.layer];
  const radius = effect.kind === "stroke" || effect.kind === "bevel" ? effect.thickness : effect.kind === "glow" ? effect.ramp.length : 1;
  const border = effect.kind === "shadow" ? MAX_OFFSET + 4 : radius;
  const outer = effect.kind === "glow" || effect.kind === "shadow" || (effect.kind === "stroke" && effect.placement !== "inner")
    || (effect.kind === "morphology" && effect.op === "dilate");
  const distances = neighborhood(radius, effect.kind === "stroke" || effect.kind === "morphology" ? effect.connectivity : 4);
  const read = (x: number, y: number) => {
    const value = x >= 0 && x < width && y >= 0 && y < height ? source[y * width + x] : 0;
    return pixelIndex(value) ? value : 0;
  };
  const scoped = (x: number, y: number, seed = false) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return !seed && !scope.rect && !scope.mask;
    const index = y * width + x;
    return (!scope.color || seed || pixelIndex(source[index]))
      ? inPixelScope(doc, scope, frame, scope.layer, index)
      : inPixelScope(doc, { ...scope, color: null }, frame, scope.layer, index);
  };
  const seed = (x: number, y: number) => {
    const value = read(x, y);
    return value && pixelLine(value) === bank && scoped(x, y, true) ? value : 0;
  };
  const pixels = new Uint8Array((width + border * 2) * (height + border * 2));
  const pitch = width + border * 2, put = (x: number, y: number, value: number) => { pixels[(y + border) * pitch + x + border] = value; };
  const removes = effect.kind === "despeckle" ? cleanupMask(source, width, effect) : null;
  let foot = height - 1;
  if (effect.kind === "shadow" && effect.mode === "skew") {
    foot = -1;
    source.forEach((_, i) => { if (seed(i % width, Math.floor(i / width))) foot = Math.floor(i / width); });
  }
  const projected = new Set<number>();
  if (effect.kind === "shadow") source.forEach((_, i) => {
    const x = i % width, y = Math.floor(i / width);
    if (!seed(x, y)) return;
    const [dx, dy] = effect.offset;
    const compression = effect.mode === "skew" ? Math.min(2, Math.floor((foot - y) / 5)) : 0;
    const nextX = x + dx + (effect.mode === "skew" ? Math.round(dx * compression / 8) : 0);
    const nextY = (effect.mode === "skew" ? foot + 1 + compression : y) + dy;
    if (!effect.checker || (nextX + nextY) % 2 === 0) projected.add((nextY + border) * pitch + nextX + border);
  });
  const edge = { left: 0, top: 0, right: 0, bottom: 0 };
  let clipped = 0, changed = 0;
  const margin = outer ? border : 0;
  for (let y = -margin; y < height + margin; y++) for (let x = -margin; x < width + margin; x++) {
    const before = read(x, y);
    let after = before;
    const belongs = Boolean(before) && pixelLine(before) === bank;
    if ((!before || belongs) && scoped(x, y)) {
      switch (effect.kind) {
        case "stroke":
          if (before && effect.placement === "inner" && distances.some(([dx, dy]) => !read(x + dx, y + dy))) after = packPixel(bank, effect.slot);
          if (!before && effect.placement !== "inner") {
            const nearest = distances.find(([dx, dy]) => seed(x + dx, y + dy));
            if (nearest) after = effect.placement === "outer" ? packPixel(bank, effect.slot) : finishShade(doc, seed(x + nearest[0], y + nearest[1]), effect.map, false);
          }
          break;
        case "bevel": {
          if (!before) break;
          const [dx, dy] = effect.light;
          for (let i = 1; i <= effect.thickness; i++) {
            const lit = !read(x + dx * i, y + dy * i), shaded = !read(x - dx * i, y - dy * i);
            if (lit || shaded) { after = finishShade(doc, before, lit ? effect.highlight : effect.shadow, lit); break; }
          }
          break;
        }
        case "inner-shadow":
          if (before && !read(x - effect.offset[0], y - effect.offset[1]) && (!effect.dither || (x + y) % 2 === 0))
            after = finishShade(doc, before, effect.map, false);
          break;
        case "glow": {
          if (before) break;
          const nearest = distances.find(([dx, dy]) => seed(x + dx, y + dy));
          if (!nearest) break;
          const ring = nearest.distance, outerRing = ring === effect.ramp.length;
          if (!outerRing || effect.mask === "none" || (effect.mask === "checker" ? (x + y) % 2 === 0 : bayer[((y & 3) * 4) + (x & 3)] < 8))
            after = packPixel(bank, effect.ramp[ring - 1]);
          break;
        }
        case "shadow":
          if (!before && projected.has((y + border) * pitch + x + border)) after = packPixel(bank, effect.slot);
          break;
        case "pattern":
          if (before && (!effect.targets.length || effect.targets.includes(pixelIndex(before))) && effect.pattern[y % effect.size * effect.size + x % effect.size])
            after = finishShade(doc, before, effect.map, true);
          break;
        case "morphology":
          if (!before && effect.op === "dilate") {
            const nearest = distances.find(([dx, dy]) => seed(x + dx, y + dy));
            if (nearest) after = seed(x + nearest[0], y + nearest[1]);
          } else if (before && effect.op === "erode") {
            const count = distances.filter(([dx, dy]) => read(x + dx, y + dy)).length;
            const neighbors = cardinal.filter(([dx, dy]) => read(x + dx, y + dy));
            const [first, second] = neighbors;
            const hasDiagonalBridge = neighbors.length === 2 && first[0] !== -second[0] && first[1] !== -second[1]
              && read(x + first[0] + second[0], y + first[1] + second[1]);
            const thin = neighbors.length < 2 || (neighbors.length === 2
              && !hasDiagonalBridge);
            if (count < distances.length && (!effect.preserveThin || !thin)) after = 0;
          }
          break;
        case "despeckle": {
          if (before && removes?.[y * width + x]) after = 0;
          if (!before && effect.fillSingleHoles) {
            const neighbors = cardinal.map(([dx, dy]) => read(x + dx, y + dy));
            if (neighbors.every((value, i) => value && pixelLine(value) === bank && !removes?.[(y + cardinal[i][1]) * width + x + cardinal[i][0]])) {
              after = [...neighbors].sort((a, b) => neighbors.filter(v => v === b).length - neighbors.filter(v => v === a).length || a - b)[0];
            }
          }
          break;
        }
      }
    }
    if (after !== before) changed++;
    if (after && (x < 0 || x >= width || y < 0 || y >= height)) {
      clipped++;
      edge.left = Math.max(edge.left, -x); edge.top = Math.max(edge.top, -y);
      edge.right = Math.max(edge.right, x - width + 1); edge.bottom = Math.max(edge.bottom, y - height + 1);
    }
    put(x, y, after);
  }
  return { pixels, border, pitch, edge, clipped, changed };
}

export function applyPixelFinish(doc: PixelDoc, scope: PixelEditScope, bank: number, effect: PixelFinish, policy: EdgePolicy = "clip") {
  if (doc.spriteFields) throw new Error("Os acabamentos usam tiles 8×8. Edite os campos entrelaçados no fluxo próprio.");
  if (isPixelLayerLocked(doc, scope.layer)) throw new Error("Desbloqueie a camada para aplicar o acabamento.");
  const selected = scope.allFrames ? doc.frames.map((_, i) => i) : [scope.frame];
  if (!doc.layers[scope.layer] || selected.some(frame => !doc.frames[frame]) || !Number.isInteger(bank) || bank < 0 || bank > 3)
    throw new Error("Selecione um quadro, uma camada e um banco válidos.");
  validateFinish(effect);
  if (doc.width * doc.height * selected.length > 4 * 1024 * 1024) throw new Error("Edite menos quadros por vez para gerar a prévia.");
  const results = new Map(selected.map(frame => [frame, prepareCel(doc, scope, frame, bank, effect)]));
  const edge = { left: 0, top: 0, right: 0, bottom: 0 };
  let clipped = 0, changed = 0;
  for (const result of results.values()) {
    for (const key of Object.keys(edge) as (keyof typeof edge)[]) edge[key] = Math.max(edge[key], result.edge[key]);
    clipped += result.clipped; changed += result.changed;
  }
  if (!changed) return { doc, clipped: 0, shifted: false, expanded: false };
  const expand = clipped > 0 && policy === "expand", inset = clipped > 0 && policy === "inset";
  if (!expand && !inset && changed === clipped) return { doc, clipped, shifted: false, expanded: false };
  if (inset && (scope.rect || scope.mask || scope.color != null)) throw new Error("Limpe a seleção e o isolamento para recuar a camada inteira.");
  if (expand) requireUnlockedPixelLayers(doc);
  const alignPad = (value: number) => value ? alignToTile(value) : 0;
  const dx = expand ? alignPad(edge.left) : inset ? edge.left - edge.right : 0;
  const tileHeight = pixelTileHeight(doc);
  const dy = expand ? Math.ceil(edge.top / tileHeight) * tileHeight : inset ? edge.top - edge.bottom : 0;
  const width = expand ? alignToTile(doc.width + dx + edge.right) : doc.width;
  const height = expand ? Math.ceil((doc.height + dy + edge.bottom) / tileHeight) * tileHeight : doc.height;
  const separate = effect.kind === "stroke" && effect.placement !== "inner";
  const tracks = expand ? 0 : Object.keys(doc.depthZoom ?? {}).length;
  if (width > 512 || height > 512 || width * height * doc.frames.length * (doc.layers.length + tracks + Number(separate)) > 14 * 1024 * 1024)
    throw new Error("O acabamento ultrapassaria o limite de reabertura do documento.");
  const base = separate ? addLayer(doc, "Contorno") : doc;
  const frames = base.frames.map((frame, index) => {
    const result = results.get(index);
    if (!result && !expand) return frame;
    const cels = frame.cels.map((cel, layer) => {
      if (result && (layer === scope.layer || (separate && layer === frame.cels.length - 1))) {
        const next = new Uint8Array(width * height);
        for (let y = -result.border; y < doc.height + result.border; y++) for (let x = -result.border; x < doc.width + result.border; x++) {
          const value = result.pixels[(y + result.border) * result.pitch + x + result.border];
          if (!value) continue;
          const isSource = x >= 0 && x < doc.width && y >= 0 && y < doc.height && pixelIndex(doc.frames[index].cels[scope.layer][y * doc.width + x]);
          if (separate && (layer === scope.layer ? !isSource : isSource)) continue;
          if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) next[(y + dy) * width + x + dx] = value;
          else if (inset) throw new Error("A camada com o acabamento não cabe após recuar. Amplie o canvas ou use recorte.");
        }
        return next;
      }
      if (!expand) return cel;
      const next = new Uint8Array(width * height);
      for (let y = 0; y < doc.height; y++) next.set(cel.subarray(y * doc.width, (y + 1) * doc.width), (y + dy) * width + dx);
      return next;
    });
    return { ...frame, cels };
  });
  const next = { ...base, width, height, frames, depthZoom: expand ? undefined : doc.depthZoom };
  for (const frame of selected) {
    const old = analyzeTiles(doc, compositeFrame(doc, frame));
    if (analyzeTiles(next, compositeFrame(next, frame)).some(tile => {
      const tileX = tile.tx - (expand ? dx / 8 : 0), tileY = tile.ty - (expand ? dy / pixelTileHeight(doc) : 0);
      return tile.lines.length > 1 && (tileX < 0 || tileX >= doc.width / 8 || tileY < 0 || (old[tileY * (doc.width / 8) + tileX]?.lines.length ?? 0) < 2);
    })) throw new Error("O acabamento criaria um tile com bancos misturados. Escolha o banco do desenho ou unifique a paleta.");
  }
  return { doc: next, clipped: inset || expand ? 0 : clipped, shifted: inset, expanded: expand };
}

function validateFinish(effect: PixelFinish) {
  const number = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  const slot = (n: number) => number(n, 1, 15);
  if (effect.kind === "stroke" && (!number(effect.thickness, 1, 8) || !slot(effect.slot))
    || effect.kind === "bevel" && (!number(effect.thickness, 1, 4) || !effect.light.some(Boolean) || !effect.light.every(v => number(v, -1, 1)))
    || effect.kind === "inner-shadow" && !effect.offset.every(n => number(n, -MAX_OFFSET, MAX_OFFSET))
    || effect.kind === "shadow" && (!slot(effect.slot) || !effect.offset.every(n => number(n, -MAX_OFFSET, MAX_OFFSET)))
    || effect.kind === "glow" && (!number(effect.ramp.length, 1, 3) || !effect.ramp.every(slot))
    || effect.kind === "pattern" && (effect.pattern.length !== effect.size ** 2 || effect.pattern.some(n => n !== 0 && n !== 1) || !effect.targets.every(slot))
    || effect.kind === "despeckle" && !number(effect.minCluster, 2, 32)) throw new Error("Revise os parâmetros do acabamento.");
}
