import { describe, it, expect, vi, beforeEach } from "vitest";
import { createDungeonScene } from "../scripts/dungeon-scene.mjs";

describe("createDungeonScene background colour (#1713)", () => {
  beforeEach(() => {
    globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "s" })) };
  });

  it("puts the colour on the level, where Foundry 14 reads it", async () => {
    await createDungeonScene();
    const data = Scene.create.mock.calls[0][0];
    expect(data.levels[0].background.color).toBe("#2b2620");
  });
});
