// #3955: corridor rubble Regions wired into scene generation, and chasm outline walls (movement stops, sight does not).
// Fixtures are live-shaped: embedded creation returns document-like objects with ids, wall data is checked against the
// Foundry 14 Wall schema keys (common/documents/wall.mjs), corridor input is REAL buildEdgeCorridor / planner output.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildChasmWallData } from "../scripts/encounter-maps.mjs";
import { createCorridorTerrain, createRoomTerrain, corridorRubbleInputs } from "../scripts/room-terrain-regions.mjs";
import { planRoomTerrain, planCorridorRubble, doorFaceCells } from "../scripts/room-terrain.mjs";
import { buildEdgeCorridor, roomRect, doorSlotsForFace } from "../scripts/dungeon-layout.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

const MODULE = "pf2e-dungeon-crawl";
// Foundry 14 BaseWall.defineSchema keys (common/documents/wall.mjs, schemaVersion 14.353)
const V14_WALL_KEYS = ["_id", "c", "levels", "light", "move", "sight", "sound", "dir", "door", "ds", "doorSound", "threshold", "animation", "flags"];
const ok = { [`${MODULE}.terrain`]: class {} };
afterEach(() => { vi.restoreAllMocks(); delete globalThis.CONST; });

/** A live-shaped scene: embedded creation returns documents with ids; `walls` holds created Wall documents. */
function liveScene({ walls = [], failWall = false, failDelete = false, failRegion = false } = {}) {
  let n = 0;
  const scene = {
    walls: [...walls],
    createEmbeddedDocuments: vi.fn(async (type, data) => {
      if (type === "Region" && failRegion) throw new Error("region boom");
      if (type === "Wall" && failWall) throw new Error("wall boom");
      const docs = data.map((d) => ({ ...d, id: `${type}${++n}`, _id: `${type}${n}` }));
      if (type === "Wall") scene.walls.push(...docs);
      return docs;
    }),
    deleteEmbeddedDocuments: vi.fn(async (type, ids) => {
      if (failDelete) throw new Error("delete boom");
      if (type === "Wall") scene.walls = scene.walls.filter((w) => !ids.includes(w.id));
      return ids;
    }),
  };
  return scene;
}
const wallDoc = (id, roomId) => ({ id, flags: { [MODULE]: { generatedTerrainWall: { roomId, zoneIndex: 0 } } } });
const sorted = (walls) => walls.map((w) => w.c.join(",")).sort();

describe("buildChasmWallData", () => {
  const rect = (x, y, w, h) => Array.from({ length: w * h }, (_, i) => [x + (i % w), y + Math.floor(i / w)]);
  it("a rectangular chasm is four merged walls: move NORMAL, sight/light/sound NONE, door NONE, closed", () => {
    const walls = buildChasmWallData({ kind: "chasm", cells: rect(2, 3, 3, 2) }, { gridSize: 100, moduleId: MODULE, roomId: "room-4", zoneIndex: 1 });
    expect(sorted(walls)).toEqual(["200,300,200,500", "200,300,500,300", "200,500,500,500", "500,300,500,500"].sort());
    for (const w of walls) {
      expect(w).toMatchObject({ move: 20, sight: 0, light: 0, sound: 0, door: 0, ds: 0 });
      expect(w.flags[MODULE].generatedTerrainWall).toEqual({ roomId: "room-4", zoneIndex: 1 });
    }
  });
  it("every key is a Foundry 14 wall schema key and coordinates are integers", () => {
    for (const w of buildChasmWallData({ cells: rect(0, 0, 2, 2) }, { gridSize: 100 })) {
      expect(Object.keys(w).every((k) => V14_WALL_KEYS.includes(k))).toBe(true);
      expect(w.c).toHaveLength(4);
      expect(w.c.every(Number.isInteger)).toBe(true);
    }
  });
  it("reads CONST at call time (EDGE_SENSE_TYPES / WALL_MOVEMENT_TYPES), falling back to 20/0 without it", () => {
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NORMAL: 77 }, EDGE_SENSE_TYPES: { NONE: 5 }, WALL_DOOR_TYPES: { NONE: 6 }, WALL_DOOR_STATES: { CLOSED: 7 } };
    expect(buildChasmWallData({ cells: [[0, 0]] })[0]).toMatchObject({ move: 77, sight: 5, light: 5, sound: 5, door: 6, ds: 7 });
  });
  it("an L-shaped chasm yields its six merged edges", () => {
    // X.   cells (0,0) (0,1) (1,1)
    // XX
    const walls = buildChasmWallData({ cells: [[0, 0], [0, 1], [1, 1]] }, { gridSize: 100 });
    expect(sorted(walls)).toEqual(["0,0,0,200", "0,0,100,0", "0,200,200,200", "100,0,100,100", "100,100,200,100", "200,100,200,200"].sort());
  });
  it("a chasm with a hole outlines the hole too (outer four + inner four)", () => {
    const cells = rect(0, 0, 3, 3).filter(([x, y]) => !(x === 1 && y === 1));
    const walls = buildChasmWallData({ cells }, { gridSize: 100 });
    expect(walls).toHaveLength(8);
    expect(sorted(walls)).toEqual(expect.arrayContaining(["100,100,200,100", "100,200,200,200", "100,100,100,200", "200,100,200,200"]));
  });
  it("accepts {gx, gy} cells and yields none for an empty zone", () => {
    expect(buildChasmWallData({ cells: [{ gx: 1, gy: 1 }] }, { gridSize: 10 })).toHaveLength(4);
    expect(buildChasmWallData({ cells: [] })).toEqual([]);
    expect(buildChasmWallData(undefined)).toEqual([]);
  });
});

