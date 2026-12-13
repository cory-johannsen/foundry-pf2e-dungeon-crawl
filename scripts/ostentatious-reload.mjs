/**
 * #2277: the Gunslinger's Ostentatious Reload (firearm-state.mjs GUNSLINGER_FEATS): "Make a Performance check against an easy DC
 * for your level as you spin your guns around and juggle ammunition to reload them." Critical success: Interact to reload up to
 * two wielded firearms; success: one; failure: you drop one of the required firearms and a round of ammunition on the ground in
 * your space; critical failure: both firearms and two rounds.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (reloadOneInteract)
 * arrives as `core`, handed in by the dispatch line in executeGunslingerFeat. The drops are loot tokens (dropped-weapon.mjs).
 *
 * Not gated on the owner-pinned misfire rule: the text has no misfire, so there is nothing to pin.
 */
import { ammoLoaded, ostentatiousPair } from "./firearm-state.mjs";

export const OSTENTATIOUS_RELOAD_KIND = "ostentatiousReload";

/** Whether the Performance statistic can be rolled (a live statistic has a `roll` function). */
const performanceReadable = (actor) => typeof actor?.skills?.performance?.roll === "function";

/**
 * The pair Ostentatious Reload is offered with now: `{ weapons: [a, b] }`, or null. "You're wielding two one-handed firearms"
 * (ostentatiousPair: loaded or not), an action to spend and a Performance skill that can be rolled.
 */
export function ostentatiousOffer(actor, actionsRemaining) {
  try {
    if (!(actionsRemaining >= 1) || !performanceReadable(actor)) return null;
    const weapons = ostentatiousPair(actor);
    return weapons ? { weapons } : null;
  } catch {
    return null;
  }
}

/** The vocabulary summary line; says so when both firearms are loaded (the use then risks the drop for nothing). */
export function ostentatiousSummary({ itemName, weaponNames, bothLoaded = false }) {
  const [a, b] = weaponNames;
  const note = bothLoaded ? " (both are loaded, so only the drop on a failure is in play)" : "";
  return `${itemName} (1 action): make a Performance check against an easy DC for your level to reload your ${a} and ${b}${note}; a critical success reloads up to two, a success one, a failure drops one firearm and a round, a critical failure drops both and two rounds`;
}

/** Whether every weapon of the pair holds a round (the vocabulary line then says the use only risks the drop). */
export const bothLoaded = (weapons) => weapons.every((w) => ammoLoaded(w));
