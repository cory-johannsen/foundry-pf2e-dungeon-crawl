/**
 * #4172: a supported sound module's map. A module whose `module.json` declares
 * `flags["pf2e-dungeon-crawl"].soundMap = "<file>.json"` ships `{ version: 1, slots: { <slotKey>: [<path or folder in the
 * module>, ...] } }`; at `ready` each ACTIVE such module is read once, its folders are browsed with the preview picker's
 * rules, and `mappedPool(slot)` answers the sound paths to add to that slot's default pool. Overrides still win (the
 * caller applies them), mapped files are existence-checked like any pack path, and a missing, inactive, flagless or
 * malformed map contributes nothing and never throws.
 *
 * A leaf: imports only sound-slots.mjs and (#4281) ambient-sound.mjs (no combat module, #2388, no UI). No third-party module, file or folder name
 * appears in this repository; the owner's map and manifest flag live in the sounds module's own repository.
 */
import { validateAmbientMap } from "./ambient-sound.mjs"; // #4281
import {
  ALLOWED_PREFIXES,
  SLOT_DEFAULTS,
  MAX_POOL_SIZE,
  MAX_CANDIDATES_PER_FOLDER,
  MAX_BROWSE_DEPTH,
  isAllowedSoundPath,
  isAllowedSoundFolder,
  isHitSlot,
  isMissSlot,
} from "./sound-slots.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #4172:`;
const TAG_4281 = `${MODULE_ID} | #4281:`;
const TAG_4282 = `${MODULE_ID} | #4282:`;
const OVERRIDES_DIR = `modules/${MODULE_ID}/data/sound-overrides`;
const SAFE_ID = /^[A-Za-z0-9._-]+$/;

const decoded = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
/** The same list with a file named once whether its name is percent-encoded or plain (first form kept). */
function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const p of list) {
    const key = decoded(p);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}
const safeRelative = (p) =>
  typeof p === "string" && p.length > 0 && !p.startsWith("/") && !p.startsWith("modules/") && !p.includes(":") && !p.includes("//") && !p.includes("\\") && !p.split("/").includes("..");
/** A last path segment with a short alphanumeric extension is a file; anything else is a folder. */
const hasExtension = (p) => /\.[A-Za-z0-9]{1,5}$/.test(p.split("/").pop() ?? "");

/**
 * Raw map -> `{ slots: { slotKey: [full game path, ...] }, problems, fatal }`. Pure. A wrong version or a non-object is fatal
 * (`slots` empty); an unknown slot, a non-list, and each bad entry are dropped with one problem line apiece.
 */
export function validateSoundMap(raw, moduleId) {
  const slots = {};
  const problems = [];
  const fatal = (msg) => ({ slots: {}, problems: [...problems, msg], fatal: true });
  if (typeof moduleId !== "string" || !SAFE_ID.test(moduleId) || moduleId === "." || moduleId === "..") return fatal("the module id is not safe; map ignored");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fatal("the sound map is not an object; ignored");
  if (raw.version !== 1) return fatal(`the sound map version ${JSON.stringify(raw.version)} is not supported; ignored`);
  if (!raw.slots || typeof raw.slots !== "object" || Array.isArray(raw.slots)) return fatal("the sound map has no slots object; ignored");
  for (const [slot, list] of Object.entries(raw.slots)) {
    if (!(slot in SLOT_DEFAULTS)) {
      problems.push(`unknown sound slot "${slot}"; ignored`);
      continue;
    }
    if (!Array.isArray(list)) {
      problems.push(`slot "${slot}" is not a list; ignored`);
      continue;
    }
    const kept = [];
    for (const entry of list) {
      const full = safeRelative(entry) ? `modules/${moduleId}/${entry}` : null;
      const ok = full && (hasExtension(entry) ? isAllowedSoundPath(full) : isAllowedSoundFolder(full));
      if (!ok) {
        problems.push(`slot "${slot}": entry ${JSON.stringify(entry)} is not an allowed path inside the module; dropped`);
        continue;
      }
      kept.push(full);
    }
    if (kept.length) slots[slot] = dedupe(kept);
  }
  return { slots, problems, fatal: false };
}

