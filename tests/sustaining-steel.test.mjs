import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { collectOwnEventOptions } from "../scripts/npc-own-event.mjs";
import { SUSTAINING_STEEL_HASH, isSlotCast, inArcaneCascade, sustainingSteelPlan } from "../scripts/sustaining-steel.mjs";

// #1872. Item facts (pf2e 8.7.2 feats/class/magus/level-10/sustaining-steel.json, the fixture below): a `feat`,
// actionType `free`, actions null, Trigger "You Cast a Spell using a spell slot."; descriptionHash 01a55d8c0ed2c7.
//
// LIVE SHAPES (pf2e 8.7.2 bundle, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs):
//  - SpellPF2e#rank (54452) is the CAST rank (heightenedLevel, auto-heightened for cantrips/focus); isCantrip (54496) reads
//    system.traits.value; isFocusSpell (54499) is a getter. A spell's traits live at system.traits.value (an Array).
//  - SpellcastingEntryPF2e: system.prepared.value is "prepared" | "spontaneous" | "innate" | "focus" | "charges" (55040-55060);
//    `category` is the getter over it.
//  - actor.itemTypes.effect is an Array of effect items; item.slug is system.slug (46916), absent in the pack JSON for the
//    stance, so a live stance carries its computed slug "stance-arcane-cascade" (name fallback also accepted).
//  - persistent damage is a condition item: slug "persistent-damage", system.persistent { damageType: string, dc: number (15
//    or 10 once assisted) } (schema 122360); actor.itemTypes.condition is an Array.
//  - actor.system.attributes.hp.value / .max are numbers.
const FIX = JSON.parse(readFileSync(new URL("./fixtures/sustaining-steel-item.json", import.meta.url), "utf8"));
const item = (over = {}) => ({ id: "ss1", ...structuredClone(FIX.item), ...over });

const stance = (shape = "live") => (shape === "live" ? { id: "st", slug: "stance-arcane-cascade", name: "Stance: Arcane Cascade", type: "effect" } : { id: "st", slug: null, name: "Stance: Arcane Cascade", type: "effect" });
const persistent = (damageType, dc = 15, id = `p-${damageType}-${dc}`) => ({ id, type: "condition", slug: "persistent-damage", system: { slug: "persistent-damage", persistent: { damageType, dc, formula: "1d6" } } });
function actor({ hp = 10, max = 20, effects = [], conditions = [] } = {}) {
  return { type: "character", system: { attributes: { hp: { value: hp, max } } }, itemTypes: { effect: effects, condition: conditions }, items: [] };
}
const spell = (over = {}) => ({ isCantrip: false, isFocusSpell: false, rank: 3, system: { traits: { value: ["fire"] } }, ...over });
const entry = (kind = "prepared") => ({ system: { prepared: { value: kind }, tradition: { value: "arcane" } } });
const plan = (o = {}) => sustainingSteelPlan({ actor: actor(), item: item(), spell: spell(), rank: 3, slotCast: true, ...o });

describe("the pin", () => {
  it("is the hash of the real 8.7.2 text", () => {
    expect(descriptionHash(FIX.item.system.description.value)).toBe(SUSTAINING_STEEL_HASH);
    expect(SUSTAINING_STEEL_HASH).toBe("01a55d8c0ed2c7");
    expect(FIX.item.type).toBe("feat");
    expect(FIX.item.system.actionType.value).toBe("free");
    expect(FIX.item.system.description.value).toContain("You Cast a Spell using a spell slot");
  });
});

describe("isSlotCast", () => {
  it("a prepared or spontaneous entry with a leveled spell is a slot cast", () => {
    expect(isSlotCast(entry("prepared"), spell())).toBe(true);
    expect(isSlotCast(entry("spontaneous"), spell())).toBe(true);
  });
  it("a cantrip (getter or trait), a focus spell (getter or trait), an innate, a focus or charges entry and missing data are not", () => {
    expect(isSlotCast(entry(), spell({ isCantrip: true }))).toBe(false);
    expect(isSlotCast(entry(), spell({ system: { traits: { value: ["cantrip"] } } }))).toBe(false);
    expect(isSlotCast(entry(), spell({ isFocusSpell: true }))).toBe(false);
    expect(isSlotCast(entry(), spell({ system: { traits: { value: ["focus"] } } }))).toBe(false);
    expect(isSlotCast(entry("innate"), spell())).toBe(false);
    expect(isSlotCast(entry("focus"), spell())).toBe(false);
    expect(isSlotCast(entry("charges"), spell())).toBe(false);
    expect(isSlotCast(null, spell())).toBe(false);
    expect(isSlotCast(entry(), null)).toBe(false);
    expect(isSlotCast({ system: {} }, spell())).toBe(false);
  });
  it("a ritual (no prepared value) is not a slot cast", () => {
    expect(isSlotCast({ system: {}, isRitual: true }, spell({ system: { traits: { value: [] }, ritual: {} } }))).toBe(false);
  });
});

