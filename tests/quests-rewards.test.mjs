// #4270 Task 4: quest rewards. Pure arithmetic (quests.mjs) and the payment (quest-rewards.mjs) against the real run state in a settings stub and the real
// markRoomOutcome -> applyQuestEvent chain. gp comes from the injected treasure-table function (lootGpForTreasureRoom in production). Made-up names.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mainRewardGp, sideRewardGp } from "../scripts/quests.mjs";
import { payQuestRewards, handleQuestChanges } from "../scripts/quest-rewards.mjs";
import { lootGpForTreasureRoom } from "../scripts/dungeon-deck.mjs";
import { createRun, markRoomOutcome, advanceToRoom, getRunState, replaceRunState, applyQuestEvent, setQuestChangeHandler } from "../scripts/dungeon-runner.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";

registerGenerator(DefaultGenerator);

// A stand-in treasure table: 100 gp per party level at the goal room, 40 gp per party level elsewhere (so halves and floors are visible).
const lootGp = ({ partyLevel, isGoal }) => partyLevel * (isGoal ? 100 : 40);

describe("reward arithmetic (#4270)", () => {
  const base = { partyLevel: 3, rank: 4, maxRank: 4 };
  it("the main reward is the boss room's full treasure figure times beats gathered / total, rounded down", () => {
    expect(mainRewardGp({ ...base, beatsGathered: 4, beatsTotal: 4, lootGp })).toBe(300);
    expect(mainRewardGp({ ...base, beatsGathered: 2, beatsTotal: 4, lootGp })).toBe(150);
    expect(mainRewardGp({ ...base, beatsGathered: 1, beatsTotal: 3, lootGp })).toBe(100);
    expect(mainRewardGp({ ...base, beatsGathered: 2, beatsTotal: 3, lootGp })).toBe(200);
    expect(mainRewardGp({ partyLevel: 1, rank: 1, maxRank: 1, beatsGathered: 1, beatsTotal: 3, lootGp })).toBe(33); // floor(100 / 3)
  });
  it("nothing extra at 0 beats, and bad input pays nothing", () => {
    expect(mainRewardGp({ ...base, beatsGathered: 0, beatsTotal: 3, lootGp })).toBe(0);
    expect(mainRewardGp({ ...base, beatsGathered: 0, beatsTotal: 0, lootGp })).toBe(0);
    expect(mainRewardGp({ ...base, beatsGathered: 5, beatsTotal: 3, lootGp })).toBe(300); // never more than the full figure
    expect(mainRewardGp({ ...base, beatsGathered: 2, beatsTotal: 4, lootGp: () => NaN })).toBe(0);
  });
  it("the table is asked for the boss room (isGoal) with the run's depth", () => {
    const spy = vi.fn(lootGp);
    mainRewardGp({ partyLevel: 5, rank: 7, maxRank: 9, beatsGathered: 1, beatsTotal: 1, lootGp: spy });
    expect(spy).toHaveBeenCalledWith({ partyLevel: 5, rank: 7, maxRank: 9, isGoal: true });
  });
  it("a side reward is half the treasure figure at the room's own depth, rounded down, minimum 1 gp", () => {
    expect(sideRewardGp({ partyLevel: 3, rank: 1, maxRank: 4, lootGp })).toBe(60);
    expect(sideRewardGp({ partyLevel: 1, rank: 1, maxRank: 4, lootGp })).toBe(20);
    expect(sideRewardGp({ partyLevel: 1, rank: 1, maxRank: 4, lootGp: () => 1 })).toBe(1); // floor(0.5) = 0 -> the minimum
    expect(sideRewardGp({ partyLevel: 1, rank: 1, maxRank: 4, lootGp: () => 0 })).toBe(1);
    expect(sideRewardGp({ partyLevel: 1, rank: 1, maxRank: 4, lootGp: () => NaN })).toBe(1);
  });
  it("the real treasure table feeds both: a boss figure above a shallow room's", () => {
    const real = { partyLevel: 4, maxRank: 6, lootGp: lootGpForTreasureRoom };
    expect(mainRewardGp({ ...real, rank: 6, beatsGathered: 3, beatsTotal: 3 })).toBe(lootGpForTreasureRoom({ partyLevel: 4, rank: 6, maxRank: 6, isGoal: true }));
    expect(sideRewardGp({ ...real, rank: 1 })).toBe(Math.max(1, Math.floor(lootGpForTreasureRoom({ partyLevel: 4, rank: 1, maxRank: 6, isGoal: false }) / 2)));
  });
});

