import { describe, expect, it } from "vitest";
import { pixelUseKey, resolvePrimaryAuthoringSurface, resolveReferenceAuthoringSurface } from "./entityAuthoring";
import type { Entity } from "./ipc/sceneService";

describe("R2 primary authoring gesture", () => {
  it("opens sprite art even when the object has logic, while retaining explicit logic access", () => {
    const entity = { components: { sprite: { asset: "hero.png" }, logic: { graph: "{\"nodes\":[]}" } } } as Entity;
    expect(resolvePrimaryAuthoringSurface(entity)).toBe("artstudio");
    expect(resolvePrimaryAuthoringSurface({ components: { logic: entity.components.logic } } as Entity)).toBe("logic");
    // The asset card's secondary action complements its own "Abrir no ArtStudio" button.
    expect(resolveReferenceAuthoringSurface(entity)).toBe("logic");
    expect(resolveReferenceAuthoringSurface({ components: { sprite: entity.components.sprite } } as Entity)).toBe("artstudio");
    expect(resolvePrimaryAuthoringSurface({ components: { tilemap: { tileset: "sky.png" }, sprite: entity.components.sprite } } as Entity)).toBe("tilemap");
  });
});

it("isolates pixel drafts by actor, scene, asset and property, independently of label and ordering", () => {
  const asset = "shared.png";
  const actor: Entity = { entity_id: "fox", transform: { x: 0, y: 0 }, components: {
    sprite: { asset, frame_width: 32, frame_height: 32 },
  } };
  const key = pixelUseKey("one.json", "main", actor, asset);
  expect(pixelUseKey("one.json", "main", { ...actor, display_name: "New" }, asset)).toBe(key);
  expect(pixelUseKey("one.json", "main", { ...actor, entity_id: "other" }, asset)).not.toBe(key);
  expect(pixelUseKey("two.json", "main", actor, asset)).not.toBe(key);
  expect(pixelUseKey("one.json", "main", actor, "new.png")).not.toBe(key);
  expect(pixelUseKey("one.json", "main", { ...actor, components: {
    tilemap: { tileset: asset, map_width: 1, map_height: 1 },
  } }, asset)).not.toBe(key);
});
