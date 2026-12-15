import { useRef, type ReactNode } from "react";
import type { RetroFXParallaxLayer as Layer } from "../../core/ipc/sceneService";
import { stripEdge } from "./sceneScroll";

interface Props {
  frame: { width: number; height: number };
  layers: Layer[];
  selected: Layer | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  onAdd: (vertical: boolean) => void;
  onUpdate: (id: string, patch: Partial<Layer>) => void;
  children: ReactNode;
}

function directions(vertical: boolean) {
  return vertical ? ["↑", "↓", "cima", "baixo"] : ["←", "→", "esquerda", "direita"];
}

export default function ParallaxCanvas({ frame, layers, selected, disabled, onSelect, onAdd, onUpdate, children }: Props) {
  const name = useRef<HTMLInputElement>(null);
  const vertical = !!selected?.vertical_strip;
  const speed = selected ? vertical ? selected.speed_y : selected.speed_x : 0;
  const [positive, negative, forward, backward] = directions(vertical);
  const axis = vertical ? "speed_y" : "speed_x";
  const setSpeed = (value: number) => {
    if (selected) onUpdate(selected.id, { [axis]: value });
  };
  const ratio = frame.width / frame.height;
  const columns = layers.filter(l => l.enabled && l.vertical_strip);
  const rows = layers.filter(l => l.enabled && !l.vertical_strip);
  const atLimit = columns.length >= frame.width / 16;

  function markers(items: Layer[], column: boolean) {
    const extent = column ? frame.width : frame.height;
    const edge = (i: number) => stripEdge(i, items.length, extent, column);
    const sizes = items.map((_, i) => (edge(i + 1) - edge(i)) + "fr").join(" ");
    return <div className={column ? "rds-fx-columns" : "rds-fx-rows"}
      style={column ? { gridTemplateColumns: sizes } : { gridTemplateRows: sizes }}>
      {items.map(layer => {
        const index = layers.indexOf(layer) + 1;
        const value = column ? layer.speed_y : layer.speed_x;
        const [a,b,first,last] = directions(column);
        const motion = value ? (value > 0 ? first : last) + " · " + Math.abs(value) + " px/quadro" : "parada";
        const label = "Faixa " + index + " · " + layer.name + " · " + motion;
        return <div key={layer.id} className="rds-fx-slot">
          <button type="button" title={label + " · Clique para editar"} aria-label={label}
            data-testid={"retrofx-marker-" + layer.id} aria-pressed={selected?.id === layer.id}
            onClick={() => {
              onSelect(layer.id);
              requestAnimationFrame(() => { name.current?.focus({ preventScroll: true }); name.current?.select(); });
            }}>
            <b>{index}</b><span aria-hidden="true">{value === 0 ? "•" : value > 0 ? a : b}</span>
            <span className="rds-fx-label">{layer.name}</span>
          </button>
        </div>;
      })}
    </div>;
  }

  return <div data-testid="retrofx-scene-frame" className="rds-fx-canvas">
    <div className="rds-fx-stage">
      <div className="rds-fx-picture" style={{ aspectRatio: ratio,
        width: `min(100cqw - var(--rail), (100cqh - 38px) * ${ratio})` }}>
        {children}
        {markers(rows, false)}
        {markers(columns, true)}
        <button type="button" className="rds-fx-add-row rds-authoring-button" data-testid="retrofx-add-row"
          disabled={disabled || rows.length >= frame.height} onClick={() => onAdd(false)}
          aria-label="Adicionar faixa horizontal" title="Adicionar faixa horizontal">+ ↔</button>
        <button type="button" className="rds-fx-add-column rds-authoring-button" data-testid="retrofx-add-column"
          disabled={disabled || atLimit} onClick={() => onAdd(true)} aria-label="Adicionar faixa vertical"
          title={atLimit ? "Limite de uma coluna a cada 16 pixels" : "Adicionar faixa vertical"}>+ ↕</button>
      </div>
    </div>
    {selected ? <div className="rds-fx-tools" role="group" aria-label="Editar seta da faixa">
      <label>
        <b>#{layers.indexOf(selected) + 1}</b>
        <input ref={name} type="text" aria-label="Nome da faixa" data-testid="retrofx-marker-name"
          value={selected.name} placeholder="Nome da faixa" disabled={disabled}
          onFocus={event => event.target.select()}
          onChange={event => onUpdate(selected.id, { name: event.target.value })} />
      </label>
      {([[positive,forward,1],["■","parar",0],[negative,backward,-1]] as const).map(([symbol,title,sign]) =>
        <button className="rds-authoring-button" type="button" key={title} disabled={disabled}
          data-testid={"retrofx-direction-" + title} title={title} aria-label={sign ? "Mover para " + title : "Parar faixa"}
          aria-pressed={Math.sign(speed) === sign}
          onClick={() => setSpeed(sign * (Math.abs(speed) || 1))}>{symbol}</button>)}
      <input type="number" min={0} max={12} step={1} value={Math.abs(speed)} disabled={disabled}
        aria-label="Velocidade da seta em pixels por quadro" data-testid="retrofx-marker-speed"
        onChange={event => setSpeed((speed < 0 ? -1 : 1) * Math.min(12, Math.abs(Math.trunc(Number(event.target.value)))))} />
      <span>px/quadro</span>
    </div> : <p className="text-center text-xs">Use <b>+ ↔</b> para criar uma faixa lateral ou <b>+ ↕</b> para criar uma coluna.</p>}
  </div>;
}
