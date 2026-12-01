import { describe, it, expect } from "vitest";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { spellReactionConfig, spellSaveReactionApplies, runSpellSaveReaction, findCounterspellSource, expendCounterspellSlot } from "../scripts/npc-reactions-spells.mjs";
import { saveReactionApplies } from "../scripts/npc-reactions-saves.mjs";
import { rollCounteract } from "../scripts/counteract.mjs";

const item = (name, html) => ({ id: name, name, type: "action", system: { actionType: { value: "reaction" }, description: { value: html } } });

describe("registry rows (#1021)", () => {
  it("adds the spellCast trigger and one row per reaction", () => {
    expect(REACTION_TRIGGERS).toContain("spellCast");
    for (const name of ["Capture Spell", "Canceling Rune", "Reflect Spell", "Retune", "Counterspell", "Alter Dweomer"]) {
      expect(REACTION_DEFS.find((d) => d.match.test(name)), name).toBeTruthy();
    }
  });
  it("reactionItemsFor finds a Counterspell item", () => {
    const actor = { items: [item("Counterspell", "x")] };
    expect(reactionItemsFor(actor).map((f) => f.def.id)).toContain("counterspell");
  });
});

describe("spellReactionConfig (#1021) -- reviewed variants only", () => {
  it("Reflect Spell: silver dragon (save) and portal eater (targeted) match; maharaja and Vehanezhad do not", () => {
    expect(spellReactionConfig("reflect-spell", item("Reflect Spell", "<p>The silver dragon critically succeeds at a saving throw against a spell, or a caster</p>"))?.variant).toBe("reflectSave");
    expect(
      spellReactionConfig("reflect-spell", item("Reflect Spell", "<p>A creature Casts a Spell that targets the portal eater. The portal eater attempts to counteract the spell (counteract modifier +30, counteract rank 8th). If the spell is counteracted, it targets the caster instead.</p>")),
    ).toMatchObject({ variant: "reflectTargeted", rank: 8, modifier: 30 });
    expect(spellReactionConfig("reflect-spell", item("Reflect Spell", "<p>A foe Casts a Spell the maharaja knows, and the maharaja can see its manifestation</p>"))).toBeNull();
    expect(spellReactionConfig("reflect-spell", item("Reflect Spell", "<p>Vehanezhad is targeted by a ranged spell attack roll</p>"))).toBeNull();
  });
  it("Counterspell: counteract variants match, 'dispel' and no-counteract variants do not", () => {
    expect(spellReactionConfig("counterspell", item("Counterspell", "<p>A creature casts a spell the lich has prepared. The lich then attempts to counteract the triggering spell.</p>"))?.variant).toBe("counterspell");
    expect(spellReactionConfig("counterspell", item("Counterspell", "<p>A creature Casts a Spell that Delvarnis knows. Delvarnis expends a spell slot of the same level and then attempts to counteract the triggering spell with a [[/gmr 1d4+6 #Counteract]]{+6} bonus on the check.</p>"))).toMatchObject({ bonus: 6 });
    expect(spellReactionConfig("counterspell", item("Counterspell", "<p>A creature casts a spell King Harral has prepared. He can then attempt to dispel the triggering spell.</p>"))).toBeNull();
    expect(spellReactionConfig("counterspell", item("Counterspell", "<p>A creature casts a spell Kelganth has prepared. Kelganth loses his spell slot.</p>"))).toBeNull();
  });
  it("changed trigger text disables Capture Spell and Alter Dweomer", () => {
    expect(spellReactionConfig("capture-spell", item("Capture Spell", "<p>The dragon fails a saving throw (counteract rank 7, counteract modifier [[/r 1d20+28 #Counteract]]{+28})</p>"))).toBeNull();
    expect(spellReactionConfig("alter-dweomer", item("Alter Dweomer", "<p>The cat is hit by a Strike</p>"))).toBeNull();
  });
  it("Alter Dweomer reads its feedback damage and temp HP", () => {
    const cfg = spellReactionConfig("alter-dweomer", item("Alter Dweomer", "<p>The dweomercat is targeted by a spell or is within the area of a spell as it's cast. @Damage[4d6[force]] (@Check[reflex|dc:22|basic] save). The dweomercat gains 10 temporary Hit Points.</p>"));
    expect(cfg).toMatchObject({ feedback: { dc: 22, formula: "4d6" }, tempHp: 10 });
  });
});

