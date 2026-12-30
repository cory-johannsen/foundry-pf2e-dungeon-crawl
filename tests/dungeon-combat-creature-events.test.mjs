// tests/dungeon-combat-creature-events.test.mjs
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  applyAgentDecision, getPendingAgentTurn, endProseTogglesAtCombatEnd, runCreatureEventsTurnChange,
  __test__npcSelfRequirementHolds as holds,
} from "../scripts/dungeon-combat.mjs";
import { getCreatureLog, setCreatureLog, appendEvent, emptyLog, snapshotHeld } from "../scripts/creature-events.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, lowerHpOnDamage, G, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1688: the creature event log is written from applyAgentDecision's one funnel, snapshots held-creature HP
// at turn end, rolls over at the creature's next turn, and clears at combat end; the evaluator reads it.

const { entries: SLICE } = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-slice.json", import.meta.url), "utf8"));

function ability({ id = "ab1", name, description, cost = 1 }) {
  return {
    id, name, slug: null, type: "action", uuid: `Actor.npc.Item.${id}`,
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}),
  };
}
function realAbility(actor, name) {
  const entry = SLICE.find((e) => e.actor === actor && e.name === name);
  return { ...structuredClone(entry.item), id: "ab1", slug: null, uuid: "Actor.npc.Item.ab1", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 2; return this; }
    async toMessage() {}
  };
  const ROUND = { expiry: "turn-start", sustained: false, unit: "rounds", value: 1 };
  const docs = {
    "Compendium.pf2e.bestiary-effects.Item.l62iAFL3EO7wSsLL": {
      slug: "effect-form-a-phalanx",
      name: "Effect: Form a Phalanx",
      system: { rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: 2 }], duration: ROUND },
      toObject() {
        return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...ROUND } } };
      },
    },
  };
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});

function setup({ item = null, strikes = [], speeds = { land: 30 }, opponents, picks = [], width = 16, id = "npc" }) {
  const mover = makeCombatant({ id, gx: 0, gy: 1, disposition: -1, action: item ? [item] : [], actions: strikes, speed: speeds.land ?? 0 });
  for (const [mode, value] of Object.entries(speeds)) mover.actor.system.movement.speeds[mode] = { value };
  if (item) mover.actor.items = [item];
  const combat = makeCombat(mover, opponents, { picks, width, actionsRemaining: 3 });
  combat.turns = [mover, ...opponents];
  combat.unsetFlag = vi.fn(async (_m, key) => { await combat.setFlag(_m, key, undefined); });
  return { mover, combat };
}
const foeAt = (id, gx) => makeCombatant({ id, gx, gy: 1, disposition: 1, type: "character" });
const logOf = (combat, id = "npc") => getCreatureLog(combat, id);

