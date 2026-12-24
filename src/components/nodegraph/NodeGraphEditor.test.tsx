import { logicSelectionKey, useCodeFocusStore } from "../../core/codeFocusStore";
import { buildDirectionalMovement, makeGraphEdge, makeGraphNode } from "../../core/nodegraph/nodeDefinitions";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NodeGraphEditor, {
  buildCameraRigQuickActionGraph,
  EMPTY_GRAPH,
  NODE_VISUAL_CATEGORIES,
  REQUIRED_NOCODE_NODE_TYPES,
  appendExecChainEdgesFromLayout,
  appendQuickActionGraph,
  autoLayoutNodeGraph,
  buildCommandTransitionGraph,
  buildNodeMiniMap,
  buildNodeGraphGroupBoxes,
  buildNodeGraphHardwareFeedback,
  canEditGraphNode,
  deserializeNodeGraph,
  getNodeParamDisplayName,
  getNodeGraphDotGridStyle,
  getNodeGraphWheelZoomState,
  serializeNodeGraph,
  snapNodeGraphPoint,
  summarizeNodeGraph,
  validateNodeGraph,
  type NodeGraph,
} from "./NodeGraphEditor";
import { getNodeCategory } from "../../core/nodegraph/nodeCatalog";
import { useEditorStore } from "../../core/store/editorStore";
import type { AnimationDef, Entity, SpriteCommandBinding } from "../../core/ipc/sceneService";

const mocks = vi.hoisted(() => ({
  persistActiveScene: vi.fn(),
  resolveScenePrefabs: vi.fn(),
  openProjectSourcePath: vi.fn(),
}));

vi.mock("../../core/scenePersistence", () => ({
  persistActiveScene: mocks.persistActiveScene,
  registerPendingEditFlusher: () => () => undefined,
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (path: string) => `asset://${path}`,
}));

vi.mock("../../core/ipc/toolsService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../core/ipc/toolsService")>()),
  readProjectAssetBytes: vi.fn(async () => [82, 73, 70, 70]),
}));

vi.mock("../../core/ipc/projectService", () => ({
  openProjectSourcePath: mocks.openProjectSourcePath,
}));

vi.mock("../../core/ipc/sceneService", () => ({
  resolveScenePrefabs: mocks.resolveScenePrefabs,
  parseSceneJson: (sceneJson?: string | null) => {
    if (!sceneJson) {
      return null;
    }
    return JSON.parse(sceneJson);
  },
}));

function flush() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function buildLogicEntity(entityId: string, displayName: string, graph: NodeGraph): Entity {
  return {
    entity_id: entityId,
    display_name: displayName,
    prefab: null,
    transform: { x: 16, y: 24 },
    components: {
      logic: {
        graph: serializeNodeGraph(graph),
      },
    },
  };
}

function buildLogicSpriteEntity(
  entityId: string,
  displayName: string,
  graph: NodeGraph,
  options: {
    animations?: Record<string, AnimationDef>;
    commands?: SpriteCommandBinding[];
  } = {}
): Entity {
  return {
    ...buildLogicEntity(entityId, displayName, graph),
    components: {
      logic: {
        graph: serializeNodeGraph(graph),
      },
      sprite: {
        asset: `assets/sprites/${entityId}.png`,
        frame_width: 16,
        frame_height: 16,
        animations: options.animations ?? {},
        commands: options.commands,
      },
    },
  };
}

const GRAPH_FIXTURE: NodeGraph = {
  nodes: [
    {
      id: "entry_node",
      type: "event_start",
      label: "On Start",
      x: 1200,
      y: 720,
      inputs: [],
      outputs: [{ id: "exec", label: "▶", kind: "exec" }],
      params: {},
    },
    {
      id: "move_node",
      type: "sprite_move",
      label: "Move Sprite",
      x: 1520,
      y: 760,
      inputs: [
        { id: "exec", label: "▶", kind: "exec" },
        { id: "dx", label: "dx", kind: "data", dataType: "int" },
        { id: "dy", label: "dy", kind: "data", dataType: "int" },
      ],
      outputs: [{ id: "exec", label: "▶", kind: "exec" }],
      params: { target: "player", dx: 2, dy: 0 },
    },
    {
      id: "free_node",
      type: "action_sound",
      label: "Play Sound",
      x: 1840,
      y: 1040,
      inputs: [{ id: "exec", label: "▶", kind: "exec" }],
      outputs: [{ id: "exec", label: "▶", kind: "exec" }],
      params: { sfx: "jump" },
    },
  ],
  edges: [
    {
      id: "edge_1",
      fromNode: "entry_node",
      fromPort: "exec",
      toNode: "move_node",
      toPort: "exec",
    },
  ],
};

const GRAPH_WITHOUT_ENTRY: NodeGraph = {
  nodes: [
    {
      id: "move_only",
      type: "sprite_move",
      label: "Move Sprite",
      x: 1180,
      y: 640,
      inputs: [
        { id: "exec", label: "▶", kind: "exec" },
        { id: "dx", label: "dx", kind: "data", dataType: "int" },
        { id: "dy", label: "dy", kind: "data", dataType: "int" },
      ],
      outputs: [{ id: "exec", label: "▶", kind: "exec" }],
      params: { target: "hero", dx: 1, dy: 0 },
    },
    {
      id: "sound_only",
      type: "action_sound",
      label: "Play Sound",
      x: 1540,
      y: 760,
      inputs: [{ id: "exec", label: "▶", kind: "exec" }],
      outputs: [{ id: "exec", label: "▶", kind: "exec" }],
      params: { sfx: "hit" },
    },
  ],
  edges: [],
};

const VALID_EXEC_GRAPH: NodeGraph = {
  nodes: [
    {
      id: "entry",
      type: "input_command",
      label: "Hadouken",
      x: 120,
      y: 96,
      inputs: [],
      outputs: [
        { id: "exec", label: ">", kind: "exec" },
        { id: "false", label: "False >", kind: "exec" },
      ],
      params: {
        command_id: "hadouken",
        display_name: "Hadouken",
        notation: "_2,_3,_6,_P",
        max_frames: 15,
        target: "hero",
      },
    },
    {
      id: "attack_anim",
      type: "set_animation_state",
      label: "Set Attack",
      x: 620,
      y: 96,
      inputs: [{ id: "exec", label: ">", kind: "exec" }],
      outputs: [{ id: "exec", label: ">", kind: "exec" }],
      params: { target: "hero", state: "fireball" },
    },
    {
      id: "miss_sound",
      type: "action_sound",
      label: "Miss Sound",
      x: 620,
      y: 220,
      inputs: [{ id: "exec", label: ">", kind: "exec" }],
      outputs: [{ id: "exec", label: ">", kind: "exec" }],
      params: { sfx: "miss" },
    },
  ],
  edges: [
    { id: "e_command_true", fromNode: "entry", fromPort: "exec", toNode: "attack_anim", toPort: "exec" },
    { id: "e_command_false", fromNode: "entry", fromPort: "false", toNode: "miss_sound", toPort: "exec" },
  ],
};

const VALID_EXEC_ENTITY = buildLogicSpriteEntity("hero", "Hero", VALID_EXEC_GRAPH, {
  animations: {
    fireball: { frames: [0, 1], fps: 12, loop: false },
  },
  commands: [
    {
      id: "hadouken",
      display_name: "Hadouken",
      notation: "_2,_3,_6,_P",
      source: "command.dat",
      target_animation: "fireball",
      max_frames: 15,
      button_profile: "megadrive",
    },
  ],
});
// The valid graph plays the "miss" sound, so its entity declares that SFX resource.
VALID_EXEC_ENTITY.components.audio = { sfx: { miss: "assets/audio/miss.wav" } };

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

if (typeof SVGPathElement === "undefined") {
  Object.defineProperty(globalThis, "SVGPathElement", {
    value: SVGElement,
    configurable: true,
  });
}

function buildSceneWithGraph(
  graph: NodeGraph,
  entities: Entity[] = [buildLogicEntity("hero", "Hero", graph)]
) {
  return {
    scene_id: "main_scene",
    display_name: "Main Scene",
    entities,
    background_layers: [],
    palettes: [],
  };
}

