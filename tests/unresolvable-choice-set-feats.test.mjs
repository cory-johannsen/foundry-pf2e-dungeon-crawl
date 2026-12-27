import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { CHOICE_EFFECT_ALLOWLIST, COMBAT_SKILLS, applyChoice, legalChoices, primaryWeaponId, restrictChoices } from "../scripts/feat-effect-choices.mjs";
import { choiceSelfEffectEntries, executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { markLastActionDivineCast, markLastActionSpellCast } from "../scripts/agent-feature-state.mjs";
import { buildFeatVocabulary, lastActionTypeOf, recordLastAction } from "../scripts/agent-candidates.mjs";
import { skillGainsFor } from "../scripts/multi-pick-choices.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";

// #3335: Inspiring Recitation, Memory of Skill, Psi Strikes, Herald's Weapon, Apparition's Enhancement. Real pack feats, effects and weapons
// (pf2e 8.7.2, read through checkPf2eDataDir) on unlinked synthetic actors in the LIVE shape: getRollOptions() an Array holding
// `skill:<slug>:rank:<n>`, `actor.skills[slug] = {rank, mod}`, `system.actions` strike data whose `item` is a weapon item and whose `ready` says
// wielded (the virtual fist `xxPF2ExUNARMEDxx` is no embedded item), and an `attacks` ChoiceSet whose value is the Strike's SLUG (pf2e.mjs
// ChoiceSetRuleElement `item.slug ?? sluggify(item.name)`), where `ownedItems` (Inventive Offensive) stores an item ID.
const pf2e = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const skip = pf2e.missing;

const FEATS = {
  "inspiring-recitation": ["feats/archetype/lion-blade/inspiring-recitation.json", "feat-effects/effect-inspiring-recitation.json"],
  "memory-of-skill": ["feats/ancestry/samsaran/level-9/memory-of-skill.json", "feat-effects/effect-memory-of-skill.json"],
  "psi-strikes": ["feats/class/psychic/level-4/psi-strikes.json", "feat-effects/effect-psi-strikes.json"],
  "heralds-weapon": ["feats/archetype/mortal-herald/heralds-weapon.json", "feat-effects/effect-heralds-weapon.json"],
  "apparitions-enhancement": ["feats/class/animist/level-4/apparitions-enhancement.json", "feat-effects/effect-apparitions-enhancement.json"],
};
// the live CONFIG.PF2E.skills: slug -> {label, attribute}, no Perception and no Lore
const SKILL_CONFIG = Object.fromEntries(
  ["acrobatics", "arcana", "athletics", "crafting", "deception", "diplomacy", "intimidation", "medicine", "nature", "occultism", "performance", "religion", "society", "stealth", "survival", "thievery"].map((s) => [s, { label: `PF2E.Skill.${s}`, attribute: "dex" }]),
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

/** A weapon item from a real pack weapon (`slug` derived from the name: the pack has no system.slug), live-shaped. */
function weaponFromPack(file, { id, held = true, striking = 0 } = {}) {
  const doc = pack(file);
  const slug = sluggify(doc.name);
  return {
    id: id ?? `w-${slug}`, slug, name: doc.name, type: "weapon",
    system: { ...structuredClone(doc.system), runes: { ...doc.system.runes, striking }, equipped: { carryType: held ? "held" : "worn", handsHeld: held ? 1 : 0 } },
    getRollOptions: () => ["item:melee", ...(held ? ["item:hands-held:1"] : [])],
  };
}
/** The basic unarmed Strike pf2e adds to `system.actions` (a virtual item, not in `actor.items`). */
const fistItem = () => ({
  id: "xxPF2ExUNARMEDxx", slug: "fist", name: "Fist", type: "weapon",
  system: { category: "unarmed", damage: { dice: 1, die: "d4", damageType: "bludgeoning" }, runes: { striking: 0 }, traits: { value: ["unarmed"] }, equipped: { carryType: "worn", handsHeld: 0 } },
  getRollOptions: () => ["item:melee", "item:unarmed"],
});
const strikeOf = (item, { ready = true } = {}) => ({ type: "strike", slug: item.slug, label: item.name, ready, item });

/** A character: skills `{slug: rank}`, strikes (`actions`), `level`. */
function characterWith(slug, { level = 9, ranks = {}, mods = {}, actions = [], items = [] } = {}) {
  const feat = featItem(slug);
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: [], feat: [feat], effect: [] });
  const a = c.actor;
  a.level = level;
  a.items = [feat, ...items];
  a.skills = Object.fromEntries(Object.keys(SKILL_CONFIG).map((s) => [s, { slug: s, rank: ranks[s] ?? 0, mod: mods[s] ?? 0 }]));
  a.getRollOptions = () => [`self:level:${level}`, ...Object.keys(SKILL_CONFIG).map((s) => `skill:${s}:rank:${ranks[s] ?? 0}`)];
  a.system.actions = actions;
  a.combatant = c;
  c.combat = { id: "cb", round: 1, turn: 0, combatants: [c], getFlag: () => undefined, setFlag: async () => {} };
  return { combatant: c, actor: a, feat };
}
const entriesFor = (slug, world) =>
  choiceSelfEffectEntries(world.actor, world.feat, effectDoc(slug), CHOICE_EFFECT_ALLOWLIST[slug], { cost: 1, isStance: false });
