// #3011: Strike-path parity for the AI Elemental Blast: flat check, cover, Fake Out, counter-Strikes and Shield Block, through the real
// executeElementalBlast with the system's ElementalBlast class faked (unverified live) and the combat core injected as dungeon-combat.mjs wires it.
import { describe, it, expect, vi, afterEach } from "vitest";
import { executeElementalBlast } from "../scripts/elemental-blast.mjs";
import { BLAST_FAKE_OUT_SELECTOR, blastAssistEffectData, blastShieldBlock, blastCounterStrikes, blastFlatCheckMisses, withBlastCover, blastFakeOutExtras, withBlastAssist } from "../scripts/blast-attack-parity.mjs";
import { kineticist, liveConfig, blastItem } from "./helpers/elemental-blast-fixture.mjs";

afterEach(() => vi.restoreAllMocks());

const fakeOut = { slug: "fake-out", label: "Fake Out", modifier: 2, type: "circumstance" };

function setup({ damageType = "fire", core = {}, outcome = "success", attackThrows = false, effectCreateThrows = false } = {}) {
  const log = [];
  const effectDocs = [];
  const actor = kineticist({ aura: true });
  actor.createEmbeddedDocuments = vi.fn(async (_t, data) => {
    if (effectCreateThrows) throw new Error("no create");
    log.push("effect-created");
    return data.map((d) => { const doc = { ...d, delete: vi.fn(async () => { log.push("effect-deleted"); }) }; effectDocs.push(doc); return doc; });
  });
  const blast = {
    item: blastItem(),
    configs: [liveConfig({ damageTypes: [{ value: damageType, label: damageType, icon: "", selected: true }] })],
    attack: vi.fn(async () => { log.push(`attack(effects:${effectDocs.filter((e) => !e.gone).length})`); if (attackThrows) throw new Error("boom"); return { degreeOfSuccess: 2 }; }),
    damage: vi.fn(async () => { log.push("damage"); return { total: 9, instances: [{ type: damageType }] }; }),
  };
  const attacker = { id: "atk", name: "Kin", actor, token: { id: "at" } };
  const target = { id: "foe", name: "Foe", actor: { id: "fa" }, token: { id: "ft", object: { id: "tok" } } };
  const combat = { combatants: [attacker, target] };
  const message = { id: "m1", flags: { pf2e: { context: { action: "elemental-blast", type: "attack-roll", options: ["ranged"], identifier: `fire.${damageType}.ranged.1` } } } };
  const deps = {
    makeBlast: () => blast, mapIncrement: () => 0, distanceFeet: () => 30,
    setUserTarget: vi.fn(async () => { log.push("target"); return async () => { log.push("restore"); }; }),
    suppressDialogs: async (run) => run(),
    outcomeOf: () => outcome,
    attackMessage: () => message,
    reactToAttack: vi.fn(async ({ outcome: o }) => { log.push("ac-reactions"); return { outcome: o, turnedBy: null }; }),
    applyDamage: vi.fn(async (a) => { log.push(`apply(shield:${a.shieldBlocked})`); }),
    parity: core,
  };
  return { combat, attacker, target, deps, blast, log, message, actor, effectDocs };
}
const cand = (o = {}) => ({ kind: "elementalBlast", itemId: "eb1", targetId: "foe", element: "fire", damageType: "fire", melee: false, cost: 1, ...o });

describe("flat check (concealed DC 5 / hidden DC 11)", () => {
  it("a failed flat check is a miss: no roll, no damage, the action is spent, the target is never set", async () => {
    const lightFlatCheckMisses = vi.fn(async () => true);
    const s = setup({ core: { lightFlatCheckMisses } });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(lightFlatCheckMisses).toHaveBeenCalledWith(s.combat, s.attacker, s.target);
    expect(s.blast.attack).not.toHaveBeenCalled();
    expect(s.deps.setUserTarget).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, attacks: 1, tone: "failure" });
    expect(r.text).toMatch(/flat check/);
  });
  it("a passed flat check rolls as before; a throwing flat check is no miss", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const lightFlatCheckMisses of [async () => false, async () => { throw new Error("x"); }]) {
      const s = setup({ core: { lightFlatCheckMisses } });
      const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
      expect(s.blast.attack).toHaveBeenCalledTimes(1);
      expect(r.tone).toBe("success");
    }
  });
});

