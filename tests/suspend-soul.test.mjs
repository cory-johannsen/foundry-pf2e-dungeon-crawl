import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  SUSPEND_FLAG, SUSPEND_SOUL_FAMILY, SUSPEND_REVERT, suspendSoulEffect, suspensionsOn, isDying, suspendSoulEntries, executeSuspendSoul, stashSuspendHp, handleSuspendRevert,
  guardSuspendedItem, suspendedHealing, installSuspendHealingWrapper, sweepSuspensions, registerSuspendHooks, setSuspendBrandTable, validateSuspendBrandTable,
} from "../scripts/suspend-soul.mjs";
import { IGNORED_RISE_OPTIONS } from "../scripts/until-healed.mjs";
import { actorOf, combatOf, foundryUpdate, liveItem, makeHooks, packItem, pack, MODULE } from "./helpers/suspend-brand-world.mjs";
import { readFileSync } from "node:fs";

// #2766 Task 1: Suspend Soul on the REAL pf2e 8.7.2 Quintessivore item, with plain and live-shaped actors (items Array vs Collection, traits Set,
// the dying value as a condition item behind attributes.dying.value).
const table = validateSuspendBrandTable(JSON.parse(readFileSync(new URL("../data/npc-suspend-brand.json", import.meta.url), "utf8"))).entries;
const NOW = 5000;
const src = (id = "q") => ({ actorId: id, tokenId: `tok-${id}`, name: "Quintessivore" });
const frozen = (over = {}) => suspendSoulEffect({ source: src(), hp: 0, dying: 2, now: NOW, entry: table.find((e) => e.ability === "suspendSoul"), ...over });

