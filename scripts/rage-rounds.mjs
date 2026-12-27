/**
 * #3318: the rounds left in a creature's Rage, read from the live Rage effect (no tracking).
 *
 * Live shape: the Rage effect is an item in `actor.itemTypes.effect` with slug `effect-rage` (pf2e names the applied copy
 * from the pack name) and `remainingDuration` = `{ expired, remaining }`, `remaining` in seconds (Infinity when unlimited).
 * A round is 6 seconds, counting the current round (the specifier's call, flagged for the owner), so the value is
 * `clamp(ceil(remaining / 6), 1, 10)`: Furious Finish's bonus is "the number of rounds remaining in your Rage (maximum 10)".
 * An actor with no Rage effect, nothing left, or an unlimited or unreadable duration gives `null`: not a number to guess.
 */

export const RAGE_EFFECT_SLUG = "effect-rage";
export const RAGE_ROUND_SECONDS = 6;
export const RAGE_BONUS_MAX = 10;

const slugOf = (e) => e?.slug ?? e?.system?.slug ?? null;

/** The actor's Rage effect item, or null. */
export function rageEffectOf(actor) {
  const effects = actor?.itemTypes?.effect;
  if (!effects) return null;
  return Array.from(effects).find((e) => slugOf(e) === RAGE_EFFECT_SLUG) ?? null;
}

/** Rounds left in Rage (1..10), or null when there is no readable, running Rage. Never throws. */
export function rageRoundsRemaining(actor) {
  try {
    const effect = rageEffectOf(actor);
    const left = effect?.remainingDuration;
    if (!left || left.expired === true) return null;
    const seconds = left.remaining;
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.min(RAGE_BONUS_MAX, Math.max(1, Math.ceil(seconds / RAGE_ROUND_SECONDS)));
  } catch {
    return null;
  }
}
