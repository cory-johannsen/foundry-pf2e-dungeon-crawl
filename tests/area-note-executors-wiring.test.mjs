// #4306 Task 3 (added after the wiring; each is checked by a reverted-source mutant): the point-area executors Unsheathing the Sword-Light and the pleroma's sphere of creation
// print the #4190 troop geometry, GM-only, through the `shapeGeometryNote` their host core hands them; the real cores carry the real function.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applySwordLightEmanation } from "../scripts/spellstrike-recharge-feats.mjs";
import { creaturesInShapeAt, shapeGeometryNote, emanationGeometryNote } from "../scripts/combat-leaves-2.mjs";
import { RECHARGE_FEAT_CORE } from "../scripts/combat-strike-executors.mjs";
import { PLEROMA_CORE } from "../scripts/combat-npc-abilities.mjs";
import { validatePleromaTable, setPleromaTable, placeSphere, sweepSpheres } from "../scripts/pleroma-spheres.mjs";
import { makeWorld, makeDeps, installDamageRoll } from "./helpers/pleroma-world.mjs";
import { troopCombatant, plainCombatant, makeCombat, stubGlobals } from "./helpers/troop-fixture.mjs";

describe("Unsheathing the Sword-Light: the emanation of swords of light", () => {
  beforeEach(() => { stubGlobals(); vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => vi.restoreAllMocks());
  const core = () => ({
    creaturesInShapeAt, shapeGeometryNote,
    DamageRoll: class { constructor(f) { this.f = f; } async evaluate() { this.total = 4; return this; } },
    applyDefeat: vi.fn(async () => {}),
  });
  const run = async ({ troop }) => {
    const magus = plainCombatant("mag", 3, 3, { disposition: -1 });
    const target = plainCombatant("tgt", 6, 3);
    const ring = troop ? troopCombatant("ant", [[8, 3], [8, 8]]) : null;
    const other = plainCombatant("pc", 7, 5);
    const all = ring ? [magus, target, ring.combatant, other] : [magus, target, other];
    const combat = makeCombat(all, [...(ring?.tokens ?? []), target.token, other.token, magus.token]);
    return applySwordLightEmanation(combat, magus, target, { rank: 4, type: "slashing", core: core() });
  };
  it("a troop in the 10 ft emanation: the GM lines carry the emanation heading and its segment", async () => {
    const { gmLines } = await run({ troop: true });
    expect(gmLines.join("\n")).toMatch(/10 ft emanation/);
    expect(gmLines.join("\n")).toMatch(/segment/);
  });
  it("no troop: no geometry line", async () => {
    const { gmLines } = await run({ troop: false });
    expect(gmLines.join("\n")).not.toMatch(/ft emanation from|cell /);
  });
  it("the production RECHARGE_FEAT_CORE carries the real shapeGeometryNote", () => {
    expect(RECHARGE_FEAT_CORE.shapeGeometryNote).toBe(shapeGeometryNote);
  });
  it("a core without shapeGeometryNote adds nothing and does not throw", async () => {
    const magus = plainCombatant("mag", 3, 3);
    const target = plainCombatant("tgt", 6, 3);
    const combat = makeCombat([magus, target], [magus.token, target.token]);
    const c = { ...core() }; delete c.shapeGeometryNote;
    await expect(applySwordLightEmanation(combat, magus, target, { rank: 4, type: "slashing", core: c })).resolves.toBeTruthy();
  });
});

describe("the pleroma's sphere of creation explosion", () => {
  const TABLE = validatePleromaTable(JSON.parse(readFileSync(new URL("../data/npc-pleroma-spheres.json", import.meta.url), "utf8"))).entries;
  beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(); });
  afterEach(() => setPleromaTable(null));
  it("the GM note of the explosion carries the geometry lines the host core returns, with the sphere's centre and the emanation's reach", async () => {
    const w = makeWorld({ creatures: [{ id: "near", gx: 14, gy: 10 }] });
    const deps = makeDeps(w, { saves: { near: "success", pleroma: "success" } });
    deps.shapeGeometryNote = vi.fn(() => ["GEOMETRY LINE"]);
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.shapeGeometryNote).toHaveBeenCalledTimes(1);
    const [, , centre, area] = deps.shapeGeometryNote.mock.calls[0];
    expect(centre).toBeTruthy();
    expect(area).toMatchObject({ kind: "emanation", feet: 30, name: "Generate Sphere" });
    expect(deps.whisperGm.mock.calls.map((c) => c[0]).join("\n")).toContain("GEOMETRY LINE");
    expect(deps.postChat.mock.calls[0][0]).not.toContain("GEOMETRY LINE"); // GM-only: the public card never carries it
  });
  it("no geometry from the core: the explosion is unchanged (no GM note at all)", async () => {
    const w = makeWorld({ creatures: [{ id: "near", gx: 14, gy: 10 }] });
    const deps = makeDeps(w, { saves: { near: "success", pleroma: "success" } });
    deps.shapeGeometryNote = vi.fn(() => []);
    await placeSphere(w.scene, w.pleroma, "creation", deps);
    await sweepSpheres(w.scene, 1060, deps);
    expect(deps.whisperGm).not.toHaveBeenCalled();
  });
  it("the production PLEROMA_CORE carries the real shapeGeometryNote", () => {
    expect(PLEROMA_CORE.shapeGeometryNote).toBe(shapeGeometryNote);
  });
});

