import { conditional, nodes as translationRules, ports as wirePorts } from "../../../data/nodegraph_authoring/platform_support.json";
import { studioVideoModes, type StudioVideoTarget } from "../studioVideoMode";
/**
 * nodeEngine.ts — Contrato minimo executavel do Node Engine (Experimental).
 *
 * Modulo puro e deterministico. Ele concentra a validacao canonica do
 * NodeGraph e a execucao local simulada (trace local). Este modulo NAO observa
 * emulador, ROM ou runtime real; nao existe source mapping generico
 * ROM/PC -> node. A unica excecao local e o perfil exacto `rom_addq_word`,
 * cuja semantica pura fica exposta abaixo para testes independentes.
 *
 * Separacao explicita de evidencia:
 * - `LocalNodeTrace`: unica evidencia produzida aqui; sempre `simulated`.
 * - `RuntimeEvidence`: contrato reservado para um backend real futuro;
 *   este modulo NUNCA fabrica esse tipo.
 * - `UnsupportedRuntimeMapping`: estado honesto atual de qualquer tentativa
 *   de mapear execucao real para nodes.
 */

import { includesPort, wiresPredicate } from "./nodeTypes";
import { idleExecutionOutput } from "./eventSchedule";
import type {
  GraphNode,
  NodeEdge,
  NodeGraph,
  NodePort,
  NodeType,
} from "./nodeTypes";
import { isRecoveredRegionGraph } from "./profileGraphBridge";
import type { Entity } from "../ipc/sceneService";
import { getEntityDisplayName } from "../entityDisplay";

// ── Contrato de validacao ─────────────────────────────────────────────────────

export type NodeGraphValidationIssue = {
  severity: "error" | "warning";
  code:
    | "ambiguous_exec"
    | "ambiguous_data"
    | "data_cycle"
    | "broken_node_ref"
    | "broken_port_ref"
    | "port_kind_mismatch"
    | "data_type_mismatch"
    | "exec_cycle"
    | "missing_entry"
    | "disconnected_node"
    | "node_without_exec_input"
    | "branch_without_output"
    | "blocking_bridge"
    | "input_command_unbound"
    | "missing_animation"
    | "broken_entity_ref"
    | "invalid_param"
    | "missing_sfx"
    | "unsupported_on_platform";
  message: string;
  nodeId?: string;
  edgeId?: string;
};

export type NodeGraphValidation = {
  errors: NodeGraphValidationIssue[];
  warnings: NodeGraphValidationIssue[];
};

export type NodeGraphValidationContext = {
  selectedEntity?: Entity | null;
  sceneEntities?: Entity[];
  /** Plataforma do projeto; nos sem traducao nela viram erro antes do build. */
  target?: string | null;
};

export const PLATFORM_UNSUPPORTED_NODES: Record<string, Partial<Record<string, string>>> = translationRules;

export function nodeTranslationReason(target: string | null | undefined, type: string): string | null {
  if (!target) return null;
  const reason = PLATFORM_UNSUPPORTED_NODES[target]?.[type];
  if (typeof reason !== "string") {
    if (Object.prototype.hasOwnProperty.call(conditional, target)
      && conditional[target as keyof typeof conditional].includes(type)) return null;
    return `${target} · ${type} · não há tradução registrada para este nó nesta plataforma.`;
  }
  return `${studioVideoModes[target as StudioVideoTarget]?.label ?? target} · ${type} · ${reason}.`;
}

export type NodeEngineErrorCode = "graph_empty" | NodeGraphValidationIssue["code"];

export type NodeEngineError = {
  code: NodeEngineErrorCode;
  message: string;
  nodeId?: string;
  edgeId?: string;
};

// ── Contrato de evidencia ─────────────────────────────────────────────────────

export type LocalTraceStepKind = "input event" | "condition" | "action" | "output";

export type LocalTraceStep = {
  kind: LocalTraceStepKind;
  nodeId?: string;
  label: string;
  detail: string;
};

/**
 * Evidencia local/simulada. E a UNICA evidencia que este modulo produz.
 * Qualquer superficie que exibir este trace deve rotula-lo como
 * local/simulado/Experimental.
 */
export type LocalNodeTrace = {
  kind: "local_node_trace";
  evidence: "simulated";
  evidenceLabel: string;
  deterministic: true;
  reachableNodeIds: string[];
  steps: LocalTraceStep[];
  /** Snapshot da avaliacao pura de var_set/var_get/logic_math (subset local). */
  variables: Record<string, number>;
};

/**
 * Contrato reservado para evidencia de runtime real (ex.: parity harness
 * Libretro). Este modulo nao tem backend real e portanto nunca constroi
 * valores deste tipo.
 */
export type RuntimeEvidence = {
  kind: "runtime_evidence";
  source: "libretro_parity_harness";
  reportPath: string;
};

export type UnsupportedRuntimeMapping = {
  kind: "unsupported_runtime_mapping";
  reason: string;
};

