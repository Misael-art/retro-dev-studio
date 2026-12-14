import { useState } from "react";
import { studioVideoMode, type StudioVideoTarget } from "../../core/studioVideoMode";
import { useEditorStore } from "../../core/store/editorStore";
import { palettePlanContextKey, usePalettePlanStore } from "../../core/palettePlanStore";
import { nodeTranslationReason } from "../../core/nodegraph/nodeEngine";
import { deserializeNodeGraph } from "../../core/nodegraph/nodeDefinitions";
import Dialog from "./Dialog";

const platforms = [
  ["md", "Mega Drive"], ["snes", "Super Nintendo"], ["nes", "Nintendo Entertainment System"],
  ["pcengine", "PC Engine"], ["gg", "Game Gear"], ["sms", "Master System"],
  ["gb", "Game Boy"], ["gbc", "Game Boy Color"], ["gba", "Game Boy Advance"],
] as const;

function videoTarget(id: string): StudioVideoTarget | null {
  return id === "megadrive" || id === "md" ? "megadrive" : id === "sms" || id === "snes" ? id : null;
}

function PlatformComparison({ projectDir, source, destination }: { projectDir: string; source: string; destination: string }) {
  const scene = useEditorStore(s => s.activeProjectDir === projectDir ? s.activeScene : null);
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
  const issues = new Set<string>();
  for (const entity of scene?.entities ?? []) {
    const logic = entity.components.logic;
    if (logic?.graph) {
      for (const node of deserializeNodeGraph(logic.graph).nodes) {
        const reason = nodeTranslationReason(to, node.type);
        if (reason) issues.add(`${entity.display_name || entity.entity_id} · ${reason}`);
      }
    } else if (logic?.graph_ref) issues.add(`${entity.entity_id} · confira a lógica externa.`);
    if (to !== "megadrive" && entity.components.path) issues.add(`${entity.entity_id} · trajetória sem emissão neste console.`);
    if (to !== "megadrive" && entity.components.pose_attachment) issues.add(`${entity.entity_id} · encaixe de pose requer Mega Drive.`);
  }
  return <section aria-label="Comparação de consoles" data-testid="port-comparison" className="grid gap-1 text-xs">
    <strong>Comparação sem gravar · Experimental</strong>
    <p>Atual · {profile(from)}</p><p>Destino · {profile(to)}</p>
    {scene && plan && plan.scene_id === scene.scene_id ? <p>Plano atual · {plan.resources.length} recursos de paleta · {Object.keys(plan.entity_banks).length} vínculos de banco · {plan.diagnostics.length} diagnósticos.</p>
      : <p>Plano de paletas da origem indisponível.</p>}
    {issues.size > 0 && <ul className="max-h-32 overflow-auto">{Array.from(issues, issue => <li key={issue}>{issue}</li>)}</ul>}
    <p>O custo real, as paletas e os vínculos do destino exigem nova validação. Esta comparação não cria variantes nem adapta os recursos.</p>
  </section>;
}

interface Props {
  projectDir: string;
  projectName: string;
  source: string;
  onClose: () => void;
  change?: { target: StudioVideoTarget; apply: () => void };
}

export default function PlatformPortDialog({ projectDir, projectName, source, onClose, change }: Props) {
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
      <PlatformComparison projectDir={projectDir} source={source} destination={target} />
      {change ? <p>A troca grava o console no projeto, encerra o teste e exige uma nova ROM. Os recursos originais são mantidos.</p>
        : <p>Salvar destino guarda apenas a preferência neste dispositivo. O console de compilação e o jogo permanecem intactos.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose}>Cancelar</button>
        <button className="rds-start-primary" data-testid="port-save" disabled={!target}>{change ? "Trocar console" : "Salvar destino"}</button></div>
    </form>
  </Dialog>;
}
