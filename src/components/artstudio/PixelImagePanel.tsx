import { useEditorStore } from "../../core/store/editorStore";
import { studioVideoModes } from "../../core/studioVideoMode";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { chooseImagePath } from "../../core/sceneryImport";
import { IMAGE_CONVERSIONS, prepareImage } from "../../core/imageIngress";
import { addLayer, analyzeTiles, compositeFrame, deserializePixelDoc, exportSheetPng, isPixelLayerLocked, isPixelLayerVisible, mdColorToCss, mdLevelTo8, packPixel, pixelLine, pixelTileHeight, quantizeRgba, removePixelBackground, sanitizeSymbol, type PixelHardwareReport, type PixelConversion, type PixelDoc, type PixelRect, type PixelTileReuse } from "../../core/pixelEditor";
import { addPixelBorder, addPixelSilhouette, applyPixelEffect, applyPixelZoom, buildPixelZoomTable, collagePixelDoc, cropPixelDoc, ditherTransparency, makeColorTransparent, PIXEL_EFFECTS, pixelZoomSource, planPixelZoom, remapPixelIndices, rotateIndexedSelection, rotatePixelDoc, scalePixelDoc, unifyPixelPalettes, type PixelEditScope } from "../../core/pixelImageOps";
import PixelDeformationPanel from "./PixelDeformationPanel";
import type { SpriteSequenceBinding } from "../../core/pixelDeformation";
import PixelSeamPreview from "./PixelSeamPreview";
import PixelFrameCanvas from "./PixelFrameCanvas";
import PixelSequencePanel from "./PixelSequencePanel";
import PixelFinishPanel from "./PixelFinishPanel";
import { appendClassicClip, CLASSIC_SEQUENCES, type ClassicSequence } from "../../core/pixelSequences";

export type PixelTask = "deform" | "draw" | "image" | "colors" | "compose" | "layers" | "tiles";
export const PIXEL_TASKS: { id: PixelTask; label: string }[] = [
  { id: "draw", label: "Desenhar" }, { id: "image", label: "Imagem e fundo" },
  { id: "deform", label: "Transformar seleção" }, { id: "colors", label: "Cores e filtros" }, { id: "compose", label: "Colagem e texto" },
  { id: "layers", label: "Camadas" }, { id: "tiles", label: "Otimizar tiles" },
];
export type PixelTileView = "repeated" | "mirrored" | "exclusive" | "conflicts";

export interface PixelPreviewOverlay {
  original?: PixelDoc;
  mask?: Uint8Array;
  cutX?: number[];
  cutY?: number[];
  tiles?: number[];
}

interface Props {
  proposalHost?: HTMLElement | null;
  task: PixelTask;
  binding?: SpriteSequenceBinding;
  previous?: PixelDoc;
  hardware: PixelHardwareReport;
  onFrame: (index: number) => void;
  doc: PixelDoc;
  projectDir: string | null;
  scope: PixelEditScope;
  primary: number;
  activeLine: number;
  assetLine: number;
  onPrimary: (value: number) => void;
  originalAvailable: boolean;
  onReconvert: (method: PixelConversion) => void;
  onCommit: (next: PixelDoc, base: PixelDoc, separateResource?: boolean) => void;
  onPreview: (doc: PixelDoc | null, overlay?: PixelPreviewOverlay) => void;
  onSelectLayer: (index: number) => void;
  onSelectTool: (tool: "select" | "move" | "background" | "transparent") => void;
  onSelection: (rect: PixelRect | null) => void;
  onIsolation: (value: number | null) => void;
  tolerance: number;
  onTolerance: (n: number) => void;
  allFrames: boolean;
  onAllFrames: (b: boolean) => void;
  tileMap: boolean;
  onTileMap: (b: boolean) => void;
  tileView: PixelTileView;
  onTileView: (mode: PixelTileView) => void;
  tiles: PixelTileReuse[];
  selectedTile?: PixelTileReuse;
  onTileTransform: (type: "h" | "v" | "rotate") => void;
}

const button = "rounded-lg border border-[#313244] px-2 py-2 text-left hover:bg-[#7dd3fc]/10 disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#7dd3fc]";
const input = "min-w-0 rounded border border-[#313244] bg-[#0b0f19] px-2 py-1";

