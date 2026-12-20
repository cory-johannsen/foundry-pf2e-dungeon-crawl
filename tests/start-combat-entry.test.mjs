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
  // #3076: opts.noRewards flags a scratch scene; a real-play scene THROWS before any combat exists.
  const M = "pf2e-dungeon-crawl";
  const scratch = (extra = {}) => ({ id: "s1", name: "zz", flags: { [M]: { ...extra } }, getFlag: (m, k) => extra[k], setFlag: vi.fn(async () => {}) });
  it("noRewards:true flags the scene once, before startCombat, and forwards the options without it", async () => {
    const sc = scratch();
    const order = [];
    sc.setFlag.mockImplementation(async () => { order.push("flag"); });
    const start = vi.fn(async () => { order.push("start"); return { id: "c9" }; });
    expect(await startCombatEntry(sc, "k", "v", { noRewards: true, forces: { a: 1 } }, { startCombat: start })).toBe("c9");
    expect(sc.setFlag).toHaveBeenCalledTimes(1);
    expect(sc.setFlag).toHaveBeenCalledWith(M, "noRewards", true);
    expect(start).toHaveBeenCalledWith(sc, "k", "v", { forces: { a: 1 } });
    expect(order).toEqual(["flag", "start"]);
  });
  it("noRewards on an encounter scene or a dungeon-run scene rejects: nothing flagged, no combat started", async () => {
    const enc = scratch({ encounterScene: { encounterId: "e" } });
    const start = vi.fn(async () => ({ id: "c9" }));
    await expect(startCombatEntry(enc, "k", "v", { noRewards: true }, { startCombat: start })).rejects.toThrow(/real-play/);
    const run = scratch();
    globalThis.game = { scenes: { get: () => run }, settings: { get: () => ({ s1: { rooms: {} } }) } };
    await expect(startCombatEntry("s1", "k", "v", { noRewards: true }, { startCombat: start })).rejects.toThrow(/real-play/);
    expect(enc.setFlag).not.toHaveBeenCalled();
    expect(run.setFlag).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
  it("noRewards false or absent sets nothing and forwards the very same options", async () => {
    const sc = scratch();
    const start = vi.fn(async () => ({ id: "c9" }));
    const a = { noRewards: false, loot: null };
    await startCombatEntry(sc, "k", "v", a, { startCombat: start });
    expect(start).toHaveBeenCalledWith(sc, "k", "v", a);
    expect(start.mock.calls[0][3]).toBe(a);
    const b = { loot: null };
    await startCombatEntry(sc, "k", "v", b, { startCombat: start });
    expect(start.mock.calls[1][3]).toBe(b);
    expect(sc.setFlag).not.toHaveBeenCalled();
  });
  // #3082: opts.holdAi flags the scene so AI turns are held; independent of noRewards; a real-play scene THROWS before any combat exists.
  it("holdAi:true flags the scene once, before startCombat, and forwards the options without it", async () => {
    const sc = scratch();
    const order = [];
    sc.setFlag.mockImplementation(async () => { order.push("flag"); });
    const start = vi.fn(async () => { order.push("start"); return { id: "c9" }; });
    expect(await startCombatEntry(sc, "k", "v", { holdAi: true, forces: { a: 1 } }, { startCombat: start })).toBe("c9");
    expect(sc.setFlag).toHaveBeenCalledTimes(1);
    expect(sc.setFlag).toHaveBeenCalledWith(M, "holdAi", true);
    expect(start).toHaveBeenCalledWith(sc, "k", "v", { forces: { a: 1 } });
    expect(order).toEqual(["flag", "start"]);
  });
  it("holdAi and noRewards together set both flags and forward neither; each alone sets only its own", async () => {
    const both = scratch();
    const start = vi.fn(async () => ({ id: "c9" }));
    await startCombatEntry(both, "k", "v", { holdAi: true, noRewards: true, loot: null }, { startCombat: start });
    expect(both.setFlag.mock.calls.map((c) => c[1]).sort()).toEqual(["holdAi", "noRewards"]);
    expect(start).toHaveBeenLastCalledWith(both, "k", "v", { loot: null });
    const onlyHold = scratch();
    await startCombatEntry(onlyHold, "k", "v", { holdAi: true }, { startCombat: start });
    expect(onlyHold.setFlag.mock.calls.map((c) => c[1])).toEqual(["holdAi"]);
    const onlyRewards = scratch();
    await startCombatEntry(onlyRewards, "k", "v", { noRewards: true }, { startCombat: start });
    expect(onlyRewards.setFlag.mock.calls.map((c) => c[1])).toEqual(["noRewards"]);
  });
  it("holdAi on an encounter scene or a dungeon-run scene rejects (alone and with noRewards): nothing flagged, no combat started", async () => {
    const enc = scratch({ encounterScene: { encounterId: "e" } });
    const start = vi.fn(async () => ({ id: "c9" }));
    await expect(startCombatEntry(enc, "k", "v", { holdAi: true }, { startCombat: start })).rejects.toThrow(/holdAi:.*real-play/);
    await expect(startCombatEntry(enc, "k", "v", { holdAi: true, noRewards: true }, { startCombat: start })).rejects.toThrow(/real-play/);
    const run = scratch();
    globalThis.game = { scenes: { get: () => run }, settings: { get: () => ({ s1: { rooms: {} } }) } };
    await expect(startCombatEntry("s1", "k", "v", { holdAi: true }, { startCombat: start })).rejects.toThrow(/real-play/);
    expect(enc.setFlag).not.toHaveBeenCalled();
    expect(run.setFlag).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });
  it("holdAi false or absent sets nothing and forwards the very same options", async () => {
    const sc = scratch();
    const start = vi.fn(async () => ({ id: "c9" }));
    const a = { holdAi: false, loot: null };
    await startCombatEntry(sc, "k", "v", a, { startCombat: start });
    expect(start.mock.calls[0][3]).toBe(a);
    expect(sc.setFlag).not.toHaveBeenCalled();
  });
  it("module.api exposes startCombat through the entry point", () => {
    const s = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(s).toMatch(/startCombat: \(scene, flagKey, flagValue, opts\) => startCombatEntry\(scene, flagKey, flagValue, opts\)/);
    expect(s).toMatch(/from "\.\/start-combat-entry\.mjs"/);
  });
});
