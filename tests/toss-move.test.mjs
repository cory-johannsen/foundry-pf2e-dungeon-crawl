import { describe, it, expect } from "vitest";
import { pickTossCell, tossCellsInReach } from "../scripts/toss-move.mjs";

// #2312: where the Beheaded Bison's Toss puts its target: a free cell within the horn's reach, flanked by the bison's allies when one is,
// else the first in row-then-column order. Cells are {gx, gy} grid squares; the caller supplies what is free.
const cell = (gx, gy) => ({ gx, gy });
const ctx = (over = {}) => ({ reactor: cell(5, 5), target: cell(6, 5), allies: [], ...over });

describe("tossCellsInReach", () => {
  it("every square within `reach` of the reactor, minus the reactor's and the target's own", () => {
    const cells = tossCellsInReach(cell(5, 5), cell(6, 5), 1);
    expect(cells).toHaveLength(7); // 8 neighbours, less the target's
    expect(cells.some((c) => c.gx === 5 && c.gy === 5)).toBe(false);
    expect(cells.some((c) => c.gx === 6 && c.gy === 5)).toBe(false);
  });
  it("reach 2 spans a 5x5 block (24 squares, less the target's)", () => {
    expect(tossCellsInReach(cell(5, 5), cell(6, 5), 2)).toHaveLength(23);
  });
  it("reach 0 or unreadable gives nothing", () => {
    expect(tossCellsInReach(cell(5, 5), cell(6, 5), 0)).toEqual([]);
    expect(tossCellsInReach(cell(5, 5), cell(6, 5), undefined)).toEqual([]);
  });
});

describe("pickTossCell", () => {
  it("returns null with no free cell", () => {
    expect(pickTossCell([], ctx())).toBeNull();
    expect(pickTossCell(null, ctx())).toBeNull();
  });
  it("takes the first free cell in row then column order when none is flanked", () => {
    expect(pickTossCell([cell(6, 6), cell(4, 4), cell(5, 4), cell(4, 6)], ctx())).toEqual(cell(4, 4));
  });
  it("never returns the target's own cell or the reactor's", () => {
    expect(pickTossCell([cell(6, 5), cell(5, 5)], ctx())).toBeNull();
    expect(pickTossCell([cell(6, 5), cell(7, 7)], ctx())).toEqual(cell(7, 7));
  });
  it("prefers a cell with an ally on the opposite side of it from the reactor", () => {
    // reactor (5,5); an ally at (7,5): the cell (6,5)... is the target's own, so use (6,4) with an ally at (7,3).
    const allies = [cell(7, 3)];
    const picked = pickTossCell([cell(4, 4), cell(6, 4), cell(5, 4)], ctx({ allies }));
    expect(picked).toEqual(cell(6, 4));
  });
  it("an ally not on the opposite side does not make a cell flanked", () => {
    const picked = pickTossCell([cell(4, 4), cell(6, 4)], ctx({ allies: [cell(6, 3)] }));
    expect(picked).toEqual(cell(4, 4)); // (6,3) is beside, not opposite, (6,4)
  });
  it("among several flanked cells it keeps the row-then-column order", () => {
    const allies = [cell(7, 3), cell(3, 3)];
    expect(pickTossCell([cell(6, 4), cell(4, 4)], ctx({ allies }))).toEqual(cell(4, 4));
  });
  it("does not mutate its inputs", () => {
    const cells = [cell(6, 6), cell(4, 4)];
    pickTossCell(cells, ctx());
    expect(cells).toEqual([cell(6, 6), cell(4, 4)]);
  });
});
