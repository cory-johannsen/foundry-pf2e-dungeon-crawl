import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { CHOICE_EFFECT_ALLOWLIST, restrictChoices, legalChoices } from "../scripts/feat-effect-choices.mjs";
import { choiceSelfEffectEntries, executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { divineSlotCastRecorded } from "../scripts/agent-feature-state.mjs";
import { multiPickCtx, ownedUnarmedBases, reloadableFirearmIds, waterDivisorFor } from "../scripts/multi-pick-choices.mjs";
import { getAgentTurnState, setAgentTurnState } from "../scripts/combat-leaves-2.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3334: Mineral Deposits, Mutate Weapon, Shielding Wave, Exploding Bullet. Real pack effects and feats (pf2e 8.7.2, read through
// checkPf2eDataDir), actors in the LIVE shape: getRollOptions() an Array, system.actions an Array of strike data whose `item` carries
// `system.baseItem`, the effect's `_stats.compendiumSource`, firearms with `system.reload.value` a string and `subitems` holding the loaded round.
const pf2e = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const skip = pf2e.missing;

const FEATS = {
  "mineral-deposits": ["feats/ancestry/versatile-heritages/dragonblood/mineral-deposits.json", "feat-effects/effect-mineral-deposits.json", "feat"],
  "mutate-weapon": ["feats/ancestry/fleshwarp/level-5/mutate-weapon.json", "feat-effects/effect-mutate-weapon.json", "feat"],
  "shielding-wave": ["actions/ancestry/merfolk/shielding-wave.json", "feat-effects/effect-shielding-wave.json", "action"],
  "exploding-bullet": ["feats/class/magus/level-4/exploding-bullet.json", "feat-effects/effect-exploding-bullet.json", "feat"],
};

/** The real pack feat/action as a live item (slug derived from the name: the pack JSON has no system.slug). */
function featItem(slug) {
  const [file, , type] = FEATS[slug];
  const doc = pack(file);
  return {
    id: `feat-${slug}`, uuid: `Actor.a.Item.feat-${slug}`, slug, name: doc.name, type,
    system: { ...structuredClone(doc.system), slug, frequency: doc.system.frequency ? { ...doc.system.frequency, value: doc.system.frequency.max } : null },
    flags: { pf2e: { rulesSelections: {} } }, getOriginData: () => ({ rollOptions: [] }), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}
/** The real pack effect with the live Effect shape: sourceId and `_stats.compendiumSource` both the pack uuid. */
function effectDoc(slug) {
  const doc = pack(FEATS[slug][1]);
  const uuid = `Compendium.pf2e.feat-effects.Item.${doc._id}`;
  return {
    name: doc.name, slug: sluggify(doc.name), system: doc.system, uuid,
    toObject: () => ({ _id: doc._id, name: doc.name, type: "effect", img: doc.img, flags: { core: { sourceId: uuid } }, _stats: { compendiumSource: uuid }, system: { ...structuredClone(doc.system), traits: { value: [] } } }),
  };
}

/** A live strike entry of `actor.system.actions`: an unarmed weapon item with a base type (the pack's AdjustStrike matches `item:base:<x>`). */
const strike = (base, { baseItem = base } = {}) => ({
  type: "strike", slug: base, label: base,
  item: { id: `s-${base}`, slug: base, type: "weapon", system: { category: "unarmed", baseItem, traits: { value: ["unarmed"] } }, traits: new Set(["unarmed"]) },
});

/** A merfolk or fleshwarp character: a combatant on a scene whose token sits in `submerged` (or dry) terrain. */
function actorFor(slug, { level = 9, rollOptions = [], actions = [], items = [], submerged = null, waterTrait = false } = {}) {
  const feat = featItem(slug);
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: feat.type === "action" ? [feat] : [], feat: feat.type === "feat" ? [feat] : [], effect: [] });
  const a = c.actor;
  a.level = level;
  a.items = [feat, ...items];
  a.itemTypes.weapon = items.filter((i) => i.type === "weapon");
  a.itemTypes.ammo = items.filter((i) => i.type === "ammo");
  a.getRollOptions = () => [`self:level:${level}`, ...rollOptions];
  a.system.actions = actions;
  a.combatant = c;
  if (submerged !== null) {
    const scene = { grid: { size: 100 }, regions: [{ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water", submerged } }], testPoint: () => true }] };
    c.token.parent = scene;
    c.token.document = c.token;
  }
  c.combat = { id: "cb", round: 1, turn: 0, combatants: [c], getFlag: () => undefined, setFlag: async () => {} };
  c.token.elevation = 0;
  return { combatant: c, actor: a, feat, waterTrait };
}

const entriesFor = async (slug, world) => {
  const effect = effectDoc(slug);
  const out = await choiceSelfEffectEntries(world.actor, world.feat, effect, CHOICE_EFFECT_ALLOWLIST[slug], { cost: 1, isStance: false });
  return out.map((e) => e.entry.choice.value);
};

const run = async (slug, world, picks) => {
  installGlobals();
  const effect = effectDoc(slug);
  globalThis.fromUuid = vi.fn(async () => effect);
  const result = await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: { picks: picks.map(([ruleIndex, value]) => ({ ruleIndex, value })) }, replacesStance: null });
  const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
  return { result, created };
};

beforeEach(() => installGlobals());

describe("Mineral Deposits (#3334)", () => {
  it.skipIf(skip)("offers cold iron and silver for each owned unarmed attack: claw only gives two entries", async () => {
    const world = actorFor("mineral-deposits", { actions: [strike("claw")] });
    expect(await entriesFor("mineral-deposits", world)).toEqual(["cold-iron+claw", "silver+claw"]);
  });
  it.skipIf(skip)("claw and jaws give four entries; a tail the actor lacks is never offered", async () => {
    const world = actorFor("mineral-deposits", { actions: [strike("claw"), strike("jaws")] });
    expect(await entriesFor("mineral-deposits", world)).toEqual(["cold-iron+claw", "cold-iron+jaws", "silver+claw", "silver+jaws"]);
  });
  it.skipIf(skip)("adamantine joins at 17th level (the pack's own self:level predicate), not at 9th", async () => {
    const at17 = actorFor("mineral-deposits", { level: 17, actions: [strike("claw")] });
    expect(await entriesFor("mineral-deposits", at17)).toEqual(["cold-iron+claw", "silver+claw", "adamantine+claw"]);
  });
  it.skipIf(skip)("an actor with no claw, jaws or tail Strike is offered nothing", async () => {
    expect(await entriesFor("mineral-deposits", actorFor("mineral-deposits", { actions: [] }))).toEqual([]);
    expect(await entriesFor("mineral-deposits", actorFor("mineral-deposits", { actions: [strike("fist")] }))).toEqual([]);
  });
  it("owned attacks read the base type of an unarmed Strike (Array or Set of actions); a Strike without the base is not owned", () => {
    const actions = [strike("claw"), strike("jaws"), strike("tail", { baseItem: null }), { type: "strike", slug: "dagger", item: { system: { category: "simple", baseItem: "dagger", traits: { value: [] } } } }];
    expect(ownedUnarmedBases({ system: { actions } }).sort()).toEqual(["claw", "jaws"]);
    expect(ownedUnarmedBases({ system: { actions: new Set(actions) } }).sort()).toEqual(["claw", "jaws"]);
    expect(ownedUnarmedBases({}).length).toBe(0);
    // a base type outside claw/jaws/tail, and a claw-based item that is not an unarmed attack, are not owned
    expect(ownedUnarmedBases({ system: { actions: [strike("fist")] } })).toEqual([]);
    expect(ownedUnarmedBases({ system: { actions: [{ type: "strike", slug: "claw", item: { system: { category: "martial", baseItem: "claw", traits: { value: [] } } } }] } })).toEqual([]);
    // the `unarmed` trait alone (derived Set) counts as unarmed
    expect(ownedUnarmedBases({ system: { actions: [{ type: "strike", item: { system: { baseItem: "jaws" }, traits: new Set(["unarmed"]) } }] } })).toEqual(["jaws"]);
  });
  it("restrictChoices keeps only the owned attacks and nothing without the computed fact; the material set is untouched", () => {
    const config = CHOICE_EFFECT_ALLOWLIST["mineral-deposits"];
    const attacks = [{ value: "claw" }, { value: "jaws" }, { value: "tail" }];
    expect(restrictChoices(attacks, config, { flag: "attack", setCount: 2, ownedAttacks: ["jaws"] })).toEqual([{ value: "jaws" }]);
    expect(restrictChoices(attacks, config, { flag: "attack", setCount: 2 })).toEqual([]);
    expect(restrictChoices([{ value: "silver" }], config, { flag: "material", setCount: 2 })).toEqual([{ value: "silver" }]);
  });
  it.skipIf(skip)("executing bakes both picks, ends at the end of the turn (pf2e's turn-end form) and with the encounter, and spends the use", async () => {
    const world = actorFor("mineral-deposits", { actions: [strike("claw")] });
    world.combatant.initiative = 14;
    const { result, created } = await run("mineral-deposits", world, [[0, "silver"], [1, "claw"]]);
    expect(result.performed).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ material: "silver", attack: "claw" });
    expect(created[0].system.duration).toEqual({ value: 0, unit: "rounds", expiry: "turn-end", sustained: false });
    expect(created[0].system.start.initiative).toBe(14);
    expect(created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
    expect(created[0]._stats.compendiumSource).toMatch(/^Compendium\.pf2e\.feat-effects\.Item\./);
    expect(world.feat.update).toHaveBeenCalledWith({ "system.frequency.value": 0, "flags.pf2e-dungeon-crawl.frequencyRefillAt": 4600 }); // #3335: PT1H stamps worldTime (1000) + 3600
  });
  it.skipIf(skip)("a stale pick for an attack the actor no longer owns creates nothing", async () => {
    const world = actorFor("mineral-deposits", { actions: [strike("claw")] });
    const { result, created } = await run("mineral-deposits", world, [[0, "silver"], [1, "jaws"]]);
    expect(result.performed).toBe(false);
    expect(created).toHaveLength(0);
  });
});

