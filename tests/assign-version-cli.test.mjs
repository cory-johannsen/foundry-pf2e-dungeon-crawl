import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runAssignVersion } from "../tools/assign-version.mjs";
import { labelNames } from "../tools/lib/assign-version.mjs";

// #2386: the git half, against a throwaway work clone and a bare origin.
let root, work, origin;
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const g = (...args) => sh(work, ...args);
const write = (rel, text, cwd = work) => { mkdirSync(dirname(join(cwd, rel)), { recursive: true }); writeFileSync(join(cwd, rel), text); };
const manifest = (version, prefix = "v") => JSON.stringify({ id: "m", version, download: `https://github.com/o/r/releases/download/${prefix}${version}/module.zip` }, null, 2) + "\n";
const commit = (msg, cwd = work) => { sh(cwd, "add", "-A"); sh(cwd, "commit", "-q", "-m", msg); return sh(cwd, "rev-parse", "HEAD"); };
const noLabels = async () => [];
const readVersion = (rel, rev = "origin/main") => JSON.parse(sh(work, "show", `${rev}:${rel}`)).version;
const subjects = (n = 5) => sh(work, "log", "origin/main", `-${n}`, "--format=%s").split("\n");

function clone(name) {
  const dir = join(root, name);
  execFileSync("git", ["clone", "-q", origin, dir]);
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(dir, "config", k, v);
  return dir;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "assign-"));
  origin = join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  work = join(root, "seed");
  mkdirSync(work);
  sh(work, "init", "-q", "-b", "main");
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["commit.gpgsign", "false"]]) sh(work, "config", k, v);
  sh(work, "remote", "add", "origin", origin);
  write("module.json", manifest("0.1.0"));
  write("modules/art/module.json", manifest("1.0.0", "art-v"));
  commit("seed");
  g("tag", "v0.1.0");
  g("tag", "art-v1.0.0");
  g("push", "-q", "origin", "main");
  g("fetch", "-q", "origin");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const go = (extra = {}) => runAssignVersion({ cwd: work, labelsFor: noLabels, ...extra });

