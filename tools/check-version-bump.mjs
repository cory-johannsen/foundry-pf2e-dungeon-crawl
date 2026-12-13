#!/usr/bin/env node
// #2064: the version-uniqueness check the `test` workflow runs. The pure rule is exported; the git-reading
// CLI is below it (added with Task 3 of the plan).
import { changedPathsIn } from "./lib/changed-paths.mjs";
import { isDocsOnly } from "./lib/docs-only.mjs";

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
export const CODE_MANIFEST = "module.json";
export const ART_MANIFEST = "modules/art/module.json";

/** `[major, minor, patch]` for a strict `x.y.z` version, else null. */
export function parseVersion(v) {
  const m = VERSION_RE.exec(String(v ?? ""));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** -1, 0 or 1, comparing each part numerically. Both must be valid versions. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`cannot compare ${a} with ${b}`);
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  return 0;
}

/** The first patch version above `base` that is not in `taken`. */
export function nextFreeVersion(base, taken) {
  const [major, minor, patch] = parseVersion(base) ?? [0, 0, 0];
  let next = patch + 1;
  while (taken?.has(`${major}.${minor}.${next}`)) next += 1;
  return `${major}.${minor}.${next}`;
}

/**
 * `{ ok: true }` or `{ ok: false, reason }` for a manifest's `head` version. `base` is the version on
 * origin/main (null when the manifest does not exist there yet), `tags` maps a version to its tag name and
 * `history` maps a version the manifest ever had on main to the commit that last set it.
 */
export function evaluateVersion({ manifest, head, base, tags = new Map(), history = new Map() }) {
  if (!parseVersion(head)) return { ok: false, reason: `${manifest}: version "${head}" is not x.y.z` };
  const taken = new Set([...tags.keys(), ...history.keys(), ...(base ? [base] : [])]);
  const free = () => nextFreeVersion(base && compareVersions(base, head) > 0 ? base : head, taken);
  const fail = (source) => ({ ok: false, reason: `${manifest}: version ${head} ${source}; the next free version is ${free()}` });
  if (base && compareVersions(head, base) === 0) return fail("is the same as main's");
  if (base && compareVersions(head, base) < 0) return fail(`is lower than main's ${base}`);
  if (tags.has(head)) return fail(`was already released as ${tags.get(head)}`);
  if (history.has(head)) return fail(`was already used by main commit ${history.get(head)}`);
  return { ok: true };
}

/** The manifests whose version must move for a diff touching `changedPaths`. */
export function requiredManifests(changedPaths) {
  const paths = Array.from(changedPaths ?? []).map((p) => String(p).replace(/\\/g, "/").replace(/^(\.\/)+/, ""));
  if (isDocsOnly(paths)) return [];
  const out = [];
  if (paths.some((p) => !p.startsWith("modules/art/") && !isDocsOnly([p]))) out.push(CODE_MANIFEST);
  if (paths.some((p) => p.startsWith("modules/art/"))) out.push(ART_MANIFEST);
  return out;
}

// ---- git-reading CLI -------------------------------------------------------------------------------------

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const lines = (text) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** `version` of `manifest` at `rev`, or null when the manifest does not exist there. */
function versionAt(cwd, rev, manifest) {
  let text;
  try {
    text = git(cwd, ["show", `${rev}:${manifest}`]);
  } catch {
    return null;
  }
  return JSON.parse(text).version ?? null;
}

/** Every version `manifest` had in `rev`'s history, newest first wins: `Map<version, shortSha>`. One git call. */
function historyOf(cwd, rev, manifest) {
  const out = git(cwd, ["log", rev, "-p", "-U0", "--format=COMMIT:%h", "-G", '"version"', "--", manifest]);
  const map = new Map();
  let sha = null;
  for (const line of out.split("\n")) {
    if (line.startsWith("COMMIT:")) sha = line.slice(7);
    else {
      const m = /^\+\s+"version":\s*"([^"]+)"/.exec(line);
      if (m && !map.has(m[1])) map.set(m[1], sha);
    }
  }
  return map;
}

/** `Map<version, tagName>` of the `v*` and `art-v*` release tags, minus tags pointing at `ignoreAt`. */
function tagsOf(cwd, ignoreAt) {
  const ignored = new Set(ignoreAt ? lines(git(cwd, ["tag", "--points-at", ignoreAt])) : []);
  const map = new Map();
  for (const name of lines(git(cwd, ["tag", "-l", "v*", "art-v*"]))) {
    if (ignored.has(name)) continue;
    const version = name.replace(/^(art-)?v/, "");
    if (parseVersion(version)) map.set(version, name);
  }
  return map;
}

