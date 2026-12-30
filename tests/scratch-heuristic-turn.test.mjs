// #4284: module.api.testing.playHeuristicTurn. Live shapes: scene.getFlag("pf2e-dungeon-crawl", "holdAi" | "scratch") (scratch = { runId, createdAt, actorIds }), a scene named "zz...",
// `combat.combatants` a Collection-like with `.contents`, token documents with x/y, `game.messages` a Collection-like of { id, content }.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createHeuristicTurnApi, REFUSAL_MARKER, MAX_ACTIONS } from "../scripts/scratch-heuristic-turn.mjs";
import { refuseThrallTurn } from "../scripts/controlled-creature.mjs";

const MODULE = "pf2e-dungeon-crawl";
const scene = (over = {}) => {
  const flags = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: ["a1", "a2"] }, ...(over.flags ?? {}) };
  return { id: "sc1", name: over.name ?? "zz-scratch", getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: [], tokens: [], ...(over.rest ?? {}) };
};
const npc = (id = "k1", actorId = "a1", over = {}) => ({ id, name: `N-${id}`, isDefeated: false, token: { id: `t-${id}`, x: 100, y: 200 }, getFlag: () => undefined, actor: { id: actorId, type: "npc", hasPlayerOwner: false, ...(over.actor ?? {}) }, ...over.rest });

function world({ sc = scene(), current = npc(), extra = [] } = {}) {
  const combat = { id: "cb1", round: 2, turn: 0, scene: sc, combatants: { contents: [current, ...extra] }, combatant: current };
  const messages = { contents: [{ id: "m0", content: "old" }] };
  const settings = { get: vi.fn(), set: vi.fn() };
  globalThis.game = { combats: { get: (id) => (id === "cb1" ? combat : undefined) }, messages, settings };
  const play = vi.fn(async (_c, who, { onAction }) => {
    await onAction({ id: "stride:approach:x", type: "stride", summary: "Stride", cost: 1 }, "moved");
    who.token.x = 300;
    await onAction({ id: "strike:x", type: "strike", summary: "Strike", cost: 1 }, { degree: "success" });
    messages.contents.push({ id: "m1", content: "<p>strike card</p>" });
    combat.turn = 1;
  });
  const deps = { isGm: () => true, play, messages: () => messages.contents };
  return { combat, play, messages, settings, deps, api: createHeuristicTurnApi(deps) };
}

describe("guards: each refuses before anything is read or written", () => {
  const cases = [
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["no such combat", (w) => { globalThis.game.combats.get = () => undefined; }, /no combat/],
    ["no holdAi", (w) => { w.combat.scene = scene({ flags: { holdAi: false } }); }, /holdAi/],
    ["a real-play scene", (w) => { w.combat.scene = scene({ flags: { encounterScene: true } }); }, /real-play/],
    ["a scene not named zz", (w) => { w.combat.scene = scene({ name: "Dungeon" }); }, /zz/],
    ["a combatId argument that is not the current combatant", (w) => { w.opts = { combatantId: "other" }; }, /current combatant/],
    ["an actor not in scratch.actorIds", (w) => { w.combat.combatant.actor.id = "real"; }, /scratch/],
    ["a character", (w) => { w.combat.combatant.actor.type = "character"; }, /character|Party/],
    ["a Party member", (w) => { w.combat.combatant.actor.type = "party"; }, /character|Party/],
    ["a player-owned actor", (w) => { w.combat.combatant.actor.hasPlayerOwner = true; }, /player/],
    ["no current combatant", (w) => { w.combat.combatant = null; }, /current combatant/],
  ];
  for (const [name, mutate, re] of cases) {
    it(`${name}: throws "holdAi: ... refusing ..., nothing run"`, async () => {
      const w = world();
      mutate(w);
      const api = createHeuristicTurnApi(w.deps);
      const messagesSpy = vi.fn(() => w.messages.contents);
      w.deps.messages = messagesSpy;
      await expect(api.playHeuristicTurn("cb1", w.opts ?? {})).rejects.toThrow(/nothing run/);
      await expect(api.playHeuristicTurn("cb1", w.opts ?? {})).rejects.toThrow(re);
      expect(w.play).not.toHaveBeenCalled();
      expect(messagesSpy).not.toHaveBeenCalled();
      expect(w.settings.set).not.toHaveBeenCalled();
      expect(w.settings.get.mock.calls.filter(([, key]) => /agent/i.test(String(key)))).toEqual([]);
    });
  }
  it("a call already in flight is refused, and the first call still finishes", async () => {
    const w = world();
    let release;
    w.play.mockImplementation(() => new Promise((r) => { release = r; }));
    const first = w.api.playHeuristicTurn("cb1");
    await Promise.resolve();
    await expect(w.api.playHeuristicTurn("cb1")).rejects.toThrow(/already running/);
    release();
    await expect(first).resolves.toMatchObject({ ok: true });
  });
});

