// tests/dungeon-combat-npc-reposition.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { planNpcMove, computeNpcMoveEntries, executeNpcMoveCandidate, getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1564: a Stride-and-Strike chain starts with a real first Stride to another square still in reach
// when every opponent is already adjacent. Dance of Burning War is the real caldera oni text (#1388); the
// strideStrikes item is the unedited pf2e 8.7.2 Lumbering Swings (tests/fixtures/npc-move-multi-strike-8.7.2.json).

const DANCE =
  '<p><strong>Frequency</strong> once per minute</p>\n<hr />\n<p><strong>Effect</strong> The oni\'s heat becomes overwhelming, causing them to breathe out superheated ash and dance across the battlefield. The caldera oni Strides, then makes a melee Strike. If the Strike hits, the oni can Stride again and Strike again, repeating this until they have either missed with a Strike or made three Strikes total.</p>\n<p>The oni then finishes the dance by calling down volcanic lightning through the cloud of ash. Each creature hit by a Strike during the dance takes @Damage[3d6[fire],3d6[electricity]]{3d6 fire damage and 3d6 electricity damage} with a @Check[reflex|dc:34|basic] save.</p>';
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8"));

function itemOf(name) {
  if (name === "Dance of Burning War") {
    return { id: "ab1", name, slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 3 }, traits: { value: [] }, frequency: { value: 1, max: 1, per: "PT1M" }, description: { value: DANCE } }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
  }
  const entry = FIXTURE.entries.find((e) => e.name === name);
  return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
}
const RUSH = "<p>The cave bear Strides and makes a Strike at the end of that movement. During the Stride, it gains a +10-foot circumstance bonus to its Speed.</p>";
const plainStrideStrike = () => ({ id: "ab1", name: "Rush", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: RUSH } } });
const GALLOP = () => ({ id: "ab1", name: "Gallop", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: "<p>The riding horse Strides twice. It has a +10-foot circumstance bonus to its Speed during these Strides.</p>" } } });

const fist = () => makeStrike(makeWeapon({ id: "fist-w", slug: "fist" }));
const foe = (id, gx, gy) => makeCombatant({ id, gx, gy, disposition: 1 });
const ally = (id, gx, gy) => makeCombatant({ id, gx, gy, disposition: -1 });

/** The mover stands at (3,3) on an 8 x 8 board; every `foes` entry is hostile. */
function setup({ name = "Dance of Burning War", item = itemOf(name), foes, strikes = [fist()], speed = 30, size = 1 }) {
  const mover = makeCombatant({ id: "npc", gx: 3, gy: 3, disposition: -1, action: [item], actions: strikes, speed });
  mover.token.width = size;
  mover.token.height = size;
  const combat = makeCombat(mover, foes, { picks: [], width: 8, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = 8 * G;
  combat.turns = [mover, ...foes];
  const descriptor = parseMovementAbility(item);
  return { mover, combat, descriptor };
}
const plan = (s, posture, target) => planNpcMove(s.combat, s.mover, s.descriptor, posture, target);
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
});

