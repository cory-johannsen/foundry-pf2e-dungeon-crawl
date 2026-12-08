import { describe, it, expect, vi } from "vitest";
import {
  ACTOR_FOLDER_NAME,
  createActorFolderManager,
  withActorFolder,
} from "../scripts/module-actor-folder.mjs";

const FLAG = { "pf2e-dungeon-crawl": { actorFolder: true } };
const mkFolder = (over = {}) => ({ id: "F1", name: ACTOR_FOLDER_NAME, type: "Actor", flags: {}, ...over });

function mgr({ folders = [], isGM = true, createFolder, warn = vi.fn() } = {}) {
  const store = folders;
  const create = createFolder ?? vi.fn(async (data) => {
    const f = { id: `new${store.length}`, ...data };
    store.push(f);
    return f;
  });
  return { m: createActorFolderManager({ folders: () => store, createFolder: create, isGM: () => isGM, warn }), create, store, warn };
}

describe("ensureActorFolder", () => {
  it("finds by flag", async () => {
    const f = mkFolder({ name: "Renamed", flags: FLAG });
    const { m, create } = mgr({ folders: [f] });
    expect(await m.ensureActorFolder()).toBe(f);
    expect(create).not.toHaveBeenCalled();
  });
  it("finds by name", async () => {
    const f = mkFolder();
    const { m } = mgr({ folders: [f] });
    expect(await m.ensureActorFolder()).toBe(f);
  });
  it("ignores a same-named non-Actor folder", async () => {
    const { m, create } = mgr({ folders: [mkFolder({ type: "JournalEntry" })] });
    await m.ensureActorFolder();
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("creates with name, type Actor, and flag", async () => {
    const { m, create } = mgr();
    await m.ensureActorFolder();
    expect(create).toHaveBeenCalledWith({ name: "Dungeon Crawl", type: "Actor", flags: FLAG });
  });
  it("recreates after deletion", async () => {
    const { m, create, store } = mgr();
    await m.ensureActorFolder();
    store.length = 0;
    await m.ensureActorFolder();
    expect(create).toHaveBeenCalledTimes(2);
  });
  it("concurrent calls create one folder", async () => {
    const { m, create } = mgr();
    const [a, b] = await Promise.all([m.ensureActorFolder(), m.ensureActorFolder()]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });
  it("non-GM never creates but still finds", async () => {
    const none = mgr({ isGM: false });
    expect(await none.m.ensureActorFolder()).toBeNull();
    expect(none.create).not.toHaveBeenCalled();
    const f = mkFolder();
    expect(await mgr({ isGM: false, folders: [f] }).m.ensureActorFolder()).toBe(f);
  });
  it("create failure returns null and warns; a later call retries", async () => {
    const createFolder = vi.fn().mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ id: "ok" });
    const { m, warn } = mgr({ createFolder });
    expect(await m.ensureActorFolder()).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect((await m.ensureActorFolder()).id).toBe("ok");
  });
});

describe("withActorFolder", () => {
  it("sets folder id", async () => {
    expect(await withActorFolder({ name: "x", folder: "OLD" }, async () => ({ id: "F1" }))).toEqual({ name: "x", folder: "F1" });
  });
  it("returns data unchanged when ensure resolves null", async () => {
    const d = { name: "x" };
    expect(await withActorFolder(d, async () => null)).toBe(d);
  });
});

import { shouldSweepActor, sweepModuleActors } from "../scripts/module-actor-folder.mjs";

describe("shouldSweepActor", () => {
  const ctx = (over = {}) => ({
    tokenActorIds: new Set(), partyIds: new Set(), gmUserIds: new Set(["gm1"]), ...over,
  });
  const npc = (over = {}) => ({ id: "a1", type: "npc", ownership: {}, ...over });
  it("plain orphan npc is swept", () => expect(shouldSweepActor(npc(), ctx())).toBe(true));
  it("kept: token references it (even from a non-active scene)", () => {
    const ids = new Set(["a1"]); // built from every scene's tokens
    expect(shouldSweepActor(npc(), ctx({ tokenActorIds: ids }))).toBe(false);
  });
  it("kept: party member", () => expect(shouldSweepActor(npc(), ctx({ partyIds: new Set(["a1"]) }))).toBe(false));
  it("kept: character type", () => expect(shouldSweepActor(npc({ type: "character" }), ctx())).toBe(false));
  it("kept: non-GM user owner (level 3)", () =>
    expect(shouldSweepActor(npc({ ownership: { default: 0, u1: 3 } }), ctx())).toBe(false));
  it("swept: only default ownership 3", () =>
    expect(shouldSweepActor(npc({ type: "loot", ownership: { default: 3 } }), ctx())).toBe(true));
  it("swept: GM-user-only ownership", () =>
    expect(shouldSweepActor(npc({ ownership: { gm1: 3 } }), ctx())).toBe(true));
  it("swept: non-GM user at level 2", () =>
    expect(shouldSweepActor(npc({ ownership: { u1: 2 } }), ctx())).toBe(true));
});

describe("sweepModuleActors", () => {
  const mkDeps = (actors, over = {}) => ({
    folderActors: vi.fn(() => actors),
    tokenActorIds: () => new Set(["keep"]),
    partyIds: () => new Set(),
    gmUserIds: () => new Set(),
    deleteActor: vi.fn(async () => {}),
    isActiveGM: () => true,
    log: vi.fn(),
    warn: vi.fn(),
    ...over,
  });
  const a = (id) => ({ id, type: "npc", ownership: {} });
  it("deletes only sweepable actors and returns the count", async () => {
    const deps = mkDeps([a("x"), a("keep"), a("y")]);
    expect(await sweepModuleActors(deps)).toBe(2);
    expect(deps.deleteActor.mock.calls.map((c) => c[0].id)).toEqual(["x", "y"]);
  });
  it("no-op when not active GM", async () => {
    const deps = mkDeps([a("x")], { isActiveGM: () => false });
    expect(await sweepModuleActors(deps)).toBe(0);
    expect(deps.deleteActor).not.toHaveBeenCalled();
    expect(deps.folderActors).not.toHaveBeenCalled();
  });
  it("a failing delete does not stop the sweep", async () => {
    const deps = mkDeps([a("x"), a("y"), a("z")]);
    deps.deleteActor.mockImplementation(async (act) => { if (act.id === "y") throw new Error("no"); });
    expect(await sweepModuleActors(deps)).toBe(2);
    expect(deps.warn).toHaveBeenCalledTimes(1);
  });
  it("logs the count", async () => {
    const deps = mkDeps([a("x")]);
    await sweepModuleActors(deps);
    expect(deps.log).toHaveBeenCalledTimes(1);
    expect(deps.log.mock.calls[0][0]).toContain("1");
  });
});
