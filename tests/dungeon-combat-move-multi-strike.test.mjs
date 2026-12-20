// tests/dungeon-combat-move-multi-strike.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
import { npcMoveStrikeActions } from "../scripts/combat-leaves-2.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState } from "./helpers/feat-execution-fixture.mjs";

// #1408: Stride/Fly "and make up to N Strikes at any point during the
// movement, each at a different target", deferred or normal MAP. Texts are the
// unedited pf2e 8.7.2 items (tests/fixtures/npc-move-multi-strike-8.7.2.json).

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8"));
const realItem = (name, id = "ab1") => {
  const entry = FIXTURE.entries.find((e) => e.name === name);
  const item = JSON.parse(JSON.stringify(entry.item));
  return Object.assign(item, { id, slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
};

// `label` is the item's display name (live: action.label "Chin Blade" beside action.slug "chin-blade").
function strikeWithOutcome(slug, outcome = "success", label = null) {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  if (label) strike.label = label;
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [] });
    });
  }
  return strike;
}
const rolls = (strike) => strike.variants.map((v) => v.roll.mock.calls.length);

function setup({ item, opponents, strikes, speeds = { land: { value: 30 } }, mapIncrement = 0, targetId, width = 20 }) {
  const mover = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1, action: [item], actions: strikes });
  mover.actor.system.movement.speeds = speeds;
  const pick = { type: "npcMove", slug: item.name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, ""), targetId };
  const combat = makeCombat(mover, opponents, { picks: [pick], width, actionsRemaining: 3, mapIncrement });
  combat.turns = [mover, ...opponents];
  return { mover, combat };
}
const foe = (id, gx, gy = 1) => makeCombatant({ id, gx, gy, disposition: 1 });
const lastText = (combat) => combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).result.text;

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
});

