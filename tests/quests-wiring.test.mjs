// #4270 Task 3 wiring: the real markRoomOutcome / applyQuestEvent (dungeon-runner.mjs), the quest foe (quest-foe.mjs) and the defeat hook, with live shapes:
// run state in the dungeonRuns setting (plain JSON), tokens with getFlag/setFlag/update, a Combatant's `changes.defeated`. Names are made up.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRun, markRoomOutcome, advanceToRoom, getRunState, replaceRunState, applyQuestEvent } from "../scripts/dungeon-runner.mjs";
import { markQuestFoe, handleQuestFoeDefeated, QUEST_FOE_FLAG } from "../scripts/quest-foe.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";

registerGenerator(DefaultGenerator);
const MODULE = "pf2e-dungeon-crawl";

function settingsStub() {
  let store = { dungeonRuns: {} };
  return { get: (_m, k) => (store[k] === undefined ? undefined : JSON.parse(JSON.stringify(store[k]))), set: (_m, k, v) => { store = { ...store, [k]: JSON.parse(JSON.stringify(v)) }; } };
}

// A run whose first real room carries a beat and (optionally) side goals; `quests` is stored exactly as startDungeonRun stores it.
async function runWith(quests, settingsRef = settingsStub()) {
  await createRun({ sceneId: "s", roomCount: 5, seed: "fixed" }, { settingsRef });
  const st = getRunState("s", { settingsRef });
  const first = st.edges[st.currentRoomId][0];
  await advanceToRoom({ sceneId: "s", roomId: first }, { settingsRef });
  const cur = getRunState("s", { settingsRef });
  await replaceRunState("s", { ...cur, quests: quests?.(cur.currentRoomId, cur) }, { settingsRef });
  return { settingsRef, roomId: cur.currentRoomId, goalId: Object.values(cur.rooms).find((r) => r.isGoal)?.id ?? cur.rooms.at?.(-1)?.id };
}
const plan = (roomId, side = []) => ({ version: 1, main: { title: "T", giver: "G", story: "S", beats: [{ id: "beat-0", roomId, text: "a", gathered: false }], rewardPaid: false }, side });

describe("markRoomOutcome reports room resolutions to the quest plan (#4270)", () => {
  it("a successful resolution gathers the room's beat (once) and persists it", async () => {
    const { settingsRef, roomId } = await runWith((id) => plan(id));
    await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
    expect(getRunState("s", { settingsRef }).quests.main.beats[0]).toMatchObject({ roomId, gathered: true });
  });
  it("a FAILED resolution never gathers the beat", async () => {
    const { settingsRef } = await runWith((id) => plan(id));
    await markRoomOutcome({ sceneId: "s", succeeded: false }, { settingsRef });
    expect(getRunState("s", { settingsRef }).quests.main.beats[0].gathered).toBe(false);
  });
  it("a double resolution (the double-click guard) leaves one gather and no second event", async () => {
    const { settingsRef } = await runWith((id) => plan(id));
    const apply = vi.fn(applyQuestEvent);
    await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef, applyQuestEvent: apply });
    await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef, applyQuestEvent: apply });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0][1]).toMatchObject({ type: "roomResolved", succeeded: true });
  });
  it("a throwing quest hook never stops the room resolving (logged as #4270)", async () => {
    const { settingsRef } = await runWith((id) => plan(id));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { state, effectKey } = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef, applyQuestEvent: async () => { throw new Error("boom"); } });
    expect(effectKey).toBeTruthy();
    expect(state.history).toHaveLength(1);
    expect(err.mock.calls.flat().join(" ")).toContain("#4270");
    err.mockRestore();
  });
  it("a run without state.quests (an old run, a scratch run) behaves exactly as before: no quests key appears", async () => {
    const { settingsRef } = await runWith(undefined);
    const before = getRunState("s", { settingsRef });
    const { state } = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
    expect("quests" in state).toBe(false);
    expect(state.history).toHaveLength(before.history.length + 1);
  });
  it("the boss room resolving succeeded reports bossDefeated (the main reward's cue); failing it does not", async () => {
    for (const [succeeded, expected] of [[true, true], [false, false]]) {
      const { settingsRef } = await runWith((id) => plan(id));
      const st = getRunState("s", { settingsRef });
      const goal = Object.values(st.rooms).find((r) => r.isGoal);
      await replaceRunState("s", { ...st, currentRoomId: goal.id }, { settingsRef });
      const apply = vi.fn(async () => []);
      await markRoomOutcome({ sceneId: "s", succeeded }, { settingsRef, applyQuestEvent: apply });
      expect(apply.mock.calls.map((c) => c[1].type)).toEqual(succeeded ? ["roomResolved", "bossDefeated"] : ["roomResolved"]);
      expect(expected).toBe(succeeded);
    }
  });
});

describe("applyQuestEvent", () => {
  it("persists the reducer's result and returns its changes; an unknown scene or an old run is a quiet no-op", async () => {
    const { settingsRef, roomId } = await runWith((id) => plan(id));
    const changes = await applyQuestEvent("s", { type: "roomResolved", roomId, succeeded: true, kind: "narrative" }, { settingsRef });
    expect(changes).toEqual([{ kind: "beat", id: "beat-0" }]);
    expect(await applyQuestEvent("s", { type: "roomResolved", roomId, succeeded: true }, { settingsRef })).toEqual([]);
    expect(await applyQuestEvent("nope", { type: "bossDefeated" }, { settingsRef })).toEqual([]);
    const old = await runWith(undefined, settingsStub());
    expect(await applyQuestEvent("s", { type: "bossDefeated" }, { settingsRef: old.settingsRef })).toEqual([]);
  });
});

