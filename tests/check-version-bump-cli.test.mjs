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

describe("pr mode", () => {
  it("a docs-only diff passes without needing a bump", () => {
    write("docs/a.md", "x");
    commit("docs");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a code change with the same version fails", () => {
    write("scripts/a.mjs", "x");
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toMatch(/0\.1\.1.*0\.1\.2/);
  });
  it("a code change with a higher version passes", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
  });
  it("a version main once had fails naming the commit", () => {
    // main went 0.1.0 -> 0.1.1; a PR that moves the manifest back to 0.1.0 is lower, so use a gap: main 0.1.5 once, now 0.1.6
    git("checkout", "-q", "main");
    write("module.json", manifest("0.1.5"));
    const sha = commit("five");
    write("module.json", manifest("0.1.3"));
    commit("down");
    setMain();
    git("checkout", "-q", "-B", "pr2");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.5"));
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain(sha);
  });
  it("a version equal to a v tag fails naming the tag", () => {
    git("tag", "v0.1.9");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.9"));
    commit("code");
    const r = runCheck({ mode: "pr", cwd: dir });
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toContain("v0.1.9");
  });
  it("the art manifest is checked only when modules/art/ changed", () => {
    write("modules/art/module.json", manifest("0.1.0"));
    git("checkout", "-q", "main");
    git("merge", "-q", "pr");
    commit("art base");
    setMain();
    git("checkout", "-q", "-B", "pr3");
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(true);
    write("modules/art/x.json", "{}");
    commit("art file");
    expect(runCheck({ mode: "pr", cwd: dir }).ok).toBe(false);
  });
  it("a missing origin/main throws (the CLI exits 2)", () => {
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(() => runCheck({ mode: "pr", cwd: dir })).toThrow();
    let code = null;
    try { execFileSync("node", [CLI, "--pr"], { cwd: dir, stdio: "ignore" }); } catch (err) { code = err.status; }
    expect(code).toBe(2);
  });
});

describe("push mode", () => {
  it("a bump above the parent passes, ignoring a release tag on HEAD", () => {
    write("scripts/a.mjs", "x");
    write("module.json", manifest("0.1.2"));
    commit("code");
    git("tag", "v0.1.2");
    expect(runCheck({ mode: "push", cwd: dir }).ok).toBe(true);
  });
  it("an unchanged version fails", () => {
    write("scripts/a.mjs", "x");
    commit("code");
    expect(runCheck({ mode: "push", cwd: dir }).ok).toBe(false);
  });
});
