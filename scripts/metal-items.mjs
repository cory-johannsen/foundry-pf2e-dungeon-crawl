/**
 * #979: "is this armor or shield metal?" -- PF2e has no such flag, so Rust
 * (Vloriak) needs a reviewed, closed classification. The base item is
 * checked FIRST: most real armor has `system.material.type === null` (an
 * unremarked material) even when its base item is unambiguously metal
 * (chain mail). Only when the base item is not in the reviewed table does
 * an explicit metal `material.type` decide (a reskinned or homebrew item).
 *
 * Reviewed against the PF2e equipment compendium's armor and shield base
 * items; anything unlisted is treated as not metal rather than guessed.
 */
export const METAL_BASE_ITEMS = Object.freeze(
  new Set([
    // Armor
    "chain-shirt",
    "chain-mail",
    "scale-mail",
    "splint-mail",
    "breastplate",
    "half-plate",
    "full-plate",
    "hellknight-breastplate",
    "hellknight-half-plate",
    "hellknight-plate",
    "bastion-plate",
    "fortress-plate",
    "kilted-breastplate",
    "lamellar-breastplate",
    "o-yoroi",
    // Shields
    "steel-shield",
    "buckler",
    "fortress-shield",
    "gauntlet-buckler",
    "klar",
    "razor-disc",
    "salvo-shield",
    "swordstealer-shield",
  ]),
);

/** PF2e material slugs (and the camelCase spellings some data uses) that are
 * metal. Wood (duskwood, peachwood), dragonhide and the like are not. */
export const METAL_MATERIAL_TYPES = Object.freeze(
  new Set([
    "steel",
    "cold-iron",
    "coldIron",
    "adamantine",
    "mithral",
    "silver",
    "dawnsilver",
    "orichalcum",
    "inubrix",
    "siccatite",
    "sovereign-steel",
    "djezet",
    "noqual",
    "abysium",
  ]),
);

export function isMetalItem(liveItem) {
  const baseItem = liveItem?.system?.baseItem;
  if (baseItem && METAL_BASE_ITEMS.has(baseItem)) return true;
  const material = liveItem?.system?.material?.type;
  if (material == null) return false;
  return METAL_MATERIAL_TYPES.has(material);
}
