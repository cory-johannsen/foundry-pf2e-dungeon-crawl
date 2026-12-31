import { describe, it, expect, vi, beforeEach } from "vitest";
import { applyPathDamage } from "../scripts/dungeon-combat.mjs";
import { affectedCreaturesAlongPath } from "../scripts/npc-move-parse.mjs";
import { pathSet } from "../scripts/npc-move-save.mjs";
import { trampleParties } from "../scripts/combat-leaves-2.mjs";
import { trampleSetAlong, trampleSegmentsAlong } from "../scripts/npc-trample.mjs";
import { planHazardMove, planHazardMoveToward } from "../scripts/hazard-move.mjs";
import { fanOutByTokenIds } from "../scripts/troop-area-fanout.mjs";
import { segmentViews } from "../scripts/troop-segments.mjs";
import { executePropelSphere, flightPath, DIRECTIONS, PROPEL_FAMILY, setPleromaTable, validatePleromaTable, buildSphereRegionData } from "../scripts/pleroma-spheres.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID } from "./helpers/pleroma-world.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { readFileSync } from "node:fs";

// #4432: a path effect (Trample, the move-and-save rows, applyPathDamage, Treasure Dive, Propel Sphere, Flensing Blades) hits "each creature whose
// space you enter". A troop is on the grid as several segment tokens, so the path test must check EVERY segment token (not the lead alone), and
// each entered segment saves and takes damage separately on the troop's one HP pool (Troop Defenses, NPC Core p. 231; #2530).
// LIVE SHAPE (as tests/troop-area-spell-per-segment.test.mjs): a two-segment troop is ONE combatant (`token` = the lead), CombatantPF2e#tokens =
// [lead, lead, other segment], each segment token carrying its own synthetic actor; `system.traits.value` is an Array holding "troop".
const G = 100;
const DEG = ["criticalFailure", "failure", "success", "criticalSuccess"];

function troopActor(name, outcome = "failure") {
  const roll = vi.fn(async () => {
    globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    return { degreeOfSuccess: DEG.indexOf(outcome) };
  });
  return {
    name, type: "npc", items: [], itemTypes: { effect: [], action: [], feat: [], weapon: [] }, conditions: [], skills: {}, attributes: { immunities: [] },
    system: { attributes: { hp: { value: 100, max: 100, thresholds: [{ hp: 100, segments: 3 }, { hp: 66, segments: 2 }] } }, traits: { size: { value: "med" }, value: ["troop"] } },
    saves: { reflex: { roll } },
    applyDamage: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async () => []),
  };
}
/** The troop: lead segment at (leadGx, leadGy), the other at (otherGx, otherGy). */
function makeTroop({ lead = [8, 8], other = [4, 2], disposition = 1, id = "troop" } = {}) {
  const own = troopActor("Troop");
  const second = troopActor("Troop");
  own.otherSegments = [second]; second.otherSegments = [own];
  const t1 = { id: "t1", x: lead[0] * G, y: lead[1] * G, width: 1, height: 1, disposition, actor: own };
  const t2 = { id: "t2", x: other[0] * G, y: other[1] * G, width: 1, height: 1, disposition, actor: second };
  const c = { id, name: "Troop", isDefeated: false, token: t1, actor: own };
  Object.defineProperty(c, "tokens", { get: () => [t1, t1, t2], configurable: true });
  return { c, own, second, t1, t2 };
}
const cell = (gx, gy) => ({ gx, gy });
const moverAt = (gx, gy) => ({ id: "mover", name: "Mover", isDefeated: false, token: { id: "tm", x: gx * G, y: gy * G, width: 1, height: 1 }, actor: { id: "mover" } });
const combatOf = (...combatants) => ({ combatants, scene: { grid: { size: G, distance: 5 } } });
const seg = (c) => c.segmentTokenId ?? null;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: () => undefined };
});