describe("NodeGraphEditor helpers", () => {
  it("summarizes entry and disconnected nodes for the overview", () => {
    const summary = summarizeNodeGraph(GRAPH_FIXTURE);

    expect(summary.totalNodes).toBe(3);
    expect(summary.totalEdges).toBe(1);
    expect(summary.entryNodeIds).toEqual(["entry_node"]);
    expect(summary.disconnectedNodeIds).toEqual(["free_node"]);
  });

  it("projects nodes into the minimap bounds", () => {
    const nodes = buildNodeMiniMap(GRAPH_FIXTURE, 176, 112, 10);

    expect(nodes).toHaveLength(3);
    expect(nodes.every((node) => node.x >= 10 && node.x <= 166)).toBe(true);
    expect(nodes.every((node) => node.y >= 10 && node.y <= 102)).toBe(true);
  });

  it("appendExecChainEdgesFromLayout adds a single exec edge ordered by layout when missing", () => {
    const next = appendExecChainEdgesFromLayout(GRAPH_WITHOUT_ENTRY);
    expect(next.edges).toHaveLength(1);
    expect(next.edges[0]?.fromNode).toBe("move_only");
    expect(next.edges[0]?.toNode).toBe("sound_only");
    expect(next.edges[0]?.fromPort).toBe("exec");
    expect(next.edges[0]?.toPort).toBe("exec");
    const again = appendExecChainEdgesFromLayout(next);
    expect(again.edges).toHaveLength(1);
  });

  it("appendQuickActionGraph keeps the existing graph and offsets the new block for continued authoring", () => {
    const quickAction: NodeGraph = {
      nodes: [
        {
          id: "qa_start",
          type: "event_start",
          label: "On Start",
          x: 120,
          y: 80,
          inputs: [],
          outputs: [{ id: "exec", label: "▶", kind: "exec" }],
          params: {},
        },
        {
          id: "qa_move",
          type: "sprite_move",
          label: "Move Sprite",
          x: 360,
          y: 96,
          inputs: [
            { id: "exec", label: "▶", kind: "exec" },
            { id: "dx", label: "dx", kind: "data", dataType: "int" },
            { id: "dy", label: "dy", kind: "data", dataType: "int" },
          ],
          outputs: [{ id: "exec", label: "▶", kind: "exec" }],
          params: { target: "player", dx: 2, dy: 0 },
        },
      ],
      edges: [
        {
          id: "qa_edge",
          fromNode: "qa_start",
          fromPort: "exec",
          toNode: "qa_move",
          toPort: "exec",
        },
      ],
    };

    const groups = [{ id: "g", label: "Grupo inicial", nodeIds: ["entry_node", "move_node"] }];
    const appended = appendQuickActionGraph({ ...GRAPH_FIXTURE, groups }, quickAction, 160);
    expect(appended.graph.groups).toEqual(groups);

    expect(appended.graph.nodes).toHaveLength(5);
    expect(appended.graph.edges).toHaveLength(2);
    expect(appended.appendedNodeIds).toHaveLength(2);
    expect(appended.appendedNodeIds.every((id) => !["qa_start", "qa_move"].includes(id))).toBe(true);

    const appendedNodes = appended.graph.nodes.filter((node) => appended.appendedNodeIds.includes(node.id));
    expect(appendedNodes.every((node) => node.x > 1840)).toBe(true);
  });

  it("auto-layout follows real connections, keeps node order and never invents edges", () => {
    const chaotic: NodeGraph = {
      nodes: [
        { ...GRAPH_FIXTURE.nodes[2], id: "sound", type: "action_sound", x: 8, y: 8 },
        { ...GRAPH_FIXTURE.nodes[1], id: "move", type: "sprite_move", x: 7, y: 9 },
        {
          id: "hadouken",
          type: "input_command",
          label: "Input Command",
          x: 4,
          y: 5,
          inputs: [],
          outputs: [{ id: "exec", label: "exec", kind: "exec" }],
          params: {
            command_id: "hadouken",
            display_name: "Hadouken",
            notation: "_2,_3,_6,_P",
            max_frames: 15,
            pad: "JOY_1",
            button_profile: "megadrive",
            target: "player",
          },
        },
        { ...GRAPH_FIXTURE.nodes[0], id: "entry", type: "event_start", x: 6, y: 7 },
        {
          id: "budget",
          type: "hardware_budget_check",
          label: "Hardware Budget",
          x: 5,
          y: 6,
          inputs: [{ id: "exec", label: "exec", kind: "exec" }],
          outputs: [{ id: "exec", label: "exec", kind: "exec" }],
          params: { budget: "sprite_scanline" },
        },
      ],
      edges: [
        { id: "e_entry_hadouken", fromNode: "entry", fromPort: "exec", toNode: "hadouken", toPort: "exec" },
        { id: "e_hadouken_move", fromNode: "hadouken", fromPort: "exec", toNode: "move", toPort: "exec" },
        { id: "e_move_sound", fromNode: "move", fromPort: "exec", toNode: "sound", toPort: "exec" },
      ],
    };

    const arranged = autoLayoutNodeGraph(chaotic);
    const at = (id: string) => arranged.nodes.find((node) => node.id === id)!;

    // Colunas seguem as conexoes existentes: entrada -> comando -> mover -> som.
    expect(at("entry").x).toBeLessThan(at("hadouken").x);
    expect(at("hadouken").x).toBeLessThan(at("move").x);
    expect(at("move").x).toBeLessThan(at("sound").x);
    // O no solto (budget) nao ganha conexao e vai para baixo do comportamento.
    expect(at("budget").y).toBeGreaterThan(at("sound").y);
    expect(arranged.edges).toEqual(chaotic.edges);
    // A ordem do array (semantica) e preservada; so x/y mudam.
    expect(arranged.nodes.map((node) => node.id)).toEqual(chaotic.nodes.map((node) => node.id));
    const withoutPosition = (graph: NodeGraph) => graph.nodes.map((node) => ({ ...node, x: 0, y: 0 }));
    expect(withoutPosition(arranged)).toEqual(withoutPosition(chaotic));
  });

  it("keeps cursor-centered zoom, pan-aware dot grid and snap helpers deterministic", () => {
    const before = { x: -240, y: -120, zoom: 1 };
    const rect = { left: 100, top: 80 };
    const zoomed = getNodeGraphWheelZoomState({
      clientX: 340,
      clientY: 220,
      deltaY: -120,
      rect,
      view: before,
    });

    const localX = 340 - rect.left;
    const localY = 220 - rect.top;
    const worldBefore = {
      x: (localX - before.x) / before.zoom,
      y: (localY - before.y) / before.zoom,
    };
    const worldAfter = {
      x: (localX - zoomed.x) / zoomed.zoom,
      y: (localY - zoomed.y) / zoomed.zoom,
    };

    expect(zoomed.zoom).toBeGreaterThan(1);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 4);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 4);
    expect(snapNodeGraphPoint({ x: 173, y: 91 }, 24)).toEqual({ x: 168, y: 96 });
    expect(getNodeGraphDotGridStyle({ x: -30, y: 12, zoom: 1.5 })).toEqual(
      expect.objectContaining({
        backgroundSize: "36px 36px",
        backgroundPosition: "-30px 12px",
      })
    );
  });

  it("declares visual categories, readonly bridge nodes and background group boxes", () => {
    expect(NODE_VISUAL_CATEGORIES.map((category) => category.id)).toEqual([
      "trigger_input",
      "state",
      "transition",
      "action",
      "animation",
      "sprite",
      "tilemap",
      "camera",
      "audio",
      "timer",
      "collision",
      "hardware_budget",
      "vdp_dma_palette",
      "bridge_source_mapping",
      "error_unsupported",
    ]);

    const groupedGraph: NodeGraph = {
      nodes: [
        { ...VALID_EXEC_GRAPH.nodes[0], id: "command", type: "input_command", x: 100, y: 100 },
        { ...VALID_EXEC_GRAPH.nodes[1], id: "anim", type: "set_animation_state", x: 380, y: 120 },
        {
          ...GRAPH_FIXTURE.nodes[1],
          id: "budget",
          type: "hardware_budget_check",
          x: 640,
          y: 240,
        },
        {
          id: "bridge",
          type: "bridge_unconverted_source",
          label: "Bridge",
          x: 920,
          y: 320,
          inputs: [{ id: "exec", label: "exec", kind: "exec" }],
          outputs: [{ id: "exec", label: "exec", kind: "exec" }],
          params: { gap: "macro" },
        },
      ],
      edges: [],
    };

    // Categorias classificam (busca/cor); o espaco do canvas so ganha caixas de grupos nomeados.
    expect(buildNodeGraphGroupBoxes(groupedGraph)).toEqual([]);
    expect(getNodeCategory("input_command").label).toBe("Eventos e controle");
    expect(getNodeCategory("set_animation_state").label).toBe("Animacao");
    expect(getNodeCategory("hardware_budget_check").label).toBe("Limites do hardware");
    expect(getNodeCategory("bridge_unconverted_source").label).toBe("Codigo recuperado");

    const size = { width: 100, height: 50 };
    const boxes = buildNodeGraphGroupBoxes(
      { ...groupedGraph, groups: [{ id: "g1", label: "Comando", nodeIds: ["command", "anim"] }] },
      () => size
    );
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ groupId: "g1", label: "Comando", nodeIds: ["command", "anim"], collapsed: false });
    // A caixa envolve os dois cartoes (com margem e cabecalho).
    expect(boxes[0].x).toBeLessThan(100);
    expect(boxes[0].y).toBeLessThan(100);
    expect(boxes[0].x + boxes[0].width).toBeGreaterThan(380 + size.width);
    expect(boxes[0].y + boxes[0].height).toBeGreaterThan(120 + size.height);
    expect(canEditGraphNode(VALID_EXEC_GRAPH.nodes[0])).toBe(true);
    expect(
      canEditGraphNode({
        id: "bridge",
        type: "bridge_unconverted_source",
        label: "Bridge",
        x: 0,
        y: 0,
        inputs: [],
        outputs: [],
        params: { readonly: "true" },
      })
    ).toBe(false);
  });

  it("classifies the action_music node under the Audio category instead of Error/Unsupported", () => {
    const musicGraph: NodeGraph = {
      nodes: [
        { ...VALID_EXEC_GRAPH.nodes[0], id: "start", type: "event_start", x: 100, y: 100, outputs: [{ id: "exec", label: "▶", kind: "exec" }], params: {} },
        {
          id: "music",
          type: "action_music",
          label: "Play Music",
          x: 360,
          y: 120,
          inputs: [{ id: "exec", label: "▶", kind: "exec" }],
          outputs: [{ id: "exec", label: "▶", kind: "exec" }],
          params: { action: "play", track: "stage_theme", fade_ms: 500 },
        },
      ],
      edges: [{ id: "e_music", fromNode: "start", fromPort: "exec", toNode: "music", toPort: "exec" }],
    };

    expect(musicGraph.nodes.map((node) => getNodeCategory(node.type).id)).toContain("audio");
    expect(getNodeCategory("action_music").label).toBe("Som");
    expect(musicGraph.nodes.map((node) => getNodeCategory(node.type).id)).not.toContain("error_unsupported");
  });

  it("round-trips an action_music node and accepts it during validation", () => {
    const musicGraph: NodeGraph = {
      nodes: [
        { ...VALID_EXEC_GRAPH.nodes[0], id: "start", type: "event_start", x: 60, y: 60, outputs: [{ id: "exec", label: "▶", kind: "exec" }], params: {} },
        {
          id: "music",
          type: "action_music",
          label: "Play Music",
          x: 320,
          y: 60,
          inputs: [{ id: "exec", label: "▶", kind: "exec" }],
          outputs: [{ id: "exec", label: "▶", kind: "exec" }],
          params: { action: "play", track: "stage_theme", fade_ms: 500 },
        },
      ],
      edges: [{ id: "e_music", fromNode: "start", fromPort: "exec", toNode: "music", toPort: "exec" }],
    };

    const roundTripped = deserializeNodeGraph(serializeNodeGraph(musicGraph));
    const musicNode = roundTripped.nodes.find((node) => node.id === "music");
    expect(musicNode?.type).toBe("action_music");
    expect(musicNode?.params).toEqual(
      expect.objectContaining({ action: "play", track: "stage_theme", fade_ms: 500 })
    );

    const player = buildLogicSpriteEntity("player", "Player", roundTripped, {
      animations: { idle: { frames: [0], fps: 8, loop: true } },
    });
    expect(
      validateNodeGraph(roundTripped, {
        selectedEntity: player,
        sceneEntities: [player],
      }).errors
    ).toHaveLength(0);
  });

  it("labels action_music fade as future support instead of runtime fade", () => {
    expect(getNodeParamDisplayName("fade_ms")).toBe("Fade futuro (ms)");
  });

  it("builds transition nodes from command.dat bindings without dropping unsupported tokens", () => {
    const command = VALID_EXEC_ENTITY.components.sprite!.commands![0];
    const transitionGraph = buildCommandTransitionGraph(command, "hero", "megadrive");

    expect(transitionGraph.nodes.map((node) => node.type)).toEqual([
      "input_command",
      "fsm_transition",
      "set_animation_state",
    ]);
    expect(transitionGraph.edges).toHaveLength(2);
    expect(transitionGraph.nodes[0].params).toEqual(
      expect.objectContaining({
        command_id: "hadouken",
        notation: "_2,_3,_6,_P",
        target: "hero",
        button_profile: "megadrive",
      })
    );
    expect(transitionGraph.nodes[1].params).toEqual(
      expect.objectContaining({
        target_state: "fireball",
      })
    );
  });

  it("summarizes hardware feedback as budget facts plus explicit modern strategies", () => {
    const feedback = buildNodeGraphHardwareFeedback(
      {
        nodes: [
          {
            ...GRAPH_FIXTURE.nodes[1],
            type: "hardware_budget_check",
          },
        ],
        edges: [],
      },
      {
        vram_used: 72,
        vram_limit: 64,
        sprite_count: 42,
        sprite_limit: 80,
        scanline_sprite_peak: 22,
        scanline_sprite_limit: 20,
        dma_used: 5120,
        dma_limit: 4096,
        palette_banks_used: 4,
        palette_banks_limit: 4,
        bg_layers: 2,
        bg_layers_limit: 2,
        errors: [],
        warnings: [],
      }
    );

    expect(feedback.map((item) => item.topic)).toEqual(
      expect.arrayContaining(["tiles", "palettes", "sprites_frame", "sprites_scanline", "vram", "dma", "strategy"])
    );
    expect(feedback.find((item) => item.topic === "vram")?.tone).toBe("error");
    expect(feedback.find((item) => item.topic === "strategy")?.detail).toContain("Streaming");
  });

  it("declares the no-code production node vocabulary in the editor", () => {
    expect(REQUIRED_NOCODE_NODE_TYPES).toEqual(
      expect.arrayContaining([
        "event_start",
        "event_update",
        "input_pressed",
        "input_held",
        "input_command",
        "condition_overlap",
        "sprite_move",
        "set_velocity",
        "set_position",
        "spawn_entity",
        "destroy_entity",
        "sprite_anim",
        "set_animation_state",
        "camera_follow",
        "camera_bounds",
        "timer",
        "var_get",
        "var_set",
        "flow_if",
        "condition_compare",
        "fsm_state",
        "fsm_transition",
        "action_sound",
        "set_tile",
        "scroll_tilemap",
        "load_scene",
        "hardware_budget_check",
      ])
    );
  });

  it("validates broken refs, incompatible ports and exec cycles", () => {
    const invalidGraph: NodeGraph = {
      nodes: [
        GRAPH_FIXTURE.nodes[0],
        GRAPH_FIXTURE.nodes[1],
        {
          id: "condition",
          type: "condition_compare",
          label: "Compare",
          x: 1720,
          y: 760,
          inputs: [
            { id: "exec", label: "exec", kind: "exec" },
            { id: "a", label: "A", kind: "data", dataType: "int" },
          ],
          outputs: [{ id: "true", label: "True", kind: "exec" }],
          params: {},
        },
        {
          id: "logic_and",
          type: "logic_and",
          label: "AND",
          x: 1960,
          y: 760,
          inputs: [
            { id: "a", label: "A", kind: "data", dataType: "bool" },
            { id: "b", label: "B", kind: "data", dataType: "bool" },
          ],
          outputs: [{ id: "out", label: "Out", kind: "data", dataType: "bool" }],
          params: {},
        },
      ],
      edges: [
        { id: "missing_node", fromNode: "entry_node", fromPort: "exec", toNode: "ghost", toPort: "exec" },
        { id: "kind_mismatch", fromNode: "entry_node", fromPort: "exec", toNode: "condition", toPort: "a" },
        { id: "type_mismatch", fromNode: "logic_and", fromPort: "out", toNode: "move_node", toPort: "dx" },
        { id: "cycle_a", fromNode: "entry_node", fromPort: "exec", toNode: "move_node", toPort: "exec" },
        { id: "cycle_b", fromNode: "move_node", fromPort: "exec", toNode: "condition", toPort: "exec" },
        { id: "cycle_c", fromNode: "condition", fromPort: "true", toNode: "move_node", toPort: "exec" },
      ],
    };

    const validation = validateNodeGraph(invalidGraph);

    expect(validation.errors.map((issue) => issue.code)).toEqual(
      expect.arrayContaining(["broken_node_ref", "port_kind_mismatch", "data_type_mismatch", "exec_cycle"])
    );
    expect(validation.warnings).toHaveLength(0);
  });

  it("keeps a locally valid executable graph free of execution diagnostics", () => {
    const validation = validateNodeGraph(VALID_EXEC_GRAPH, {
      selectedEntity: VALID_EXEC_ENTITY,
      sceneEntities: [VALID_EXEC_ENTITY],
    });

    expect(validation.errors).toHaveLength(0);
    expect(validation.warnings).toHaveLength(0);
  });

  it("reports execution diagnostics for missing inputs, branches, blocking bridges, commands and animations", () => {
    const heroWithGaps = buildLogicSpriteEntity("hero", "Hero", VALID_EXEC_GRAPH, {
      animations: {
        idle: { frames: [0], fps: 8, loop: true },
      },
      commands: VALID_EXEC_ENTITY.components.sprite?.commands,
    });
    const graph: NodeGraph = {
      nodes: [
        {
          ...VALID_EXEC_GRAPH.nodes[0],
          id: "dragon_punch",
          params: { ...VALID_EXEC_GRAPH.nodes[0].params, command_id: "dragon_punch" },
        },
        {
          ...VALID_EXEC_GRAPH.nodes[1],
          id: "missing_anim",
          params: { target: "hero", state: "uppercut" },
        },
        {
          id: "blocking_bridge",
          type: "bridge_unconverted_source",
          label: "Source Bridge",
          x: 880,
          y: 96,
          inputs: [{ id: "exec", label: ">", kind: "exec" }],
          outputs: [{ id: "exec", label: ">", kind: "exec" }],
          params: { gap: "function_like_macro", source: "legacy.c", blocks_build: "true" },
        },
        {
          ...GRAPH_WITHOUT_ENTRY.nodes[0],
          id: "orphan_move",
        },
      ],
      edges: [
        { id: "e_command_true", fromNode: "dragon_punch", fromPort: "exec", toNode: "missing_anim", toPort: "exec" },
        { id: "e_anim_bridge", fromNode: "missing_anim", fromPort: "exec", toNode: "blocking_bridge", toPort: "exec" },
      ],
    };

    const validation = validateNodeGraph(graph, {
      selectedEntity: heroWithGaps,
      sceneEntities: [heroWithGaps],
    });

    const errorCodes = validation.errors.map((issue) => String(issue.code));
    const warningCodes = validation.warnings.map((issue) => String(issue.code));

    expect(errorCodes).toEqual(
      expect.arrayContaining(["blocking_bridge", "input_command_unbound", "missing_animation"])
    );
    expect(warningCodes).toEqual(
      expect.arrayContaining(["branch_without_output", "node_without_exec_input"])
    );
  });

  it("preserves runtime-authored exec gates into input and overlap nodes", () => {
    const serialized = JSON.stringify({
      version: 1,
      nodes: [
        { id: "update", type: "event_update", label: "Update", x: 0, y: 0, params: {} },
        {
          id: "right",
          type: "input_held",
          label: "Right",
          x: 180,
          y: 0,
          params: { pad: "JOY_1", button: "BUTTON_RIGHT" },
        },
        {
          id: "velocity",
          type: "set_velocity",
          label: "Velocity",
          x: 360,
          y: 0,
          params: { target: "player", vx: 2, vy: 0 },
        },
        {
          id: "collision_tick",
          type: "event_update",
          label: "Collision Tick",
          x: 0,
          y: 180,
          params: {},
        },
        {
          id: "overlap",
          type: "condition_overlap",
          label: "Overlap",
          x: 180,
          y: 180,
          params: { a: "player", b: "player" },
        },
        {
          id: "idle",
          type: "set_animation_state",
          label: "Idle",
          x: 360,
          y: 180,
          params: { target: "player", state: "idle" },
        },
      ],
      edges: [
        { id: "move_gate", fromNode: "update", fromPort: "exec", toNode: "right", toPort: "exec" },
        { id: "move_true", fromNode: "right", fromPort: "exec", toNode: "velocity", toPort: "exec" },
        { id: "collision_gate", fromNode: "collision_tick", fromPort: "exec", toNode: "overlap", toPort: "exec" },
        { id: "collision_true", fromNode: "overlap", fromPort: "true", toNode: "idle", toPort: "exec" },
      ],
    });

    const graph = deserializeNodeGraph(serialized);

    expect(graph.edges.map((edge) => edge.id)).toEqual([
      "move_gate",
      "move_true",
      "collision_gate",
      "collision_true",
    ]);
    const player = buildLogicSpriteEntity("player", "Player", graph, {
      animations: { idle: { frames: [0], fps: 8, loop: true } },
    });
    expect(
      validateNodeGraph(graph, {
        selectedEntity: player,
        sceneEntities: [player],
      }).errors
    ).toHaveLength(0);
  });
});

