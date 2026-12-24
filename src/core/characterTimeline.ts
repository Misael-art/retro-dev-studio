// Linha do tempo do personagem (Experimental): edição por OCORRÊNCIA de quadro, não por imagem.
// Uma animação MUGEN guarda dados paralelos a `frames` (`frame_durations`, `mugen_frames`,
// `occurrence_ids`) e eventos ancorados em ocorrência + tick local. Toda operação aqui devolve
// uma nova AnimationDef coerente — ou um diagnóstico, sem alterar nada.
import type { AnimationDef, FrameEvent, MugenCollisionBox, SpriteAnimationHitbox, SpriteComponent, Transform } from "./ipc/sceneService";
import { effectiveDurations, isMugenAnimation, parseTicks } from "./mugenAnimationTiming";

export interface TimelineOccurrence {
  id: string;
  index: number;
  image: number;
  /** Grupo/imagem de origem no SFF quando a animação veio de MUGEN. */
  source: { group: number; image: number } | null;
  ticks: number;
  /** Tick de início dentro da primeira passagem; null depois de um quadro parado. */
  startTick: number | null;
  attackBoxes: number;
  bodyBoxes: number;
  events: FrameEvent[];
}

export type TimelineResult =
  | { ok: true; def: AnimationDef }
  | { ok: false; message: string; conflicts?: string[] };

/** Identidades efetivas; projeto antigo sem `occurrence_ids` recebe `o<n>` (mesma regra do gerador). */
export function occurrenceIds(def: AnimationDef): string[] {
  return def.occurrence_ids ?? def.frames.map((_, index) => `o${index + 1}`);
}

/** Migração explícita: grava as identidades derivadas (idempotente). */
export function withOccurrenceIds(def: AnimationDef): AnimationDef {
  return def.occurrence_ids ? def : { ...def, occurrence_ids: occurrenceIds(def) };
}

export function nativeAnimationNames(sprite: SpriteComponent | null | undefined, target: string, source: string): string[] {
  if (target !== "megadrive" || !sprite || source === "external_sgdk" || source === "imported_sgdk") return [];
  const animations = Object.entries(sprite.animations ?? {});
  if (animations.some(([, definition]) => isMugenAnimation(definition))) return [];
  return animations.filter(([, definition]) => definition.frames.length > 0).map(([name]) => name).sort();
}

export function unavailableAnimationReason(sprite: SpriteComponent, consoleName: string) {
  return Object.values(sprite.animations ?? {}).some(clip => clip.frames.length > 0)
    ? `${consoleName} · A animação existe. A reprodução por ocorrência ainda não está integrada nesta receita.`
    : "Crie uma animação para este sprite na área Arte.";
}

/** Mesmo arredondamento do compilador SGDK para animações antigas com FPS fixo. */
export function occurrenceDurations(def: AnimationDef, projectFps = 60): number[] {
  if (def.frame_durations || isMugenAnimation(def)) return effectiveDurations(def);
  const ticks = def.fps > 0 ? Math.max(1, Math.floor((projectFps + Math.floor(def.fps / 2)) / def.fps)) : 0;
  return def.frames.map(() => ticks);
}

export function describeOccurrences(def: AnimationDef, projectFps = 60): TimelineOccurrence[] {
  const ids = occurrenceIds(def);
  const durations = occurrenceDurations(def, projectFps);
  const events = def.frame_events ?? [];
  let cursor: number | null = 0;
  return def.frames.map((image, index) => {
    const mugen = def.mugen_frames?.[index];
    const ticks = durations[index] ?? 0;
    const startTick = cursor;
    cursor = cursor === null || ticks <= 0 ? null : cursor + ticks;
    return {
      id: ids[index],
      index,
      image,
      source: mugen ? { group: mugen.group, image: mugen.image } : null,
      ticks,
      startTick,
      attackBoxes: mugen?.clsn1?.length ?? (mugen ? 0 : occurrenceBoxes(def, ids[index], "clsn1").length),
      bodyBoxes: mugen?.clsn2?.length ?? (mugen ? 0 : occurrenceBoxes(def, ids[index], "clsn2").length),
      events: events.filter((event) => event.occurrence === ids[index]).sort((a, b) => a.tick - b.tick),
    };
  });
}

