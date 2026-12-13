/**
 * #2285: the Gunslinger's Smoke Curtain and Alchemical Shot (firearm-state.mjs GUNSLINGER_FEATS).
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike
 * roll, applyMisfire, the turn state, createZone, resolveImmuneUntil) arrives as `core`, handed in by the dispatch line in
 * executeGunslingerFeat. The offering helpers below are pure over the actor's items.
 *
 * Both feats misfire, so both are offered only while the owner-pinned misfire rule is (misfireRulePinned). Their
 * Requirements are not in the closed set the generic parser reads (the second clause of each is about carried items), so
 * the offer checks them itself from the actor's items and the table pins the Requirements text.
 */
import { alchemicalBombOf, ammoLoaded, blackPowderCount, firearmFunctional, isRangedFirearm, misfireRulePinned, wieldedWeapons } from "./firearm-state.mjs";

/** The two `gunslingerKind`s this module handles. */
export const SHOT_FEAT_KINDS = new Set(["smokeCurtain", "alchemicalShot"]);

/**
 * `requirements` unchanged, except for a shot feat: its Requirements text is pinned (verifiedText) and checked by
 * shotFeatWeapons, so the closed-set parse (null for Alchemical Shot, an unreadable "wearing" clause for Smoke Curtain)
 * is bypassed.
 */
export function shotFeatRequirements(feat, parsed) {
  return SHOT_FEAT_KINDS.has(feat?.kind) ? [] : parsed;
}

/**
 * The wielded weapons `actor` can take `kind` with right now, each loaded and working; empty while the misfire rule is
 * unpinned or the carried-item Requirement fails.
 *  - Smoke Curtain: "a loaded firearm and ... a dose of black powder" (a firearm, not a crossbow; black powder counted
 *    in the inventory, as Final Shot does, since the module does not tell worn from stowed).
 *  - Alchemical Shot: "an alchemical bomb worn or in one hand, and ... a firearm or crossbow" (loaded, so the Strike can be made).
 */
export function shotFeatWeapons(kind, actor) {
  if (!SHOT_FEAT_KINDS.has(kind) || !misfireRulePinned()) return [];
  if (kind === "smokeCurtain") {
    if (blackPowderCount(actor) < 1) return [];
    return wieldedWeapons(actor).filter((w) => w.system?.group === "firearm" && firearmFunctional(w) && ammoLoaded(w));
  }
  if (!alchemicalBombOf(actor)) return [];
  return wieldedWeapons(actor).filter((w) => isRangedFirearm(w) && firearmFunctional(w) && ammoLoaded(w));
}

/** The vocabulary summary line for `kind` against a foe named `foeLabel`. */
export function shotFeatSummary(kind, { itemName, foeLabel, weaponName, bombName = null }) {
  if (kind === "smokeCurtain") {
    return `${itemName} (2 actions): shoot ${foeLabel} with your ${weaponName} and fill a 20-foot emanation around you with smoke, which makes creatures in it Concealed until the start of your next turn; a critical failure misfires`;
  }
  return `${itemName} (2 actions): pour ${bombName ?? "an alchemical bomb"} onto your ammunition (consuming it) and shoot ${foeLabel} with your ${weaponName}; a hit adds persistent damage of the bomb's type, any failure burns you for 1d6 of that type and misfires`;
}
