import { describe, it, expect } from "vitest";
import { initAgentTurnState, applyCandidateToTurnState } from "../scripts/agent-candidates.mjs";
import { getAgentTurnState, setAgentTurnState, __test__npcSelfRequirementHolds as holds } from "../scripts/dungeon-combat.mjs";
import {
  wieldingTwoMelee, oneHandedWeaponHandFree, onlyWielding, hpBelow, anyWeaponHasTrait, validateOwnStateTable,
} from "../scripts/npc-own-state.mjs";

// #1686: the own-state predicates read the creature's own held items, HP and turn state. The held items
// are stubs shaped like the pf2e 8.7.2 data (`system.equipped.carryType/handsHeld`, `system.range` for
// ranged weapons, `system.traits.value`).

const held = (type, name, { hands = 1, range = null, traits = [] } = {}) => ({
  type, name, system: { equipped: { carryType: "held", handsHeld: hands }, range, traits: { value: traits } },
});
const sword = (name = "Shortsword", o) => held("weapon", name, o);
const bow = (o) => held("weapon", "Shortbow", { range: 60, ...o });
const shield = () => held("shield", "Steel Shield");

describe("wieldingTwoMelee", () => {
  it("is true for two melee weapons, one in each hand", () => {
    expect(wieldingTwoMelee([sword("Rapier"), sword("Dagger")])).toBe(true);
  });
  it("is false for one weapon, a two-handed weapon, a shield plus a weapon, a ranged plus a melee weapon", () => {
    expect(wieldingTwoMelee([sword()])).toBe(false);
    expect(wieldingTwoMelee([])).toBe(false);
    expect(wieldingTwoMelee([sword("Greatsword", { hands: 2 })])).toBe(false);
    expect(wieldingTwoMelee([sword(), shield()])).toBe(false);
    expect(wieldingTwoMelee([sword(), bow()])).toBe(false);
    expect(wieldingTwoMelee([bow(), bow()])).toBe(false);
  });
  it("uses the item's own isRanged getter when it has one", () => {
    expect(wieldingTwoMelee([sword(), { ...sword("Dagger"), isRanged: true }])).toBe(false);
  });
});

describe("oneHandedWeaponHandFree", () => {
  it("is true for one one-handed melee weapon with the other hand free", () => {
    expect(oneHandedWeaponHandFree([sword("Rapier")])).toBe(true);
  });
  it("is false with a shield, two weapons, a two-handed grip, a ranged weapon or nothing held", () => {
    expect(oneHandedWeaponHandFree([sword(), shield()])).toBe(false);
    expect(oneHandedWeaponHandFree([sword(), sword("Dagger")])).toBe(false);
    expect(oneHandedWeaponHandFree([sword("Rapier", { hands: 2 })])).toBe(false);
    expect(oneHandedWeaponHandFree([bow()])).toBe(false);
    expect(oneHandedWeaponHandFree([])).toBe(false);
    expect(oneHandedWeaponHandFree([shield()])).toBe(false);
  });
  it("ignores a held item that occupies no hand", () => {
    expect(oneHandedWeaponHandFree([sword(), held("equipment", "Key", { hands: 0 })])).toBe(true);
  });
});

describe("onlyWielding", () => {
  it("is true when the only held weapon's name includes the name, in one hand", () => {
    expect(onlyWielding([sword("Aldori Dueling Sword")], "aldori dueling sword")).toBe(true);
    expect(onlyWielding([sword("+1 Aldori Dueling Sword")], "aldori dueling sword")).toBe(true);
  });
  it("is false for another weapon, an extra item, a two-handed grip or nothing", () => {
    expect(onlyWielding([sword("Rapier")], "aldori dueling sword")).toBe(false);
    expect(onlyWielding([sword("Aldori Dueling Sword"), shield()], "aldori dueling sword")).toBe(false);
    expect(onlyWielding([sword("Aldori Dueling Sword"), sword("Dagger")], "aldori dueling sword")).toBe(false);
    expect(onlyWielding([sword("Aldori Dueling Sword", { hands: 2 })], "aldori dueling sword")).toBe(false);
    expect(onlyWielding([], "aldori dueling sword")).toBe(false);
  });
});

describe("hpBelow and anyWeaponHasTrait", () => {
  const actor = (value) => ({ system: { attributes: { hp: { value, max: 30 } } } });
  it("is below at 11, not at 12", () => {
    expect(hpBelow(actor(11), 12)).toBe(true);
    expect(hpBelow(actor(12), 12)).toBe(false);
    expect(hpBelow(actor(0), 12)).toBe(true);
    expect(hpBelow({}, 12)).toBe(false);
  });
  it("finds a weapon trait on any held weapon", () => {
    expect(anyWeaponHasTrait([sword("Main-gauche", { traits: ["parry"] }), sword()], "parry")).toBe(true);
    expect(anyWeaponHasTrait([sword(), sword()], "parry")).toBe(false);
    expect(anyWeaponHasTrait([shield()], "parry")).toBe(false);
  });
});

