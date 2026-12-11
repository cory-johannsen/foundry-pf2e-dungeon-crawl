import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateRiderTable, matchRiderEntry, LEFT_OUT } from "../scripts/npc-spell-weapon-riders.mjs";

// #1700: the reviewed spell weapon rider table, pinned per item by descriptionHash, against the real pf2e
// 8.7.2 items (tests/fixtures/npc-spell-weapon-riders-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-spell-weapon-riders-slice.json");
const raw = load("data/npc-spell-weapon-riders.json");
const schema = load("data/schema/npc-spell-weapon-riders.schema.json");
const { entries, problems } = validateRiderTable(raw);

const textOf = (f) => f.item.system.description.value;
const itemOf = (f, desc = textOf(f)) => ({ name: f.name, system: { description: { value: desc } } });
const fx = (actor) => slice.entries.find((f) => f.actors.includes(actor));
const entryOf = (actor) => matchRiderEntry(entries, itemOf(fx(actor)));
const effectUuid = (id) => `Compendium.pf2e.bestiary-effects.Item.${id}`;
const effectNamed = (name) => slice.effects.find((e) => e.name === name);
const CAST = [{ type: "lastActionWas", kind: "cast", nonCantrip: true }];

// the actor that stands for each built text
const BUILT = {
  "Gredress Tilnanos": "breach-the-pit", Demonologist: "breach-the-outer-rifts", "Orcish Demonologist": "breach-the-abyss",
  "Chelaxian Devilcaster": "brimstone-blessing", "Shenga Heartrender": "demon-touched-weapon", "Captain Shenga Heartrender": "demon-touched-weapon-captain",
  "Chelaxian Cleric": "divine-weapon-chelaxian-cleric", "Chelaxian Hierophant": "divine-weapon-chelaxian-hierophant",
  Veshumirix: "volcanic-purge-veshumirix", "Magma Dragon (Adult)": "volcanic-purge-magma-dragon-adult",
  "Magma Dragon (Ancient)": "volcanic-purge-magma-dragon-ancient", "Magma Archdragon": "volcanic-purge-magma-archdragon",
};
const LEFT = ["Matriarch Szvetneera", "High Matriarch Szvetneera", "Ralthiss (3-4)", "Sister Maeri"];

describe("the slice of real pf2e items", () => {
  it("holds every built text and the left-out ones, each hashed as its own text", () => {
    for (const actor of [...Object.keys(BUILT), ...LEFT]) expect(fx(actor), actor).toBeTruthy();
    expect(slice.entries).toHaveLength(Object.keys(BUILT).length + LEFT.length);
  });
  it("actors sharing a text share its hash (the three Demonologists, both Chelaxian Mage/Devilcaster, the spellcaster dragons)", () => {
    expect(fx("Greater Demonologist")).toBe(fx("Demonologist"));
    expect(fx("Chelaxian Mage")).toBe(fx("Chelaxian Devilcaster"));
    expect(fx("Magma Dragon (Adult, Spellcaster)")).toBe(fx("Magma Dragon (Adult)"));
    expect(fx("Studied Orcish Demonologist")).toBe(fx("Orcish Demonologist"));
  });
});

describe("the shipped table", () => {
  it("validates against its JSON schema and the runtime validator", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(Object.keys(BUILT).length);
    expect(raw.entries).toHaveLength(entries.length);
  });
  it("has unique weapon-rider|<slug> keys and a reviewer on each", () => {
    expect(entries.map((e) => e.key).sort()).toEqual(Object.values(BUILT).map((k) => `weapon-rider|${k}`).sort());
    for (const e of entries) {
      expect(e.reviewer.length).toBeGreaterThan(10);
      expect(e.fixture).toEqual({ name: e.name, cost: e.cost, descriptionHash: e.descriptionHash });
    }
  });
  it("each real text matches exactly its own entry; a one-word change matches none", () => {
    for (const [actor, slug] of Object.entries(BUILT)) {
      const f = fx(actor);
      const hits = entries.filter((e) => e.name === f.name && e.descriptionHash === descriptionHash(textOf(f)));
      expect(hits, actor).toHaveLength(1);
      expect(hits[0].key).toBe(`weapon-rider|${slug}`);
      expect(entryOf(actor)).toBe(hits[0]);
      const changed = textOf(f).replace(/\b(last|next|extra|additional|Strikes|damage|persistent|spell)\b/i, "XXX");
      expect(changed).not.toBe(textOf(f));
      expect(matchRiderEntry(entries, itemOf(f, changed)), actor).toBeNull();
      expect(matchRiderEntry(entries, { ...itemOf(f), name: `${f.name}!` })).toBeNull();
    }
  });
  it("no left-out item has an entry", () => {
    for (const actor of LEFT) expect(entryOf(actor), actor).toBeNull();
  });
  it("LEFT_OUT lists each left-out ability with a reason", () => {
    expect(LEFT_OUT.map((l) => l.name).sort()).toEqual(["Divine Weapon", "Necrotic Infusion", "Shackling Cold"]);
    for (const l of LEFT_OUT) expect(l.reason.length, l.name).toBeGreaterThan(20);
    expect(entries.some((e) => e.name === "Shackling Cold" || e.name === "Necrotic Infusion")).toBe(false);
  });
});

