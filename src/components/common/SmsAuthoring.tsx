import CodeRegionInput from "../nodegraph/CodeRegionInput";
import PaletteBankManager, { buildArtStudioPaletteManager } from "../artstudio/PaletteBankManager";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { smsRoundFields, validSmsRoundProfile, type Positions, type SmsRoundProfile } from "../../core/smsFightScene";
import { smsColor } from "./SmsRuntimePanel";

interface PoseEntry { index: number; symbol: string }
interface PosePreview { image: string; background_cells: boolean }
export function useSmsPoseCatalog(directory: string) {
  const [catalog, setCatalog] = useState<PoseEntry[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    setCatalog([]);
    setError("");
    invoke<PoseEntry[]>("smsforge_sprite_library", { directory }).then(entries => {
      if (!current) return;
      setCatalog(entries);
      if (!entries.length) setError("A receita não contém poses no atlas.");
    }).catch(error => { if (current) setError(String(error)); });
    return () => { current = false; };
  }, [directory]);

  return { catalog, error };
}

export function SmsAtlasPose({ directory, index, costume, right, label, zoom = 1 }: {
  directory: string; index?: number; costume: number; right: boolean; label?: string; zoom?: number;
}) {
  const [image, setImage] = useState<PosePreview | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (index === undefined) return;
    let current = true;
    setImage(null);
    setError("");
    invoke<PosePreview>("smsforge_preview_pose", { directory, index, costume, right })
      .then(pose => { if (current) setImage(pose); })
      .catch(error => { if (current) setError(String(error)); });
    return () => { current = false; };
  }, [costume, directory, right, index]);

  return image ? <div className="grid gap-1 justify-items-center">
    <img src={image.image} alt={label ?? "Pose do atlas"} style={{ height: 128 * zoom }}
      className="w-auto max-w-full object-contain [image-rendering:pixelated]" />
    {image.background_cells && <p className="text-[10px]">Prévia dos sprites. A ROM também compõe células do fundo nesta pose.</p>}
  </div> : <p role={error ? "alert" : "status"}>{error || "Aguardando a pose do atlas…"}</p>;
}

export function SmsPoseBrowser({ directory }: { directory: string }) {
  const { catalog, error } = useSmsPoseCatalog(directory);
  const [selected, setSelected] = useState<number>();
  const [costume, setCostume] = useState(0);
  const [right, setRight] = useState(true);
  const pose = catalog.find(entry => entry.index === selected) ?? catalog[0];

  return <div className="grid gap-3" data-testid="sms-sprite-library">
    <h3 className="text-sm font-semibold">Biblioteca de sprites · {catalog.length} poses</h3>
    {error ? <p role="alert">{error}</p> : <div className="flex flex-wrap gap-3">
      <label className="flex flex-col">Pose
        <select aria-label="Pose do atlas SMS" value={pose?.index ?? ""} disabled={!catalog.length}
          onChange={event => setSelected(Number(event.target.value))}>
          {catalog.map(entry => <option key={entry.index} value={entry.index}>{entry.index} · {entry.symbol}</option>)}
        </select>
      </label>
      <label className="flex flex-col">Traje
        <select aria-label="Traje do atlas SMS" value={costume} onChange={event => setCostume(Number(event.target.value))}>
          <option value={0}>Alis</option><option value={1}>Eco</option>
        </select>
      </label>
      <label className="flex items-end gap-1 pb-1"><input type="checkbox" checked={right} onChange={event => setRight(event.target.checked)} />Voltado à direita</label>
    </div>}
    {!error && <div className="grid min-h-36 place-items-center rounded-lg border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-inset)] p-3">
      <SmsAtlasPose key={`${pose?.index}-${costume}-${right}`} directory={directory} index={pose?.index} costume={costume} right={right} label={pose?.symbol} />
    </div>}
    <p className="text-xs">Poses lidas do atlas compilado. A substituição da arte requer regenerar os bancos da receita.</p>
  </div>;
}

