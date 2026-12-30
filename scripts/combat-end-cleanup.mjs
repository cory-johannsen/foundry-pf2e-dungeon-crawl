// #4319: the deleteCombat cleanup (module.mjs) is a long chain of async writes on the combatants' actors, started by a hook whose return Foundry ignores. resolveCombatInner
// deletes the combat's NPC tokens right after combat.delete(), and a cleanup write that came after that went to Scene.x.Token.y.Actor.z of an unlinked token that no longer
// existed (a database error in the client, never seen by the module's try/catch). The cleanup's promise is tracked per combat here so the token deletion can wait for it.
// A leaf: imports nothing.

const pending = new Map(); // combat id -> Set of promises

/** Remembers the cleanup promise of combat `combatId` (returned unchanged, so a hook can return it). */
export function trackCombatEndCleanup(combatId, promise) {
  if (!combatId || !promise || typeof promise.then !== "function") return promise;
  let set = pending.get(combatId);
  if (!set) pending.set(combatId, (set = new Set()));
  set.add(promise);
  return promise;
}

/**
 * Resolves once every cleanup tracked for `combatId` has settled (a rejection is swallowed: the cleanup logs its own errors), or after `timeoutMs`, whichever first, so a
 * hung cleanup never blocks the combat end. Never throws.
 */
export async function awaitCombatEndCleanup(combatId, { timeoutMs = 15_000 } = {}) {
  const set = pending.get(combatId);
  if (!set?.size) return;
  pending.delete(combatId);
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  try {
    await Promise.race([Promise.allSettled([...set]), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** How many cleanups are still remembered for `combatId` (a settled combat leaves none). */
export const trackedCombatEndCleanups = (combatId) => pending.get(combatId)?.size ?? 0;

export function resetCombatEndCleanupForTests() {
  pending.clear();
}
