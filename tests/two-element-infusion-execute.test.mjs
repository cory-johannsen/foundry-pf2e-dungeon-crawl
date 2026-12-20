// #2169: executeTwoElementInfusion and executeTwoElementBlast. The system's ElementalBlast class and DamageRoll are faked (every call
// into them is UNVERIFIED LIVE for a combined blast; the single-element sequence is #2494's). The module's own seams (target
// set/restore, dialogs, damage application, the multi-instance roll) are injected.
import { describe, it, expect, vi, afterEach } from "vitest";
import { executeTwoElementInfusion, executeTwoElementBlast } from "../scripts/two-element-blast.mjs";
import { blastItem } from "./helpers/elemental-blast-fixture.mjs";
import { twoElementActor, fireLive, waterLive, firePlain, waterPlain, fakeRoll, DESCRIPTION } from "./helpers/two-element-fixture.mjs";

afterEach(() => vi.restoreAllMocks());

function setup({ configs = [fireLive(), waterLive()], outcome = "success", total = 10, mapIncrement = 0, attack, damage, makeRoll, token = { id: "tok" }, distance = 30, actor, reactToAttack } = {}) {
  const calls = [];
  const blast = {
    item: blastItem(), configs,
    attack: vi.fn(attack ?? (async (a) => { calls.push(["attack", { ...a }]); return { degreeOfSuccess: 2 }; })),
    damage: vi.fn(damage ?? (async (a) => { calls.push(["damage", { ...a }]); return { total, instances: [{ type: "cold" }] }; })),
  };
  const restore = vi.fn(async () => { calls.push(["restore"]); });
  const attacker = { id: "atk", name: "Kin", actor: actor ?? twoElementActor(), token: { id: "atoken" } };
  const target = { id: "foe", name: "Foe", actor: { id: "foeA" }, token: { id: "foeT", object: token } };
  const combat = { combatants: [attacker, target] };
  const deps = {
    makeBlast: vi.fn(() => blast),
    mapIncrement: vi.fn(() => mapIncrement),
    setUserTarget: vi.fn(async (t) => { calls.push(["target", t]); return restore; }),
    suppressDialogs: vi.fn(async (run) => { calls.push(["dialogs-off"]); try { return await run(); } finally { calls.push(["dialogs-on"]); } }),
    outcomeOf: vi.fn(() => outcome),
    applyDamage: vi.fn(async (a) => { calls.push(["apply", a.outcome]); }),
    makeRoll: vi.fn(makeRoll ?? (async (formula) => fakeRoll(formula))),
    postRoll: vi.fn(async () => {}),
    distanceFeet: vi.fn(() => distance),
    ...(reactToAttack ? { reactToAttack: vi.fn(reactToAttack) } : {}),
  };
  return { combat, attacker, target, deps, blast, calls, restore };
}
const cand = (o = {}) => ({ kind: "twoElementBlast", itemId: "eb1", targetId: "foe", elements: ["fire", "water"], damageTypes: ["fire", "cold"], oddHigher: 0, melee: false, cost: 1, ...o });
const names = (calls) => calls.map((c) => c[0]);
const formulaOf = (s) => s.deps.makeRoll.mock.calls[0]?.[0];

