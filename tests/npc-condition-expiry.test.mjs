// #2727: a combat-independent expiry for NPC-ability conditions: the actor flag npcConditionExpiry, swept on updateWorldTime and once at ready, written by
// applyConditionWithReactions when no combat holds the target. The real Confused condition shape (pf2e 8.7.2: a condition item `type: "condition"`, slug,
// `system.value.value`), live shapes: `actor.items` an EmbeddedCollection (Map-like, `.get`), flags through getFlag/setFlag, `game.scenes` and `scene.tokens`
// collections, an unlinked token's synthetic actor carrying its own flag.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  CONDITION_EXPIRY_FLAG, conditionExpiryEntries, hasConditionExpiry, recordConditionExpiry, recordExpiryOutsideCombat, combatHoldsCombatant,
  sweepConditionExpiry, liveExpiryActors, registerConditionExpiryHooks,
} from "../scripts/npc-condition-expiry.mjs";
import { applyConditionWithReactions } from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GM = () => true;

class Collection extends Map { // the EmbeddedCollection shape: Map-like with values iteration
  [Symbol.iterator]() { return this.values(); }
}

function makeActor(name = "Goblin") {
  const flags = {};
  const items = new Collection();
  let n = 0;
  const actor = {
    name, id: `a-${name}`, uuid: `Actor.${name}`, type: "npc", items,
    get itemTypes() { return { condition: [...items.values()], effect: [] }; },
    getFlag: vi.fn((m, k) => (m === MODULE ? flags[k] : undefined)),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) flags[k] = structuredClone(v); }),
    unsetFlag: vi.fn(async () => { throw new Error("must not be used (#3517)"); }),
    getCondition: (slug) => [...items.values()].find((i) => i.slug === slug) ?? null,
    flags,
  };
  actor.addCondition = (slug, value = 1) => {
    const item = { id: `c${n++}`, type: "condition", slug, system: { slug, value: { value, isValued: true } }, delete: vi.fn(async function () { items.delete(this.id); }) };
    items.set(item.id, item);
    return item;
  };
  return actor;
}
const combatant = (actor, id = "cb1") => ({ id, actor, name: actor.name });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game = { time: { worldTime: 1000 }, users: { activeGM: { isSelf: true } }, actors: [], scenes: [] };
});
afterEach(() => vi.restoreAllMocks());