describe("affectedCreaturesAlongPath: every segment token is tested (#4432)", () => {
  it("a mover crossing ONLY a non-lead segment catches it (the lead is far away): one entry, a view of that segment", () => {
    const { c } = makeTroop();
    const got = affectedCreaturesAlongPath(combatOf(c), moverAt(0, 2), [cell(3, 2), cell(4, 2)], { feet: 0, gridSize: G });
    expect(got.map(seg)).toEqual(["t2"]);
    expect(got[0].id).toBe("troop");
    expect(got[0].token.id).toBe("t2");
    expect(got[0].actor).toBe(c.actor.otherSegments[0]);
  });
  it("crossing only the lead catches only the lead; crossing both catches both, each once however many cells reach them", () => {
    const { c } = makeTroop();
    expect(affectedCreaturesAlongPath(combatOf(c), moverAt(0, 8), [cell(7, 8), cell(8, 8)], { feet: 0, gridSize: G }).map(seg)).toEqual(["t1"]);
    const both = makeTroop({ lead: [4, 3], other: [4, 2] }).c;
    expect(affectedCreaturesAlongPath(combatOf(both), moverAt(4, 0), [cell(4, 1), cell(4, 2), cell(4, 3)], { feet: 0, gridSize: G }).map(seg).sort()).toEqual(["t1", "t2"]);
  });
  it("an adjacent / near reach tests each segment too (a non-lead segment within reach is caught)", () => {
    const { c } = makeTroop();
    expect(affectedCreaturesAlongPath(combatOf(c), moverAt(2, 2), [cell(3, 2)], { feet: "adjacent", gridSize: G }).map(seg)).toEqual(["t2"]);
    expect(affectedCreaturesAlongPath(combatOf(c), moverAt(0, 2), [cell(2, 2)], { feet: 10, gridSize: G, gridDistanceFt: 5 }).map(seg)).toEqual(["t2"]);
  });
  it("nothing in reach of any segment catches nothing; a non-troop is still its own plain entry (no segment view)", () => {
    const { c } = makeTroop();
    expect(affectedCreaturesAlongPath(combatOf(c), moverAt(0, 5), [cell(1, 5)], { feet: 0, gridSize: G })).toEqual([]);
    const plain = makeCombatant({ id: "gob", gx: 3, gy: 0, disposition: 1 });
    const got = affectedCreaturesAlongPath(combatOf(plain), moverAt(0, 0), [cell(3, 0)], { feet: 0, gridSize: G });
    expect(got).toEqual([plain]);
    expect(got[0]).toBe(plain);
  });
  it("the mover's own troop is never its own victim, on any segment", () => {
    const { c } = makeTroop();
    expect(affectedCreaturesAlongPath(combatOf(c), c, [cell(4, 2), cell(8, 8)], { feet: 0, gridSize: G })).toEqual([]);
  });
  it("a single-segment troop (one token) is a plain entry", () => {
    const { c } = makeTroop();
    Object.defineProperty(c, "tokens", { get: () => [c.token], configurable: true });
    const got = affectedCreaturesAlongPath(combatOf(c), moverAt(7, 8), [cell(8, 8)], { feet: 0, gridSize: G });
    expect(got).toEqual([c]);
  });
});

describe("the move-and-save path sets keep each entered segment as its own entry (#4432)", () => {
  it("pathSet: a non-lead segment crossed alone is in the set; two crossed segments are two entries", () => {
    const { c } = makeTroop();
    expect(pathSet(combatOf(c), moverAt(0, 2), [cell(0, 2), cell(3, 2), cell(4, 2)], { gridSize: G }).map(seg)).toEqual(["t2"]);
    const both = makeTroop({ lead: [4, 3], other: [4, 2] }).c;
    expect(pathSet(combatOf(both), moverAt(4, 0), [cell(4, 0), cell(4, 1), cell(4, 2), cell(4, 3)], { gridSize: G }).map(seg)).toEqual(["t2", "t1"]);
  });
});