/** The raw `download` field of `manifest` at `rev`, or null. */
function downloadAt(cwd, rev, manifest) {
  try {
    return JSON.parse(git(cwd, ["show", `${rev}:${manifest}`])).download ?? null;
  } catch {
    return null;
  }
}

/**
 * Runs the check (#2386: versions are assigned at merge, so a PR does not have to bump).
 * `pr` (tolerant, default): HEAD against the merge base with origin/main; a changed version passes unless it is
 *   malformed or lower than the merge base's, so a stale or duplicate hand bump never fails a PR.
 * `pr` + `strict`: any change to a needed manifest's `version` or `download` fails (the job assigns them).
 * `push`: HEAD against HEAD^; no bump is required, but a version that changed is evaluated as before
 *   (above the parent, never released or used before) so a duplicate on main still fails.
 * Throws on a git error (shallow clone, missing origin/main), so a broken checkout never passes silently.
 */
export function runCheck({ mode, strict = false, cwd = process.cwd() }) {
  const pushMode = mode === "push";
  const baseRef = pushMode ? "HEAD^" : "origin/main";
  git(cwd, ["rev-parse", "--verify", `${baseRef}^{commit}`]);
  const changed = changedPathsIn(cwd, pushMode ? ["HEAD^", "HEAD"] : [`${baseRef}...HEAD`]);
  const required = requiredManifests(changed);
  if (!required.length) return { ok: true, messages: ["docs-only or empty diff: no version bump required"] };
  const messages = [];
  if (pushMode) {
    const tags = tagsOf(cwd, "HEAD");
    for (const manifest of required) {
      const head = versionAt(cwd, "HEAD", manifest);
      const base = versionAt(cwd, baseRef, manifest);
      if (base !== null && head === base) { messages.push(`${manifest}: version unchanged at ${head}`); continue; }
      const history = historyOf(cwd, baseRef, manifest);
      // an art version is never checked against the code module's tags, and vice versa
      const own = new Map([...tags].filter(([, name]) => (manifest === ART_MANIFEST) === name.startsWith("art-v")));
      const result = evaluateVersion({ manifest, head, base, tags: own, history });
      messages.push(result.ok ? `${manifest}: ${head} is a new version` : result.reason);
      if (!result.ok) return { ok: false, messages };
    }
    return { ok: true, messages };
  }
  const mergeBase = git(cwd, ["merge-base", baseRef, "HEAD"]).trim();
  for (const manifest of required) {
    const head = versionAt(cwd, "HEAD", manifest);
    const base = versionAt(cwd, mergeBase, manifest);
    const versionChanged = head !== base;
    const downloadChanged = downloadAt(cwd, "HEAD", manifest) !== downloadAt(cwd, mergeBase, manifest);
    if (strict && (versionChanged || downloadChanged)) {
      messages.push(`${manifest}: ${versionChanged ? "version" : "download"} changed in this PR; the version is assigned at merge, so leave ${manifest} unchanged`);
      return { ok: false, messages };
    }
    if (!versionChanged) { messages.push(`${manifest}: version unchanged at ${head} (assigned at merge)`); continue; }
    if (!parseVersion(head)) { messages.push(`${manifest}: version "${head}" is not x.y.z`); return { ok: false, messages }; }
    if (base && parseVersion(base) && compareVersions(head, base) < 0) {
      messages.push(`${manifest}: version ${head} is lower than the merge base's ${base}`);
      return { ok: false, messages };
    }
    messages.push(`${manifest}: ${head} accepted (hand bump above the merge base's ${base ?? "none"})`);
  }
  return { ok: true, messages };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv.includes("--push") ? "push" : process.argv.includes("--pr") ? "pr" : null;
  const strict = process.argv.includes("--strict");
  if (!mode) {
    console.error("usage: node tools/check-version-bump.mjs --pr [--strict]|--push");
    process.exit(2);
  }
  try {
    const { ok, messages } = runCheck({ mode, strict });
    for (const m of messages) (ok ? console.log : console.error)(m);
    process.exit(ok ? 0 : 1);
  } catch (err) {
    console.error(`version check could not run: ${err.stderr?.toString().trim() || err.message}`);
    process.exit(2);
  }
}
