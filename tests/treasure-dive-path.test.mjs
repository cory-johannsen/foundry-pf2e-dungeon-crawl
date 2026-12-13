// tests/treasure-dive-path.test.mjs
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeNpcMoveEntries, planNpcMove, getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { MODULE_ID } from "../scripts/combat-primitives.mjs";
import { finishHoardDive, planHoardDiveMove } from "../scripts/treasure-dive.mjs";
import { movementBlockedEdges, otherCombatantFootprints } from "../scripts/combat-leaves-3.mjs";
import { buildMoverCellCost } from "../scripts/combat-leaves-2.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { resetMarkerNotes } from "../scripts/scene-marker.mjs";
import { installGlobals, turnState } from "./helpers/feat-execution-fixture.mjs";
import { CARRY_TABLE_DATA, G, cellOf, dragonOf, foe, victim, hoardRegion, diveBoard, vWall, hWall } from "./helpers/treasure-dive-fixture.mjs";

// #2217 (owner decision b): "The dragon Strides or Burrows through their hoard" -- the 8.7.2 text. The Stride must pass through the `hoard`
// Region (a square of the walked path, the start included, inside it); it may end anywhere. The dive is not offered when no reachable
// path does. Squares are tested by the footprint's square centres (tokenInMarker), so an adjacent square outside the Region is not "through".

const TABLE = validateCarryTable(CARRY_TABLE_DATA).entries;
const inRegion = (area) => (c) => c.gx >= area.gx0 && c.gx <= (area.gx1 ?? area.gx0) && c.gy >= area.gy0 && c.gy <= (area.gy1 ?? area.gy0);
const diveEntry = (b) => computeNpcMoveEntries(b.combat, b.dragon, [b.pc], 3).find((e) => e.slug === "treasure-dive");
const plan = (b, posture = "approach") => planNpcMove(b.combat, b.dragon, npcMoveDescriptorFor(b.combat, b.dragon, b.item), posture, b.pc);
const pathOf = (planned) => [planned.walk.start, ...planned.walk.waypoint.steps];

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  resetMarkerNotes();
  setCarryTable(TABLE);
});
afterEach(() => setCarryTable(null));

describe("the planned dive passes through the hoard Region (#2217)", () => {
  it("a straight Stride that only skirts the Region (adjacent squares) is not chosen: the path is bent into the Region", () => {
    const area = { gx0: 4, gy0: 2 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)] });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    expect(pathOf(planned).some(inRegion(area))).toBe(true);
    expect(planned.walk.waypoint.steps.length).toBeLessThanOrEqual(8);
    expect(diveEntry(b)).toBeDefined();
  });

  it("a Region directly ahead is crossed, and the Stride still goes the full Speed toward the target", () => {
    const area = { gx0: 4, gy0: 1 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)] });
    const planned = plan(b);
    expect(planned.walk.waypoint.steps.at(-1).gx).toBe(11); // the full 8 squares toward the target
    expect(pathOf(planned).some(inRegion(area))).toBe(true);
  });

  it("a Region directly behind: approaching the target goes back into it first, then on east", () => {
    const area = { gx0: 2, gy0: 1 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)] });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    const path = pathOf(planned);
    expect(path.some((c) => c.gx === 2 && c.gy === 1)).toBe(true);
    expect(planned.walk.waypoint.steps.length).toBeLessThanOrEqual(8);
    expect(planned.walk.waypoint.steps.at(-1).gx).toBeGreaterThan(3); // it still makes progress toward the target
    expect(diveEntry(b)).toBeDefined();
  });

  it("retreating from the target with the Region behind (west) walks straight through it", () => {
    const area = { gx0: 2, gy0: 1 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)] });
    const planned = plan(b, "retreat");
    expect(planned.ok).toBe(true);
    expect(pathOf(planned).some(inRegion(area))).toBe(true);
    expect(planned.walk.waypoint.steps.at(-1).gx).toBeLessThan(2);
  });

  it("a Stride whose only Region square is its last one counts (the Region's edge square is inside)", () => {
    const area = { gx0: 5, gy0: 0 };
    const b = diveBoard({ dragon: dragonOf({ gx: 4, gy: 1, speed: 5 }), regions: [hoardRegion(area)] });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    expect(planned.walk.waypoint.steps).toEqual([{ gx: 5, gy: 0 }]);
  });

  it("standing in a Region that the Stride then crosses counts, and one that starts inside and walks out of a wider Region too", () => {
    const area = { gx0: 3, gy0: 0, gx1: 6, gy1: 2 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)] });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    expect(pathOf(planned).some(inRegion(area))).toBe(true);
    expect(planned.walk.waypoint.steps.length).toBeGreaterThan(0);
  });

  it("a zero-square ordinary walk from inside the Region is not a crossing: the planner moves the dragon instead", () => {
    const area = { gx0: 0, gy0: 0, gx1: 3, gy1: 0 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 0 }), pc: { gx: 4, gy: 0 }, regions: [hoardRegion(area)], rows: 1 });
    const stand = { status: "ok", start: { gx: 3, gy: 0 }, waypoint: { cell: { gx: 3, gy: 0 }, steps: [] } };
    const budget = { mode: "land", squares: 8, feet: 40 };
    const planned = planHoardDiveMove(b.combat, b.dragon, "approach", b.pc, budget, stand, { movementBlockedEdges, buildMoverCellCost, otherCombatantFootprints });
    expect(planned.ok).toBe(true);
    expect(planned.walk).not.toBe(stand);
    expect(planned.walk.waypoint.steps.length).toBeGreaterThan(0);
  });

  it("is not offered when the Region is walled in and cannot be reached", () => {
    const area = { gx0: 4, gy0: 1 };
    const walls = [vWall(4, 1, 1), vWall(5, 1, 1), hWall(1, 4, 4), hWall(2, 4, 4)];
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(area)], walls });
    const planned = plan(b);
    expect(planned.ok).toBe(false);
    expect(diveEntry(b)).toBeUndefined();
  });

  it("is not offered when the adjacent Region is on the far side of a wall", () => {
    const area = { gx0: 4, gy0: 0, gx1: 4, gy1: 2 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), pc: { gx: 0, gy: 1 }, regions: [hoardRegion(area)], walls: [vWall(4, 0, 2)] });
    expect(plan(b).ok).toBe(false);
    expect(diveEntry(b)).toBeUndefined();
  });

  it("is not offered when the Region cannot be reached within the Speed", () => {
    // a one-square Speed and a Region two squares away round a wall: adjacent, but no one-square step enters it
    const area = { gx0: 4, gy0: 0 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1, speed: 5 }), regions: [hoardRegion(area)], walls: [hWall(1, 4, 4), vWall(4, 1, 1)] });
    expect(diveEntry(b)).toBeUndefined();
  });
});