describe("the funnel writes one event per executed candidate (#1688)", () => {
  it("a Strike: kind, outcome, limb, target and damaged", async () => {
    const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
    claw.variants[0].roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
    claw.damage = vi.fn(async () => ({ total: 7, alter: async () => ({ total: 14 }) })); // #3058: the hit really damages (the fixture's applyDamage lowers HP)
    const foe = lowerHpOnDamage(foeAt("foe", 1));
    const { combat } = setup({ strikes: [claw], opponents: [foe] });
    await applyAgentDecision(combat, "npc", "strike:claw:foe", "r");
    expect(logOf(combat).current).toEqual([
      expect.objectContaining({ kind: "strike", name: "claw", limb: "claw", outcome: "success", targetIds: ["foe"], damagedIds: ["foe"], round: 1, index: 0, worldTime: 1000 }),
    ]);
  });

  it("a Strike that leaves the target defeated logs killed and the target's size (#1702)", async () => {
    const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
    const foe = foeAt("foe", 1);
    foe.actor.system.traits = { size: { value: "med" }, value: [] };
    claw.variants[0].roll = vi.fn(async () => {
      foe.isDefeated = true;
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
    const { combat } = setup({ strikes: [claw], opponents: [foe] });
    await applyAgentDecision(combat, "npc", "strike:claw:foe", "r");
    expect(logOf(combat).current[0]).toMatchObject({ kind: "strike", killed: true, targetSize: "med" });
  });

  it("a Strike that does not defeat the target logs killed false (#1702)", async () => {
    const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
    claw.variants[0].roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "success" } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
    });
    const foe = foeAt("foe", 1);
    foe.actor.system.traits = { size: { value: "lg" }, value: [] };
    const { combat } = setup({ strikes: [claw], opponents: [foe] });
    await applyAgentDecision(combat, "npc", "strike:claw:foe", "r");
    expect(logOf(combat).current[0]).toMatchObject({ killed: false, targetSize: "lg" });
  });

  it("a land Stride records its mode and the feet it covered", async () => {
    const foe = foeAt("foe", 10);
    const { combat } = setup({ opponents: [foe], width: 14 });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "stride:approach:foe", "r");
    expect(logOf(combat).current).toEqual([expect.objectContaining({ kind: "move", move: { mode: "land", feet: 30 } })]);
  });

  it("a Fly move records mode fly and the feet flown (45 ft)", async () => {
    const item = ability({ name: "Wing Dash", description: "<p>The drake Flies up to its fly Speed.</p>" });
    const foe = foeAt("foe", 14);
    const { combat } = setup({ item, speeds: { land: 10, fly: 45 }, opponents: [foe], width: 18, picks: [{ type: "npcMove", slug: "wing-dash", targetId: "foe" }] });
    const pending = await getPendingAgentTurn(combat);
    const entry = pending.candidates.find((c) => c.type === "npcMove");
    expect(entry).toBeTruthy();
    await applyAgentDecision(combat, "npc", entry.id, "r");
    expect(logOf(combat).current).toEqual([expect.objectContaining({ kind: "move", name: "Wing Dash", move: { mode: "fly", feet: 45 } })]);
  });

  it("an npcSelf ability is named from its item and is an ability entry", async () => {
    const item = realAbility("Skeleton Infantry", "Form a Phalanx");
    const foe = foeAt("foe", 5);
    const { combat } = setup({ item, opponents: [foe], picks: [{ type: "npcSelf", slug: "form-a-phalanx", targetId: null }] });
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "r");
    expect(logOf(combat).current).toEqual([expect.objectContaining({ kind: "ability", name: "Form a Phalanx", index: 0 })]);
  });

  it("the second action of a turn gets index 1 and lastActionWas reads only the newest", async () => {
    const item = realAbility("Skeleton Infantry", "Form a Phalanx");
    const foe = foeAt("foe", 5);
    const { combat } = setup({ item, opponents: [foe], picks: [{ type: "npcSelf", slug: "form-a-phalanx", targetId: null }] });
    await setCreatureLog(combat, "npc", appendEvent(emptyLog(), { round: 1, index: 0, worldTime: 0, kind: "move", name: "Fly", targetIds: [], damagedIds: [], move: { mode: "fly", feet: 40 } }));
    await getPendingAgentTurn(combat);
    await applyAgentDecision(combat, "npc", "npcSelf:ab1", "r");
    expect(logOf(combat).current.map((e) => [e.index, e.kind])).toEqual([[0, "move"], [1, "ability"]]);
    expect(holds({ type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 }, {}, [], { combat, combatantId: "npc" })).toBe(false);
    expect(holds({ type: "lastActionWas", name: "Form a Phalanx" }, {}, [], { combat, combatantId: "npc" })).toBe(true);
  });

  it("a candidate with no result (target gone) records nothing", async () => {
    const claw = makeStrike(makeWeapon({ id: "w1", slug: "claw" }));
    const foe = foeAt("foe", 1);
    const { combat } = setup({ strikes: [claw], opponents: [foe] });
    foe.isDefeated = true;
    await applyAgentDecision(combat, "npc", "strike:claw:foe", "r");
    expect(logOf(combat).current).toEqual([]);
  });
});