describe("Mutate Weapon (#3334)", () => {
  it.skipIf(skip)("offers only the Living Weapon attacks the actor has, each with reach and accuracy", async () => {
    const world = actorFor("mutate-weapon", { level: 5, rollOptions: ["living-weapon:claw", "living-weapon:tail"] });
    expect(await entriesFor("mutate-weapon", world)).toEqual(["claw+reach", "claw+accuracy", "tail+reach", "tail+accuracy"]);
  });
  it.skipIf(skip)("an actor with no living-weapon roll option is offered nothing", async () => {
    expect(await entriesFor("mutate-weapon", actorFor("mutate-weapon", { level: 5 }))).toEqual([]);
  });
  it.skipIf(skip)("the pack's legal choices read the actor's live roll-option Array (not a rollOptions object)", () => {
    const world = actorFor("mutate-weapon", { level: 5, rollOptions: ["living-weapon:horn"] });
    const legal = legalChoices(effectDoc("mutate-weapon").toObject(), world.actor);
    expect(legal.map((s) => s.options.map((o) => o.value))).toEqual([["horn"], ["reach", "accuracy"]]);
  });
  it.skipIf(skip)("executing bakes the target and bonus and keeps the pack's own turn-end duration; a target the actor lacks creates nothing", async () => {
    const world = actorFor("mutate-weapon", { level: 5, rollOptions: ["living-weapon:jaws"] });
    const bad = await run("mutate-weapon", world, [[0, "tail"], [2, "reach"]]);
    expect(bad.result.performed).toBe(false);
    const good = await run("mutate-weapon", world, [[0, "jaws"], [2, "accuracy"]]);
    expect(good.result.performed).toBe(true);
    expect(good.created[0].flags.pf2e.rulesSelections).toEqual({ mutateWeaponTarget: "jaws", effectMutateWeapon: "accuracy" });
    expect(good.created[0].system.duration.expiry).toBe("turn-end");
  });
});

