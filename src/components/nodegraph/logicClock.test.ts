import { afterEach, describe, expect, it, vi } from "vitest";
import { isLogicPreviewPaused, resetLogicClock, setLogicPreviewPaused, subscribeLogicClock } from "./logicClock";

afterEach(() => {
  setLogicPreviewPaused(false);
  resetLogicClock();
  vi.unstubAllGlobals();
  delete (document as { hidden?: boolean }).hidden;
});

function installClock(reduced = false) {
  const queued: FrameRequestCallback[] = [];
  let hidden = false;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queued.push(callback);
    return queued.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduced && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  return {
    queued,
    hide(next: boolean) { hidden = next; },
    step(now: number) {
      const callback = queued.shift();
      expect(callback).toBeTypeOf("function");
      callback!(now);
    },
  };
}

describe("logicClock", () => {
  it("counts project ticks and drops the gap while the document is hidden", () => {
    const clock = installClock();
    const ticks: number[] = [];
    const stop = subscribeLogicClock(60, (tick) => ticks.push(tick));
    expect(ticks).toEqual([0]);
    clock.step(1000);
    clock.step(2000);
    expect(ticks[ticks.length - 1]).toBe(60);
    clock.hide(true);
    clock.step(5000);
    clock.hide(false);
    clock.step(5000);
    clock.step(6000);
    expect(ticks[ticks.length - 1]).toBe(120);
    stop();
  });

  it("stays on the last tick while paused or reduced motion is on", () => {
    const pausedClock = installClock();
    const ticks: number[] = [];
    const stop = subscribeLogicClock(60, (tick) => ticks.push(tick));
    pausedClock.step(0);
    pausedClock.step(1000);
    setLogicPreviewPaused(true);
    const frozen = ticks[ticks.length - 1];
    pausedClock.step(4000);
    expect(ticks[ticks.length - 1]).toBe(frozen);
    expect(isLogicPreviewPaused()).toBe(true);
    stop();
    setLogicPreviewPaused(false);

    const reduced = installClock(true);
    const held: number[] = [];
    const stopReduced = subscribeLogicClock(60, (tick) => held.push(tick));
    reduced.step(0);
    reduced.step(5000);
    expect(held.every((tick) => tick === 0)).toBe(true);
    stopReduced();
  });
});
