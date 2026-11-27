import { useRef, useState, type PointerEvent } from "react";

export interface Positions { p1: number; p2: number }
export interface ArenaArt { arena: string; p1: string; p2: string }
type Player = keyof Positions;

interface Props {
  art: ArenaArt;
  value: Positions;
  disabled: boolean;
  onChange: (value: Positions) => void;
}

export default function SmsFightArena({ art, value, disabled, onChange }: Props) {
  const [selected, setSelected] = useState<Player>("p1");
  const [drag, setDrag] = useState<Positions | null>(null);
  const pointer = useRef<{ player: Player; id: number; offset: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const scene = drag ?? value;
  const limits = (p: Player) => p === "p1" ? [43, value.p2 - 24] : [value.p1 + 24, 212];
  const position = (p: Player, x: number) => {
    const [min, max] = limits(p);
    return { ...value, [p]: Math.min(max, Math.max(min, Math.round(x))) };
  };
  const logicalX = (e: PointerEvent) => {
    const rect = svg.current!.getBoundingClientRect();
    return (e.clientX - rect.left) * 256 / rect.width;
  };
  function finish(e: PointerEvent) {
    const active = pointer.current;
    if (!active || active.id !== e.pointerId) return;
    onChange(position(active.player, logicalX(e) - active.offset));
    pointer.current = null;
    setDrag(null);
  }
  return <section aria-label="Arena de luta" className="grid gap-2">
    <div className="flex items-baseline justify-between"><strong>Arena · posições iniciais</strong><small>Master System · 256 × 192</small></div>
    <svg ref={svg} viewBox="0 0 256 192" role="group" aria-label="Canvas da arena. Arraste um lutador ou use as setas."
      data-testid="sms-arena-canvas" style={{ imageRendering: "pixelated", touchAction: "none", width: "min(100%, 48vh, 512px)", margin: "auto" }}
      onPointerMove={e => { const p = pointer.current; if (p?.id === e.pointerId) setDrag(position(p.player, logicalX(e) - p.offset)); }}
      onPointerUp={finish} onLostPointerCapture={() => { pointer.current = null; setDrag(null); }}>
      <image href={art.arena} width="256" height="192" />
      {(["p1","p2"] as const).map((p,i) => <g key={p} role="slider" tabIndex={disabled ? -1 : 0}
        aria-label={i ? "Posição de Eco, P2" : "Posição de Alis, P1"} aria-valuenow={scene[p]} aria-valuemin={limits(p)[0]} aria-valuemax={limits(p)[1]} aria-disabled={disabled}
        transform={`translate(${scene[p]} 0)`} style={{ cursor: disabled ? "default" : "ew-resize" }}
        data-testid={`sms-arena-${p}`} onFocus={() => setSelected(p)}
        onPointerDown={e => {
          if (disabled || pointer.current) return;
          setSelected(p); e.currentTarget.focus();
          pointer.current = { player: p, id: e.pointerId, offset: logicalX(e) - value[p] };
          svg.current!.setPointerCapture(e.pointerId);
        }}
        onKeyDown={e => {
          if (disabled || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault(); onChange(position(p, value[p] + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 8 : 1)));
        }}>
        <image href={art[p]} x="-32" width="64" height="192" pointerEvents="none" />
        <rect x="-16" y="84" width="32" height="63" rx="2" fill="transparent" stroke={selected === p ? "#fff3b0" : "transparent"} strokeWidth="0.8" />
        <rect x="-8" y="148" width="16" height="9" rx="2" fill={i ? "#66432c" : "#233b69"} />
        <text x="0" y="155" textAnchor="middle" fontSize="7" fill="white">{p.toUpperCase()}</text>
      </g>)}
    </svg>
    <div className="flex flex-wrap items-center gap-3">
      {(["p1","p2"] as const).map(p => <label key={p}>{p === "p1" ? "Alis · P1" : "Eco · P2"} · X
        <input type="number" className="ml-2 w-16" key={scene[p]} defaultValue={scene[p]} min={limits(p)[0]} max={limits(p)[1]}
          aria-label={`X ${p.toUpperCase()}`} disabled={disabled} onFocus={() => setSelected(p)}
          onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
          onBlur={e => { const next = position(p, Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : value[p]); e.target.value = String(next[p]); onChange(next); }} />
      </label>)}
    </div>
  </section>;
}
