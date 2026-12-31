/**
 * #2728 PR 8 of the recursive-group series: layer 23 of scripts/dungeon-combat.mjs, moved here verbatim -- the strike executors:
 * startCombatForRoom / startCombatForEncounterId, the manual strike damage and marked strike rolls, the NPC trample, stride-strike and
 * move-strike executors, equipment and area-save strikes, the area-save and breath-weapon casts, killCombatant, the spellshape effects
 * with their module-level spellshapeDeps / setSpellshapeDeps, and their *_CORE host tables.
 * No recursive-group seam function lives here (all eight registerSeam calls stay in the core).
 * Everything below depends only on non-core modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { onceRoll } from "./area-damage-once.mjs"; // #4485
import { nearestSquares, anySegmentSees } from "./troop-reach.mjs"; // #4441
import { withControlExtras } from "./technology-control-combat.mjs"; // #2340
import { breathDamageRollFormula } from "./breath-multi-damage.mjs"; // #2096
import { isMistEscapeActive } from "./mist-escape.mjs"; // #2127
import { applyHpLoss } from "./hp-loss.mjs"; // #3797
import { readForces, recordAttack } from "./force-hostility.mjs";
import { largerTempHp } from "./aura-linked-save.mjs";
import { applyTrackedDamage, withOwnDamage, hasOffGuard, attackSawOffGuard, noteStrikeOffGuard } from "./npc-own-event.mjs"; // #1699, #1701
import { landDiver } from "./npc-powerful-dive.mjs"; // #2397
import { executeDiveOnHit, heldIdsOf } from "./npc-powerful-dive-execute.mjs"; // #2397
import { teleportAdjacentLive } from "./shadow-chain-runtime.mjs"; // #2758
import { alliesOf as isolationAlliesOf, isolate as isolateFromAllies } from "./isolating-lash.mjs"; // #2758
import { applyControlOutcome } from "./controlled-creature.mjs"; // #2965
import { resolveDrainBloodRider } from "./drain-blood-rider.mjs"; // #2369, #2368
import { resolveAttachRider } from "./attach-rider.mjs"; // #2738
import { resolveStrikeExposureRider } from "./strike-exposure-rider.mjs"; // #3665
import { applyDemoralizeOnHit } from "./demoralize-on-hit.mjs"; // #2691
import { getCarryTable } from "./npc-carry.mjs";
import { doubleOnCrit, applyGrabOnHit, applyChargeExtraDamage, applyMoveBonusDamage, applyStrikeDamageBonus, applyPostHitSave, splitStrides, runStrideStrikes, runMoveStrikes, withMoveBonusDamage } from "./npc-move-trailing.mjs";
import { trampleSetAlong, trampleSegmentsAlong, trampleMultiplier, describeTrampleResult, TRAMPLE_OUTCOME_TEXT } from "./npc-trample.mjs";
import { hasOrgansAndMuscle, woundEffects, markRendDamage, REND_ROLL_OPTION } from "./surgical-wound.mjs";
import { applyEquipmentDamage } from "./strike-equipment-riders.mjs";
import { bestMoveMode } from "./hear-and-understand.mjs";
import { createTimedEffectFromRules } from "./save-outcome-effects.mjs";
import { getCreatureLog } from "./creature-events.mjs"; // #1688
import { stepCostOf } from "./pathfinding.mjs";
import { footprint } from "./placement.mjs";
import { createZone, withZoneTargetToggle } from "./prose-zones.mjs";
import { SOLIDIFY_MARKER } from "./area-move.mjs";
import { playStrikeSound, playSpellSaveSound } from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import { postStrikeRiderReminder, postCriticalSpecializationReminder, resolveGrabRider, resolveTailImpalement, resolveKnockdownRider, resolveAthleticsRider, PUSH_RIDER_SLUGS } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { placeSpellRegion } from "./spell-region.mjs"; // #2115
import { arcaneCascadeBonus, devastatingDamage, spellFirstDamageType } from "./spellstrike.mjs";
import { isSpellstrikeCharged, recordSpellstrikeCharge } from "./agent-feature-state.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { applyChaoticEffect } from "./chaotic-spell.mjs"; // #2163
import { canSpendMythic, gainMythic, spendMythic } from "./mythic-points.mjs";
import { rageFinishExecutors } from "./furious-finish-steps.mjs"; // #3318
import { selfCheckExecutors } from "./sacred-defense.mjs"; // #3338
import { applyApproximate, resolveFeatDC, runSequence, sequenceRequirementsHold } from "./feat-action-sequences.mjs";
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { isHitOutcome, degreeOfSuccess } from "./npc-reactions.mjs";
import { buildCombinedDamageRoll, wouldDefeatTarget } from "./flurry-of-blows-logic.mjs"; // #1718
import { resolveStunningBlows, totalHitPoints } from "./stunning-blows.mjs"; // #1751
import { pistolStrafe } from "./rocketing-strafe-pistol.mjs"; // #2317
import { applyAllyAssistReactions, preAttackAssist } from "./gunslinger-ally-reactions.mjs"; // #2288
import { applyLevelGate, chooseTinkerDamageType, TINKER_FLAG } from "./npc-check-heal.mjs"; // #1176
import { strikeOrigin } from "./troop-strike-origin.mjs"; // #4384
import { segmentLabel, createCopiesOnEachSegment, segmentViews } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { fanOutByTokenIds } from "./troop-area-fanout.mjs"; // #4432
import { MODULE_ID, combatantAllies, REACH_EPSILON, resolveAutoHitAreaTiers, actionItemSlug, actorActionItems, findAttackMessageForDamage, actorHasCondition, localizeKey, strikeUsable, spendFirearmRound, isMeleeStrikeAction, tokenCell, sameSideAs, beginDamageBy, strikeSoundContext, ensureImpaleTable, computeChargeDistance, strikeDamageType, resolveChargeRider, resolveCombatantName, NPC_STRIKE_HIT_TEXT, strikeTone, SAVE_OUTCOME_TEXT, actorHpPool, isActiveGmClient, applyNpcSelfHeal, writeLargerTempHp, rollSkillAgainstDc, spendTargetedFeatUse, HIT_TONES, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { combatantsSee, isModuleCombat, maybeBreakStakePick, maybeRevealGoDark, combatantOpponents, lightFlatCheckMisses, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, resolveAreaSpellTiers, setAbilityRecharge, computeConePlacements, computeAreaPlacements, featGatingTraits, hasLineOfSight, deathHandledRounds, freeDeathCancelOffer, drawCriticalCardForStrike, applyBestiaryEffect, strikeResultText, getNpcAbilityImmunityUntil, agentSelfEffectSource, tinkerFallbackEffectSource, applyStakePickRepair, sequenceApproximateDeps } from "./combat-leaves.mjs"; // #2388
import { strikeInReach, isAbilityRecharged, unarmedStrikeActionFor, sequenceWeaponMatches, twinFeintStrikePair, getAgentTurnState, saveAreaFor, beginCarryOrRelease, npcMoveStrikeActions, npcMoveStrikeFrom, trampleParties, inStrikeReach, creaturesInEmanation, areaGeometryNote, shapeGeometryNote, creaturesInShapeAt, strikeReachingTokens, strikeTargetToken } from "./combat-leaves-2.mjs"; // #2388
import { detectableOpponents, applyDamageWithProtection, resolveCheckHealTargets, coverInputFor, strideStrikeActions, npcStrikeActions } from "./combat-leaves-3.mjs"; // #2388
import { combatantTargets, resolveOpponentForTurn, applyTargetedByAttackReactions, pushTokenAway, collectDeathReactionOptions, moveSaveSetOpts, finishCarry, planPostureWalk, planNpcTrample, applyPushOnHit } from "./combat-leaves-4.mjs"; // #2388
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { applyConditionWithReactions, rollSaveWithReactions, withCoverBonus, applyOtherTriggeredReactions, resolveShieldBlockForHit, runPassiveEquipmentRiders, demoralizeOnHitDeps } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, resolveAllyProtection, drainBloodRiderDeps, afflictionDeps, applyNpcAbilityDegree, CHAOTIC_CORE } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { applyBasicSaveDamage, finishDamageBy, runDispellingStrikeRider, rollSharedDamageAndSaves, castSpellEntry } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { interceptSpellCasting, rollAndApplyStrikeAtVariant, npcStrikeSeries } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, strideByPosture, startCombat, stepToward, walkNpcMoveSteps, npcFlyAfterStrike, sequenceStepExecutors, raiseCoordinatedCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

// #93 pre-flight fix (Step 3d): renamed from startCombatForSlot/
// getCombatForSlot — purely a name change, both are already generic
// (scene, value) pass-throughs that never do arithmetic on the value, so
// this is safe now that the value is a room id string instead of an
// integer physicalSlot. The `dungeonSlot` flag NAME is unchanged (see
// dungeon-scene.mjs's buildPopulateAndUnlockGraphNode).
export const startCombatForRoom = (scene, slot) =>
  startCombat(scene, "dungeonSlot", slot);
export const startCombatForEncounterId = (scene, encounterId, { forces = null, loot = null, participants = null } = {}) =>
  startCombat(scene, "encounterId", encounterId, { forces, loot, ...(participants ? { participants } : {}) });

/** #47 (split out by #931): applies a human's manual Strike damage roll to
 * its stored target, then the critical-deck card and the applied marker. */
