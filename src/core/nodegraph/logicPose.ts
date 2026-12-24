// Cadência e pose das miniaturas de Lógica.
// O tempo segue o mesmo arredondamento de `animation_frame_time` / `occurrenceDurations`:
// ticks do projeto, não um quadro por redesenho. `sprite_move` só desloca; o clipe
// só entra quando o nó nomeia uma animação (`sprite_anim` / `set_animation_state`).
import type { AnimationDef } from "../ipc/sceneService";
import { occurrenceDurations, occurrenceIds } from "../characterTimeline";

export type PoseStep = {
  index: number;
  occurrence: string;
  /** Tick local dentro da ocorrência. */
  local: number;
  frame: number;
};

const ACTION_CLIPS = new Set(["sprite_anim", "set_animation_state"]);

export function operationTarget(
  node: { type: string; params: Record<string, string | number | undefined> },
  ownerId: string | null,
): string | null {
  const raw = node.params.target;
  if (raw === "self") return ownerId;
  if (typeof raw === "string" && raw) return raw;
  if (
    node.type === "sprite_move" ||
    node.type === "set_velocity" ||
    node.type === "sprite_anim" ||
    node.type === "set_animation_state" ||
    node.type === "condition_on_ground"
  ) {
    return ownerId;
  }
  return null;
}

/** Identificador no mesmo critério de `sanitize_identifier` do gerador. */
export function sanitizeClipName(id: string): string {
  const sanitized = id
    .replace(/[^0-9A-Za-z_]/g, "_")
    .toLowerCase();
  if (!sanitized) return "_resource";
  return /^[A-Za-z_]/.test(sanitized) ? sanitized : `r_${sanitized}`;
}

export function orderedClips(animations: Record<string, AnimationDef> | undefined): Array<[string, AnimationDef]> {
  return Object.entries(animations ?? {}).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
}

export function resolveClip(
  animations: Record<string, AnimationDef> | undefined,
  name: string,
): { name: string; def: AnimationDef } | null {
  const clips = orderedClips(animations);
  const index = Number(name);
  if (Number.isInteger(index) && index >= 0 && index < clips.length && String(index) === name) {
    const [clipName, def] = clips[index];
    return { name: clipName, def };
  }
  const wanted = sanitizeClipName(name);
  const found = clips.find(([clipName]) => clipName === name || sanitizeClipName(clipName) === wanted);
  return found ? { name: found[0], def: found[1] } : null;
}

/**
 * Pose no tick acumulado do projeto.
 * Ocorrência com duração infinita (`-1`) permanece. Com loop, a reprise começa em
 * `loop_start` depois da primeira passagem completa; sem loop, fica na última pose.
 */
export function poseAtTick(def: AnimationDef, tick: number, projectFps = 60): PoseStep | null {
  const frames = def.frames.length ? def.frames : [0];
  const durations = occurrenceDurations({ ...def, frames }, projectFps);
  const ids = occurrenceIds({ ...def, frames });
  if (!frames.length || durations.length !== frames.length) return null;
  const safeTick = Number.isFinite(tick) ? Math.max(0, Math.floor(tick)) : 0;
  const at = (index: number, local: number): PoseStep => ({
    index,
    occurrence: ids[index] ?? `o${index + 1}`,
    local,
    frame: frames[index] ?? 0,
  });
  const span = (start: number, end: number) => {
    let sum = 0;
    for (let index = start; index < end; index += 1) {
      const duration = durations[index] ?? 0;
      if (duration < 0) return Number.POSITIVE_INFINITY;
      sum += duration;
    }
    return sum;
  };
  const walk = (start: number, end: number, localTick: number): PoseStep => {
    let cursor = 0;
    for (let index = start; index < end; index += 1) {
      const duration = durations[index] ?? 0;
      if (duration < 0) return at(index, 0);
      if (localTick < cursor + duration || index === end - 1) return at(index, Math.max(0, localTick - cursor));
      cursor += duration;
    }
    return at(Math.max(start, end - 1), 0);
  };
  const loopStart = def.loop && def.loop_start && def.loop_start > 0 && def.loop_start < frames.length ? def.loop_start : 0;
  const total = span(0, frames.length);
  if (!def.loop || !Number.isFinite(total) || total <= 0) {
    return walk(0, frames.length, Number.isFinite(total) && total > 0 ? Math.min(safeTick, total - 1) : safeTick);
  }
  if (loopStart === 0 || safeTick < total) return walk(0, frames.length, safeTick % total);
  const cycle = span(loopStart, frames.length);
  if (!Number.isFinite(cycle)) return walk(loopStart, frames.length, safeTick - span(0, loopStart));
  if (cycle <= 0) return at(frames.length - 1, 0);
  return walk(loopStart, frames.length, (safeTick - total) % cycle);
}

