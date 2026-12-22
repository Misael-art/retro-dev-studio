import { expect, it } from "vitest";
import { addRule, editChain, inspectRule, type BlockKind } from "./blockRules";
import { buildDirectionalMovement, deserializeNodeGraph, makeGraphEdge, makeGraphNode } from "./nodeDefinitions";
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

function saciGraph(): NodeGraph {
  const node = (type: Parameters<typeof makeGraphNode>[0], id: string, x: number, y: number, params: Record<string, string | number>) => {
    const made = makeGraphNode(type, x, y, id);
    made.params = { ...made.params, ...params };
    return made;
  };
  const runR = node("event_update", "run_r", 0, 0, {});
  const holdR = node("input_held", "hold_r", 160, 0, { pad: "JOY_1", button: "BUTTON_RIGHT" });
  const moveR = node("sprite_move", "move_r", 320, 0, { target: "saci", dx: 2, dy: 0 });
  const runL = node("event_update", "run_l", 0, 120, {});
  const holdL = node("input_held", "hold_l", 160, 120, { pad: "JOY_1", button: "BUTTON_LEFT" });
  const moveL = node("sprite_move", "move_l", 320, 120, { target: "saci", dx: -2, dy: 0 });
  const hop = node("event_update", "hop", 0, 240, {});
  const press = node("input_pressed", "press", 160, 240, { pad: "JOY_1", button: "BUTTON_B" });
  const ground = node("condition_on_ground", "ground", 320, 240, { target: "saci" });
  const jump = node("set_velocity", "jump", 480, 240, { target: "saci", vx: 0, vy: -96 });
  const link = (from: ReturnType<typeof makeGraphNode>, port: string, to: ReturnType<typeof makeGraphNode>, id: string) =>
    makeGraphEdge(from, port, to, "exec", id);
  return {
    nodes: [runR, holdR, moveR, runL, holdL, moveL, hop, press, ground, jump],
    edges: [
      link(runR, "exec", holdR, "e1"), link(holdR, "exec", moveR, "e2"),
      link(runL, "exec", holdL, "e3"), link(holdL, "exec", moveL, "e4"),
      link(hop, "exec", press, "e5"), link(press, "exec", ground, "e6"), link(ground, "true", jump, "e7"),
    ],
  };
}

it("keeps Saci chains and a new project's start chain editable in blocks", () => {
  const saci = saciGraph();
  const rules = summarizeRules(saci);
  expect(rules.map((rule) => [rule.id, inspectRule(saci, rule).reason])).toEqual([
    ["run_r", null], ["run_l", null], ["hop", null],
  ]);
  const hop = rules[2];
  const edited = editChain(saci, hop, { insert: "sprite_move", at: hop.nodeIds.length, target: "saci" });
  expect(edited).not.toBe(saci);
  expect(inspectRule(edited, summarizeRules(edited).find((rule) => rule.id === "hop")!).reason).toBeNull();
  expect(edited.nodes.find((node) => node.id === "move_r")?.params.dx).toBe(2);
  expect(edited.nodes.find((node) => node.id === "jump")?.params.vy).toBe(-96);

  const start = makeGraphNode("event_start", 40, 80, "start");
  const move = makeGraphNode("sprite_move", 240, 80, "move");
  move.params = { ...move.params, target: "player", dx: 1, dy: 0 };
  const starter = { nodes: [start, move], edges: [makeGraphEdge(start, "exec", move, "exec", "edge_start_move")] };
  const starterRule = summarizeRules(starter)[0];
  expect(inspectRule(starter, starterRule).reason).toBeNull();
  const held = editChain(starter, starterRule, { insert: "input_held", at: 1, target: "player" });
  expect(inspectRule(held, summarizeRules(held)[0]).steps.map((step) => step.type)).toEqual([
    "event_start", "input_held", "sprite_move",
  ]);
  const blank = addRule({ nodes: [], edges: [] });
  expect(inspectRule(blank, summarizeRules(blank)[0]).reason).toBeNull();
});
