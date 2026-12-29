/**
 * #2290: Gunslinger Instant Backup (level 4 reaction): "Trigger: your attack with a firearm misfires. Even as your
 * firearm misfires, you quickly draw a backup. Release the misfired weapon and Interact to draw a different weapon that
 * requires the same number of hands or fewer." The misfire is not prevented: applyMisfire (combat-leaves.mjs) still
 * jams the firearm and the caller still makes the attack a critical failure; this reaction only swaps the hands.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves. applyMisfire sits in a leaf that
 * resolveReactions' module imports, so the collaborators (getReactionUsed, markReactionUsed, resolveReactions) arrive
 * through `installInstantBackup`, called once from dungeon-combat.mjs. Without an installed core nothing is offered.
 *
 * The swap is two item updates (the module had no weapon-swap step): the released weapon goes to the inventory
 * (`carryType: "worn"`, no hands, NOT dropped on the map and its jam flag untouched, as PF2e's own changeCarryType
 * does for a non-container release), then the backup is drawn (`held` with its own hands). A failed draw puts the
 * released weapon back; the reaction is spent only when both updates succeed.
 */
import { reactionItemsFor } from "./npc-reactions.mjs";
import { chooseBackupWeapon, handsHeldOf, handsOf } from "./firearm-state.mjs";

export const INSTANT_BACKUP_ID = "instant-backup";

let core = null;

/** Hands the reaction's collaborators in: `{ getReactionUsed, markReactionUsed, resolveReactions }` (null clears them). */
export function installInstantBackup(collaborators) {
  core = collaborators ?? null;
}

const equippedUpdate = (carryType, handsHeld) => ({ "system.equipped.carryType": carryType, "system.equipped.handsHeld": handsHeld });

/** Releases `released` into the inventory and draws `backup`; false (nothing changed, or the release undone) when an update fails. */
export async function swapWeapons(actor, released, backup) {
  const wasHeld = handsHeldOf(released);
  try {
    await released.update(equippedUpdate("worn", 0));
  } catch (err) {
    console.warn("#2290: releasing the misfired weapon failed:", err?.message ?? err);
    return false;
  }
  try {
    await backup.update(equippedUpdate("held", handsOf(backup)));
    return true;
  } catch (err) {
    console.warn("#2290: drawing the backup failed, the released weapon is held again:", err?.message ?? err);
    try {
      await released.update(equippedUpdate("held", wasHeld || handsOf(released)));
    } catch (restoreErr) {
      console.warn("#2290: restoring the released weapon failed:", restoreErr?.message ?? restoreErr);
    }
    return false;
  }
}

/**
 * Offers Instant Backup to `combatant`, whose firearm `weapon` just misfired (the jam flag is already set). Returns the
 * card line ("Instant Backup: released the X and drew the Y") when the reaction ran, else null. Never throws.
 * `resolveOptions` is resolveReactions' fourth argument (tests inject the player prompt and its owners).
 */
export async function offerInstantBackup(combat, combatant, weapon, resolveOptions = {}) {
  try {
    if (!core || !combat || !weapon) return null;
    const actor = combatant?.actor;
    if (actor?.type !== "character") return null;
    const found = reactionItemsFor(actor).find(({ def }) => def.id === INSTANT_BACKUP_ID);
    if (!found) return null;
    if (core.getReactionUsed(combat, combatant.id, combat.round)) return null;
    const backup = chooseBackupWeapon(actor, weapon);
    if (!backup) return null;
    const summary = `${combatant.name}: Instant Backup, release the ${weapon.name} and draw the ${backup.name}`;
    const option = { reactor: combatant, def: found.def, ctx: { item: found.item, backupId: backup.id, releasedId: weapon.id, summary } };
    let line = null;
    await core.resolveReactions(combat, { trigger: "misfire", mover: combatant, subject: combatant, ownTrigger: true, options: [option] }, async () => {
      // re-read now: a player may have taken a while
      const drawn = chooseBackupWeapon(actor, weapon);
      if (!drawn || core.getReactionUsed(combat, combatant.id, combat.round)) return {};
      if (!(await swapWeapons(actor, weapon, drawn))) return {};
      await core.markReactionUsed(combat, combatant.id, combat.round);
      line = `Instant Backup: released the ${weapon.name} and drew the ${drawn.name}`;
      return { performed: true };
    }, resolveOptions);
    return line;
  } catch (err) {
    console.warn("#2290: Instant Backup failed:", err?.message ?? err);
    return null;
  }
}
