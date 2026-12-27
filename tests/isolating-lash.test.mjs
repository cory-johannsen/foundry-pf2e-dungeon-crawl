import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { isolate, releaseIsolation, sweepIsolations, registerIsolationHooks } from "../scripts/isolating-lash.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2758 Task 1: Isolating Lash's imperceptibility. The target and each of its allies are `unnoticed` to each other (both directions)
// in the detection matrix for 24 seconds; only the pairs this record wrote are undone, each back to the state it had before.
const M = "pf2e-dungeon-crawl";
const merge = (into, from) => {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === "object" && !Array.isArray(v)) into[k] = merge(into[k] && typeof into[k] === "object" ? into[k] : {}, v);
    else into[k] = v;
  }
  return into;
};
/** A Combat stub whose setFlag deep-merges objects like Foundry's update does (so a key can never be deleted by setting a smaller object). */
function combatWith(flags = {}, combatants = []) {
  const store = structuredClone(flags);
  return {
    store,
    combatants: { get: (id) => combatants.find((c) => c.id === id) ?? null, contents: combatants },
    getFlag: (scope, key) => (scope === M && key in store ? structuredClone(store[key]) : undefined),
    setFlag: async (scope, key, value) => { store[key] = merge(store[key] && typeof value === "object" ? store[key] : {}, structuredClone(value)); return true; },
    unsetFlag: async (scope, key) => { delete store[key]; return true; },
  };
}
const T = { id: "pc1", isDefeated: false };
const A = { id: "pc2", isDefeated: false };
const B = { id: "pc3", isDefeated: false };

describe("isolate", () => {
  it("writes unnoticed in both directions for each ally and records the window", async () => {
    const combat = combatWith({}, [T, A, B]);
    const r = await isolate(combat, T, [A, B], 24, { worldTime: 1000 });
    expect(r.pairs).toBe(4);
    expect(combat.store.detection).toEqual({ pc1: { pc2: "unnoticed", pc3: "unnoticed" }, pc2: { pc1: "unnoticed" }, pc3: { pc1: "unnoticed" } });
    expect(combat.store.isolation.pc1).toMatchObject({ allyIds: ["pc2", "pc3"], untilWorldTime: 1024 });
  });
  it("a target with no allies writes nothing and records nothing", async () => {
    const combat = combatWith({}, [T]);
    expect((await isolate(combat, T, [], 24, { worldTime: 0 })).pairs).toBe(0);
    expect(combat.store.detection).toBeUndefined();
    expect(combat.store.isolation).toBeUndefined();
  });
  it("never throws: a failing write is reported", async () => {
    const combat = combatWith({}, [T, A]);
    combat.setFlag = async () => { throw new Error("nope"); };
    const r = await isolate(combat, T, [A], 24, { worldTime: 0 });
    expect(r.pairs).toBe(0);
    expect(r.error).toMatch(/nope/);
  });
});

describe("releaseIsolation", () => {
  it("restores exactly the pairs it wrote, each to its previous state, keeping unrelated pairs", async () => {
    const combat = combatWith({ detection: { pc2: { pc1: "hidden" }, pc9: { pc1: "undetected" } } }, [T, A, B]);
    await isolate(combat, T, [A, B], 24, { worldTime: 0 });
    expect(combat.store.detection.pc2.pc1).toBe("unnoticed");
    await releaseIsolation(combat, "pc1");
    expect(combat.store.detection.pc2.pc1).toBe("hidden"); // it was in the matrix before
    expect(combat.store.detection.pc1.pc2).toBe("observed"); // it was not
    expect(combat.store.detection.pc9.pc1).toBe("undetected"); // untouched
    expect(combat.store.isolation).toBeUndefined();
  });
  it("drops the detection flag when it was absent before and only observed pairs remain", async () => {
    const combat = combatWith({}, [T, A]);
    await isolate(combat, T, [A], 24, { worldTime: 0 });
    await releaseIsolation(combat, "pc1");
    expect(combat.store.detection).toBeUndefined();
    expect(combat.store.isolation).toBeUndefined();
  });
  it("two overlapping isolations: a shared pair stays until the last one ends, then returns to its original state", async () => {
    const combat = combatWith({}, [T, A, B]);
    await isolate(combat, T, [A, B], 24, { worldTime: 0 }); // pc1<->pc2, pc1<->pc3
    await isolate(combat, A, [T, B], 24, { worldTime: 0 }); // pc2<->pc1 (shared), pc2<->pc3
    await releaseIsolation(combat, "pc1");
    expect(combat.store.detection.pc2.pc1).toBe("unnoticed"); // still isolated through pc2's record
    expect(combat.store.detection.pc1.pc2).toBe("unnoticed");
    await releaseIsolation(combat, "pc2");
    expect(combat.store.detection).toBeUndefined();
  });
  it("a release with no record does nothing and never throws", async () => {
    const combat = combatWith({}, [T]);
    await expect(releaseIsolation(combat, "pc1")).resolves.toEqual({ released: false });
  });
});