/** Eventos que deixariam de caber se a ocorrência passasse a durar `ticks`. */
export function eventsOutsideDuration(def: AnimationDef, occurrence: string, ticks: number): FrameEvent[] {
  return (def.frame_events ?? []).filter(
    (event) => event.occurrence === occurrence && (ticks === -1 ? event.tick !== 0 : event.tick >= ticks)
  );
}

/**
 * Troca a duração de UMA ocorrência (fonte canônica e espelho). Se algum evento dessa ocorrência
 * ficaria fora do novo tempo, recusa com a lista — nunca desloca evento em silêncio.
 */
export function setOccurrenceDuration(def: AnimationDef, occurrence: string, raw: string, projectFps = 60): TimelineResult {
  const mugen = isMugenAnimation(def);
  const parsed = parseTicks(raw);
  if (!parsed.ok || (!mugen && parsed.value < 1)) {
    return { ok: false, message: mugen && !parsed.ok ? parsed.message : "Use uma duração inteira de 1 a 255 ticks." };
  }
  const ids = occurrenceIds(def);
  const index = ids.indexOf(occurrence);
  if (index < 0) return { ok: false, message: `Ocorrência '${occurrence}' não existe nesta animação.` };
  const outside = eventsOutsideDuration(def, occurrence, parsed.value);
  if (outside.length > 0) {
    return {
      ok: false,
      message: `${outside.length} evento(s) ficariam fora da ocorrência com ${parsed.value} ticks. Reposicione os eventos ou use "Ajustar eventos" de forma explícita.`,
      conflicts: outside.map((event) => event.id),
    };
  }
  const durations = occurrenceDurations(def, projectFps).map((d, i) => (i === index ? parsed.value : d));
  if (durations.length !== def.frames.length) {
    return { ok: false, message: "O número de durações precisa corresponder ao número de ocorrências." };
  }
  if (!mugen && durations.some((duration) => duration < 1 || duration > 255)) {
    return { ok: false, message: "Ajuste o FPS da animação para que as outras ocorrências fiquem entre 1 e 255 ticks." };
  }
  return {
    ok: true,
    def: {
      ...withOccurrenceIds(def),
      frame_durations: durations,
      ...(def.mugen_frames
        ? { mugen_frames: def.mugen_frames.map((f, i) => (i === index ? { ...f, duration: parsed.value } : f)) }
        : {}),
    },
  };
}

export function alignPoseSupport(
  def: AnimationDef,
  reference: { id: string; anchor: Transform },
  moving: { id: string; anchor: Transform },
  cell: { width: number; height: number },
): TimelineResult {
  const ids = occurrenceIds(def);
  if (reference.id === moving.id || !ids.includes(reference.id) || !ids.includes(moving.id)) {
    return { ok: false, message: "Escolha duas ocorrências diferentes da animação." };
  }
  const inCell = ({ x, y }: Transform) =>
    Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < cell.width && y < cell.height;
  if (!inCell(reference.anchor) || !inCell(moving.anchor)) {
    return { ok: false, message: "Marque os dois pontos com coordenadas inteiras dentro das células." };
  }
  const referenceOffset = def.pose_alignment?.[reference.id]?.offset ?? { x: 0, y: 0 };
  const offset = {
    x: reference.anchor.x + referenceOffset.x - moving.anchor.x,
    y: reference.anchor.y + referenceOffset.y - moving.anchor.y,
  };
  if (![offset.x, offset.y].every((pixel) => Number.isSafeInteger(pixel) && Math.abs(pixel) <= BOX_LIMIT)) {
    return { ok: false, message: `O deslocamento precisa ficar entre -${BOX_LIMIT} e ${BOX_LIMIT} px em cada eixo.` };
  }
  return {
    ok: true,
    def: {
      ...withOccurrenceIds(def),
      pose_alignment: {
        ...def.pose_alignment,
        [reference.id]: { anchor: { ...reference.anchor }, offset: { ...referenceOffset } },
        [moving.id]: { anchor: { ...moving.anchor }, offset },
      },
    },
  };
}

/** Retiming EXPLÍCITO: eventos fora da nova duração vão para o último tick válido. */
export function retimeEventsToFit(def: AnimationDef, occurrence: string, ticks: number): AnimationDef {
  const last = ticks === -1 ? 0 : Math.max(0, ticks - 1);
  return {
    ...def,
    frame_events: (def.frame_events ?? []).map((event) =>
      event.occurrence === occurrence && event.tick > last ? { ...event, tick: last } : event
    ),
  };
}