const valuesFor = async (slug, world) => (await entriesFor(slug, world)).map((e) => e.entry.choice.value);

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.PF2E.skills = SKILL_CONFIG;
});

describe("the allow-list entries (#3335)", () => {
  it("the five feats are on the list; the effects' ChoiceSets are skills (x2) and attacks (x3) with the reviewed flags", () => {
    for (const s of Object.keys(FEATS)) expect(CHOICE_EFFECT_ALLOWLIST[s], s).toBeTruthy();
    if (skip) return;
    const sets = (s) => effectDoc(s).system.rules.filter((r) => r.key === "ChoiceSet").map((r) => ({ choices: r.choices, flag: r.flag }));
    expect(sets("inspiring-recitation")).toEqual([{ choices: { config: "skills" }, flag: "skill" }]);
    expect(sets("memory-of-skill")[0]).toMatchObject({ flag: "skill", choices: { config: "skills" } });
    for (const s of ["psi-strikes", "heralds-weapon", "apparitions-enhancement"]) expect(sets(s), s).toEqual([{ choices: { attacks: true }, flag: "weapon" }]);
  });
});

describe("Inspiring Recitation", () => {
  it.skipIf(skip)("offers exactly the combat skills to a character trained in Performance", async () => {
    const world = characterWith("inspiring-recitation", { ranks: { performance: 1 } });
    expect((await valuesFor("inspiring-recitation", world)).sort()).toEqual([...COMBAT_SKILLS].sort());
    expect(COMBAT_SKILLS).toHaveLength(7);
  });
  it.skipIf(skip)("refuses an untrained Performance (the bonus would be +0), and an NPC (rank null)", async () => {
    expect(await valuesFor("inspiring-recitation", characterWith("inspiring-recitation", { ranks: { performance: 0 } }))).toEqual([]);
    const npc = characterWith("inspiring-recitation", {});
    npc.actor.type = "npc";
    npc.actor.skills.performance = { slug: "performance", rank: null, mod: 9 };
    expect(await valuesFor("inspiring-recitation", npc)).toEqual([]);
  });
  it.skipIf(skip)("the effect's value reads the Performance rank and the selector is the picked skill slug", () => {
    const rules = effectDoc("inspiring-recitation").system.rules;
    expect(rules[1]).toMatchObject({ key: "FlatModifier", type: "status", value: "@actor.system.skills.performance.rank", selector: "{item|flags.system.rulesSelections.skill}" });
  });
});