describe("executing the path-bound dive (#2217)", () => {
  async function dive(b) {
    b.combat.getFlag(MODULE_ID, "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "treasure-dive", targetId: "pc" }];
    await getPendingAgentTurn(b.combat);
    return applyAgentDecision(b.combat, "dragon", "npcMove:td1:approach:pc", "r");
  }

  it("with the Region behind, the dragon walks into it, creatures on the way save, and each is pushed away from the square the dragon came from", async () => {
    const west = victim({ id: "west", gx: 2, gy: 0, outcome: "failure" }); // inside the hoard, the first square of the detour
    const east = victim({ id: "east", gx: 6, gy: 0, outcome: "failure" });
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 0 }), others: [west, east], regions: [hoardRegion({ gx0: 2, gy0: 0 })], rows: 1 });
    await dive(b);
    expect(west.actor.saves.reflex.roll).toHaveBeenCalledTimes(1); // the bend revisits squares; each creature still saves once
    expect(east.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(cellOf(west).gx).toBeLessThan(2); // pushed west, away from the dragon's square (3,1)
    expect(cellOf(east).gx).toBeGreaterThan(6);
    expect(b.dragon.setFlag).toHaveBeenCalledWith(MODULE_ID, "coveredInRiches", true);
    expect(turnState(b.combat).actionsRemaining).toBe(1);
  });

  it("a dive stopped on the bent path saves only the creatures along the squares actually walked, and is still a dive", async () => {
    const core = Object.freeze({ rollSaveWithReactions: async () => "failure", pushTokenStraight: async () => ({ movedFeet: 0 }) });
    const west = victim({ id: "west", gx: 2, gy: 0 });
    const east = victim({ id: "east", gx: 6, gy: 0 });
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 0 }), others: [west, east], regions: [hoardRegion({ gx0: 2, gy0: 0 })], rows: 1 });
    const planned = plan(b);
    b.dragon.token.x = 2 * G; // disrupted on the Region square: the dragon stands there
    const seen = [];
    const spy = { ...core, rollSaveWithReactions: async (_c, _m, v) => { seen.push(v.id); return "success"; } };
    await finishHoardDive(b.combat, b.dragon, b.item, { hoardDive: { save: "reflex", dc: 30, pushFeet: 10, criticalPushFeet: 20 } }, planned, { disrupted: true }, { riders: [] }, { gridSize: G, gridDistanceFt: 5 }, spy);
    expect(seen).toEqual(["west"]);
    expect(b.dragon.setFlag).toHaveBeenCalled();
  });

  it("a 2x2 dragon counts the Region by any square of its footprint", () => {
    const area = { gx0: 5, gy0: 0 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1, size: 2 }), regions: [hoardRegion(area)], rows: 4 });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    const fits = (c) => [0, 1].some((dx) => [0, 1].some((dy) => inRegion(area)({ gx: c.gx + dx, gy: c.gy + dy })));
    expect(pathOf(planned).some(fits)).toBe(true);
  });

  it("with two hoard Regions, the reachable one is used when the other is walled in", () => {
    const near = { gx0: 4, gy0: 0 };
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), regions: [hoardRegion(near), hoardRegion({ gx0: 3, gy0: 2 })], walls: [hWall(2, 3, 3), vWall(3, 2, 2), vWall(4, 2, 2)] });
    const planned = plan(b);
    expect(planned.ok).toBe(true);
    expect(pathOf(planned).some(inRegion(near))).toBe(true);
  });

  it("a dive that cannot cross the Region is not offered to the agent and spends nothing", async () => {
    const b = diveBoard({ dragon: dragonOf({ gx: 3, gy: 1 }), pc: { gx: 0, gy: 1 }, regions: [hoardRegion({ gx0: 4, gy0: 0, gx1: 4, gy1: 2 })], walls: [vWall(4, 0, 2)] });
    await getPendingAgentTurn(b.combat);
    expect(JSON.stringify(b.combat.getFlag(MODULE_ID, "agentPending") ?? {})).not.toContain("treasure-dive");
    expect(cellOf(b.dragon)).toEqual({ gx: 3, gy: 1 });
  });
});
