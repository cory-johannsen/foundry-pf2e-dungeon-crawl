// tests/dungeon-combat-opportune-dodge.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { collectOtherTriggeredOptions, executeStrideStrikeReaction, rollAndApplyStrike, getAgentTurnState, setAgentTurnState } from "../scripts/dungeon-combat.mjs";
import { buildDerivedReactionDefs } from "../scripts/npc-reaction-triggers.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #1898: Opportune Dodge (Daemonic Rumormonger) through the real override, the real collector and the real
// executor. The item is the unedited pf2e 8.7.2 item (tests/fixtures/npc-move-multi-strike-8.7.2.json).
//
// Plan Task 4 step 1 (gate): the Stride-and-Strike loop (npc-move-trailing.mjs's runMoveStrikes) takes its route
// and its opponents as arguments, so it runs from a reaction; the route is planned with planPostureWalk from the
// reactor's own budget (min(20 ft, Speed)). Deviation from the plan, on purpose: the plan says the Stride suppresses
// reactions, but the item text does not say so and a Stride triggers reactions (PF2e), so it is walked with them.
//
// LIVE SHAPES (checked against repo code and the pf2e source, not only the pack):
//  - `actor.getFlag/setFlag/unsetFlag(scope, key)` store a plain object under the module's scope (bond.mjs, mount.mjs).
//  - `combat.combatants` is a Collection in a live world (`.get`, `.find`, iterable); a plain array here would hide
//    a `.find` misuse, so one test hands it a Map-backed collection.
//  - a reaction item is `type: "action"`, `system.actionType.value: "reaction"`, `system.actions.value: null`.
//  - a Strike action's `slug` is the item slug, its `label` the display name.

const ENTRY = JSON.parse(readFileSync(new URL("./fixtures/npc-move-multi-strike-8.7.2.json", import.meta.url), "utf8")).entries.find((e) => e.name === "Opportune Dodge");
const MODULE = "pf2e-dungeon-crawl";

const dodgeItem = (html) => ({ id: "od1", name: "Opportune Dodge", type: ENTRY.item.type, system: { ...structuredClone(ENTRY.item.system), ...(html ? { description: { value: html } } : {}) } });

function strikeWith(slug, label, outcome = "success") {
  const strike = makeStrike(makeWeapon({ id: `${slug}-w`, slug }));
  strike.label = label;
  for (const variant of strike.variants) {
    variant.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome } } }, rolls: [] });
    });
  }
  return strike;
}
const rolls = (strike) => strike.variants.map((v) => v.roll.mock.calls.length);

/** An actor flag store with the live document API (`getFlag`, `setFlag`, `unsetFlag`). */
function withFlags(combatant, { failWrites = false } = {}) {
  const store = new Map();
  combatant.actor.getFlag = (scope, key) => store.get(`${scope}.${key}`);
  combatant.actor.setFlag = vi.fn(async (scope, key, value) => {
    if (failWrites) throw new Error("flag write refused");
    store.set(`${scope}.${key}`, structuredClone(value));
  });
  combatant.actor.unsetFlag = vi.fn(async (scope, key) => {
    store.delete(`${scope}.${key}`);
  });
  return store;
}

/** Reactor at gx 5 with the real item and one claw; `attackerAt` is the attacker's column. */
function scene({ attackerAt = 6, speed = 25, strikes = [strikeWith("claw", "Claw")], extra = [], failWrites = false, item = dodgeItem() } = {}) {
  const reactor = makeCombatant({ id: "rumormonger", gx: 5, gy: 1, disposition: -1, actions: strikes, speed });
  reactor.actor.items = [item];
  reactor.actor.system.movement.speeds = { land: { value: speed } };
  const store = withFlags(reactor, { failWrites });
  const attacker = makeCombatant({ id: "hero", gx: attackerAt, gy: 1, disposition: 1, type: "character" });
  const combat = makeCombat(attacker, [reactor, ...extra], { picks: [], width: 20, actionsRemaining: 3 });
  combat.turns = [attacker, reactor, ...extra];
  game.combats.contents = [combat];
  return { reactor, attacker, combat, store, strikes };
}
const message = (outcome, options = ["melee"]) => ({
  id: "m1",
  flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome, dc: { value: 20 }, options } } },
  rolls: [{ total: 3, dice: [{ faces: 20, results: [{ result: 1, active: true }] }] }],
});
const offers = ({ reactor, attacker, combat }, outcome = "criticalFailure", options = ["melee"], target = reactor) =>
  collectOtherTriggeredOptions(combat, attacker, target, message(outcome, options), outcome);
