// Paletas da cena (Experimental): resumo de ocupação e conflitos, painel completo e a seção do
// objeto selecionado. O plano exibido é o do build (IPC `scene_palette_plan`); cada ação calcula
// o plano proposto antes e só aplica sem erro novo, numa transação de desfazer.
import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../common/Icon";

import {
  affectedBy,
  describePaletteScope,
  assignResource,
  BANK_STATE_LABEL,
  bankLetter,
  bankSlotsUsed,
  createAuthoredPalette,
  createLocalVariant,
  editSharedColor,
  errorCount,
  pinBank,
  releaseUse,
  resourceOf,
  restoreFromFile,
  RESOURCE_STATE_LABEL,
  type PalettePlan,
  type PlanDiagnostic,
  type PlanResource,
  type PlanUse,
} from "../../core/palettePlan";
import { applyPalettes, palettePlanContextKey, proposePalettes, usePalettePlanStore, type PaletteProposal } from "../../core/palettePlanStore";
import { channelToMd, mdColorToCss } from "../../core/pixelEditor";
import { useEditorStore } from "../../core/store/editorStore";
import { useSceneAttentionStore } from "../../core/sceneAttentionStore";

export function safeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "_");
}

function usePlan(): PalettePlan | null {
  const contextKey = useEditorStore(palettePlanContextKey);
  const planKey = usePalettePlanStore((s) => s.contextKey);
  const plan = usePalettePlanStore((s) => s.plan);
  const refresh = usePalettePlanStore((s) => s.refresh);
  useEffect(() => {
    const t = setTimeout(() => void refresh(), 150);
    return () => clearTimeout(t);
  }, [contextKey, refresh]);
  return planKey === contextKey ? plan : null;
}

function currentPalettes() {
  const s = useEditorStore.getState();
  return (s.activeSceneSource ?? s.activeScene)?.palettes ?? [];
}

function roleLabel(use: PlanUse): string {
  return use.role === "font" ? "texto" : use.role === "tilemap" ? "cenário" : "sprite";
}

function openUse(use: PlanUse) {
  const store = useEditorStore.getState();
  if (use.entity_id.startsWith("(")) return;
  store.setSelectedEntityId(use.entity_id);
  store.openStudioEditor({ focus: { task: use.role === "font" ? "interface" : "scene", entityId: use.entity_id } });
}

function Swatches({ colors, testid, onPick, used }: { colors: string[]; testid: string; onPick?: (i: number) => void; used?: number[] }) {
  return (
    <div className="flex flex-wrap gap-px" data-testid={testid}>
      {colors.slice(0, 16).map((c, i) => {
        const label = `índice ${i}: ${c || (i === 0 ? "transparente" : "sem cor")}${used && !used.includes(i) ? " (não usado)" : ""}`;
        const style = { background: c || "transparent" };
        return onPick && used?.includes(i) ? (
          <button
            key={i}
            type="button"
            data-testid={`${testid}-${i}`}
            data-color={c}
            aria-label={`Editar ${label}`}
            title={label}
            onClick={() => onPick(i)}
            className="h-3.5 w-3.5 rounded-sm border border-[#585b70] focus:outline focus:outline-1 focus:outline-[#f9e2af]"
            style={style}
          />
        ) : (
          <span key={i} data-testid={`${testid}-${i}`} data-color={c} title={label} aria-label={label} className="h-3.5 w-3.5 rounded-sm border border-[#313244]" style={style} />
        );
      })}
    </div>
  );
}

function Blocked({ added }: { added: PlanDiagnostic[] }) {
  if (added.length === 0) return null;
  return (
    <div data-testid="palette-blocked" role="alert" className="mt-1 rounded border border-[#f38ba8]/50 bg-[#f38ba8]/10 p-1 text-[9px] text-[#f38ba8]">
      Não aplicado — {added.map((d) => d.message).join(" ")}
      {added[0]?.actions.length ? <span className="block text-[#cdd6f4]">Para resolver: {added[0].actions.join(" · ")}</span> : null}
    </div>
  );
}

