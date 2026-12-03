import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { downloadAiHistory } from "../scripts/ai-history-download.mjs";
import {
  buildJournalDownloadControls,
  readDownloadPreference,
  hasStructuredData,
  NO_DATA_TEXT,
  registerJournalDownloadControls,
  FORMAT_SETTING,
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

function hookSetup({ stored = undefined, download, isGM = false, setThrows = false, getThrows = false } = {}) {
  const handlers = {};
  const Hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
  const setSetting = vi.fn(async () => { if (setThrows) throw new Error("set"); });
  const { deps } = setup({ download });
  deps.getSetting = (key) => {
    if (getThrows) throw new Error("get");
    return key === FORMAT_SETTING ? stored : undefined;
  };
  deps.setSetting = setSetting;
  deps.isGM = () => isGM;
  registerJournalDownloadControls(Hooks, deps);
  return { Hooks, handlers, deps, setSetting };
}
const app = (document) => ({ document });

describe("registerJournalDownloadControls", () => {
  it("registers on exactly one hook", () => {
    const { Hooks } = hookSetup();
    expect(Hooks.on).toHaveBeenCalledTimes(1);
    expect(Hooks.on.mock.calls[0][0]).toBe("getHeaderControlsApplicationV2");
  });
  it("appends entries only for flagged documents, once per call, using the stored preference", () => {
    const { handlers } = hookSetup({ stored: "json" });
    const cb = handlers.getHeaderControlsApplicationV2;
    const controls = [{ action: "other" }];
    cb(app(journal()), controls);
    expect(controls.map((c) => c.action)).toEqual(["other", "aiHistoryDownloadJson", "aiHistoryDownloadMd"]);
    cb(app(journal()), controls);
    expect(controls).toHaveLength(3);
    const plain = [{ action: "other" }];
    cb(app({ name: "Notes", flags: {} }), plain);
    cb({}, plain);
    cb(null, plain);
    expect(plain).toHaveLength(1);
  });
  it("swallows a thrown error and logs it", () => {
    const { handlers, deps } = hookSetup();
    deps.listArchivedEncounters.mockImplementation(() => { throw new Error("boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => handlers.getHeaderControlsApplicationV2(app(journal()), [])).not.toThrow();
    expect(err.mock.calls[0][0]).toContain("pf2e-dungeon-crawl | #1152:");
    err.mockRestore();
  });
  it("settings read failure falls back to md first", () => {
    const { handlers } = hookSetup({ getThrows: true });
    const controls = [];
    handlers.getHeaderControlsApplicationV2(app(journal()), controls);
    expect(controls[0].action).toBe("aiHistoryDownloadMd");
  });
  it("uses the current user's role, not the journal's kind", async () => {
    const { handlers, deps } = hookSetup({ isGM: true });
    const controls = [];
    handlers.getHeaderControlsApplicationV2(app(journal()), controls);
    expect(deps.listArchivedEncounters).toHaveBeenCalledWith({ historyId: "h1", isGM: true });
  });
  it("writes the preference after a successful download only", async () => {
    const ok = hookSetup({ download: vi.fn(async () => ({ ok: true })) });
    const c1 = [];
    ok.handlers.getHeaderControlsApplicationV2(app(journal()), c1);
    await c1[1].onClick();
    expect(ok.setSetting).toHaveBeenCalledWith(FORMAT_SETTING, "json");

    const bad = hookSetup({ download: vi.fn(async () => ({ ok: false, reason: "error" })) });
    const c2 = [];
    bad.handlers.getHeaderControlsApplicationV2(app(journal()), c2);
    await c2[1].onClick();
    expect(bad.setSetting).not.toHaveBeenCalled();
  });
  it("a failing preference write does not throw into the click", async () => {
    const h = hookSetup({ setThrows: true });
    const c = [];
    h.handlers.getHeaderControlsApplicationV2(app(journal()), c);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(c[0].onClick()).resolves.toBeUndefined();
    err.mockRestore();
  });
  it("does not write the preference when the run has no structured data", async () => {
    const h = hookSetup();
    h.deps.listArchivedEncounters.mockImplementation(() => [{ hasRecords: false }]);
    const c = [];
    h.handlers.getHeaderControlsApplicationV2(app(journal()), c);
    await c[0].onClick();
    expect(h.setSetting).not.toHaveBeenCalled();
  });
  it("the journal download saves exactly what the window path saves for the same run", async () => {
    const encounters = [{
      combatId: "e1", label: "Room 1", recordedAt: 100, hasRecords: true, truncated: false,
      records: [{ combatantId: "c1", round: 1, summary: "Strike", result: { text: "hit", tone: "success" }, visibility: "all" }],
      names: { c1: "Goblin" },
    }];
    const saved = [];
    const dl = {
      game: { user: { isGM: true }, i18n: { localize: (k) => k, format: (k) => k } },
      canvas: { scene: { id: "s1", name: "The Crypt" } },
      ui: { notifications: { info() {}, warn() {}, error() {} } },
      saveDataToFile: (...a) => saved.push(a),
      now: () => new Date(2026, 9, 9, 18, 5),
      collect: async () => encounters,
    };
    await downloadAiHistory({ format: "md", historyId: "h1", dungeonName: "The Crypt" }, dl);
    const { handlers, deps } = hookSetup({ isGM: true, download: (args) => downloadAiHistory(args, dl) });
    const controls = [];
    handlers.getHeaderControlsApplicationV2(app(journal()), controls);
    await controls[0].onClick();
    await downloadAiHistory({ format: "md" }, { ...dl, getRunState: () => ({ aiHistoryId: "h1" }) });
    expect(saved[1]).toEqual(saved[0]);
    expect(saved[2]).toEqual(saved[0]);
  });
});

describe("module wiring", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers the hidden client setting and the controls", () => {
    expect(src).toMatch(/register\(MODULE_ID, "aiHistoryDownloadFormat", \{[^}]*scope: "client"[^}]*config: false/);
    expect(src).toContain("registerJournalDownloadControls");
  });
});
