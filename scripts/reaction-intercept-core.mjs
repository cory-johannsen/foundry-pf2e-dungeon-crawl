/**
 * #963: pure, synchronous decision functions for the reaction interception
 * layer (reaction-intercept.mjs) -- no Foundry access. They reuse #931's own
 * registry gates/policies (`fallbackReaction` picks the highest-priority
 * option whose deterministic policy says yes) so an intercepted decision is
 * exactly the one the retroactive path would have made, minus any model call.
 */
import { acBonusTurnsHitToMiss, degreeOfSuccess, fallbackReaction } from "./npc-reactions.mjs";

const PHYSICAL = Object.freeze(["bludgeoning", "piercing", "slashing"]);
/** Item types whose damage is a physical *attack* (Shield Block's trigger). */
const ATTACK_ITEM_TYPES = Object.freeze(["weapon", "melee"]);

/**
 * AC-bonus reaction to a player's attack roll. `options` are
 * `collectDefensiveReactionOptions` rows for the `targetedByAttack` trigger;
 * `event` is `{ rollTotal, dcValue, natural, outcome }`. Returns
 * `{ option, newDegree, bonus }` only when the highest-priority eligible
 * AC-bonus reaction turns the hit into a miss, else null.
 */
export function decideAcBonus(options, event) {
  const rows = (options ?? []).filter((o) => o?.def?.kind === "acBonus");
  const chosen = fallbackReaction(rows.map((o) => ({ ...o, ctx: { ...o.ctx, ...event } })));
  if (!chosen) return null;
  const bonus = chosen.def.acBonus;
  if (!acBonusTurnsHitToMiss(chosen.ctx, bonus)) return null;
  const newDegree = degreeOfSuccess(Number(event.rollTotal), Number(event.dcValue) + bonus, event.natural ?? null);
  const original = rows.find((o) => o.reactor === chosen.reactor && o.def === chosen.def);
  return { option: original ?? chosen, newDegree, bonus };
}

/** Whether `damage` (a number, or a DamageRoll-like with `instances`) includes physical damage. */
export function hasPhysicalDamage(damageTypes) {
  return (damageTypes ?? []).some((t) => PHYSICAL.includes(String(t)));
}

/**
 * Shield Block against damage being applied. `event`: `{ itemType,
 * damageTypes, incomingDamage }`. Only a physical attack (a weapon/melee item
 * with at least one physical damage instance). Returns the chosen
 * `damageReduction` option or null.
 */
export function decideShieldBlock(options, event) {
  if (!ATTACK_ITEM_TYPES.includes(event?.itemType)) return null;
  if (!hasPhysicalDamage(event.damageTypes)) return null;
  const rows = (options ?? [])
    .filter((o) => o?.def?.kind === "damageReduction")
    .map((o) => ({ ...o, ctx: { ...o.ctx, incomingDamage: event.incomingDamage } }));
  return fallbackReaction(rows);
}

/** Condition negation (Slough Skin): the first option whose policy says yes. */
export function decideConditionNegation(options) {
  const rows = (options ?? []).filter((o) => o?.def?.kind === "conditionNegate");
  return fallbackReaction(rows);
}
