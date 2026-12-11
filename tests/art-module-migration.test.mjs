import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  rewriteArtPath,
  planArtMigration,
  runArtMigration,
  ART_MIGRATED_SETTING,
} from "../scripts/art-module-migration.mjs";
import { resetArtModuleWarning, OLD_ART_PREFIX, ART_PREFIX } from "../scripts/art-module.mjs";

const OLD = `${OLD_ART_PREFIX}shared/goblin.webp`;
const NEW = `${ART_PREFIX}shared/goblin.webp`;
const OTHER = "modules/pf2e-dungeon-crawl/assets/room-features/door.webp";

describe("rewriteArtPath", () => {
  it("rewrites only the old prefix", () => {
    expect(rewriteArtPath(OLD)).toBe(NEW);
    expect(rewriteArtPath(NEW)).toBe(NEW);
    expect(rewriteArtPath(OTHER)).toBe(OTHER);
    expect(rewriteArtPath("icons/x.svg")).toBe("icons/x.svg");
  });
  it("returns non-strings unchanged", () => {
    expect(rewriteArtPath(null)).toBeNull();
    expect(rewriteArtPath(undefined)).toBeUndefined();
    expect(rewriteArtPath(5)).toBe(5);
  });
});

const actor = (id, img, tokenSrc) => ({ id, img, prototypeToken: { texture: { src: tokenSrc } } });
const scene = (id, tokens, tiles) => ({
  id,
  tokens: tokens.map(([tid, src]) => ({ id: tid, texture: { src } })),
  tiles: tiles.map(([tid, src]) => ({ id: tid, texture: { src } })),
});

describe("planArtMigration", () => {
  it("finds actor img, prototype token, scene token and tile paths and leaves others", () => {
    const plan = planArtMigration({
      actors: [actor("a1", OLD, OLD), actor("a2", OTHER, OTHER), actor("a3", OTHER, OLD)],
      scenes: [scene("s1", [["t1", OLD], ["t2", OTHER]], [["l1", OLD], ["l2", OTHER]]), scene("s2", [], [])],
    });
    expect(plan.actorUpdates).toEqual([
      { _id: "a1", img: NEW, "prototypeToken.texture.src": NEW },
      { _id: "a3", "prototypeToken.texture.src": NEW },
    ]);
    expect(plan.sceneUpdates).toEqual([
      { sceneId: "s1", tokens: [{ _id: "t1", "texture.src": NEW }], tiles: [{ _id: "l1", "texture.src": NEW }] },
    ]);
    expect(plan.count).toBe(5);
  });
  it("is empty when nothing carries the old prefix", () => {
    const plan = planArtMigration({ actors: [actor("a", NEW, NEW)], scenes: [scene("s", [["t", NEW]], [])] });
    expect(plan).toEqual({ actorUpdates: [], sceneUpdates: [], count: 0 });
  });
});

function makeGame({ gm = true, active = true, migrated = false, actors = [], scenes = [] } = {}) {
  const store = { [ART_MIGRATED_SETTING]: migrated };
  const sceneDocs = scenes.map((s) => ({
    ...s,
    updateEmbeddedDocuments: vi.fn(async () => []),
  }));
  return {
    user: { isGM: gm },
    modules: { get: () => (active === undefined ? undefined : { active }) },
    actors,
    scenes: sceneDocs,
    settings: {
      get: vi.fn((_m, k) => store[k]),
      set: vi.fn(async (_m, k, v) => { store[k] = v; }),
    },
    store,
  };
}

