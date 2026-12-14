import { describe, it, expect } from "vitest";
import { pathSet, adjacentSet, seenSet, nearSet, setFor } from "../scripts/npc-move-save.mjs";

// #2380: the four sets of creatures a move-through-save touches. Fixtures carry the LIVE shapes: a combatant's token is a
// TokenDocument (`x`, `y` in pixels, top-left; `width`, `height` in cells), size is the slug `system.traits.size.value`, and the
// walked path is an Array of `{ gx, gy }` cells including the start cell.
const G = 100;
const mk = (id, gx, gy, { size = "med", cells = 1, traits = [], defeated = false } = {}) => ({
  id, name: id, isDefeated: defeated,
  token: { x: gx * G, y: gy * G, width: cells, height: cells },
  actor: { name: id, system: { traits: { size: { value: size }, value: traits } } },
});
const moverAt = (gx, gy, extra) => mk("mover", gx, gy, extra);
const row = (cells) => cells.map(([gx, gy]) => ({ gx, gy }));
const opts = (extra = {}) => ({ gridSize: G, gridDistanceFt: 5, ...extra });
const ids = (set) => set.map((c) => c.id);

describe("pathSet", () => {
  it("returns each creature whose space the mover's footprint overlaps at any path cell after the start, once each, in the order first entered", () => {
    const a = mk("a", 4, 0), b = mk("b", 2, 0), far = mk("far", 8, 5);
    const mover = moverAt(0, 0);
    const combat = { combatants: [mover, a, b, far] };
    expect(ids(pathSet(combat, mover, row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [3, 0], [2, 0]]), opts()))).toEqual(["b", "a"]);
  });
  it("does not count a creature that only shares the start cell, and never the mover or a defeated creature", () => {
    const mover = moverAt(0, 0), same = mk("same", 0, 0), dead = mk("dead", 2, 0, { defeated: true });
    const combat = { combatants: [mover, same, dead] };
    expect(pathSet(combat, mover, row([[0, 0], [1, 0], [2, 0]]), opts())).toEqual([]);
  });
  it("a creature one square off the path is not touched", () => {
    const mover = moverAt(0, 0), beside = mk("beside", 2, 1);
    expect(pathSet({ combatants: [mover, beside] }, mover, row([[0, 0], [1, 0], [2, 0], [3, 0]]), opts())).toEqual([]);
  });
  it("a Large mover's footprint touches a creature beside its centre line", () => {
    const mover = moverAt(0, 0, { size: "lg", cells: 2 }), beside = mk("beside", 3, 1);
    expect(ids(pathSet({ combatants: [mover, beside] }, mover, row([[0, 0], [1, 0], [2, 0]]), opts()))).toEqual(["beside"]);
  });
  it("passThroughMaxSize med leaves a Large creature out of the set (it blocks), and keeps a Medium one", () => {
    const mover = moverAt(0, 0), big = mk("big", 2, 0, { size: "lg", cells: 2 }), small = mk("small", 5, 0);
    const path = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
    expect(ids(pathSet({ combatants: [mover, big, small] }, mover, path, opts({ passThroughMaxSize: "med" })))).toEqual(["small"]);
    expect(ids(pathSet({ combatants: [mover, big, small] }, mover, path, opts({ passThroughMaxSize: "huge" })))).toEqual(["big", "small"]);
  });
  it("requires breathing drops a creature that does not breathe", () => {
    const mover = moverAt(0, 0), live = mk("live", 2, 0), ooze = mk("ooze", 3, 0);
    const doesNotBreathe = (actor) => actor.name === "ooze";
    expect(ids(pathSet({ combatants: [mover, live, ooze] }, mover, row([[0, 0], [1, 0], [2, 0], [3, 0]]), opts({ requires: "breathing", doesNotBreathe })))).toEqual(["live"]);
  });
  it("an empty, missing or malformed path gives []", () => {
    const mover = moverAt(0, 0), a = mk("a", 1, 0);
    for (const path of [[], null, undefined, [{ gx: "x" }], "nope"]) expect(pathSet({ combatants: [mover, a] }, mover, path, opts())).toEqual([]);
    expect(pathSet({ combatants: [a] }, null, row([[0, 0]]), opts())).toEqual([]);
  });
});

describe("adjacentSet", () => {
  it("returns a creature adjacent at ANY cell (adjacent at cell 3 only) and not one two squares away", () => {
    const mover = moverAt(0, 0), brush = mk("brush", 3, 1), twoAway = mk("two", 3, 2), start = mk("start", 0, 1);
    const path = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);
    expect(ids(adjacentSet({ combatants: [mover, brush, twoAway, start] }, mover, path, opts())).sort()).toEqual(["brush", "start"]);
  });
  it("diagonals count and the mover and defeated creatures never do", () => {
    const mover = moverAt(0, 0), diag = mk("diag", 2, 1), dead = mk("dead", 1, 1, { defeated: true });
    expect(ids(adjacentSet({ combatants: [mover, diag, dead] }, mover, row([[0, 0], [1, 0]]), opts()))).toEqual(["diag"]);
  });
});