export type NodeExecutionEvidence =
  | LocalNodeTrace
  | RuntimeEvidence
  | UnsupportedRuntimeMapping;

export const LOCAL_TRACE_EVIDENCE_LABEL =
  "simulado / nao instrumentado (Experimental)";

export type RecoveredRomWordState = {
  d0: number;
  n: boolean;
  z: boolean;
  v: boolean;
  c: boolean;
  x: boolean;
};

/** Avaliador puro do unico perfil ROM recuperado e aceito nesta wave. */
export function evaluateRecoveredAddQWord(
  d0: number,
  immediate = 1,
): RecoveredRomWordState {
  if (!Number.isInteger(immediate) || immediate < 1 || immediate > 8) {
    throw new Error("ADDQ immediate must be an integer between 1 and 8");
  }
  const input = d0 >>> 0;
  const word = input & 0xffff;
  const sum = word + immediate;
  const result = sum & 0xffff;
  const carry = sum > 0xffff;
  const overflow = word <= 0x7fff && (result & 0x8000) !== 0;
  return {
    d0: (((input & 0xffff0000) >>> 0) | result) >>> 0,
    n: (result & 0x8000) !== 0,
    z: result === 0,
    v: overflow,
    c: carry,
    x: carry,
  };
}

export function isRuntimeEvidence(
  evidence: NodeExecutionEvidence,
): evidence is RuntimeEvidence {
  return evidence.kind === "runtime_evidence";
}

/**
 * Estado honesto atual: nao existe source mapping confiavel ROM/PC -> node,
 * entao qualquer pedido de evidencia de runtime para o NodeGraph retorna
 * `unsupported_runtime_mapping` em vez de fabricar observacao.
 */
export function resolveRuntimeEvidenceForGraph(): UnsupportedRuntimeMapping {
  return {
    kind: "unsupported_runtime_mapping",
    reason:
      "Sem source mapping confiavel ROM/PC -> node; evidencia de runtime real nao e suportada pelo Node Engine local (rodada 79).",
  };
}

// ── Nodes de entrada exec ─────────────────────────────────────────────────────

export const EVENT_NODE_TYPES: NodeType[] = [
  "event_start",
  "event_update",
  "input_pressed",
  "input_held",
  "input_command",
  "condition_overlap",
  "event_vblank",
  "event_hblank",
  "event_dma_done",
];

export function normalizeGraphEntityKey(
  value: string | number | null | undefined,
): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// ── Validador deterministico (canonico) ───────────────────────────────────────

function findPort(
  node: GraphNode,
  portId: string,
  direction: "input" | "output",
): NodePort | undefined {
  const ports = direction === "input" ? node.inputs : node.outputs;
  return ports.find((port) => port.id === portId);
}

function collectCycles(
  graph: NodeGraph,
  nodeById: Map<string, GraphNode>,
): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    if (!fromNode || !toNode) {
      continue;
    }
    const fromPort = findPort(fromNode, edge.fromPort, "output");
    const toPort = findPort(toNode, edge.toPort, "input");
    if (!fromPort || !toPort || (fromPort.kind !== toPort.kind && !wiresPredicate(fromNode, edge.fromPort, toNode, edge.toPort))) {
      continue;
    }
    adjacency.set(edge.fromNode, [...(adjacency.get(edge.fromNode) ?? []), edge.toNode]);
  }

  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  const visit = (nodeId: string) => {
    if (visiting.has(nodeId)) {
      const cycleStart = stack.indexOf(nodeId);
      cycles.push(cycleStart >= 0 ? stack.slice(cycleStart).concat(nodeId) : [nodeId]);
      return;
    }
    if (visited.has(nodeId)) {
      return;
    }

    visiting.add(nodeId);
    stack.push(nodeId);
    for (const next of adjacency.get(nodeId) ?? []) {
      visit(next);
    }
    stack.pop();
    visiting.delete(nodeId);
    visited.add(nodeId);
  };

  for (const node of graph.nodes) {
    visit(node.id);
  }

  return cycles;
}

function isExecEntryNode(node: GraphNode): boolean {
  return EVENT_NODE_TYPES.includes(node.type);
}

function isBranchingExecNode(node: GraphNode): boolean {
  return node.outputs.filter((port) => port.kind === "exec").length > 1;
}

function hasTruthyParam(
  params: Record<string, string | number>,
  keys: string[],
): boolean {
  return keys.some((key) => {
    const value = params[key];
    if (typeof value === "number") {
      return value !== 0;
    }
    return ["1", "true", "yes", "blocking", "block"].includes(
      String(value ?? "").trim().toLowerCase(),
    );
  });
}

function normalizeGraphToken(value: string | number | null | undefined): string {
  return normalizeGraphEntityKey(value);
}

