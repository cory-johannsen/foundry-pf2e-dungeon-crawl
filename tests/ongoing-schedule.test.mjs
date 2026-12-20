import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { validateOngoingTable, setOngoingTable, ongoingOf } from "../scripts/npc-ongoing-effects.mjs";
import { executeOngoing, ONGOING_FAMILY } from "../scripts/npc-ongoing-execute.mjs";
import { dueRepeatSaves, runTurnStartSaves, runWorldTimeDecay, onConditionGained, registerOngoingHooks, scheduleDeps } from "../scripts/ongoing-schedule.mjs";
import { board, MODULE_ID, Collection } from "./helpers/ongoing-fixture.mjs";

// #2381 Task 3: the schedule (repeat saves, stacking, decay, Vanth's dying rule). Every record here is made by the real executor
// from the real pf2e 8.7.2 item, then the world clock moves. Plain and live-shaped fixtures.
const TABLE = validateOngoingTable(JSON.parse(readFileSync(new URL("../data/npc-ongoing-effects.json", import.meta.url), "utf8"))).entries;
const DAY = 86400;
beforeEach(() => setOngoingTable(TABLE));
afterEach(() => { setOngoingTable(null); vi.restoreAllMocks(); });

const entryOf = (b) => TABLE.find((e) => e.name === b.item.name && e.save.dc === Number(/dc:(\d+)/.exec(b.item.system.description.value)[1]));
/** Runs the real executor once (the save scripted), leaving the record and the conditions on `t1`. */
async function applied(ability, degree, { live = false, targets, now = 1000 } = {}) {
  const b = board({ ability, live, degrees: { t1: degree }, now, ...(targets ? { targets } : {}) });
  await executeOngoing(b.combat, b.src, b.item, { type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId: "t1", cost: entryOf(b).cost }, b.core);
  return b;
}
function depsFor(b, { saves = [], agent = true } = {}) {
  const calls = { saves: [], posts: [], whispers: [] };
  const queue = [...saves];
  return {
    calls,
    deps: {
      entryByKey: (key) => TABLE.find((e) => e.key === key) ?? null,
      isAgentControlled: (c) => (typeof agent === "function" ? agent(c) : agent),
      rollSave: vi.fn(async (target, d) => { calls.saves.push({ target: target.id, ...d }); return queue.shift() ?? "failure"; }),
      post: vi.fn(async (html) => { calls.posts.push(html); }),
      whisper: vi.fn(async (html) => { calls.whispers.push(html); }),
      actors: () => b.targets.map((t) => t.actor),
      worldTime: () => globalThis.game.time.worldTime,
    },
  };
}
const t1 = (b) => b.byId("t1");
const stup = (b) => t1(b).actor.getCondition("stupefied")?.value ?? 0;

describe.each([[false], [true]])("dueRepeatSaves (live shape %s)", (live) => {
  it("lists a record only at or after its nextSaveAt", async () => {
    const b = await applied("braincloud", "failure", { live });
    expect(dueRepeatSaves(t1(b).actor, 1000 + DAY - 1)).toEqual([]);
    const due = dueRepeatSaves(t1(b).actor, 1000 + DAY);
    expect(due).toHaveLength(1);
    expect(due[0].record.sourceAbility).toBe("Braincloud");
  });
  it("ignores effects with no record and records without a repeat save (the stacks, the Vanth curse)", async () => {
    const l = await applied("lamia", "failure", { live });
    t1(l).actor.itemTypes.effect.push({ id: "plain", flags: {}, system: { rules: [] } });
    expect(dueRepeatSaves(t1(l).actor, 1000 + 9 * DAY)).toEqual([]);
    expect(dueRepeatSaves(null, 5)).toEqual([]);
  });
});

