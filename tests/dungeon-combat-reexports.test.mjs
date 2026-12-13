import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import * as core from "../scripts/dungeon-combat.mjs";
import { pinProblems } from "../tools/check-combat-modules.mjs";

// #2388: every export of dungeon-combat.mjs keeps resolving from it while code moves into combat-*.mjs modules; a name
// recorded as moved is the same binding as the new module's. Regenerate the fixture when a cluster PR moves exports:
// `node tools/check-combat-modules.mjs --write-fixture`.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/dungeon-combat-exports.json", import.meta.url), "utf8"));

describe("dungeon-combat.mjs export pin (#2388)", () => {
  it("records a plausible number of exports", () => {
    expect(Object.keys(fixture.exports).length).toBeGreaterThan(400);
  });
  it("every recorded export still resolves from dungeon-combat.mjs, moved ones as the same binding", async () => {
    const problems = await pinProblems(fixture, core, (file) => import(/* @vite-ignore */ `../scripts/${file}`));
    expect(problems).toEqual([]);
  });
});