export function occurrenceSocket(def: AnimationDef, occurrence: string, name: string) {
  return def.pose_sockets?.[occurrence]?.find((socket) => socket.name === name)?.point;
}

/**
 * Move uma ocorrência para `toIndex`, levando junto imagem, duração, quadro MUGEN (caixas, eixo,
 * flags) e identidade. Eventos e caixas por ocorrência seguem a identidade.
 */
export function moveOccurrence(def: AnimationDef, occurrence: string, toIndex: number): TimelineResult {
  const ids = occurrenceIds(def);
  const from = ids.indexOf(occurrence);
  if (from < 0) return { ok: false, message: `Ocorrência '${occurrence}' não existe nesta animação.` };
  const to = Math.max(0, Math.min(def.frames.length - 1, Math.trunc(toIndex)));
  if (from === to) return { ok: true, def: withOccurrenceIds(def) };
  const order = def.frames.map((_, index) => index);
  order.splice(to, 0, ...order.splice(from, 1));
  const permute = <T,>(values: T[] | undefined) => (values ? order.map((index) => values[index]) : undefined);
  const next: AnimationDef = {
    ...def,
    frames: order.map((index) => def.frames[index]),
    occurrence_ids: order.map((index) => ids[index]),
    ...(def.loop_start !== undefined ? { loop_start: Math.max(0, order.indexOf(def.loop_start)) } : {}),
    ...(def.frame_durations || def.mugen_frames ? { frame_durations: permute(occurrenceDurations(def)) } : {}),
    ...(def.mugen_frames ? { mugen_frames: permute(def.mugen_frames) } : {}),
    // A fase viaja com a identidade da ocorrência. Slot novo não existe neste movimento.
    ...(def.occurrence_phases
      ? { occurrence_phases: order.map((index) => def.occurrence_phases?.[index] ?? "") }
      : {}),
  };
  return { ok: true, def: next };
}

/** Authoring keeps the selection, timing, and all pose links tied to an occurrence ID. */
export function editNativeOccurrence(def: AnimationDef, id: string, action: "duplicate" | "remove"): TimelineResult {
  const ids = occurrenceIds(def);
  const index = ids.indexOf(id);
  if (index < 0 || isMugenAnimation(def)) return { ok: false, message: "Esta ocorrência não pode ser alterada aqui." };
  if (action === "remove" && ids.length <= 1) return { ok: false, message: "A animação precisa de pelo menos um quadro." };
  if (action === "duplicate" && ids.length >= 255) return { ok: false, message: "A animação já tem 255 ocorrências." };

  const duplicate = action === "duplicate" ? `pose-${crypto.randomUUID()}` : null;
  const order = ids.map((_, position) => position);
  if (duplicate) order.splice(index + 1, 0, index);
  else order.splice(index, 1);
  const nextIds = order.map((oldIndex, position) => duplicate && position === index + 1 ? duplicate : ids[oldIndex]);
  const kept = new Set(nextIds);
  const frames = order.map((oldIndex) => def.frames[oldIndex]);
  const nextEvents = (def.frame_events ?? []).filter((event) => kept.has(event.occurrence));
  if (duplicate) {
    for (const event of def.frame_events ?? []) {
      if (event.occurrence === id) nextEvents.push({ ...event, id: newEventId(nextEvents), occurrence: duplicate });
    }
  }
  const mapPoseData = <T,>(data: Record<string, T>) => Object.fromEntries(
    nextIds.flatMap((nextId) => {
      const sourceId = nextId === duplicate ? id : nextId;
      return Object.prototype.hasOwnProperty.call(data, sourceId) ? [[nextId, data[sourceId]]] : [];
    }),
  );
  const loopIndex = def.loop_start === undefined ? -1 : nextIds.indexOf(ids[def.loop_start]);
  const durations = def.frame_durations;
  return {
    ok: true,
    def: {
      ...def,
      frames,
      occurrence_ids: nextIds,
      ...(def.loop_start !== undefined ? { loop_start: loopIndex >= 0 ? loopIndex : Math.min(index, nextIds.length - 1) } : {}),
      ...(durations ? { frame_durations: order.map((oldIndex) => durations[oldIndex]) } : {}),
      ...(def.occurrence_phases ? { occurrence_phases: order.map((oldIndex) => def.occurrence_phases?.[oldIndex] ?? "") } : {}),
      ...(def.frame_events ? { frame_events: nextEvents } : {}),
      ...(def.hitboxes ? { hitboxes: [
        ...def.hitboxes.filter((box) => box.occurrence_id ? kept.has(box.occurrence_id) : frames.includes(box.frame)),
        ...(duplicate ? def.hitboxes.filter((box) => box.occurrence_id === id).map((box) => ({ ...box, occurrence_id: duplicate })) : []),
      ] } : {}),
      ...(def.pose_alignment ? { pose_alignment: mapPoseData(def.pose_alignment) } : {}),
      ...(def.pose_sockets ? { pose_sockets: mapPoseData(def.pose_sockets) } : {}),
      ...(def.pose_code_drafts ? { pose_code_drafts: Object.fromEntries(Object.entries(def.pose_code_drafts).filter(([key]) => kept.has(key))) } : {}),
    },
  };
}