function settingsStub() {
  let store = { dungeonRuns: {} };
  return { get: (_m, k) => (store[k] === undefined ? undefined : JSON.parse(JSON.stringify(store[k]))), set: (_m, k, v) => { store = { ...store, [k]: JSON.parse(JSON.stringify(v)) }; } };
}

// A run with a 3-beat main quest and one side goal: live shape, stored as startDungeonRun stores it.
async function runWith({ gathered = [true, true, false], sideDone = true, paidGp = null, rewardPaid = false, noQuests = false } = {}) {
  const settingsRef = settingsStub();
  await createRun({ sceneId: "s", roomCount: 6, seed: "fixed" }, { settingsRef });
  const st = getRunState("s", { settingsRef });
  const ids = Object.keys(st.layoutPositionByRoomId ?? {}).length ? Object.keys(st.layoutPositionByRoomId) : (Array.isArray(st.rooms) ? st.rooms.map((r) => r.id) : Object.keys(st.rooms));
  const rooms = Array.isArray(st.rooms) ? st.rooms : Object.values(st.rooms);
  const real = rooms.filter((r) => r.kind !== "safe_entry" && r.kind !== "safe_rest" && !r.isGoal);
  const goal = rooms.find((r) => r.isGoal);
  const positions = Object.fromEntries(rooms.map((r, i) => [r.id, { rank: i, col: 0 }]));
  const quests = noQuests ? undefined : {
    version: 1,
    main: { title: "T", giver: "G", story: "S", beats: gathered.map((g, i) => ({ id: `beat-${i}`, roomId: real[i].id, text: "b", gathered: g })), rewardPaid },
    side: [{ id: "side-0", type: "item", roomId: real[3].id, text: "i", done: sideDone, paidGp }],
  };
  await replaceRunState("s", { ...st, layoutPositionByRoomId: positions, maxRank: rooms.length - 1, quests }, { settingsRef });
  return { settingsRef, goalId: goal.id, sideRoomId: real[3].id, rankOf: (id) => positions[id].rank, maxRank: rooms.length - 1 };
}
const mkDeps = (settingsRef, over = {}) => ({ settingsRef, lootGp, partyLevel: async () => 3, addCoins: vi.fn(async () => {}), post: vi.fn(async () => {}), ...over });
const quests = (settingsRef) => getRunState("s", { settingsRef }).quests;

beforeEach(() => { globalThis.game = { actors: { party: { id: "party" } }, i18n: { format: (k, d) => `${k}:${JSON.stringify(d)}` } }; });

