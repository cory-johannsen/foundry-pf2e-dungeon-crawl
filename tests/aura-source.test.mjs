import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  deployedAuraSource, deployAura, recallAura, auraCenterPoint, candidateHaloSquares, haloSquareLegal,
  recallAllAuras, recallAuraOfDefeated, recallAuraOfDeletedToken, sweepDanglingAuras,
} from "../scripts/aura-source.mjs";
import { pf2eDistanceFeet, auraCenterOf, resolveAreaHealRecipients } from "../scripts/dungeon-combat.mjs";

// #1078: the movable aura source (Direct Halo).
const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;

function makeActor(flags = {}) {
  const store = { ...flags };
  return {
    id: "a1", name: "Dragon",
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    store,
  };
}
function makeScene() {
  const lights = new Map();
  let n = 0;
  const scene = {
    id: "s1", grid: { size: GRID, distance: 5 }, lights,
    createEmbeddedDocuments: vi.fn(async (type, data) => data.map((d) => { const doc = { id: `L${++n}`, ...d }; lights.set(doc.id, doc); return doc; })),
    deleteEmbeddedDocuments: vi.fn(async (type, ids) => { for (const id of ids) lights.delete(id); return []; }),
  };
  return scene;
}
const dist = (a, b) => pf2eDistanceFeet(a, b, GRID, 5);

