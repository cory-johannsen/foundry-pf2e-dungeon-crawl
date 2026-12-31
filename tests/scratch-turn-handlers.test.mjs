// #4417: module.api.testing.runTurnHandlers / runAuraEntry. Live shapes: scene.getFlag("pf2e-dungeon-crawl", "holdAi" | "scratch"), a scene named "zz...", `combat.combatants` a
// Map-backed Collection-like (`get`, `contents`), `combat.previous` a plain { round, turn, combatantId, tokenId } or null, combat methods that need the REAL `this`,
// `game.messages` a Collection-like of { id, content, whisper: [userIds] }, token documents with pixel x/y (top-left) and `parent` the scene.
import { describe, it, expect, vi } from "vitest";
import { createScratchTurnApi, combatView, tokenView, START_HANDLERS, END_HANDLERS, EXCLUDED_HANDLERS } from "../scripts/scratch-turn-handlers.mjs";
import { MAX_NOTES } from "../scripts/scratch-run-candidate.mjs";

const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const scene = (over = {}) => {
  const flags = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: ["a1", "a2"] }, ...(over.flags ?? {}) };
  const tokens = new Map();
  return { id: "sc1", name: over.name ?? "zz-scratch", width: 3000, height: 2000, grid: { size: GRID, distance: 5 }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: [], tokens: { get: (id) => tokens.get(id), contents: [...tokens.values()], _map: tokens } };
};
const mkToken = (sc, id, x = 500, y = 500, over = {}) => {
  const t = { id, x, y, width: 1, height: 1, parent: sc, actorId: over.actorId, update: vi.fn(async () => {}), delete: vi.fn(), ...over };
  sc.tokens._map.set(id, t);
  sc.tokens.contents = [...sc.tokens._map.values()];
  return t;
};
const mkCombatant = (sc, id, actor = {}, tokenId = `t-${id}`) => ({ id, name: `N-${id}`, isDefeated: false, token: mkToken(sc, tokenId, 500, 500, { actorId: actor.id ?? `a-${id}` }), tokenId, getFlag: () => undefined, actor: { id: `a-${id}`, type: "npc", hasPlayerOwner: false, ...actor } });

function world({ sc = scene(), n = 2, handlerNames = [...START_HANDLERS, ...END_HANDLERS] } = {}) {
  const combatants = Array.from({ length: n }, (_x, i) => mkCombatant(sc, `k${i + 1}`, { id: i === 0 ? "a1" : "a2" }));
  const byId = new Map(combatants.map((c) => [c.id, c]));
  const combat = {
    id: "cb1", round: 3, turn: 1, started: true, scene: sc, combatant: combatants[0], previous: { round: 3, turn: 0, combatantId: "k2", tokenId: "t-k2" },
    combatants: { get: (id) => byId.get(id), contents: combatants, [Symbol.iterator]: () => combatants[Symbol.iterator]() },
    update: vi.fn(async () => {}), setFlag: vi.fn(async function () { combat._thisOfSetFlag = this; }), getFlag: vi.fn(() => undefined), nextTurn: vi.fn(), delete: vi.fn(),
  };
  const messages = { contents: [{ id: "m0", content: "old", whisper: [] }] };
  globalThis.game = { combats: { get: (id) => (id === "cb1" ? combat : undefined) }, messages, settings: { get: vi.fn(), set: vi.fn() } };
  const calls = [];
  const handlers = Object.fromEntries(handlerNames.map((n) => [n, vi.fn(async (view, ctx) => { calls.push([n, view, ctx]); })]));
  const entry = { run: vi.fn(async () => {}), core: { tag: "core" }, positionOf: (t) => ({ x: t.x, y: t.y }), combatantForTokenId: (c, id) => combatants.find((k) => k.tokenId === id) ?? null };
  const deps = { isGm: () => true, getCombat: (id) => (id === "cb1" ? combat : undefined), messages: () => messages.contents, partyMemberIds: () => [], handlers, entry };
  return { sc, combat, combatants, messages, calls, handlers, entry, deps, api: createScratchTurnApi(deps) };
}
const noneRan = (w) => {
  for (const h of Object.values(w.handlers)) expect(h).not.toHaveBeenCalled();
  expect(w.entry.run).not.toHaveBeenCalled();
};