describe("turn change: held-HP snapshot and rollover (#1688)", () => {
  function twoSides() {
    const dragon = makeCombatant({ id: "npc", gx: 0, gy: 1, disposition: -1 });
    const victim = makeCombatant({ id: "vic", gx: 1, gy: 1, disposition: 1, type: "character" });
    victim.actor.system.attributes.hp = { value: 20, max: 20 };
    const other = makeCombatant({ id: "oth", gx: 5, gy: 1, disposition: 1, type: "character" });
    const combat = makeCombat(dragon, [victim, other], { picks: [], actionsRemaining: 3 });
    combat.turns = [dragon, victim, other];
    combat.previous = { combatantId: "npc" };
    combat.combatant = victim;
    return { dragon, victim, other, combat };
  }
  const swallow = (combat) => combat.setFlag(MODULE_ID, "swallows", { vic: { swallowerId: "npc" } });

  it("snapshots a swallowed creature's HP for the combatant whose turn just ended", async () => {
    const { combat } = twoSides();
    await swallow(combat);
    await runCreatureEventsTurnChange(combat, { turn: 1 });
    expect(logOf(combat).heldHpAtTurnEnd).toEqual({ vic: 20 });
  });

  it("snapshots a grabbed creature too", async () => {
    const { victim, combat } = twoSides();
    victim.actor.conditions = [{ slug: "grabbed" }];
    await combat.setFlag(MODULE_ID, "grabs", { npc: { targetId: "vic" } });
    await runCreatureEventsTurnChange(combat, { turn: 1 });
    expect(logOf(combat).heldHpAtTurnEnd).toEqual({ vic: 20 });
  });

  it("holding nothing leaves an empty snapshot; a creature grabbed after the snapshot has no entry", async () => {
    const { combat, victim } = twoSides();
    await runCreatureEventsTurnChange(combat, { turn: 1 });
    expect(logOf(combat).heldHpAtTurnEnd).toEqual({});
    await swallow(combat);
    victim.actor.system.attributes.hp.value = 3;
    expect(holds({ type: "heldCreatureTookDamage", source: "swallowed", noOtherAction: true }, {}, [], { combat, combatantId: "npc" })).toBe(false);
  });

  it("rolls the log when the creature's own next turn starts", async () => {
    const { dragon, combat } = twoSides();
    await setCreatureLog(combat, "npc", appendEvent(emptyLog(), { round: 1, index: 0, worldTime: 0, kind: "ability", name: "A", targetIds: [], damagedIds: [] }));
    combat.previous = { combatantId: "vic" };
    combat.combatant = dragon;
    await runCreatureEventsTurnChange(combat, { turn: 0, round: 2 });
    const log = logOf(combat);
    expect(log.current).toEqual([]);
    expect(log.previous.map((e) => e.name)).toEqual(["A"]);
    combat.previous = { combatantId: "npc" };
    combat.combatant = dragon;
    await runCreatureEventsTurnChange(combat, { turn: 0, round: 3 });
    expect(logOf(combat).previous).toEqual([]);
  });

  it("Rampant Growth's predicate: damage after the snapshot counts, a second action blocks it, the creature leaving ends it", async () => {
    const { victim, combat } = twoSides();
    await swallow(combat);
    await runCreatureEventsTurnChange(combat, { turn: 1 });
    combat.previous = { combatantId: "vic" };
    combat.combatant = combat.combatants[0];
    await runCreatureEventsTurnChange(combat, { turn: 0, round: 2 }); // npc's next turn begins
    const ctx = { combat, combatantId: "npc" };
    const p = { type: "heldCreatureTookDamage", source: "swallowed", noOtherAction: true };
    expect(holds(p, {}, [], ctx)).toBe(false);
    victim.actor.system.attributes.hp.value = 14;
    expect(holds(p, {}, [], ctx)).toBe(true);
    expect(holds({ ...p, source: "grabbed" }, {}, [], ctx)).toBe(false);
    await setCreatureLog(combat, "npc", appendEvent(logOf(combat), { round: 2, index: 0, worldTime: 0, kind: "other", name: "x", targetIds: [], damagedIds: [] }));
    expect(holds(p, {}, [], ctx)).toBe(false);
    await setCreatureLog(combat, "npc", { ...logOf(combat), current: [] });
    expect(holds(p, {}, [], ctx)).toBe(true);
    await combat.setFlag(MODULE_ID, "swallows", {});
    expect(holds(p, {}, [], ctx)).toBe(false);
  });

  it("does nothing for a player-owned or non-turn update", async () => {
    const { combat } = twoSides();
    await swallow(combat);
    await runCreatureEventsTurnChange(combat, {});
    expect(logOf(combat)).toEqual(emptyLog());
  });
});

