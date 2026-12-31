/**
 * #2728 PR 10 of the recursive-group series: layers 25-26 of scripts/dungeon-combat.mjs, moved here verbatim -- the NPC self-ability
 * vocabulary and executor, the NPC move / strike executors, the save- and attack-spell casts and save-outcome turn hooks, swallow,
 * spellstrike, command-minion and sustained-spell code.
 * Two recursive-group seam functions live here (computeNpcSelfEntries, executeNpcSelfCandidate); their registerSeam calls stay in the
 * core, which imports both back.
 * Everything below depends only on non-core modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { withUnsettlingMovement } from "./unsettling-movement.mjs"; // #2016
import { makeUnsettlingDeps } from "./unsettling-movement-hooks.mjs"; // #2016
import { applyNpcClaimCorpse, claimOffered } from "./corpselight-hooks.mjs"; // #2301
import { damageTypesForStrike } from "./agent-candidates.mjs";
import { getEventTable, matchEventEntry } from "./npc-event-history.mjs"; // #1688
import { loadPossessionTable, matchPossessionEntry } from "./npc-fungal-possession.mjs"; // #1702
import { loadChooseOneTable, matchChooseOneEntry } from "./npc-choose-one.mjs"; // #1701
import { loadOwnStateTable, ownStateEntryFor } from "./npc-own-state.mjs"; // #1686
import { isApplicableOwnState } from "./npc-own-state-apply.mjs"; // #1686
import { loadNearbyTable, matchNearbyEntry } from "./npc-nearby-creature.mjs"; // #1687
import { loadRiderTable, getRiderTable, matchRiderEntry } from "./npc-spell-weapon-riders.mjs"; // #1700
import { loadDrainTable, drainEntryFor } from "./npc-drain.mjs"; // #1684
import { loadStrikeSaveTable } from "./npc-strike-save.mjs"; // #2379
import { loadMoveSaveTable } from "./npc-move-save.mjs";
import { finishMoveSave } from "./npc-move-save-execute.mjs"; // #2380
import { takeOptionalEndStrike } from "./npc-optional-end-strike.mjs"; // #2809
import { loadDiveTable } from "./npc-powerful-dive.mjs"; // #2397
import { executeStrikeThenSave } from "./npc-strike-save-execute.mjs"; // #2379
import { placeToken } from "./scripted-move.mjs"; // #3820
import { loadHatTossTable, executeHatToss } from "./hat-toss.mjs"; // #2758
import { loadGrabSaveTable, grabSaveEntryFor } from "./npc-grab-save.mjs"; // #2023
import { CORPSE_HEAL_EFFECT_FAMILY, applyCorpseHealEffect } from "./npc-corpse-heal-effect.mjs"; // #3041
import { loadStrikeRiderTable } from "./strike-target-riders.mjs"; // #2790
import { loadAttachTable } from "./npc-attach.mjs"; // #2738
import { costScaledAreaSaveEntries, executeCostScaledAreaSave } from "./mandible-frenzy.mjs"; // #2230
import { bloodSprayEntries, executeBloodSpray, BLOOD_SPRAY_FAMILY } from "./blood-engorged.mjs"; // #2746
import { suspendSoulEntries, executeSuspendSoul, SUSPEND_SOUL_FAMILY } from "./suspend-soul.mjs"; // #2766
import { brandEntries, executeBrand, BRAND_FAMILY } from "./brand-of-impenitent.mjs"; // #2766
import { swarmingBitesEntries, executeSwarmingBites, runFollowUp, SWARMING_BITES_FAMILY } from "./swarming-bites.mjs"; // #2799
import { loadPleromaTable, pleromaEntries, executeGenerateSphere, executePropelSphere, GENERATE_FAMILY, PROPEL_FAMILY } from "./pleroma-spheres.mjs"; // #2981
import { armyGrabEntries, executeArmyGrab, ARMY_GRAB_FAMILY } from "./giant-ant-army.mjs"; // #2229
import { bondEntries, executeBondAbility, isHiddenBondedGuardian, BOND_FAMILY, RELEASE_FAMILY } from "./bond-lifecycle.mjs"; // #2011
import { loadMarkedTable, getMarkedTable, markedEntryFor } from "./npc-marked-target.mjs"; // #1760
import { loadGatedTable, getGatedTable, gatedEntryFor, usesFlagRecharge } from "./npc-gated-self.mjs"; // #1744
import { loadCastTable, getCastTable, castEntryFor } from "./npc-cast-with-ability.mjs"; // #1748
import { castWithAbilityCandidates, applyNpcCastWithAbility } from "./npc-cast-with-ability-runtime.mjs"; // #1748
import { loadCheckTable, getCheckTable, checkEntryFor } from "./npc-check-abilities.mjs"; // #1761
import { loadFireTable, fireEntryFor, getFireTable, switchAttunement } from "./npc-fire-abilities.mjs"; // #1591
import { getCarryTable, carryEntries } from "./npc-carry.mjs";
import { applyDispellingSpellstrike } from "./dispelling-spellstrike.mjs"; // #2226
import { parseSelfAbility, describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { recordCorpseConsumed } from "./pc-corpses.mjs";
import { loadCorpseTable } from "./npc-corpse-table.mjs"; // #1685
import { loadTimedTable } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { loadInhabitTable, inhabitEntryFor, inhabitEntries, reconcileInhabit } from "./inhabit-body.mjs"; // #1674
import { corpseDisplayName, describeCorpseAge } from "./corpses.mjs";
import { bindSuffocationCard } from "./breath-hooks.mjs";
import { findSaveOutcomeEffects, createRemainingAir } from "./save-outcome-effects.mjs";
import { onCombatantTurnStart as saveOutcomeTurnStart, onCombatantTurnEnd as saveOutcomeTurnEnd } from "./save-outcome-hooks.mjs";
import { compulsionOf, compulsionRangeEnds } from "./sustained-effects.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { findAfflictions, onAfflictionTurn } from "./afflictions.mjs";
import { clearAbilityMemory } from "./ability-memory.mjs";
import { releaseStolenItems } from "./stolen-items.mjs"; // #1979
import { executeNpcProseCandidate } from "./npc-prose-execute.mjs";
import { loadRageTable } from "./npc-rage.mjs"; // #1668
import { loadAllyAreaTable } from "./npc-ally-area-table.mjs"; // #1758, #1967
import { loadAllySingleTable } from "./npc-ally-single-table.mjs"; // #1759
import { rageEntries, applyRage, dismissRage } from "./npc-rage-execute.mjs"; // #1668
import { isLiveMinion } from "./npc-summon.mjs";
import { actorSizeOf as areaActorSizeOf } from "./area-move.mjs";
import { playAttackSpellSound } from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import { grabEntriesOf, releaseGrab } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { summarizeEffect, effectDurationLabel, effectRelevanceTier } from "./self-effect-summary.mjs";
import { endFeintOffGuard } from "./feint-off-guard-effect.mjs";
import { inArcaneCascade } from "./sustaining-steel.mjs"; // #1872
import { applyMeteoricTrail, readMeteoricType } from "./meteoric-spellstrike.mjs"; // #2225
import { overwhelmingBypass, chooseWhirlwindTargets, applyShatteringSpellstrike, isUnbreakableWeapon, spellMaxTargets } from "./spellstrike.mjs";
import { isSpellstrikeCharged, recordSpellstrikeCharge } from "./agent-feature-state.mjs";
import { kineticAuraEntry } from "./kinetic-state.mjs";
import { shapedUnlocks } from "./kinetic-aura-unlock.mjs"; // #2915
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { blastUnlockEntries } from "./elemental-blast.mjs"; // #2494, #3391
import { resolveReactionDef } from "./npc-reactions.mjs";
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import { isPickBroken } from "./vool-stake-pick.mjs";
import { glideEntries, executeGlide } from "./combat-glide.mjs"; // #2316
import { descriptorForCandidate } from "./rocketing-strafe-pistol.mjs"; // #2317
import { applySwordLightEmanation } from "./spellstrike-recharge-feats.mjs"; // #3165
import { loadSmokeTable } from "./smoke-cone.mjs"; // #2418
import { runSmokeBlast, runSmokeTurnEnd } from "./smoke-cone-execute.mjs"; // #2418
import { runWallTurnStart } from "./wall-of-fire-execute.mjs"; // #1991
import { diabolicImpalementEntries, executeDiabolicImpalement, DIABOLIC_IMPALEMENT_FAMILY } from "./diabolic-impalement.mjs"; // #2213
import { finishHoardDive } from "./treasure-dive.mjs"; // #2217
import { loadGlideTable, glideEntryFor, getGlideTable } from "./npc-glide.mjs"; // #2316
import { loadTwoStrikeTable, twoStrikeEntryFor, getTwoStrikeTable, twoStrikeEntries, executeNpcTwoStrike } from "./npc-two-strike.mjs"; // #2272
import { loadWordTable, wordEntryFor, getWordTable, wordOfAdviceEntries, executeWordOfAdvice, WORD_OF_ADVICE_FAMILY } from "./word-of-advice.mjs"; // #2831
import { loadShadowTable, shadowEntryFor, getShadowTable, infestedShadowEntries, executeInfestedShadow, INFESTED_SHADOW_FAMILY } from "./infested-shadow.mjs"; // #3743
import { loadSoulTable, soulEntryFor, getSoulTable, consumeSoulEntries, executeConsumeSoul, CONSUME_SOUL_FAMILY } from "./consume-soul.mjs"; // #2832
import { loadGrantTable, grantEntryFor, getGrantTable, allyReactionGrantEntries, executeAllyReactionGrant, ALLY_REACTION_GRANT_FAMILY } from "./ally-reaction-grants.mjs"; // #1949
import { loadOngoingTable, ongoingOffered, getOngoingTable } from "./npc-ongoing-effects.mjs"; // #2381
import { loadSoundMimicryTable, soundMimicryEntries, luringCryEntries, executeSoundMimicry, executeLuringCry, SOUND_MIMICRY_FAMILY, LURING_CRY_FAMILY } from "./sound-mimicry.mjs"; // #2765
import { falseFoeEntry, falseFoeEntries, executeFalseFoe, FALSE_FOE_FAMILY } from "./false-foe.mjs"; // #2765
import { loadEndedByTable, endedByEntryFor, getEndedByTable } from "./npc-ended-by.mjs"; // #2382
import { endedByEntries, executeEndedBy, ENDED_BY_FAMILY } from "./npc-ended-by-execute.mjs"; // #2382
import { ongoingEntries, executeOngoing, ONGOING_FAMILY } from "./npc-ongoing-execute.mjs"; // #2381
import { loadAreaDegreeTable, areaDegreeEntryFor, getAreaDegreeTable, AREA_DEGREE_FAMILY } from "./npc-area-degree.mjs"; // #2846
import { areaDegreeEntries, executeAreaDegree } from "./npc-area-degree-execute.mjs"; // #2846
import { loadBasicBurstTable, basicBurstEntryFor, getBasicBurstTable, BASIC_BURST_FAMILY } from "./npc-basic-burst.mjs"; // #3481
import { basicBurstEntries, executeBasicBurst } from "./npc-basic-burst-execute.mjs"; // #3481
import { changeCharactersEntries, executeChangeCharacters, CHANGE_CHARACTERS_FAMILY } from "./change-characters.mjs"; // #2130
import { isChangeCharactersItem } from "./change-characters-logic.mjs"; // #2130
import { loadBlindheimTable, blindheimEntryFor, getBlindheimTable, blindheimEntries, executeBlindheimLight, BLINDHEIM_FAMILY } from "./blindheim-light.mjs"; // #2271
import { MODULE_ID, partyActorIds, stakePickTable, actionItemSlug, actorActionItems, reactionDecisionNote, postReactionChat, attackReactionsInFlight, isUnsafeSelfEffectForNpc, actorAlreadyHasEffectFrom, actorHasCondition, requirementNeedsOpponents, walkedFeet, grantedConditionSlugs, ALLY_BUFF_FAMILIES, ALLY_HEAL_CAP, HEAR_COMMAND_FAMILIES, strikeUsable, WHIRLWIND_TARGET_CAP, MELEE_REACH_SQUARES, tokenCell, FIRE_SELF_FAMILIES, ensureCarryTable, ensureImpaleTable, resolveCombatantName, NPC_STRIKE_MULTI_TARGET, isActiveGmClient, combatantById, applyNpcSelfHeal, rollSkillAgainstDc, postNpcSelfUsage, escHtml, spendTargetedFeatUse, spellDamageTypes, SPELLSTRIKE_HIT, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isExcludedFromAutoPlay, isModuleCombat, lightFlatCheckMisses, combatantOpponents, pf2eDistanceFeet, setAbilityRecharge, getReactionUsed, markReactionUsed, safeFindAttackMessage, findPendingReactionId, updatePendingReaction, selfEffectFrequencyLabel, featGatingTraits, eligibleCorpsesFor, snapTokenToGrid, hasLineOfSight, npcMoveGmNote, applyPounceHidden, strikeDescriptorFor, setStrikeToggle, applyNpcInhabit, applyNpcExtractBones, applyNpcSecureBrain, applyNpcFungalPossession, applyNpcVolcanicPurge, doubleSpellstrikePairNow } from "./combat-leaves.mjs"; // #2388
import { spellTargetToken, spellTargetView, isAbilityRecharged, executeShieldBlock, rankSingleAllies, resolveAllyHealTargets, getAgentTurnState, swallowRecordOf, chooseOneEntries, weaponRiderEntry, grabSaveVocabularyEntry, drainVocabularyEntry, checkAbilityEntry, markedTargetEntry, castWithAbilityEntry, gatedSelfEntry, nearbyCreatureEntry, fungalPossessionEntry, eventHistoryEntry, writeSwallows, followSwallowed, beginCarryOrRelease, setMoverElevation, applyTeleportExtras, attackedThisTurnIds, applyNpcSelfEffect, applyNpcCorpseTempHp, applyNpcWeaponRider } from "./combat-leaves-2.mjs"; // #2388
import { detectableOpponents, npcSelfRequirementHolds, resolveAllyBuffTargets, rankCommandChoices, resolveHearCommandTargets, resolveCheckHealTargets, areaHealEntries, brainEntries, swallowCandidate, nearbyCandidate, drainCandidates, grabSaveCandidates, gatedSelfCandidate, withSwallowOffGuard, clearPounceDeferral, applyNpcAllyHeal, applyNpcCollectBrain, applyNpcInfuseCorpse, applyNpcGatedSelf, endSustainedOnTarget } from "./combat-leaves-3.mjs"; // #2388
import { combatantTargets, resolveOpponentForTurn, executeAcBonusReaction, dyingEntries, puppeteerEntries, repastEntries, fontEntries, nearestOpponent, answerConditionReaction, eventHistoryCandidate, chooseOneCandidate, riderCandidate, markedTargetCandidates, checkAbilityCandidates, castAbilityHost, possessionCandidate, fireAreaCandidate, fireSelfCandidate, attunementState, endSwallowsHeldBy, npcMoveDescriptorFor, finishCarry, planNpcMove, towFailedSaves, npcStrikeOptions, rageDeps, checkRageEnds, applyNpcAllyEffect, applyNpcHearCommandQuickened, applyNpcCorpseStrikeTransform, ownStateOffer, proseDeps, spellstrikeFeatNow, resolveSpellstrikePick } from "./combat-leaves-4.mjs"; // #2388
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { rollNpcAbilitySaveDetailed, rollSaveWithReactions, answerSaveReaction, CONSUME_SOUL_CORE, CHANGE_CHARACTERS_CORE, executeForcedMoveOutcome, executeStrikeWithOnHit, applyNpcAfterStrikeUse, applyNpcMarkedTarget } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, armyDeps, MIMICRY_CORE, ONGOING_CORE, ENDED_BY_CORE, BLINDHEIM_CORE, afflictionDeps, applyNpcAbilityDegree, HOARD_DIVE_CORE, executePostMoveSave, hatCore, applyNpcAreaSaveCondition, applyNpcChooseOne, applyNpcAreaHeal } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { DIABOLIC_IMPALEMENT_CORE, applyBasicSaveDamage, costScaledDeps, FALSE_FOE_CORE, WALL_OF_FIRE_CORE, executeConstrictLike, executeLastActionFollowUp, executeLastActionDispel, castSpellEntry, applyNpcEventHistory, applyNpcNearbyCreature } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { rollAndApplyStrikeAtVariant, INFESTED_SHADOW_CORE, executeHeldStrike, applyCarryRider, applyPathDamage, executeStrikeAgainstGrabbed, executeExtendedReachStrike, executeTwoTargetStrikes, executeEachInReach, executeStrikePlusSelfBuff, executeStrikeWithBleedOnDamage, executeCastThenStrike, applyNpcReleaseCorpse, applyNpcCorpseMoveBlast } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, GLIDE_CORE, ALLY_REACTION_GRANT_CORE, timedSelfStateEntries, stepToward, walkNpcMoveSteps, executeStrideStrikeChain, applyNpcCheckVsDc, applyNpcTimedSelfState, applyNpcTelepathicStride, spellstrikeFeint } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { applyManualStrikeDamage, WORD_OF_ADVICE_CORE, AREA_DEGREE_CORE, BASIC_BURST_CORE, RECHARGE_FEAT_CORE, executeNpcTrample, executeStrideStrikes, moveSaveDeps, executeNpcMoveStrike, strikeSaveCore, executeEquipmentStrike, executeSingleRollMultiAC, executeRend, executeStrikeWithAreaSave, SMOKE_CORE, applyNpcCheckHeal, applyDevastatingEmanation } from "./combat-strike-executors.mjs"; // #2728 PR 8
import { continueManualStrikeDamage, PLEROMA_CORE, TWO_STRIKE_CORE, computeTargetedActionVocabularyEntries, rollAndApplyStrike, applyNpcGrabSave, executeFireThenUse, rollSwallowDamage, executeBundleWithBothHitRider, executeMultiStrikeVariant, applySaveSpellOutcomeMarked, castAreaSpellAndApplySavesMarked, applyAttackSpellOutcome, saveOutcomeDeps, applyNpcOwnState, applyNpcFoeAreaDamage, applyNpcDrain, applyNpcDrainSoul, applyNpcSoulFeeding, applyNpcTrapSoul, executeSpellstrikeSupportMarked } from "./combat-npc-abilities.mjs"; // #2728 PR 9

/**
 * #1421: executes Fast Swallow, the reaction that runs the reactor's own Swallow Whole on the creature
 * it just grabbed. The grab and the swallow are re-checked live (nothing is spent when either went
 * stale). Swallow Whole's Athletics check is the reaction itself: a failed check still spends the
 * reaction (the grab is kept), and no action is spent either way. Returns `{ performed }`.
 */
