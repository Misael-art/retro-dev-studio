import { describe, expect, it } from "vitest";

import { sfxActionFromPath } from "./audioImport";
import type { AnimationDef } from "./ipc/sceneService";
import {
  unavailableAnimationReason,
  addSoundEvent,
  addOccurrenceBox,
  alignPoseSupport,
  assignPhases,
  describeAnimationRate,
  describeOccurrences,
  editNativeOccurrence,
  frameDataDiagnostics,
  groundGapPx,
  moveOccurrence,
  nudgeOccurrenceOffsets,
  occurrencePhases,
  phaseSummary,
  replaceOccurrenceImage,
  setOccurrencesDuration,
  setAnimationBaseFps,
  snapBasesToPivot,
  occurrenceBoxes,
  occurrenceIds,
  removeEvent,
  retimeEventsToFit,
  setOccurrenceDuration,
  totalTicks,
  withOccurrenceIds,
} from "./characterTimeline";

/** Forma do Ken action 200: 200,1 (2) / 200,2 com Clsn1 (2) / 200,1 (2). */
function kenLike(): AnimationDef {
  const frame = (image: number, attack: boolean) => ({
    group: 200,
    image,
    axis: { x: 2, y: 2 },
    duration: 2,
    flags: [],
    clsn1: attack ? [{ x1: 18, y1: -68, x2: 68, y2: -83 }] : [],
    clsn2: [{ x1: -24, y1: 1, x2: 24, y2: -89 }],
  });
  return {
    frames: [1, 2, 1],
    fps: 30,
    loop: true,
    frame_durations: [2, 2, 2],
    mugen_frames: [frame(1, false), frame(2, true), frame(1, false)],
    occurrence_ids: ["o1", "o2", "o3"],
  };
}

