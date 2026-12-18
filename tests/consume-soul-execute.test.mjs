import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateSoulTable, setSoulTable, executeConsumeSoul, buildConsumeSoulEffect, soulMarkerOf } from "../scripts/consume-soul.mjs";
import { applyNpcSelfHeal } from "../scripts/combat-primitives.mjs";
import { soulSetup, realSoulCore, MODULE_ID } from "./helpers/consume-soul-fixture.mjs";

// #2832 Task 2: the executor. It re-resolves the mode live (a stale or different mode spends nothing), then heals (8d8+64 through the module's
// self-heal), or creates a status-bonus effect (Empower Spell) or an AdjustStrike rune effect scoped to the weapon's item id (Empower Weapon).
const table = validateSoulTable(JSON.parse(readFileSync(new URL("../data/npc-consume-soul.json", import.meta.url), "utf8"))).entries;
beforeEach(() => setSoulTable(table));
afterEach(() => { setSoulTable(null); vi.restoreAllMocks(); });

const HEAL = { effect: "healing" };
const WEAPON = (rune = "greater-flaming") => ({ effect: `weapon:${rune}` });
const SPELL = { effect: "spell" };
const run = (s, candidate, core = realSoulCore().core) => executeConsumeSoul(s.combat, s.daemon, s.item, candidate, core);
const recharged = (s) => s.combat.getFlag(MODULE_ID, "abilityRecharge");

