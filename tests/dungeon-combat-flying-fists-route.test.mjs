// tests/dungeon-combat-flying-fists-route.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { applyAgentDecision } from "../scripts/dungeon-combat.mjs";
import { parseMovementAbility, REVIEWED_RIDER_HASHES } from "../scripts/npc-move-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { extendStrikeRoute } from "../scripts/npc-move-strike-route.mjs";
import { resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #3052: Flying Fists (akhana, "up to four fist Strikes against different targets") is not one of the reviewed texts: the
// generic #1408 grammar reads it as a plan of up to FOUR Strikes at different creatures, so the #3050 route extension runs for it
// with four candidates. The route must end, stay inside the creature's own movement, and treat repeats, ties and the defeated.

const TEXT = "<p>The akhana Flies and makes up to four fist Strikes against different targets at any points during this movement. The attacks count toward its multiple attack penalty normally, but the penalty does not increase until after Flying Fists is complete.</p>";
const fistsItem = () => ({ id: "ab1", name: "Flying Fists", type: "action", slug: null, system: { description: { value: TEXT }, actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null }, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });

describe("Flying Fists through the real parser (#3052)", () => {
  it("is parsed by the generic grammar, not a reviewed text: up to four fist Strikes, MAP deferred, flying", () => {
    expect(REVIEWED_RIDER_HASHES[descriptionHash(TEXT)]).toBeUndefined();
    const d = parseMovementAbility(fistsItem());
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({ kind: "move", modes: ["fly"], strideStrikes: { limb: "fist", maxStrikes: 4, mapRule: "deferredIncrease", perStride: false } });
    expect(d.plan.strideStrikes.allowRepeatTarget).toBeUndefined();
  });

  const { packsDir } = resolvePf2eDataDir();
  const akhana = `${packsDir}/pathfinder-monster-core/akhana.json`;
  it.skipIf(!existsSync(akhana))("the pf2e pack's own Flying Fists is the same text and parses the same", () => {
    const real = JSON.parse(readFileSync(akhana, "utf8")).items.find((i) => i.name === "Flying Fists");
    expect(real.system.description.value).toBe(TEXT);
    expect(parseMovementAbility(real).plan.strideStrikes).toMatchObject({ limb: "fist", maxStrikes: 4, mapRule: "deferredIncrease" });
  });
});

class DamageRoll {
  constructor(formula) { this.formula = formula; }
  async evaluate() { this.total = 7; return this; }
  async alter() { return { total: 14 }; }
}
function fist() {
  const strike = makeStrike(makeWeapon({ id: "fist-w", slug: "fist" }));
  strike.label = "Fist";
  strike.item.system.damageRolls = { a: { damage: "1d6", damageType: "bludgeoning" } };
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  }
  return strike;
}
const rolls = (strike) => strike.variants.map((v) => v.roll.mock.calls.length);
const hero = (id, gx, gy) => { const c = makeCombatant({ id, gx, gy, disposition: 1 }); c.token.elevation = 0; return c; };
const lastText = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text;
async function run(opponents, targetId, flySquares = 6) {
  const strike = fist();
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [fistsItem()], actions: [strike] });
  mover.actor.system.movement.speeds = { fly: { value: flySquares * 5 } };
  mover.token.elevation = 0;
  const combat = makeCombat(mover, opponents, { picks: [{ type: "npcMove", slug: "flying-fists", targetId }], width: 30, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...opponents];
  await applyAgentDecision(combat, "npc", `npcMove:ab1:approach:${targetId}`, "r");
  return { combat, mover, strike };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
});

