/**
 * #2371: the live steps of Smothering Grasp (smothering-grasp.mjs is pure): the Blinded effect on the victim, the system's own
 * `Effect: Remaining Air` flagged `whileGrabbed` (`createRemainingAir`, 5 + Constitution modifier rounds, an existing counter is kept),
 * "does this creature breathe" (`actorDoesNotBreathe`: explicit data only) and "already smothered by this ability". Imports no combat module.
 */
import { createRemainingAir, findSaveOutcomeEffects } from "./save-outcome-effects.mjs";
import { actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { BLINDED_KIND } from "./smothering-grasp.mjs";

/** True when `actor` already carries this ability's Blinded effect. */
export const hasSmotheringBlind = (actor) => findSaveOutcomeEffects(actor, BLINDED_KIND).length > 0;

/** The injected live deps of `applySmotheringGrasp`. */
export function smotheringGraspDeps() {
  return {
    createBlinded: async (target, source) => {
      await target.actor.createEmbeddedDocuments("Item", [source]);
      return true;
    },
    createAir: (target) => createRemainingAir(target.actor, { whileGrabbed: true }),
    breathes: (actor) => !actorDoesNotBreathe(actor),
    hasBlindEffect: hasSmotheringBlind,
  };
}
