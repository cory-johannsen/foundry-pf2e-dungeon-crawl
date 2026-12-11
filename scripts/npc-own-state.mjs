/**
 * #1686: the NPC own-state abilities (Dueling Dance, Aldori Parry, Twin Parry, Chug, No Retreat, Overtake Soul).
 * Pure predicates over the creature's own held items, HP and turn state (the evaluator in dungeon-combat.mjs
 * delegates to them), plus the reviewed table (data/npc-own-state-abilities.json, pinned per item by
 * `descriptionHash`).
 *
 * Held-item model, the module's own: a held item is `system.equipped.carryType === "held"` with the hands it
 * occupies in `handsHeld` (firearm-state.mjs handsHeldOf). The predicates take the list of held items, so they
 * are testable with stubs. A weapon is melee when it has no `system.range` (or its own `isRanged` says so).
 */
import { handsHeldOf } from "./firearm-state.mjs";

const isWeapon = (i) => i?.type === "weapon";
const isMelee = (w) => !(w?.isRanged ?? !!w?.system?.range);

/** The held items that occupy at least one hand. */
const occupying = (heldItems) => (heldItems ?? []).filter((i) => handsHeldOf(i) > 0);

/** Two held melee weapons, one in each hand: nothing else in the hands, each weapon in one hand, neither ranged. */
export function wieldingTwoMelee(heldItems) {
  const items = occupying(heldItems);
  return items.length === 2 && items.every((i) => isWeapon(i) && isMelee(i) && handsHeldOf(i) === 1);
}

/** Exactly one held melee weapon, in one hand, the other hand free (no shield, no second item, no two-handed grip). */
export function oneHandedWeaponHandFree(heldItems) {
  const items = occupying(heldItems);
  return items.length === 1 && isWeapon(items[0]) && isMelee(items[0]) && handsHeldOf(items[0]) === 1;
}

/** The only thing held is one weapon, in one hand, whose name includes `name` (lower case): Aldori Parry's
 * "wields only an Aldori dueling sword" (the free other hand follows from the single item in one hand). */
export function onlyWielding(heldItems, name) {
  const items = occupying(heldItems);
  return items.length === 1 && isWeapon(items[0]) && handsHeldOf(items[0]) === 1 && String(items[0].name ?? "").toLowerCase().includes(String(name ?? "").toLowerCase());
}

/** Current HP is below `value` ("fewer than 12 Hit Points"). */
export function hpBelow(actor, value) {
  const hp = actor?.system?.attributes?.hp?.value;
  return typeof hp === "number" && hp < value;
}

/** Any held weapon carries `trait` (Twin Parry's "either weapon has the parry trait"). */
export function anyWeaponHasTrait(heldItems, trait) {
  return occupying(heldItems).some((i) => isWeapon(i) && (i.system?.traits?.value ?? []).includes(trait));
}
