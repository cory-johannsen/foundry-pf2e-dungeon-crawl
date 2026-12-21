import { describe, it, expect } from "vitest";
import { hazardAreaFor } from "../scripts/hazard-area.mjs";
import { roomRect } from "../scripts/dungeon-layout.mjs";
import { routineTargets, hazardTurn, validateRoutineTable } from "../scripts/hazard-turn.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #3251 capability A: the hazard's area is the module room its token stands in.
//
// What the module's own code shows (the live read-only check, Task 1 Step 1, was NOT run; UNVERIFIED LIVE):
//  - dungeon-scene.mjs (buildRoomAtGraphNode) writes ONE scene Tile per built room, flagged `flags.pf2e-dungeon-crawl.dungeonRoomBuilt = <roomId>`,
//    at x = gx*100, y = gy*100, width = gw*100, height = gh*100 (PIXELS, GRID_SIZE = 100) from `roomRect(seed, roomId, rank, col)`. That tile is the
//    room's rect on every generated dungeon scene; corridors and stubs are other tiles without that flag.
//  - A hazard token is a TokenDocument: x/y are PIXELS (top-left), width/height are GRID SQUARES (not pixels; the plan's table says pixels, it is wrong).
//    A creature's pixel footprint is width * scene.grid.size, so the centre is x + width * gridSize / 2.
//  - A scene that is not a generated dungeon has no `dungeonRoomBuilt` tile: hazardAreaFor returns null and the step stays a GM card.
const MODULE_ID = "pf2e-dungeon-crawl";
const G = 100;

// Live shape: the scene's tiles are a Collection (`.contents`), each tile a document with getFlag and pixel geometry.
const roomTile = (roomId, rect) => ({ id: `t-${roomId}`, x: rect.gx * G, y: rect.gy * G, width: rect.gw * G, height: rect.gh * G, getFlag: (m, k) => (m === MODULE_ID && k === "dungeonRoomBuilt" ? roomId : undefined), flags: { [MODULE_ID]: { dungeonRoomBuilt: roomId } } });
const otherTile = { id: "corr", x: 0, y: 0, width: 100000, height: 100000, getFlag: () => undefined, flags: {} };
const A = roomRect(7, "r-a", 0, 0); // 6x6 or 12x12 at gx 300
const B = roomRect(7, "r-b", 1, 0);
const sceneOf = (tiles) => ({ id: "s1", grid: { size: G }, tiles: { contents: tiles } });
const scene = sceneOf([otherTile, roomTile("r-a", A), roomTile("r-b", B)]);
// A token document: x/y px, width/height in squares.
const tok = (gx, gy, squares = 1) => ({ x: gx * G, y: gy * G, width: squares, height: squares });
const creature = (id, gx, gy, extra = {}) => ({ id, name: id, actor: { type: "character" }, token: tok(gx, gy), isDefeated: false, getFlag: () => undefined, ...extra });
const inA = (dx = 1, dy = 1) => [A.gx + dx, A.gy + dy];

describe("hazardAreaFor", () => {
  it("returns exactly the living, non-hazard creatures inside the hazard's room", () => {
    const hz = tok(...inA(2, 2));
    const combatants = [
      creature("in1", ...inA(0, 0)),
      creature("in2", A.gx + A.gw - 1, A.gy + A.gh - 1),
      creature("otherRoom", B.gx + 1, B.gy + 1),
      creature("corridor", A.gx + 1, A.gy + A.gh), // the row just below room A: outside its rect
      creature("dead", ...inA(1, 0), { isDefeated: true }),
      creature("otherHazard", ...inA(3, 3), { actor: { type: "hazard" } }),
      creature("flagged", ...inA(3, 1), { getFlag: (m, k) => m === MODULE_ID && k === "hazardCombatant" }),
      creature("notoken", 0, 0, { token: null }),
    ];
    expect(hazardAreaFor(scene, hz, { combatants }).map((c) => c.id)).toEqual(["in1", "in2"]);
  });
  it("tests a creature by its token centre, so a Large creature straddling the wall belongs to the room its centre is in", () => {
    const hz = tok(...inA(2, 2));
    // 2x2 token whose top-left is one square above room A's top edge: centre is exactly on the row boundary y = A.gy, which is inside A
    const straddle = { ...creature("big", A.gx + 1, A.gy - 1), token: tok(A.gx + 1, A.gy - 1, 2) };
    const out = { ...creature("out", A.gx + 1, A.gy - 2), token: tok(A.gx + 1, A.gy - 2, 2) }; // centre one row above
    expect(hazardAreaFor(scene, hz, { combatants: [straddle, out] }).map((c) => c.id)).toEqual(["big"]);
  });
  it("a hazard token centred exactly on a wall edge resolves to one room or null, never two", () => {
    const touching = sceneOf([roomTile("r-a", { gx: 0, gy: 0, gw: 6, gh: 6 }), roomTile("r-b", { gx: 6, gy: 0, gw: 6, gh: 6 })]);
    const onEdge = { x: 600 - 50, y: 100, width: 1, height: 1 }; // centre x = 600, the shared edge: half-open rect puts it in r-b only
    const both = [creature("a1", 1, 1), creature("b1", 7, 1)];
    const got = hazardAreaFor(touching, onEdge, { combatants: both });
    expect(got.map((c) => c.id)).toEqual(["b1"]);
    const outside = { x: 5000, y: 5000, width: 1, height: 1 };
    expect(hazardAreaFor(touching, outside, { combatants: both })).toBeNull();
  });
  it("a scene with no room tile (or no tiles) returns null; the empty room is [] not null", () => {
    const hz = tok(...inA());
    expect(hazardAreaFor(sceneOf([otherTile]), hz, { combatants: [creature("c", ...inA())] })).toBeNull();
    expect(hazardAreaFor(sceneOf([]), hz, { combatants: [] })).toBeNull();
    expect(hazardAreaFor({ id: "bare" }, hz, { combatants: [] })).toBeNull();
    expect(hazardAreaFor(scene, hz, { combatants: [] })).toEqual([]);
    expect(hazardAreaFor(scene, null, { combatants: [] })).toBeNull();
  });
  it("accepts a plain array of tiles as well as a Collection, and reads the flag off `flags` when there is no getFlag", () => {
    const t = roomTile("r-a", A);
    delete t.getFlag;
    expect(hazardAreaFor({ grid: { size: G }, tiles: [t] }, tok(...inA()), { combatants: [creature("c", ...inA(0, 0))] }).map((c) => c.id)).toEqual(["c"]);
  });
});

