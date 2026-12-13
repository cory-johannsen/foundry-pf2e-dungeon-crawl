// #1909: shared check that the local pf2e data checkout (~/pf2e-data) is the
// pinned pf2e version, so audit tools and tests never read stale data silently.
//
// Resolution: PF2E_DATA_PACKS_DIR, else PF2E_SYSTEM_PACKS_DIR (the older name
// the art-pack build documented; #1922), else ~/pf2e-data/packs/pf2e. The
// version is read from the checkout root's package.json (and system.json /
// system.pf2e.json where present) and must equal EXPECTED_PF2E_VERSION. A
// live install has no package.json: its version is the system.json beside
// the packs directory (#1922).
// PF2E_DATA_ALLOW_VERSION=<x> is the deliberate override: it accepts a
// checkout at exactly version <x>. Whoever upgrades the live system bumps
// EXPECTED_PF2E_VERSION in the same PR and regenerates the audit fixtures.
import nodeFs from "node:fs";
import os from "node:os";
import path from "node:path";

export const EXPECTED_PF2E_VERSION = "8.7.2";

const SYSTEM_FILES = ["system.json", "system.pf2e.json"];

function expandHome(p, home) {
  if (p === "~") return home;
  if (p.startsWith("~/")) return `${home}${p.slice(1)}`;
  return p;
}

/** Resolve the packs directory and the checkout root (two levels up: packs/pf2e). */
export function resolvePf2eDataDir({ env = process.env, home = os.homedir() } = {}) {
  const raw = env.PF2E_DATA_PACKS_DIR || env.PF2E_SYSTEM_PACKS_DIR || `${home}/pf2e-data/packs/pf2e`;
  const packsDir = path.resolve(expandHome(raw, home));
  return { packsDir, root: path.dirname(path.dirname(packsDir)) };
}

function readJson(file, fs) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(`cannot read ${file}: ${e.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`cannot parse ${file} as JSON: ${e.message}`);
  }
}

/** Read the checkout's version; throws naming the file when it cannot be determined. */
export function readPf2eVersion({ root, fs = nodeFs, systemOnly = false }) {
  if (systemOnly) {
    const file = path.join(root, "system.json");
    const version = readJson(file, fs).version;
    if (typeof version !== "string" || !version) throw new Error(`${file} has no version field`);
    return { version, source: file };
  }
  const source = path.join(root, "package.json");
  const version = readJson(source, fs).version;
  if (typeof version !== "string" || !version) throw new Error(`${source} has no version field`);
  for (const name of SYSTEM_FILES) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    const other = readJson(file, fs).version;
    if (other !== version) throw new Error(`${source} says ${version} but ${file} says ${other}`);
  }
  return { version, source };
}

/** Never throws. { ok, packsDir, version?, expected, reason?, note?, missing? } */
export function checkPf2eDataDir({ env = process.env, home = os.homedir(), fs = nodeFs } = {}) {
  const expected = EXPECTED_PF2E_VERSION;
  const { packsDir, root } = resolvePf2eDataDir({ env, home });
  if (!fs.existsSync(packsDir)) {
    return { ok: false, missing: true, packsDir, expected, reason: `pf2e data directory ${packsDir} not found: clone foundryvtt/pf2e at the pf2e-${expected} tag to ~/pf2e-data or set PF2E_DATA_PACKS_DIR to its packs/pf2e directory` };
  }
  // A live install (system.json beside packs, no package.json at the checkout root).
  const installRoot = path.dirname(packsDir);
  const systemOnly = !fs.existsSync(path.join(root, "package.json")) && fs.existsSync(path.join(installRoot, "system.json"));
  let version;
  try {
    ({ version } = readPf2eVersion({ root: systemOnly ? installRoot : root, fs, systemOnly }));
  } catch (e) {
    return { ok: false, packsDir, expected, reason: `${packsDir}: cannot determine the pf2e version: ${e.message}` };
  }
  if (version === expected) return { ok: true, packsDir, version, expected };
  const allow = env.PF2E_DATA_ALLOW_VERSION;
  if (allow && allow === version) {
    return { ok: true, packsDir, version, expected, note: `PF2E_DATA_ALLOW_VERSION=${allow} accepted pf2e ${version} (expected ${expected})` };
  }
  return {
    ok: false,
    packsDir,
    version,
    expected,
    reason: `${packsDir} is pf2e ${version}, expected ${expected}: check out the pf2e-${expected} tag, or set PF2E_DATA_ALLOW_VERSION=${version} to use it deliberately`,
  };
}

/** Throws an Error with the failure message unless the directory is acceptable. */
export function requirePf2eDataDir(opts) {
  const result = checkPf2eDataDir(opts);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

/** One-line text the audit tools print. */
export function describePf2eDataDir(result) {
  const line = `pf2e data ${result.version} at ${result.packsDir}`;
  return result.note ? `${line} (${result.note})` : line;
}

/**
 * For CLI tools: print the version read (stderr, so stdout reports stay
 * clean), return the packs directory, or print the reason and exit 1.
 */
export function pf2eDataDirOrExit({ log = (m) => console.error(m), exit = (c) => process.exit(c), ...opts } = {}) {
  const result = checkPf2eDataDir(opts);
  if (!result.ok) {
    log(result.reason);
    exit(1);
    return undefined;
  }
  log(describePf2eDataDir(result));
  return result.packsDir;
}