function resolveGraphTargetEntity(
  node: GraphNode,
  context?: NodeGraphValidationContext,
): Entity | null {
  const entities = context?.sceneEntities ?? [];
  const candidateKeys = Array.from(
    new Set(
      ["target", "entity", "a", "b"]
        .map((key) => normalizeGraphToken(node.params[key]))
        .filter((value) => value.length > 0),
    ),
  );

  const matched =
    candidateKeys.length > 0
      ? entities.find((entity) => {
          const entityKeys = [
            normalizeGraphToken(entity.entity_id),
            normalizeGraphToken(getEntityDisplayName(entity)),
            normalizeGraphToken(entity.display_name ?? ""),
          ];
          return candidateKeys.some((candidate) =>
            entityKeys.includes(candidate),
          );
        })
      : null;

  return matched ?? context?.selectedEntity ?? null;
}

function commandNodeHasBinding(
  node: GraphNode,
  context?: NodeGraphValidationContext,
): boolean {
  const targetEntity = resolveGraphTargetEntity(node, context);
  const bindings = targetEntity?.components.sprite?.commands ?? [];
  if (bindings.length === 0) {
    return false;
  }

  const commandId = normalizeGraphToken(node.params.command_id);
  const displayName = normalizeGraphToken(node.params.display_name);
  const notation = String(node.params.notation ?? "").trim();

  if (commandId.length > 0) {
    return bindings.some(
      (binding) => normalizeGraphToken(binding.id) === commandId,
    );
  }

  return bindings.some((binding) => {
    const bindingKeys = [
      normalizeGraphToken(binding.id),
      normalizeGraphToken(binding.display_name),
    ];
    return (
      (displayName.length > 0 && bindingKeys.includes(displayName)) ||
      (notation.length > 0 && (binding.notation ?? "").trim() === notation)
    );
  });
}

function nodeReferencesMissingAnimation(
  node: GraphNode,
  context?: NodeGraphValidationContext,
): boolean {
  if (node.type !== "set_animation_state" && node.type !== "sprite_anim") {
    return false;
  }
  const animationKey = normalizeGraphToken(
    node.type === "sprite_anim" ? node.params.anim : node.params.state,
  );
  if (!animationKey) {
    return false;
  }

  const targetEntity = resolveGraphTargetEntity(node, context);
  const animations = targetEntity?.components.sprite?.animations;
  if (!animations || Object.keys(animations).length === 0) {
    return true;
  }

  return !Object.keys(animations).some(
    (key) => normalizeGraphToken(key) === animationKey,
  );
}

function isBlockingBridgeNode(node: GraphNode): boolean {
  return (
    node.type === "bridge_unconverted_source" &&
    hasTruthyParam(node.params, [
      "blocking",
      "blocks_build",
      "blocks_runtime",
      "build_blocking",
    ])
  );
}

/** Params that name a scene entity, per node type. */
const ENTITY_REF_PARAMS: Partial<Record<string, string[]>> = {
  condition_overlap: ["a", "b"],
  condition_on_ground: ["target"],
  condition_crushed: ["target"],
  sprite_move: ["target"],
  destroy_entity: ["target"],
  set_velocity: ["target"],
  set_position: ["target"],
  sprite_anim: ["target"],
  set_animation_state: ["target"],
  camera_follow: ["target"],
  authored_strike: ["attacker", "target"],
  palette_swap: ["target"],
};
/** Params that must be integers, per node type. */
const INT_PARAMS: Partial<Record<string, string[]>> = {
  condition_compare: ["a", "b"],
  logic_math: ["a", "b"],
  condition_overlap: ["probe_dx", "probe_dy"],
  sprite_move: ["dx", "dy"],
  set_velocity: ["vx", "vy"],
  var_set: ["value"],
  authored_strike: ["damage", "health"],
  palette_swap: ["frames"],
};
const COMPARE_OPERATORS = new Set(["==", "!=", "<", "<=", ">", ">="]);
const VAR_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENTITY_REF_WILDCARDS = new Set(["self", ""]);

