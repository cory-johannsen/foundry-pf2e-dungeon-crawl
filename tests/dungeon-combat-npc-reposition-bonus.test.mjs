// tests/dungeon-combat-npc-reposition-bonus.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { planNpcMove, computeNpcMoveEntries, getPendingAgentTurn, applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { parseMovementAbility, describeNpcMove } from "../scripts/npc-move-parse.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #2159: a plain Stride-and-Strike that carries a damage bonus (Massive Rush, "Strides and makes a claw Strike with
// a +4 circumstance bonus to damage") is offered `reposition` against an opponent already in reach, when a real
// first Stride of 1+ squares ends on a free cell still in reach. The item is the REAL pf2e 8.7.2 Skeletal Hulk
// action read from the pack, through the real parser; the Strike is the live system.actions shape (a "claw" strike
// with an `attack` + `reach-10` trait list; item.slug null on the action, as read live).

const { packsDir } = requirePf2eDataDir();
const hulk = JSON.parse(readFileSync(path.join(packsDir, "pathfinder-monster-core", "skeletal-hulk.json"), "utf8"));
const packItem = (name) => hulk.items.find((i) => i.name === name);

/** The pack item with the runtime fields a live Item has (id, slug null as read live, update, toMessage). */
function liveItem(source, id = "ab1") {
  return Object.assign(JSON.parse(JSON.stringify(source)), { id, slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
}
const massiveRush = () => liveItem(packItem("Massive Rush"));
// A real pack Stride-and-Strike with NO damage bonus: the cave bear style Rush text (#1564 test fixture text).
const RUSH = "<p>The cave bear Strides and makes a Strike at the end of that movement. During the Stride, it gains a +10-foot circumstance bonus to its Speed.</p>";
const plainRush = () => ({ id: "ab1", name: "Rush", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: RUSH } } });

function clawStrike(outcome = "failure", { reach = null } = {}) {
  const strike = makeStrike(makeWeapon({ id: "claw-w", slug: "claw" }), { reach });
  strike.slug = "claw";
  strike.rolledVariants = [];
  strike.variants.forEach((variant, index) => {
    variant.roll = vi.fn(async () => {
      strike.rolledVariants.push(index);
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  });
  return strike;
}
const foe = (id, gx, gy) => makeCombatant({ id, gx, gy, disposition: 1 });
const ally = (id, gx, gy) => makeCombatant({ id, gx, gy, disposition: -1 });

/** The mover stands at (3,3) on an 8 x 8 board. */
function setup({ item = massiveRush(), foes, strikes = [clawStrike()], picks = [], size = 1 }) {
  const mover = makeCombatant({ id: "npc", gx: 3, gy: 3, disposition: -1, action: [item], actions: strikes, speed: 30 });
  mover.token.width = size;
  mover.token.height = size;
  const combat = makeCombat(mover, foes, { picks, width: 8, actionsRemaining: 3, mapIncrement: 0 });
  combat.scene.height = 8 * G;
  combat.turns = [mover, ...foes];
  return { mover, combat, descriptor: parseMovementAbility(item), item };
}
const plan = (s, posture, target) => planNpcMove(s.combat, s.mover, s.descriptor, posture, target);
const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
const ring = (cells, make = foe) => cells.map(([x, y], i) => make(`b${i}`, x, y));

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
});

describe("the real pack item parses as a Stride-and-Strike with a damage bonus", () => {
  it("Massive Rush: plan.strike limbs [claw], strikeDamageBonus +4 circumstance, 2 actions", () => {
    const d = parseMovementAbility(massiveRush());
    expect(d.cost).toBe(2);
    expect(d.plan.strike).toEqual({ limbs: ["claw"], timing: "end" });
    expect(d.plan.strikeDamageBonus).toEqual({ amount: 4, type: "circumstance" });
    expect(d.plan.strideStrikes).toBeNull();
    expect(d.plan.strideStrikeChain ?? null).toBeNull();
  });
});

