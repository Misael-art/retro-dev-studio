import { describe, expect, it } from "vitest";
import { expandCollision, expandTilemap, expansionIssue, fitsResidentPlane } from "./levelExpansion";
import { TILEMAP_CELL_EMPTY } from "./tilemapCells";
import type { Scene } from "./ipc/sceneService";
import { legacyCameraLimits, resolveSceneWorldMetrics } from "./sceneWorldModel";
import { useEditorStore } from "./store/editorStore";

const map = { map_width: 40, map_height: 28, tileset: "level.ppm" };
const image = { width: 320, height: 224 };
const grid = { width: 40, height: 28, tile_width: 8, tile_height: 8,
  data: Array.from({ length: 1120 }, (_, i) => Number(i >= 1040)) };
const entity = { entity_id: "fundo", prefab: "fundo.json", transform: {x:0,y:0}, components: { tilemap: map } };
const scene: Scene = { scene_id:"main", background_layers: [], entities:[entity], collision_map:grid };

describe("Ampliar fase", () => {
  it("mantém a câmera de uma tela e cria um percurso de mais 320 pixels com o piso", () => {
    const tilemap = expandTilemap(map, 80, 28, true, image);
    const collision = expandCollision(grid, 640, 224, true);
    const world = { ...scene, entities: [{...entity, components: {tilemap}}], collision_map: collision };
    const metrics = resolveSceneWorldMetrics(world,"megadrive",320,224);
    expect(metrics.frame.width).toBe(320);
    expect(metrics.worldWidth).toBe(640);
    expect(legacyCameraLimits(world.entities,metrics.frame)).toEqual({ x:320, y:0 });
    expect(tilemap.cells?.slice(80,120)).toEqual(Array(40).fill(0));
    expect(tilemap.cells?.slice(120,160)).toEqual(Array(40).fill(80));
    expect(collision.data.slice(26*80)).toEqual(Array(160).fill(1));
    expect(grid.data).toHaveLength(1120);
  });

  it("conserva pintura, vazios, prioridade e materiais ao mudar a largura", () => {
    const priority_regions = [{x:0,y:0,width:1,height:1,high:true}];
    const original = {...map,map_width:2,map_height:2,cells:[3,TILEMAP_CELL_EMPTY,0,7],priority_regions};
    const output = expandTilemap(original,3,3,false,image);
    const blank = TILEMAP_CELL_EMPTY;
    expect(output.cells).toEqual([3,blank,blank,0,7,blank,blank,blank,blank]);
    expect(output.priority_regions).toEqual(priority_regions);
    const material = {name:"gelo",friction:1,cells:[3]};
    const result = expandCollision({...grid,width:2,height:2,data:[0,1,0,1],materials:[material]},24,16,true);
    expect(result.data).toEqual([0,1,1,0,1,1]);
    expect(result.materials?.[0].cells).toEqual([4,5]);
  });

  it("impede cortes e considera o tamanho compartilhado dos planos", () => {
    expect(fitsResidentPlane(80,28)).toBe(true);
    expect(fitsResidentPlane(40,56)).toBe(true);
    expect(fitsResidentPlane(80,56)).toBe(false);
    expect(expansionIssue(scene,"fundo",39,28)).toBeTruthy();
    expect(expansionIssue(scene,"fundo",80,28)).toBeNull();
    const other = {...entity,entity_id:"outro",components:{tilemap:{...map,map_height:38}}};
    expect(expansionIssue({...scene,entities:[entity,other]},"fundo",80,28)).toContain("compartilham");
  });

  it("agrupa mapa herdado e colisão na mesma edição reversível", () => {
    const previous = useEditorStore.getState();
    const source = {...scene,entities:[{...entity,components:{}}]};
    try {
      useEditorStore.setState({activeScene:scene,activeSceneSource:source,undoStack:[],redoStack:[],pendingHistorySnapshot:null});
      const store = useEditorStore.getState();
      store.beginHistoryCapture();
      store.updateEntity("fundo",{components:{tilemap:expandTilemap(map,80,28,true,image)}},{recordHistory:false});
      store.setCollisionMap(expandCollision(grid,640,224,true));
      store.commitHistoryCapture();
      const next = useEditorStore.getState();
      expect(next.activeSceneSource?.entities[0]).toMatchObject({prefab:"fundo.json",components:{tilemap:{...map,map_width:80}}});
      expect(next.undoStack).toHaveLength(1);
      next.undo();
      expect(useEditorStore.getState().activeSceneSource).toEqual(source);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().activeScene?.collision_map?.width).toBe(80);
    } finally {
      useEditorStore.setState(previous,true);
    }
  });
});
