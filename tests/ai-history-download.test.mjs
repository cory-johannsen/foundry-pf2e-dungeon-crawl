import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { downloadAiHistory, downloadEncounterHistory, collectArchivedEncounters } from "../scripts/ai-history-download.mjs";

const enc = (over = {}) => ({
  combatId: "e1", label: "Room 1 - Combat", recordedAt: 100, hasRecords: true, truncated: false,
  records: [{ combatantId: "c1", round: 1, summary: "Strike", result: { text: "hit", tone: "success" }, visibility: "all" }],
  names: { c1: "Goblin" }, ...over,
});

function setup({ isGM = true, encounters = [enc(), enc({ combatId: "e2", label: "Room 2", recordedAt: 200 })], ...over } = {}) {
  const notes = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const saveDataToFile = vi.fn();
  const deps = {
    game: { user: { isGM }, i18n: { localize: (k) => k, format: (k, d) => `${k}:${JSON.stringify(d)}` } },
    canvas: { scene: { id: "s1", name: "The Crypt" } },
    ui: { notifications: notes },
    saveDataToFile,
    getRunState: () => ({ aiHistoryId: "h1" }),
    now: () => new Date(2026, 9, 9, 18, 5),
    collect: vi.fn(async () => encounters),
    ...over,
  };
  return { deps, notes, saveDataToFile };
}

describe("downloadAiHistory", () => {
  it("saves Markdown for a GM", async () => {
    const { deps, notes, saveDataToFile } = setup();
    const r = await downloadAiHistory({ format: "md" }, deps);
    expect(saveDataToFile).toHaveBeenCalledTimes(1);
    const [text, mime, filename] = saveDataToFile.mock.calls[0];
    expect(text).toContain("Room 1 - Combat");
    expect(text).toContain("Room 2");
    expect(mime).toBe("text/markdown");
    expect(filename).toBe("ai-history-the-crypt-20261009-1805.md");
    expect(notes.info).toHaveBeenCalled();
    expect(r).toMatchObject({ ok: true, filename });
  });
  it("saves JSON", async () => {
    const { deps, saveDataToFile } = setup();
    await downloadAiHistory({ format: "json" }, deps);
    const [text, mime] = saveDataToFile.mock.calls[0];
    expect(JSON.parse(text).audience).toBe("gm");
    expect(mime).toBe("application/json");
  });
  it("non-GM is public", async () => {
    const { deps, saveDataToFile } = setup({ isGM: false });
    await downloadAiHistory({ format: "json" }, deps);
    expect(JSON.parse(saveDataToFile.mock.calls[0][0]).audience).toBe("public");
    expect(deps.collect).toHaveBeenCalledWith({ historyId: "h1", isGM: false });
  });
  it("no encounters warns and saves nothing", async () => {
    const { deps, notes, saveDataToFile } = setup({ encounters: [] });
    const r = await downloadAiHistory({}, deps);
    expect(saveDataToFile).not.toHaveBeenCalled();
    expect(notes.warn).toHaveBeenCalled();
    expect(r).toEqual({ ok: false, reason: "none" });
  });
  it("legacy-only still saves", async () => {
    const legacy = [enc({ hasRecords: false, records: [] }), enc({ combatId: "x", hasRecords: false, records: [] })];
    const a = setup({ encounters: legacy });
    await downloadAiHistory({ format: "md" }, a.deps);
    expect(a.saveDataToFile.mock.calls[0][0]).toContain("(no structured data)");
    const b = setup({ encounters: legacy });
    await downloadAiHistory({ format: "json" }, b.deps);
    const json = JSON.parse(b.saveDataToFile.mock.calls[0][0]);
    expect(json.legacyOmitted).toBe(2);
    expect(json.encounters).toEqual([]);
  });
  it("save failure notifies, never throws", async () => {
    const { deps, notes } = setup();
    deps.saveDataToFile = () => { throw new Error("boom"); };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await downloadAiHistory({}, deps)).toEqual({ ok: false, reason: "error" });
    expect(notes.error).toHaveBeenCalled();
  });
  it("collect failure notifies, never throws", async () => {
    const { deps, notes } = setup();
    deps.collect = async () => { throw new Error("boom"); };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await downloadAiHistory({}, deps)).toEqual({ ok: false, reason: "error" });
    expect(notes.error).toHaveBeenCalled();
  });
  it("large export warns and still saves", async () => {
    const big = enc({ records: [{ combatantId: "c1", round: 1, summary: "x".repeat(5_100_000), visibility: "all" }] });
    const { deps, notes, saveDataToFile } = setup({ encounters: [big] });
    const r = await downloadAiHistory({ format: "md" }, deps);
    expect(notes.warn).toHaveBeenCalled();
    expect(saveDataToFile).toHaveBeenCalled();
    expect(r.ok).toBe(true);
  });
  it("unknown format falls back to Markdown", async () => {
    const { deps, saveDataToFile } = setup();
    await downloadAiHistory({ format: "pdf" }, deps);
    expect(saveDataToFile.mock.calls[0][1]).toBe("text/markdown");
  });
});