describe("applyPathDamage saves once per entered segment (#4432)", () => {
  const base = { feet: 0, save: "reflex", dc: 20, formula: "2d6", type: "slashing" };
  beforeEach(() => {
    globalThis.CONFIG.Dice.rolls = [class DamageRoll {
      constructor(formula) { this.formula = formula; this.total = 20; }
      async evaluate() { return this; }
      async alter(m) { const r = new DamageRoll(`${this.formula}x${m}`); r.total = 20 * m; return r; }
      toMessage = vi.fn(async () => {});
    }];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
  });
  it("only the non-lead segment is crossed: that segment's own actor rolls the save, the troop takes the damage once", async () => {
    const t = makeTroop();
    const hit = await applyPathDamage(combatOf(moverAt(0, 2), t.c), moverAt(0, 2), { pathDamage: base }, [cell(0, 2), cell(3, 2), cell(4, 2)]);
    expect(hit.results.map((r) => r.targetId)).toEqual(["troop"]);
    expect(t.second.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(t.own.saves.reflex.roll).not.toHaveBeenCalled();
    expect(t.own.applyDamage).toHaveBeenCalledTimes(1); // the one HP pool (the combatant's own actor, DAMAGE_VIA_SEGMENT_ACTOR false)
  });
  it("both segments crossed: two saves, one per segment actor, and two damage applications", async () => {
    const t = makeTroop({ lead: [4, 3], other: [4, 2] });
    await applyPathDamage(combatOf(moverAt(4, 0), t.c), moverAt(4, 0), { pathDamage: base }, [cell(4, 0), cell(4, 1), cell(4, 2), cell(4, 3)]);
    expect(t.own.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(t.second.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(t.own.applyDamage).toHaveBeenCalledTimes(2);
  });
});

describe("Trample runs over every segment (#4432)", () => {
  it("trampleParties: one eligible entry per segment token (the combatant's id on each, the token id named), none for a lone token", () => {
    const t = makeTroop({ disposition: 1 });
    const gob = makeCombatant({ id: "gob", gx: 1, gy: 6, disposition: 1 });
    const combat = { combatants: [moverAt(0, 2), t.c, gob], scene: { grid: { size: G, distance: 5 } }, getFlag: () => undefined };
    const mover = { ...moverAt(0, 2), actor: { system: { attributes: {} } }, getFlag: () => undefined };
    let parties;
    try { parties = trampleParties({ ...combat, combatants: [mover, t.c, gob] }, mover, "lg", G); } catch { parties = null; }
    expect(parties, "trampleParties must run on the fixture world").not.toBeNull();
    const mine = parties.eligible.filter((e) => e.id === "troop");
    expect(mine.map((e) => e.segmentTokenId).sort()).toEqual(["t1", "t2"]);
  });
  it("trampleSetAlong sees a non-lead segment crossed alone; trampleSegmentsAlong names exactly the crossed segment tokens", () => {
    const eligible = [
      { id: "troop", segmentTokenId: "t1", footprint: { gx: 8, gy: 8, gw: 1, gh: 1 } },
      { id: "troop", segmentTokenId: "t2", footprint: { gx: 4, gy: 2, gw: 1, gh: 1 } },
      { id: "gob", footprint: { gx: 1, gy: 1, gw: 1, gh: 1 } },
    ];
    const mover = { gw: 1, gh: 1 };
    const cells = [cell(3, 2), cell(4, 2)];
    expect(trampleSetAlong(cells, mover, eligible)).toEqual(["troop"]);
    expect(trampleSegmentsAlong(cells, mover, eligible)).toEqual({ troop: ["t2"] });
    expect(trampleSegmentsAlong([cell(1, 1)], mover, eligible)).toEqual({});
    expect(trampleSegmentsAlong([cell(3, 2), cell(4, 2), cell(8, 8)], mover, eligible)).toEqual({ troop: ["t2", "t1"] });
  });
  it("the executor fans the trampled troop out to its crossed segments (one save and damage each)", () => {
    const t = makeTroop();
    const views = fanOutByTokenIds([t.c], { troop: ["t2"] }, segmentViews);
    expect(views.map(seg)).toEqual(["t2"]);
    const src = readFileSync("scripts/combat-strike-executors.mjs", "utf8");
    expect(src).toContain("fanOutByTokenIds(trampled, trampleSegmentsAlong(walked, footprint(combatant.token, gridSize), eligible), segmentViews)");
    expect(src).toContain("for (const victim of victims) {");
  });
});

describe("Flensing Blades' sweep (#4432)", () => {
  const scene = { grid: { size: G }, width: 3000, height: 3000, walls: { contents: [] } };
  it("a hazard sweeping east over ONLY a non-lead segment crosses the troop and names that segment", () => {
    const t = makeTroop({ lead: [9, 9], other: [3, 5] });
    const plan = planHazardMove(scene, { x: 0, y: 5 * G, width: 1, height: 1 }, { direction: "east", feet: 25, creatures: [t.c], throughCreatures: true });
    expect(plan.crossed).toEqual(["troop"]);
    expect(plan.crossedSegments).toEqual({ troop: ["t2"] });
  });
  it("without throughCreatures a non-lead segment BLOCKS the hazard (it was invisible to the planner before)", () => {
    const t = makeTroop({ lead: [9, 9], other: [3, 5] });
    const plan = planHazardMove(scene, { x: 0, y: 5 * G, width: 1, height: 1 }, { direction: "east", feet: 25, creatures: [t.c] });
    expect(plan.squares.length).toBeLessThan(5);
    expect(plan.crossed).toEqual([]);
  });
  it("a plain creature crosses with no segment record, and the plan's shape is unchanged for it", () => {
    const gob = makeCombatant({ id: "gob", gx: 3, gy: 5, disposition: 1 });
    const plan = planHazardMove(scene, { x: 0, y: 5 * G, width: 1, height: 1 }, { direction: "east", feet: 25, creatures: [gob], throughCreatures: true });
    expect(plan.crossed).toEqual(["gob"]);
    expect(plan.crossedSegments).toBeUndefined();
  });
  it("the walk toward a designated creature records crossed segments of OTHER troops too", () => {
    const t = makeTroop({ lead: [9, 9], other: [3, 5] });
    const goal = makeCombatant({ id: "goal", gx: 8, gy: 5, disposition: 1 });
    const plan = planHazardMoveToward(scene, { x: 0, y: 5 * G, width: 1, height: 1 }, goal, { feet: 30, creatures: [t.c, goal], throughCreatures: true });
    expect(plan.crossed).toContain("troop");
    expect(plan.crossedSegments).toEqual({ troop: ["t2"] });
  });
  it("the routine fans the crossed troop out to its crossed segment views before the save step (source pin)", () => {
    const src = readFileSync("scripts/hazard-routine-move.mjs", "utf8");
    expect(src).toContain("fanOutByTokenIds(plan.crossed.map((id) => creatures.find((c) => c.id === id)).filter(Boolean), plan.crossedSegments, segmentViews)");
  });
});

describe("Propel Sphere crosses every segment (#4432)", () => {
  const TABLE = validatePleromaTable(JSON.parse(readFileSync("data/npc-pleroma-spheres.json", "utf8"))).entries;
  const EAST = DIRECTIONS.findIndex((d) => d.name === "east");
  beforeEach(() => { setPleromaTable(TABLE); installDamageRoll(70); });
  it("a troop whose NON-lead segment lies on the flight is saved against once, as that segment", async () => {
    const w = makeWorld({ creatures: [] });
    const t = makeTroop({ lead: [30, 30], other: [13, 9] });
    t.t1.parent = w.scene; t.t2.parent = w.scene;
    t.t2.move = vi.fn(async ({ x, y }) => { t.t2.x = x; t.t2.y = y; });
    t.t2.update = vi.fn(async () => {});
    t.t1.move = vi.fn(async () => {}); t.t1.update = vi.fn(async () => {});
    t.c.actor.attributes = { hp: t.c.actor.system.attributes.hp, immunities: [], resistances: [], weaknesses: [] };
    w.combat.combatants.push(t.c);
    w.scene.tokens.contents.push(t.t1, t.t2);
    t.c.combat = w.combat;
    const [region] = await w.scene.createEmbeddedDocuments("Region", [buildSphereRegionData({ kind: "creation", cell: { gx: 12, gy: 9 }, gridSize: GRID, worldTime: 1000, combatant: w.pleroma })]);
    expect(region).toBeTruthy();
    const deps = makeDeps(w, { saves: { troop: "success" } });
    const r = await executePropelSphere(w.combat, w.pleroma, { effect: "creation", direction: EAST, family: PROPEL_FAMILY }, w.item("Propel Sphere"), deps);
    expect(r.performed).toBe(true);
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["troop"]);
    expect(flightPath(w.scene, { gx: 12, gy: 9 }, EAST).map((c) => c.gx)).toEqual([13, 14]);
  });
});

describe("Propel Sphere: two segments of one troop on the flight save separately (#4432)", () => {
  const TABLE = validatePleromaTable(JSON.parse(readFileSync("data/npc-pleroma-spheres.json", "utf8"))).entries;
  const EAST = DIRECTIONS.findIndex((d) => d.name === "east");
  it("each entered segment is its own save target", async () => {
    setPleromaTable(TABLE); installDamageRoll(70);
    const w = makeWorld({ creatures: [] });
    const t = makeTroop({ lead: [13, 9], other: [14, 9] });
    for (const tok of [t.t1, t.t2]) { tok.parent = w.scene; tok.move = vi.fn(async ({ x, y }) => { tok.x = x; tok.y = y; }); tok.update = vi.fn(async () => {}); }
    t.c.actor.attributes = { hp: t.c.actor.system.attributes.hp, immunities: [], resistances: [], weaknesses: [] };
    w.combat.combatants.push(t.c);
    w.scene.tokens.contents.push(t.t1, t.t2);
    t.c.combat = w.combat;
    await w.scene.createEmbeddedDocuments("Region", [buildSphereRegionData({ kind: "creation", cell: { gx: 12, gy: 9 }, gridSize: GRID, worldTime: 1000, combatant: w.pleroma })]);
    const deps = makeDeps(w, { saves: { troop: "success" } });
    await executePropelSphere(w.combat, w.pleroma, { effect: "creation", direction: EAST, family: PROPEL_FAMILY }, w.item("Propel Sphere"), deps);
    expect(deps.calls.saves.map((s) => s.target)).toEqual(["troop", "troop"]);
  });
});

describe("Treasure Dive and the shared path test (#4432)", () => {
  it("applyHoardDive's victims come from the segment-aware path test (source pin on the shared helper)", () => {
    const src = readFileSync("scripts/treasure-dive.mjs", "utf8");
    expect(src).toContain("affectedCreaturesAlongPath(combat, mover, cells, { feet: 0, gridSize, gridDistanceFt })");
    expect(readFileSync("scripts/npc-move-parse.mjs", "utf8")).toContain("troopTokens(c)");
  });
});
