import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, executeSpellstrike, computeSpellstrikeVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture, real } from "./helpers/magus-fixture.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";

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

// #1871: Devastating Spellstrike -- the emanation after the Spellstrike.
describe("Devastating Spellstrike's emanation", () => {
  class FakeDamageRoll {
    constructor(formula) { this.formula = formula; this.total = Number.parseInt(String(formula).replace(/[()]/g, ""), 10); }
    async evaluate() { return this; }
  }
  const effectItem = { slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" };

  /** orc (target) at (1,0); enemies e-diag (2,1) and e-side (2,0) are adjacent to it, e-far (3,0) is 10 ft away,
   * ally (1,1) and the defeated d-dead (0,1) are adjacent to it too. */
  function dev({ level = 4, spell, strikeOutcomes = ["success"], stance = null, options = [], optionsThrow = false, extraFoes = [] } = {}) {
    globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
    const strike = scriptedStrike("longsword", strikeOutcomes);
    const sp = spell ?? spellDoc("ray-of-frost", { rank: 0 });
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0 });
    const diag = targetFixture({ id: "e-diag", gx: 2, gy: 1 });
    const side = targetFixture({ id: "e-side", gx: 2, gy: 0 });
    const far = targetFixture({ id: "e-far", gx: 3, gy: 0 });
    const dead = targetFixture({ id: "d-dead", gx: 0, gy: 1 });
    dead.isDefeated = true;
    const ally = makeCombatant({ id: "ally", gx: 1, gy: 1, disposition: -1 });
    const foes = [orc, diag, side, far, dead, ally, ...extraFoes];
    const base = magusSetup({ strikes: [strike], spells: [sp], feats: [real("devastating-spellstrike")], foes, picks: [] });
    const actor = base.magus.actor;
    actor.system.details = { level: { value: level } };
    actor.itemTypes.effect = stance ? [stance] : [];
    actor.getRollOptions = optionsThrow ? () => { throw new Error("no options"); } : () => options;
    const entries = computeSpellstrikeVocabularyEntries(actor, [{ id: "orc", name: "orc", hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, token: orc.token, actor: orc.actor }], 3, {
      featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
    });
    const entry = entries.find((e) => e.baseSlug === "spellstrike:devastating-spellstrike" && e.spellId === sp.id);
    base.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = entry ? [{ type: "feat", slug: entry.slug, targetId: "orc", rationale: "r" }] : [];
    return { ...base, strike, spell: sp, orc, diag, side, far, dead, ally, entry, id: entry ? `feat:${entry.itemId}:orc:${entry.slug}` : null };
  }
  const gmText = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m?.content ?? "")).join("\n");
  const damaged = (c) => c.actor.applyDamage.mock.calls.map(([a]) => a);
  const hitBy = (c) => damaged(c).filter((a) => a.damage instanceof FakeDamageRoll);

  it("is offered and performs: the two adjacent living enemies take 2 cold damage at level 4; nobody else does", async () => {
    const { combat, id, entry, orc, diag, side, far, dead, ally, magus } = dev({ level: 4 });
    expect(entry).toBeTruthy();
    await applyAgentDecision(combat, "mag", id, "r");
    // the target took only the spell's own damage (the Spellstrike's), not an emanation roll
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(orc.actor.applyDamage.mock.calls[0][0].damage.formula).not.toBe("2[cold]");
    for (const c of [diag, side]) {
      expect(c.actor.applyDamage).toHaveBeenCalledTimes(1);
      expect(damaged(c)[0].damage.formula).toBe("2[cold]");
      expect(damaged(c)[0].token).toBe(c.token);
    }
    for (const c of [far, dead, ally, magus]) expect(c.actor.applyDamage).not.toHaveBeenCalled();
  });

  it.each([[8, "2[cold]"], [9, "3[cold]"], [14, "4[cold]"], [19, "5[cold]"]])("level %i deals %s", async (level, formula) => {
    const { combat, id, diag } = dev({ level });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(damaged(diag)[0].damage.formula).toBe(formula);
  });

  it("a multi-type spell uses its first damage type and the GM note names it", async () => {
    const fire = spellDoc("ray-of-frost", { rank: 0 });
    fire.system.damage = { 0: { formula: "2d4", type: "fire", kinds: ["damage"] }, 1: { formula: "1d4", type: "cold", kinds: ["damage"] } };
    const { combat, id, diag } = dev({ spell: fire });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(damaged(diag)[0].damage.formula).toBe("2[fire]");
    expect(gmText()).toMatch(/several damage types \(fire, cold\); the emanation uses the first, fire/);
  });

  it("in the Arcane Cascade stance the emanation damage gains the stance's status bonus (1, 2 or 3)", async () => {
    const plain = dev({ stance: effectItem, options: ["feature:spellstrike"] });
    await applyAgentDecision(plain.combat, "mag", plain.id, "r");
    expect(damaged(plain.diag)[0].damage.formula).toBe("3[cold]"); // 2 + 1
    const spec = dev({ stance: effectItem, options: ["feature:weapon-specialization"] });
    await applyAgentDecision(spec.combat, "mag", spec.id, "r");
    expect(damaged(spec.diag)[0].damage.formula).toBe("4[cold]"); // 2 + 2
    const greater = dev({ level: 19, stance: effectItem, options: ["feature:weapon-specialization", "feature:greater-weapon-specialization"] });
    await applyAgentDecision(greater.combat, "mag", greater.id, "r");
    expect(damaged(greater.diag)[0].damage.formula).toBe("8[cold]"); // 5 + 3
  });

  it("an unreadable Arcane Cascade bonus is skipped with a GM note, never an error", async () => {
    const { combat, id, diag } = dev({ stance: effectItem, optionsThrow: true });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(damaged(diag)[0].damage.formula).toBe("2[cold]");
    expect(gmText()).toMatch(/Arcane Cascade stance but its extra damage could not be read/);
  });

  it("a Strike that misses still resolves the emanation", async () => {
    const { combat, id, diag, side, spell } = dev({ strikeOutcomes: ["failure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.rollDamage).not.toHaveBeenCalled();
    expect(hitBy(diag)).toHaveLength(1);
    expect(hitBy(side)).toHaveLength(1);
  });

  it("a critical-failure Strike (the spell disrupted) still resolves the emanation", async () => {
    const { combat, id, diag } = dev({ strikeOutcomes: ["criticalFailure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(hitBy(diag)).toHaveLength(1);
  });

  it("a cast that fails to start resolves nothing and restores the charge", async () => {
    const { combat, id, diag, side, magus } = dev();
    magus.actor.spellcasting.contents[0].cast.mockRejectedValueOnce(new Error("no slot"));
    await applyAgentDecision(combat, "mag", id, "r");
    expect(diag.actor.applyDamage).not.toHaveBeenCalled();
    expect(side.actor.applyDamage).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(combat, "mag")).toBe(true);
  });

  it("the Spellstrike's own damage and records are unchanged by the emanation", async () => {
    const { combat, id, orc, spell } = dev();
    await applyAgentDecision(combat, "mag", id, "r");
    expect(spell.rollDamage).toHaveBeenCalledTimes(1);
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(1);
    const last = turnState(combat).lastAction;
    expect(last.type).toBe("spellstrike");
    expect(last.spellstrike).toMatchObject({ hit: true, targetIds: ["orc"], damageTypes: ["cold"] });
    expect(turnState(combat).actionsRemaining).toBe(1);
  });

  it("resistance on a victim is left to the system's own damage application (the roll carries the type)", async () => {
    const { combat, id, diag } = dev();
    await applyAgentDecision(combat, "mag", id, "r");
    expect(diag.actor.applyDamage.mock.calls[0][0]).toMatchObject({ token: diag.token });
    expect(damaged(diag)[0].damage.formula).toContain("[cold]");
  });

  it("a failing damage application on one victim is reported and the others still take damage", async () => {
    const { combat, id, diag, side } = dev();
    diag.actor.applyDamage.mockRejectedValueOnce(new Error("boom"));
    await applyAgentDecision(combat, "mag", id, "r");
    expect(side.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(gmText()).toMatch(/emanation damage to e-diag failed -- apply 2 cold by hand/);
  });

  it("a victim reduced to 0 hit points is handled through the defeat seam", async () => {
    const { combat, id, diag } = dev();
    diag.actor.applyDamage.mockImplementationOnce(async () => { diag.actor.system.attributes.hp.value = 0; });
    diag.toggleDefeated = vi.fn(async () => { diag.isDefeated = true; });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(diag.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

// #1873: Double Spellstrike -- two spells, one Strike.
describe("executing Double Spellstrike", () => {
  const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
  const doubleAction = (value = 1) => ({
    id: "id-double-spellstrike", slug: "double-spellstrike", name: "Double Spellstrike", type: "action",
    system: {
      actionType: { value: "action" }, actions: { value: 2 }, traits: { value: ["magus"] },
      frequency: { max: 1, per: "day", value }, description: { value: AUDIT.find((r) => r.slug === "double-spellstrike").description },
    },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  });
  const ray = (rank = 6, attackOutcome = null) => spellDoc("ray-of-frost", { rank, attackOutcome });
  const daze = (rank = 4) => spellDoc("daze", { rank });
  const arc = (rank = 4) => spellDoc("telekinetic-projectile", { rank });

  /** A level-19 magus with `spells`, the Double Spellstrike action, and an orc one square away. */
  function dsetup({ spells = [ray(), daze()], strikeOutcomes = ["success"], saveOutcome = "failure", freq = 1, slots = {}, mapIncrement = 0, pairFilter = () => true } = {}) {
    const strike = scriptedStrike("longsword", strikeOutcomes);
    const orc = targetFixture({ id: "orc", gx: 1, gy: 0, saveOutcome });
    const action = doubleAction(freq);
    const base = magusSetup({ strikes: [strike], spells, feats: [action], foes: [orc], picks: [], mapIncrement });
    base.entry.system.slots = slots;
    base.magus.actor.level = 19;
    base.magus.actor.system.details = { level: { value: 19 } };
    const entries = computeSpellstrikeVocabularyEntries(base.magus.actor, [{ id: "orc", name: "orc", hasLineOfSight: true, distanceSquares: 1, distanceFeet: 5, token: orc.token, actor: orc.actor }], 3, {
      featureCtx: { spellstrikeCharged: true, lastAction: null, lastSpellstrike: null }, gridDistanceFt: 5, adjacent: () => true,
    });
    const offered = entries.filter((e) => e.baseSlug === "spellstrike:double-spellstrike");
    const pair = offered.find(pairFilter);
    base.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = pair ? [{ type: "feat", slug: pair.slug, targetId: "orc", rationale: "r" }] : [];
    const candidate = pair && { id: `feat:${pair.itemId}:orc:${pair.slug}`, type: "feat", ...pair, slug: pair.baseSlug, traits: [] };
    return { ...base, strike, orc, action, spells, pair, offered, candidate, id: candidate?.id };
  }
  const casts = (magus) => magus.actor.spellcasting.contents[0].cast;
  const gm = () => globalThis.ChatMessage.create.mock.calls.map(([m]) => String(m?.content ?? "")).join("\n");

  it("two attack spells: both cast, one Strike at the current MAP, both damage rolls, attacks 2", async () => {
    const [a, b] = [ray(6), arc(4)];
    const { combat, magus, strike, orc, id, pair } = dsetup({ spells: [a, b], mapIncrement: 1 });
    expect(pair).toBeTruthy();
    await applyAgentDecision(combat, "mag", id, "r");
    expect(casts(magus)).toHaveBeenCalledTimes(2);
    expect(strike.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(strike.variants[0].roll).not.toHaveBeenCalled();
    expect(a.rollAttack).not.toHaveBeenCalled();
    expect(b.rollAttack).not.toHaveBeenCalled();
    expect(a.rollDamage).toHaveBeenCalledTimes(1);
    expect(b.rollDamage).toHaveBeenCalledTimes(1);
    expect(orc.actor.applyDamage).toHaveBeenCalledTimes(2);
    const ts = turnState(combat);
    expect(ts.actionsRemaining).toBe(1);
    expect(ts.mapIncrement).toBe(3); // from 1: one Spellstrike counts two attacks, however many spells
    expect(isSpellstrikeCharged(combat, "mag")).toBe(false);
    expect(ts.lastAction.spellstrike).toMatchObject({ hit: true, spellId: a.id, spellIds: [a.id, b.id], targetIds: ["orc"] });
  });

  it("a critical hit doubles both spells", async () => {
    const [a, b] = [ray(6), arc(4)];
    const { combat, id } = dsetup({ spells: [a, b], strikeOutcomes: ["criticalSuccess"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(a.roll.alter).toHaveBeenCalledWith(2, 0);
    expect(b.roll.alter).toHaveBeenCalledWith(2, 0);
  });

  it("a miss applies neither spell but both slots are spent", async () => {
    const [a, b] = [ray(6), arc(4)];
    const { combat, magus, orc, id } = dsetup({ spells: [a, b], strikeOutcomes: ["failure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(a.rollDamage).not.toHaveBeenCalled();
    expect(b.rollDamage).not.toHaveBeenCalled();
    expect(orc.actor.applyDamage).not.toHaveBeenCalled();
    expect(casts(magus)).toHaveBeenCalledTimes(2);
  });

  it("a critical-failure Strike disrupts both spells: both slots spent, no save, no effect", async () => {
    const [a, b] = [ray(6), daze(4)];
    const { combat, magus, orc, id } = dsetup({ spells: [a, b], strikeOutcomes: ["criticalFailure"] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(casts(magus)).toHaveBeenCalledTimes(2);
    expect(orc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(a.rollDamage).not.toHaveBeenCalled();
    expect(b.rollDamage).not.toHaveBeenCalled();
    expect(orc.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("an attack spell plus a save spell: the target rolls one save, not two", async () => {
    const [a, b] = [ray(6), daze(4)];
    const { combat, orc, id } = dsetup({ spells: [a, b] });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(orc.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(a.rollDamage).toHaveBeenCalledTimes(1);
    expect(b.rollDamage).toHaveBeenCalledTimes(1);
  });

  it("the daily use is spent once, after the first cast succeeds", async () => {
    const { combat, action, id } = dsetup();
    await applyAgentDecision(combat, "mag", id, "r");
    expect(action.update).toHaveBeenCalledTimes(1);
    expect(action.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(action.toMessage).toHaveBeenCalledTimes(1);
  });

  it("not offered once the daily use is spent", () => {
    expect(dsetup({ freq: 0 }).offered).toEqual([]);
  });

  it("the first cast throwing restores the charge and spends no use", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { combat, magus, action, strike, candidate } = dsetup();
    casts(magus).mockImplementationOnce(async () => { throw new Error("no slot"); });
    const result = await executeSpellstrike(combat, magus, candidate);
    expect(result.performed).toBe(false);
    expect(isSpellstrikeCharged(combat, "mag")).toBe(true);
    expect(action.update).not.toHaveBeenCalled();
    expect(casts(magus)).toHaveBeenCalledTimes(1);
    expect(strike.variants[0].roll).not.toHaveBeenCalled();
  });

  it("the second cast throwing after the first succeeded: the Strike goes on with the first spell, charge and use stay spent, a GM note names the second", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [a, b] = [ray(6), daze(4)];
    const { combat, magus, action, strike, orc, candidate } = dsetup({ spells: [a, b] });
    casts(magus).mockImplementationOnce(async () => {}).mockImplementationOnce(async () => { throw new Error("fizzled"); });
    const result = await executeSpellstrike(combat, magus, candidate);
    expect(result).toMatchObject({ performed: true, attacks: 2 });
    expect(result.gmNote).toContain("Daze");
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(a.rollDamage).toHaveBeenCalledTimes(1);
    expect(b.rollDamage).not.toHaveBeenCalled();
    expect(orc.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(combat, "mag")).toBe(false);
    expect(action.update).toHaveBeenCalledTimes(1);
    expect(result.spellstrike.spellIds).toEqual([a.id]);
  });

  it("the second spell is skipped when the first defeats the target; its slot is still spent", async () => {
    const [a, b] = [ray(6), arc(4)];
    const { combat, magus, orc, id } = dsetup({ spells: [a, b] });
    orc.actor.applyDamage.mockImplementationOnce(async () => { orc.isDefeated = true; });
    await applyAgentDecision(combat, "mag", id, "r");
    expect(casts(magus)).toHaveBeenCalledTimes(2);
    expect(a.rollDamage).toHaveBeenCalledTimes(1);
    expect(b.rollDamage).not.toHaveBeenCalled();
  });

  describe("a stale pick spends nothing", () => {
    const stale = async (mut) => {
      const s = dsetup();
      mut(s);
      const result = await executeSpellstrike(s.combat, s.magus, s.candidate);
      return { ...s, result };
    };
    const nothingSpent = (s) => {
      expect(s.result.performed).toBe(false);
      expect(casts(s.magus)).not.toHaveBeenCalled();
      expect(s.action.update).not.toHaveBeenCalled();
      expect(s.strike.variants[0].roll).not.toHaveBeenCalled();
      expect(isSpellstrikeCharged(s.combat, "mag")).toBe(true);
    };
    it("the combined rank is now over 10", async () => {
      nothingSpent(await stale(({ spells, candidate }) => {
        spells[1].system.level = { value: 5 };
        candidate.secondSpellRank = 5;
      }));
    });
    it("the same spell twice with one slot left", async () => {
      nothingSpent(await stale(({ spells, candidate, entry }) => {
        entry.system.prepared = { value: "spontaneous" };
        entry.system.slots = { slot6: { value: 1, max: 3 } };
        Object.assign(candidate, { secondSpellId: candidate.spellId, secondSpellRank: candidate.spellRank });
      }));
    });
    it("the daily use gone between the offer and the execution", async () => {
      nothingSpent(await stale(({ action }) => { action.system.frequency.value = 0; }));
    });
    it("the second spell no longer eligible", async () => {
      nothingSpent(await stale(({ spells }) => { spells[1].system.time = { value: "3" }; }));
    });
    it("the Spellstrike already spent", async () => {
      const s = dsetup();
      s.combat.setFlag("pf2e-dungeon-crawl", "agentFeatureState", { harmed: {}, oath: {}, course: {}, spellstrike: { mag: { charged: false } } });
      const result = await executeSpellstrike(s.combat, s.magus, s.candidate);
      expect(result.performed).toBe(false);
      expect(casts(s.magus)).not.toHaveBeenCalled();
      expect(s.action.update).not.toHaveBeenCalled();
    });
  });
});
