/**
 * #1862: pure helpers for a carry-table entry's `dragRider` (Rough Rampage:
 * "each grabbed or restrained creature takes 11d6 bludgeoning damage (basic
 * Fortitude save). On a failure ... Clumsy 2 (Clumsy 3 on a critical failure)
 * until it Escapes"). The damage and the save run in dungeon-combat.mjs; this
 * module only shapes the degree block and does the Clumsy arithmetic.
 */

/** The `{ conditions }` degree block (the shape applyNpcAbilityDegree reads) a save outcome earns. */
export function riderDegreeBlock(rider, outcome) {
  const cond = outcome === "failure" ? rider?.onFailure : outcome === "criticalFailure" ? rider?.onCriticalFailure : null;
  return { conditions: cond ? [{ slug: cond.slug, value: cond.value, durationSeconds: null }] : [] };
}

/** The dice string to roll once for the carried creature. */
export const riderDamageFormula = (rider) => String(rider?.dice ?? "");

/** `actor`'s current value of the valued condition `slug` (0 when it has none). */
export function conditionValueOf(actor, slug) {
  const live = actor?.getCondition?.(slug);
  if (live) return Number(live.value ?? 1) || 0;
  const c = Array.from(actor?.conditions ?? []).find((x) => x?.slug === slug);
  return c ? Number(c.value ?? 1) || 0 : 0;
}

/** `actor`'s current Clumsy value (0 when it has none). */
export const clumsyValueOf = (actor) => conditionValueOf(actor, "clumsy");

/** How much Clumsy to take off: the module-applied amount, capped at what the actor has. */
export const clumsyToRemove = (current, applied) => Math.max(0, Math.min(Number(current) || 0, Number(applied) || 0));