describe.each([[false], [true]])("runTurnStartSaves (live shape %s)", (live) => {
  it("an AI-controlled target with a due Will save rolls it at turn start; a pass ends this effect and its condition", async () => {
    const b = await applied("braincloud", "failure", { live });
    expect(stup(b)).toBe(2);
    b.advance(DAY);
    const { deps, calls } = depsFor(b, { saves: ["success"] });
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.saves).toEqual([{ target: "t1", save: "will", dc: 25, traits: ["attack", "mental", "occult"] }]);
    expect(b.effectsOn("t1")).toEqual([]);
    expect(stup(b)).toBe(0);
    expect(calls.posts.join()).toMatch(/t1 succeeds .*Braincloud ends/);
  });
  it("a critical success also ends it; a failure keeps it and sets the next save a day on", async () => {
    const c = await applied("braincloud", "failure", { live });
    c.advance(DAY);
    await runTurnStartSaves(c.combat, t1(c), depsFor(c, { saves: ["criticalSuccess"] }).deps);
    expect(c.effectsOn("t1")).toEqual([]);
    const f = await applied("braincloud", "failure", { live });
    f.advance(DAY + 500);
    const { deps, calls } = depsFor(f, { saves: ["failure"] });
    await runTurnStartSaves(f.combat, t1(f), deps);
    expect(f.effectsOn("t1")).toHaveLength(1);
    expect(stup(f)).toBe(2);
    expect(ongoingOf(f.effectsOn("t1")[0]).nextSaveAt).toBe(1000 + DAY + 500 + DAY);
    expect(calls.posts.join()).toMatch(/fails .*Braincloud stays/);
    // not due again until then
    await runTurnStartSaves(f.combat, t1(f), deps);
    expect(calls.saves).toHaveLength(1);
  });
  it("a save that is not yet due rolls nothing", async () => {
    const b = await applied("braincloud", "failure", { live });
    b.advance(DAY - 1);
    const { deps, calls } = depsFor(b);
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.saves).toEqual([]);
    expect(b.effectsOn("t1")).toHaveLength(1);
  });
  it("a pass ends only the effect it belongs to, not another source's (a second Braincloud, and Dancer's Curse)", async () => {
    const b = await applied("braincloud", "failure", { live });
    // the same creature also carries a Braincloud from another shoggti and a Dancer's Curse that is not yet due
    const mine = b.effectsOn("t1")[0];
    const other = { ...mine, id: "other-braincloud", flags: { [MODULE_ID]: { ongoing: { ...ongoingOf(mine), sourceCombatantId: "shoggti-2", nextSaveAt: 1000 + 5 * DAY } } }, delete: vi.fn() };
    const dancers = { ...mine, id: "dancers", flags: { [MODULE_ID]: { ongoing: { ...ongoingOf(mine), key: TABLE.find((e) => e.name === "Dancer's Curse").key, sourceAbility: "Dancer's Curse", nextSaveAt: 1000 + 3600, grantedItemIds: [] } } }, delete: vi.fn() };
    t1(b).actor.itemTypes.effect.push(other, dancers);
    b.advance(DAY);
    const { deps, calls } = depsFor(b, { saves: ["success", "failure", "failure"] });
    await runTurnStartSaves(b.combat, t1(b), deps);
    // the two due records each rolled once (mine, then Dancer's); the other source's Braincloud is not due
    expect(calls.saves).toHaveLength(2);
    const left = t1(b).actor.itemTypes.effect.map((e) => e.id);
    expect(left).toContain("other-braincloud");
    expect(left).toContain("dancers");
    expect(left).not.toContain(mine.id);
  });
  it("Dancer's Curse: a hourly save; a pass lifts the curse and both conditions it granted", async () => {
    const b = await applied("dancers", "failure", { live });
    expect([stup(b), t1(b).actor.getCondition("clumsy")?.value]).toEqual([1, 1]);
    b.advance(3599);
    const early = depsFor(b);
    await runTurnStartSaves(b.combat, t1(b), early.deps);
    expect(early.calls.saves).toEqual([]);
    b.advance(1);
    const { deps, calls } = depsFor(b, { saves: ["success"] });
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.saves[0]).toMatchObject({ dc: 18, save: "will" });
    expect(t1(b).actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", [b.calls.effects[0].effect.id, "cond-t1-clumsy", "cond-t1-stupefied"]);
    expect(b.effectsOn("t1")).toEqual([]);
    expect([stup(b), t1(b).actor.getCondition("clumsy")]).toEqual([0, null]);
    expect(calls.posts.join()).toMatch(/curse from Dancer's Curse on <strong>t1<\/strong> is lifted/);
  });
  it("a failed hourly save keeps the curse and sets the next one an hour on", async () => {
    const b = await applied("dancers", "failure", { live });
    b.advance(3600);
    await runTurnStartSaves(b.combat, t1(b), depsFor(b, { saves: ["criticalFailure"] }).deps);
    expect(ongoingOf(b.effectsOn("t1")[0]).nextSaveAt).toBe(1000 + 7200);
    expect(stup(b)).toBe(1);
  });
  it("a player-controlled target gets one GM whisper and no roll, and is not whispered again until the next save is due", async () => {
    const b = await applied("braincloud", "failure", { live });
    b.advance(DAY);
    const { deps, calls } = depsFor(b, { agent: false });
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.saves).toEqual([]);
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(calls.whispers).toHaveLength(1);
    expect(calls.whispers[0]).toMatch(/t1 may attempt a new Will DC 25 save against Braincloud/);
    expect(b.effectsOn("t1")).toHaveLength(1);
    expect(stup(b)).toBe(2);
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.whispers).toHaveLength(1);
    b.advance(DAY);
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.whispers).toHaveLength(2);
  });
  it("a creature with no ongoing record, a null combatant and a record with no table row do nothing", async () => {
    const b = await applied("braincloud", "failure", { live });
    b.advance(DAY);
    const { deps, calls } = depsFor(b);
    await runTurnStartSaves(b.combat, null, deps);
    await runTurnStartSaves(b.combat, b.src, deps);
    expect(calls.saves).toEqual([]);
    deps.entryByKey = () => null;
    await runTurnStartSaves(b.combat, t1(b), deps);
    expect(calls.saves).toEqual([]);
  });
});

