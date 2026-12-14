import { useEffect, useState } from "react";
import { studioVideoMode, type StudioVideoTarget } from "../../core/studioVideoMode";
import { useEditorStore } from "../../core/store/editorStore";
import { palettePlanContextKey, usePalettePlanStore } from "../../core/palettePlanStore";
import { validateSceneDraft, type DraftValidationResult } from "../../core/ipc/hwService";
import type { Scene } from "../../core/ipc/sceneService";
import { serializeSceneDraft } from "../../core/validation/liveValidationController";
import Dialog from "./Dialog";

const platforms = [
  ["md", "Mega Drive"], ["snes", "Super Nintendo"], ["nes", "Nintendo Entertainment System"],
  ["pcengine", "PC Engine"], ["gg", "Game Gear"], ["sms", "Master System"],
  ["gb", "Game Boy"], ["gbc", "Game Boy Color"], ["gba", "Game Boy Advance"],
] as const;

function videoTarget(id: string): StudioVideoTarget | null {
  return id === "megadrive" || id === "md" ? "megadrive" : id === "sms" || id === "snes" ? id : null;
}

function Budget({ label, result }: { label: string; result: DraftValidationResult }) {
  if (!result.ok) return <p>{label} · Não foi possível estimar. {result.error}</p>;
  const h = result.hw_status;
  if (h.analysis_mode === "native_c") return <p>{label} · O orçamento do código C exige medição no core.</p>;
  return <div>
    <p><strong>{label}</strong> · VRAM {h.vram_used}/{h.vram_limit} B · bancos {h.palette_banks_used}/{h.palette_banks_limit}
      {h.scanline_sprite_limit > 0 && <> · pico por linha {h.scanline_sprite_peak}/{h.scanline_sprite_limit}</>}
      {h.dma_limit > 0 && <> · DMA {h.dma_used}/{h.dma_limit} B/quadro</>}</p>
    {h.errors.map((error, i) => <p key={i}>Bloqueio · {error}</p>)}
    {h.warnings.map((warning, i) => <p key={i}>Aviso · {warning}</p>)}
  </div>;
}

function CompareDraft({ projectDir, scene, from, to }: {
  projectDir: string; scene: Scene; from: StudioVideoTarget; to: StudioVideoTarget;
}) {
  const [result, setResult] = useState<{ source: DraftValidationResult; destination: DraftValidationResult } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    async function compare() {
      try {
        const snapshot = serializeSceneDraft(scene);
        const source = await validateSceneDraft(projectDir, snapshot, from);
        if (cancelled) return;
        const destination = await validateSceneDraft(projectDir, snapshot, to);
        if (!cancelled) setResult({ source, destination });
      } catch (cause) {
        if (!cancelled) setError(String(cause));
      }
    }
    void compare();
    return () => { cancelled = true; };
  }, [projectDir, scene, from, to]);
  return <div role="status" className="max-h-40 overflow-auto" tabIndex={0} data-testid="port-budget">
    {error ? <p>Comparação indisponível · {error}</p> : result ? <>
      <Budget label={studioVideoMode(from).label} result={result.source} />
      <Budget label={studioVideoMode(to).label} result={result.destination} />
    </> : "Estimando o orçamento da cena nos dois consoles…"}
  </div>;
}

