import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { followTroop, clearFollowState } from "../scripts/troop-movement.mjs";
import { markForced, clearForced, isForced } from "../scripts/troop-forced-moves.mjs";
import { executeAreaMove } from "../scripts/area-move.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { troopCombatant, plainCombatant, stubGlobals } from "./helpers/troop-fixture.mjs";

// #4431: Hurricane Blast pushes EACH failing troop segment 20 ft; the troop cohesion step (#3512, followTroop) dragged every other segment after each push, so each moved 8 squares
// (live, verifier). A segment that is itself being force-moved is not dragged a second time; a segment that is not still follows by cohesion.
const G = 100;
const collection = (arr) => Object.assign(new Map(arr.map((x) => [x.id, x])), { find: (f) => arr.find(f), filter: (f) => arr.filter(f), some: (f) => arr.some(f), contents: arr, [Symbol.iterator]: () => arr[Symbol.iterator]() });
const actor = () => ({ id: "a-base", name: "Troop", type: "npc", system: { traits: { value: ["troop"] } }, items: [], statuses: new Set() }); // the live shape: shared base actor id

function world(squares) {
  const docs = [];
  const scene = { id: "sc", grid: { size: G }, width: 3000, height: 3000, walls: { contents: [] }, tokens: null };
  const segs = Object.entries(squares).map(([id, [gx, gy]]) => {
    const t = { id, name: id, parent: scene, x: gx * G, y: gy * G, width: 2, height: 2, actor: actor(), flags: { pf2e: { troop: { id: "tr-1", linked: false } } }, update: vi.fn(async function (d) { Object.assign(this, d); }) };
    docs.push(t);
    return t;
  });
  scene.tokens = collection(docs);
  const combatant = { id: "c1", sceneId: "sc", tokenId: undefined, flags: { pf2e: { troop: "tr-1" } }, get tokens() { return segs; }, get token() { return segs[0]; }, get actor() { return segs[0].actor; } };
  const store = {};
  const combat = { id: "cb", scene, started: true, combatants: collection([combatant]), flags: {}, getFlag: (m, k) => store[`${m}.${k}`], setFlag: vi.fn(async (m, k, v) => { store[`${m}.${k}`] = v; }), unsetFlag: vi.fn(async () => {}) };
  const deps = { isActiveGm: () => true, isModuleCombat: () => true, getCombat: () => combat, whisperGm: vi.fn(), log: { error: vi.fn(), warn: vi.fn() } };
  return { segs, combat, deps, byId: (id) => docs.find((d) => d.id === id) };
}
const payload = (x, y, id) => ({ x, y, _movementHistory: [{ x, y, action: "walk", movementId: "m1" }], _id: id });

beforeEach(() => {
  clearArrivals(); clearFollowState();
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { OPEN: 1 } };
});
afterEach(() => { delete globalThis.CONST; clearForced(["seg1", "seg2", "seg3"]); });

describe("followTroop skips a segment that is itself being force-moved (#4431)", () => {
  it("a pushed segment drags the unforced segment by cohesion, as before (one pushed = the other follows)", async () => {
    const w = world({ seg1: [5, 5], seg2: [7, 5] });
    const r = await followTroop(w.byId("seg1"), payload(9 * G, 5 * G, "seg1"), {}, w.deps);
    expect(r.moved).toBe(1);
    expect(w.byId("seg2").update).toHaveBeenCalled();
  });
  it("a forced segment is NOT dragged: it moves only by its own push", async () => {
    const w = world({ seg1: [5, 5], seg2: [7, 5] });
    markForced(["seg2"]);
    expect(isForced("seg2")).toBe(true);
    const r = await followTroop(w.byId("seg1"), payload(9 * G, 5 * G, "seg1"), {}, w.deps);
    expect(r.moved).toBe(0);
    expect(w.byId("seg2").update).not.toHaveBeenCalled();
  });
  it("clearForced releases it", () => {
    markForced(["seg3"]);
    clearForced(["seg3"]);
    expect(isForced("seg3")).toBe(false);
  });
});

describe("Hurricane Blast marks the failing segments as forced while it pushes (#4431)", () => {
  beforeEach(() => stubGlobals());
  const setup = (outcomes) => {
    const src = plainCombatant("src", 0, 0, { disposition: -1 });
    const t = troopCombatant("tr", [[2, 0], [3, 1]], { size: 1, disposition: 1 });
    t.actors.forEach((a) => { a.id = "a-base"; });
    const combat = { combatants: [src, t.combatant] };
    const descriptor = { family: "areaMove", areaMove: { kind: "hurricaneBlast", choice: ["push"], feet: 20 }, degrees: { failure: { effects: [{ kind: "forcedMove", op: "areaChoice" }], conditions: [] }, success: { none: true } }, save: "reflex", dc: 20, rollOptions: [] };
    const forcedDuring = [];
    const deps = {
      findItem: () => ({ name: "Hurricane Blast", id: "i", system: {} }), parse: () => descriptor,
      affectedSet: () => ({ members: [{ ...t.combatant, segmentTokenId: t.tokens[0].id }, { ...t.combatant, segmentTokenId: t.tokens[1].id }], notes: [] }),
      rollSave: vi.fn(async (_c, target) => outcomes[target.segmentTokenId]),
      applyDegree: vi.fn(async (_cb, _c, _i, target) => { forcedDuring.push([target.segmentTokenId, t.tokens.map((k) => isForced(k.id))]); return "pushed"; }),
      spendUse: vi.fn(), postCard: vi.fn(), whisper: vi.fn(),
    };
    return { src, t, combat, deps, forcedDuring };
  };
  it("both segments fail: each is forced while pushed, so neither is dragged by the other's push", async () => {
    const s = setup({ "t-tr-0": "failure", "t-tr-1": "failure" });
    await executeAreaMove(s.combat, s.src, { itemId: "i", option: "push" }, s.deps);
    expect(s.forcedDuring).toEqual([["t-tr-0", [true, true]], ["t-tr-1", [true, true]]]);
  });
  it("one segment fails: only it is forced; the other follows by cohesion", async () => {
    const s = setup({ "t-tr-0": "failure", "t-tr-1": "success" });
    await executeAreaMove(s.combat, s.src, { itemId: "i", option: "push" }, s.deps);
    expect(s.forcedDuring).toEqual([["t-tr-0", [true, false]]]);
  });
  it("nothing stays forced afterwards, even when a push throws", async () => {
    const s = setup({ "t-tr-0": "failure", "t-tr-1": "failure" });
    s.deps.applyDegree.mockRejectedValueOnce(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await executeAreaMove(s.combat, s.src, { itemId: "i", option: "push" }, s.deps);
    expect(s.t.tokens.some((k) => isForced(k.id))).toBe(false);
  });
});