describe("Breach: costs, requirements, dice and tables equal the item's own text", () => {
  const breach = ["Gredress Tilnanos", "Demonologist", "Orcish Demonologist"];
  it("a free action offered after a non-cantrip cast", () => {
    for (const a of breach) {
      const e = entryOf(a);
      expect(e.family, a).toBe("breach");
      expect(e.cost, a).toBe(0);
      expect(fx(a).item.system.actionType.value).toBe("free");
      expect(e.requirements, a).toEqual(CAST);
      expect(textOf(fx(a)), a).toMatch(/last action was to cast a non-cantrip spell/);
      expect(textOf(fx(a)), a).toMatch(/extra 2d6 damage/);
    }
  });
  it("each table is the item's own list of d20 ranges", () => {
    const parsed = (a) => [...textOf(fx(a)).matchAll(/(\d+)[–-](\d+) (\w+)/g)].map((m) => ({ from: Number(m[1]), to: Number(m[2]), type: m[3] }));
    for (const a of breach) expect(entryOf(a).table, a).toEqual(parsed(a));
    expect(entryOf("Gredress Tilnanos").table).toEqual([
      { from: 1, to: 4, type: "cold" }, { from: 5, to: 12, type: "fire" }, { from: 13, to: 16, type: "poison" }, { from: 17, to: 20, type: "void" },
    ]);
    expect(entryOf("Demonologist").table).toEqual(entryOf("Orcish Demonologist").table);
  });
  it("the compendium Breach effect keys the Outer Rifts table on its own badge but is not used (its table is the Outer Rifts one for all three)", () => {
    const eff = effectNamed("Effect: Breach the Outer Rifts");
    expect(eff.system.rules).toHaveLength(5);
    const ranges = eff.system.rules.map((r) => [r.damageType, ...(r.predicate ?? []).map((p) => Object.values(p)[0][1])]);
    expect(ranges).toEqual([["acid", 7], ["cold", 8, 9], ["electricity", 10, 11], ["fire", 12, 18], ["void", 19]]);
    expect(entryOf("Demonologist").effectUuid).toBeUndefined();
  });
});

