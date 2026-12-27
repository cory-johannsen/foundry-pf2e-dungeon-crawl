/**
 * #3317: the damage types an actor took in the last minute (Null Field: "Choose one type of energy damage you have taken within the
 * last minute"). A pure leaf (no imports, no `game` read): the caller passes the world time in seconds (`game.time.worldTime`), so
 * combat and out-of-combat time agree.
 *
 * Flag `flags.pf2e-dungeon-crawl.damageTypesTaken`: an array of `{ type, at }`, one entry per damage type of a roll whose applied amount
 * was above 0, pruned of entries older than WINDOW_SECONDS on every write. The #2833 record (`tookDamage`) is separate and untouched.
 * The wrapper (reaction-intercept.mjs) calls `recordAppliedDamage` with the actor's hit points (plus temporary) from before the
 * original `applyDamage`; the applied amount is the drop in that total, so damage fully absorbed by resistance or immunity records
 * nothing, a hit that only lowers temporary hit points counts (as in #2833), and healing records nothing.
 *
 * Named limits: damage taken before the module loaded, damage applied from a client that does not run the wrapper (it is installed
 * on the GM client), a direct HP edit with no roll, and a plain-number damage (no instances, so no types).
 */

const MODULE_ID = "pf2e-dungeon-crawl";
export const DAMAGE_TYPES_TAKEN_FLAG = "damageTypesTaken";
/** The window, in world-time seconds. */
export const WINDOW_SECONDS = 60;
/** The eight energy types of Null Field's effect (pf2e 8.7.2 `effect-null-field` ChoiceSet), in the pack's order. */
export const NULL_FIELD_TYPES = Object.freeze(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"]);

const isEntry = (e) => e !== null && typeof e === "object" && typeof e.type === "string" && Number.isFinite(e.at);

/** The stored entries (live getFlag, else the stored flags object); `[]` for anything that is not an array of entries. */
function entriesOf(actor) {
  try {
    const live = typeof actor?.getFlag === "function" ? actor.getFlag(MODULE_ID, DAMAGE_TYPES_TAKEN_FLAG) : undefined;
    const stored = live ?? actor?.flags?.[MODULE_ID]?.[DAMAGE_TYPES_TAKEN_FLAG];
    return Array.isArray(stored) ? stored.filter(isEntry) : [];
  } catch {
    return [];
  }
}

/** Hit points plus temporary hit points, or null when the actor has no readable pool. */
export function hpTotal(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || !Number.isFinite(hp.value)) return null;
  return hp.value + (Number.isFinite(hp.temp) ? hp.temp : 0);
}

/** Appends one `{ type, at }` per type at `now` and drops entries older than the window. Never throws. */
export async function recordDamageTypes(actor, types, now) {
  try {
    if (typeof actor?.setFlag !== "function" || !Array.isArray(types) || !Number.isFinite(now)) return;
    const named = types.filter((t) => typeof t === "string" && t !== "");
    if (!named.length) return;
    const kept = entriesOf(actor).filter((e) => now - e.at <= WINDOW_SECONDS);
    await actor.setFlag(MODULE_ID, DAMAGE_TYPES_TAKEN_FLAG, [...kept, ...named.map((type) => ({ type, at: now }))]);
  } catch (err) {
    console.error(`${MODULE_ID} | #3317: recording damage types failed:`, err?.message ?? err);
  }
}

/** The energy types (NULL_FIELD_TYPES order) taken within `windowSeconds` of `now`; physical damage never qualifies. */
export function energyTypesTakenWithin(actor, now, windowSeconds = WINDOW_SECONDS) {
  if (!Number.isFinite(now)) return [];
  const live = new Set(entriesOf(actor).filter((e) => now - e.at <= windowSeconds && e.at <= now + 1).map((e) => e.type));
  return NULL_FIELD_TYPES.filter((t) => live.has(t));
}

/** The wrapper's post-apply step: records the roll's damage types when the actor's hit-point total dropped from `before`. */
export async function recordAppliedDamage(actor, damage, before, now) {
  try {
    const after = hpTotal(actor);
    if (before === null || after === null || !(before - after > 0)) return;
    const types = (damage?.instances ?? []).map((i) => i?.type).filter(Boolean);
    await recordDamageTypes(actor, [...new Set(types)], now);
  } catch (err) {
    console.error(`${MODULE_ID} | #3317: recording applied damage failed:`, err?.message ?? err);
  }
}
