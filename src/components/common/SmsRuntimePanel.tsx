import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Sample = { frame: number; fps: number | null; running: boolean; ram: string; vram: string; palette: string; rom_sha256?: string; vdp_registers?: number[] };
/** Onde a ROM compilada está rodando: no emulador do Studio (canônico) ou no Emulicious externo. */
export type SmsRuntimeSource = { kind: "studio" } | { kind: "emulicious"; play: string };
export function smsColor(value: number) {
  return `rgb(${(value & 3) * 85}, ${((value >> 2) & 3) * 85}, ${((value >> 4) & 3) * 85})`;
}
const hex = (n: number, width = 2) => n.toString(16).toUpperCase().padStart(width, "0");

export default function SmsRuntimePanel({ source, sha256 }: { source: SmsRuntimeSource | null; sha256?: string }) {
  const [sample, setSample] = useState<Sample | null>(null);
  const [message, setMessage] = useState("");
  const [tile, setTile] = useState(0);
  const [bank, setBank] = useState(0);
  const [page, setPage] = useState(0);
  const previous = useRef<{ frame: number; at: number } | null>(null);
  const play = source?.kind === "emulicious" ? source.play : null;
  const kind = source?.kind ?? null;
  useEffect(() => {
    if (!kind) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    previous.current = null;
    async function refresh() {
      try {
        const next = kind === "emulicious"
          ? await invoke<Sample>("smsforge_sample", { play })
          : await invoke<Omit<Sample, "fps">>("emulator_sms_sample").then(raw => {
            // FPS do emulador interno: quadros executados pelo core entre duas amostras.
            const at = performance.now(), last = previous.current;
            previous.current = { frame: raw.frame, at };
            const fps = last && at > last.at && raw.frame >= last.frame ? (raw.frame - last.frame) * 1000 / (at - last.at) : null;
            return { ...raw, fps };
          });
        if (alive) { setSample(next); setMessage(""); }
      } catch (error) {
        if (alive) { setSample(null); setMessage(String(error)); }
      } finally {
        if (alive) timer = setTimeout(() => void refresh(), 650);
      }
    }
    void refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [kind, play]);
  const vram = sample && atob(sample.vram), palette = sample && atob(sample.palette);
  const studio = kind !== "emulicious";
  const foreignRom = studio && !!sample?.rom_sha256 && !!sha256 && sample.rom_sha256 !== sha256;
  return <section aria-label={studio ? "Execução no emulador do Studio" : "Sessão ativa do Emulicious"} className="grid gap-4">
    <h2 className="text-xl font-semibold">{studio ? "Execução no emulador do Studio" : "Sessão do Emulicious (externo)"}</h2>
    {!sample && <p role="status">{message || (source ? "Aguardando a primeira amostra…" : "Compile e teste a ROM para acompanhar a execução.")}</p>}
    {foreignRom && <p role="alert" data-testid="sms-foreign-rom">O emulador está com outra ROM (SHA-256 {sample?.rom_sha256}). Teste a compilação atual para acompanhar este jogo.</p>}
    {sample && vram && palette && <div data-testid="sms-live" className="grid gap-4">
      <small className="break-all">ROM da sessão · SHA-256 {sample.rom_sha256 || sha256}</small>
      <div className="flex flex-wrap gap-6 font-mono"><span>{sample.running ? "Em execução" : "Pausado"}</span>
        <span title={studio ? "Quadros executados pelo core desde a carga da ROM" : "Quadros concluídos desde a conexão do observador"}>Quadros <b data-testid="sms-frame">{sample.frame}</b></span>
        <span>FPS <b data-testid="sms-fps">{sample.fps?.toFixed(1) ?? "…"}</b></span></div>
      {sample.vdp_registers && <p className="font-mono" data-testid="sms-vdp-registers" title="Registradores 0 a 15 do VDP (modo 4)">VDP {sample.vdp_registers.map((value, index) => `R${index}=${hex(value)}`).join(" ")}</p>}
      <section className="rounded-lg border border-slate-700 p-3"><h3>Tiles · VRAM de 16 KiB</h3>
        <div className="mt-2 flex items-center gap-4">
          <svg width="80" height="80" viewBox="0 0 8 8" shapeRendering="crispEdges" role="img" aria-label={`Tile ${tile} da VRAM`}>
            {Array.from({ length: 64 }, (_, i) => {
              const row = tile * 32 + (i >> 3) * 4, bit = 7 - i % 8;
              let index = 0;
              for (let plane = 0; plane < 4; plane++) index |= ((vram.charCodeAt(row + plane) >> bit) & 1) << plane;
              return <rect key={i} x={i % 8} y={i >> 3} width="1" height="1" fill={smsColor(palette.charCodeAt(bank * 16 + index))} />;
            })}
          </svg>
          <label>Tile <input aria-label="Índice do tile" className="w-20" type="number" min={0} max={511} value={tile}
            onChange={e => setTile(Math.min(511, Math.max(0, Math.trunc(Number(e.target.value)))))} /></label>
          <select aria-label="Paleta do tile" value={bank} onChange={e => setBank(Number(e.target.value))}><option value={0}>Cenário</option><option value={1}>Sprites</option></select>
        </div></section>
      <section className="rounded-lg border border-slate-700 p-3"><h3>Memória de trabalho · RAM de 8 KiB</h3>
        <label>Página <select value={page} onChange={e => setPage(Number(e.target.value))}>{Array.from({length: 128}, (_, p) =>
          <option key={p} value={p}>${hex(0xc000 + p * 64, 4)}</option>)}</select></label>
        <pre data-testid="sms-ram" className="mt-2 overflow-x-auto font-mono">{Array.from({length: 4}, (_, row) => {
          const offset = page * 64 + row * 16;
          return hex(0xc000 + offset, 4) + "   " + Array.from(atob(sample.ram).slice(offset, offset + 16), c => hex(c.charCodeAt(0))).join(" ");
        }).join("\n")}</pre></section>
    </div>}
  </section>;
}
