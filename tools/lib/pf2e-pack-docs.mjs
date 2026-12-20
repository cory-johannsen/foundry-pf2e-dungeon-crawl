// #1922: every document of a pf2e pack, from either layout the audit tools
// meet: the ~/pf2e-data git checkout (JSON source files under
// <packsDir>/<pack>, nested for some packs) or a live install (LevelDB
// directories, located through <packsDir>/../system.json). LevelDB packs are
// copied minus LOCK into scratchDir and extracted from the copy; nothing under
// packsDir is ever written.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/** Every JSON document (plain object, not `_`-prefixed files) under dir, recursively. */
export function walkJson(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkJson(p, out);
    else if (name.endsWith(".json") && !name.startsWith("_")) {
      try {
        const d = JSON.parse(readFileSync(p, "utf8"));
        if (d && typeof d === "object" && !Array.isArray(d)) out.push(d);
      } catch {
        /* not a document */
      }
    }
  }
  return out;
}

const isLevelDb = (dir) => readdirSync(dir).some((n) => n === "CURRENT" || n.endsWith(".ldb"));

function declaredPath(packsDir, packName) {
  const systemJson = join(packsDir, "..", "system.json");
  if (!existsSync(systemJson)) return null;
  try {
    const decl = (JSON.parse(readFileSync(systemJson, "utf8")).packs ?? []).find((p) => p.name === packName);
    return decl?.path ? join(packsDir, "..", decl.path) : null;
  } catch {
    return null;
  }
}

// #2676: the checkout declares its packs in <root>/system.pf2e.json with
// `path: packs/<dir>`, while the files sit in <packsDir>/<dir>; take the last
// path segment inside packsDir.
function checkoutDeclaredPath(packsDir, packName) {
  const decl = (readJsonOrNull(join(packsDir, "..", "..", "system.pf2e.json"))?.packs ?? []).find((p) => p?.name === packName);
  return decl?.path ? join(packsDir, basename(decl.path)) : null;
}

async function defaultExtract(copyDir, extractDir) {
  const { extractPack } = await import("@foundryvtt/foundryvtt-cli");
  await extractPack(copyDir, extractDir, { log: false });
}

function locate(packsDir, packName) {
  const declared = declaredPath(packsDir, packName);
  if (declared && existsSync(declared)) return declared;
  const fromCheckout = checkoutDeclaredPath(packsDir, packName);
  if (fromCheckout && existsSync(fromCheckout)) return fromCheckout;
  const direct = join(packsDir, packName);
  return existsSync(direct) ? direct : null;
}

function readJsonOrNull(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** name -> label for the packs the system declares: a live install's
 * <packsDir>/../system.json, or the checkout's system.pf2e.json two levels up.
 * Empty when neither is there. */
export function readPackLabels(packsDir) {
  const labels = new Map();
  for (const file of [join(packsDir, "..", "system.json"), join(packsDir, "..", "..", "system.pf2e.json")]) {
    for (const p of readJsonOrNull(file)?.packs ?? []) if (p?.name && p.label && !labels.has(p.name)) labels.set(p.name, p.label);
  }
  return labels;
}

/** True when the pack (or the first of a list of names) is present in packsDir. */
export function hasPack(packsDir, packName) {
  return (Array.isArray(packName) ? packName : [packName]).some((n) => locate(packsDir, n));
}

/** `packName` may be a list of names for one pack (the checkout's and a live
 * install's differ, e.g. feats / feats-srd); the first one present is read. */
export async function readPackDocs(packsDir, packName, { scratchDir, extract = defaultExtract } = {}) {
  const names = Array.isArray(packName) ? packName : [packName];
  const srcDir = names.map((n) => locate(packsDir, n)).find(Boolean);
  if (!srcDir) throw new Error(`pack ${names.join(" or ")} not found in ${packsDir}`);
  packName = names.find((n) => locate(packsDir, n) === srcDir);
  if (!isLevelDb(srcDir)) return walkJson(srcDir);
  const copyDir = join(scratchDir, "copies", packName);
  const extractDir = join(scratchDir, "extract", packName);
  rmSync(copyDir, { recursive: true, force: true });
  rmSync(extractDir, { recursive: true, force: true });
  mkdirSync(extractDir, { recursive: true });
  cpSync(srcDir, copyDir, { recursive: true, filter: (s) => basename(s) !== "LOCK" });
  await extract(copyDir, extractDir);
  return readdirSync(extractDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(extractDir, f), "utf8")));
}