describe("Memory of Skill", () => {
  it.skipIf(skip)("refuses a master skill (the pack predicate: rank at most 2) and offers the one combat skill with the biggest gain", async () => {
    // untrained -> trained adds level + 2 = 11; a rank 1 or 2 skill gains 2; master (3) and legendary (4) are refused
    const world = characterWith("memory-of-skill", { level: 9, ranks: { athletics: 3, medicine: 4, acrobatics: 2, stealth: 1, thievery: 1, intimidation: 1, deception: 1 }, mods: { acrobatics: 20 } });
    const legal = legalChoices(effectDoc("memory-of-skill").toObject(), world.actor, (k) => k, CHOICE_EFFECT_ALLOWLIST["memory-of-skill"]);
    const skills = legal[0].options.map((o) => o.value);
    expect(skills).not.toContain("athletics");
    expect(skills).not.toContain("medicine");
    expect(skills).toContain("acrobatics");
    expect(await valuesFor("memory-of-skill", world)).toEqual(["acrobatics"]); // every legal skill gains 2: the highest modifier (acrobatics 20) is the one entry
  });
  it.skipIf(skip)("picks the highest gain: an untrained combat skill beats a trained one; with equal gains the higher modifier wins", async () => {
    const world = characterWith("memory-of-skill", { level: 9, ranks: { athletics: 2, acrobatics: 2, deception: 1, intimidation: 1, medicine: 1, stealth: 1, thievery: 0 } });
    expect(await valuesFor("memory-of-skill", world)).toEqual(["thievery"]);
    const equal = characterWith("memory-of-skill", { level: 9, ranks: { athletics: 2, acrobatics: 2, deception: 1, intimidation: 2, medicine: 1, stealth: 1, thievery: 2 }, mods: { medicine: 12, intimidation: 15 } });
    expect(await valuesFor("memory-of-skill", equal)).toEqual(["intimidation"]);
  });
  it.skipIf(skip)("a stale or forged pick (a master skill, or a skill that is not the best) is refused at execution", () => {
    const world = characterWith("memory-of-skill", { ranks: { athletics: 3, thievery: 0, stealth: 1, acrobatics: 1, deception: 1, intimidation: 1, medicine: 1 } });
    const source = effectDoc("memory-of-skill").toObject();
    const config = CHOICE_EFFECT_ALLOWLIST["memory-of-skill"];
    const ctx = { skillGains: skillGainsFor(world.actor) };
    expect(applyChoice(source, world.actor, { ruleIndex: 0, value: "athletics" }, (k) => k, config, ctx)).toBeNull();
    expect(applyChoice(source, world.actor, { ruleIndex: 0, value: "stealth" }, (k) => k, config, ctx)).toBeNull();
    expect(applyChoice(source, world.actor, { ruleIndex: 0, value: "thievery" }, (k) => k, config, ctx)?.flags.pf2e.rulesSelections).toEqual({ skill: "thievery" });
  });
  it("skillGainsFor: untrained gains level + 2, rank 1-2 gain 2, rank 3+ and an NPC's null rank gain nothing", () => {
    const actor = { level: 9, skills: { a: { rank: 0, mod: 1 }, b: { rank: 1, mod: 12 }, c: { rank: 2, mod: 5 }, d: { rank: 3, mod: 20 }, e: { rank: 4 }, f: { rank: null, mod: 3 } } };
    expect(skillGainsFor(actor)).toEqual({ a: { gain: 11, mod: 1 }, b: { gain: 2, mod: 12 }, c: { gain: 2, mod: 5 } });
    expect(skillGainsFor({})).toEqual({});
  });
  it.skipIf(skip)("an NPC is offered nothing (no proven rank), so the NPC row stays off", async () => {
    const npc = characterWith("memory-of-skill", {});
    npc.actor.type = "npc";
    npc.actor.skills = Object.fromEntries(Object.keys(SKILL_CONFIG).map((s) => [s, { slug: s, rank: null, mod: 10 }]));
    npc.actor.getRollOptions = () => ["self:level:9"];
    expect(await valuesFor("memory-of-skill", npc)).toEqual([]);
  });
  it.skipIf(skip)("the created effect ends with the combat and carries the skill selection", async () => {
    const world = characterWith("memory-of-skill", { ranks: { athletics: 3, thievery: 0, stealth: 1, acrobatics: 1, deception: 1, intimidation: 1, medicine: 1 } });
    world.actor.items = [world.feat];
    globalThis.fromUuid = vi.fn(async () => effectDoc("memory-of-skill"));
    const result = await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: { ruleIndex: 0, value: "thievery" }, replacesStance: null });
    const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
    expect(result.performed).toBe(true);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ skill: "thievery" });
    expect(created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
    expect(created[0].system.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
});

