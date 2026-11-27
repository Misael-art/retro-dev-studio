import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import PlatformPortDialog from "./PlatformPortDialog";
import SmsFightArena, { type Positions, type ArenaArt } from "./SmsFightArena";
import Dialog from "./Dialog";

import LogicAuthoringWorkspace from "../nodegraph/LogicAuthoringWorkspace";
import UnifiedTopBar from "./UnifiedTopBar";
import WorkspaceActivityBar from "./WorkspaceActivityBar";
import { getWorkspaceSurface } from "../../core/surfaceRegistry";
import type { EditorWorkspace } from "../../core/store/editorStore";
import SmsRuntimePanel from "./SmsRuntimePanel";
import { SmsPalettes, SmsRoundCode, SmsRoundNodes } from "./SmsAuthoring";

interface Project {
  palettes?: number[][];
  round_source?: string;
  directory: string;
  name: string;
  arena?: Positions;
  art?: ArenaArt;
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
  sms_header_verified?: boolean;
}

export default function SmsForgeProject({ visible, onClose, createMode = false, initialDirectory, onOpened }: { initialDirectory?: string; onOpened?: () => void; visible: boolean; onClose: () => void; createMode?: boolean }) {
  const [area, setArea] = useState<EditorWorkspace>("scene");
  const [session, setSession] = useState<{ play: string; sha256: string } | null>(null);
  const [directory, setDirectory] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [variant, setVariant] = useState("");
  const [cartridge, setCartridge] = useState<Cartridge | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const [showPort, setShowPort] = useState(false);
  const [gameName, setGameName] = useState("");
  const [parent, setParent] = useState<string | null>(null);
  const [history, setHistory] = useState<Positions[]>([]);
  const [index, setIndex] = useState(0);
  const current = history[index];
  const dirty = !!current && !!project?.arena && (current.p1 !== project.arena.p1 || current.p2 !== project.arena.p2);
  function edit(next: Positions) {
    if (current?.p1 === next.p1 && current?.p2 === next.p2) return;
    const edits = [...history.slice(0, index + 1), next];
    setHistory(edits); setIndex(edits.length - 1); setCartridge(null); setStatus(""); setError("");
  }
  function loadProject(data: Project) {
    setSession(null);
    setArea(data.arena ? "scene" : "game"); onOpened?.();
    setDirectory(data.directory); setProject(data); setHistory(data.arena ? [data.arena] : []); setIndex(0);
    setCartridge(null); setStatus(""); setError("");
    setVariant(data.arena ? ".mddev/project.json" : data.variants.length === 1 ? data.variants[0].path : "");
  }
  useEffect(() => {
    if (!initialDirectory) return;
    let alive = true;
    setDirectory(initialDirectory); setBusy(true);
    invoke<Project>("smsforge_open", { directory: initialDirectory }).then(data => { if (alive) loadProject(data); })
      .catch(cause => { if (alive) setError(String(cause)); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
    // Opening a path is a single transition, independent of edits in the current document.
  }, [initialDirectory]);
  async function save() {
    if (!dirty || !project) return;
    await invoke("smsforge_save_arena", { directory: project.directory, previous: project.arena, next: current });
    setProject({ ...project, arena: current });
    setStatus("Arena salva no jogo.");
  }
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
    loadProject(data);
  }
  async function build() {
    if (!project || !variant) return;
    setCartridge(null);
    await save();
    setStatus("Verificando a margem do host e compilando com o SMSForge…");
    const result = await invoke<Cartridge>("smsforge_build", { directory: project.directory, variant });
    setCartridge(result); setStatus("ROM compilada e SHA-256 conferido.");
  }

  function close() { if (!dirty || window.confirm("Fechar sem salvar a arena?")) onClose(); }
  function unavailable(id: EditorWorkspace) {
    if (id === "game") return;
    if (id === "artstudio" && project?.palettes) return;
    if (project?.arena && ["scene", "explorer", "logic"].includes(id)) return;
    return "Sem suporte nesta variante do Master System.";
  }
  const content = <div className="rds-sms-content grid gap-4">
      {createMode && !project && <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void action(async () => loadProject(await invoke<Project>("smsforge_create_fighter", { parent, name: gameName.trim() }))); }}>
        <strong>Novo jogo de luta · Sega Master System</strong>
        <label className="rds-start-name">Nome do jogo<input required maxLength={64} autoFocus data-testid="sms-game-name" value={gameName} disabled={busy} onChange={e => setGameName(e.target.value)} /></label>
        <small>{parent ?? "~/RetroDevStudio-work/projects"} / {gameName.trim() || "…"}</small>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void action(async () => {
          const path = await open({ directory: true, title: "Onde criar o jogo?" }); if (typeof path === "string") setParent(path);
        })}>Escolher pasta de destino…</button>
        <button className="rds-start-primary" data-testid="sms-create-game" disabled={busy || !gameName.trim()}>Criar jogo de luta</button></div>
      </form>}
      {!createMode && !project && <>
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
      </>}
      {area === "game" && project && <SmsRuntimePanel key={session?.play ?? "idle"} play={session?.play ?? null} sha256={session?.sha256} />}
      {area === "artstudio" && project?.palettes && <SmsPalettes tables={project.palettes} busy={busy} save={(bank, slot, next) => void action(async () => {
        const previous = project.palettes![bank][slot];
        if (next === previous) return;
        const palettes = await invoke<number[][]>("smsforge_save_color", { directory: project.directory, bank, slot, previous, next });
        setCartridge(null); setProject({ ...project, palettes });
        const updated = await invoke<Project>("smsforge_open", { directory: project.directory });
        setProject({ ...project, art: updated.art, palettes }); setStatus("Cor salva no recurso do round.");
      })} />}
      {project?.arena && current && <>
        {area === "scene" && project.art && <SmsFightArena art={project.art} value={current} onChange={edit} disabled={busy} />}
        {area === "logic" && <div className="h-[min(56vh,550px)] min-h-72"><LogicAuthoringWorkspace showNativePoses={false}
          nodes={<SmsRoundNodes value={current} edit={edit} busy={busy} />}
          code={<SmsRoundCode key={current.p1 + "/" + current.p2} value={current} edit={edit} source={project.round_source} busy={busy} />} /></div>}
        {area === "explorer" && <SmsRoundCode key={current.p1 + "/" + current.p2} value={current} edit={edit} source={project.round_source} busy={busy} />}
        {["scene","logic","explorer"].includes(area) &&
        <div className="flex flex-wrap gap-2">{(["Desfazer", "Refazer"] as const).map((label,i) => <button type="button" key={label}
          disabled={busy || (i ? index === history.length-1 : index === 0)} onClick={() => {setIndex(index+(i ? 1 : -1));setCartridge(null);setStatus("");}}>{label}</button>)}
          <button type="button" data-testid="sms-arena-save" disabled={busy || !dirty} onClick={() => void action(save)}>Salvar arena</button>
        </div>}
      </>}
      {project && <>
        {!project.arena && <>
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
        </>}
        <div className="flex flex-wrap gap-2">
          <button className="rds-start-primary" data-testid="smsforge-build" disabled={busy || !variant} onClick={() => void action(build)}>Compilar ROM .sms</button>
          <button data-testid="smsforge-play" disabled={busy || !cartridge} onClick={() => void action(async () => {
            if (!cartridge) return;
            const id = await invoke<string>("smsforge_play", { session: cartridge.session });
            setSession(id ? { play: id, sha256: cartridge.sha256 } : null); setArea("game");
            setStatus("Emulicious iniciado com a ROM desta compilação.");
          })}>Testar no Emulicious</button>
          <button type="button" data-testid="smsforge-port" disabled={busy} onClick={() => setShowPort(true)}>Portar…</button>
        </div>
      </>}
      {status && <p role="status" data-testid="smsforge-status">{status}</p>}
      {error && <p role="alert" className="rds-start-error whitespace-pre-wrap break-words">{error}</p>}
      {cartridge && <details className="rds-start-more" data-testid="smsforge-receipt">
        <summary>Recibo da ROM Master System · {(cartridge.bytes / 1024).toLocaleString()} KiB</summary>
        <dl className="grid gap-1 break-all"><dt>Cartucho</dt><dd>{cartridge.rom}</dd><dt>SHA-256</dt><dd>{cartridge.sha256}</dd><dt>Log</dt><dd>{cartridge.log}</dd><dt>Hardware de destino</dt><dd>Sega Master System{cartridge.sms_header_verified ? " · cabeçalho do cartucho conferido" : ""}</dd></dl>
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{cartridge.log_excerpt}</pre>
      </details>}
      {showPort && project && <PlatformPortDialog key={project.directory} projectDir={project.directory} projectName={project.name} source="sms" onClose={() => setShowPort(false)} />}
    </div>;
  if (!project) return <Dialog open={visible} title="Master System · SMSForge" description="Abra ou crie um jogo de Master System."
    onClose={close} closeDisabled={busy} closeOnEscape={!busy} testId="smsforge-dialog">{content}</Dialog>;
  if (!visible) return null;
  return <div className="flex h-screen flex-col bg-[var(--rds-surface-base,#090c12)] text-[var(--rds-text-primary,#e2e8f0)]" data-testid="sms-workspace">
    <UnifiedTopBar appName="RetroDev Studio" breadcrumbs={[project.name, getWorkspaceSurface(area).label]}
      primaryContent={<span className="rounded-full bg-teal-200 px-2 py-1 text-xs font-bold text-slate-900" title="Hardware de destino: Sega Master System">SMS</span>}
      menuSections={[{ title: "Projeto", actions: [
        { label: "Salvar arena", disabled: busy || !dirty, onClick: () => void action(save) },
        { label: "Portar…", disabled: busy, onClick: () => setShowPort(true) },
        { label: "Fechar projeto", disabled: busy, onClick: close },
      ] }]} rightContent={<span className="text-xs text-slate-400">Sega Master System · {project.arena ? "Luta G6e · " : ""}SDCC</span>} />
    <div className="flex min-h-0 flex-1"><WorkspaceActivityBar activeWorkspace={area} handleWorkspaceSelect={setArea} unavailable={unavailable} />
      <main className="min-w-0 flex-1 overflow-auto p-4" aria-label={getWorkspaceSurface(area).label}>
        <div className="mx-auto grid max-w-5xl gap-4"><h1 className="text-sm font-semibold text-slate-400">{getWorkspaceSurface(area).label}</h1>{content}</div>
      </main>
    </div>
  </div>;
}
