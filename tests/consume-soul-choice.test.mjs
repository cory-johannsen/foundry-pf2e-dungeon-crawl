import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateSoulTable, chooseSoulMode, consumeSoulEntries } from "../scripts/consume-soul.mjs";
import { soulSetup, realSoulCore } from "./helpers/consume-soul-fixture.mjs";

// #2832: the AI's Consume Soul mode choice (the owner-review heuristic) and the one vocabulary entry it yields, over both the plain and the
// live-shaped fixture. Healing at or below half HP (never blocked by a marker); else Empower Weapon with the rune the nearest foe is weakest to
// (skipping immune or resistant runes); else Empower Spell. A marker blocks only a re-offer of the SAME Empower mode (plan changed to follow the text).
const entry = validateSoulTable(JSON.parse(readFileSync(new URL("../data/npc-consume-soul.json", import.meta.url), "utf8"))).entries[0];
afterEach(() => vi.restoreAllMocks());

const FIRE = { type: "fire", value: 5 };
const COLD = { type: "cold", value: 10 };
const choose = (s) => chooseSoulMode(s.combat, s.daemon, entry, realSoulCore().core);
const ALL_ENERGY_IMMUNE = [{ type: "fire" }, { type: "cold" }, { type: "electricity" }];

describe.each([[false], [true]])("chooseSoulMode (live shape %s)", (live) => {
  describe("Healing", () => {
    it("is chosen at exactly half HP and below", () => {
      expect(choose(soulSetup({ live, hp: { value: 200, max: 400 } }))).toEqual({ mode: "healing" });
      expect(choose(soulSetup({ live, hp: { value: 1, max: 400 } }))).toEqual({ mode: "healing" });
    });
    it("is never chosen above half HP or at full HP", () => {
      expect(choose(soulSetup({ live, hp: { value: 201, max: 400 } })).mode).not.toBe("healing");
      expect(choose(soulSetup({ live, hp: { value: 400, max: 400 } })).mode).not.toBe("healing");
    });
    it("is chosen even with no foe, no weapon and no spellcasting", () => {
      expect(choose(soulSetup({ live, hp: { value: 100, max: 400 }, foes: [], weapon: false, spell: false }))).toEqual({ mode: "healing" });
    });
    it("ignores a creature with no usable HP maximum", () => {
      expect(choose(soulSetup({ live, hp: { value: 0, max: 0 }, weapon: false, spell: false }))).toBeNull();
    });
  });

  describe("Empower Weapon", () => {
    it("picks greater flaming against a fire-weak foe, naming the weapon's id", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE] }] }))).toEqual({ mode: "weapon", rune: "greater-flaming", weaponId: "halberd1" });
    });
    it("picks the highest weakness: cold 10 over fire 5, electricity over both", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE, COLD] }] })).rune).toBe("greater-frost");
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE, COLD, { type: "electricity", value: 12 }] }] })).rune).toBe("greater-shock");
    });
    it("with no weakness takes the first listed rune", () => {
      expect(choose(soulSetup({ live })).rune).toBe("greater-flaming");
    });
    it("skips a rune the foe is immune to", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: [{ type: "fire" }] }] })).rune).toBe("greater-frost");
    });
    it("skips a rune the foe resists, even one it is also weak to", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, resistances: [{ type: "fire", value: 10 }] }] })).rune).toBe("greater-frost");
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE], resistances: [{ type: "fire", value: 5 }] }] })).rune).toBe("greater-frost");
    });
    it("treats an energy immunity as covering fire, cold and electricity", () => {
      const s = soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: [{ type: "energy" }] }] });
      expect(choose(s).rune).toBe("wounding");
    });
    it("a foe immune to fire, cold, electricity and bleed gets no weapon mode and falls to Empower Spell", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: [...ALL_ENERGY_IMMUNE, { type: "bleed" }] }] }))).toEqual({ mode: "spell" });
    });
    it("wounding is chosen when the energy runes are skipped and the foe is living", () => {
      expect(choose(soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: ALL_ENERGY_IMMUNE }] }))).toEqual({ mode: "weapon", rune: "wounding", weaponId: "halberd1" });
    });
    it.each([["undead"], ["construct"]])("wounding is skipped for a %s foe", (trait) => {
      const foe = { id: "foe", gx: 2, immunities: ALL_ENERGY_IMMUNE, traits: [trait] };
      expect(choose(soulSetup({ live, foes: [foe] }))).toEqual({ mode: "spell" });
    });
    it("reads the NEAREST foe, not the first listed", () => {
      const s = soulSetup({ live, foes: [{ id: "far", gx: 9, weaknesses: [FIRE] }, { id: "near", gx: 2, weaknesses: [COLD] }] });
      expect(choose(s).rune).toBe("greater-frost");
    });
    it("a defeated foe is not the nearest", () => {
      const s = soulSetup({ live, foes: [{ id: "dead", gx: 1, weaknesses: [COLD] }, { id: "live", gx: 4, weaknesses: [FIRE] }] });
      s.foes[0].isDefeated = true;
      expect(choose(s).rune).toBe("greater-flaming");
    });
    it("needs a ready melee Strike with a real weapon item and a foe", () => {
      expect(choose(soulSetup({ live, weapon: false }))).toEqual({ mode: "spell" });
      const unarmed = soulSetup({ live });
      unarmed.actor.system.actions[0].item.type = "melee";
      expect(choose(unarmed)).toEqual({ mode: "spell" });
      const fists = soulSetup({ live });
      fists.actor.system.actions[0].item.system.category = "unarmed"; // a weapon-type item, but an unarmed one (a fist), is not "the weapon"
      expect(choose(fists)).toEqual({ mode: "spell" });
      const unready = soulSetup({ live });
      unready.actor.system.actions[0].ready = false;
      expect(choose(unready)).toEqual({ mode: "spell" });
      const ranged = soulSetup({ live });
      ranged.actor.system.actions[0].item.system.range = { increment: 30 };
      expect(choose(ranged)).toEqual({ mode: "spell" });
      expect(choose(soulSetup({ live, foes: [] }))).toEqual({ mode: "spell" });
    });
  });

  describe("Empower Spell and nothing", () => {
    it("is chosen with no weapon Strike when it has a spellcasting entry; nothing without one", () => {
      expect(choose(soulSetup({ live, weapon: false }))).toEqual({ mode: "spell" });
      expect(choose(soulSetup({ live, weapon: false, spell: false }))).toBeNull();
    });
    it("no foe: spell with a spellcasting entry, nothing without", () => {
      expect(choose(soulSetup({ live, foes: [] }))).toEqual({ mode: "spell" });
      expect(choose(soulSetup({ live, foes: [], spell: false }))).toBeNull();
    });
    it("a null actor or a null token does not throw", () => {
      const s = soulSetup({ live });
      s.daemon.actor = null;
      expect(choose(s)).toBeNull();
    });
  });

  describe("the markers (Healing is never blocked; only the SAME Empower mode is not re-offered)", () => {
    it("marker off: unchanged (weapon, flaming)", () => {
      expect(choose(soulSetup({ live, markers: [] }))).toEqual({ mode: "weapon", rune: "greater-flaming", weaponId: "halberd1" });
    });
    it("a spell marker with HP at or below half still offers Healing", () => {
      expect(choose(soulSetup({ live, hp: { value: 200, max: 400 }, markers: [{ mode: "spell" }] }))).toEqual({ mode: "healing" });
    });
    it("a weapon marker with HP at or below half still offers Healing", () => {
      expect(choose(soulSetup({ live, hp: { value: 200, max: 400 }, markers: [{ mode: "weapon", rune: "greater-flaming" }] }))).toEqual({ mode: "healing" });
    });
    it("a spell marker and no weapon: Empower Spell is not re-offered", () => {
      expect(choose(soulSetup({ live, weapon: false, markers: [{ mode: "spell" }] }))).toBeNull();
    });
    it("a spell marker with a weapon: a different mode (Empower Weapon) is offered per the heuristic", () => {
      expect(choose(soulSetup({ live, markers: [{ mode: "spell" }] }))).toEqual({ mode: "weapon", rune: "greater-flaming", weaponId: "halberd1" });
    });
    it("a weapon marker: the SAME rune on the weapon is not re-offered but a different rune is", () => {
      const s = soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE, COLD] }], markers: [{ mode: "weapon", rune: "greater-frost" }] });
      expect(choose(s)).toEqual({ mode: "weapon", rune: "greater-flaming", weaponId: "halberd1" });
      const same = soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [FIRE] }], markers: [{ mode: "weapon", rune: "greater-flaming" }] });
      expect(choose(same).rune).toBe("greater-frost");
    });
    it("a weapon marker with every other rune skipped falls to Empower Spell", () => {
      const s = soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: [{ type: "cold" }, { type: "electricity" }, { type: "bleed" }] }], markers: [{ mode: "weapon", rune: "greater-flaming" }] });
      expect(choose(s)).toEqual({ mode: "spell" });
    });
    it("a weapon marker with no spellcasting and nothing else legal gives null", () => {
      const s = soulSetup({ live, spell: false, foes: [{ id: "foe", gx: 2, immunities: [{ type: "cold" }, { type: "electricity" }, { type: "bleed" }] }], markers: [{ mode: "weapon", rune: "greater-flaming" }] });
      expect(choose(s)).toBeNull();
    });
    it("a marker on a different weapon does not block that rune on this one", () => {
      expect(choose(soulSetup({ live, markers: [{ mode: "weapon", rune: "greater-flaming", weaponId: "other" }] })).rune).toBe("greater-flaming");
    });
    it("a settled (ended) marker blocks nothing", () => {
      expect(choose(soulSetup({ live, weapon: false, markers: [{ mode: "spell", settled: true }] }))).toEqual({ mode: "spell" });
    });
  });

  it("is null once Consume Soul was used this turn, whatever the state", async () => {
    const s = soulSetup({ live, hp: { value: 100, max: 400 } });
    const { core } = realSoulCore();
    expect(chooseSoulMode(s.combat, s.daemon, entry, core)).toEqual({ mode: "healing" });
    await core.setAbilityRecharge(s.combat, "daemon", "consume-soul", "1");
    expect(chooseSoulMode(s.combat, s.daemon, entry, core)).toBeNull();
  });
});

