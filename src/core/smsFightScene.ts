import { NODE_DEFS } from "./nodegraph/nodeDefinitions";
import { serializeNodeGraph } from "./nodegraph/nodeTypes";
import type { Scene } from "./ipc/sceneService";
import { studioFrame } from "./studioVideoMode";

export interface Positions { p1: number; p2: number }
export interface ArenaArt { arena: string; p1: string; p2: string }

export interface SmsRoundProfile {
  impact_ticks: number;
  shake_pixels: number;
  apron_offset: number;
  apron_shift: number;
}

export const smsRoundFields = {
  impact_ticks: { label: "Pausa de golpe pesado (quadros)", constant: "RDS_SMS_IMPACT_TICKS", min: 4, max: 15 },
  shake_pixels: { label: "Tremor do defensor (px)", constant: "RDS_SMS_SHAKE_PIXELS", min: 0, max: 3 },
  apron_offset: { label: "Deslocamento da faixa distante (px)", constant: "RDS_SMS_APRON_OFFSET", min: 0, max: 31 },
  apron_shift: { label: "Divisor da faixa distante (potência de 2)", constant: "RDS_SMS_APRON_SHIFT", min: 1, max: 4 },
} satisfies Record<keyof SmsRoundProfile, { label: string; constant: string; min: number; max: number }>;

export function smsRoundField(nodeId: string): keyof SmsRoundProfile | undefined {
  return (Object.keys(smsRoundFields) as (keyof SmsRoundProfile)[]).find(key => nodeId === `round_${key}`);
}

export function validSmsRoundProfile(profile: SmsRoundProfile): boolean {
  return (Object.keys(smsRoundFields) as (keyof SmsRoundProfile)[]).every(key => {
    const { min, max } = smsRoundFields[key];
    return Number.isInteger(profile[key]) && profile[key] >= min && profile[key] <= max;
  });
}

/** Same integer scroll calculation as the port's SDCC recipe. */
export function smsApronScroll(profile: SmsRoundProfile, positions: Positions): number {
  const center = Math.floor((positions.p1 + positions.p2) / 2);
  return profile.apron_offset - Math.floor(center / 2 ** profile.apron_shift);
}

const fighters = [{ id: "p1", name: "Alis" }, { id: "p2", name: "Eco" }] as const;

export function fighterGraph(id: keyof Positions, x: number, profile?: SmsRoundProfile | null): string {
  const controls = profile ? (Object.keys(smsRoundFields) as (keyof SmsRoundProfile)[]).map((key, index) => ({
    ...NODE_DEFS.var_set,
    label: smsRoundFields[key].label,
    id: `round_${key}`,
    x: 528 + index % 2 * 268,
    y: 84 + Math.floor(index / 2) * 232,
    params: { var_name: smsRoundFields[key].constant, value: profile[key] },
  })) : [];
  return serializeNodeGraph({
    nodes: [
      { ...NODE_DEFS.event_start, label: "Início do round", id: "start", x: 24, y: 84 },
      { ...NODE_DEFS.set_position, label: "Posição inicial", id: id + "_start", x: 260, y: 84, params: { target: id, x, y: 0 } },
      ...controls,
    ],
    edges: [
      { id: "start_position", fromNode: "start", fromPort: "exec", toNode: id + "_start", toPort: "exec" },
      ...controls.map((control, index) => ({
        id: `apply_${control.id}`,
        fromNode: controls[index - 1]?.id ?? `${id}_start`,
        fromPort: "exec",
        toNode: control.id,
        toPort: "exec",
      })),
    ],
  });
}

// The G6e manifest anchors each fighter at the centre of its 64px standing pose.
// Scene transforms use the top-left of the image on all three platforms.
export function smsFightScene(positions: Positions, profile?: SmsRoundProfile | null): Scene {
  const frame = studioFrame("sms");
  return {
    scene_id: "round",
    display_name: "Arena",
    sms_round_profile: profile ?? undefined,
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
        components: { logic: { graph: fighterGraph(id, positions[id], profile) }, sprite: { asset: `.mddev/${id}.png`, frame_width: 64, frame_height: frame.height, palette_slot: 1 } },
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
