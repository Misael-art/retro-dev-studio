import { NODE_DEFS } from "./nodegraph/nodeDefinitions";
import { serializeNodeGraph } from "./nodegraph/nodeTypes";
import type { Scene } from "./ipc/sceneService";
import { studioFrame } from "./studioVideoMode";

export interface Positions { p1: number; p2: number }
export interface ArenaArt { arena: string; p1: string; p2: string }

const fighters = [{ id: "p1", name: "Alis" }, { id: "p2", name: "Eco" }] as const;

export function fighterGraph(id: keyof Positions, x: number): string {
  return serializeNodeGraph({
    nodes: [
      { ...NODE_DEFS.event_start, label: "Início do round", id: "start", x: 24, y: 84 },
      { ...NODE_DEFS.set_position, label: "Posição inicial", id: id + "_start", x: 260, y: 84, params: { target: id, x, y: 0 } },
    ],
    edges: [{ id: "start_position", fromNode: "start", fromPort: "exec", toNode: id + "_start", toPort: "exec" }],
  });
}

// The G6e manifest anchors each fighter at the centre of its 64px standing pose.
// Scene transforms use the top-left of the image on all three platforms.
export function smsFightScene(positions: Positions): Scene {
  const frame = studioFrame("sms");
  return {
    scene_id: "round",
    display_name: "Arena",
    background_layers: [],
    layers: [
      { id: "background", name: "Cenário", kind: "tile", visible: true, locked: true, depth: 0, entity_ids: ["arena"] },
      { id: "fighters", name: "Lutadores", kind: "sprite", visible: true, locked: false, depth: 1, entity_ids: ["p1", "p2"] },
    ],
    entities: [
      { entity_id: "arena", display_name: "Cenário", transform: { x: 0, y: 0 },
        components: { tilemap: { tileset: ".mddev/arena.png", map_width: frame.width / 8, map_height: frame.height / 8 } } },
      ...fighters.map(({ id, name }) => ({
        entity_id: id, display_name: name, transform: { x: positions[id] - 32, y: 0 },
        components: { logic: { graph: fighterGraph(id, positions[id]) }, sprite: { asset: `.mddev/${id}.png`, frame_width: 64, frame_height: frame.height, palette_slot: 1 } },
      })),
    ],
  };
}

export function smsFightArtwork(art: ArenaArt): Record<string, string> {
  return { ".mddev/arena.png": art.arena, ".mddev/p1.png": art.p1, ".mddev/p2.png": art.p2 };
}

// A missing fighter is an incomplete document. Never synthesize a build position.
export function fighterPositions(scene: Scene): Positions | null {
  const first = scene.entities.find(entity => entity.entity_id === "p1");
  const second = scene.entities.find(entity => entity.entity_id === "p2");
  if (!first || !second) return null;
  return { p1: first.transform.x + 32, p2: second.transform.x + 32 };
}

export function limitFighterX(positions: Positions, player: keyof Positions, x: number): number {
  if (!Number.isFinite(x)) return positions[player];
  const min = player === "p1" ? 43 : positions.p1 + 24;
  const max = player === "p1" ? positions.p2 - 24 : 212;
  return Math.min(max, Math.max(min, Math.round(x)));
}
