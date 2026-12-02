import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { levelLabel, makeLevelsBlock } from "../scripts/dungeon-levels.mjs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

describe("levelLabel (#95)", () => {
  it("is null without a block or with a single level", () => {
    expect(levelLabel({})).toBeNull();
    expect(levelLabel({ levels: makeLevelsBlock({ levelIndex: 0, levelCount: 1, partyLevel: 1 }) })).toBeNull();
  });
  it("gives the count pair for a multi-level run", () => {
    const s = { levels: makeLevelsBlock({ levelIndex: 2, levelCount: 4, partyLevel: 1 }) };
    expect(levelLabel(s)).toEqual({ n: 3, total: 4 });
  });
});

describe("tracker wiring (#95)", () => {
  it("_prepareContext exposes levelLabel(state) on the run context", () => {
    expect(read("scripts/ui/dungeon-app.mjs")).toMatch(/levelLabel:\s*levelLabel\(state\)/);
  });
  it("the template renders it via the lang key, and the key and Levels form field exist", () => {
    const hbs = read("templates/dungeon-tracker.hbs");
    expect(hbs).toContain("{{#if levelLabel}}");
    expect(hbs).toContain('"PF2EDC.Dungeon.LevelOfCount"');
    expect(hbs).toContain('name="levelCount"');
    const lang = JSON.parse(read("lang/en.json"));
    expect(lang["PF2EDC.Dungeon.LevelOfCount"]).toBe("Level {n} of {total}");
    expect(lang["PF2EDC.Dungeon.LevelsLabel"]).toBeTruthy();
    for (const k of ["Locked", "Generating", "LevelMissing"])
      expect(lang[`PF2EDC.Dungeon.Stairs.${k}`]).toBeTruthy();
  });
});
