import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { CHOICE_EFFECT_ALLOWLIST, applyChoice, isInterpretableChoiceSet, legalChoices, restrictChoices } from "../scripts/feat-effect-choices.mjs";
import { choiceSelfEffectEntries, executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { markLastActionDivineCast } from "../scripts/agent-feature-state.mjs";
import { buildFeatVocabulary, lastActionTypeOf, recordLastAction } from "../scripts/agent-candidates.mjs";
import { ENERGY_TYPES, dealtEnergy, insteadTypes, lastCastFacts, lastCastGateHolds } from "../scripts/cast-derived-choices.mjs";
import { freshSpellTypes, stampSpellCast } from "../scripts/arcane-cascade-type.mjs";
import { resolveChoiceSource } from "../scripts/choice-resolvers.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";

// #3337: Energy Ward and Bespell Strikes (cast-spell derived choices). Real pack feats, effects, spells and weapons (pf2e 8.7.2, read through
// checkPf2eDataDir) on unlinked synthetic actors in the LIVE shape: the real stamp `lastAction.spellCast = {cantrip, rank, types?}` written by
// markLastActionDivineCast from the entry's spell item (a spell's `kinds` is a Set live, an Array in the compendium JSON; both are fixtured),
// the live Effect shape (`flags.core.sourceId` + `_stats.compendiumSource`), and the real `lastSpellCast` flag for the Arcane Cascade regression.
const pf2e = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const skip = pf2e.missing;

const FEATS = {
  "energy-ward": ["feats/class/sorcerer/level-6/energy-ward.json", "feat-effects/effect-energy-ward.json"],
  "bespell-strikes": ["feats/class/shared-class-feats/level-4/bespell-strikes.json", "feat-effects/effect-bespell-strikes.json"],
};
const ENERGY = ["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"];
// the live CONFIG.PF2E.damageTypes (pf2e.mjs: energy + physical + mental, poison, spirit, untyped), label keys as values
const DAMAGE_TYPES = Object.fromEntries(
  [...ENERGY, "bludgeoning", "piercing", "slashing", "bleed", "mental", "poison", "spirit", "untyped"].map((t) => [t, `PF2E.Trait${t[0].toUpperCase()}${t.slice(1)}`]),
);

function featItem(slug) {
  const doc = pack(FEATS[slug][0]);
  return {
    id: `feat-${slug}`, uuid: `Actor.a.Item.feat-${slug}`, slug, name: doc.name, type: "feat",
    system: { ...structuredClone(doc.system), slug, frequency: doc.system.frequency ? { ...doc.system.frequency, value: doc.system.frequency.max } : null },
    flags: { pf2e: { rulesSelections: {} } }, getOriginData: () => ({ rollOptions: [] }), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
function effectDoc(slug) {
  const doc = pack(FEATS[slug][1]);
  const uuid = `Compendium.pf2e.feat-effects.Item.${doc._id}`;
  return {
    name: doc.name, slug: sluggify(doc.name), system: doc.system, uuid,
    toObject: () => ({ _id: doc._id, name: doc.name, type: "effect", img: doc.img, flags: { core: { sourceId: uuid } }, _stats: { compendiumSource: uuid }, system: { ...structuredClone(doc.system), traits: { value: [] } } }),
  };
}
function weaponFromPack(file, { id } = {}) {
  const doc = pack(file);
  const slug = sluggify(doc.name);
  return {
    id: id ?? `w-${slug}`, slug, name: doc.name, type: "weapon",
    system: { ...structuredClone(doc.system), runes: { ...doc.system.runes, striking: 0 }, equipped: { carryType: "held", handsHeld: 1 } },
    getRollOptions: () => ["item:melee", "item:hands-held:1"],
  };
}
const strikeOf = (item) => ({ type: "strike", slug: item.slug, label: item.name, ready: true, item });

/** A real pack spell as a LIVE item: `rank`, `isCantrip`, damage `kinds` a Set (`setKinds`) or the pack Array; `extraDamage` adds synthetic entries. */
function spellFromPack(file, { rank, setKinds = true, extraDamage = [] } = {}) {
  const doc = pack(file);
  const system = structuredClone(doc.system);
  const entries = { ...system.damage };
  extraDamage.forEach((d, i) => { entries[`x${i}`] = { applyMod: false, category: null, formula: "1d6", kinds: ["damage"], materials: [], ...d }; });
  system.damage = Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, setKinds ? { ...v, kinds: new Set(v.kinds) } : v]));
  const isCantrip = system.traits.value.includes("cantrip");
  return { id: `sp-${sluggify(doc.name)}`, name: doc.name, type: "spell", rank: rank ?? system.level.value, isCantrip, system };
}
const casterOf = (spell) => ({ spellcasting: { get: () => ({ id: "en", system: { tradition: { value: "arcane" }, prepared: { value: "spontaneous" } }, spells: { get: () => spell } }) } });
const castCandidate = { type: "cast", entryId: "en", spellId: "sp" };
/** The lastAction record straight after a resolved cast of `spell` (the real recordLastAction + markLastActionDivineCast path); null spell = unreadable. */
function lastActionAfterCast(spell, result = {}) {
  const record = recordLastAction({ lastAction: null, actionsRemaining: 2 }, { type: lastActionTypeOf(castCandidate) });
  return markLastActionDivineCast({ lastAction: record.lastAction, candidate: castCandidate, executionResult: result, actor: casterOf(spell) });
}

