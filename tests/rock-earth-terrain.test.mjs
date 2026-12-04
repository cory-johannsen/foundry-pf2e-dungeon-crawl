import { describe, it, expect } from "vitest";
import { isAtopRockOrEarth } from "../scripts/rock-earth-terrain.mjs";
import { terrainRegion, GRID } from "./helpers/reaction-wiring-stubs.mjs";

// #1422: "atop rock or earth" for Crumble (design decision 2, option B):
// stone/rubble Region -> yes; no terrain kind at all -> yes (a dungeon floor);
// water/lava/chasm/other kind -> no; a mixed set with an ineligible kind -> no.

const token = { x: 3 * GRID, y: 3 * GRID, width: 1, height: 1, elevation: 0 };
const sceneWith = (...regions) => ({ grid: { size: GRID, distance: 5 }, regions });

describe("isAtopRockOrEarth", () => {
  it("a floor with no Region is eligible", () => {
    expect(isAtopRockOrEarth(sceneWith(), token)).toBe(true);
    expect(isAtopRockOrEarth({ grid: { size: GRID } }, token)).toBe(true);
  });
  it("stone and rubble are eligible", () => {
    expect(isAtopRockOrEarth(sceneWith(terrainRegion(["stone"])), token)).toBe(true);
    expect(isAtopRockOrEarth(sceneWith(terrainRegion(["rubble"])), token)).toBe(true);
  });
  it("a difficulty-only Region (no Terrain kind) is eligible", () => {
    const difficultOnly = terrainRegion([], { extra: [{ type: "environmentFeature", system: { terrain: { difficult: 1 } } }] });
    expect(isAtopRockOrEarth(sceneWith(difficultOnly), token)).toBe(true);
    const native = terrainRegion([], { extra: [{ type: "modifyMovementCost", system: { difficulties: { walk: 2 } } }] });
    expect(isAtopRockOrEarth(sceneWith(native), token)).toBe(true);
  });
  it("water, lava and chasm are ineligible", () => {
    for (const kind of ["water", "lava", "chasm"]) {
      expect(isAtopRockOrEarth(sceneWith(terrainRegion([kind])), token)).toBe(false);
    }
  });
  it("any other kind (climbable, ceiling, uneven) is ineligible", () => {
    for (const kind of ["climbable", "ceiling", "uneven"]) {
      expect(isAtopRockOrEarth(sceneWith(terrainRegion([kind])), token)).toBe(false);
    }
  });
  it("a mixed set containing an ineligible kind is ineligible", () => {
    expect(isAtopRockOrEarth(sceneWith(terrainRegion(["stone", "water"])), token)).toBe(false);
    expect(isAtopRockOrEarth(sceneWith(terrainRegion(["stone"]), terrainRegion(["lava"])), token)).toBe(false);
  });
  it("a Region that does not contain the token is ignored", () => {
    expect(isAtopRockOrEarth(sceneWith(terrainRegion(["water"], { x0: 10, y0: 10 })), token)).toBe(true);
  });
  it("tests the token centre and its elevation", () => {
    let seen = null;
    const region = {
      behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }],
      testPoint: (p) => {
        seen = p;
        return true;
      },
    };
    isAtopRockOrEarth(sceneWith(region), { ...token, width: 2, elevation: 5 });
    expect(seen).toEqual({ x: 3 * GRID + GRID, y: 3 * GRID + GRID / 2, elevation: 5 });
  });
  it("fails closed-open: an unreadable scene is treated as eligible-free floor, never throws", () => {
    expect(isAtopRockOrEarth(null, token)).toBe(true);
    expect(isAtopRockOrEarth(sceneWith(), null)).toBe(false);
  });
});
