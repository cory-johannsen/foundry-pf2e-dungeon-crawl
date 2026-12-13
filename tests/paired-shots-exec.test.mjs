// #2276 Task 2: the Paired Shots executor, driven through the REAL decision path (getPendingAgentTurn -> executeGunslingerFeat ->
// executePairedShots -> the real rollAndApplyStrikeAtVariant, the real held-damage hook, the real buildCombinedDamageRoll). Real
// feat text and real pistols; the Strikes' attack rolls and damage rolls are scripted, in the live (componentTotal a method)
// and the plain damage-instance shape.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { liveWeapon, psSetup, turnState, twoPistols } from "./helpers/paired-shots-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => vi.restoreAllMocks());

/** The offered entry, persisted as the model's pick, and the real candidate the rebuild makes of it. */
async function candidateOf(s, targetId = "orc") {
  const entry = (await getPendingAgentTurn(s.combat)).featVocabulary.find((e) => e.gunslingerKind === "pairedShots" && e.targetId === targetId);
  if (!entry) throw new Error("Paired Shots was not offered");
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  return (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "pairedShots");
}
const run = async (s, targetId) => executeGunslingerFeat(s.combat, s.gunslinger, await candidateOf(s, targetId));
const applied = (s, i = 0) => s.foes[i].actor.applyDamage.mock.calls.map(([a]) => a);

const PIERCE = (total, precision = 0) => ({ type: "piercing", total, precision });

describe.each([["live damage instances (componentTotal a method)", true], ["plain damage instances", false]])("Paired Shots, %s", (_label, live) => {
  it("fires each weapon once at the same target at the turn's current penalty and reports two attacks", async () => {
    const s = psSetup({ live, mapIncrement: 1 });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.rolled.map((r) => [r.weaponId, r.variant])).toEqual([[s.weapons[0].id, 1], [s.weapons[1].id, 1]]); // two identical pistols: each its own Strike, the same MAP
    expect(result.strikeRecords.map((r) => r.targetId)).toEqual(["orc", "orc"]);
  });

  it("two identical pistols that stay loaded after the first shot: each Strike is made by its own action, not by a slug lookup that finds the first twice", async () => {
    const weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 2 }), liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 2 })];
    const s = psSetup({ live, weapons });
    await run(s);
    expect(s.rolled.map((r) => r.weaponId)).toEqual([weapons[0].id, weapons[1].id]);
    expect(weapons.map((w) => w.subitems[0].quantity)).toEqual([1, 1]);
  });

  it("both hit: the damage is combined into ONE application with one instance per type", async () => {
    const s = psSetup({ live, damage: [{ normal: [PIERCE(6), { type: "fire", total: 2 }] }, { normal: [PIERCE(5)] }] });
    await run(s);
    const calls = applied(s);
    expect(calls).toHaveLength(1);
    expect(calls[0].damage.instances.map((i) => [i.type, i.total])).toEqual([["piercing", 11], ["fire", 2]]);
    expect(calls[0].outcome).toBe("success");
  });

  it("a resistance is subtracted once from the combined damage, not once per hit", async () => {
    const s = psSetup({ live, foes: [{ id: "orc", gx: 2, resistances: [{ type: "piercing", value: 5 }] }], damage: [{ normal: [PIERCE(6)] }, { normal: [PIERCE(6)] }] });
    await run(s);
    expect(s.foes[0].actor.applied).toEqual([7]); // 12 - 5 once; per hit it would be 1 + 1
  });

  it("a weakness is added once to the combined damage", async () => {
    const s = psSetup({ live, foes: [{ id: "orc", gx: 2, weaknesses: [{ type: "piercing", value: 3 }] }], damage: [{ normal: [PIERCE(6)] }, { normal: [PIERCE(6)] }] });
    await run(s);
    expect(s.foes[0].actor.applied).toEqual([15]);
  });

  it("one hit applies that Strike's own damage as an ordinary Strike, precision intact; the other Strike's ammunition is still spent", async () => {
    const s = psSetup({ live, outcomes: ["failure", "success"], damage: [{}, { normal: [PIERCE(9, 3)] }] });
    const result = await run(s);
    const calls = applied(s);
    expect(calls).toHaveLength(1);
    expect(calls[0].damage.instances[0].total).toBe(9);
    if (live) expect(calls[0].damage.instances[0].componentTotal("precision")).toBe(3);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.weapons.map((w) => w.subitems[0].quantity)).toEqual([0, 0]);
  });

  it("both miss: no damage, both ammunition spent, still two attacks", async () => {
    const s = psSetup({ live, outcomes: ["failure", "criticalFailure"] });
    const result = await run(s);
    expect(s.foes[0].actor.applyDamage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.weapons.map((w) => w.subitems[0].quantity)).toEqual([0, 0]);
  });

  it("an attack that is a critical failure on one Strike and a hit on the other applies only the hit", async () => {
    const s = psSetup({ live, outcomes: ["criticalFailure", "criticalSuccess"], damage: [{}, { crit: [PIERCE(12)] }] });
    await run(s);
    const calls = applied(s);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ outcome: "criticalSuccess" });
    expect(calls[0].damage.total).toBe(12);
  });

  it("a pistol and a crossbow: each Strike by its own action, damage of both types combined once", async () => {
    const weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })];
    const s = psSetup({ live, weapons, damage: [{ normal: [PIERCE(6)] }, { normal: [PIERCE(4)] }] });
    await run(s);
    expect(s.rolled.map((r) => r.weaponId)).toEqual(weapons.map((w) => w.id));
    expect(applied(s)[0].damage.instances.map((i) => [i.type, i.total])).toEqual([["piercing", 10]]);
  });

  it("a first hit that alone would defeat the target does not skip the second Strike (both shots are simultaneous): both roll, damage combines once", async () => {
    const s = psSetup({ live, foes: [{ id: "orc", gx: 2, hp: 5 }], damage: [{ normal: [PIERCE(6)] }, { normal: [PIERCE(6)] }] });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.rolled).toHaveLength(2);
    expect(applied(s)).toHaveLength(1);
    expect(applied(s)[0].damage.total).toBe(12);
    expect(s.weapons[1].subitems[0].quantity).toBe(0); // the second pistol fired
  });
});

