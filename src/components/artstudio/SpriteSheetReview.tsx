import { useEffect, useRef, useState, type PointerEvent } from "react";
import { pixelFrameTicks } from "../../core/pixelEditor";
import type { PreparedSheet, SheetAnnotation, SheetBackground, SheetClip, SheetRect, SheetSelection } from "../../core/imageIngress";

const field = "rds-surface-panel rds-border-subtle rounded border px-2 py-1";
const backgroundNames: Record<string, string> = {
  auto: "Automático", alpha: "Transparência original", keep: "Manter fundo",
  uniform: "Fundo uniforme", checker: "Fundo xadrez", cells: "Fundo por célula",
};

interface Props {
  sheet: PreparedSheet;
  projectFps?: number;
  width: number;
  height: number;
  background: SheetBackground;
  disabled: boolean;
  onAnalyze: (background: SheetBackground) => void;
  onConvert: (selection: SheetSelection) => void;
}

interface ReviewedClip extends SheetClip {
  selected: boolean;
}

interface Point { x: number; y: number }

function rectangle(a: Point, b: Point): SheetRect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export default function SpriteSheetReview({ sheet, projectFps = 60, width, height, background, disabled, onAnalyze, onConvert }: Props) {
  const [clips, setClips] = useState<ReviewedClip[]>(() => sheet.clips.map(clip => ({ ...clip, selected: true })));
  const [annotations, setAnnotations] = useState(sheet.annotations);
  const [clipIndex, setClipIndex] = useState(0);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [original, setOriginal] = useState(true);
  const [marking, setMarking] = useState<"frame" | "exclude" | null>(null);
  const [dragBox, setDragBox] = useState<SheetRect | null>(null);
  const [zoom, setZoom] = useState(1);
  const point = useRef<Point | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = clips[clipIndex];
  const frame = active?.frames[frameIndex];
  const count = clips.reduce((sum, clip) => sum + (clip.selected ? clip.frames.length : 0), 0);
  const previewUrl = `data:image/png;base64,${sheet.preview_base64}`;

  useEffect(() => {
    if (!playing || !active || active.frames.length < 2) return;
    const timer = window.setTimeout(() => {
      if (frameIndex + 1 < active.frames.length) setFrameIndex(frameIndex + 1);
      else if (active.loop) setFrameIndex(0);
      else setPlaying(false);
    }, 1000 / Math.max(1, active.fps));
    return () => window.clearTimeout(timer);
  }, [active, frameIndex, playing]);

  const frameMs = active ? Math.round(1000 / active.fps) : 0;
  const frameTicks = pixelFrameTicks(frameMs, projectFps);

  // Draw from the bounded preview. The original-size rectangle remains the
  // authority for conversion, including when an empty frame has no pixels.
  const previewImage = useRef<HTMLImageElement | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  useEffect(() => {
    const image = new Image();
    image.onload = () => { previewImage.current = image; setPreviewReady(true); };
    image.src = previewUrl;
    return () => { image.onload = null; previewImage.current = null; };
  }, [previewUrl]);
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    const image = previewImage.current;
    if (!context) return;
    context.clearRect(0, 0, 180, 120);
    if (!image || !frame || !active) return;
    const maxW = Math.max(...active.frames.map(item => item.width));
    const tallest = Math.max(...active.frames.map(item => item.height));
    const top = Math.min(...active.frames.map(item => item.y));
    const span = Math.max(...active.frames.map(item => item.y + item.height)) - top;
    const useLayout = active.anchor === "layout" && span <= tallest * 2;
    const maxH = useLayout ? span : tallest;
    const scale = Math.min(172 / maxW, 112 / maxH);
    const fx = (180 - frame.width * scale) / 2;
    const offset = useLayout ? frame.y - top : (maxH - frame.height) * (active.anchor === "center" ? 0.5 : 1);
    const fy = (120 - maxH * scale) / 2 + offset * scale;
    const sx = image.naturalWidth / width;
    const sy = image.naturalHeight / height;
    context.imageSmoothingEnabled = false;
    context.drawImage(image, frame.x * sx, frame.y * sy, frame.width * sx, frame.height * sy, fx, fy, frame.width * scale, frame.height * scale);
    for (const { rect, ignore } of annotations) {
      if (!ignore) continue;
      const x = Math.max(frame.x, rect.x), y = Math.max(frame.y, rect.y);
      const right = Math.min(frame.x + frame.width, rect.x + rect.width);
      const bottom = Math.min(frame.y + frame.height, rect.y + rect.height);
      if (x < right && y < bottom) context.clearRect(fx + (x - frame.x) * scale, fy + (y - frame.y) * scale, (right - x) * scale, (bottom - y) * scale);
    }
  }, [active, annotations, frame, width, height, previewReady]);

  function select(index: number, occurrence = 0) {
    setClipIndex(index);
    setFrameIndex(occurrence);
    setPlaying(false);
  }

  function updateClip(change: Partial<ReviewedClip>) {
    setClips(current => current.map((item, index) => index === clipIndex ? { ...item, ...change } : item));
  }

  function addFrame(area: SheetRect) {
    if (active) {
      updateClip({ frames: [...active.frames, area] });
      select(clipIndex, active.frames.length);
    } else {
      setClips([{ name: "Sequência 1", frames: [area], fps: 10, loop: true, anchor: "layout", selected: true }]);
      select(0);
    }
  }

  function newClip() {
    setClips(current => [...current, { name: `Sequência ${current.length + 1}`, frames: [], fps: 10, loop: true, anchor: "layout", selected: true }]);
    select(clips.length);
    setMarking("frame");
  }

  function moveFrame(direction: number) {
    if (!active || !frame || !active.frames[frameIndex + direction]) return;
    const frames = active.frames.slice();
    frames[frameIndex] = frames[frameIndex + direction];
    frames[frameIndex + direction] = frame;
    updateClip({ frames });
    select(clipIndex, frameIndex + direction);
  }

  function splitClip() {
    if (!active || !frameIndex) return;
    const next = { ...active, name: `${active.name.slice(0, 54)} · parte 2`, frames: active.frames.slice(frameIndex) };
    setClips(current => [...current.slice(0, clipIndex), { ...active, frames: active.frames.slice(0, frameIndex) }, next, ...current.slice(clipIndex + 1)]);
    select(clipIndex + 1);
  }

  function joinClip() {
    const next = clips[clipIndex + 1];
    if (!active || !next) return;
    setClips(current => [...current.slice(0, clipIndex), { ...active, frames: [...active.frames, ...next.frames] }, ...current.slice(clipIndex + 2)]);
    select(clipIndex);
  }

  function updateRect(key: keyof SheetRect, value: number) {
    if (!active || !frame || !Number.isFinite(value)) return;
    const candidate = { ...frame, [key]: Math.round(value) };
    candidate.x = Math.max(0, Math.min(width - 1, candidate.x));
    candidate.y = Math.max(0, Math.min(height - 1, candidate.y));
    candidate.width = Math.max(1, Math.min(width - candidate.x, candidate.width));
    candidate.height = Math.max(1, Math.min(height - candidate.y, candidate.height));
    updateClip({ frames: active.frames.map((item, index) => index === frameIndex ? candidate : item) });
  }

  function coords(event: PointerEvent<HTMLDivElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(width, Math.round((event.clientX - bounds.left) * width / bounds.width))),
      y: Math.max(0, Math.min(height, Math.round((event.clientY - bounds.top) * height / bounds.height))),
    };
  }

  function finishMark(event: PointerEvent<HTMLDivElement>) {
    if (!point.current) return;
    const area = rectangle(point.current, coords(event));
    point.current = null;
    setDragBox(null);
    if (area.width < 1 || area.height < 1) return;
    if (marking === "exclude") {
      setAnnotations(current => [...current, { rect: area, text: "Exclusão manual", ignore: true }]);
    } else {
      addFrame(area);
    }
    setMarking(null);
  }

  const boundsStyle = (area: SheetRect) => ({ left: `${100 * area.x / width}%`, top: `${100 * area.y / height}%`,
    width: `${100 * area.width / width}%`, height: `${100 * area.height / height}%` });
  const sourceUrl = original ? `data:image/png;base64,${sheet.original_base64}` : previewUrl;

  return <fieldset disabled={disabled} data-testid="sprite-sheet-review" className="grid gap-3 text-sm">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2">Fundo
        <select className={field} value={background} onChange={event => onAnalyze(event.target.value as SheetBackground)}>
          {(["auto", "keep", "uniform", "checker", "cells"] as const).map(mode => <option key={mode} value={mode}>{backgroundNames[mode]}</option>)}
        </select>
      </label>
      <span className="text-xs" role="status">{backgroundNames[sheet.background]} · {count} quadro(s) selecionado(s) · {clips.length} clipe(s)</span>
      <label className="ml-auto inline-flex items-center gap-1"><input type="checkbox" checked={original} onChange={event => setOriginal(event.target.checked)} /> Original</label>
      <label className="flex items-center gap-1">Zoom
        <select value={zoom} className={field} onChange={event => setZoom(Number(event.target.value))}><option value={1}>Ajustar</option><option value={2}>2×</option><option value={4}>4×</option></select>
      </label>
    </div>
    {sheet.warnings.map(warning => <p key={warning} className="text-xs">{warning}</p>)}
    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(220px,0.8fr)]">
      <div className="grid min-w-0 content-start gap-2">
        <div className="max-h-[50vh] overflow-auto rounded border rds-border-subtle">
          <div className={`relative select-none ${marking ? "cursor-crosshair touch-none" : ""}`}
            style={{ width: `${zoom * 100}%` }}
            onPointerDown={event => {
              if (!marking || event.button !== 0) return;
              point.current = coords(event);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => { if (point.current) setDragBox(rectangle(point.current, coords(event))); }}
            onPointerUp={finishMark}
            onPointerCancel={() => { point.current = null; setDragBox(null); }}>
            <img src={sourceUrl} draggable={false} alt="Folha com recortes propostos" className="block h-auto w-full [image-rendering:pixelated]" />
            {clips.map((clip, ci) => clip.frames.map((area, fi) => <button type="button" key={`${ci}-${fi}`}
              tabIndex={ci === clipIndex && fi === frameIndex ? 0 : -1} aria-label={`${clip.name}, quadro ${fi + 1}`}
              style={boundsStyle(area)}
              className={`absolute border ${marking ? "pointer-events-none" : ""} ${ci === clipIndex && fi === frameIndex ? "z-10 border-2 border-sky-300 bg-sky-500/15" : clip.selected ? "border-emerald-400/80" : "border-slate-400/50"}`}
              onClick={() => select(ci, fi)} />))}
            {annotations.filter(item => item.ignore).map((item, index) => <span key={index} title={item.text}
              style={boundsStyle(item.rect)} className="pointer-events-none absolute border border-dashed border-amber-500 bg-amber-400/10" />)}
            {dragBox && <span style={boundsStyle(dragBox)} className="pointer-events-none absolute border-2 border-sky-400 bg-sky-500/15" />}
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={field} aria-pressed={marking === "frame"} onClick={() => setMarking(marking === "frame" ? null : "frame")}>Marcar quadro</button>
          <button type="button" className={field} aria-pressed={marking === "exclude"} onClick={() => setMarking(marking === "exclude" ? null : "exclude")}>Marcar exclusão</button>
          <button type="button" className={field} onClick={newClip}>Novo clipe</button>
        </div>
        {marking && <p className="text-xs" role="status">Arraste na folha para marcar {marking === "frame" ? "o quadro" : "a exclusão"}.</p>}
        <Exclusions annotations={annotations} setAnnotations={setAnnotations} />
      </div>
      <div className="grid min-w-0 content-start gap-2">
        <label className="grid gap-1">Clipe
          <select className={field} value={active ? clipIndex : ""} onChange={event => select(Number(event.target.value))} data-testid="sheet-clip">
            {!active && <option value="">Selecione ou crie um clipe</option>}
            {clips.map((clip, index) => <option key={index} value={index}>{clip.name} · {clip.frames.length}q{clip.selected ? "" : " · ignorado"}</option>)}
          </select>
        </label>
        {active && <>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-1">
            <label className="grid gap-1">Nome<input maxLength={64} className={field} value={active.name} onChange={event => updateClip({ name: event.target.value })} /></label>
            <label className="grid gap-1">FPS<input type="number" min={1} max={60} className={field} value={active.fps}
              onChange={event => updateClip({ fps: Math.max(1, Math.min(60, Math.round(Number(event.target.value)))) })} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p data-testid="sheet-clip-time" className="w-full">
              Prévia a {active.fps} FPS · {frameMs} ms na folha · {frameTicks} {frameTicks === 1 ? "tick" : "ticks"} por ocorrência no projeto de {projectFps} Hz ({Math.round(frameTicks * 1000 / projectFps)} ms)
            </p>
            <label className="inline-flex items-center gap-1"><input type="checkbox" checked={active.selected} onChange={event => updateClip({ selected: event.target.checked })} /> Importar</label>
            <label className="inline-flex items-center gap-1"><input type="checkbox" checked={active.loop} onChange={event => updateClip({ loop: event.target.checked })} /> Repetir</label>
            <label className="inline-flex items-center gap-1">Encaixe
              <select className={field} value={active.anchor} onChange={event => updateClip({ anchor: event.target.value as SheetClip["anchor"] })}>
                <option value="layout">Posição na folha</option><option value="base">Base</option><option value="center">Centro</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" className={field} disabled={frameIndex === 0} onClick={() => select(clipIndex, frameIndex - 1)} aria-label="Quadro anterior">◀</button>
            <button type="button" className={field} disabled={active.frames.length < 2} aria-pressed={playing} onClick={() => {
              if (!playing && frameIndex + 1 === active.frames.length) setFrameIndex(0);
              setPlaying(!playing);
            }}>{playing ? "Pausar" : "Reproduzir"}</button>
            <button type="button" className={field} disabled={frameIndex + 1 >= active.frames.length} onClick={() => select(clipIndex, frameIndex + 1)} aria-label="Próximo quadro">▶</button>
            <span className="text-xs">{frame ? frameIndex + 1 : 0}/{active.frames.length}</span>
          </div>
          <canvas ref={canvas} width={180} height={120} aria-label="Prévia do clipe na escala da folha"
            className="mx-auto max-w-full rounded border rds-border-subtle bg-slate-900 [image-rendering:pixelated]" />
          {frame && <>
            <div className="grid grid-cols-4 gap-1">
              {([["x", "X"], ["y", "Y"], ["width", "Larg."], ["height", "Alt."]] as const).map(([key, label]) => <label key={key} className="grid gap-1 text-xs">{label}
                <input type="number" className={`${field} min-w-0`} value={frame[key]} min={key.length === 1 ? 0 : 1} onChange={event => updateRect(key, event.target.valueAsNumber)} />
              </label>)}
            </div>
            <div className="flex flex-wrap gap-1 text-xs">
              <button type="button" className={field} disabled={!frameIndex} onClick={() => moveFrame(-1)}>Mover antes</button>
              <button type="button" className={field} disabled={frameIndex + 1 >= active.frames.length} onClick={() => moveFrame(1)}>Mover depois</button>
              <button type="button" className={field} onClick={() => {
                updateClip({ frames: active.frames.filter((_, i) => i !== frameIndex) });
                select(clipIndex, Math.max(0, frameIndex - 1));
              }}>Remover quadro</button>
            </div>
          </>}
          <div className="flex flex-wrap gap-1 text-xs">
            <button type="button" className={field} disabled={!frameIndex || !frame} onClick={splitClip}>Dividir neste quadro</button>
            <button type="button" className={field} disabled={!clips[clipIndex + 1]} onClick={joinClip}>Juntar ao próximo</button>
          </div>
          {sheet.empty.length > 0 && <label className="grid gap-1 text-xs">Inserir célula vazia como pausa
            <select value="" className={field} onChange={event => {
              const cell = sheet.empty[Number(event.target.value)];
              if (cell) addFrame(cell);
            }}>
              <option value="">Escolher célula vazia</option>
              {sheet.empty.map((cell, index) => <option key={index} value={index}>X {cell.x} · Y {cell.y}</option>)}
            </select>
          </label>}
        </>}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2">
      {clips.length > 1 && <button className={`${field} text-xs`} type="button" onClick={() => setClips(current => current.map((clip, i) => ({ ...clip, selected: i === clipIndex })))}>Selecionar só este clipe</button>}
      {count > 255 && <span className="text-xs" role="status">Selecione até 255 quadros por importação.</span>}
      <button type="button" className={`${field} font-semibold`} data-testid="sheet-convert" disabled={count === 0 || count > 255}
        onClick={() => onConvert({
          clips: clips.filter(clip => clip.selected && clip.frames.length).map(({ name, frames, fps, loop, anchor }) => ({ name, frames, fps, loop, anchor })),
          background,
          ignore: annotations.filter(item => item.ignore).map(item => item.rect),
        })}>Prévia convertida</button>
    </div>
  </fieldset>;
}

function Exclusions({ annotations, setAnnotations }: { annotations: SheetAnnotation[]; setAnnotations: (items: SheetAnnotation[]) => void }) {
  if (!annotations.length) return null;
  return <details className={field}>
    <summary>Regiões excluídas ({annotations.filter(item => item.ignore).length})</summary>
    <div className="mt-1 grid max-h-36 gap-1 overflow-auto text-xs">
      {annotations.map((item, index) => <label key={index} className="flex items-center gap-2">
        <input type="checkbox" checked={item.ignore} onChange={event => setAnnotations(annotations.map((note, i) => i === index ? { ...note, ignore: event.target.checked } : note))} />
        {item.text} · X {item.rect.x}, Y {item.rect.y}
      </label>)}
    </div>
  </details>;
}