describe("linked-effect riders carry the compendium effect's own rules", () => {
  it("Brimstone Blessing: a free action, a trident Strike, the Hmj1N4JkqQHIxb7i effect (2d6 fire, unholy, returning)", () => {
    const e = entryOf("Chelaxian Devilcaster");
    expect(e).toMatchObject({ family: "linkedEffect", cost: 0, requirements: CAST, requiresStrike: "trident", effectUuid: effectUuid("Hmj1N4JkqQHIxb7i") });
    expect(textOf(fx("Chelaxian Devilcaster"))).toMatch(/extra 2d6 fire damage, gains the unholy trait, and gains the effects of a returning rune/);
    const eff = effectNamed("Effect: Brimstone Blessing");
    expect(eff._id).toBe("Hmj1N4JkqQHIxb7i");
    expect(eff.system.duration).toMatchObject({ expiry: "turn-end", unit: "rounds", value: 0 });
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "DamageDice", damageType: "fire", diceNumber: 2, dieSize: "d6", selector: "trident-damage" }));
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "AdjustStrike", property: "traits", value: "unholy" }));
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "AdjustStrike", property: "property-runes", value: "returning" }));
  });
  it("Demon-Touched Weapon: 1 action, once per turn, a 1d6 bleed on melee Strikes; the Captain's text adds a +2 bleed", () => {
    const eff = effectNamed("Effect: Demon-Touched Weapon");
    expect(eff._id).toBe("3PiE6Wka0ylO5V1x");
    expect(eff.system.rules).toEqual([expect.objectContaining({ key: "DamageDice", damageType: "bleed", diceNumber: 1, dieSize: "d6", selector: "melee-strike-damage" })]);
    expect(eff.system.duration).toMatchObject({ expiry: "turn-end", unit: "rounds", value: 1 });
    const ordinary = entryOf("Shenga Heartrender");
    const captain = entryOf("Captain Shenga Heartrender");
    for (const [a, e] of [["Shenga Heartrender", ordinary], ["Captain Shenga Heartrender", captain]]) {
      expect(e, a).toMatchObject({ family: "linkedEffect", cost: 1, frequency: "item", requirements: CAST, effectUuid: effectUuid("3PiE6Wka0ylO5V1x") });
      expect(fx(a).item.system.actions.value).toBe(1);
      expect(fx(a).item.system.frequency).toMatchObject({ max: 1, per: "turn" });
      expect(textOf(fx(a))).toMatch(/most recent action was to cast a non-cantrip spell/);
    }
    expect(textOf(fx("Shenga Heartrender"))).toMatch(/deals 1d6 bleed damage with her melee Strikes/);
    expect(ordinary.extraRules).toBeUndefined();
    expect(textOf(fx("Captain Shenga Heartrender"))).toMatch(/deals 1d6\+2 bleed damage with her melee Strikes/);
    expect(captain.extraRules).toEqual([{ key: "FlatModifier", selector: "melee-strike-damage", value: 2, damageType: "bleed", label: "Demon-Touched Weapon" }]);
  });
  it("Divine Weapon: a once-per-turn free action on a divine-slot cast; the effect has 1d4 spirit, 2d4 against holy and unholy", () => {
    const eff = effectNamed("Effect: Divine Weapon (Chelaxian Cleric)");
    expect(eff._id).toBe("BWmrfNcFfjvWh8SV");
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "DamageDice", damageType: "spirit", diceNumber: 1, dieSize: "d4", selector: "strike-damage" }));
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "DamageAlteration", property: "dice-number", value: 2, predicate: expect.arrayContaining(["target:trait:holy"]) }));
    expect(eff.system.rules).toContainEqual(expect.objectContaining({ key: "AdjustStrike", property: "traits", value: "unholy" }));
    for (const a of ["Chelaxian Cleric", "Chelaxian Hierophant"]) {
      const e = entryOf(a);
      expect(e, a).toMatchObject({ family: "divineWeapon", cost: 0, frequency: "item", divineSlotOnly: true, requirements: [], effectUuid: effectUuid("BWmrfNcFfjvWh8SV") });
      expect(fx(a).item.system.actionType.value).toBe("free");
      expect(fx(a).item.system.frequency).toMatchObject({ max: 1, per: "turn" });
      expect(textOf(fx(a)), a).toMatch(/finishes Casting a Spell using one of their divine spell slots/);
      expect(textOf(fx(a)), a).toMatch(/gain the unholy trait and deal an additional 1d4 spirit damage; this damage increases to 2d4 against creatures with the holy trait/);
      expect(fx(a).item.system.selfEffect.name).toBe("Effect: Divine Weapon (Chelaxian Cleric)");
    }
  });
  it("Sister Maeri's Divine Weapon is a Reaction (it spends her reaction), so it is left out", () => {
    expect(fx("Sister Maeri").item.system.actionType.value).toBe("reaction");
    expect(entryOf("Sister Maeri")).toBeNull();
  });
});

describe("Volcanic Purge", () => {
  const PURGE = { Veshumirix: ["breath-weapon", "4d6"], "Magma Dragon (Adult)": ["pyroclastic-breath", "4d6"], "Magma Dragon (Ancient)": ["pyroclastic-breath", "5d6"], "Magma Archdragon": ["pyroclastic-breath", "6d6"] };
  it("names the breath, the persistent fire dice and the effect from its own text", () => {
    for (const [a, [breath, dice]] of Object.entries(PURGE)) {
      const e = entryOf(a);
      expect(e, a).toMatchObject({ family: "volcanicPurge", cost: 1, requirements: [] });
      expect(e.purge, a).toEqual({ breathSlug: breath, persistentFormula: dice, persistentType: "fire", effectUuid: effectUuid("7qoZauizAKfPIXeu") });
      const text = textOf(fx(a));
      expect(text, a).toContain(`@Damage[${dice}[persistent,fire]]`);
      expect(text, a).toMatch(/Each creature that fails its save/);
      expect(text, a).toContain("@UUID[Compendium.pf2e.bestiary-effects.Item.Effect: Volcanic Purge]");
      expect(text, a).toMatch(/–10-foot status penalty to its Speeds/);
      expect(fx(a).item.system.actions.value).toBe(1);
    }
  });
  it("the slug is the actor's own breath item's slug, and its text names that ability", () => {
    for (const [a, [breath]] of Object.entries(PURGE)) {
      const b = slice.breaths.find((x) => fx(a).actors.includes(x.actor));
      expect(b, a).toBeTruthy();
      expect(b.item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), a).toBe(breath);
      expect(b.item.system.actions.value, a).toBe(2);
      expect(textOf(fx(a)), a).toContain(b.item.name);
    }
  });
  it("the compendium effect is a -10 status penalty to all Speeds while the creature has persistent fire, with no expiry", () => {
    const eff = effectNamed("Effect: Volcanic Purge");
    expect(eff._id).toBe("7qoZauizAKfPIXeu");
    expect(eff.system.rules).toEqual([expect.objectContaining({ key: "FlatModifier", selector: "all-speeds", type: "status", value: -10, predicate: ["self:condition:persistent-damage:fire"] })]);
    expect(eff.system.duration.unit).toBe("unlimited");
  });
});