describe("move with up to N Strikes (#1408)", () => {
  it("Flying Fists (deferred MAP): up to four Strikes along one Fly, all at the turn's MAP, which then rises by the number made", async () => {
    const fist = strikeWithOutcome("fist");
    const [a, b, c] = [foe("a", 3, 0), foe("b", 5, 2), foe("c", 7)];
    const { combat } = setup({ item: realItem("Flying Fists"), opponents: [a, b, c], strikes: [fist], speeds: { fly: { value: 30 } }, targetId: "c" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:c", "r");
    expect(rolls(fist)).toEqual([3, 0, 0]);
    expect(lastText(combat)).toContain("3 Strikes at a, b, c");
    expect(turnState(combat).mapIncrement).toBe(3);
  });

  it("Flying Fists: more reachable targets than N makes exactly N Strikes", async () => {
    const fist = strikeWithOutcome("fist");
    const opponents = [foe("a", 3, 0), foe("b", 4, 2), foe("c", 5, 0), foe("d", 6, 2), foe("e", 7, 0), foe("f", 9)];
    const { combat } = setup({ item: realItem("Flying Fists"), opponents, strikes: [fist], speeds: { fly: { value: 40 } }, targetId: "f" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:f", "r");
    expect(rolls(fist)[0]).toBe(4);
    expect(turnState(combat).mapIncrement).toBe(4);
  });

  it("Flying Fists: a critical failure does not end the movement (the text has no such sentence)", async () => {
    const fist = strikeWithOutcome("fist", "criticalFailure");
    const { combat } = setup({ item: realItem("Flying Fists"), opponents: [foe("a", 3, 0), foe("b", 5, 2), foe("c", 7)], strikes: [fist], speeds: { fly: { value: 30 } }, targetId: "c" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:c", "r");
    expect(rolls(fist)[0]).toBe(3);
    expect(lastText(combat)).not.toContain("critical failure ended");
  });

  it("Lumbering Swings (normal MAP): Strike one, two and three roll at the 1st, 2nd and 3rd MAP variants", async () => {
    const fist = strikeWithOutcome("fist");
    const { combat } = setup({ item: realItem("Lumbering Swings"), opponents: [foe("a", 3, 0), foe("b", 5, 2), foe("c", 7)], strikes: [fist], targetId: "c" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:c", "r");
    expect(rolls(fist)).toEqual([1, 1, 1]);
    expect(turnState(combat).mapIncrement).toBe(3);
  });

  it("Lumbering Swings: starts from the turn's MAP (variant +1, +2, then capped at the last)", async () => {
    const fist = strikeWithOutcome("fist");
    const { combat } = setup({ item: realItem("Lumbering Swings"), opponents: [foe("a", 3, 0), foe("b", 5, 2), foe("c", 7)], strikes: [fist], mapIncrement: 1, targetId: "c" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:c", "r");
    expect(rolls(fist)).toEqual([0, 1, 2]);
  });

  it("Rampaging Strikes (no limb named): plans and runs against any ready melee Strike without throwing", async () => {
    const sword = strikeWithOutcome("longsword");
    const { combat } = setup({ item: realItem("Rampaging Strikes"), opponents: [foe("a", 3, 0), foe("b", 5)], strikes: [sword], targetId: "b" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(rolls(sword)).toEqual([2, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, b");
  });

  it("Rampaging Strikes: a mover with no ready melee Strike is not offered it", () => {
    const { combat, mover } = setup({ item: realItem("Rampaging Strikes"), opponents: [foe("a", 5)], strikes: [], targetId: "a" });
    expect(() => computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).not.toThrow();
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });

  it("Rampaging Strikes: a mover with a melee Strike is offered it", () => {
    const { combat, mover } = setup({ item: realItem("Rampaging Strikes"), opponents: [foe("a", 5)], strikes: [strikeWithOutcome("longsword")], targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3).map((e) => e.name)).toEqual(["Rampaging Strikes"]);
  });

  it("a Fly ability moves with the Fly Speed; a mover with no Fly Speed is not offered it", () => {
    const fist = strikeWithOutcome("fist");
    const flier = setup({ item: realItem("Flying Fists"), opponents: [foe("a", 8)], strikes: [fist], speeds: { fly: { value: 40 }, land: { value: 20 } }, targetId: "a" });
    const [entry] = computeNpcMoveEntries(flier.combat, flier.mover, [flier.combat.combatants[1]], 3);
    expect(entry).toMatchObject({ mode: "fly", feet: 40 });
    const walker = setup({ item: realItem("Flying Fists"), opponents: [foe("a", 8)], strikes: [fist], speeds: { land: { value: 30 } }, targetId: "a" });
    expect(computeNpcMoveEntries(walker.combat, walker.mover, [walker.combat.combatants[1]], 3)).toEqual([]);
  });

  it("Flying Fists flies at the Fly Speed budget, not the land Speed", async () => {
    const fist = strikeWithOutcome("fist");
    const { combat, mover } = setup({ item: realItem("Flying Fists"), opponents: [foe("far", 12)], strikes: [fist], speeds: { fly: { value: 60 }, land: { value: 10 } }, targetId: "far" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:far", "r");
    expect(mover.token.x / G).toBe(11);
    expect(rolls(fist)[0]).toBe(1);
  });

  it("Rolling Assault: Strides twice (both Strides' squares) and the Strikes are not limited to one per Stride", async () => {
    const spine = strikeWithOutcome("spine");
    const [a, a2, b] = [foe("a", 2, 0), foe("a2", 2, 2), foe("b", 9)];
    const { combat, mover } = setup({ item: realItem("Rolling Assault"), opponents: [a, a2, b], strikes: [spine], speeds: { land: { value: 20 } }, targetId: "b" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(mover.token.x / G).toBe(8); // two 4-square Strides
    expect(rolls(spine)).toEqual([2, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, a2");
  });

  it("a creature in reach along the whole route is struck once", async () => {
    const fist = strikeWithOutcome("fist");
    const { combat } = setup({ item: realItem("Flying Fists"), opponents: [foe("a", 3, 0), foe("c", 8)], strikes: [fist], speeds: { fly: { value: 40 } }, targetId: "c" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:c", "r");
    expect(rolls(fist)[0]).toBe(2);
    expect(lastText(combat)).toContain("2 Strikes at a, c");
  });

  it("Aerial Attack (#1958): the text never says different targets, so one creature in reach takes both Strikes at the turn's MAP", async () => {
    const wing = strikeWithOutcome("wing");
    const { combat } = setup({ item: realItem("Aerial Attack"), opponents: [foe("a", 4)], strikes: [wing], speeds: { fly: { value: 30 } }, targetId: "a" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(rolls(wing)).toEqual([2, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, a");
    expect(turnState(combat).mapIncrement).toBe(2);
  });
});

// #1898: Heads Will Roll! through the real parser and executor. The live item carries `frequency.value`
// (pf2e's prepareBaseData sets `value ??= max`); the compendium shape has only `{ max, per }`.
describe("Heads Will Roll! (#1898)", () => {
  const liveHwr = (value = 1) => {
    const item = realItem("Heads Will Roll!");
    item.system.frequency = { max: 1, per: "PT1M", value };
    return item;
  };
  const opts = (item, opponents, extra = {}) => setup({ item, opponents, strikes: [strikeWithOutcome("chin-blade", "success", "Chin Blade")], speeds: { fly: { value: 30 } }, ...extra });

  it("two creatures in reach: two chin blade Strikes at two different creatures, MAP rising only after both", async () => {
    const chin = strikeWithOutcome("chin-blade", "success", "Chin Blade");
    const { combat } = setup({ item: liveHwr(), opponents: [foe("a", 3, 0), foe("b", 6, 2)], strikes: [chin], speeds: { fly: { value: 30 } }, targetId: "b" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(rolls(chin)).toEqual([2, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, b");
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  it("one creature in reach: one Strike", async () => {
    const chin = strikeWithOutcome("chin-blade", "success", "Chin Blade");
    const { combat } = setup({ item: liveHwr(), opponents: [foe("a", 4)], strikes: [chin], speeds: { fly: { value: 30 } }, targetId: "a" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(rolls(chin)).toEqual([1, 0, 0]);
    expect(turnState(combat).mapIncrement).toBe(1);
  });

  it("the budget is twice the Fly Speed (Flies twice) in one movement", async () => {
    const chin = strikeWithOutcome("chin-blade", "success", "Chin Blade");
    const { combat, mover } = setup({ item: liveHwr(), opponents: [foe("far", 12)], strikes: [chin], speeds: { fly: { value: 30 } }, targetId: "far" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:far", "r");
    expect(mover.token.x / G).toBe(11); // 12 squares of budget, ends adjacent
    expect(rolls(chin)[0]).toBe(1);
  });

  it("using it spends the frequency, and a spent one is not offered again", async () => {
    const item = liveHwr();
    const { combat, mover } = opts(item, [foe("a", 4)], { targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3).map((e) => e.name)).toEqual(["Heads Will Roll!"]);
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    const spent = opts(liveHwr(0), [foe("a", 4)], { targetId: "a" });
    expect(computeNpcMoveEntries(spent.combat, spent.mover, [spent.combat.combatants[1]], 3)).toEqual([]);
  });

  it("a mover with no chin blade Strike is not offered it", () => {
    const { combat, mover } = setup({ item: liveHwr(), opponents: [foe("a", 5)], strikes: [], speeds: { fly: { value: 30 } }, targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });

  it("a one-word-changed text is not offered", () => {
    const item = liveHwr();
    item.system.description.value = item.system.description.value.replace("two chin blade", "three chin blade");
    const { combat, mover } = opts(item, [foe("a", 4)], { targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });
});

// #1898: Flying Leap (Wereant Disciple) and Rocketing Strafe (Rocketeer) through the real parser and executor.
// Live shapes: a TokenDocument's `elevation` is always a number (0 on the ground); a melee item's damage type is
// `system.damageRolls[id].damageType`; a Strike action's `slug` is the item slug and `label` its display name.
describe("bonusDamage riders (#1898)", () => {
  class DamageRoll {
    constructor(formula) { this.formula = formula; DamageRoll.log.push(formula); }
    async evaluate() { this.total = 7; return this; }
    async alter(mult) { DamageRoll.log.push(`x${mult}`); return { total: 14 }; }
  }
  DamageRoll.log = [];
  const grounded = (c) => { c.token.elevation = 0; return c; };
  const hitter = (slug, label, outcome = "success", damageType = "slashing") => {
    const strike = strikeWithOutcome(slug, outcome, label);
    strike.item.system.damageRolls = { a: { damage: "1d8", damageType } };
    return strike;
  };
  beforeEach(() => {
    DamageRoll.log = [];
    globalThis.CONFIG.Dice.rolls = [DamageRoll];
  });
  // the fixture's first "Flying Leap" is the Desmohund's: take the Wereant Disciple's
  const disciple = () => {
    const entry = FIXTURE.entries.find((e) => e.actor === "Wereant Disciple" && e.name === "Flying Leap");
    return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  };
  const strafe = () => {
    const entry = FIXTURE.entries.find((e) => e.actor === "Rocketeer" && e.name === "Rocketing Strafe");
    return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  };

  it("Flying Leap: two Strikes at different creatures, 2d6 precision on each hit because the flying disciple is above them", async () => {
    const sword = hitter("sword", "Sword");
    const a = grounded(foe("a", 3, 0));
    const b = grounded(foe("b", 6, 2));
    const { combat, mover } = setup({ item: disciple(), opponents: [a, b], strikes: [sword], speeds: { fly: { value: 30 } }, targetId: "b" });
    mover.token.elevation = 0;
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(mover.token.elevation).toBe(10);
    expect(rolls(sword)).toEqual([2, 0, 0]); // both at the turn's MAP, none higher
    expect(DamageRoll.log).toEqual(["(2d6[precision])[slashing]", "(2d6[precision])[slashing]"]);
    expect(a.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(b.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(turnState(combat).mapIncrement).toBe(2);
    expect(lastText(combat)).toContain("2 Strikes at a, b");
  });

  it("Flying Leap: a critical hit doubles the precision damage; a miss adds none", async () => {
    const crit = hitter("sword", "Sword", "criticalSuccess");
    const target = grounded(foe("a", 4));
    const first = setup({ item: disciple(), opponents: [target], strikes: [crit], speeds: { fly: { value: 30 } }, targetId: "a" });
    first.mover.token.elevation = 0;
    await applyAgentDecision(first.combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(DamageRoll.log).toEqual(["(2d6[precision])[slashing]", "x2"]);
    DamageRoll.log = [];
    const miss = hitter("sword", "Sword", "failure");
    const second = setup({ item: disciple(), opponents: [grounded(foe("a", 4))], strikes: [miss], speeds: { fly: { value: 30 } }, targetId: "a" });
    second.mover.token.elevation = 0;
    await applyAgentDecision(second.combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(DamageRoll.log).toEqual([]);
  });

  it("Flying Leap: a target that is not below the flying disciple (a flier at 10 ft) gets no bonus, with a GM note", async () => {
    const sword = hitter("sword", "Sword");
    const flier = foe("a", 4);
    flier.token.elevation = 10;
    const { combat, mover } = setup({ item: disciple(), opponents: [flier], strikes: [sword], speeds: { fly: { value: 30 } }, targetId: "a" });
    mover.token.elevation = 0;
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(rolls(sword)[0]).toBe(1);
    expect(DamageRoll.log).toEqual([]);
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).gmNote).toContain("not above a by token elevation");
  });

  it("Flying Leap: an unreadable target elevation fails closed (no bonus) with the same note", async () => {
    const sword = hitter("sword", "Sword");
    const { combat, mover } = setup({ item: disciple(), opponents: [foe("a", 4)], strikes: [sword], speeds: { fly: { value: 30 } }, targetId: "a" });
    mover.token.elevation = 0;
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(DamageRoll.log).toEqual([]);
    expect(combat.getFlag("pf2e-dungeon-crawl", "agentLog").at(-1).gmNote).toContain("add 2d6 precision damage by hand");
  });

  it("Flying Leap: a creature that began Hidden stays Hidden until after both Strikes, then the deferral is cleared", async () => {
    const seen = [];
    const sword = hitter("sword", "Sword");
    const a = grounded(foe("a", 3, 0));
    const b = grounded(foe("b", 6, 2));
    const { combat, mover } = setup({ item: disciple(), opponents: [a, b], strikes: [sword], speeds: { fly: { value: 30 } }, targetId: "b" });
    mover.token.elevation = 0;
    const flags = { npc: { a: "hidden", b: "hidden" } };
    const getFlag = combat.getFlag;
    combat.getFlag = (m, key) => (key === "detection" ? flags : getFlag(m, key));
    for (const variant of sword.variants) {
      const roll = variant.roll;
      variant.roll = vi.fn(async (...args) => {
        seen.push(getFlag("pf2e-dungeon-crawl", "stealthBreakDeferred")?.combatantId ?? null);
        return roll(...args);
      });
    }
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(seen).toEqual(["npc", "npc"]);
    expect(getFlag("pf2e-dungeon-crawl", "stealthBreakDeferred")).toBeNull();
  });

  it("Flying Leap is once per round: after use it is not offered again this round (a recharge of 1, not a spent use count)", async () => {
    const sword = hitter("sword", "Sword");
    const { combat, mover } = setup({ item: disciple(), opponents: [grounded(foe("a", 4))], strikes: [sword], speeds: { fly: { value: 30 } }, targetId: "a" });
    mover.token.elevation = 0;
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3).map((e) => e.name)).toEqual(["Flying Leap"]);
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });

  it("the Desmohund's Flying Leap is not offered", () => {
    const desmohund = realItem("Flying Leap");
    const { combat, mover } = setup({ item: desmohund, opponents: [foe("a", 5)], strikes: [hitter("claw", "Claw")], speeds: { fly: { value: 30 } }, targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });

  it("Rocketing Strafe: two melee Strikes at different creatures, +2d6 on each hit (not on a miss), each at the normal MAP", async () => {
    const fist = hitter("fist", "Fist", "success", "bludgeoning");
    const { combat } = setup({ item: strafe(), opponents: [grounded(foe("a", 3, 0)), grounded(foe("b", 6, 2))], strikes: [fist], speeds: { fly: { value: 30 } }, targetId: "b" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(rolls(fist)).toEqual([1, 1, 0]);
    expect(DamageRoll.log).toEqual(["(2d6)[bludgeoning]", "(2d6)[bludgeoning]"]);
    expect(turnState(combat).mapIncrement).toBe(2);
    DamageRoll.log = [];
    const miss = hitter("fist", "Fist", "failure", "bludgeoning");
    const second = setup({ item: strafe(), opponents: [grounded(foe("a", 3, 0)), grounded(foe("b", 6, 2))], strikes: [miss], speeds: { fly: { value: 30 } }, targetId: "b" });
    await applyAgentDecision(second.combat, "npc", "npcMove:ab1:approach:b", "r");
    expect(DamageRoll.log).toEqual([]);
  });

  it("Rocketing Strafe: a rocketeer with only a ranged pistol Strike and no loaded slide pistol weapon is offered nothing (#2317 offers the pistol option only with a loaded round)", () => {
    const pistol = strikeWithOutcome("slide-pistol", "success", "Slide Pistol");
    pistol.item.system.range = { increment: 30 };
    const { combat, mover } = setup({ item: strafe(), opponents: [foe("a", 5)], strikes: [pistol], speeds: { fly: { value: 30 } }, targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });
});

// #1898: Darting Flurry (the Rabbit Prince) through the real parser and executor. The Rabbit Prince's real Strike
// items are "Blade of the Rabbit Prince" (melee, agile finesse) and "Harrow Card" (melee, thrown-20); a Strike
// action's slug is the item slug and its label the display name (the match is by name, case-insensitive).
describe("Darting Flurry named Strikes (#1898)", () => {
  const flurry = () => {
    const entry = FIXTURE.entries.find((e) => e.actor === "The Rabbit Prince" && e.name === "Darting Flurry");
    return Object.assign(JSON.parse(JSON.stringify(entry.item)), { id: "ab1", slug: null, update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  };
  const blade = (outcome) => strikeWithOutcome("blade-of-the-rabbit-prince", outcome, "Blade of the Rabbit Prince");
  // Live shape (read-only from the world's pf2e.agents-of-edgewatch-bestiary Rabbit Prince, v0.134.358): the Harrow Card melee
  // item carries `thrown-20`, and pf2e derives `system.range = { increment: 20, max: null }` for it, so it is not a "melee"
  // Strike by range (#3056 live fail: the #3114 fixture left `range` unset, i.e. the compendium shape).
  const card = (outcome) => {
    const strike = strikeWithOutcome("harrow-card", outcome, "Harrow Card");
    strike.item.system.range = { increment: 20, max: null };
    strike.item.system.traits = { value: ["agile", "deadly-d10", "magical", "thrown-20"] };
    return strike;
  };
  const run = (strikes, opponents, targetId) => setup({ item: flurry(), opponents, strikes, speeds: { land: { value: 30 } }, targetId });

  it("two creatures in reach: the blade Strike at one and the harrow card Strike at the other, both at the turn's MAP, which rises after both", async () => {
    const [b, c] = [blade(), card()];
    const { combat } = run([b, c], [foe("a", 3, 0), foe("z", 6, 2)], "z");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:z", "r");
    expect(rolls(b)).toEqual([1, 0, 0]);
    expect(rolls(c)).toEqual([1, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, z");
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  // #3056: the text does not require different creatures, so with one creature in reach both named Strikes go to it.
  it("one creature in reach: both named Strikes at it, the blade then the harrow card, both at the turn's MAP which rises after both", async () => {
    const [b, c] = [blade(), card()];
    const { combat } = run([b, c], [foe("a", 4)], "a");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(rolls(b)).toEqual([1, 0, 0]);
    expect(rolls(c)).toEqual([1, 0, 0]);
    expect(lastText(combat)).toContain("2 Strikes at a, a");
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  // #3050 regression: the text ("at any point during the Stride") has no walk-on-to-a-second-creature step, and
  // before #3050 a creature in reach with another beyond it took the blade Strike and stopped where it was.
  it("one creature in reach and a second beyond it: the walk is not extended (the Stride ends where it did before #3050); the thrown card reaches the second", async () => {
    const [b, c] = [blade(), card()];
    const { combat, mover } = run([b, c], [foe("a", 4), foe("z", 6)], "a");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:a", "r");
    expect(mover.token.x / G).toBe(3);
    expect(rolls(b)).toEqual([1, 0, 0]);
    expect(rolls(c)).toEqual([1, 0, 0]);
    // The thrown harrow card's real reach is its 20 ft range increment (4 squares), so from the square beside "a" it also
    // reaches the unstruck "z" (3 squares on): the second Strike goes to the creature not struck yet (#3056).
    expect(lastText(combat)).toContain("2 Strikes at a, z");
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  it("the first creature already in reach and a second beyond it: still not offered for the creature in reach (#3052 keeps named plans out)", () => {
    const { combat, mover } = run([blade(), card()], [foe("a", 1), foe("z", 5)], "a");
    const entries = computeNpcMoveEntries(combat, mover, [combat.combatants[1], combat.combatants[2]], 3);
    expect(entries.flatMap((e) => e.validPostures ?? []).some((v) => v.posture === "approach" && v.targetId === "a")).toBe(false);
  });

  it("starting MAP carries over: both Strikes roll at the pre-ability variant", async () => {
    const [b, c] = [blade(), card()];
    const { combat } = setup({ item: flurry(), opponents: [foe("a", 3, 0), foe("z", 6, 2)], strikes: [b, c], mapIncrement: 1, targetId: "z" });
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:z", "r");
    expect(rolls(b)).toEqual([0, 1, 0]);
    expect(rolls(c)).toEqual([0, 1, 0]);
    expect(turnState(combat).mapIncrement).toBe(3);
  });

  it("matches the names case-insensitively and by label, not the item slug", async () => {
    const [b, c] = [blade(), card()];
    b.label = "BLADE OF THE RABBIT PRINCE";
    const { combat } = run([b, c], [foe("a", 3, 0), foe("z", 6, 2)], "z");
    await applyAgentDecision(combat, "npc", "npcMove:ab1:approach:z", "r");
    expect(rolls(b)[0] + rolls(c)[0]).toBe(2);
  });

  it("a creature lacking the harrow card Strike (or the blade) is not offered it", () => {
    for (const strikes of [[blade()], [card()], [strikeWithOutcome("claw", "success", "Claw")]]) {
      const { combat, mover } = run(strikes, [foe("a", 5)], "a");
      expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
    }
  });

  // #3056 live fail: the thrown card has a range increment, so the melee-only pool dropped it and the entry was never offered.
  it("a named Strike with a range increment (thrown-20) is matched by name; an unnamed melee lookup still excludes it", () => {
    const actor = { system: { actions: [blade(), card()] } };
    expect(npcMoveStrikeActions(actor, ["blade of the Rabbit Prince", "harrow card"], 5, { named: true }).map((a) => a.slug)).toEqual(["blade-of-the-rabbit-prince", "harrow-card"]);
    expect(npcMoveStrikeActions(actor, ["harrow card"], 5, { named: true })[0].reachSquares).toBe(4);
    expect(npcMoveStrikeActions(actor, ["harrow card"], 5)).toEqual([]);
    expect(npcMoveStrikeActions(actor, [], 5).map((a) => a.slug)).toEqual(["blade-of-the-rabbit-prince"]);
  });

  it("with both Strikes it is offered", () => {
    const { combat, mover } = run([blade(), card()], [foe("a", 5)], "a");
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3).map((e) => e.name)).toEqual(["Darting Flurry"]);
  });

  it("a changed text is not offered", () => {
    const item = flurry();
    item.system.description.value = item.system.description.value.replace("increases only after both attacks", "increases after each attack");
    const { combat, mover } = setup({ item, opponents: [foe("a", 5)], strikes: [blade(), card()], targetId: "a" });
    expect(computeNpcMoveEntries(combat, mover, [combat.combatants[1]], 3)).toEqual([]);
  });
});