describe("planNpcMove reposition for a bonus Stride-and-Strike (#2159)", () => {
  it("an adjacent opponent on open ground: an ok strike-kind plan, 1+ steps, ending in reach on a free cell", () => {
    const a = foe("a", 4, 3);
    const s = setup({ foes: [a] });
    const planned = plan(s, "reposition", a);
    expect(planned).toMatchObject({ ok: true, kind: "strike", reposition: true, retreatSquares: 0 });
    expect(planned.steps.length).toBeGreaterThanOrEqual(1);
    const end = planned.steps.at(-1);
    expect(planned.start).toEqual({ gx: 3, gy: 3 });
    expect(cheb(end, { gx: 4, gy: 3 })).toBe(1);
    expect(end).not.toEqual({ gx: 4, gy: 3 });
    expect(end).not.toEqual({ gx: 3, gy: 3 });
    expect(planned.action.slug).toBe("claw");
    expect(planned.budget.squares).toBeGreaterThanOrEqual(1);
  });

  it("a reach-10 claw (the live trait shape): the end cell is still within 2 squares and not the start", () => {
    const a = foe("a", 5, 3);
    const s = setup({ foes: [a], strikes: [clawStrike("failure", { reach: 10 })] });
    const planned = plan(s, "reposition", a);
    expect(planned.ok).toBe(true);
    const end = planned.steps.at(-1);
    expect(cheb(end, { gx: 5, gy: 3 })).toBeLessThanOrEqual(2);
    expect(end).not.toEqual({ gx: 3, gy: 3 });
  });

  it("a farther opponent: approach plans, reposition is not-in-reach", () => {
    const far = foe("a", 6, 3);
    const s = setup({ foes: [far] });
    expect(plan(s, "approach", far).ok).toBe(true);
    expect(plan(s, "reposition", far)).toMatchObject({ ok: false, reason: "not-in-reach" });
  });

  it("boxed in (every other cell in reach occupied): not offered", () => {
    const a = foe("a", 4, 3);
    const s = setup({ foes: [a, ...ring([[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4]])] });
    expect(plan(s, "reposition", a).ok).toBe(false);
  });

  it("a wall closing the only free in-reach cell is respected as for approach", () => {
    const a = foe("a", 4, 3);
    const s = setup({ foes: [a, ...ring([[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4]], ally)] }); // (5,4) is the one free cell
    expect(plan(s, "reposition", a).ok).toBe(true);
    const seg = (x1, y1, x2, y2) => ({ c: [x1 * G, y1 * G, x2 * G, y2 * G], move: 20, door: 0, ds: 0 });
    s.combat.scene.walls.contents = [seg(5, 4, 6, 4), seg(5, 5, 6, 5), seg(5, 4, 5, 5), seg(6, 4, 6, 5)];
    expect(plan(s, "reposition", a).ok).toBe(false);
  });

  it("approach against an adjacent opponent stays refused (already-in-reach)", () => {
    const a = foe("a", 4, 3);
    expect(plan(setup({ foes: [a] }), "approach", a)).toMatchObject({ ok: false, reason: "already-in-reach" });
  });

  it("a no-bonus plan.strike entry refuses reposition as a posture", () => {
    const a = foe("a", 4, 3);
    expect(plan(setup({ item: plainRush(), foes: [a] }), "reposition", a)).toMatchObject({ ok: false, reason: "posture" });
  });

  it("no ready claw Strike: nothing is offered", () => {
    const a = foe("a", 4, 3);
    const s = setup({ foes: [a], strikes: [] });
    expect(plan(s, "reposition", a)).toMatchObject({ ok: false, reason: "no-ready-strike" });
  });
});

describe("computeNpcMoveEntries offers reposition only for bonus entries (#2159)", () => {
  const entryOf = (s, targets) => computeNpcMoveEntries(s.combat, s.mover, targets, 3).find((e) => e.itemId === "ab1");

  it("an adjacent opponent: reposition (not approach); a far one: approach (not reposition)", () => {
    const near = foe("a", 4, 3);
    const far = foe("f", 7, 3);
    const entry = entryOf(setup({ foes: [near, far] }), [near, far]);
    expect(entry.kind).toBe("strike");
    expect(entry.strikeOptions).toEqual(expect.arrayContaining([{ posture: "reposition", targetId: "a" }, { posture: "approach", targetId: "f" }]));
    expect(entry.strikeOptions).not.toContainEqual({ posture: "approach", targetId: "a" });
    expect(entry.strikeOptions).not.toContainEqual({ posture: "reposition", targetId: "f" });
  });

  it("a no-bonus plan.strike entry gets no reposition option", () => {
    const near = foe("a", 4, 3);
    const entry = entryOf(setup({ item: plainRush(), foes: [near] }), [near]);
    expect(entry).toBeUndefined(); // adjacent: approach is refused, nothing else is offered
    const far = foe("f", 7, 3);
    const e2 = entryOf(setup({ item: plainRush(), foes: [far] }), [far]);
    expect(JSON.stringify(e2.strikeOptions)).not.toContain("reposition");
  });

  it("boxed in: no reposition option", () => {
    const a = foe("a", 4, 3);
    const foes = [a, ...ring([[3, 2], [4, 2], [5, 2], [5, 3], [3, 4], [4, 4], [5, 4], [2, 2], [2, 3], [2, 4]])];
    const entry = entryOf(setup({ foes }), foes);
    expect(JSON.stringify(entry?.strikeOptions ?? [])).not.toContain('"posture":"reposition","targetId":"a"');
  });
});

