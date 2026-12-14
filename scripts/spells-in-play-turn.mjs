/**
 * #2346: the turn side of the spells-in-play model -- taking control of a spell (Manipulate Flames), the AI controller's
 * per-turn Sustain and the lapse of a spell nobody sustains. The store itself (`spells-in-play.mjs`) is pure over a scene;
 * this module reads the combat. It imports no `dungeon-combat.mjs` (#2388).
 */
import { endOfTargetsNextTurn } from "./combat-primitives.mjs";
import { transferControl } from "./spells-in-play.mjs";

/**
 * Manipulate Flames' dependency: `combatant` takes the spell `source` (a fire source `{ id, regionId? }`) from its controller.
 * The record counts as sustained this round and lasts until the end of the combatant's next turn. A failed write rejects.
 */
export function takeSpellControl(combat, source, combatant, { takenFromEnemy = false } = {}) {
  return transferControl(combat.scene, source.id, { tokenId: combatant.token?.id ?? null, actorUuid: combatant.actor?.uuid ?? null }, {
    round: combat.round ?? null, until: endOfTargetsNextTurn(combat, combatant.id), takenFromEnemy,
  });
}
