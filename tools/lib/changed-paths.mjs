// #2466: the one place a docs-only decision reads changed paths from. `--no-renames` lists BOTH sides of a rename
// (the old path as a deletion, the new one as an addition), so a runtime file renamed into `docs/` still shows its
// runtime path; the flag is explicit so a `diff.renames` git config cannot change the result. Node built-ins only
// (the tools that use it run before `npm ci`).
import { execFileSync } from "node:child_process";

/** Trimmed, non-empty lines of `git diff --name-only --no-renames <rangeArgs>` in `cwd`; throws on a git error. */
export function changedPathsIn(cwd, rangeArgs) {
  const out = execFileSync("git", ["diff", "--name-only", "--no-renames", ...rangeArgs], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  return out.split("\n").map((l) => l.trim()).filter(Boolean);
}
