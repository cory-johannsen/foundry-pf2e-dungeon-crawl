/**
 * #963: pure, synchronous decision functions for the reaction interception
 * layer (reaction-intercept.mjs) -- no Foundry access. They reuse #931's own
 * registry gates/policies (`fallbackReaction` picks the highest-priority
 * option whose deterministic policy says yes) so an intercepted decision is
 * exactly the one the retroactive path would have made, minus any model call.
 */
import { acBonusTurnsHitToMiss, degreeOfSuccess, fallbackReaction } from "./npc-reactions.mjs";
import { adjustAbrogation, adjustFreeMind, adjustGoldenLuck, adjustRealityTwist, saveReactionApplies } from "./npc-reactions-saves.mjs";
import { isMagicalSave, saveBonusOutcome } from "./character-reaction-feats.mjs";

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

/**
 * #3336: Energy Ward (kind `resistTriggeringType`) against damage being applied: the option whose own policy says the roll carries one of its
 * types. `event`: `{ incomingDamage, damageTypes, damageAmounts }`. Any attacker, any item type: the resistance is not about the weapon.
 */
export function decideTriggeringTypeResist(options, event) {
  const rows = (options ?? [])
    .filter((o) => o?.def?.kind === "resistTriggeringType")
    .map((o) => ({ ...o, ctx: { ...o.ctx, incomingDamage: event?.incomingDamage, damageTypes: event?.damageTypes, damageAmounts: event?.damageAmounts } }));
  return fallbackReaction(rows);
}

/** Condition negation (Slough Skin): the first option whose policy says yes. */
export function decideConditionNegation(options) {
  const rows = (options ?? []).filter((o) => o?.def?.kind === "conditionNegate");
  return fallbackReaction(rows);
}

const SAVE_ORDER = Object.freeze(["criticalFailure", "failure", "success", "criticalSuccess"]);

/** #1392: the save reactions whose result is computed from the roll alone (no second roll,
 * no counteract): improve one degree, soften a critical failure, a recomputed +4 / +bonus.
 * Cat's Luck, Shift Fate and Distracting Frolic reroll (#1035's Check.roll path);
 * Capture/Reflect Spell counteract. None of those is ever decided here. */
const DETERMINISTIC_SAVE_DEFS = Object.freeze(["golden-luck", "reality-twist", "abrogation-of-consequences", "free-mind"]);

/** `{ outcome, total?, natural?, note }` for one option, or null when it cannot apply. Pure. */
function savePreview(option, event) {
  const { def, ctx } = option;
  if (def?.kind === "saveBonus") {
    // #1031: the reactor's own magical save only; the circumstance bonus is recomputed against the DC.
    if (!isMagicalSave(event)) return null;
    return saveBonusOutcome(event, { bonus: def.bonus, type: def.bonusType });
  }
  if (!DETERMINISTIC_SAVE_DEFS.includes(def?.id)) return null;
  if (!saveReactionApplies(def.id, event, ctx?.item ?? null)) return null;
  switch (def.id) {
    case "golden-luck": return adjustGoldenLuck(event);
    case "reality-twist": return adjustRealityTwist(event);
    case "abrogation-of-consequences": return adjustAbrogation(event);
    case "free-mind": return adjustFreeMind(event);
    default: return null;
  }
}

/**
 * #1392: the deterministic save-outcome reaction for a save the system rolled, decided BEFORE
 * its chat card exists. `options` are `collectSaveReactionOptions` rows; `event` is
 * `{ outcome, total, natural, dc, saveSlug, traits }`. Highest priority first, the first option
 * whose result moves the degree in the saver's favour wins (an option that would not change the
 * degree is skipped, never spent). Returns `{ option, newDegree, total, natural, note }` or null.
 * Reroll and counteract defs are never chosen. A spent or out-of-reach reactor is the
 * collector's / caller's filter, not decided here.
 */
export function decideSaveAdjustment(options, event) {
  if (!Array.isArray(options) || !event?.outcome) return null;
  const from = SAVE_ORDER.indexOf(event.outcome);
  if (from < 0) return null;
  const rows = [...options].sort((a, b) => (b?.def?.priority ?? 0) - (a?.def?.priority ?? 0));
  for (const option of rows) {
    try {
      if (!option?.def) continue;
      const result = savePreview(option, event);
      const to = SAVE_ORDER.indexOf(result?.outcome);
      if (to > from) return { option, newDegree: SAVE_ORDER[to], total: result.total ?? null, natural: result.natural ?? null, note: result.note ?? null };
    } catch {
      /* an option that throws is skipped */
    }
  }
  return null;
}
