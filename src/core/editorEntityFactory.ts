import { buildDirectionalMovement, makeGraphNode, makeGraphEdge } from "./nodegraph/nodeDefinitions";
import { nodeTranslationReason } from "./nodegraph/nodeEngine";
import type { AnimationDef, Entity, SpriteCommandBinding } from "./ipc/sceneService";
import type { ProjectAssetEntry } from "./ipc/toolsService";
import {
  constrainSpriteFrameSize,
  isOnboardingSpriteAsset,
  ONBOARDING_SPRITE_ASSET,
  ONBOARDING_SPRITE_SIZE,
  type EditorTarget,
} from "./sceneConstraints";

const DEFAULT_SPRITE_X = 48;
const DEFAULT_SPRITE_Y = 64;

function slugifyEntityId(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^.*\//, "")
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return normalized || "sprite";
}

function displayNameFromAsset(assetPath: string): string {
  const baseName = assetPath.replace(/\\/g, "/").replace(/^.*\//, "").replace(/\.[a-z0-9]+$/i, "");
  return baseName || "Sprite";
}

function ensureUniqueEntityId(baseId: string, existingEntityIds: Iterable<string>): string {
  const taken = new Set(existingEntityIds);
  if (!taken.has(baseId)) {
    return baseId;
  }

  let suffix = 2;
  while (taken.has(`${baseId}_${suffix}`)) {
    suffix += 1;
  }
  return `${baseId}_${suffix}`;
}

export function createStarterLogicGraph(targetEntityId: string, target?: EditorTarget): string {
  if (nodeTranslationReason(target, "event_start")) {
    return JSON.stringify({ version: 1, ...buildDirectionalMovement(targetEntityId) });
  }
  const start = makeGraphNode("event_start", 40, 80, "start");
  const move = makeGraphNode("sprite_move", 240, 80, "move");
  move.params = { ...move.params, target: targetEntityId, dx: 1 };
  return JSON.stringify({
    version: 1,
    nodes: [start, move],
    edges: [makeGraphEdge(start, "exec", move, "exec", "edge_start_move")],
  });
}

export function pickDefaultSpriteAsset(
  assets: Pick<ProjectAssetEntry, "kind" | "relative_path">[]
): string | null {
  const imageAssets = assets.filter((asset) => asset.kind === "image");
  if (imageAssets.length === 0) {
    return null;
  }

  const onboardingAsset = imageAssets.find((asset) => isOnboardingSpriteAsset(asset.relative_path));
  return onboardingAsset?.relative_path ?? imageAssets[0].relative_path;
}

export function createSpriteEntityFromAsset(options: {
  assetPath: string;
  target: EditorTarget;
  existingEntityIds: Iterable<string>;
  suggestedName?: string;
  x?: number;
  y?: number;
  includeStarterLogic?: boolean;
  frameWidth?: number;
  frameHeight?: number;
  animations?: Record<string, AnimationDef>;
  commands?: SpriteCommandBinding[];
}): Entity {
  const {
    assetPath,
    target,
    existingEntityIds,
    suggestedName,
    x = DEFAULT_SPRITE_X,
    y = DEFAULT_SPRITE_Y,
    includeStarterLogic = false,
    frameWidth: optFrameWidth,
    frameHeight: optFrameHeight,
    animations: optAnimations,
    commands: optCommands,
  } = options;
  const entityBaseId = slugifyEntityId(suggestedName ?? assetPath);
  const entityId = ensureUniqueEntityId(entityBaseId, existingEntityIds);
  const constrainedFrame = constrainSpriteFrameSize(
    target,
    assetPath,
    optFrameWidth ?? ONBOARDING_SPRITE_SIZE,
    optFrameHeight ?? ONBOARDING_SPRITE_SIZE
  );

  return {
    entity_id: entityId,
    display_name: displayNameFromAsset(suggestedName ?? assetPath),
    prefab: null,
    transform: { x, y },
    components: {
      sprite: {
        asset: assetPath || ONBOARDING_SPRITE_ASSET,
        frame_width: constrainedFrame.frameWidth,
        frame_height: constrainedFrame.frameHeight,
        palette_slot: 0,
        priority: "foreground",
        animations: optAnimations ?? {},
        ...(optCommands && optCommands.length > 0 ? { commands: optCommands } : {}),
      },
      ...(includeStarterLogic
        ? {
            logic: {
              graph: createStarterLogicGraph(entityId, target),
              variables: {},
            },
          }
        : {}),
    },
  };
}

export function createTilemapEntityFromAsset(options: {
  assetPath: string;
  existingEntityIds: Iterable<string>;
  suggestedName?: string;
  x?: number;
  y?: number;
  mapWidth?: number;
  mapHeight?: number;
}): Entity {
  const {
    assetPath,
    existingEntityIds,
    suggestedName,
    x = 0,
    y = 0,
    mapWidth = 40,
    mapHeight = 28,
  } = options;
  const entityBaseId = `${slugifyEntityId(suggestedName ?? assetPath)}_tilemap`;
  const entityId = ensureUniqueEntityId(entityBaseId, existingEntityIds);

  return {
    entity_id: entityId,
    display_name: displayNameFromAsset(suggestedName ?? assetPath),
    prefab: null,
    transform: { x, y },
    components: {
      tilemap: {
        tileset: assetPath,
        map_width: mapWidth,
        map_height: mapHeight,
        scroll_x: 0,
        scroll_y: 0,
        cells: [],
      },
    },
  };
}