describe("the primary Strike of the attacks feats", () => {
  const longsword = () => weaponFromPack("equipment/longsword.json");
  const greatsword = (o) => weaponFromPack("equipment/greatsword.json", o);
  const dagger = () => weaponFromPack("equipment/dagger.json");

  it.skipIf(skip)("the attacks choice value is the Strike's SLUG (pf2e's own value), which the effect's selectors match", async () => {
    const world = characterWith("psi-strikes", { actions: [strikeOf(longsword())] });
    const legal = legalChoices(effectDoc("psi-strikes").toObject(), world.actor, (k) => k, CHOICE_EFFECT_ALLOWLIST["psi-strikes"]);
    expect(legal[0].options.map((o) => o.value)).toEqual(["longsword"]);
    const out = await entriesFor("psi-strikes", world);
    const source = applyChoice(effectDoc("psi-strikes").toObject(), world.actor, out[0].entry.choice, (k) => k, CHOICE_EFFECT_ALLOWLIST["psi-strikes"]);
    expect(source.flags.pf2e.rulesSelections).toEqual({ weapon: "longsword" });
    // pf2e's `{item|flags.system.rulesSelections.weapon}-damage` resolves to the Strike's damage domain `<slug>-damage`
    expect(`${source.flags.pf2e.rulesSelections.weapon}-damage`).toBe("longsword-damage");
    // Herald's Weapon's trait predicate is `item:slug:<value>`, the weapon item's own slug
    expect(`item:slug:${source.flags.pf2e.rulesSelections.weapon}`).toBe(`item:slug:${longsword().slug}`);
  });
  it.skipIf(skip)("the primary Strike is the ready one with the highest average damage; the virtual fist is a candidate; a stowed weapon is not", async () => {
    const fist = fistItem();
    const hands = characterWith("heralds-weapon", { actions: [strikeOf(fist), strikeOf(longsword()), strikeOf(greatsword({ held: false }), { ready: false })] });
    expect(await valuesFor("heralds-weapon", hands)).toEqual(["longsword"]); // d8 beats the fist's d4; the stowed d12 is not ready
    const bare = characterWith("heralds-weapon", { actions: [strikeOf(fist), strikeOf(dagger(), { ready: false })] });
    expect(await valuesFor("heralds-weapon", bare)).toEqual(["fist"]);
    const striking = characterWith("heralds-weapon", { actions: [strikeOf(weaponFromPack("equipment/longsword.json", { striking: 1 })), strikeOf(greatsword())] });
    expect(await valuesFor("heralds-weapon", striking)).toEqual(["longsword"]); // 2d8 = 9 > d12 = 6.5
  });
  it("primaryWeaponId takes both option shapes: a slug through system.actions, an item id through actor.items (Inventive Offensive)", () => {
    const a = { id: "idA", slug: "a-sword", name: "A Sword", system: { damage: { dice: 1, die: "d6" }, runes: { striking: 0 } } };
    const b = { id: "idB", slug: "b-sword", name: "B Sword", system: { damage: { dice: 1, die: "d10" }, runes: { striking: 0 } } };
    const bySlug = { system: { actions: [strikeOf(a), strikeOf(b)] }, items: [a, b] };
    expect(primaryWeaponId(bySlug, [{ value: "a-sword" }, { value: "b-sword" }])).toBe("b-sword");
    expect(primaryWeaponId({ items: [a, b] }, [{ value: "idA" }, { value: "idB" }])).toBe("idB");
    expect(primaryWeaponId({ system: { actions: [] }, items: [a, b] }, [{ value: "idA" }])).toBe("idA");
    expect(primaryWeaponId({ system: { actions: [strikeOf(b, { ready: false })] } }, [{ value: "b-sword" }])).toBeNull();
    expect(primaryWeaponId({}, [{ value: "x" }])).toBeNull();
  });
  it.skipIf(skip)("an actor with no ready Strike is offered nothing", async () => {
    expect(await valuesFor("psi-strikes", characterWith("psi-strikes", { actions: [] }))).toEqual([]);
    expect(await valuesFor("psi-strikes", characterWith("psi-strikes", { actions: [strikeOf(longsword(), { ready: false })] }))).toEqual([]);
  });
  it.skipIf(skip)("the effect is created with the slug selection", async () => {
    const world = characterWith("heralds-weapon", { actions: [strikeOf(longsword())] });
    globalThis.fromUuid = vi.fn(async () => effectDoc("heralds-weapon"));
    const result = await executeSelfEffectFeat(world.combatant, { itemId: world.feat.id, choice: { ruleIndex: 0, value: "longsword" }, replacesStance: null });
    const created = world.actor.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1]);
    expect(result.performed).toBe(true);
    expect(created[0].flags.pf2e.rulesSelections).toEqual({ weapon: "longsword" });
    expect(created[0].flags["pf2e-dungeon-crawl"].endsWithCombat).toBe(true);
    expect(created[0].system.duration).toMatchObject({ unit: "minutes", value: 1 });
  });
});

