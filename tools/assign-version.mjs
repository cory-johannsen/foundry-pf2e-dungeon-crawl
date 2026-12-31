#!/usr/bin/env node
// #2386: bumps each module's manifest on `main` after a merge and pushes one `chore(release): v<version>[, art v<version>]`
// commit, so a PR no longer hand-bumps. Node built-ins, git and the gh CLI only (runs before any `npm ci`).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { changedPathsIn } from "./lib/changed-paths.mjs";
import { requiredManifests } from "./check-version-bump.mjs";
import { ART_MANIFEST, CODE_MANIFEST, applyVersion, decideModule, highestLabel, isReleaseCommit, labelNames, latestTagVersion, releaseSubject } from "./lib/assign-version.mjs";

const GENERIC_AUTHOR = { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" };
const MODULES = [
  { manifest: CODE_MANIFEST, prefix: "v", key: "code" },
  { manifest: ART_MANIFEST, prefix: "art-v", key: "art" },
];

const run = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** The real label lookup: the PRs a commit belongs to, as label names. */
export function ghLabelsFor(repo) {
  return async (sha) => {
    const out = execFileSync("gh", ["api", `repos/${repo}/commits/${sha}/pulls`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return labelNames(JSON.parse(out));
  };
}

async function planOnce({ cwd, labelsFor, pathsOf = changedPathsIn }) {
  const subject = run(cwd, ["log", "-1", "--format=%s", "HEAD"]).trim();
  if (isReleaseCommit(subject)) return { skipped: "release-commit" };
  const tagNames = lines(run(cwd, ["tag", "-l", "v*", "art-v*"]));
  const edits = [];
  const reasons = {};
  for (const { manifest, prefix, key } of MODULES) {
    let text;
    try {
      text = readFileSync(join(cwd, manifest), "utf8");
    } catch {
      reasons[key] = "no-manifest";
      continue;
    }
    const manifestVersion = JSON.parse(text).version;
    const latest = latestTagVersion(tagNames, prefix);
    const tagCommit = latest ? run(cwd, ["rev-list", "-n", "1", `${prefix}${latest}`]).trim() : null;
    const changedPaths = tagCommit ? changedPathsIn(cwd, [tagCommit, "HEAD"]) : lines(run(cwd, ["ls-files"]));
    // Changes since the module's last tag come from main's history, not from the triggering merge: a run the
    // concurrency group replaced still catches the earlier merge's bump.
    const shas = lines(run(cwd, tagCommit ? ["rev-list", `${tagCommit}..HEAD`] : ["rev-list", "HEAD"]));
    let minorLabelSeen = false;
    let majorLabelSeen = false;
    const wouldBump = decideModule({ manifest, manifestVersion, tagNames, changedPaths, minorLabelSeen: false });
    // #3139: a commit's label counts toward this module only when that commit's own paths need this module's manifest;
    // the others are skipped before any API call. An unreadable diff is not counted (one warning, never a failed job).
    if (wouldBump.bump) {
      for (const sha of shas) {
        let paths;
        try {
          paths = pathsOf(cwd, [`${sha}^`, sha]);
        } catch (err) {
          console.log(`::warning::assign-version: could not read the paths of ${sha} (${String(err?.message ?? err).split("\n")[0]}); its labels are not counted`);
          continue;
        }
        if (!requiredManifests(paths).includes(manifest)) continue;
        const highest = highestLabel(await labelsFor(sha));
        // #1574: `major` is read for the CODE manifest only (a PR touching both modules must not make art 2.0.0; art takes its ordinary patch from it).
        if (highest === "major" && manifest === CODE_MANIFEST) { majorLabelSeen = true; break; }
        if (highest === "minor") minorLabelSeen = true;
      }
    }
    const decision = decideModule({ manifest, manifestVersion, tagNames, changedPaths, minorLabelSeen, majorLabelSeen });
    if (!decision.bump) { reasons[key] = decision.reason; continue; }
    edits.push({ manifest, prefix, key, text, version: decision.version });
  }
  return { edits, reasons };
}

/**
 * Plans, commits and pushes the version bump(s). Returns `{ outcome: "pushed" | "skipped", reasons, versions, head }`.
 * `labelsFor(sha)` returns the label names of the PRs a commit belongs to. A rejected push is retried
 * (fetch, reset to the remote branch, recompute) up to `maxPushes` times, then throws.
 * `beforePush(attempt)` is a test seam.
 */
export async function runAssignVersion({ cwd = process.cwd(), remote = "origin", branch = "main", pushBranch = branch, labelsFor, author = GENERIC_AUTHOR, maxPushes = 3, beforePush = null, pathsOf = changedPathsIn }) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxPushes; attempt += 1) {
    if (attempt > 1) {
      run(cwd, ["fetch", "--tags", remote, branch]);
      run(cwd, ["reset", "--hard", `${remote}/${branch}`]);
    }
    const plan = await planOnce({ cwd, labelsFor, pathsOf });
    const head = () => run(cwd, ["rev-parse", "HEAD"]).trim();
    if (plan.skipped) return { outcome: "skipped", reasons: { all: plan.skipped }, versions: {}, head: head() };
    if (!plan.edits.length) return { outcome: "skipped", reasons: plan.reasons, versions: {}, head: head() };
    const versions = {};
    for (const e of plan.edits) {
      writeFileSync(join(cwd, e.manifest), applyVersion(e.text, e.version, e.prefix));
      versions[e.key] = e.version;
      run(cwd, ["add", e.manifest]);
    }
    run(cwd, ["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`, "-c", "commit.gpgsign=false", "commit", "-q", "-m", releaseSubject(versions)]);
    await beforePush?.(attempt);
    try {
      run(cwd, ["push", remote, `HEAD:${pushBranch}`]);
      return { outcome: "pushed", reasons: plan.reasons, versions, head: head() };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`assign-version: the push was rejected ${maxPushes} times: ${lastError?.stderr?.toString().trim() || lastError?.message}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  try {
    const result = await runAssignVersion({
      pushBranch: flag("--branch") ?? "main",
      labelsFor: ghLabelsFor(process.env.GITHUB_REPOSITORY),
    });
    console.log(JSON.stringify(result));
    if (args.includes("--write-output") && process.env.GITHUB_OUTPUT) {
      const text = Object.entries(result.versions).map(([k, v]) => `${k} ${v}`).join(", ");
      appendFileSync(process.env.GITHUB_OUTPUT, `head=${result.head}\nversions=${text}\n`);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