describe.each([["Dance of Burning War"], ["Lumbering Swings"]])("%s: reposition route (#1564)", (name) => {
  it("an adjacent opponent on open ground: a first Stride of 1+ squares ending in reach on a free cell", () => {
    const a = foe("a", 4, 3);
    const s = setup({ name, foes: [a] });
    const planned = plan(s, "reposition", a);
    expect(planned.ok).toBe(true);
    expect(planned.kind).toBe("move");
    const steps = planned.walk.waypoint.steps;
    expect(steps.length).toBeGreaterThanOrEqual(1);
    const end = steps.at(-1);
    expect(cheb(end, { gx: 4, gy: 3 })).toBe(1);
    expect(end).not.toEqual({ gx: 4, gy: 3 });
    expect(end).not.toEqual({ gx: 3, gy: 3 });
  });

  it("every other cell in reach occupied or walled: not offered", () => {
    const a = foe("a", 4, 3);
    // Ring around a: (3,2) (4,2) (5,2) (3,3)=mover (5,3) (3,4) (4,4) (5,4). Fill all but the mover's own.
    const ring = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4]].map(([x, y], i) => foe(`b${i}`, x, y));
    const s = setup({ name, foes: [a, ...ring] });
    expect(plan(s, "reposition", a).ok).toBe(false);
  });

  it("a wall edge is respected as for approach: walls close the only free in-reach cell", () => {
    const a = foe("a", 4, 3);
    const ring = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4]].map(([x, y], i) => ally(`b${i}`, x, y));
    const s = setup({ name, foes: [a, ...ring] }); // (5,4) is the one free cell in reach
    expect(plan(s, "reposition", a).ok).toBe(true);
    // Wall off (5,4) on every side: the cell exists but cannot be entered.
    const seg = (x1, y1, x2, y2) => ({ c: [x1 * G, y1 * G, x2 * G, y2 * G], move: 20, door: 0, ds: 0 });
    s.combat.scene.walls.contents = [seg(5, 4, 6, 4), seg(5, 5, 6, 5), seg(5, 4, 5, 5), seg(6, 4, 6, 5)];
    expect(plan(s, "reposition", a).ok).toBe(false);
  });

  it("a forbidden-terrain zone is respected as for approach", () => {
    const a = foe("a", 4, 3);
    const ring = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4]].map(([x, y], i) => ally(`b${i}`, x, y));
    const s = setup({ name, foes: [a, ...ring] });
    expect(plan(s, "reposition", a).ok).toBe(true); // (5,4) is the one free cell in reach
    s.combat.scene.regions = [{
      id: "Z",
      behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } }],
      getFlag: () => undefined,
      testPoint: ({ x, y }) => Math.floor(x / G) === 5 && Math.floor(y / G) === 4,
    }];
    expect(plan(s, "reposition", a).ok).toBe(false);
  });

  it("a 2x2 mover repositions by footprint: the whole block ends in reach, free of every token", () => {
    const a = foe("a", 5, 3);
    const s = setup({ name, foes: [a], size: 2 }); // mover occupies (3..4, 3..4); a at (5,3) is adjacent
    const planned = plan(s, "reposition", a);
    expect(planned.ok).toBe(true);
    const end = planned.walk.waypoint.steps.at(-1);
    const block = { x0: end.gx, x1: end.gx + 1, y0: end.gy, y1: end.gy + 1 };
    expect(block.x1 + 1 >= 5 && block.x0 - 1 <= 5 && block.y1 + 1 >= 3 && block.y0 - 1 <= 3).toBe(true);
    const overlapsA = block.x0 <= 5 && 5 <= block.x1 && block.y0 <= 3 && 3 <= block.y1;
    expect(overlapsA).toBe(false);
    expect(end).not.toEqual({ gx: 3, gy: 3 });
  });
});

describe("reposition is for chain plans only (#1564)", () => {
  it("a plain Stride-and-Strike (plan.strike) and a plain move refuse reposition as a posture", () => {
    const a = foe("a", 4, 3);
    const rush = setup({ item: plainStrideStrike(), foes: [a] });
    expect(plan(rush, "reposition", a)).toMatchObject({ ok: false, reason: "posture" });
    const gallop = setup({ item: GALLOP(), foes: [a] });
    expect(plan(gallop, "reposition", a)).toMatchObject({ ok: false, reason: "posture" });
  });

  it("approach against an adjacent opponent stays refused for every posture-approach plan (plan.strike: already-in-reach; the chain shapes: no walk, so blocked)", () => {
    const a = foe("a", 4, 3);
    expect(plan(setup({ item: plainStrideStrike(), foes: [a] }), "approach", a)).toMatchObject({ ok: false, reason: "already-in-reach" });
    expect(plan(setup({ name: "Lumbering Swings", foes: [a] }), "approach", a).ok).toBe(false);
    expect(plan(setup({ name: "Dance of Burning War", foes: [a] }), "approach", a).ok).toBe(false);
  });

  it("approach against a farther opponent is unchanged", () => {
    const far = foe("a", 6, 3);
    expect(plan(setup({ name: "Dance of Burning War", foes: [far] }), "approach", far).ok).toBe(true);
    expect(plan(setup({ name: "Lumbering Swings", foes: [far] }), "approach", far).ok).toBe(true);
  });

  it("reposition against an opponent not in reach to start is refused (approach is the posture for that)", () => {
    const far = foe("a", 6, 3);
    expect(plan(setup({ name: "Dance of Burning War", foes: [far] }), "reposition", far).ok).toBe(false);
  });
});

