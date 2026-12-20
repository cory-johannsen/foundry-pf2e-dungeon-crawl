// #2543: the pure mapper from a sheet-rolled chat message to a sound slot key. Fixtures carry the LIVE shapes read
// read-only from the live world's chat history (pf2e 8.7.2): flags.pf2e.context.options is an Array of strings;
// a Strike attack is context.type "attack-roll" with item:type:weapon|melee, "ranged" for a ranged Strike,
// item:group:<g> and item:damage:type:<t> options; a SPELL attack is also context.type "attack-roll" (NOT
// "spell-attack-roll") with item:type:spell and flags.pf2e.origin.type "spell"; a heal is a "damage-roll" whose
// rolls[0].kinds is a Set holding "healing" (and not "damage"; Heal-like spells hold both); message.item can be null.
// Plain-value shapes (Set options, an item object) sit beside them. Slots are checked against the REAL tables.
import { describe, it, expect } from "vitest";
import { soundSlotForMessage } from "../scripts/human-combat-sounds.mjs";
import { strikeSlotKey, spellAttackSlotKey, spellSaveSlotKey } from "../scripts/dungeon-sound.mjs";
import { SLOT_DEFAULTS, BUNDLED_FALLBACK, spellDamageType, spellSlotKey } from "../scripts/sound-slots.mjs";
import { readFileSync } from "node:fs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const msg = ({ type, options = [], outcome, originType, kinds, total, actorType = "character", item = null, domains = [] }) => ({
  flags: { pf2e: { context: { type, options, outcome, domains }, ...(originType ? { origin: { type: originType, uuid: "Actor.x.Item.y", rollOptions: [] } } : {}) } },
  speaker: { scene: "s1", actor: "a1", token: "t1", alias: "x" },
  actor: { type: actorType },
  item,
  rolls: kinds ? [{ kinds: new Set(kinds), total }] : total != null ? [{ total }] : [],
});
const weaponOpts = (extra = []) => ["item:type:weapon", "item:melee", "melee", "item:group:sword", "item:damage:type:slashing", ...extra];

describe("Strike attack rolls (#2543)", () => {
  it.each([
    ["criticalSuccess", "strikeCriticalHit"],
    ["failure", "strikeMiss"],
    ["criticalFailure", "strikeCriticalMiss"],
    ["success", "strikeHitSlashing"],
  ])("a melee sword slashing %s plays %s (the slot strikeSlotKey gives)", (outcome, slot) => {
    const m = msg({ type: "attack-roll", options: weaponOpts(), outcome, originType: "weapon" });
    expect(soundSlotForMessage(m)).toBe(slot);
    expect(slot).toBe(strikeSlotKey(outcome, { isRanged: false, weaponGroup: "sword", damageType: "slashing" }));
  });

  it("a ranged Strike reads ranged and the weapon group from the live options (bow vs firearm are different slots)", () => {
    const bow = msg({ type: "attack-roll", options: ["item:type:weapon", "item:ranged", "ranged", "item:group:bow", "item:damage:type:piercing"], outcome: "success", originType: "weapon" });
    const gun = msg({ type: "attack-roll", options: ["item:type:weapon", "item:ranged", "ranged", "item:group:firearm", "item:damage:type:piercing"], outcome: "success", originType: "weapon" });
    expect(soundSlotForMessage(bow)).toBe(strikeSlotKey("success", { isRanged: true, weaponGroup: "bow", damageType: "piercing" }));
    expect(soundSlotForMessage(gun)).toBe(strikeSlotKey("success", { isRanged: true, weaponGroup: "firearm", damageType: "piercing" }));
    expect(soundSlotForMessage(bow)).not.toBe(soundSlotForMessage(gun));
  });

  it("a monster Strike (item:type:melee, no group option) hits by damage type", () => {
    const m = msg({ type: "attack-roll", options: ["item:damage:type:piercing", "item:melee", "item:type:melee", "melee"], outcome: "success", originType: "melee", actorType: "npc" });
    expect(soundSlotForMessage(m)).toBe(strikeSlotKey("success", { isRanged: false, damageType: "piercing" }));
  });

  it("falls back to the item's own fields when the options carry no group or damage type (real weapon and monster shapes)", () => {
    const weapon = msg({ type: "attack-roll", options: ["item:type:weapon", "ranged"], outcome: "success", item: { system: { group: "bow", damage: { damageType: "piercing" } } } });
    expect(soundSlotForMessage(weapon)).toBe(strikeSlotKey("success", { isRanged: true, weaponGroup: "bow", damageType: "piercing" }));
    const monster = msg({ type: "attack-roll", options: ["item:type:melee", "melee"], outcome: "success", item: { system: { damageRolls: { a: { damageType: "slashing" } } } } });
    expect(soundSlotForMessage(monster)).toBe(strikeSlotKey("success", { isRanged: false, damageType: "slashing" }));
  });

  it("a sneak attack (tag plus off-guard in the live Array options) plays the sneak slot; a Set of options reads the same", () => {
    const opts = weaponOpts(["item:tag:sneak-attack", "target:condition:off-guard"]);
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: opts, outcome: "success", originType: "weapon" }))).toBe("strikeSneakAttack");
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: new Set(opts), outcome: "success", originType: "weapon" }))).toBe("strikeSneakAttack");
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: opts, outcome: "failure", originType: "weapon" }))).toBe("strikeMiss");
  });

  it("never reads a shield block (the attack message has none)", () => {
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: weaponOpts(["target:shield:raised"]), outcome: "success" }))).not.toBe("strikeBlocked");
  });

  it("an unrolled card (no outcome) or an unknown outcome plays nothing", () => {
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: weaponOpts() }))).toBeNull();
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: weaponOpts(), outcome: "weird" }))).toBeNull();
  });

  it("an attack from an action item (item:type:action) or with no item type plays nothing", () => {
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: ["item:type:action"], outcome: "success" }))).toBeNull();
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: [], outcome: "success" }))).toBeNull();
  });

  it("a hazard's attack plays nothing (traps have their own sound)", () => {
    expect(soundSlotForMessage(msg({ type: "attack-roll", options: ["item:type:melee"], outcome: "success", actorType: "hazard" }))).toBeNull();
  });
});