describe("guards refuse before anything runs (both hooks)", () => {
  const cases = [
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["no such combat", (w) => { w.deps.getCombat = () => undefined; }, /no combat/],
    ["no holdAi", (w) => { w.combat.scene = scene({ flags: { holdAi: false } }); }, /holdAi/],
    ["a real-play scene", (w) => { w.combat.scene = scene({ flags: { encounterScene: true } }); }, /real-play/],
    ["a scene not named zz", (w) => { w.combat.scene = scene({ name: "Dungeon" }); }, /zz/],
    ["a real player character elsewhere in the combat (named combatant is a scratch NPC)", (w) => { w.combatants[1].actor.type = "character"; }, /character|Party|player/],
    ["a Party member in the combat", (w) => { w.combatants[1].actor.type = "party"; }, /character|Party|player/],
    ["a player-owned actor in the combat", (w) => { w.combatants[1].actor.hasPlayerOwner = true; }, /player/],
    ["a Party member id (any type)", (w) => { w.deps.partyMemberIds = () => ["a2"]; }, /Party|player/],
  ];
  for (const [name, mutate, re] of cases) {
    it(`${name}`, async () => {
      const w = world();
      mutate(w);
      const api = createScratchTurnApi(w.deps);
      await expect(api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).rejects.toThrow(/nothing run/);
      await expect(api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).rejects.toThrow(re);
      await expect(api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: { col: 3, row: 3 } })).rejects.toThrow(/nothing run/);
      noneRan(w);
      expect(w.combat.update).not.toHaveBeenCalled();
    });
  }
  it("a flagged zz clone that passes isScratchPlayerActor is allowed", async () => {
    const w = world();
    w.combatants[1].actor.type = "character";
    w.combatants[1].actor.name = "zz Clone";
    w.combatants[1].actor.getFlag = (m, k) => (k === "zzScratch" ? "run1" : undefined);
    w.combatants[1].actor.id = "a2";
    w.sc.tokens._map.get("t-k2").actorId = "a2";
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).resolves.toMatchObject({ ok: true });
  });
  it("an unknown combatant, a bad phase", async () => {
    const w = world();
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "nope", phase: "start" })).rejects.toThrow(/no combatant "nope"/);
    for (const phase of ["middle", undefined, "START"]) await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase })).rejects.toThrow(/phase/);
    noneRan(w);
  });
});

describe("runTurnHandlers", () => {
  it("start: exactly START_HANDLERS in order, a view naming the combatant as current with no previous, never an end handler", async () => {
    const w = world();
    const r = await w.api.runTurnHandlers("cb1", { combatantId: "k2", phase: "start" });
    expect(w.calls.map((c) => c[0])).toEqual(START_HANDLERS);
    for (const [, view] of w.calls) {
      expect(view.combatant.id).toBe("k2");
      expect(view.previous).toBeNull();
      expect(view.id).toBe("cb1");
      expect(view.scene).toBe(w.sc);
    }
    for (const n of END_HANDLERS) expect(w.handlers[n]).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, phase: "start", combatant: { id: "k2", name: "N-k2" }, round: 3, turn: 1 });
    expect(r.ran).toEqual(START_HANDLERS.map((name) => ({ name, error: null })));
  });
  it("end: exactly END_HANDLERS in order, previous names the combatant, current is unchanged", async () => {
    const w = world();
    await w.api.runTurnHandlers("cb1", { combatantId: "k2", phase: "end" });
    expect(w.calls.map((c) => c[0])).toEqual(END_HANDLERS);
    for (const [, view, ctx] of w.calls) {
      expect(view.previous).toMatchObject({ combatantId: "k2", round: 3, turn: 1, tokenId: "t-k2" });
      expect(view.combatant.id).toBe("k1");
      expect(ctx.changes).toEqual({ turn: 1 });
    }
    for (const n of START_HANDLERS) expect(w.handlers[n]).not.toHaveBeenCalled();
  });
  it("a first turn (combat.previous is null) works for both phases", async () => {
    const w = world();
    w.combat.previous = null;
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).resolves.toMatchObject({ ok: true });
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "end" })).resolves.toMatchObject({ ok: true });
  });
  it("never advances or writes the combat: turn, round and update are untouched", async () => {
    const w = world();
    await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "end" });
    expect(w.combat.update).not.toHaveBeenCalled();
    expect(w.combat.nextTurn).not.toHaveBeenCalled();
    expect(w.combat.delete).not.toHaveBeenCalled();
    expect(w.combat.round).toBe(3);
    expect(w.combat.turn).toBe(1);
    expect(w.combat.combatant.id).toBe("k1");
    expect(globalThis.game.settings.set).not.toHaveBeenCalled();
  });
  it("a view method runs with this === the real combat", async () => {
    const w = world();
    w.handlers.applyErosionAuraTurnStart.mockImplementation(async (view) => { await view.setFlag("x", "y", 1); });
    await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    expect(w.combat.setFlag).toHaveBeenCalledTimes(1);
    expect(w.combat._thisOfSetFlag).toBe(w.combat);
  });
  it("a handler that throws is reported with its message and the next handler still runs; ok stays true", async () => {
    const w = world();
    w.handlers.applyErosionAuraTurnStart.mockImplementation(async () => { throw new Error("boom"); });
    const r = await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    expect(r.ok).toBe(true);
    expect(r.ran.find((x) => x.name === "applyErosionAuraTurnStart")).toEqual({ name: "applyErosionAuraTurnStart", error: "boom" });
    expect(w.handlers.runSustainedTurnStart).toHaveBeenCalledTimes(1);
  });
  it("a handler missing from the table is reported, not skipped silently, and does not stop the rest", async () => {
    const w = world({ handlerNames: START_HANDLERS.filter((n) => n !== "applyOverwhelmTurnStart") });
    const r = await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    expect(r.ran.find((x) => x.name === "applyOverwhelmTurnStart").error).toMatch(/no handler/);
    expect(w.handlers.runSustainedTurnStart).toHaveBeenCalled();
  });
  it("the lock: a second call while one is unresolved refuses, either hook, and a call after a throw succeeds", async () => {
    const w = world();
    let release;
    w.handlers.detonateDuePendingBlasts.mockImplementation(() => new Promise((r) => { release = r; }));
    const first = w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    await new Promise((r) => setTimeout(r, 0));
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "end" })).rejects.toThrow(/already running/);
    await expect(w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: { col: 1, row: 1 } })).rejects.toThrow(/already running/);
    release();
    await first;
    w.handlers.detonateDuePendingBlasts.mockImplementation(async () => { throw new Error("x"); });
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).resolves.toMatchObject({ ok: true });
    await expect(w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" })).resolves.toMatchObject({ ok: true });
  });
  it("messages lists only ids created during the call; notes are the whisper lines, capped", async () => {
    const w = world();
    w.handlers.runSustainedTurnStart.mockImplementation(async () => {
      w.messages.contents.push({ id: "m1", content: "<p>Public</p>", whisper: [] });
      for (let i = 0; i < MAX_NOTES + 5; i++) w.messages.contents.push({ id: `w${i}`, content: `<p>GM note ${i}</p>`, whisper: ["gm1"] });
    });
    const r = await w.api.runTurnHandlers("cb1", { combatantId: "k1", phase: "start" });
    expect(r.messages).toContain("m1");
    expect(r.messages).not.toContain("m0");
    expect(r.notes).toHaveLength(MAX_NOTES);
    expect(r.notes[0]).toBe("GM note 0");
  });
});

