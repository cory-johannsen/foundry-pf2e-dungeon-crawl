import { describe, it, expect, vi, beforeEach } from "vitest";
import { registerFatedDuelHooks } from "../scripts/fated-duel-hooks.mjs";
import { DUEL_HP_BEFORE } from "../scripts/fated-duel-guards.mjs";
import { makeDuel, readDuels } from "../scripts/fated-duel.mjs";
import { noteDamageSource, clearDamageSources } from "../scripts/npc-trigger-abilities.mjs";

// #2175: the hook registrations, driven through a fake Hooks recorder with the argument shapes Foundry 14 passes: preUpdateToken(tokenDocument, changes,
// options, userId), preUpdateActor/updateActor(actor, changes, options, userId), updateWorldTime(worldTime, delta, options, userId).
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const recorder = () => {
  const handlers = {};
  return { handlers, on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); return 1; }) };
};
const mkActor = (id, hp = 50) => ({
  id, name: id, system: { attributes: { hp: { value: hp, max: 100 } } }, update: vi.fn(async () => {}),
  getCondition: () => null, increaseCondition: vi.fn(async () => {}),
});
function world() {
  const mk = (id, actor, gx) => ({ id, name: id, actorId: actor.id, tokenId: `tok-${id}`, actor, isDefeated: false, token: { id: `tok-${id}`, x: gx * G, y: 5 * G, width: 1, height: 1 } });
  const [aa, ab, at] = [mkActor("aa"), mkActor("ab"), mkActor("at")];
  const members = [mk("ca", aa, 5), mk("cb", ab, 8), mk("ct", at, 20)];
  const flags = { fatedDuels: [makeDuel({ a: { id: "ca", actorId: "aa" }, b: { id: "cb", actorId: "ab" }, now: 1000, id: "d1" })] };
  const combat = {
    id: "k", combatants: Object.assign(new Map(members.map((m) => [m.id, m])), { find: (f) => members.find(f), filter: (f) => members.filter(f), [Symbol.iterator]: () => members[Symbol.iterator]() }),
    scene: { grid: { size: G, distance: 5 } }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }),
  };
  const post = vi.fn(async () => {});
  return { combat, members, aa, ab, at, post, deps: { combat: () => combat, isActiveGm: () => true, post, now: () => 1_700_000_000_000, messages: () => [] } };
}

beforeEach(() => { clearDamageSources(); vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("registerFatedDuelHooks", () => {
  it("registers the four hooks", () => {
    const hooks = recorder();
    registerFatedDuelHooks(hooks, world().deps);
    expect(Object.keys(hooks.handlers).sort()).toEqual(["preUpdateActor", "preUpdateToken", "updateActor", "updateWorldTime"]);
    for (const list of Object.values(hooks.handlers)) expect(list).toHaveLength(1);
  });
  it("preUpdateToken returns false for a move beyond 30 feet and nothing for a legal one", () => {
    const w = world();
    const hooks = recorder();
    registerFatedDuelHooks(hooks, w.deps);
    const [fn] = hooks.handlers.preUpdateToken;
    const doc = { id: "tok-ca", x: 5 * G, y: 5 * G, width: 1, height: 1 };
    expect(fn(doc, { x: 1 * G }, {}, "u1")).toBe(false);
    expect(fn(doc, { x: 4 * G }, {}, "u1")).toBeUndefined();
  });
  it("preUpdateActor stashes the HP and updateActor reverts a third party's damage", async () => {
    const w = world();
    const hooks = recorder();
    registerFatedDuelHooks(hooks, w.deps);
    const options = {};
    const changes = { system: { attributes: { hp: { value: 30 } } } };
    hooks.handlers.preUpdateActor[0](w.aa, changes, options, "u1");
    expect(options[DUEL_HP_BEFORE]).toBe(50);
    w.aa.system.attributes.hp.value = 30;
    noteDamageSource("aa", { attackerCombatantId: "ct", damageTypes: [], kind: "save" });
    await hooks.handlers.updateActor[0](w.aa, changes, options, "u1");
    expect(w.aa.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 50, "system.attributes.hp.temp": 0 }, expect.any(Object));
  });
  it("updateWorldTime runs the clock", async () => {
    const w = world();
    const hooks = recorder();
    registerFatedDuelHooks(hooks, w.deps);
    await hooks.handlers.updateWorldTime[0](1060, 60, {}, "u1");
    expect(w.aa.increaseCondition).toHaveBeenCalledWith("doomed", expect.any(Object));
    expect(readDuels(w.combat)[0].doomed).toBe(1);
  });
  it("a throwing hook body never throws out of the hook", async () => {
    const hooks = recorder();
    registerFatedDuelHooks(hooks, { combat: () => { throw new Error("x"); } });
    expect(hooks.handlers.preUpdateToken[0]({ id: "t" }, { x: 1 }, {}, "u")).toBeUndefined();
    expect(() => hooks.handlers.preUpdateActor[0]({ id: "a" }, { system: { attributes: { hp: { value: 1 } } } }, {})).not.toThrow();
    await expect(hooks.handlers.updateActor[0]({ id: "a" }, {}, {})).resolves.toBeDefined();
    await expect(hooks.handlers.updateWorldTime[0](5)).resolves.toBeUndefined();
  });
});
