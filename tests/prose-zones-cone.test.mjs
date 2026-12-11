import { describe, it, expect } from "vitest";
import { conePolygonPx, bestConeFacing, pointInPolygon, buildZoneRegionData } from "../scripts/prose-zones.mjs";

// #1702: a 90-degree cone zone in front of a token. Screen coordinates (y grows downward); facing 0 = east.

const origin = { x: 500, y: 500 };
const GRID = { gridSize: 100, gridDistance: 5, tokenRadiusPx: 50 };
const cone = (facingRad) => conePolygonPx({ origin, facingRad, lengthFeet: 15, ...GRID });
const at = (dx, dy) => ({ x: origin.x + dx, y: origin.y + dy });

describe("conePolygonPx (#1702)", () => {
  it("covers points in front within the length from the token's edge, east", () => {
    const poly = cone(0);
    expect(pointInPolygon(at(150, 0), poly)).toBe(true); // 1.5 squares ahead
    expect(pointInPolygon(at(300, 0), poly)).toBe(true); // 3 squares ahead
    expect(pointInPolygon(at(150, 190), poly)).toBe(false); // outside the 45-degree edge
  });
  it("excludes points behind and beyond", () => {
    const poly = cone(0);
    expect(pointInPolygon(at(-150, 0), poly)).toBe(false);
    expect(pointInPolygon(at(0, 150), poly)).toBe(false);
    expect(pointInPolygon(at(400, 0), poly)).toBe(false); // beyond 15 ft + token radius
  });
  it("faces south and diagonal directions", () => {
    expect(pointInPolygon(at(0, 250), cone(Math.PI / 2))).toBe(true);
    expect(pointInPolygon(at(0, -250), cone(Math.PI / 2))).toBe(false);
    expect(pointInPolygon(at(150, 150), cone(Math.PI / 4))).toBe(true);
    expect(pointInPolygon(at(-150, -150), cone(Math.PI / 4))).toBe(false);
  });
  it("returns pixel points with the origin first", () => {
    const poly = cone(0);
    expect(poly[0]).toEqual(origin);
    expect(poly.length).toBeGreaterThan(4);
  });
});

describe("pointInPolygon (#1702)", () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  it("inside, outside, and on the edge or a vertex", () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 11, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: 10, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 0, y: 0 }, square)).toBe(true);
  });
  it("an empty or degenerate polygon contains nothing", () => {
    expect(pointInPolygon({ x: 0, y: 0 }, [])).toBe(false);
    expect(pointInPolygon({ x: 0, y: 0 }, [{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(false);
  });
});

describe("bestConeFacing (#1702)", () => {
  const facing = (points) => bestConeFacing(origin, points, 15, GRID);
  it("picks the direction covering the most opponents", () => {
    expect(facing([at(150, 30), at(200, 40), at(0, -150)])).toBe(0);
    expect(facing([at(30, 150), at(-30, 170), at(150, -30)])).toBe(Math.PI / 2);
  });
  it("breaks a tie toward the closest opponent", () => {
    expect(facing([at(-250, 20), at(20, 130)])).toBe(Math.PI / 2);
    expect(facing([at(-130, 20), at(20, 250)])).toBe(Math.PI);
  });
  it("is deterministic for the same input and returns one of the eight directions", () => {
    const pts = [at(120, 120), at(-120, -120)];
    expect(facing(pts)).toBe(facing(pts));
    const f = facing(pts);
    expect(Number.isInteger(Math.round((f / (Math.PI / 4)) * 1e6) / 1e6)).toBe(true);
  });
  it("with no opponents faces east", () => {
    expect(facing([])).toBe(0);
  });
});

describe("buildZoneRegionData cone (#1702)", () => {
  it("yields a polygon shape and the enemy-only field in the terrain flag", () => {
    const data = buildZoneRegionData({
      name: "Grasping Tendrils", shape: "cone", facingRad: 0, distanceFeet: 15, center: origin, itemKey: "k", sourceTokenId: "akata", tokenRadiusPx: 50,
      terrain: { kind: "rubble", levels: { land: 1, climb: 1 }, enemyOnly: true },
    });
    expect(data.shapes).toHaveLength(1);
    expect(data.shapes[0]).toMatchObject({ type: "polygon", hole: false });
    expect(data.shapes[0].points.length).toBe(2 * conePolygonPx({ origin, facingRad: 0, lengthFeet: 15, ...GRID }).length);
    expect(data.flags["pf2e-dungeon-crawl"].zone.terrain.enemyOnlyOfTokenId).toBe("akata");
  });
  it("circle shapes are unchanged", () => {
    const data = buildZoneRegionData({ name: "Z", shape: "burst", distanceFeet: 10, center: origin, itemKey: "k" });
    expect(data.shapes[0]).toEqual({ type: "circle", x: 500, y: 500, radius: 200, hole: false });
  });
});
