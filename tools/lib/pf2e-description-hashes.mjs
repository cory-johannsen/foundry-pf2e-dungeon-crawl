// #2197: every item description of the pinned pf2e packs, hashed the way the
// hash-pinned data tables hash them (scripts/npc-prose-table.mjs descriptionHash).
// Used by tests/hash-pins-match-pf2e.test.mjs so a pf2e change or rename that
// leaves a data row pinned to text that no longer exists fails the tests.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { descriptionHash } from "../../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../lib/pf2e-data-dir.mjs";
import { walkJson } from "../lib/pf2e-pack-docs.mjs";

function addText(name, value, byName, all) {
  if (typeof value !== "string" || typeof name !== "string") return;
  const hash = descriptionHash(value);
  if (!byName.has(name)) byName.set(name, new Set());
  byName.get(name).add(hash);
  all.add(hash);
}

function addDoc(doc, byName, all) {
  addText(doc?.name, doc?.system?.description?.value, byName, all);
  if (doc?.system?.details?.routine) addText(doc.name, doc.system.details.routine, byName, all); // #3251: a complex hazard's routine, pinned by data/hazard-routines.json
}

/** Pure: name -> Set(hash) and the set of all hashes, over each document and each embedded item. */
export function collectDescriptionHashes(docs) {
  const byName = new Map();
  const all = new Set();
  for (const doc of docs ?? []) {
    if (!doc || typeof doc !== "object") continue;
    addDoc(doc, byName, all);
    if (Array.isArray(doc.items)) for (const item of doc.items) if (item && typeof item === "object") addDoc(item, byName, all);
  }
  return { byName, all };
}

let memo;

/**
 * Reads every pack directory under the pinned checkout once per process.
 * `check` injects a checkPf2eDataDir() result (tests); otherwise the real one runs.
 * Never throws: { ok: false, missing?, reason } when there is no usable checkout.
 */
export function loadPf2eDescriptionHashes({ check } = {}) {
  if (!check && memo) return memo;
  const result = check ?? checkPf2eDataDir();
  if (!result.ok) return { ok: false, missing: result.missing, reason: result.reason };
  const docs = [];
  for (const name of readdirSync(result.packsDir)) {
    const dir = join(result.packsDir, name);
    if (statSync(dir).isDirectory()) walkJson(dir, docs);
  }
  const out = { ok: true, packsDir: result.packsDir, version: result.version, ...collectDescriptionHashes(docs) };
  if (!check) memo = out;
  return out;
}
