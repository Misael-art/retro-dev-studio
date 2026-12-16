import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { createPixelDoc, serializePixelDoc } from "../../core/pixelEditor";
import type { Scene, TilemapComponent } from "../../core/ipc/sceneService";
import { useEditorStore } from "../../core/store/editorStore";
import { dispatchTilemapHistory } from "../../core/tilemapCells";
import { useTilemapPixelEditing } from "./useTilemapPixelEditing";

const { loadDoc, saveAsset, saveScene } = vi.hoisted(() => ({ loadDoc: vi.fn(), saveAsset: vi.fn(), saveScene: vi.fn() }));
vi.mock("../../core/ipc/artStudioService", () => ({ loadPixelArtDoc: loadDoc, savePixelArtAsset: saveAsset }));
vi.mock("../../core/scenePersistence", () => ({ persistActiveScene: saveScene }));
vi.mock("../../core/pixelEditor", async importOriginal => ({ ...(await importOriginal<typeof import("../../core/pixelEditor")>()),
  exportSheetPng: async () => ({ png: new Uint8Array([137, 80, 78, 71]), line: 0, width: 16, height: 8 }),
}));

describe("Tilemap workbench transaction", () => {
  it("keeps one undo step per stroke and saves a fresh atlas without altering the source map", async () => {
    const { getInitialState, getState, setState } = useEditorStore;
    const map: TilemapComponent = { tileset: "assets/tilesets/pixel/chao.png", map_width: 2, map_height: 1, cells: [1, 1] };
    const doc = createPixelDoc(16, 8, { target: "plane" });
    doc.frames[0].cels[0][0] = 2;
    const scene = { scene_id: "mapa", background_layers: [], entities: [{ entity_id: "chao", transform: { x: 0, y: 0 }, components: { tilemap: map } }] } as Scene;
    setState({ ...getInitialState(), activeProjectDir: "/test", activeScenePath: "mapa.json", activeTarget: "megadrive", activeScene: scene, activeSceneSource: scene });
    loadDoc.mockResolvedValue(serializePixelDoc(doc));
    saveAsset.mockResolvedValue({ png_relative: "assets/tilesets/pixel/novo.png" });
    saveScene.mockResolvedValue(true);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const reactGlobals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const oldAct = reactGlobals.IS_REACT_ACT_ENVIRONMENT;
    reactGlobals.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    const root = createRoot(host);
    let editing: ReturnType<typeof useTilemapPixelEditing> | undefined;
    function Harness() { editing = useTilemapPixelEditing("/test", "mapa.json", "chao", map); return null; }
    try {
      act(() => root.render(<Harness />));
      expect(dispatchTilemapHistory("undo")).toBe(false);
      act(() => editing!.selectCell(1, 0));
      await act(async () => editing!.open());
      expect(editing!.selection).toBe(1);
      act(() => editing!.close());
      await act(async () => editing!.open());
      expect(editing!.selection).toBe(1);
      act(() => { expect(dispatchTilemapHistory("undo")).toBe(true); });
      expect(loadDoc).toHaveBeenCalledWith("/test", "assets/tilesets/pixel/chao.rdspixel.json");
      act(() => {
        editing!.start({ x: 1, y: 0 }, false);
        editing!.move({ x: 4, y: 0 });
        editing!.finish();
      });
      expect(editing!.dirty).toBe(true);
      expect(editing!.selection).toBe(0);
      act(() => { expect(dispatchTilemapHistory("undo")).toBe(true); });
      expect(editing!.dirty).toBe(false);
      act(() => { expect(dispatchTilemapHistory("redo")).toBe(true); });
      expect(editing!.dirty).toBe(true);
      expect(getState().activeScene?.entities[0].components.tilemap).toBe(map);
      await act(async () => editing!.apply());
      expect(dispatchTilemapHistory("undo")).toBe(false);
      expect(saveAsset).toHaveBeenCalledOnce();
      expect(saveAsset.mock.calls[0][1]).toMatch(/_maptile_/);
      expect(getState().activeScene?.entities[0].components.tilemap?.tileset).toBe("assets/tilesets/pixel/novo.png");
      expect(getState().undoStack).toHaveLength(1);
      expect(saveScene).toHaveBeenCalledOnce();
      expect(map.cells).toEqual([1, 1]);
    } finally {
      act(() => root.unmount());
      canvas.mockRestore();
      reactGlobals.IS_REACT_ACT_ENVIRONMENT = oldAct;
      setState(getInitialState());
    }
  });
});