describe("attack spells (#2543)", () => {
  const live = (outcome, dmg) => msg({ type: "attack-roll", options: ["damaging-effect", `item:damage:type:${dmg}`, "item:ranged", "item:type:spell"], outcome, originType: "spell", domains: ["spell-attack-roll", "attack-roll"] });
  it.each([
    ["criticalSuccess", "cold"],
    ["success", "fire"],
    ["failure", "cold"],
    ["criticalFailure", "fire"],
  ])("a %s %s spell attack plays spellAttackSlotKey's slot", (outcome, dmg) => {
    expect(soundSlotForMessage(live(outcome, dmg))).toBe(spellAttackSlotKey(outcome, { damageType: dmg }));
  });
  it("an untyped or unknown damage type plays the generic hit and miss slots", () => {
    expect(soundSlotForMessage(live("success", "untyped"))).toBe(spellAttackSlotKey("success", {}));
    expect(soundSlotForMessage(live("failure", "untyped"))).toBe(spellAttackSlotKey("failure", {}));
  });
  it("the spell's own damage (message.item) is the fallback when the options carry no damage type", () => {
    const m = msg({ type: "attack-roll", options: ["item:type:spell"], outcome: "success", item: { system: { damage: { 0: { damageType: "Fire" } } } } });
    expect(soundSlotForMessage(m)).toBe(spellAttackSlotKey("success", { damageType: "fire" }));
  });
  it("the pre-2543 assumed context.type spell-attack-roll plays nothing (live type is attack-roll)", () => {
    expect(soundSlotForMessage(msg({ type: "spell-attack-roll", options: ["item:type:spell"], outcome: "success" }))).toBeNull();
  });
  it("is not read as a Strike even when it also carries weapon options (Spellstrike-like cards)", () => {
    const m = msg({ type: "attack-roll", options: ["item:type:spell", "item:type:weapon"], outcome: "success", originType: "spell" });
    expect(soundSlotForMessage(m)).toBe(spellAttackSlotKey("success", {}));
  });
});

