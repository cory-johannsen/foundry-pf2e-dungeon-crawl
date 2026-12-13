// #2474: sound index library. Pure functions (no fs): tags file shape, the
// markdown view, merge of hand edits, warnings. The CLI is tools/sound-index.mjs.
// Licence: nothing here names a pack file; the index it renders lives only in
// the gitignored local/sound-index/.

/** Free tags: group files, match nothing in game. */
export const FREE_TAGS = ["hit", "miss", "impact", "ambient"];

const SEP = " — ";
const UNPARSED = "Unparsed lines";
const MISSING = "Missing";

/** Trimmed, de-duplicated, sorted string tags (case-sensitive as written). */
export function normalizeTags(list) {
  if (!Array.isArray(list)) return [];
  const out = new Set();
  for (const t of list) {
    if (typeof t !== "string") continue;
    const s = t.trim();
    if (s) out.add(s);
  }
  return [...out].sort();
}

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** "did you mean" warnings for tags within edit distance 2 of a slot key (but not equal to a key or free tag). */
export function tagWarnings(tags, slotKeys) {
  const out = [];
  for (const tag of tags) {
    if (slotKeys.includes(tag) || FREE_TAGS.includes(tag)) continue;
    let best = null;
    let bestD = 3;
    for (const key of slotKeys) {
      const d = distance(tag, key);
      if (d <= 2 && d < bestD) {
        best = key;
        bestD = d;
      }
    }
    if (best) out.push(`tag "${tag}": did you mean ${best}?`);
  }
  return out;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function overrideMarks(overrides) {
  const marks = new Map(); // game path -> [slot]
  for (const [slot, list] of Object.entries(overrides ?? {})) {
    for (const p of Array.isArray(list) ? list : [list]) {
      if (typeof p !== "string") continue;
      if (!marks.has(p)) marks.set(p, []);
      marks.get(p).push(slot);
    }
  }
  return marks;
}

/** The derived-mark sources, in the order they are written after the owner's tags (#2774). */
const SOURCES = ["default", "shortlist", "pattern"];

function bullet(name, fileTags, slots, derived) {
  let line = `- ${name}`;
  if (fileTags?.length) line += `${SEP}tags: ${fileTags.join(", ")}`;
  if (slots?.length) line += ` · override: ${slots.join(", ")}`;
  for (const source of SOURCES) {
    const list = derived?.[source] ?? [];
    if (list.length) line += ` · ${source}: ${list.map((slot) => (derived.replaced?.includes(slot) ? `${slot} (replaced)` : slot)).join(", ")}`;
  }
  return line;
}

const HEADER = [
  "# Sound index",
  "",
  "Edit the tags after `— tags:` (comma separated); the tool reads them back on the next run.",
  "",
  "The marks after a file (`· override:`, `· default:`, `· shortlist:`, `· pattern:`) show what is already configured. They are derived on every run and never read back, so edit only the tags:",
  "`override`: the file is in your saved sound pool for that slot. To include your saved overrides, use the preview window's \"Export overrides\" and save the file as `local/sound-index/sound-overrides.json`, then run the tool again.",
  "`default`: the file is in the slot's default pool.",
  "`shortlist`: the sound preview window offers the file for that slot (it is in one of the slot's shortlisted folders: files directly in the folder, or, while it holds none, in its sub-folders). In game only a slot's saved override pool, then its default pool, is played; the shortlist is only what you can audition.",
  "`pattern`: as `shortlist`, for a bundle folder whose file name fits the slot's name pattern.",
  "`(replaced)`: you saved an override for that slot, so its pool is yours; the mark shows what the module would otherwise offer.",
  "",
];

/**
 * Markdown view. `packs` { id: { folder: [file names] } }; `tags`, `missing`
 * { id: { "<relative path>": [tags] } }; `overrides` { slot: [game paths] };
 * `unparsed` raw lines kept from a previous parse.
 */
export function renderIndex({ packs = {}, tags = {}, overrides = {}, missing = {}, unparsed = [], derive = null }) {
  const marks = overrideMarks(overrides);
  const out = [...HEADER];
  for (const [id, folders] of Object.entries(packs)) {
    out.push(`## ${id}`, "");
    for (const folder of Object.keys(folders).sort(cmp)) {
      out.push(`### ${folder}`, "");
      for (const file of [...folders[folder]].sort(cmp)) {
        const rel = folder === "." ? file : `${folder}/${file}`;
        out.push(bullet(file, tags[id]?.[rel], marks.get(`modules/${id}/${rel}`), derive?.(`modules/${id}/${rel}`)));
      }
      out.push("");
    }
  }
  if (Object.values(missing).some((m) => Object.keys(m).length)) {
    out.push(`## ${MISSING}`, "");
    for (const [id, files] of Object.entries(missing)) {
      if (!Object.keys(files).length) continue;
      out.push(`### ${id}`, "");
      for (const rel of Object.keys(files).sort(cmp)) out.push(bullet(rel, files[rel], marks.get(`modules/${id}/${rel}`)));
      out.push("");
    }
  }
  if (unparsed.length) {
    out.push(`## ${UNPARSED}`, "", "Fix these and move them back under their file's folder; they are kept until then.", "", ...unparsed, "");
  }
  return out.join("\n");
}

/** One bullet line -> { name, tags } or null when it does not parse. */
function parseBullet(line) {
  const m = /^- (.+?)(?: — tags: ?(.*?))?(?: · (?:override|default|shortlist|pattern): .*)?$/.exec(line);
  if (!m) return null;
  const name = m[1];
  if (name.includes(SEP) || SOURCES.some((source) => name.includes(` · ${source}:`)) || name.includes(" · override:")) return null;
  return { name, tags: normalizeTags((m[2] ?? "").split(",")) };
}

/** Markdown -> { tags: { id: { rel: [tags] } }, problems: [{ line, text }] }; every listed file appears (possibly with no tags). */
export function parseIndex(markdown) {
  const tags = {};
  const problems = [];
  let mode = "none";
  let id = null;
  let folder = null;
  const lines = String(markdown).split("\n");
  lines.forEach((raw, i) => {
    const line = raw.replace(/\s+$/, "");
    if (!line.trim()) return;
    if (line.startsWith("### ")) {
      if (mode === "unparsed") return void problems.push({ line: i + 1, text: line });
      folder = line.slice(4).trim();
      if (mode === "missing") id = folder;
      return;
    }
    if (line.startsWith("## ")) {
      const h = line.slice(3).trim();
      folder = null;
      if (h === UNPARSED) mode = "unparsed";
      else if (h === MISSING) {
        mode = "missing";
        id = null;
      } else {
        mode = "module";
        id = h;
      }
      return;
    }
    if (line.startsWith("# ")) return;
    if (!line.startsWith("- ")) return; // prose / blank decoration
    if (mode === "unparsed") return void problems.push({ line: i + 1, text: line });
    const b = parseBullet(line);
    const placed = mode === "missing" ? id : mode === "module" && folder !== null ? id : null;
    if (!b || placed === null) return void problems.push({ line: i + 1, text: line });
    const rel = mode === "missing" || folder === "." ? b.name : `${folder}/${b.name}`;
    (tags[placed] ??= {})[rel] = b.tags;
  });
  return { tags, problems };
}

function clean(tags) {
  const out = {};
  for (const [id, files] of Object.entries(tags ?? {})) {
    for (const [rel, list] of Object.entries(files ?? {})) {
      const t = normalizeTags(list);
      if (t.length) (out[id] ??= {})[rel] = t;
    }
  }
  return out;
}

/**
 * JSON tags overlaid with the markdown's per-file tags. Markdown wins for a
 * file it lists (an empty list clears), unless `baseTags` (what the tool
 * last wrote) is given and the markdown's tags still equal it: then the
 * markdown was not edited for that file and the JSON stands.
 */
export function mergeTags(jsonTags, markdownTags, baseTags) {
  const merged = {};
  for (const [id, files] of Object.entries(jsonTags ?? {})) merged[id] = { ...files };
  for (const [id, files] of Object.entries(markdownTags ?? {})) {
    for (const [rel, list] of Object.entries(files)) {
      if (baseTags) {
        const base = normalizeTags(baseTags[id]?.[rel]);
        const md = normalizeTags(list);
        if (base.length === md.length && base.every((t, i) => t === md[i])) continue;
      }
      (merged[id] ??= {})[rel] = list;
    }
  }
  return clean(merged);
}

/** Splits tags by whether the file is on disk; `onDisk` holds `<module id>/<relative path>` keys. */
export function splitMissing(tags, onDisk) {
  const present = {};
  const missing = {};
  for (const [id, files] of Object.entries(tags ?? {})) {
    for (const [rel, list] of Object.entries(files)) {
      ((onDisk.has(`${id}/${rel}`) ? present : missing)[id] ??= {})[rel] = list;
    }
  }
  return { present, missing };
}
