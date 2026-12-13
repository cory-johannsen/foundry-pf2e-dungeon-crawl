import { describe, it, expect } from "vitest";
import { combatModuleFiles, importGraph, combatModuleProblems } from "../tools/check-combat-modules.mjs";

// #2388: no combat-* module imports dungeon-combat.mjs, and no import cycle includes a combat-* module. Vacuous until the
// first cluster PR adds a scripts/combat-<cluster>.mjs.
describe("combat module import graph (#2388)", () => {
  it("has no cluster module importing the core and no cycle through a cluster module", () => {
    const dir = new URL("../scripts/", import.meta.url).pathname;
    expect(combatModuleProblems(importGraph(dir, combatModuleFiles(dir)))).toEqual([]);
  });
});
