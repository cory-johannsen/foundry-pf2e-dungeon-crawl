#!/usr/bin/env node
// #2806: regenerates the two generated docs (docs/dungeon-combat-clusters.md and the marked block of docs/architecture.md) on `main`
// and pushes one docs-only `chore(docs): regenerate generated docs` commit, so a PR never carries them. Node built-ins and git only
// (runs before any `npm ci`). Retry shape of tools/assign-version.mjs: a rejected push is fetched, reset and recomputed, never forced.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REGEN_SUBJECT = "chore(docs): regenerate generated docs";
export const GENERATED_PATHS = Object.freeze(["docs/dungeon-combat-clusters.md", "docs/architecture.md"]);
const GENERIC_AUTHOR = { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" };
const TOOLS = fileURLToPath(new URL(".", import.meta.url));

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

/** The default regeneration: both files, from the tools that sit beside this one, run against `cwd`'s tree. */
export function regenerateBoth(cwd) {
  const clusters = execFileSync("node", [join(cwd, "tools", "combat-symbol-graph.mjs")], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  writeFileSync(join(cwd, "docs", "dungeon-combat-clusters.md"), clusters);
  execFileSync("node", [join(cwd, "tools", "generate-architecture-graph.mjs"), "--write"], { cwd, stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * Regenerates and pushes. `{ outcome: "pushed" | "skipped", reason?, head }`. Skips when HEAD already is the regeneration commit
 * (loop guard) or nothing changed. A rejected push is retried (fetch, reset to the remote branch, regenerate) up to `maxPushes`.
 * `beforePush(attempt)` is a test seam.
 */
export async function runRegenerate({ cwd = process.cwd(), remote = "origin", branch = "main", pushBranch = branch, author = GENERIC_AUTHOR, maxPushes = 3, regenerate = regenerateBoth, beforePush = null } = {}) {
  let lastError = null;
  const head = () => git(cwd, ["rev-parse", "HEAD"]).trim();
  for (let attempt = 1; attempt <= maxPushes; attempt += 1) {
    if (attempt > 1) {
      git(cwd, ["fetch", remote, branch]);
      git(cwd, ["reset", "--hard", `${remote}/${branch}`]);
    }
    if (git(cwd, ["log", "-1", "--format=%s", "HEAD"]).trim() === REGEN_SUBJECT) return { outcome: "skipped", reason: "regeneration-commit", head: head() };
    await regenerate(cwd);
    if (!git(cwd, ["status", "--porcelain", "--", ...GENERATED_PATHS]).trim()) return { outcome: "skipped", reason: "unchanged", head: head() };
    git(cwd, ["add", "--", ...GENERATED_PATHS]);
    git(cwd, ["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`, "-c", "commit.gpgsign=false", "commit", "-q", "-m", REGEN_SUBJECT, "--", ...GENERATED_PATHS]);
    await beforePush?.(attempt);
    try {
      git(cwd, ["push", remote, `HEAD:${pushBranch}`]);
      return { outcome: "pushed", head: head() };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`regenerate-docs: the push was rejected ${maxPushes} times: ${lastError?.stderr?.toString().trim() || lastError?.message}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  try {
    console.log(JSON.stringify(await runRegenerate({ pushBranch: flag("--branch") ?? "main" })));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
