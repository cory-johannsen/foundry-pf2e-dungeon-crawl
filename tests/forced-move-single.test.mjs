// #3671: the single-creature forced move primitive (Warding Shift). Written FIRST (red captured before scripts/forced-move-single.mjs existed).
// Live shapes (plan table): a combatant's token is a TokenDocument with x/y px, width/height squares, elevation; cells are { gx, gy }; the scene grid is
// grid.size px. The leaf is pure: every read comes through `deps`.
import { describe, it, expect, vi } from "vitest";
import { neighbourCells, directionName, chooseForcedCell, stepInto, moveCreatureTo } from "../scripts/forced-move-single.mjs";

const G = 100;
const tokenAt = (gx, gy, size = 1) => ({ x: gx * G, y: gy * G, width: size, height: size, elevation: 0 });
const mk = (id, gx, gy, size = 1) => ({ id, name: id, isDefeated: false, token: tokenAt(gx, gy, size), actor: { id, type: "npc" } });
const cellKey = (c) => `${c.gx},${c.gy}`;

/** deps with every neighbour legal, no foes reaching, and no other ally: override one read per test. */
const depsOf = (over = {}) => ({
  gridSize: G,
  isFree: () => true,
  wallBetween: () => false,
  isHazard: () => false,
  isLava: () => false,
  foesReaching: () => 0,
  nearestAllyDistance: () => Infinity,
  ...over,
});

describe("neighbourCells / directionName", () => {
  it("the 8 neighbours in row-major order from the north-west, never the cell itself", () => {
    expect(neighbourCells({ gx: 5, gy: 5 }).map(cellKey)).toEqual(["4,4", "5,4", "6,4", "4,5", "6,5", "4,6", "5,6", "6,6"]);
  });
  it("names the direction of a one-square offset (north is gy - 1)", () => {
    expect(directionName({ gx: 5, gy: 5 }, { gx: 5, gy: 4 })).toBe("north");
    expect(directionName({ gx: 5, gy: 5 }, { gx: 6, gy: 6 })).toBe("south-east");
    expect(directionName({ gx: 5, gy: 5 }, { gx: 4, gy: 5 })).toBe("west");
  });
});

describe("chooseForcedCell", () => {
  const ally = mk("ally", 5, 5);
  const user = mk("user", 4, 5);
  const pick = (over = {}, extra = {}) => chooseForcedCell({ ally, user, foes: [mk("f", 9, 9)], allies: [], deps: depsOf(over), ...extra });

  it("with every neighbour free and equal it takes the first cell in row-major order, exactly one square from the ally", () => {
    const r = pick();
    expect(cellKey(r.cell)).toBe("4,4");
    expect(r.direction).toBe("north-west");
    expect(r.from).toEqual({ gx: 5, gy: 5 }); // the ally's own square: the one the user may Step into
    expect(Math.max(Math.abs(r.cell.gx - 5), Math.abs(r.cell.gy - 5))).toBe(1);
  });
  it("prefers the cell with the fewest foes able to reach the ally there", () => {
    const r = pick({ foesReaching: (cell) => (cellKey(cell) === "6,6" ? 0 : 2) });
    expect(cellKey(r.cell)).toBe("6,6");
  });
  it("breaks a foes tie by the cell nearest another ally, then row-major order", () => {
    const near = (cell) => (cellKey(cell) === "6,5" ? 5 : 15);
    expect(cellKey(pick({ nearestAllyDistance: near }).cell)).toBe("6,5");
    expect(cellKey(pick({ nearestAllyDistance: () => 10 }).cell)).toBe("4,4");
  });
  it("never chooses an occupied, walled, hazard, lava or off-scene cell", () => {
    const bad = new Set(["4,4", "5,4", "6,4", "4,5", "6,5", "4,6"]);
    for (const [name, over] of [
      ["occupied", { isFree: (c) => !bad.has(cellKey(c)) }],
      ["walled", { wallBetween: (_a, c) => bad.has(cellKey(c)) }],
      ["hazard", { isHazard: (c) => bad.has(cellKey(c)) }],
      ["lava", { isLava: (c) => bad.has(cellKey(c)) }],
      ["barred terrain (chasm, deep water, forbidden)", { isBarred: (c) => bad.has(cellKey(c)) }],
    ]) {
      expect(cellKey(pick(over).cell), name).toBe("5,6");
    }
  });
  it("is null when every neighbour is blocked, and for a missing ally or deps", () => {
    expect(pick({ isFree: () => false })).toBeNull();
    expect(chooseForcedCell({ ally: null, user, foes: [], allies: [], deps: depsOf() })).toBeNull();
    expect(chooseForcedCell({ ally, user, foes: [], allies: [], deps: null })).toBeNull();
  });
  it("never throws on a throwing read (it fails closed: no cell)", () => {
    expect(pick({ isFree: () => { throw new Error("x"); } })).toBeNull();
  });
  it("passes the ally itself to the reads (a Large ally is checked by its whole footprint)", () => {
    const seen = [];
    pick({ isFree: (cell, creature) => { seen.push(creature.id); return true; } });
    expect(new Set(seen)).toEqual(new Set(["ally"]));
  });
});

