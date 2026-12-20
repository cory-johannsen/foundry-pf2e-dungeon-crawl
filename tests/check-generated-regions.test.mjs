import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { violations, parseHunks, checkAgainst, CLUSTERS_DOC, ARCH_DOC } from "../tools/check-generated-regions.mjs";
import { ARCH_START, ARCH_END } from "../tools/lib/generated-docs.mjs";

// #2806: hand edits to the generated docs are rejected; edits to prose around the block are not.
const BASE = ["# T", "prose one", "prose two", ARCH_START, "```mermaid", "graph LR", "a --> b", "```", ARCH_END, "tail"].join("\n") + "\n";
const lines = BASE.split("\n");
const edit = (n, text) => lines.map((l, i) => (i + 1 === n ? text : l)).join("\n");
const diff = (oldStart, oldCount, newStart, newCount) => `diff --git a/x b/x\n@@ -${oldStart}${oldCount === 1 ? "" : `,${oldCount}`} +${newStart}${newCount === 1 ? "" : `,${newCount}`} @@\n-x\n+y\n`;
const v = (changedFiles, d, headText = BASE, baseText = BASE) => violations({ changedFiles, diffFor: () => d, baseText, headText });

describe("parseHunks", () => {
  it("reads counts, defaulting to 1", () => {
    expect(parseHunks("@@ -3 +3 @@\n@@ -10,2 +12,0 @@\n")).toEqual([
      { oldStart: 3, oldCount: 1, newStart: 3, newCount: 1 },
      { oldStart: 10, oldCount: 2, newStart: 12, newCount: 0 },
    ]);
  });
});

describe("violations", () => {
  it("any change to the clusters doc fails and names the file", () => {
    const r = v([CLUSTERS_DOC], "");
    expect(r).toHaveLength(1);
    expect(r[0]).toContain(CLUSTERS_DOC);
    expect(r[0]).toContain("regenerates");
  });
  it("a prose edit outside the markers passes", () => {
    expect(v([ARCH_DOC], diff(2, 1, 2, 1), edit(2, "prose edited"))).toEqual([]);
    expect(v([ARCH_DOC], diff(10, 1, 10, 1), edit(10, "tail edited"))).toEqual([]);
  });
  it("an edit inside the block fails (a changed line, an added line, a deleted line)", () => {
    expect(v([ARCH_DOC], diff(7, 1, 7, 1), edit(7, "a --> c"))).toHaveLength(1);
    expect(v([ARCH_DOC], diff(7, 0, 8, 1), BASE)).toHaveLength(1);
    expect(v([ARCH_DOC], diff(6, 2, 5, 0), BASE)).toHaveLength(1);
  });
  it("a PR touching neither passes", () => {
    expect(v(["scripts/a.mjs", "docs/other.md"], "")).toEqual([]);
  });
  it("the migration (no markers at the base) may add the markers and refresh the block", () => {
    expect(violations({ changedFiles: [ARCH_DOC], diffFor: () => diff(5, 3, 5, 5), baseText: "# T\nprose\n", headText: BASE })).toEqual([]);
  });
  it("removing or damaging the markers is a violation", () => {
    expect(violations({ changedFiles: [ARCH_DOC], diffFor: () => diff(4, 1, 4, 0), baseText: BASE, headText: BASE.replace(ARCH_START, "") })[0]).toContain("markers");
  });
  it("an unreadable diff fails safe and names the cause", () => {
    const r = violations({ changedFiles: [ARCH_DOC], diffFor: () => { throw new Error("bad object"); }, baseText: BASE, headText: BASE });
    expect(r).toHaveLength(1);
    expect(r[0]).toContain("bad object");
  });
});

describe("checkAgainst over a real git repository", () => {
  const sh = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  it("fails a branch that edits the block, passes one that edits prose, and fails safe on an unknown base", () => {
    const dir = mkdtempSync(join(tmpdir(), "regions-"));
    const prev = process.cwd();
    try {
      sh(dir, "init", "-q", "-b", "main");
      for (const [k, val] of [["user.email", "t@e.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(dir, "config", k, val);
      mkdirSync(join(dir, "docs"));
      writeFileSync(join(dir, ARCH_DOC), BASE);
      sh(dir, "add", "-A"); sh(dir, "commit", "-q", "-m", "base");
      sh(dir, "checkout", "-q", "-b", "prose");
      writeFileSync(join(dir, ARCH_DOC), edit(2, "prose edited"));
      sh(dir, "commit", "-qam", "prose");
      process.chdir(dir);
      expect(checkAgainst("main")).toEqual([]);
      sh(dir, "checkout", "-q", "-b", "block", "main");
      writeFileSync(join(dir, ARCH_DOC), edit(7, "a --> c"));
      sh(dir, "commit", "-qam", "block");
      expect(checkAgainst("main")).toHaveLength(1);
      expect(checkAgainst("no-such-ref")[0]).toContain("could not be read");
    } finally {
      process.chdir(prev);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
