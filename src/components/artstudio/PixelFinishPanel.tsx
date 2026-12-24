import { useState, type FormEvent } from "react";
import { pixelIndex, type PixelDoc, type PixelEditScope } from "../../core/pixelEditor";
import { applyPixelFinish, parseFinishIndices, parseFinishMap, type EdgePolicy, type PixelFinish } from "../../core/pixelFinishes";

const names = {
  stroke: "Contorno", bevel: "Bisel e relevo", "inner-shadow": "Sombra interna", glow: "Aura indexada",
  shadow: "Sombra projetada ou de chão", pattern: "Sobreposição de padrão", morphology: "Dilatação e erosão", despeckle: "Limpeza de pixels e furos",
} satisfies Record<PixelFinish["kind"], string>;
const dirs = { "0,-1": "Topo", "-1,-1": "Topo esquerdo", "1,-1": "Topo direito", "-1,0": "Esquerda", "1,0": "Direita",
  "-1,1": "Base esquerda", "0,1": "Base", "1,1": "Base direita" };
const field = "rds-authoring-input min-w-0 w-full";
const checker = (size: number) => Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => (x + y) % 2).join("")).join("\n");

interface Props {
  doc: PixelDoc;
  scope: PixelEditScope;
  primary: number;
  bank: number;
  cleanup?: boolean;
  locked: boolean;
  onPreview: (next: PixelDoc, label: string, expanded: boolean, note: string) => void;
}

