import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  onTriangleShotCard, registerTriangleShotHooks, registerTriangleShotSocket, deliverBleed, handleTriangleShotBleedRelay, applyBleedNow,
} from "../scripts/triangle-shot.mjs";
import { TRACKER_NAMESPACE } from "../scripts/defensive-advance-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const NS = "PF2EDC.Dungeon.Combat.TriangleShot";

// Live shapes (#1720's fixtures): UserTargets (Set subclass) of Token objects (id is a getter on the
// TokenDocument); combat.combatants is an EmbeddedCollection (Map subclass with find/get/contents);
// actor.items / itemTypes.effect hold items with slug (derived) and name.
class LiveToken { constructor(id) { this.document = { id }; } get id() { return this.document.id; } }
class LiveUserTargets extends Set {}
class LiveCollection extends Map {
  find(fn) { for (const v of this.values()) if (fn(v)) return v; return undefined; }
  get contents() { return [...this.values()]; }
}
class LiveBow { constructor() { this.system = { group: "bow", range: 100 }; } get isRanged() { return true; } }

/** A bow Strike whose three variants record their roll args; `outcomes` are degrees of success in roll order. */
function makeBow({ outcomes = [2, 2, 2], mod = 12, reach = 12, live = false } = {}) {
  const calls = [];
  const variants = [0, 1, 2].map((i) => ({
    roll: vi.fn(async (args) => {
      calls.push({ variant: i, args });
      return { degreeOfSuccess: outcomes[calls.length - 1] ?? 0 };
    }),
  }));
  return {
    type: "strike", ready: true, totalModifier: mod, reach, variants, calls,
    item: live ? new LiveBow() : { isRanged: true, system: { group: "bow" } },
  };
}

function world({
  bow = makeBow(), stance = true, stanceShape = "name", agent = false, current = true, log = [{ msgId: "m1" }], targets,
  enemies = ["t2"], live = false, isGM = true, toggle = true, hasStunning = true, damageDealt = 6,
} = {}) {
  const enemyCombatants = enemies.map((tid) => ({
    id: `c${tid.slice(1)}`, tokenId: tid, name: `Enemy ${tid}`, isDefeated: false, token: { id: tid },
    actor: { attributes: {}, system: { attributes: { hp: { value: 30, temp: 0 } } } },
  }));
  const effect = stanceShape === "name" ? { slug: null, name: "Stance: Monastic Archer Stance" } : { slug: "stance-monastic-archer-stance", name: "Stance: Monastic Archer Stance" };
  const mover = {
    id: "c1", tokenId: "t1", isDefeated: false, token: { id: "t1" },
    getFlag: (scope, key) => (scope === MODULE_ID && key === "agentControlled" ? agent : undefined),
    flags: { [TRACKER_NAMESPACE]: { log } },
    actor: {
      system: { actions: [bow] },
      itemTypes: { effect: stance ? [effect] : [] },
      items: hasStunning ? [{ slug: "stunning-blows", type: "feat" }, { slug: "triangle-shot", type: "feat" }] : [{ slug: "triangle-shot", type: "feat" }],
      rules: [{ key: "RollOption", option: "stunning-blows", value: toggle }],
      testUserPermission: () => true,
    },
  };
  const all = [mover, ...enemyCombatants];
  const combat = {
    id: "k1", round: 2, started: true, scene: { id: "s1", grid: { size: 100, distance: 5 } },
    combatant: current ? mover : { id: "other" },
    combatants: live ? new LiveCollection(all.map((c) => [c.id, c])) : { find: (fn) => all.find(fn), get: (id) => all.find((c) => c.id === id) },
  };
  const tokenOf = live ? (id) => new LiveToken(id) : (id) => ({ id, document: { id } });
  const mkTargets = (ids) => (live ? new LiveUserTargets(ids.map(tokenOf)) : new Set(ids.map(tokenOf)));
  const emit = vi.fn();
  const game = {
    user: { id: "u1", isGM, targets: targets ?? mkTargets(enemies) },
    users: { get: (id) => ({ id }) },
    combats: { contents: [combat], get: () => combat },
    socket: { emit },
  };
  const order = [];
  const postDamage = vi.fn(async ({ target }) => { order.push("damage"); target.actor.system.attributes.hp.value -= damageDealt; });
  return { mover, combat, game, bow, target: enemyCombatants[0], enemyCombatants, mkTargets, emit, postDamage, order };
}
const card = (over = {}) => ({
  id: "m1", author: { id: "u1" }, speaker: { scene: "s1", token: "t1" },
  flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:triangle-shot"] } } },
  ...over,
});
const mkDeps = (w, over = {}) => ({
  game: w.game, log: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() }, notify: vi.fn(),
  sleepFn: vi.fn(async () => {}), isModuleCombat: () => true,
  areHostile: () => true, chebyshevSquares: () => 4, actionReachSquares: (a) => a.reach,
  withDialogsSuppressed: async (_g, fn) => fn(),
  rollStrikeDamage: vi.fn(async (_s, { outcome }) => ({ total: 6, outcome })),
  postDamage: w.postDamage,
  wouldDefeatHeld: () => false,
  applyBleed: vi.fn(async () => { w.order.push("bleed"); }),
  resolveStunning: vi.fn(async () => { w.order.push("stun"); return { fired: true, text: "stunned!" }; }),
  ...over,
});

