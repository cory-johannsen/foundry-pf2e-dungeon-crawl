import { describe, it, expect, vi } from "vitest";
import { onRest, onConditionDeleted, onTempHpEffectDeleted, onDeathNote, registerCurseHooks, noteDrainedRecovery, RECENT_MS } from "../scripts/curse-hooks.mjs";
import { wastingCurseEffect, wastingTempHpEffect, wastingCursesOn } from "../scripts/wasting-curse.mjs";
import { deathGripEffect, deathGripCursesOn } from "../scripts/death-curse.mjs";
import { MODULE_ID, makeActor } from "./helpers/curse-fixture.mjs";

// #2763 Task 3: the wasting curse on rest and the curse endings. pf2e 8.7.2 (pf2e.mjs restForTheNight, ~26560-26640) lowers Doomed and Drained
// through decreaseCondition BEFORE it calls `Hooks.callAll("pf2e.restForTheNight", actor)`, and only for actors of type `character`. So at the
// hook the Drained is already one lower (or gone): a failed save puts back the point the system took and adds one (current + 2), and a Drained
// that the rest removed entirely must not end the curse before its save is rolled.
const src = { actorId: "bay", tokenId: "t-bay", name: "Baykok" };
const effect = () => wastingCurseEffect({ source: src, dc: 26 });

function world({ drainedNow = 2, player = false, live = false, effects = [effect()], recovered = false, outcome = "failure" } = {}) {
  const actor = makeActor({ id: "aria", name: "Aria", type: "character", live, hasPlayerOwner: player, conditions: drainedNow ? { drained: drainedNow } : {} });
  actor.createEmbeddedDocuments("Item", effects);
  const deps = {
    isActiveGm: () => true,
    rollSave: vi.fn(async () => ({ outcome })),
    setCondition: vi.fn(async (a, slug, value) => { a.conditionMap[slug] = value; }),
    kill: vi.fn(async () => {}),
    whisper: vi.fn(async () => {}),
    now: () => 1_000_000,
  };
  if (recovered) noteDrainedRecovery(actor, deps);
  return { actor, deps };
}