describe("the evaluator's own-state cases", () => {
  const actor = (items, hp = 20) => ({ items, itemTypes: {}, system: { attributes: { hp: { value: hp, max: 30 } } } });
  it("reads the held items of the actor", () => {
    expect(holds({ type: "wieldingTwoMelee" }, actor([sword(), sword("Dagger")]), [])).toBe(true);
    expect(holds({ type: "wieldingTwoMelee" }, actor([sword()]), [])).toBe(false);
    expect(holds({ type: "oneHandedWeaponHandFree" }, actor([sword()]), [])).toBe(true);
    expect(holds({ type: "oneHandedWeaponHandFree" }, actor([sword(), shield()]), [])).toBe(false);
    expect(holds({ type: "onlyWielding", name: "aldori dueling sword" }, actor([sword("Aldori Dueling Sword")]), [])).toBe(true);
    expect(holds({ type: "onlyWielding", name: "aldori dueling sword" }, actor([sword("Rapier")]), [])).toBe(false);
  });
  it("hpBelow gates on HP and, when set, on an adjacent enemy (distance 5 ft, footprint-aware as enemyWithin)", () => {
    const adjacent = [{ actor: {}, distanceFeet: 5 }];
    const near = [{ actor: {}, distanceFeet: 10 }];
    const p = { type: "hpBelow", value: 12, enemyAdjacent: true };
    expect(holds(p, actor([], 11), adjacent)).toBe(true);
    expect(holds(p, actor([], 12), adjacent)).toBe(false);
    expect(holds(p, actor([], 11), near)).toBe(false);
    expect(holds(p, actor([], 11), [])).toBe(false);
    expect(holds({ type: "hpBelow", value: 12 }, actor([], 11), [])).toBe(true);
    expect(holds({ type: "hpBelow", value: 12 }, actor([], 12), adjacent)).toBe(false);
  });
  it("noAttackActionThisTurn reads the turn state, from ctx.turnState or the combat's stored state", () => {
    const p = { type: "noAttackActionThisTurn" };
    expect(holds(p, actor([]), [], { turnState: { attackActionUsed: false } })).toBe(true);
    expect(holds(p, actor([]), [], { turnState: { attackActionUsed: true } })).toBe(false);
    expect(holds(p, actor([]), [], { turnState: {} })).toBe(true);
    const flags = {};
    const combat = { round: 1, turn: 0, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; } };
    expect(holds(p, actor([]), [], { combat, combatantId: "c1" })).toBe(true);
    flags.agentTurnState = { combatantId: "c1", round: 1, turn: 0, actionsRemaining: 2, mapIncrement: 1, attackActionUsed: true };
    expect(holds(p, actor([]), [], { combat, combatantId: "c1" })).toBe(false);
    expect(holds(p, actor([]), [])).toBe(true);
  });
});