describe("runAssignVersion", () => {
  it("a code change since the tag with no bump: one release commit, manifest and download updated", async () => {
    write("scripts/a.mjs", "x"); commit("code"); g("push", "-q", "origin", "main");
    const r = await go();
    expect(r).toMatchObject({ outcome: "pushed", versions: { code: "0.1.1" } });
    expect(subjects(1)).toEqual(["chore(release): v0.1.1"]);
    const parsed = JSON.parse(sh(work, "show", "origin/main:module.json"));
    expect(parsed).toMatchObject({ version: "0.1.1", download: "https://github.com/o/r/releases/download/v0.1.1/module.zip" });
    expect(readVersion("modules/art/module.json")).toBe("1.0.0");
  });
  it("docs-only changes since the tag are skipped and origin is unchanged", async () => {
    write("docs/a.md", "x"); commit("docs"); g("push", "-q", "origin", "main");
    const before = sh(work, "rev-parse", "origin/main");
    expect(await go()).toMatchObject({ outcome: "skipped" });
    expect(sh(work, "ls-remote", "origin", "main").split("\t")[0]).toBe(before);
  });
  it("a code change and an art change give one commit with both versions, art bumped from its own tag", async () => {
    write("scripts/a.mjs", "x"); write("modules/art/x.webp", "y"); commit("both"); g("push", "-q", "origin", "main");
    const r = await go();
    expect(r.versions).toEqual({ code: "0.1.1", art: "1.0.1" });
    expect(subjects(1)).toEqual(["chore(release): v0.1.1, art v1.0.1"]);
  });
  it("an art-only change bumps only the art manifest", async () => {
    write("modules/art/x.webp", "y"); commit("art"); g("push", "-q", "origin", "main");
    expect((await go()).versions).toEqual({ art: "1.0.1" });
    expect(readVersion("module.json")).toBe("0.1.0");
  });
  it("a hand-bumped, untagged manifest is fresh: no second bump", async () => {
    write("scripts/a.mjs", "x"); write("module.json", manifest("0.1.5")); commit("code+bump"); g("push", "-q", "origin", "main");
    const r = await go();
    expect(r.outcome).toBe("skipped");
    expect(r.reasons.code).toBe("fresh");
    expect(readVersion("module.json")).toBe("0.1.5");
  });
  it("replaced run: two merges since the tag, run once at the second: one patch, not two", async () => {
    write("scripts/a.mjs", "1"); commit("one"); write("scripts/b.mjs", "2"); commit("two"); g("push", "-q", "origin", "main");
    expect((await go()).versions).toEqual({ code: "0.1.1" });
  });
  it("a minor label on an older merge is honoured; the live PR object shape runs through labelNames", async () => {
    write("scripts/a.mjs", "1"); const minorSha = commit("big"); write("scripts/b.mjs", "2"); commit("small"); write("scripts/c.mjs", "3"); commit("small2"); g("push", "-q", "origin", "main");
    const labelsFor = async (sha) => labelNames(sha === minorSha ? [{ number: 1, state: "closed", labels: [{ id: 9, name: "minor", color: "fff" }] }] : [{ number: 2, labels: [{ name: "bug" }] }]);
    expect((await go({ labelsFor })).versions).toEqual({ code: "0.2.0" });
  });
  it("a direct-to-main commit (no PRs) is fine", async () => {
    write("scripts/a.mjs", "1"); commit("direct"); g("push", "-q", "origin", "main");
    expect((await go({ labelsFor: async (sha) => labelNames([]) })).outcome).toBe("pushed");
  });
  it("a release commit at the head is skipped (loop guard) even if code changed since the tag", async () => {
    write("scripts/a.mjs", "1"); commit("code"); write("module.json", manifest("0.1.1")); commit("chore(release): v0.1.1"); g("push", "-q", "origin", "main");
    const r = await go();
    expect(r).toMatchObject({ outcome: "skipped", reasons: { all: "release-commit" } });
  });
  it("a push rejected once: fetch, recompute and push again above the interloper", async () => {
    write("scripts/a.mjs", "1"); commit("code"); g("push", "-q", "origin", "main");
    const other = clone("other");
    const r = await go({
      beforePush: async (attempt) => {
        if (attempt !== 1) return;
        // someone else lands a release on origin first
        write("module.json", manifest("0.1.1"), other);
        commit("chore(release): v0.1.1", other);
        sh(other, "push", "-q", "origin", "main");
      },
    });
    // after the interloper the head is a release commit: the recompute skips, so nothing is bumped twice
    expect(r.outcome).toBe("skipped");
    expect(readVersion("module.json")).toBe("0.1.1");
    expect(subjects(3).filter((s) => s.startsWith("chore(release)"))).toHaveLength(1);
  });
  it("a push rejected after an interloper's code merge bumps above it", async () => {
    write("scripts/a.mjs", "1"); commit("code"); g("push", "-q", "origin", "main");
    const other = clone("other2");
    const r = await go({
      beforePush: async (attempt) => {
        if (attempt !== 1) return;
        write("scripts/z.mjs", "z", other); commit("more code", other); sh(other, "push", "-q", "origin", "main");
      },
    });
    expect(r).toMatchObject({ outcome: "pushed", versions: { code: "0.1.1" } });
    expect(subjects(2)).toEqual(["chore(release): v0.1.1", "more code"]);
  });
  it("a push rejected every time throws after 3 attempts", async () => {
    write("scripts/a.mjs", "1"); commit("code"); g("push", "-q", "origin", "main");
    const other = clone("other3");
    let n = 0;
    await expect(go({
      beforePush: async () => { n += 1; write(`scripts/z${n}.mjs`, "z", other); commit(`more ${n}`, other); sh(other, "push", "-q", "origin", "main"); },
    })).rejects.toThrow(/rejected 3 times/);
    expect(n).toBe(3);
  });
  it("--branch semantics: pushBranch leaves main untouched", async () => {
    write("scripts/a.mjs", "1"); commit("code"); g("push", "-q", "origin", "main");
    const mainBefore = sh(work, "ls-remote", "origin", "main").split("\t")[0];
    const r = await go({ pushBranch: "release-dry-run/1" });
    expect(r.outcome).toBe("pushed");
    expect(sh(work, "ls-remote", "origin", "main").split("\t")[0]).toBe(mainBefore);
    expect(sh(work, "ls-remote", "origin", "release-dry-run/1")).toContain(r.head);
  });
  it("the commit author is the generic identity, not the clone's configured user", async () => {
    write("scripts/a.mjs", "1"); commit("code"); g("push", "-q", "origin", "main");
    await go();
    expect(sh(work, "log", "origin/main", "-1", "--format=%an <%ae>")).toBe("github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>");
  });
});

