// #2386: pure decision functions for merge-time version assignment (tools/assign-version.mjs runs them
// against git). Node built-ins only: the release workflow runs this before any `npm ci`.
import { ART_MANIFEST, CODE_MANIFEST, compareVersions, parseVersion, requiredManifests } from "../check-version-bump.mjs";

const RELEASE_PREFIX = "chore(release):";

/** The highest `x.y.z` among tags named `<prefix>x.y.z` (numeric, never lexical), or null. The `v` prefix never matches `art-v`. */
export function latestTagVersion(tagNames, prefix) {
  let best = null;
  for (const name of tagNames ?? []) {
    if (!String(name).startsWith(prefix)) continue;
    const version = String(name).slice(prefix.length);
    if (!parseVersion(version)) continue;
    if (best === null || compareVersions(version, best) > 0) best = version;
  }
  return best;
}

/** #3139: the highest release label among `labels`: "major" over "minor" over null (other labels are ignored). */
export function highestLabel(labels) {
  const seen = new Set(labels ?? []);
  return seen.has("major") ? "major" : seen.has("minor") ? "minor" : null;
}

/** The version to assign: the patch above max(manifest, latest tag), `x.Y+1.0` above that max when `minor`, or `X+1.0.0` when `major` (#1574: wins over `minor`; 0.x.y becomes 1.0.0). */
export function nextVersion({ manifestVersion, latestTag = null, minor = false, major = false }) {
  const candidates = [manifestVersion, latestTag].filter((v) => parseVersion(v));
  if (!candidates.length) throw new Error("nextVersion: no valid version to start from");
  const top = candidates.reduce((a, b) => (compareVersions(a, b) >= 0 ? a : b));
  const [top1, mid, patch] = parseVersion(top);
  if (major) return `${top1 + 1}.0.0`;
  return minor ? `${top1}.${mid + 1}.0` : `${top1}.${mid}.${patch + 1}`;
}

/**
 * Whether `manifest` needs a bump for `changedPaths` (the paths changed since the module's last tag).
 * Tolerant skip: a manifest version above its latest tag with no tag of its own was bumped by hand and is fresh.
 */
export function decideModule({ manifest, manifestVersion, tagNames = [], changedPaths = [], minorLabelSeen = false, majorLabelSeen = false }) {
  if (!requiredManifests(changedPaths).includes(manifest)) return { bump: false, reason: "no-change" };
  const prefix = manifest === ART_MANIFEST ? "art-v" : "v";
  const latest = latestTagVersion(tagNames, prefix);
  const tagged = new Set((tagNames ?? []).map(String));
  if (parseVersion(manifestVersion) && (latest === null || compareVersions(manifestVersion, latest) > 0) && !tagged.has(`${prefix}${manifestVersion}`)) {
    return { bump: false, reason: "fresh" };
  }
  return { bump: true, version: nextVersion({ manifestVersion, latestTag: latest, minor: minorLabelSeen, major: majorLabelSeen }) };
}

/** True for the version job's own commit (the loop guard). */
export const isReleaseCommit = (subject) => String(subject ?? "").startsWith(RELEASE_PREFIX);

/** `chore(release): v1.2.3`, `chore(release): art v1.0.1` or `chore(release): v1.2.3, art v1.0.1`. */
export function releaseSubject({ code, art }) {
  const parts = [];
  if (code) parts.push(`v${code}`);
  if (art) parts.push(`art v${art}`);
  return `${RELEASE_PREFIX} ${parts.join(", ")}`;
}

/**
 * Replaces the top-level `"version"` line and the `"download"` line of a manifest's text, nothing else.
 * `downloadPrefix` is `v` or `art-v`. Throws unless each line is found exactly once.
 */
export function applyVersion(manifestText, version, downloadPrefix) {
  const versionRe = /^(  "version": ")[^"]*(",?)$/gm;
  const downloadRe = /^(  "download": "[^"]*\/releases\/download\/)[^/"]+(\/module\.zip",?)$/gm;
  const count = (re) => (manifestText.match(re) ?? []).length;
  if (count(versionRe) !== 1) throw new Error(`applyVersion: expected one top-level "version" line, found ${count(versionRe)}`);
  if (count(downloadRe) !== 1) throw new Error(`applyVersion: expected one "download" line, found ${count(downloadRe)}`);
  return manifestText.replace(versionRe, `$1${version}$2`).replace(downloadRe, `$1${downloadPrefix}${version}$2`);
}

export { ART_MANIFEST, CODE_MANIFEST };

/** Label names of the PRs in a `commits/<sha>/pulls` response: an Array of PR objects whose `labels` are `{ name }` objects. */
export function labelNames(pullsJson) {
  const pulls = Array.isArray(pullsJson) ? pullsJson : [];
  return pulls.flatMap((pr) => (Array.isArray(pr?.labels) ? pr.labels : [])).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
}
