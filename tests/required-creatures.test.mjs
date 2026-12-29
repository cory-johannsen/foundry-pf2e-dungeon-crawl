// #4147: the pure plan of which combat room gets which "required enemy". Made-up creature names (public repo).
import { describe, it, expect } from "vitest";
import { planRequiredCreatures } from "../scripts/required-creatures.mjs";
import { xpFor } from "../scripts/encounter-roster.mjs";
import { pinnedXp } from "../scripts/encounter-pins.mjs";

const PARTY = 3;
const pin = (id, level, count = 1) => ({ pack: "test.pack", id, name: id, level, count });
const room = (id, rank, over = {}) => ({ id, kind: "combat", isGoal: false, rank, ...over });
const ROOMS = [
  { id: "room-entry", kind: "safe_entry", isGoal: false, rank: 0 },
  room("c1", 1), room("c2", 2), room("c3", 3),
  { id: "t1", kind: "trap", isGoal: false, rank: 4 },
  room("boss", 5, { isGoal: true }),
];
const CAPS = { c1: 40, c2: 60, c3: 80, boss: 120 };
const caps = (r) => CAPS[r.id];
const plan = (pins, over = {}) => planRequiredCreatures({ pins, rooms: ROOMS, partyLevel: PARTY, partySize: 4, difficulty: "moderate", seed: "s1", caps, ...over });
const total = (r, key) => Object.values(r.byRoom).flat().filter((p) => p.id === key).reduce((n, p) => n + p.count, 0) + r.remainder.filter((p) => p.id === key).reduce((n, p) => n + p.count, 0);

describe("planRequiredCreatures (#4147)", () => {
  it("assigns every pin deterministically for a seed", () => {
    const pins = [pin("a", 3, 2), pin("b", 3, 2), pin("c", 2, 1)];
    expect(plan(pins)).toEqual(plan(pins));
    const other = plan(pins, { seed: "s2" });
    expect(Object.values(other.byRoom).flat().reduce((n, p) => n + p.count, 0)).toBe(5); // a different seed still places everything
  });
  it("the highest-level pin goes to the boss room first", () => {
    const r = plan([pin("small", 1), pin("big", 6)]);
    expect(r.byRoom.boss.map((p) => p.id)).toContain("big");
  });
  it("the highest-level pin takes the boss room even when another room has more headroom", () => {
    const r = plan([pin("small", 1), pin("big", 4)], { caps: (q) => ({ c1: 40, c2: 60, c3: 120, boss: 100 })[q.id] }); // c3 is roomier than the boss room
    expect(r.byRoom.boss.map((p) => p.id)).toContain("big");
    expect(r.byRoom.c3?.map((p) => p.id) ?? []).not.toContain("big");
  });
  it("a pin goes to the room with the most headroom left", () => {
    const r = plan([pin("x", 4), pin("y", 3, 1)], { rooms: ROOMS.filter((q) => q.id !== "boss") });
    expect(r.byRoom.c3.map((p) => p.id)).toContain("x"); // c3 has the largest cap
    expect(Object.keys(r.byRoom).sort()).toEqual(["c2", "c3"].sort()); // the second takes the next-roomiest (80-40=40 < 60)
  });
  it("a pin that fits no cap goes to the roomiest room and warns overBudget", () => {
    const huge = pin("huge", 12, 1); // xpFor clamps at +4 = 160 > every cap
    expect(xpFor(huge.level - PARTY)).toBeGreaterThan(Math.max(...Object.values(CAPS)));
    const r = plan([huge]);
    expect(r.byRoom.boss).toEqual([huge]);
    expect(r.warnings).toEqual([{ kind: "overBudget", pin: huge, roomId: "boss" }]);
    expect(r.remainder).toEqual([]);
  });
  it("a count above what the rooms can hold spreads, and the leftovers become the remainder", () => {
    const r = plan([pin("g", 3, 20)]); // 40 XP each (level == party); 20 of them cannot fit 300 total headroom
    const placed = Object.values(r.byRoom).flat().reduce((n, p) => n + p.count, 0);
    expect(placed).toBeGreaterThan(1);
    expect(Object.keys(r.byRoom).length).toBeGreaterThan(1);
    expect(r.remainder.length).toBe(1);
    expect(placed + r.remainder[0].count).toBe(20);
    for (const [id, pins] of Object.entries(r.byRoom)) expect(pinnedXp(pins, PARTY, xpFor)).toBeLessThanOrEqual(CAPS[id]);
    expect(r.warnings).toEqual([]);
  });
  it("no combat rooms: empty plan, a noCombatRoom warning, all pins in the remainder", () => {
    const pins = [pin("a", 3, 2)];
    const r = plan(pins, { rooms: ROOMS.filter((q) => q.kind !== "combat") });
    expect(r.byRoom).toEqual({});
    expect(r.remainder).toEqual(pins);
    expect(r.warnings).toEqual([{ kind: "noCombatRoom" }]);
  });
  it("an empty pin list plans nothing and warns of nothing, even with no combat room", () => {
    expect(plan([], { rooms: [] })).toEqual({ byRoom: {}, remainder: [], warnings: [] });
  });
  it("one combat room takes every pin; a dungeon with no boss room still places every pin", () => {
    const r = plan([pin("a", 1), pin("b", 1)], { rooms: [room("only", 1)], caps: () => 200 });
    expect(r.byRoom.only.map((p) => p.id).sort()).toEqual(["a", "b"]);
    expect(r.remainder).toEqual([]);
  });
  it("the plan never places more than count of a creature in total", () => {
    for (const n of [1, 3, 7, 20]) {
      const r = plan([pin("a", 3, n), pin("b", 5, n)]);
      expect(total(r, "a")).toBe(n);
      expect(total(r, "b")).toBe(n);
    }
  });
  it("a room's pins merge by creature (one row per creature, summed count)", () => {
    const r = plan([pin("a", 1, 3)], { rooms: [room("only", 1)], caps: () => 500 });
    expect(r.byRoom.only).toEqual([pin("a", 1, 3)]);
  });
});