const chosenOf = ({ reactor, combat }) => {
  const def = buildDerivedReactionDefs(reactor.actor).find((d) => d.itemId === "od1");
  return { reactor, def, ctx: { item: reactor.actor.items[0], actionSlug: null, outcome: "criticalFailure" } };
};

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.game.pf2e = { Modifier: class { constructor(data) { Object.assign(this, data); } } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.actors = { party: { members: [] } };
  globalThis.foundry.utils.randomID = () => "rid";
  globalThis.foundry.utils.escapeHTML = (s) => String(s);
  globalThis.Roll = class { constructor(f) { this.formula = f; } async evaluate() { this.total = 2; return this; } };
});

describe("Opportune Dodge: the collector", () => {
  it.each([["melee", ["melee"]], ["ranged", ["ranged"]]])("a critically failed %s Strike against the reactor offers it", (_k, options) => {
    const s = scene({ attackerAt: _k === "melee" ? 6 : 9 });
    const found = offers(s, "criticalFailure", options);
    expect(found).toHaveLength(1);
    expect(found[0].def).toMatchObject({ shape: "strideStrike", label: "Opportune Dodge", strideStrike: { maxFeet: 20, maxStrikes: 1, carryMap: true } });
  });
  it.each(["failure", "success", "criticalSuccess"])("a %s Strike offers nothing", (outcome) => {
    expect(offers(scene(), outcome)).toEqual([]);
  });
  it("a critical failure against another creature offers nothing", () => {
    const ally = makeCombatant({ id: "ally", gx: 2, gy: 0, disposition: 1 });
    const s = scene({ extra: [ally] });
    expect(offers(s, "criticalFailure", ["melee"], ally)).toEqual([]);
  });
  it("a spent reaction offers nothing", () => {
    const s = scene();
    s.combat.setFlag(MODULE, "reactionUsed", { rumormonger: s.combat.round });
    expect(offers(s)).toEqual([]);
  });
  it("a reactor with no ready melee Strike is not offered it", () => {
    expect(offers(scene({ strikes: [] }))).toEqual([]);
  });
  it("a changed text is not offered", () => {
    const html = ENTRY.item.system.description.value.replace("up to 20 feet", "up to 30 feet");
    expect(offers(scene({ item: dodgeItem(html) }))).toEqual([]);
  });
});

describe("Opportune Dodge: the executor", () => {
  it("an adjacent attacker: one Strike at it, then the Stride away (at most 20 ft); the reaction is spent once and one MAP step is carried", async () => {
    const s = scene({ speed: 30 });
    const result = await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(result).toMatchObject({ performed: true });
    expect(rolls(s.strikes[0])).toEqual([1, 0, 0]); // the normal (first) variant: the reaction Strike takes the normal MAP
    expect(s.reactor.token.x / G).toBe(1); // 5 -> 1: four squares = 20 ft, though its Speed is 30
    expect(s.combat.getFlag(MODULE, "reactionUsed")).toEqual({ rumormonger: 1 });
    expect(s.store.get(`${MODULE}.mapCarry`)).toEqual({ combatId: "combat-1", round: 1, turn: 0, increments: 1 });
  });
  it("the Stride is limited by the reactor's own Speed when it is under 20 ft", async () => {
    const s = scene({ speed: 15 });
    await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(s.reactor.token.x / G).toBe(2); // three squares
  });
  it("a ranged attacker within a Stride: strides toward it and Strikes at the end", async () => {
    const s = scene({ attackerAt: 9, speed: 30 }); // 4 squares away
    const result = await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(result.performed).toBe(true);
    expect(s.reactor.token.x / G).toBe(8); // adjacent to the attacker at 9
    expect(rolls(s.strikes[0])[0]).toBe(1);
  });
  it("makes at most one Strike even with two creatures in reach, the attacker first", async () => {
    const other = makeCombatant({ id: "sidekick", gx: 4, gy: 1, disposition: 1 });
    const s = scene({ extra: [other] });
    await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(rolls(s.strikes[0])[0]).toBe(1);
    expect(s.store.get(`${MODULE}.mapCarry`).increments).toBe(1);
  });
  it("no creature can be reached by the Stride: nothing moves, nothing is spent, no flag", async () => {
    const s = scene({ attackerAt: 15, speed: 30 });
    const result = await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(result.performed).toBe(false);
    expect(s.reactor.token.x / G).toBe(5);
    expect(s.combat.getFlag(MODULE, "reactionUsed")).toEqual({});
    expect(s.store.size).toBe(0);
    expect(rolls(s.strikes[0])).toEqual([0, 0, 0]);
  });
  it("a reactor with no land Speed does nothing", async () => {
    const s = scene({ speed: 0 });
    s.reactor.actor.system.movement.speeds = { fly: { value: 30 } };
    const result = await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(result.performed).toBe(false);
    expect(s.combat.getFlag(MODULE, "reactionUsed")).toEqual({});
  });
  it("when the MAP flag cannot be written the Strike stands at the normal MAP and the chat says to apply the rest by hand", async () => {
    const s = scene({ failWrites: true });
    const result = await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    expect(result.performed).toBe(true);
    expect(rolls(s.strikes[0])[0]).toBe(1);
    const posted = globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
    expect(posted).toContain("could not be carried");
    expect(posted).toContain("apply it by hand");
  });
  it("posts one public line naming the Strike and the Stride", async () => {
    const s = scene();
    await executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null);
    const posted = globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content);
    expect(posted.some((c) => c.includes("Opportune Dodge"))).toBe(true);
  });
  it("never throws", async () => {
    const s = scene();
    s.reactor.actor.system = null;
    await expect(executeStrideStrikeReaction(s.combat, chosenOf(s), s.attacker, null)).resolves.toMatchObject({ performed: false });
  });
});

