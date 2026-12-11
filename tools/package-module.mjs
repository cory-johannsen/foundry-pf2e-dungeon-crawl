#!/usr/bin/env node
/**
 * Release packaging (#1992). Builds the zip for one of the two modules this
 * repo ships:
 *
 *   node tools/package-module.mjs code <out.zip>   the code module (module.json at the zip root)
 *   node tools/package-module.mjs art  <out.zip>   modules/art re-rooted so its module.json is at the zip root
 *
 * The release workflow and the hand-cut bootstrap release both call this, so
 * a hand-made zip is identical to a workflow one. Only git-tracked files are
 * packaged (never a stray .env).
 */
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ART_ROOT = "modules/art";
/** Top-level paths the code zip leaves out: dev/test/docs/tooling, the art module, repo metadata. */
const CODE_EXCLUDE_DIRS = ["tests", "docs", "tools", "modules", "node_modules", ".claude", ".github", ".superpowers"];
const CODE_EXCLUDE_FILES = [
  ".env.example", ".gitattributes", ".gitignore", ".mcp.json", "CLAUDE.md", "CLAUDE.local.md",
  "package.json", "package-lock.json", "vitest.config.mjs",
];

const tracked = (root) =>
  execFileSync("git", ["ls-files", "-z"], { cwd: root, maxBuffer: 1 << 28 })
    .toString("utf8").split("\0").filter(Boolean);

export function listModuleFiles(kind, root = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const files = tracked(root);
  if (kind === "art") {
    return files
      .filter((f) => f.startsWith(`${ART_ROOT}/`))
      .map((f) => f.slice(ART_ROOT.length + 1))
      // `_source` is the pack build input; Foundry only loads the compiled packs.
      .filter((f) => !f.includes("/_source/"));
  }
  if (kind !== "code") throw new Error(`unknown module kind "${kind}" (expected code or art)`);
  return files.filter((f) => {
    const [top] = f.split("/");
    if (CODE_EXCLUDE_DIRS.includes(top) && f.includes("/")) return false;
    if (CODE_EXCLUDE_FILES.includes(f)) return false;
    if (/^gemini-.*\.txt$/.test(f)) return false;
    return true;
  });
}

export function packageModule(kind, outFile, root = resolve(dirname(fileURLToPath(import.meta.url)), "..")) {
  const files = listModuleFiles(kind, root);
  const cwd = kind === "art" ? resolve(root, ART_ROOT) : root;
  const out = resolve(outFile);
  execFileSync("zip", ["-q", "-X", out, "-@"], { cwd, input: files.join("\n") + "\n", maxBuffer: 1 << 28 });
  return files.length;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [kind, out] = process.argv.slice(2);
  if (!kind || !out) {
    console.error("usage: node tools/package-module.mjs <code|art> <out.zip>");
    process.exit(2);
  }
  console.log(`${kind}: ${packageModule(kind, out)} files -> ${out}`);
}
