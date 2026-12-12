/**
 * #1935: the two small per-creature records the scene-gated heals keep as actor flags (actor and clock injected,
 * so the file imports no Foundry code):
 *  - `healLockouts`: `{ "<ability slug>": <worldTime expiry> }`, the 24-hour "can't use it again" of Absorb the
 *    Bloom. Not tied to a combat, so it survives combat deletion and a world reload. Ignored once past; an
 *    unreadable record counts as not locked.
 *  - `healCounters`: `{ "<key>": <integer> }`, the drainberry bush's clusters. Rolled once from the creature's own
 *    source item (only trusted while that item still hashes to the table's pin), one fewer per use; an unreadable
 *    counter reads as zero.
 * Keys are kebab-case, never dotted: setFlag expands dotted keys into nested objects (#1817), and pruning a merged
 * flag needs `-=key` markers.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const LOCKOUT_FLAG = "healLockouts";
export const COUNTER_FLAG = "healCounters";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The ability slug a table entry's records are keyed by: the part after `own-state|`. */
export function entrySlug(entry) {
  return String(entry?.key ?? "").split("|")[1] ?? "";
}

/** The flag value, `undefined` when absent, or `{ unreadable: true }`-style sentinel via the second result. */
function readFlag(actor, flag) {
  try {
    return { ok: true, value: actor?.getFlag?.(MODULE_ID, flag) };
  } catch {
    return { ok: false, value: undefined };
  }
}

/** True while the creature's record for `slug` expires after `now` (world seconds). */
export function lockedOut(actor, slug, now) {
  const { ok, value } = readFlag(actor, LOCKOUT_FLAG);
  if (!ok || !isObj(value)) return false;
  const expiry = value[slug];
  return typeof expiry === "number" && Number.isFinite(expiry) && expiry > now;
}

/**
 * The `setFlag` patch that records `slug` expiring at `expiry`: the new key plus a `-=key` marker for every
 * expired key still in `record`. Never mutates `record`.
 */
export function withLockout(record, slug, expiry, now) {
  const patch = {};
  if (isObj(record)) {
    for (const [k, v] of Object.entries(record)) {
      if (k !== slug && !(typeof v === "number" && v > now)) patch[`-=${k}`] = null;
    }
  }
  patch[slug] = expiry;
  return patch;
}

/** Writes the lockout (`seconds` from `now`). A failed write is logged and returns false; it never throws. */
export async function recordLockout(actor, slug, seconds, now) {
  try {
    const { value } = readFlag(actor, LOCKOUT_FLAG);
    await actor.setFlag(MODULE_ID, LOCKOUT_FLAG, withLockout(value, slug, now + seconds, now));
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1935: recording the ${slug} lockout failed:`, err?.message ?? err);
    return false;
  }
}

/** The stored counter: null when none was ever stored for `key`, 0 when what is stored (or its read) is unusable. */
export function readCounter(actor, key) {
  const { ok, value } = readFlag(actor, COUNTER_FLAG);
  if (!ok) return 0;
  if (value === undefined || value === null) return null;
  if (!isObj(value)) return 0;
  if (!(key in value)) return null;
  const n = value[key];
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

export const spendOne = (value) => Math.max(0, (Number.isInteger(value) ? value : 0) - 1);

/**
 * The counter for `spec` ({ key, rollFormula, sourceItem: { descriptionHash } }): the stored value when there is
 * one, else the formula rolled via `roll(formula)` (async, an integer), but only while `itemText` (the creature's
 * own source item) still hashes to the pin; otherwise 0 and nothing rolled. Returns `{ value, rolled }`.
 */
export async function counterAfterRoll(actor, spec, { roll, itemText } = {}) {
  const stored = readCounter(actor, spec.key);
  if (stored !== null) return { value: stored, rolled: false };
  if (itemText === undefined || itemText === null || descriptionHash(itemText) !== spec.sourceItem.descriptionHash) return { value: 0, rolled: false };
  try {
    const n = await roll(spec.rollFormula);
    return Number.isInteger(n) && n >= 0 ? { value: n, rolled: true } : { value: 0, rolled: false };
  } catch {
    return { value: 0, rolled: false };
  }
}

/** The counter, rolled and stored the first time. A failed write is logged (the value is still returned). */
export async function ensureCounter(actor, spec, deps) {
  const { value, rolled } = await counterAfterRoll(actor, spec, deps);
  if (rolled) {
    try {
      await actor.setFlag(MODULE_ID, COUNTER_FLAG, { [spec.key]: value });
    } catch (err) {
      console.error(`${MODULE_ID} | #1935: storing the ${spec.key} counter failed:`, err?.message ?? err);
    }
  }
  return value;
}

/** Stores one fewer. A failed write is logged and returns false. */
export async function spendCounter(actor, key) {
  try {
    const current = readCounter(actor, key) ?? 0;
    await actor.setFlag(MODULE_ID, COUNTER_FLAG, { [key]: spendOne(current) });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1935: spending a ${key} use failed:`, err?.message ?? err);
    return false;
  }
}
