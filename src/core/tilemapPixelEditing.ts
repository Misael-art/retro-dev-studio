import { fitsResidentPlane } from "./levelExpansion";
import type { TilemapComponent } from "./ipc/sceneService";
import {
  buildSheetIndices, compositeFrame, createPixelDoc, enabledPixelPalettes, isPixelLayerLocked, isPixelLayerVisible, mdLevelTo8,
  packPixel, pixelIndex, pixelLine, replaceCel, sameMdColor, sanitizeSymbol,
  type PixelDoc,
} from "./pixelEditor";
import { cellsOnLine, tilemapPatternHeight, TILEMAP_CELL_EMPTY } from "./tilemapCells";

const tileSize = 8;

/** Scene coordinates use 8 logical pixels per cell, including double-density fields. */
export function cameraTileGrid(frame: { width: number; height: number }) {
  return { columns: Math.ceil(frame.width / tileSize), rows: Math.ceil(frame.height / tileSize) };
}
export const tilemapPixelAssetPath = /^assets\/tilesets\/pixel\/[^/]+\.png$/;

export const TILEMAP_AUTHORING_LIMIT = 64;

function validMapSize(size: number): boolean {
  return Number.isInteger(size) && size >= 1 && size <= TILEMAP_AUTHORING_LIMIT;
}

export function newTilemapAtlasName(name: string): string {
  const stem = sanitizeSymbol(name.split("_maptile_")[0]).slice(0, 38);
  return `${stem}_maptile_${crypto.randomUUID().replace(/-/g, "")}`;
}

export function createEmptyTilemap(name: string, columns: number, rows: number, patternHeight: 8 | 16 = 8): { document: PixelDoc; cells: number[] } {
  const cells = emptyTilemapCells(columns, rows);
  const document = createPixelDoc(columns * tileSize, rows * patternHeight, { name, target: "plane" });
  if (patternHeight === 16) document.tilePatternHeight = 16;
  return { document, cells };
}

export function emptyTilemapCells(columns: number, rows: number): number[] {
  if (!validMapSize(columns) || !validMapSize(rows)) throw Error("Use dimensões entre 1 e 64 tiles por eixo.");
  return Array<number>(columns * rows).fill(TILEMAP_CELL_EMPTY);
}

export interface TilemapPixelDraft {
  columns: number;
  rows: number;
  patternHeight: 8 | 16;
  source: PixelDoc;
  line: number;
  /** Tile IDs are 1-based, with the same explicit-empty sentinel as the scene. */
  cells: number[];
  tiles: Uint8Array[];
}

export function tilemapPixelBlocked(map: TilemapComponent): string | undefined {
  if (!tilemapPixelAssetPath.test(map.tileset)) return "Abra a arte do plano no Editor de pixels e salve um PNG indexado do Studio.";
  if (map.scroll_x || map.scroll_y) return "Zere o deslocamento do plano para editar os pixels nas coordenadas do mapa.";
  if (!fitsResidentPlane(map.map_width, map.map_height)) {
    return "Use um plano de até 128 × 32, 64 × 64 ou 32 × 128 tiles.";
  }
}

// A legacy image repeats. A materialized map only draws its base once.
function visibleTileIndex(map: TilemapComponent, index: number, columns: number, rows: number) {
  const x = index % map.map_width;
  const y = Math.floor(index / map.map_width);
  if (map.cells?.length !== map.map_width * map.map_height) return (y % rows) * columns + x % columns + 1;
  return map.cells[index] || (x < columns && y < rows ? y * columns + x + 1 : 0);
}

export function sampleTilemapCell(map: TilemapComponent, x: number, y: number, width: number, height: number) {
  const columns = Math.floor(width / 8);
  const rows = Math.floor(height / tilemapPatternHeight(map));
  if (columns < 1 || rows < 1 || x < 0 || y < 0 || x >= map.map_width || y >= map.map_height) return null;
  return { tileIndex: visibleTileIndex(map, y * map.map_width + x, columns, rows), tilesetTileCount: columns * rows };
}

