import type { CollisionMap, Scene, TilemapComponent } from "./ipc/sceneService";
import { TILEMAP_CELL_EMPTY, tilemapPatternHeight } from "./tilemapCells";

/** The VDP uses one shared plane size, rounded up to 32, 64 or 128 cells per axis. */
export function fitsResidentPlane(columns: number, rows: number) {
  const size = (n: number) => n <= 32 ? 32 : n <= 64 ? 64 : 128;
  return [columns, rows].every(n => Number.isInteger(n) && n > 0 && n <= 128)
    && size(columns) * size(rows) <= 4096;
}

export function expansionIssue(scene: Scene, id: string, width: number, height: number) {
  const entity = scene.entities.find(e => e.entity_id === id);
  const map = entity?.components.tilemap;
  if (!entity || !map) return "Escolha um mapa de tiles.";
  if (entity.transform.x !== 0 || entity.transform.y !== 0 || map.scroll_x || map.scroll_y)
    return "Para alinhar o terreno à colisão, use um mapa na origem, sem deslocamento.";
  if (width < map.map_width || height < map.map_height)
    return "Mantenha as dimensões atuais ou maiores para conservar o desenho.";
  if (!Number.isInteger(width) || !Number.isInteger(height)) return "Use quantidades inteiras de tiles.";
  let columns = width, rows = height;
  for (const other of scene.entities) {
    const t = other.components.tilemap;
    if (!t) continue;
    columns = Math.max(columns, t.map_width);
    rows = Math.max(rows, t.map_height);
  }
  if (!fitsResidentPlane(columns, rows))
    return "Os planos compartilham o mesmo tamanho. Use até 128 × 32, 64 × 64 ou 32 × 128 tiles.";
  if (map.cells?.length && map.cells.length !== map.map_width * map.map_height)
    return "Confira as dimensões da malha pintada antes de ampliar.";
  const grid = scene.collision_map;
  if (grid && (!grid.tile_width || !grid.tile_height || grid.data.length !== grid.width * grid.height))
    return "Confira as dimensões do mapa de colisão antes de ampliar.";
  return null;
}

/** Preserve the original row stride. Extended edges reuse atlas indices, never duplicate artwork. */
export function expandTilemap(map: TilemapComponent, width: number, height: number, edge: boolean,
  image: { width: number; height: number }): TilemapComponent {
  const w = map.map_width, h = map.map_height;
  const cols = Math.floor(image.width / 8), rows = Math.floor(image.height / tilemapPatternHeight(map));
  const cells = Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    const inside = x < w && y < h;
    if (!inside && !edge) return TILEMAP_CELL_EMPTY;
    const sx = Math.min(x, w - 1), sy = Math.min(y, h - 1);
    const value = map.cells?.[sy * w + sx] ?? 0;
    if (value) return value;
    if (inside && sx < cols && sy < rows) return 0;
    if (!cols || !rows || (map.cells?.length && (sx >= cols || sy >= rows))) return TILEMAP_CELL_EMPTY;
    return (sy % rows) * cols + sx % cols + 1;
  });
  return { ...map, map_width: width, map_height: height, cells };
}

export function expandCollision(grid: CollisionMap, widthPx: number, heightPx: number, edge: boolean): CollisionMap {
  const w = grid.width, h = grid.height;
  const width = Math.max(w, Math.ceil(widthPx / grid.tile_width));
  const height = Math.max(h, Math.ceil(heightPx / grid.tile_height));
  if (width === w && height === h) return grid;
  const source = Array.from({ length: width * height }, (_, index) => {
    const x = index % width, y = Math.floor(index / width);
    if (!edge && (x >= w || y >= h)) return -1;
    return Math.min(y, h - 1) * w + Math.min(x, w - 1);
  });
  const materials = grid.materials?.map(material => {
    const original = new Set(material.cells);
    return { ...material, cells: source.flatMap((i, index) => i >= 0 && original.has(i) ? [index] : []) };
  });
  return { ...grid, width, height, data: source.map(i => grid.data[i] ?? 0), ...(materials ? { materials } : {}) };
}
