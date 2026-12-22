import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
vi.mock("../scripts/ongoing-schedule.mjs", async (orig) => ({ ...(await orig()), ongoingEntryLookup: async () => (key) => (key === "luring" ? { attacked: { failure: "free" } } : null) }));
import { notePendingDamager, settlePendingDamager } from "../scripts/pending-damagers.mjs";
import { registerFascinatedDamageHooks, handleDamageEndsFascinated, handleDamageMessageEndsFascinated, damageMessageOrigin, fascinatedCardLine, grantsFascinatedEntry } from "../scripts/fascinated-ends.mjs";

// #3297 Task 2: Fascinated ends when a creature DAMAGES the carrier or an ally. Live capture (v0.134.481): updateActor options carry NO attacker
// ({ damageTaken, finePowder, ... }); a held-AI Strike's damage-taken chat message has appliedDamage and NO origin; the module's own pending-damager
// stamp (pending-damagers.mjs, #2302) is readable synchronously inside the updateActor handler. A PC's card-Apply carries the damage-roll message's
// `flags.pf2e.origin` (pf2e 8.7.2 applyDamage: `origin: n?.getOriginData()`), UNCONFIRMED live.
const COMBAT = "c-3297b";

function mk(id, { fascinated = false, side = "foe", uuid } = {}) {
  const conditions = fascinated ? [{ id: `cond-${id}`, slug: "fascinated" }] : [];
  const actor = {
    id: `act-${id}`, uuid: uuid ?? `Scene.s.Token.t-${id}.Actor.act-${id}`, conditions, effects: [], itemTypes: { effect: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    decreaseCondition: vi.fn(async (slug) => { const i = conditions.findIndex((c) => c.slug === slug); if (i >= 0) conditions.splice(i, 1); }),
  };
  return { id, side, actor, token: { id: `tok-${id}` }, isDefeated: false };
}
function board() {
  const v = mk("v1", { fascinated: true });
  const ally = mk("ally");
  const foe = mk("foe", { side: "pc" });
  const all = [v, ally, foe];
  const combat = { id: COMBAT, combatants: all };
  for (const c of all) c.parent = combat;
  const deps = {
    isActiveGM: () => true,
    combatOf: () => combat,
    combats: () => [combat],
    resolveActor: (uuid) => all.find((c) => c.actor.uuid === uuid)?.actor ?? null,
    alliesOf: (c) => all.filter((o) => o.id !== c.id && o.side === c.side),
    removeFascinated: vi.fn(async (actor) => actor.decreaseCondition("fascinated", { forceRemove: true })),
    endRecord: vi.fn(async () => {}),
    entryByKey: () => null,
  };
  return { v, ally, foe, all, combat, deps };
}
const stamped = [];
const stamp = (target, attacker) => { notePendingDamager(COMBAT, target, attacker); stamped.push([target, attacker]); };
afterEach(() => { for (const [t, a] of stamped.splice(0)) settlePendingDamager(COMBAT, t, a); });
// the REAL captured updateActor options keys (ord 7)
const liveOptions = (damageTaken) => ({ damageTaken, finePowder: undefined, action: "update", documentName: "Actor", modifiedTime: 1, diff: true, recursive: true, render: true, pf2edcHpBefore: 10 });

describe("updateActor seam: module-applied damage (the pending-damager stamp)", () => {
  it("damage from a stamped creature ends the Fascinated victim (real captured option keys)", async () => {
    const b = board(); stamp("v1", "foe");
    const out = await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps);
    expect(out.endedIds).toEqual(["v1"]);
    expect(b.v.actor.getCondition("fascinated")).toBeNull();
  });
  it("damage to an ALLY from a stamped creature ends the Fascinated creature", async () => {
    const b = board(); stamp("ally", "foe");
    const out = await handleDamageEndsFascinated(b.ally.actor, liveOptions(4), b.deps);
    expect(out.endedIds).toEqual(["v1"]);
  });
  it("the stamp is read when the damage lands; a settled stamp (a later, unstamped damage) ends nothing", async () => {
    const b = board(); stamp("v1", "foe");
    settlePendingDamager(COMBAT, "v1", "foe");
    const out = await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps);
    expect(out.endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("no stamp (persistent damage, falling, a hazard, a direct HP edit) ends nothing: left to the GM", async () => {
    const b = board();
    expect((await handleDamageEndsFascinated(b.v.actor, liveOptions(3), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("healing (damageTaken <= 0) and missing/odd options end nothing even with a stamp", async () => {
    const b = board(); stamp("v1", "foe");
    for (const o of [liveOptions(-5), liveOptions(0), {}, undefined, null, { damageTaken: "6" }]) {
      expect((await handleDamageEndsFascinated(b.v.actor, o, b.deps)).endedIds).toEqual([]);
    }
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a non-GM client does nothing", async () => {
    const b = board(); stamp("v1", "foe"); b.deps.isActiveGM = () => false;
    expect((await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("out of combat (no combat for the actor) does nothing", async () => {
    const b = board(); stamp("v1", "foe"); b.deps.combatOf = () => null;
    expect((await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps)).endedIds).toEqual([]);
  });
  it("the Fascinated creature damaging its own ally never ends its own condition", async () => {
    const b = board(); stamp("ally", "v1");
    expect((await handleDamageEndsFascinated(b.ally.actor, liveOptions(4), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("never throws on a throwing dep or a null actor", async () => {
    const b = board(); stamp("v1", "foe"); b.deps.combatOf = () => { throw new Error("boom"); };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps)).resolves.toEqual({ endedIds: [] });
    await expect(handleDamageEndsFascinated(null, liveOptions(6), b.deps)).resolves.toEqual({ endedIds: [] });
    err.mockRestore();
  });
});

const dmgTaken = (victim, over = {}) => ({ flags: { pf2e: { context: { type: "damage-taken" }, appliedDamage: { uuid: victim.actor.uuid, isHealing: false, updates: [{ path: "system.attributes.hp.value", value: 6 }], persistent: [] }, ...over.pf2e } }, ...over.top });

describe("damage-taken chat message seam: a PC's card-Apply (origin carried by pf2e from the damage-roll message)", () => {
  const withOrigin = (b, origin) => dmgTaken(b.v, { pf2e: { origin } });
  it("origin.actor naming a combatant ends the victim's Fascinated", async () => {
    const b = board();
    const out = await handleDamageMessageEndsFascinated(withOrigin(b, { actor: b.foe.actor.uuid, item: "Item.x", type: "weapon" }), b.deps);
    expect(out.endedIds).toEqual(["v1"]);
  });
  it("damage applied to an ally ends the carrier's Fascinated", async () => {
    const b = board();
    const out = await handleDamageMessageEndsFascinated(dmgTaken(b.ally, { pf2e: { origin: { actor: b.foe.actor.uuid } } }), b.deps);
    expect(out.endedIds).toEqual(["v1"]);
  });
  it("the captured held-AI shape (appliedDamage present, NO origin) does nothing", async () => {
    const b = board();
    expect((await handleDamageMessageEndsFascinated(dmgTaken(b.v), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it.each([["false", false], ["null", null], ["empty object", {}], ["actor empty string", { actor: "" }], ["actor a number", { actor: 42 }], ["actor an object", { actor: {} }], ["a string", "x"], ["an array", []]])("origin %s does nothing", async (_n, origin) => {
    const b = board();
    expect((await handleDamageMessageEndsFascinated(withOrigin(b, origin), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("origin.actor that resolves to nothing, or to a creature that is not a combatant, does nothing (left to the GM)", async () => {
    const b = board();
    expect((await handleDamageMessageEndsFascinated(withOrigin(b, { actor: "Actor.gone" }), b.deps)).endedIds).toEqual([]);
    const outsider = { id: "out", uuid: "Actor.out", getCondition: () => null };
    b.deps.resolveActor = (u) => (u === "Actor.out" ? outsider : null);
    expect((await handleDamageMessageEndsFascinated(withOrigin(b, { actor: "Actor.out" }), b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("healing and an absent/odd appliedDamage do nothing", async () => {
    const b = board();
    const o = { actor: b.foe.actor.uuid };
    const heal = dmgTaken(b.v, { pf2e: { origin: o } }); heal.flags.pf2e.appliedDamage.isHealing = true;
    expect((await handleDamageMessageEndsFascinated(heal, b.deps)).endedIds).toEqual([]);
    for (const applied of [null, false, undefined, "x", {}, { uuid: 5 }, { uuid: "Actor.gone" }]) {
      const m = dmgTaken(b.v, { pf2e: { origin: o } }); m.flags.pf2e.appliedDamage = applied;
      expect((await handleDamageMessageEndsFascinated(m, b.deps)).endedIds).toEqual([]);
    }
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a message that is not damage-taken (an attack/damage roll, a malformed message) does nothing and never throws", async () => {
    const b = board();
    for (const m of [null, undefined, {}, { flags: null }, { flags: { pf2e: null } }, { flags: { pf2e: { context: { type: "attack-roll" }, origin: { actor: b.foe.actor.uuid } } } }]) {
      await expect(handleDamageMessageEndsFascinated(m, b.deps)).resolves.toEqual({ endedIds: [] });
    }
  });
  it("a non-GM client does nothing; out of combat does nothing", async () => {
    const b = board(); const m = withOrigin(b, { actor: b.foe.actor.uuid });
    b.deps.isActiveGM = () => false;
    expect((await handleDamageMessageEndsFascinated(m, b.deps)).endedIds).toEqual([]);
    b.deps.isActiveGM = () => true; b.deps.combats = () => [];
    expect((await handleDamageMessageEndsFascinated(m, b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a throwing resolver never throws out of the handler", async () => {
    const b = board(); b.deps.resolveActor = () => { throw new Error("boom"); };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(handleDamageMessageEndsFascinated(withOrigin(b, { actor: b.foe.actor.uuid }), b.deps)).resolves.toEqual({ endedIds: [] });
    err.mockRestore();
  });
});

describe("the stamp is read synchronously (the tracked call settles it as soon as applyDamage returns)", () => {
  it("settling the stamp right after the handler starts (before it is awaited) still ends it", async () => {
    const b = board(); stamp("v1", "foe");
    const p = handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps);
    settlePendingDamager(COMBAT, "v1", "foe");
    expect((await p).endedIds).toEqual(["v1"]);
  });
});

describe("registerFascinatedDamageHooks", () => {
  function hooksOver(b, { gm = true } = {}) {
    const handlers = {}; const once = {};
    const Hooks = { on: (n, f) => { handlers[n] = f; }, once: (n, f) => { once[n] = f; } };
    globalThis.game = { combats: { contents: [b.combat] } };
    globalThis.fromUuidSync = (u) => b.deps.resolveActor(u);
    registerFascinatedDamageHooks(Hooks, { isActiveGM: () => gm, isModuleCombat: () => true, combatantAllies: (_c, c) => b.deps.alliesOf(c) });
    return { handlers, once };
  }
  afterEach(() => { delete globalThis.game; delete globalThis.fromUuidSync; });
  it("registers an updateActor and a createChatMessage handler and primes the table at ready", () => {
    const h = hooksOver(board());
    expect(Object.keys(h.handlers).sort()).toEqual(["createChatMessage", "updateActor"]);
    expect(typeof h.once.ready).toBe("function");
  });
  it("updateActor with a stamp ends it; a non-damage update (no damageTaken) does nothing and costs no lookup", async () => {
    const b = board(); stamp("v1", "foe"); const h = hooksOver(b);
    for (const a of [b.v, b.ally, b.foe]) a.actor.combatant = a;
    expect(await h.handlers.updateActor(b.v.actor, {}, { render: true })).toBeUndefined();
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
    expect((await h.handlers.updateActor(b.v.actor, {}, liveOptions(6))).endedIds).toEqual(["v1"]);
  });
  it("createChatMessage with an origin ends it through fromUuidSync", async () => {
    const b = board(); const h = hooksOver(b);
    expect((await h.handlers.createChatMessage(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }))).endedIds).toEqual(["v1"]);
  });
  it("damage to an ALLY through the hook finds the carrier through the host's combatantAllies", async () => {
    const b = board(); stamp("ally", "foe"); const h = hooksOver(b);
    b.ally.actor.combatant = b.ally;
    expect((await h.handlers.updateActor(b.ally.actor, {}, liveOptions(4))).endedIds).toEqual(["v1"]);
  });
  it("a combat the module does not run (isModuleCombat false) is ignored on both seams", async () => {
    const b = board(); stamp("v1", "foe");
    const handlers = {};
    globalThis.game = { combats: { contents: [b.combat] } }; globalThis.fromUuidSync = (u) => b.deps.resolveActor(u);
    registerFascinatedDamageHooks({ on: (n, f) => { handlers[n] = f; }, once: () => {} }, { isActiveGM: () => true, isModuleCombat: () => false, combatantAllies: (_c, c) => b.deps.alliesOf(c) });
    b.v.actor.combatant = b.v;
    expect((await handlers.updateActor(b.v.actor, {}, liveOptions(6))).endedIds).toEqual([]);
    expect((await handlers.createChatMessage(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }))).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("once primed at ready, a record without its own attacked rule still follows the table's rule for its source's damage", async () => {
    const b = board(); stamp("v1", "foe"); const h = hooksOver(b);
    b.v.actor.combatant = b.v;
    const rec = { key: "luring", sourceCombatantId: "foe", grants: [{ slug: "fascinated" }], grantedItemIds: ["cond-v1"] };
    b.v.actor.effects.push({ id: "e1", flags: { "pf2e-dungeon-crawl": { ongoing: rec } } });
    b.v.actor.itemTypes.effect = b.v.actor.effects;
    b.v.actor.deleteEmbeddedDocuments = vi.fn(async () => { b.v.actor.effects.length = 0; b.v.actor.conditions.length = 0; }); // what the real endOngoingRecord needs of a live actor
    b.combat.getFlag = () => [];
    await h.once.ready();
    expect((await h.handlers.updateActor(b.v.actor, {}, liveOptions(6))).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a non-GM client does nothing on either seam", async () => {
    const b = board(); stamp("v1", "foe"); const h = hooksOver(b, { gm: false });
    b.v.actor.combatant = b.v;
    expect((await h.handlers.updateActor(b.v.actor, {}, liveOptions(6))).endedIds).toEqual([]);
    expect((await h.handlers.createChatMessage(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }))).endedIds).toEqual([]);
  });
});

describe("message seam: the remaining guards each stand alone", () => {
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
  it("a message that is not damage-taken but carries appliedDamage and an origin does nothing", async () => {
    const b = board(); const m = dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }); m.flags.pf2e.context.type = "damage-roll";
    expect((await handleDamageMessageEndsFascinated(m, b.deps)).endedIds).toEqual([]);
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("an origin naming a non-combatant is dropped cleanly (no end, no error)", async () => {
    const b = board(); const err = quiet();
    const outsider = { id: "out", uuid: "Actor.out", getCondition: () => null };
    b.deps.resolveActor = (u) => (u === "Actor.out" ? outsider : b.all.find((c) => c.actor.uuid === u)?.actor ?? null);
    await handleDamageMessageEndsFascinated(dmgTaken(b.v, { pf2e: { origin: { actor: "Actor.out" } } }), b.deps);
    expect(b.deps.removeFascinated).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled(); err.mockRestore();
  });
  it("no origin never asks the resolver for an attacker, even when the resolver would answer anything", async () => {
    const b = board(); b.deps.resolveActor = vi.fn(() => b.foe.actor);
    await handleDamageMessageEndsFascinated(dmgTaken(b.v), b.deps);
    expect(b.deps.resolveActor).not.toHaveBeenCalled();
    expect(b.v.actor.getCondition("fascinated")).toBeTruthy();
  });
  it("a victim actor found by uuid only (a different wrapper object) still resolves to its combatant", async () => {
    const b = board();
    const twin = { uuid: b.v.actor.uuid };
    b.deps.resolveActor = (u) => (u === b.v.actor.uuid ? twin : b.foe.actor);
    const out = await handleDamageMessageEndsFascinated(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }), b.deps);
    expect(out.endedIds).toEqual(["v1"]);
  });
});

describe("damageMessageOrigin", () => {
  it("returns the origin actor uuid only for a string uuid", () => {
    expect(damageMessageOrigin({ flags: { pf2e: { origin: { actor: "Actor.a" } } } })).toBe("Actor.a");
    for (const m of [null, {}, { flags: { pf2e: { origin: false } } }, { flags: { pf2e: { origin: { actor: 3 } } } }, { flags: { pf2e: { origin: { actor: "" } } } }]) expect(damageMessageOrigin(m)).toBeNull();
  });
});

describe("no double processing", () => {
  it("a message and an updateActor for the SAME damage: the first ends it, the second finds nothing to end (never ends twice)", async () => {
    const b = board(); stamp("v1", "foe");
    const first = await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps);
    const second = await handleDamageMessageEndsFascinated(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }), b.deps);
    expect(first.endedIds).toEqual(["v1"]);
    expect(second.endedIds).toEqual([]);
    expect(b.v.actor.decreaseCondition).toHaveBeenCalledTimes(1);
  });
  it("the reverse order (message first, then updateActor) also ends exactly once", async () => {
    const b = board(); stamp("v1", "foe");
    await handleDamageMessageEndsFascinated(dmgTaken(b.v, { pf2e: { origin: { actor: b.foe.actor.uuid } } }), b.deps);
    await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps);
    expect(b.v.actor.decreaseCondition).toHaveBeenCalledTimes(1);
  });
  it("an attack roll's own Task 1 end and the later damage: the damage finds nothing to end", async () => {
    const b = board(); stamp("v1", "foe");
    await b.v.actor.decreaseCondition("fascinated", { forceRemove: true }); // Task 1 ended it on the attack roll
    expect((await handleDamageEndsFascinated(b.v.actor, liveOptions(6), b.deps)).endedIds).toEqual([]);
  });
});

describe("card line and entry detection", () => {
  it("fascinatedCardLine names what ends it and what is the GM's call", () => {
    expect(fascinatedCardLine).toMatch(/damages it/);
  });
  it("grantsFascinatedEntry reads the degrees' conditions", () => {
    expect(grantsFascinatedEntry({ degrees: { failure: { conditions: [{ slug: "fascinated" }] }, success: { conditions: [] } } })).toBe(true);
    expect(grantsFascinatedEntry({ degrees: { failure: { conditions: [{ slug: "frightened" }] } } })).toBe(false);
    for (const e of [null, {}, { degrees: null }, { degrees: { failure: null } }]) expect(grantsFascinatedEntry(e)).toBe(false);
  });
});

describe("wiring", () => {
  it("module.mjs registers the damage hooks through safeRegister, with the active-GM, module-combat and ally helpers", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/safeRegister\("registerFascinatedDamageHooks", \(\) => registerFascinatedDamageHooks\(Hooks, \{ isActiveGM: isActiveGmClient, isModuleCombat, combatantAllies \}\)\)/);
  });
});