/** A character with the feat and Strikes; its combat stores `lastAction` (and optionally the `lastSpellCast` flag) like the live turn state. */
function characterWith(slug, { actions = [], lastAction = null, stamp, round = 1, turn = 0 } = {}) {
  const feat = featItem(slug);
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: [], feat: [feat], effect: [] });
  const a = c.actor;
  a.level = 11;
  a.items = [feat];
  a.getRollOptions = () => ["self:level:11"];
  a.system.actions = actions;
  a.combatant = c;
  const flags = { "pf2e-dungeon-crawl": stamp ? { lastSpellCast: stamp } : {} };
  a.getFlag = (m, k) => flags[m]?.[k];
  const turnFlags = { agentTurnState: { combatantId: "pc", round, turn, actionsRemaining: 2, mapIncrement: 0, maneuverPicks: null, lastAction } };
  c.combat = { id: "cb", round, turn, combatants: [c], getFlag: (_m, key) => turnFlags[key], setFlag: async () => {} };
  return { combatant: c, actor: a, feat, turnState: { lastAction } };
}
const entriesFor = (slug, world) => choiceSelfEffectEntries(world.actor, world.feat, effectDoc(slug), CHOICE_EFFECT_ALLOWLIST[slug], { cost: 0, isStance: false });
const picksOf = (entries) => entries.map((e) => e.entry.choice.picks.map((p) => p.value));
const offered = (world, entries) => buildFeatVocabulary({ selfEffectEntries: entries.map((e) => e.entry), turnState: world.turnState }).length;

const FIREBALL = "spells/spells/rank-3/fireball.json";
const FORCE_BARRAGE = "spells/spells/rank-1/force-barrage.json";
const CANTRIP = "spells/spells/cantrip/telekinetic-projectile.json";
const ICICLE = "spells/spells/rank-1/purifying-icicle.json"; // piercing + cold

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.PF2E.damageTypes = DAMAGE_TYPES;
  globalThis.CONFIG.PF2E.energyDamageTypes = Object.fromEntries(ENERGY.map((t) => [t, DAMAGE_TYPES[t]]));
});

describe("the stamp carries the spell's damage types (lastAction.spellCast.types)", () => {
  it.skipIf(skip)("a rank 3 fireball stamps {cantrip:false, rank:3, types:[fire]}; an Array-kinds (compendium) spell stamps the same", () => {
    expect(lastActionAfterCast(spellFromPack(FIREBALL)).spellCast).toEqual({ cantrip: false, rank: 3, types: ["fire"] });
    expect(lastActionAfterCast(spellFromPack(FIREBALL, { setKinds: false })).spellCast).toEqual({ cantrip: false, rank: 3, types: ["fire"] });
  });
  it.skipIf(skip)("a spell with no damage entry, an unreadable spell and a cantrip carry no `types` key beside the unchanged {cantrip, rank}", () => {
    expect(lastActionAfterCast({ ...spellFromPack(FIREBALL), system: { traits: { value: [] }, level: { value: 2 } }, rank: 2 }).spellCast).toEqual({ cantrip: false, rank: 2 });
    expect(lastActionAfterCast(null).spellCast).toEqual({ cantrip: null, rank: null });
    expect(lastActionAfterCast(spellFromPack(CANTRIP)).spellCast).toEqual({ cantrip: true, rank: 1, types: ["untyped"] });
  });
  it.skipIf(skip)("every damage type of a multi-type spell is carried, once each", () => {
    expect(lastActionAfterCast(spellFromPack(ICICLE)).spellCast.types.sort()).toEqual(["cold", "piercing"]);
  });
});

