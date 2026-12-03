/**
 * #979: "is this armor or shield metal?" -- PF2e has no such flag, so Rust
 * (Vloriak) needs a reviewed, closed classification. The base item is
 * checked FIRST: most real armor has `system.material.type === null` (an
 * unremarked material) even when its base item is unambiguously metal
 * (chain mail). Only when the base item is not in the reviewed table does
 * an explicit metal `material.type` decide (a reskinned or homebrew item).
 *
 * Reviewed against the PF2e equipment compendium's armor and shield base
 * items (#1051: and weapon base items); anything unlisted is treated as not metal rather than guessed.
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
    // Weapons (#1051): metal blades, metal-headed axes/hammers/maces/picks,
    // metal flails and gauntlets. Reviewed against pf2e 7.11.3; every weapon
    // base item is classified in tests/fixtures/metal-base-items-review.json.
    // Wooden hafts/bows/firearms/composite items are deliberately absent.
    "adze",
    "aldori-dueling-sword",
    "asp-coil",
    "bastard-sword",
    "battle-axe",
    "bladed-gauntlet",
    "bladesweeper",
    "boarding-axe",
    "butchering-axe",
    "butterfly-sword",
    "buugeng",
    "chain-sword",
    "chakram",
    "clan-dagger",
    "claw-blade",
    "corset-knife",
    "dagger",
    "dandpatta",
    "dogslicer",
    "dwarven-war-axe",
    "earthbreaker",
    "elven-curve-blade",
    "falcata",
    "falchion",
    "flail",
    "flyssa",
    "gauntlet",
    "gladius",
    "gnome-hooked-hammer",
    "greataxe",
    "greatpick",
    "greatsword",
    "hand-adze",
    "hatchet",
    "hook-sword",
    "jiu-huan-dao",
    "kalis",
    "kama",
    "karambit",
    "katana",
    "katar",
    "khopesh",
    "knuckle-duster",
    "kris",
    "kukri",
    "kusarigama",
    "light-hammer",
    "light-mace",
    "light-pick",
    "lion-scythe",
    "liuyedao",
    "long-hammer",
    "longsword",
    "mace",
    "machete",
    "main-gauche",
    "mambele",
    "morningstar",
    "nodachi",
    "orc-knuckle-dagger",
    "orc-necksplitter",
    "orc-skewermaul",
    "palstave",
    "panabas",
    "pick",
    "piranha-kiss",
    "rapier",
    "rhoka-sword",
    "sai",
    "sawtooth-saber",
    "scimitar",
    "scizore",
    "shears",
    "shield-boss",
    "shield-spikes",
    "shortsword",
    "shuriken",
    "sickle",
    "sickle-saber",
    "spiked-chain",
    "spiked-gauntlet",
    "spiral-rapier",
    "starknife",
    "talwar",
    "tekko-kagi",
    "temple-sword",
    "tengu-gale-blade",
    "throwing-knife",
    "tri-bladed-katar",
    "visap",
    "wakizashi",
    "war-flail",
    "war-razor",
    "warhammer",
    "zulfikar",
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
