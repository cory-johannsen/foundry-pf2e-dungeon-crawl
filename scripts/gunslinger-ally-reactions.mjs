/**
 * #2288: three Gunslinger reactions left out of #1880 (pf2e 8.7.2 text, pinned by name AND description hash in npc-reactions.mjs):
 *
 *  - Instant Return (level 16): "Trigger: an enemy misses you with a ranged attack using a type of ammunition appropriate to your
 *    weapon. Requirements: you're wielding an unloaded firearm or crossbow. Interact to load the projectile into your weapon, then
 *    make a Strike with the required weapon against the triggering opponent."
 *  - Fake Out (level 2): "Trigger: an ally is about to use an action that requires an attack roll, targeting a creature within your
 *    weapon's first range increment. Requirements: you're wielding a loaded firearm or crossbow. Make an attack roll to Aid the
 *    triggering attack."
 *  - Redirecting Shot (level 10, fortune): "Trigger: an ally misses with a ranged attack that uses a thrown weapon or ammunition ...
 *    Discharge your firearm and roll a d20. Your ally uses this roll instead of their own, and the attack ignores any bonuses the
 *    target would gain against the attack from lesser or standard cover, as well as the flat check if the target is Concealed."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it. The module's Strike functions call two seams (one line each, in
 * both rollAndApplyStrike and rollAndApplyStrikeAtVariant): `preAttackAssist` before the attack roll (Fake Out's modifier) and
 * `applyAllyAssistReactions` after the roll (Instant Return, Redirecting Shot). The only collaborator that still lives in the core,
 * `rollAndApplyStrikeAtVariant`, arrives through `installAllyReactions`. None of the three feat texts applies a misfire, so none is
 * gated on the owner-pinned misfire rule.
 *
 * Scope (spec): Fake Out and Redirecting Shot act only on attacks the module rolls itself (an AI-controlled ally's Strike); a
 * player's sheet roll has no hook. Instant Return answers an enemy's module-rolled ranged Strike. The enemy ammunition's special
 * effects cannot be read from its attack, so the Instant Return card says to apply them by hand.
 */
import { reactionGmNoteHtml, reactionItemsFor } from "./npc-reactions.mjs";
import { ammoLoaded, findReloadAmmo, maxRangeFeet, wieldedWeapons, isRangedFirearm, firearmFunctional } from "./firearm-state.mjs";
import { canTargetState, stateFor } from "./stealth-detection.mjs";
import { isDownedCharacter, reactionDecisionNote, reloadsWithOneInteract, strikeUsable } from "./combat-primitives.mjs";
import { getReactionUsed, markReactionUsed, isAiSource, pf2eDistanceFeet, hasLineOfSight, combatantOpponents, reloadOneInteract, attackReactionContext } from "./combat-leaves.mjs";
import { isReactionActor } from "./combat-leaves-2.mjs";
import { resolveReactions } from "./combat-leaves-3.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const INSTANT_RETURN_ID = "instant-return";

let core = null;

/** Hands the one core collaborator in: `{ rollAndApplyStrikeAtVariant }` (null clears it). */
export function installAllyReactions(collaborators) {
  core = collaborators ?? null;
}

const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const isMiss = (outcome) => outcome === "failure" || outcome === "criticalFailure";

/** The Strike action (usable now) that fires `weapon`. */
export function strikeForWeapon(actor, weapon) {
  return Array.from(actor?.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon?.id) ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Instant Return
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The weapon Instant Return loads: a wielded, working firearm or crossbow that is unloaded, can be loaded with one Interact (a
 * stack of ammunition appropriate to it is the module's proxy for "a type of ammunition appropriate to your weapon": the enemy's
 * own ammunition is not readable from its attack) and whose maximum range reaches `distanceFeet`. Null when none.
 */
export function instantReturnWeapon(actor, distanceFeet) {
  try {
    return (
      wieldedWeapons(actor).find((w) => {
        if (!isRangedFirearm(w) || !firearmFunctional(w) || ammoLoaded(w) || !reloadsWithOneInteract(actor, w)) return false;
        const ammo = findReloadAmmo(actor, w);
        const range = maxRangeFeet(w);
        return !!ammo && ammo.isMagazine !== true && range !== null && distanceFeet <= range;
      }) ?? null
    );
  } catch {
    return null;
  }
}

/** Whether `reactor` can react at all to an AI-origin trigger (conscious, with a token, the reaction free, may be a player). */
function reactorReady(combat, reactor, source) {
  if (!reactor?.actor || reactor.actor.type !== "character" || !reactor.token || reactor.isDefeated || isDownedCharacter(reactor)) return false;
  if (!isReactionActor(reactor, { allowPlayers: true, sourceIsAi: isAiSource(source) })) return false;
  return !getReactionUsed(combat, reactor.id, combat.round);
}

/** The reactor can see `other` (detection matrix) with a clear line. */
function seesCombatant(combat, reactor, other) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  return canTargetState(stateFor(matrix, other.id, reactor.id)) && hasLineOfSight(combat, reactor.token, other.token);
}

