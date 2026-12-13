// #2283 Task 2: the Penetrating Fire executor, driven through the REAL decision path (getPendingAgentTurn ->
// applyAgentDecision -> executeGunslingerFeat -> executePenetratingFire -> the real rollAndApplyStrikeAtVariant, with real
// cover input from the scene). Real feat text, real sizes and ACs (goblin warrior sm AC 16, ogre warrior lg AC 17), a real
// flintlock pistol. The Strike's variant roll is scripted (attack total, natural d20, the outcome the system would flag) and
// its damage()/critical() return damage-roll stand-ins in both the plain (async alter) and the live (sync alter) shape.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";
import { pfSetup } from "./helpers/penetrating-fire-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => vi.restoreAllMocks());

const GOBLIN = [{ id: "near", at: [2, 0], creature: "goblin" }, { id: "far", at: [4, 0], creature: "goblin" }];
const OGRE_FAR = [{ id: "near", at: [2, 0], creature: "goblin" }, { id: "far", at: [5, 0], creature: "ogre" }];
const OGRE_NEAR = [{ id: "near", at: [2, 0], creature: "ogre" }, { id: "far", at: [5, 0], creature: "goblin" }];

/** Picks the offered Penetrating Fire entry the way the model does, and returns the real candidate and the decision id. */
async function pick(s) {
  const entry = (await getPendingAgentTurn(s.combat)).featVocabulary.find((e) => e.gunslingerKind === "penetratingFire");
  if (!entry) throw new Error("Penetrating Fire was not offered");
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === "penetratingFire");
  return { entry, candidate, pickId: `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` };
}
const decide = async (s) => { const p = await pick(s); await applyAgentDecision(s.combat, "gs", p.pickId, "r"); return p; };
const run = async (s) => { const p = await pick(s); return executeGunslingerFeat(s.combat, s.gunslinger, p.candidate); };
const damageArg = (foe) => foe.actor.applyDamage.mock.calls.map(([a]) => a);

