/**
 * #2023: executing a reviewed grabbed-creature save ability (the table of npc-grab-save.mjs): Take Root, Crush
 * Chitin, Suck Innards. The offer (`grabSaveCandidates` in dungeon-combat.mjs) has already read the target rule;
 * this file runs the basic Fortitude save, the damage, and the per-ability riders. The escalating condition and
 * the kill-at-5 rule are #1684's `drainStep` (used for the condition value and the kill only: Take Root heals on
 * EVERY failure, unlike Drink Blood, so the step's `heals` flag is not used). Every Foundry-touching step is
 * injected (`deps`), so this imports only the pure drain module.
 */
import { drainStep } from "./npc-drain.mjs";
import { GRASP_ABILITY, applySmotheringGrasp } from "./smothering-grasp.mjs"; // #2371
import { REFLECTION_ABILITY, applyMortalReflection } from "./mortal-reflection.mjs"; // #2372
import { GNAW_ABILITY } from "./npc-gnaw.mjs"; // #2730
import { applyGnaw } from "./npc-gnaw-apply.mjs"; // #2730
import { HELD_HEAL_ABILITY } from "./npc-held-heal.mjs"; // #3041
import { applyHeldHeal } from "./npc-held-heal-apply.mjs"; // #3041
import { BORE_ABILITY, applyBoreIntoBrain } from "./bore-into-brain.mjs"; // #2764
import { SIPHON_MIND_ABILITY, applySiphonMind } from "./siphon-mind.mjs"; // #3377
import { PERSISTENT_SIPHON_ABILITY, applyPersistentSiphon } from "./persistent-siphon.mjs"; // #3600
import { TISSUE_SIPHON_ABILITY, applyTissueSiphon } from "./tissue-siphon.mjs"; // #3377
import { CARD_ABILITY, applyWillingCard } from "./willing-card-abilities.mjs"; // #3377
import { DEATH_GRIP_ABILITY, DEVOUR_LIFE_ABILITY } from "./curse-abilities.mjs"; // #2763
import { applyDeathGripCurse } from "./death-curse.mjs"; // #2763
import { applyDevourLife } from "./wasting-curse.mjs"; // #2763
import { FOLLOWUP_ABILITY, applyLastStrikeFollowup } from "./last-strike-followups.mjs"; // #2792, #2794, #2795

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The basic-save damage multiplier: critical failure doubles, failure is full, success halves, critical success none. */
export function basicSaveMultiplier(outcome) {
  switch (outcome) {
    case "criticalFailure": return 2;
    case "failure": return 1;
    case "success": return 0.5;
    default: return 0;
  }
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`:
 *  rollSave(dc) -> { outcome } | null (the target's Fortitude save; null: nothing was rolled and nothing is spent);
 *  rollDamage(formula, type) -> roll; applyDamage(roll, target, { multiplier, bypassResistance? }) -> { dealt };
 *  conditionValue(actor, slug) -> number; applyCondition(target, slug, value) -> true | false | "negated";
 *  kill(target); heal(amount) -> { performed, healed }; applyEffect(target, uuid) -> boolean.
 * Returns `{ performed, text?, tone?, target?, healed?, died?, gmNote? }`; `performed: false` means nothing was spent.
 * Never throws: a failing step is a GM note and the earlier steps stand.
 */
export async function applyGrabSave(ctx, deps) {
  if (ctx.entry?.ability === GRASP_ABILITY) return applySmotheringGrasp(ctx, deps); // #2371
  if (ctx.entry?.ability === REFLECTION_ABILITY) return applyMortalReflection(ctx, deps); // #2372
  if (ctx.entry?.ability === GNAW_ABILITY) return applyGnaw(ctx, deps); // #2730
  if (ctx.entry?.ability === HELD_HEAL_ABILITY) return applyHeldHeal(ctx, deps); // #3041
  if (ctx.entry?.ability === BORE_ABILITY) return applyBoreIntoBrain(ctx, deps); // #2764
  if (ctx.entry?.ability === SIPHON_MIND_ABILITY) return applySiphonMind(ctx, deps); // #3377
  if (ctx.entry?.ability === TISSUE_SIPHON_ABILITY) return applyTissueSiphon(ctx, deps); // #3377
  if (ctx.entry?.ability === PERSISTENT_SIPHON_ABILITY) return applyPersistentSiphon(ctx, deps); // #3600
  if (ctx.entry?.ability === CARD_ABILITY) return applyWillingCard(ctx, deps); // #3377
  if (ctx.entry?.ability === DEATH_GRIP_ABILITY) return applyDeathGripCurse(ctx, deps); // #2763
  if (ctx.entry?.ability === DEVOUR_LIFE_ABILITY) return applyDevourLife(ctx, deps); // #2763
  if (ctx.entry?.ability === FOLLOWUP_ABILITY) return applyLastStrikeFollowup(ctx, deps); // #2792, #2794, #2795
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const base = { target: { id: target.id, name: victim } };
  const notes = [];
  const parts = [];

  const saved = await deps.rollSave(entry.dc);
  if (!saved) return { performed: false };
  const outcome = saved.outcome;
  const failed = outcome === "failure" || outcome === "criticalFailure";
  const multiplier = basicSaveMultiplier(outcome);

  let dealt = null;
  if (multiplier > 0) {
    try {
      const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
      const opts = { multiplier, ...(entry.bypass ? { bypassResistance: entry.bypass.amount } : {}) };
      const res = await deps.applyDamage(roll, target, opts); // dmg-reaction: dep supplied by the NPC ability executors
      dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
      parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage${multiplier === 2 ? " (doubled)" : multiplier === 0.5 ? " (halved)" : ""}`);
    } catch (err) {
      notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${entry.damage.formula} ${entry.damage.type} damage by hand.`);
    }
  } else {
    dealt = 0;
    parts.push(`${victim} takes no damage`);
  }

  let healAmount = 0;
  let died = false;

  if (entry.onFail && failed) {
    const { conditionSlug, start, killAt } = entry.onFail;
    const step = drainStep({ conditions: [{ slug: conditionSlug, start }], killAt, maxDrained: null }, { [conditionSlug]: deps.conditionValue(target.actor, conditionSlug) });
    if (step.kind === "kill") {
      try {
        await deps.kill(target);
        died = true;
        parts.push(`${victim} dies of ${cap(conditionSlug)} ${killAt}`);
      } catch (err) {
        notes.push(`${victim}: ${item.name} would make it ${cap(conditionSlug)} ${killAt} and kill it, but the death could not be applied (${err?.message ?? err}); mark it dead by hand.`);
      }
    } else {
      const value = step.set[conditionSlug];
      let taken = false;
      try {
        taken = (await deps.applyCondition(target, conditionSlug, value)) === true;
      } catch (err) {
        notes.push(`${victim}: could not apply ${cap(conditionSlug)} ${value} (${err?.message ?? err}); add it by hand.`);
        taken = null;
      }
      if (taken) {
        parts.push(`${victim} becomes ${cap(conditionSlug)} ${value}`);
        healAmount = entry.healOnFail ?? 0;
      } else {
        if (taken !== null) notes.push(`${victim}: ${cap(conditionSlug)} ${value} did not take effect; no healing was applied.`);
        parts.push(`${victim} resists the drain`);
      }
    }
  }

  if (entry.acPenaltyOnFail && failed) {
    let ok = false;
    try {
      ok = (await deps.applyEffect(target, entry.acPenaltyOnFail.effectUuid)) === true;
    } catch (err) {
      notes.push(`${victim}: the -2 AC effect failed (${err?.message ?? err}).`);
      ok = null;
    }
    if (ok) parts.push(`${victim} takes ${entry.acPenaltyOnFail.value} circumstance to AC for ${entry.acPenaltyOnFail.rounds} round`);
    else if (ok !== null) notes.push(`${victim}: the ${entry.acPenaltyOnFail.value} circumstance penalty to AC for ${entry.acPenaltyOnFail.rounds} round could not be applied; apply it by hand.`);
  }

  if (entry.healAtDamage) {
    if (dealt === null) notes.push(`${victim}: the damage ${item.name} dealt could not be read; if it was at least ${entry.healAtDamage.threshold}, apply ${entry.healAtDamage.amount} HP of healing to ${nameOf(combatant)} by hand.`);
    else if (dealt >= entry.healAtDamage.threshold) healAmount = entry.healAtDamage.amount;
    else parts.push(`${victim} took ${dealt}, under ${entry.healAtDamage.threshold}: no healing`);
  }

  let healed = null;
  if (healAmount > 0) {
    const hp = combatant.actor?.system?.attributes?.hp ?? {};
    if (!(typeof hp.value === "number" && typeof hp.max === "number")) {
      notes.push(`${nameOf(combatant)}: its HP could not be read; apply ${item.name}'s healing (${healAmount} HP) by hand.`);
    } else {
      const room = Math.max(0, hp.max - hp.value);
      const amount = Math.min(healAmount, room);
      healed = 0;
      if (amount > 0) {
        try {
          const result = await deps.heal(amount);
          if (result?.performed) healed = result.healed ?? amount;
          else notes.push(`${nameOf(combatant)}: could not apply ${item.name}'s healing; apply ${amount} HP by hand.`);
        } catch (err) {
          notes.push(`${nameOf(combatant)}: healing failed (${err?.message ?? err}); apply ${amount} HP by hand.`);
        }
      }
      if (healed > 0) parts.push(`regains ${healed} HP`);
    }
  }

  return {
    performed: true,
    tone: failed ? "success" : "failure",
    ...base,
    ...(healed !== null ? { healed } : {}),
    ...(died ? { died: true } : {}),
    text: parts.join("; "),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
