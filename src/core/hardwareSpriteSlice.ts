import type { StudioVideoTarget } from "./studioVideoMode";

/** Célula de sprite de hardware, em pixels, relativa à origem do quadro. */
export interface HardwareSpriteCell {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MD_STEPS = [32, 24, 16, 8] as const;
const SNES_SQUARES = [64, 32, 16, 8] as const;

function pad8(value: number): number {
  if (!(value > 0)) return 0;
  return Math.ceil(value / 8) * 8;
}

function largestMd(remain: number): number {
  return MD_STEPS.find((step) => step <= remain) ?? 8;
}

/**
 * Mega Drive: qualquer retângulo de 8 a 32. A faixa usa a maior altura legal
 * e, dentro dela, a maior largura. Cobre o quadro alinhado em 8 px sem buraco.
 * SNES: um quadrado 8, 16, 32 ou 64 cabe num sprite. Este corte mostra o par
 * de tamanhos do quadro; a ROM usa células de 8 quando a cena não é um só quadrado.
 * Master System, modo 4: colunas de 8 px, com 8 ou 16 de altura. O corte de 8
 * sprites por linha está em vdp_snapshot.rs; este fatiador não soma pixels.
 */
export function sliceHardwareSprite(width: number, height: number, target: StudioVideoTarget): HardwareSpriteCell[] {
  const frameWidth = pad8(width);
  const frameHeight = pad8(height);
  if (frameWidth === 0 || frameHeight === 0) return [];
  if (target === "sms") return sliceSms(frameWidth, frameHeight);
  return target === "snes" ? sliceSnes(frameWidth, frameHeight) : sliceMegaDrive(frameWidth, frameHeight);
}

function sliceSms(frameWidth: number, frameHeight: number): HardwareSpriteCell[] {
  const cells: HardwareSpriteCell[] = [];
  for (let y = 0; y < frameHeight; ) {
    const height = frameHeight - y > 8 ? 16 : 8;
    for (let x = 0; x < frameWidth; x += 8) {
      cells.push({ x, y, width: 8, height });
    }
    y += height;
  }
  return cells;
}

function sliceMegaDrive(frameWidth: number, frameHeight: number): HardwareSpriteCell[] {
  const cells: HardwareSpriteCell[] = [];
  for (let y = 0; y < frameHeight; ) {
    const cellHeight = largestMd(frameHeight - y);
    for (let x = 0; x < frameWidth; ) {
      const cellWidth = largestMd(frameWidth - x);
      cells.push({ x, y, width: cellWidth, height: cellHeight });
      x += cellWidth;
    }
    y += cellHeight;
  }
  return cells;
}

function sliceSnes(frameWidth: number, frameHeight: number): HardwareSpriteCell[] {
  const large = SNES_SQUARES.find((size) => size > 8 && size <= frameWidth && size <= frameHeight) ?? 8;
  const cells: HardwareSpriteCell[] = [];
  const free: HardwareSpriteCell[] = [{ x: 0, y: 0, width: frameWidth, height: frameHeight }];
  while (free.length > 0) {
    const rect = free.pop()!;
    if (rect.width < 8 || rect.height < 8) continue;
    const size = rect.width >= large && rect.height >= large ? large : 8;
    cells.push({ x: rect.x, y: rect.y, width: size, height: size });
    if (rect.width > size) free.push({ x: rect.x + size, y: rect.y, width: rect.width - size, height: size });
    if (rect.height > size) free.push({ x: rect.x, y: rect.y + size, width: rect.width, height: rect.height - size });
  }
  return cells;
}

/** Corte de 8×8, um sprite de hardware por tile. É a base que o fatiador tem de bater. */
export function naiveHardwareSpriteCount(width: number, height: number): number {
  const frameWidth = pad8(width);
  const frameHeight = pad8(height);
  if (frameWidth === 0 || frameHeight === 0) return 0;
  return (frameWidth / 8) * (frameHeight / 8);
}
