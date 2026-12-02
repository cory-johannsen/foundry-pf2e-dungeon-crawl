import { describe, it, expect, vi } from "vitest";
import { teardownDungeonChain } from "../scripts/dungeon-scene.mjs";
import { chainWithOrphans, makeLevelsBlock } from "../scripts/dungeon-levels.mjs";

const lv = (levelIndex, extra = {}) => ({
  levels: {
    ...makeLevelsBlock({ levelIndex, levelCount: 3, originSceneId: "origin", partyLevel: 3 }),
    ...extra,
  },
});

function harness(runs, existing) {
  const log = [];
  const scenes = Object.fromEntries(
    existing.map((id) => [id, { id, delete: vi.fn(async () => { log.push(`delete:${id}`); }) }]),
  );
  const deps = {
    getRunState: (id) => runs[id] ?? null,
    getAllRunStates: () => runs,
    getScene: (id) => scenes[id] ?? null,
    abandonRun: vi.fn(async ({ sceneId }) => { log.push(`abandon:${sceneId}`); delete runs[sceneId]; }),
    sweepNpcActors: vi.fn(async (s) => { log.push(`sweep:${s.id}`); }),
    teardownOne: vi.fn(async (s, o) => { log.push(`teardown:${s.id}->${o.previousSceneId}`); return { destSceneId: o.previousSceneId }; }),
  };
  return { deps, log, scenes };
}

describe("teardownDungeonChain (#95)", () => {
  const chainRuns = () => ({
    a: lv(0, { childSceneId: "b" }),
    b: lv(1, { parentSceneId: "a", childSceneId: "c" }),
    c: lv(2, { parentSceneId: "b" }),
  });

  it("from the middle level deletes all three, deepest first, current last, returning to origin once", async () => {
    const { deps, log } = harness(chainRuns(), ["a", "b", "c"]);
    const r = await teardownDungeonChain("b", { deps });
    expect(deps.teardownOne).toHaveBeenCalledTimes(1);
    expect(r.destSceneId).toBe("origin");
    expect(log.filter((l) => l.startsWith("delete:"))).toEqual(["delete:c", "delete:a"]);
    expect(log.at(-1)).toBe("teardown:b->origin");
    // every level's NPC actors are swept (the current one inside teardownOne)
    expect(deps.sweepNpcActors.mock.calls.map((c) => c[0].id).sort()).toEqual(["a", "c"]);
    // every run entry pruned before any scene is deleted
    expect(deps.abandonRun).toHaveBeenCalledTimes(3);
    const firstDelete = log.findIndex((l) => l.startsWith("delete:"));
    expect(log.slice(0, firstDelete).filter((l) => l.startsWith("abandon:"))).toHaveLength(3);
  });

  it("sweeps levels the party never reached (a deeper, unvisited level)", async () => {
    const { deps } = harness(chainRuns(), ["a", "b", "c"]);
    await teardownDungeonChain("a", { deps });
    expect(deps.sweepNpcActors.mock.calls.map((c) => c[0].id).sort()).toEqual(["b", "c"]);
  });

  it("a level never built (null child) is skipped without error", async () => {
    const runs = { a: lv(0), };
    const { deps } = harness(runs, ["a"]);
    await expect(teardownDungeonChain("a", { deps })).resolves.toBeTruthy();
    expect(deps.teardownOne).toHaveBeenCalledTimes(1);
  });

  it("a level scene already deleted by hand does not stop the rest, and strands nothing", async () => {
    // level 2's scene and run entry are gone; level 3 still points at it
    const runs = {
      a: lv(0, { childSceneId: "b" }),
      c: lv(2, { parentSceneId: "b" }),
    };
    const { deps, scenes } = harness(runs, ["a", "c"]);
    await teardownDungeonChain("a", { deps });
    expect(scenes.c.delete).toHaveBeenCalledTimes(1);
    expect(deps.teardownOne).toHaveBeenCalledTimes(1);
  });

  it("a failing level delete does not stop the others or the party's return", async () => {
    const { deps, scenes } = harness(chainRuns(), ["a", "b", "c"]);
    scenes.c.delete.mockRejectedValueOnce(new Error("nope"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await teardownDungeonChain("b", { deps });
    expect(scenes.a.delete).toHaveBeenCalled();
    expect(deps.teardownOne).toHaveBeenCalledTimes(1);
  });

  it("a single-level run takes the unchanged path with its previousSceneId", async () => {
    const runs = { s: { previousSceneId: "prev" } };
    const { deps } = harness(runs, ["s"]);
    await teardownDungeonChain("s", { deps });
    expect(deps.abandonRun).toHaveBeenCalledTimes(1);
    expect(deps.sweepNpcActors).not.toHaveBeenCalled();
    expect(deps.teardownOne).toHaveBeenCalledWith(expect.objectContaining({ id: "s" }), { previousSceneId: "prev" });
  });
});

describe("chainWithOrphans", () => {
  it("adds runs linked to a missing scene in the chain, to a fixed point", () => {
    const runs = {
      c: lv(2, { parentSceneId: "b" }),
      d: lv(3, { parentSceneId: "c" }),
      z: lv(0),
    };
    expect(chainWithOrphans(["a", "b"], runs).sort()).toEqual(["a", "b", "c", "d"]);
  });
});

describe("cleanupDeletedDungeonScene (the deleteScene hook, #95)", () => {
  it("a hand-deleted level of a live chain still has its actors swept and only its own entry pruned", async () => {
    const { cleanupDeletedDungeonScene } = await import("../scripts/dungeon-scene.mjs");
    const runs = { a: lv(0, { childSceneId: "b" }), b: lv(1, { parentSceneId: "a" }) };
    const sweep = vi.fn(async () => 2);
    const abandon = vi.fn(async () => {});
    const sceneB = { id: "b", delete: vi.fn() };
    const done = await cleanupDeletedDungeonScene(sceneB, {
      deps: { isGM: () => true, getRunState: (id) => runs[id] ?? null, abandonRun: abandon, sweepNpcActors: sweep },
    });
    expect(done).toBe(true);
    expect(sweep).toHaveBeenCalledWith(sceneB, { deleteTokens: false });
    expect(abandon).toHaveBeenCalledTimes(1);
    expect(abandon).toHaveBeenCalledWith({ sceneId: "b" });
    expect(sceneB.delete).not.toHaveBeenCalled();
  });
  it("is a no-op for a non-GM or a scene with no run", async () => {
    const { cleanupDeletedDungeonScene } = await import("../scripts/dungeon-scene.mjs");
    const sweep = vi.fn();
    expect(await cleanupDeletedDungeonScene({ id: "x" }, { deps: { isGM: () => false, getRunState: () => ({}), sweepNpcActors: sweep } })).toBe(false);
    expect(await cleanupDeletedDungeonScene({ id: "x" }, { deps: { isGM: () => true, getRunState: () => null, sweepNpcActors: sweep } })).toBe(false);
    expect(sweep).not.toHaveBeenCalled();
  });
});
