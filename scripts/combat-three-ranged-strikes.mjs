/**
 * #1754: an AI Monk's Triangle Shot (a `threeRangedStrikes` feat, Monk 18):
 * "Make three ranged Strikes against a single target with the required weapon,
 * each using your current multiple attack penalty, and you take an additional
 * -2 penalty. This counts as two attacks ... combine the attacks' damage ...
 * Stunning Blows applies ... If all three Strikes hit, the target takes 3d6
 * persistent bleed damage."
 *
 * Lives outside dungeon-combat.mjs (#2388): the collaborators that still live
 * there come in as `deps`, so this module never imports the core. The player's
 * path is triangle-shot.mjs; both share triangle-shot-logic.mjs.
 *
 *  - The three Strikes use ONE mapIncrement; the -2 is the feat's own
 *    `triangle-shot` RollOption + FlatModifier, switched on by the roll option.
 *  - Each hit's damage is HELD (rollAndApplyStrikeAtVariant's `onDamage` hook)
 *    and applied once as one roll with one instance per damage type, so
 *    resistances and weaknesses apply once to the total (the Flurry mechanism,
 *    see flurry-of-blows.mjs).
 *  - The bleed is a persistent DamageRoll applied through applyDamage after the
 *    combined damage (a target defeated by it gets none).
 *  - Stunning Blows runs once with the three outcomes.
 *  - No stance, no line of sight or no bow in range: nothing is spent.
 */
import { anySegmentSees, nearestSquares } from "./troop-reach.mjs"; // #4441
import { buildCombinedDamageRoll } from "./flurry-of-blows-logic.mjs";
import { totalHitPoints, resolveStunningBlows } from "./stunning-blows.mjs";
import {
  TRIANGLE_SHOT_OPTION, inMonasticArcherStance, allThreeHit, wouldDefeatHeld, isStanding, pickBowStrike, applyBleedWith,
} from "./triangle-shot-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * The core collaborators `core` (what dungeon-combat.mjs hands over): hasLineOfSight, chebyshevSquares,
 * strikeUsable, actionReachSquares, spendTargetedFeatUse, getAgentTurnState, rollAndApplyStrikeAtVariant,
 * resolveShieldBlockForHit, resolveAllyProtection, applyDamageWithProtection, applyDefeatIfReducedToZero,
 * strikeResultText, strikeTone. The rest are derived here unless `core` already carries them (tests):
 * bowStrikeActionFor, applyBleed(target), resolveStunning(args).
 */
function withDefaults(core) {
  return {
    bowStrikeActionFor: (actor, distanceSquares, gridDistanceFt) => bowStrikeActionOf(actor, distanceSquares, gridDistanceFt, core),
    applyBleed: (target) => applyBleedWith(target, globalThis.CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll")),
    resolveStunning: resolveStunningBlows,
    ...core,
  };
}

/** The best ready, usable bow Strike reaching a target `distanceSquares` away, or null. */
function bowStrikeActionOf(actor, distanceSquares, gridDistanceFt, core) {
  return pickBowStrike((actor?.system?.actions ?? []).filter((a) => core.strikeUsable(a)), distanceSquares, {
    reachOf: (a) => core.actionReachSquares(a, gridDistanceFt),
  });
}

/** The offer filter: the actor is in the stance and has a usable bow Strike in range of the opponent. */
export function threeRangedStrikesOffered(actor, distanceSquares, gridDistanceFt, core) {
  return inMonasticArcherStance(actor) && !!bowStrikeActionOf(actor, distanceSquares, gridDistanceFt, core);
}

export async function executeThreeRangedStrikes({ combat, combatant, item, descriptor, target }, core) {
  const deps = withDefaults(core);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!anySegmentSees(combatant, target, (a, b) => deps.hasLineOfSight(combat, a, b))) return { performed: false };
  if (!inMonasticArcherStance(combatant.actor)) return { performed: false };
  const distance = nearestSquares(combatant, target, gridSize, deps.chebyshevSquares); // #4441
  const action = deps.bowStrikeActionFor(combatant.actor, distance, gridDistanceFt);
  if (!action) return { performed: false };
  await deps.spendTargetedFeatUse(item);
  const actionSlug = action.item?.slug ?? action.slug ?? action.label;
  const mapIncrement = deps.getAgentTurnState(combat, combatant.id).mapIncrement;
  const held = [];
  const extras = {
    rollOptions: [TRIANGLE_SHOT_OPTION],
    onDamage: async (roll, outcome) => { held.push({ roll, outcome }); return true; },
  };
  const outcomes = [];
  for (let i = 0; i < descriptor.params.count; i++) {
    if (target.isDefeated || combatant.isDefeated) break;
    if (i > 0 && held.length && wouldDefeatHeld(target.actor, held.map((h) => h.roll))) break;
    outcomes.push((await deps.rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement, extras)) ?? null);
  }
  const gmLines = [];
  const hpBefore = totalHitPoints(target.actor); // Stunning Blows needs the damage that really got through
  let damageApplied = false;
  if (held.length) {
    try {
      const combined = await buildCombinedDamageRoll(held, {
        DamageRoll: globalThis.CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"),
        targetActor: target.actor,
        userId: globalThis.game.userId,
      });
      const outcome = held.some((h) => h.outcome === "criticalSuccess") ? "criticalSuccess" : "success";
      const shieldBlock = await deps.resolveShieldBlockForHit(combat, combatant, target, combined);
      const protection = await deps.resolveAllyProtection(combat, combatant, target, { allowNpc: true, allowPlayers: true, incomingDamage: Number(combined.total) || 0 });
      await deps.applyDamageWithProtection(target.actor, {
        damage: combined,
        token: target.token,
        outcome,
        ...(shieldBlock ? { shieldBlockRequest: true } : {}),
      }, protection);
      damageApplied = true;
      await deps.applyDefeatIfReducedToZero(target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1754: ${item.name}'s combined damage failed:`, err?.message);
      gmLines.push(`${item.name}: the combined damage could not be applied (${err?.message}) -- apply the damage rolls by hand`);
    }
  }
  // The rider: only when all three Strikes hit and the target still stands after the combined damage.
  let bleedText = null;
  if (damageApplied && allThreeHit(outcomes) && isStanding(target)) {
    try {
      if (await deps.applyBleed(target)) bleedText = `${descriptor.params.bleed} persistent bleed`;
    } catch (err) {
      console.error(`${MODULE_ID} | #1754: ${item.name}'s bleed failed:`, err?.message);
      gmLines.push(`${item.name}: the persistent bleed failed (${err?.message}) -- apply ${descriptor.params.bleed} persistent bleed by hand`);
    }
  }
  // Stunning Blows -- never throws (resolveStunningBlows logs and swallows).
  const stun = damageApplied
    ? await deps.resolveStunning({
        combat, monk: combatant, target, outcomes,
        appliedDamage: hpBefore - totalHitPoints(target.actor),
        agentControlled: true,
      })
    : { fired: false };
  const text = [deps.strikeResultText(outcomes), bleedText, stun.fired ? stun.text : null].filter(Boolean).join("; ");
  return {
    performed: true,
    attacks: 2, // "This counts as two attacks when calculating your multiple attack penalty."
    strikeOutcomes: outcomes,
    text,
    tone: deps.strikeTone(outcomes),
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
}
