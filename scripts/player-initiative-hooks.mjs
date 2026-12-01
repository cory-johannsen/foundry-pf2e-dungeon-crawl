/**
 * #1327: hooks that finish a combat waiting on player-rolled initiative.
 * Kept out of module.mjs (one registerPlayerInitiativeHooks call there).
 */
import { pendingInitiativeIds, initiativePromptActionFor } from "./player-initiative.mjs";
import { finishPendingInitiative, forceStartPendingInitiative } from "./dungeon-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** Auto-start: once the last waiting player's initiative arrives, begin. */
export async function maybeFinishPendingInitiative(combatant, changes) {
  try {
    if (typeof changes?.initiative !== "number") return false;
    const combat = combatant?.parent;
    const flag = combat?.getFlag?.(MODULE_ID, "awaitingInitiative");
    if (!flag) return false;
    if (pendingInitiativeIds(flag, combat.combatants).length) return false;
    return await finishPendingInitiative(combat);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1327: auto-start failed:", err);
    return false;
  }
}

/** A GM who began the combat from Foundry's tracker leaves a stale flag. */
export async function clearStaleAwaitingInitiative(combat, changes) {
  try {
    if (changes?.round === undefined) return;
    if (combat.getFlag?.(MODULE_ID, "awaitingInitiative")) {
      await combat.unsetFlag(MODULE_ID, "awaitingInitiative");
    }
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1327: clearing stale flag failed:", err);
  }
}

export function registerPlayerInitiativeHooks(Hooks) {
  const isActiveGm = () => game.users?.activeGM?.isSelf ?? game.user?.isGM;
  Hooks.on("updateCombatant", (combatant, changes) => {
    if (isActiveGm()) return maybeFinishPendingInitiative(combatant, changes ?? {});
  });
  Hooks.on("updateCombat", (combat, changes) => {
    if (isActiveGm()) return clearStaleAwaitingInitiative(combat, changes ?? {});
  });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const action = initiativePromptActionFor(message, { isGM: game.user.isGM });
    if (!action) return;
    const button = html.querySelector?.("button[data-pf2edc-start-now]");
    if (!button) return;
    button.disabled = !action.enabled;
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      try {
        const combat = game.combats?.get(action.combatId);
        if (combat) await forceStartPendingInitiative(combat);
      } catch (err) {
        console.error("pf2e-dungeon-crawl | #1327: Start now failed:", err);
        button.disabled = !action.enabled;
      }
    });
  });
}
