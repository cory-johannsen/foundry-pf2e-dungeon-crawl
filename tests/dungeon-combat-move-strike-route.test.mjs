// tests/dungeon-combat-move-strike-route.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries, planNpcMove } from "../scripts/dungeon-combat.mjs";
import { npcMoveDescriptorFor } from "../scripts/combat-leaves-4.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1898 (live, v0.134.325): Rocketing Strafe and Flying Leap made ONE Strike with a second hero 1 or 2 squares from
// the first. The approach walk stopped at the first square in reach of the chosen target, so the second creature was
// never in reach of any point on the route. Texts are the unedited pf2e 8.7.2 items (npc-move-multi-strike-8.7.2.json).
// Live shapes: a TokenDocument's `elevation` is a number; a Strike action's `slug` is the item slug, `label` its name.

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8"));
const realItem = (actor, name) => {
  const entry = FIXTURE.entries.find((e) => e.actor === actor && e.name === name);
  return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
};

class DamageRoll {
  constructor(formula) { this.formula = formula; DamageRoll.log.push(formula); }
  async evaluate() { this.total = 7; return this; }
  async alter(mult) { DamageRoll.log.push(`x${mult}`); return { total: 14 }; }
}
DamageRoll.log = [];

function hitter(slug, label) {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  strike.label = label;
  strike.item.system.damageRolls = { a: { damage: "1d8", damageType: "slashing" } };
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [] }); });
  }
  return strike;
}
const rolls = (strike) => strike.variants.map((v) => v.roll.mock.calls.length);
const grounded = (c) => { c.token.elevation = 0; return c; };
const hero = (id, gx, gy) => grounded(makeCombatant({ id, gx, gy, disposition: 1 }));

function setup({ item, opponents, strike, targetId }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: [strike] });
  mover.actor.system.movement.speeds = { fly: { value: 30 } };
  mover.token.elevation = 0;
  const combat = makeCombat(mover, opponents, { picks: [{ type: "npcMove", slug: item.name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, ""), targetId }], width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...opponents];
  return { mover, combat };
}
const lastText = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
  DamageRoll.log = [];
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
});

// the second hero is 1 square (diagonal) and 2 squares (in line) from the first, which is the nearer one the AI picked
const SECOND = [["1 square from the first", 5, 2], ["2 squares from the first", 6, 1]];