beforeEach(() => {
  setSuspendBrandTable(table);
  globalThis.game = { time: { worldTime: NOW }, users: { activeGM: { isSelf: true } } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { setSuspendBrandTable(null); vi.restoreAllMocks(); delete globalThis.game; });

describe("suspendSoulEffect", () => {
  it("freezes the HP and dying value for 10 minutes of world time and is not combat-scoped", () => {
    const e = frozen();
    expect(e.name).toBe("Suspend Soul");
    expect(e.system.duration).toMatchObject({ value: 10, unit: "minutes", expiry: null });
    expect(e.flags[MODULE][SUSPEND_FLAG]).toEqual({ sourceActorId: "q", sourceTokenId: "tok-q", frozenHp: 0, frozenDying: 2, expiresAtWorldTime: NOW + 600, saveDc: 29 });
    expect(e.flags[MODULE].endsWithCombat).toBeUndefined();
    expect(e.flags[MODULE].agentSelfEffect).toBeUndefined();
  });
});

describe("the dying value and the suspension reads", () => {
  it.each([false, true])("isDying reads the live derived value (live shape %s) and the condition item when the derived value is absent", (live) => {
    expect(isDying(actorOf("a", { dying: 2, live }))).toBe(true);
    expect(isDying(actorOf("a", { dying: 0, live }))).toBe(false);
    const noAttr = actorOf("b", { dying: 1, live });
    delete noAttr.attributes.dying; delete noAttr.system.attributes.dying;
    expect(isDying(noAttr)).toBe(true);
    expect(isDying(null)).toBe(false);
  });
  it("suspensionsOn ignores an effect whose stamp has passed and a missing actor", () => {
    const a = actorOf("a", { dying: 1, effects: [frozen()] });
    expect(suspensionsOn(a, NOW + 599)).toHaveLength(1);
    expect(suspensionsOn(a, NOW + 600)).toHaveLength(0);
    expect(suspensionsOn(null, NOW)).toEqual([]);
  });
});

describe.runIf(pack.ok)("the offer (real Quintessivore Suspend Soul)", () => {
  const real = () => liveItem(packItem("Quintessivore", "Suspend Soul"));
  const world = ({ squares = 3, dying = 2, live = false, effects = [], remaining = 3, mutate } = {}) => {
    const item = real();
    if (mutate) mutate(item);
    const q = actorOf("q", { name: "Quintessivore", items: [item], live });
    const t = actorOf("t", { type: "character", hp: 0, dying, effects, live });
    const w = combatOf([{ id: "q", square: 0, actor: q }, { id: "t", square: squares, actor: t, disposition: 1 }]);
    return { item, q, t, ...w, remaining };
  };
  const offer = (w) => suspendSoulEntries(w.combat, w.who("q"), w.item, w.remaining, {});
  it.each([false, true])("offers a dying creature 15 feet away, once per target, naming the save and the 10 minutes (live shape %s)", async (live) => {
    const w = world({ live });
    const [e, ...rest] = await offer(w);
    expect(rest).toEqual([]);
    expect(e).toMatchObject({ family: SUSPEND_SOUL_FAMILY, cost: 1, targetId: "t", affectedIds: ["t"], itemId: w.item.id });
    expect(e.summary).toMatch(/Will DC 29/);
    expect(e.summary).toMatch(/10 minutes/);
  });
  it("is not offered beyond 15 feet, to a creature that is not dying, one already suspended, or itself", async () => {
    expect(await offer(world({ squares: 4 }))).toEqual([]);
    expect(await offer(world({ dying: 0 }))).toEqual([]);
    expect(await offer(world({ effects: [frozen()] }))).toEqual([]);
  });
  it("is [] with no action left, null for another item or a drifted text or another holder (the caller then parses as usual)", async () => {
    expect(await offer(world({ remaining: 0 }))).toEqual([]);
    const w = world({ mutate: (i) => { i.system.description.value = i.system.description.value.replace("dc:29", "dc:30"); } });
    expect(await offer(w)).toBeNull();
    const other = world();
    other.q.name = "Vampire";
    expect(await offer(other)).toBeNull();
    const w2 = world();
    expect(await suspendSoulEntries(w2.combat, w2.who("q"), { ...w2.item, name: "Blade-Leg" }, 3, {})).toBeNull();
  });
});

describe.runIf(pack.ok)("executeSuspendSoul", () => {
  const real = () => liveItem(packItem("Quintessivore", "Suspend Soul"));
  const world = (extra = {}) => {
    const item = real();
    const q = actorOf("q", { name: "Quintessivore", items: [item] });
    const t = actorOf("t", { type: "character", hp: 0, dying: 3 });
    const t2 = actorOf("t2", { type: "character", hp: 0, dying: 1 });
    return { item, q, t, t2, ...combatOf([{ id: "q", square: 0, actor: q }, { id: "t", square: 2, actor: t }, { id: "t2", square: 3, actor: t2 }]), ...extra };
  };
  const cand = (w, id = "t") => ({ family: SUSPEND_SOUL_FAMILY, itemId: w.item.id, cost: 1, targetId: id });
  const run = (w, outcome, id = "t") => executeSuspendSoul(w.combat, w.who("q"), cand(w, id), w.item, { rollSave: vi.fn(async () => outcome), worldTime: () => NOW });

  it.each(["failure", "criticalFailure"])("a %s on the Will save puts the frozen HP and dying value on the target for 10 minutes", async (outcome) => {
    const w = world();
    const r = await run(w, outcome);
    expect(r.performed).toBe(true);
    const [fx] = suspensionsOn(w.t, NOW);
    expect(fx.flags[MODULE][SUSPEND_FLAG]).toMatchObject({ sourceActorId: "q", frozenHp: 0, frozenDying: 3, expiresAtWorldTime: NOW + 600 });
    expect(r.text).toMatch(/Will DC 29/);
    expect(w.item.toMessage).toHaveBeenCalled();
  });
  it.each(["success", "criticalSuccess"])("a %s avoids the effect (the text has no degree table)", async (outcome) => {
    const w = world();
    const r = await run(w, outcome);
    expect(r.performed).toBe(true);
    expect(suspensionsOn(w.t, NOW)).toEqual([]);
    expect(r.text).toMatch(/avoid/i);
  });
  it("using it again ends the earlier effect from the same quintessivore, on whichever creature carries it", async () => {
    const w = world();
    await run(w, "failure", "t");
    expect(suspensionsOn(w.t, NOW)).toHaveLength(1);
    await run(w, "failure", "t2");
    expect(suspensionsOn(w.t, NOW)).toEqual([]);
    expect(suspensionsOn(w.t2, NOW)).toHaveLength(1);
  });
  it("another quintessivore's effect is not ended", async () => {
    const w = world();
    w.t.addEffect(frozen({ source: src("other") }));
    await run(w, "failure", "t2");
    expect(suspensionsOn(w.t, NOW)).toHaveLength(1);
  });
  it("re-checks live: a target that is no longer dying, out of range or already suspended is not touched; nothing is spent", async () => {
    const w = world();
    w.t.attributes.dying.value = 0; w.t.system.attributes.dying.value = 0; w.t.dyingItem().system.value.value = 0;
    expect((await run(w, "failure")).performed).toBe(false);
    const far = world();
    far.who("t").token.x = 900;
    expect((await run(far, "failure")).performed).toBe(false);
    const twice = world();
    twice.t.addEffect(frozen());
    expect((await run(twice, "failure")).performed).toBe(false);
    expect(twice.item.toMessage).not.toHaveBeenCalled();
  });
  it("no save result: the action is spent and the GM is told to resolve it", async () => {
    const w = world();
    const r = await run(w, null);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/resolve/i);
    expect(suspensionsOn(w.t, NOW)).toEqual([]);
  });
  it("a throwing save is a GM note, never a throw", async () => {
    const w = world();
    const r = await executeSuspendSoul(w.combat, w.who("q"), cand(w), w.item, { rollSave: async () => { throw new Error("boom"); }, worldTime: () => NOW });
    expect(r.gmNote).toMatch(/boom|resolve/i);
  });
});

describe("the HP guard (preUpdateActor strips, updateActor backstops)", () => {
  const setup = ({ gm = true, live = false } = {}) => {
    const hooks = makeHooks();
    registerSuspendHooks(hooks, { isActiveGm: () => gm });
    const target = actorOf("t", { type: "character", hp: 0, dying: 2, effects: [frozen()], live });
    return { hooks, target };
  };
  it.each([false, true])("damage, healing and a rest do not change the HP value while the effect is on (live shape %s)", async (live) => {
    const { hooks, target } = setup({ live });
    await foundryUpdate(hooks, target, { system: { attributes: { hp: { value: 0 } } } }, { damageTaken: 9 });
    await foundryUpdate(hooks, target, { system: { attributes: { hp: { value: 12 } } } }, { damageTaken: -12 });
    await foundryUpdate(hooks, target, { "system.attributes.hp.value": 30 }, {});
    expect(target.system.attributes.hp.value).toBe(0);
  });
  it("temp HP and other fields are not touched; the stripped diff keeps them", async () => {
    const { hooks, target } = setup();
    const changes = { system: { attributes: { hp: { value: 3, temp: 4 } }, details: { x: 1 } } };
    await foundryUpdate(hooks, target, changes, {});
    expect(changes.system.attributes.hp).toEqual({ temp: 4 });
    expect(changes.system.details).toEqual({ x: 1 });
  });
  it("handles a v14 ForcedDeletion operator object (truthy, not a number) at the hp or dying key", async () => {
    const { hooks, target } = setup();
    const op = { __forcedDeletion: true };
    const changes = { system: { attributes: { hp: { value: op }, dying: { value: op } } } };
    await foundryUpdate(hooks, target, changes, {});
    expect(changes.system.attributes.hp.value).toBeUndefined();
    expect(changes.system.attributes.dying.value).toBeUndefined();
  });
  it("an actor without the effect (or with an expired one) is untouched", async () => {
    const hooks = makeHooks();
    registerSuspendHooks(hooks, { isActiveGm: () => true });
    const plain = actorOf("p", { hp: 10 });
    await foundryUpdate(hooks, plain, { system: { attributes: { hp: { value: 4 } } } }, { damageTaken: 6 });
    expect(plain.system.attributes.hp.value).toBe(4);
    const expired = actorOf("e", { hp: 0, effects: [frozen({ now: NOW - 700 })] });
    await foundryUpdate(hooks, expired, { system: { attributes: { hp: { value: 7 } } } }, {});
    expect(expired.system.attributes.hp.value).toBe(7);
  });
  it("the backstop puts the frozen HP back when a write got through, once, with its own marker, and only on the active GM", async () => {
    const { target } = setup();
    const options = {};
    stashSuspendHp(target, { system: { attributes: { hp: { value: 5 } } } }, options);
    target.system.attributes.hp.value = 5; target.attributes.hp.value = 5; // a write that bypassed the strip
    const r = await handleSuspendRevert({ actor: target, changes: { system: { attributes: { hp: { value: 5 } } } }, options, deps: { isActiveGm: () => true } });
    expect(r.reverted).toBe(true);
    expect(target.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 0 }, { [SUSPEND_REVERT]: true });
    const again = await handleSuspendRevert({ actor: target, changes: {}, options: { [SUSPEND_REVERT]: true }, deps: { isActiveGm: () => true } });
    expect(again.reverted).toBe(false);
    const player = setup({ gm: false });
    player.target.system.attributes.hp.value = 5;
    expect((await handleSuspendRevert({ actor: player.target, changes: { system: { attributes: { hp: { value: 5 } } } }, options: {}, deps: { isActiveGm: () => false } })).reverted).toBe(false);
  });
  it("the revert marker is one the Drained-until-healed guard ignores (a revert up is not healing)", () => {
    expect(IGNORED_RISE_OPTIONS).toContain(SUSPEND_REVERT);
  });
  it("a throwing step never blocks a normal update", async () => {
    const hooks = makeHooks();
    registerSuspendHooks(hooks, { isActiveGm: () => true });
    const broken = { id: "b", get itemTypes() { throw new Error("x"); }, system: { attributes: { hp: { value: 3 } } } };
    expect(() => stashSuspendHp(broken, { system: { attributes: { hp: { value: 1 } } } }, {})).not.toThrow();
    await expect(handleSuspendRevert({ actor: broken, changes: {}, options: {}, deps: { isActiveGm: () => true } })).resolves.toMatchObject({ reverted: false });
  });
});