async function applyManualStrikeDamage(combat, message, attacker, target, { shieldBlock = false } = {}) {
  const context = message.flags?.pf2e?.context ?? {};
  const damageRoll = message.rolls?.[0];
  if (!damageRoll || !target?.actor) return;
  const protection = await resolveAllyProtection(combat, attacker, target, { incomingDamage: Number(damageRoll.total) || 0, allowNpc: true }); // #962/#1030, #1887
  await applyDamageWithProtection(target.actor, {
    damage: damageRoll,
    token: target.token,
    outcome: context.outcome,
    ...(shieldBlock ? { shieldBlockRequest: true } : {}),
  }, protection);
  await applyDefeatIfReducedToZero(target);

  // #92: a player's own manual Strike goes through this hook instead of
  // rollAndApplyStrike, which already draws a Critical Hit/Fumble Deck card
  // on criticalSuccess/criticalFailure via drawCriticalCardForStrike --
  // this closes that same gap here. Unlike rollAndApplyStrike, this hook
  // never rolled the Strike itself, so it has no live `strike` action
  // object to hand drawCriticalCardForStrike. Read both functions: the only
  // field either of them ever reads off `strike` is `strike.item` (the
  // weapon), so `message.item` -- PF2e's own ChatMessagePF2e getter,
  // resolving straight to the live weapon Item off the attacker's actor via
  // the message's own stored origin flag, not a stale clone -- is exactly
  // enough to rebuild a strike-shaped `{ item }` and the `soundContext`
  // shape (`damageType`/`isRanged`) drawCriticalCardForStrike needs,
  // mirroring strikeSoundContext's own damageType derivation above. A
  // missing/unresolvable item is a soft no-op, matching this module's
  // existing "a missing compendium/item shouldn't break combat resolution"
  // philosophy (see drawAndApplyCriticalCard's own doc comment).
  if (
    context.outcome === "criticalSuccess" ||
    context.outcome === "criticalFailure"
  ) {
    const weaponItem = message.item ?? null;
    if (weaponItem) {
      const strike = { item: weaponItem };
      const damageRolls = Object.values(weaponItem.system?.damageRolls ?? {});
      const soundContext = {
        isRanged: !!weaponItem.isRanged,
        damageType:
          weaponItem.system?.damage?.damageType ??
          damageRolls[0]?.damageType ??
          null,
      };
      // #976: the damage message carries no natural-die info of its own
      // (confirmed live -- no `check:total:natural:*` option, no d20), so
      // the natural face comes from the matching attack-roll message.
      await drawCriticalCardForStrike(
        context.outcome,
        strike,
        soundContext,
        attacker,
        target,
        naturalD20(findAttackMessageForDamage(message)?.rolls?.[0]),
      );
    }
  }

  // Marks the source message resolved so PF2e's own chat-card Apply Damage
  // button (still rendered — this hook never replaces the card) shows as
  // already-applied instead of staying live, which is exactly the double
  // -application this hook's own appliedDamage guard above expects to be
  // able to detect on a later duplicate message.
  await message.update({
    "flags.pf2e.appliedDamage": { uuid: target.actor.uuid },
  });
}

/** #959 fallback: a creature the PF2e system already marked defeated at 0 HP
 * (damage applied outside this module's own seam) that still has a death
 * reaction to run. Undoes the automatic defeat, then runs the same seam
 * (which re-applies defeat unless Ferocity cancels it). */
async function maybeRunDeathReactionAfterSystemDefeat(combat, combatant) {
  if (!combatant.isDefeated || combatant.actor?.type === "character") return;
  // #2127: damage outside the seam while in mist form: the system's defeat is undone, nothing else runs.
  if (isMistEscapeActive(combatant.actor)) return void (await combatant.toggleDefeated({ to: false }));
  if (!(await freeDeathCancelOffer(combatant, { allowDefeated: true }))) {
    if (deathHandledRounds(combat, combatant.id).has(combat.round)) return;
    if (!collectDeathReactionOptions(combat, combatant, { allowDefeated: true }).length) return;
  }
  await combatant.toggleDefeated();
  await applyDefeatIfReducedToZero(combatant);
}

async function rollAndApplyStrikeMarked(combat, combatant, target) {
  // #551: only a strike whose reach covers the current distance may roll;
  // out of reach after a short/blocked move is normal here, so stay silent.
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const strike = combatant.actor?.system?.actions?.find(
    (a) =>
      strikeUsable(a) &&
      strikeInReach(combatant, target, a, gridSize, gridDistanceFt).inReach,
  );
  if (!strike) return null;
  // #1083: retaliation is recorded only for an attack that actually proceeds.
  if (readForces(combat)) await recordAttack(combat, combatant, target);
  // #1424: a concealed (DC 5) / hidden (DC 11) target needs a flat check first.
  if (await lightFlatCheckMisses(combat, combatant, target)) return "failure";

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });

  try {
    const origin = strikeOrigin(combat, combatant, target, strike, { coverInputFor, reachingTokens: (tokens, tgt) => strikeReachingTokens(combat, strike, tokens, tgt, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5), targetTokenFor: (from, tgt) => strikeTargetToken(combat, strike, from, tgt, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5) }); // #4384: a troop attacks from the segment that flanks / has the least cover
    return await withZoneTargetToggle(combat, combatant, target, () => withCoverBonus(combat, origin.attacker, target, async () => {
      const targetRef = { document: origin.targetToken ?? target.token }; // #4450: a troop target's nearest in-reach segment
      const offGuardBefore = hasOffGuard(target.actor); // #1699: read before the roll and its riders
      await origin.strike.variants[0].roll({ target: targetRef, createMessage: true, ...(await preAttackAssist(combat, combatant, target, withControlExtras(combat, combatant, target, null))) }); // #2288, #2340
      // #976: capture the attack message itself right here -- the rider
      // resolution below can post further chat messages before the card
      // draw, so a later `.at(-1)` would no longer be the attack roll.
      const attackMessage = game.messages.contents.at(-1);
      noteStrikeOffGuard(combatant.id, target.id, offGuardBefore || attackSawOffGuard(attackMessage)); // #1701
      // #931: an AC-bonus reaction (Wing Deflection, ...) may turn this hit
      // into a miss before any rider, card or damage resolves.
      const acOutcome = await applyTargetedByAttackReactions(
        combat,
        combatant,
        target,
        attackMessage,
        attackMessage?.flags?.pf2e?.context?.outcome ?? null,
      );
      // #961: attack-triggered counter-Strikes (Tail Lash, Avenging Bite, ...)
      // -- a retroactive penalty may likewise turn the hit into a miss.
      const outcome = await applyAllyAssistReactions(combat, combatant, target, attackMessage, await applyOtherTriggeredReactions(combat, combatant, target, attackMessage, acOutcome), strike); // #2288
      await maybeBreakStakePick(combatant.actor, strike.item, outcome); // #1249
      await maybeRevealGoDark(combatant.actor, strike.item); // #1394
      const natural = naturalD20(attackMessage?.rolls?.[0]);
      const soundContext = strikeSoundContext(strike, target, attackMessage);
      playStrikeSound(outcome, soundContext);
      await postStrikeRiderReminder(combatant, strike, outcome);
      await resolveGrabRider(combatant, target, strike, outcome, combat);
      await ensureImpaleTable(combatant); // #1863: Tail Impalement
      await resolveTailImpalement(combatant, target, strike, outcome, combat, getCarryTable());
      await resolveKnockdownRider(combatant, target, strike, outcome);
      await resolveDrainBloodRider(combat, combatant, target, strike, outcome, drainBloodRiderDeps(combat, combatant)); // #2369
      await resolveAttachRider(combat, combatant, target, strike, outcome); // #2738
      await resolveStrikeExposureRider(combat, combatant, target, strike, outcome, { afflictions: afflictionDeps }); // #3665
      await resolveAthleticsRider(combatant, target, strike, outcome, {
        slugs: PUSH_RIDER_SLUGS,
        saveKey: "fortitude",
        label: "Push",
        onSuccess: async (rollOutcome) => {
          const distanceSquares = rollOutcome === "criticalSuccess" ? 2 : 1;
          await pushTokenAway(combat, combatant, target, distanceSquares);
          return `target is pushed ${distanceSquares * 5} feet away`;
        },
      });
      const damageMultiplier = await drawCriticalCardForStrike(
        outcome,
        strike,
        soundContext,
        combatant,
        target,
        natural,
      );
      if (outcome === "success" || outcome === "criticalSuccess") {
        let dealtRoll = null;
        let shieldBlocked = false; // #1051: Rust breaks a metal shield that blocked
        const damageRoll = await rollStrikeDamage(strike, {
          target: targetRef,
          outcome,
          createMessage: true,
        });
        if (damageRoll) {
          // #61: a critical-deck card's own Triple/Double-damage text
          // (e.g. "Disembowel", "Corrosive") is a card-drawn Hit-deck
          // effect, only ever drawn here on outcome === "criticalSuccess"
          // -- #1284: on a crit the roll above came from strike.critical() (via
          // rollStrikeDamage), so PF2e's own doubling is already in it; a
          // card's "double damage" (damageMultiplier 2) is therefore exactly
          // that doubling, no extra scaling needed.
          // Only "triple damage" (damageMultiplier 3) needs an
          // ADDITIONAL 1.5x on top of the existing 2x, to reach 3x total
          // rather than stacking to 6x.
          // #1289: the 1.5x is applied via the roll alter() returns (finalRoll below).
          // #1289: alter() returns a NEW roll (the original is untouched), so
          // the scaled roll is what Shield Block and applyDamage must see.
          const finalRoll = damageMultiplier === 3 ? await damageRoll.alter(1.5, 0) : damageRoll;
          // #931: Shield Block -- the system applies Hardness itself.
          const shieldBlock = await resolveShieldBlockForHit(combat, combatant, target, finalRoll);
          shieldBlocked = !!shieldBlock;
          const protection = await resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(finalRoll.total) || 0, allowNpc: true }); // #962/#1386/#1030, #1887 (AI attacker, awaitable)
          const tracked = beginDamageBy(combatant, target, finalRoll, "strike", { offGuardBefore, attackMessage, limb: strike.slug, melee: isMeleeStrikeAction(strike) }); // #1699, #1701, #2379
          await withOwnDamage(tracked, async () => { // #1699: a throw drops the damage-source note
            await applyTrackedDamage(tracked, () => applyDamageWithProtection(target.actor, {
              damage: finalRoll,
              token: target.token,
              outcome,
              ...(shieldBlock ? { shieldBlockRequest: true } : {}),
            }, protection));
            await applyDefeatIfReducedToZero(target);
            await finishDamageBy(combat, tracked, outcome); // #1699
          });
          // Critical specialization's own Note (#36) only ever lands on the
          // DAMAGE message strike.damage() just created above, not the
          // attack-roll message `outcome` was read from -- see
          // dungeon-strike-riders.mjs's file header for why.
          await postCriticalSpecializationReminder(combatant, outcome);
          dealtRoll = finalRoll;
        }
        // #1047: Dispelling Strike (balor, leydroth, treerazer).
        await runDispellingStrikeRider(combat, combatant, target, outcome);
        // #979: passive equipment riders (Destructive Strike, ...).
        await runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, dealtRoll, null, { shieldBlocked });
      }
      return outcome;
    }));
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/** #1421, #1591: rolls `formula` as one DamageRoll and applies it to `target` through the module's damage seam
 * (resistances and immunities apply), then the defeat check. Returns the total. */
