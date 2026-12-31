// #4545 end to end: a 0.5 x 0.5 creature's Self-Destruct (5-ft emanation, Reflex) driven through the REAL detonateBlast with the rect the REAL arming step
// records (squareRect of the reactor's token). The live miss: a Clockwork Spy (0.5 token) blast caught nobody on its right / below / diagonal.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../scripts/dungeon-combat.mjs"; // registers the combat seams applyBasicSaveDamage reaches
import { detonateBlast } from "../scripts/combat-spell-executors.mjs";
import { squareRect } from "../scripts/npc-reactions-death.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { installReactionSpies, uninstallReactionSpies, makeReactionWorld } from "./helpers/basic-save-reaction-world.mjs";

let spies;
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); spies = installReactionSpies(); });
afterEach(() => { uninstallReactionSpies(); vi.restoreAllMocks(); });

const rolls = () => { globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 7; this.instances = []; } async evaluate() { return this; } async toMessage() {} }] } }; };
const GRID = 100;
const PARAMS = { damageFormula: "1d10", damageType: "piercing", save: "reflex", dc: 16, distanceFeet: 5 };

async function blastAt(reactorToken, victimCell) {
  rolls(); installGlobals(); rolls();
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  const w = makeReactionWorld();
  w.defender.token.x = victimCell[0] * GRID; w.defender.token.y = victimCell[1] * GRID; w.defender.token.width = 1; w.defender.token.height = 1;
  w.ally.token.x = 40 * GRID; w.ally.token.y = 40 * GRID; // far outside every blast here
  for (const c of [w.defender, w.ally]) c.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } };
  const blast = { reactorId: "attacker", reactorName: "Clockwork Spy", rect: squareRect(reactorToken, GRID), feetPerSquare: 5, params: PARAMS };
  const affected = await detonateBlast(w.combat, blast);
  return { w, affected };
}
const tiny = (col, row) => ({ x: col * GRID, y: row * GRID, width: 0.5, height: 0.5 });
const huge = (col, row) => ({ x: col * GRID, y: row * GRID, width: 3, height: 3 });

describe("a Tiny creature's Self-Destruct blast catches what touches it (#4545)", () => {
  it.each([["left", 4, 5], ["right", 6, 5], ["above", 5, 4], ["below", 5, 6], ["diagonal down-right", 6, 6], ["diagonal up-right", 6, 4]])("a 1x1 creature %s of the 0.5 reactor gets its save and takes damage", async (_, col, row) => {
    const { w, affected } = await blastAt(tiny(5, 5), [col, row]);
    expect(affected.length).toBe(1);
    expect(w.defender.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a creature two squares away is outside the 5-ft blast", async () => {
    const { w, affected } = await blastAt(tiny(5, 5), [7, 5]);
    expect(affected.length).toBe(0);
    expect(w.defender.actor.applyDamage).not.toHaveBeenCalled();
  });
  it("whole-square baseline: a Huge (3x3) reactor still catches a creature adjoining its edge and not one a square further", async () => {
    expect((await blastAt(huge(5, 5), [8, 6])).affected.length).toBe(1);
    expect((await blastAt(huge(5, 5), [9, 6])).affected.length).toBe(0);
  });
});