describe("reposition entries (#1564)", () => {
  it("a chain entry lists reposition for an adjacent opponent and approach for a far one, flagged chain", () => {
    for (const name of ["Dance of Burning War", "Lumbering Swings"]) {
      const near = foe("a", 4, 3);
      const far = foe("f", 7, 3);
      const s = setup({ name, foes: [near, far] });
      const entry = computeNpcMoveEntries(s.combat, s.mover, [near, far], 3).find((e) => e.itemId === "ab1");
      expect(entry.chain).toBe(true);
      expect(entry.validPostures).toEqual(expect.arrayContaining([{ posture: "reposition", targetId: "a" }, { posture: "approach", targetId: "f" }]));
      expect(entry.validPostures).not.toContainEqual({ posture: "reposition", targetId: "f" });
      // #3052: approach at the adjacent creature is valid only for a multi-Strike move whose walk goes on to the far one.
      const approachAdjacent = expect(entry.validPostures);
      if (name === "Lumbering Swings") approachAdjacent.toContainEqual({ posture: "approach", targetId: "a" });
      else approachAdjacent.not.toContainEqual({ posture: "approach", targetId: "a" });
    }
  });

  it("a plain move entry carries neither the flag nor the posture", () => {
    const near = foe("a", 4, 3);
    const s = setup({ item: GALLOP(), foes: [near] });
    const entry = computeNpcMoveEntries(s.combat, s.mover, [near], 3).find((e) => e.itemId === "ab1");
    expect(entry.chain).toBeUndefined();
    expect(JSON.stringify(entry.validPostures ?? [])).not.toContain("reposition");
  });

  it("a chain entry boxed in by adjacent opponents is not offered reposition", () => {
    const a = foe("a", 4, 3);
    const ring = [[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4], [2, 2], [2, 3], [2, 4]].map(([x, y], i) => foe(`b${i}`, x, y));
    const s = setup({ name: "Dance of Burning War", foes: [a, ...ring] });
    const entries = computeNpcMoveEntries(s.combat, s.mover, [a, ...ring], 3);
    expect(entries.flatMap((e) => e.validPostures ?? []).filter((v) => v.posture === "reposition")).toEqual([]);
  });
});

/** A melee Strike whose successive attack rolls post the queued outcomes; records the MAP variant rolled. */
function scriptedStrike(outcomes) {
  const strike = fist();
  const queue = [...outcomes];
  strike.rolledVariants = [];
  strike.variants.forEach((variant, index) => {
    variant.roll = vi.fn(async () => {
      strike.rolledVariants.push(index);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [] });
    });
  });
  return strike;
}
const withSave = (c, degree) => {
  c.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } };
  return c;
};
const candidate = (posture, targetId = "a") => ({ itemId: "ab1", posture, targetId, cost: 3 });

