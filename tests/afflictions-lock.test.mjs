import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, applyExposure, enterStage, endAffliction, findAfflictions, MODULE_ID } from "../scripts/afflictions.mjs";
import { isConditionLocked, handlePreDeleteItem, handlePreUpdateItem, lockMarkerOf } from "../scripts/unveil-secret.mjs";

// #3247: Flea Fever's "Drain from flea fever can't be reduced or recovered from naturally until the disease is cured".
// From pf2e source, not live (pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs; the ops-verifier does the live check):
//  - restForTheNight() runs on the clicking client and calls actor.decreaseCondition("drained");
//  - decreaseCondition -> ConditionManager.updateConditionValue(id, actor, value-1): value 0 => item.delete()
//    (preDeleteItem, a non-GM is cancelled), otherwise item.update({ "system.value.value": n }) (preUpdateItem, the
//    FLAT key, which shouldBlockConditionChange reads);
//  so the existing #1663 lock (unveil-secret.mjs) covers Rest for the Night with no new code. A GM-client rest
//  deletes without being blocked (the delete lock exempts the GM), the same as every other lock.
// #1666: Black Apoxia's "can't recover from the fatigued condition until the disease is cured", through
// the real stage entry and #1663's generalized lock.
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const users = (isGM) => ({ get: () => ({ isGM }) });

function fakeEffect(data) {
  const e = {
    id: `e${Math.random().toString(36).slice(2, 8)}`, name: data.name, type: "effect", flags: structuredClone(data.flags ?? {}), system: structuredClone(data.system ?? {}),
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") e.name = v;
        else if (k.startsWith("flags.")) { const [, mod, key] = k.split("."); e.flags[mod] ??= {}; e.flags[mod][key] = structuredClone(v); }
        else if (k === "system.description.value") e.system.description = { value: v };
      }
    }),
  };
  return e;
}
function setup(degree = "criticalFailure") {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities: [] } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map(fakeEffect); actor.items.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }),
  };
  const target = { name: "Victim", actor, token: { id: "t1" } };
  const deps = {
    table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => degree),
    applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"),
  };
  const ctx = { combatant: { name: "Kurobozu", token: { id: "src" }, actor: { items: [] } }, item: { name: "Steal Breath" }, target, afflictions: deps };
  return { actor, target, deps, ctx };
}
const expose = (name = "black apoxia") => ({ kind: "expose", affliction: name, source: "sourceItem", saveOnExposure: true });
const marker = (actor) => findAfflictions(actor)[0];
const fatigued = (actor) => ({ type: "condition", slug: "fatigued", system: { value: { value: null } }, parent: actor, actor });

describe("Black Apoxia locks Fatigued (#1666)", () => {
  it("stage 2 and 3 lock Fatigued: a non-GM deletion is cancelled, a GM's is not", async () => {
    const { actor, target, deps, ctx } = setup();
    await applyExposure(ctx, expose()); // critical failure: stage 2
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2);
    expect(isConditionLocked(actor, "fatigued")).toBe(true);
    expect(lockMarkerOf(actor, "fatigued")).toBe(marker(actor));
    expect(handlePreDeleteItem(fatigued(actor), {}, "player", { users: users(false) })).toBe(false);
    expect(handlePreDeleteItem(fatigued(actor), {}, "gm", { users: users(true) })).toBeUndefined();
    await enterStage(target, marker(actor), 3, deps);
    expect(isConditionLocked(actor, "fatigued")).toBe(true);
    expect(handlePreDeleteItem(fatigued(actor), {}, "player", { users: users(false) })).toBe(false);
  });
  it("only Fatigued is locked: Drained is not, and neither does the update handler touch a valueless Fatigued", async () => {
    const { actor, ctx } = setup();
    await applyExposure(ctx, expose());
    expect(isConditionLocked(actor, "drained")).toBe(false);
    const drained = { type: "condition", slug: "drained", system: { value: { value: 2 } }, parent: actor, actor };
    expect(handlePreDeleteItem(drained, {}, "player", { users: users(false) })).toBeUndefined();
    expect(handlePreUpdateItem(fatigued(actor), { "system.value.value": null })).toBeUndefined();
  });
  it("stage 1, a pending marker and an unrelated affliction do not lock Fatigued", async () => {
    const stage1 = setup("failure");
    await applyExposure(stage1.ctx, expose()); // a plain failure: stage 1
    expect(marker(stage1.actor).flags[MODULE_ID].affliction.stage).toBe(1);
    expect(isConditionLocked(stage1.actor, "fatigued")).toBe(false);

    const pending = setup();
    pending.deps.rollSave.mockResolvedValue(null); // the save is unanswered: the marker stays pending
    await applyExposure(pending.ctx, expose());
    expect(marker(pending.actor).flags[MODULE_ID].affliction.pending).toBe(true);
    expect(isConditionLocked(pending.actor, "fatigued")).toBe(false);

    const other = setup("criticalFailure");
    await applyExposure(other.ctx, expose("jungle drake venom"));
    expect(marker(other.actor)).toBeTruthy();
    expect(isConditionLocked(other.actor, "fatigued")).toBe(false);
  });
  it("stage 4 and a step back to stage 1 end the lock", async () => {
    const { actor, target, deps, ctx } = setup();
    await applyExposure(ctx, expose());
    await enterStage(target, marker(actor), 1, deps);
    expect(marker(actor).flags[MODULE_ID].affliction.lockedCondition).toBeUndefined();
    expect(isConditionLocked(actor, "fatigued")).toBe(false);
    await enterStage(target, marker(actor), 2, deps);
    expect(isConditionLocked(actor, "fatigued")).toBe(true);
    await enterStage(target, marker(actor), 4, deps);
    expect(isConditionLocked(actor, "fatigued")).toBe(false);
  });
  it("a cure ends the lock: with the marker deleted, a non-GM can remove Fatigued", async () => {
    const { actor, target, deps, ctx } = setup();
    await applyExposure(ctx, expose());
    expect(handlePreDeleteItem(fatigued(actor), {}, "player", { users: users(false) })).toBe(false);
    await endAffliction(target, marker(actor), deps);
    expect(findAfflictions(actor)).toEqual([]);
    expect(isConditionLocked(actor, "fatigued")).toBe(false);
    expect(handlePreDeleteItem(fatigued(actor), {}, "player", { users: users(false) })).toBeUndefined();
  });
  it("the module's own stage changes are never blocked by the lock (they run as the GM)", async () => {
    const { actor, target, deps, ctx } = setup();
    await applyExposure(ctx, expose());
    // Each stage entry removes the previous conditions through deps.removeCondition; the lock handlers never see the GM.
    await expect(enterStage(target, marker(actor), 3, deps)).resolves.toBeDefined();
    await expect(enterStage(target, marker(actor), 4, deps)).resolves.toBeDefined();
    expect(handlePreDeleteItem(fatigued(actor), {}, "gm", { users: users(true) })).toBeUndefined();
  });
  it("Frightened, Unveil Secret and Flash Web locks are unaffected", () => {
    const actor = { itemTypes: { effect: [{ id: "u", type: "effect", flags: { [MODULE_ID]: { unveilSecret: { lockedCondition: "frightened" } } } }] } };
    expect(isConditionLocked(actor, "frightened")).toBe(true);
    expect(isConditionLocked(actor, "fatigued")).toBe(false);
  });
});