describe("executeTwoElementBlast: the split", () => {
  for (const [shape, configs] of [["live", [fireLive(), waterLive()]], ["plain", [firePlain(), waterPlain()]]]) {
    it(`an even total splits equally into two typed instances (${shape} configs)`, async () => {
      const s = setup({ configs, total: 10 });
      const r = await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
      expect(formulaOf(s)).toBe("(5)[fire],(5)[cold]");
      expect(s.deps.applyDamage).toHaveBeenCalledTimes(1);
      const a = s.deps.applyDamage.mock.calls[0][0];
      expect(a.roll.instances).toEqual([{ type: "fire", total: 5 }, { type: "cold", total: 5 }]);
      expect(a).toMatchObject({ outcome: "success", melee: false, target: s.target });
      expect(r).toMatchObject({ performed: true, attacks: 1, tone: "success" });
      expect(r.text).toMatch(/fire/);
      expect(r.text).toMatch(/cold/);
    });
  }
  it("an odd total gives the higher part to the chosen element", async () => {
    const s = setup({ total: 9 });
    await executeTwoElementBlast(s.combat, s.attacker, cand({ oddHigher: 1 }), s.deps);
    expect(formulaOf(s)).toBe("(4)[fire],(5)[cold]");
    const t = setup({ total: 9 });
    await executeTwoElementBlast(t.combat, t.attacker, cand({ oddHigher: 0 }), t.deps);
    expect(formulaOf(t)).toBe("(5)[fire],(4)[cold]");
  });
  it("a critical hit doubles each part AFTER the split, the odd total's higher part going to the chosen element", async () => {
    const s = setup({ total: 9, outcome: "criticalSuccess" });
    await executeTwoElementBlast(s.combat, s.attacker, cand({ oddHigher: 0 }), s.deps);
    expect(formulaOf(s)).toBe("(10)[fire],(8)[cold]");
    expect(s.deps.applyDamage.mock.calls[0][0].outcome).toBe("criticalSuccess");
  });
  it("the system is always asked for the base amount (outcome success), even on a critical hit", async () => {
    const s = setup({ outcome: "criticalSuccess" });
    await executeTwoElementBlast(s.combat, s.attacker, cand({ cost: 2 }), s.deps);
    expect(s.blast.damage.mock.calls[0][0]).toMatchObject({ outcome: "success", actionCost: 2 });
  });
  it("a one-point total is one instance of 1 (the zero part is dropped, no crash)", async () => {
    const s = setup({ total: 1 });
    const r = await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(formulaOf(s)).toBe("(1)[fire]");
    expect(s.deps.applyDamage.mock.calls[0][0].roll.instances).toHaveLength(1);
    expect(r.performed).toBe(true);
    const t = setup({ total: 1 });
    await executeTwoElementBlast(t.combat, t.attacker, cand({ oddHigher: 1 }), t.deps);
    expect(formulaOf(t)).toBe("(1)[cold]");
  });
  it("a critical one-point total is 2 of the one type", async () => {
    const s = setup({ total: 1, outcome: "criticalSuccess" });
    await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(formulaOf(s)).toBe("(2)[fire]");
  });
  it("a zero base total applies nothing", async () => {
    const s = setup({ total: 0 });
    const r = await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.deps.applyDamage).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, attacks: 1 });
  });
  it("two parts of one type share the type", async () => {
    const s = setup({ total: 7, configs: [fireLive(), waterLive({ damageTypes: [{ value: "fire", label: "Fire", icon: "", selected: true }] })] });
    await executeTwoElementBlast(s.combat, s.attacker, cand({ damageTypes: ["fire", "fire"] }), s.deps);
    expect(formulaOf(s)).toBe("(4)[fire],(3)[fire]");
  });
});

describe("executeTwoElementBlast: the combined blast", () => {
  it("attacks and rolls the base damage with the larger-die element's config and the chosen type of it", async () => {
    const s = setup({ mapIncrement: 1 });
    await executeTwoElementBlast(s.combat, s.attacker, cand({ cost: 2 }), s.deps);
    expect(s.calls.find((c) => c[0] === "attack")[1]).toEqual({ element: "water", damageType: "cold", melee: false, mapIncreases: 1 });
    expect(s.calls.find((c) => c[0] === "damage")[1]).toEqual({ element: "water", damageType: "cold", melee: false, outcome: "success", actionCost: 2 });
  });
  it("on a die tie the first element's config is the one used", async () => {
    const s = setup({ configs: [fireLive({ dieFaces: 8 }), waterLive({ dieFaces: 8 })] });
    await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.blast.attack.mock.calls[0][0]).toMatchObject({ element: "fire", damageType: "fire" });
  });
  it("follows the sequence: target set, attack, damage, the roll, apply, restore", async () => {
    const s = setup();
    await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(names(s.calls)).toEqual(["target", "dialogs-off", "attack", "dialogs-on", "dialogs-off", "damage", "dialogs-on", "apply", "restore"]);
  });
  it("the range is the larger of the two (55 ft: fire's 60, not water's 30); 65 ft is out", async () => {
    const near = setup({ distance: 55 });
    expect((await executeTwoElementBlast(near.combat, near.attacker, cand(), near.deps)).performed).toBe(true);
    const far = setup({ distance: 65 });
    expect(await executeTwoElementBlast(far.combat, far.attacker, cand(), far.deps)).toMatchObject({ performed: false, attacks: 0 });
    expect(far.blast.attack).not.toHaveBeenCalled();
  });
  it("a miss applies nothing but still counts (it rolled)", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const s = setup({ outcome });
      const r = await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
      expect(s.blast.damage).not.toHaveBeenCalled();
      expect(s.deps.makeRoll).not.toHaveBeenCalled();
      expect(s.deps.applyDamage).not.toHaveBeenCalled();
      expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
      expect(s.restore).toHaveBeenCalledTimes(1);
    }
  });
  it("the user's target is restored when the attack throws, returns null, or the roll fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = setup({ attack: async () => { throw new Error("No kinetic gate"); } });
    expect(await executeTwoElementBlast(a.combat, a.attacker, cand(), a.deps)).toMatchObject({ performed: false, attacks: 0 });
    expect(a.restore).toHaveBeenCalledTimes(1);
    const b = setup({ attack: async () => null });
    expect(await executeTwoElementBlast(b.combat, b.attacker, cand(), b.deps)).toMatchObject({ performed: false, attacks: 0 });
    expect(b.restore).toHaveBeenCalledTimes(1);
    const c = setup({ makeRoll: async () => { throw new Error("DamageRoll is unavailable"); } });
    const r = await executeTwoElementBlast(c.combat, c.attacker, cand(), c.deps);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect(r.text).toMatch(/damage failed/);
    expect(c.deps.applyDamage).not.toHaveBeenCalled();
    expect(c.restore).toHaveBeenCalledTimes(1);
  });
  it("a reaction after the roll (reactToAttack, #2919) that turns the hit into a miss deals nothing; absent the dep the blast runs as before", async () => {
    const s = setup({ reactToAttack: async () => ({ outcome: "failure", turnedBy: "Shield" }) });
    const r = await executeTwoElementBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.deps.reactToAttack).toHaveBeenCalledTimes(1);
    expect(s.deps.reactToAttack.mock.calls[0][0]).toMatchObject({ outcome: "success", melee: false, target: s.target });
    expect(s.deps.applyDamage).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
    expect(r.text).toMatch(/Shield/);
  });
});

