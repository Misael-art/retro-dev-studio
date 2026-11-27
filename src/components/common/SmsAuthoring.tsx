import { useState } from "react";
import type { Positions } from "./SmsFightArena";
import { smsColor } from "./SmsRuntimePanel";

export function SmsPalettes({ tables, busy, save }: { tables: number[][]; busy: boolean; save: (bank: number, slot: number, value: number) => void }) {
  const [[bank, slot], setEntry] = useState([0, 0]);
  return <section className="grid gap-4"><h2 className="text-xl font-semibold">Paletas do round</h2>
    {tables.map((colors, b) => <fieldset key={b}><legend>{b ? "Sprites" : "Cenário"} · 16 entradas</legend><div className="mt-2 flex flex-wrap gap-1">
      {colors.map((value, i) => <button key={i} style={{ backgroundColor: smsColor(value) }} type="button"
        className="h-8 w-8 rounded border-2 aria-pressed:border-white" aria-pressed={b === bank && slot === i}
        disabled={b === 1 && i === 0} title={b === 1 && i === 0 ? "Entrada transparente dos sprites" : `Entrada ${i} · cor ${value}`}
        aria-label={`${b ? "Sprites" : "Cenário"}, entrada ${i}, cor ${value}`} onClick={() => setEntry([b, i])} />)}
    </div></fieldset>)}
    <fieldset><legend>{bank ? "Sprites" : "Cenário"} · entrada {slot} · escolher cor do Master System</legend>
      <div className="mt-2 grid w-fit grid-cols-8 gap-1">{Array.from({length: 64}, (_, v) => <button key={v} type="button" title={`Cor ${v}`} aria-label={`Aplicar cor ${v}`}
        disabled={busy} aria-pressed={tables[bank][slot] === v} style={{backgroundColor: smsColor(v)}} className="h-7 w-7 rounded border-2 aria-pressed:border-white"
        onClick={() => save(bank, slot, v)} />)}</div></fieldset>
  </section>;
}

export function SmsRoundCode({ value, edit, source, busy }: { value: Positions; edit: (v: Positions) => void; source?: string; busy: boolean }) {
  const defines = `#define RDS_P1_START_X ${value.p1}\n#define RDS_P2_START_X ${value.p2}`;
  const [draft, setDraft] = useState(defines);
  const match = /^\s*#define\s+RDS_P1_START_X\s+(\d+)\s*\n\s*#define\s+RDS_P2_START_X\s+(\d+)\s*$/.exec(draft);
  const p1 = Number(match?.[1]), p2 = Number(match?.[2]);
  const valid = Boolean(match) && p1 >= 43 && p2 <= 212 && p2 - p1 >= 24;
  return <section className="grid gap-3"><h2 className="text-xl font-semibold">Código do round · C / SDCC</h2>
    <label>Definições do compilador <textarea aria-label="Definições do round" className="mt-2 block w-full rounded bg-[var(--rds-surface-input)] text-[var(--rds-text-primary)] p-3 font-mono" rows={3} value={draft} disabled={busy} onBlur={() => { if (valid && draft !== defines) edit({ p1, p2 }); }} onChange={e => setDraft(e.target.value)} /></label>
    {!valid && <p role="alert">Use as duas definições com X entre 43 e 212 e ao menos 24 pixels entre os lutadores.</p>}
    <button type="button" className="w-fit" disabled={busy || !valid || draft === defines} onClick={() => edit({ p1, p2 })}>Aplicar à arena</button>
    {source && <details><summary>src/duel_mirror_round.inc · leitura</summary><pre className="max-h-80 overflow-auto bg-[var(--rds-surface-input)] text-[var(--rds-text-primary)] p-3">{source}</pre></details>}
  </section>;
}

export function SmsRoundNodes({ value, edit, busy }: { value: Positions; edit: (v: Positions) => void; busy: boolean }) {
  return <section className="grid gap-4"><h2 className="text-xl font-semibold">Inicialização do round</h2>
    <div className="w-fit rounded-lg border-l-4 border-amber-400 bg-[color-mix(in_srgb,#f59e0b_20%,var(--rds-surface-panel))] text-[var(--rds-text-primary)] px-4 py-3">Início do round</div>
    <div className="ml-5 grid gap-3 border-l border-slate-500 pl-5">
      {(["p1","p2"] as const).map((key,i) => <label key={key} className="w-fit rounded-lg border-l-4 border-cyan-400 bg-[color-mix(in_srgb,#06b6d4_20%,var(--rds-surface-panel))] text-[var(--rds-text-primary)] px-4 py-3">
        {i ? "Posicionar Eco · P2" : "Posicionar Alis · P1"} <span className="ml-4">X </span>
        <input aria-label={`Nó X ${key.toUpperCase()}`} className="w-16" type="number" key={value[key]} defaultValue={value[key]} disabled={busy}
          onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
          onBlur={e => { const n = e.target.valueAsNumber; const low = i ? value.p1 + 24 : 43, high = i ? 212 : value.p2 - 24;
            const x = Number.isFinite(n) ? Math.max(low, Math.min(high, Math.round(n))) : value[key];
            e.target.value = String(x); edit({...value, [key]: x}); }} /></label>)}
    </div><small>🟧 Evento de entrada · 🟦 Parâmetro de posição</small>
    <button className="w-fit" disabled title="O template SMS compila apenas os nós de posição inicial.">Adicionar nó livre</button>
  </section>;
}
