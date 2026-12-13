/**
 * #1935: the two small per-creature records the scene-gated heals keep as actor flags (actor and clock injected,
 * so the file imports no Foundry code):
 *  - `healLockouts`: `{ "<ability slug>": <worldTime expiry> }`, the 24-hour "can't use it again" of Absorb the
 *    Bloom. Not tied to a combat, so it survives combat deletion and a world reload. Ignored once past; an
 *    unreadable record counts as not locked.
 *  - `healCounters`: `{ "<key>": [<expiry>, ...] }` (#2151), the drainberry bush's berry clusters, each a world-time
 *    expiry (a cluster lasts a day). Rolled once from the creature's own source item (only trusted while that item still
 *    hashes to the table's pin); every read ignores expired entries; a use removes the soonest-expiring one. An old
 *    integer counter (#1935) reads as that many clusters and is rewritten as expiries at the first async read. An
 *    unreadable counter reads as zero.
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

export const BERRY_LIFETIME_SECONDS = 86400;
const lifetimeOf = (spec) => (Number.isInteger(spec?.lifetimeSeconds) && spec.lifetimeSeconds > 0 ? spec.lifetimeSeconds : BERRY_LIFETIME_SECONDS);
const nowOf = () => globalThis.game?.time?.worldTime ?? 0;

/** The finite entries of `value` (an Array of expiry times) that are still above `now`, soonest first. Anything else is []. */
export function liveClusters(value, now) {
  if (!Array.isArray(value)) return [];
  return value.filter((n) => typeof n === "number" && Number.isFinite(n) && n > now).sort((a, b) => a - b);
}

/** The raw stored value for `key`: `{ ok, absent, value }` (absent: never stored; not ok: unreadable or not an object). */
function rawCounter(actor, key) {
  const { ok, value } = readFlag(actor, COUNTER_FLAG);
  if (!ok) return { ok: false };
  if (value === undefined || value === null) return { ok: true, absent: true };
  if (!isObj(value)) return { ok: false };
  if (!(key in value)) return { ok: true, absent: true };
  return { ok: true, absent: false, value: value[key] };
}

/** The stored counter: null when none was ever stored for `key`, else the live clusters (an old integer is its own count); 0 when what is stored (or its read) is unusable. */
export function readCounter(actor, key, now = nowOf()) {
  const raw = rawCounter(actor, key);
  if (!raw.ok) return 0;
  if (raw.absent) return null;
  if (Array.isArray(raw.value)) return liveClusters(raw.value, now).length;
  return Number.isInteger(raw.value) && raw.value >= 0 ? raw.value : 0;
}

/**
 * The counter for `spec` ({ key, rollFormula, sourceItem: { descriptionHash } }): the stored count when there is one,
 * else the formula rolled via `roll(formula)` (async, an integer), but only while `itemText` (the creature's own source
 * item) still hashes to the pin; otherwise 0 and nothing rolled. Returns `{ value, rolled }`.
 */
export async function counterAfterRoll(actor, spec, { roll, itemText, now = nowOf() } = {}) {
  const stored = readCounter(actor, spec.key, now);
  if (stored !== null) return { value: stored, rolled: false };
  if (itemText === undefined || itemText === null || descriptionHash(itemText) !== spec.sourceItem.descriptionHash) return { value: 0, rolled: false };
  try {
    const n = await roll(spec.rollFormula);
    return Number.isInteger(n) && n >= 0 ? { value: n, rolled: true } : { value: 0, rolled: false };
  } catch {
    return { value: 0, rolled: false };
  }
}

/** Replaces the stored cluster list for `key`. */
const writeClusters = (actor, key, list) => actor.setFlag(MODULE_ID, COUNTER_FLAG, { [key]: list });

/**
 * The live cluster count, rolled and stored the first time, and an old integer rewritten once as expiries (`now` plus
 * the lifetime, so a later read never renews it). A failed write is logged (the count is still returned).
 */
export async function ensureCounter(actor, spec, deps) {
  const now = deps?.now ?? nowOf();
  const raw = rawCounter(actor, spec.key);
  if (raw.ok && !raw.absent && Number.isInteger(raw.value) && raw.value >= 0) {
    try {
      await writeClusters(actor, spec.key, Array(raw.value).fill(now + lifetimeOf(spec)));
    } catch (err) {
      console.error(`${MODULE_ID} | #2151: migrating the ${spec.key} counter failed:`, err?.message ?? err);
    }
    return raw.value;
  }
  const { value, rolled } = await counterAfterRoll(actor, spec, { ...deps, now });
  if (rolled) {
    try {
      await writeClusters(actor, spec.key, Array(value).fill(now + lifetimeOf(spec)));
    } catch (err) {
      console.error(`${MODULE_ID} | #1935: storing the ${spec.key} counter failed:`, err?.message ?? err);
    }
  }
  return value;
}

/**
 * Uses the live cluster that expires soonest and rewrites the list without it and without the expired ones (an old
 * integer counts as clusters expiring a day on). True once written; false with none live (nothing changes) or when the
 * write fails (logged).
 */
export async function spendCounter(actor, key, now = nowOf(), spec = null) {
  try {
    const raw = rawCounter(actor, key);
    const stored = raw.ok && !raw.absent ? raw.value : undefined;
    const live = Array.isArray(stored) ? liveClusters(stored, now)
      : Number.isInteger(stored) && stored > 0 ? Array(stored).fill(now + lifetimeOf(spec)) : [];
    if (!live.length) return false;
    await writeClusters(actor, key, live.slice(1));
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1935: spending a ${key} use failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Grows `count` clusters, each expiring a day after `now` (Drain Blood, #2369, calls this once per damaged creature):
 * the bush's initial 1d6+3 are rolled first if it was never read, expired clusters are dropped. Resolves the number added;
 * 0 for a count that is not an integer of at least 1 or when a write fails (logged). Never throws.
 */
export async function growBerries(actor, count, { spec, roll, itemText, now = nowOf() } = {}) {
  if (!Number.isInteger(count) || count < 1) return 0;
  try {
    await ensureCounter(actor, spec, { roll, itemText, now });
    const raw = rawCounter(actor, spec.key);
    const current = raw.ok && !raw.absent ? liveClusters(raw.value, now) : [];
    await writeClusters(actor, spec.key, [...current, ...Array(count).fill(now + lifetimeOf(spec))]);
    return count;
  } catch (err) {
    console.error(`${MODULE_ID} | #2151: growing ${spec?.key} clusters failed:`, err?.message ?? err);
    return 0;
  }
}
