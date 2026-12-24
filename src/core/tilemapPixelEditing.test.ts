import { describe, expect, it } from "vitest";
import type { TilemapComponent } from "./ipc/sceneService";
import { createPixelDoc, deserializePixelDoc, packPixel, serializePixelDoc } from "./pixelEditor";
import { stampTilemapCells, tileStampFromAtlas, TILEMAP_CELL_EMPTY } from "./tilemapCells";
import {
  cameraTileGrid, sampleTilemapCell, countTilemapPatterns, countTilemapReferences, createEmptyTilemap, createTilemapPixelDraft, drawTilemapPixels, flipTilemapPixels,
  optimizeTilemapDraft, packSharedTilemapDraft, packTilemapDraft, tilemapDraftPixel, tilemapDraftRgba,
} from "./tilemapPixelEditing";

it.each([[320,224,40,28], [256,240,32,30], [256,192,32,24], [321,225,41,29]])(
  "covers a %i × %i camera in logical cells", (width, height, columns, rows) => {
    expect(cameraTileGrid({ width, height })).toEqual({ columns, rows });
  });

const fixture: TilemapComponent = {
  tileset: "assets/tilesets/pixel/chao.png", map_width: 3, map_height: 1, cells: [1, 1, TILEMAP_CELL_EMPTY],
};

function floorAtlas() {
  const doc = createPixelDoc(24, 8, { name: "chao", target: "plane" });
  doc.frames[0].cels[0].set([1, 1, 0, 0, 0, 0, 0, 0]);
  return doc;
}

