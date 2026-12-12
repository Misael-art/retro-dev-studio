import {
  compositeFrame, isPixelLayerLocked, isPixelLayerVisible, mdColorToCram, mdLuminance, newPixelId, pixelIndex,
  pixelMaskBounds, pixelTileHeight, sanitizeSymbol, type MdColor, type PixelDoc, type PixelEditScope, type PixelFrame, type PixelRect,
} from "./pixelEditor";
import { createIndexedTileTable, DEFAULT_PIXEL_ZOOM, planPixelZoom, renderPixelZoom } from "./pixelImageOps";
import { finishShade, parseFinishIndices, parseFinishMap } from "./pixelFinishes";

export type SequenceCategory = "palette" | "status" | "motion";
export type ClassicOutput = "palette-ramp" | "baked-frames";
type Parameter = { title: string; value: string | number; min?: number; max?: number; choices?: Record<string, string> };
const number = (title: string, value: number, min: number, max: number): Parameter => ({ title, value, min, max });
const choice = (title: string, value: string, choices: Record<string, string>): Parameter => ({ title, value, choices });
const slot = (title: string, value: number): Parameter => number(title, value, 1, 15);
const frames = number("Quadros por pose", 8, 2, 32);
const stepMs = number("Duração do passo (ms)", 67, 17, 2000);
const axis = choice("Direção do deslocamento", "x", { x: "Horizontal", y: "Vertical" });
const anchor = choice("Âncora", "base", { base: "Base-centro", center: "Centro" });

export const CLASSIC_SEQUENCES = {
  cycle: { label: "Ciclagem de paleta", category: "palette", output: "palette-ramp", loop: true, fields: {
    start: slot("Primeiro índice", 9), end: slot("Último índice", 11), dir: choice("Sentido", "forward", { forward: "Crescente", reverse: "Decrescente" }),
    stepMs, pingPong: choice("Movimento", "no", { no: "Circular", yes: "Ida e volta" }),
  } },
  pulse: { label: "Hit-flash e pulso de carga", category: "status", output: "palette-ramp", loop: false, fields: {
    mode: choice("Modo", "flash", { flash: "Impacto", invert: "Impacto, inversão e retorno", charge: "Carga acelerada" }),
    targetIndex: slot("Índice de cor do brilho", 15), pulses: number("Pulsos", 2, 1, 12), holdMs: number("Duração inicial do pulso (ms)", 67, 17, 1000),
  } },
  silhouette: { label: "Silhueta e contra-luz", category: "palette", output: "palette-ramp", loop: false, fields: {
    fillIndex: slot("Índice do preenchimento", 1), rimIndex: slot("Índice exclusivo da borda", 15),
    rimDir: choice("Borda iluminada", "off", { off: "Desligada", left: "Esquerda", right: "Direita", top: "Topo" }), stepMs,
  } },
  wave: { label: "Ondulação por scanline", category: "motion", output: "baked-frames", loop: true, fields: {
    axis, amplitudePx: number("Amplitude (px)", 3, 0, 12), wavelengthPx: number("Comprimento de onda (px)", 16, 2, 64), frames, stepMs,
  } },
  beam: { label: "Teleporte por feixe", category: "motion", output: "baked-frames", loop: false, fields: {
    mode: choice("Sentido da transição", "out", { out: "Desmaterializar", in: "Materializar" }), beamWidthPx: number("Largura do feixe (px)", 2, 1, 2),
    beamIndex: slot("Índice do feixe", 15), frames, stepMs,
  } },
  squash: { label: "Squash & stretch discreto", category: "motion", output: "baked-frames", loop: false, fields: {
    mode: choice("Modo", "squash", { squash: "Comprimir na aterrissagem", stretch: "Alongar no impulso" }),
    strength: number("Intensidade (%)", 25, 5, 65), anchor, frames, stepMs,
  } },
  freeze: { label: "Petrificação e congelamento", category: "status", output: "baked-frames", loop: false, fields: {
    direction: choice("Frente de avanço", "up", { up: "Base para o topo", down: "Topo para a base", left: "Direita para a esquerda", right: "Esquerda para a direita" }),
    rampIndices: { title: "Rampa escuro → claro (índices separados por vírgula)", value: "9, 10, 11, 12" },
    crustIndex: slot("Índice das espículas", 15), crack: choice("Quadro final", "no", { no: "Congelado", yes: "Rachadura" }), frames, stepMs,
  } },
  slash: { label: "Corte de espada", category: "status", output: "baked-frames", loop: false, fields: {
    angle: choice("Inclinação do corte", "45", { "0": "Horizontal", "26": "Diagonal 26°", "45": "Diagonal 45°", "90": "Vertical" }),
    offsetPx: number("Deslizamento (px)", 3, 1, 4), gapPx: number("Abertura entre as metades (px)", 2, 0, 8),
    slashIndex: slot("Índice do filete", 15), frames, stepMs,
  } },
  breathe: { label: "Respiração automática", category: "motion", output: "baked-frames", loop: true, fields: {
    waistY: number("Linha da cintura (Y)", 20, 1, 31), liftPx: number("Elevação (px)", 1, 0, 4),
    swayPx: number("Balanço (px)", 0, 0, 1), frames, stepMs,
  } },
  shine: { label: "Varredura de brilho", category: "motion", output: "baked-frames", loop: false, fields: {
    frames: number("Quadros por pose", 6, 4, 6), bandWidth: number("Largura da faixa (px)", 3, 1, 12),
    angle: number("Inclinação da faixa (graus)", 45, -90, 90), stepMs,
    targetIndices: { title: "Índices-alvo (vazio cobre todos)", value: "" },
    brightenMap: { title: "Trocas de luz (3→7, 4→8)", value: "" },
  } },
  glitch: { label: "Interferência e holograma", category: "motion", output: "baked-frames", loop: true, fields: {
    bandHeightPx: choice("Altura das bandas", "2", { "2": "2 px", "4": "4 px" }), maxShiftPx: number("Deslocamento máximo (px)", 3, 0, 12),
    tearRate: number("Frequência de falhas (%)", 25, 0, 100), seed: number("Semente", 91, 0, 65535),
    tearIndex: number("Índice da falha (0 = transparente)", 0, 0, 15), frames, stepMs,
  } },
} satisfies Record<string, { label: string; category: SequenceCategory; output: ClassicOutput; loop: boolean; fields: Record<string, Parameter> }>;