const CAPTURE = item("Capture Spell", "<p>The dragon succeeds or critically succeeds on a saving throw against a spell. counteract rank 7, counteract modifier [[/r 1d20+28 #Counteract]]{+28}</p>");
const spellEvent = (outcome) => ({ outcome, total: 25, dc: 20, saveSlug: "reflex", traits: [], spell: { name: "Fireball", rank: 3, casterName: "Mage" } });

describe("save-seam applicability (#1021)", () => {
  it("Capture Spell needs a spell, and a success or critical success", () => {
    expect(spellSaveReactionApplies("capture-spell", spellEvent("success"), CAPTURE)).toBe(true);
    expect(spellSaveReactionApplies("capture-spell", spellEvent("criticalSuccess"), CAPTURE)).toBe(true);
    expect(spellSaveReactionApplies("capture-spell", spellEvent("failure"), CAPTURE)).toBe(false);
    expect(spellSaveReactionApplies("capture-spell", { ...spellEvent("success"), spell: null }, CAPTURE)).toBe(false);
    expect(saveReactionApplies("capture-spell", spellEvent("success"), CAPTURE)).toBe(true);
    expect(saveReactionApplies("capture-spell", spellEvent("success"))).toBe(false);
  });
  it("Reflect Spell (silver) needs a critical success only", () => {
    const silver = item("Reflect Spell", "<p>critically succeeds at a saving throw against a spell</p>");
    expect(spellSaveReactionApplies("reflect-spell", spellEvent("criticalSuccess"), silver)).toBe(true);
    expect(spellSaveReactionApplies("reflect-spell", spellEvent("success"), silver)).toBe(false);
  });
  it("runSpellSaveReaction: counteract success -> criticalSuccess; failure keeps the outcome", async () => {
    const actor = { spellcasting: { contents: [] } };
    const win = await runSpellSaveReaction("capture-spell", spellEvent("success"), { item: CAPTURE, actor, rollCounteract, rng: () => 0.99 });
    expect(win).toMatchObject({ outcome: "criticalSuccess", counteracted: true });
    const lose = await runSpellSaveReaction("capture-spell", { ...spellEvent("success"), spell: { name: "Meteor Swarm", rank: 9 } }, { item: CAPTURE, actor, rollCounteract, rng: () => 0 });
    expect(lose.outcome).toBe("success");
  });
});

describe("Counterspell slots (#1021)", () => {
  const spell = { id: "fb1", name: "Fireball", slug: "fireball", system: { level: { value: 3 }, location: {} } };
  const entryOf = (prepared, expended = false) => ({
    system: { prepared: { value: prepared }, slots: { slot3: { value: 1, max: 1, prepared: [{ id: "fb1", expended }] } } },
    spells: { contents: [spell] },
    update: async function (u) { this.last = u; },
  });
  it("finds the spell by slug and refuses an expended instance or a cantrip", () => {
    expect(findCounterspellSource({ spellcasting: { contents: [entryOf("prepared")] } }, { slug: "fireball" })?.rank).toBe(3);
    expect(findCounterspellSource({ spellcasting: { contents: [entryOf("prepared", true)] } }, { slug: "fireball" })).toBeNull();
    expect(findCounterspellSource({ spellcasting: { contents: [entryOf("prepared")] } }, { slug: "ignite" })).toBeNull();
  });
  it("expends a prepared instance and decrements a spontaneous pool", async () => {
    const p = entryOf("prepared");
    await expendCounterspellSlot({ entry: p, spell, rank: 3 });
    expect(p.last).toEqual({ "system.slots.slot3.prepared": [{ id: "fb1", expended: true }] });
    const s = entryOf("spontaneous");
    await expendCounterspellSlot({ entry: s, spell, rank: 3 });
    expect(s.last).toEqual({ "system.slots.slot3.value": 0 });
  });
});