// ---- the step target in hazard-turn.mjs ----------------------------------------------------------------------------
const ROUTINE = "<p>Fists assail all creatures in the hall.</p>";
const hazardActor = { name: "Hall", type: "hazard", system: { details: { routine: ROUTINE } } };
const hazardC = (gx, gy) => ({ id: "h", name: "Hall", actor: hazardActor, token: tok(gx, gy), isDefeated: false, getFlag: (m, k) => m === MODULE_ID && k === "hazardCombatant" });
const rowOf = (steps) => ({ name: "Hall", descriptionHash: descriptionHash(ROUTINE), reviewer: "x", fixture: { name: "Hall", descriptionHash: descriptionHash(ROUTINE) }, steps });

describe("routineTargets: hazardArea", () => {
  it("is the room's creatures, excluding the hazard itself", () => {
    const me = hazardC(...inA(2, 2));
    const combat = { scene, combatants: [me, creature("in", ...inA(0, 0)), creature("out", B.gx + 1, B.gy + 1)] };
    expect(routineTargets(combat, me, "hazardArea").map((c) => c.id)).toEqual(["in"]);
  });
  it("is null (no area) when the scene has no room", () => {
    const me = hazardC(5, 5);
    const combat = { scene: sceneOf([otherTile]), combatants: [me, creature("c", 5, 6)] };
    expect(routineTargets(combat, me, "hazardArea")).toBeNull();
  });
});
describe("a hazardArea step", () => {
  const mkDeps = (extra = {}) => ({ trigger: async () => { deps.triggered += 1; }, triggered: 0, whisper: async (h) => { deps.whispers.push(h); }, whispers: [], post: async () => {}, gmActive: () => true, endTurn: async () => { deps.ended += 1; }, ended: 0, ...extra });
  let deps;
  it("runs the step at the room's creatures only and ends the turn", async () => {
    deps = mkDeps({ table: [rowOf([{ action: "trigger", targets: "hazardArea" }])] });
    const me = hazardC(...inA(2, 2));
    const combat = { scene, combatants: [me, creature("in1", ...inA(0, 0)), creature("in2", ...inA(1, 0)), creature("out", B.gx + 1, B.gy + 1)] };
    expect(await hazardTurn(combat, me, deps)).toEqual({ ran: true });
    expect(deps.triggered).toBe(2);
    expect(deps.ended).toBe(1);
  });
  it("on a no-room scene runs nothing (whole step, not partial), whispers the reason and falls back to the GM card", async () => {
    deps = mkDeps({ table: [rowOf([{ action: "trigger", targets: "allCreatures" }, { action: "trigger", targets: "hazardArea" }])] });
    const me = hazardC(5, 5);
    const combat = { scene: sceneOf([otherTile]), combatants: [me, creature("c", 5, 6)] };
    const res = await hazardTurn(combat, me, deps);
    expect(res).toEqual({ ran: false, reason: "noArea" });
    expect(deps.triggered).toBe(0); // the earlier allCreatures step did not run either: whole-or-nothing
    expect(deps.ended).toBe(0);
    expect(deps.whispers[0]).toContain(ROUTINE);
    expect(deps.whispers[0]).toMatch(/room/i);
  });
  it("with no GM active the no-room fallback ends the turn at once", async () => {
    deps = mkDeps({ gmActive: () => false, table: [rowOf([{ action: "trigger", targets: "hazardArea" }])] });
    const me = hazardC(5, 5);
    const res = await hazardTurn({ scene: sceneOf([]), combatants: [me] }, me, deps);
    expect(res).toEqual({ ran: false, reason: "noGm" });
    expect(deps.ended).toBe(1);
  });
  it("validateRoutineTable accepts hazardArea", () => {
    const { entries, problems } = validateRoutineTable({ entries: [rowOf([{ action: "trigger", targets: "hazardArea" }])] });
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
  });
});