describe.each([[false], [true]])("executeConsumeSoul (live shape %s)", (live) => {
  describe("Healing", () => {
    it("heals 8d8+64 through the self-heal, posts the card, records the use and notes the soul on the GM card", async () => {
      const s = soulSetup({ live, hp: { value: 100, max: 400 } });
      const { core, calls } = realSoulCore();
      const r = await run(s, HEAL, core);
      expect(calls.heal).toEqual([{ formula: "8d8+64", item: "Consume Soul" }]);
      expect(calls.usage).toEqual(["Consume Soul"]);
      expect(r).toMatchObject({ performed: true, tone: "success" });
      expect(r.text).toMatch(/Healing: heals 100 HP/);
      expect(r.gmNote).toMatch(/can't be resurrected except by a wish ritual or a similarly powerful effect/);
      expect(recharged(s)).toBeTruthy();
      expect(s.created).toEqual([]);
    });
    it("through the REAL self-heal: rolls 8d8+64 and clamps at max HP, reporting what was regained", async () => {
      const s = soulSetup({ live, hp: { value: 150, max: 400 }, healTotal: 300 });
      const { core } = realSoulCore({ applyNpcSelfHeal });
      const r = await run(s, HEAL, core);
      expect(s.formulas.filter((f) => f !== "1")).toEqual(["8d8+64"]); // the "1" is a roll another leaf makes
      expect(s.actor.system.attributes.hp.value).toBe(400);
      expect(r.text).toMatch(/heals 250 HP/);
    });
    it("a stale healing offer (the creature is no longer hurt) spends nothing", async () => {
      const s = soulSetup({ live, hp: { value: 400, max: 400 } });
      const { core, calls } = realSoulCore();
      expect(await run(s, HEAL, core)).toEqual({ performed: false });
      expect(calls.heal).toEqual([]);
      expect(recharged(s)).toBeUndefined();
    });
    it("a heal that fails records no use", async () => {
      const s = soulSetup({ live, hp: { value: 100, max: 400 } });
      const { core } = realSoulCore({ applyNpcSelfHeal: vi.fn(async () => ({ performed: false })) });
      expect(await run(s, HEAL, core)).toEqual({ performed: false });
      expect(recharged(s)).toBeUndefined();
    });
  });

  describe("Empower Weapon", () => {
    it("creates one effect: exactly the AdjustStrike rune rule scoped to the weapon's item id, ending at the end of its NEXT turn, with the marker", async () => {
      const s = soulSetup({ live });
      const before = JSON.stringify(s.halberd);
      const r = await run(s, WEAPON());
      expect(s.created).toHaveLength(1);
      const fx = s.created[0];
      expect(fx.type).toBe("effect");
      expect(fx.system.rules).toEqual([{ key: "AdjustStrike", mode: "add", property: "property-runes", value: "greater-flaming", definition: ["item:id:halberd1"] }]);
      expect(fx.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
      expect(fx.system.start).toEqual({ value: 1000, initiative: 20 });
      expect(fx.flags[MODULE_ID].consumeSoul).toEqual({ mode: "weapon", rune: "greater-flaming", weaponId: "halberd1", settled: false });
      expect(JSON.stringify(s.halberd)).toBe(before); // the weapon item's own rune data is untouched
      expect(r).toMatchObject({ performed: true, tone: "success" });
      expect(r.text).toMatch(/Halberd gains the greater-flaming rune until the end of its next turn/);
      expect(r.gmNote).toMatch(/can't be resurrected/);
      expect(recharged(s)).toBeTruthy();
    });
    it("a creature with no numeric initiative gets no start block", async () => {
      const s = soulSetup({ live, initiative: null });
      await run(s, WEAPON());
      expect(s.created[0].system.start).toBeUndefined();
    });
    it("the rune is the one the candidate named when the live choice agrees", async () => {
      const s = soulSetup({ live, foes: [{ id: "foe", gx: 2, weaknesses: [{ type: "cold", value: 10 }] }] });
      await run(s, WEAPON("greater-frost"));
      expect(s.created[0].system.rules[0].value).toBe("greater-frost");
    });
    it("a stale mode (the foe turned out immune to the offered rune) creates nothing and spends nothing", async () => {
      const s = soulSetup({ live, foes: [{ id: "foe", gx: 2, immunities: [{ type: "fire" }] }] });
      expect(await run(s, WEAPON("greater-flaming"))).toEqual({ performed: false });
      expect(s.created).toEqual([]);
      expect(recharged(s)).toBeUndefined();
    });
  });

  describe("Empower Spell", () => {
    it("creates a +2 status bonus on spell attack and spell DC, ending at the end of its next turn, with the marker", async () => {
      const s = soulSetup({ live, weapon: false });
      const r = await run(s, SPELL);
      const fx = s.created[0];
      expect(fx.system.rules).toEqual([{ key: "FlatModifier", selector: ["spell-attack", "spell-dc"], type: "status", value: 2 }]);
      expect(fx.system.duration).toEqual({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });
      expect(fx.system.start).toEqual({ value: 1000, initiative: 20 });
      expect(fx.flags[MODULE_ID].consumeSoul).toEqual({ mode: "spell", settled: false });
      expect(r.text).toMatch(/\+2 status bonus to spell DCs and spell attack modifiers until the end of its next turn/);
      expect(r.gmNote).toMatch(/can't be resurrected/);
    });
    it("a different mode is chosen now (the creature became hurt): the stale spell offer spends nothing", async () => {
      const s = soulSetup({ live, weapon: false, hp: { value: 100, max: 400 } });
      expect(await run(s, SPELL)).toEqual({ performed: false });
      expect(s.created).toEqual([]);
    });
  });

  it("a failed effect creation is performed:false and records no use and posts no card", async () => {
    const s = soulSetup({ live });
    s.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("nope"); });
    const { core, calls } = realSoulCore();
    expect(await run(s, WEAPON(), core)).toEqual({ performed: false });
    expect(recharged(s)).toBeUndefined();
    expect(calls.usage).toEqual([]);
  });
  it("a changed item text, a used-this-turn, or an unknown candidate does nothing and never throws", async () => {
    const changed = soulSetup({ live });
    changed.item.system.description.value += "<p>x</p>";
    expect(await run(changed, WEAPON())).toEqual({ performed: false });
    const used = soulSetup({ live });
    const { core } = realSoulCore();
    await core.setAbilityRecharge(used.combat, "daemon", "consume-soul", "1");
    expect(await run(used, WEAPON(), core)).toEqual({ performed: false });
    expect(await run(soulSetup({ live }), { effect: "bogus" })).toEqual({ performed: false });
    expect(await run(soulSetup({ live }), null)).toEqual({ performed: false });
    const boom = soulSetup({ live });
    boom.daemon.actor = null;
    expect(await run(boom, WEAPON())).toEqual({ performed: false });
  });
});

describe("buildConsumeSoulEffect and the marker reader", () => {
  it("reads the marker off a plain flag object and off getFlag (a live document)", () => {
    const src = buildConsumeSoulEffect({ mode: "spell", worldTime: 5, initiative: 3 });
    expect(soulMarkerOf(src)).toEqual({ mode: "spell", settled: false });
    const doc = { getFlag: (scope, key) => (scope === MODULE_ID && key === "consumeSoul" ? { mode: "weapon", rune: "wounding", weaponId: "w" } : undefined) };
    expect(soulMarkerOf(doc)).toEqual({ mode: "weapon", rune: "wounding", weaponId: "w" });
    expect(soulMarkerOf({})).toBeNull();
  });
});
