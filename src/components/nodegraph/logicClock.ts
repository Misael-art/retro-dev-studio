// Um relógio para todas as miniaturas visíveis. A pose sai do tempo acumulado
// em ticks do projeto; um redesenho não avança o quadro. Aba oculta, pausa e
// movimento reduzido congelam esse tempo.

type Subscriber = (tick: number) => void;

type Entry = {
  fps: number;
  lastTick: number;
  notify: Subscriber;
};

let paused = false;
let elapsedMs = 0;
let lastNow = 0;
let frame = 0;
const subscribers = new Set<Entry>();

function holding(): boolean {
  if (paused) return true;
  if (typeof document !== "undefined" && document.hidden) return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function loop(now: number): void {
  frame = requestAnimationFrame(loop);
  if (holding()) {
    lastNow = 0;
    return;
  }
  if (lastNow) elapsedMs += now - lastNow;
  lastNow = now;
  for (const entry of subscribers) {
    const tick = Math.floor((elapsedMs * entry.fps) / 1000);
    if (tick === entry.lastTick) continue;
    entry.lastTick = tick;
    entry.notify(tick);
  }
}

export function subscribeLogicClock(fps: number, notify: Subscriber): () => void {
  const entry: Entry = { fps: Math.max(1, Math.floor(fps) || 1), lastTick: -1, notify };
  subscribers.add(entry);
  if (!frame && typeof requestAnimationFrame === "function") frame = requestAnimationFrame(loop);
  notify(holding() ? 0 : Math.floor((elapsedMs * entry.fps) / 1000));
  return () => {
    subscribers.delete(entry);
    if (subscribers.size === 0 && frame && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frame);
      frame = 0;
      lastNow = 0;
    }
  };
}

export function setLogicPreviewPaused(next: boolean): void {
  paused = next;
  lastNow = 0;
  if (next) {
    for (const entry of subscribers) entry.notify(entry.lastTick < 0 ? 0 : entry.lastTick);
  }
}

export function isLogicPreviewPaused(): boolean {
  return paused;
}

export function resetLogicClock(): void {
  elapsedMs = 0;
  lastNow = 0;
  for (const entry of subscribers) {
    entry.lastTick = 0;
    entry.notify(0);
  }
}
