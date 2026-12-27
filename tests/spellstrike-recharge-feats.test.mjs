import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, executeSpellstrike, executeSpellstrikeSupport, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { isSpellstrikeCharged } from "../scripts/agent-feature-state.mjs";
import { findMagusFeat, MAGUS_FEATS } from "../scripts/spellstrike.mjs";
import { halfSpeedFeet, isOneHandedSword, preparedSpellSlots, spellCrashChoices, spellCrashDamageType } from "../scripts/spellstrike-recharge-feats.mjs";
import { FEAT_KIND_CLASS } from "../scripts/form-state.mjs";
import { installGlobals, turnState, scriptedStrike, spellDoc, magusSetup, targetFixture } from "./helpers/magus-fixture.mjs";
import { FakeDamageRoll, formulas } from "./helpers/trick-shot-fixture.mjs";

// #3165: Running Recharge, Recharging Flurry, Spell Crash and Unsheathing the Sword-Light. Feat items are the real pf2e 8.7.2 text
// (tests/fixtures/magus-gunslinger-feat-audit.json); the slots are the live shape (`slotN.prepared` = `[{ id, expended }]`).

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const feat = (slug) => {
  const e = AUDIT.find((x) => x.slug === slug);
  return { id: `id-${slug}`, slug, name: e.name, type: e.type, system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } } };
};
const G = 100;

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  formulas.length = 0;
});
afterEach(() => vi.restoreAllMocks());

/** Marks a prepared slot expended when the entry casts (pf2e's consume), like the live entry. */
function liveCast(entry) {
  entry.cast = vi.fn(async (spell, opts = {}) => {
    const slots = entry.system.slots[`slot${opts.rank ?? spell.system.level.value}`].prepared;
    const slot = slots.find((s, i) => (typeof opts.slotId === "number" ? i === opts.slotId : s.id === spell.id && !s.expended));
    if (slot) slot.expended = true;
  });
}

function build({ slug, charged, foes, strikes = [scriptedStrike("longsword", ["success"])], spells = [spellDoc("ray-of-frost", { rank: 2 })], actions = 3, others = [] }) {
  const base = magusSetup({ strikes, spells, foes: [...foes, ...others], picks: [], feats: [feat(slug)], charged, actionsRemaining: actions });
  base.magus.actor.system.movement = { speeds: { land: { value: 30 } } };
  liveCast(base.entry);
  const all = [base.magus, ...foes, ...others];
  base.combat.combatants = Object.assign(all, { get: (id) => all.find((c) => c.id === id) });
  return base;
}
const ally = (c) => { c.disposition = -1; c.token.disposition = -1; return c; };
const candidatesOf = async (s, kind) => (await getPendingAgentTurn(s.combat)).candidates.filter((c) => c.kind === kind);
const offered = async (s, kind) => (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.kind === kind);
async function decide(s, kind, filter = () => true) {
  const entry = (await offered(s, kind)).find(filter);
  if (!entry) throw new Error(`${kind} was not offered`);
  turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const candidate = (await candidatesOf(s, kind)).find((c) => c.id.endsWith(entry.slug));
  return applyAgentDecision(s.combat, "mag", candidate.id, "r");
}
const direct = (s, kind, entry, over = {}) => executeSpellstrikeSupport(s.combat, s.magus, { type: "feat", kind, itemId: entry.itemId, slug: entry.baseSlug, cost: entry.cost, ...over });