// a (seed, roomId) whose plan carries a chasm, plus one with rubble only
const rect = { gx: 300, gy: 40, gw: 12, gh: 12 };
const args = (over = {}) => ({ enabled: true, seed: "s1", roomId: "room-3", kind: "combat", theme: "beast", rect, faces: ["north"], gridSize: 100, registeredTypes: ok, ...over });
const planOf = (a) => planRoomTerrain({ ...a, doors: doorFaceCells(a.rect, a.faces) });
function findRoom(pred, max = 800) {
  for (let i = 0; i < max; i++) {
    const a = args({ roomId: `room-${i}` });
    if (pred(planOf(a))) return a;
  }
  throw new Error("no room found");
}
const hasChasm = (p) => p.zones.some((z) => z.kind === "chasm");
const rubbleOnly = (p) => p.zones.length > 0 && p.zones.every((z) => z.kind === "rubble");

describe("createRoomTerrain: chasm outline walls", () => {
  it("creates the chasm's walls in one Wall call in the same pass as its Regions", async () => {
    const a = findRoom(hasChasm);
    const s = liveScene();
    const count = await createRoomTerrain(s, a);
    expect(count).toBe(planOf(a).zones.length);
    const types = s.createEmbeddedDocuments.mock.calls.map((c) => c[0]);
    expect(types).toEqual(["Region", "Wall"]);
    const walls = s.createEmbeddedDocuments.mock.calls[1][1];
    expect(walls.length).toBeGreaterThanOrEqual(4);
    const chasmIndex = planOf(a).zones.findIndex((z) => z.kind === "chasm");
    for (const w of walls) {
      expect(Object.keys(w).every((k) => V14_WALL_KEYS.includes(k))).toBe(true);
      expect(w).toMatchObject({ move: 20, sight: 0 });
      expect(w.flags[MODULE].generatedTerrainWall).toEqual({ roomId: a.roomId, zoneIndex: chasmIndex });
    }
  });
  it("a plan with only rubble (or water/stone) gets no walls", async () => {
    const a = findRoom(rubbleOnly);
    const s = liveScene();
    await createRoomTerrain(s, a);
    expect(s.createEmbeddedDocuments.mock.calls.map((c) => c[0])).toEqual(["Region"]);
    const b = findRoom((p) => !hasChasm(p) && p.zones.some((z) => z.kind === "stone" || z.kind === "water"));
    const t = liveScene();
    await createRoomTerrain(t, b);
    expect(t.createEmbeddedDocuments.mock.calls.map((c) => c[0])).not.toContain("Wall");
  });
  it("a re-run deletes the room's old chasm walls first, so walls are never doubled; other rooms' walls stay", async () => {
    const a = findRoom(hasChasm);
    const s = liveScene();
    await createRoomTerrain(s, a);
    const first = s.walls.length;
    s.walls.push(wallDoc("other", "room-other"));
    await createRoomTerrain(s, a);
    expect(s.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, ids] = s.deleteEmbeddedDocuments.mock.calls[0];
    expect(type).toBe("Wall");
    expect(ids).not.toContain("other");
    expect(ids).toHaveLength(first);
    expect(s.walls.filter((w) => w.flags[MODULE].generatedTerrainWall.roomId === a.roomId)).toHaveLength(first);
    expect(s.walls.some((w) => w.id === "other")).toBe(true);
    // the delete happened before the second create
    const order = [...s.deleteEmbeddedDocuments.mock.invocationCallOrder, ...s.createEmbeddedDocuments.mock.invocationCallOrder];
    expect(s.deleteEmbeddedDocuments.mock.invocationCallOrder[0]).toBeLessThan(s.createEmbeddedDocuments.mock.invocationCallOrder.at(-1));
    expect(order.length).toBeGreaterThan(0);
  });
  it("each wall carries the index of its own chasm zone (the second zone is index 1)", async () => {
    const a = findRoom((p) => p.zones.length > 1 && p.zones[0].kind !== "chasm" && p.zones.some((z) => z.kind === "chasm"));
    const s = liveScene();
    await createRoomTerrain(s, a);
    const idx = planOf(a).zones.findIndex((z) => z.kind === "chasm");
    expect(idx).toBeGreaterThan(0);
    expect(s.walls.every((w) => w.flags[MODULE].generatedTerrainWall.zoneIndex === idx)).toBe(true);
  });
  it("no old walls means no delete call", async () => {
    const s = liveScene();
    await createRoomTerrain(s, findRoom(hasChasm));
    expect(s.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a wall-creation failure still returns the Region count and logs; never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = findRoom(hasChasm);
    const s = liveScene({ failWall: true });
    expect(await createRoomTerrain(s, a)).toBe(planOf(a).zones.length);
    expect(err).toHaveBeenCalled();
  });
  it("a failing delete never throws and still returns the Region count", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = findRoom(hasChasm);
    const s = liveScene({ walls: [wallDoc("old", a.roomId)], failDelete: true });
    expect(await createRoomTerrain(s, a)).toBe(planOf(a).zones.length);
    expect(err).toHaveBeenCalled();
  });
  it("a failing Region create leaves the walls uncreated and returns 0", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = liveScene({ failRegion: true });
    expect(await createRoomTerrain(s, findRoom(hasChasm))).toBe(0);
    expect(s.createEmbeddedDocuments.mock.calls.map((c) => c[0])).toEqual(["Region"]);
  });
  it("disabled or an unregistered behavior creates no walls", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = findRoom(hasChasm);
    const s = liveScene();
    await createRoomTerrain(s, { ...a, enabled: false });
    await createRoomTerrain(s, { ...a, registeredTypes: {} });
    expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a scene without a walls collection (the older fake shape) still works", async () => {
    const s = { createEmbeddedDocuments: vi.fn(async (_t, d) => d) };
    expect(await createRoomTerrain(s, findRoom(hasChasm))).toBeGreaterThan(0);
  });
  it("no chasm outline wall touches a door cell, over many seeds and every face combination", async () => {
    let checked = 0;
    for (const faces of [["north"], ["north", "south"], ["east", "west"], ["north", "east", "south", "west"]]) {
      for (let i = 0; i < 250; i++) {
        const a = args({ roomId: `d${i}`, seed: `seed-${i % 7}`, faces });
        const plan = planOf(a);
        if (!hasChasm(plan)) continue;
        const s = liveScene();
        await createRoomTerrain(s, a);
        const walls = s.walls;
        expect(walls.length).toBeGreaterThan(0);
        for (const d of doorFaceCells(a.rect, a.faces)) {
          const [x0, y0, x1, y1] = [d.gx * 100, d.gy * 100, (d.gx + 1) * 100, (d.gy + 1) * 100];
          for (const w of walls) {
            const [ax, ay, bx, by] = w.c;
            const touches = Math.max(ax, bx) >= x0 && Math.min(ax, bx) <= x1 && Math.max(ay, by) >= y0 && Math.min(ay, by) <= y1;
            expect(touches).toBe(false);
          }
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

// ---- corridor rubble: REAL buildEdgeCorridor output
function realEdge(seed, fromPos, toPos) {
  const from = roomRect(seed, "a", fromPos[0], fromPos[1]);
  const to = roomRect(seed, "b", toPos[0], toPos[1]);
  const slot = doorSlotsForFace(to, 1, "north")[0];
  return buildEdgeCorridor(seed, "a", "b", from, to, { rank: fromPos[0], col: fromPos[1] }, { rank: toPos[0], col: toPos[1] }, "south", slot, {});
}
const cellsOfRun = ({ x1, y1, x2, y2 }) => {
  const out = [];
  for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) out.push(`${x},${y}`);
  return out;
};
const cellsOfRegion = (region, gridSize = 100) => region.shapes.flatMap((sh) => {
  const out = [];
  for (let x = sh.x / gridSize; x < (sh.x + sh.width) / gridSize; x++) for (let y = sh.y / gridSize; y < (sh.y + sh.height) / gridSize; y++) out.push(`${x},${y}`);
  return out;
});
const cc = (corridor) => corridorRubbleInputs(corridor);

describe("corridorRubbleInputs (real buildEdgeCorridor output)", () => {
  it("turns { gx, gy, gw, gh } segments into whole-cell inclusive runs planCorridorRubble accepts", () => {
    const edge = realEdge("alpha", [0, 0], [1, 0]);
    const { segments } = cc(edge);
    expect(edge.corridorSegments[0]).toMatchObject({ gw: 1, gh: 7 });
    expect(segments[0]).toEqual({ x1: edge.corridorSegments[0].gx, y1: edge.corridorSegments[0].gy, x2: edge.corridorSegments[0].gx, y2: edge.corridorSegments[0].gy + 6 });
  });
  it("floors fractional anchors like corridorTilesForSegments", () => {
    const { segments } = corridorRubbleInputs({ corridorSegments: [{ gx: 3.5, gy: 2.25, gw: 6, gh: 1 }] });
    expect(segments).toEqual([{ x1: 3, y1: 2, x2: 8, y2: 2 }]);
  });
  it("a square segment is vertical (gh >= gw) and a fractional length covers every cell its tiles do (ceil)", () => {
    expect(corridorRubbleInputs({ corridorSegments: [{ gx: 2, gy: 2, gw: 6, gh: 6 }] }).segments).toEqual([{ x1: 2, y1: 2, x2: 2, y2: 7 }]);
    expect(corridorRubbleInputs({ corridorSegments: [{ gx: 2, gy: 2, gw: 5.5, gh: 1 }] }).segments).toEqual([{ x1: 2, y1: 2, x2: 7, y2: 2 }]);
  });
  it("a vertical door wall lists the cell each side of it", () => {
    const { doors } = corridorRubbleInputs({ doorWall: { x1: 5, y1: 3, x2: 5, y2: 4 } });
    expect(doors).toEqual([{ gx: 4, gy: 3 }, { gx: 5, gy: 3 }]);
  });
  it("lists the door cells either side of both door walls and every transit crossing cell", () => {
    const edge = realEdge("alpha", [0, 0], [4, 0]);
    expect(edge.transitCells.length).toBeGreaterThan(0);
    const { doors, transit } = cc(edge);
    const keys = new Set(doors.map((d) => `${d.gx},${d.gy}`));
    expect(keys.has(`${edge.doorWall.x1},${edge.doorWall.y1}`)).toBe(true);
    expect(keys.has(`${edge.doorWall.x1},${edge.doorWall.y1 - 1}`)).toBe(true);
    expect(keys.has(`${edge.revealDoorWall.x1},${edge.revealDoorWall.y1}`)).toBe(true);
    expect(transit.length).toBeGreaterThan(0);
  });
  it("tolerates a missing door wall or segment list", () => {
    expect(corridorRubbleInputs({})).toEqual({ segments: [], doors: [], transit: [] });
  });
});

describe("createCorridorTerrain", () => {
  const cases = [];
  for (const seed of ["alpha", "beta", "gamma"]) for (const to of [[1, 0], [1, 1], [1, 2], [2, 0], [4, 0]]) cases.push({ seed, to });
  async function runAll(over = {}) {
    const results = [];
    for (const { seed, to } of cases) {
      const edge = realEdge(seed, [0, 0], to);
      for (let i = 0; i < 40; i++) {
        const s = liveScene();
        const edgeId = `a->b${i}`;
        const input = { enabled: true, seed: `${seed}-${i}`, edgeId, gridSize: 100, registeredTypes: ok, ...cc(edge), ...over };
        const n = await createCorridorTerrain(s, input);
        results.push({ s, n, input, edge });
      }
    }
    return results;
  }
  it("creates at most one Region per edge, in ONE call, never on a door or transit cell, and matches the planner", async () => {
    const results = await runAll();
    const made = results.filter((r) => r.n > 0);
    expect(made.length).toBeGreaterThan(5);
    for (const { s, n, input } of results) {
      expect(n).toBeLessThanOrEqual(1);
      expect(s.createEmbeddedDocuments.mock.calls.length).toBe(n);
      if (!n) continue;
      const [type, [region]] = s.createEmbeddedDocuments.mock.calls[0];
      expect(type).toBe("Region");
      expect(region.behaviors[0].type).toBe(`${MODULE}.terrain`);
      expect(region.behaviors[0].system).toEqual({ kind: "rubble" });
      expect(region.flags[MODULE].generatedTerrain).toEqual({ roomId: input.edgeId, index: 0 });
      const plan = planCorridorRubble(input);
      expect(cellsOfRegion(region).sort()).toEqual(plan.zones[0].cells.map(([x, y]) => `${x},${y}`).sort());
      const avoid = new Set([...input.doors, ...input.transit].map((c) => `${c.gx},${c.gy}`));
      expect(cellsOfRegion(region).some((c) => avoid.has(c))).toBe(false);
      const onRun = new Set(input.segments.flatMap(cellsOfRun));
      expect(cellsOfRegion(region).every((c) => onRun.has(c))).toBe(true);
      expect(s.walls).toHaveLength(0);
    }
  });
  it("enabled false (no terrainVersion, or setting off) creates nothing", async () => {
    for (const { s, n } of await runAll({ enabled: false })) {
      expect(n).toBe(0);
      expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("a corridor with no straight run of 5+ cells gets nothing", async () => {
    const segments = [{ x1: 0, y1: 0, x2: 3, y2: 0 }];
    for (let i = 0; i < 200; i++) {
      const s = liveScene();
      expect(await createCorridorTerrain(s, { enabled: true, seed: `x${i}`, edgeId: `e${i}`, segments, doors: [], transit: [], registeredTypes: ok })).toBe(0);
      expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
    expect(await createCorridorTerrain(liveScene(), { enabled: true, seed: "s", edgeId: "e" })).toBe(0);
  });
  it("skips and logs when the Terrain behavior is not registered", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const edge = realEdge("alpha", [0, 0], [1, 0]);
    let logged = false;
    for (let i = 0; i < 80 && !logged; i++) {
      const s = liveScene();
      await createCorridorTerrain(s, { enabled: true, seed: `u${i}`, edgeId: `e${i}`, registeredTypes: {}, ...cc(edge) });
      expect(s.createEmbeddedDocuments).not.toHaveBeenCalled();
      logged = err.mock.calls.some((c) => String(c[0]).includes("not registered"));
    }
    expect(logged).toBe(true);
  });
  it("a throwing scene never throws; returns 0 and logs", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    let attempted = 0;
    const edge = realEdge("alpha", [0, 0], [1, 0]);
    for (let i = 0; i < 80; i++) {
      const s = liveScene({ failRegion: true });
      expect(await createCorridorTerrain(s, { enabled: true, seed: `t${i}`, edgeId: `e${i}`, registeredTypes: ok, ...cc(edge) })).toBe(0);
      attempted += s.createEmbeddedDocuments.mock.calls.length;
    }
    expect(attempted).toBeGreaterThan(0);
    expect(err).toHaveBeenCalled();
  });
});

describe("wiring pins", () => {
  const read = (f) => readScriptText(new URL(`../${f}`, import.meta.url), "utf8");
  it("dungeon-scene.mjs creates corridor rubble once per edge right after the edge id, under the room call's own gate", () => {
    const s = read("scripts/dungeon-scene.mjs");
    expect(s).toMatch(/await createCorridorTerrain\(scene, \{\s*enabled: \(state\.terrainVersion \?\? 0\) >= 1 && [^\n]*"generateTerrainRegions"\) !== false,/);
    expect(s).toMatch(/seed: state\.seed, edgeId, gridSize: GRID_SIZE,/);
    expect(s).toMatch(/\.\.\.corridorRubbleInputs\(\{ corridorSegments, transitCells, doorWall, revealDoorWall \}\)/);
    expect(s.match(/await createCorridorTerrain\(/g)).toHaveLength(1);
    expect(s.indexOf("await createCorridorTerrain(")).toBeGreaterThan(s.indexOf("buildEdgeCorridor(state.seed"));
  });
  it("dungeon-combat.mjs is untouched by this feature", () => {
    expect(read("scripts/dungeon-combat.mjs")).not.toMatch(/createCorridorTerrain|buildChasmWallData/);
  });
});