describe.each([[false], [true]])("consumeSoulEntries (live shape %s)", (live) => {
  const entries = (s, actionsRemaining = 3) => consumeSoulEntries(s.combat, s.daemon, s.item, entry, actionsRemaining, realSoulCore().core);
  it("offers exactly one 2-action npcSelf entry carrying the chosen mode", () => {
    const heal = entries(soulSetup({ live, hp: { value: 100, max: 400 } }));
    expect(heal).toHaveLength(1);
    expect(heal[0]).toMatchObject({ itemId: "cs1", slug: "consume-soul", name: "Consume Soul", family: "consumeSoul", cost: 2, effect: "healing", affectedIds: ["daemon"] });
    expect(heal[0].summary).toBe("Consume Soul: Healing 8d8+64");
    const weapon = entries(soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [COLD] }] }));
    expect(weapon[0]).toMatchObject({ effect: "weapon:greater-frost" });
    expect(weapon[0].summary).toBe("Consume Soul: Empower Weapon (greater-frost)");
    const spell = entries(soulSetup({ live, weapon: false }));
    expect(spell[0]).toMatchObject({ effect: "spell" });
    expect(spell[0].summary).toBe("Consume Soul: Empower Spell (+2 status)");
  });
  it("offers nothing with fewer than 2 actions, or when no mode applies", () => {
    expect(entries(soulSetup({ live }), 1)).toEqual([]);
    expect(entries(soulSetup({ live, weapon: false, spell: false }))).toEqual([]);
    expect(consumeSoulEntries(soulSetup({ live }).combat, soulSetup({ live }).daemon, soulSetup({ live }).item, null, 3, realSoulCore().core)).toEqual([]);
  });
});
