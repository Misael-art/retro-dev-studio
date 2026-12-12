import type { Scene } from "../../core/ipc/sceneService";
import { resolvedTilemapPlanes } from "../../core/sceneComposition";
import type { StudioVideoTarget } from "../../core/studioVideoMode";

export type SceneVisibilityId = "sprites" | "backdrop" | "artwork" | "BG_A" | "BG_B" | "WINDOW" | "BG1" | "BG2" | "BG3" | "sms";
export type SceneVisibilityOption = { id: SceneVisibilityId; label: string; hint?: string };

export function sceneVisibility(target: StudioVideoTarget, scene: Scene | null) {
  const maps = scene?.entities.filter((entity) => entity.components.tilemap) ?? [];
  const tilemapGroups = new Map<string, SceneVisibilityId>();
  if (target === "megadrive") {
    for (const { entityId, plane } of resolvedTilemapPlanes(maps)) {
      tilemapGroups.set(entityId, plane === "BG_A" || plane === "BG_B" || plane === "WINDOW" ? plane : "artwork");
    }
  } else {
    const snesPlanes = ["BG1", "BG2", "BG3"] as const;
    // The current SNES emitter assigns Mode 1 tilemaps in scene order.
    maps.forEach((entity, index) => tilemapGroups.set(entity.entity_id,
      target === "sms" ? "sms" : snesPlanes[Math.min(index, 2)]));
  }
  const used = new Set(tilemapGroups.values());
  const options: SceneVisibilityOption[] = [{ id: "sprites", label: "Sprites", hint: "Mostrar sprites" }];

  if (target === "megadrive") {
    options.push({ id: "BG_A", label: "Plano A" }, { id: "BG_B", label: "Plano B" });
    if (used.has("WINDOW")) options.push({ id: "WINDOW", label: "Janela", hint: "Mostrar a região de janela do plano A na prévia" });
  } else if (target === "snes") {
    options.push({ id: "BG1", label: "BG1" }, { id: "BG2", label: "BG2" }, { id: "BG3", label: "BG3", hint: "Terceiro plano na prévia do modo 1" });
  } else {
    options.push({ id: "sms", label: "Fundo" });
  }

  if (used.has("artwork") || (target !== "sms" && scene?.background_layers.length)) {
    options.push({ id: "artwork", label: "Fundos da cena", hint: "Mostrar fundos sem atribuição a um plano de hardware" });
  }
  options.push({ id: "backdrop", label: "Cor de fundo", hint: "Mostrar a cor de preenchimento da prévia" });
  return { options, tilemapGroups };
}
