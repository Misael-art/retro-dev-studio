import type { TilemapComponent } from "../../core/ipc/sceneService";
import { mdColorToCss } from "../../core/pixelEditor";
import { tilemapPatternHeight } from "../../core/tilemapCells";
import Icon, { type IconName } from "../common/Icon";
import type { useTilemapPixelEditing } from "./useTilemapPixelEditing";

const button = "inline-flex min-h-7 items-center gap-1 whitespace-nowrap rounded border border-[var(--rds-border-default)] px-2 hover:bg-[var(--rds-surface-hover)] aria-pressed:border-[var(--rds-studio-accent)] aria-pressed:text-[var(--rds-studio-accent)] disabled:opacity-40";
const tools: { id: "pencil" | "eraser" | "picker"; label: string; icon: IconName }[] = [
  { id: "pencil", label: "Lápis", icon: "brush" }, { id: "eraser", label: "Borracha", icon: "eraser" },
  { id: "picker", label: "Amostrar cor", icon: "palette" },
];

interface Props {
  name: string;
  map: TilemapComponent;
  editing: ReturnType<typeof useTilemapPixelEditing>;
  tileIndex?: number;
  referenceCount?: number;
  grid: boolean;
  zoom: number;
  libraryOpen: boolean;
  blocked?: string;
  positioning: boolean;
  onLibrary: () => void;
  onGrid: () => void;
  onPosition: () => void;
  onEdit: () => void;
  onFocus: () => void;
  onZoom: (scale: number) => void;
  onClose: () => void;
}

