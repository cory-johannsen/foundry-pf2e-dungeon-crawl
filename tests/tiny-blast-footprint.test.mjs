// #4545: a Tiny (0.5 x 0.5) creature occupies its whole square for every blast / emanation / adjacency measure (as #2899 does for footprintGapSquares).
// Live shape: a Clockwork Spy token has width/height 0.5 on a 100-px grid; its Self-Destruct (5-ft emanation) hit nobody when the neighbour sat right of / below it.
import { describe, it, expect } from "vitest";
import { squareRect, squareDistance, inEmanation, isAdjacent } from "../scripts/npc-reactions-death.mjs";

const GRID = 100;
const tiny = (col, row) => ({ x: col * GRID, y: row * GRID, width: 0.5, height: 0.5 });
const whole = (col, row, w = 1, h = 1) => ({ x: col * GRID, y: row * GRID, width: w, height: h });

describe("a Tiny token occupies its whole square (#4545)", () => {
  it("squareRect reports at least one square for a 0.5 token, and leaves a whole-square or larger token alone", () => {
    expect(squareRect(tiny(5, 5), GRID)).toEqual({ x: 5, y: 5, w: 1, h: 1 });
    expect(squareRect(whole(5, 5, 3, 3), GRID)).toEqual({ x: 5, y: 5, w: 3, h: 3 });
    expect(squareRect({ x: 500, y: 500 }, GRID)).toEqual({ x: 5, y: 5, w: 1, h: 1 });
  });
  it.each([
    ["left", 4, 5], ["right", 6, 5], ["above", 5, 4], ["below", 5, 6],
    ["up-left", 4, 4], ["up-right", 6, 4], ["down-left", 4, 6], ["down-right", 6, 6],
  ])("a 5-ft emanation from a 0.5 creature catches the 1x1 neighbour %s of it (the live miss: right / below / diagonal)", (_, col, row) => {
    const blast = squareRect(tiny(5, 5), GRID);
    expect(inEmanation(blast, squareRect(whole(col, row), GRID), 5, 5)).toBe(true);
    expect(isAdjacent(blast, squareRect(whole(col, row), GRID))).toBe(true);
  });
  it("a creature two squares away is still outside a 5-ft emanation and inside a 10-ft one", () => {
    const blast = squareRect(tiny(5, 5), GRID);
    expect(inEmanation(blast, squareRect(whole(7, 5), GRID), 5, 5)).toBe(false);
    expect(inEmanation(blast, squareRect(whole(7, 5), GRID), 10, 5)).toBe(true);
  });
  it("the whole-square baseline is unchanged: a 1x1 source and a Huge (3x3) source measure as before", () => {
    expect(squareDistance(squareRect(whole(5, 5), GRID), squareRect(whole(6, 6), GRID))).toBe(1);
    expect(squareDistance(squareRect(whole(5, 5, 3, 3), GRID), squareRect(whole(8, 5), GRID))).toBe(1);
    expect(squareDistance(squareRect(whole(5, 5, 3, 3), GRID), squareRect(whole(9, 5), GRID))).toBe(2);
  });
  it("a Tiny TARGET beside a 1x1 source is caught too (both orders)", () => {
    expect(inEmanation(squareRect(whole(5, 5), GRID), squareRect(tiny(6, 6), GRID), 5, 5)).toBe(true);
    expect(inEmanation(squareRect(whole(6, 6), GRID), squareRect(tiny(5, 5), GRID), 5, 5)).toBe(true);
  });
});

// The same sub-grid "size - 1" gap shape at two sibling catch sites (#4545 scan): a 0.5 creature still occupies its square.
import { fireSourcesInEmanation } from "../scripts/fire-sources.mjs";
import { footprintGap } from "../scripts/hazard-routine-cast.mjs";
describe("the sibling emanation / gap measures treat a Tiny token as one square (#4545)", () => {
  it("fireSourcesInEmanation: a lit 1x1 source right of / below a 0.5 caster is inside 5 ft; two squares off is not", () => {
    const src = (col, row) => ({ lit: true, position: { x: col * GRID, y: row * GRID }, width: 1, height: 1 });
    const hits = (col, row, feet = 5) => fireSourcesInEmanation([src(col, row)], tiny(5, 5), feet).length === 1;
    expect(hits(6, 5)).toBe(true); expect(hits(5, 6)).toBe(true); expect(hits(4, 5)).toBe(true); expect(hits(6, 6)).toBe(true);
    expect(hits(7, 5)).toBe(false); expect(hits(7, 5, 10)).toBe(true);
  });
  it("footprintGap: a 0.5 token touching a 1x1 token on any side is 0 squares apart, one square between is 1", () => {
    for (const [c, r] of [[4, 5], [6, 5], [5, 4], [5, 6], [6, 6], [4, 4]]) expect(footprintGap(tiny(5, 5), whole(c, r), GRID)).toBe(0);
    expect(footprintGap(tiny(5, 5), whole(7, 5), GRID)).toBe(1);
    expect(footprintGap(whole(5, 5), whole(7, 5), GRID)).toBe(1);
  });
});
import { fireDistanceSquares } from "../scripts/fire-sources.mjs";
describe("fireDistanceSquares (#4545)", () => {
  it("a 0.5 centre token is 1 square (adjacent) from a 1x1 fire on every side, as a whole-square token is", () => {
    for (const [c, r] of [[4, 5], [6, 5], [5, 4], [5, 6], [6, 6]]) expect(fireDistanceSquares({ position: { x: c * GRID, y: r * GRID }, width: 1, height: 1 }, tiny(5, 5), { gridSize: GRID })).toBe(1);
    expect(fireDistanceSquares({ position: { x: 7 * GRID, y: 5 * GRID }, width: 1, height: 1 }, tiny(5, 5), { gridSize: GRID })).toBe(2);
    expect(fireDistanceSquares({ position: { x: 6 * GRID, y: 5 * GRID }, width: 1, height: 1 }, whole(5, 5), { gridSize: GRID })).toBe(1);
  });
});
