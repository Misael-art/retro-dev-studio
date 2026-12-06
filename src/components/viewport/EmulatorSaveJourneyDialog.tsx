import { useCallback, useEffect, useState } from "react";
import Dialog from "../common/Dialog";
import {
  emulatorListSaveJourney,
  emulatorLoadSaveJourneySnapshot,
  emulatorSaveJourneySnapshot,
  emulatorUpdateSaveJourneyMetadata,
  type EmulatorSaveRecord,
} from "../../core/ipc/emulatorService";

type SaveDraft = { title: string; note: string; tags: string; favorite: boolean };

const emptyDraft = (): SaveDraft => ({ title: "", note: "", tags: "", favorite: false });
const parseTags = (value: string) => value.split(",").map((tag) => tag.trim()).filter(Boolean);
const formatBytes = (bytes: number) => bytes < 1024 * 1024
  ? `${Math.max(1, Math.round(bytes / 1024))} KB`
  : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const buttonClass = "rounded border border-[var(--rds-border-default)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--rds-action-secondary-hover)] disabled:cursor-not-allowed disabled:opacity-40";
const inputClass = "w-full rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-input)] px-2 py-1.5 text-sm text-[var(--rds-text-primary)]";

export default function EmulatorSaveJourneyDialog({ onClose }: { onClose: () => void }) {
  const [records, setRecords] = useState<EmulatorSaveRecord[]>([]);
  const [identity, setIdentity] = useState<{ rom_name: string; core_label: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saveDraft, setSaveDraft] = useState<SaveDraft>(() => ({
    title: `Salvamento ${new Date().toLocaleString()}`,
    note: "",
    tags: "",
    favorite: false,
  }));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<SaveDraft>(emptyDraft);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await emulatorListSaveJourney();
      if (!result.ok) throw new Error(result.message || "Não foi possível abrir o histórico.");
      setIdentity(result.identity ? { rom_name: result.identity.rom_name, core_label: result.identity.core_label } : null);
      setRecords(result.records);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function saveCurrent() {
    setBusy("save");
    setError("");
    setMessage("");
    try {
      const result = await emulatorSaveJourneySnapshot({
        title: saveDraft.title,
        note: saveDraft.note,
        tags: parseTags(saveDraft.tags),
        favorite: saveDraft.favorite,
      });
      if (!result.ok) throw new Error(result.message);
      setMessage(result.message);
      setSaveDraft({ title: `Salvamento ${new Date().toLocaleString()}`, note: "", tags: "", favorite: false });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  async function loadSnapshot(record: EmulatorSaveRecord) {
    setBusy(record.id);
    setError("");
    setMessage("");
    try {
      const result = await emulatorLoadSaveJourneySnapshot(record.id);
      if (!result.ok) throw new Error(result.message);
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  function beginEdit(record: EmulatorSaveRecord) {
    setEditingId(record.id);
    setEditDraft({ title: record.title, note: record.note, tags: record.tags.join(", "), favorite: record.favorite });
    setError("");
    setMessage("");
  }

  async function saveMetadata(record: EmulatorSaveRecord) {
    setBusy(record.id);
    setError("");
    setMessage("");
    try {
      const result = await emulatorUpdateSaveJourneyMetadata({
        snapshotId: record.id,
        title: editDraft.title,
        note: editDraft.note,
        tags: parseTags(editDraft.tags),
        favorite: editDraft.favorite,
      });
      if (!result.ok) throw new Error(result.message);
      setEditingId(null);
      setMessage(result.message);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(null);
    }
  }

  return <Dialog open title="Salvamentos do emulador"
    description="Snapshots persistentes por ROM e versão exata do core. Restaurar substitui o estado atual da sessão."
    onClose={onClose} testId="emulator-save-journey" className="w-[min(58rem,96vw)]">
    {identity ? <p className="mt-3 rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] px-3 py-2 text-xs">
      <strong>{identity.rom_name}</strong><span className="mx-2 text-[var(--rds-text-muted)]">·</span>{identity.core_label}
    </p> : null}

    <form className="mt-3 grid gap-2 rounded border border-[var(--rds-border-subtle)] p-3" onSubmit={(event) => { event.preventDefault(); void saveCurrent(); }}>
      <h3 className="text-sm font-semibold">Salvar a posição atual</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs">Nome
          <input required maxLength={80} data-rds-dialog-initial-focus data-testid="save-journey-new-title" className={inputClass}
            value={saveDraft.title} onChange={(event) => setSaveDraft((draft) => ({ ...draft, title: event.target.value }))} />
        </label>
        <label className="grid gap-1 text-xs">Marcações, separadas por vírgula
          <input maxLength={280} className={inputClass} placeholder="Chefe, Fase 3, Treino"
            value={saveDraft.tags} onChange={(event) => setSaveDraft((draft) => ({ ...draft, tags: event.target.value }))} />
        </label>
      </div>
      <label className="grid gap-1 text-xs">Nota
        <textarea maxLength={500} rows={2} className={inputClass} value={saveDraft.note}
          onChange={(event) => setSaveDraft((draft) => ({ ...draft, note: event.target.value }))} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={saveDraft.favorite}
          onChange={(event) => setSaveDraft((draft) => ({ ...draft, favorite: event.target.checked }))} /> Favoritar</label>
        <button type="submit" data-testid="save-journey-create" className={buttonClass} disabled={busy !== null || loading}>
          {busy === "save" ? "Salvando…" : "Salvar posição"}
        </button>
      </div>
    </form>

    <div className="mt-4 flex items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">Histórico desta ROM</h3>
      <button type="button" className={buttonClass} onClick={() => void refresh()} disabled={loading || busy !== null}>Atualizar</button>
    </div>
    {error ? <p role="alert" className="mt-2 rounded border border-[var(--rds-status-error)]/40 px-3 py-2 text-xs text-[var(--rds-status-error)]">{error}</p> : null}
    {message ? <p role="status" className="mt-2 rounded border border-[var(--rds-status-success)]/40 px-3 py-2 text-xs text-[var(--rds-status-success)]">{message}</p> : null}
    {loading ? <p className="py-5 text-center text-sm text-[var(--rds-text-muted)]">Lendo os salvamentos…</p>
      : records.length === 0 ? <p className="py-5 text-center text-sm text-[var(--rds-text-muted)]">Nenhum salvamento persistente para esta ROM e core.</p>
        : <ol className="mt-2 max-h-[42vh] space-y-2 overflow-auto pr-1" data-testid="save-journey-records">
          {records.map((record) => <li key={record.id} className="rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] p-3">
            {editingId === record.id ? <div className="grid gap-2">
              <label className="grid gap-1 text-xs">Nome<input maxLength={80} className={inputClass} value={editDraft.title}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, title: event.target.value }))} /></label>
              <label className="grid gap-1 text-xs">Marcações<input maxLength={280} className={inputClass} value={editDraft.tags}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, tags: event.target.value }))} /></label>
              <label className="grid gap-1 text-xs">Nota<textarea maxLength={500} rows={2} className={inputClass} value={editDraft.note}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, note: event.target.value }))} /></label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={editDraft.favorite}
                onChange={(event) => setEditDraft((draft) => ({ ...draft, favorite: event.target.checked }))} /> Favorito</label>
              <div className="flex justify-end gap-2">
                <button type="button" className={buttonClass} onClick={() => setEditingId(null)}>Cancelar</button>
                <button type="button" className={buttonClass} disabled={busy !== null} onClick={() => void saveMetadata(record)}>Guardar personalização</button>
              </div>
            </div> : <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{record.title}</strong>{record.favorite ? <span aria-label="Favorito" title="Favorito">★</span> : null}</div>
                <p className="mt-1 text-[11px] text-[var(--rds-text-muted)]">{new Date(record.saved_at_ms).toLocaleString()} · quadro {record.frame_index.toLocaleString()} · {formatBytes(record.state_size_bytes)} · revisão {record.revision}</p>
                {record.tags.length ? <p className="mt-1 text-xs">{record.tags.map((tag) => <span key={tag} className="mr-1 inline-block rounded bg-[var(--rds-surface-elevated)] px-1.5 py-0.5">{tag}</span>)}</p> : null}
                {record.note ? <p className="mt-1 whitespace-pre-wrap text-xs text-[var(--rds-text-secondary)]">{record.note}</p> : null}
                {!record.available ? <p className="mt-1 text-xs text-[var(--rds-status-error)]">Arquivo de estado ausente ou com tamanho divergente.</p> : null}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" className={buttonClass} disabled={!record.available || busy !== null} onClick={() => void loadSnapshot(record)}>
                  {busy === record.id ? "Carregando…" : "Retomar"}
                </button>
                <button type="button" className={buttonClass} disabled={busy !== null} onClick={() => beginEdit(record)}>Personalizar</button>
              </div>
            </div>}
          </li>)}
        </ol>}
    <p className="mt-3 text-[10px] text-[var(--rds-text-muted)]">Os estados ficam no perfil local do Studio. A personalização cria uma nova revisão; salvamentos anteriores não são apagados.</p>
  </Dialog>;
}
