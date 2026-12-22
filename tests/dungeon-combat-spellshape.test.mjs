// #1120: the cast executors apply a pending spellshape's modification at the
// executor boundary (stubs), the pending-turn candidate list carries it, and a
// cast that fails to start keeps the record and spends nothing. Spellshape
// slugs/modifications here are FIXTURES; nothing real is allowlisted.
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  applyAgentDecision, getPendingAgentTurn, castSpellAndApplySave, castAreaSpellAndApplySaves, castAttackSpellAndApplyRoll,
  applySpellshapeEffects, setSpellshapeDeps,
} from "../scripts/dungeon-combat.mjs";
import { applyModificationToCast } from "../scripts/spellshape-state.mjs";
import { FEAT_ALLOWLIST, FEAT_STATE_META } from "../scripts/feat-action-allowlist.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

const EXTRA = { kind: "extraDice", dice: "1d6", damageType: "fire" };
const RIDER = { kind: "addRider", appliesTo: { save: "will", singleTarget: true }, onFailure: { slug: "stupefied", value: 2, durationRounds: 1 }, onCriticalFailure: { slug: "stupefied", value: 3, durationRounds: 1 } };
const castOpts = (modification, candidate = { type: "cast", save: "reflex", basic: true }) => applyModificationToCast({ candidate, modification });

function stubGlobals() {
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: async () => {}, getWhisperRecipients: () => [] };
  globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, packs: { get: () => undefined }, time: { worldTime: 0 } };
  class DamageRoll {
    constructor(formula) { this.formula = formula; this.total = 7; }
    async evaluate() { return this; }
    async alter(mult) { return { total: 7 * mult, formula: this.formula, mult }; }
  }
  globalThis.CONFIG = { Dice: { rolls: [DamageRoll] }, PF2E: { effectTraits: {} } };
}

const baseRoll = () => ({ total: 10, alter: async (mult) => ({ total: 10 * mult, mult }) });
function caster({ rollDamage = async () => baseRoll(), casts = [] } = {}) {
  const spell = { id: "spell1", name: "Test Spell", system: { damage: { d1: { type: "fire" } } }, rollDamage };
  const combat = { round: 1, turn: 0, combatants: [], getFlag: () => undefined, setFlag: async () => {} };
  const c = { id: "mage", name: "Mage", combat, actor: { spellcasting: { contents: [{ id: "entry1", statistic: { dc: { value: 20 } }, cast: async () => { casts.push("cast"); }, spells: { contents: [spell] } }] } } };
  combat.combatants = [c];
  return c;
}
function target(id, outcome, save = "reflex") {
  const damage = [];
  const increase = vi.fn(async () => {});
  return {
    id, name: id, token: {}, damage, increase,
    actor: {
      conditions: [], getCondition: () => null, increaseCondition: increase, isImmuneTo: () => false,
      saves: { [save]: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); } } },
      applyDamage: async (a) => { damage.push(a); },
    },
  };
}

