import CodeRegionInput from "../nodegraph/CodeRegionInput";
import PaletteBankManager, { buildArtStudioPaletteManager } from "../artstudio/PaletteBankManager";
import { useState } from "react";
import type { Positions } from "../../core/smsFightScene";
import { smsColor } from "./SmsRuntimePanel";

export function SmsPalettes({ tables, busy, save }: { tables: number[][]; busy: boolean; save: (bank: number, slot: number, value: number) => void }) {
  const [[bank, slot], setEntry] = useState([0, 0]);
  return <section className="grid gap-4"><h2 className="text-xl font-semibold">Paletas do round</h2>
    <PaletteBankManager manager={buildArtStudioPaletteManager(tables.map((colors, index) => ({
      asset: index ? "Sprites" : "Cenário", slot: index, colors: colors.map(smsColor),
    })), "sms")} renderBank={b => <div className="mt-2 flex flex-wrap gap-1">
      {tables[b]?.map((value, i) => <button key={i} style={{ backgroundColor: smsColor(value) }} type="button"
        className="h-8 w-8 rounded border-2 aria-pressed:border-white" aria-pressed={b === bank && slot === i}
        disabled={b === 1 && i === 0} title={b === 1 && i === 0 ? "Entrada transparente dos sprites" : `Entrada ${i} · cor ${value}`}
        aria-label={`${b ? "Sprites" : "Cenário"}, entrada ${i}, cor ${value}`} onClick={() => setEntry([b, i])} />)}
    </div>} />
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
  function apply() { if (valid && !busy && draft !== defines) edit({ p1, p2 }); }
  return <section className="grid gap-3"><h2 className="text-xl font-semibold">Código do round · C / SDCC</h2>
    <label>Definições do compilador
      <CodeRegionInput id="code-region-round-text" label="Definições do round" text={draft} change={setDraft}
        disabled={busy} discard={() => setDraft(defines)} apply={apply} onBlur={apply} />
    </label>
    {!valid && <p role="alert">Use as duas definições com X entre 43 e 212 e ao menos 24 pixels entre os lutadores.</p>}
    <button type="button" className="w-fit" disabled={busy || !valid || draft === defines} onClick={() => edit({ p1, p2 })}>Aplicar à arena</button>
    {source && <details><summary>src/duel_mirror_round.inc · leitura</summary><pre className="max-h-80 overflow-auto bg-[var(--rds-surface-input)] text-[var(--rds-text-primary)] p-3">{source}</pre></details>}
  </section>;
}
