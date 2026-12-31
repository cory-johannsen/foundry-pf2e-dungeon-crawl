/**
 * #4483: the one-shot override behind `runCandidate(combatId, { candidateId | name, centerId })` (scratch-run-candidate.mjs): a burst candidate runs centred on the foe the caller names,
 * through the production executor. A pick never reaches an executor as an object `runCandidate` could edit: `applyAgentDecision` rebuilds the pending turn and looks the candidate up by id,
 * so the option is a patch keyed by combat, combatant and candidate id, applied at that ONE lookup (`withBurstCenter`, combat-agent-loop.mjs) and consumed by it.
 *
 * An import-free leaf; in memory only (never a flag or a setting). A lookup with no matching override returns the SAME candidate object, so every ordinary decision is untouched.
 * The override is cleared by `runCandidate`'s finally and by the combat's deletion; it never applies to another candidate id, combatant or combat.
 */

/** combatId -> Map(`${combatantId}\u0000${candidateId}` -> patch) */
const overrides = new Map();
const keyOf = (combatantId, candidateId) => `${combatantId}\u0000${candidateId}`;

export function setBurstCenter(combatId, combatantId, candidateId, patch) {
  const m = overrides.get(combatId) ?? new Map();
  m.set(keyOf(combatantId, candidateId), patch);
  overrides.set(combatId, m);
}

export function clearBurstCenter(combatId) {
  overrides.delete(combatId);
}

/** The candidate with its override applied (consumed), or the very same `candidate` when none matches or it is falsy. Never mutates `candidate`; never throws. */
export function withBurstCenter(combat, combatantId, candidate) {
  if (!candidate) return candidate;
  const m = overrides.get(combat?.id);
  const key = keyOf(combatantId, candidate.id);
  if (!m || !m.has(key)) return candidate;
  const patch = m.get(key);
  m.delete(key);
  if (m.size === 0) overrides.delete(combat.id);
  return { ...candidate, ...patch };
}
