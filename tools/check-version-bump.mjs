#!/usr/bin/env node
// #2064: the version-uniqueness check the `test` workflow runs. The pure rule is exported; the git-reading
// CLI is below it (added with Task 3 of the plan).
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