describe("the dying value guard (the dying condition item)", () => {
  const frozenTarget = () => actorOf("t", { type: "character", hp: 0, dying: 2, effects: [frozen()] });
  it("cancels an update, a deletion and a creation of the dying condition while suspended", () => {
    const t = frozenTarget();
    const dying = t.dyingItem();
    expect(guardSuspendedItem("update", dying, { system: { value: { value: 3 } } })).toBe(false);
    expect(guardSuspendedItem("update", dying, { "system.value.value": 1 })).toBe(false);
    expect(guardSuspendedItem("delete", dying)).toBe(false);
    expect(guardSuspendedItem("create", { type: "condition", slug: "dying", parent: t })).toBe(false);
  });
  it("lets other conditions, other changes and unsuspended actors through", () => {
    const t = frozenTarget();
    t.addEffect({ type: "effect", name: "x", system: {} });
    expect(guardSuspendedItem("update", t.dyingItem(), { name: "renamed" })).toBeUndefined();
    expect(guardSuspendedItem("delete", { type: "condition", slug: "wounded", parent: t })).toBeUndefined();
    const free = actorOf("f", { dying: 2 });
    expect(guardSuspendedItem("update", free.dyingItem(), { system: { value: { value: 3 } } })).toBeUndefined();
    expect(guardSuspendedItem("delete", { type: "condition", slug: "dying", parent: null })).toBeUndefined();
  });
  it("is registered on the item hooks and works end to end through the bus", () => {
    const hooks = makeHooks();
    registerSuspendHooks(hooks, { isActiveGm: () => true });
    const t = frozenTarget();
    expect(hooks.callSync("preUpdateItem", t.dyingItem(), { system: { value: { value: 4 } } }, {}, "u1")).toBe(false);
    expect(hooks.callSync("preDeleteItem", t.dyingItem(), {}, "u1")).toBe(false);
  });
});

