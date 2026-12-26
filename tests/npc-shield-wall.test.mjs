// tests/npc-shield-wall.test.mjs
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { computeNpcMoveEntries, applyAgentDecision, getPendingAgentTurn, towCreature, applyPathDamage } from "../scripts/dungeon-combat.mjs";
import { setCarryTable, validateCarryTable } from "../scripts/npc-carry.mjs";
import { describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { G, installGlobals, makeCombatant, makeCombat, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1864: Shoving Shield Wall (Arboreal Copse). Real pf2e 8.7.2 text and the reviewed carry-table row.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateCarryTable(load("data/npc-carry-abilities.json")).entries;
const fixture = load("tests/fixtures/npc-carry-ability-slice.json");
const WALL_TEXT = fixture.entries.find((e) => e.name === "Shoving Shield Wall").item.system.description.value;
const cellOf = (c) => ({ gx: Math.round(c.token.x / G), gy: Math.round(c.token.y / G) });

function wallItem(description = WALL_TEXT) {
  return {
    id: "sw1", name: "Shoving Shield Wall", slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}

/** A creature whose Fortitude save rolls `outcome`; `conditions` are slugs. */
/** The live shape of `actor.conditions` (PF2e's ActorConditions, a Foundry
 * Collection): a Map keyed by document id whose iterator yields the condition
 * documents (values), not [id, doc] entries. */
class LiveCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
const liveConditions = (slugs) => new LiveCollection(slugs.map((slug, i) => [`cond${i}`, { id: `cond${i}`, slug }]));

function victim({ id, gx, gy, disposition = 1, outcome = "failure", conditions = [], size = 1, live = false }) {
  const c = makeCombatant({ id, gx, gy, disposition });
  c.token.width = size; c.token.height = size; c.token.elevation = 0;
  c.actor.conditions = live ? liveConditions(conditions) : conditions.map((slug) => ({ slug }));
  c.actor.saves = {
    fortitude: {
      roll: vi.fn(async () => {
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
        return { degreeOfSuccess: 1 };
      }),
    },
  };
  return c;
}

let damageRolls;
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  setCarryTable(TABLE);
  damageRolls = [];
  globalThis.CONFIG.Dice.rolls = [
    class DamageRoll {
      constructor(formula) { this.formula = formula; this.total = 20; damageRolls.push(this); }
      async evaluate() { return this; }
      async alter(multiplier) { const r = new DamageRoll(`${this.formula}x${multiplier}`); r.total = 20 * multiplier; return r; }
      toMessage = vi.fn(async () => {});
    },
  ];
  globalThis.ChatMessage.getSpeaker ??= () => ({});
});
afterEach(() => setCarryTable(null));

/** A Large (2x2) copse at (0,0) with speed 30 and `others`; `gob` far east is the approach target. */
function board(others = [], { description } = {}) {
  const item = wallItem(description);
  const copse = makeCombatant({ id: "copse", gx: 0, gy: 0, disposition: -1, action: [item], speed: 30 });
  copse.token.width = 2; copse.token.height = 2; copse.token.elevation = 0;
  copse.actor.items = [item];
  copse.actor.conditions = [];
  const gob = victim({ id: "gob", gx: 16, gy: 0 });
  const all = [gob, ...others];
  const combat = makeCombat(copse, all, { picks: [], width: 20, actionsRemaining: 3 });
  combat.scene.height = 10 * G;
  combat.turns = [copse, ...all];
  combat.combatants = Object.assign([copse, ...all], { get: (id) => [copse, ...all].find((c) => c.id === id) });
  combat.round = 1;
  return { combat, copse, gob, item };
}

async function run(b) {
  b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "shoving-shield-wall", targetId: "gob" }];
  await getPendingAgentTurn(b.combat);
  await applyAgentDecision(b.combat, "copse", "npcMove:sw1:approach:gob", "r");
}

describe("Shoving Shield Wall is offered as a 2-action Stride with path damage (#1864)", () => {
  it("is a move entry with the advisory enemy count (allies are not damaged)", () => {
    const a = victim({ id: "a", gx: 1, gy: 1 }); // inside the start footprint (rows 0-1)
    const ally = victim({ id: "ally", gx: 3, gy: 1, disposition: -1 });
    const far = victim({ id: "far", gx: 4, gy: 5 });
    const b = board([a, ally, far]);
    const entries = computeNpcMoveEntries(b.combat, b.copse, [a, ally, far, b.gob], 3);
    const entry = entries.find((e) => e.slug === "shoving-shield-wall");
    expect(entry).toMatchObject({ kind: "move", cost: 2 });
    expect(entry.plan.pathDamage).toMatchObject({ formula: "5d6", type: "bludgeoning", save: "fortitude", dc: 25, feet: 0, carryOnFailure: true, enemiesOnly: true, rollOptions: ["area-damage"] }); // #3385: its pack @Damage carries options:area-damage
    const option = entry.validPostures.find((v) => v.targetId === "gob");
    expect(option.hits).toEqual({ enemies: 1, allies: 0 });
    expect(describeNpcMove(entry.plan, { mode: "land", feet: entry.feet, posture: "approach", targetName: "Gob" }))
      .toMatch(/5d6 bludgeoning.*begins in or passes through.*basic fortitude DC 25.*carried along/i);
  });

  it("is not offered when the text drifted, and costs two actions", async () => {
    const b = board([], { description: "<p>The copse Strides and shoves.</p>" });
    expect(computeNpcMoveEntries(b.combat, b.copse, [b.gob], 3).find((e) => e.slug === "shoving-shield-wall")).toBeUndefined();
    const ok = board([]);
    expect(computeNpcMoveEntries(ok.combat, ok.copse, [ok.gob], 1).find((e) => e.slug === "shoving-shield-wall")).toBeUndefined();
  });
});

