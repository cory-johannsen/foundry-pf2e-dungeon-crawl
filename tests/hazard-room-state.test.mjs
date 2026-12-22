import { describe, it, expect, vi } from "vitest";
import {
  readRoomState, initialRoomState, raiseRoom, hardenLava, actionsFor, inLava, nextSinkStep, writeRoomState, isFull, creaturesInFootprint, footprintReadable, readHazardFlag, readSinkSteps, writeSinkSteps,
} from "../scripts/hazard-room-state.mjs";

// #3448 capability E: the room-state leaf. Live shape: a hazard actor (`type: "hazard"`) with the module's flags read through getFlag(scope, key)
// (a v14 unsetFlag is a ForcedDeletion object in update diffs, so nothing here ever reads a diff) and setFlag(scope, key, value); the plain
// shape (`flags["pf2e-dungeon-crawl"].<key>`) is read too. Numbers only, no Set/Array difference in the state.
const SCOPE = "pf2e-dungeon-crawl";
const liveHazard = (flags = {}) => {
  const store = { ...flags };
  return { id: "h1", type: "hazard", system: { details: { isComplex: true } }, getFlag: vi.fn((scope, key) => (scope === SCOPE ? store[key] : undefined)), setFlag: vi.fn(async (scope, key, value) => { store[key] = value; }), _store: store };
};
const plainHazard = (flags) => ({ id: "h2", type: "hazard", flags: { [SCOPE]: flags } });
const WATER = { kind: "water", depthFeet: 5, maxFeet: 30, hardenedFeet: 0 };

describe("raiseRoom and isFull", () => {
  it("raises by the feet and reports full only at the maximum", () => {
    expect(raiseRoom(WATER, 5)).toEqual({ state: { ...WATER, depthFeet: 10 }, full: false });
    expect(raiseRoom({ ...WATER, depthFeet: 25 }, 5)).toEqual({ state: { ...WATER, depthFeet: 30 }, full: true });
  });
  it("clamps at the maximum and stays full", () => {
    expect(raiseRoom({ ...WATER, depthFeet: 28 }, 5)).toEqual({ state: { ...WATER, depthFeet: 30 }, full: true });
    expect(raiseRoom({ ...WATER, depthFeet: 30 }, 5)).toEqual({ state: { ...WATER, depthFeet: 30 }, full: true });
  });
  it("does not mutate its input", () => {
    const s = { ...WATER };
    raiseRoom(s, 5);
    expect(s).toEqual(WATER);
  });
  it("isFull is depth at or above the maximum", () => {
    expect(isFull(WATER)).toBe(false);
    expect(isFull({ ...WATER, depthFeet: 30 })).toBe(true);
  });
});

describe("actionsFor", () => {
  it("loses one action per disabled part and never goes below 0", () => {
    expect(actionsFor(4, 0)).toBe(4);
    expect(actionsFor(4, 1)).toBe(3);
    expect(actionsFor(4, 9)).toBe(0);
  });
  it("tolerates a missing or junk disabled count", () => {
    for (const bad of [undefined, null, -2, "x", NaN]) expect(actionsFor(4, bad), String(bad)).toBe(4);
  });
});

describe("hardenLava and inLava", () => {
  const LAVA = { kind: "lava", depthFeet: 4, maxFeet: 15, hardenedFeet: 0 };
  it("moves the live lava above the hardened floor into hardenedFeet", () => {
    expect(hardenLava(LAVA)).toEqual({ ...LAVA, hardenedFeet: 4 });
    expect(hardenLava({ ...LAVA, depthFeet: 9, hardenedFeet: 4 })).toEqual({ ...LAVA, depthFeet: 9, hardenedFeet: 9 });
    expect(hardenLava({ ...LAVA, hardenedFeet: 4 })).toEqual({ ...LAVA, hardenedFeet: 4 });
  });
  it("a creature is in lava only above the hardened floor and below the surface", () => {
    expect(inLava(LAVA, 0)).toBe(true);
    expect(inLava(LAVA)).toBe(true); // default elevation 0
    expect(inLava({ ...LAVA, depthFeet: 0 }, 0)).toBe(false); // no lava yet
    const hardened = { ...LAVA, depthFeet: 5, hardenedFeet: 4 };
    expect(inLava(hardened, 0)).toBe(false); // embedded in the hardened floor, not in live lava
    expect(inLava(hardened, 4)).toBe(true); // standing on the hardened floor with 1 ft of live lava over it
    expect(inLava(hardened, 5)).toBe(false); // above the surface
  });
  it("water is never lava", () => {
    expect(inLava(WATER, 0)).toBe(false);
  });
});

describe("nextSinkStep", () => {
  it("goes 1, 2, 3 and stays at 3", () => {
    expect([undefined, 0, 1, 2, 3].map(nextSinkStep)).toEqual([1, 1, 2, 3, 3]);
    expect(nextSinkStep(3)).toBe(3);
  });
});

describe("initialRoomState", () => {
  it("is the row's room block: water 5/30, lava 0/15, nothing hardened", () => {
    expect(initialRoomState({ room: { kind: "water", startFeet: 5, maxFeet: 30 } })).toEqual(WATER);
    expect(initialRoomState({ room: { kind: "lava", startFeet: 0, maxFeet: 15 } })).toEqual({ kind: "lava", depthFeet: 0, maxFeet: 15, hardenedFeet: 0 });
  });
});