describe("Shielding Wave (#3334)", () => {
  it.skipIf(skip)("a dry creature is offered acid and fire at divisor 2 (half level)", async () => {
    const world = actorFor("shielding-wave", { level: 6, submerged: false });
    expect(await entriesFor("shielding-wave", world)).toEqual(["acid+2", "fire+2"]);
  });
  it.skipIf(skip)("a creature in a submerged region is offered divisor 1 (its level)", async () => {
    const world = actorFor("shielding-wave", { level: 6, submerged: true });
    expect(await entriesFor("shielding-wave", world)).toEqual(["acid+1", "fire+1"]);
  });
  it.skipIf(skip)("a creature that used a water-trait action this turn is offered divisor 1 even when dry", async () => {
    const world = actorFor("shielding-wave", { level: 6, submerged: false });
    world.combatant.combat.getFlag = (_m, key) => (key === "agentTurnState" ? { combatantId: "pc", round: 1, turn: 0, actionsRemaining: 2, mapIncrement: 0, waterActionThisTurn: true, counter: 1 } : undefined);
    expect(await entriesFor("shielding-wave", world)).toEqual(["acid+1", "fire+1"]);
  });
  it("a shallow (non-submerged) water zone is not submerged; a creature that walks on water is not either", () => {
    const shallow = actorFor("shielding-wave", { submerged: false });
    expect(waterDivisorFor(shallow.actor, { combat: shallow.combatant.combat })).toBe(2);
    const deep = actorFor("shielding-wave", { submerged: true });
    expect(waterDivisorFor(deep.actor, { combat: deep.combatant.combat })).toBe(1);
    deep.actor.flags = { "pf2e-dungeon-crawl": { walkOnWater: true } };
    deep.actor.getFlag = (_m, key) => (key === "walkOnWater" ? true : undefined);
    expect(waterDivisorFor(deep.actor, { combat: deep.combatant.combat })).toBe(2);
  });
  it("without a readable token the divisor is unknown and the entry's dry fallback (2) applies; the type set is untouched", () => {
    const bare = { combatant: null, getActiveTokens: () => [] };
    expect(waterDivisorFor(bare)).toBeUndefined();
    expect(multiPickCtx(bare, CHOICE_EFFECT_ALLOWLIST["shielding-wave"])).toEqual({});
    const config = CHOICE_EFFECT_ALLOWLIST["shielding-wave"];
    const divisors = [{ value: 2 }, { value: 1 }];
    expect(restrictChoices(divisors, config, { flag: "value", setCount: 2 })).toEqual([{ value: 2 }]);
    expect(restrictChoices(divisors, config, { flag: "value", setCount: 2, waterDivisor: 1 })).toEqual([{ value: 1 }]);
    expect(restrictChoices([{ value: "acid" }, { value: "fire" }], config, { flag: "resistance", setCount: 2, waterDivisor: 1 })).toEqual([{ value: "acid" }, { value: "fire" }]);
  });
  it.skipIf(skip)("executing a stale divisor (dry offer, now submerged) creates nothing; the current divisor creates the effect", async () => {
    const world = actorFor("shielding-wave", { level: 6, submerged: true });
    const stale = await run("shielding-wave", world, [[0, "fire"], [1, 2]]);
    expect(stale.result.performed).toBe(false);
    const fresh = await run("shielding-wave", world, [[0, "fire"], [1, 1]]);
    expect(fresh.result.performed).toBe(true);
    expect(fresh.created[0].flags.pf2e.rulesSelections).toEqual({ resistance: "fire", value: 1 });
  });
  it("the system's own formula floor(level / divisor) gives 0 at level 1 with divisor 2 (a named limit: the text says minimum 1) and the level at divisor 1", () => {
    const rule = effectDoc("shielding-wave").toObject().system.rules.find((r) => r.key === "Resistance");
    expect(rule.value).toBe("floor(@actor.level/@item.flags.system.rulesSelections.value)");
    expect(Math.floor(1 / 2)).toBe(0);
    expect(Math.floor(6 / 1)).toBe(6);
  });
});

