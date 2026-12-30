// #4316: module.api.testing.disableHazard. Live shapes: scene.getFlag("pf2e-dungeon-crawl", "holdAi" | "scratch") (scratch = { runId, createdAt, actorIds }), scene named "zz...",
// scene.tokens a Collection-like (.contents, .find) of unlinked hazard tokens with flags trapHazard / trapSpent and an actor flag trapTriggered, game.actors.party.members,
// game.messages a Collection-like of { id, content, whisper, rolls: [{ total }] }; the attempt resolves { disabled, outcome, dc, skill } or null.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createDisableHazardApi, MAX_NOTES } from "../scripts/scratch-disable-hazard.mjs";

const MODULE = "pf2e-dungeon-crawl";
const flagsOf = (flags) => (m, k) => (m === MODULE ? flags[k] : undefined);
function hazardToken(id, { spent = false, triggered = false, name = "Dance of Death", slot = true } = {}) {
  const tokenFlags = { trapHazard: true, ...(slot ? { dungeonSlot: 2 } : {}), ...(spent ? { trapSpent: true } : {}) };
  const actorFlags = { ...(triggered ? { trapTriggered: true } : {}) };
  const tok = { id, getFlag: flagsOf(tokenFlags), setSpent: () => { tokenFlags.trapSpent = true; }, actor: { id: `ha-${id}`, name, getFlag: flagsOf(actorFlags), setTriggered: () => { actorFlags.trapTriggered = true; } } };
  return tok;
}
function world({ flags = {}, name = "zz-scratch run", tokens = [hazardToken("h1")], actor = {}, party = [] } = {}) {
  const sflags = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: ["a1"] }, ...flags };
  const scene = { id: "sc1", name, getFlag: flagsOf(sflags), tiles: { contents: [] }, tokens: { contents: tokens, find: (f) => tokens.find(f), [Symbol.iterator]: () => tokens[Symbol.iterator]() } };
  const attempter = { id: "a1", type: "npc", hasPlayerOwner: false, skills: { thievery: {} }, ...actor };
  const messages = { contents: [{ id: "m0", content: "old", whisper: [] }] };
  const settings = { get: vi.fn(), set: vi.fn() };
  const combat = { id: "cb1", scene, round: 2, turn: 0 };
  globalThis.game = { scenes: { get: (id) => (id === "sc1" ? scene : undefined) }, actors: { get: (id) => (id === "a1" ? attempter : id === "p1" ? { id: "p1", type: "npc", skills: { thievery: {} } } : undefined), party: { members: party } }, messages, settings, combats: { contents: [combat] } };
  const attempt = vi.fn(async () => {
    messages.contents.push({ id: "m1", content: "<p>Thievery <b>check</b></p>", whisper: [], rolls: [{ total: 24 }] }, { id: "m2", content: "<p>GM &amp; note</p>", whisper: ["gm1"] });
    tokens[0].setSpent();
    return { disabled: true, outcome: "success", dc: 20, skill: "thievery" };
  });
  const deps = { isGm: () => true, attempt, messages: () => messages.contents };
  return { scene, attempter, messages, settings, attempt, deps, tokens, api: createDisableHazardApi(deps) };
}

