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
