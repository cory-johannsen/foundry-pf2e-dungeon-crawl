// #2774/#3920: the marks the sound index and the Sound Preview library derive for a file from what the module already configures, never from the owner's tags.
// Pure. The tables are the module's own (sound-slots.mjs: SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches); nothing is copied.
// Licence: no pack file name appears here; the marks are computed from the names found on disk (the tool) or in the game (the window).
import { SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches } from "./sound-slots.mjs";

const BUNDLE_PREFIX = "modules/gAudioBundle-";
const decodeName = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const REAL_TABLES = { defaults: SLOT_DEFAULTS, shortlist: SHORTLIST, matches: shortlistFileMatches, offered: () => true };

/** #3922: `slot (layer N)` for each saved layer (`{ slot: [{ pool }] }`) whose pool holds `gamePath`, sorted. */
function layerMarks(gamePath, layers) {
  const out = [];
  for (const [slot, list] of Object.entries(layers ?? {})) {
    (Array.isArray(list) ? list : []).forEach((layer, i) => {
      if ((layer?.pool ?? []).includes(gamePath)) out.push(`${slot} (layer ${i + 1})`);
    });
  }
  return out.sort(cmp);
}

/**
 * `gamePath` (`modules/<id>/<relative path>`) -> `{ default, shortlist, pattern, replaced }`, each a sorted list of slot keys:
 * `default` the file is in the slot's default pool; `shortlist` the preview picker offers it for the slot from one of its shortlisted folders (PSFX-style, no name
 * filter; `tables.offered`); `pattern` it is under a bundle folder and its name fits the slot's pattern (the module's own `shortlistFileMatches`, which also
 * drops whoosh-family names from hit slots); `replaced` the slots among those whose pool the owner's `overrides` replace; `mapped` (#4172) `{ slot: [path] }` adds a supported module's mapped sounds to the default marks; `layers` (#3922) the `slot (layer N)` entries of the owner's saved layers holding the file.
 */
export function derivedMarks(gamePath, { overrides = {}, layers = {}, tables = REAL_TABLES, mapped = {} } = {}) {
  const out = { default: [], shortlist: [], pattern: [], replaced: [], layers: layerMarks(gamePath, layers) };
  for (const [slot, pool] of Object.entries(tables.defaults ?? {})) if ((pool ?? []).includes(gamePath)) out.default.push(slot);
  // #4172: a supported module's mapped sounds (`{ slot: [path] }`, from sound-pack-maps.mjs; the caller passes them, this stays pure) are default-pool members; a name may be percent-encoded.
  for (const [slot, pool] of Object.entries(mapped ?? {})) if (!out.default.includes(slot) && (pool ?? []).some((p) => decodeName(p) === gamePath)) out.default.push(slot);
  for (const [slot, folders] of Object.entries(tables.shortlist ?? {})) {
    if (!(folders ?? []).some((f) => gamePath.startsWith(`${f}/`) && tables.offered(f, gamePath)) || !tables.matches(slot, gamePath)) continue;
    (gamePath.startsWith(BUNDLE_PREFIX) ? out.pattern : out.shortlist).push(slot);
  }
  const replaced = (slot) => Array.isArray(overrides?.[slot]) && overrides[slot].length > 0;
  for (const key of ["default", "shortlist", "pattern"]) out[key].sort(cmp);
  out.replaced = [...new Set([...out.default, ...out.shortlist, ...out.pattern].filter(replaced))].sort(cmp);
  return out;
}
