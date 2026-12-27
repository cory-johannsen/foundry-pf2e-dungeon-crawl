import { describe, it, expect, vi, beforeEach } from "vitest";

// #2728: the seam registry (scripts/combat-seams.mjs), the leaf the recursive combat group is cut with. The name list is pinned
// here as a literal: adding or dropping a seam is a visible change to this test and to the owner-approved cut.
const PINNED = [
  "applyDefeatIfReducedToZero",
  "strideByPosture",
  "executeAllyProtectionBody",
  "executeAttackTriggeredReaction",
  "interceptSpellCasting",
  "armAgentTimeout",
  "computeNpcSelfEntries",
  "executeNpcSelfCandidate",
];

let leaf;
beforeEach(async () => {
  vi.resetModules(); // each test gets a fresh, empty registry
  leaf = await import("../scripts/combat-seams.mjs");
});

describe("combat seam registry (#2728)", () => {
  it("SEAM_NAMES is exactly the pinned list, frozen, and `seam` has exactly those entries", () => {
    expect([...leaf.SEAM_NAMES]).toEqual(PINNED);
    expect(Object.isFrozen(leaf.SEAM_NAMES)).toBe(true);
    expect(Object.keys(leaf.seam)).toEqual(PINNED);
    expect(Object.isFrozen(leaf.seam)).toBe(true);
    for (const name of PINNED) expect(typeof leaf.seam[name]).toBe("function");
  });

  it("calling an unregistered seam throws the named error; merely reading the property does not", () => {
    for (const name of PINNED) {
      expect(() => leaf.seam[name]).not.toThrow();
      expect(leaf.seam[name]).toBe(leaf.seam[name]); // a stable wrapper, not a fresh function per read
      expect(() => leaf.seam[name](1, 2)).toThrowError(`combat seam ${name} called before it was registered`);
    }
  });

  it("registering a name outside the pinned list throws, and registers nothing", () => {
    expect(() => leaf.registerSeam("notASeam", () => 1)).toThrowError(/notASeam/);
    expect(Object.keys(leaf.seam)).toEqual(PINNED);
  });

  it("registering the same seam twice throws and keeps the first function", () => {
    leaf.registerSeam("strideByPosture", () => "first");
    expect(() => leaf.registerSeam("strideByPosture", () => "second")).toThrowError(/strideByPosture/);
    expect(leaf.seam.strideByPosture()).toBe("first");
  });

  it("registering something that is not a function throws", () => {
    expect(() => leaf.registerSeam("strideByPosture", 5)).toThrowError(/strideByPosture/);
    expect(() => leaf.seam.strideByPosture()).toThrowError(/called before it was registered/);
  });

  it("the wrapper obtained before registration forwards afterwards: arguments, this and the return value (sync)", () => {
    const early = leaf.seam.applyDefeatIfReducedToZero; // a reference taken at load, before registration (the by-value use)
    const calls = [];
    const host = { name: "host" };
    leaf.registerSeam("applyDefeatIfReducedToZero", function (...args) {
      calls.push({ args, self: this });
      return { ok: args.length };
    });
    expect(early(1, "two", { three: 3 })).toEqual({ ok: 3 });
    expect(calls[0].args).toEqual([1, "two", { three: 3 }]);
    expect(calls[0].self).toBeUndefined();
    expect(leaf.seam.applyDefeatIfReducedToZero.call(host, "x")).toEqual({ ok: 1 });
    expect(calls[1].self).toBe(host);
    expect(leaf.seam.applyDefeatIfReducedToZero()).toEqual({ ok: 0 });
  });

  it("forwards an async function's promise (resolve and reject) untouched", async () => {
    leaf.registerSeam("armAgentTimeout", async (combat, combatant) => {
      if (!combatant) throw new Error("no combatant");
      await Promise.resolve();
      return `${combat}:${combatant}`;
    });
    const p = leaf.seam.armAgentTimeout("c", "k");
    expect(p).toBeInstanceOf(Promise);
    await expect(p).resolves.toBe("c:k");
    await expect(leaf.seam.armAgentTimeout("c")).rejects.toThrowError("no combatant");
  });

  it("each wrapper reports its seam's name", () => {
    for (const name of PINNED) expect(leaf.seam[name].name).toBe(name);
  });
});
