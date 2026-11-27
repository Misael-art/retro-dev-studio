import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import Dialog from "./Dialog";

interface Project {
  directory: string;
  name: string;
  variants: { path: string; label: string }[];
}
interface Cartridge {
  name: string;
  session: string;
  variant: string;
  rom: string;
  sha256: string;
  bytes: number;
  log: string;
  log_excerpt: string;
}

export default function SmsForgeProject({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [directory, setDirectory] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [variant, setVariant] = useState("");
  const [cartridge, setCartridge] = useState<Cartridge | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function action(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await work(); }
    catch (cause) { setError(String(cause)); setStatus(""); }
    finally { setBusy(false); }
  }

  function changeDirectory(value: string) {
    setDirectory(value); setProject(null); setVariant(""); setCartridge(null); setStatus(""); setError("");
  }
  async function inspect(path: string) {
    changeDirectory(path);
    const data = await invoke<Project>("smsforge_open", { directory: path });
    setDirectory(data.directory);
    setProject(data);
    setVariant(data.variants.length === 1 ? data.variants[0].path : "");
  }
  async function build() {
    if (!project || !variant) return;
    setCartridge(null);
    setStatus("Verificando a margem do host e compilando com o SMSForge…");
    const result = await invoke<Cartridge>("smsforge_build", { directory: project.directory, variant });
    setCartridge(result); setStatus("ROM compilada e SHA-256 conferido.");
  }

  return <Dialog open={visible} title="Master System · SMSForge" description="Compile uma variante do projeto e teste o cartucho no Emulicious. Build isolado no Linux."
    onClose={onClose} closeDisabled={busy} closeOnEscape={!busy} testId="smsforge-dialog">
    <div className="grid gap-3">
      <form className="grid gap-2" onSubmit={e => { e.preventDefault(); if (!busy && directory.trim()) void action(() => inspect(directory.trim())); }}>
        <label className="rds-start-name">Pasta do projeto SMSForge
          <input data-testid="smsforge-path" value={directory} placeholder="Pasta que contém .mddev/project.json"
            onChange={e => changeDirectory(e.target.value)} disabled={busy} />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void action(async () => {
            const path = await open({ directory: true, multiple: false, title: "Abrir projeto SMSForge" });
            if (typeof path === "string") await inspect(path);
          })}>Selecionar pasta…</button>
          <button type="submit" data-testid="smsforge-open" disabled={busy || !directory.trim()}>Abrir projeto</button>
        </div>
      </form>
      {project && <>
        <label className="rds-start-name">Variante de {project.name}
          <select data-testid="smsforge-variant" value={variant} disabled={busy} onChange={e => {
            setVariant(e.target.value); setCartridge(null); setStatus(""); setError("");
          }}>
            <option value="" disabled>Escolha a variante de jogo</option>
            {project.variants.map(v => <option key={v.path} value={v.path}>{v.label}</option>)}
          </select>
        </label>
        <button type="button" disabled={busy} onClick={() => void action(async () => {
          const file = await open({ multiple: false, filters: [{ name: "Manifesto da variante", extensions: ["json"] }] });
          if (typeof file !== "string") return;
          const prefix = project.directory + "/";
          if (!file.startsWith(prefix)) throw new Error("Escolha um manifesto dentro da pasta deste jogo.");
          const path = file.slice(prefix.length);
          if (!project.variants.some(v => v.path === path)) {
            setProject({ ...project, variants: [...project.variants, { path, label: path }] });
          }
          setVariant(path); setCartridge(null); setStatus("");
        })}>Escolher outro manifesto…</button>
        {variant && <small className="break-all">{variant}</small>}
        <div className="flex flex-wrap gap-2">
          <button className="rds-start-primary" data-testid="smsforge-build" disabled={busy || !variant} onClick={() => void action(build)}>Compilar ROM .sms</button>
          <button data-testid="smsforge-play" disabled={busy || !cartridge} onClick={() => void action(async () => {
            if (!cartridge) return;
            await invoke("smsforge_play", { session: cartridge.session });
            setStatus("Emulicious iniciado com a ROM desta compilação.");
          })}>Testar no Emulicious</button>
        </div>
      </>}
      {status && <p role="status" data-testid="smsforge-status">{status}</p>}
      {error && <p role="alert" className="rds-start-error whitespace-pre-wrap break-words">{error}</p>}
      {cartridge && <details className="rds-start-more" data-testid="smsforge-receipt">
        <summary>Recibo da ROM · {(cartridge.bytes / 1024).toLocaleString()} KiB</summary>
        <dl className="grid gap-1 break-all"><dt>Cartucho</dt><dd>{cartridge.rom}</dd><dt>SHA-256</dt><dd>{cartridge.sha256}</dd><dt>Log</dt><dd>{cartridge.log}</dd></dl>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{cartridge.log_excerpt}</pre>
      </details>}
    </div>
  </Dialog>;
}
