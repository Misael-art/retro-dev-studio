import { describe, expect, it } from "vitest";

import { naiveHardwareSpriteCount, sliceHardwareSprite, type HardwareSpriteCell } from "./hardwareSpriteSlice";

function coversExactly(cells: HardwareSpriteCell[], width: number, height: number) {
  const pad = (value: number) => Math.ceil(value / 8) * 8;
  const seen = new Set<string>();
  for (const cell of cells) {
    for (let y = cell.y; y < cell.y + cell.height; y += 8) {
      for (let x = cell.x; x < cell.x + cell.width; x += 8) {
        seen.add(`${x},${y}`);
      }
    }
  }
  const expected = (pad(width) / 8) * (pad(height) / 8);
  expect(seen.size).toBe(expected);
}

describe("sliceHardwareSprite", () => {
  it("keeps a Mega Drive 32x32 as one sprite and beats the 8x8 grid", () => {
    const cells = sliceHardwareSprite(32, 32, "megadrive");
    expect(cells).toEqual([{ x: 0, y: 0, width: 32, height: 32 }]);
    expect(naiveHardwareSpriteCount(32, 32)).toBe(16);
  });

  it("splits 40x16 into two Mega Drive cells instead of ten 8x8 sprites", () => {
    const cells = sliceHardwareSprite(40, 16, "megadrive");
    expect(cells).toEqual([
      { x: 0, y: 0, width: 32, height: 16 },
      { x: 32, y: 0, width: 8, height: 16 },
    ]);
    expect(cells.length).toBeLessThan(naiveHardwareSpriteCount(40, 16));
    coversExactly(cells, 40, 16);
    for (const cell of cells) {
      expect([8, 16, 24, 32]).toContain(cell.width);
      expect([8, 16, 24, 32]).toContain(cell.height);
    }
  });

  it("puts two sprites on each Mega Drive line of a 40x40 frame, not five", () => {
    const cells = sliceHardwareSprite(40, 40, "megadrive");
    const onFirstLine = cells.filter((cell) => cell.y === 0);
    expect(onFirstLine).toHaveLength(2);
    expect(naiveHardwareSpriteCount(40, 8)).toBe(5);
  });

  it("splits a Master System frame into 8-wide cells of 8 or 16", () => {
    expect(sliceHardwareSprite(8, 16, "sms")).toEqual([{ x: 0, y: 0, width: 8, height: 16 }]);
    expect(sliceHardwareSprite(16, 16, "sms")).toEqual([
      { x: 0, y: 0, width: 8, height: 16 },
      { x: 8, y: 0, width: 8, height: 16 },
    ]);
  });

  it("uses one 64 square on SNES and only 8 and 16 for a 40x24 frame", () => {
    expect(sliceHardwareSprite(64, 64, "snes")).toEqual([{ x: 0, y: 0, width: 64, height: 64 }]);
    const cells = sliceHardwareSprite(40, 24, "snes");
    const sizes = new Set(cells.map((cell) => `${cell.width}x${cell.height}`));
    expect([...sizes].sort()).toEqual(["16x16", "8x8"]);
    expect(cells.length).toBeLessThan(naiveHardwareSpriteCount(40, 24));
    coversExactly(cells, 40, 24);
  });
});
