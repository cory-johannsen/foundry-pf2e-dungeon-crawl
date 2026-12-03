import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  detectChariotDamage,
  stashHpBefore,
  noteCriticalDamage,
  takeCriticalHint,
  clearCriticalHint,
  awaitChariotTransition,
  resetChariotDetectorState,
  CRITICAL_HINT_TTL_MS,
  CHARIOT_DESTROYED_FLAG,
} from "../scripts/ostovite-chariot.mjs";
import {
  applyDefeatIfReducedToZero,
  applyDamageWithAllyResistance,
  handleOstoviteActorPreUpdate,
  handleOstoviteActorUpdate,
} from "../scripts/dungeon-combat.mjs";

const MODULE = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/ostovite-chariot.json");
const emptyRiders = load("data/ostovite-rider-targeting.json");
const fixture = load("tests/fixtures/ostovite-monster-core-2.json");
const chariotHtml = fixture.items.find((i) => i.name === "Bone Chariot").system.description.value;

let order;
let now;

function ostovite({ id = "osto", hp = 30, maxHp = 30, flags = {}, name = "Ostovite" } = {}) {
  const flagStore = { ...flags };
  return {
    id,
    name,
    slug: "ostovite",
    type: "npc",
    flagStore,
    items: [{ name: "Bone Chariot", type: "action", system: { description: { value: chariotHtml } } }],
    system: { attributes: { hp: { value: hp, max: maxHp } } },
    getFlag: (_m, k) => flagStore[k],
  };
}
const goblin = (hp = 30) => ({ id: "gob", name: "Goblin", slug: "goblin", items: [], system: { attributes: { hp: { value: hp, max: 30 } } }, getFlag: () => undefined });

function makeDeps(over = {}) {
  const transitions = [];
  const deps = {
    table,
    riderTable: emptyRiders,
    isActiveGM: () => true,
    now: () => now,
    messages: () => [],
    locate: () => ({ token: { id: "tok" }, combat: { id: "c1", round: 2 } }),
    applyTransition: async (args) => {
      transitions.push(args);
      return { applied: true, steps: {} };
    },
    ...over,
  };
  return { deps, transitions };
}

/** Runs a before/after HP pair through the detector like the hook pair would. */
async function hit(actor, { before, after, deps, damageTaken, stash = true } = {}) {
  const options = {};
  const changes = { system: { attributes: { hp: { value: after } } } };
  if (stash) {
    actor.system.attributes.hp.value = before;
    stashHpBefore(actor, changes, options);
  }
  actor.system.attributes.hp.value = after;
  if (damageTaken !== undefined) options.damageTaken = damageTaken;
  return detectChariotDamage({ actor, changes, options, deps });
}

beforeEach(() => {
  order = [];
  now = 1_000_000;
  resetChariotDetectorState();
});

describe("stashHpBefore (preUpdateActor)", () => {
  it("stashes the current HP only when the change touches hp.value", () => {
    const actor = ostovite({ hp: 22 });
    const options = {};
    stashHpBefore(actor, { system: { attributes: { hp: { value: 10 } } } }, options);
    expect(options.pf2edcHpBefore).toBe(22);
    const o2 = {};
    stashHpBefore(actor, { system: { attributes: { hp: { max: 40 } } } }, o2);
    expect(o2.pf2edcHpBefore).toBeUndefined();
    const o3 = {};
    stashHpBefore(actor, { name: "x" }, o3);
    expect(o3).toEqual({});
    expect(() => stashHpBefore(actor, null, null)).not.toThrow();
  });
});