describe("requiresLastActionCast (#3335)", () => {
  const entry = (extra = {}) => ({ itemId: "f", slug: "psi-strikes", name: "Psi Strikes", cost: 0, traits: [], requiresLastActionCast: true, ...extra });
  const offered = (turnState, e = entry()) => buildFeatVocabulary({ selfEffectEntries: [e], turnState }).length === 1;
  const spell = (extra = {}) => ({ id: "sp", isCantrip: false, rank: 3, system: { traits: { value: [] }, level: { value: 3 } }, ...extra });
  const caster = (sp) => ({ spellcasting: { get: () => ({ id: "en", system: { tradition: { value: "arcane" }, prepared: { value: "prepared" } }, spells: { get: () => sp } }) } });
  const cast = { type: "castAttack", entryId: "en", spellId: "sp" };
  const after = (candidate, sp = spell(), result = {}) => {
    const record = recordLastAction({ lastAction: null, actionsRemaining: 2 }, { type: lastActionTypeOf(candidate) });
    return markLastActionDivineCast({ lastAction: record.lastAction, candidate, executionResult: result, actor: caster(sp) });
  };

  it("the stamp is {cantrip, rank} on a resolved cast: a leveled spell, a cantrip (by flag or trait), an unreadable spell", () => {
    expect(after(cast).spellCast).toEqual({ cantrip: false, rank: 3 });
    expect(after(cast, spell({ isCantrip: true, rank: 2 })).spellCast).toEqual({ cantrip: true, rank: 2 });
    expect(after(cast, spell({ system: { traits: { value: ["cantrip"] }, level: { value: 1 } }, rank: undefined })).spellCast).toEqual({ cantrip: true, rank: 1 });
    expect(after(cast, null).spellCast).toEqual({ cantrip: null, rank: null });
    expect(after(cast).type).toBe("cast");
  });
  it("a cast that did not resolve, a Strike, a stride, and no record carry no stamp", () => {
    expect(after(cast, spell(), { performed: false }).spellCast).toBeUndefined();
    expect(after(cast, spell(), { skipped: true }).spellCast).toBeUndefined();
    expect(markLastActionSpellCast({ lastAction: { type: "cast" }, candidate: cast, executionResult: undefined, actor: caster(spell()) }).spellCast).toBeUndefined();
    expect(after({ type: "strike" }).spellCast).toBeUndefined();
    expect(after({ type: "stride" }).spellCast).toBeUndefined();
    expect(markLastActionDivineCast({ lastAction: null, candidate: cast, executionResult: {}, actor: caster(spell()) })).toBeNull();
  });
  it("the divine-cast stamp still rides beside it (a divine slot cast carries both)", () => {
    const divine = { spellcasting: { get: () => ({ id: "en", system: { tradition: { value: "divine" }, prepared: { value: "spontaneous" } }, spells: { get: () => spell() } }) } };
    const out = markLastActionDivineCast({ lastAction: { type: "cast", index: 0 }, candidate: cast, executionResult: {}, actor: divine });
    expect(out).toMatchObject({ divineSlotCast: true, spellCast: { cantrip: false, rank: 3 } });
  });
  it("offered only straight after a cast: a cast admits it; a Strike or move in between, or no action yet, does not", () => {
    expect(offered({ lastAction: after(cast) })).toBe(true);
    expect(offered({ lastAction: null })).toBe(false);
    // the record of the NEXT action replaces the stamped one (recordLastAction writes a new lastAction)
    const strike = recordLastAction({ lastAction: after(cast) }, { type: "strike" }).lastAction;
    const move = recordLastAction({ lastAction: after(cast) }, { type: "stride" }).lastAction;
    expect(strike.spellCast).toBeUndefined();
    expect(offered({ lastAction: strike })).toBe(false);
    expect(offered({ lastAction: move })).toBe(false);
    // a cast, then Psi Strikes' own use, then nothing else is no cast either
    expect(offered({ lastAction: { type: "other", index: 3 } })).toBe(false);
  });
  it("nonCantrip refuses a cantrip and an unreadable spell, admits a leveled spell; a plain gate admits a cantrip", () => {
    const apparitions = entry({ slug: "apparitions-enhancement", nonCantrip: true });
    expect(offered({ lastAction: after(cast) }, apparitions)).toBe(true);
    expect(offered({ lastAction: after(cast, spell({ isCantrip: true })) }, apparitions)).toBe(false);
    expect(offered({ lastAction: after(cast, null) }, apparitions)).toBe(false);
    expect(offered({ lastAction: after(cast, spell({ isCantrip: true })) })).toBe(true); // Psi Strikes: any Cast a Spell
  });
  it("an entry without the flag is unaffected, and the gate reaches the vocabulary through choiceSelfEffectEntries", async () => {
    expect(offered({ lastAction: null }, { ...entry(), requiresLastActionCast: undefined })).toBe(true);
    if (skip) return;
    const world = characterWith("apparitions-enhancement", { actions: [strikeOf(weaponFromPack("equipment/longsword.json"))] });
    const [e] = await entriesFor("apparitions-enhancement", world);
    expect(e.entry).toMatchObject({ requiresLastActionCast: true, nonCantrip: true, baseSlug: "apparitions-enhancement", choice: { value: "longsword" } });
    const [p] = await entriesFor("psi-strikes", characterWith("psi-strikes", { actions: [strikeOf(weaponFromPack("equipment/longsword.json"))] }));
    expect(p.entry.requiresLastActionCast).toBe(true);
    expect(p.entry.nonCantrip).toBeUndefined();
    const [h] = await entriesFor("heralds-weapon", characterWith("heralds-weapon", { actions: [strikeOf(weaponFromPack("equipment/longsword.json"))] }));
    expect(h.entry.requiresLastActionCast).toBeUndefined();
    expect(buildFeatVocabulary({ selfEffectEntries: [e.entry], turnState: { lastAction: after(cast) } })).toHaveLength(1);
    expect(buildFeatVocabulary({ selfEffectEntries: [e.entry], turnState: { lastAction: after(cast, spell({ isCantrip: true })) } })).toHaveLength(0);
  });
});