describe("runArtMigration", () => {
  let ui;
  let updateActors;
  beforeEach(() => {
    resetArtModuleWarning();
    ui = { notifications: { warn: vi.fn() } };
    updateActors = vi.fn(async () => []);
  });

  it("returns done without touching anything when the flag is already set", async () => {
    const game = makeGame({ migrated: true, actors: [actor("a", OLD, OLD)] });
    expect(await runArtMigration(game, { ui, updateActors })).toBe("done");
    expect(updateActors).not.toHaveBeenCalled();
  });

  it("never runs on a non-GM client", async () => {
    const game = makeGame({ gm: false, actors: [actor("a", OLD, OLD)] });
    expect(await runArtMigration(game, { ui, updateActors })).toBe("skipped");
    expect(updateActors).not.toHaveBeenCalled();
    expect(game.settings.set).not.toHaveBeenCalled();
  });

  it("skips with a warning and leaves the flag unset when the art module is inactive", async () => {
    const game = makeGame({ active: false, actors: [actor("a", OLD, OLD)] });
    expect(await runArtMigration(game, { ui, updateActors })).toBe("skipped");
    expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
    expect(updateActors).not.toHaveBeenCalled();
    expect(game.store[ART_MIGRATED_SETTING]).toBe(false);
  });

  it("migrates actors and scenes, then sets the flag and logs counts", async () => {
    const log = vi.fn();
    const game = makeGame({
      actors: [actor("a1", OLD, OLD)],
      scenes: [scene("s1", [["t1", OLD]], [["l1", OLD]])],
    });
    expect(await runArtMigration(game, { ui, updateActors, log })).toBe("migrated");
    expect(updateActors).toHaveBeenCalledWith([{ _id: "a1", img: NEW, "prototypeToken.texture.src": NEW }]);
    expect(game.scenes[0].updateEmbeddedDocuments).toHaveBeenCalledWith("Token", [{ _id: "t1", "texture.src": NEW }]);
    expect(game.scenes[0].updateEmbeddedDocuments).toHaveBeenCalledWith("Tile", [{ _id: "l1", "texture.src": NEW }]);
    expect(game.store[ART_MIGRATED_SETTING]).toBe(true);
    expect(log.mock.calls.flat().join(" ")).toContain("rewrote 4 path");
  });

  it("batches updates in groups of 100", async () => {
    const actors = Array.from({ length: 250 }, (_, i) => actor(`a${i}`, OLD, OLD));
    const game = makeGame({ actors });
    await runArtMigration(game, { ui, updateActors, log: vi.fn() });
    expect(updateActors.mock.calls.map((c) => c[0].length)).toEqual([100, 100, 50]);
  });

  it("a world with no old paths just sets the flag", async () => {
    const game = makeGame({ actors: [actor("a", NEW, NEW)] });
    expect(await runArtMigration(game, { ui, updateActors, log: vi.fn() })).toBe("migrated");
    expect(updateActors).not.toHaveBeenCalled();
    expect(game.store[ART_MIGRATED_SETTING]).toBe(true);
  });

  it("a failing batch leaves the flag unset and a retry finishes the job", async () => {
    const actors = [actor("a1", OLD, OLD)];
    const game = makeGame({ actors });
    const failing = vi.fn(async () => { throw new Error("boom"); });
    expect(await runArtMigration(game, { ui, updateActors: failing, log: vi.fn(), error: vi.fn() })).toBe("failed");
    expect(game.store[ART_MIGRATED_SETTING]).toBe(false);
    expect(await runArtMigration(game, { ui, updateActors, log: vi.fn() })).toBe("migrated");
    expect(game.store[ART_MIGRATED_SETTING]).toBe(true);
  });

  it("is idempotent: once rewritten, a second pass finds nothing to change", async () => {
    const a = actor("a1", OLD, OLD);
    const game = makeGame({ actors: [a] });
    const apply = vi.fn(async (updates) => {
      for (const u of updates) { a.img = u.img ?? a.img; a.prototypeToken.texture.src = u["prototypeToken.texture.src"] ?? a.prototypeToken.texture.src; }
    });
    await runArtMigration(game, { ui, updateActors: apply, log: vi.fn() });
    game.store[ART_MIGRATED_SETTING] = false;
    await runArtMigration(game, { ui, updateActors: apply, log: vi.fn() });
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