describe("description wording (#2159)", () => {
  it("reposition words the circling and the bonus; approach is unchanged", () => {
    const d = parseMovementAbility(massiveRush());
    const text = describeNpcMove(d.plan, { mode: "land", feet: 30, posture: "reposition", targetName: "Bob" });
    expect(text).toContain("circles Bob");
    expect(text).toContain("+4 circumstance damage");
    expect(describeNpcMove(d.plan, { mode: "land", feet: 30, posture: "approach", targetName: "Bob" })).not.toContain("circles");
  });
});

describe("through the AI turn: candidate offered, executed, bonus applied (#2159)", () => {
  let evaluated;
  beforeEach(() => {
    evaluated = [];
    globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
    globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
    globalThis.CONFIG.Dice.rolls = [
      class DamageRoll {
        constructor(formula) { this.formula = formula; evaluated.push(this); }
        async evaluate() { this.total = 4; return this; }
        async alter() { this.total = 8; return this; }
        toMessage = vi.fn(async () => {});
      },
    ];
    globalThis.ChatMessage.getSpeaker ??= () => ({});
  });
  const pick = [{ type: "npcMove", slug: "massive-rush", targetId: "a" }];
  const last = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result;

  it("the model's pick against the adjacent opponent yields the :reposition: candidate and the worded vocabulary entry", async () => {
    const s = setup({ foes: [foe("a", 4, 3)], picks: pick });
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.npcMoveVocabulary).toEqual([expect.objectContaining({ type: "npcMove", slug: "massive-rush", posture: "reposition", targetId: "a" })]);
    expect(pending.npcMoveVocabulary[0].summary).toContain("circles a");
    expect(pending.candidates.filter((c) => c.type === "npcMove").map((c) => c.id)).toEqual(["npcMove:ab1:reposition:a"]);
  });

  it("the fallback never selects it: with no model picks there is no npcMove candidate at all", async () => {
    const s = setup({ foes: [foe("a", 4, 3)], picks: null });
    const pending = await getPendingAgentTurn(s.combat);
    expect(pending.candidates.filter((c) => c.type === "npcMove")).toEqual([]);
  });

  it("applying it walks 1+ squares, Strikes, and adds the +4 on a hit (and the pack's push)", async () => {
    const claw = clawStrike("success");
    const s = setup({ foes: [foe("a", 4, 3)], strikes: [claw], picks: pick });
    await applyAgentDecision(s.combat, "npc", "npcMove:ab1:reposition:a", "r");
    const here = { gx: Math.round(s.mover.token.x / G), gy: Math.round(s.mover.token.y / G) };
    expect(here).not.toEqual({ gx: 3, gy: 3 });
    expect(cheb(here, { gx: 4, gy: 3 })).toBe(1);
    expect(s.mover.token.move).toHaveBeenCalled();
    expect(claw.rolledVariants).toEqual([0]);
    expect(evaluated.map((r) => r.formula)).toContain("(4)[untyped]");
    expect(last(s.combat).text).toContain("bonus damage");
    expect(last(s.combat).text).toContain("pushed a 10 ft");
  });

  it("a miss adds no bonus; a critical hit doubles it", async () => {
    for (const [outcome, count] of [["failure", 0], ["criticalSuccess", 1]]) {
      evaluated.length = 0;
      const s = setup({ foes: [foe("a", 4, 3)], strikes: [clawStrike(outcome)], picks: pick });
      await applyAgentDecision(s.combat, "npc", "npcMove:ab1:reposition:a", "r");
      expect(evaluated.filter((r) => r.formula === "(4)[untyped]")).toHaveLength(count);
    }
  });

  it("a Stride disrupted on the way makes no Strike", async () => {
    const claw = clawStrike("success");
    const s = setup({ foes: [foe("a", 4, 3)], strikes: [claw], picks: pick });
    s.mover.token.move = vi.fn(async function ({ x, y }) { Object.assign(this, { x, y }); s.mover.isDefeated = true; });
    await applyAgentDecision(s.combat, "npc", "npcMove:ab1:reposition:a", "r");
    expect(claw.rolledVariants).toEqual([]);
    expect(evaluated).toHaveLength(0);
  });

  it("approach against the adjacent opponent is still refused at execution and spends nothing", async () => {
    const claw = clawStrike("success");
    const s = setup({ foes: [foe("a", 4, 3)], strikes: [claw], picks: pick });
    await applyAgentDecision(s.combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(claw.rolledVariants).toEqual([]);
  });
});
