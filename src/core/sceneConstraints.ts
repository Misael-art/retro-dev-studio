import type { StudioVideoTarget } from "./studioVideoMode";

/** Alvo do editor. O Master System monta o quadro com células de 8×8 ou 8×16. */
export type EditorTarget = StudioVideoTarget;

export const ONBOARDING_SPRITE_ASSET = "assets/sprites/onboarding_player.ppm";
export const ONBOARDING_SPRITE_SIZE = 16;
export const TILE_SIZE = 8;

const MD_SIMPLE_SPRITE_MAX = 32;
const MD_PALETTE_SLOT_MAX = 3;
const SNES_PALETTE_SLOT_MAX = 7;
const SNES_SIMPLE_SPRITE_SIZES = [8, 16, 32, 64] as const;

function normalizeAssetPath(asset?: string): string {
  return (asset ?? "").replace(/\\/g, "/").toLowerCase();
}

function snapUpToTile(value: number): number {
  if (!Number.isFinite(value)) {
    return TILE_SIZE;
  }

  return Math.max(TILE_SIZE, Math.ceil(value / TILE_SIZE) * TILE_SIZE);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function nextSnesSimpleSpriteSize(value: number): number {
  return SNES_SIMPLE_SPRITE_SIZES.find((size) => value <= size) ?? SNES_SIMPLE_SPRITE_SIZES[SNES_SIMPLE_SPRITE_SIZES.length - 1];
}

export function isOnboardingSpriteAsset(asset?: string): boolean {
  return normalizeAssetPath(asset) === ONBOARDING_SPRITE_ASSET;
}

export function constrainSpriteFrameSize(
  target: EditorTarget,
  asset: string | undefined,
  frameWidth: number,
  frameHeight: number
): { frameWidth: number; frameHeight: number } {
  if (isOnboardingSpriteAsset(asset)) {
    return {
      frameWidth: ONBOARDING_SPRITE_SIZE,
      frameHeight: ONBOARDING_SPRITE_SIZE,
    };
  }

  const snappedWidth = snapUpToTile(frameWidth);
  const snappedHeight = snapUpToTile(frameHeight);

  if (target === "megadrive") {
    return {
      frameWidth: clamp(snappedWidth, TILE_SIZE, MD_SIMPLE_SPRITE_MAX),
      frameHeight: clamp(snappedHeight, TILE_SIZE, MD_SIMPLE_SPRITE_MAX),
    };
  }

  // Modo 4: colunas de 8 px, altura 8 ou múltiplo de 16. Oito colunas esgotam a linha.
  if (target === "sms") {
    const height = snappedHeight <= TILE_SIZE ? TILE_SIZE : Math.ceil(snappedHeight / (TILE_SIZE * 2)) * TILE_SIZE * 2;
    return {
      frameWidth: clamp(snappedWidth, TILE_SIZE, TILE_SIZE * 8),
      frameHeight: clamp(height, TILE_SIZE, TILE_SIZE * 8),
    };
  }

  const squareSize = nextSnesSimpleSpriteSize(Math.max(snappedWidth, snappedHeight));
  return {
    frameWidth: squareSize,
    frameHeight: squareSize,
  };
}

export function constrainSpritePaletteSlot(
  target: EditorTarget,
  paletteSlot: number | undefined
): number {
  const normalized = Number.isFinite(paletteSlot) ? Math.trunc(paletteSlot ?? 0) : 0;
  const maxSlot = target === "sms" ? 1 : target === "megadrive" ? MD_PALETTE_SLOT_MAX : SNES_PALETTE_SLOT_MAX;
  return clamp(normalized, 0, maxSlot);
}