export function SmsRoundFields({ profile, fields, busy, edit }: {
  profile: SmsRoundProfile;
  fields: (keyof SmsRoundProfile)[];
  busy: boolean;
  edit: (patch: Partial<SmsRoundProfile>) => void;
}) {
  return <fieldset disabled={busy} className="grid gap-2">
    {fields.map(key => {
      const field = smsRoundFields[key];
      if (key === "apron_shift") {
        return <label className="flex flex-wrap items-center gap-2" key={key}>Velocidade da faixa distante
          <select aria-label="Divisor da faixa distante" value={profile[key]}
            onChange={event => edit({ apron_shift: Number(event.target.value) })}>
            {[1, 2, 3, 4].map(shift => <option key={shift} value={shift}>1/{2 ** shift} do deslocamento dos lutadores</option>)}
          </select>
        </label>;
      }
      return <label key={key} className="flex flex-wrap items-center gap-2">
        <span>{field.label}</span>
        <input className="w-20 rounded border border-[var(--rds-border-subtle)] px-2 font-mono"
          type="number" key={profile[key]} min={field.min} max={field.max} defaultValue={profile[key]} aria-label={field.label}
          data-testid={`sms-round-${key}`}
          onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
          onBlur={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isInteger(value) && value >= field.min && value <= field.max) edit({ [key]: value });
            else event.currentTarget.value = String(profile[key]);
          }} />
      </label>;
    })}
  </fieldset>;
}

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

const roundKeys = Object.keys(smsRoundFields) as (keyof SmsRoundProfile)[];

export function SmsRoundCode({ value, profile, edit, source, busy }: {
  value: Positions;
  profile?: SmsRoundProfile;
  edit: (v: Positions, profile?: SmsRoundProfile) => void;
  source?: string;
  busy: boolean;
}) {
  const bindings: [string, number][] = [["RDS_P1_START_X", value.p1], ["RDS_P2_START_X", value.p2]];
  if (profile) roundKeys.forEach(key => bindings.push([smsRoundFields[key].constant, profile[key]]));
  const defines = bindings.map(([key, n]) => `#define ${key} ${n}`).join("\n");
  const [draft, setDraft] = useState(defines);
  const parsed = new Map<string, number>();
  const expected = new Set(bindings.map(([name]) => name));
  let valid = true;
  for (const line of draft.trim().split("\n")) {
    const match = /^\s*#define\s+([A-Z0-9_]+)\s+(\d+)\s*$/.exec(line);
    if (!match || !expected.has(match[1]) || parsed.has(match[1])) { valid = false; break; }
    parsed.set(match[1], Number(match[2]));
  }
  const p1 = parsed.get("RDS_P1_START_X") ?? 0;
  const p2 = parsed.get("RDS_P2_START_X") ?? 0;
  const nextProfile = profile ? {
    impact_ticks: parsed.get(smsRoundFields.impact_ticks.constant) ?? -1,
    shake_pixels: parsed.get(smsRoundFields.shake_pixels.constant) ?? -1,
    apron_offset: parsed.get(smsRoundFields.apron_offset.constant) ?? -1,
    apron_shift: parsed.get(smsRoundFields.apron_shift.constant) ?? -1,
  } : undefined;
  valid = valid && parsed.size === bindings.length && p1 >= 43 && p2 <= 212 && p2 - p1 >= 24
    && (!nextProfile || validSmsRoundProfile(nextProfile));
  function apply() { if (valid && !busy && draft !== defines) edit({ p1, p2 }, nextProfile); }
  return <section className="grid gap-3"><h2 className="text-xl font-semibold">Código do round · C / SDCC</h2>
    <p className="text-sm">As definições são compartilhadas com os nós e a cena. O C da receita contém as rotinas de comandos, colisão e combate.</p>
    <label>Definições do compilador
      <CodeRegionInput id="code-region-round-text" label="Definições do round" text={draft} change={setDraft}
        disabled={busy} discard={() => setDraft(defines)} apply={apply} onBlur={apply} />
    </label>
    {!valid && <p role="alert">Preencha todas as definições. Use X entre 43 e 212, com ao menos 24 pixels entre os lutadores.
      {profile && " Pausa de 4 a 15 quadros, tremor de 0 a 3 px, deslocamento de 0 a 31 px e potência de 1 a 4."}</p>}
    <button type="button" className="w-fit" disabled={busy || !valid || draft === defines} onClick={apply}>Aplicar à arena</button>
    {source && <details><summary>src/duel_mirror_round.inc · leitura</summary><pre className="max-h-80 overflow-auto bg-[var(--rds-surface-input)] text-[var(--rds-text-primary)] p-3">{source}</pre></details>}
  </section>;
}
