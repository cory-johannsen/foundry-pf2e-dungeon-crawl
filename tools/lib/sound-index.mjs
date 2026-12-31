// #2474: sound index library. Pure functions (no fs): tags file shape, the
// markdown view, merge of hand edits, warnings. The CLI is tools/sound-index.mjs.
// Licence: nothing here names a pack file; the index it renders lives only in
// the gitignored local/sound-index/.

import { SLOT_DEFAULTS } from "../../scripts/sound-slots.mjs";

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

function bullet(name, fileTags, slots, derived, proposed) {
  // #2784: the tags slot is always written, empty when the file has no tags, so the owner sees where to type.
  let line = `- ${name}${SEP}tags: ${(fileTags ?? []).join(", ")}`;
  // #3922: a layered use reads `slot (layer N)` inside the override mark.
  const overrideList = [...(slots ?? []), ...(derived?.layers ?? [])];
  if (overrideList.length) line += ` · override: ${overrideList.join(", ")}`;
  for (const source of SOURCES) {
    const list = derived?.[source] ?? [];
    if (list.length) line += ` · ${source}: ${list.map((slot) => (derived.replaced?.includes(slot) ? `${slot} (replaced)` : slot)).join(", ")}`;
  }
  // #4403: the proposer's slots for this file, a derived mark like the rest (never read back as tags; `--accept` is the only way they become tags).
  if (proposed?.length) line += ` · proposed: ${proposed.join(", ")}`;
  return line;
}

const EXAMPLE = "- example-file-01.ogg — tags: strikeMissSlashing";

const HEAD_TOP = [
  "# Sound index",
  "",
  "Type your tags after `— tags:` on each file's line (comma separated); the empty `— tags: ` after every file is where to type. The tool reads them back on the next run. For example:",
  "",
  EXAMPLE,
  "",
  "The dash before `tags:` must be the long dash `—` (not a hyphen `-` or `–`): copy it from an entry. A tag never contains a colon. A line the tool cannot read is kept under `## Unparsed lines` with a hint; fix it and move it back.",
  "",
];

const HEAD_MARKS = [
  "The marks after a file (`· override:`, `· default:`, `· shortlist:`, `· pattern:`, `· proposed:`) show what is already configured. They are derived on every run and never read back, so edit only the tags:",
  "`override`: the file is in your saved sound pool for that slot. To include your saved overrides, use the preview window's \"Export overrides\" and save the file as `local/sound-index/sound-overrides.json`, then run the tool again.",
  "`default`: the file is in the slot's default pool.",
  "`shortlist`: the sound preview window offers the file for that slot (it is in one of the slot's shortlisted folders: files directly in the folder, or, while it holds none, in its sub-folders). In game only a slot's saved override pool, then its default pool, is played; the shortlist is only what you can audition.",
  "`pattern`: as `shortlist`, for a bundle folder whose file name fits the slot's name pattern.",
  "`proposed`: the proposer (`npm run sounds:propose`) suggests the slot for the file by its folder. It becomes a tag only when you type it, or accept it with `--accept`.",
  "`(replaced)`: you saved an override for that slot, so its pool is yours; the mark shows what the module would otherwise offer.",
  "",
];

/**
 * #2788: one short meaning per key-prefix group (the module has no per-slot descriptions). The keys themselves are
 * never listed here: they come from the slot table at generation time. A prefix missing from this table still
 * appears, under OTHER_GROUP.
 */
const GROUP_MEANINGS = {
  strike: "Weapon strikes (hit by weapon kind, miss, critical, blocked, sneak attack)",
  spell: "Spells (hit and miss, by damage type)",
  heal: "Healing",
  creature: "Creature events",
  door: "Doors",
  trap: "Traps",
  reaction: "Reactions",
  cast: "Spell cast cards (a spell that rolls nothing, by category; an empty pool plays the spell-hit sound)",
  "condition.": "Conditions gained (one per condition)",
};
const OTHER_GROUP = "Other slots";

/**
 * Group prefix of a slot key: `condition.` for a dotted key (the part up to and including the first '.'), else the
 * leading lower-case word up to the first camelCase boundary (strikeHitSlashing -> strike, doorOpen -> door, heal -> heal).
 */
export function slotPrefix(key) {
  const dot = key.indexOf(".");
  if (dot > 0) return key.slice(0, dot + 1);
  return /^[^A-Z]*/.exec(key)[0] || key;
}

/** Slot keys -> [{ meaning, keys }] in first-seen order; unknown prefixes are merged into OTHER_GROUP, never dropped. */
export function groupSlotKeys(slotKeys) {
  const groups = new Map();
  const other = [];
  for (const key of slotKeys) {
    const prefix = slotPrefix(key);
    if (!(prefix in GROUP_MEANINGS)) {
      other.push(key);
      continue;
    }
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(key);
  }
  const out = [...groups].map(([prefix, keys]) => ({ meaning: GROUP_MEANINGS[prefix], keys }));
  if (other.length) out.push({ meaning: OTHER_GROUP, keys: other });
  return out;
}

