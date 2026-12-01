import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  startCombat,
  findSneakers,
  applyDetection,
  rollStealthInitiativeAndDetect,
  finishPendingInitiative,
  forceStartPendingInitiative,
} from "../scripts/dungeon-combat.mjs";
import {
  partitionInitiativeRollers,
  pendingInitiativeIds,
  defaultOwnerOnline,
  initiativePromptActionFor,
} from "../scripts/player-initiative.mjs";
import {
  maybeFinishPendingInitiative,
  clearStaleAwaitingInitiative,
} from "../scripts/player-initiative-hooks.mjs";

// #1327: player-rolled initiative.
const MOD = "pf2e-dungeon-crawl";

function makeCombat(id = "cbt") {
  const flags = {};
  const calls = [];
  const combat = {
    id,
    flags,
    calls,
    started: false,
    scene: { id: "sc" },
    getFlag: (m, k) => flags[`${m}.${k}`],
    setFlag: vi.fn(async (m, k, v) => {
      calls.push(["setFlag", k]);
      flags[`${m}.${k}`] = v;
    }),
    unsetFlag: vi.fn(async (m, k) => {
      delete flags[`${m}.${k}`];
    }),
    rollInitiative: vi.fn(async (ids, opts) => calls.push(["rollInitiative", ids, opts])),
    setMultipleInitiatives: vi.fn(async (u) => calls.push(["setMultipleInitiatives", u])),
    startCombat: vi.fn(async () => {
      calls.push(["startCombat"]);
      combat.started = true;
    }),
    createEmbeddedDocuments: vi.fn(),
    combatants: [],
  };
  return combat;
}

function actor(id, { sneaking = false, dc = 15, stealthTotal = 20 } = {}) {
  const item = { id: `${id}-an`, slug: "avoid-notice" };
  return {
    id,
    name: id,
    system: { exploration: sneaking ? [item.id] : [] },
    items: sneaking ? [item] : [],
    perception: { dc: { value: dc } },
    skills: { stealth: { roll: vi.fn(async () => ({ total: stealthTotal })) } },
    conds: new Set(),
    increaseCondition: vi.fn(async () => {}),
  };
}

const comb = (id, a, initiative = null) => ({
  id,
  name: id,
  actor: a,
  initiative,
  token: { disposition: /^pc/.test(a.id) ? 1 : -1 },
  isDefeated: false,
});

const depsFor = (partyIds, over = {}) => ({
  partyIds: new Set(partyIds),
  rollStealth: vi.fn(async (a) => a.skills.stealth.roll()),
  hasCondition: vi.fn(() => false),
  setCondition: vi.fn(async () => {}),
  chat: vi.fn(async () => {}),
  ...over,
});

describe("partitionInitiativeRollers", () => {
  const party = new Set(["pc1", "pc2"]);
  const cs = [comb("c1", actor("m1")), comb("c2", actor("pc1")), comb("c3", actor("pc2"))];
  it("online owner waits, others autoroll, order preserved", () => {
    const r = partitionInitiativeRollers(cs, {
      partyIds: party,
      isGmLess: false,
      ownerOnline: (a) => a.id === "pc2",
    });
    expect(r.waiting.map((c) => c.id)).toEqual(["c3"]);
    expect(r.autoroll.map((c) => c.id)).toEqual(["c1", "c2"]);
  });
  it("GM-less autorolls everyone", () => {
    const r = partitionInitiativeRollers(cs, { partyIds: party, isGmLess: true, ownerOnline: () => true });
    expect(r.waiting).toEqual([]);
    expect(r.autoroll).toHaveLength(3);
  });
  it("non-party actor never waits even with an online owner", () => {
    const r = partitionInitiativeRollers(cs, { partyIds: new Set(), isGmLess: false, ownerOnline: () => true });
    expect(r.waiting).toEqual([]);
  });
});