describe("combatView", () => {
  it("overrides only combatant/previous/round/turn and binds the rest to the real combat", () => {
    const real = { id: "c", round: 1, turn: 2, combatant: { id: "x" }, previous: null, name: "n", get who() { return this.id; }, method() { return this; } };
    const v = combatView(real, { current: { id: "y" }, previous: { combatantId: "z" }, round: 9, turn: 8 });
    expect(v.combatant.id).toBe("y");
    expect(v.previous.combatantId).toBe("z");
    expect(v.round).toBe(9);
    expect(v.turn).toBe(8);
    expect(v.who).toBe("c");
    expect(v.method()).toBe(real);
    expect(real.combatant.id).toBe("x");
  });
});

describe("views are read-only", () => {
  it("a write through either view throws and leaves the real object untouched", () => {
    const real = { id: "c", round: 1, turn: 2, combatant: null, previous: null };
    const v = combatView(real, { current: null, previous: null, round: 1, turn: 2 });
    expect(() => { "use strict"; v.round = 99; }).toThrow();
    expect(real.round).toBe(1);
    const doc = { id: "t", x: 1, y: 2 };
    const tv = tokenView(doc, { x: 5, y: 6 });
    expect(() => { "use strict"; tv.x = 99; }).toThrow();
    expect(() => { "use strict"; tv.name = "z"; }).toThrow();
    expect(doc).toEqual({ id: "t", x: 1, y: 2 });
  });
});