async function executeFastSwallowReaction(combat, chosen, target, decision) {
  const { reactor, def, ctx } = chosen;
  const live = await swallowCandidate(combat, reactor, ctx.swallowItem);
  if (!live || live.target.id !== target.id) return { performed: false };
  let result = null;
  try {
    result = await applyNpcSwallowWhole(combat, reactor, ctx.swallowItem, live.descriptor, { targetId: target.id });
  } finally {
    // A check that was rolled (success or failure) spends the reaction, and so does a throw part-way;
    // only a swallow that never started (no roll available) leaves it unspent.
    if (result === null || result?.performed) await markReactionUsed(combat, reactor.id, combat.round);
  }
  if (!result?.performed) return { performed: false };
  await postReactionChat(reactor, target, def, reactionDecisionNote(decision, result.text ? `${reactor.name} ${result.text}.` : null));
  return { performed: true };
}

/**
 * #47: a human party member's manual Strike still goes through PF2e's own
 * roll -> chat card "Apply Damage" button, which resolves its recipient
 * from live `game.user.targets`/selection state — reproduced live as a
 * Fighter's damage roll correctly recording its target
 * (`flags.pf2e.context.target`) while the manual Apply click applied
 * damage to the Fighter's own actor instead. `rollAndApplyStrike` already
 * avoids this for NPC/agent-controlled strikes by never using the manual
 * button at all; this closes the same gap for a human's own strike by
 * reading the roll's own already-correct stored target instead of live
 * selection state, then applying damage itself — same
 * `applyDamage`/`applyDefeatIfReducedToZero` shape `rollAndApplyStrike`
 * already uses.
 *
 * Only acts for a combatant `isExcludedFromAutoPlay` already excludes from
 * this module's own auto-play (a human party member or a manually-added,
 * player-summoned ally) — every other combatant's damage is already
 * applied programmatically by `rollAndApplyStrike`/`rollAndApplyStrikeAtVariant`,
 * and letting this hook act on those too would double-apply the same hit.
 * GM-gated and scoped to this module's own managed combats, matching
 * `handleRangedAttackForReactiveStrike` immediately above. Registered
 * against `createChatMessage` in module.mjs.
 */
export async function handleManualStrikeDamage(message) {
  // #1648: createChatMessage fires on every GM client; only the active GM applies damage.
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "damage-roll") return;
  // "damage-roll" also covers spell/cantrip damage, not just Strikes — PF2e
  // tags a Strike's own roll options with "item:type:weapon" or
  // "item:type:melee" (never for a spell's damage roll), the same
  // roll-options-tag idiom `handleRangedAttackForReactiveStrike` above
  // already uses for "ranged". Scopes this hook to Strikes only, matching
  // its name and this issue's own request.
  if (
    !context.options?.includes("item:type:weapon") &&
    !context.options?.includes("item:type:melee")
  )
    return;
  if (message.flags?.pf2e?.appliedDamage) return;

  const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's attack
  if (!found0 || found0.combatant.isDefeated) return;
  const { combat, combatant: attacker } = found0;
  if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;

  // A target's UUID is always `...Scene.<id>.Token.<id>` for a live combat
  // token (linked or unlinked actor alike) — the trailing segment is the
  // token document's own id, the same id `Combatant#tokenId` carries.
  const targetTokenUuid = context.target?.token;
  if (!targetTokenUuid) return;
  const targetTokenId = targetTokenUuid.split(".").pop();
  const target = combatantForTokenId(combat, targetTokenId); // #3495
  if (!target) return;

  const damageRoll = message.rolls?.[0];
  if (!damageRoll) return;

  // #931: an AC-bonus reaction already turned this Strike's hit into a miss,
  // or its GM-confirm card is still open -- skip, or hold the damage until
  // the GM answers it.
  const attackMessage = safeFindAttackMessage(message);
  if (attackMessage?.id) {
    const inFlight = attackReactionsInFlight.get(attackMessage.id);
    if (inFlight) await inFlight;
    const misses = combat.getFlag(MODULE_ID, "reactionAttackMisses") ?? {};
    if (misses[attackMessage.id]) return;
    const pendingId = findPendingReactionId(
      combat,
      (p) => p.attackMessageId === attackMessage.id && p.status === "pending",
    );
    if (pendingId) {
      await updatePendingReaction(combat, pendingId, { damageMessageId: message.id });
      return;
    }
  }
  await continueManualStrikeDamage(combat, message, attacker, target);
}

/**
 * #931: the GM's answer to a reaction confirm card (`accept` true = use the
 * reaction). Re-resolves every document fresh by id; a card answered after
 * its round ended, or after the reactor already spent its reaction or left
 * the fight, is treated as declined. Using an AC-bonus reaction records the
 * miss (the held damage is dropped); Shield Block applies the held damage
 * with `shieldBlockRequest`; declining applies the held damage normally
 * (after an AC-bonus decline, Shield Block is still checked). Marks the card
 * resolved. Returns `"used"`, `"declined"`, or null when there was nothing
 * to answer.
 */
export async function answerReactionConfirm(combatId, confirmId, accept, { cardMessage = null } = {}) {
  if (!game.user.isGM) return null;
  const combat = game.combats?.get?.(combatId) ?? game.combats?.contents?.find((c) => c.id === combatId);
  if (!combat) return null;
  const pending = (combat.getFlag(MODULE_ID, "pendingReactions") ?? {})[confirmId];
  if (!pending || pending.status !== "pending") return null;
  const reactor = combatantById(combat, pending.reactorId);
  const def = resolveReactionDef(pending.defId, reactor?.actor); // #1031: an actor-derived id is not in the static registry
  const attacker = pending.attackerId ? combatantById(combat, pending.attackerId) : null;
  let use = !!accept && !!def;
  let reason = use ? null : accept && !def ? "that reaction is no longer available to the creature" : "declined by the GM";
  if (use && combat.round !== pending.round) {
    use = false;
    reason = "the round it was triggered in has ended";
  } else if (use && (!reactor || reactor.isDefeated)) {
    use = false;
    reason = "the reacting creature is no longer in the fight";
  } else if (use && getReactionUsed(combat, reactor.id, combat.round)) {
    use = false;
    reason = "it already used its reaction this round";
  }
  await updatePendingReaction(combat, confirmId, { status: use ? "used" : "declined" });

  const damageMessage = pending.damageMessageId ? game.messages?.get?.(pending.damageMessageId) : null;
  const chosen = { reactor, def, ctx: { ...pending.ctx } };
  const gmDecision = { source: "gm", rationale: null };
  try {
    if (def?.kind === "acBonus") {
      if (use) {
        await executeAcBonusReaction(combat, chosen, attacker, gmDecision, { attackMessageId: pending.attackMessageId });
      } else if (damageMessage && attacker && reactor) {
        await continueManualStrikeDamage(combat, damageMessage, attacker, reactor);
      }
    } else if (def?.kind === "damageReduction") {
      if (use) await executeShieldBlock(combat, chosen, attacker, gmDecision);
      if (damageMessage && attacker && reactor) {
        await applyManualStrikeDamage(combat, damageMessage, attacker, reactor, { shieldBlock: use });
      }    } else if (def?.kind === "ownSaveAdjust" || def?.kind === "otherSaveAdjust" || def?.kind === "saveBonus") {
      await answerSaveReaction(combat, pending, reactor, def, use); // #960
    } else if (def?.kind === "conditionNegate") {
      await answerConditionReaction(combat, pending, reactor, def, use); // #960
    }
  } finally {
    if (cardMessage) {
      const resolvedText = use ? `${def?.label ?? "Reaction"} used.` : `No reaction (${reason}).`;
      const content =
        String(cardMessage.content ?? "").replace(/<div class="pf2edc-reaction-confirm">[\s\S]*?<\/div>/, "") +
        game.i18n.format("PF2EDC.Dungeon.Combat.ReactionConfirmResolved", { result: resolvedText });
      await cardMessage.update({ content, [`flags.${MODULE_ID}.reactionConfirm.resolved`]: true });
    }
  }
  return use ? "used" : "declined";
}

/**
 * #934: the NPC self-buff/self-heal entries (npc-self-parse.mjs) `combatant`
 * can use right now -- the Foundry-touching half of the npcSelf vocabulary.
 * NPC actors only (a character's selfEffect actions are #910/#914's feat
 * vocabulary). Each parsed ability is kept only when: its cost fits,
 * frequency uses remain, it isn't recharging (the shared `abilityRecharge`
 * store); for an effect family, the linked effect resolves, passes
 * isUnsafeSelfEffectForNpc, isn't already active, and grants every
 * condition its prose names; for a heal, the creature is hurt; and every
 * requirement predicate holds against its detectable opponents (PF2e
 * distance). Anything unreadable is excluded, never defaulted to
 * available. Returns plain entries for agent-candidates.mjs's
 * buildNpcSelfVocabulary.
 */