export type ActionCue = {
  mode: "absent" | "static" | "clip" | "refused";
  /** Prévia do modelo. Não afirma o quadro medido no emulador. */
  cadence: "none" | "static" | "model";
  reason: string | null;
  frame: number;
  occurrence: string | null;
  durations: number[];
  loop: boolean;
  flipX: boolean;
  shiftX: number;
  shiftY: number;
  clip: string | null;
};

function numberParam(value: string | number | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function faceRequested(params: Record<string, string | number | undefined>): boolean {
  const value = params.face_direction;
  if (typeof value === "number") return value !== 0;
  if (value === "1" || value === "true" || value === "TRUE") return true;
  return false;
}

/**
 * Espelhamento horizontal só onde o emissor o grava.
 * Mega Drive: `SPR_setHFlip` quando `face_direction` e `dx` não é zero.
 * Master System recusa o SAT. O SNES desta ação não emite flip.
 */
export function moveFlip(platform: string, params: Record<string, string | number | undefined>): { flipX: boolean; reason: string | null } {
  if (!faceRequested(params)) return { flipX: false, reason: null };
  const dx = numberParam(params.dx);
  if (platform === "sms") {
    return { flipX: false, reason: "O SAT do Master System não espelha sprite; face_direction não é emitido." };
  }
  if (platform === "snes") {
    return { flipX: false, reason: "O emissor SNES desta ação não aplica espelhamento." };
  }
  if (platform !== "megadrive") {
    return { flipX: false, reason: "Espelhamento ainda sem prova neste alvo." };
  }
  if (dx === 0) return { flipX: false, reason: null };
  return { flipX: dx < 0, reason: null };
}

export function actionCue(input: {
  nodeType: string;
  params: Record<string, string | number | undefined>;
  platform: string;
  projectFps: number;
  animations?: Record<string, AnimationDef>;
  hasSprite: boolean;
  tick?: number;
  role?: "actor" | "action";
}): ActionCue {
  const empty: ActionCue = {
    mode: "absent",
    cadence: "none",
    reason: input.hasSprite ? null : "Sem sprite neste alvo.",
    frame: 0,
    occurrence: null,
    durations: [],
    loop: false,
    flipX: false,
    shiftX: 0,
    shiftY: 0,
    clip: null,
  };
  if (!input.hasSprite) return empty;
  const tick = input.tick ?? 0;
  if (input.role === "actor" || input.nodeType === "event_update" || !ACTION_CLIPS.has(input.nodeType) && input.nodeType !== "sprite_move" && input.nodeType !== "set_velocity") {
    return { ...empty, mode: "static", cadence: "static", reason: null, frame: 0 };
  }
  if (input.nodeType === "sprite_move" || input.nodeType === "set_velocity") {
    const flip = input.nodeType === "sprite_move" ? moveFlip(input.platform, input.params) : { flipX: false, reason: null };
    const dx = numberParam(input.params.dx ?? input.params.vx);
    const dy = numberParam(input.params.dy ?? input.params.vy);
    return {
      ...empty,
      mode: flip.reason ? "refused" : "static",
      cadence: "static",
      reason: flip.reason ?? "Prévia estática: esta ação desloca e não troca o clipe.",
      frame: 0,
      flipX: flip.flipX,
      shiftX: Math.sign(dx),
      shiftY: Math.sign(dy),
    };
  }
  const key = input.nodeType === "sprite_anim" ? "anim" : "state";
  const name = String(input.params[key] ?? "idle");
  const clip = resolveClip(input.animations, name);
  if (!clip) {
    return {
      ...empty,
      mode: "static",
      cadence: "static",
      reason: `A animação "${name}" não está neste sprite.`,
      frame: 0,
    };
  }
  const pose = poseAtTick(clip.def, tick, input.projectFps);
  return {
    mode: "clip",
    cadence: "model",
    reason: null,
    frame: pose?.frame ?? clip.def.frames[0] ?? 0,
    occurrence: pose?.occurrence ?? null,
    durations: occurrenceDurations(clip.def, input.projectFps),
    loop: Boolean(clip.def.loop),
    flipX: false,
    shiftX: 0,
    shiftY: 0,
    clip: clip.name,
  };
}
