import type { EditorWorkspace } from "./store/editorStore";

/** Presets de layout do shell — alinhados a tarefas de produção (Option B). */
export type LayoutPresetId = "authoring" | "art" | "logic" | "playtest" | "debug";

export type LayoutMap = {
  left: number;
  center: number;
  right: number;
};

export type SceneDesk = "compose" | "animate";
export type ProjectPanelTab = "scene" | "layers";
export const SCENE_DOCK_PANELS = ["project", "layers", "canvas-tools", "tools", "colors", "properties", "timeline"] as const;
export type SceneDockPanel = typeof SCENE_DOCK_PANELS[number];
export const SCENE_DOCK_EDGES = ["left", "right", "top", "bottom"] as const;
export type SceneDockEdge = typeof SCENE_DOCK_EDGES[number];
export type SceneDockTarget = SceneDockEdge | "floating" | "hidden" | "inline";
export type SceneDockPosition = { x: number; y: number };
export type SceneDockPreferences = {
  destinations: Record<SceneDockPanel, SceneDockTarget>;
  active: Partial<Record<SceneDockEdge, SceneDockPanel>>;
  collapsed: SceneDockEdge[];
  edgeSizes?: Partial<Record<SceneDockEdge, number>>;
  floatingSizes?: Partial<Record<SceneDockPanel, { width: number; height: number }>>;
  floatingPositions?: Partial<Record<SceneDockPanel, SceneDockPosition>>;
};

export function defaultSceneDocks(desk: SceneDesk, propertiesLeft: boolean, tab: ProjectPanelTab): SceneDockPreferences {
  const projectEdge = propertiesLeft ? "right" : "left";
  const propertiesEdge = propertiesLeft ? "left" : "right";
  return {
    destinations: {
      project: projectEdge, layers: projectEdge, "canvas-tools": "inline", tools: "hidden", colors: "hidden",
      properties: propertiesEdge, timeline: desk === "animate" ? "bottom" : "hidden",
    },
    active: { [projectEdge]: tab === "layers" ? "layers" : "project", [propertiesEdge]: "properties" },
    collapsed: [],
  };
}

export function moveSceneDockPanel(layout: SceneDockPreferences, panel: SceneDockPanel, target: SceneDockTarget): SceneDockPreferences {
  const active = { ...layout.active };
  for (const edge of SCENE_DOCK_EDGES) if (active[edge] === panel) delete active[edge];
  if (target !== "floating" && target !== "hidden" && target !== "inline") active[target] = panel;
  return {
    ...layout,
    destinations: { ...layout.destinations, [panel]: target },
    active,
    collapsed: layout.collapsed.filter((edge) => edge !== target),
  };
}
export type SceneDeskPreferences = {
  desk: SceneDesk;
  propertiesLeft: boolean;
  projectTab: ProjectPanelTab;
  projectPinned?: boolean;
  docks?: SceneDockPreferences;
};

export const DEFAULT_SCENE_DESK: SceneDeskPreferences = {
  desk: "compose",
  propertiesLeft: false,
  projectTab: "scene",
};

export type WorkspaceLayoutSnapshot = {
  layout: LayoutMap;
  scene: SceneDeskPreferences;
  name: string;
  timelinePercent: number;
};

export function normalizeTimelinePercent(value: unknown): number {
  return typeof value === "number" && value >= 15 && value <= 71 ? value : 42;
}