describe.each([[false], [true]])("runWorldTimeDecay (live shape %s)", (live) => {
  const lamia3 = async () => {
    const b = await applied("lamia", "failure", { live });
    const run = () => executeOngoing(b.combat, b.src, b.item, { type: "npcSelf", family: ONGOING_FAMILY, itemId: b.item.id, targetId: "t1", cost: 2 }, b.core);
    await run();
    await run();
    expect(stup(b)).toBe(3);
    return b;
  };
  it("the value falls by 1 at each 24 hours of world time and the line is posted; nothing happens before", async () => {
    const b = await lamia3();
    const { deps, calls } = depsFor(b);
    await runWorldTimeDecay(1000 + DAY - 1, deps);
    await runWorldTimeDecay(1000 + DAY / 2, deps);
    expect(stup(b)).toBe(3);
    expect(calls.posts).toEqual([]);
    await runWorldTimeDecay(1000 + DAY, deps);
    expect(stup(b)).toBe(2);
    expect(ongoingOf(b.effectsOn("t1")[0])).toMatchObject({ grants: [{ slug: "stupefied", value: 2 }], decay: { nextAt: 1000 + 2 * DAY } });
    expect(calls.posts.join()).toMatch(/t1's Stupefied from Lamia's Caress falls to 2/);
    await runWorldTimeDecay(1000 + DAY + 100, deps);
    expect(stup(b)).toBe(2);
  });
  it("a long gap takes several steps and the effect ends at 0, lifting the curse", async () => {
    const b = await lamia3();
    const { deps, calls } = depsFor(b);
    await runWorldTimeDecay(1000 + 2 * DAY + 5, deps);
    expect(stup(b)).toBe(1);
    await runWorldTimeDecay(1000 + 3 * DAY, deps);
    expect(stup(b)).toBe(0);
    expect(b.effectsOn("t1")).toEqual([]);
    expect(calls.posts.join()).toMatch(/is lifted \(the stupefied value decayed to 0\)/);
  });
  it("a record with no decay is untouched however long it has been", async () => {
    const b = await applied("braincloud", "failure", { live });
    const { deps, calls } = depsFor(b, { agent: true });
    await runWorldTimeDecay(1000 + 9 * DAY, deps);
    expect(stup(b)).toBe(2);
    expect(calls.posts).toEqual([]);
  });
  it("a due repeat save for a player character outside combat is one GM whisper, never a roll", async () => {
    const b = await applied("braincloud", "failure", { live });
    const { deps, calls } = depsFor(b, { agent: false });
    await runWorldTimeDecay(1000 + DAY, deps);
    await runWorldTimeDecay(1000 + DAY + 10, deps);
    expect(calls.whispers).toHaveLength(1);
    expect(deps.rollSave).not.toHaveBeenCalled();
  });
});

