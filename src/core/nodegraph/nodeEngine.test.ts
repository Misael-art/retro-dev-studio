import { describe, expect, it } from "vitest";
import { conditional, nodes as refused, ports } from "../../../data/nodegraph_authoring/platform_support.json";

import { includesPort, serializeNodeGraph, type GraphNode, type NodeGraph, type NodeType } from "./nodeTypes";
import { NODE_DEFS, clonePorts, deserializeNodeGraph } from "./nodeDefinitions";
import {
  LOCAL_TRACE_EVIDENCE_LABEL,
  nodeTranslationReason,
  isRuntimeEvidence,
  resolveRuntimeEvidenceForGraph,
  runNodeGraphLocally,
  validateNodeGraph,
  validateNodeGraphForExecution,
  type NodeExecutionEvidence,
} from "./nodeEngine";

function eventStartNode(id: string): GraphNode {
  return {
    id,
    type: "event_start",
    label: "On Start",
    x: 40,
    y: 40,
    inputs: [],
    outputs: [{ id: "exec", label: "▶", kind: "exec" }],
    params: {},
  };
}

function varSetNode(id: string, varName: string, value: number): GraphNode {
  return {
    id,
    type: "var_set",
    label: `Set ${varName}`,
    x: 240,
    y: 40,
    inputs: [
      { id: "exec", label: "▶", kind: "exec" },
      { id: "value", label: "Value", kind: "data", dataType: "int" },
    ],
    outputs: [{ id: "exec", label: "▶", kind: "exec" }],
    params: { var_name: varName, value },
  };
}

function varGetNode(id: string, varName: string): GraphNode {
  return {
    id,
    type: "var_get",
    label: `Get ${varName}`,
    x: 40,
    y: 160,
    inputs: [],
    outputs: [{ id: "value", label: "Value", kind: "data", dataType: "int" }],
    params: { var_name: varName },
  };
}

function actionSoundNode(id: string): GraphNode {
  return {
    id,
    type: "action_sound",
    label: "Play SFX",
    x: 440,
    y: 40,
    inputs: [{ id: "exec", label: "▶", kind: "exec" }],
    outputs: [{ id: "exec", label: "▶", kind: "exec" }],
    params: { sfx: "jump" },
  };
}

function minimalValidGraph(): NodeGraph {
  return {
    nodes: [eventStartNode("entry"), varSetNode("set_score", "score", 42)],
    edges: [
      {
        id: "e1",
        fromNode: "entry",
        fromPort: "exec",
        toNode: "set_score",
        toPort: "exec",
      },
    ],
  };
}

