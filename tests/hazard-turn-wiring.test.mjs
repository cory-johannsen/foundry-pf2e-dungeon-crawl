import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { readScriptText } from "./helpers/combat-source.mjs";

// #2664: the seams stay wired (each is a call-through line in a file that must not grow logic, #2388).
const src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url), "utf8");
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

// #3251: a routine step's own save gets the combat core's roller, degree applier, damage applier and immunity reader through one setter
// (dungeon-combat.mjs is frozen, #2388, and cannot be imported by the runtime that it imports).
describe("hazard save core wiring (#3251)", () => {
  it("module.mjs hands the core over once at load, from the combat core's own executors", () => {
    const s = src("module.mjs");
    expect(s).toMatch(/import \{ setHazardSaveCore \} from "\.\/hazard-turn-runtime\.mjs";/);
    expect(s).toMatch(/setHazardSaveCore\(\{ rollSave: ENDED_BY_CORE\.rollSave, applyDegree: ENDED_BY_CORE\.applyDegree, applyBasicSaveDamage, getImmunityUntil: getNpcAbilityImmunityUntil \}\)/);
  });
  it("the runtime passes the core to hazardTurn, and dungeon-combat.mjs is still only the one call-through", () => {
    expect(src("hazard-turn-runtime.mjs")).toMatch(/saveCore,\n/);
    for (const f of ["hazard-turn-runtime.mjs", "hazard-turn.mjs", "hazard-routine-save.mjs"]) expect(src(f)).not.toMatch(/^import .*dungeon-combat/m);
    expect(src("hazard-area.mjs")).not.toMatch(/^import /m);
  });
});

// #3448: the lava turn-start effect is wired through the startTurn hook in module.mjs and the runtime; dungeon-combat.mjs is not touched (#2388).
describe("hazard room state wiring (#3448)", () => {
  it("module.mjs calls the runtime's lava turn start from its own pf2e.startTurn hook, active GM only", () => {
    const s = src("module.mjs");
    expect(s).toMatch(/import \{ playHazardLavaTurnStart \} from "\.\/hazard-turn-runtime\.mjs";/);
    expect(s).toMatch(/Hooks\.on\("pf2e\.startTurn", function hazardLavaStartTurn\(combatant\) \{\n  if \(!isActiveGmForRegeneration\(\)\) return null;\n  return playHazardLavaTurnStart\(combatant\);\n\}\);/);
  });
  it("no new hazard file imports dungeon-combat.mjs, hazard-room-state.mjs imports nothing, and dungeon-combat.mjs does not mention the room state", () => {
    for (const f of ["hazard-routine-room.mjs", "hazard-room-state.mjs"]) expect(src(f)).not.toMatch(/^import .*dungeon-combat/m);
    expect(src("hazard-room-state.mjs")).not.toMatch(/^import /m);
    expect(src("dungeon-combat.mjs")).not.toMatch(/hazard-room-state|hazard-routine-room|HazardLava/);
  });
  it("hazard-turn.mjs only dispatches: the room steps, rows and targets are the sibling modules'", () => {
    const s = src("hazard-turn.mjs");
    expect(s).toMatch(/import \{ ROOM_STEP_ACTIONS, validateRoomStep, roomRowProblems, roomStepsUnwired, runRoomStep \} from "\.\/hazard-routine-room\.mjs";/);
    expect(s).toMatch(/!roomStepsUnwired\(found, actor, deps\)/);
    expect(s).toMatch(/targets === "hazardFootprint"\) return footprintReadable\(combatant\.token\) \? creaturesInFootprint\(/);
  });
});