/** Header lines. None starts with `- ` except the worked example, so the parser reads the rest as prose. */
export function renderHeader(slotKeys = Object.keys(SLOT_DEFAULTS)) {
  return [
    ...HEAD_TOP,
    "The slot tags, by group (every valid slot key):",
    ...groupSlotKeys(slotKeys).map((g) => `**${g.meaning}**: ${g.keys.join(", ")}`),
    "Any other word is a free tag: it is allowed and matches no slot.",
    "",
    ...HEAD_MARKS,
  ];
}

/**
 * Markdown view. `packs` { id: { folder: [file names] } }; `tags`, `missing`
 * { id: { "<relative path>": [tags] } }; `overrides` { slot: [game paths] };
 * `unparsed` raw lines kept from a previous parse.
 */
export function renderIndex({ packs = {}, tags = {}, overrides = {}, missing = {}, unparsed = [], derive = null, proposals = {}, slotKeys = Object.keys(SLOT_DEFAULTS) }) {
  const marks = overrideMarks(overrides);
  const out = [...renderHeader(slotKeys)];
  for (const [id, folders] of Object.entries(packs)) {
    out.push(`## ${id}`, "");
    for (const folder of Object.keys(folders).sort(cmp)) {
      out.push(`### ${folder}`, "");
      for (const file of [...folders[folder]].sort(cmp)) {
        const rel = folder === "." ? file : `${folder}/${file}`;
        out.push(bullet(file, tags[id]?.[rel], marks.get(`modules/${id}/${rel}`), derive?.(`modules/${id}/${rel}`), proposals?.[id]?.[rel]));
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
    out.push(`## ${UNPARSED}`, "", "Fix these and move them back under their file's folder; they are kept until then.", "");
    // A hint is an indented prose line (never a `- ` bullet), so the next parse ignores it and the line is re-diagnosed: it never accumulates.
    for (const u of unparsed) {
      const { text, hint } = typeof u === "string" ? { text: u, hint: null } : u;
      out.push(text);
      if (hint) out.push(`  ↳ line ${out.length}: ${hint}`);
    }
    out.push("");
  }
  return out.join("\n");
}

/** Typo detectors (#2784), tried in order on a bullet's text; each is a likely mis-typed tags field, never a file name. */
const TYPOS = [
  [/\s—\s*tag\s*:/, "the field is `— tags:` (plural)"],
  [/\s[-–]\s*tags?\s*:/, "use the long dash `—` before `tags:` (not `-` or `–`); copy it from an entry"],
  [/\s—\s*tags?(?![:\w])/, "`tags` needs a colon: `— tags: a, b`"],
  [/\s—?\s*tags:/, "the dash is missing before `tags:`: `- <file> — tags: a, b`"],
];

/** A one-line hint when a bullet's captured file name is really a mis-typed tags field (or has a mark before the tags), else null. */
function diagnoseName(name) {
  for (const [re, hint] of TYPOS) if (re.test(name)) return hint;
  if (SOURCES.some((source) => name.includes(` · ${source}:`)) || name.includes(" · override:") || name.includes(" · proposed:")) return "put your tags before the `·` marks: `- <file> — tags: a, b · mark: ...`";
  if (name.includes(SEP)) return "a file name here contains ` — `; the line should be `- <file> — tags: a, b`";
  return null;
}

/** One bullet line -> { name, tags } or { hint } when it does not parse. */
function parseBullet(line) {
  const m = /^- (.+?)(?: — tags: ?(?!· (?:override|default|shortlist|pattern|proposed): )(.*?))?(?: · (?:override|default|shortlist|pattern|proposed): .*)?$/.exec(line);
  if (!m) return { hint: GENERIC_HINT };
  const typo = diagnoseName(m[1]);
  if (typo) return { hint: typo };
  const list = (m[2] ?? "").split(",");
  // Real tags never contain a colon: one with a colon is a derived mark (`shortlist: x`) pasted into the list.
  if (list.some((t) => t.includes(":"))) return { hint: "a tag contains `:`; marks like `shortlist: x` are derived and never read back: type only plain tags" };
  return { name: m[1], tags: normalizeTags(list) };
}

const GENERIC_HINT = "the line should be `- <file> — tags: a, b`";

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
      if (mode === "unparsed") return void problems.push({ line: i + 1, text: line, hint: null });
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
    if (line === EXAMPLE) return; // the header's worked example, not an entry
    if (mode === "unparsed") return void problems.push({ line: i + 1, text: line, hint: parseBullet(line).hint ?? "fix the line, then move it back under its file's folder" });
    const b = parseBullet(line);
    const placed = mode === "missing" ? id : mode === "module" && folder !== null ? id : null;
    if (b.hint || placed === null) return void problems.push({ line: i + 1, text: line, hint: b.hint ?? "this entry is outside a module's `### folder`; move it under its folder" });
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
