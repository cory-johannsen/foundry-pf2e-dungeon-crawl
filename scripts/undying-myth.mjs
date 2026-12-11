/**
 * #1675: Undying Myth. This pure module holds the NPC Mythic Point helpers
 * (and, from the heal-table task on, the reviewed heal table). It does not
 * loosen `mythic-points.mjs`: that module's helpers are character-only and its
 * existing callers rely on that.
 *
 * NPC Mythic Point store. pf2e 8.7.2 (`pf2e.mjs` ~line 37858) derives an NPC's
 * `system.resources.mythicPoints` as `{ value: stored ?? 3, max: 3 if the actor
 * has the "mythic" trait else 0 }`. There is no NPCSystemData schema class and
 * `template.json` does not declare `mythicPoints`, so an NPC's `system` is a
 * free-form object and a stored `value` should persist. That was NOT verified
 * against a live world when this was written (the live persistence check is
 * left to the verifier). So `spendAllNpcMythic` writes the field, then re-reads
 * the actor; if the value did not stick it records the spend in the module flag
 * `flags.pf2e-dungeon-crawl.mythicSpent`, which `npcMythicPoints` subtracts
 * from the derived value and `resetNpcMythicSpent(combat)` clears at combat
 * end. Callers never see which store was used.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const PATH = "system.resources.mythicPoints.value";
const FLAG_PATH = `flags.${MODULE_ID}.mythicSpent`;
const FLAG_UNSET_PATH = `flags.${MODULE_ID}.-=mythicSpent`;

function spentFlag(actor) {
  const n = Number(actor?.flags?.[MODULE_ID]?.mythicSpent);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * `{ value, max }` for an NPC with a Mythic Point pool (max > 0): the derived
 * value clamped to 0..max, minus any `mythicSpent` flag. Null for a character
 * (those keep `mythic-points.mjs`), a non-mythic NPC and anything else.
 */
export function npcMythicPoints(actor) {
  if (actor?.type !== "npc") return null;
  const res = actor.system?.resources?.mythicPoints;
  const max = Number(res?.max);
  if (!Number.isFinite(max) || max <= 0) return null;
  const raw = Number(res?.value);
  const stored = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), max) : 0;
  return { value: Math.max(0, stored - spentFlag(actor)), max };
}

/** Whether `actor` is a mythic NPC holding at least 1 point. */
export function canSpendAllNpcMythic(actor) {
  const pts = npcMythicPoints(actor);
  return !!pts && pts.value >= 1;
}

/**
 * Spends every point. Resolves `{ before, after: 0 }`, or null when the actor
 * has none (no write). A failed write rejects and nothing was spent. Writes the
 * system field first and re-reads; if the points did not drop to 0 (the derived
 * value snapped back) the rest is recorded in the `mythicSpent` flag.
 */
export async function spendAllNpcMythic(actor) {
  const pts = npcMythicPoints(actor);
  if (!pts || pts.value < 1) return null;
  const before = pts.value;
  await actor.update({ [PATH]: 0 });
  const left = npcMythicPoints(actor)?.value ?? 0;
  if (left > 0) await actor.update({ [FLAG_PATH]: spentFlag(actor) + left });
  return { before, after: 0 };
}

/** Clears the fallback `mythicSpent` flag on every combatant actor that has one. Never throws. */
export async function resetNpcMythicSpent(combat) {
  for (const c of Array.from(combat?.combatants ?? [])) {
    const actor = c?.actor;
    if (!actor || !spentFlag(actor)) continue;
    try {
      await actor.update({ [FLAG_UNSET_PATH]: null });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1675: could not reset mythicSpent on ${actor.name ?? actor.id}:`, err?.message ?? err);
    }
  }
}
