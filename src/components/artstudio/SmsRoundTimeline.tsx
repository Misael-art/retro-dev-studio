import { useState, type ReactNode } from "react";
import type { Entity } from "../../core/ipc/sceneService";
import { SmsAtlasPose, useSmsPoseCatalog } from "../common/SmsAuthoring";
import CharacterTimelinePanel from "./CharacterTimelinePanel";

const thrustStages = [
  ["PREPARE", "Preparação"],
  ["THRUST", "Estocada"],
  ["RECOVER", "Recuperação"],
] as const;

export default function SmsRoundTimeline({ directory, entity, properties, onAnimateInScene }: {
  directory: string;
  entity: Entity;
  properties: ReactNode;
  onAnimateInScene?: () => void;
}) {
  const { catalog, error } = useSmsPoseCatalog(directory);
  const [costume, setCostume] = useState(entity.entity_id === "p2" ? 1 : 0);
  const [right, setRight] = useState(entity.entity_id !== "p2");
  const poses = thrustStages.flatMap(([symbol, label]) => {
    const entry = catalog.find(pose => pose.symbol === symbol);
    return entry ? [{ id: symbol.toLowerCase(), image: entry.index, label }] : [];
  });
  if (error) return <p role="alert" className="p-3">{error}</p>;
  if (!catalog.length) return <p role="status" className="p-3">Carregando as poses do golpe…</p>;
  if (poses.length !== thrustStages.length) {
    return <p role="alert" className="p-3">A receita não contém as três poses esperadas da estocada.</p>;
  }

  return <div data-testid="sms-attack-poses" className="h-full min-h-0">
    <CharacterTimelinePanel entity={entity} onAnimateInScene={onAnimateInScene} inspection={{
      animation: "Estocada forte",
      poses,
      reason: "A duração e a sequência do golpe ainda são definidas no C da receita.",
      preview: (pose, zoom) => <SmsAtlasPose key={`${pose.image}-${costume}-${right}`} directory={directory}
        index={pose.image} costume={costume} right={right} label={pose.label} zoom={zoom} />,
      controls: (pose, select) => <div className="grid gap-2">
        <label className="grid gap-1">Pose
          <select aria-label="Pose do atlas SMS" value={pose.id} className="rounded border bg-[var(--rds-surface-input)]"
            onChange={event => {
              const next = poses.find(item => item.id === event.target.value);
              if (next) select(next);
            }}>
            {poses.map(item => <option key={item.id} value={item.id}>{item.image} · {item.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1">Traje
          <select aria-label="Traje do atlas SMS" value={costume} className="rounded border bg-[var(--rds-surface-input)]"
            onChange={event => setCostume(Number(event.target.value))}>
            <option value={0}>Alis</option><option value={1}>Eco</option>
          </select>
        </label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={right} onChange={event => setRight(event.target.checked)} />Voltado à direita</label>
      </div>,
      properties,
    }} />
  </div>;
}