describe("the pure facts", () => {
  it("lastCastFacts reads the stamp only; a missing, old ({cantrip, rank} without types) or unreadable stamp has no types and no known rank", () => {
    expect(lastCastFacts({ lastAction: { spellCast: { cantrip: false, rank: 3, types: ["fire"] } } })).toEqual({ cantrip: false, rank: 3, types: ["fire"] });
    expect(lastCastFacts({ lastAction: { spellCast: { cantrip: false, rank: 3 } } })).toEqual({ cantrip: false, rank: 3, types: [] });
    expect(lastCastFacts({ lastAction: { spellCast: { cantrip: null, rank: null } } })).toEqual({ cantrip: null, rank: null, types: [] });
    expect(lastCastFacts({ lastAction: { type: "strike" } })).toBeNull();
    expect(lastCastFacts(null)).toBeNull();
  });
  it("dealtEnergy: one of the eight energy types, never a physical or untyped one", () => {
    expect(ENERGY_TYPES).toEqual(ENERGY);
    expect(dealtEnergy({ types: ["fire"] })).toBe(true);
    expect(dealtEnergy({ types: ["slashing", "void"] })).toBe(true);
    expect(dealtEnergy({ types: ["slashing", "bleed", "mental", "untyped"] })).toBe(false);
    expect(dealtEnergy({ types: [] })).toBe(false);
    expect(dealtEnergy(null)).toBe(false);
  });
  it("insteadTypes: the spell's types without force when another exists, else force; a spell with no damage is force", () => {
    expect(insteadTypes({ types: ["fire"] })).toEqual(["fire"]);
    expect(insteadTypes({ types: ["force", "fire", "sonic"] })).toEqual(["fire", "sonic"]);
    expect(insteadTypes({ types: ["force"] })).toEqual(["force"]);
    expect(insteadTypes({ types: [] })).toEqual(["force"]);
  });
});

