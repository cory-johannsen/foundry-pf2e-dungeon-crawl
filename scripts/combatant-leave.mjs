// #4319: removing the living NPC combatants at a natural combat end. Foundry-free leaf (the combat is passed in).

/** How long the detached Combat update that Foundry/the system starts when a combatant leaves is given to land before the combat is deleted. A TIMER, not an event:
 * that update may carry no diff and fire no `updateCombat` hook to wait on. UNVERIFIED LIVE (the verifier's check is the natural end with a party-side non-Party NPC present). */
export const COMBATANT_LEAVE_SETTLE_MS = 250;

/**
 * Remove the combatants `ids` from `combat` and give the detached Combat update that follows time to land while the combat still exists (verifier run A, v0.134.741, no
 * module code: deleting a living party-side combatant and then the combat at once logs "The Combat <id> does not exist in combats"). Never throws: a failure is logged and the
 * caller deletes the combat anyway. Returns true when the combatants were removed.
 */
export async function removeCombatantsBeforeCombatEnd(combat, ids) {
  if (!ids?.length || typeof combat?.deleteEmbeddedDocuments !== "function") return false;
  try {
    await combat.deleteEmbeddedDocuments("Combatant", ids);
    await new Promise((resolve) => setTimeout(resolve, COMBATANT_LEAVE_SETTLE_MS));
    return true;
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #4319: removing the living NPC combatants before the combat failed; deleting the combat anyway:", err?.message ?? err);
    return false;
  }
}