describe("executing Shoving Shield Wall (#1864)", () => {
  it("rolls one shared 5d6, one basic Fortitude save DC 25 per enemy the copse begins in or passes through; allies and bystanders are untouched", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 }); // begins in
    const bb = victim({ id: "b", gx: 4, gy: 0 }); // passes through
    const ally = victim({ id: "ally", gx: 3, gy: 1, disposition: -1 });
    const far = victim({ id: "far", gx: 4, gy: 5 });
    const b = board([a, bb, ally, far]);
    await run(b);
    expect(cellOf(b.copse)).toEqual({ gx: 6, gy: 0 });
    expect(damageRolls.filter((r) => !r.formula.includes("x"))).toHaveLength(1);
    expect(damageRolls[0].formula).toBe("(5d6)[bludgeoning]");
    for (const c of [a, bb]) {
      expect(c.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
      expect(c.actor.saves.fortitude.roll.mock.calls[0][0].dc).toEqual({ value: 25 });
      expect(c.actor.applyDamage).toHaveBeenCalledTimes(1);
      expect([...c.actor.applyDamage.mock.calls[0][0].rollOptions], "#3385: area damage").toEqual(["area-damage"]);
    }
    for (const c of [ally, far, b.gob]) {
      expect(c.actor.saves.fortitude.roll).not.toHaveBeenCalled();
      expect(c.actor.applyDamage).not.toHaveBeenCalled();
    }
    expect(turnState(b.combat).actionsRemaining).toBe(1);
  });

  it("a failed save tows the creature the same distance and direction for the rest of the Stride", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 }); // contact at the start: 6 squares
    const bb = victim({ id: "b", gx: 4, gy: 0 }); // contact when the footprint reaches it: the rest of the Stride
    const b = board([a, bb]);
    await run(b);
    expect(cellOf(a)).toEqual({ gx: 7, gy: 1 });
    expect(cellOf(bb)).toEqual({ gx: 7, gy: 0 });
    expect(a.token.move).toHaveBeenCalledWith(expect.objectContaining({ x: 7 * G, y: 1 * G, action: "displace" }), { pf2edcScripted: true });
  });

  it.each([
    ["success", 10, false],
    ["criticalSuccess", 0, false],
    ["failure", 20, true],
    ["criticalFailure", 40, true],
  ])("a %s save takes %i damage and %s", async (outcome, damage, towed) => {
    const a = victim({ id: "a", gx: 1, gy: 1, outcome });
    const b = board([a]);
    await run(b);
    if (damage) expect(a.actor.applyDamage.mock.calls[0][0].damage.total).toBe(damage);
    else expect(a.actor.applyDamage).not.toHaveBeenCalled();
    expect(cellOf(a)).toEqual(towed ? { gx: 7, gy: 1 } : { gx: 1, gy: 1 });
  });

  it("a blocked (occupied) square stops the creature short and nothing throws", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 });
    const blocker = victim({ id: "blocker", gx: 3, gy: 1, disposition: -1, outcome: "success" }); // an ally in the lane
    const b = board([a, blocker]);
    await run(b);
    expect(cellOf(a)).toEqual({ gx: 2, gy: 1 });
    expect(cellOf(blocker)).toEqual({ gx: 3, gy: 1 });
    expect(cellOf(b.copse)).toEqual({ gx: 6, gy: 0 });
  });

  it.each([
    ["Immobilized", ["immobilized"]],
    ["Paralyzed", ["paralyzed"]],
    ["Grabbed elsewhere", ["grabbed"]],
  ])("a %s creature is damaged but not towed", async (_label, conditions) => {
    const a = victim({ id: "a", gx: 1, gy: 1, conditions });
    const b = board([a]);
    await run(b);
    expect(a.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(cellOf(a)).toEqual({ gx: 1, gy: 1 });
  });

  it.each([
    ["Immobilized", ["immobilized"]],
    ["Paralyzed", ["paralyzed"]],
  ])("a %s creature is not towed when actor.conditions has the live Collection shape", async (_label, conditions) => {
    const a = victim({ id: "a", gx: 1, gy: 1, conditions, live: true });
    const b = board([a]);
    await run(b);
    expect(cellOf(a)).toEqual({ gx: 1, gy: 1 });
  });

  it("a creature with no relevant condition is still towed when actor.conditions is the live Collection", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1, conditions: ["frightened"], live: true });
    const b = board([a]);
    await run(b);
    expect(cellOf(a)).not.toEqual({ gx: 1, gy: 1 });
  });

  it("a creature defeated by the damage is not towed", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 });
    a.actor.applyDamage = vi.fn(async () => { a.isDefeated = true; });
    const b = board([a]);
    await run(b);
    expect(cellOf(a)).toEqual({ gx: 1, gy: 1 });
  });

  it("the copse's own movement is unchanged by the tow", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 });
    const withTow = board([a]);
    await run(withTow);
    const lone = board([]);
    await run(lone);
    expect(cellOf(withTow.copse)).toEqual(cellOf(lone.copse));
  });

  it("a creature towed ends on a free square, never on another token", async () => {
    const a = victim({ id: "a", gx: 1, gy: 1 });
    const bb = victim({ id: "b", gx: 4, gy: 1 });
    const b = board([a, bb]);
    await run(b);
    const cells = [a, bb].map((c) => `${cellOf(c).gx},${cellOf(c).gy}`);
    expect(new Set(cells).size).toBe(2);
  });
});

