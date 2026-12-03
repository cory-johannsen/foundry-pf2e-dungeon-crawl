import { describe, it, expect, vi } from "vitest";
import {
  historyIdForScene,
  listArchivedEncounters,
  loadArchivedEncounter,
  archiveEntryLabel,
  listArchivedRuns,
  resolveRememberedRun,
} from "../scripts/ai-history-store.mjs";
import { makeFakeJournalWorld } from "./helpers/fake-journal-world.mjs";

const M = "pf2e-dungeon-crawl";

function setup() {
  const world = makeFakeJournalWorld();
  const pub = world.addJournal({ name: "pub", flags: { [M]: { aiHistory: { historyId: "h1", kind: "public" } } } });
  const gm = world.addJournal({ name: "gm", flags: { [M]: { aiHistory: { historyId: "h1", kind: "gm" } } } });
  const add = async (j, flag, name = "P") =>
    (await j.createEmbeddedDocuments("JournalEntryPage", [{ name, flags: { [M]: { aiHistory: flag } } }]))[0];
  return { world, pub, gm, add };
}

describe("historyIdForScene", () => {
  it("uses the run's aiHistoryId, a standalone id with no run, null with no scene", () => {
    expect(historyIdForScene("s1", { getRunState: () => ({ aiHistoryId: "abc" }) })).toBe("abc");
    expect(historyIdForScene("s1", { getRunState: () => null })).toBe("standalone-s1");
    expect(historyIdForScene(null, { getRunState: () => null })).toBeNull();
    expect(historyIdForScene("s1", { getRunState: () => { throw new Error("x"); } })).toBeNull();
  });
});

describe("listArchivedEncounters", () => {
  it("lists newest first, pages without recordedAt last", async () => {
    const { world, pub, add } = setup();
    await add(pub, { combatId: "old", label: "Old", recordedAt: 100, records: [] });
    await add(pub, { combatId: "none", label: "None" });
    await add(pub, { combatId: "new", label: "New", recordedAt: 200, records: [], truncated: true });
    const out = listArchivedEncounters({ historyId: "h1", isGM: false }, world.deps);
    expect(out.map((e) => e.combatId)).toEqual(["new", "old", "none"]);
    expect(out[0]).toMatchObject({ label: "New", hasRecords: true, truncated: true });
    expect(out[2].hasRecords).toBe(false);
    expect(out[0].pageUuid).toBeTruthy();
  });

  it("GM reads the gm journal, a player the public one only", async () => {
    const { world, pub, gm, add } = setup();
    await add(pub, { combatId: "p", recordedAt: 1, records: [] });
    await add(gm, { combatId: "g-only", recordedAt: 2, records: [] });
    await add(gm, { combatId: "p", recordedAt: 1, records: [] });
    expect(listArchivedEncounters({ historyId: "h1", isGM: false }, world.deps).map((e) => e.combatId)).toEqual(["p"]);
    expect(listArchivedEncounters({ historyId: "h1", isGM: true }, world.deps).map((e) => e.combatId)).toEqual(["g-only", "p"]);
  });

  it("malformed records mean hasRecords false", async () => {
    const { world, pub, add } = setup();
    await add(pub, { combatId: "c", recordedAt: 1, records: "junk" });
    expect(listArchivedEncounters({ historyId: "h1", isGM: false }, world.deps)[0].hasRecords).toBe(false);
  });

  it("returns [] for no history id, no journal, or a throwing dep", () => {
    const { world } = setup();
    expect(listArchivedEncounters({ historyId: null, isGM: true }, world.deps)).toEqual([]);
    expect(listArchivedEncounters({ historyId: "nope", isGM: true }, world.deps)).toEqual([]);
    const bad = { journals: { get contents() { throw new Error("boom"); } } };
    expect(listArchivedEncounters({ historyId: "h1", isGM: true }, bad)).toEqual([]);
  });
});

describe("loadArchivedEncounter", () => {
  const empty = { records: [], names: {}, truncated: false, hasRecords: false };
  it("returns records (junk filtered), names and truncated", () => {
    const page = { flags: { [M]: { aiHistory: { records: [{ a: 1 }, null, "x", { b: 2 }], names: { c: "Bob" }, truncated: true } } } };
    const out = loadArchivedEncounter("u", { fromUuidSync: () => page });
    expect(out).toEqual({ records: [{ a: 1 }, { b: 2 }], names: { c: "Bob" }, truncated: true, hasRecords: true });
  });
  it("legacy/malformed/throwing -> empty", () => {
    expect(loadArchivedEncounter("u", { fromUuidSync: () => ({ flags: { [M]: { aiHistory: { combatId: "c" } } } }) })).toEqual(empty);
    expect(loadArchivedEncounter("u", { fromUuidSync: () => ({ flags: { [M]: { aiHistory: { records: "s", names: [] } } } }) })).toEqual(empty);
    expect(loadArchivedEncounter("u", { fromUuidSync: () => { throw new Error("x"); } })).toEqual(empty);
    expect(loadArchivedEncounter("u", { fromUuidSync: () => null })).toEqual(empty);
  });
});

