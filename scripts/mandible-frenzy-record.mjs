/**
 * #2230: the creatures that failed (or critically failed) the Giant Ant Army's Mandible Frenzy save, kept for #2229's
 * Grasping Mandibles ("the army's last action was a Mandible Frenzy that at least one creature failed their save
 * against"). The one piece of state the two abilities share.
 *
 * Stored on the combat as the module flag `mandibleFrenzy`: `{ [combatantId]: { round, turn, failedIds: string[] } }`.
 * Foundry's `setFlag` deep-merges objects but replaces arrays, so a later use replaces the earlier ids, and a
 * `-=<combatantId>` key deletes one army's entry. A record is valid only in the round and turn it was written
 * (the army's own turn), so a stale one reads empty even when the end-of-turn clear never ran. Never throws.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
export const MANDIBLE_FRENZY_FLAG = "mandibleFrenzy";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const cleanIds = (ids) => [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id))];

/** Records the ids that failed the army's Mandible Frenzy save this turn (an empty list: it was used, nobody failed).
 * Resolves true when written, false when the write failed. */
export async function recordMandibleFrenzyFailures(combat, combatantId, targetIds) {
  try {
    await combat.setFlag(MODULE_ID, MANDIBLE_FRENZY_FLAG, {
      [combatantId]: { round: combat.round, turn: combat.turn, failedIds: cleanIds(targetIds) },
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: recording the Mandible Frenzy failures failed:`, err?.message ?? err);
    return false;
  }
}

/** The ids recorded for `combatantId` in this round and turn; [] when there is none, it is stale or it is malformed. */
export function mandibleFrenzyFailures(combat, combatantId) {
  try {
    const record = combat?.getFlag?.(MODULE_ID, MANDIBLE_FRENZY_FLAG);
    const entry = isObj(record) ? record[combatantId] : null;
    if (!isObj(entry) || !isNum(entry.round) || !isNum(entry.turn) || !Array.isArray(entry.failedIds)) return [];
    if (entry.round !== combat.round || entry.turn !== combat.turn) return [];
    return cleanIds(entry.failedIds);
  } catch {
    return [];
  }
}

/** Removes `combatantId`'s record (end of the army's turn). Resolves true when nothing is left to clear or it was
 * removed, false when the write failed. */
export async function clearMandibleFrenzyFailures(combat, combatantId) {
  try {
    const record = combat?.getFlag?.(MODULE_ID, MANDIBLE_FRENZY_FLAG);
    if (!isObj(record) || !(combatantId in record)) return true;
    await combat.setFlag(MODULE_ID, MANDIBLE_FRENZY_FLAG, { [`-=${combatantId}`]: null });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2230: clearing the Mandible Frenzy failures failed:`, err?.message ?? err);
    return false;
  }
}