// ---- the named foe
const token = (id, slot, { type = "npc", name = id } = {}) => {
  const flags = { dungeonSlot: slot };
  const t = { id, name, actor: { type, name }, parent: { id: "s" }, getFlag: vi.fn((m, k) => (m === MODULE ? flags[k] : undefined)), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }), update: vi.fn(async (d) => { if (d.name) t.name = d.name; }) };
  return t;
};
const sceneOf = (tokens) => ({ id: "s", tokens: { filter: (f) => tokens.filter(f), contents: tokens } });

describe("the named foe (#4270)", () => {
  let settingsRef, roomId;
  beforeEach(async () => {
    const side = (room) => [{ id: "side-0", type: "foe", roomId: room, text: "f", done: false, paidGp: null }];
    ({ settingsRef, roomId } = await runWith((id) => plan("elsewhere", side(id))));
  });
  it("flags exactly ONE creature of the bound combat room, deterministically, changing no statistic (name suffix only)", async () => {
    const a = token("a", roomId), b = token("b", roomId), c = token("c", roomId), other = token("z", "some-other-room");
    const r = await markQuestFoe(sceneOf([a, b, c, other]), roomId, { settingsRef });
    const flagged = [a, b, c, other].filter((t) => t.setFlag.mock.calls.length);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).not.toBe(other);
    expect(flagged[0].setFlag).toHaveBeenCalledWith(MODULE, QUEST_FOE_FLAG, { roomId });
    expect(flagged[0].update.mock.calls[0][0]).toEqual({ name: expect.stringMatching(/\(Quest\)$/) });
    expect(r.id).toBe(flagged[0].id);
    const again = await markQuestFoe(sceneOf([token("a", roomId), token("b", roomId), token("c", roomId)]), roomId, { settingsRef });
    expect(again.id).toBe(r.id); // the same pick for the same run and room
  });
  it("is idempotent: a token already flagged is left alone and no second one is flagged", async () => {
    const a = token("a", roomId), b = token("b", roomId);
    await a.setFlag(MODULE, QUEST_FOE_FLAG, { roomId });
    a.setFlag.mockClear();
    const r = await markQuestFoe(sceneOf([a, b]), roomId, { settingsRef });
    expect(r.id).toBe("a");
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(b.setFlag).not.toHaveBeenCalled();
  });
  it("does nothing for a room with no open foe goal, a hazard-only room, an old run, or an empty room", async () => {
    const t = token("a", "other-room");
    expect(await markQuestFoe(sceneOf([t]), "other-room", { settingsRef })).toBeNull();
    const hz = token("h", roomId, { type: "hazard" });
    expect(await markQuestFoe(sceneOf([hz]), roomId, { settingsRef })).toBeNull();
    expect(await markQuestFoe(sceneOf([]), roomId, { settingsRef })).toBeNull();
    const old = await runWith(undefined, settingsStub());
    expect(await markQuestFoe(sceneOf([token("a", old.roomId)]), old.roomId, { settingsRef: old.settingsRef })).toBeNull();
  });
  it("defeating the flagged creature completes the foe goal once (the updateCombatant hook body, active GM only)", async () => {
    const a = token("a", roomId);
    await markQuestFoe(sceneOf([a]), roomId, { settingsRef });
    const combatant = { token: a, combat: { scene: { id: "s" } } };
    const apply = vi.fn(async () => []);
    globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
    await handleQuestFoeDefeated(combatant, { defeated: true }, { applyQuestEvent: apply, settingsRef });
    expect(apply).toHaveBeenCalledWith("s", { type: "foeDefeated", roomId, tokenId: "a" }, expect.anything());
    apply.mockClear();
    await handleQuestFoeDefeated(combatant, { initiative: 4 }, { applyQuestEvent: apply, settingsRef }); // not a defeat
    await handleQuestFoeDefeated({ token: token("plain", roomId), combat: { scene: { id: "s" } } }, { defeated: true }, { applyQuestEvent: apply, settingsRef }); // not the quest foe
    expect(apply).not.toHaveBeenCalled();
    globalThis.game = { users: { activeGM: { isSelf: false } }, user: { isGM: false } };
    await handleQuestFoeDefeated(combatant, { defeated: true }, { applyQuestEvent: apply, settingsRef }); // a non-GM client never writes
    expect(apply).not.toHaveBeenCalled();
  });
  it("end to end: the real reducer marks the foe goal done and a second defeat changes nothing", async () => {
    const a = token("a", roomId);
    await markQuestFoe(sceneOf([a]), roomId, { settingsRef });
    globalThis.game = { users: { activeGM: { isSelf: true } }, user: { isGM: true } };
    const combatant = { token: a, combat: { scene: { id: "s" } } };
    await handleQuestFoeDefeated(combatant, { defeated: true }, { settingsRef });
    expect(getRunState("s", { settingsRef }).quests.side[0].done).toBe(true);
    await handleQuestFoeDefeated(combatant, { defeated: true }, { settingsRef });
    expect(getRunState("s", { settingsRef }).quests.side[0].done).toBe(true);
  });
});