let eventCounter = 0;

export function newEventId(existing: FrameEvent[]): string {
  const used = new Set(existing.map((event) => event.id));
  let id: string;
  do {
    eventCounter += 1;
    id = `ev${Date.now().toString(36)}${eventCounter}`;
  } while (used.has(id));
  return id;
}

export function addSoundEvent(
  def: AnimationDef,
  occurrence: string,
  tick: number,
  sound: string,
  projectFps = 60,
): TimelineResult {
  const index = occurrenceIds(def).indexOf(occurrence);
  if (index < 0) return { ok: false, message: `Ocorrência '${occurrence}' não existe nesta animação.` };
  if (!sound.trim()) return { ok: false, message: "Escolha um som do Audio da entidade." };
  const ticks = occurrenceDurations(def, projectFps)[index];
  if (ticks === 0) return { ok: false, message: "Defina uma duração positiva para disparar o som nesta ocorrência." };
  if (!Number.isInteger(tick) || tick < 0 || (ticks === -1 ? tick !== 0 : tick >= ticks)) {
    return {
      ok: false,
      message:
        ticks === -1
          ? "Ocorrência parada (-1): o evento só pode ficar no tick 0."
          : `Tick ${tick} fora da ocorrência: use 0 a ${ticks - 1}.`,
    };
  }
  const events = def.frame_events ?? [];
  const event: FrameEvent = {
    id: newEventId(events),
    occurrence,
    tick,
    kind: "sound",
    sound: sound.trim(),
    origin: "authored",
  };
  return { ok: true, def: { ...withOccurrenceIds(def), frame_events: [...events, event] } };
}

/** Remove um evento. Grava lista vazia (não apaga a chave): o store mescla patches em profundidade. */
export function removeEvent(def: AnimationDef, eventId: string): AnimationDef {
  return { ...def, frame_events: (def.frame_events ?? []).filter((event) => event.id !== eventId) };
}

/** Ticks totais da primeira passagem (null quando há quadro parado). */
export function totalTicks(def: AnimationDef, projectFps = 60): number | null {
  const durations = occurrenceDurations(def, projectFps);
  return durations.some((duration) => duration <= 0) ? null : durations.reduce((sum, value) => sum + value, 0);
}

// ── Caixas por ocorrência (Experimental) ──────────────────────────────────────
// clsn1 = ataque (hit), clsn2 = corpo (hurt). Editar marca a ocorrência como autoral (`clsn_edited`);
// a ROM usa exatamente estas caixas no teste de acerto do golpe autoral.

export type BoxKind = "clsn1" | "clsn2";
export const BOX_LIMIT = 511;

function nativeBoxKind(kind: BoxKind): SpriteAnimationHitbox["kind"] {
  return kind === "clsn1" ? "attack" : "hurt";
}

export function occurrenceBoxes(def: AnimationDef, occurrence: string, kind: BoxKind): MugenCollisionBox[] {
  if (def.mugen_frames) {
    const index = occurrenceIds(def).indexOf(occurrence);
    return def.mugen_frames[index]?.[kind] ?? [];
  }
  return (def.hitboxes ?? [])
    .filter((box) => box.occurrence_id === occurrence && box.kind === nativeBoxKind(kind))
    .map(({ x, y, width, height }) => ({ x1: x, y1: y, x2: x + width, y2: y + height }));
}