describe("inArcaneCascade", () => {
  it("true for the live effect (slug) and the compendium-shaped effect (name only)", () => {
    expect(inArcaneCascade(actor({ effects: [stance("live")] }))).toBe(true);
    expect(inArcaneCascade(actor({ effects: [stance("compendium")] }))).toBe(true);
  });
  it("false when the effects are readable and none is the stance", () => {
    expect(inArcaneCascade(actor({ effects: [] }))).toBe(false);
    expect(inArcaneCascade(actor({ effects: [{ slug: "something-else", name: "Something" }] }))).toBe(false);
  });
  it("null when the effects cannot be read", () => {
    expect(inArcaneCascade({ itemTypes: {} })).toBe(null);
    expect(inArcaneCascade({})).toBe(null);
    expect(inArcaneCascade(null)).toBe(null);
  });
});

describe("sustainingSteelPlan", () => {
  it("heals the cast rank, not the spell's base rank (a rank-4 cast of a rank-2 spell heals 4)", () => {
    const p = plan({ spell: spell({ rank: 4, system: { level: { value: 2 }, traits: { value: [] } } }), rank: 4 });
    expect(p).toMatchObject({ heal: 4, doubled: false });
  });
  it("doubles in the stance", () => {
    expect(plan({ actor: actor({ effects: [stance()] }) })).toMatchObject({ heal: 6, doubled: true });
  });
  it("is null at full HP with nothing persistent", () => {
    expect(plan({ actor: actor({ hp: 20 }) })).toBe(null);
  });
  it("is offered at full HP with persistent void damage, rolling void", () => {
    const p = plan({ actor: actor({ hp: 20, conditions: [persistent("void")] }) });
    expect(p.persistent).toEqual({ rollTypes: ["void"], autoTypes: [] });
  });
  it("persistent fire alone at full HP offers nothing", () => {
    expect(plan({ actor: actor({ hp: 20, conditions: [persistent("fire")] }) })).toBe(null);
  });
  it("a vitality or void spell with only persistent vitality damage at full HP is offered, with auto-end", () => {
    for (const trait of ["vitality", "void"]) {
      const p = plan({ actor: actor({ hp: 20, conditions: [persistent("vitality")] }), spell: spell({ system: { traits: { value: [trait] } } }) });
      expect(p.persistent).toEqual({ rollTypes: ["void"], autoTypes: ["vitality", "void"] });
    }
    expect(plan({ actor: actor({ hp: 20, conditions: [persistent("vitality")] }) })).toBe(null); // a fire spell: nothing to do
  });
  it("traits given as a Set (the live `spell.traits`) are read too", () => {
    const p = plan({ actor: actor({ hp: 20, conditions: [persistent("vitality")] }), spell: { ...spell(), system: {}, traits: new Set(["vitality"]) } });
    expect(p.persistent.autoTypes).toEqual(["vitality", "void"]);
  });
  it("is null when the spell was not cast with a slot, the stance is unreadable, the rank is unreadable, or the text drifted", () => {
    expect(plan({ slotCast: false })).toBe(null);
    expect(plan({ actor: { ...actor(), itemTypes: {} } })).toBe(null);
    expect(plan({ rank: undefined })).toBe(null);
    expect(plan({ rank: 0 })).toBe(null);
    const drifted = item();
    drifted.system.description.value += "<p>changed</p>";
    expect(plan({ item: drifted })).toBe(null);
  });
});

describe("the registry row and its lookup", () => {
  const def = REACTION_DEFS.find((d) => d.id === "sustaining-steel");
  it("is a free own-event row on ownSpellCast that looks at feat items", () => {
    expect(def).toMatchObject({ kind: "sustainingSteel", triggers: ["ownSpellCast"], free: true, featItem: true, priority: 10 });
    expect(def.match.test("Sustaining Steel")).toBe(true);
  });
  it("a free feat-type Sustaining Steel is found by reactionItemsFor and offered on ownSpellCast", () => {
    const a = actor();
    a.items = [item()];
    expect(reactionItemsFor(a).map((f) => f.def.id)).toContain("sustaining-steel");
    const reactor = { id: "m", actor: a, isDefeated: false };
    const opts = collectOwnEventOptions({}, reactor, "ownSpellCast", { spell: spell(), spellRank: 3, slotCast: true });
    expect(opts.map((o) => o.def.id)).toEqual(["sustaining-steel"]);
    expect(opts[0].ctx.plan.heal).toBe(3);
    expect(collectOwnEventOptions({}, reactor, "ownSpellCast", { spell: spell(), spellRank: 3, slotCast: false })).toEqual([]);
    expect(collectOwnEventOptions({}, reactor, "ownSpellCast", { divineSlot: false })).toEqual([]); // an innate cast: no spell
  });
  it("a feat-type item named like another row does not newly match that row (featItem is per row)", () => {
    const a = actor();
    a.items = [item({ name: "Warded Casting" })];
    expect(reactionItemsFor(a).map((f) => f.def.id)).not.toContain("warded-casting");
    a.items = [item({ name: "Divine Weapon" })];
    expect(reactionItemsFor(a).map((f) => f.def.id)).not.toContain("divine-weapon");
  });
  it("a reaction-type Sustaining Steel action item is not matched (free feat only)", () => {
    const a = actor();
    a.items = [item({ type: "action" })];
    expect(reactionItemsFor(a).map((f) => f.def.id)).not.toContain("sustaining-steel");
  });
});