describe("Flea Fever locks Drained (#3247)", () => {
  const fever = () => expose("flea fever");
  // live shape (pf2e source): a condition item with a numeric system.value.value, updated through the flat key.
  const drained = (actor, value) => ({ type: "condition", slug: "drained", system: { value: { value } }, parent: actor, actor });
  const sickened = (actor) => ({ type: "condition", slug: "sickened", system: { value: { value: 1 } }, parent: actor, actor });
  it("every stage's marker carries lockedCondition drained, through the real stage entry (stages 1-4)", async () => {
    const { actor, target, deps, ctx } = setup("failure");
    await applyExposure(ctx, fever());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(1);
    for (const stage of [1, 2, 3, 4]) {
      await enterStage(target, marker(actor), stage, deps);
      expect(marker(actor).flags[MODULE_ID].affliction.lockedCondition, `stage ${stage}`).toBe("drained");
      expect(isConditionLocked(actor, "drained")).toBe(true);
    }
  });
  it("a stage 2 marker (critical failure) locks Drained only, not Sickened", async () => {
    const { actor, ctx } = setup("criticalFailure");
    await applyExposure(ctx, fever());
    expect(marker(actor).flags[MODULE_ID].affliction.stage).toBe(2);
    expect(marker(actor).flags[MODULE_ID].affliction.lockedCondition).toBe("drained");
    expect(isConditionLocked(actor, "drained")).toBe(true);
    expect(isConditionLocked(actor, "sickened")).toBe(false);
    expect(handlePreDeleteItem(sickened(actor), {}, "player", { users: users(false) })).toBeUndefined();
  });
  it("Rest for the Night from a player client: lowering Drained (flat key) and removing Drained 1 are both cancelled", async () => {
    const { actor, ctx } = setup("criticalFailure");
    await applyExposure(ctx, fever());
    expect(handlePreUpdateItem(drained(actor, 2), { "system.value.value": 1 })).toBe(false);
    expect(handlePreUpdateItem(drained(actor, 2), { system: { value: { value: 1 } } })).toBe(false);
    expect(handlePreDeleteItem(drained(actor, 1), {}, "player", { users: users(false) })).toBe(false);
    // raising it (a new drain) is still allowed
    expect(handlePreUpdateItem(drained(actor, 2), { "system.value.value": 3 })).toBeUndefined();
  });
  it("once the cure removes the marker the same rest goes through; the GM's own deletions never were blocked", async () => {
    const { actor, target, deps, ctx } = setup("criticalFailure");
    await applyExposure(ctx, fever());
    expect(handlePreDeleteItem(drained(actor, 1), {}, "gm", { users: users(true) })).toBeUndefined();
    await endAffliction(target, marker(actor), deps);
    expect(isConditionLocked(actor, "drained")).toBe(false);
    expect(handlePreUpdateItem(drained(actor, 2), { "system.value.value": 1 })).toBeUndefined();
    expect(handlePreDeleteItem(drained(actor, 1), {}, "player", { users: users(false) })).toBeUndefined();
  });
  it("the affliction's own stage moves run as the GM: stage entry removes the old Drained first, then applies the new", async () => {
    const { actor, target, deps, ctx } = setup("criticalFailure");
    await applyExposure(ctx, fever());
    deps.removeCondition.mockClear();
    await enterStage(target, marker(actor), 3, deps);
    expect(deps.removeCondition.mock.calls.map((c) => c[1])).toContain("drained");
    expect(deps.applyCondition).toHaveBeenLastCalledWith(target, expect.objectContaining({ slug: "sickened" }));
  });
  it("Black Apoxia still locks Fatigued only, and Flea Fever does not lock Fatigued", async () => {
    const { actor, ctx } = setup("criticalFailure");
    await applyExposure(ctx, fever());
    expect(isConditionLocked(actor, "fatigued")).toBe(false);
  });
});