describe("tilemap pixel authoring", () => {
  it("preserves separate mode 2 field pixels and stable indices in a shared 8 × 16 atlas", () => {
    const { document } = createEmptyTilemap("modo2", 1, 1, 16);
    document.frames[0].cels[0][0] = 1;
    const first: TilemapComponent = { ...fixture, map_width: 2, cells: [1, 1], pattern_height: 16 };
    const second: TilemapComponent = { ...first, map_width: 1, map_height: 2 };
    const initial = createTilemapPixelDraft(first, document);
    const painted = drawTilemapPixels(initial, { x: 0, y: 1 }, { x: 0, y: 1 }, 2, true, true);
    expect(tilemapDraftPixel(painted, 8, 0)).toBe(1);
    expect(tilemapDraftPixel(painted, 8, 1)).toBe(2);
    const flipped = flipTilemapPixels(painted, 0, false, true);
    const shared = deserializePixelDoc(serializePixelDoc(packSharedTilemapDraft(flipped, initial)));
    expect([shared.width, shared.height, shared.tilePatternHeight]).toEqual([8, 16, 16]);
    const reopened = createTilemapPixelDraft(second, shared);
    expect(reopened.cells).toEqual([1, 1]);
    expect(tilemapDraftPixel(reopened, 0, 30)).toBe(2);
    expect(tilemapDraftPixel(reopened, 0, 31)).toBe(1);
  });

  it("publishes the same tile IDs and atlas geometry to maps with different layouts", () => {
    const source = floorAtlas();
    source.frames[0].cels[0][16] = 4;
    const other = { ...fixture, map_width: 1, map_height: 2, cells: [3, 1] };
    const initial = createTilemapPixelDraft(fixture, source);
    const edit = drawTilemapPixels(initial, { x: 1, y: 0 }, { x: 17, y: 0 }, 5, true, true);
    const shared = packSharedTilemapDraft(edit, initial);
    expect(edit.cells).toEqual(fixture.cells);
    expect([shared.width, shared.height]).toEqual([24, 8]);
    const second = createTilemapPixelDraft(other, shared);
    expect(tilemapDraftPixel(second, 1, 8)).toBe(5);
    expect(tilemapDraftPixel(second, 0, 0)).toBe(4);
    const privateEdit = drawTilemapPixels(second, { x: 1, y: 8 }, { x: 1, y: 8 }, 2, false);
    const fork = packTilemapDraft(privateEdit);
    expect(tilemapDraftPixel(createTilemapPixelDraft(other, shared), 1, 8)).toBe(5);
    expect(tilemapDraftPixel(createTilemapPixelDraft({ ...other, cells: fork.cells }, fork.document), 1, 8)).toBe(2);
  });
  it("creates an independent variant for one occurrence and a new tile in an empty cell", () => {
    const source = floorAtlas();
    const draft = createTilemapPixelDraft(fixture, source);
    const fork = drawTilemapPixels(draft, { x: 0, y: 0 }, { x: 0, y: 0 }, 3, false);
    const created = drawTilemapPixels(fork, { x: 16, y: 0 }, { x: 18, y: 0 }, 2, true);
    expect(tilemapDraftPixel(created, 0, 0)).toBe(3);
    expect(tilemapDraftPixel(created, 8, 0)).toBe(1);
    expect(tilemapDraftPixel(created, 16, 0)).toBe(2);
    expect(tilemapDraftPixel(created, 18, 0)).toBe(2);
    expect(draft.cells).toEqual(fixture.cells);
    expect(source.frames[0].cels[0][0]).toBe(1);
    const packed = packTilemapDraft(created);
    expect(packed.cells).toEqual([2, 1, 3]);
    expect(tilemapDraftRgba(createTilemapPixelDraft({ ...fixture, cells: packed.cells }, packed.document))).toEqual(tilemapDraftRgba(created));
  });

  it("updates the shared pattern in place and preserves the appearance across save and reopen", () => {
    const edited = drawTilemapPixels(createTilemapPixelDraft(fixture, floorAtlas()), { x: 0, y: 0 }, { x: 0, y: 0 }, 3, true);
    expect(edited.cells).toEqual(fixture.cells);
    expect(tilemapDraftPixel(edited, 8, 0)).toBe(3);
    const mirrored = flipTilemapPixels(edited, 0, true, true);
    expect(tilemapDraftPixel(mirrored, 0, 0)).toBe(0);
    expect(tilemapDraftPixel(mirrored, 7, 0)).toBe(3);
    expect(tilemapDraftPixel(mirrored, 15, 0)).toBe(3);
    const packed = packTilemapDraft(mirrored);
    expect([packed.document.width, packed.document.height]).toEqual([24, 8]);
    const loaded = createTilemapPixelDraft({ ...fixture, cells: packed.cells }, deserializePixelDoc(serializePixelDoc(packed.document)));
    expect(tilemapDraftRgba(loaded)).toEqual(tilemapDraftRgba(mirrored));
  });

  it("removes unreferenced patterns and exact duplicates while preserving every painted pixel", () => {
    const doc = floorAtlas();
    doc.frames[0].cels[0].set([1, 1], 8);
    doc.frames[0].cels[0][16] = 4;
    const draft = createTilemapPixelDraft({ ...fixture, cells: [1, 2, TILEMAP_CELL_EMPTY] }, doc);
    const next = optimizeTilemapDraft(draft);
    expect(next.tiles).toHaveLength(1);
    expect(countTilemapPatterns(draft)).toBe(1);
    expect(next.cells).toEqual([1, 1, TILEMAP_CELL_EMPTY]);
    expect(tilemapDraftRgba(next)).toEqual(tilemapDraftRgba(draft));
    expect(doc.frames[0].cels[0][16]).toBe(4);
  });

  it("fills a stroke across a cell boundary without skipping pixels and rejects ambiguous palette inputs", () => {
    const draft = createTilemapPixelDraft(fixture, floorAtlas());
    const edited = drawTilemapPixels(draft, { x: 6, y: 3 }, { x: 11, y: 3 }, 4, false);
    expect(Array.from({ length: 6 }, (_, x) => tilemapDraftPixel(edited, x + 6, 3))).toEqual([4, 4, 4, 4, 4, 4]);
    const doc = floorAtlas();
    doc.palettes[2][1] = [6, 5, 4];
    doc.frames[0].cels[0][1] = packPixel(2, 1);
    expect(() => createTilemapPixelDraft(fixture, doc)).toThrow("mistura bancos");
    expect(() => createTilemapPixelDraft({ ...fixture, scroll_x: 2 }, floorAtlas())).toThrow("deslocamento");
  });

  it("counts references to bases and explicit empties and clips a rectangular stamp at map edges", () => {
    expect([...countTilemapReferences({ ...fixture, cells: [0, 1, TILEMAP_CELL_EMPTY] }, 3, 1)]).toEqual([[1, 2]]);
    const stamp = tileStampFromAtlas(2, 6, 3)!;
    expect(stamp).toEqual({ width: 2, height: 2, cells: [2, 3, 5, 6] });
    expect(stampTilemapCells(fixture.cells, 3, 1, 2, 0, stamp)).toEqual([1, 1, 2]);
    expect(stampTilemapCells([1, 1, 2], 3, 1, 2, 0, stamp)).toBeUndefined();
  });
});

describe("sampleTilemapCell", () => {
  it("samples the visible base, explicit blanks and interlaced cells without inventing rows", () => {
    const map = { tileset: "a.png", map_width: 3, map_height: 2, pattern_height: 16 as const };
    expect(sampleTilemapCell(map, 2, 1, 16, 16)).toEqual({ tileIndex: 1, tilesetTileCount: 2 });
    const materialized = { ...map, cells: [0, 0, 0, 0, 2, 0xffffffff] };
    expect(sampleTilemapCell(materialized, 2, 1, 16, 16)?.tileIndex).toBe(0xffffffff);
    expect(sampleTilemapCell(materialized, 1, 1, 16, 16)?.tileIndex).toBe(2);
    expect(sampleTilemapCell(materialized, 0, 1, 16, 16)?.tileIndex).toBe(0);
    expect(sampleTilemapCell(materialized, 0, 0, 0, 0)).toBeNull();
  });
});