export type ClassicEffect = keyof typeof CLASSIC_SEQUENCES;
export type ClassicParameters = Record<string, number | string>;
const SIZE = 32;
const AREA = SIZE * SIZE;
const TAU = 2 * Math.PI;
type Frame = { sourceIndex: number; sourceId: string; phase: number; durationMs: number };
type BakedFrame = Frame & { cel: Uint8Array; composite: Uint8Array };
type RampStep = { phase: number; durationMs: number; palette: MdColor[] };
type TileLayout = ReturnType<ReturnType<typeof createIndexedTileTable>["index"]>;
type Common = { effect: ClassicEffect; loop: boolean; params: ClassicParameters; source: number[]; extraTiles: number };
export type ClassicSequence = Common & (
  { output: "palette-ramp"; steps: RampStep[]; originalTiles: number; start: number; end: number } |
  { output: "baked-frames"; frames: BakedFrame[]; layouts: TileLayout[]; originalTiles: number; patterns: number[][] }
);

export function classicSequenceBlocked(doc: PixelDoc, scope: PixelEditScope): string | null {
  if (doc.target !== "sprite" || doc.width !== SIZE || doc.height !== SIZE || pixelTileHeight(doc) !== 8) {
    return "Use um sprite de 32×32 px com tiles de 8×8 e sem campos entrelaçados.";
  }
  if (!doc.layers[scope.layer] || !isPixelLayerVisible(doc, scope.layer) || isPixelLayerLocked(doc, scope.layer)) return "Selecione uma camada visível e desbloqueada.";
  if (scope.rect || scope.mask || scope.color != null) return "Limpe a seleção e o isolamento de cor para tratar a camada inteira.";
  return null;
}

function validatedParameters(effect: ClassicEffect, input: ClassicParameters): ClassicParameters {
  return Object.fromEntries(Object.entries<Parameter>(CLASSIC_SEQUENCES[effect].fields).map(([key, spec]) => {
    const value = input[key] ?? spec.value;
    if (typeof spec.value === "number" && (typeof value !== "number" || !Number.isInteger(value)
      || value < spec.min! || value > spec.max!)) throw new Error(spec.title + " fora do intervalo.");
    if (typeof spec.value === "string" && (typeof value !== "string"
      || (spec.choices && !Object.prototype.hasOwnProperty.call(spec.choices, value)))) throw new Error(spec.title + " inválido.");
    return [key, value];
  }));
}