describe("the turn's water-trait action (#3334)", () => {
  const waterSpell = (traits) => ({ id: "sp", system: { traits: { value: traits } }, traits: new Set(traits) });
  const caster = (spell) => ({ spellcasting: { get: () => ({ spells: { get: () => spell } }) } });
  const cast = { type: "cast", entryId: "e", spellId: "sp" };
  it("a resolved Cast a Spell of a water-trait spell records the action; any other spell does not", () => {
    expect(divineSlotCastRecorded({ candidate: cast, executionResult: {}, actor: caster(waterSpell(["water", "evocation"])), turnState: {} }).waterActionThisTurn).toBe(true);
    expect(divineSlotCastRecorded({ candidate: cast, executionResult: {}, actor: caster(waterSpell(["fire"])), turnState: {} }).waterActionThisTurn).toBeUndefined();
    expect(divineSlotCastRecorded({ candidate: cast, executionResult: { performed: false }, actor: caster(waterSpell(["water"])), turnState: {} }).waterActionThisTurn).toBeUndefined();
  });
  it("a water-trait action is still recorded when a divine slot cast already armed the turn", () => {
    const r = divineSlotCastRecorded({ candidate: cast, executionResult: {}, actor: caster(waterSpell(["water"])), turnState: { divineSlotCastThisTurn: true } });
    expect(r).toEqual({ divineSlotCastThisTurn: true, offerChanged: false, waterActionThisTurn: true });
  });
  it("a resolved feat or action with the water trait records it, Array or Set traits", () => {
    const item = { id: "f1", system: { traits: { value: ["water"] } } };
    const viaSet = { id: "f2", traits: new Set(["water"]), system: { traits: { value: [] } } };
    const other = { id: "f3", system: { traits: { value: ["concentrate"] } } };
    const a = { items: [item, viaSet, other], itemTypes: { action: [], feat: [] } };
    expect(divineSlotCastRecorded({ candidate: { type: "feat", itemId: "f1" }, executionResult: {}, actor: a, turnState: {} }).waterActionThisTurn).toBe(true);
    expect(divineSlotCastRecorded({ candidate: { type: "feat", itemId: "f2" }, executionResult: {}, actor: a, turnState: {} }).waterActionThisTurn).toBe(true);
    expect(divineSlotCastRecorded({ candidate: { type: "feat", itemId: "f3" }, executionResult: {}, actor: a, turnState: {} }).waterActionThisTurn).toBeUndefined();
  });
});

