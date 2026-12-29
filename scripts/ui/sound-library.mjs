// #3920: the Sound Preview "Library" tab's list. A live browse of the allowed pack roots (the window's own browse
// function; the module never reads a local file, #2474), grouped by pack and folder, filtered, with each file's tags and
// the marks derived from the module's own tables (sound-marks.mjs, the same function the sound-index tool uses).
// Pure but for the injected `browse`; no Foundry global is read here. No combat-core import (#2388).
import { isAllowedSoundPath, SLOT_DEFAULTS } from "../sound-slots.mjs";
import { mappedPool } from "../sound-pack-maps.mjs"; // #4172
import { derivedMarks } from "../sound-marks.mjs";
import { tagsOfPath } from "../sound-tags.mjs";
import { sampleDisplayName, displayNames } from "../sound-names.mjs"; // #3941

/** Provisional limits, set from the live measurement on the ticket (#3920 Task 1). */
/** Most rows the Library draws at once (open folders and search matches together); the rest is counted, not drawn. */
export const MAX_ROWS_RENDERED = 300;

export const LIBRARY_DEFAULTS = Object.freeze({ depthLimit: 9, perPackCap: 5000, maxBrowses: 1000, concurrency: 4 });

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const decode = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
const nameOf = (p) => decode(p.split("/").pop() ?? p);

/** #3941: whether `file` matches the lower-cased query `q`: its readable name, its raw file name or its decoded path. */
const matchesQuery = (file, q) =>
  sampleDisplayName(file.path).toLowerCase().includes(q) || file.name.toLowerCase().includes(q) || decode(file.path).toLowerCase().includes(q);
export const packOf = (root) => String(root).split("/")[1] ?? String(root);
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

/** A small semaphore: at most `n` of the wrapped calls run at once. */
function limiter(n) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= n || !waiting.length) return;
    active++;
    waiting.shift()();
  };
  return (fn) =>
    new Promise((resolve, reject) => {
      waiting.push(() => fn().then(resolve, reject).finally(() => { active--; next(); }));
      next();
    });
}

/**
 * Browses each root (down to `depthLimit` levels, at most `maxBrowses` folders per pack) and returns `{ packs: [{ pack, capped, folders: [{ folder, files: [{ path, name }] }] }], failed: [root] }`.
 * A root whose first listing fails is in `failed`; a failing sub-folder is skipped. Each pack lists at most `perPackCap` files (`capped`).
 * At most `concurrency` browses run at once across all packs. Folders and files are sorted by name.
 */
export async function buildLibrary({ browse, roots, depthLimit = LIBRARY_DEFAULTS.depthLimit, perPackCap = LIBRARY_DEFAULTS.perPackCap, maxBrowses = LIBRARY_DEFAULTS.maxBrowses, concurrency = LIBRARY_DEFAULTS.concurrency, onProgress, allowed = isAllowedSoundPath } = {}) {
  const run = limiter(Math.max(1, concurrency));
  const progress = { folders: 0, files: 0 };
  const failed = [];
  const packs = [];
  await Promise.all(
    (roots ?? []).map(async (root) => {
      const byFolder = new Map();
      let count = 0;
      let capped = false;
      let rootFailed = false;
      let browses = 0;
      const visited = new Set();
      const walk = async (folder, depth) => {
        if (visited.has(folder)) return; // a folder reachable twice (a link) lists once
        visited.add(folder);
        if (count >= perPackCap || browses >= maxBrowses) {
          capped = true;
          return;
        }
        browses++;
        let res;
        try {
          res = await run(() => browse(folder));
        } catch {
          if (depth === 0) rootFailed = true;
          return;
        }
        progress.folders++;
        const own = (res?.files ?? []).filter(allowed);
        if (own.length) {
          const room = perPackCap - count;
          if (own.length > room) capped = true;
          const kept = own.slice(0, Math.max(0, room));
          count += kept.length;
          progress.files += kept.length;
          if (kept.length) byFolder.set(folder, kept);
        }
        try {
          onProgress?.({ ...progress });
        } catch { /* a progress callback never breaks the scan */ }
        if (depth >= depthLimit) return;
        await Promise.all((res?.dirs ?? []).map((d) => walk(d, depth + 1)));
      };
      await walk(root, 0);
      if (rootFailed) {
        failed.push(root);
        return;
      }
      const folders = [...byFolder.entries()]
        .sort((a, b) => cmp(a[0], b[0]))
        .map(([folder, files]) => ({ folder, files: files.map((path) => ({ path, name: nameOf(path) })).sort((a, b) => cmp(a.name, b.name)) }));
      packs.push({ pack: packOf(root), capped, folders });
    }),
  );
  const order = new Map((roots ?? []).map((r, i) => [packOf(r), i]));
  packs.sort((a, b) => order.get(a.pack) - order.get(b.pack));
  failed.sort((a, b) => (roots.indexOf(a) - roots.indexOf(b)));
  return { packs, failed };
}

/** The slots whose saved pool holds `path` (compared decoded). */
function overriddenSlots(overrides, path) {
  const d = decode(path);
  return Object.entries(overrides ?? {})
    .filter(([, pool]) => Array.isArray(pool) && pool.some((p) => decode(p) === d))
    .map(([slot]) => slot)
    .sort(cmp);
}