describe("characterTimeline", () => {
  it("retimes an authored occurrence without migrating the art or duplicating the repeated image", () => {
    const original: AnimationDef = { frames: [0, 1, 2, 1], fps: 16, loop: true };
    expect(describeOccurrences(original, 50).map(({ ticks }) => ticks)).toEqual([3, 3, 3, 3]);
    const edited = setOccurrenceDuration(original, "o2", "6", 50);
    expect(edited.ok && edited.def.frame_durations).toEqual([3, 6, 3, 3]);
    expect(edited.ok && edited.def.occurrence_ids).toEqual(["o1", "o2", "o3", "o4"]);
    expect(original.frame_durations).toBeUndefined();
    expect(setOccurrenceDuration(original, "o2", "-1", 50).ok).toBe(false);
  });

  it("aligns the marked foot without shifting the other use of that image", () => {
    const original: AnimationDef = { frames: [0, 1, 2, 1], fps: 12, loop: true };
    const edited = alignPoseSupport(original, { id: "o1", anchor: { x: 14, y: 27 } },
      { id: "o2", anchor: { x: 13, y: 26 } }, { width: 32, height: 32 });
    expect(edited.ok && edited.def.pose_alignment).toEqual({
      o1: { anchor: { x: 14, y: 27 }, offset: { x: 0, y: 0 } },
      o2: { anchor: { x: 13, y: 26 }, offset: { x: 1, y: 1 } },
    });
    expect(original.pose_alignment).toBeUndefined();
    expect(alignPoseSupport(original, { id: "o1", anchor: { x: 32, y: 27 } },
      { id: "o2", anchor: { x: 13, y: 26 } }, { width: 32, height: 32 }).ok).toBe(false);
  });

  it("binds a sound to a native occurrence with the project's tick rate", () => {
    const def: AnimationDef = { frames: [4, 4], fps: 16, loop: true };
    const result = addSoundEvent(def, "o2", 2, "passo", 50);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(describeOccurrences(result.def, 50).map((occ) => occ.events.length)).toEqual([0, 1]);
    expect(setOccurrenceDuration(result.def, "o2", "2", 50).ok).toBe(false);
    expect(addSoundEvent(def, "o2", 3, "passo", 50).ok).toBe(false);
    expect(addSoundEvent({ ...def, fps: 0 }, "o2", 0, "passo", 50).ok).toBe(false);
  });

  it("keeps native boxes tied to the occurrence even after reordering a repeated image", () => {
    const imageBox = { frame: 13, kind: "attack" as const, x: 1, y: 2, width: 2, height: 3 };
    const def: AnimationDef = { frames: [13, 5, 13], fps: 12, loop: true, hitboxes: [imageBox] };
    const box = { x1: 8, y1: 3, x2: 18, y2: 19 };
    const added = addOccurrenceBox(def, "o3", "clsn1", box);
    if (!added.ok) throw new Error(added.message);
    const moved = moveOccurrence(added.def, "o3", 0);
    if (!moved.ok) throw new Error(moved.message);
    expect(occurrenceBoxes(moved.def, "o3", "clsn1")).toEqual([box]);
    expect(occurrenceBoxes(moved.def, "o1", "clsn1")).toEqual([]);
    expect(moved.def.hitboxes).toContainEqual(imageBox);
    expect(describeOccurrences(moved.def).map((occ) => occ.attackBoxes)).toEqual([1, 0, 0]);
  });

  it("describes occurrences with source, boxes and start ticks", () => {
    const occ = describeOccurrences(kenLike());
    expect(occ.map((o) => [o.id, o.image, o.startTick, o.attackBoxes])).toEqual([
      ["o1", 1, 0, 0],
      ["o2", 2, 2, 1],
      ["o3", 1, 4, 0],
    ]);
    expect(totalTicks(kenLike())).toBe(6);
  });

  it("legacy animation derives ids without writing until migrated", () => {
    const legacy = { ...kenLike() };
    delete legacy.occurrence_ids;
    expect(occurrenceIds(legacy)).toEqual(["o1", "o2", "o3"]);
    expect(legacy.occurrence_ids).toBeUndefined();
    expect(withOccurrenceIds(legacy).occurrence_ids).toEqual(["o1", "o2", "o3"]);
  });

  it("edits only one occurrence even when another reuses the same image", () => {
    const result = setOccurrenceDuration(kenLike(), "o3", "9");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.def.frame_durations).toEqual([2, 2, 9]);
    expect(result.def.mugen_frames?.map((f) => f.duration)).toEqual([2, 2, 9]);
  });

  it("refuses invalid durations without touching the animation", () => {
    for (const raw of ["0", "-2", "x", "", "256"]) {
      expect(setOccurrenceDuration(kenLike(), "o1", raw).ok).toBe(false);
    }
    expect(setOccurrenceDuration(kenLike(), "nope", "3").ok).toBe(false);
  });

  it("reorder keeps duration, boxes and events with the occurrence identity", () => {
    let def = kenLike();
    const durationEdit = setOccurrenceDuration(def, "o3", "7");
    if (!durationEdit.ok) throw new Error(durationEdit.message);
    const withEvent = addSoundEvent(durationEdit.def, "o3", 5, "hit");
    if (!withEvent.ok) throw new Error(withEvent.message);
    def = withEvent.def;
    const moved = moveOccurrence(def, "o3", 0);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.def.occurrence_ids).toEqual(["o3", "o1", "o2"]);
    expect(moved.def.frames).toEqual([1, 1, 2]);
    expect(moved.def.frame_durations).toEqual([7, 2, 2]);
    expect(moved.def.mugen_frames?.map((f) => f.clsn1?.length)).toEqual([0, 0, 1]);
    // O evento continua na mesma ocorrência (agora na posição 0), não na imagem 1 da posição 1.
    expect(describeOccurrences(moved.def)[0].events.map((e) => e.tick)).toEqual([5]);
    expect(describeOccurrences(moved.def)[1].events).toEqual([]);
  });

  it("shortening an occurrence with an event is diagnosed, never shifted; retiming is explicit", () => {
    const withEvent = addSoundEvent(kenLike(), "o2", 1, "hit");
    if (!withEvent.ok) throw new Error(withEvent.message);
    const shortened = setOccurrenceDuration(withEvent.def, "o2", "1");
    expect(shortened.ok).toBe(false);
    if (shortened.ok) return;
    expect(shortened.conflicts).toHaveLength(1);
    const retimed = retimeEventsToFit(withEvent.def, "o2", 1);
    expect(retimed.frame_events?.[0].tick).toBe(0);
    expect(setOccurrenceDuration(retimed, "o2", "1").ok).toBe(true);
  });

  it("validates event placement and removes events", () => {
    expect(addSoundEvent(kenLike(), "o1", 2, "hit").ok).toBe(false);
    expect(addSoundEvent(kenLike(), "o1", 0, " ").ok).toBe(false);
    const hold = setOccurrenceDuration(kenLike(), "o3", "-1");
    if (!hold.ok) throw new Error(hold.message);
    expect(addSoundEvent(hold.def, "o3", 1, "hit").ok).toBe(false);
    const ok = addSoundEvent(hold.def, "o3", 0, "hit");
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const event = ok.def.frame_events![0];
    expect(event).toMatchObject({ occurrence: "o3", tick: 0, kind: "sound", origin: "authored" });
    expect(removeEvent(ok.def, event.id).frame_events).toEqual([]);
  });

  it("keeps combat phases with the occurrence and derives milliseconds from 1/60 s", () => {
    const assigned = assignPhases(kenLike(), ["o2"], "active");
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    expect(assigned.def.occurrence_phases).toEqual(["", "active", ""]);
    const moved = moveOccurrence(assigned.def, "o2", 0);
    expect(moved.ok && moved.def.occurrence_phases).toEqual(["active", "", ""]);
    expect(phaseSummary(assigned.def).activeMs).toBe(Math.round((2 * 1000) / 60));
    expect(describeAnimationRate(kenLike(), 60)).toBe("3q · 30 fps");
    const cleared = assignPhases(assigned.def, ["o2"], "");
    expect(cleared.ok && cleared.def.occurrence_phases).toBeUndefined();
  });

  it("counts poses separately and measures elapsed combat time at the project rate", () => {
    const original: AnimationDef = {
      frames: [0, 1, 2], fps: 12, loop: false, frame_durations: [5, 3, 2],
      occurrence_phases: ["startup", "active", "recovery"],
    };
    expect(phaseSummary(original, 50)).toMatchObject({
      counts: { startup: 1, active: 1, recovery: 1 }, active: 3, activeMs: 60,
    });
    expect(setAnimationBaseFps(original, "25", 50)).toMatchObject({ def: { fps: 25, frame_durations: [5, 3, 2] } });
    expect(setAnimationBaseFps(original, "25", 50, true)).toMatchObject({ def: { frame_durations: [2, 2, 2] } });
    const withSound = addSoundEvent(original, "o1", 4, "hit", 50);
    if (!withSound.ok) throw new Error(withSound.message);
    expect(setAnimationBaseFps(withSound.def, "25", 50, true).ok).toBe(false);
  });

  it("duplicates a native pose with separate links and cleans them up on removal", () => {
    const def: AnimationDef = {
      frames: [0, 1], fps: 12, loop: true, loop_start: 1, frame_durations: [5, 3],
      occurrence_phases: ["startup", "active"],
      pose_alignment: { o2: { anchor: { x: 8, y: 19 }, offset: { x: 0, y: 2 } } },
      hitboxes: [{ occurrence_id: "o2", frame: 1, kind: "attack", x: 1, y: 2, width: 3, height: 4 }],
      frame_events: [{ id: "hit-event", occurrence: "o2", tick: 2, kind: "sound", sound: "hit" }],
    };
    const duplicated = editNativeOccurrence(def, "o2", "duplicate");
    if (!duplicated.ok) throw new Error(duplicated.message);
    const clone = occurrenceIds(duplicated.def)[2];
    expect(clone).not.toBe("o2");
    expect(duplicated.def).toMatchObject({
      frames: [0, 1, 1], frame_durations: [5, 3, 3], occurrence_phases: ["startup", "active", "active"],
      pose_alignment: { [clone]: def.pose_alignment!.o2 },
    });
    expect(duplicated.def.hitboxes?.[1].occurrence_id).toBe(clone);
    expect(duplicated.def.frame_events?.[1]).toMatchObject({ occurrence: clone, tick: 2 });
    expect(duplicated.def.frame_events?.[1].id).not.toBe("hit-event");
    const removed = editNativeOccurrence(duplicated.def, "o2", "remove");
    if (!removed.ok) throw new Error(removed.message);
    expect(occurrenceIds(removed.def)).toEqual(["o1", clone]);
    expect(removed.def.frame_events).toHaveLength(1);
    expect(removed.def.hitboxes).toHaveLength(1);
    expect(removed.def.pose_alignment?.o2).toBeUndefined();
    expect(removed.def.loop_start).toBe(1);
  });

  it("snaps the cell base onto the pivot and warns when the base floats", () => {
    const def: AnimationDef = { frames: [0, 1], fps: 60, loop: false, occurrence_ids: ["o1", "o2"] };
    expect(groundGapPx(def, "o1", 32, 32)).toBe(0);
    expect(groundGapPx({ ...def, pose_alignment: { o1: { anchor: { x: 0, y: 31 }, offset: { x: 0, y: -4 } } } }, "o1", 32, 32)).toBe(4);
    const snapped = snapBasesToPivot(def, ["o1"], 0, 32);
    expect(snapped.ok && snapped.def.pose_alignment?.o1.offset).toEqual({ x: 0, y: -32 });
    const visible = snapBasesToPivot(def, ["o1"], 26, 32, () => 21);
    expect(visible.ok && groundGapPx(visible.def, "o1", 26, 32, 21)).toBe(0);
    expect(snapBasesToPivot(def, ["o1", "o2"], 26, 32, (id) => id === "o1" ? 21 : null).ok).toBe(false);
    const floating = frameDataDiagnostics(def, { pivotY: 32, frameHeight: 32 });
    expect(floating.some((item) => item.code === "float")).toBe(false);
    const lifted = frameDataDiagnostics({
      ...def,
      pose_alignment: { o2: { anchor: { x: 0, y: 31 }, offset: { x: 0, y: -8 } } },
    }, { pivotY: 32, frameHeight: 32 });
    expect(lifted.some((item) => item.message.includes("flutua 8 px"))).toBe(true);
    const aerial = frameDataDiagnostics({ ...def, aerial: true, pose_alignment: { o2: { anchor: { x: 0, y: 31 }, offset: { x: 0, y: -8 } } } }, { pivotY: 32, frameHeight: 32 });
    expect(aerial.some((item) => item.code === "float")).toBe(false);
  });

  it("diagnoses combat phases, pivot jumps and sheet cells without writing the animation", () => {
    const attack = assignPhases(kenLike(), ["o1"], "startup");
    if (!attack.ok) throw new Error(attack.message);
    expect(frameDataDiagnostics(attack.def, { pivotY: 0, frameHeight: 1 }).map((item) => item.code)).toContain("attack-without-active");
    const active = assignPhases(attack.def, ["o1"], "active");
    if (!active.ok) throw new Error(active.message);
    expect(frameDataDiagnostics(active.def, { pivotY: 104, frameHeight: 112 }).some((item) => item.code === "active-without-hitbox")).toBe(true);
    const jumped = nudgeOccurrenceOffsets(kenLike(), ["o2"], 0, 12);
    if (!jumped.ok) throw new Error(jumped.message);
    expect(frameDataDiagnostics(jumped.def, { pivotY: 0, frameHeight: 1 }).some((item) => item.code === "pivot-jump")).toBe(true);
    expect(frameDataDiagnostics(kenLike(), { pivotY: 0, frameHeight: 1 }).some((item) => item.code === "pivot-jump")).toBe(false);
    const outside = frameDataDiagnostics({ frames: [9], fps: 60, loop: false }, { pivotY: 0, frameHeight: 8, sheetFrames: 4 });
    expect(outside.some((item) => item.code === "sheet")).toBe(true);
    const batch = setOccurrencesDuration(kenLike(), ["o1", "o3"], "4");
    expect(batch.ok && batch.def.frame_durations).toEqual([4, 2, 4]);
    expect(setOccurrencesDuration(kenLike(), ["o1", "nope"], "4").ok).toBe(false);
    expect(kenLike().frame_durations).toEqual([2, 2, 2]);
    const swapped = replaceOccurrenceImage(kenLike(), "o1", 7);
    expect(swapped.ok && swapped.def.frames).toEqual([7, 2, 1]);
    expect(replaceOccurrenceImage(kenLike(), "o1", 4096).ok).toBe(false);
    expect(occurrencePhases({ frames: [0], fps: 1, loop: false })).toEqual([""]);
  });
});

