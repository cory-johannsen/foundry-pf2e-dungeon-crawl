import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../tools/check-version-bump.mjs";

// #2064: the git-reading half, in a throwaway repo with a fake origin/main.
const CLI = join(dirname(fileURLToPath(import.meta.url)), "../tools/check-version-bump.mjs");
let dir;
const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
const manifest = (version) => JSON.stringify({ id: "m", version }, null, 2) + "\n";
const commit = (msg) => { git("add", "-A"); git("commit", "-q", "-m", msg); return git("rev-parse", "--short", "HEAD"); };
const setMain = () => git("update-ref", "refs/remotes/origin/main", "HEAD");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vcheck-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  write("module.json", manifest("0.1.0"));
  commit("one");
  write("module.json", manifest("0.1.1"));
  commit("two");
  setMain();
  git("checkout", "-q", "-b", "pr");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("pr mode, tolerant (#2386: the version is assigned at merge)", () => {
  it("a docs-only diff passes", () => {
    write("docs/a.md", "x");
    commit("docs");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a code change with no bump passes", () => {
    write("scripts/a.mjs", "x");
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(true);
    expect(r.messages[0]).toContain("assigned at merge");
  });
  it("a hand bump above the merge base passes", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a stale hand bump, equal to a version main has since taken, passes (the merge base is older)", () => {
    git("checkout", "-q", "-b", "stale");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    git("checkout", "-q", "main");
    write("module.json", manifest("0.1.2"));
    commit("main took 0.1.2");
    setMain();
    git("checkout", "-q", "stale");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a version equal to a v tag passes (the job decides at merge)", () => {
    git("tag", "v0.1.9");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.9"));
    commit("code");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a version below the merge base fails", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.0"));
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toMatch(/lower than the merge base's 0\.1\.1/);
  });
  it("a malformed version fails", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("not-a-version"));
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain("not x.y.z");
  });
  it("a missing origin/main throws (the CLI exits 2)", () => {
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(() => runCheck({ mode: "pr", cwd: dir })).toThrow();
    let code = null;
    try { execFileSync("node", [CLI, "--pr"], { cwd: dir, stdio: "ignore" }); } catch (err) { code = err.status; }
    expect(code).toBe(2);
  });
});

describe("pr mode, strict", () => {
  it("an unchanged version passes", () => {
    write("scripts/a.mjs", "x");
    commit("code");
    expect(runCheck({ mode: "pr", strict: true, cwd: dir }).ok).toBe(true);
  });
  it("a changed version fails naming the manifest", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    const r = runCheck({ mode: "pr", strict: true, cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain("module.json");
    expect(r.messages[0]).toContain("assigned at merge");
  });
  it("a changed download alone fails", () => {
    write("scripts/a.mjs", "x");
    write("module.json", JSON.stringify({ id: "m", version: "0.1.1", download: "https://example.com/other.zip" }, null, 2) + "\n");
    commit("code");
    // the fixture manifests carry no download, so the base value is null and this differs
    const r = runCheck({ mode: "pr", strict: true, cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain("download");
  });
  it("the art manifest is checked only when modules/art/ changed", () => {
    write("modules/art/module.json", manifest("0.1.0"));
    git("checkout", "-q", "main");
    git("merge", "-q", "pr");
    commit("art base");
    setMain();
    git("checkout", "-q", "-B", "pr3");
    write("scripts/a.mjs", "x");
    commit("code");
    expect(runCheck({ mode: "pr", strict: true, cwd: dir }).ok).toBe(true);
    write("modules/art/module.json", manifest("0.1.1"));
    commit("art version");
    expect(runCheck({ mode: "pr", strict: true, cwd: dir }).ok).toBe(false);
  });
  it("a docs-only diff passes", () => {
    write("docs/a.md", "x");
    commit("docs");
    expect(runCheck({ mode: "pr", strict: true, cwd: dir }).ok).toBe(true);
  });
  it("the CLI accepts --strict and the usage names it", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    let code = null;
    try { execFileSync("node", [CLI, "--pr", "--strict"], { cwd: dir, stdio: "ignore" }); } catch (err) { code = err.status; }
    expect(code).toBe(1);
    let usage = "";
    try { execFileSync("node", [CLI], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] }); } catch (err) { usage = String(err.stderr); }
    expect(usage).toContain("--strict");
  });
});