describe("applyPathDamage reach 0 (#1864)", () => {
  it("a zero-feet reach is a footprint overlap, not adjacency", async () => {
    const copse = makeCombatant({ id: "copse", gx: 0, gy: 0, disposition: -1 });
    copse.token.width = 2; copse.token.height = 2;
    const inside = victim({ id: "in", gx: 1, gy: 3 });
    const adjacent = victim({ id: "adj", gx: 2, gy: 2 });
    const combat = { combatants: [copse, inside, adjacent], scene: { grid: { size: G, distance: 5 } } };
    const plan = { pathDamage: { feet: 0, formula: "5d6", type: "bludgeoning", save: "fortitude", dc: 25 } };
    const out = await applyPathDamage(combat, copse, plan, [{ gx: 0, gy: 2 }]);
    expect(out.results.map((r) => r.targetId)).toEqual(["in"]);
  });
});

describe("towCreature (#1864)", () => {
  const path = [0, 1, 2, 3, 4, 5, 6].map((gx) => ({ gx, gy: 2 }));
  const sceneWith = (walls) => ({ id: "s", grid: { size: G, distance: 5 }, width: 20 * G, height: 10 * G, tokens: [], walls: { contents: walls }, regions: [] });

  it("moves the creature by the path's remaining displacement from the contact index", async () => {
    const mover = makeCombatant({ id: "m", gx: 6, gy: 2, disposition: -1 });
    const c = victim({ id: "c", gx: 3, gy: 2 });
    const combat = { combatants: [mover, c], scene: sceneWith([]) };
    expect(await towCreature(combat, c, { mover, path, fromIndex: 3, gridSize: G })).toEqual({ moved: true, stoppedShort: false });
    expect(cellOf(c)).toEqual({ gx: 6, gy: 2 });
  });

  it("stops short at a wall and reports it", async () => {
    const mover = makeCombatant({ id: "m", gx: 6, gy: 2, disposition: -1 });
    const c = victim({ id: "c", gx: 3, gy: 2 });
    const combat = { combatants: [mover, c], scene: sceneWith([{ c: [5 * G, 2 * G, 5 * G, 3 * G], move: 20, door: 0, ds: 0 }]) };
    expect(await towCreature(combat, c, { mover, path, fromIndex: 3, gridSize: G })).toEqual({ moved: true, stoppedShort: true });
    expect(cellOf(c)).toEqual({ gx: 4, gy: 2 });
  });

  it("stops short at the scene edge", async () => {
    const mover = makeCombatant({ id: "m", gx: 6, gy: 2, disposition: -1 });
    const c = victim({ id: "c", gx: 3, gy: 2 });
    const combat = { combatants: [mover, c], scene: { ...sceneWith([]), width: 5 * G } };
    expect((await towCreature(combat, c, { mover, path, fromIndex: 3, gridSize: G })).stoppedShort).toBe(true);
    expect(cellOf(c)).toEqual({ gx: 4, gy: 2 });
  });

  it("never throws, even on a broken creature or path", async () => {
    expect(await towCreature({}, null, { path: null })).toEqual({ moved: false, stoppedShort: false });
    const c = victim({ id: "c", gx: 3, gy: 2 });
    c.token.move = vi.fn(async () => { throw new Error("boom"); });
    const mover = makeCombatant({ id: "m", gx: 6, gy: 2, disposition: -1 });
    const out = await towCreature({ combatants: [mover, c], scene: sceneWith([]) }, c, { mover, path, fromIndex: 3, gridSize: G });
    expect(out.moved).toBe(false);
  });

  it("a path with nothing left to tow moves nothing", async () => {
    const mover = makeCombatant({ id: "m", gx: 6, gy: 2, disposition: -1 });
    const c = victim({ id: "c", gx: 6, gy: 3 });
    const combat = { combatants: [mover, c], scene: sceneWith([]) };
    expect(await towCreature(combat, c, { mover, path, fromIndex: path.length - 1, gridSize: G })).toEqual({ moved: false, stoppedShort: false });
  });
});