function read(pixels: Uint8Array, x: number, y: number): number {
  return x >= 0 && x < SIZE && y >= 0 && y < SIZE ? pixels[y * SIZE + x] : 0;
}

function put(pixels: Uint8Array, x: number, y: number, value: number) {
  if (value && x >= 0 && x < SIZE && y >= 0 && y < SIZE) pixels[y * SIZE + x] = value;
}

function requireEdgeSlot(frames: Uint8Array[], rim: number, dir: string) {
  const dx = dir === "left" ? -1 : dir === "right" ? 1 : 0, dy = dir === "top" ? -1 : 0;
  let seen = false;
  for (const pixels of frames) for (const [i, value] of pixels.entries()) {
    if (!value) continue;
    const edge = !read(pixels, i % SIZE + dx, Math.floor(i / SIZE) + dy);
    if (edge !== (value === rim)) throw new Error("O contra-luz precisa de um índice exclusivo nos pixels da borda escolhida. Pinte essa borda com o índice indicado ou desligue o contra-luz.");
    seen ||= edge;
  }
  if (!seen) throw new Error("A borda escolhida está vazia.");
}

function paletteSteps(effect: ClassicEffect, params: ClassicParameters, base: MdColor[], originals: Uint8Array[]): RampStep[] {
  const n = (name: string) => Number(params[name]);
  const stages: { palette: MdColor[]; durationMs: number }[] = [];
  const add = (palette: MdColor[], durationMs: number) => stages.push({ palette, durationMs });
  if (effect === "cycle") {
    const start = n("start"), end = n("end"), length = end - start + 1;
    if (length < 2) throw new Error("A faixa da ciclagem precisa de pelo menos dois índices opacos.");
    const offsets = Array.from({ length }, (_, i) => i);
    if (params.pingPong === "yes") offsets.push(...offsets.slice(1, -1).reverse());
    const sign = params.dir === "reverse" ? -1 : 1;
    offsets.forEach(step => add(base.map((color, i) => i < start || i > end ? color : base[start + ((i - start - step * sign) % length + length) % length]), n("stepMs")));
  } else if (effect === "pulse") {
    for (let pulse = 0; pulse < n("pulses"); pulse++) {
      const duration = params.mode === "charge" ? Math.max(17, Math.round(n("holdMs") / (1 + pulse * .5))) : n("holdMs");
      add(base.map((color, i) => i ? base[n("targetIndex")] : color), duration);
      if (params.mode === "invert") add(base.map((color, i) => i ? color.map(channel => 7 - channel) as MdColor : color), duration);
      add(base, duration);
    }
  } else {
    const rim = n("rimIndex");
    if (params.rimDir !== "off") {
      if (rim === n("fillIndex")) throw new Error("Escolha índices distintos para preenchimento e borda.");
      requireEdgeSlot(originals, rim, String(params.rimDir));
    }
    add(base.map((color, i) => i === 0 || (i === rim && params.rimDir !== "off") ? color : base[n("fillIndex")]), n("stepMs"));
  }
  return stages.map((stage, phase) => ({ ...stage, phase }));
}

function stretchCel(cel: Uint8Array, box: PixelRect, width: number, height: number, base: boolean): Uint8Array {
  const out = new Uint8Array(AREA);
  const startX = box.x + Math.floor((box.w - width) / 2);
  const startY = box.y + (base ? box.h - height : Math.floor((box.h - height) / 2));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sx = box.x + sampleAxis(x, box.w, width, false);
    const sy = box.y + sampleAxis(y, box.h, height, base);
    put(out, startX + x, startY + y, read(cel, sx, sy));
  }
  return out;
}

function sampleAxis(position: number, input: number, output: number, end: boolean): number {
  if (output === 1) return end ? input - 1 : Math.floor((input - 1) / 2);
  return Math.round(position * (input - 1) / (output - 1));
}

function displaced(cel: Uint8Array, offset: (x: number, y: number) => [number, number]): Uint8Array {
  const out = new Uint8Array(AREA);
  for (const [i, value] of cel.entries()) if (value) {
    const x = i % SIZE, y = Math.floor(i / SIZE), [dx, dy] = offset(x, y);
    put(out, x + dx, y + dy, value);
  }
  return out;
}