describe("recordExpiryOutsideCombat (the call-through's body)", () => {
  it("a 60-second duration outside any combat is recorded against the created condition item", async () => {
    const actor = makeActor();
    const item = actor.addCondition("confused", 1);
    const ok = await recordExpiryOutsideCombat(null, combatant(actor), { slug: "confused", value: null, durationSeconds: 60 }, true, { source: "Mind Fray", now: 1000 });
    expect(ok).toBe(true);
    expect(conditionExpiryEntries(actor)).toEqual([{ slug: "confused", itemId: item.id, expiresAtWorldTime: 1060, source: "Mind Fray" }]);
    expect(hasConditionExpiry(actor, "confused")).toBe(true);
  });
  it.each([
    ["a condition that was already there (applied false)", false, 60],
    ["no duration", true, null],
    ["a zero duration", true, 0],
    ["a negative duration", true, -5],
    ["a turn marker (actorNextTurnEnd)", true, "actorNextTurnEnd"],
    ["a turn marker (untilNextTurn)", true, "untilNextTurn"],
    ["a while-condition link", true, "while:sickened"],
    ["a non-finite duration", true, Infinity],
  ])("records nothing for %s", async (_n, applied, durationSeconds) => {
    const actor = makeActor();
    actor.addCondition("confused");
    expect(await recordExpiryOutsideCombat(null, combatant(actor), { slug: "confused", durationSeconds }, applied)).toBe(false);
    expect(conditionExpiryEntries(actor)).toEqual([]);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it("with a combat that holds the target the actor store is untouched (the combat flag is the one store)", async () => {
    const actor = makeActor();
    actor.addCondition("confused");
    const target = combatant(actor, "cb1");
    const combat = { combatants: new Collection([["cb1", target]]) };
    expect(combatHoldsCombatant(combat, target)).toBe(true);
    expect(await recordExpiryOutsideCombat(combat, target, { slug: "confused", durationSeconds: 60 }, true)).toBe(false);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it("a combat that does NOT hold the target (a creature outside it) still records on the actor", async () => {
    const actor = makeActor();
    actor.addCondition("confused");
    const combat = { combatants: new Collection([["other", combatant(makeActor("Other"), "other")]]) };
    expect(await recordExpiryOutsideCombat(combat, combatant(actor, "cb9"), { slug: "confused", durationSeconds: 60 }, true, { now: 0 })).toBe(true);
  });
  it("a re-application replaces the old entry for that condition and keeps the others", async () => {
    const actor = makeActor();
    actor.addCondition("confused");
    actor.addCondition("frightened");
    await recordExpiryOutsideCombat(null, combatant(actor), { slug: "confused", durationSeconds: 60 }, true, { now: 100 });
    await recordExpiryOutsideCombat(null, combatant(actor), { slug: "frightened", durationSeconds: 30 }, true, { now: 100 });
    await recordExpiryOutsideCombat(null, combatant(actor), { slug: "confused", durationSeconds: 60 }, true, { now: 500 });
    expect(conditionExpiryEntries(actor).map((e) => [e.slug, e.expiresAtWorldTime]).sort()).toEqual([["confused", 560], ["frightened", 130]]);
  });
  it("a failing flag write is logged and never thrown", async () => {
    const actor = makeActor();
    actor.addCondition("confused");
    actor.setFlag = vi.fn(async () => { throw new Error("db down"); });
    await expect(recordExpiryOutsideCombat(null, combatant(actor), { slug: "confused", durationSeconds: 60 }, true)).resolves.toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("sweepConditionExpiry", () => {
  const record = (actor, slug, at) => recordConditionExpiry(actor, { slug, itemId: actor.getCondition(slug)?.id ?? "gone", expiresAtWorldTime: at, source: "Mind Fray" });
  it("ends the condition when the clock reaches it, with one whisper, and drops the entry; before that nothing", async () => {
    const actor = makeActor("Gob");
    const item = actor.addCondition("confused");
    await record(actor, "confused", 1060);
    const whisper = vi.fn(async () => {});
    expect(await sweepConditionExpiry([actor], 1059, { isGm: GM, whisper })).toEqual({ ended: 0, dropped: 0 });
    expect(item.delete).not.toHaveBeenCalled();
    expect(await sweepConditionExpiry([actor], 1060, { isGm: GM, whisper })).toEqual({ ended: 1, dropped: 0 });
    expect(item.delete).toHaveBeenCalledTimes(1);
    expect(actor.getCondition("confused")).toBeNull();
    expect(conditionExpiryEntries(actor)).toEqual([]);
    expect(actor.getFlag(MODULE, CONDITION_EXPIRY_FLAG)).toEqual([]); // an empty-form write, never an unset
    expect(actor.unsetFlag).not.toHaveBeenCalled();
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toMatch(/confused ends on Gob/);
  });
  it("a condition deleted by hand drops its entry with no error and no whisper", async () => {
    const actor = makeActor();
    const item = actor.addCondition("confused");
    await record(actor, "confused", 1060);
    actor.items.delete(item.id);
    const whisper = vi.fn();
    expect(await sweepConditionExpiry([actor], 2000, { isGm: GM, whisper })).toEqual({ ended: 0, dropped: 1 });
    expect(conditionExpiryEntries(actor)).toEqual([]);
    expect(whisper).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });
  it("deletes the RECORDED item, not another copy of the same condition", async () => {
    const actor = makeActor();
    const first = actor.addCondition("confused");
    const second = actor.addCondition("confused");
    await recordConditionExpiry(actor, { slug: "confused", itemId: second.id, expiresAtWorldTime: 10 });
    await sweepConditionExpiry([actor], 10, { isGm: GM });
    expect(second.delete).toHaveBeenCalled();
    expect(first.delete).not.toHaveBeenCalled();
  });
  it("survives a reload: a fresh sweep over the same actor flag ends what is due (the entry is the actor's own flag)", async () => {
    const actor = makeActor();
    actor.addCondition("confused");
    await record(actor, "confused", 1060);
    const reloaded = { ...actor }; // a new session reads the same persisted flag and items
    const out = await sweepConditionExpiry([reloaded], 5000, { isGm: GM });
    expect(out.ended).toBe(1);
  });
  it("only the active GM sweeps", async () => {
    const actor = makeActor();
    const item = actor.addCondition("confused");
    await record(actor, "confused", 1);
    expect(await sweepConditionExpiry([actor], 999, { isGm: () => false })).toEqual({ ended: 0, dropped: 0 });
    expect(item.delete).not.toHaveBeenCalled();
    globalThis.game.users = { activeGM: { isSelf: false } };
    expect(await sweepConditionExpiry([actor], 999)).toEqual({ ended: 0, dropped: 0 });
  });
  it("a failing delete is logged, the entry kept for the next tick, and the other actors still swept; it never throws", async () => {
    const bad = makeActor("Bad");
    const good = makeActor("Good");
    const badItem = bad.addCondition("confused");
    const goodItem = good.addCondition("confused");
    badItem.delete = vi.fn(async () => { throw new Error("locked"); });
    await record(bad, "confused", 1);
    await record(good, "confused", 1);
    await expect(sweepConditionExpiry([bad, good], 99, { isGm: GM })).resolves.toEqual({ ended: 1, dropped: 0 });
    expect(goodItem.delete).toHaveBeenCalled();
    expect(conditionExpiryEntries(bad)).toHaveLength(1);
    expect(console.error).toHaveBeenCalled();
  });
  it("garbage in the flag reads as no entries", async () => {
    const actor = makeActor();
    actor.flags[CONDITION_EXPIRY_FLAG] = "oops";
    expect(conditionExpiryEntries(actor)).toEqual([]);
    actor.flags[CONDITION_EXPIRY_FLAG] = [null, { slug: 5 }, { slug: "ok", expiresAtWorldTime: "x" }, { slug: "ok", expiresAtWorldTime: 3 }];
    expect(conditionExpiryEntries(actor).map((e) => e.slug)).toEqual(["ok"]);
    await expect(sweepConditionExpiry([actor], 100, { isGm: GM })).resolves.toBeTruthy();
  });
});

describe("the actor set and the registrar", () => {
  it("liveExpiryActors reads the world actors and the token actors of every scene (an unlinked token's synthetic actor too), each once", () => {
    const world = makeActor("World");
    const synthetic = makeActor("Synthetic");
    const sceneA = { tokens: new Collection([["t1", { actor: world }], ["t2", { actor: synthetic }], ["t3", { actor: null }]]) };
    const sceneB = { tokens: new Collection([["t4", { actor: synthetic }]]) };
    globalThis.game.actors = [world];
    globalThis.game.scenes = new Collection([["a", sceneA], ["b", sceneB]]);
    expect(liveExpiryActors().sort((a, b) => a.name.localeCompare(b.name)).map((a) => a.name)).toEqual(["Synthetic", "World"]);
  });
  it("registers updateWorldTime (the sweep reads the new world time) and a ready sweep; nothing is read from game at registration", async () => {
    const actor = makeActor();
    const item = actor.addCondition("confused");
    await recordConditionExpiry(actor, { slug: "confused", itemId: item.id, expiresAtWorldTime: 100 });
    const handlers = {};
    const hooks = { on: vi.fn((name, fn) => { handlers[`on:${name}`] = fn; }), once: vi.fn((name, fn) => { handlers[`once:${name}`] = fn; }) };
    globalThis.game = undefined; // nothing may be read at registration
    registerConditionExpiryHooks(hooks, { isGm: GM, actors: () => [actor], now: () => 500 });
    expect(hooks.on).toHaveBeenCalledWith("updateWorldTime", expect.any(Function));
    expect(hooks.once).toHaveBeenCalledWith("ready", expect.any(Function));
    await handlers["on:updateWorldTime"](50);
    expect(item.delete).not.toHaveBeenCalled();
    await handlers["on:updateWorldTime"](100);
    expect(item.delete).toHaveBeenCalledTimes(1);
  });
  it("the ready sweep ends what lapsed while the world was closed", async () => {
    const actor = makeActor();
    const item = actor.addCondition("confused");
    await recordConditionExpiry(actor, { slug: "confused", itemId: item.id, expiresAtWorldTime: 100 });
    const handlers = {};
    registerConditionExpiryHooks({ on: vi.fn(), once: (n, fn) => { handlers[n] = fn; } }, { isGm: GM, actors: () => [actor], now: () => 9999 });
    await handlers.ready();
    expect(item.delete).toHaveBeenCalledTimes(1);
  });
});

describe("applyConditionWithReactions records outside combat (the real function)", () => {
  const withConditionApplier = (actor) => {
    // the system's own shape: applyNpcAbilityCondition adds the condition item and answers true
    actor.increaseCondition = vi.fn(async (slug) => { actor.addCondition(slug); });
    actor.toggleCondition = actor.increaseCondition;
    actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s) => actor.addCondition(s.system?.slug ?? s.slug)));
    return actor;
  };
  it("with no combat, a 60-second Confused is recorded once applied", async () => {
    const actor = withConditionApplier(makeActor("Fey"));
    const target = combatant(actor);
    const result = await applyConditionWithReactions(null, target, { slug: "confused", value: null, durationSeconds: 60 }, { source: { id: "src", name: "Mind Fray", actor: { id: "x" } } });
    expect(result).toBe(true);
    expect(conditionExpiryEntries(actor)).toMatchObject([{ slug: "confused", expiresAtWorldTime: 1060 }]);
    expect(conditionExpiryEntries(actor)[0].itemId).toBe(actor.getCondition("confused").id);
  });
  it("a turn-marker duration with no combat records nothing", async () => {
    const actor = withConditionApplier(makeActor("Fey"));
    await applyConditionWithReactions(null, combatant(actor), { slug: "confused", value: null, durationSeconds: "actorNextTurnEnd" }, { source: null });
    expect(conditionExpiryEntries(actor)).toEqual([]);
  });
  it("with a combat that holds the target the actor store is untouched", async () => {
    const actor = withConditionApplier(makeActor("Fey"));
    const target = combatant(actor, "cb1");
    const combat = { id: "c", combatants: new Collection([["cb1", target]]), getFlag: () => undefined, scene: {} };
    await applyConditionWithReactions(combat, target, { slug: "confused", value: null, durationSeconds: 60 }, { source: null });
    expect(conditionExpiryEntries(actor)).toEqual([]);
  });
});