beforeEach(() => { globalThis.ChatMessage = { create: vi.fn(async () => {}), getSpeaker: () => ({}) }; });
afterEach(() => { delete globalThis.ChatMessage; });

describe.each([["plain", false], ["live shapes", true]])("onTriangleShotCard (%s)", (_n, live) => {
  const wld = (o = {}) => world({ live, bow: makeBow({ live }), ...o });

  it("rolls three Strikes at ONE variant index (the current MAP step), each with the triangle-shot option", async () => {
    const w = wld(); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(w.bow.calls.map((c) => c.variant)).toEqual([0, 0, 0]);
    for (const c of w.bow.calls) {
      expect(c.args.options).toEqual(["triangle-shot"]);
      expect(Array.isArray(c.args.options)).toBe(true);
      expect(c.args.createMessage).toBe(true);
      expect(c.args.skipDialog).toBe(true);
    }
  });

  it("starts from the current MAP step: all three at variant 1", async () => {
    const w = wld({ log: [{ msgId: "m1" }, { msgId: "a", isMapRelevant: true, type: "attack" }] });
    await onTriangleShotCard(card(), mkDeps(w));
    expect(w.bow.calls.map((c) => c.variant)).toEqual([1, 1, 1]);
  });

  it("holds each hit's damage (createMessage false) and posts the combined damage once", async () => {
    const w = wld(); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.rollStrikeDamage).toHaveBeenCalledTimes(3);
    for (const call of d.rollStrikeDamage.mock.calls) expect(call[1].createMessage).toBe(false);
    expect(d.postDamage).toHaveBeenCalledTimes(1);
    expect(d.postDamage.mock.calls[0][0].hits).toHaveLength(3);
    expect(d.postDamage.mock.calls[0][0].strike).toBe(w.bow);
  });

  it("three hits apply the bleed once, after the damage", async () => {
    const w = wld(); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.applyBleed).toHaveBeenCalledTimes(1);
    expect(w.order.indexOf("damage")).toBeLessThan(w.order.indexOf("bleed"));
    expect(d.applyBleed.mock.calls[0][0]).toMatchObject({ cardId: "m1" });
  });

  it("two hits and a miss: combined damage of two, no bleed", async () => {
    const w = wld({ bow: makeBow({ live, outcomes: [2, 0, 3] }) }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.postDamage.mock.calls[0][0].hits).toHaveLength(2);
    expect(d.applyBleed).not.toHaveBeenCalled();
  });

  it("three critical hits still apply one bleed (the rider is never doubled by the caller)", async () => {
    const w = wld({ bow: makeBow({ live, outcomes: [3, 3, 3] }) }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.applyBleed).toHaveBeenCalledTimes(1);
  });

  it("three misses post no damage and no bleed", async () => {
    const w = wld({ bow: makeBow({ live, outcomes: [0, 0, 0] }) }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.postDamage).not.toHaveBeenCalled();
    expect(d.applyBleed).not.toHaveBeenCalled();
    expect(d.resolveStunning).not.toHaveBeenCalled();
  });

  it("stops early when the held damage would defeat the target: fewer Strikes and no bleed", async () => {
    const w = wld(); const calls = [];
    const d = mkDeps(w, { wouldDefeatHeld: vi.fn((_a, rolls) => { calls.push(rolls.length); return rolls.length >= 2; }) });
    await onTriangleShotCard(card(), d);
    expect(w.bow.calls).toHaveLength(2);
    expect(calls).toEqual([1, 2]);
    expect(d.postDamage.mock.calls[0][0].hits).toHaveLength(2);
    expect(d.applyBleed).not.toHaveBeenCalled();
  });

  it("stops after the first Strike when it alone is lethal", async () => {
    const w = wld(); const d = mkDeps(w, { wouldDefeatHeld: () => true });
    await onTriangleShotCard(card(), d);
    expect(w.bow.calls).toHaveLength(1);
    expect(d.applyBleed).not.toHaveBeenCalled();
  });

  it("no bleed when the target ended up defeated", async () => {
    const w = wld(); const d = mkDeps(w);
    w.postDamage.mockImplementation(async ({ target }) => { target.actor.system.attributes.hp.value = 0; target.isDefeated = true; });
    await onTriangleShotCard(card(), d);
    expect(d.applyBleed).not.toHaveBeenCalled();
  });

  it("Stunning Blows runs once, with all three outcomes and the applied damage", async () => {
    const w = wld({ bow: makeBow({ live, outcomes: [2, 0, 3] }) }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.resolveStunning).toHaveBeenCalledTimes(1);
    const args = d.resolveStunning.mock.calls[0][0];
    expect(args.outcomes).toEqual(["success", null, "criticalSuccess"]); // degreeToOutcome: a miss is null, as in Flurry
    expect(args.appliedDamage).toBe(6);
    expect(args.target).toBe(w.target);
  });

  it("a player client relays the Stunning Blows save to the GM once (with three outcomes)", async () => {
    const w = wld({ isGM: false }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.resolveStunning).not.toHaveBeenCalled();
    const stunRelays = w.emit.mock.calls.map((c) => c[1]).filter((p) => p.type === "stunningBlowsRelay");
    expect(stunRelays).toHaveLength(1);
    expect(stunRelays[0]).toMatchObject({ combatId: "k1", monkId: "c1", targetId: "c2", cardId: "m1", appliedDamage: 6 });
    expect(stunRelays[0].outcomes).toHaveLength(3);
  });

  it.each([
    ["the toggle is off", { toggle: false }],
    ["the Monk has no Stunning Blows", { hasStunning: false }],
    ["the damage was fully resisted (no HP lost)", { damageDealt: 0 }],
  ])("no Stunning Blows save when %s", async (_m, over) => {
    const w = wld(over); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.resolveStunning).not.toHaveBeenCalled();
  });

  it("no stance: NoStance notice, nothing rolled", async () => {
    const w = wld({ stance: false }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.notify).toHaveBeenCalledWith(`${NS}.NoStance`);
    expect(w.bow.calls).toEqual([]);
    expect(d.postDamage).not.toHaveBeenCalled();
  });

  it("reads the stance by derived slug as well as by name", async () => {
    const w = wld({ stanceShape: "slug" }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(w.bow.calls).toHaveLength(3);
  });

  it("no bow in range (or no bow at all): NoBow notice, nothing rolled", async () => {
    const w = wld(); const d = mkDeps(w, { chebyshevSquares: () => 20 });
    await onTriangleShotCard(card(), d);
    expect(d.notify).toHaveBeenCalledWith(`${NS}.NoBow`);
    expect(w.bow.calls).toEqual([]);
    const crossbow = makeBow({ live }); crossbow.item = { isRanged: true, system: { group: "crossbow" } };
    const w2 = wld({ bow: crossbow }); const d2 = mkDeps(w2);
    await onTriangleShotCard(card(), d2);
    expect(d2.notify).toHaveBeenCalledWith(`${NS}.NoBow`);
    expect(crossbow.calls).toEqual([]);
  });

  it("no target: NoTarget; two targets: MultipleTargets; nothing rolled", async () => {
    const w = wld({ targets: new Set() }); const d = mkDeps(w);
    await onTriangleShotCard(card(), d);
    expect(d.notify).toHaveBeenCalledWith(`${NS}.NoTarget`);
    const w2 = wld({ enemies: ["t2", "t3"] }); const d2 = mkDeps(w2);
    await onTriangleShotCard(card(), d2);
    expect(d2.notify).toHaveBeenCalledWith(`${NS}.MultipleTargets`);
    expect(w.bow.calls).toEqual([]);
    expect(w2.bow.calls).toEqual([]);
  });

  it.each([
    ["another user's card", { author: { id: "u2" } }, {}, {}],
    ["an AI-controlled combatant", {}, { agent: true }, {}],
    ["not the combatant's turn", {}, { current: false }, {}],
    ["outside a module combat", {}, {}, { isModuleCombat: () => false }],
    ["Flurry's card", { flags: { pf2e: { origin: { type: "feat", rollOptions: ["origin:item:slug:flurry-of-blows"] } } } }, {}, {}],
  ])("does nothing for %s", async (_m, msgOver, worldOver, depsOver) => {
    const w = wld(worldOver); const d = mkDeps(w, depsOver);
    await onTriangleShotCard(card(msgOver), d);
    expect(w.bow.calls).toEqual([]);
    expect(d.notify).not.toHaveBeenCalled();
  });

  it("logs a thrown roll error once and does not escape", async () => {
    const w = wld(); const d = mkDeps(w);
    w.bow.variants[0].roll = vi.fn(async () => { throw new Error("boom"); });
    await expect(onTriangleShotCard(card(), d)).resolves.toBeUndefined();
    expect(d.log.error).toHaveBeenCalledTimes(1);
  });
});

