/**
 * #1610: which of a creature's items Corrupt Water (Black Dragon, Scarhorn,
 * Ilthuliak) puts at risk: "liquid magic or alchemical items if they're of a
 * lower level than the dragon". Pure; no Foundry API surface. The table is a
 * best-effort classification -- the GM's confirmation dialog (untick) covers
 * a misclassified item, so nothing is ever destroyed from this list alone.
 */

/** Consumable `system.category` values that are liquids. (Elixirs carry the
 * "elixir" trait, so they are caught by LIQUID_TRAITS.) */
export const LIQUID_CATEGORIES = Object.freeze(["potion", "oil"]);
/** Consumable traits that mark a liquid. */
export const LIQUID_TRAITS = Object.freeze(["elixir", "potion", "oil"]);

/** Whether `item` is a liquid magic or alchemical consumable. */
export function isLiquidItem(item) {
  if (!item || item.type !== "consumable") return false;
  const system = item.system;
  if (!system) return false;
  if (LIQUID_CATEGORIES.includes(system.category)) return true;
  const traits = system.traits?.value;
  return Array.isArray(traits) && traits.some((t) => LIQUID_TRAITS.includes(t));
}

/** Every liquid item on `actor` (containers included: pf2e keeps them in the
 * flat `actor.items`) of level strictly below `dragonLevel`. A whole stack is
 * at risk, so `quantity` is the stack size. */
export function atRiskItems(actor, dragonLevel) {
  if (typeof dragonLevel !== "number" || !Number.isFinite(dragonLevel)) return [];
  const items = actor?.items;
  if (!items) return [];
  const out = [];
  for (const item of Array.from(items)) {
    if (!isLiquidItem(item)) continue;
    const level = item.system?.level?.value;
    if (typeof level !== "number" || !(level < dragonLevel)) continue;
    const quantity = item.system?.quantity;
    out.push({ id: item.id, name: item.name, quantity: typeof quantity === "number" ? quantity : 1, level });
  }
  return out;
}
