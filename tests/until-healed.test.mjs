import { describe, it, expect, vi } from "vitest";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { DUEL_REVERT } from "../scripts/fated-duel-guards.mjs";
import {
  MODULE_ID, UNTIL_HEALED_FLAG, HP_BEFORE_OPTION, IGNORED_RISE_OPTIONS, untilHealedEffect, untilHealedOn, applyUntilHealed, stashHp, handleHpRise, registerUntilHealedHooks,
} from "../scripts/until-healed.mjs";

// #2367 Task 1: the module-managed "Drained until healed" effect and its removal on any real HP rise.
const SRC = { actorId: "mosq", tokenId: "tokM", name: "Giant Mosquito" };
const OTHER = { actorId: "mosq", tokenId: "tokN", name: "Giant Mosquito" };

/** The live shape: hp is { value, max, temp }; `items` is a Foundry Collection (iterable of values); `itemTypes.effect` an array. */
class LiveCollection { constructor(items) { this.items = items; } [Symbol.iterator]() { return this.items[Symbol.iterator](); } get size() { return this.items.length; } }
function actorOf({ hp = 20, max = 40, temp = 0, effects = [], items = [] } = {}) {
  const actor = {
    id: "v1", name: "Hero", system: { attributes: { hp: { value: hp, max, temp } } }, itemTypes: { effect: effects }, items: new LiveCollection([...effects, ...items]),
    deleted: [], created: [],
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.deleted.push(...ids); }),
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => { actor.created.push(...srcs); const made = srcs.map((s, i) => ({ id: `new${actor.created.length}${i}`, ...s })); actor.itemTypes.effect.push(...made); return made; }),
  };
  return actor;
}
const effectItem = (id, source = SRC, value = 1) => ({ id, type: "effect", name: "Effect: Drained until healed", flags: { [MODULE_ID]: { [UNTIL_HEALED_FLAG]: { sourceActorId: source.actorId, sourceTokenId: source.tokenId, conditionSlug: "drained", value } } } });
const gm = { isActiveGm: () => true };

describe("untilHealedEffect", () => {
  it("carries the flag, no duration, and a Drained GrantItem with the value", () => {
    const e = untilHealedEffect({ source: SRC, value: 2 });
    expect(e.type).toBe("effect");
    expect(e.name).toBe("Effect: Drained until healed (Giant Mosquito)");
    expect(e.flags[MODULE_ID][UNTIL_HEALED_FLAG]).toEqual({ sourceActorId: "mosq", sourceTokenId: "tokM", conditionSlug: "drained", value: 2 });
    expect(e.system.duration).toEqual({ value: -1, unit: "unlimited", sustained: false, expiry: null });
    expect(e.system.rules).toEqual([{ key: "GrantItem", uuid: conditionItemUuid("drained"), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value: 2 }] }]);
  });
});

describe("applyUntilHealed", () => {
  it("applies once; the same source again is 'present' and writes nothing", async () => {
    const actor = actorOf();
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1 })).toBe("applied");
    expect(actor.created).toHaveLength(1);
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1 })).toBe("present");
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 2 })).toBe("present"); // sets a value, does not raise it
    expect(actor.created).toHaveLength(1);
  });
  it("another source gets its own effect", async () => {
    const actor = actorOf();
    await applyUntilHealed({ actor }, { source: SRC, value: 1 });
    expect(await applyUntilHealed({ actor }, { source: OTHER, value: 1 })).toBe("applied");
    expect(actor.created).toHaveLength(2);
  });
  it("is 'failed' (never throws) when the write rejects or the actor is unreadable", async () => {
    const actor = actorOf();
    actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("nope"); });
    expect(await applyUntilHealed({ actor }, { source: SRC, value: 1 })).toBe("failed");
    expect(await applyUntilHealed({}, { source: SRC, value: 1 })).toBe("failed");
  });
  it("untilHealedOn reads the live collection and filters by source", () => {
    const actor = actorOf({ effects: [effectItem("a"), effectItem("b", OTHER), { id: "c", type: "effect", flags: {} }] });
    expect(untilHealedOn(actor).map((e) => e.id)).toEqual(["a", "b"]);
    expect(untilHealedOn(actor, SRC).map((e) => e.id)).toEqual(["a"]);
    const noTypes = actorOf({ effects: [effectItem("a")] }); delete noTypes.itemTypes;
    expect(untilHealedOn(noTypes).map((e) => e.id)).toEqual(["a"]);
  });
});

