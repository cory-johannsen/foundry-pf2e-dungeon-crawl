// #2974: the pure spell -> cast sound slot mapper. Fixtures: the compendium shape (no system.slug, traits Array),
// the live item shape (slug set, system.traits.value Array, a Set on item.traits) and the rollOptions-only shape
// of a cast card whose message.item is null.
import { describe, it, expect } from "vitest";
import { CAST_SLOTS, CAST_SLOT_OVERRIDES, castSlotForSpell, castSlotForMessage, spellRollsNothing } from "../scripts/spell-cast-sounds.mjs";

const compendium = (name, traits, extra = {}) => ({ name, type: "spell", system: { traits: { value: traits }, damage: {}, defense: null, ...extra } });
const live = (name, slug, traits, extra = {}) => ({ name, slug, type: "spell", traits: new Set(traits), system: { slug, traits: { value: traits }, damage: {}, defense: null, ...extra } });
const card = (item, { options = [], origin = {}, context } = {}) => ({
  item,
  flags: { pf2e: { origin: { actor: "Actor.a", uuid: "Actor.a.Item.s", type: "spell", rollOptions: options, castRank: 1, ...origin }, casting: {}, ...(context ? { context } : {}) } },
});

describe("castSlotForSpell", () => {
  const cases = [
    ["castTeleport", ["teleportation"]],
    ["castDetect", ["detection"]],
    ["castDetect", ["scrying"]],
    ["castDetect", ["prediction"]],
    ["castLight", ["light"]],
    ["castSummon", ["summon"]],
    ["castIllusion", ["illusion"]],
    ["castIllusion", ["visual"]],
    ["castPolymorph", ["polymorph"]],
    ["castPolymorph", ["morph"]],
    ["castWind", ["air"]],
    ["castEarth", ["earth"]],
    ["castEarth", ["metal"]],
    ["castWater", ["water"]],
    ["castBlessing", ["healing"]],
    ["castBlessing", ["aura"]],
    ["castGeneric", ["concentrate", "manipulate"]],
  ];
  for (const [slot, traits] of cases) {
    it(`${traits.join("+")} -> ${slot} (compendium shape and live shape)`, () => {
      expect(castSlotForSpell(compendium("Some Spell", traits))).toBe(slot);
      expect(castSlotForSpell(live("Some Spell", "some-spell", traits))).toBe(slot);
      expect(castSlotForSpell({ slug: "some-spell", name: "Some Spell", traits })).toBe(slot);
    });
  }

  it("every result is a member of CAST_SLOTS and CAST_SLOTS has no duplicates", () => {
    expect(new Set(CAST_SLOTS).size).toBe(CAST_SLOTS.length);
    for (const [, slot] of Object.entries(CAST_SLOT_OVERRIDES)) expect(CAST_SLOTS).toContain(slot);
    expect(CAST_SLOTS).toContain("castWard");
    expect(CAST_SLOTS).toContain("castGeneric");
  });

  it("an override by slug beats a trait rule (Shield -> castWard, Bless -> castBlessing)", () => {
    expect(castSlotForSpell(compendium("Shield", ["abjuration", "cantrip", "force"]))).toBe("castWard");
    expect(castSlotForSpell(live("Shield", "shield", ["light", "teleportation"]))).toBe("castWard");
    expect(castSlotForSpell(compendium("Bless", ["aura", "enchantment"]))).toBe("castBlessing");
    expect(castSlotForSpell(live("Bless", "bless", ["teleportation"]))).toBe("castBlessing");
  });

  it("the first matching rule wins when two rules match", () => {
    expect(castSlotForSpell(compendium("X", ["illusion", "teleportation"]))).toBe("castTeleport");
    expect(castSlotForSpell(compendium("X", ["water", "healing"]))).toBe("castWater");
    expect(castSlotForSpell(compendium("X", ["detection", "teleportation"]))).toBe("castTeleport");
    expect(castSlotForSpell(compendium("X", ["light", "detection"]))).toBe("castDetect");
    expect(castSlotForSpell(compendium("X", ["healing", "air"]))).toBe("castWind");
    expect(castSlotForSpell(compendium("X", ["earth", "air"]))).toBe("castWind");
    expect(castSlotForSpell(compendium("X", ["metal", "air"]))).toBe("castWind");
    expect(castSlotForSpell(compendium("X", ["water", "earth"]))).toBe("castEarth");
  });

  it("an item with a Set of traits does not throw", () => {
    expect(castSlotForSpell({ slug: "x", traits: new Set(["light"]) })).toBe("castLight");
    expect(castSlotForSpell({ slug: "x", traits: { value: ["light"] } })).toBe("castLight"); // pf2e ItemTraits-like object
    expect(castSlotForSpell({ slug: "x", system: { traits: { value: new Set(["air"]) } } })).toBe("castWind");
  });

  it("an unreadable or empty spell maps to castGeneric without throwing", () => {
    for (const bad of [null, undefined, {}, 5, "x", { system: null }, { system: { traits: null } }, { traits: 7 }]) {
      expect(castSlotForSpell(bad)).toBe("castGeneric");
    }
  });
});

