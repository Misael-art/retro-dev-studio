import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addRule, choices, editChain, inspectRule, isAction, type BlockKind } from "../../core/nodegraph/blockRules";
import { summarizeRules } from "../../core/nodegraph/ruleSummary";
import type { GraphNode, NodeGraph, NodeType } from "../../core/nodegraph/nodeTypes";

type Props = {
  graph: NodeGraph;
  entity: string;
  objects: { id: string; label: string }[];
  choose: (id: string) => void;
  fps: number;
  name: string;
  selected: string | null;
  lock: string | null;
  blocked: (kind: NodeType) => string | null;
  commit: (graph: NodeGraph, label: string) => boolean;
  select: (id: string) => void;
  reveal: (id: string) => void;
  fields: (node: GraphNode) => ReactNode;
  history: ReactNode;
  preview: ReactNode;
  /** Miniatura do ator no início da regra. */
  ruleThumb?: ReactNode;
  /** Miniatura da ação daquele passo. */
  stepThumb?: (node: GraphNode) => ReactNode;
  /** Cartão do nó correspondente. Presente só na divisão Blocos + Nós. */
  align?: (node: GraphNode) => ReactNode;
  split?: number;
  setSplit?: (value: number) => void;
};

const button = "rounded-md border border-[#45475a] bg-[#181825] px-2 py-1 hover:border-[#89b4fa] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#89b4fa]";

