import { useState } from "react";
import {
  addLayer, createPixelLayerGroup, isPixelLayerLocked, isPixelLayerVisible, moveLayer, movePixelLayerGroup,
  pixelLayerGroup, removeLayer, setPixelLayerGroup, ungroupPixelLayers,
  type PixelDoc, type PixelLayerGroup, type PixelLayerMeta,
} from "../../core/pixelEditor";
import { duplicatePixelLayer, mergePixelLayerDown, pixelLayerMergeBlocked } from "../../core/pixelImageOps";
import Icon, { type IconName } from "../common/Icon";

const iconButton = "inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-[#7dd3fc]/15 focus-visible:outline focus-visible:outline-[#7dd3fc] disabled:opacity-30";
const button = "rounded border border-[#313244] px-2 py-1 hover:bg-[#7dd3fc]/10 disabled:opacity-40";
const stack = ["Personagem", "Sombra", "Efeito", "Contorno"];

function LayerButton({ label, icon, onClick, disabled, active }: {
  label: string; icon: IconName; onClick: () => void; disabled?: boolean; active?: boolean;
}) {
  return <button type="button" aria-label={label} title={label} disabled={disabled}
    className={`${iconButton} ${active ? "text-[#f9e2af]" : "text-[#a6adc8]"}`} onClick={onClick}><Icon name={icon} size={14} /></button>;
}

function LayerName({ value, label, onRename, onFocus }: {
  value: string; label: string; onRename: (value: string) => void; onFocus?: () => void;
}) {
  return <input key={value} defaultValue={value} aria-label={label} onFocus={onFocus} maxLength={100}
    onBlur={event => {
      const name = event.currentTarget.value.trim() || value;
      event.currentTarget.value = name;
      if (name !== value) onRename(name);
    }} onKeyDown={event => {
      if (event.key === "Escape") event.currentTarget.value = value;
      if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
    }} className="min-w-0 flex-1 rounded bg-transparent px-1 focus-visible:outline focus-visible:outline-[#7dd3fc]" />;
}

interface Props {
  doc: PixelDoc;
  layer: number;
  onSelect: (index: number) => void;
  onCommit: (doc: PixelDoc) => void;
  onError: (message: string) => void;
}

