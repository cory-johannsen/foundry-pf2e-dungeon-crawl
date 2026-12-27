// #1043: the pure terrain planner: determinism, an isolated PRNG stream, door connectivity, the budget and the room-kind rules.
import { describe, it, expect, vi } from "vitest";
import { planRoomTerrain, planCorridorRubble, doorsConnected, TERRAIN_TABLE, BLOCKING_KINDS, MAX_FLOOR_FRACTION, MAX_ZONES, MAX_CORRIDOR_PATCH, NEW_RUN_TERRAIN_VERSION } from "../scripts/room-terrain.mjs";

const THEMES = Object.keys(TERRAIN_TABLE);
const KINDS = ["combat", "boss", "treasure", "skill_challenge", "puzzle", "narrative"];
const key = (x, y) => `${x},${y}`;
const roomOf = (i) => {
  const size = i % 4 === 0 ? 12 : 6;
  const rect = { gx: 300 + (i % 7) * 20, gy: (i % 11) * 20, gw: size, gh: size };
  // doors: the north row opening (incoming) and a south and an east doorway, like generated rooms
  const doors = [
    { gx: rect.gx + 1 + (i % (size - 2)), gy: rect.gy },
    { gx: rect.gx + ((i * 3) % size), gy: rect.gy + size - 1 },
    ...(i % 3 === 0 ? [{ gx: rect.gx + size - 1, gy: rect.gy + 1 + (i % (size - 2)) }] : []),
  ];
  return { seed: `seed-${i % 17}`, roomId: `room-${i}`, kind: KINDS[i % KINDS.length], theme: THEMES[i % THEMES.length], rect, doors, reserved: [{ gx: rect.gx + 2, gy: rect.gy + 2 }] };
};
const floorOf = (rect) => {
  const f = [];
  for (let y = rect.gy; y < rect.gy + rect.gh; y++) for (let x = rect.gx; x < rect.gx + rect.gw; x++) f.push([x, y]);
  return f;
};