describe("the attackActionUsed turn-state field", () => {
  const apply = (candidate, from = initAgentTurnState()) => applyCandidateToTurnState(from, { cost: 1, ...candidate });
  it("starts false each turn", () => {
    expect(initAgentTurnState().attackActionUsed).toBe(false);
  });
  it("is set by a strike, a multiStrike, an attack maneuver, a spell attack and a spell with the attack trait", () => {
    expect(apply({ type: "strike" }).attackActionUsed).toBe(true);
    expect(apply({ type: "multiStrike", strikes: [{ count: 2 }] }).attackActionUsed).toBe(true);
    expect(apply({ type: "maneuver", slug: "trip" }).attackActionUsed).toBe(true);
    expect(apply({ type: "castAttack" }).attackActionUsed).toBe(true);
    expect(apply({ type: "cast", traits: ["attack", "fire"] }).attackActionUsed).toBe(true);
  });
  it("is set by an npcSelf candidate with attacks > 0 or an attack trait, and by a Strike-plus npcStrike", () => {
    expect(apply({ type: "npcSelf", attacks: 1 }).attackActionUsed).toBe(true);
    expect(apply({ type: "npcSelf", traits: ["attack"] }).attackActionUsed).toBe(true);
    expect(apply({ type: "npcStrike", attacks: 1 }).attackActionUsed).toBe(true);
  });
  it("is not set by a Stride, a Demoralize, a plain self-buff or an end of turn", () => {
    expect(apply({ type: "move" }).attackActionUsed).toBe(false);
    expect(apply({ type: "maneuver", slug: "demoralize" }).attackActionUsed).toBe(false);
    expect(apply({ type: "npcSelf", attacks: 0, traits: ["manipulate"] }).attackActionUsed).toBe(false);
    expect(apply({ type: "endTurn" }).attackActionUsed).toBe(false);
  });
  it("stays set for the rest of the turn", () => {
    const after = apply({ type: "move" }, apply({ type: "strike" }));
    expect(after.attackActionUsed).toBe(true);
  });
  it("is read back from the stored state, round-trips through setAgentTurnState, and resets next turn", async () => {
    const flags = {};
    const combat = { round: 1, turn: 0, getFlag: (_m, k) => flags[k], setFlag: async (_m, k, v) => { flags[k] = v; } };
    await setAgentTurnState(combat, "c1", { ...initAgentTurnState(), attackActionUsed: true });
    expect(getAgentTurnState(combat, "c1").attackActionUsed).toBe(true);
    combat.turn = 1;
    expect(getAgentTurnState(combat, "c1").attackActionUsed).toBe(false);
  });
  it("reads false from a state stored before the field existed", () => {
    const flags = { agentTurnState: { combatantId: "c1", round: 1, turn: 0, actionsRemaining: 2, mapIncrement: 1, counter: 3 } };
    const combat = { round: 1, turn: 0, getFlag: (_m, k) => flags[k], setFlag: async () => {} };
    expect(getAgentTurnState(combat, "c1").attackActionUsed).toBe(false);
  });
});

// #1935: the inMarker predicate and the heal effect's lockoutSeconds / spendsCounter fields.
describe("validateOwnStateTable: scene-gated heals (#1935)", () => {
  const base = (over = {}) => ({
    key: "own-state|t", name: "T", descriptionHash: "0123456789abcd", cost: 1,
    requirements: [{ type: "inMarker", slug: "wax-cauldron" }],
    effect: { kind: "heal", formula: "2d6" }, parryTracked: false, reviewer: "reviewer note long enough",
    fixture: { name: "T", cost: 1, descriptionHash: "0123456789abcd" }, ...over,
  });
  const ok = (e) => validateOwnStateTable({ version: 1, entries: [e] });
  const spends = { key: "blood-berries", rollFormula: "1d6+3", sourceItem: { name: "Blood Berries", descriptionHash: "fedcba9876543a" } };
  it("accepts inMarker (with and without adjacent), lockoutSeconds and spendsCounter", () => {
    expect(ok(base()).problems).toEqual([]);
    expect(ok(base({ requirements: [{ type: "inMarker", slug: "wax-cauldron", adjacent: true }] })).problems).toEqual([]);
    expect(ok(base({ effect: { kind: "heal", formula: "4d6", lockoutSeconds: 86400 } })).problems).toEqual([]);
    expect(ok(base({ effect: { kind: "heal", formula: "2d8+10", spendsCounter: spends } })).problems).toEqual([]);
  });
  it("rejects inMarker without a slug, with a bad slug, a non-boolean adjacent or an extra field", () => {
    for (const r of [{ type: "inMarker" }, { type: "inMarker", slug: "Wax Cauldron" }, { type: "inMarker", slug: "-x" }, { type: "inMarker", slug: "a", adjacent: "yes" }, { type: "inMarker", slug: "a", extra: 1 }]) {
      expect(ok(base({ requirements: [r] })).entries, JSON.stringify(r)).toHaveLength(0);
    }
  });
  it("rejects a zero or fractional lockoutSeconds, an incomplete spendsCounter and unknown heal fields", () => {
    const heal = (extra) => ({ kind: "heal", formula: "2d6", ...extra });
    for (const effect of [
      heal({ lockoutSeconds: 0 }), heal({ lockoutSeconds: 1.5 }), heal({ lockoutSeconds: "86400" }),
      heal({ spendsCounter: { ...spends, key: undefined } }), heal({ spendsCounter: { ...spends, key: "Blood Berries" } }),
      heal({ spendsCounter: { ...spends, rollFormula: "lots" } }), heal({ spendsCounter: { ...spends, sourceItem: { name: "x" } } }),
      heal({ spendsCounter: { ...spends, sourceItem: { name: "x", descriptionHash: "zz" } } }),
      heal({ spendsCounter: { ...spends, extra: 1 } }), heal({ bogus: 1 }),
    ]) {
      expect(ok(base({ effect })).entries, JSON.stringify(effect)).toHaveLength(0);
    }
  });
});
