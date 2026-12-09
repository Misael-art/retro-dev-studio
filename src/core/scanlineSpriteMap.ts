import { naiveHardwareSpriteCount, sliceHardwareSprite } from "./hardwareSpriteSlice";
import type { Scene } from "./ipc/sceneService";
import type { StudioVideoTarget } from "./studioVideoMode";

/** NTSC visível nos modos padrão do Mega Drive (H40) e do SNES. */
export const VISIBLE_NTSC_LINES = 224;

/**
 * O hardware deixa de desenhar a linha quando passa de um dos dois tetos
 * (docs/04_HARDWARE_SPECS.md): contagem de sprites ou soma das larguras.
 * Mega Drive: 20 sprites ou 320 px. SNES: 32 sprites ou 272 px.
 * Master System: o corte modelado em vdp_snapshot.rs é a contagem de 8 sprites,
 * não uma soma de pixels. O teto de pixels fica aberto de propósito.
 */
export function scanlinePixelLimit(target: StudioVideoTarget, megadriveWidth = 320): number {
  if (target === "sms") return Number.MAX_SAFE_INTEGER;
  return target === "snes" ? 272 : megadriveWidth;
}

export interface ScanlineSpriteSpan {
  id: string;
  x: number;
  y: number;
  height: number;
  width: number;
  meta?: boolean;
}

/** Uma célula máxima do Mega Drive (32×32) além da moldura visível. */
export const CAMERA_CULL_MARGIN = 32;

export interface CameraView {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Quem não cruza a janela da câmera, mais a margem, fica de fora da previsão.
 * A cena não é alterada: isto não emite despawn e o core não foi medido.
 */
export function partitionSpritesByView(
  spans: ScanlineSpriteSpan[],
  view: CameraView | null,
  margin = CAMERA_CULL_MARGIN,
): { active: ScanlineSpriteSpan[]; outside: ScanlineSpriteSpan[] } {
  if (!view) return { active: spans, outside: [] };
  const left = view.x - margin;
  const top = view.y - margin;
  const right = view.x + view.width + margin;
  const bottom = view.y + view.height + margin;
  const active: ScanlineSpriteSpan[] = [];
  const outside: ScanlineSpriteSpan[] = [];
  for (const span of spans) {
    const hits = span.x < right && span.x + span.width > left && span.y < bottom && span.y + span.height > top;
    (hits ? active : outside).push(span);
  }
  return { active, outside };
}

export interface ScanlineBudget {
  spriteLimit: number;
  pixelLimit: number;
  visibleLines: number;
}

export interface ScanlineOverflow {
  line: number;
  sprites: number;
  pixels: number;
  reason: "sprites" | "pixels" | "both";
}

export interface ScanlineFlickerPrediction {
  peakSprites: number;
  peakLine: number | null;
  overflows: ScanlineOverflow[];
  /** Entidades com meta_sprite: o mapa conta um sprite, não as células de hardware. */
  metaSpriteCount: number;
}

function hiddenEntityIds(scene: Scene): Set<string> {
  const hidden = new Set<string>();
  const shown = new Set<string>();
  for (const layer of scene.layers ?? []) {
    for (const id of layer.entity_ids) {
      if (layer.visible) shown.add(id);
      else hidden.add(id);
    }
  }
  for (const id of shown) hidden.delete(id);
  return hidden;
}

export function spriteSpansFromScene(scene: Scene | null | undefined): { spans: ScanlineSpriteSpan[]; metaSpriteCount: number } {
  if (!scene) return { spans: [], metaSpriteCount: 0 };
  const hidden = hiddenEntityIds(scene);
  const spans: ScanlineSpriteSpan[] = [];
  let metaSpriteCount = 0;
  for (const entity of scene.entities) {
    const sprite = entity.components.sprite;
    if (!sprite || hidden.has(entity.entity_id)) continue;
    if (sprite.meta_sprite) metaSpriteCount += 1;
    const height = sprite.frame_height;
    const width = sprite.frame_width;
    if (!(height > 0) || !(width > 0)) continue;
    spans.push({
      id: entity.entity_id,
      x: entity.transform.x,
      y: entity.transform.y,
      height,
      width,
      meta: Boolean(sprite.meta_sprite),
    });
  }
  return { spans, metaSpriteCount };
}

function lineRange(span: ScanlineSpriteSpan, visibleLines: number): [number, number] | null {
  const start = Math.max(0, Math.floor(span.y));
  const end = Math.min(visibleLines, Math.ceil(span.y + span.height));
  if (end <= start) return null;
  return [start, end];
}

export interface HardwareSliceSaving {
  id: string;
  hardware: number;
  naive: number;
}

/** Troca o quadro pelo conjunto de células de hardware. O corte de 8×8 fica só na comparação. */
export function expandHardwareSpans(
  spans: ScanlineSpriteSpan[],
  target: StudioVideoTarget,
): { spans: ScanlineSpriteSpan[]; slices: HardwareSliceSaving[] } {
  const expanded: ScanlineSpriteSpan[] = [];
  const slices: HardwareSliceSaving[] = [];
  for (const span of spans) {
    const cells = sliceHardwareSprite(span.width, span.height, target);
    const naive = naiveHardwareSpriteCount(span.width, span.height);
    if (naive > cells.length) slices.push({ id: span.id, hardware: cells.length, naive });
    cells.forEach((cell, index) => {
      expanded.push({
        id: cells.length === 1 ? span.id : `${span.id}#${index}`,
        x: span.x + cell.x,
        y: span.y + cell.y,
        width: cell.width,
        height: cell.height,
        meta: span.meta,
      });
    });
  }
  return { spans: expanded, slices };
}

/** Previsão de autoria. Não lê o framebuffer nem a SAT do core. */
export function predictScanlineFlicker(spans: ScanlineSpriteSpan[], budget: ScanlineBudget, metaSpriteCount = 0): ScanlineFlickerPrediction {
  const lines = Math.max(0, budget.visibleLines);
  const sprites = new Array<number>(lines).fill(0);
  const pixels = new Array<number>(lines).fill(0);
  for (const span of spans) {
    const range = lineRange(span, lines);
    if (!range) continue;
    for (let line = range[0]; line < range[1]; line += 1) {
      sprites[line] += 1;
      pixels[line] += span.width;
    }
  }
  let peakSprites = 0;
  let peakLine: number | null = null;
  const overflows: ScanlineOverflow[] = [];
  for (let line = 0; line < lines; line += 1) {
    if (sprites[line] > peakSprites) {
      peakSprites = sprites[line];
      peakLine = line;
    }
    const overSprites = sprites[line] > budget.spriteLimit;
    const overPixels = pixels[line] > budget.pixelLimit;
    if (!overSprites && !overPixels) continue;
    overflows.push({
      line,
      sprites: sprites[line],
      pixels: pixels[line],
      reason: overSprites && overPixels ? "both" : overSprites ? "sprites" : "pixels",
    });
  }
  return { peakSprites, peakLine, overflows, metaSpriteCount };
}