describe("archiveEntryLabel", () => {
  it("labels, with a legacy note", () => {
    expect(archiveEntryLabel({ label: "Room 2", hasRecords: true })).toBe("Room 2");
    expect(archiveEntryLabel({ hasRecords: true })).toBe("Encounter");
    expect(archiveEntryLabel({ label: "Room 2", hasRecords: false })).toBe("Room 2 (no structured data)");
  });
});

describe("listArchivedRuns (#1150)", () => {
  const J = (world, name, historyId, kind, createdTime, extra = {}) => {
    const j = world.addJournal({ name, flags: { [M]: { aiHistory: { historyId, kind, ...extra } } } });
    if (createdTime !== undefined) j._stats = createdTime === null ? {} : { createdTime };
    return j;
  };
  const page = async (j, flag) =>
    (await j.createEmbeddedDocuments("JournalEntryPage", [{ name: "P", flags: { [M]: { aiHistory: flag } } }]))[0];
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
  const run = (world, over = {}, opts = {}) =>
    listArchivedRuns({ isGM: true, currentHistoryId: null, ...opts }, { ...world.deps, formatDate: fmt, scenes: { get: () => null }, ...over });

  it("groups by historyId, newest first, missing createdTime last", () => {
    const world = makeFakeJournalWorld();
    J(world, "AI Action History — A", "a", "public", Date.UTC(2026, 0, 1));
    J(world, "AI Action Details — A (GM)", "a", "gm", Date.UTC(2026, 0, 1));
    J(world, "AI Action History — B", "b", "public", Date.UTC(2026, 5, 1));
    J(world, "AI Action History — C", "c", "public", null);
    expect(run(world).map((r) => r.historyId)).toEqual(["b", "a", "c"]);
  });

  it("GM gets the gm journal, falling back to public; non-GM public only, never a GM-only run", () => {
    const world = makeFakeJournalWorld();
    const aPub = J(world, "AI Action History — A", "a", "public", 10);
    const aGm = J(world, "AI Action Details — A (GM)", "a", "gm", 10);
    const bPub = J(world, "AI Action History — B", "b", "public", 20);
    J(world, "AI Action Details — Hidden (GM)", "h", "gm", 30);
    const gm = run(world);
    expect(gm.map((r) => [r.historyId, r.kind])).toEqual([["h", "gm"], ["b", "public"], ["a", "gm"]]);
    expect(gm.find((r) => r.historyId === "a").journalUuid).toBe(aGm.uuid ?? `JournalEntry.${aGm.id}`);
    const player = run(world, {}, { isGM: false });
    expect(player.map((r) => r.historyId)).toEqual(["b", "a"]);
    expect(player.every((r) => r.kind === "public")).toBe(true);
    expect(JSON.stringify(player)).not.toContain(aGm.id);
    expect(player.find((r) => r.historyId === "a").journalUuid).toBe(aPub.uuid ?? `JournalEntry.${aPub.id}`);
    expect(bPub).toBeTruthy();
  });

  it("canOpen filters journals a non-GM cannot open", () => {
    const world = makeFakeJournalWorld();
    J(world, "AI Action History — A", "a", "public", 10);
    expect(run(world, { canOpen: () => false }, { isGM: false })).toEqual([]);
  });

  it("duplicates of one kind resolve to the oldest", () => {
    const world = makeFakeJournalWorld();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const old = J(world, "AI Action History — Old", "a", "public", 5);
    J(world, "AI Action History — Dup", "a", "public", 50);
    const [r] = run(world);
    expect(r.journalUuid).toBe(old.uuid ?? `JournalEntry.${old.id}`);
    expect(r.dungeonName).toBe("Old");
    warn.mockRestore();
  });

  it("builds the label: dungeon, date, encounter count, (current)", async () => {
    const world = makeFakeJournalWorld();
    const j = J(world, "AI Action History — Crypt of the Fallen", "a", "public", Date.UTC(2026, 9, 9));
    for (let i = 0; i < 6; i++) await page(j, { combatId: `c${i}`, records: [] });
    const one = J(world, "AI Action History — Solo", "b", "public", Date.UTC(2026, 9, 8));
    await page(one, { combatId: "x", records: [] });
    const nodate = J(world, "AI Action History — Dateless", "c", "public", null);
    void nodate;
    const out = run(world, {}, { currentHistoryId: "a" });
    expect(out.find((r) => r.historyId === "a").label).toBe("Crypt of the Fallen · 2026-10-09 · 6 encounters (current)");
    expect(out.find((r) => r.historyId === "b").label).toBe("Solo · 2026-10-08 · 1 encounter");
    expect(out.find((r) => r.historyId === "c").label).toBe("Dateless · 0 encounters");
    expect(out.find((r) => r.historyId === "a").isCurrent).toBe(true);
    expect(out.find((r) => r.historyId === "b").isCurrent).toBe(false);
  });

  it("dungeon name falls back to the scene name via sceneId, then Unknown dungeon", () => {
    const world = makeFakeJournalWorld();
    J(world, "Renamed journal", "a", "public", 10, { sceneId: "s9" });
    J(world, "Renamed again", "b", "public", 5);
    const out = run(world, { scenes: { get: (id) => (id === "s9" ? { name: "Scene Nine" } : null) } });
    expect(out.find((r) => r.historyId === "a").dungeonName).toBe("Scene Nine");
    expect(out.find((r) => r.historyId === "b").dungeonName).toBe("Unknown dungeon");
  });

  it("counts encounters and structured data from pages", async () => {
    const world = makeFakeJournalWorld();
    const j = J(world, "AI Action History — A", "a", "public", 10);
    await page(j, { combatId: "c1", records: [] });
    await page(j, { combatId: "c2", records: "junk" });
    await page(j, { kind: "gm" });
    const legacy = J(world, "AI Action History — L", "l", "public", 5);
    await page(legacy, { combatId: "c9" });
    const out = run(world);
    expect(out.find((r) => r.historyId === "a")).toMatchObject({ encounterCount: 2, hasRecords: true });
    expect(out.find((r) => r.historyId === "l")).toMatchObject({ encounterCount: 1, hasRecords: false });
  });

  it("always includes the current run, even empty; omits it when currentHistoryId is null", () => {
    const world = makeFakeJournalWorld();
    const out = run(world, { currentDungeonName: "Now" }, { currentHistoryId: "cur" });
    expect(out).toEqual([
      expect.objectContaining({ historyId: "cur", isCurrent: true, encounterCount: 0, journalUuid: null, hasRecords: false, dungeonName: "Now" }),
    ]);
    expect(run(world)).toEqual([]);
  });

  it("skips malformed flags and never throws", () => {
    const world = makeFakeJournalWorld();
    world.addJournal({ name: "no flag" });
    world.addJournal({ name: "bad", flags: { [M]: { aiHistory: { historyId: 5, kind: "public" } } } });
    world.addJournal({ name: "bad kind", flags: { [M]: { aiHistory: { historyId: "z", kind: "other" } } } });
    expect(run(world)).toEqual([]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = { get contents() { throw new Error("x"); } };
    expect(listArchivedRuns({ isGM: true, currentHistoryId: "c" }, { journals: boom, formatDate: fmt })).toEqual([]);
    err.mockRestore();
  });

  it("regression: listArchivedEncounters/loadArchivedEncounter are unaffected", async () => {
    const { world, pub, add } = setup();
    await add(pub, { combatId: "c", label: "L", recordedAt: 1, records: [] });
    listArchivedRuns({ isGM: true, currentHistoryId: "h1" }, world.deps);
    expect(listArchivedEncounters({ historyId: "h1", isGM: false }, world.deps)).toHaveLength(1);
  });
});

describe("resolveRememberedRun (#1236)", () => {
  const runs = [{ historyId: "new" }, { historyId: "old" }];
  const r = (stored, currentHistoryId = "new", rs = runs) => resolveRememberedRun({ stored, currentHistoryId, runs: rs });

  it("returns the remembered run when current matches and the run exists", () => {
    expect(r({ viewed: "old", current: "new" })).toBe("old");
  });
  it("a new run (stored current differs) resets to the current run", () => {
    expect(r({ viewed: "old", current: "prev" })).toBe("new");
  });
  it("a deleted remembered run falls back to the current run", () => {
    expect(r({ viewed: "gone", current: "new" })).toBe("new");
  });
  it.each([undefined, null, {}, [], "x", 5, { viewed: 3, current: "new" }])("malformed stored %j falls back", (stored) => {
    expect(r(stored)).toBe("new");
  });
  it("with no current run: honors current:null storage, else the newest run", () => {
    expect(r({ viewed: "old", current: null }, null)).toBe("old");
    expect(r({ viewed: "old", current: "new" }, null)).toBe("new");
    expect(r(undefined, null)).toBe("new");
    expect(r(undefined, null, [])).toBeNull();
  });
  it("accepts runs as plain ids", () => {
    expect(r({ viewed: "old", current: "new" }, "new", ["new", "old"])).toBe("old");
  });
  it("never mutates inputs or throws", () => {
    const stored = { viewed: "old", current: "new" };
    const copy = JSON.parse(JSON.stringify({ stored, runs }));
    r(stored);
    expect({ stored, runs }).toEqual(copy);
    expect(() => resolveRememberedRun()).not.toThrow();
    expect(resolveRememberedRun({ stored: {}, currentHistoryId: "c", runs: null })).toBe("c");
  });
});
