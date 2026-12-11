import { describe, it, expect } from "vitest";
import { buildCellCost } from "../scripts/terrain-modes.mjs";
import { buildZoneRegionData } from "../scripts/prose-zones.mjs";

// #1702: a zone with enemyOnlyOfTokenId is difficult terrain only to enemies of that token.

function ctx(zones, difficulty = 0) {
  return { at: () => ({ kinds: new Set(zones.map((z) => z.kind)), zones, difficulty }) };
}
const cell = { gx: 0, gy: 0 };
const tendrils = { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnlyOfTokenId: "akata" };
const plain = {};
// isEnemyOf(sourceTokenId): whether the mover (here, by id) is an enemy of the zone's source token.
const enemiesOfAkata = (moverId) => (sourceId) => sourceId === "akata" && moverId !== "akata" && moverId !== "ally";
const costFor = (zone, mode, opts = {}) => buildCellCost(ctx([zone]), mode, plain, 0, opts)(cell);

describe("enemy-only terrain zones (#1702)", () => {
  it("an enemy pays extra for a land or climbing move", () => {
    expect(costFor(tendrils, "land", { tokenId: "pc", isEnemyOf: enemiesOfAkata("pc") })).toBe(2);
    expect(costFor(tendrils, "climb", { tokenId: "pc", isEnemyOf: enemiesOfAkata("pc") })).toBe(2);
  });
  it("an ally of the source and the source itself pay nothing", () => {
    expect(costFor(tendrils, "land", { tokenId: "ally", isEnemyOf: enemiesOfAkata("ally") })).toBe(1);
    expect(costFor(tendrils, "land", { tokenId: "akata", isEnemyOf: enemiesOfAkata("akata") })).toBe(1);
  });
  it("a flyer, swimmer or burrower pays nothing (levels list only land and climb)", () => {
    for (const mode of ["fly", "burrow"]) expect(costFor(tendrils, mode, { tokenId: "pc", isEnemyOf: enemiesOfAkata("pc") })).toBe(1);
  });
  it("without isEnemyOf the zone applies to everyone (never silently exempts)", () => {
    expect(costFor(tendrils, "land", { tokenId: "ally" })).toBe(2);
    expect(costFor(tendrils, "land", { tokenId: "akata" })).toBe(2);
  });
  it("a zone without the field is unchanged even when isEnemyOf is supplied", () => {
    const isEnemyOf = () => false;
    const snap = (zones, difficulty) => ["land", "fly", "swim", "burrow", "climb"].map((m) => buildCellCost(ctx(zones, difficulty), m, plain, 0, { tokenId: "pc", isEnemyOf })(cell));
    expect(snap([{ kind: "rubble" }], 0)).toEqual([2, 1, Infinity, 1, 2]);
    expect(snap([{ kind: "rubble", appliesToModes: ["fly"] }], 0)).toEqual([1, 2, Infinity, 1, 1]);
    expect(snap([{ kind: "rubble", levels: { land: 1 } }], 0)).toEqual([2, 1, Infinity, 1, 1]);
  });
  it("buildZoneRegionData stores enemyOnlyOfTokenId from enemyOnly and the source token", () => {
    const data = buildZoneRegionData({
      name: "Z", shape: "emanation", distanceFeet: 15, center: { x: 0, y: 0 }, itemKey: "k", sourceTokenId: "akata",
      terrain: { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnly: true },
    });
    expect(data.behaviors[0].system).toEqual({ kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnlyOfTokenId: "akata" });
    expect(data.flags["pf2e-dungeon-crawl"].zone.terrain.enemyOnlyOfTokenId).toBe("akata");
  });
  it("enemyOnly without a source token stores no field", () => {
    const data = buildZoneRegionData({ name: "Z", shape: "emanation", distanceFeet: 15, center: { x: 0, y: 0 }, itemKey: "k", terrain: { kind: "rubble", enemyOnly: true } });
    expect(data.behaviors[0].system).toEqual({ kind: "rubble" });
  });
});
