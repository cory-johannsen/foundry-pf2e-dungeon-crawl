/**
 * #2397: the Foundry-touching half of Powerful Dive's free action. `executeDiveOnHit` gathers what the pure
 * `applyDiveOnHit` (npc-powerful-dive.mjs) needs from the live combat -- whether the carrier has Punishing Momentum, whether
 * it already holds the target, the Grab through the same `applyGrabOnHit` the other move-plus-Strike abilities use -- and runs
 * it. Imported by dungeon-combat.mjs as one call-through line (#2388).
 */
import { applyDiveOnHit } from "./npc-powerful-dive.mjs";
import { applyGrabOnHit } from "./npc-move-trailing.mjs";
import { heldCreaturesOf } from "./combat-leaves-2.mjs";
import { actorActionItems } from "./combat-primitives.mjs";

export async function executeDiveOnHit(combat, combatant, target, outcome, plan, limb) {
  return applyDiveOnHit(target, outcome, plan.dive, {
    hasPunishingMomentum: actorActionItems(combatant.actor).some((i) => i?.name === "Punishing Momentum"),
    targetAlreadyHeld: (heldCreaturesOf(combat, combatant.id).grabbed ?? []).some((c) => c.id === target.id),
    // "automatically Grab": the grab holds until the start of the carrier's next turn, as the other move-plus-Strike grabs do.
    grab: () => applyGrabOnHit(combat, combatant, target, outcome, { grabOnHit: { untilNextTurn: true, escapeDc: null } }, { limb }),
    prone: () => target.actor.increaseCondition("prone"),
  });
}