function nodeParamIssues(node: GraphNode, context?: NodeGraphValidationContext): NodeGraphValidationIssue[] {
  const issues: NodeGraphValidationIssue[] = [];
  const entities = context?.sceneEntities ?? [];
  if (entities.length > 0) {
    const ids = new Set(entities.map((entity) => entity.entity_id));
    for (const key of ENTITY_REF_PARAMS[node.type] ?? []) {
      const value = String(node.params[key] ?? "").trim();
      if (!ENTITY_REF_WILDCARDS.has(value) && !ids.has(value)) {
        issues.push({
          severity: "error",
          code: "broken_entity_ref",
          nodeId: node.id,
          message: `No '${node.label}' referencia a entidade '${value}' (param '${key}'), que nao existe na cena.`,
        });
      }
    }
  }
  for (const key of INT_PARAMS[node.type] ?? []) {
    if (!(key in node.params)) continue;
    const value = node.params[key];
    const numeric = typeof value === "number" ? value
      : typeof value === "string" && /^[+-]?\d+$/.test(value) ? Number(value) : NaN;
    if (!Number.isInteger(numeric) || numeric < -32768 || numeric > 32767) {
      issues.push({
        severity: "error",
        code: "invalid_param",
        nodeId: node.id,
        message: `No '${node.label}': param '${key}' deve ser inteiro entre -32768 e 32767 (recebido '${String(value)}').`,
      });
    }
  }
  if (node.type === "condition_compare" && "operator" in node.params && !COMPARE_OPERATORS.has(String(node.params.operator))) {
    issues.push({
      severity: "error",
      code: "invalid_param",
      nodeId: node.id,
      message: `No '${node.label}': operador '${String(node.params.operator)}' invalido (use ==, !=, <, <=, >, >=).`,
    });
  }
  if (node.type === "action_sound" && (context?.selectedEntity || context?.sceneEntities?.length)) {
    // The compiler declares SFX from every entity's AudioComponent.
    const sfx: Record<string, string> = {};
    for (const entity of [...(context?.sceneEntities ?? []), ...(context?.selectedEntity ? [context.selectedEntity] : [])]) {
      Object.assign(sfx, entity.components.audio?.sfx ?? {});
    }
    const name = String(node.params.sfx ?? "");
    const asset = sfx[name];
    if (!asset) {
      issues.push({
        severity: "error",
        code: "missing_sfx",
        nodeId: node.id,
        message: `No '${node.label}': som '${name}' nao existe nos efeitos da cena (${Object.keys(sfx).join(", ") || "nenhum"}).`,
      });
    } else if (!/\.wav$/i.test(asset)) {
      issues.push({
        severity: "error",
        code: "missing_sfx",
        nodeId: node.id,
        message: `No '${node.label}': som '${name}' usa '${asset}'; o driver XGM do Mega Drive so aceita WAV.`,
      });
    }
  }
  if ((node.type === "var_get" || node.type === "var_set") && !VAR_IDENTIFIER.test(String(node.params.var_name ?? ""))) {
    issues.push({
      severity: "error",
      code: "invalid_param",
      nodeId: node.id,
      message: `No '${node.label}': nome de variavel '${String(node.params.var_name ?? "")}' invalido (letras, digitos e _).`,
    });
  }
  return issues;
}