describe("magical healing (suspendedHealing)", () => {
  const frozenTarget = (live = false) => actorOf("t", { type: "character", hp: 0, dying: 2, effects: [frozen()], live });
  const heal = (extra = {}) => ({ damage: -12, token: { id: "tok" }, ...extra });
  const spell = (traits = ["healing", "vitality"], traditions = ["divine"]) => ({ type: "spell", system: { traits: { value: traits, traditions } }, traits: new Set(traits) });
  const deps = (outcome) => ({ rollSave: vi.fn(async () => (outcome === null ? null : { outcome })), whisper: vi.fn(async () => {}) });

  it.each([["a spell with a tradition trait", { item: spell() }], ["a magical item", { item: { type: "consumable", system: { traits: { value: ["magical", "potion", "healing"] } } } }], ["a roll option", { rollOptions: new Set(["item:trait:primal"]) }]])("%s rolls a new Will save (DC 29): a success ends the effect and the heal applies", async (_l, extra) => {
    const t = frozenTarget();
    const d = deps("success");
    const args = heal(extra);
    expect(await suspendedHealing(t, args, d)).toBe(args);
    expect(d.rollSave).toHaveBeenCalledWith(t, 29);
    expect(suspensionsOn(t, NOW)).toEqual([]);
  });
  it.each(["failure", "criticalFailure"])("a %s blocks that healing and keeps the effect; the GM is told", async (outcome) => {
    const t = frozenTarget();
    const d = deps(outcome);
    expect(await suspendedHealing(t, heal({ item: spell() }), d)).toBeNull();
    expect(suspensionsOn(t, NOW)).toHaveLength(1);
    expect(d.whisper).toHaveBeenCalled();
  });
  it("a non-magical heal never rolls a save: the guard holds the HP (it is passed on and the strip blocks it)", async () => {
    const t = frozenTarget();
    const d = deps("success");
    const mundane = { type: "action", system: { traits: { value: ["healing", "manipulate"] } } };
    const args = heal({ item: mundane });
    expect(await suspendedHealing(t, args, d)).toBe(args);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(suspensionsOn(t, NOW)).toHaveLength(1);
  });
  it("a heal whose traits cannot be read (module-driven: no item, no options) never rolls and the GM is told", async () => {
    const t = frozenTarget();
    const d = deps("success");
    const args = heal();
    expect(await suspendedHealing(t, args, d)).toBe(args);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(d.whisper).toHaveBeenCalledWith(expect.stringMatching(/traits could not be read/));
  });
  it("damage, an unsuspended actor, a missing actor and a missing save result leave the arguments alone (a missing result blocks the heal)", async () => {
    const t = frozenTarget();
    const d = deps("success");
    const dmg = { damage: 9, item: spell() };
    expect(await suspendedHealing(t, dmg, d)).toBe(dmg);
    const free = actorOf("f", { dying: 2 });
    const a = heal({ item: spell() });
    expect(await suspendedHealing(free, a, d)).toBe(a);
    expect(await suspendedHealing(null, a, d)).toBe(a);
    expect(d.rollSave).not.toHaveBeenCalled();
    const none = deps(null);
    expect(await suspendedHealing(t, heal({ item: spell() }), none)).toBeNull();
  });
  it("a DamageRoll-shaped negative total is a heal too", async () => {
    const t = frozenTarget();
    const d = deps("failure");
    expect(await suspendedHealing(t, { damage: { total: -5 }, item: spell() }, d)).toBeNull();
  });
  it("an effect that cannot be deleted blocks the heal rather than lifting it", async () => {
    const t = frozenTarget();
    t.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("no permission"); });
    const d = deps("success");
    expect(await suspendedHealing(t, heal({ item: spell() }), d)).toBeNull();
  });
});