describe("detectChariotDamage", () => {
  it("destroys the chariot when HP crosses below half, once", async () => {
    const { deps, transitions } = makeDeps();
    const result = await hit(ostovite(), { before: 20, after: 14, deps });
    expect(result).toMatchObject({ handled: true, destroyed: true, cause: "belowHalf" });
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ cause: "belowHalf", lethal: false });
    expect(transitions[0].token).toEqual({ id: "tok" });
  });

  it("destroys on a critical hit hint at full HP, and consumes the hint", async () => {
    const { deps, transitions } = makeDeps();
    noteCriticalDamage("osto", { round: 2, turn: 1 }, now);
    await hit(ostovite(), { before: 30, after: 25, deps });
    expect(transitions[0]).toMatchObject({ cause: "critical" });
    // a second ostovite id with the same actor id cannot reuse it
    expect(takeCriticalHint("osto", { now })).toBe(false);
  });

  it("both triggers on one hit produce one transition (critical cause)", async () => {
    const { deps, transitions } = makeDeps();
    noteCriticalDamage("osto", {}, now);
    await hit(ostovite(), { before: 20, after: 5, deps });
    expect(transitions).toHaveLength(1);
    expect(transitions[0].cause).toBe("critical");
  });

  it("is a no-op for healing, an HP increase, a max-HP edit and a hit with no hint above half", async () => {
    const { deps, transitions } = makeDeps();
    noteCriticalDamage("osto", {}, now);
    expect((await hit(ostovite(), { before: 10, after: 25, deps })).handled).toBe(false);
    clearCriticalHint("osto");
    expect((await hit(ostovite(), { before: 30, after: 25, deps })).handled).toBe(false);
    const actor = ostovite();
    const options = {};
    const changes = { system: { attributes: { hp: { max: 40 } } } };
    stashHpBefore(actor, changes, options);
    expect((await detectChariotDamage({ actor, changes, options, deps })).handled).toBe(false);
    expect(transitions).toEqual([]);
  });

  it("a critical hit that did not reduce HP does not destroy", async () => {
    const { deps, transitions } = makeDeps();
    noteCriticalDamage("osto", {}, now);
    await hit(ostovite(), { before: 30, after: 30, deps });
    expect(transitions).toEqual([]);
  });

  it("runs only on the active GM client", async () => {
    const { deps, transitions } = makeDeps({ isActiveGM: () => false });
    const result = await hit(ostovite(), { before: 20, after: 5, deps });
    expect(result.handled).toBe(false);
    expect(transitions).toEqual([]);
  });

  it("ignores a non-ostovite, an ostovite whose item text drifted, and an already destroyed chariot", async () => {
    const { deps, transitions } = makeDeps();
    await hit(goblin(), { before: 30, after: 2, deps });
    const drifted = ostovite();
    drifted.items[0].system.description.value = "<p>edited</p>";
    await hit(drifted, { before: 30, after: 2, deps });
    await hit(ostovite({ flags: { [CHARIOT_DESTROYED_FLAG]: { round: 1, cause: "critical" } } }), { before: 30, after: 2, deps });
    expect(transitions).toEqual([]);
  });

  it("flags a lethal hit so no reaction is offered, yet still runs the transition", async () => {
    const { deps, transitions } = makeDeps();
    await hit(ostovite(), { before: 20, after: 0, deps });
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ cause: "belowHalf", lethal: true });
  });

  it("falls back to damageTaken when the pre-update stash is missing", async () => {
    const { deps, transitions } = makeDeps();
    await hit(ostovite(), { before: 20, after: 14, deps, damageTaken: 6, stash: false });
    expect(transitions).toHaveLength(1);
  });

  it("missing HP numbers or a missing max are a no-op and never throw", async () => {
    const { deps, transitions } = makeDeps();
    const actor = ostovite();
    actor.system.attributes.hp.max = undefined;
    expect((await hit(actor, { before: 20, after: 5, deps })).handled).toBe(false);
    expect((await detectChariotDamage({ actor: null, changes: {}, options: {}, deps })).handled).toBe(false);
    expect(transitions).toEqual([]);
  });

  it("swallows a failing transition (never throws into the combat turn)", async () => {
    const { deps } = makeDeps({ applyTransition: async () => { throw new Error("boom"); } });
    await expect(hit(ostovite(), { before: 20, after: 5, deps })).resolves.toMatchObject({ handled: true });
  });

  it("skips destruction for a targeted-rider hit (seeded table), applies it with the empty table", async () => {
    const seeded = { entries: [{ itemSlug: "spirit-blast", note: "n" }] };
    const msg = (id) => ({ id, timestamp: now - 500, flags: { pf2e: { context: { outcome: "success", target: { actor: "Actor.osto" } }, origin: { rollOptions: ["item:slug:spirit-blast"] } } } });
    const a = makeDeps({ riderTable: seeded, messages: () => [msg("m1")] });
    await hit(ostovite(), { before: 20, after: 5, deps: a.deps });
    expect(a.transitions).toEqual([]);
    const b = makeDeps({ riderTable: emptyRiders, messages: () => [msg("m2")] });
    await hit(ostovite(), { before: 20, after: 5, deps: b.deps });
    expect(b.transitions).toHaveLength(1);
  });

  it("registers an in-flight transition other paths can await", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { deps } = makeDeps({ applyTransition: async () => { await gate; order.push("transition"); } });
    const pending = hit(ostovite(), { before: 20, after: 5, deps });
    let waited = false;
    const waiter = awaitChariotTransition("osto").then(() => { waited = true; order.push("waiter"); });
    await Promise.resolve();
    expect(waited).toBe(false);
    release();
    await pending;
    await waiter;
    expect(order).toEqual(["transition", "waiter"]);
    await expect(awaitChariotTransition("nobody")).resolves.toBeUndefined();
  });
});

