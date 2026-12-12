import { useEffect, useMemo, useRef, useState } from "react";
import {
  CLASSIC_SEQUENCES, classicSequenceBlocked, classicSequenceHeader, classicSequenceManifest, classicSequenceSheet,
  generateClassicSequence, previewClassicStep, type ClassicEffect, type ClassicParameters, type ClassicSequence, type SequenceCategory,
} from "../../core/pixelSequences";
import { exportSheetPng, sanitizeSymbol, type PixelDoc, type PixelEditScope } from "../../core/pixelEditor";

interface Props {
  doc: PixelDoc;
  scope: PixelEditScope;
  previewActive: boolean;
  onPreview: (doc: PixelDoc, sequence: ClassicSequence, step: number) => void;
  onCancel: () => void;
  onDownload: (name: string, content: BlobPart, mime: string) => void;
}

const categories: Record<SequenceCategory, string> = { palette: "Paleta", status: "Dano / Status", motion: "Movimento / Transição" };
const effects = Object.keys(CLASSIC_SEQUENCES) as ClassicEffect[];
const fieldClass = "w-full min-w-0 rounded border border-[var(--rds-border-subtle)] bg-[var(--rds-surface-panel)] p-1";

export default function PixelSequencePanel(p: Props) {
  const { doc, scope, previewActive } = p;
  const [category, setCategory] = useState<SequenceCategory | "all">("all");
  const [effect, setEffect] = useState<ClassicEffect>("cycle");
  const [values, setValues] = useState<ClassicParameters>({});
  const [generated, setGenerated] = useState<{ document: PixelDoc; frame: number; layer: number; all: boolean; sequence: ClassicSequence } | null>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const blocked = classicSequenceBlocked(doc, scope);
  const entry = CLASSIC_SEQUENCES[effect];
  const sequence = !blocked && generated?.document === doc && generated.frame === scope.frame
    && generated.layer === scope.layer && generated.all === Boolean(scope.allFrames) ? generated.sequence : null;
  const steps = useMemo(() => sequence?.output === "palette-ramp" ? sequence.steps
    : sequence?.frames.filter(frame => frame.sourceIndex === scope.frame), [sequence, scope.frame]);
  const preview = useRef(p.onPreview);
  preview.current = p.onPreview;
  const current = useRef({ doc, frame: scope.frame, layer: scope.layer, all: Boolean(scope.allFrames), sequence });
  current.current = { doc, frame: scope.frame, layer: scope.layer, all: Boolean(scope.allFrames), sequence };

  useEffect(() => {
    if (!playing || !previewActive || !sequence || !steps?.length) return;
    if (!sequence.loop && step === steps.length - 1) { setPlaying(false); return; }
    const next = (step + 1) % steps.length;
    const timer = window.setTimeout(() => {
      setStep(next);
      preview.current(previewClassicStep(doc, scope.layer, sequence, scope.frame, next), sequence, next);
    }, steps[step].durationMs);
    return () => window.clearTimeout(timer);
  }, [doc, playing, previewActive, scope.frame, scope.layer, sequence, step, steps]);

  const reset = () => {
    setPlaying(false); setGenerated(null); setError(""); setStep(0);
    if (previewActive) p.onCancel();
  };
  const choose = (next: ClassicEffect) => { reset(); setEffect(next); setValues({}); };
  const show = (value: number) => {
    if (!sequence) return;
    setStep(value);
    p.onPreview(previewClassicStep(doc, scope.layer, sequence, scope.frame, value), sequence, value);
  };
  const generate = () => {
    reset();
    try {
      const next = generateClassicSequence(doc, scope, effect, values);
      setGenerated({ document: doc, frame: scope.frame, layer: scope.layer, all: Boolean(scope.allFrames), sequence: next });
      p.onPreview(previewClassicStep(doc, scope.layer, next, scope.frame, 0), next, 0);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };
  const layout = sequence?.output === "baked-frames"
    ? sequence.layouts[sequence.frames.findIndex(frame => frame.sourceIndex === scope.frame && frame.phase === step)] : undefined;
  const fileName = sanitizeSymbol(doc.name) + "_fx_" + effect;
  return <details data-testid="pixel-classic-sequences" className="rounded border border-[var(--rds-border-default)] p-2" onToggle={event => {
    if (!event.currentTarget.open) setPlaying(false);
  }}>
    <summary className="cursor-pointer font-semibold">Sequências clássicas · Experimental</summary>
    <div className="mt-2 grid gap-2">
      <label>Categoria
        <select className={fieldClass} value={category} onChange={e => {
          const next = e.target.value as typeof category;
          setCategory(next);
          if (next !== "all" && entry.category !== next) choose(effects.find(id => CLASSIC_SEQUENCES[id].category === next)!);
        }}>
          <option value="all">Todas</option>
          {Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label>Efeito clássico
        <select className={fieldClass} data-testid="pixel-classic-effect" value={effect} onChange={e => choose(e.target.value as ClassicEffect)}>
          {effects.filter(id => category === "all" || CLASSIC_SEQUENCES[id].category === category)
            .map(id => <option key={id} value={id}>{CLASSIC_SEQUENCES[id].label}</option>)}
        </select>
      </label>
      <p><strong>{entry.output}</strong> · PAL0 · 32×32 px · índice 0 transparente.</p>
      {entry.output === "palette-ramp"
        ? <p>Zero padrões novos. A troca em jogo afeta os elementos que compartilham o banco. Exporte os passos para acioná-los pelo código.</p>
        : <p>A prévia usa a pose selecionada. A opção de todos os quadros gera os passos para cada pose. Os quadros adicionados formam um novo clipe no atlas.</p>}
      {effect === "silhouette" && <p>Para iluminar uma direção com zero tiles novos, use o índice reservado exclusivamente nos pixels dessa borda.</p>}
      {blocked && <p role="status">{blocked}</p>}
      <fieldset disabled={Boolean(blocked)} className="grid min-w-0 grid-cols-2 gap-2">
        <legend className="mb-1">Opções do efeito</legend>
        {Object.entries(entry.fields).map(([key, descriptor]) => {
          const spec: { title: string; value: string | number; min?: number; max?: number; choices?: Record<string, string> } = descriptor;
          const value = values[key] ?? spec.value;
          const update = (value: string | number) => { reset(); setValues(old => ({ ...old, [key]: value })); };
          return <label key={key} className={key === "rampIndices" ? "col-span-2" : ""}>{spec.title}
            {spec.choices ? <select className={fieldClass} value={value} onChange={e => update(e.target.value)}>
              {Object.entries(spec.choices).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select> : <input className={fieldClass} type={typeof spec.value === "number" ? "number" : "text"}
              min={spec.min} max={spec.max} value={value} onChange={e => update(typeof spec.value === "number" && e.target.value !== "" ? Number(e.target.value) : e.target.value)} />}
          </label>;
        })}
        <button type="button" className="rds-authoring-button col-span-2" data-testid="pixel-classic-generate" onClick={generate}>Gerar e visualizar sequência</button>
      </fieldset>
      {sequence && steps && <>
        <label>Passo da prévia
          <select className={fieldClass} data-testid="pixel-classic-step" value={step} onChange={event => { setPlaying(false); show(Number(event.target.value)); }}>
            {steps.map((frame, i) => <option key={i} value={i}>{i + 1} · {frame.durationMs} ms</option>)}
          </select>
        </label>
        <button type="button" className="rds-authoring-button" onClick={() => {
          if (playing && previewActive) { setPlaying(false); return; }
          show(step === steps.length - 1 && !sequence.loop ? 0 : step);
          setPlaying(true);
        }}>{playing && previewActive ? "Pausar sequência" : "Reproduzir sequência"}</button>
        <p role="status" data-testid="pixel-classic-tile-cost">{sequence.originalTiles} padrões originais · {sequence.extraTiles} extras.
          {layout && <> Neste passo, {layout.empty.length} tiles vazios e {layout.tiles.filter(tile => tile.pattern < sequence.originalTiles).length} posições reutilizam padrões originais.</>}
        </p>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="rds-authoring-button" onClick={() => p.onDownload(fileName + ".json", JSON.stringify(classicSequenceManifest(sequence), null, 2), "application/json")}>Baixar JSON</button>
          <button type="button" className="rds-authoring-button" onClick={() => p.onDownload(fileName + ".h", classicSequenceHeader(doc.name, sequence), "text/plain")}>Baixar C</button>
          {sequence.output === "baked-frames" && <button type="button" className="rds-authoring-button" disabled={exporting} onClick={async () => {
            const request = current.current;
            setExporting(true);
            try {
              const sheet = await exportSheetPng(classicSequenceSheet(doc, sequence));
              if (current.current.sequence === request.sequence && current.current.doc === request.doc) p.onDownload(fileName + ".png", sheet.png as BlobPart, "image/png");
            } catch (reason) {
              if (current.current.sequence === request.sequence) setError(reason instanceof Error ? reason.message : String(reason));
            } finally { setExporting(false); }
          }}>Baixar PNG</button>}
        </div>
      </>}
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