describe("cover", () => {
  it("the attack roll runs INSIDE the cover wrap, which is entered before it and left after it", async () => {
    const s = setup();
    s.deps.parity = { withCoverBonus: async (_c, _a, _t, roll) => { s.log.push("cover-in"); try { return await roll(); } finally { s.log.push("cover-out"); } } };
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.log.filter((l) => /cover|^attack/.test(l))).toEqual(["cover-in", "attack(effects:0)", "cover-out"]);
  });
  it("the cover is left even when the attack throws; a cover wrap that throws before rolling still rolls", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = setup({ attackThrows: true });
    a.deps.parity = { withCoverBonus: async (_c, _a, _t, roll) => { a.log.push("cover-in"); try { return await roll(); } finally { a.log.push("cover-out"); } } };
    const r = await executeElementalBlast(a.combat, a.attacker, cand(), a.deps);
    expect(r).toMatchObject({ performed: false, attacks: 0 });
    expect(a.log).toContain("cover-out");
    const b = setup();
    b.deps.parity = { withCoverBonus: async () => { throw new Error("cover broke"); } };
    expect(b.blast.attack).not.toHaveBeenCalled();
    const r2 = await executeElementalBlast(b.combat, b.attacker, cand(), b.deps);
    expect(b.blast.attack).toHaveBeenCalledTimes(1);
    expect(r2.tone).toBe("success");
  });
});

describe("Fake Out through a temporary Effect (the system's attack() takes no modifiers)", () => {
  it("the effect carries one FlatModifier on the single named selector, exists DURING the roll, and is removed after it", async () => {
    const preAttackAssist = vi.fn(async () => ({ modifiers: [fakeOut] }));
    const s = setup({ core: { preAttackAssist } });
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(preAttackAssist).toHaveBeenCalledWith(s.combat, s.attacker, s.target, null);
    expect(s.log.filter((l) => /effect|^attack/.test(l))).toEqual(["effect-created", "attack(effects:1)", "effect-deleted"]);
    const data = s.actor.createEmbeddedDocuments.mock.calls[0][1][0];
    expect(data.type).toBe("effect");
    expect(data.system.rules).toEqual([{ key: "FlatModifier", selector: BLAST_FAKE_OUT_SELECTOR, slug: "fake-out", label: "Fake Out", value: 2, type: "circumstance" }]);
    expect(BLAST_FAKE_OUT_SELECTOR).toBe("elemental-blast-attack-roll");
  });
  it("the effect is removed when the attack throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ attackThrows: true, core: { preAttackAssist: async () => ({ modifiers: [fakeOut] }) } });
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.log).toContain("effect-created");
    expect(s.log).toContain("effect-deleted");
    expect(s.effectDocs[0].delete).toHaveBeenCalledTimes(1);
  });
  it("withBlastAssist removes the effect when the roll throws, and rethrows the roll's error", async () => {
    const created = [];
    const combatant = { actor: { createEmbeddedDocuments: async (_t, d) => { const doc = { ...d[0], delete: vi.fn(async () => {}) }; created.push(doc); return [doc]; } } };
    await expect(withBlastAssist({ modifiers: [fakeOut] }, combatant, async () => { throw new Error("roll failed"); })).rejects.toThrow("roll failed");
    expect(created[0].delete).toHaveBeenCalledTimes(1);
  });
  it("no Fake Out (no extras) creates no effect; a failed creation still rolls", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const none = setup({ core: { preAttackAssist: async () => ({}) } });
    await executeElementalBlast(none.combat, none.attacker, cand(), none.deps);
    expect(none.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const bad = setup({ effectCreateThrows: true, core: { preAttackAssist: async () => ({ modifiers: [fakeOut] }) } });
    const r = await executeElementalBlast(bad.combat, bad.attacker, cand(), bad.deps);
    expect(bad.blast.attack).toHaveBeenCalledTimes(1);
    expect(r.tone).toBe("success");
  });
  it("blastAssistEffectData: nothing for no modifiers or a non-numeric one", () => {
    expect(blastAssistEffectData([])).toBeNull();
    expect(blastAssistEffectData([{ modifier: "x" }])).toBeNull();
    expect(blastAssistEffectData([{ slug: "a", label: "A", modifier: -1, type: "circumstance" }]).system.rules[0].value).toBe(-1);
  });
});

describe("attack-triggered counter-Strikes", () => {
  it("run after the AC-bonus reactions, on the message captured right after the roll, with the outcome those left", async () => {
    const applyOtherTriggeredReactions = vi.fn(async () => "failure");
    const s = setup({ core: { applyOtherTriggeredReactions } });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(applyOtherTriggeredReactions).toHaveBeenCalledWith(s.combat, s.attacker, s.target, s.message, "success");
    expect(s.log.indexOf("ac-reactions")).toBeLessThan(s.log.length);
    expect(s.blast.damage).not.toHaveBeenCalled(); // the counter-Strike's penalty turned the hit into a miss
    expect(r.tone).toBe("failure");
    expect(r.text).toMatch(/turned by a counter-Strike/);
  });
  it("the AC reactions receive the same captured message; a throwing counter-Strike check leaves the outcome", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ core: { applyOtherTriggeredReactions: async () => { throw new Error("x"); } } });
    const r = await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(s.deps.reactToAttack.mock.calls[0][0].attackMessage).toBe(s.message);
    expect(r.tone).toBe("success");
  });
  it("blastCounterStrikes without a message or a core function returns the outcome", async () => {
    expect(await blastCounterStrikes({}, {}, {}, {}, { id: "m" }, "success")).toBe("success");
    expect(await blastCounterStrikes({ applyOtherTriggeredReactions: async () => "failure" }, {}, {}, {}, null, "success")).toBe("success");
  });
});

