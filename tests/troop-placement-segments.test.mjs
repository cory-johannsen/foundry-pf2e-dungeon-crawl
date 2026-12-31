import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeAreaPlacements, computeConePlacements } from "../scripts/combat-leaves.mjs";
import { troopCombatant, plainCombatant, stubGlobals, G } from "./helpers/troop-fixture.mjs";

// #4383: a placement names the SEGMENT tokens of a troop it caught (`segmentTokenIds`), circle and cone alike, so an executor can save once per caught segment. A template that
// covers only some of a troop's segments records only those; a creature with one token keeps the bare `{ id, name }` it always had.
let half;
beforeEach(() => {
  stubGlobals();
  globalThis.game.scenes = { viewed: { id: "s" } };
  globalThis.game.settings = { get: () => 0 };
  half = (dx) => dx >= 0; // a template covering everything at or right of its origin
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: (dx) => half(dx) } }) } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const world = () => {
  const user = plainCombatant("user", 5, 5, { name: "User" });
  const t = troopCombatant("tr", [[6, 5], [8, 5], [3, 5]]); // two segments right of the origin, one left
  const solo = plainCombatant("solo", 7, 5, { name: "Solo" });
  const combat = {
    id: "c", combatants: [user, t.combatant, solo], getFlag: () => undefined,
    scene: { id: "s", grid: { size: G, distance: 5 }, tokens: t.tokens, createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((_r, i) => ({ id: `tpl${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  return { user, t, solo, combat, foes: [t.combatant, solo] };
};

describe("placements record the caught segments of a troop (#4383)", () => {
  it("a burst: exactly the segment tokens inside the template, in token order; a non-troop has no segment record", async () => {
    const { user, t, solo, combat, foes } = world();
    const [p] = await computeAreaPlacements(combat, [{ centerType: "opponent", centerId: "user", originToken: user.token }], foes, [], 40);
    const troop = p.affected.find((o) => o.id === "tr");
    expect(troop.segmentTokenIds).toEqual([t.tokens[0].id, t.tokens[1].id]);
    expect(p.affected.find((o) => o.id === "solo")).toEqual({ id: "solo", name: solo.name });
  });
  it("a cone: the same record", async () => {
    const { user, t, combat, foes } = world();
    const [p] = await computeConePlacements(combat, user.token, foes, 30, []);
    expect(p.affected.find((o) => o.id === "tr").segmentTokenIds).toEqual([t.tokens[0].id, t.tokens[1].id]);
  });
  it("a template catching only one segment names only it; none caught: the troop is not affected at all", async () => {
    const { user, t, combat, foes } = world();
    half = (dx) => dx >= 300; // only the segment at gx 8 (its squares are 300-400 px right of the origin)
    const [p] = await computeAreaPlacements(combat, [{ centerType: "opponent", centerId: "user", originToken: user.token }], foes, [], 40);
    expect(p.affected.find((o) => o.id === "tr").segmentTokenIds).toEqual([t.tokens[1].id]);
    half = () => false;
    const [q] = await computeAreaPlacements(combat, [{ centerType: "opponent", centerId: "user", originToken: user.token }], foes, [], 40);
    expect(q.affected.find((o) => o.id === "tr")).toBeUndefined();
  });
  it("a troop with a single segment token keeps the bare entry", async () => {
    const user = plainCombatant("user", 5, 5, { name: "User" });
    const t = troopCombatant("one", [[6, 5]]);
    const combat = { id: "c", combatants: [user, t.combatant], getFlag: () => undefined, scene: { id: "s", grid: { size: G, distance: 5 }, tokens: t.tokens, createEmbeddedDocuments: vi.fn(async (_t, rows) => rows.map((_r, i) => ({ id: `tpl${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}) } };
    const [p] = await computeAreaPlacements(combat, [{ centerType: "opponent", centerId: "user", originToken: user.token }], [t.combatant], [], 40);
    expect(p.affected[0]).toEqual({ id: "one", name: "Giant Ant Army" });
  });
});
