/**
 * #1117: Mythic Point tracking for AI mythic characters. The counter is the
 * PF2e system's own `actor.system.resources.mythicPoints = { value, max }`
 * (read in pf2e 8.5.0: a CHARACTER has max 3 when the campaign mythic setting
 * is on and it owns a `calling`-category feat, else 0; value defaults to 0).
 * No module-owned counter. Only character actors with `max > 0` are mythic
 * here; an NPC's pool (max 3 from the `mythic` trait) is never spent by this
 * module. Writes go through `actor.update` on the same path the system's own
 * `updateResource("mythic-points", v)` uses, clamped to 0..max.
 */

const PATH = "system.resources.mythicPoints.value";

/** `{ value, max }` for a mythic character (value clamped to 0..max), else null. */
export function mythicPoints(actor) {
  if (actor?.type !== "character") return null;
  const res = actor.system?.resources?.mythicPoints;
  const max = Number(res?.max);
  if (!Number.isFinite(max) || max <= 0) return null;
  const raw = Number(res?.value);
  const value = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), max) : 0;
  return { value, max };
}

/** True for a character actor that has a Mythic Point pool (max > 0). */
export function isMythicCharacter(actor) {
  return mythicPoints(actor) !== null;
}

/** Whether `actor` is a mythic character holding at least `n` (a positive integer) points. */
export function canSpendMythic(actor, n) {
  if (!Number.isInteger(n) || n < 1) return false;
  const pts = mythicPoints(actor);
  return !!pts && pts.value >= n;
}

async function writeValue(actor, { before, after }) {
  if (after === before) return;
  await actor.update({ [PATH]: after });
}

/**
 * Spends `n` points (clamped at 0 -- callers gate with `canSpendMythic`).
 * Resolves `{ before, after }`, or null for a non-mythic actor (no write). A
 * failed write rejects and nothing was spent.
 */
export async function spendMythic(actor, n, { reason = null } = {}) {
  const pts = mythicPoints(actor);
  if (!pts || !Number.isInteger(n) || n < 1) return null;
  const before = pts.value;
  const after = Math.max(0, before - n);
  await writeValue(actor, { before, after });
  void reason;
  return { before, after };
}

/** `useId`s whose point was already returned (in-memory, per session). */
const refunded = new Set();

/** Test seam. */
export function resetMythicRefunds() {
  refunded.clear();
}

/**
 * Gains `n` points (clamped at max). A `useId` already gained once is
 * ignored (`{ before, after, duplicate: true }`, no write) so a refund can
 * never double-credit; the id is recorded only after the write succeeds.
 * Null for a non-mythic actor.
 */
export async function gainMythic(actor, n, { reason = null, useId = null } = {}) {
  const pts = mythicPoints(actor);
  if (!pts || !Number.isInteger(n) || n < 1) return null;
  const key = useId ? `${actor.id ?? ""}:${useId}` : null;
  if (key && refunded.has(key)) return { before: pts.value, after: pts.value, duplicate: true };
  const before = pts.value;
  const after = Math.min(pts.max, before + n);
  await writeValue(actor, { before, after });
  if (key) refunded.add(key);
  void reason;
  return { before, after };
}


// --- Rewrite Fate ------------------------------------------------------------
//
// Rule text (pf2e 8.5.0, actionspf2e `rewrite-fate`, free action, fortune +
// mythic): "Trigger You roll a skill check or saving throw and don't like the
// result. ... You expend a Mythic Point and reroll the check or save with
// mythic proficiency, taking the new result." So the reroll is made WITH mythic
// proficiency (10 + level; 10 under proficiency-without-level -- the figure
// Check.rerollFromMessage uses for its `mythic-points` resource) and the NEW
// result stands (no keep-higher). The module rolls it through the #1035 hold
// (check-roll-intercept.mjs): the first roll is quiet, the second is made after
// the proficiency modifier is raised, and one card posts with the winner -- so
// the caller that reads the returned roll (module saves) sees the final degree.
// NEEDS LIVE VERIFICATION: mutating the proficiency Modifier then
// check.calculateTotal() changes the second roll (a reroll skips
// calculateTotal(options), so the edit survives), and which roll options the
// system sets for a damaging save.