function PlatformComparison({ projectDir, source, destination, fixedRecipe }: Pick<Props, "projectDir" | "source" | "fixedRecipe"> & { destination: string }) {
  const scene = useEditorStore(s => !fixedRecipe && s.activeProjectDir === projectDir ? s.activeScene : null);
  const revision = useEditorStore(s => s.sceneRevision);
  const session = useEditorStore(s => s.projectSessionId);
  const width = useEditorStore(s => s.megadriveVideoWidth);
  const height = useEditorStore(s => s.megadriveVideoHeight);
  const key = useEditorStore(palettePlanContextKey);
  const plan = usePalettePlanStore(s => s.contextKey === key ? s.plan : null);
  const from = videoTarget(source), to = videoTarget(destination);
  if (!destination) return null;
  if (!from || !to) return <p>Destino de planejamento. Comparação e conversão ainda sem integração.</p>;
  const profile = (id: StudioVideoTarget) => {
    const mode = studioVideoMode(id, width, height);
    return `${mode.label} · ${mode.width} × ${mode.height} · ${mode.paletteBanks} bancos de edição · limite de ${mode.spriteLimit} peças`;
  };
  return <section aria-label="Comparação de consoles" data-testid="port-comparison" className="grid gap-1 text-xs">
    <strong>Comparação sem gravar · Experimental</strong>
    <p>Atual · {profile(from)}</p><p>Destino · {profile(to)}</p>
    {scene && plan && plan.scene_id === scene.scene_id ? <p>Plano atual · {plan.resources.length} recursos de paleta · {Object.keys(plan.entity_banks).length} vínculos de banco · {plan.diagnostics.length} diagnósticos.</p>
      : <p>Plano de paletas da origem indisponível.</p>}
    {scene && <CompareDraft key={JSON.stringify([projectDir, session, revision, from, to])}
      projectDir={projectDir} scene={scene} from={from} to={to} />}
    {scene ? <p>Estimativas da cena. A comparação não cria variantes. Confirme paletas, vínculos e custo final ao compilar e testar no destino.</p>
      : <p>{fixedRecipe ? "A receita SMSForge permanece no Master System. O destino é apenas um plano." : "Abra uma cena para comparar o orçamento."}</p>}
  </section>;
}

interface Props {
  projectDir: string;
  projectName: string;
  source: string;
  onClose: () => void;
  fixedRecipe?: boolean;
  change?: { target: StudioVideoTarget; apply: () => void };
}

export default function PlatformPortDialog({ projectDir, projectName, source, onClose, change, fixedRecipe }: Props) {
  const origin = source === "megadrive" ? "md" : source;
  const options = platforms.filter(([id]) => id !== origin);
  const key = "rds.port-target.v1:" + projectDir;
  const [target, setTarget] = useState<string>(() => {
    if (change) return change.target === "megadrive" ? "md" : change.target;
    try {
      const saved = localStorage.getItem(key);
      return options.find(([id]) => id === saved)?.[0] ?? "";
    } catch { return ""; }
  });
  const [error, setError] = useState("");
  const originName = platforms.find(([id]) => id === origin)?.[1] ?? source;
  return <Dialog open title={change ? "Trocar console de compilação" : "Portar para outra plataforma"} onClose={onClose} testId="port-dialog">
    <form className="grid gap-3" onSubmit={e => {
      e.preventDefault();
      if (!options.some(([id]) => id === target)) return;
      if (change) { change.apply(); onClose(); return; }
      try { localStorage.setItem(key, target); onClose(); }
      catch { setError("O Studio não conseguiu guardar o destino neste dispositivo."); }
    }}>
      <p><strong>{projectName}</strong> · Origem: {originName}</p>
      <label className="rds-start-name">Plataforma de destino
        <select disabled={!!change} data-testid="port-destination" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="" disabled>Escolha o destino</option>
          {options.map(([id,label]) => <option key={id} value={id}>{label} ({id.toUpperCase()})</option>)}
        </select>
      </label>
      <PlatformComparison projectDir={projectDir} source={source} destination={target} fixedRecipe={fixedRecipe} />
      {change ? <p>A troca grava o console no projeto, encerra o teste e exige uma nova ROM. Os recursos originais são mantidos.</p>
        : <p>Salvar destino guarda apenas a preferência neste dispositivo. O console de compilação e o jogo permanecem intactos.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose}>Cancelar</button>
        <button className="rds-start-primary" data-testid="port-save" disabled={!target}>{change ? "Trocar console" : "Salvar destino"}</button></div>
    </form>
  </Dialog>;
}