/**
 * Instant Return options for an enemy attack on `target` that missed: `[{ reactor, def, ctx }]` (one, the target itself). `ctxBase`
 * is `attackReactionContext`'s numbers. Needs a Strike (not a spell attack), a ranged attack, a miss, an enemy attacker the target
 * sees, and a loadable weapon (instantReturnWeapon) the attacker is within the maximum range of.
 */
export function collectInstantReturnOptions(combat, attacker, target, ctxBase) {
  try {
    if (!combat || !ctxBase?.isStrike || !ctxBase.isPhysicalRanged || !isMiss(ctxBase.outcome)) return [];
    if (!attacker?.token || !target?.token || attacker.id === target.id) return [];
    if (!reactorReady(combat, target, attacker)) return [];
    if (!combatantOpponents(combat, target).some((c) => c.id === attacker.id)) return [];
    const rows = reactionItemsFor(target.actor).filter(({ def }) => def.triggers.includes("targetedByAttackMiss"));
    if (!rows.length || !seesCombatant(combat, target, attacker)) return [];
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const weapon = instantReturnWeapon(target.actor, pf2eDistanceFeet(target.token, attacker.token, gridSize, gridDistanceFt));
    if (!weapon) return [];
    return rows.map(({ def, item }) => ({
      reactor: target,
      def,
      ctx: { ...ctxBase, item, weaponId: weapon.id, weaponName: weapon.name, summary: `${target.name}: Instant Return, load the ${weapon.name} and Strike ${attacker.name}` },
    }));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2288: collecting Instant Return failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * Executes a chosen Instant Return: everything is re-read now (a player may have taken a while). The load is free (the spec's
 * reading of "Interact to load the projectile", an owner-review point): one round is added to the appropriate ammunition stack and
 * the ordinary one-Interact reload (reloadOneInteract) then takes it, so the Gunslinger's own ammunition is net unchanged. A failed
 * add or reload puts the stack back, spends nothing and returns `{ performed: false }`. Then the Strike at the triggering attacker
 * (variant 0: a reaction Strike has no MAP) and the card. Never throws.
 */
export async function executeInstantReturn(combat, option, attacker, decision = null) {
  const noop = { performed: false, outcome: null };
  try {
    const { reactor, ctx } = option;
    const actor = reactor.actor;
    if (getReactionUsed(combat, reactor.id, combat.round) || reactor.isDefeated || attacker?.isDefeated) return noop;
    const weapon = wieldedWeapons(actor).find((w) => w.id === ctx.weaponId);
    if (!weapon || ammoLoaded(weapon) || !firearmFunctional(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    const ammo = findReloadAmmo(actor, weapon);
    if (!ammo || ammo.isMagazine === true || typeof ammo.update !== "function") return noop;
    const before = Number(ammo.quantity);
    try {
      await ammo.update({ "system.quantity": before + 1 });
    } catch (err) {
      console.warn(`${MODULE_ID} | #2288: Instant Return could not add the round:`, err?.message ?? err);
      return noop;
    }
    const loaded = await reloadOneInteract(actor, weapon.id);
    if (!loaded) {
      try {
        await ammo.update({ "system.quantity": before });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2288: Instant Return could not put the stack back:`, err?.message ?? err);
      }
      return noop;
    }
    await markReactionUsed(combat, reactor.id, combat.round);
    const numbers = "The round loaded is the foe's ammunition: apply any special effects that ammunition would have. The Gunslinger's own ammunition is unchanged.";
    await ChatMessage.create({
      content: `<p><strong>Instant Return:</strong> ${esc(reactor.name)} loads the ${esc(weapon.name)} with ${esc(attacker?.name ?? "the attacker")}'s ammunition and Strikes back. Apply any special effects of the triggering ammunition.</p>${reactionGmNoteHtml(reactionDecisionNote(decision, numbers))}`,
    });
    const strike = strikeForWeapon(actor, weapon);
    let outcome = null;
    if (strike && core?.rollAndApplyStrikeAtVariant) {
      outcome = await core.rollAndApplyStrikeAtVariant(combat, reactor, attacker, strike.slug ?? strike.item?.slug ?? strike.label, 0, { strikeAction: strike });
    }
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: Instant Return failed:`, err?.message ?? err);
    return noop;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The two seams the module's Strike functions call
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Called right after the attack roll and the other triggered reactions, with the outcome they left. Offers the after-the-roll
 * Gunslinger reactions and returns the outcome the Strike resolves with. Never throws.
 */
export async function applyAllyAssistReactions(combat, attacker, target, attackMessage, outcome, strike = null) {
  void strike;
  try {
    if (!combat || !attackMessage || !attacker || !target) return outcome;
    const ctxBase = attackReactionContext(attackMessage, outcome);
    const options = collectInstantReturnOptions(combat, attacker, target, ctxBase);
    if (options.length) {
      await resolveReactions(
        combat,
        { trigger: "targetedByAttackMiss", mover: attacker, options },
        (chosen, decision) => executeInstantReturn(combat, chosen, attacker, decision),
      );
    }
    return outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #2288: the ally-assist reaction check failed:`, err?.message ?? err);
    return outcome;
  }
}
