/**
 * #4228: a complex hazard such as Blood Drain has 0 maximum Hit Points (the pack's 0/0): it cannot be "reduced to 0 HP", so the module's 0-HP defeat seams (the updateActor
 * hook's autoDefeatZeroHpNpcs, applyDefeatIfReducedToZero) must never defeat it: a defeated combatant is skipped by core's skipDefeated, and its routine turn never runs again.
 * `clearHazardDefeated` undoes a leftover dead status / defeated flag when the hazard joins a combat (the token's actor persists between combats). A hazard WITH hit points that
 * is destroyed is still defeated. Imports nothing (no combat module, #2388).
 */

/** Whether `actor` is a hazard whose maximum HP is 0. An unreadable max is NOT "no HP" (the seams then behave as before). */
export function hazardHasNoHp(actor) {
  if (actor?.type !== "hazard") return false;
  const max = actor.system?.attributes?.hp?.max;
  return typeof max === "number" && max <= 0;
}

/** Clears the dead status and the defeated flag of an HP-less hazard's combatant. True when it changed anything. Never throws. */
export async function clearHazardDefeated(combatant) {
  try {
    const actor = combatant?.actor;
    if (!hazardHasNoHp(actor)) return false;
    let changed = false;
    if (actor.statuses?.has?.("dead")) {
      await actor.toggleStatusEffect?.("dead", { active: false });
      changed = true;
    }
    if (combatant.defeated === true || combatant._source?.defeated === true) {
      await combatant.update?.({ defeated: false });
      changed = true;
    }
    return changed;
  } catch (err) {
    console.warn(`pf2e-dungeon-crawl | #4228: clearing a hazard's defeated state failed:`, err?.message ?? err);
    return false;
  }
}