describe("installSuspendHealingWrapper", () => {
  const spell = { type: "spell", system: { traits: { value: ["healing"], traditions: ["arcane"] } } };
  it("wraps applyDamage once; a blocked heal never reaches the original and returns the actor; others pass with the original arguments", async () => {
    const original = vi.fn(async function () { return "applied"; });
    const documentClass = { prototype: { applyDamage: original } };
    expect(installSuspendHealingWrapper({ documentClass, whisper: vi.fn(), rollSave: async () => ({ outcome: "failure" }) })).toBe(true);
    expect(installSuspendHealingWrapper({ documentClass, whisper: vi.fn(), rollSave: async () => ({ outcome: "failure" }) })).toBe(true);
    const wrapped = documentClass.prototype.applyDamage;
    expect(wrapped.__pf2edcOriginal).toBe(original);
    const t = actorOf("t", { hp: 0, dying: 2, effects: [frozen()] });
    expect(await wrapped.call(t, { damage: -5, item: spell })).toBe(t);
    expect(original).not.toHaveBeenCalled();
    expect(await wrapped.call(t, { damage: 5 })).toBe("applied");
    const free = actorOf("f", { hp: 3 });
    await wrapped.call(free, { damage: -5, item: spell });
    expect(original).toHaveBeenCalledTimes(2);
  });
  it("a throwing check still calls the original with the original arguments", async () => {
    const original = vi.fn(async () => "ok");
    const documentClass = { prototype: { applyDamage: original } };
    installSuspendHealingWrapper({ documentClass, whisper: vi.fn(), rollSave: async () => { throw new Error("x"); } });
    const t = actorOf("t", { hp: 0, dying: 2, effects: [frozen()] });
    const args = { damage: -5, item: spell };
    await documentClass.prototype.applyDamage.call(t, args);
    expect(original).toHaveBeenCalledWith(args);
  });
  it("returns false without an applyDamage", () => {
    expect(installSuspendHealingWrapper({ documentClass: { prototype: {} } })).toBe(false);
    expect(installSuspendHealingWrapper({ documentClass: undefined })).toBe(false);
  });
});