async function rollAndApplyDamage(target, formula, flavor, by = null, sharedRoll = null) {
  // #4485: `sharedRoll` (an `onceRoll`) is the area's ONE roll, evaluated and posted by its first caller; each foe takes it through its own resistances
  let roll;
  if (sharedRoll) {
    roll = await sharedRoll();
    if (!roll) throw new Error("the shared damage roll failed");
  } else {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    roll = new DamageRollClass(formula);
    await roll.evaluate();
    await roll.toMessage?.({ flavor });
  }
  const args = { damage: roll, token: target.token };
  if (by) await offerEnemyDamageReactions(by.combat, by.combatant, target, args); // dmg-reaction: wired a foe-area ability's damage to each foe, and swallow damage (#4263)
  else await target.actor.applyDamage(args); // dmg-reaction: counter no attacker was handed in, so no reactor can be offered it
  await applyDefeatIfReducedToZero(target);
  return roll.total;
}

/**
 * #986: executes a chosen Trample. Re-plans from the live board (nothing
 * spent when no creature can still be trampled), spends the use, walks the
 * route (movement reactions apply), recomputes the trample set from the
 * squares actually walked and against current dispositions, rolls the
 * limb's Strike damage ONCE (non-critical), and applies it to each trampled
 * creature scaled by that creature's own basic Reflex save.
 */
async function executeNpcTrample(combat, combatant, item, descriptor, target, gridSize) {
  const planned = planNpcTrample(combat, combatant, descriptor, target);
  if (!planned.ok) return { performed: false, reason: planned.reason };
  const { plan } = descriptor;
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #986: posting ${item.name} failed:`, err.message);
  }
  // #1385: a reviewed carry ability keeps the grab through the Stride (the carried creature is never trampled).
  const carry = await beginCarryOrRelease(combat, combatant, planned.budget.mode, { speedSquares: planned.budget.squares });
  const walk = await walkNpcMoveSteps(combat, combatant, planned.start, planned.steps, gridSize, {});
  if (carry.carrying) await finishCarry(combat, combatant, { start: planned.start, gridSize });
  const result = { performed: true, moveStatus: walk.disrupted ? "disrupted" : "moved", attacks: 0, strikeOutcomes: [], strikeSkipped: null, gmNote: null, results: [] };
  if (combatant.isDefeated) return result;
  let walked = planned.steps;
  if (walk.disrupted) {
    const here = tokenCell(combatant.token, gridSize);
    const idx = planned.steps.findIndex((c) => c.gx === here.gx && c.gy === here.gy);
    walked = idx >= 0 ? planned.steps.slice(0, idx + 1) : [];
  }
  const { eligible } = trampleParties(combat, combatant, plan.maxSize, gridSize);
  const ids = trampleSetAlong(walked, footprint(combatant.token, gridSize), eligible);
  const trampled = ids.map((id) => combat.combatants?.get?.(id)).filter((c) => c && !c.isDefeated && c.token);
  // #4432: a troop run over on several segments saves and takes the damage once per segment (its own view), on the one HP pool
  const victims = fanOutByTokenIds(trampled, trampleSegmentsAlong(walked, footprint(combatant.token, gridSize), eligible), segmentViews);
  if (!trampled.length) {
    result.riders = ["trampled no one"];
    return result;
  }
  // #1346: the creatures actually run over are the hostile targets (Player
  // Core: a hostile action "can harm or damage another creature").
  result.trampledIds = trampled.map((t) => t.id);
  try {
    await ChatMessage.create({ content: `<p>${combatant.name} tramples ${trampled.length} creature${trampled.length === 1 ? "" : "s"}!</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #986: announcing the trample failed:`, err.message);
  }
  const strike = (combatant.actor?.system?.actions ?? []).find(
    (a) => strikeUsable(a) && (a.item?.slug ?? a.slug ?? a.label) === planned.action.slug,
  );
  let damageRoll = null;
  try {
    damageRoll = strike ? await rollStrikeDamage(strike, { target: { document: trampled[0].token }, outcome: "success", createMessage: true }) : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #986: rolling ${plan.limb} damage failed:`, err.message);
  }
  if (!damageRoll) {
    result.gmNote = `Trample: the ${plan.limb} damage roll failed after the move; resolve the damage by hand for ${trampled.map((t) => t.name).join(", ")}.`;
    result.riders = [`trampled ${trampled.length}, damage not rolled`];
    return result;
  }
  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({ "flags.pf2e.settings.showCheckDialogs": false });
  const lines = [];
  try {
    for (const victim of victims) {
      try {
        const saveStat = victim.actor?.saves?.[plan.save];
        if (!saveStat) {
          lines.push(`${victim.name}: no ${plan.save} save -- resolve by hand`);
          continue;
        }
        const outcome = await rollSaveWithReactions(combat, combatant, victim, plan.save, plan.dc);
        const multiplier = trampleMultiplier(outcome);
        // #1347: the scaled rolled damage (a critical success takes none).
        let amount = multiplier > 0 ? undefined : 0;
        if (multiplier > 0) {
          // alter() returns a new roll, so the shared base stays intact.
          const scaled = multiplier === 1 ? damageRoll : await damageRoll.alter(multiplier, 0);
          if (Number.isFinite(scaled?.total)) amount = scaled.total;
          await offerEnemyDamageReactions(combat, combatant, victim, { damage: scaled, token: victim.token, outcome }); // dmg-reaction: wired the trample damage
          await applyDefeatIfReducedToZero(victim);
        }
        result.results.push({ targetId: victim.id, outcome, text: TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage", ...(amount === undefined ? {} : { amount }) });
      } catch (err) {
        console.error(`${MODULE_ID} | #986: trampling ${victim.name} failed:`, err.message);
        lines.push(`${victim.name}: failed (${err.message}) -- resolve by hand`);
      }
    }
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck });
  }
  if (plan.moveSave && result.results.some((r) => r.outcome === "failure" || r.outcome === "criticalFailure")) lines.push(...(plan.moveSave.entry.gmNotes ?? [])); // #2380: Keelhaul's drag
  result.riders = [`trampled ${trampled.length}: ${result.results.map((r) => describeTrampleResult({ name: resolveCombatantName(combat, r.targetId), outcome: r.outcome, amount: r.amount })).join(", ")}`];
  if (lines.length) result.gmNote = lines.join("\n");
  return result;
}

/** #2380: the collaborators applyMoveSave reads (the sets' line-of-sight, living and breathing checks, #915's roller and applier). */
function moveSaveDeps(combat, combatant, gridSize, gridDistanceFt) {
  return {
    setOpts: moveSaveSetOpts(gridSize, gridDistanceFt),
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    getImmunityUntil: getNpcAbilityImmunityUntil,
    worldTime: globalThis.game?.time?.worldTime ?? 0,
    nameOf: (id) => resolveCombatantName(combat, id),
    // Whilring Slice, Ravenous Void: the Strike's damage shared by the path's creatures, each scaled by its own basic Reflex (as Trample).
    findStrike: (limb) => {
      const action = npcMoveStrikeActions(combatant.actor, [limb], gridDistanceFt)[0];
      return action ? (combatant.actor?.system?.actions ?? []).find((a) => strikeUsable(a) && (a.item?.slug ?? a.slug ?? a.label) === action.slug) ?? null : null;
    },
    rollDamage: (strike, target) => rollStrikeDamage(strike, { target: { document: target.token }, outcome: "success", createMessage: true }),
    rollBasicSave: (mover, target, type, dc) => rollSaveWithReactions(combat, mover, target, type, dc),
    rollSharedDamage: (mover, victims, opts) => rollSharedDamageAndSaves(combat, mover, victims, opts), // #3849: Blood Tide's damage line
    applyDamage: (target, scaled, outcome) => offerEnemyDamageReactions(combat, combatant, target, { damage: scaled, token: target.token, outcome }), // dmg-reaction: wired the move-and-save ability damage
    applyDefeat: applyDefeatIfReducedToZero,
    quiet: withDialogsSuppressed,
  };
}

/** #1038: Skittering Assault -- walks the planned route Stride by Stride,
 * making up to one Strike per Stride at a different creature in reach, every
 * Strike at the turn's multiple attack penalty from before the ability (the
 * attacks are counted into it afterwards by the caller). The loop itself is
 * npc-move-trailing.mjs's runStrideStrikes. */