/** Lists a folder's file and sub-folder paths (names only; no file is ever opened). The preview picker's own listing (moved here by #4172). */
export async function defaultBrowse(folder) {
  const picker = foundry.applications.apps.FilePicker.implementation;
  const res = await picker.browse("data", folder);
  return { files: res?.files ?? [], dirs: res?.dirs ?? [] };
}

/**
 * Allowed audio file paths in `folder` and, while it holds none directly, its sub-folders down to MAX_BROWSE_DEPTH (names
 * only; no file is opened). The first listing failing throws; a failing sub-folder is skipped. (Moved from the preview app, #4172.)
 */
export async function collectFiles(folder, browse = defaultBrowse, depth = 0) {
  const { files, dirs } = await browse(folder);
  const own = files.filter(isAllowedSoundPath);
  if (own.length || depth >= MAX_BROWSE_DEPTH) return own.slice(0, MAX_CANDIDATES_PER_FOLDER);
  const out = [];
  for (const dir of dirs) {
    if (out.length >= MAX_CANDIDATES_PER_FOLDER) break;
    try {
      out.push(...(await collectFiles(dir, browse, depth + 1)));
    } catch {
      /* a sub-folder that cannot be listed is skipped */
    }
  }
  return out.slice(0, MAX_CANDIDATES_PER_FOLDER);
}

/** Folders expanded to files, each slot de-duplicated (decoded compare) and capped at MAX_POOL_SIZE (first in file order); `{ slots, problems }`. */
export async function expandSoundMap(slots, browse = defaultBrowse) {
  const out = {};
  const problems = [];
  for (const [slot, entries] of Object.entries(slots ?? {})) {
    const files = [];
    for (const entry of entries) {
      if (hasExtension(entry)) {
        files.push(entry);
        continue;
      }
      try {
        files.push(...(await collectFiles(entry, browse)));
      } catch (err) {
        problems.push(`slot "${slot}": the folder ${entry} could not be listed (${err?.message ?? err}); dropped`);
      }
    }
    let pool = dedupe(files);
    if (pool.length > MAX_POOL_SIZE) {
      problems.push(`slot "${slot}": ${pool.length} sounds, only the first ${MAX_POOL_SIZE} kept`);
      pool = pool.slice(0, MAX_POOL_SIZE);
    }
    if (pool.length) out[slot] = pool;
  }
  // #4195: a sound is on the hit side or the miss side, never both; the hit slot keeps it (judged after folder expansion, decoded compare).
  const hitOf = new Map();
  for (const [slot, pool] of Object.entries(out)) if (isHitSlot(slot)) for (const p of pool) if (!hitOf.has(decoded(p))) hitOf.set(decoded(p), slot);
  for (const slot of Object.keys(out)) {
    if (!isMissSlot(slot)) continue;
    const keep = [];
    for (const p of out[slot]) {
      const hit = hitOf.get(decoded(p));
      if (hit) problems.push(`slot "${slot}": "${p}" is also on hit slot "${hit}"; dropped`);
      else keep.push(p);
    }
    if (keep.length) out[slot] = keep;
    else delete out[slot];
  }
  return { slots: out, problems };
}

/** The values of a module collection (a Collection/Map, or any iterable of modules or `[id, module]` pairs). */
function moduleList(modules) {
  if (!modules) return [];
  const raw = typeof modules.values === "function" ? [...modules.values()] : [...modules];
  return raw.map((m) => (Array.isArray(m) ? m[1] : m)).filter(Boolean);
}

/** `[{ id, mapFile }]` for each ACTIVE module that declares the flag, with a safe file name and an id whose prefix is allowed. */
export function supportedModules(modules) {
  const out = [];
  for (const m of moduleList(modules)) {
    const mapFile = m.flags?.[MODULE_ID]?.soundMap;
    if (m.active !== true || typeof m.id !== "string" || !SAFE_ID.test(m.id)) continue;
    if (!ALLOWED_PREFIXES.includes(`modules/${m.id}/`)) continue;
    if (!safeRelative(mapFile) || !/\.json$/i.test(mapFile)) continue;
    out.push({ id: m.id, mapFile });
  }
  return out;
}