function normalizeBox(box: MugenCollisionBox): MugenCollisionBox {
  return {
    x1: Math.min(box.x1, box.x2),
    y1: Math.min(box.y1, box.y2),
    x2: Math.max(box.x1, box.x2),
    y2: Math.max(box.y1, box.y2),
  };
}

function boxProblem(box: MugenCollisionBox): string | null {
  const values = [box.x1, box.y1, box.x2, box.y2];
  if (!values.every((v) => Number.isInteger(v))) return "Use pixels inteiros.";
  if (!values.every((v) => v >= -BOX_LIMIT && v <= BOX_LIMIT)) return `Cada canto fica entre -${BOX_LIMIT} e ${BOX_LIMIT} px do eixo.`;
  const n = normalizeBox(box);
  if (n.x2 - n.x1 < 1 || n.y2 - n.y1 < 1) return "A caixa precisa de largura e altura de pelo menos 1 px.";
  return null;
}

function withBoxes(def: AnimationDef, occurrence: string, kind: BoxKind, change: (boxes: MugenCollisionBox[]) => MugenCollisionBox[] | string): TimelineResult {
  const index = occurrenceIds(def).indexOf(occurrence);
  if (index < 0) return { ok: false, message: `Ocorrência '${occurrence}' não existe nesta animação.` };
  const next = change([...occurrenceBoxes(def, occurrence, kind)]);
  if (typeof next === "string") return { ok: false, message: next };
  if (!def.mugen_frames) {
    const boxKind = nativeBoxKind(kind);
    const other = (def.hitboxes ?? []).filter((box) => box.occurrence_id !== occurrence || box.kind !== boxKind);
    const scoped = next.map(({ x1, y1, x2, y2 }) => ({
      frame: def.frames[index], occurrence_id: occurrence, kind: boxKind,
      x: x1, y: y1, width: x2 - x1, height: y2 - y1,
    }));
    return { ok: true, def: { ...withOccurrenceIds(def), hitboxes: [...other, ...scoped] } };
  }
  if (!def.mugen_frames[index]) return { ok: false, message: "Quadro AIR ausente nesta ocorrência." };
  return {
    ok: true,
    def: {
      ...withOccurrenceIds(def),
      mugen_frames: def.mugen_frames.map((f, i) => (i === index ? { ...f, [kind]: next, clsn_edited: true } : f)),
    },
  };
}

export function setOccurrenceBox(def: AnimationDef, occurrence: string, kind: BoxKind, boxIndex: number, box: MugenCollisionBox): TimelineResult {
  const problem = boxProblem(box);
  if (problem) return { ok: false, message: problem };
  return withBoxes(def, occurrence, kind, (boxes) => {
    if (boxIndex < 0 || boxIndex >= boxes.length) return "Caixa inexistente nesta ocorrência.";
    boxes[boxIndex] = normalizeBox(box);
    return boxes;
  });
}

export function addOccurrenceBox(def: AnimationDef, occurrence: string, kind: BoxKind, box: MugenCollisionBox): TimelineResult {
  const problem = boxProblem(box);
  if (problem) return { ok: false, message: problem };
  return withBoxes(def, occurrence, kind, (boxes) => (boxes.length >= 8 ? "No máximo 8 caixas de cada tipo por quadro." : [...boxes, normalizeBox(box)]));
}

export function removeOccurrenceBox(def: AnimationDef, occurrence: string, kind: BoxKind, boxIndex: number): TimelineResult {
  return withBoxes(def, occurrence, kind, (boxes) => {
    if (boxIndex < 0 || boxIndex >= boxes.length) return "Caixa inexistente nesta ocorrência.";
    boxes.splice(boxIndex, 1);
    return boxes;
  });
}

export function moveBoxBy(box: MugenCollisionBox, dx: number, dy: number): MugenCollisionBox {
  return { x1: box.x1 + dx, y1: box.y1 + dy, x2: box.x2 + dx, y2: box.y2 + dy };
}

