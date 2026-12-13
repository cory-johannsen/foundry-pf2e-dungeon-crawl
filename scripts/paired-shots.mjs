/**
 * #2276: the Gunslinger's Paired Shots (firearm-state.mjs GUNSLINGER_FEATS): "Make two Strikes, one with each of your two ranged
 * weapons, each using your current multiple attack penalty. Both Strikes must have the same target. If both attacks hit, combine
 * their damage and then add any applicable effects from both weapons. You add any precision damage, only once, to the attack of
 * your choice. Combine the damage from both Strikes and apply resistances and weaknesses only once. This counts as two attacks
 * when calculating your multiple attack penalty."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the Strike roll, the
 * turn state, the shield block / ally protection / damage seams, the defeat seam) arrives as `core`, handed in by the dispatch line
 * in executeGunslingerFeat. The pure damage pieces are flurry-of-blows-logic.mjs (#1718: the held-damage combine) plus its
 * precision-once helpers.
 *
 *  - Each Strike is made by its own action (two identical pistols share a slug) at the turn's CURRENT penalty (not one step
 *    further, as Twin Shot Knockdown's second is) and spends its own ammunition through the system's Strike roll. The result
 *    reports the attacks made, so the turn's penalty rises two steps afterwards.
 *  - Each hit's damage is HELD (`extras.onDamage`, as Flurry of Blows and Triangle Shot do) and applied once: both hit -> one
 *    combined roll with one instance per type (resistances and weaknesses once, precision on one hit only); one hit -> that roll
 *    on its own as an ordinary Strike; no hit -> nothing.
 *  - A first hit that alone is certain to defeat the target skips the second Strike (as Flurry does), and nothing is combined.
 */
import { misfireRulePinned, twinShotPair, maxRangeFeet } from "./firearm-state.mjs";
import { buildCombinedDamageRoll, choosePrecisionHit, wouldDefeatTarget } from "./flurry-of-blows-logic.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const PAIRED_SHOTS_KIND = "pairedShots";

const strikerSlugOf = (a) => a.item?.slug ?? a.slug ?? a.label;

/**
 * The two weapons Paired Shots is made with and what it needs of them: `{ weapons, strikes, reach }`, or null. "You're wielding two
 * weapons, each ... a loaded one-handed firearm or crossbow" is `twinShotPair` (exactly two held, one per hand, loaded and working);
 * each needs its own ready Strike (matched by `item.id`, so two identical pistols give two Strikes) and `reach` is the shorter of
 * the two maximum ranges. `strikeUsable` is the module's own Strike filter.
 */
export function pairedShotsPair(actor, strikeUsable) {
  try {
    if (!misfireRulePinned()) return null;
    const weapons = twinShotPair(actor);
    if (!weapons) return null;
    const strikes = weapons.map((w) => (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === w.id));
    const ranges = weapons.map(maxRangeFeet);
    if (strikes.some((st) => !st) || ranges.some((r) => r === null)) return null;
    return { weapons, strikes, reach: Math.min(...ranges) };
  } catch {
    return null;
  }
}

/** The vocabulary summary line. */
export function pairedShotsSummary({ itemName, foeLabel, weaponNames }) {
  const [a, b] = weaponNames;
  return `${itemName} (2 actions): shoot ${foeLabel} once with each of your ${a} and ${b}, each at your current multiple attack penalty; if both hit, their damage is combined (precision added once, resistances and weaknesses applied once), and it counts as two attacks for your multiple attack penalty`;
}

/**
 * Executes a Paired Shots pick: `candidate` carries `weaponId` and `secondWeaponId` (the pair the offer named) and `targetId`;
 * `ctx` is `{ target, feet, noop }` (the combatant, its distance and the "nothing happened" result); `core` the collaborators from
 * dungeon-combat.mjs: `{ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, resolveShieldBlockForHit,
 * resolveAllyProtection, applyDamageWithProtection, applyDefeatIfReducedToZero, HIT_TONES, REACH_EPSILON }`. Everything is re-read
 * now (the pair, the Strikes, the range); a pick that no longer holds returns `noop` and spends nothing.
 */
export async function executePairedShots(combat, combatant, candidate, now, ctx, core) {
  const { target, feet, noop } = ctx;
  const pair = pairedShotsPair(combatant.actor, core.strikeUsable);
  if (!pair || pair.weapons[0].id !== candidate.weaponId || pair.weapons[1].id !== candidate.secondWeaponId) return noop;
  if (feet > pair.reach + core.REACH_EPSILON) return noop;
  const { mapIncrement } = core.getAgentTurnState(combat, combatant.id);
  const held = [];
  const heldBy = [];
  const outcomes = [];
  const strikeRecords = [];
  const results = [];
  for (let i = 0; i < 2; i++) {
    if (target.isDefeated || combatant.isDefeated) break;
    if (i > 0 && held.length && wouldDefeatTarget(target.actor, held[0].roll)) break;
    const strike = pair.strikes[i];
    const extras = { strikeAction: strike, onDamage: async (roll, outcome) => { held.push({ roll, outcome }); heldBy.push(i); return true; } };
    // Both Strikes use the turn's current penalty: no `+ i`.
    const outcome = (await core.rollAndApplyStrikeAtVariant(combat, combatant, target, strikerSlugOf(strike), mapIncrement, extras)) ?? null;
    if (outcome === null) {
      if (i === 0) return noop; // nothing was spent
      break;
    }
    outcomes.push(outcome);
    strikeRecords.push({ slug: strikerSlugOf(strike), targetId: target.id, outcome });
    results.push({ targetId: target.id, text: `${pair.weapons[i].name}: ${outcome}`, tone: core.HIT_TONES.has(outcome) ? "success" : "failure" });
  }
  const notes = [];
  if (held.length) {
    try {
      const bothHit = held.length === 2;
      const precisionIndex = bothHit ? choosePrecisionHit(held.map((h) => h.outcome)) : undefined;
      const combined = await buildCombinedDamageRoll(held, {
        DamageRoll: globalThis.CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"),
        targetActor: target.actor,
        userId: globalThis.game.userId,
        precisionIndex,
      });
      const outcome = held.some((h) => h.outcome === "criticalSuccess") ? "criticalSuccess" : "success";
      const shieldBlock = await core.resolveShieldBlockForHit(combat, combatant, target, combined);
      const protection = await core.resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(combined.total) || 0, allowNpc: true });
      await core.applyDamageWithProtection(target.actor, {
        damage: combined,
        token: target.token,
        outcome,
        ...(shieldBlock ? { shieldBlockRequest: true } : {}),
      }, protection);
      await core.applyDefeatIfReducedToZero(target);
      results.push({
        targetId: target.id,
        text: bothHit
          ? `Both Strikes hit: ${combined.total ?? "?"} combined damage; precision damage added once, to the ${pair.weapons[heldBy[precisionIndex]].name} Strike (${held[precisionIndex].outcome === "criticalSuccess" ? "a critical hit" : "the first Strike"}); resistances and weaknesses applied once`
          : `${pair.weapons[heldBy[0]].name} hit: ${combined.total ?? "?"} damage, applied as an ordinary Strike`,
        tone: "success",
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #2276: ${now.item.name}'s damage failed:`, err?.message);
      notes.push(`${now.item.name}: the damage could not be applied (${err?.message}) -- apply the damage rolls by hand`);
    }
  }
  return { performed: true, attacks: strikeRecords.length, strikeRecords, results, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
