/**
 * #2968: "Critical Failure: You don't get free, and you can't attempt to Escape again until your next turn" (pf2e 8.7.2
 * actions/basic/escape.json). The bar covers every Escape, so it lives apart from any one Escape builder: a Combat flag
 * `escapeGrabBlocked` maps a combatant id to the round of its critical failure. It is written as a plain object, which Foundry merges, so
 * other creatures' entries survive. A creature is barred until the round changes. Imports nothing.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const BLOCKED_FLAG = "escapeGrabBlocked";

/** True when a critical failure this round bars `combatantId` from Escaping again until its next turn. */
export function escapeBlockedThisRound(combat, combatantId) {
  const stored = combat?.getFlag?.(MODULE_ID, BLOCKED_FLAG);
  return !!stored && typeof stored === "object" && stored[combatantId] === combat.round;
}

/** Records a critical failure of `combatantId`'s Escape in this round. Never throws. */
export async function blockEscape(combat, combatantId) {
  try {
    await combat.setFlag(MODULE_ID, BLOCKED_FLAG, { [combatantId]: combat.round });
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: recording a critical-failure Escape bar failed:`, err?.message ?? err);
  }
}