describe("restrictChoices skillGain", () => {
  const options = ["athletics", "thievery", "arcana"].map((value) => ({ value, label: value }));
  const config = CHOICE_EFFECT_ALLOWLIST["memory-of-skill"];
  it("keeps the one allowed skill with the biggest gain; nothing without the computed gains; a skill outside the combat set never", () => {
    const gains = { athletics: { gain: 2, mod: 5 }, thievery: { gain: 11, mod: 1 }, arcana: { gain: 11, mod: 30 } };
    expect(restrictChoices(options, config, { flag: "skill", setCount: 1, skillGains: gains }).map((o) => o.value)).toEqual(["thievery"]);
    expect(restrictChoices(options, config, { flag: "skill", setCount: 1 })).toEqual([]);
  });
});

describe("the five feats' ratchet", () => {
  it("the committed audit marks their effects allowed", () => {
    const audit = JSON.parse(readFileSync(new URL("./fixtures/choice-effects-audit.json", import.meta.url), "utf8"));
    for (const n of ["Inspiring Recitation", "Memory of Skill", "Psi Strikes", "Herald's Weapon", "Apparition's Enhancement"]) {
      const row = audit.rows.find((r) => r.name === `Effect: ${n}` && r.pack === "feat-effects");
      expect(row, n).toMatchObject({ status: "allowed", allowlistOnly: false });
    }
  });
});