describe("save spells (#2543)", () => {
  const save = (outcome, extra = {}) => msg({ type: "saving-throw", options: ["item:type:spell", "item:damage:type:fire", "damaging-effect"], outcome, originType: "spell", ...extra });
  it.each(["criticalSuccess", "success", "failure", "criticalFailure"])("a %s save plays spellSaveSlotKey's slot (outcome inverted by that function)", (outcome) => {
    expect(soundSlotForMessage(save(outcome))).toBe(spellSaveSlotKey(outcome, { damageType: "fire" }));
  });
  it("the origin spell's damage type is used when the options carry none", () => {
    const m = save("failure", { options: ["item:type:spell"] });
    expect(soundSlotForMessage(m, { originSpellDamageType: "cold" })).toBe(spellSaveSlotKey("failure", { damageType: "cold" }));
    expect(soundSlotForMessage(m)).toBe(spellSaveSlotKey("failure", {}));
  });
  it("origin type spell alone is enough (flags.pf2e.origin.type)", () => {
    expect(soundSlotForMessage(save("failure", { options: [] }))).toBe(spellSaveSlotKey("failure", {}));
  });
  it("a save from an action or feat (live origin types) or with no origin plays nothing", () => {
    expect(soundSlotForMessage(msg({ type: "saving-throw", options: ["item:type:action"], outcome: "failure", originType: "action" }))).toBeNull();
    expect(soundSlotForMessage(msg({ type: "saving-throw", options: ["item:type:feat"], outcome: "failure", originType: "feat" }))).toBeNull();
    expect(soundSlotForMessage(msg({ type: "saving-throw", options: ["origin:creature"], outcome: "success" }))).toBeNull();
  });
  it("a save with no outcome plays nothing", () => {
    expect(soundSlotForMessage(save(undefined))).toBeNull();
  });
});

describe("heals (#2543)", () => {
  const heal = (extra = {}) => msg({ type: "damage-roll", options: ["healing", "item:type:spell", "item:trait:healing"], originType: "spell", kinds: ["healing"], total: 19, ...extra });
  it("a healing-only spell damage roll plays heal", () => expect(soundSlotForMessage(heal())).toBe("heal"));
  it("a zero or missing total plays nothing", () => {
    expect(soundSlotForMessage(heal({ total: 0 }))).toBeNull();
    expect(soundSlotForMessage(heal({ total: undefined, kinds: ["healing"] }))).toBeNull();
  });
  it("a roll that can also damage (kinds damage+healing, as a Heal spell: undead take damage) stays off", () => {
    expect(soundSlotForMessage(heal({ kinds: ["damage", "healing"] }))).toBeNull();
  });
  it("a plain damage roll plays nothing", () => {
    expect(soundSlotForMessage(msg({ type: "damage-roll", options: ["item:type:weapon", "melee"], kinds: ["damage"], total: 72, originType: "melee" }))).toBeNull();
  });
  it("kinds missing: the healing option without damaging-effect decides; with damaging-effect it stays off", () => {
    expect(soundSlotForMessage(msg({ type: "damage-roll", options: ["healing", "item:type:spell"], originType: "spell", total: 8 }))).toBe("heal");
    expect(soundSlotForMessage(msg({ type: "damage-roll", options: ["healing", "damaging-effect", "item:type:spell"], originType: "spell", total: 8 }))).toBeNull();
  });
  it("a healing roll from a non-spell source (fast healing card, consumable) stays off", () => {
    expect(soundSlotForMessage(heal({ originType: undefined, options: ["healing"] }))).toBeNull();
  });
});

describe("non-roll and other messages (#2543)", () => {
  it.each([[undefined], [null], [{}], [{ flags: {} }], [{ flags: { pf2e: {} } }]])("%j plays nothing, without throwing", (m) => {
    expect(soundSlotForMessage(m)).toBeNull();
  });
  it.each(["skill-check", "perception-check", "flat-check", "initiative", "damage-taken", "spell-cast", "check"])("a %s message plays nothing", (type) => {
    expect(soundSlotForMessage(msg({ type, options: ["item:type:weapon", "item:type:spell"], outcome: "success", originType: "spell" }))).toBeNull();
  });
});

describe("slot vocabulary (real tables)", () => {
  it("every slot the mapper returns exists in the real slot tables", () => {
    const outcomes = ["criticalSuccess", "success", "failure", "criticalFailure"];
    const slots = new Set();
    for (const o of outcomes) {
      for (const dmg of ["slashing", "piercing", "bludgeoning", "fire", "untyped", "cold"]) {
        slots.add(soundSlotForMessage(msg({ type: "attack-roll", options: ["item:type:weapon", `item:damage:type:${dmg}`], outcome: o })));
        slots.add(soundSlotForMessage(msg({ type: "attack-roll", options: ["item:type:weapon", "ranged", "item:group:bow", `item:damage:type:${dmg}`], outcome: o })));
        slots.add(soundSlotForMessage(msg({ type: "attack-roll", options: ["item:type:spell", `item:damage:type:${dmg}`], outcome: o })));
        slots.add(soundSlotForMessage(msg({ type: "saving-throw", options: ["item:type:spell", `item:damage:type:${dmg}`], outcome: o })));
      }
    }
    slots.add(soundSlotForMessage(msg({ type: "damage-roll", options: ["item:type:spell"], originType: "spell", kinds: ["healing"], total: 5 })));
    slots.delete(null);
    expect(slots.size).toBeGreaterThan(10);
    for (const s of slots) expect(s in SLOT_DEFAULTS || s in BUNDLED_FALLBACK, s).toBe(true);
  });
});