export function readWorkspaceLayout(raw: string | null): WorkspaceLayoutSnapshot | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return null;
    const { left, center, right } = saved.layout ?? saved;
    if (![left, center, right].every((size) => typeof size === "number" && size >= 0 && size <= 100)
        || center < 20 || Math.abs(left + center + right - 100) > 0.1) return null;
    const scene: SceneDeskPreferences = {
      desk: saved.scene?.desk === "animate" ? "animate" : "compose",
      propertiesLeft: saved.scene?.propertiesLeft === true,
      projectTab: saved.scene?.projectTab === "layers" ? "layers" : "scene",
      ...(saved.scene?.projectPinned === true ? { projectPinned: true } : {}),
    };
    if (saved.scene?.docks?.destinations && typeof saved.scene.docks.destinations === "object") {
      const defaults = defaultSceneDocks(scene.desk, scene.propertiesLeft, scene.projectTab);
      const { destinations, active, collapsed, floatingPositions, edgeSizes, floatingSizes } = saved.scene.docks;
      for (const panel of SCENE_DOCK_PANELS) {
        const target = destinations[panel];
        if ([...SCENE_DOCK_EDGES, "floating", "hidden"].some((value) => value === target)
          || (target === "inline" && panel === "canvas-tools")) defaults.destinations[panel] = target;
      }
      for (const edge of SCENE_DOCK_EDGES) {
        const panel = SCENE_DOCK_PANELS.find((value) => value === active?.[edge] && defaults.destinations[value] === edge);
        if (panel) defaults.active[edge] = panel;
        else {
          const defaultPanel = defaults.active[edge];
          if (defaultPanel && defaults.destinations[defaultPanel] !== edge) delete defaults.active[edge];
        }
        const size = edgeSizes?.[edge];
        if (Number.isFinite(size) && size >= 48 && size <= 1600) defaults.edgeSizes = { ...defaults.edgeSizes, [edge]: size };
      }
      defaults.collapsed = SCENE_DOCK_EDGES.filter((edge) => Array.isArray(collapsed) && collapsed.includes(edge));
      for (const panel of SCENE_DOCK_PANELS) {
        const size = floatingSizes?.[panel];
        if (size && [size.width, size.height].every((dimension) => Number.isFinite(dimension) && dimension >= 48 && dimension <= 1600)) {
          defaults.floatingSizes = { ...defaults.floatingSizes, [panel]: { width: size.width, height: size.height } };
        }
        const point = floatingPositions?.[panel];
        if (point && Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0) {
          defaults.floatingPositions = { ...defaults.floatingPositions, [panel]: { x: point.x, y: point.y } };
        }
      }
      scene.docks = defaults;
    }
    return {
      layout: { left, center, right },
      scene,
      name: typeof saved.name === "string" ? saved.name.trim().slice(0, 60) : "",
      timelinePercent: normalizeTimelinePercent(saved.timelinePercent),
    };
  } catch {
    return null;
  }
}

export function readWorkspaceLayoutProfiles(raw: string | null): WorkspaceLayoutSnapshot[] {
  try {
    const profiles: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(profiles)) return [];
    const byName = new Map<string, WorkspaceLayoutSnapshot>();
    for (const entry of profiles) {
      const profile = readWorkspaceLayout(JSON.stringify(entry));
      if (profile?.name) byName.set(profile.name, profile);
    }
    return [...byName.values()];
  } catch {
    return [];
  }
}

export function saveWorkspaceLayoutProfile(profiles: WorkspaceLayoutSnapshot[], profile: WorkspaceLayoutSnapshot) {
  return [...profiles.filter((saved) => saved.name !== profile.name), profile];
}

export function placeScenePanels(layout: LayoutMap, propertiesLeft: boolean): LayoutMap {
  return propertiesLeft ? { left: layout.right, center: layout.center, right: layout.left } : layout;
}

/** Keep explicit collapse and account for each open pane's minimum before applying the group layout. */
export function fitWorkspaceLayout(layout: LayoutMap, width: number, leftMinimum: number, rightMinimum: number): LayoutMap {
  if (width <= 0) return layout;
  const left = layout.left > 0 ? Math.max(layout.left, Math.ceil(leftMinimum * 1000 / width) / 10) : 0;
  const right = layout.right > 0 ? Math.max(layout.right, Math.ceil(rightMinimum * 1000 / width) / 10) : 0;
  const total = left + right;
  const scale = total > 80 ? 80 / total : 1;
  return { left: left * scale, center: 100 - total * scale, right: right * scale };
}

export type RightPanelMode = "inspector" | "tools" | "hidden";

export type WorkspaceShellConfig = {
  preset: LayoutPresetId;
  panels: LayoutMap;
  showLeft: boolean;
  showRight: boolean;
  defaultRightMode: RightPanelMode;
  leftLabel: string;
  rightLabel: string;
  /** Maximiza área central no modo Focus deste workspace. */
  focusLayout: LayoutMap;
};

/**
 * 1440 alinha o corte compacto ao estudo de UI (fatia 1 v2): hosts como
 * Steam Deck (1280x800) e notebooks 1366x768 entram no perfil compacto.
 */
const COMPACT_WIDTH = 1440;
const NARROW_WIDTH = 960;

/** Densidade macro do shell por largura do host (estudo de UI, fatia 1 v2). */
export type ShellDensity = "compact" | "standard" | "wide";

export const SHELL_DENSITY_STANDARD_MIN = COMPACT_WIDTH;
export const SHELL_DENSITY_WIDE_MIN = 2400;

export function getShellDensity(width: number): ShellDensity {
  if (width < SHELL_DENSITY_STANDARD_MIN) {
    return "compact";
  }
  if (width >= SHELL_DENSITY_WIDE_MIN) {
    return "wide";
  }
  return "standard";
}