describe("stepInto", () => {
  const user = mk("user", 4, 5);
  const here = { gx: 4, gy: 5 };
  const vacated = { gx: 5, gy: 5 };
  const decide = (reach, hazard = false) => stepInto(user, vacated, { foes: [mk("f", 9, 9)], userCell: here, isHazard: () => hazard, foesReaching: (cell) => reach[cellKey(cell)] ?? 0 });
  it("steps when the vacated square has equal or fewer foes in reach and is not a hazard", () => {
    expect(decide({ "4,5": 1, "5,5": 1 })).toEqual({ step: true });
    expect(decide({ "4,5": 2, "5,5": 0 })).toEqual({ step: true });
  });
  it("stays when the vacated square has more foes in reach", () => {
    expect(decide({ "4,5": 0, "5,5": 1 })).toEqual({ step: false });
  });
  it("stays when the vacated square is a hazard; never throws", () => {
    expect(decide({}, true)).toEqual({ step: false });
    expect(stepInto(user, vacated, { foes: [], userCell: here, isHazard: () => { throw new Error("x"); }, foesReaching: () => 0 })).toEqual({ step: false });
  });
});

describe("moveCreatureTo", () => {
  it("places the token with ONE scripted write at the cell's pixels and returns true", async () => {
    const move = vi.fn(async () => {});
    const token = tokenAt(1, 1);
    expect(await moveCreatureTo(token, { gx: 3, gy: 2 }, G, { move })).toBe(true);
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith(token, 300, 200);
  });
  it("returns false, without throwing, when the write throws", async () => {
    const move = vi.fn(async () => { throw new Error("no"); });
    const err = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await moveCreatureTo(tokenAt(1, 1), { gx: 3, gy: 2 }, G, { move })).toBe(false);
    err.mockRestore();
  });
  it("by default uses the token's own v14 displace move (a wall-free scripted placement), else a teleport update", async () => {
    const t1 = { ...tokenAt(1, 1), move: vi.fn(async () => {}), update: vi.fn(async () => {}) };
    await moveCreatureTo(t1, { gx: 3, gy: 2 }, G);
    expect(t1.move).toHaveBeenCalledWith({ x: 300, y: 200, action: "displace" }, { pf2edcScripted: true });
    expect(t1.update).not.toHaveBeenCalled();
    const t2 = { ...tokenAt(1, 1), update: vi.fn(async () => {}) };
    await moveCreatureTo(t2, { gx: 3, gy: 2 }, G);
    expect(t2.update).toHaveBeenCalledWith({ x: 300, y: 200 }, { pf2edcScripted: true });
  });
  it("returns false for a missing token or cell", async () => {
    expect(await moveCreatureTo(null, { gx: 1, gy: 1 }, G)).toBe(false);
    expect(await moveCreatureTo(tokenAt(1, 1), null, G)).toBe(false);
  });
});
