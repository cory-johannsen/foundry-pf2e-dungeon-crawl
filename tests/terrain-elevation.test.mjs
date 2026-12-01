import { describe, it, expect, vi, beforeEach } from "vitest";
import { moveElevationFor, FLY_ELEVATION_FT } from "../scripts/dungeon-combat.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn() }));
const { handleTrapTokenMove, TRAP_ELEVATION_THRESHOLD_FT } = await import("../scripts/trap-combat.mjs");

// #973: Fly elevation values and the walk-over trap gating. The executor-level
// elevation set/reset scenarios live in terrain-movement.test.mjs.

describe("moveElevationFor (#973)", () => {
  it("raises a flyer to FLY_ELEVATION_FT, keeps a higher one, and lands everything else", () => {
    expect(FLY_ELEVATION_FT).toBe(10);
    expect(moveElevationFor("fly", 0)).toBe(10);
    expect(moveElevationFor("fly", 25)).toBe(25);
    for (const mode of ["land", "swim", "burrow", "climb"]) expect(moveElevationFor(mode, 10)).toBe(0);
  });
});

const MODULE_ID = "pf2e-dungeon-crawl";
function hazard() {
  const flags = {};
  const actor = { id: "haz1", name: "Pit", getFlag: (m, k) => flags[k], setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }) };
  const tok = { x: 100, y: 100, width: 1, height: 1, hidden: true, actor, flags: {}, getFlag: (m, k) => (m === MODULE_ID && k === "trapHazard" ? true : undefined), setFlag: vi.fn(), update: vi.fn() };
  return { tok, flags };
}
function mover(hazards, elevation) {
  const scene = { grid: { size: 100, distance: 5 }, tokens: hazards };
  scene.tokens.filter = Array.prototype.filter.bind(hazards);
  return { x: 100, y: 100, width: 1, height: 1, elevation, parent: scene, name: "Wyvern", actor: { id: "pc1", name: "Wyvern" }, object: { id: "o" } };
}

describe("walk-over trap gating by elevation (#973)", () => {
  let triggerTrap, base;
  beforeEach(() => {
    triggerTrap = vi.fn(async () => "success");
    base = { announce: vi.fn(), whisperGM: vi.fn(), isCombatActive: () => true, isGM: () => true, isPartyActor: () => true, triggerTrap, rollTrapDetection: vi.fn() };
  });

  it("a flying token (at or above the threshold) does not trigger the trap", async () => {
    expect(TRAP_ELEVATION_THRESHOLD_FT).toBe(5);
    const h = hazard();
    await handleTrapTokenMove(mover([h.tok], 10), { x: 100 }, base);
    expect(triggerTrap).not.toHaveBeenCalled();
    expect(h.flags.trapTriggered).toBeUndefined();
    const edge = hazard();
    await handleTrapTokenMove(mover([edge.tok], 5), { x: 100 }, base);
    expect(triggerTrap).not.toHaveBeenCalled();
  });

  it("the same token on the same cell after landing (elevation 0) triggers it", async () => {
    const h = hazard();
    const tokenDoc = mover([h.tok], 10);
    await handleTrapTokenMove(tokenDoc, { x: 100 }, base);
    expect(triggerTrap).not.toHaveBeenCalled();
    tokenDoc.elevation = 0; // landing
    await handleTrapTokenMove(tokenDoc, { y: 100 }, base);
    expect(triggerTrap).toHaveBeenCalledOnce();
    expect(h.flags.trapTriggered).toBe(true);
  });

  it("a token with no elevation field triggers as before", async () => {
    const h = hazard();
    await handleTrapTokenMove(mover([h.tok], undefined), { x: 100 }, base);
    expect(triggerTrap).toHaveBeenCalledOnce();
  });
});