describe.each(SECOND)("two heroes, the second %s (#1898)", (_label, gx2, gy2) => {
  it("Rocketing Strafe: two melee Strikes at two different creatures, +2d6 on each, normal MAP", async () => {
    const slide = hitter("fist", "Fist");
    const [h1, h2] = [hero("h1", 4, 1), hero("h2", gx2, gy2)];
    const { combat } = setup({ item: realItem("Rocketeer", "Rocketing Strafe"), opponents: [h1, h2], strike: slide, targetId: "h1" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:h1", "r");
    const records = combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.strikeRecords ?? [];
    expect(lastText(combat)).toContain("2 Strikes at h1, h2");
    expect(rolls(slide)).toEqual([1, 1, 0]); // the 1st and 2nd MAP variants
    expect(DamageRoll.log.filter((f) => /2d6/.test(f))).toHaveLength(2);
    expect(h1.actor.applyDamage).toHaveBeenCalled();
    expect(h2.actor.applyDamage).toHaveBeenCalled();
    expect(records.length === 0 || new Set(records.map((r) => r.targetId)).size === 2).toBe(true);
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  it("Flying Leap: two Strikes at two different creatures, 2d6 precision on each, both at the turn's MAP", async () => {
    const sword = hitter("sword", "Sword");
    const [h1, h2] = [hero("h1", 4, 1), hero("h2", gx2, gy2)];
    const { combat, mover } = setup({ item: realItem("Wereant Disciple", "Flying Leap"), opponents: [h1, h2], strike: sword, targetId: "h1" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:h1", "r");
    expect(mover.token.elevation).toBe(10);
    expect(lastText(combat)).toContain("2 Strikes at h1, h2");
    expect(rolls(sword)).toEqual([2, 0, 0]);
    expect(DamageRoll.log.filter((f) => /2d6\[precision\]/.test(f))).toHaveLength(2);
    expect(h1.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(h2.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(combat).mapIncrement).toBe(2);
  });
});

describe("the route is not extended when it would not help (#1898)", () => {
  it("a second hero beyond the Fly budget: one Strike, no extra movement past what is needed", async () => {
    const sword = hitter("sword", "Sword");
    const [h1, h2] = [hero("h1", 4, 1), hero("h2", 17, 1)];
    const { combat, mover } = setup({ item: realItem("Wereant Disciple", "Flying Leap"), opponents: [h1, h2], strike: sword, targetId: "h1" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:h1", "r");
    expect(lastText(combat)).toContain("1 Strike at h1");
    expect(mover.token.x / G).toBe(3);
  });
});

describe("neighbouring abilities (#1898)", () => {
  it("Aerial Attack (the text never says different targets): the route is not extended, both Strikes at the one creature in reach", async () => {
    const wing = hitter("wing", "Wing");
    const [a, b] = [hero("a", 4, 1), hero("b", 7, 1)];
    const { combat, mover } = setup({ item: realItem("Alicorn", "Aerial Attack"), opponents: [a, b], strike: wing, targetId: "a" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(lastText(combat)).toContain("2 Strikes at a, a");
    expect(mover.token.x / G).toBe(3);
  });

  it("Heads Will Roll!: the second creature 2 squares from the first also takes a chin blade Strike", async () => {
    const chin = hitter("chin-blade", "Chin Blade");
    const item = realItem("Vorpal Dragon (Adult)", "Heads Will Roll!");
    item.system.frequency = { max: 1, per: "PT1M", value: 1 }; // live: pf2e's prepareBaseData sets value ??= max
    const [a, b] = [hero("a", 4, 1), hero("b", 6, 1)];
    const { combat } = setup({ item, opponents: [a, b], strike: chin, targetId: "a" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(lastText(combat)).toContain("2 Strikes at a, b");
    expect(rolls(chin)).toEqual([2, 0, 0]);
  });
});

// #3052: the chosen target is ALREADY in reach at the start and a second creature is a short move away. planNpcMove
// returned `already-in-reach`, so the ability was never offered and one plain Strike was all the creature made.
describe("the first target is already in reach (#3052)", () => {
  // the entry is offered for a target when one of its valid (posture, target) pairs is `approach` at that target
  const entries = (combat, mover, opponents, targetId = opponents[0].id) =>
    computeNpcMoveEntries(combat, mover, opponents, 3).filter((e) => e.validPostures?.some((v) => v.posture === "approach" && v.targetId === targetId)).map((e) => e.name);

  it("Rocketing Strafe: offered, and two melee Strikes at two different creatures (the second after a short move)", async () => {
    const slide = hitter("fist", "Fist");
    const [h1, h2] = [hero("h1", 1, 1), hero("h2", 5, 1)];
    const { combat, mover } = setup({ item: realItem("Rocketeer", "Rocketing Strafe"), opponents: [h1, h2], strike: slide, targetId: "h1" });
    expect(entries(combat, mover, [h1, h2])).toContain("Rocketing Strafe");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:h1", "r");
    expect(lastText(combat)).toContain("2 Strikes at h1, h2");
    expect(rolls(slide)).toEqual([1, 1, 0]);
    expect(mover.token.x / G).toBeGreaterThan(1);
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  it("Flying Leap: two Strikes at two different creatures, 2d6 precision on each", async () => {
    const sword = hitter("sword", "Sword");
    const [h1, h2] = [hero("h1", 1, 1), hero("h2", 4, 2)];
    const { combat } = setup({ item: realItem("Wereant Disciple", "Flying Leap"), opponents: [h1, h2], strike: sword, targetId: "h1" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:h1", "r");
    expect(lastText(combat)).toContain("2 Strikes at h1, h2");
    expect(rolls(sword)).toEqual([2, 0, 0]);
    expect(DamageRoll.log.filter((f) => /2d6\[precision\]/.test(f))).toHaveLength(2);
  });

  it("Heads Will Roll!: offered with the first creature in reach, two chin blade Strikes at two creatures", async () => {
    const chin = hitter("chin-blade", "Chin Blade");
    const item = realItem("Vorpal Dragon (Adult)", "Heads Will Roll!");
    item.system.frequency = { max: 1, per: "PT1M", value: 1 };
    const [a, b] = [hero("a", 1, 1), hero("b", 5, 1)];
    const { combat, mover } = setup({ item, opponents: [a, b], strike: chin, targetId: "a" });
    expect(entries(combat, mover, [a, b])).toContain("Heads Will Roll!");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(lastText(combat)).toContain("2 Strikes at a, b");
  });

  it("no second creature within the movement: still not offered (already-in-reach)", async () => {
    const sword = hitter("sword", "Sword");
    const [h1, h2] = [hero("h1", 1, 1), hero("h2", 19, 1)];
    const { combat, mover } = setup({ item: realItem("Wereant Disciple", "Flying Leap"), opponents: [h1, h2], strike: sword, targetId: "h1" });
    expect(entries(combat, mover, [h1, h2])).not.toContain("Flying Leap");
    expect(entries(combat, mover, [h1])).not.toContain("Flying Leap");
  });

  it("a defeated second creature is not walked to: not offered", () => {
    const sword = hitter("sword", "Sword");
    const [h1, h2] = [hero("h1", 1, 1), hero("h2", 5, 1)];
    h2.isDefeated = true;
    const { combat, mover } = setup({ item: realItem("Wereant Disciple", "Flying Leap"), opponents: [h1, h2], strike: sword, targetId: "h1" });
    expect(entries(combat, mover, [h1, h2])).not.toContain("Flying Leap");
  });

  it("Aerial Attack (repeat targets allowed) with the first creature in reach and a second further on: not offered", () => {
    const wing = hitter("wing", "Wing");
    const [a, b] = [hero("a", 1, 1), hero("b", 5, 1)];
    const { combat, mover } = setup({ item: realItem("Alicorn", "Aerial Attack"), opponents: [a, b], strike: wing, targetId: "a" });
    expect(entries(combat, mover, [a, b])).not.toContain("Aerial Attack");
  });

  it("planNpcMove: the walk it plans from beside the first target is a real, ok walk that ends in reach of the second", () => {
    const sword = hitter("sword", "Sword");
    const leap = realItem("Wereant Disciple", "Flying Leap");
    const [h1, h2] = [hero("h1", 1, 1), hero("h2", 5, 1)];
    const { combat, mover } = setup({ item: leap, opponents: [h1, h2], strike: sword, targetId: "h1" });
    const descriptor = npcMoveDescriptorFor(combat, mover, leap);
    const planned = planNpcMove(combat, mover, descriptor, "approach", h1);
    expect(planned).toMatchObject({ ok: true, kind: "move", walk: { status: "ok" } });
    expect(planned.walk.waypoint.steps.length).toBeGreaterThan(0);
    expect(planned.walk.waypoint.steps.at(-1).gx).toBeGreaterThanOrEqual(4);
  });

  it("a first target walled in by other creatures (no route to it) stays unoffered however many others are near", () => {
    const sword = hitter("sword", "Sword");
    const leap = realItem("Wereant Disciple", "Flying Leap");
    const ring = [];
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) if (dx || dy) ring.push(hero(`r${dx}${dy}`, 3 + dx, 1 + dy));
    const target = hero("t", 3, 1);
    const { combat, mover } = setup({ item: leap, opponents: [target, ...ring], strike: sword, targetId: "t" });
    const descriptor = npcMoveDescriptorFor(combat, mover, leap);
    expect(planNpcMove(combat, mover, descriptor, "approach", target).ok).toBe(false);
  });
});