const REWRITE_FATE_SLUG = "rewrite-fate";
const REWRITE_FATE_TYPES = new Set(["skill-check", "saving-throw"]);
/** Roll options of a save whose failure hurts (damage, incapacitation, area). */
const SAVE_STAKES_OPTIONS = new Set(["damaging-effect", "incapacitation", "item:trait:incapacitation", "area-effect"]);

const enabledProficiency = (check) =>
  (check?.modifiers ?? []).find((m) => m?.type === "proficiency" && m.enabled !== false && !m.ignored) ?? null;

/**
 * The fields Rewrite Fate reads from a `Check.roll(check, context)` call, the
 * first roll's `outcome` (a degree string) and the CheckModifier. Null when
 * there is no context.
 */
export function rollContextFromCheck(context, check, outcome) {
  if (!context || typeof context !== "object") return null;
  return {
    type: context.type ?? null,
    outcome: outcome ?? null,
    isReroll: context.isReroll === true,
    action: context.action ?? null,
    damaging: context.damaging === true,
    options: context.options ? Array.from(context.options) : [],
    hasProficiency: !!enabledProficiency(check),
  };
}

/** Whether the actor owns the Rewrite Fate ability item. */
export function hasRewriteFate(actor) {
  const owned = [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? []), ...(actor?.items?.contents ?? actor?.items ?? [])];
  return owned.some((i) => i?.slug === REWRITE_FATE_SLUG);
}

/**
 * A mythic character with a point and the ability, rolling a skill check or
 * save that has not been rerolled and carries a proficiency modifier to
 * raise. (A Perception check is not a skill check.)
 */
export function rewriteFateEligible({ actor, rollContext }) {
  if (!rollContext || !REWRITE_FATE_TYPES.has(rollContext.type)) return false;
  if (rollContext.isReroll || !rollContext.hasProficiency) return false;
  return canSpendMythic(actor, 1) && hasRewriteFate(actor);
}

/**
 * Deterministic: a critical failure always; a failure only when it matters --
 * a save against a damaging, area or incapacitating effect, or a skill check
 * made for a deliberate action (`context.action`; the failure wastes it).
 * Never on a success.
 */
export function decideRewriteFate(rollContext, actor) {
  if (!rewriteFateEligible({ actor, rollContext })) return false;
  if (rollContext.outcome === "criticalFailure") return true;
  if (rollContext.outcome !== "failure") return false;
  if (rollContext.type === "saving-throw") {
    return rollContext.damaging || rollContext.options.some((o) => SAVE_STAKES_OPTIONS.has(o));
  }
  return !!rollContext.action;
}

/**
 * Raises the check's proficiency modifier to mythic (10 + level, or 10 under
 * proficiency-without-level) and recalculates its total; returns a `restore()`
 * that undoes it, or null when there is no enabled proficiency modifier.
 */
export function applyMythicProficiency({ check, actor, pwol = false }) {
  const prof = enabledProficiency(check);
  if (!prof) return null;
  const saved = { modifier: prof.modifier, label: prof.label };
  prof.modifier = 10 + (pwol ? 0 : Number(actor?.level) || 0);
  prof.label = "Mythic";
  check.calculateTotal?.();
  return () => {
    prof.modifier = saved.modifier;
    prof.label = saved.label;
    check.calculateTotal?.();
  };
}

/** Spends the one point a Rewrite Fate reroll costs; `{ before, after }`. A failed write throws. */
export function commitRewriteFate({ actor }) {
  return spendMythic(actor, 1, { reason: "Rewrite Fate" });
}

/** Returns the point of a Rewrite Fate reroll that did not complete (once per use id). */
export function refundRewriteFate({ actor, useId = null }) {
  return gainMythic(actor, 1, { reason: "Rewrite Fate refund", useId });
}