function hash(seed: number, phase: number, n: number): number {
  let result = Math.imul(seed + 1, 0x45d9f3b) ^ Math.imul(phase + 1, 0x9e3779b1) ^ Math.imul(n + 1, 0x119de1f3);
  result = Math.imul(result ^ result >>> 16, 0x45d9f3b);
  return ((result ^ result >>> 16) >>> 0) / 2 ** 32;
}

function freeze(cel: Uint8Array, box: PixelRect, palette: MdColor[], ramp: number[], crust: number, direction: string, progress: number, crack: boolean) {
  if (!progress) return cel;
  const out = cel.slice();
  const reached = (x: number, y: number) => {
    const h = (x - box.x) / Math.max(1, box.w - 1), v = (y - box.y) / Math.max(1, box.h - 1);
    const distance = direction === "up" ? 1 - v : direction === "down" ? v : direction === "left" ? 1 - h : h;
    return distance <= progress;
  };
  for (const [i, value] of cel.entries()) {
    if (!value) continue;
    const x = i % SIZE, y = Math.floor(i / SIZE);
    if (!reached(x, y)) continue;
    out[i] = ramp[Math.round(mdLuminance(palette[value]) * (ramp.length - 1) / 7)];
    if (crack && Math.abs(x - (box.x + Math.floor(box.w / 2) + (y % 5) - 2)) === 0) out[i] = 0;
    if (!read(cel, x, y - 1) && hash(17, 0, i) < .23) put(out, x, y - 1, crust);
  }
  return out;
}

function cutSprite(cel: Uint8Array, box: PixelRect, angle: number, slide: number, gap: number, accent: number) {
  const radians = angle * Math.PI / 180, dx = Math.cos(radians), dy = Math.sin(radians);
  const cx = box.x + (box.w - 1) / 2, cy = box.y + (box.h - 1) / 2;
  const signed = (x: number, y: number) => (y - cy) * dx - (x - cx) * dy;
  const out = displaced(cel, (x, y) => {
    const sign = signed(x, y) < 0 ? -1 : 1;
    return [Math.round(sign * (slide * dx - gap / 2 * dy)), Math.round(sign * (slide * dy + gap / 2 * dx))];
  });
  for (let step = -SIZE; step <= SIZE; step++) {
    const x = Math.round(cx + step * dx), y = Math.round(cy + step * dy);
    if (read(cel, x, y)) put(out, x, y, accent);
  }
  return out;
}

function idle(cel: Uint8Array, waist: number, lift: number, sway: number): Uint8Array {
  const out = cel.slice();
  out.fill(0, 0, waist * SIZE);
  for (let y = 0; y < waist; y++) for (let x = 0; x < SIZE; x++) {
    put(out, x + sway, y - lift, read(cel, x, y));
    if (lift && y === waist - 1) for (let gap = 0; gap < lift; gap++) put(out, x + sway, y - gap, read(cel, x, y));
  }
  return out;
}

function interference(cel: Uint8Array, params: ClassicParameters, phase: number): Uint8Array {
  const height = Number(params.bandHeightPx), seed = Number(params.seed), max = Number(params.maxShiftPx), rate = Number(params.tearRate) / 100;
  const out = new Uint8Array(AREA);
  for (let y = 0; y < SIZE; y++) {
    const band = Math.floor(y / height), active = hash(seed, phase, band) < rate;
    const dx = active ? Math.floor(hash(seed + 1, phase, band) * (2 * max + 1)) - max : 0;
    const tear = active && y % height === 0 && hash(seed + 2, phase, band) < .55;
    for (let x = 0; x < SIZE; x++) {
      const pixel = read(cel, x, y);
      if (pixel) put(out, x + dx, y, tear ? Number(params.tearIndex) : pixel);
    }
  }
  return out;
}