describe("pendingInitiativeIds", () => {
  it("returns flagged ids still without initiative", () => {
    expect(pendingInitiativeIds(["a", "b"], [{ id: "a", initiative: 12 }, { id: "b", initiative: null }])).toEqual(["b"]);
  });
  it("drops ids missing from the combat; empty flag is empty; 0 counts as rolled", () => {
    expect(pendingInitiativeIds(["a", "z"], [{ id: "a", initiative: undefined }])).toEqual(["a"]);
    expect(pendingInitiativeIds([], [{ id: "a", initiative: null }])).toEqual([]);
    expect(pendingInitiativeIds(["a"], [{ id: "a", initiative: 0 }])).toEqual([]);
  });
});

describe("defaultOwnerOnline", () => {
  const a = { testUserPermission: (u) => u.owns };
  it("true only for an active non-GM owner", () => {
    globalThis.game = { users: [{ active: true, isGM: false, owns: true }] };
    expect(defaultOwnerOnline(a)).toBe(true);
    globalThis.game = { users: [{ active: true, isGM: true, owns: true }] };
    expect(defaultOwnerOnline(a)).toBe(false);
    globalThis.game = { users: [{ active: false, isGM: false, owns: true }] };
    expect(defaultOwnerOnline(a)).toBe(false);
  });
});

describe("initiativePromptActionFor", () => {
  const msg = { flags: { [MOD]: { initiativePrompt: { combatId: "c" } } } };
  it("GM enabled, player disabled, no flag null", () => {
    expect(initiativePromptActionFor(msg, { isGM: true })).toEqual({ combatId: "c", enabled: true });
    expect(initiativePromptActionFor(msg, { isGM: false })).toEqual({ combatId: "c", enabled: false });
    expect(initiativePromptActionFor({ flags: {} }, { isGM: true })).toBeNull();
  });
});

describe("sneaker detection split", () => {
  it("findSneakers picks only avoiding-notice party members with stealth", () => {
    const cs = [comb("c1", actor("m1", { sneaking: true })), comb("p1", actor("pc", { sneaking: true })), comb("p2", actor("pc2"))];
    expect(findSneakers(cs, new Set(["pc", "pc2"])).map((c) => c.id)).toEqual(["p1"]);
  });
  it("deferDetection rolls but writes no detection/conditions/chat", async () => {
    const combat = makeCombat();
    const d = depsFor(["pc"], { deferDetection: true });
    const cs = [comb("c1", actor("m1")), comb("p1", actor("pc", { sneaking: true }))];
    await rollStealthInitiativeAndDetect(combat, cs, d);
    expect(combat.calls).toEqual([
      ["rollInitiative", ["c1"], { skipDialog: true }],
      ["setMultipleInitiatives", [{ id: "p1", value: 20, statistic: "stealth" }]],
    ]);
    expect(combat.setFlag).not.toHaveBeenCalled();
    expect(d.setCondition).not.toHaveBeenCalled();
    expect(d.chat).not.toHaveBeenCalled();
  });
  it("applyDetection stores the matrix", async () => {
    const combat = makeCombat();
    const d = depsFor(["pc"]);
    const cs = [comb("c1", actor("m1", { dc: 10 })), comb("p1", actor("pc", { sneaking: true }))];
    await applyDetection(combat, cs, [{ combatant: cs[1], result: 30 }], d, d.partyIds);
    expect(combat.getFlag(MOD, "detection")).toEqual({ p1: { c1: "unnoticed" } });
  });
});