describe.each([[false], [true]])("Vanth's dying rule (live shape %s)", (live) => {
  const dying = (b, deps) => onConditionGained(t1(b).actor, "dying", deps);
  it("rises by 1 on each gain of dying up to 4, the record and the condition together; a permanent critical failure the same", async () => {
    for (const degree of ["failure", "criticalFailure"]) {
      const b = await applied("vanth", degree, { live });
      const { deps, calls } = depsFor(b);
      const seen = [];
      for (let i = 0; i < 4; i++) { await dying(b, deps); seen.push([stup(b), ongoingOf(b.effectsOn("t1")[0]).grants[0].value]); }
      expect(seen, degree).toEqual([[3, 3], [4, 4], [4, 4], [4, 4]]);
      expect(calls.posts.filter((p) => /rises to/.test(p))).toHaveLength(2);
    }
  });
  it("the Warrior's cap is 6", async () => {
    const b = await applied("vanth-warrior", "failure", { live });
    const { deps } = depsFor(b);
    for (let i = 0; i < 6; i++) await dying(b, deps);
    expect(stup(b)).toBe(6);
  });
  it("a success (Stupefied 1 for a minute), another condition and a creature with no record are left alone", async () => {
    const s = await applied("vanth", "success", { live });
    const { deps } = depsFor(s);
    await dying(s, deps);
    expect(stup(s)).toBe(1);
    const f = await applied("vanth", "failure", { live });
    await onConditionGained(t1(f).actor, "frightened", depsFor(f).deps);
    expect(stup(f)).toBe(2);
    await onConditionGained(s.src.actor, "dying", deps);
    await onConditionGained(null, "dying", deps);
  });
});

describe.each([[false], [true]])("the registered hooks (live shape %s)", (live) => {
  function register(b, { gm = true, deps }) {
    const handlers = {};
    const Hooks = { on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); }) };
    registerOngoingHooks(Hooks, { isActiveGM: () => gm, deps: () => deps });
    return { handlers, Hooks };
  }
  it("registers updateWorldTime, updateCombat, pf2e.endTurn, updateActor (#2765) and createItem, and each acts for the active GM only", async () => {
    const b = await applied("lamia", "failure", { live });
    const { deps } = depsFor(b);
    const { handlers } = register(b, { gm: false, deps });
    expect(Object.keys(handlers).sort()).toEqual(["createItem", "pf2e.endTurn", "updateActor", "updateCombat", "updateWorldTime"]);
    globalThis.game.time.worldTime = 1000 + DAY;
    await handlers.updateWorldTime[0](1000 + DAY);
    expect(stup(b)).toBe(1);
    const gm = register(b, { gm: true, deps });
    await gm.handlers.updateWorldTime[0](1000 + DAY);
    expect(stup(b)).toBe(0); // value 1 decays to 0 and the curse is lifted
  });
  it("updateCombat on a turn change runs the new combatant's due saves; a change that is not a turn does nothing", async () => {
    const b = await applied("braincloud", "failure", { live });
    b.advance(DAY);
    const { deps, calls } = depsFor(b, { saves: ["success"] });
    const { handlers } = register(b, { deps });
    b.combat.combatant = t1(b);
    await handlers.updateCombat[0](b.combat, { hp: 3 });
    expect(calls.saves).toEqual([]);
    await handlers.updateCombat[0](b.combat, { turn: 1 });
    expect(calls.saves).toHaveLength(1);
    expect(b.effectsOn("t1")).toEqual([]);
  });
  it("createItem of a dying condition raises Vanth's value; any other item is ignored", async () => {
    const b = await applied("vanth", "failure", { live });
    const { deps } = depsFor(b);
    const { handlers } = register(b, { deps });
    await handlers.createItem[0]({ type: "condition", slug: "dying", actor: t1(b).actor });
    expect(stup(b)).toBe(3);
    await handlers.createItem[0]({ type: "effect", slug: "dying", actor: t1(b).actor });
    expect(stup(b)).toBe(3);
    await handlers.createItem[0]({ type: "condition", system: { slug: "dying" }, actor: t1(b).actor });
    expect(stup(b)).toBe(4);
  });
});

