import type { TileStampPattern } from "./store/editorStore";
import type { TilemapComponent } from "./ipc/sceneService";

/**
 * Tilemap cell values (shared editor/compiler contract):
 * - 0: no change over the base map (the tileset image drawn as the stage picture);
 * - TILEMAP_CELL_EMPTY: the cell is explicitly empty (blank tile in the ROM);
 * - N > 0: pattern N-1 of the tileset image in row-major order.
 * Projects saved before the empty value existed only use 0 and N, so they are unchanged.
 */
export const TILEMAP_CELL_BASE = 0;
export const TILEMAP_CELL_EMPTY = 0xffffffff;
export const TILEMAP_HISTORY_EVENT = "rds:tilemap-history";

/** An open pixel draft owns history even when its local stack is empty. */
export function dispatchTilemapHistory(action: "undo" | "redo"): boolean {
  return !window.dispatchEvent(new CustomEvent(TILEMAP_HISTORY_EVENT, { cancelable: true, detail: action }));
}

export const TILESET_UPDATED_EVENT = "rds:tileset-updated";

export function tilemapPatternHeight(map?: Pick<TilemapComponent, "pattern_height"> | null): 8 | 16 {
  return map?.pattern_height === 16 ? 16 : 8;
}

export interface TilesetUpdate {
  project: string;
  tileset: string;
}

export function isAuthoredTilemapAtlas(tileset: string): boolean {
  return /^assets\/tilesets\/pixel\/[a-z0-9_]+_maptile_[a-f0-9]{32}\.png$/.test(tileset);
}

/** A packed map's PNG stores patterns, so its image coordinates aren't a background to restore. */
export function tilemapEraseCell(tileset: string): number {
  return isAuthoredTilemapAtlas(tileset) ? TILEMAP_CELL_EMPTY : TILEMAP_CELL_BASE;
}

export function isExplicitEmptyCell(value: number): boolean {
  return value === TILEMAP_CELL_EMPTY;
}

export function tilesetAtlasIndex(value: number): number | null {
  return value > 0 && value !== TILEMAP_CELL_EMPTY ? value - 1 : null;
}

export interface TerrainBrush {
  firstTile: number;
  tileset: string;
  remove: boolean;
}

export function tileStampFromAtlas(first: number, last: number, columns: number): TileStampPattern | null {
  const a = tilesetAtlasIndex(first);
  const b = tilesetAtlasIndex(last);
  if (a === null || b === null || columns < 1) return null;
  const left = Math.min(a % columns, b % columns);
  const top = Math.min(Math.floor(a / columns), Math.floor(b / columns));
  const width = Math.abs(a % columns - b % columns) + 1;
  const height = Math.abs(Math.floor(a / columns) - Math.floor(b / columns)) + 1;
  if (width * height > 256) return null;
  return { width, height, cells: Array.from({ length: width * height }, (_, offset) =>
    (top + Math.floor(offset / width)) * columns + left + offset % width + 1) };
}

export function stampTilemapCells(cells: number[] | undefined, width: number, height: number, col: number, row: number, stamp: TileStampPattern): number[] | undefined {
  const input = cells?.length === width * height ? cells : undefined;
  const output = input?.slice() ?? new Array<number>(width * height).fill(0);
  let changed = false;
  stamp.cells.forEach((value, index) => {
    const x = col + index % stamp.width;
    const y = row + Math.floor(index / stamp.width);
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const offset = y * width + x;
    if (output[offset] === value) return;
    output[offset] = value;
    changed = true;
  });
  return changed ? output : undefined;
}

export function terrainFromBrush(brush: { kind: string; tileIndex?: number; assetPath?: string; tilesetTileCount?: number } | null,
    remove: boolean): TerrainBrush | null {
  const firstTile = brush?.tileIndex;
  if (brush?.kind !== "tile" || !firstTile || !brush.assetPath || firstTile < 1 || firstTile + 15 > (brush.tilesetTileCount ?? 0)) return null;
  return { firstTile, tileset: brush.assetPath, remove };
}

const terrainNeighbours = [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]] as const;

/** A terrain family is sixteen authored tiles ordered by its N/E/S/W adjacency mask. */
export function retileTerrain(base: number[], width: number, height: number, col: number, row: number,
    firstTile: number, remove: boolean, cleared = TILEMAP_CELL_BASE): number[] {
  const index = (x: number, y: number) => y * width + x;
  const inside = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height;
  const inFamily = (value: number) => value >= firstTile && value < firstTile + 16;
  if (![firstTile, col, row].every(Number.isSafeInteger) || firstTile <= 0 || firstTile + 15 >= TILEMAP_CELL_EMPTY
      || !inside(col, row) || (remove && !inFamily(base[index(col, row)]))) return base;
  const result = base.slice();
  result[index(col, row)] = remove ? cleared : firstTile;
  const affected = [[col, row], ...terrainNeighbours.map(([dx, dy]) => [col + dx, row + dy])];
  for (const [x, y] of affected) {
    if (!inside(x, y) || !inFamily(result[index(x, y)])) continue;
    let mask = 0;
    for (const [dx, dy, bit] of terrainNeighbours) {
      if (inside(x + dx, y + dy) && inFamily(result[index(x + dx, y + dy)])) mask |= bit;
    }
    result[index(x, y)] = firstTile + mask;
  }
  return affected.some(([x, y]) => inside(x, y) && base[index(x, y)] !== result[index(x, y)]) ? result : base;
}

/**
 * Células cruzadas por um traço entre duas amostras do ponteiro (Bresenham, inclui as pontas).
 * Um arrasto rápido não pode pular células entre dois eventos de movimento.
 */
export function cellsOnLine(c0: number, r0: number, c1: number, r1: number): Array<{ col: number; row: number }> {
  const out: Array<{ col: number; row: number }> = [];
  let x = c0;
  let y = r0;
  const dx = Math.abs(c1 - c0);
  const dy = -Math.abs(r1 - r0);
  const sx = c0 < c1 ? 1 : -1;
  const sy = r0 < r1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push({ col: x, row: y });
    if (x === c1 && y === r1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
  return out;
}
