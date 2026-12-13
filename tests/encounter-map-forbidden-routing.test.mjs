import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { strideByPosture } from "../scripts/dungeon-combat.mjs";
import { parseCatalogueWithProblems, buildForbiddenRegionData } from "../scripts/encounter-maps.mjs";
import { G, installGlobals, makeCombatant, makeCombat } from "./helpers/feat-execution-fixture.mjs";

// #1928: an authored forbidden zone on an encounter map reaches the AI. catalogue entry -> parseCatalogue ->
// buildForbiddenRegionData -> a Region in the live shape (testPoint over its pixel shape, Terrain behavior) -> the real
// strideByPosture / terrainAt, so the zone the author wrote is the zone the AI avoids.

/** Even-odd point-in-polygon over a flat [x1, y1, x2, y2, ...] array, as the Region shape stores it. */
function inPolygon(flat, x, y) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A Region as Foundry hands it to terrainAt: behaviors a collection, testPoint over the created pixel rectangle. */
function regionFrom(data, i) {
  const s = data.shapes[0];
  return {
    id: `zone${i}`,
    behaviors: { contents: data.behaviors.map((b) => ({ ...b, disabled: false })) },
    getFlag: () => undefined,
    testPoint: ({ x, y }) => (s.type === "rectangle" ? x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height : inPolygon(s.points, x, y)),
  };
}

/** The map as the data loader gives it, then its Regions at the fixture's grid size. */
function regionsFor(zones) {
  const { maps, problems } = parseCatalogueWithProblems([{ id: "m", label: "Test Map", file: "maps/m.webp", environments: ["forest"], forbiddenZones: zones }]);
  expect(problems).toEqual([]);
  return buildForbiddenRegionData(maps[0], { gridSize: G }).map(regionFrom);
}

function setup(regions, { goblinAt = 10 } = {}) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, speed: 60 });
  mover.actor.system.movement.speeds.land = { value: 60 };
  const gob = makeCombatant({ id: "gob", gx: goblinAt, gy: 1, disposition: 1 });
  const combat = makeCombat(mover, [gob], { picks: [], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, gob];
  combat.scene.regions = regions;
  return { mover, combat, gob };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
});

const approach = (s) => strideByPosture(s.combat, s.mover, "approach", s.gob);

describe("an encounter map's forbidden zone steers the AI (#1928)", () => {
  it("routes through the gap of a zone wall and never ends inside the zone", async () => {
    // A wall on column 5 from row -50 to row 0 and from row 2 down: a one-cell gap on row 1 (the mover's row).
    const s = setup(regionsFor([{ x: 5, y: 0, w: 1, h: 1 }, { x: 5, y: 2, w: 1, h: 14 }]));
    expect(await approach(s)).toBe("moved");
    expect(s.mover.token.x).toBe(9 * G);
  });
  it("a zone that closes the corridor completely blocks the approach and the mover does not move", async () => {
    const s = setup(regionsFor([{ x: 5, y: 0, w: 1, h: 16 }]));
    expect(await approach(s)).toBe("blocked-by-forbidden-zone");
    expect(s.mover.token.x).toBe(0);
  });
  it("a polygon zone blocks the way too", async () => {
    // A tall quadrilateral across columns 4 to 6.
    const s = setup(regionsFor([{ points: [[4, 0], [6, 0], [6, 16], [4, 16]] }]));
    expect(await approach(s)).toBe("blocked-by-forbidden-zone");
  });
  it("the same map with no zone is unaffected", async () => {
    const s = setup(regionsFor(undefined));
    expect(await approach(s)).toBe("moved");
  });
  it("every shipped map parses with no problems and keeps every authored zone (#2414: zones now ship)", () => {
    const json = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8"));
    const { maps, problems } = parseCatalogueWithProblems(json.maps);
    expect(problems).toEqual([]);
    expect(maps).toHaveLength(json.maps.length);
    for (const m of maps) expect(m.forbiddenZones, m.id).toHaveLength((json.maps.find((x) => x.id === m.id).forbiddenZones ?? []).length);
  });
});