describe.each([[false], [true]])("scheduleDeps (live shape %s)", (live) => {
  const core = (table = TABLE) => ({ loadTable: vi.fn(async () => table), table: () => table, rollSave: vi.fn(async () => "success"), post: vi.fn(), whisper: vi.fn() });
  it("reads the loaded table by key, the agent flag, the clock and rolls through the core", async () => {
    const c = core();
    const deps = await scheduleDeps(c);
    expect(c.loadTable).toHaveBeenCalled();
    expect(deps.entryByKey(TABLE[0].key)).toBe(TABLE[0]);
    expect(deps.entryByKey("nope")).toBeNull();
    expect(deps.isAgentControlled({ getFlag: (m, k) => (m === MODULE_ID && k === "agentControlled" ? true : undefined) })).toBe(true);
    expect(deps.isAgentControlled({ getFlag: () => false })).toBe(false);
    expect(deps.isAgentControlled({})).toBe(false);
    globalThis.game = { time: { worldTime: 4242 } };
    expect(deps.worldTime()).toBe(4242);
    expect(await deps.rollSave({ id: "c" }, { save: "will", dc: 10, traits: [] })).toBe("success");
    expect(c.rollSave).toHaveBeenCalledWith({ id: "c" }, { save: "will", dc: 10, traits: [] });
  });
  it("lists each creature once: the world's actors and the unlinked token actors of every scene", async () => {
    const a = { id: "a", uuid: "Actor.a" };
    const b = { id: "b", uuid: "Scene.s.Token.tb.Actor.b" };
    const dupOfA = { id: "a", uuid: "Actor.a" };
    const actors = live ? new Collection([a]) : [a];
    const tokens = live ? new Collection([{ id: "ta", actor: dupOfA }, { id: "tb", actor: b }, { id: "tn", actor: null }]) : [{ id: "ta", actor: dupOfA }, { id: "tb", actor: b }, { id: "tn", actor: null }];
    globalThis.game = { time: { worldTime: 1 }, actors, scenes: live ? new Collection([{ id: "s", tokens }]) : [{ id: "s", tokens }] };
    const deps = await scheduleDeps(core());
    expect(deps.actors().map((x) => x.uuid).sort()).toEqual(["Actor.a", "Scene.s.Token.tb.Actor.b"]);
    globalThis.game = { time: { worldTime: 1 } };
    expect(deps.actors()).toEqual([]);
  });
  it("the hooks take an async deps builder", async () => {
    const b = await applied("lamia", "failure", { live });
    const built = depsFor(b).deps;
    const handlers = {};
    registerOngoingHooks({ on: (n, f) => (handlers[n] = f) }, { isActiveGM: () => true, deps: async () => built });
    await handlers.updateWorldTime(1000 + DAY);
    expect(stup(b)).toBe(0);
  });
});
