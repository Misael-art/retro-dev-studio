import { useState } from "react";
import { readMdHardwareInspection, type MdHardwareInspection } from "../../core/ipc/emulatorService";
import { useEditorStore } from "../../core/store/editorStore";

const hex = (address: number) => `$${address.toString(16).toUpperCase().padStart(4, "0")}`;

export default function MdRomHardwarePanel() {
  const sha = useEditorStore(state => state.emulatorRomIdentity?.sha256);
  const [snapshot, setSnapshot] = useState<MdHardwareInspection | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);

  async function read() {
    if (!sha) return;
    const epoch = useEditorStore.getState().coreEpoch;
    const isCurrent = () => {
      const state = useEditorStore.getState();
      return state.coreEpoch === epoch && state.emulatorRomIdentity?.sha256 === sha;
    };
    setReading(true);
    setError("");
    try {
      const result = await readMdHardwareInspection(sha);
      if (isCurrent()) setSnapshot(result);
    } catch (failure) {
      if (isCurrent()) {
        setSnapshot(null);
        setError(String(failure));
      }
    } finally {
      setReading(false);
    }
  }

  const vdp = snapshot?.rom_sha256 === sha ? snapshot : null;

  return (
    <details className="mt-1 rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)] p-2 text-xs text-[var(--rds-text-primary)]">
      <summary className="cursor-pointer font-semibold">Hardware da ROM · Experimental</summary>
      <div className="mt-2 space-y-2">
        <button type="button" className="rds-command-button" disabled={!sha || reading} onClick={() => void read()} data-testid="md-read-vdp">
          {reading ? "Lendo VDP…" : "Ler VDP agora"}
        </button>
        {!sha && <p>Carregue uma ROM de Mega Drive para ler o VDP.</p>}
        {error && <p role="status">{error}</p>}
        {vdp && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1" data-testid="md-rom-vdp">
            <dt>Vídeo</dt><dd>H{vdp.width / 8} · {vdp.width} × {vdp.height} · quadro {vdp.frame}</dd>
            <dt>Varredura</dt><dd>{vdp.interlace_mode ? `Entrelaçamento ${vdp.interlace_mode}` : "Progressiva"} · {vdp.refresh_hz.toFixed(2)} Hz no core</dd>
            <dt>Quadro do core</dt><dd>{vdp.width} × {vdp.framebuffer_height}</dd>
            <dt>VRAM</dt><dd>{(vdp.nonzero_vram_bytes / 1024).toFixed(1)} KiB em blocos com dados, de 64 KiB</dd>
            <dt>Entradas na tabela de sprites</dt><dd>{vdp.sat_entries} de {vdp.sprite_limit} possíveis</dd>
            <dt>Pico por linha</dt><dd>{vdp.scanline_sprite_peak}/{vdp.scanline_limit} sprites · {vdp.scanline_pixel_peak}/{vdp.pixel_limit} px</dd>
            <dt>Demanda acima do limite</dt><dd>{vdp.over_budget_lines.length
              ? `${vdp.over_budget_lines.length} linhas · desde a linha ${vdp.over_budget_lines[0]}`
              : "Nenhuma linha"}</dd>
            <dt>Endereços na VRAM</dt><dd>A {hex(vdp.plane_a_address)} · B {hex(vdp.plane_b_address)} · Window {hex(vdp.window_address)} · SAT {hex(vdp.sat_address)} · Scroll {hex(vdp.hscroll_address)}</dd>
            <dt>DMA por quadro</dt><dd>Disponível como estimativa no inspetor da Cena</dd>
          </dl>
        )}
      </div>
    </details>
  );
}
