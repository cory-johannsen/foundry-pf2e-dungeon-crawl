// #2321: setActorAiControlled, the only writer of a run's aiControlledActorIds besides run creation.
// Runs are seeded through the REAL createRun (so the stored state has its real shape: Arrays, hostUserId, marchingOrder).
import { describe, it, expect } from "vitest";
import { createRun, getRunState, setActorAiControlled, isMarchingPermutation, effectiveMarchingOrder, setMarchingOrder } from "../scripts/dungeon-runner.mjs";
import { registerGenerator } from "../scripts/generator-registry.mjs";
import { DefaultGenerator } from "../scripts/default-generator.mjs";

registerGenerator(DefaultGenerator);

function makeSettingsStub(initial = {}) {
  let store = { dungeonRuns: initial };
  return { get: (_m, key) => store[key], set: (_m, key, value) => { store = { ...store, [key]: value }; } };
}
const party = (online = []) => ({
  partyActors: () => ["a", "b", "c"].map((id) => ({ id: `actor-${id}`, ownership: { [`user-${id}`]: 3 } })),
  isUserActive: (u) => online.includes(u),
  isUserGm: () => false,
});
async function seed(settingsRef, online = ["user-a", "user-b", "user-c"]) {
  await createRun({ sceneId: "scene-1", roomCount: 6 }, { settingsRef, partyOwnershipRef: party(online) });
  return getRunState("scene-1", { settingsRef });
}

describe("setActorAiControlled (#2321)", () => {
  it("a real run starts with no AI-controlled player when all are online, as Arrays", async () => {
    const s = makeSettingsStub();
    const run = await seed(s);
    expect(Array.isArray(run.aiControlledActorIds)).toBe(true);
    expect(run.aiControlledActorIds).toEqual([]);
    expect(Array.isArray(run.marchingOrder)).toBe(true);
  });

  it("on appends the actor once to the list and the marching order, off removes it from both", async () => {
    const s = makeSettingsStub();
    await seed(s);
    let run = await setActorAiControlled("scene-1", "actor-b", true, { settingsRef: s });
    expect(run.aiControlledActorIds).toEqual(["actor-b"]);
    expect(run.marchingOrder).toEqual(["actor-b"]);
    run = await setActorAiControlled("scene-1", "actor-b", true, { settingsRef: s });
    expect(run.aiControlledActorIds).toEqual(["actor-b"]);
    run = await setActorAiControlled("scene-1", "actor-a", true, { settingsRef: s });
    expect(run.aiControlledActorIds).toEqual(["actor-b", "actor-a"]);
    expect(run.marchingOrder).toEqual(["actor-b", "actor-a"]);
    run = await setActorAiControlled("scene-1", "actor-b", false, { settingsRef: s });
    expect(run.aiControlledActorIds).toEqual(["actor-a"]);
    expect(run.marchingOrder).toEqual(["actor-a"]);
    expect(isMarchingPermutation(run.aiControlledActorIds, run.marchingOrder)).toBe(true);
    expect(getRunState("scene-1", { settingsRef: s }).aiControlledActorIds).toEqual(["actor-a"]);
  });

  it("keeps the marching order a permutation that setMarchingOrder accepts, and the effective order follows it", async () => {
    const s = makeSettingsStub();
    await seed(s, ["user-c"]); // a and b start AI-controlled
    await setActorAiControlled("scene-1", "actor-c", true, { settingsRef: s });
    const run = getRunState("scene-1", { settingsRef: s });
    expect(effectiveMarchingOrder(run)).toEqual(run.marchingOrder);
    await setMarchingOrder("scene-1", [...run.aiControlledActorIds].reverse(), { settingsRef: s });
    await setActorAiControlled("scene-1", "actor-a", false, { settingsRef: s });
    const after = getRunState("scene-1", { settingsRef: s });
    expect(isMarchingPermutation(after.aiControlledActorIds, after.marchingOrder)).toBe(true);
    expect(after.aiControlledActorIds).not.toContain("actor-a");
  });

  it("off for an actor that is not in the list changes nothing", async () => {
    const s = makeSettingsStub();
    const before = await seed(s);
    const after = await setActorAiControlled("scene-1", "actor-a", false, { settingsRef: s });
    expect(after.aiControlledActorIds).toEqual(before.aiControlledActorIds);
  });

  it("returns null and writes nothing with no run, and throws on a non-string id", async () => {
    const s = makeSettingsStub();
    expect(await setActorAiControlled("nope", "actor-a", true, { settingsRef: s })).toBeNull();
    expect(s.get("m", "dungeonRuns")).toEqual({});
    await seed(s);
    await expect(setActorAiControlled("scene-1", 7, true, { settingsRef: s })).rejects.toThrow(/actorId/);
    await expect(setActorAiControlled("scene-1", "", true, { settingsRef: s })).rejects.toThrow(/actorId/);
  });
});
