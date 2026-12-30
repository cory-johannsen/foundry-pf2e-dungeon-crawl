import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeAreaPlacements } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4242: computeAreaPlacements keeps `affected`/`affectedAllies` as they were for a non-troop and adds an OPTIONAL per-placement
// `measure { centre, radiusFeet, rows }` (centre-in-template per token, straight-line centre to centre feet). A troop is affected when ANY of its
// segment token centres is in the template (as creaturesInShapeAt does). Live shapes: a circular template whose `shape.contains(dx, dy)` takes
// template-local pixels (a PIXI circle live; a plain circle closure here), token documents in grid units, the troop's own token repeated in `tokens`.
let radiusPx;
beforeEach(() => {
  stubGlobals();
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  radiusPx = 20 / 5 * G; // a 20 ft burst on a 5 ft grid
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= radiusPx } }) } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const sceneOf = (combatants, { noShape = false } = {}) => {
  if (noShape) globalThis.canvas = { templates: { get: () => null } };
  return {
    id: "c", combatants, getFlag: () => undefined,
    scene: { id: "s", grid: { size: G, distance: 5 }, createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((_r, i) => ({ id: `tpl${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
};
const at = (c) => ({ centerType: "opponent", centerId: c.id, originToken: c.token });

describe("computeAreaPlacements: affected is what it was for non-troops", () => {
  it("foes and allies in the circle, in pool order, by id and name only", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const a = plainCombatant("a", 7, 5, { name: "A" });
    const far = plainCombatant("far", 15, 5, { name: "Far" });
    const ally = plainCombatant("ally", 5, 7, { name: "Ally" });
    const combat = sceneOf([centre, a, far, ally]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, a, far], [ally], 20);
    expect(p.affected).toEqual([{ id: "c0", name: "Centre" }, { id: "a", name: "A" }]);
    expect(p.affectedAllies).toEqual([{ id: "ally", name: "Ally" }]);
  });
});

describe("computeAreaPlacements: the measure", () => {
  it("rows carry side, in-template and straight-line centre distance in feet, nearest first; centre and radius are recorded", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const near = plainCombatant("near", 8, 5, { name: "Near" }); // 15 ft
    const out = plainCombatant("out", 11, 5, { name: "Out" }); // 30 ft
    const ally = plainCombatant("ally", 5, 6, { name: "Ally" }); // 5 ft
    const combat = sceneOf([centre, near, out, ally]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, near, out], [ally], 20);
    expect(p.measure.radiusFeet).toBe(20);
    expect(p.measure.test).toBe("any square"); // the inclusion test the placer uses (#4256; a Medium token is its one square)
    expect(p.measure.centre).toMatchObject({ x: 5.5 * G, y: 5.5 * G, gx: 5, gy: 5 });
    expect(p.measure.rows).toEqual([
      { id: "c0", name: "Centre", side: "foe", inTemplate: true, centreFeet: 0 },
      { id: "ally", name: "Ally", side: "ally", inTemplate: true, centreFeet: 5 },
      { id: "near", name: "Near", side: "foe", inTemplate: true, centreFeet: 15 },
      { id: "out", name: "Out", side: "foe", inTemplate: false, centreFeet: 30 },
    ]);
  });
  it("more than 12 unaffected tokens: every affected row plus the 12 nearest unaffected", async () => {
    const centre = plainCombatant("c0", 0, 0, { name: "Centre" });
    const far = Array.from({ length: 14 }, (_v, i) => plainCombatant(`f${i}`, 10 + i, 0, { name: `F${i}` }));
    const combat = sceneOf([centre, ...far]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, ...far], [], 20);
    const unaffected = p.measure.rows.filter((r) => !r.inTemplate);
    expect(p.measure.rows.filter((r) => r.inTemplate).map((r) => r.id)).toEqual(["c0"]);
    expect(unaffected).toHaveLength(12);
    expect(unaffected.map((r) => r.id)).toEqual(far.slice(0, 12).map((c) => c.id));
  });
  it("no template shape: no measure and nothing affected, exactly as before", async () => {
    const centre = plainCombatant("c0", 5, 5);
    const combat = sceneOf([centre], { noShape: true });
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre], [], 20);
    expect(p.affected).toEqual([]);
    expect(p.measure).toBeUndefined();
  });
});

describe("computeAreaPlacements: a troop is tested per segment token", () => {
  it("one segment centre inside: the troop is affected once, its row names that segment", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const ant = troopCombatant("ant", [[6, 5], [14, 5], [20, 5]]); // 2x2 segments; centres at 7, 15, 21 (cells)
    const combat = sceneOf([centre, ant.combatant]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, ant.combatant], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0", "ant"]);
    const rows = p.measure.rows.filter((r) => r.id === "ant");
    expect(rows.find((r) => r.segment.index === 1)).toMatchObject({ inTemplate: true, segment: { index: 1, count: 3 } });
    expect(rows.filter((r) => r.inTemplate)).toHaveLength(1);
    expect(rows.every((r) => r.segment.count === 3)).toBe(true);
  });
  it("only a LATER segment inside still affects the troop (any segment centre)", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const ant = troopCombatant("ant", [[20, 5], [14, 5], [6, 5]]);
    const combat = sceneOf([centre, ant.combatant]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, ant.combatant], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0", "ant"]);
    expect(p.measure.rows.find((r) => r.id === "ant" && r.inTemplate).segment).toEqual({ index: 3, count: 3 });
  });
  it("no segment inside: not affected; its nearest segment row is listed with in-template false", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const ant = troopCombatant("ant", [[14, 5], [20, 5]]);
    const combat = sceneOf([centre, ant.combatant]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, ant.combatant], [], 20);
    expect(p.affected.map((o) => o.id)).toEqual(["c0"]);
    const rows = p.measure.rows.filter((r) => r.id === "ant");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.inTemplate === false)).toBe(true);
    expect(rows[0].segment.index).toBe(1);
  });
  it("a troop reduced to one token is a plain token: no segment on its row", async () => {
    const centre = plainCombatant("c0", 5, 5, { name: "Centre" });
    const solo = troopCombatant("solo", [[6, 5]]);
    const combat = sceneOf([centre, solo.combatant]);
    const [p] = await computeAreaPlacements(combat, [at(centre)], [centre, solo.combatant], [], 20);
    expect(p.measure.rows.find((r) => r.id === "solo").segment).toBeUndefined();
  });
});