describe("reposition execution (#1564)", () => {
  let damageRolls;
  beforeEach(() => {
    damageRolls = [];
    globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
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

  it("Lumbering Swings: walks a first Stride that ends in reach, then Strikes the adjacent opponent", async () => {
    const strike = scriptedStrike(["success"]);
    const a = foe("a", 4, 3);
    const s = setup({ name: "Lumbering Swings", foes: [a], strikes: [strike] });
    const result = await executeNpcMoveCandidate(s.combat, s.mover, candidate("reposition"));
    expect(result.performed).toBe(true);
    expect(result.attacks).toBe(1);
    expect(strike.rolledVariants).toEqual([0]);
    const here = { gx: Math.round(s.mover.token.x / G), gy: Math.round(s.mover.token.y / G) };
    expect(here).not.toEqual({ gx: 3, gy: 3 });
    expect(cheb(here, { gx: 4, gy: 3 })).toBe(1);
    expect(s.mover.token.move).toHaveBeenCalled();
  });

  it("Dance of Burning War, every opponent adjacent: Strides within reach, Strikes until a miss, then the shared fire and electricity save", async () => {
    const strike = scriptedStrike(["success", "failure"]);
    const a = withSave(foe("a", 4, 3), 1);
    const s = setup({ name: "Dance of Burning War", foes: [a], strikes: [strike] });
    const result = await executeNpcMoveCandidate(s.combat, s.mover, candidate("reposition"));
    expect(result.performed).toBe(true);
    expect(result.attacks).toBe(2);
    expect(strike.rolledVariants).toEqual([0, 1]);
    expect(damageRolls[0].formula).toBe("{(3d6)[fire],(3d6)[electricity]}");
    expect(a.actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    const here = { gx: Math.round(s.mover.token.x / G), gy: Math.round(s.mover.token.y / G) };
    expect(here).not.toEqual({ gx: 3, gy: 3 });
    expect(cheb(here, { gx: 4, gy: 3 })).toBe(1);
  });

  it("a disrupted first Stride ends the chain: no Strike, no damage, frequency spent", async () => {
    const strike = scriptedStrike(["success"]);
    const a = withSave(foe("a", 4, 3), 1);
    const s = setup({ name: "Dance of Burning War", foes: [a], strikes: [strike] });
    s.mover.token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); s.mover.isDefeated = true; });
    const result = await executeNpcMoveCandidate(s.combat, s.mover, candidate("reposition"));
    expect(result.moveStatus).toBe("disrupted");
    expect(result.attacks).toBe(0);
    expect(strike.rolledVariants).toEqual([]);
    expect(damageRolls).toHaveLength(0);
  });

  it("approach against an adjacent opponent is still refused at execution and spends nothing", async () => {
    for (const name of ["Dance of Burning War", "Lumbering Swings"]) {
      const strike = scriptedStrike(["success"]);
      const a = foe("a", 4, 3);
      const s = setup({ name, foes: [a], strikes: [strike] });
      const result = await executeNpcMoveCandidate(s.combat, s.mover, candidate("approach"));
      expect(result.performed).toBe(false);
      expect(strike.rolledVariants).toEqual([]);
    }
    const rush = setup({ item: plainStrideStrike(), foes: [foe("a", 4, 3)], strikes: [scriptedStrike(["success"])] });
    expect(await executeNpcMoveCandidate(rush.combat, rush.mover, candidate("approach"))).toMatchObject({ performed: false, reason: "already-in-reach" });
  });
});

describe("Dance of Burning War, every opponent adjacent, end to end (#1564)", () => {
  it("the model-facing vocabulary offers reposition and applying it runs the dance", async () => {
    globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
    globalThis.CONFIG.Dice.rolls = [class { constructor(f) { this.formula = f; this.total = 20; } async evaluate() { return this; } async alter() { return this; } toMessage = vi.fn(async () => {}); }];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
    const strike = fist();
    for (const variant of strike.variants) variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } }, rolls: [] }); });
    const a = foe("a", 4, 3);
    const s = setup({ foes: [a], strikes: [strike] });
    s.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").maneuverPicks = [{ type: "npcMove", slug: "dance-of-burning-war", targetId: "a" }];
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.npcMoveVocabulary).toEqual([expect.objectContaining({ type: "npcMove", slug: "dance-of-burning-war", posture: "reposition", targetId: "a" })]);
    expect(pending.npcMoveVocabulary[0].summary).toContain("circles a");
    await applyAgentDecision(s.combat, "npc", "npcMove:ab1:reposition:a", "r");
    expect(strike.variants[0].roll).toHaveBeenCalledTimes(1);
    expect(s.mover.token.move).toHaveBeenCalled();
  });
});