describe("NodeGraphEditor", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.persistActiveScene.mockResolvedValue(true);
    mocks.resolveScenePrefabs.mockResolvedValue({
      ok: false,
      error: "not-needed",
      scene_json: "",
    });
    mocks.openProjectSourcePath.mockResolvedValue({
      ok: true,
      message: "opened",
      absolute_path: "F:/Projects/RetroDevStudio/tests/fixtures/projects/megadrive_dummy/src/hero.c",
    });

    useEditorStore.setState({
      activeProjectDir: "F:/Projects/RetroDevStudio/tests/fixtures/projects/megadrive_dummy",
      activeProjectName: "Mega Dummy",
      activeTarget: "megadrive",
      activeScenePath: "scenes/main.json",
      selectedEntityId: "hero",
      activeViewportTab: "logic",
      consoleEntries: [],
      consoleVisible: true,
      hwStatus: null,
      sceneRevision: 1,
      hwValidationState: "idle",
      hwValidatedRevision: 0,
      hwValidationError: null,
      hwValidationRefreshTick: 0,
      undoStack: [],
      redoStack: [],
      pendingHistorySnapshot: null,
      emulatorLoaded: false,
      emulPaused: false,
      activeScene: buildSceneWithGraph(GRAPH_FIXTURE),
      activeSceneSource: buildSceneWithGraph(GRAPH_FIXTURE),
    });

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root.render(<NodeGraphEditor />);
      await flush();
      await flush();
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await flush();
    });
    container.remove();
  });

  it("keeps the same graph and undo stack in Blocks and Nodes", async () => {
    const scene = buildSceneWithGraph(buildDirectionalMovement("hero"));
    const view = useCodeFocusStore.getState().setLogicView;
    try {
      await act(async () => {
        useEditorStore.setState({activeScene:scene,activeSceneSource:scene, activeTarget:"sms"});
        view("blocks");
        await flush();
      });
      const click = async (text:string) => {
        const target = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-blocks] button"))
          .find(button=>button.textContent?.includes(text));
        expect(target).toBeTruthy();
        await act(async()=>{target!.click();await flush();});
      };
      await click("Andar à direita");
      await click("+ Mover");
      expect(container.querySelector("[data-testid=block-insert-1]")).toBeNull();
      await act(async () => {
        const field = container.querySelector<HTMLInputElement>("[data-blocks] input[inputmode=numeric]")!;
        field.focus();
        field.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
        await flush();
      });
      expect(document.activeElement).toBe(container.querySelector("[data-testid=block-pick-sprite_move]"));
      expect(container.querySelector("[data-testid=block-insert-2]")).toBeNull();
      await click("+ Mover");
      await click("Cancelar");
      expect(container.querySelectorAll("[data-blocks] [aria-label='Mover antes']")).toHaveLength(1);
      await click("+ Mover");
      await click("Inserir aqui");
      expect(container.querySelectorAll("[data-blocks] [aria-label='Mover antes']")).toHaveLength(2);
      await act(async()=>{view("nodes");await flush();});
      await act(async()=>{container.querySelector<HTMLButtonElement>("[data-testid=nodegraph-undo]")!.click();await flush();});
      await act(async()=>{view("both");await flush();});
      expect(container.querySelectorAll("[data-blocks] [aria-label='Mover antes']")).toHaveLength(1);
    } finally {
      await act(async()=>{view("nodes");});
    }
  });

  it("edits the open Blocks and Nodes pair once per change and keeps saved coordinates", async () => {
    const movement = buildDirectionalMovement("hero");
    const move = movement.nodes.find((node) => node.type === "sprite_move" && node.params.dx === 2)!;
    const held = movement.nodes.find((node) => node.type === "input_held" && node.params.button === "BUTTON_RIGHT")!;
    const scene = buildSceneWithGraph(movement, [buildLogicSpriteEntity("hero", "Herói", movement)]);
    const view = useCodeFocusStore.getState().setLogicView;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const blockDx = () => container.querySelector<HTMLInputElement>(`[data-testid="block-edit-${move.id}-dx"]`);
    const nodeDx = () => container.querySelector<HTMLInputElement>(`[data-testid="node-param-${move.id}-dx"]`);
    const trigger = () => container.querySelector<HTMLSelectElement>(`[data-testid="block-trigger-${held.id}"]`);
    const card = () => container.querySelector<HTMLElement>(`[data-testid="node-card-${move.id}"]`);
    try {
      await act(async () => {
        useEditorStore.setState({ activeScene: scene, activeSceneSource: scene, selectedEntityId: "hero", activeTarget: "megadrive" });
        view("both");
        await flush();
      });
      const rule = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-blocks] button"))
        .find((button) => button.textContent?.includes("Andar à direita"));
      expect(rule).toBeTruthy();
      await act(async () => { rule!.click(); await flush(); });
      expect(useCodeFocusStore.getState().logicView).toBe("both");
      expect(blockDx()?.value).toBe("2");
      expect(nodeDx()?.value).toBe("2");
      expect(container.querySelector(`[data-logic-pair="${move.id}"]`)?.getAttribute("data-logic-layout")).toBe("side");
      expect(container.querySelectorAll(`[data-testid="logic-thumb-${move.id}"]`)).toHaveLength(1);
      expect(container.querySelector(`[data-testid="logic-thumb-block-${move.id}"]`)).toBeTruthy();
      expect(container.querySelectorAll("[data-testid='logic-preview-pause']")).toHaveLength(1);
      const splitter = container.querySelector<HTMLElement>("[data-testid='logic-align-splitter']")!;
      expect(splitter.getAttribute("aria-valuenow")).toBe("46");
      await act(async () => {
        splitter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
        await flush();
      });
      expect(container.querySelector("[data-testid='logic-align-splitter']")?.getAttribute("aria-valuenow")).toBe("48");
      const savedX = card()?.getAttribute("data-x");
      const savedY = card()?.getAttribute("data-y");
      await act(async () => {
        card()!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        await flush();
      });
      expect(useCodeFocusStore.getState().logicView).toBe("both");
      expect(card()?.getAttribute("data-selected")).toBe("true");
      expect(card()?.getAttribute("data-x")).toBe(savedX);
      expect(card()?.getAttribute("data-y")).toBe(savedY);

      await act(async () => {
        setValue.call(blockDx()!, "3");
        blockDx()!.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
      });
      expect(blockDx()?.value).toBe("3");
      expect(nodeDx()?.value).toBe("3");
      expect(container.querySelector(`[data-testid="node-action-${move.id}"]`)?.textContent).toContain("3 px");
      await act(async () => {
        trigger()!.value = "input_pressed";
        trigger()!.dispatchEvent(new Event("change", { bubbles: true }));
        await flush();
      });
      expect(trigger()?.value).toBe("input_pressed");
      expect(container.querySelector(`[data-testid="node-action-${held.id}"]`)?.textContent).toContain("Ao apertar");
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=nodegraph-undo]")!.click();
        await flush();
      });
      expect(trigger()?.value).toBe("input_held");
      expect(blockDx()?.value).toBe("3");
      expect(container.querySelector(`[data-testid="node-action-${held.id}"]`)?.textContent).toContain("Enquanto segurar");
      await act(async () => {
        setValue.call(nodeDx()!, "4");
        nodeDx()!.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
      });
      expect(blockDx()?.value).toBe("4");
      expect(nodeDx()?.value).toBe("4");
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=nodegraph-undo]")!.click();
        await flush();
      });
      expect(blockDx()?.value).toBe("3");
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=nodegraph-undo]")!.click();
        await flush();
      });
      expect(blockDx()?.value).toBe("2");
      expect(nodeDx()?.value).toBe("2");
      expect(card()?.getAttribute("data-x")).toBe(savedX);
      expect(card()?.getAttribute("data-y")).toBe(savedY);

      const branched = {
        ...movement,
        edges: [...movement.edges, { ...movement.edges[0], id: "extra-edge" }],
      };
      const advancedScene = buildSceneWithGraph(branched, [buildLogicSpriteEntity("other", "Outro", branched)]);
      await act(async () => {
        useEditorStore.setState({ activeScene: advancedScene, activeSceneSource: advancedScene, selectedEntityId: "other" });
        await flush();
      });
      const advanced = Array.from(container.querySelectorAll<HTMLButtonElement>("[data-rule-id]"))
        .find((button) => button.textContent?.includes("Avançado"));
      expect(advanced).toBeTruthy();
      await act(async () => { advanced!.click(); await flush(); });
      expect(container.querySelector("[data-logic-pair]")).toBeNull();
      expect(container.querySelector("[data-logic-related='1']")).toBeTruthy();
      expect(container.querySelectorAll("[data-related-node]").length).toBeGreaterThan(0);
      expect(useCodeFocusStore.getState().logicView).toBe("both");
    } finally {
      await act(async () => { view("nodes"); });
    }
  });

  it("gives Blocks and Nodes the same edits on the Saci graph and on a new project", async () => {
    const view = useCodeFocusStore.getState().setLogicView;
    const shown = (id: string) => {
      const element = container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if (!element) return null;
      for (let node: HTMLElement | null = element; node; node = node.parentElement) {
        if (node.hidden || node.classList.contains("hidden")) return null;
      }
      return element;
    };
    const node = (type: Parameters<typeof makeGraphNode>[0], id: string, x: number, y: number, params: Record<string, string | number> = {}) => {
      const made = makeGraphNode(type, x, y, id);
      made.params = { ...made.params, ...params };
      return made;
    };
    const runR = node("event_update", "run_r", 0, 0);
    const holdR = node("input_held", "hold_r", 160, 0, { pad: "JOY_1", button: "BUTTON_RIGHT" });
    const moveR = node("sprite_move", "move_r", 320, 0, { target: "saci", dx: 2, dy: 0 });
    const hop = node("event_update", "hop", 0, 240);
    const press = node("input_pressed", "press", 160, 240, { pad: "JOY_1", button: "BUTTON_B" });
    const ground = node("condition_on_ground", "ground", 320, 240, { target: "saci" });
    const jump = node("set_velocity", "jump", 480, 240, { target: "saci", vx: 0, vy: -96 });
    const link = (from: ReturnType<typeof makeGraphNode>, port: string, to: ReturnType<typeof makeGraphNode>, id: string) =>
      makeGraphEdge(from, port, to, "exec", id);
    const saci = {
      nodes: [runR, holdR, moveR, hop, press, ground, jump],
      edges: [
        link(runR, "exec", holdR, "e1"), link(holdR, "exec", moveR, "e2"),
        link(hop, "exec", press, "e5"), link(press, "exec", ground, "e6"), link(ground, "true", jump, "e7"),
      ],
    };
    const start = node("event_start", "start", 40, 80);
    const move = node("sprite_move", "move", 240, 80, { target: "player", dx: 1, dy: 0 });
    const starter = { nodes: [start, move], edges: [makeGraphEdge(start, "exec", move, "exec", "edge_start_move")] };
    const saciScene = buildSceneWithGraph(saci, [buildLogicSpriteEntity("saci", "Saci", saci)]);
    try {
      await act(async () => {
        useEditorStore.setState({
          activeScene: saciScene,
          activeSceneSource: saciScene,
          selectedEntityId: "saci",
          activeTarget: "sms",
        });
        view("blocks");
        await flush();
      });
      expect((shown("block-edit-move_r-dx") as HTMLInputElement | null)?.value).toBe("2");
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const write = async (id: string, value: string) => {
        const input = shown(id) as HTMLInputElement;
        expect(input).toBeTruthy();
        setValue.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
      };
      await act(async () => {
        shown("nodegraph-toggle-palette")!.click();
        await flush();
      });
      expect(shown("nodegraph-add-sprite_move")).toBeTruthy();
      expect(shown("nodegraph-toolbar")).toBeNull();
      await act(async () => {
        shown("nodegraph-toggle-context")!.click();
        await flush();
      });
      expect(shown("behavior-add-platform_movement")).toBeTruthy();
      expect(shown("nodegraph-toolbar")).toBeNull();
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-rule-id=hop]")!.click();
        await flush();
      });
      expect((shown("block-edit-jump-vy") as HTMLInputElement | null)?.value).toBe("-96");
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-rule-id=run_r]")!.click();
        await flush();
      });
      await act(async () => { await write("block-edit-move_r-dx", "5"); });
      expect((shown("block-edit-move_r-dx") as HTMLInputElement).value).toBe("5");
      await act(async () => { view("nodes"); await flush(); });
      const nodeDx = () => container.querySelector<HTMLInputElement>("[data-testid='node-param-move_r-dx']");
      expect(nodeDx()?.value).toBe("5");
      expect(container.querySelector<HTMLInputElement>("[data-testid='node-param-jump-vy']")?.value).toBe("-96");
      await act(async () => {
        setValue.call(nodeDx()!, "6");
        nodeDx()!.dispatchEvent(new Event("input", { bubbles: true }));
        await flush();
      });
      await act(async () => { view("blocks"); await flush(); });
      expect((shown("block-edit-move_r-dx") as HTMLInputElement | null)?.value).toBe("6");
      await act(async () => {
        shown("nodegraph-undo")!.click();
        await flush();
      });
      expect((shown("block-edit-move_r-dx") as HTMLInputElement | null)?.value).toBe("2");

      const blankScene = buildSceneWithGraph(EMPTY_GRAPH, [buildLogicSpriteEntity("player", "Player", EMPTY_GRAPH)]);
      await act(async () => {
        useEditorStore.setState({
          activeScene: blankScene, activeSceneSource: blankScene, selectedEntityId: "player", activeTarget: "megadrive",
        });
        view("blocks");
        await flush();
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>("[data-testid=block-create]")!.click();
        await flush();
      });
      expect(container.querySelector("[data-rule-id]")).toBeTruthy();
      await act(async () => { view("nodes"); await flush(); });
      expect(container.querySelector("[data-testid^='node-card-']")).toBeTruthy();
      expect(container.querySelector("[data-testid='nodegraph-add-sprite_move']")).toBeTruthy();

      const starterScene = buildSceneWithGraph(starter, [buildLogicSpriteEntity("hero", "Hero", starter)]);
      await act(async () => {
        useEditorStore.setState({
          activeScene: starterScene, activeSceneSource: starterScene, selectedEntityId: "hero", activeTarget: "megadrive",
        });
        view("blocks");
        await flush();
      });
      expect(container.querySelector("[data-logic-related='1']")).toBeNull();
      expect(container.querySelector("[data-rule-id=start]")?.textContent).toContain("Ao iniciar");
      expect(container.querySelector("[data-rule-id=start]")?.textContent).not.toContain("A cada quadro");
      expect((shown("block-edit-move-dx") as HTMLInputElement | null)?.value).toBe("1");
      await act(async () => { await write("block-edit-move-dx", "4"); });
      await act(async () => { view("nodes"); await flush(); });
      expect(container.querySelector<HTMLInputElement>("[data-testid='node-param-move-dx']")?.value).toBe("4");
      const smsScene = buildSceneWithGraph(starter, [buildLogicSpriteEntity("courier", "Courier", starter)]);
      await act(async () => {
        useEditorStore.setState({
          activeScene: smsScene, activeSceneSource: smsScene, selectedEntityId: "courier", activeTarget: "sms",
        });
        view("blocks");
        await flush();
      });
      expect(container.querySelector("[data-logic-related='1']")).toBeNull();
      expect(shown("block-unsupported-start")?.textContent).toContain("event_start");
      expect((shown("block-edit-move-dx") as HTMLInputElement | null)?.value).toBe("1");
      await act(async () => { await write("block-edit-move-dx", "3"); });
      await act(async () => { view("nodes"); await flush(); });
      expect(container.querySelector<HTMLInputElement>("[data-testid='node-param-move-dx']")?.value).toBe("3");
    } finally {
      await act(async () => { view("nodes"); });
    }
  });

  it("consumes guided focus only once and keeps equal local IDs scoped to the selected actor", async () => {
    const hero = buildDirectionalMovement("hero");
    const other = buildDirectionalMovement("other");
    other.nodes[5].params.dx = 7;
    const scene = buildSceneWithGraph(hero, [
      buildLogicEntity("hero", "Gêmeo", hero), buildLogicEntity("other", "Gêmeo", other),
    ]);
    const focus = useCodeFocusStore.getState();
    const { activeProjectDir, activeScenePath } = useEditorStore.getState();
    const request = { key: logicSelectionKey(activeProjectDir, activeScenePath, "hero"), nodeId: hero.nodes[5].id };
    const right = () => container.querySelector<HTMLInputElement>(`[data-testid="block-edit-${request.nodeId}-dx"]`);
    try {
      await act(async () => {
        useEditorStore.setState({activeScene: scene, activeSceneSource: scene});
        focus.setLogicView("blocks");
        focus.requestNode(request);
        await flush();
      });
      expect(right()?.value).toBe("2");
      expect(useCodeFocusStore.getState().requestedNode).toBeNull();
      await act(async () => {
        const selector = container.querySelector<HTMLSelectElement>("[data-testid=block-entity-switch]")!;
        selector.focus();
        selector.value = "other";
        selector.dispatchEvent(new Event("change", {bubbles:true}));
        await flush();
      });
      expect(useEditorStore.getState().selectedEntityId).toBe("other");
      expect(document.activeElement).toBe(container.querySelector("[data-testid=block-entity-switch]"));
      await act(async () => { focus.requestNode(request); await flush(); });
      expect(right()).toBeNull();
      await act(async () => {
        container.querySelector<HTMLButtonElement>(`[data-rule-id="${other.nodes[3].id}"]`)!.click();
        await flush();
      });
      expect(right()?.value).toBe("7");
    } finally {
      await act(async () => { focus.requestNode(null); focus.setLogicView("nodes"); });
    }
  });

  it("UX09 previews the real contact nodes and blocks unsupported models without replacing the graph", async () => {
    const scene = buildSceneWithGraph(EMPTY_GRAPH, [
      buildLogicEntity("hero", "Hero", EMPTY_GRAPH),
      buildLogicEntity("sentinel", "Sentinela", EMPTY_GRAPH),
    ]);
    await act(async () => {
      useEditorStore.setState({ activeScene: scene, activeSceneSource: scene, activeTarget: "sms" });
      await flush();
      await flush();
    });
    const button = (id: string) => container.querySelector<HTMLButtonElement>(`[data-testid='nodegraph-template-${id}']`)!;
    expect(button("enemy_logic").disabled).toBe(true);
    expect(button("timer_event").title).toContain("Master System");
    expect(button("camera_rig").title).toContain("paralaxe");
    expect(button("player_controller").disabled).toBe(false);
    expect(container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-open-composer']")?.getAttribute("aria-disabled")).toBe("true");
    const preview = container.querySelector("[data-testid='nodegraph-preview-enemy_logic']")!;
    expect(preview.textContent).toContain("hero");
    expect(preview.textContent).toContain("sentinel");
    expect(preview.textContent).toContain("Objetos se encostam?");
    expect(preview.querySelectorAll("li")).toHaveLength(5);
    await act(async () => { button("enemy_logic").click(); await flush(); });
    expect(container.querySelectorAll("[data-testid^='node-card-']")).toHaveLength(0);
    await act(async () => { useEditorStore.setState({ activeTarget: "megadrive" }); await flush(); });
    expect(button("enemy_logic").disabled).toBe(false);
    await act(async () => { button("enemy_logic").click(); await flush(); });
    expect(container.querySelectorAll("[data-testid^='node-card-']")).toHaveLength(5);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 680)); });
    const raw = useEditorStore.getState().activeScene?.entities[0].components.logic?.graph;
    const saved = (typeof raw === "string" ? JSON.parse(raw) : raw) as NodeGraph;
    const id = (type: string) => saved.nodes.find(node => node.type === type)?.id;
    expect(saved.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromNode: id("event_update"), toNode: id("condition_overlap") }),
      expect.objectContaining({ fromNode: id("condition_overlap"), fromPort: "true", toNode: id("action_sound") }),
    ]));
    await act(async () => { useEditorStore.setState({ activeTarget: "sms" }); await flush(); });
    const append = container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-append-template-enemy_logic']");
    expect(append?.disabled).toBe(true);
  });

  it("N01 keeps the original graph when an imported action is unknown", async () => {
    const scene = buildSceneWithGraph(GRAPH_FIXTURE);
    const raw = JSON.stringify({ ...GRAPH_FIXTURE, nodes: [
      ...GRAPH_FIXTURE.nodes, { id: "future_action", type: "action_from_future" },
    ] });
    scene.entities[0].components.logic!.graph = raw;
    await act(async () => {
      useEditorStore.setState({ activeScene: scene, activeSceneSource: scene });
      await flush();
    });
    expect(container.querySelector("[data-testid='nodegraph-read-issue']")?.textContent).toContain("future_action");
    const button = container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-append-template-player_controller']")!;
    expect(button.disabled).toBe(true);
    await act(async () => { button.click(); await new Promise(resolve => setTimeout(resolve, 680)); });
    expect(useEditorStore.getState().activeScene?.entities[0].components.logic?.graph).toBe(raw);
  });

  it("N01 keeps imported rules visible and navigates to an unsupported node", async () => {
    await act(async () => { useEditorStore.setState({ activeTarget: "sms" }); await flush(); });
    const issue = container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-issue-entry_node']")!;
    expect(issue.parentElement?.textContent).toContain("Master System");
    expect(container.querySelector("[data-testid='node-translation-entry_node']")?.textContent).toContain("Ao iniciar");
    await act(async () => { issue.click(); await flush(); });
    await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
    expect(document.activeElement).toBe(container.querySelector("[data-testid='node-heading-entry_node']"));
    expect(container.querySelector("[data-testid='node-card-entry_node']")?.getAttribute("data-selected")).toBe("true");
    const cards = Array.from(container.querySelectorAll<HTMLElement>("[data-testid^='node-card-']"));
    expect(cards.map(card => card.dataset.testid).sort()).toEqual(GRAPH_FIXTURE.nodes.map(node => `node-card-${node.id}`).sort());
  });

  it("N01 previews and saves a directional control for the selected SMS actor", async () => {
    const scene = buildSceneWithGraph(EMPTY_GRAPH, [buildLogicEntity("hero", "Hero", EMPTY_GRAPH)]);
    await act(async () => {
      useEditorStore.setState({ activeScene: scene, activeSceneSource: scene, activeTarget: "sms" });
      await flush();
      await flush();
    });
    const button = container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-template-player_controller']")!;
    expect(button.disabled).toBe(false);
    expect(container.querySelectorAll("[data-testid='nodegraph-preview-player_controller'] li")).toHaveLength(6);
    await act(async () => { button.click(); await flush(); });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 680)); });
    const raw = useEditorStore.getState().activeScene?.entities[0].components.logic?.graph;
    const saved = (typeof raw === "string" ? JSON.parse(raw) : raw) as NodeGraph;
    expect(saved.nodes.map(n => n.type)).toEqual(["event_update", "input_held", "sprite_move", "event_update", "input_held", "sprite_move"]);
    expect(saved.nodes.filter(n => n.type === "input_held").map(n => n.params.button)).toEqual(["BUTTON_LEFT", "BUTTON_RIGHT"]);
    expect(saved.nodes.filter(n => n.type === "sprite_move").map(n => n.params)).toEqual([
      { target: "hero", dx: -2, dy: 0 }, { target: "hero", dx: 2, dy: 0 },
    ]);
    expect(saved.edges).toHaveLength(4);
  });

  it("UX10 moves the focused node using arrows and restores its coordinates in one undo", async () => {
    const search = container.querySelector<HTMLInputElement>('input[placeholder="Buscar nó..."]')!;
    expect(search.getAttribute("aria-label")).toBe("Buscar nó no catálogo");
    const heading = container.querySelector<HTMLButtonElement>("[data-testid='node-heading-entry_node']")!;
    const point = (id: string) => {
      const { x, y } = container.querySelector<HTMLElement>(`[data-testid='node-card-${id}']`)!.dataset;
      return [Number(x), Number(y)];
    };
    const start = point("entry_node");
    const other = point("move_node");
    heading.focus();
    const send = (key: string, shiftKey = false) => act(() => {
      heading.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, shiftKey, cancelable: true }));
    });
    send("ArrowRight");
    send("ArrowUp", true);
    expect(point("entry_node")).toEqual([start[0] + 1, start[1] - 8]);
    expect(point("move_node")).toEqual(other);
    expect(document.activeElement).toBe(heading);
    act(() => container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-undo']")!.click());
    expect(point("entry_node")).toEqual(start);
  });

  it("UX09 preserves imported references on Delete and Backspace while editable nodes remain removable", async () => {
    const graph: NodeGraph = {
      nodes: GRAPH_FIXTURE.nodes.slice(0, 2).map((node, i) => i ? node :
        { ...node, params: { ...node.params, read_only: "true", source_path: "src/player.c" } }),
      edges: [],
    };
    const scene = buildSceneWithGraph(graph);
    await act(async () => {
      useEditorStore.setState({ activeScene: scene, activeSceneSource: scene });
      await flush();
      await flush();
    });
    const heading = (i: number) => container.querySelector<HTMLButtonElement>(`[data-testid='node-heading-${graph.nodes[i].id}']`);
    for (const i of [0, 1]) {
      await act(async () => { heading(i)!.click(); await flush(); });
      expect(heading(i)?.getAttribute("aria-pressed")).toBe("true");
      for (const key of ["Delete", "Backspace"]) {
        await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key })); await flush(); });
        expect(heading(0)).toBeTruthy();
      }
    }
    expect(heading(1)).toBeNull();
  });

  it("renders overview/minimap context and focuses the entry node without mutating saved positions", async () => {
    const canvas = container.querySelector("[data-testid='nodegraph-canvas']") as HTMLDivElement | null;
    if (!canvas) {
      throw new Error("NodeGraph canvas not found");
    }

    Object.defineProperty(canvas, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        toJSON: () => ({}),
      }),
    });

    const entryCard = container.querySelector("[data-testid='node-card-entry_node']") as HTMLDivElement | null;
    expect(entryCard?.style.left).toBe("1200px");
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain("Hero");
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain("Soltos");
    expect(container.querySelector("[data-testid='nodegraph-minimap']")).toBeInstanceOf(HTMLDivElement);

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-focus-entry']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    expect(entryCard?.style.left).not.toBe("1200px");
    expect(useEditorStore.getState().activeScene?.entities[0].components.logic?.graph).toBe(
      serializeNodeGraph(GRAPH_FIXTURE)
    );
  });

  it("keeps the minus sign while typing sprite_move.dy and commits -2 as one undo", async () => {
    const field = () => container.querySelector("[data-testid='node-param-move_node-dy']") as HTMLInputElement;
    const set = (value: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    };
    expect(field().value).toBe("0");
    const rules = container.querySelector("[data-testid='rule-edit-move_node-dy']") as HTMLInputElement | null;
    expect(rules?.value).toBe("0");
    await act(async () => {
      set("-");
      await flush();
    });
    expect(field().value).toBe("-");
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(field().value).toBe("-");
    await act(async () => {
      set("-2");
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(field().value).toBe("-2");
    const readDy = () => {
      const raw = useEditorStore.getState().activeScene?.entities.find((entity) => entity.entity_id === "hero")?.components.logic?.graph;
      const saved = (typeof raw === "string" ? JSON.parse(raw) : raw) as NodeGraph;
      return saved.nodes.find((node) => node.id === "move_node")?.params.dy;
    };
    expect(readDy()).toBe(-2);
    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-undo']") as HTMLButtonElement).click();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(readDy()).toBe(0);
    expect(field().value).toBe("0");
  });

  it("keeps the minimap in the main toolbar, collapsible and remembered across visits", async () => {
    const toggle = () => container.querySelector("[data-testid='nodegraph-toggle-minimap']") as HTMLButtonElement;
    expect(toggle().closest("[data-testid='nodegraph-visual-tools']")).toBeNull();
    const startedOpen = toggle().getAttribute("aria-expanded") === "true";
    await act(async () => { toggle().click(); await flush(); });
    expect(toggle().getAttribute("aria-expanded")).toBe(String(!startedOpen));
    expect(window.localStorage.getItem("rds.nodegraph.minimap")).toBe(startedOpen ? "closed" : "open");
    if (!startedOpen) {
      await act(async () => { (container.querySelector("[data-testid='nodegraph-minimap-close']") as HTMLButtonElement).click(); await flush(); });
      expect(window.localStorage.getItem("rds.nodegraph.minimap")).toBe("closed");
    }
    await act(async () => { root.unmount(); await flush(); });
    root = createRoot(container);
    await act(async () => { root.render(<NodeGraphEditor />); await flush(); await flush(); });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    window.localStorage.removeItem("rds.nodegraph.minimap");
  });

  it("offers sound choice and Ouvir/Parar on the node card; music states its limitation", async () => {
    const graph: NodeGraph = { nodes: [
      { id: "jump_sound", type: "action_sound", label: "Som do pulo", x: 40, y: 40, params: { sfx: "jump" },
        inputs: [{ id: "exec", label: ">", kind: "exec" }], outputs: [{ id: "exec", label: ">", kind: "exec" }] },
      { id: "bgm", type: "action_music", label: "Música", x: 40, y: 320, params: { track: "stage" },
        inputs: [{ id: "exec", label: ">", kind: "exec" }], outputs: [{ id: "exec", label: ">", kind: "exec" }] },
    ], edges: [] } as unknown as NodeGraph;
    const hero = buildLogicEntity("hero", "Hero", graph);
    hero.components.audio = { sfx: { jump: "assets/sfx/jump.wav", victory: "assets/sfx/victory.wav" } } as never;
    const started: string[] = [];
    class FakeContext {
      destination = {};
      close = vi.fn(async () => undefined);
      decodeAudioData = vi.fn(async () => ({ duration: 0.42 }));
      createBufferSource() { return { buffer: null, connect() {}, onended: null, start: () => started.push("start") }; }
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeContext });
    await act(async () => {
      useEditorStore.setState({ activeScene: buildSceneWithGraph(graph, [hero]), activeSceneSource: buildSceneWithGraph(graph, [hero]) });
      await flush(); await flush();
    });
    const select = container.querySelector("[data-testid='node-sound-jump_sound-select']") as HTMLSelectElement;
    expect(select.value).toBe("jump");
    const button = () => container.querySelector("[data-testid='node-sound-jump_sound-preview']") as HTMLButtonElement;
    await act(async () => { button().click(); await flush(); await flush(); });
    expect(started).toEqual(["start"]);
    expect(button().textContent).toBe("Parar");
    expect(container.querySelector("[data-testid='node-sound-jump_sound-state']")?.textContent).toContain("Tocando jump");
    await act(async () => { button().click(); await flush(); });
    expect(button().textContent).toBe("Ouvir");
    await act(async () => {
      select.value = "victory";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect((container.querySelector("[data-testid='node-sound-jump_sound-select']") as HTMLSelectElement).value).toBe("victory");
    const raw = useEditorStore.getState().activeScene?.entities.find((e) => e.entity_id === "hero")?.components.logic?.graph;
    const saved = (typeof raw === "string" ? JSON.parse(raw) : raw) as NodeGraph;
    expect(saved.nodes.find((n) => n.id === "jump_sound")?.params.sfx).toBe("victory");
    expect(container.querySelector("[data-testid='node-music-preview-bgm']")?.textContent).toContain("indisponível");
    Reflect.deleteProperty(window, "AudioContext");
  });

  it("general entry lists each object's behavior state and opens the chosen object", async () => {
    const camera = { entity_id: "main_camera", display_name: "Main Camera", prefab: null, transform: { x: 0, y: 0 }, components: { camera: { follow_entity: "hero" } } } as unknown as Entity;
    const rock = { entity_id: "rock", display_name: "Pedra", prefab: null, transform: { x: 0, y: 0 }, components: {} } as unknown as Entity;
    const ext = { entity_id: "enemy", display_name: "Inimigo", prefab: null, transform: { x: 0, y: 0 }, components: { logic: { graph_ref: "graphs/enemy.json" } } } as unknown as Entity;
    const scene = buildSceneWithGraph(GRAPH_FIXTURE, [buildLogicEntity("hero", "Hero", GRAPH_FIXTURE), camera, rock, ext]);
    await act(async () => { useEditorStore.setState({ selectedEntityId: null, activeScene: scene, activeSceneSource: scene }); await flush(); });
    const text = (id: string) => container.querySelector(`[data-testid='nodegraph-object-${id}']`)?.textContent ?? "";
    expect(text("hero")).toContain(`${GRAPH_FIXTURE.nodes.length} nós`);
    expect(text("main_camera")).toContain("câmera por configuração");
    expect(text("rock")).toContain("sem comportamento · criar");
    expect(text("enemy")).toContain("graphs/enemy.json");
    await act(async () => { (container.querySelector("[data-testid='nodegraph-object-hero']") as HTMLButtonElement).click(); await flush(); });
    expect(useEditorStore.getState().selectedEntityId).toBe("hero");
  });

  it("docks the logic context outside the draggable canvas", () => {
    const canvas = container.querySelector("[data-testid='nodegraph-canvas']");
    const overview = container.querySelector("[data-testid='nodegraph-overview']");
    const contextRail = container.querySelector("[data-testid='nodegraph-context-rail']");

    expect(canvas).toBeInstanceOf(HTMLDivElement);
    expect(overview).toBeInstanceOf(HTMLDivElement);
    expect(contextRail).toBeInstanceOf(HTMLElement);
    expect(overview?.closest("[data-testid='nodegraph-canvas']")).toBeNull();
    expect(overview?.closest("[data-testid='nodegraph-context-rail']")).toBe(contextRail);
    expect(contextRail?.textContent).toContain("Comportamentos do objeto");
  });

  it("zooms and pans the canvas without losing the selected node or edge hover state", async () => {
    const canvas = container.querySelector("[data-testid='nodegraph-canvas']") as HTMLDivElement | null;
    if (!canvas) {
      throw new Error("NodeGraph canvas not found");
    }

    Object.defineProperty(canvas, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        toJSON: () => ({}),
      }),
    });

    await act(async () => {
      (container.querySelector("[data-testid='node-card-entry_node']") as HTMLElement).dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, clientX: 1210, clientY: 730 })
      );
      await flush();
    });

    expect(container.querySelector("[data-testid='node-card-entry_node']")?.getAttribute("data-selected")).toBe(
      "true"
    );

    await act(async () => {
      canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: 320, clientY: 220, deltaY: -120 }));
      await flush();
    });

    expect(Number(canvas.dataset.zoom)).toBeGreaterThan(1);
    expect(container.querySelector("[data-testid='node-card-entry_node']")?.getAttribute("data-selected")).toBe(
      "true"
    );

    const beforeLeft = Number.parseFloat(
      (container.querySelector("[data-testid='node-card-entry_node']") as HTMLDivElement).style.left
    );

    await act(async () => {
      canvas.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 1, clientX: 240, clientY: 180 }));
      canvas.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 4, clientX: 300, clientY: 220 }));
      canvas.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 1 }));
      await flush();
    });

    const afterLeft = Number.parseFloat(
      (container.querySelector("[data-testid='node-card-entry_node']") as HTMLDivElement).style.left
    );
    expect(afterLeft).toBeGreaterThan(beforeLeft);
    expect(container.querySelector("[data-testid='node-card-entry_node']")?.getAttribute("data-selected")).toBe(
      "true"
    );

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " }));
      await flush();
      canvas.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientX: 260, clientY: 180 }));
      canvas.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, clientX: 312, clientY: 210 }));
      canvas.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      window.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, code: "Space", key: " " }));
      await flush();
    });

    const afterSpacePanLeft = Number.parseFloat(
      (container.querySelector("[data-testid='node-card-entry_node']") as HTMLDivElement).style.left
    );
    expect(afterSpacePanLeft).toBeGreaterThan(afterLeft);
    expect(container.querySelector("[data-testid='node-card-entry_node']")?.getAttribute("data-selected")).toBe(
      "true"
    );

    const edge = container.querySelector("[data-testid='nodegraph-edge-edge_1']") as SVGPathElement | null;
    expect(edge).toBeInstanceOf(SVGPathElement);

    await act(async () => {
      edge!.dispatchEvent(new MouseEvent("pointerenter", { bubbles: true }));
      await flush();
    });

    expect(edge?.getAttribute("data-hovered")).toBe("true");
  });

  it("keeps a visible Scene bridge for the selected logic entity", async () => {
    const bridge = container.querySelector("[data-testid='nodegraph-scene-bridge']");
    expect(bridge?.textContent).toContain("Hero");
    expect(bridge?.textContent).toContain("Logic -> Scene");

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-bridge-back-scene']") as HTMLButtonElement).click();
      await flush();
    });

    const state = useEditorStore.getState();
    expect(state.activeWorkspace).toBe("scene");
    expect(state.activeViewportTab).toBe("scene");
    expect(state.selectedEntityId).toBe("hero");
  });

  it("toggles execution inspection with simulated trace, diagnostics and reachable node highlights", async () => {
    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(VALID_EXEC_GRAPH, [VALID_EXEC_ENTITY]),
        activeSceneSource: buildSceneWithGraph(VALID_EXEC_GRAPH, [VALID_EXEC_ENTITY]),
        selectedEntityId: "hero",
      });
      await flush();
      await flush();
    });
    for (let attempt = 0; attempt < 5 && !container.querySelector("[data-testid='node-card-entry']"); attempt += 1) {
      await act(async () => {
        await flush();
      });
    }
    expect(container.querySelector("[data-testid='node-card-entry']")).toBeInstanceOf(HTMLDivElement);

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-inspect-execution-toggle']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const inspector = container.querySelector("[data-testid='nodegraph-execution-inspector']");
    expect(inspector).toBeInstanceOf(HTMLDivElement);
    expect(inspector?.textContent).toContain("Local trace");
    expect(inspector?.textContent).toContain("simulado / nao instrumentado");
    expect(inspector?.textContent).toContain("Experimental");
    expect(inspector?.textContent).toContain("input event");
    expect(inspector?.textContent).toContain("condition");
    expect(inspector?.textContent).toContain("action");
    expect(inspector?.textContent).toContain("output");
    expect(inspector?.textContent).toContain("Diagnostics");

    // Runtime mapping explicito: nao suportado, com motivo (sem source mapping).
    const runtimeMapping = container.querySelector("[data-testid='nodegraph-runtime-mapping']");
    expect(runtimeMapping?.textContent).toContain("nao suportado");
    expect(runtimeMapping?.textContent).toContain("source mapping");

    // A UI nunca pode alegar execucao real/runtime observado para o trace local.
    const inspectorText = (inspector?.textContent ?? "").toLowerCase();
    expect(inspectorText).not.toContain("observad");
    expect(inspectorText).not.toContain("execucao real");
    expect(inspectorText).not.toContain("runtime evidence");
    expect(container.querySelector("[data-testid='node-card-entry']")?.getAttribute("data-execution-reachable")).toBe(
      "true"
    );
    expect(
      container.querySelector("[data-testid='node-card-attack_anim']")?.getAttribute("data-execution-reachable")
    ).toBe("true");
    expect(container.querySelector("[data-testid='nodegraph-overview'] [data-testid='nodegraph-execution-inspector']")).toBe(
      inspector
    );
    expect(useEditorStore.getState().consoleEntries.some((entry) => entry.message.includes("[NodeGraph Diagnostics]"))).toBe(
      true
    );
  });

  it("blocks local execution with structured errors when the graph is invalid", async () => {
    const cycleGraph: NodeGraph = {
      nodes: [
        { ...VALID_EXEC_GRAPH.nodes[1], id: "a", label: "A", x: 100, y: 100 },
        { ...VALID_EXEC_GRAPH.nodes[1], id: "b", label: "B", x: 380, y: 100 },
      ],
      edges: [
        { id: "e1", fromNode: "a", fromPort: "exec", toNode: "b", toPort: "exec" },
        { id: "e2", fromNode: "b", fromPort: "exec", toNode: "a", toPort: "exec" },
      ],
    };
    const cycleEntity = buildLogicSpriteEntity("hero", "Hero", cycleGraph, {
      animations: {
        fireball: { frames: [0, 1], fps: 12, loop: false },
      },
    });
    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(cycleGraph, [cycleEntity]),
        activeSceneSource: buildSceneWithGraph(cycleGraph, [cycleEntity]),
        selectedEntityId: "hero",
      });
      await flush();
      await flush();
    });
    for (let attempt = 0; attempt < 5 && !container.querySelector("[data-testid='node-card-a']"); attempt += 1) {
      await act(async () => {
        await flush();
      });
    }

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-inspect-execution-toggle']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const blocked = container.querySelector("[data-testid='nodegraph-execution-blocked']");
    expect(blocked).toBeInstanceOf(HTMLOListElement);
    expect(blocked?.textContent).toContain("Execucao local bloqueada");
    expect(blocked?.textContent).toContain("exec_cycle");
  });

  it("shows a guided empty state and hydrates a quick action without changing the graph schema", async () => {
    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(EMPTY_GRAPH),
        activeSceneSource: buildSceneWithGraph(EMPTY_GRAPH),
      });
      await flush();
      await flush();
    });

    expect(container.querySelector("[data-testid='nodegraph-empty-overlay']")).toBeInstanceOf(HTMLDivElement);
    expect(container.querySelector("[data-testid='nodegraph-empty-target-hint']")?.textContent).toContain("Hero");
    expect(container.textContent).toContain("Criar Player Controller Basico");

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-template-player_controller']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const nodeCards = container.querySelectorAll("[data-testid^='node-card-']");
    expect(nodeCards.length).toBe(3);
    expect(container.querySelector("[data-testid='nodegraph-guided-commentary']")?.textContent).toContain(
      "Player Controller Basico"
    );
    expect(container.querySelector("[data-testid='nodegraph-guided-commentary']")?.textContent).toContain(
      "Fluxo conservador"
    );
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain("3 nos");
    expect(useEditorStore.getState().activeScene?.entities[0].components.logic?.graph).toBe(
      serializeNodeGraph(EMPTY_GRAPH)
    );
  });

  it("hydrates graph from graph_ref via resolve_scene_prefabs and exposes imported origin", async () => {
    const sourceScene = buildSceneWithGraph(EMPTY_GRAPH, [
      {
        entity_id: "hero",
        display_name: "Hero",
        prefab: null,
        transform: { x: 16, y: 24 },
        components: {
          logic: {
            graph_ref: "graphs/sgdk_import_hero.json",
            graph_origin: "imported_ref",
          },
        },
      },
    ]);
    const resolvedScene = buildSceneWithGraph(GRAPH_FIXTURE, [
      {
        entity_id: "hero",
        display_name: "Hero",
        prefab: null,
        transform: { x: 16, y: 24 },
        components: {
          logic: {
            graph: serializeNodeGraph(GRAPH_FIXTURE),
            graph_ref: "graphs/sgdk_import_hero.json",
            graph_origin: "imported_ref",
          },
        },
      },
    ]);
    mocks.resolveScenePrefabs.mockResolvedValue({
      ok: true,
      error: "",
      scene_json: JSON.stringify(resolvedScene),
    });

    await act(async () => {
      useEditorStore.setState({
        activeScene: sourceScene,
        activeSceneSource: sourceScene,
      });
      await flush();
      await flush();
    });

    expect(mocks.resolveScenePrefabs).toHaveBeenCalled();
    expect(container.querySelector("[data-testid='node-card-entry_node']")).toBeInstanceOf(HTMLDivElement);
    expect(container.textContent).toContain("Origem do grafo: importado de arquivo");
  });

  it("lets an empty external graph receive its first nodes but protects a broken reference", async () => {
    const hero: Entity = {
      entity_id: "hero", display_name: "Hero", prefab: null, transform: { x: 16, y: 24 },
      components: { logic: { graph_ref: "hero.json", graph_origin: "user_edited_ref" } },
    };
    const openReference = async (graph: string) => {
      const source = buildSceneWithGraph(EMPTY_GRAPH, [hero]);
      const resolved = buildSceneWithGraph(EMPTY_GRAPH, [
        { ...hero, components: { logic: { ...hero.components.logic, graph } } },
      ]);
      mocks.resolveScenePrefabs.mockResolvedValue({ ok: true, scene_json: JSON.stringify(resolved) });
      await act(async () => {
        useEditorStore.setState({ activeScene: source, activeSceneSource: source, selectedEntityId: "hero" });
        await flush();
      });
      return container.querySelector<HTMLButtonElement>("[data-testid='nodegraph-template-player_controller']")!;
    };

    expect((await openReference("{")).disabled).toBe(true);
    expect((await openReference('{"nodes":[{}],"edges":[]}')).disabled).toBe(true);
    const insert = await openReference(serializeNodeGraph(EMPTY_GRAPH));
    expect(insert.disabled).toBe(false);
    expect(container.querySelector("[data-testid='nodegraph-scope']")?.getAttribute("data-scope")).toBe("shared_file");
    await act(async () => { insert.click(); await flush(); });
    expect(container.querySelectorAll("[data-testid^='node-card-']")).toHaveLength(3);
  });

  it("does not let a graph_ref re-hydration overwrite unsaved local edits", async () => {
    const heroSource: Entity = {
      entity_id: "hero",
      display_name: "Hero",
      prefab: null,
      transform: { x: 16, y: 24 },
      components: { logic: { graph_ref: "graphs/hero.json", graph_origin: "imported_ref" } },
    };
    const sourceScene = buildSceneWithGraph(EMPTY_GRAPH, [heroSource]);
    const resolvedScene = buildSceneWithGraph(GRAPH_FIXTURE, [
      {
        ...heroSource,
        components: {
          logic: { graph: serializeNodeGraph(GRAPH_FIXTURE), graph_ref: "graphs/hero.json", graph_origin: "imported_ref" },
        },
      },
    ]);
    mocks.resolveScenePrefabs.mockResolvedValue({ ok: true, error: "", scene_json: JSON.stringify(resolvedScene) });
    await act(async () => {
      useEditorStore.setState({ activeScene: sourceScene, activeSceneSource: sourceScene, selectedEntityId: "hero" });
      await flush();
      await flush();
    });
    const countCards = () => container.querySelectorAll("[data-testid^='node-card-']").length;
    const hydratedCount = countCards();
    expect(hydratedCount).toBeGreaterThan(0);

    // Local edit, then another panel replaces the scene source before the 600ms autosave.
    const paletteButton = Array.from(container.querySelectorAll("button")).find(
      (button) => !button.disabled && button.querySelector("span.truncate")?.textContent === "Ao Iniciar"
    );
    expect(paletteButton).toBeInstanceOf(HTMLButtonElement);
    await act(async () => {
      paletteButton!.click();
      await flush();
    });
    expect(countCards()).toBe(hydratedCount + 1);
    await act(async () => {
      useEditorStore.setState({ activeSceneSource: structuredClone(sourceScene) });
      await flush();
      await flush();
    });
    expect(countCards()).toBe(hydratedCount + 1);
  });

  it("adds an entry node from the overview when the graph has no event node yet", async () => {
    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(GRAPH_WITHOUT_ENTRY),
        activeSceneSource: buildSceneWithGraph(GRAPH_WITHOUT_ENTRY),
      });
      await flush();
      await flush();
    });

    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain(
      "Grafo sem evento de entrada"
    );

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-add-entry']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    expect(container.querySelectorAll("[data-testid^='node-card-']")).toHaveLength(3);
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain("Eventos:");
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).not.toContain(
      "Grafo sem evento de entrada"
    );
  });

  it("focuses the first disconnected node from the overview helper", async () => {
    const canvas = container.querySelector("[data-testid='nodegraph-canvas']") as HTMLDivElement | null;
    if (!canvas) {
      throw new Error("NodeGraph canvas not found");
    }

    Object.defineProperty(canvas, "getBoundingClientRect", {
      configurable: true,
      value: () => ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
        toJSON: () => ({}),
      }),
    });

    const freeNodeCard = container.querySelector("[data-testid='node-card-free_node']") as HTMLDivElement | null;
    expect(freeNodeCard?.style.left).toBe("1840px");

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-focus-disconnected']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    expect(freeNodeCard?.style.left).not.toBe("1840px");
  });

  it("applies the player controller quick action using the selected entity as target", async () => {
    await act(async () => {
      useEditorStore.setState({
        selectedEntityId: "runner_main",
        activeScene: buildSceneWithGraph(EMPTY_GRAPH, [
          buildLogicEntity("runner_main", "Runner Main", EMPTY_GRAPH),
        ]),
        activeSceneSource: buildSceneWithGraph(EMPTY_GRAPH, [
          buildLogicEntity("runner_main", "Runner Main", EMPTY_GRAPH),
        ]),
      });
      await flush();
      await flush();
    });

    expect(container.querySelector("[data-testid='nodegraph-empty-target-hint']")?.textContent).toContain(
      "Runner Main"
    );

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-template-player_controller']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const nodeCardTexts = Array.from(container.querySelectorAll("[data-testid^='node-card-']")).map(
      (element) => element.textContent ?? ""
    );

    expect(nodeCardTexts.some((text) => text.includes("runner_main"))).toBe(true);
  });

  it("creates a no-code mini platformer graph for the selected player", async () => {
    await act(async () => {
      useEditorStore.setState({
        selectedEntityId: "player",
        activeScene: buildSceneWithGraph(EMPTY_GRAPH, [
          buildLogicEntity("player", "Player", EMPTY_GRAPH),
        ]),
        activeSceneSource: buildSceneWithGraph(EMPTY_GRAPH, [
          buildLogicEntity("player", "Player", EMPTY_GRAPH),
        ]),
      });
      await flush();
      await flush();
    });

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-template-mini_platformer']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const text = container.textContent ?? "";
    expect(container.querySelectorAll("[data-testid^='node-card-']").length).toBeGreaterThanOrEqual(20);
    expect(text).toContain("Mini Platformer No-Code");
    const buttonValues = Array.from(
      container.querySelectorAll<HTMLSelectElement>("select[data-testid^='node-param-'][data-testid$='-button']")
    ).map((select) => select.value);
    expect(buttonValues).toEqual(expect.arrayContaining(["BUTTON_RIGHT", "BUTTON_A"]));
    expect(text).toContain("Enquanto segurar Direcional → (tecla Seta →)");
    expect(text).toContain("Ao apertar Botao A (tecla Z)");
    expect(text).toContain("jump");
    expect(text).toContain("Câmera segue (legado)");
    expect(text).toContain("Objetos se encostam?");
    expect(text).toContain("player");
  });

  it("uses another scene entity as overlap counterpart for the enemy quick action", async () => {
    const entities = [
      buildLogicEntity("hero_player", "Hero Player", EMPTY_GRAPH),
      buildLogicEntity("sentinel_enemy", "Sentinel Enemy", EMPTY_GRAPH),
    ];

    await act(async () => {
      useEditorStore.setState({
        selectedEntityId: "sentinel_enemy",
        activeScene: buildSceneWithGraph(EMPTY_GRAPH, entities),
        activeSceneSource: buildSceneWithGraph(EMPTY_GRAPH, entities),
      });
      await flush();
      await flush();
    });

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-template-enemy_logic']") as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    const nodeCardTexts = Array.from(container.querySelectorAll("[data-testid^='node-card-']")).map(
      (element) => element.textContent ?? ""
    );

    expect(nodeCardTexts.some((text) => text.includes("hero_player"))).toBe(true);
    expect(nodeCardTexts.some((text) => text.includes("sentinel_enemy"))).toBe(true);
  });

  it("navigates from a selected node target back to the matching scene entity", async () => {
    const playerEntity: Entity = {
      entity_id: "player",
      display_name: "Player",
      prefab: null,
      transform: { x: 80, y: 48 },
      components: {
        sprite: {
          asset: "assets/sprites/player.png",
          frame_width: 16,
          frame_height: 16,
          palette_slot: 0,
          animations: {},
        },
      },
    };

    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(GRAPH_FIXTURE, [
          buildLogicEntity("hero", "Hero", GRAPH_FIXTURE),
          playerEntity,
        ]),
        activeSceneSource: buildSceneWithGraph(GRAPH_FIXTURE, [
          buildLogicEntity("hero", "Hero", GRAPH_FIXTURE),
          playerEntity,
        ]),
        selectedEntityId: "hero",
        activeViewportTab: "logic",
      });
      await flush();
      await flush();
    });

    const moveNodeCard = container.querySelector("[data-testid='node-card-move_node']");
    if (!(moveNodeCard instanceof HTMLDivElement)) {
      throw new Error("Move node card not found");
    }

    await act(async () => {
      moveNodeCard.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, clientX: 12, clientY: 12 })
      );
      await flush();
    });

    const targetButton = container.querySelector(
      "[data-testid='nodegraph-focus-node-target']"
    ) as HTMLButtonElement | null;

    expect(targetButton?.disabled).toBe(false);

    await act(async () => {
      targetButton?.click();
      await flush();
    });

    expect(useEditorStore.getState().selectedEntityId).toBe("player");
    expect(useEditorStore.getState().activeViewportTab).toBe("scene");
  });

  it("surfaces multiple source paths and opens the requested real source", async () => {
    const sourceRichEntity: Entity = {
      entity_id: "hero",
      display_name: "Hero",
      prefab: null,
      transform: { x: 16, y: 24 },
      components: {
        logic: {
          graph: serializeNodeGraph(GRAPH_FIXTURE),
          imported_semantics: {
            source: "sgdk_phase_d",
            entity_role: "player_avatar",
            confidence: "medium",
            role_reason: "driver principal",
            driver_functions: ["hero_tick", "hero_anim"],
            source_paths: ["src/hero.c", "src/player_shared.c"],
            audit_flags: ["primary_sprite"],
          },
          external_source_refs: ["src/player_shared.c", "src/hero_debug.c"],
        },
      },
    };

    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(GRAPH_FIXTURE, [sourceRichEntity]),
        activeSceneSource: buildSceneWithGraph(GRAPH_FIXTURE, [sourceRichEntity]),
        selectedEntityId: "hero",
      });
      await flush();
      await flush();
    });

    expect(container.textContent).toContain("Drivers:");
    expect(container.querySelector("[data-testid='nodegraph-open-primary-source']")).toBeTruthy();
    expect(container.querySelector("[data-testid='nodegraph-open-source-1']")).toBeTruthy();
    expect(container.querySelector("[data-testid='nodegraph-open-source-2']")).toBeTruthy();

    await act(async () => {
      (container.querySelector("[data-testid='nodegraph-open-source-2']") as HTMLButtonElement).click();
      await flush();
    });

    expect(mocks.openProjectSourcePath).toHaveBeenCalledWith(
      "F:/Projects/RetroDevStudio/tests/fixtures/projects/megadrive_dummy",
      "src/hero_debug.c"
    );
  });

  it("shows SGDK import badges, source mapping and filterable gap details for imported graphs", async () => {
    const importedGraph: NodeGraph = {
      nodes: [
        {
          id: "idle",
          type: "fsm_state",
          label: "Idle",
          x: 120,
          y: 80,
          inputs: [],
          outputs: [{ id: "exec", label: ">", kind: "exec" }],
          params: {
            state_name: "idle",
            import_status: "converted",
            source_file: "src/player.c",
            source_line: 42,
          },
        },
        {
          id: "idle_to_run",
          type: "fsm_transition",
          label: "Idle -> Run",
          x: 360,
          y: 80,
          inputs: [{ id: "exec", label: ">", kind: "exec" }],
          outputs: [{ id: "exec", label: ">", kind: "exec" }],
          params: {
            target_state: "run",
            import_status: "converted",
            source_file: "src/player.c",
            source_line: 58,
          },
        },
        {
          id: "raw_ai",
          type: "bridge_unconverted_source",
          label: "AI bridge",
          x: 600,
          y: 80,
          inputs: [{ id: "exec", label: ">", kind: "exec" }],
          outputs: [{ id: "exec", label: ">", kind: "exec" }],
          params: {
            gap: "AI helper remains bridge",
            source_path: "src/enemy.c",
            line: 88,
          },
        },
      ],
      edges: [
        {
          id: "edge_idle_transition",
          fromNode: "idle",
          fromPort: "exec",
          toNode: "idle_to_run",
          toPort: "exec",
        },
      ],
    };
    const importedEntity: Entity = {
      entity_id: "hero",
      display_name: "Hero",
      prefab: null,
      transform: { x: 16, y: 24 },
      components: {
        logic: {
          graph: serializeNodeGraph(importedGraph),
          graph_ref: "graphs/sgdk_import_hero.json",
          graph_origin: "imported_ref",
          imported_semantics: {
            source: "sgdk_semantic_extractor",
            confidence: "high",
            source_paths: ["src/player.c"],
            extraction_kind: "fsm",
            converted_nodes_count: 2,
            bridge_count: 1,
            gap_count: 1,
            status: "partial",
            states_detected: 1,
            transitions_detected: 1,
            blocking_gaps: ["inline assembly branch blocks equivalence"],
          } as unknown as NonNullable<Entity["components"]["logic"]>["imported_semantics"],
        },
      },
    };

    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(importedGraph, [importedEntity]),
        activeSceneSource: buildSceneWithGraph(importedGraph, [importedEntity]),
        selectedEntityId: "hero",
      });
      await flush();
      await flush();
    });

    const idleCard = container.querySelector("[data-testid='node-card-idle']");
    const bridgeCard = container.querySelector("[data-testid='node-card-raw_ai']");

    expect(idleCard?.textContent).toContain("Converted");
    expect(idleCard?.textContent).toContain("Source mapped");
    expect(bridgeCard?.textContent).toContain("Bridge");
    expect(bridgeCard?.textContent).toContain("Gap");
    expect(container.querySelector("[data-testid='nodegraph-import-provenance']")?.textContent).toContain(
      "FSM extraida"
    );
    expect(container.querySelector("[data-testid='nodegraph-source-mapping']")?.textContent).toContain(
      "src/player.c:42"
    );
    expect(container.querySelector("[data-testid='nodegraph-import-gaps']")?.textContent).toContain(
      "AI helper remains bridge"
    );
    expect(container.querySelector("[data-testid='nodegraph-import-gaps']")?.textContent).toContain(
      "inline assembly branch blocks equivalence"
    );

    const filter = container.querySelector("[data-testid='nodegraph-gap-filter']") as HTMLInputElement | null;
    expect(filter).toBeInstanceOf(HTMLInputElement);
    expect(filter?.getAttribute("aria-label")).toBe("Filtrar lacunas da importação");

    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      valueSetter?.call(filter, "assembly");
      filter!.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
    });

    expect(container.querySelector("[data-testid='nodegraph-import-gaps']")?.textContent).toContain(
      "inline assembly branch blocks equivalence"
    );
    expect(container.querySelector("[data-testid='nodegraph-import-gaps']")?.textContent).not.toContain(
      "AI helper remains bridge"
    );
  });

  it("falls back to entity source mapping and a heuristic gap when imported nodes are not source-mapped", async () => {
    const heuristicGraph: NodeGraph = {
      nodes: [
        {
          id: "phase_d_move",
          type: "sprite_move",
          label: "Move",
          x: 120,
          y: 80,
          inputs: [],
          outputs: [{ id: "exec", label: ">", kind: "exec" }],
          params: { target: "hero", dx: 1, dy: 0 },
        },
      ],
      edges: [],
    };
    const importedEntity: Entity = {
      entity_id: "hero",
      display_name: "Hero",
      prefab: null,
      transform: { x: 16, y: 24 },
      components: {
        logic: {
          graph: serializeNodeGraph(heuristicGraph),
          graph_ref: "graphs/sgdk_phase_d_hero.json",
          graph_origin: "imported_ref",
          external_source_refs: ["src/main.c"],
          imported_semantics: {
            source: "sgdk_phase_d",
            confidence: "low",
            source_paths: ["src/player.c"],
          } as unknown as NonNullable<Entity["components"]["logic"]>["imported_semantics"],
        },
      },
    };

    await act(async () => {
      useEditorStore.setState({
        activeScene: buildSceneWithGraph(heuristicGraph, [importedEntity]),
        activeSceneSource: buildSceneWithGraph(heuristicGraph, [importedEntity]),
        selectedEntityId: "hero",
      });
      await flush();
      await flush();
    });

    expect(container.querySelector("[data-testid='nodegraph-import-provenance']")?.textContent).toContain(
      "Heuristica"
    );
    expect(container.querySelector("[data-testid='nodegraph-source-mapping']")?.textContent).toContain(
      "src/player.c"
    );
    expect(container.querySelector("[data-testid='nodegraph-import-gaps']")?.textContent).toContain(
      "AST/FSM real nao extraido"
    );
  });

  it("appends a guided block to the current graph without replacing the existing nodes", async () => {
    const beforeCount = container.querySelectorAll("[data-testid^='node-card-']").length;

    await act(async () => {
      (container.querySelector(
        "[data-testid='nodegraph-append-template-player_controller']"
      ) as HTMLButtonElement).click();
      await flush();
      await flush();
    });

    expect(container.querySelectorAll("[data-testid^='node-card-']").length).toBeGreaterThan(beforeCount);
    expect(container.querySelector("[data-testid='nodegraph-guided-commentary']")?.textContent).toContain(
      "(anexado)"
    );
    expect(container.querySelector("[data-testid='nodegraph-overview']")?.textContent).toContain(
      "Atalhos construtivos"
    );
  });
});


