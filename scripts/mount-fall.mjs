/**
 * #3614: Marvelous Mount's 5th-rank "The mount has a Speed of 60 feet and can walk on water. It also has a fly Speed of 60 feet, but it must
 * end its turn on a surface or fall." (pf2e 8.7.2; the 4th and 6th ranks have no such clause.)
 *
 * The mount is its owner's minion and never takes its own turn (#983), so "its turn" ends with the OWNER's: on `pf2e.endTurn` for the owner's
 * combatant (module.mjs, active GM only, beside mount-sink.mjs) each live minion carrying the actor flag `flyEndsOnSurface` (written by
 * npc-summon.mjs `applyDerivedStats`, rank 5 only) whose token is airborne falls: `flyer-fall.mjs`'s `dropFlyer` (5 bludgeoning, Prone, the landing
 * and cat/water reductions, the landing on a creature below, one GM card). This rule is stricter than the Fly action's: the mount must end ON a
 * surface even if it flew this turn, so the Fly record is not read. A fall does not remove the fly Speed (the text says only "or fall"); what
 * happens to a rider stays the GM's call. Automatic for any owner (the rule reads elevation, not Fly actions).
 *
 * Leaf-ish: imports npc-summon.mjs (liveMinionsOf) and flyer-fall.mjs; never dungeon-combat.mjs (#2388): the collaborators come in as `core`.
 */
import { liveMinionsOf } from "./npc-summon.mjs";
import { dropFlyer, elevationOf } from "./flyer-fall.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FLY_ENDS_ON_SURFACE_FLAG = "flyEndsOnSurface";

/**
 * The end of `ownerCombatant`'s turn: every live minion of the owner flagged `flyEndsOnSurface` that is airborne falls. `core` = the flyer-fall
 * collaborators (`applyFallToCombatant`, `postNote`, `rollSave`). Returns the number that fell. Never throws: one mount's failure never stops
 * the others.
 */
export async function groundMountsAtEndOfTurn(combat, ownerCombatant, core) {
  let fell = 0;
  try {
    if (!combat || !ownerCombatant?.id) return 0;
    for (const mount of liveMinionsOf(combat, ownerCombatant.id)) {
      try {
        if (mount.actor?.getFlag?.(MODULE_ID, FLY_ENDS_ON_SURFACE_FLAG) !== true) continue;
        if (elevationOf(mount.token) <= 0) continue; // on a surface already: a mount that fell keeps its fly Speed and never falls twice
        await dropFlyer(combat, mount, core, { why: "did not end its owner's turn on a surface" });
        fell += 1;
      } catch (err) {
        console.warn(`${MODULE_ID} | #3614: grounding a mount failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3614: mount fall failed:`, err?.message ?? err);
  }
  return fell;
}