describe.each([["plain (async alter)", false], ["live (sync alter)", true]])("Penetrating Fire, %s damage rolls", (_label, live) => {
  it("one attack roll against each AC: a hit on the near foe and a miss on the far one; damage rolled once, applied to the foe hit only", async () => {
    const s = pfSetup({ foes: OGRE_FAR, live, attack: { total: 16, natural: 9, outcome: "success" } }); // near goblin AC 16 hit, far ogre AC 17 missed
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(result.results.map((r) => [r.targetId, r.tone])).toEqual([["near", "success"], ["far", "failure"]]);
    expect(result.strikeRecords).toEqual([{ slug: "flintlock-pistol", targetId: "near", outcome: "success" }, { slug: "flintlock-pistol", targetId: "far", outcome: "failure" }]);
    expect(s.calls.damage).toHaveBeenCalledTimes(1);
    expect(s.foes.near.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foes.far.actor.applyDamage).not.toHaveBeenCalled();
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1); // one attack roll
  });

  it("a miss on the near foe and a hit on the far one: the damage is rolled once, for the far foe", async () => {
    const s = pfSetup({ foes: OGRE_NEAR, live, attack: { total: 16, natural: 9, outcome: "failure" } }); // near ogre AC 17 missed, far goblin AC 16 hit
    const result = await run(s);
    expect(result.results.map((r) => [r.targetId, r.tone])).toEqual([["near", "failure"], ["far", "success"]]);
    expect(s.calls.damage).toHaveBeenCalledTimes(1);
    expect(s.calls.critical).not.toHaveBeenCalled();
    expect(s.foes.near.actor.applyDamage).not.toHaveBeenCalled();
    expect(damageArg(s.foes.far)).toMatchObject([{ token: s.foes.far.token, outcome: "success" }]);
    expect(damageArg(s.foes.far)[0].damage.total).toBe(6);
  });

  it("a hit on both takes the very same roll once", async () => {
    const s = pfSetup({ foes: GOBLIN, live, attack: { total: 18, natural: 12, outcome: "success" } });
    await run(s);
    expect(s.calls.damage).toHaveBeenCalledTimes(1);
    expect(s.calls.critical).not.toHaveBeenCalled();
    const [nearDamage] = damageArg(s.foes.near);
    const [farDamage] = damageArg(s.foes.far);
    expect(farDamage.damage).toBe(nearDamage.damage); // the same roll object
    expect(farDamage).toMatchObject({ token: s.foes.far.token, outcome: "success" });
    expect(nearDamage.damage.alter).not.toHaveBeenCalled();
  });

  it("a normal hit on the near foe and a critical hit on the far one: the far foe takes the same dice doubled", async () => {
    const s = pfSetup({ foes: OGRE_NEAR, live, attack: { total: 26, natural: 12, outcome: "success" } }); // near ogre AC 17: +9 hit; far goblin AC 16: +10 critical
    const result = await run(s);
    expect(result.results[1]).toMatchObject({ targetId: "far", tone: "success" });
    expect(s.calls.damage).toHaveBeenCalledTimes(1);
    const [nearDamage] = damageArg(s.foes.near);
    const [farDamage] = damageArg(s.foes.far);
    expect(nearDamage.damage.total).toBe(6);
    expect(farDamage.outcome).toBe("criticalSuccess");
    expect(farDamage.damage.total).toBe(12);
    expect(nearDamage.damage.alter).toHaveBeenCalledWith(2, 0);
  });

  it("a critical hit on the near foe and a normal hit on the far one: the far foe takes the crit roll halved back to one hit", async () => {
    const s = pfSetup({ foes: OGRE_FAR, live, attack: { total: 26, natural: 14, outcome: "criticalSuccess" } }); // near goblin AC 16: +10 crit; far ogre AC 17: +9 hit
    const result = await run(s);
    expect(result.results.map((r) => r.tone)).toEqual(["success", "success"]);
    expect(s.calls.critical).toHaveBeenCalledTimes(1);
    expect(s.calls.damage).not.toHaveBeenCalled(); // damage rolled once, and that once was the crit roll
    const [nearDamage] = damageArg(s.foes.near);
    const [farDamage] = damageArg(s.foes.far);
    expect(nearDamage.damage.total).toBe(12);
    expect(farDamage.outcome).toBe("success");
    expect(farDamage.damage.total).toBe(6);
  });

  it("a critical hit on both applies the one crit roll to each", async () => {
    const s = pfSetup({ foes: GOBLIN, live, attack: { total: 27, natural: 15, outcome: "criticalSuccess" } });
    await run(s);
    expect(s.calls.critical).toHaveBeenCalledTimes(1);
    const [nearDamage] = damageArg(s.foes.near);
    const [farDamage] = damageArg(s.foes.far);
    expect(farDamage.damage).toBe(nearDamage.damage);
    expect(farDamage.outcome).toBe("criticalSuccess");
  });

  it("a miss on both rolls and applies no damage", async () => {
    const s = pfSetup({ foes: GOBLIN, live, attack: { total: 8, natural: 4, outcome: "failure" } });
    const result = await run(s);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(s.calls.damage).not.toHaveBeenCalled();
    expect(s.calls.critical).not.toHaveBeenCalled();
    expect(s.foes.near.actor.applyDamage).not.toHaveBeenCalled();
    expect(s.foes.far.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("a natural 20 lifts the far foe's degree one step, a natural 1 lowers it", async () => {
    const lifted = pfSetup({ foes: OGRE_FAR, live, attack: { total: 17, natural: 20, outcome: "criticalSuccess" } }); // far ogre AC 17: success, +1 for the natural 20
    const liftedResult = await run(lifted);
    expect(damageArg(lifted.foes.far)[0].outcome).toBe("criticalSuccess");
    expect(liftedResult.results[1].text).toMatch(/critical/i);
    const lowered = pfSetup({ foes: GOBLIN, live, attack: { total: 18, natural: 1, outcome: "failure" } }); // far goblin AC 16: success, -1 for the natural 1
    await run(lowered);
    expect(lowered.foes.far.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("the far foe's AC carries the cover it still has (a cover item behind the near foe) but not the near foe's lesser cover", async () => {
    const withItem = pfSetup({ foes: GOBLIN, live, covers: [[3, 0]], attack: { total: 17, natural: 12, outcome: "success" } }); // far AC 16 + 2 (standard from the item) = 18
    await run(withItem);
    expect(withItem.foes.far.actor.applyDamage).not.toHaveBeenCalled();
    expect(withItem.foes.near.actor.applyDamage).toHaveBeenCalledTimes(1);
    const open = pfSetup({ foes: GOBLIN, live, attack: { total: 16, natural: 12, outcome: "success" } }); // far AC stays 16: the near foe's lesser cover (+1) is ignored
    await run(open);
    expect(open.foes.far.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("MAP: the Strike rolls at the turn's penalty once and the penalty rises two steps; one round is spent", async () => {
    const s = pfSetup({ foes: GOBLIN, live, mapIncrement: 0, attack: { total: 18, natural: 12, outcome: "success" } });
    await decide(s);
    expect(s.strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).mapIncrement).toBe(2);
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(s.weapon.subitems[0].quantity).toBe(0);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    const later = pfSetup({ foes: GOBLIN, live, mapIncrement: 1, attack: { total: 18, natural: 12, outcome: "success" } });
    await decide(later);
    expect(later.strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(later.strike.variants[0].roll).not.toHaveBeenCalled();
    expect(turnState(later.combat).mapIncrement).toBe(3);
  });

  it("the card names both targets, the one roll, each degree and the damage taken", async () => {
    const s = pfSetup({ foes: OGRE_FAR, live, attack: { total: 18, natural: 12, outcome: "success" } });
    const result = await run(s);
    expect(result.results[0].text).toMatch(/success/);
    expect(result.results[1].text).toMatch(/success/);
    expect(result.results[1].text).toMatch(/6 damage/);
    expect(result.gmNote).toContain("18");
    expect(result.gmNote).toMatch(/once/);
  });
});

describe("Penetrating Fire re-reads the pick when it executes", () => {
  const spent = (s) => s.weapon.consumeAmmo.mock.calls.length + s.strike.variants.reduce((n, v) => n + v.roll.mock.calls.length, 0);
  it("a far foe defeated since the pick: not performed, nothing spent", async () => {
    const s = pfSetup({ foes: GOBLIN });
    const p = await pick(s);
    s.foes.far.isDefeated = true;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, p.candidate)).toEqual({ performed: false });
    expect(spent(s)).toBe(0);
  });
  it("the near foe no longer in the line (it moved): the pair no longer holds", async () => {
    const s = pfSetup({ foes: GOBLIN });
    const p = await pick(s);
    s.foes.near.token.y = 2 * 100;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, p.candidate)).toEqual({ performed: false });
    expect(spent(s)).toBe(0);
  });
  it("the weapon emptied since the pick: not performed", async () => {
    const s = pfSetup({ foes: GOBLIN });
    const p = await pick(s);
    s.weapon.subitems[0].quantity = 0;
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, p.candidate)).toEqual({ performed: false });
    expect(spent(s)).toBe(0);
  });
  it("a wall appearing between the shooter and the far foe: not performed", async () => {
    const s = pfSetup({ foes: GOBLIN });
    const p = await pick(s);
    s.combat.scene.walls = { contents: [{ move: 20, door: 0, ds: 0, c: [3 * 100, -100, 3 * 100, 100] }] };
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, p.candidate)).toEqual({ performed: false });
    expect(spent(s)).toBe(0);
  });
  it("a far foe that is not a known opponent: not performed", async () => {
    const s = pfSetup({ foes: GOBLIN });
    const p = await pick(s);
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, { ...p.candidate, secondTargetId: "nobody" })).toEqual({ performed: false });
    expect(await executeGunslingerFeat(s.combat, s.gunslinger, { ...p.candidate, secondTargetId: undefined })).toEqual({ performed: false });
    expect(spent(s)).toBe(0);
  });
});

describe("Penetrating Fire through applyAgentDecision (the game's entry)", () => {
  it("executes the picked pair: both foes take the one roll, two attacks are charged and two actions spent", async () => {
    const s = pfSetup({ foes: GOBLIN, attack: { total: 18, natural: 12, outcome: "success" } });
    const before = turnState(s.combat).actionsRemaining;
    await decide(s);
    expect(s.calls.damage).toHaveBeenCalledTimes(1);
    expect(s.foes.near.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.foes.far.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).actionsRemaining).toBe(before - 2);
    expect(turnState(s.combat).mapIncrement).toBe(2);
  });
});