describe("precision damage is added only once, to the attack of the Gunslinger's choice (live-shaped instances)", () => {
  it("both hit normally: precision once, on the first Strike", async () => {
    const s = psSetup({ damage: [{ normal: [PIERCE(11, 3)] }, { normal: [PIERCE(9, 3)] }] });
    await run(s);
    const [call] = applied(s);
    expect(call.damage.instances[0].total).toBe(17); // 11 + (9 - 3)
    expect(call.damage.instances[0].componentTotal("precision")).toBe(3);
  });
  it("one critical hit: precision (already doubled in the critical roll) is kept on the critical hit, stripped from the other", async () => {
    const s = psSetup({ outcomes: ["success", "criticalSuccess"], damage: [{ normal: [PIERCE(9, 3)] }, { crit: [PIERCE(20, 6)] }] });
    await run(s);
    const [call] = applied(s);
    expect(call.damage.instances[0].total).toBe(26); // (9 - 3) + 20
    expect(call.damage.instances[0].componentTotal("precision")).toBe(6);
    expect(call.outcome).toBe("criticalSuccess");
  });
  it("both critical: precision once, on the first critical hit", async () => {
    const s = psSetup({ outcomes: ["criticalSuccess", "criticalSuccess"], damage: [{ crit: [PIERCE(22, 6)] }, { crit: [PIERCE(18, 6)] }] });
    await run(s);
    const [call] = applied(s);
    expect(call.damage.instances[0].total).toBe(34); // 22 + (18 - 6)
    expect(call.damage.instances[0].componentTotal("precision")).toBe(6);
  });
  it("the card names the choice and the once-only resistance", async () => {
    const s = psSetup({ damage: [{ normal: [PIERCE(11, 3)] }, { normal: [PIERCE(9, 3)] }] });
    const result = await run(s);
    const text = [result.text, ...result.results.map((r) => r.text), result.gmNote].filter(Boolean).join("\n");
    expect(text).toMatch(/precision/i);
    expect(text).toMatch(/resistances and weaknesses applied once/i);
  });
});

describe("a pick that no longer holds spends nothing", () => {
  it("a weapon unloaded since the offer", async () => {
    const s = psSetup();
    const candidate = await candidateOf(s);
    s.weapons[1].subitems = [];
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, candidate)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
  it("a target now beyond the shorter weapon's range", async () => {
    const s = psSetup();
    const candidate = await candidateOf(s);
    s.foes[0].token.x = 60 * 100;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, candidate)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
  it("a pair that differs from the pick's pair", async () => {
    const s = psSetup();
    const candidate = await candidateOf(s);
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, { ...candidate, secondWeaponId: "someone-elses-pistol" })).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
  it("a weapon with no ready Strike", async () => {
    const s = psSetup();
    const candidate = await candidateOf(s);
    s.strikes[1].ready = false;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, candidate)).toEqual({ performed: false });
    expect(s.rolled).toHaveLength(0);
  });
  it("the misfire rule being unpinned does not stop a pick (Paired Shots' text has no misfire)", async () => {
    const { setMisfireRule } = await import("../scripts/firearm-state.mjs");
    const s = psSetup();
    const candidate = await candidateOf(s);
    setMisfireRule({ pinned: false });
    try {
      expect((await executeGunslingerFeat(s.combat, s.gunslinger, candidate)).performed).toBe(true);
    } finally {
      setMisfireRule(null);
    }
    expect(s.rolled.length).toBeGreaterThan(0);
  });
});