describe.each([[false], [true]])("onRest: the wasting curse (live shape %s)", (live) => {
  it("an AI character rolls Fortitude DC 26 once; a failure raises Drained instead of letting the rest lower it (the system already took 1: current + 2)", async () => {
    const w = world({ drainedNow: 1, live }); // it was Drained 2 before the rest
    const res = await onRest(w.actor, w.deps);
    expect(w.deps.rollSave).toHaveBeenCalledTimes(1);
    expect(w.deps.rollSave).toHaveBeenCalledWith(w.actor, 26);
    expect(w.actor.conditionMap.drained).toBe(3);
    expect(res.rolled).toBe(1);
    expect(wastingCursesOn(w.actor)).toHaveLength(1);
  });
  it("a critical failure is a failure too", async () => {
    const w = world({ drainedNow: 1, outcome: "criticalFailure", live });
    await onRest(w.actor, w.deps);
    expect(w.actor.conditionMap.drained).toBe(3);
  });
  it("Drained 1 before the rest (the system removed it): the curse is still rolled and a failure makes it Drained 2", async () => {
    const w = world({ drainedNow: 0, recovered: true, live });
    await onRest(w.actor, w.deps);
    expect(w.deps.rollSave).toHaveBeenCalledTimes(1);
    expect(w.actor.conditionMap.drained).toBe(2);
    expect(wastingCursesOn(w.actor)).toHaveLength(1);
  });
  it("a success leaves the rest's own recovery: Drained stays lowered; when it reached 0 the curse ends", async () => {
    const still = world({ drainedNow: 1, outcome: "success", live });
    await onRest(still.actor, still.deps);
    expect(still.deps.setCondition).not.toHaveBeenCalled();
    expect(wastingCursesOn(still.actor)).toHaveLength(1);
    const gone = world({ drainedNow: 0, recovered: true, outcome: "criticalSuccess", live });
    await onRest(gone.actor, gone.deps);
    expect(wastingCursesOn(gone.actor)).toHaveLength(0);
    expect(gone.actor.conditionMap.drained).toBeUndefined();
  });
  it("a failure that would reach Drained 5 kills the creature", async () => {
    const w = world({ drainedNow: 3, live }); // Drained 4 before the rest; a failure would make it 5
    await onRest(w.actor, w.deps);
    expect(w.deps.kill).toHaveBeenCalledWith(w.actor);
    expect(w.deps.setCondition).not.toHaveBeenCalled();
    const ok = world({ drainedNow: 2, live }); // Drained 3 before; a failure makes it 4
    await onRest(ok.actor, ok.deps);
    expect(ok.actor.conditionMap.drained).toBe(4);
    expect(ok.deps.kill).not.toHaveBeenCalled();
  });
  it("a player character's save is a GM whisper with the numbers; nothing is rolled or changed", async () => {
    const w = world({ drainedNow: 1, player: true, live });
    const res = await onRest(w.actor, w.deps);
    expect(w.deps.rollSave).not.toHaveBeenCalled();
    expect(w.deps.setCondition).not.toHaveBeenCalled();
    expect(w.deps.whisper).toHaveBeenCalledTimes(1);
    const text = w.deps.whisper.mock.calls[0][0];
    expect(text).toMatch(/Aria/);
    expect(text).toMatch(/Fortitude DC 26/);
    expect(text).toMatch(/Drained 3/); // the value to set on a failure
    expect(res.whispered).toBe(1);
  });
  it("only the active GM acts; an actor with no curse is untouched; a stale curse (no Drained, not just recovered) ends without a roll", async () => {
    const notGm = world({ live });
    notGm.deps.isActiveGm = () => false;
    expect(await onRest(notGm.actor, notGm.deps)).toMatchObject({ rolled: 0 });
    expect(notGm.deps.rollSave).not.toHaveBeenCalled();
    const none = world({ effects: [], live });
    await onRest(none.actor, none.deps);
    expect(none.deps.rollSave).not.toHaveBeenCalled();
    const stale = world({ drainedNow: 0, live });
    await onRest(stale.actor, stale.deps);
    expect(stale.deps.rollSave).not.toHaveBeenCalled();
    expect(wastingCursesOn(stale.actor)).toHaveLength(0);
  });
  it("a recovery marked longer ago than the rest window does not count as this rest", async () => {
    const w = world({ drainedNow: 0, live });
    noteDrainedRecovery(w.actor, { now: () => 1_000_000 - RECENT_MS - 1 });
    await onRest(w.actor, w.deps);
    expect(w.deps.rollSave).not.toHaveBeenCalled();
  });
  it("two curses roll twice; the first failure restores the system's point, the second adds only 1", async () => {
    const w = world({ drainedNow: 1, effects: [effect(), wastingCurseEffect({ source: { actorId: "b2", tokenId: "t-b2", name: "Other" }, dc: 26 })], live });
    const res = await onRest(w.actor, w.deps);
    expect(res.rolled).toBe(2);
    expect(w.actor.conditionMap.drained).toBe(4);
  });
  it("no save rolled (null) leaves everything and whispers", async () => {
    const w = world({ drainedNow: 1, live });
    w.deps.rollSave = vi.fn(async () => null);
    await onRest(w.actor, w.deps);
    expect(w.deps.setCondition).not.toHaveBeenCalled();
    expect(w.deps.whisper).toHaveBeenCalled();
  });
  it("a throwing step never throws out of the hook", async () => {
    const w = world({ drainedNow: 1, live });
    w.deps.setCondition = vi.fn(async () => { throw new Error("no"); });
    await expect(onRest(w.actor, w.deps)).resolves.toBeTruthy();
    await expect(onRest(null, w.deps)).resolves.toMatchObject({ rolled: 0 });
  });
});

