import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runRegenerate, REGEN_SUBJECT, GENERATED_PATHS } from "../tools/regenerate-docs.mjs";
import { isDocsOnly } from "../tools/lib/docs-only.mjs";
import { ARCH_START, ARCH_END } from "../tools/lib/generated-docs.mjs";

// #2806: the git half of the regeneration, against a throwaway work clone and a bare origin (the shape of assign-version-cli.test.mjs).
let root, work, origin;
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const g = (...args) => sh(work, ...args);
const write = (rel, text, cwd = work) => { mkdirSync(dirname(join(cwd, rel)), { recursive: true }); writeFileSync(join(cwd, rel), text); };
const commit = (msg, cwd = work) => { sh(cwd, "add", "-A"); sh(cwd, "commit", "-q", "-m", msg); return sh(cwd, "rev-parse", "HEAD"); };
const CLUSTERS = (v) => `clusters ${v}\n`;
const ARCH = (v) => `prose\n${ARCH_START}\ngraph ${v}\n${ARCH_END}\nmore prose\n`;
// A stand-in generator: the "truth" is whatever `truth.txt` says, written into both files.
const regenerate = (cwd) => {
  const v = readFileSync(join(cwd, "truth.txt"), "utf8").trim();
  writeFileSync(join(cwd, "docs/dungeon-combat-clusters.md"), CLUSTERS(v));
  writeFileSync(join(cwd, "docs/architecture.md"), ARCH(v));
};
const identify = (dir) => { for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(dir, "config", k, v); };

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "regen-"));
  origin = join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  work = join(root, "seed");
  mkdirSync(work);
  sh(work, "init", "-q", "-b", "main");
  identify(work);
  sh(work, "remote", "add", "origin", origin);
  write("module.json", '{"version":"0.1.0"}\n');
  write("truth.txt", "one\n");
  write("docs/dungeon-combat-clusters.md", CLUSTERS("one"));
  write("docs/architecture.md", ARCH("one"));
  commit("seed");
  g("push", "-q", "origin", "main");
  g("fetch", "-q", "origin");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const go = (extra = {}) => runRegenerate({ cwd: work, regenerate, ...extra });

describe("runRegenerate", () => {
  it("a stale generated file gives one bot commit with that subject touching only the two paths", async () => {
    write("truth.txt", "two\n"); commit("code change"); g("push", "-q", "origin", "main");
    const r = await go();
    expect(r.outcome).toBe("pushed");
    expect(sh(work, "log", "origin/main", "-1", "--format=%s|%an")).toBe(`${REGEN_SUBJECT}|github-actions[bot]`);
    const files = sh(work, "show", "--name-only", "--format=", "origin/main").split("\n").sort();
    expect(files).toEqual([...GENERATED_PATHS].sort());
    expect(isDocsOnly(files)).toBe(true);
    expect(files).not.toContain("module.json");
  });
  it("a second run is a no-op: the loop guard, then 'unchanged' after another unrelated commit", async () => {
    write("truth.txt", "two\n"); commit("code change"); g("push", "-q", "origin", "main");
    await go();
    expect(await go()).toMatchObject({ outcome: "skipped", reason: "regeneration-commit" });
    write("other.txt", "x"); commit("unrelated"); g("push", "-q", "origin", "main");
    expect(await go()).toMatchObject({ outcome: "skipped", reason: "unchanged" });
  });
  it("nothing stale: no commit, origin untouched", async () => {
    const before = sh(work, "rev-parse", "origin/main");
    expect(await go()).toMatchObject({ outcome: "skipped", reason: "unchanged" });
    expect(sh(work, "ls-remote", "origin", "main").split("\t")[0]).toBe(before);
  });
  it("a push rejected by a racing push is recovered by refetch, never forced", async () => {
    write("truth.txt", "two\n"); commit("code change"); g("push", "-q", "origin", "main");
    const other = join(root, "other"); execFileSync("git", ["clone", "-q", origin, other]); identify(other);
    let raced = false;
    const r = await go({ beforePush: () => { if (raced) return; raced = true; write("module.json", '{"version":"0.1.1"}\n', other); commit("chore(release): v0.1.1", other); sh(other, "push", "-q", "origin", "main"); } });
    expect(r.outcome).toBe("pushed");
    const log = sh(work, "log", "origin/main", "-3", "--format=%s").split("\n");
    expect(log.slice(0, 2)).toEqual([REGEN_SUBJECT, "chore(release): v0.1.1"]);
  });
  it("three rejections throw", async () => {
    write("truth.txt", "two\n"); commit("code change"); g("push", "-q", "origin", "main");
    const other = join(root, "other"); execFileSync("git", ["clone", "-q", origin, other]); identify(other);
    let n = 0;
    await expect(go({ beforePush: () => { n += 1; write(`race${n}.txt`, "x", other); commit(`race ${n}`, other); sh(other, "pull", "-q", "--rebase", "origin", "main"); sh(other, "push", "-q", "origin", "main"); } })).rejects.toThrow(/rejected 3 times/);
  });
  it("the regeneration commit is docs-only by the shared classifier even for a manifest-bearing tree", async () => {
    write("truth.txt", "three\n"); commit("code change"); g("push", "-q", "origin", "main");
    await go();
    expect(isDocsOnly(sh(work, "show", "--name-only", "--format=", "origin/main").split("\n"))).toBe(true);
  });
});
