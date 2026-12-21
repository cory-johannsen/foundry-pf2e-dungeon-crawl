import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2809 Task 3 (live gate): the real pf2e 8.7.2 texts through the real parser. Wailing Dive (Kongamato, Tamikan) is read only by
// its reviewed move-save row (the Will-save sentences are not part of this grammar), so its Strike sentence needs no parser form.
// Water Sprint ("Strides up to three times in a straight line across smooth water") was read by nothing until #3258, which pins the
// reviewed text (hash 15ce36722e559f, name, 3 actions) and reads it as three Strides, a straight line and an end Strike with
// `overWaterOnly: true` (tests/water-sprint.test.mjs). Any OTHER sentence pair like it stays unparsed, so only that text is read.
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-move-ability-slice.json", import.meta.url), "utf8")).entries;
const sprint = slice.find((e) => e.actor === "Bog Strider" && e.name === "Water Sprint");
const withText = (html) => ({ name: "X", type: "action", system: { actionType: { value: "action" }, actions: { value: 3 }, traits: { value: [] }, frequency: null, description: { value: html } } });

describe("only the reviewed Water Sprint text is read (#3258)", () => {
  it("is the pack text with hash 15ce36722e559f; the parser reads it only with its pinned name", () => {
    expect(descriptionHash(sprint.item.system.description.value)).toBe("15ce36722e559f");
    expect(sprint.expected).toBe("move");
    expect(parseMovementAbility({ name: "Water Sprint", ...sprint.item }).plan.overWaterOnly).toBe(true);
    expect(parseMovementAbility({ name: "Sprint", ...sprint.item })).toBeNull();
    expect(parseMovementAbility(sprint.item)).toBeNull();
  });
  it("another creature's identical sentence pair is no more parsed than this one", () => {
    const html = sprint.item.system.description.value.replace("bog strider", "frog");
    expect(parseMovementAbility(withText(html))).toBeNull();
    expect(parseMovementAbility({ ...withText(html), name: "Water Sprint" })).toBeNull();
  });
  it("an 'at the end of this movement' single-Strike sentence after an ordinary Stride is not read as a Strike", () => {
    const html = "<p>The frog Strides. They can make a single Strike against a creature at the end of this movement.</p>";
    expect(parseMovementAbility(withText(html))).toBeNull();
  });
});

describe("the required conditional Strike is unchanged", () => {
  it("'If they end their movement within melee reach ... they can make a melee Strike' parses to a required end Strike (no optional flag)", () => {
    const html = "<p>The troll Strides. If they end their movement within melee reach of at least one enemy, they can make a melee Strike against that enemy.</p>";
    expect(parseMovementAbility(withText(html)).plan.strike).toEqual({ limbs: [], timing: "end" });
  });
});

const data = checkPf2eDataDir();
describe("Wailing Dive's own text is not parsed by the movement grammar", () => {
  it.skipIf(data.missing)("both pack texts (hashes 0d209b26a2d71c, 127c2c9f4e39be) are null here and read only by the move-save row", () => {
    requirePf2eDataDir();
    const pack = (file) => JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8"));
    for (const [file, hash] of [["pathfinder-bestiary-3/kongamato.json", "0d209b26a2d71c"], ["fists-of-the-ruby-phoenix-bestiary/book-1-despair-on-danger-island/tamikan.json", "127c2c9f4e39be"]]) {
      const item = pack(file).items.find((i) => i.name === "Wailing Dive");
      expect(descriptionHash(item.system.description.value), file).toBe(hash);
      expect(parseMovementAbility(item), file).toBeNull();
    }
  });
});