describe("critical hints", () => {
  it("is consumed once and expires after the TTL", () => {
    noteCriticalDamage("a", {}, now);
    expect(takeCriticalHint("a", { now })).toBe(true);
    expect(takeCriticalHint("a", { now })).toBe(false);
    noteCriticalDamage("b", {}, now);
    expect(takeCriticalHint("b", { now: now + CRITICAL_HINT_TTL_MS + 1 })).toBe(false);
  });

  it("falls back to a recent critical-success message that targets this actor", () => {
    const msg = (over = {}) => ({
      id: "m1",
      timestamp: now - 2000,
      flags: { pf2e: { context: { outcome: "criticalSuccess", target: { actor: "Actor.osto", token: "Scene.s.Token.tok" } } } },
      ...over,
    });
    expect(takeCriticalHint("osto", { now, messages: [msg()] })).toBe(true);
    // the same message is not reused for a later hit
    expect(takeCriticalHint("osto", { now, messages: [msg()] })).toBe(false);
    // stale, wrong target, wrong outcome and unreadable messages are not critical
    expect(takeCriticalHint("osto", { now, messages: [msg({ id: "s", timestamp: now - CRITICAL_HINT_TTL_MS - 1 })] })).toBe(false);
    expect(takeCriticalHint("osto", { now, messages: [msg({ id: "o", flags: { pf2e: { context: { outcome: "criticalSuccess", target: { actor: "Actor.other" } } } } })] })).toBe(false);
    expect(takeCriticalHint("osto", { now, messages: [msg({ id: "p", flags: { pf2e: { context: { outcome: "success", target: { actor: "Actor.osto" } } } } })] })).toBe(false);
    expect(takeCriticalHint("osto", { now, messages: [{ id: "q" }, null, { id: "r", flags: {} }] })).toBe(false);
  });

  it("also matches an unlinked token's actor uuid and a token id", () => {
    const m = (target, id) => ({ id, timestamp: now, flags: { pf2e: { context: { outcome: "criticalSuccess", target } } } });
    expect(takeCriticalHint("osto", { now, messages: [m({ actor: "Scene.s.Token.tk.Actor.osto" }, "u1")] })).toBe(true);
    expect(takeCriticalHint("osto", { now, tokenIds: ["tk"], messages: [m({ token: "Scene.s.Token.tk" }, "u2")] })).toBe(true);
  });

  it("clearCriticalHint drops a pending hint", () => {
    noteCriticalDamage("a", {}, now);
    clearCriticalHint("a");
    expect(takeCriticalHint("a", { now })).toBe(false);
  });
});

// --- Foundry-side wiring in dungeon-combat.mjs -------------------------------

function installGlobals({ gm = true } = {}) {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  globalThis.game = {
    users: { activeGM: { isSelf: gm } },
    combats: { find: () => null, filter: () => [], contents: [] },
    messages: { contents: [] },
    combat: { round: 2, turn: 1 },
    time: { worldTime: 10_000 },
    i18n: { format: (k) => k },
  };
  globalThis.ChatMessage = { create: vi.fn(async () => {}) };
}

