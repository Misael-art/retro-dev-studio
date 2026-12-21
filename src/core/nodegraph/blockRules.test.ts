import { expect, it } from "vitest";
import { addRule, editChain, inspectRule, type BlockKind } from "./blockRules";
import { buildDirectionalMovement, deserializeNodeGraph } from "./nodeDefinitions";
import { serializeNodeGraph, type NodeGraph } from "./nodeTypes";
import { summarizeRules } from "./ruleSummary";
import { emptyGraphHistory, recordGraphHistory, undoGraphHistory, redoGraphHistory } from "./graphHistory";
import { nodeTranslationReason } from "./nodeEngine";

function append(graph: NodeGraph, insert: BlockKind) {
  const rule = summarizeRules(graph).slice(-1)[0];
  return editChain(graph, rule, { insert, at: rule.nodeIds.length, target: "hero" });
}

it("round-trips three independent frame rules and preserves history", () => {
  const graph = append(append(append(addRule(buildDirectionalMovement("hero")), "input_pressed"), "condition_on_ground"), "set_velocity");
  const before = serializeNodeGraph(graph);
  const rules = summarizeRules(graph);
  expect([graph.nodes.length, graph.edges.length]).toEqual([10,7]);
  expect(rules.map(r => inspectRule(graph,r).title)).toEqual(["Andar à esquerda","Andar à direita","Pular"]);
  expect(serializeNodeGraph(graph)).toBe(before);
  const changed = structuredClone(graph);
  changed.nodes[5].params.dx = 3;
  const reopened = deserializeNodeGraph(serializeNodeGraph(changed));
  expect(reopened.nodes[2].params.dx).toBe(-2);
  expect(reopened.nodes[5].params.dx).toBe(3);
  expect(reopened.edges).toEqual(graph.edges);
  expect(reopened.edges[6].fromPort).toBe("true");
  const undo = undoGraphHistory(recordGraphHistory(emptyGraphHistory(),graph,"editar"),reopened)!;
  expect(undo.graph).toEqual(graph);
  expect(redoGraphHistory(undo.history,undo.graph)?.graph).toEqual(reopened);
});

it("keeps an advanced chain intact and still edits the linear sibling", () => {
  const graph = buildDirectionalMovement("hero");
  const branched = { ...graph, edges: [...graph.edges, { ...graph.edges[0], id: "extra-edge" }] };
  const rules = summarizeRules(branched);
  const broken = rules.find((rule) => inspectRule(branched, rule).reason);
  const intact = rules.find((rule) => !inspectRule(branched, rule).reason);
  expect(broken && intact).toBeTruthy();
  expect(inspectRule(branched, broken!).reason).toBe("vários caminhos a partir do mesmo ponto");
  expect(editChain(branched, broken!, { remove: broken!.nodeIds[2] })).toBe(branched);
  const edited = editChain(branched, intact!, { insert: "condition_on_ground", at: 2, target: "hero" });
  expect(edited).not.toBe(branched);
  expect(edited.edges.some((edge) => edge.id === "extra-edge")).toBe(true);
  expect(inspectRule(edited, summarizeRules(edited).find((rule) => rule.nodeIds.includes(intact!.nodeIds[0]))!).steps.map((step) => step.type)).toEqual([
    "event_update", "input_held", "condition_on_ground", "sprite_move",
  ]);
});

it("rejects an invalid drop, moves actions and preserves unrelated data", () => {
  const graph = append(append(append(addRule({nodes:[],edges:[]}),"input_held"),"sprite_move"),"set_velocity");
  const rule = summarizeRules(graph)[0];
  const last = graph.nodes[3].id;
  expect(editChain(graph,rule,{move:last,at:1})).toBe(graph);
  expect(editChain(graph,rule,{insert:"input_pressed",at:4,target:"hero"})).toBe(graph);
  const moved = editChain(graph,rule,{move:last,at:2});
  expect(summarizeRules(moved)[0].nodeIds[2]).toBe(last);
  const removed = editChain(moved,summarizeRules(moved)[0],{remove:last});
  expect(removed.nodes).toHaveLength(3);
  expect(removed.edges).toHaveLength(2);
  const draft = {...graph,codeDrafts:[{nodeId:last,text:"draft"}]};
  expect(editChain(draft,rule,{remove:last})).toBe(draft);
  for (const target of ["megadrive","snes","sms"]) {
    expect(nodeTranslationReason(target,"load_scene")).toBeTruthy();
    expect(nodeTranslationReason(target,"sprite_move")).toBeNull();
  }
  expect(nodeTranslationReason("sms","event_start")).toBeTruthy();
  expect(nodeTranslationReason("sms","action_sound")).toBeTruthy();
});