describe("seenSet", () => {
  const living = () => true;
  it("returns a living creature with line of sight from ANY path cell, not one blocked from every cell", () => {
    const mover = moverAt(0, 0), seesLate = mk("late", 9, 0), blind = mk("blind", 9, 5);
    const seen = [];
    const hasLineOfSight = (_c, from, to) => { seen.push({ ...from }); return to.y === 0 ? from.x >= 300 : false; };
    const set = seenSet({ combatants: [mover, seesLate, blind] }, mover, row([[0, 0], [1, 0], [2, 0], [3, 0]]), opts({ hasLineOfSight, isLiving: living }));
    expect(ids(set)).toEqual(["late"]);
    // the mover token is placed at each cell by a moved copy: pixel x/y and the footprint
    expect(seen[0]).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });
    expect(seen.some((t) => t.x === 300)).toBe(true);
  });
  it("drops a creature that is not living (a skeleton) and each creature is listed once", () => {
    const mover = moverAt(0, 0), skel = mk("skel", 5, 0, { traits: ["undead"] }), person = mk("person", 6, 0);
    const isLiving = (actor) => !actor.system.traits.value.includes("undead");
    const set = seenSet({ combatants: [mover, skel, person] }, mover, row([[0, 0], [1, 0], [2, 0]]), opts({ hasLineOfSight: () => true, isLiving, requires: "living" }));
    expect(ids(set)).toEqual(["person"]);
  });
  it("a defeated creature is never in the set, and a Large mover is placed with its own footprint", () => {
    const mover = moverAt(0, 0, { size: "lg", cells: 2 }), dead = mk("dead", 5, 0, { defeated: true }), live = mk("live", 6, 0);
    const placed = [];
    const hasLineOfSight = (_c, from) => { placed.push({ ...from }); return true; };
    expect(ids(seenSet({ combatants: [mover, dead, live] }, mover, row([[0, 0], [1, 0]]), opts({ hasLineOfSight })))).toEqual(["live"]);
    expect(placed.every((t) => t.width === 2 && t.height === 2)).toBe(true);
  });
  it("with no line-of-sight helper nothing is seen (fails closed)", () => {
    const mover = moverAt(0, 0), a = mk("a", 3, 0);
    expect(seenSet({ combatants: [mover, a] }, mover, row([[0, 0]]), opts())).toEqual([]);
  });
});

describe("nearSet", () => {
  it("measures only from the LAST cell: a creature within 30 ft of the start but not the end is out", () => {
    const mover = moverAt(0, 0), startOnly = mk("startOnly", 1, 0), endNear = mk("endNear", 12, 0), endFar = mk("endFar", 20, 0);
    const path = row([[0, 0], [3, 0], [6, 0], [9, 0]]);
    expect(ids(nearSet({ combatants: [mover, startOnly, endNear, endFar] }, mover, path, opts({ feet: 30 }))).sort()).toEqual(["endNear"]);
  });
  it("30 ft by PF2e diagonals: 4 squares diagonal is 30 ft, 5 is 35 ft", () => {
    const mover = moverAt(0, 0), in30 = mk("in30", 4, 4), out35 = mk("out35", 5, 5);
    expect(ids(nearSet({ combatants: [mover, in30, out35] }, mover, row([[0, 0]]), opts({ feet: 30 })))).toEqual(["in30"]);
  });
  it("includes allies and enemies alike (every creature), never the mover or a defeated one", () => {
    const mover = moverAt(0, 0), a = mk("a", 2, 0), dead = mk("dead", 3, 0, { defeated: true });
    expect(ids(nearSet({ combatants: [mover, a, dead] }, mover, row([[0, 0]]), opts({ feet: 30 })))).toEqual(["a"]);
  });
  it("the grid distance defaults to 5 ft a square", () => {
    const mover = moverAt(0, 0), in30 = mk("in30", 4, 4), out35 = mk("out35", 5, 5);
    expect(ids(nearSet({ combatants: [mover, in30, out35] }, mover, row([[0, 0]]), { gridSize: G, feet: 30 }))).toEqual(["in30"]);
  });
  it("without a distance gives []", () => {
    const mover = moverAt(0, 0), a = mk("a", 1, 0);
    expect(nearSet({ combatants: [mover, a] }, mover, row([[0, 0]]), opts())).toEqual([]);
  });
});

describe("setFor", () => {
  it("dispatches on the entry's set and passes the entry's own parameters", () => {
    const mover = moverAt(0, 0), a = mk("a", 2, 0), big = mk("big", 4, 0, { size: "lg", cells: 2 });
    const combat = { combatants: [mover, a, big] };
    const path = row([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]);
    expect(ids(setFor({ set: "path", move: { passThroughMaxSize: "med" } }, combat, mover, path, opts()))).toEqual(["a"]);
    expect(ids(setFor({ set: "adjacent", move: {} }, combat, mover, path, opts())).sort()).toEqual(["a", "big"]);
    expect(ids(setFor({ set: "near", setParams: { feet: 30 }, move: {} }, combat, mover, path, opts()))).toEqual(["a", "big"]);
  });
  it("a trample entry has no set of its own (Trample finds its creatures), and an unknown set gives []", () => {
    const mover = moverAt(0, 0), a = mk("a", 2, 0);
    expect(setFor({ set: "trample", move: {} }, { combatants: [mover, a] }, mover, row([[0, 0], [2, 0]]), opts())).toEqual([]);
    expect(setFor({ set: "cone", move: {} }, { combatants: [mover, a] }, mover, row([[0, 0], [2, 0]]), opts())).toEqual([]);
    expect(setFor(null, { combatants: [] }, mover, [], opts())).toEqual([]);
  });
  it("applies the entry's requires (living or breathing) on every set", () => {
    const mover = moverAt(0, 0), ghost = mk("ghost", 1, 1, { traits: ["undead"] });
    const isLiving = (actor) => !actor.system.traits.value.includes("undead");
    expect(setFor({ set: "adjacent", requires: "living", move: {} }, { combatants: [mover, ghost] }, mover, row([[0, 0]]), opts({ isLiving }))).toEqual([]);
    expect(ids(setFor({ set: "adjacent", move: {} }, { combatants: [mover, ghost] }, mover, row([[0, 0]]), opts({ isLiving })))).toEqual(["ghost"]);
  });
});