describe("Opportune Dodge: the carried MAP on the reactor's next turn", () => {
  const CARRY = { combatId: "combat-1", round: 1, turn: 0, increments: 1 };
  const withCarry = (s) => {
    s.store.set(`${MODULE}.mapCarry`, structuredClone(CARRY));
    return s;
  };
  it("the reactor's next turn (later in the same round) starts with the carried MAP step", () => {
    const s = withCarry(scene());
    s.combat.turn = 1;
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(1);
  });
  it("a turn in a later round starts with it too; the count adds to nothing else", () => {
    const s = withCarry(scene());
    s.combat.round = 2;
    s.combat.turn = 0;
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(1);
  });
  it("the same turn, another combat and an empty flag add nothing", () => {
    const s = withCarry(scene());
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(0);
    s.combat.turn = 1;
    s.combat.id = "other-combat";
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(0);
    const fresh = scene();
    fresh.combat.turn = 1;
    expect(getAgentTurnState(fresh.combat, "rumormonger").mapIncrement).toBe(0);
  });
  it("the first write of that turn's state consumes the flag, so a later turn is not penalised again", async () => {
    const s = withCarry(scene());
    s.combat.turn = 1;
    const state = getAgentTurnState(s.combat, "rumormonger");
    await setAgentTurnState(s.combat, "rumormonger", state);
    expect(s.reactor.actor.unsetFlag).toHaveBeenCalledWith(MODULE, "mapCarry");
    expect(s.store.has(`${MODULE}.mapCarry`)).toBe(false);
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(1); // the stored state keeps it
    s.combat.round = 3;
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(0);
  });
  it("a write for another combatant does not consume it", async () => {
    const s = withCarry(scene());
    s.combat.turn = 1;
    await setAgentTurnState(s.combat, "hero", getAgentTurnState(s.combat, "hero"));
    expect(s.store.has(`${MODULE}.mapCarry`)).toBe(true);
  });
  it("a Collection-shaped combat.combatants (Map-backed, no array methods) is read live-style", () => {
    const s = withCarry(scene());
    s.combat.turn = 1;
    const all = [...s.combat.combatants];
    const collection = new Map(all.map((c) => [c.id, c]));
    collection.find = (fn) => all.find(fn);
    collection.filter = (fn) => all.filter(fn);
    collection.contents = all;
    s.combat.combatants = collection;
    expect(getAgentTurnState(s.combat, "rumormonger").mapIncrement).toBe(1);
  });
});

describe("Opportune Dodge: end to end through an attacker's critically failed Strike", () => {
  it("rollAndApplyStrike -> collector -> reaction: the reactor Strikes back, Strides away, and carries the MAP", async () => {
    const s = scene({ speed: 30 });
    const attackStrike = makeStrike(makeWeapon({ id: "sword-w", slug: "sword" }));
    for (const v of attackStrike.variants) {
      v.roll = vi.fn(async () => {
        globalThis.game.messages.contents.push({
          id: "atk1",
          flags: { pf2e: { context: { type: "attack-roll", action: "strike", outcome: "criticalFailure", dc: { value: 20 }, options: ["melee"] } } },
          rolls: [{ total: 3, dice: [{ faces: 20, results: [{ result: 1, active: true }] }] }],
        });
      });
    }
    s.attacker.actor.system.actions = [attackStrike];
    s.attacker.actor.type = "npc";
    s.attacker.token.disposition = 1;
    await rollAndApplyStrike(s.combat, s.attacker, s.reactor);
    expect(rolls(s.strikes[0])[0]).toBe(1);
    expect(s.reactor.token.x / G).toBe(1);
    expect(s.store.get(`${MODULE}.mapCarry`)).toMatchObject({ increments: 1 });
    expect(s.combat.getFlag(MODULE, "reactionUsed")).toEqual({ rumormonger: 1 });
  });
});
