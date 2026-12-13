// #2774: the marks the sound index derives for a file from what the module already configures, never from the owner's tags.
// Pure. The tables are the module's own (scripts/sound-slots.mjs: SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches); nothing is copied.
// Licence: no pack file name appears here; the marks are computed from the names found on disk and live only in local/sound-index/.
import { SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches } from "../../scripts/sound-slots.mjs";

const BUNDLE_PREFIX = "modules/gAudioBundle-";
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const REAL_TABLES = { defaults: SLOT_DEFAULTS, shortlist: SHORTLIST, matches: shortlistFileMatches };

/**
 * `gamePath` (`modules/<id>/<relative path>`) -> `{ default, shortlist, pattern, replaced }`, each a sorted list of slot keys:
 * `default` the file is in the slot's default pool; `shortlist` it is under one of the slot's shortlisted folders (PSFX-style, no name
 * filter); `pattern` it is under a bundle folder and its name fits the slot's pattern (the module's own `shortlistFileMatches`, which also
 * drops whoosh-family names from hit slots); `replaced` the slots among those whose pool the owner's `overrides` replace.
 */
export function derivedMarks(gamePath, { overrides = {}, tables = REAL_TABLES } = {}) {
  const out = { default: [], shortlist: [], pattern: [], replaced: [] };
  for (const [slot, pool] of Object.entries(tables.defaults ?? {})) if ((pool ?? []).includes(gamePath)) out.default.push(slot);
  for (const [slot, folders] of Object.entries(tables.shortlist ?? {})) {
    if (!(folders ?? []).some((f) => gamePath.startsWith(`${f}/`)) || !tables.matches(slot, gamePath)) continue;
    (gamePath.startsWith(BUNDLE_PREFIX) ? out.pattern : out.shortlist).push(slot);
  }
  const replaced = (slot) => Array.isArray(overrides?.[slot]) && overrides[slot].length > 0;
  for (const key of ["default", "shortlist", "pattern"]) out[key].sort(cmp);
  out.replaced = [...new Set([...out.default, ...out.shortlist, ...out.pattern].filter(replaced))].sort(cmp);
  return out;
}