/**
 * Layout salvo passa a ser por perfil de densidade, para um host pequeno nao
 * herdar layout de ultrawide. `standard` mantem a chave legada para preservar
 * layouts ja salvos pelos usuarios.
 */
export function getLayoutStorageKeyForDensity(
  baseKey: string,
  density: ShellDensity
): string {
  return density === "standard" ? baseKey : `${baseKey}::${density}`;
}

function isCompact(width: number): boolean {
  return width < COMPACT_WIDTH;
}

function isNarrow(width: number): boolean {
  return width < NARROW_WIDTH;
}

/** Layout horizontal padrão por preset e largura do shell. */
export function getPresetLayout(preset: LayoutPresetId, width: number): LayoutMap {
  const compact = isCompact(width);
  const narrow = isNarrow(width);

  if (preset === "playtest") {
    return { left: 0, center: 100, right: 0 };
  }

  if (preset === "art") {
    if (narrow) {
      return { left: 0, center: 100, right: 0 };
    }
    return { left: 0, center: 100, right: 0 };
  }

  if (preset === "debug") {
    if (narrow) {
      return { left: 0, center: 52, right: 48 };
    }
    if (compact) {
      return { left: 0, center: 54, right: 46 };
    }
    return { left: 0, center: 58, right: 42 };
  }

  if (preset === "logic") {
    if (narrow) {
      return { left: 0, center: 68, right: 32 };
    }
    if (compact) {
      return { left: 12, center: 63, right: 25 };
    }
    return { left: 14, center: 61, right: 25 };
  }

  // authoring (Scene / Explorer)
  if (narrow) {
    return { left: 0, center: 72, right: 28 };
  }
  if (compact) {
    // 1280–1366: 16% left clipped hierarchy rows (name/badges/type) in real 1366x768 captures.
    return { left: 19, center: 61, right: 20 };
  }
  return { left: 18, center: 60, right: 22 };
}

export function resolveLayoutPreset(workspace: EditorWorkspace): LayoutPresetId {
  switch (workspace) {
    case "game":
      return "playtest";
    case "artstudio":
    case "retrofx":
      return "art";
    case "logic":
      return "logic";
    case "debug":
      return "debug";
    default:
      return "authoring";
  }
}

export function resolveWorkspaceShellConfig(
  workspace: EditorWorkspace,
  shellWidth: number
): WorkspaceShellConfig {
  const preset = resolveLayoutPreset(workspace);
  const panels = getPresetLayout(preset, shellWidth);

  switch (workspace) {
    case "scene":
      return {
        preset,
        panels,
        showLeft: true,
        showRight: true,
        defaultRightMode: "inspector",
        leftLabel: "Hierarchy",
        rightLabel: "Inspector",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    case "game":
      return {
        preset,
        panels,
        showLeft: false,
        showRight: false,
        defaultRightMode: "hidden",
        leftLabel: "Hierarchy",
        rightLabel: "Runtime",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    case "artstudio":
    case "retrofx":
      return {
        preset,
        panels,
        showLeft: false,
        showRight: false,
        defaultRightMode: "hidden",
        leftLabel: "Assets",
        rightLabel: "Art Inspector",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    case "logic":
      return {
        preset,
        panels: { left: 0, center: 100, right: 0 },
        showLeft: false,
        showRight: false,
        defaultRightMode: "hidden",
        leftLabel: "Palette",
        rightLabel: "Propriedades",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    case "debug":
      return {
        preset,
        panels,
        showLeft: false,
        showRight: true,
        defaultRightMode: "tools",
        leftLabel: "Diag",
        rightLabel: "Debug Tools",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    case "explorer":
      return {
        preset,
        panels: { left: 0, center: 100, right: 0 },
        showLeft: false,
        showRight: false,
        defaultRightMode: "hidden",
        leftLabel: "Projeto",
        rightLabel: "Propriedades do arquivo",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
    default:
      return {
        preset: "authoring",
        panels: getPresetLayout("authoring", shellWidth),
        showLeft: true,
        showRight: true,
        defaultRightMode: "inspector",
        leftLabel: "Hierarchy",
        rightLabel: "Inspector",
        focusLayout: { left: 0, center: 100, right: 0 },
      };
  }
}

/** Compatibilidade com chave legada `artist` em localStorage. */
export function normalizeStoredLayoutPreset(value: string | null | undefined): LayoutPresetId {
  if (value === "artist") {
    return "authoring";
  }
  if (
    value === "authoring" ||
    value === "art" ||
    value === "logic" ||
    value === "playtest" ||
    value === "debug"
  ) {
    return value;
  }
  return "authoring";
}
