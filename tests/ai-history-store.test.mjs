import { describe, it, expect, vi } from "vitest";
import {
  historyIdForScene,
  listArchivedEncounters,
  loadArchivedEncounter,
  archiveEntryLabel,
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
