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

