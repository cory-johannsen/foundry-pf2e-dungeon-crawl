/**
 * #2217: Treasure Dive (Distracted Zaluraak and the Fortune Dragons): "Requirements The dragon's body isn't covered in riches
 * and the dragon is adjacent to their hoard. Effect The dragon Strides or Burrows through their hoard using their land Speed ...
 * regain one expended spontaneous spell slot. The dragon can move through other creatures ... Creatures in the dragon's path ...
 * must succeed at a Reflex save or be pushed 10 feet (or pushed 20 feet and knocked Prone on a critical failure)."
 *
 * The rows are the reviewed `hoardDive` entries of data/npc-carry-abilities.json (pinned to the 8.7.2 text by hash). The hoard is a
 * GM-drawn Scene marker Region labelled `hoard` (the row's `inMarker` requirement, evaluated by the carry gate); "covered in riches"
 * is a combatant flag set when the dive completes, so each dragon dives once per combat.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves that import this file: the descriptor
 * receives the row gate (carryRowGates), and the dive's rolls and pushes arrive as `core` (a frozen const in dungeon-combat.mjs).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { carryEntries, getCarryTable } from "./npc-carry.mjs";
import { MODULE_ID } from "./combat-primitives.mjs";

export const COVERED_FLAG = "coveredInRiches";

/** The reviewed `hoardDive` row `item` matches on `combatant`'s actor (by name and pinned text), or null. */
export function hoardDiveEntry(combatant, item) {
  if (!item) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return carryEntries(combatant?.actor, getCarryTable()).find((e) => e.kind === "action" && e.hoardDive && e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether the dragon is covered in riches: the combatant flag (it lives on the combatant, so it ends with the combat). Never throws. */
export function isCoveredInRiches(combatant) {
  try {
    return combatant?.getFlag?.(MODULE_ID, COVERED_FLAG) === true;
  } catch {
    return false;
  }
}

/**
 * A parse-shaped descriptor for a reviewed Treasure Dive row: a full-Speed land Stride through every creature's square (an ally's
 * square is never blocked; `passThroughEnemies` opens the enemies') carrying the `hoardDive` rider. Null for a non-action item, a
 * drifted text, a dragon covered in riches, or when the row's `requires` (the `hoard` marker, adjacent) do not hold: `gates` is
 * carryRowGates, handed in by the descriptor chain. Sync: the table must be loaded.
 */
export function hoardDiveDescriptor(combat, combatant, item, gates) {
  const entry = hoardDiveEntry(combatant, item);
  if (!entry) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  if (isCoveredInRiches(combatant)) return null;
  if (typeof gates !== "function" || !gates(combat, combatant, entry)) return null;
  const { save, dc, pushFeet, criticalPushFeet } = entry.hoardDive;
  return {
    cost: Number(item.system?.actions?.value) || 2,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: ["land"], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: null, jump: false, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, strikeDamageBonus: null,
      hoardDive: { save, dc, pushFeet, criticalPushFeet },
      passThroughEnemies: true,
    },
  };
}