describe("sweepIsolations", () => {
  it("releases records past their window and those whose target is defeated, and keeps the rest", async () => {
    const dead = { id: "pc4", isDefeated: true };
    const combat = combatWith({}, [T, A, B, dead]);
    await isolate(combat, T, [A], 24, { worldTime: 0 }); // until 24
    await isolate(combat, B, [A], 100, { worldTime: 0 }); // until 100
    await isolate(combat, dead, [A], 100, { worldTime: 0 });
    const swept = await sweepIsolations(combat, 30);
    expect(swept.sort()).toEqual(["pc1", "pc4"]);
    expect(Object.keys(combat.store.isolation)).toEqual(["pc3"]);
    expect(combat.store.detection.pc3.pc2).toBe("unnoticed");
    expect(combat.store.detection.pc1.pc2).toBe("observed");
  });
  it("a combat with no isolation is a no-op", async () => {
    expect(await sweepIsolations(combatWith({}, [T]), 1e9)).toEqual([]);
  });
});

describe("the hooks", () => {
  const fakeHooks = () => { const on = {}; return { on, hooks: { on: (name, fn) => { on[name] = fn; } } }; };
  it("updateWorldTime sweeps expired records on the active GM only", async () => {
    const combat = combatWith({}, [T, A]);
    await isolate(combat, T, [A], 24, { worldTime: 0 });
    const { on, hooks } = fakeHooks();
    registerIsolationHooks(hooks, { isGm: () => false, worldTime: () => 99, combats: () => [combat] });
    await on.updateWorldTime();
    expect(combat.store.isolation).toBeDefined(); // not the GM: nothing
    const gm = fakeHooks();
    registerIsolationHooks(gm.hooks, { isGm: () => true, worldTime: () => 99, combats: () => [combat] });
    await gm.on.updateWorldTime();
    expect(combat.store.isolation).toBeUndefined();
  });
  it("updateCombatant sweeps only when `defeated` changed", async () => {
    const combat = combatWith({}, [T, A]);
    await isolate(combat, T, [A], 24, { worldTime: 0 });
    const { on, hooks } = fakeHooks();
    registerIsolationHooks(hooks, { isGm: () => true, worldTime: () => 1, combats: () => [combat] });
    T.isDefeated = true;
    try {
      on.updateCombatant(T, { initiative: 3 });
      await new Promise((r) => setTimeout(r, 0));
      expect(combat.store.isolation).toBeDefined();
      on.updateCombatant(T, { defeated: true });
      await new Promise((r) => setTimeout(r, 0));
      expect(combat.store.isolation).toBeUndefined();
    } finally { T.isDefeated = false; }
  });
  it("module.mjs registers them through safeRegister, and dungeon-combat.mjs passes isolate and alliesOf in the strike-save core", () => {
    expect(readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8")).toMatch(/safeRegister\("registerIsolationHooks", \(\) => registerIsolationHooks\(Hooks\)\)/);
    expect(readCombatSource()).toMatch(/alliesOf: \(c, who\) => isolationAlliesOf\(c, who, sameSideAs\), isolate: isolateFromAllies/);
  });
});