export function countTilemapReferences(map: TilemapComponent, atlasColumns: number, atlasRows: number): Map<number, number> {
  const counts = new Map<number, number>();
  if (atlasColumns < 1 || atlasRows < 1) return counts;
  const slots = atlasColumns * atlasRows;
  const total = map.map_width * map.map_height;
  if (!Number.isSafeInteger(total) || total < 1 || total > 1_000_000) return counts;
  for (let index = 0; index < total; index++) {
    const id = visibleTileIndex(map, index, atlasColumns, atlasRows);
    if (id > 0 && id <= slots) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function createTilemapPixelDraft(map: TilemapComponent, source: PixelDoc): TilemapPixelDraft {
  const blocked = tilemapPixelBlocked(map);
  if (blocked) throw new Error(blocked);
  const patternHeight = tilemapPatternHeight(map);
  if ((source.tilePatternHeight ?? 8) !== patternHeight) {
    throw new Error("A altura dos tiles do plano deve coincidir com a da biblioteca.");
  }
  if (source.target !== "plane" || source.frames.length !== 1 || source.width > 512 ||
      source.height > TILEMAP_AUTHORING_LIMIT * patternHeight || source.height % patternHeight !== 0) {
    throw new Error("Escolha um plano indexado estático de até 64 × 64 tiles.");
  }
  const columns = map.map_width;
  const rows = map.map_height;
  if (map.cells?.length !== columns * rows && (source.width !== columns * tileSize || source.height !== rows * patternHeight)) {
    throw new Error("Este mapa ainda usa imagem repetida. Materialize as células antes de editar os pixels.");
  }
  const image = compositeFrame(source, 0);
  const paletteLine = image.some(pixelIndex) ? buildSheetIndices(source).line : enabledPixelPalettes(source)[0];
  if (image.some(value => pixelIndex(value) && !sameMdColor(source.palettes[pixelLine(value)][pixelIndex(value)], source.palettes[paletteLine][pixelIndex(value)]))) {
    throw new Error("O plano mistura bancos de cores. Unifique a paleta antes de desenhar no mapa.");
  }
  const atlasColumns = source.width / tileSize;
  const atlasRows = source.height / patternHeight;
  const tiles = Array.from({ length: atlasColumns * atlasRows }, (_, index) => {
    const left = (index % atlasColumns) * tileSize;
    const top = Math.floor(index / atlasColumns) * patternHeight;
    return Uint8Array.from({ length: tileSize * patternHeight }, (_, offset) =>
      pixelIndex(image[(top + Math.floor(offset / tileSize)) * source.width + left + offset % tileSize]));
  });
  const visible = tiles.map(tile => tile.some(Boolean));
  const cells = Array.from({ length: columns * rows }, (_, index) => {
    const x = index % columns;
    const y = Math.floor(index / columns);
    const explicit = map.cells?.length === columns * rows ? map.cells[index] : 0;
    const base = x < atlasColumns && y < atlasRows ? y * atlasColumns + x + 1 : TILEMAP_CELL_EMPTY;
    const id = explicit || base;
    if (id === TILEMAP_CELL_EMPTY) return id;
    if (!Number.isInteger(id) || id <= 0 || id > tiles.length) throw new Error(`O tile #${id} está fora do atlas do plano.`);
    return explicit || visible[id - 1] ? id : TILEMAP_CELL_EMPTY;
  });
  return { columns, rows, patternHeight, line: paletteLine, source, cells, tiles };
}

export function tilemapDraftPixel(draft: TilemapPixelDraft, x: number, y: number): number {
  const cell = Math.floor(y / draft.patternHeight) * draft.columns + Math.floor(x / tileSize);
  return draft.tiles[draft.cells[cell] - 1]?.[(y % draft.patternHeight) * tileSize + x % tileSize] ?? 0;
}

function editTiles(draft: TilemapPixelDraft, sync: boolean, cellTransforms: Map<number, (tile: Uint8Array) => Uint8Array>, existingOnly = false): TilemapPixelDraft {
  const cells = draft.cells.slice();
  const tiles = draft.tiles.slice();
  const uses = new Map<number, number>();
  for (const id of cells) uses.set(id, (uses.get(id) ?? 0) + 1);
  let changed = false;
  for (const [index, transform] of cellTransforms) {
    const id = cells[index];
    if (existingOnly && id === TILEMAP_CELL_EMPTY) continue;
    const tile = tiles[id - 1] ?? new Uint8Array(tileSize * draft.patternHeight);
    const next = transform(tile);
    if (next.every((value, pixel) => value === tile[pixel])) continue;
    changed = true;
    if (id === TILEMAP_CELL_EMPTY || (!sync && (uses.get(id) ?? 0) > 1)) {
      if (id !== TILEMAP_CELL_EMPTY) uses.set(id, (uses.get(id) ?? 1) - 1);
      if (next.some(Boolean)) cells[index] = tiles.push(next);
      else cells[index] = TILEMAP_CELL_EMPTY;
    } else {
      tiles[id - 1] = next;
    }
  }
  return changed ? { ...draft, cells, tiles } : draft;
}

export function drawTilemapPixels(draft: TilemapPixelDraft, from: { x: number; y: number }, to: { x: number; y: number }, value: number, sync: boolean, existingOnly = false): TilemapPixelDraft {
  const pixelsByCell = new Map<number, number[]>();
  for (const point of [from, to]) {
    if (![point.x, point.y].every(Number.isInteger) || point.x < 0 || point.y < 0
      || point.x >= draft.columns * tileSize || point.y >= draft.rows * draft.patternHeight) return draft;
  }
  if (!Number.isInteger(value) || value < 0 || value > 15) return draft;
  for (const { col, row } of cellsOnLine(from.x, from.y, to.x, to.y)) {
    const index = Math.floor(row / draft.patternHeight) * draft.columns + Math.floor(col / tileSize);
    const pixel = (row % draft.patternHeight) * tileSize + col % tileSize;
    const pixels = pixelsByCell.get(index);
    if (pixels) pixels.push(pixel);
    else pixelsByCell.set(index, [pixel]);
  }
  return editTiles(draft, sync, new Map([...pixelsByCell].map(([index, pixels]) => [index, tile => {
    const next = tile.slice();
    for (const pixel of pixels) next[pixel] = value;
    return next;
  }])), existingOnly);
}

export function flipTilemapPixels(draft: TilemapPixelDraft, cell: number, horizontal: boolean, sync: boolean): TilemapPixelDraft {
  if (!Number.isInteger(cell) || cell < 0 || cell >= draft.cells.length) return draft;
  return editTiles(draft, sync, new Map([[cell, tile => {
    const next = new Uint8Array(tile.length);
    for (let y = 0; y < draft.patternHeight; y++) for (let x = 0; x < tileSize; x++) {
      next[y * tileSize + x] = tile[(horizontal ? y : draft.patternHeight - 1 - y) * tileSize + (horizontal ? tileSize - 1 - x : x)];
    }
    return next;
  }]]));
}

const tileKey = (tile: Uint8Array) => tile.join(",");

export function countTilemapPatterns(draft: TilemapPixelDraft): number {
  const used = [...new Set(draft.cells)].flatMap(id => {
    const tile = draft.tiles[id - 1];
    return tile?.some(Boolean) ? [tileKey(tile)] : [];
  });
  return new Set(used).size;
}

export function optimizeTilemapDraft(draft: TilemapPixelDraft): TilemapPixelDraft {
  const tiles: Uint8Array[] = [];
  const patterns = new Map<string, number>();
  const remap = new Map<number, number>();
  const cells = draft.cells.map(id => {
    if (id === TILEMAP_CELL_EMPTY) return id;
    const cached = remap.get(id);
    if (cached !== undefined) return cached;
    const tile = draft.tiles[id - 1];
    if (!tile.some(Boolean)) { remap.set(id, TILEMAP_CELL_EMPTY); return TILEMAP_CELL_EMPTY; }
    const key = tileKey(tile);
    const match = patterns.get(key) ?? tiles.push(tile);
    patterns.set(key, match);
    remap.set(id, match);
    return match;
  });
  return { ...draft, tiles, cells };
}

export function tilemapDraftRgba(draft: TilemapPixelDraft): Uint8ClampedArray {
  const width = draft.columns * tileSize;
  const output = new Uint8ClampedArray(width * draft.rows * draft.patternHeight * 4);
  const colors = draft.source.palettes[draft.line].map(color => color.map(mdLevelTo8));
  draft.cells.forEach((id, index) => {
    const tile = draft.tiles[id - 1];
    if (!tile) return;
    const left = (index % draft.columns) * tileSize;
    const top = Math.floor(index / draft.columns) * draft.patternHeight;
    tile.forEach((value, pixel) => {
      if (!value) return;
      const offset = ((top + Math.floor(pixel / tileSize)) * width + left + pixel % tileSize) * 4;
      output.set(colors[value], offset);
      output[offset + 3] = 255;
    });
  });
  return output;
}

export function sharedTilemapEditBlocked(source: PixelDoc): string | undefined {
  if (source.layers.length !== 1 || !isPixelLayerVisible(source, 0) || isPixelLayerLocked(source, 0)) {
    return "A edição compartilhada exige uma camada de pixels visível e desbloqueada.";
  }
  const used = source.frames[0].cels[0];
  if (new Set(used.filter(pixelIndex).map(pixelLine)).size > 1) return "A edição compartilhada exige um único banco de cores.";
}

/** Keep the slot coordinates of every consumer, including transparent referenced slots. */
export function packSharedTilemapDraft(draft: TilemapPixelDraft, initial: TilemapPixelDraft): PixelDoc {
  const blocked = sharedTilemapEditBlocked(draft.source);
  if (blocked) throw Error(blocked);
  if (draft.tiles.length !== initial.tiles.length || draft.cells.some((cell, index) => cell !== initial.cells[index])) {
    throw Error("A edição compartilhada precisa preservar os índices e a disposição dos mapas.");
  }
  const source = draft.source;
  const columns = source.width / tileSize;
  const pixels = source.frames[0].cels[0].slice();
  draft.tiles.forEach((tile, index) => {
    if (tile === initial.tiles[index]) return;
    const left = (index % columns) * tileSize;
    const top = Math.floor(index / columns) * draft.patternHeight;
    tile.forEach((value, pixel) => {
      pixels[(top + Math.floor(pixel / tileSize)) * source.width + left + pixel % tileSize] = packPixel(draft.line, value);
    });
  });
  return replaceCel(source, 0, 0, pixels);
}

/** The private copy retains the source library even when the consuming map is smaller. */
export function packTilemapDraft(draft: TilemapPixelDraft): { document: PixelDoc; cells: number[] } {
  const columns = Math.max(draft.columns, draft.source.width / tileSize);
  const occupied = draft.tiles.filter(tile => tile.some(Boolean)).length;
  const rows = Math.max(draft.rows, draft.source.height / draft.patternHeight, Math.ceil(occupied / columns));
  if (rows > TILEMAP_AUTHORING_LIMIT) throw Error("O atlas está cheio. Otimize a biblioteca para reutilizar os espaços livres.");
  const capacity = columns * rows;
  const document = createPixelDoc(columns * tileSize, rows * draft.patternHeight, { name: draft.source.name, target: "plane" });
  if (draft.patternHeight === 16) document.tilePatternHeight = 16;
  document.palettes = draft.source.palettes;
  document.paletteLines = [draft.line];
  document.originalSource = draft.source.originalSource;
  const indices = new Map<number, number>();
  const output = document.frames[0].cels[0];
  const spare: number[] = [];
  for (let slot = 0; slot < capacity; slot++) {
    if (!draft.tiles[slot]?.some(Boolean)) spare.push(slot);
  }
  let nextSpare = 0;
  draft.tiles.forEach((tile, index) => {
    if (!tile.some(Boolean)) return;
    const slot = index < capacity ? index : spare[nextSpare++];
    if (slot === undefined) throw new Error("O atlas está cheio. Otimize a biblioteca para remover tiles sem uso e padrões repetidos.");
    indices.set(index + 1, slot + 1);
    const left = (slot % columns) * tileSize;
    const top = Math.floor(slot / columns) * draft.patternHeight;
    tile.forEach((value, pixel) => {
      output[(top + Math.floor(pixel / tileSize)) * document.width + left + pixel % tileSize] = packPixel(draft.line, value);
    });
  });
  return { document, cells: draft.cells.map(id => indices.get(id) ?? TILEMAP_CELL_EMPTY) };
}