// ── Frame data (Experimental, FRAME01–FRAME06) ────────────────────────────────
// A ocorrência continua medindo ticks da taxa de execução do projeto.

export const COMBAT_PHASES = ["startup", "active", "recovery"] as const;
export type CombatPhase = (typeof COMBAT_PHASES)[number];

const PHASE_NAMES = new Set<string>(["", ...COMBAT_PHASES]);

/** Slots efetivos. Sem o campo, cada ocorrência fica sem fase e a emissão antiga se mantém. */
export function occurrencePhases(def: AnimationDef): string[] {
  const phases = def.occurrence_phases;
  if (!phases) return def.frames.map(() => "");
  return def.frames.map((_, index) => phases[index] ?? "");
}

/** Há fase atribuída: a caixa de ataque só vale no Active. */
export function phaseInUse(def: AnimationDef): boolean {
  return (def.occurrence_phases ?? []).some((phase) => phase !== "");
}

export function assignPhases(def: AnimationDef, ids: readonly string[], phase: CombatPhase | ""): TimelineResult {
  if (phase !== "" && !COMBAT_PHASES.includes(phase)) {
    return { ok: false, message: "Fase desconhecida. Use startup, active ou recovery." };
  }
  const occurrence = occurrenceIds(def);
  if (ids.length === 0 || ids.some((id) => !occurrence.includes(id))) {
    return { ok: false, message: "Uma das ocorrências selecionadas não existe nesta animação." };
  }
  const next = occurrencePhases(def);
  for (const id of ids) next[occurrence.indexOf(id)] = phase;
  // Todos vazios: apaga o campo para o projeto antigo continuar a emitir o ataque.
  const stored = next.every((slot) => slot === "") ? undefined : next;
  const migrated = withOccurrenceIds(def);
  if (stored) return { ok: true, def: { ...migrated, occurrence_phases: stored } };
  const cleared = { ...migrated };
  delete cleared.occurrence_phases;
  return { ok: true, def: cleared };
}

export function phaseSummary(def: AnimationDef, projectFps = 60) {
  const durations = occurrenceDurations(def, projectFps);
  const ticks = { startup: 0, active: 0, recovery: 0 };
  const counts = { startup: 0, active: 0, recovery: 0 };
  occurrencePhases(def).forEach((phase, index) => {
    if (phase === "startup" || phase === "active" || phase === "recovery") {
      counts[phase] += 1;
      const value = durations[index] ?? 0;
      if (value > 0) ticks[phase] += value;
    }
  });
  const ms = (value: number) => Math.round((value * 1000) / projectFps);
  return {
    ...ticks,
    counts,
    startupMs: ms(ticks.startup),
    activeMs: ms(ticks.active),
    recoveryMs: ms(ticks.recovery),
  };
}

export function setAnimationBaseFps(def: AnimationDef, raw: string, projectFps: number, uniform = false): TimelineResult {
  if (isMugenAnimation(def)) return { ok: false, message: "A duração de animações AIR é editada por ocorrência." };
  const fps = Number(raw);
  if (!Number.isInteger(fps) || fps < 1 || fps > projectFps) {
    return { ok: false, message: `Use um FPS inteiro de 1 a ${projectFps}.` };
  }
  // Once edited in Animar, even a legacy idle must survive a subsequent atlas save.
  const updated = { ...withOccurrenceIds(def), fps };
  if (!uniform && def.frame_durations) return { ok: true, def: updated };
  const base = occurrenceDurations({ ...def, fps, frame_durations: undefined }, projectFps)[0];
  const conflicts = (def.frame_events ?? []).filter((event) => event.tick >= base);
  if (conflicts.length > 0) {
    return { ok: false, message: "Reposicione os eventos que ficariam fora do novo tempo antes de alterar o FPS." };
  }
  return { ok: true, def: uniform ? { ...updated, frame_durations: def.frames.map(() => base) } : updated };
}

/** `Nq · fps` a partir da soma dos ticks. Quadro parado (-1) mostra "parado". */
export function describeAnimationRate(def: AnimationDef, projectFps = 60): string {
  const count = def.frames.length;
  const durations = occurrenceDurations(def, projectFps);
  if (durations.some((ticks) => ticks < 0)) return `${count}q · parado`;
  const sum = durations.reduce((total, ticks) => total + Math.max(0, ticks), 0);
  if (sum <= 0 || projectFps <= 0) return `${count}q`;
  const fps = (projectFps * count) / sum;
  const label = Number.isInteger(fps) ? String(fps) : fps.toFixed(1).replace(/\.0$/, "");
  return `${count}q · ${label} fps`;
}