export async function computeNpcSelfEntries(combat, combatant, actionsRemaining) {
  const actor = combatant?.actor;
  // #2846: a complex hazard (Zogototaru, a `hazard` actor in the pack) acts on its own turn; it is offered only its reviewed area-degree abilities.
  const isHazard = actor?.type === "hazard";
  if (actor?.type !== "npc" && !isHazard) return [];
  await loadCorpseTable(); // #1685: parseSelfAbility reads the reviewed exceptions synchronously
  await loadTimedTable(); // #1743: ... and the timed self-state table
  await loadOwnStateTable(); // #1686: parseSelfAbility reads the own-state table synchronously
  await loadRageTable(); // #1668: ... and the rage table
  await loadNearbyTable(); // #1687: nearbyCandidate matches items against the reviewed table
  await loadAllyAreaTable(); // #1758: parseSelfAbility reads the ally-area table synchronously
  await loadAllySingleTable(); // #1759: ... and the single-ally table
  await loadRiderTable(); // #1700: ... and the spell weapon rider table
  await loadDrainTable(); // #1684: drainCandidates matches items against the reviewed table
  await loadGrabSaveTable(); // #2023: grabSaveCandidates matches items against the reviewed table
  await loadStrikeRiderTable(); // #2790: a Strike candidate matches the reviewed Strike-target rider rows
  await loadAttachTable(); // #2738: the strike rider reminder skips a reviewed Attach
  await loadMarkedTable(); // #1760: markedTargetCandidates matches items against the reviewed table
  await loadSmokeTable(); // #2418: the breath's smoke rider matches the item against the reviewed table
  await loadCheckTable(); // #1761: checkAbilityCandidates matches items against the reviewed table
  await loadPossessionTable(); // #1702: possessionCandidate matches items against the reviewed table
  await loadGatedTable(); // #1744: gatedSelfCandidate matches items against the reviewed table
  await loadGlideTable(); // #2316: the Desmohund's Glide and Flying Leap
  await loadTwoStrikeTable(); // #2272: Irabel's Flurry of Blows
  await loadWordTable(); // #2831: the Vizier dragons' Word of Advice
  await loadGrantTable(); // #1949: I Am the Law! and Bark Orders
  await loadSoulTable(); // #2832: the Obcisidaemon's Consume Soul
  await loadShadowTable(); // #3743: Otari's Infested Shadow
  await loadOngoingTable(); // #2381: the reviewed ongoing-effect texts
  await loadSoundMimicryTable(); // #2765: the Leucrotta's Sound Mimicry and Luring Cry
  await loadEndedByTable(); // #2382: the reviewed ended-by texts
  await loadAreaDegreeTable(); // #2846: Zogototaru's Thrash
  await loadBasicBurstTable(); // #3481: Sacred Salvo and the other reviewed basic-save bursts
  await loadBlindheimTable(); // #2271: the Blindheim's Spotlight
  await loadPleromaTable(); // #2981: the Pleroma's Generate Sphere and Propel Sphere
  await loadFireTable(); // #1591: fireAreaCandidate matches items against the reviewed table
  await loadCastTable(); // #1748: castWithAbilityCandidates matches items against the reviewed table
  const inhabitTable = await loadInhabitTable(); // #1674
  await reconcileInhabit(actor, combat); // #1674: the record wins over a hand-toggled roll option
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  let opponents = null;
  const opponentsInFeet = () =>
    (opponents ??= detectableOpponents(combat, combatant).map((c) => ({
      actor: c.actor,
      distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
    })));
  const entries = [];
  for (const item of actorActionItems(actor)) {
    try {
      if (isHazard && !areaDegreeEntryFor(item, getAreaDegreeTable())) continue; // #2846
      // #1674: Inhabit Body / Abandon Body are recognized from the reviewed table, not the prose.
      const inhabit = inhabitEntryFor(item, inhabitTable);
      if (inhabit) {
        const cost = item.system?.actionType?.value === "action" ? item.system?.actions?.value : null;
        if (cost >= 1 && cost <= 3) {
          entries.push(...inhabitEntries(combat, combatant, item, inhabit, {
            itemId: item.id, slug: actionItemSlug(item), name: item.name, cost, traits: featGatingTraits(item),
            hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
          }, actionsRemaining));
        }
        continue;
      }
      // #1421: Swallow Whole is recognized from the reviewed table, not the prose.
      const swallow = await swallowCandidate(combat, combatant, item);
      if (swallow) {
        if (swallow.descriptor.cost <= actionsRemaining) {
          const targetName = swallow.target.name ?? swallow.target.actor?.name ?? swallow.target.id;
          entries.push({
            itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "swallowWhole", cost: swallow.descriptor.cost, traits: featGatingTraits(item),
            hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
            targetId: swallow.target.id, affectedIds: [swallow.target.id],
            summary: describeNpcSelfAbility(swallow.descriptor, { swallow: { targetName, dc: swallow.dc } }),
          });
        }
        continue;
      }
      // #2213: Diabolic Impalement is recognized from the reviewed carry table, one entry per claw-held creature.
      const impale = await diabolicImpalementEntries(combat, combatant, item, actionsRemaining, DIABOLIC_IMPALEMENT_CORE);
      if (impale.length) {
        entries.push(...impale);
        continue;
      }
      // #1591: the ravener's Manipulate Flames is recognized from the reviewed fire table, not the prose.
      const fireArea = await fireAreaCandidate(combat, combatant, item);
      if (fireArea) {
        if (fireArea.descriptor.cost <= actionsRemaining) {
          const { damage, damageType, rangeFeet } = fireArea.descriptor.params;
          entries.push({
            itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "foeAreaDamage", cost: fireArea.descriptor.cost, traits: featGatingTraits(item),
            hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
            targetId: null, affectedIds: fireArea.foes.map((c) => c.id),
            summary: `${item.name}: ${damage} ${damageType} damage to ${fireArea.foes.map((c) => c.name ?? c.actor?.name ?? c.id).join(", ")} (every foe within ${rangeFeet} feet taking persistent ${fireArea.descriptor.params.persistentType} damage; no save)`,
          });
        }
        continue;
      }
      // #1980: the one-action attunement switch: a candidate per other element whose abilities reach more creatures
      // than the current element's do.
      if (fireEntryFor(item, getFireTable())?.family === "attunementSwitch") {
        const entry = fireEntryFor(item, getFireTable());
        if (entry.cost <= actionsRemaining) {
          const state = await attunementState(combat, combatant);
          if (state && state.item === item) {
            const have = state.counts[state.current] ?? 0;
            for (const element of state.elements) {
              if (element === state.current || !((state.counts[element] ?? 0) > have)) continue;
              entries.push({
                itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "attunementSwitch", cost: entry.cost, traits: featGatingTraits(item),
                hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, effect: element,
                targetId: null, affectedIds: [], summary: `${item.name}: change attunement from ${state.current} to ${element} (its abilities reach ${state.counts[element]} creature(s), ${state.current}'s ${have})`,
              });
            }
          }
        }
        continue;
      }
      // #1980: a reviewed Totum Font self ability (Overflowing Tide, ...) is offered only by its own gate and never
      // falls through to the parser.
      if (FIRE_SELF_FAMILIES.has(fireEntryFor(item, getFireTable())?.family)) {
        const live = await fireSelfCandidate(combat, combatant, item);
        if (live && live.cost <= actionsRemaining) {
          entries.push({
            itemId: item.id, slug: actionItemSlug(item), name: item.name, family: live.entry.family, cost: live.cost, traits: featGatingTraits(item),
            hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
            targetId: live.targetId ?? null, affectedIds: live.targets.map((c) => c.id), summary: live.summary,
          });
        }
        continue;
      }
      // #1688: a reviewed history ability (its text is in the table) is offered only by its own gate.
      const history = await eventHistoryCandidate(combat, combatant, item);
      if (history || matchEventEntry(getEventTable(), item)) {
        if (history && history.entry.cost <= actionsRemaining) entries.push(eventHistoryEntry(combat, combatant, item, history));
        continue;
      }
      // #1702: Fungal Possession is recognized from the reviewed table and offered only by its own history gate.
      if (matchPossessionEntry(await loadPossessionTable(), item)) {
        const live = await possessionCandidate(combat, combatant, item);
        if (live && live.entry.cost <= actionsRemaining) entries.push(fungalPossessionEntry(item, live));
        continue;
      }
      // #1701: a reviewed choose-one ability (Wicked Bite, Thrune Agent's Debilitating Strike) is offered one candidate
      // per option by its own gate; a trigger text (Kharostan's) is a reaction and never a self action.
      if (matchChooseOneEntry(await loadChooseOneTable(), item)) {
        const choose = await chooseOneCandidate(combat, combatant, item);
        if (choose && choose.entry.cost <= actionsRemaining) entries.push(...chooseOneEntries(combat, combatant, item, choose));
        continue;
      }
      // #1700: a reviewed spell weapon rider (or Divine Weapon, which is a trigger) never falls through.
      if (matchRiderEntry(getRiderTable(), item)) {
        const live = await riderCandidate(combat, combatant, item);
        if (live && live.entry.cost + (live.breathCost ?? 0) <= actionsRemaining) entries.push(weaponRiderEntry(combatant, item, live));
        continue;
      }
      // #1687: a reviewed nearby-creature ability is offered by its own gate and never falls through.
      if (matchNearbyEntry(await loadNearbyTable(), item)) {
        const near = await nearbyCandidate(combat, combatant, item);
        if (near && near.entry.cost <= actionsRemaining) entries.push(nearbyCreatureEntry(item, near));
        continue;
      }
      // #1684: a reviewed drain ability is offered per legal victim and never falls through to the parser.
      if (drainEntryFor(item)) {
        if (actionsRemaining >= 1) for (const found of await drainCandidates(combat, combatant, item)) entries.push(drainVocabularyEntry(item, found));
        continue;
      }
      // #2230: a reviewed cost-scaled area save (Mandible Frenzy) is offered per affordable action count and never falls through.
      const costScaled = await costScaledAreaSaveEntries(combat, combatant, item, actionsRemaining, costScaledDeps());
      if (costScaled) {
        entries.push(...costScaled);
        continue;
      }
      // #2746: the Strangleroot's reviewed Blood Spray is offered only while it is blood engorged and never falls through.
      const bloodSpray = await bloodSprayEntries(combat, combatant, item, actionsRemaining, costScaledDeps());
      if (bloodSpray) {
        entries.push(...bloodSpray);
        continue;
      }
      // #2766: the Quintessivore's Suspend Soul (a dying creature in range) and the Balisse's Brand of the Impenitent (a creature the GM marked as refusing to repent) are offered by their own gates and never fall through.
      const suspendSoul = await suspendSoulEntries(combat, combatant, item, actionsRemaining);
      if (suspendSoul) {
        entries.push(...suspendSoul);
        continue;
      }
      const brandOffers = await brandEntries(combat, combatant, item, actionsRemaining, costScaledDeps()); // #3278: the aura line of effect
      if (brandOffers) {
        entries.push(...brandOffers);
        continue;
      }
      // #2981: the Pleroma's reviewed Generate Sphere and Propel Sphere are offered by their own gates and never fall through.
      const sphereOffers = await pleromaEntries(combat, combatant, item, actionsRemaining, PLEROMA_CORE);
      if (sphereOffers) {
        entries.push(...sphereOffers);
        continue;
      }
      // #2799: a reviewed Swarming Bites (a swarm's bite against every enemy in its own space) is offered by its own gate and never falls through.
      const swarmBites = await swarmingBitesEntries(combat, combatant, item, actionsRemaining, swarmingBitesDeps(combat, combatant));
      if (swarmBites) {
        entries.push(...swarmBites);
        continue;
      }
      // #2229: the Giant Ant Army's reviewed Grasping Mandibles and Overwhelm are offered by their own gates and never fall through.
      const armyGrab = await armyGrabEntries(combat, combatant, item, actionsRemaining, armyDeps());
      if (armyGrab) {
        entries.push(...armyGrab);
        continue;
      }
      // #2011: a reviewed Bond with Host or Ward / Peel Away / Fly Free is offered by its own gates and never falls through.
      const bondOffers = await bondEntries(combat, combatant, item, actionsRemaining);
      if (bondOffers) {
        entries.push(...bondOffers);
        continue;
      }
      // #2023: a reviewed grabbed-creature save ability is offered per legal target and never falls through to the parser.
      const grabSaveEntry = grabSaveEntryFor(item);
      if (grabSaveEntry) {
        if (actionsRemaining >= (grabSaveEntry.variant?.cost ?? 1)) for (const found of await grabSaveCandidates(combat, combatant, item)) entries.push(grabSaveVocabularyEntry(item, found));
        continue;
      }
      // #1760: a reviewed marked-target ability is offered per legal foe and never falls through to the parser.
      if (markedEntryFor(item, getMarkedTable())) {
        for (const found of await markedTargetCandidates(combat, combatant, item)) if (found.entry.cost <= actionsRemaining) entries.push(markedTargetEntry(item, found));
        continue;
      }
      // #1761: a reviewed check-and-debuff ability is offered per legal foe set and never falls through to the parser.
      if (checkEntryFor(item, getCheckTable())) {
        for (const found of await checkAbilityCandidates(combat, combatant, item)) if (found.entry.cost <= actionsRemaining) entries.push(checkAbilityEntry(item, found));
        continue;
      }
      // #1748: a reviewed cast-with-ability ability (Don Mask, Telepathic Ballad) is offered per usable option and never falls through.
      if (castEntryFor(actor, item, getCastTable())) {
        for (const found of await castWithAbilityCandidates(actor, item, castAbilityHost(combat, combatant))) if (found.entry.cost <= actionsRemaining) entries.push(castWithAbilityEntry(item, found));
        continue;
      }
      // #2316: the Desmohund's reviewed Glide and Flying Leap (offered by their own rule, never the parser).
      if (glideEntryFor(item, getGlideTable())) {
        entries.push(...glideEntries(combat, combatant, item, actionsRemaining, GLIDE_CORE));
        continue;
      }
      // #2272: a reviewed two-Strike ability (Irabel's Flurry of Blows) is offered per foe in reach and never falls through to the parser.
      if (twoStrikeEntryFor(item, getTwoStrikeTable())) {
        entries.push(...twoStrikeEntries(combat, combatant, item, twoStrikeEntryFor(item, getTwoStrikeTable()), actionsRemaining, TWO_STRIKE_CORE));
        continue;
      }
      // #2831: a reviewed Word of Advice (the Vizier dragons) is offered per legal ally and never falls through to the parser.
      if (wordEntryFor(item, getWordTable())) {
        entries.push(...wordOfAdviceEntries(combat, combatant, item, wordEntryFor(item, getWordTable()), actionsRemaining, WORD_OF_ADVICE_CORE));
        continue;
      }
      // #1949: a reviewed I Am the Law! / Bark Orders is offered as one entry naming the allies and never falls through to the parser.
      if (grantEntryFor(item, getGrantTable())) {
        entries.push(...await allyReactionGrantEntries(combat, combatant, item, grantEntryFor(item, getGrantTable()), actionsRemaining, ALLY_REACTION_GRANT_CORE)); // #3735: a useAbility entry is async
        continue;
      }
      // #3743: Otari's reviewed Infested Shadow is offered as its best pair and never falls through to the parser.
      if (shadowEntryFor(item, getShadowTable())) {
        entries.push(...(await infestedShadowEntries(combat, combatant, item, shadowEntryFor(item, getShadowTable()), actionsRemaining, INFESTED_SHADOW_CORE)));
        continue;
      }
      // #2832: the Obcisidaemon's reviewed Consume Soul is offered as one mode and never falls through to the parser.
      if (soulEntryFor(item, getSoulTable())) {
        entries.push(...consumeSoulEntries(combat, combatant, item, soulEntryFor(item, getSoulTable()), actionsRemaining, CONSUME_SOUL_CORE));
        continue;
      }
      // #2765: the Leucrotta's reviewed Sound Mimicry / Luring Cry (and Graul's Sound Mimicry) are offered by their own rules and never fall through.
      const mimicOffers = (await soundMimicryEntries(combat, combatant, item, actionsRemaining, MIMICRY_CORE)) ?? (await luringCryEntries(combat, combatant, item, actionsRemaining, MIMICRY_CORE));
      if (mimicOffers) {
        entries.push(...mimicOffers);
        continue;
      }
      // #2765: the Japalisura's reviewed False Foe (a check-first ongoing row) is offered per adjacent foe and never falls through.
      if (falseFoeEntry(item, getOngoingTable())) {
        entries.push(...((await falseFoeEntries(combat, combatant, item, falseFoeEntry(item, getOngoingTable()), actionsRemaining, FALSE_FOE_CORE)) ?? []));
        continue;
      }
      // #2381: a reviewed ongoing-effect text (a curse, a stack, a repeat save) is offered per legal target and never falls through to the parser.
      if (ongoingOffered(item, getOngoingTable())) {
        entries.push(...(await ongoingEntries(combat, combatant, item, ongoingOffered(item, getOngoingTable()), actionsRemaining, ONGOING_CORE)));
        continue;
      }
      // #2382: a reviewed ended-by text (a condition held until an Escape, Interact actions or a timer ends it), offered per legal target and never the parser.
      if (endedByEntryFor(item, getEndedByTable())) {
        entries.push(...(await endedByEntries(combat, combatant, item, endedByEntryFor(item, getEndedByTable()), actionsRemaining, ENDED_BY_CORE)));
        continue;
      }
      // #2846: a reviewed non-basic area save with per-degree outcomes (Zogototaru's Thrash), offered by its own rule and never the parser.
      if (areaDegreeEntryFor(item, getAreaDegreeTable())) {
        entries.push(...(await areaDegreeEntries(combat, combatant, item, areaDegreeEntryFor(item, getAreaDegreeTable()), actionsRemaining, AREA_DEGREE_CORE)));
        continue;
      }
      if (basicBurstEntryFor(item, getBasicBurstTable())) { entries.push(...(await basicBurstEntries(combat, combatant, item, basicBurstEntryFor(item, getBasicBurstTable()), actionsRemaining, BASIC_BURST_CORE))); continue; } // #3481: a reviewed basic-save burst (Sacred Salvo), offered by its own rule and never the parser
      // #2130: Taljjae's reviewed Change Characters (offered by its own rule, never the parser).
      if (isChangeCharactersItem(item)) {
        entries.push(...changeCharactersEntries(combat, combatant, item, actionsRemaining, CHANGE_CHARACTERS_CORE));
        continue;
      }
      // #2271: the Blindheim's Spotlight (the light switch; offered by its own rule, never the parser).
      if (blindheimEntryFor(item, getBlindheimTable())) {
        entries.push(...blindheimEntries(combat, combatant, item, blindheimEntryFor(item, getBlindheimTable()), actionsRemaining, BLINDHEIM_CORE));
        continue;
      }
      // #1744: a reviewed gated self ability (an item, coins or the scene) is offered only while its gate holds and never falls through.
      if (gatedEntryFor(item, getGatedTable())) {
        const found = await gatedSelfCandidate(combat, combatant, item);
        if (found && found.entry.cost <= actionsRemaining) entries.push(gatedSelfEntry(item, found));
        continue;
      }
      const descriptor = parseSelfAbility(item);
      if (!descriptor) continue;
      // #1686: a reviewed own-state ability (table entry, explicit requirements) is offered by its own gate.
      if (descriptor.family === "ownState") {
        const own = await ownStateOffer(combat, combatant, item, descriptor, actionsRemaining);
        if (own) entries.push(own);
        continue;
      }
      if (descriptor.family === "rage") {
        // #1668: a reviewed rage or frenzy: its own start gate, and a free Dismiss while it lives.
        entries.push(...rageEntries(combat, combatant, item, descriptor, {
          itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "rage", cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }, actionsRemaining, rageDeps(combat)));
        continue;
      }
      // #1063: Font of Death's 1-action release is checked per entry.
      if (descriptor.cost > actionsRemaining && descriptor.family !== "corpseInfuse") continue;
      const uses = descriptor.frequency?.value;
      if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
      const slug = actionItemSlug(item);
      if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
      const traits = item.system?.traits?.value ?? [];
      if (descriptor.family === "dyingDrain" || descriptor.family === "dyingTrap" || descriptor.family === "dyingFeed") {
        // #1064: one entry per eligible dying creature (either side).
        entries.push(...dyingEntries(combat, combatant, descriptor, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }));
        continue;
      }
      if (descriptor.family === "timedSelfState") {
        // #1743: a reviewed timed self-state (Ectoplasmic Form, Death Gasp, Shed Armor).
        entries.push(...(await timedSelfStateEntries(combat, combatant, item, descriptor, {
          itemId: item.id, slug, name: item.name, family: descriptor.family, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        })));
        continue;
      }
      if (descriptor.family === "corpseCollect") {
        // #1062: a two-step corpse ability; see brainEntries.
        entries.push(...brainEntries(combat, combatant, descriptor, item, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }));
        continue;
      }
      if (descriptor.family === "corpseStrikeTransform") {
        // #1063: Ravenous Repast, one entry per eligible holy corpse.
        entries.push(...repastEntries(combat, combatant, descriptor, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(descriptor.frequency),
        }));
        continue;
      }
      if (descriptor.family === "corpseInfuse") {
        // #1063: Font of Death -- infuse entries, or the release while infused.
        entries.push(...fontEntries(combat, combatant, descriptor, item, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }, actionsRemaining));
        continue;
      }
      if (descriptor.family === "corpseMoveBlast") {
        // #1063: Necro Puppeteer, one entry per legal subject.
        entries.push(...puppeteerEntries(combat, combatant, descriptor, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }));
        continue;
      }
      if (descriptor.family === "areaHeal") {
        // #1057: one entry per usable effect of a choose-one aura pulse.
        entries.push(...areaHealEntries(combat, combatant, descriptor, item, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(descriptor.frequency),
        }));
        continue;
      }
      if (HEAR_COMMAND_FAMILIES.has(descriptor.family)) {
        // #1772: one entry affecting every ally who would benefit; none when
        // nobody would.
        const targets = resolveHearCommandTargets(combat, combatant, descriptor);
        if (!targets.length) continue;
        entries.push({
          itemId: item.id, slug, name: item.name, family: descriptor.family, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
          targetId: null,
          affectedIds: targets.map((c) => c.id),
          summary: describeNpcSelfAbility(descriptor, { allyNames: targets.map((c) => c.name ?? c.actor?.name ?? c.id) }),
        });
        continue;
      }
      let effectInfo = { effectSummary: null, durationLabel: null, tier: 2 };
      let effectSlug = null;
      if (descriptor.family === "allyHeal") {
        // #1056: the rider effect lands on the target (1 hour, finite), so
        // the actor-side safety/duration screen does not apply -- only its
        // slug is needed, for the per-target immunity check.
        const effect = await fromUuid(descriptor.params.rider.effectUuid);
        if (!effect) continue;
        effectSlug = effect.slug;
      } else if (descriptor.params.effectUuid) {
        const effect = await fromUuid(descriptor.params.effectUuid);
        if (!effect) continue;
        const rules = effect.system?.rules ?? [];
        const duration = effect.system?.duration;
        if (isUnsafeSelfEffectForNpc(rules, duration, { stance: traits.includes("stance"), reviewed: Boolean(descriptor.allyAreaEntryKey || descriptor.allySingleEntryKey) })) continue;
        effectSlug = effect.slug;
        // #981: an ally buff is gated per ally below, not on the actor itself.
        // #1685: Consume Organ refreshes its effect instead of being hidden by it.
        if (!ALLY_BUFF_FAMILIES.has(descriptor.family) && descriptor.family !== "corpseTempHp" && descriptor.family !== "corpseHealEffect" && actorAlreadyHasEffectFrom(actor, item, effect.slug)) continue;
        if (descriptor.conditions.length) {
          const granted = await grantedConditionSlugs(rules);
          if (descriptor.conditions.some((c) => !granted.has(c))) continue;
        }
        effectInfo = {
          effectSummary: summarizeEffect(rules),
          durationLabel: effectDurationLabel(duration),
          tier: effectRelevanceTier(rules),
        };
      }
      let hpFraction = null;
      if (descriptor.family === "selfHeal") {
        const hp = actor.system?.attributes?.hp;
        if (typeof hp?.value !== "number" || !(hp.max > 0) || hp.value >= hp.max) continue;
        hpFraction = hp.value / hp.max;
      }
      const needsOpponents = descriptor.requirements.some(requirementNeedsOpponents);
      const opponentsForCheck = needsOpponents ? opponentsInFeet() : [];
      // #982: a corpseNear requirement is resolved per corpse below.
      if (!descriptor.requirements.every((p) => p.type === "corpseNear" || npcSelfRequirementHolds(p, actor, opponentsForCheck, { combat, combatantId: combatant.id }))) continue;
      const base = {
        itemId: item.id,
        slug,
        name: item.name,
        family: descriptor.family,
        cost: descriptor.cost,
        traits: featGatingTraits(item),
        hpFraction,
        tier: effectInfo.tier,
        effectSummary: effectInfo.effectSummary,
        durationLabel: effectInfo.durationLabel,
        frequencyLabel: selfEffectFrequencyLabel(descriptor.frequency),
      };
      if (descriptor.family === "corpseClaim" && !claimOffered(combat, combatant)) continue; // #2301: wisp form, not in sunlight
      if (descriptor.corpse) {
        // #982: one entry per eligible adjacent corpse, youngest first.
        for (const corpse of eligibleCorpsesFor(combat, combatant, descriptor, slug)) {
          const corpseInfo = { name: corpseDisplayName(corpse), ageLabel: describeCorpseAge(corpse.age) };
          entries.push({
            ...base,
            targetId: corpse.tokenId,
            summary: describeNpcSelfAbility(descriptor, { hpFraction, ...effectInfo, corpse: corpseInfo }),
          });
        }
        continue;
      }
      if (ALLY_BUFF_FAMILIES.has(descriptor.family)) {
        // #981: one entry per placement (an emanation is centered on the
        // actor: one) or per legal single ally; an empty affected set is
        // simply not offered.
        const targets = resolveAllyBuffTargets(combat, combatant, descriptor, item, effectSlug);
        if (!targets.length) continue;
        const describeFor = (group) =>
          describeNpcSelfAbility(descriptor, { ...effectInfo, allyNames: group.map((c) => c.name ?? c.actor?.name ?? c.id) });
        if (descriptor.family === "allyEffectArea") {
          entries.push({ ...base, targetId: null, affectedIds: targets.map((c) => c.id), summary: describeFor(targets) });
        } else if (descriptor.allySingleEntryKey) {
          // #1759: a reviewed single-ally entry: one entry per ranked ally (cap 3), and per choice for a Command
          // (the choice key travels in `effect`, as a choose-one area ability's does).
          for (const choice of descriptor.params.choices ?? [null]) {
            const ranked = choice ? rankCommandChoices(combat, combatant, targets, choice.key) : rankSingleAllies(combat, combatant, targets, descriptor.params);
            for (const target of ranked.slice(0, ALLY_HEAL_CAP)) {
              entries.push({
                ...base, targetId: target.id, affectedIds: [target.id], ...(choice ? { effect: choice.key } : {}),
                ...(descriptor.params.audience === "all" && combatantOpponents(combat, combatant).some((o) => o.id === target.id) ? { hostileTarget: true } : {}), // #2726
                summary: describeNpcSelfAbility(descriptor, { ...effectInfo, allyNames: [target.name ?? target.actor?.name ?? target.id], choice }),
              });
            }
          }
        } else {
          for (const target of targets) {
            entries.push({ ...base, targetId: target.id, affectedIds: [target.id], summary: describeFor([target]) });
          }
        }
        continue;
      }
      if (descriptor.family === "allyHeal") {
        // #1056: one entry per eligible target (self included), most
        // wounded first; the target's HP, not the actor's, matters.
        for (const target of resolveAllyHealTargets(combat, combatant, descriptor, item, effectSlug)) {
          const hp = target.actor.system.attributes.hp;
          const targetName = target === combatant ? null : (target.name ?? target.actor?.name ?? target.id);
          entries.push({
            ...base,
            targetId: target.id,
            affectedIds: [target.id],
            hpFraction: hp.value / hp.max,
            summary: describeNpcSelfAbility(descriptor, { allyNames: targetName ? [targetName] : [], targetHp: { value: hp.value, max: hp.max } }),
          });
        }
        continue;
      }
      if (descriptor.family === "checkHeal") {
        // #1249: Vool's second mode, offered only while his stake pick is broken.
        if (descriptor.params.stakePick && isPickBroken(actor, await stakePickTable())) {
          entries.push({
            ...base,
            targetId: null, // self-only: the model sends targetId null for a self entry
            affectedIds: [combatant.id],
            checkMode: "repairPick",
            summary: describeNpcSelfAbility(descriptor, { checkHeal: { mode: "repairPick", targetName: "wooden stake pick", dc: descriptor.params.stakePick.dc } }),
          });
        }
        // #1176: one entry per legal (target, mode).
        for (const t of resolveCheckHealTargets(combat, combatant, descriptor.params, item)) {
          const targetName = t.combatant.name ?? t.combatant.actor?.name ?? t.combatant.id;
          entries.push({
            ...base,
            targetId: t.combatant.id,
            affectedIds: [t.combatant.id],
            checkMode: t.mode,
            summary: describeNpcSelfAbility(descriptor, { checkHeal: { mode: t.mode, targetName, dc: t.dc, gateNote: t.gateNote } }),
          });
        }
        continue;
      }
      entries.push({ ...base, summary: describeNpcSelfAbility(descriptor, { hpFraction, ...effectInfo }) });
    } catch (err) {
      console.warn(`#934: skipping unreadable NPC action item ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries;
}

/** #1120: the Channel Elements vocabulary entry, offered only when the aura is
 * down and bringing it up unlocks an allowlisted aura-dependent impulse that is
 * otherwise available (re-checked with one action fewer). Returns 0 or 1 entry
 * for buildFeatVocabulary's `kineticAuraEntries`. */
export function computeKineticAuraEntries(actor, opponents, turnState, gridDistanceFt = 5, round) { // #3391: the acting combat's round
  try {
    if (actor?.type !== "character") return [];
    const actionsRemaining = turnState?.actionsRemaining ?? 0;
    const probe = kineticAuraEntry(actor, [{}], { actionsRemaining, round });
    if (!probe) return [];
    const unlocked = computeTargetedActionVocabularyEntries(
      actor,
      opponents,
      { ...turnState, actionsRemaining: actionsRemaining - probe.cost },
      gridDistanceFt,
      { assumeAura: true },
    ).filter((e) => e.requires?.some((p) => p.type === "auraActive"))
      .concat(shapedUnlocks(actor, { ...turnState, actionsRemaining: actionsRemaining - probe.cost })) // #2915: the shapes the targeted builder skips
      .concat(blastUnlockEntries(actor, opponents, { ...turnState, actionsRemaining: actionsRemaining - probe.cost }, gridDistanceFt)); // #3391: Elemental Blast needs the aura too
    const entry = kineticAuraEntry(actor, unlocked, { actionsRemaining, round });
    return entry ? [entry] : [];
  } catch (err) {
    console.warn("#1120: skipping Channel Elements:", err.message);
    return [];
  }
}

/** #2799: the module's combat helpers swarming-bites.mjs takes through its deps bag (it imports no combat module); Blood Drain runs through the grab-save apply. */
function swarmingBitesDeps(combat, combatant) {
  return {
    opponents: combatantOpponents, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, afflictions: afflictionDeps, applyDegree: applyNpcAbilityDegree, // #2993: the per-degree conditions of a row
    applyBloodDrain: (followUp, victim) => runFollowUp(combatant, followUp, victim, (item, entry) => applyNpcGrabSave(combat, combatant, item, { entry, target: victim })),
  };
}

/**
 * #1980: Overflowing Tide: the font's own Elemental Eruption (executeFireThenUse: opponents in the emanation, the
 * save DC and damage read from the Eruption's text, its damage type from the attunement), then each creature that
 * rolled a save is pushed straight away from the font: `push.feet` on a failure or critical failure,
 * `push.successFeet` on a success or critical success, through the forced-move path (a wall or forbidden zone stops
 * it, falls and hazards are reported). Opponents only (allies are left to the GM, as the Eruption's note says).
 */
async function applyNpcEruptionPush(combat, combatant, item, live) {
  await postNpcSelfUsage(item);
  const eruption = await executeFireThenUse(combat, combatant, item, live.entry.then);
  const lines = [];
  for (const r of eruption.results ?? []) {
    const target = combatantById(combat, r.targetId);
    if (!target || isHiddenBondedGuardian(target)) continue; // #2857: a hidden guardian travels with its host, it is never pushed on its own
    const success = r.outcome === "success" || r.outcome === "criticalSuccess";
    const feet = success ? live.entry.push.successFeet : live.entry.push.feet;
    try {
      const text = await executeForcedMoveOutcome(combat, combatant, target, { kind: "forcedMove", op: "push", feet, directionFrom: "source", straight: true });
      lines.push(`${target.name ?? target.id}: ${r.outcome}, ${text}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1980: pushing ${target.name ?? target.id} failed:`, err?.message ?? err);
      lines.push(`${target.name ?? target.id}: ${r.outcome}, could not be pushed ${feet} ft -- move them by hand`);
    }
  }
  const text = [eruption.rider, ...lines].filter(Boolean).join("; ");
  return { performed: true, text, gmNote: eruption.gmNote ?? null };
}

/** #1421: the swallowed creature's own turn ended -- the listed damage again (its own turn only). Never throws. */
export async function swallowTurnEnd(combat, combatant) {
  try {
    const record = swallowRecordOf(combat, combatant?.id);
    if (!record || combatant.isDefeated) return;
    const swallower = Array.from(combat.combatants ?? []).find((c) => c.id === record.swallowerId);
    const total = await rollSwallowDamage(combatant, record.damage, `${combatant.name ?? "A creature"} takes damage inside ${swallower?.name ?? "its swallower"}`, swallower ? { combat, combatant: swallower } : null); // #4263
    return total;
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: swallow damage failed:`, err?.message ?? err);
    try {
      await whisperGmContent(`<p><strong>${escHtml(combatant?.name)}</strong>: could not apply the swallow damage; roll it by hand.</p>`);
    } catch {
      /* the log has it */
    }
  }
}

