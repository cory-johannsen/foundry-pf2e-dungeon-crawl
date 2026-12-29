/**
 * #3683: the Dance of Death's hour of quiet. The pack's Reset text ("The eerie orchestra spends an hour retuning its phantasmal instruments, after
 * which it is ready to begin its routine again.") is applied lazily: the hazard actor carries the module flag `hazardActiveAt` (the world time of
 * the orchestra's last activity, written when its Prelude fires and each time its routine runs), and the next creature to approach after
 * QUIET_SECONDS of quiet clears the entry's Prelude latches so the Prelude can fire again. No timer runs.
 *
 * Live shapes: the latch is the hazard actor's `hazardReactionLatch` flag, an object { "<entry.key>|approach|<tokenId>": true,
 * "<entry.key>|initiative": true, "<other key>": ... }; the stamp is a number of world seconds (`game.time.worldTime`).
 *
 * Writing the latch back: `setFlag` with an object value is an `update()`, which MERGES into the stored object, so a key left out of the new
 * object would survive. The cleared keys are therefore written as `false` (the latch check reads `latch[key] === value`, so `false` is "not latched"
 * whether the write merges or replaces), and every other key is carried over unchanged. Nothing reads a flag out of an update diff (v14's
 * unsetFlag arrives there as ForcedDeletion) and nothing here uses unsetFlag.
 *
 * A leaf: imports nothing. Every write is guarded: a failed flag write is a console warning, never a throw.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const ACTIVE_FLAG = "hazardActiveAt";
export const QUIET_SECONDS = 3600;
const LATCH_FLAG = "hazardReactionLatch";

const readFlag = (actor, key) => {
  try {
    return typeof actor?.getFlag === "function" ? actor.getFlag(MODULE_ID, key) : actor?.flags?.[MODULE_ID]?.[key];
  } catch {
    return undefined;
  }
};

/** The world time of the orchestra's last activity, or null (no stamp, or not a number). */
export function readActivity(actor) {
  const v = readFlag(actor, ACTIVE_FLAG);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Writes the stamp; false (never a throw) on an unreadable clock or a failed write. */
export async function stampActivity(actor, now) {
  if (typeof now !== "number" || !Number.isFinite(now) || typeof actor?.setFlag !== "function") return false;
  try {
    await actor.setFlag(MODULE_ID, ACTIVE_FLAG, now);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3683: the hazard activity stamp could not be written:`, err?.message ?? err);
    return false;
  }
}

/**
 * Stamps `now` only when there is no stamp yet; an existing stamp is never moved. Every approach latch is recorded through this (including the
 * Deafened and immune ones, which are not activity), so from this version on a latch always has a stamp and "latch with no stamp" means an old world.
 */
export async function stampIfMissing(actor, now) {
  if (readActivity(actor) !== null) return false;
  return await stampActivity(actor, now);
}

/** True once QUIET_SECONDS have passed since `stamp` (a missing stamp counts as ready); an unreadable clock is never "long enough". */
export function quietLongEnough(stamp, now) {
  if (typeof now !== "number" || !Number.isFinite(now)) return false;
  if (typeof stamp !== "number" || !Number.isFinite(stamp)) return true;
  return now - stamp >= QUIET_SECONDS;
}

const isApproachKey = (k, entryKey) => k === `${entryKey}|initiative` || k === `${entryKey}|initiativeNote` || k.startsWith(`${entryKey}|approach|`);

/** A NEW latch object with every `<entryKey>|approach|*` and `<entryKey>|initiative` key set to false and every other key kept as it was. */
export function clearApproachLatches(latch, entryKey) {
  const out = { ...(latch && typeof latch === "object" ? latch : {}) };
  for (const k of Object.keys(out)) if (isApproachKey(k, entryKey)) out[k] = false;
  return out;
}

/**
 * The lazy reset: when the orchestra has been quiet for QUIET_SECONDS (or has latches but no stamp: an old world), clears the entry's approach and
 * initiative latches and stamps `now` (a new run begins). True when it cleared. Nothing is written when there is nothing to clear. Never throws.
 */
export async function resetIfQuiet(actor, entryKey, now, { latchFlag = LATCH_FLAG } = {}) {
  try {
    if (typeof now !== "number" || !Number.isFinite(now)) return false;
    const latch = readFlag(actor, latchFlag);
    const held = latch && typeof latch === "object" && Object.keys(latch).some((k) => isApproachKey(k, entryKey) && latch[k]);
    if (!held || !quietLongEnough(readActivity(actor), now)) return false;
    await actor.setFlag(MODULE_ID, latchFlag, clearApproachLatches(latch, entryKey));
    await stampActivity(actor, now);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3683: the Prelude latch reset failed:`, err?.message ?? err);
    return false;
  }
}