beforeEach(() => {
  stubGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("castSpellAndApplySave with a spellshape", () => {
  it("extra dice: a second damage instance is rolled and applied with the SAME basic-save scaling (failure: full)", async () => {
    const t = target("t1", "failure");
    await castSpellAndApplySave(caster(), t, "spell1", "entry1", "reflex", castOpts(EXTRA));
    expect(t.damage).toHaveLength(2);
    expect(t.damage[1].damage).toMatchObject({ formula: "(1d6)[fire]" });
    expect(t.damage[0].damage.total).toBe(10);
  });
  it("extra dice halve on a success and are skipped on a critical success, like the spell's own damage", async () => {
    const half = target("t1", "success");
    await castSpellAndApplySave(caster(), half, "spell1", "entry1", "reflex", castOpts(EXTRA));
    expect(half.damage[1].damage).toMatchObject({ mult: 0.5 });
    const none = target("t2", "criticalSuccess");
    await castSpellAndApplySave(caster(), none, "spell1", "entry1", "reflex", castOpts(EXTRA));
    expect(none.damage).toHaveLength(0);
  });
  it("addRider: stupefied 2 (1 round) on a failed save, stupefied 3 on a critical failure, nothing on a success", async () => {
    const applied = [];
    setSpellshapeDeps({ applyDegree: async (_c, _m, _i, tgt, degree) => { applied.push([tgt.id, degree.conditions]); return "ok"; } });
    const will = { type: "cast", save: "will", basic: false };
    await castSpellAndApplySave(caster(), target("a", "failure", "will"), "spell1", "entry1", "will", castOpts(RIDER, will));
    await castSpellAndApplySave(caster(), target("b", "criticalFailure", "will"), "spell1", "entry1", "will", castOpts(RIDER, will));
    await castSpellAndApplySave(caster(), target("c", "success", "will"), "spell1", "entry1", "will", castOpts(RIDER, will));
    setSpellshapeDeps(null);
    expect(applied).toEqual([
      ["a", [{ slug: "stupefied", value: 2, durationSeconds: 6 }]],
      ["b", [{ slug: "stupefied", value: 3, durationSeconds: 6 }]],
    ]);
  });
  it("regression: with no spellshape the damage path is byte-for-byte what it was (one damage application)", async () => {
    const t = target("t1", "failure");
    expect(await castSpellAndApplySave(caster(), t, "spell1", "entry1", "reflex")).toBe("failure");
    expect(t.damage).toHaveLength(1);
    const same = target("t2", "failure");
    await castSpellAndApplySave(caster(), same, "spell1", "entry1", "reflex", null);
    expect(same.damage).toHaveLength(1);
  });
  it("a modification failing mid-way is logged and the spell's own result stands", async () => {
    const t = target("t1", "failure");
    globalThis.CONFIG.Dice.rolls = [class { constructor() { throw new Error("boom"); } }];
    expect(await castSpellAndApplySave(caster(), t, "spell1", "entry1", "reflex", castOpts(EXTRA))).toBe("failure");
    expect(t.damage).toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("castAreaSpellAndApplySaves with a spellshape", () => {
  it("applies the extra damage per target with that target's own outcome", async () => {
    const a = target("a", "failure");
    const b = target("b", "success");
    const out = await castAreaSpellAndApplySaves(caster(), [a, b], "spell1", "entry1", "reflex", {}, castOpts(EXTRA, { type: "castArea", save: "reflex", basic: true }));
    expect(out.map((o) => o.outcome)).toEqual(["failure", "success"]);
    expect(a.damage[1].damage).toMatchObject({ formula: "(1d6)[fire]" });
    expect(b.damage[1].damage).toMatchObject({ mult: 0.5 });
  });
  it("regression: no spellshape, one application each", async () => {
    const a = target("a", "failure");
    await castAreaSpellAndApplySaves(caster(), [a], "spell1", "entry1", "reflex", {});
    expect(a.damage).toHaveLength(1);
  });
});

describe("castAttackSpellAndApplyRoll with a spellshape", () => {
  function atkTarget(outcome) {
    const t = target("t1", outcome);
    t.actor.attributes = {};
    return t;
  }
  function attackCaster() {
    const c = caster();
    const spell = c.actor.spellcasting.contents[0].spells.contents[0];
    spell.rollAttack = async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: spell.__outcome } } }, rolls: [{ dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] }); };
    return { c, spell };
  }
  it("a hit adds the extra damage; a crit doubles it; a miss adds nothing", async () => {
    for (const [outcome, mult, count] of [["success", null, 2], ["criticalSuccess", 2, 2], ["failure", null, 0]]) {
      const { c, spell } = attackCaster();
      spell.__outcome = outcome;
      const t = atkTarget(outcome);
      await castAttackSpellAndApplyRoll(c, t, "spell1", "entry1", castOpts(EXTRA, { type: "castAttack" }));
      expect(t.damage).toHaveLength(count);
      if (mult) expect(t.damage[1].damage).toMatchObject({ mult });
    }
  });
  it("regression: no spellshape, a hit applies exactly one damage", async () => {
    const { c, spell } = attackCaster();
    spell.__outcome = "success";
    const t = atkTarget("success");
    await castAttackSpellAndApplyRoll(c, t, "spell1", "entry1");
    expect(t.damage).toHaveLength(1);
  });
});

describe("applySpellshapeEffects", () => {
  it("is a no-op for a null cast and never throws", async () => {
    await expect(applySpellshapeEffects({ cast: null })).resolves.toBeUndefined();
    await expect(applySpellshapeEffects({ cast: { extraDamage: [{ dice: "1d6", damageType: "fire" }] }, target: null, outcome: "failure", kind: "save" })).resolves.toBeUndefined();
  });
});

// --- full stack: a real single-target spell candidate through the pending turn -------------------------

function spellActor({ createSave = true, foeGx = 1, range = "30 feet", area = null } = {}) {
  const spell = {
    id: "sp1", slug: "burn", name: "Burn", system: {
      traits: { value: [] }, level: { value: 1 }, location: {}, area, target: { value: "1 creature" }, time: { value: "2" }, range: { value: range },
      defense: { save: { statistic: "reflex", basic: true } }, damage: { d1: { type: "fire" } },
    },
    rollDamage: async () => baseRoll(),
    damageKinds: new Set(["damage"]), // the live shape (#3385)
  };
  const entry = { id: "e1", tradition: "arcane", system: { prepared: { value: "innate" } }, statistic: { dc: { value: 20 } }, cast: vi.fn(async () => {}), spells: { contents: [spell] } };
  const weapon = makeWeapon({ id: "w", slug: "fist" });
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 0, disposition: -1, type: "character", actions: [makeStrike(weapon)] });
  attacker.actor.spellcasting = { contents: [entry] };
  attacker.actor.level = 5;
  attacker.actor.getActiveTokens = () => [{}];
  const foe = makeCombatant({ id: "opp", gx: foeGx, gy: 0, disposition: 1 });
  Object.assign(foe.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false });
  foe.actor.saves = createSave ? { reflex: { roll: async () => { game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); } } } : {};
  foe.actor.applyDamage = vi.fn(async () => {});
  foe.toggleDefeated = vi.fn(async () => {});
  const combat = makeCombat(attacker, [foe], { picks: [] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  attacker.combat = combat;
  return { attacker, foe, combat, entry };
}

describe("spellshape through the pending turn (#1120)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.CONFIG.Dice = { rolls: [class { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  });
  const withPending = (combat, pendingSpellshape) => { combat.getFlag(MODULE_ID, "agentTurnState").pendingSpellshape = pendingSpellshape; };

  it("regression: with no pending record the spell candidate is exactly the same as before the feature", async () => {
    const { combat } = spellActor();
    const cast = (await getPendingAgentTurn(combat)).candidates.find((c) => c.type === "cast");
    expect(cast).toMatchObject({ id: "cast:burn:opp", cost: 2, save: "reflex", basic: true, summary: "Burn vs opp" });
    expect(cast).not.toHaveProperty("spellshape");
  });
  it("with a pending record the cast is rewritten, others stay, and casting it consumes the record and applies the modification", async () => {
    const { combat, foe } = spellActor();
    withPending(combat, { slug: "test-shape", modification: EXTRA, setAtAction: 1 });
    const pending = await getPendingAgentTurn(combat);
    const cast = pending.candidates.find((c) => c.type === "cast");
    expect(cast.spellshape.modification).toEqual(EXTRA);
    expect(cast.summary).toBe("Burn vs opp [Test Shape: +1d6 fire damage]");
    expect(pending.candidates.some((c) => c.type === "endTurn")).toBe(true);
    await applyAgentDecision(combat, "atk", cast.id, "r");
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(2);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, pendingSpellshape: null });
    // history: the cast records which spellshape it consumed (GM-only field)
    const rec = combat.getFlag(MODULE_ID, "agentLog").find((r) => r.candidateId === cast.id);
    expect(rec.spellshape).toEqual({ slug: "test-shape", consumedBy: "Burn vs opp" });
  });
  it("#3385: a single-target spell (area null) and its spellshape extra damage pass no area-damage option", async () => {
    const want = [];
    const { combat, foe } = spellActor({ area: null });
    withPending(combat, { slug: "test-shape", modification: EXTRA, setAtAction: 1 });
    const pending = await getPendingAgentTurn(combat);
    const cast = pending.candidates.find((c) => c.type === "cast");
    await applyAgentDecision(combat, "atk", cast.id, "r");
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(2);
    for (const [args] of foe.actor.applyDamage.mock.calls) expect([...args.rollOptions]).toEqual(want);
  });
  it("a cast that fails to start keeps the record, spends no action and posts a GM note", async () => {
    const { combat, entry } = spellActor({ createSave: false });
    withPending(combat, { slug: "test-shape", modification: EXTRA, setAtAction: 1 });
    const cast = (await getPendingAgentTurn(combat)).candidates.find((c) => c.type === "cast");
    await applyAgentDecision(combat, "atk", cast.id, "r");
    expect(entry.cast).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, pendingSpellshape: { slug: "test-shape" } });
    expect(ChatMessage.create).toHaveBeenCalled();
  });
  it("ending the turn with the spellshape unused clears it", async () => {
    const { combat } = spellActor();
    withPending(combat, { slug: "test-shape", modification: EXTRA, setAtAction: 1 });
    await getPendingAgentTurn(combat);
    combat.nextTurn = vi.fn(async () => {});
    game.combats.has = () => true;
    await applyAgentDecision(combat, "atk", "endTurn", "r");
    expect(turnState(combat).pendingSpellshape).toBeNull();
  });
});