describe("the cast gate at execution", () => {
  const gate = { requiresLastActionCast: true, nonCantrip: true, dealtEnergy: true };
  const state = (spellCast) => ({ lastAction: { type: "cast", spellCast } });
  it("holds only for a non-cantrip cast that could deal energy; a cold CANTRIP, an unreadable cantrip fact, no cast and no gate are told apart", () => {
    expect(lastCastGateHolds(gate, state({ cantrip: false, rank: 3, types: ["fire"] }))).toBe(true);
    expect(lastCastGateHolds(gate, state({ cantrip: true, rank: 1, types: ["fire"] }))).toBe(false);
    expect(lastCastGateHolds(gate, state({ cantrip: null, rank: 3, types: ["fire"] }))).toBe(false);
    expect(lastCastGateHolds(gate, state({ cantrip: false, rank: 3, types: ["slashing"] }))).toBe(false);
    expect(lastCastGateHolds(gate, { lastAction: { type: "strike" } })).toBe(false);
    expect(lastCastGateHolds({ requiresLastActionCast: true }, state({ cantrip: true, rank: 1 }))).toBe(true); // Psi Strikes: any cast
    expect(lastCastGateHolds({}, null)).toBe(true);
  });
  it.skipIf(skip)("Energy Ward is refused at execution straight after a cold CANTRIP (rank known, energy type present)", async () => {
    const world = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack("spells/spells/cantrip/ray-of-frost.json")) });
    expect(world.turnState.lastAction.spellCast).toMatchObject({ cantrip: true, types: ["cold"] });
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("energy-ward"));
    const choice = { picks: [{ ruleIndex: 0, value: "cold" }, { ruleIndex: 1, value: world.turnState.lastAction.spellCast.rank }] };
    expect((await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice, replacesStance: null })).performed).toBe(false);
    expect(world.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("Energy Ward (sorcerer 6)", () => {
  const spec = (slug) => CHOICE_EFFECT_ALLOWLIST[slug];
  it("is on the list with the reviewed gates (a non-cantrip cast that dealt energy damage) and the derived rank", () => {
    expect(spec("energy-ward")).toMatchObject({ choicesFrom: "castRank", requiresLastActionCast: true, nonCantrip: true, dealtEnergy: true });
  });
  it.skipIf(skip)("the pack effect: an eight-string energy set and a numeric rank set 1-10, Resistance 4 + the rank", () => {
    const rules = effectDoc("energy-ward").system.rules;
    expect(rules[0]).toMatchObject({ key: "ChoiceSet", flag: "energy" });
    expect(rules[0].choices.map((c) => c.value)).toEqual(ENERGY);
    expect(rules[1].choices.map((c) => c.value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rules[2]).toMatchObject({ key: "Resistance", value: "4+@item.flags.system.rulesSelections.rank" });
  });
  it.skipIf(skip)("after a rank 3 fireball it offers eight type entries with the rank fixed at 3", async () => {
    const world = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) });
    const out = await entriesFor("energy-ward", world);
    expect(out).toHaveLength(8);
    expect(out.map((e) => e.entry.choice.picks.map((p) => p.value)[0]).sort()).toEqual([...ENERGY].sort());
    expect(new Set(out.map((e) => e.entry.choice.picks[1].value))).toEqual(new Set([3]));
    expect(out[0].entry).toMatchObject({ requiresLastActionCast: true, nonCantrip: true, dealtEnergy: true, baseSlug: "energy-ward" });
    expect(offered(world, out)).toBe(8);
  });
  it.skipIf(skip)("the rank follows the cast: a rank 5 heightened cast gives 5; the effect is created with resistance 4 + 5", async () => {
    const world = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack(FIREBALL, { rank: 5 })) });
    const out = await entriesFor("energy-ward", world);
    expect(new Set(out.map((e) => e.entry.choice.picks[1].value))).toEqual(new Set([5]));
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("energy-ward"));
    const pick = out.find((e) => e.entry.choice.picks[0].value === "cold").entry;
    const result = await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: pick.choice, replacesStance: null });
    const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
    expect(result.performed).toBe(true);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ energy: "cold", rank: 5 });
    expect(created[0]._stats.compendiumSource).toMatch(/^Compendium\.pf2e\.feat-effects\.Item\./);
    expect(created[0].flags.core.sourceId).toBe(created[0]._stats.compendiumSource);
    expect(4 + created[0].flags.pf2e.rulesSelections.rank).toBe(9);
    expect(world.feat.update).toHaveBeenCalledWith({ "system.frequency.value": 0 }); // per turn: spent, pf2e refills it at the turn start
  });
  it.skipIf(skip)("a rank 3 fireball gives resistance 7", async () => {
    const world = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) });
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("energy-ward"));
    const [first] = await entriesFor("energy-ward", world);
    await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: first.entry.choice, replacesStance: null });
    const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
    expect(4 + created[0].flags.pf2e.rulesSelections.rank).toBe(7);
  });
  it.skipIf(skip)("refused after a cantrip, after a spell that dealt no energy damage, and after a non-cast action", async () => {
    const cantrip = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack(CANTRIP, { rank: 2 })) });
    expect(offered(cantrip, await entriesFor("energy-ward", cantrip))).toBe(0);
    const physical = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack("spells/spells/rank-2/bone-spray.json")) }); // piercing + bleed
    expect(offered(physical, await entriesFor("energy-ward", physical))).toBe(0);
    const strike = characterWith("energy-ward", { lastAction: recordLastAction({ lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) }, { type: "strike" }).lastAction });
    expect(offered(strike, await entriesFor("energy-ward", strike))).toBe(0);
    const none = characterWith("energy-ward", { lastAction: null });
    expect(offered(none, await entriesFor("energy-ward", none))).toBe(0);
  });
  it.skipIf(skip)("an old or unreadable stamp (no rank, or no cantrip fact) offers nothing, and a forged rank is refused at execution", async () => {
    const old = characterWith("energy-ward", { lastAction: { type: "cast", index: 0, spellCast: { cantrip: false, rank: null, types: ["fire"] } } });
    expect(await entriesFor("energy-ward", old)).toEqual([]);
    const unknown = characterWith("energy-ward", { lastAction: { type: "cast", index: 0, spellCast: { cantrip: null, rank: 3, types: ["fire"] } } });
    expect(offered(unknown, await entriesFor("energy-ward", unknown))).toBe(0);
    const world = characterWith("energy-ward", { lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) });
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("energy-ward"));
    const forged = { picks: [{ ruleIndex: 0, value: "fire" }, { ruleIndex: 1, value: 10 }] };
    expect((await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: forged, replacesStance: null })).performed).toBe(false);
    expect(world.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it.skipIf(skip)("execution re-checks the gate: after a cantrip, a non-energy cast or a later action nothing is created", async () => {
    for (const lastAction of [lastActionAfterCast(spellFromPack(CANTRIP, { rank: 2 })), lastActionAfterCast(spellFromPack("spells/spells/rank-2/bone-spray.json")), { type: "strike", index: 1 }, null]) {
      const world = characterWith("energy-ward", { lastAction });
      world.actor.items = [world.feat];
      globalThis.fromUuid = vi.fn(async () => effectDoc("energy-ward"));
      const choice = { picks: [{ ruleIndex: 0, value: "fire" }, { ruleIndex: 1, value: 2 }] };
      expect((await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice, replacesStance: null })).performed).toBe(false);
      expect(world.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("restrictChoices castRank keeps only the stamp rank on the rank set and every type on the type set; nothing without the rank", () => {
    const ranks = [1, 2, 3, 4].map((value) => ({ value, label: String(value) }));
    const types = ENERGY.map((value) => ({ value, label: value }));
    const config = CHOICE_EFFECT_ALLOWLIST["energy-ward"];
    expect(restrictChoices(ranks, config, { flag: "rank", setCount: 2, castRank: 3 }).map((o) => o.value)).toEqual([3]);
    expect(restrictChoices(ranks, config, { flag: "rank", setCount: 2 })).toEqual([]);
    expect(restrictChoices(types, config, { flag: "energy", setCount: 2, castRank: 3 })).toHaveLength(8);
  });
});

describe("Bespell Strikes (oracle, sorcerer, wizard)", () => {
  const sword = () => weaponFromPack("equipment/longsword.json");
  it("is on the list with the reviewed gates and the primary Strike", () => {
    expect(CHOICE_EFFECT_ALLOWLIST["bespell-strikes"]).toMatchObject({ choicesFrom: "castInstead", requiresLastActionCast: true, nonCantrip: true, weaponPick: "primary" });
    expect(CHOICE_EFFECT_ALLOWLIST["bespell-strikes"].dealtEnergy).toBeUndefined();
  });
  it.skipIf(skip)("the pack effect's second ChoiceSet is the string \"damageTypes\" with actorFlag; the resolver reads it as CONFIG.PF2E.damageTypes, values = keys", () => {
    const rules = effectDoc("bespell-strikes").system.rules;
    expect(rules[1]).toMatchObject({ key: "ChoiceSet", choices: "damageTypes", actorFlag: true, flag: "bespellStrikesDamage" });
    expect(isInterpretableChoiceSet(rules[0])).toBe(true);
    expect(isInterpretableChoiceSet(rules[1])).toBe(true);
    expect(resolveChoiceSource("damageTypes", null, (s) => s).map((o) => o.value)).toEqual(Object.keys(DAMAGE_TYPES));
    expect(resolveChoiceSource("somethingElse", null)).toBeNull();
    expect(isInterpretableChoiceSet({ choices: "notInTheTable" })).toBe(false);
  });
  it.skipIf(skip)("after a fireball the one entry is the primary Strike with fire damage (instead of force)", async () => {
    const world = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) });
    const out = await entriesFor("bespell-strikes", world);
    expect(picksOf(out)).toEqual([["longsword", "fire"]]);
    expect(offered(world, out)).toBe(1);
  });
  it.skipIf(skip)("offers only the spell's non-force types: force is dropped from a force + piercing + cold spell, the other types are kept", async () => {
    const spell = spellFromPack(ICICLE, { extraDamage: [{ type: "force" }] });
    const world = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(spell) });
    expect(picksOf(await entriesFor("bespell-strikes", world)).map((p) => p[1]).sort()).toEqual(["cold", "piercing"]);
  });
  it.skipIf(skip)("a force-only spell gives force; a spell that dealt no damage gives force too", async () => {
    const world = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(spellFromPack(FORCE_BARRAGE)) });
    expect(picksOf(await entriesFor("bespell-strikes", world))).toEqual([["longsword", "force"]]);
    const utility = { ...spellFromPack(FIREBALL), system: { traits: { value: [] }, level: { value: 2 } }, rank: 2 };
    const world2 = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(utility) });
    expect(picksOf(await entriesFor("bespell-strikes", world2))).toEqual([["longsword", "force"]]);
  });
  it.skipIf(skip)("refuses a cantrip and a non-cast action at the vocabulary, and an unreadable stamp offers nothing from the type set", async () => {
    const cantrip = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(spellFromPack(CANTRIP)) });
    expect(offered(cantrip, await entriesFor("bespell-strikes", cantrip))).toBe(0);
    const strike = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: { type: "strike", index: 2 } });
    expect(offered(strike, await entriesFor("bespell-strikes", strike))).toBe(0);
  });
  it.skipIf(skip)("a forged type is refused at execution; the offered pick creates the effect with the slug and the type selections (live Effect shape)", async () => {
    const world = characterWith("bespell-strikes", { actions: [strikeOf(sword())], lastAction: lastActionAfterCast(spellFromPack(FIREBALL)) });
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("bespell-strikes"));
    const forged = { picks: [{ ruleIndex: 0, value: "longsword" }, { ruleIndex: 1, value: "cold" }] };
    expect((await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: forged, replacesStance: null })).performed).toBe(false);
    const [only] = await entriesFor("bespell-strikes", world);
    expect((await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: only.entry.choice, replacesStance: null })).performed).toBe(true);
    const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
    expect(created).toHaveLength(1);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ weapon: "longsword", bespellStrikesDamage: "fire" });
    expect(created[0]._stats.compendiumSource).toMatch(/^Compendium\.pf2e\.feat-effects\.Item\./);
    expect(created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
  });
  it("restrictChoices castInstead keeps the spell's non-force types (else force) on the damage set only", () => {
    const options = ["acid", "fire", "force", "slashing"].map((value) => ({ value, label: value }));
    const config = CHOICE_EFFECT_ALLOWLIST["bespell-strikes"];
    expect(restrictChoices(options, config, { flag: "bespellStrikesDamage", setCount: 2, insteadTypes: ["fire", "acid"] }).map((o) => o.value)).toEqual(["acid", "fire"]);
    expect(restrictChoices(options, config, { flag: "bespellStrikesDamage", setCount: 2, insteadTypes: ["force"] }).map((o) => o.value)).toEqual(["force"]);
    expect(restrictChoices(options, config, { flag: "bespellStrikesDamage", setCount: 2 })).toEqual([]);
    expect(restrictChoices(options, config, { flag: "weapon", setCount: 2 })).toHaveLength(4);
  });
});