describe("nodeEngine: contrato de validacao para execucao", () => {
  it("aceita grafo valido minimo e produz trace local deterministico", () => {
    const run = runNodeGraphLocally(minimalValidGraph());
    expect(run.status).toBe("success");
    if (run.status !== "success") {
      return;
    }
    expect(run.trace.kind).toBe("local_node_trace");
    expect(run.trace.evidence).toBe("simulated");
    expect(run.trace.evidenceLabel).toBe(LOCAL_TRACE_EVIDENCE_LABEL);
    expect(run.trace.reachableNodeIds).toEqual(["entry", "set_score"]);
    expect(run.trace.steps.map((step) => step.kind)).toEqual([
      "input event",
      "action",
      "output",
    ]);
    expect(run.trace.variables).toEqual({ score: 42 });
  });

  it("rejeita grafo vazio com erro estruturado graph_empty", () => {
    const run = runNodeGraphLocally({ nodes: [], edges: [] });
    expect(run.status).toBe("error");
    if (run.status !== "error") {
      return;
    }
    expect(run.errors).toEqual([
      expect.objectContaining({ code: "graph_empty" }),
    ]);
  });

  it("rejeita aresta apontando para node inexistente", () => {
    const graph = minimalValidGraph();
    graph.edges.push({
      id: "e_ghost",
      fromNode: "entry",
      fromPort: "exec",
      toNode: "nao_existe",
      toPort: "exec",
    });
    const run = runNodeGraphLocally(graph);
    expect(run.status).toBe("error");
    if (run.status !== "error") {
      return;
    }
    expect(run.errors).toContainEqual(
      expect.objectContaining({ code: "broken_node_ref", edgeId: "e_ghost" }),
    );
  });

  it("rejeita aresta apontando para porta inexistente", () => {
    const graph = minimalValidGraph();
    graph.edges[0] = { ...graph.edges[0], toPort: "porta_fantasma" };
    const run = runNodeGraphLocally(graph);
    expect(run.status).toBe("error");
    if (run.status !== "error") {
      return;
    }
    expect(run.errors).toContainEqual(
      expect.objectContaining({ code: "broken_port_ref", edgeId: "e1" }),
    );
  });

  it("rejeita tipo de dado incompativel entre portas", () => {
    const boolTarget: GraphNode = {
      id: "logic",
      type: "logic_and",
      label: "AND",
      x: 240,
      y: 160,
      inputs: [{ id: "cond", label: "Cond", kind: "data", dataType: "bool" }],
      outputs: [],
      params: {},
    };
    const graph: NodeGraph = {
      nodes: [eventStartNode("entry"), varGetNode("get_score", "score"), boolTarget],
      edges: [
        {
          id: "e_type",
          fromNode: "get_score",
          fromPort: "value",
          toNode: "logic",
          toPort: "cond",
        },
      ],
    };
    const { errors } = validateNodeGraphForExecution(graph);
    expect(errors).toContainEqual(
      expect.objectContaining({ code: "data_type_mismatch", edgeId: "e_type" }),
    );
  });

  it("rejeita ciclo exec como erro estruturado", () => {
    const a = actionSoundNode("a");
    const b = actionSoundNode("b");
    const graph: NodeGraph = {
      nodes: [eventStartNode("entry"), a, b],
      edges: [
        { id: "e1", fromNode: "entry", fromPort: "exec", toNode: "a", toPort: "exec" },
        { id: "e2", fromNode: "a", fromPort: "exec", toNode: "b", toPort: "exec" },
        { id: "e3", fromNode: "b", fromPort: "exec", toNode: "a", toPort: "exec" },
      ],
    };
    const run = runNodeGraphLocally(graph);
    expect(run.status).toBe("error");
    if (run.status !== "error") {
      return;
    }
    expect(run.errors).toContainEqual(
      expect.objectContaining({ code: "exec_cycle" }),
    );
  });

  it("entrada ausente e warning: nao bloqueia, mas resulta em trace vazio", () => {
    const graph: NodeGraph = {
      nodes: [varSetNode("set_solto", "score", 1)],
      edges: [],
    };
    const run = runNodeGraphLocally(graph);
    expect(run.status).toBe("success");
    if (run.status !== "success") {
      return;
    }
    expect(run.validation.warnings).toContainEqual(
      expect.objectContaining({ code: "missing_entry" }),
    );
    expect(run.trace.reachableNodeIds).toEqual([]);
    expect(run.trace.steps).toEqual([]);
    expect(run.trace.variables).toEqual({});
  });
});