/** #4281: `[{ id, mapFile }]` for each ACTIVE module that declares `flags["pf2e-dungeon-crawl"].ambientMap` (same file and prefix rules as `supportedModules`). */
export function ambientModules(modules) {
  const out = [];
  for (const m of moduleList(modules)) {
    const mapFile = m.flags?.[MODULE_ID]?.ambientMap;
    if (m.active !== true || typeof m.id !== "string" || !SAFE_ID.test(m.id)) continue;
    if (!ALLOWED_PREFIXES.includes(`modules/${m.id}/`)) continue;
    if (!safeRelative(mapFile) || !/\.json$/i.test(mapFile)) continue;
    out.push({ id: m.id, mapFile });
  }
  return out;
}

/** #4282: the safe module ids the project index names (`{ version: 1, modules: [id, ...] }`); `[]` for anything else. */
function indexIds(index) {
  if (!index || typeof index !== "object" || Array.isArray(index) || index.version !== 1 || !Array.isArray(index.modules)) return [];
  return index.modules.filter((id) => typeof id === "string" && SAFE_ID.test(id) && id !== "." && id !== "..");
}

const hasOwnMap = (m) => !!m.flags?.[MODULE_ID]?.soundMap;

/**
 * #4282: `[{ id, file }]` for each ACTIVE module that the project index names and that ships no `soundMap` flag of its own,
 * in module order; `file` is the project's override file url. Pure. A module with its own map keeps it (loadSoundPackMaps logs that).
 */
export function projectOverrideModules(modules, index) {
  const ids = new Set(indexIds(index));
  const out = [];
  for (const m of moduleList(modules)) {
    if (m.active !== true || typeof m.id !== "string" || !ids.has(m.id) || hasOwnMap(m)) continue;
    out.push({ id: m.id, file: `${OVERRIDES_DIR}/${m.id}.json` });
  }
  return out;
}

let CACHE = {}; // { moduleId: { slotKey: [paths] } }, in load order
let AMBIENT_CACHE = {}; // #4281: { moduleId: { environment|"encounter": [folders] } }, in load order

async function defaultFetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * #4282: after the pack maps, reads the project's override file for each active, flagless module the static index names
 * (the index is fetched once, and only when some module is active). Each such module's `modules/<id>/` prefix is allowed
 * once before its file is validated. A pack that ships its own map keeps it (one log line). Never throws.
 */
async function loadProjectOverrides({ modules, fetcher, browser, say, next }) {
  const active = moduleList(modules).filter((m) => m.active === true && typeof m.id === "string");
  if (!active.length) return;
  let index;
  try {
    index = await fetcher(`${OVERRIDES_DIR}/index.json`);
  } catch (err) {
    say(`${TAG_4282} the project sound override index is unavailable (${err?.message ?? err}); no project files`);
    return;
  }
  const named = new Set(indexIds(index));
  const raw = Array.isArray(index?.modules) ? index.modules : [];
  for (const id of raw) if (!(typeof id === "string" && named.has(id))) say(`${TAG_4282} the index entry ${JSON.stringify(id)} is not a safe module id; skipped`);
  for (const m of active) if (named.has(m.id) && hasOwnMap(m)) say(`${TAG_4282} ${m.id} ships its own sound map; the project file is ignored`);
  for (const { id, file } of projectOverrideModules(active, index)) {
    try {
      if (!ALLOWED_PREFIXES.includes(`modules/${id}/`)) ALLOWED_PREFIXES.push(`modules/${id}/`);
      const checked = validateSoundMap(await fetcher(file), id);
      for (const p of checked.problems) say(`${TAG_4282} ${id}: ${p}`);
      if (checked.fatal) continue;
      const expanded = await expandSoundMap(checked.slots, browser);
      for (const p of expanded.problems) say(`${TAG_4282} ${id}: ${p}`);
      next[id] = expanded.slots;
    } catch (err) {
      say(`${TAG_4282} ${id}: its project sound override file is unavailable (${err?.message ?? err}); skipped`);
    }
  }
}

/**
 * Reads each supported module's map into the cache (replacing it). Never rejects: a failed fetch or browse skips that
 * module with a log line. Called from the `ready` hook (module.mjs); nothing is read at load.
 */
