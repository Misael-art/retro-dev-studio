import { useEffect, useState, type CSSProperties } from "react";
import type { AnimationDef } from "../../core/ipc/sceneService";
import { actionCue, type ActionCue } from "../../core/nodegraph/logicPose";
import { isLogicPreviewPaused, setLogicPreviewPaused, subscribeLogicClock } from "./logicClock";
import { loadLogicSheet, peekLogicSheet, type LogicSheet } from "./logicSheetCache";

const SLOT = 48;

export type LogicThumbNode = {
  id?: string;
  type: string;
  params: Record<string, string | number | undefined>;
};

type Props = {
  projectDir: string | null;
  asset: string | null;
  frameWidth: number;
  frameHeight: number;
  animations?: Record<string, AnimationDef>;
  node: LogicThumbNode;
  platform: string;
  projectFps: number;
  role?: "actor" | "action";
  /** Tick injetado em teste. Sem ele, o relógio compartilhado conduz a pose. */
  tick?: number;
};

function cellStyle(sheet: LogicSheet, frame: number, frameWidth: number, frameHeight: number, scale: number): CSSProperties {
  const columns = Math.max(1, Math.floor(sheet.width / Math.max(1, frameWidth)));
  const col = frame % columns;
  const row = Math.floor(frame / columns);
  return {
    width: frameWidth,
    height: frameHeight,
    backgroundImage: `url("${sheet.src}")`,
    backgroundRepeat: "no-repeat",
    backgroundSize: `${sheet.width}px ${sheet.height}px`,
    backgroundPosition: `${-col * frameWidth}px ${-row * frameHeight}px`,
    imageRendering: "pixelated",
    transform: `scale(${scale})`,
    transformOrigin: "top left",
  };
}

export default function LogicActionThumb({
  projectDir, asset, frameWidth, frameHeight, animations, node, platform, projectFps, role = "action", tick,
}: Props) {
  const [liveTick, setLiveTick] = useState(0);
  const [sheet, setSheet] = useState<LogicSheet | null>(null);
  const [failed, setFailed] = useState(false);
  const shownTick = tick ?? liveTick;
  const cue: ActionCue = actionCue({
    nodeType: node.type,
    params: node.params,
    platform,
    projectFps,
    animations,
    hasSprite: Boolean(asset),
    tick: shownTick,
    role,
  });

  useEffect(() => {
    if (tick !== undefined || cue.cadence !== "model") return undefined;
    return subscribeLogicClock(projectFps, setLiveTick);
  }, [cue.cadence, projectFps, tick]);

  useEffect(() => {
    if (!projectDir || !asset) return undefined;
    const cached = peekLogicSheet(projectDir, asset);
    if (cached) {
      setSheet(cached);
      setFailed(false);
      return undefined;
    }
    let live = true;
    void loadLogicSheet(projectDir, asset).then((next) => {
      if (!live) return;
      setSheet(next);
      setFailed(!next);
    });
    return () => {
      live = false;
    };
  }, [asset, projectDir]);

  const scale = Math.max(1, Math.floor(SLOT / Math.max(frameWidth, frameHeight, 1)));
  const reason = !asset ? "Sem sprite neste alvo." : failed ? "Não foi possível ler a folha deste sprite." : cue.reason;
  const label = cue.clip
    ? `${cue.clip} · ocorrência ${cue.occurrence ?? "—"} · tick ${shownTick}`
    : reason ?? "Pose estática";

  return (
    <span
      data-testid={node.id ? `logic-thumb-${node.id}` : "logic-thumb"}
      data-mode={cue.mode}
      data-cadence={cue.cadence}
      data-frame={cue.frame}
      data-occurrence={cue.occurrence ?? ""}
      data-flip={cue.flipX ? "1" : "0"}
      data-shift-x={cue.shiftX}
      data-shift-y={cue.shiftY}
      data-clip={cue.clip ?? ""}
      title={label}
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded border border-[#313244] bg-[#11111b]"
      style={{ width: SLOT, height: SLOT }}
    >
      {asset && sheet && !failed ? (
        <span
          aria-hidden="true"
          style={{
            transform: `translate(${cue.shiftX * 6}px, ${cue.shiftY * 6}px) scaleX(${cue.flipX ? -1 : 1})`,
          }}
        >
          <span className="block" style={cellStyle(sheet, cue.frame, frameWidth, frameHeight, scale)} />
        </span>
      ) : (
        <span className="px-1 text-center text-[9px] leading-tight text-[#f9e2af]">{reason}</span>
      )}
      {cue.mode === "refused" || (cue.reason && cue.reason.includes("não está")) ? (
        <span className="sr-only">{reason}</span>
      ) : null}
    </span>
  );
}

export function LogicPreviewPause() {
  const [paused, setPaused] = useState(isLogicPreviewPaused);
  return (
    <button
      type="button"
      data-testid="logic-preview-pause"
      aria-pressed={paused}
      className="rounded border border-[#45475a] px-2 py-1"
      onClick={() => {
        const next = !isLogicPreviewPaused();
        setLogicPreviewPaused(next);
        setPaused(next);
      }}
    >
      {paused ? "Retomar prévia" : "Pausar prévia"}
    </button>
  );
}