describe("labelNames", () => {
  it("flattens the live shape (label objects) and tolerates empty and string labels", () => {
    expect(labelNames([{ labels: [{ name: "minor" }, { name: "x" }] }, { labels: ["y"] }])).toEqual(["minor", "x", "y"]);
    expect(labelNames([])).toEqual([]);
    expect(labelNames(null)).toEqual([]);
  });
});

// #2466: a rename since the tag is two changes; the old runtime path must still count.
describe("renames since the tag (#2466)", () => {
  const body = "export const value = 1;\n".repeat(30);
  const mv = (from, to) => { mkdirSync(dirname(join(work, to)), { recursive: true }); g("mv", from, to); commit("move"); g("push", "-q", "origin", "main"); };
  it("a runtime file renamed into docs/ bumps the code manifest", async () => {
    write("scripts/a.mjs", body); commit("add"); g("push", "-q", "origin", "main");
    g("tag", "-f", "v0.1.0"); // tag after the script exists, so the rename is the only change since
    mv("scripts/a.mjs", "docs/a.mjs");
    const r = await go();
    expect(r.outcome).toBe("pushed");
    expect(r.versions.code).toBe("0.1.1");
  });
  it("a docs file renamed within docs/ is still skipped", async () => {
    write("docs/a.md", body); commit("add"); g("push", "-q", "origin", "main");
    g("tag", "-f", "v0.1.0");
    mv("docs/a.md", "docs/b.md");
    expect((await go()).outcome).toBe("skipped");
  });
});

// #3139: a PR's minor label counts toward a module only when that PR's own commit changed the module's paths.
describe("label scope (#3139)", () => {
  const labelled = (...shas) => { const calls = []; return { calls, labelsFor: async (sha) => { calls.push(sha); return shas.includes(sha) ? ["minor"] : []; } }; };
  const push = () => g("push", "-q", "origin", "main");
  it("a minor code PR then an art-only PR: art gets a patch", async () => {
    write("scripts/a.mjs", "1"); const codeSha = commit("big code"); write("modules/art/x.webp", "y"); commit("art only"); push();
    const { labelsFor } = labelled(codeSha);
    const r = await go({ labelsFor });
    expect(r.versions).toEqual({ code: "0.2.0", art: "1.0.1" });
  });
  it("a minor art PR then a code PR: code gets a patch", async () => {
    write("modules/art/x.webp", "y"); const artSha = commit("big art"); write("scripts/a.mjs", "1"); commit("code"); push();
    const { labelsFor } = labelled(artSha);
    const r = await go({ labelsFor });
    expect(r.versions).toEqual({ code: "0.1.1", art: "1.1.0" });
  });
  it("a minor PR touching both modules bumps both by a minor", async () => {
    write("scripts/a.mjs", "1"); write("modules/art/x.webp", "y"); const both = commit("both"); push();
    const r = await go({ labelsFor: labelled(both).labelsFor });
    expect(r.versions).toEqual({ code: "0.2.0", art: "1.1.0" });
  });
  it("a docs-only commit carrying minor bumps neither", async () => {
    write("docs/a.md", "x"); const docs = commit("docs"); write("scripts/a.mjs", "1"); commit("code"); push();
    const r = await go({ labelsFor: labelled(docs).labelsFor });
    expect(r.versions).toEqual({ code: "0.1.1" });
  });
  it("labelsFor is not called for a commit that misses the module", async () => {
    write("scripts/a.mjs", "1"); const codeSha = commit("code"); write("modules/art/x.webp", "y"); const artSha = commit("art"); write("docs/a.md", "x"); const docsSha = commit("docs"); push();
    const art = labelled();
    await go({ labelsFor: art.labelsFor });
    expect(art.calls).toContain(codeSha);
    expect(art.calls).toContain(artSha);
    expect(art.calls).not.toContain(docsSha);
  });
  it("an unreadable diff is not counted, logs one ::warning:: naming the sha, and the job still succeeds", async () => {
    write("scripts/a.mjs", "1"); const bad = commit("code"); push();
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const r = await go({ labelsFor: labelled(bad).labelsFor, pathsOf: (cwd, range) => { if (range[1] === bad) throw new Error("no parent"); return []; } });
      expect(r).toMatchObject({ outcome: "pushed", versions: { code: "0.1.1" } }); // a patch: never a minor from a misread
      const warnings = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("::warning::"));
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings.every((w) => w.includes(bad))).toBe(true);
    } finally { spy.mockRestore(); }
  });
});

