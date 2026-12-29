import { describe, it, expect, beforeEach } from "vitest";
import { forcedOutcomeOf, forcedTrapWantsRoom, forcedFlagValue, forcedReportOf, FORCED_FLAG } from "../scripts/scratch-force-trap.mjs";
import { setTrapPlacementTable } from "../scripts/trap-placement.mjs";

// #4177 remainder. Live shape: tokens carry module flags both under `flags` and via getFlag; a scene's tokens are a Collection (`.contents`) or an array.
const M = "pf2e-dungeon-crawl";
const tok = (flags) => ({ flags: { [M]: flags }, getFlag: (m, k) => flags[k] });
const sceneOf = (...flagSets) => ({ tokens: { contents: flagSets.map(tok) } });
const FORCE = { name: "Made-Up Door Snare" };
const DOOR = { kind: "room", doorCells: [{ gx: 1, gy: 1 }], lockedDoorCells: [], pitBlocks: [], wallCells: [] };
const NO_DOOR = { kind: "room", doorCells: [], lockedDoorCells: [], pitBlocks: [{ gx: 0, gy: 0 }], wallCells: [] };
const CORRIDOR = { kind: "corridor", corridorCells: 5 };

beforeEach(() => setTrapPlacementTable(new Map([["Made-Up Door Snare", { tag: "door", textHash: "h", status: "on" }], ["Made-Up Floor Plate", { tag: "any", textHash: "h", status: "on" }]])));

describe("forcedOutcomeOf", () => {
  it("is null with no flagged token, landed beats missed, from a Collection or an array", () => {
    expect(forcedOutcomeOf(sceneOf({ trapHazard: true }))).toBeNull();
    expect(forcedOutcomeOf(sceneOf({ [FORCED_FLAG]: "missed" }))).toBe("missed");
    expect(forcedOutcomeOf(sceneOf({ [FORCED_FLAG]: "missed" }, { [FORCED_FLAG]: "landed" }))).toBe("landed");
    expect(forcedOutcomeOf(sceneOf({ [FORCED_FLAG]: "landed" }, { [FORCED_FLAG]: "missed" }))).toBe("landed");
    expect(forcedOutcomeOf({ tokens: [tok({ [FORCED_FLAG]: "landed" })] })).toBe("landed");
    expect(forcedOutcomeOf({})).toBeNull();
  });
});

describe("forcedTrapWantsRoom", () => {
  it("wants a room whose site fits, once", () => {
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf(), site: DOOR })).toBe(true);
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf({ [FORCED_FLAG]: "landed" }), site: DOOR })).toBe(false);
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf({ [FORCED_FLAG]: "missed" }), site: DOOR })).toBe(false);
  });
  it("does not want a room without a door cell, a corridor, no force or a name with no row", () => {
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf(), site: NO_DOOR })).toBe(false);
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf(), site: CORRIDOR })).toBe(false);
    expect(forcedTrapWantsRoom({ force: null, scene: sceneOf(), site: DOOR })).toBe(false);
    expect(forcedTrapWantsRoom({ force: { name: "No Such" }, scene: sceneOf(), site: DOOR })).toBe(false);
    expect(forcedTrapWantsRoom({ force: FORCE, scene: sceneOf(), site: null })).toBe(false);
  });
});

describe("forcedFlagValue", () => {
  it("landed for the forced trap (a pack narrows), missed only when the site fit, nothing otherwise", () => {
    expect(forcedFlagValue(FORCE, { name: "Made-Up Door Snare" }, DOOR)).toBe("landed");
    expect(forcedFlagValue({ ...FORCE, pack: "other" }, { name: "Made-Up Door Snare", pack: "pf2e.hazards" }, DOOR)).not.toBe("landed");
    expect(forcedFlagValue(FORCE, { name: "Made-Up Floor Plate" }, DOOR)).toBe("missed");
    expect(forcedFlagValue(FORCE, { name: "Made-Up Floor Plate" }, NO_DOOR)).toBeUndefined();
    expect(forcedFlagValue(FORCE, { name: "Made-Up Floor Plate" }, CORRIDOR)).toBeUndefined();
    expect(forcedFlagValue(null, { name: "Made-Up Door Snare" }, DOOR)).toBeUndefined();
  });
});

describe("forcedReportOf", () => {
  it("forced true with no reason when it landed", () => {
    expect(forcedReportOf(sceneOf({ [FORCED_FLAG]: "landed" }), FORCE, { tag: "door" })).toEqual({ forced: true, forcedReason: null });
  });
  it("forced false with a reason naming the trap and its tag when no room could take it", () => {
    const r = forcedReportOf(sceneOf({ trapHazard: true }), FORCE, { tag: "door" });
    expect(r.forced).toBe(false);
    expect(r.forcedReason).toContain("Made-Up Door Snare");
    expect(r.forcedReason).toContain("door");
    expect(r.forcedReason).toMatch(/no room/);
  });
  it("a different reason when it was tried and another trap came out", () => {
    const r = forcedReportOf(sceneOf({ [FORCED_FLAG]: "missed" }), FORCE, { tag: "door" });
    expect(r.forced).toBe(false);
    expect(r.forcedReason).toMatch(/another trap/);
  });
});