describe("payQuestRewards (#4270)", () => {
  it("the boss change pays the main reward once, scaled by the beats gathered (2 of 3), and records rewardPaid", async () => {
    const w = await runWith();
    const deps = mkDeps(w.settingsRef);
    const paid = await payQuestRewards("s", [{ kind: "main", id: "boss" }], deps);
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
    expect(deps.addCoins).toHaveBeenCalledWith(200); // floor(300 * 2 / 3): the boss figure 100 x level 3
    expect(paid).toEqual([{ kind: "main", id: "boss", gp: 200 }]);
    expect(quests(w.settingsRef).main.rewardPaid).toBe(true);
    expect(deps.post).toHaveBeenCalledTimes(1);
    // the boss-defeat hook firing twice, and a reload, never repay
    expect(await payQuestRewards("s", [{ kind: "main", id: "boss" }], deps)).toEqual([]);
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
  });
  it("all beats gathered pays the full figure; no beats pays nothing, posts no card, and is marked so it never repays", async () => {
    const full = await runWith({ gathered: [true, true, true] });
    const d1 = mkDeps(full.settingsRef);
    await payQuestRewards("s", [{ kind: "main", id: "boss" }], d1);
    expect(d1.addCoins).toHaveBeenCalledWith(300);
    const none = await runWith({ gathered: [false, false, false] });
    const d2 = mkDeps(none.settingsRef);
    expect(await payQuestRewards("s", [{ kind: "main", id: "boss" }], d2)).toEqual([]);
    expect(d2.addCoins).not.toHaveBeenCalled();
    expect(d2.post).not.toHaveBeenCalled();
    expect(quests(none.settingsRef).main.rewardPaid).toBe(true);
  });
  it("uses the boss room's depth, not the side room's", async () => {
    const w = await runWith({ gathered: [true, true, true] });
    const spy = vi.fn(lootGp);
    await payQuestRewards("s", [{ kind: "main", id: "boss" }], mkDeps(w.settingsRef, { lootGp: spy }));
    expect(spy).toHaveBeenCalledWith({ partyLevel: 3, rank: w.rankOf(w.goalId), maxRank: w.maxRank, isGoal: true });
  });
  it("a completed side quest pays half the figure at its own room's depth (min 1), once, and records paidGp", async () => {
    const w = await runWith();
    const deps = mkDeps(w.settingsRef);
    const paid = await payQuestRewards("s", [{ kind: "side", id: "side-0" }], deps);
    expect(deps.addCoins).toHaveBeenCalledWith(60); // floor(120 / 2)
    expect(paid).toEqual([{ kind: "side", id: "side-0", gp: 60 }]);
    expect(quests(w.settingsRef).side[0].paidGp).toBe(60);
    expect(await payQuestRewards("s", [{ kind: "side", id: "side-0" }], deps)).toEqual([]);
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
  });
  it("a side quest not done, an unknown id, or already paid (a reload) pays nothing", async () => {
    const notDone = await runWith({ sideDone: false });
    const d1 = mkDeps(notDone.settingsRef);
    expect(await payQuestRewards("s", [{ kind: "side", id: "side-0" }, { kind: "side", id: "nope" }], d1)).toEqual([]);
    const paid = await runWith({ paidGp: 60, rewardPaid: true });
    const d2 = mkDeps(paid.settingsRef);
    expect(await payQuestRewards("s", [{ kind: "side", id: "side-0" }, { kind: "main", id: "boss" }], d2)).toEqual([]);
    expect(d2.addCoins).not.toHaveBeenCalled();
  });
  it("two concurrent calls for the same change pay once (the claim is recorded before the coins move)", async () => {
    const w = await runWith();
    const deps = mkDeps(w.settingsRef, { addCoins: vi.fn(() => new Promise((r) => setTimeout(r, 5))) });
    await Promise.all([payQuestRewards("s", [{ kind: "side", id: "side-0" }], deps), payQuestRewards("s", [{ kind: "side", id: "side-0" }], deps)]);
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
  });
  it("two concurrent boss-defeat calls pay the main reward once", async () => {
    const w = await runWith();
    const deps = mkDeps(w.settingsRef, { addCoins: vi.fn(() => new Promise((r) => setTimeout(r, 5))) });
    await Promise.all([payQuestRewards("s", [{ kind: "main", id: "boss" }], deps), payQuestRewards("s", [{ kind: "main", id: "boss" }], deps)]);
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
  });
  it("a payment failure logs, leaves the reward unpaid so it can retry, and never throws; the retry then pays", async () => {
    const w = await runWith();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = mkDeps(w.settingsRef, { addCoins: vi.fn(async () => { throw new Error("no party"); }) });
    expect(await payQuestRewards("s", [{ kind: "main", id: "boss" }, { kind: "side", id: "side-0" }], bad)).toEqual([]);
    expect(quests(w.settingsRef).main.rewardPaid).toBe(false);
    expect(quests(w.settingsRef).side[0].paidGp).toBeNull();
    expect(err.mock.calls.flat().join(" ")).toContain("#4270");
    err.mockRestore();
    const good = mkDeps(w.settingsRef);
    expect((await payQuestRewards("s", [{ kind: "main", id: "boss" }, { kind: "side", id: "side-0" }], good)).map((p) => p.kind)).toEqual(["main", "side"]);
  });
  it("a card that fails to post never un-pays or hides the reward", async () => {
    const w = await runWith();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = mkDeps(w.settingsRef, { post: vi.fn(async () => { throw new Error("chat down"); }) });
    expect((await payQuestRewards("s", [{ kind: "side", id: "side-0" }], deps)).map((p) => p.gp)).toEqual([60]);
    expect(quests(w.settingsRef).side[0].paidGp).toBe(60);
    err.mockRestore();
  });
  it("the card names the amount, the quest and the beats gathered (main) or the goal (side)", async () => {
    const w = await runWith();
    const deps = mkDeps(w.settingsRef);
    await payQuestRewards("s", [{ kind: "main", id: "boss" }, { kind: "side", id: "side-0" }], deps);
    const cards = deps.post.mock.calls.map((c) => c[0]);
    expect(cards[0]).toContain("PF2EDC.Dungeon.Quest.MainRewardPaid");
    expect(cards[0]).toContain('"gp":200');
    expect(cards[0]).toContain('"gathered":2');
    expect(cards[1]).toContain("PF2EDC.Dungeon.Quest.SideRewardPaid");
    expect(cards[1]).toContain('"gp":60');
  });
  it("a run without a plan (an old run, a scratch run) pays nothing", async () => {
    const w = await runWith({ noQuests: true });
    const deps = mkDeps(w.settingsRef);
    expect(await payQuestRewards("s", [{ kind: "main", id: "boss" }, { kind: "side", id: "side-0" }], deps)).toEqual([]);
    expect(deps.addCoins).not.toHaveBeenCalled();
  });
});