// A real pack firearm in its live shape: reload.value is a string, the loaded round is a subitem, the carry state is `equipped`.
function firearm(file, { loaded = false, hands = 1 } = {}) {
  const doc = pack(file);
  const w = {
    id: `w-${doc._id}`, name: doc.name, type: "weapon", slug: sluggify(doc.name), isBroken: false, isDestroyed: false,
    system: { ...structuredClone(doc.system), equipped: { carryType: "held", handsHeld: hands } },
    // live: getRollOptions("item") is an Array with the item's group and carry state
    getRollOptions: () => [`item:group:${doc.system.group}`, `item:slug:${sluggify(doc.name)}`, ...(hands > 0 ? ["item:equipped", `item:hands-held:${hands}`] : [])],
    subitems: loaded ? [{ type: "ammo", quantity: 1, system: { uses: { max: 1 } } }] : [],
    attach: vi.fn(async function () { this.subitems = [{ type: "ammo", quantity: 1, system: { uses: { max: 1 } } }]; }),
  };
  return w;
}
const ammoFor = (weapon) => ({ id: "ammo", type: "ammo", quantity: 3, isStowed: false, system: { uses: { max: 1 } }, isAmmoFor: (w) => w === weapon });

describe("Exploding Bullet (#3334)", () => {
  const PISTOL = "equipment/flintlock-pistol.json";
  const FIRE_LANCE = "equipment/fire-lance.json";
  const world = (weapons, extra = {}) => {
    const w = actorFor("exploding-bullet", { level: 4, items: weapons, ...extra });
    w.actor.itemTypes.ammo = weapons.map(ammoFor);
    w.actor.items = [...w.actor.items, ...w.actor.itemTypes.ammo];
    return w;
  };
  it.skipIf(skip)("a wielded unloaded one-action firearm is offered with fire and sonic", async () => {
    const pistol = firearm(PISTOL);
    expect(await entriesFor("exploding-bullet", world([pistol]))).toEqual([`fire+${pistol.id}`, `sonic+${pistol.id}`]);
  });
  it.skipIf(skip)("a loaded firearm, a two-action reload (fire lance) or no ammunition is not offered", async () => {
    expect(await entriesFor("exploding-bullet", world([firearm(PISTOL, { loaded: true })]))).toEqual([]);
    expect(await entriesFor("exploding-bullet", world([firearm(FIRE_LANCE, { hands: 2 })]))).toEqual([]);
    const noAmmo = world([firearm(PISTOL)]);
    noAmmo.actor.itemTypes.ammo = [];
    expect(await entriesFor("exploding-bullet", noAmmo)).toEqual([]);
  });
  it.skipIf(skip)("a firearm that is not wielded is not offered; with a loaded pistol and an empty second one only the empty one is", async () => {
    const stowed = firearm(PISTOL);
    stowed.system.equipped = { carryType: "worn", handsHeld: 0 };
    expect(await entriesFor("exploding-bullet", world([stowed]))).toEqual([]);
    const loaded = firearm(PISTOL, { loaded: true });
    const empty = firearm("equipment/jezail.json");
    expect(reloadableFirearmIds(world([loaded, empty]).actor)).toEqual([empty.id]);
  });
  it.skipIf(skip)("a firearm with a round already in one of two chambers is not unloaded, and a crossbow is not a firearm (the pack predicate is item:group:firearm)", () => {
    const partly = firearm(PISTOL, { loaded: true });
    partly.system.ammo.capacity = 2; // synthetic: two chambers, one round: an empty chamber exists but the weapon is loaded
    expect(reloadableFirearmIds(world([partly]).actor)).toEqual([]);
    const bow = firearm("equipment/crossbow.json", { hands: 2 }); // wielded in both hands, so only the group keeps it out
    expect(bow.system.group).toBe("crossbow");
    expect(reloadableFirearmIds(world([bow]).actor)).toEqual([]);
  });
  it.skipIf(skip)("executing reloads the firearm first, then creates the effect with the weapon picked", async () => {
    const pistol = firearm(PISTOL);
    const w = world([pistol]);
    const { result, created } = await run("exploding-bullet", w, [[0, "sonic"], [1, pistol.id]]);
    expect(result.performed).toBe(true);
    expect(pistol.attach).toHaveBeenCalledTimes(1);
    expect(pistol.subitems).toHaveLength(1);
    expect(created).toHaveLength(1);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ explodingBullet: "sonic", explodingBulletWeapon: pistol.id });
    expect(created[0].system.duration).toMatchObject({ unit: "rounds", value: 1, expiry: "turn-end" });
  });
  it.skipIf(skip)("a loaded firearm picked by a stale offer reloads nothing and creates nothing; a failed attach creates nothing", async () => {
    const loaded = firearm(PISTOL, { loaded: true });
    const stale = await run("exploding-bullet", world([loaded]), [[0, "fire"], [1, loaded.id]]);
    expect(stale.result.performed).toBe(false);
    expect(loaded.attach).not.toHaveBeenCalled();
    expect(stale.created).toHaveLength(0);
    const broken = firearm(PISTOL);
    broken.attach = vi.fn(async () => { throw new Error("no"); });
    const failed = await run("exploding-bullet", world([broken]), [[0, "fire"], [1, broken.id]]);
    expect(failed.result.performed).toBe(false);
    expect(failed.created).toHaveLength(0);
  });
  it("restrictChoices keeps only the reloadable firearm ids and nothing without the computed fact", () => {
    const config = CHOICE_EFFECT_ALLOWLIST["exploding-bullet"];
    const guns = [{ value: "a" }, { value: "b" }];
    expect(restrictChoices(guns, config, { flag: "explodingBulletWeapon", setCount: 2, reloadableFirearms: ["b"] })).toEqual([{ value: "b" }]);
    expect(restrictChoices(guns, config, { flag: "explodingBulletWeapon", setCount: 2 })).toEqual([]);
    expect(restrictChoices([{ value: "fire" }, { value: "sonic" }], config, { flag: "explodingBullet", setCount: 2 })).toEqual([{ value: "fire" }, { value: "sonic" }]);
  });
});