export default function PixelFinishPanel(p: Props) {
  const [kind, setKind] = useState<PixelFinish["kind"]>(p.cleanup ? "despeckle" : "stroke");
  const [size, setSize] = useState<4 | 8>(4);
  const [message, setMessage] = useState("");
  const [policy, setPolicy] = useState<EdgePolicy>("clip");
  const blocked = p.locked || Boolean(p.doc.spriteFields);
  const hasScope = Boolean(p.scope.rect || p.scope.mask || p.scope.color != null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const v = (key: string) => String(data.get(key) ?? "");
    const n = (key: string) => Number(v(key));
    const flag = (key: string) => data.has(key);
    const offset: [number, number] = [n("offsetX"), n("offsetY")];
    const connectivity: 4 | 8 = n("connectivity") === 8 ? 8 : 4;
    const map = (key: string) => parseFinishMap(v(key));
    try {
      let effect: PixelFinish;
      switch (kind) {
        case "stroke": effect = { kind, placement: v("placement") as "outer" | "inner" | "selective", connectivity,
          thickness: n("thickness"), slot: n("slot"), map: map("dark") }; break;
        case "bevel": {
          const [x, y] = v("light").split(",").map(Number);
          effect = { kind, light: [x, y], thickness: n("thickness"), highlight: map("lightMap"), shadow: map("dark") };
          break;
        }
        case "inner-shadow": effect = { kind, offset, map: map("dark"), dither: flag("checker") }; break;
        case "glow": effect = { kind, ramp: parseFinishIndices(v("ramp")), mask: v("mask") as "none" | "checker" | "bayer" }; break;
        case "shadow": effect = { kind, mode: v("mode") === "skew" ? "skew" : "drop", offset, slot: n("slot"), checker: flag("checker") }; break;
        case "pattern": effect = { kind, size, pattern: v("pattern").replace(/\s/g, "").split("").map(Number), targets: parseFinishIndices(v("targets")), map: map("lightMap") }; break;
        case "morphology": effect = { kind, op: v("op") === "erode" ? "erode" : "dilate", connectivity, preserveThin: flag("thin") }; break;
        case "despeckle": effect = { kind, removeOrphans: flag("orphans"), fillSingleHoles: flag("holes"), minCluster: n("cluster"), byColor: flag("sameColor") }; break;
      }
      const result = applyPixelFinish(p.doc, p.scope, p.bank, effect, policy);
      const note = result.clipped ? result.clipped + " pixels ficaram fora do quadro. Use Recuar ou Ampliar para preservar o acabamento."
        : result.expanded ? "Canvas ampliado em múltiplos de tile. Em um sprite vinculado, salve a variante do atlas."
          : result.shifted ? "A camada foi recuada para caber no quadro." : "";
      p.onPreview(result.doc, names[kind], result.expanded, note);
      setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };

  const number = (label: string, name: string, min: number, max: number, value: number) =>
    <label>{label}<input className={field} name={name} type="number" min={min} max={max} defaultValue={value} required /></label>;
  const choice = (label: string, name: string, values: Record<string, string>, defaultValue?: string) =>
    <label>{label}<select className={field} name={name} defaultValue={defaultValue}>{Object.entries(values).map(([id, label]) =>
      <option value={id} key={id}>{label}</option>)}</select></label>;
  const mapping = (label: string, name: string) =>
    <label className="col-span-2">{label}<input className={field} name={name} placeholder="3→7, 4→8 · vazio usa a rampa" /></label>;
  const checkbox = (label: string, name: string, checked = false) => <label><input type="checkbox" name={name} defaultChecked={checked} /> {label}</label>;
  const slot = () => number("Índice da cor", "slot", 1, 15, pixelIndex(p.primary) || 1);
  const offset = () => <>{number("Deslocamento X", "offsetX", -16, 16, 2)}{number("Deslocamento Y", "offsetY", -16, 16, 2)}</>;
  const connectivity = () => choice("Vizinhos", "connectivity", { "4": "4 ortogonais", "8": "8 com diagonais" });
  return <details className="rounded border border-[var(--rds-border-subtle)] p-2" data-testid={p.cleanup ? "pixel-cleanup" : "pixel-finishes"}>
    <summary className="cursor-pointer font-semibold">{p.cleanup ? "Limpeza de pixels e furos" : "Acabamentos de borda e superfície"}</summary>
    <div className="mt-2 grid gap-2">
      {!p.cleanup && <label>Acabamento<select className={field} value={kind} onChange={event => { setKind(event.target.value as typeof kind); setMessage(""); }}>
        {Object.entries(names).filter(([id]) => id !== "despeckle").map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>}
      <p>PAL{p.bank} · índices opacos 1–15. O índice 0 é transparente.</p>
      {p.doc.spriteFields && <p>Use o fluxo de campos do modo 2. Estes tratamentos usam a grade 8×8.</p>}
      <form key={kind} onSubmit={submit}>
        <fieldset disabled={blocked} className="grid min-w-0 grid-cols-2 gap-2">
          {kind === "stroke" && <>
            {choice("Posição", "placement", { outer: "Externo", inner: "Interno", selective: "Externo seletivo" })}
            {connectivity()}{number("Espessura (px)", "thickness", 1, 8, 1)}{slot()}{mapping("Trocas para o contorno seletivo", "dark")}
          </>}
          {kind === "bevel" && <>{choice("Luz", "light", dirs, "-1,-1")}{number("Espessura (px)", "thickness", 1, 4, 1)}
            {mapping("Trocas de luz", "lightMap")}{mapping("Trocas de sombra", "dark")}</>}
          {kind === "inner-shadow" && <>{offset()}{mapping("Trocas de sombra", "dark")}{checkbox("Xadrez de 50%", "checker")}</>}
          {kind === "glow" && <>
            <label className="col-span-2">Índices dos anéis, do próximo ao distante<input className={field} name="ramp" defaultValue="13, 11, 9" required /></label>
            {choice("Último anel", "mask", { none: "Sólido", checker: "Xadrez 50%", bayer: "Bayer 4×4" }, "bayer")}
          </>}
          {kind === "shadow" && <>
            {choice("Projeção", "mode", { drop: "Sombra deslocada", skew: "Sombra de chão achatada" })}{slot()}{offset()}{checkbox("Xadrez de 50%", "checker")}
          </>}
          {kind === "pattern" && <>
            <label>Tamanho<select className={field} value={size} onChange={e => setSize(e.target.value === "8" ? 8 : 4)}>
              <option value={4}>4×4</option><option value={8}>8×8</option>
            </select></label>
            <label>Índices-alvo<input className={field} name="targets" placeholder="3, 6, 7 · vazio usa todos" /></label>
            <label className="col-span-2">Máscara (0 preserva, 1 aplica)
              <textarea className={field + " font-mono"} rows={size} cols={size} name="pattern" key={size} defaultValue={checker(size)} required />
            </label>{mapping("Trocas na máscara", "lightMap")}
          </>}
          {kind === "morphology" && <>{choice("Operação", "op", { dilate: "Dilatar", erode: "Erodir" })}{connectivity()}{checkbox("Preservar traços finos na erosão", "thin", true)}</>}
          {kind === "despeckle" && <>
            {checkbox("Remover grupos pequenos", "orphans", true)}{number("Tamanho mínimo do grupo", "cluster", 2, 32, 2)}
            {checkbox("Contar grupos por índice", "sameColor")}{checkbox("Preencher furos de 1 px", "holes", true)}
          </>}
          {["stroke", "shadow", "glow", "morphology"].includes(kind) && <label className="col-span-2">Se o efeito passar da borda
            <select className={field} value={policy} onChange={e => setPolicy(e.target.value as EdgePolicy)}>
              <option value="clip">Avisar e recortar</option><option value="inset" disabled={hasScope}>Recuar a camada inteira</option><option value="expand">Ampliar o canvas por tiles</option>
            </select>
          </label>}
          <button type="submit" className="rds-authoring-button col-span-2" data-testid={p.cleanup ? "pixel-preview-cleanup" : "pixel-add-outline"}>Visualizar {p.cleanup ? "limpeza" : "acabamento"}</button>
        </fieldset>
      </form>
      {message && <p role="alert">{message}</p>}
    </div>
  </details>;
}