describe("deliverBleed / applyBleedNow", () => {
  let applyDamage; let rolls;
  class DamageRoll { constructor(formula, data, options) { this.formula = formula; this.options = options; rolls.push(this); } async evaluate() { return this; } }
  beforeEach(() => {
    rolls = [];
    applyDamage = vi.fn(async () => {});
    globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } };
  });
  afterEach(() => { delete globalThis.CONFIG; });
  const target = (over = {}) => ({ id: "c2", isDefeated: false, token: { id: "t2" }, actor: { system: { attributes: { hp: { value: 10, temp: 0 } } }, applyDamage }, ...over });

  it("applies 3d6 persistent bleed as a plain success (never a critical)", async () => {
    await applyBleedNow(target());
    expect(rolls).toHaveLength(1);
    expect(rolls[0].formula).toBe("(3d6)[persistent,bleed]");
    expect(applyDamage).toHaveBeenCalledTimes(1);
    const arg = applyDamage.mock.calls[0][0];
    expect(arg.damage).toBe(rolls[0]);
    expect(arg.outcome).toBe("success");
    expect(rolls[0].options?.degreeOfSuccess).not.toBe(3);
  });

  it("skips a defeated or zero-HP target", async () => {
    expect(await applyBleedNow(target({ isDefeated: true }))).toBe(false);
    expect(await applyBleedNow(target({ actor: { system: { attributes: { hp: { value: 0 } } }, applyDamage } }))).toBe(false);
    expect(applyDamage).not.toHaveBeenCalled();
  });

  it("GM client applies directly; a player client emits one relay", async () => {
    const t = target(); const mover = { id: "c1" }; const combat = { id: "k1" };
    const gm = { game: { user: { isGM: true }, socket: { emit: vi.fn() } }, log: console };
    await deliverBleed({ combat, mover, target: t, cardId: "m1" }, gm);
    expect(applyDamage).toHaveBeenCalledTimes(1);
    expect(gm.game.socket.emit).not.toHaveBeenCalled();
    applyDamage.mockClear();
    const player = { game: { user: { isGM: false }, socket: { emit: vi.fn() } }, log: console };
    await deliverBleed({ combat, mover, target: t, cardId: "m1" }, player);
    expect(applyDamage).not.toHaveBeenCalled();
    expect(player.game.socket.emit).toHaveBeenCalledWith(`module.${MODULE_ID}`, { type: "triangleShotBleedRelay", combatId: "k1", monkId: "c1", targetId: "c2", cardId: "m1" });
  });
});

