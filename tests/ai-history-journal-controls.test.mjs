import { describe, it, expect, vi } from "vitest";
import {
  buildJournalDownloadControls,
  readDownloadPreference,
  hasStructuredData,
  NO_DATA_TEXT,
} from "../scripts/ai-history-journal-controls.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const journal = (over = {}) => ({
  name: "AI Action History — The Crypt (2026-10-09 18:05)",
  flags: { [MODULE_ID]: { aiHistory: { historyId: "h1", kind: "public", sceneId: "s1" } } },
  ...over,
});

function setup({ isGM = false, encounters = [{ combatId: "e1", hasRecords: true }], download } = {}) {
  const ui = { notifications: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } };
  const deps = {
    listArchivedEncounters: vi.fn(() => encounters),
    downloadAiHistory: download ?? vi.fn(async () => ({ ok: true })),
    ui,
    scenes: { get: () => ({ name: "Scene Name" }) },
  };
  return { deps, ui, isGM };
}

describe("readDownloadPreference", () => {
  it("returns a valid stored value", () => {
    expect(readDownloadPreference(() => "json")).toBe("json");
    expect(readDownloadPreference(() => "md")).toBe("md");
  });
  it("falls back to md for invalid, missing or throwing reads", () => {
    expect(readDownloadPreference(() => "pdf")).toBe("md");
    expect(readDownloadPreference(() => undefined)).toBe("md");
    expect(readDownloadPreference(() => { throw new Error("x"); })).toBe("md");
  });
});

describe("hasStructuredData", () => {
  it("is true only when some entry has records", () => {
    const list = (v) => ({ listArchivedEncounters: () => v });
    expect(hasStructuredData("h1", true, list([{ hasRecords: false }, { hasRecords: true }]))).toBe(true);
    expect(hasStructuredData("h1", true, list([{ hasRecords: false }]))).toBe(false);
    expect(hasStructuredData("h1", true, list([]))).toBe(false);
  });
});

describe("buildJournalDownloadControls", () => {
  it("returns two entries, preferred first with a check prefix", () => {
    const { deps } = setup();
    const c = buildJournalDownloadControls({ document: journal(), isGM: false, preference: "md", deps });
    expect(c.map((e) => e.action)).toEqual(["aiHistoryDownloadMd", "aiHistoryDownloadJson"]);
    expect(c[0].label).toBe("✓ Download Markdown");
    expect(c[1].label).toBe("Download JSON");
    expect(c[0].icon).toBe("fa-solid fa-file-lines");
    expect(c[1].icon).toBe("fa-solid fa-file-code");
    const j = buildJournalDownloadControls({ document: journal(), isGM: false, preference: "json", deps });
    expect(j.map((e) => e.action)).toEqual(["aiHistoryDownloadJson", "aiHistoryDownloadMd"]);
    expect(j[0].label).toBe("✓ Download JSON");
  });
  it("works for a GM journal", () => {
    const { deps } = setup();
    const doc = journal({ name: "AI Action Details — The Crypt (GM)", flags: { [MODULE_ID]: { aiHistory: { historyId: "h1", kind: "gm" } } } });
    expect(buildJournalDownloadControls({ document: doc, isGM: true, preference: "md", deps })).toHaveLength(2);
  });
  it("returns nothing for ordinary, flag-less or historyId-less documents", () => {
    const { deps } = setup();
    const b = (document) => buildJournalDownloadControls({ document, isGM: false, preference: "md", deps });
    expect(b({ name: "Notes", flags: {} })).toEqual([]);
    expect(b({ name: "x", flags: { [MODULE_ID]: { aiHistory: { kind: "public" } } } })).toEqual([]);
    expect(b({ name: "x", flags: { [MODULE_ID]: { aiHistory: { historyId: "" } } } })).toEqual([]);
    expect(b(null)).toEqual([]);
    expect(b(undefined)).toEqual([]);
  });
  it("reads the flag through getFlag when present", () => {
    const { deps } = setup();
    const doc = { name: "AI Action History — A", getFlag: (m, k) => (k === "aiHistory" ? { historyId: "h9" } : undefined), flags: {} };
    expect(buildJournalDownloadControls({ document: doc, isGM: false, preference: "md", deps })).toHaveLength(2);
  });
  it("clicking calls downloadAiHistory with the current user's role context and run", async () => {
    const { deps } = setup({ isGM: true });
    const c = buildJournalDownloadControls({ document: journal(), isGM: true, preference: "md", deps });
    await c[1].onClick();
    expect(deps.downloadAiHistory).toHaveBeenCalledWith({ format: "json", historyId: "h1", dungeonName: "The Crypt" });
    expect(deps.listArchivedEncounters).toHaveBeenCalledWith({ historyId: "h1", isGM: true });
  });
  it("dungeon name falls back to the scene name, then 'run'", async () => {
    const { deps } = setup();
    const doc = journal({ name: "Random", flags: { [MODULE_ID]: { aiHistory: { historyId: "h1", sceneId: "s1" } } } });
    await buildJournalDownloadControls({ document: doc, isGM: false, preference: "md", deps })[0].onClick();
    expect(deps.downloadAiHistory).toHaveBeenLastCalledWith({ format: "md", historyId: "h1", dungeonName: "Scene Name" });
    const doc2 = journal({ name: "Random", flags: { [MODULE_ID]: { aiHistory: { historyId: "h1" } } } });
    await buildJournalDownloadControls({ document: doc2, isGM: false, preference: "md", deps })[0].onClick();
    expect(deps.downloadAiHistory).toHaveBeenLastCalledWith({ format: "md", historyId: "h1", dungeonName: "run" });
  });
  it("explains and does not download when the run has no structured data", async () => {
    const { deps, ui } = setup({ encounters: [{ combatId: "e1", hasRecords: false }] });
    const c = buildJournalDownloadControls({ document: journal(), isGM: false, preference: "md", deps });
    expect(c).toHaveLength(2);
    expect(c[0].tooltip).toBe(NO_DATA_TEXT);
    expect(NO_DATA_TEXT).toBe("This run has no structured data to export");
    await c[0].onClick();
    expect(ui.notifications.info).toHaveBeenCalledWith(NO_DATA_TEXT);
    expect(deps.downloadAiHistory).not.toHaveBeenCalled();
  });
  it("no tooltip when data exists", () => {
    const { deps } = setup();
    const c = buildJournalDownloadControls({ document: journal(), isGM: false, preference: "md", deps });
    expect(c[0].tooltip).toBeUndefined();
  });
});