describe("guards refuse before attempt is called", () => {
  const cases = [
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["no such scene", (w) => { w.sceneId = "nope"; }, /no scene/],
    ["no holdAi", (w) => { w.scene.getFlag = flagsOf({ scratch: { runId: "r", actorIds: ["a1"] } }); }, /holdAi/],
    ["a real-play scene", (w) => { w.scene.getFlag = flagsOf({ holdAi: true, encounterScene: true, scratch: { runId: "r", actorIds: ["a1"] } }); }, /real-play/],
    ["a scene not named zz", (w) => { w.scene.name = "Dungeon"; }, /zz/],
    ["no skill given", (w) => { w.opts = { actorId: "a1" }; }, /skill/],
    ["no actor given", (w) => { w.opts = { skill: "thievery" }; }, /actorId/],
    ["an actor that does not exist", (w) => { w.opts = { actorId: "ghost", skill: "thievery" }; }, /actor/],
    ["an actor not in scratch.actorIds", (w) => { w.opts = { actorId: "p1", skill: "thievery" }; }, /scratch/],
    ["a character", (w) => { w.attempter.type = "character"; }, /character|Party/],
    ["a Party member", (w) => { globalThis.game.actors.party.members = [w.attempter]; }, /Party/],
    ["a player-owned actor", (w) => { w.attempter.hasPlayerOwner = true; }, /player/],
    ["no live hazard (spent)", (w) => { w.tokens[0].setSpent(); }, /none/],
    ["no live hazard (already triggered)", (w) => { w.tokens[0].actor.setTriggered(); }, /none/],
    ["two live hazards", (w) => { w.tokens.push(hazardToken("h2")); }, /ambiguous/],
    ["a hazardTokenId naming another token", (w) => { w.opts = { actorId: "a1", skill: "thievery", hazardTokenId: "zzz" }; }, /hazardTokenId/],
  ];
  for (const [name, mutate, re] of cases) {
    it(`${name}`, async () => {
      const w = world();
      mutate(w);
      const api = createDisableHazardApi(w.deps);
      const opts = w.opts ?? { actorId: "a1", skill: "thievery" };
      await expect(api.disableHazard(w.sceneId ?? "sc1", opts)).rejects.toThrow(/nothing run/);
      await expect(api.disableHazard(w.sceneId ?? "sc1", opts)).rejects.toThrow(re);
      expect(w.attempt).not.toHaveBeenCalled();
      expect(w.settings.set).not.toHaveBeenCalled();
      // the shared guard's own real-play check reads the dungeonRuns setting (and nothing else); the hook reads no other setting
      expect(w.settings.get.mock.calls.every(([m, k]) => m === MODULE && k === "dungeonRuns")).toBe(true);
    });
  }
  it("a call already in flight refuses a second, and a throw inside the attempt clears the flag", async () => {
    const w = world();
    let release;
    w.attempt.mockImplementationOnce(() => new Promise((r) => { release = () => r({ disabled: false, outcome: "failure", dc: 20, skill: "thievery" }); }));
    const first = w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" });
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).rejects.toThrow(/already running/);
    release(); await first;
    w.attempt.mockImplementationOnce(async () => { throw new Error("boom"); });
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).rejects.toThrow("boom");
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).resolves.toMatchObject({ ok: true });
  });
});

describe("a disable attempt", () => {
  it("calls the production attempt as attempt(sceneId, actorId, skill, {}) with no requestingUserId", async () => {
    const w = world();
    await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" });
    expect(w.attempt).toHaveBeenCalledTimes(1);
    expect(w.attempt.mock.calls[0]).toEqual(["sc1", "a1", "thievery", {}]);
    expect("requestingUserId" in w.attempt.mock.calls[0][3]).toBe(false);
  });
  it("a success: result with the roll total, spent true, the hazard, only the created messages and their text", async () => {
    const w = world();
    const r = await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" });
    expect(r).toMatchObject({ ok: true, ran: true, hazard: { id: "h1", name: "Dance of Death" }, result: { outcome: "success", total: 24, dc: 20, disabled: true, skill: "thievery" }, spent: true, triggered: false, messages: ["m1", "m2"], round: 2, turn: 0 });
    expect(r.notes).toEqual(["Thievery check", "GM & note"]);
    expect(w.settings.set).not.toHaveBeenCalled();
  });
  it("a critical failure reports triggered true; a failure reports spent false", async () => {
    const w = world();
    w.attempt.mockImplementationOnce(async () => { w.tokens[0].actor.setTriggered(); return { disabled: false, outcome: "criticalFailure", dc: 20, skill: "thievery" }; });
    expect(await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).toMatchObject({ triggered: true, result: { outcome: "criticalFailure", total: null } });
    const w2 = world();
    w2.attempt.mockImplementationOnce(async () => ({ disabled: false, outcome: "failure", dc: 20, skill: "thievery" }));
    expect(await w2.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).toMatchObject({ spent: false, triggered: false });
  });
  it("a null return is ran false with a reason: no-skill when the actor lacks the skill, in-flight otherwise", async () => {
    const w = world({ actor: { skills: {} } });
    w.attempt.mockImplementationOnce(async () => null);
    expect(await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).toMatchObject({ ok: true, ran: false, reason: "no-skill", result: null, messages: [] });
    const w2 = world();
    w2.attempt.mockImplementationOnce(async () => null);
    expect(await w2.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).toMatchObject({ ran: false, reason: "in-flight" });
  });
  it("a hazardTokenId naming the one live hazard is accepted", async () => {
    const w = world();
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery", hazardTokenId: "h1" })).resolves.toMatchObject({ ran: true });
  });
  it("notes are capped and round/turn are null with no combat on the scene", async () => {
    const w = world();
    globalThis.game.combats.contents = [];
    w.attempt.mockImplementationOnce(async () => {
      for (let i = 0; i < 20; i++) w.messages.contents.push({ id: `x${i}`, content: `<p>line ${i}</p>`, whisper: [] });
      return { disabled: false, outcome: "failure", dc: 20, skill: "thievery" };
    });
    const r = await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" });
    expect(r.notes).toHaveLength(MAX_NOTES);
    expect(r).toMatchObject({ round: null, turn: null });
  });
});

