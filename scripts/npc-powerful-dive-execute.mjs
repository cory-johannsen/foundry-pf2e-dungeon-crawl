/**
 * #2397: the Foundry-touching half of Powerful Dive's free action. `executeDiveOnHit` gathers what the pure
 * `applyDiveOnHit` (npc-powerful-dive.mjs) needs from the live combat -- whether the carrier has Punishing Momentum, whether
 * it already held the target before the claw Strike (#3734: or the claw's own Grab rider just took it), the Grab through the same `applyGrabOnHit` the other move-plus-Strike abilities use -- and runs
 * it. Imported by dungeon-combat.mjs as one call-through line (#2388).
 */
import { applyDiveOnHit } from "./npc-powerful-dive.mjs";
import { applyGrabOnHit } from "./npc-move-trailing.mjs";
import { heldCreaturesOf } from "./combat-leaves-2.mjs";
import { actorActionItems } from "./combat-primitives.mjs";

/** #3734: the ids the carrier holds Grabbed right now; the caller snapshots it BEFORE the dive's claw Strike. */
export function heldIdsOf(combat, combatant) {
  return (heldCreaturesOf(combat, combatant.id).grabbed ?? []).map((c) => c.id);
}

/** `heldBefore`: `heldIdsOf` taken before the claw Strike, so a Grab the claw's own rider just made (held now, not before)
 * is told apart from a hold the carrier already had. */
export async function executeDiveOnHit(combat, combatant, target, outcome, plan, limb, heldBefore = []) {
  const heldNow = heldIdsOf(combat, combatant).includes(target.id);
  const wasHeld = heldBefore.includes(target.id);
  return applyDiveOnHit(target, outcome, plan.dive, {
    hasPunishingMomentum: actorActionItems(combatant.actor).some((i) => i?.name === "Punishing Momentum"),
    targetAlreadyHeld: wasHeld,
    grabbedByClaw: heldNow && !wasHeld,
    // "automatically Grab": the grab holds until the start of the carrier's next turn, as the other move-plus-Strike grabs do.
    grab: () => applyGrabOnHit(combat, combatant, target, outcome, { grabOnHit: { untilNextTurn: true, escapeDc: null } }, { limb }),
    prone: () => target.actor.increaseCondition("prone"),
  });
}
