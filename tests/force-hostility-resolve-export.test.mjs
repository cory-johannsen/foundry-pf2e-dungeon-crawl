import { describe, it, expect } from "vitest";

describe("#1224 dungeon-combat exports the combat-end check", () => {
  it("exports autoResolveIfDecided", async () => {
    const mod = await import("../scripts/dungeon-combat.mjs");
    expect(typeof mod.autoResolveIfDecided).toBe("function");
  });
});