async function executeStrideStrikes(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions }) {
  const spec = plan.strideStrikes;
  const actions = strideStrikeActions(combatant.actor, spec, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  // #1898: a plan's `bonusDamage` follows each Strike (npc-move-trailing.mjs's withMoveBonusDamage).
  const bonusSink = { notes: [], gm: [] };
  const pistol = spec.ranged ? pistolStrafe(combatant.actor, spec, { spendFirearmRound }) : null; // #2317: the one slide pistol Strike and its round
  const rollStrike = (opponent, action, variant) => rollAndApplyStrikeAtVariant(combat, combatant, opponent, action.slug, variant);
  const strikeAt = withMoveBonusDamage(pistol ? pistol.wrap(rollStrike) : rollStrike, spec.bonusDamage ?? null, {
    mover: combatant,
    strikeFor: (action) => (combatant.actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === action.slug),
    damageTypeOf: strikeDamageType,
    afterDamage: applyDefeatIfReducedToZero,
  }, bonusSink);
  const opponents = [target, ...detectableOpponents(combat, combatant).filter((c) => c.id !== target.id)];
  const deps = {
    // #1898: named Strikes (Darting Flurry) are made in order: the Nth Strike uses the Nth named action.
    canStrikeFrom: (cell, opponent, made = 0) => npcMoveStrikeFrom(combat, combatant, opponent, cell, spec.strikes ? actions.slice(made, made + 1) : actions, gridSize),
    walk: async (from, steps) => {
      const walked = await walkNpcMoveSteps(combat, combatant, from, steps, gridSize, { suppressReactions });
      return { disrupted: walked.disrupted, cell: tokenCell(combatant.token, gridSize) };
    },
    isDown: () => combatant.isDefeated === true,
  };
  let run;
  if (spec.perStride) {
    // Skittering Assault: one Strike per Stride, every Strike at the turn's MAP.
    const cellCost = planned.walk.cellCost;
    const segments = splitStrides(planned.walk.waypoint.steps, planned.budget.squares / (plan.repeat ?? 1), (cell) => (cellCost ? stepCostOf(cellCost, cell) : 1));
    run = await runStrideStrikes(
      { segments, start: planned.walk.start, opponents, endsOnCritFailure: spec.endsOnCritFailure },
      { ...deps, strike: (opponent, action) => strikeAt(opponent, action, mapIncrement) },
    );
  } else {
    // #1408: up to maxStrikes over the whole movement. deferredIncrease rolls
    // every Strike at the turn's MAP; normal climbs by the Strikes already made.
    run = await runMoveStrikes(
      { steps: planned.walk.waypoint.steps, start: planned.walk.start, opponents, maxStrikes: spec.maxStrikes, endsOnCritFailure: spec.endsOnCritFailure, allowRepeat: spec.allowRepeatTarget === true },
      { ...deps, strike: (opponent, action, made) => strikeAt(opponent, action, spec.mapRule === "normal" ? mapIncrement + made : mapIncrement) },
    );
  }
  result.moveStatus = run.moveStatus;
  result.attacks = run.attacks;
  result.strikeOutcomes = run.strikeOutcomes;
  result.strikeRecords = run.strikeRecords;
  result.riders = [
    run.attacks
      ? `${run.attacks} Strike${run.attacks === 1 ? "" : "s"} at ${run.strikeRecords.map((r) => resolveCombatantName(combat, r.targetId)).join(", ")}${run.ended === "critical failure" ? "; a critical failure ended it" : ""}`
      : "no creature in reach during any Stride",
    ...bonusSink.notes,
    ...(pistol?.notes() ?? []), // #2317
  ];
  if (bonusSink.gm.length) result.gmNote = [result.gmNote, ...bonusSink.gm].filter(Boolean).join("\n");
  return result;
}

/** #932/#972: the walk-then-Strike half of executeNpcMoveCandidate. */
async function executeNpcMoveStrike(combat, combatant, candidate, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions }) {
  const first = await walkNpcMoveSteps(combat, combatant, planned.start, planned.steps, gridSize, { suppressReactions });
  if (first.disrupted || combatant.isDefeated) {
    return { ...result, moveStatus: "disrupted", strikeSkipped: "move disrupted" };
  }
  result.moveStatus = planned.steps.length ? "moved" : "stayed";
  if (plan.dive) await landDiver(combatant.token, target.token); // #2397: the dive ends at the target's height
  const here = tokenCell(combatant.token, gridSize);
  const actions = npcMoveStrikeActions(combatant.actor, plan.strike.limbs, gridDistanceFt);
  const action = target.isDefeated ? null : npcMoveStrikeFrom(combat, combatant, target, here, actions, gridSize);
  if (!action) return { ...result, strikeSkipped: "target out of reach" };
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  // #972: a charge clause's gate (distance walked) and its bonus / override.
  const riders = [];
  const charge = resolveChargeRider(
    plan.charge,
    plan.charge
      ? computeChargeDistance({ steps: planned.steps, start: planned.start, end: here, measure: plan.charge.measure, gridDistanceFt })
      : 0,
  );
  if (charge.note) riders.push(charge.note);
  const heldBeforeDive = plan.dive ? heldIdsOf(combat, combatant) : []; // #3734: before the claw's own Grab rider can run
  const hpBeforeStrike = totalHitPoints(target.actor); // #2379
  const outcome = await rollAndApplyStrikeAtVariant(
    combat, combatant, target, action.slug, mapIncrement,
    charge.applied ? charge.extras : null,
  );
  result.attacks = 1;
  result.strikeOutcomes = [outcome ?? null];
  // #933: which Strike hit whom, for Rend's "two consecutive Strikes".
  result.strikeRecords = [{ slug: action.slug, targetId: target.id, outcome: outcome ?? null }];
  // #1038: Impaling Charge's extra damage and grab, both only on a hit.
  try {
    if (charge.applied && plan.charge?.extraDamage) {
      const strikeObj = (combatant.actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === action.slug);
      const extra = await applyChargeExtraDamage(target, plan.charge.extraDamage, outcome, strikeDamageType(strikeObj), {
        afterDamage: applyDefeatIfReducedToZero,
        by: { combat, combatant }, // #4236
      });
      if (extra) riders.push(extra);
    }
    const abilityItem = candidate.item ?? actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
    const grab = await applyGrabOnHit(combat, combatant, target, outcome, plan, {
      limb: action.slug,
      // #1863: Cuetzmonquali's critical hit adds Restrained for the row's rounds (6 seconds each).
      applyRestrained: (t, rounds) => applyNpcAbilityDegree(combat, combatant, abilityItem, t, { conditions: [{ slug: "restrained", durationSeconds: rounds * 6 }] }),
    });
    if (plan.dive) {
      const dive = await executeDiveOnHit(combat, combatant, target, outcome, plan, action.slug, heldBeforeDive); // #2397: the free Grab or Prone
      if (dive.note) riders.push(dive.note);
      if (dive.grabbedIds.length) result.grabbedIds = dive.grabbedIds;
    }
    if (grab.note) {
      riders.push(grab.note);
      if (plan.grabOnHit.impaled) {
        if (grab.grabbed && plan.grabOnHit.escapeDc) result.gmNote = [result.gmNote, `Impaled: Escape DC ${plan.grabOnHit.escapeDc} (not the Athletics DC) for ${target.name}; it stays impaled and is carried along until it Escapes or is freed.`].filter(Boolean).join("\n");
      } else {
        result.gmNote = [result.gmNote, `Impaling grab: Escape DC ${plan.grabOnHit.escapeDc}; it ends at the start of ${combatant.name}'s next turn.`].filter(Boolean).join("\n");
      }
    }
    // #1345: Massive Rush's damage bonus, then Daeodon / Rhinoceros Charge's
    // save-or-Prone, both only on a hit (the helpers check the outcome).
    if (plan.strikeDamageBonus) {
      const strikeObj = (combatant.actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === action.slug);
      const bonus = await applyStrikeDamageBonus(target, plan.strikeDamageBonus, outcome, strikeDamageType(strikeObj), {
        afterDamage: applyDefeatIfReducedToZero,
      });
      if (bonus) riders.push(bonus);
    }
    if (plan.postHitSave) {
      const saved = await applyPostHitSave(combat, combatant, target, outcome, plan, gridDistanceFt, {
        rollSave: (descriptor) => rollNpcAbilitySave(combatant, target, abilityItem, descriptor),
        shove: (squares) => pushTokenAway(combat, combatant, target, Math.max(1, Math.round(squares))),
        applyConditions: (conditions) => applyNpcAbilityDegree(combat, combatant, abilityItem, target, { conditions }), // #2379: Prone, Slowed, Stunned
        damagedBy: () => Math.max(0, hpBeforeStrike - totalHitPoints(target.actor)), // #2379: Thundering Charge needs damage dealt
        targetSize: (t) => t.actor?.system?.traits?.size?.value,
      });
      if (saved.note) riders.push(saved.note);
    }
    const dem = await applyDemoralizeOnHit(combat, combatant, target, outcome, plan, demoralizeOnHitDeps()); // #2691
    if (dem.note) riders.push(dem.note);
  } catch (err) {
    console.error(`${MODULE_ID} | #1038: trailing effects failed:`, err.message);
    riders.push("trailing effect failed");
  }
  if (plan.pushOnHit) {
    try {
      const pushed = await applyPushOnHit(combat, combatant, target, plan.pushOnHit, outcome, gridDistanceFt);
      if (pushed) riders.push(pushed);
    } catch (err) {
      console.error(`${MODULE_ID} | #972: push on hit failed:`, err.message);
      riders.push("push failed");
    }
  }
  if (riders.length) result.riders = riders;
  if (candidate.posture === "hitAndRun" && planned.retreatSquares > 0 && !combatant.isDefeated && target.token) {
    const away = planPostureWalk(combat, combatant, "retreat", target, planned.retreatSquares, { straightLine: plan.straightLine, mode: planned.budget.mode });
    if (away.status === "ok") {
      const walk = await walkNpcMoveSteps(combat, combatant, away.start, away.waypoint.steps, gridSize, { suppressReactions });
      result.moveStatus = walk.disrupted ? "disrupted" : "moved";
    } else {
      result.retreat = away.status;
    }
  }
  return result;
}

// --- #933: NPC Strike-plus abilities ------------------------------------

/** #979: Armor-Rending Bite (the Strike's damage goes to the target's armor
 * instead of the creature -- never both), Rending Mandibles and Pierce Armor
 * (break the armor the Strike hits, up to a Hardness; Pierce Armor adds Prone
 * and, when it broke armor or the target is unarmored or in broken armor,
 * 2d6 bleed damage). The armor's Hardness is read from the live item at the
 * moment each operation runs. */
async function executeEquipmentStrike(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const report = {};
  const extras = { report };
  let damagedArmor = null;
  if (params.damageToArmor) {
    extras.onDamage = async (roll) => {
      const result = await applyEquipmentDamage(combat, combatant, target, {
        kind: "damage",
        piece: "armor",
        amount: roll.total,
        bypassHardness: true,
        source: item.name,
      });
      damagedArmor = result;
      // No armor (or the item could not be updated): the creature takes it.
      return result.applied === true;
    };
  }
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement], extras);
  const applied = [];
  const gmLines = [];
  if (damagedArmor?.applied) applied.push(`damage went to the armor (${damagedArmor.report})`);
  else if (params.damageToArmor && outcomes.length === 1 && isHitOutcome(outcomes[0])) applied.push(`${damagedArmor?.report ?? "no armor"}: the creature takes the damage`);
  const hit = outcomes.length === 1 && isHitOutcome(outcomes[0]);
  if (hit && !target.isDefeated) {
    for (const effect of params.onHit ?? []) {
      try {
        if (effect.kind === "condition") {
          const result = await applyConditionWithReactions(combat, target, { slug: effect.slug, value: null }, { source: combatant }); // #960
          if (result === "negated") applied.push(`${effect.slug} (negated)`);
          else if (result) applied.push(effect.slug);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #979: ${item.name}'s ${effect.slug} failed:`, err?.message);
        gmLines.push(`${item.name}: ${effect.slug} failed -- apply by hand`);
      }
    }
    if (params.breakArmor) {
      try {
        const result = await applyEquipmentDamage(combat, combatant, target, {
          kind: "break",
          piece: "armor",
          maxHardness: params.breakArmor.maxHardness,
          source: item.name,
        });
        if (result.error) gmLines.push(`${item.name}: breaking the armor failed -- apply by hand`);
        else applied.push(result.report);
        if (params.bleedWhen) {
          const brokeNow = result.applied === true && result.result?.nowBroken === true;
          if (!result.error && (brokeNow || result.noItem === true || result.wasBroken === true)) {
            const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
            const roll = new DamageRollClass(params.bleedWhen.formula);
            await roll.evaluate();
            await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: counter an armor-rending Strike rider; the Strike offered reactions
            await applyDefeatIfReducedToZero(target);
            applied.push(`${roll.total ?? "?"} bleed damage`);
          }
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #979: ${item.name}'s armor effect failed:`, err?.message);
        gmLines.push(`${item.name}: armor effect failed (${err?.message}) -- apply by hand`);
      }
    }
  }
  const text = [strikeResultText(outcomes), ...applied, ...(report.equipment ?? [])].join("; ");
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text, tone: strikeTone(outcomes) }],
    gmLines,
  };
}