describe("expiry (sweepSuspensions, the updateWorldTime hook)", () => {
  it("deletes the effect once its stamp is reached, keeps it before, and only runs on the active GM", async () => {
    const a = actorOf("a", { dying: 1, effects: [frozen()] });
    const b = actorOf("b", { dying: 1, effects: [frozen({ now: NOW + 100 })] });
    expect((await sweepSuspensions([a, b], NOW + 599, { isGm: () => true })).removed).toBe(0);
    expect((await sweepSuspensions([a, b], NOW + 600, { isGm: () => false })).removed).toBe(0);
    expect((await sweepSuspensions([a, b, a, null], NOW + 600, { isGm: () => true })).removed).toBe(1);
    expect(suspensionsOn(a, NOW)).toEqual([]);
    expect(b.itemTypes.effect).toHaveLength(1);
  });
  it("the updateWorldTime hook runs it over the provided actors", async () => {
    const hooks = makeHooks();
    const a = actorOf("a", { dying: 1, effects: [frozen()] });
    registerSuspendHooks(hooks, { isActiveGm: () => true, actors: () => [a] });
    await hooks.call("updateWorldTime", NOW + 700);
    expect(a.itemTypes.effect).toHaveLength(0);
  });
});

describe("registerSuspendHooks", () => {
  it("registers the actor pair, the three item guards and the clock", () => {
    const hooks = makeHooks();
    registerSuspendHooks(hooks, {});
    expect(Object.keys(hooks.handlers).sort()).toEqual(["preCreateItem", "preDeleteItem", "preUpdateActor", "preUpdateItem", "updateActor", "updateWorldTime"]);
  });
});

describe("real item text pin (descriptionHash)", () => {
  it.runIf(pack.ok)("the table row pins the real 8.7.2 Suspend Soul text and its numbers", () => {
    const item = packItem("Quintessivore", "Suspend Soul");
    expect(descriptionHash(item.system.description.value)).toBe("0e46ecc0c8bf85");
    const entry = table.find((e) => e.ability === "suspendSoul");
    expect(entry).toMatchObject({ descriptionHash: "0e46ecc0c8bf85", cost: 1, rangeFeet: 15, durationSeconds: 600, save: { type: "will", dc: 29 } });
    expect(item.system.description.value).toContain("within 15 feet");
    expect(item.system.description.value).toContain("for 10 minutes");
    expect(item.system.actions.value).toBe(1);
  });
});