describe("stash + handleHpRise (the preUpdateActor / updateActor pair)", () => {
  const rise = async (actor, { before, after, options = {}, deps = gm, stash = true }) => {
    const changes = { system: { attributes: { hp: { value: after } } } };
    if (stash) stashHp(actor, changes, options);
    actor.system.attributes.hp.value = after;
    void before;
    return handleHpRise({ actor, changes, options, deps });
  };
  it("stashes the HP only for an actor carrying the effect and an update that sets HP", () => {
    const o1 = {}; stashHp(actorOf({ hp: 7, effects: [effectItem("a")] }), { system: { attributes: { hp: { value: 9 } } } }, o1);
    expect(o1[HP_BEFORE_OPTION]).toBe(7);
    const o2 = {}; stashHp(actorOf({ hp: 7 }), { system: { attributes: { hp: { value: 9 } } } }, o2);
    expect(o2).toEqual({});
    const o3 = {}; stashHp(actorOf({ hp: 7, effects: [effectItem("a")] }), { system: { attributes: { hp: { temp: 5 } } } }, o3);
    expect(o3).toEqual({});
  });
  it("a rise of 1 HP deletes every untilHealed effect and nothing else", async () => {
    const unflagged = { id: "other", type: "effect", name: "Effect: Something else", flags: { [MODULE_ID]: { agentSelfEffect: true } } };
    const actor = actorOf({ hp: 10, effects: [effectItem("a"), unflagged, effectItem("b", OTHER)], items: [{ id: "plain", type: "condition", slug: "drained", flags: {} }] });
    const res = await rise(actor, { before: 10, after: 11 });
    expect(res).toEqual({ removed: 2 });
    expect(actor.deleted).toEqual(["a", "b"]); // the unflagged effect and the plain Drained condition stay
  });
  it("a temp-HP-only change does not remove", async () => {
    const actor = actorOf({ hp: 10, temp: 0, effects: [effectItem("a")] });
    const changes = { system: { attributes: { hp: { temp: 8 } } } };
    const options = {};
    stashHp(actor, changes, options);
    actor.system.attributes.hp.temp = 8;
    expect(await handleHpRise({ actor, changes, options, deps: gm })).toEqual({ removed: 0 });
    expect(actor.deleted).toEqual([]);
  });
  it("an update that sets HP value but leaves it unchanged or lower removes nothing", async () => {
    for (const after of [10, 4]) {
      const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
      expect(await rise(actor, { before: 10, after })).toEqual({ removed: 0 });
      expect(actor.deleted).toEqual([]);
    }
  });
  it("a rise works from options.damageTaken < 0 when there is no stash", async () => {
    const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
    const res = await rise(actor, { before: 10, after: 15, options: { damageTaken: -5 }, stash: false });
    expect(res).toEqual({ removed: 1 });
  });
  it("damageTaken >= 0 with no stash removes nothing", async () => {
    const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
    expect(await rise(actor, { before: 10, after: 5, options: { damageTaken: 5 }, stash: false })).toEqual({ removed: 0 });
  });
  it("only the active GM acts", async () => {
    const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
    expect(await rise(actor, { before: 10, after: 12, deps: { isActiveGm: () => false } })).toEqual({ removed: 0 });
    expect(actor.deleted).toEqual([]);
  });
  it("the Fated Duel's own HP revert is not healing", async () => {
    expect(IGNORED_RISE_OPTIONS).toContain(DUEL_REVERT);
    const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
    expect(await rise(actor, { before: 10, after: 18, options: { [DUEL_REVERT]: true } })).toEqual({ removed: 0 });
  });
  it("a failing delete is contained: never throws, removed 0", async () => {
    const actor = actorOf({ hp: 10, effects: [effectItem("a")] });
    actor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("denied"); });
    expect(await rise(actor, { before: 10, after: 12 })).toEqual({ removed: 0 });
  });
  it("an actor without the effect does nothing and writes nothing", async () => {
    const actor = actorOf({ hp: 10 });
    expect(await rise(actor, { before: 10, after: 12 })).toEqual({ removed: 0 });
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("registration in module.mjs", () => {
  it("registers the pair once, through safeRegister, at top level like the Fated Duel pair (no socket, so not the #2642 ready-time rule)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/^import \{ registerUntilHealedHooks \} from "\.\/until-healed\.mjs";/m);
    expect(src.match(/^safeRegister\("registerUntilHealedHooks", \(\) => registerUntilHealedHooks\(Hooks\)\);/gm)).toHaveLength(1);
  });
});

describe("registerUntilHealedHooks", () => {
  it("registers one preUpdateActor and one updateActor handler", () => {
    const on = vi.fn();
    registerUntilHealedHooks({ on });
    expect(on.mock.calls.map((c) => c[0]).sort()).toEqual(["preUpdateActor", "updateActor"]);
  });
});
