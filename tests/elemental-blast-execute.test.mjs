// #2494: executeElementalBlast. The system's ElementalBlast class is faked (every call into it is "unverified live": the
// installed pf2e 8.7.2 source was read, no ready config exists on the live world's only kineticist). The module's own
// seams (target set/restore, dialogs, damage application) are injected.
import { describe, it, expect, vi, afterEach } from "vitest";
import { executeElementalBlast } from "../scripts/elemental-blast.mjs";
import { kineticist, liveConfig, schemaConfig, dts, blastItem } from "./helpers/elemental-blast-fixture.mjs";

afterEach(() => vi.restoreAllMocks());

function setup({ aura = true, configs = [liveConfig()], outcome = "success", mapIncrement = 0, attack, damage, collection = false, token = { id: "tok" }, distance = 30, actor } = {}) {
  const calls = [];
  const blast = {
    item: blastItem(), configs,
    attack: vi.fn(attack ?? (async (a) => { calls.push(["attack", { ...a }]); return { degreeOfSuccess: 2 }; })),
    damage: vi.fn(damage ?? (async (a) => { calls.push(["damage", { ...a }]); return { total: 9, instances: [{ type: "fire" }] }; })),
  };
  const restore = vi.fn(async () => { calls.push(["restore"]); });
  const attacker = { id: "atk", name: "Kin", actor: actor ?? kineticist({ aura }), token: { id: "atoken" } };
  const target = { id: "foe", name: "Foe", actor: { id: "foeA" }, token: { id: "foeT", object: token } };
  const list = [attacker, target];
  const combat = { combatants: collection ? { get: (id) => list.find((c) => c.id === id) ?? null, [Symbol.iterator]: () => list[Symbol.iterator]() } : list };
  const deps = {
    makeBlast: vi.fn(() => blast),
    mapIncrement: vi.fn(() => mapIncrement),
    setUserTarget: vi.fn(async (t) => { calls.push(["target", t]); return restore; }),
    suppressDialogs: vi.fn(async (run) => { calls.push(["dialogs-off"]); try { return await run(); } finally { calls.push(["dialogs-on"]); } }),
    outcomeOf: vi.fn(() => outcome),
    reactToAttack: vi.fn(async ({ outcome: o }) => ({ outcome: o, turnedBy: null })), // #2919
    applyDamage: vi.fn(async (a) => { calls.push(["apply", a.outcome]); }),
    distanceFeet: vi.fn(() => distance),
  };
  return { combat, attacker, target, deps, blast, calls, restore };
}
const cand = (o = {}) => ({ kind: "elementalBlast", itemId: "eb1", targetId: "foe", element: "fire", damageType: "fire", melee: false, cost: 1, ...o });
const names = (calls) => calls.map((c) => c[0]);

describe("executeElementalBlast: the sequence", () => {
  it("sets the user's target, attacks with the MAP, deals damage with the action cost, applies it, then restores the target", async () => {
    const s = setup({ mapIncrement: 1 });
    const r = await executeElementalBlast(s.combat, s.attacker, cand({ cost: 2 }), s.deps);
    expect(names(s.calls)).toEqual(["target", "dialogs-off", "attack", "dialogs-on", "dialogs-off", "damage", "dialogs-on", "apply", "restore"]);
    expect(s.calls[0][1]).toEqual({ id: "tok" }); // the Token object of the enemy
    expect(s.calls.find((c) => c[0] === "attack")[1]).toEqual({ element: "fire", damageType: "fire", melee: false, mapIncreases: 1 });
    expect(s.calls.find((c) => c[0] === "damage")[1]).toEqual({ element: "fire", damageType: "fire", melee: false, outcome: "success", actionCost: 2 });
    expect(r).toMatchObject({ performed: true, attacks: 1, tone: "success" });
    expect(r.text).toMatch(/Elemental Blast/);
  });
  it("clamps the MAP increments to 2 and reads the combat's combatants as a Collection or an Array", async () => {
    for (const collection of [false, true]) {
      const s = setup({ mapIncrement: 5, collection });
      await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
      expect(s.blast.attack.mock.calls[0][0].mapIncreases).toBe(2);
    }
  });
  it("a critical success passes outcome criticalSuccess and the roll is applied as returned (not doubled again)", async () => {
    const s = setup({ outcome: "criticalSuccess" });
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.blast.damage.mock.calls[0][0].outcome).toBe("criticalSuccess");
    const a = s.deps.applyDamage.mock.calls[0][0];
    expect(a).toMatchObject({ outcome: "criticalSuccess", roll: { total: 9 } });
  });
  it("a failure and a critical failure roll no damage and apply nothing, but the attack counts", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const s = setup({ outcome });
      const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
      expect(s.blast.damage).not.toHaveBeenCalled();
      expect(s.deps.applyDamage).not.toHaveBeenCalled();
      expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
      expect(s.restore).toHaveBeenCalledTimes(1);
    }
  });
});