describe("push mode (no bump required)", () => {
  it("a runtime change without a bump passes", () => {
    write("scripts/a.mjs", "x");
    commit("code");
    expect(runCheck({ mode: "push", cwd: dir }).ok).toBe(true);
  });
  it("a bump above the parent passes, ignoring a release tag on HEAD", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    git("tag", "v0.1.2");
    expect(runCheck({ mode: "push", cwd: dir }).ok).toBe(true);
  });
  it("a bump to an already-tagged version fails", () => {
    git("tag", "v0.1.9");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.9"));
    commit("code");
    const r = runCheck({ mode: "push", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain("v0.1.9");
  });
  it("a bump to a version main already used fails naming the commit", () => {
    write("module.json", manifest("0.1.5"));
    const sha = commit("five");
    write("module.json", manifest("0.1.3"));
    commit("down");
    write("module.json", manifest("0.1.5"));
    commit("five again");
    const r = runCheck({ mode: "push", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain(sha);
  });
  it("a chore(release) commit that raises the version passes", () => {
    write("module.json", manifest("0.1.2"));
    commit("chore(release): v0.1.2");
    expect(runCheck({ mode: "push", cwd: dir }).ok).toBe(true);
  });
});

// #2466: a rename is two changes (the old path goes away, the new one appears); git's default collapses it to the new path.
describe("renames (#2466)", () => {
  const body = "export const value = 1;\n".repeat(30);
  const seed = (path) => { write(path, body); commit("seed " + path); setMain(); git("checkout", "-q", "-B", "pr"); };
  const move = (from, to) => { mkdirSync(dirname(join(dir, to)), { recursive: true }); git("mv", from, to); commit("move"); };
  for (const mode of ["pr", "push"]) {
    it(`${mode}: a runtime file renamed into docs/ is not docs-only`, () => {
      seed("scripts/x.mjs");
      if (mode === "push") git("checkout", "-q", "main"), git("merge", "-q", "--ff-only", "pr");
      move("scripts/x.mjs", "docs/x.mjs");
      const r = runCheck({ mode, cwd: dir });
      expect(r.messages.join("\n")).not.toContain("docs-only or empty diff");
      expect(r.messages.join("\n")).toContain("module.json");
    });
    it(`${mode}: a docs file renamed within docs/ stays docs-only`, () => {
      seed("docs/a.md");
      if (mode === "push") git("checkout", "-q", "main"), git("merge", "-q", "--ff-only", "pr");
      move("docs/a.md", "docs/b.md");
      expect(runCheck({ mode, cwd: dir }).messages.join("\n")).toContain("docs-only or empty diff");
    });
    it(`${mode}: a docs file renamed out of docs/ into scripts/ is a runtime change`, () => {
      seed("docs/a.md");
      if (mode === "push") git("checkout", "-q", "main"), git("merge", "-q", "--ff-only", "pr");
      move("docs/a.md", "scripts/a.mjs");
      expect(runCheck({ mode, cwd: dir }).messages.join("\n")).not.toContain("docs-only or empty diff");
    });
  }
  it("a pure docs change is docs-only (control)", () => {
    write("docs/new.md", "x");
    commit("docs");
    expect(runCheck({ mode: "pr", cwd: dir }).messages.join("\n")).toContain("docs-only or empty diff");
  });
  it("a user diff.renames config cannot change the result", () => {
    git("config", "diff.renames", "copies");
    seed("scripts/x.mjs");
    move("scripts/x.mjs", "docs/x.mjs");
    expect(runCheck({ mode: "pr", cwd: dir }).messages.join("\n")).not.toContain("docs-only or empty diff");
  });
  it("paths with spaces and quotes are listed as written", () => {
    seed("scripts/odd name \"q\".mjs");
    move("scripts/odd name \"q\".mjs", "docs/odd name.md");
    expect(runCheck({ mode: "pr", cwd: dir }).messages.join("\n")).not.toContain("docs-only or empty diff");
  });
});
