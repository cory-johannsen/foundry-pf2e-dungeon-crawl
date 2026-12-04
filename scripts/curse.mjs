/**
 * #1096: curses on creatures -- the record every curse effect carries
 * (`flags.pf2e-dungeon-crawl.curse`), suppression for a round, removal by a
 * PF2e counteract result or the GM, and the unmodeled traits of Curse of
 * Darkness (a granted Light Blindness item and a grayscale token). The pure
 * helpers here take plain objects; the Foundry I/O is small and every
 * failure is returned or logged, never thrown into combat.
 *
 * Imports only counteract.mjs, so save-outcome-effects.mjs, save-outcome-
 * hooks.mjs and dungeon-combat.mjs can all depend on it.
 */

export const MODULE_ID = "pf2e-dungeon-crawl";

/** The curse record stored on a curse effect. `counteractLevel` is the
 * originating actor's level unless the ability text states a rank. */
export function buildCurseRecord({ sourceAbility, actor, dc, rankHint = null, suppressible = false, removableOnlyBy = null }) {
  return {
    sourceAbility,
    counteractLevel: rankHint ?? actor?.level ?? 0,
    counteractDC: dc ?? null,
    suppressible: suppressible === true,
    suppressedUntil: null,
    removableOnlyBy,
    grantedItemIds: [],
  };
}

/** The curse record of an effect, or `null`. */
export const curseOf = (effect) => effect?.flags?.[MODULE_ID]?.curse ?? null;

/** Every curse effect on `actor`. */
export function findCurses(actor) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => curseOf(e));
}

/** A curse with an unlimited duration: it outlives the encounter, so the
 * combat-end agent-effect cleanup leaves it alone. */
export const isUnlimitedCurse = (effect) => Boolean(curseOf(effect)) && effect?.system?.duration?.unit === "unlimited";