/** The marks as the row shows them: override (the saved pools), then the module's own default, shortlist and pattern. */
function markList(marks, override) {
  return [["override", override], ["layer", marks.layers ?? []], ["default", marks.default], ["shortlist", marks.shortlist], ["pattern", marks.pattern]]
    .filter(([, slots]) => slots.length)
    .map(([kind, slots]) => ({ kind, labelKey: `PF2EDC.SoundLibrary.Mark.${kind}`, slotText: slots.join(", ") }));
}

const hasMark = (marks, override) => marks.default.length > 0 || marks.shortlist.length > 0 || marks.pattern.length > 0 || override.length > 0 || (marks.layers ?? []).length > 0;

/**
 * The library as the window shows it: filtered by `query` (file or folder substring), `tag` and `unassignedOnly`
 * (no default/shortlist/pattern mark and in no saved pool); a folder lists its rows only when open (in `openFolders`)
 * or when a query matched it. Row: `{ path, name, tags, marks, override }`.
 */
export function filterLibrary(library, { query = "", tag = "", unassignedOnly = false, tags = {}, overrides = {}, layers = {}, tables, openFolders = new Set(), mapped, activePack = "" } = {}) {
  // #4172: the mapped pools of every slot (empty with no supported module), read once per call.
  const mappedBySlot = mapped ?? Object.fromEntries(Object.keys(SLOT_DEFAULTS).map((k) => [k, mappedPool(k)]));
  const q = String(query ?? "").trim().toLowerCase();
  // #4185: the per-file filter, shared by the count pass (every pack) and the draw pass (the active pack). `wantRow` builds the row; otherwise marks are read only when unassigned-only needs them.
  const keep = (file, folderHit, wantRow) => {
    if (q && !folderHit && !matchesQuery(file, q)) return null; // #3941: the readable name, the raw name or the path
    const fileTags = tagsOfPath(tags, file.path);
    if (tag && !fileTags.includes(tag)) return null;
    if (!wantRow && !unassignedOnly) return true;
    const marks = derivedMarks(decode(file.path), { overrides, layers, tables, mapped: mappedBySlot });
    const override = overriddenSlots(overrides, file.path);
    if (unassignedOnly && hasMark(marks, override)) return null;
    return wantRow ? { path: file.path, name: file.name, tags: fileTags, marks, override, markList: markList(marks, override) } : true;
  };
  const folderHitOf = (folder) => !!q && folder.folder.toLowerCase().includes(q);
  const countPack = (pack) => {
    let n = 0;
    for (const folder of pack.folders) {
      const hit = folderHitOf(folder);
      for (const file of folder.files) if (keep(file, hit, false)) n++;
    }
    return n;
  };
  const scanned = library?.packs ?? [];
  const totals = scanned.map(countPack);
  // The active pack: the named one if it was scanned, else the first with matches, else the first.
  let activeIndex = scanned.findIndex((p) => p.pack === activePack);
  if (activeIndex < 0) activeIndex = Math.max(0, totals.findIndex((n) => n > 0));
  const tabs = scanned.map((p, i) => ({ pack: p.pack, total: totals[i], capped: !!p.capped, active: i === activeIndex }));
  const packs = [];
  let budget = MAX_ROWS_RENDERED;
  const pack = scanned[activeIndex];
  if (pack) {
    const folders = [];
    for (const folder of pack.folders) {
      const hit = folderHitOf(folder);
      const rows = [];
      for (const file of folder.files) {
        const row = keep(file, hit, true);
        if (row) rows.push(row);
      }
      const count = rows.length;
      if (!count) continue;
      const open = !!q || openFolders.has(folder.folder);
      const shown = open ? displayNames(rows.slice(0, Math.max(0, budget))) : []; // #3941: readable names, the folder hint on same-name rows
      budget -= shown.length;
      folders.push({ folder: folder.folder, count, open, ...(open ? { rows: shown, hidden: count - shown.length } : {}) });
    }
    packs.push({ pack: pack.pack, capped: !!pack.capped, total: totals[activeIndex], folders });
  }
  return { tabs, packs, failed: library?.failed ?? [], activePack: pack?.pack ?? "" };
}

const SLOT_GROUPS = ["door", "strike", "creature", "spell", "heal", "trap", "reaction", "cast", "condition."];
const prefixOf = (key) => {
  const dot = key.indexOf(".");
  if (dot > 0) return key.slice(0, dot + 1);
  return /^[^A-Z]*/.exec(key)[0] || key;
};

/** The slot picker's options grouped like the sound index header: `[{ group, options: [{ key, label }] }]`, `group` a lang-key suffix (unknown prefixes go under "other"). */
export function slotPickerGroups(entries) {
  const groups = new Map(SLOT_GROUPS.map((g) => [g, []]));
  const other = [];
  for (const e of entries ?? []) {
    const prefix = prefixOf(e.key);
    (groups.has(prefix) ? groups.get(prefix) : other).push({ key: e.key, label: e.label });
  }
  const out = [...groups].filter(([, o]) => o.length).map(([g, options]) => ({ group: g.replace(".", ""), options }));
  if (other.length) out.push({ group: "other", options: other });
  return out;
}