/**
 * #1421: Swallow Whole. An Athletics check against the grabbed creature's
 * Reflex DC; a failure changes nothing and keeps the grab (the action is
 * still spent). On a success the grab is released (the jaws are free again),
 * the creature gets native Grabbed and Slowed 1 (only those the module applied
 * are recorded, so the exit later removes just them; a Slowed from another
 * source is left alone), holds its breath (Remaining Air), takes the listed
 * damage once, and its token is placed in the swallower's cell. The record
 * goes in the combat flag `swallows`. `escapeDc` is the original grab's DC when
 * the grab record stores one, else the swallower's Athletics DC.
 */
export async function applyNpcSwallowWhole(combat, combatant, item, descriptor, candidate) {
  const live = await swallowCandidate(combat, combatant, item);
  if (!live || live.target.id !== candidate?.targetId) return { performed: false };
  const { target, grab, dc } = live;
  const { params } = descriptor;
  const targetName = target.name ?? target.actor?.name ?? target.id;
  const rolled = await rollSkillAgainstDc(combatant.actor, "athletics", dc);
  if (!rolled) return { performed: false };
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#1421: posting ${item.name}'s usage card failed:`, err.message);
  }
  if (rolled.degree !== "success" && rolled.degree !== "criticalSuccess") {
    return { performed: true, attacks: 0, degree: rolled.degree, tone: "failure", target: { id: target.id, name: targetName }, text: `fails to swallow ${targetName} whole (still grabbed)` };
  }
  const gm = [];
  const escapeDc = Number.isFinite(grab.record.escapeDc) ? grab.record.escapeDc : (combatant.actor?.skills?.athletics?.dc?.value ?? null);
  const restoreElevation = Number(target.token?.elevation) || 0;
  const hadSlowed = actorHasCondition(target.actor, "slowed");
  await releaseGrab(combat, combatant);
  const appliedConditions = [];
  for (const [slug, opts] of [["grabbed", undefined], ["slowed", { value: 1 }]]) {
    if (slug === "slowed" && hadSlowed) continue;
    if (slug === "grabbed" && actorHasCondition(target.actor, "grabbed")) continue;
    try {
      await target.actor.increaseCondition(slug, opts);
      appliedConditions.push(slug);
    } catch (err) {
      console.error(`${MODULE_ID} | #1421: applying ${slug} to ${targetName} failed:`, err?.message ?? err);
      gm.push(`${targetName}: could not apply ${slug}; add it by hand.`);
    }
  }
  const effectIds = [];
  try {
    const air = await createRemainingAir(target.actor);
    if (air?.created) {
      for (const e of findSaveOutcomeEffects(target.actor, "remainingAir")) if (e?.id) effectIds.push(e.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: Remaining Air for ${targetName} failed:`, err?.message ?? err);
    gm.push(`${targetName}: could not start Remaining Air; track their breath by hand.`);
  }
  const record = {
    swallowerId: combatant.id, damage: params.damage, rupture: params.rupture, size: params.size, targetSize: areaActorSizeOf(target.actor),
    escapeDc, restoreElevation, effectIds, appliedConditions,
  };
  await writeSwallows(combat, (r) => { r[target.id] = record; });
  const result = { performed: true, attacks: 0, degree: rolled.degree, tone: "success", target: { id: target.id, name: targetName } };
  try {
    result.damaged = await rollSwallowDamage(target, params.damage, `${item.name}: ${targetName} is swallowed whole`, { combat, combatant }); // #4263
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: applying ${item.name}'s damage failed:`, err?.message ?? err);
    gm.push(`${targetName}: could not apply the swallow damage ${params.damage}; roll it by hand.`);
  }
  try {
    if (target.token) await placeToken(target.token, { x: combatant.token.x, y: combatant.token.y, elevation: Number(combatant.token.elevation) || 0 }); // #3820
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: placing ${targetName} in the swallower's space failed:`, err?.message ?? err);
    gm.push(`${targetName}: could not be moved into the swallower's space; place the token by hand.`);
  }
  result.text = `swallows ${targetName} whole${result.damaged != null ? ` (${result.damaged} damage)` : ""}`;
  if (gm.length) result.gmNote = gm.join("\n");
  return result;
}

// --- #1385: carrying a grabbed creature -----------------------------------