describe("the planner is pure, seeded and isolated", () => {
  it("gives the same zones for the same input and a stable shape", () => {
    const a = planRoomTerrain(roomOf(5));
    expect(planRoomTerrain(roomOf(5))).toEqual(a);
    expect(NEW_RUN_TERRAIN_VERSION).toBe(1);
  });
  it("draws only from its own stream: the global random and a different room's input never change a room's terrain", () => {
    const spy = vi.spyOn(Math, "random");
    const before = planRoomTerrain(roomOf(9));
    planRoomTerrain(roomOf(10));
    const after = planRoomTerrain(roomOf(9));
    expect(after).toEqual(before);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it("a different seed or room id changes the terrain somewhere across rooms", () => {
    const base = Array.from({ length: 40 }, (_, i) => JSON.stringify(planRoomTerrain(roomOf(i * 4 + 1))));
    const other = Array.from({ length: 40 }, (_, i) => JSON.stringify(planRoomTerrain({ ...roomOf(i * 4 + 1), seed: "other" })));
    expect(other).not.toEqual(base);
  });
});

describe("over 500 seeded rooms", () => {
  const rooms = Array.from({ length: 500 }, (_, i) => roomOf(i));
  const plans = rooms.map((r) => ({ r, plan: planRoomTerrain(r) }));

  it("every door pair stays connected and every reserved cell stays clear of a blocking zone", () => {
    for (const { r, plan } of plans) {
      const blocked = new Set();
      for (const z of plan.zones) {
        const blocks = z.kind === "chasm" || z.kind === "stone" || (z.kind === "water" && z.depth === "deep");
        if (blocks) for (const [x, y] of z.cells) blocked.add(key(x, y));
      }
      expect(doorsConnected(floorOf(r.rect), r.doors, blocked), r.roomId).toBe(true);
      for (const c of r.reserved) expect(blocked.has(key(c.gx, c.gy)), `${r.roomId} reserved`).toBe(false);
      for (const d of r.doors) for (const [x, y] of blocked.keys ? [...blocked].map((k) => k.split(",").map(Number)) : []) expect(Math.max(Math.abs(x - d.gx), Math.abs(y - d.gy)) > 1, `${r.roomId} door ring`).toBe(true);
    }
  });
  it("at most 25% of the floor and two zones (a chasm's climbable wall rides on the chasm)", () => {
    for (const { r, plan } of plans) {
      const real = plan.zones.filter((z) => z.kind !== "climbable");
      expect(real.length).toBeLessThanOrEqual(MAX_ZONES);
      const cells = new Set(real.flatMap((z) => z.cells.map(([x, y]) => key(x, y))));
      expect(cells.size).toBeLessThanOrEqual(Math.floor(r.rect.gw * r.rect.gh * MAX_FLOOR_FRACTION));
      for (const z of plan.zones) for (const [x, y] of z.cells) expect(x >= r.rect.gx && x < r.rect.gx + r.rect.gw && y >= r.rect.gy && y < r.rect.gy + r.rect.gh).toBe(true);
    }
  });
  it("zones carry only features their theme allows, and the variety is real", () => {
    const seen = new Set();
    for (const { r, plan } of plans) {
      for (const z of plan.zones) {
        seen.add(z.kind);
        const base = z.kind === "climbable" ? "chasm" : z.kind;
        expect(TERRAIN_TABLE[r.theme], `${r.roomId} ${z.kind}`).toContain(base);
      }
    }
    for (const k of ["rubble", "water", "chasm", "stone", "climbable"]) expect(seen.has(k), k).toBe(true);
    expect(plans.some(({ plan }) => plan.zones.length === 0)).toBe(true);
    expect(plans.some(({ plan }) => plan.zones.filter((z) => z.kind !== "climbable").length === 2)).toBe(true);
  });
  it("the first (safe entry) room, safe-rest rooms and rooms that may host a hazard get none; treasure only rubble and stone; other kinds only passable water or rubble", () => {
    for (const { r } of plans) {
      expect(planRoomTerrain({ ...r, kind: "safe_entry" }).zones).toEqual([]);
      expect(planRoomTerrain({ ...r, kind: "safe_rest" }).zones).toEqual([]);
      expect(planRoomTerrain({ ...r, hasTrap: true }).zones).toEqual([]);
    }
    for (const { r, plan } of plans) {
      if (r.kind === "treasure") for (const z of plan.zones) expect(["rubble", "stone"]).toContain(z.kind);
      if (["skill_challenge", "puzzle", "narrative"].includes(r.kind)) for (const z of plan.zones) expect(z.kind === "rubble" || (z.kind === "water" && z.depth === "shallow")).toBe(true);
    }
  });
  it("a chasm always comes with climbable walls that are cells of the chasm", () => {
    let chasms = 0;
    for (const { plan } of plans) {
      const chasm = plan.zones.find((z) => z.kind === "chasm");
      if (!chasm) continue;
      chasms++;
      const wall = plan.zones.find((z) => z.kind === "climbable");
      expect(wall).toBeTruthy();
      const own = new Set(chasm.cells.map(([x, y]) => key(x, y)));
      for (const [x, y] of wall.cells) expect(own.has(key(x, y))).toBe(true);
    }
    expect(chasms).toBeGreaterThan(10);
  });
  it("lava is never planned and blocking kinds are the documented ones", () => {
    expect(plans.every(({ plan }) => plan.zones.every((z) => z.kind !== "lava"))).toBe(true);
    expect([...BLOCKING_KINDS]).toEqual(["chasm", "stone", "water-deep"]);
  });
});

describe("edge cases", () => {
  it("a room too small for a blocking zone gets no blocking zone (and never throws)", () => {
    const tiny = { seed: "s", roomId: "t", kind: "combat", theme: "beast", rect: { gx: 0, gy: 0, gw: 2, gh: 2 }, doors: [{ gx: 0, gy: 0 }, { gx: 1, gy: 1 }], reserved: [] };
    for (let i = 0; i < 40; i++) {
      const plan = planRoomTerrain({ ...tiny, roomId: `t${i}` });
      expect(plan.zones.filter((z) => ["chasm", "stone"].includes(z.kind) || (z.kind === "water" && z.depth === "deep"))).toEqual([]);
    }
  });
  it("an unknown theme or kind or a missing rect plans nothing", () => {
    const r = roomOf(1);
    expect(planRoomTerrain({ ...r, theme: "nope" }).zones).toEqual([]);
    expect(planRoomTerrain({ ...r, kind: "nope" }).zones).toEqual([]);
    expect(planRoomTerrain({ ...r, rect: undefined }).zones).toEqual([]);
    expect(planRoomTerrain().zones).toEqual([]);
  });
  it("doorsConnected: a wall of blocked cells splits two doors; a blocked or off-floor door is not connected", () => {
    const cells = [];
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) cells.push([x, y]);
    const doors = [[0, 0], [2, 2]];
    expect(doorsConnected(cells, doors, new Set())).toBe(true);
    expect(doorsConnected(cells, doors, new Set(["1,0", "1,1", "1,2"]))).toBe(false);
    expect(doorsConnected(cells, doors, new Set(["1,1"]))).toBe(true);
    expect(doorsConnected(cells, [[0, 0], [5, 5]], new Set())).toBe(false);
    expect(doorsConnected(cells, [[0, 0]], new Set(["0,0"]))).toBe(false);
  });
});

describe("planCorridorRubble", () => {
  const seg = [{ x1: 10, y1: 5, x2: 30, y2: 5 }, { x1: 30, y1: 5, x2: 30, y2: 12 }];
  // a long single segment with NO door or transit: its two end cells (the corner joins) must still stay clear
  it("never puts rubble on a segment's end cells even with no door listed", () => {
    for (let i = 0; i < 600; i++) {
      for (const z of planCorridorRubble({ seed: "e", edgeId: `x${i}`, segments: [{ x1: 0, y1: 0, x2: 5, y2: 0 }] }).zones) {
        const xs = z.cells.map(([x]) => x);
        expect(Math.min(...xs)).toBeGreaterThan(0);
        expect(Math.max(...xs)).toBeLessThan(5);
      }
    }
  });
  it("is at most one patch of up to 3 cells on a straight segment, never on a door or transit cell, and deterministic", () => {
    let patches = 0;
    for (let i = 0; i < 400; i++) {
      const args = { seed: "s", edgeId: `a${i}->b${i}`, segments: seg, doors: [{ gx: 10, gy: 5 }], transit: [{ gx: 20, gy: 5 }, { gx: 30, gy: 8 }] };
      const plan = planCorridorRubble(args);
      expect(planCorridorRubble(args)).toEqual(plan);
      expect(plan.zones.length).toBeLessThanOrEqual(1);
      for (const z of plan.zones) {
        patches++;
        expect(z.kind).toBe("rubble");
        expect(z.cells.length).toBeLessThanOrEqual(MAX_CORRIDOR_PATCH);
        const ks = z.cells.map(([x, y]) => key(x, y));
        for (const bad of ["10,5", "20,5", "30,8"]) expect(ks).not.toContain(bad);
        const xs = new Set(z.cells.map(([x]) => x));
        const ys = new Set(z.cells.map(([, y]) => y));
        expect(xs.size === 1 || ys.size === 1).toBe(true); // a straight run
      }
    }
    expect(patches).toBeGreaterThan(40);
    expect(patches).toBeLessThan(200);
  });
  it("no straight run of 5 cells or more means no patch; no segments means none", () => {
    expect(planCorridorRubble({ seed: "s", edgeId: "e", segments: [{ x1: 0, y1: 0, x2: 3, y2: 0 }] }).zones).toEqual([]);
    expect(planCorridorRubble({ seed: "s", edgeId: "e" }).zones).toEqual([]);
  });
});