describe("spellRollsNothing", () => {
  it("is false for damage (keyed object and array), a save, or the attack trait", () => {
    expect(spellRollsNothing(compendium("A", ["fire"], { damage: { x: { formula: "1d6" } } }))).toBe(false);
    expect(spellRollsNothing(live("A", "a", [], { damage: [{ formula: "1d6" }] }))).toBe(false);
    expect(spellRollsNothing(compendium("A", [], { defense: { save: { statistic: "reflex" } } }))).toBe(false);
    expect(spellRollsNothing(compendium("A", ["attack"]))).toBe(false);
  });
  it("is true for a spell with none of them; null when unreadable", () => {
    expect(spellRollsNothing(compendium("Shield", ["force"]))).toBe(true);
    expect(spellRollsNothing(null)).toBe(null);
  });
});

describe("castSlotForMessage", () => {
  it("a live cast card (no context, origin spell, item resolves) maps through the item", () => {
    expect(castSlotForMessage(card(live("Shield", "shield", ["cantrip"])))).toBe("castWard");
    expect(castSlotForMessage(card(live("Guidance", "guidance", ["cantrip", "concentrate"])))).toBe("castGeneric");
  });
  it("a spell that rolls gets nothing from the cast-card branch", () => {
    expect(castSlotForMessage(card(live("Fireball", "fireball", ["fire"], { damage: { a: { formula: "6d6" } } })))).toBe(null);
    expect(castSlotForMessage(card(live("Slow", "slow", ["incapacitation"], { defense: { save: { statistic: "fortitude" } } })))).toBe(null);
  });
  it("a card with a context is never handled here", () => {
    expect(castSlotForMessage(card(live("Shield", "shield", []), { context: { type: "attack-roll" } }))).toBe(null);
  });
  it("only origin.type spell", () => {
    expect(castSlotForMessage(card(live("Strike", "strike", []), { origin: { type: "action" } }))).toBe(null);
    expect(castSlotForMessage({ flags: {} })).toBe(null);
    expect(castSlotForMessage(null)).toBe(null);
  });
  it("message.item null: slug and traits come from origin.rollOptions", () => {
    const opts = ["origin:item:slug:shield", "origin:item:trait:cantrip", "origin:item:type:spell"];
    expect(castSlotForMessage(card(null, { options: opts }))).toBe("castWard");
    expect(castSlotForMessage(card(null, { options: ["origin:item:slug:detect-magic", "origin:item:trait:detection"] }))).toBe("castDetect");
    expect(castSlotForMessage(card(null, { options: ["origin:item:slug:zap", "origin:item:trait:attack"] }))).toBe(null);
  });
  it("message.item null and nothing readable in rollOptions: nothing plays", () => {
    expect(castSlotForMessage(card(null, { options: [] }))).toBe(null);
    expect(castSlotForMessage(card(null, { options: undefined }))).toBe(null);
  });
});
