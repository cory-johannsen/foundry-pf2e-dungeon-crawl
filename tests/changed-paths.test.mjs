import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { changedPathsIn } from "../tools/lib/changed-paths.mjs";
import { isDocsOnly } from "../tools/lib/docs-only.mjs";

// #2466: the one place a docs-only decision reads changed paths from; renames list both sides.
let dir;
const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
const commit = (msg) => { git("add", "-A"); git("commit", "-q", "-m", msg); };
const body = "export const value = 1;\n".repeat(30);
const move = (from, to) => { mkdirSync(dirname(join(dir, to)), { recursive: true }); git("mv", from, to); commit("move"); };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "changed-"));
  git("init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) git("config", k, v);
  write("scripts/x.mjs", body);
  write("docs/a.md", body + "doc\n");
  commit("seed");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("changedPathsIn", () => {
  it("lists both sides of a rename into docs/, so it is not docs-only", () => {
    move("scripts/x.mjs", "docs/x.mjs");
    const paths = changedPathsIn(dir, ["HEAD^", "HEAD"]);
    expect(paths.sort()).toEqual(["docs/x.mjs", "scripts/x.mjs"]);
    expect(isDocsOnly(paths)).toBe(false);
  });
  it("a docs-to-docs rename stays docs-only", () => {
    move("docs/a.md", "docs/b.md");
    const paths = changedPathsIn(dir, ["HEAD^", "HEAD"]);
    expect(paths.sort()).toEqual(["docs/a.md", "docs/b.md"]);
    expect(isDocsOnly(paths)).toBe(true);
  });
  it("a docs file renamed out into scripts/ is runtime", () => {
    move("docs/a.md", "scripts/a.mjs");
    expect(isDocsOnly(changedPathsIn(dir, ["HEAD^", "HEAD"]))).toBe(false);
  });
  it("a pure docs change is docs-only", () => {
    write("docs/new.md", "n");
    commit("docs");
    expect(isDocsOnly(changedPathsIn(dir, ["HEAD^", "HEAD"]))).toBe(true);
  });
  it("diff.renames config cannot change the result", () => {
    git("config", "diff.renames", "copies");
    move("scripts/x.mjs", "docs/x.mjs");
    expect(changedPathsIn(dir, ["HEAD^", "HEAD"]).sort()).toEqual(["docs/x.mjs", "scripts/x.mjs"]);
  });
  it("an empty range is [] and a bad ref throws", () => {
    expect(changedPathsIn(dir, ["HEAD", "HEAD"])).toEqual([]);
    expect(() => changedPathsIn(dir, ["nope...HEAD"])).toThrow();
  });
});

describe("no other caller reads --name-only", () => {
  it("only the helper names the flag", () => {
    for (const f of ["check-version-bump.mjs", "assign-version.mjs", "classify-pr-paths.mjs"]) {
      expect(readFileSync(new URL(`../tools/${f}`, import.meta.url), "utf8"), f).not.toContain("--name-only");
    }
  });
});
