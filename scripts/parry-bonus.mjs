/**
 * #3320: the +2 versus +1 circumstance AC bonus of the parry feats, chosen from the actor's live weapons and hands.
 *
 * PF2e text (pf2e 8.7.2): Extravagant Parry gives +1, or +2 "if you have a free hand or are wielding a weapon with the parry
 * trait"; Twin Parry and Twinned Defense give +1, or +2 "if either weapon has the parry trait". Pure: it reads the actor, never
 * the compendium, and never throws; an unreadable actor gives 1 (the always-correct bonus).
 */
import { wieldedWeapons, handsHeldOf } from "./firearm-state.mjs";

export const PARRY_TRAIT = "parry";
/** The feat families `parryBonusFor` knows. */
export const PARRY_FEATS = Object.freeze(["extravagant-parry", "twin-parry", "twinned-defense"]);

/** A weapon's traits: the derived item's `traits` Set and the stored `system.traits.value` Array, both read. */
function traitsOf(weapon) {
  const out = new Set();
  for (const t of Array.from(weapon?.traits ?? [])) out.add(String(t));
  const stored = weapon?.system?.traits?.value;
  if (Array.isArray(stored)) for (const t of stored) out.add(String(t));
  return out;
}

const hasParry = (weapon) => traitsOf(weapon).has(PARRY_TRAIT);

/** Hands the actor holds items in (weapons, shields): the count the `handFree` predicate uses. */
function handsHeldTotal(actor) {
  return Array.from(actor?.items ?? []).reduce((n, i) => n + (i?.system?.equipped?.carryType === "held" ? handsHeldOf(i) : 0), 0);
}

/** 2 or 1 for `feat`; 1 when the actor cannot be read. */
export function parryBonusFor(actor, feat) {
  try {
    if (!actor?.items || !PARRY_FEATS.includes(feat)) return 1; // no item list: unreadable
    const weapons = wieldedWeapons(actor);
    if (weapons.some(hasParry)) return 2;
    if (feat === "extravagant-parry" && handsHeldTotal(actor) < 2) return 2; // a free hand
    return 1;
  } catch {
    return 1;
  }
}