describe("executeTwoElementBlast: everything is re-derived from the live actor (fail-closed, nothing rolled)", () => {
  const nothing = async (s, c = cand()) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await executeTwoElementBlast(s.combat, s.attacker, c, s.deps);
    expect(r).toMatchObject({ performed: false, attacks: 0 });
    expect(s.blast.attack).not.toHaveBeenCalled();
    expect(s.deps.setUserTarget).not.toHaveBeenCalled();
  };
  it("the aura is down, the actor is an NPC, or the feat text changed", async () => {
    await nothing(setup({ actor: twoElementActor({ aura: false }) }));
    await nothing(setup({ actor: twoElementActor({ type: "npc" }) }));
    await nothing(setup({ actor: twoElementActor({ description: DESCRIPTION.replace("two of your", "three of your") }) }));
    await nothing(setup({ actor: twoElementActor({ feat: false }) }));
  });
  it("a config vanished, is no longer ready, or lacks the chosen damage type", async () => {
    await nothing(setup({ configs: [fireLive()] }));
    await nothing(setup({ configs: [fireLive(), waterLive({ ready: false })] }));
    await nothing(setup({ configs: [fireLive(), waterLive()] }), cand({ damageTypes: ["fire", "acid"] }));
  });
  it("the same element twice, a malformed candidate, a missing target or token, or a throwing factory", async () => {
    await nothing(setup(), cand({ elements: ["fire", "fire"] }));
    await nothing(setup(), cand({ elements: undefined }));
    await nothing(setup(), cand({ targetId: "gone" }));
    await nothing(setup({ token: null }));
    const t = setup(); t.deps.makeBlast = vi.fn(() => { throw new Error("Must construct with a PC"); }); await nothing(t);
  });
  it("melee needs an adjacent enemy", async () => {
    await nothing(setup({ distance: 10 }), cand({ melee: true }));
  });
});

describe("executeTwoElementInfusion", () => {
  const combatantOf = (actor) => ({ id: "atk", name: "Kin", actor });
  it("posts the action line for the free action and spends no attack", async () => {
    const r = await executeTwoElementInfusion({}, combatantOf(twoElementActor()), { kind: "twoElementInfusion", itemId: "tei1" });
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(r.text).toMatch(/Two-Element Infusion/);
  });
  it("is not performed when the text changed, the actor has one element, the aura is down or it is an NPC", async () => {
    for (const actor of [twoElementActor({ description: DESCRIPTION.replace("two of your", "three of your") }), twoElementActor({ elements: ["fire"] }), twoElementActor({ aura: false }), twoElementActor({ type: "npc" }), twoElementActor({ feat: false })]) {
      expect(await executeTwoElementInfusion({}, combatantOf(actor), { kind: "twoElementInfusion", itemId: "tei1" })).toMatchObject({ performed: false, attacks: 0 });
    }
    expect(await executeTwoElementInfusion({}, null, {})).toMatchObject({ performed: false });
  });
});