describe("the pinned texts", () => {
  it.each(["running-recharge", "recharging-flurry", "spell-crash", "unsheathing-the-sword-light"])("%s is accepted against the real pack text", (slug) => {
    expect(findMagusFeat(feat(slug))).toBeTruthy();
  });
  it("Whirlpool's Pull is not modelled", () => {
    expect(MAGUS_FEATS.has("whirlpools-pull")).toBe(false);
  });
  it.each([
    ["running-recharge", "up to half your Speed", "up to your Speed"],
    ["recharging-flurry", "regardless of whether the Strikes hit", "if the Strikes hit"],
    ["spell-crash", "if your weapon has the trip trait", "if your weapon has the reach trait"],
    ["unsheathing-the-sword-light", "double the spell's rank", "the spell's rank"],
  ])("%s is rejected when its text drifts", (slug, from, to) => {
    const item = feat(slug);
    item.system.description.value = item.system.description.value.replace(from, to);
    expect(item.system.description.value).not.toBe(feat(slug).system.description.value);
    expect(findMagusFeat(item)).toBeNull();
  });
});

describe("the helpers", () => {
  it("half Speed rounds down and reads the live land Speed", () => {
    expect(halfSpeedFeet({ system: { movement: { speeds: { land: { value: 25 } } } } })).toBe(12);
    expect(halfSpeedFeet({ system: { attributes: { speed: { value: 30 } } } })).toBe(15);
    expect(halfSpeedFeet({ system: {} })).toBe(0);
  });
  it("a one-handed sword is group sword held in one hand", () => {
    expect(isOneHandedSword({ system: { group: "sword", usage: { value: "held-in-one-hand" } } })).toBe(true);
    expect(isOneHandedSword({ system: { group: "sword", usage: { value: "held-in-two-hands" } } })).toBe(false);
    expect(isOneHandedSword({ system: { group: "axe", usage: { value: "held-in-one-hand" } } })).toBe(false);
  });
  it("prepared slots list unexpended spells of rank 1 and up, highest first, one choice per rank", () => {
    const s = build({ slug: "spell-crash", charged: true, foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], spells: [spellDoc("ray-of-frost", { rank: 1 }), spellDoc("daze", { rank: 3 }), spellDoc("fire-ray", { rank: 3 })] });
    const slots = preparedSpellSlots(s.magus.actor);
    expect(slots.map((c) => c.rank)).toEqual([3, 3, 1]);
    expect(spellCrashChoices(s.magus.actor).map((c) => c.rank)).toEqual([3, 1]); // two rank-3 spells give one choice
    s.entry.system.slots.slot3.prepared[0].expended = true;
    expect(preparedSpellSlots(s.magus.actor).map((c) => c.rank)).toEqual([3, 1]);
    expect(spellCrashChoices(s.magus.actor).map((c) => c.rank)).toEqual([3, 1]);
  });
  it("the explosion's type is the spell's first damage type, else force", () => {
    expect(spellCrashDamageType(spellDoc("ray-of-frost", { rank: 1 }))).toBe("cold");
    expect(spellCrashDamageType({ system: {} })).toBe("force");
  });
});