describe("visual camera guided events",()=>{
  it("uses the selected visual camera and supported controls instead of conflicting legacy scroll nodes",()=>{
    const graph=buildCameraRigQuickActionGraph({selectedEntityId:"battle",selectedEntityLabel:"Combate",otherEntityId:null,visualCameraId:"battle"});
    const controls=graph.nodes.filter(n=>n.type==="camera_control");
    expect(controls.map(n=>n.params.action)).toEqual(["pause","resume","shake","regions"]);
    expect(controls.every(n=>n.params.target==="battle")).toBe(true);
    const snes=buildCameraRigQuickActionGraph({selectedEntityId:"battle",selectedEntityLabel:"Combate",otherEntityId:null,visualCameraId:"battle",target:"snes"});
    expect(snes.nodes.filter(n=>n.type==="input_pressed").map(n=>n.params.button)).toEqual(["BUTTON_A","BUTTON_B","BUTTON_X","BUTTON_START"]);
    expect(graph.nodes.some(n=>["camera_follow","move_camera","effect_parallax"].includes(n.type))).toBe(false);
    for(const control of controls){
      const input=graph.nodes.find(n=>n.id===graph.edges.find(e=>e.toNode===control.id)?.fromNode);
      expect(input?.type).toBe("input_pressed");
      expect(graph.nodes.find(n=>n.id===graph.edges.find(e=>e.toNode===input?.id)?.fromNode)?.type).toBe("event_update");
    }
  });
});
