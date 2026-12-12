// #2064: the docs-only classifier shared by the CI version check and #2065. The list is CLAUDE.md's
// "Docs-only merges do not bump" paragraph, exactly: anything under docs/ or .claude/, and the three
// top-level files README.md, CLAUDE.md and CLAUDE.local.md. Everything else is runtime or tooling.

const DOCS_DIRS = ["docs/", ".claude/"];
const DOCS_FILES = new Set(["README.md", "CLAUDE.md", "CLAUDE.local.md"]);

const normalize = (path) => String(path ?? "").replace(/\\/g, "/").replace(/^(\.\/)+/, "");

/** Whether `path` is documentation no installed copy runs. */
export function isDocsPath(path) {
  const p = normalize(path);
  return DOCS_FILES.has(p) || DOCS_DIRS.some((dir) => p.startsWith(dir));
}

/** Whether every path is documentation (true for an empty list: nothing changed that an install loads). */
export function isDocsOnly(paths) {
  return Array.from(paths ?? []).every(isDocsPath);
}