describe("the helpers never throw and add nothing without a troop or a reach", () => {
  beforeEach(() => stubGlobals());
  it("emanationGeometryNote and shapeGeometryNote return [] for a zero reach, a missing centre and a broken combat", () => {
    const a = plainCombatant("a", 1, 1);
    const combat = makeCombat([a, plainCombatant("b", 2, 1)], []);
    expect(emanationGeometryNote(combat, a, 0, "x")).toEqual([]);
    expect(shapeGeometryNote(combat, a, null, { kind: "burst", feet: 20, name: "x" })).toEqual([]);
    expect(shapeGeometryNote(null, a, a.token, { kind: "burst", feet: 20, name: "x" })).toEqual([]);
    expect(emanationGeometryNote(combat, a, 30, "x")).toEqual([]); // no troop
  });
});

describe("the helpers' own rules (added late: mutants W10-W12 survived)", () => {
  beforeEach(() => stubGlobals());
  const board = () => {
    const ant = troopCombatant("ant", [[1, 1], [1, 9]]);
    const hero = plainCombatant("hero", 4, 1);
    const combat = makeCombat([ant.combatant, hero], [...ant.tokens, hero.token]);
    return { ant, hero, combat };
  };
  it("a zero reach prints nothing even with a troop user", () => {
    const { ant, combat } = board();
    expect(emanationGeometryNote(combat, ant.combatant, 0, "x")).toEqual([]);
    expect(shapeGeometryNote(combat, ant.combatant, ant.tokens[0], { kind: "burst", feet: 0, name: "x" })).toEqual([]);
  });
  it("a missing centre prints nothing", () => {
    const { ant, combat } = board();
    expect(shapeGeometryNote(combat, ant.combatant, undefined, { kind: "burst", feet: 20, name: "x" })).toEqual([]);
  });
  it("an emanation reads a troop segment by the whole-segment rule and a burst by any part", () => {
    const { ant, hero, combat } = board();
    const centre = plainCombatant("c", 4, 1).token;
    const emanation = shapeGeometryNote(combat, hero, centre, { kind: "emanation", feet: 15, name: "x" }).join("\n");
    const burst = shapeGeometryNote(combat, hero, centre, { kind: "burst", feet: 15, name: "x" }).join("\n");
    expect(emanation).toMatch(/whole segment/);
    expect(burst).toMatch(/any part/);
    expect(ant.combatant.name).toBeTruthy();
  });
});