// #1574: the `major` label: the CODE module goes to 1.0.0; the art module is never bumped major by it.
describe("major label (#1574)", () => {
  const labelled = (label, ...shas) => ({ labelsFor: async (sha) => (shas.includes(sha) ? (Array.isArray(label) ? label : [label]) : []) });
  const push = () => g("push", "-q", "origin", "main");
  it("a major code PR takes the code manifest from 0.1.0 to 1.0.0 and leaves art alone (no art change)", async () => {
    write("scripts/a.mjs", "1"); const sha = commit("the cut"); push();
    const r = await go({ labelsFor: labelled("major", sha).labelsFor });
    expect(r.versions).toEqual({ code: "1.0.0" });
    expect(readVersion("module.json")).toBe("1.0.0");
    expect(readVersion("modules/art/module.json")).toBe("1.0.0");
  });
  it("the label shape of the live API (PR objects with {name} labels) runs through labelNames", async () => {
    write("scripts/a.mjs", "1"); const sha = commit("the cut"); push();
    const r = await go({ labelsFor: async (s) => labelNames(s === sha ? [{ number: 7, state: "closed", labels: [{ id: 3, name: "major", color: "B60205" }] }] : []) });
    expect(r.versions).toEqual({ code: "1.0.0" });
  });
  it("major beats minor on the same PR (both labels)", async () => {
    write("scripts/a.mjs", "1"); const sha = commit("the cut"); push();
    const r = await go({ labelsFor: labelled(["minor", "major"], sha).labelsFor });
    expect(r.versions).toEqual({ code: "1.0.0" });
  });
  it("major on an older merge is honoured when a later plain merge follows", async () => {
    write("scripts/a.mjs", "1"); const sha = commit("the cut"); write("scripts/b.mjs", "2"); commit("small"); push();
    const r = await go({ labelsFor: labelled("major", sha).labelsFor });
    expect(r.versions).toEqual({ code: "1.0.0" });
  });
  it("a major PR touching BOTH modules: code 1.0.0, art its ordinary patch (never 2.0.0)", async () => {
    write("scripts/a.mjs", "1"); write("modules/art/x.webp", "y"); const both = commit("both"); push();
    const r = await go({ labelsFor: labelled("major", both).labelsFor });
    expect(r.versions).toEqual({ code: "1.0.0", art: "1.0.1" });
  });
  it("a major code PR then an art-only PR: art gets a patch, not 2.0.0", async () => {
    write("scripts/a.mjs", "1"); const codeSha = commit("the cut"); write("modules/art/x.webp", "y"); commit("art only"); push();
    const r = await go({ labelsFor: labelled("major", codeSha).labelsFor });
    expect(r.versions).toEqual({ code: "1.0.0", art: "1.0.1" });
  });
  it("a major docs-only commit bumps nothing; no label stays a patch; minor stays a minor", async () => {
    write("docs/a.md", "x"); const docs = commit("docs"); write("scripts/a.mjs", "1"); commit("code"); push();
    expect((await go({ labelsFor: labelled("major", docs).labelsFor })).versions).toEqual({ code: "0.1.1" });
  });
  it("a minor code PR beside an unlabelled one is still 0.2.0 (unchanged)", async () => {
    write("scripts/a.mjs", "1"); const sha = commit("big"); write("scripts/b.mjs", "2"); commit("small"); push();
    expect((await go({ labelsFor: labelled("minor", sha).labelsFor })).versions).toEqual({ code: "0.2.0" });
  });
});
