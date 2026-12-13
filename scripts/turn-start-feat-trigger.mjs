/**
 * #2166: the `turnStart` own-event trigger for free feats whose Trigger is "Your turn begins" (Imperious Aura,
 * Effortless Impulse). `emitTurnStart(combat)` runs once when a combatant's turn begins, before the AI plans the
 * turn, and hands the combatant's own-event options for `turnStart` to `emitOwnEvent` (npc-own-event.mjs), so the
 * reviewed trigger table, the free-action rules, the decision path and #2143's offered-options log all apply.
 *
 * This file holds the firing guard and (further down) the two executors; everything that needs the combat engine
 * (the GM check, the module-combat test, the own-event deps, the stance vocabulary, Sustain's deps) is injected.
 * dungeon-combat.mjs registers it once through `registerTurnStartFeatDeps`, so the combat core gains no logic and
 * this file imports nothing from it.
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The combat flag holding the last `${round}:${turn}:${combatantId}` stamp the trigger fired for. */
export const TURN_START_FLAG = "turnStartFired";

let depsFactory = null;

/** Registers (or, with null, clears) the factory returning the injected deps; see `emitTurnStart`. */
export function registerTurnStartFeatDeps(factory) {
  depsFactory = typeof factory === "function" ? factory : null;
}

/** Whether a deps factory is registered (a wiring pin: the combat core registers it when it loads). */
export function turnStartDepsRegistered() {
  return depsFactory !== null;
}

/** The deps `emitTurnStart` uses when none are passed: the registered factory's result, or null. */
export function currentTurnStartDeps() {
  return depsFactory ? depsFactory() : null;
}

/**
 * Fires `turnStart` once for the combatant whose turn it now is. Needs the active GM client, a module combat, an
 * agent-controlled current combatant (a player character never fires) and a stamp different from the one in the
 * combat flag. The flag is written BEFORE the emit, so a failing emit is not retried by a later `updateCombat` for
 * the same turn; a failing flag write skips the emit. Never throws.
 * deps: { isActiveGm(), isModuleCombat(combat), emitOwnEvent, ownEventDeps() }.
 */
export async function emitTurnStart(combat, deps = currentTurnStartDeps()) {
  try {
    if (!deps || !combat || !deps.isActiveGm?.() || !deps.isModuleCombat?.(combat)) return;
    const combatant = combat.combatant;
    if (!combatant?.id) return;
    if (typeof combatant.getFlag !== "function" || combatant.getFlag(MODULE_ID, "agentControlled") !== true) return;
    const stamp = `${combat.round}:${combat.turn}:${combatant.id}`;
    if (combat.getFlag?.(MODULE_ID, TURN_START_FLAG) === stamp) return;
    try {
      await combat.setFlag(MODULE_ID, TURN_START_FLAG, stamp);
    } catch (err) {
      console.error(`${MODULE_ID} | #2166: recording the turn-start stamp failed; turnStart not emitted:`, err?.message ?? err);
      return;
    }
    await deps.emitOwnEvent(combat, combatant, "turnStart", {}, deps.ownEventDeps());
  } catch (err) {
    console.error(`${MODULE_ID} | #2166: turnStart for ${combat?.combatant?.name ?? "a combatant"} failed:`, err?.message ?? err);
  }
}