describe("Flying Fists route extension with four creatures (#3052)", () => {
  it("four creatures in a line inside the Fly Speed: four Strikes, one at each, the walk ends in reach of the last", async () => {
    const heroes = [hero("a", 3, 1), hero("b", 5, 1), hero("c", 7, 1), hero("d", 9, 1)];
    const { combat, mover, strike } = await run(heroes, "a", 10);
    expect(lastText(combat)).toContain("4 Strikes at a, b, c, d");
    expect(rolls(strike)).toEqual([4, 0, 0]); // MAP deferred: every Strike at the turn's MAP
    expect(turnState(combat).mapIncrement).toBe(4);
    expect(mover.token.x / G).toBeLessThanOrEqual(10);
  });

  it("the creatures lie further than the Fly Speed: the walk never leaves the creature's own movement, fewer Strikes are made", async () => {
    const heroes = [hero("a", 3, 1), hero("b", 5, 1), hero("c", 7, 1), hero("d", 12, 1)];
    const { combat, mover } = await run(heroes, "a", 6);
    expect(mover.token.x / G).toBeLessThanOrEqual(6);
    expect(lastText(combat)).toContain("3 Strikes at a, b, c");
  });

  it("five creatures in reach: exactly four Strikes, none twice; a defeated one is left out", async () => {
    const down = hero("down", 1, 2);
    down.isDefeated = true;
    const heroes = [hero("a", 3, 1), hero("b", 3, 0), hero("c", 3, 2), down, hero("d", 2, 0), hero("e", 2, 2)];
    const { combat, strike } = await run(heroes, "a", 6);
    const named = lastText(combat).match(/(\d) Strikes? at ([\w, ]+)/);
    expect(named[1]).toBe("4");
    const targets = named[2].split(", ");
    expect(new Set(targets).size).toBe(4);
    expect(targets).not.toContain("down");
    expect(rolls(strike)).toEqual([4, 0, 0]);
  });

  it("two creatures equally far on either side: the same route twice (ties are broken by position, not by chance)", async () => {
    const make = () => [hero("a", 3, 1), hero("b1", 6, 0), hero("b2", 6, 2)];
    const first = await run(make(), "a", 8);
    const second = await run(make(), "a", 8);
    expect(lastText(first.combat)).toBe(lastText(second.combat));
    expect(first.mover.token.x).toBe(second.mover.token.x);
    expect(first.mover.token.y).toBe(second.mover.token.y);
  });

  it("with the first creature already in reach (#3052) and three more along the way: four Strikes", async () => {
    const heroes = [hero("a", 1, 1), hero("b", 4, 1), hero("c", 6, 1), hero("d", 8, 1)];
    const { combat } = await run(heroes, "a", 10);
    expect(lastText(combat)).toContain("4 Strikes at a, b, c, d");
  });
});

describe("extendStrikeRoute with maxStrikes 4 always ends inside its budget (#3052)", () => {
  const near = (cell, o) => Math.max(Math.abs(cell.gx - o.gx), Math.abs(cell.gy - o.gy));
  const foes = ["a", "b", "c", "d", "e", "f"].map((id, i) => ({ id, gx: 3 + 4 * i, gy: 1, isDefeated: false }));
  const make = (routeTo) => ({
    canStrikeFrom: (cell, o) => near(cell, o) <= 1,
    distanceBetween: near,
    costOf: (cells) => cells.length,
    routeTo,
  });
  const walkToward = (from, o, left) => {
    const out = [];
    let c = from;
    while (near(c, o) > 1 && out.length < left) {
      c = { gx: c.gx + Math.sign(o.gx - c.gx), gy: c.gy + Math.sign(o.gy - c.gy) };
      out.push(c);
    }
    return out;
  };
  const input = (budgetSquares) => ({ start: { gx: 0, gy: 1 }, steps: [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }], opponents: foes, maxStrikes: 4, budgetSquares });

  it("never adds more than the budget, for every budget", () => {
    for (let budget = 0; budget <= 30; budget += 1) {
      const route = extendStrikeRoute(input(budget), make(walkToward));
      expect(route.length, `budget ${budget}`).toBeLessThanOrEqual(Math.max(budget, 2));
    }
  });

  it("terminates when a route never reaches its creature (the walk stops short, or is empty, or repeats a cell)", () => {
    expect(extendStrikeRoute(input(20), make(() => null))).toHaveLength(2);
    expect(extendStrikeRoute(input(20), make(() => []))).toHaveLength(2);
    const calls = vi.fn(() => [{ gx: 2, gy: 1 }]);
    expect(extendStrikeRoute(input(20), make(calls))).toHaveLength(2);
    expect(calls.mock.calls.length).toBeLessThanOrEqual(4 * foes.length);
  });

  it("stops asking once four creatures are in reach", () => {
    const routeTo = vi.fn(walkToward);
    extendStrikeRoute(input(40), make(routeTo));
    expect(routeTo.mock.calls.length).toBeLessThanOrEqual(3); // the first creature's reach is the start; three more needed
  });
});
