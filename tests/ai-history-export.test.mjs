import { describe, it, expect } from "vitest";
import {
  escapeMarkdown,
  sortEncountersOldestFirst,
  exportFilename,
  slugify,
  buildHistoryJson,
  buildHistoryMarkdown,
} from "../scripts/ai-history-export.mjs";

const pub = (over = {}) => ({
  combatantId: "c1", round: 1, turn: 0, index: 0, type: "strike", kind: "attack", cost: 1,
  summary: "Strike the fighter", target: { id: "t", name: "Fighter" }, result: { text: "hit", tone: "success" },
  visibility: "all", rationale: "SECRET-RATIONALE", source: "fallback", gmNote: "SECRET-NOTE",
  alternatives: [{ summary: "ALT-ONE", chosen: true }, { summary: "ALT-TWO" }], moreCount: 2,
  meta: { model: "reasoning" }, fallbackReason: "SECRET-FALLBACK", ...over,
});
const gmOnly = () => pub({ combatantId: "c2", visibility: "gm", summary: "GM-ONLY-ROW" });
const enc = (over = {}) => ({
  combatId: "e1", label: "Room 1 - Combat", recordedAt: 100, hasRecords: true, truncated: false,
  records: [pub(), gmOnly()], names: { c1: "Goblin", c2: "Ogre" }, ...over,
});
const opts = { dungeonName: "Crypt", historyId: "h1", exportedAt: "2026-10-09T18:00:00.000Z" };

describe("escapeMarkdown", () => {
  it("escapes specials, newlines and leading markers", () => {
    expect(escapeMarkdown("a | b `c` <i> *x* _y_ [z]")).toBe("a \\| b \\`c\\` \\<i\\> \\*x\\* \\_y\\_ \\[z\\]");
    expect(escapeMarkdown("a\nb")).toBe("a b");
    expect(escapeMarkdown("# h")).toBe("\\# h");
    expect(escapeMarkdown("- h")).toBe("\\- h");
    expect(escapeMarkdown("+ h")).toBe("\\+ h");
    expect(escapeMarkdown("1. h")).toBe("\\1. h");
    expect(escapeMarkdown(null)).toBe("");
    expect(escapeMarkdown(5)).toBe("5");
  });
});

describe("sortEncountersOldestFirst", () => {
  it("is stable, oldest first, undated first", () => {
    const a = enc({ combatId: "a", recordedAt: 5 });
    const b = enc({ combatId: "b", recordedAt: 5 });
    const c = enc({ combatId: "c", recordedAt: 1 });
    const d = enc({ combatId: "d", recordedAt: undefined });
    const input = [a, b, c, d];
    expect(sortEncountersOldestFirst(input).map((e) => e.combatId)).toEqual(["d", "c", "a", "b"]);
    expect(input[0]).toBe(a);
  });
});

describe("exportFilename", () => {
  const now = new Date(2026, 9, 9, 18, 5);
  it("slugs and stamps", () => {
    expect(exportFilename({ dungeonName: "The Sunken Crypt!", format: "md", now })).toBe("ai-history-the-sunken-crypt-20261009-1805.md");
    expect(exportFilename({ dungeonName: "", format: "json", now })).toBe("ai-history-run-20261009-1805.json");
    const long = exportFilename({ dungeonName: "a".repeat(100), format: "md", now });
    expect(long).toBe(`ai-history-${"a".repeat(40)}-20261009-1805.md`);
  });
});

describe("buildHistoryJson", () => {
  it("public audience leaks nothing", () => {
    const out = buildHistoryJson([enc(), enc({ combatId: "e2", recordedAt: 200 })], { isGM: false, ...opts });
    expect(out.audience).toBe("public");
    const text = JSON.stringify(out);
    for (const s of ["GM-ONLY-ROW", "SECRET", "ALT-ONE", "moreCount", "meta", "fallbackReason", "source"]) expect(text).not.toContain(s);
    expect(out.encounters[0].records).toHaveLength(1);
  });
  it("gm keeps everything", () => {
    const e = enc();
    const out = buildHistoryJson([e], { isGM: true, ...opts });
    expect(out.audience).toBe("gm");
    expect(out.encounters[0].records).toEqual(e.records);
  });
  it("top-level fields, legacy omission, ordering", () => {
    const legacy = enc({ combatId: "l", hasRecords: false, records: [] });
    const out = buildHistoryJson(
      [enc({ combatId: "b", recordedAt: 5 }), enc({ combatId: "a", recordedAt: 5 }), legacy, enc({ combatId: "u", recordedAt: undefined })],
      { isGM: true, ...opts },
    );
    expect(out).toMatchObject({ schemaVersion: 1, module: "pf2e-dungeon-crawl", run: { dungeonName: "Crypt", historyId: "h1" }, exportedAt: opts.exportedAt, legacyOmitted: 1 });
    expect(out.encounters.map((e) => e.combatId)).toEqual(["u", "b", "a"]);
    expect(Object.keys(out.encounters[0]).sort()).toEqual(["combatId", "label", "recordedAt", "records", "truncated"]);
  });
  it("malformed records export empty", () => {
    const out = buildHistoryJson([enc({ records: "x" })], { isGM: true, ...opts });
    expect(out.encounters[0].records).toEqual([]);
  });
});

