import { describe, it, expect, vi, beforeEach } from "vitest";
import { sweepExpiredNpcAbilityConditions } from "../scripts/dungeon-combat.mjs";
import { npcAbilityConditionExpired } from "../scripts/combat-leaves.mjs";
import { registerNpcConditionClockHooks } from "../scripts/npc-condition-clock.mjs";

// #1350: Extract Memory's Confused "for 1 minute" (the table row's durationSeconds 60) never ended in the live check. A condition item carries
// no duration of its own (LIVE: system.duration { value: -1, unit: "unlimited", expiry: null }), so the module records an `npcAbilityExpiry`
// entry on the COMBAT flag (not an actor flag): { expiry: { untilRoundTurn: round + 10 }, expiresAtWorldTime: now + 60 }. The sweep read only
// the round/turn, so the world clock the entry also carries was ignored (it was read only when the combat ended): advancing the clock past the
// minute with fewer than 10 rounds played left the condition on. The clock now ends it too.

const MODULE_ID = "pf2e-dungeon-crawl";
const NOW = 1000;

function combatStub({ round = 1, turn = 0, entries = [] } = {}) {
  const store = { npcAbilityExpiry: entries };
  const decreaseCondition = vi.fn(async () => {});
  const hero = {
    id: "h1",
    actor: {
      decreaseCondition,
      // LIVE shape: the condition item the failed Will save created
      conditions: [{ slug: "confused", system: { duration: { value: -1, unit: "unlimited", expiry: null } } }],
    },
  };
  return { round, turn, combatants: [hero], getFlag: (_m, k) => store[k], setFlag: vi.fn(async (_m, k, v) => { store[k] = v; }), decreaseCondition, store };
}

// what applyNpcAbilityDegree records for { slug: "confused", durationSeconds: 60 } at round 1, turn 0, world time NOW
const confused60 = (extra = {}) => ({ targetId: "h1", conditionSlug: "confused", expiry: { untilRoundTurn: { round: 11, turn: 0 } }, expiresAtWorldTime: NOW + 60, source: "Extract Memory", ...extra });

beforeEach(() => {
  globalThis.game = { user: { isGM: true }, time: { worldTime: NOW } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("a timed condition ends on the world clock", () => {
  it("Extract Memory's Confused is removed once 60 s of world time have passed, with only two turn cycles played", async () => {
    const c = combatStub({ round: 3, turn: 1, entries: [confused60()] });
    globalThis.game.time.worldTime = NOW + 61;
    await sweepExpiredNpcAbilityConditions(c);
    expect(c.decreaseCondition).toHaveBeenCalledWith("confused", { forceRemove: true });
    expect(c.store.npcAbilityExpiry).toEqual([]);
  });
  it("#2447: Blinding Mane's failure (Blinded, durationSeconds 60) is removed after +70 s of world time; its success (until its next turn begins, no clock) is not touched by the clock", async () => {
    const blind = { targetId: "h1", conditionSlug: "blinded", expiry: { untilRoundTurn: { round: 11, turn: 0 } }, expiresAtWorldTime: NOW + 60, source: "Blinding Mane" };
    const success = { targetId: "h1", conditionSlug: "dazzled", expiry: { untilRoundTurn: { round: 3, turn: 2 } }, expiresAtWorldTime: null, source: "Blinding Mane" };
    const c = combatStub({ round: 2, turn: 0, entries: [blind, success] });
    globalThis.game.time.worldTime = NOW + 70;
    await sweepExpiredNpcAbilityConditions(c);
    expect(c.decreaseCondition.mock.calls.map((x) => x[0])).toEqual(["blinded"]);
    expect(c.store.npcAbilityExpiry).toEqual([success]);
  });
  it("ends exactly at the minute, not before", async () => {
    const c = combatStub({ round: 2, turn: 0, entries: [confused60()] });
    globalThis.game.time.worldTime = NOW + 59;
    await sweepExpiredNpcAbilityConditions(c);
    expect(c.decreaseCondition).not.toHaveBeenCalled();
    globalThis.game.time.worldTime = NOW + 60;
    await sweepExpiredNpcAbilityConditions(c);
    expect(c.decreaseCondition).toHaveBeenCalledTimes(1);
  });
  it("control: an entry the clock has not reached stays until its round and turn are reached", async () => {
    const c = combatStub({ round: 5, turn: 0, entries: [confused60()] });
    globalThis.game.time.worldTime = NOW + 30;
    await sweepExpiredNpcAbilityConditions(c);
    expect(c.decreaseCondition).not.toHaveBeenCalled();
    c.round = 11;
    await sweepExpiredNpcAbilityConditions(c); // the existing round/turn rule still ends it
    expect(c.decreaseCondition).toHaveBeenCalledTimes(1);
  });
  it("control: a turn-scoped entry (no clock) is never ended by world time", () => {
    const entry = { targetId: "h1", conditionSlug: "dazzled", expiry: { untilRoundTurn: { round: 4, turn: 2 } }, expiresAtWorldTime: null };
    globalThis.game.time.worldTime = NOW + 100000;
    expect(npcAbilityConditionExpired({ round: 2, turn: 0 }, entry)).toBe(false);
    expect(npcAbilityConditionExpired({ round: 4, turn: 2 }, entry)).toBe(true);
  });
  it("a while-condition entry ignores the clock (it lasts as long as the other condition)", () => {
    const entry = { targetId: "h1", conditionSlug: "slowed", expiry: { whileCondition: "sickened" }, expiresAtWorldTime: NOW + 5 };
    const combat = { round: 1, turn: 0, combatants: [{ id: "h1", actor: { conditions: [{ slug: "sickened" }] } }] };
    globalThis.game.time.worldTime = NOW + 100;
    expect(npcAbilityConditionExpired(combat, entry)).toBe(false);
  });
  it("a missing or non-numeric clock is no clock", () => {
    for (const bad of [undefined, null, "later", "500", Number.NaN, Number.NEGATIVE_INFINITY]) {
      const entry = { expiry: { untilRoundTurn: { round: 9, turn: 0 } }, expiresAtWorldTime: bad };
      globalThis.game.time.worldTime = NOW + 100000;
      expect(npcAbilityConditionExpired({ round: 1, turn: 0 }, entry), String(bad)).toBe(false);
    }
  });
});

describe("registerNpcConditionClockHooks: time advancing with no turn change", () => {
  const setup = (isGm = true) => {
    const handlers = {};
    const hooks = { on: (name, fn) => { handlers[name] = fn; } };
    const sweep = vi.fn(async () => {});
    const combats = [{ id: "a" }, { id: "b" }];
    registerNpcConditionClockHooks(hooks, { sweep, combats: () => combats, isActiveGM: () => isGm });
    return { handlers, sweep, combats };
  };
  it("sweeps every combat when the world time updates (active GM only)", async () => {
    const { handlers, sweep, combats } = setup();
    await handlers.updateWorldTime(NOW + 61);
    expect(sweep.mock.calls.map((c) => c[0])).toEqual(combats);
    const off = setup(false);
    await off.handlers.updateWorldTime(NOW + 61);
    expect(off.sweep).not.toHaveBeenCalled();
  });
  it("one failing sweep does not stop the next, and never throws", async () => {
    const handlers = {};
    const sweep = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValue(undefined);
    registerNpcConditionClockHooks({ on: (n, f) => { handlers[n] = f; } }, { sweep, combats: () => [{ id: "a" }, { id: "b" }], isActiveGM: () => true });
    await expect(handlers.updateWorldTime(NOW)).resolves.toBeUndefined();
    expect(sweep).toHaveBeenCalledTimes(2);
  });
});