export default function TilemapWorkbench({ name, map, editing, tileIndex, referenceCount, grid, zoom, libraryOpen, blocked, positioning,
  onLibrary, onGrid, onPosition, onEdit, onFocus, onZoom, onClose }: Props) {
  const { draft, selection } = editing;
  const selectedId = selection === null ? null : draft?.cells[selection];
  const selectedTile = selectedId == null ? null : draft?.tiles[selectedId - 1];
  const palette = draft?.source.palettes[draft.line];
  const nativePixels = draft?.patternHeight === 16;
  return <section data-testid="viewport-tile-paint-flow-strip" data-tile-index={tileIndex} data-cell-index={selection ?? undefined}
    data-patterns={draft ? editing.unique : undefined} aria-label="Autoria de tilemap"
    className="shrink-0 border-b border-[var(--rds-border-default)] bg-[var(--rds-surface-panel)] text-[11px] text-[var(--rds-text-primary)]">
    <div className="flex min-w-0 flex-wrap items-center gap-1 px-2 py-1">
      <button type="button" data-testid="viewport-tile-flow-focus-target" className={`${button} max-w-36 truncate`} onClick={onFocus} title={`Enquadrar ${name}`}><Icon name="tilemap" size={14} /><span className="truncate">{name}</span></button>
      <button type="button" className={button} onClick={onPosition} aria-pressed={positioning && !draft} disabled={editing.busy || editing.dirty} title="Posicionar no mapa (Shift+1)"><Icon name="cursor" size={14} /> Posicionar</button>
      <button type="button" className={button} onClick={onEdit} aria-pressed={Boolean(draft)} disabled={Boolean(blocked) || editing.busy} title={blocked ?? "Criar e editar pixels no mapa (Shift+2)"}><Icon name="brush" size={14} /> Criar e editar</button>
      <button type="button" data-testid="viewport-tile-flow-toggle" className={button} onClick={onLibrary} aria-expanded={libraryOpen} disabled={Boolean(draft)} title={draft ? "A biblioteca de posicionamento volta ao fechar a edição de pixels." : undefined}><Icon name="folder" size={14} /> Biblioteca</button>
      <button type="button" className={button} onClick={onGrid} aria-pressed={grid}><Icon name="tilemap" size={14} /> Grade</button>
      <div className="flex items-center gap-0.5" aria-label="Zoom inteiro do mapa">
        {[1, 2, 4].map(scale => <button type="button" key={scale} className={button} aria-pressed={zoom === scale}
          disabled={nativePixels && scale === 1} title={nativePixels && scale === 1 ? "Use 2× ou mais para desenhar nos dois campos." : undefined}
          onClick={() => onZoom(scale)}>{scale}×</button>)}
      </div>
      <button type="button" data-testid="viewport-tile-flow-exit-paint" className={`${button} ml-auto`} onClick={onClose} disabled={editing.busy || editing.dirty} aria-label="Sair do modo tilemap" title="Sair do modo tilemap"><Icon name="close" size={14} /></button>
      {editing.canUndoShared && <button type="button" className={button} onClick={() => void editing.undoShared()} disabled={editing.busy}><Icon name="undo" size={14} /> Reverter edição compartilhada</button>}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-[var(--rds-text-secondary)]">
      <span>{map.map_width} × {map.map_height} tiles · 8 × {tilemapPatternHeight(map)} px</span>
      {draft ? <><span>Edição de pixels · Experimental</span><span>{editing.unique} padrões em uso · {editing.unique * draft.patternHeight * 4} B estimados de padrões (4 bpp)</span>
        {selection === null && <span>Clique no mapa</span>}</>
        : <><span>{referenceCount === undefined ? "Carregando tileset" : `${referenceCount} índices em uso`}</span>
          {tileIndex !== undefined && <span>{tileIndex === 0xffffffff ? "Célula vazia" : tileIndex === 0 ? "Arte-base" : `Tile #${tileIndex}`}</span>}</>}
      {selection !== null && <span>Célula {selection % map.map_width + 1}, {Math.floor(selection / map.map_width) + 1}</span>}
      {editing.busy && <span role="status">{draft ? "Gravando" : "Carregando arte indexada"}…</span>}
      {(editing.message || blocked) && <span role="status" className="text-[var(--rds-status-warning)]">{editing.message || blocked}</span>}
    </div>
    {draft && palette && <div className="flex flex-wrap items-center gap-1 border-t border-[var(--rds-border-subtle)] px-2 py-1">
      {tools.map(tool => <button type="button" key={tool.id} className={button} aria-pressed={editing.tool === tool.id}
        onClick={() => editing.setTool(tool.id)} disabled={editing.busy}><Icon name={tool.icon} size={14} />{tool.label}</button>)}
      <label className="flex min-h-7 items-center gap-1">Alcance <select aria-label="Alcance da edição" value={editing.shared ? "shared" : "map"}
        disabled={editing.busy || editing.dirty} onChange={event => editing.setShared(event.currentTarget.value === "shared")}
        className="rounded border border-[var(--rds-border-default)] bg-[var(--rds-surface-default)] px-1 py-0.5">
        <option value="map">Este mapa</option>
        <option value="shared" disabled={Boolean(editing.sharedBlocked)}>Todos os mapas que usam o tileset</option>
      </select></label>
      {editing.sharedBlocked && <span className="text-[var(--rds-text-secondary)]">{editing.sharedBlocked}</span>}
      {!editing.shared && <label className="mx-1 flex min-h-7 items-center gap-1" title="Ligado: todas as células deste mapa que usam o mesmo tile recebem a alteração. Desligado: somente a célula pintada.">
        <input type="checkbox" checked={editing.sync} onChange={event => editing.setSync(event.currentTarget.checked)} disabled={editing.busy} /> Sincronizar cópias
      </label>}
      <div className="flex items-center gap-0.5" role="group" aria-label={`Cores de PAL${draft.line}`}>
        {palette.slice(1).map((color, i) => <button key={i} type="button" data-testid={`map-color-${i + 1}`} aria-label={`Cor ${i + 1} de PAL${draft.line}`} title={`PAL${draft.line} · ${i + 1}`}
          aria-pressed={editing.color === i + 1} disabled={editing.busy} onClick={() => { editing.setColor(i + 1); editing.setTool("pencil"); }}
          className="size-5 rounded border border-[var(--rds-border-default)] focus-visible:outline focus-visible:outline-2 aria-pressed:scale-90 aria-pressed:outline aria-pressed:outline-2 aria-pressed:outline-[var(--rds-studio-accent)]"
          style={{ background: mdColorToCss(color) }} />)}
      </div>
      <div className="ml-1 flex size-7 shrink-0 items-center justify-center">
        {selectedTile && <div className="grid h-full grid-cols-8 overflow-hidden rounded border border-[var(--rds-border-default)]"
          style={{ aspectRatio: 8 / draft.patternHeight }} role="img" aria-label="Prévia da célula selecionada">
          {Array.from(selectedTile, (value, i) => <span key={i} style={{ background: value ? mdColorToCss(palette[value]) : "transparent" }} />)}
        </div>}
      </div>
      <button type="button" className={button} disabled={!selectedTile || editing.busy} data-testid="map-flip-h" onClick={() => editing.flip(true)} title="Espelhar o desenho da célula horizontalmente">Flip H</button>
      <button type="button" className={button} disabled={!selectedTile || editing.busy} data-testid="map-flip-v" onClick={() => editing.flip(false)} title="Espelhar o desenho da célula verticalmente">Flip V</button>
      <button type="button" className={button} disabled={editing.busy || editing.shared} data-testid="map-optimize" onClick={editing.optimize} title={editing.shared
        ? "Os índices da biblioteca compartilhada precisam ser preservados." : "Mantém padrões únicos em uso na cópia. Os índices das famílias de terreno podem mudar."}>Otimizar</button>
      <button type="button" className={button} onClick={editing.undo} disabled={!editing.canUndo || editing.busy} aria-label="Desfazer no mapa" title="Desfazer traço (Ctrl+Z)"><Icon name="undo" size={14} /></button>
      <button type="button" className={button} onClick={editing.redo} disabled={!editing.canRedo || editing.busy} aria-label="Refazer no mapa" title="Refazer traço (Ctrl+Y)"><Icon name="redo" size={14} /></button>
      <button type="button" className={button} disabled={!editing.dirty || editing.busy} data-testid="map-apply" onClick={() => void editing.apply()}><Icon name="save" size={14} /> {editing.shared ? "Aplicar a todos os mapas" : "Aplicar"}</button>
      <button type="button" className={button} disabled={editing.busy} onClick={editing.close}>{editing.dirty ? "Cancelar prévia" : "Fechar edição"}</button>
    </div>}
  </section>;
}