export function validateNodeGraph(
  graph: NodeGraph,
  context?: NodeGraphValidationContext,
): NodeGraphValidation {
  const issues: NodeGraphValidationIssue[] = [];
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const connectedNodeIds = new Set<string>();
  for (const node of graph.nodes) {
    const reason = nodeTranslationReason(context?.target, node.type);
    if (context?.target === "snes" && (node.type === "input_pressed" || node.type === "input_held")) {
      const pad = String(node.params.pad ?? "JOY_1");
      if (!["JOY_1", "JOY_2", "joypad_1", "joypad_2"].includes(pad)) {
        issues.push({
          severity: "error",
          code: "invalid_param",
          nodeId: node.id,
          message: `SNES · ${node.label} · Controle (pad) “${pad}” sem mapeamento. Escolha JOY_1 (P1) ou JOY_2 (P2).`,
        });
      }
    }
    if (reason) {
      issues.push({
        severity: "error",
        code: "unsupported_on_platform",
        nodeId: node.id,
        message: `${reason} O compilador recusará este nó.`,
      });
    }
  }
  const dataSources = new Set<string>();
  const validIncomingExecNodeIds = new Set<string>();
  const outgoingExecByNodePort = new Map<string, Set<string>>();

  for (const edge of graph.edges) {
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    if (!fromNode || !toNode) {
      issues.push({
        severity: "error",
        code: "broken_node_ref",
        edgeId: edge.id,
        nodeId: fromNode?.id ?? toNode?.id,
        message: `Ligação incompleta em ${edge.fromNode}.${edge.fromPort} → ${edge.toNode}.${edge.toPort}.`,
      });
      continue;
    }

    const fromPort = findPort(fromNode, edge.fromPort, "output");
    const toPort = findPort(toNode, edge.toPort, "input");
    if (!fromPort || !toPort) {
      issues.push({
        severity: "error",
        code: "broken_port_ref",
        edgeId: edge.id,
        nodeId: !fromPort ? fromNode.id : toNode.id,
        message: `Porta inexistente em ${edge.fromNode}.${edge.fromPort} → ${edge.toNode}.${edge.toPort}.`,
      });
      continue;
    }

    connectedNodeIds.add(edge.fromNode);
    connectedNodeIds.add(edge.toNode);

    const predicate = wiresPredicate(fromNode, edge.fromPort, toNode, edge.toPort);
    if (toPort.kind === "data") {
      const key = JSON.stringify([toNode.id, predicate && edge.toPort === "guard" ? "condition" : edge.toPort]);
      if (dataSources.has(key)) {
        issues.push({ severity: "error", code: "ambiguous_data", edgeId: edge.id, nodeId: toNode.id,
          message: `A entrada ${toNode.id}.${edge.toPort} recebe mais de um valor. Escolha uma única fonte.` });
      }
      dataSources.add(key);
      if (context?.target && includesPort(wirePorts.previewInput, toNode.type, edge.toPort)) {
        issues.push({ severity: "error", code: "unsupported_on_platform", edgeId: edge.id, nodeId: toNode.id,
          message: `A ROM ainda não lê a ligação em ${toNode.id}.${edge.toPort}. Desconecte a porta e defina o valor no cartão.` });
      }
    }

    if (fromPort.kind !== toPort.kind && !predicate) {
      issues.push({
        severity: "error",
        code: "port_kind_mismatch",
        edgeId: edge.id,
        message: `Aresta '${edge.id}' liga porta ${fromPort.kind} em porta ${toPort.kind}.`,
      });
    }

    if (fromPort.kind === "exec" && toPort.kind === "exec") {
      validIncomingExecNodeIds.add(edge.toNode);
      const outgoingPorts =
        outgoingExecByNodePort.get(edge.fromNode) ?? new Set<string>();
      const output = wirePorts.inputBranches.includes(fromNode.type) && edge.fromPort === "true" ? "exec" : edge.fromPort;
      if (outgoingPorts.has(output) && !wirePorts.orderedOutputs.includes(fromNode.type)) {
        issues.push({
          severity: "error",
          code: "ambiguous_exec",
          nodeId: fromNode.id,
          edgeId: edge.id,
          message: `A saída ${fromNode.id}.${edge.fromPort} tem mais de um destino. Encadeie as ações ou use eventos separados.`,
        });
      }
      outgoingPorts.add(output);
      outgoingExecByNodePort.set(edge.fromNode, outgoingPorts);
    }

    if (
      fromPort.kind === "data" &&
      toPort.kind === "data" &&
      fromPort.dataType &&
      toPort.dataType &&
      fromPort.dataType !== toPort.dataType && !predicate
    ) {
      issues.push({
        severity: "error",
        code: "data_type_mismatch",
        edgeId: edge.id,
        message: `Aresta '${edge.id}' liga dado ${fromPort.dataType} em dado ${toPort.dataType}.`,
      });
    }
  }

  if (graph.nodes.length > 0 && !isRecoveredRegionGraph(graph) && graph.nodes.every((node) => !EVENT_NODE_TYPES.includes(node.type))) {
    issues.push({
      severity: "warning",
      code: "missing_entry",
      message: "Grafo sem evento de entrada.",
    });
  }

  for (const node of graph.nodes) {
    if (node.type === "logic_math") {
      const op = String(node.params.operator ?? "+");
      if (!["+", "-", "*", "/", "%"].includes(op)) {
        issues.push({ severity: "error", code: "invalid_param", nodeId: node.id,
          message: `Operador inválido em ${node.id}.operator (${op}).` });
      } else if (op === "%" && context?.target) {
        issues.push({ severity: "error", code: "unsupported_on_platform", nodeId: node.id,
          message: `O resto da divisão em ${node.id}.operator está disponível apenas na prévia local.` });
      }
      if ((op === "/" || op === "%") && !dataSources.has(JSON.stringify([node.id, "b"]))
        && Number(node.params.b ?? 0) === 0) {
        issues.push(zeroDivisor(node.id));
      }
    }
    if (!connectedNodeIds.has(node.id)) {
      issues.push({
        severity: "warning",
        code: "disconnected_node",
        nodeId: node.id,
        message: `No '${node.label}' ainda esta solto no fluxo.`,
      });
    }

    const hasExecInput = node.inputs.some((port) => port.kind === "exec");
    if (
      hasExecInput &&
      !isExecEntryNode(node) &&
      !validIncomingExecNodeIds.has(node.id)
    ) {
      issues.push({
        severity: "warning",
        code: "node_without_exec_input",
        nodeId: node.id,
        message: `No '${node.label}' tem entrada exec sem ligacao de entrada.`,
      });
    }

    if (isBranchingExecNode(node)) {
      const connectedOutputs = outgoingExecByNodePort.get(node.id) ?? new Set();
      const missingOutputs = node.outputs
        .filter((port) => port.kind === "exec")
        .filter((port) => !connectedOutputs.has(port.id) && !idleExecutionOutput(node, port.id, connectedOutputs));
      if (missingOutputs.length > 0) {
        issues.push({
          severity: "warning",
          code: "branch_without_output",
          nodeId: node.id,
          message: `Branch '${node.label}' tem saida sem destino: ${missingOutputs
            .map((port) => port.label || port.id)
            .join(", ")}.`,
        });
      }
    }

    if (isBlockingBridgeNode(node)) {
      issues.push({
        severity: "error",
        code: "blocking_bridge",
        nodeId: node.id,
        message: `Bridge bloqueante '${node.label}' preserva fonte sem conversao executavel.`,
      });
    }

    if (node.type === "input_command" && !commandNodeHasBinding(node, context)) {
      issues.push({
        severity: "error",
        code: "input_command_unbound",
        nodeId: node.id,
        message: `Comando de input '${String(
          node.params.command_id ?? node.label,
        )}' nao tem binding em SpriteComponent.commands.`,
      });
    }

    for (const issue of nodeParamIssues(node, context)) {
      issues.push(issue);
    }

    if (nodeReferencesMissingAnimation(node, context)) {
      issues.push({
        severity: "error",
        code: "missing_animation",
        nodeId: node.id,
        message: `Animacao '${String(
          node.type === "sprite_anim" ? node.params.anim : node.params.state,
        )}' referenciada por '${node.label}' nao existe no sprite alvo.`,
      });
    }
  }

  for (const cycle of collectCycles(graph, nodeById)) {
    const data = cycle.slice(1).some((id, index) => graph.edges.some(edge =>
      edge.fromNode === cycle[index] && edge.toNode === id && edge.toPort !== "exec"));
    issues.push({
      severity: "error",
      code: data ? "data_cycle" : "exec_cycle",
      nodeId: cycle[0],
      message: `Ciclo de ${data ? "dados" : "execução"} detectado em ${cycle.join(" → ")}.`,
    });
  }

  return {
    errors: issues.filter((issue) => issue.severity === "error"),
    warnings: issues.filter((issue) => issue.severity === "warning"),
  };
}

