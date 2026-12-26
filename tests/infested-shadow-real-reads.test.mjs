// #3743 (576 clean scene: not offered): the pair search through the REAL placement reads (forcedMoveDepsFor) and the REAL distance, with live-shaped
// unlinked tokens. The 576 layout (target 10 ft from the host) is not a pair by the approved spec; a target beside the host is.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { infestedShadowPairs, shadowEntryFor, setShadowTable } from "../scripts/infested-shadow.mjs";
import { forcedMoveDepsFor } from "../scripts/combat-leaves-3.mjs";
import { pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import { board as makeBoard, TABLE } from "./helpers/infested-shadow-board.mjs";

beforeEach(() => { setShadowTable(TABLE); vi.spyOn(console, "info"); vi.spyOn(console, "warn"); });
afterEach(() => { setShadowTable(null); vi.restoreAllMocks(); });

function live({ sceneWidth, sceneHeight, target = [6, 4] } = {}) {
  const b = makeBoard({ foes: { host: [5, 4], target }, otari: [2, 4] });
  // the live scene: real Collections are arrays here; walls and regions empty; width/height as the live scene reports them
  b.combat.scene = { grid: { size: 100, distance: 5 }, width: sceneWidth, height: sceneHeight, walls: { contents: [] }, regions: Object.assign([], { contents: [] }), tokens: Object.assign([], { contents: [] }) }; // a Collection has filter and contents
  b.core.pf2eDistanceFeet = pf2eDistanceFeet;
  b.core.placementDepsFor = (combat, user) => forcedMoveDepsFor(combat, user).reads;
  b.core.sceneTokens = () => [];
  b.core.combatantOpponents = () => [b.foes.host, b.foes.target];
  return b;
}
const pairs = (b) => infestedShadowPairs(b.combat, b.user, shadowEntryFor(b.item, TABLE), b.core).map((p) => [p.host.id, p.target.id, p.cell.gx, p.cell.gy]);

describe("the pair search through the real reads", () => {
  it("a target adjacent to the host is a pair: host (5,4) 15 ft away, target (6,4), the first legal stand-in square beside the host within 5 ft of the target is (5,3)", () => {
    expect(pairs(live({ sceneWidth: 4000, sceneHeight: 3000 }))[0]).toEqual(["host", "target", 5, 3]); // the nearest host first (the target is also a legal host)
  });
  it("a scene with no usable dimensions (width/height unset) is unbounded, still a pair", () => {
    expect(pairs(live())[0]).toEqual(["host", "target", 5, 3]);
  });
  it("a target 10 ft from the host is NOT a pair, by the approved spec (the target must be within Otari's 5-ft reach of the host's own square; 576 live layout, #3743)", () => {
    expect(pairs(live({ sceneWidth: 4000, sceneHeight: 3000, target: [7, 4] }))).toEqual([]);
    const lines = console.info.mock.calls.map((c) => String(c.join(" "))).filter((l) => l.includes("#3743 trace nopair"));
    expect(lines.join("\n")).toMatch(/no other foe within 5 ft of it \(others: target=10 ft\)/);
  });
});
