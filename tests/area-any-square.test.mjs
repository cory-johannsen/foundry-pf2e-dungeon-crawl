import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeAreaPlacements, computeConePlacements } from "../scripts/combat-leaves.mjs";
import { templateAreaNote } from "../scripts/guardian-defenses.mjs";
import { tokenInArea, tokenSquareCentres, AREA_INCLUSION_TEST } from "../scripts/area-inclusion.mjs";
import { guardianWorld, installFoundry } from "./helpers/guardian-world.mjs";
import { troopCombatant, plainCombatant, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4256: Player Core p. 428 (Archives of Nethys, Area): a burst affects "each creature whose space (or even one square of its space) is within the burst" and a
// line "each creature whose space it overlaps". A square is in a template when its CENTRE is (the grid highlight), so the placer tests EVERY square of a token's
// footprint instead of the token's one centre point: a Medium token is exactly as before, a Large (2x2) creature clipped by the edge is now in. Live shapes:
// token documents in grid units (width/height 2 for Large), a template whose `shape.contains(dx, dy)` takes template-local pixels.
let radiusPx;
beforeEach(() => {
  stubGlobals();
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  radiusPx = 20 / 5 * G; // a 20 ft burst
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= radiusPx } }) } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const large = (id, gx, gy, name = id) => { const c = plainCombatant(id, gx, gy, { name }); c.token.width = 2; c.token.height = 2; return c; };
const sceneOf = (combatants) => ({
  id: "c", combatants, getFlag: () => undefined,
  scene: { id: "s", grid: { size: G, distance: 5 }, createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((_r, i) => ({ id: `tpl${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}) },
});
const at = (c) => ({ centerType: "opponent", centerId: c.id, originToken: c.token });

describe("tokenSquareCentres / tokenInArea", () => {
  it("a 1x1 token is its one centre; a 2x2 token is its four square centres; the test name says so", () => {
    expect(AREA_INCLUSION_TEST).toBe("any square");
    expect(tokenSquareCentres({ x: 300, y: 200, width: 1, height: 1 }, 100)).toEqual([{ x: 350, y: 250 }]);
    expect(tokenSquareCentres({ x: 300, y: 200, width: 2, height: 2 }, 100)).toEqual([{ x: 350, y: 250 }, { x: 450, y: 250 }, { x: 350, y: 350 }, { x: 450, y: 350 }]);
    expect(tokenSquareCentres({ x: 0, y: 0 }, 100)).toEqual([{ x: 50, y: 50 }]); // no width/height: one square
  });
  it("a token smaller than a square (a Tiny 0.4 wide) still occupies its one square (added late: mutant M1 survived)", () => {
    expect(tokenSquareCentres({ x: 100, y: 100, width: 0.4, height: 0.4 }, 100)).toEqual([{ x: 150, y: 150 }]);
  });
  it("in the area when ANY square centre is, not when only the token's middle would be", () => {
    const shape = { contains: (dx, dy) => dx >= 0 && dx <= 100 && dy >= 0 && dy <= 100 }; // one square at the origin
    expect(tokenInArea(shape, { x: 0, y: 0 }, { x: 0, y: 0, width: 3, height: 3 }, 100)).toBe(true); // middle of a 3x3 is (150,150): outside; its first square is in
    expect(tokenInArea(shape, { x: 0, y: 0 }, { x: 200, y: 200, width: 2, height: 2 }, 100)).toBe(false);
  });
});

describe("computeAreaPlacements: a Large creature clipped by the burst is affected", () => {
  it("a 2x2 creature whose centre is outside the circle but one square is inside", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" }); // origin (5.5, 5.5) cells
    const big = large("big", 9, 5, "Big"); // squares at cells 9-10: nearest square centre (9.5,5.5) is 4.0 cells = 20 ft away: in; its middle (10,6) is farther
    const medium = plainCombatant("med", 10, 5, { name: "Med" }); // centre 4.5 cells = 22.5 ft: out
    const combat = sceneOf([centre, big, medium]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, big, medium], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0", "big"]);
    expect(p.measure.test).toBe("any square");
    expect(p.measure.rows.find((r) => r.id === "big")).toMatchObject({ inTemplate: true });
    expect(p.measure.rows.find((r) => r.id === "med")).toMatchObject({ inTemplate: false });
  });
  it("a 2x2 creature entirely outside is not affected", async () => {
    const centre = plainCombatant("c0", 5, 5);
    const big = large("big", 11, 5);
    const [p] = await computeAreaPlacements(sceneOf([centre, big]), [at(centre)], [centre, big], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0"]);
  });
  it("Medium creatures are exactly as before (a square is in when its centre is)", async () => {
    const centre = plainCombatant("c0", 5, 5);
    const edge = plainCombatant("edge", 9, 5); // 4 cells = 20 ft: in
    const past = plainCombatant("past", 10, 5);
    const [p] = await computeAreaPlacements(sceneOf([centre, edge, past]), [at(centre)], [centre, edge, past], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0", "edge"]);
  });
  it("allies are tested the same way", async () => {
    const centre = plainCombatant("c0", 5, 5);
    const bigAlly = large("ally", 9, 5);
    const [p] = await computeAreaPlacements(sceneOf([centre, bigAlly]), [at(centre)], [centre], [bigAlly], 20);
    expect(p.affectedAllies.map((o) => o.id)).toEqual(["ally"]);
  });
  it("a troop segment (2x2) clipped by the edge makes the troop affected", async () => {
    const centre = plainCombatant("c0", 5, 5);
    const ant = troopCombatant("ant", [[9, 5], [20, 5]]);
    const [p] = await computeAreaPlacements(sceneOf([centre, ant.combatant]), [at(centre)], [centre, ant.combatant], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0", "ant"]);
    expect(p.measure.rows.find((r) => r.id === "ant" && r.inTemplate).segment).toEqual({ index: 1, count: 2 });
  });
});

describe("computeConePlacements: the same any-square test", () => {
  it("a 2x2 creature with one square in the cone shape is affected", async () => {
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => dx >= 0 && dx <= 420 && Math.abs(dy) <= 60 } }) } };
    const caster = plainCombatant("cas", 0, 5, { name: "Caster" });
    const big = large("big", 4, 5, "Big"); // square centres x 4.5, 5.5 cells -> the nearest square centre is 400 px from the caster: in; the token middle is 450 px: out
    const far = large("far", 7, 5, "Far");
    const combat = sceneOf([caster, big, far]);
    const [p] = await computeConePlacements(combat, caster.token, [big, far], 25);
    expect(p.affected.map((o) => o.id)).toEqual(["big"]);
  });
});

describe("templateAreaNote: a Large bonded host clipped by a placed template", () => {
  const board = () => {
    const w = guardianWorld();
    Object.assign(w.hToken, { x: 400, y: 0, width: 2, height: 2 }); // squares centred (450,50) (550,50) (450,150) (550,150); middle (500,100)
    globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= 120 } }) } };
    return w;
  };
  it("is named when only one square of the host's space is inside (its middle is not)", () => {
    const w = board();
    const note = templateAreaNote({ id: "t", x: 330, y: 50, parent: w.scene }, w.scene); // (450,50) is exactly 120 px away; the middle is 177 px
    expect(note).toMatch(/Chakanaj/);
  });
  it("is not named when every square is outside", () => {
    const w = board();
    expect(templateAreaNote({ id: "t", x: 330, y: 400, parent: w.scene }, w.scene)).toBeNull();
  });
});

// ---- added late, after the change: Spell Crash's cone (a one-shot cone area) tests every square too ----
import { spellCrashVictims } from "../scripts/spellstrike-recharge-feats.mjs";
describe("spellCrashVictims: a Large creature clipped by the cone (added late)", () => {
  it("is caught when one of its squares is in the cone polygon even if its middle is outside", () => {
    const me = plainCombatant("me", 5, 5, { name: "Magus" });
    const big = large("big", 6, 5, "Big"); // adjacent, in front
    const combat = { scene: { grid: { size: G, distance: 5 } }, combatants: [me, big] };
    const core = { creaturesInShapeAt: () => [big], isOpponent: () => true };
    const out = spellCrashVictims(combat, me, "cone", core);
    expect(out.map((c) => c.id)).toEqual(["big"]);
  });
  it("a creature whose middle is outside the cone but one square is inside is caught; one wholly outside is not", () => {
    const me = plainCombatant("me", 5, 5, { name: "Magus" });
    const foe1 = plainCombatant("f1", 9, 5), foe2 = plainCombatant("f2", 9, 6), foe3 = plainCombatant("f3", 9, 4); // the cone faces east
    const clipped = large("clip", 7, 1, "Clipped"); // middle (8,2) cells: 3.5 up, 2.5 east of the Magus (outside the 45 deg wedge); its square (8.5,2.5) is on the edge
    const out = plainCombatant("out", 0, 5, { name: "Out" }); // behind the Magus
    const combat = { scene: { grid: { size: G, distance: 5 } }, combatants: [me, foe1, foe2, foe3, clipped, out] };
    const core = { creaturesInShapeAt: () => [foe1, foe2, foe3, clipped, out], isOpponent: (_cb, _me, c) => ["f1", "f2", "f3"].includes(c.id) }; // only the three foes aim the cone (east)
    const ids = spellCrashVictims(combat, me, "cone", core).map((c) => c.id);
    expect(ids).toContain("clip");
    expect(ids).not.toContain("out");
  });
});
