import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2664: the seams stay wired (each is a call-through line in a file that must not grow logic, #2388).
const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
describe("hazard turn seams", () => {
  it("combat-leaves skips hazard combatants in the side check and the opponent list", () => {
    const s = src("combat-leaves.mjs");
    expect((s.match(/isHazardCombatant\(c\)/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
  it("trap-combat joins after a trigger and leaves on disable", () => {
    const s = src("trap-combat.mjs");
    expect((s.match(/joinTriggeredHazard\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(s).toMatch(/leaveDisabledHazard\(hazardToken/);
  });
  it("hazard reactions join instead of only noting", () => {
    expect((src("hazard-reaction-runtime.mjs").match(/joinOrNote\(/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
  it("the dispatcher plays a hazard's turn and the XP list excludes hazards", () => {
    const s = src("dungeon-combat.mjs");
    expect(s).toMatch(/if \(isHazardCombatant\(combatant\)\) \{\s*await playHazardTurn\(combat, combatant\)/);
    expect(s).toMatch(/!isHazardCombatant\(c\), \/\/ #2664/);
  });
  it("module.mjs loads the routine table at ready", () => {
    expect(src("module.mjs")).toMatch(/Hooks\.once\("ready", \(\) => loadRoutineTable\(\)\)/);
  });
});