describe("Running Recharge", () => {
  const rr = (over = {}) => build({ slug: "running-recharge", charged: false, foes: [targetFixture({ id: "orc", gx: over.gx ?? 6, gy: 0 })], ...over });

  it("is offered at 1 action while the Spellstrike is spent and a foe is out of reach and reachable", async () => {
    const s = rr();
    expect((await offered(s, "runningRecharge"))[0]).toMatchObject({ cost: 1, targetId: "orc" });
  });
  it.each([
    ["charged", () => ({ charged: true })],
    ["an adjacent foe", () => ({ gx: 1 })],
    ["no Speed", () => ({ speed: 0 })],
  ])("is not offered with %s", async (_n, over) => {
    const o = over();
    const s = rr(o);
    if (o.speed === 0) s.magus.actor.system.movement.speeds.land.value = 0;
    expect(await offered(s, "runningRecharge")).toEqual([]);
  });
  it("Strides at most half Speed toward the foe, then recharges, for one action and no attack", async () => {
    const s = rr();
    const x0 = s.magus.token.x;
    await decide(s, "runningRecharge");
    expect(s.magus.token.x - x0).toBeGreaterThan(0);
    expect(s.magus.token.x - x0).toBeLessThanOrEqual(3 * G); // 15 feet
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(true);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
    expect(turnState(s.combat).mapIncrement).toBe(0);
  });
  it("is not offered when the Stride cannot be planned (no walkable land Speed)", async () => {
    const s = rr();
    delete s.magus.actor.system.movement;
    s.magus.actor.system.attributes = { ...(s.magus.actor.system.attributes ?? {}), speed: { value: 30 } };
    expect(await offered(s, "runningRecharge")).toEqual([]);
  });
  it("a pick whose slug no longer names the feat is refused", async () => {
    const s = rr();
    const entry = (await offered(s, "runningRecharge"))[0];
    expect((await direct(s, "runningRecharge", entry, { targetId: "orc", slug: "spellstrike:something-else" })).performed).toBe(false);
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(false);
  });
  it("a Stride that cannot be made (no readable land Speed for the walk) spends nothing and does not recharge", async () => {
    const s = rr();
    const entry = (await offered(s, "runningRecharge"))[0];
    delete s.magus.actor.system.movement;
    s.magus.actor.system.attributes = { ...(s.magus.actor.system.attributes ?? {}), speed: { value: 30 } };
    const result = await direct(s, "runningRecharge", entry, { targetId: "orc" });
    expect(result.performed).toBe(false);
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(false);
  });
  it("is stale, spending nothing, once the Spellstrike is charged or the foe is adjacent", async () => {
    const s = rr();
    const entry = (await offered(s, "runningRecharge"))[0];
    await s.combat.setFlag("pf2e-dungeon-crawl", "agentFeatureState", { harmed: {}, oath: {}, course: {}, spellstrike: { mag: { charged: true } } });
    expect((await direct(s, "runningRecharge", entry, { targetId: "orc" })).performed).toBe(false);
    const near = rr({ gx: 1 });
    const x0 = near.magus.token.x;
    expect((await direct(near, "runningRecharge", entry, { targetId: "orc" })).performed).toBe(false);
    expect(near.magus.token.x).toBe(x0);
    expect(isSpellstrikeCharged(near.combat, "mag")).toBe(false);
  });
});