// --- setting the record: an allowlisted spellshape feat ------------------------------------------------

const SHAPE_SLUG = "test-dizzy";
const REACH_TEXT = "<p>You can extend your spells' range. If the next action you use is to Cast a Spell that has a range, increase that spell's range by 30 feet. As is standard for increasing spell ranges, if the spell normally has a range of touch, you extend its range to 30 feet.</p>";
const DIZZY_TEXT = "<p>Your spell leaves a foe's head spinning and unable to concentrate. If your next action is to Cast a Spell that requires a Will saving throw and targets a single creature, the target is Stupefied 2 for 1 round if it fails its saving throw (or Stupefied 3 on a critical failure).</p>";
describe("setting the pending spellshape (#1120)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    FEAT_ALLOWLIST.caster.add(SHAPE_SLUG);
    FEAT_STATE_META[SHAPE_SLUG] = { modification: RIDER };
    return () => { FEAT_ALLOWLIST.caster.delete(SHAPE_SLUG); delete FEAT_STATE_META[SHAPE_SLUG]; };
  });
  const feat = (text = DIZZY_TEXT) => ({
    id: "ss1", slug: SHAPE_SLUG, name: "Test Dizzy", type: "feat", uuid: "Actor.atk.Item.ss1", img: "x.webp",
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["wizard", "concentrate", "spellshape"] }, frequency: null, selfEffect: null, rules: [], description: { value: text } },
    flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  });
  function setup(text) {
    const f = feat(text);
    const s = spellActor();
    s.attacker.actor.itemTypes.feat = [f];
    s.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "feat", slug: SHAPE_SLUG, targetId: null, rationale: "r" }];
    return { ...s, f };
  }
  it("is offered as a self-targeted candidate; executing it sets the record, spends its action, posts the card and does nothing else", async () => {
    const { combat, foe, f } = setup();
    const c = (await getPendingAgentTurn(combat)).candidates.find((x) => x.kind === "spellshape");
    expect(c).toMatchObject({ id: "feat:ss1", cost: 1, slug: SHAPE_SLUG, modification: RIDER });
    await applyAgentDecision(combat, "atk", "feat:ss1", "r");
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 2, mapIncrement: 0, pendingSpellshape: { slug: SHAPE_SLUG, modification: RIDER, setAtAction: 1 } });
    expect(f.toMessage).toHaveBeenCalled();
    expect(foe.actor.applyDamage).not.toHaveBeenCalled();
    const [record] = combat.getFlag(MODULE_ID, "agentLog");
    expect(record.result.text).toContain("stupefied 2");
    expect(record.spellshape).toEqual({ slug: SHAPE_SLUG });
  });
  it("a second spellshape is not offered while one is pending", async () => {
    const { combat } = setup();
    combat.getFlag(MODULE_ID, "agentTurnState").pendingSpellshape = { slug: "other", modification: RIDER, setAtAction: 1 };
    expect((await getPendingAgentTurn(combat)).candidates.some((x) => x.kind === "spellshape")).toBe(false);
  });
  it("a feat whose reviewed modification has no executor yet (extraTargets) is never offered", async () => {
    FEAT_STATE_META[SHAPE_SLUG] = { modification: { kind: "extraTargets", count: 1 } };
    const { combat } = setup();
    expect((await getPendingAgentTurn(combat)).candidates.some((x) => x.kind === "spellshape")).toBe(false);
  });
  it("an extendRange feat (Reach Spell, #1856) IS offered", async () => {
    FEAT_STATE_META[SHAPE_SLUG] = { modification: { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } } };
    const { combat } = setup(REACH_TEXT);
    expect((await getPendingAgentTurn(combat)).candidates.some((x) => x.kind === "spellshape")).toBe(true);
  });
  it("a spellshape that cannot start (stale re-check) spends nothing", async () => {
    const { combat, attacker } = setup();
    await getPendingAgentTurn(combat);
    delete FEAT_STATE_META[SHAPE_SLUG];
    await applyAgentDecision(combat, "atk", "feat:ss1", "r");
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3 });
    expect(turnState(combat).pendingSpellshape ?? null).toBeNull();
    expect(attacker).toBeTruthy();
  });
});