function UseButton({ resource, use }: { resource: PlanResource; use: PlanUse }) {
  const [detail, setDetail] = useState(false);
  const pinned = usePalettePlanStore((s) => s.pinnedUses === resource.id);
  const setPinned = usePalettePlanStore((s) => s.setPinnedUses);
  const id = `palette-use-${safeId(resource.id)}-${safeId(use.entity_id)}`;
  return (
    <span className="relative inline-block">
      <button
        type="button"
        data-testid={id}
        aria-describedby={detail || pinned ? `${id}-detail` : undefined}
        onMouseEnter={() => setDetail(true)}
        onMouseLeave={() => setDetail(false)}
        onFocus={() => setDetail(true)}
        onBlur={() => setDetail(false)}
        onClick={() => {
          setPinned(resource.id);
          openUse(use);
        }}
        className="rounded border border-[#45475a] px-1 text-[9px] text-[#cdd6f4] hover:border-[#89b4fa]"
      >
        {use.entity_id} · {roleLabel(use)}
      </button>
      {detail || pinned ? (
        <span id={`${id}-detail`} data-testid={`${id}-detail`} role="tooltip" className="ml-1 text-[9px] text-[#a6adc8]">
          {use.asset ?? "fonte do texto"} · índices {use.indices.length ? `${Math.min(...use.indices)}–${Math.max(...use.indices)}` : "—"}
        </span>
      ) : null}
    </span>
  );
}