/** #933: Wide Swing / Swipe / Tail Sweep -- ONE attack roll (made against
 * the primary target through the ordinary Strike path, riders and critical
 * deck included), compared independently against each other target's AC
 * with PF2e's degree-of-success rules (natural 20/1 included); each target
 * hit takes the Strike's damage at its own degree. Counts as `mapCount`
 * attacks. */
async function executeSingleRollMultiAC(combat, combatant, item, descriptor, targets) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const actions = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const [primary, ...others] = targets;
  const action = actions.find((a) => targets.every((t) => inStrikeReach(combat, combatant, t, a.reachSquares, gridSize))) ?? actions[0];
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const report = {};
  const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, primary, action.slug, mapIncrement, { report });
  const results = [{ targetId: primary.id, text: NPC_STRIKE_HIT_TEXT[outcome] ?? "no result", tone: strikeTone(outcome ? [outcome] : []) }];
  const strikeRecords = [{ slug: action.slug, targetId: primary.id, outcome: outcome ?? null }];
  const total = Number(report.attackRoll?.total);
  const natural = naturalD20(report.attackRoll);
  for (const target of others) {
    if (!Number.isFinite(total) || target.isDefeated) {
      results.push({ targetId: target.id, text: "no result", tone: "neutral" });
      continue;
    }
    const ac = target.actor?.armorClass?.value ?? target.actor?.system?.attributes?.ac?.value;
    if (typeof ac !== "number") {
      results.push({ targetId: target.id, text: "no AC -- resolve by hand", tone: "neutral" });
      continue;
    }
    const degree = degreeOfSuccess(total, ac, natural);
    if (isHitOutcome(degree)) {
      try {
        const damageRoll = await withDialogsSuppressed(() =>
          rollStrikeDamage(action.action, { target: { document: target.token }, outcome: degree, createMessage: true }),
        );
        if (damageRoll) {
          await offerEnemyDamageReactions(combat, combatant, target, { damage: damageRoll, token: target.token, outcome: degree }); // dmg-reaction: wired the single-roll multi-AC ability
          await applyDefeatIfReducedToZero(target);
          await runPassiveEquipmentRiders(combat, combatant, target, degree, action.action, damageRoll, null);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #933: ${item.name} damage against ${target.name} failed:`, err?.message);
      }
    }
    results.push({ targetId: target.id, text: NPC_STRIKE_HIT_TEXT[degree], tone: strikeTone([degree]) });
  }
  const gmLines = [`One attack roll (${Number.isFinite(total) ? total : "?"}) compared to each target's AC.`];
  if (params.damageOnce) gmLines.push("Damage is rolled per target hit (RAW: once for all).");
  return { attacks: params.mapCount, strikeRecords, results, gmLines };
}

/** #933/#978: the rider of an all-Strikes-hit bundle -- extra damage, plain
 * conditions (Off-Guard until the end of the target's next turn) and the
 * linked bestiary effect (the Speed penalty). Appends to `applied`/`gmLines`. */
async function applyAllHitRider(combat, combatant, item, target, rider, applied, gmLines) {
  if (rider.extraDamage) {
    try {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(rider.extraDamage);
      await roll.evaluate();
      await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: counter an all-hit Strike rider; the Strikes offered reactions
      await applyDefeatIfReducedToZero(target);
      applied.push(`+${roll.total ?? rider.extraDamage} damage`);
    } catch (err) {
      console.error(`${MODULE_ID} | #933: ${item.name}'s extra damage failed:`, err?.message);
      gmLines.push(`Extra ${rider.extraDamage} damage failed -- apply by hand`);
    }
  }
  if (!target.isDefeated) {
    const conditionText = await applyNpcAbilityDegree(combat, combatant, item, target, {
      none: false,
      conditions: rider.conditions ?? [],
      immuneSeconds: null,
    });
    if (conditionText && conditionText !== "no effect") applied.push(conditionText);
    if (rider.effectName) {
      if (await applyBestiaryEffect(combatant, item, target, rider.effectName)) applied.push(rider.effectName.replace(/^Effect:\s*/, ""));
      else gmLines.push(`${rider.effectName} could not be applied -- apply by hand`);
    }
  }
}

/** #933: Rend -- "the monster automatically deals that Strike's damage
 * again" (normal damage, no attack roll, not an attack). */
async function executeRend(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const [action] = npcStrikeActions(combatant.actor, descriptor.params.limb, gridDistanceFt);
  let text = "no damage";
  const gmLines = [];
  try {
    // #2049: Rend is not a Strike, so its card gets no wound die: mark the card (roll option + live mark).
    const unmark = markRendDamage(combatant.actor?.id, target.token?.id);
    let damageRoll;
    try {
      damageRoll = await withDialogsSuppressed(() =>
        rollStrikeDamage(action.action, { target: { document: target.token }, outcome: "success", createMessage: true, options: [REND_ROLL_OPTION] }),
      );
    } finally {
      unmark();
    }
    if (damageRoll) {
      await offerEnemyDamageReactions(combat, combatant, target, { damage: damageRoll, token: target.token, outcome: "success" }); // dmg-reaction: wired Rend damage
      await applyDefeatIfReducedToZero(target);
      text = `${damageRoll.total ?? "?"} damage`;
      // #1763: Surgical Rend's wound on a living creature that is still standing.
      const wound = descriptor.params.wound;
      if (wound && !target.isDefeated && hasOrgansAndMuscle(target.actor, wound.excludedTraits) && !woundEffects(target.actor).length) {
        const made = await applyBestiaryEffect(combatant, item, target, wound.effectName, { flags: { [MODULE_ID]: { surgicalWound: { sourceId: combatant.actor?.id ?? null } } } });
        if (made) text += "; wounded";
        else gmLines.push(`${wound.effectName} could not be applied -- Strikes against ${target.name} deal +1d6 precision until it is healed to maximum HP; apply by hand`);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #933: Rend damage failed:`, err?.message);
    return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text: "not resolved", tone: "neutral" }], gmLines: [`Rend failed (${err?.message}) -- apply ${action.label} damage by hand`] };
  }
  return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text, tone: "success" }], gmLines };
}

/** #978: Pull Apart's "if both hit ... with a basic Fortitude save; on a
 * critical failure the creature is torn to pieces and dies" -- the one
 * bespoke rider (a reviewed override, never the base grammar). The damage
 * is a basic save; a critical failure defeats the creature outright (an NPC
 * is defeated; a character is brought to 0 HP and dying, with a GM note
 * that the text kills it). */
async function applyBasicSaveDamagePlusCriticalDeath(combat, combatant, item, target, rider, applied, gmLines) {
  const outcome = await rollNpcAbilitySave(combatant, target, item, { save: rider.save, dc: rider.dc, traits: item.system?.traits?.value ?? [], rollOptions: [] });
  if (!outcome) {
    gmLines.push(`${rider.save} DC ${rider.dc}: no save result -- resolve ${rider.formula} (and death on a critical failure) by hand`);
    return;
  }
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(rider.formula);
  await roll.evaluate();
  await applyBasicSaveDamage(roll, outcome, target, combatant, { reactions: false }); // not-area: Pull Apart rider hits the one target // dmg-reaction: counter the Pull Apart rider rides the Strike that offered its reactions
  applied.push(`${SAVE_OUTCOME_TEXT[outcome]} ${rider.save} save, +${roll.total ?? rider.formula} damage`);
  if (outcome === "criticalFailure") {
    if (!target.isDefeated) {
      await target.actor.update?.({ "system.attributes.hp.value": 0 });
      if (target.actor?.system?.attributes?.hp) target.actor.system.attributes.hp.value = 0;
      await applyDefeatIfReducedToZero(target);
    }
    if (target.actor?.type === "character") {
      gmLines.push(`${target.name} is torn to pieces and dies (critical failure): the module can only mark them dying -- finish them by hand`);
    }
    applied.push("torn to pieces");
  }
}

/** #978: Wind Strike -- a Strike with its own on-hit rider (extra damage,
 * a timed condition), then -- whether or not it hit, unless the text says
 * "on a hit" only -- an emanation around the actor whose every creature (but
 * the subject filter's exclusions, friend or foe) rolls the save. */
async function executeStrikeWithAreaSave(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.strike.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement]);
  const hit = outcomes.length === 1 && isHitOutcome(outcomes[0]);
  const gmLines = [];
  const strikeText = [strikeResultText(outcomes)];
  if (hit && params.onHit && !target.isDefeated) {
    if (params.onHit.extraDamage) {
      try {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(params.onHit.extraDamage);
        await roll.evaluate();
        const dealt = await doubleOnCrit(roll, outcomes[0], target.actor);
        await offerEnemyDamageReactions(combat, combatant, target, { damage: dealt, token: target.token, outcome: "success" }); // dmg-reaction: wired the Strike-then-area ability extra damage
        await applyDefeatIfReducedToZero(target);
        strikeText.push(`+${dealt.total ?? params.onHit.extraDamage} damage`);
      } catch (err) {
        console.error(`${MODULE_ID} | #978: ${item.name}'s extra damage failed:`, err?.message);
        gmLines.push(`Extra ${params.onHit.extraDamage} damage failed -- apply by hand`);
      }
    }
    if (params.onHit.conditions?.length && !target.isDefeated) {
      const text = await applyNpcAbilityDegree(combat, combatant, item, target, { none: false, conditions: params.onHit.conditions, immuneSeconds: null });
      if (text && text !== "no effect") strikeText.push(text);
    }
  }
  const results = [{ targetId: target.id, text: strikeText.join("; "), tone: strikeTone(outcomes) }];
  if (!params.areaOnHitOnly || hit) {
    const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
    const caught = creaturesInEmanation(combat, combatant, params);
    gmLines.push(...areaGeometryNote(combat, { kind: "emanation", feet: params.area.distanceFeet, name: item.name, user: combatant }, caught)); // #4190: GM-only, [] with no troop
    for (const creature of caught) {
      try {
        const outcome = await rollNpcAbilitySave(combatant, creature, item, {
          save: params.save,
          dc: params.dc,
          traits: [...(params.traits ?? []), ...(item.system?.traits?.value ?? [])],
          rollOptions: params.rollOptions ?? [],
          // #1452: an emanation from the acting creature's own cell.
          area: saveAreaFor(combat, combatant, "emanation"),
        });
        if (!outcome) {
          results.push({ targetId: creature.id, text: `${segmentLabel(creature)}${params.save} DC ${params.dc}: no save result`, tone: "neutral" });
          gmLines.push(`${creature.name}: ${params.save} DC ${params.dc}: no save result -- resolve by hand`);
          continue;
        }
        const effect = await applyNpcAbilityDegree(combat, combatant, item, creature, params.degrees[outcome]);
        const failed = outcome === "failure" || outcome === "criticalFailure";
        results.push({
          targetId: creature.id,
          text: `${segmentLabel(creature)}${[SAVE_OUTCOME_TEXT[outcome], effect !== "no effect" ? effect : null].filter(Boolean).join(": ")}`,
          tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral",
        });
      } catch (err) {
        console.error(`${MODULE_ID} | #978: ${item.name}'s area save against ${creature.name} failed:`, err?.message);
        gmLines.push(`${creature.name}: ${item.name}'s area effect failed (${err?.message}) -- apply by hand`);
      }
    }
  }
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results,
    gmLines,
  };
}