describe("collectArchivedEncounters", () => {
  it("survives one throwing load", async () => {
    const entries = [
      { combatId: "a", label: "A", recordedAt: 1, pageUuid: "pa" },
      { combatId: "b", label: "B", recordedAt: 2, pageUuid: "pb" },
    ];
    vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await collectArchivedEncounters(
      { historyId: "h", isGM: true },
      {
        list: () => entries,
        load: (uuid) => {
          if (uuid === "pa") throw new Error("x");
          return { records: [{ summary: "s" }], names: { c: "N" }, truncated: true, hasRecords: true };
        },
      },
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ combatId: "a", records: [], hasRecords: true, names: {} });
    expect(out[1]).toMatchObject({ combatId: "b", label: "B", recordedAt: 2, truncated: true, records: [{ summary: "s" }] });
  });
});

describe("locale and wiring (#1014)", () => {
  it("lang has the seven keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["Download", "DownloadDone", "DownloadFailed", "DownloadJson", "DownloadLarge", "DownloadMarkdown", "DownloadNone"]) {
      expect(lang[`PF2EDC.AiActionLog.${k}`], k).toBeTruthy();
    }
  });
});

describe("downloadAiHistory follows a chosen run (#1150)", () => {
  it("collects the given run and names the file/document after its dungeon", async () => {
    const { deps, saveDataToFile } = setup();
    const r = await downloadAiHistory({ format: "json", historyId: "old-run", dungeonName: "Old Keep" }, deps);
    expect(deps.collect).toHaveBeenCalledWith({ historyId: "old-run", isGM: true });
    const [text, , filename] = saveDataToFile.mock.calls[0];
    expect(JSON.parse(text).run).toMatchObject({ dungeonName: "Old Keep", historyId: "old-run" });
    expect(filename).toBe("ai-history-old-keep-20261009-1805.json");
    expect(filename).not.toContain("crypt");
    expect(r.ok).toBe(true);
  });
  it("without arguments still uses the scene's current run and name", async () => {
    const { deps, saveDataToFile } = setup();
    await downloadAiHistory({ format: "json" }, deps);
    expect(deps.collect).toHaveBeenCalledWith({ historyId: "h1", isGM: true });
    expect(JSON.parse(saveDataToFile.mock.calls[0][0]).run.dungeonName).toBe("The Crypt");
  });
  it("a historyId without a name falls back to the scene name", async () => {
    const { deps, saveDataToFile } = setup();
    await downloadAiHistory({ format: "json", historyId: "x" }, deps);
    expect(JSON.parse(saveDataToFile.mock.calls[0][0]).run.dungeonName).toBe("The Crypt");
  });
});