/**
 * #932: executes a chosen movement ability. Re-resolves the item, its
 * parse, the target and the whole plan from the current board (the
 * "re-resolve at execution time" rule every executor follows); when nothing
 * is possible any more it returns `{ performed: false }` before spending
 * anything. Otherwise it spends a frequency use and the recharge (as the
 * system's own use-action card does), posts the ability card, then:
 *  - teleport: moves the token straight to the planned square
 *    (`displace`, no path -- teleportation triggers no movement reactions);
 *  - move: walks the planned route (walkNpcMoveSteps);
 *  - strike: walks to the Strike point, Strikes at the turn's current MAP
 *    if the target is still in reach (a reaction may have moved either
 *    creature), then -- hitAndRun -- moves away with the budget left. A
 *    disrupted move ends the activity: no Strike.
 * Returns `{ performed, moveStatus, attacks, strikeOutcomes, strikeSkipped,
 * gmNote }` for the AI turn card.
 */
export async function executeNpcMoveCandidate(combat, combatant, candidate) {
  await ensureCarryTable(combat, combatant); // #1385
  await ensureImpaleTable(combatant); // #1863
  await loadTimedTable(); // #1743
  const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
  await loadFireTable(); // #1591
  await loadMoveSaveTable(); // #2380
  await loadDiveTable(); // #2397
  const descriptor = item ? descriptorForCandidate(candidate, npcMoveDescriptorFor(combat, combatant, item), combatant.actor) : null; // #2317
  if (!descriptor) return { performed: false };
  // #1743: Shadow Step's 2-action heal variant must match its entry; anything else is stale.
  if (candidate.variant === "heal" && !(descriptor.plan.extras?.heal && descriptor.plan.extras.healAtCost === candidate.cost)) return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return { performed: false };
  // #1980: Tempest Charge never Strikes a creature the font already attacked this turn (a stale pick spends nothing).
  if (descriptor.plan.notAttackedThisTurn && attackedThisTurnIds(combat, combatant.id).has(target.id)) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  await snapTokenToGrid(combatant.token, gridSize);
  // #1864: Punishing Momentum's Strike option is a Strike at the held creature, not a move.
  if (candidate.variant === "stinger") return executeHeldStrike(combat, combatant, candidate, item, descriptor, target, { gridSize, gridDistanceFt });
  if (descriptor.plan.kind === "trample") return executeNpcTrample(combat, combatant, item, descriptor, target, gridSize);
  const planned = planNpcMove(combat, combatant, descriptor, candidate.posture, target);
  if (!planned.ok) return { performed: false, reason: planned.reason };

  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") {
    await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  }
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #932: posting ${item.name} failed:`, err.message);
  }
  const { plan } = descriptor;
  const result = { performed: true, moveStatus: "moved", attacks: 0, strikeOutcomes: [], strikeSkipped: null, gmNote: npcMoveGmNote(plan, planned.budget) };
  // #933: RAW, moving (or teleporting) ends a grab the mover holds -- #1385:
  // except a plain Stride or Fly move of a reviewed carry ability, which keeps
  // it and brings the creature along. A teleport, a Strike-plus move and the
  // swim, climb and burrow modes still release.
  const moves = planned.kind === "teleport" || planned.kind === "move" || planned.steps?.length > 0 || planned.retreatSquares > 0;
  let carry = { carrying: false, maxSquares: null };
  if (moves) {
    if (planned.kind === "move" && !plan.strideStrikes && !plan.strideStrikeChain) {
      carry = await beginCarryOrRelease(combat, combatant, planned.budget.mode, { speedSquares: planned.budget.squares, via: plan.carryVia ?? null });
    } else {
      await releaseGrab(combat, combatant);
    }
  }
  // #973: a Fly move raises the token before it walks (Region tests along the
  // path then use that elevation); any other move lands it first.
  if (moves && planned.kind !== "teleport") await setMoverElevation(combatant, planned.budget.mode);
  const suppressReactions = plan.suppressReactions === true;

  if (planned.kind === "teleport") {
    // #1743: Forest Step leaves the swallowed behind: they are released beside the starting square first.
    if (plan.extras?.leaveSwallowed) await endSwallowsHeldBy(combat, combatant.id, { reason: `left behind by ${item.name}` });
    await combatant.token.move({ x: planned.cell.gx * gridSize, y: planned.cell.gy * gridSize, action: "displace" });
    await releaseStolenItems(combatant.actor, combatant.token, { reason: "teleport", at: { x: planned.cell.gx * gridSize, y: planned.cell.gy * gridSize } }); // #1979
    if (!plan.extras?.leaveSwallowed) await followSwallowed(combat, combatant); // #1421
    const extras = plan.extras ? await applyTeleportExtras(combat, combatant, item, plan, candidate) : null;
    return { ...result, moveStatus: "teleported", ...(extras?.gmNote ? { gmNote: [result.gmNote, extras.gmNote].filter(Boolean).join("\n") } : {}) };
  }
  if (planned.kind === "move" && plan.strideStrikeChain) {
    return executeStrideStrikeChain(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
  }
  if (planned.kind === "move" && plan.strideStrikes) {
    // #1898: Flying Leap's "remains hidden until after this ability's Strikes" (the Pounce deferral, cleared after the loop).
    const pounce = plan.pounceHidden ? await applyPounceHidden(combat, combatant) : null;
    try {
      return await executeStrideStrikes(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
    } finally {
      if (pounce?.wasHidden) await clearPounceDeferral(combat, combatant);
    }
  }
  if (planned.kind === "move") {
    const walk = await walkNpcMoveSteps(combat, combatant, planned.walk.start, planned.walk.waypoint.steps, gridSize, { suppressReactions });
    result.moveStatus = walk.disrupted ? "disrupted" : "moved";
    // #1688: the mode and feet this move covered, for the creature event log.
    result.move = {
      mode: planned.budget.mode,
      feet: walkedFeet(planned.walk.waypoint.steps, { disrupted: walk.disrupted, here: tokenCell(combatant.token, gridSize), gridDistanceFt }),
    };
    const landed = carry.carrying ? await finishCarry(combat, combatant, { start: planned.walk.start, gridSize }) : null;
    // #1862: Rough Rampage-style damage and Clumsy for the creature that was dragged along.
    // Only when the carrier actually left its square (a Stride stopped before the first step
    // dragged nothing) and the captive was set down beside it.
    if (landed?.placed && !combatant.isDefeated) {
      const here = tokenCell(combatant.token, gridSize);
      const moved = here.gx !== planned.walk.start.gx || here.gy !== planned.walk.start.gy;
      const hash = descriptionHash(item.system?.description?.value);
      const entry = carryEntries(combatant.actor, getCarryTable()).find((e) => e.dragRider && e.kind === "action" && e.name === item.name && e.descriptionHash === hash);
      if (moved && entry) {
        const dragged = await applyCarryRider(combat, combatant, item, entry);
        if (dragged.results.length) {
          result.results = dragged.results;
          result.riders = [`${entry.dragRider.save} save: ${dragged.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ")}`];
        }
        if (dragged.lines.length) result.gmNote = [result.gmNote, ...dragged.lines].filter(Boolean).join("\n");
      }
    }
    // #1864: Punishing Momentum drops the creature at the end of the movement: it lands where finishCarry set it, the
    // grab and Grabbed end. #1868: the release applies the fall from the carrier's flight height.
    if (plan.carryVia?.dropAtEnd) {
      const droppedIds = grabEntriesOf(combat, combatant.id).map((e) => e.targetId);
      if (droppedIds.length) {
        await releaseGrab(combat, combatant);
        result.riders = [...(result.riders ?? []), `drops ${droppedIds.map((id) => resolveCombatantName(combat, id)).join(", ")} at the end of its movement`];
      }
    }
    // #1037: damage along the path actually walked (a disrupted move stops
    // where the token did), the starting square included.
    if (plan.pathDamage && !combatant.isDefeated) {
      const steps = planned.walk.waypoint.steps;
      let walked = steps;
      if (walk.disrupted) {
        const here = tokenCell(combatant.token, gridSize);
        const idx = steps.findIndex((c) => c.gx === here.gx && c.gy === here.gy);
        walked = idx >= 0 ? steps.slice(0, idx + 1) : [];
      }
      const hit = await applyPathDamage(combat, combatant, plan, [planned.walk.start, ...walked]);
      result.results = hit.results;
      result.riders = [
        hit.results.length
          ? `${plan.pathDamage.save} save: ${hit.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ")}`
          : "no creature along the path",
      ];
      if (hit.lines.length) result.gmNote = [result.gmNote, ...hit.lines].filter(Boolean).join("\n");
      // #1864: Shoving Shield Wall carries a creature that failed its save along for the rest of the Stride.
      if (plan.pathDamage.carryOnFailure && hit.results.length) {
        const tow = await towFailedSaves(combat, combatant, hit, [planned.walk.start, ...walked], { gridSize, gridDistanceFt });
        if (tow.towed.length) result.riders = [...(result.riders ?? []), `carried along: ${tow.towed.join(", ")}`];
        if (tow.notes.length) result.gmNote = [result.gmNote, ...tow.notes].filter(Boolean).join("\n");
      }
    }
    // #2380: a move-through-save ability (Heavy Stride, Burning Rush, Awful Approach, ...): the save of every creature the walk touched.
    if (plan.moveSave) await finishMoveSave(combat, combatant, item, plan, planned, walk, result, tokenCell(combatant.token, gridSize), moveSaveDeps(combat, combatant, gridSize, gridDistanceFt));
    if (plan.hoardDive) await finishHoardDive(combat, combatant, item, plan, planned, walk, result, { gridSize, gridDistanceFt }, HOARD_DIVE_CORE); // #2217
    // #972: Intimidating Display-style save for creatures the move ends beside.
    if (plan.postMoveSave && !walk.disrupted && !combatant.isDefeated) {
      const saves = await executePostMoveSave(combat, combatant, item, plan.postMoveSave);
      result.results = saves.results;
      result.riders = saves.adjacentCount
        ? [`${plan.postMoveSave.save} save: ${saves.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ")}`]
        : ["no adjacent creature, no save"];
      if (saves.lines.length) result.gmNote = [result.gmNote, ...saves.lines].filter(Boolean).join("\n");
    }
    // #1591: a reviewed move-then-use (Brilliance of Flame): the free use after a move that was not disrupted.
    if (plan.thenUse && !walk.disrupted && !combatant.isDefeated) {
      const then = await executeFireThenUse(combat, combatant, item, plan.thenUse);
      result.riders = [...(result.riders ?? []), then.rider];
      if (then.gmNote) result.gmNote = [result.gmNote, then.gmNote].filter(Boolean).join("\n");
      if (then.results) result.results = then.results;
    }
    if (planned.optionalStrike || planned.strikeSkipped) await takeOptionalEndStrike({ strike: executeNpcMoveStrike, tokenCell }, { combat, combatant, candidate, planned, plan, result, target, walk, gridSize, gridDistanceFt, suppressReactions }); // #2809
    return result;
  }

  // #972: Pounce reads the detection state once, before anything moves, and
  // the deferral is always cleared after the Strike (also on error).
  const pounce = plan.pounceHidden ? await applyPounceHidden(combat, combatant) : null;
  try {
    return await executeNpcMoveStrike(combat, combatant, candidate, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
  } finally {
    if (pounce?.wasHidden) await clearPounceDeferral(combat, combatant);
  }
}

const NPC_STRIKE_EXECUTORS = Object.freeze({
  hatToss: (combat, combatant, item, descriptor, target) => executeHatToss(combat, combatant, item, descriptor, target, hatCore()), // #2758
  strikeThenSave: (combat, combatant, item, descriptor, target) => executeStrikeThenSave(combat, combatant, item, descriptor, target, strikeSaveCore()), // #2379
  strikeAgainstGrabbed: executeStrikeAgainstGrabbed,
  equipmentStrike: executeEquipmentStrike,
  constrictLike: executeConstrictLike,
  extendedReachStrike: executeExtendedReachStrike,
  twoTargetStrikes: executeTwoTargetStrikes,
  singleRollMultiAC: executeSingleRollMultiAC,
  bundleWithBothHitRider: executeBundleWithBothHitRider,
  strikeWithOnHit: executeStrikeWithOnHit,
  rend: executeRend,
  lastActionFollowUp: executeLastActionFollowUp,
  multiStrikeVariant: executeMultiStrikeVariant,
  eachInReach: executeEachInReach,
  strikeWithAreaSave: executeStrikeWithAreaSave,
  strikePlusSelfBuff: executeStrikePlusSelfBuff,
  strikeWithBleedOnDamage: executeStrikeWithBleedOnDamage,
  castThenStrike: executeCastThenStrike,
  lastActionDispel: executeLastActionDispel,
});

/**
 * #933: executes a chosen Strike-plus ability. Re-resolves the item, its
 * parse and the exact target group against the current board
 * (npcStrikeOptions) -- a stale grab (Escaped, released, the target
 * defeated), a target out of reach, a spent net or a broken Rend chain
 * returns `{ performed: false }` BEFORE anything is spent. Otherwise it
 * spends a frequency use, posts the ability card and runs the shape's
 * executor, which reuses the ordinary Strike/damage/condition primitives.
 * Returns `{ performed, attacks, results, strikeRecords, gmNote }`.
 */
async function executeNpcStrikeCandidate(combat, combatant, candidate) {
  const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
  await loadFireTable(); // #1980
  await loadStrikeSaveTable(); // #2379
  await loadHatTossTable(); // #2758
  const descriptor = item ? strikeDescriptorFor(combatant, item) : null;
  if (!descriptor || descriptor.shape !== candidate.shape) return { performed: false };
  const targets = (candidate.targetIds ?? []).map((id) => resolveOpponentForTurn(combat, combatant, id));
  if (!targets.length || targets.some((t) => !t)) return { performed: false };
  await snapTokenToGrid(combatant.token, combat.scene?.grid?.size ?? 100);
  const key = candidate.targetIds.join(",");
  const options = npcStrikeOptions(combat, combatant, item, descriptor, combatantTargets(combat, combatant));
  if (!options.some((o) => o.targetIds.join(",") === key)) return { performed: false, reason: "not legal now" };

  // #1980: a reviewed toggle (Serrated Flurry's) is on while the Strikes roll; one that cannot be set spends nothing.
  const toggled = descriptor.toggle ? await setStrikeToggle(combatant.actor, descriptor.toggle, item, true) : false;
  if (descriptor.toggle && !toggled) return { performed: false, reason: "its roll option could not be set" };
  try {
    const uses = item.system?.frequency?.value;
    if (typeof uses === "number" && descriptor.frequency) {
      await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
    }
    await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula ?? null); // #1980
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${MODULE_ID} | #933: posting ${item.name} failed:`, err?.message);
    }
    const execute = NPC_STRIKE_EXECUTORS[descriptor.shape];
    const run = NPC_STRIKE_MULTI_TARGET.has(descriptor.shape)
      ? () => execute(combat, combatant, item, descriptor, targets)
      : () => execute(combat, combatant, item, descriptor, targets[0]);
    let outcome;
    try {
      // #1421: a swallowed creature's attacks leave its swallower Off-Guard (its only legal target).
      outcome = await withSwallowOffGuard(combat, combatant, targets[0], run);
    } catch (err) {
      console.error(`${MODULE_ID} | #933: ${item.name} failed:`, err?.message);
      outcome = {
        attacks: 0,
        strikeRecords: [],
        results: targets.map((t) => ({ targetId: t.id, text: "not resolved", tone: "neutral" })),
        gmLines: [`${item.name} failed (${err?.message}) -- resolve by hand`],
      };
    }
    // #1047: an executor that aborted before any Strike (no destination, a
    // failed cast, a blocked move) spends nothing.
    if (outcome.aborted) return { performed: false, reason: outcome.reason };
    return {
      performed: true,
      attacks: outcome.attacks ?? 0,
      results: outcome.results ?? [],
      strikeRecords: outcome.strikeRecords ?? [],
      gmNote: outcome.gmLines?.length ? outcome.gmLines.join("\n") : null,
    };
  } finally {
    if (toggled) await setStrikeToggle(combatant.actor, descriptor.toggle, item, false);
  }
}

/**
 * #1389: the half of `castSpellAndApplySave` that follows `entry.cast`: the
 * target's own save against the spell's DC (with the interception and save
 * reactions), the outcome-scaled damage, the spellshape rider and a
 * redirected spell. Spellstrike calls it after its own single cast. The
 * caller owns the dialog suppression. Returns the save's outcome.
 */