describe("a hand-placed hazard (no dungeonSlot flag) on a plain scene (added late: mutant 4 survived behind the real-play check)", () => {
  it("runs on a zz scene and refuses a scene not named zz, naming the zz rule", async () => {
    const ok = world({ tokens: [hazardToken("h1", { slot: false })] });
    await expect(ok.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).resolves.toMatchObject({ ran: true });
    const bad = world({ tokens: [hazardToken("h1", { slot: false })], name: "Hall" });
    await expect(bad.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).rejects.toThrow(/not named "zz/);
    expect(bad.attempt).not.toHaveBeenCalled();
  });
  it("the roll total comes from the LAST message that carries a roll (added late: mutant 23 survived)", async () => {
    const w = world();
    w.attempt.mockImplementationOnce(async () => {
      w.messages.contents.push({ id: "r1", content: "<p>a</p>", whisper: [], rolls: [{ total: 3 }] }, { id: "r2", content: "<p>b</p>", whisper: [], rolls: [{ total: 17 }] });
      return { disabled: false, outcome: "failure", dc: 20, skill: "thievery" };
    });
    expect((await w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).result.total).toBe(17);
  });
});

describe("the scratch dungeon route and the source", () => {
  it("a scratch DUNGEON scene (dungeonRuns entry, tiles, slot tokens) is accepted; a real dungeon scene is refused (#4284 shape)", async () => {
    const w = world();
    const tile = { getFlag: (m, k) => (m === MODULE && k === "dungeonRoomBuilt" ? { room: 1 } : undefined) };
    w.scene.tiles = { contents: [tile], [Symbol.iterator]: () => [tile][Symbol.iterator]() };
    globalThis.game.settings.get = (m, k) => (m === MODULE && k === "dungeonRuns" ? { sc1: { level: 1 } } : undefined);
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).resolves.toMatchObject({ ran: true });
    w.scene.name = "Dungeon L1";
    w.scene.getFlag = flagsOf({ holdAi: true, scratch: { runId: "r", actorIds: ["a1"] } });
    await expect(w.api.disableHazard("sc1", { actorId: "a1", skill: "thievery" })).rejects.toThrow(/real-play|zz/);
  });
  it("the module calls attempt and nothing in dungeon-combat, and reads no setting", () => {
    const src = readFileSync(new URL("../scripts/scratch-disable-hazard.mjs", import.meta.url), "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join("\n");
    expect(src).not.toMatch(/dungeon-combat|settings\.(get|set)|requestingUserId/);
  });
  it("module.mjs imports the leaf and spreads it into the scratch API with the production attempt", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ createDisableHazardApi \} from "\.\/scratch-disable-hazard\.mjs";/);
    expect(src).toMatch(/\.\.\.createDisableHazardApi\(\{ attempt: attemptTrapDisableForScene \}\)/);
  });
});