function bakedGenerator(doc: PixelDoc, effect: ClassicEffect, params: ClassicParameters, cels: Uint8Array[]) {
  const n = (name: string) => Number(params[name]), count = n("frames");
  const beamOptions = { ...DEFAULT_PIXEL_ZOOM, axes: "x" as const, divisions: 6 as const };
  const cuts = effect === "beam" ? planPixelZoom(doc, cels.map((pixels, i) => ({ id: String(i), pixels, level: 0 })), beamOptions) : [];
  const ramp = effect === "freeze" ? String(params.rampIndices).trim().split(/[,\s]+/).map(Number) : [];
  if (effect === "freeze" && (ramp.length < 2 || ramp.length > 15 || new Set(ramp).size !== ramp.length
    || ramp.some(index => !Number.isInteger(index) || index < 1 || index > 15))) throw new Error("Informe de 2 a 15 índices distintos e opacos para a rampa.");
  const shineTargets = effect === "shine" ? parseFinishIndices(String(params.targetIndices)) : [];
  const shineMap = effect === "shine" ? parseFinishMap(String(params.brightenMap)) : new Map<number, number>();
  return (cel: Uint8Array, box: PixelRect, phase: number): Uint8Array => {
    const progress = phase / (count - 1), periodic = phase / count, wave = (1 - Math.cos(TAU * periodic)) / 2;
    switch (effect) {
      case "wave": return displaced(cel, (x, y) => {
        const horizontal = params.axis === "x";
        const delta = Math.round(n("amplitudePx") * Math.sin(TAU * ((horizontal ? y : x) / n("wavelengthPx") + periodic)));
        return horizontal ? [delta, 0] : [0, delta];
      });
      case "beam": {
        const amount = params.mode === "in" ? 1 - progress : progress;
        if (!amount) return cel;
        if (amount >= .75) {
          const out = new Uint8Array(AREA), width = n("beamWidthPx");
          const expansion = (amount - .75) * 4, top = Math.round(box.y * (1 - expansion));
          const bottom = Math.round(box.y + box.h + (SIZE - box.y - box.h) * expansion);
          for (let y = top; y < bottom; y++) out.fill(n("beamIndex"), y * SIZE + Math.floor((SIZE - width) / 2), y * SIZE + Math.floor((SIZE - width) / 2) + width);
          return out;
        }
        const stage = cuts[Math.min(cuts.length - 1, Math.floor(amount / .75 * cuts.length))];
        const narrowed = renderPixelZoom(doc, cel, stage, "base");
        const bounds = pixelMaskBounds(narrowed, SIZE);
        if (!bounds) return narrowed;
        const width = Math.max(n("beamWidthPx"), Math.round(box.w * (1 - amount / .75)));
        return stretchCel(narrowed, bounds, Math.min(bounds.w, width), bounds.h, true);
      }
      case "squash": {
        const signed = Math.sin(Math.PI * progress) * n("strength") / 100 * (params.mode === "stretch" ? -1 : 1);
        if (Math.abs(signed) < .0001) return cel;
        return stretchCel(cel, box, Math.max(1, Math.round(box.w * (1 + signed))), Math.max(1, Math.round(box.h * (1 - signed))), params.anchor === "base");
      }
      case "freeze": return freeze(cel, box, doc.palettes[0], ramp, n("crustIndex"), String(params.direction), progress, phase === count - 1 && params.crack === "yes");
      case "slash": return phase ? cutSprite(cel, box, n("angle"), Math.round(progress * n("offsetPx")), Math.round(progress * n("gapPx")), n("slashIndex")) : cel;
      case "breathe": return idle(cel, n("waistY"), Math.round(wave * n("liftPx")), Math.round(Math.sin(TAU * periodic) * n("swayPx")));
      case "shine": {
        const angle = n("angle") * Math.PI / 180, a = -Math.sin(angle), b = Math.cos(angle), band = n("bandWidth");
        const project = (x: number, y: number) => a * x + b * y;
        const corners = [project(box.x, box.y), project(box.x + box.w - 1, box.y),
          project(box.x, box.y + box.h - 1), project(box.x + box.w - 1, box.y + box.h - 1)];
        const min = Math.min(...corners) - band, max = Math.max(...corners) + band;
        const center = min + (max - min) * progress;
        return cel.map((value, i) => value && (!shineTargets.length || shineTargets.includes(value))
          && Math.abs(project(i % SIZE, Math.floor(i / SIZE)) - center) <= band / 2
          ? finishShade(doc, value, shineMap, true) : value);
      }
      case "glitch": return interference(cel, params, phase);
      default: return cel;
    }
  };
}

