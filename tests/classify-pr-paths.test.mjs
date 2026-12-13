import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classify, classifyCheckout, changedPaths } from "../tools/classify-pr-paths.mjs";
import { isDocsOnly } from "../tools/lib/docs-only.mjs";

// #2462: the path classification the `test` workflow uses to let a docs-only PR report green fast.
const CLI = new URL("../tools/classify-pr-paths.mjs", import.meta.url).pathname;

describe("classify (pure)", () => {
  it("is exactly the shared docs-only definition", () => {
    for (const paths of [[], ["docs/a.md"], ["README.md", "CLAUDE.md", "CLAUDE.local.md", ".claude/skills/x/SKILL.md"], ["docs/a.md", "scripts/a.mjs"], ["module.json"], [".github/workflows/test.yml"], ["tools/x.mjs"], ["tests/a.test.mjs"], ["docsx/a.md"]]) {
      expect(classify(paths).docsOnly, JSON.stringify(paths)).toBe(isDocsOnly(paths));
    }
  });
  it("docs only is true, a mix is false, an empty diff is true", () => {
    expect(classify(["docs/specs/a.md", "docs/plans/b.md", "README.md"]).docsOnly).toBe(true);
    expect(classify(["docs/a.md", "scripts/a.mjs"]).docsOnly).toBe(false);
    expect(classify([]).docsOnly).toBe(true);
  });
  it("a workflow, a manifest or a test is never docs-only", () => {
    for (const p of [".github/workflows/test.yml", "module.json", "modules/art/module.json", "package.json", "tests/a.test.mjs", "tools/a.mjs", "lang/en.json"]) expect(classify([p]).docsOnly, p).toBe(false);
  });
});

describe("against a real git checkout", () => {
  let dir;
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const write = (path, text = "x\n") => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (msg) => { git("add", "-A"); git("commit", "-q", "-m", msg); };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "classify-"));
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    write("docs/a.md", "doc one\n".repeat(20));
    write("scripts/a.mjs", "export const a = 1;\n".repeat(20));
    write("README.md");
    commit("base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "-b", "pr");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const run = () => classifyCheckout({ cwd: dir });

  it("an empty diff is docs-only", () => {
    expect(run()).toMatchObject({ docsOnly: true, paths: [], error: null });
  });
  it("a PR touching only docs is docs-only", () => {
    write("docs/new.md"); write("CLAUDE.md"); write(".claude/skills/s/SKILL.md"); commit("docs");
    expect(run()).toMatchObject({ docsOnly: true, error: null });
    expect(run().paths.sort()).toEqual([".claude/skills/s/SKILL.md", "CLAUDE.md", "docs/new.md"]);
  });
  it("a mixed PR is not docs-only", () => {
    write("docs/new.md"); write("scripts/b.mjs"); commit("mixed");
    expect(run().docsOnly).toBe(false);
  });
  it("a workflow-only PR is not docs-only", () => {
    write(".github/workflows/test.yml"); commit("ci");
    expect(run().docsOnly).toBe(false);
  });
  it("a docs file renamed within docs is docs-only", () => {
    mkdirSync(join(dir, "docs/moved"), { recursive: true });
    renameSync(join(dir, "docs/a.md"), join(dir, "docs/moved/a.md")); commit("rename");
    expect(run().docsOnly).toBe(true);
  });
  it("a runtime file renamed INTO docs/ is not docs-only (both sides of the rename count)", () => {
    mkdirSync(join(dir, "docs"), { recursive: true });
    renameSync(join(dir, "scripts/a.mjs"), join(dir, "docs/a-script.md")); commit("hide a script");
    const r = run();
    expect(r.paths.sort()).toEqual(["docs/a-script.md", "scripts/a.mjs"]);
    expect(r.docsOnly).toBe(false);
  });
  it("a docs file renamed out into runtime is not docs-only", () => {
    renameSync(join(dir, "docs/a.md"), join(dir, "scripts/from-docs.mjs")); commit("promote");
    expect(run().docsOnly).toBe(false);
  });
  it("is judged against the merge base, not main's tip: what main gained since is not the PR's change", () => {
    write("docs/pr.md"); commit("pr docs");
    git("checkout", "-q", "main"); write("scripts/main-only.mjs"); commit("main moves"); git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "pr");
    expect(run()).toMatchObject({ docsOnly: true, paths: ["docs/pr.md"] });
  });
  it("fails safe: a missing base counts as NOT docs-only and reports the error", () => {
    const r = classifyCheckout({ cwd: dir, base: "origin/nope" });
    expect(r.docsOnly).toBe(false);
    expect(r.error).toBeTruthy();
    expect(() => changedPaths({ cwd: dir, base: "origin/nope" })).toThrow();
  });
  it("the CLI prints docs_only=true|false and writes $GITHUB_OUTPUT", () => {
    write("docs/new.md"); commit("docs");
    const outFile = join(dir, "gh-output.txt"); writeFileSync(outFile, "");
    const out = execFileSync("node", [CLI], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: outFile }, stdio: ["ignore", "pipe", "pipe"] });
    expect(out.trim()).toBe("docs_only=true");
    expect(readFileSync(outFile, "utf8")).toBe("docs_only=true\n");
    write("scripts/c.mjs"); commit("code");
    expect(execFileSync("node", [CLI], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" }, stdio: ["ignore", "pipe", "pipe"] }).trim()).toBe("docs_only=false");
    expect(execFileSync("node", [CLI, "--base", "origin/nope"], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" }, stdio: ["ignore", "pipe", "pipe"] }).trim()).toBe("docs_only=false");
  });
});