describe("occurrence boxes", () => {
  it("edits one occurrence's attack box without touching the other occurrence of the same image", async () => {
    const { setOccurrenceBox, addOccurrenceBox, removeOccurrenceBox } = await import("./characterTimeline");
    const def = kenLike();
    const moved = setOccurrenceBox(def, "o2", "clsn1", 0, { x1: 220, y1: -83, x2: 270, y2: -68 });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.def.mugen_frames?.[1].clsn1).toEqual([{ x1: 220, y1: -83, x2: 270, y2: -68 }]);
    expect(moved.def.mugen_frames?.[1].clsn_edited).toBe(true);
    expect(moved.def.mugen_frames?.[0].clsn_edited).toBeUndefined();
    const added = addOccurrenceBox(def, "o3", "clsn1", { x1: 10, y1: -20, x2: 0, y2: -40 });
    expect(added.ok && added.def.mugen_frames?.[2].clsn1).toEqual([{ x1: 0, y1: -40, x2: 10, y2: -20 }]);
    expect(added.ok && added.def.mugen_frames?.[0].clsn1).toEqual([]);
    const removed = removeOccurrenceBox(def, "o2", "clsn1", 0);
    expect(removed.ok && removed.def.mugen_frames?.[1].clsn1).toEqual([]);
  });

  it("refuses degenerate, fractional, out-of-range or missing boxes", async () => {
    const { setOccurrenceBox } = await import("./characterTimeline");
    expect(setOccurrenceBox(kenLike(), "o2", "clsn1", 0, { x1: 5, y1: 5, x2: 5, y2: 9 }).ok).toBe(false);
    expect(setOccurrenceBox(kenLike(), "o2", "clsn1", 0, { x1: 0.5, y1: 0, x2: 9, y2: 9 }).ok).toBe(false);
    expect(setOccurrenceBox(kenLike(), "o2", "clsn1", 0, { x1: 0, y1: 0, x2: 900, y2: 9 }).ok).toBe(false);
    expect(setOccurrenceBox(kenLike(), "o2", "clsn1", 3, { x1: 0, y1: 0, x2: 9, y2: 9 }).ok).toBe(false);
    expect(setOccurrenceBox(kenLike(), "zz", "clsn1", 0, { x1: 0, y1: 0, x2: 9, y2: 9 }).ok).toBe(false);
  });
});