describe("the whole chain: resolving rooms pays through the registered handler (#4270)", () => {
  beforeEach(() => { setQuestChangeHandler(null); });
  it("beats gathered by real room resolutions, then the boss room succeeding, pays the scaled main reward once", async () => {
    const w = await runWith({ gathered: [false, false, false], sideDone: false });
    const deps = mkDeps(w.settingsRef);
    setQuestChangeHandler((sceneId, changes) => payQuestRewards(sceneId, changes, deps));
    const st = getRunState("s", { settingsRef: w.settingsRef });
    const beatRooms = quests(w.settingsRef).main.beats.map((b) => b.roomId);
    for (const roomId of beatRooms.slice(0, 2)) {
      await replaceRunState("s", { ...getRunState("s", { settingsRef: w.settingsRef }), currentRoomId: roomId }, { settingsRef: w.settingsRef });
      await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef: w.settingsRef });
    }
    expect(deps.addCoins).not.toHaveBeenCalled(); // the main reward waits for the boss, not the last beat
    await replaceRunState("s", { ...getRunState("s", { settingsRef: w.settingsRef }), currentRoomId: w.goalId }, { settingsRef: w.settingsRef });
    await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef: w.settingsRef });
    expect(deps.addCoins).toHaveBeenCalledTimes(1);
    expect(deps.addCoins).toHaveBeenCalledWith(200);
    expect(st.completed).not.toBe(true);
  });
  it("a boss room that FAILED pays nothing", async () => {
    const w = await runWith({ gathered: [true, true, true] });
    const deps = mkDeps(w.settingsRef);
    setQuestChangeHandler((sceneId, changes) => payQuestRewards(sceneId, changes, deps));
    await replaceRunState("s", { ...getRunState("s", { settingsRef: w.settingsRef }), currentRoomId: w.goalId }, { settingsRef: w.settingsRef });
    await markRoomOutcome({ sceneId: "s", succeeded: false }, { settingsRef: w.settingsRef });
    expect(deps.addCoins).not.toHaveBeenCalled();
  });
  it("a throwing handler never stops the event or the room", async () => {
    const w = await runWith({ gathered: [true, true, true], sideDone: false });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setQuestChangeHandler(async () => { throw new Error("boom"); });
    const changes = await applyQuestEvent("s", { type: "bossDefeated" }, { settingsRef: w.settingsRef });
    expect(changes).toEqual([{ kind: "main", id: "boss" }]);
    expect(err.mock.calls.flat().join(" ")).toContain("#4270");
    err.mockRestore();
  });
  it("handleQuestChanges (the registered default) is a quiet no-op without a party actor", async () => {
    const w = await runWith();
    globalThis.game = { actors: {}, i18n: { format: (k) => k } };
    await expect(handleQuestChanges("s", [{ kind: "main", id: "boss" }], { settingsRef: w.settingsRef })).resolves.toEqual([]);
  });
});
