#!/usr/bin/env node
// #2806: the PR check that rejects hand edits to the generated docs. docs/dungeon-combat-clusters.md is generated whole and the
// `generated:architecture-graph` block of docs/architecture.md is generated between its markers; CI regenerates both after the
// merge (generated-docs.yml), so a PR must not touch them. Node built-ins and git only (runs before any `npm ci`).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { insideRegions } from "./lib/generated-docs.mjs";

export const CLUSTERS_DOC = "docs/dungeon-combat-clusters.md";
export const ARCH_DOC = "docs/architecture.md";

/** The hunks of a `git diff --unified=0` text as `{ oldStart, oldCount, newStart, newCount }`. */
export function parseHunks(diff) {
  return [...String(diff ?? "").matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
    oldStart: Number(m[1]), oldCount: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]), newCount: m[4] === undefined ? 1 : Number(m[4]),
  }));
}

const overlaps = (start, count, region) => {
  if (!region || count === 0) return false;
  return start <= region[1] && start + count - 1 >= region[0];
};

/**
 * One message per violation. `diffFor(path)` is the `--unified=0` diff of the PR for that path; `baseText` and `headText` are the
 * architecture doc before and after the PR (null when it did not exist). A read failure is itself a violation, so a broken check is noticed.
 */
export function violations({ changedFiles, diffFor, baseText = null, headText = null }) {
  const out = [];
  const changed = new Set(changedFiles ?? []);
  if (changed.has(CLUSTERS_DOC)) out.push(`${CLUSTERS_DOC} is generated: do not edit it in a PR; CI regenerates it after the merge (generated-docs.yml).`);
  if (changed.has(ARCH_DOC)) {
    const baseRegion = baseText === null ? null : insideRegions(baseText);
    const headRegion = headText === null ? null : insideRegions(headText);
    if (baseRegion === null) return out; // the migration: no markers at the base, so adding them and refreshing the block is allowed
    if (headRegion === null) {
      out.push(`${ARCH_DOC}: the generated:architecture-graph markers were removed or damaged; restore them.`);
      return out;
    }
    let hunks;
    try {
      hunks = parseHunks(diffFor(ARCH_DOC));
    } catch (err) {
      out.push(`${ARCH_DOC}: the diff could not be read (${err?.message ?? err}), so the generated block cannot be checked.`);
      return out;
    }
    if (hunks.some((h) => overlaps(h.newStart, h.newCount, headRegion) || overlaps(h.oldStart, h.oldCount, baseRegion))) {
      out.push(`${ARCH_DOC}: lines between the generated:architecture-graph markers are generated: do not edit them in a PR; CI regenerates the block after the merge (generated-docs.yml).`);
    }
  }
  return out;
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
const show = (rev, path) => { try { return git(["show", `${rev}:${path}`]); } catch { return null; } };

/** Runs the check against `base` (default origin/main) and returns the violation lines. */
export function checkAgainst(base = "origin/main", run = { git, show }) {
  let changedFiles;
  try {
    changedFiles = run.git(["diff", "--name-only", `${base}...HEAD`]).split("\n").map((l) => l.trim()).filter(Boolean);
  } catch (err) {
    return [`the changed files could not be read (${err?.stderr?.toString().trim() || err?.message}), so the generated docs cannot be checked.`];
  }
  const mergeBase = (() => { try { return run.git(["merge-base", base, "HEAD"]).trim(); } catch { return base; } })();
  return violations({
    changedFiles,
    diffFor: (path) => run.git(["diff", "--unified=0", `${base}...HEAD`, "--", path]),
    baseText: run.show(mergeBase, ARCH_DOC),
    headText: run.show("HEAD", ARCH_DOC),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--base");
  const found = checkAgainst(i >= 0 ? args[i + 1] : "origin/main");
  for (const line of found) console.error(line);
  process.exitCode = found.length ? 1 : 0;
}
