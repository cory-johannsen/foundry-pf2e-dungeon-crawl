/**
 * #3682: "is this creature immune to what a hazard's ability carries?" Pure leaf; imports no combat module (#2388).
 *
 * `immuneBy` (a reviewed array of immunity types on a reaction row or a routine save step) names the types that remove a creature from the
 * hazard (Dance of Death's Prelude: auditory; its routine: auditory and mental). RAW (Player Core, Immunity): a creature immune to effects
 * with a trait is unaffected by effects with it; an immunity's exceptions bring back the sources they name.
 *
 * Read the way blood-target.mjs and effect-trait-immunity.mjs read a row (their `rowImmune`, plain branch): a row's `type` and `exceptions`.
 * A LIVE pf2e Immunity object is projected to `{ type, exceptions }`; its own `test()` is NOT used: for `auditory` the system's describe()
 * falls to `unhandled:auditory` (never true), and actor.isImmuneTo("auditory") / ("mental") were false live for rows present in the array
 * (#3682 probe), so the system's predicate cannot answer for a hazard's action. An exception naming one of the hazard's traits (or the
 * type) cancels that row for this hazard.
 *
 * Direction when something cannot be read: NOT immune (the creature stays in the hostile hazard), reported through `onUnreadable`, unlike
 * effect-trait-immunity.mjs, which fails closed toward immune for buffs. A missing list is "no immunities" (not unreadable).
 */
import { rowImmune } from "./effect-trait-immunity.mjs";

const typeOf = (x) => (typeof x === "string" ? x : x?.type);

/** The reviewed `immuneBy` value's problems: a non-empty array of non-empty strings (the caller skips an absent field). */
export function immuneByProblems(value) {
  if (!Array.isArray(value) || value.length === 0) return ["immuneBy must be a non-empty array of immunity types"];
  return value.every((t) => typeof t === "string" && t.trim().length > 0) ? [] : ["immuneBy must contain only non-empty strings"];
}

/** The roll options a hazard's ability with these traits carries on its save: each trait and item:trait:<trait> (what rollNpcAbilitySave passes). */
export function preludeRollOptions(item) {
  const list = item?.system?.traits?.value;
  const traits = Array.isArray(list) ? list : list instanceof Set ? [...list] : [];
  return [...new Set(traits.filter((t) => typeof t === "string" && t).flatMap((t) => [t, `item:trait:${t}`]))];
}

/** One row as `{ type, exceptions }`, or null when it (or one of its exceptions: a string or `{ type }`) cannot be read. */
function readRow(row) {
  if (!row || typeof row !== "object" || typeof row.type !== "string") return null;
  const raw = row.exceptions ?? [];
  if (!Array.isArray(raw) || raw.some((e) => typeof typeOf(e) !== "string")) return null;
  return { type: row.type, exceptions: raw };
}

/**
 * The first of `types` (in that order) the creature is immune to for a source carrying `traits`, or null. `onUnreadable(reason)` is called
 * once when the list or a row of a wanted type cannot be read (that row never makes the creature immune). Never throws.
 */
export function immuneToAny(actor, types, { traits = [], onUnreadable } = {}) {
  const wanted = (Array.isArray(types) ? types : []).filter((t) => typeof t === "string" && t);
  if (!wanted.length) return null;
  let reported = false;
  const unreadable = (reason) => { if (!reported) { reported = true; try { onUnreadable?.(reason); } catch { /* a reporter never breaks the read */ } } return null; };
  try {
    const list = actor?.attributes?.immunities ?? actor?.system?.attributes?.immunities;
    if (list === undefined || list === null) return null;
    if (!Array.isArray(list)) return unreadable("immunities is not a list");
    const rows = [];
    for (const row of list) {
      if (typeof row?.type === "string" && !wanted.includes(row.type)) continue; // another type: not this field's business
      const read = readRow(row);
      if (!read) { unreadable("an immunity row cannot be read"); continue; }
      rows.push(read);
    }
    const all = [...new Set([...traits.filter((t) => typeof t === "string"), ...wanted])];
    for (const type of wanted) if (rows.some((r) => rowImmune(r, [type], new Set(), all) === true)) return type;
    return null;
  } catch {
    return unreadable("immunities cannot be read");
  }
}