function strikeSaveCore() {
  return {
    npcStrikeActions, inStrikeReach, npcStrikeSeries, isHitOutcome, strikeResultText, strikeTone, getAgentTurnState,
    rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, getImmunityUntil: getNpcAbilityImmunityUntil,
    worldTime: globalThis.game?.time?.worldTime ?? 0, doubleOnCrit,
    DamageRoll: CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0], applyDefeat: applyDefeatIfReducedToZero,
    flyAfter: npcFlyAfterStrike, creatureLog: (c, who) => getCreatureLog(c, who.id),
    alliesOf: (c, who) => isolationAlliesOf(c, who, sameSideAs), isolate: isolateFromAllies, teleportAdjacent: teleportAdjacentLive, // #2758
    poolOf: actorHpPool, tempHp: writeLargerTempHp, control: applyControlOutcome, // #2965: Spectral Corruption
  };
}

/** #1120: injectable deps for the spellshape rider (tests). */
let spellshapeDeps = null;
export function setSpellshapeDeps(deps) {
  spellshapeDeps = deps;
}

/**
 * #1120: applies a pending spellshape's effects for one target of a cast, after the
 * spell's own damage. `cast` is `applyModificationToCast`'s result (null/absent: a
 * no-op, so every un-shaped cast is byte-for-byte unchanged). Extra damage instances
 * are rolled as their own DamageRoll and scaled exactly like the spell's own damage
 * (basic save: half/none/double; attack: only on a hit, doubled on a critical hit via
 * `damageMultiplier`). A rider applies its timed condition on a failed (or critically
 * failed) save through the same timed-condition helper NPC abilities use. Never throws:
 * a failure is logged and the spell's own result stands (the spell was already cast).
 * Rider rules text (Dizzying Spell, "Stupefied 2 for 1 round if it fails its saving
 * throw") is applied at the end of the round of the target's failure; the exact
 * expiry timing is NEEDS LIVE VERIFICATION.
 */
export async function applySpellshapeEffects({ cast, combatant, target, spell, outcome, kind, damageMultiplier = null } = {}) {
  if (!cast || !target) return;
  try {
    if (cast.extraDamage?.length) {
      const hit = kind === "attack" ? outcome === "success" || outcome === "criticalSuccess" : outcome !== "criticalSuccess";
      if (hit) {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0];
        const formula = cast.extraDamage.map((d) => `(${d.dice})[${d.damageType}]`).join(",");
        const roll = await rollForActor(combatant.actor, new DamageRollClass(formula)); // #2863
        if (kind === "attack") {
          const finalRoll = damageMultiplier != null ? await roll.alter(Math.max(damageMultiplier, 2), 0) : roll;
          await target.actor.applyDamage({ damage: finalRoll, token: target.token, outcome }); // dmg-reaction: counter extra damage instances of a spell that offered reactions on its own damage
          await applyDefeatIfReducedToZero(target);
        } else {
          await applyBasicSaveDamage(roll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
        }
      }
    }
    if (cast.chaotic) await applyChaoticEffect({ cast, combatant, target, spell, outcome, core: CHAOTIC_CORE }); // #2163
    if (cast.rider && kind === "save") {
      const cond = outcome === "criticalFailure" ? (cast.rider.onCriticalFailure ?? cast.rider.onFailure) : outcome === "failure" ? cast.rider.onFailure : null;
      if (cond) {
        const apply = spellshapeDeps?.applyDegree ?? applyNpcAbilityDegree;
        await apply(combatant?.combat, combatant, spell, target, { none: false, conditions: [cond], immuneSeconds: null, penalties: [] });
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1120: applying the spellshape (${cast.label}) failed:`, err?.message ?? err);
  }
}

async function castTierScalingAreaSpellAndApplySavesMarked(
  combatant,
  targets,
  spellId,
  entryId,
  save,
  cost,
  areaCtx,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;
  const tier = resolveAreaSpellTiers(spell)[cost];
  if (!tier) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    await placeSpellRegion(combatant.combat?.scene, combatant, spell, areaCtx, { radiusFeet: tier.radiusFeet }); // #2115
    const dc = entry.statistic?.dc?.value ?? 10;
    const intercepted = await interceptSpellCasting(combatant.combat, combatant, targets, spell, dc, { tradition: entry.tradition }); // #1021
    const DamageRollClass = CONFIG.Dice.rolls.find(
      (c) => c.name === "DamageRoll",
    );
    const formula = tier.damage
      .map((d) => `(${d.formula})[${d.type}]`)
      .join(",");
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    const sharedRoll = onceRoll(() => rollForActor(combatant.actor, new DamageRollClass(formula))); // #4485: ONE roll for the cast (owner ruling), made when the first target needs it; #2863
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      if (outcome !== "criticalSuccess") {
        const roll = await sharedRoll();
        if (!roll) { outcomes.push({ targetId: target.id, outcome }); continue; }
        const scaled =
          outcome === "success"
            ? await roll.alter(0.5, 0)
            : outcome === "criticalFailure"
              ? await roll.alter(2, 0)
              : roll;
        await offerEnemyDamageReactions(combatant.combat, combatant, target, { // dmg-reaction: wired the tier-scaling area spell
          damage: scaled,
          token: target.token,
          outcome,
        });
        await applyDefeatIfReducedToZero(target);
      }
      outcomes.push({ targetId: target.id, outcome });
    }
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

async function castAutoHitAreaSpellAndApplyDamageMarked(
  combatant,
  targets,
  spellId,
  entryId,
  save,
  cost,
  areaCtx,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;
  const tier = resolveAutoHitAreaTiers(spell)[cost];
  if (!tier) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    const DamageRollClass = CONFIG.Dice.rolls.find(
      (c) => c.name === "DamageRoll",
    );
    const outcomes = [];
    if (tier.noSave) {
      const sharedFlat = onceRoll(() => rollForActor(combatant.actor, new DamageRollClass(`(${tier.flatDamage})[${tier.damageType}]`))); // #4485: ONE roll for the cast; #2863
      for (const target of targets) {
        const roll = await sharedFlat();
        if (!roll) { outcomes.push({ targetId: target.id, total: null }); continue; }
        await offerEnemyDamageReactions(combatant.combat, combatant, target, { damage: roll, token: target.token }); // dmg-reaction: wired the auto-hit area spell flat damage
        await applyDefeatIfReducedToZero(target);
        outcomes.push({ targetId: target.id, total: roll.total });
      }
    } else {
      const dc = entry.statistic?.dc?.value ?? 10;
      const formula = tier.damage
        .map((d) => `(${d.formula})[${d.type}]`)
        .join(",");
      const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
      const sharedRoll = onceRoll(() => rollForActor(combatant.actor, new DamageRollClass(formula))); // #4485: ONE roll for the cast; #2863
    for (const target of targets) {
        const saveStat = target.actor?.saves?.[save];
        if (!saveStat) continue;
        const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, area });
        playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
        if (outcome !== "criticalSuccess") {
          const roll = await sharedRoll();
          if (!roll) { outcomes.push({ targetId: target.id, outcome }); continue; }
          const scaled =
            outcome === "success"
              ? await roll.alter(0.5, 0)
              : outcome === "criticalFailure"
                ? await roll.alter(2, 0)
                : roll;
          await offerEnemyDamageReactions(combatant.combat, combatant, target, { // dmg-reaction: wired the auto-hit area spell rolled damage
            damage: scaled,
            token: target.token,
            outcome,
          });
          await applyDefeatIfReducedToZero(target);
        }
        outcomes.push({ targetId: target.id, outcome });
      }
    }
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Rolls each of `targets`' own saves against `dc` and applies
 * basic-save-scaled damage on any outcome but a critical success, then
 * records the ability's recharge timer. Unlike every spell execution
 * function so far, there's no `entry.cast()` announcement step (a plain
 * action item has no spellcasting entry) and no `spell.rollDamage()` to
 * lean on for outcome-scaled damage (confirmed live a plain action item
 * has neither method) — so this constructs a real `DamageRoll` directly
 * (`CONFIG.Dice.rolls`'s registered class, formula `"(NdM)[type]"`, so the
 * target's resistances/weaknesses to `damageType` are still respected via
 * `applyDamage`'s IWR pipeline — confirmed live a plain number bypasses
 * that pipeline entirely) and scales it with the roll's own `.alter(mult,
 * 0)` method (confirmed live this correctly preserves per-type instance
 * data, not just the top-level total, and rounds a half down exactly like
 * PF2e's own "half damage" rule).
 */
export async function castBreathWeaponAndApplyDamage(
  combat,
  combatant,
  targets,
  itemId,
  damageFormula,
  damageType,
  save,
  dc,
  rechargeFormula,
  areaCtx,
  damage = null,
  areaType = "cone", // #4353: "line" for a power-source line (the Juggernaut's electricity Energy Projector)
) {
  const item = combatant.actor?.items?.get(itemId);
  if (!item) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
  });
  try {
    const DamageRollClass = CONFIG.Dice.rolls.find(
      (c) => c.name === "DamageRoll",
    );
    const outcomes = [];
    // #1452: a breath weapon is a cone (or line) from the breather's own cell.
    const area = saveAreaFor(combat, combatant, areaType === "line" ? "line" : "cone", areaCtx); // #4353
    // #4485: ONE breath roll for the whole cone or line (owner ruling), made when the first target needs it
    const sharedBreath = onceRoll(async () => {
      const r = new DamageRollClass(breathDamageRollFormula(damage, damageFormula, damageType));
      await r.evaluate();
      return r;
    });
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combat, combatant, target, save, dc, {
        traits: item.system?.traits?.value,
        area,
      });
      if (outcome !== "criticalSuccess") {
        const roll = await sharedBreath();
        if (!roll) { outcomes.push({ targetId: target.id, outcome }); continue; }
        const scaled =
          outcome === "success"
            ? await roll.alter(0.5, 0)
            : outcome === "criticalFailure"
              ? await roll.alter(2, 0)
              : roll;
        await offerEnemyDamageReactions(combat, combatant, target, { // dmg-reaction: wired the breath weapon
          damage: scaled,
          token: target.token,
          outcome,
        });
        await applyDefeatIfReducedToZero(target);
      }
      outcomes.push({ targetId: target.id, outcome });
    }
    await setAbilityRecharge(
      combat,
      combatant.id,
      actionItemSlug(item),
      rechargeFormula,
    );
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
    });
  }
}

/** Kills `c` outright: HP to 0, then a party member's Dead status (the system
 * never marks a character dead on its own) or an NPC's defeat seam. Used by the
 * #987 save outcomes and #1064's Drain Soul / Trap Soul. */
async function killCombatant(c) {
  await c.actor.update({ "system.attributes.hp.value": 0 });
  if (c.actor.type === "character") await c.actor.toggleStatusEffect?.("dead", { active: true, overlay: true });
  else await applyDefeatIfReducedToZero(c);
}

/** #1176: Instinctual / Uncanny Tinker. The target is re-resolved from the
 * live board (stale/illegal -> nothing spent); the Crafting check rolls
 * against its Fortitude DC (a failed roll spends nothing); the level gate
 * downgrades the degree; then the degree applies: heal (capped at max HP,
 * repair limit set only when HP was restored) plus the linked effect, or
 * damage (engineer), or the self-damage of a critical failure, which lands
 * even if the target was destroyed meanwhile. */
async function applyNpcCheckHeal(combat, combatant, item, descriptor, candidate) {
  const params = descriptor.params;
  if (candidate.checkMode === "repairPick") return applyStakePickRepair(combatant, item, params);
  const live = resolveCheckHealTargets(combat, combatant, params, item).find((e) => e.combatant.id === candidate.targetId);
  if (!live) return { performed: false };
  const { combatant: target, mode } = live;
  const targetName = target.name ?? target.actor?.name ?? target.id;
  const rolled = await rollSkillAgainstDc(combatant.actor, params.skill, live.dc);
  if (!rolled) return { performed: false };
  const degree = applyLevelGate({ degree: rolled.degree, targetLevel: live.level, actorLevel: combatant.actor.system.details.level.value, gate: params.levelGate });
  const block = params.degrees[degree];
  const result = { performed: true, degree, target: { id: target.id, name: targetName }, tone: "neutral" };
  const notes = [];
  const gm = [];
  if (degree === "criticalFailure" && block?.selfDamage) {
    try {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`${block.selfDamage}[bludgeoning]`);
      await roll.evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: injures themself (typically bludgeoning, piercing or slashing)` });
      await combatant.actor.applyDamage({ damage: roll, token: combatant.token }); // dmg-reaction: self critical failure self damage
      await applyDefeatIfReducedToZero(combatant);
      result.selfDamage = roll.total;
      notes.push(`injures themself for ${roll.total}`);
    } catch (err) {
      console.error(`#1176: applying ${item.name}'s self-damage failed:`, err.message);
      gm.push(`${item.name}: self-damage could not be applied; roll ${block.selfDamage} by hand.`);
    }
    result.tone = "failure";
  } else if (block && mode === "heal" && block.heal) {
    const healed = await applyNpcSelfHeal(combatant, item, { params: { formula: block.heal } }, { target });
    if (!healed.performed) return { performed: false };
    result.healed = healed.healed;
    result.tone = "success";
    notes.push(`repairs ${targetName} for ${healed.healed} HP`);
    if (params.repairLimit && healed.healed > 0) {
      try {
        await target.actor.setFlag(MODULE_ID, TINKER_FLAG, { round: combat.round ?? 0, sourceId: combatant.id });
      } catch (err) {
        console.error(`#1176: recording the repair limit on ${targetName} failed:`, err.message);
        gm.push(`${item.name}: could not record the repair limit on ${targetName}; it should not be tinkered again until Repaired.`);
      }
    }
    if (block.effectUuid) {
      try {
        const effect = await fromUuid(block.effectUuid);
        const source = typeof effect?.toObject === "function"
          ? agentSelfEffectSource(combatant, item, effect, target)
          : (console.debug(`#1176: ${block.effectUuid} did not resolve; using the fallback +1 attack effect`), tinkerFallbackEffectSource(combatant, item, target));
        await createCopiesOnEachSegment(target, source); // #3489: every segment of a troop construct
        result.effect = source.name;
      } catch (err) {
        console.error(`#1176: applying ${item.name}'s effect to ${targetName} failed:`, err.message);
        gm.push(`${item.name}: could not apply the +1 attack bonus effect to ${targetName}; add it manually.`);
      }
    }
  } else if (block && mode === "damage" && block.damage) {
    try {
      const type = chooseTinkerDamageType(target);
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`${block.damage}[${type}]`);
      await roll.evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: ${type} damage to ${targetName}` });
      await offerEnemyDamageReactions(combat, combatant, target, { damage: roll, token: target.token }); // dmg-reaction: wired the check-or-damage ability
      if (!target.isHazardToken) await applyDefeatIfReducedToZero(target);
      result.damaged = roll.total;
      result.tone = "success";
      notes.push(`deals ${roll.total} ${type} damage to ${targetName}`);
    } catch (err) {
      console.error(`#1176: applying ${item.name}'s damage failed:`, err.message);
      return { performed: false };
    }
  } else {
    notes.push(`tinkers with ${targetName} without effect`);
  }
  result.text = notes.join("; ");
  if (gm.length) result.gmNote = gm.join("\n");
  return result;
}