describe("Reach Spell widening through the pending turn (#1856)", () => {
  beforeEach(() => {
    installGlobals();
    globalThis.game.settings = { get: () => undefined };
    globalThis.CONFIG.Dice = { rolls: [class { constructor(f) { this.formula = f; } async evaluate() { return this; } async alter(m) { return { mult: m }; } }] };
  });
  const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
  const withReach = (combat) => { combat.getFlag(MODULE_ID, "agentTurnState").pendingSpellshape = { slug: "reach-spell", modification: REACH, setAtAction: 1 }; };
  const castOf = async (combat) => (await getPendingAgentTurn(combat)).candidates.find((c) => c.type === "cast");

  it("a 30 ft spell and a target at 40 ft: offered only with Reach Spell pending; at 65 ft never", async () => {
    const near = spellActor({ foeGx: 8 });
    expect(await castOf(near.combat)).toBeUndefined();
    withReach(near.combat);
    expect((await castOf(near.combat)).summary).toBe("Burn vs opp [Reach Spell: +30 ft range]");
    const far = spellActor({ foeGx: 13 });
    withReach(far.combat);
    expect(await castOf(far.combat)).toBeUndefined();
  });
  it("a touch spell and a target at 25 ft: offered only with Reach Spell pending; at 35 ft never; not at all without a record", async () => {
    const none = spellActor({ foeGx: 5, range: "touch" });
    expect(await castOf(none.combat)).toBeUndefined();
    const at25 = spellActor({ foeGx: 5, range: "touch" });
    withReach(at25.combat);
    expect(await castOf(at25.combat)).toBeDefined();
    const at35 = spellActor({ foeGx: 7, range: "touch" });
    withReach(at35.combat);
    expect(await castOf(at35.combat)).toBeUndefined();
  });
  it("a spell with no parseable range (self) is neither offered nor changes anything", async () => {
    const s = spellActor({ foeGx: 2, range: "" });
    withReach(s.combat);
    expect(await castOf(s.combat)).toBeUndefined();
  });
  it("casting the widened candidate runs, consumes the record and spends the action", async () => {
    const { combat, foe, entry } = spellActor({ foeGx: 8 });
    withReach(combat);
    const cast = await castOf(combat);
    await applyAgentDecision(combat, "atk", cast.id, "r");
    expect(entry.cast).toHaveBeenCalled();
    expect(foe.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 1, pendingSpellshape: null });
  });
  it("a target beyond the extended range at cast time is refused: nothing cast, record kept, action not spent", async () => {
    const { combat, foe, entry } = spellActor({ foeGx: 8 });
    withReach(combat);
    const cast = await castOf(combat);
    foe.token.x = 13 * 100; // moved out of the extended range before the cast resolved
    await applyAgentDecision(combat, "atk", cast.id, "r");
    expect(entry.cast).not.toHaveBeenCalled();
    expect(turnState(combat)).toMatchObject({ actionsRemaining: 3, pendingSpellshape: { slug: "reach-spell" } });
  });
  it("Reach Spell pending with no spell candidate available leaves the record and the turn playable", async () => {
    const { combat } = spellActor({ foeGx: 13 });
    withReach(combat);
    const { candidates } = await getPendingAgentTurn(combat);
    expect(candidates.some((c) => c.type === "endTurn")).toBe(true);
    expect(turnState(combat).pendingSpellshape).toMatchObject({ slug: "reach-spell" });
  });
});