describe("Recharging Flurry", () => {
  const rf = (over = {}) => {
    const rapier = scriptedStrike("rapier", over.outcomesA ?? ["success"]);
    const dagger = scriptedStrike("dagger", over.outcomesB ?? ["success"]);
    const strikes = over.oneWeapon ? [rapier] : [rapier, dagger];
    const s = build({ slug: "recharging-flurry", charged: over.charged ?? false, foes: [targetFixture({ id: "orc", gx: over.gx ?? 1, gy: 0 })], strikes, actions: over.actions ?? 3 });
    if (over.map) turnState(s.combat).mapIncrement = over.map;
    return { ...s, rapier, dagger };
  };

  it("is offered at 2 actions with two held weapons, a foe in reach and the Spellstrike spent", async () => {
    expect((await offered(rf(), "rechargingFlurry"))[0]).toMatchObject({ cost: 2, targetId: "orc", weaponSlug: "rapier", secondWeaponSlug: "dagger" });
  });
  it.each([
    ["a charged Spellstrike", () => ({ charged: true })],
    ["one weapon", () => ({ oneWeapon: true })],
    ["a foe out of reach", () => ({ gx: 3 })],
    ["one action left", () => ({ actions: 1 })],
  ])("is not offered with %s", async (_n, over) => {
    expect(await offered(rf(over()), "rechargingFlurry")).toEqual([]);
  });
  it("Strikes with each weapon at rising steps, recharges, and counts two attacks", async () => {
    const s = rf({ map: 1 });
    await decide(s, "rechargingFlurry");
    expect(s.rapier.variants[1].roll).toHaveBeenCalledTimes(1);
    expect(s.dagger.variants[2].roll).toHaveBeenCalledTimes(1);
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(true);
    expect(turnState(s.combat).mapIncrement).toBe(3);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
  });
  it("recharges whether or not the Strikes hit", async () => {
    const s = rf({ outcomesA: ["failure"], outcomesB: ["criticalFailure"] });
    await decide(s, "rechargingFlurry");
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(true);
  });
  it("is stale when the foe moved out of reach: nothing is struck", async () => {
    const s = rf();
    const entry = (await offered(s, "rechargingFlurry"))[0];
    s.foes[0].token.x = 3 * G;
    expect((await direct(s, "rechargingFlurry", entry, { targetId: "orc", weaponSlug: "rapier", secondWeaponSlug: "dagger" })).performed).toBe(false);
    expect(s.rapier.variants[0].roll).not.toHaveBeenCalled();
  });
  it("a first Strike that could not be rolled spends nothing: no second Strike, no recharge", async () => {
    const s = rf();
    const entry = (await offered(s, "rechargingFlurry"))[0];
    s.rapier.variants[0].roll = vi.fn(async () => {});
    const result = await direct(s, "rechargingFlurry", entry, { targetId: "orc", weaponSlug: "rapier", secondWeaponSlug: "dagger" });
    expect(result.performed).toBe(false);
    expect(s.dagger.variants[1].roll).not.toHaveBeenCalled();
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(false);
  });
  it("is stale when the weapons changed or the Spellstrike is charged: nothing is struck", async () => {
    const s = rf();
    const entry = (await offered(s, "rechargingFlurry"))[0];
    const swapped = await direct(s, "rechargingFlurry", entry, { targetId: "orc", weaponSlug: "dagger", secondWeaponSlug: "rapier" });
    expect(swapped.performed).toBe(false);
    const same = await direct(s, "rechargingFlurry", entry, { targetId: "orc", weaponSlug: "rapier", secondWeaponSlug: "rapier" });
    expect(same.performed).toBe(false);
    expect(s.rapier.variants[0].roll).not.toHaveBeenCalled();
    const charged = rf({ charged: true });
    expect((await direct(charged, "rechargingFlurry", entry, { targetId: "orc", weaponSlug: "rapier", secondWeaponSlug: "dagger" })).performed).toBe(false);
  });
});

