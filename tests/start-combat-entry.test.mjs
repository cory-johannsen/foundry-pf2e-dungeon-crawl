import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { startCombatEntry } from "../scripts/start-combat-entry.mjs";

// #3040: module.api.startCombat passes straight through to startCombat.
const scene = { id: "s1", name: "zz" };
beforeEach(() => { globalThis.game = { scenes: { get: (id) => (id === "s1" ? scene : undefined) } }; });

describe("startCombatEntry", () => {
  it("passes the Scene, flag key, value and options through and returns the Combat id", async () => {
    const start = vi.fn(async () => ({ id: "c9" }));
    const opts = { forces: { a: 1 }, loot: null };
    expect(await startCombatEntry(scene, "zzEnc", "t1", opts, { startCombat: start })).toBe("c9");
    expect(start).toHaveBeenCalledWith(scene, "zzEnc", "t1", opts);
  });
  it("accepts a scene id", async () => {
    const start = vi.fn(async () => ({ id: "c9" }));
    await startCombatEntry("s1", "k", "v", undefined, { startCombat: start });
    expect(start).toHaveBeenCalledWith(scene, "k", "v", {});
  });
  it("an unknown scene id throws and starts nothing", async () => {
    const start = vi.fn();
    await expect(startCombatEntry("nope", "k", "v", {}, { startCombat: start })).rejects.toThrow(/no scene "nope"/);
    expect(start).not.toHaveBeenCalled();
  });
  it("returns null when no combat was created", async () => {
    expect(await startCombatEntry(scene, "k", "v", {}, { startCombat: async () => null })).toBeNull();
  });
  it("module.api exposes startCombat through the entry point", () => {
    const s = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(s).toMatch(/startCombat: \(scene, flagKey, flagValue, opts\) => startCombatEntry\(scene, flagKey, flagValue, opts\)/);
    expect(s).toMatch(/from "\.\/start-combat-entry\.mjs"/);
  });
});
