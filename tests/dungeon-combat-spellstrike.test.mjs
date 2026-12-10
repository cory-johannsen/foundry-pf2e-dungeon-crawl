import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, executeSpellstrike, computeSpellstrikeVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture } from "./helpers/magus-fixture.mjs";

// #1389: executing Spellstrike -- one cast, one Strike at the current MAP, then the
// spell's own effect from the Strike's result (an attack spell) or the target's
// own save (a save spell), two attacks for MAP, the charge spent.

beforeEach(() => installGlobals());

const spellstrikeId = "id-spellstrike";
const pickSlug = (strike, spell) => `spellstrike:${strike.item.slug}:${spell.slug}-r${spell.rank}`;

function setup({ spell, strikeOutcomes = ["success"], saveOutcome = "failure", targetAt = 1, ...rest } = {}) {
  const strike = scriptedStrike("longsword", strikeOutcomes);
  const sp = spell ?? spellDoc("ray-of-frost", { rank: 0, attackOutcome: null });
  const orc = targetFixture({ id: "orc", gx: targetAt, gy: 0, saveOutcome });
  const base = magusSetup({ strikes: [strike], spells: [sp], foes: [orc], picks: [], ...rest });
  const slug = "spellstrike";
  const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [{ id: "orc", name: "orc", hasLineOfSight: true, distanceSquares: targetAt, distanceFeet: targetAt * 5, token: orc.token, actor: orc.actor }], 3, {
    featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
  });
  const entry = entries.find((e) => e.baseSlug === slug && e.spellId === sp.id);
  base.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = entry ? [{ type: "feat", slug: entry.slug, targetId: "orc", rationale: "r" }] : [];
  return { ...base, strike, spell: sp, orc, entry, id: entry ? `feat:${spellstrikeId}:orc:${entry.slug}` : null };
}

describe("executing Spellstrike with an attack spell", () => {
  it("casts once, Strikes at the current MAP, and applies the spell damage on the Strike's own hit", async () => {
    const { combat, entry, strike, spell, orc, id } = setup({ strikeOutcomes: ["success"], mapIncrement: 1 });
    expect(entry).toBeTruthy();
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.rollAttack).not.toHaveBeenCalled(); // the Strike's roll is the spell attack roll
    expect(strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(strike.variants[0].roll).not.toHaveBeenCalled();
    expect(spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(spell.roll.alter).not.toHaveBeenCalled();
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("a critical hit doubles the spell damage", async () => {
    const { combat, spell, orc, id } = setup({ strikeOutcomes: ["criticalSuccess"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.roll.alter).toHaveBeenCalledWith(2, 0);
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("a miss applies no spell damage but still spends the cast", async () => {
    const { combat, entry: _e, spell, orc, id, magus } = setup({ strikeOutcomes: ["failure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.rollDamage).not.toHaveBeenCalled();
    expect(orc.actor.applyDamage).not.toHaveBeenCalled();
    expect(magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
  });

  it("spends the slot exactly once, the charge, two actions and two attacks", async () => {
    const { combat, magus, id } = setup();
    expect(isSpellstrikeCharged(combat, "mag")).toBe(true);
    await applyAgentDecision(combat, "mag", id, "r");
    expect(magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(combat, "mag")).toBe(false);
    const ts = turnState(combat);
    expect(ts.actionsRemaining).toBe(1);
    expect(ts.mapIncrement).toBe(2);
  });

  it("records lastAction.spellstrike for follow-up feats and the Strike for Strike-gated ones", async () => {
    const { combat, id } = setup({ strikeOutcomes: ["success"] });
    await applyAgentDecision(combat, "mag", id, "r");
    const last = turnState(combat).lastAction;
    expect(last.type).toBe("spellstrike");
    expect(last.spellstrike).toMatchObject({ hit: true, spellRank: 0, fromSlot: false, damageTypes: ["cold"], targetIds: ["orc"], mapVariant: 0 });
    expect(last.strike).toMatchObject({ targetId: "orc", hit: true });
  });

  it("a missed Spellstrike records hit: false and no damaged targets", async () => {
    const { combat, id } = setup({ strikeOutcomes: ["failure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(turnState(combat).lastAction.spellstrike).toMatchObject({ hit: false, targetIds: [] });
  });

  it("a leveled spell is recorded as cast from a slot", async () => {
    const { combat, id } = setup({ spell: spellDoc("ray-of-frost", { rank: 2 }) });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(turnState(combat).lastAction.spellstrike).toMatchObject({ spellRank: 2, fromSlot: true });
  });
});

describe("executing Spellstrike with a save spell", () => {
  const daze = () => spellDoc("daze", { rank: 0 });

  it("the target saves normally and takes the spell's basic-save damage", async () => {
    const { combat, orc, spell, id } = setup({ spell: daze(), strikeOutcomes: ["success"], saveOutcome: "failure" });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(orc.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
  });

  it("a save spell still takes effect when the Strike misses (but not on a critical failure)", async () => {
    const { combat, orc, id } = setup({ spell: daze(), strikeOutcomes: ["failure"], saveOutcome: "failure" });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(orc.actor.saves.will.roll).toHaveBeenCalledTimes(1);
  });

  it("a critical-failure Strike disrupts the spell: slot spent, no save, no effect, charge spent", async () => {
    const { combat, orc, spell, magus, id } = setup({ spell: daze(), strikeOutcomes: ["criticalFailure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(magus.actor.spellcasting.contents[0].cast).toHaveBeenCalledTimes(1);
    expect(orc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(spell.rollDamage).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(combat, "mag")).toBe(false);
    expect(turnState(combat).mapIncrement).toBe(2);
  });
});

describe("a stale Spellstrike pick (executor re-check)", () => {
  const direct = async (mut) => {
    const s = setup();
    const candidate = { id: s.id, type: "feat", kind: "spellstrike", itemId: spellstrikeId, slug: "spellstrike", name: "Spellstrike", cost: 2, targetId: "orc", weaponSlug: "longsword", spellId: s.spell.id, entryId: "e1", spellRank: 0, traits: [] };
    mut?.(s, candidate);
    const result = await executeSpellstrike(s.combat, s.magus, candidate);
    return { ...s, result };
  };

  it("performs on the happy path", async () => {
    const { result } = await direct();
    expect(result).toMatchObject({ performed: true, attacks: 2 });
  });

  it("charge already spent: nothing spent", async () => {
    const { result, magus, strike } = await direct(({ combat }) => combat.setFlag("pf2e-dungeon-crawl", "agentFeatureState", { harmed: {}, oath: {}, course: {}, spellstrike: { mag: { charged: false } } }));
    expect(result.performed).toBe(false);
    expect(magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
    expect(strike.variants[0].roll).not.toHaveBeenCalled();
  });

  it("spell no longer eligible: nothing spent", async () => {
    const { result, magus } = await direct(({ spell }) => { spell.system.time = { value: "3" }; });
    expect(result.performed).toBe(false);
    expect(magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
  });

  it("target gone or out of reach: nothing spent", async () => {
    const gone = await direct(({ orc }) => { orc.isDefeated = true; });
    expect(gone.result.performed).toBe(false);
    const far = await direct(({ orc }) => { orc.token.x = 5 * 100; });
    expect(far.result.performed).toBe(false);
    expect(far.magus.actor.spellcasting.contents[0].cast).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(far.combat, "mag")).toBe(true);
  });

  it("weapon no longer wielded: nothing spent", async () => {
    const { result } = await direct(({ strike }) => { strike.ready = false; });
    expect(result.performed).toBe(false);
  });
});