it.each(["Master System", "SNES"])("distinguishes unavailable playback from a missing clip on %s", label => {
  const sprite = { asset: "a.png", frame_width: 16, frame_height: 16, animations: { walk: { frames: [1], loop: true, fps: 5 } } };
  expect(unavailableAnimationReason(sprite, label)).toContain(label + " · A animação existe");
  expect(unavailableAnimationReason({ ...sprite, animations: {} }, label)).toContain("Crie uma animação");
});

it("keeps the audio of existing occurrences when an imported action id collides", () => {
  const registry = [{ s_1: "assets/audio/s_1.wav", s_1_2: "assets/audio/bell.wav" }];
  const before = structuredClone(registry);
  expect(sfxActionFromPath("assets/audio/1.wav", registry)).toBe("s_1_3");
  expect(sfxActionFromPath("assets/audio/s_1.wav", registry)).toBe("s_1");
  expect(registry).toEqual(before);
});

it("recusa FPS base que expulsaria um evento mesmo sem durações explícitas", () => {
  const def: AnimationDef = { frames: [1, 1], fps: 10, loop: true,
    frame_events: [{ id: "som", occurrence: "o2", tick: 4, kind: "sound", sound: "passo" }] };
  expect(setAnimationBaseFps(def, "12", 50)).toMatchObject({ ok: false, message: expect.stringContaining("eventos") });
  expect(setAnimationBaseFps(def, "10", 50)).toMatchObject({ ok: true, def: { fps: 10 } });
  expect(def.frame_events?.[0].tick).toBe(4);
});