describe("#1153 single-encounter scope", () => {
  const e1 = enc({ combatId: "e1", label: "Room 1 - Combat", recordedAt: new Date(2026, 8, 1, 7, 3).getTime() });
  const e2 = enc({ combatId: "e2", label: "Room 2", recordedAt: 200 });
  it("scope run is unchanged", async () => {
    const { deps, saveDataToFile } = setup({ encounters: [e2, e1] });
    await downloadAiHistory({ format: "md", scope: "run" }, deps);
    const [text, , filename] = saveDataToFile.mock.calls[0];
    expect(filename).toBe("ai-history-the-crypt-20261009-1805.md");
    expect(text).toContain("Room 1 - Combat");
    expect(text).toContain("Room 2");
  });
  it("an unknown scope behaves as run", async () => {
    const { deps, saveDataToFile } = setup({ encounters: [e2, e1] });
    await downloadAiHistory({ format: "json", scope: "bogus" }, deps);
    expect(JSON.parse(saveDataToFile.mock.calls[0][0]).encounters).toHaveLength(2);
  });
  it("encounter scope exports one encounter named after it", async () => {
    const { deps, saveDataToFile } = setup({ encounters: [e2, e1] });
    const r = await downloadAiHistory({ format: "json", scope: "encounter", combatId: "e1" }, deps);
    const [text, , filename] = saveDataToFile.mock.calls[0];
    const json = JSON.parse(text);
    expect(json.scope).toBe("encounter");
    expect(json.encounters.map((e) => e.combatId)).toEqual(["e1"]);
    expect(filename).toBe("ai-history-the-crypt-room-1-combat-20260901-0703.json");
    expect(r).toMatchObject({ ok: true, filename });
  });
  it("unknown combatId notifies and saves nothing", async () => {
    const { deps, notes, saveDataToFile } = setup({ encounters: [e1] });
    const r = await downloadAiHistory({ format: "md", scope: "encounter", combatId: "nope" }, deps);
    expect(r).toEqual({ ok: false, reason: "gone" });
    expect(saveDataToFile).not.toHaveBeenCalled();
    expect(notes.warn).toHaveBeenCalledWith("PF2EDC.AiActionLog.EncounterGone");
  });
  it("a legacy encounter saves as Markdown with the note", async () => {
    const legacy = enc({ combatId: "L", hasRecords: false, records: [] });
    const { deps, saveDataToFile } = setup({ encounters: [legacy] });
    const r = await downloadAiHistory({ format: "md", scope: "encounter", combatId: "L" }, deps);
    expect(r.ok).toBe(true);
    expect(saveDataToFile.mock.calls[0][0]).toContain("(no structured data)");
  });
  it("a legacy encounter as JSON is refused", async () => {
    const legacy = enc({ combatId: "L", hasRecords: false, records: [] });
    const { deps, notes, saveDataToFile } = setup({ encounters: [legacy] });
    const r = await downloadAiHistory({ format: "json", scope: "encounter", combatId: "L" }, deps);
    expect(r).toEqual({ ok: false, reason: "no-data" });
    expect(saveDataToFile).not.toHaveBeenCalled();
    expect(notes.warn).toHaveBeenCalledWith("PF2EDC.AiActionLog.EncounterNoData");
  });
  it("without combatId uses the newest of the current run and names it", async () => {
    const { deps, notes, saveDataToFile } = setup({ encounters: [e2, e1] });
    const r = await downloadAiHistory({ format: "md", scope: "encounter" }, deps);
    expect(deps.collect).toHaveBeenCalledWith({ historyId: "h1", isGM: true });
    expect(saveDataToFile.mock.calls[0][0]).not.toContain("Room 1 - Combat");
    expect(saveDataToFile.mock.calls[0][0]).toContain("Room 2");
    expect(notes.info).toHaveBeenCalledWith(expect.stringContaining("DownloadDoneEncounter"));
    expect(notes.info.mock.calls[0][0]).toContain("Room 2");
    expect(r.ok).toBe(true);
  });
  it("no encounters still warns none", async () => {
    const { deps, notes } = setup({ encounters: [] });
    const r = await downloadAiHistory({ scope: "encounter" }, deps);
    expect(r).toEqual({ ok: false, reason: "none" });
    expect(notes.warn).toHaveBeenCalledWith("PF2EDC.AiActionLog.DownloadNone");
  });
  it("alias equals the scoped call", async () => {
    const a = setup({ encounters: [e2, e1] });
    const b = setup({ encounters: [e2, e1] });
    await downloadEncounterHistory({ historyId: "h1", combatId: "e1", format: "md" }, a.deps);
    await downloadAiHistory({ historyId: "h1", combatId: "e1", format: "md", scope: "encounter" }, b.deps);
    expect(a.saveDataToFile.mock.calls[0]).toEqual(b.saveDataToFile.mock.calls[0]);
  });
  it("a player export holds only public rows", async () => {
    const mixed = enc({
      combatId: "e1",
      records: [
        { combatantId: "c1", round: 1, summary: "PUBLIC-ROW", result: { text: "hit", tone: "success" }, visibility: "all" },
        { combatantId: "c1", round: 1, summary: "GM-ONLY-ROW", result: { text: "hit", tone: "success" }, visibility: "gm" },
      ],
    });
    const { deps, saveDataToFile } = setup({ isGM: false, encounters: [mixed] });
    await downloadAiHistory({ format: "md", scope: "encounter", combatId: "e1" }, deps);
    const text = saveDataToFile.mock.calls[0][0];
    expect(text).toContain("PUBLIC-ROW");
    expect(text).not.toContain("GM-ONLY-ROW");
  });
  it("save failure reports error", async () => {
    const { deps, notes } = setup({ encounters: [e1] });
    deps.saveDataToFile = () => { throw new Error("boom"); };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await downloadAiHistory({ scope: "encounter", combatId: "e1" }, deps)).toEqual({ ok: false, reason: "error" });
    expect(notes.error).toHaveBeenCalled();
  });
  it("lang has the new keys", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["EncounterGone", "EncounterNoData", "DownloadDoneEncounter"]) {
      expect(lang[`PF2EDC.AiActionLog.${k}`], k).toBeTruthy();
    }
  });
});