describe("dungeon-combat wiring (#1156)", () => {
  beforeEach(() => installGlobals());

  it("the pre/post update handlers drive the transition for an ostovite hit and leave a goblin alone", async () => {
    const transitions = [];
    const depsFor = () => ({
      table,
      riderTable: emptyRiders,
      locate: () => ({ token: { id: "tok" }, combat: { id: "c1", round: 2 } }),
      applyTransition: async (args) => transitions.push(args),
    });
    const run = async (actor, before, after) => {
      const options = {};
      const changes = { system: { attributes: { hp: { value: after } } } };
      actor.system.attributes.hp.value = before;
      handleOstoviteActorPreUpdate(actor, changes, options);
      actor.system.attributes.hp.value = after;
      await handleOstoviteActorUpdate(actor, changes, options, depsFor());
    };
    await run(goblin(), 30, 2);
    expect(transitions).toEqual([]);
    await run(ostovite(), 20, 12);
    expect(transitions).toHaveLength(1);
  });

  it("is a no-op on a non-GM client", async () => {
    installGlobals({ gm: false });
    const transitions = [];
    const actor = ostovite();
    const options = {};
    const changes = { system: { attributes: { hp: { value: 5 } } } };
    handleOstoviteActorPreUpdate(actor, changes, options);
    actor.system.attributes.hp.value = 5;
    await handleOstoviteActorUpdate(actor, changes, options, { table, riderTable: emptyRiders, applyTransition: async (a) => transitions.push(a) });
    expect(transitions).toEqual([]);
  });

  it("a critical Strike outcome notes a hint around applyDamage and clears it after", async () => {
    const seen = [];
    const actor = ostovite();
    actor.applyDamage = async () => {
      seen.push(takeCriticalHint("osto", { now: Date.now() }));
    };
    await applyDamageWithAllyResistance(actor, { damage: 9, outcome: "criticalSuccess" }, 0);
    expect(seen).toEqual([true]);
    // a success notes nothing
    await applyDamageWithAllyResistance(actor, { damage: 9, outcome: "success" }, 0);
    expect(seen).toEqual([true, false]);
    // and a crit that is never consumed does not leak into a later hit
    actor.applyDamage = async () => {};
    await applyDamageWithAllyResistance(actor, { damage: 9, outcome: "criticalSuccess" }, 0);
    expect(takeCriticalHint("osto", { now: Date.now() })).toBe(false);
  });

  it("the defeat seam waits for a pending chariot transition: transition first, then defeat", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { deps } = makeDeps({ applyTransition: async () => { await gate; order.push("transition"); } });
    const actor = ostovite({ hp: 20 });
    const detect = hit(actor, { before: 20, after: 0, deps });
    const target = {
      id: "c1",
      name: "Ostovite",
      isDefeated: false,
      actor,
      token: null,
      parent: null,
      toggleDefeated: async () => { order.push("defeat"); target.isDefeated = true; },
    };
    const defeat = applyDefeatIfReducedToZero(target);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual([]);
    release();
    await Promise.all([detect, defeat]);
    expect(order).toEqual(["transition", "defeat"]);
  });

  it("regression: the defeat seam for a creature with no pending transition defeats at once", async () => {
    const actor = goblin(0);
    const target = { id: "g", name: "Goblin", isDefeated: false, actor, token: null, parent: null, toggleDefeated: vi.fn(async () => { target.isDefeated = true; }) };
    await applyDefeatIfReducedToZero(target);
    expect(target.toggleDefeated).toHaveBeenCalledTimes(1);
  });
});

describe("module.mjs hook wiring (#1156)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers a preUpdateActor stash", () => {
    expect(src).toMatch(/Hooks\.on\("preUpdateActor",[^\n]*handleOstoviteActorPreUpdate\(actor, changes, options\)/);
  });
  it("runs the chariot handler in updateActor before the defeat work", () => {
    const hook = src.slice(src.indexOf('Hooks.on("updateActor"'));
    const chariot = hook.indexOf("handleOstoviteActorUpdate(actor, changes, options)");
    const defeat = hook.indexOf("autoDefeatZeroHpNpcs(actor, changes)");
    expect(chariot).toBeGreaterThan(-1);
    expect(defeat).toBeGreaterThan(chariot);
    expect(src).toContain('await handleOstoviteActorUpdate(actor, changes, options);');
  });
});