export function generateClassicSequence(doc: PixelDoc, scope: PixelEditScope, effect: ClassicEffect, values: ClassicParameters = {}): ClassicSequence {
  const blocked = classicSequenceBlocked(doc, scope);
  if (blocked) throw new Error(blocked);
  const source = scope.allFrames ? doc.frames.map((_, i) => i) : [scope.frame];
  if (!source.length || source.some(index => !doc.frames[index])) throw new Error("Selecione um quadro de origem válido.");
  const params = validatedParameters(effect, values), definition = CLASSIC_SEQUENCES[effect];
  const count = definition.output === "baked-frames" ? Number(params.frames) : 1;
  if (count * source.length > 255) throw new Error("A sequência passa de 255 quadros. Reduza os quadros por pose ou aplique a uma única pose.");
  const cels = source.map(index => doc.frames[index].cels[scope.layer].map(pixel => pixelIndex(pixel) ? pixel : 0));
  const originals = source.map(index => compositeFrame(doc, index));
  if ([...cels, ...originals].some(cel => cel.some(value => value > 15))) throw new Error("As poses e camadas visíveis precisam usar apenas PAL0. Unifique as paletas antes de gerar.");
  if (!cels.some(cel => cel.some(Boolean))) throw new Error("A camada selecionada está vazia nas poses de origem.");
  const table = createIndexedTileTable(doc);
  originals.forEach(table.index);
  const originalTiles = table.patterns.length;
  if (definition.output === "palette-ramp") {
    return { effect, loop: definition.loop || params.mode === "charge", params, source, output: "palette-ramp", extraTiles: 0, originalTiles,
      start: effect === "cycle" ? Number(params.start) : 1, end: effect === "cycle" ? Number(params.end) : 15,
      steps: paletteSteps(effect, params, doc.palettes[0], originals),
    };
  }
  const render = bakedGenerator(doc, effect, params, cels);
  const frames = source.flatMap((sourceIndex, index): BakedFrame[] => {
    const original = doc.frames[sourceIndex], cel = cels[index], bounds = pixelMaskBounds(cel, SIZE);
    return Array.from({ length: count }, (_, phase) => {
      const pixels = bounds ? render(cel, bounds, phase) : cel;
      const updated = { ...original, cels: original.cels.map((layer, i) => i === scope.layer ? pixels : layer) };
      const composite = compositeFrame({ ...doc, frames: [updated] }, 0);
      return { sourceId: original.id, sourceIndex, phase, durationMs: Number(params.stepMs), cel: pixels, composite };
    });
  });
  const layouts = frames.map(frame => table.index(frame.composite));
  return { effect, loop: definition.loop, params, source, output: "baked-frames", frames, layouts,
    originalTiles, extraTiles: table.patterns.length - originalTiles, patterns: table.patterns,
  };
}

export function previewClassicStep(doc: PixelDoc, layer: number, sequence: ClassicSequence, pose: number, step: number) {
  if (sequence.output === "palette-ramp") {
    return { ...doc, palettes: doc.palettes.map((bank, i) => i === 0 ? sequence.steps[step].palette : bank) };
  }
  const selected = sequence.frames.find(frame => frame.sourceIndex === pose && frame.phase === step);
  if (!selected) return doc;
  return { ...doc, frames: doc.frames.map((frame, index) => index === pose
    ? { ...frame, cels: frame.cels.map((cel, li) => li === layer ? selected.cel : cel) }
    : frame) };
}

export function appendClassicClip(doc: PixelDoc, layer: number, sequence: Extract<ClassicSequence, { output: "baked-frames" }>, usedNames: string[]): PixelDoc {
  if (doc.frames.length + sequence.frames.length > 255) throw new Error("O atlas ultrapassaria 255 quadros. Exporte uma folha separada ou reduza a sequência.");
  const names = new Set([...usedNames, ...doc.frames.flatMap(frame => frame.generatedClip ? [frame.generatedClip.name] : [])]);
  let name = "fx_" + sequence.effect, suffix = 1;
  while (names.has(name)) name = "fx_" + sequence.effect + "_" + ++suffix;
  const generatedClip = { name, loop: sequence.loop };
  const appended: PixelFrame[] = sequence.frames.map(frame => ({
    id: newPixelId("frame"), durationMs: frame.durationMs, generatedClip,
    cels: doc.frames[frame.sourceIndex].cels.map((cel, index) => index === layer ? frame.cel : cel),
  }));
  const depthSources = Object.keys(doc.depthZoom ?? {}).length;
  if (doc.width * doc.height * (doc.frames.length + appended.length) * (doc.layers.length + depthSources) > 14 * 1024 * 1024) {
    throw new Error("O atlas com a nova sequência ultrapassaria o limite de reabertura.");
  }
  return { ...doc, frames: [...doc.frames, ...appended] };
}