/**
 * Distância da base da arte ao chão. Um valor positivo indica que a pose está acima dele.
 * A altura da célula é a referência quando o chamador não dispõe dos pixels.
 */
export function groundGapPx(def: AnimationDef, occurrence: string, pivotY: number, frameHeight: number, visibleBase = frameHeight): number | null {
  const index = occurrenceIds(def).indexOf(occurrence);
  if (index < 0) return null;
  const offsetY = def.pose_alignment?.[occurrence]?.offset.y ?? 0;
  return pivotY - visibleBase - offsetY;
}

/** Encaixa a base no pivô, preservando o deslocamento horizontal. */
export function snapBasesToPivot(def: AnimationDef, ids: readonly string[], pivotY: number, frameHeight: number, visibleBase?: (id: string) => number | null): TimelineResult {
  const known = occurrenceIds(def);
  if (ids.length === 0 || ids.some((id) => !known.includes(id))) {
    return { ok: false, message: "Uma das ocorrências selecionadas não existe nesta animação." };
  }
  const poseAlignment = { ...def.pose_alignment };
  for (const id of ids) {
    const base = visibleBase ? visibleBase(id) : frameHeight;
    if (base === null) return { ok: false, message: "O quadro precisa ter pixels visíveis para encaixar no chão. Use o alinhamento manual." };
    const current = poseAlignment[id];
    const anchor = current?.anchor ?? { x: 0, y: Math.max(0, base - 1) };
    const offset = { x: current?.offset.x ?? 0, y: pivotY - base };
    if (![offset.x, offset.y, anchor.x, anchor.y].every((pixel) => Number.isSafeInteger(pixel) && Math.abs(pixel) <= BOX_LIMIT)) {
      return { ok: false, message: `O deslocamento precisa ficar entre -${BOX_LIMIT} e ${BOX_LIMIT} px em cada eixo.` };
    }
    poseAlignment[id] = { anchor, offset };
  }
  return { ok: true, def: { ...withOccurrenceIds(def), pose_alignment: poseAlignment } };
}

/** Um deslocamento para várias ocorrências. Uma chamada, um desfazer. */
export function nudgeOccurrenceOffsets(def: AnimationDef, ids: readonly string[], dx: number, dy: number): TimelineResult {
  if (!Number.isInteger(dx) || !Number.isInteger(dy)) return { ok: false, message: "Use deslocamentos inteiros em pixels." };
  const known = occurrenceIds(def);
  if (ids.length === 0 || ids.some((id) => !known.includes(id))) {
    return { ok: false, message: "Uma das ocorrências selecionadas não existe nesta animação." };
  }
  const poseAlignment = { ...def.pose_alignment };
  for (const id of ids) {
    const current = poseAlignment[id];
    const anchor = current?.anchor ?? { x: 0, y: 0 };
    const offset = { x: (current?.offset.x ?? 0) + dx, y: (current?.offset.y ?? 0) + dy };
    if (![offset.x, offset.y].every((pixel) => Number.isSafeInteger(pixel) && Math.abs(pixel) <= BOX_LIMIT)) {
      return { ok: false, message: `O deslocamento precisa ficar entre -${BOX_LIMIT} e ${BOX_LIMIT} px em cada eixo.` };
    }
    poseAlignment[id] = { anchor, offset };
  }
  return { ok: true, def: { ...withOccurrenceIds(def), pose_alignment: poseAlignment } };
}

/** Falha fechada: se uma ocorrência recusar a duração, nenhuma do lote é gravada. */
export function setOccurrencesDuration(def: AnimationDef, ids: readonly string[], raw: string, projectFps = 60): TimelineResult {
  if (ids.length === 0) return { ok: false, message: "Selecione ao menos uma ocorrência." };
  let next = def;
  for (const id of ids) {
    const result = setOccurrenceDuration(next, id, raw, projectFps);
    if (!result.ok) return result;
    next = result.def;
  }
  return { ok: true, def: next };
}