/**
 * Validacao para execucao local: agrega o validador canonico e o caso
 * explicito de grafo vazio no contrato de erro estruturado do engine.
 */
export function validateNodeGraphForExecution(
  graph: NodeGraph,
  context?: NodeGraphValidationContext,
): { errors: NodeEngineError[]; validation: NodeGraphValidation } {
  if (graph.nodes.length === 0) {
    return {
      errors: [
        {
          code: "graph_empty",
          message: "Grafo vazio: nenhum node para executar localmente.",
        },
      ],
      validation: { errors: [], warnings: [] },
    };
  }

  const validation = validateNodeGraph(graph, context);
  return {
    errors: validation.errors.map((issue) => ({
      code: issue.code,
      message: issue.message,
      nodeId: issue.nodeId,
      edgeId: issue.edgeId,
    })),
    validation,
  };
}

// ── Simulacao local deterministica ────────────────────────────────────────────

/** Teto de passos do trace local; protege consumidores contra grafos gigantes. */
export const MAX_LOCAL_TRACE_STEPS = 512;

export function collectReachableExecNodeIds(graph: NodeGraph): string[] {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const adjacency = new Map<string, string[]>();

  for (const edge of graph.edges) {
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    if (!fromNode || !toNode) {
      continue;
    }
    const fromPort = findPort(fromNode, edge.fromPort, "output");
    const toPort = findPort(toNode, edge.toPort, "input");
    if (fromPort?.kind !== "exec" || toPort?.kind !== "exec") {
      continue;
    }
    adjacency.set(edge.fromNode, [
      ...(adjacency.get(edge.fromNode) ?? []),
      edge.toNode,
    ]);
  }

  const queue = graph.nodes
    .filter((node) => isExecEntryNode(node))
    .map((node) => node.id);
  const reachable: string[] = [];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const nodeId = queue.shift();
    if (!nodeId || seen.has(nodeId)) {
      continue;
    }
    seen.add(nodeId);
    reachable.push(nodeId);
    for (const nextId of adjacency.get(nodeId) ?? []) {
      if (!seen.has(nextId)) {
        queue.push(nextId);
      }
    }
  }

  return reachable;
}

function traceKindsForNode(node: GraphNode): LocalTraceStepKind[] {
  if (
    node.type === "input_pressed" ||
    node.type === "input_held" ||
    node.type === "input_command"
  ) {
    return ["input event", "condition"];
  }
  if (node.type.startsWith("event_")) {
    return ["input event"];
  }
  if (
    node.type.startsWith("condition_") ||
    node.type === "flow_if" ||
    node.type === "flow_while" ||
    node.type === "hardware_budget_check"
  ) {
    return ["condition"];
  }
  return ["action"];
}

function buildNodeTraceDetail(
  node: GraphNode,
  kind: LocalTraceStepKind,
  variables: Record<string, number>,
): string {
  if (kind === "output") {
    return "Saida exec alcancavel nesta simulacao local.";
  }
  if (node.type === "input_command") {
    return `command_id=${String(node.params.command_id ?? node.id)}`;
  }
  if (node.type === "set_animation_state") {
    return `state=${String(node.params.state ?? "")}`;
  }
  if (node.type === "sprite_anim") {
    return `anim=${String(node.params.anim ?? "")}`;
  }
  if (node.type === "bridge_unconverted_source") {
    return `bridge=${String(node.params.gap ?? "source")}`;
  }
  if (node.type === "var_set") {
    const varName = String(node.params.var_name ?? "temp_var");
    return `var=${varName} valor_local=${variables[varName] ?? 0}`;
  }
  return node.type;
}