describe("Arcane Cascade (#2225) and the lastSpellCast stamp are unchanged", () => {
  it.skipIf(skip)("freshSpellTypes still reads the chat-card stamp (this round and turn only) and the stamp still records only {round, turn, type, types}", async () => {
    const actor = { flagStore: {}, setFlag: vi.fn(async function (_m, k, v) { this.flagStore[k] = v; }), getFlag(_m, k) { return this.flagStore[k]; } };
    const spell = spellFromPack(FIREBALL);
    await stampSpellCast({ flags: { pf2e: { origin: { type: "spell" } } }, item: spell }, { combat: { round: 2, turn: 1 }, actorOf: () => actor });
    expect(actor.flagStore.lastSpellCast).toEqual({ round: 2, turn: 1, type: "fire", types: ["fire"] });
    expect(freshSpellTypes(actor, { round: 2, turn: 1 })).toEqual(["fire"]);
    expect(freshSpellTypes(actor, { round: 2, turn: 2 })).toEqual([]);
  });
  it("restrictChoices lastSpellCast still keeps force beside the spell's types (Arcane Cascade keeps force; Bespell does not)", () => {
    const options = ["acid", "fire", "force"].map((value) => ({ value, label: value }));
    expect(restrictChoices(options, CHOICE_EFFECT_ALLOWLIST["arcane-cascade"], { setCount: 1, spellTypes: ["fire"] }).map((o) => o.value)).toEqual(["force", "fire"]);
    expect(restrictChoices(options, CHOICE_EFFECT_ALLOWLIST["bespell-strikes"], { flag: "bespellStrikesDamage", setCount: 2, insteadTypes: ["fire"] }).map((o) => o.value)).toEqual(["fire"]);
  });
});
