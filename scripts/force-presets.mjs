/**
 * #1223: pure library of named encounter-builder force presets. No Foundry
 * globals. The library is `{ version: 1, presets: [{ id, name, forces }] }`;
 * forces are stored exactly as normalizeForce yields them (so pinned, tier,
 * retaliation and any later field round-trip without being listed here),
 * with region placement reset to near-party (a region id means nothing in
 * another scene).
 */
import { normalizeForce, equalShares } from "./encounter-force-model.mjs";

const VERSION = 1;

/** World setting key and default for the library (registered in module.mjs). */
export const FORCE_PRESETS_SETTING = "encounterForcePresets";
export const EMPTY_LIBRARY = { version: VERSION, presets: [] };
let counter = 0;

function defaultMakeId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `preset-${Date.now().toString(36)}-${(counter++).toString(36)}`;
}

const cleanName = (name) => (typeof name === "string" ? name.trim() : "");
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** Normalize forces for storage/use: a fresh deep copy, ids f1..fn, region placement reset. */
function cleanForces(forces) {
  const out = forces.map((f, i) => {
    const n = normalizeForce(f && typeof f === "object" ? f : {}, i);
    if (String(n.placement?.mode ?? "").startsWith("region:")) n.placement = { mode: "nearParty" };
    delete n.loot; // #2208: a preset is a force template; a loot list holds item documents and stays per encounter
    return structuredClone(n);
  });
  // A preset that predates the share field would otherwise carry NaN shares.
  if (out.some((f) => !Number.isFinite(f.share))) {
    const shares = equalShares(out.length);
    out.forEach((f, i) => (f.share = shares[i]));
  }
  return out;
}

function readPreset(raw) {
  if (!raw || typeof raw !== "object") throw new Error("not an object");
  const id = typeof raw.id === "string" ? raw.id : "";
  const name = cleanName(raw.name);
  if (!id || !name) throw new Error("missing id or name");
  if (!Array.isArray(raw.forces)) throw new Error("forces is not an array");
  return { id, name, forces: cleanForces(raw.forces).map((f, i) => ({ ...f, id: `f${i + 1}` })) };
}

/** Tolerant read: anything malformed is an empty library; one bad preset is skipped and logged. */
export function readLibrary(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== VERSION || !Array.isArray(raw.presets)) {
    return { version: VERSION, presets: [] };
  }
  const presets = [];
  for (const p of raw.presets) {
    try {
      presets.push(readPreset(p));
    } catch (err) {
      console.warn(`pf2e-dungeon-crawl | skipping malformed force preset: ${err.message}`, p);
    }
  }
  return { version: VERSION, presets };
}

/** status: "saved" | "exists" | "invalid". With overwrite a name collision keeps the id and replaces the forces. */
export function savePreset(library, name, forces, { overwrite = false, makeId = defaultMakeId } = {}) {
  const clean = cleanName(name);
  if (!clean || !Array.isArray(forces)) return { library, status: "invalid" };
  const stored = cleanForces(forces).map((f, i) => ({ ...f, id: `f${i + 1}` }));
  const hit = library.presets.find((p) => sameName(p.name, clean));
  if (hit && !overwrite) return { library, status: "exists" };
  const presets = hit
    ? library.presets.map((p) => (p === hit ? { id: hit.id, name: clean, forces: stored } : p))
    : [...library.presets, { id: makeId(), name: clean, forces: stored }];
  return { library: { ...library, presets }, status: "saved" };
}

export function renamePreset(library, id, newName) {
  const clean = cleanName(newName);
  const target = library.presets.find((p) => p.id === id);
  if (!clean || !target) return { library, status: "invalid" };
  if (library.presets.some((p) => p.id !== id && sameName(p.name, clean))) return { library, status: "exists" };
  return {
    library: { ...library, presets: library.presets.map((p) => (p === target ? { ...p, name: clean } : p)) },
    status: "saved",
  };
}

export function deletePreset(library, id) {
  return { ...library, presets: library.presets.filter((p) => p.id !== id) };
}

/** The preset's forces as a fresh array with ids f1..fn. */
export function replaceForces(preset) {
  return cleanForces(preset.forces).map((f, i) => ({ ...f, id: `f${i + 1}` }));
}

/** Current forces plus the preset's: new ids continue after the max, every share becomes an equal split. */
export function appendForces(currentForces, preset) {
  if (!preset.forces.length) return currentForces;
  const maxId = currentForces.reduce((m, f) => {
    const k = /^f(\d+)$/.exec(String(f.id));
    return k ? Math.max(m, Number(k[1])) : m;
  }, 0);
  const added = cleanForces(preset.forces).map((f, i) => ({ ...f, id: `f${maxId + i + 1}` }));
  const all = [...structuredClone(currentForces), ...added];
  const shares = equalShares(all.length);
  return all.map((f, i) => ({ ...f, share: shares[i] }));
}
