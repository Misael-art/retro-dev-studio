import { describe, expect, it } from "vitest";
import type { AnimationDef } from "../ipc/sceneService";
import { actionCue, poseAtTick, resolveClip } from "./logicPose";

const clip = (partial: Partial<AnimationDef> & Pick<AnimationDef, "frames" | "fps">): AnimationDef => ({
  loop: true,
  ...partial,
});

describe("poseAtTick", () => {
  it("holds each occurrence for its tick count across two cycles", () => {
    const def = clip({ frames: [4, 9], fps: 1, frame_durations: [2, 5], occurrence_ids: ["a", "b"] });
    const seen = [0, 1, 2, 3, 4, 5, 6, 7, 8, 13].map((tick) => poseAtTick(def, tick, 60));
    expect(seen.map((pose) => [pose?.occurrence, pose?.frame, pose?.local])).toEqual([
      ["a", 4, 0],
      ["a", 4, 1],
      ["b", 9, 0],
      ["b", 9, 1],
      ["b", 9, 2],
      ["b", 9, 3],
      ["b", 9, 4],
      ["a", 4, 0],
      ["a", 4, 1],
      ["b", 9, 4],
    ]);
  });

  it("uses the project tick length when the clip fps differs from the project", () => {
    const def = clip({ frames: [1, 2], fps: 8, loop: true });
    expect(poseAtTick(def, 0, 60)?.frame).toBe(1);
    expect(poseAtTick(def, 7, 60)?.frame).toBe(1);
    expect(poseAtTick(def, 8, 60)?.frame).toBe(2);
    expect(poseAtTick(def, 16, 60)?.frame).toBe(1);
  });

  it("stays on the last pose when the clip does not loop and restarts after loop_start", () => {
    const once = clip({ frames: [1, 2], fps: 30, loop: false });
    expect(poseAtTick(once, 100, 60)?.frame).toBe(2);
    const restarted = clip({ frames: [1, 2, 3], fps: 60, loop: true, loop_start: 1, frame_durations: [1, 1, 1] });
    expect(poseAtTick(restarted, 0, 60)?.frame).toBe(1);
    expect(poseAtTick(restarted, 3, 60)?.frame).toBe(2);
    expect(poseAtTick(restarted, 4, 60)?.frame).toBe(3);
  });

  it("keeps a repeated pose for its own duration", () => {
    const def = clip({ frames: [7, 7, 8], fps: 60, frame_durations: [3, 1, 1], occurrence_ids: ["p", "q", "r"] });
    expect(poseAtTick(def, 2, 60)?.occurrence).toBe("p");
    expect(poseAtTick(def, 3, 60)?.occurrence).toBe("q");
  });
});

describe("actionCue", () => {
  const animations = {
    run: clip({ frames: [2, 3], fps: 8 }),
    idle: clip({ frames: [0], fps: 4, loop: false }),
  };

  it("does not invent a walk clip for a move, and flips only on Mega Drive when asked", () => {
    const moved = actionCue({
      nodeType: "sprite_move",
      params: { target: "saci", dx: -3, dy: 0, face_direction: 1 },
      platform: "megadrive",
      projectFps: 60,
      animations,
      hasSprite: true,
      role: "action",
    });
    expect(moved.mode).toBe("static");
    expect(moved.clip).toBeNull();
    expect(moved.flipX).toBe(true);
    expect(moved.shiftX).toBe(-1);
    const sms = actionCue({ ...{
      nodeType: "sprite_move",
      params: { dx: -3, face_direction: 1 },
      platform: "sms",
      projectFps: 60,
      animations,
      hasSprite: true,
      role: "action" as const,
    } });
    expect(sms.flipX).toBe(false);
    expect(sms.reason).toContain("SAT");
    const plain = actionCue({
      nodeType: "sprite_move",
      params: { dx: -3 },
      platform: "megadrive",
      projectFps: 60,
      animations,
      hasSprite: true,
      role: "action",
    });
    expect(plain.flipX).toBe(false);
  });

  it("plays the named clip and reports a missing one without substituting another", () => {
    const playing = actionCue({
      nodeType: "sprite_anim",
      params: { anim: "run" },
      platform: "sms",
      projectFps: 60,
      animations,
      hasSprite: true,
      tick: 8,
      role: "action",
    });
    expect(playing.mode).toBe("clip");
    expect(playing.clip).toBe("run");
    expect(playing.frame).toBe(3);
    expect(playing.cadence).toBe("model");
    const missing = actionCue({
      nodeType: "set_animation_state",
      params: { state: "andar" },
      platform: "megadrive",
      projectFps: 60,
      animations,
      hasSprite: true,
      role: "action",
    });
    expect(missing.clip).toBeNull();
    expect(missing.reason).toContain("andar");
    expect(resolveClip(animations, "0")?.name).toBe("idle");
  });

  it("leaves the actor pose static and refuses to invent a sprite", () => {
    const actor = actionCue({
      nodeType: "event_update",
      params: {},
      platform: "sms",
      projectFps: 60,
      animations,
      hasSprite: true,
      role: "actor",
    });
    expect(actor.mode).toBe("static");
    expect(actor.clip).toBeNull();
    const absent = actionCue({
      nodeType: "sprite_move",
      params: { dx: 2 },
      platform: "sms",
      projectFps: 60,
      hasSprite: false,
      role: "action",
    });
    expect(absent.mode).toBe("absent");
    expect(absent.reason).toContain("Sem sprite");
  });
});