describe("readRoomState / writeRoomState (flag hazardRoomState)", () => {
  it("returns null with no flag", () => {
    expect(readRoomState(liveHazard())).toBeNull();
    expect(readRoomState(plainHazard({}))).toBeNull();
    expect(readRoomState(null)).toBeNull();
  });
  it("reads a live-shaped flag through getFlag and a plain-shaped one through flags", () => {
    expect(readRoomState(liveHazard({ hazardRoomState: WATER }))).toEqual(WATER);
    expect(readRoomState(plainHazard({ hazardRoomState: WATER }))).toEqual(WATER);
  });
  it("rejects a malformed flag (wrong kind, non-numbers)", () => {
    expect(readRoomState(liveHazard({ hazardRoomState: { ...WATER, kind: "mud" } }))).toBeNull();
    expect(readRoomState(liveHazard({ hazardRoomState: { ...WATER, depthFeet: "5" } }))).toBeNull();
    expect(readRoomState(liveHazard({ hazardRoomState: "x" }))).toBeNull();
  });
  it("writes with one setFlag and round-trips", async () => {
    const a = liveHazard();
    await writeRoomState(a, { ...WATER, depthFeet: 10 });
    expect(a.setFlag).toHaveBeenCalledTimes(1);
    expect(a.setFlag).toHaveBeenCalledWith(SCOPE, "hazardRoomState", { ...WATER, depthFeet: 10 });
    expect(readRoomState(a)).toEqual({ ...WATER, depthFeet: 10 });
  });
});

describe("the GM-set flags and the quicksand steps", () => {
  it("readHazardFlag reads disabledParts and channels live and plain", () => {
    expect(readHazardFlag(liveHazard({ disabledParts: 2 }), "disabledParts")).toBe(2);
    expect(readHazardFlag(plainHazard({ channels: [{ x: 1, y: 2 }] }), "channels")).toEqual([{ x: 1, y: 2 }]);
    expect(readHazardFlag(liveHazard(), "disabledParts")).toBeUndefined();
  });
  it("sink steps are an array of { id, step } (an array is replaced, an object would merge) and read back as a Map; junk entries are dropped", async () => {
    const a = liveHazard();
    await writeSinkSteps(a, new Map([["t1", 1], ["t2", 3]]));
    expect(a.setFlag).toHaveBeenCalledWith(SCOPE, "sinkSteps", [{ id: "t1", step: 1 }, { id: "t2", step: 3 }]);
    expect([...readSinkSteps(a)]).toEqual([["t1", 1], ["t2", 3]]);
    expect([...readSinkSteps(liveHazard({ sinkSteps: [{ id: "a", step: 2 }, { id: "b", step: 9 }, null, { step: 1 }] }))]).toEqual([["a", 2]]);
    expect(readSinkSteps(liveHazard()).size).toBe(0);
  });
});

describe("creaturesInFootprint (the hazard token's own footprint)", () => {
  const tok = (id, x, y, w = 1, h = 1) => ({ id, x, y, width: w, height: h });
  const cb = (id, token, extra = {}) => ({ id, token, isDefeated: false, ...extra });
  const hazardToken = tok("hz", 500, 500, 3, 3); // a 15-foot patch: 3x3 squares, pixels 500..800
  const scene = { grid: { size: 100 } };
  it("includes a creature with any square on the patch and excludes one beside it", () => {
    const inside = cb("in", tok("t-in", 600, 600));
    const edge = cb("edge", tok("t-edge", 700, 700));
    const beside = cb("beside", tok("t-beside", 800, 500)); // touches the east edge only
    const big = cb("big", tok("t-big", 400, 400, 2, 2)); // a Large creature, one square on the patch (500..600)
    expect(creaturesInFootprint(scene, hazardToken, [inside, edge, beside, big]).map((c) => c.id)).toEqual(["in", "edge", "big"]);
  });
  it("accepts a Collection-shaped list and skips the defeated and tokenless", () => {
    const list = { contents: [cb("dead", tok("t1", 600, 600), { isDefeated: true }), cb("none", null), cb("ok", tok("t2", 600, 600))] };
    expect(creaturesInFootprint(scene, hazardToken, list).map((c) => c.id)).toEqual(["ok"]);
  });
  it("returns [] for a hazard token with no size (never a default 1x1 guess)", () => {
    expect(creaturesInFootprint(scene, { id: "x", x: 500, y: 500 }, [cb("a", tok("t", 500, 500))])).toEqual([]);
  });
  it("returns [] for a hazard token with no position", () => {
    expect(creaturesInFootprint(scene, { id: "x" }, [cb("a", tok("t", 0, 0))])).toEqual([]);
  });
});

describe("footprintReadable (a live token has numeric x/y and positive width/height)", () => {
  it("is true for a positioned, sized token and false for anything else", () => {
    expect(footprintReadable({ x: 0, y: 0, width: 2, height: 2 })).toBe(true);
    for (const t of [null, undefined, {}, { x: 0, y: 0 }, { x: 0, y: 0, width: 0, height: 1 }, { x: "0", y: 0, width: 1, height: 1 }, { x: 0, y: NaN, width: 1, height: 1 }, { x: 0, y: 0, width: 1, height: -1 }]) expect(footprintReadable(t), JSON.stringify(t)).toBe(false);
  });
  it("a 2x2 token's footprint takes a creature on each of its four squares and not one a square off", () => {
    const tok = (id, x, y) => ({ id, x, y, width: 1, height: 1 });
    const cb = (id, x, y) => ({ id, token: tok(`t-${id}`, x, y), isDefeated: false });
    const two = { id: "pit", x: 400, y: 400, width: 2, height: 2 };
    const list = [cb("a", 400, 400), cb("b", 500, 400), cb("c", 400, 500), cb("d", 500, 500), cb("e", 300, 400), cb("f", 600, 500), cb("g", 400, 600)];
    expect(creaturesInFootprint({ grid: { size: 100 } }, two, list).map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
  });
});