export function classicSequenceSheet(doc: PixelDoc, sequence: Extract<ClassicSequence, { output: "baked-frames" }>): PixelDoc {
  return { ...doc, depthZoom: undefined, layerGroups: undefined,
    layers: [{ id: "sequence", name: "Sequência", visible: true }],
    frames: sequence.frames.map((frame, i) => ({ id: "sequence_" + i, durationMs: frame.durationMs, cels: [frame.composite] })),
  };
}

export function classicSequenceManifest(sequence: ClassicSequence) {
  const base = { schema: "retrodev.classic-sequence/v1", bank: 0, transparentIndex: 0, width: SIZE, height: SIZE, tileSize: 8,
    effect: sequence.effect, loop: sequence.loop, params: sequence.params, originalTiles: sequence.originalTiles, extraTiles: sequence.extraTiles,
  };
  if (sequence.output === "palette-ramp") return {
    ...base, output: sequence.output, firstWritableIndex: sequence.start, lastWritableIndex: sequence.end,
    steps: sequence.steps.map(({ palette, ...step }) => ({ ...step, colors: palette.slice(sequence.start, sequence.end + 1) })),
  };
  return { ...base, output: sequence.output, patterns: sequence.patterns,
    frames: sequence.frames.map(({ sourceId, sourceIndex, phase, durationMs }, sheetIndex) => ({
      sourceId, sourceIndex, phase, durationMs, sheetIndex, ...sequence.layouts[sheetIndex],
    })),
  };
}

export function classicSequenceHeader(name: string, sequence: ClassicSequence): string {
  const symbol = sanitizeSymbol(name) + "_fx_" + sequence.effect;
  const guard = symbol.toUpperCase() + "_H";
  const header = ["#ifndef " + guard, "#define " + guard, "#include <stdint.h>", ""];
  const matrix = (type: string, key: string, width: number, rows: number[][]) =>
    "static const " + type + " " + symbol + "_" + key + "[][" + width + "] = {\n"
    + (rows.map(row => "    {" + row.join(", ") + "}").join(",\n") || "    {0}") + "\n};";
  const constant = (key: string, value: number) => "enum { " + symbol + "_" + key + " = " + value + " };";
  if (sequence.output === "palette-ramp") {
    const count = sequence.end - sequence.start + 1;
    header.push("/* Cada passo contém a duração em ms e somente as cores CRAM da faixa escrita em PAL0. */",
      constant("step_count", sequence.steps.length), constant("palette_start", sequence.start), constant("palette_count", count),
      matrix("uint16_t", "steps", 1 + count, sequence.steps.map(step =>
        [step.durationMs, ...step.palette.slice(sequence.start, sequence.end + 1).map(mdColorToCram)])));
  } else {
    const patterns = sequence.patterns.map(tile => Array.from({ length: 32 }, (_, i) => tile[2 * i] * 16 + tile[2 * i + 1]));
    let offset = 0;
    const index = sequence.frames.map((frame, i) => {
      const count = sequence.layouts[i].tiles.length;
      const row = [frame.sourceIndex, frame.phase, frame.durationMs, offset, count];
      offset += count;
      return row;
    });
    header.push(constant("frame_count", sequence.frames.length), constant("tile_count", offset),
      constant("pattern_count", patterns.length), constant("tile_columns", SIZE / 8),
      "/* Quadros: pose de origem (base 0), fase, duração em ms, início no mapa, tiles ocupados. */",
      matrix("uint16_t", "frames", 5, index),
      "/* Tiles: posição linear no sprite 4x4, padrão, espelho (1=H, 2=V), PAL0 implícita. */",
      matrix("uint16_t", "tiles", 3, sequence.layouts.flatMap(layout => layout.tiles.map(tile => [tile.id, tile.pattern, tile.flip]))),
      matrix("uint8_t", "patterns", 32, patterns));
  }
  return [...header, constant("loop", Number(sequence.loop)), "", "#endif", ""].join("\n");
}