describe("handleTriangleShotBleedRelay (GM side)", () => {
  let applyDamage;
  class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { return this; } }
  beforeEach(() => { applyDamage = vi.fn(async () => {}); globalThis.CONFIG = { Dice: { rolls: [DamageRoll] } }; });
  afterEach(() => { delete globalThis.CONFIG; });
  const setup = ({ isGM = true, owner = true, feat = true, turn = true, hostile = true, defeated = false } = {}) => {
    const target = { id: "c2", isDefeated: defeated, token: { id: "t2" }, actor: { system: { attributes: { hp: { value: 10, temp: 0 } } }, applyDamage } };
    const monk = { id: "c1", getFlag: () => false, actor: { items: feat ? [{ slug: "triangle-shot", type: "feat" }] : [], testUserPermission: () => owner } };
    const combat = { id: "k1", started: true, combatant: turn ? monk : { id: "x" }, combatants: { get: (id) => ({ c1: monk, c2: target })[id] } };
    const game = { user: { isGM }, users: { get: (id) => ({ id }) }, combats: { get: () => combat } };
    return { d: { game, areHostile: () => hostile, log: { error: vi.fn(), debug: vi.fn() } }, target };
  };
  const msg = (over = {}) => ({ type: "triangleShotBleedRelay", combatId: "k1", monkId: "c1", targetId: "c2", cardId: `card-${Math.random()}`, ...over });

  it("applies the bleed for the owner of an on-turn Monk, once per card and creature", async () => {
    const { d } = setup(); const m = msg();
    expect(await handleTriangleShotBleedRelay(m, "u2", d)).toBe(true);
    expect(await handleTriangleShotBleedRelay(m, "u2", d)).toBe(false);
    expect(applyDamage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a non-GM client", { isGM: false }],
    ["a sender who does not own the Monk", { owner: false }],
    ["a Monk without Triangle Shot", { feat: false }],
    ["a request off the Monk's turn", { turn: false }],
    ["a non-hostile target", { hostile: false }],
    ["a defeated target", { defeated: true }],
  ])("ignores %s", async (_n, over) => {
    const { d } = setup(over);
    expect(await handleTriangleShotBleedRelay(msg(), "u2", d)).toBe(false);
    expect(applyDamage).not.toHaveBeenCalled();
  });

  it("ignores a wrong message type or a missing sender", async () => {
    const { d } = setup();
    expect(await handleTriangleShotBleedRelay({ ...msg(), type: "x" }, "u2", d)).toBe(false);
    expect(await handleTriangleShotBleedRelay(msg(), null, d)).toBe(false);
  });
});

describe("registerTriangleShotHooks and language keys", () => {
  it("registers createChatMessage (the socket listener is registered separately at ready, #2642)", () => {
    const on = vi.fn();
    registerTriangleShotHooks({ on });
    expect(on).toHaveBeenCalledWith("createChatMessage", expect.any(Function));
  });

  it("registerTriangleShotSocket installs the relay listener on the module channel", () => {
    const sockOn = vi.fn();
    registerTriangleShotSocket({ on: sockOn });
    expect(sockOn).toHaveBeenCalledWith(`module.${MODULE_ID}`, expect.any(Function));
  });

  it("has every notice key", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["NoStance", "NoBow", "NoTarget", "MultipleTargets", "DamageTitle"]) expect(lang[`${NS}.${k}`], k).toBeTruthy();
  });
});