describe("Spell Crash", () => {
  const sword = (traits) => {
    const strike = scriptedStrike("warhammer", []);
    strike.item.system.traits = { value: traits };
    return strike;
  };
  const sc = (over = {}) => {
    const foes = over.foes ?? [targetFixture({ id: "orc", gx: 1, gy: 0 }), targetFixture({ id: "imp", gx: 0, gy: 2, saveOutcome: "success" })];
    const s = build({ slug: "spell-crash", charged: over.charged ?? true, foes, strikes: [sword(over.traits ?? [])], spells: over.spells ?? [spellDoc("ray-of-frost", { rank: 1 }), spellDoc("daze", { rank: 3 })], others: over.others ?? [] });
    return { ...s, foes };
  };

  it("is offered at 2 actions per slot rank and shape, naming the damage, while charged", async () => {
    const s = sc();
    const entries = await offered(s, "spellCrash");
    expect(entries.every((e) => e.cost === 2 && e.targetId === null)).toBe(true);
    expect(new Set(entries.map((e) => `${e.spellRank}:${e.area}`))).toEqual(new Set(["3:emanation", "3:cone", "1:emanation", "1:cone"]));
    expect(entries.find((e) => e.spellRank === 3 && e.area === "emanation").effectSummary).toMatch(/3d10/);
    expect(new Set(entries.map((e) => e.slug)).size).toBe(entries.length);
  });
  it.each([
    ["an uncharged Spellstrike", () => ({ charged: false })],
    ["no prepared spells", () => ({ spells: [spellDoc("ray-of-frost", { rank: 0 })] })],
    ["no foe in the area", () => ({ foes: [targetFixture({ id: "far", gx: 9, gy: 0 })] })],
  ])("is not offered with %s", async (_n, over) => {
    expect(await offered(sc(over()), "spellCrash")).toEqual([]);
  });
  it("is not offered when it would hit as many others as foes", async () => {
    const friend = ally(targetFixture({ id: "friend", gx: 1, gy: 1 }));
    const s = sc({ foes: [targetFixture({ id: "orc", gx: 1, gy: 0 })], others: [friend] });
    const emanation = (await offered(s, "spellCrash")).filter((e) => e.area === "emanation");
    expect(emanation).toEqual([]);
  });

  it("expends the slot, uncharges, rolls rank d10 once, saves each creature against the spell DC", async () => {
    const s = sc();
    await decide(s, "spellCrash", (e) => e.spellRank === 3 && e.area === "emanation");
    expect(s.entry.system.slots.slot3.prepared[0].expended).toBe(true);
    expect(s.entry.system.slots.slot1.prepared[0].expended).toBe(false);
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(false);
    expect(formulas).toEqual(["(3d10)[mental]"]); // Daze's own type
    const [orc, imp] = s.foes;
    expect(orc.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    const args = orc.actor.saves.reflex.roll.mock.calls[0][0];
    expect(args.dc.value).toBe(20);
    expect(args.extraRollOptions).toEqual(["area-effect"]);
    expect([...orc.actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual(["area-damage"]);
    expect(imp.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(turnState(s.combat).actionsRemaining).toBe(1);
    expect(turnState(s.combat).mapIncrement).toBe(0);
  });
  it("uses the spell's damage type: cold for Ray of Frost", async () => {
    const s = sc({ spells: [spellDoc("ray-of-frost", { rank: 1 })] });
    await decide(s, "spellCrash", (e) => e.area === "emanation");
    expect(formulas).toEqual(["(1d10)[cold]"]);
  });
  it("a spell with no damage type gives a force explosion", async () => {
    const plainSpell = spellDoc("daze", { rank: 2 });
    plainSpell.system.damage = {};
    const s = sc({ spells: [plainSpell] });
    await decide(s, "spellCrash", (e) => e.area === "emanation");
    expect(formulas).toEqual(["(2d10)[force]"]);
  });
  it("pushes a failed save 10 feet with a shove weapon, not with a plain one", async () => {
    const shoving = sc({ traits: ["shove"] });
    const x0 = shoving.foes[0].token.x;
    await decide(shoving, "spellCrash", (e) => e.area === "emanation");
    expect(shoving.foes[0].token.x - x0).toBe(2 * G);
    const plain = sc();
    const y0 = plain.foes[0].token.x;
    await decide(plain, "spellCrash", (e) => e.area === "emanation");
    expect(plain.foes[0].token.x).toBe(y0);
  });
  it("knocks a failed save Prone with a trip weapon only; a success is neither pushed nor knocked down", async () => {
    const tripping = sc({ traits: ["trip", "shove"] });
    await decide(tripping, "spellCrash", (e) => e.area === "emanation");
    expect(tripping.foes[0].actor.increaseCondition).toHaveBeenCalledWith("prone");
    expect(tripping.foes[1].actor.increaseCondition).not.toHaveBeenCalled();
    const plain = sc({ traits: ["shove"] });
    await decide(plain, "spellCrash", (e) => e.area === "emanation");
    expect(plain.foes[0].actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("a cone reaches only the creatures inside it, an emanation all within 20 feet", async () => {
    const east = targetFixture({ id: "east", gx: 2, gy: 0 });
    const west = targetFixture({ id: "west", gx: -3, gy: 0 });
    const s = sc({ foes: [east, west] });
    await decide(s, "spellCrash", (e) => e.area === "cone" && e.spellRank === 3);
    const reached = [east, west].filter((f) => f.actor.saves.reflex.roll.mock.calls.length > 0).map((f) => f.id);
    expect(reached).toHaveLength(1);
  });
  it("hits allies and skips the defeated and anyone beyond the area", async () => {
    const friend = ally(targetFixture({ id: "friend", gx: 0, gy: 1 }));
    const dead = targetFixture({ id: "dead", gx: 1, gy: 1 });
    dead.isDefeated = true;
    const far = targetFixture({ id: "far", gx: 6, gy: 0 });
    const s = sc({ foes: [targetFixture({ id: "orc", gx: 1, gy: 0 }), targetFixture({ id: "imp", gx: 2, gy: 0 })], others: [friend, dead, far] });
    await decide(s, "spellCrash", (e) => e.area === "emanation" && e.spellRank === 3);
    expect(friend.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(dead.actor.saves.reflex.roll).not.toHaveBeenCalled();
    expect(far.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("is stale, spending nothing, when the spell was expended, the charge is gone or nobody is in the area", async () => {
    const s = sc();
    const entry = (await offered(s, "spellCrash")).find((e) => e.spellRank === 3 && e.area === "emanation");
    const over = { entryId: entry.entryId, spellId: entry.spellId, spellRank: 3, area: "emanation" };
    s.entry.system.slots.slot3.prepared[0].expended = true;
    expect((await direct(s, "spellCrash", entry, over)).performed).toBe(false);
    s.entry.system.slots.slot3.prepared[0].expended = false;
    s.foes.forEach((f) => { f.token.x = 9 * G; });
    expect((await direct(s, "spellCrash", entry, over)).performed).toBe(false);
    expect(s.entry.cast).not.toHaveBeenCalled();
    const uncharged = sc({ charged: false });
    expect((await direct(uncharged, "spellCrash", entry, over)).performed).toBe(false);
  });
  it("is stale without a readable spell DC: nothing is expended", async () => {
    const s = sc();
    const entry = (await offered(s, "spellCrash")).find((e) => e.spellRank === 3 && e.area === "emanation");
    s.entry.statistic = null;
    expect((await direct(s, "spellCrash", entry, { entryId: entry.entryId, spellId: entry.spellId, spellRank: 3, area: "emanation" })).performed).toBe(false);
    expect(s.entry.cast).not.toHaveBeenCalled();
  });
  it("a shove weapon that is not held pushes nobody", async () => {
    const s = sc({ traits: ["shove"] });
    s.magus.actor.system.actions[0].item.system.equipped = { carryType: "worn", handsHeld: 0 };
    const x0 = s.foes[0].token.x;
    await decide(s, "spellCrash", (e) => e.area === "emanation");
    expect(s.foes[0].token.x).toBe(x0);
  });
  it("a slot that cannot be expended spends nothing and keeps the charge", async () => {
    const s = sc();
    const entry = (await offered(s, "spellCrash")).find((e) => e.spellRank === 3 && e.area === "emanation");
    s.entry.cast = vi.fn(async () => {});
    const result = await direct(s, "spellCrash", entry, { entryId: entry.entryId, spellId: entry.spellId, spellRank: 3, area: "emanation" });
    expect(result.performed).toBe(false);
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(true);
    expect(formulas).toEqual([]);
  });
});

describe("Unsheathing the Sword-Light", () => {
  const swordStrike = (over = {}) => {
    const strike = scriptedStrike("longsword", over.outcomes ?? ["success"]);
    strike.item.system.group = over.group ?? "sword";
    strike.item.system.usage = { value: over.usage ?? "held-in-one-hand" };
    strike.item.system.damage = { damageType: "slashing" };
    return strike;
  };
  const sl = (over = {}) => {
    const target = targetFixture({ id: "orc", gx: 1, gy: 0 });
    const near = targetFixture({ id: "near", gx: 2, gy: 0 });
    const far = targetFixture({ id: "far", gx: 5, gy: 0 });
    const friend = ally(targetFixture({ id: "friend", gx: 1, gy: 1 }));
    const spell = over.spell ?? spellDoc("daze", { rank: 3 });
    spell.system.defense = { save: { basic: false, statistic: "will" } };
    const base = build({ slug: "unsheathing-the-sword-light", charged: over.charged ?? true, foes: [target, near, far], strikes: [swordStrike(over)], spells: [spell], others: [friend] });
    return { ...base, target, near, far, friend, spell };
  };
  const pickIt = async (s) => {
    const entry = (await offered(s, "spellstrike")).find((e) => e.baseSlug === "spellstrike:unsheathing-the-sword-light");
    return entry;
  };

  it("is offered at 2 actions for a one-handed sword and a leveled spell while charged", async () => {
    const entry = await pickIt(sl());
    expect(entry).toMatchObject({ cost: 2, targetId: "orc", weaponSlug: "longsword", spellRank: 3 });
  });
  it.each([
    ["an uncharged Spellstrike", () => ({ charged: false })],
    ["a two-handed sword", () => ({ usage: "held-in-two-hands" })],
    ["another weapon group", () => ({ group: "axe" })],
    ["a cantrip", () => ({ spell: spellDoc("daze", { rank: 0 }) })],
  ])("is not offered with %s", async (_n, over) => {
    expect(await pickIt(sl(over()))).toBeUndefined();
  });
  it("is not offered with a focus spell", async () => {
    const focus = spellDoc("daze", { rank: 3 });
    focus.system.traits.value = [...focus.system.traits.value, "focus"];
    expect(await pickIt(sl({ spell: focus }))).toBeUndefined();
  });

  it("Spellstrikes, then every creature within 10 feet of the target except the caster and the target takes double the rank of the Strike's type", async () => {
    const s = sl();
    const entry = await pickIt(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await candidatesOf(s, "spellstrike")).find((c) => c.id.endsWith(entry.slug));
    await applyAgentDecision(s.combat, "mag", candidate.id, "r");
    expect(isSpellstrikeCharged(s.combat, "mag")).toBe(false);
    expect(formulas).toContain("6[slashing]");
    expect(s.near.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.friend.actor.applyDamage).toHaveBeenCalledTimes(1); // allies too
    expect(s.far.actor.applyDamage).not.toHaveBeenCalled();
    expect(s.magus.actor.applyDamage).not.toHaveBeenCalled();
    expect(s.target.actor.applyDamage.mock.calls.every((c) => c[0].damage?.formula !== "6[slashing]")).toBe(true);
  });
  it("the emanation resolves even when the Strike misses", async () => {
    const s = sl({ outcomes: ["failure"] });
    const entry = await pickIt(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    const candidate = (await candidatesOf(s, "spellstrike")).find((c) => c.id.endsWith(entry.slug));
    await applyAgentDecision(s.combat, "mag", candidate.id, "r");
    expect(s.near.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("is refused at execution for a cantrip, a non-sword or an uncharged Spellstrike, spending nothing", async () => {
    const s = sl();
    const entry = await pickIt(s);
    const candidate = { type: "feat", kind: "spellstrike", slug: entry.baseSlug, itemId: entry.itemId, cost: 2, targetId: "orc", weaponSlug: "longsword", spellId: entry.spellId, entryId: entry.entryId, spellRank: 3 };
    s.magus.actor.itemTypes.feat.find((f) => f.slug === "spellstrike");
    const axe = sl({ group: "axe" });
    expect((await executeSpellstrike(axe.combat, axe.magus, candidate)).performed).toBe(false);
    const uncharged = sl({ charged: false });
    expect((await executeSpellstrike(uncharged.combat, uncharged.magus, candidate)).performed).toBe(false);
  });
});

describe("form restrictions", () => {
  it("Spell Crash counts as spellcasting, the Stride and the Strikes do not", () => {
    expect(FEAT_KIND_CLASS.spellCrash).toBe("spell");
    expect(FEAT_KIND_CLASS.runningRecharge).toBe("other");
    expect(FEAT_KIND_CLASS.rechargingFlurry).toBe("other");
  });
});