export function applySaveSpellOutcome(...args) { return withModuleRoll(() => applySaveSpellOutcomeMarked(...args)); } // #2543: the marker for the human-combat-sound hook
/**
 * Casts `spellId` (from spellcasting entry `entryId`) at `target`, rolls the
 * target's own save against the spell's DC, then rolls and applies damage —
 * confirmed live this is a 4-step chain, not the single `cast()` call a
 * strike's `.roll()` might suggest by analogy: `entryDoc.cast()` alone
 * announces the spell (posts its chat card) but rolls no save and applies no
 * damage. The target's own `actor.saves[save].roll({dc})` produces the real
 * outcome. #81/#83: `spell.rollDamage({target, outcome})` does NOT scale by
 * outcome internally despite this function's own prior docblock claiming
 * otherwise — confirmed against the real PF2e system source it always
 * returns a flat, un-scaled roll, the same way #75/#79 already found for
 * `castAttackSpellAndApplyRoll`. So a basic save's own scaling rule
 * (half on `success`, double on `criticalFailure`, unscaled on `failure`,
 * and — the worst of the un-fixed behavior — zero damage on
 * `criticalSuccess`, the apply-damage step skipped entirely rather than
 * calling `applyDamage` with a zeroed roll) is applied via the shared
 * `applyBasicSaveDamage` helper above, the same one every other basic-save
 * call site in this file now uses. Same dialog-suppression convention as
 * rollAndApplyStrikeAtVariant, since neither the save roll nor the damage
 * roll forwards a skipDialog option of its own.
 */
export async function castSpellAndApplySave(
  combatant,
  target,
  spellId,
  entryId,
  save,
  castOptions = null,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;

  const saveStat = target.actor?.saves?.[save];
  if (!saveStat) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    target = spellTargetView(combatant.combat, combatant.token, target); // #4486: a troop target's nearest seen segment decides the cast, the save and the damage
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    // #4132: RAW Concealed (DC 5) / Hidden (DC 11): the flat check comes after the cast (the action is spent) and before the save; a miss rolls no save and applies nothing.
    // The result is "success" (the target is unaffected): these executors return SAVE degrees, where "failure" would mean the target failed its save.
    if (await lightFlatCheckMisses(combatant.combat ?? combatant.parent ?? null, combatant, target, { attackName: "spell" })) return "success";
    return await applySaveSpellOutcome(combatant, target, spell, entry, save, castOptions);
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Casts `spellId` (from spellcasting entry `entryId`) once, then rolls each
 * of `targets`' own saves against the spell's DC and applies damage to each
 * independently — confirmed live this is the correct way to resolve a
 * burst/emanation against the affected set `getPendingAgentTurn` already
 * precomputed: PF2e's own area-spell chat card offers an interactive
 * `placeTemplate()` flow for the GM to draw the AoE on the canvas and
 * target tokens by hand, but since this module always knows in advance
 * which opponents a candidate's placement catches (that's how the
 * candidate was built), it bypasses that UI entirely and drives the same
 * per-target save/damage/apply sequence #118's castSpellAndApplySave uses
 * for a single target, just once per affected creature — including #81's
 * fix for that sequence's own outcome-scaling: `spell.rollDamage()` returns
 * a flat, un-scaled roll regardless of outcome, so each target's own
 * `.alter(mult, 0)` scaling (half on `success`, double on
 * `criticalFailure`, unscaled on `failure`, skipped entirely — zero damage —
 * on `criticalSuccess`) is applied per-target inside this loop, independent
 * of every other target's own outcome.
 */
export function castAreaSpellAndApplySaves(...args) { return withModuleRoll(() => castAreaSpellAndApplySavesMarked(...args)); } // #2543: the marker for the human-combat-sound hook
/**
 * Casts `spellId` (from spellcasting entry `entryId`) at `target` and rolls
 * a spell attack against its AC, applying damage only on a hit — confirmed
 * live this mirrors rollAndApplyStrike's own success/criticalSuccess gate,
 * not #118/#119's always-roll-damage save pattern (a miss on an attack roll
 * deals no damage at all, unlike a passed save which still takes half).
 * `spell.rollAttack(event, attackNumber, options)` takes its options as the
 * *third* argument (confirmed live — passing them first silently no-ops),
 * and needs `options.target` to be the bare target Actor rather than
 * `{document: token}`: it resolves the target internally via
 * `actor.getActiveTokens()`, which only finds tokens on the currently
 * *viewed* canvas scene — a real dependency, unlike every other roll in
 * this file, that holds naturally during actual play (the GM has the
 * combat's own scene open) but is worth calling out since it's easy to
 * miss. `attackNumber` is always 1 — no spell-attack MAP tracking in v1,
 * matching #118/#119's spells (only a Strike bumps `mapIncrement`).
 */