describe("nodeEngine: executor local puro", () => {
  it("avalia subset de dados var_get/logic_math de forma deterministica", () => {
    const math: GraphNode = {
      id: "math",
      type: "logic_math",
      label: "Math",
      x: 240,
      y: 160,
      inputs: [
        { id: "a", label: "A", kind: "data", dataType: "int" },
        { id: "b", label: "B", kind: "data", dataType: "int" },
      ],
      outputs: [{ id: "value", label: "Value", kind: "data", dataType: "int" }],
      params: { operator: "+", b: 7 },
    };
    const setB = varSetNode("set_b", "b", 0);
    const graph: NodeGraph = {
      nodes: [
        eventStartNode("entry"),
        varSetNode("set_a", "a", 5),
        setB,
        varGetNode("get_a", "a"),
        math,
      ],
      edges: [
        { id: "e1", fromNode: "entry", fromPort: "exec", toNode: "set_a", toPort: "exec" },
        { id: "e2", fromNode: "set_a", fromPort: "exec", toNode: "set_b", toPort: "exec" },
        { id: "e3", fromNode: "get_a", fromPort: "value", toNode: "math", toPort: "a" },
        { id: "e4", fromNode: "math", fromPort: "value", toNode: "set_b", toPort: "value" },
      ],
    };
    const run = runNodeGraphLocally(graph);
    expect(run.status).toBe("success");
    if (run.status !== "success") {
      return;
    }
    expect(run.trace.variables).toEqual({ a: 5, b: 12 });
    graph.edges.push({ id: "e5", fromNode: "get_a", fromPort: "value", toNode: "math", toPort: "b" });
    expect(runNodeGraphLocally(graph)).toMatchObject({ status: "success", trace: { variables: { a: 5, b: 10 } } });
    math.params.operator = "/";
    graph.nodes[1].params.value = 0;
    expect(runNodeGraphLocally(graph)).toMatchObject({ status: "error", errors: [
      expect.objectContaining({ nodeId: "math", message: expect.stringContaining("Divisão por zero") }),
    ] });
    graph.edges.pop();
    math.params.b = 0;
    expect(validateNodeGraph(graph, { target: "megadrive" }).errors).toContainEqual(
      expect.objectContaining({ nodeId: "math", code: "invalid_param" }));
    math.params.b = 3;
    graph.nodes[1].params.value = -7;
    expect(runNodeGraphLocally(graph)).toMatchObject({ status: "success", trace: { variables: { b: -2 } } });
  });

  it("produz trace identico em execucoes repetidas (determinismo)", () => {
    const first = runNodeGraphLocally(minimalValidGraph());
    const second = runNodeGraphLocally(minimalValidGraph());
    const third = runNodeGraphLocally(structuredClone(minimalValidGraph()));
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe("nodeEngine: separacao de evidencia", () => {
  it("trace local nunca e evidencia de runtime", () => {
    const run = runNodeGraphLocally(minimalValidGraph());
    expect(run.status).toBe("success");
    if (run.status !== "success") {
      return;
    }
    const evidence: NodeExecutionEvidence = run.trace;
    expect(evidence.kind).toBe("local_node_trace");
    expect(isRuntimeEvidence(evidence)).toBe(false);
    expect(run.trace.evidenceLabel).toContain("simulado");
    expect(run.trace.evidenceLabel).toContain("Experimental");
  });

  it("pedido de evidencia de runtime retorna unsupported_runtime_mapping", () => {
    const mapping = resolveRuntimeEvidenceForGraph();
    expect(mapping.kind).toBe("unsupported_runtime_mapping");
    expect(mapping.reason).toContain("source mapping");
    expect(isRuntimeEvidence(mapping)).toBe(false);
  });
});

describe("nodeEngine: serializacao estavel", () => {
  it("round-trip serialize/deserialize e estavel apos normalizacao", () => {
    const original = serializeNodeGraph(minimalValidGraph());
    const normalizedOnce = serializeNodeGraph(deserializeNodeGraph(original));
    const normalizedTwice = serializeNodeGraph(
      deserializeNodeGraph(normalizedOnce),
    );
    expect(normalizedTwice).toBe(normalizedOnce);

    const roundTripped = deserializeNodeGraph(normalizedOnce);
    expect(roundTripped.nodes.map((node) => node.id)).toEqual([
      "entry",
      "set_score",
    ]);
    expect(roundTripped.edges).toHaveLength(1);
  });
});

describe("validateNodeGraph param and reference checks", () => {
  const def = (type: keyof typeof NODE_DEFS, id: string, params: Record<string, string | number>) => ({
    ...NODE_DEFS[type],
    id,
    label: id,
    x: 0,
    y: 0,
    inputs: clonePorts(NODE_DEFS[type].inputs),
    outputs: clonePorts(NODE_DEFS[type].outputs),
    params: { ...NODE_DEFS[type].params, ...params },
  });
  const entity = (entity_id: string) => ({ entity_id, display_name: null, prefab: null, transform: { x: 0, y: 0 }, components: {} });

  it("aponta o controle sem mapeamento no SNES e preserva JOY_3 no Mega Drive", () => {
    const graph = { nodes: [def("input_held", "move", { pad: "JOY_3" }), def("input_pressed", "jump", { pad: "JOY_2" })], edges: [] };
    const controls = (target: string) => validateNodeGraph(graph, { target }).errors.filter(issue => issue.code === "invalid_param");
    expect(controls("snes")).toEqual([expect.objectContaining({ nodeId: "move", message: expect.stringContaining("JOY_3") })]);
    expect(controls("megadrive")).toEqual([]);
  });

  it("flags broken entity refs, non-integer params, bad operators and bad var names with the node and param", () => {
    const graph = {
      nodes: [
        def("condition_overlap", "gate", { a: "player", b: "ghost_blocker", probe_dx: "2.5" }),
        def("condition_compare", "rule", { operator: "=>", b: "abc" }),
        def("var_set", "open", { var_name: "2open", value: 1 }),
      ],
      edges: [],
    };
    const result = validateNodeGraph(graph, { sceneEntities: [entity("player")] as never });
    const messages = result.errors.map((issue) => `${issue.code}:${issue.nodeId}:${issue.message}`);
    expect(messages).toEqual(expect.arrayContaining([
      expect.stringMatching(/^broken_entity_ref:gate:.*'ghost_blocker'.*param 'b'/),
      expect.stringMatching(/^invalid_param:gate:.*'probe_dx'.*'2.5'/),
      expect.stringMatching(/^invalid_param:rule:.*'b'/),
      expect.stringMatching(/^invalid_param:rule:.*operador '=>'/),
      expect.stringMatching(/^invalid_param:open:.*'2open'/),
    ]));
  });

  it("accepts valid references and params", () => {
    const graph = {
      nodes: [
        def("condition_overlap", "gate", { a: "player", b: "wall", probe_dx: -2 }),
        def("condition_compare", "rule", { operator: ">=", b: 12 }),
      ],
      edges: [],
    };
    const result = validateNodeGraph(graph, { sceneEntities: [entity("player"), entity("wall")] as never });
    expect(result.errors.filter((issue) => ["broken_entity_ref", "invalid_param"].includes(issue.code))).toEqual([]);
  });
});

describe("Node translation before a cartridge build", () => {
  it.each([
    "event_start", "var_set", "set_position", "sprite_anim", "timeline_sequence",
    "authored_strike", "action_music", "action_sound", "load_scene",
  ] as const)("preserves the rule and identifies %s before movement for each target", type => {
    const graph = deserializeNodeGraph(JSON.stringify({
      nodes: [
        ...(type === "event_start" ? [] : [{ id: "tick", type: "event_update" }]),
        { id: "source", type },
        { id: "walk", type: "sprite_move", params: { target: "fox", dx: 1 } },
      ],
      edges: [
        ...(type === "event_start" ? [] : [{ fromNode: "tick", fromPort: "exec", toNode: "source", toPort: "exec" }]),
        { fromNode: "source", fromPort: type === "timeline_sequence" ? "slot_0" : "exec", toNode: "walk", toPort: "exec" },
      ],
    }));
    const before = serializeNodeGraph(graph);
    expect(graph.edges).toHaveLength(type === "event_start" ? 1 : 2);
    for (const target of ["sms", "megadrive", "snes"]) {
      const errors = validateNodeGraph(graph, { target }).errors;
      const refused = target === "sms" || type === "load_scene" || (type === "authored_strike" && target === "snes");
      expect(errors.filter(e => e.code === "unsupported_on_platform").map(e => e.nodeId), target)
        .toEqual(refused ? ["source"] : []);
      if (type === "sprite_anim") {
        expect(errors).toContainEqual(expect.objectContaining({ code: "missing_animation", nodeId: "source" }));
      }
      expect(serializeNodeGraph(graph)).toBe(before);
    }
  });

  it.each(["megadrive", "snes", "sms"])("blocks a missing transition before movement on %s", target => {
    const graph: NodeGraph = {
      nodes: [
        { ...NODE_DEFS.event_update, id: "tick", x: 0, y: 0 },
        { ...NODE_DEFS.load_scene, id: "door", x: 160, y: 0, params: { scene: "arena" } },
        { ...NODE_DEFS.sprite_move, id: "walk", x: 320, y: 0 },
      ],
      edges: [
        { id: "a", fromNode: "tick", fromPort: "exec", toNode: "door", toPort: "exec" },
        { id: "b", fromNode: "door", fromPort: "exec", toNode: "walk", toPort: "exec" },
      ],
    };
    const before = serializeNodeGraph(graph);
    const run = runNodeGraphLocally(graph, { target });
    expect(run.status).toBe("error");
    expect(run.validation.errors).toContainEqual(expect.objectContaining({
      code: "unsupported_on_platform", nodeId: "door", message: expect.stringContaining("load_scene"),
    }));
    expect(serializeNodeGraph(graph)).toBe(before);
  });

  it("distinguishes a simulated assignment from the SMS cartridge", () => {
    const graph: NodeGraph = {
      nodes: [eventStartNode("begin"), varSetNode("damage", "life", 88)],
      edges: [{ id: "a", fromNode: "begin", fromPort: "exec", toNode: "damage", toPort: "exec" }],
    };
    expect(runNodeGraphLocally(graph).status).toBe("success");
    const issues = (target: string) => validateNodeGraph(graph, { target }).errors
      .filter(issue => issue.code === "unsupported_on_platform").map(issue => issue.nodeId);
    expect(issues("sms")).toEqual(["begin", "damage"]);
    expect(issues("megadrive")).toEqual([]);
    expect(issues("snes")).toEqual([]);
  });
});

describe("validateNodeGraph sound references", () => {
  const soundNode = (sfx: string) => ({
    ...NODE_DEFS.action_sound,
    id: "goal_sound",
    label: "Goal Sound",
    x: 0,
    y: 0,
    inputs: clonePorts(NODE_DEFS.action_sound.inputs),
    outputs: clonePorts(NODE_DEFS.action_sound.outputs),
    params: { sfx },
  });
  const player = {
    entity_id: "player",
    prefab: null,
    transform: { x: 0, y: 0 },
    components: { audio: { sfx: { jump: "assets/audio/jump.wav", voice: "assets/audio/voice.mp3" } } },
  };

  it("flags a sound that the entity does not declare and a non-WAV resource", () => {
    const missing = validateNodeGraph({ nodes: [soundNode("goal_sound")], edges: [] }, { selectedEntity: player as never });
    expect(missing.errors.find((issue) => issue.code === "missing_sfx")?.message).toContain("'goal_sound' nao existe nos efeitos da cena");
    const mp3 = validateNodeGraph({ nodes: [soundNode("voice")], edges: [] }, { selectedEntity: player as never });
    expect(mp3.errors.find((issue) => issue.code === "missing_sfx")?.message).toContain("so aceita WAV");
    const ok = validateNodeGraph({ nodes: [soundNode("jump")], edges: [] }, { selectedEntity: player as never });
    expect(ok.errors.filter((issue) => issue.code === "missing_sfx")).toEqual([]);
  });

  it.each(["event_hblank", "effect_raster", "effect_parallax", "code_block", "action_sound", "action_music"] as const)(
    "retains imported %s for inspection and refuses its SMS translation", type => {
      const graph = { nodes: [{ ...eventStartNode("imported"), type }], edges: [] };
      const before = serializeNodeGraph(graph);
      const result = validateNodeGraph(graph, { target: "sms" });
      const error = result.errors.find(issue => issue.code === "unsupported_on_platform");
      expect(error?.nodeId).toBe("imported");
      expect(error?.message).toContain(type);
      expect(error?.message).toContain("Master System");
      expect(serializeNodeGraph(graph)).toBe(before);
      expect(validateNodeGraph(graph, { target: "megadrive" }).errors.some(issue => issue.code === "unsupported_on_platform")).toBe(false);
    }
  );

  it("flags nodes unsupported on the project platform before the build", async () => {
    const { validateNodeGraph } = await import("./nodeEngine");
    const ground = {
      nodes: [{ id: "g", type: "condition_on_ground" as const, label: "Chao", x: 0, y: 0, inputs: [], outputs: [], params: { target: "hero" } }],
      edges: [],
    };
    const crushed = {
      nodes: [{ id: "c", type: "condition_crushed" as const, label: "Esmagado", x: 0, y: 0, inputs: [], outputs: [], params: { target: "hero" } }],
      edges: [],
    };
    const codes = (graph: typeof ground | typeof crushed, target: string) => validateNodeGraph(graph, { target }).errors.map((issue) => issue.code);
    expect(codes(ground, "snes")).not.toContain("unsupported_on_platform");
    expect(codes(ground, "megadrive")).not.toContain("unsupported_on_platform");
    expect(codes(crushed, "snes")).toContain("unsupported_on_platform");
  });
});

describe("N01 · contrato de tradução", () => {
  it.each(["sms", "megadrive", "snes"] as const)("classifica cada definição uma vez em %s", target => {
    expect([...conditional[target], ...Object.keys(refused[target])].sort()).toEqual(Object.keys(NODE_DEFS).sort());
    for (const type of conditional[target]) expect(nodeTranslationReason(target, type)).toBeNull();
    for (const type of Object.keys(refused[target])) expect(nodeTranslationReason(target, type)).toContain(type);
    expect(nodeTranslationReason(target, "unknown_step")).toContain("tradução");
    expect(nodeTranslationReason(target, "timer")).toContain("prévia");
  });

  it("exige contrato explícito para um novo console", () => {
    expect(nodeTranslationReason("future", "event_update")).toContain("tradução");
  });
});

describe("N01 · portas do editor e da ROM", () => {
  it("keeps the compiler contract aligned with every visible port", () => {
    for (const node of Object.values(NODE_DEFS)) {
      for (const port of node.inputs) {
        const supported = port.kind === "exec" ? ports.execInput.includes(node.type)
          : includesPort(ports.intInput, node.type, port.id)
            || includesPort(ports.boolInput, node.type, port.id)
            || includesPort(ports.previewInput, node.type, port.id);
        expect(supported, `entrada ${node.type}.${port.id}`).toBe(true);
      }
      for (const port of node.outputs) {
        const supported = port.kind === "exec" ? includesPort(ports.execOutput, port.id, node.type)
          : includesPort(ports.intOutput, node.type, port.id) || includesPort(ports.boolOutput, node.type, port.id);
        expect(supported, `saída ${node.type}.${port.id}`).toBe(true);
      }
    }
  });

  const validate = (types: NodeType[], connections: string[][]) => {
    const graph = deserializeNodeGraph(JSON.stringify({
      nodes: types.map((type, i) => ({ id: String(i), type })),
      edges: connections.map(([fromNode, fromPort, toNode, toPort]) => ({ fromNode, fromPort, toNode, toPort })),
    }));
    expect(graph.edges).toHaveLength(connections.length);
    return validateNodeGraph(graph, { target: "megadrive" }).errors;
  };

  it("accepts an ordered sequence but refuses branches that compete for one output", () => {
    const sequence = [["0","slot_0","1","exec"], ["0","slot_0","2","exec"]];
    expect(validate(["timeline_sequence", "sprite_move", "sprite_move"], sequence)).toEqual([]);
    const duplicate = [["0","true","1","exec"], ["0","exec","2","exec"]];
    expect(validate(["input_held", "sprite_move", "sprite_move"], duplicate)).toContainEqual(
      expect.objectContaining({ code: "ambiguous_exec", nodeId: "0" }));
  });

  it("rejects arithmetic cycles, duplicate data and ignored movement bindings", () => {
    expect(validate(["logic_math"], [["0","value","0","b"]])).toContainEqual(
      expect.objectContaining({ code: "data_cycle", nodeId: "0" }));
    expect(validate(["var_get","var_get","var_set"], [["0","value","2","value"], ["1","value","2","value"]])).toContainEqual(
      expect.objectContaining({ code: "ambiguous_data", nodeId: "2" }));
    expect(validate(["var_get","sprite_move"], [["0","value","1","dx"]])).toContainEqual(
      expect.objectContaining({ code: "unsupported_on_platform", nodeId: "1" }));
  });

  it("preserves legacy guard and numeric predicate links", () => {
    expect(validate(["condition_compare","logic_and","condition_overlap"], [
      ["0","true","1","a"], ["1","out","2","guard"],
    ])).toEqual([]);
    expect(validate(["var_get","flow_if"], [["0","value","1","condition"]])).toEqual([]);
  });
});