export default function PixelLayersPanel({ doc, layer, onSelect, onCommit, onError }: Props) {
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const active = doc.layers[layer];
  const group = pixelLayerGroup(doc, layer);
  const locked = isPixelLayerLocked(doc, layer);
  const below = doc.layers[layer - 1];
  const mergeBlocked = pixelLayerMergeBlocked(doc, layer);
  const groups = doc.layerGroups ?? [];
  const blocks: { group?: PixelLayerGroup; indexes: number[] }[] = [];
  for (let index = doc.layers.length - 1; index >= 0; index--) {
    const parent = pixelLayerGroup(doc, index);
    const previous = blocks[blocks.length - 1];
    if (parent && previous?.group?.id === parent.id) previous.indexes.push(index);
    else blocks.push({ group: parent, indexes: [index] });
  }

  const apply = (operation: () => PixelDoc, selection = active.id) => {
    try {
      const next = operation();
      if (next === doc) return;
      onCommit(next);
      onSelect(Math.max(0, next.layers.findIndex(item => item.id === selection)));
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
  };
  const patchLayer = (index: number, patch: Partial<PixelLayerMeta>) => onCommit({ ...doc, layers: doc.layers.map((item, i) => i === index ? { ...item, ...patch } : item) });
  const patchGroup = (id: string, patch: Partial<PixelLayerGroup>) => onCommit({ ...doc, layerGroups: groups.map(item => item.id === id ? { ...item, ...patch } : item) });
  const toggleGroup = (id: string) => setCollapsed(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const add = (name: string) => {
    try {
      const next = addLayer(doc, name, group?.id);
      onCommit(next);
      onSelect(next.layers.findIndex(item => !doc.layers.includes(item)));
      if (group && collapsed.has(group.id)) toggleGroup(group.id);
    } catch (error) { onError(error instanceof Error ? error.message : String(error)); }
  };
  const row = (index: number, parent?: PixelLayerGroup) => {
    const meta = doc.layers[index], effectiveLock = isPixelLayerLocked(doc, index);
    const canMove = (direction: -1 | 1) => Boolean(doc.layers[index + direction])
      && (!parent || doc.layers[index + direction].groupId === parent.id);
    return <div key={meta.id} className={`flex items-center gap-0.5 rounded px-1 py-0.5 ${index === layer ? "bg-[#7dd3fc]/15" : ""}`}>
      <button type="button" data-testid={`pixel-layer-select-${index}`} aria-pressed={index === layer}
        aria-label={`Editar camada ${meta.name}`} onClick={() => onSelect(index)} className={`${iconButton} border border-[#313244]`}>{index + 1}</button>
      <LayerButton icon={isPixelLayerVisible(doc, index) ? "eye" : "eye-off"}
        label={parent?.visible === false ? `Camada ${meta.name} oculta pelo grupo` : `${meta.visible ? "Ocultar" : "Mostrar"} camada ${meta.name}`}
        disabled={parent?.visible === false} onClick={() => patchLayer(index, { visible: !meta.visible })} />
      <LayerButton icon={effectiveLock ? "lock" : "unlock"} active={effectiveLock}
        label={parent?.locked ? `Camada ${meta.name} bloqueada pelo grupo` : `${meta.locked ? "Desbloquear" : "Bloquear"} camada ${meta.name}`}
        disabled={parent?.locked} onClick={() => patchLayer(index, { locked: !meta.locked })} />
      <LayerName value={meta.name} label={`Nome da camada ${index + 1}`} onFocus={() => onSelect(index)} onRename={name => patchLayer(index, { name })} />
      {meta.clipToBelow && <span title="Recorte ativo" className="text-[#7dd3fc]" aria-label="Recorte ativo"><Icon name="layers" size={12} /></span>}
      <LayerButton icon="chevron-up" label={`Subir camada ${meta.name}`} disabled={!canMove(1)} onClick={() => apply(() => moveLayer(doc, index, index + 1), meta.id)} />
      <LayerButton icon="chevron-down" label={`Descer camada ${meta.name}`} disabled={!canMove(-1)} onClick={() => apply(() => moveLayer(doc, index, index - 1), meta.id)} />
    </div>;
  };

  return <div className="space-y-2">
    <div className="flex flex-col gap-0.5" data-testid="pixel-layers">
      {blocks.map(({ group: parent, indexes }, position) => {
        if (!parent) return row(indexes[0]);
        const expanded = !collapsed.has(parent.id);
        return <div key={parent.id} role="group" aria-label={parent.name} className="rounded border border-[#313244]">
          <div className={`flex items-center gap-0.5 px-1 py-0.5 ${!expanded && indexes.includes(layer) ? "bg-[#7dd3fc]/15" : ""}`}>
            <button type="button" aria-expanded={expanded} onClick={() => toggleGroup(parent.id)}
              aria-label={`${expanded ? "Recolher" : "Expandir"} ${parent.name}`} className={iconButton}><Icon name={expanded ? "chevron-down" : "folder"} size={14} /></button>
            <LayerButton icon={parent.visible ? "eye" : "eye-off"} label={`${parent.visible ? "Ocultar" : "Mostrar"} ${parent.name}`} onClick={() => patchGroup(parent.id, { visible: !parent.visible })} />
            <LayerButton icon={parent.locked ? "lock" : "unlock"} active={parent.locked} label={`${parent.locked ? "Desbloquear" : "Bloquear"} ${parent.name}`} onClick={() => patchGroup(parent.id, { locked: !parent.locked })} />
            <LayerName value={parent.name} label={`Nome de ${parent.name}`} onRename={name => patchGroup(parent.id, { name })} />
            <LayerButton icon="chevron-up" label={`Subir ${parent.name}`} disabled={position === 0} onClick={() => apply(() => movePixelLayerGroup(doc, parent.id, 1))} />
            <LayerButton icon="chevron-down" label={`Descer ${parent.name}`} disabled={position === blocks.length - 1} onClick={() => apply(() => movePixelLayerGroup(doc, parent.id, -1))} />
          </div>
          {expanded && <div className="ml-2 border-l border-[#7dd3fc]/30 pl-1">{indexes.map(index => row(index, parent))}</div>}
        </div>;
      })}
    </div>
    <div className="flex flex-wrap gap-1" aria-label={group ? `Adicionar camada a ${group.name}` : "Adicionar camada"}>
      {stack.map(name => <button key={name} type="button" title={group ? `Adicionar ${name} a ${group.name}` : `Adicionar camada ${name}`} onClick={() => add(name)} className={button}>+ {name}</button>)}
    </div>
    <div className="space-y-2 border-t border-[#313244] pt-2">
      <p className="text-[#a6adc8]">{active.name}{locked ? " · Bloqueada" : ""}{!isPixelLayerVisible(doc, layer) ? " · Oculta" : ""}</p>
      <div className="flex flex-wrap items-center gap-1">
        {!group && <button type="button" className={button} onClick={() => apply(() => createPixelLayerGroup(doc, layer))}>Criar grupo</button>}
        {groups.length > 0 && <label className="flex min-w-0 items-center gap-1">Grupo <select aria-label="Grupo da camada" className={`${button} min-w-0 bg-[var(--rds-surface-panel)]`} value={group?.id ?? ""}
          onChange={event => { const id = event.currentTarget.value; apply(() => setPixelLayerGroup(doc, layer, id || undefined)); if (collapsed.has(id)) toggleGroup(id); }}>
          <option value="">Sem grupo</option>
          {groups.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        {group && <button type="button" className={button} onClick={() => apply(() => ungroupPixelLayers(doc, group.id))}>Desagrupar</button>}
      </div>
      <label className="flex items-center gap-1" title="Mostra os pixels desta camada onde a camada logo abaixo é opaca. Os desenhos originais ficam editáveis.">
        <input type="checkbox" checked={Boolean(active.clipToBelow)} disabled={!below && !active.clipToBelow}
          onChange={event => patchLayer(layer, { clipToBelow: event.currentTarget.checked })} /> Recortar pela camada abaixo
      </label>
      {active.clipToBelow && <p className="text-[#a6adc8]">{below ? `Base do recorte · ${below.name}${isPixelLayerVisible(doc, layer - 1) ? "" : " (oculta)"}` : "O recorte está vazio. Mova esta camada acima de outra para definir a base."}</p>}
      <div className="flex flex-wrap gap-1">
        <button type="button" data-testid="pixel-layer-duplicate" className={button} onClick={() => {
          try { onCommit(duplicatePixelLayer(doc, layer)); onSelect(layer + 1); }
          catch (error) { onError(error instanceof Error ? error.message : String(error)); }
        }}>Duplicar camada</button>
        <span title={mergeBlocked}><button type="button" className={button} data-testid="pixel-layer-merge" disabled={Boolean(mergeBlocked)} onClick={() => apply(() => mergePixelLayerDown(doc, layer), below?.id)}>Unir à de baixo</button></span>
        <button type="button" className={`${button} text-[#f38ba8]`} disabled={locked || doc.layers.length <= 1}
          onClick={() => apply(() => removeLayer(doc, layer), (below ?? doc.layers[layer + 1])?.id)}>Excluir camada</button>
      </div>
    </div>
  </div>;
}