/** Troca a célula da folha desta ocorrência. Índice já importado, não geração de imagem. */
export function replaceOccurrenceImage(def: AnimationDef, occurrence: string, image: number, sheetFrames?: number): TimelineResult {
  if (!Number.isInteger(image) || image < 0 || image > 4095) {
    return { ok: false, message: "A célula precisa ser um índice inteiro de 0 a 4095." };
  }
  if (sheetFrames !== undefined && image >= sheetFrames) return { ok: false, message: "Esta célula está fora da folha." };
  const index = occurrenceIds(def).indexOf(occurrence);
  if (index < 0) return { ok: false, message: `Ocorrência '${occurrence}' não existe nesta animação.` };
  return {
    ok: true,
    def: {
      ...withOccurrenceIds(def),
      frames: def.frames.map((frame, position) => (position === index ? image : frame)),
      ...(def.hitboxes ? { hitboxes: def.hitboxes.map((box) => box.occurrence_id === occurrence ? { ...box, frame: image } : box) } : {}),
    },
  };
}

export function setAerial(def: AnimationDef, aerial: boolean): AnimationDef {
  if (aerial) return { ...def, aerial: true };
  const next = { ...def };
  delete next.aerial;
  return next;
}

export interface FrameDiagnostic {
  code: string;
  message: string;
}

/** Avisos antes de gravar. Não altera a animação. */
export function frameDataDiagnostics(
  def: AnimationDef,
  options: { pivotY: number; frameHeight: number; sheetFrames?: number; visibleBase?: (image: number) => number | null },
): FrameDiagnostic[] {
  const messages: FrameDiagnostic[] = [];
  const phases = def.occurrence_phases;
  if (phases && phases.length !== def.frames.length) {
    messages.push({
      code: "phase-length",
      message: `Fases (${phases.length}) e ocorrências (${def.frames.length}) com tamanhos diferentes.`,
    });
  }
  (phases ?? []).forEach((phase, index) => {
    if (!PHASE_NAMES.has(phase)) {
      messages.push({ code: "phase-name", message: `Ocorrência ${index + 1} tem fase desconhecida “${phase}”.` });
    }
  });
  const slots = occurrencePhases(def);
  const ids = occurrenceIds(def);
  const hasAttack = ids.some((id) => occurrenceBoxes(def, id, "clsn1").length > 0);
  const hasPhase = slots.some((phase) => phase !== "");
  const combat = hasAttack || hasPhase || slots.includes("active");
  if (combat && !slots.includes("active")) {
    messages.push({ code: "attack-without-active", message: "Ataque sem quadro Active." });
  }
  slots.forEach((phase, index) => {
    if (phase === "active" && occurrenceBoxes(def, ids[index], "clsn1").length === 0) {
      messages.push({ code: "active-without-hitbox", message: `Ocorrência ${index + 1} está Active e não tem hitbox.` });
    }
  });
  if (!def.aerial) {
    ids.forEach((id, index) => {
      const base = options.visibleBase ? options.visibleBase(def.frames[index]) : options.frameHeight;
      const gap = base === null ? null : groundGapPx(def, id, options.pivotY, options.frameHeight, base);
      if (gap !== null && gap > 0) {
        messages.push({ code: "float", message: `Ocorrência ${index + 1} flutua ${gap} px acima do chão.` });
      }
    });
  }
  for (let index = 1; index < ids.length; index += 1) {
    const previous = def.pose_alignment?.[ids[index - 1]]?.offset ?? { x: 0, y: 0 };
    const next = def.pose_alignment?.[ids[index]]?.offset ?? { x: 0, y: 0 };
    const jump = Math.hypot(next.x - previous.x, next.y - previous.y);
    if (jump > 8) {
      messages.push({
        code: "pivot-jump",
        message: `O pivô salta ${Math.round(jump)} px entre as ocorrências ${index} e ${index + 1}.`,
      });
    }
  }
  if (options.sheetFrames !== undefined) {
    def.frames.forEach((frame, index) => {
      if (!Number.isInteger(frame) || frame < 0 || frame >= options.sheetFrames!) {
        messages.push({
          code: "sheet",
          message: `Ocorrência ${index + 1} aponta para a célula ${frame}, fora da folha (${options.sheetFrames} células).`,
        });
      }
    });
  }
  return messages;
}