/** Contextual controls use the same document/history/publisher as drawing. */
export default function PixelImagePanel(p: Props) {
  const { doc, scope, task } = p;
  const layerLocked = isPixelLayerLocked(doc, scope.layer);
  const activeTarget = useEditorStore(s => s.activeTarget);
  const ghostBlock = activeTarget === "megadrive" ? undefined
    : `${studioVideoModes[activeTarget].label} · O vínculo de uma variante do Fantasma ao jogo ainda não foi integrado. A prévia está disponível.`;
  const [proposal, setProposal] = useState<{ base: PixelDoc; next: PixelDoc; label: string; clearsSelection: boolean; separateResource: boolean; ghost?: boolean; overlay?: PixelPreviewOverlay; sequence?: ClassicSequence } | null>(null);
  const [message, setMessage] = useState("");
  const [brightness, setBrightness] = useState(0), [contrast, setContrast] = useState(0);
  const [width, setWidth] = useState(doc.width), [height, setHeight] = useState(doc.height);
  const [proportional, setProportional] = useState(true);
  const [conversion, setConversion] = useState<PixelConversion>(doc.conversionMethod ?? "balanced");
  const [text, setText] = useState("Seu texto"), [fontSize, setFontSize] = useState(16), [thickness, setThickness] = useState(1);
  const [busy, setBusy] = useState(false);
  const [seamOpen, setSeamOpen] = useState(false);
  const [ghostPhase, setGhostPhase] = useState<0 | 1>(0);
  const [bayer, setBayer] = useState<0 | 2 | 4>(0);
  const [intensity, setIntensity] = useState(70);
  const [highlight, setHighlight] = useState(false);
  const [mode2Diagonals, setMode2Diagonals] = useState(false);
  const [mode2Shadow, setMode2Shadow] = useState<[number, number]>([2, 2]);
  const current = useRef({ doc, project: p.projectDir }); current.current = { doc, project: p.projectDir };
  const request = useRef(0), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current++; }; }, []);
  const previewCallback = useRef(p.onPreview); previewCallback.current = p.onPreview;
  useEffect(() => {
    setProposal(null); previewCallback.current(null); setWidth(doc.width); setHeight(doc.height);
    setConversion(doc.conversionMethod ?? "balanced");
  }, [doc, task, scope.frame, scope.layer, scope.allFrames, scope.rect, scope.color, scope.mask, p.tolerance]);

  const show = (next: PixelDoc, label: string, clearsSelection = false, separateResource = clearsSelection, overlay?: PixelPreviewOverlay, sequence?: ClassicSequence, ghost = false) => {
    if (next === doc) { setProposal(null); p.onPreview(null); setMessage(label.startsWith("Remover fundo") ? "Não foi identificado um fundo uniforme seguro nesta região. Ajuste a tolerância ou use Apagar uma região." : "Nenhum pixel foi alterado nesta região/camada."); return; }
    setMessage(""); setProposal({ base: doc, next, label, clearsSelection, separateResource, overlay, sequence, ghost });
    p.onPreview(next, overlay && { ...overlay, mask: highlight ? overlay.mask : undefined });
  };
  const run = (fn: () => PixelDoc, label: string, clearsSelection = false) => {
    try { show(fn(), label, clearsSelection); } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); }
  };
  const finish = (next: PixelDoc, base = doc, separateResource = false) => {
    p.onCommit(next, base, separateResource); p.onPreview(null); setProposal(null); setMessage("Alteração aplicada. Ctrl+Z desfaz; Salvar atualiza o recurso.");
    if (next.layers.length > base.layers.length) p.onSelectLayer(next.layers.length - 1);
  };
  const effect = (id: Parameters<typeof applyPixelEffect>[2]) => {
    try {
      const result = applyPixelEffect(doc, scope, id, { brightness, contrast, bayer: bayer || undefined, strength: intensity / 100 });
      show(result.doc, PIXEL_EFFECTS.find(e => e.id === id)?.name ?? "Brilho e contraste", false, false,
        { mask: result.masks.get(scope.frame) });
      if (result.approximated) setMessage(`${result.approximated} pixels aproximados às cores disponíveis. As cores usadas fora da edição foram preservadas.`);
    } catch (e) { setMessage(String(e)); }
  };
  const addImage = async () => {
    const operation = ++request.current, base = doc, project = p.projectDir;
    if (!project) { setMessage("Abra um projeto para preservar o original da colagem."); return; }
    const valid = () => mounted.current && operation === request.current && current.current.doc === base && current.current.project === project;
    setBusy(true); setMessage("");
    try {
      const path = await chooseImagePath(true);
      if (!path || !valid()) return;
      const probe = await prepareImage(project, { path, name: path.split(/[\\/]/).pop() });
      if (!valid()) return;
      const prepared = await prepareImage(project, { path: `${project}/${probe.source_relative}`, name: probe.name }, probe.frame_count > 1 ? "sprite" : "background", "keep", conversion);
      if (!valid() || !prepared.doc_json) return;
      const next = collagePixelDoc(base, deserializePixelDoc(prepared.doc_json), scope.frame, p.assetLine);
      finish(next, base); p.onSelectLayer(next.layers.length - 1); p.onSelectTool("move");
      setMessage("Imagem centralizada em uma camada independente. Arraste com Mover; as cores anteriores foram preservadas.");
    } catch (e) { if (valid()) setMessage(e instanceof Error ? e.message : String(e)); }
    finally { if (mounted.current && request.current === operation) setBusy(false); }
  };
  const addText = () => {
    if (!text.trim()) { setMessage("Escreva o texto antes de adicionar."); return; }
    if (p.primary % 16 === 0) { setMessage("Escolha uma cor visível antes de adicionar texto."); return; }
    const canvas = document.createElement("canvas"); canvas.width = doc.width; canvas.height = doc.height;
    const ctx = canvas.getContext("2d"); if (!ctx) { setMessage("O canvas de texto está indisponível."); return; }
    ctx.font = `bold ${fontSize}px monospace`; ctx.textBaseline = "top";
    ctx.fillStyle = mdColorToCss(doc.palettes[pixelLine(p.primary)][p.primary % 16]);
    ctx.fillText(text, scope.rect?.x ?? 2, scope.rect?.y ?? 2, doc.width - (scope.rect?.x ?? 2));
    const line = p.assetLine, next = addLayer(doc, `Texto — ${text.slice(0, 24)}`);
    next.frames[scope.frame].cels[next.layers.length - 1] = quantizeRgba(ctx.getImageData(0, 0, doc.width, doc.height).data, doc.width, doc.height, line, doc.palettes[line], { lockedSlots: Array.from({ length: 15 }, (_, i) => i + 1) }).pixels;
    finish(next); p.onSelectLayer(next.layers.length - 1); p.onSelectTool("move"); setMessage("Texto rasterizado em uma camada: mova ou edite os pixels. Ctrl+Z recupera a etapa anterior.");
  };
  const border = (outline: boolean, directions: 4 | 8 = 8) => {
    if (p.primary % 16 === 0) { setMessage("Escolha uma cor visível para a borda."); return; }
    const rgb = doc.palettes[pixelLine(p.primary)][p.primary % 16].map(mdLevelTo8);
    const value = outline ? p.primary : quantizeRgba(Uint8Array.from([...rgb, 255]), 1, 1, p.assetLine, doc.palettes[p.assetLine], { lockedSlots: Array.from({ length: 15 }, (_, i) => i + 1) }).pixels[0];
    run(() => addPixelBorder(doc, scope, value, thickness, outline, directions), outline ? "Contorno em nova camada" : "Moldura em nova camada");
  };

  const previewFinish = (next: PixelDoc, label: string, expanded: boolean, note: string) => {
    show(next, label, expanded);
    if (note) setMessage(note);
  };

  function renderProposal() {
    if (!proposal) return null;
    const blocked = proposal.ghost ? ghostBlock : undefined;
    return (
      <div data-testid="pixel-image-proposal" className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--rds-action-primary)] bg-[var(--rds-surface-panel)] p-2 text-xs">
        <div>
          <p className="font-semibold">Prévia · {proposal.label}</p>
          <p>{p.allFrames ? "Todos os quadros" : `Quadro ${scope.frame + 1}`} · {doc.layers[scope.layer]?.name} · {scope.rect ? "Seleção" : "Quadro inteiro"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {proposal.overlay?.mask && (
            <label className="flex items-center gap-1"><input type="checkbox" checked={highlight} onChange={event => {
              const checked = event.target.checked;
              setHighlight(checked);
              p.onPreview(proposal.next, { ...proposal.overlay, mask: checked ? proposal.overlay?.mask : undefined });
            }} /> Destacar aproximações em magenta</label>
          )}
          <button type="button" data-testid="pixel-cancel-image" className="rds-authoring-button" onClick={() => {
            setProposal(null); p.onPreview(null); setMessage("Prévia cancelada; pixels preservados.");
          }}>Cancelar</button>
          {proposal.sequence?.output !== "palette-ramp" && <button type="button" data-testid="pixel-apply-image" aria-disabled={!!blocked} data-tool-hint={blocked} title={blocked} className="rds-authoring-button" aria-pressed="true" onClick={() => {
            if (blocked) return;
            if (proposal.base !== doc) { setMessage("A imagem mudou. Gere outra prévia."); return; }
            if (proposal.sequence?.output === "baked-frames") {
              try {
                const next = appendClassicClip(doc, scope.layer, proposal.sequence, Object.keys(p.binding?.animations ?? {}));
                finish(next, doc, true);
                p.onFrame(doc.frames.length);
                setMessage("Clipe adicionado ao atlas. Salve o recurso para usar a animação na instância vinculada.");
              } catch (reason) { setMessage(reason instanceof Error ? reason.message : String(reason)); }
              return;
            }
            finish(proposal.next, proposal.base, proposal.separateResource);
            if (proposal.clearsSelection) p.onSelection(null);
          }}>{proposal.sequence ? "Adicionar clipe ao atlas" : task === "colors" ? "Aplicar efeito" : "Aplicar"}</button>}
        </div>
      </div>
    );
  }

  if (task === "deform") return <>
    {scope.mask && <p>Marque uma área retangular para deformar a geometria.</p>}
    <PixelDeformationPanel hardware={p.hardware} doc={doc} scope={scope.mask ? { ...scope, rect: null } : scope} binding={p.binding} previous={p.previous}
      onFull={() => p.onSelection({x: 0, y: 0, w: doc.width, h: doc.height})} onFrame={p.onFrame} onSelect={() => p.onSelectTool("select")} onPreview={p.onPreview} onCommit={p.onCommit} />
  </>;
  if (task === "draw" || task === "layers") return null;
  const visibleTiles = p.tiles.filter(t => !t.empty), unique = new Set(visibleTiles.map(t => t.pattern)).size;
  const depthLevel = doc.depthZoom?.[doc.layers[scope.layer].id]?.sourceFrames[scope.frame]?.level ?? 0;
  const tileMatches = visibleTiles.filter(t => p.tileView === "repeated" ? t.copies > 1 : p.tileView === "mirrored" ? t.flip !== "original" : p.tileView === "exclusive" ? t.exclusiveColors > 0 : t.lines.length > 1).length;
  return <section data-testid="pixel-image-panel" style={task === "colors" ? { order: -10001 } : undefined} className="order-first rounded-xl border border-[#7dd3fc]/45 bg-[#111827] p-3 text-xs text-[#cdd6f4]">
    <h3 className="mb-2 text-sm font-semibold">{task === "colors" ? "Efeitos e paletas prontas" : PIXEL_TASKS.find(t => t.id === task)?.label}
      {task === "colors" && <span className="ms-2 text-xs font-normal text-[var(--rds-text-secondary)]">{PIXEL_EFFECTS.length} efeitos</span>}
    </h3>
    <p className="mb-3 text-[#a6adc8]">{doc.layers[scope.layer]?.name}{layerLocked ? " · Bloqueada; desbloqueie em Camadas para editar" : ""}{isPixelLayerVisible(doc, scope.layer) ? "" : " · Oculta"} · {p.allFrames ? "todos os quadros" : `quadro ${scope.frame + 1}`} · {scope.rect ? `seleção ${scope.rect.w}×${scope.rect.h}` : "imagem inteira"}{scope.color != null ? ` · só a cor ${scope.color % 16} da paleta ${pixelLine(scope.color) + 1}` : ""}</p>
    {task !== "tiles" && doc.frames.length > 1 && <label className="mb-3 flex items-center gap-2"><input type="checkbox" checked={p.allFrames} onChange={e => p.onAllFrames(e.target.checked)} />Editar esta camada em todos os quadros</label>}
    {task === "image" && <div className="flex flex-col gap-3">
      <button type="button" className={button} data-testid="pixel-auto-background" disabled={layerLocked} onClick={() => run(() => removePixelBackground(doc, p.tolerance, scope), "Remover fundo conectado às bordas")}>Remover fundo automático</button>
      <p className="text-[#a6adc8]">Detecta fundo uniforme nas bordas da região e camada escolhidas. Em fotos com cenários complexos, refine por cor ou seleção; o recorte automático de objetos ainda não está disponível.</p>
      <label>Tolerância de cor: {p.tolerance}<input aria-label="Tolerância do recorte" type="range" min={0} max={110} value={p.tolerance} onChange={e => p.onTolerance(Number(e.target.value))} className="block w-full" /></label>
      <button type="button" className={button} disabled={layerLocked} onClick={() => p.onSelectTool("background")}>Apagar uma região: clicar no fundo</button>
      <div className="grid grid-cols-2 gap-2"><button type="button" className={button} onClick={() => p.onSelectTool("select")}>Selecionar recorte</button><button type="button" className={button} disabled={!scope.rect} data-testid="pixel-crop" onClick={() => run(() => cropPixelDoc(doc, scope.rect!), "Cortar todos os quadros e camadas", true)}>Cortar seleção</button></div>
      <p className="text-[#a6adc8]">Cortar, girar e redimensionar mantêm os quadros/camadas alinhados, em múltiplos de 8. Imagens da cena recebem uma cópia para proteger os outros usos do recurso.</p>
      <button type="button" className={button} data-testid="pixel-rotate-image" onClick={() => run(() => rotatePixelDoc(doc), "Girar imagem 90°", true)}>Girar imagem 90°</button>
      <details className="rounded border border-[var(--rds-border-subtle)] p-2">
        <summary className="cursor-pointer font-semibold">Girar em torno de um pivô</summary>
        <form key={JSON.stringify(scope.rect ?? [doc.width, doc.height])} className="mt-2 grid gap-2" onSubmit={(event) => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          try {
            const next = rotateIndexedSelection(doc, scope, Number(fields.get("angle")), { x: Number(fields.get("x")), y: Number(fields.get("y")) });
            show(next, "Rotação da área escolhida", false, true);
          } catch (error) { setMessage(String(error)); }
        }}>
          <label>Ângulo em graus<input name="angle" required type="number" step="any" defaultValue={90} className={`${input} ml-2 w-20`} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label>Pivô X<input name="x" required type="number" step="any" min={0} max={doc.width - 1}
              defaultValue={(scope.rect?.x ?? 0) + ((scope.rect?.w ?? doc.width) - 1) / 2} className={`${input} w-full`} /></label>
            <label>Pivô Y<input name="y" required type="number" step="any" min={0} max={doc.height - 1}
              defaultValue={(scope.rect?.y ?? 0) + ((scope.rect?.h ?? doc.height) - 1) / 2} className={`${input} w-full`} /></label>
          </div>
          <p className="text-[#a6adc8]">A rotação usa pixels inteiros e recorta o que ultrapassar a área da edição.</p>
          <button type="submit" className={button} data-testid="pixel-preview-rotation" disabled={layerLocked}>Visualizar rotação</button>
        </form>
      </details>
      <div className="grid grid-cols-2 gap-2"><label>Largura<input aria-label="Largura da imagem" type="number" min={8} max={512} value={width} onChange={e => { const n = Number(e.target.value); setWidth(n); if (proportional) setHeight(Math.round(n * doc.height / doc.width)); }} className={`${input} w-full`} /></label><label>Altura<input aria-label="Altura da imagem" type="number" min={8} max={512} value={height} onChange={e => { const n = Number(e.target.value); setHeight(n); if (proportional) setWidth(Math.round(n * doc.width / doc.height)); }} className={`${input} w-full`} /></label></div>
      <label className="flex gap-2"><input type="checkbox" checked={proportional} onChange={e => setProportional(e.target.checked)} />Manter proporção</label>
      <button type="button" className={button} data-testid="pixel-resize-image" onClick={() => run(() => scalePixelDoc(doc, width, height), "Redimensionar conteúdo sem suavizar pixels", true)}>Redimensionar imagem</button>
      <label>Converter o original com<select aria-label="Método de conversão" value={conversion} onChange={e => setConversion(e.target.value as PixelConversion)} className={`${input} mt-1 w-full`}>{IMAGE_CONVERSIONS.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <p className="text-[#a6adc8]">{IMAGE_CONVERSIONS.find(m => m.id === conversion)?.description}</p>
      <button type="button" disabled={!p.originalAvailable} className={button} data-testid="pixel-reconvert" onClick={() => p.onReconvert(conversion)}>Reconverter original preservado</button>
    </div>}
    {task === "colors" && <div className="flex flex-col gap-3">
      <div className="rds-pixel-effects" data-testid="pixel-effect-catalog" role="group" aria-label="Efeitos e paletas prontas">
        {PIXEL_EFFECTS.map(effectEntry => (
          <button type="button" key={effectEntry.id} className="rds-pixel-effect" title={effectEntry.hint}
            disabled={layerLocked} aria-pressed={proposal?.label === effectEntry.name}
            data-testid={`pixel-filter-${effectEntry.id}`} onClick={() => effect(effectEntry.id)}>
            <span className="rds-pixel-effect-thumb" aria-hidden="true">
              <PixelFrameCanvas doc={doc} index={scope.frame} label="" effect={effectEntry.id} />
            </span>
            <span>{effectEntry.name}</span>
          </button>
        ))}
      </div>
      <PixelSequencePanel doc={doc} scope={scope} previewActive={Boolean(proposal?.sequence)}
        onPreview={(next, sequence, step) => show(next, CLASSIC_SEQUENCES[sequence.effect].label + " · passo " + (step + 1), false, false, undefined, sequence)}
        onCancel={() => { setProposal(null); p.onPreview(null); }} onDownload={savePixelFile} />
      <details className="rounded border border-[var(--rds-border-default)] p-2">
        <summary className="cursor-pointer font-semibold">Dithering ordenado e remapeamento</summary>
        <div className="mt-2 grid gap-2">
          <label>Dithering Bayer <select className={input} value={bayer} onChange={e => setBayer(Number(e.target.value) as typeof bayer)}>
            <option value={0}>Desligado</option><option value={2}>2×2</option><option value={4}>4×4</option>
          </select></label>
          {bayer !== 0 && <label>Intensidade {intensity}% <input aria-label="Intensidade Bayer" type="range" min={0} max={100} value={intensity} onChange={e => setIntensity(Number(e.target.value))} /></label>}
          <p>Com dithering, o efeito usa as cores já presentes no banco de cada pixel. Clique no efeito para atualizar a prévia.</p>
          <PixelSwapControls key={p.activeLine} bank={p.activeLine} doc={doc} locked={layerLocked}
            onSave={preset => { p.onCommit({ ...doc, paletteSwaps: [...(doc.paletteSwaps ?? []).filter(item => item.name !== preset.name || item.line !== preset.line), preset] }, doc); setMessage("Preset de índices salvo no recurso."); }}
            onPreview={(bank, slots) => run(() => remapPixelIndices(doc, scope, bank, slots), "Remapeamento por índice")} />
        </div>
      </details>
      <PixelZoomControls key={doc.layers[scope.layer].id} doc={doc} scope={scope} locked={layerLocked}
        onPreview={(next, label, overlay) => show(next, label, false, false, overlay)} />
      <details className="rounded border border-[var(--rds-border-default)] p-2" data-testid="pixel-color-adjustments">
      <summary className="font-semibold">Ajustes de cor e transparência</summary>
      <div className="mt-2 flex flex-col gap-3">
      <fieldset className="grid min-w-0 gap-2"><legend className="font-semibold">Transparência e isolamento</legend>
      <div className="grid grid-cols-2 gap-2" aria-label="Cor transparente" role="group">
        <button type="button" className={button} data-testid="pixel-transparent-island" disabled={layerLocked} onClick={() => p.onSelectTool("transparent")}>Cor transparente · ilha</button>
        <button type="button" className={button} data-testid="pixel-transparent-color" disabled={layerLocked || p.primary % 16 === 0}
          onClick={() => show(makeColorTransparent(doc, scope, p.primary), "Cor transparente na área escolhida", false, true)}>
          Remapear a cor escolhida
        </button>
      </div>
      {doc.target === "sprite" ? (
        <div className="grid gap-2 rounded border border-[var(--rds-border-subtle)] p-2">
          <label className="flex items-center justify-between gap-2">Padrão do Fantasma
            <select value={ghostPhase} onChange={(event) => setGhostPhase(event.target.value === "1" ? 1 : 0)} className={input}>
              <option value="0">Par</option><option value="1">Ímpar</option>
            </select>
          </label>
          <button type="button" data-studio-command="ghost" title={layerLocked ? "Desbloqueie a camada para simular o Fantasma." : undefined} data-testid="pixel-preview-ghost" disabled={layerLocked} className={button}
            onClick={() => show(ditherTransparency(doc, scope, ghostPhase), "Fantasma por pixels alternados", false, true, undefined, undefined, true)}>
            Prévia do Fantasma
          </button>
          <p className="text-[#a6adc8]">Alterna pixels opacos e transparentes na área escolhida. {ghostBlock ?? "Use a prévia e salve uma variante antes de vinculá-la ao jogo."}</p>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2"><button type="button" className={button} data-testid="pixel-isolate-color" onClick={() => p.onIsolation(p.primary)}>Isolar cor escolhida</button><button type="button" className={button} onClick={() => p.onIsolation(null)}>Mostrar todas</button></div>
      <p className="text-[#a6adc8]">As outras cores ficam esmaecidas e protegidas. Combine com Seleção para editar só uma região. A prévia e o PNG final conservam todas as cores.</p>
      </fieldset>
      <fieldset className="grid min-w-0 gap-2"><legend className="font-semibold">Ajustar cor e iluminação</legend>
      <label>Brilho: {brightness}<input type="range" aria-label="Brilho" min={-100} max={100} value={brightness} onChange={e => setBrightness(Number(e.target.value))} className="block w-full" /></label>
      <label>Contraste: {contrast}<input type="range" aria-label="Contraste" min={-100} max={100} value={contrast} onChange={e => setContrast(Number(e.target.value))} className="block w-full" /></label>
      <button type="button" className={button} data-testid="pixel-preview-adjust" disabled={layerLocked} onClick={() => effect("adjust")}>Visualizar ajustes</button>
      <p className="text-[#a6adc8]">Cores e efeitos são adaptados a 15 cores por paleta. Edições locais preservam as cores usadas nas outras regiões, camadas e quadros; a prévia informa aproximações.</p>
      </fieldset>
      <button type="button" className={button} onClick={() => run(() => unifyPixelPalettes(doc), "Unificar paletas do recurso inteiro")}>Unificar paletas</button>
      <p className="text-[#a6adc8]">Converte todas as camadas, inclusive ocultas, e todos os quadros para uma paleta comum de até 15 cores + transparência. A redução pode aproximar cores; confira antes de aplicar. Necessário para salvar PNG quando a arte mistura paletas incompatíveis.</p>
      </div>
      </details>
    </div>}
    {task === "compose" && <div className="flex flex-col gap-3">
      <button type="button" className={button} disabled={busy} data-testid="pixel-collage" onClick={() => void addImage()}>{busy ? "Preparando imagem…" : "Adicionar imagem / adesivo"}</button>
      <p className="text-[#a6adc8]">Cada imagem entra em uma camada independente, ajustada ao canvas e às cores atuais. Escolha PNG com transparência para um adesivo; Mover arrasta a camada.</p>
      <label>Texto<input data-testid="pixel-text" aria-label="Texto da camada" maxLength={120} value={text} onChange={e => setText(e.target.value)} className={`${input} mt-1 w-full`} /></label>
      <div role="group" aria-label="Cor do texto e da borda"><p className="mb-1">Cor do texto e da borda · paleta {p.assetLine + 1}</p><div className="grid grid-cols-8 gap-1">{doc.palettes[p.assetLine].slice(1).map((color, i) => <button type="button" key={i} aria-label={`Cor de texto ${i + 1}: ${mdColorToCss(color)}`} aria-pressed={p.primary === packPixel(p.assetLine, i + 1)} onClick={() => p.onPrimary(packPixel(p.assetLine, i + 1))} className={`h-7 rounded border focus-visible:outline focus-visible:outline-2 ${p.primary === packPixel(p.assetLine, i + 1) ? "ring-2 ring-[#7dd3fc]" : "border-[#313244]"}`} style={{background:mdColorToCss(color)}} />)}</div></div>
      <label>Tamanho do texto<input aria-label="Tamanho do texto" type="number" min={6} max={96} value={fontSize} onChange={e => setFontSize(Math.max(6, Math.min(96, Number(e.target.value) || 6)))} className={`${input} ml-2 w-16`} /></label>
      <button type="button" className={button} data-testid="pixel-add-text" onClick={() => { try { addText(); } catch (e) { setMessage(e instanceof Error ? e.message : String(e)); } }}>Adicionar texto na cor escolhida</button>
      <label>Espessura: {thickness}px<input aria-label="Espessura da borda" type="range" min={1} max={8} value={thickness} onChange={e => setThickness(Number(e.target.value))} className="block w-full" /></label>
      <button type="button" data-testid="pixel-add-border" className={button} onClick={() => border(false)}>Moldura</button>
      {doc.spriteFields && <div className="grid grid-cols-2 gap-2">
        <button type="button" data-testid="pixel-add-outline-mode2" className={button} disabled={layerLocked}
          onClick={() => border(true, thickness === 1 && !mode2Diagonals ? 4 : 8)}>Contorno do objeto · modo 2</button>
        <label><input type="checkbox" checked={mode2Diagonals} disabled={thickness !== 1}
          onChange={event => setMode2Diagonals(event.target.checked)} /> Contorno de 1 px em 8 direções</label>
        <button type="button" className={button} disabled={layerLocked || !mode2Shadow.some(Boolean)} onClick={() =>
          run(() => addPixelSilhouette(doc, scope, p.primary, [mode2Shadow]), "Sombra projetada · modo 2")}>Visualizar sombra · modo 2</button>
        {["X", "Y"].map((axis, i) => <label key={axis}>Sombra {axis}<input className={input + " w-full"} type="number" min={-16} max={16}
          value={mode2Shadow[i]} onChange={event => {
            const next: [number, number] = [...mode2Shadow];
            next[i] = Math.trunc(Math.max(-16, Math.min(16, Number(event.target.value))));
            setMode2Shadow(next);
          }} /></label>)}
      </div>}
      <PixelFinishPanel doc={doc} scope={scope} primary={p.primary} bank={p.activeLine} locked={layerLocked} onPreview={previewFinish} />
    </div>}
    {task === "tiles" && <div className="flex flex-col gap-3">
      {doc.frames.length > 1 && <label className="flex gap-2"><input type="checkbox" checked={p.allFrames}
        onChange={event => p.onAllFrames(event.target.checked)} />Limpar esta camada em todos os quadros</label>}
      <PixelFinishPanel cleanup doc={doc} scope={scope} primary={p.primary} bank={p.activeLine} locked={layerLocked} onPreview={previewFinish} />
      {doc.target === "plane" ? <details open={seamOpen} onToggle={(event) => setSeamOpen(event.currentTarget.open)}>
        <summary className={`${button} cursor-pointer`} data-testid="pixel-open-seam-preview">Prévia de emenda</summary>
        {seamOpen ? <PixelSeamPreview doc={doc} frame={scope.frame} onSelectTile={(tile) => { p.onSelection(tile); p.onTileMap(true); }} /> : null}
      </details> : null}
      <label className="flex gap-2"><input type="checkbox" data-testid="pixel-tile-map" checked={p.tileMap} onChange={e => p.onTileMap(e.target.checked)} />Mostrar mapa de tiles 8×{pixelTileHeight(doc)}</label>
      <label>Destacar<select aria-label="Informação do mapa de tiles" value={p.tileView} onChange={e => p.onTileView(e.target.value as PixelTileView)} className={`${input} mt-1 w-full`}><option value="repeated">Padrões repetidos</option><option value="mirrored">Reutilização com espelho</option><option value="exclusive">Cores exclusivas de um tile</option><option value="conflicts">Mistura de paletas</option></select></label>
      <p>{unique} padrões únicos / {visibleTiles.length} tiles visíveis. Economia potencial de {(Math.max(0, visibleTiles.length - unique) * pixelTileHeight(doc) * 4 / 1024).toFixed(2)} KB em padrões deste quadro.</p>
      {depthLevel > 0 && <p>Pseudo-zoom −{depthLevel} · {p.tiles.length - visibleTiles.length} tiles vazios neste quadro. O manifesto de profundidade omite esses blocos.</p>}
      <p>{tileMatches} tiles correspondem ao destaque atual. Amplie para 3× para ver os números no mapa.</p>
      <p className="text-[#a6adc8]">Verde: repetição · roxo: espelho · amarelo: cor exclusiva · vermelho: conflito. Transparência não conta como cor. Clique num tile para inspecionar e editar.</p>
      {p.selectedTile && <div data-testid="pixel-tile-inspector" className="rounded border border-[#313244] p-2">Tile {p.selectedTile.id + 1} · ({p.selectedTile.tx}, {p.selectedTile.ty})<br />Padrão {p.selectedTile.pattern + 1} · {p.selectedTile.copies} usos · {p.selectedTile.flip}<br />{p.selectedTile.colors} cores · {p.selectedTile.exclusiveColors} exclusivas · paleta {p.selectedTile.lines.map(l => l + 1).join(", ") || "vazia"}</div>}
      <div className="grid grid-cols-3 gap-1">{([['h', 'Espelhar H'], ['v', 'Espelhar V'], ['rotate', 'Girar 90°']] as const).map(([id, label]) => <button type="button" key={id} disabled={!p.selectedTile || layerLocked} className={button} onClick={() => p.onTileTransform(id)}>{label}</button>)}</div>
      <button type="button" className={button} onClick={() => p.onSelection(null)}>Limpar seleção do tile</button>
      <p className="text-[#a6adc8]">Os botões acima alteram a arte. O compilador SGDK pode compartilhar padrões e espelhos H/V mantendo a imagem. Rotação 90° não é um recurso gratuito do VDP. A estimativa não inclui mapas, sprites, fonte ou reservas da cena; confira o build real.</p>
    </div>}
    {message && <p role="status" data-testid="pixel-image-message" className="mt-3 text-[#f9e2af]">{message}</p>}
    {proposal && (p.proposalHost ? createPortal(renderProposal(), p.proposalHost) : renderProposal())}
  </section>;
}

const identitySlots = () => Array.from({ length: 15 }, (_, index) => index + 1);

function PixelSwapControls({ bank, doc, locked, onSave, onPreview }: {
  bank: number; doc: PixelDoc; locked: boolean;
  onSave: (preset: NonNullable<PixelDoc["paletteSwaps"]>[number]) => void;
  onPreview: (bank: number, slots: number[]) => void;
}) {
  const [name, setName] = useState("");
  const [slots, setSlots] = useState(identitySlots);
  const presets = (doc.paletteSwaps ?? []).filter(preset => preset.line === bank);
  return <fieldset className="grid min-w-0 gap-2">
    <legend className="font-semibold">Remapear índices · PAL{bank}</legend>
    <p>As trocas são simultâneas. Índice 0 e cores da paleta são preservados.</p>
    <label>Preset <select className={input} value="" onChange={e => {
      const preset = presets.find(item => item.name === e.target.value);
      if (preset) { setName(preset.name); setSlots(preset.slots); }
    }}><option value="">Carregar preset</option>{presets.map(preset => <option key={preset.name}>{preset.name}</option>)}</select></label>
    <div className="grid grid-cols-3 gap-1" role="group" aria-label="Tabela origem e destino">
      {slots.map((target, i) => <label key={i} className="flex items-center justify-between gap-1">
        {i + 1} →
        <select className={input} aria-label={"Destino do índice " + (i + 1)} value={target} onChange={e => setSlots(previous => previous.map((slot, at) => at === i ? Number(e.target.value) : slot))}>
          {identitySlots().map(slot => <option value={slot} key={slot}>{slot}</option>)}
        </select>
      </label>)}
    </div>
    <label>Nome do preset <input className={input + " w-full"} value={name} maxLength={48} onChange={e => setName(e.target.value)} /></label>
    <div className="flex flex-wrap gap-1">
      <button type="button" className={button} disabled={!name.trim()} onClick={() => onSave({ name: name.trim(), line: bank, slots })}>Salvar preset</button>
      <button type="button" className={button} onClick={() => { setName(""); setSlots(identitySlots()); }}>Restaurar tabela</button>
      <button type="button" className={button} disabled={locked} onClick={() => onPreview(bank, slots)}>Visualizar troca</button>
    </div>
  </fieldset>;
}

function savePixelFile(name: string, bytes: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function zoomHeader(name: string, manifest: ReturnType<typeof buildPixelZoomTable>["manifest"]): string {
  const entries = manifest.levels.flatMap(level => level.frames.flatMap(frame => frame.tiles));
  let offset = 0;
  const stages = manifest.levels.flatMap(level => level.frames.map(frame => {
    const fields = [level.level, frame.sheetIndex, frame.durationMs, offset, frame.tiles.length];
    offset += frame.tiles.length;
    return "    {" + fields.join(", ") + "}";
  }));
  const patterns = manifest.patterns.map(tile => {
    const data = tile.filter((_, n) => n % 2 === 0).map((value, n) => value * 16 + tile[n * 2 + 1]);
    return "    {" + data.map(byte => "0x" + byte.toString(16).padStart(2, "0")).join(", ") + "}";
  });
  const guard = (name + "_DEPTH_H").toUpperCase();
  return [
    "#ifndef " + guard, "#define " + guard, "#include <stdint.h>", "",
    "enum { " + name + "_depth_width = " + manifest.width + ", " + name + "_depth_height = " + manifest.height
      + ", " + name + "_depth_tile_size = " + manifest.tileSize + ", " + name + "_depth_stage_count = " + manifest.levels.length + " };",
    "/* Tiles vazios omitidos. Tile = posição linear na grade 8x8. */",
    "static const uint32_t " + name + "_depth_tiles[][4] = { /* tile, pattern, bank, flip (1 = H, 2 = V) */",
    (entries.map(tile => "    {" + [tile.id, tile.pattern, tile.bank, tile.flip].join(", ") + "}").join(",\n") || "    {0, 0, 0, 0}"), "};",
    "static const uint32_t " + name + "_depth_frames[][5] = { /* level, sheetIndex, durationMs, firstTile, tileCount */",
    stages.join(",\n"), "};",
    "static const uint8_t " + name + "_depth_patterns[][32] = {",
    (patterns.join(",\n") || "    {0}"), "};",
    "#endif", "",
  ].join("\n");
}

function PixelZoomControls({ doc, scope, locked, onPreview }: {
  doc: PixelDoc; scope: PixelEditScope; locked: boolean;
  onPreview: (doc: PixelDoc, label: string, overlay?: PixelPreviewOverlay) => void;
}) {
  const [open, setOpen] = useState(false);
  const track = useMemo(() => pixelZoomSource(doc, scope.layer), [doc, scope.layer]);
  const [options, setOptions] = useState(track.options);
  const [level, setLevel] = useState(track.sourceFrames[scope.frame].level);
  const [overlays, setOverlays] = useState(false);
  const [deduplicate, setDeduplicate] = useState(true);
  const [message, setMessage] = useState("");
  const [table, setTable] = useState<{ result: ReturnType<typeof buildPixelZoomTable>; base: PixelDoc; parameters: typeof options; dedup: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const tableReady = table?.base === doc && table.parameters === options && table.dedup === deduplicate;
  const supported = doc.target === "sprite" && !doc.spriteFields;
  const scoped = Boolean(scope.rect || scope.color != null);
  const planned = useMemo(() => {
    if (!open || !supported) return { stages: [], error: "" };
    try { return { stages: planPixelZoom(doc, track.sourceFrames, options), error: "" }; }
    catch (error) { return { stages: [], error: String(error) }; }
  }, [doc, open, options, supported, track.sourceFrames]);
  const max = Math.max(0, planned.stages.length - 1), target = Math.min(level, max);
  const applied = track.sourceFrames[scope.frame].level;
  const showLevel = (value: number, showOverlays = overlays) => {
    setLevel(value);
    const stage = planned.stages[value];
    if (!stage) return;
    try {
      const otherApplied = track.sourceFrames.some((frame, i) => i !== scope.frame && frame.level > 0);
      if (!scope.allFrames && otherApplied && JSON.stringify(track.options) !== JSON.stringify(options)) {
        throw new Error("Aplique a nova configuração em todos os quadros para manter o mesmo plano de cortes.");
      }
      const next = applyPixelZoom(doc, scope, track, stage, options);
      const original = applyPixelZoom(doc, scope, track, planned.stages[0], options);
      const overlay: PixelPreviewOverlay = { original };
      if (showOverlays) {
        overlay.cutX = Array.from({ length: doc.width }, (_, i) => i).filter(i => !stage.columns.includes(i));
        overlay.cutY = Array.from({ length: doc.height }, (_, i) => i).filter(i => !stage.rows.includes(i));
        overlay.tiles = analyzeTiles(next, compositeFrame(next, scope.frame)).flatMap((tile, id) => tile.empty ? [id] : []);
      }
      onPreview(next, value ? "Pseudo-zoom −" + value + " · " + stage.width + "×" + stage.height : "Pseudo-zoom · Original", overlay);
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const makeTable = () => {
    try {
      const result = buildPixelZoomTable(doc, scope.layer, track, planned.stages, options, deduplicate);
      setTable({ result, base: doc, parameters: options, dedup: deduplicate });
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const stageName = (index: number) => index === 0 ? "Original" : "−" + index;
  const fileName = sanitizeSymbol(doc.name);
  return <details className="rounded border border-[var(--rds-border-default)] p-2" data-testid="pixel-depth-zoom" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Pseudo-zoom e tabela de profundidade</summary>
    {open && <div className="mt-2 grid gap-2">
      <p>Experimental · Original e estágios usam os mesmos cortes em todos os quadros. O canvas e os índices permanecem no formato do recurso.</p>
      {!supported && <p>Disponível em sprites com tiles 8×8. Fundos e campos do modo 2 permanecem no editor próprio.</p>}
      {locked && <p>Desbloqueie a camada em Camadas.</p>}
      {scoped && <p>Limpe a seleção e o isolamento de cor. O efeito usa a camada inteira.</p>}
      {planned.error && <p role="status">{planned.error}</p>}
      <fieldset disabled={!supported || locked || scoped} className="grid min-w-0 gap-2">
        <div className="grid grid-cols-2 gap-2">
          <label>Faixas por eixo <select className={input + " w-full"} value={options.divisions} onChange={e => setOptions({ ...options, divisions: e.target.value === "4" ? 4 : 6 })}><option value={4}>4 faixas</option><option value={6}>6 faixas</option></select></label>
          <label>Eixos <select className={input + " w-full"} value={options.axes} onChange={e => setOptions({ ...options, axes: e.target.value as typeof options.axes })}><option value="xy">XY</option><option value="x">X</option><option value="y">Y</option></select></label>
          <label>Âncora <select className={input + " w-full"} value={options.anchor} onChange={e => setOptions({ ...options, anchor: e.target.value === "base" ? "base" : "center" })}><option value="base">Base-centro</option><option value="center">Centro</option></select></label>
          <label>Mínimo por eixo <input className={input + " w-full"} type="number" min={2} max={512} value={options.minimum} onChange={e => setOptions({ ...options, minimum: Math.min(512, Math.max(2, Number(e.target.value))) })} /></label>
          <label>Limite de níveis <select className={input + " w-full"} value={options.maxLevels} onChange={e => setOptions({ ...options, maxLevels: Number(e.target.value) })}>{[1, 2, 3].map(n => <option key={n}>{n}</option>)}</select></label>
        </div>
        {max < options.maxLevels && planned.stages.length > 0 && <p>Disponível até {stageName(max)}. O próximo nível ultrapassaria o mínimo ou removeria detalhes protegidos.</p>}
        <label>Nível exibido <select className={input} value={target} onChange={e => showLevel(Number(e.target.value))}>
          {planned.stages.map(stage => <option key={stage.level} value={stage.level}>{stageName(stage.level)} · {stage.width}×{stage.height}</option>)}
        </select></label>
        <p>Aplicado neste quadro: {stageName(applied)}.</p>
        {applied > 0 && <p>Os níveis partem do original preservado. Retoques feitos após aplicar um nível podem ser substituídos ao recalcular.</p>}
        <label><input type="checkbox" checked={overlays} onChange={e => { setOverlays(e.target.checked); if (planned.stages[target]) showLevel(target, e.target.checked); }} /> Cortes no original e tiles vazios no resultado</label>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={button} data-testid="pixel-depth-preview" disabled={!planned.stages.length} onClick={() => showLevel(target)}>Visualizar nível</button>
          <button type="button" className={button} data-testid="pixel-depth-next" disabled={applied >= max} onClick={() => showLevel(applied + 1)}>+1 nível</button>
        </div>
        <label><input type="checkbox" checked={deduplicate} onChange={e => setDeduplicate(e.target.checked)} /> Deduplicar padrões no manifesto</label>
        <button type="button" className={button} data-testid="pixel-depth-generate" disabled={!planned.stages.length} onClick={makeTable}>Gerar tabela de profundidade</button>
        {table && tableReady && <>
          <p>{table.result.manifest.levels.length} estágios · {doc.frames.length} quadros por estágio · {table.result.manifest.patterns.length} padrões armazenados.</p>
          <div className="flex flex-wrap gap-1">{table.result.manifest.levels.map(stage => (
            <button type="button" className={button} key={stage.level} onClick={() => showLevel(stage.level)}>{stageName(stage.level)} · {stage.frames[scope.frame].empty.length} tiles vazios</button>
          ))}</div>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={button} disabled={exporting} onClick={async () => {
              setExporting(true);
              try {
                const sheet = await exportSheetPng(table.result.sheet);
                savePixelFile(fileName + "_profundidade.png", sheet.png as BlobPart, "image/png");
              } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
              finally { setExporting(false); }
            }}>Baixar folha PNG</button>
            <button type="button" className={button} onClick={() => savePixelFile(fileName + "_profundidade.json", JSON.stringify(table.result.manifest, null, 2), "application/json")}>Baixar manifesto JSON</button>
            <button type="button" className={button} onClick={() => savePixelFile(fileName + "_profundidade.h", zoomHeader(fileName, table.result.manifest), "text/plain")}>Baixar tabela C</button>
          </div>
          <p>O manifesto e a tabela C armazenam somente tiles ocupados. A folha mantém a grade original. O uso dos estágios no jogo é definido no código do projeto.</p>
        </>}
      </fieldset>
      {message && <p role="status">{message}</p>}
    </div>}
  </details>;
}
