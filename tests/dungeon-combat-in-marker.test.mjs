import { describe, it, expect, beforeEach } from "vitest";
import { __test__npcSelfRequirementHolds as holds } from "../scripts/dungeon-combat.mjs";
import { SCENE_MARKER_BEHAVIOR_TYPE, resetMarkerNotes } from "../scripts/scene-marker.mjs";

// #1935: `inMarker` reads the Regions of the combat's scene and the combatant's token footprint.
const G = 100;
const beh = (slug) => ({ type: SCENE_MARKER_BEHAVIOR_TYPE, disabled: false, system: { slug } });
const region = (x0, y0, x1, y1, slug) => ({ behaviors: [beh(slug)], testPoint: ({ x, y }) => x >= x0 && x < x1 && y >= y0 && y < y1 });
const world = (gx, gy, regions, { sceneId = "s1", w = 1, h = 1 } = {}) => {
  const token = { x: gx * G, y: gy * G, width: w, height: h, elevation: 0 };
  const scene = { id: sceneId, grid: { size: G }, regions };
  const combat = { scene, combatants: [{ id: "c1", token }] };
  return { combat, ctx: { combat, combatantId: "c1" }, scene, token };
};
const actor = {};

beforeEach(() => resetMarkerNotes());

describe("npcSelfRequirementHolds inMarker (#1935)", () => {
  it("holds inside a Region with the slug, not in one with another slug, not with no Region", () => {
    const { ctx } = world(5, 5, [region(500, 500, 600, 600, "wax-cauldron")]);
    expect(holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...ctx, markerNote: () => {} })).toBe(true);
    const other = world(5, 5, [region(500, 500, 600, 600, "something-else")]);
    expect(holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...other.ctx, markerNote: () => {} })).toBe(false);
    const none = world(5, 5, []);
    expect(holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...none.ctx, markerNote: () => {} })).toBe(false);
  });
  it("adjacent ring: one square away holds only with adjacent: true", () => {
    const { ctx } = world(6, 5, [region(500, 500, 600, 600, "wax-cauldron")]);
    const c = { ...ctx, markerNote: () => {} };
    expect(holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], c)).toBe(false);
    expect(holds({ type: "inMarker", slug: "wax-cauldron", adjacent: true }, actor, [], c)).toBe(true);
  });
  it("a missing scene, token or combat does not hold and does not throw", () => {
    const note = () => {};
    expect(holds({ type: "inMarker", slug: "x" }, actor, [], { markerNote: note })).toBe(false);
    expect(holds({ type: "inMarker", slug: "x" }, actor, [], { combat: { combatants: [] }, combatantId: "c1", markerNote: note })).toBe(false);
    const { combat } = world(1, 1, []);
    expect(holds({ type: "inMarker", slug: "x" }, actor, [], { combat, combatantId: "nobody", markerNote: note })).toBe(false);
    expect(holds({ type: "inMarker", slug: "x" }, actor, [], { combat: { scene: { regions: { get contents() { throw new Error("x"); } } }, combatants: [{ id: "c1", token: { x: 0, y: 0 } }] }, combatantId: "c1", markerNote: note })).toBe(false);
  });
  it("the GM note fires once per scene and slug, naming the slug, across repeated evaluations", () => {
    const notes = [];
    const a = world(5, 5, [], { sceneId: "sA" });
    const markerNote = (n) => notes.push(n);
    for (let i = 0; i < 3; i++) holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...a.ctx, markerNote });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ slug: "wax-cauldron", sceneId: "sA" });
    holds({ type: "inMarker", slug: "cradle-of-lamashtu" }, actor, [], { ...a.ctx, markerNote });
    const b = world(5, 5, [], { sceneId: "sB" });
    holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...b.ctx, markerNote });
    expect(notes).toHaveLength(3);
  });
  it("no note when the scene has the slug, even if the token is outside it", () => {
    const notes = [];
    const { ctx } = world(9, 9, [region(500, 500, 600, 600, "wax-cauldron")]);
    holds({ type: "inMarker", slug: "wax-cauldron" }, actor, [], { ...ctx, markerNote: (n) => notes.push(n) });
    expect(notes).toEqual([]);
  });
});