export default function BlockRules({graph, entity, objects, choose, fps, name, selected, lock, blocked, commit, select, reveal, fields, history, preview, ruleThumb, stepThumb, align, split = 46, setSplit}: Props) {
  const [query, search] = useState("");
  const [pending, pick] = useState<BlockKind | null>(null);
  const [narrow, setNarrow] = useState(false);
  const sectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const pane = sectionRef.current;
    if (!pane || typeof ResizeObserver !== "function") return undefined;
    const measure = () => setNarrow(pane.clientWidth > 0 && pane.clientWidth < 720);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  // Keep the native selector mounted through Home/Arrow key sequences.
  useEffect(() => {
    search("");
    pick(null);
  }, [entity]);
  const items = useMemo(() => summarizeRules(graph).map(rule => ({rule, ...inspectRule(graph,rule)})), [graph]);
  const current = items.find(item => item.rule.nodeIds.includes(selected ?? "")) ?? items[0];
  const steps = current?.steps ?? [];
  // Um passo sem emissor não tranca a regra: Nós também deixa editar e mostra o motivo.
  const reason = lock || current?.reason || null;
  const firstAction = steps.findIndex(n => isAction(n.type));
  const boundary = firstAction < 0 ? steps.length : firstAction;
  const insertLock = lock || blocked("event_update");
  const apply = (next:NodeGraph, id:string) => {
    if (next !== graph && commit(next,"Editar blocos")) {
      select(id);
      pick(null);
    }
  };
  function slot(at:number) {
    if (!pending || reason || blocked(pending) || (isAction(pending) ? at < boundary : at > boundary)) return null;
    const insert = () => {
      const next = editChain(graph,current.rule,{insert:pending,at,target:entity});
      apply(next,next.nodes[next.nodes.length-1].id);
    };
    return <button data-testid={`block-insert-${at}`} className="my-1 w-full rounded-md border border-dashed border-[#89b4fa] bg-[#89b4fa]/10 py-2 text-[#89b4fa] hover:bg-[#89b4fa]/20"
      onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-rds-block")) e.preventDefault();}}
      onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData("application/x-rds-block")===pending) insert();}} onClick={insert}>
      Inserir aqui · {choices[pending]}</button>;
  }
  function pair(id: string, block: ReactNode, node: GraphNode | null) {
    if (!align || !node) return block;
    const columns = narrow
      ? "minmax(0,1fr)"
      : `minmax(180px, ${split}%) 8px minmax(180px, ${100 - split}%)`;
    return <div data-logic-pair={id} data-logic-layout={narrow ? "stack" : "side"} className="grid items-center gap-y-1" style={{ gridTemplateColumns: columns }}>
      <div data-pair-side="block" className="min-w-0">{block}</div>
      {narrow ? null : <div data-pair-side="gutter" aria-hidden="true" />}
      <div data-pair-side="node" className="min-w-0">{align(node)}</div>
    </div>;
  }
  function step(node: GraphNode,index:number) {
    const action = isAction(node.type);
    const move = (at:number) => apply(editChain(graph,current.rule,{move:node.id,at}),node.id);
    return <div key={node.id}>
      {slot(index)}
      {pair(node.id, <div onFocus={()=>select(node.id)} className={`my-1 flex flex-wrap items-center gap-2 border px-3 py-2 ${action ? "rounded-lg border-[#94e2d5]/60 bg-[#94e2d5]/10" : "rounded-full border-[#cba6f7]/60 bg-[#cba6f7]/10"} ${selected===node.id?"ring-1 ring-[#89b4fa]":""}`}>
        {stepThumb?.(node)}
        <strong>{action ? "" : index===1 ? "Se " : "e "}{!node.type.startsWith("input_") && choices[node.type as BlockKind]}</strong>
        {blocked(node.type) && <span role="status" data-testid={`block-unsupported-${node.id}`}>{blocked(node.type)}</span>}
        {node.type.startsWith("input_") ? <>
          <select className={button} data-testid={`block-trigger-${node.id}`} aria-label="Disparo" value={node.type} onChange={e=>{
            const type = e.target.value === "input_held" ? "input_held" : "input_pressed";
            if (!blocked(type)) apply({...graph,nodes:graph.nodes.map(n=>n===node?{...n,type}:n)},node.id);
          }}>
            <option disabled={!!blocked("input_held")} value="input_held">Mantém</option>
            <option disabled={!!blocked("input_pressed")} value="input_pressed">Apertou agora</option>
          </select>
          <select className={button} aria-label="Controle" value={String(node.params.pad)} onChange={e=>{
            const pad=e.target.value;
            apply({...graph,nodes:graph.nodes.map(n=>n===node?{...n,params:{...n.params,pad}}:n)},node.id);
          }}>
            {node.params.pad!=="JOY_1" && node.params.pad!=="JOY_2" && <option>{node.params.pad}</option>}
            <option value="JOY_1">P1</option><option value="JOY_2">P2</option>
          </select>
        </> : <span>{node.params.target}</span>}
        {fields(node)}
        {action && <><span>px/quadro</span>
          <button className={button} disabled={index===boundary} aria-label="Mover antes" onClick={()=>move(index-1)}>↑</button>
          <button className={button} disabled={index===steps.length-1} aria-label="Mover depois" onClick={()=>move(index+1)}>↓</button></>}
        <button data-reveal-node={node.id} data-testid={`block-reveal-${node.id}`} className={button} onClick={()=>reveal(node.id)}>Ver em Nós</button>
        <button className={button} aria-label={`Remover ${node.label}`} onClick={()=>apply(editChain(graph,current.rule,{remove:node.id}),current.rule.id)}>×</button>
      </div>, node)}
    </div>;
  }
  return <section ref={sectionRef} aria-label="Blocos experimentais" data-logic-layout={align ? (narrow ? "stack" : "side") : undefined} className="h-full min-w-0 flex-1 overflow-auto bg-[#11111b] p-3 text-xs text-[#cdd6f4]"
    onKeyDownCapture={event => {
      if (event.key !== "Escape" || !pending) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.querySelector<HTMLButtonElement>(`[data-testid="block-pick-${pending}"]`)?.focus();
      pick(null);
    }}>
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex min-w-0 max-w-full items-center gap-2">
        Objeto
        <select data-testid="block-entity-switch" value={entity} className={button+" max-w-64 truncate font-semibold"}
          onChange={event => choose(event.target.value)}>
          {!entity && <option disabled value="">Escolha um objeto</option>}
          {objects.map(o=><option key={o.id} value={o.id}>{o.label} · {o.id}</option>)}
        </select>
      </label>
      <button data-testid="block-create" className={button} disabled={!!insertLock} title={insertLock ?? ""} onClick={()=>{
        const next=addRule(graph);
        search("");
        apply(next,next.nodes[next.nodes.length-1].id);
      }}>+ Nova regra</button>
      {history}
    </div>
    {insertLock && <p role="status">{insertLock} <button className={button} onClick={()=>reveal(current?.rule.id ?? "")}>Abrir Nós</button></p>}
    <div className="mt-3 flex flex-wrap items-start gap-4">
      <nav aria-label="Regras do objeto" className="grid min-w-0 flex-[1_1_145px] gap-1">
        <input type="search" className="min-w-0 rounded-md border border-[#45475a] bg-[#181825] p-2" placeholder="Buscar regra" aria-label="Buscar regra" value={query} onChange={e=>search(e.target.value)}/>
        {items.filter(i=>[name,i.title,...i.rule.conditions,...i.rule.actions].join(" ").toLowerCase().includes(query.toLowerCase())).map(item=>
          <button key={item.rule.id} data-rule-id={item.rule.id} className={button+" text-left aria-pressed:border-[#89b4fa] aria-pressed:bg-[#89b4fa]/15"} aria-pressed={item===current}
            onClick={()=>{pick(null);select(item.rule.id);}}>
            <strong>{item.title}</strong><br/>{item.steps[0].type==="event_update"?"A cada quadro":item.rule.when}
            {item.reason && " · Avançado"}
          </button>)}
      </nav>
      <div className="min-w-0 flex-[4_1_360px]">
        {align && setSplit && !narrow ? <div role="separator" aria-orientation="vertical" aria-label="Redimensionar Blocos e Nós" aria-valuemin={28} aria-valuemax={72} aria-valuenow={split} tabIndex={0} data-testid="logic-align-splitter" className="mb-2 h-2 cursor-col-resize rounded bg-[#313244] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#89b4fa]"
          onPointerDown={event => {
            const pane = sectionRef.current;
            if (!pane || !setSplit) return;
            const startX = event.clientX;
            const start = split;
            const width = pane.clientWidth || 1;
            const move = (ev: PointerEvent) => setSplit(Math.min(72, Math.max(28, Math.round(start + ((ev.clientX - startX) / width) * 100))));
            const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
          }}
          onKeyDown={event => {
            if (!setSplit) return;
            const delta = event.shiftKey ? 8 : 2;
            if (event.key === "ArrowLeft") setSplit(Math.max(28, split - delta));
            else if (event.key === "ArrowRight") setSplit(Math.min(72, split + delta));
            else if (event.key === "Home") setSplit(28);
            else if (event.key === "End") setSplit(72);
            else return;
            event.preventDefault();
          }} /> : null}
        {!current ? <div className="rounded-xl border border-dashed border-[#45475a] p-5">
          <h3 className="mb-2 text-base font-semibold">{name}</h3>
          {insertLock ? <p>Escolha um objeto editável para criar regras.</p> : <>
            <p>Crie uma regra para executar ações a cada quadro.</p>
            <p className="mt-2 text-[var(--rds-text-secondary)]">Para andar, escolha Mantém e depois Mover. Use Inserir aqui ou arraste cada bloco para o encaixe.</p>
          </>}
        </div> : reason ? <div data-logic-related="1">
          <p className="mb-2">{reason}</p>
          {steps.map(n=><div key={n.id} data-related-node={n.id} className="my-1 flex flex-wrap items-start gap-2">
            {stepThumb?.(n)}
            <button className={button} onClick={()=>reveal(n.id)}>{n.label} · Ver em Nós</button>
            {align?.(n)}
          </div>)}
          {current.rule.elseBranches.map(b=><p key={b.conditionNodeId}>Senão ({b.condition}) → {b.actions.map(a=>a.text).join(" → ")}</p>)}
        </div> : <>
          <div className="mb-3 flex flex-wrap gap-1">
            {(Object.keys(choices) as BlockKind[]).map(kind=>{
              const issue=blocked(kind);
              return <button key={kind} data-testid={`block-pick-${kind}`} className={button+" aria-pressed:border-[#89b4fa]"} disabled={!!issue} title={issue ?? "Arraste ou escolha o encaixe"}
                draggable={!issue} aria-pressed={pending===kind} onDragStart={e=>{e.dataTransfer.setData("application/x-rds-block",kind);pick(kind);}}
                onDragEnd={()=>pick(null)} onClick={()=>pick(pending===kind?null:kind)}>+ {choices[kind]}</button>;
            })}
            {pending && <button className={button} onClick={()=>pick(null)}>Cancelar · Esc</button>}
          </div>
          {steps[0] ? pair(steps[0].id, <div className="inline-flex items-center gap-3 rounded-t-xl border border-[#f9e2af]/60 bg-[#f9e2af]/10 px-3 py-2 font-semibold text-[#f9e2af]">
            {ruleThumb}
            <span>{steps[0].type === "event_update" ? `A cada quadro · ${fps} Hz` : steps[0].type === "event_vblank" ? `No VBlank · ${fps} Hz` : current.rule.when}</span>
            {blocked(steps[0].type) && <span role="status" data-testid={`block-unsupported-${steps[0].id}`}>{blocked(steps[0].type)}</span>}
            <button className={button} onClick={()=>steps[0] && reveal(steps[0].id)}>Ver em Nós</button>
          </div>, steps[0]) : null}
          {steps.slice(1,boundary).map((n,i)=>step(n,i+1))}
          <div className={boundary>1?"rounded-bl-xl border-b-4 border-l-4 border-[#cba6f7] pb-2 pl-4":""}>
            {boundary>1 && <p>Então</p>}
            {steps.slice(boundary).map((n,i)=>step(n,boundary+i))}
            {slot(steps.length)}
            {firstAction<0 && <p role="status" className="p-2 text-[#f9e2af]">Regra incompleta. Insira uma ação antes de testar.</p>}
          </div>
        </>}
        <details className="mt-4 border-t border-[#45475a] py-2"><summary>Prévia local · fluxo simulado</summary>{preview}</details>
      </div>
    </div>
  </section>;
}