describe("executeElementalBlast: the target is always restored", () => {
  it("when attack throws (nothing rolled: performed false, 0 attacks)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ attack: async () => { throw new Error("No kinetic gate"); } });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.restore).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ performed: false, attacks: 0 });
    expect(s.blast.damage).not.toHaveBeenCalled();
  });
  it("when attack returns null (out of range)", async () => {
    const s = setup({ attack: async () => null });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.restore).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ performed: false, attacks: 0 });
  });
  it("when damage throws (the attack rolled: performed true, 1 attack)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = setup({ damage: async () => { throw new Error("boom"); } });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.restore).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect(s.deps.applyDamage).not.toHaveBeenCalled();
  });
  it("a failing restore does not throw into the turn", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup();
    s.deps.setUserTarget = vi.fn(async () => async () => { throw new Error("gone"); });
    await expect(executeElementalBlast(s.combat, s.attacker, cand(), s.deps)).resolves.toMatchObject({ performed: true });
  });
  it("dialogs are restored when the attack throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ attack: async () => { throw new Error("x"); } });
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(names(s.calls).filter((n) => n === "dialogs-off").length).toBe(names(s.calls).filter((n) => n === "dialogs-on").length);
  });
});

describe("executeElementalBlast: everything is re-derived from the live actor (fail-closed, nothing rolled)", () => {
  const nothing = async (s, c = cand()) => {
    const r = await executeElementalBlast(s.combat, s.attacker, c, s.deps);
    expect(r).toMatchObject({ performed: false, attacks: 0 });
    expect(s.blast.attack).not.toHaveBeenCalled();
    expect(s.deps.setUserTarget).not.toHaveBeenCalled();
  };
  it("the aura is down", async () => nothing(setup({ aura: false })));
  it("the config vanished, is not ready, or no longer carries the damage type", async () => {
    await nothing(setup({ configs: [] }));
    await nothing(setup({ configs: [liveConfig({ ready: false })] }));
    await nothing(setup({ configs: [liveConfig({ damageTypes: dts("cold") })] }));
    await nothing(setup({ configs: [liveConfig({ element: "water" })] }));
  });
  it("the actor is not a character, the factory throws, the enemy has no canvas token, or the enemy is out of reach", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await nothing(setup({ actor: kineticist({ type: "npc" }) }));
    const t = setup(); t.deps.makeBlast = vi.fn(() => { throw new Error("Must construct with a PC"); }); await nothing(t);
    await nothing(setup({ token: null }));
    await nothing(setup({ distance: 65 })); // ranged beyond range.max
    await nothing(setup({ distance: 10 }), cand({ melee: true })); // melee, not adjacent
    await nothing(setup(), cand({ targetId: "gone" }));
  });
  it("the schema/compendium-shaped config still matches", async () => {
    const s = setup({ configs: [schemaConfig({ element: "air" })] });
    const r = await executeElementalBlast(s.combat, s.attacker, cand({ element: "air", damageType: "slashing" }), s.deps);
    expect(r.performed).toBe(true);
  });
});

describe("executeElementalBlast: the AC-bonus reactions after the roll (#2919)", () => {
  it("calls reactToAttack once, after the attack and before the damage, with the rolled outcome, melee and damage type", async () => {
    const s = setup();
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.deps.reactToAttack).toHaveBeenCalledTimes(1);
    expect(s.deps.reactToAttack.mock.calls[0][0]).toMatchObject({ combat: s.combat, combatant: s.attacker, target: s.target, outcome: "success", melee: false, damageType: "fire" });
    expect(s.deps.reactToAttack.mock.invocationCallOrder[0]).toBeGreaterThan(s.blast.attack.mock.invocationCallOrder[0]);
    expect(s.deps.reactToAttack.mock.invocationCallOrder[0]).toBeLessThan(s.blast.damage.mock.invocationCallOrder[0]);
  });
  it("a hit turned into a miss rolls and applies no damage, and the card names the reaction", async () => {
    const s = setup();
    s.deps.reactToAttack = vi.fn(async () => ({ outcome: "failure", turnedBy: "Wing Deflection" }));
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.blast.damage).not.toHaveBeenCalled();
    expect(s.deps.applyDamage).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
    expect(r.text).toMatch(/a miss \(turned by Wing Deflection\)\.$/);
  });
  it("an unturned hit deals the same damage", async () => {
    const s = setup({ outcome: "criticalSuccess" });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.blast.damage.mock.calls[0][0].outcome).toBe("criticalSuccess");
    expect(r.text).toMatch(/a critical hit, 9 fire damage\./);
  });
  it("a failing or garbage reaction answer never blocks the blast", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const react of [async () => { throw new Error("boom"); }, async () => null, async () => ({ outcome: "nonsense" })]) {
      const s = setup();
      s.deps.reactToAttack = vi.fn(react);
      const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
      expect(s.deps.applyDamage).toHaveBeenCalledTimes(1);
      expect(r.text).not.toMatch(/turned by/);
    }
  });
  it("a miss is not offered to the reactions' card text twice: a rolled miss stays a plain miss", async () => {
    const s = setup({ outcome: "failure" });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(r.text).toMatch(/a miss\.$/);
  });
});