describe("startCombat", () => {
  let combat;
  let scene;
  const tok = (id, a, slot) => ({ id, actor: a, getFlag: (m, k) => (k === "dungeonSlot" ? slot : undefined) });
  beforeEach(() => {
    combat = makeCombat();
    globalThis.Combat = { create: vi.fn(async () => combat) };
    globalThis.game = {
      user: { isGM: true },
      i18n: { format: (k) => k },
      actors: { party: { members: [{ id: "pc" }] } },
      settings: { get: () => undefined },
      combats: { contents: [], has: () => false },
      modules: { get: () => ({ version: "0" }) },
    };
    globalThis.Hooks = { on: () => {} };
    const m = actor("m1");
    const pc = actor("pc");
    scene = {
      id: "sc",
      tokens: { filter: (f) => [tok("t1", m, 1), tok("t2", pc, undefined)].filter(f) },
    };
    combat.createEmbeddedDocuments = vi.fn(async () => [comb("c1", m), comb("c2", pc)]);
  });

  it("no waiters: today's exact sequence, no prompt, no flag", async () => {
    const postPrompt = vi.fn();
    await startCombat(scene, "dungeonSlot", 1, {}, { ownerOnline: () => false, postPrompt });
    expect(combat.calls).toEqual([
      ["setFlag", "dungeonSlot"],
      ["rollInitiative", ["c1", "c2"], { skipDialog: true }],
      ["startCombat"],
    ]);
    expect(postPrompt).not.toHaveBeenCalled();
  });

  it("#1026: a tagged ambusher's pre-initiative move runs strictly before any initiative is rolled", async () => {
    const order = [];
    combat.rollInitiative = vi.fn(async () => order.push("roll"));
    combat.scene = { id: "sc", grid: { size: 100 }, tokens: [] };
    const m = actor("m1");
    const pc = actor("pc");
    const ambushTok = { id: "t1", x: 0, y: 0, width: 1, height: 1, getFlag: (mod, k) => (k === "ambush" ? { kind: "buried" } : undefined), unsetFlag: vi.fn(async () => order.push("clear")) };
    const c1 = { ...comb("c1", m), token: ambushTok };
    const c2 = { ...comb("c2", pc), token: { id: "t2", x: 0, y: 0, width: 1, height: 1, disposition: 1 } };
    combat.createEmbeddedDocuments = vi.fn(async () => [c1, c2]);
    combat.combatants = [c1, c2];
    await startCombat(scene, "dungeonSlot", 1, {}, { ownerOnline: () => false, postPrompt: vi.fn() });
    expect(order[0]).toBe("clear");
    expect(order).toContain("roll");
    expect(order.indexOf("roll")).toBeGreaterThan(order.indexOf("clear"));
  });

  it("waiters: autorolls the rest, flags, prompts, does not start", async () => {
    const postPrompt = vi.fn();
    const result = await startCombat(scene, "dungeonSlot", 1, {}, { ownerOnline: () => true, postPrompt });
    expect(result).toBe(combat);
    expect(combat.startCombat).not.toHaveBeenCalled();
    expect(combat.rollInitiative).toHaveBeenCalledTimes(1);
    expect(combat.rollInitiative.mock.calls[0][0]).toEqual(["c1"]);
    expect(combat.getFlag(MOD, "awaitingInitiative")).toEqual(["c2"]);
    expect(postPrompt).toHaveBeenCalledTimes(1);
    expect(postPrompt.mock.calls[0][1].map((c) => c.id)).toEqual(["c2"]);
    expect(postPrompt.mock.calls[0][2]).toEqual(new Set());
  });

  it("a waiting sneaker is passed as a stealth roller", async () => {
    const pc = actor("pc", { sneaking: true });
    combat.createEmbeddedDocuments = vi.fn(async () => [comb("c1", actor("m1")), comb("c2", pc)]);
    scene.tokens.filter = (f) => [tok("t1", actor("m1"), 1), tok("t2", pc, undefined)].filter(f);
    const postPrompt = vi.fn();
    await startCombat(scene, "dungeonSlot", 1, {}, { ownerOnline: () => true, postPrompt });
    expect(postPrompt.mock.calls[0][2]).toEqual(new Set(["c2"]));
  });

  it("GM-less run with an online owner still starts immediately", async () => {
    globalThis.game.settings.get = () => ({ sc: { hostUserId: "u1" } });
    const postPrompt = vi.fn();
    await startCombat(scene, "dungeonSlot", 1, {}, { ownerOnline: () => true, postPrompt });
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
    expect(postPrompt).not.toHaveBeenCalled();
  });
});