function zeroDivisor(nodeId: string): NodeGraphValidationIssue {
  return { severity: "error", code: "invalid_param", nodeId,
    message: `Divisão por zero em ${nodeId}.b. Defina um divisor diferente de zero.` };
}

/**
 * Avaliacao pura do subset de dados local: var_set/var_get/logic_math.
 * Os var_set alcancaveis sao avaliados na ordem deterministica de
 * alcancabilidade. O cache vale para uma única atribuição. Leituras seguintes
 * precisam observar o novo valor e divisão por zero invalida a prévia.
 */
function evaluateLocalVariables(
  graph: NodeGraph,
  reachableNodeIds: string[],
  errors: NodeGraphValidationIssue[],
  step?: { previous?: VariableStep },
): Record<string, number> {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const variables: Record<string, number> = Object.assign(Object.create(null), step?.previous?.variables);

  const findIncomingDataEdge = (toNodeId: string, toPort: string): NodeEdge | undefined =>
    graph.edges.find((edge) => edge.toNode === toNodeId && edge.toPort === toPort);

  // Cycles are rejected before evaluation. A shared source is not a cycle.
  const cache = new Map<string, number>();
  const evaluateNodeValue = (node: GraphNode): number => {

    switch (node.type) {
      case "var_get": {
        const name = String(node.params.var_name ?? "temp_var");
        if (step && !Object.prototype.hasOwnProperty.call(variables, name)) {
          errors.push({ severity: "error", code: "invalid_param", nodeId: node.id,
            message: `Inicialize ${name} antes da leitura em ${node.id}.` });
        }
        return variables[name] ?? 0;
      }
      case "logic_math": {
        const left = evaluateDataInput(node, "a");
        const right = evaluateDataInput(node, "b");
        const operator = String(node.params.operator ?? "+");
        if ((operator === "/" || operator === "%") && right === 0) {
          errors.push(zeroDivisor(node.id));
          return 0;
        }
        switch (operator) {
          case "+":
            return left + right;
          case "-":
            return left - right;
          case "*":
            return left * right;
          case "/":
            return Math.trunc(left / right);
          case "%":
            return left % right;
          default:
            return 0;
        }
      }
      default: {
        const literal = Number(node.params.value ?? 0);
        return Number.isFinite(literal) ? literal : 0;
      }
    }
  };

  const evaluateDataInput = (
    node: GraphNode,
    portId: string,
  ): number => {
    const edge = findIncomingDataEdge(node.id, portId);
    const source = edge ? nodeById.get(edge.fromNode) : undefined;
    if (!source) {
      const literal = Number(node.params[portId] ?? node.params.value ?? 0);
      return Number.isFinite(literal) ? literal : 0;
    }
    const cached = cache.get(source.id);
    if (cached !== undefined) return cached;
    const value = evaluateNodeValue(source);
    if (step && (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)) {
      errors.push({ severity: "error", code: "invalid_param", nodeId: source.id,
        message: `O valor de ${source.id} está fora do intervalo de um inteiro de 32 bits.` });
    }
    cache.set(source.id, value);
    return value;
  };

  const assign = (node: GraphNode) => {
    const varName = String(node.params.var_name ?? "temp_var");
    cache.clear();
    variables[varName] = evaluateDataInput(node, "value");
  };

  if (step) {
    // Visit only the selected branch. The validator has already rejected cycles
    // and ambiguous outputs. One event may still share an action with another.
    const phase = step.previous ? "event_update" : "event_start";
    for (const event of graph.nodes.filter(node => node.type === phase)) {
      let current: GraphNode | undefined = event;
      while (current && !errors.length) {
        reachableNodeIds.push(current.id);
        let output = "exec";
        if (current.type === "var_set") assign(current);
        if (current.type === "condition_compare") {
          cache.clear();
          const a = evaluateDataInput(current, "a");
          const b = evaluateDataInput(current, "b");
          const compare: Record<string, boolean> = {
            "==": a === b, "!=": a !== b, "<": a < b, ">": a > b, "<=": a <= b, ">=": a >= b,
          };
          output = compare[String(current.params.operator ?? "==")] ? "true" : "false";
        }
        const id: string = current.id;
        const edge = graph.edges.find(e => e.fromNode === id && e.fromPort === output && e.toPort === "exec");
        current = edge && nodeById.get(edge.toNode);
      }
    }
    return variables;
  }

  for (const nodeId of reachableNodeIds) {
    const node = nodeById.get(nodeId);
    if (node?.type === "var_set") assign(node);
    if (errors.length) break;
  }

  return variables;
}

/** An isolated local preview. A new session runs startup once, at update zero. */
export type VariableStep = {
  update: number;
  variables: Record<string, number>;
  visited: string[];
  errors: NodeGraphValidationIssue[];
};

function unsupportedStepNode(graph: NodeGraph) {
  const allowed = ["event_start", "event_update", "var_set", "var_get", "logic_math", "condition_compare"];
  return graph.nodes.find(n => !allowed.includes(n.type))?.id
    ?? graph.edges.find(e => e.toPort === "guard" || e.toPort === "condition")?.toNode;
}

