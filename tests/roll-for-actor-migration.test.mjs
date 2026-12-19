/**
 * #2863 Task 3 slice 1: the module's own d20 rolls for a PLAYER's actor go through rollForActor. Each migrated site is driven through its
 * real function: with an owner who is online and opted in, one `physicalDice-request` is emitted for that owner, and the evaluated roll
 * that comes back (rebuilt, `handRolled`) is the one the site uses; with an AI actor (GM-only ownership) or no actor, nothing is emitted.
 * Named exclusions, digital by design: NPC and AI actor rolls, module-internal rolls (recharge, durations, heal formulas, ids, shuffles),
 * blind/secret rolls, and rolls pf2e evaluates itself (statistic.roll, strike.damage, spell.rollDamage).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { rollPersistentRecovery } from "../scripts/combat-primitives.mjs";
import { lightFlatCheckMisses } from "../scripts/combat-leaves.mjs";
import { setPhysicalDiceState, resetPhysicalDiceForTests, handlePhysicalDiceMessage, pendingPhysicalRolls } from "../scripts/roll-for-actor.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

vi.mock("../scripts/light-adapter.mjs", async (orig) => ({ ...(await orig()), visibilityBetween: vi.fn(() => "concealed") }));

const PLAYER = { id: "u-fighter", name: "Fighter", active: true, isGM: false };
const GM = { id: "u-gm", name: "GM", active: true, isGM: true };
const playerActor = (over = {}) => ({ name: "Seraph", ownership: { [PLAYER.id]: 3, [GM.id]: 3 }, ...over });
const aiActor = () => ({ name: "Gob", ownership: { [GM.id]: 3 } });

let emitted, digitalTotals;
/** A Roll stub: evaluating on the GM's client gives the digital total; the player's reply is a rebuilt evaluated roll. */
class FakeRoll {
  constructor(formula) { this.formula = formula; this.options = {}; }
  toJSON() { return { class: "Roll", formula: this.formula, evaluated: false, terms: [{ faces: 20 }] }; }
  async evaluate() { this.total = digitalTotals.shift() ?? 3; this._evaluated = true; return this; }
  static fromData(json) { const r = new FakeRoll(json.formula); r.total = json.total; r._evaluated = true; r.options = json.options ?? {}; return r; }
  async toMessage() {}
}
const reply = (id, total) => handlePhysicalDiceMessage({ type: "physicalDice-response", id, userId: PLAYER.id, roll: { class: "Roll", formula: "1d20", evaluated: true, total, terms: [{ faces: 20, results: [{ result: total, active: true }] }], options: {} } });

beforeEach(() => {
  installGlobals();
  resetPhysicalDiceForTests();
  emitted = [];
  digitalTotals = [];
  globalThis.Roll = FakeRoll;
  Object.assign(globalThis.game, {
    users: [GM, PLAYER], userId: GM.id, user: { ...globalThis.game.user, id: GM.id, isGM: true },
    socket: { emit: (_c, m) => emitted.push(m), on: vi.fn() },
    settings: { get: (_scope, key) => (key === "agentUserId" ? "" : 60) },
  });
  globalThis.foundry.utils.randomID = () => "rid1";
  globalThis.ChatMessage.create = vi.fn(async () => {});
  setPhysicalDiceState(PLAYER.id, true);
});
afterEach(() => resetPhysicalDiceForTests());

const condition = () => ({ id: "c1", system: { persistent: { damageType: "fire", dc: 15 } } });
const withActor = (actor) => ({ ...actor, deleteEmbeddedDocuments: vi.fn(async () => {}) });

describe("rollPersistentRecovery", () => {
  it("a player's actor: asks the owner, and the entered total decides recovery", async () => {
    const actor = withActor(playerActor());
    const done = rollPersistentRecovery(actor, condition(), "Seraph");
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    expect(emitted[0]).toMatchObject({ type: "physicalDice-request", userId: PLAYER.id });
    reply(emitted[0].id, 17);
    expect(await done).toMatchObject({ removed: true, total: 17, dc: 15 });
    expect(pendingPhysicalRolls()).toEqual([]);
  });
  it("an entered total under the DC keeps the condition", async () => {
    const actor = withActor(playerActor());
    const done = rollPersistentRecovery(actor, condition(), "Seraph");
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    reply(emitted[0].id, 4);
    expect(await done).toMatchObject({ removed: false, total: 4 });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("an AI actor rolls digitally and sends nothing", async () => {
    digitalTotals = [18];
    const result = await rollPersistentRecovery(withActor(aiActor()), condition(), "Gob");
    expect(emitted).toEqual([]);
    expect(result).toMatchObject({ removed: true, total: 18 });
  });
});

describe("lightFlatCheckMisses (the attacker's flat check against a concealed target)", () => {
  const who = (actor) => ({ name: "Seraph", token: {}, actor });
  const foe = () => ({ name: "orc", token: {} });
  it("a player attacker: asks the owner, and a low entered total misses", async () => {
    const done = lightFlatCheckMisses({}, who(playerActor()), foe());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    expect(emitted[0]).toMatchObject({ type: "physicalDice-request", userId: PLAYER.id });
    reply(emitted[0].id, 2);
    expect(await done).toBe(true);
  });
  it("an AI attacker, or none at all, rolls digitally", async () => {
    digitalTotals = [2, 2];
    expect(await lightFlatCheckMisses({}, who(aiActor()), foe())).toBe(true);
    expect(await lightFlatCheckMisses({}, { name: "x", token: {} }, foe())).toBe(true);
    expect(emitted).toEqual([]);
  });
});