// #2543 follow-up: a Heal-like spell (damage kinds hold "damage" AND "healing") picks its sound by the TARGET outcome:
// vitality damages a creature whose derived hp.negativeHealing is true (undead / void healing) and heals the rest
// (pf2e isAffectedBy: case vitality -> !!hp.negativeHealing). The sheet roll carries no target, so the hook passes
// `targetActors`. Fixtures: the REAL Heal spell from the pf2e pack; target actors in the LIVE derived shape
// (system.attributes.hp.negativeHealing a Boolean) and the compendium/source shape (hp.details "void healing", no
// negativeHealing: unknown, so the sound stays off).
describe("Heal-like spells by target outcome (#2543)", () => {
  const { packsDir } = requirePf2eDataDir();
  const heal = JSON.parse(readFileSync(`${packsDir}/spells/spells/rank-1/heal.json`, "utf8"));
  const first = Object.values(heal.system.damage)[0];
  const realKinds = first.kinds;
  const realType = first.type;
  const healMsg = (extra = {}) =>
    msg({ type: "damage-roll", options: ["item:type:spell", "item:trait:healing", `item:damage:type:${realType}`, "self:mode:living"], originType: "spell", kinds: realKinds, total: 6, item: null, ...extra });
  const living = { system: { attributes: { hp: { value: 10, negativeHealing: false } } } };
  const undead = { system: { attributes: { hp: { value: 10, negativeHealing: true } } } };
  const sourceUndead = { system: { attributes: { hp: { value: 10, details: "void healing" } } } };
  const damageSlot = spellSlotKey("hit", "vitality");

  it("the real Heal spell is a basic-save vitality spell with both kinds (the premise)", () => {
    expect(realKinds).toEqual(["damage", "healing"]);
    expect(realType).toBe("vitality");
    expect(spellDamageType({ system: { damage: { 0: { damageType: realType } } } })).toBe("vitality");
    expect(damageSlot).toBe("spellHitVitality");
  });
  it("a damaged undead plays the vitality spell-hit slot (not heal)", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [undead] })).toBe("spellHitVitality");
  });
  it("a healed living creature plays heal", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [living] })).toBe("heal");
  });
  it("mixed targets: damage wins when any target is damaged (one sound per message)", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [living, undead] })).toBe("spellHitVitality");
    expect(soundSlotForMessage(healMsg(), { targetActors: [undead, living] })).toBe("spellHitVitality");
  });
  it("no targets, an empty list, or no targetActors option plays nothing (fail closed)", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [] })).toBeNull();
    expect(soundSlotForMessage(healMsg(), { targetActors: null })).toBeNull();
    expect(soundSlotForMessage(healMsg())).toBeNull();
  });
  it("an unreadable target actor (null, no hp, source shape without negativeHealing) is unknown and plays nothing", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [null] })).toBeNull();
    expect(soundSlotForMessage(healMsg(), { targetActors: [{}] })).toBeNull();
    expect(soundSlotForMessage(healMsg(), { targetActors: [sourceUndead] })).toBeNull();
    expect(soundSlotForMessage(healMsg(), { targetActors: [living, sourceUndead] })).toBeNull();
    expect(soundSlotForMessage(healMsg(), { targetActors: [{ system: { attributes: { hp: { negativeHealing: "true" } } } }] })).toBeNull();
  });
  it("one readable damaged target still damages when another target is unreadable", () => {
    expect(soundSlotForMessage(healMsg(), { targetActors: [sourceUndead, undead] })).toBe("spellHitVitality");
  });
  it("plain shape: options only (no kinds Set, healing + damaging-effect) follows the same rule; a Set of options reads the same", () => {
    const plain = (opts) => msg({ type: "damage-roll", options: opts, originType: "spell", total: 6 });
    const opts = ["healing", "damaging-effect", "item:type:spell", "item:damage:type:vitality"];
    expect(soundSlotForMessage(plain(opts), { targetActors: [undead] })).toBe("spellHitVitality");
    expect(soundSlotForMessage(plain(new Set(opts)), { targetActors: [living] })).toBe("heal");
    expect(soundSlotForMessage(plain(opts), { targetActors: [sourceUndead] })).toBeNull();
    expect(soundSlotForMessage(plain(opts))).toBeNull();
  });
  it("kinds may be an Array of strings too", () => {
    const m = healMsg();
    m.rolls[0].kinds = ["damage", "healing"];
    expect(soundSlotForMessage(m, { targetActors: [undead] })).toBe("spellHitVitality");
  });
  it("the damage type falls back to originSpellDamageType, then the item, then the generic spell-hit slot", () => {
    const noOpt = healMsg({ options: ["item:type:spell"] });
    expect(soundSlotForMessage(noOpt, { targetActors: [undead], originSpellDamageType: "vitality" })).toBe("spellHitVitality");
    expect(soundSlotForMessage(healMsg({ options: ["item:type:spell"], item: { system: { damage: { 0: { type: "vitality" } } } } }), { targetActors: [undead] })).toBe("spellHitVitality");
    expect(soundSlotForMessage(noOpt, { targetActors: [undead] })).toBe("spellHit");
  });
  it("the total > 0 guard still applies", () => {
    expect(soundSlotForMessage(healMsg({ total: 0 }), { targetActors: [undead] })).toBeNull();
    expect(soundSlotForMessage(healMsg({ total: 0 }), { targetActors: [living] })).toBeNull();
  });
  it("pins: heal-only ignores targets (heal even for an undead target); damage-only and non-spell stay off", () => {
    const healOnly = msg({ type: "damage-roll", options: ["healing", "item:type:spell"], originType: "spell", kinds: ["healing"], total: 9 });
    expect(soundSlotForMessage(healOnly)).toBe("heal");
    expect(soundSlotForMessage(healOnly, { targetActors: [undead] })).toBe("heal");
    const dmgOnly = msg({ type: "damage-roll", options: ["item:type:spell"], originType: "spell", kinds: ["damage"], total: 9 });
    expect(soundSlotForMessage(dmgOnly, { targetActors: [undead] })).toBeNull();
    const nonSpell = healMsg({ originType: undefined, options: ["healing", "damaging-effect"] });
    expect(soundSlotForMessage(nonSpell, { targetActors: [undead] })).toBeNull();
  });
});

