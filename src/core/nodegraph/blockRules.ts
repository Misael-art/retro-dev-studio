import { makeGraphEdge, makeGraphNode } from "./nodeDefinitions";
import type { GraphNode, NodeGraph } from "./nodeTypes";
import type { RuleSummary } from "./ruleSummary";

export const choices = {
  input_held: "Mantém",
  input_pressed: "Apertou agora",
  condition_on_ground: "Está no chão",
  sprite_move: "Mover",
  set_velocity: "Definir impulso",
};
export type BlockKind = keyof typeof choices;
export const isAction = (type: string) => type === "sprite_move" || type === "set_velocity";
const output = (node: GraphNode) => node.type === "condition_on_ground" ? "true" : "exec";
const simpleEvent = (type: string | undefined) => type === "event_update" || type === "event_start" || type === "event_vblank";

export function inspectRule(graph: NodeGraph, rule: RuleSummary) {
  const ids = new Set(rule.nodeIds);
  const nodes = graph.nodes.filter(n => ids.has(n.id));
  const byId = new Map(nodes.map(n => [n.id,n]));
  const steps = rule.nodeIds.map(id => byId.get(id)).filter((n): n is GraphNode => !!n);
  const links = graph.edges.filter(e => ids.has(e.fromNode) || ids.has(e.toNode));
  const linear = simpleEvent(steps[0]?.type) && !rule.advanced && !rule.elseBranches.length
    && steps.length === ids.size && steps.length === nodes.length && links.length === steps.length - 1
    && steps.slice(1).every((n, i) => Object.prototype.hasOwnProperty.call(choices, n.type) &&
      links.some(e => e.fromNode === steps[i].id && e.fromPort === output(steps[i])
        && e.toNode === n.id && e.toPort === "exec"));
  const controlled = graph.behaviors?.some(b => b.nodeIds.some(id => ids.has(id))
    || b.replacedEdges?.some(e => ids.has(e.fromNode) || ids.has(e.toNode)))
    || graph.codeDrafts?.some(d => ids.has(d.nodeId))
    || graph.groups?.some(group => group.nodeIds.some(id => ids.has(id)));
  const reason = rule.advanced ?? (!linear ? "Portas ou ramos avançados" :
    controlled ? "Grupo, comportamento ou rascunho vinculado" : null);
  const action = steps.find(n => isAction(n.type));
  const title = action?.type === "sprite_move" && action.params.dy === 0 && Number(action.params.dx)
    ? Number(action.params.dx) > 0 ? "Andar à direita" : "Andar à esquerda"
    : action?.type === "set_velocity" && Number(action.params.vy) < 0 ? "Pular"
    : rule.actions[0] ?? (linear ? "Nova regra" : rule.when);
  return { steps, reason, title, links };
}

export function addRule(graph: NodeGraph) {
  const y = graph.nodes.reduce((max,n) => Math.max(max,n.y + 200), 40);
  const root = makeGraphNode("event_update", 40, y, crypto.randomUUID());
  return { ...graph, nodes: [...graph.nodes, root] };
}

export type BlockEdit = { insert: BlockKind; at: number; target: string }
  | { remove: string } | { move: string; at: number };

export function editChain(graph: NodeGraph, rule: RuleSummary, edit: BlockEdit): NodeGraph {
  const {steps, reason, links} = inspectRule(graph, rule);
  if (reason) return graph;
  const next = steps.slice();
  if ("at" in edit && (!Number.isInteger(edit.at) || edit.at < 1 || edit.at > steps.length)) return graph;
  if ("insert" in edit) {
    const x = steps[0].x + edit.at * 240;
    let y = steps[0].y;
    while (graph.nodes.some(n => Math.abs(n.x - x) < 220 && Math.abs(n.y - y) < 150)) y += 180;
    const node = makeGraphNode(edit.insert, x, y, crypto.randomUUID());
    node.params = edit.insert.startsWith("input_") ? { pad:"JOY_1", button:"BUTTON_RIGHT" }
      : edit.insert === "sprite_move" ? {target: edit.target, dx:2, dy:0}
      : edit.insert === "set_velocity" ? {target: edit.target, vx:0, vy:-6}
      : {target: edit.target};
    next.splice(edit.at, 0, node);
  } else {
    const index = steps.findIndex(n => n.id === ("move" in edit ? edit.move : edit.remove));
    if (index < 1) return graph;
    const [node] = next.splice(index, 1);
    if ("move" in edit) {
      if (!isAction(node.type) || edit.at === index || edit.at >= steps.length) return graph;
      next.splice(edit.at, 0, node);
    }
  }
  if (next.some((n,i) => i && !isAction(n.type) && isAction(next[i-1].type))) return graph;
  const edges = next.slice(1).map((n,i) => links.find(e => e.fromNode === next[i].id && e.toNode === n.id)
    ?? makeGraphEdge(next[i], output(next[i]), n, "exec", crypto.randomUUID()));
  const nodes = graph.nodes.filter(n => next.includes(n) || !steps.includes(n));
  for (const n of next) if (!steps.includes(n)) nodes.push(n);
  return { ...graph, nodes, edges: [...graph.edges.filter(e => !links.includes(e)), ...edges] };
}
