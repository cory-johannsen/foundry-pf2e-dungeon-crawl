// tests/dungeon-combat-move-multi-strike.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, computeNpcMoveEntries } from "../scripts/dungeon-combat.mjs";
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