describe("curse endings", () => {
  const condItem = (actor, slug) => ({ type: "condition", slug, system: { slug }, actor, parent: actor });
  it("the Death Grip curse ends when Doomed is removed (reduced to 0)", async () => {
    const actor = makeActor({ id: "a", type: "character" });
    actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u", tokenId: "t-u", name: "U" }, halves: ["healing", "vitality"], dc: 30 })]);
    const deps = { isActiveGm: () => true, now: () => 5 };
    expect(await onConditionDeleted(condItem(actor, "frightened"), deps)).toEqual({ ended: 0 });
    expect(deathGripCursesOn(actor)).toHaveLength(1);
    expect(await onConditionDeleted(condItem(actor, "doomed"), deps)).toEqual({ ended: 1 });
    expect(deathGripCursesOn(actor)).toHaveLength(0);
  });
  it("a creature that is still Doomed (a second doomed condition source) keeps the curse", async () => {
    const actor = makeActor({ id: "a", type: "character", conditions: { doomed: 1 } });
    actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u", tokenId: "t-u", name: "U" }, halves: ["vitality"], dc: 40 })]);
    expect(await onConditionDeleted(condItem(actor, "doomed"), { isActiveGm: () => true })).toEqual({ ended: 0 });
    expect(deathGripCursesOn(actor)).toHaveLength(1);
  });
  it("Drained removed marks a recovery for the rest hook instead of ending the wasting curse", async () => {
    const actor = makeActor({ id: "a", type: "character" });
    actor.createEmbeddedDocuments("Item", [effect()]);
    const deps = { isActiveGm: () => true, now: () => 1_000_000, rollSave: vi.fn(async () => ({ outcome: "failure" })), setCondition: vi.fn(async (a, s, v) => { a.conditionMap[s] = v; }), kill: vi.fn(), whisper: vi.fn() };
    await onConditionDeleted(condItem(actor, "drained"), deps);
    expect(wastingCursesOn(actor)).toHaveLength(1);
    await onRest(actor, deps);
    expect(actor.conditionMap.drained).toBe(2);
  });
  it("only the active GM ends curses", async () => {
    const actor = makeActor({ id: "a", type: "character" });
    actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u", tokenId: "t-u", name: "U" }, halves: ["vitality"], dc: 40 })]);
    expect(await onConditionDeleted(condItem(actor, "doomed"), { isActiveGm: () => false })).toEqual({ ended: 0 });
    expect(deathGripCursesOn(actor)).toHaveLength(1);
  });
  it("the baykok's temporary HP end with the 1-hour effect: the granted temporary HP go (at most the granted amount), larger ones stay", async () => {
    const fx = (hp) => { const bay = makeActor({ id: "bay", hp: { value: 50, max: 50, temp: hp } }); return { bay, effect: { flags: { [MODULE_ID]: wastingTempHpEffect({ source: src, amount: 20, seconds: 3600 }).flags[MODULE_ID] }, actor: bay, parent: bay } }; };
    const a = fx(12);
    expect(await onTempHpEffectDeleted(a.effect, { isActiveGm: () => true })).toEqual({ cleared: true });
    expect(a.bay.system.attributes.hp.temp).toBe(0);
    const b = fx(30);
    expect(await onTempHpEffectDeleted(b.effect, { isActiveGm: () => true })).toEqual({ cleared: false });
    expect(b.bay.system.attributes.hp.temp).toBe(30);
    expect(await onTempHpEffectDeleted({ flags: {}, actor: a.bay }, { isActiveGm: () => true })).toEqual({ cleared: false });
    expect(await onTempHpEffectDeleted(a.effect, { isActiveGm: () => false })).toEqual({ cleared: false });
  });
  it("a creature carrying the Death Grip curse that is made Dead gets a GM note about rising as an unrisen", async () => {
    const actor = makeActor({ id: "a", name: "Aria", type: "character" });
    actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u", tokenId: "t-u", name: "Unrisen" }, halves: ["healing", "vitality"], dc: 30 })]);
    const whisper = vi.fn();
    expect(await onDeathNote(condItem(actor, "dead"), { isActiveGm: () => true, whisper })).toEqual({ noted: true });
    expect(whisper.mock.calls[0][0]).toMatch(/Aria.*unrisen/is);
    expect(await onDeathNote(condItem(actor, "frightened"), { isActiveGm: () => true, whisper })).toEqual({ noted: false });
    expect(await onDeathNote(condItem(makeActor({ id: "b" }), "dead"), { isActiveGm: () => true, whisper })).toEqual({ noted: false });
    expect(whisper).toHaveBeenCalledTimes(1);
  });
});

describe("registerCurseHooks", () => {
  it("registers deleteItem, createItem and pf2e.restForTheNight, each calling its handler", async () => {
    const handlers = {};
    const hooks = { on: vi.fn((name, fn) => { (handlers[name] ??= []).push(fn); return 1; }) };
    registerCurseHooks(hooks, { isActiveGm: () => true, whisper: vi.fn(), rollSave: vi.fn(async () => ({ outcome: "success" })), setCondition: vi.fn(), kill: vi.fn(), now: () => 1 });
    expect(Object.keys(handlers).sort()).toEqual(["createItem", "deleteItem", "pf2e.restForTheNight"]);
    const actor = makeActor({ id: "a", type: "character" });
    actor.createEmbeddedDocuments("Item", [deathGripEffect({ source: { actorId: "u", tokenId: "t-u", name: "U" }, halves: ["vitality"], dc: 40 })]);
    for (const fn of handlers.deleteItem) await fn({ type: "condition", slug: "doomed", actor, parent: actor });
    expect(deathGripCursesOn(actor)).toHaveLength(0);
    const rested = makeActor({ id: "r", type: "character", conditions: { drained: 1 } });
    rested.createEmbeddedDocuments("Item", [effect()]);
    const roll = vi.fn(async () => ({ outcome: "success" }));
    const h2 = {}; registerCurseHooks({ on: (n, f) => { (h2[n] ??= []).push(f); } }, { isActiveGm: () => true, whisper: vi.fn(), rollSave: roll, setCondition: vi.fn(), kill: vi.fn(), now: () => 1 });
    for (const fn of h2["pf2e.restForTheNight"]) await fn(rested);
    expect(roll).toHaveBeenCalledTimes(1);
  });
  it("a throwing handler never propagates (the hooks run inside the system's own calls)", async () => {
    const h = {}; registerCurseHooks({ on: (n, f) => { (h[n] ??= []).push(f); } }, { isActiveGm: () => { throw new Error("x"); } });
    for (const fns of Object.values(h)) for (const fn of fns) await expect(Promise.resolve(fn({ type: "condition", slug: "dead", actor: makeActor({ id: "z" }) }))).resolves.not.toThrow();
  });
});
