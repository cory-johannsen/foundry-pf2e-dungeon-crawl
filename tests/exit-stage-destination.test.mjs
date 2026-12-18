import { describe, it, expect, beforeEach } from "vitest";
import { planFarthestTeleport } from "../scripts/exit-stage-core.mjs";
import { installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #2458: the destination is the empty square within 6 squares (30 ft) farthest from the nearest enemy (ties: shorter jump, straighter, position).
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
function board({ mover = [8, 1], foes = [[6, 0], [6, 2]], allies = [], walls = [] } = {}) {
  const t = makeCombatant({ id: "t", gx: mover[0], gy: mover[1], disposition: -1 });
  const enemies = foes.map(([x, y], i) => makeCombatant({ id: `pc${i}`, gx: x, gy: y, disposition: 1, type: "character" }));
  const friends = allies.map(([x, y], i) => makeCombatant({ id: `ally${i}`, gx: x, gy: y, disposition: -1 }));
  const combat = makeCombat(t, [...enemies, ...friends], { picks: [], width: 20 });
  combat.scene.walls = { contents: walls };
  return { combat, t, enemies };
}
beforeEach(() => installGlobals());

describe("planFarthestTeleport", () => {
  it("picks the empty square farthest from the nearest enemy, within 6 squares", () => {
    const { combat, t, enemies } = board();
    const cell = planFarthestTeleport(combat, t, 6);
    expect(cell).toEqual({ gx: 14, gy: 1 });
    expect(cheb(cell, { gx: 8, gy: 1 })).toBeLessThanOrEqual(6);
    for (const e of enemies) expect(cheb(cell, { gx: e.token.x / 100, gy: e.token.y / 100 })).toBeGreaterThanOrEqual(8);
  });
  it("never picks the nearest square instead (mutation: nearest)", () => {
    const { combat, t } = board();
    expect(planFarthestTeleport(combat, t, 6)).not.toEqual({ gx: 7, gy: 1 });
  });
  it("skips an occupied square and breaks the tie on grid position", () => {
    const { combat, t } = board({ allies: [[14, 1]] });
    expect(planFarthestTeleport(combat, t, 6)).toEqual({ gx: 14, gy: 0 });
  });
  it("never leaves the scene: a mover at the scene edge goes the other way", () => {
    const { combat, t } = board({ mover: [19, 1], foes: [[17, 0], [17, 2]] });
    const cell = planFarthestTeleport(combat, t, 6);
    expect(cell.gx).toBeLessThanOrEqual(19);
    expect(cell.gx).toBeGreaterThanOrEqual(13);
  });
  it("a wall between the mover and the far squares blocks them (no sight line)", () => {
    const wall = { c: [1100, 0, 1100, 300], move: 20, door: 0, ds: 0, sight: 20 };
    const { combat, t } = board({ walls: [wall] });
    const cell = planFarthestTeleport(combat, t, 6);
    expect(cell.gx).toBeLessThanOrEqual(10);
  });
  it("returns null when no empty square is in range", () => {
    const { combat, t } = board({ mover: [0, 0], foes: [[1, 0]], allies: [] });
    // fill every square within 6 squares inside the 3-row scene
    const fill = [];
    for (let x = 0; x <= 6; x += 1) for (let y = 0; y <= 2; y += 1) if (!(x === 0 && y === 0) && !(x === 1 && y === 0)) fill.push([x, y]);
    const full = board({ mover: [0, 0], foes: [[1, 0]], allies: fill });
    expect(planFarthestTeleport(full.combat, full.t, 6)).toBeNull();
    expect(planFarthestTeleport(combat, t, 6)).not.toBeNull();
  });
});