describe("deployAura / recallAura / deployedAuraSource", () => {
  it("deploy writes the flags and a marker light; the center reads back as a 1x1 point", async () => {
    const actor = makeActor();
    const scene = makeScene();
    await deployAura(actor, scene, { x: 500, y: 300 });
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledWith("AmbientLight", [expect.objectContaining({ x: 550, y: 350 })]);
    expect(actor.store.auraSource).toMatchObject({ type: "point", x: 500, y: 300, markerId: "L1" });
    expect(actor.store.auraDisplaced).toBe(true);
    expect(deployedAuraSource(actor, scene)).toEqual({ x: 500, y: 300, markerId: "L1" });
    expect(auraCenterPoint(actor, scene)).toEqual({ x: 500, y: 300, width: 1, height: 1 });
  });

  it("recall removes the marker and flags, and a second recall is a no-op", async () => {
    const actor = makeActor();
    const scene = makeScene();
    await deployAura(actor, scene, { x: 500, y: 300 });
    expect(await recallAura(actor, scene)).toBe(true);
    expect(scene.lights.size).toBe(0);
    expect(actor.store.auraSource).toBeUndefined();
    expect(actor.store.auraDisplaced).toBeUndefined();
    expect(await recallAura(actor, scene)).toBe(false);
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("deploying while already out moves the halo (old marker removed)", async () => {
    const actor = makeActor();
    const scene = makeScene();
    await deployAura(actor, scene, { x: 100, y: 100 });
    await deployAura(actor, scene, { x: 900, y: 900 });
    expect([...scene.lights.keys()]).toEqual(["L2"]);
    expect(actor.store.auraSource).toMatchObject({ x: 900, y: 900, markerId: "L2" });
  });

  it("a marker deleted by hand reads as not deployed and cleans the flags", async () => {
    const actor = makeActor();
    const scene = makeScene();
    await deployAura(actor, scene, { x: 500, y: 300 });
    scene.lights.clear();
    expect(deployedAuraSource(actor, scene)).toBeNull();
    expect(auraCenterPoint(actor, scene)).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(actor.store.auraSource).toBeUndefined();
    expect(actor.store.auraDisplaced).toBeUndefined();
  });

  it("a failed marker creation leaves nothing written", async () => {
    const actor = makeActor();
    const scene = makeScene();
    scene.createEmbeddedDocuments = vi.fn(async () => []);
    await expect(deployAura(actor, scene, { x: 1, y: 1 })).rejects.toThrow(/not created/);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });

  it("a failed flag write removes the marker again", async () => {
    const actor = makeActor();
    const scene = makeScene();
    actor.setFlag = vi.fn(async () => { throw new Error("nope"); });
    await expect(deployAura(actor, scene, { x: 1, y: 1 })).rejects.toThrow("nope");
    expect(scene.lights.size).toBe(0);
  });
});

describe("cleanup", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("defeat, token deletion and combat end recall the halo; a dangling displaced flag is swept at turn start", async () => {
    const scene = makeScene();
    const mk = async () => { const a = makeActor(); await deployAura(a, scene, { x: 100, y: 100 }); return a; };
    const a1 = await mk();
    await recallAuraOfDefeated({ actor: a1, combat: { scene } }, { defeated: true });
    expect(a1.store.auraSource).toBeUndefined();

    const a2 = await mk();
    await recallAuraOfDefeated({ actor: a2, combat: { scene } }, { initiative: 3 });
    expect(a2.store.auraSource).toBeDefined();
    await recallAuraOfDeletedToken({ actor: a2, parent: scene });
    expect(a2.store.auraSource).toBeUndefined();

    const a3 = await mk();
    await recallAllAuras({ scene, combatants: [{ actor: a3 }, { actor: null }] });
    expect(a3.store.auraSource).toBeUndefined();
    expect(scene.lights.size).toBe(0);

    const a4 = makeActor({ auraDisplaced: true });
    await sweepDanglingAuras({ scene, combatants: [{ actor: a4 }] });
    expect(a4.store.auraDisplaced).toBeUndefined();
  });
});

describe("auraCenterOf and the Halo Pulse recipients follow the halo", () => {
  const tok = (x, y) => ({ x, y, width: 1, height: 1, disposition: -1 });
  const mkCombatant = (id, x, y, extra = {}) => ({ id, token: tok(x, y), actor: { type: "npc", ...extra.actor }, isDefeated: false, ...extra });
  it("is the token while nothing is deployed, the point while deployed, and the token again after recall", async () => {
    const scene = makeScene();
    const actor = makeActor();
    const dragon = mkCombatant("d", 0, 0, { combat: { scene } });
    dragon.actor = Object.assign(actor, { type: "npc" });
    expect(auraCenterOf(dragon)).toBe(dragon.token);
    await deployAura(actor, scene, { x: 1000, y: 0 });
    expect(auraCenterOf(dragon)).toEqual({ x: 1000, y: 0, width: 1, height: 1 });
    await recallAura(actor, scene);
    expect(auraCenterOf(dragon)).toBe(dragon.token);
  });
  it("after the marker is deleted by hand the aura is centered on the dragon again", async () => {
    const scene = makeScene();
    const actor = makeActor();
    const dragon = mkCombatant("d", 0, 0, { combat: { scene } });
    dragon.actor = Object.assign(actor, { type: "npc" });
    await deployAura(actor, scene, { x: 1000, y: 0 });
    scene.lights.clear();
    expect(auraCenterOf(dragon)).toBe(dragon.token);
  });
  it("recipients are those near the halo, not near the dragon", async () => {
    const scene = makeScene();
    const actor = makeActor();
    const dragon = mkCombatant("d", 0, 0, { combat: { scene } });
    dragon.actor = Object.assign(actor, { type: "npc" });
    const nearDragon = mkCombatant("n", 100, 0);
    const nearHalo = mkCombatant("h", 1100, 0);
    const combat = { scene, combatants: [dragon, nearDragon, nearHalo] };
    expect(resolveAreaHealRecipients(combat, dragon, 10).allies.concat(resolveAreaHealRecipients(combat, dragon, 10).enemies).map((c) => c.id)).toEqual(["n"]);
    await deployAura(actor, scene, { x: 1000, y: 0 });
    const r = resolveAreaHealRecipients(combat, dragon, 10);
    expect([...r.allies, ...r.enemies].map((c) => c.id)).toEqual(["h"]);
  });
});

describe("haloBoard (dungeon-combat wiring)", () => {
  beforeEach(() => {
    globalThis.CONST = {
      WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
      WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
      WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
    };
  });
  const mk = (id, gx, gy, disposition) => ({ id, isDefeated: false, token: { x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition }, actor: { type: "npc" }, getFlag: () => undefined });
  it("splits allies from everyone else, drops the defeated, and blocks line of effect at a wall but not at a creature", async () => {
    const { haloBoard } = await import("../scripts/dungeon-combat.mjs");
    const dragon = mk("d", 2, 2, -1);
    const friend = mk("f", 3, 2, -1);
    const foe = mk("e", 4, 2, 1);
    const dead = { ...mk("x", 5, 2, -1), isDefeated: true };
    const wall = { move: 20, door: 0, ds: 0, c: [6 * GRID, 0, 6 * GRID, 5 * GRID] };
    const combat = { id: "c", combatants: [dragon, friend, foe, dead], getFlag: () => undefined, scene: { grid: { size: GRID, distance: 5 }, walls: { contents: [wall] }, regions: [] } };
    const board = haloBoard(combat, dragon);
    expect(board.allies.map((c) => c.id)).toEqual(["f"]);
    expect(board.enemies.map((c) => c.id)).toEqual(["e"]);
    expect(board.origin).toMatchObject({ x: 200, y: 200 });
    expect(board.lineOfEffect({ gx: 2, gy: 2 }, { gx: 5, gy: 2 })).toBe(true); // creatures in between do not block
    expect(board.lineOfEffect({ gx: 2, gy: 2 }, { gx: 7, gy: 2 })).toBe(false); // the wall at x=600 does
  });
});

describe("candidateHaloSquares", () => {
  const fp = (id, gx, gy) => ({ id, x: gx * GRID, y: gy * GRID, width: 1, height: 1 });
  const open = () => true;
  const board = (over = {}) => ({
    gridSize: GRID, gridDistanceFt: 5, origin: fp("dragon", 10, 10), lineOfEffect: open, distanceFeet: dist,
    allies: [], enemies: [], ...over,
  });

  it("ranks by allies minus enemies and honors the aura radius", () => {
    // allies clustered 8 squares east, one enemy among them; aura radius 10 ft (2 squares)
    const b = board({
      allies: [fp("a1", 18, 10), fp("a2", 19, 10), fp("a3", 18, 11)],
      enemies: [fp("e1", 26, 10)],
    });
    const out = candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 10 });
    expect(out.length).toBeGreaterThan(0);
    expect(out[0]).toMatchObject({ allies: 3, enemies: 0, score: 3 });
    expect(out.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < out.length; i += 1) expect(out[i].score).toBeLessThanOrEqual(out[i - 1].score);
  });

  it("returns squares with distinct audiences only", () => {
    const b = board({ allies: [fp("a1", 15, 10)] });
    const out = candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 10 });
    expect(out).toHaveLength(1); // every qualifying square covers the same single ally
  });

  it("never offers a square beyond range", () => {
    const b = board({ allies: [fp("a1", 40, 10)] });
    expect(candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 10 }).every((s) => s.distanceFeet <= 90)).toBe(true);
    // the ally is 30 squares (150 ft) away: a square within 10 ft of it is at least 120 ft away
    expect(candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 10 })).toEqual([]);
  });

  it("never offers a square without line of effect (a wall blocks, creatures do not)", () => {
    const b = board({ allies: [fp("a1", 18, 10)], lineOfEffect: (from, to) => to.gx <= 14 });
    const out = candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 20 });
    expect(out.length).toBeGreaterThan(0);
    for (const s of out) expect(s.gx).toBeLessThanOrEqual(14);
    expect(candidateHaloSquares(board({ allies: [fp("a1", 18, 10)], lineOfEffect: () => false }), { rangeFeet: 90, auraRadiusFeet: 20 })).toEqual([]);
  });

  it("does not offer a halo that beats nothing: allies already in the dragon's own aura", () => {
    const b = board({ allies: [fp("a1", 11, 10)] });
    expect(candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 10 })).toEqual([]);
  });

  it("does not offer a net-negative or ally-less square", () => {
    // enemies hug the ally on both sides: any square that reaches the ally also reaches an enemy
    const b = board({ allies: [fp("a1", 18, 10)], enemies: [fp("e1", 17, 10), fp("e2", 19, 10), fp("e3", 18, 11), fp("e4", 18, 9)] });
    expect(candidateHaloSquares(b, { rangeFeet: 90, auraRadiusFeet: 20 })).toEqual([]);
  });

  it("haloSquareLegal checks range and line of effect", () => {
    const b = board({ lineOfEffect: (from, to) => to.gx < 20 });
    expect(haloSquareLegal(b, { x: 1500, y: 1000 }, { rangeFeet: 90 })).toBe(true);
    expect(haloSquareLegal(b, { x: 2500, y: 1000 }, { rangeFeet: 90 })).toBe(false); // 75 ft but wall
    expect(haloSquareLegal(board(), { x: 3000, y: 1000 }, { rangeFeet: 90 })).toBe(false); // 100 ft
  });
});