describe("combat end clears the log (#1688)", () => {
  it("endProseTogglesAtCombatEnd drops every creature's log", async () => {
    const { combat } = setup({ opponents: [foeAt("foe", 5)] });
    await setCreatureLog(combat, "npc", appendEvent(emptyLog(), { round: 1, index: 0, worldTime: 0, kind: "ability", name: "A", targetIds: [], damagedIds: [] }));
    game.combats = { ...game.combats, has: () => true }; // #4271: this combat is still listed (the flag memories are cleared only on a live combat; a deleted one is gone with them)
    await endProseTogglesAtCombatEnd(combat);
    expect(logOf(combat)).toEqual(emptyLog());
    expect(combat.getFlag(MODULE_ID, "creatureEvents")).toBeFalsy();
  });
});

describe("npcSelfRequirementHolds reads the log (#1688)", () => {
  const ev = (extra) => ({ round: 1, index: 0, worldTime: 1000, kind: "ability", name: "X", targetIds: [], damagedIds: [], ...extra });
  function combatWith(log, opponentConditions = []) {
    const foe = foeAt("foe", 3);
    foe.actor.conditions = opponentConditions.map((slug) => ({ slug }));
    const { combat } = setup({ opponents: [foe] });
    return setCreatureLog(combat, "npc", log).then(() => combat);
  }
  it("lastActionWas: Fly 40 ft passes, 35 ft and land mode fail", async () => {
    const p = { type: "lastActionWas", kind: "move", mode: "fly", minFeet: 40 };
    const run = async (move) => holds(p, {}, [], { combat: await combatWith(appendEvent(emptyLog(), ev({ kind: "move", name: "Fly", move }))), combatantId: "npc" });
    expect(await run({ mode: "fly", feet: 40 })).toBe(true);
    expect(await run({ mode: "fly", feet: 35 })).toBe(false);
    expect(await run({ mode: "land", feet: 40 })).toBe(false);
  });
  it("lastActionWas with a target condition reads the live target actor (Feast on Illness)", async () => {
    const strike = ev({ kind: "strike", name: "pseudopod", limb: "pseudopod", outcome: "success", targetIds: ["foe"], damagedIds: ["foe"] });
    const p = { type: "lastActionWas", kind: "strike", limb: "pseudopod", success: true, target: { condition: "sickened" } };
    expect(holds(p, {}, [], { combat: await combatWith(appendEvent(emptyLog(), strike), ["sickened"]), combatantId: "npc" })).toBe(true);
    expect(holds(p, {}, [], { combat: await combatWith(appendEvent(emptyLog(), strike), []), combatantId: "npc" })).toBe(false);
  });
  it("usedAbilityRecently reads game.time.worldTime for the minute window", async () => {
    const combat = await combatWith({ current: [], previous: [ev({ name: "Rend", worldTime: 941 })], heldHpAtTurnEnd: {} });
    const p = { type: "usedAbilityRecently", name: "Rend", window: "minute" };
    expect(holds(p, {}, [], { combat, combatantId: "npc" })).toBe(true); // 1000 - 941 = 59 s
    globalThis.game.time.worldTime = 1001; // 60 s
    expect(holds(p, {}, [], { combat, combatantId: "npc" })).toBe(true);
    globalThis.game.time.worldTime = 1002; // 61 s
    expect(holds(p, {}, [], { combat, combatantId: "npc" })).toBe(false);
  });
  it("ctx.events replaces the flag lookup", () => {
    const events = appendEvent(emptyLog(), ev({ name: "Arcane Strike" }));
    expect(holds({ type: "lastActionWas", name: "Arcane Strike" }, {}, [], { events })).toBe(true);
  });
  it("no combat context is false, and the abilityUsedSince case still works", () => {
    expect(holds({ type: "lastActionWas", kind: "strike" }, {}, [])).toBe(false);
    expect(holds({ type: "usedAbilityRecently", name: "A", window: "turn" }, {}, [])).toBe(false);
    expect(holds({ type: "heldCreatureTookDamage", source: "swallowed", noOtherAction: true }, {}, [])).toBe(false);
  });
});
