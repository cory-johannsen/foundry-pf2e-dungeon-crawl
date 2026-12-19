import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Consistency of the Monday Night Abominations feat audit document (#2569).
const ROOT = new URL("..", import.meta.url).pathname;
const DOC = "docs/audits/monday-night-abominations-feat-audit.md";
const SPEC = "docs/superpowers/specs/2026-12-13-monday-night-abominations-feat-audit-design.md";

const cells = (line) => line.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());

function parseTable(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("| Feat |"));
  if (start < 0) return { header: [], rows: [] };
  const rows = [];
  for (let i = start + 2; i < lines.length && lines[i].startsWith("|"); i++) rows.push(cells(lines[i]));
  return { header: cells(lines[start]), rows };
}

const doc = readFileSync(join(ROOT, DOC), "utf8");
const spec = readFileSync(join(ROOT, SPEC), "utf8");
const { header, rows } = parseTable(doc);
const specTable = parseTable(spec);

describe("Monday Night Abominations feat audit (#2569)", () => {
  it("has the Ticket column and 51 rows of 8 cells", () => {
    expect(header).toEqual(["Feat", "Category", "Who", "Type", "Status", "Evidence", "Note", "Ticket"]);
    expect(rows).toHaveLength(51);
    for (const r of rows) expect(r, r[0]).toHaveLength(8);
  });

  it("tallies the statuses", () => {
    const tally = {};
    for (const r of rows) tally[r[4]] = (tally[r[4]] ?? 0) + 1;
    expect(tally).toEqual({ System: 28, Module: 10, "Not combat": 6, Gap: 7 });
  });

  it("links a ticket on every Gap row and on Mountain Stance, and nowhere else", () => {
    for (const r of rows) {
      if (r[4] === "Gap" || r[0] === "Mountain Stance") expect(r[7], r[0]).toMatch(/#\d{4}/);
      else expect(r[7], r[0]).toBe("");
    }
  });

  it("names each feat once", () => {
    const names = rows.map((r) => r[0]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("states the same four counts in the Result paragraph", () => {
    const m = doc.match(/Of 51 distinct entries: (\d+) are done by the system's own rule elements, (\d+) by this module \((\d+) automated\), (\d+) are not combat, and (\d+) are gaps\./);
    expect(m).not.toBeNull();
    expect(m.slice(1).map(Number)).toEqual([28, 10, 38, 6, 7]);
  });

  it("copies the spec's table verbatim apart from the Ticket column", () => {
    expect(rows.map((r) => r.slice(0, 7))).toEqual(specTable.rows);
  });
});