function ColorEditor({ plan, resource, index, onDone }: { plan: PalettePlan; resource: PlanResource; index: number; onDone: () => void }) {
  const [value, setValue] = useState(resource.colors[index] || "#000000");
  const [added, setAdded] = useState<PlanDiagnostic[]>([]);
  const affected = affectedBy(plan, resource, index);
  return (
    <div data-testid="palette-color-editor" className="mt-1 rounded border border-[#f9e2af]/40 p-1 text-[9px] text-[#cdd6f4]">
      <p>
        Índice {index}: {resource.colors[index]} → <span data-testid="palette-color-after">{value.toUpperCase()}</span>
      </p>
      <p data-testid="palette-impact" data-affected={affected.join(",")}>
        Muda junto: {affected.join(", ")} ({affected.length} uso{affected.length === 1 ? "" : "s"})
      </p>
      <input
        data-testid="palette-color-input"
        aria-label={`Nova cor do índice ${index}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="mt-1 w-24 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono"
      />
      <button
        type="button"
        data-testid="palette-color-apply"
        disabled={!/^#[0-9a-fA-F]{6}$/.test(value)}
        onClick={async () => {
          const r = await applyPalettes(editSharedColor(currentPalettes(), resource, index, value));
          setAdded(r.added);
          if (r.applied) onDone();
        }}
        className="ml-1 rounded border border-[#a6e3a1]/50 px-1 text-[#a6e3a1] disabled:opacity-40"
      >
        Aplicar a todos os usos
      </button>
      <button type="button" data-testid="palette-color-cancel" onClick={onDone} className="ml-1 rounded border border-[#45475a] px-1">
        Cancelar
      </button>
      <Blocked added={added} />
    </div>
  );
}

function ResourceRow({ plan, resource }: { plan: PalettePlan; resource: PlanResource }) {
  const [editing, setEditing] = useState<number | null>(null);
  const [added, setAdded] = useState<PlanDiagnostic[]>([]);
  const sid = safeId(resource.id);
  const materialized = currentPalettes().some((p) => p.id === resource.id);
  return (
    <li
      data-testid={`palette-resource-${sid}`}
      data-bank={resource.bank ?? ""}
      data-state={resource.state}
      data-references={resource.references}
      data-simultaneous={resource.simultaneous_uses}
      className="rounded border border-[#313244] p-1"
    >
      <div className="flex items-center gap-1 text-[10px] text-[#cdd6f4]">
        <span className="font-semibold">{resource.name}</span>
        <span className="text-[9px] text-[#7f849c]">
          {resource.bank !== undefined ? `banco ${resource.bank}` : RESOURCE_STATE_LABEL[resource.state]} · {resource.references} referência(s), {resource.simultaneous_uses} simultânea(s)
        </span>
      </div>
      <p className="text-[9px] text-[#585b70]" title={resource.evidence}>
        id {resource.id} · {resource.origin}
      </p>
      <Swatches colors={resource.colors} used={resource.used_indices} testid={`palette-color-${sid}`} onPick={(i) => setEditing(i)} />
      {editing !== null ? <ColorEditor plan={plan} resource={resource} index={editing} onDone={() => setEditing(null)} /> : null}
      <div className="mt-1 flex flex-wrap gap-1">
        {resource.uses.map((use) => (
          <UseButton key={use.entity_id} resource={resource} use={use} />
        ))}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-[9px] text-[#a6adc8]">
        <label>
          Banco
          <select
            data-testid={`palette-pin-${sid}`}
            value={resource.pinned_bank ?? ""}
            onChange={async (e) => {
              const bank = e.target.value === "" ? null : Number(e.target.value);
              const r = await applyPalettes(pinBank(currentPalettes(), resource, bank));
              setAdded(r.added);
            }}
            className="ml-1 rounded border border-[#45475a] bg-[#11111b]"
          >
            <option value="">automático</option>
            {plan.banks.map((b) => (
              <option key={b.bank} value={b.bank}>
                {b.bank} — {BANK_STATE_LABEL[b.state]}
                {b.resources.length && !b.resources.includes(resource.id) ? ` (compartilhar com ${b.resources.join(", ")})` : ""}
              </option>
            ))}
          </select>
        </label>
        {materialized && resource.id.startsWith("asset:") ? (
          <button
            type="button"
            data-testid={`palette-restore-${sid}`}
            onClick={async () => setAdded((await applyPalettes(restoreFromFile(currentPalettes(), resource.id))).added)}
            className="rounded border border-[#45475a] px-1"
          >
            Voltar às cores do arquivo
          </button>
        ) : null}
      </div>
      <Blocked added={added} />
    </li>
  );
}

/** Mapa de paletas: selos A–D no viewport, filtro por banco e slots usados/restantes. */
function PaletteMap({ plan }: { plan: PalettePlan }) {
  const mapEnabled = usePalettePlanStore((s) => s.mapEnabled);
  const setMapEnabled = usePalettePlanStore((s) => s.setMapEnabled);
  const filter = usePalettePlanStore((s) => s.bankFilter);
  const toggle = usePalettePlanStore((s) => s.toggleBankFilter);
  const slots = plan.capacity.colors_per_bank - 1;
  return (
    <div data-testid="palette-map" className="mt-1 space-y-0.5 text-[9px] text-[#cdd6f4]">
      <label className="flex items-center gap-1 text-[#a6adc8]">
        <input type="checkbox" data-testid="palette-map-toggle" checked={mapEnabled} onChange={(e) => setMapEnabled(e.target.checked)} />
        Mapa de paletas no viewport (selo A–D com validação em cada objeto)
      </label>
      {plan.banks.map((b) => {
        const used = bankSlotsUsed(b, plan.capacity.colors_per_bank);
        const conflict = b.state === "conflito";
        const names = b.resources.map((r) => plan.resources.find((x) => x.id === r)?.name ?? r).join(" + ");
        return (
          <div key={b.bank} data-testid={`palette-map-bank-${b.bank}`} data-used={used} data-state={b.state} className="rounded border border-[#313244] px-1 py-0.5">
            <div className="flex items-center gap-1">
              <label className="flex items-center gap-1" title="Exibir no viewport só os objetos deste banco">
                <input type="checkbox" data-testid={`palette-filter-${b.bank}`} checked={filter.includes(b.bank)} onChange={() => toggle(b.bank)} />
                <span className="font-semibold">{bankLetter(b.bank)}</span>
                <span className="text-[#7f849c]">PAL{b.bank}</span>
              </label>
              <span data-testid={`palette-map-check-${b.bank}`} aria-label={conflict ? "em conflito" : "sem conflito"} className={`inline-flex items-center ${conflict ? "text-[#f38ba8]" : "text-[#a6e3a1]"}`}>
                <Icon name={conflict ? "warning-triangle" : "check-circle"} size={12} />
              </span>
              <span data-testid={`palette-map-count-${b.bank}`} className={`ml-auto shrink-0 ${used >= slots ? "text-[#f9e2af]" : "text-[#a6adc8]"}`}>
                {used}/{slots} usados · restam {Math.max(0, slots - used)}
              </span>
            </div>
            <div className="mt-0.5 flex flex-nowrap gap-px overflow-hidden">
              <Swatches colors={b.colors} testid={`palette-map-colors-${b.bank}`} />
            </div>
            <p className="truncate text-[#7f849c]" title={names}>
              {BANK_STATE_LABEL[b.state]}
              {names ? ` · ${names}` : ""}
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** Resumo compacto “Paletas — ocupação e conflitos”, que expande para o painel completo. */
export function PaletteSummary() {
  const plan = usePlan();
  const [open, setOpen] = useState(false);
  const error = usePalettePlanStore((s) => s.error);
  // "Resolver paletas" em Próximos passos abre este painel e o traz à vista.
  const paletteRequest = useSceneAttentionStore((s) => s.paletteRequest);
  const summaryRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (paletteRequest === 0) return;
    setOpen(true);
    summaryRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [paletteRequest]);
  if (error) {
    return (
      <p data-testid="palette-summary-unavailable" className="px-3 py-1 text-[9px] text-[#7f849c]">
        Paletas: {error}
      </p>
    );
  }
  if (!plan) return <p role="status" className="px-3 py-1 text-[11px] text-[#a6adc8]">Carregando o plano de paletas desta revisão…</p>;
  const used = plan.banks.filter((b) => b.resources.length > 0).length;
  const errors = errorCount(plan);
  return (
    <div ref={summaryRef} className="border-b border-[#313244] px-3 py-1">
      <button
        type="button"
        data-testid="palette-summary"
        data-used={used}
        data-errors={errors}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`w-full rounded border px-2 py-0.5 text-left text-[10px] ${errors ? "border-[#f38ba8]/60 text-[#f38ba8]" : "border-[#45475a] text-[#cdd6f4]"}`}
      >
        Paletas — {used}/{plan.capacity.banks} bancos ocupados · {errors} conflito(s)
      </button>
      {open ? <><PaletteMap plan={plan} /><PalettePanelBody plan={plan} /></> : null}
    </div>
  );
}

/** Read-only bank navigation. Consulting a bank never reassigns an object or rewrites CRAM. */
export function PaletteQuickBanks({ entityId }: { entityId: string | null }) {
  const plan = usePlan();
  const [choice, setChoice] = useState<number | null>(null);
  if (!plan) return null;
  const own = entityId ? resourceOf(plan, entityId)?.bank : undefined;
  const selected = choice ?? own ?? null;
  const bank = plan.banks.find((item) => item.bank === selected);
  const resources = bank ? plan.resources.filter((item) => bank.resources.includes(item.id)) : [];
  return <section className="space-y-1 px-3 py-2 text-[11px] text-[#cdd6f4]" aria-label="Consultar bancos de paleta">
    <div role="group" aria-label="Bancos nesta cena" className="flex flex-wrap gap-1">
      {plan.banks.map((item) => <button key={item.bank} type="button" data-testid={`canvas-palette-bank-${item.bank}`} aria-pressed={selected === item.bank}
        onClick={() => setChoice(item.bank)} className="rounded border border-[#45475a] px-2 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#89b4fa] aria-pressed:border-[#89b4fa] aria-pressed:bg-[#89b4fa]/15">
        PAL{item.bank}{item.resources.length ? ` · ${item.resources.length} recurso(s)` : " · livre"}{own === item.bank ? " · seleção" : ""}
      </button>)}
    </div>
    <p className="text-[#a6adc8]">Consulta sem alterar atribuição. {selected === null ? "Escolha um banco; a seleção atual não tem banco resolvido." : `PAL${selected}: ${resources.length} recurso(s).`}</p>
    {resources.map((resource) => <div key={resource.id}><span>{resource.name} · {resource.uses.length} uso(s)</span><Swatches colors={resource.colors} testid={`canvas-palette-colors-${safeId(resource.id)}`} /></div>)}
  </section>;
}

function PalettePanelBody({ plan }: { plan: PalettePlan }) {
  const ordered = useMemo(
    () => [...plan.resources].sort((a, b) => (a.bank ?? 99) - (b.bank ?? 99) || a.name.localeCompare(b.name)),
    [plan.resources]
  );
  return (
    <div data-testid="palette-panel" className="mt-1 space-y-1">
      <p className="text-[9px] text-[#7f849c]">{plan.evidence.execucao}. Ocultar no editor não libera banco da ROM.</p>
      {plan.diagnostics.length ? (
        <ul data-testid="palette-diagnostics" className="space-y-0.5">
          {plan.diagnostics.map((d, i) => (
            <li key={i} data-testid={`palette-diag-${i}`} data-code={d.code} data-severity={d.severity} className={`text-[9px] ${d.severity === "error" ? "text-[#f38ba8]" : "text-[#f9e2af]"}`}>
              {d.message}
              {d.uses.length ? (
                <span className="ml-1">
                  {d.uses.map((u) => (
                    <button
                      key={u}
                      type="button"
                      data-testid={`palette-diag-${i}-use-${safeId(u)}`}
                      onClick={() => {
                        const r = plan.resources.flatMap((x) => x.uses).find((x) => x.entity_id === u);
                        if (r) openUse(r);
                      }}
                      className="ml-1 underline"
                    >
                      {u}
                    </button>
                  ))}
                </span>
              ) : null}
              {d.actions.length ? <span className="block text-[#a6adc8]">Ações: {d.actions.join(" · ")}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="space-y-1">
        {ordered.map((r) => (
          <ResourceRow key={r.id} plan={plan} resource={r} />
        ))}
      </ul>
    </div>
  );
}

function LightingVariant({ plan, resource, entityId }: { plan: PalettePlan; resource: PlanResource; entityId: string }) {
  const [levels, setLevels] = useState(1);
  const [preview, setPreview] = useState<{ palettes: ReturnType<typeof createLocalVariant>; proposal: PaletteProposal } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);
  const ownUse = resource.uses.find((use) => use.entity_id === entityId);
  const colors = resource.colors.map((color, index) => {
    if (index === 0 || !/^#[a-f\d]{6}$/i.test(color)) return color;
    const shift = (start: number) => channelToMd(parseInt(color.slice(start, start + 2), 16)) + levels;
    return mdColorToCss([shift(1), shift(3), shift(5)]);
  });
  const changed = ownUse?.indices.filter((index) => colors[index]?.toLowerCase() !== resource.colors[index]?.toLowerCase()) ?? [];
  const usedBanks = (value: PalettePlan) => value.banks.filter((bank) => bank.resources.length > 0).length;
  const otherIds = [...new Set(resource.uses.map((use) => use.entity_id).filter((id) => id !== entityId))];
  const freeBank = otherIds.length && resource.pinned_bank !== undefined
    ? plan.banks.find((bank) => bank.state === "livre")?.bank : undefined;
  const cancel = () => {
    request.current++;
    setPreview(null);
    setBusy(false);
    setMessage("");
  };
  const compare = async () => {
    const id = ++request.current;
    const before = palettePlanContextKey(useEditorStore.getState());
    const palettes = createLocalVariant(currentPalettes(), { ...resource, colors }, entityId,
      `${resource.name} · luz ${levels > 0 ? "+" : ""}${levels}`, freeBank);
    setBusy(true);
    setMessage("");
    try {
      const proposal = await proposePalettes(palettes);
      if (id !== request.current || palettePlanContextKey(useEditorStore.getState()) !== before) return;
      if (proposal) setPreview({ palettes, proposal });
    } catch (error) {
      if (id === request.current) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (id === request.current) setBusy(false);
    }
  };
  const apply = async () => {
    if (!preview || preview.proposal.added.length) return;
    const id = ++request.current;
    setBusy(true);
    try {
      const result = await applyPalettes(preview.palettes);
      if (id !== request.current) return;
      if (result.applied) setPreview(null);
      else setMessage(result.added.map((item) => item.message).join(" ") || "A cena mudou. Compare a variante novamente.");
    } catch (error) {
      if (id === request.current) setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      if (id === request.current) setBusy(false);
    }
  };
  return (
    <details data-testid="inspector-lighting" className="mt-2 rounded border border-[var(--rds-border-subtle)] p-1"
      onToggle={(event) => { if (!event.currentTarget.open) cancel(); }}>
      <summary className="cursor-pointer text-[var(--rds-text-primary)]">Iluminar</summary>
      <div className="mt-1 grid gap-1">
        <p>Variante RGB333 de {entityId}. {otherIds.length > 0 ? `Usos preservados: ${otherIds.join(", ")}.` : ""}</p>
        <label>Níveis por canal
          <select data-testid="inspector-lighting-levels" value={levels} disabled={busy}
            className="ml-1 rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-base)]"
            onChange={(event) => { cancel(); setLevels(Number(event.target.value)); }}>
            {[-3, -2, -1, 1, 2, 3].map((value) => <option key={value} value={value}>{value > 0 ? "+" : ""}{value}</option>)}
          </select>
        </label>
        <div className="flex gap-2">
          <div>Atual <Swatches colors={resource.colors} used={ownUse?.indices} testid="inspector-lighting-before" /></div>
          <div>Variante <Swatches colors={colors} used={ownUse?.indices} testid="inspector-lighting-after" /></div>
        </div>
        <p>{changed.length ? `Índices alterados: ${changed.join(", ")}.` : "As cores usadas já estão no limite para este ajuste."}</p>
        {!preview && <button type="button" data-testid="inspector-lighting-compare" disabled={busy || !changed.length}
          className="justify-self-start rounded border border-[var(--rds-border-default)] px-1 disabled:opacity-40" onClick={() => void compare()}>
          {busy ? "Consultando bancos…" : "Comparar no plano de paletas"}
        </button>}
        {preview && <>
          <p data-testid="inspector-lighting-preview" role="status">
            Bancos ocupados: {usedBanks(plan)} → {usedBanks(preview.proposal.plan)} de {plan.capacity.banks}.
            {preview.proposal.plan.entity_banks[entityId] !== undefined && ` Variante em PAL${preview.proposal.plan.entity_banks[entityId]}.`}
          </p>
          <Blocked added={preview.proposal.added} />
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="inspector-lighting-apply" disabled={busy || preview.proposal.added.length > 0}
              className="rounded border border-[var(--rds-action-primary)] px-1 disabled:opacity-40" onClick={() => void apply()}>
              Aplicar variante
            </button>
            <button type="button" data-testid="inspector-lighting-cancel" disabled={busy} onClick={cancel}
              className="rounded border border-[var(--rds-border-default)] px-1">
              Cancelar
            </button>
          </div>
        </>}
        {message && <p role="alert">{message}</p>}
      </div>
    </details>
  );
}

/** Seção do Inspector: paleta do objeto selecionado, alcance, opções e ações locais. */
export function EntityPaletteSection({ entityId }: { entityId: string }) {
  const plan = usePlan();
  const [added, setAdded] = useState<PlanDiagnostic[]>([]);
  const [newName, setNewName] = useState("Dano");
  const [newColor, setNewColor] = useState("#DA2424");
  if (!plan) return null;
  const resource = resourceOf(plan, entityId);
  if (!resource) return null;
  const others = resource.uses.filter((u) => u.entity_id !== entityId);
  const explicitOptions = plan.resources.filter((r) => r.id !== resource.id && currentPalettes().some((p) => p.id === r.id));
  const ownFile = resource.uses.find((u) => u.entity_id === entityId)?.asset;
  const isAssigned = currentPalettes().some((p) => p.uses?.includes(entityId));
  return (
    <section data-testid="inspector-palette" data-resource={resource.id} data-bank={resource.bank ?? ""} className="border-b border-[#313244] px-3 py-2 text-[10px] text-[#cdd6f4]">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#89b4fa]">Paleta</p>
      <p>
        <span data-testid="inspector-palette-name">{resource.name}</span>
        {resource.bank === undefined ? <span className="text-[#7f849c]"> · {RESOURCE_STATE_LABEL[resource.state]}</span> : null}
      </p>
      <p data-testid="inspector-palette-scope" data-others={others.length} className="text-[9px] text-[#a6adc8]">
        {others.length
          ? `Compartilhada com ${others.map((u) => u.entity_id).join(", ")}: editar as cores muda os ${others.length + 1} usos.`
          : "Só este objeto usa esta paleta."}
      </p>
      {(() => {
        const scope = describePaletteScope(resource, entityId);
        return (
          <p data-testid="inspector-palette-reach" className="text-[9px] text-[#a6adc8]">
            {scope.allocation} · {scope.ownIndices.length} índice(s) usados por este objeto · origem: {scope.origin}
          </p>
        );
      })()}
      <Swatches colors={resource.colors} used={resource.used_indices} testid="inspector-palette-colors" />
      {plan.target === "megadrive" && resource.uses.some((use) => use.entity_id === entityId && use.role === "sprite") && (
        <LightingVariant key={`${resource.id}:${entityId}`} plan={plan} resource={resource} entityId={entityId} />
      )}
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <label className="text-[9px] text-[#a6adc8]">
          Usar
          <select
            data-testid="inspector-palette-assign"
            value={isAssigned ? resource.id : ""}
            onChange={async (e) => {
              const next = e.target.value === "" ? releaseUse(currentPalettes(), entityId) : assignResource(currentPalettes(), plan, entityId, e.target.value);
              setAdded((await applyPalettes(next)).added);
            }}
            className="ml-1 rounded border border-[#45475a] bg-[#11111b]"
          >
            <option value="">{ownFile ? `cores do arquivo (${ownFile.split("/").pop()})` : "padrão"}</option>
            {explicitOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
            {isAssigned ? <option value={resource.id}>{resource.name}</option> : null}
          </select>
        </label>
        {others.length ? (
          <button
            type="button"
            data-testid="inspector-palette-variant"
            onClick={async () => setAdded((await applyPalettes(createLocalVariant(currentPalettes(), resource, entityId))).added)}
            className="rounded border border-[#cba6f7]/50 px-1 text-[9px] text-[#cba6f7]"
            title="Copia as cores para uma paleta só deste objeto; precisa de um banco livre"
          >
            Criar variante local
          </button>
        ) : null}
        {isAssigned ? (
          <button
            type="button"
            data-testid="inspector-palette-release"
            onClick={async () => setAdded((await applyPalettes(releaseUse(currentPalettes(), entityId))).added)}
            className="rounded border border-[#45475a] px-1 text-[9px]"
          >
            Liberar (voltar às cores do arquivo)
          </button>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1 text-[9px] text-[#a6adc8]">
        Nova paleta para trocas
        <input data-testid="inspector-palette-new-name" aria-label="Nome da nova paleta" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-16 rounded border border-[#45475a] bg-[#11111b] px-1" />
        <input data-testid="inspector-palette-new-color" aria-label="Cor da nova paleta" value={newColor} onChange={(e) => setNewColor(e.target.value)} className="w-16 rounded border border-[#45475a] bg-[#11111b] px-1 font-mono" />
        <button
          type="button"
          data-testid="inspector-palette-new-create"
          disabled={!newName.trim() || !/^#[0-9a-fA-F]{6}$/.test(newColor)}
          onClick={async () => setAdded((await applyPalettes(createAuthoredPalette(currentPalettes(), resource, newName.trim(), newColor).palettes)).added)}
          className="rounded border border-[#45475a] px-1 disabled:opacity-40"
          title="Paleta da biblioteca: não ocupa banco até uma troca usá-la"
        >
          Criar
        </button>
      </div>
      <Blocked added={added} />
    </section>
  );
}
