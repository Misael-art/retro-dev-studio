import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import PlatformPortDialog from "./PlatformPortDialog";
import { fighterPositions, smsFightScene, type Positions, type ArenaArt, type SmsRoundProfile } from "../../core/smsFightScene";
import type { BuildFreshness } from "../../core/buildFreshness";
import Dialog from "./Dialog";

import { useEditorStore, type EditorWorkspace } from "../../core/store/editorStore";
import SmsRuntimePanel, { type SmsRuntimeSource } from "./SmsRuntimePanel";
import { SmsPalettes, SmsRoundCode } from "./SmsAuthoring";

interface Project {
  palettes?: number[][];
  round_source?: string;
  directory: string;
  name: string;
  arena?: Positions;
  round_profile?: SmsRoundProfile;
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

export type SmsMode = "open" | "create" | { directory: string };
export function useSmsProject({ mode, setArea, onOpened, onCancel, runInStudio }: {
  mode: SmsMode | null; setArea: (area: EditorWorkspace) => void;
  onOpened: () => void; onCancel: () => void;
  /** Carrega a ROM no emulador do Studio (mesmo caminho do Game View); `false` quando falha. */
  runInStudio?: (rom: string, sourceLabel: string) => Promise<boolean>;
}) {
  const visible = mode !== null;
  const createMode = mode === "create";
  const initialDirectory = typeof mode === "object" ? mode?.directory : undefined;
  const [session, setSession] = useState<{ source: SmsRuntimeSource; sha256: string } | null>(null);
  const [directory, setDirectory] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [variant, setVariant] = useState("");
  const [cartridge, setCartridge] = useState<Cartridge | null>(null);
  const buildRevision = useRef<number | null>(null);
  const revision = useEditorStore(state => state.sceneRevision);
  const operation = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const [showPort, setShowPort] = useState(false);
  const [gameName, setGameName] = useState("");
  const [parent, setParent] = useState<string | null>(null);
  const scene = useEditorStore(state => state.activeScene);
  const undoCount = useEditorStore(state => state.undoStack.length);
  const redoCount = useEditorStore(state => state.redoStack.length);
  const current = project?.arena && scene?.scene_id === "round" ? fighterPositions(scene) : null;
  const profile = project?.round_profile ? scene?.sms_round_profile : undefined;
  const profileDirty = !!profile && JSON.stringify(profile) !== JSON.stringify(project?.round_profile);
  const dirty = !!current && !!project?.arena && (current.p1 !== project.arena.p1 || current.p2 !== project.arena.p2 || profileDirty);
  function edit(next: Positions, nextProfile = profile) {
    if (!current || busy || (current.p1 === next.p1 && current.p2 === next.p2 && JSON.stringify(profile) === JSON.stringify(nextProfile))) return;
    const updated = smsFightScene(next, nextProfile);
    useEditorStore.getState().replaceScenesWithHistory(updated, updated);
    setCartridge(null); setStatus(""); setError("");
  }
  function loadProject(data: Project) {
    setBusy(false);
    onOpened();
    const editor = useEditorStore.getState();
    editor.setProjectSourceKind(data.arena ? "sms_fighter" : "sms_manifest");
    editor.setEditorMode("select"); editor.setActiveBrush(null);
    editor.setActiveScenePath(data.arena ? ".mddev/project.json" : "");
    editor.setActiveScene(data.arena ? smsFightScene(data.arena, data.round_profile) : null);
    editor.setSelectedEntityId(data.arena ? "p1" : null);
    editor.setActiveLayerId(null);
    setSession(null);
    setArea(data.arena ? "scene" : "game");
    setDirectory(data.directory); setProject(data);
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
    if (!dirty || !project || !current) return;
    await invoke("smsforge_save_arena", {
      directory: project.directory, previous: project.arena, next: current,
      ...(profileDirty ? { previousProfile: project.round_profile, nextProfile: profile } : {}),
    });
    setProject(active => active?.directory === project.directory ? { ...active, arena: current, round_profile: profile ?? active.round_profile } : active);
    setStatus("Arena salva no jogo.");
  }
  async function action(work: () => Promise<unknown>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError("");
    try { await work(); }
    catch (cause) { setError(String(cause)); setStatus(""); }
    finally { operation.current = false; setBusy(false); }
  }

  function changeDirectory(value: string) {
    setDirectory(value); setError("");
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
    setStatus("Verificando a margem do host e compilando a ROM com SDCC…");
    const result = await invoke<Cartridge>("smsforge_build", { directory: project.directory, variant });
    if (useEditorStore.getState().sceneRevision !== revision) throw new Error("A cena mudou durante a compilação. Compile a edição atual.");
    buildRevision.current = revision;
    setCartridge(result); setStatus("ROM compilada e SHA-256 conferido.");
    return result;
  }

  function reset() {
    if (useEditorStore.getState().projectSourceKind.startsWith("sms_")) {
      const editor = useEditorStore.getState();
      editor.setProjectSourceKind(""); editor.setActiveScenePath(""); editor.setActiveScene(null); editor.setSelectedEntityId(null);
    }
    setProject(null); setDirectory(""); setSession(null); setCartridge(null);
    setVariant(""); setStatus(""); setError(""); setShowPort(false); setGameName(""); setParent(null);
  }
  function stepHistory(delta: -1 | 1) {
    if (busy || !current || (delta < 0 ? !undoCount : !redoCount)) return;
    const editor = useEditorStore.getState();
    if (delta < 0) editor.undo(); else editor.redo();
    setCartridge(null); setStatus("");
  }
  function unavailable(id: EditorWorkspace) {
    if (id === "game") return;
    if (id === "artstudio" && project?.palettes) return;
    if (id === "retrofx" && profile) return;
    if (project?.arena && ["scene", "explorer", "logic"].includes(id)) return;
    return "Sem suporte nesta variante do Master System.";
  }
  async function play(receipt: Cartridge) {
    if (!runInStudio) return playExternal(receipt);
    setSession(null);
    if (!await runInStudio(receipt.rom, `Master System · ${receipt.name}`)) {
      throw new Error("O emulador do Studio não carregou a ROM. Confira o console e a instalação do core Libretro.");
    }
    setSession({ source: { kind: "studio" }, sha256: receipt.sha256 });
    setArea("game"); setStatus("ROM desta compilação em execução no emulador do Studio.");
  }
  async function playExternal(receipt: Cartridge) {
    const id = await invoke<string>("smsforge_play", { session: receipt.session });
    setSession(id ? { source: { kind: "emulicious", play: id }, sha256: receipt.sha256 } : null);
    setArea("game"); setStatus("Emulicious externo iniciado com a ROM desta compilação.");
  }
  const form = <div className="grid gap-4">
      {createMode && <form className="grid gap-2" onSubmit={e => { e.preventDefault(); void action(async () => loadProject(await invoke<Project>("smsforge_create_fighter", { parent, name: gameName.trim() }))); }}>
        <strong>Novo jogo de luta · Sega Master System</strong>
        <label className="rds-start-name">Nome do jogo<input required maxLength={64} autoFocus data-testid="sms-game-name" value={gameName} disabled={busy} onChange={e => setGameName(e.target.value)} /></label>
        <small>{parent ?? "~/RetroDevStudio-work/projects"} / {gameName.trim() || "…"}</small>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void action(async () => {
          const path = await open({ directory: true, title: "Onde criar o jogo?" }); if (typeof path === "string") setParent(path);
        })}>Escolher pasta de destino…</button>
        <button className="rds-start-primary" data-testid="sms-create-game" disabled={busy || !gameName.trim()}>Criar jogo de luta</button></div>
      </form>}
      {!createMode && <>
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
      {error && <p role="alert" className="rds-start-error">{error}</p>}
    </div>;
  const palettes = project?.palettes ? <SmsPalettes tables={project.palettes} busy={busy} save={(bank, slot, next) => void action(async () => {
        const previous = project.palettes![bank][slot];
        if (next === previous) return;
        const palettes = await invoke<number[][]>("smsforge_save_color", { directory: project.directory, bank, slot, previous, next });
        setCartridge(null); setProject(active => active?.directory === project.directory ? { ...active, palettes } : active);
        const updated = await invoke<Project>("smsforge_open", { directory: project.directory });
        setProject(active => active?.directory === project.directory ? { ...active, art: updated.art, palettes } : active); setStatus("Cor salva no recurso do round.");
      })} /> : null;
  const code = project?.arena && current ? <SmsRoundCode key={JSON.stringify([current, profile])}
    value={current} profile={profile} edit={edit} source={project.round_source} busy={busy} /> : null;
  const currentCartridge = cartridge && buildRevision.current === revision ? cartridge : null;
  const buildFreshness: BuildFreshness = currentCartridge
    ? { kind: "built-not-running", label: "ROM atual compilada · SHA-256 conferido" }
    : cartridge || dirty
      ? { kind: "rebuild-needed", label: "Prévia atualizada · recompilação necessária" }
      : { kind: "no-build", label: "Aguardando build do projeto" };
  const test = <div className="rds-sms-content grid gap-4 p-3">
      <SmsRuntimePanel key={session ? session.source.kind === "emulicious" ? session.source.play : `studio:${session.sha256}` : "idle"}
        source={session?.source ?? null} sha256={session?.sha256} />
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
          <button data-testid="smsforge-play" disabled={busy || !currentCartridge} onClick={() => void action(async () => {
            if (currentCartridge) await play(currentCartridge);
          })}>Testar no Studio</button>
          {runInStudio && <button type="button" data-testid="smsforge-play-external" disabled={busy || !currentCartridge}
            title="Opcional: abre a mesma ROM no Emulicious instalado com o SMSForge" onClick={() => void action(async () => {
            if (currentCartridge) await playExternal(currentCartridge);
          })}>Abrir no Emulicious (externo)</button>}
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
      {showPort && project && <PlatformPortDialog key={project.directory} projectDir={project.directory} projectName={project.name} source="sms" fixedRecipe onClose={() => setShowPort(false)} />}
    </div>;
  const feedback = <>{status && <p role="status" data-testid="smsforge-status">{status}</p>}
    {error && <p role="alert" className="rds-start-error">{error}</p>}</>;
  const chooser = visible ? <Dialog open title="Master System · SMSForge"
    description="Abra ou crie um jogo de Master System." onClose={onCancel} closeDisabled={busy}
    closeOnEscape={!busy} testId="smsforge-dialog">{form}</Dialog> : null;
  return {
    project, current, profile, edit, session, currentCartridge, buildFreshness, busy, dirty, status, error, chooser, test, code, palettes, feedback, unavailable, save, reset, action,
    canUndo: Boolean(current && undoCount), canRedo: Boolean(current && redoCount), stepHistory, canBuild: Boolean(variant) && !busy,
    buildAndRun: () => action(async () => { const result = await build(); if (result) await play(result); }),
  };
}