/** #1718: a `twoUnarmedStrikes` feat (Flurry of Blows) -- "Make two unarmed
 * Strikes. If both hit the same creature, combine their damage for the purpose
 * of resistances and weaknesses. Apply your multiple attack penalty to the
 * Strikes normally." Both Strikes go to `target` with the best ready unarmed
 * melee Strike in reach, at the turn's MAP and one step beyond it (no extra
 * penalty). Each hit's damage is HELD (rollAndApplyStrikeAtVariant's
 * `onDamage` hook) and then applied once as a single roll with one instance per
 * damage type, so resistances and weaknesses apply once to the total (see the
 * mechanism note in flurry-of-blows.mjs). If the first hit alone is certain to
 * defeat the target the second Strike is not made. No usable Strike at
 * execution time: nothing spent. */
async function executeTwoUnarmedStrikes(combat, combatant, item, descriptor, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!anySegmentSees(combatant, target, (a, b) => hasLineOfSight(combat, a, b))) return { performed: false }; // #4441: the nearest segment on each end
  const distance = nearestSquares(combatant, target, gridSize, chebyshevSquares);
  const action = unarmedStrikeActionFor(combatant.actor, distance, gridDistanceFt);
  if (!action) return { performed: false };
  await spendTargetedFeatUse(item);
  const actionSlug = action.item?.slug ?? action.slug ?? action.label;
  const mapIncrement = getAgentTurnState(combat, combatant.id).mapIncrement;
  const held = [];
  // #2379: Aging Strikes does not combine the damage (`combine: false`): each Strike applies its own.
  const extras = descriptor.params.combine === false ? null : { onDamage: async (roll, outcome) => { held.push({ roll, outcome }); return true; } };
  const hpStart = totalHitPoints(target.actor);
  const outcomes = [];
  for (let i = 0; i < descriptor.params.count; i++) {
    if (target.isDefeated || combatant.isDefeated) break;
    if (i > 0 && held.length && wouldDefeatTarget(target.actor, held[0].roll)) break;
    outcomes.push((await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement + i, extras)) ?? null);
  }
  const gmLines = [];
  // #1751: HP (plus temp HP) before the combined damage lands, so Stunning
  // Blows can tell whether any damage got through resistances/immunities.
  const hpBefore = totalHitPoints(target.actor);
  let damageApplied = false;
  if (held.length) {
    try {
      const combined = await buildCombinedDamageRoll(held, {
        DamageRoll: CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"),
        targetActor: target.actor,
        userId: game.userId,
      });
      const outcome = held.some((h) => h.outcome === "criticalSuccess") ? "criticalSuccess" : "success";
      const shieldBlock = await resolveShieldBlockForHit(combat, combatant, target, combined);
      const protection = await resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(combined.total) || 0, allowNpc: true }); // #1887
      await applyDamageWithProtection(target.actor, {
        damage: combined,
        token: target.token,
        outcome,
        ...(shieldBlock ? { shieldBlockRequest: true } : {}),
      }, protection);
      damageApplied = true;
      await applyDefeatIfReducedToZero(target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1718: ${item.name}'s combined damage failed:`, err?.message);
      gmLines.push(`${item.name}: the combined damage could not be applied (${err?.message}) -- apply the two damage rolls by hand`);
    }
  }
  // #1751: Stunning Blows -- never throws (resolveStunningBlows logs and swallows).
  const stun = damageApplied
    ? await resolveStunningBlows({
        combat, monk: combatant, target, outcomes,
        appliedDamage: hpBefore - totalHitPoints(target.actor),
        agentControlled: true,
      })
    : { fired: false };
  return {
    performed: true,
    attacks: outcomes.length,
    strikeOutcomes: outcomes,
    damageDealt: Math.max(0, hpStart - totalHitPoints(target.actor)), // #2379
    text: stun.fired ? `${strikeResultText(outcomes)}; ${stun.text}` : strikeResultText(outcomes),
    tone: strikeTone(outcomes),
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
}

/** #1754: the core collaborators combat-three-ranged-strikes.mjs gets (it never imports this file, #2388). */
const THREE_RANGED_CORE = Object.freeze({
  hasLineOfSight, chebyshevSquares, strikeUsable, actionReachSquares, spendTargetedFeatUse, getAgentTurnState,
  rollAndApplyStrikeAtVariant, resolveShieldBlockForHit, resolveAllyProtection, applyDamageWithProtection,
  applyDefeatIfReducedToZero, strikeResultText, strikeTone,
});

/** #2283: the core collaborators penetrating-fire.mjs gets (it never imports this file, #2388). */
const PENETRATING_FIRE_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, coverInputFor, resolveOpponent: resolveOpponentForTurn, hasLineOfSight, pf2eDistanceFeet, applyDefeatIfReducedToZero, withDialogsSuppressed, strikeUsable, HIT_TONES, REACH_EPSILON });

/** #2276: the core collaborators paired-shots.mjs gets (it never imports this file, #2388). */
const PAIRED_SHOTS_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, resolveShieldBlockForHit, resolveAllyProtection, applyDamageWithProtection, applyDefeatIfReducedToZero, HIT_TONES, REACH_EPSILON });

