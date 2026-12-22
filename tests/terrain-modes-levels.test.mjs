import { describe, it, expect } from "vitest";
import { buildCellCost } from "../scripts/terrain-modes.mjs";
import { buildZoneRegionData } from "../scripts/prose-zones.mjs";

function ctx(zones, difficulty = 0) {
  return { at: () => ({ kinds: new Set(zones.map((z) => z.kind)), zones, difficulty }) };
}
const cell = { gx: 0, gy: 0 };
const zone = { kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" };
const plain = {};
// #3694: the LIVE prepared shape: movement.speeds.<type>.value (pf2e deletes the prepared attributes.speed).
const swimmer = { system: { movement: { speeds: { land: { value: 25 }, swim: { value: 25 } } } } };
const oldShapeOnly = { system: { attributes: { speed: { value: 25, otherSpeeds: [{ type: "swim", value: 25 }] } } } };
const ignoresAll = { system: { movement: { terrain: { difficult: { ignored: [{ environment: "all", feature: "all" }] }, greater: { ignored: [] } } } } };
const costFor = (z, mode, actor = plain) => buildCellCost(ctx([z]), mode, actor, 0)(cell);

describe("zone terrain levels / exemptIfSpeed (#1762)", () => {
  it("costs each mode by its own level; a mode with no entry pays nothing", () => {
    expect(costFor(zone, "fly")).toBe(3);
    expect(costFor(zone, "land")).toBe(2);
    expect(costFor(zone, "climb")).toBe(2);
    expect(costFor(zone, "burrow")).toBe(1);
  });
  it("exemptIfSpeed swim: an actor with a real swim Speed pays 1", () => {
    expect(costFor(zone, "land", swimmer)).toBe(1);
    expect(costFor(zone, "fly", swimmer)).toBe(1);
  });
  it("exemptIfSpeed swim does not exempt a creature with no swim Speed, no movement at all, or only the old attributes.speed shape (#3694)", () => {
    const walkerOnly = { system: { movement: { speeds: { land: { value: 25 }, fly: { value: 40 } } } } };
    for (const a of [walkerOnly, plain, oldShapeOnly]) {
      expect(costFor(zone, "land", a)).toBe(2);
      expect(costFor(zone, "fly", a)).toBe(3);
    }
    expect(costFor(zone, "fly", { system: { movement: { speeds: { swim: { value: 0 } } } } })).toBe(3);
  });
  it("exemptIfSpeed land exempts by speed.value", () => {
    const walker = { system: { movement: { speeds: { land: { value: 25 } } } } };
    expect(costFor({ ...zone, exemptIfSpeed: "land" }, "land", walker)).toBe(1);
  });
  it("an actor that ignores difficult terrain pays per difficultExtra", () => {
    expect(costFor(zone, "land", ignoresAll)).toBe(1);
    expect(costFor(zone, "fly", ignoresAll)).toBe(2);
  });
  it("levels cost applies even where the mode ignores generic difficult terrain (fly)", () => {
    expect(buildCellCost(ctx([zone]), "fly", plain, 0)(cell)).toBe(3);
  });
  it("existing zone shapes cost exactly what they did", () => {
    const snap = (zones, difficulty) => ["land", "fly", "swim", "burrow", "climb"].map((m) => buildCellCost(ctx(zones, difficulty), m, plain, 0)(cell));
    expect(snap([{ kind: "rubble" }], 0)).toEqual([2, 1, Infinity, 1, 2]);
    expect(snap([{ kind: "uneven", balanceDC: 18 }], 0)).toEqual([2, 1, Infinity, 1, 2]);
    expect(snap([{ kind: "rubble", appliesToModes: ["fly"] }], 0)).toEqual([1, 2, Infinity, 1, 1]);
    expect(snap([{ kind: "water" }], 1)).toEqual([Infinity, 1, 1, 1, Infinity]);
  });
  it("buildZoneRegionData passes levels and exemptIfSpeed through the terrain behavior and zone flag", () => {
    const data = buildZoneRegionData({
      name: "Z", shape: "emanation", distanceFeet: 60, center: { x: 0, y: 0 }, itemKey: "k", sourceTokenId: "t",
      terrain: { kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" },
    });
    expect(data.behaviors[0].system).toEqual({ kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" });
    expect(data.flags["pf2e-dungeon-crawl"].zone.terrain.exemptIfSpeed).toBe("swim");
  });
});