describe("finish / force start / hooks", () => {
  let combat;
  beforeEach(() => {
    combat = makeCombat();
    globalThis.game = {
      paused: false,
      actors: { party: { members: [{ id: "pc" }, { id: "pc2" }] } },
      settings: { get: () => undefined },
      i18n: { format: (k) => k },
    };
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    globalThis.foundry = { utils: {} };
  });
  const setup = (cs, flag) => {
    combat.combatants = cs;
    combat.flags[`${MOD}.awaitingInitiative`] = flag;
  };

  it("finishPendingInitiative: once, even twice and concurrently", async () => {
    setup([comb("c1", actor("m1"), 10), comb("c2", actor("pc"), 12)], ["c2"]);
    const r = await Promise.all([finishPendingInitiative(combat), finishPendingInitiative(combat)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(await finishPendingInitiative(combat)).toBe(false);
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
    expect(combat.getFlag(MOD, "detection")).toBeUndefined();
  });

  it("no flag: false; started: clears flag, false", async () => {
    setup([], undefined);
    expect(await finishPendingInitiative(combat)).toBe(false);
    setup([], ["c2"]);
    combat.started = true;
    expect(await finishPendingInitiative(combat)).toBe(false);
    expect(combat.getFlag(MOD, "awaitingInitiative")).toBeUndefined();
    expect(combat.startCombat).not.toHaveBeenCalled();
  });

  it("sneaker: detection computed from rolled initiative", async () => {
    setup([comb("c1", actor("m1", { dc: 10 }), 5), comb("p1", actor("pc", { sneaking: true }), 30)], ["p1"]);
    await finishPendingInitiative(combat);
    expect(combat.getFlag(MOD, "detection")).toEqual({ p1: { c1: "unnoticed" } });
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
  });

  it("unpauses a GM-less run", async () => {
    globalThis.game.paused = true;
    globalThis.game.togglePause = vi.fn();
    globalThis.game.settings.get = () => ({ sc: { hostUserId: "u1" } });
    setup([comb("c2", actor("pc"), 12)], ["c2"]);
    await finishPendingInitiative(combat);
    expect(game.togglePause).toHaveBeenCalledWith(false, { broadcast: true });
  });

  it("forceStart rolls only pending ids, stealth for a pending sneaker, starts once", async () => {
    setup(
      [comb("c2", actor("pc"), 12), comb("c3", actor("pc2")), comb("p1", actor("pc", { sneaking: true }))],
      ["c2", "c3", "p1"],
    );
    // p1 shares actor id "pc" with c2 only for party membership; both are party.
    expect(await forceStartPendingInitiative(combat, { rollStealth: async (a) => a.skills.stealth.roll() })).toBe(true);
    expect(combat.rollInitiative).toHaveBeenCalledTimes(1);
    expect(combat.rollInitiative.mock.calls[0][0]).toEqual(["c3"]);
    expect(combat.setMultipleInitiatives.mock.calls[0][0]).toEqual([{ id: "p1", value: 20, statistic: "stealth" }]);
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
  });

  it("maybeFinish: ignores non-initiative changes, no flag, or other waiters pending", async () => {
    const c1 = comb("c1", actor("pc"), 5);
    const c2 = comb("c2", actor("pc2"));
    setup([c1, c2], ["c1", "c2"]);
    c1.parent = combat;
    expect(await maybeFinishPendingInitiative(c1, { name: "x" })).toBe(false);
    expect(await maybeFinishPendingInitiative(c1, { initiative: 5 })).toBe(false);
    expect(combat.startCombat).not.toHaveBeenCalled();
  });

  it("maybeFinish: last roll starts once, concurrent calls included; deleted waiter does not block", async () => {
    const c1 = comb("c1", actor("pc"), 5);
    setup([c1], ["c1", "gone"]);
    c1.parent = combat;
    const r = await Promise.all([
      maybeFinishPendingInitiative(c1, { initiative: 5 }),
      maybeFinishPendingInitiative(c1, { initiative: 5 }),
    ]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(combat.startCombat).toHaveBeenCalledTimes(1);
  });

  it("clearStale clears on round change, ignores turn-only", async () => {
    setup([], ["c1"]);
    await clearStaleAwaitingInitiative(combat, { turn: 0 });
    expect(combat.getFlag(MOD, "awaitingInitiative")).toEqual(["c1"]);
    await clearStaleAwaitingInitiative(combat, { round: 1 });
    expect(combat.getFlag(MOD, "awaitingInitiative")).toBeUndefined();
  });
});
