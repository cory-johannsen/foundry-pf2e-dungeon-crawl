import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { allyMatchesBuffFilter, resolveAllyBuffTargets, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { validateAllySingleTable, setAllySingleTable } from "../scripts/npc-ally-single-table.mjs"; // #1949

// #1758: the new ally-area filters (hears, alignmentTrait, traitGroup, living) and the immunity window, in the
// Foundry-touching half of the ally-buff path, against the real pf2e 8.7.2 items and effects.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const MODULE_ID = "pf2e-dungeon-crawl";

const effectDocs = {};
for (const [id, e] of Object.entries(slice.effects)) {
  effectDocs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = { slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.rules, duration: e.duration } };
}
beforeEach(() => {
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.game = { time: { worldTime: 1000 } };
  globalThis.fromUuid = async (uuid) => effectDocs[uuid] ?? null;
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

function actorOf({ name = "x", traits = [], languages = ["common", "orcish"], conditions = [], effects = [], items = [], level = 1, flags = {}, hp = [10, 10] } = {}) {
  return {
    type: "npc", name, items, itemTypes: { action: items, effect: effects, melee: [] }, conditions, flags,
    traits: new Set(traits),
    attributes: { immunities: [] }, // #3130: the live shape (an Array); always present on a live actor
    system: { traits: { value: traits }, details: { level: { value: level }, languages: { value: languages, details: "" } }, attributes: { hp: { value: hp[0], max: hp[1] } } },
  };
}
const at = (gx, gy, disposition = -1) => ({ x: gx * 100, y: gy * 100, width: 1, height: 1, disposition });
const mate = (id, gx, gy, opts = {}) => ({ id, name: id, actor: actorOf({ name: id, ...opts }), isDefeated: false, token: at(gx, gy, opts.disposition ?? -1) });

function setup(item, { self = {}, others = [] } = {}) {
  const actor = actorOf({ name: "cmd", traits: ["orc"], items: [item], ...self });
  const combatant = { id: "cmd", name: "cmd", actor, token: at(0, 0), isDefeated: false };
  const combat = { round: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [combatant, ...others], getFlag: () => undefined };
  return { combat, combatant };
}
const real = (hash, id = "ab1", slug = null) => {
  const f = slice.entries.find((x) => x.descriptionHash === hash);
  return { ...structuredClone(f.item), id, uuid: `Actor.cmd.Item.${id}`, slug };
};
const offered = (ctx) => computeNpcSelfEntries(ctx.combat, ctx.combatant, 3);

describe("allyMatchesBuffFilter: hears (#1758)", () => {
  const user = actorOf({ languages: ["common"] });
  const combatant = { token: at(0, 0) };
  const ctxFor = (gx, rangeFeet = 60) => ({ combatant, ally: { token: at(gx, 0) }, gridSize: 100, gridDistanceFt: 5, rangeFeet });
  const hears = (ally, ctx, understand = true, who = user) => allyMatchesBuffFilter({ type: "hears", understand }, ally, who, ctx);
  it("is true for a standing ally in range that is not Deafened and shares a language", () => {
    expect(hears(actorOf({ languages: ["common"] }), ctxFor(3))).toBe(true);
  });
  it("is false when Deafened, with no shared language (when one is needed), silenced speaker, out of range", () => {
    expect(hears(actorOf({ languages: ["common"], conditions: [{ slug: "deafened" }] }), ctxFor(3))).toBe(false);
    expect(hears(actorOf({ languages: ["elven"] }), ctxFor(3))).toBe(false);
    expect(hears(actorOf({ languages: ["common"] }), ctxFor(3), true, actorOf({ languages: ["common"], conditions: [{ slug: "silenced" }] }))).toBe(false);
    expect(hears(actorOf({ languages: ["common"] }), ctxFor(13))).toBe(false);
    expect(hears(actorOf({ languages: ["common"] }), ctxFor(12))).toBe(true);
  });
  it("understand false needs hearing alone: no shared language, and none listed at all, still hear", () => {
    expect(hears(actorOf({ languages: ["elven"] }), ctxFor(3), false)).toBe(true);
    expect(hears(actorOf({ languages: [] }), ctxFor(3), false, actorOf({ languages: [] }))).toBe(true);
    expect(hears(actorOf({ languages: ["common"], conditions: [{ slug: "deafened" }] }), ctxFor(3), false)).toBe(false);
  });
  it("is false when the data is unreadable: no ctx, an unreadable Deafened state, unreadable languages (when needed)", () => {
    expect(hears(actorOf(), undefined)).toBe(false);
    expect(hears({ ...actorOf(), conditions: null }, ctxFor(3))).toBe(false);
    expect(hears({ ...actorOf(), conditions: null }, ctxFor(3), false)).toBe(false);
    const noLang = actorOf();
    noLang.system.details.languages = undefined;
    expect(hears(noLang, ctxFor(3))).toBe(false);
    expect(hears(noLang, ctxFor(3), false)).toBe(true);
  });
  it("the speaker itself always hears itself", () => {
    expect(hears(user, ctxFor(0))).toBe(true);
  });
});

describe("allyMatchesBuffFilter: alignmentTrait, traitGroup, living, levelAtMost (#1758)", () => {
  const f = (type, value) => ({ type, value });
  it("alignmentTrait reads the ally's alignment trait; remaster holy alone and unreadable traits are false", () => {
    expect(allyMatchesBuffFilter(f("alignmentTrait", "good"), actorOf({ traits: ["archon", "good", "lawful"] }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(f("alignmentTrait", "good"), actorOf({ traits: ["azata", "holy"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(f("alignmentTrait", "good"), actorOf({ traits: ["human"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(f("alignmentTrait", "good"), { system: {} }, actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(f("alignmentTrait", "evil"), actorOf({ traits: ["devil", "evil"] }), actorOf())).toBe(true);
  });
  it("traitGroup is true when the ally has any trait of the named group; false with none or unreadable", () => {
    const g = f("traitGroup", ["guard", "watchman"]);
    expect(allyMatchesBuffFilter(g, actorOf({ traits: ["human", "watchman"] }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(g, actorOf({ traits: ["human"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(g, { system: {} }, actorOf())).toBe(false);
  });
  it("living excludes undead and constructs, and an ally whose traits cannot be read", () => {
    expect(allyMatchesBuffFilter({ type: "living" }, actorOf({ traits: ["animal"] }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter({ type: "living" }, actorOf({ traits: ["undead"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter({ type: "living" }, actorOf({ traits: ["construct", "minion"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter({ type: "living" }, { system: {} }, actorOf())).toBe(false);
  });
  it("levelAtMost and ancestryOrTrait are unchanged, and an unknown type is still false", () => {
    expect(allyMatchesBuffFilter(f("levelAtMost", "self"), actorOf({ level: 3 }), actorOf({ level: 6 }))).toBe(true);
    expect(allyMatchesBuffFilter(f("levelAtMost", "self"), actorOf({ level: 7 }), actorOf({ level: 6 }))).toBe(false);
    expect(allyMatchesBuffFilter(f("levelAtMost", 4), actorOf({ level: 4 }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(f("ancestryOrTrait", "orc"), actorOf({ traits: ["orc"] }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(f("ancestryOrTrait", "orc"), actorOf({ traits: ["goblin"] }), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(f("friendly", "x"), actorOf(), actorOf())).toBe(false);
  });
});

describe("resolveAllyBuffTargets honours the immunity window (#1758)", () => {
  const recitation = () => real("185fcfd754447a", "ir1", "inspired-recitation");
  const descriptor = (item) => descriptorFromEntry(entries.find((e) => e.name === item.name), item);
  const inWindow = (until) => ({ [MODULE_ID]: { abilityImmunity: { "inspired-recitation": until } } });
  it("skips an ally inside an unexpired window and allows it again once the window has passed", () => {
    const item = recitation();
    const { combat, combatant } = setup(item, { others: [mate("fresh", 2, 0), mate("held", 3, 0, { flags: inWindow(1500) }), mate("past", 4, 0, { flags: inWindow(900) })] });
    expect(resolveAllyBuffTargets(combat, combatant, descriptor(item), item, "effect-inspired-recitation").map((c) => c.id)).toEqual(["fresh", "past"]);
  });
  it("a descriptor with no window ignores the flag (the #981 path is unchanged)", () => {
    const item = real("0ca988c15d37f9", "cb1", "call-to-blood");
    const { combat, combatant } = setup(item, { self: { traits: ["caligni"] }, others: [mate("c1", 2, 0, { traits: ["caligni"], flags: { [MODULE_ID]: { abilityImmunity: { "call-to-blood": 5000 } } } })] });
    expect(resolveAllyBuffTargets(combat, combatant, descriptor(item), item, "effect-call-to-blood").map((c) => c.id)).toEqual(["cmd", "c1"]);
  });
  it("a self window (Healing Pulse) leaves nobody to pulse while the user is inside it, and another turtle inside one is skipped", () => {
    const item = real("0a702217ccf699", "hp1", "healing-pulse");
    const d = descriptor(item);
    const open = setup(item, { others: [mate("bear", 2, 0, { traits: ["animal"], hp: [4, 10] }), mate("turtle2", 3, 0, { traits: ["animal"], flags: { [MODULE_ID]: { abilityImmunity: { "healing-pulse": 1100 } } } })] });
    expect(resolveAllyBuffTargets(open.combat, open.combatant, d, item, null).map((c) => c.id)).toEqual(["cmd", "bear"]);
    const locked = setup(item, { self: { flags: { [MODULE_ID]: { abilityImmunity: { "healing-pulse": 1100 } } } }, others: [mate("bear", 2, 0, { traits: ["animal"], hp: [4, 10] })] });
    expect(resolveAllyBuffTargets(locked.combat, locked.combatant, d, item, null)).toEqual([]);
  });
});

describe("the offered abilities with the real table (#1758)", () => {
  it("Battle Cry (Monster Core): offers the commander and the hearing orc allies, never a deaf one, a goblin, an opponent or one out of range", async () => {
    const item = real("0da4462a93a0c2", "bc1", "battle-cry");
    const ctx = setup(item, { others: [mate("orc1", 3, 0, { traits: ["orc"] }), mate("deaf", 4, 0, { traits: ["orc"], conditions: [{ slug: "deafened" }] }), mate("goblin", 5, 0, { traits: ["goblin"] }), mate("far", 20, 0, { traits: ["orc"] }), mate("foe", 2, 0, { traits: ["orc"], disposition: 1 })] });
    const entries2 = await offered(ctx);
    expect(entries2).toHaveLength(1);
    expect(entries2[0]).toMatchObject({ family: "allyEffectArea", affectedIds: ["cmd", "orc1"], cost: 1 });
  });
  it("Battle Cry hears without a shared language: a Common-only orc ally of an Orc Commander that lists no language still benefits", async () => {
    const item = real("1d740d7a39c45a", "bc2", "battle-cry");
    const ctx = setup(item, { self: { languages: [] }, others: [mate("orc1", 3, 0, { traits: ["orc"], languages: ["common"] })] });
    expect((await offered(ctx))[0].affectedIds).toEqual(["cmd", "orc1"]);
  });
  it("Dire Warning needs a shared language too: an ally with none is left out", async () => {
    const item = real("0a76193ab204bf", "dw1", "dire-warning");
    const ctx = setup(item, { self: { languages: ["common", "dwarven"] }, others: [mate("dwarf", 3, 0, { languages: ["dwarven"] }), mate("alien", 4, 0, { languages: ["aklo"] })] });
    expect((await offered(ctx))[0].affectedIds).toEqual(["cmd", "dwarf"]);
  });
  it("Lantern of Hope: only good allies (the archon itself is not offered the buff), none when no ally is good", async () => {
    const item = real("1ddea48dbbc6c3", "lh1", "lantern-of-hope");
    const good = mate("hound", 3, 0, { traits: ["archon", "good", "lawful"] });
    const holy = mate("azata", 4, 0, { traits: ["azata", "holy"] });
    expect((await offered(setup(item, { self: { traits: ["archon", "good"] }, others: [good, holy] })))[0].affectedIds).toEqual(["hound"]);
    expect(await offered(setup(item, { self: { traits: ["archon", "good"] }, others: [holy] }))).toEqual([]);
  });
  it("Enraging Whistle offers allied animals only; Inspired Recitation skips an ally inside its window", async () => {
    const whistle = real("02c7c40ae542f2", "ew1", "enraging-whistle");
    expect((await offered(setup(whistle, { others: [mate("wolf", 3, 0, { traits: ["animal"] }), mate("orc", 4, 0, { traits: ["orc"] })] })))[0].affectedIds).toEqual(["wolf"]);
    const recitation = real("185fcfd754447a", "ir1", "inspired-recitation");
    const held = mate("held", 3, 0, { flags: { [MODULE_ID]: { abilityImmunity: { "inspired-recitation": 1500 } } } });
    expect((await offered(setup(recitation, { others: [held, mate("fresh", 4, 0)] })))[0].affectedIds).toEqual(["fresh"]);
    expect(await offered(setup(recitation, { others: [held] }))).toEqual([]);
  });
  it("Call to Blood (a target: predicate) and Inspired Recitation (temporary Hit Points) pass the reviewed-effect screen", async () => {
    const blood = real("0ca988c15d37f9", "cb1", "call-to-blood");
    const e1 = await offered(setup(blood, { self: { traits: ["caligni"] }, others: [mate("c1", 3, 0, { traits: ["caligni"] }), mate("orc", 4, 0, { traits: ["orc"] })] }));
    expect(e1[0]).toMatchObject({ family: "allyEffectArea", affectedIds: ["cmd", "c1"], cost: 2 });
    const recitation = real("185fcfd754447a", "ir1", "inspired-recitation");
    expect((await offered(setup(recitation, { others: [mate("a1", 3, 0)] })))[0].affectedIds).toEqual(["a1"]);
  });
  it("an unreviewed effect keeps the generic screen: the same unlimited effect on a regex-read ability is not offered", async () => {
    const item = real("0da4462a93a0c2", "bc9", "battle-cry");
    effectDocs["Compendium.pf2e.bestiary-effects.Item.Effect: Battle Cry"] = { slug: "effect-battle-cry", name: "Effect: Battle Cry", system: { rules: [{ key: "FlatModifier", selector: "attack", type: "status", value: 1 }], duration: { unit: "unlimited", value: -1, expiry: null, sustained: false } } };
    setAllyAreaTable([]);
    expect(await offered(setup(item, { others: [mate("orc1", 3, 0, { traits: ["orc"] })] }))).toEqual([]);
  });
});

// #1967: the nameMatches filter (Chaotic Spawning's "vescavor swarms"): both swarms share the generic swarm trait
// with non-vescavor swarms, so only the reviewed names can say it. Live shape: a world actor's `name`, its prepared
// `slug` (a string getter, null when none is set) and `_stats.compendiumSource` (a string uuid, id form
// `Compendium.<pack>.Actor.<id>` or name form `...Actor.<Name>`); the compendium fixture has only the bare name.
describe("allyMatchesBuffFilter: nameMatches (#1967)", () => {
  const filter = { type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm"] };
  const named = (name, extra = {}) => ({ ...actorOf({ name, traits: ["fiend", "swarm", "unholy"] }), ...extra });
  it("matches the compendium-shaped actors by name", () => {
    expect(allyMatchesBuffFilter(filter, named("Vescavor Swarm"), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(filter, named("Damned Vescavor Swarm"), actorOf())).toBe(true);
  });
  it("matches a renamed world copy by its prepared slug or its slugified name", () => {
    expect(allyMatchesBuffFilter(filter, named("Vescavor Swarm 2", { slug: "vescavor-swarm" }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(filter, named("Vescavor Swarm 2", { system: { slug: "damned-vescavor-swarm", traits: { value: ["swarm"] } } }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(filter, named("vescavor-swarm"), actorOf())).toBe(true);
  });
  it("matches a copy whose compendium source ends in the swarm's name, not an id-form source of another creature", () => {
    expect(allyMatchesBuffFilter(filter, named("Gnawing Thing", { _stats: { compendiumSource: "Compendium.pf2e.pathfinder-monster-core.Actor.Vescavor Swarm" } }), actorOf())).toBe(true);
    expect(allyMatchesBuffFilter(filter, named("Gnawing Thing", { _stats: { compendiumSource: "Compendium.pf2e.pathfinder-monster-core.Actor.ksJuhQGIyTejZYWS" } }), actorOf())).toBe(false);
  });
  it("rejects another swarm, the queen and an unreadable actor", () => {
    expect(allyMatchesBuffFilter(filter, named("Spider Swarm"), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(filter, named("Vescavor Queen"), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(filter, named("Vescavor Swarmling"), actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(filter, {}, actorOf())).toBe(false);
    expect(allyMatchesBuffFilter(filter, null, actorOf())).toBe(false);
    expect(allyMatchesBuffFilter({ type: "nameMatches", value: [] }, named("Vescavor Swarm"), actorOf())).toBe(false);
  });
});

// #1967: Chaotic Spawning is offered only while an unaffected vescavor swarm is within 100 ft. Live shape: a
// world copy may carry a suffixed name with the prepared slug; the effect on it is an Item in itemTypes.effect
// (an Array) with `slug` and `system.context.origin.item`.
describe("Chaotic Spawning is offered (#1967)", () => {
  const swarmOf = (id, gx, extra = {}) => mate(id, gx, 0, { traits: ["fiend", "swarm", "unholy"], ...extra });
  const queen = () => real("01a6e914d654d8", "cs1", "chaotic-spawning");
  const spawned = { slug: "effect-chaotic-spawning", system: { context: { origin: { item: "Actor.other.Item.zz" } } } };
  it("offers the two vescavor swarms in 100 ft, never the queen, another swarm, one out of range or a foe", async () => {
    const swarm = swarmOf("Vescavor Swarm", 3);
    const damned = swarmOf("Damned Vescavor Swarm", 4);
    const spider = swarmOf("Spider Swarm", 5);
    const far = swarmOf("Vescavor Swarm far", 22);
    far.actor.name = "Vescavor Swarm";
    const foe = swarmOf("Vescavor Swarm foe", 6, { disposition: 1 });
    foe.actor.name = "Vescavor Swarm";
    const ctx = setup(queen(), { self: { name: "Vescavor Queen", traits: ["fiend", "unholy"] }, others: [swarm, damned, spider, far, foe] });
    swarm.actor.name = "Vescavor Swarm";
    damned.actor.name = "Damned Vescavor Swarm";
    spider.actor.name = "Spider Swarm";
    const list = await offered(ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ family: "allyEffectArea", affectedIds: ["Vescavor Swarm", "Damned Vescavor Swarm"], cost: 3 });
  });
  it("matches a suffixed world copy by its slug, and skips a swarm already carrying the effect", async () => {
    const copy = swarmOf("copy", 3, { slug: "vescavor-swarm" });
    copy.actor.name = "Vescavor Swarm 2";
    copy.actor.slug = "vescavor-swarm";
    const done = swarmOf("done", 4, { effects: [spawned] });
    done.actor.name = "Vescavor Swarm";
    const ctx = setup(queen(), { others: [copy, done] });
    expect((await offered(ctx))[0].affectedIds).toEqual(["copy"]);
  });
  it("is not offered with no vescavor swarm in range or when every one in range is already affected", async () => {
    const spider = swarmOf("spider", 3);
    spider.actor.name = "Spider Swarm";
    expect(await offered(setup(queen(), { others: [spider] }))).toEqual([]);
    const done = swarmOf("done", 3, { effects: [spawned] });
    done.actor.name = "Vescavor Swarm";
    expect(await offered(setup(queen(), { others: [done] }))).toEqual([]);
    expect(await offered(setup(queen(), { others: [] }))).toEqual([]);
  });
  it("a drifted text drops the entry and nothing is offered", async () => {
    const item = queen();
    item.system.description.value = item.system.description.value.replace("100 feet", "120 feet");
    const swarm = swarmOf("s", 3);
    swarm.actor.name = "Vescavor Swarm";
    expect(await offered(setup(item, { others: [swarm] }))).toEqual([]);
  });
});

// #1946: the hasAuraEffect filter. Live shape (read-only query of the live world, #1946 comment): an ally's aura effect is an
// effect item in `actor.itemTypes.effect` (an Array) with `flags.pf2e.aura = { slug, origin, removeOnExit }`, `origin` the
// aura source actor's uuid. The pack effect itself has no such flag (pf2e adds it when the aura creates the effect).
describe("hasAuraEffect (#1946)", () => {
  const SELF_UUID = "Actor.StandardBearer01";
  const auraEffect = (slug, origin, extra = {}) => ({ name: "Effect: Inspiring Aura", type: "effect", flags: { pf2e: { aura: { slug, origin, removeOnExit: true } } }, ...extra });
  const user = { uuid: SELF_UUID, name: "Standard Bearer" };
  const ally = (effects) => ({ itemTypes: { effect: effects } });
  const f = { type: "hasAuraEffect", slug: "inspiring-aura" };
  it("matches an ally carrying the user's own aura effect", () => {
    expect(allyMatchesBuffFilter(f, ally([auraEffect("inspiring-aura", SELF_UUID)]), user)).toBe(true);
  });
  it("also matches when itemTypes.effect is a Collection-like (not an Array)", () => {
    const effects = [auraEffect("inspiring-aura", SELF_UUID)];
    const coll = { [Symbol.iterator]: () => effects[Symbol.iterator](), contents: effects, size: 1 };
    expect(allyMatchesBuffFilter(f, ally(coll), user)).toBe(true);
  });
  it("does not match another source's Inspiring Aura (a second Standard Bearer)", () => {
    expect(allyMatchesBuffFilter(f, ally([auraEffect("inspiring-aura", "Actor.OtherBearer02")]), user)).toBe(false);
  });
  it("does not match the same origin's different aura", () => {
    expect(allyMatchesBuffFilter(f, ally([auraEffect("champions-aura", SELF_UUID)]), user)).toBe(false);
  });
  it("is false on unreadable data: no effects, no itemTypes, a missing flag or a missing user uuid", () => {
    expect(allyMatchesBuffFilter(f, ally([]), user)).toBe(false);
    expect(allyMatchesBuffFilter(f, {}, user)).toBe(false);
    expect(allyMatchesBuffFilter(f, null, user)).toBe(false);
    expect(allyMatchesBuffFilter(f, ally([{ name: "Effect: Inspiring Aura", flags: {} }]), user)).toBe(false);
    expect(allyMatchesBuffFilter(f, ally([{ name: "Effect: Inspiring Aura" }]), user)).toBe(false);
    expect(allyMatchesBuffFilter(f, ally([auraEffect("inspiring-aura", SELF_UUID)]), {})).toBe(false);
    expect(allyMatchesBuffFilter(f, ally([auraEffect("inspiring-aura", undefined)]), { uuid: undefined })).toBe(false);
    expect(allyMatchesBuffFilter({ type: "hasAuraEffect" }, ally([auraEffect(undefined, SELF_UUID)]), user)).toBe(false);
  });
  it("an effect of the same name without the aura flag (the compendium shape) does not match", () => {
    expect(allyMatchesBuffFilter(f, ally([{ name: "Effect: Inspiring Aura", type: "effect", system: { slug: "inspiring-aura" } }]), user)).toBe(false);
  });
});

// #1949: Artificer's Command (Ulistul, level 11): "one construct within 60 feet that can perceive her and has a level lower than hers".
// `lowerLevelThanSelf` is strict; `perceivesUser` follows PF2e's any-sense rule through the module's detection state (stateFor, scripts/stealth-detection.mjs):
// a Deafened-only ally, a Blinded-only ally, a `hidden` one and one with no line of sight all perceive her; `unnoticed` / `undetected`, or Blinded AND Deafened, do not.
describe("allyMatchesBuffFilter: lowerLevelThanSelf and perceivesUser (#1949)", () => {
  const user = actorOf({ name: "ulistul", level: 11 });
  const userC = { id: "ulistul", token: at(0, 0) };
  // the live conditions collection iterates its values (Foundry's Collection), unlike a Map
  const liveConditions = (...slugs) => { const m = new (class extends Map { *[Symbol.iterator]() { yield* this.values(); } })(); for (const s of slugs) m.set(s, { slug: s }); return m; };
  const ctxFor = (flag, ally = { id: "c1", token: at(3, 0) }) => ({ combat: { getFlag: (_m, k) => (k === "detection" ? flag : undefined) }, combatant: userC, ally, gridSize: 100, gridDistanceFt: 5, rangeFeet: 60 });
  const lower = (ally) => allyMatchesBuffFilter({ type: "lowerLevelThanSelf" }, ally, user);
  const perceives = (ally, flag, c = ctxFor(flag)) => allyMatchesBuffFilter({ type: "perceivesUser" }, ally, user, c);
  it("lowerLevelThanSelf is strict: a lower level passes, an equal or higher one fails, an unreadable level fails", () => {
    expect(lower(actorOf({ level: 10 }))).toBe(true);
    expect(lower(actorOf({ level: 11 }))).toBe(false);
    expect(lower(actorOf({ level: 12 }))).toBe(false);
    const noLevel = actorOf();
    noLevel.system.details.level = undefined;
    expect(lower(noLevel)).toBe(false);
    expect(allyMatchesBuffFilter({ type: "lowerLevelThanSelf" }, actorOf({ level: 1 }), { system: {} })).toBe(false);
  });
  it.each([["no detection flag", undefined], ["an empty matrix", {}], ["the live matrix without this pair", { pc: { c1: "unnoticed" } }]])("perceivesUser passes an ordinary ally (%s: the pair is observed)", (_n, flag) => {
    expect(perceives(actorOf({ level: 5 }), flag)).toBe(true);
  });
  it("fails when the module's detection state of her for that ally is unnoticed or undetected, passes observed or hidden (an imprecise sense locates her)", () => {
    expect(perceives(actorOf(), { ulistul: { c1: "unnoticed" } })).toBe(false);
    expect(perceives(actorOf(), { ulistul: { c1: "undetected" } })).toBe(false);
    expect(perceives(actorOf(), { ulistul: { c1: "hidden" } })).toBe(true);
    expect(perceives(actorOf(), { ulistul: { c1: "observed" } })).toBe(true);
  });
  it("a Deafened-only ally and a Blinded-only ally still perceive her; one both Blinded and Deafened does not (plain and live-shaped conditions)", () => {
    for (const make of [(...slugs) => slugs.map((slug) => ({ slug })), liveConditions]) {
      expect(perceives(actorOf({ conditions: make("deafened") }))).toBe(true);
      expect(perceives(actorOf({ conditions: make("blinded") }))).toBe(true);
      expect(perceives(actorOf({ conditions: make("blinded", "deafened") }))).toBe(false);
      expect(perceives(actorOf({ conditions: make("dazzled") }))).toBe(true);
    }
  });
  it("does not need line of effect: a wall between her and the ally changes nothing", () => {
    const wall = { c: [200, -500, 200, 500], move: 20, sight: 20, sound: 20, door: 0 }; // on a grid line, so it really blocks sight (a mid-cell wall blocks nothing)
    const c = ctxFor(undefined);
    c.combat.scene = { grid: { size: 100, distance: 5 }, walls: { contents: [wall] } };
    expect(perceives(actorOf(), undefined, c)).toBe(true);
  });
  it("is false when the data is unreadable: no ctx, no ids, unreadable conditions, an unreadable detection state, a throwing flag read", () => {
    expect(allyMatchesBuffFilter({ type: "perceivesUser" }, actorOf(), user)).toBe(false);
    expect(perceives(actorOf(), undefined, { ...ctxFor(undefined), combatant: { token: at(0, 0) } })).toBe(false);
    expect(perceives(actorOf(), undefined, ctxFor(undefined, { token: at(3, 0) }))).toBe(false);
    expect(perceives({ ...actorOf(), conditions: null }, undefined)).toBe(false);
    expect(perceives(actorOf(), { ulistul: { c1: "bogus" } })).toBe(false);
    expect(perceives(actorOf(), undefined, { ...ctxFor(undefined), combat: { getFlag: () => { throw new Error("x"); } } })).toBe(false);
  });
});

// #3224: userSeesAndHearsTarget, the Ninth Army Bodyguard's Defense ("one creature they can see and hear within 30 feet"). The existing `hears` filter reads
// hearsAndUnderstands with the USER as the speaker and the ally as the listener; here the roles swap (the ally is heard, the bodyguard listens), so the
// definition is reused as `userSilenced` = the ALLY is silenced (actorIsSilenced) and `allyDeafened` = the USER is deafened (null when unreadable).
// Sight is line of sight (hasLineOfSight) and the user not Blinded. `perceivesUser` runs the other way (the ally perceiving the user, any sense) and is not interchangeable.
describe("allyMatchesBuffFilter: userSeesAndHearsTarget (#3224)", () => {
  const liveConditions = (...slugs) => { const m = new (class extends Map { *[Symbol.iterator]() { yield* this.values(); } })(); for (const s of slugs) m.set(s, { slug: s }); return m; };
  const plain = (...slugs) => slugs.map((slug) => ({ slug }));
  const wall = { c: [200, -500, 200, 500], move: 20, sight: 20, sound: 20, door: 0 }; // on a grid line, so it really blocks sight
  const ctxFor = ({ walls = [], ally = { id: "c1", token: at(3, 0) } } = {}) => ({ combat: { scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } }, getFlag: () => undefined }, combatant: { id: "grd", token: at(0, 0) }, ally, gridSize: 100, gridDistanceFt: 5, rangeFeet: 30 });
  const passes = (ally, user, ctx = ctxFor()) => allyMatchesBuffFilter({ type: "userSeesAndHearsTarget" }, ally, user, ctx);
  it.each([["plain conditions", plain], ["live (Collection-shaped) conditions", liveConditions]])("a clear ally in range passes; a blinded or a deafened user fails; a silenced ally fails (%s)", (_n, make) => {
    expect(passes(actorOf(), actorOf({ conditions: make() }))).toBe(true);
    expect(passes(actorOf(), actorOf({ conditions: make("dazzled", "frightened") }))).toBe(true);
    expect(passes(actorOf(), actorOf({ conditions: make("blinded") }))).toBe(false);
    expect(passes(actorOf(), actorOf({ conditions: make("deafened") }))).toBe(false);
    expect(passes(actorOf({ conditions: make("silenced") }), actorOf({ conditions: make() }))).toBe(false);
    expect(passes(actorOf({ effects: [{ slug: "silenced" }] }), actorOf({ conditions: make() }))).toBe(false);
  });
  it("no line of sight fails (a wall between them), even though a hearing-only ally would still perceive the user", () => {
    const user = actorOf();
    expect(passes(actorOf(), user, ctxFor({ walls: [wall] }))).toBe(false);
    expect(allyMatchesBuffFilter({ type: "perceivesUser" }, actorOf(), user, { ...ctxFor({ walls: [wall] }), combatant: { id: "grd", token: at(0, 0) } })).toBe(true);
  });
  it("is not interchangeable with perceivesUser: a user blind to a perceiving ally still fails, and a Blinded-only ally that perceives the user is irrelevant to it", () => {
    const ally = actorOf({ conditions: plain("blinded") }); // the ALLY blinded: the bodyguard still sees and hears it
    expect(passes(ally, actorOf())).toBe(true);
    expect(allyMatchesBuffFilter({ type: "perceivesUser" }, actorOf(), actorOf({ conditions: plain("blinded") }), ctxFor())).toBe(true); // perceivesUser never reads the user's own senses
    expect(passes(actorOf(), actorOf({ conditions: plain("blinded") }))).toBe(false);
  });
  it("is false when the data is unreadable: no ctx, no tokens, unreadable conditions on either actor", () => {
    expect(passes(actorOf(), actorOf(), null)).toBe(false);
    expect(passes(actorOf(), actorOf(), { ...ctxFor(), combatant: { id: "grd" } })).toBe(false);
    expect(passes(actorOf(), actorOf(), ctxFor({ ally: { id: "c1" } }))).toBe(false);
    expect(passes(actorOf(), { ...actorOf(), conditions: null })).toBe(false);
    expect(passes({ ...actorOf(), conditions: null }, actorOf())).toBe(false);
  });
});

describe("Artificer's Command is offered to a lower-level construct that perceives her (#1949)", () => {
  const ulistul = load("tests/fixtures/npc-ally-single-slice.json");
  const hash = "063ef904640999";
  const raw = load("data/npc-ally-single-effects.json");
  const { entries: singleEntries } = validateAllySingleTable(raw);
  beforeEach(() => {
    setAllySingleTable(singleEntries);
    for (const e of ulistul.effects) effectDocs[`Compendium.pf2e.bestiary-effects.Item.${e.id}`] = { slug: "effect-artificers-command", name: e.name, system: { rules: e.system.rules, duration: e.system.duration } };
  });
  afterEach(() => setAllySingleTable(null));
  const item = (frequency) => {
    const f = structuredClone(ulistul.entries.find((x) => x.descriptionHash === hash).item);
    if (frequency !== undefined) f.system.frequency = frequency;
    return { ...f, id: "ac1", uuid: "Actor.cmd.Item.ac1", slug: "artificers-command" };
  };
  const board = (others, { frequency, flag } = {}) => {
    const actor = actorOf({ name: "ulistul", level: 11, items: [item(frequency)] });
    const combatant = { id: "ulistul", name: "ulistul", actor, token: at(0, 0), isDefeated: false };
    const flags = { detection: flag };
    return { combat: { round: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [combatant, ...others], getFlag: (_m, k) => flags[k] }, combatant };
  };
  const names = async (ctx, actions = 3) => (await computeNpcSelfEntries(ctx.combat, ctx.combatant, actions)).filter((e) => e.name === "Artificer's Command").map((e) => e.targetId);
  it("the entry is in the shipped table, a free action, once per round, 60 feet, construct, with the two new filters", () => {
    const e = singleEntries.find((x) => x.name === "Artificer's Command");
    expect(e).toMatchObject({ key: "ally-single|artificers-command", descriptionHash: hash, cost: 0, rangeFeet: 60, targetFilter: "construct", oncePerRound: true, effectUuid: "Compendium.pf2e.bestiary-effects.Item.FjcvJWPFwkyy5vEk" });
    expect(e.filters).toEqual([{ type: "lowerLevelThanSelf" }, { type: "perceivesUser" }]);
    expect(e.fixture).toEqual({ name: e.name, cost: 0, descriptionHash: hash });
  });
  it("offers a lower-level construct within 60 feet, free (with no actions left too), and not an equal-level, a higher-level, a non-construct, a far one or an opponent", async () => {
    const ctx = board([
      mate("ok", 3, 0, { traits: ["construct"], level: 10 }), mate("equal", 3, 1, { traits: ["construct"], level: 11 }), mate("higher", 3, 2, { traits: ["construct"], level: 12 }),
      mate("flesh", 4, 0, { traits: ["humanoid"], level: 3 }), mate("far", 20, 0, { traits: ["construct"], level: 3 }), mate("foe", 5, 0, { traits: ["construct"], level: 3, disposition: 1 }),
    ]);
    expect(await names(ctx)).toEqual(["ok"]);
    expect(await names(ctx, 0)).toEqual(["ok"]);
  });
  it("a construct with no line of sight (a wall), a Deafened-only, a Blinded-only and a hidden one are still offered; undetected and Blinded-and-Deafened ones are not (the offer lists at most 3 allies, so the cases are split)", async () => {
    const construct = (id, gx, extra = {}) => mate(id, gx, 0, { traits: ["construct"], level: 3, ...extra });
    const wall = { contents: [{ c: [200, -500, 200, 500], move: 20, sight: 20, sound: 20, door: 0 }] };
    const some = board([construct("walled", 3), construct("deaf", 4, { conditions: [{ slug: "deafened" }] }), construct("blind", 5, { conditions: [{ slug: "blinded" }] })]);
    some.combat.scene.walls = wall;
    expect((await names(some)).sort()).toEqual(["blind", "deaf", "walled"]);
    const hidden = board([construct("hid", 3)], { flag: { ulistul: { hid: "hidden" } } });
    expect(await names(hidden)).toEqual(["hid"]);
    const none = board(
      [construct("unseen", 3), construct("unnoticed", 4), construct("both", 5, { conditions: [{ slug: "blinded" }, { slug: "deafened" }] })],
      { flag: { ulistul: { unseen: "undetected", unnoticed: "unnoticed" } } },
    );
    expect(await names(none)).toEqual([]);
  });
  it("once per round: spent for the round it is used in, offered again the next round (the module's one-round recharge, the live shape's counter ignored)", async () => {
    const live = { max: 1, per: "round", value: 0 };
    const ctx = board([mate("ok", 3, 0, { traits: ["construct"], level: 10 })], { frequency: live });
    expect(await names(ctx)).toEqual(["ok"]);
  });
  it("a changed text drops the entry", async () => {
    const ctx = board([mate("ok", 3, 0, { traits: ["construct"], level: 10 })]);
    const it0 = ctx.combatant.actor.items[0];
    it0.system.description = { value: it0.system.description.value.replace("lower than hers", "lower than his") };
    expect(await names(ctx)).toEqual([]);
  });
});
