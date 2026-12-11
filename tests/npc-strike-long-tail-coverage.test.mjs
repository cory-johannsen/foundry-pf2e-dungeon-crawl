// tests/npc-strike-long-tail-coverage.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll } from "vitest";
import { setSpellRiderTable } from "../scripts/npc-spell-riders.mjs";
import { NPC_STRIKE_OVERRIDES, findStrikeOverride, parseStrikePlusAbility, describeStrikePlus } from "../scripts/npc-strike-shapes.mjs";

// #1048: the strike-ability long tail. `npc-strike-long-tail.json` is every
// active NPC Strike ability the parser does NOT offer (ranked); the approved
// overrides' real items live in `npc-strike-long-tail-overrides.json`.
const tail = JSON.parse(readFileSync(new URL("./fixtures/npc-strike-long-tail.json", import.meta.url), "utf8"));
const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-strike-long-tail-overrides.json", import.meta.url), "utf8"));

// #1047: the reviewed spell riders (data/npc-spell-riders.json) are recognized too, so they
// are no longer part of the long tail; their real items live in npc-spell-riders.json.
const riders = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-riders.json", import.meta.url), "utf8"));
const RIDER_SHAPES = { "Dimensional Ambush": "castThenStrike", "Drain Magic": "lastActionDispel" };
beforeAll(() => setSpellRiderTable(JSON.parse(readFileSync(new URL("../data/npc-spell-riders.json", import.meta.url), "utf8")).entries));

const APPROVED = { "Twin Bites": "multiStrikeVariant", "Spike Storm": "eachInReach", "Vine Lash": "eachInReach", "Sixfold Flurry": "multiStrikeVariant", "Surgical Rend": "rend", Flay: "strikeWithBleedOnDamage" };
const LONG_TAIL_OVERRIDES = NPC_STRIKE_OVERRIDES.filter((o) => o.name in APPROVED);

// The ratchet: raise when more long-tail abilities are modeled, never lower.
const MIN_OFFERED = 7;
const offered = (parse) => entries.filter((e) => parse(e.item)).length;

describe("#1048 long-tail overrides", () => {
  it("has one override entry per approved ability", () => {
    // Flay (skitterstitch, skinstitch) and Surgical Rend (Interlocutor, Voricose, #2049) have one entry per creature text, so count by name.
    const counts = {};
    for (const o of LONG_TAIL_OVERRIDES) counts[o.name] = (counts[o.name] ?? 0) + 1;
    expect(counts).toEqual({ ...Object.fromEntries(Object.keys(APPROVED).map((n) => [n, 1])), Flay: 2, "Surgical Rend": 2 });
    for (const o of LONG_TAIL_OVERRIDES) {
      expect(o.review).toMatch(/Bestiary|Monster Core/);
      expect(o.text.length).toBeGreaterThan(20);
    }
  });

  for (const entry of entries) {
    describe(entry.name, () => {
      it("classifies to the descriptor's shape and executes through the existing shape vocabulary", () => {
        const parsed = parseStrikePlusAbility(entry.item);
        expect(parsed?.shape).toBe(APPROVED[entry.name]);
        expect(parsed.params).toEqual(findStrikeOverride(entry.item).descriptor.params);
        expect(describeStrikePlus(parsed, ["A", "B"])).not.toBe("");
      });

      it("is found by findStrikeOverride and disabled when the compendium text changes", () => {
        expect(findStrikeOverride(entry.item)?.name).toBe(entry.name);
        const changed = structuredClone(entry.item);
        changed.system.description.value = changed.system.description.value.replace("Strike", "Strikes also");
        expect(findStrikeOverride(changed)).toBeNull();
        expect(() => parseStrikePlusAbility(changed)).not.toThrow();
        expect(parseStrikePlusAbility(changed)).toBeNull();
      });
    });
  }

  it("the remaining long tail stays not offered (all-or-nothing) and excludes the modeled names", () => {
    for (const group of tail.groups) {
      expect(Object.keys(APPROVED)).not.toContain(group.name);
      expect(parseStrikePlusAbility(group.sample.item)).toBeNull();
    }
  });

  it("#1047: Dimensional Ambush and Drain Magic are recognized and no longer in the long tail", () => {
    for (const [name, shape] of Object.entries(RIDER_SHAPES)) {
      expect(tail.groups.map((g) => g.name)).not.toContain(name);
      const item = riders.entries.find((e) => e.name === name).item;
      expect(parseStrikePlusAbility(item)?.shape).toBe(shape);
    }
  });

  it("ratchet: the offered count never drops, and a regression is caught", () => {
    expect(offered(parseStrikePlusAbility)).toBeGreaterThanOrEqual(MIN_OFFERED);
    expect(offered(() => null)).toBeLessThan(MIN_OFFERED);
  });
});
