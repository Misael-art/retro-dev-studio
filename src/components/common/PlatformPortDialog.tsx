import { useState } from "react";
import Dialog from "./Dialog";

const platforms = [
  ["md", "Mega Drive"], ["snes", "Super Nintendo"], ["nes", "Nintendo Entertainment System"],
  ["pcengine", "PC Engine"], ["gg", "Game Gear"], ["sms", "Master System"],
  ["gb", "Game Boy"], ["gbc", "Game Boy Color"], ["gba", "Game Boy Advance"],
] as const;

interface Props {
  projectDir: string;
  projectName: string;
  source: string;
  onClose: () => void;
}

export default function PlatformPortDialog({ projectDir, projectName, source, onClose }: Props) {
  const origin = source === "megadrive" ? "md" : source;
  const options = platforms.filter(([id]) => id !== origin);
  const key = "rds.port-target.v1:" + projectDir;
  const [target, setTarget] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(key);
      return options.find(([id]) => id === saved)?.[0] ?? "";
    } catch { return ""; }
  });
  const [error, setError] = useState("");
  const originName = platforms.find(([id]) => id === origin)?.[1] ?? source;
  return <Dialog open title="Portar para outra plataforma" onClose={onClose} testId="port-dialog">
    <form className="grid gap-3" onSubmit={e => {
      e.preventDefault();
      if (!options.some(([id]) => id === target)) return;
      try { localStorage.setItem(key, target); onClose(); }
      catch { setError("O Studio não conseguiu guardar o destino neste dispositivo."); }
    }}>
      <p><strong>{projectName}</strong> · Origem: {originName}</p>
      <label className="rds-start-name">Plataforma de destino
        <select data-testid="port-destination" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="" disabled>Escolha o destino</option>
          {options.map(([id,label]) => <option key={id} value={id}>{label} ({id.toUpperCase()})</option>)}
        </select>
      </label>
      <p>O destino fica salvo para este projeto neste dispositivo. A conversão do jogo e o build para o novo hardware virão em uma etapa futura.</p>
      {error && <p role="alert">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose}>Cancelar</button>
        <button className="rds-start-primary" data-testid="port-save" disabled={!target}>Salvar destino</button></div>
    </form>
  </Dialog>;
}