describe("buildHistoryMarkdown", () => {
  it("public: table, no GM content", () => {
    const md = buildHistoryMarkdown([enc()], { isGM: false, ...opts });
    expect(md).toContain("# AI Action History -- Crypt");
    expect(md).toContain("Audience: Public");
    expect(md).toContain("## Room 1 - Combat");
    expect(md).toContain("### Round 1");
    expect(md).toContain("| Combatant | Action | Target | Result |");
    expect(md).toContain("Goblin");
    for (const s of ["GM-ONLY-ROW", "SECRET", "ALT-ONE", "Rationale", "Model:"]) expect(md).not.toContain(s);
  });
  it("gm: bullets with details", () => {
    const md = buildHistoryMarkdown([enc()], { isGM: true, ...opts });
    expect(md).toContain("Audience: GM");
    expect(md).not.toContain("| Combatant |");
    expect(md).toContain("Rationale: SECRET-RATIONALE");
    expect(md).toContain("GM note: SECRET-NOTE");
    expect(md).toContain("Fallback heuristic");
    expect(md).toContain("Alternatives:");
    expect(md).toContain("ALT-ONE (chosen)");
    expect(md).toContain("+2 more");
    expect(md).toContain("Model: reasoning");
    expect(md).toContain("GM-ONLY-ROW");
  });
  it("escapes hostile text", () => {
    const e = enc({ records: [pub({ summary: "a | b `code` <script>x</script>\n# not a heading" })], names: { c1: "Gob*lin_" } });
    const md = buildHistoryMarkdown([e], { isGM: false, ...opts });
    expect(md).not.toContain("<script>");
    expect(md).toContain("a \\| b \\`code\\` \\<script\\>x\\</script\\> # not a heading");
    expect(md).toContain("Gob\\*lin\\_");
    const row = md.split("\n").find((l) => l.includes("not a heading"));
    expect(row.startsWith("| ")).toBe(true);
  });
  it("legacy, truncated, malformed, null round", () => {
    const md = buildHistoryMarkdown(
      [
        enc({ combatId: "l", label: "Legacy", recordedAt: 1, hasRecords: false, records: [] }),
        enc({ combatId: "t", label: "Trunc", recordedAt: 2, truncated: true }),
        enc({ combatId: "m", label: "Bad", recordedAt: 3, records: "x" }),
        enc({ combatId: "n", label: "Nor", recordedAt: 4, records: [pub({ round: 2 }), pub({ round: null })] }),
      ],
      { isGM: false, ...opts },
    );
    expect(md).toMatch(/## Legacy\n[\s\S]*\(no structured data\)/);
    expect(md).toContain("(truncated -- older actions trimmed)");
    expect(md).toMatch(/## Bad\n[\s\S]*\(no records\)/);
    expect(md.indexOf("### No round")).toBeLessThan(md.indexOf("### Round 2"));
  });
});

describe("#1153 slugify", () => {
  it("lowercases, reduces to [a-z0-9-], trims and caps", () => {
    expect(slugify("Room 4 -- Combat!", { max: 60, fallback: "encounter" })).toBe("room-4-combat");
    expect(slugify("Caf\u00e9 \u00dcber", { max: 60, fallback: "encounter" })).toBe("caf-ber");
    expect(slugify("a".repeat(59) + " b", { max: 60, fallback: "x" })).toBe("a".repeat(59));
    expect(slugify("", { max: 60, fallback: "encounter" })).toBe("encounter");
    expect(slugify("!!!", { max: 60, fallback: "encounter" })).toBe("encounter");
    expect(slugify(undefined, { max: 40, fallback: "run" })).toBe("run");
  });
});

describe("#1153 exportFilename encounter variant", () => {
  const now = new Date(2026, 9, 9, 18, 5);
  const at = new Date(2026, 8, 1, 7, 3).getTime();
  it("run filename is unchanged", () => {
    expect(exportFilename({ dungeonName: "The Sunken Crypt!", format: "md", now })).toBe("ai-history-the-sunken-crypt-20261009-1805.md");
    expect(exportFilename({ dungeonName: "a".repeat(100), format: "json", now })).toBe(`ai-history-${"a".repeat(40)}-20261009-1805.json`);
    expect(exportFilename({ dungeonName: "", format: "md", now })).toBe("ai-history-run-20261009-1805.md");
  });
  it("names the encounter and its recorded time", () => {
    expect(exportFilename({ dungeonName: "Crypt", format: "md", now, encounterLabel: "Room 4 - Combat", recordedAt: at }))
      .toBe("ai-history-crypt-room-4-combat-20260901-0703.md");
  });
  it("falls back to now for missing or non-finite recordedAt", () => {
    for (const recordedAt of [undefined, NaN]) {
      expect(exportFilename({ dungeonName: "Crypt", format: "json", now, encounterLabel: "R", recordedAt }))
        .toBe("ai-history-crypt-r-20261009-1805.json");
    }
  });
  it("caps the encounter slug at 60 and falls back to encounter", () => {
    const f = exportFilename({ dungeonName: "Crypt", format: "md", now, encounterLabel: "a".repeat(59) + "-b".repeat(10), recordedAt: at });
    expect(f).toBe(`ai-history-crypt-${"a".repeat(59)}-20260901-0703.md`);
    expect(exportFilename({ dungeonName: "Crypt", format: "md", now, encounterLabel: "???", recordedAt: at }))
      .toBe("ai-history-crypt-encounter-20260901-0703.md");
  });
});

describe("#1153 builders scope", () => {
  it("JSON run output is unchanged apart from scope", () => {
    const out = buildHistoryJson([enc(), enc({ combatId: "e2", recordedAt: 200 })], { isGM: true, ...opts });
    const { scope, ...rest } = out;
    expect(scope).toBe("run");
    expect(Object.keys(rest)).toEqual(["schemaVersion", "module", "run", "exportedAt", "audience", "legacyOmitted", "encounters"]);
    expect(rest.schemaVersion).toBe(1);
    expect(rest.encounters).toHaveLength(2);
  });
  it("JSON encounter scope has scope field and one encounter", () => {
    const out = buildHistoryJson([enc()], { isGM: true, scope: "encounter", ...opts });
    expect(out.scope).toBe("encounter");
    expect(out.schemaVersion).toBe(1);
    expect(out.encounters).toHaveLength(1);
  });
  it("JSON encounter scope for a player has no GM-only rows", () => {
    const text = JSON.stringify(buildHistoryJson([enc()], { isGM: false, scope: "encounter", ...opts }));
    expect(text).not.toContain("GM-ONLY-ROW");
    expect(text).not.toContain("SECRET");
  });
  it("Markdown run title unchanged and has no Scope line", () => {
    const md = buildHistoryMarkdown([enc()], { isGM: true, ...opts });
    expect(md.split("\n")[0]).toBe("# AI Action History -- Crypt");
    expect(md).not.toContain("Scope:");
  });
  it("Markdown encounter title uses the label and a Scope line", () => {
    const md = buildHistoryMarkdown([enc()], { isGM: true, scope: "encounter", ...opts });
    expect(md.split("\n")[0]).toBe("# AI Action History -- Crypt -- Room 1 - Combat");
    expect(md).toContain("Scope: encounter");
  });
  it("Markdown encounter scope for a player omits GM content", () => {
    const md = buildHistoryMarkdown([enc()], { isGM: false, scope: "encounter", ...opts });
    expect(md).not.toContain("GM-ONLY-ROW");
    expect(md).not.toContain("SECRET");
  });
  it("legacy encounter Markdown keeps the no-structured-data note", () => {
    const md = buildHistoryMarkdown([enc({ hasRecords: false, records: [] })], { isGM: true, scope: "encounter", ...opts });
    expect(md).toContain("(no structured data)");
  });
  it("truncated encounter keeps its note", () => {
    const md = buildHistoryMarkdown([enc({ truncated: true })], { isGM: true, scope: "encounter", ...opts });
    expect(md).toContain("(truncated");
  });
});

describe("candidate-stage fallback in the export (#1148)", () => {
  it("gm export carries the fallback badge and joined line; public export nothing", () => {
    const stage = { status: "timeout", reason: "no response after 20 s", fallback: true, meta: { clientMs: 20000 } };
    const e = enc({ records: [pub({ candidateStage: stage, fallbackReason: "error" })] });
    const gm = buildHistoryMarkdown([e], { isGM: true, ...opts });
    expect(gm).toContain("Badge: fallback");
    expect(gm).toContain("Candidate stage fell back (timeout, 20.0 s)");
    const pubMd = buildHistoryMarkdown([e], { isGM: false, ...opts });
    expect(pubMd).not.toMatch(/Badge|fell back|no response/);
  });
});

describe("Strategic Assessment in the export (#1109)", () => {
  const records = [pub({ assessment: { kind: "save", text: "lowest saving throw: Will (+3)" } })];
  it("gm markdown carries the learned clause; public markdown and json do not", () => {
    const e = enc({ records });
    expect(buildHistoryMarkdown([e], { isGM: true, ...opts })).toContain("learned lowest saving throw: Will (+3) (Strategic Assessment)");
    expect(buildHistoryMarkdown([e], { isGM: false, ...opts })).not.toContain("Will (+3)");
    expect(JSON.stringify(buildHistoryJson([e], { isGM: false, ...opts }))).not.toContain("Will (+3)");
  });
});

describe("Mythic Points in the export (#1117)", () => {
  const records = [pub({ mythicSpent: 1, mythicBefore: 2, mythicAfter: 1 })];
  it("gm markdown carries the clause; public markdown and json do not", () => {
    const e = enc({ records });
    expect(buildHistoryMarkdown([e], { isGM: true, ...opts })).toContain("(spent 1 mythic point, 1 left)");
    expect(buildHistoryMarkdown([e], { isGM: false, ...opts })).not.toMatch(/mythic/i);
    expect(JSON.stringify(buildHistoryJson([e], { isGM: false, ...opts }))).not.toMatch(/mythic/i);
  });
});

