import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateHatTossTable, hatTossEntryFor, scoreHat, describeHatToss, hatTossRangeSquares, HAT_NAMES } from "../scripts/hat-toss.mjs";

// #2758 Task 3: the Hat Toss table, pinned to the real pf2e 8.7.2 item text (tests/fixtures/hat-toss-item.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/hat-toss-item.json").item;
const { entries, problems } = validateHatTossTable(load("data/npc-hat-toss.json"));
const entry = entries[0];

describe("the shipped table", () => {
  it("validates and holds the one entry with exactly the five hats", () => {
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entry.hats.map((h) => h.name)).toEqual([...HAT_NAMES]);
    expect(entry).toMatchObject({ descriptionHash: "08b03ce9f554e8", attackModifier: 27, rangeIncrementFeet: 20, save: { type: "will", dc: 33 }, criticalSavePenalty: 4, durationFormula: "1d4+1" });
  });
  it("each hat carries what the pack text says", () => {
    const by = Object.fromEntries(entry.hats.map((h) => [h.name, h]));
    expect(by["Befuddling Bowler"].conditions).toEqual([{ slug: "stupefied", value: 2 }]);
    expect(by["Bewitching Beret"]).toMatchObject({ conditions: [{ slug: "fascinated" }], fascinatedBy: "self" });
    expect(by["Dazzling Deerstalker"].conditions).toEqual([{ slug: "dazzled" }]);
    expect(by["Fettering Fedora"].penalty).toEqual({ selectors: ["speed"], type: "circumstance", value: -10 });
    expect(by["Tiring Tricorne"].conditions).toEqual([{ slug: "slowed", value: 1 }]);
  });
  it("the real item text names every hat and effect the table holds", () => {
    const text = REAL.system.description.value;
    for (const name of HAT_NAMES) expect(text).toContain(name);
    expect(text).toContain("-10-foot circumstance penalty");
    expect(text).toContain("-4 circumstance penalty");
    expect(text).toContain("1d4+1");
  });
});

describe("hatTossEntryFor", () => {
  it("matches the real item and drops the entry when the text, the DC or the modifier drift", () => {
    expect(hatTossEntryFor(REAL, entries)).toBe(entry);
    const edit = (from, to) => ({ name: REAL.name, system: { description: { value: REAL.system.description.value.replace(from, to) } } });
    expect(hatTossEntryFor(edit("dc:33", "dc:34"), entries)).toBeNull();
    expect(hatTossEntryFor(edit("{+27}", "{+28}"), entries)).toBeNull();
    expect(hatTossEntryFor(edit("can only wear one", "can wear two"), entries)).toBeNull();
    expect(hatTossEntryFor({ ...REAL, name: "Other" }, entries)).toBeNull();
    expect(hatTossEntryFor(null, entries)).toBeNull();
  });
});

describe("validateHatTossTable", () => {
  const bad = (mutate) => { const e = structuredClone(entry); mutate(e); return validateHatTossTable({ entries: [e] }).problems.join("\n"); };
  it("rejects a missing or duplicated hat, an unknown field and a bad save", () => {
    expect(bad((e) => e.hats.pop())).toMatch(/exactly the 5 hats/);
    expect(bad((e) => { e.hats[1].name = "Befuddling Bowler"; })).toMatch(/distinct/);
    expect(bad((e) => { e.extra = 1; })).toMatch(/unknown field/);
    expect(bad((e) => { e.save.type = "fortitude"; })).toMatch(/save must be/);
    expect(bad((e) => { e.hats[3].penalty.value = 10; })).toMatch(/negative value/);
    expect(bad((e) => { e.fixture.cost = 2; })).toMatch(/fixture/);
    expect(bad((e) => { e.durationFormula = "soon"; })).toMatch(/durationFormula/);
  });
});

describe("scoreHat and the offer text", () => {
  const target = (spells = 0, conditions = {}) => ({ actor: { spellcasting: { contents: new Array(spells).fill({}) }, getCondition: (s) => (conditions[s] ? { value: conditions[s] } : null) } });
  it("a spellcaster gets Befuddling Bowler first, anyone else Tiring Tricorne", () => {
    expect(scoreHat(entry, target(1))[0].name).toBe("Befuddling Bowler");
    expect(scoreHat(entry, target(0))[0].name).toBe("Tiring Tricorne");
  });
  it("a hat whose condition the target already has goes behind the others", () => {
    expect(scoreHat(entry, target(0, { slowed: 1 }))[0].name).toBe("Dazzling Deerstalker");
    expect(scoreHat(entry, target(1, { stupefied: 2 }))[0].name).toBe("Tiring Tricorne");
  });
  it("describes the attack and reaches six range increments", () => {
    expect(describeHatToss(entry, "Valeros")).toMatch(/\+27.*20-ft increments.*Valeros.*Will DC 33.*1d4\+1/);
    expect(hatTossRangeSquares(entry, 5)).toBe(24);
  });
});