describe("a held scratch NPC plays one production turn", () => {
  it("calls play with (combat, combatant, { delayMs, onAction }) only and returns the plain-JSON result", async () => {
    const w = world();
    const r = await w.api.playHeuristicTurn("cb1", { delayMs: 5 });
    expect(w.play).toHaveBeenCalledTimes(1);
    const [c, who, opts] = w.play.mock.calls[0];
    expect(c).toBe(w.combat);
    expect(who).toBe(w.combat.combatant);
    expect(Object.keys(opts).sort()).toEqual(["delayMs", "onAction"]);
    expect(opts.delayMs).toBe(5);
    expect(r).toEqual({
      ok: true, ran: true, combatant: { id: "k1", name: "N-k1" },
      before: { round: 2, turn: 0, position: { x: 100, y: 200 } },
      after: { round: 2, turn: 1, position: { x: 300, y: 200 } },
      actions: [{ type: "stride", summary: "Stride", outcome: "moved" }, { type: "strike", summary: "Strike", outcome: "success" }],
      refused: false, messages: ["m1"], round: 2, turn: 1,
    });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
  it("without delayMs the production pace is used (no delayMs key at all)", async () => {
    const w = world();
    await w.api.playHeuristicTurn("cb1");
    expect("delayMs" in w.play.mock.calls[0][2]).toBe(false);
  });
  it("delayMs is clamped to 0-2000 and a non-number is dropped", async () => {
    for (const [given, want] of [[-5, 0], [99999, 2000], [12.7, 12], ["x", undefined], [NaN, undefined]]) {
      const w = world();
      await w.api.playHeuristicTurn("cb1", { delayMs: given });
      expect(w.play.mock.calls[0][2].delayMs, String(given)).toBe(want);
    }
  });
  it(`actions are capped at ${MAX_ACTIONS}`, async () => {
    const w = world();
    w.play.mockImplementation(async (_c, _w, { onAction }) => { for (let i = 0; i < 9; i += 1) await onAction({ type: "strike", summary: `S${i}` }, "ok"); });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.actions.map((a) => a.summary)).toEqual(["S0", "S1", "S2", "S3", "S4", "S5"]);
    expect(MAX_ACTIONS).toBe(6);
  });
  it("an outcome is a short string: a skipped result names why, a string stays, nothing is 'done'", async () => {
    const w = world();
    w.play.mockImplementation(async (_c, _w, { onAction }) => {
      await onAction({ type: "strike", summary: "a" }, { skipped: "no Strike in reach" });
      await onAction({ type: "seek", summary: "b" }, undefined);
      await onAction({ type: "strike", summary: "c" }, { degree: "criticalSuccess", extra: "x".repeat(500) });
    });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.actions.map((a) => a.outcome)).toEqual(["skipped: no Strike in reach", "done", "criticalSuccess"]);
  });
  it("a long outcome string is cut to 80 characters (added late: mutant M20 survived)", async () => {
    const w = world();
    w.play.mockImplementation(async (_c, _w, { onAction }) => { await onAction({ type: "stride", summary: "s" }, "y".repeat(300)); });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.actions[0].outcome).toHaveLength(80);
  });
  it("messages lists only the ids created during the call", async () => {
    const w = world();
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.messages).toEqual(["m1"]);
  });
  it("writes no setting and never reads the Agent Service URL (the real-play guard's own run-state read is the only get)", async () => {
    const w = world();
    await w.api.playHeuristicTurn("cb1");
    expect(w.settings.set).not.toHaveBeenCalled();
    expect(w.settings.get.mock.calls.filter(([, key]) => /agent|url/i.test(String(key)))).toEqual([]);
    expect(w.settings.get.mock.calls.every(([mod]) => mod === MODULE)).toBe(true);
  });
  it("a throw from play rethrows and clears the in-flight flag", async () => {
    const w = world();
    w.play.mockRejectedValueOnce(new Error("boom"));
    await expect(w.api.playHeuristicTurn("cb1")).rejects.toThrow("boom");
    await expect(w.api.playHeuristicTurn("cb1")).resolves.toMatchObject({ ok: true });
  });
  it("a failing action record never stops the turn", async () => {
    const w = world();
    w.play.mockImplementation(async (_c, _w, { onAction }) => { await onAction(null, null); await onAction({ type: "strike", summary: "ok" }, "ok"); });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.actions.at(-1).summary).toBe("ok");
  });
});

describe("refused: derived from the thrall refusal note", () => {
  it("a note created during the call carrying the marker sets refused true", async () => {
    const w = world();
    w.play.mockImplementation(async () => { w.messages.contents.push({ id: "m9", content: `<p ${REFUSAL_MARKER}><strong>N</strong> refuses an obviously self-destructive order and does not act.</p>` }); });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.refused).toBe(true);
    expect(r.messages).toEqual(["m9"]);
  });
  it("a marked note that was already in the chat before the call does not count", async () => {
    const w = world();
    w.messages.contents.push({ id: "old2", content: `<p ${REFUSAL_MARKER}>refuses</p>` });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.refused).toBe(false);
  });
  it("the real refuseThrallTurn note carries the marker (end-to-end with the production note)", async () => {
    const w = world();
    const thrallFlags = { controlled: { controllerId: "boss", key: "k", kind: "unlimited" } };
    const boss = npc("boss", "a2");
    w.combat.combatant.getFlag = (m, k) => (m === MODULE ? thrallFlags[k] : undefined);
    w.combat.combatants.contents.push(boss);
    w.play.mockImplementation(async (combat, who) => {
      await refuseThrallTurn(combat, who, { post: (html) => { w.messages.contents.push({ id: "note", content: html }); }, endTurn: async () => {} });
    });
    const r = await w.api.playHeuristicTurn("cb1");
    expect(r.refused).toBe(true);
    expect(r.messages).toEqual(["note"]);
  });
  it("the hook never calls the thrall filter itself", () => {
    const src = readFileSync(new URL("../scripts/scratch-heuristic-turn.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/heuristicThrallOrders|withThrallOrders|thrallCandidateFilter/);
  });
});

describe("wiring", () => {
  it("module.mjs passes the production playHeuristicTurn into the testing API's extraApi", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ createHeuristicTurnApi \} from "\.\/scratch-heuristic-turn\.mjs";/);
    expect(src).toMatch(/\.\.\.createHeuristicTurnApi\(\{ play: playHeuristicTurn \}\)/);
  });
});