describe("spell cast cards with no roll context (#2974)", () => {
  // Live shape: flags.pf2e.origin = {actor, uuid, type: "spell", rollOptions, castRank, variant}; no context.
  const cast = (item, { options = [], context } = {}) => ({
    flags: { pf2e: { origin: { actor: "Actor.a", uuid: "Actor.a.Item.s", type: "spell", rollOptions: options, castRank: 1 }, casting: {}, ...(context ? { context } : {}) } },
    speaker: { scene: "s1", actor: "a1", token: "t1" },
    actor: { type: "character" },
    item,
    rolls: [],
  });
  const shield = { name: "Shield", slug: "shield", traits: new Set(["cantrip", "force"]), system: { slug: "shield", traits: { value: ["cantrip", "force"] }, damage: {}, defense: null } };
  it("a cast card for a spell that rolls nothing plays its cast slot", () => {
    expect(soundSlotForMessage(cast(shield))).toBe("castWard");
    expect(soundSlotForMessage(cast({ ...shield, slug: "guidance", name: "Guidance", system: { traits: { value: ["cantrip"] } } }))).toBe("castGeneric");
  });
  it("an unresolved item reads the slug and traits from origin.rollOptions", () => {
    expect(soundSlotForMessage(cast(null, { options: ["origin:item:slug:detect-magic", "origin:item:trait:detection"] }))).toBe("castDetect");
  });
  it("a spell that has damage or a save does not play a cast sound", () => {
    expect(soundSlotForMessage(cast({ name: "Fireball", slug: "fireball", system: { traits: { value: ["fire"] }, damage: { a: { formula: "6d6" } } } }))).toBe(null);
  });
  it("a message with a context keeps its old behaviour (a spell attack still plays the attack slot, a context with no type plays nothing)", () => {
    const attack = cast(shield, { context: { type: "attack-roll", outcome: "success", options: ["item:type:spell", "item:damage:type:fire"] } });
    expect(soundSlotForMessage(attack)).toBe(spellAttackSlotKey("success", { damageType: "fire" }));
    expect(soundSlotForMessage(cast(shield, { context: {} }))).toBe(null);
  });
  it("a plain chat line, or a non-spell origin, plays nothing", () => {
    expect(soundSlotForMessage({ flags: {}, content: "hi" })).toBe(null);
    const feat = cast(shield);
    feat.flags.pf2e.origin.type = "feat";
    expect(soundSlotForMessage(feat)).toBe(null);
  });
});
