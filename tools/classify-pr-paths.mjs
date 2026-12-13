// #2462: tells the `test` workflow whether a pull request changes only documentation, so a docs-only PR can report a
// green `test` check in about a minute instead of running the whole vitest suite. The docs-only definition is
// tools/lib/docs-only.mjs, the same one tools/check-version-bump.mjs uses: there is no second copy of the list.
//
//   node tools/classify-pr-paths.mjs [--base origin/main]
//
// Prints `docs_only=true|false` (and appends it to $GITHUB_OUTPUT when set). It fails SAFE: if git cannot produce the
// diff, it prints `docs_only=false` so the full suite runs. Node built-ins only (it runs before `npm ci`).
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDocsOnly } from "./lib/docs-only.mjs";

/**
 * The paths a PR changes: `base...HEAD` (against the merge base, so a PR is judged by its own changes, not by what
 * main gained). `--no-renames` lists BOTH sides of a rename, so a runtime file renamed into `docs/` still shows its
 * old (non-docs) path and the PR is not mistaken for docs-only.
 */
export function changedPaths({ cwd = process.cwd(), base = "origin/main" } = {}) {
  const out = execFileSync("git", ["diff", "--name-only", "--no-renames", `${base}...HEAD`], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return out.split("\n").map((l) => l.trim()).filter(Boolean);
}

/** `{ docsOnly, paths }`; an empty diff is docs-only (nothing an install loads changed). */
export function classify(paths) {
  const list = Array.from(paths ?? []);
  return { docsOnly: isDocsOnly(list), paths: list };
}

/** The classification of the current checkout; a git failure is reported and counts as NOT docs-only. */
export function classifyCheckout(opts = {}) {
  try {
    return { ...classify(changedPaths(opts)), error: null };
  } catch (err) {
    return { docsOnly: false, paths: [], error: String(err?.message ?? err).split("\n")[0] };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf("--base");
  const result = classifyCheckout({ base: i >= 0 ? process.argv[i + 1] : "origin/main" });
  if (result.error) console.error(`classify-pr-paths: could not read the diff (${result.error}); running the full suite`);
  else console.error(`classify-pr-paths: ${result.paths.length} changed path(s), ${result.docsOnly ? "all docs-only" : "not docs-only"}`);
  const line = `docs_only=${result.docsOnly ? "true" : "false"}`;
  console.log(line);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
}