/** #3165: the core collaborators spellstrike-recharge-feats.mjs gets (it never imports this file, #2388). */
const RECHARGE_FEAT_CORE = Object.freeze({
  isSpellstrikeCharged, recordSpellstrikeCharge, stepToward, resolveOpponentForTurn, chebyshevSquares, hasLineOfSight, actionReachSquares, getAgentTurnState,
  twinStrikePair: twinFeintStrikePair, rollAndApplyStrikeAtVariant: (...args) => rollAndApplyStrikeAtVariant(...args), creaturesInShapeAt, shapeGeometryNote, rollSharedDamageAndSaves, pushTokenAway,
  isOpponent: (combat, me, c) => combatantOpponents(combat, me).some((o) => o.id === c.id),
  applyDefeat: (c) => applyDefeatIfReducedToZero(c),
  get DamageRoll() { return CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0]; },
});

const WORD_OF_ADVICE_CORE = Object.freeze({ combatantAllies, actorHasCondition, detectableOpponents, pf2eDistanceFeet, npcStrikeActions, inStrikeReach, bestMoveMode, strideByPosture, npcStrikeSeries, applyMoveBonusDamage, afterDamage: applyDefeatIfReducedToZero, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits });
/** #2381: the core collaborators npc-ongoing-execute.mjs gets (it never imports this file, #2388). */
/** #2418: what smoke-cone-execute.mjs reads from the combat core. */
const SMOKE_CORE = Object.freeze({ isActiveGm: isActiveGmClient, isModuleCombat, rollSave: rollSaveWithReactions, saveAreaFor, applyDegree: applyNpcAbilityDegree, applyDefeat: applyDefeatIfReducedToZero });
const AREA_DEGREE_CORE = Object.freeze({ combatantTargets, combatantAllies, computeConePlacements, rollSaveWithReactions, saveAreaFor, applyDegree: applyNpcAbilityDegree, applyDefeatIfReducedToZero, actionItemSlug, featGatingTraits });
/** #3481: the core collaborators npc-basic-burst-execute.mjs gets (it never imports this file, #2388). */
const BASIC_BURST_CORE = Object.freeze({ combatantTargets, combatantAllies, computeAreaPlacements, rollSaveWithReactions, saveAreaFor, applyBasicSaveDamage, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, whisperGmContent, strideByPosture, applyDegree: applyNpcAbilityDegree, computeConePlacements, createEffect: createTimedEffectFromRules, createZone, applyHpLoss: (combat, combatant, amount) => applyHpLoss(combatant?.actor, amount, { applyDefeat: () => applyDefeatIfReducedToZero(combatant) }), markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker) }); // #3828: the Escape record of a held condition; #3797: a selfHpLoss rider is HP loss; // #3718: a row's timed zone and the hold marker (the mist's flag); #3650: a cone mode; #3647: the riders (recharge, GM note, the Stride after); #3649: the failure riders

/** #1118: a `sequence` override feat -- an ordered list of steps run through the
 * existing executors (feat-action-sequences.mjs runSequence owns the abort and
 * refund rules). The Mythic spend, the DC and the `requires` are re-checked
 * NOW (a reaction may have spent a point, or the last action record moved on)
 * and the feat card / frequency are spent once, when the first step resolves.
 * `performed: false` (nothing resolved) leaves the action unspent. */
async function executeSequenceFeat(combat, combatant, item, descriptor, target) {
  const actor = combatant.actor;
  const params = descriptor.params;
  const useId = `${item.id}:${foundry.utils.randomID?.() ?? Math.random().toString(36).slice(2)}`;
  const deps = {
    ...sequenceStepExecutors(combat, combatant, item, descriptor),
    ...rageFinishExecutors({ combatant, item, loadEffect: (uuid) => fromUuid(uuid), sourceOf: agentSelfEffectSource }), // #3318
    ...selfCheckExecutors({ combatant, item, loadEffect: (uuid) => fromUuid(uuid), sourceOf: agentSelfEffectSource, localize: localizeKey }), // #3338
    requirementsHold: () =>
      sequenceRequirementsHold({
        requires: params.requires,
        lastAction: getAgentTurnState(combat, combatant.id).lastAction,
        lastEvent: getCreatureLog(combat, combatant.id).current.at(-1) ?? null,
        target,
        weaponMatches: (p) => sequenceWeaponMatches(actor, p),
      }),
    resolveDC: (spec) => resolveFeatDC(actor, spec),
    canSpendMythic: (n) => canSpendMythic(actor, n),
    spendMythic: (n) => spendMythic(actor, n, { reason: item.name, useId }),
    gainMythic: (n) => gainMythic(actor, n, { reason: `refund ${item.name}`, useId }),
    onFirstResolved: () => spendTargetedFeatUse(item),
    applyApproximate: (args) => applyApproximate({ ...args, deps: sequenceApproximateDeps(combatant, item) }),
  };
  // The result's gmNote reaches the GM on the AI turn card (#925).
  const result = await runSequence({ descriptor: { ...descriptor, slug: item.slug }, combat, combatant, target, deps });
  // #1859: Coordinated Charge's allies' half rides the strike step's own result.
  if (item.slug === "coordinated-charge") {
    try {
      await raiseCoordinatedCharge(combat, combatant, target, result);
    } catch (err) {
      console.error(`${MODULE_ID} | #1859: the Coordinated Charge reaction failed:`, err?.message ?? err);
    }
  }
  return result;
}

/**
 * #1871: Devastating Spellstrike's emanation: every living enemy of `combatant`
 * within 5 ft of `target` (its footprint, diagonals included; line of effect from
 * the target, as the module's auras use it), the target excluded, takes
 * `devastatingDamage(level)` of the spell's first damage type, plus the Arcane
 * Cascade bonus when the Magus is in that stance. No attack roll and no save;
 * resistance and the rest apply through the system's own `applyDamage`. Allies,
 * the Magus and defeated combatants are never hit. Never throws: a victim whose
 * damage fails is named in a GM line and the others still take theirs.
 * Returns `{ hits: [{ targetId, damage }], gmLines }`.
 */
export async function applyDevastatingEmanation(combat, combatant, target, { spell, level } = {}) {
  const hits = [];
  const gmLines = [];
  try {
    const { type: damageType, all } = spellFirstDamageType(spell);
    if (!damageType) {
      gmLines.push(`Devastating Spellstrike: ${spell?.name ?? "the spell"} has no damage type to channel -- the emanation damage was not applied`);
      return { hits, gmLines };
    }
    const base = devastatingDamage(level);
    const cascade = arcaneCascadeBonus(combatant.actor);
    const damage = base + cascade.bonus;
    if (all.length > 1) gmLines.push(`Devastating Spellstrike: ${spell.name} deals several damage types (${all.join(", ")}); the emanation uses the first, ${damageType}`);
    if (!cascade.readable) gmLines.push("Devastating Spellstrike: in Arcane Cascade stance but its extra damage could not be read -- add the status bonus to the emanation damage by hand");
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0];
    const victims = combatantOpponents(combat, combatant).filter(
      (o) => o.id !== target.id && o.token && nearestSquares(target, o, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= 5 && combatantsSee(combat, target, o), // #4441
    );
    // #4485: ONE emanation roll for every victim (owner ruling)
    const sharedRoll = onceRoll(async () => {
      const r = new DamageRollClass(`${damage}[${damageType}]`);
      await r.evaluate();
      return r;
    });
    for (const victim of victims) {
      try {
        const roll = await sharedRoll();
        if (!roll) throw new Error("the emanation damage roll failed");
        await offerEnemyDamageReactions(combat, combatant, victim, { damage: roll, token: victim.token }); // dmg-reaction: wired the devastating emanation
        await applyDefeatIfReducedToZero(victim);
        hits.push({ targetId: victim.id, damage });
      } catch (err) {
        console.warn("#1871: Devastating Spellstrike emanation damage failed:", err?.message ?? err);
        gmLines.push(`Devastating Spellstrike: the emanation damage to ${victim.name ?? victim.id} failed -- apply ${damage} ${damageType} by hand`);
      }
    }
  } catch (err) {
    console.warn("#1871: Devastating Spellstrike emanation failed:", err?.message ?? err);
    gmLines.push("Devastating Spellstrike: the emanation damage failed -- apply it by hand");
  }
  return { hits, gmLines };
}

/**
 * #1784: a block's `selfEffects` on the user: temporary HP (never lowering existing temp HP) and self
 * damage (through the damage path and the normal defeat check). Returns one note per effect; never throws.
 */
async function applySelfEffects(combatant, selfEffects) {
  const notes = [];
  for (const effect of selfEffects ?? []) {
    try {
      if (effect.kind === "tempHp") {
        const actor = combatant.actor;
        const existing = actor.system?.attributes?.hp?.temp ?? 0;
        const next = largerTempHp(existing, effect.amount);
        if (next !== existing) await actor.update({ "system.attributes.hp.temp": next });
        notes.push(`${combatant.name} gains ${effect.amount} temporary HP`);
      } else if (effect.kind === "selfDamage") {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(`${effect.formula}[${effect.damageType}]`);
        await roll.evaluate();
        await combatant.actor.applyDamage({ damage: roll, token: combatant.token }); // dmg-reaction: self a block's self damage
        await applyDefeatIfReducedToZero(combatant);
        notes.push(`${combatant.name} takes ${effect.formula} ${effect.damageType} damage`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1784: self effect ${effect?.kind} failed:`, err?.message);
      notes.push(`${combatant.name}: ${effect?.kind} could not be applied; apply it by hand`);
    }
  }
  return notes;
}

// Moved names the core still uses but did not export (it imports them back):
export { maybeRunDeathReactionAfterSystemDefeat, applyManualStrikeDamage, WORD_OF_ADVICE_CORE, AREA_DEGREE_CORE, BASIC_BURST_CORE, THREE_RANGED_CORE, rollAndApplyStrikeMarked, RECHARGE_FEAT_CORE, rollAndApplyDamage, executeNpcTrample, executeStrideStrikes, moveSaveDeps, executeNpcMoveStrike, applyAllHitRider, applyBasicSaveDamagePlusCriticalDeath, strikeSaveCore, executeEquipmentStrike, executeSingleRollMultiAC, executeRend, executeStrikeWithAreaSave, castTierScalingAreaSpellAndApplySavesMarked, castAutoHitAreaSpellAndApplyDamageMarked, killCombatant, SMOKE_CORE, applyNpcCheckHeal, executeTwoUnarmedStrikes, executeSequenceFeat, PENETRATING_FIRE_CORE, PAIRED_SHOTS_CORE, applySelfEffects };
