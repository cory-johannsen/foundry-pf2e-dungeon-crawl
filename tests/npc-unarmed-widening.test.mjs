// #2272 follow-up (dispatcher owner-review flag): #2701 widened isUnarmedMeleeStrike to an NPC `melee` item carrying the `unarmed` trait. The
// pack has thousands of those (Claw, Jaws, Fist ...). This pins that the widening reaches NOTHING an NPC with a bare claw/jaws could not
// already do: the predicate is true for real pack Claw and Jaws items, but the real turn builder offers no Flurry of Blows (twoStrike) entry
// to such an NPC, and the reviewed table does not match any item but Irabel's own Flurry of Blows text.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { isUnarmedMeleeStrike, pickUnarmedStrike } from "../scripts/flurry-of-blows-logic.mjs";
import { setTwoStrikeTable, twoStrikeEntryFor, validateTwoStrikeTable } from "../scripts/npc-two-strike.mjs";
import { setGatedTable } from "../scripts/npc-gated-self.mjs";
import { irabelSetup, pending } from "./helpers/irabel-fixture.mjs";

const { packsDir } = requirePf2eDataDir();
const read = (rel) => JSON.parse(readFileSync(`${packsDir}/${rel}`, "utf8"));
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const WOLF = read("pathfinder-monster-core/wolf.json");
const DRAGON = read("pathfinder-monster-core/adamantine-dragon-adult-spellcaster.json");
const melee = (actor, name) => structuredClone(actor.items.find((i) => i.type === "melee" && i.name === name));
const JAWS = melee(WOLF, "Jaws");
const CLAW = melee(DRAGON, "Claw");
const TABLES = { "npc-gated-self-abilities": load("data/npc-gated-self-abilities.json"), "npc-two-strike-abilities": load("data/npc-two-strike-abilities.json") };
/** A strike action as the live system shapes it for an NPC attack: the melee item, no weapon category, `isMelee` true, a Set of traits. */
const strikeOf = (item) => ({ type: "strike", ready: true, slug: item.name.toLowerCase(), label: item.name, item: { ...item, id: item._id, isMelee: true, isRanged: false, slug: null, traits: new Set(item.system.traits.value) } });

describe("real pack Claw and Jaws (NPC melee items)", () => {
  it("carry the `unarmed` trait, have no weapon category, and so now count as unarmed melee Strikes (the widening, stated)", () => {
    for (const item of [JAWS, CLAW]) {
      expect(item.type).toBe("melee");
      expect(item.system.traits.value).toContain("unarmed");
      expect(item.system.category).toBeUndefined();
      expect(isUnarmedMeleeStrike(strikeOf(item))).toBe(true);
    }
  });
  it("a ranged or non-unarmed NPC attack still does not count", () => {
    expect(isUnarmedMeleeStrike({ item: { ...JAWS, isMelee: false } })).toBe(false);
    expect(isUnarmedMeleeStrike({ item: { ...JAWS, system: { ...JAWS.system, traits: { value: ["agile"] } } } })).toBe(false);
  });
  it("pickUnarmedStrike now picks a Claw within reach (the predicate alone offers nothing: callers are feat- or table-gated)", () => {
    const actions = [strikeOf(CLAW)];
    expect(pickUnarmedStrike(actions, 1, { reachOf: () => 1 })).toBe(actions[0]);
    expect(pickUnarmedStrike(actions, 3, { reachOf: () => 1 })).toBeNull();
  });
  it("the reviewed two-strike table matches no Claw or Jaws item: it matches only Irabel's own Flurry of Blows text", () => {
    const table = validateTwoStrikeTable(load("data/npc-two-strike-abilities.json")).entries;
    expect(twoStrikeEntryFor(JAWS, table)).toBeNull();
    expect(twoStrikeEntryFor(CLAW, table)).toBeNull();
  });
});

describe("the real turn builder", () => {
  let api;
  beforeAll(async () => {
    globalThis.fetch = vi.fn(async (url) => {
      const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
      return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
    });
    api = await import("../scripts/dungeon-combat.mjs");
  });
  beforeEach(() => { setTwoStrikeTable(null); setGatedTable(null); });
  afterEach(() => { setTwoStrikeTable(null); setGatedTable(null); vi.restoreAllMocks(); });

  it.each([["Jaws", JAWS], ["Claw", CLAW]])("offers no Flurry of Blows (twoStrike) entry to an NPC whose only unarmed melee Strike is a real %s and who has no Flurry item", async (_n, item) => {
    const s = irabelSetup({ withFlurry: false, withStance: false });
    s.strike.item = strikeOf(item).item;
    const p = await pending(api, s);
    expect(p.npcSelfVocabulary.filter((e) => e.family === "twoStrike")).toEqual([]);
  });
  it("sanity: with Irabel's own Flurry item and her Fist the same builder does offer it (so the test above is not vacuous)", async () => {
    const p = await pending(api, irabelSetup());
    expect(p.npcSelfVocabulary.filter((e) => e.family === "twoStrike")).toHaveLength(1);
  });
  it("an NPC with a real Claw and Irabel's Flurry text on a renamed item is not offered it either (the table pins the item name)", async () => {
    const s = irabelSetup();
    s.items.flurry.name = "Frenzied Claws";
    s.strike.item = strikeOf(CLAW).item;
    const p = await pending(api, s);
    expect(p.npcSelfVocabulary.filter((e) => e.family === "twoStrike")).toEqual([]);
  });
});
