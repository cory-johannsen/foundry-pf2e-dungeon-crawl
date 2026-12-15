/**
 * #2833: a per-creature, per-encounter record that the creature "has taken damage" (Fanatical Frenzy's requirement: "The
 * fanatic has taken damage"). The module had no such record: its readers use `options.damageTaken` inside one update only.
 *
 * pf2e 8.7.2 `applyDamage` writes the HP update with `{ damageTaken: calculateHealthDelta().totalApplied }`, a signed number
 * that counts damage applied to HP AND to temporary HP (a hit fully absorbed by temp HP is a positive number with HP
 * unchanged); healing and an undo of damage are negative. `handleDamageTakenUpdate` (registered once in module.mjs as an
 * `updateActor` handler) writes the actor flag `flags.pf2e-dungeon-crawl.tookDamage = { combatId, round }` for the actor's
 * current combat when that number is positive. The requirement `{ type: "damageTaken" }` is true when the flag's `combatId`
 * is the live combat's id, so the record needs no clearing, survives healing and never leaks into the next encounter.
 *
 * Named limits: damage taken before this module recorded it (before the world loaded the module), off combat, or written
 * straight into HP without the system's `damageTaken` option (a direct HP edit on an NPC) is not counted, EXCEPT the module's own
 * direct writes that deal damage, which call `recordDamageTakenFor` (Share Life's guardian share and host share;
 * tests/damage-taken-direct-writes.test.mjs classifies every direct HP write); a creature damaged
 * in an earlier encounter is not "damaged" in this one (OWNER APPROVAL NEEDED: "has taken damage" read as this encounter).
 */

const MODULE_ID = "pf2e-dungeon-crawl";
export const TOOK_DAMAGE_FLAG = "tookDamage";

const isId = (v) => typeof v === "string" && v !== "";

/** The stored record `{ combatId, round }` of `actor`, or null (the live getFlag, else the stored `flags` object). */
function recordOf(actor) {
  const live = typeof actor?.getFlag === "function" ? actor.getFlag(MODULE_ID, TOOK_DAMAGE_FLAG) : undefined;
  const stored = live ?? actor?.flags?.[MODULE_ID]?.[TOOK_DAMAGE_FLAG];
  return stored !== null && typeof stored === "object" && !Array.isArray(stored) ? stored : null;
}

/** Whether `actor` has taken damage in `combat`: the record's `combatId` is the combat's id. False for no record, another
 * combat's record, no combat or a combat with no id. */
export function hasTakenDamage(actor, combat) {
  if (!isId(combat?.id)) return false;
  return recordOf(actor)?.combatId === combat.id;
}

/** Writes the record when `options.damageTaken` is a positive number and there is a combat. Resolves true when it wrote.
 * Never throws (a failed write is logged). */
export async function recordDamageTaken(actor, options, combat) {
  const taken = options?.damageTaken;
  if (typeof taken !== "number" || !Number.isFinite(taken) || !(taken > 0)) return false;
  if (!isId(combat?.id) || typeof actor?.setFlag !== "function") return false;
  try {
    await actor.setFlag(MODULE_ID, TOOK_DAMAGE_FLAG, { combatId: combat.id, round: Number.isFinite(combat.round) ? combat.round : 0 });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2833: recording damage taken failed:`, err?.message ?? err);
    return false;
  }
}

/** The combat `actor` is fighting in: its own combatant's, else the first combat listing it. */
function combatOf(actor) {
  const own = actor?.combatant?.combat;
  if (own) return own;
  return globalThis.game?.combats?.find?.((c) => Array.from(c?.combatants ?? []).some((cc) => cc?.actor === actor || (actor?.id && cc?.actorId === actor.id))) ?? null;
}

/** Records `amount` damage dealt to `actor` by a direct HP write the module makes itself (such a write carries no `damageTaken`
 * option for an NPC, so the `updateActor` handler never sees it). Same rules as `recordDamageTaken`: a positive finite amount and
 * the actor's combat. Resolves true when it wrote; never throws. */
export async function recordDamageTakenFor(actor, amount) {
  try {
    return await recordDamageTaken(actor, { damageTaken: amount }, combatOf(actor));
  } catch (err) {
    console.error(`${MODULE_ID} | #2833: recording a direct damage write failed:`, err?.message ?? err);
    return false;
  }
}

/** `updateActor`: records damage on the active GM client only (the hook fires on every client; one writer, not one per
 * client). Never throws; resolves true when it wrote. */
export async function handleDamageTakenUpdate(actor, _changes, options) {
  try {
    if (!(options?.damageTaken > 0)) return false;
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM)) return false;
    return await recordDamageTaken(actor, options, combatOf(actor));
  } catch (err) {
    console.error(`${MODULE_ID} | #2833: damage-taken handler failed:`, err?.message ?? err);
    return false;
  }
}
