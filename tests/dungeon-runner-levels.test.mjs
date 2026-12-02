import { describe, it, expect } from "vitest";
import {
  createRun, markRoomOutcome, advanceToRoom, getRunState, setChildScene,
} from "../scripts/dungeon-runner.mjs";
import { makeLevelsBlock } from "../scripts/dungeon-levels.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";

registerGenerator(DefaultGenerator);

function makeSettingsStub(initial = {}) {
  let store = { dungeonRuns: initial };
  return {
    get: (m, key) => store[key],
    set: (m, key, value) => { store = { ...store, [key]: value }; },
  };
}

async function runToGoal(settingsRef, levels) {
  await createRun({ sceneId: "s", roomCount: 2, seed: "fixed", levels }, { settingsRef });
  const s0 = getRunState("s", { settingsRef });
  await advanceToRoom({ sceneId: "s", roomId: s0.edges[s0.currentRoomId][0] }, { settingsRef });
  await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
  await advanceToRoom({ sceneId: "s", roomId: getRunState("s", { settingsRef }).rooms[2].id }, { settingsRef });
}

const block = (levelIndex, levelCount) =>
  makeLevelsBlock({ levelIndex, levelCount, partyLevel: 3, originSceneId: "origin" });

describe("createRun levels (#95)", () => {
  it("stores the levels block when given, none otherwise", async () => {
    const a = makeSettingsStub();
    const withLevels = await createRun({ sceneId: "s", roomCount: 2, levels: block(0, 3) }, { settingsRef: a });
    expect(withLevels.levels.levelCount).toBe(3);
    const b = makeSettingsStub();
    const plain = await createRun({ sceneId: "s", roomCount: 2 }, { settingsRef: b });
    expect("levels" in plain).toBe(false);
  });
});

describe("markRoomOutcome goal branch (#95)", () => {
  it("single-level run completes as before", async () => {
    const settingsRef = makeSettingsStub();
    await runToGoal(settingsRef, null);
    const { state, effectKey } = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
    expect(state.completed).toBe(true);
    expect(effectKey).toBe("goal_cleared");
    expect(state.levels).toBeUndefined();
  });

  it.each([[true, "goal_cleared"], [false, "goal_failed"]])(
    "non-final level goal (succeeded=%s) resolves the goal, not the run",
    async (succeeded, key) => {
      const settingsRef = makeSettingsStub();
      await runToGoal(settingsRef, block(0, 3));
      const { state, effectKey } = await markRoomOutcome({ sceneId: "s", succeeded }, { settingsRef });
      expect(effectKey).toBe(key);
      expect(state.completed).toBe(false);
      expect(state.levels.goalResolved).toBe(true);
      expect(state.history.at(-1).effectKey).toBe(key);
    },
  );

  it("the last level's goal completes the run", async () => {
    const settingsRef = makeSettingsStub();
    await runToGoal(settingsRef, block(2, 3));
    const { state } = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
    expect(state.completed).toBe(true);
  });

  it("a second resolution of the same non-final goal does not double-record", async () => {
    const settingsRef = makeSettingsStub();
    await runToGoal(settingsRef, block(0, 3));
    await markRoomOutcome({ sceneId: "s", succeeded: false }, { settingsRef });
    const before = getRunState("s", { settingsRef }).history.length;
    const again = await markRoomOutcome({ sceneId: "s", succeeded: true }, { settingsRef });
    expect(again.effectKey).toBeNull();
    expect(getRunState("s", { settingsRef }).history.length).toBe(before);
    expect(getRunState("s", { settingsRef }).history.at(-1).effectKey).toBe("goal_failed");
  });
});

describe("setChildScene (#95)", () => {
  it("persists the child id", async () => {
    const settingsRef = makeSettingsStub();
    await createRun({ sceneId: "s", roomCount: 2, levels: block(0, 2) }, { settingsRef });
    await setChildScene("s", "child", { settingsRef });
    expect(getRunState("s", { settingsRef }).levels.childSceneId).toBe("child");
  });
  it("is a quiet no-op without state or a levels block", async () => {
    const settingsRef = makeSettingsStub();
    await expect(setChildScene("nope", "c", { settingsRef })).resolves.toBeNull();
    await createRun({ sceneId: "s", roomCount: 2 }, { settingsRef });
    await expect(setChildScene("s", "c", { settingsRef })).resolves.toBeNull();
  });
});

describe("captured party level (#95)", () => {
  it("linking a child leaves the parent's captured party level untouched", async () => {
    const settingsRef = makeSettingsStub();
    await createRun({ sceneId: "s", roomCount: 2, levels: block(0, 3) }, { settingsRef });
    await setChildScene("s", "child", { settingsRef });
    const l = getRunState("s", { settingsRef }).levels;
    expect(l.partyLevel).toBe(3);
    expect(l.levelIndex).toBe(0);
  });
});