describe("runAuraEntry", () => {
  const cell = { col: 7, row: 4 };
  it("runs the production entry with a view of the token at the cell, before = its own position, and writes no token", async () => {
    const w = world();
    const tok = w.sc.tokens._map.get("t-k1");
    const r = await w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: cell });
    expect(w.entry.run).toHaveBeenCalledTimes(1);
    const [combat, view, before, core] = w.entry.run.mock.calls[0];
    expect(combat).toBe(w.combat);
    expect(view.x).toBe(700);
    expect(view.y).toBe(400);
    expect(view.id).toBe("t-k1");
    expect(before).toEqual({ x: 500, y: 500 });
    expect(core).toBe(w.entry.core);
    expect(tok.x).toBe(500);
    expect(tok.update).not.toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, tokenId: "t-k1", toCell: cell, round: 3, turn: 1 });
  });
  it.each([
    ["unknown token", { tokenId: "nope", toCell: cell }, /no token/],
    ["a token not on this combat", { tokenId: "t-stray", toCell: cell }, /not .*combat/],
    ["a non-integer cell", { tokenId: "t-k1", toCell: { col: 1.5, row: 2 } }, /toCell/],
    ["NaN", { tokenId: "t-k1", toCell: { col: NaN, row: 2 } }, /toCell/],
    ["a missing toCell", { tokenId: "t-k1" }, /toCell/],
    ["a negative cell", { tokenId: "t-k1", toCell: { col: -1, row: 2 } }, /toCell/],
    ["beyond the scene width", { tokenId: "t-k1", toCell: { col: 30, row: 2 } }, /toCell/],
    ["beyond the scene height", { tokenId: "t-k1", toCell: { col: 2, row: 20 } }, /toCell/],
  ])("refuses %s and runs nothing", async (_n, opts, re) => {
    const w = world();
    mkToken(w.sc, "t-stray", 100, 100);
    await expect(w.api.runAuraEntry("cb1", opts)).rejects.toThrow(re);
    expect(w.entry.run).not.toHaveBeenCalled();
  });
  it("refuses a token with a pending arrival record (positionOf differs from its document position)", async () => {
    const w = world();
    w.entry.positionOf = () => ({ x: 900, y: 500 });
    await expect(w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: cell })).rejects.toThrow(/pending/);
    expect(w.entry.run).not.toHaveBeenCalled();
  });
  it("a troop segment's token id resolves to the troop's combatant and is judged for that segment's token only", async () => {
    const w = world();
    const seg = mkToken(w.sc, "t-seg2", 800, 800, { actorId: "a1" });
    const owner = w.combatants[0];
    w.entry.combatantForTokenId = (c, id) => (id === "t-seg2" ? owner : null);
    await w.api.runAuraEntry("cb1", { tokenId: "t-seg2", toCell: cell });
    expect(w.entry.run).toHaveBeenCalledTimes(1);
    expect(w.entry.run.mock.calls[0][1].id).toBe("t-seg2");
    expect(w.entry.run.mock.calls[0][2]).toEqual({ x: 800, y: 800 });
    expect(seg.update).not.toHaveBeenCalled();
  });
  it("an entry that throws is reported (ok false, the message) and releases the lock", async () => {
    const w = world();
    w.entry.run.mockRejectedValueOnce(new Error("bad"));
    const r = await w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: cell });
    expect(r).toMatchObject({ ok: false, error: "bad" });
    await expect(w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: cell })).resolves.toMatchObject({ ok: true });
  });
  it("messages and notes come back as for runTurnHandlers", async () => {
    const w = world();
    w.entry.run.mockImplementation(async () => { w.messages.contents.push({ id: "n1", content: "<p>GM note</p>", whisper: ["gm"] }); });
    const r = await w.api.runAuraEntry("cb1", { tokenId: "t-k1", toCell: cell });
    expect(r.messages).toEqual(["n1"]);
    expect(r.notes).toEqual(["GM note"]);
  });
});

describe("tokenView", () => {
  it("overrides x and y only; everything else reads through and methods bind to the real document", () => {
    const doc = { id: "t", x: 1, y: 2, width: 2, parent: { id: "s" }, who() { return this.id; } };
    const v = tokenView(doc, { x: 300, y: 400 });
    expect([v.x, v.y, v.width, v.id, v.parent.id, v.who()]).toEqual([300, 400, 2, "t", "s", "t"]);
    expect([doc.x, doc.y]).toEqual([1, 2]);
  });
});

describe("the lists", () => {
  it("START and END lists are disjoint, EXCLUDED_HANDLERS holds neither, and the spec's names are present", () => {
    expect(START_HANDLERS).toEqual(["detonateDuePendingBlasts", "applyErosionAuraTurnStart", "runAuraEnterStartHalf", "applyOverwhelmTurnStart", "runSustainedTurnStart"]);
    expect(END_HANDLERS).toEqual(["runAuraOwnSaves", "runAuraEnterEndHalf", "clearMandibleFrenzyOnTurnEnd"]);
    for (const n of EXCLUDED_HANDLERS) expect([...START_HANDLERS, ...END_HANDLERS]).not.toContain(n);
    for (const n of ["maybeResolveCombat", "startTurnDancing", "emitTurnStart", "autoPlayCombatantTurnIfDue", "runImprisonedTurnStart", "runProximityTurnReactions", "runCreatureEventsTurnChange", "applyDuePendingReawakens", "runSaveOutcomeTurnStart", "expireImpalingGrabs"]) expect(EXCLUDED_HANDLERS).toContain(n);
  });
});