describe("the water-action turn state is stored and read back (#3334)", () => {
  // live shape: Combat flags are a store behind getFlag/setFlag; the module's flag is one plain object
  const combat = () => {
    const store = {};
    return { round: 2, turn: 1, getFlag: (_m, k) => store[k], setFlag: async (_m, k, v) => { store[k] = v; }, store };
  };
  const base = { actionsRemaining: 2, mapIncrement: 0 };
  it("a recorded water action survives a write and a read; a turn without one reads no field", async () => {
    const c = combat();
    await setAgentTurnState(c, "cb1", { ...base, waterActionThisTurn: true });
    expect(c.store.agentTurnState.waterActionThisTurn).toBe(true);
    expect(getAgentTurnState(c, "cb1").waterActionThisTurn).toBe(true);
    const d = combat();
    await setAgentTurnState(d, "cb1", base);
    expect("waterActionThisTurn" in d.store.agentTurnState).toBe(false);
    expect(getAgentTurnState(d, "cb1").waterActionThisTurn).toBeUndefined();
  });
  it("dungeon-combat.mjs stores the recorded action in exactly one line beside divineSlotCastThisTurn", () => {
    const src = readCombatSource();
    const lines = src.split("\n").filter((l) => l.includes("waterActionThisTurn"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("if (divineCast.waterActionThisTurn) nextTurnState.waterActionThisTurn = true;");
  });
});
