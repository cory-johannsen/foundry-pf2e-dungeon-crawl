// #2474: owner-editable sound tags (the world setting `soundTags`). Pure and
// read-only: a tag only ADDS a candidate to a slot's list in the sound preview;
// nothing here writes soundOverrides or touches SLOT_DEFAULTS / the name
// patterns. The setting holds the sound-tags.json shape
// { version: 1, packs: { "<module id>": { "<path in the module>": ["tag", ...] } } },
// which Foundry returns as a plain Object (never a Map).
import { isAllowedSoundPath } from "./sound-slots.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const SOUND_TAGS_SETTING = "soundTags";

const isPlain = (v) => v !== null && typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v));

const cleanTags = (list) => [...new Set(list.filter((t) => typeof t === "string").map((t) => t.trim()).filter(Boolean))].sort();

/**
 * Raw setting / file value -> { tags: { id: { path: [tag] } }, problems, fatal? }.
 * Malformed entries are dropped with a problem line and the rest kept; a
 * structurally wrong value (not an object, wrong version, bad `packs`) gives
 * no tags and `fatal: true`. null / undefined / {} is simply "no tags".
 */
export function validateTags(raw) {
  const tags = {};
  const problems = [];
  const fatal = (msg) => ({ tags: {}, problems: [...problems, msg], fatal: true });
  if (raw == null) return { tags, problems };
  if (!isPlain(raw)) return fatal("soundTags is not an object; ignored");
  if (raw.version !== undefined && raw.version !== 1) return fatal(`soundTags version ${JSON.stringify(raw.version)} is not supported; ignored`);
  if (raw.packs === undefined) return { tags, problems };
  if (!isPlain(raw.packs)) return fatal("soundTags.packs is not an object; ignored");
  for (const [id, files] of Object.entries(raw.packs)) {
    if (!isPlain(files)) {
      problems.push(`soundTags: module "${id}" is not an object; ignored`);
      continue;
    }
    for (const [rel, list] of Object.entries(files)) {
      if (!Array.isArray(list)) {
        problems.push(`soundTags: "${id}/${rel}" tags are not a list; ignored`);
        continue;
      }
      const t = cleanTags(list);
      if (t.length) (tags[id] ??= {})[rel] = t;
    }
  }
  return { tags, problems };
}

/** The validated tags from the world setting; `{}` when unset, malformed or unreadable. */
export function getSoundTags() {
  try {
    return validateTags(game.settings.get(MODULE_ID, SOUND_TAGS_SETTING)).tags;
  } catch {
    return {};
  }
}

function decode(p) {
  try {
    return decodeURIComponent(p);
  } catch {
    return null;
  }
}

/** Tags of a game path (`modules/<id>/<path>`); the path may be percent-encoded (browse results are), the comparison is on the decoded path. */
export function tagsOfPath(tags, gamePath) {
  if (typeof gamePath !== "string") return [];
  const d = decode(gamePath);
  if (d === null) return [];
  const m = /^modules\/([^/]+)\/(.+)$/.exec(d);
  return m ? (tags?.[m[1]]?.[m[2]] ?? []) : [];
}

/** Decoded game paths tagged with `slotKey`, allowed sound paths only (`allowed` is a test seam). */
export function taggedFilesForSlot(tags, slotKey, allowed = isAllowedSoundPath) {
  const out = [];
  for (const [id, files] of Object.entries(tags ?? {})) {
    for (const [rel, list] of Object.entries(files)) {
      if (!list.includes(slotKey)) continue;
      const p = `modules/${id}/${rel}`;
      if (allowed(p) && !out.includes(p)) out.push(p);
    }
  }
  return out;
}
