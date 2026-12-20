/**
 * #2368: what a persistent-damage application "dealt". pf2e turns a bleed (or any persistent) DamageRoll into a persistent-damage condition
 * item inside `actor.applyDamage` (no HP now), and a persistent DamageInstance's `total` is 0 until it is evaluated as persistent (pf2e 8.7.2
 * DamageInstance#total: `persistent && !options.evaluatePersistent` -> 0), so the roll's total reads 0 and the HP delta is 0. Text such as
 * "a creature that takes this damage is Drained 1" still applies once the creature has the condition (a creature immune to bleed never
 * gets one). Pure: no Foundry imports.
 */
import { hasPersistentDamage } from "./drain-blood-rider.mjs"; // pure, no Foundry imports

/** The rolled dice sum of a damage roll (hidden persistent dice included), or 0 when unreadable. */
function rolledDiceSum(roll) {
  let sum = 0;
  for (const die of Array.isArray(roll?.dice) ? roll.dice : []) for (const r of die?.results ?? []) if (Number.isFinite(r?.result) && r.active !== false) sum += r.result;
  return sum;
}

/**
 * The amount to count as dealt for a persistent `damageType` application that moved no HP: 0 when the creature has no such persistent-damage
 * condition (immune, or nothing landed), else the rolled dice (never below 1, as a condition on the creature IS damage taken).
 */
export function persistentDamageTaken(actor, damageType, roll) {
  if (!hasPersistentDamage(actor, damageType)) return 0;
  return Math.max(1, rolledDiceSum(roll));
}
