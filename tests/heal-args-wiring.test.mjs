import { describe, it, expect, vi } from "vitest";
import { castDualAreaAndApply, castTargetCountSpellAndApply } from "../scripts/dungeon-combat.mjs";
import { halveCursedHealing } from "../scripts/cursed-healing.mjs";
import { deathGripEffect } from "../scripts/death-curse.mjs";
import { makeActor, spellTraits } from "./helpers/curse-fixture.mjs";

// #3228 / #3277: the module's spell heals pass the spell item and its trait roll options to applyDamage, so the cursed-healing wrapper
// (Death Grip, healing and vitality traits) halves a Heal spell's healing. The real pf2e 8.7.2 trait lists come from the committed slice
// (tests/fixtures/curse-abilities-slice.json); the spell item carries both live shapes (`traits` a Set, `system.traits.value` an Array).
const src = { actorId: "u1", tokenId: "t-u1", name: "Unrisen" };
const cursed = () => { const a = makeActor({ id: "aria", name: "Aria", live: true }); a.createEmbeddedDocuments("Item", [deathGripEffect({ source: src, halves: ["healing", "vitality"], dc: 30 })]); return a; };
const healSpell = (name = "Heal") => {
  const traits = spellTraits(name);
  return { id: "spell1", name, type: "spell", traits: new Set(traits), system: { traits: { value: traits }, damage: { d1: { type: "vitality" } } } };
};

function stubs() {
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: async () => {} };
  globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, packs: { get: () => undefined } };
}
const combatantFor = (spell) => ({ actor: { spellcasting: { contents: [{ id: "entry1", statistic: { dc: { value: 20 } }, cast: async () => {}, spells: { contents: [spell] } }] } } });
const target = (id) => { const calls = []; return { id, token: {}, actor: { applyDamage: async (args) => calls.push(args) }, calls }; };

describe("module spell heals hand applyDamage the spell and its trait options", () => {
  it("castTargetCountSpellAndApply: a Heal spell's healing carries item and rollOptions and a Death Grip creature halves it", async () => {
    stubs();
    const spell = healSpell();
    spell.rollDamage = async () => ({ total: 12 });
    const t = target("t1");
    await castTargetCountSpellAndApply(combatantFor(spell), [t], "spell1", "entry1", null);
    expect(t.calls).toHaveLength(1);
    const args = t.calls[0];
    expect(args.damage).toBe(-12);
    expect(args.item).toBe(spell);
    expect(args.rollOptions).toBeInstanceOf(Set);
    for (const trait of spellTraits("Heal")) expect(args.rollOptions.has(`item:trait:${trait}`), trait).toBe(true);
    const r = halveCursedHealing(cursed(), args);
    expect(r.args.damage).toBe(-6);
    expect(r.halved).toEqual({ from: 12, to: 6 });
    expect(r.note).toBeNull(); // no "traits could not be read" whisper
  });
  it("castDualAreaAndApply: the heal half carries them too (the harm half is untouched)", async () => {
    stubs();
    const spell = healSpell("Heal");
    spell.rollDamage = async () => ({ total: 7, alter: async (m) => ({ total: 7 * m }) }); // one roll shape for the harm and the heal call
    const h = target("h1");
    const ally = target("a1");
    await castDualAreaAndApply(combatantFor(spell), [h], [ally], "spell1", "entry1", "reflex");
    expect(ally.calls).toHaveLength(1);
    expect(ally.calls[0]).toMatchObject({ damage: -7, item: spell });
    expect(ally.calls[0].rollOptions.has("item:trait:healing")).toBe(true);
    expect(halveCursedHealing(cursed(), ally.calls[0]).args.damage).toBe(-3);
  });
  it("a spell with no readable traits keeps today's call shape (no item, no options)", async () => {
    stubs();
    const spell = { id: "spell1", system: { damage: { d1: { type: "vitality" } } }, rollDamage: async () => ({ total: 5 }) };
    const t = target("t2");
    await castTargetCountSpellAndApply(combatantFor(spell), [t], "spell1", "entry1", null);
    expect(t.calls).toEqual([{ damage: -5, token: {} }]);
  });
});