export function castAttackSpellAndApplyRoll(...args) { return withModuleRoll(() => castAttackSpellAndApplyRollMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function castAttackSpellAndApplyRollMarked(
  combatant,
  target,
  spellId,
  entryId,
  castOptions = null,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    target = spellTargetView(combatant.combat, combatant.token, target); // #4486: a troop target's nearest seen segment decides the cast, the save and the damage
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    // #4081: RAW Concealed (DC 5) / Hidden (DC 11): the flat check comes before the attack roll; a miss spends the action (the cast above) and the spell fails to affect the target
    if (await lightFlatCheckMisses(combatant.combat ?? combatant.parent ?? null, combatant, target, { attackName: "spell attack" })) return "failure";
    await spell.rollAttack(null, 1, {
      target: target.actor,
      createMessage: true,
    });
    const attackMessage = game.messages.contents.at(-1);
    const outcome = attackMessage?.flags?.pf2e?.context?.outcome ?? null;
    playAttackSpellSound(outcome, { damageType: spellDamageType(spell) });
    await applyAttackSpellOutcome(combatant, target, spell, outcome, castOptions, { natural: naturalD20(attackMessage?.rolls?.[0]) });
    return outcome;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/** #987: module.mjs's updateCombat hook -- the start of the current
 * combatant's turn (waste/restrict-actions outcomes). Active GM only. */
export async function runSaveOutcomeTurnStart(combat) {
  if (!isActiveGmClient()) return;
  const combatant = combat?.combatant;
  if (combatant) await checkRageEnds(combat, combatant); // #1668: a rage whose end condition held between turns ends first
  if (combatant) await saveOutcomeTurnStart(combat, combatant, saveOutcomeDeps());
  await runSmokeBlast(combat, combatant, SMOKE_CORE); // #2418: the breath's smoke blasts once at the breather's next turn start
  await runWallTurnStart(combat, combatant, WALL_OF_FIRE_CORE); // #1991: a creature starting its turn in a Wall of Fire takes its damage
  // #1103: recurring affliction saves, stage starts and expiry on this combatant's turn.
  // (Out of combat the clock has no module seam: they resume at the next combat turn.)
  try {
    if (combatant && findAfflictions(combatant.actor).length) await onAfflictionTurn(combat, combatant, await afflictionDeps(combat));
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: affliction turn failed:`, err?.message);
  }
}

/** #987: module.mjs's pf2e.endTurn hook -- air tracking and suffocation
 * checks. Active GM only. */
export async function runSaveOutcomeTurnEnd(combatant) {
  if (!isActiveGmClient()) return;
  const combat = combatant?.parent ?? combatant?.combat ?? null;
  if (combat) await saveOutcomeTurnEnd(combat, combatant, saveOutcomeDeps());
  // #1421: a swallowed creature takes the swallow damage at the end of its own turn.
  if (combat) await swallowTurnEnd(combat, combatant);
  await runSmokeTurnEnd(combat, combatant, SMOKE_CORE); // #2418: a creature that spent a round in the smoke
}

/** #1095: module.mjs's renderChatMessageHTML hook -- the GM's suffocation card buttons. */
export function bindSuffocationCardRender(message, html) {
  bindSuffocationCard(message, html, { isGm: () => game.user?.isGM === true, makeDeps: saveOutcomeDeps });
}


// --- #1064: Drain Soul / Trap Soul -----------------------------------------


/** #934: executes an npcSelf candidate. The item is re-read and re-parsed
 * (it may have changed since the vocabulary was built); a stale or spent
 * one returns `{performed: false}` (nothing spent). After the effect/heal
 * succeeds: the usage card is posted, a frequency use spent, the ability's
 * own recharge recorded, and a recharge its text puts on ANOTHER of the
 * creature's abilities (the voidglutton's Feed on Fear -> Consume Light)
 * recorded in the same shared store every NPC category checks. */
export async function executeNpcSelfCandidate(combat, combatant, candidate, deps = {}) {
  // #984: a prose-table ability has its own executor (npc-prose-execute.mjs).
  if (candidate.family === "prose") return executeNpcProseCandidate(combat, combatant, candidate, { ...(await proseDeps()), rollSaveWithReactions }); // #2353: Light of Avarice's Reflex saves
  const actor = combatant?.actor;
  const item = actorActionItems(actor).find((i) => i.id === candidate.itemId);
  if (!item) return { performed: false };
  // #2230: a reviewed cost-scaled area save (Mandible Frenzy; mandible-frenzy.mjs re-resolves the entry and the enemies live).
  if (candidate.family === "costScaledAreaSave") return executeCostScaledAreaSave(combat, combatant, candidate, item, costScaledDeps());
  // #2746: the Strangleroot's Blood Spray (blood-engorged.mjs re-resolves the entry, the engorged effect and the enemies live).
  if (candidate.family === BLOOD_SPRAY_FAMILY) return executeBloodSpray(combat, combatant, candidate, item, costScaledDeps());
  // #2766: Suspend Soul and Brand of the Impenitent (suspend-soul.mjs / brand-of-impenitent.mjs re-resolve the row, the target and the state live).
  if (candidate.family === SUSPEND_SOUL_FAMILY) return executeSuspendSoul(combat, combatant, candidate, item, costScaledDeps());
  if (candidate.family === BRAND_FAMILY) return executeBrand(combat, combatant, candidate, item, costScaledDeps());
  // #2981: the Pleroma's Generate Sphere / Propel Sphere (pleroma-spheres.mjs re-resolves the row, the sphere and the flight live).
  if (candidate.family === GENERATE_FAMILY) return executeGenerateSphere(combat, combatant, candidate, item, PLEROMA_CORE);
  if (candidate.family === PROPEL_FAMILY) return executePropelSphere(combat, combatant, candidate, item, PLEROMA_CORE);
  // #2799: a reviewed Swarming Bites (swarming-bites.mjs re-resolves the row and the enemies in the swarm's space live).
  if (candidate.family === SWARMING_BITES_FAMILY) return executeSwarmingBites(combat, combatant, candidate, item, swarmingBitesDeps(combat, combatant));
  // #2229: Grasping Mandibles / Overwhelm (giant-ant-army.mjs re-resolves the entry, the creatures and the army's state live).
  if (candidate.family === ARMY_GRAB_FAMILY) return executeArmyGrab(combat, combatant, candidate, item, armyDeps());
  // #2011: Bond with Host or Ward / Peel Away / Fly Free (bond-lifecycle.mjs re-resolves the entry, the host and the record live).
  if (candidate.family === BOND_FAMILY || candidate.family === RELEASE_FAMILY) return executeBondAbility(combat, combatant, candidate, item);
  // #1674: Inhabit / Abandon Body (table families; the corpse and the state are re-read live).
  // #2016: a performed one also fires the vermlek's Unsettling Movement (unsettling-movement.mjs).
  if (candidate.family === "inhabit" || candidate.family === "abandon") {
    const result = await applyNpcInhabit(combat, combatant, item, candidate);
    return withUnsettlingMovement(combat, combatant, result, makeUnsettlingDeps(combat, combatant, { rollSaveDetailed: rollNpcAbilitySaveDetailed, applyDegree: applyNpcAbilityDegree }));
  }
  // #1686: a reviewed own-state ability (requirements re-evaluated live inside the executor).
  if (candidate.family === "ownState") {
    await loadOwnStateTable();
    const own = ownStateEntryFor(item);
    if (!isApplicableOwnState(own)) return { performed: false };
    if (item.system?.frequency && !(item.system.frequency.value > 0)) return { performed: false };
    const result = await applyNpcOwnState(combat, combatant, item, own);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #2316: Glide and Flying Leap (re-resolved live inside combat-glide.mjs).
  if (candidate.family === "glide" || candidate.family === "flyingLeap") {
    await loadGlideTable();
    return executeGlide(combat, combatant, item, candidate, GLIDE_CORE);
  }
  // #2272: Irabel's Flurry of Blows (re-resolved live inside npc-two-strike.mjs).
  if (candidate.family === "twoStrike") {
    await loadTwoStrikeTable();
    return executeNpcTwoStrike(combat, combatant, item, candidate, TWO_STRIKE_CORE);
  }
  // #2831: the Vizier dragons' Word of Advice (re-resolved live inside word-of-advice.mjs).
  if (candidate.family === WORD_OF_ADVICE_FAMILY) {
    await loadWordTable();
    return executeWordOfAdvice(combat, combatant, item, candidate, WORD_OF_ADVICE_CORE);
  }
  // #1949: I Am the Law! and Bark Orders (re-resolved live inside ally-reaction-grants.mjs).
  if (candidate.family === ALLY_REACTION_GRANT_FAMILY) {
    await loadGrantTable();
    return executeAllyReactionGrant(combat, combatant, item, candidate, ALLY_REACTION_GRANT_CORE);
  }
  // #3743: Infested Shadow (re-resolved live inside infested-shadow.mjs).
  if (candidate.family === INFESTED_SHADOW_FAMILY) {
    await loadShadowTable();
    return executeInfestedShadow(combat, combatant, item, candidate, INFESTED_SHADOW_CORE);
  }
  // #2832: the Obcisidaemon's Consume Soul (re-resolved live inside consume-soul.mjs).
  if (candidate.family === CONSUME_SOUL_FAMILY) {
    await loadSoulTable();
    return executeConsumeSoul(combat, combatant, item, candidate, CONSUME_SOUL_CORE);
  }
  // #2765: Sound Mimicry, Luring Cry and False Foe (each re-resolved live inside its own module).
  if (candidate.family === SOUND_MIMICRY_FAMILY || candidate.family === LURING_CRY_FAMILY) {
    await loadSoundMimicryTable();
    return (candidate.family === SOUND_MIMICRY_FAMILY ? executeSoundMimicry : executeLuringCry)(combat, combatant, item, candidate, MIMICRY_CORE);
  }
  if (candidate.family === FALSE_FOE_FAMILY) {
    await loadOngoingTable();
    return executeFalseFoe(combat, combatant, item, candidate, FALSE_FOE_CORE);
  }
  // #2381: a reviewed ongoing-effect text (re-resolved live inside npc-ongoing-execute.mjs).
  if (candidate.family === ONGOING_FAMILY) {
    await loadOngoingTable();
    return executeOngoing(combat, combatant, item, candidate, ONGOING_CORE);
  }
  // #2382: a reviewed ended-by text (re-resolved live inside npc-ended-by-execute.mjs).
  if (candidate.family === ENDED_BY_FAMILY) {
    await loadEndedByTable();
    return executeEndedBy(combat, combatant, item, candidate, ENDED_BY_CORE);
  }
  // #2846: Zogototaru's Thrash (re-resolved live inside npc-area-degree-execute.mjs).
  if (candidate.family === AREA_DEGREE_FAMILY) {
    await loadAreaDegreeTable();
    return executeAreaDegree(combat, combatant, item, candidate, AREA_DEGREE_CORE);
  }
  if (candidate.family === BASIC_BURST_FAMILY) { await loadBasicBurstTable(); return executeBasicBurst(combat, combatant, item, candidate, BASIC_BURST_CORE); } // #3481: re-resolved live inside npc-basic-burst-execute.mjs
  // #2130: Taljjae's Change Characters (re-resolved live inside change-characters.mjs).
  if (candidate.family === CHANGE_CHARACTERS_FAMILY) return executeChangeCharacters(combat, combatant, item, candidate, CHANGE_CHARACTERS_CORE);
  // #2271: the Blindheim's Spotlight (re-resolved live inside blindheim-light.mjs).
  if (candidate.family === BLINDHEIM_FAMILY) {
    await loadBlindheimTable();
    return executeBlindheimLight(combat, combatant, item, candidate, BLINDHEIM_CORE);
  }
  // #1421: Swallow Whole (a table family; re-resolved live inside the executor).
  if (candidate.family === "swallowWhole") {
    const live = await swallowCandidate(combat, combatant, item);
    if (!live || live.target.id !== candidate.targetId) return { performed: false };
    return applyNpcSwallowWhole(combat, combatant, item, live.descriptor, candidate);
  }
  // #2213: Diabolic Impalement (re-resolved live inside diabolic-impalement.mjs).
  if (candidate.family === DIABOLIC_IMPALEMENT_FAMILY) return executeDiabolicImpalement(combat, combatant, item, candidate, DIABOLIC_IMPALEMENT_CORE);
  await loadCorpseTable(); // #1685
  await loadTimedTable(); // #1743
  await loadRageTable(); // #1668
  // #1702: Fungal Possession (the history and the corpse token are re-resolved live).
  if (candidate.family === "fungalPossession") {
    const live = await possessionCandidate(combat, combatant, item);
    if (!live) return { performed: false };
    const result = await applyNpcFungalPossession(combat, combatant, item, live.entry, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1591: a reviewed foe-area damage ability (Manipulate Flames; the foes are re-resolved live).
  if (candidate.family === "foeAreaDamage") {
    const live = await fireAreaCandidate(combat, combatant, item);
    if (!live) return { performed: false };
    const result = await applyNpcFoeAreaDamage(combat, combatant, item, live);
    if (!result.performed) return result;
    return { ...result, attacks: 0 };
  }
  // #1980: the attunement switch (re-resolved live: the element must still be another, known one).
  if (candidate.family === "attunementSwitch") {
    const state = await attunementState(combat, combatant);
    if (!state || state.item !== item || candidate.effect === state.current || !state.elements.includes(candidate.effect)) return { performed: false };
    const switched = await switchAttunement(combatant.actor, candidate.effect, state.table);
    if (!switched.switched) return { performed: false, gmNote: switched.note ?? `Elemental Attunement: could not switch to ${candidate.effect}` };
    return { performed: true, attacks: 0, text: `Elemental Attunement: now attuned to ${candidate.effect}` };
  }
  // #1980: the Totum Font's reviewed self abilities (re-resolved live: the gate, the Eruption and the creatures).
  if (FIRE_SELF_FAMILIES.has(candidate.family)) {
    const live = await fireSelfCandidate(combat, combatant, item);
    if (!live || live.entry.family !== candidate.family) return { performed: false };
    if (live.entry.family === "afterStrikeUse" && live.targetId !== candidate.targetId) return { performed: false };
    const apply = { eruptionPush: applyNpcEruptionPush, afterStrikeUse: applyNpcAfterStrikeUse, areaSaveCondition: applyNpcAreaSaveCondition }[live.entry.family];
    const result = await apply(combat, combatant, item, live);
    if (!result.performed) return result;
    return { attacks: 0, ...result };
  }
  // #1688: a reviewed event-history ability (the history and its target are re-resolved live).
  if (candidate.family === "eventHistory") {
    const live = await eventHistoryCandidate(combat, combatant, item);
    if (!live || (live.targetId ?? null) !== (candidate.targetId ?? null)) return { performed: false };
    const result = await applyNpcEventHistory(combat, combatant, item, live.entry, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1701: a reviewed choose-one ability: the history, the target and the chosen option are re-resolved live.
  if (candidate.family === "chooseOne") {
    const live = await chooseOneCandidate(combat, combatant, item);
    const option = live?.options.find((o) => o.key === candidate.effect);
    if (!live || !option || live.targetId !== (candidate.targetId ?? null)) return { performed: false };
    const result = await applyNpcChooseOne(combat, combatant, item, live.entry, option, live.target);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1700: a reviewed spell weapon rider (the cast it follows and its entry are re-resolved live).
  if (candidate.family === "weaponRider") {
    const live = await riderCandidate(combat, combatant, item);
    if (!live) return { performed: false };
    const result = live.entry.family === "volcanicPurge"
      ? await applyNpcVolcanicPurge(combat, combatant, live)
      : await applyNpcWeaponRider(combat, combatant, item, live.entry);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1687: a reviewed nearby-creature ability (the creature and its state are re-resolved live).
  if (candidate.family === "nearbyCreature") {
    const live = await nearbyCandidate(combat, combatant, item);
    if (!live || (live.entry.rider ? live.hit.id : null) !== (candidate.targetId ?? null)) return { performed: false };
    const result = await applyNpcNearbyCreature(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1760: a reviewed marked-target ability (the foe, its range and sight are re-resolved live; nothing is spent on a refusal).
  if (candidate.family === "markedTarget") {
    const live = (await markedTargetCandidates(combat, combatant, item)).find((l) => l.target.id === candidate.targetId);
    if (!live) return { performed: false };
    const result = await applyNpcMarkedTarget(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1748: a reviewed cast-with-ability option (the lockout, the boon and the compendium spell are re-resolved live; nothing is spent on a refusal).
  if (candidate.family === "castWithAbility") {
    const host = castAbilityHost(combat, combatant);
    const live = (await castWithAbilityCandidates(actor, item, host)).find((l) => l.option.key === candidate.effect);
    if (!live) return { performed: false };
    const result = await applyNpcCastWithAbility(combat, combatant, item, live, host);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1744: a reviewed gated self ability (the gate is re-checked live; nothing is consumed or spent on a refusal).
  if (candidate.family === "gatedSelf") {
    const live = await gatedSelfCandidate(combat, combatant, item);
    if (!live) return { performed: false };
    const result = await applyNpcGatedSelf(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    if (usesFlagRecharge(item.system?.frequency)) await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), "1"); // once per round or turn: back next round
    return { ...result, attacks: 0 };
  }
  // #1761: a reviewed check-and-debuff ability (the foes, their range, hearing and immunity are re-resolved live;
  // nothing is rolled or spent on a refusal).
  if (candidate.family === "checkVsDc") {
    const lives = await checkAbilityCandidates(combat, combatant, item);
    const live = lives.find((l) => (!candidate.entryKey || l.entry.key === candidate.entryKey) && (l.entry.targets.mode !== "one" || l.targets[0]?.id === candidate.targetId)); // #4549: the row too, when the candidate names one (an ally and a foe row share an item)
    if (!live) return { performed: false };
    const result = await applyNpcCheckVsDc(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #1684: a reviewed drain (the victim and its state are re-resolved live; a failed check still spends the action).
  if (candidate.family === "drain") {
    const live = (await drainCandidates(combat, combatant, item)).find((l) => l.target.id === candidate.targetId);
    if (!live) return { performed: false };
    const result = await applyNpcDrain(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    return { ...result, attacks: 0 };
  }
  // #2023: a reviewed grabbed-creature save ability (the target and its grab state are re-resolved live).
  if (candidate.family === "grabSave") {
    const live = (await grabSaveCandidates(combat, combatant, item)).find((l) => l.target.id === candidate.targetId);
    if (!live) return { performed: false };
    const result = await applyNpcGrabSave(combat, combatant, item, live);
    if (!result.performed) return result;
    await postNpcSelfUsage(item);
    if (item.system?.frequency?.per === "round") await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), "1"); // once per round: back next round
    return { ...result, attacks: 0 };
  }
  const descriptor = parseSelfAbility(item);
  // #1062: Secure Brain is a synthetic entry built from the Collect Brain item.
  if (candidate.family === "brainSecure") {
    if (descriptor?.family !== "corpseCollect") return { performed: false };
    return applyNpcSecureBrain(combatant, item, descriptor);
  }
  // #1063: the release is a synthetic entry built from the Font of Death item.
  if (candidate.family === "corpseRelease") {
    if (descriptor?.family !== "corpseInfuse") return { performed: false };
    return applyNpcReleaseCorpse(combat, combatant, item, descriptor);
  }
  if (!descriptor || descriptor.family !== candidate.family) return { performed: false };
  if (descriptor.frequency && !(descriptor.frequency.value > 0)) return { performed: false };
  // #1672: a requirement on the ability memory is re-checked (the memory may have been cleared since the offer).
  const memoryRequirements = descriptor.requirements.filter((p) => p.type === "abilityUsedSince");
  if (memoryRequirements.some((p) => !npcSelfRequirementHolds(p, actor, [], { combat, combatantId: combatant.id }))) return { performed: false };
  // #1759: ... and so is "the previous action was Cast a Spell" (Inspiring Display), and #1673's bond predicates (Interpose): nothing is spent if it no longer holds.
  if (descriptor.requirements.some((p) => (p.type === "lastActionWas" || p.type === "bondedWithHost" || p.type === "bondedOrAdjacentToWard") && !npcSelfRequirementHolds(p, actor, [], { combat, combatantId: combatant.id }))) return { performed: false };

  // #1668: a reviewed rage or frenzy (re-resolved live inside the executor).
  if (descriptor.family === "rage") {
    return candidate.mode === "dismiss" ? dismissRage(combatant, item, rageDeps(combat)) : applyRage(combat, combatant, item, descriptor, rageDeps(combat));
  }

  // #1743: a reviewed timed self-state runs its own set-up, usage card and end rules.
  if (descriptor.family === "timedSelfState") return applyNpcTimedSelfState(combat, combatant, item, descriptor, candidate);

  // #1064: the dying-creature abilities spend no item frequency (Trap Soul's is
  // per gem, tracked on a flag) and have no recharge; they post the usage card.
  if (descriptor.family === "dyingDrain" || descriptor.family === "dyingTrap" || descriptor.family === "dyingFeed") {
    const dyingResult = descriptor.family === "dyingDrain"
      ? await applyNpcDrainSoul(combat, combatant, item, descriptor, candidate)
      : descriptor.family === "dyingFeed"
        ? await applyNpcSoulFeeding(combat, combatant, item, descriptor, candidate)
        : await applyNpcTrapSoul(combat, combatant, item, descriptor, candidate);
    if (!dyingResult.performed) return dyingResult;
    try {
      await item.toMessage?.();
    } catch (err) {
      console.warn(`#1064: posting ${item.name}'s usage card failed:`, err.message);
    }
    return dyingResult;
  }

  // #982: re-resolve the corpse against a freshly read clock and board; one
  // that no longer qualifies aborts before anything is spent.
  let corpse = null;
  if (descriptor.corpse) {
    corpse = eligibleCorpsesFor(combat, combatant, descriptor, actionItemSlug(item)).find((c) => c.tokenId === candidate.targetId) ?? null;
    if (!corpse) return { performed: false };
  }

  if (descriptor.family === "corpseClaim") { // #2301: merges with the corpse (its own card text; no feeding announcement)
    const claimed = await applyNpcClaimCorpse(combat, combatant, item, descriptor, corpse);
    if (!claimed.performed) return claimed;
    await postNpcSelfUsage(item);
    return { ...claimed, attacks: 0 };
  }

  let result;
  if (descriptor.family === "selfHeal") result = await applyNpcSelfHeal(combatant, item, descriptor);
  else if (descriptor.family === "corpseTempHp" || descriptor.family === "corpseSelfEffect") result = await applyNpcCorpseTempHp(combatant, item, descriptor); // #2088: Blood Soak has no temporary HP
  else if (descriptor.family === CORPSE_HEAL_EFFECT_FAMILY) result = await applyCorpseHealEffect({ combatant, item, descriptor }, { heal: () => applyNpcSelfHeal(combatant, item, descriptor), applyEffect: () => applyNpcCorpseTempHp(combatant, item, descriptor) }); // #3041: Yurgak's heal and +1 skill bonus
  else if (descriptor.family === "corpseExtractBones") result = await applyNpcExtractBones(combat, combatant, item, descriptor);
  else if (descriptor.family === "corpseCollect") result = await applyNpcCollectBrain(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseStrikeTransform") result = await applyNpcCorpseStrikeTransform(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseInfuse") result = await applyNpcInfuseCorpse(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseMoveBlast") result = await applyNpcCorpseMoveBlast(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "allyHeal") result = await applyNpcAllyHeal(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "hearCommandQuickened") result = await applyNpcHearCommandQuickened(combat, combatant, item, descriptor);
  else if (descriptor.family === "telepathicStride") result = await applyNpcTelepathicStride(combat, combatant, item, descriptor, deps);
  else if (descriptor.family === "checkHeal") result = await applyNpcCheckHeal(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "areaHeal") result = await applyNpcAreaHeal(combat, combatant, item, descriptor, candidate);
  else if (ALLY_BUFF_FAMILIES.has(descriptor.family)) result = await applyNpcAllyEffect(combat, combatant, item, descriptor, candidate);
  else result = await applyNpcSelfEffect(combatant, item, descriptor);
  if (!result.performed) return result;

  if (corpse) {
    // #982: the corpse is spent for this (eater, ability); the loot is untouched.
    // #1065: a party character's corpse gets the shared PC announcements.
    // #1685: a text with no once-per-corpse sentence leaves the corpse unmarked; Extract Bones destroys it.
    const consumed = await recordCorpseConsumed(combat, combatant, corpse, actionItemSlug(item), item.name, {
      mark: descriptor.corpse.oncePerCorpse !== false,
      destroy: !!descriptor.corpse.destroysCorpse,
    });
    if (consumed.gmNote) result = { ...result, gmNote: [result.gmNote, consumed.gmNote].filter(Boolean).join("\n") };
    if (!consumed.announced) {
      try {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
        await ChatMessage.create({ content: `${esc(combatant.name ?? combatant.actor?.name ?? "A creature")} uses ${esc(item.name)} on the ${esc(corpse.record.name)} corpse.` });
      } catch (err) {
        console.warn("#982: announcing the corpse feeding failed:", err.message);
      }
    }
  }

  await postNpcSelfUsage(item);
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  // #1672: using the ability spends the memory its abilityUsedSince requirement read.
  for (const p of memoryRequirements) await clearAbilityMemory(combat, combatant.id, p.memory);
  const notes = [];
  if (descriptor.crossRecharge) {
    const { name, formula } = descriptor.crossRecharge;
    await setAbilityRecharge(combat, combatant.id, actionItemSlug({ name }), formula);
    notes.push(`${name} recharging (${formula} rounds), per ${item.name}.`);
  }
  if (descriptor.glowRider) notes.push(`If it had Gone Dark, its glow reignites (not automated).`);
  return { ...result, attacks: 0, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

// --- #984: prose-table NPC abilities ----------------------------------------

/**
 * #983: a commanded minion's two-action turn. A minion is never polled for
 * decisions of its own (getPendingAgentTurn, above), and the combat-wide
 * agent turn state is bound to the current combatant, so the minion acts
 * through the same Strike/Stride primitives the heuristic fallback uses --
 * which, by construction, never summon, spend a cost or cast a spell (PF2e
 * summoned-trait restrictions). Per action: Strike what is in reach (the
 * second Strike takes the multiple attack penalty), otherwise Stride toward
 * the nearest opponent. `deps` are test seams.
 */
export async function playMinionCommand(
  combat,
  minion,
  { move = stepToward, strike = rollAndApplyStrike, strikeAt = rollAndApplyStrikeAtVariant, actions = 2 } = {}, // #4113: a united companion's Command is ONE action
) {
  let strikes = 0;
  let moves = 0;
  for (let action = 0; action < actions; action += 1) {
    if (!isLiveMinion(minion)) break;
    const target = nearestOpponent(combat, minion);
    if (!target) break;
    const inMelee = target.distanceSquares <= MELEE_REACH_SQUARES;
    if (strikes === 0) {
      const outcome = await strike(combat, minion, target.combatant);
      if (outcome != null) {
        strikes += 1;
        continue;
      }
    } else if (inMelee) {
      const ready = (minion.actor?.system?.actions ?? []).find((a) => strikeUsable(a));
      const slug = ready ? (ready.item?.slug ?? ready.slug ?? ready.label) : null;
      const outcome = slug ? await strikeAt(combat, minion, target.combatant, slug, strikes) : null;
      if (outcome != null) {
        strikes += 1;
        continue;
      }
    }
    if (inMelee) break;
    await move(combat, minion, target.combatant, target.distanceSquares);
    moves += 1;
  }
  return { strikes, moves };
}

/** #983: executes a commandMinion candidate: each named minion that is still
 * live (and still this summoner's) takes its two-action turn. A stale command
 * (the minion was slain or dismissed since) returns `{performed: false}`. */
export async function executeCommandMinionCandidate(combat, combatant, candidate, deps = {}) {
  const minions = (candidate.minionIds ?? [])
    .map((id) => combatantById(combat, id))
    .filter((c) => c && c.getFlag?.(MODULE_ID, "minionOf") === combatant.id && isLiveMinion(c) && !c.getFlag?.(MODULE_ID, "mountOf"));
  if (!minions.length) return { performed: false };
  const parts = [];
  for (const minion of minions) {
    const { strikes, moves } = await playMinionCommand(combat, minion, deps);
    const name = minion.name ?? minion.actor?.name ?? minion.id;
    const did = [moves ? `moved` : null, strikes ? `${strikes} Strike${strikes === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ");
    parts.push(`${name}${did ? ` ${did}` : " held position"}`);
  }
  return { performed: true, text: `commanded: ${parts.join("; ")}`, tone: "success", attacks: 0 };
}

/**
 * #1389: Spellstrike (and Spell Swipe, Lunging and Distracting Spellstrike).
 * Per the class feature: one cast (the slot, or the focus point, is spent once),
 * the Strike at the turn's current multiple attack penalty, then the spell's own
 * effect -- an attack spell takes the Strike's result as its attack roll, a save
 * spell lets the target save normally unless the Strike critically failed (the
 * spell is disrupted, the slot still spent). The charge is spent before the
 * first roll, and the pair counts as two attacks. Spell Swipe makes two separate
 * Strikes at the same penalty against two adjacent foes in reach; a single-target
 * spell affects the first foe the Strike hit. Every requirement is re-checked
 * here: a pick that no longer holds returns `performed: false` and spends nothing.
 * Returns `{ performed, attacks, strikeRecords, results, gmNote, spellstrike }`;
 * `spellstrike` becomes the turn's `lastAction.spellstrike`.
 */
export async function executeSpellstrike(combat, combatant, candidate) {
  const noop = { performed: false };
  if (!isSpellstrikeCharged(combat, combatant.id)) return noop;
  const featNow = spellstrikeFeatNow(combat, combatant, candidate);
  if (!featNow) return noop;
  const kind = featNow.magusFeat?.kind ?? null;
  if (kind !== null && !["spellSwipe", "lunging", "distracting", "devastating", "overwhelming", "doubleSpellstrike", "whirlwind", "split", "shattering", "dispelling", "meteoric", "swordLight"].includes(kind)) return noop;
  const targetIds = kind === "spellSwipe" ? [candidate.targetId, candidate.secondTargetId]
    : kind === "split" ? [candidate.targetId, candidate.secondTargetId]
    : kind === "whirlwind" ? (Array.isArray(candidate.targetIds) ? candidate.targetIds.slice(0, WHIRLWIND_TARGET_CAP) : [])
    : [candidate.targetId];
  if (targetIds.some((id) => !id) || new Set(targetIds).size !== targetIds.length) return noop;
  const picked = resolveSpellstrikePick(combat, combatant, candidate, kind, targetIds);
  if (!picked) return noop;
  const { entry, spell, targets, weaponSlug } = picked;
  // #2241: Whirlwind Spell needs a spell that can target 2 or more at the cast rank (re-read now; heightening may differ).
  const maxTargets = kind === "whirlwind" || kind === "split" ? spellMaxTargets(spell, candidate.spellRank) : null;
  if ((kind === "whirlwind" || kind === "split") && !(maxTargets >= 2)) return noop;
  const weaponSlugs = kind === "split" ? [candidate.weaponSlug, candidate.secondWeaponSlug] : null; // #2246: one weapon per Strike
  // #1873: Double Spellstrike's second pick, re-judged with the same rules, then the pair as a whole.
  let second = null;
  if (kind === "doubleSpellstrike") {
    second = resolveSpellstrikePick(combat, combatant, { ...candidate, entryId: candidate.secondEntryId, spellId: candidate.secondSpellId, spellRank: candidate.secondSpellRank }, kind, targetIds);
    if (!second || !(featNow.item.system?.frequency?.value > 0) || !doubleSpellstrikePairNow(combatant.actor, picked, second)) return noop;
  }
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const saveStatOf = (sp) => sp.system?.defense?.save?.statistic ?? null;
  const castSpells = [{ entry, spell }]; // the spells actually cast, in order of application

  await recordSpellstrikeCharge(combat, combatant.id, false);
  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
  const results = [];
  const strikeRecords = [];
  const gmLines = [];
  let chosen = null;
  try {
    try {
      await castSpellEntry(combatant, entry, spell, { target: { document: spellTargetToken(combat, combatant.token, targets[0]) }, createMessage: true });
    } catch (err) {
      await recordSpellstrikeCharge(combat, combatant.id, true);
      console.error(`#1389: casting ${spell.name} for Spellstrike failed:`, err?.message ?? err);
      return noop;
    }
    if (second) {
      // The daily use is spent once the first spell is cast; a failed second cast cannot refund the first slot (#1873).
      await spendTargetedFeatUse(featNow.item);
      try {
        await castSpellEntry(combatant, second.entry, second.spell, { target: { document: spellTargetToken(combat, combatant.token, targets[0]) }, createMessage: true });
        castSpells.push({ entry: second.entry, spell: second.spell });
      } catch (err) {
        console.error(`#1873: casting ${second.spell.name} for Double Spellstrike failed:`, err?.message ?? err);
        gmLines.push(`Double Spellstrike: casting ${second.spell.name} failed after ${spell.name} was cast -- the Strike continues with ${spell.name} alone`);
      }
    }
    const outcomes = [];
    for (const [strikeIndex, target] of targets.entries()) {
      if (kind === "distracting" && featNow.item) {
        const feint = await spellstrikeFeint(combat, combatant, featNow.item, target);
        results.push({ targetId: target.id, text: feint.text ?? "Feint", tone: "neutral" });
        if (feint.gmNote) gmLines.push(feint.gmNote);
      }
      // #2246: Split Spellstrike raises the penalty after each Strike: the second one takes the next step.
      const strikeSlug = weaponSlugs ? weaponSlugs[strikeIndex] : weaponSlug;
      const strikeVariant = kind === "split" ? mapIncrement + strikeIndex : mapIncrement;
      const outcome = (await rollAndApplyStrikeAtVariant(combat, combatant, target, strikeSlug, strikeVariant, kind === "meteoric" ? { strikeAction: picked.weapon } : null)) ?? null; // #2225: the ranged Strike, not a melee one sharing its slug
      await endFeintOffGuard(target.actor, combatant.actor); // #1860
      outcomes.push(outcome);
      strikeRecords.push({ slug: strikeSlug, targetId: target.id, outcome });
    }
    // The foe the spell affects: a single-target spell takes the first foe the Strike hit.
    const index = outcomes.findIndex((o) => SPELLSTRIKE_HIT.has(o));
    const fallback = outcomes.findIndex((o) => o !== "criticalFailure");
    const at = index >= 0 ? index : fallback >= 0 ? fallback : 0;
    chosen = { target: targets[at], outcome: outcomes[at] };
    // #2241: Whirlwind Spell: the spell affects the foes the Strikes hit (not a defeated one), up to its maximum targets.
    let affected = [chosen];
    if (kind === "whirlwind" || kind === "split") {
      const hitFoes = targets.map((t, i) => ({ target: t, outcome: outcomes[i] })).filter((x) => SPELLSTRIKE_HIT.has(x.outcome) && !x.target.isDefeated);
      const keep = new Set(chooseWhirlwindTargets(hitFoes.map((x) => x.target), maxTargets).map((t) => t.id));
      affected = hitFoes.filter((x) => keep.has(x.target.id));
      for (const x of hitFoes) {
        if (!keep.has(x.target.id)) results.push({ targetId: x.target.id, text: `${spell.name}: ${x.target.name ?? x.target.id} not affected (over the ${maxTargets}-target limit)`, tone: "neutral" });
      }
      for (const [i, t] of targets.entries()) {
        if (!SPELLSTRIKE_HIT.has(outcomes[i])) results.push({ targetId: t.id, text: `${spell.name}: ${t.name ?? t.id} not affected (the Strike missed)`, tone: "failure" });
        else if (t.isDefeated) results.push({ targetId: t.id, text: `${spell.name}: ${t.name ?? t.id} not affected (already defeated)`, tone: "neutral" });
      }
    }
    const damagedIds = new Set(targets.filter((_t, i) => SPELLSTRIKE_HIT.has(outcomes[i])).map((t) => t.id));
    // #1871: Overwhelming Spellstrike's ignore rides on the spell's own damage roll (castOptions.bypass).
    const castOptions = kind === "overwhelming" ? { bypass: overwhelmingBypass(Number(combatant.actor?.system?.details?.level?.value ?? combatant.actor?.level)) } : null;
    // Each cast spell takes the one Strike result (an attack spell) or the target's own save (a save spell).
    for (const aff of affected) {
      chosen = aff;
      for (const [n, { entry: castEntry, spell: castSpell }] of castSpells.entries()) {
        if (n > 0 && chosen.target.isDefeated) {
          results.push({ targetId: chosen.target.id, text: `${castSpell.name}: skipped, ${chosen.target.name ?? chosen.target.id} is already defeated`, tone: "neutral" });
          continue;
        }
        const saveStat = saveStatOf(castSpell);
        if (saveStat) {
          if (chosen.outcome === "criticalFailure") {
            results.push({ targetId: chosen.target.id, text: `${castSpell.name} disrupted by the critical failure`, tone: "failure" });
          } else if (chosen.target.actor?.saves?.[saveStat]) {
            const saved = await applySaveSpellOutcome(combatant, chosen.target, castSpell, castEntry, saveStat, castOptions);
            results.push({ targetId: chosen.target.id, text: `${castSpell.name}: ${saved ?? "no save result"}`, tone: "neutral" });
            if (saved && saved !== "criticalSuccess") damagedIds.add(chosen.target.id);
            if (!saved) gmLines.push(`${castSpell.name}: no ${saveStat} save result for ${chosen.target.name} -- resolve it by hand`);
          } else {
            gmLines.push(`${castSpell.name}: ${chosen.target.name} has no ${saveStat} save -- resolve it by hand`);
          }
        } else if (SPELLSTRIKE_HIT.has(chosen.outcome)) {
          await applyAttackSpellOutcome(combatant, chosen.target, castSpell, chosen.outcome, castOptions);
          results.push({ targetId: chosen.target.id, text: `${castSpell.name}: ${chosen.outcome === "criticalSuccess" ? "critical hit" : "hit"}`, tone: "success" });
        } else {
          results.push({ targetId: chosen.target.id, text: `${castSpell.name}: miss`, tone: "failure" });
        }
      }
    }
    // #2227: Shattering Spellstrike: on a hit the improvised weapon breaks for extra force damage (read before the Strike; the item is deleted last).
    if (kind === "shattering" && SPELLSTRIKE_HIT.has(outcomes[0])) {
      const level = Number(combatant.actor?.system?.details?.level?.value ?? combatant.actor?.level);
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0];
      const shattered = await applyShatteringSpellstrike({
        weapon: picked.weapon.item, target: targets[0], spell, rank: candidate.spellRank, level, unbreakable: isUnbreakableWeapon(picked.weapon.item),
        rollForce: async (formula) => {
          return rollForActor(combatant.actor, new DamageRollClass(`(${formula})[force]`)); // #2863
        },
        applyDamage: (target, roll) => target.actor.applyDamage({ damage: roll, token: target.token }), // dmg-reaction: dep a Spellstrike deps supplier; the Strike and spell seams offer reactions
        applyDefeat: (target) => applyDefeatIfReducedToZero(target),
      });
      results.push({ targetId: targets[0].id, text: shattered.text, tone: shattered.broke ? "success" : "neutral" });
      gmLines.push(...shattered.gmLines);
    }
    // #2226: Dispelling Spellstrike: on a hit, one counteract on the target (the effect is re-chosen now).
    if (kind === "dispelling") {
      const dispelled = await applyDispellingSpellstrike(combat, combatant, targets[0], { entry, spell, outcomes });
      if (dispelled.line) results.push({ targetId: targets[0].id, text: dispelled.line, tone: "neutral" });
      gmLines.push(...dispelled.gmLines);
    }
    // #2225: Meteoric Spellstrike: the trail damages everyone on the line once the Spellstrike was made, hit or miss.
    if (kind === "meteoric") {
      const { type, note } = readMeteoricType(combatant.actor);
      const trail = await applyMeteoricTrail(combat, combatant, targets[0], { spell, rank: candidate.spellRank, type, typeNote: note, hasLineOfSight, applyDefeat: applyDefeatIfReducedToZero, DamageRoll: CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0] });
      if (trail.line) results.push({ targetId: targets[0].id, text: trail.line, tone: "neutral" });
      gmLines.push(...trail.gmLines);
    }
    // #3165: Unsheathing the Sword-Light: the emanation of swords of light resolves once the Spellstrike was made, hit or miss.
    if (kind === "swordLight") {
      const light = await applySwordLightEmanation(combat, combatant, targets[0], { rank: candidate.spellRank, type: damageTypesForStrike(picked.weapon)[0] ?? null, core: RECHARGE_FEAT_CORE });
      if (light.hits.length) results.push({ targetId: targets[0].id, text: `swords of light: ${light.hits.length} creature${light.hits.length === 1 ? "" : "s"} within 10 feet take ${light.hits[0].damage}`, tone: "neutral" });
      gmLines.push(...light.gmLines);
    }
    // #2246: twofold tine's extra benefit between the two Strikes is the GM's to apply.
    if (kind === "split" && inArcaneCascade(combatant.actor) === true) gmLines.push("Split Spellstrike: in Arcane Cascade, twofold tine's extra benefit may apply between the two Strikes (GM)");
    // #1871: Devastating Spellstrike's emanation is part of the feat, not of the hit: it resolves once the Spellstrike was made.
    if (kind === "devastating") {
      const level = Number(combatant.actor?.system?.details?.level?.value ?? combatant.actor?.level);
      gmLines.push(...(await applyDevastatingEmanation(combat, combatant, targets[0], { spell, level })).gmLines);
    }
    const spellTraits = spell.system?.traits?.value ?? [];
    return {
      performed: true,
      attacks: kind === "whirlwind" ? Math.max(2, strikeRecords.length) : 2, // #2241: each Strike counts, the Spellstrike at least two
      strikeRecords,
      results,
      gmNote: gmLines.length ? gmLines.join("\n") : null,
      spellstrike: {
        hit: outcomes.some((o) => SPELLSTRIKE_HIT.has(o)),
        spellRank: candidate.spellRank,
        fromSlot: !spellTraits.includes("cantrip") && !spellTraits.includes("focus"),
        damageTypes: spellDamageTypes(spell),
        targetIds: [...damagedIds],
        spellId: spell.id,
        ...(second ? { spellIds: castSpells.map((c) => c.spell.id) } : {}),
        entryId: entry.id,
        mapVariant: mapIncrement,
      },
    };
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck, "flags.pf2e.settings.showDamageDialogs": prevShowDamage });
  }
}


/**
 * #1389: Recharge Spellstrike (1 action, concentrate), Rapid Recharge (once per
 * day, no action) and Cascading Ray. Each re-checks its own requirements now and
 * returns `performed: false`, spending nothing, when they no longer hold.
 *  - Recharge: only while the Spellstrike is spent.
 *  - Cascading Ray (Requirements: the last action was a successful Spellstrike
 *    whose spell dealt energy damage): a ray from the creature damaged, range
 *    120 ft, at a creature the Spellstrike did not damage; a spell attack at the
 *    Strike's own multiple attack penalty (the Spellstrike's recorded variant);
 *    on a hit 1d4 per spell rank (1d8 per rank when cast from a slot), doubled on
 *    a critical hit, of the spell's energy type. It has the attack trait, so it
 *    counts as one attack for the penalty afterwards.
 */
export function executeSpellstrikeSupport(...args) { return withModuleRoll(() => executeSpellstrikeSupportMarked(...args)); } // #2543: the marker for the human-combat-sound hook

/** #1102: at the start of a compelled creature's turn: Hypnosis ends for a
 * creature that cannot end its turn within its stay-within range; a
 * human-driven compelled creature is reminded what it must do. GM only. */
export async function runSustainedTurnStart(combat) {
  if (!isActiveGmClient()) return;
  const combatant = combat?.combatant;
  if (!combatant) return;
  try {
    const found = compulsionOf(combat, combatant.id);
    if (!found) return;
    const source = combatantById(combat, found.sourceCombatantId);
    if (!source) return;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const distanceFeet = nearestSquares(combatant, source, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
    const speed = combatant.actor?.system?.attributes?.speed?.total ?? combatant.actor?.system?.movement?.speeds?.land?.value ?? 25;
    if (compulsionRangeEnds({ distanceFeet, stayWithin: found.compulsion.stayWithin, reachFeet: speed * 3 })) {
      await endSustainedOnTarget(combat, found.entryActor, found.abilitySlug, found.entry, combatant.id);
      await ChatMessage.create({ content: `<p><strong>${esc(combatant.name)}</strong> is too far from ${esc(source.name)} to end its turn within ${found.compulsion.stayWithin} feet: ${esc(found.abilityName)} ends for it.</p>` });
      return;
    }
    if (combatant.getFlag?.(MODULE_ID, "agentControlled") === true) return;
    const deps = saveOutcomeDeps();
    const owners = deps.playerOwnersOf(combatant.actor);
    const text = `<p><strong>${esc(combatant.name)}</strong> is compelled by ${esc(found.abilityName)}: it must spend each of its actions moving closer to ${esc(source.name)} as expediently as possible, and stays still and doesn't act once adjacent. It ends if the creature is attacked.</p>`;
    if (owners.length) await deps.whisperUsers(owners, text);
    else await deps.announce(text);
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: compulsion turn start failed:`, err?.message);
  }
}

// Moved names the core still uses but did not export (it imports them back):
export { executeFastSwallowReaction, executeNpcStrikeCandidate };
