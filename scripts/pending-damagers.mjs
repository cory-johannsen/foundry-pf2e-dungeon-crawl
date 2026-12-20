/**
 * #2302: the attackers whose tracked damage call is still in flight, so a defeat the system applies INSIDE that
 * call (the `updateActor` hook -> `writeCorpseRecord`) can still credit the killer: the combat's `damagers` flag
 * is only written after the call returns. Plain in-memory, never persisted. Dependency-free.
 *
 * Entries are keyed combat -> target combatant -> attacker combatant id -> noted-at ms. Every call prunes entries
 * older than `PENDING_DAMAGER_TTL_MS`, so a call that never settles (or a combat that ends mid-call) cannot leak.
 */
export const PENDING_DAMAGER_TTL_MS = 60000;

const pending = new Map(); // `${combatId}|${targetId}` -> Map(attackerId -> notedAt)

const key = (combatId, targetId) => `${combatId}|${targetId}`;

function prune(now) {
  for (const [k, byAttacker] of pending) {
    for (const [attackerId, at] of byAttacker) if (now - at > PENDING_DAMAGER_TTL_MS) byAttacker.delete(attackerId);
    if (!byAttacker.size) pending.delete(k);
  }
}

const present = (...ids) => ids.every((v) => typeof v === "string" ? v !== "" : v != null);

/** Notes that `attackerCombatantId` is mid-damage on `targetCombatantId`. Missing ids are ignored. */
export function notePendingDamager(combatId, targetCombatantId, attackerCombatantId, now = Date.now()) {
  prune(now);
  if (!present(combatId, targetCombatantId, attackerCombatantId)) return;
  const k = key(combatId, targetCombatantId);
  if (!pending.has(k)) pending.set(k, new Map());
  pending.get(k).set(String(attackerCombatantId), now);
}

/** The attacker combatant ids mid-damage on the target (de-duplicated). */
export function pendingDamagersFor(combatId, targetCombatantId, now = Date.now()) {
  prune(now);
  if (!present(combatId, targetCombatantId)) return [];
  return [...(pending.get(key(combatId, targetCombatantId))?.keys() ?? [])];
}

/** Drops one (target, attacker) pair. */
export function settlePendingDamager(combatId, targetCombatantId, attackerCombatantId, now = Date.now()) {
  prune(now);
  if (!present(combatId, targetCombatantId, attackerCombatantId)) return;
  const k = key(combatId, targetCombatantId);
  const byAttacker = pending.get(k);
  if (!byAttacker) return;
  byAttacker.delete(String(attackerCombatantId));
  if (!byAttacker.size) pending.delete(k);
}