describe("Shield Block (physical damage only)", () => {
  it("an earth (bludgeoning) blast hit is offered Shield Block once, and the damage carries shieldBlocked", async () => {
    const resolveShieldBlockForHit = vi.fn(async () => true);
    const s = setup({ damageType: "bludgeoning", core: { resolveShieldBlockForHit } });
    await executeElementalBlast(s.combat, s.attacker, cand({ element: "fire", damageType: "bludgeoning" }), s.deps);
    expect(resolveShieldBlockForHit).toHaveBeenCalledTimes(1);
    expect(resolveShieldBlockForHit.mock.calls[0][3]).toMatchObject({ total: 9 });
    expect(s.deps.applyDamage.mock.calls[0][0].shieldBlocked).toBe(true);
    expect(s.log.indexOf("damage")).toBeLessThan(s.log.indexOf("apply(shield:true)"));
  });
  it("a fire, cold or electricity blast is never offered Shield Block", async () => {
    for (const damageType of ["fire", "cold", "electricity", "acid"]) {
      const resolveShieldBlockForHit = vi.fn(async () => true);
      const s = setup({ damageType, core: { resolveShieldBlockForHit } });
      await executeElementalBlast(s.combat, s.attacker, cand({ damageType }), s.deps);
      expect(resolveShieldBlockForHit, damageType).not.toHaveBeenCalled();
      expect(s.deps.applyDamage.mock.calls[0][0].shieldBlocked, damageType).toBe(false);
    }
  });
  it("physical types and a miss: bludgeoning and piercing offer it, a miss rolls no damage so none is offered", async () => {
    for (const damageType of ["bludgeoning", "piercing"]) {
      const f = vi.fn(async () => false);
      expect(await blastShieldBlock({ resolveShieldBlockForHit: f }, {}, {}, {}, { total: 5 }, damageType)).toBe(false);
      expect(f).toHaveBeenCalledTimes(1);
    }
    const miss = setup({ damageType: "bludgeoning", outcome: "failure", core: { resolveShieldBlockForHit: vi.fn(async () => true) } });
    await executeElementalBlast(miss.combat, miss.attacker, cand({ damageType: "bludgeoning" }), miss.deps);
    expect(miss.deps.parity.resolveShieldBlockForHit).not.toHaveBeenCalled();
  });
  it("a throwing Shield Block check is not a block", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await blastShieldBlock({ resolveShieldBlockForHit: async () => { throw new Error("x"); } }, {}, {}, {}, { total: 5 }, "bludgeoning")).toBe(false);
    expect(await blastShieldBlock({}, {}, {}, {}, { total: 5 }, "bludgeoning")).toBe(false);
    expect(await blastShieldBlock({ resolveShieldBlockForHit: async () => true }, {}, {}, {}, null, "bludgeoning")).toBe(false);
  });
});

describe("not applicable: Instant Return and Redirecting Shot", () => {
  it("applyAllyAssistReactions is never called for a blast (neither fits: ammunition / a thrown weapon)", async () => {
    const applyAllyAssistReactions = vi.fn(async (_c, _a, _t, _m, o) => o);
    const s = setup({ core: { applyAllyAssistReactions } });
    await executeElementalBlast(s.combat, s.attacker, cand(), s.deps);
    expect(applyAllyAssistReactions).not.toHaveBeenCalled();
  });
});

describe("without a parity core the blast runs exactly as before", () => {
  it("no flat check, cover, effect, counter-Strike or Shield Block", async () => {
    const s = setup({ damageType: "bludgeoning" });
    delete s.deps.parity;
    const r = await executeElementalBlast(s.combat, s.attacker, cand({ damageType: "bludgeoning" }), s.deps);
    expect(r.tone).toBe("success");
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.deps.applyDamage.mock.calls[0][0].shieldBlocked).toBe(false);
  });
  it("the leaf wrappers are inert on an empty core", async () => {
    expect(await blastFlatCheckMisses({}, 1, 2, 3)).toBe(false);
    expect(await blastFakeOutExtras({}, 1, 2, 3)).toEqual({});
    expect(await withBlastCover({}, 1, 2, 3, async () => "rolled")).toBe("rolled");
  });
});