export async function loadSoundPackMaps({ modules, fetchJson, browse, log } = {}) {
  const say = typeof log === "function" ? log : (m) => console.warn(m);
  const next = {};
  const nextAmbient = {};
  const fetcher = typeof fetchJson === "function" ? fetchJson : defaultFetchJson;
  const browser = typeof browse === "function" ? browse : defaultBrowse;
  try {
    const list = supportedModules(modules ?? globalThis.game?.modules);
    for (const { id, mapFile } of list) {
      try {
        const checked = validateSoundMap(await fetcher(`modules/${id}/${mapFile}`), id);
        for (const p of checked.problems) say(`${TAG} ${id}: ${p}`);
        if (checked.fatal) continue;
        const expanded = await expandSoundMap(checked.slots, browser);
        for (const p of expanded.problems) say(`${TAG} ${id}: ${p}`);
        next[id] = expanded.slots;
      } catch (err) {
        say(`${TAG} ${id}: its sound map is unavailable (${err?.message ?? err}); skipped`);
      }
    }
    await loadProjectOverrides({ modules: modules ?? globalThis.game?.modules, fetcher, browser, say, next });
    for (const { id, mapFile } of ambientModules(modules ?? globalThis.game?.modules)) {
      try {
        const checked = validateAmbientMap(await fetcher(`modules/${id}/${mapFile}`), id);
        for (const p of checked.problems) say(`${TAG_4281} ${id}: ${p}`);
        if (!checked.fatal) nextAmbient[id] = checked.map;
      } catch (err) {
        say(`${TAG_4281} ${id}: its ambient map is unavailable (${err?.message ?? err}); skipped`);
      }
    }
  } catch (err) {
    try {
      say(`${TAG} the sound maps could not be read (${err?.message ?? err})`);
    } catch {
      /* a failing logger never breaks the load */
    }
  }
  CACHE = next;
  AMBIENT_CACHE = nextAmbient;
}

/** #4281: the mapped library folders (full game paths, not expanded) for an environment or `"encounter"` across every loaded module; `[]` when none. */
export function ambientMapFor(key) {
  return dedupe(Object.values(AMBIENT_CACHE).flatMap((map) => map?.[key] ?? []));
}

/** #4281: true when any loaded module maps at least one ambient key (the panel's "library installed" answer). */
export function ambientAvailable() {
  return Object.values(AMBIENT_CACHE).some((map) => map && Object.keys(map).length > 0);
}

/** #4174: a copy of the loaded maps, `{ moduleId: { slotKey: [paths] } }` (changing it changes nothing). */
export function mappedCache() {
  return Object.fromEntries(Object.entries(CACHE).map(([id, slots]) => [id, Object.fromEntries(Object.entries(slots ?? {}).map(([k, v]) => [k, [...v]]))]));
}

/** #4174: per loaded module, how many of `slotKeys` it maps (a non-empty pool); `[{ moduleId, mapped, total }]`, load order. */
export function slotCoverage(cache, slotKeys) {
  const keys = [...new Set(slotKeys ?? [])];
  return Object.entries(cache ?? {}).map(([moduleId, slots]) => ({
    moduleId,
    mapped: keys.filter((k) => Array.isArray(slots?.[k]) && slots[k].length > 0).length,
    total: keys.length,
  }));
}

/** The mapped sound paths for `slotKey` across every loaded module (a fresh array; `[]` when none). */
export function mappedPool(slotKey) {
  return dedupe(Object.values(CACHE).flatMap((slots) => slots?.[slotKey] ?? []));
}

/** The id of the module whose map lists `path` for `slotKey`, or null (a default path). */
export function mappedSourceOf(slotKey, path) {
  const key = decoded(path);
  for (const [id, slots] of Object.entries(CACHE)) if ((slots?.[slotKey] ?? []).some((p) => decoded(p) === key)) return id;
  return null;
}

/** The default tier of a slot: its own defaults first, then the mapped paths, each file once (decoded compare). */
export function effectivePool(defaults, mapped) {
  return dedupe([...(defaults ?? []), ...(mapped ?? [])]);
}

/** #4281 test seam: replaces (or, with null, clears) the ambient cache. */
export function setAmbientMapsForTests(cache) {
  AMBIENT_CACHE = cache ?? {};
}

/** Test seam: replaces (or, with null, clears) the cache. */
export function setSoundPackMapsForTests(cache) {
  CACHE = cache ?? {};
}