export function stepVariableGraph(graph: NodeGraph, previous?: VariableStep, paused = false): VariableStep {
  if (previous && (paused || previous.errors.length)) return previous;
  const { errors } = validateNodeGraph(graph);
  const other = unsupportedStepNode(graph);
  if (other !== undefined) {
    errors.push({ severity: "error", code: "invalid_param", nodeId: other,
      message: "Esta prévia isolada aceita apenas eventos de início e atualização, variáveis, contas e comparações sem guarda." });
  }
  const visited: string[] = [];
  const variables = errors.length ? {} : evaluateLocalVariables(graph, visited, errors, { previous });
  if (errors.length) return { update: previous?.update ?? 0, variables: previous?.variables ?? {}, visited, errors };
  return { update: previous ? previous.update + 1 : 0, variables, visited, errors };
}

/**
 * Trace local simulado: lista os nodes exec alcancaveis a partir dos eventos
 * de entrada e as transicoes exec entre eles. NAO decide branches por input
 * real (inputs nao sao conheciveis localmente); todos os ramos alcancaveis
 * sao percorridos e rotulados como simulacao.
 */
export function buildLocalSimulationTrace(
  graph: NodeGraph,
  reachableNodeIds: string[],
  variables: Record<string, number>,
): LocalTraceStep[] {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  const trace: LocalTraceStep[] = [];

  for (const nodeId of reachableNodeIds) {
    const node = nodeById.get(nodeId);
    if (!node) {
      continue;
    }
    for (const kind of traceKindsForNode(node)) {
      trace.push({
        kind,
        nodeId: node.id,
        label: node.label || node.type,
        detail: buildNodeTraceDetail(node, kind, variables),
      });
    }
  }

  const reachableSet = new Set(reachableNodeIds);
  for (const edge of graph.edges) {
    if (!reachableSet.has(edge.fromNode) || !reachableSet.has(edge.toNode)) {
      continue;
    }
    const fromNode = nodeById.get(edge.fromNode);
    const toNode = nodeById.get(edge.toNode);
    const fromPort = fromNode
      ? findPort(fromNode, edge.fromPort, "output")
      : undefined;
    const toPort = toNode ? findPort(toNode, edge.toPort, "input") : undefined;
    if (fromPort?.kind !== "exec" || toPort?.kind !== "exec") {
      continue;
    }
    trace.push({
      kind: "output",
      nodeId: edge.fromNode,
      label: `${edge.fromPort} -> ${edge.toNode}`,
      detail: "Transicao exec simulada por aresta local.",
    });
  }

  return trace.slice(0, MAX_LOCAL_TRACE_STEPS);
}

// ── Execucao local (contrato do engine) ───────────────────────────────────────

export type LocalNodeGraphRun =
  | {
      status: "success";
      validation: NodeGraphValidation;
      trace: LocalNodeTrace;
    }
  | {
      status: "error";
      errors: NodeEngineError[];
      validation: NodeGraphValidation;
    };

function buildLocalTrace(graph: NodeGraph, errors: NodeGraphValidationIssue[]): LocalNodeTrace {
  // For pure automatic counters show startup and the first actual update.
  // The general reachability trace would apply both sides of the limit test.
  const stepped = graph.behaviors?.some(b => b.behaviorId === "counter" && b.params.advance === "tick")
    && unsupportedStepNode(graph) === undefined;
  const reachableNodeIds = stepped ? [] : collectReachableExecNodeIds(graph);
  let variables = evaluateLocalVariables(graph, reachableNodeIds, errors, stepped ? {} : undefined);
  if (stepped && !errors.length) {
    const previous = { update: 0, variables, visited: [...reachableNodeIds], errors: [] };
    variables = evaluateLocalVariables(graph, reachableNodeIds, errors, { previous });
  }
  return {
    kind: "local_node_trace",
    evidence: "simulated",
    evidenceLabel: LOCAL_TRACE_EVIDENCE_LABEL,
    deterministic: true,
    reachableNodeIds,
    steps: buildLocalSimulationTrace(graph, reachableNodeIds, variables),
    variables,
  };
}

/**
 * Executa o grafo localmente de forma pura e deterministica.
 * Sucesso NUNCA significa evidencia de runtime real: o resultado e sempre um
 * `LocalNodeTrace` (`evidence: "simulated"`). Erros de validacao bloqueiam a
 * execucao e retornam o contrato estruturado de erro.
 */
export function runNodeGraphLocally(
  graph: NodeGraph,
  context?: NodeGraphValidationContext,
): LocalNodeGraphRun {
  const { errors, validation } = validateNodeGraphForExecution(graph, context);
  if (errors.length > 0) {
    return { status: "error", errors, validation };
  }
  const trace = buildLocalTrace(graph, validation.errors);
  if (validation.errors.length) return { status: "error", errors: validation.errors, validation };
  return { status: "success", validation, trace };
}
