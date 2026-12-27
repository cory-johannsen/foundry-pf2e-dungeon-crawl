/**
 * Wires a combat room's spawned encounter into a real PF2e Combat — see
 * ITEM-6 in docs/backlog.md for the full design and the live-research
 * findings behind the specific API calls below (rollAll/rollInitiative and
 * endCombat both hang on an interactive dialog when called from a script;
 * `rollInitiative(ids, {skipDialog:true})` and `combat.delete()` are the
 * confirmed-working equivalents).
 *
 * Deliberately takes no dependency on dungeon-scene.mjs or ui/dungeon-app.mjs
 * — both of those need things from here (dungeon-scene.mjs starts combat on
 * room entry; dungeon-app.mjs's manual GM buttons resolve it), so this file
 * only ever hands back plain data (`{outcome, dungeonSlot, scene}`) from its
 * auto-resolution checks rather than calling back into either of them.
 * module.mjs — the composition root that already imports from every one of
 * these files — is what stitches "combat resolved" to "advance the room."
 */
import { guidedByTheStarsBeforeSave, livingFortificationAtInitiative } from "./trigger-timed-live.mjs"; // #3319
import { conditionsForTarget, withThenConditions } from "./npc-coupled-conditions.mjs";
import { controlDc, withControlExtras, withTechnologyControl } from "./technology-control-combat.mjs"; // #2340
import { breathDamageRollFormula } from "./breath-multi-damage.mjs"; // #2096
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { withUnsettlingMovement } from "./unsettling-movement.mjs"; // #2016
import { makeUnsettlingDeps } from "./unsettling-movement-hooks.mjs"; // #2016
import { panicAfterAiSave } from "./panic-the-dead-hooks.mjs"; // #2590
import { gritRerollArgs } from "./grit-and-tenacity.mjs"; // #2289
import { logNotOffered } from "./offered-options-log.mjs"; // #2143
import { applyNpcClaimCorpse, claimOffered, collapseMergedCorpselight } from "./corpselight-hooks.mjs"; // #2301
import { isStrideRefusal, recordRefusedStride, withoutRefusedStrides } from "./stride-refusal.mjs"; // #3710
import { isMistEscapeActive, mistEscapeCandidates, hasArrived, mistEscapeExpired, mistEscapeRecord } from "./mist-escape.mjs"; // #2127
import { useMistEscape, endMistEscape } from "./mist-escape-runtime.mjs"; // #2127
import { executeBodyguardEffect } from "./icy-protection.mjs"; // #2149
import { dropWispRestricted } from "./corpselight.mjs"; // #2301
import { applyHpLoss } from "./hp-loss.mjs"; // #3797
import { isWarshardWeapon } from "./warshard-weapon.mjs"; // #1858
import { makeFoundryApi, SIZE_ORDER } from "./foundry-api.mjs";
import { areHostile, forceIdOf, forcesWriteValue, isAlliedForceCombatant, readForces, recordAttack } from "./force-hostility.mjs";
import {
  partitionInitiativeRollers,
  pendingInitiativeIds,
  defaultOwnerOnline,
  postInitiativePrompt,
} from "./player-initiative.mjs";
import { getRunState, ensureAiHistoryId } from "./dungeon-runner.mjs";
import { knownInfoField, takeAssessment } from "./strategic-assessment.mjs";
import { archiveAiLogToJournals } from "./ai-history-journals.mjs";
import { encounterLabel, runDisplayName } from "./ai-history-pages.mjs";
import { logCombatantLabel } from "./ui/ai-action-log-view.mjs";
import { totalCombatXp } from "./combat-rewards.mjs";
import { skipScratchRewards } from "./scratch-rewards.mjs"; // #3076
import { aiTurnsHeld, holdAgentTurn, buildHeldPendingTurn } from "./scratch-hold-ai.mjs"; // #3082
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
import { dancingActionsUsed } from "./forced-actions.mjs"; // #3450
import { withActorFolder } from "./module-actor-folder.mjs"; // #1650
import {
  initAgentTurnState,
  vocabularyKeys,
  isExcluded,
  buildCandidateList,
  applyCandidateToTurnState,
  buildDecisionContext,
  parseConditionsByOutcome,
  hasSpellUsesRemaining,
  hasSpellSlotRemaining,
  parseBreathWeaponEffect,
  parseMultiStrikeBundle,
  parseChainHopDistance,
  parseAreaSpellTierOverrides,
  parseActionGlyphTiers,
  parseTargetCountFormula,
  parseAutoHitAreaTiers,
  parseSpellEffectUuid,
  parseReactiveStrikeWeaponRestriction,
  AGENT_MELEE_REACH_SQUARES,
  DEMORALIZE_RANGE_SQUARES,
  buildManeuverVocabulary,
  MANEUVER_DEFS,
  maneuverHasAttackTrait,
  buildFeatVocabulary,
  buildNpcAbilityVocabulary,
  buildNpcMoveVocabulary,
  buildNpcStrikeVocabulary,
  buildNpcSelfVocabulary,
  damageTypesForStrike,
  lastActionTypeOf,
  recordLastAction,
  liveExtraActions,
  buildCandidateStageInfo,
  classifyCandidateStage,
  nextFailureRun,
  withLightFacts, // #1424
  MAX_ACTIONS_PER_TURN, // #1687
  modelFacingSelfVocabulary, // #2726
} from "./agent-candidates.mjs";
import { hitPointSnapshot, annotateDamaged } from "./strike-damage-dealt.mjs"; // #3058
import { NOOP_TIMER, createSetupTimer, summarizeSetup, formatSetupLine } from "./setup-timing.mjs";
import { evaluateRandomTableRoll, announceRandomTableRoll } from "./npc-random-table.mjs";
import { raiseDyingCapped, isRegenerationActive, applyHealing as applyNpcHealing } from "./npc-regeneration.mjs"; // #1671, #1931
import { bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "./bond.mjs"; // #1673
import { sourceActorOf, sourceFamilyOf, raisedValue, isOwnRaisable, largerTempHp, evaluatePriorState, pickBlock, collectGmNotes, resolveBlockDurations, oncePerTurnGuard, roundGuard, requiresHolds, recordUse, resolveImmuneUntil, roundTurnReached, runCounteractStep, dismissCandidates, executeDismiss, postDismissCard } from "./aura-linked-save.mjs";
import { parseSaveAbility, describeNpcAbility, describeNpcPenalty, npcAbilityExcludesTarget, pickAlternativeCheck, actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { parseMovementAbility, npcMoveBudget, describeNpcMove, affectedCreaturesAlongPath, scorePathHits } from "./npc-move-parse.mjs";
import { hasUndyingMythItem, loadUndyingMythTable, undyingMythOffer, useUndyingMyth } from "./undying-myth.mjs"; // #1675
import { initiativeActionItemFor, loadInitiativeActionsTable, useReadTheCards, useWarningHoot, HOOT_FLAG } from "./npc-initiative-actions.mjs"; // #2051
import { initiativeSpellItemFor, executeInitiativeSpell, loadInitiativeSpellTable, INITIATIVE_SPELL_UUIDS, INITIATIVE_SPELL_NAME } from "./npc-initiative-spells.mjs"; // #1903
import { loadTriggerTable, getTriggerTable, matchTriggerEntry, persistentBleedFrom, takeDamageSource, clearDamageSources, neverFallOffer, useNeverFall, splitFreeOptions, executeTriggerAbility, presetChoices } from "./npc-trigger-abilities.mjs"; // #1699, #1759
import { emitOwnEvent, chooseOneStrikeGatesPass, beginOwnDamage, applyTrackedDamage, finishOwnDamage, withOwnDamage, hasOffGuard, damageTypesOfRoll, attackSawOffGuard, attackIsSneakAttack, noteStrikeOffGuard, annotateStrikeRecords } from "./npc-own-event.mjs"; // #1699, #1701
import { registerTurnStartFeatDeps } from "./turn-start-feat-trigger.mjs"; // #2166
import { loadEventTable, getEventTable, matchEventEntry } from "./npc-event-history.mjs"; // #1688
import { loadPossessionTable, matchPossessionEntry, hostSpaceOrigin } from "./npc-fungal-possession.mjs"; // #1702
import { loadChooseOneTable, getChooseOneTable, matchChooseOneEntry, expandOptions, describeChooseOne, applyChooseOne, conditionValueOf, debilitationHeld, debilitationUseful } from "./npc-choose-one.mjs"; // #1701
import { inMarkerHolds } from "./scene-marker.mjs"; // #1935
import { entrySlug, lockedOut as healLockedOut, recordLockout as recordHealLockout, readCounter, ensureCounter, spendCounter } from "./npc-heal-records.mjs"; // #1935
import { wieldingTwoMelee, oneHandedWeaponHandFree, onlyWielding, hpBelow, loadOwnStateTable, ownStateEntryFor, withWornMeleeFallback } from "./npc-own-state.mjs"; // #1686
import { applyOwnState, isApplicableOwnState, describeOwnState, recheckParry, isLivingTarget } from "./npc-own-state-apply.mjs"; // #1686
import { applyEventHistory } from "./npc-event-history-apply.mjs"; // #1688
import { applyNearbyCreature } from "./npc-nearby-creature-apply.mjs"; // #1687
import { loadNearbyTable, matchNearbyEntry, nearbyCreaturesFor, pickNearest, describeNearbyEntry } from "./npc-nearby-creature.mjs"; // #1687
import {
  loadRiderTable, getRiderTable, matchRiderEntry, divineWeaponEntryFor, rollBreachType, breachEffectSource, mergeExtraRules, describeBreachTable, hasRiderEffect, riderEffectFlag,
} from "./npc-spell-weapon-riders.mjs"; // #1700
import { loadDrainTable, drainEntryFor, drainCheckNeeded } from "./npc-drain.mjs"; // #1684
import { applyDrain, describeDrainOffer, grantDrainEffect } from "./npc-drain-apply.mjs"; // #1684
import { loadStrikeSaveTable } from "./npc-strike-save.mjs"; // #2379
import { loadMoveSaveTable } from "./npc-move-save.mjs";
import { executeSpellSustain } from "./spells-in-play-turn.mjs"; // #2346 // #2380
import { finishMoveSave } from "./npc-move-save-execute.mjs"; // #2380
import { takeOptionalEndStrike } from "./npc-optional-end-strike.mjs"; // #2809
import { loadDiveTable, landDiver } from "./npc-powerful-dive.mjs"; // #2397
import { takeoffFor, takeOff, hoverPreferred } from "./flyer-takeoff.mjs"; // #2917, #3256
import { hoverLandFor, executeHoverOrLand, flyerFallAtEndOfTurn } from "./flyer-fall.mjs"; // #3256
import { landMountFor, executeLandMount } from "./mount-land.mjs"; // #3643
import { executeDiveOnHit, heldIdsOf } from "./npc-powerful-dive-execute.mjs"; // #2397
import { executeExitStage } from "./exit-stage.mjs"; // #2458
import { EXIT_STAGE_CORE } from "./exit-stage-core.mjs"; // #2458
import { executeStrikeThenSave } from "./npc-strike-save-execute.mjs"; // #2379
import { teleportAdjacentLive } from "./shadow-chain-runtime.mjs"; // #2758
import { placeToken } from "./scripted-move.mjs"; // #3820
import { loadHatTossTable, executeHatToss } from "./hat-toss.mjs"; // #2758
import { revealForFrighten } from "./natural-invisibility.mjs"; // #2874
import { alliesOf as isolationAlliesOf, isolate as isolateFromAllies } from "./isolating-lash.mjs"; // #2758
import { controlledTurnMode, announceControlledTurn, applyControlOutcome, sideCombatant } from "./controlled-creature.mjs"; // #2965
import { withThrallOrders, endRefusedThrallTurn, heuristicThrallOrders, heuristicTurnRefused } from "./controlled-creature-turn.mjs"; // #2965, #3291, #3531
import { loadGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "./npc-grab-save.mjs"; // #2023
import { applyGrabSave } from "./npc-grab-save-apply.mjs"; // #2023
import { CORPSE_HEAL_EFFECT_FAMILY, applyCorpseHealEffect } from "./npc-corpse-heal-effect.mjs"; // #3041
import { smotheringGraspDeps } from "./smothering-grasp-live.mjs"; // #2371
import { mortalReflectionDeps } from "./mortal-reflection-live.mjs"; // #2372
import { applyBloodDrain, targetHasTrait } from "./npc-blood-drain-apply.mjs"; // #2367
import { applyDrainVariant } from "./npc-drain-variants-apply.mjs"; // #2369
import { VARIANT_ABILITIES } from "./npc-drain-variants.mjs"; // #2369
import { resolveDrainBloodRider } from "./drain-blood-rider.mjs"; // #2369, #2368
import { persistentDamageTaken } from "./persistent-damage-taken.mjs"; // #2368
import { loadStrikeRiderTable, riderFor, conditionFactsOf } from "./strike-target-riders.mjs"; // #2790
import { grabHoldsOf } from "./grab-limb-holds.mjs"; // #1917
import { resolveAttachRider, endAttachesOnDefeat, executeAttachEscape, afterAttachedDrain } from "./attach-rider.mjs"; // #2738
import { resolveStrikeExposureRider } from "./strike-exposure-rider.mjs"; // #3665
import { executeEscapeGrab } from "./escape-grab.mjs"; // #2968
import { runEscapeCritFailReaction } from "./escape-crit-fail-reaction.mjs"; // #3505
import { loadAttachTable } from "./npc-attach.mjs"; // #2738
import { applyDemoralizeOnHit } from "./demoralize-on-hit.mjs"; // #2691
import { grantDegreeEffectItem } from "./npc-degree-effect-item.mjs"; // #2449
import { applyUntilHealed, untilHealedSource } from "./until-healed.mjs"; // #2367
import { costScaledAreaSaveEntries, executeCostScaledAreaSave } from "./mandible-frenzy.mjs"; // #2230
import { bloodSprayEntries, executeBloodSpray, BLOOD_SPRAY_FAMILY } from "./blood-engorged.mjs"; // #2746
import { drainRiderDeps } from "./drain-blood-riders.mjs"; // #2746
import { suspendSoulEntries, executeSuspendSoul, loadSuspendBrandTable, SUSPEND_SOUL_FAMILY } from "./suspend-soul.mjs"; // #2766
import { brandEntries, executeBrand, BRAND_FAMILY } from "./brand-of-impenitent.mjs"; // #2766
import { swarmingBitesEntries, executeSwarmingBites, runFollowUp, SWARMING_BITES_FAMILY } from "./swarming-bites.mjs"; // #2799
import { loadPleromaTable, pleromaEntries, executeGenerateSphere, executePropelSphere, GENERATE_FAMILY, PROPEL_FAMILY } from "./pleroma-spheres.mjs"; // #2981
import { armyGrabEntries, executeArmyGrab, runOverwhelmTurnStart, ARMY_GRAB_FAMILY } from "./giant-ant-army.mjs"; // #2229
import { bondEntries, executeBondAbility, bondedCandidateFilter, isHiddenBondedGuardian, retaliateGate, applyRetaliateRiders, BOND_FAMILY, RELEASE_FAMILY } from "./bond-lifecycle.mjs"; // #2011
import { applyDamageWithResistanceBypass } from "./iwr-bypass-damage.mjs"; // #2023, #3546: Crush Chitin ignores the first 5 of a resistance
import { applyAllyArea } from "./npc-ally-area-apply.mjs"; // #1758
import { applyNpcRecallCheck } from "./npc-check-recall.mjs"; // #3266
import { applyMarkOutcomes, recordUse as recordDayUse } from "./npc-check-marks.mjs"; // #3268
import { runStepOutcome } from "./npc-step.mjs"; // #3267
import { loadMarkedTable, getMarkedTable, markedEntryFor, legalFoes, allyAudience, markEffectsToRemove, MARKED_BY_FLAG, MARK_CASTER_FLAG } from "./npc-marked-target.mjs"; // #1760
import { applyMarkedTarget } from "./npc-marked-target-apply.mjs"; // #1760
import { loadGatedTable, getGatedTable, gatedEntryFor, entryWired, evaluateGate, gateFactsFromItems, consumptionPlan, describeGate, roomTagsFromFlag, usesFlagRecharge, GATED_SELF_FLAG } from "./npc-gated-self.mjs"; // #1744
import { applyGatedSelf } from "./npc-gated-self-apply.mjs"; // #1744
import { loadCastTable, getCastTable, castEntryFor, describeOption } from "./npc-cast-with-ability.mjs"; // #1748
import { castWithAbilityCandidates, applyNpcCastWithAbility } from "./npc-cast-with-ability-runtime.mjs"; // #1748
import { applyNpcSelfCheck } from "./npc-check-self.mjs"; // #3215
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { loadCheckTable, getCheckTable, checkEntryFor, legalCheckTargets, targetCap, skipImmune, degreesForTargets, outcomesFor, immunityToWrite, toDegree, marksOf, stepsOf, moduleEffectsOf, immuneToTraits, describeCheckEntry } from "./npc-check-abilities.mjs"; // #1761
import { runModuleEffectOutcome } from "./module-off-guard-effect.mjs"; // #3627
import { loadFireTable, fireEntryFor, foesInFireRange, attunementMet, breathDamageType, readEruption, readAreaSave, getFireTable, findAttunement, currentAttunement, chooseAttunement, switchAttunement } from "./npc-fire-abilities.mjs"; // #1591
import { loadSwallowTable, swallowEntryFor, swallowDecision, ruptureFrees, swallowedAttackLegal } from "./npc-swallow.mjs"; // #1421
import { riderDegreeBlock, riderDamageFormula, conditionValueOf as riderConditionValueOf } from "./npc-carry-rider.mjs";
import { getCarryTable, loadCarryTable, carryAllowance, carryForbidsFly, carryDestination, carryEntries } from "./npc-carry.mjs";
import { immuneToCriticalHits, doubleOnCrit, applyGrabOnHit, applyChargeExtraDamage, applyMoveBonusDamage, applyStrikeDamageBonus, applyPostHitSave, releaseExpiredGrab, splitStrides, runStrideStrikes, runMoveStrikes, runStrideStrikeChain, withMoveBonusDamage, requireAllNamedStrikes } from "./npc-move-trailing.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { isAtopRockOrEarth } from "./rock-earth-terrain.mjs";
import { findMagicalDarknessAreasAt } from "./magical-darkness.mjs";
import { visibilityBetween, movementLightFacts, readLightSources } from "./light-adapter.mjs"; // #1424
import { bleedLockedRecovery } from "./bleed-lock.mjs"; // #1965
import { flatCheckDcFor, lightAt } from "./light-model.mjs"; // #1424
import { unevenZoneFor, walkStepsBalanced } from "./terrain-balance.mjs";
import { buildCellCost, forbiddenZoneCheck } from "./terrain-modes.mjs";
import { sizeAtMost, trampleBudget, trampleSetAlong, rankTrampleRoutes, trampleMultiplier, describeTrampleResult, TRAMPLE_OUTCOME_TEXT } from "./npc-trample.mjs";
import { parseStrikePlusAbility, describeStrikePlus, lastActionSatisfies } from "./npc-strike-shapes.mjs";
import { hasOrgansAndMuscle, woundEffects, removeHealedWounds, parseDamageCard, woundFollowUp, precisionFormula, cardHasWoundDie, isRendCard, markRendDamage, REND_ROLL_OPTION } from "./surgical-wound.mjs";
import { findSpellRider, cachedSpellRiderTable, loadSpellRiderTable, spellRangeFeet, ambushToggleRule, planAmbushDestination } from "./npc-spell-riders.mjs";
import { chooseDispelTarget, dispelEffect, effectCounteractDc } from "./npc-dispel.mjs";
import { applyDispellingSpellstrike, sideActorUuids } from "./dispelling-spellstrike.mjs"; // #2226
import { playHeuristicSpellstrike } from "./heuristic-spellstrike.mjs"; // #2801
import { recordedEffectsOn } from "./npc-counteract-targets.mjs";
import { castInnateSpell, findInnateSpell } from "./npc-innate-cast.mjs";
import {
  applyEquipmentDamage,
  applyPassiveEquipmentRiders,
  erosionAuraBearers,
  auraHardnessReduction,
  auraInRange,
} from "./strike-equipment-riders.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { hearsAndUnderstands, parseTelepathyRangeFeet, isOgre, isEvil, restrictedQuickenedSource, bestMoveMode, withRestrictedExtra } from "./hear-and-understand.mjs";
import { transformCombatant } from "./combatant-transform.mjs";
import { standardArmorClass } from "./npc-corpse-targeting-parse.mjs";
import { readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied, clearHeldBrain, SECURE_BRAIN_SLUG } from "./npc-brain-collect.mjs";
import { auraRadiusFeet, averageHealFormula } from "./npc-area-heal.mjs";
import { recordExpiryOutsideCombat } from "./npc-condition-expiry.mjs"; // #2727
import { buildSoulStakesText, soulConfirmCardHtml, soulConfirmRecord, soulConfirmResolvedContent, SOUL_CONFIRM_FAMILIES } from "./soul-confirm.mjs"; // #1188; #2144
import { dyingStakes, readTrapSoulGems, dyingTargetScore, soulReturnCandidates, useTrapSoulGem, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS, SOUL_ALWAYS_ALLOWED_FLAG } from "./npc-dying-abilities.mjs";
import { isPcDead, writePcCorpseRecords, recordCorpseConsumed } from "./pc-corpses.mjs";
import { loadCorpseTable } from "./npc-corpse-table.mjs"; // #1685
import { loadTimedTable, getTimedTable, timedEntryFor, durationSpec, durationFromSpec, describeTimedSelfState, teleportPreconditionHolds, lockedOut, lockoutStamp, buildShedArmorEffect, buildImbueRighteousnessEffect, buildCrimsonShroudEffect, buildCrimsonShroudSwirlEffect, buildDrawbackEffect, escalatedModifier, reduceConditionValue, lowestDamageMeleeStrike, isDeactivatedItem, DEACTIVATED_FLAG, CANNOT_ACT_CONDITIONS, LOCKOUT_FLAG } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { ownSetupFlags } from "./timed-setup-flags.mjs";
import { suspendMatchingEffects, suspensionNotes, restoreSuspended } from "./npc-suspended-effects.mjs"; // #1932
import { isInhabiting, loadInhabitTable, inhabitEntryFor, inhabitEntries, performInhabit, performAbandon, reconcileInhabit, dropInhabitRestricted, inhabitExecutionRefusal } from "./inhabit-body.mjs"; // #1674
import { corpseDisplayName, writeCorpseRecord, readCorpseRecord, corpsesNear, isConsumedBy, markConsumed, describeCorpseAge } from "./corpses.mjs";
import { charmCandidates, calmCandidates, endCharmOnHostileAction, counteractSpellMarkers, applySpellEffects } from "./npc-spell-outcome.mjs";
import { handleBreathMessage, bindSuffocationCard, registerAirActions, markModuleDeletion, restoreAir } from "./breath-hooks.mjs";
import { registerSubmergedHooks } from "./submerged-regions.mjs"; // #1201
import { isUnlimitedCurse, restoreCursesOf, postCurseCard, bindCurseCard, handleCounteractMessage, isCounteractMessage, classifyCounteractMessage, counteractBeatsCurse, refreshTokenFilter, registerCurseItemIcons } from "./curse.mjs";
import { confirmDestruction, applyDestruction } from "./item-destruction-dialog.mjs";
import { isFrightenedLocked } from "./unveil-secret.mjs";
import { flashWebMarkerOf, escapeWebCandidates, executeEscapeWeb, freeFromWeb, escapeDegreeFromRoll } from "./flash-web.mjs";
import { dropSpeechRestricted, speechExecutionRefusal } from "./steal-breath.mjs";
import { mirrorImmunity, resolveImmunityContext, secondsWindow } from "./immunity-effect.mjs";
import { immunitySourceKey, readActorImmunity, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { findSaveOutcomeEffects, applyOutcomeEffects, createTimedEffectFromRules, timedEffectDuration, startSuffocating, removeStealKnowledgePartner, createRemainingAir } from "./save-outcome-effects.mjs";
import {
  onCombatantTurnStart as saveOutcomeTurnStart,
  onCombatantTurnEnd as saveOutcomeTurnEnd,
  restrictCandidates,
  executeEscapeSave,
  restrictionFor,
  resolveSuffocationRoll,
  suppressCurseCandidates,
  executeSuppressCurse,
  handleMemoryMarkerEnded,
} from "./save-outcome-hooks.mjs";
import {
  readSustaining,
  recordSustaining,
  pendingMoveMarks,
  cellChanged,
  isImmuneToAbility,
  escalate,
  sustainFlags,
  buildSustainCandidates,
  executeSustain,
  buildDismissCandidates,
  executeDismissMark,
  lapseReason,
  compulsionOf,
  compelledCandidates,
  compulsionRangeEnds,
  entriesEndedByAttack,
  extendMarkEffect,
} from "./sustained-effects.mjs";
import { appendWastedActions, TRACKER_ID } from "./action-tracker-log.mjs";
import { parseSummonAbility, describeNpcSummon, SUMMON_SPELL_TABLE, SUMMON_RESTRICTIONS } from "./npc-summon-parse.mjs";
import { buildNpcSummonVocabulary } from "./npc-summon-vocabulary.mjs";
import { deriveMountStats, summonerStatsOf } from "./summon-derive.mjs";
import {
  MOUNT_BLOCKING_CONDITIONS,
  mountLockoutActive,
  activeMountOf,
  findMountSpot,
  mountSpotAccept,
  mountRider,
  mountPartnerIds,
  dismount,
  onMountDestroyed,
  riderOfMount,
} from "./mount.mjs";
import { loadProseAbilityTable, descriptionHash, matchProseEntry } from "./npc-prose-table.mjs";
import { applyPersistentNow, applyPersistentAmount, persistentAmountNow } from "./persistent-now.mjs"; // #3600
import { loadAfflictionTableCached, cleanupPendingExposures, findAfflictions, onAfflictionTurn, handleAfflictionMessage, classifyTreatMessage, applyExposure } from "./afflictions.mjs";
import { runGiggles } from "./form-giggles.mjs";
import { currentForm, dropFormRestricted, effectiveMoveMode, effectiveMoveModes, formExecutionRefusal, formNote, formSharesSpaces, formRestrictsStrike, isRangedStrike } from "./form-state.mjs";
import { buildNpcProseVocabulary } from "./npc-prose-abilities.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs"; // #1394
import { getAbilityMemory, setAbilityMemory, clearAbilityMemory, clearAllAbilityMemory } from "./ability-memory.mjs";
import {
  buildEvent, appendEvent, rollTurn, snapshotHeld, getCreatureLog, setCreatureLog, clearCreatureEvents,
  lastActionWas, usedAbilityRecently, heldCreatureTookDamage, struckAndHitThisTurn, strikeDamageFormula,
} from "./creature-events.mjs"; // #1688
import { findBestiaryEntry } from "./linked-effect.mjs";
import { applyHazardBuff, buffableHazardsInEmanation, opposingCanReach } from "./hazard-buffs.mjs";
import { claimItems, collectFlaggedItems, readReachFeet, releaseStolenItems } from "./stolen-items.mjs"; // #1979
import { withRetchCandidates, executeRetch } from "./light-of-avarice-retch.mjs"; // #2353
import { executeNpcProseCandidate, endNamedToggle, endForm, endProseToggles, endForms, onFormEffectDeleted, onFormConditionCreated } from "./npc-prose-execute.mjs";
import { loadRageTable } from "./npc-rage.mjs"; // #1668
import { loadAllyAreaTable, actorMatchesNames } from "./npc-ally-area-table.mjs"; // #1758, #1967
import { inlineDcBonus } from "./inline-dc-bonus.mjs"; // #2270
import { loadAllySingleTable } from "./npc-ally-single-table.mjs"; // #1759
import { rageEntries, applyRage, startRage, frenzyEntryFor, dismissRage, endRage, checkRageEnds as checkRageEndsWith, onRageEffectDeleted, endRages, dropRageRestricted, rageExecutionRefusal, rageNote } from "./npc-rage-execute.mjs"; // #1668
import { auraCenterPoint, candidateHaloSquares, haloSquareLegal } from "./aura-source.mjs";
import { extinguish as extinguishFireSource, fireControllerOf, fireSourcesInEmanation, fireSourcesInSquare, fireSquaresNear, fireSourcesOnScene, setFireController } from "./fire-sources.mjs";
import {
  spawnSummonCreature,
  stripSummonLoot,
  applySummonAdjustments,
  deleteSummonedTokenAndActor,
  itemKeys,
  liveMinionsOf,
  isLiveMinion,
  minionCombatantsOf,
  summonRecordOf,
  resolveSummonChoice,
  summonSpellCreatures,
  applyDerivedStats,
} from "./npc-summon.mjs";
import {
  findPath,
  stepCostOf,
  blockedEdgesFromWalls,
  hasLineOfSight as sightLineClear,
  wallBlocksMovement,
} from "./pathfinding.mjs";
import { footprint, overlaps, freeSpot } from "./placement.mjs";
import { readPacingSetting, walkTokenThroughSteps } from "./token-walk.mjs";
import { createZone, findZones, removeZone, withZoneTargetToggle } from "./prose-zones.mjs";
import { executeEntanglingRune, onRuneEvent, removeRune, freeRuneHeld, interactRemoveRune, handleRuneRemoveRequest, runeCardHtml, runeCardFlags, bindRuneCard, RUNE_MARKER } from "./trigger-rune.mjs"; // #1611
import { setTriggerHandler } from "./trigger-region-behavior.mjs"; // #1611
import { landOnCreature } from "./carry-landing.mjs"; // #2220
import { catFallReduction } from "./cat-fall.mjs"; // #2592
import { sizeRank as areaSizeRank, actorSizeOf as areaActorSizeOf, orbitToken, affectedSetInAura, chooseAreaMove, areaMoveSummary, planStraightLine, executeAreaMove, resolveForcedMoveHazards, executeSolidifyMist, escapeMistCandidates, executeEscapeMist, escapeRuneCandidates, executeEscapeRune, SOLIDIFY_MARKER } from "./area-move.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { payEncounterLoot } from "./force-loot.mjs"; // #2208 (the #1562 list model is read there)
import { markResolving, clearResolving, returnFromEncounterScene } from "./encounter-scene.mjs";
import { coverFlatEffectData } from "./cover-items.mjs";
import { coverBetween, COVER_BONUS } from "./cover-calc.mjs";
import {
  playStrikeSound,
  playSpellSaveSound,
  playAttackSpellSound,
  playCreatureDeathSound,
  playHealSound,
  playReactionSound,
  reactionSoundSlot,
} from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import {
  postStrikeRiderReminder,
  postCriticalSpecializationReminder,
  resolveGrabRider,
  resolveTailImpalement,
  resolveKnockdownRider,
  resolveAthleticsRider,
  PUSH_RIDER_SLUGS,
  recordGrab,
  releaseGrabsOf,
  currentGrabTarget,
  currentGrabTargets,
  grabEntriesOf,
  releaseGrab,
  setGrabCarry,
  grabRecordOf,
  carrierHasImpaled,
  onGrabRecorded,
  setCarryFallApplier,
  setCarryLandingApplier,
  GRAB_CONDITION_SLUGS,
  handleGrabConditionRemoved,
} from "./dungeon-strike-riders.mjs";
import {
  drawAndApplyCriticalCard,
  hitDeckCategory,
  fumbleDeckCategory,
  naturalD20,
  criticalCardKindFor,
} from "./dungeon-critical-deck.mjs";
import { fetchCombatDecision, fetchCombatCandidates } from "./agent-service-client.mjs";
import { withDialogsSuppressed, setTrapSaveCover } from "./trap-combat.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { isHazardCombatant } from "./hazard-turn.mjs"; // #2664
import { playHazardTurn } from "./hazard-turn-runtime.mjs"; // #2664
import { castDebuffViaDegreeRow } from "./cast-debuff-degree-route.mjs"; // #3900
import { eligibilityModifiers, ridersFor, maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";
import { SELF_EFFECT_DENYLIST } from "./self-effect-denylist.mjs";
import { describeAgentAction, renderAgentTurnCardHtml } from "./agent-action-display.mjs";
import { buildDecisionAlternatives } from "./ui/ai-decision-details.mjs";
import { summarizeEffect, effectDurationLabel, effectRelevanceTier } from "./self-effect-summary.mjs";
import {
  classifyTargetEffect,
  resolveTargetedSelfEffectConfig,
  summarizeMarkEffect,
  bindTokenMarkEffect,
  selectRollOptionSuboption,
  markedTokenUuids,
  findActiveMarkEffects,
  markAnnotation,
  stratagemPickSlug,
  stratagemSummary,
  availableStratagems,
  stratagemRestriction,
  dropRestrictedStrikes,
  stratagemManeuverNotes,
} from "./targeted-feat-actions.mjs";
import { toggleBeneficiaryHolds, toggleEntryForEffect } from "./marked-toggle-effects.mjs";
import { parseFeatRequirements } from "./marked-target-requirements.mjs";
import { featRequirementsHold } from "./feat-requirement-predicates.mjs";
import { PISTOL_TWIRL_STEP, SCOUTS_CHARGE_PARAMS } from "./feat-action-overrides.mjs";
import { COVER_FIRE_ROUND_FLAG, coverFireDuckOption, coverFireSpent, duckAcBonus, duckAcEffectSource, gunslingerAttackBonus, rangedPenaltyEffectSource } from "./cover-fire.mjs"; // #1878
import { applyFeintOffGuard, endFeintOffGuard } from "./feint-off-guard-effect.mjs";
import { inArcaneCascade, persistentConditions, sustainingSteelPlan, isSlotCast } from "./sustaining-steel.mjs"; // #1872
import { placeSpellRegion } from "./spell-region.mjs"; // #2115
import { devotedGuardianEntries, executeDevotedGuardian } from "./devoted-guardian.mjs"; // #2586
import { withBondedGuardians, placementEntry } from "./guardian-defenses.mjs"; // #2360
import { battleMedicineEntries, executeBattleMedicine } from "./battle-medicine.mjs"; // #2588
import { noCauseForAlarmEntries, executeNoCauseForAlarm } from "./no-cause-for-alarm.mjs"; // #2589
import { fatedDuelEntries, executeFatedDuel } from "./fated-duel-feat.mjs"; // #2175
import { filterDuelOpponents, endDuelsAtDefeat } from "./fated-duel-guards.mjs"; // #2175
import { resolveMonsterHunter } from "./monster-hunter.mjs"; // #2593
import { isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs"; // #2587
import { pickTossCell, tossCellsInReach } from "./toss-move.mjs"; // #2312
import { MAELSTROM_RUNES, executeMaelstromFlow, maelstromWeapons } from "./maelstrom-flow.mjs"; // #2242
import { applyMeteoricTrail, readMeteoricType } from "./meteoric-spellstrike.mjs"; // #2225
import { arcaneCascadeBonus, devastatingDamage, doubleSpellstrikePairs, effectiveSpellRank, findMagusFeat, knowledgeSkillFor, overwhelmingAvailable, overwhelmingBypass, overwhelmingSafe, chooseWhirlwindTargets, applyShatteringSpellstrike, isImprovisedWeapon, isUnbreakableWeapon, rechargesSpellstrike, spellCanDealDamage, spellMaxTargets, spellFirstDamageType, spellstrikeEligibleSpell, spellstrikeReach, spellstrikeSpellRank, splitAssignments } from "./spellstrike.mjs";
import { leapDistanceFeet, leapReachFeet, pickLeapCell } from "./leap-move.mjs"; // #1880
import { deflectingShotWeapon, twinShotPair, HEADSHOT_IMMUNITY_SECONDS, HEADSHOT_MEMORY_FLAG, damagedWithinMinute, headshotMemoryFromFlag, headshotMemoryToFlag, isHeadless, rememberDamage, ammoLoaded, blackPowderCount, blackPowderItems, findGunslingerFeat, findReloadAmmo, firearmFunctional, handsOf, isFlaggedBroken, markFirearmBroken, hasEmptyChamber, isJammed, isLoadable, isRangedFirearm, JAMMED_FLAG, loadedRounds, maxRangeFeet, misfireOutcome, misfireRulePinned, rangeIncrementFeet, reloadCost, reloadingStrikeSetups, scatterFeet, wieldedWeapons } from "./firearm-state.mjs";
import { itemBreak, snapshotItem } from "./equipment-damage.mjs"; // #1876
import { conditionItemUuid } from "./condition-uuid.mjs"; // #1876
import { buildFeatureContext, divineSlotCastRecorded, markLastActionDivineCast, isDivineSlotCast, isSpellstrikeCharged, readFeatureState, recordOathInvoked, recordSpellstrikeCharge, recordStrikeHarm } from "./agent-feature-state.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  legalChoices,
  isUnsafeChoiceEffect,
  applyChoice,
} from "./feat-effect-choices.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { parseTargetedFeat, summarizeTargetedFeat, OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { applyModificationToCast, consumeSpellshape, describeModification, readyRange, reactionWastesSpellshape, sameModification, spellshapeCastFailed, spellshapeHistory, widenSpellRanges } from "./spellshape-state.mjs";
import { castSplit, splitSpellFields } from "./spellshape-extra-targets.mjs"; // #2162
import { shapeDamageRoll, applyChaoticEffect, rollChaoticD6, createChaoticSpeedEffect, applyChaoticPersistent } from "./chaotic-spell.mjs"; // #2163
import { mythicSpendLevels } from "./feat-action-allowlist.mjs";
import {
  KINETIC_SLUGS,
  auraEffectSource,
  elementalTransformationPlan,
  impulseElementOf,
  kineticAuraEntry,
  kineticHistory,
  kineticRequiresHold,
  kineticState,
  loadJunctions,
  markAuraChannelled,
  runJunction,
} from "./kinetic-state.mjs";
import { canSpendMythic, gainMythic, mythicPoints, spendMythic } from "./mythic-points.mjs";
import { ROUND_SECONDS, durationSecondsOf, imprisonTurnOutcome, shortenedDuration } from "./imprison-turn.mjs";
import { rageFinishExecutors } from "./furious-finish-steps.mjs"; // #3318
import { isSelfSequence, selfCheckExecutors } from "./sacred-defense.mjs"; // #3338
import { REMOVED_FROM_PLAY_FLAG, applyApproximate, classDcOf, resolveFeatDC, restoreFromPlay, runSequence, sequenceRequirementsHold } from "./feat-action-sequences.mjs";
import {
  ANTAGONIZE_FEAT_SLUG,
  readAntagonizeMap,
  frightenedFloorFor,
  sensesAntagonizer,
  evaluateAntagonizeEntry,
  isHostileCheckContext,
  hostileTargetIdsOf,
} from "./antagonize.mjs";
import { computeClearAsAirEntries, executeClearAsAirFeat, afterHostileActionForClearAsAir } from "./clear-as-air-feat.mjs"; // #2167
import { shapedUnlocks } from "./kinetic-aura-unlock.mjs"; // #2915
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { selfSustainDeps } from "./impulse-sustain-deps.mjs"; // #2490
import { afterOverflowImpulse } from "./kinetic-overflow.mjs"; // #2915
import { computeFreshProduceEntries, computeEatProduceEntries, executeFreshProduceFeat, executeEatProduce } from "./fresh-produce-feat.mjs"; // #2170
import { executeElementalBlast, blastUnlockEntries } from "./elemental-blast.mjs"; // #2494, #3391
import { offerAllyMoveEndReactions } from "./ally-move-reactions.mjs"; // #3626
import { groundMountsAtEndOfTurn } from "./mount-fall.mjs"; // #3614
import { blastVocabulary, executeTwoElementInfusion, executeTwoElementBlast } from "./two-element-blast.mjs"; // #2169
import { computeConflagrationEntries, executeConflagrationFeat } from "./conflagration-walk-feat.mjs"; // #2168
import {
  REACTION_DECISION_TIMEOUT_MS,
  reactionItemsFor,
  moveTriggerIndex,
  approachTriggerIndex,
  withinFeet,
  isAdjacentSquares,
  decideReaction,
  isHitOutcome,
  defensiveReactionMode,
  isGmLessRunState,
  reactionGmNoteHtml,
  escapeReactionHtml,
  reactionDefById,
  resolveReactionDef,
  reactionCandidateId,
  degreeOfSuccess,
  parseCrumbleDepthFeet,
  isActionSkillCheck,
  hasAttackTraitOption,
  isMeleeAttackOptions, // #1887
  SKILL_REACTION_HANDLED_OPTION,
  COORDINATED_CHARGE_REACTION_DEF,
} from "./npc-reactions.mjs";
import { counteractRank, rollCounteract, parseCounteractStats } from "./counteract.mjs";
import {
  ferocityOffered,
  parseFerocityRider,
  dyingStrikeLimb,
  dyingStrikeIsRandom,
  parseDelayedBlast,
  squareRect,
  inEmanation,
  isAdjacent,
  isCancelCheck,
  isLivingActor,
  subjectMatches,
  parseHealingFormula,
  lifesenseRangeFeet,
  sceneIsShadowPlane,
} from "./npc-reactions-death.mjs";
import { executeElectricReflexes, damageTypesInclude } from "./npc-reactions-bespoke.mjs";
import {
  allyInChampionAura,
  championAllyResistance,
  championAuraFeet,
  isEncumbered,
  allyResistanceEffectSource,
  readTextResistance,
  readAegisRider,
  readGlimpseNumbers,
  runAegisRider,
} from "./npc-reactions-ally.mjs"; // #962, #1887
import { isMagicalSave, saveBonusOutcome } from "./character-reaction-feats.mjs";
import { runStrideStrikeReaction, seedMapCarry, consumeMapCarry, writeMapCarry } from "./npc-opportune-dodge.mjs"; // #1898
import { saveReactionApplies, runSaveReaction, saveTraits, isHarmfulCondition } from "./npc-reactions-saves.mjs";
import { findCombatantForSpeaker, findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import { interceptAiCastSpell, collectSpellCastReactionOptions, NO_INTERCEPTION } from "./spell-intercept.mjs"; // #1021
import { castRank } from "./npc-reactions-spells.mjs"; // #1021
import {
  playerReactionOwners,
  createPromptRegistry,
  canAnswerReactionPrompt,
  reactionPromptHtml,
  playerReactionTimeoutMs,
} from "./player-reactions.mjs"; // #1386
import {
  executeSoulFeast,
  executeResponsiveRecovery,
  executePreservePrey,
  executeReawaken,
  executeMaterialLeap,
  executeScuttleAway,
  reawakenEligible,
  dueReawakens,
} from "./npc-reactions-other-death.mjs";
import {
  strikeAvailable,
  chariotFlagState,
  applyChariotDestroyed,
  rebuildChariot,
  chariotState,
  detectChariotDamage,
  stashHpBefore,
  noteCriticalDamage,
  clearCriticalHint,
  awaitChariotTransition,
  loadOstoviteTables,
  cachedOstoviteTables,
  messageTargets,
  CRITICAL_HINT_TTL_MS,
  scuttleCandidates,
  scoreScuttleCell,
  pickScuttleCell,
} from "./ostovite-chariot.mjs";
import {
  stakePickEntry,
  breaksStakePick,
  isPickBrokenItem,
  isPickBroken,
  applyStakePickBreak,
  clearStakePickBreak,
  loadStakePickTable,
  cachedStakePickTable,
  STAKE_PICK_EFFECT_FLAG,
} from "./vool-stake-pick.mjs";
import {
  cachedGoDarkRevealTable,
  loadGoDarkRevealTable,
  goDarkRevealEntry,
  revealsGoDark,
  revealGoDark,
  shouldClearReveal,
  clearGoDarkReveal,
  GO_DARK_REVEAL_FLAG,
  GO_DARK_TOGGLE,
} from "./go-dark-reveal.mjs"; // #1394
import {
  resolveAmbushReactions,
  applyInitiativeReactions,
  applyPreInitiativeActions, // #2051
  ANCHORITE_FLAG, // #2051
  grantAnchoriteQuickened,
  findStealthInitiativeNpcs,
  HOWL_DC,
  HOWL_IMMUNITY_FLAG,
} from "./npc-ambush.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";
import { pickUnarmedStrike, isUnarmedMeleeStrike, buildCombinedDamageRoll, wouldDefeatTarget } from "./flurry-of-blows-logic.mjs"; // #1718
import { resolveStunningBlows, totalHitPoints } from "./stunning-blows.mjs"; // #1751
import { executeThreeRangedStrikes, threeRangedStrikesOffered } from "./combat-three-ranged-strikes.mjs"; // #1754
import { glideEntries, executeGlide, glideFallAtEndOfTurn } from "./combat-glide.mjs"; // #2316
import { pistolMoveEntries, descriptorForCandidate, pistolStrafe } from "./rocketing-strafe-pistol.mjs"; // #2317
import { initNpcFirearms } from "./stat-block-firearm.mjs"; // #2744
import { executeShotFeat } from "./gunslinger-shot-feats.mjs"; // #2285
import { executePenetratingFire } from "./penetrating-fire.mjs"; // #2283
import { executePairedShots } from "./paired-shots.mjs"; // #2276
import { executeBlastTackle, executeSiegebreaker } from "./siegebreaker.mjs"; // #2284
import { executeCalledShot } from "./called-shot.mjs"; // #2281
import { executeTrickShot, trickShotObjectsOf } from "./trick-shot.mjs"; // #2251
import { executeOstentatiousReload } from "./ostentatious-reload.mjs"; // #2277
import { RELOAD_COMPOSITION_KINDS, executeReloadCompositionFeat } from "./reload-composition-feats.mjs"; // #3164
import { RECHARGE_FEAT_KINDS, applySwordLightEmanation, executeRechargeFeat, spellCrashVictims } from "./spellstrike-recharge-feats.mjs"; // #3165
import { battleFormOfferFor, executeBattleFormSpell } from "./battle-form-spells.mjs"; // #3958
import { loadSmokeTable } from "./smoke-cone.mjs"; // #2418
import { recordSmoke, runSmokeBlast, runSmokeTurnEnd } from "./smoke-cone-execute.mjs"; // #2418
import { wallOfFireEntries, executeWallOfFire, runWallTurnStart } from "./wall-of-fire-execute.mjs"; // #1991
import { diabolicImpalementEntries, executeDiabolicImpalement, applyImpaleTurnEnd, DIABOLIC_IMPALEMENT_FAMILY } from "./diabolic-impalement.mjs"; // #2213
import { finishHoardDive } from "./treasure-dive.mjs"; // #2217
import { executePickUpDroppedWeapon, pickUpEntries } from "./dropped-weapon.mjs"; // #2277
import { installInstantBackup } from "./instant-backup.mjs"; // #2290
import { applyAllyAssistReactions, installAllyReactions, preAttackAssist, recordFakeOutDamage } from "./gunslinger-ally-reactions.mjs"; // #2288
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
import { endedByEntries, executeEndedBy, executeInteract, ENDED_BY_FAMILY } from "./npc-ended-by-execute.mjs"; // #2382
import { postInteractCard } from "./ended-by-gm-card.mjs"; // #2382
import { ongoingEntries, executeOngoing, ONGOING_FAMILY } from "./npc-ongoing-execute.mjs"; // #2381
import { loadAreaDegreeTable, areaDegreeEntryFor, getAreaDegreeTable, AREA_DEGREE_FAMILY } from "./npc-area-degree.mjs"; // #2846
import { areaDegreeEntries, executeAreaDegree } from "./npc-area-degree-execute.mjs"; // #2846
import { loadBasicBurstTable, basicBurstEntryFor, getBasicBurstTable, BASIC_BURST_FAMILY } from "./npc-basic-burst.mjs"; // #3481
import { basicBurstEntries, executeBasicBurst } from "./npc-basic-burst-execute.mjs"; // #3481
import { changeCharactersEntries, executeChangeCharacters, secondActAtTurnStart, CHANGE_CHARACTERS_FAMILY } from "./change-characters.mjs"; // #2130
import { isChangeCharactersItem } from "./change-characters-logic.mjs"; // #2130
import { loadBlindheimTable, blindheimEntryFor, getBlindheimTable, blindheimEntries, executeBlindheimLight, BLINDHEIM_FAMILY } from "./blindheim-light.mjs"; // #2271
import { unableToChoose, chooseEnemyOutcomeByPolicy, ironCommandDice, ironCommandExtraSpiritDamage } from "./enemy-choice.mjs"; // #1030
import { scheduleConditionRemoval } from "./condition-timers.mjs"; // #1030
import { runAuraEndTurnSaves, loadAuraSaveTable } from "./npc-aura-save.mjs"; // #2145
import { classifyTinkerTarget, applyLevelGate, chooseTinkerDamageType, degreeName, TINKER_FLAG } from "./npc-check-heal.mjs"; // #1176
import { dropTroopImmune, segmentLabel, damageActorOf, createOnEachSegment, createOnEachSegmentDetailed, createCopiesOnEachSegment, deleteOnEachSegment, snapshotSegmentCopies, mirrorOfTimedSelfState } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { spendReactionFor, stampedEffectSource } from "./extra-reaction.mjs"; // #3609: Create Opening's extra reaction and the effect stamps
import { damageAmountsOf } from "./triggering-damage-type.mjs"; // #3336
import { grantStrikeBuffExtraAction } from "./restricted-quickened-merge.mjs"; // #3972
import { troopPresent, selfConditionSlugs, carriedCondition, troopConditionValueOf } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { tumbleThroughDeps } from "./tumble-through.mjs"; // #3610
import {
  DETECTION,
  applySeekOutcome,
  avoidingNoticeActorIds,
  canTargetState,
  hostileAwareness,
  initialDetection,
  stateFor,
  afterAttack,
  uniformCondition,
  effectiveDetection, // #1424
} from "./stealth-detection.mjs";
import {
  MODULE_ID,
  partyActorIds,
  isAgentEligible,
  finishing,
  DISPLAY_CONDITIONS,
  stealthDefaults,
  findSneakers,
  ambushEscape,
  endUnawareTurn,
  STEALTH_BREAK_TYPES,
  unpauseIfGmLessRun,
  defaultIsActiveGm,
  moveLootToParty,
  resolvingCombatIds,
  stakePickTable,
  gmNote,
  goDarkGM,
  goDarkInvisibleGone,
  REBUILD_ACTION,
  REBUILD_SECONDS,
  chariotRebuildAvailable,
  rebuildText,
  confirmChariotRebuild,
  postPublicChat,
  AUTO_PLAY_DELAY_MS,
  ACTION_PACE_DELAY_MS,
  AGENT_TIMEOUT_MS,
  CANDIDATES_TIMEOUT_MS,
  agentFallbackReasons,
  AGENT_FALLBACK_REASONS_MAX,
  agentTurnKey,
  candidateStageInfos,
  CANDIDATE_FAILURE_FLAG,
  CANDIDATE_FAILURE_DEFAULT_THRESHOLD,
  escapeChatHtml,
  AGENT_PHASES,
  AGENT_PHASE_MAX,
  agentPhases,
  agentTimerGenerations,
  isTimeoutError,
  isDyingDefeatedCharacter,
  isDownedCharacter,
  combatantAllies,
  footprintGapSquares,
  REACH_EPSILON,
  isSpellInScope,
  spellRangeSquares,
  isDualNatureTieredSpellInScope,
  dualNatureHarmfulTrait,
  isTargetCountSpellInScope,
  isAutoHitAreaSpellInScope,
  resolveAutoHitAreaTiers,
  minimumVariableCost,
  isAreaSpellInScope,
  isTierScalingAreaSpellInScope,
  isAttackSpellInScope,
  isDebuffSpellInScope,
  isChainSpellInScope,
  isBreathWeaponInScope,
  actionItemSlug,
  isMultiStrikeBundleInScope,
  matchMultiStrikeActionSlug,
  actorActionItems,
  isReactiveStrikeInScope,
  glanceBlocked,
  INVOKING_REACTION_KINDS,
  hpBeforeUpdate,
  actorKey,
  crumbleEmitted,
  damagedEmitted,
  damagerMessagesUsed,
  positionCentre,
  ownAuraRadiusFeet,
  proximityEndTurnOffered,
  lastTurnCombatantId,
  initiativeIndexOf,
  playerReactionRegistry,
  promptEffectText,
  enemyChoiceSnapshot,
  reactionLabelFor,
  reactionDecisionNote,
  postReactionChat,
  itemHasRollOptionModifier,
  isStrikeAttackContext,
  OTHER_TRIGGERED_KINDS,
  noRangePenaltyOffset,
  grabEscapeDc,
  escapeCardsHandled,
  degreeOneWorse,
  BASIC_SAVE_MULTIPLIER,
  hasTrait,
  postSelfReactionChat,
  FREEABLE_CONDITION_SLUGS,
  actorHasAnyConditionOf,
  CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID,
  mentalDamageProfile,
  IMMOBILIZING_CONDITION_SLUGS,
  grabLimbOf,
  damageRollTypes,
  findAttackMessageForDamage,
  attackReactionsInFlight,
  isGmLessCombat,
  soulI18n,
  soulEsc,
  SOUL_RESULT_KEYS,
  soulConfirmationRecord,
  expandMovementPath,
  tokenCenter,
  MELEE_MANEUVER_SLUGS,
  hasFreeHandOrManeuverWeapon,
  actorFeatSlugs,
  sizeOkForManeuver,
  DEMORALIZE_BLOCKING_IMMUNITIES,
  holdsAnItem,
  SELF_EFFECT_VOCABULARY_CAP,
  isUnsafeSelfEffect,
  isUnsafeSelfEffectForNpc,
  FREQUENCY_PER_LABELS,
  FEAT_EXCLUDED_TRAITS,
  FEAT_TURN_GATING_TRAITS,
  featActionCost,
  hasUnresolvedChoiceSet,
  actorAlreadyHasEffectFrom,
  findActiveStanceEffectId,
  actorHasCondition,
  localizeKey,
  actorIsRaging,
  weaponIsRanged,
  heldItemsOf,
  requirementNeedsOpponents,
  itemNameIncludes,
  eventsOfCtx,
  castSpellOf,
  walkedFeet,
  grantedConditionSlugs,
  ALLY_BUFF_FAMILIES,
  actorTraitSet,
  ALLY_HEAL_CAP,
  strikeReachFeet,
  npcMeleeReachFeet,
  HEAR_COMMAND_FAMILIES,
  CHECK_HEAL_CAP,
  auraCenterOf,
  rankAreaHealEntries,
  hpMissing,
  plural,
  isFoeCorpse,
  DYING_TARGET_CAP,
  actorLevelOf,
  conditionValue,
  EIGHT_DIRECTIONS,
  PUPPETEER_CAP,
  placedAt,
  isUndeadActor,
  corpseArmorClass,
  INFUSED_FLAG,
  INFUSED_BY_FLAG,
  indefiniteArticle,
  summonSlug,
  mountBaseChoice,
  TARGETED_SELF_EFFECT_VOCABULARY_CAP,
  actorHasFeatSlug,
  formBlocksStrikeSlug,
  strikeUsable,
  spendFirearmRound,
  TARGETED_ACTION_VOCABULARY_CAP,
  finisherRollOption,
  kineticImpulseRequirementsHold,
  historyStateFields,
  spellshapeCastOptions,
  SPELLSTRIKE_ACTIONS,
  SPELLSTRIKE_VOCABULARY_CAP,
  WHIRLWIND_TARGET_CAP,
  SPLIT_ASSIGNMENT_CAP,
  CASCADING_RAY_RANGE_FEET,
  spellstrikeSpellChoices,
  spellCastsLeft,
  spontaneousSlotPool,
  computeReloadVocabularyEntries,
  GUNSLINGER_VOCABULARY_CAP,
  headshotTargetOk,
  hasHeadshotFeat,
  GUNSLINGER_OWN_REQUIREMENT,
  trainedInDeception,
  pistolTwirlWeapon,
  misfireStrikeFor,
  reloadsWithOneInteract,
  mythicSpendSummary,
  sequenceStrikeDescriptor,
  isMeleeStrikeAction,
  isMeleeWeaponStrike,
  COMPOSITE_FEAT_SLUGS,
  MELEE_REACH_SQUARES,
  tokenCell,
  sceneBounds,
  sceneWallBlockedEdges,
  cellOccupied,
  posturePath,
  reportStrikeOutOfReach,
  rawPosition,
  pathCost,
  balanceOffGuard,
  postMoveDisruptedNote,
  forcedStepBlocked,
  deathReactionsHandled,
  deathReactionsInFlight,
  nextTurnStartOf,
  otherDeathHandled,
  sameSideAs,
  findPreparedHeal,
  SCUTTLE_HAZARD_KINDS,
  LEAP_BLOCKING_CONDITIONS,
  announceScuttle,
  beginDamageBy,
  SAVE_SLUGS,
  SAVE_OUTCOME_LABELS,
  handledSaveMessages,
  COVER_EFFECT_UUID,
  COVER_EFFECT_SLUG,
  footprintCells,
  AREA_ORIGIN_TOKEN_ID,
  AREA_SHAPES,
  isCell,
  stealthCoverClause,
  strikeSoundContext,
  drawHitCardMultiplier,
  SWALLOWS_FLAG,
  markedAudience,
  terrainKindsAround,
  swallowDamageFormula,
  FIRE_SELF_FAMILIES,
  namesOf,
  SWALLOW_OFF_GUARD_FLAG,
  ruptureMessagesUsed,
  damageOfMessage,
  SWALLOW_CUT_ACTION,
  CARRY_MODE_OF,
  ensureCarryTable,
  shieldWallEntry,
  impaleActionEntry,
  ensureImpaleTable,
  FLY_ELEVATION_FT,
  stepsBeforeForbidden,
  NPC_MOVE_MODES,
  NPC_MOVE_MODE_LABEL,
  positionAt,
  strideStrikeLimbs,
  timedMoveLookup,
  teleportPlaceGate,
  computeChargeDistance,
  strikeDamageType,
  resolveChargeRider,
  TOW_IMMOBILE_CONDITIONS,
  resolveCombatantName,
  NPC_STRIKE_HIT_TEXT,
  strikeRecordsOf,
  grabLimbMatches,
  byHpThenId,
  npcNetItem,
  actorSizeOf,
  isAirborne,
  fireStrikeDescriptor,
  circumstanceModifier,
  itemModifier, // #3164
  statusModifier,
  strikeTone,
  SAVE_OUTCOME_TEXT,
  damageCardAttacker,
  woundCardsHandled,
  explicitModifier,
  actorHasAnyTrait,
  actorHpPool,
  NPC_STRIKE_MULTI_TARGET,
  dispelLine,
  markedToggleLabel,
  carryBypass,
  MANEUVER_CHECK_TIMEOUT_MS,
  maneuverRiderExpired,
  curseCardDeps,
  promptCurseCounteract,
  refreshCurseTokenFilter,
  resolveBreathSubject,
  isActiveGmClient,
  combatantById,
  findCombatantByTokenId,
  tokenIdFromUuid,
  whileConditionEnded,
  remainingTimeLabel,
  dropHeldItem,
  MANEUVER_RIDER_FEAT_NAMES,
  itemHasTrait,
  actorHasPanache,
  findFeatItem,
  timedEntryByKey,
  systemFlagScope,
  timedEffectSource,
  timedLockedOut,
  timedCombatOf,
  isMoveActionCandidate,
  applyNpcSelfHeal,
  writeLargerTempHp,
  rollSkillAgainstDc,
  nameOfCombatantId,
  degreeVsDc,
  SOUL_DRAINED_FLAG,
  SOUL_RETURN_FEET,
  SOUL_RETURN_SECONDS,
  DYING_DEATH_VALUE,
  DOOMED_MAX,
  ordinal,
  SOUL_RETURN_DONE_FLAG,
  SOUL_TRAPPED_FLAG,
  clearBrainHeld,
  postNpcSelfUsage,
  grabbedLivingTarget,
  ownStateHealBlocked,
  VOLCANIC_PURGE_KEY,
  CHECK_DEGREE_WORDS,
  rollPersistentRecovery,
  escHtml,
  summonsOfItem,
  summonerIsGone,
  sweepOrphanedGrantedConditions,
  TARGETED_ATTACK_TEXT,
  hitPointsOf,
  spendTargetedFeatUse,
  removeMythicExtraDiceEffect,
  npcPenaltyEffectDuration,
  otherVisibleTokenFootprints,
  spellDamageTypes,
  SPELLSTRIKE_HIT,
  MAGUS_ANALYSIS_SLUG,
  MAGUS_ANALYSIS_IMMUNITY_SECONDS,
  CASCADING_RAY_ENERGY,
  spellstrikeRayRank,
  rechargeSpellstrikeFromConflux,
  spendBlackPowder,
  damagePartsFromFormula,
  HIT_TONES,
  NPC_ABILITY_SAVE_TIMEOUT_MS,
  DEGREE_OUTCOMES,
  describeAlternativeRoll,
  statisticModifier,
  endOfTargetsNextTurn,
  startOfTargetsNextTurn,
  abilityRequiresHold,
  roundUseKey,
  planRaise,
  rollDiceTotal,
  escalatedDegree,
  sustainedAlive,
  sustainTagMatches,
  sustainPrevPositions,
  extendSustainedMark,
  compulsionReported,
  whisperGmContent,
  SOUL_CONFIRMATION_ANSWERS,
} from "./combat-primitives.mjs"; // #2388
import {
  livePlayerReactionOwners,
  isAiSource,
  isExcludedFromAutoPlay,
  combatantTokens,
  ambushChatDeps,
  clearDetection,
  clearForceDecorations,
  refreshDisplayCondition,
  isHostileSpellCard,
  toggleAgentControlled,
  getCombatForRoom,
  isModuleCombat,
  combatSideStatus,
  coverItemTokensForCombat,
  archiveCombatAiLog,
  maybeBreakStakePick,
  maybeRevealGoDark,
  goDarkFlag,
  clearGoDarkRevealsAtCombatEnd,
  handleStakePickEffectDeleted,
  REBUILD_SELECTOR,
  runChariotRebuild,
  actionPaceDelayMs,
  noteAgentFallbackReason,
  clearAgentFallbackReason,
  takeAgentFallbackReason,
  noteCandidateStageInfo,
  takeCandidateStageInfo,
  readCandidateFailureThreshold,
  noteAgentPhase,
  takeAgentPhase,
  isLatestAgentTimer,
  isBurrowedCombatant,
  combatantOpponents,
  lightFlatCheckMisses,
  chebyshevSquares,
  pf2eDistanceFeet,
  nearestHazardousRegionPoint,
  actionReachSquares,
  isVariableCostSpellInScope,
  minimumTierRangeSquares,
  resolveAreaSpellTiers,
  isHealSpellInScope,
  healSpellCost,
  isBuffSpellInScope,
  getAbilityRecharge,
  setAbilityRecharge,
  getReactionUsed,
  markReactionUsed,
  rememberHpBeforeUpdate,
  crumbleAlreadyEmitted,
  damagedAlreadyEmitted,
  thrownStrikeFor,
  clearProximityEndTurnOffered,
  reactionDecisionRequester,
  answerPlayerReactionPrompt,
  cancelPlayerReactionPrompts,
  cancelPlayerReactionPromptsForReactor,
  closePromptCard,
  requestEnemyChoiceCard,
  attackReactionContext,
  applyRevealingLight,
  applyIronCommandExtraDamage,
  grabHolding,
  applyDamageWithAllyResistanceInner,
  safeFindAttackMessage,
  findPendingReactionId,
  updatePendingReaction,
  updatePendingReactionMap,
  expireSoulConfirmsForCombat,
  computeConePlacements,
  computeAreaPlacements,
  currentStoredAgentTurnState,
  computeManeuverAttackerProfile,
  getDemoralizeImmunityUntil,
  setDemoralizeImmunityUntil,
  immuneToDemoralize,
  __test__castSpellOf,
  __test__isUnsafeSelfEffectForNpc,
  selfEffectFrequencyLabel,
  featGatingTraits,
  noteMissingMarker,
  ownStateHeldItems,
  underFearEffect,
  withKillFacts,
  hasAbilityImmunity,
  actorIsSilenced,
  eligibleCorpsesFor,
  soulSetting,
  clearInfusion,
  hazardousRegionAt,
  untriggeredTrapNamesAt,
  mistMarkerOf,
  freeFromMist,
  runeMarkerOf,
  freeFromRuneHold,
  resolveRuneContext,
  RUNE_SOCKET,
  runeTokenView,
  hasStratagemStrike,
  hasAnyReadyStrike,
  targetedStrikeActionAllowed,
  executeReload,
  rememberHeadshotDamage,
  gunslingerBaseHolds,
  elementalTransformationNow,
  targetedActionUsable,
  senseTraitAgainst,
  targetEffectMarkedTokens,
  readyMeleeStrikeActions,
  seedRestrictedExtraActions,
  snapTokenToGrid,
  hasLineOfSight,
  reportMoveOverlap,
  walkPath,
  fallbackLanding,
  walkStepsOnTerrainBare,
  deathHandledRounds,
  executeSelfDestructSetup,
  executeSustainingSteel,
  summarizeSaveRoll,
  recordAdjustedSaveMessage,
  applyDuePendingReawakens,
  freeDeathCancelOffer,
  pendingBlastsOf,
  livingCoverTokens,
  existingCoverLevel,
  areaOriginFor,
  drawCriticalCardForStrike,
  readSwallows,
  debilitationCtx,
  clearSwallowOffGuard,
  handleStolenItemsOnDefeat,
  SWALLOW_CUT_SELECTOR,
  confirmSwallowCut,
  carryPlanFor,
  shieldWallDescriptor,
  impaleActionDescriptor,
  moveElevationFor,
  forbiddenCellChecker,
  straightLineWalk,
  moverSpeedsOf,
  isPartyMarkedAi, // #3256
  sceneInMoonlight,
  npcMoveGmNote,
  rollStrikeDamageOverride,
  applyPounceHidden,
  expireImpalingGrabs,
  getTurnStrikeLog,
  netsHurled,
  recordNetHurled,
  strikeDescriptorFor,
  applyBestiaryEffect,
  strikeResultText,
  handleSurgicalWoundActorUpdate,
  handleDamageRollForWound,
  setStrikeToggle,
  runOnDamageRedirect,
  planDispelCast,
  defaultMarkedToggleGmNote,
  runManeuverCheck,
  recordManeuverRiderExpiry,
  sweepExpiredManeuverRiders,
  attackedOrCastThisTurn,
  curseGmDeps,
  installAirActions,
  makeSubmergedDeps,
  runSpellOutcomeMessage,
  runBreathMessage,
  whisperAntagonize,
  handleFrightenedRemovedForAntagonize,
  handleGrabConditionRemovedForGrabState,
  clearAntagonizeForCombat,
  getNpcAbilityImmunityUntil,
  getNpcAbilityTurnImmunity,
  mirrorImmunityFromCombat,
  recordNpcAbilityExpiry,
  removeTrackedCondition,
  npcAbilityConditionExpired,
  dropAllHeldItems,
  findManeuverWeapon,
  agentSelfEffectSource,
  timedStateOf,
  timedItemFor,
  cannotActNow,
  reduceTimedConditions,
  applyTimedDrawback,
  landAfterTimedFlight,
  timedSwirlOf,
  escalationSkipped,
  applyNpcInhabit,
  applyNpcExtractBones,
  tinkerFallbackEffectSource,
  applyStakePickRepair,
  applyNpcSecureBrain,
  raiseDoomed,
  announceAndWhisper,
  restoreDrainedSoul,
  applyNpcFungalPossession,
  applyNpcVolcanicPurge,
  purgeEntryFor,
  dropVolcanicPurge,
  handlePersistentFireEnded,
  createNpcMarkEffect,
  rollSkillTotal,
  recoverFromPersistent,
  handleMemoryMarkerDeleted,
  handleStealKnowledgePartnerDeleted,
  dismountRidersOf,
  announceSummon,
  removeMarksTargeting,
  createMythicExtraDiceEffect,
  targetEffectDuration,
  sequenceApproximateDeps,
  placeReturningToken,
  executeSpellshapeFeat,
  executeMythicSpendFeat,
  doubleSpellstrikePairNow,
  runRecallKnowledge,
  reloadOneInteract,
  applyMisfire,
  finalShotAftermathSource,
  tagConditionSource,
  applyTimedPenalty,
  claimRaisedCondition,
  resolveItemDestruction,
  buildSustainingEntry,
  rememberTokenPosition,
  markSustainedSourceMoved,
  sustainHasEffect,
  dismissDepsFor,
  clearSustainingForCombat,
  appendAgentActionRecord,
  renderAgentTurnCard,
  agentDisplayName,
  decisionDetailFields,
} from "./combat-leaves.mjs"; // #2388
import {
  isReactionActor,
  createCombat,
  useReadTheCardsAtInitiative,
  warningHootAtInitiative,
  stealthAwarenessFor,
  revealSneakerAfterAttack,
  findModuleCombatForActor,
  handleOstoviteActorPreUpdate,
  handleManualStakePickBreak,
  handleManualGoDarkReveal,
  handleGoDarkRevealTokenMoved,
  handleGoDarkRevealInvisibleEnded,
  handleGoDarkRevealGoDarkToggled,
  handleChariotRebuildHud,
  locateChariotCombat,
  noteCandidateFailureRun,
  strikeInReach,
  reachCastOutOfRange,
  healSpellRangeSquares,
  isAbilityRecharged,
  strikeReactionAt,
  collectEscapeMoveOptions,
  damageSourceIsHostile,
  locateCombatantForActor,
  takeDamagerOf,
  collectDarknessCounteractOptions,
  enteredAura,
  requestPlayerReactionDecision,
  chooseEnemyOutcome,
  executeOverwhelmingLight,
  executeShieldBlock,
  applyDamageWithAllyResistance,
  postReactionConfirmCard,
  handleAttackForRetaliationInner,
  readPendingSoul,
  choiceSelfEffectEntries,
  actorIsAiControlled,
  heldCreaturesOf,
  recordCreatureEvent,
  allyMatchesBuffFilter,
  rankSingleAllies,
  resolveAllyHealTargets,
  standingOpponents,
  checkHealPool,
  resolveAreaHealRecipients,
  eligibleBrainCorpses,
  resolveDyingTargets,
  soulModeNow,
  soulTimeoutNow,
  readInfusedCorpse,
  eligibleFontCorpses,
  mountSpotContext,
  isHazardCellFor,
  mistDeps,
  runeRemovalDeps,
  executeEntanglingRuneCandidate,
  unarmedStrikeActionFor,
  targetedStrikeActionFor,
  computeSpellshapeEntries,
  computeElementalTransformationEntries,
  sequenceWeaponMatches,
  twinFeintStrikePair,
  lungeStrikeFor,
  getAgentTurnState,
  setAgentTurnState,
  hostileFootprints,
  reportPreMoveOverlap,
  strideEndsCloser,
  persistDeathHandled,
  collectOtherDeathReactionOptions,
  spendSaveReactionEconomy,
  commitUnveilSecretReveal,
  postSaveReactionConfirmCard,
  collectConditionReactionOptions,
  postConditionConfirmCard,
  runFreeDeathCancels,
  hasPendingBlasts,
  removePendingBlast,
  activeCoverCells,
  livingCoverFootprints,
  saveAreaFor,
  swallowRecordOf,
  chooseOneEntries,
  weaponRiderEntry,
  grabSaveVocabularyEntry,
  drainVocabularyEntry,
  markedAllyFacts,
  checkAbilityEntry,
  markedTargetEntry,
  readGateFacts,
  castWithAbilityEntry,
  gatedSelfEntry,
  nearbyCreatureEntry,
  fungalPossessionEntry,
  eventHistoryEntry,
  writeSwallows,
  swallowTargetScope,
  followSwallowed,
  carriedNameFor,
  fireMoveDescriptor,
  carryCappedBudget,
  beginCarryOrRelease,
  trimStepsToFoeFreeEnd,
  buildMoverCellCost,
  forbiddenSpotAccept,
  setMoverElevation,
  npcMoveStrikeActions,
  npcMoveStrikeFrom,
  trampleParties,
  applyTeleportExtras,
  attackedThisTurnIds,
  appendTurnStrikeLog,
  readyNpcStrikes,
  inStrikeReach,
  tokensAdjacent,
  creaturesInEmanation,
  creaturesInShapeAt,
  createLinkedEffectOnSelf,
  withMarkedToggle,
  decayFrightenedAtEndOfTurn,
  bindCurseSuppressCard,
  installSubmergedRegions,
  recordAntagonizeFloor,
  removeAntagonizeEntries,
  setNpcAbilityImmunityUntil,
  setNpcAbilityTurnImmunity,
  isNpcAbilityTurnImmune,
  sweepExpiredNpcAbilityConditions,
  settleNpcAbilityConditionsAtCombatEnd,
  computeManeuverMapModifier,
  executeSelfEffectFeat,
  applyNpcSelfEffect,
  timedEffectsOf,
  escalateTimedSelfState,
  settleTimedSelfState,
  applyNpcCorpseTempHp,
  isOpponentTarget,
  returnDrainedSouls,
  clearInfusedCorpses,
  consumeVolcanicPurge,
  applyNpcWeaponRider,
  haloBoard,
  adjacentRecordedEffects,
  applyConjuredObjects,
  endMarksOnCombatantGone,
  executeTargetEffectFeat,
  removedFromPlayDeps,
  coordinatedChargeTriggered,
  executeKineticAuraFeat,
  executeElementalTransformationFeat,
  applyNpcAbilityCondition,
  endSustainedConditions,
  sustainTargetInArea,
  sustainAlliesInView,
  gmSustainedDeps,
  withCompulsion,
  withForcedStrike,
  recordAgentAction,
  recordMythicEvent,
} from "./combat-leaves-2.mjs"; // #2388
import {
  isUnawareHostile,
  seekableSneakerIds,
  handleStealthBreakMessage,
  stageCombatForEncounterId,
  detectableOpponents,
  computeReadyNpcAbilities,
  findReactiveStrikeOpportunities,
  collectStrikeReactionOptions,
  collectProximityReactionOptions,
  collectBurrowOptions,
  collectDamagedOptions,
  resolveReactions,
  collectAllyAcBonusOptions,
  collectOtherTriggeredOptions,
  isStrikeOrImpulseAttackMessage, // #3011
  collectActionInReachSkillOptions,
  collectEscapeCritFailOptions,
  executeCrumble,
  collectChampionOptions,
  collectGrabReactorOptions,
  applyDamageWithProtection,
  handleAttackForRetaliation,
  turnHasPendingConfirm,
  excludeSoulPair,
  recordSoulDeclined,
  npcSelfRequirementHolds,
  grabbedCountOf,
  runCreatureEventsTurnChange,
  resolveAllyBuffTargets,
  rankCommandChoices,
  resolveHearCommandTargets,
  resolveCheckHealTargets,
  areaHealEntries,
  brainEntries,
  soulPolicyFor,
  resolvePuppeteerSubjects,
  burstCounts,
  mountSummonReadiness,
  webDeps,
  runeDeps,
  runeInteractDeps,
  sequenceVocabularyEntries,
  computeCompositeVocabularyEntries,
  featureContextFor,
  movementBlockedEdges,
  otherCombatantFootprints,
  walkStepsOnTerrain,
  pickDyingStrike,
  executeFerocity,
  walkLeapMove,
  executeDivineWeapon,
  collectSaveReactionOptions,
  executeSaveReaction,
  executeConditionReaction,
  coverInputFor,
  swallowCandidate,
  nearbyCandidate,
  drainCandidates,
  grabSaveCandidates,
  gatedSelfCandidate,
  withSwallowOffGuard,
  swallowEscapeCandidates,
  heldStrikeEntry,
  blockingTerrainKind,
  strideStrikeActions,
  clearPounceDeferral,
  towCreature,
  npcStrikeActions,
  npcStrikeActionsMany,
  originalFootprintFree,
  clearAntagonizeOnHostileAction,
  handleDemoralizeForAntagonize,
  sweepAntagonizeFloors,
  timedSelfStateCandidates,
  swirlTimedSelfState,
  vanishOnDefeat,
  endTimedSelfState,
  handleTimedSelfStateEffectDeleted,
  endTimedSelfStatesOnDefeat,
  endTimedSelfStatesAtCombatEnd,
  sweepExpiredTimedSelfStates,
  endMoveActionStates,
  applyNpcAllyHeal,
  applyNpcCollectBrain,
  applyNpcInfuseCorpse,
  applyNpcGatedSelf,
  cleanupAgentSelfEffectsPass,
  handleRemovedFromPlayMarkerDeleted,
  endSustainedOnTarget,
  withSustainCandidates,
  sweepSustainedEffects,
  forcedMoveDepsFor, // #3671
} from "./combat-leaves-3.mjs"; // #2388
import {
  finishPendingInitiative,
  forceStartPendingInitiative,
  applyDetection,
  performSeek,
  combatantTargets,
  resolveOpponentForTurn,
  surfaceBurrowed,
  askCoverFireDuck,
  collectDefensiveReactionOptions,
  executeAcBonusReaction,
  applyTargetedByAttackReactions,
  tossFreeCells,
  collectAllyProtectionOptions,
  collectAllyGrabOptions,
  collectFastSwallowOptions,
  handleAttackRollForReactions,
  soulStaleReason,
  __test__npcSelfRequirementHolds,
  __test__applyTargetedByAttackReactions,
  __test__otherCombatantFootprints,
  __test__movementBlockedEdges,
  computeSelfEffectVocabularyEntries,
  dyingEntries,
  puppeteerEntries,
  repastEntries,
  fontEntries,
  areaMoveDeps,
  computeAreaMoveEntries,
  bindRuneCardButton,
  computeNpcSummonEntries,
  computeTargetedSelfEffectVocabularyEntries,
  computeGunslingerVocabularyEntries,
  computeSpellstrikeVocabularyEntries,
  nearestOpponent,
  planStrideToward,
  pushTokenAway,
  pushTokenAwayWithSteps,
  planPushDestination,
  pullTokenToward,
  pullTokenTowardWithSteps,
  moveTokenBy,
  pushTokenStraight,
  planStraightPushDestination,
  orbitTokenAround,
  collectDeathReactionOptions,
  planScuttleMove,
  planLeapMove,
  executeFrenzy,
  commitSaveRerollReaction,
  commitSaveAdjustmentReaction,
  answerConditionReaction,
  stealthCoverBonus,
  computeNpcAbilityVocabulary,
  eventHistoryCandidate,
  chooseOneCandidate,
  riderCandidate,
  markedTargetCandidates,
  checkAbilityCandidates,
  castAbilityHost,
  possessionCandidate,
  fireAreaCandidate,
  fireSelfCandidate,
  attunementState,
  switchAttunementAtInitiative,
  endSwallow,
  endSwallowsHeldBy,
  endSwallowsAtCombatEnd,
  handleSwallowCombatantGone,
  handleSwallowerTokenDeleted,
  executeSwallowEscape,
  handleSwallowRuptureActorUpdate,
  runSwallowCut,
  handleSwallowCorpseHud,
  npcMoveDescriptorFor,
  moveSaveSetOpts,
  finishCarry,
  planPostureWalk,
  planNpcMove,
  planNpcTrample,
  computeNpcMoveEntries,
  applyPushOnHit,
  towFailedSaves,
  multiStrikeVariantActions,
  planEachInReach,
  planDimensionalAmbush,
  npcStrikeOptions,
  computeNpcStrikeEntries,
  handleAntagonizeHostileMessage,
  pickTimedStrike,
  rageDeps,
  checkRageEnds,
  handleRageEffectDeleted,
  endRagesAtCombatEnd,
  endRageOnDefeat,
  applyNpcAllyEffect,
  applyNpcHearCommandQuickened,
  applyNpcCorpseStrikeTransform,
  ownStateRequirementsHold,
  ownStateOffer,
  recheckOwnStateParry,
  proseDeps,
  handleFormEffectDeleted,
  handleFormConditionCreated,
  computeNpcProseEntries,
  endProseTogglesAtCombatEnd,
  executeTargetedSelfEffectFeat,
  cleanupAgentSelfEffects,
  collectCoordinatedChargeOptions,
  spellstrikeFeatNow,
  resolveSpellstrikePick,
  executeMagusAnalysis,
  gunslingerFeatNow,
  pushReportingObstacle,
  handleAttackEndsCompulsion,
} from "./combat-leaves-4.mjs"; // #2388
import { combatantForTokenId, combatantTokenIds } from "./troop-combatants.mjs"; // #3495
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { areaEffectOptionsFor } from "./area-effect-option.mjs"; // #4005
import { sequenceStrikeFields } from "./sequence-strike-fields.mjs"; // #3163
import { registerSeam, seam } from "./combat-seams.mjs"; // #2728
import { enterModuleSaveRoll, leaveModuleSaveRoll, isModuleSaveRolling, enterModuleCondition, leaveModuleCondition, isModuleConditionApplying, getTimedStrikeSeamState, setTimedStrikeSeamState } from "./combat-state.mjs"; // #2728
// #2728: the eight seams that cut the recursive group (scripts/combat-seams.mjs). Registered first, before any load-time statement below can call one; function declarations hoist.
registerSeam("applyDefeatIfReducedToZero", applyDefeatIfReducedToZero);
registerSeam("strideByPosture", strideByPosture);
registerSeam("executeAllyProtectionBody", executeAllyProtectionBody);
registerSeam("executeAttackTriggeredReaction", executeAttackTriggeredReaction);
registerSeam("interceptSpellCasting", interceptSpellCasting);
registerSeam("armAgentTimeout", armAgentTimeout);
registerSeam("computeNpcSelfEntries", computeNpcSelfEntries);
registerSeam("executeNpcSelfCandidate", executeNpcSelfCandidate);
export {
  finishPendingInitiative,
  forceStartPendingInitiative,
  applyDetection,
  performSeek,
  surfaceBurrowed,
  askCoverFireDuck,
  collectDefensiveReactionOptions,
  executeAcBonusReaction,
  collectAllyProtectionOptions,
  collectAllyGrabOptions,
  collectFastSwallowOptions,
  handleAttackRollForReactions,
  __test__npcSelfRequirementHolds,
  __test__applyTargetedByAttackReactions,
  __test__otherCombatantFootprints,
  __test__movementBlockedEdges,
  computeSelfEffectVocabularyEntries,
  computeAreaMoveEntries,
  bindRuneCardButton,
  computeNpcSummonEntries,
  computeTargetedSelfEffectVocabularyEntries,
  computeGunslingerVocabularyEntries,
  computeSpellstrikeVocabularyEntries,
  pushTokenAway,
  planPushDestination,
  pullTokenToward,
  moveTokenBy,
  pushTokenStraight,
  planStraightPushDestination,
  orbitTokenAround,
  planLeapMove,
  commitSaveRerollReaction,
  commitSaveAdjustmentReaction,
  stealthCoverBonus,
  eventHistoryCandidate,
  chooseOneCandidate,
  riderCandidate,
  markedTargetCandidates,
  checkAbilityCandidates,
  possessionCandidate,
  switchAttunementAtInitiative,
  endSwallow,
  endSwallowsHeldBy,
  endSwallowsAtCombatEnd,
  handleSwallowCombatantGone,
  handleSwallowerTokenDeleted,
  executeSwallowEscape,
  handleSwallowRuptureActorUpdate,
  runSwallowCut,
  handleSwallowCorpseHud,
  finishCarry,
  planNpcMove,
  computeNpcMoveEntries,
  applyPushOnHit,
  computeNpcStrikeEntries,
  handleAntagonizeHostileMessage,
  checkRageEnds,
  handleRageEffectDeleted,
  endRagesAtCombatEnd,
  endRageOnDefeat,
  recheckOwnStateParry,
  handleFormEffectDeleted,
  handleFormConditionCreated,
  computeNpcProseEntries,
  endProseTogglesAtCombatEnd,
  cleanupAgentSelfEffects,
  collectCoordinatedChargeOptions,
  handleAttackEndsCompulsion,
};
export {
  handleStealthBreakMessage,
  stageCombatForEncounterId,
  computeReadyNpcAbilities,
  findReactiveStrikeOpportunities,
  collectProximityReactionOptions,
  collectBurrowOptions,
  collectDamagedOptions,
  resolveReactions,
  collectAllyAcBonusOptions,
  collectOtherTriggeredOptions,
  collectActionInReachSkillOptions,
  collectEscapeCritFailOptions,
  executeCrumble,
  collectGrabReactorOptions,
  applyDamageWithProtection,
  handleAttackForRetaliation,
  grabbedCountOf,
  runCreatureEventsTurnChange,
  resolveAllyBuffTargets,
  rankCommandChoices,
  resolveHearCommandTargets,
  resolveCheckHealTargets,
  soulPolicyFor,
  resolvePuppeteerSubjects,
  computeCompositeVocabularyEntries,
  walkLeapMove,
  collectSaveReactionOptions,
  executeConditionReaction,
  coverInputFor,
  nearbyCandidate,
  drainCandidates,
  grabSaveCandidates,
  gatedSelfCandidate,
  withSwallowOffGuard,
  swallowEscapeCandidates,
  clearPounceDeferral,
  towCreature,
  originalFootprintFree,
  clearAntagonizeOnHostileAction,
  handleDemoralizeForAntagonize,
  sweepAntagonizeFloors,
  timedSelfStateCandidates,
  swirlTimedSelfState,
  vanishOnDefeat,
  endTimedSelfState,
  handleTimedSelfStateEffectDeleted,
  endTimedSelfStatesOnDefeat,
  endTimedSelfStatesAtCombatEnd,
  sweepExpiredTimedSelfStates,
  endMoveActionStates,
  handleRemovedFromPlayMarkerDeleted,
  sweepSustainedEffects,
};
export {
  isReactionActor,
  useReadTheCardsAtInitiative,
  warningHootAtInitiative,
  handleOstoviteActorPreUpdate,
  handleManualStakePickBreak,
  handleManualGoDarkReveal,
  handleGoDarkRevealTokenMoved,
  handleGoDarkRevealInvisibleEnded,
  handleGoDarkRevealGoDarkToggled,
  handleChariotRebuildHud,
  noteCandidateFailureRun,
  collectEscapeMoveOptions,
  collectDarknessCounteractOptions,
  enteredAura,
  requestPlayerReactionDecision,
  chooseEnemyOutcome,
  executeOverwhelmingLight,
  executeShieldBlock,
  applyDamageWithAllyResistance,
  heldCreaturesOf,
  allyMatchesBuffFilter,
  resolveAllyHealTargets,
  resolveAreaHealRecipients,
  resolveDyingTargets,
  soulModeNow,
  soulTimeoutNow,
  readInfusedCorpse,
  computeSpellshapeEntries,
  computeElementalTransformationEntries,
  getAgentTurnState,
  setAgentTurnState,
  collectOtherDeathReactionOptions,
  commitUnveilSecretReveal,
  collectConditionReactionOptions,
  hasPendingBlasts,
  swallowRecordOf,
  readGateFacts,
  followSwallowed,
  beginCarryOrRelease,
  creaturesInShapeAt,
  createLinkedEffectOnSelf,
  withMarkedToggle,
  decayFrightenedAtEndOfTurn,
  bindCurseSuppressCard,
  installSubmergedRegions,
  recordAntagonizeFloor,
  setNpcAbilityImmunityUntil,
  setNpcAbilityTurnImmunity,
  sweepExpiredNpcAbilityConditions,
  settleNpcAbilityConditionsAtCombatEnd,
  returnDrainedSouls,
  clearInfusedCorpses,
  consumeVolcanicPurge,
  haloBoard,
  adjacentRecordedEffects,
  endMarksOnCombatantGone,
  coordinatedChargeTriggered,
  gmSustainedDeps,
  recordMythicEvent,
};
export {
  livePlayerReactionOwners,
  isExcludedFromAutoPlay,
  clearDetection,
  clearForceDecorations,
  refreshDisplayCondition,
  toggleAgentControlled,
  getCombatForRoom,
  isModuleCombat,
  combatSideStatus,
  archiveCombatAiLog,
  maybeBreakStakePick,
  maybeRevealGoDark,
  clearGoDarkRevealsAtCombatEnd,
  handleStakePickEffectDeleted,
  runChariotRebuild,
  noteAgentFallbackReason,
  takeAgentFallbackReason,
  noteCandidateStageInfo,
  takeCandidateStageInfo,
  noteAgentPhase,
  takeAgentPhase,
  isLatestAgentTimer,
  isBurrowedCombatant,
  combatantOpponents,
  lightFlatCheckMisses,
  chebyshevSquares,
  pf2eDistanceFeet,
  actionReachSquares,
  getReactionUsed,
  markReactionUsed,
  answerPlayerReactionPrompt,
  cancelPlayerReactionPrompts,
  cancelPlayerReactionPromptsForReactor,
  attackReactionContext,
  grabHolding,
  expireSoulConfirmsForCombat,
  computeManeuverAttackerProfile,
  getDemoralizeImmunityUntil,
  setDemoralizeImmunityUntil,
  immuneToDemoralize,
  __test__castSpellOf,
  __test__isUnsafeSelfEffectForNpc,
  executeReload,
  rememberHeadshotDamage,
  seedRestrictedExtraActions,
  hasLineOfSight,
  reportMoveOverlap,
  applyDuePendingReawakens,
  areaOriginFor,
  readSwallows,
  handleStolenItemsOnDefeat,
  impaleActionDescriptor,
  moveElevationFor,
  rollStrikeDamageOverride,
  applyPounceHidden,
  expireImpalingGrabs,
  handleSurgicalWoundActorUpdate,
  handleDamageRollForWound,
  sweepExpiredManeuverRiders,
  installAirActions,
  makeSubmergedDeps,
  runSpellOutcomeMessage,
  runBreathMessage,
  handleFrightenedRemovedForAntagonize,
  handleGrabConditionRemovedForGrabState,
  clearAntagonizeForCombat,
  getNpcAbilityImmunityUntil,
  getNpcAbilityTurnImmunity,
  recordNpcAbilityExpiry,
  raiseDoomed,
  dropVolcanicPurge,
  handlePersistentFireEnded,
  handleMemoryMarkerDeleted,
  handleStealKnowledgePartnerDeleted,
  removeMarksTargeting,
  placeReturningToken,
  applyMisfire,
  finalShotAftermathSource,
  rememberTokenPosition,
  markSustainedSourceMoved,
  clearSustainingForCombat,
  appendAgentActionRecord,
  renderAgentTurnCard,
  decisionDetailFields,
};
export {
  partyActorIds,
  isAgentEligible,
  findSneakers,
  unpauseIfGmLessRun,
  moveLootToParty,
  chariotRebuildAvailable,
  AGENT_TIMEOUT_MS,
  CANDIDATES_TIMEOUT_MS,
  combatantAllies,
  glanceBlocked,
  ownAuraRadiusFeet,
  playerReactionRegistry,
  promptEffectText,
  isStrikeAttackContext,
  grabLimbOf,
  findAttackMessageForDamage,
  attackReactionsInFlight,
  isGmLessCombat,
  sizeOkForManeuver,
  holdsAnItem,
  walkedFeet,
  auraCenterOf,
  rankAreaHealEntries,
  corpseArmorClass,
  strikeUsable,
  spendFirearmRound,
  computeReloadVocabularyEntries,
  isMeleeStrikeAction,
  COVER_EFFECT_UUID,
  strikeSoundContext,
  terrainKindsAround,
  SWALLOW_OFF_GUARD_FLAG,
  FLY_ELEVATION_FT,
  computeChargeDistance,
  resolveChargeRider,
  strikeRecordsOf,
  refreshCurseTokenFilter,
  isActiveGmClient,
  isMoveActionCandidate,
  rollSkillAgainstDc,
  clearBrainHeld,
  sweepOrphanedGrantedConditions,
  rechargeSpellstrikeFromConflux,
  damagePartsFromFormula,
  endOfTargetsNextTurn,
};

export async function startCombat(scene, flagKey, flagValue, { forces = null, loot = null, participants = null } = {}, deps = {}) {
  const created = await createCombat(scene, flagKey, flagValue, { forces, loot, ...(participants ? { participants } : {}) });
  if (!created) return null;
  const { combat, combatants, partyIds } = created;
  // #1026: Spring upon Prey / Rise Up act before ANY initiative is rolled.
  await resolveAmbushAtStart(combat, partyIds);
  // #1327: party members with a connected owning player roll their own
  // initiative; with none waiting this is exactly the original sequence.
  const { waiting, autoroll } = partitionInitiativeRollers(combatants, {
    partyIds,
    isGmLess: isGmLessRunState(getRunState(scene.id)),
    ownerOnline: deps.ownerOnline ?? defaultOwnerOnline,
  });
  if (!waiting.length) {
    await rollStealthInitiativeAndDetect(combat, combatants, { partyIds });
    await combat.startCombat();
    await grantAnchoriteQuickened(combat, ambushChatDeps());
    unpauseIfGmLessRun(scene.id);
    return combat;
  }
  if (autoroll.length) {
    await rollStealthInitiativeAndDetect(combat, autoroll, { partyIds, deferDetection: true });
  }
  await combat.setFlag(MODULE_ID, "awaitingInitiative", waiting.map((c) => c.id));
  await (deps.postPrompt ?? postInitiativePrompt)(
    combat,
    waiting,
    new Set(findSneakers(waiting, partyIds).map((c) => c.id)),
  );
  return combat;
}

export async function rollStealthInitiativeAndDetect(combat, combatants, deps = {}) {
  const d = { ...stealthDefaults, ...deps };
  const partyIds = d.partyIds ?? partyActorIds();
  // #1026: tagged Warning Howl NPCs roll Stealth initiative instead (in
  // applyInitiativeReactions); everyone else rolls exactly as before.
  const stealthNpcs = findStealthInitiativeNpcs(combatants, partyIds);
  const stealthNpcIds = new Set(stealthNpcs.map((c) => c.id));
  const allIds = combatants.filter((c) => !stealthNpcIds.has(c.id)).map((c) => c.id);
  const initiativeReactions = () =>
    applyInitiativeReactions(combat, combatants, initiativeReactionDeps(combat, d, partyIds, stealthNpcs));
  // #2051: Read the Cards is "about to roll initiative": before the first roll, in either path below.
  await applyPreInitiativeActions(combat, combatants, { partyIds, readTheCards: (c) => useReadTheCardsAtInitiative(combat, c) });

  const sneakers = findSneakers(combatants, partyIds);
  if (!sneakers.length) {
    if (allIds.length || !stealthNpcs.length) await combat.rollInitiative(allIds, { skipDialog: true });
    await initiativeReactions();
    return;
  }

  const sneakerIds = new Set(sneakers.map((c) => c.id));
  const others = allIds.filter((id) => !sneakerIds.has(id));
  if (others.length) await combat.rollInitiative(others, { skipDialog: true });

  const rolled = [];
  for (const c of sneakers) {
    const roll = await d.rollStealth(c.actor);
    rolled.push({ combatant: c, result: Number(roll?.total ?? 0) });
  }
  await combat.setMultipleInitiatives(
    rolled.map((r) => ({ id: r.combatant.id, value: r.result, statistic: "stealth" })),
  );
  await initiativeReactions();
  // #1327: a player-rolled start computes detection once, after every
  // initiative exists (finishPendingInitiative).
  if (d.deferDetection) return;
  await applyDetection(combat, combatants, rolled, d, partyIds);
}

/** #1026: runs the pre-initiative ambush reactions (Spring upon Prey / Rise
 * Up). Never throws; a stale tag or failure leaves a normal start. */
async function resolveAmbushAtStart(combat, partyIds) {
  try {
    await resolveAmbushReactions(combat, {
      partyIds,
      esc: ambushEscape,
      // The lurker/mummy Strides toward the creature it noticed (Climb/Burrow
      // movement modes are not modelled: it moves at its land speed).
      move: (c, combatant, victim) => strideByPosture(c, combatant, "approach", victim),
      chat: (content) => ChatMessage.create({ content }),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1026: ambush step failed:`, err?.message ?? err);
  }
}

/** #1903: Diplomatic Solution (the Whisper Dragon family) casts Calm on every enemy it can see within 60 feet when
 * it rolls initiative. Run from applyInitiativeReactions once every initiative exists. Wall line of sight only: the
 * detection matrix is built after this step, so concealment, darkness and invisibility are not consulted. Never throws. */
export async function castInitiativeSpell(combat, dragon, partyIds = new Set()) {
  if (!Array.from(dragon?.actor?.items ?? []).some((i) => INITIATIVE_SPELL_NAME.test(i?.name ?? ""))) return { cast: false, targets: [] };
  await loadInitiativeSpellTable();
  const found = initiativeSpellItemFor(dragon.actor);
  if (!found) return { cast: false, targets: [] };
  const { item, row } = found;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  return executeInitiativeSpell(dragon, row, item, {
    ...ambushChatDeps(),
    enemies: (c) => combatantOpponents(combat, c),
    distanceFeet: (a, b) => pf2eDistanceFeet(a.token, b.token, gridSize, gridDistanceFt),
    canSee: (a, b) => hasLineOfSight(combat, a.token, b.token),
    rollWill: (enemy, dc) => rollNpcAbilitySave(dragon, enemy, item, { save: "will", dc, traits: item.system?.traits?.value ?? [], rollOptions: [] }),
    applyCalm: (enemy, degree, rank) =>
      applySpellEffects(
        { ctx: { combatant: dragon, item, target: enemy, dc: row.dc, whisper: (html) => whisperGmContent(html).catch(() => {}) }, spellSlug: row.spell, spellUuid: INITIATIVE_SPELL_UUIDS[row.spell], abilityDC: row.dc, rank, degree },
        { applyOutcomeEffects, createTimedEffectFromRules },
      ),
    isPlayerCharacter: (enemy) => partyIds.has?.(enemy.actor?.id) === true,
    whisper: (html) => whisperGmContent(html).catch(() => {}),
  });
}

/** #1026: executor deps for applyInitiativeReactions -- Warning Howl's save
 * and Frightened reuse #915's own NPC-ability helpers. */
function initiativeReactionDeps(combat, d, partyIds, stealthNpcs) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const worldTime = globalThis.game?.time?.worldTime;
  return {
    partyIds,
    stealthNpcs,
    rollStealth: (actor) => d.rollStealth(actor),
    // #1980: the Totum Font's free attunement change at initiative.
    attunement: async (combatant) => {
      const result = await switchAttunementAtInitiative(combat, combatant);
      if (result.note) await whisperGmContent(result.note).catch(() => {});
      return result;
    },
    initiativeSpell: (combatant) => castInitiativeSpell(combat, combatant, partyIds), // #1903
    warningHoot: (combatant) => warningHootAtInitiative(combat, combatant), // #2051
    livingFortification: (combatant) => livingFortificationAtInitiative(combat, combatant), // #3319
    howlDeps: (howler) => {
      const item = Array.from(howler.actor?.items ?? []).find((i) => /^Warning Howl\b/i.test(i.name ?? ""));
      return {
        ...ambushChatDeps(),
        creatures: Array.from(combat.combatants ?? []),
        distanceFeet: (a, b) => pf2eDistanceFeet(a, b, gridSize, gridDistanceFt),
        rollWill: (creature) =>
          rollNpcAbilitySave(howler, creature, item, {
            save: "will",
            dc: HOWL_DC,
            traits: item?.system?.traits?.value ?? [],
            rollOptions: [],
          }),
        applyCondition: applyNpcAbilityCondition,
        getImmunity: (creature) => creature.actor?.getFlag?.(MODULE_ID, HOWL_IMMUNITY_FLAG) ?? null,
        setImmunity: (creature, value) => creature.actor?.setFlag?.(MODULE_ID, HOWL_IMMUNITY_FLAG, value),
        now: typeof worldTime === "number" && Number.isFinite(worldTime) ? worldTime : undefined,
        combatId: combat.id,
      };
    },
  };
}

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

/**
 * Grants XP on victory, then deletes the Combat either way — and, since this
 * fight is now genuinely over regardless of outcome, cleans up every
 * non-party combatant. What "cleans up" means now depends on what the
 * combatant is (#172):
 *
 * - A defeated hostile in a real dungeon run (`dungeonSlot`-flagged combat)
 *   becomes a lootable corpse: its own gear (granted at spawn time by
 *   `spawnCreatures`) is copied onto a freshly created PF2e `loot`-type
 *   actor, the encounter's token is repointed and linked to it, and the
 *   original npc-type actor is deleted — so the corpse persists on the scene
 *   for players to loot via PF2e's native loot sheet instead of vanishing. A
 *   defeated hostile with nothing actually worth looting (no coins, no item
 *   matching `LOOTABLE_ITEM_TYPES`) skips the loot actor entirely and falls
 *   back to the plain delete below, to avoid littering the world with empty
 *   loot piles nobody needs to open. A defeated hostile in a standalone
 *   encounter (`encounterId`-only, no dungeon run) always falls back to the
 *   plain delete too (#15) — cleanup for a converted corpse only ever runs
 *   from the dungeon-run UI flow (`teardownDungeonRun`'s Abandon-time sweep,
 *   `sweepCompletedDungeonScene`'s goal-room sweep), so a standalone
 *   encounter's corpse would otherwise sit on its scene with no cleanup
 *   mechanism reachable, ever.
 * - Everything else non-party (a surviving player-summoned ally, an
 *   undefeated hostile the party fled from) keeps the original, pre-#172
 *   behavior: its token and underlying Actor are deleted outright.
 *   `spawnCreatures`/`spawnBuiltCreature` (foundry-api.mjs) always create a
 *   real, permanent world Actor for an encounter's monsters, and before any
 *   of this existed the only place that ever cleaned one up was
 *   `teardownDungeonRun` at Abandon time — confirmed live: 8 had piled up in
 *   the real world from ordinary completed play before that cleanup was
 *   added.
 *
 * Cover items (#96) are unaffected by any of this — they're scenery, not
 * creatures, and never carried treasure, so `spawnCoverItems`'s tokens/
 * Actors still get the exact same immediate delete they always did.
 *
 * Known gap (tracked as a follow-up, not fixed here): an un-looted corpse
 * from a normally-*completed* run (the dungeon simply finishes, rather than
 * being abandoned) has no cleanup trigger at all — `teardownDungeonRun`'s
 * sweep only fires on Abandon/reset, so a completed run's loot actors can
 * still accumulate in the world indefinitely.
 * https://github.com/cory-johannsen/foundry-deck-of-many-things/issues/204
 */
async function resolveCombat(combat, outcome, api) {
  // #1296: a fight on a temporary encounter scene returns the party to the
  // origin scene and deletes the scene as the very last step.
  const encScene = combat.scene?.getFlag?.(MODULE_ID, "encounterScene") ? combat.scene : null;
  if (encScene) markResolving(encScene.id);
  try {
    await resolveCombatInner(combat, outcome, api, encScene);
  } finally {
    if (encScene) {
      try {
        // Keep the flag set until the return settles so the deleteCombat hook
        // cannot start a second return meanwhile (it never throws).
        await returnFromEncounterScene(encScene);
      } finally {
        clearResolving(encScene.id);
      }
    }
  }
}

async function resolveCombatInner(combat, outcome, api, encScene) {
  // #953: first, while every combatant (and its name) still exists and long
  // before the Combat -- and its agentLog -- is deleted below. Never throws.
  await archiveCombatAiLog(combat);
  const scene = combat.scene;
  const partyIds = partyActorIds();
  // #15: only a real dungeon run has a reachable cleanup trigger for a
  // converted corpse (teardownDungeonRun's Abandon-time sweep,
  // sweepCompletedDungeonScene's goal-room sweep — both fire only for a
  // dungeonSlot-flagged scene). A standalone encounter (encounterId-only)
  // has no such trigger, so its defeated hostiles never convert to corpses;
  // their gear and coins are paid to the party stash instead (#1309).
  const isDungeonRunCombat = combat.getFlag(MODULE_ID, "dungeonSlot") != null;
  // #983: summoned minions are worth no XP and no loot, and are deleted
  // (token and temporary actor) before anything below converts or counts
  // defeated hostiles. Their combatants leave with the Combat itself.
  await removeSummonedTokensAtCombatEnd(
    combat,
    combat.combatants.filter((c) => c.getFlag?.(MODULE_ID, "minionOf")),
  );
  const npcCombatants = combat.combatants.filter(
    (c) =>
      c.actor?.id &&
      !partyIds.has(c.actor.id) &&
      !c.getFlag?.(MODULE_ID, "minionOf") &&
      !isHazardCombatant(c), // #2664: the hazard is no XP, loot or deletion subject; its token stays on the map
  );
  // A defeated hostile becomes a lootable corpse (see the conversion step
  // below) instead of being deleted outright — everything else non-party
  // (a surviving player-summoned ally, an undefeated hostile the party
  // fled from) keeps the pre-#172 immediate-delete behavior unchanged.
  const defeatedHostileCombatants = npcCombatants.filter(
    // #476: also count a hostile at 0 HP that nothing flagged defeated
    // (it died through a damage path this module doesn't automate). A
    // living unflagged hostile (the party fled) still pays no XP.
    (c) =>
      (c.isDefeated || (c.actor?.system?.attributes?.hp?.value ?? 1) <= 0) &&
      c.token?.disposition === -1,
  );
  const otherNpcCombatants = npcCombatants.filter(
    (c) => !defeatedHostileCombatants.includes(c),
  );
  const npcTokenIds = otherNpcCombatants.flatMap((c) => combatantTokenIds(c));
  const npcActorIds = [...new Set(otherNpcCombatants.map((c) => c.actor.id))];
  const coverTokens = coverItemTokensForCombat(combat);
  const coverTokenIds = coverTokens.map((t) => t.id);
  const coverActorIds = [
    ...new Set(coverTokens.map((t) => t.actor?.id).filter(Boolean)),
  ];

  if (outcome === "victory" && !(await skipScratchRewards(combat, defeatedHostileCombatants, api))) {
    // #172 review: XP is for hostiles actually defeated, not every hostile
    // in the fight — a monster the party fled from without killing
    // shouldn't pay full XP. Reuses defeatedHostileCombatants (built above
    // for the loot-conversion work) rather than a bare disposition filter.
    const hostileLevels = defeatedHostileCombatants.map(
      (c) => c.actor?.system?.details?.level?.value ?? 0,
    );
    const partyLevel = await api.partyLevel();
    const totalXp = totalCombatXp(hostileLevels, partyLevel);
    await api.grantPartyXp(totalXp, "combat");
    // #1296: scene encounters and standalone fights pay their loot straight
    // to the party (#1309).
    if (encScene || !isDungeonRunCombat) {
      let moved = null;
      try {
        // #1562/#2208: the encounter-wide list and each fully defeated force's own list (force-loot.mjs); with no list
        // anywhere this is today's single transfer.
        moved = await payEncounterLoot(combat, defeatedHostileCombatants, game.actors?.party);
        if (moved.failed) ui.notifications?.warn(game.i18n.localize("PF2EDC.Encounter.LootFailed"));
      } catch (err) {
        console.error("pf2e-dungeon-crawl | #1296: loot transfer failed:", err);
        ui.notifications?.warn(game.i18n.localize("PF2EDC.Encounter.LootFailed"));
      }
      if (moved && (moved.items || moved.coins)) {
        try {
          await api.postChatCard({
            content: game.i18n.format("PF2EDC.Encounter.LootToParty", {
              items: moved.items,
              coins: moved.coinText || "0",
            }),
          });
        } catch (err) {
          console.error("pf2e-dungeon-crawl | #1296: loot chat card failed:", err);
        }
      }
    }
  }
  // #172: a defeated hostile's own gear (granted at spawn time — see
  // spawnCreatures) becomes real, player-lootable treasure instead of
  // vanishing with its actor. Foundry document types are immutable after
  // creation (confirmed live: actor.update({type: "loot"}) silently no-ops)
  // — so this creates a fresh loot-type actor from the defeated actor's own
  // data and repoints the existing token at it, rather than updating in
  // place. Ownership defaults to full Owner so any player can loot it
  // immediately with no further GM permission step. A defeated hostile with
  // nothing actually worth looting (ineligible creature type, or an
  // eligible one whose roll came up empty) falls back to the pre-#172
  // immediate delete instead — an empty loot actor is needless permanent
  // world clutter nobody needs to open, and only worsens the un-looted-
  // corpse accumulation tracked in #204.
  //
  // Original actor ids are captured before the loop below repoints any
  // token: `Combatant#actor` resolves through its token, so reading
  // `.actor.id` *after* a repoint would return the new loot actor's own id
  // instead of the original hostile's — live-reproduced by Task 5's
  // verifier as a real bug where the just-created loot actor got deleted
  // instead of the orphaned original, leaving the corpse token pointed at
  // nothing.
  const originalActorIdByCombatantId = new Map(
    defeatedHostileCombatants.map((c) => [c.id, c.actor?.id]),
  );
  const lootedOriginalActorIds = [];
  const emptyDefeatedTokenIds = [];
  const emptyDefeatedActorIds = [];
  for (const combatant of defeatedHostileCombatants) {
    const originalActorId = originalActorIdByCombatantId.get(combatant.id);
    const source = combatant.actor.toObject();
    const lootItems = source.items.filter((i) =>
      LOOTABLE_ITEM_TYPES.includes(i.type),
    );
    const coinsObj = combatant.actor.inventory?.coins?.toObject?.() ?? {
      ...(combatant.actor.inventory?.coins ?? {}),
    };
    const hasLoot =
      lootItems.length > 0 ||
      Object.values(coinsObj).some((v) => Number(v) > 0);
    if (!isDungeonRunCombat || !hasLoot || encScene) {
      emptyDefeatedTokenIds.push(...combatantTokenIds(combatant));
      if (originalActorId) emptyDefeatedActorIds.push(originalActorId);
      continue;
    }
    if (originalActorId) lootedOriginalActorIds.push(originalActorId);
    const [lootActor] = await Actor.createDocuments([
      await withActorFolder({
        ...source,
        _id: undefined,
        type: "loot",
        name: `${combatant.actor.name} (corpse)`,
        items: lootItems,
        ownership: { default: 3 },
      }),
    ]);
    // actorLink: true in the same update — the loot actor is now 1:1
    // dedicated to this one token/corpse, so there's no reason for the
    // token to stay unlinked. Left unlinked, `token.actor` (what a player
    // actually opens) stays a synthetic ActorDelta merge of this freshly
    // created loot actor plus the token's own per-token delta — which, for
    // a combat-defeated creature, still carries its hp-at-death and
    // dying/unconscious/off-guard condition items from PF2e's own combat
    // resolution, so a player could still see stale hp/conditions layered
    // on top of an otherwise-clean loot actor. Linking makes `token.actor`
    // resolve directly to the world actor with no delta merge at all.
    await combatant.token.update({ actorId: lootActor.id, actorLink: true });
  }
  const dedupedLootedOriginalActorIds = [...new Set(lootedOriginalActorIds)];
  if (dedupedLootedOriginalActorIds.length)
    await Actor.deleteDocuments(dedupedLootedOriginalActorIds);
  await combat.delete();
  const allNpcTokenIds = [...npcTokenIds, ...emptyDefeatedTokenIds];
  const allNpcActorIds = [
    ...new Set([...npcActorIds, ...emptyDefeatedActorIds]),
  ];
  if (allNpcTokenIds.length && scene)
    await scene.deleteEmbeddedDocuments("Token", allNpcTokenIds);
  if (allNpcActorIds.length) await Actor.deleteDocuments(allNpcActorIds);
  if (coverTokenIds.length && scene)
    await scene.deleteEmbeddedDocuments("Token", coverTokenIds);
  if (coverActorIds.length) await Actor.deleteDocuments(coverActorIds);
}

/** Shared by both the manual GM buttons and the automatic hooks below. */
export async function resolveSlotCombat(
  scene,
  slot,
  outcome,
  api = makeFoundryApi(),
) {
  const combat = getCombatForRoom(scene, slot);
  if (!combat) return;
  await resolveCombat(combat, outcome, api);
}

/**
 * If `combat` has just been decided (one side wholly defeated), grants
 * rewards and deletes it, returning `{ outcome, dungeonSlot, scene }` for the
 * caller to advance the room with (`dungeonSlot` is null for a standalone
 * `encounterId`-flagged combat, which has no room to advance). Returns null
 * while the fight's still undecided, if another update already resolved it
 * first (`game.combats` no longer has it), or if another concurrent call is
 * already resolving it right now (see `resolvingCombatIds` above), or on a
 * GM client that is not the active GM (#1648).
 */
export async function autoResolveIfDecided(combat, { api = null, anyGm = false, isActiveGm = defaultIsActiveGm } = {}) {
  if (!game.user.isGM || !game.combats.has(combat.id)) return null;
  // #1648: the hooks that reach here fire on every connected GM client, and
  // resolution pays XP/loot and posts chat; only the active GM may run it
  // (any GM when none is flagged active). `anyGm` is for a deliberate action
  // by the GM at this very client (the force-hostility dialog), which no other
  // client is also performing.
  if (!anyGm && !isActiveGm()) return null;
  if (resolvingCombatIds.has(combat.id)) return null;
  const { hostilesDefeated, partyDefeated } = combatSideStatus(combat);
  if (!hostilesDefeated && !partyDefeated) return null;
  // #959: a pending Self-Destruct blast must detonate (or be cancelled) first.
  if (hasPendingBlasts(combat)) return null;
  resolvingCombatIds.add(combat.id);
  try {
    const outcome = hostilesDefeated ? "victory" : "defeat";
    const dungeonSlot = combat.getFlag(MODULE_ID, "dungeonSlot") ?? null;
    const scene = combat.scene;
    await resolveCombat(combat, outcome, api ?? makeFoundryApi());
    return { outcome, dungeonSlot, scene };
  } finally {
    resolvingCombatIds.delete(combat.id);
  }
}

/** Hook target for `updateActor` — module.mjs registers this. */
export function maybeResolveCombatForActor(actor) {
  const combat = findModuleCombatForActor(actor.id);
  return combat ? autoResolveIfDecided(combat) : null;
}

/** Hook target for `createItem` — module.mjs registers this, for every
 * item creation in the game, not just combat-relevant ones; filtered to
 * condition items before doing anything else. #580: a downed PC's
 * dying/unconscious condition is applied as a brand-new embedded Item on
 * its actor (`actor.increaseCondition`) -- confirmed live that this fires
 * Foundry's `createItem` hook, never `updateActor` (0 events observed for
 * the latter, 4 for the former, in a direct live test before this plan
 * was written). Without this hook, `combatSideStatus`'s Task 1 fix is
 * correct but never actually re-checked at the moment a PC goes down --
 * nothing else in this module calls `autoResolveIfDecided` on a plain
 * condition change. */
export function maybeResolveCombatForCondition(item) {
  if (item.type !== "condition") return null;
  const actor = item.parent;
  if (!actor) return null;
  const combat = findModuleCombatForActor(actor.id);
  return combat ? autoResolveIfDecided(combat) : null;
}

/**
 * #476: marks every 0-HP NPC combatant of `actor` defeated, whatever damage
 * path got it there (this module only flags defeat from its own automated
 * paths). Only the single active GM client acts -- toggleDefeated toggles,
 * so two GM clients both acting would undo each other. Characters are
 * skipped (their dying handling already exists).
 */
export async function autoDefeatZeroHpNpcs(actor, changes = null) {
  if (!game.users?.activeGM?.isSelf) return;
  if (!actor) return;
  if ((actor.system?.attributes?.hp?.value ?? 1) > 0) return;
  // #1065: a dead party character is let through to its corpse record only.
  if (actor.type === "character") {
    if (isPcDead(actor)) await writePcCorpseRecords(actor);
    return;
  }
  const combats = game.combats.filter(
    (c) =>
      isModuleCombat(c) && c.combatants.some((cb) => cb.actorId === actor.id),
  );
  for (const combat of combats) {
    for (const combatant of combat.combatants) {
      if (combatant.actorId !== actor.id) continue;
      if (combatant.actor?.type === "character") continue;
      if (combatant.isDefeated) {
        // #959: the system already defeated it for this HP drop (system-
        // applied damage): give a death reaction its chance, undoing that.
        if (typeof changes?.system?.attributes?.hp?.value === "number") {
          await maybeRunDeathReactionAfterSystemDefeat(combat, combatant);
        }
        // #982: the system defeated it itself, so the seam's own write was
        // skipped -- record the corpse here (idempotent; not if a reaction
        // undid the defeat).
        if (combatant.isDefeated) await writeCorpseRecord(combatant);
        continue;
      }
      await applyDefeatIfReducedToZero(combatant);
    }
  }
}

// --- #1156: the ostovite's bone chariot ---------------------------------

/** Hook target for `updateActor` -- module.mjs registers this ahead of the
 * defeat work. Runs the chariot transition for an HP drop that destroyed an
 * ostovite's chariot; a no-op for every other actor and update. `deps` is a
 * test override of the Foundry-facing dependencies. */
export async function handleOstoviteActorUpdate(actor, changes, options, deps = null) {
  try {
    if (typeof changes?.system?.attributes?.hp?.value !== "number") return { handled: false };
    const tables = deps ?? cachedOstoviteTables() ?? (await loadOstoviteTables());
    const table = deps?.table ?? tables.table;
    return await detectChariotDamage({
      actor,
      changes,
      options,
      deps: {
        table,
        riderTable: deps?.riderTable ?? tables.riderTable,
        isActiveGM: () => Boolean(game.users?.activeGM?.isSelf),
        now: () => Date.now(),
        messages: () => game.messages?.contents ?? [],
        locate: (a) => locateChariotCombat(a),
        applyTransition: (args) =>
          applyChariotDestroyed(args, { table, postChat: postPublicChat, onDestroyed: emitChariotDestroyed }),
        ...(deps ?? {}),
      },
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1156: chariot update handler failed:`, err?.message ?? err);
    return { handled: false };
  }
}

// --- #1249: Vool's wooden stake pick breaks on a critical failure --------------

/** Hook target for `updateCombatant` — module.mjs registers this. */
export function maybeResolveCombatForCombatant(combatant, changes) {
  if (!("defeated" in changes)) return null;
  const combat = combatant.parent;
  return combat && isModuleCombat(combat) ? autoResolveIfDecided(combat) : null;
}

// --- ITEM-8: automating a non-player combatant's own turn ---------------


let agentTimerGenerationSeq = 0;

export function nextAgentTimerGeneration(combat, combatantId) {
  const key = agentTurnKey(combat, combatantId);
  agentTimerGenerationSeq += 1;
  agentTimerGenerations.delete(key);
  agentTimerGenerations.set(key, agentTimerGenerationSeq);
  while (agentTimerGenerations.size > AGENT_PHASE_MAX) {
    agentTimerGenerations.delete(agentTimerGenerations.keys().next().value);
  }
  return agentTimerGenerationSeq;
}

/**
 * Waits AGENT_TIMEOUT_MS, then fires the heuristic fallback for `combatant`
 * — but only if this exact timer is still the freshest thing watching this
 * exact turn. It is NOT a guarantee that nothing else happened in the
 * meantime: `applyAgentDecision` arms a fresh timer after every action, so a
 * multi-action turn can have several of these outstanding at once. What it
 * does guarantee is that a superseded timer bails out silently instead of
 * firing on top of a turn something else already advanced — it captures the
 * combat's `round`/`turn` and the per-turn write counter at arm time, and on
 * fire, re-checks the combatant is still current, the round/turn haven't
 * moved on (catches the same combatant's *next* turn, not just a different
 * one), and the counter is unchanged (catches a decision already applied by
 * this same turn's more-recently-armed timer or `runAgentDecisionLoop`).
 * `playHeuristic` is test-only dependency injection (#952).
 */
export async function armAgentTimeout(
  combat,
  combatant,
  { playHeuristic = playHeuristicTurn, resolveConfirm = resolveSoulConfirmTimeout, delayMs = AGENT_TIMEOUT_MS } = {},
) {
  if (aiTurnsHeld(combat)) return; // #3082
  const armedRound = combat.round;
  const armedTurn = combat.turn;
  const armedCounter =
    currentStoredAgentTurnState(combat, combatant.id)?.counter ?? 0;
  const armedGeneration = nextAgentTimerGeneration(combat, combatant.id);
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  if (!game.combats.has(combat.id) || combat.combatant?.id !== combatant.id)
    return;
  // #1205: a later arm for this turn (a phase boundary) supersedes this one.
  if (!isLatestAgentTimer(combat, combatant.id, armedGeneration)) return;
  if (combat.round !== armedRound || combat.turn !== armedTurn) return;
  const currentCounter =
    currentStoredAgentTurnState(combat, combatant.id)?.counter ?? 0;
  if (currentCounter !== armedCounter) return;
  // #1188: a soul-ability confirm card is waiting for the GM -- the heuristic
  // must not play over it. Keep watching until the card's own timeout, then
  // resolve it as timed out (a decline: the AI re-decides without the pair).
  const held = readPendingSoul(combat, combatant.id);
  if (held) {
    const remaining = Number(held.record.expiresAt) - Date.now();
    if (remaining > 0) {
      armAgentTimeout(combat, combatant, { playHeuristic, resolveConfirm, delayMs: Math.min(remaining, AGENT_TIMEOUT_MS) });
      return;
    }
    try {
      await resolveConfirm(combat, held.confirmId);
    } catch (err) {
      console.error(`${MODULE_ID} | #1188: timing out the soul-ability card failed:`, err?.message);
    }
    return;
  }
  // #1205: the phase that was pending (null for a turn resumed after a reload,
  // which then reads as it always did).
  const timeoutPhase = takeAgentPhase(combat, combatant.id);
  const phaseLabel = timeoutPhase
    ? game.i18n.localize(`PF2EDC.Dungeon.Combat.AgentPhase.${timeoutPhase}`)
    : null;
  const warningKey = timeoutPhase
    ? "PF2EDC.Dungeon.Combat.AgentTimeoutWarningPhase"
    : "PF2EDC.Dungeon.Combat.AgentTimeoutWarning";
  const chatKey = timeoutPhase
    ? "PF2EDC.Dungeon.Combat.AgentTimeoutChatPhase"
    : "PF2EDC.Dungeon.Combat.AgentTimeoutChat";
  const msgData = { name: combatant.name, ...(timeoutPhase ? { phase: phaseLabel } : {}) };
  ui.notifications.warn(game.i18n.format(warningKey, msgData));
  const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create({
    content: game.i18n.format(chatKey, msgData),
    whisper: gmIds,
  });
  // #952: the heuristic's actions go on the AI turn card / agentLog as
  // fallback records carrying why the fallback fired.
  const fallbackReason = takeAgentFallbackReason(combat, combatant.id);
  const decisionInfo = {
    source: "fallback",
    fallbackReason,
    meta: {
      provider: "heuristic",
      ...(fallbackReason === "timeout"
        ? { timeoutMs: AGENT_TIMEOUT_MS, ...(timeoutPhase ? { timeoutPhase } : {}) }
        : {}),
    },
  };
  // #1148: the candidate-stage block rides on the first fallback record only.
  let stageInfo = takeCandidateStageInfo(combat, combatant.id);
  await playHeuristic(combat, combatant, {
    onAction: (candidate, result) => {
      const info = stageInfo ? { ...decisionInfo, candidateStage: stageInfo } : decisionInfo;
      stageInfo = null;
      return recordAgentAction(combat, combatant, candidate, result, null, "fallback", info);
    },
  });
}

/**
 * Replaces tools/agent-loop/poll.mjs's external decide-apply loop: calls
 * the GM's configured hosted agent service directly and applies whatever
 * it decides, in-process, using the same getPendingAgentTurn/
 * applyAgentDecision this file already exposes on module.api. Runs
 * alongside armAgentTimeout (not instead of it) — armAgentTimeout is the
 * only thing that ever falls back to the heuristic, so a rejected fetch,
 * an unconfigured service, or a slow response all resolve the same way
 * they already do today: silently, letting the timeout's existing
 * warning/fallback fire. `deps` is test-only dependency injection (see
 * this task's own test) — production callers never pass it.
 */
export async function runAgentDecisionLoop(
  combat,
  combatant,
  {
    fetchDecision = fetchCombatDecision,
    fetchCandidates = fetchCombatCandidates,
    getPending = getPendingAgentTurn,
    applyDecision = applyAgentDecision,
    armTimeout = seam.armAgentTimeout,
    makeSetupTimer = createSetupTimer,
  } = {},
) {
  if (await holdAgentTurn(combat, combatant, { noteAgentPhase, whisper: whisperGmContent })) return; // #3082
  const baseUrl = game.settings.get(MODULE_ID, "agentServiceUrl");
  const apiKey = game.settings.get(MODULE_ID, "agentServiceApiKey");
  if (!baseUrl) {
    // #952: the fallback timer reports why it fired.
    noteAgentFallbackReason(combat, combatant.id, "unconfigured");
    return;
  }

  // #1207: time the turn's first getPending call only; the summary rides on
  // the turn's first applied action (loop-local: a mid-turn reload loses it).
  noteAgentPhase(combat, combatant.id, "setup");
  let setupTimer = null;
  try {
    setupTimer = makeSetupTimer();
  } catch (err) {
    console.error("agent-service: creating the setup timer failed:", err?.message);
  }
  let pending = await getPending(combat, setupTimer ? { timer: setupTimer } : undefined);
  let setupInfo = null;
  try {
    if (setupTimer) {
      const report = setupTimer.report();
      // Nothing measured (e.g. an injected getPending that never times) -> no block.
      setupInfo = report?.entries?.length ? summarizeSetup(report) : null;
      const line = formatSetupLine(report);
      if (line) console.log(line);
    }
  } catch (err) {
    setupInfo = null;
    console.error("agent-service: summarizing the setup timing failed:", err?.message);
  }
  // #1009: the candidate-stage block, handed to the turn's first applied
  // action only (loop-local: a mid-turn reload simply loses it).
  let candidateStage = null;
  let armedForDecision = false;
  while (pending) {
    // #1188: a soul-ability confirm card is waiting for the GM; the answer
    // (or its timeout) resumes this loop, so stop deciding and arm nothing.
    if (turnHasPendingConfirm(combat, pending.combatantId)) return;
    // #616: an unaware hostile has nothing to decide; end its turn now rather
    // than asking the agent service (or waiting out the fallback timeout).
    if (isUnawareHostile(combat, combatant)) {
      await endUnawareTurn(combat, combatant);
      return;
    }
    if (!pending.candidates?.length && (await endRefusedThrallTurn(combat, combatant))) return; // #3291: a thrall offered nothing refuses and does not act
    // #909: once per turn, when there's a non-empty maneuver vocabulary and
    // no picks have been fetched yet this turn, ask the reasoning-model
    // endpoint which (if any) maneuvers to propose, persist the result onto
    // the same combat-flag turn state mapIncrement/actionsRemaining already
    // use, then rebuild `pending` so its deterministic candidate list picks
    // the persisted picks back up (applyAgentDecision's own internal
    // getPendingAgentTurn call does the same rebuild). A failed call
    // persists `[]` so it is never retried this turn. A pendingTurn with no
    // maneuverVocabulary never touches the turn state at all.
    // #910: the feat vocabulary rides along in the same single call.
    // #915: so do the NPC save abilities -- still one call, and none at all
    // when every vocabulary is empty. #932: and the NPC movement abilities.
    // #933: and the NPC Strike-plus abilities. #934: and the NPC
    // self-buff/self-heal abilities.
    if (
      pending.maneuverVocabulary?.length ||
      pending.featVocabulary?.length ||
      pending.npcAbilityVocabulary?.length ||
      pending.npcMoveVocabulary?.length ||
      pending.npcStrikeVocabulary?.length ||
      pending.npcSelfVocabulary?.length ||
      pending.npcSummonVocabulary?.length
    ) {
      const turnState = getAgentTurnState(combat, pending.combatantId);
      // #2332: the picks are fetched once per turn, against the vocabulary of that moment. An entry that became eligible
      // since (Haul Away after a grab is recorded, a feat after a condition lands) is new to the model: ask again.
      const vocabularyNow = vocabularyKeys([
        pending.maneuverVocabulary, pending.featVocabulary, pending.npcAbilityVocabulary, pending.npcMoveVocabulary,
        pending.npcStrikeVocabulary, pending.npcSelfVocabulary, pending.npcSummonVocabulary,
      ]);
      const unseen = Array.isArray(turnState.offeredKeys) && vocabularyNow.some((k) => !turnState.offeredKeys.includes(k));
      if (turnState.maneuverPicks === null || unseen) {
        let picks = [];
        const candidateVocabulary = [
          ...(pending.maneuverVocabulary ?? []),
          ...(pending.featVocabulary ?? []),
          ...(pending.npcAbilityVocabulary ?? []),
          ...(pending.npcMoveVocabulary ?? []),
          ...(pending.npcStrikeVocabulary ?? []),
          ...modelFacingSelfVocabulary(pending.npcSelfVocabulary), // #2726: no buff on an enemy for the model
          ...(pending.npcSummonVocabulary ?? []),
        ];
        // #1205: the candidates call gets its own full fallback budget.
        noteAgentPhase(combat, pending.combatantId, "candidates");
        armTimeout(combat, combatant);
        const candidatesStartedAt = performance.now();
        let response = null;
        let callError = null;
        try {
          response = await fetchCandidates({
            baseUrl,
            apiKey,
            context: pending.context,
            vocabulary: candidateVocabulary,
            timeoutMs: CANDIDATES_TIMEOUT_MS,
          });
          picks = Array.isArray(response?.picks) ? response.picks : [];
        } catch (err) {
          callError = err ?? new Error("unknown error");
          if (isTimeoutError(err)) {
            console.error(`agent-service: combat-candidates call timed out after ${CANDIDATES_TIMEOUT_MS / 1000} s; continuing without picks`);
          } else {
            console.error("agent-service: combat-candidates call failed:", err?.message);
          }
        }
        // #1148: classify success and failure alike (clientMs measured either
        // way); a classification problem never breaks the turn.
        try {
          candidateStage = buildCandidateStageInfo({
            meta: response?.meta,
            clientMs: Math.round(performance.now() - candidatesStartedAt),
            vocabulary: candidateVocabulary,
            picks,
            classification: classifyCandidateStage({
              error: callError,
              response,
              timeoutSeconds: CANDIDATES_TIMEOUT_MS / 1000,
            }),
          });
          noteCandidateStageInfo(combat, pending.combatantId, candidateStage);
          // #1234: best effort; noteCandidateFailureRun never throws, and the
          // outer guard keeps even a synchronous surprise out of the turn.
          try {
            await noteCandidateFailureRun(combat, candidateStage);
          } catch (err) {
            console.error("agent-service: candidate failure whisper failed:", err?.message);
          }
        } catch (err) {
          candidateStage = null;
          console.error("agent-service: classifying the candidate stage failed:", err?.message);
        }
        await setAgentTurnState(combat, pending.combatantId, {
          ...turnState,
          maneuverPicks: picks,
          offeredKeys: [...new Set([...(turnState.offeredKeys ?? []), ...vocabularyNow])],
        });
        // That write bumped the turn-state counter, which invalidates the
        // fallback timer armed at turn start -- re-arm it (same as
        // applyAgentDecision after every action) so a later failure here
        // still falls back to the heuristic instead of stalling the turn.
        noteAgentPhase(combat, pending.combatantId, "decision");
        armTimeout(combat, combatant);
        armedForDecision = true;
        pending = await getPending(combat);
        if (!pending) return;
      }
    }
    // #1205: a turn with no candidates stage still gets a fresh budget for its
    // first decision call. Later calls follow applyAgentDecision's own re-arm,
    // and the picks-write re-arm above already covers the stage path.
    if (!armedForDecision) {
      noteAgentPhase(combat, pending.combatantId, "decision");
      armTimeout(combat, combatant);
    }
    armedForDecision = true;
    noteAgentPhase(combat, pending.combatantId, "decision");
    let decision;
    // #952: the full client-side round trip, monotonic clock.
    const startedAt = performance.now();
    try {
      // actorProfile is reserved for future actor-complexity tiering; the
      // v1 service ignores it, but the request contract always carries it.
      decision = await fetchDecision({
        baseUrl,
        apiKey,
        context: { ...pending.context, actorProfile: { tier: "standard" } },
      });
    } catch (err) {
      console.error("agent-service: combat-decision call failed:", err.message);
      // #952: noted before returning, for the fallback timer to report.
      noteAgentFallbackReason(combat, pending.combatantId, "error");
      return;
    }
    const clientMs = Math.round(performance.now() - startedAt);
    clearAgentFallbackReason(combat, pending.combatantId);
    const serviceMeta =
      decision?.meta && typeof decision.meta === "object" && !Array.isArray(decision.meta) ? decision.meta : {};
    const decidedCombatantId = pending.combatantId;
    try {
      pending = await applyDecision(
        combat,
        pending.combatantId,
        decision.candidateId,
        decision.rationale,
        {
          source: "model",
          meta: { ...serviceMeta, clientMs, ...(setupInfo ? { setup: setupInfo } : {}) },
          ...(candidateStage ? { candidateStage } : {}),
        },
      );
      candidateStage = null;
      setupInfo = null;
      // #1148: handed to the first model record; nothing left to attach later.
      takeCandidateStageInfo(combat, decidedCombatantId);
    } catch (err) {
      console.error("agent-service: applyAgentDecision failed:", err.message);
      noteAgentFallbackReason(combat, pending.combatantId, "apply-error");
      return;
    }
    if (pending) {
      await new Promise((resolve) => setTimeout(resolve, actionPaceDelayMs()));
    }
  }
}

/**
 * #1422: the one executor for the ability-invoking/moving reactions (#1027):
 * dispatches on `option.def.kind` to `executeEscapeMove` (Slink),
 * `executeCrumble` or `executeOverwhelmingLight`. It never spends the
 * reaction itself -- each executor does, only when its effect applies.
 * `deps.strideByPosture` is a test seam. Never throws.
 */
export async function executeInvokingReaction(combat, option, deps = {}) {
  const { reactor, def, ctx = {} } = option ?? {};
  try {
    if (def?.kind === "escapeMove") {
      // quoted on purpose: tools/combat-symbol-graph.mjs counts a bare key as a reference to the symbol and would re-create the recursive component (#2728)
      return await executeEscapeMove(combat, reactor, ctx.subject, def, { "strideByPosture": deps.strideByPosture ?? seam.strideByPosture });
    }
    if (def?.kind === "burrowAway") return await executeCrumble(combat, reactor, ctx.item);
    if (def?.kind === "counteractEffect") {
      return await executeOverwhelmingLight(combat, reactor, ctx.darkness, { item: ctx.item, remove: ctx.darkness?.remove, rng: deps.rng });
    }
    return { skipped: true, reason: "unknown-kind" };
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { skipped: true, reason: "error" };
  }
}

// --- #1422: Crumble (burrowAway) emitters, collector and surfacing ---------

/**
 * #1422: emits `damagedAtopTerrain` for `target` (a combatant) whose HP fell
 * from `hpBefore` to `hpAfter`, resolving Crumble through `resolveReactions`.
 * Active GM and module combats only; deduplicated per (combatant, round, turn,
 * HP) so the damage seam and the `updateActor` fallback never both run for one
 * drop. Returns `{ emitted, reason? }`. Never throws.
 */
export async function emitDamagedAtopTerrain(combat, target, { hpBefore, hpAfter, source = null } = {}) {
  try {
    if (!combat || !target || !isModuleCombat(combat)) return { emitted: false, reason: "not-module-combat" };
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return { emitted: false, reason: "not-active-gm" };
    if (!(Number.isFinite(hpBefore) && Number.isFinite(hpAfter) && hpAfter < hpBefore)) return { emitted: false, reason: "no-damage" };
    if (crumbleAlreadyEmitted(combat, target, hpAfter)) return { emitted: false, reason: "duplicate" };
    if (!damageSourceIsHostile(combat, target, source)) return { emitted: false, reason: "not-hostile" };
    const options = collectBurrowOptions(combat, target, { trigger: "damagedAtopTerrain", source });
    if (!options.length) return { emitted: false, reason: "not-offered" };
    const ran = await resolveReactions(
      combat,
      { trigger: "damagedAtopTerrain", mover: null, subject: target, options },
      (chosen) => executeInvokingReaction(combat, chosen),
    );
    return { emitted: true, ran };
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: damagedAtopTerrain emit failed:`, err?.message ?? err);
    return { emitted: false, reason: "error" };
  }
}

/**
 * #1422: the `updateActor` fallback -- HP dropped for a module-combat
 * combatant (system-applied damage; the source is unknown, so the current
 * turn decides hostility). Hooked from module.mjs's updateActor handler.
 * Returns `{ emitted, reason? }`. Never throws.
 */
export async function handleCrumbleActorUpdate(actor, changes, options) {
  try {
    if (!hasDamageSignal(changes, options)) return { emitted: false, reason: "no-hp-change" }; // #2020
    const located = locateCombatantForActor(actor);
    if (!located) return { emitted: false, reason: "no-combatant" };
    const hpAfter = actor.system?.attributes?.hp?.value;
    const taken = damageTakenIn({ changes, options, before: options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)), after: hpAfter });
    // A temp-only hit leaves hpAfter unchanged: hand the seam an hpBefore that reads as the damage it was (#2020).
    const hpBefore = taken > 0 && Number.isFinite(hpAfter) ? hpAfter + taken : (options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)));
    return await emitDamagedAtopTerrain(located.combat, located.combatant, { hpBefore, hpAfter });
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Crumble updateActor fallback failed:`, err?.message ?? err);
    return { emitted: false, reason: "error" };
  }
}

// --- #1402: reactorDamaged (Retaliating Strike, Vengeful Throw) ------------

/**
 * #1402: the `updateActor` emitter for `reactorDamaged`: a module-combat
 * combatant's HP strictly decreased (and it is still standing). Active GM only.
 * The damage source is the newest unconsumed chat message aimed at the actor;
 * the pass is deduplicated per (combatant, round, HP after). Resolves the
 * options through `resolveReactions`, each Strike against its own chosen
 * target. Returns `{ emitted, reason?, ran? }`. Never throws.
 * `deps.now` / `deps.messages` are test seams.
 */
export async function handleReactorDamagedActorUpdate(actor, changes, options, deps = {}) {
  try {
    if (!actor || !hasDamageSignal(changes, options)) return { emitted: false, reason: "no-hp-change" }; // #2020
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return { emitted: false, reason: "not-active-gm" };
    const hpAfter = actor.system?.attributes?.hp?.value;
    const taken = damageTakenIn({ changes, options, before: options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)), after: hpAfter });
    if (!(taken > 0 && Number.isFinite(hpAfter))) return { emitted: false, reason: "no-damage" };
    if (!(hpAfter > 0)) return { emitted: false, reason: "not-standing" };
    const located = locateCombatantForActor(actor);
    if (!located) return { emitted: false, reason: "no-combatant" };
    const { combat, combatant } = located;
    if (!reactionItemsFor(actor).some(({ def }) => def.derived && def.triggers?.[0] === "reactorDamaged")) return { emitted: false, reason: "no-reaction" };
    if (damagedAlreadyEmitted(combat, combatant, hpAfter)) return { emitted: false, reason: "duplicate" };
    const damager = takeDamagerOf(combat, combatant, { now: deps.now?.() ?? Date.now(), messages: deps.messages?.() ?? null });
    const found = collectDamagedOptions(combat, combatant, damager);
    if (!found.length) return { emitted: false, reason: "not-offered" };
    const ran = await resolveReactions(
      combat,
      { trigger: "reactorDamaged", mover: damager, subject: combatant, options: found },
      (chosen, decision) => executeCounterStrikeReaction(combat, chosen, chosen.target, decision),
    );
    return { emitted: true, ran };
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: reactorDamaged emit failed:`, err?.message ?? err);
    return { emitted: false, reason: "error" };
  }
}

/** #1422: the module's damage seam (`applyDefeatIfReducedToZero`, run after
 * every damage application this module makes): a creature still above 0 HP
 * whose HP fell since its last HP-changing update gets its Crumble check.
 * The seam is not told the attacker, so the source is the current turn's
 * creature, exactly like the fallback. Never throws. */
async function crumbleAtDamageSeam(target) {
  try {
    const combat = target?.parent ?? target?.combat ?? null;
    if (!combat || !target?.actor) return;
    const hpAfter = target.actor.system?.attributes?.hp?.value;
    const hpBefore = hpBeforeUpdate.get(actorKey(target.actor));
    if (!(hpAfter > 0)) return;
    await emitDamagedAtopTerrain(combat, target, { hpBefore, hpAfter });
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Crumble damage-seam check failed:`, err?.message ?? err);
  }
}

/**
 * #1422: offers and resolves Overwhelming Light for `subject`'s own movement
 * (`path` = the positions walked, origin first) or turn start (`path` null).
 * Returns what ran; never throws.
 */
async function resolveDarknessReactions(combat, subject, { path = null } = {}) {
  try {
    if (!subject || subject.isDefeated || !subject.token || !isModuleCombat(combat)) return [];
    const options = collectDarknessCounteractOptions(combat, subject, { trigger: "enteredOrBeganInDarkness", path });
    if (!options.length) return [];
    return await resolveReactions(
      combat,
      { trigger: "enteredOrBeganInDarkness", mover: null, subject, options },
      (chosen) => executeInvokingReaction(combat, chosen),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Overwhelming Light check failed:`, err?.message ?? err);
    return [];
  }
}

/** #1422: `resolveDarknessReactions` for a walk of `steps` (grid cells) from
 * `startCell`, the movement-end seams' call. */
async function resolveDarknessAfterWalk(combat, combatant, startCell, steps, gridSize) {
  if (!steps?.length) return [];
  const token = combatant.token;
  const path = [startCell, ...steps].map((cell) => positionAt(cell, token, gridSize));
  return resolveDarknessReactions(combat, combatant, { path });
}

/**
 * #1888: Trip Up's aura half -- "a creature moves into a space within the gimmerling's treacherous
 * aura". Called at the two Stride-end seams (stepToward, strideByPosture) with the walk's start
 * cell and steps. For each opposing, agent-controlled, not-defeated reactor with an offered
 * saveEffectWithDamage def that has the `aura` param, an unused reaction, a readable aura radius,
 * line of sight and an `enteredAura` result, the option runs through `resolveReactions` against the
 * mover. APPROXIMATION: it resolves after the walk, with the mover on its final square, not on the
 * square it crossed the line (the save and its effects do not depend on where in the aura). With
 * `disrupted` only the squares the token actually reached count. Only a Stride counts. One option per
 * reactor per walk; the spent reaction stops a second offer. Never throws.
 */
export async function resolveAuraEntryReactions(combat, mover, { start, steps, gridSize, disrupted = false } = {}) {
  try {
    if (!mover?.token || mover.isDefeated || !steps?.length || !isModuleCombat(combat)) return [];
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    let walked = steps;
    if (disrupted) {
      const at = steps.findLastIndex((c) => c.gx * gridSize === mover.token.x && c.gy * gridSize === mover.token.y);
      walked = at >= 0 ? steps.slice(0, at + 1) : [];
    }
    if (!walked.length) return [];
    const matrix = combat.getFlag?.(MODULE_ID, "detection");
    const options = [];
    for (const reactor of combatantOpponents(combat, mover)) {
      if (reactor.id === mover.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
      if (isDownedCharacter(reactor)) continue;
      if (!isReactionActor(reactor, { sourceIsAi: isAiSource(mover) })) continue;
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
      if (!canTargetState(stateFor(matrix, mover.id, reactor.id))) continue;
      const found = reactionItemsFor(reactor.actor).find(
        ({ def }) => def.derived && def.shape === "saveEffectWithDamage" && def.triggerParams?.aura,
      );
      if (!found) continue;
      const radiusFeet = ownAuraRadiusFeet(reactor.actor);
      if (radiusFeet == null) continue;
      if (!enteredAura({ reactorToken: reactor.token, moverToken: mover.token, startPoint: start, steps: walked, radiusFeet, gridSize, gridDistanceFt })) continue;
      if (!hasLineOfSight(combat, reactor.token, mover.token)) continue;
      options.push({ reactor, def: found.def, ctx: { item: found.item, actionSlug: null, outcome: null } });
    }
    if (!options.length) return [];
    return await resolveReactions(
      combat,
      { trigger: "enteredAura", mover, options },
      (chosen, decision) => executeSaveEffectWithDamageReaction(combat, chosen, mover, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1888: aura-entry reaction check failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #1344: offers and resolves the end-of-turn / start-of-turn proximity
 * counter-Strikes for `subject` (`trigger` is `proximityEndTurn` or
 * `proximityStartTurn`; the Stride-end seam also calls it with the former).
 * End-of-turn is deduplicated per subject per turn (see
 * `proximityEndTurnOffered`). Never throws. Returns what ran.
 */
export async function resolveProximityTurnReactions(combat, subject, { trigger, requestDecisionFor = null } = {}) {
  try {
    if (!subject || subject.isDefeated || !subject.token || !isModuleCombat(combat)) return [];
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    let options = collectProximityReactionOptions(combat, subject, { trigger }, gridSize, gridDistanceFt);
    // #1422: Slink-shaped options join the same pool (and the same dedupe set).
    options.push(...collectEscapeMoveOptions(combat, subject, { trigger }, gridSize, gridDistanceFt));
    let offered = null;
    if (trigger === "proximityEndTurn") {
      const key = `${combat.id}:${subject.id}`;
      offered = proximityEndTurnOffered.get(key) ?? new Set();
      options = options.filter((o) => !offered.has(o.reactor.id));
      for (const o of options) offered.add(o.reactor.id);
      if (options.length) proximityEndTurnOffered.set(key, offered);
    }
    if (!options.length) return [];
    return await resolveReactions(
      combat,
      { trigger, mover: subject, options },
      (chosen, decision) =>
        chosen.def.shape === "shoveReaction"
          ? executeShoveReaction(combat, chosen, subject, decision) // #2312
          : chosen.def.shape === "saveCondition"
          ? executeSaveConditionReaction(combat, chosen, subject, decision)
          : chosen.def.shape === "saveDamage"
            ? executeSaveDamageReaction(combat, chosen, subject, decision)
          : INVOKING_REACTION_KINDS.has(chosen.def.kind)
            ? executeInvokingReaction(combat, chosen)
            : executeCounterStrikeReaction(combat, chosen, subject, decision),
      { requestDecisionFor },
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1344: proximity reaction check failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #1344: the `updateCombat` addition. On a turn/round change (active GM, module
 * combats only): the previous combatant's end-of-turn trigger, then the new
 * current combatant's start-of-turn trigger -- before the next AI turn plays.
 *
 * The previous combatant is `combat.previous.combatantId` (Foundry sets it
 * from the turn state before the change, and vicious-swing.mjs already relies
 * on it); when that is missing, the combatant this function saw as current
 * after the last turn change (`lastTurnCombatantId`) stands in. Never throws.
 */
export async function runProximityTurnReactions(combat, changes) {
  if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
  const current = combat.combatant ?? null;
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    if (!isModuleCombat(combat)) return;
    const previousId = combat.previous?.combatantId ?? lastTurnCombatantId.get(combat.id) ?? null;
    const previous = previousId ? combat.combatants?.get?.(previousId) ?? null : null;
    if (previous) await applyImpaleTurnEnd(combat, previous, DIABOLIC_IMPALEMENT_CORE); // #2213: never throws
    if (previous) await resolveProximityTurnReactions(combat, previous, { trigger: "proximityEndTurn" });
    clearProximityEndTurnOffered(combat);
    // #1422: a Crumble-burrowed creature surfaces BEFORE its own start-of-turn reactions.
    if (current && isBurrowedCombatant(current)) await surfaceBurrowed(combat, current);
    if (current) await resolveProximityTurnReactions(combat, current, { trigger: "proximityStartTurn" });
    // #1422: Overwhelming Light for a creature that begins its turn in magical darkness.
    if (current) await resolveDarknessReactions(combat, current);
  } catch (err) {
    console.error(`${MODULE_ID} | #1344: proximity turn reactions failed:`, err?.message ?? err);
  } finally {
    if (current?.id) lastTurnCombatantId.set(combat.id, current.id);
  }
}

/**
 * #2145: the `updateCombat` addition for an aura's own save. When a turn or round changed, the combatant whose turn just ended
 * (`combat.previous.combatantId`, else the one this module saw as current after the last turn change) attempts the saves of
 * the reviewed auras it ended its turn in (npc-aura-save.mjs). Called BEFORE runProximityTurnReactions, which advances
 * `lastTurnCombatantId`. Never throws.
 */
export async function runAuraOwnSaves(combat, changes) {
  if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
  try {
    const previousId = combat.previous?.combatantId ?? lastTurnCombatantId.get(combat.id) ?? null;
    const previous = previousId ? combat.combatants?.get?.(previousId) ?? null : null;
    if (!previous) return;
    await loadAuraSaveTable();
    await runAuraEndTurnSaves(combat, previous, auraSaveDeps(combat));
  } catch (err) {
    console.error(`${MODULE_ID} | #2145: aura own saves failed:`, err?.message ?? err);
  }
}

/** #2145: the Foundry-bound steps runAuraEndTurnSaves takes through its deps bag. */
function auraSaveDeps(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  return {
    isActiveGm: isActiveGmClient,
    isModuleCombat,
    auraCenterOf,
    distanceFeet: (center, token) => pf2eDistanceFeet(center, token, gridSize, gridDistanceFt),
    rollNpcAbilitySave,
    rollDamage: async (formula) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(formula);
      await roll.evaluate();
      return roll;
    },
    applyBasicSaveDamage,
    applyCondition: applyConditionWithReactions,
    scheduleRemoval: (c, target, slug, opts) => scheduleConditionRemoval(c, target, slug, opts, { record: recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn }),
    recordExpiry: recordNpcAbilityExpiry,
    chatLine: ({ bearer, aura, creature, outcome, save, dc, applied }) =>
      ChatMessage.create({
        content: game.i18n.format("PF2EDC.Dungeon.Combat.AuraOwnSaveChat", {
          bearer: esc(bearer), aura: esc(aura), creature: esc(creature), result: esc(SAVE_OUTCOME_TEXT[outcome] ?? outcome), save: esc(save), dc, applied: applied ? ` (${esc(applied)})` : "",
        }),
      }),
    whisperGm: whisperGmContent,
  };
}

/**
 * #931: executes a Strike-kind reaction -- marks the reaction used first
 * (never a Strike without the economy recorded), rolls the Strike through
 * `rollAndApplyStrikeAtVariant` (Twisting Tail's -2 through the item's own
 * roll option, or an explicit untyped modifier for an older item without
 * the rule element), announces it, and reports whether it disrupted the
 * triggering move: Twisting Tail on a hit, Wing Rebuff when its push
 * succeeded. Returns `{ outcome, disrupted }`.
 */
export async function executeStrikeReaction(combat, chosen, mover, decision) {
  const { reactor, def, ctx } = chosen;
  await spendReactionFor(combat, reactor, mover, reactionSoundSlot(def), { reactiveStrike: def.id === "reactive-strike" }); // #2236; #3609: Create Opening's extra reaction first
  const extras = { report: {} };
  if (def.rollOption && itemHasRollOptionModifier(ctx.item, def.rollOption)) {
    extras.rollOptions = [def.rollOption];
  } else if (def.penalty) {
    const Modifier = game.pf2e?.Modifier;
    if (typeof Modifier === "function") {
      extras.modifiers = [
        new Modifier({ slug: def.id, label: def.label, modifier: def.penalty, type: "untyped" }),
      ];
    }
  }
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, mover, ctx.actionSlug, 0, extras);
  const disrupted =
    def.disrupts === "hit"
      ? isHitOutcome(outcome)
      : def.disrupts === "push"
        ? extras.report.pushed === true
        : false;
  await postReactionChat(reactor, mover, def, reactionDecisionNote(decision));
  return { outcome, disrupted };
}

/** #931: the Strike-reaction pass for one trigger; returns what ran. */
async function resolveStrikeReactions(combat, mover, event) {
  if (!isModuleCombat(combat)) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const options = collectStrikeReactionOptions(combat, mover, event, gridSize, gridDistanceFt);
  if (!options.length) return [];
  return resolveReactions(combat, { trigger: event.trigger, mover, options }, (chosen, decision) =>
    executeStrikeReaction(combat, chosen, mover, decision),
  );
}

/**
 * #961: executes an actor-derived counter-Strike -- records the reaction
 * first, rolls the named-limb Strike at the triggering creature (with the
 * reaction's own attack penalty, e.g. Tail Lash's -2), announces it, and when
 * it hits applies the "-N penalty to the triggering roll" rider
 * retroactively: if that penalty would have turned the triggering attack's
 * hit into a miss, the result is `{ turnedToMiss, newOutcome }` (the caller
 * drops the attack's damage, the same way an AC-bonus reaction does).
 *
 * #1402: `def.riders` (reviewed override riders):
 *  - `shiftFirst`: Step one square toward the attacker before the Strike (no
 *    reactions); a Step that fails or throws still lets the Strike happen.
 *  - `noMap`: the Strike is always made at the first (no-penalty) variant and
 *    touches no MAP bookkeeping -- as every counter-Strike already does.
 *  - `disruptOnCrit`: a critical-hit Strike disrupts the triggering action
 *    (`disrupted: true`); a triggering hit is then dropped like a turned-to-miss
 *    (`turnedToMiss`, `newOutcome: "failure"`), so every caller that already
 *    drops damage for a turned-to-miss does so here.
 *  - `noRangePenalty` (+ `noRangePenaltyThroughIncrement`): cancels the thrown
 *    Strike's range-increment penalty through that increment.
 *  - `pullFirst` (#1403): pull the target adjacent to the reactor first (Deadly Mandibles); a pull
 *    that moves nothing leaves the reaction unspent and returns `{ performed: false }`.
 * `deps.strideByPosture` and `deps.pullTokenToward` are test seams.
 * Returns `{ outcome, turnedToMiss, newOutcome, disrupted? }`.
 */
export async function executeCounterStrikeReaction(combat, chosen, attacker, decision, deps = {}) {
  const { reactor, def, ctx } = chosen;
  const riders = def.riders ?? {};
  const notes = [];
  // #1403: Deadly Mandibles pulls the creature adjacent BEFORE anything is spent. A pull that moves
  // nothing (no legal adjacent space) spends no reaction and rolls nothing; a target already adjacent
  // needs no pull.
  let outOfReach = false;
  if (riders.pullFirst) {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const distance = chebyshevSquares(reactor.token, attacker.token, gridSize);
    if (distance > 1) {
      const pull = deps.pullTokenToward ?? pullTokenToward;
      let moved = 0;
      try {
        moved = Number((await pull(combat, reactor, attacker, distance - 1))?.movedSquares) || 0;
      } catch (err) {
        console.error(`${MODULE_ID} | #1403: ${reactor?.name}'s ${def?.label} pull failed:`, err?.message ?? err);
      }
      if (moved <= 0) return { performed: false, outcome: null, turnedToMiss: false, newOutcome: ctx.outcome };
      notes.push(`${reactor.name} pulls ${attacker?.name ?? "the creature"} ${moved} square${moved === 1 ? "" : "s"} toward it.`);
      outOfReach = chebyshevSquares(reactor.token, attacker.token, gridSize) > 1;
    }
  }
  await markReactionUsed(combat, reactor.id, combat.round);
  if (outOfReach) {
    notes.push("The creature could not be pulled adjacent, so no Strike is made.");
    await postReactionChat(reactor, attacker, def, reactionDecisionNote(decision, notes.join(" ")));
    return { performed: true, outcome: null, turnedToMiss: false, newOutcome: ctx.outcome };
  }
  if (riders.shiftFirst) {
    try {
      const stride = deps.strideByPosture ?? seam.strideByPosture;
      const moved = await stride(combat, reactor, "approach", attacker, { maxSquares: 1, suppressReactions: true });
      notes.push(moved === "moved" ? `${reactor.name} shifts toward ${attacker?.name ?? "the attacker"}.` : `${reactor.name} could not shift (${moved}).`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1402: ${reactor?.name}'s ${def?.label} Step failed:`, err?.message ?? err);
    }
  }
  const extras = { report: {} };
  const modifiers = [];
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier === "function") {
    if (def.penalty) modifiers.push(new Modifier({ slug: def.id, label: def.label, modifier: def.penalty, type: "untyped" }));
    if (riders.noRangePenalty) {
      const gridSize = combat.scene?.grid?.size ?? 100;
      const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
      const strike = ctx.strike ?? (reactor.actor?.system?.actions ?? []).find((a) => (a.item?.slug ?? a.slug ?? a.label) === ctx.actionSlug);
      const offset = noRangePenaltyOffset(strike, chebyshevSquares(reactor.token, attacker.token, gridSize) * gridDistanceFt, riders.noRangePenaltyThroughIncrement ?? 2);
      if (offset) modifiers.push(new Modifier({ slug: `${def.id}-no-range-penalty`, label: `${def.label} (no range increment penalty)`, modifier: offset, type: "untyped" }));
    }
  }
  if (modifiers.length) extras.modifiers = modifiers;
  if (ctx.strike) extras.strikeAction = ctx.strike;
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, attacker, ctx.actionSlug, 0, extras);
  notes.push(...(await applyRetaliateRiders(riders, { reactor, attacker, outcome }, { applyBasicSaveDamage }))); // #2011: Retaliate's bleed and Impersonating note
  let turnedToMiss = false;
  let newOutcome = ctx.outcome;
  let disrupted = false;
  const penalty = def.retroactivePenalty;
  if (penalty && isHitOutcome(outcome) && isHitOutcome(ctx.outcome)) {
    const total = Number(ctx.attackTotal);
    const dc = Number(ctx.dcValue);
    if (Number.isFinite(total) && Number.isFinite(dc)) {
      const adjusted = degreeOfSuccess(total + penalty.value, dc, ctx.natural);
      notes.push(`Triggering roll ${total} ${penalty.value} = ${total + penalty.value} vs ${dc}.`);
      if (!isHitOutcome(adjusted)) {
        turnedToMiss = true;
        newOutcome = adjusted;
      }
    } else {
      notes.push(`The triggering roll takes a ${penalty.value} ${penalty.type} penalty (roll total unavailable).`);
    }
  }
  // #1403: a skill check is not an attack roll, so there is no total to re-judge. Before the roll the
  // wrapper applies the penalty itself; after the fact (a player's own roll) it is too late for either.
  if (ctx.skillCheck && ctx.afterTheFact) {
    notes.push("The skill check was already rolled on the player's side, so this Strike came too late to apply its penalty or disrupt the action.");
  } else if (ctx.skillCheck && penalty && isHitOutcome(outcome)) {
    notes.push(`The skill check takes a ${penalty.value} ${penalty.type} penalty.`);
  }
  if (riders.disruptOnCrit && outcome === "criticalSuccess" && !(ctx.skillCheck && ctx.afterTheFact)) {
    disrupted = true;
    notes.push("Critical hit: the triggering action is disrupted.");
    if (isHitOutcome(ctx.outcome)) {
      turnedToMiss = true;
      newOutcome = "failure";
    }
  }
  await postReactionChat(reactor, attacker, def, reactionDecisionNote(decision, notes.join(" ")));
  return { outcome, turnedToMiss, newOutcome, ...(riders.disruptOnCrit ? { disrupted } : {}) };
}

/**
 * #1403: runs one chosen actionInReach reaction against a skill check that has NOT been rolled yet
 * (the wrapper awaits this): the reaction is spent and the limb Strike made at the roller. Returns
 * `{ penalty, cancel }` for the wrapper -- `penalty` is the def's "-N circumstance penalty to the
 * triggering roll" as a modifier descriptor when the Strike hit (Tail Lash; null for Wrappings Lash),
 * `cancel` is true when a critical hit disrupted the action (Wrappings Lash). A miss changes nothing.
 */
export async function commitSkillCheckReaction(combat, chosen, roller, _check, _context) {
  const { def } = chosen;
  const result = await executeCounterStrikeReaction(
    combat,
    { ...chosen, ctx: { ...chosen.ctx, skillCheck: true, outcome: null } },
    roller,
    { source: "policy", rationale: null },
  );
  const retro = def.retroactivePenalty;
  const penalty =
    retro && isHitOutcome(result.outcome)
      ? { slug: def.id, label: def.label, modifier: Number(retro.value), type: retro.type ?? "circumstance" }
      : null;
  return { penalty, cancel: result.disrupted === true };
}

/**
 * #1403: the fallback for a skill check the Check.roll wrapper never saw -- a player's own roll on a
 * player client (the wrapper's commit writes the combat flag, so it is GM-only). From the chat card,
 * the reaction's Strike still happens, but AFTER the fact: it can apply no -2 and cancel nothing, and
 * its chat note says so. A check the wrapper already answered carries SKILL_REACTION_HANDLED_OPTION
 * and is skipped. Active GM only; registered against `createChatMessage` in module.mjs.
 */
export async function handleSkillCheckForReactions(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "skill-check") return;
  const options = Array.from(context.options ?? []);
  if (options.includes("secret") || options.includes(SKILL_REACTION_HANDLED_OPTION)) return;
  if (!isActionSkillCheck(options, context.action)) return;
  const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's roll
  if (!found0 || found0.combatant.isDefeated) return;
  const { combat, combatant: roller } = found0;
  try {
    const found = collectActionInReachSkillOptions(combat, roller, { type: context.type, options, action: context.action ?? null, slug: null });
    if (!found.length) return;
    await resolveReactions(combat, { trigger: "actionInReach", mover: roller, options: found }, (chosen, decision) =>
      executeCounterStrikeReaction(combat, { ...chosen, ctx: { ...chosen.ctx, skillCheck: true, afterTheFact: true, outcome: null } }, roller, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1403: skill-check reaction fallback failed:`, err?.message ?? err);
  }
}

/**
 * #1893: `createChatMessage`, active GM only: a creature's Escape skill check (the system action's card, roll
 * option `action:escape`; an unarmed Escape is an attack roll and is not a skill check) that critically failed
 * gives the creature holding it its Savage / Tear Flesh Strike. Registered against `createChatMessage` in
 * module.mjs. Never throws.
 */
export async function handleEscapeCritFail(message) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check") return;
    if (!Array.from(context.options ?? []).includes("action:escape") && context.action !== "escape") return;
    if (context.outcome != null && context.outcome !== "criticalFailure") return;
    const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's roll
    const combat = found0?.combat;
    const roller = found0?.combatant;
    if (!roller || roller.isDefeated) return;
    if (message.id) {
      if (escapeCardsHandled.has(message.id)) return;
      escapeCardsHandled.add(message.id);
      if (escapeCardsHandled.size > 200) escapeCardsHandled.delete(escapeCardsHandled.values().next().value);
    }
    const found = collectEscapeCritFailOptions(combat, roller, { outcome: context.outcome ?? null, roll: message.rolls?.[0] ?? null });
    if (!found.length) return;
    await resolveReactions(combat, { trigger: "escapeCritFail", mover: roller, options: found }, (chosen, decision) =>
      executeCounterStrikeReaction(combat, chosen, roller, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1893: escape-critical-failure reaction failed:`, err?.message ?? err);
  }
}

/**
 * #2312: executes the Long-horned Bison's Toss: the reactor Shoves the creature that ended its movement within reach of its horn, through
 * the module's own maneuver check (Athletics against the target's Fortitude DC) and RAW Shove outcome. A reaction, not the bison's turn, so no
 * multiple attack penalty; "can't Stride after the creature" is a card note. `deps.check(reactor, target)` -> degree | null and
 * `deps.apply(reactor, target, degree)` -> text are test seams. Never throws. Returns `{ performed, outcome? }`.
 */
export async function executeShoveReaction(combat, chosen, target, decision, deps = {}) {
  const { reactor, def } = chosen;
  try {
    if (getReactionUsed(combat, reactor.id, combat.round)) return { performed: false };
    const check = deps.check ?? ((r, t) => withDialogsSuppressed(() => runManeuverCheck("shove", r, t, {})));
    const apply = deps.apply ?? ((r, t, outcome) => applyManeuverOutcome("shove", combat, r, t, outcome));
    await markReactionUsed(combat, reactor.id, combat.round);
    const outcome = await check(reactor, target);
    const text = outcome ? (await apply(reactor, target, outcome)) || "no effect" : "no result";
    const hit = outcome === "success" || outcome === "criticalSuccess";
    const stride = hit ? ` ${reactor.name} can't Stride after ${target.name}.` : "";
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `Shove ${target.name}: ${outcome ?? "no result"} (${text}).${stride}`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #2312: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #2312: executes the Beheaded Bison's Toss after its own damaging horn Strike: Athletics against the target's Fortitude DC
 * (`target.actor.saves.fortitude.dc.value`); a success or critical success moves the target to the cell `pickTossCell` chooses (flanked by the
 * bison's allies when possible), as a forced move (the token is displaced, then the drop-offs and hazards of the new cell apply); a failure,
 * a critical failure or no free cell leaves it. The reaction is spent once the roll is made. An unreadable DC runs nothing and spends nothing.
 * `deps`: rollSkill(actor, skill, dc), freeCells(combat, reactor, target, reach), allies(combat, reactor), place(target, cell),
 * hazards(combat, target, steps) are test seams. Never throws. Returns `{ performed, moved? }`.
 */
export async function executeTossMove(combat, chosen, decision, deps = {}) {
  const { reactor, def, ctx } = chosen;
  try {
    const target = ctx.target;
    const dc = Number(target?.actor?.saves?.fortitude?.dc?.value);
    if (!target?.token || !Number.isFinite(dc)) return { performed: false };
    if (getReactionUsed(combat, reactor.id, combat.round)) return { performed: false };
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const horn = (reactor.actor?.system?.actions ?? []).find((a) => (a.item?.slug ?? a.slug) === (ctx.limb ?? def.limb));
    const reach = horn ? actionReachSquares(horn, gridFeet) : 1;
    const rollSkill = deps.rollSkill ?? rollSkillAgainstDc;
    await markReactionUsed(combat, reactor.id, combat.round);
    const rolled = await rollSkill(reactor.actor, "athletics", dc);
    const moves = rolled?.degree === "success" || rolled?.degree === "criticalSuccess";
    let cell = null;
    if (moves) {
      const free = (deps.freeCells ?? tossFreeCells)(combat, reactor, target, reach);
      const allies = (deps.allies ?? ((c, r) => combatantAllies(c, r).map((a) => tokenCell(a.token, gridSize))))(combat, reactor);
      cell = pickTossCell(free, { reactor: tokenCell(reactor.token, gridSize), target: tokenCell(target.token, gridSize), allies });
    }
    let line;
    if (!rolled) line = `${reactor.name}'s Athletics check could not be rolled: ${target.name} stays.`;
    else if (!moves) line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: ${target.name} stays in place.`;
    else if (!cell) line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: no free space within reach, ${target.name} stays.`;
    else {
      await (deps.place ?? ((t, c) => walkTokenThroughSteps(t.token, [c], gridSize)))(target, cell);
      const notes = await (deps.hazards ?? ((cb, t, steps) => resolveForcedMoveHazards(cb, t, steps, forcedMoveHazardDeps(cb))))(combat, target, [cell]);
      line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: ${target.name} is tossed to another space within reach.${notes.length ? ` ${notes.join(" ")}` : ""}`;
    }
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, line));
    return { performed: true, moved: !!cell };
  } catch (err) {
    console.error(`${MODULE_ID} | #2312: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1646: executes a `saveCondition` reaction (Petrifying Glance): the target
 * attempts the item's own Fortitude save (DC read from its first inline
 * `@Check`), and a failure or critical failure applies the def's conditions
 * (Slowed 1 for 60 s tagged `petrifyingGaze`, so Petrifying Gaze can read it).
 * With no readable DC nothing is rolled and the reaction is not spent. A
 * success or critical success applies nothing. Never throws. Returns
 * `{ performed, outcome? }`. `deps.rollSave` / `deps.applyDegree` are test seams.
 */
export async function executeSaveConditionReaction(combat, chosen, target, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const applyDegree = deps.applyDegree ?? applyNpcAbilityDegree;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(String(item?.system?.description?.value ?? ""));
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    if (!Number.isFinite(dc)) return { performed: false };
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = {
      save: def.saveCondition.save,
      dc,
      traits: [...(item.system?.traits?.value ?? [])],
      rollOptions: [],
      area: false,
    };
    const rolled = await rollSave(reactor, target, item, descriptor);
    const outcome = rolled?.outcome ?? null;
    let result = "no result";
    if (outcome === "failure" || outcome === "criticalFailure") {
      result = await applyDegree(
        combat,
        reactor,
        item,
        target,
        { none: false, conditions: def.saveCondition.failureConditions, penalties: [], immuneSeconds: null },
        { dc },
      );
    } else if (outcome) {
      result = "no effect";
    }
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `${target.name}: ${outcome ?? "no result"} vs DC ${dc} (${result}).`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1646: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/** #1402: one attack-triggered reaction's executor: a save-damage reaction (Boiling Blood,
 * Hell's Sting) runs its own save; every other one is a counter-Strike. */
function executeAttackTriggeredReaction(combat, chosen, attacker, decision) {
  if (chosen.def.shape === "saveEffectWithDamage") return executeSaveEffectWithDamageReaction(combat, chosen, attacker, decision); // #1888
  if (chosen.def.shape === "strideStrike") return executeStrideStrikeReaction(combat, chosen, attacker, decision); // #1898
  return chosen.def.shape === "saveDamage"
    ? executeSaveDamageReaction(combat, chosen, attacker, decision)
    : executeCounterStrikeReaction(combat, chosen, attacker, decision);
}

/**
 * #1402: executes a `saveDamage` reaction (Boiling Blood, Hell's Sting): the attacker rolls the
 * item's own save (DC from its first inline `@Check`, dice and type from its `@Damage`, both per
 * creature) and takes basic-save damage -- double on a critical failure, full on a failure, half
 * on a success, none on a critical success -- rolled as a PF2e damage roll and applied through
 * the module's damage funnel (ally protection, then `applyDamage`, so the attacker's
 * resistances and weaknesses apply). With `def.saveDamage.holyWorse` (Hell's Sting) a creature
 * with the `holy` trait uses the outcome one degree worse than it rolled. An unreadable DC or
 * formula runs nothing and does not spend the reaction. Never throws.
 * Returns `{ performed, outcome? }`. `deps.rollSave` / `deps.rollDamage` are test seams.
 */
export async function executeSaveDamageReaction(combat, chosen, attacker, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const text = String(item?.system?.description?.value ?? "");
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(text);
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    const damageMatch = /@Damage\[(\d+d\d+)\[([a-z-]+)\]\]/i.exec(text);
    if (!Number.isFinite(dc) || !damageMatch) return { performed: false };
    const formula = `${damageMatch[1]}[${damageMatch[2].toLowerCase()}]`;
    const spec = def.saveDamage ?? {};
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = { save: spec.save, dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [], area: false };
    const rolled = await rollSave(reactor, attacker, item, descriptor);
    let outcome = rolled?.outcome ?? null;
    const notes = [];
    if (outcome && spec.holyWorse && hasTrait(attacker.actor, "holy")) {
      const worse = degreeOneWorse(outcome);
      if (worse !== outcome) notes.push(`Holy: ${outcome} counts as ${worse}.`);
      outcome = worse;
    }
    const multiplier = outcome ? (BASIC_SAVE_MULTIPLIER[outcome] ?? 0) : 0;
    let dealt = null;
    if (multiplier > 0) {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const base = await new DamageRollClass(formula).evaluate();
      const scaled = multiplier === 1 ? base : await base.alter(multiplier, 0);
      dealt = scaled.total ?? null;
      const protection = await resolveAllyProtection(combat, reactor, attacker, { incomingDamage: Number(scaled.total) || 0 });
      await applyDamageWithProtection(attacker.actor, { damage: scaled, token: attacker.token, outcome }, protection);
      await seam.applyDefeatIfReducedToZero(attacker);
    }
    await postReactionChat(
      reactor,
      attacker,
      def,
      reactionDecisionNote(decision, `${attacker.name}: ${outcome ?? "no result"} vs DC ${dc} (${formula}${dealt != null ? `, ${dealt} before resistances` : ", no damage"}). ${notes.join(" ")}`.trim()),
    );
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1888: executes a `saveEffectWithDamage` reaction (Trip Up, Gimmerling and Werendegar): the
 * triggering creature attempts the item's own Reflex save (DC from its first inline `@Check`, dice
 * and type from its first `@Damage`). By degree: critical success nothing; success Off-Guard until
 * the start of its next turn; failure the damage and the same Off-Guard; critical failure the
 * damage, the Off-Guard and Prone. The damage is rolled as a PF2e damage roll and applied through
 * the module's damage funnel (ally protection, then `applyDamage`, so resistances apply), then
 * defeat is checked. Off-Guard is timed with `scheduleConditionRemoval` (only when this call
 * applied it, so an Off-Guard the target already had is never removed early); Prone has no timer.
 * An unreadable DC or formula runs nothing and does not spend the reaction. Never throws.
 * Returns `{ performed, outcome? }`. `deps.rollSave` / `deps.rollDamage` / `deps.applyCondition`
 * are test seams.
 */
export async function executeSaveEffectWithDamageReaction(combat, chosen, target, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const applyCondition = deps.applyCondition ?? applyNpcAbilityCondition;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const text = String(item?.system?.description?.value ?? "");
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(text);
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    const damageMatch = /@Damage\[(\d+d\d+)\[([a-z-]+)\]\]/i.exec(text);
    if (!Number.isFinite(dc) || !damageMatch) return { performed: false };
    const formula = `${damageMatch[1]}[${damageMatch[2].toLowerCase()}]`;
    const spec = def.saveEffectWithDamage ?? {};
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = { save: spec.save ?? "reflex", dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [], area: false };
    const rolled = await rollSave(reactor, target, item, descriptor);
    const outcome = rolled?.outcome ?? null;
    const takesDamage = outcome === "failure" || outcome === "criticalFailure";
    const offGuard = takesDamage || outcome === "success";
    const prone = outcome === "criticalFailure";
    let dealt = null;
    if (takesDamage) {
      const damage = deps.rollDamage
        ? await deps.rollDamage(formula)
        : await new (CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"))(formula).evaluate();
      dealt = damage?.total ?? null;
      const protection = await resolveAllyProtection(combat, reactor, target, { incomingDamage: Number(damage?.total) || 0 });
      await applyDamageWithProtection(target.actor, { damage, token: target.token, outcome }, protection);
      await seam.applyDefeatIfReducedToZero(target);
    }
    const applied = [];
    if (offGuard && !target.isDefeated) {
      if (await applyCondition(target.actor, { slug: "off-guard" })) {
        applied.push("Off-Guard until the start of its next turn");
        await scheduleConditionRemoval(
          combat,
          target,
          "off-guard",
          { until: "startOfNextTurn", source: def.label },
          { record: recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn },
        );
      } else {
        applied.push("already Off-Guard");
      }
    }
    if (prone && !target.isDefeated) {
      if (await applyCondition(target.actor, { slug: "prone" })) applied.push("knocked Prone");
      else applied.push("already Prone");
    }
    const result = [
      `${takesDamage ? `${formula}${dealt != null ? `, ${dealt} before resistances` : ""}` : "no damage"}`,
      applied.join(", ") || "no condition",
    ].join("; ");
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `${target.name}: ${outcome ?? "no result"} vs DC ${dc} (${result}).`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1888: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1898: executes a `strideStrike` reaction (Opportune Dodge): Strides up to 20 feet (or the reactor's Speed if
 * less) and Strikes once at any point of it, the triggering creature first, at the normal multiple attack
 * penalty; the Strike also counts toward the penalty on the reactor's next turn (npc-opportune-dodge.mjs's
 * `mapCarry` flag). The Stride triggers reactions as any Stride does. The loop is npc-move-trailing.mjs's
 * runMoveStrikes; the reaction is spent only when a Strike can be made. Never throws.
 * Returns `{ performed }`.
 */
export async function executeStrideStrikeReaction(combat, chosen, attacker, decision) {
  const { reactor, def } = chosen;
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    let actions = [];
    const result = await runStrideStrikeReaction(
      { spec: def.strideStrike ?? {}, opponents: [attacker, ...detectableOpponents(combat, reactor).filter((c) => c.id !== attacker.id)] },
      {
        gridDistanceFt,
        speedFeet: () => moverSpeedsOf(reactor.actor).land ?? 0,
        strikeableActions: () => (actions = npcMoveStrikeActions(reactor.actor, [], gridDistanceFt)),
        startReaches: (opponent) => !!npcMoveStrikeFrom(combat, reactor, opponent, tokenCell(reactor.token, gridSize), actions, gridSize),
        planRoute: (posture, squares) => {
          const walk = planPostureWalk(combat, reactor, posture, attacker, squares, { straightLine: false, mode: "land" });
          return walk.status === "ok" ? { start: walk.start, steps: walk.waypoint.steps } : null;
        },
        canStrikeFrom: (cell, opponent) => npcMoveStrikeFrom(combat, reactor, opponent, cell, actions, gridSize),
        walk: async (from, steps) => {
          await setMoverElevation(reactor, "land");
          const walked = await walkNpcMoveSteps(combat, reactor, from, steps, gridSize, { suppressReactions: false });
          return { disrupted: walked.disrupted, cell: tokenCell(reactor.token, gridSize) };
        },
        strike: (opponent, action) => rollAndApplyStrikeAtVariant(combat, reactor, opponent, action.slug, 0),
        isDown: () => reactor.isDefeated === true,
        markUsed: () => markReactionUsed(combat, reactor.id, combat.round),
        writeCarry: (increments) => writeMapCarry(combat, reactor, increments, MODULE_ID),
      },
    );
    if (!result.performed) return { performed: false };
    const names = (result.strikeRecords ?? []).map((r) => resolveCombatantName(combat, r.targetId));
    const text = `${result.attacks ? `Strikes ${names.join(", ")} and ` : ""}Strides${result.moveStatus === "disrupted" ? " (disrupted)" : ""} up to ${def.strideStrike?.maxFeet ?? 20} feet.`;
    await postSelfReactionChat(reactor, def, text, reactionDecisionNote(decision, result.note));
    return { performed: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1898: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1027: Slink -- "The viper Strides, Climbs, or Swims up to 10 feet (or up to
 * the relevant Speed, if that Speed is less than 10 feet). It must end its
 * movement in a location that isn't within 5 feet of a foe. This movement
 * doesn't trigger reactions." A capped retreat from `attacker` (the creature
 * that ended its movement beside the reactor) through the real movement
 * pipeline, using the first mode listed that the reactor has a Speed for
 * (Stride, then Climb, then Swim). The reaction is spent only when the reactor
 * actually moved: with no Speed or no legal square it is simply not used.
 * Returns `{ moved }`. Never throws.
 */
// quoted on purpose (#2728): tools/combat-symbol-graph.mjs counts a bare `strideByPosture` key as a reference to the symbol and would re-create the recursive component
export async function executeEscapeMove(combat, reactor, attacker, def, { "strideByPosture": strideFn = seam.strideByPosture } = {}) {
  try {
    const move = def.move;
    const speeds = moverSpeedsOf(reactor.actor);
    const mode = (move.modes ?? ["land"]).find((m) => speeds[m] > 0);
    if (!mode) return { moved: false, reason: "no-speed" };
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const result = await strideFn(combat, reactor, "retreat", attacker, {
      maxSquares: Math.floor(move.maxFeet / gridDistanceFt),
      mode,
      suppressReactions: move.suppressReactions === true,
      endFoeFreeSquares: Math.floor((move.endsFoeFreeFeet ?? 0) / gridDistanceFt),
    });
    if (result !== "moved" && result !== "disrupted") return { moved: false, reason: result };
    await markReactionUsed(combat, reactor.id, combat.round);
    const verb = mode === "land" ? "Strides" : mode === "climb" ? "Climbs" : "Swims";
    await postSelfReactionChat(reactor, def, `${verb} away from ${attacker?.name ?? "the creature"}; this movement triggers no reactions.`);
    return { moved: true, mode };
  } catch (err) {
    console.error(`${MODULE_ID} | #1027: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { moved: false, reason: "error" };
  }
}

/**
 * #961: attack-triggered counter-Strikes against an attack this module
 * rolled itself (an AI attacker's Strike): run inline after the attack
 * resolved. Returns the outcome the rest of the Strike resolves with (a
 * retroactive penalty may turn the hit into a miss). Never throws.
 */
async function applyOtherTriggeredReactions(combat, attacker, target, attackMessage, outcome) {
  try {
    if (!isStrikeOrImpulseAttackMessage(attackMessage)) return outcome; // #3011: a blast's rows are filtered by onImpulseAttack in the collector
    const options = collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome, { allowPlayers: true });
    if (!options.length) return outcome;
    const ran = await resolveReactions(
      combat,
      { trigger: "attackedInReach", mover: attacker, options },
      (chosen, decision) => seam.executeAttackTriggeredReaction(combat, chosen, attacker, decision),
    );
    return ran.find((r) => r.result?.turnedToMiss)?.result.newOutcome ?? outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #961: attack-triggered reaction check failed:`, err?.message ?? err);
    return outcome;
  }
}

/**
 * #961: the same pass for a human player's Strike (the system rolled it, so
 * this runs from its chat message). A retroactive penalty that turns the hit
 * into a miss is recorded in `reactionAttackMisses` so the paired damage roll
 * is skipped, exactly like #931's AC-bonus reactions. Active GM only;
 * registered against `createChatMessage` in module.mjs.
 */
export async function handleAttackRollForOtherReactions(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" || context.action !== "strike") return;
  const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's attack
  if (!found0 || found0.combatant.isDefeated) return;
  const { combat, combatant: attacker } = found0;
  if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;
  const targetTokenId = context.target?.token?.split(".").pop();
  const target = targetTokenId ? combatantForTokenId(combat, targetTokenId) : null; // #3495

  const prior = message.id ? attackReactionsInFlight.get(message.id) : null;
  const work = (async () => {
    if (prior) await prior;
    const options = collectOtherTriggeredOptions(combat, attacker, target, message, context.outcome);
    if (!options.length) return;
    await resolveReactions(
      combat,
      { trigger: "attackedInReach", mover: attacker, options },
      async (chosen, decision) => {
        const result = await executeAttackTriggeredReaction(combat, chosen, attacker, decision);
        if (result.turnedToMiss && message.id) {
          const misses = combat.getFlag(MODULE_ID, "reactionAttackMisses") ?? {};
          await combat.setFlag(MODULE_ID, "reactionAttackMisses", {
            ...misses,
            [message.id]: { reactorId: chosen.reactor.id, defId: chosen.def.id, round: combat.round },
          });
        }
        return result;
      },
    );
  })().catch((err) =>
    console.error(`${MODULE_ID} | #961: attack-roll reaction check failed:`, err?.message ?? err),
  );
  if (message.id) attackReactionsInFlight.set(message.id, work);
  try {
    await work;
  } finally {
    if (message.id && attackReactionsInFlight.get(message.id) === work) attackReactionsInFlight.delete(message.id);
  }
}

/**
 * #1030: Iron Command. RAW: "An enemy in your champion's aura damages you."
 * The enemy chooses Kneel (drops Prone as a free action) or Refuse (the
 * champion deals it `ironCommandDice(level)`d6 mental damage, no save), and
 * either way the champion's Strikes against it deal extra spirit damage until
 * the end of the champion's next turn. The reaction is spent now; the
 * choice, its effect and the extra-damage effect run in the returned `after`
 * step, i.e. after the triggering damage applied (nothing about Iron Command
 * changes that damage). A champion the damage dropped to 0 HP does not
 * resolve it. The mental damage is applied with `actor.applyDamage` and no
 * `item`, so the #963 wrapper ignores it (no champion reaction re-entry).
 * A creature that cannot choose (mindless/unconscious/...) Refuses: Iron
 * Command is silent on this, so the module applies Glimpse of Redemption's
 * explicit rule to both.
 */
async function executeIronCommand(combat, chosen, attacker, decision, level) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  const after = async () => {
    const hp = Number(reactor.actor?.system?.attributes?.hp?.value);
    if (reactor.isDefeated || isDownedCharacter(reactor) || (Number.isFinite(hp) && hp <= 0)) return;
    if (!attacker?.actor) return;
    const notes = [];
    const outcome = await chooseEnemyOutcome({
      combat,
      reaction: def.id,
      reactor,
      enemy: attacker,
      options: [
        { id: "kneel", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceKneel") },
        { id: "refuse", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceRefuse") },
      ],
      inputs: { level, ...mentalDamageProfile(attacker.actor) },
    });
    if (outcome.choice === "kneel") {
      try {
        if (!troopPresent(attacker.actor, "prone", { rethrow: true })) await attacker.actor.increaseCondition("prone");
        notes.push(`${attacker.name} kneels (${outcome.source}) and drops Prone.`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1030: Iron Command Kneel failed:`, err?.message ?? err);
        notes.push(`${attacker.name} kneels (${outcome.source}); Prone could not be applied -- apply it manually.`);
      }
    } else {
      try {
        const dice = ironCommandDice(level);
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(`${dice}d6[mental]`);
        await roll.evaluate();
        await attacker.actor.applyDamage({ damage: roll, token: attacker.token });
        await seam.applyDefeatIfReducedToZero(attacker);
        notes.push(`${attacker.name} refuses (${outcome.source}) and takes ${roll.total} mental damage (${dice}d6, no save).`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1030: Iron Command mental damage failed:`, err?.message ?? err);
        notes.push(`${attacker.name} refuses (${outcome.source}); the mental damage could not be applied -- apply it manually.`);
      }
    }
    const marked = await applyIronCommandExtraDamage(reactor, attacker, ctx.item);
    notes.push(
      marked
        ? `${reactor.name}'s Strikes against ${attacker.name} deal extra spirit damage until the end of their next turn.`
        : "The extra spirit damage effect could not be applied -- apply the extra damage manually.",
    );
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      target: esc(attacker.name ?? "the attacker"),
    });
    await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, notes.join(" "))) });
  };
  return { resistance: 0, negate: false, after };
}

/**
 * #1030: Liberating Step's "break free" -- ONE effect, save first. If the ally
 * carries a module-recorded save-bearing restriction (the `restrictActions`
 * marker of #987, the only save-outcome store with a save descriptor) a new
 * save is rolled against it and a success removes the marker; otherwise the
 * ally attempts to Escape the `grab` as a free action: the better of
 * Athletics and Acrobatics against the grab's own Escape DC, else the
 * grabber's Athletics DC. A success releases exactly that grab (record and
 * Grabbed/Restrained). Anything else (Paralyzed, Immobilized by an effect
 * the module does not track) is not modeled: nothing is attempted and the
 * text says so. `deps`: `rollSave`, `rollSkill` for tests. Never throws.
 * Returns `{ freed, text }`.
 */
export async function attemptEscapeFromGrab(combat, ally, grab, deps = {}) {
  try {
    const restriction = restrictionFor(ally.actor);
    if (restriction?.dc != null) {
      const rollSave = deps.rollSave ?? rollSaveWithReactions;
      const outcome = await rollSave(combat, ally, ally, restriction.save, restriction.dc);
      if (outcome === "success" || outcome === "criticalSuccess") {
        await ally.actor.deleteEmbeddedDocuments("Item", [restriction.effectId]);
        return { freed: true, text: `${ally.name} breaks free of ${restriction.abilityName} (${restriction.save} save, ${outcome}).` };
      }
      return { freed: false, text: `${ally.name} is still held by ${restriction.abilityName} (${restriction.save} save, ${outcome ?? "no result"}).` };
    }
    if (!grab) {
      return { freed: false, text: `${ally.name} is held by an effect the module does not track; nothing was attempted -- resolve the escape manually.` };
    }
    const grabber = Array.from(combat.combatants ?? []).find((c) => c.id === grab.grabberId) ?? null;
    const dc = grabEscapeDc(grabber, grab);
    if (!Number.isFinite(dc)) {
      return { freed: false, text: `${ally.name}'s Escape DC could not be determined -- resolve the escape manually.` };
    }
    const skills = ["athletics", "acrobatics"]
      .map((slug) => ({ slug, stat: ally.actor?.skills?.[slug] }))
      .filter((s) => s.stat);
    skills.sort((a, b) => Number(b.stat.mod ?? b.stat.check?.mod ?? 0) - Number(a.stat.mod ?? a.stat.check?.mod ?? 0));
    const best = skills[0];
    if (!best) return { freed: false, text: `${ally.name} has no Athletics or Acrobatics to Escape with.` };
    let outcome;
    if (deps.rollSkill) outcome = await deps.rollSkill(ally, best.slug, dc);
    else {
      await best.stat.roll({ dc: { value: dc }, createMessage: true, skipDialog: true }); // #3196: no check dialog
      outcome = game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
    }
    if (outcome === "success" || outcome === "criticalSuccess") {
      await releaseGrab(combat, { id: grab.grabberId }, { targetId: ally.id }); // #1865: only this captive
      return { freed: true, text: `${ally.name} Escapes (${best.slug} vs DC ${dc}, ${outcome}).` };
    }
    return { freed: false, text: `${ally.name} fails to break free (${best.slug} vs DC ${dc}, ${outcome ?? "no result"}); still grabbed.` };
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: Escape attempt failed:`, err?.message ?? err);
    return { freed: false, text: `${ally.name}'s escape attempt failed to resolve -- resolve it manually.` };
  }
}

/**
 * #1030: executes Liberating Step. RAW: the ally breaks free (a new save
 * against one effect that allows one, or Escape from one effect, as a free
 * action), gains 2 + level resistance against the triggering damage when the
 * trigger was damage, and -- if it can move -- Steps as a free action even if
 * it did not need to escape. The Step is a 1-square retreat from the enemy
 * (the same policy Slink uses: the legal square farthest from it; none ->
 * stays) that triggers no reactions. A failed Escape or Step still spends the
 * reaction and is reported. Returns `{ resistance, negate: false, after: null }`.
 * `deps.strideFn` overrides the movement for tests. Never throws.
 */
export async function executeLiberatingStep(combat, chosen, attacker, target, decision, trigger = "damage", deps = {}) {
  const { reactor, def } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  const level = reactor.actor?.system?.details?.level?.value ?? reactor.actor?.level;
  const resistance = trigger === "damage" ? championAllyResistance(level) : 0;
  const notes = [];
  if (resistance) notes.push(`${target.name} resists ${resistance} against the triggering damage.`);
  const freeing = await attemptEscapeFromGrab(combat, target, grabHolding(combat, target, attacker?.id), deps);
  notes.push(freeing.text);
  const stillHeld = actorHasAnyConditionOf(target.actor, IMMOBILIZING_CONDITION_SLUGS);
  if (stillHeld) {
    notes.push(`${target.name} cannot Step while still held.`);
  } else if (!Object.keys(moverSpeedsOf(target.actor)).length) {
    notes.push(`${target.name} has no Speed to Step with.`);
  } else {
    try {
      const strideFn = deps.strideFn ?? seam.strideByPosture;
      const result = await strideFn(combat, target, "retreat", attacker, { maxSquares: 1, suppressReactions: true });
      notes.push(result === "moved" || result === "disrupted" ? `${target.name} Steps away.` : `${target.name} has no legal square to Step to and stays put.`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1030: Liberating Step's Step failed:`, err?.message ?? err);
      notes.push(`${target.name}'s Step could not be resolved -- move them one square by hand.`);
    }
  }
  try {
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      target: esc(attacker?.name ?? "the attacker"),
    });
    await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, notes.join(" "))) });
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: Liberating Step chat note failed:`, err?.message ?? err);
  }
  return { resistance, negate: false, after: null };
}

/**
 * #1030: the grab trigger -- "an enemy grabs or restrains your ally" -- run
 * from `recordGrab` through `onGrabRecorded` once the record is stored.
 * Offers Liberating Step to the champions whose aura holds the ally (AI
 * characters only), skipped when another champion reaction is already
 * resolving. Never throws.
 */
export async function handleAllyGrabbed(combat, grabber, target, deps = {}) {
  if (inChampionReaction) return;
  inChampionReaction = true;
  try {
    if (!isModuleCombat(combat)) return;
    const options = collectAllyGrabOptions(combat, grabber, target);
    if (!options.length) return;
    await resolveReactions(combat, { trigger: "enemyGrabsAlly", mover: grabber, options }, (chosen, decision) =>
      executeLiberatingStep(combat, chosen, grabber, target, decision, "grab", deps),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: grab reaction failed:`, err?.message ?? err);
  } finally {
    inChampionReaction = false;
  }
}

/** #1030: wires `handleAllyGrabbed` to `recordGrab` (active GM client only);
 * called once at `ready`. Returns the unsubscribe function. */
export function registerChampionGrabReactions() {
  return onGrabRecorded(async (combat, grabber, target) => {
    if (!isActiveGmClient()) return;
    await handleAllyGrabbed(combat, grabber, target);
  });
}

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
 * #1403: wires the reactorGrabs reactions to `recordGrab` (active GM client only); called once at
 * `ready`, beside registerChampionGrabReactions. `recordGrab` notifies observers on EVERY call,
 * including a re-record of the same grab, so each grab (grabber, target, round) is answered once.
 * Returns the unsubscribe function.
 */
export function registerNpcGrabReactions() {
  const answered = new Set();
  return onGrabRecorded(async (combat, grabber, target) => {
    if (!isActiveGmClient()) return;
    const key = `${combat.id}:${grabber.id}:${target.id}:${combat.round}`;
    if (answered.has(key)) return;
    if (answered.size > 200) answered.clear();
    answered.add(key);
    try {
      const limb = grabLimbOf(combat, grabber.id, target.id); // #1865: the entry for this target
      const options = [...collectGrabReactorOptions(combat, grabber, target, limb), ...(await collectFastSwallowOptions(combat, grabber, target, limb))];
      if (!options.length) return;
      await resolveReactions(combat, { trigger: "reactorGrabs", mover: target, options }, (chosen, decision) =>
        chosen.def.shape === "useAbility"
          ? executeFastSwallowReaction(combat, chosen, target, decision)
          : executeCounterStrikeReaction(combat, chosen, target, decision),
      );
    } catch (err) {
      console.error(`${MODULE_ID} | #1403: grab reaction failed:`, err?.message ?? err);
    }
  });
}

/**
 * #962: executes Retributive Strike / Flash of Grandeur -- records the
 * reaction first, then the counter-effect (Retributive Strike's melee Strike
 * at the enemy when in reach; Flash of Grandeur's Revealing Light), then
 * announces it. The ally's resistance (2 + the champion's level) is NOT
 * applied here: it reduces only the triggering damage, which the caller
 * applies once with the returned `resistance`. Returns `{ resistance }`.
 */
export async function executeAllyProtection(combat, chosen, attacker, target, decision) {
  // #1030: anything this reaction does (a Strike with a Grab rider, ...) must
  // not start another champion reaction.
  const outer = inChampionReaction;
  inChampionReaction = true;
  try {
    return await seam.executeAllyProtectionBody(combat, chosen, attacker, target, decision);
  } finally {
    inChampionReaction = outer;
  }
}

/** #1030: set while a champion reaction (or the grab trigger) is resolving, so
 * a reaction caused by one never starts another. */
let inChampionReaction = false;

async function executeAllyProtectionBody(combat, chosen, attacker, target, decision) {
  const { reactor, def, ctx } = chosen;
  if (def.kind === "allyFree") return executeLiberatingStep(combat, chosen, attacker, target, decision, ctx.trigger ?? "damage");
  await markReactionUsed(combat, reactor.id, combat.round);
  const level = reactor.actor?.system?.details?.level?.value ?? reactor.actor?.level;
  if (def.kind === "selfChoice") return executeIronCommand(combat, chosen, attacker, decision, level);
  let resistance = ctx.resistance ?? championAllyResistance(level); // #1887: an NPC protector's own number
  let negate = false;
  let after = null;
  const notes = [`${target.name} resists ${resistance} against the triggering damage.`];
  if (def.kind === "allyProtectChoice") {
    // #1030: Glimpse of Redemption -- the enemy chooses. Repent: the ally is
    // unharmed by the triggering damage (negated). Refuse: the usual 2 + level
    // resistance and, once the damage has applied, Enfeebled 2 on the enemy
    // until the end of its next turn.
    const hp = target.actor?.system?.attributes?.hp;
    const incoming = Number(ctx.incomingDamage) || 0;
    const allyHp = Number(hp?.value);
    // forfeitedDamage: the damage the enemy gives up by repenting -- capped by
    // what the ally could actually lose. `incomingDamage` is 0 on a seam that
    // cannot supply the damage total, which the policy treats as Repent.
    const forfeitedDamage = Number.isFinite(allyHp) ? Math.min(incoming, allyHp + (Number(hp?.temp) || 0)) : incoming;
    const enfeebled = ctx.glimpse?.enfeebled ?? 2; // #1887: the item's own Enfeebled value (the champion's is 2)
    const choiceOutcome = await chooseEnemyOutcome({
      combat,
      reaction: def.enemyChoice === "glimpse" ? "glimpse-of-redemption" : def.id, // #1887: the NPC row shares the policy
      reactor,
      enemy: attacker,
      ally: target,
      options: [
        { id: "repent", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceRepent") },
        { id: "refuse", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceRefuse") },
      ],
      inputs: { forfeitedDamage },
    });
    if (choiceOutcome.choice === "repent") {
      resistance = 0;
      negate = true;
      notes.length = 0;
      notes.push(`${attacker.name} repents (${choiceOutcome.source}): ${target.name} is unharmed by the triggering damage.`);
    } else {
      notes.length = 0;
      notes.push(
        `${attacker.name} refuses (${choiceOutcome.source}): ${target.name} resists ${resistance} against the triggering damage; ${attacker.name} becomes Enfeebled ${enfeebled} until the end of its next turn.`,
      );
      after = async () => {
        const applied = await applyNpcAbilityCondition(attacker.actor, { slug: "enfeebled", value: enfeebled });
        // Only a condition this reaction raised is scheduled for removal; an
        // already-higher Enfeebled is left alone.
        if (applied) {
          await scheduleConditionRemoval(
            combat,
            attacker,
            "enfeebled",
            { until: "endOfNextTurn", source: def.label },
            { record: recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn },
          );
        }
      };
    }
  }
  if (def.aegis && ctx.aegis) after = aegisAfterStep(combat, reactor, attacker, ctx, def); // #1887
  if (def.counterStrike && ctx.actionSlug) {
    try {
      const variant = combat.combatant?.id === reactor.id ? getAgentTurnState(combat, reactor.id).mapIncrement : 0;
      const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, attacker, ctx.actionSlug, variant, { report: {} });
      notes.push(`Strike: ${outcome ?? "no result"}.`);
    } catch (err) {
      console.error(`${MODULE_ID} | #962: ${def.label} Strike failed:`, err?.message ?? err);
    }
  }
  if (def.revealingLight) {
    const ok = await applyRevealingLight(reactor, attacker, ctx.item);
    notes.push(ok ? `${attacker.name} is dazzled by Revealing Light.` : "Revealing Light could not be applied -- apply Dazzled manually.");
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
    name: esc(reactor.name),
    reaction: esc(def.label),
    target: esc(attacker.name ?? "the attacker"),
  });
  await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, notes.join(" "))) });
  return { resistance, negate, after };
}

/**
 * #1887: Archon's Aegis's post-damage step -- "the enemy takes 1d8+4 piercing damage (basic Reflex save)". The save is the
 * enemy's own, the damage a PF2e damage roll scaled by the basic-save degree, applied through the module's damage funnel
 * (the enemy's own allies' protection, then `applyDamage`); the logic is `runAegisRider` (npc-reactions-ally.mjs).
 */
function aegisAfterStep(combat, reactor, attacker, ctx, def) {
  return async () => {
    const item = ctx.item;
    const result = await runAegisRider({
      rider: ctx.aegis,
      rollSave: ({ save, dc }) => rollNpcAbilitySaveDetailed(reactor, attacker, item, { save, dc, traits: [...(item?.system?.traits?.value ?? [])], rollOptions: [], area: false }),
      rollDamage: async (formula, multiplier) => {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const base = await new DamageRollClass(formula).evaluate();
        return multiplier === 1 ? base : await base.alter(multiplier, 0);
      },
      applyDamage: async (roll, outcome) => {
        const protection = await resolveAllyProtection(combat, reactor, attacker, { incomingDamage: Number(roll?.total) || 0 });
        await applyDamageWithProtection(attacker.actor, { damage: roll, token: attacker.token, outcome }, protection);
        await seam.applyDefeatIfReducedToZero(attacker);
      },
    });
    await postReactionChat(reactor, attacker, def, `${attacker.name}: ${result.note}`);
  };
}

/**
 * #962: resolves ally protection for damage `attacker` is about to deal to
 * `target`. Resistances to the same damage do not stack, so only the first
 * reaction that runs counts (the reactor's reaction is spent either way, but
 * a second protector is never consulted once one has run). Returns
 * `{ resistance, negate, after }` (#1030): `negate` -- the damage must not be
 * applied at all (Glimpse of Redemption's Repent); `after` -- an async step
 * to run once the damage has applied (Enfeebled 2 after a Refuse). Nothing
 * reacted, or an error: `{ resistance: 0, negate: false, after: null }`.
 * `incomingDamage` is the damage total, for the enemy-choice policy (0 when a
 * seam cannot supply it). Never throws.
 */
export async function resolveAllyProtection(combat, attacker, target, { allowPlayers = false, incomingDamage = 0, allowNpc = false } = {}) {
  const none = () => ({ resistance: 0, negate: false, after: null });
  try {
    if (!isModuleCombat(combat)) return none();
    // #1887: `allowNpc` is passed only by the damage seams whose resistance lands before the damage (tests/npc-ally-protection.test.mjs).
    const all = collectAllyProtectionOptions(combat, attacker, target, { allowPlayers, allowNpc }).map((o) => ({
      ...o,
      ctx: { ...o.ctx, incomingDamage },
    }));
    // #1030: the damage-seam protectors share the one resistance slot; Iron
    // Command (the champion itself was damaged) is a separate trigger.
    const options = all.filter((o) => o.def.kind === "allyProtect" || o.def.kind === "allyProtectChoice" || o.def.kind === "allyFree");
    const selfOptions = all.filter((o) => o.def.kind === "selfChoice");
    let protection = none();
    const ran = [];
    if (options.length) {
      await resolveReactions(
        combat,
        { trigger: "enemyDamagesAlly", mover: attacker, options },
        async (chosen, decision) => {
          if (ran.length) return { skipped: true };
          ran.push(chosen);
          const result = await executeAllyProtection(combat, chosen, attacker, target, decision);
          protection = { resistance: result.resistance ?? 0, negate: !!result.negate, after: result.after ?? null };
          return result;
        },
      );
    }
    // A negated hit (Glimpse's Repent) did no damage, so "an enemy damages
    // you" never happened: Iron Command is neither used nor spent.
    if (selfOptions.length && !protection.negate) {
      let selfAfter = null;
      await resolveReactions(
        combat,
        { trigger: "enemyDamagesSelf", mover: attacker, options: selfOptions },
        async (chosen, decision) => {
          const result = await executeAllyProtection(combat, chosen, attacker, target, decision);
          selfAfter = result.after ?? null;
          return result;
        },
      );
      if (selfAfter) {
        const first = protection.after;
        protection = {
          ...protection,
          after: first
            ? async () => {
                try {
                  await first();
                } catch (err) {
                  console.error(`${MODULE_ID} | #1030: post-damage reaction step failed:`, err?.message ?? err);
                }
                await selfAfter();
              }
            : selfAfter,
        };
      }
    }
    return protection;
  } catch (err) {
    console.error(`${MODULE_ID} | #962: ally protection check failed:`, err?.message ?? err);
    return none();
  }
}

/** #1022: executes Electric Reflexes -- a Grapple (Athletics vs Fortitude DC,
 * no MAP) on the adjacent opponent through the module's own maneuver check
 * and RAW Grapple outcome, plus 3d6/6d6 electricity damage by degree. */
async function executeElectricReflexesReaction(combat, chosen, attacker, decision) {
  const { reactor, def, ctx } = chosen;
  const target = combat.combatants.get?.(ctx.adjacentOpponentId) ??
    combat.combatants.find((c) => c.id === ctx.adjacentOpponentId);
  if (!target?.actor || target.isDefeated) return { performed: false };
  await markReactionUsed(combat, reactor.id, combat.round);
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const result = await executeElectricReflexes(
    { reactor, target },
    {
      grapple: async (r, t) => {
        const outcome = await withDialogsSuppressed(() => runManeuverCheck("grapple", r, t, {}));
        if (!outcome) return null;
        return { outcome, text: await applyManeuverOutcome("grapple", combat, r, t, outcome) };
      },
      dealDamage: async (t, formula) => {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(formula);
        await roll.evaluate();
        await t.actor.applyDamage({ damage: roll, token: t.token });
        await seam.applyDefeatIfReducedToZero(t);
        return roll.total;
      },
    },
  );
  const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
    name: esc(reactor.name),
    reaction: esc(def.label),
    target: esc(target.name),
  });
  const numbers = result.performed
    ? `Grapple ${result.outcome}${result.text ? ` (${result.text})` : ""}${result.damage ? `; ${result.damage} electricity damage` : ""}.`
    : "The Grapple check produced no result -- resolve manually.";
  await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, numbers)) });
  return { performed: result.performed, grappled: result.performed };
}

/** #931: whether `target` Shield Blocks this hit from an AI attacker
 * (automatic in every mode). Never throws. */
async function resolveShieldBlockForHit(combat, attacker, target, damageRoll) {
  // #1386: a player-controlled target is gated by the collector's own
  // isReactionActor (AI attacker + a connected owner).
  if (!target) return false;
  try {
    const options = collectDefensiveReactionOptions(combat, target, attacker, "damageIncoming", {
      allowPlayers: true,
      incomingDamage: Number(damageRoll?.total ?? 0),
      damageTypes: damageRollTypes(damageRoll),
      damageAmounts: damageAmountsOf(damageRoll), // #3336
    });
    if (!options.length) return false;
    const ran = await resolveReactions(
      combat,
      { trigger: "damageIncoming", mover: attacker, options },
      (chosen, decision) =>
        chosen.def.kind === "damageGrapple"
          ? executeElectricReflexesReaction(combat, chosen, attacker, decision)
          : executeShieldBlock(combat, chosen, attacker, decision),
    );
    return ran.some((r) => r.result?.shieldBlock);
  } catch (err) {
    console.error(`${MODULE_ID} | #931: Shield Block check failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Executes every current Reactive Strike opportunity against `mover` — the
 * single entry point every trigger (ranged-attack chat message,
 * agent-controlled Stride, GM manual check) calls into, so reaction
 * economy, weapon restrictions, and the chat announcement stay identical
 * regardless of what provoked the reaction.
 */
export async function offerReactiveStrikesAgainst(combat, mover, { trigger = "manual", path = null, allowPlayers = false } = {}) {
  // #931: now a pass over the reaction registry for `trigger` -- the
  // GM's manual check (default: Reactive Strike/AoO and Twisting Tail), a
  // ranged Strike (`rangedAttack`: Reactive Strike only), an AI Stride's end
  // (`strideEnd`: Reactive Strike only, #202's own end-of-move check), or a
  // player's move (`move`, with its path).
  await resolveStrikeReactions(combat, mover, { trigger, path, allowPlayers });
}

/**
 * #202: reacts to a real ranged-Strike attack-roll chat message by offering
 * every eligible agent-controlled reactor a Reactive Strike against the
 * attacker, via `offerReactiveStrikesAgainst` — shared with #13's
 * agent-Stride and manual-check triggers.
 *
 * Fires globally regardless of whose turn it is (the whole point of a
 * reaction), including a player character's own ranged attack against an
 * agent-controlled monster within its reach. GM-gated (only the GM's own
 * client should ever mutate combat state from a global hook like this) and
 * scoped to this module's own managed combats (`isModuleCombat`). Registered
 * against `createChatMessage` in module.mjs.
 */
export async function handleRangedAttackForReactiveStrike(message) {
  if (!game.user.isGM) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "attack-roll") return;
  if (!context.options?.includes("ranged")) return;

  const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's attack
  if (!found0 || found0.combatant.isDefeated) return;
  const { combat, combatant: attacker } = found0;

  await offerReactiveStrikesAgainst(combat, attacker, { trigger: "rangedAttack" });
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

/** #931: the rest of a player Strike's damage step -- Shield Block (which
 * may itself wait for a GM-confirm card), then the damage application. */
async function continueManualStrikeDamage(combat, message, attacker, target) {
  const shieldBlock = await resolvePlayerShieldBlock(combat, message, attacker, target);
  if (shieldBlock === "deferred") return;
  await applyManualStrikeDamage(combat, message, attacker, target, {
    shieldBlock: shieldBlock === "block",
  });
}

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

/**
 * #931: Shield Block against a player's Strike damage -- `"block"` (used
 * automatically: GM-less run), `"deferred"` (a GM-confirm card holds the
 * damage) or `"none"`. Never throws.
 */
async function resolvePlayerShieldBlock(combat, message, attacker, target) {
  try {
    const options = collectDefensiveReactionOptions(combat, target, attacker, "damageIncoming", {
      incomingDamage: Number(message.rolls?.[0]?.total ?? 0),
      damageTypes: damageRollTypes(message.rolls?.[0]),
      damageAmounts: damageAmountsOf(message.rolls?.[0]), // #3336
    });
    if (!options.length) return "none";
    const mode = defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: isGmLessCombat(combat) });
    const ran = await resolveReactions(
      combat,
      { trigger: "damageIncoming", mover: attacker, options },
      (chosen, decision) =>
        chosen.def.kind === "damageGrapple"
          ? executeElectricReflexesReaction(combat, chosen, attacker, decision)
          : mode === "automatic"
          ? executeShieldBlock(combat, chosen, attacker, decision)
          : postReactionConfirmCard(combat, chosen, attacker, decision, { damageMessageId: message.id }),
    );
    if (ran.some((r) => r.result?.confirmPending)) return "deferred";
    return ran.some((r) => r.result?.shieldBlock) ? "block" : "none";
  } catch (err) {
    console.error(`${MODULE_ID} | #931: Shield Block check failed:`, err?.message ?? err);
    return "none";
  }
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

// --- #1188: GM confirmation for soul abilities against dying PCs ------------


/**
 * #1188: before a chosen Drain Soul / Trap Soul / Soul Feeding (#2144) candidate spends anything,
 * re-check the soul-ability policy against the LIVE setting. `offer` ->
 * `{ proceed: true }`; `hide` -> the pair is excluded for the turn
 * (`{ excluded: true }`); `confirm` -> a GM-whispered card is posted, the
 * pending record is written to `pendingReactions` (kind `soulAbility`), the
 * turn state stores `pendingConfirm` and `{ confirmPending: true, confirmId }`
 * is returned -- the action stays unspent and nothing is rolled. A card that
 * fails to post excludes the pair (the safe direction) with a console error.
 * Never throws.
 */
export async function requestSoulConfirm(combat, combatant, candidate, { rationale = null, meta = null } = {}) {
  try {
    const target = combatantById(combat, candidate.targetId);
    const policy = target ? soulPolicyFor(combat, target.actor, candidate.slug) : "hide";
    if (policy === "offer") return { proceed: true };
    const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
    const descriptor = item ? parseSelfAbility(item) : null;
    if (policy === "hide" || !descriptor || !SOUL_CONFIRM_FAMILIES.includes(descriptor.family)) {
      await excludeSoulPair(combat, combatant.id, candidate);
      return { excluded: true };
    }
    const targetName = target.name ?? target.actor?.name ?? target.id;
    const { params } = descriptor;
    const stakes = buildSoulStakesText({
      family: descriptor.family, target: targetName, dc: params.dc,
      dying: conditionValue(target.actor, "dying"), doomed: conditionValue(target.actor, "doomed"),
      doomedByDegree: params.doomedByDegree, restrictRank: params.restrictRank, drained: params.drained,
      dyingIncrease: params.dyingIncrease, healFormula: params.healFormula, // #2144
    });
    const confirmId = foundry.utils.randomID();
    try {
      await updatePendingReactionMap(
        combat,
        confirmId,
        soulConfirmRecord({
          abilitySlug: candidate.slug, actorId: combatant.id, targetId: candidate.targetId, candidateId: candidate.id,
          round: combat.round, turn: combat.turn, timeoutS: soulTimeoutNow(), now: Date.now(), rationale, meta, family: descriptor.family,
        }),
      );
      await ChatMessage.create({
        content: soulConfirmCardHtml({
          actorName: combatant.name ?? combatant.actor?.name ?? "The monster", targetName, abilityName: item.name, stakes, esc: soulEsc, t: soulI18n,
        }),
        whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
        flags: { [MODULE_ID]: { soulConfirm: { combatId: combat.id, confirmId } } },
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1188: posting the soul-ability confirmation card failed; ${item.name} on ${targetName} is not used this turn:`, err?.message);
      await updatePendingReaction(combat, confirmId, { status: "failed" }).catch(() => {});
      await excludeSoulPair(combat, combatant.id, candidate);
      return { excluded: true };
    }
    const ts = getAgentTurnState(combat, combatant.id);
    await setAgentTurnState(combat, combatant.id, { ...ts, pendingConfirm: confirmId });
    // That write bumped the counter (superseding any earlier fallback timer);
    // this watcher both guards the heuristic and resolves the card's timeout.
    noteAgentPhase(combat, combatant.id, "decision");
    seam.armAgentTimeout(combat, combatant);
    return { confirmPending: true, confirmId };
  } catch (err) {
    console.error(`${MODULE_ID} | #1188: the soul-ability confirmation failed; the ability is not used this turn:`, err?.message);
    try {
      await excludeSoulPair(combat, combatant.id, candidate);
    } catch {
      /* the action is still unspent */
    }
    return { excluded: true };
  }
}

/**
 * #1188: settles a pending soul-ability card. `answer` is `allow`, `decline`,
 * `always` (the GM's click) or `timedOut` (the watcher). Allow runs the stored
 * decision through the normal executor with `confirmed: true`; a decline,
 * timeout, stale target or a turn that moved on leaves the action unspent --
 * a decline/timeout/stale answer also excludes the pair for the rest of the
 * turn -- and the decision loop then resumes. Returns the outcome
 * (`allowed | alwaysAllowed | declined | timedOut | expired | aborted`) or
 * null when the card is not open. Never throws into the turn.
 */
async function settleSoulConfirm(combat, confirmId, answer, { cardMessage = null, resume = null, apply = null } = {}) {
  const rec = (combat.getFlag(MODULE_ID, "pendingReactions") ?? {})[confirmId];
  if (!rec || rec.kind !== "soulAbility" || rec.status !== "pending") {
    ui.notifications?.info?.(game.i18n.localize("PF2EDC.Dungeon.Combat.SoulConfirmClosed"));
    return null;
  }
  const doResume = resume ?? ((c, cb) => runAgentDecisionLoop(c, cb));
  const doApply = apply ?? applyAgentDecision;
  const combatant = combatantById(combat, rec.actorId);
  const current = combat.combatant?.id === rec.actorId && combat.round === rec.round && combat.turn === rec.turn;
  const candidate = { id: rec.candidateId, slug: rec.abilitySlug, targetId: rec.targetId };
  let outcome = !current ? "expired" : answer === "decline" ? "declined" : answer === "timedOut" ? "timedOut" : answer === "always" ? "alwaysAllowed" : "allowed";
  let run = outcome === "allowed" || outcome === "alwaysAllowed";
  let staleReason = null;
  if (run) {
    staleReason = combatant ? soulStaleReason(combat, combatant, rec) : "the creature is no longer in the fight";
    if (staleReason) {
      run = false;
      outcome = "aborted";
    }
  }
  await updatePendingReaction(combat, confirmId, { status: outcome, answeredAt: Date.now(), answeredBy: game.user?.id ?? null });
  if (outcome === "alwaysAllowed") {
    const flag = combat.getFlag(MODULE_ID, SOUL_ALWAYS_ALLOWED_FLAG) ?? {};
    await combat.setFlag(MODULE_ID, SOUL_ALWAYS_ALLOWED_FLAG, { ...flag, [rec.abilitySlug]: true });
  }
  if (current) {
    if (run) await setAgentTurnState(combat, rec.actorId, { ...getAgentTurnState(combat, rec.actorId), pendingConfirm: null });
    else await excludeSoulPair(combat, rec.actorId, candidate, { pendingConfirm: null });
  }
  if (cardMessage) {
    try {
      const text = staleReason
        ? game.i18n.format("PF2EDC.Dungeon.Combat.SoulConfirmStale", { reason: staleReason })
        : game.i18n.localize(SOUL_RESULT_KEYS[outcome]);
      await cardMessage.update({
        content: soulConfirmResolvedContent(cardMessage.content, text, { esc: soulEsc, t: soulI18n }),
        [`flags.${MODULE_ID}.soulConfirm.resolved`]: true,
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1188: editing the soul-ability card failed:`, err?.message);
    }
  }
  if (!current || !combatant) return outcome;
  if (!run) {
    // The declined (or timed-out / stale) pair leaves a GM-only record -- the
    // action was not taken, so nothing about it is public.
    await recordSoulDeclined(combat, combatant, rec, outcome, candidate);
  }
  const resumeTurn = () => {
    try {
      const p = doResume(combat, combatant);
      p?.catch?.((err) => console.error(`${MODULE_ID} | #1188: resuming the AI turn failed:`, err?.message));
    } catch (err) {
      console.error(`${MODULE_ID} | #1188: resuming the AI turn failed:`, err?.message);
    }
  };
  if (!run) {
    resumeTurn();
    return outcome;
  }
  try {
    const next = await doApply(combat, rec.actorId, rec.candidateId, rec.rationale ?? null, {
      source: "model",
      meta: rec.meta ?? null,
      confirmed: true,
      confirmation: soulConfirmationRecord(rec, outcome),
    });
    const stillCurrent = combat.combatant?.id === rec.actorId && combat.round === rec.round && combat.turn === rec.turn;
    if (next || (stillCurrent && getAgentTurnState(combat, rec.actorId).actionsRemaining > 0)) resumeTurn();
  } catch (err) {
    console.error(`${MODULE_ID} | #1188: running the allowed soul ability failed:`, err?.message);
    noteAgentFallbackReason(combat, rec.actorId, "apply-error");
  }
  return outcome;
}

/**
 * #1188: the GM's click on a soul-ability confirm card (`allow`, `decline`
 * or `always`). Active-GM clients only; a closed or unknown card is ignored
 * with a notice. See settleSoulConfirm.
 */
export async function answerSoulConfirm(combatId, confirmId, answer, opts = {}) {
  if (!game.user?.isGM) return null;
  const combat = game.combats?.get?.(combatId) ?? game.combats?.contents?.find((c) => c.id === combatId);
  if (!combat) {
    ui.notifications?.info?.(game.i18n.localize("PF2EDC.Dungeon.Combat.SoulConfirmClosed"));
    return null;
  }
  return settleSoulConfirm(combat, confirmId, answer, opts);
}

/** #1188: the card's timeout elapsed (armAgentTimeout's watcher) -- a decline. */
export async function resolveSoulConfirmTimeout(combat, confirmId, opts = {}) {
  return settleSoulConfirm(combat, confirmId, "timedOut", opts);
}

/**
 * #931: a human player's own token move during its turn in a module combat
 * fires the move-triggered NPC reactions (Reactive Strike / Attack of
 * Opportunity, Twisting Tail, Wing Rebuff) automatically, in both modes
 * (spec: movement reactions stay automatic with a GM present, as #202's
 * were). Reads Foundry v14's `moveToken` hook movement (origin + the
 * waypoints passed), only for a player's own dragging/keyboard move -- the
 * module's own displace moves (AI walks, pushes, resnaps) and pastes/undos
 * never count. The reactions resolve after the fact (the token already
 * moved), each at the square it fired on. A move of a single square is
 * treated as a Step, which triggers none of these (Player Core: Step
 * doesn't trigger reactions that move actions or leaving a square would).
 * #1409: the approach pass ("a creature approaches within N feet", the
 * actor-derived counter-Strikes) still runs for a Step and for any move
 * that was not disrupted, once per reactor.
 * A disrupted move (Twisting Tail hit) ends where the reaction fired: in a
 * GM-less run the token is moved back there; with a GM present the GM gets
 * a note to adjudicate. Active GM only; registered in module.mjs.
 */
export async function handleTokenMoveForReactions(tokenDoc, movement) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  try {
    if (!["dragging", "keyboard"].includes(movement?.method)) return;
    const waypoints = movement.passed?.waypoints ?? [];
    if (!waypoints.length || !movement.origin) return;
    if (waypoints.some((w) => w?.action === "displace" || w?.action === "blink")) return;
    const scene = tokenDoc?.parent;
    const combat = game.combats?.contents?.find(
      (c) => c.scene?.id === scene?.id && isModuleCombat(c) && (c.started ?? c.round > 0),
    );
    if (!combat) return;
    const mover = combatantForTokenId(combat, tokenDoc.id); // #3495
    if (!mover || mover.isDefeated) return;
    if (mover.getFlag(MODULE_ID, "agentControlled")) return;
    if (combat.combatant?.id !== mover.id) return;
    const gridSize = scene.grid?.size ?? 100;
    const path = expandMovementPath([movement.origin, ...waypoints], gridSize);
    // A Step (one square) triggers none of the move-triggered Strikes, but
    // still approaches a reactor (#1409).
    const isStep = path.length <= 2;
    const ran = isStep ? [] : await resolveStrikeReactions(combat, mover, { trigger: "move", path });
    const disrupting = ran.find((r) => r.result?.disrupted);
    if (mover.isDefeated) return;
    if (!disrupting) {
      // #1409: "a creature approaches within N feet" counter-Strikes. After the
      // fact, like the move pass; a disrupted move skips this (the token never
      // reached the later squares).
      const gridDistanceFt = scene.grid?.distance ?? 5;
      const skipReactorIds = new Set(ran.map((r) => r.reactor.id));
      const options = collectProximityReactionOptions(
        combat,
        mover,
        { trigger: "proximityApproach", path, skipReactorIds },
        gridSize,
        gridDistanceFt,
      );
      if (options.length) {
        await resolveReactions(combat, { trigger: "move", mover, options }, (chosen, decision) =>
          executeCounterStrikeReaction(combat, chosen, mover, decision),
        );
      }
      return;
    }
    await postMoveDisruptedNote(mover, disrupting);
    const point = disrupting.ctx.point;
    // Wing Rebuff's push already moved the token; only a Twisting Tail-style
    // disruption leaves it standing past the square the reaction hit it on.
    if (disrupting.def.disrupts !== "hit" || !point) return;
    if (isGmLessCombat(combat)) {
      await tokenDoc.move({ x: point.x, y: point.y, action: "displace" });
    } else {
      const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
      await whisperGmContent(
        game.i18n.format("PF2EDC.Dungeon.Combat.ReactionDisruptedMoveGm", {
          name: esc(disrupting.reactor.name),
          reaction: esc(disrupting.def.label),
          target: esc(mover.name),
          x: Math.round(point.x / gridSize),
          y: Math.round(point.y / gridSize),
        }),
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #931: move reaction check failed:`, err?.message ?? err);
  }
}

/** #1294: PF2e RAW -- a creature immune to critical hits takes normal damage
 * from a crit, so the crit deck is skipped against it. Reads the same derived
 * `actor.attributes.immunities` list the system's own applyIWR reads (entries
 * of `type: "critical-hits"`). */
export { immuneToCriticalHits };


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
      distanceFeet: pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt),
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

/** #1104: what resolveForcedMoveHazards needs from this combat and scene. */
function forcedMoveHazardDeps(combat) {
  return {
    dropOffs: (scene) => {
      const list = scene?.getFlag?.(MODULE_ID, "dropOffs");
      return Array.isArray(list) ? list.filter((d) => Number.isFinite(d?.gx) && Number.isFinite(d?.gy) && Number.isFinite(d?.feet)) : [];
    },
    isHazardousCell: (cell, member) => hazardousRegionAt(combat, cell, member),
    untriggeredTrapsAt: (cell, member) => untriggeredTrapNamesAt(combat, cell, member ?? { token: { width: 1, height: 1, x: 0, y: 0 } }),
    isPartyActor: (actor) => !!actor && (globalThis.game?.actors?.party?.members ?? []).some((m) => m.id === actor.id),
    applyFall: (target, fall) => applyFallToCombatant(combat, target, fall),
    fallReduction: (target) => catFallReduction(target.actor), // #2592
  };
}

/**
 * #1104/#1868: applies a fall `{ damage, damageType, prone }` (area-move.mjs's `fallDamage`) to a
 * combatant: the damage through the system's applyDamage, the normal defeat step when it drops, and
 * Prone through the condition-reaction path. Shared by forced-move drop-offs and carry releases.
 */
export async function applyFallToCombatant(combat, target, fall) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(`${fall.damage}[${fall.damageType}]`);
  await roll.evaluate();
  await target.actor.applyDamage({ damage: roll, token: target.token });
  await seam.applyDefeatIfReducedToZero(target);
  if (fall.prone) await applyConditionWithReactions(combat, target, { slug: "prone", value: null, durationSeconds: null });
}

/** #1868: registers the fall applier a carried creature's release uses (called once at `ready`). */
export function registerCarryFallApplier() {
  setCarryFallApplier((combat, captive, fall) => applyFallToCombatant(combat, captive, fall));
  // #2220: the creature a released carried creature lands on saves (DC 15 Reflex) and takes damage by degree.
  setCarryLandingApplier((combat, faller, occupant, fall) =>
    landOnCreature(combat, faller, occupant, fall, { rollSave: rollSaveWithReactions, applyDamage: applyFallToCombatant }));
}

function runeEventDeps() {
  return {
    isActiveGM: isActiveGmClient,
    runeOf: (region) => region?.getFlag?.(MODULE_ID, "zone")?.rune ?? null,
    writeRune: async (region, rune) => {
      const zone = region.getFlag?.(MODULE_ID, "zone") ?? {};
      await region.setFlag?.(MODULE_ID, "zone", { ...zone, rune });
    },
    resolve: resolveRuneContext,
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    markTarget: async (target, marker) => {
      const doc = target.token?.document ?? target.token;
      await doc?.setFlag?.(MODULE_ID, RUNE_MARKER, marker);
    },
    removeZone: (region) => removeRune(region.parent, region.id, runeRemovalDeps(region.parent)),
    whisper: whisperGmContent,
  };
}

/** #1611: module.mjs's ready hook -- connects the trigger Region behavior to
 * the rune handler, frees held creatures when a rune Region goes away
 * (expiry, Remove, combat end), and receives players' Remove clicks. */
export function registerTriggerRuneWiring() {
  setTriggerHandler((args) => onRuneEvent(args, runeEventDeps()));
  Hooks.on("deleteRegion", async (region) => {
    try {
      if (!isActiveGmClient() || !region?.getFlag?.(MODULE_ID, "zone")?.rune) return;
      await freeRuneHeld(region.parent, region.id, runeRemovalDeps(region.parent));
    } catch (err) {
      console.warn(`${MODULE_ID} | #1611: releasing a rune's held creature failed:`, err?.message);
    }
  });
  game.socket?.on?.(RUNE_SOCKET, (msg, senderId) =>
    handleRuneRemoveRequest(msg, senderId, {
      isActiveGM: isActiveGmClient,
      sceneOf: (id) => game.scenes?.get?.(id) ?? null,
      tokenOf: (scene, id) => runeTokenView(scene.tokens?.get?.(id), scene.grid?.size ?? 100),
      ownsToken: (userId, scene, id) => {
        const user = game.users?.get?.(userId);
        return !!user && scene.tokens?.get?.(id)?.actor?.testUserPermission?.(user, "OWNER") === true;
      },
      isGMUser: (userId) => game.users?.get?.(userId)?.isGM === true,
      reply: (userId, text) => ChatMessage.create({ content: `<p>${text}</p>`, whisper: [userId] }),
      ...runeInteractDeps(game.scenes?.get?.(msg?.sceneId)),
    }),
  );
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


let kineticJunctionOverride = null;
let kineticJunctionRaw;
/** #1120 (tests): replaces the junction table (a Map from loadJunctions); null restores the module's data file. */
export function setKineticJunctions(map) {
  kineticJunctionOverride = map;
}

/** #1120: the reviewed junction table for `actor` -- data/kinetic-junctions.json,
 * checked against the actor's own Kinetic Gate item text (a drifted element is
 * disabled). Empty on any load failure (every junction is then skipped with a GM note). */
async function resolveKineticJunctions(actor) {
  if (kineticJunctionOverride) return kineticJunctionOverride;
  if (kineticJunctionRaw === undefined) {
    try {
      const res = await globalThis.fetch(`modules/${MODULE_ID}/data/kinetic-junctions.json`);
      kineticJunctionRaw = await res.json();
    } catch (err) {
      console.warn(`${MODULE_ID} | #1120: the kinetic junction table could not be loaded:`, err?.message ?? err);
      kineticJunctionRaw = null;
    }
  }
  const gate = [...(actor?.itemTypes?.feat ?? [])].find((i) => i?.slug === KINETIC_SLUGS.gate);
  return loadJunctions(kineticJunctionRaw, { gateDescription: gate?.system?.description?.value ?? null });
}

/** #947: the targeted-action vocabulary (character actors only): every
 * action/feat item feat-action-shapes.mjs recognizes (Intimidating Strike,
 * Vicious Evisceration, Resounding Blow, Unbalancing Finisher, Instant
 * Opening in pf2e 8.5.0), kept by targetedActionUsable's turn gates, one
 * entry per legal target:
 *  - strikePlus: an opponent in line of sight within reach of a ready
 *    strike the feat allows (targetedStrikeActionAllowed);
 *  - targetEffect: an opponent within the feat's range that can perceive
 *    the distraction (senseTraitAgainst) and isn't already marked by it.
 * `opponents` are `{id, name, hasLineOfSight, distanceSquares,
 * distanceFeet, tokenUuid, actor}` (stealth matrix already applied).
 * Returns plain `{itemId, slug, name, cost, targetId, traits, attack,
 * effectSummary}` entries for buildFeatVocabulary. */
export function computeTargetedActionVocabularyEntries(actor, opponents, turnState, gridDistanceFt = 5, { assumeAura = false, lastEvent = null } = {}) {
  if (actor?.type !== "character") return [];
  const entries = [];
  const items = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  for (const item of items) {
    try {
      const descriptor = parseTargetedFeat(item);
      if (!descriptor) continue;
      if (!targetedActionUsable(actor, item, descriptor, turnState)) continue;
      // #1120: an allowlisted impulse gated on the kinetic aura/element/depth (its
      // reviewed `requires`) is listed only while those predicates hold now.
      // `assumeAura` evaluates them as if the aura were up -- Channel Elements'
      // "does it unlock something" check.
      if (descriptor.requires && !kineticImpulseRequirementsHold(actor, descriptor, { assumeAura })) continue;
      if (descriptor.shape === "spellshape" || descriptor.shape === "spellEffectSelf" || descriptor.shape === "conditionSelf" || descriptor.shape === "producePlant" || descriptor.shape === "conflagration") continue; // #1120/#1857/#2167/#2168/#2170: offered by computeSpellshapeEntries / computeElementalTransformationEntries / computeClearAsAirEntries / computeFreshProduceEntries / computeConflagrationEntries
      if (descriptor.shape === "sequence") {
        entries.push(...sequenceVocabularyEntries(actor, item, descriptor, opponents, turnState, gridDistanceFt, lastEvent));
        continue;
      }
      const marked = descriptor.shape === "targetEffect" ? targetEffectMarkedTokens(actor, item) : [];
      // #1117: a Mythic-Point-spending feat is offered once per affordable
      // spend level; a non-mythic actor, or an unaffordable feat, never.
      const spendLevels = descriptor.mythic
        ? mythicSpendLevels({
            meta: descriptor.mythic,
            points: mythicPoints(actor)?.value ?? 0,
            extraAllowed: descriptor.shape === "strikePlus",
          })
        : [null];
      if (!spendLevels.length) continue;
      for (const o of opponents ?? []) {
        if (descriptor.shape === "strikePlus") {
          if (o.hasLineOfSight === false) continue;
          if (!targetedStrikeActionFor(actor, descriptor, o.distanceSquares, gridDistanceFt)) continue;
        } else if (descriptor.shape === "twoUnarmedStrikes") {
          // #1718: Flurry of Blows needs a ready unarmed melee Strike in reach.
          if (o.hasLineOfSight === false) continue;
          if (!unarmedStrikeActionFor(actor, o.distanceSquares, gridDistanceFt)) continue;
        } else if (descriptor.shape === "threeRangedStrikes") {
          // #1754: Triangle Shot needs the stance and a ready bow in range.
          if (o.hasLineOfSight === false || !threeRangedStrikesOffered(actor, o.distanceSquares, gridDistanceFt, THREE_RANGED_CORE)) continue;
        } else {
          if (!o.tokenUuid || marked.includes(o.tokenUuid)) continue;
          if (!(o.distanceFeet <= descriptor.params.rangeFeet)) continue;
          if (descriptor.params.senseChoice && !senseTraitAgainst(o.actor)) continue;
        }
        for (const k of spendLevels) {
          entries.push({
            itemId: item.id,
            slug: k ? `${item.slug}:spend${k}` : item.slug,
            ...(k ? { baseSlug: item.slug, mythicSpend: k, mythicCost: descriptor.mythic.mythicCost } : {}),
            name: item.name,
            cost: descriptor.cost,
            targetId: o.id,
            traits: featGatingTraits(item),
            attack: descriptor.shape === "strikePlus" || descriptor.shape === "twoUnarmedStrikes" || descriptor.shape === "threeRangedStrikes",
            effectSummary: k ? mythicSpendSummary(descriptor, o.name, k) : summarizeTargetedFeat(descriptor, o.name),
            ...(descriptor.requires ? { requires: descriptor.requires } : {}),
          });
        }
      }
    } catch (err) {
      console.warn(`#947: skipping unreadable targeted action ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries.slice(0, vocabularyCap(TARGETED_ACTION_VOCABULARY_CAP)); // #3082
}

/**
 * #931: walks an AI Stride's `steps` (from `startCell`), resolving the
 * move-triggered reactions that can DISRUPT the move (Twisting Tail, Wing
 * Rebuff) at the exact square they fire -- the module owns AI movement, so
 * RAW timing is possible: the token walks up to the trigger square, the
 * reaction resolves there, and a disrupting result (Twisting Tail hit, Wing
 * Rebuff push) ends the move action where it stands (the action is still
 * spent). Without such a reaction the walk is one unchanged
 * `walkTokenThroughSteps` call. Reactive Strike keeps #202's own
 * end-of-Stride check (`strideEnd`). #932: `onlyDisrupting: false` (NPC
 * movement abilities) resolves every move-triggered reaction, Reactive
 * Strike included, at the square it fires on. Returns `{ disrupted }`.
 */
async function walkWithMoveReactions(combat, mover, startCell, steps, gridSize, skipReactorIds = new Set(), { onlyDisrupting = true } = {}) {
  const token = mover.token;
  const toPosition = (cell) => ({
    x: cell.gx * gridSize,
    y: cell.gy * gridSize,
    width: token?.width ?? 1,
    height: token?.height ?? 1,
  });
  let options = [];
  try {
    if (isModuleCombat(combat)) {
      const path = [startCell, ...steps].map(toPosition);
      const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
      options = collectStrikeReactionOptions(
        combat,
        mover,
        {
          trigger: "move",
          path,
          onlyDisrupting,
          skipReactorIds,
          allowPlayers: true, // #1386: the module owns AI movement and awaits this
        },
        gridSize,
        gridDistanceFt,
      );
      // #1344: "a creature approaches within N feet" counter-Strikes.
      options.push(
        ...collectProximityReactionOptions(
          combat,
          mover,
          { trigger: "proximityApproach", path, skipReactorIds },
          gridSize,
          gridDistanceFt,
        ),
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #931: move-reaction check failed:`, err?.message ?? err);
  }
  if (!options.length) {
    const walked = await walkStepsOnTerrain(combat, mover, steps, gridSize);
    return { disrupted: walked.stopped };
  }
  const firstIndex = Math.min(...options.map((o) => o.ctx.triggerIndex));
  const atTrigger = options.filter((o) => o.ctx.triggerIndex === firstIndex);
  const before = steps.slice(0, firstIndex);
  if (before.length && (await walkStepsOnTerrain(combat, mover, before, gridSize)).stopped) return { disrupted: true };
  // #1344: derived (actor-item) counter-Strikes run through the counter-Strike
  // executor; registry rows keep the disruption-aware Strike executor.
  const ran = await resolveReactions(combat, { trigger: "move", mover, options: atTrigger }, (chosen, decision) =>
    chosen.def.derived
      ? executeCounterStrikeReaction(combat, chosen, mover, decision)
      : executeStrikeReaction(combat, chosen, mover, decision),
  );
  if (ran.some((r) => r.result?.disrupted) || mover.isDefeated) {
    await postMoveDisruptedNote(mover, ran.find((r) => r.result?.disrupted) ?? null);
    return { disrupted: true };
  }
  const rest = steps.slice(firstIndex);
  if (!rest.length) return { disrupted: false };
  for (const o of atTrigger) skipReactorIds.add(o.reactor.id);
  const restStart = firstIndex === 0 ? startCell : steps[firstIndex - 1];
  return walkWithMoveReactions(combat, mover, restStart, rest, gridSize, skipReactorIds, { onlyDisrupting });
}

/**
 * Moves `combatant`'s token toward `target`'s token along a real,
 * wall-aware path (#100), up to its own speed, stopping once adjacent
 * (MELEE_REACH_SQUARES). A no-op (beyond `snapTokenToGrid`'s own possible
 * correction, #86) if already adjacent, if the combatant has no speed to
 * move with, or if no path to the target exists at all.
 */
export async function stepToward(combat, combatant, target, distanceSquares, { maxFeet = null, requireCloser = false } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const preSnap = rawPosition(combatant.token);
  await snapTokenToGrid(combatant.token, gridSize);
  const preReported = await reportPreMoveOverlap(
    "stepToward",
    combat,
    combatant,
    preSnap,
    gridSize,
    target,
  );
  const plan = planStrideToward(combat, combatant, target, distanceSquares, { maxFeet });
  if (typeof plan === "string") return plan;
  // #1859: an ally's Coordinated Charge Stride must end closer than it started.
  if (requireCloser && !strideEndsCloser(plan, combatant, target)) return "no-closer";
  const { start, goal, path, occupants, speedSquares, waypoint } = plan;
  // #931: Twisting Tail / Wing Rebuff fire mid-move and can stop it.
  const walk = await walkWithMoveReactions(combat, combatant, start, waypoint.steps, gridSize);
  if (!preReported && !walk.disrupted)
  await reportMoveOverlap({
    combat,
    combatant,
    kind: "stepToward",
    targetCombatant: target,
    startCell: start,
    goalCell: goal,
    path,
    steps: waypoint.steps,
    occupantsSnapshot: occupants,
    speedSquares,
    stopWithin: MELEE_REACH_SQUARES,
    gridSize,
  });
  await offerReactiveStrikesAgainst(combat, combatant, { trigger: "strideEnd", allowPlayers: true });
  await offerAllyMoveEndReactions(combat, combatant, ALLY_MOVE_CORE); // #3626: an ally of the mover adjacent to its end square (Nervous Retreat)
  // #1344: a Stride that ends adjacent also offers the end-of-turn trigger
  // (deduplicated against the turn end that follows).
  await resolveProximityTurnReactions(combat, combatant, { trigger: "proximityEndTurn" });
  // #1422: Overwhelming Light for a mover that entered magical darkness.
  await resolveDarknessAfterWalk(combat, combatant, start, waypoint.steps, gridSize);
  // #1888: Trip Up's aura half -- a Stride that moved into a reactor's aura.
  await resolveAuraEntryReactions(combat, combatant, { start, steps: waypoint.steps, gridSize, disrupted: walk.disrupted });
  return walk.disrupted ? "disrupted" : "moved";
}

/** #987: a `forcedMove` save outcome (push, pull, or #1104 orbit N feet from
 * or around the acting creature). Reports the distance actually moved; a
 * blocked move is reported, not an error. #1104: after ANY forced move the
 * creature's path is checked for falls and hazards (area-move.mjs's
 * resolveForcedMoveHazards); where there are none the move is plain movement
 * and the text is unchanged. */
export async function executeForcedMoveOutcome(combat, combatant, target, effect) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  let text;
  let steps = [];
  if (effect.op === "orbit") {
    const direction = effect.direction === "counterclockwise" ? "counterclockwise" : "clockwise";
    const orbited = await orbitTokenAround(combat, combatant, target, effect.feet, direction);
    steps = orbited.steps;
    const why = orbited.stoppedBy ? ` (${orbited.stoppedBy})` : "";
    text =
      orbited.moved === 0
        ? `moved 0 of ${effect.feet} ft${why || " (blocked)"}`
        : `moved ${orbited.moved} of ${effect.feet} ft ${direction}${why}`;
  } else if (effect.op === "push" && effect.straight) {
    // #1104: a straight "directly away" push (Hurricane Blast).
    const pushed = await pushTokenStraight(combat, combatant, target, effect.feet);
    steps = pushed.steps;
    const why = pushed.stoppedBy ? ` (${pushed.stoppedBy})` : "";
    text = pushed.movedFeet === 0 ? `pushed 0 of ${effect.feet} ft${why || " (blocked)"}` : `pushed ${pushed.movedFeet} of ${effect.feet} ft${why}`;
  } else {
    const squares = Math.floor(effect.feet / gridFeet);
    const before = tokenCell(target.token, gridSize);
    if (effect.op === "pull") steps = (await pullTokenTowardWithSteps(combat, combatant, target, squares)).steps;
    else steps = await pushTokenAwayWithSteps(combat, combatant, target, squares);
    const after = tokenCell(target.token, gridSize);
    const movedFeet = Math.max(Math.abs(after.gx - before.gx), Math.abs(after.gy - before.gy)) * gridFeet;
    const verb = effect.op === "pull" ? "pulled" : "pushed";
    text = movedFeet === 0 ? `${verb} 0 of ${effect.feet} ft (blocked)` : `${verb} ${movedFeet} of ${effect.feet} ft`;
  }
  const notes = await resolveForcedMoveHazards(combat, target, steps, forcedMoveHazardDeps(combat));
  return notes.length ? `${text}; ${notes.join(" ")}` : text;
}

/**
 * PF2e's own `applyDamage` never applies any condition on its own — confirmed
 * live (#107): a real critical hit took a scratch NPC from 1 HP to 0 with
 * zero condition change. `Combatant#isDefeated` (which `combatSideStatus`
 * needs to auto-resolve a fight) only needs the raw `defeated` flag or the
 * actor having PF2e's 'dead' status — neither happens on its own, so without
 * this, combat can never auto-resolve once a strike (heuristic or
 * agent-controlled) reduces someone to 0 HP.
 *
 * For an NPC, `Combatant#toggleDefeated()` — the real Foundry core method
 * the GM's own Combat Tracker skull-toggle calls — is the correct call, not
 * a hand-rolled `update({defeated: true})` (#152: that alone sets the
 * bookkeeping flag `isDefeated`/`combatSideStatus` need, but leaves the
 * token visually unmarked and never applies PF2e's actual Dead condition,
 * so players looking at the map can't tell an NPC is down). Confirmed
 * against Foundry/PF2e's own source rather than a live world this time:
 * `Combatant#toggleDefeated()` itself calls
 * `token.actor.toggleStatusEffect('dead', {overlay: true})`, and PF2e's
 * `ActorPF2e#toggleStatusEffect` override routes any real condition slug
 * (which `'dead'` is, per `CONFIG.specialStatusEffects.DEFEATED === 'dead'`)
 * straight to `toggleCondition` — i.e. it applies the actual Dead condition
 * item, the same as hand-toggling the skull icon. For a party member, PF2e's
 * own `actor.increaseCondition('dying')` is the correct call: it's the
 * system's real API and correctly cascades Unconscious/Blinded/Prone/
 * Off-Guard automatically (confirmed live) — hand-rolling that cascade
 * ourselves would risk getting real PF2e rules wrong against an actual
 * player's character. Called on every hit that leaves HP at or below 0, not
 * just the first — a party member already dying who's hit again should have
 * their dying value increase further, per PF2e's own rules, not be skipped
 * as "already handled."
 */
export async function applyDefeatIfReducedToZero(target) {
  // #1422: the damage seam's Crumble check (a creature still on its feet).
  await crumbleAtDamageSeam(target);
  if ((target.actor?.system?.attributes?.hp?.value ?? 1) > 0) return;
  await endDuelsAtDefeat(target); // #2175: a duelist at 0 HP ends its Fated Duel
  if (await collapseMergedCorpselight(target)) return; // #2301: a merged corpselight collapses to 1 HP instead
  if (isMistEscapeActive(target.actor)) return; // #2127: in mist form at 0 HP, unaffected by further damage
  // #1156: a chariot destroyed by this same hit lands its transition (marker,
  // stat changes) before the defeat; resolves at once when none is running.
  if (target.actor?.id) await awaitChariotTransition(target.actor.id);
  // #959: an agent-controlled NPC's death-triggered reaction (Ferocity,
  // Strike before dying, Self-Destruct) runs BEFORE defeat is applied; a
  // cancelled defeat (Ferocity) skips it. `target` is a Combatant, so its
  // parent is the combat (no signature change needed at the call sites).
  const deathCombat = target.parent ?? target.combat ?? null;
  if (target.actor?.type !== "character" && !target.isDefeated && deathCombat) {
    if (await applyDeathReactionsAtSeam(deathCombat, target)) return;
  }
  // #1019: other creatures' reactions to this one dropping (Responsive
  // Recovery saves it, Preserve Prey keeps it from dying); the first that
  // handles the drop replaces the normal defeat.
  if (deathCombat && (await applyOtherDropReactionsAtSeam(deathCombat, target))) return;
  if (target.actor?.type === "character") {
    await raiseDyingCapped(target.actor); // #1671
    // #1065: a party character that reaches its dying limit leaves a corpse.
    if (isPcDead(target.actor)) await writePcCorpseRecords(target.actor);
  } else if (!target.isDefeated) {
    await target.toggleDefeated();
    // #982: a defeated NPC leaves a corpse record on its token.
    await writeCorpseRecord(target);
    // #1062: a defeated jah-tohl drops the brain it was holding.
    await clearHeldBrain(target.actor);
    // #1747: a creature that dies in its Crimson Shroud vanishes (flagged, GM told).
    await vanishOnDefeat(target);
    // #1743: a dropped creature stops holding its breath (Death Gasp ends).
    await endTimedSelfStatesOnDefeat(target.actor);
    // #1668: a defeated creature's rage ends.
    await endRageOnDefeat(target.actor);
    // #1064: a slain soul eater's drained souls return.
    if (deathCombat) await returnDrainedSouls(deathCombat, target);
    // #1063: a defeated tomb giant's infusion ends with it.
    const infusedFlag = target.actor?.getFlag?.(MODULE_ID, INFUSED_FLAG);
    if (infusedFlag) await clearInfusion(target.actor, (target.parent ?? target.combat)?.scene, infusedFlag.tokenId);
    // #95: a party member going to 'dying' isn't death yet, per PF2e's own
    // rules (they can still be stabilized) — only an NPC actually defeated
    // here gets the death sound.
    playCreatureDeathSound();
    // #933: a defeated creature neither holds nor stays held in a grab.
    const combat = target.parent ?? target.combat ?? null;
    if (typeof combat?.setFlag === "function") await releaseGrabsOf(combat, target); // #2805: clearGrabsInvolving, plus one release line per captive
    if (typeof combat?.setFlag === "function") await endAttachesOnDefeat(combat, target); // #2738: an attacher killed bleeds a drained host
    // #1019: reactions to the death (Soul Feast, Reawaken!, Material Leap).
    if (combat) await runOtherDeathReactions(combat, target, "died");
  }
}

// --- #959: death-triggered NPC reactions (reducedToZero) -----------------


/** #959: the reaction Strike a dying creature makes (Final Spite, Death
 * Frenzy, Death Slam), before it is defeated. */
async function executeDyingStrike(combat, reactor, ctx) {
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, ctx.target, ctx.actionSlug, 0);
  return { performed: true, outcome, target: ctx.target };
}

async function executeDeathReaction(combat, chosen, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  let result = {};
  if (def.kind === "cancelDefeat") result = await executeFerocity(combat, reactor, ctx.item);
  else if (def.kind === "dyingStrike") {
    await postReactionChat(reactor, ctx.target, def, reactionDecisionNote(decision));
    result = await executeDyingStrike(combat, reactor, ctx);
  } else if (def.kind === "delayedBlast") result = await executeSelfDestructSetup(combat, reactor, ctx);
  else if (def.kind === "exitStage") result = await executeExitStage(combat, reactor, ctx.item, EXIT_STAGE_CORE); // #2458
  return result;
}

// --- #1019: reactions to ANOTHER creature dropping or dying ---------------

async function executeOtherDeathReaction(combat, chosen, decision) {
  const { reactor, def, ctx } = chosen;
  const { subject } = ctx;
  // A stale option (an earlier reactor already saved/preserved the subject)
  // never spends this reactor's reaction.
  const standing = (subject.actor?.system?.attributes?.hp?.value ?? 0) > 0;
  if ((def.kind === "saveAlly" || def.kind === "preserveDowned") && standing) return {};
  if (def.kind === "preserveDowned" && subject.actor?.getFlag?.(MODULE_ID, "preservePrey")?.round === combat.round) return {};
  if (def.kind === "resurrect" && subject.token?.getFlag?.(MODULE_ID, "resurrected")) return {};
  if (def.kind === "scuttleAway" && (!standing || subject.isDefeated)) return {};
  // #1699: a free trigger ability spends no reaction (and posts its own usage card).
  if (def.free) return executeFreeTriggerAbility(combat, chosen);
  await markReactionUsed(combat, reactor.id, combat.round);
  const deps = {
    applyNpcSelfHeal,
    strideTowards: (c, r, s) => seam.strideByPosture(c, r, "approach", s),
    castHeal: castDualHealAndApply,
    applyCondition: applyNpcAbilityCondition,
    whisperGm: whisperGmContent,
    nextTurnStart: nextTurnStartOf,
  };
  const args = { combat, reactor, item: ctx.item, subject, heal: ctx.heal };
  // #1156: Scuttle Away has no "target" to name; its own line announces it.
  if (def.kind === "scuttleAway") {
    return executeScuttleAway(args, {
      planScuttle: planScuttleMove,
      walk: walkScuttleMove,
      announce: announceScuttle,
    });
  }
  await postReactionChat(reactor, subject, def, reactionDecisionNote(decision));
  if (def.kind === "healOnDeath") return executeSoulFeast(args, deps);
  if (def.kind === "saveAlly") return executeResponsiveRecovery(args, deps);
  if (def.kind === "preserveDowned") return executePreservePrey(args, deps);
  if (def.kind === "resurrect") return executeReawaken(args, deps);
  if (def.kind === "planarLeap") return executeMaterialLeap(args, deps);
  return {};
}

// --- #1156: Scuttle Away ---------------------------------------------------

/** Walks the Scuttle Away route with no move-triggered reactions (the move is
 * the reaction's own effect). */
async function walkScuttleMove(combat, reactor, plan) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  await walkNpcMoveSteps(combat, reactor, tokenCell(reactor.token, gridSize), plan.steps, gridSize, { suppressReactions: true });
}

/** #3626: the collaborators ally-move-reactions.mjs cannot import (dungeon-combat.mjs is the only home of the walker). */
const ALLY_MOVE_CORE = Object.freeze({ walk: walkScuttleMove });

// --- #1880: the Leap -------------------------------------------------------

/** The `chariotDestroyed` trigger: the transition just ran for `actor`.
 * Offers the ostovite its Scuttle Away -- never for a lethal hit (a defeated
 * creature cannot move). Never throws. */
export async function emitChariotDestroyed({ actor, token = null, combat = null, lethal = false } = {}) {
  try {
    if (lethal || !combat || !actor) return;
    const subject = Array.from(combat.combatants ?? []).find(
      (c) => c.actorId === actor.id || (token && c.token?.id === token.id),
    );
    if (!subject) return;
    await runOtherDeathReactions(combat, subject, "chariotDestroyed");
  } catch (err) {
    console.error(`${MODULE_ID} | #1156: Scuttle Away failed:`, err?.message ?? err);
  }
}

/** Runs the other-creature options for `trigger` about `subject` once per
 * round; returns the executed results. Never throws. */
async function runOtherDeathReactions(combat, subject, trigger) {
  try {
    const key = `${combat.id}:${subject.id}:${combat.round}:${trigger}`;
    if (otherDeathHandled.has(key)) return [];
    if (trigger === "died") await loadTriggerTable(); // #1699: the hash-pinned table the died rows check
    const options = collectOtherDeathReactionOptions(combat, subject, trigger);
    if (!options.length) return [];
    otherDeathHandled.add(key);
    const execute = (chosen, decision) => executeOtherDeathReaction(combat, chosen, decision);
    // #1699: free options each run on their own, apart from the one reaction pick.
    const { free, rest } = splitFreeOptions(options);
    const ran = rest.length ? await resolveReactions(combat, { trigger, subject, options: rest }, execute) : [];
    for (const option of free) ran.push(...(await resolveReactions(combat, { trigger, subject, options: [option] }, execute)));
    return ran;
  } catch (err) {
    console.error(`${MODULE_ID} | #1019: other-creature ${trigger} reactions failed:`, err?.message ?? err);
    return [];
  }
}

// --- #1699: own-event triggers (ownStrikeHit, ownDamageDealt, ownSpellCast) ---

/** #1699: the Foundry side of the free trigger abilities (npc-trigger-abilities.mjs holds the logic). */
function triggerAbilityDeps() {
  const typesOf = (opponent) => [...new Set((opponent.actor?.system?.actions ?? []).filter((a) => a.type === "strike").flatMap((a) => damageTypesForStrike(a)))];
  return {
    applyNpcSelfHeal,
    rollSave: rollNpcAbilitySave,
    loadEffect: (uuid) => fromUuid(uuid),
    effectSource: agentSelfEffectSource,
    createEffectItem: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    grantTempHp: writeLargerTempHp,
    applyDegree: applyNpcAbilityDegree, // #2379
    getImmunityUntil: getNpcAbilityImmunityUntil,
    get worldTime() { return globalThis.game?.time?.worldTime ?? 0; },
    postUsage: postNpcSelfUsage,
    emanation: resolveAreaHealRecipients,
    distanceFeet: (combat, a, b) => pf2eDistanceFeet(a.token, b.token, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5),
    opponentStrikeTypes: (combat, reactor) => detectableOpponents(combat, reactor).map(typesOf),
  };
}

/** #1699: runs a free trigger ability, then tells the GM what it could not automate. Spends no reaction. */
async function executeFreeTriggerAbility(combat, chosen) {
  const result = await executeTriggerAbility({ ...chosen, combat }, triggerAbilityDeps());
  if (result?.gmNote) await whisperGmContent(`<p>${foundry.utils.escapeHTML?.(String(result.gmNote)) ?? result.gmNote}</p>`);
  return result;
}

/** The executors for the own-event kinds; a free ability spends no reaction and posts its own card. */
export const executeOwnEventReaction = (combat, chosen, decision) =>
  chosen.def.shape === "tossMove" ? executeTossMove(combat, chosen, decision) // #2312: a reaction, not a free ability
  : chosen.def.kind === "frenzy" ? executeFrenzy(combat, chosen)
    : chosen.def.kind === "divineWeapon" ? executeDivineWeapon(combat, chosen)
      : chosen.def.kind === "sustainingSteel" ? executeSustainingSteel(combat, chosen)
      : chosen.def.kind === "bodyguardEffect" ? executeBodyguardEffect({ combat, reactor: chosen.reactor, ...chosen.ctx }, triggerAbilityDeps()) // #2149
      : chosen.def.kind === "debilitate" || chosen.def.kind === "chooseOneStrike" ? executeChooseOneStrike(combat, chosen)
        : executeFreeTriggerAbility(combat, chosen);

/**
 * #1701: applies the chosen option of Kharostan's Wicked Bite or a Debilitating Strike (a free action: no reaction
 * spent). The entry, the gate facts of the hit, the frequency and the live target are re-checked; a debilitation
 * the target already carries refuses inside the applier. The usage card and one frequency use come last.
 */
async function executeChooseOneStrike(combat, { reactor, ctx }) {
  await loadChooseOneTable();
  const entry = matchChooseOneEntry(getChooseOneTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "ownStrikeHit") return { performed: false };
  const target = combatantById(combat, ctx.target?.id);
  if (!target || !chooseOneStrikeGatesPass(entry, { ...ctx, target })) return { performed: false };
  const uses = ctx.item.system?.frequency?.value;
  if (entry.frequency === "item" && typeof uses === "number" && uses <= 0) return { performed: false };
  const option = expandOptions(entry, { critical: ctx.outcome === "criticalSuccess" }).find((o) => o.key === ctx.option?.key);
  if (!option) return { performed: false };
  const result = await applyNpcChooseOne(combat, reactor, ctx.item, entry, option, target);
  if (!result.performed) return result;
  await postNpcSelfUsage(ctx.item);
  return result;
}

let ownEventDepsOverride = null;
/** Test seam: overrides parts of the own-event deps (null restores them). */
export function setOwnEventDeps(overrides) {
  ownEventDepsOverride = overrides;
}
const ownEventDeps = () => ({
  resolveReactions,
  execute: executeOwnEventReaction,
  loadTriggerTable: async () => { await loadTriggerTable(); await loadRageTable(); await loadRiderTable(); await loadChooseOneTable(); await loadStrikeSaveTable(); }, // #2379, #1669: the frenzy rows read the rage table; #1700: Divine Weapon the rider table; #1701: the choose-one table
  distanceFeet: (combat, a, b) => pf2eDistanceFeet(a.token, b.token, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5),
  logNotOffered: (combat, reactor, trigger, labels) => logNotOffered({ combat, reactor, trigger, labels }, { append: appendAgentActionRecord, render: renderAgentTurnCard }), // #2143
  ...(ownEventDepsOverride ?? {}),
});
/** #2845: the collaborators unleash-psyche.mjs gets (it never imports this file, #2388): the plain-save damage is applyBasicSaveDamage's full-damage branch. */
const UNLEASH_PSYCHE_CORE = Object.freeze({
  emanation: resolveAreaHealRecipients, rollSave: rollNpcAbilitySave, applyCondition: applyConditionWithReactions,
  applyFullDamage: (roll, target, attacker, item) => applyBasicSaveDamage(roll, "failure", target, attacker, { rollOptions: areaDamageOptionsFor({ item }) }), // #3385: area iff the ability text says options:area-damage
  postUsage: postNpcSelfUsage,
});
// #2166: the turn-start trigger (turn-start-feat-trigger.mjs) fires through these deps; module.mjs's updateCombat handler calls it.
registerTurnStartFeatDeps(() => ({
  isActiveGm: isActiveGmClient, isModuleCombat, emitOwnEvent, ownEventDeps,
  selfEffectVocabulary: computeSelfEffectVocabularyEntries, runSelfEffectFeat: executeSelfEffectFeat,
  executeSustain: (combat, combatant, candidate) => executeSustain(combatant, candidate, sustainDepsFor(combat, combatant)),
  secondAct: (combat, combatant) => secondActAtTurnStart(combat, combatant, CHANGE_CHARACTERS_CORE), // #2130
  psyche: UNLEASH_PSYCHE_CORE, // #2845
  markStanceUsed: async (combat, combatantId) => setAgentTurnState(combat, combatantId, { ...getAgentTurnState(combat, combatantId), stanceUsed: true }),
}));

/**
 * #2088: createChatMessage (active GM only): a persistent bleed tick makes every creature within reach of the bleeding
 * one a reactor for `nearbyPersistentBleed` (Bloodletting). The bleeding creature's own ability does not fire (it is
 * not adjacent to itself); reach and the once-per-round frequency are the table entry's and the executor's checks.
 */
export async function handlePersistentBleedForBloodletting(message) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const bleed = persistentBleedFrom(message);
    if (!bleed) return;
    const combat = game.combats.contents.find((c) => (!bleed.sceneId || c.scene?.id === bleed.sceneId) && isModuleCombat(c));
    const damaged = combat?.combatants.find((c) => (bleed.targetTokenId && c === combatantForTokenId(combat, bleed.targetTokenId)) || (!bleed.targetTokenId && c.actorId === bleed.targetActorId));
    if (!damaged?.token) return;
    const ctx = { target: damaged, damageTypes: ["bleed"], damaged: bleed.amount };
    for (const reactor of combat.combatants) {
      if (reactor.id === damaged.id) continue;
      await emitOwnEvent(combat, reactor, "nearbyPersistentBleed", ctx, ownEventDeps());
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2088: persistent bleed reactions failed:`, err?.message ?? err);
  }
}

/** #1699: `ownSpellCast`, once per cast, right after the spell is cast. */
async function emitOwnSpellCast(combatant, { divineSlot = false, spell = null, entry = null } = {}) {
  // #1700: Divine Weapon reads divineSlot. #1872: Sustaining Steel reads the spell, the rank it was cast at and whether a
  // spell slot paid for it; a cast with no spell (the innate-cast sites) carries neither and never offers it.
  const ctx = { divineSlot };
  if (spell) {
    const rank = spell.rank ?? spellstrikeSpellRank(spell); // SpellPF2e#rank is the cast rank (pf2e.mjs 54452)
    Object.assign(ctx, { spell, spellRank: Number.isFinite(rank) ? rank : null, slotCast: isSlotCast(entry, spell) });
  }
  await emitOwnEvent(combatant?.combat, combatant, "ownSpellCast", ctx, ownEventDeps());
}

/**
 * #1699: `entry.cast(spell, opts)`, then the caster's `ownSpellCast`.
 * Known gap: PF2e's SpellcastingEntry#cast resolves void (no cast/cancel
 * signal), so a cancelled or declined cast still emits ownSpellCast; the
 * castInnateSpell sites can check `cast.cast` because that wrapper returns one.
 */
async function castSpellEntry(combatant, entry, spell, opts) {
  const cast = await entry.cast(spell, opts);
  await emitOwnSpellCast(combatant, { divineSlot: isDivineSlotCast(entry, spell), spell, entry });
  return cast;
}

const finishDamageBy = (combat, tracked, outcome) => { const c = combat ?? tracked?.attacker?.combat; const memo = recordFakeOutDamage(c, tracked); return finishOwnDamage(c, tracked, outcome, ownEventDeps()).then((r) => memo.then(() => r)); }; // #2288: Fake Out's damage memory, started beside (never before) the own-event emission, which keeps its synchronous start

// --- #960: save- and condition-triggered reactions -------------------------


/** Saves/conditions the module is driving itself right now (it rolled, or is
 * applying, them): the system-owned handlers below ignore these, since the
 * module-owned path already offered the reactions. */
// #2728: the two depth counters live in combat-state.mjs (enter/leave accessors).
/** #963: whether the module itself is applying a condition right now (the
 * interception layer must not negate a module-owned application). */
export const isModuleApplyingCondition = () => isModuleConditionApplying();
/** #1035: whether the module is rolling a save itself right now (the
 * `Check.roll` reroll interception must leave those to applySaveReactions). */
export const isModuleRollingSave = () => isModuleSaveRolling();

/** #960: a function that rolls `saver`'s save again (Cat's Luck, Shift Fate,
 * Distracting Frolic) -- a real, visible chat message, never a silent swap.
 * `rollArgs` carries the original roll's origin / options when it had any.
 * Returns `{ total, natural, outcome }` or null when it cannot be rolled. */
function saveRerollFor(saver, saveSlug, dc, rollArgs = {}) {
  // #2289: `bonus` is a row's reroll bonus (Grit and Tenacity's +2 circumstance); the other rerolls roll plainly.
  return async (bonus = null) => {
    const statistic = saver?.actor?.saves?.[saveSlug];
    if (!statistic) return null;
    enterModuleSaveRoll();
    try {
      const roll = await statistic.roll({ dc: { value: dc }, createMessage: true, skipDialog: true, ...rollArgs, ...gritRerollArgs(bonus) });
      const summary = summarizeSaveRoll(roll);
      return summary.outcome ? summary : null;
    } catch (err) {
      console.error(`${MODULE_ID} | #960: re-rolling ${saver?.name}'s ${saveSlug} save failed:`, err?.message ?? err);
      return null;
    } finally {
      leaveModuleSaveRoll();
    }
  };
}

/**
 * #960: offers the `saveRolled` reactions for one rolled save and returns the
 * outcome the caller must use (the raw one when nothing reacted). Never
 * throws: a failing reaction leaves the original outcome standing.
 * `info`: `{ outcome, total, natural, dc, saveSlug, traits, reroll }`.
 * #1034's Check.roll wrapper should call this once it has the rolled check.
 */
export async function applySaveReactions(combat, saver, info) {
  const raw = info?.outcome ?? null;
  if (!raw) return raw;
  try {
    const event = {
      outcome: raw,
      total: info.total ?? null,
      natural: info.natural ?? null,
      dc: info.dc,
      saveSlug: info.saveSlug,
      traits: saveTraits(info.traits),
      owned: info.owned !== false,
      spell: info.spell ?? null, // #1021: Capture Spell / Reflect Spell need the spell's rank
    };
    const options = collectSaveReactionOptions(combat, saver, event);
    if (!options.length) return raw;
    const state = { event };
    const reroll = info.reroll ?? saveRerollFor(saver, info.saveSlug, info.dc);
    await resolveReactions(combat, { trigger: "saveRolled", subject: saver, options }, (chosen, decision) =>
      executeSaveReaction(combat, chosen, decision, state, reroll),
    );
    return state.event.outcome ?? raw;
  } catch (err) {
    console.error(`${MODULE_ID} | #960: save reactions failed, keeping the rolled outcome:`, err?.message ?? err);
    return raw;
  }
}

/**
 * #960: the module-owned save: rolls `target`'s `saveSlug` save against `dc`
 * exactly as every spell/ability call site always has (same roll arguments,
 * outcome read off the new chat message), offers the reactions, and returns
 * the (possibly adjusted) outcome string for the caller to use in place of
 * its own `outcome` -- no message flag is written or re-read, so damage and
 * condition application downstream simply use the returned value. `options`:
 * `{ spell }` (its traits feed trait-conditioned reactions) or `{ traits }`.
 * `combat` may be omitted (derived from the target).
 */
export async function rollSaveWithReactions(combat, caster, target, saveSlug, dc, options = {}) {
  dc = controlDc(combat, caster, target, dc); // #2340
  const saveStat = target.actor?.saves?.[saveSlug];
  if (!saveStat) return null;
  // #1021: a spell the module cast is offered to the spell-counteracting
  // reactions before the save is rolled (once per casting when the caller
  // already did it and passed `intercepted`, else per target). A target the
  // spell was counteracted for -- or every target of a countered casting --
  // is unaffected: no save, a critical success (no damage, no condition).
  if (options.spell) {
    const intercepted =
      options.intercepted ??
      (await seam.interceptSpellCasting(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, caster, [target], options.spell, dc, {
        requiresSave: true,
        autoRedirect: false,
        tradition: options.tradition,
      }));
    if (intercepted.cancelledCasting || intercepted.cancelledFor.has(target.id)) return "criticalSuccess";
  }
  let roll;
  enterModuleSaveRoll();
  try {
    // #1452: a Reflex save against an area effect carries `area-effect` (what
    // Effect: Cover's reflex modifier is predicated on) and gets standard /
    // greater cover from the area's origin. No `area` -> exactly the old roll.
    const areaSave = options.area && saveSlug === "reflex";
    const areaOptions = areaEffectOptionsFor({ item: options.spell, area: options.area, save: saveSlug }); // #4005: every save type, not only Reflex
    const rollArgs = areaOptions.length
      ? { dc: { value: dc }, createMessage: true, extraRollOptions: areaOptions, ...(options.modifiers?.length ? { modifiers: options.modifiers } : {}) } // #3650: a per-target modifier (Reflective Arrows' bright-light penalty)
      : { dc: { value: dc }, createMessage: true, ...(options.modifiers?.length ? { modifiers: options.modifiers } : {}) };
    roll = areaSave
      ? await withSaveCover(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, options.area, target, () => saveStat.roll(rollArgs))
      : await saveStat.roll(rollArgs);
  } finally {
    leaveModuleSaveRoll();
  }
  const outcome = game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
  if (!outcome) return outcome;
  const summary = summarizeSaveRoll(roll);
  const traits = options.traits ?? options.spell?.system?.traits?.value ?? [];
  const finalOutcome = await applySaveReactions(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc,
    saveSlug,
    traits,
    owned: true,
    spell: options.spell ? { name: options.spell.name, rank: castRank(options.spell), casterName: caster?.name } : null,
  });
  // #2590: Panic the Dead rides the final outcome of a Heal save (panic-the-dead-hooks.mjs; never throws).
  if (options.spell) await panicAfterAiSave(combat ?? caster?.combat ?? null, caster, target, options.spell, finalOutcome);
  return finalOutcome;
}

/** #1021: the injected machinery spell-intercept.mjs needs (it cannot import
 * this file without a cycle). */
function spellInterceptDeps(autoRedirect) {
  return {
    resolveReactions,
    markReactionUsed,
    getReactionUsed,
    sameSideAs,
    hasLineOfSight,
    isAbilityRecharged,
    setAbilityRecharge,
    actionItemSlug,
    decisionNote: reactionDecisionNote,
    autoRedirect,
    // Alter Dweomer (arcane): the caster takes basic-Reflex-save force damage.
    feedbackDamage: async (combat, reactor, caster, { dc, formula }) => {
      const outcome = await rollSaveWithReactions(combat, reactor, caster, "reflex", dc);
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[force]`);
      await roll.evaluate();
      await applyBasicSaveDamage(roll, outcome, caster, reactor); // not-area: the one caster takes the feedback
      return outcome;
    },
  };
}

/**
 * #1021: offers one casting to the `spellCast` reactions (Canceling Rune,
 * Retune, Counterspell, Alter Dweomer, Reflect Spell's portal-eater form).
 * `spell` is the cast spell item, `dc` its caster's spell DC. Returns
 * `{ cancelledFor, cancelledCasting, redirects, preEffects }`; never throws.
 * `autoRedirect: true` means the caller re-runs the spell on the caster for
 * each redirect (see `applyRedirectedSpell`).
 */
export async function interceptSpellCasting(combat, casterCombatant, targets, spell, dc, { requiresSave = true, autoRedirect = false, tradition = null } = {}) {
  if (!combat || !casterCombatant || !spell) return NO_INTERCEPTION;
  const entryTradition = tradition ?? spell.spellcasting?.tradition ?? spell.spellcasting?.system?.tradition?.value ?? null;
  return interceptAiCastSpell(combat, casterCombatant, { spell, dc, tradition: entryTradition, requiresSave }, targets, spellInterceptDeps(autoRedirect));
}

/**
 * #1391: the `spellCast` reaction options for a PLAYER's casting, read
 * synchronously by reaction-intercept.mjs's `preCreateChatMessage` branch.
 * `targets` are combatants. Same gates as the AI-cast path.
 */
export function collectPlayerSpellReactionOptions(combat, casterCombatant, targets, spell, dc, { tradition = null, requiresSave = true } = {}) {
  return collectSpellCastReactionOptions(combat, casterCombatant, { spell, dc, tradition, requiresSave }, targets, spellInterceptDeps(false));
}

/**
 * #1391: the GM-side commit of a marked player cast. Re-collects the options
 * against the authoritative state, restricted to the reactors the marker
 * named, and resolves them like an AI cast (counteract roll, reaction used,
 * announcement). The card has already resolved for the table, so
 * `autoRedirect` is off: the announcement tells the GM to apply a cancel or
 * redirect by hand. Never throws.
 */
export async function commitPlayerSpellReaction(combat, decision, spell) {
  const members = Array.from(combat?.combatants ?? []);
  const caster = members.find((c) => c.id === decision?.casterId);
  if (!caster || !spell) return NO_INTERCEPTION;
  const targets = members.filter((c) => (decision.targetIds ?? []).includes(c.id));
  return interceptAiCastSpell(
    combat,
    caster,
    { spell, dc: decision.dc, tradition: decision.tradition ?? null, requiresSave: decision.requiresSave !== false, onlyReactors: new Set(decision.reactorIds ?? []) },
    targets,
    spellInterceptDeps(false),
  );
}

/** #1021: Retune / Reflect Spell (portal eater) turned a spell back on its
 * caster: the caster saves against its own DC and takes the damage, once per
 * redirect. The `noIntercept` marker stops the re-run being intercepted. */
async function applyRedirectedSpell(combatant, intercepted, spell, save, dc) {
  for (let i = 0; i < intercepted.redirects.length; i++) {
    const outcome = await rollSaveWithReactions(combatant.combat, combatant, combatant, save, dc, {});
    const damageRoll = await spell.rollDamage?.({ target: { document: combatant.token }, outcome, createMessage: true });
    await applyBasicSaveDamage(damageRoll, outcome, combatant, null, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385
  }
}

/**
 * #960: saves the SYSTEM rolled (a player's spell against an agent-controlled
 * creature, a save button clicked on a card). Seen through the
 * `saving-throw` chat message: reactions run automatically in a GM-less
 * hosted run and through #931's GM-confirm card when a human GM is present.
 * An adjusted result is announced publicly and recorded on the message
 * (`flags.pf2e-dungeon-crawl.reactionAdjustedOutcome`); whether the system's
 * own spell/damage cards honor an edited outcome is unverified, so the
 * message's `pf2e` context is never rewritten and the GM is told to apply
 * the adjusted result by hand. Active GM only; module-rolled saves are
 * skipped. Registered against `createChatMessage` in module.mjs.
 */
export async function handleSaveRollForReactions(message) {
  try {
    if (!isActiveGmClient() || isModuleSaveRolling()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "saving-throw" || !context.outcome) return;
    if (message.id && handledSaveMessages.has(message.id)) return;
    // #1035: a reroll reaction already shaped this card before it existed.
    if (message.flags?.[MODULE_ID]?.saveRerollReaction || message.flags?.[MODULE_ID]?.unveilSecretReveal) return;
    // #1392: the interception layer already corrected this card before it existed.
    if (message.flags?.[MODULE_ID]?.saveReactionIntercept) return;
    const found = findCombatantForSpeaker(message.speaker) // #3135: no speaker.token on an unlinked actor's save;
    if (!found || !isModuleCombat(found.combat)) return;
    const { combat, combatant: saver } = found;
    if (saver.isDefeated) return;
    const dc = Number(context.dc?.value);
    const saveSlug = SAVE_SLUGS.find((s) => (context.domains ?? []).includes(s)) ?? null;
    if (!Number.isFinite(dc) || !saveSlug) return;
    const roll = message.rolls?.[0];
    const event = {
      outcome: context.outcome,
      total: roll?.total ?? null,
      natural: naturalD20(roll),
      dc,
      saveSlug,
      traits: saveTraits(context.options),
      owned: false,
    };
    const options = collectSaveReactionOptions(combat, saver, event);
    if (!options.length) return;
    if (message.id) handledSaveMessages.add(message.id);
    const mode = defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: isGmLessCombat(combat) });
    const state = { event };
    const reroll = saveRerollFor(saver, saveSlug, dc);
    await resolveReactions(combat, { trigger: "saveRolled", subject: saver, options }, (chosen, decision) =>
      mode === "automatic"
        ? executeSaveReaction(combat, chosen, decision, state, reroll)
        : postSaveReactionConfirmCard(combat, chosen, saver, decision, event, message.id),
    );
    await recordAdjustedSaveMessage(message, state.event.outcome, event.outcome);
  } catch (err) {
    console.error(`${MODULE_ID} | #960: save-roll reaction check failed:`, err?.message ?? err);
  }
}

/** #960: the GM's answer to a save-reaction confirm card (called from
 * `answerReactionConfirm`). */
async function answerSaveReaction(combat, pending, reactor, def, use) {
  const saver = combatantById(combat, pending.save?.saverId);
  if (!use || !saver || !reactor || !def) return;
  const message = pending.save.messageId ? game.messages?.get?.(pending.save.messageId) : null;
  const flagged = message?.flags?.[MODULE_ID]?.reactionAdjustedOutcome;
  const original = pending.save.event;
  const state = { event: flagged ? { ...original, outcome: flagged } : { ...original } };
  const item = reactionItemsFor(reactor.actor).find((f) => f.def.id === def.id)?.item;
  const chosen = { reactor, def, ctx: { item, subject: saver, saverIsAllyOfReactor: pending.save.saverIsAllyOfReactor } };
  const reroll = saveRerollFor(saver, original.saveSlug, original.dc);
  await executeSaveReaction(combat, chosen, { source: "gm", rationale: null }, state, reroll);
  await recordAdjustedSaveMessage(message, state.event.outcome, original.outcome);
}

// --- #960: condition negation (Slough Skin) --------------------------------

/**
 * #960: applies `condition` (`{ slug, value }`) to `target` the way
 * `applyNpcAbilityCondition` does, after offering the `conditionIncoming`
 * reactions (Slough Skin). Returns `"negated"` when a reaction stopped it,
 * else `applyNpcAbilityCondition`'s own boolean. Only for a condition a
 * HOSTILE source is putting on `target`: pass the acting combatant as
 * `source` -- a creature never negates a condition it inflicts on itself
 * (the reaction answers an incoming threat, not the reactor's own choice).
 */
export async function applyConditionWithReactions(combat, target, condition, { source = null } = {}) {
  if (combat && source?.id !== target?.id) {
    try {
      const options = collectConditionReactionOptions(combat, target, condition.slug);
      if (options.length) {
        const ran = await resolveReactions(
          combat,
          { trigger: "conditionIncoming", subject: target, options },
          (chosen, decision) => executeConditionReaction(combat, chosen, decision),
        );
        if (ran.some((r) => r.result?.negated)) return "negated";
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #960: condition reactions failed, applying the condition:`, err?.message ?? err);
    }
  }
  enterModuleCondition();
  try {
    // #1784: a condition that carries a `sourceFamily` is also flagged with the applying creature's
    // actor id, so a later use can tell "drained by THIS creature's gaze" from another Drained.
    const tagged = condition.sourceFamily && source?.actor?.id ? { ...condition, sourceActorId: source.actor.id } : condition;
    const applied = await applyNpcAbilityCondition(target.actor, tagged);
    await recordExpiryOutsideCombat(combat, target, tagged, applied, { source: source?.name ?? null }); // #2727: no combat holds the target: the actor store ends it on the world clock
    return applied;
  } finally {
    leaveModuleCondition();
  }
}

/**
 * #960: a harmful condition the SYSTEM (or any module path that does not go
 * through `applyConditionWithReactions`) just created on an agent-controlled
 * creature. Slough Skin negates it by deleting the new condition item --
 * automatically in a GM-less run, through a GM-confirm card otherwise.
 * Skipped while the module itself is applying a condition, and on the
 * reactor's own turn (a condition it just put on itself is not an incoming
 * threat). Active GM only; registered against `createItem` in module.mjs.
 */
export async function handleConditionCreatedForReactions(item) {
  try {
    if (!isActiveGmClient() || isModuleConditionApplying()) return;
    if (item?.type !== "condition" || !item.actor || item.actor.type === "character") return;
    const slug = item.slug ?? item.system?.slug;
    if (!isHarmfulCondition(slug)) return;
    const combat = (game.combats?.contents ?? []).find(
      (c) => isModuleCombat(c) && Array.from(c.combatants ?? []).some((x) => x.actor?.id === item.actor.id),
    );
    if (!combat) return;
    const reactor = Array.from(combat.combatants).find((x) => x.actor?.id === item.actor.id);
    if (combat.combatant?.id === reactor.id) return;
    const options = collectConditionReactionOptions(combat, reactor, slug);
    if (!options.length) return;
    const mode = defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: isGmLessCombat(combat) });
    await resolveReactions(combat, { trigger: "conditionIncoming", subject: reactor, options }, async (chosen, decision) => {
      if (mode === "automatic") {
        const result = await executeConditionReaction(combat, chosen, decision);
        await item.delete();
        return result;
      }
      return postConditionConfirmCard(combat, chosen, reactor, decision, item);
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #960: condition reaction check failed:`, err?.message ?? err);
  }
}

/** #1019: the damage seam's other-creature `reducedToZero` step. Returns
 * true when the drop was handled (Responsive Recovery kept the creature
 * standing, or Preserve Prey applied its own unconscious-not-dying state)
 * so the normal defeat is skipped. A party character already down is not
 * "reduced to 0" again. */
async function applyOtherDropReactionsAtSeam(combat, target) {
  if (target.isDefeated || isDownedCharacter(target)) return false;
  const ran = await runOtherDeathReactions(combat, target, "reducedToZero");
  return ran.some((r) => r.result?.cancelDefeat || r.result?.preserved);
}

/** #959: runs `reactor`'s death reactions (at most one -- a creature has one
 * reaction per round) and reports whether the defeat was cancelled. Never
 * throws. Idempotent per combatant per round. */
async function runDeathReactions(combat, reactor, { allowDefeated = false } = {}) {
  try {
    const options = collectDeathReactionOptions(combat, reactor, { allowDefeated });
    if (!options.length) return { cancelled: false };
    const rounds = deathHandledRounds(combat, reactor.id);
    if (rounds.has(combat.round)) return { cancelled: false };
    rounds.add(combat.round);
    await persistDeathHandled(combat, reactor.id).catch(() => {});
    const ran = await resolveReactions(
      combat,
      { trigger: "reducedToZero", options },
      (chosen, decision) => executeDeathReaction(combat, chosen, decision),
    );
    return { cancelled: ran.some((r) => r.result?.cancelled) };
  } catch (err) {
    console.error(`${MODULE_ID} | #959: death reaction failed:`, err?.message ?? err);
    return { cancelled: false };
  }
}

/** #2127: what mist-escape-runtime.mjs takes by injection: Turn to Mist through the prose executor, the form end, the defeat, the clock. */
export function mistEscapeDeps() {
  return {
    turnToMist: async (combat, combatant) => {
      const deps = await proseDeps();
      const item = deps.actorActionItems(combatant.actor).find((i) => /^Turn to Mist\b/i.test(i.name ?? ""));
      const entry = item ? matchProseEntry(deps.table, item).entry : null;
      if (!entry) return false;
      const out = await executeNpcProseCandidate(combat, combatant, { family: "prose", itemId: item.id, entryKey: entry.key, mode: "on" }, deps);
      return out?.performed === true;
    },
    endForm: async (actor, reason) => endForm(actor, await proseDeps(), { reason }),
    defeat: (combatant) => seam.applyDefeatIfReducedToZero(combatant),
    now: () => game.time?.worldTime ?? 0,
    announce: (html) => ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML?.(html) ?? html}</p>` }),
  };
}

/** #959: the damage seam's death-reaction step. Returns true when the
 * defeat was cancelled. A second concurrent caller waits for the first
 * (never defeating the creature mid-reaction) and reports cancelled. */
async function applyDeathReactionsAtSeam(combat, target) {
  const key = `${combat.id}:${target.id}`;
  if (deathReactionsInFlight.has(key)) {
    await deathReactionsInFlight.get(key);
    return true;
  }
  let release;
  deathReactionsInFlight.set(key, new Promise((resolve) => (release = resolve)));
  try {
    const free = await runFreeDeathCancels(combat, target);
    if (free.cancelled) return true;
    if (free.mistEscape && (await useMistEscape(combat, target, free.mistEscape, mistEscapeDeps()))) return true; // #2127
    return (await runDeathReactions(combat, target)).cancelled;
  } finally {
    deathReactionsInFlight.delete(key);
    release();
  }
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

async function detonateBlast(combat, blast) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const { params } = blast;
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.SelfDestructBlastChat", {
      name: esc(blast.reactorName),
      damage: `${params.damageFormula} ${params.damageType}`,
      save: esc(params.save),
      dc: params.dc,
    }),
  });
  const affected = combat.combatants.filter(
    (c) =>
      c.id !== blast.reactorId &&
      c.token &&
      c.actor &&
      (!c.isDefeated || isDownedCharacter(c)) &&
      inEmanation(blast.rect, squareRect(c.token, gridSize), params.distanceFeet, blast.feetPerSquare),
  );
  if (!affected.length) return affected;
  await withDialogsSuppressed(async () => {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const roll = new DamageRollClass(`(${params.damageFormula})[${params.damageType}]`);
    await roll.evaluate();
    for (const target of affected) {
      try {
        const saveStat = target.actor.saves?.[params.save];
        if (!saveStat) continue;
        const saveRoll = await saveStat.roll({ dc: { value: params.dc }, createMessage: true });
        const degree = saveRoll?.degreeOfSuccess;
        const outcome =
          degree != null
            ? ["criticalFailure", "failure", "success", "criticalSuccess"][degree]
            : (game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? "failure");
        await applyBasicSaveDamage(roll, outcome, target, null, { rollOptions: areaDamageOptionsFor({ area: "burst" }) }); // #3385: the blast is a burst
      } catch (err) {
        console.error(`${MODULE_ID} | #959: Self-Destruct on ${target.name} failed:`, err?.message ?? err);
      }
    }
  });
  return affected;
}

/** #959: detonates every pending Self-Destruct whose (round, turn) has been
 * reached. GM-only. Returns whether any detonated (the caller then re-checks
 * whether the combat is decided). */
export async function detonateDuePendingBlasts(combat) {
  if (!game.users?.activeGM?.isSelf || !combat) return false;
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  const due = pendingBlastsOf(combat).filter(
    (b) => round > b.detonateAt.round || (round === b.detonateAt.round && turn >= b.detonateAt.turn),
  );
  for (const blast of due) {
    await removePendingBlast(combat, blast.id);
    await detonateBlast(combat, blast);
  }
  return due.length > 0;
}

/** #979: Erosion Aura's start-of-turn damage. When a creature's turn starts
 * inside a living bearer's emanation (the bearer itself is excluded), it
 * attempts the aura's basic save and takes the damage, announced publicly.
 * Once per turn start (guarded by a combat flag), GM client only; one
 * creature's or aura's failure never stops the rest. The aura's resistance
 * and Hardness reductions are applied by the IWR registry (#1052). */
export async function applyErosionAuraTurnStart(combat) {
  if (!game.users?.activeGM?.isSelf || !combat || !isModuleCombat(combat)) return;
  const creature = combat.combatant;
  if (!creature?.token || creature.isDefeated) return;
  const bearers = erosionAuraBearers(combat, creature.id);
  if (!bearers.length) return;
  const stamp = `${combat.round ?? 0}:${combat.turn ?? 0}:${creature.id}`;
  if (combat.getFlag?.(MODULE_ID, "erosionAuraLast") === stamp) return;
  await combat.setFlag?.(MODULE_ID, "erosionAuraLast", stamp);
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  for (const { combatant: bearer, item, aura } of bearers) {
    if (!auraInRange(combat, bearer, creature, aura.radiusFeet)) continue;
    try {
      const outcome = await rollNpcAbilitySave(bearer, creature, item, {
        save: aura.save,
        dc: aura.dc,
        traits: [...(item.system?.traits?.value ?? [])],
        rollOptions: [],
      });
      if (!outcome) {
        await whisperGmContent(`<p>${esc(creature.name)}: ${esc(item.name)} ${aura.save} DC ${aura.dc}: no save result -- apply ${esc(aura.damage)} by hand.</p>`);
        continue;
      }
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(aura.damage);
      await roll.evaluate();
      await applyBasicSaveDamage(roll, outcome, creature, bearer, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the aura text says options:area-damage
      await ChatMessage.create({
        content: `<p>${esc(bearer.name)}'s ${esc(item.name)}: ${esc(creature.name)} ${esc(SAVE_OUTCOME_TEXT[outcome] ?? outcome)} on the ${esc(aura.save)} save (DC ${aura.dc}).</p>`,
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #979: ${item.name} against ${creature.name} failed:`, err?.message);
    }
  }
}

/** #959: re-checks a combat after a Self-Destruct detonated or was
 * cancelled (the hold in autoResolveIfDecided deferred its resolution). */
export function maybeResolveCombat(combat) {
  return combat && isModuleCombat(combat) ? autoResolveIfDecided(combat) : null;
}

/** #959: `createChatMessage` hook target -- an adjacent creature's
 * successful Disable a Device check cancels a pending Self-Destruct. */
export async function handleSelfDestructCancelCheck(message) {
  if (!game.users?.activeGM?.isSelf) return null;
  const actorId = message?.speaker?.actor ?? message?.actor?.id ?? null;
  if (!actorId) return null;
  const combat = game.combats?.find?.((c) => isModuleCombat(c) && hasPendingBlasts(c) && c.combatants.some((cb) => cb.actorId === actorId));
  if (!combat) return null;
  const checker = combat.combatants.find((cb) => cb.actorId === actorId);
  if (!checker?.token) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const checkerRect = squareRect(checker.token, gridSize);
  for (const blast of pendingBlastsOf(combat)) {
    if (!isCancelCheck(message, blast.params.cancel.dc)) continue;
    if (!isAdjacent(blast.rect, checkerRect)) continue;
    await removePendingBlast(combat, blast.id);
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    await ChatMessage.create({
      content: game.i18n.format("PF2EDC.Dungeon.Combat.SelfDestructCancelChat", {
        name: esc(checker.name),
        reactor: esc(blast.reactorName),
      }),
    });
    return maybeResolveCombat(combat);
  }
  return null;
}

let coverFallbackLogged = false;

/** The data to create the cover effect at `level`: the system's own
 * "Effect: Cover" with its ChoiceSet preselected, else the flat fallback. */
async function coverEffectData(level, { selector = "ac" } = {}) {
  const bonus = COVER_BONUS[level];
  try {
    const src = await fromUuid(COVER_EFFECT_UUID);
    if (src) {
      const data = src.toObject();
      delete data._id;
      const selection = { bonus, level };
      const rule = data.system?.rules?.find((r) => r.key === "ChoiceSet" && r.flag === "cover");
      if (rule) {
        rule.selection = selection;
        data.flags = { ...data.flags, pf2e: { ...data.flags?.pf2e, rulesSelections: { ...data.flags?.pf2e?.rulesSelections, cover: selection } } };
        return data;
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | Effect: Cover lookup failed`, err);
  }
  if (!coverFallbackLogged) {
    coverFallbackLogged = true;
    console.warn(`${MODULE_ID} | system "Effect: Cover" unavailable; using the flat cover effect`);
  }
  return coverFlatEffectData(level, { selector });
}

/**
 * Runs `roll` with a temporary PF2e "Effect: Cover" (#96, #1441) at the level
 * the shared `coverBetween` calculator computes between `attacker` and
 * `target` (lesser +1 from creatures in the line, standard +2 from cover items
 * and much larger creatures, greater +4 from Take Cover) applied to `target`'s
 * actor -- removed again immediately after, in a `finally`, so the bonus
 * applies to exactly this one roll. Nothing is created when the target
 * already has an equal-or-better cover effect (circumstance bonuses do not
 * stack), or for none / no-line-of-effect. A calculator failure means no cover
 * bonus and never blocks the attack.
 */
export async function withCoverBonus(combat, attacker, target, roll) {
  let effect = null;
  try {
    const input = coverInputFor(combat, attacker, target);
    const result = coverBetween(input);
    const existingBonus = COVER_BONUS[input.targetEffectLevel ?? "none"] ?? 0;
    if (result.bonus > 0 && result.bonus > existingBonus) {
      const data = await coverEffectData(result.level);
      [effect] = await target.actor.createEmbeddedDocuments("Item", [data]);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | cover calculation failed; no cover bonus`, err);
  }
  try {
    return await roll();
  } finally {
    if (effect) await effect.delete();
  }
}


/**
 * Runs `roll` (one Reflex save against an area effect) with a temporary
 * "Effect: Cover" on `target`'s actor at the standard/greater level
 * `coverBetween(..., forRoll: "save")` computes from the area's origin cell
 * (#1452). Rules (pf2e 8.5.0 packs): Effect: Cover's `reflex` FlatModifier has
 * predicate `area-effect` and the same bonus as the effect (+2 standard, +4
 * greater); lesser cover is AC-only so it yields nothing here. Same lifecycle
 * as `withCoverBonus`: created only when it beats the target's own existing
 * effect's bonus, deleted in a `finally`; a calculation failure logs and means
 * no cover, never a blocked save. The caller's roll must carry the
 * `area-effect` roll option for the effect to apply.
 * @param {object} area `{ origin: {gx, gy}, shape }`
 */
export async function withSaveCover(combat, area, target, roll) {
  let effect = null;
  try {
    if (combat && isCell(area?.origin) && target?.token && target?.actor && Number.isFinite(target.token.x) && Number.isFinite(target.token.y)) {
      const gridSize = combat.scene?.grid?.size ?? 100;
      const originToken = {
        id: AREA_ORIGIN_TOKEN_ID,
        x: area.origin.gx * gridSize,
        y: area.origin.gy * gridSize,
        width: 1,
        height: 1,
      };
      const input = coverInputFor(combat, { token: originToken }, target);
      const result = coverBetween({ ...input, forRoll: "save" });
      const existingBonus = COVER_BONUS[input.targetEffectLevel ?? "none"] ?? 0;
      if (result.bonus > 0 && result.bonus > existingBonus) {
        const data = await coverEffectData(result.level, { selector: "reflex" });
        [effect] = await target.actor.createEmbeddedDocuments("Item", [data]);
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | save cover calculation failed; no cover bonus`, err);
  }
  try {
    return await roll();
  } finally {
    if (effect) await effect.delete();
  }
}

// #1452: trap-combat cannot import this file; it calls this wrapper for an
// area trap's Reflex save. The trap's own cell is a burst's center.
setTrapSaveCover(({ scene, hazardToken, target }, roll) => {
  const gridSize = scene?.grid?.size ?? 100;
  return withSaveCover(
    { scene, combatants: [] },
    { origin: tokenCell(hazardToken, gridSize), shape: "burst" },
    target,
    roll,
  );
});

/**
 * Rolls `combatant`'s first ready strike against `target` and, on a hit,
 * rolls and applies damage — confirmed live (see ITEM-8 in docs/backlog.md):
 * a strike's own roll()/damage() never forwards a skipDialog option, so the
 * *user's* own showCheckDialogs/showDamageDialogs flags are toggled off for
 * the duration and always restored in the finally, even on error. `{document:
 * target.token}` as the roll target works with no dependency on which scene
 * is currently rendered on this client's canvas.
 */
export function rollAndApplyStrike(...args) { return withModuleRoll(() => rollAndApplyStrikeMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
    return await withZoneTargetToggle(combat, combatant, target, () => withCoverBonus(combat, combatant, target, async () => {
      const targetRef = { document: target.token };
      const offGuardBefore = hasOffGuard(target.actor); // #1699: read before the roll and its riders
      await strike.variants[0].roll({ target: targetRef, createMessage: true, ...(await preAttackAssist(combat, combatant, target, withControlExtras(combat, combatant, target, null))) }); // #2288, #2340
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

/**
 * Hook target for `updateCombat` — module.mjs registers this whenever the
 * turn or round changes. Plays the current combatant's turn automatically if
 * it isn't a real party member: move adjacent to the nearest opponent if not
 * already, strike once, apply the result, advance the turn. A real party
 * character's own combatant is left entirely alone — checked by membership
 * in `game.actors.party.members` (`partyActorIds`), not Foundry's
 * `hasPlayerOwner`, which came back false for actual party actors on the
 * real deployed world (a solo-GM world with no separate player-role users)
 * and let their turns get auto-played right alongside the NPCs. If the next
 * combatant is also non-party, this fires again naturally off that same
 * `nextTurn()` call — no explicit recursion needed here.
 */
export async function autoPlayCombatantTurnIfDue(combat) {
  if (!game.user.isGM || !isModuleCombat(combat)) return;
  unpauseIfGmLessRun(combat.scene?.id);
  const combatant = combat.combatant;
  if (!combatant) return;
  // #20: check the already-authoritative flag before re-deriving party
  // membership — a real party actor's own hasPlayerOwner is true under
  // this deployment's actual ownership model (each Trusted-User player
  // OWNERs their own actor), so re-deriving eligibility here instead of
  // trusting the flag startCombat already set would let this exclusion
  // fire even for a run's AI-controlled party actor. Leaves the
  // pre-existing exclusion of a manually-added, player-summoned ally
  // (which never receives this flag) completely unchanged.
  // #2965: a controlled creature's turn is announced; a player-driven thrall is left to the GM.
  if ((await announceControlledTurn(combat, combatant, { post: (html) => ChatMessage.create({ content: html }) })) === "gm") return;
  if (isExcludedFromAutoPlay(combatant, partyActorIds())) return;

  // #2664: a complex hazard in the combat takes its own turn (a reviewed routine, else a GM card).
  if (isHazardCombatant(combatant)) {
    await playHazardTurn(combat, combatant);
    return;
  }

  // #983: a summoned minion never takes its own turn (PF2e minion trait) --
  // it acts only inside its summoner's commandMinion action.
  if (combatant.getFlag(MODULE_ID, "minionOf")) {
    await combat.nextTurn();
    return;
  }

  if (combatant.isDefeated) {
    await combat.nextTurn();
    return;
  }

  // #616: every sneaker unnoticed -> no offensive action; end the turn at once
  // on both paths (agent path must not call the service or arm the timeout).
  if (isUnawareHostile(combat, combatant)) {
    await endUnawareTurn(combat, combatant);
    return;
  }

  if (combatant.getFlag(MODULE_ID, "agentControlled") || controlledTurnMode(combat, combatant) === "ai") { // #2965
    // Not awaited — arms a background timeout and returns immediately, same
    // fire-and-forget style module.mjs's own updateCombat hook already uses
    // to call this function. runAgentDecisionLoop is the thing that actually
    // decides and applies this turn's actions against the hosted agent
    // service; armAgentTimeout is only the heuristic fallback that fires if
    // that loop never resolves in time (unconfigured service, slow/failed
    // fetch, etc.) — it races runAgentDecisionLoop rather than depending on
    // it.
    noteAgentPhase(combat, combatant.id, "setup");
    armAgentTimeout(combat, combatant);
    runAgentDecisionLoop(combat, combatant);
    return;
  }

  await new Promise((resolve) => setTimeout(resolve, AUTO_PLAY_DELAY_MS));
  // Another client (or the combat auto-resolving mid-wait) may have already
  // moved things on — don't act on a stale turn.
  if (!game.combats.has(combat.id) || combat.combatant?.id !== combatant.id)
    return;
  await playHeuristicTurn(combat, combatant);
}

/** ITEM-8's original heuristic turn: move adjacent to the nearest opponent
 * if not already, strike once, apply the result, advance the turn — shared
 * by the non-agent-controlled path above and the agent-timeout fallback
 * below, so both use exactly the same behavior. */
export async function playHeuristicTurn(
  combat,
  combatant,
  { move = stepToward, strike = rollAndApplyStrike, seek = performSeek, delayMs, onAction = null } = {},
) {
  const pace = () =>
    new Promise((resolve) => setTimeout(resolve, delayMs ?? actionPaceDelayMs()));
  // #952: `onAction(candidate, result)` -- armAgentTimeout's fallback logs
  // each heuristic action on the AI turn card as a candidate-shaped record
  // (the same shapes describeAgentAction reads for seek/stride/strike).
  // Never lets a logging failure stop the turn.
  const report = async (candidate, result) => {
    if (!onAction) return;
    try {
      await onAction(candidate, result);
    } catch (err) {
      console.error(`${MODULE_ID} | #952: recording the fallback action failed:`, err?.message);
    }
  };
  // #616: an unaware hostile does nothing; a hostile with no observed target
  // but hidden/undetected sneakers Seeks (one action each, up to its 3).
  if (isUnawareHostile(combat, combatant)) {
    await endUnawareTurn(combat, combatant);
    return;
  }
  const dancing = dancingActionsUsed(combat, combatant);
  let actionsLeft = 3 - dancing; // #3450: a dancing creature has already spent its counted actions
  let target = nearestOpponent(combat, combatant);
  while (!target && actionsLeft > 0 && seekableSneakerIds(combat, combatant).length) {
    const sought = await seek(combat, combatant);
    await report({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, sought);
    actionsLeft -= 1;
    target = nearestOpponent(combat, combatant);
    if (!target && actionsLeft > 0) await pace();
  }
  if (target && (actionsLeft > 0 || dancing === 0)) { // #3450: a creature whose actions all went to dancing acts no further (every other creature is unchanged)
    // Unchanged behavior at a full 3 actions (move + strike). After Seeking,
    // a single action left is spent on the strike if adjacent, else the move.
    const strideAllowed = target.distanceSquares <= 1 || heuristicThrallOrders(combat, combatant, target.combatant); // #3531: a thrall's Stride obeys the self-destruction filter
    const canMove = (actionsLeft >= 2 || target.distanceSquares > 1) && strideAllowed;
    const canStrike = actionsLeft >= 2 || target.distanceSquares <= 1;
    let outcome = null;
    let moved = "already-there";
    if (canMove) {
      moved = await move(combat, combatant, target.combatant, target.distanceSquares);
      // Already adjacent: nothing was done, nothing to log.
      if (moved !== "already-there") {
        await report(
          { id: `stride:approach:${target.combatant.id}`, type: "stride", posture: "approach", targetId: target.combatant.id, summary: "Stride", cost: 1 },
          moved,
        );
      }
    }
    if (canMove && canStrike) await pace();
    // #2801: an offered Spellstrike is played instead of the plain Strike (the Stride above, if made, spent one action).
    const spellstruck = canStrike && await playHeuristicSpellstrike(combat, combatant, { actionsLeft: actionsLeft - (canMove && moved !== "already-there" ? 1 : 0), preferTargetId: target.combatant.id }, { getPendingAgentTurn, applyAgentDecision, getAgentTurnState, setAgentTurnState });
    if (canStrike && !spellstruck) {
      outcome = await strike(combat, combatant, target.combatant);
      await report(
        { id: `strike:${target.combatant.id}`, type: "strike", targetId: target.combatant.id, summary: "Strike", cost: 1 },
        outcome ?? { skipped: "no Strike in reach" },
      );
    }
    if (heuristicTurnRefused(strideAllowed, moved, spellstruck, outcome) && await endRefusedThrallTurn(combat, combatant)) return; // #3531
  }
  if (game.combats.has(combat.id) && combat.combatant?.id === combatant.id) {
    await combat.nextTurn();
  }
}

// --- Task 3: external agent-controlled turn decisions --------------------

/**
 * The current decision point for the due combatant, or `null` if there's
 * nothing for an external agent to decide right now (no combat due, the
 * current combatant isn't agent-controlled, or it's already defeated). The
 * *only* read surface `tools/agent-loop`'s poller uses — see module.mjs's
 * api.getPendingAgentTurn.
 */
export async function getPendingAgentTurn(combat, { timer = NOOP_TIMER } = {}) {
  // #1207: `timer` only measures; the result is identical with or without it.
  return buildHeldPendingTurn(combat, () => timer.time("total", () => buildPendingAgentTurn(combat, timer)), { getAgentTurnState, setAgentTurnState, vocabularyKeys }); // #3082 (held: every vocabulary entry is a candidate)
}

/**
 * #1207: GM-only on-demand benchmark of getPendingAgentTurn for the CURRENT
 * combatant. Runs it `runs` times (1..10, default 3), each with a fresh
 * timer, prints one console.table per run and returns the same data. Run 1
 * is labelled "first" (cold if the world was just reloaded), the rest
 * "warm". Read-only: it never applies a decision or writes turn state.
 * `resetCaches` is accepted but ignored -- the module owns no lookup caches
 * (Foundry's own compendium caches cannot be cleared; reload the world for a
 * cold number).
 */
export async function measureAgentSetup(
  combat = globalThis.game?.combat,
  { runs = 3, resetCaches = false } = {},
) {
  void resetCaches;
  if (!globalThis.game?.user?.isGM) return { ok: false, message: "measureAgentSetup is GM only." };
  if (!combat) return { ok: false, message: "No active combat to measure." };
  const current = combat.combatant;
  if (!current || current.actor?.type === "character") {
    return { ok: false, message: "Advance to an NPC combatant's turn first; the current turn is not an NPC's." };
  }
  const count = Number.isFinite(Number(runs)) ? Math.min(10, Math.max(1, Math.trunc(Number(runs)))) : 3;
  const results = [];
  for (let i = 0; i < count; i++) {
    const timer = createSetupTimer();
    const pending = await getPendingAgentTurn(combat, { timer });
    if (!pending) {
      return { ok: false, message: "The current NPC is not an AI-controlled turn (no pending agent turn to measure)." };
    }
    const { totalMs, entries } = timer.report();
    const label = i === 0 ? "first" : "warm";
    console.log(`pf2e-dungeon-crawl: agent setup ${label} run: ${totalMs} ms`);
    console.table(entries);
    results.push({ label, totalMs, entries });
  }
  return { ok: true, runs: results };
}

async function buildPendingAgentTurn(combat, timer) {
  if (!isModuleCombat(combat)) return null;
  const combatant = combat.combatant;
  if (
    !combatant ||
    combatant.isDefeated ||
    !(combatant.getFlag(MODULE_ID, "agentControlled") || controlledTurnMode(combat, combatant) === "ai") || // #2965
    // #983: a minion is never polled for its own decision.
    combatant.getFlag(MODULE_ID, "minionOf")
  )
    return null;

  await initNpcFirearms(combatant.actor); // #2744: record each NPC firearm's model once, before its rounds are read
  const turnState = getAgentTurnState(combat, combatant.id);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;

  const rawOpponents = filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant)); // #2175: a duelist's opponents are only the other duelist
  const rawAllies = combatantAllies(combat, combatant);
  // #91: every opponent-facing ranged/spell target-eligibility check below
  // needs "is there actually a clear shot," not just "is it in range" — a
  // wall-blocked opponent still appears in `opponents` (movement/approach
  // candidates still need to know it's there and how far away), but is
  // flagged so agent-candidates.mjs's strike/spell candidate builders (and
  // this function's own chain/target-count/dual-nature filtering below)
  // can exclude it from anything that actually requires a line of sight.
  const canSee = (c) => hasLineOfSight(combat, combatant.token, c.token);
  // #922: this actor's own TokenMark effects (Hunt Prey, Devise a
  // Stratagem) bound to an opponent's token -- surfaced on that opponent
  // (and so on Strike summaries against it); absent when unmarked.
  const ownEffects = combatant.actor?.itemTypes?.effect ?? [];
  // #1109: what Strategic Assessment taught this combatant about each opponent
  // (run state, keyed by actor uuid); a missing run or a read failure is none.
  let assessmentRun = null;
  try {
    assessmentRun = getRunState(combat.scene?.id);
  } catch {
    assessmentRun = null;
  }
  const opponents = rawOpponents.map((c) => {
    const marks = findActiveMarkEffects(ownEffects, c.token?.uuid);
    const annotation = markAnnotation(marks);
    // #990: payoff notes for maneuvers against a Devise a Stratagem mark,
    // from the effect's own current selection.
    const devised = marks.find((m) => m.slug === "devise-a-stratagem");
    const maneuverNotes = devised
      ? stratagemManeuverNotes(devised.stratagem, actorHasFeatSlug(combatant.actor, "athletic-strategist"))
      : {};
    return {
      id: c.id,
      name: c.name,
      distanceSquares: chebyshevSquares(combatant.token, c.token, gridSize),
      hp: c.actor?.system?.attributes?.hp?.value ?? null,
      hasLineOfSight: canSee(c),
      ...(annotation ? { markAnnotation: annotation } : {}),
      ...(conditionFactsOf(c.actor) ? { conditionFacts: conditionFactsOf(c.actor) } : {}), // #2790
      ...(Object.keys(maneuverNotes).length ? { maneuverNotes } : {}),
      ...knownInfoField(assessmentRun, combatant.actor?.uuid, c.actor?.uuid),
    };
  });
  const allies = rawAllies.map((c) => ({
    id: c.id,
    name: c.name,
    distanceSquares: chebyshevSquares(combatant.token, c.token, gridSize),
    hp: c.actor?.system?.attributes?.hp?.value ?? null,
    maxHp: c.actor?.system?.attributes?.hp?.max ?? null,
  }));

  const readyActions = (combatant.actor?.system?.actions ?? [])
    .filter((a) => strikeUsable(a))
    // #1421: from inside a swallower only unarmed or light-Bulk-or-less weapon attacks.
    .filter((a) => !swallowRecordOf(combat, combatant.id) || swallowedAttackLegal(a.item))
    .map((a) => ({
      slug: a.item?.slug ?? a.slug ?? a.label,
      label: a.label,
      variantCount: a.variants?.length ?? 1,
      reachSquares: actionReachSquares(a, gridDistanceFt),
    }));
  const hasRangedOrReach = readyActions.some(
    (a) => a.reachSquares > MELEE_REACH_SQUARES,
  );

  // #909: the (maneuver, target) pairs that are RAW-legal this turn --
  // Foundry decides legality here; the agent service's reasoning model only
  // ever selects from this list (see runAgentDecisionLoop).
  const maneuverAttackerProfile = computeManeuverAttackerProfile(combatant.actor);
  const worldTime = globalThis.game?.time?.worldTime ?? 0;
  const maneuverOpponents = rawOpponents.map((o) => {
    const sizeOk = Object.fromEntries(
      MELEE_MANEUVER_SLUGS.map((slug) => [
        slug,
        sizeOkForManeuver(combatant.actor, o.actor, maneuverAttackerProfile[slug].sizeCapSteps),
      ]),
    );
    return {
      id: o.id,
      name: o.name,
      distanceSquares: chebyshevSquares(combatant.token, o.token, gridSize),
      hasLineOfSight: canSee(o),
      sizeOk,
      holdsItem: holdsAnItem(o.actor),
      demoralizeImmune:
        immuneToDemoralize(o.actor) ||
        worldTime < getDemoralizeImmunityUntil(combat, combatant.id, o.id),
    };
  });
  const maneuverVocabulary = timer.time("maneuvers", () =>
    buildManeuverVocabulary({
      attacker: { maneuvers: maneuverAttackerProfile },
      opponents: maneuverOpponents,
    }),
  );

  // #910: the feat/class actions (self-effects, the composite Sudden
  // Charge/Lunge/Twin Feint allowlist and #922's targeted self-effects)
  // that are legal this turn --
  // sent to the same once-per-turn reasoning call as the maneuvers.
  // #922/#946/#947: the opponents a targeted feat can choose, with their
  // token (TokenMark), PF2e distance ("within N feet") and actor.
  const featTargetOpponents = rawOpponents.map((c, i) => ({
    id: c.id,
    name: c.name,
    hasLineOfSight: opponents[i].hasLineOfSight,
    distanceSquares: opponents[i].distanceSquares,
    tokenUuid: c.token?.uuid ?? null,
    token: c.token,
    // #946: "within N feet" constraints/requirements, "non-mindless".
    distanceFeet: pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt),
    actor: c.actor,
  }));
  const featVocabulary = buildFeatVocabulary({
    selfEffectEntries: await timer.time("selfEffect", () =>
      computeSelfEffectVocabularyEntries(combatant.actor, turnState.actionsRemaining),
    ),
    compositeEntries: timer.time("compositeFeats", () =>
      computeCompositeVocabularyEntries(
        combatant.actor,
        opponents,
        turnState.actionsRemaining,
        gridDistanceFt,
      ),
    ),
    // #922/#946: marked-target self-effects (Hunt Prey, Devise a
    // Stratagem, Smite, ...), one entry per legal target.
    targetedSelfEffectEntries: await timer.time("targetedSelfEffect", () =>
      computeTargetedSelfEffectVocabularyEntries(
        combatant.actor,
        featTargetOpponents,
        turnState.actionsRemaining,
        featureContextFor(combat, combatant, turnState),
      ),
    ),
    // #947: targeted feats with no selfEffect (Intimidating Strike,
    // Unbalancing Finisher, Instant Opening, ...), one entry per legal target.
    targetedActionEntries: timer.time("targetedActions", () =>
      computeTargetedActionVocabularyEntries(
        combatant.actor,
        featTargetOpponents,
        turnState,
        gridDistanceFt,
        { lastEvent: getCreatureLog(combat, combatant.id).current.at(-1) ?? null },
      ),
    ),
    devotedGuardianEntries: devotedGuardianEntries(combat, combatant, turnState.actionsRemaining), // #2586
    battleMedicineEntries: battleMedicineEntries(combat, combatant, turnState.actionsRemaining), // #2588
    noCauseForAlarmEntries: noCauseForAlarmEntries(combat, combatant, turnState.actionsRemaining), // #2589
    fatedDuelEntries: fatedDuelEntries(combat, combatant, turnState.actionsRemaining, fatedDuelDeps()), // #2175
    droppedWeaponEntries: pickUpEntries(combat, combatant, turnState.actionsRemaining), // #2277
    // #1120: allowlisted spellshape feats (set the pending record).
    spellshapeEntries: computeSpellshapeEntries(combatant.actor, turnState),
    // #1857: Elemental Transformation (the gate is deactivated: become an Elemental Form).
    elementalTransformationEntries: computeElementalTransformationEntries(combatant.actor, turnState),
    clearAsAirEntries: computeClearAsAirEntries(combatant.actor, turnState), // #2167: Clear as Air (invisible until the end of the next turn)
    wallOfFireEntries: wallOfFireEntries(combat, combatant, featTargetOpponents, rawAllies, turnState, WALL_OF_FIRE_CORE), // #1991: the AI's Wall of Fire
    ...blastVocabulary(combatant.actor, featTargetOpponents, turnState, gridDistanceFt), // #2169, #2494: Elemental Blast, Two-Element Infusion and the combined blast (fail-closed, never throws)
    freshProduceEntries: computeFreshProduceEntries(combat, combatant, turnState), // #2170: Fresh Produce (grow a healing piece for a creature in the aura)
    eatProduceEntries: computeEatProduceEntries(combatant.actor, turnState), // #2170: eat the Fresh Produce this creature holds
    conflagrationEntries: computeConflagrationEntries(combat, combatant, turnState), // #2168: Walk Through the Conflagration (a teleport beside an open flame, a fire whorl before or after)
    // #1390: Reload, one per unloaded firearm or crossbow the actor holds and can feed.
    reloadEntries: computeReloadVocabularyEntries(combatant.actor, turnState.actionsRemaining),
    // #1390: the reviewed Gunslinger feats (Reloading Strike, Running Reload, Phalanx Breaker, Warning Shot).
    gunslingerEntries: computeGunslingerVocabularyEntries(combatant.actor, featTargetOpponents, turnState.actionsRemaining, {
      featureCtx: featureContextFor(combat, combatant, turnState),
      gridDistanceFt,
      demoralizeImmune: (o) => immuneToDemoralize(o.actor) || (globalThis.game?.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, o.id),
      adjacentAllies: (rawAllies ?? []).filter((a) => a?.token && combatant.token && tokensAdjacent(combatant, a, gridSize)).length, // #3164: Spinning Crush hits allies too
      coverFireSpent: coverFireSpent(combatant.actor, combat.round), // #1878: once per round
      coverInputFor: (o) => coverInputFor(combat, combatant, o), // #2283: Penetrating Fire reads the cover between the shooter and a foe
      trickShotObjects: (rangeFeet) => trickShotObjectsOf(combat, combatant, rangeFeet, TRICK_SHOT_CORE), // #2251: barrels and `explosive` Regions in sight and range
    }),
    // #1389: a magus's Spellstrike, Recharge Spellstrike and the reviewed Magus feats.
    spellstrikeEntries: timer.time("spellstrike", () =>
      computeSpellstrikeVocabularyEntries(combatant.actor, featTargetOpponents, turnState.actionsRemaining, {
        featureCtx: featureContextFor(combat, combatant, turnState),
        gridDistanceFt,
        worldTime: globalThis.game?.time?.worldTime ?? 0, // #1874
        adjacent: (a, b) => !!a?.token && !!b?.token && tokensAdjacent(a, b, gridSize),
        sideIds: sideActorUuids(combat, combatant), // #2226: Dispelling Spellstrike never counteracts the Magus's own side's effects
        canStrideToward: (o, maxFeet) => { const t = resolveOpponentForTurn(combat, combatant, o.id); return !!t && typeof planStrideToward(combat, combatant, t, o.distanceSquares, { maxFeet }) !== "string"; }, // #3165: Running Recharge
        reachSquares: (strike) => actionReachSquares(strike, gridDistanceFt), // #3165: Recharging Flurry
        spellCrashVictims: (shape) => spellCrashVictims(combat, combatant, shape, RECHARGE_FEAT_CORE), // #3165: Spell Crash's area now
      }),
    ),
    // #1120: Channel Elements, only when it unlocks an allowlisted impulse.
    kineticAuraEntries: timer.time("kineticAura", () =>
      computeKineticAuraEntries(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, combat.round),
    ),
    turnState,
  });

  // #915: NPC save-based special abilities (Terrifying Display, Vanth's
  // Curse, ...), the third category sent to the same once-per-turn call.
  await loadBlindheimTable(); // #2271: the area-save reader skips the reviewed Spotlight, so its table is read first
  await loadPleromaTable(); // #2981: ... and the reviewed Generate Sphere
  await loadOngoingTable(); // #2381: ... and the reviewed ongoing-effect texts
  await loadSoundMimicryTable(); // #2765: ... and the reviewed Luring Cry (not a report-only save)
  await loadEndedByTable(); // #2382: ... and the reviewed ended-by texts
  await loadSuspendBrandTable(); // #2766: ... and the reviewed Suspend Soul / Brand row (Suspend Soul is not a report-only save)
  const npcAbilityVocabulary = await timer.time("npcAbility", () =>
    computeNpcAbilityVocabulary(
      combat,
      combatant,
      rawOpponents,
      rawAllies,
      opponents,
      turnState.actionsRemaining,
      gridSize,
    ),
  );

  // #932: NPC movement abilities (Gallop, Swift Leap, Swoop, Phase Jump,
  // ...), the fourth category in the same once-per-turn call.
  await ensureCarryTable(combat, combatant); // #1385: the Speed fraction shows in the planned distance
  await ensureImpaleTable(combatant); // #1863
  await loadFireTable(); // #1591: fireMoveDescriptor matches items against the reviewed table
  await loadMoveSaveTable(); // #2380
  await loadDiveTable(); // #2397
  await loadTimedTable(); // #1743: parseMovementAbility reads the reviewed teleports through a lookup
  const npcMoveVocabulary = buildNpcMoveVocabulary({
    npcMoveEntries: timer.time("npcMove", () => {
      const moveEntries = computeNpcMoveEntries(combat, combatant, rawOpponents, turnState.actionsRemaining);
      return [...moveEntries, ...pistolMoveEntries(combat, combatant, rawOpponents, turnState.actionsRemaining, moveEntries, PISTOL_CORE)]; // #2317
    }),
    opponents,
    hasRangedOrReach,
    turnState,
    describe: (entry, { posture, targetName, count, hits }) =>
      describeNpcMove(entry.plan, { mode: entry.mode, feet: entry.feet, posture, targetName, count, hits, carrying: entry.carrying ?? null, carryAction: entry.carryAction === true, variant: entry.variant ?? null }),
  });

  // #933: NPC Strike-plus abilities (Death Roll, Constrict, Wide Swing,
  // Mangling Rend, Hurl Net, Rend, ...), the fifth category in the same
  // once-per-turn call.
  // #1047: the reviewed spell-rider table (Dimensional Ambush, Drain Magic) is read
  // synchronously by parseStrikePlusAbility; load it (cached) before the vocabulary.
  await loadSpellRiderTable();
  await loadStrikeSaveTable(); // #2379: parseStrikePlusAbility reads the reviewed Strike-with-a-save table synchronously
  await loadHatTossTable(); // #2758
  const npcStrikeVocabulary = buildNpcStrikeVocabulary({
    npcStrikeEntries: timer.time("npcStrike", () =>
      computeNpcStrikeEntries(combat, combatant, rawOpponents, turnState.actionsRemaining),
    ),
    opponents,
    turnState,
    describe: (entry, targetNames) => describeStrikePlus(entry.descriptor, targetNames),
  });

  // #934: NPC self-buff and self-heal abilities (Form a Phalanx, Reef Armor,
  // Feed on Fear, Self-Repair, ...), the sixth category in the same
  // once-per-turn call.
  const npcSelfVocabulary = buildNpcSelfVocabulary({
    npcSelfEntries: [
      ...(await timer.time("npcSelf", () => computeNpcSelfEntries(combat, combatant, turnState.actionsRemaining))),
      // #984: prose-table abilities (Go Dark, Belly Grease, Conjure Storm, ...).
      ...(await timer.time("npcProse", () => computeNpcProseEntries(combat, combatant, turnState.actionsRemaining))),
    ],
    turnState,
  });

  // #983: NPC summon/conjure abilities and commands to the summoner's own
  // minions, the seventh category in the same once-per-turn call.
  const npcSummonVocabulary = buildNpcSummonVocabulary({
    npcSummonEntries: await timer.time("npcSummon", () =>
      computeNpcSummonEntries(combat, combatant, turnState.actionsRemaining),
    ),
    turnState,
  });

  const readySpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const range = readyRange(spell.system?.range?.value, gridDistanceFt, turnState.pendingSpellshape?.modification); // #1856
          if (range == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            ...range,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            entryId: entry.id,
            ...splitSpellFields(spell, entry, combatant.actor), // #2162
            damageTypes: spellDamageTypes(spell), // #2163
          };
        }),
    )
    .filter(Boolean);

  const readyVariableCostSpells = (
    combatant.actor?.spellcasting?.contents ?? []
  )
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isVariableCostSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const cost = minimumVariableCost(spell);
          const rangeSquares = minimumTierRangeSquares(spell, gridDistanceFt);
          if (cost == null || rangeSquares == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost,
            rangeSquares,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            entryId: entry.id,
          };
        }),
    )
    .filter(Boolean);

  const readyAreaSpells = [];
  for (const entry of combatant.actor?.spellcasting?.contents ?? []) {
    for (const spell of (entry.spells?.contents ?? [])
      .filter(isAreaSpellInScope)
      .filter(hasSpellUsesRemaining)
      .filter((spell) => hasSpellSlotRemaining(spell, entry))) {
      const radiusFeet = spell.system.area.value ?? 0;
      const centers =
        spell.system.area.type === "emanation"
          ? [
              {
                centerType: "self",
                centerId: null,
                originToken: combatant.token,
              },
            ]
          : rawOpponents.map((o) => ({
              centerType: "opponent",
              centerId: o.id,
              originToken: o.token,
            }));
      const placements = await timer.time("areaPlacements", () =>
        computeAreaPlacements(combat, centers, rawOpponents, rawAllies, radiusFeet),
      );
      readyAreaSpells.push({
        id: spell.id,
        slug: spell.slug,
        label: spell.name,
        cost: Number(spell.system.time.value),
        save: spell.system.defense.save.statistic,
        basic: spell.system.defense.save.basic,
        entryId: entry.id,
        damageTypes: spellDamageTypes(spell), // #2163
        placements,
      });
    }
  }

  // One entry per (spell, tier) pair — a #140-scoped tier-scaling area
  // spell offers a separate castAreaTier candidate for each affordable
  // cost tier, each with its own radius (and therefore its own real
  // placements, computed the same way #119's readyAreaSpells does, just
  // parameterized per tier instead of using the spell's single structured
  // radius).
  const readyTierScalingAreaSpells = [];
  for (const entry of combatant.actor?.spellcasting?.contents ?? []) {
    for (const spell of (entry.spells?.contents ?? [])
      .filter(isTierScalingAreaSpellInScope)
      .filter(hasSpellUsesRemaining)
      .filter((spell) => hasSpellSlotRemaining(spell, entry))) {
      const tiers = resolveAreaSpellTiers(spell);
      const centers =
        spell.system.area.type === "emanation"
          ? [
              {
                centerType: "self",
                centerId: null,
                originToken: combatant.token,
              },
            ]
          : rawOpponents.map((o) => ({
              centerType: "opponent",
              centerId: o.id,
              originToken: o.token,
            }));
      for (const tier of Object.values(tiers)) {
        const placements = await timer.time("areaPlacements", () =>
          computeAreaPlacements(combat, centers, rawOpponents, rawAllies, tier.radiusFeet),
        );
        readyTierScalingAreaSpells.push({
          id: spell.id,
          slug: `${spell.slug}-${tier.cost}action`,
          label: `${spell.name} (${tier.cost} action${tier.cost > 1 ? "s" : ""})`,
          cost: tier.cost,
          save: spell.system.defense.save.statistic,
          basic: spell.system.defense.save.basic,
          entryId: entry.id,
          placements,
        });
      }
    }
  }

  // One entry per (spell, tier) pair for a #176-scoped auto-hit-at-max-
  // tier area spell — same geometry pattern as readyTierScalingAreaSpells
  // above (opponent-centered placements, since Force Rain's tiers are all
  // burst/square, never a self-centered emanation), but each tier also
  // carries noSave/flatDamage/damageType so the candidate (and later,
  // execution) knows whether to roll a save at all.
  // A `square` area (Force Rain's own shape) isn't a burst/emanation circle
  // approximated by a bounding square — it genuinely is a square footprint
  // — so #150's real-geometry fix doesn't apply here; it keeps the
  // Chebyshev-square check (`resolveAutoHitAreaTiers` already sets its
  // `radiusFeet` to 0 for that case, matching that pre-existing
  // approximation exactly).
  const readyAutoHitAreaSpells = [];
  for (const entry of combatant.actor?.spellcasting?.contents ?? []) {
    for (const spell of (entry.spells?.contents ?? [])
      .filter(isAutoHitAreaSpellInScope)
      .filter(hasSpellUsesRemaining)
      .filter((spell) => hasSpellSlotRemaining(spell, entry))) {
      const tiers = resolveAutoHitAreaTiers(spell);
      const isSquare = spell.system.area.type === "square";
      const centers =
        spell.system.area.type === "emanation"
          ? [
              {
                centerType: "self",
                centerId: null,
                originToken: combatant.token,
              },
            ]
          : rawOpponents.map((o) => ({
              centerType: "opponent",
              centerId: o.id,
              originToken: o.token,
            }));
      for (const tier of Object.values(tiers)) {
        let placements;
        if (isSquare) {
          const radiusSquares = tier.radiusFeet / gridDistanceFt;
          const withinRadiusOf = (pool) => (centerToken) =>
            pool
              .filter(
                (o) =>
                  chebyshevSquares(centerToken, o.token, gridSize) <=
                  radiusSquares,
              )
              .map((o) => ({ id: o.id, name: o.name }));
          const withinRadius = withinRadiusOf(rawOpponents);
          const withinRadiusAllies = withinRadiusOf(rawAllies);
          placements = rawOpponents.map((center) => ({
            centerType: "opponent",
            centerId: center.id,
            affected: withBondedGuardians(withinRadius(center.token), combat, { asEntry: placementEntry }), // #2360
            affectedAllies: withBondedGuardians(withinRadiusAllies(center.token), combat, { asEntry: placementEntry }),
          }));
        } else {
          placements = await timer.time("areaPlacements", () =>
            computeAreaPlacements(combat, centers, rawOpponents, rawAllies, tier.radiusFeet),
          );
        }
        readyAutoHitAreaSpells.push({
          id: spell.id,
          slug: `${spell.slug}-${tier.cost}action`,
          label: `${spell.name} (${tier.cost} action${tier.cost > 1 ? "s" : ""})`,
          cost: tier.cost,
          save: tier.noSave ? null : spell.system.defense.save.statistic,
          basic: tier.noSave ? null : spell.system.defense.save.basic,
          noSave: tier.noSave,
          entryId: entry.id,
          placements,
        });
      }
    }
  }

  const readyAttackSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isAttackSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const range = readyRange(spell.system?.range?.value, gridDistanceFt, turnState.pendingSpellshape?.modification); // #1856
          if (range == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            ...range,
            entryId: entry.id,
            ...splitSpellFields(spell, entry, combatant.actor), // #2162
            damageTypes: spellDamageTypes(spell), // #2163
          };
        }),
    )
    .filter(Boolean);

  const readyDebuffSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isDebuffSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const rangeSquares = spellRangeSquares(spell, gridDistanceFt);
          if (rangeSquares == null) return null;
          const conditionsByOutcome = parseConditionsByOutcome(
            spell.system.description?.value ?? "",
          );
          if (!Object.keys(conditionsByOutcome).length) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            rangeSquares,
            save: spell.system.defense.save.statistic,
            entryId: entry.id,
            conditionsByOutcome,
          };
        }),
    )
    .filter(Boolean);

  const readyChainSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isChainSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const rangeSquares = spellRangeSquares(spell, gridDistanceFt);
          if (rangeSquares == null) return null;
          const hopDistanceFeet = parseChainHopDistance(
            spell.system.description?.value ?? "",
          );
          const hopDistanceSquares = hopDistanceFeet / gridDistanceFt;
          // Opponent-to-opponent hop adjacency only — allies are never
          // included, so the greedy chain walk in buildChainSpellCandidates
          // can never hop into one (the agreed ally-avoidance approach).
          const chainGraph = {};
          for (const from of rawOpponents) {
            chainGraph[from.id] = rawOpponents
              .filter((to) => to.id !== from.id)
              .map((to) => ({
                id: to.id,
                name: to.name,
                distanceSquares: chebyshevSquares(
                  from.token,
                  to.token,
                  gridSize,
                ),
                // #91: a chain hop is still a bolt arcing to the next
                // creature — it can't jump through a wall any more than a
                // direct shot at the primary target could.
                hasLineOfSight: hasLineOfSight(combat, from.token, to.token),
              }))
              .filter(
                (o) =>
                  o.distanceSquares <= hopDistanceSquares && o.hasLineOfSight,
              )
              .map(({ id, name, distanceSquares }) => ({
                id,
                name,
                distanceSquares,
              }));
          }
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            rangeSquares,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            entryId: entry.id,
            chainGraph,
          };
        }),
    )
    .filter(Boolean);

  const readyHealSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isHealSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const rangeSquares = healSpellRangeSquares(spell, gridDistanceFt);
          if (rangeSquares == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: healSpellCost(spell),
            rangeSquares,
            entryId: entry.id,
          };
        }),
    )
    .filter(Boolean);

  const readyBuffSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isBuffSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const rangeSquares = spellRangeSquares(spell, gridDistanceFt);
          if (rangeSquares == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            rangeSquares,
            entryId: entry.id,
          };
        }),
    )
    .filter(Boolean);

  // One entry per #174-scoped dual-nature tiered spell (Harm/Heal-shaped).
  // Unlike every other ready-spell block, this one draws from BOTH
  // rawOpponents and rawAllies for every tier, since which pool a target
  // is valid FROM depends on the effect it would receive, not on the
  // spell's usual "opponents only" or "allies only" convention: the
  // harm-direction effect only ever targets opponents (never harm an
  // ally), the heal-direction effect only ever targets allies at the
  // single-target tiers (never heal an opponent) - confirmed live via
  // isUndeadCombatant/dualNatureHarmfulTrait's polarity split - but the
  // 3-action area tier hits BOTH pools without discrimination by
  // allegiance at all, per the spell's own text ("targets all living and
  // undead creatures in the area", no willingness/allegiance
  // qualifier there unlike the single-target tiers' "willing undead
  // creature" phrasing) - a real, deliberate risk/reward tradeoff RAW
  // itself describes, not a gap in this module's own targeting logic.
  const isUndeadCombatant = (c) =>
    c.actor?.system?.traits?.value?.includes("undead") ?? false;
  const isBelowMaxHp = (c) =>
    (c.actor?.system?.attributes?.hp?.value ?? 0) <
    (c.actor?.system?.attributes?.hp?.max ?? 0);

  const readyDualNatureSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isDualNatureTieredSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const tiers = parseActionGlyphTiers(
            spell.system.description?.value ?? "",
          );
          const harmfulTrait = dualNatureHarmfulTrait(spell);
          const polarity = (c) =>
            isUndeadCombatant(c) === (harmfulTrait === "undead")
              ? "harm"
              : "heal";

          const singleTargetTiers = [];
          for (const cost of [1, 2]) {
            const tier = tiers[cost];
            if (!tier || tier.area != null || tier.rangeFeet == null) continue;
            const rangeSquares =
              tier.rangeFeet === "touch"
                ? MELEE_REACH_SQUARES
                : tier.rangeFeet / gridDistanceFt;
            const harmTargets = rawOpponents
              .filter(
                (o) =>
                  polarity(o) === "harm" &&
                  chebyshevSquares(combatant.token, o.token, gridSize) <=
                    rangeSquares &&
                  // #91: the harm-direction effect is a single-target
                  // ranged/touch spell like any other attack spell here —
                  // it needs the same wall check.
                  canSee(o),
              )
              .map((o) => ({ id: o.id, name: o.name }));
            const healTargets = rawAllies
              .filter(
                (a) =>
                  polarity(a) === "heal" &&
                  isBelowMaxHp(a) &&
                  chebyshevSquares(combatant.token, a.token, gridSize) <=
                    rangeSquares,
              )
              .map((a) => ({ id: a.id, name: a.name }));
            singleTargetTiers.push({
              cost,
              bonus: tier.bonus ?? 0,
              harmTargets,
              healTargets,
            });
          }

          let areaTier = null;
          const areaTierRaw = tiers[3];
          if (areaTierRaw?.area) {
            const radiusSquares = areaTierRaw.area.value / gridDistanceFt;
            const allNearby = [...rawOpponents, ...rawAllies].filter(
              (c) =>
                chebyshevSquares(combatant.token, c.token, gridSize) <=
                radiusSquares,
            );
            const harmTargets = allNearby
              .filter((c) => polarity(c) === "harm")
              .map((c) => ({ id: c.id, name: c.name }));
            const healTargets = allNearby
              .filter((c) => polarity(c) === "heal" && isBelowMaxHp(c))
              .map((c) => ({ id: c.id, name: c.name }));
            areaTier = { cost: areaTierRaw.cost, harmTargets, healTargets };
          }

          if (!singleTargetTiers.length && !areaTier) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            entryId: entry.id,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            singleTargetTiers,
            areaTier,
          };
        }),
    )
    .filter(Boolean);

  // One entry per #175-scoped target-count-scaling spell (Rebuke Death-
  // shaped) - each tier's own targets are pre-selected here (in range, not
  // already at full HP, neediest-first by current HP - per live
  // discussion) so the pure candidate builder only ever packages what it's
  // given, matching every other tier-scaling spell in this file. A
  // healing-trait spell only ever draws from allies (never heal an
  // opponent, matching #132/#174's established restriction); a
  // hypothetical non-healing target-count spell (no real example exists
  // today, but the scope filter doesn't assume healing) would draw from
  // opponents instead, matching #118's damage-spell convention.
  const readyTargetCountSpells = (combatant.actor?.spellcasting?.contents ?? [])
    .flatMap((entry) =>
      (entry.spells?.contents ?? [])
        .filter(isTargetCountSpellInScope)
        .filter(hasSpellUsesRemaining)
        .filter((spell) => hasSpellSlotRemaining(spell, entry))
        .map((spell) => {
          const formula = parseTargetCountFormula(
            spell.system.target?.value ?? "",
          );
          const timeMatch = /^([123])\s+to\s+([123])$/.exec(
            spell.system.time?.value ?? "",
          );
          const minCost = Number(timeMatch[1]);
          const maxCost = Number(timeMatch[2]);
          const rangeSquares = (spell.system.area?.value ?? 0) / gridDistanceFt;
          const isHealing =
            spell.system.traits?.value?.includes("healing") ?? false;
          const pool = isHealing ? rawAllies : rawOpponents;
          const inRange = pool
            .filter(
              (c) =>
                chebyshevSquares(combatant.token, c.token, gridSize) <=
                rangeSquares,
            )
            // #91: only ever gates the opponent-facing (damage) pool — a
            // heal-direction target-count spell still targets allies
            // unconditionally, matching this file's existing, deliberate
            // choice not to require a wall check for ally-targeting heal/
            // buff spells (see hasLineOfSight's own callers above).
            .filter((c) => isHealing || canSee(c))
            .filter(
              (c) =>
                !isHealing ||
                (c.actor?.system?.attributes?.hp?.value ?? 0) <
                  (c.actor?.system?.attributes?.hp?.max ?? 0),
            )
            .sort(
              (a, b) =>
                (a.actor?.system?.attributes?.hp?.value ?? 0) -
                (b.actor?.system?.attributes?.hp?.value ?? 0),
            );
          const tiers = [];
          for (let cost = minCost; cost <= maxCost; cost++) {
            const maxTargets = Math.floor(formula.countPerAction * cost);
            tiers.push({
              cost,
              targets: inRange
                .slice(0, maxTargets)
                .map((c) => ({ id: c.id, name: c.name })),
            });
          }
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            entryId: entry.id,
            save: spell.system.defense?.save?.statistic ?? null,
            basic: spell.system.defense?.save?.basic ?? null,
            tiers,
          };
        }),
    )
    .filter(Boolean);

  const readyBreathWeapons = [];
  for (const item of combatant.actor?.items ?? []) {
    if (!isBreathWeaponInScope(item)) continue;
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
    const effect = parseBreathWeaponEffect(
      item.system.description?.value ?? "",
    );
    const placements = await timer.time("conePlacements", () =>
      computeConePlacements(combat, combatant.token, rawOpponents, effect.distanceFeet),
    );
    readyBreathWeapons.push({
      itemId: item.id,
      slug,
      label: item.name,
      cost: item.system.actions.value,
      damageFormula: effect.damageFormula,
      damageType: effect.damageType,
      damage: effect.damage,
      save: effect.save,
      dc: effect.dc + inlineDcBonus(combatant.actor, slug), // #2270: an effect's inline-DC modifier (Commanding Shout, Fire Crossbows!)
      rechargeFormula: effect.rechargeFormula,
      placements,
    });
  }

  const readyMultiStrikeBundles = [];
  for (const item of combatant.actor?.items ?? []) {
    if (!isMultiStrikeBundleInScope(item)) continue;
    const parsed = parseMultiStrikeBundle(item.system.description?.value ?? "");
    const strikes = [];
    let reachSquares = Infinity;
    let allMatched = true;
    for (const { count, name } of parsed) {
      const matched = matchMultiStrikeActionSlug(name, readyActions);
      if (!matched) {
        allMatched = false;
        break;
      }
      strikes.push({ actionSlug: matched.slug, count });
      reachSquares = Math.min(reachSquares, matched.reachSquares);
    }
    if (!allMatched) continue;
    readyMultiStrikeBundles.push({
      itemId: item.id,
      slug: actionItemSlug(item),
      label: item.name,
      cost: item.system.actions.value,
      strikes,
      reachSquares,
    });
  }

  const self = {
    name: combatant.name,
    hp: combatant.actor?.system?.attributes?.hp?.value ?? null,
    conditions: selfConditionSlugs(combatant.actor),
    // #1077: e.g. "in Crystalline Dust Form: cannot Strike".
    ...(formNote(combatant.actor) ? { formNote: formNote(combatant.actor) } : {}),
    // #1668: e.g. "raging: can't use concentrate actions except Seek and rage actions".
    ...(rageNote(combatant.actor) ? { rageNote: rageNote(combatant.actor) } : {}),
  };

  const seekTargets = seekableSneakerIds(combat, combatant).map((id) => ({
    id,
    name: combat.combatants.find((c) => c.id === id)?.name ?? id,
  }));
  // #987: a restrictActions outcome narrows the AI's options to its escape save.
  // #1096: a suppressible curse worth an action joins the list before the restriction narrows it.
  const withCurseCandidates = (list) => {
    const extra = suppressCurseCandidates(combatant.actor, { actionsRemaining: turnState.actionsRemaining });
    if (!extra.length) return list;
    const end = list.findIndex((c) => c.type === "endTurn");
    return end < 0 ? [...list, ...extra] : [...list.slice(0, end), ...extra, ...list.slice(end)];
  };
  // #1424: information only -- the light of the mover's square and each target's.
  const lightFacts = movementLightFacts(combat, combatant, rawOpponents);
  // #1102: Sustain / Dismiss join the list; a compelled creature is narrowed to moving toward its source.
  const withSustained = (list) => withTechnologyControl(withCompulsion(withForcedStrike(withRetchCandidates(withSustainCandidates(list, combat, combatant, turnState.actionsRemaining, rawOpponents, rawAllies), combat, combatant, turnState.actionsRemaining), combat, combatant, turnState, readyActions, allies), combat, combatant), combat, combatant); // #2340, #2353: Retch joins; #2835: the forced Strike
  const takeoff = takeoffFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining, targets: rawOpponents }) ?? hoverLandFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining, targets: rawOpponents }, FLYER_CORE); // #2917: the take-off Fly that sets up a Powerful Dive; #3256: an airborne flyer hovers or lands (never both with a take-off: grounded vs airborne)
  const candidates = mistEscapeCandidates(dropWispRestricted(bondedCandidateFilter(withLightFacts(dropTroopImmune(dropRageRestricted(dropSpeechRestricted(dropInhabitRestricted(dropFormRestricted(restrictCandidates(calmCandidates(charmCandidates(withSustained(withCurseCandidates(dropRestrictedStrikes(buildCandidateList({
    seekTargets,
    opponents,
    readyActions,
    riders: riderFor(combatant.actor), // #2790
    grabHolds: grabHoldsOf(combat, combatant), // #1917: what each Grab limb holds
    readySpells: [...readySpells, ...readyVariableCostSpells],
    gridDistanceFt,
    readyAreaSpells,
    readyAttackSpells,
    readyDebuffSpells,
    readyBreathWeapons,
    readyMultiStrikeBundles,
    readyChainSpells,
    readyHealSpells,
    readyBuffSpells,
    readyTierScalingAreaSpells,
    readyDualNatureSpells,
    readyTargetCountSpells,
    readyAutoHitAreaSpells,
    allies,
    turnState,
    maneuverVocabulary,
    maneuverPicks: turnState.maneuverPicks,
    featVocabulary,
    npcAbilityVocabulary,
    npcMoveVocabulary,
    npcStrikeVocabulary,
    npcSelfVocabulary,
    npcSummonVocabulary,
    hazard: nearestHazardousRegionPoint(
      combat.scene,
      combatant.token,
      gridSize,
    ),
    hasRangedOrReach,
    carrying: carriedNameFor(combat, combatant, "land"), // #1385
    takeoff, // #2917
    landMount: landMountFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining }), // #3643: an NPC owner's AI lands its airborne Marvelous Mount
    immobilized: actorHasAnyConditionOf(combatant.actor, IMMOBILIZING_CONDITION_SLUGS), // #3828
    battleFormOffer: battleFormOfferFor(combatant), // #3958
  }), stratagemRestriction(combatant.getFlag?.(MODULE_ID, "stratagemNoStrike"), combat)))), combatant.actor, combat), combatant.actor), combatant.actor, turnState.actionsRemaining), combatant.actor), combatant.actor), combatant.actor, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null)), combatant.actor, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null)), combat), lightFacts), combatant.actor, combat.scene), combatant.actor), combat, combatant); // #2127: a creature in its Mist Escape keeps only a Stride toward its coffin and End Turn; #1668: the rage wraps the speech restriction; #2011: a bonded guardian keeps only its release and End Turn; #2301: a wisp-form corpselight keeps only Claim Corpse, a move and End Turn
  const offeredCandidates = withoutRefusedStrides(withThrallOrders(candidates, combat, combatant), turnState); // #2965: a spectral thrall does not obey obviously self-destructive orders; #3710: nor is a Stride this turn already refused offered again (the mist escape and a compulsion build their own)
  return {
    combatId: combat.id,
    combatantId: combatant.id,
    context: buildDecisionContext({
      self,
      opponents,
      allies,
      candidates: offeredCandidates,
      roundNumber: combat.round,
    }),
    candidates: offeredCandidates,
    maneuverVocabulary,
    featVocabulary,
    npcAbilityVocabulary,
    npcMoveVocabulary,
    npcStrikeVocabulary,
    npcSelfVocabulary,
    npcSummonVocabulary,
  };
}

/**
 * #1701: applies one chosen option of a reviewed choose-one ability to `target` (npc-choose-one.mjs holds the
 * logic; this builds its Foundry-touching deps from the helpers the precedent families use). Returns
 * `{ performed, text, tone, healed?, target? }`; the caller posts the usage card.
 */
async function applyNpcChooseOne(combat, combatant, item, entry, option, target) {
  const now = () => globalThis.game?.time?.worldTime ?? 0;
  const deps = {
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    conditionValue: conditionValueOf,
    // Raised by the difference, never lowered; a valued condition goes up one step at a time (a new one starts at `value`).
    raiseCondition: async (actor, slug, value, expiry) => {
      const current = conditionValueOf(actor, slug);
      if (value === undefined) {
        if (!current) await actor.increaseCondition(slug);
      } else if (!current) await actor.increaseCondition(slug, { value });
      else for (let i = current; i < value; i += 1) await actor.increaseCondition(slug);
      if (!expiry) return;
      if (expiry.seconds) {
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id, conditionSlug: slug,
          expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(expiry.seconds / 6), turn: combat.turn ?? 0 } },
          expiresAtWorldTime: now() + expiry.seconds, source: item.name,
        });
      } else if (expiry.untilEndOfNextTurn) {
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id, conditionSlug: slug,
          expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, combatant.id) },
          expiresAtWorldTime: null, source: item.name, debilitation: { by: combatant.id, key: expiry.debilitation },
        });
      }
    },
    createEffect: async (effectTarget, uuid, flags) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        const source = agentSelfEffectSource(combatant, item, effect, effectTarget);
        source.flags[MODULE_ID] = { ...(source.flags[MODULE_ID] ?? {}), ...(flags ?? {}) };
        return await createCopiesOnEachSegment(effectTarget, source).then((r) => r.ok); // #3445: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MODULE_ID} | #1701: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    hasDebilitation: (debilTarget, key) => debilitationHeld({ ...debilitationCtx(combat, combatant, debilTarget), key }),
  };
  return applyChooseOne({ combat, combatant, item, entry, option, target }, deps);
}

/** #2230: the module's combat helpers mandible-frenzy.mjs takes through its deps bag (it imports nothing from this file). */
function costScaledDeps() {
  return { opponents: combatantOpponents, lineOfSight: hasLineOfSight, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, areaOriginFor };
}

/** #2799: the module's combat helpers swarming-bites.mjs takes through its deps bag (it imports no combat module); Blood Drain runs through the grab-save apply. */
function swarmingBitesDeps(combat, combatant) {
  return {
    opponents: combatantOpponents, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, afflictions: afflictionDeps, applyDegree: applyNpcAbilityDegree, // #2993: the per-degree conditions of a row
    applyBloodDrain: (followUp, victim) => runFollowUp(combatant, followUp, victim, (item, entry) => applyNpcGrabSave(combat, combatant, item, { entry, target: victim })),
  };
}

/** #2175: the module's combat helpers fated-duel-feat.mjs takes through its deps bag (it imports nothing from this file). */
function fatedDuelDeps() {
  return {
    opponents: combatantTargets,
    resolveOpponent: resolveOpponentForTurn,
    pwol: () => globalThis.game?.pf2e?.settings?.variants?.pwol?.enabled === true,
    makeModifier: globalThis.game?.pf2e?.Modifier ? (o) => new game.pf2e.Modifier(o) : undefined,
    demoralize: async (combat, duelist, opponent, { modifiers }) => {
      if (immuneToDemoralize(opponent.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, duelist.id, opponent.id)) return { status: "immune" };
      const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", duelist, opponent, { modifiers }));
      if (!outcome) return { status: "noResult" };
      return { status: "rolled", outcome, text: await applyManeuverOutcome("demoralize", combat, duelist, opponent, outcome, MANEUVER_DEFS.demoralize?.skill) };
    },
  };
}

/** #2691: the injected steps of Terrifying Charge's free Demoralize (demoralize-on-hit.mjs): the existing Demoralize check and outcome, no action and no MAP. */
function demoralizeOnHitDeps() {
  return {
    immune: (combat, user, target) => immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, user.id, target.id),
    check: (_combat, user, target) => withDialogsSuppressed(() => runManeuverCheck("demoralize", user, target, {})),
    apply: (combat, user, target, outcome) => applyManeuverOutcome("demoralize", combat, user, target, outcome, MANEUVER_DEFS.demoralize?.skill),
  };
}

/** #2229: the module's combat helpers giant-ant-army.mjs takes through its deps bag (it imports nothing from this file). */
function armyDeps() {
  return {
    mapModifier: (combat, combatant) => computeManeuverMapModifier(combatant.actor, "grapple", getAgentTurnState(combat, combatant.id).mapIncrement),
    afflictions: (combat) => afflictionDeps(combat),
    isActiveGm: () => !!game.users?.activeGM?.isSelf,
    isModuleCombat,
  };
}

/** #2229: module.mjs's updateCombat hook, beside Erosion Aura's: Overwhelm's pin ends at the army's next turn and stings the pinned creature at the start of its turn. */
export function applyOverwhelmTurnStart(combat) {
  return runOverwhelmTurnStart(combat, armyDeps());
}

/** #1421: rolls the swallow's @Damage formula once and applies it to `target`
 * through the module's damage seam (resistances apply). Returns the total. */
async function rollSwallowDamage(target, damage, flavor) {
  return rollAndApplyDamage(target, swallowDamageFormula(damage), flavor);
}

/** #1421, #1591: rolls `formula` as one DamageRoll and applies it to `target` through the module's damage seam
 * (resistances and immunities apply), then the defeat check. Returns the total. */
async function rollAndApplyDamage(target, formula, flavor) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(formula);
  await roll.evaluate();
  await roll.toMessage?.({ flavor });
  await target.actor.applyDamage({ damage: roll, token: target.token });
  await applyDefeatIfReducedToZero(target);
  return roll.total;
}

/**
 * #1980: Briar's Hold: each opposing creature within the radius rolls the save (the font as origin, the item's traits
 * passed so the system applies incapacitation). A failure or critical failure applies `onFail` for its duration
 * (Slowed 1 for 1 minute); a creature that already carries this font's own tagged `escalation.whenCarrying` condition
 * (flagged by this ability and this actor when it was applied) becomes `escalation.condition` instead. A success
 * changes nothing. Allies are not rolled; the GM is told.
 */
async function applyNpcAreaSaveCondition(combat, combatant, item, live) {
  await postNpcSelfUsage(item);
  const { entry, read } = live;
  const traits = Array.from(item.system?.traits?.value ?? []);
  const lines = [];
  for (const foe of live.targets) {
    const name = foe.name ?? foe.actor?.name ?? foe.id;
    try {
      const outcome = await rollNpcAbilitySave(combatant, foe, item, { save: read.save, dc: read.dc, traits, rollOptions: [], area: null });
      if (!outcome) {
        lines.push(`${name}: no save result -- resolve by hand`);
        continue;
      }
      if (outcome === "success" || outcome === "criticalSuccess") {
        lines.push(`${name}: ${outcome}, unaffected`);
        continue;
      }
      const carried = carriedCondition(foe.actor, entry.escalation.whenCarrying, { rethrow: true });
      const escalate = !!carried && sourceFamilyOf(carried) === entry.escalation.source && sourceActorOf(carried) === (combatant.actor?.id ?? null);
      const condition = escalate
        ? { slug: entry.escalation.condition, value: null, durationSeconds: entry.escalation.durationSeconds, sourceFamily: entry.escalation.source }
        : { slug: entry.onFail.condition, value: entry.onFail.value, durationSeconds: entry.onFail.durationSeconds, sourceFamily: entry.escalation.source };
      const applied = await applyNpcAbilityDegree(combat, combatant, item, foe, { conditions: [condition], penalties: [], effects: [] });
      lines.push(`${name}: ${outcome}, ${applied}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1980: ${item.name} on ${name} failed:`, err?.message ?? err);
      lines.push(`${name}: could not be resolved -- apply by hand`);
    }
  }
  return {
    performed: true,
    text: lines.join("; "),
    gmNote: `${item.name}: opponents only; roll it by hand for any ally within ${read.radiusFeet} feet.`,
  };
}

/**
 * #1980: Entomb: the Athletics Grapple (the module's own maneuver check at the turn's multiple attack penalty, and the
 * RAW Grapple outcome) on the target of the last Strike. The free action makes an attack-trait check, so it counts
 * toward the turn's MAP (`attacks: 1`). A target that is gone refuses before any check.
 */
async function applyNpcAfterStrikeUse(combat, combatant, item, live) {
  const result = await executeManeuverCandidate(combat, combatant, { slug: "grapple", targetId: live.targetId, skill: "athletics" });
  if (!result) return { performed: false };
  await postNpcSelfUsage(item);
  return { performed: true, attacks: 1, text: `Grapple: ${result.outcome ?? "no check result"}${result.text ? ` (${result.text})` : ""}`, gmNote: result.gmNote ?? null };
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

/** #1591: the damage of a `foeAreaDamage` ability to each live foe: one roll per foe through the damage seam, no
 * save. A foe whose damage throws (an immunity the system reports as an error) is noted and skipped; the
 * ability is still spent. */
async function applyNpcFoeAreaDamage(combat, combatant, item, live) {
  const { damage, damageType } = live.descriptor.params;
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#1591: posting ${item.name}'s usage card failed:`, err.message);
  }
  const hit = [];
  const failed = [];
  for (const foe of live.foes) {
    const name = foe.name ?? foe.actor?.name ?? foe.id;
    try {
      await rollAndApplyDamage(foe, `${damage}[${damageType}]`, `${item.name}: ${name}`);
      hit.push(name);
    } catch (err) {
      console.error(`${MODULE_ID} | #1591: ${item.name} damage to ${name} failed:`, err?.message ?? err);
      failed.push(name);
    }
  }
  const parts = [hit.length ? `${damage} ${damageType} damage to ${hit.join(", ")}` : null, failed.length ? `could not damage ${failed.join(", ")} (apply ${damage} ${damageType} by hand)` : null];
  return { performed: true, text: parts.filter(Boolean).join("; ") };
}

/** #1421: the swallowed creature's own turn ended -- the listed damage again (its own turn only). Never throws. */
export async function swallowTurnEnd(combat, combatant) {
  try {
    const record = swallowRecordOf(combat, combatant?.id);
    if (!record || combatant.isDefeated) return;
    const swallower = Array.from(combat.combatants ?? []).find((c) => c.id === record.swallowerId);
    const total = await rollSwallowDamage(combatant, record.damage, `${combatant.name ?? "A creature"} takes damage inside ${swallower?.name ?? "its swallower"}`);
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
    result.damaged = await rollSwallowDamage(target, params.damage, `${item.name}: ${targetName} is swallowed whole`);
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
 * #1864: executes Punishing Momentum's Strike option: one Strike with the row's limb at a creature the mover still
 * holds, in reach where it stands, with the row's circumstance bonus on the attack roll only (the damage is the
 * Strike's own). Nothing moves and the grab is kept. Spends the action's frequency and recharge like any move
 * ability. A target that is not held, defeated or out of reach, or a stale row, performs nothing. Never throws past
 * the Strike itself.
 */
async function executeHeldStrike(combat, combatant, candidate, item, descriptor, target, { gridSize, gridDistanceFt }) {
  const option = descriptor.plan.carryVia?.strikeOption;
  if (!option) return { performed: false };
  if (target.isDefeated || !currentGrabTargets(combat, combatant).some((g) => g.target.id === target.id)) return { performed: false, reason: "not-held" };
  const actions = npcMoveStrikeActions(combatant.actor, [option.limb], gridDistanceFt);
  const action = npcMoveStrikeFrom(combat, combatant, target, tokenCell(combatant.token, gridSize), actions, gridSize);
  if (!action) return { performed: false, reason: "out-of-reach" };
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #1864: posting ${item.name} failed:`, err.message);
  }
  const extras = {};
  const note = `+${option.circumstanceBonus} circumstance to the attack roll`;
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier === "function") {
    extras.modifiers = [new Modifier({ slug: "punishing-momentum", label: item.name, modifier: option.circumstanceBonus, type: "circumstance" })];
  }
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, action.slug, mapIncrement, extras);
  return {
    performed: true, moveStatus: "stayed", attacks: 1, strikeOutcomes: [outcome ?? null], strikeSkipped: null,
    strikeRecords: [{ slug: action.slug, targetId: target.id, outcome: outcome ?? null }],
    riders: [typeof Modifier === "function" ? note : `${note} (not applied: no Modifier class)`],
    gmNote: null,
  };
}

/** Moves `combatant`'s token up to its own speed, along a real, wall-aware
 * path (#100) toward or away from `target`'s token depending on `posture`.
 * For `approach`, stops adjacent to the target rather than overshooting past
 * it — the same clamp stepToward uses. `retreat` has no "don't overshoot"
 * concept, so it's unclamped, bounded only by speed and posturePath's own
 * progressively-shorter-distance fallback. A no-op beyond `snapTokenToGrid`'s
 * own possible correction (#86) if already at the desired distance, with no
 * speed to move, or if no usable path exists. */
export async function strideByPosture(
  combat,
  combatant,
  posture,
  target,
  { maxSquares = null, mode: requestedMode = "land", suppressReactions = false, endFoeFreeSquares = 0 } = {},
) {
  // #1972: a form that only flies plans every move in fly mode.
  const mode = effectiveMoveMode(combatant.actor, requestedMode);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const preSnap = rawPosition(combatant.token);
  await snapTokenToGrid(combatant.token, gridSize);
  const preReported = await reportPreMoveOverlap(
    "strideByPosture",
    combat,
    combatant,
    preSnap,
    gridSize,
    target,
  );
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const speedFt = combatant.actor?.system?.movement?.speeds?.[mode]?.value ?? 0;
  let speedSquares = Math.floor(speedFt / gridDistanceFt);
  // #1027: a capped move ("Stride up to 10 feet") never beats the creature's
  // own Speed -- "or up to the relevant Speed, if that Speed is less".
  // #1385: a carrier moves at its carry ability's Speed fraction, and may not
  // Fly at all while holding a creature that cannot (Predatory Grab).
  await ensureCarryTable(combat, combatant);
  const carryPlan = carryPlanFor(combat, combatant, mode);
  if (carryPlan?.blocked) return "carry-blocked";
  if (carryPlan?.allowance.carry && carryPlan.allowance.speedFraction < 1) {
    speedSquares = Math.floor(speedSquares * carryPlan.allowance.speedFraction);
  }
  if (maxSquares != null) speedSquares = Math.min(speedSquares, maxSquares);
  if (speedSquares <= 0 || !target) return "no-speed";

  let plan = planPostureWalk(combat, combatant, posture, target, speedSquares, { mode });
  // #1843: a route only a forbidden zone cut off names it (the AI log's gmNote reads this status).
  if (plan.status === "blocked-by-terrain" && plan.terrainKind === "forbidden") return "blocked-by-forbidden-zone";
  if (plan.status !== "ok") return plan.status;
  // #1027: "must end its movement in a location that isn't within 5 feet of a
  // foe" -- stop on the last square of the walk that qualifies.
  if (endFoeFreeSquares > 0 && plan.waypoint.steps?.length) {
    const trimmed = trimStepsToFoeFreeEnd(combat, combatant, plan, endFoeFreeSquares, gridSize);
    if (!trimmed) return "no-clear-square";
    plan = trimmed;
  }
  // #933: RAW, moving ends a grab the mover holds -- #1385: unless a reviewed
  // carry ability keeps it and brings the creature along.
  let carry = { carrying: false, maxSquares: null };
  if (plan.waypoint.steps?.length) carry = await beginCarryOrRelease(combat, combatant, mode, { speedSquares });
  // #973: a Stride is a land move -- a flyer lands before it starts.
  if (plan.waypoint.steps?.length) await setMoverElevation(combatant, mode);
  // #931: Twisting Tail / Wing Rebuff fire mid-move and can stop it. #1027: a
  // move that "doesn't trigger reactions" (Slink) walks with none checked.
  const walk = suppressReactions
    ? await walkNpcMoveSteps(combat, combatant, plan.start, plan.waypoint.steps, gridSize, { suppressReactions: true })
    : await walkWithMoveReactions(combat, combatant, plan.start, plan.waypoint.steps, gridSize);
  if (carry.carrying) await finishCarry(combat, combatant, { start: plan.start, gridSize });
  if (!preReported && !walk.disrupted)
  await reportMoveOverlap({
    combat,
    combatant,
    kind: "strideByPosture",
    posture,
    targetCombatant: target,
    startCell: plan.start,
    goalCell: plan.targetCell,
    path: plan.path,
    steps: plan.waypoint.steps,
    occupantsSnapshot: plan.occupants,
    speedSquares,
    stopWithin: plan.stopWithin,
    gridSize,
  });
  if (!suppressReactions) {
    await offerReactiveStrikesAgainst(combat, combatant, { trigger: "strideEnd", allowPlayers: true });
    await offerAllyMoveEndReactions(combat, combatant, ALLY_MOVE_CORE); // #3626
    // #1344: see stepToward -- end-of-turn proximity trigger, deduplicated.
    await resolveProximityTurnReactions(combat, combatant, { trigger: "proximityEndTurn" });
    // #1422: Overwhelming Light for a mover that entered magical darkness.
    await resolveDarknessAfterWalk(combat, combatant, plan.start, plan.waypoint.steps, gridSize);
    // #1888: Trip Up's aura half -- a Stride that moved into a reactor's aura.
    await resolveAuraEntryReactions(combat, combatant, { start: plan.start, steps: plan.waypoint.steps, gridSize, disrupted: walk.disrupted });
  }
  return walk.disrupted ? "disrupted" : "moved";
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
    for (const victim of trampled) {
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
          await victim.actor.applyDamage({ damage: scaled, token: victim.token, outcome });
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

/**
 * #932: walks a movement ability's `steps`. Movement-triggered reactions
 * follow the rules as written (the module owns AI movement, so it can):
 * every reaction a move can trigger -- Reactive Strike when the creature
 * leaves a square within reach (or starts a move action in reach), Twisting
 * Tail, Wing Rebuff -- resolves at the square it fires on, and a disrupting
 * one ends the move there. This is the `move` trigger a player's own drag
 * uses (#931), not the generic Stride's end-of-move check. A "doesn't
 * trigger reactions" ability (Swift Leap) walks with no reaction check at
 * all. Returns `{ disrupted }`.
 */
async function walkNpcMoveSteps(combat, mover, startCell, steps, gridSize, { suppressReactions = false } = {}) {
  if (!steps?.length) return { disrupted: false };
  if (suppressReactions) {
    return { disrupted: (await walkStepsOnTerrain(combat, mover, steps, gridSize)).stopped };
  }
  return walkWithMoveReactions(combat, mover, startCell, steps, gridSize, new Set(), { onlyDisrupting: false });
}

/** #972: Intimidating Display -- after the move, every creature adjacent to
 * the mover's final square rolls the save (#915's roller) and takes that
 * degree's outcome (#915's applier), and the ability's own immunity window is
 * written. Every adjacent creature (allies included, per "each adjacent creature"; #1345) except the mover; creatures inside an immunity window or immune to the ability are
 * skipped. One creature's failure never stops the others. Returns
 * `{ results: [{ targetId, text }], lines }`. */
export async function executePostMoveSave(combat, combatant, item, descriptor) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const worldTime = globalThis.game?.time?.worldTime ?? 0;
  const results = [];
  const lines = [];
  // #1345: "each adjacent creature" -- allies included, the mover excluded.
  const adjacent = Array.from(combat.combatants ?? []).filter(
    (t) => t.id !== combatant.id && !t.isDefeated && t.token && chebyshevSquares(combatant.token, t.token, gridSize) <= MELEE_REACH_SQUARES + REACH_EPSILON,
  );
  for (const target of adjacent) {
    try {
      if (target.actor?.isImmuneTo?.(item) === true || worldTime < getNpcAbilityImmunityUntil(combat, item.id, target.id)) {
        results.push({ targetId: target.id, text: "immune" });
        continue;
      }
      const outcome = await rollNpcAbilitySave(combatant, target, item, descriptor);
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result" });
        lines.push(`${target.name}: no save result -- resolve by hand`);
        continue;
      }
      if (descriptor.immuneSeconds) {
        await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime + descriptor.immuneSeconds);
      }
      const applied = await applyNpcAbilityDegree(combat, combatant, item, target, descriptor.degrees[outcome]);
      results.push({ targetId: target.id, outcome, text: applied });
    } catch (err) {
      console.error(`${MODULE_ID} | #972: ${item.name} against ${target.name} failed:`, err.message);
      results.push({ targetId: target.id, text: "not resolved" });
      lines.push(`${target.name}: failed (${err.message}) -- resolve by hand`);
    }
  }
  return { results, lines, adjacentCount: adjacent.length };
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
    applyDamage: (target, scaled, outcome) => target.actor.applyDamage({ damage: scaled, token: target.token, outcome }),
    applyDefeat: applyDefeatIfReducedToZero,
    quiet: withDialogsSuppressed,
  };
}

/**
 * #1037: a path-damage movement ability's damage (Flaming Strafe, Spine
 * Rake). The affected creatures are every creature, ally or not (the text
 * says "each creature"), that `plan.pathDamage` reaches from any cell of the
 * path actually walked, once each (affectedCreaturesAlongPath). The damage
 * is rolled ONCE for the ability and shared; every affected creature then
 * rolls its own basic save (rollSaveWithReactions, so save reactions apply)
 * and takes that degree's share, independently of the others -- the same
 * shape as Trample's damage. `path` is the cells walked, starting cell
 * included. Returns `undefined` when `plan` carries no path damage, else
 * `{ results: [{ targetId, outcome, text }], lines }`.
 */
export async function applyPathDamage(combat, mover, plan, path) {
  const rider = plan?.pathDamage;
  if (!rider) return undefined;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  let affected = affectedCreaturesAlongPath(combat, mover, path, { feet: rider.feet, gridSize, gridDistanceFt });
  // #1864: "enemies" (Shoving Shield Wall) leaves allies and neutrals alone; the other path-damage texts say "each creature".
  if (rider.enemiesOnly) {
    const enemyIds = new Set(combatantOpponents(combat, mover).map((c) => c.id));
    affected = affected.filter((c) => enemyIds.has(c.id));
  }
  return rollSharedDamageAndSaves(combat, mover, affected, {
    rollOptions: rider.rollOptions ?? null, // #3385: set where the plan is built, from the ability's own text
    parts: [{ formula: rider.formula, type: rider.type }],
    save: rider.save,
    dc: rider.dc,
    flavor: "along its path",
    lead: "Path damage",
  });
}

/**
 * #1862: a carry entry's `dragRider` (Rough Rampage) for the creature the carrier just dragged along.
 * The damage is rolled ONCE through the shared damage-and-basic-save body, then a failure applies the
 * entry's Clumsy (a critical failure its stronger one) with no duration; the Clumsy the module really
 * added is recorded on the grab record's carry block so the grab ending takes it off again
 * (settleCarry). The captive is the grab record's target; no record, a defeated captive or a
 * `dragRider`-less entry is a no-op. Never throws; a failure becomes a GM line.
 * Returns `{ results: [{ targetId, outcome, text }], lines }`.
 */
export async function applyCarryRider(combat, combatant, item, entry) {
  const none = { results: [], lines: [] };
  try {
    const rider = entry?.dragRider;
    const record = grabRecordOf(combat, combatant?.id);
    if (!rider || !record?.carry) return none;
    const captive = Array.from(combat.combatants ?? []).find((c) => c.id === record.targetId);
    if (!captive?.actor || captive.isDefeated) return none;
    const hit = await rollSharedDamageAndSaves(combat, combatant, [captive], {
      parts: [{ formula: riderDamageFormula(rider), type: rider.type }],
      save: rider.save,
      dc: rider.dc,
      flavor: `dragging ${captive.name ?? "its captive"} (${item?.name ?? "carry"})`,
      lead: item?.name ?? "Carry",
    });
    const [done] = hit.results;
    // The damage may have defeated the captive (which ends the grab and its carry): nothing more to add.
    const still = grabRecordOf(combat, combatant.id);
    if (done && still?.targetId === captive.id && !captive.isDefeated) {
      const block = riderDegreeBlock(rider, done.outcome);
      if (block.conditions.length) {
        const slug = block.conditions[0].slug;
        const before = riderConditionValueOf(captive.actor, slug);
        const applied = await applyNpcAbilityDegree(combat, combatant, item, captive, block);
        const gained = Math.max(0, riderConditionValueOf(captive.actor, slug) - before);
        if (gained > 0) {
          const prior = still.carry?.clumsyApplied?.slug === slug ? Number(still.carry.clumsyApplied.value) || 0 : 0;
          await setGrabCarry(combat, combatant.id, { clumsyApplied: { slug, value: prior + gained } });
        }
        hit.lines.push(`${captive.name ?? "The captive"}: ${applied}`);
      }
    }
    return hit;
  } catch (err) {
    console.error(`${MODULE_ID} | #1862: the carry rider failed:`, err?.message ?? err);
    return { results: [], lines: [`${item?.name ?? "Carry"}: the damage and condition rider failed (${err?.message ?? err}); resolve it by hand.`] };
  }
}

/**
 * #1388: the damage-and-save body shared by path damage and Dance of Burning
 * War. Rolls the damage ONCE (one `DamageRoll`; several `parts` become a
 * pool `{(f1)[t1],(f2)[t2]}`, so each type is its own instance and per-type
 * resistance applies), then every victim rolls its own basic save
 * (rollSaveWithReactions) and takes that degree's share, independently.
 * `victims` empty -> no roll. Returns `{ results: [{ targetId, outcome,
 * text }], lines }`; a failed roll yields a hand-resolution line.
 */
async function rollSharedDamageAndSaves(combat, mover, victims, { parts, save, dc, flavor, lead = "Damage", rollOptions = null, area = null }) {
  const results = [];
  const lines = [];
  if (!victims.length) return { results, lines };
  const label = parts.map((p) => `${p.formula} ${p.type}`).join(" + ");
  let damageRoll = null;
  try {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    if (DamageRollClass) {
      const formula = parts.length === 1
        ? `(${parts[0].formula})[${parts[0].type}]`
        : `{${parts.map((p) => `(${p.formula})[${p.type}]`).join(",")}}`;
      damageRoll = new DamageRollClass(formula);
      await damageRoll.evaluate();
      await damageRoll.toMessage?.({
        flavor: `<strong>${mover.name}</strong> (${label} ${flavor})`,
        speaker: ChatMessage.getSpeaker({ actor: mover.actor, token: mover.token }),
      });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1037: rolling the shared damage failed:`, err.message);
    damageRoll = null;
  }
  if (!damageRoll) {
    lines.push(`${lead}: the ${label} roll failed; resolve it by hand for ${victims.map((t) => t.name).join(", ")}.`);
    return { results, lines };
  }
  const prevShowCheck = game.user?.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user?.update?.({ "flags.pf2e.settings.showCheckDialogs": false });
  try {
    for (const victim of victims) {
      try {
        if (!victim.actor?.saves?.[save]) {
          lines.push(`${victim.name}: no ${save} save -- resolve by hand`);
          continue;
        }
        const outcome = await rollSaveWithReactions(combat, mover, victim, save, dc, area ? { area } : {}); // #3164: Spinning Crush's save carries area-effect
        if (!outcome) {
          lines.push(`${victim.name}: no save result -- resolve by hand`);
          continue;
        }
        await applyBasicSaveDamage(damageRoll, outcome, victim, mover, { rollOptions }); // area-option-from-caller: #3385 the caller's areaDamageOptionsFor( result
        results.push({ targetId: victim.id, outcome, text: TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage" });
      } catch (err) {
        console.error(`${MODULE_ID} | #1037: damage to ${victim.name} failed:`, err.message);
        lines.push(`${victim.name}: failed (${err.message}) -- resolve by hand`);
      }
    }
  } finally {
    await game.user?.update?.({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck });
  }
  return { results, lines };
}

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

/**
 * #1591: the free use a `moveThenUse` ability makes after its move: the creature's own `thenUse.itemSlug` action
 * (the Totum Font's Elemental Eruption), read by readEruption, its damage type taken from the attunement, against
 * the detectable opponents within its emanation of the NEW position. Opponents only (the shared breath path hits
 * foes), so an ally in the blast is left to the GM; says so in the GM note. A missing item or an unreadable text
 * skips the use with a GM note: the move stands. Never throws.
 */
async function executeFireThenUse(combat, combatant, item, thenUse) {
  const eruption = actorActionItems(combatant.actor).find((i) => actionItemSlug(i) === thenUse.itemSlug);
  const read = eruption ? readEruption(eruption) : null;
  if (!read) return { rider: `no ${thenUse.itemSlug}`, gmNote: `${item.name}: ${thenUse.itemSlug} is missing or its text changed; use it by hand.` };
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const targets = withBondedGuardians(detectableOpponents(combat, combatant), combat).filter((c) => pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt) <= read.distanceFeet); // #2857: the hidden guardian takes the Eruption with its host
    const damageType = breathDamageType(eruption, combatant.actor, read.damageType);
    const outcomes = targets.length
      ? await castBreathWeaponAndApplyDamage(combat, combatant, targets, eruption.id, read.formula, damageType, read.save, read.dc, null)
      : [];
    const named = targets.map((t) => t.name ?? t.actor?.name ?? t.id);
    return {
      rider: targets.length ? `${eruption.name}: ${read.formula} ${damageType} (basic ${read.save} DC ${read.dc}) to ${named.join(", ")}` : `${eruption.name}: no creature in range`,
      gmNote: `${eruption.name}: opponents only; apply it by hand to any ally within ${read.distanceFeet} feet.`,
      results: (outcomes ?? []).map((o) => ({ targetId: o.targetId, outcome: o.outcome, text: o.outcome })),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #1591: ${eruption.name} failed:`, err?.message ?? err);
    return { rider: `${eruption.name} failed`, gmNote: `${eruption.name}: failed (${err?.message ?? err}); resolve it by hand.` };
  }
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

/** #1388: Dance of Burning War -- Stride, Strike, and while each Strike hits
 * Stride again and Strike again (up to maxStrikes), then ONE shared damage
 * roll with a basic save per distinct creature hit. The loop is
 * npc-move-trailing.mjs's runStrideStrikeChain; the Strikes are sequential,
 * so the multiple attack penalty accumulates (variant index = the turn's
 * MAP plus the Strikes already made). */
async function executeStrideStrikeChain(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions }) {
  const chain = plan.strideStrikeChain;
  const actions = npcMoveStrikeActions(combatant.actor, [], gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const squares = planned.budget.squares;
  const reachable = (opponent) => {
    const here = tokenCell(combatant.token, gridSize);
    if (npcMoveStrikeFrom(combat, combatant, opponent, here, actions, gridSize)) return true;
    const walk = planPostureWalk(combat, combatant, "approach", opponent, squares, { mode: planned.budget.mode });
    return walk.status === "ok" && !!npcMoveStrikeFrom(combat, combatant, opponent, walk.waypoint.steps.at(-1) ?? here, actions, gridSize);
  };
  // #1564: a reposition is the first Stride, walked before the chain starts from the cell it reaches.
  if (planned.reposition) {
    const walked = await walkNpcMoveSteps(combat, combatant, planned.walk.start, planned.walk.waypoint.steps, gridSize, { suppressReactions });
    if (walked.disrupted || combatant.isDefeated === true) return { ...result, moveStatus: "disrupted", riders: ["first Stride disrupted; no Strike made"] };
  }
  let made = 0;
  const run = await runStrideStrikeChain(
    { firstTarget: target, maxStrikes: chain.maxStrikes, start: tokenCell(combatant.token, gridSize) },
    {
      canStrikeFrom: (cell, opponent) => npcMoveStrikeFrom(combat, combatant, opponent, cell, actions, gridSize),
      nextTarget: (_cell, hitIds = []) => {
        const candidates = detectableOpponents(combat, combatant).filter((c) => !c.isDefeated && c.token && reachable(c));
        // A creature already hit takes the shared damage once however often it is hit again.
        const fresh = candidates.filter((c) => !hitIds.includes(c.id));
        const pool = fresh.length ? fresh : candidates;
        pool.sort((a, b) => chebyshevSquares(combatant.token, a.token, gridSize) - chebyshevSquares(combatant.token, b.token, gridSize));
        return pool[0] ?? null;
      },
      strideTo: async (opponent) => {
        const walk = planPostureWalk(combat, combatant, "approach", opponent, squares, { mode: planned.budget.mode });
        if (walk.status !== "ok") return { disrupted: false, cell: tokenCell(combatant.token, gridSize) };
        const walked = await walkNpcMoveSteps(combat, combatant, walk.start, walk.waypoint.steps, gridSize, { suppressReactions });
        return { disrupted: walked.disrupted || combatant.isDefeated === true, cell: tokenCell(combatant.token, gridSize) };
      },
      strike: async (opponent, action) => {
        const variant = mapIncrement + made;
        made += 1;
        return rollAndApplyStrikeAtVariant(combat, combatant, opponent, action.slug, variant);
      },
      isDown: () => combatant.isDefeated === true,
    },
  );
  result.moveStatus = run.moveStatus;
  result.attacks = run.attacks;
  result.strikeOutcomes = run.strikeOutcomes;
  result.strikeRecords = run.strikeRecords;
  // Skip any creature gone from the scene or already down (nothing left to damage).
  const present = new Set([...(combat.combatants ?? [])].map((c) => c.id));
  const victims = run.hits.filter((c) => present.has(c.id) && !c.isDefeated);
  const strikeText = run.attacks
    ? `${run.attacks} Strike${run.attacks === 1 ? "" : "s"} at ${run.strikeRecords.map((r) => resolveCombatantName(combat, r.targetId)).join(", ")}`
    : "no Strike made";
  if (!victims.length) {
    result.riders = [`${strikeText}; no creature hit`];
    return result;
  }
  const damage = await rollSharedDamageAndSaves(combat, combatant, victims, {
    parts: chain.damage, save: chain.save, dc: chain.dc, flavor: "from the dance", lead: "Dance damage",
  });
  result.results = damage.results;
  result.riders = [
    `${strikeText}; ${chain.save[0].toUpperCase()}${chain.save.slice(1)} save: ${damage.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ") || "none rolled"}`,
  ];
  if (damage.lines.length) result.gmNote = [result.gmNote, ...damage.lines].filter(Boolean).join("\n");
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

/**
 * #1063: one damage roll and one save per creature caught in a point-centered
 * burst/emanation (Necro Puppeteer's wave, Font of Death's release): each
 * creature rolls its save against the ability's DC and takes basic-save
 * damage. A creature that cannot roll, or whose handling throws, becomes a GM
 * line without stopping the rest. Returns `{ results, gmLines }` with
 * per-creature `{ targetId, text, tone }`.
 */
export async function executePointAreaSave(combat, combatant, item, { center, shape, feet, formula, save, dc, damageType, exclude = [] }) {
  const results = [];
  const gmLines = [];
  const targets = creaturesInShapeAt(combat, center, { shape, feet, exclude });
  if (!targets.length) return { results, gmLines };
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(`(${formula})[${damageType}]`);
  await roll.evaluate();
  try {
    await roll.toMessage?.({ flavor: `${item.name}: ${formula} ${damageType}` });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1063: posting ${item.name}'s damage roll failed:`, err?.message);
  }
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  const pointCell = tokenCell(center, combat.scene?.grid?.size ?? 100);
  const pointArea = AREA_SHAPES.has(shape)
    ? { origin: areaOriginFor(shape, { burstCenter: pointCell, casterCell: pointCell }), shape }
    : undefined;
  for (const creature of targets) {
    try {
      const outcome = await rollNpcAbilitySave(combatant, creature, item, {
        save,
        dc,
        traits: [...(item.system?.traits?.value ?? [])],
        rollOptions: ["area-effect"],
        // #1452: the point is a burst's center / an emanation's source.
        area: pointArea,
      });
      if (!outcome) {
        results.push({ targetId: creature.id, text: `${segmentLabel(creature)}${save} DC ${dc}: no save result`, tone: "neutral" });
        gmLines.push(`${creature.name}: ${save} DC ${dc}: no save result -- resolve by hand`);
        continue;
      }
      await applyBasicSaveDamage(roll, outcome, creature, combatant, { rollOptions: areaDamageOptionsFor({ item, area: shape }) }); // #3385
      const failed = outcome === "failure" || outcome === "criticalFailure";
      results.push({
        targetId: creature.id,
        text: `${segmentLabel(creature)}${SAVE_OUTCOME_TEXT[outcome]}`,
        tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral",
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1063: ${item.name}'s area save against ${creature.name} failed:`, err?.message);
      gmLines.push(`${creature.name}: ${item.name}'s area effect failed (${err?.message}) -- apply by hand`);
    }
  }
  return { results, gmLines };
}

/** Rolls the given Strikes against `target` one after another (each at its
 * own MAP variant), stopping once the target is defeated. Returns the
 * outcomes of the Strikes really made. */
async function npcStrikeSeries(combat, combatant, target, actionSlug, variants, extras = null) {
  const outcomes = [];
  // #1047: a Dispelling Strike line (set by the post-hit rider) rides on the
  // outcomes array so strikeResultText reports it with the Strike.
  const report = extras?.report ?? {};
  const withReport = extras?.report ? extras : { ...extras, report };
  for (const variant of variants) {
    if (target.isDefeated || combatant.isDefeated) break;
    outcomes.push((await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, variant, withReport)) ?? null);
    if (report.dispel) {
      (outcomes.dispelLines ??= []).push(report.dispel);
      delete report.dispel;
    }
  }
  return outcomes;
}

/** #933: Wrestle, Death Roll, Twisting Thrash, Gnaw, Maul, Rapid Rake. */
async function executeStrikeAgainstGrabbed(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const variants = Array.from({ length: params.count }, (_v, i) => (params.mapRule === "same" ? mapIncrement : mapIncrement + i));
  const bonus = circumstanceModifier(actionItemSlug(item), item.name, params.attackBonus);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, variants, bonus ? { modifiers: [bonus] } : null);
  const applied = [];
  const gmLines = [];
  const hit = outcomes.length === 1 && isHitOutcome(outcomes[0]);
  if (hit && !target.isDefeated) {
    for (const effect of params.onHit) {
      try {
        if (effect.kind === "condition") {
          const result = await applyConditionWithReactions(combat, target, { slug: effect.slug, value: null }, { source: combatant }); // #960
          if (result === "negated") applied.push(`${effect.slug} (negated)`);
          else if (result) applied.push(effect.slug);
        } else if (effect.kind === "save") {
          const outcome = await rollNpcAbilitySave(combatant, target, item, {
            save: effect.save,
            dc: effect.dc,
            traits: [...(effect.traits ?? []), ...(item.system?.traits?.value ?? [])],
            rollOptions: effect.rollOptions ?? [],
          });
          if (!outcome) {
            gmLines.push(`${effect.save} DC ${effect.dc}: no save result -- resolve by hand`);
            continue;
          }
          applied.push(`${SAVE_OUTCOME_TEXT[outcome] ?? outcome}: ${await applyNpcAbilityDegree(combat, combatant, item, target, effect.degrees[outcome])}`);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #933: ${item.name}'s rider failed:`, err?.message);
        gmLines.push(`${item.name}: rider failed (${err?.message}) -- apply by hand`);
      }
    }
  }
  if (params.onMissRelease && outcomes.length === 1 && !isHitOutcome(outcomes[0])) {
    if (await releaseGrab(combat, combatant)) applied.push("grab released");
  }
  const text = [strikeResultText(outcomes), ...applied].join("; ");
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text, tone: strikeTone(outcomes) }],
    gmLines,
  };
}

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
            await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" });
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

/** #933: Constrict / Greater Constrict -- the listed damage to the grabbed
 * creature, which attempts a basic Fortitude save (rolled the way the
 * system's inline @Check does); Greater Constrict's Unconscious on a failed
 * save unless the creature is temporarily immune from an earlier success. */
async function executeConstrictLike(combat, combatant, item, descriptor, target) {
  const { params } = descriptor;
  const outcome = await rollNpcAbilitySave(combatant, target, item, {
    save: params.save,
    dc: params.dc,
    traits: [...(params.traits ?? []), ...(item.system?.traits?.value ?? [])],
    rollOptions: params.rollOptions ?? [],
  });
  if (!outcome) {
    return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text: "no save result", tone: "neutral" }], gmLines: [`Fortitude DC ${params.dc}: no save result -- resolve ${params.damage} by hand`] };
  }
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  if (outcome !== "criticalSuccess" && DamageRollClass) {
    const roll = new DamageRollClass(params.damage);
    await roll.evaluate();
    await applyBasicSaveDamage(roll, outcome, target, combatant); // not-area: Constrict hits the one grabbed creature
  }
  const parts = [SAVE_OUTCOME_TEXT[outcome]];
  if (params.degrees && !target.isDefeated) {
    const worldTime = globalThis.game?.time?.worldTime ?? 0;
    if (worldTime < getNpcAbilityImmunityUntil(combat, item.id, target.id)) {
      parts.push("immune to falling unconscious");
    } else {
      const applied = await applyNpcAbilityDegree(combat, combatant, item, target, params.degrees[outcome]);
      if (applied && applied !== "no effect") parts.push(applied);
    }
  }
  const tone = outcome === "failure" || outcome === "criticalFailure" ? "success" : "failure";
  return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text: parts.join(": "), tone }], gmLines: [] };
}

/** #933: Lunging Bite -- a plain Strike; the extended reach was checked
 * when the options were built (and again just before this runs). */
async function executeExtendedReachStrike(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const [action] = npcStrikeActions(combatant.actor, descriptor.params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement]);
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: strikeResultText(outcomes), tone: strikeTone(outcomes) }],
    gmLines: [],
  };
}

/** #933: Broad Swipe (both Strikes at the current MAP, which then rises by
 * both: "Both attacks count toward the multiple attack penalty, but the
 * penalty doesn't increase until after both attacks") and the zombie
 * hulk's Wide Swing (two Strikes, normal MAP). */
async function executeTwoTargetStrikes(combat, combatant, item, descriptor, targets) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const results = [];
  const strikeRecords = [];
  let made = 0;
  for (const target of targets) {
    const variant = params.mapRule === "same" ? mapIncrement : mapIncrement + made;
    const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [variant]);
    made += outcomes.length;
    for (const outcome of outcomes) strikeRecords.push({ slug: action.slug, targetId: target.id, outcome });
    results.push({ targetId: target.id, text: strikeResultText(outcomes), tone: strikeTone(outcomes) });
  }
  return { attacks: made, strikeRecords, results, gmLines: [] };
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
          await target.actor.applyDamage({ damage: damageRoll, token: target.token, outcome: degree });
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
      await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" });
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

/** #933: Mangling Rend -- the bundle's Strikes with the normal MAP
 * escalation; only when EVERY one of them hit does the rider land: the
 * extra damage, the conditions (Off-Guard until the end of the target's
 * next turn) and the linked effect (the Speed penalty). */
async function executeBundleWithBothHitRider(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const variants = Array.from({ length: params.count }, (_v, i) => mapIncrement + i);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, variants);
  const allHit = outcomes.length === params.count && outcomes.every(isHitOutcome);
  const applied = [];
  const gmLines = [];
  if (allHit && !target.isDefeated) await applyAllHitRider(combat, combatant, item, target, params, applied, gmLines);
  const text = [strikeResultText(outcomes), ...applied].join("; ");
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text, tone: strikeTone(outcomes) }],
    gmLines,
  };
}

/** #933: Hurl Net -- a ranged Strike with the ability's own fixed attack
 * modifier (plus this turn's multiple attack penalty, a net not being
 * agile) against the target's AC, cover included. A hit or critical hit
 * creates the Hurl Net effect with its degree pre-chosen (the effect itself
 * grants Off-Guard and the -10-foot Speed penalty, or Restrained); the net
 * is spent either way. */
async function executeStrikeWithOnHit(combat, combatant, item, descriptor, target) {
  const { params } = descriptor;
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const penalty = maneuverMapPenalty({ attackNumber: mapIncrement + 1, weaponIsAgile: false });
  await recordNetHurled(combat, combatant.id);
  const outcome = await withCoverBonus(combat, combatant, target, async () => {
    const ac = target.actor?.armorClass?.value ?? target.actor?.system?.attributes?.ac?.value;
    const formula = `1d20 + ${params.fixedModifier}${penalty ? ` - ${Math.abs(penalty)}` : ""}`;
    const roll = new Roll(formula);
    await roll.evaluate();
    try {
      await roll.toMessage?.({
        speaker: typeof ChatMessage.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor: combatant.actor, token: combatant.token }) : undefined,
        flavor: `${item.name}: ranged Strike vs ${target.name}`,
      });
    } catch (err) {
      console.warn(`${MODULE_ID} | #933: posting ${item.name}'s roll failed:`, err?.message);
    }
    if (typeof ac !== "number") return null;
    return degreeOfSuccess(roll.total, ac, naturalD20(roll));
  });
  const gmLines = [];
  const applied = [];
  if (isHitOutcome(outcome)) {
    const selection = outcome === "criticalSuccess" ? "critical-success" : "success";
    if (await applyBestiaryEffect(combatant, item, target, params.effectName, { selection })) {
      applied.push(outcome === "criticalSuccess" ? "restrained" : "off-guard, -10 ft Speeds");
    } else {
      gmLines.push(`${params.effectName} could not be applied -- apply by hand`);
    }
    if (params.escapeDc) gmLines.push(`The net's Escape DC is ${params.escapeDc}; remove the effect when it is escaped or cut away.`);
  }
  if (outcome == null) gmLines.push("No AC to compare -- resolve by hand");
  const outcomes = outcome ? [outcome] : [];
  return {
    attacks: 1,
    strikeRecords: [{ slug: null, targetId: target.id, outcome: outcome ?? null }],
    results: [{ targetId: target.id, text: [strikeResultText(outcomes), ...applied].join("; "), tone: strikeTone(outcomes) }],
    gmLines,
  };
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
      await target.actor.applyDamage({ damage: damageRoll, token: target.token, outcome: "success" });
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

/** #978: Spreading Flames / Choking Pain -- the follow-up to the turn's last
 * Strike: one damage roll, each affected creature's own basic save. The
 * struck creature, or every creature adjacent to it ("each creature adjacent
 * to that target", friend and foe alike, as RAW). Not an attack. The wrapper
 * has already re-checked the live last-action record. */
async function executeLastActionFollowUp(combat, combatant, item, descriptor, target) {
  const { params } = descriptor;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const affected =
    params.targetMode === "adjacent"
      ? Array.from(combat.combatants ?? []).filter((c) => c.id !== target.id && !c.isDefeated && c.token && tokensAdjacent(c, target, gridSize))
      : [target];
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(params.damage);
  await roll.evaluate();
  const results = [];
  const gmLines = [];
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  for (const creature of affected) {
    const outcome = await rollNpcAbilitySave(combatant, creature, item, {
      save: params.save,
      dc: params.dc,
      traits: [...(params.traits ?? []), ...(item.system?.traits?.value ?? [])],
      rollOptions: params.rollOptions ?? [],
    });
    if (!outcome) {
      results.push({ targetId: creature.id, text: "no save result", tone: "neutral" });
      gmLines.push(`${creature.name}: ${params.save} DC ${params.dc}: no save result -- resolve ${params.damage} by hand`);
      continue;
    }
    await applyBasicSaveDamage(roll, outcome, creature, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the ability text says options:area-damage
    const failed = outcome === "failure" || outcome === "criticalFailure";
    results.push({ targetId: creature.id, text: SAVE_OUTCOME_TEXT[outcome], tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral" });
  }
  if (!affected.length) results.push({ targetId: target.id, text: "no creature adjacent", tone: "neutral" });
  return { attacks: 0, strikeRecords: [], results, gmLines };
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
  await applyBasicSaveDamage(roll, outcome, target, combatant); // not-area: Pull Apart rider hits the one target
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

/** #978: Hungry Flurry, Pull Apart -- N Strikes at an explicit penalty,
 * against different targets or the same one, with different limbs. The MAP
 * rule: `deferredIncrease` rolls every Strike at the current MAP (which then
 * rises by the number made); `normal` escalates per Strike. An all-hit
 * rider lands only when every Strike made hit. */
async function executeMultiStrikeVariant(combat, combatant, item, descriptor, targets) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const picked = multiStrikeVariantActions(combatant.actor, params, gridDistanceFt);
  if (!picked) throw new Error("the Strikes are gone");
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const penalty = explicitModifier(actionItemSlug(item), item.name, params.penalty, "untyped");
  const strikeCount = params.targetMode === "different" ? targets.length : params.count;
  const records = [];
  const results = new Map();
  for (let i = 0; i < strikeCount; i++) {
    const target = params.targetMode === "different" ? targets[i] : targets[0];
    if (!target || target.isDefeated || combatant.isDefeated) continue;
    const action = params.limbCaps ? picked[i].action : picked[params.limbMode === "differentEach" ? i : 0];
    const variant = params.mapRule === "deferredIncrease" ? mapIncrement : mapIncrement + records.length;
    const outcome = (await rollAndApplyStrikeAtVariant(combat, combatant, target, action.slug, variant, penalty ? { modifiers: [penalty] } : null)) ?? null;
    records.push({ slug: action.slug, targetId: target.id, outcome });
    const row = results.get(target.id) ?? { targetId: target.id, outcomes: [] };
    row.outcomes.push(outcome);
    results.set(target.id, row);
  }
  const applied = [];
  const gmLines = [];
  if (params.acBonusEffect && records.length) {
    // #1763: Sixfold Flurry -- a circumstance bonus to AC for the Strikes not taken.
    const { baseCount, maxBonus, effectName } = params.acBonusEffect;
    const bonus = Math.min(maxBonus, Math.max(0, baseCount - strikeCount));
    if (bonus > 0) {
      const made = await applyBestiaryEffect(combatant, item, combatant, effectName, { selection: bonus, flags: { [MODULE_ID]: { agentSelfEffect: true } } });
      if (made) applied.push(`+${bonus} AC for 1 round`);
      else gmLines.push(`${effectName} could not be applied -- give ${combatant.name} a +${bonus} circumstance bonus to AC for 1 round by hand`);
    }
  }
  const outcomes = records.map((r) => r.outcome);
  const allHit = params.allHitRider && outcomes.length === params.count && outcomes.every(isHitOutcome);
  if (allHit && !targets[0].isDefeated) {
    const rider = params.allHitRider;
    if (rider.kind === "basicSaveDamagePlusCriticalDeath") await applyBasicSaveDamagePlusCriticalDeath(combat, combatant, item, targets[0], rider, applied, gmLines);
    else await applyAllHitRider(combat, combatant, item, targets[0], rider, applied, gmLines);
  }
  const rows = [...results.values()].map((row) => ({
    targetId: row.targetId,
    text: [strikeResultText(row.outcomes), ...(row.targetId === targets[0]?.id ? applied : [])].join("; "),
    tone: strikeTone(row.outcomes),
  }));
  return { attacks: records.length, strikeRecords: records, results: rows, gmLines };
}

/** #978: Thrash -- one Strike against each enemy in reach, limbs assigned by
 * planEachInReach, every Strike at the current MAP (which rises only after
 * all are made) with the ability's flat per-attack penalty on each. */
async function executeEachInReach(combat, combatant, item, descriptor, targets) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const { params } = descriptor;
  const plan = planEachInReach(combat, combatant, params, targets, gridDistanceFt, gridSize);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const penalty = explicitModifier(actionItemSlug(item), item.name, params.perAttackPenalty, "circumstance");
  const records = [];
  const results = [];
  for (const { target, slot } of plan) {
    if (target.isDefeated || combatant.isDefeated) continue;
    const outcome = (await rollAndApplyStrikeAtVariant(combat, combatant, target, slot.action.slug, mapIncrement, penalty ? { modifiers: [penalty] } : null)) ?? null;
    records.push({ slug: slot.action.slug, targetId: target.id, outcome });
    results.push({ targetId: target.id, text: `${slot.action.label}: ${strikeResultText([outcome])}`, tone: strikeTone([outcome]) });
  }
  return { attacks: records.length, strikeRecords: records, results, gmLines: [] };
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
        await target.actor.applyDamage({ damage: dealt, token: target.token, outcome: "success" });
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
    for (const creature of creaturesInEmanation(combat, combatant, params)) {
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

/** #978: a Strike followed by a self buff: a numeric bonus (a timed
 * FlatModifier effect on the NPC), a timed condition, or a restricted extra
 * action (Quickened for Strike/Stride only), which lasts for the rest of this
 * turn: `turnState.extraActions` is honored by buildCandidateList. */
async function executeStrikePlusSelfBuff(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement]);
  const text = [strikeResultText(outcomes)];
  const gmLines = [];
  const triggered = params.buffOn === "always" || (outcomes.length === 1 && isHitOutcome(outcomes[0]));
  if (triggered && !combatant.isDefeated) {
    const buff = params.buff;
    try {
      if (buff.kind === "extraAction") {
        text.push(await grantStrikeBuffExtraAction(combat, combatant, buff, { getAgentTurnState, setAgentTurnState })); // #3972: one extra action for any mix of sources
      } else if (buff.kind === "bonus") {
        await applyTimedPenalty(combatant, item, combatant, { selectors: buff.selectors, type: buff.type, value: buff.value, durationSeconds: 6 });
        text.push(`+${buff.value} ${buff.type} bonus to ${buff.selectors[0] === "ac" ? "AC" : "attack rolls"}`);
      } else if (buff.kind === "condition") {
        text.push(await applyNpcAbilityDegree(combat, combatant, item, combatant, { none: false, conditions: [{ slug: buff.slug, value: buff.value, durationSeconds: buff.durationSeconds }], immuneSeconds: null }));
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #978: ${item.name}'s buff failed:`, err?.message);
      gmLines.push(`${item.name}: the buff failed (${err?.message}) -- apply by hand`);
    }
  }
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: text.join("; "), tone: strikeTone(outcomes) }],
    gmLines,
  };
}

/**
 * #1047: Dimensional Ambush. Re-plans the destination, casts the innate
 * Translocate, displaces the token there and Strikes with the item's own
 * extra-dice toggle (`power-attack`, three DamageDice) switched on, always
 * off again in `finally`. The Strike counts as `mapCount` attacks. No
 * destination, a failed cast or a blocked move aborts before the Strike
 * (`{ aborted: true }`: nothing is spent).
 */
async function executeCastThenStrike(combat, combatant, item, descriptor, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const { params } = descriptor;
  const plan = planDimensionalAmbush(combat, combatant, item, descriptor, target);
  if (!plan) return { aborted: true, reason: "no destination" };
  const cast = await castInnateSpell({ combatant, spellSlug: params.spellSlug });
  if (!cast.cast) return { aborted: true, reason: `${params.spellSlug} could not be cast` };
  await emitOwnSpellCast(combatant); // #1699
  const token = combatant.token;
  try {
    await placeToken(token, { x: plan.cell.gx * gridSize, y: plan.cell.gy * gridSize }); // #3820
  } catch (err) {
    console.error(`${MODULE_ID} | #1047: ${combatant.name}'s teleport failed:`, err?.message);
    return { aborted: true, reason: "the destination is blocked" };
  }
  await releaseGrab(combat, combatant); // RAW: teleporting ends a grab the mover holds (#933)
  await releaseStolenItems(combatant.actor, token, { reason: "teleport", at: { x: plan.cell.gx * gridSize, y: plan.cell.gy * gridSize } }); // #1979
  const actor = combatant.actor;
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  let outcomes = [];
  try {
    await actor.toggleRollOption(plan.toggle.domain, plan.toggle.option, item.id, true);
    outcomes = await npcStrikeSeries(combat, combatant, target, plan.action.slug, [mapIncrement]);
  } finally {
    try {
      await actor.toggleRollOption(plan.toggle.domain, plan.toggle.option, item.id, false);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1047: could not clear the ${plan.toggle.option} toggle:`, err?.message);
    }
  }
  return {
    attacks: params.mapCount,
    strikeRecords: outcomes.map((outcome) => ({ slug: plan.action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: `teleports next to the target; ${strikeResultText(outcomes)}`, tone: strikeTone(outcomes) }],
    gmLines: [],
  };
}

/**
 * #1047: Drain Magic. Dispel Magic on the creature the jaws Strike hit (its
 * best spell effect); a counteract of rank R sets the caster's temporary HP
 * to max(current, multiplier x R) -- temp HP never stack. Not an attack.
 * Nothing to dispel or a failed cast aborts (`{ aborted: true }`).
 */
async function executeLastActionDispel(combat, combatant, item, descriptor, target) {
  const { params } = descriptor;
  const plan = planDispelCast(combat, combatant, target, params.spellSlug);
  if (!plan) return { aborted: true, reason: "nothing to dispel" };
  const cast = await castInnateSpell({ combatant, spellSlug: params.spellSlug, target });
  if (!cast.cast) return { aborted: true, reason: `${params.spellSlug} could not be cast` };
  await emitOwnSpellCast(combatant); // #1699
  const result = await dispelEffect({ chosen: plan.chosen, modifier: cast.attackMod, dc: plan.dc, spellRank: cast.rank });
  const label = plan.chosen.effect.name ?? "an effect";
  const parts = [dispelLine(item.name, label, plan.dc, result)];
  const gmLines = [];
  if (result.counteracted) {
    const gained = params.tempHpMultiplier * result.counteractedRank;
    const hp = combatant.actor?.system?.attributes?.hp;
    const current = Number(hp?.temp ?? 0) || 0;
    if (gained > current) {
      try {
        await combatant.actor.update({ "system.attributes.hp.temp": gained });
        parts.push(`gains ${gained} temporary HP`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1047: ${item.name}'s temp HP failed:`, err?.message);
        gmLines.push(`${item.name}: could not set ${gained} temporary HP -- apply by hand`);
      }
    } else {
      parts.push(`already has ${current} temporary HP (not lowered)`);
    }
  }
  return {
    attacks: 0,
    strikeRecords: [],
    results: [{ targetId: target.id, text: parts.join("; "), tone: result.counteracted ? "success" : "neutral" }],
    gmLines,
  };
}

/** #1672: Flay (Skitterstitch, Skinstitch). One Strike at the current MAP through
 * npcStrikeSeries. A hit (success or critical success) records `setMemory` for
 * Stitch Skin; if the Strike also dealt damage and the target still stands, a
 * persistent bleed is added.
 *
 * "Dealt damage" is the target's own HP+temp HP dropping across the Strike (the
 * Strike path applies damage through the system and reports nothing back), and
 * only counts when the Strike also rolled a total above 0 (seen through an
 * observing onDamage that returns false so the damage is still applied normally).
 * APPROXIMATION: when the target's HP is unreadable, a rolled total above 0 is
 * treated as damage dealt. The persistent bleed goes through the system's own
 * applyDamage with a persistent DamageRoll (the same path the critical deck uses,
 * #50), which creates the persistent-damage condition with its default flat DC 15. */
async function executeStrikeWithBleedOnDamage(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  let rolledTotal = 0;
  const extras = {
    onDamage: async (roll) => {
      rolledTotal += Number(roll?.total) || 0;
      return false; // observe only: the Strike applies its own damage
    },
  };
  const poolBefore = actorHpPool(target.actor);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement], extras);
  const poolAfter = actorHpPool(target.actor);
  const text = [strikeResultText(outcomes)];
  const gmLines = [];
  const hit = outcomes.length === 1 && isHitOutcome(outcomes[0]);
  if (hit) {
    try {
      await setAbilityMemory(combat, combatant.id, params.setMemory, "succeeded");
      const dealt = rolledTotal > 0 && (poolBefore == null || poolAfter == null ? true : poolAfter < poolBefore);
      if (!dealt) {
        text.push("no damage dealt: no bleed");
      } else if (!target.isDefeated) {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(params.bleed.formula.replace("[bleed]", "[persistent,bleed]"));
        await roll.evaluate();
        await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" });
        text.push(`${params.bleed.formula.replace("[bleed]", "")} persistent bleed`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1672: ${item.name}'s bleed failed:`, err?.message);
      gmLines.push(`${item.name}: the persistent bleed failed (${err?.message}) -- apply ${params.bleed.formula.replace("[bleed]", "")} persistent bleed by hand`);
    }
  }
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: text.join("; "), tone: strikeTone(outcomes) }],
    gmLines,
  };
}

/** #2379: what npc-strike-save-execute.mjs takes from this file (it imports nothing from the combat modules). */
async function npcFlyAfterStrike(combat, combatant, target, fraction) {
  const fly = moverSpeedsOf(combatant.actor).fly ?? 0;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor((fly * fraction) / gridDistanceFt);
  if (!(squares >= 1) || !target?.token) return null;
  const away = planPostureWalk(combat, combatant, "retreat", target, squares, { mode: "fly" });
  if (away.status !== "ok") return null;
  const walk = await walkNpcMoveSteps(combat, combatant, away.start, away.waypoint.steps, combat.scene?.grid?.size ?? 100, { suppressReactions: false });
  return walk.disrupted ? "Fly disrupted" : `Flies ${away.waypoint.steps.length * gridDistanceFt} ft`;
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

/** #2965: what controlled-creature.mjs takes from this file (module.mjs registers its hooks with it). */
export function controlledCore() {
  const stupefied = { conditions: [{ slug: "stupefied", value: 2, durationSeconds: 3600 }] }; // "Stupefied 2 for 1 hour"
  return {
    post: (html) => ChatMessage.create({ content: html }),
    rollSave: (_combat, thrall, controller, spec) => rollNpcAbilitySave(controller, thrall, null, { save: spec.save, dc: spec.dc, traits: spec.traits ?? [], rollOptions: [] }),
    applyStupefied: (combat, thrall, controller, record) => applyNpcAbilityDegree(combat, controller ?? thrall, { name: record?.label ?? record?.key ?? "Controlled" }, thrall, stupefied),
  };
}

/** #2758: the combat steps Hat Toss's executor takes (hat-toss.mjs imports no combat module). */
function hatCore() {
  return {
    getAgentTurnState, distanceFeet: (c, a, b) => pf2eDistanceFeet(a.token, b.token, c.scene?.grid?.size ?? 100, c.scene?.grid?.distance ?? 5), maneuverMapPenalty,
    withCoverBonus, Roll, degreeOfSuccess, naturalD20, isHitOutcome, strikeResultText, strikeTone, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, removeTrackedCondition,
  };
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

/** #979: the passive equipment riders of the attacker's own abilities
 * (Destructive Strike, Armor-Rending Strikes, Sunder Objects, Rust), run at
 * every module-owned Strike's post-hit seam. Never throws; reports land in
 * `report.equipment` when the caller passed a report object. */
async function runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, damageRoll, report, { shieldBlocked = false } = {}) {
  try {
    const lines = await applyPassiveEquipmentRiders(combat, combatant, target, outcome, {
      strike,
      damageRoll,
      // #1051: Rust's Shield Block break, and its unattended-item reach.
      shieldBlocked,
      reachSquares: strike ? actionReachSquares(strike, combat?.scene?.grid?.distance ?? 5) : MELEE_REACH_SQUARES,
      distanceSquares: chebyshevSquares,
      applyDefeat: seam.applyDefeatIfReducedToZero,
    });
    if (lines?.length && report) report.equipment = [...(report.equipment ?? []), ...lines];
  } catch (err) {
    console.error(`${MODULE_ID} | #979: passive equipment riders failed:`, err?.message);
  }
}

/**
 * #1047: Dispelling Strike (balor, leydroth, treerazer), a free action once
 * per round: when the creature hits with a Strike it casts its innate Dispel
 * Magic at the best dispellable effect on the creature struck. Run at every
 * module-owned Strike's post-hit seam. Only a hit casts; nothing dispellable
 * (or no innate Dispel Magic, or already used this round) casts nothing and
 * spends nothing -- the Strike is unchanged. The counteract roll is always
 * reported. Never throws; returns `{ line }` (also put in `report.dispel`
 * when the caller passed a report) or null. `deps` are test seams.
 */
export async function runDispellingStrikeRider(combat, combatant, target, outcome, report = null, deps = {}) {
  try {
    if (!isHitOutcome(outcome) || target?.isDefeated) return null;
    const actor = combatant?.actor;
    const rider = actorActionItems(actor)
      .map((item) => findSpellRider(item, cachedSpellRiderTable()))
      .find((found) => found?.shape === "dispelRider");
    if (!rider) return null;
    if (rider.params.oncePerRound && actor.getFlag?.(MODULE_ID, "dispelStrikeRound") === combat?.round) return null;
    const plan = planDispelCast(combat, combatant, target, rider.params.spellSlug);
    if (!plan) return null;
    const cast = await castInnateSpell({ combatant, spellSlug: rider.params.spellSlug, target });
    if (!cast.cast) return null;
    await emitOwnSpellCast(combatant); // #1699
    if (rider.params.oncePerRound) await actor.setFlag?.(MODULE_ID, "dispelStrikeRound", combat?.round);
    const result = await dispelEffect(
      { chosen: plan.chosen, modifier: cast.attackMod, dc: plan.dc, spellRank: cast.rank },
      { rollCounteract: deps.rollCounteract, deleteEffect: deps.deleteEffect, rng: deps.rng },
    );
    const line = dispelLine(`${combatant.name}'s Dispelling Strike`, plan.chosen.effect.name ?? "an effect", plan.dc, result);
    if (report) report.dispel = line;
    try {
      await ChatMessage.create({ content: `<p>${escHtml(line)}</p>` });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1047: posting the Dispelling Strike line failed:`, err?.message);
    }
    return { line };
  } catch (err) {
    console.error(`${MODULE_ID} | #1047: Dispelling Strike failed:`, err?.message ?? err);
    return null;
  }
}

/** Rolls one strike at a specific MAP `variantIndex` against `target` and
 * applies damage on a hit — the same dialog-suppression/roll/damage/
 * applyDamage sequence rollAndApplyStrike already uses, generalized to a
 * caller-chosen variant instead of always variants[0].
 * #931: `extras` (reaction Strikes only) adds roll options / modifiers to
 * the attack roll (Twisting Tail's -2) and `extras.report.pushed` reports a
 * successful push rider (Wing Rebuff's disruption). */
function rollAndApplyStrikeAtVariant(...args) { return withModuleRoll(() => rollAndApplyStrikeAtVariantMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function rollAndApplyStrikeAtVariantMarked(
  combat,
  combatant,
  target,
  actionSlug,
  variantIndex,
  extras = null,
) {
  // #1402: a caller that already chose the exact Strike (Vengeful Throw's thrown
  // Spear, which shares its slug with the melee Spear) passes it in `extras.strikeAction`.
  const strike =
    extras?.strikeAction ??
    (combatant.actor?.system?.actions ?? []).find(
      (a) =>
        strikeUsable(a) &&
        (a.item?.slug ?? a.slug ?? a.label) === actionSlug,
    );
  if (!strike) return null;
  // #1083: see rollAndApplyStrike -- record only an attack that proceeds.
  if (readForces(combat)) await recordAttack(combat, combatant, target);
  // #1424: see rollAndApplyStrike -- the concealed/hidden flat check.
  if (await lightFlatCheckMisses(combat, combatant, target, { ignoreConcealment: extras?.ignoreConcealment === true })) return "failure"; // #1879

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    // #1046: the toggle spans the attack AND damage rolls (Nothing Personal's is a damage-domain toggle).
    const toggled = await withMarkedToggle(combat, combatant, target, "strike", () => withZoneTargetToggle(combat, combatant, target, () => withCoverBonus(combat, combatant, target, async () => {
      const targetRef = { document: target.token };
      const variant =
        strike.variants[Math.min(variantIndex, strike.variants.length - 1)];
      const offGuardBefore = hasOffGuard(target.actor); // #1699: read before the roll and its riders
      await variant.roll({
        target: targetRef,
        createMessage: true,
        ...(extras?.rollOptions?.length ? { options: [...extras.rollOptions] } : {}),
        ...(await preAttackAssist(combat, combatant, target, withControlExtras(combat, combatant, target, extras))), // #2288, #2340: extras.modifiers plus Fake Out's
      });
      // #976: see rollAndApplyStrike -- capture the attack message before
      // any rider can post a newer one.
      const attackMessage = game.messages.contents.at(-1);
      noteStrikeOffGuard(combatant.id, target.id, offGuardBefore || attackSawOffGuard(attackMessage)); // #1701
      // #933: Wide Swing compares this one roll to other targets' ACs.
      if (extras?.report) extras.report.attackRoll = attackMessage?.rolls?.[0] ?? null;
      // #931: see rollAndApplyStrike -- an AC-bonus reaction may turn the hit
      // into a miss first.
      const acOutcome = await applyTargetedByAttackReactions(
        combat,
        combatant,
        target,
        attackMessage,
        attackMessage?.flags?.pf2e?.context?.outcome ?? null,
      );
      // #961: attack-triggered counter-Strikes (Tail Lash, Avenging Bite, ...)
      // -- a retroactive penalty may likewise turn the hit into a miss.
      const reactedOutcome = await applyAllyAssistReactions(combat, combatant, target, attackMessage, await applyOtherTriggeredReactions(combat, combatant, target, attackMessage, acOutcome), strike); // #2288
      // #1876: Final Shot -- "If you roll a success, the attack is instead a critical success."
      const outcome = extras?.upgradeSuccessToCrit && reactedOutcome === "success" ? "criticalSuccess" : reactedOutcome;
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
          if (extras?.report) extras.report.pushed = true;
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
        // #972: a charge's "the Strike's damage increases to ..." replaces
        // the Strike's own damage roll (rolled once, here, never both).
        let dealtRoll = null;
        let shieldBlocked = false; // #1051: Rust breaks a metal shield that blocked
        const damageRoll = extras?.damageOverride
          ? ((await rollStrikeDamageOverride(strike, extras.damageOverride, outcome, combatant, target)) ??
            (await rollStrikeDamage(strike, { target: targetRef, outcome, createMessage: true })))
          : await rollStrikeDamage(strike, {
              target: targetRef,
              outcome,
              createMessage: true,
            });
        if (damageRoll) {
          // #61: see rollAndApplyStrike's identical comment -- only
          // "triple damage" needs an extra 1.5x on top of the crit
          // doubling strike.critical() already applied (#1284); "double damage"
          // already matches that doubling exactly.
          // #1289: the 1.5x is applied via the roll alter() returns (finalRoll below).
          // #1289: alter() returns a NEW roll (the original is untouched), so
          // the scaled roll is what Shield Block and applyDamage must see.
          const finalRoll = damageMultiplier === 3 ? await damageRoll.alter(1.5, 0) : damageRoll;
          // #979: an ability that sends the damage to the target's armor
          // (Armor-Rending Bite) handles it itself -- never both.
          dealtRoll = finalRoll;
          const redirected = await runOnDamageRedirect(extras, finalRoll, outcome);
          if (!redirected) {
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
              await seam.applyDefeatIfReducedToZero(target);
              await finishDamageBy(combat, tracked, outcome); // #1699
            });
          }
          // See rollAndApplyStrike's identical comment -- the crit-spec
          // Note (#36) only ever lands on this damage message, not the
          // attack-roll one `outcome` came from.
          await postCriticalSpecializationReminder(combatant, outcome);
        }
        // #1047: Dispelling Strike (balor, leydroth, treerazer).
        await runDispellingStrikeRider(combat, combatant, target, outcome, extras?.report);
        // #979: passive equipment riders (Destructive Strike, ...).
        await runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, dealtRoll, extras?.report, { shieldBlocked });
      }
      return outcome;
    })));
    if (extras && toggled.riders.length) extras.riders = [...(extras.riders ?? []), ...toggled.riders];
    return toggled.result;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Executes a multi-strike bundle (Draconic Frenzy-shaped) as a sequence of
 * individual Strikes against `target`, all reusing
 * `rollAndApplyStrikeAtVariant` — the same per-strike execution primitive a
 * plain strike candidate uses. `variantIndex` increments once per strike
 * ACROSS THE WHOLE BUNDLE (not reset between the bundle's own named
 * strikes), starting from `baseVariantIndex` (the turn's current
 * `mapIncrement`) — matching PF2E's own MAP rule that the penalty escalates
 * per attack this turn regardless of whether those attacks come from
 * separate actions or a single multi-strike ability. Returns the ordered
 * list of `{actionSlug, outcome}` results.
 */
async function castMultiStrikeBundleAndApply(
  combat,
  combatant,
  target,
  strikes,
  baseVariantIndex,
) {
  const results = [];
  let variantIndex = baseVariantIndex;
  for (const { actionSlug, count } of strikes) {
    for (let i = 0; i < count; i++) {
      const outcome = await rollAndApplyStrikeAtVariant(
        combat,
        combatant,
        target,
        actionSlug,
        variantIndex,
      );
      results.push({ actionSlug, outcome });
      variantIndex += 1;
    }
  }
  return results;
}

/**
 * Applies a basic-save spell's damage roll, scaled by the target's own
 * save outcome -- #81/#83: `spell.rollDamage()` never scales by outcome
 * internally (confirmed against the real PF2e system source), so every
 * basic-save call site needs to do this explicitly. Originally inlined
 * separately in `castSpellAndApplySave`/`castAreaSpellAndApplySaves`
 * (#81/#82) and then duplicated -- buggily, without the scaling -- into
 * three more call sites; #83 centralizes the correct version here so
 * there's exactly one place this branching lives. Zero damage on a
 * criticalSuccess (skipped entirely, no `applyDamage` call at all); half
 * (`.alter(0.5, 0)`) on success; unscaled on failure; double
 * (`.alter(2, 0)`) on criticalFailure.
 */
export async function applyBasicSaveDamage(damageRoll, outcome, target, attacker = null, { bypass = null, skipIWR = false, rollOptions = null, iwrBypass = null } = {}) {
  if (!damageRoll || outcome === "criticalSuccess") return;
  const scaled =
    outcome === "success"
      ? await damageRoll.alter(0.5, 0)
      : outcome === "criticalFailure"
        ? await damageRoll.alter(2, 0)
        : damageRoll; // failure: full damage, unscaled
  carryBypass(scaled, bypass); // #1871: alter() returns a new roll with fresh options
  // #1699: with an attacker in scope the source is noted before the damage and its own-event triggers follow.
  const tracked = beginDamageBy(attacker, target, scaled, "save");
  await withOwnDamage(tracked, async () => { // a throw drops the damage-source note
    await applyTrackedDamage(tracked, () => damageActorOf(target).applyDamage({
      damage: scaled,
      token: target.token,
      outcome,
      ...(skipIWR ? { skipIWR: true } : {}), // #2981: the Pleroma's sphere damages "regardless of its normal immunities"
      ...(iwrBypass ? { pf2edcIwr: iwrBypass } : {}), // #3329: the one-shot immunity-only key the applyDamage wrapper consumes (reaction-intercept.mjs)
      ...(rollOptions ? { rollOptions: new Set(rollOptions) } : {}), // #3248: e.g. ["area-damage"] so an area-damage weakness applies; #3249: pf2e wants a Set (it calls .has at 0 HP)
    }));
    await seam.applyDefeatIfReducedToZero(target);
    if (attacker) await finishDamageBy(null, tracked, outcome);
  });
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
          await target.actor.applyDamage({ damage: finalRoll, token: target.token, outcome });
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

/** #2163: the deps bag chaotic-spell.mjs runs on (it never imports this file). */
export const CHAOTIC_CORE = Object.freeze({ rollD6: rollChaoticD6, applyDegree: applyNpcAbilityDegree, createSpeedEffect: createChaoticSpeedEffect, applyPersistent: applyChaoticPersistent, castRank, gmCard: whisperGmContent });

/**
 * #1389: the half of `castSpellAndApplySave` that follows `entry.cast`: the
 * target's own save against the spell's DC (with the interception and save
 * reactions), the outcome-scaled damage, the spellshape rider and a
 * redirected spell. Spellstrike calls it after its own single cast. The
 * caller owns the dialog suppression. Returns the save's outcome.
 */
export function applySaveSpellOutcome(...args) { return withModuleRoll(() => applySaveSpellOutcomeMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function applySaveSpellOutcomeMarked(combatant, target, spell, entry, save, castOptions = null) {
  const targetRef = { document: target.token };
  const dc = entry.statistic?.dc?.value ?? 10;
  const intercepted = await interceptSpellCasting(combatant.combat, combatant, [target], spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
  const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted });
  playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
  let damageRoll = await spell.rollDamage?.({
    target: targetRef,
    outcome,
    createMessage: true,
  });
  damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
  await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { bypass: castOptions?.bypass ?? null, rollOptions: areaDamageOptionsFor({ item: spell }) }); // #1871, #3385
  await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "save" }); // #1120
  await applyRedirectedSpell(combatant, intercepted, spell, save, dc); // #1021
  return outcome;
}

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
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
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
async function castAreaSpellAndApplySavesMarked(
  combatant,
  targets,
  spellId,
  entryId,
  save,
  areaCtx,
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
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    await placeSpellRegion(combatant.combat?.scene, combatant, spell, areaCtx); // #2115
    const dc = entry.statistic?.dc?.value ?? 10;
    const intercepted = await interceptSpellCasting(combatant.combat, combatant, targets, spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const targetRef = { document: target.token };
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      let damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
      damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
      await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "save" }); // #1120
      outcomes.push({ targetId: target.id, outcome });
    }
    await applyRedirectedSpell(combatant, intercepted, spell, save, dc); // #1021
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Casts a #140-scoped tier-scaling area spell at the cost tier matching
 * `cost`, then rolls each target's own save and applies outcome-scaled
 * damage from *that tier's* formula — never `spell.rollDamage()`, since
 * confirmed live it has no notion of action-count tiers at all (it only
 * ever reads spell rank/heightening, always producing the spell's base/
 * minimum-tier damage regardless of how many actions were spent). Instead
 * constructs a real `DamageRoll` directly from the tier's own damage
 * instances, joined with commas (`"(NdM)[type1],(PdQ)[type2]"`) — confirmed
 * live this is the correct multi-instance syntax: a `+`-joined formula
 * silently collapses every instance into one combined "untyped" total,
 * losing per-type resistance/weakness handling entirely, while comma-
 * joining keeps each instance independently typed and IWR-correct. Scaled
 * with the roll's own `.alter(mult, 0)` for basic-save halving/doubling,
 * the same technique #123/#127 already use.
 */
export function castTierScalingAreaSpellAndApplySaves(...args) { return withModuleRoll(() => castTierScalingAreaSpellAndApplySavesMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      if (outcome !== "criticalSuccess") {
        const roll = await rollForActor(combatant.actor, new DamageRollClass(formula)); // #2863
        const scaled =
          outcome === "success"
            ? await roll.alter(0.5, 0)
            : outcome === "criticalFailure"
              ? await roll.alter(2, 0)
              : roll;
        await target.actor.applyDamage({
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

/**
 * #1389: the half of `castAttackSpellAndApplyRoll` that follows the attack
 * roll: the critical card, then the spell's damage on a hit (doubled on a
 * critical hit) and the spellshape rider. `outcome` is the spell attack's
 * degree -- for a Spellstrike, the Strike's own. `natural` is the attack's
 * natural d20 (null: no critical card can draw). The caller owns the dialog
 * suppression.
 */
export async function applyAttackSpellOutcome(combatant, target, spell, outcome, castOptions = null, { natural = null } = {}) {
  const targetRef = { document: target.token };
  // #976: a card only draws on a natural 20 crit / natural 1 fumble
  // (criticalCardKindFor). A 10+-margin crit still gets PF2e's own
  // baseline doubling below via `damageMultiplier = 1` (the #79
  // Math.max floor), just no card.
  const cardKind = criticalCardKindFor(
    outcome,
    natural,
  );
  // #1294: immune to critical hits -- no card, and no crit doubling either
  // (spell.rollDamage() never pre-doubles), so a crit deals normal damage.
  const critImmune = immuneToCriticalHits(target.actor);
  let damageMultiplier = outcome === "criticalSuccess" && !critImmune ? 1 : null;
  if (cardKind === "hit" && !critImmune) {
    // Takes the first system.damage entry's own type as "the" spell's
    // damage type for a conditional card's (Corrosive/Combustion) own
    // acid/fire check -- correct for the common single-damage-instance
    // attack spell this module casts. A spell with multiple differently
    // -typed damage instances would have this pick by object key order
    // rather than by whichever instance the card actually means; no
    // spell this module casts does that today, so not worth a real
    // "which instance is primary" resolution rule until one does (#75
    // review).
    const damageType = Object.values(spell.system.damage ?? {})[0]?.type;
    damageMultiplier = await drawHitCardMultiplier("Bomb or Spell", {
      combatant,
      target,
      damageType,
    });
  } else if (cardKind === "fumble") {
    await drawAndApplyCriticalCard("fumble", "Spell", { combatant, target });
  }
  if (outcome === "success" || outcome === "criticalSuccess") {
    let damageRoll = await spell.rollDamage?.({
      target: targetRef,
      outcome,
      createMessage: true,
    });
    damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
    if (damageRoll) {
      // #75/#79: unlike strike.damage() (#61), spell.rollDamage() does NOT
      // pre-double on a crit -- confirmed against the real PF2e system
      // source -- so this resolves an *effective* multiplier before
      // altering the roll rather than trusting rollDamage() to have
      // scaled anything itself. `damageMultiplier` stays `null` unless a
      // crit occurred (1 for any crit, or the drawn card's own value),
      // so this check alone proves a plain "success" is never altered --
      // no need to re-check `outcome` here too. A drawn card's own
      // multiplier (2 or 3) already represents the FULL intended scaling
      // for that crit (per #75) and is used as-is; `Math.max(..., 2)`
      // applies PF2e's own baseline automatic crit-doubling (2x) as a
      // floor for a crit with no card, or a card with no multiplier text
      // -- this floor is the #79 fix.
      // #1289: alter() returns a NEW roll; apply that one.
      const finalRoll = damageMultiplier != null ? await damageRoll.alter(Math.max(damageMultiplier, 2), 0) : damageRoll;
      carryBypass(finalRoll, castOptions?.bypass); // #1871: alter() returns a new roll with fresh options
      await target.actor.applyDamage({
        damage: finalRoll,
        token: target.token,
        outcome,
      });
      await applyDefeatIfReducedToZero(target);
      await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "attack", damageMultiplier }); // #1120
    }
  }
}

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
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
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

/**
 * Casts `spellId` (from spellcasting entry `entryId`) at `target`, rolls its
 * own save, and applies whichever conditions `conditionsByOutcome` maps to
 * the outcome that actually occurred — `getPendingAgentTurn` already parsed
 * this once per spell via `parseConditionsByOutcome`, so this never touches
 * the spell's description text itself. An outcome absent from the map
 * (parsed with nothing tagged for that tier) applies nothing — a safe
 * no-op, not a missed error. No damage-dialog suppression needed: #121's
 * spells carry no damage component by definition.
 */
async function castDebuffSpellAndApplyCondition(
  combatant,
  target,
  spellId,
  entryId,
  save,
  conditionsByOutcome,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;
  const routed = await castDebuffViaDegreeRow(SPELL_DEGREE_CORE, combatant, target, spellId, entryId, { save }); // #3900: a spell with a reviewed row casts through it
  if (routed.handled) return routed.outcome;

  const saveStat = target.actor?.saves?.[save];
  if (!saveStat) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
  });
  try {
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell });
    const conditions = conditionsByOutcome?.[outcome] ?? [];
    for (const { slug, value } of conditions) {
      // #960: a harmful condition on an agent-controlled target may be negated
      // (Slough Skin); the reaction collector ignores anything harmless.
      if (isHarmfulCondition(slug) && combatant.combat && combatant.id !== target.id) {
        const options = collectConditionReactionOptions(combatant.combat, target, slug);
        if (options.length) {
          const ran = await resolveReactions(
            combatant.combat,
            { trigger: "conditionIncoming", subject: target, options },
            (chosen, decision) => executeConditionReaction(combatant.combat, chosen, decision),
          );
          if (ran.some((r) => r.result?.negated)) continue;
        }
      }
      enterModuleCondition();
      try {
        await target.actor.increaseCondition(
          slug,
          value != null ? { value } : undefined,
        );
      } finally {
        leaveModuleCondition();
      }
    }
    return outcome;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
    });
  }
}

/**
 * Casts a chain spell at `orderedTargets[0]` (the primary target), then
 * rolls each target's own save and applies outcome-scaled damage in chain
 * order, stopping early the moment a target critically succeeds — matching
 * Chain Lightning's own rule ("the chain ends if any one of the targets
 * critically succeeds"). Deliberately does *not* implement "roll the
 * damage only once, and apply it to each target" from the spell's rules
 * text: confirmed live that reconstructing a shared already-rolled total as
 * a fresh per-target `DamageRoll` for independent outcome scaling silently
 * drops IWR handling (a resistant target took full, un-reduced damage) —
 * so each target's damage is rolled independently via `spell.rollDamage()`,
 * the same already-proven per-target mechanism #119's
 * `castAreaSpellAndApplySaves` uses. A small, disclosed deviation from
 * strict rules text in favor of correctness.
 */
export async function castChainSpellAndApplySaves(
  combatant,
  orderedTargets,
  spellId,
  entryId,
  save,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell || !orderedTargets.length) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    const primaryRef = { document: orderedTargets[0].token };
    await castSpellEntry(combatant, entry, spell, { target: primaryRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    for (const target of orderedTargets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const targetRef = { document: target.token };
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell });
      const damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
      outcomes.push({ targetId: target.id, outcome });
      if (outcome === "criticalSuccess") break;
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
 * Casts a #132-scoped heal spell at `target` and restores HP — no save
 * roll at all (confirmed live the living/healing branch of a dual-nature
 * spell like Heal doesn't call for one, only its undead/damage branch
 * does) and no outcome-based scaling (the full rolled amount always
 * applies). Confirmed live that `spell.rollDamage()`'s result for a
 * healing-trait spell carries ambiguous `kinds: ["damage", "healing"]` that
 * `applyDamage` doesn't resolve into an actual HP change on its own — but
 * passing the *negated* rolled total as a plain number does: `applyDamage`
 * routes any negative `finalDamage` through its own `"healing-received"`
 * path, confirmed live this restores HP correctly (clamped at the actor's
 * own max, matching how any other HP update works) without needing to
 * disambiguate the roll's kind at all.
 */
function castHealSpellAndApply(...args) { return withModuleRoll(() => castHealSpellAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function castHealSpellAndApplyMarked(combatant, target, spellId, entryId) {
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
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell }));
      if (healRoll.total > 0) playHealSound(); // #2120
    }
    return healRoll?.total ?? null;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Casts a #170-scoped buff spell at `target` and applies its linked Spell
 * Effect item — confirmed live `entry.cast()` alone creates no item on the
 * target at all (same "cast() only announces" pattern #132's own healRoll
 * and #121's condition application already need a separate step for);
 * `fromUuid(effectUuid)` fetches the real compendium effect
 * (`parseSpellEffectUuid`'s own result) and
 * `target.actor.createEmbeddedDocuments` is what actually grants it —
 * confirmed live directly against Mountain Resilience that this correctly
 * derives the effect's own rule elements (its resistance showed up in the
 * target's `system.attributes.resistances` immediately, no extra step
 * needed). Returns the applied effect's name, or `null` if the spell has
 * no ready action, no parseable effect UUID, or the UUID doesn't resolve.
 */
async function castBuffSpellAndApply(combatant, target, spellId, entryId) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell) return null;

  const effectUuid = parseSpellEffectUuid(
    spell.system.description?.value ?? "",
  );
  if (!effectUuid) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
  });
  try {
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const effectDoc = await fromUuid(effectUuid);
    if (!effectDoc) return null;
    await createCopiesOnEachSegment(target, effectDoc.toObject()); // #3489: every segment of a troop ally
    return effectDoc.name;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
    });
  }
}

/**
 * The single-target healing-direction execution for a #174-scoped
 * dual-nature spell (`castDualHeal`) — structurally identical to #132's
 * `castHealSpellAndApply` (same manual roll-total-negation technique;
 * confirmed live directly for #174 that BOTH opposite-polarity healing
 * cases, Harm-heals-undead and Heal-heals-living, hit the exact same
 * ambiguous-`kinds` no-op the standard roll-object `applyDamage` path
 * always produces for a healing-direction roll, spell-trait-agnostic — not
 * kept as a single shared helper with #132's version only because that
 * function is already shipped and tested on its own narrower contract;
 * this one adds the tier's own flat `bonus` (#174's 2-action "+8" clause,
 * confirmed live only ever attached to a single-target healing tier, never
 * the area tier) before negating.
 */
function castDualHealAndApply(...args) { return withModuleRoll(() => castDualHealAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function castDualHealAndApplyMarked(
  combatant,
  target,
  spellId,
  entryId,
  bonus,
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
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total + bonus, token: target.token, item: spell }));
      if (healRoll.total + bonus > 0) playHealSound(); // #2120
    }
    return healRoll?.total != null ? healRoll.total + bonus : null;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * The 3-action area-tier execution for a #174-scoped dual-nature spell
 * (`castDualArea`) — casts once (no single target, matching #119/#140's
 * area-cast convention), then applies BOTH effects within the same cast:
 * `harmTargets` roll their own basic Fortitude save and take
 * outcome-scaled damage via the standard roll-object `applyDamage` path
 * (confirmed live this works correctly for the damage direction
 * regardless of which spell/target-type combination produces it, and
 * `spell.rollDamage({target,outcome,...})` already applies basic-save
 * halving/doubling internally — no manual `.alter()` needed, unlike #140's
 * spells, since Harm/Heal's damage magnitude never varies by tier at all);
 * `healTargets` get no save at all (confirmed live from the spell's own
 * text - "restore that amount of Hit Points", no outcome dependency) and
 * use #132's manual negation technique, with no bonus (the tier's own
 * "+8" clause is confirmed live to never attach to the area tier).
 */
export function castDualAreaAndApply(...args) { return withModuleRoll(() => castDualAreaAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function castDualAreaAndApplyMarked(
  combatant,
  harmTargets,
  healTargets,
  spellId,
  entryId,
  save,
  areaCtx,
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
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    for (const target of harmTargets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const targetRef = { document: target.token };
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      const damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
      outcomes.push({ targetId: target.id, effect: "harm", outcome });
    }
    for (const target of healTargets) {
      const targetRef = { document: target.token };
      const healRoll = await spell.rollDamage?.({
        target: targetRef,
        createMessage: true,
      });
      if (healRoll?.total != null) {
        await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell }));
      }
      outcomes.push({
        targetId: target.id,
        effect: "heal",
        healed: healRoll?.total ?? null,
      });
    }
    if (outcomes.some((o) => o.healed > 0)) playHealSound(); // #2120: once per area heal
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Executes a #175-scoped target-count-scaling spell (`castTargetCount`,
 * Rebuke Death-shaped) against `targets` (already pre-selected — up to N
 * neediest-first, per live discussion) — one cast announcement (matching
 * #127's chain-spell convention: `entry.cast()` once, referencing the
 * first target, since this is mechanically ONE casting action reaching
 * multiple creatures, not N separate casts), then each target's own
 * effect resolved independently (a fresh roll per target, not one shared
 * roll reused across all of them, avoiding both the IWR-breaking bug
 * #127's own doc comment already flags for a shared-roll approach *and* a
 * more basic correctness bug: each target should get its own random
 * result, not everyone taking an identical amount). Branches on whether
 * `save` is present: Rebuke Death itself has no save at all (confirmed
 * live — pure healing, `defense: null`) and always takes the heal branch,
 * using the manual negate-and-pass-a-number technique (confirmed live
 * essential here too — `applyDamage(rollObject)` damaged the target
 * instead of healing it, despite the roll's own `kinds` being an
 * *unambiguous* `["healing"]`, refining #132's original theory: the
 * roll-object path is never correct for healing, regardless of what its
 * `kinds` say). The save branch exists for a hypothetical non-healing
 * target-count spell (no real example exists today, but the scope filter
 * doesn't assume healing), mirroring #118/#127's standard save-and-apply
 * pattern, already IWR-correct via the real `DamageRoll` object.
 */
export function castTargetCountSpellAndApply(...args) { return withModuleRoll(() => castTargetCountSpellAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function castTargetCountSpellAndApplyMarked(
  combatant,
  targets,
  spellId,
  entryId,
  save,
) {
  const entry = combatant.actor?.spellcasting?.contents?.find(
    (e) => e.id === entryId,
  );
  const spell = entry?.spells?.contents?.find((s) => s.id === spellId);
  if (!entry || !spell || !targets.length) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    const primaryRef = { document: targets[0].token };
    await castSpellEntry(combatant, entry, spell, { target: primaryRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    for (const target of targets) {
      const targetRef = { document: target.token };
      if (save) {
        const saveStat = target.actor?.saves?.[save];
        if (!saveStat) continue;
        const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell });
        playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
        const damageRoll = await spell.rollDamage?.({
          target: targetRef,
          outcome,
          createMessage: true,
        });
        await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
        outcomes.push({ targetId: target.id, outcome });
      } else {
        const healRoll = await spell.rollDamage?.({
          target: targetRef,
          createMessage: true,
        });
        if (healRoll?.total != null) {
          await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell }));
        }
        outcomes.push({ targetId: target.id, healed: healRoll?.total ?? null });
      }
    }
    if (outcomes.some((o) => o.healed > 0)) playHealSound(); // #2120: once per area heal
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * Executes a #176-scoped auto-hit-at-max-tier area spell at the cost tier
 * matching `cost` — save-scaled damage for an ordinary tier (manually
 * constructing a `DamageRoll` per target and `.alter()`-scaling it by
 * outcome, exactly #140's established pattern, since `spell.rollDamage()`
 * doesn't scale by action-count tier here either), or, when the resolved
 * tier is flagged `noSave`, a flat unconditional `DamageRoll` built from a
 * plain numeric formula (`"(20)[force]"` — confirmed live in #140's own
 * research this is the correct single-instance IWR-respecting shape for a
 * fixed, non-dice amount) applied to every target with no save roll at
 * all, matching Force Rain's own "don't attempt a saving throw" text.
 */
export function castAutoHitAreaSpellAndApplyDamage(...args) { return withModuleRoll(() => castAutoHitAreaSpellAndApplyDamageMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
      for (const target of targets) {
        const roll = await rollForActor(combatant.actor, new DamageRollClass(
          `(${tier.flatDamage})[${tier.damageType}]`,
        )); // #2863
        await target.actor.applyDamage({ damage: roll, token: target.token });
        await applyDefeatIfReducedToZero(target);
        outcomes.push({ targetId: target.id, total: roll.total });
      }
    } else {
      const dc = entry.statistic?.dc?.value ?? 10;
      const formula = tier.damage
        .map((d) => `(${d.formula})[${d.type}]`)
        .join(",");
      const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    for (const target of targets) {
        const saveStat = target.actor?.saves?.[save];
        if (!saveStat) continue;
        const targetRef = { document: target.token };
        const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, area });
        playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
        if (outcome !== "criticalSuccess") {
          const roll = await rollForActor(combatant.actor, new DamageRollClass(formula)); // #2863
          const scaled =
            outcome === "success"
              ? await roll.alter(0.5, 0)
              : outcome === "criticalFailure"
                ? await roll.alter(2, 0)
                : roll;
          await target.actor.applyDamage({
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
    const area = saveAreaFor(combat, combatant, "cone", areaCtx);
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combat, combatant, target, save, dc, {
        traits: item.system?.traits?.value,
        area,
      });
      if (outcome !== "criticalSuccess") {
        const roll = new DamageRollClass(breathDamageRollFormula(damage, damageFormula, damageType));
        await roll.evaluate();
        const scaled =
          outcome === "success"
            ? await roll.alter(0.5, 0)
            : outcome === "criticalFailure"
              ? await roll.alter(2, 0)
              : roll;
        await target.actor.applyDamage({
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

/**
 * #1972: Cloud of Giggles' injected machinery: the module's own Will save, and Off-Guard through the module's own
 * condition path with an expiry on the DRAGON's clock ("until the end of the dragon's next turn"; the usual
 * `scheduleConditionRemoval` keys expiry to the victim's own turn). A creature that giggles again replaces its
 * earlier Cloud entry, so the old expiry (which falls due at this very turn change) cannot strip the new Off-Guard.
 */
function giggleDeps() {
  return {
    rollWill: (combat, dragon, victim, dc) => rollSaveWithReactions(combat, dragon, victim, "will", dc, {}),
    endOfNextTurn: endOfTargetsNextTurn,
    applyOffGuard: async (combat, dragon, victim, { until }) => {
      const applied = await applyConditionWithReactions(combat, victim, { slug: "off-guard", value: null }, { source: dragon });
      if (applied === "negated") return false;
      const current = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
      const own = (e) => e?.targetId === victim.id && e?.conditionSlug === "off-guard" && e?.source === "Cloud of Giggles";
      // Off-Guard that is already there from another source, with no Cloud entry of ours: not ours to track.
      if (!applied && !current.some(own)) return false;
      await combat.setFlag(MODULE_ID, "npcAbilityExpiry", [
        ...current.filter((e) => !own(e)),
        { targetId: victim.id, conditionSlug: "off-guard", expiry: { untilRoundTurn: until }, expiresAtWorldTime: null, source: "Cloud of Giggles" },
      ]);
      return true;
    },
  };
}

/**
 * #1972: the end of `combatant`'s turn -- module.mjs's `pf2e.endTurn` hook (active GM only). A dragon in
 * Cloud of Giggles makes every creature sharing its space save or giggle. Never throws.
 */
export async function runGigglesAtEndOfTurn(combatant, combat = combatant?.combat) {
  if (!combatant?.actor || !combat) return;
  try {
    await runGiggles(combat, combatant, giggleDeps());
  } catch (err) {
    console.error(`${MODULE_ID} | #1972: the end-of-turn giggles failed:`, err?.message ?? err);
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

/** #987: the injected collaborators of save-outcome-hooks.mjs. */
function saveOutcomeDeps() {
  const rollSave = (c, { save, dc }) =>
    rollNpcAbilitySave(c, c, null, { save, dc, traits: [], rollOptions: [] });
  return {
    isAgentControlled: (c) => c.getFlag?.(MODULE_ID, "agentControlled") === true,
    initTurnState: initAgentTurnState,
    setTurnState: setAgentTurnState,
    announce: (html) => ChatMessage.create({ content: html }),
    whisper: whisperGmContent,
    // #1095: GM-confirmed player suffocation saves (world setting, default on).
    suffocationConfirm: () => game.settings.get(MODULE_ID, "suffocationConfirm") !== false,
    whisperCard: (html, card) =>
      ChatMessage.create({
        content: html,
        whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
        flags: { [MODULE_ID]: { suffocationCard: card } },
      }),
    findCombatant: (card) => game.combats?.get?.(card.combatId)?.combatants?.find?.((x) => combatantTokenIds(x).includes(card.tokenId) || x.actor?.id === card.actorId) ?? null,
    resolveSuffocationRoll,
    resolveCard: async (message, text) => {
      await message.setFlag(MODULE_ID, "suffocationCard", { ...message.getFlag(MODULE_ID, "suffocationCard"), resolved: true });
      await message.update({ content: `<p>${text}.</p>` });
    },
    // #1094: human-driven turn enforcement through the action tracker.
    trackerActive: () => game.modules?.get(TRACKER_ID)?.active === true,
    trackerVersion: () => game.modules?.get(TRACKER_ID)?.version ?? "unknown",
    appendWastedActions: (c, args) =>
      appendWastedActions(c, args, {
        isGM: game.users?.activeGM?.isSelf === true,
        warn: (m) => console.warn(`${MODULE_ID} | #1094: ${m}`),
      }),
    playerOwnersOf: (actor) => (game.users?.filter?.((u) => !u.isGM && actor.testUserPermission?.(u, "OWNER")) ?? []).map((u) => u.id),
    whisperUsers: (ids, html) => ChatMessage.create({ content: html, whisper: ids }),
    warn: (m) => {
      console.warn(`${MODULE_ID} | #1094: ${m}`);
      ui.notifications?.warn?.(m);
    },
    attackedOrCast: attackedOrCastThisTurn,
    startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null),
    rollSave,
    applyDamage: async (c, formula) => {
      const roll = new Roll(formula);
      await roll.evaluate();
      await c.actor.applyDamage({ damage: roll.total, token: c.token });
      await applyDefeatIfReducedToZero(c);
    },
    kill: (c) => killCombatant(c),
  };
}

/** #1096: module.mjs's createChatMessage hook -- a PF2e counteract check aimed
 * at a cursed creature removes the curse when it beats it (active GM only). */
export async function runCounteractCurseMessage(message) {
  const targetActors = async (msg, result) => {
    if (result.targetActorUuid) {
      const actor = await fromUuid(result.targetActorUuid);
      return actor ? [actor.actor ?? actor] : [];
    }
    // A spell's own Counteract button records no target: use the roller's targeted tokens.
    const author = game.users?.get?.(msg.author?.id ?? msg.author ?? msg.user?.id);
    return Array.from(author?.targets ?? [])
      .map((t) => t.actor)
      .filter(Boolean);
  };
  await handleCounteractMessage(message, { isActiveGm: isActiveGmClient, targetActors, ...curseGmDeps() });
  // #1103: the same listener also counteracts module afflictions and reads
  // Treat Poison / Disease (one createChatMessage hook, not two).
  try {
    if (isActiveGmClient() && (isCounteractMessage(message) || classifyTreatMessage(message))) {
      const deps = await afflictionDeps(game.combat ?? null);
      await handleAfflictionMessage(message, { ...deps, isActiveGm: isActiveGmClient, targetActors });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: affliction message handling failed:`, err?.message);
  }
}

/** #1208: re-exported for module.mjs (no new import edge): grayscale item icons while cursed. */
export { registerCurseItemIcons };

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

/** PF2e RAW outcome table for the five basic maneuvers, verbatim from the
 * installed system's lang/action-en.json (see this feature's spec) -- none
 * of the five macros auto-apply their own outcome, so every effect here is
 * applied by hand, mirroring dungeon-strike-riders.mjs's
 * applyConditionOnSuccess precedent. Returns a short description for the
 * GM whisper. */
async function applyManeuverOutcome(slug, combat, combatant, target, outcome, skillUsed = MANEUVER_DEFS[slug]?.skill) {
  // #979: Rust also triggers on a successful Disarm.  #2896: it runs BEFORE the base outcome, so a
  // critical-success Disarm rusts the item while it is still held and only then drops it.
  const rustLines = slug === "disarm"
    ? await applyPassiveEquipmentRiders(combat, combatant, target, outcome, { trigger: "disarm" }).catch(() => [])
    : [];
  const base = await applyBaseManeuverOutcome(slug, combat, combatant, target, outcome);
  // #911: feat riders land after (and never undo) the base RAW outcome.
  const riders = await applyManeuverRiders(combat, combatant, target, slug, outcome, skillUsed);
  riders.push(...rustLines);
  return [base, ...riders].join("; ");
}

/** The base RAW consequence of one maneuver outcome (see applyManeuverOutcome). */
async function applyBaseManeuverOutcome(slug, combat, combatant, target, outcome) {
  const hit = outcome === "success" || outcome === "criticalSuccess";
  if (slug === "trip") {
    if (hit) await target.actor.increaseCondition("prone");
    if (outcome === "criticalSuccess") {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass("1d6[bludgeoning]");
      await roll.evaluate();
      await target.actor.applyDamage({ damage: roll, token: target.token });
      await seam.applyDefeatIfReducedToZero(target);
      return `target is Prone and takes ${roll.total} bludgeoning damage`;
    }
    if (hit) return "target is Prone";
    if (outcome === "criticalFailure") {
      await combatant.actor.increaseCondition("prone");
      return "attacker falls Prone";
    }
  } else if (slug === "shove") {
    if (hit) {
      const squares = outcome === "criticalSuccess" ? 2 : 1;
      await pushTokenAway(combat, combatant, target, squares);
      return `target pushed ${squares * 5} ft`;
    }
    if (outcome === "criticalFailure") {
      await combatant.actor.increaseCondition("prone");
      return "attacker falls Prone";
    }
  } else if (slug === "grapple") {
    if (outcome === "criticalSuccess") {
      await target.actor.increaseCondition("restrained");
      await recordGrab(combat, combatant, target, { condition: "restrained" });
      return "target is Restrained";
    }
    if (outcome === "success") {
      await target.actor.increaseCondition("grabbed");
      await recordGrab(combat, combatant, target, { condition: "grabbed" });
      return "target is Grabbed";
    }
  } else if (slug === "disarm") {
    if (outcome === "criticalSuccess") {
      const item = await dropHeldItem(target.actor);
      return item ? `${item.name} falls to the ground` : "target holds nothing to drop";
    }
    if (outcome === "success") {
      const effect = await fromUuid("Compendium.pf2e.other-effects.Item.PuDS0DEq0CnaSIFV");
      if (effect) await createCopiesOnEachSegment(target, effect.toObject()); // #3489: every segment of a troop target
      return "target's grip is weakened";
    }
    if (outcome === "criticalFailure") {
      await combatant.actor.increaseCondition("off-guard");
      return "attacker is Off-Guard";
    }
  } else if (slug === "demoralize") {
    // RAW: regardless of the result, the target is immune to this
    // attacker's Demoralize for 10 minutes -- real game time (#785 clock).
    await setDemoralizeImmunityUntil(
      combat,
      combatant.id,
      target.id,
      game.time.worldTime + 600,
    );
    if (hit) {
      const value = outcome === "criticalSuccess" ? 2 : 1;
      await target.actor.increaseCondition("frightened", { value });
      // #920: the system records no target on this (numeric-DC) roll, so
      // the chat-message handler can't see it -- record the floor here.
      const antagonized = await recordAntagonizeFloor(combatant, target);
      return antagonized
        ? `target is Frightened ${value}; Antagonize: its Frightened can't fall below 1 while ${combatant.name} holds it`
        : `target is Frightened ${value}`;
    }
  }
  return "no effect";
}

/** #911: applies each feat rider ridersFor returns (Crushing Grab, Sly
 * Disarm, Terrified Retreat), after the base RAW outcome already landed.
 * A failing rider is caught, logged and reported in the returned GM text;
 * it never undoes or interrupts the base outcome. Returns one short
 * description per rider, naming the feat. */
async function applyManeuverRiders(combat, combatant, target, slug, outcome, skillUsed) {
  const riders = ridersFor(actorFeatSlugs(combatant.actor), slug, outcome, skillUsed, {
    actorLevel: combatant.actor?.level,
    targetLevel: target.actor?.level,
  });
  const notes = [];
  for (const rider of riders) {
    const feat = MANEUVER_RIDER_FEAT_NAMES[rider.type] ?? rider.type;
    try {
      if (rider.type === "crushingGrabDamage") {
        // "deal bludgeoning damage ... equal to your Strength modifier" --
        // a typed DamageRoll (not a bare number) so the target's
        // bludgeoning IWR applies, same as the Trip crit damage above.
        const mod = Number(combatant.actor?.abilities?.str?.mod);
        if (!Number.isFinite(mod) || mod <= 0) continue;
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(`${mod}[bludgeoning]`);
        await roll.evaluate();
        await target.actor.applyDamage({ damage: roll, token: target.token });
        await seam.applyDefeatIfReducedToZero(target);
        notes.push(`${feat}: ${roll.total} bludgeoning damage`);
      } else if (rider.type === "slyDisarmOffGuard") {
        // "Off-Guard against the next attack you make before the end of
        // your turn" -- removed at this turn's end by the expiry sweep. A
        // condition the target already had is neither re-applied nor
        // tracked, so the sweep never strips someone else's Off-Guard.
        if (actorHasCondition(target.actor, "off-guard")) continue;
        await target.actor.increaseCondition("off-guard");
        await recordManeuverRiderExpiry(combat, {
          targetId: target.id,
          conditionSlug: "off-guard",
          expiry: { afterRoundTurn: { round: combat.round, turn: combat.turn } },
        });
        notes.push(`${feat}: target is Off-Guard until the end of this turn`);
      } else if (rider.type === "terrifiedRetreatFleeing") {
        // "Fleeing for 1 round" -- until this same point next round.
        if (actorHasCondition(target.actor, "fleeing")) continue;
        await target.actor.increaseCondition("fleeing");
        await recordManeuverRiderExpiry(combat, {
          targetId: target.id,
          conditionSlug: "fleeing",
          expiry: { untilRoundTurn: { round: combat.round + 1, turn: combat.turn } },
        });
        notes.push(`${feat}: target is Fleeing for 1 round`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #911: maneuver rider (${rider.type}) failed:`, err.message);
      notes.push(`${feat} failed -- apply manually`);
    }
  }
  return notes;
}

/** #909: rolls and applies a chosen maneuver. #925: returns
 * `{ outcome, text, gmNote? }` for the AI turn card (which replaced this
 * function's own GM whisper), or null when the target is gone. */
async function executeManeuverCandidate(combat, combatant, candidate) {
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return null;
  // #940: the turn's attacks so far (Strikes, composite-feat Strikes and
  // attack-trait maneuvers, all counted by applyCandidateToTurnState).
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const mapModifier = computeManeuverMapModifier(combatant.actor, candidate.slug, mapIncrement);
  const outcome = await withDialogsSuppressed(() =>
    runManeuverCheck(candidate.slug, combatant, target, {
      skill: candidate.skill,
      ...(mapModifier ? { modifiers: [mapModifier] } : {}),
    }),
  );
  if (!outcome) {
    return { outcome: null, text: "no check result", gmNote: "No check result arrived -- resolve manually." };
  }
  const targetWasProne = actorHasCondition(target.actor, "prone"); // #2833: read BEFORE the outcome applies Prone
  const result = await applyManeuverOutcome(
    candidate.slug,
    combat,
    combatant,
    target,
    outcome,
    candidate.skill ?? MANEUVER_DEFS[candidate.slug]?.skill,
  );
  return { outcome, text: result, targetWasProne };
}

const DEFAULT_TIMED_STRIKE_SEAM = Object.freeze({ pick: pickTimedStrike, strikeAt: (...args) => rollAndApplyStrikeAtVariant(...args) });
const currentTimedStrikeSeam = () => getTimedStrikeSeamState() ?? DEFAULT_TIMED_STRIKE_SEAM; // #2728: the value lives in combat-state.mjs, the default stays here
/** Test seam: replaces `pick` and/or `strikeAt` (null restores both). */
export function setTimedStrikeSeam(overrides) {
  setTimedStrikeSeamState(overrides ? { ...DEFAULT_TIMED_STRIKE_SEAM, ...overrides } : null);
}

/** #1743: the entries a timed self-state is offered as: none while it is active or its effect cannot be built.
 * #1747: an escalating state is offered again in a later round while it lasts, and an after-Strike state only with a legal Strike. */
async function timedSelfStateEntries(combat, combatant, item, descriptor, base) {
  const entry = timedEntryByKey(descriptor.params.entryKey);
  if (!entry || timedEntryFor(combatant.actor, item)?.key !== entry.key) return [];
  const active = timedEffectsOf(combatant.actor).find((e) => timedStateOf(e).entryKey === entry.key);
  if (active && !entry.escalates) return [];
  if (active && (timedStateOf(active).settled || timedStateOf(active).lastRound === combat.round)) return [];
  if (entry.escalates && cannotActNow(combatant.actor)) return [];
  if (timedLockedOut(combatant.actor, entry)) return [];
  // A heal is the point of using it: not offered to a creature at full Hit Points.
  const hp = combatant.actor?.system?.attributes?.hp;
  if (entry.heal && !(typeof hp?.value === "number" && hp.max > 0 && hp.value < hp.max)) return [];
  // #1747: Recalibrate has no effect, but needs a melee Strike it can lose (never the last one).
  if (entry.permanentCost ? !lowestDamageMeleeStrike(combatant.actor) : !(await timedEffectSource(entry))) return [];
  const strike = entry.afterStrike ? currentTimedStrikeSeam().pick(combat, combatant) : null;
  if (entry.afterStrike && !strike) return [];
  const hpFraction = entry.heal && hp.max > 0 ? hp.value / hp.max : null;
  return [{
    ...base, hpFraction, targetId: strike?.target.id ?? null, affectedIds: [combatant.id],
    ...(entry.afterStrike ? { afterStrike: true } : {}),
    frequencyLabel: selfEffectFrequencyLabel(descriptor.frequency),
    summary: describeTimedSelfState(entry, combatant.actor, { hpFraction }),
  }];
}

/**
 * #1743: runs a reviewed timed self-state. Re-resolves the entry and its effect (nothing is spent when it
 * cannot be applied), sets the entry's set-up flags BEFORE the effect exists (Ectoplasmic Form's rule elements
 * read them), creates the effect with its duration and the `timedSelfState` marker -- deliberately NOT tagged
 * `agentSelfEffect`, so the combat-end sweep leaves it to its own end rules (#1249) -- then posts the usage card.
 */
export async function applyNpcTimedSelfState(combat, combatant, item, descriptor, _candidate) {
  const actor = combatant.actor;
  const entry = timedEntryByKey(descriptor.params.entryKey);
  if (!entry || timedEntryFor(actor, item)?.key !== entry.key) return { performed: false };
  const active = timedEffectsOf(actor).find((e) => timedStateOf(e).entryKey === entry.key);
  // #1747: an escalating state (Monologue) is taken again while it lasts, once per round.
  if (active && entry.escalates) return escalateTimedSelfState(combat, combatant, item, entry, active);
  if (active) return { performed: false };
  if (entry.escalates && cannotActNow(actor)) return { performed: false };
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return { performed: false };
  if (timedLockedOut(actor, entry)) return { performed: false };
  const effect = entry.effect ? await timedEffectSource(entry) : null;
  if (entry.effect ? !effect : !entry.permanentCost) return { performed: false };
  // #1747: Recalibrate's cost: the melee Strike it will lose, chosen before anything is spent.
  const arm = entry.permanentCost ? lowestDamageMeleeStrike(actor) : null;
  if (entry.permanentCost && !arm) return { performed: false };
  const rolled = entry.duration?.kind === "dice" ? (await new Roll(entry.duration.value).evaluate()).total : null;
  // #1747: an entry with no timed duration keeps its effect's own (a move action or the encounter ends it).
  const spec = entry.duration ? durationSpec(entry, actor, () => rolled) : null;
  if (entry.duration && !spec) return { performed: false };
  // #1747: an after-Strike entry (Defensive Slam) makes its one Strike first; with none made nothing is applied or spent.
  let strike = null;
  if (entry.afterStrike) {
    strike = await timedAfterStrike(combat, combatant);
    if (!strike) return { performed: false };
  }
  const source = effect ? agentSelfEffectSource(combatant, item, effect) : null;
  if (source) {
    if (spec) source.system = { ...source.system, duration: durationFromSpec(spec) };
    const state = { entryKey: entry.key, ...(spec?.unit === "rounds" ? { endsAtRound: combat.round + spec.value } : {}) };
    if (entry.escalates) {
      state.stack = 1;
      state.lastRound = combat.round;
      source.system = { ...source.system, badge: { ...(source.system?.badge ?? { type: "counter" }), value: escalatedModifier(entry, 1) } };
    }
    source.flags = { ...source.flags, [MODULE_ID]: { timedSelfState: state } };
  }
  // PF2e RAW: entering a stance ends the one the creature was in.
  const previousStance = (item.system?.traits?.value ?? []).includes("stance") ? await findActiveStanceEffectId(actor) : null;
  const previousCopies = previousStance ? snapshotSegmentCopies(combatant, [previousStance]) : null; // #3445
  const flags = await ownSetupFlags(actor, entry.setup?.flags ?? {}, systemFlagScope());
  const set = [];
  let created = null;
  try {
    for (const [name, value] of Object.entries(flags)) {
      await actor.setFlag(systemFlagScope(), name, value);
      set.push(name);
    }
    if (source) created = (await createOnEachSegmentDetailed(combatant, (a) => (a === actor ? source : mirrorOfTimedSelfState(source)))).created?.[0] ?? null; // #3445: the other troop segments get a plain mirror
    // #1747: the arm is lost before the heal lands; a failure here spends nothing.
    if (arm) await arm.setFlag(MODULE_ID, DEACTIVATED_FLAG, true);
  } catch (err) {
    console.error(`${MODULE_ID} | #1743: applying ${item.name} failed:`, err?.message ?? err);
    for (const name of set) await clearFlag(actor, systemFlagScope(), name).catch(() => {});
    return { performed: false };
  }
  if (previousStance) {
    try {
      await deleteOnEachSegment(combatant, [previousStance], previousCopies); // #3445
    } catch (err) {
      console.error(`${MODULE_ID} | #1747: removing the previous stance effect failed:`, err?.message ?? err);
    }
  }
  await postNpcSelfUsage(item);
  const notes = [];
  // #1932: Death Gasp takes the creature's existing bleed, Paralyzed, poison and the like out of play until the breath ends.
  if (entry.suspends && created) notes.push(...suspensionNotes(item, await suspendMatchingEffects(actor, created, entry)));
  if (entry.lockoutSeconds) {
    const now = globalThis.game?.time?.worldTime;
    try {
      if (!Number.isFinite(now)) throw new Error("the world clock is unreadable");
      await actor.setFlag(MODULE_ID, LOCKOUT_FLAG, { ...(actor.getFlag?.(MODULE_ID, LOCKOUT_FLAG) ?? {}), ...lockoutStamp(entry.key, now, entry.lockoutSeconds) });
    } catch (err) {
      console.error(`${MODULE_ID} | #1743: recording ${item.name}'s lockout failed:`, err?.message ?? err);
      notes.push(`${item.name}: could not record the ${entry.lockoutSeconds / 3600}-hour lockout; do not use it again for that long.`);
    }
  }
  let healed = 0;
  if (entry.heal) {
    const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: String(entry.heal) } });
    if (heal.performed) healed = heal.healed ?? 0;
    else notes.push(`${item.name}: the ${entry.heal} Hit Point heal did not apply.`);
  }
  // #1747: Pray to the Rotting God lowers each valued condition (the entry's exceptions stay), then its drawback lands.
  if (entry.reduceConditions) notes.push(...(await reduceTimedConditions(actor, entry.reduceConditions, item)));
  if (entry.drawback) notes.push(...(await applyTimedDrawback(actor, entry.drawback, item)));
  const lasts = !spec ? (entry.endsOn === "moveAction" ? "until its next move action" : entry.endsOn === "encounter" ? "for the encounter" : "") : spec.unit === "rounds" ? `${spec.value} round${spec.value === 1 ? "" : "s"}` : spec.value % 3600 === 0 ? `${spec.value / 3600} hour${spec.value === 3600 ? "" : "s"}` : `${Math.round(spec.value / 60)} minutes`;
  const detail = [lasts, healed ? `heals ${healed} HP` : "", arm ? `permanently deactivates ${arm.name}` : ""].filter(Boolean).join(", ");
  return {
    performed: true,
    attacks: strike ? 1 : 0,
    text: `uses ${item.name}${detail ? ` (${detail})` : ""}`,
    tone: "success",
    ...(strike ? { strikeRecords: [{ slug: strike.slug, targetId: strike.target.id, outcome: strike.outcome }] } : {}),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/** #1747: the one Strike of an after-Strike entry, at the turn's current MAP variant: `{ target, slug, outcome }`, or
 * null when no Strike can be made (nothing is spent). A Strike that misses is still a Strike. */
async function timedAfterStrike(combat, combatant) {
  const pick = currentTimedStrikeSeam().pick(combat, combatant);
  if (!pick) return null;
  const mapIncrement = getAgentTurnState(combat, combatant.id)?.mapIncrement ?? 0;
  const outcome = await currentTimedStrikeSeam().strikeAt(combat, combatant, pick.target, pick.slug, mapIncrement);
  return outcome == null ? null : { ...pick, outcome };
}

/** #1772: Tactician of Cocytus. Each qualifying allied evil creature takes
 * one free Stride (its fastest Speed's mode) toward its nearest standing
 * opponent, out of turn, with reactions on (RAW: a Stride triggers them).
 * The Gelugon pays one action and the allies none. Allies are re-resolved
 * from the live board; a skipped ally (no route, no speed, ...) is a GM
 * line, never an error, and a thrown stride for one ally never stops the
 * rest. Nothing is spent unless at least one ally moved or was disrupted.
 * `deps.strideFn` is a test seam. */
async function applyNpcTelepathicStride(combat, combatant, item, descriptor, deps = {}) {
  const strideFn = deps.strideFn ?? strideByPosture;
  const targets = resolveHearCommandTargets(combat, combatant, descriptor);
  if (!targets.length) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const nameOf = (c) => c.name ?? c.actor?.name ?? c.id;
  const moved = [];
  const notes = [];
  for (const target of targets) {
    try {
      const opponent = standingOpponents(combat, target)
        .map((o) => ({ o, d: pf2eDistanceFeet(target.token, o.token, gridSize, gridDistanceFt) }))
        .sort((a, b) => a.d - b.d || String(a.o.id).localeCompare(String(b.o.id)))[0]?.o;
      const mode = bestMoveMode(target.actor?.system?.movement?.speeds);
      if (!opponent || !mode) {
        notes.push(`${nameOf(target)}: no opponent or no Speed, skipped`);
        continue;
      }
      const status = await strideFn(combat, target, "approach", opponent, { mode });
      if (status === "moved" || status === "disrupted") moved.push(target);
      else notes.push(`${nameOf(target)}: ${status}, skipped`);
    } catch (err) {
      notes.push(`${nameOf(target)}: stride failed`);
      console.error(`#1772: ${item.name} stride for ${nameOf(target)} failed:`, err.message);
    }
  }
  const gmNote = notes.length ? `${item.name}: ${notes.join("; ")}.` : null;
  if (!moved.length) return { performed: false, ...(gmNote ? { gmNote } : {}) };
  return {
    performed: true,
    text: `telepathically repositions ${moved.map(nameOf).join(", ")} (free Stride)`,
    tone: "success",
    ...(gmNote ? { gmNote } : {}),
  };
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
      await combatant.actor.applyDamage({ damage: roll, token: combatant.token });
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
      await target.actor.applyDamage({ damage: roll, token: target.token });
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

/** #1057: Repulsion -- every creature in the aura saves (the existing NPC
 * save executor); a failure or critical failure is pushed straight away from
 * the aura center by the squares needed to leave it (wall-limited by
 * pushTokenAway itself). A creature with no save result is left for the GM. */
async function applyNpcAreaPush(combat, combatant, item, effect, radius, recipients) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  const pushed = [];
  for (const { c } of recipients) {
    if (c.isDefeated) continue;
    const name = c.name ?? c.actor?.name ?? c.id;
    let outcome = null;
    try {
      outcome = await rollNpcAbilitySave(combatant, c, item, {
        save: effect.save,
        dc: effect.dc,
        traits: [...(item.system?.traits?.value ?? [])],
        rollOptions: [],
      });
    } catch (err) {
      console.error(`#1057: ${name}'s save against ${item.name} failed:`, err.message);
    }
    if (!outcome) {
      try {
        await whisperGmContent(`<p>${esc(name)}: ${esc(item.name)} ${esc(effect.save)} DC ${effect.dc}: no save result -- apply by hand (pushed out of the aura on a failure).</p>`);
      } catch (err) {
        console.warn(`#1057: whispering the GM about ${name} failed:`, err.message);
      }
      continue;
    }
    if (outcome !== "failure" && outcome !== "criticalFailure") continue;
    const distanceFeet = pf2eDistanceFeet(auraCenterOf(combatant), c.token, gridSize, gridDistanceFt);
    const squares = Math.max(1, Math.ceil((radius - distanceFeet) / gridDistanceFt) + 1);
    try {
      await pushTokenAway(combat, combatant, c, squares);
      pushed.push(c);
    } catch (err) {
      console.error(`#1057: pushing ${name} out of the aura failed:`, err.message);
    }
  }
  const names = pushed.map((c) => c.name ?? c.actor?.name ?? c.id);
  return {
    performed: true,
    text: names.length ? `pushes ${names.join(", ")} out of the aura` : "pushes nobody out of the aura",
    pushed: pushed.map((c) => c.id),
    tone: names.length ? "success" : "neutral",
  };
}

/** #1057: an areaHeal npcSelf (Halo Pulse). The aura radius and recipients are
 * re-resolved from the live board (stale effect, unreadable aura or nobody
 * inside -> nothing spent). Restoration rolls the heal ONCE (posted to chat)
 * and applies the total to every recipient through the system's own
 * `applyDamage` (negative damage, as applyNpcSelfHeal); a recipient that
 * throws or is defeated meanwhile is skipped without failing the others. */
async function applyNpcAreaHeal(combat, combatant, item, descriptor, candidate) {
  const effect = descriptor.params.effects.find((e) => e.name === candidate.effect);
  if (!effect) return { performed: false };
  const radius = auraRadiusFeet(combatant.actor, descriptor.params.aura);
  if (radius === null) return { performed: false };
  const { allies, enemies } = resolveAreaHealRecipients(combat, combatant, radius);
  const recipients = [...allies.map((c) => ({ c, side: "ally" })), ...enemies.map((c) => ({ c, side: "enemy" }))];
  if (!recipients.length) return { performed: false };
  const nameOf = (c) => c.name ?? c.actor?.name ?? c.id;
  if (effect.kind === "pushOut") return applyNpcAreaPush(combat, combatant, item, effect, radius, recipients);
  if (effect.kind !== "heal") return { performed: false };
  const actor = combatant.actor;
  let total;
  try {
    const roll = await new Roll(effect.formula, actor.getRollData?.() ?? {}).evaluate();
    total = roll.total;
    try {
      await roll.toMessage?.({
        speaker: typeof ChatMessage?.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor, token: combatant.token }) : undefined,
        flavor: `${item.name}: ${effect.name}`,
      });
    } catch (err) {
      console.warn(`#1057: posting ${item.name}'s healing roll failed:`, err.message);
    }
  } catch (err) {
    console.error(`#1057: rolling ${item.name}'s healing failed:`, err.message);
    return { performed: false };
  }
  const perRecipient = [];
  for (const { c, side } of recipients) {
    if (c.isDefeated) continue;
    const before = c.actor?.system?.attributes?.hp?.value;
    try {
      await c.actor.applyDamage(healApplyArgs({ amount: total, token: c.token, item }));
    } catch (err) {
      console.error(`#1057: applying ${item.name}'s healing to ${nameOf(c)} failed:`, err.message);
      continue;
    }
    const after = c.actor?.system?.attributes?.hp?.value;
    const healed = typeof before === "number" && typeof after === "number" ? Math.max(0, after - before) : 0;
    perRecipient.push({ id: c.id, name: nameOf(c), healed, side });
  }
  if (!perRecipient.length) return { performed: false };
  const healed = perRecipient.reduce((n, r) => n + r.healed, 0);
  return {
    performed: true,
    healed,
    text: `heals ${perRecipient.map((r) => `${r.name} for ${r.healed}`).join(", ")}`,
    perRecipient,
    tone: healed > 0 ? "success" : "neutral",
  };
}

/** #1063: Necro Puppeteer -- re-resolves the subject and destination against
 * the live board, moves the subject (a displace move, never a wall-collision
 * stop) and runs the emanation's area save around it, sparing the subject. */
async function applyNpcCorpseMoveBlast(combat, combatant, item, descriptor, candidate) {
  const resolved = resolvePuppeteerSubjects(combat, combatant, descriptor.params).find((r) => r.subject.id === candidate.targetId);
  if (!resolved) return { performed: false };
  const token = Array.from(combat.scene?.tokens ?? []).find((t) => t.id === resolved.subject.id) ?? (combat.combatants ?? []).find((c) => c.token?.id === resolved.subject.id)?.token;
  if (!token) return { performed: false };
  const subjectCombatant = (combat.combatants ?? []).find((c) => c.token?.id === token.id) ?? null;
  const subjectName = subjectCombatant?.name ?? readCorpseRecord(token)?.name ?? token.name ?? "a creature";
  try {
    await placeToken(token, { x: resolved.destination.x, y: resolved.destination.y }); // #3820
  } catch (err) {
    console.error(`${MODULE_ID} | #1063: moving ${subjectName} failed:`, err?.message);
    return { performed: false };
  }
  const { params } = descriptor;
  const center = placedAt(token, resolved.destination.x, resolved.destination.y);
  const area = await executePointAreaSave(combat, combatant, item, {
    center, shape: params.area.shape, feet: params.area.feet, formula: params.formula, save: params.save,
    dc: params.dc, damageType: params.damageType, exclude: subjectCombatant ? [subjectCombatant.id, token.id] : [token.id],
  });
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await ChatMessage.create({ content: `${esc(combatant.name ?? combatant.actor?.name ?? "A creature")} hurls ${esc(subjectName)} ${params.moveFeet} ft and it unleashes a wave of void energy.` });
  } catch (err) {
    console.warn("#1063: announcing Necro Puppeteer failed:", err?.message);
  }
  const caught = area.results.map((r) => `${nameOfCombatantId(combat, r.targetId)}: ${r.text}`);
  const hitEnemy = area.results.some((r) => r.tone === "success");
  return {
    performed: true,
    text: `moves ${subjectName} ${params.moveFeet} ft; the wave catches ${plural(area.results.length, "creature", "creatures")}${caught.length ? ` (${caught.join("; ")})` : ""}`,
    tone: hitEnemy ? "success" : "neutral",
    results: area.results,
    ...(area.gmLines.length ? { gmNote: area.gmLines.join("\n") } : {}),
  };
}

/** #1063: Font of Death, step two (the synthetic release) -- bursts the
 * infused corpse, then clears the infusion and spends the corpse. */
async function applyNpcReleaseCorpse(combat, combatant, item, descriptor) {
  const actor = combatant.actor;
  const infusion = readInfusedCorpse(actor, combat.scene, globalThis.game?.time?.worldTime);
  if (!infusion) return { performed: false };
  const token = Array.from(combat.scene?.tokens ?? []).find((t) => t.id === infusion.tokenId);
  if (!token) return { performed: false };
  const { params } = descriptor;
  let area;
  try {
    area = await executePointAreaSave(combat, combatant, item, {
      center: placedAt(token, token.x, token.y), shape: params.area.shape, feet: params.area.feet, formula: params.formula,
      save: params.save, dc: params.dc, damageType: params.damageType, exclude: [token.id],
    });
  } finally {
    await clearInfusion(actor, combat.scene, infusion.tokenId);
  }
  let gmNote = area.gmLines.length ? area.gmLines.join("\n") : undefined;
  const corpseName = readCorpseRecord(token)?.name ?? "creature";
  try {
    const record = readCorpseRecord(token);
    if (record) await token.setFlag(MODULE_ID, "corpse", markConsumed(record, combatant.token?.uuid ?? actor.uuid, actionItemSlug(item)));
  } catch (err) {
    console.error(`${MODULE_ID} | #1063: marking the released corpse consumed failed:`, err?.message);
    gmNote = [gmNote, `${item.name}: could not record the corpse as spent.`].filter(Boolean).join("\n");
  }
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await ChatMessage.create({ content: `The infused ${esc(corpseName)} corpse explodes in a burst of void energy.` });
  } catch (err) {
    console.warn("#1063: announcing the release failed:", err?.message);
  }
  const caught = area.results.map((r) => `${nameOfCombatantId(combat, r.targetId)}: ${r.text}`);
  return {
    performed: true,
    text: `releases the infused corpse; the burst catches ${plural(area.results.length, "creature", "creatures")}${caught.length ? ` (${caught.join("; ")})` : ""}`,
    tone: area.results.some((r) => r.tone === "success") ? "success" : "neutral",
    results: area.results,
    ...(gmNote ? { gmNote } : {}),
  };
}


// --- #1064: Drain Soul / Trap Soul -----------------------------------------


/**
 * #1064: Drain Soul -- re-resolves the dying target against the live board
 * (healed or moved away -> nothing spent), rolls the target's Will save, raises
 * Doomed by degree, and when that kills it (dying value at or past 4 - doomed)
 * marks the unrestorable death (`soulDrained` on the token and actor, and in an
 * NPC's corpse record) for the soul return, announcing it publicly and to the GM.
 */
async function applyNpcDrainSoul(combat, combatant, item, descriptor, candidate) {
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).find((t) => t.combatant.id === candidate.targetId);
  if (!found) return { performed: false };
  const target = found.combatant;
  const { params } = descriptor;
  const eaterName = combatant.name ?? combatant.actor?.name ?? "The soul eater";
  const outcome = await rollNpcAbilitySave(combatant, target, item, {
    save: params.save, dc: params.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [],
  });
  const base = { ability: item.name, target: target.id, attacks: 0 };
  if (!outcome) {
    return {
      ...base, performed: true, tone: "neutral", degree: null, doomed: 0, died: false,
      text: `Will DC ${params.dc}: no save result`,
      gmNote: `${target.name}: ${item.name}'s Will save produced no result -- resolve by hand`,
    };
  }
  const by = params.doomedByDegree[outcome] ?? 0;
  let doomed = conditionValue(target.actor, "doomed");
  let died = false;
  let gmNote;
  if (by > 0) {
    try {
      doomed = await raiseDoomed(target.actor, by);
      const dyingNow = conditionValue(target.actor, "dying");
      died = dyingNow > 0 && dyingNow >= DYING_DEATH_VALUE - doomed;
    } catch (err) {
      console.error(`${MODULE_ID} | #1064: raising ${target.name}'s Doomed failed:`, err?.message);
      gmNote = `${target.name}: could not raise Doomed (${err?.message}) -- apply ${item.name}'s Doomed ${by} by hand`;
    }
  }
  if (died) {
    const record = { by: combatant.id, byUuid: combatant.actor?.uuid ?? null, atWorldTime: globalThis.game?.time?.worldTime, restrictRank: params.restrictRank, soulReturn: params.soulReturn };
    for (const doc of [target.token, target.actor]) {
      try {
        await doc?.setFlag?.(MODULE_ID, SOUL_DRAINED_FLAG, record);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1064: writing soulDrained failed:`, err?.message);
      }
    }
    try {
      await killCombatant(target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1064: applying ${target.name}'s death failed:`, err?.message);
      gmNote = `${target.name}: Drain Soul killed it but the death could not be applied (${err?.message}) -- mark it dead by hand`;
    }
    try {
      const corpse = readCorpseRecord(target.token);
      if (corpse) await target.token.setFlag(MODULE_ID, "corpse", { ...corpse, soulDrained: record });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1064: recording the drain on the corpse failed:`, err?.message);
    }
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await announceAndWhisper(
      `${esc(eaterName)} devours the soul of ${esc(target.name)}, who dies as a result and cannot be restored to life except by a spell or ritual of ${ordinal(params.restrictRank)} rank or higher.`,
      `${esc(eaterName)}'s Drain Soul killed ${esc(target.name)} (Doomed ${doomed}). Only a spell or ritual of ${ordinal(params.restrictRank)} rank or higher can restore them; if the soul eater is slain within ${params.soulReturn.feet} ft within ${params.soulReturn.seconds / 60} minute(s), the soul returns.`,
    );
  }
  const opponent = isOpponentTarget(combat, combatant, target);
  const raised = by > 0 && !gmNote;
  return {
    ...base,
    performed: true,
    degree: outcome,
    doomed,
    died,
    tone: raised ? (opponent ? "success" : "failure") : "neutral",
    text: `${target.name} Will DC ${params.dc}: ${SAVE_OUTCOME_TEXT[outcome]}${by > 0 ? `; Doomed ${doomed}` : "; unaffected"}${died ? `; dies, soul drained (${ordinal(params.restrictRank)}-rank restoration only)` : ""}`,
    ...(gmNote ? { gmNote } : {}),
  };
}


/**
 * #1685: Soul Feeding. The adjacent dying target is re-resolved from the live
 * board (stale, not dying or out of reach: nothing spent). A failed or
 * critically failed Will save raises its dying by `dyingIncrease` (a creature
 * that reaches the death threshold, 4 less its doomed, dies through the same
 * killCombatant path Drain Soul uses) and only then does the user heal; a
 * success changes nothing. A condition change that throws is a GM note and no
 * heal. The usage card is posted by the caller.
 */
async function applyNpcSoulFeeding(combat, combatant, item, descriptor, candidate) {
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).find((t) => t.combatant.id === candidate.targetId);
  if (!found) return { performed: false };
  const target = found.combatant;
  const { params } = descriptor;
  const outcome = await rollNpcAbilitySave(combatant, target, item, {
    save: params.save, dc: params.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [],
  });
  const base = { ability: item.name, target: target.id, attacks: 0 };
  if (!outcome) {
    return {
      ...base, performed: true, tone: "neutral", degree: null, healed: 0, died: false,
      text: `Will DC ${params.dc}: no save result`,
      gmNote: `${target.name}: ${item.name}'s Will save produced no result -- resolve by hand`,
    };
  }
  const failed = outcome === "failure" || outcome === "criticalFailure";
  let dying = conditionValue(target.actor, "dying");
  let died = false;
  let healed = 0;
  let gmNote;
  if (failed) {
    try {
      for (let i = 0; i < params.dyingIncrease; i += 1) await target.actor.increaseCondition("dying");
      dying = conditionValue(target.actor, "dying");
      died = dying >= DYING_DEATH_VALUE - conditionValue(target.actor, "doomed");
    } catch (err) {
      console.error(`${MODULE_ID} | #1685: raising ${target.name}'s dying failed:`, err?.message);
      gmNote = `${target.name}: could not raise dying (${err?.message}) -- apply ${item.name}'s dying +${params.dyingIncrease} and ${combatant.name}'s ${params.healFormula} healing by hand`;
    }
    if (!gmNote) {
      if (died) {
        try {
          await killCombatant(target);
        } catch (err) {
          console.error(`${MODULE_ID} | #1685: applying ${target.name}'s death failed:`, err?.message);
          gmNote = `${target.name}: ${item.name} brought it to dying ${dying} but the death could not be applied (${err?.message}) -- mark it dead by hand`;
        }
      }
      const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: params.healFormula } });
      healed = heal.performed ? heal.healed : 0;
      if (!heal.performed) gmNote = [gmNote, `${combatant.name}: could not apply ${item.name}'s ${params.healFormula} healing -- apply by hand`].filter(Boolean).join("\n");
    }
  }
  const opponent = isOpponentTarget(combat, combatant, target);
  return {
    ...base,
    performed: true,
    degree: outcome,
    dying,
    healed,
    died,
    tone: failed && !gmNote ? (opponent ? "success" : "failure") : "neutral",
    text: `${target.name} Will DC ${params.dc}: ${SAVE_OUTCOME_TEXT[outcome]}${failed ? `; dying ${dying}, ${combatant.name} regains ${healed} HP${died ? `; ${target.name} dies` : ""}` : "; unaffected"}`,
    ...(gmNote ? { gmNote } : {}),
  };
}

/**
 * #1064: Trap Soul -- re-resolves the dying target (healed, out of sight or
 * above the gems' level cap aborts with nothing spent), consumes a gem BEFORE
 * the save, rolls the target's Fortitude save, then: critical success nothing;
 * success Drained 2 and it lives; failure or critical failure it dies, its soul
 * is recorded on the demilich (`soulTrapped`, for a future Devour a Soul), the
 * result is announced publicly and to the GM, and only then is its token
 * removed ("the body swiftly turns to dust").
 */
async function applyNpcTrapSoul(combat, combatant, item, descriptor, candidate) {
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).find((t) => t.combatant.id === candidate.targetId);
  if (!found) return { performed: false };
  const { params } = descriptor;
  const now = globalThis.game?.time?.worldTime;
  if (!(readTrapSoulGems(combatant.actor, now, params.gems).used < params.gems)) return { performed: false };
  const target = found.combatant;
  const name = combatant.name ?? combatant.actor?.name ?? "The demilich";
  try {
    await useTrapSoulGem(combatant.actor, now, params.gems);
  } catch (err) {
    console.error(`${MODULE_ID} | #1064: spending a Trap Soul gem failed:`, err?.message);
    return { performed: false };
  }
  const outcome = await rollNpcAbilitySave(combatant, target, item, {
    save: params.save, dc: params.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [],
  });
  const base = { ability: item.name, target: target.id, attacks: 0, trapped: false };
  if (!outcome) {
    return {
      ...base, performed: true, tone: "neutral", degree: null,
      text: `Fortitude DC ${params.dc}: no save result`,
      gmNote: `${target.name}: ${item.name}'s Fortitude save produced no result -- resolve by hand`,
    };
  }
  const opponent = isOpponentTarget(combat, combatant, target);
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  if (outcome === "criticalSuccess") {
    return { ...base, performed: true, degree: outcome, tone: "neutral", text: `${target.name} Fortitude DC ${params.dc}: critical success; unaffected` };
  }
  if (outcome === "success") {
    let gmNote;
    try {
      await applyNpcAbilityCondition(target.actor, { slug: "drained", value: params.drained });
    } catch (err) {
      console.error(`${MODULE_ID} | #1064: draining ${target.name} failed:`, err?.message);
      gmNote = `${target.name}: could not apply Drained ${params.drained} (${err?.message}) -- apply it by hand`;
    }
    return {
      ...base, performed: true, degree: outcome, drained: params.drained, tone: gmNote ? "neutral" : opponent ? "success" : "failure",
      text: `${target.name} Fortitude DC ${params.dc}: success; survives, Drained ${params.drained}`,
      ...(gmNote ? { gmNote } : {}),
    };
  }
  // failure / critical failure: the soul is trapped.
  const notes = [];
  try {
    await killCombatant(target);
  } catch (err) {
    console.error(`${MODULE_ID} | #1064: applying ${target.name}'s death failed:`, err?.message);
    notes.push(`${target.name}: Trap Soul killed it but the death could not be applied (${err?.message}) -- mark it dead by hand`);
  }
  try {
    const existing = combatant.actor.getFlag?.(MODULE_ID, SOUL_TRAPPED_FLAG);
    const entry = { name: target.actor?.name ?? target.name, level: actorLevelOf(target.actor), uuid: target.actor?.uuid ?? null, atWorldTime: now };
    await combatant.actor.setFlag(MODULE_ID, SOUL_TRAPPED_FLAG, [...(Array.isArray(existing) ? existing : []), entry]);
  } catch (err) {
    console.error(`${MODULE_ID} | #1064: recording the trapped soul failed:`, err?.message);
    notes.push(`${name}: could not record ${target.name}'s trapped soul (${err?.message})`);
  }
  await announceAndWhisper(
    `${esc(name)} traps the soul of ${esc(target.name)} in a gem; the body swiftly turns to dust.`,
    `${esc(name)}'s Trap Soul trapped ${esc(target.name)}'s soul (Fortitude DC ${params.dc}, ${SAVE_OUTCOME_TEXT[outcome]}); gem ${readTrapSoulGems(combatant.actor, now, params.gems).used} of ${params.gems} used today.`,
  );
  try {
    await target.token?.delete?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #1064: removing ${target.name}'s token failed:`, err?.message);
    notes.push(`${target.name}: the token could not be removed (${err?.message}) -- delete the token by hand`);
  }
  return {
    ...base, performed: true, degree: outcome, trapped: true, tone: opponent ? "success" : "failure",
    text: `${target.name} Fortitude DC ${params.dc}: ${SAVE_OUTCOME_TEXT[outcome]}; the soul is trapped and the body turns to dust`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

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
    const live = lives.find((l) => l.entry.targets.mode !== "one" || l.targets[0]?.id === candidate.targetId);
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

/** #1686: applies a reviewed own-state entry (npc-own-state-apply.mjs holds the logic; this builds its deps). */
async function applyNpcOwnState(combat, combatant, item, entry) {
  const actor = combatant.actor;
  const withParryFlag = (source, flags) => (flags ? foundry.utils.mergeObject(source, { flags: { [MODULE_ID]: flags } }) : source);
  const deps = {
    requirementsHold: (requirements) => ownStateRequirementsHold(combat, combatant, requirements),
    heldItems: () => heldItemsOf(actor),
    parryEffectIds: () => Array.from(actor.itemTypes?.effect ?? []).filter((e) => e.flags?.[MODULE_ID]?.parry).map((e) => e.id),
    deleteEffects: async (ids) => {
      try {
        await deleteOnEachSegment(combatant, ids); // #3445: the copies on the other troop segments too
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: removing the previous parry effect failed:`, err?.message);
      }
    },
    createEffect: async (uuid, flags) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return await createOnEachSegment(combatant, (a, token) => withParryFlag(agentSelfEffectSource(combatant, item, effect, { actor: a, token }), flags)); // #3047
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    createAcEffect: async ({ bonus, type }, flags) => {
      try {
        const rules = [{ key: "FlatModifier", selector: "ac", type, value: bonus, label: item.name }];
        const made = await createTimedEffectFromRules(combatant, item, combatant, rules, 6, {
          name: `${item.name} (effect)`,
          flags: { [MODULE_ID]: { agentSelfEffect: true, ...(flags ?? {}) } },
        });
        return !!made;
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: applying ${item.name}'s AC effect failed:`, err?.message);
        return false;
      }
    },
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    healBlocked: (e) => ownStateHealBlocked(actor, e, { roll: false }), // #1935
    recordLockout: (e, seconds) => recordHealLockout(actor, entrySlug(e), seconds, globalThis.game?.time?.worldTime ?? 0),
    spendCounter: (spec) => spendCounter(actor, spec.key, globalThis.game?.time?.worldTime ?? 0, spec), // #2151: the soonest-expiring cluster
    grabbedLivingTarget: () => grabbedLivingTarget(combat, combatant),
    rollSave: (target, descriptor) => rollNpcAbilitySave(combatant, target, item, descriptor),
    kill: killCombatant,
    tempHp: (amount) => writeLargerTempHp(actor, amount),
    raiseCondition: async (slug, value) => {
      const existing = actor.getCondition?.(slug) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      await actor.increaseCondition(slug, { value: existing ? value - current : value });
      return { applied: true };
    },
    recordExpiry: (slug, seconds) =>
      recordNpcAbilityExpiry(combat, {
        targetId: combatant.id,
        conditionSlug: slug,
        expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(seconds / 6), turn: combat.turn ?? 0 } },
        expiresAtWorldTime: (globalThis.game?.time?.worldTime ?? 0) + seconds,
        source: item.name,
      }),
  };
  return applyOwnState({ combat, combatant, item, entry }, deps);
}

/**
 * #1688: applies a reviewed event-history entry (npc-event-history-apply.mjs holds the logic; this builds its
 * Foundry-touching deps from the helpers the precedent families use). `candidate` is the live
 * `eventHistoryCandidate` result.
 */
async function applyNpcEventHistory(combat, combatant, item, entry, candidate) {
  const target = combatantById(combat, candidate.targetId);
  const slug = actionItemSlug(item);
  const deps = {
    ...tumbleThroughDeps(combat, combatant, item), // #3610
    createEffect: async (recipient, uuid, until = null) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(recipient, await stampedEffectSource(agentSelfEffectSource(combatant, item, effect, recipient, { until }), combatant))).ok; // #3445: every troop segment; #3609: the Create Opening and incoming-attack stamps
      } catch (err) {
        console.error(`${MODULE_ID} | #1688: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    grantTempHp: async (actor, amount) => {
      const existing = actor.system?.attributes?.hp?.temp ?? 0;
      const next = largerTempHp(existing, amount);
      if (next !== existing) await actor.update({ "system.attributes.hp.temp": next });
    },
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    // #1587 Feed: the Strike's own damage rolls evaluated minimised, applied once (resistances and weaknesses honoured by applyDamage).
    minimumStrikeDamage: async (victim, limb) => {
      const formula = strikeDamageFormula(combatant.actor?.items, limb);
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      if (!formula || !DamageRollClass) return { performed: false };
      const roll = await new DamageRollClass(formula).evaluate({ minimize: true });
      await applyBasicSaveDamage(roll, "failure", victim, combatant); // not-area: a Strike's damage
      return { performed: true, total: roll.total };
    },
    conditionValue: (actor, condition) => troopConditionValueOf(actor, condition, { rethrow: true }),
    raiseCondition: async (actor, condition, value, flags = null) => {
      const existing = actor.getCondition?.(condition) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      const made = await actor.increaseCondition(condition, { value: existing ? value - current : value });
      for (const [key, flagValue] of Object.entries(flags ?? {})) await made?.setFlag?.(MODULE_ID, key, flagValue);
      return { applied: true };
    },
    removeCondition: (actor, condition) => actor.decreaseCondition(condition, { forceRemove: true }),
    lowerCondition: async (actor, condition, by) => {
      for (let i = 0; i < by && actor.getCondition?.(condition); i += 1) await actor.decreaseCondition(condition); // per-actor: each decrease edits this segment's own condition item
    },
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    recordExpiry: recordNpcAbilityExpiry,
    now: () => globalThis.game?.time?.worldTime ?? 0,
    writeImmunity: async (immuneTarget, seconds) => {
      try {
        const now = globalThis.game?.time?.worldTime ?? 0;
        const live = Object.fromEntries(
          Object.entries(immuneTarget.actor.flags?.[MODULE_ID]?.abilityImmunity ?? {}).filter(([, until]) => typeof until === "number" && until > now),
        );
        await immuneTarget.actor.setFlag(MODULE_ID, "abilityImmunity", { ...live, [slug]: now + seconds });
        await mirrorImmunity({ targetActor: immuneTarget.actor, sourceActor: combatant.actor, item, window: secondsWindow(now + seconds, () => now) });
      } catch (err) {
        console.error(`${MODULE_ID} | #1688: recording ${item.name}'s immunity failed:`, err?.message);
      }
    },
  };
  const victims = candidate.victimIds ? candidate.victimIds.map((id) => combatantById(combat, id)).filter(Boolean) : null; // #2799: a `targets: "damaged"` rider's creatures
  return applyEventHistory({ combat, combatant, item, entry, target, damagedIds: candidate.damagedIds ?? [], victims, slug }, deps);
}

// --- #1700: Volcanic Purge ---------------------------------------------------------------------------------------

/**
 * #1687: applies a reviewed nearby-creature entry (npc-nearby-creature-apply.mjs holds the logic; this builds its
 * Foundry-touching deps from the helpers the precedent families use). `live` is the `nearbyCandidate` result.
 */
async function applyNpcNearbyCreature(combat, combatant, item, { entry, hit, count }) {
  const target = entry.rider ? combatantById(combat, hit.id) : null;
  const deps = {
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      return new DamageRollClass(`(${formula})[${damageType}]`).evaluate();
    },
    applyBasicSave: (roll, outcome, saveTarget) => applyBasicSaveDamage(roll, outcome, saveTarget, combatant, { rollOptions: areaDamageOptionsFor({ item }) }), // #3385: area iff the ability text says options:area-damage
    raiseCondition: async (actor, condition, value) => {
      const existing = actor.getCondition?.(condition) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      await actor.increaseCondition(condition, { value: existing ? value - current : value });
      return { applied: true };
    },
    createEffect: async (uuid) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(combatant, agentSelfEffectSource(combatant, item, effect, combatant))).ok; // #3445: every troop segment
      } catch (err) {
        console.error(`${MODULE_ID} | #1687: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    grantTempHp: writeLargerTempHp,
    endToggle: async (name) => endNamedToggle(combatant.actor, name, await proseDeps()), // #3234
  };
  return applyNearbyCreature({ combatant, item, entry, hit, target, count }, deps);
}

/**
 * #1760: applies a reviewed marked-target entry (npc-marked-target-apply.mjs orders the steps; this builds its
 * Foundry-touching deps). The caster's effect is created the way executeTargetedSelfEffectFeat creates a
 * character's mark (TokenMark bound to the foe's token, origin context, `agentSelfEffect` + `markTargetTokenUuid`
 * so removeMarksTargeting ends it when the foe is defeated or leaves and combat end sweeps it), plus the family's
 * own `markedBy` / `markCasterId` flags that tell this ability's marks apart. `live` is a `markedTargetCandidates` item.
 */
async function applyNpcMarkedTarget(combat, combatant, item, { entry, target, audience = [] }) {
  // The effect `effectUuid` bound to the foe's token on `recipient` (the caster or an ally); null when refused.
  const createFor = (recipient, effectUuid) => createNpcMarkEffect(combatant, item, recipient, target, {
    effectUuid, markSlug: entry.markSlug, ticket: "#1760", flags: { [MARKED_BY_FLAG]: entry.abilitySlug, [MARK_CASTER_FLAG]: combatant.id },
  });
  const deps = {
    createMark: () => createFor(combatant, entry.casterEffectUuid),
    createAllyMark: (ally) => createFor(ally, entry.allyEffect.uuid),
    // This ability's earlier marks by this caster on the caster and on every combatant (a former audience), but
    // not the ones just created and not a mark on this same foe (an ally already marked on it is kept).
    priorMarkIds: (newIds) => {
      const refs = [];
      for (const holder of combat.combatants) {
        if (!holder.actor) continue;
        for (const e of markEffectsToRemove(holder.actor.itemTypes?.effect ?? [], entry.abilitySlug, combatant.id)) {
          if (!newIds.includes(e.id) && e.flags?.[MODULE_ID]?.markTargetTokenUuid !== target.token?.uuid) refs.push({ actor: holder.actor, id: e.id });
        }
      }
      return refs;
    },
    removeEffects: async (refs) => {
      const byActor = new Map();
      for (const { actor: holder, id } of refs) byActor.set(holder, [...(byActor.get(holder) ?? []), id]);
      for (const [holder, ids] of byActor) await holder.deleteEmbeddedDocuments("Item", ids);
    },
    demoralize: async () => {
      if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return { status: "immune" };
      const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
      if (!outcome) return { status: "none" };
      const text = await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill);
      return { status: "done", text: `${outcome} (${text})` };
    },
  };
  return applyMarkedTarget({ combatant, item, entry, foe: target, allies: audience }, deps);
}

/**
 * #1761: applies a reviewed check-and-debuff entry to the live foes `targets`. A skill check is rolled ONCE and the
 * total compared to each target's own DC (the natural 1 / 20 step per target); each degree's outcomes then run
 * through the existing degree machinery (conditions with their tracked durations, granted effects) and the entry's
 * temporary-immunity window is recorded per target. An entry with no roll applies its `onUse` outcomes to every
 * target. A Demoralize entry runs the existing Demoralize check and applies its rider outcomes on a success.
 * `live` is a `checkAbilityCandidates` item.
 */
async function applyNpcCheckVsDc(combat, combatant, item, { entry, targets }) {
  if (entry.targets.mode === "self") return applyNpcSelfCheck({ combat, combatant, item, entry }, SELF_CHECK_HOST); // #3215
  if (entry.check?.kind === "recallKnowledge") return applyNpcRecallCheck({ combat, combatant, item, entry, target: targets[0] }, RECALL_CHECK_HOST); // #3266
  const now = () => globalThis.game?.time?.worldTime ?? 0;
  const nameOf = (t) => t.name ?? t.actor?.name ?? t.id;
  // The degree's conditions and effects, then its #1760 marks (a check-first mark is created on the caster, bound to the foe).
  const apply = async (target, outcomes) => {
    const text = [await applyNpcAbilityDegree(combat, combatant, item, target, toDegree(outcomes), { dc: null })];
    text.push(...(await applyMarkOutcomes({ combatant, item, target, outcomes }, MARK_HOST))); // #3268: replaces / endsOnCritHit / selection
    for (const fx of moduleEffectsOf(outcomes)) text.push(await runModuleEffectOutcome(combatant, item, target, fx)); // #3627: the module-built Off-Guard
    for (const step of stepsOf(outcomes)) text.push(await runStepOutcome(combat, combatant, target, step, STEP_CORE)); // #3267
    return text.filter((t) => t && t !== "no effect").join(", ") || "no effect";
  };
  const parts = [];
  if (entry.check === null) {
    for (const t of targets) parts.push(`${nameOf(t)}: ${await apply(t, outcomesFor(entry, "onUse"))}`);
    return { performed: true, text: `${item.name}: ${parts.join("; ")}`, tone: "success" };
  }
  if (entry.check.kind === "demoralize") {
    const target = targets[0];
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
    if (!outcome) return { performed: false };
    const base = await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill);
    const rider = outcomesFor(entry, outcome);
    const extra = rider.length ? await apply(target, rider) : null;
    const hit = HIT_TONES.has(outcome);
    return { performed: true, text: `${item.name}: ${nameOf(target)}: ${outcome} (${base}${extra ? `; ${extra}` : ""})`, tone: hit ? "success" : "failure" };
  }
  const rolled = await rollSkillTotal(combatant.actor, entry.check.skill);
  if (!rolled) return { performed: false };
  const dcOf = new Map(targets.map((t) => [t.id, t.actor?.saves?.[entry.check.dc]?.dc?.value]));
  const rolledTargets = targets.filter((t) => Number.isFinite(dcOf.get(t.id)));
  const degrees = degreesForTargets(rolled.total, rolled.natural, rolledTargets.map((t) => ({ id: t.id, dc: dcOf.get(t.id) })));
  let best = "failure";
  for (const { targetId, degree } of degrees) {
    const target = rolledTargets.find((t) => t.id === targetId);
    let text = "no effect";
    try {
      text = await apply(target, outcomesFor(entry, degree));
    } catch (err) {
      console.error(`${MODULE_ID} | #1761: applying ${item.name} to ${nameOf(target)} failed:`, err?.message);
      text = "FAILED -- apply by hand";
    }
    if (entry.oncePerCreaturePerDay) await recordDayUse(combatant.actor, target, entry.key, now()); // #3268: the day's use, whatever the result
    const window = immunityToWrite(entry, degree);
    if (window) await setNpcAbilityImmunityUntil(combat, item.id, target.id, now() + window.seconds);
    parts.push(`${nameOf(target)} (DC ${dcOf.get(target.id)}): ${CHECK_DEGREE_WORDS[degree]}, ${text}${window ? ", temporarily immune" : ""}`);
    if (HIT_TONES.has(degree)) best = "success";
  }
  return { performed: true, text: `${item.name} (${entry.check.skill} ${rolled.total}): ${parts.join("; ")}`, tone: best };
}

/** #1684: applies a reviewed drain (npc-drain-apply.mjs holds the logic; this builds its deps from the module's helpers). */
async function applyNpcDrain(combat, combatant, item, { entry, target, grabbed, dc }) {
  const deps = {
    rollCheck: (checkDc) => rollSkillAgainstDc(combatant.actor, "athletics", checkDc),
    conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }),
    applyCondition: (victim, slug, value) => applyConditionWithReactions(combat, victim, { slug, value }, { source: combatant }),
    kill: killCombatant,
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[${damageType}]`);
      await roll.evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: ${target.name ?? target.actor?.name ?? target.id} takes damage` });
      return roll;
    },
    applyDamage: async (roll, victim) => {
      await victim.actor.applyDamage({ damage: roll, token: victim.token });
      await applyDefeatIfReducedToZero(victim);
    },
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    grantTempHp: writeLargerTempHp,
    grantEffect: grantDrainEffect, // #2847
  };
  return applyDrain({ combatant, item, entry, target, grabbed, dc }, deps);
}

/** #2023: applies a reviewed grabbed-creature save ability (npc-grab-save-apply.mjs holds the logic; this builds its deps from the module's helpers). */
async function applyNpcGrabSave(combat, combatant, item, { entry, target }) {
  const hpTotal = (actor) => {
    const hp = actor?.system?.attributes?.hp;
    return (Number(hp?.value) || 0) + (Number.isFinite(hp?.temp) ? hp.temp : 0);
  };
  const deps = {
    rollSave: async (dc, descriptor = null) => {
      // #3377: Siphon Mind's Will save carries the ability's traits and the check's own roll options (the NPC-ability save the inline @Check button takes)
      const outcome = descriptor ? await rollNpcAbilitySave(combatant, target, item, { save: descriptor.save, dc, traits: descriptor.traits ?? [], rollOptions: descriptor.rollOptions ?? [] }) : await rollSaveWithReactions(combat, combatant, target, "fortitude", dc);
      return outcome ? { outcome } : null;
    },
    conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }),
    applyCondition: (victim, slug, value) => applyConditionWithReactions(combat, victim, { slug, value }, { source: combatant }),
    kill: killCombatant,
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[${damageType}]`);
      await roll.evaluate();
      return roll;
    },
    // The basic-save multiplier scales the roll (alter returns a new roll); `bypassResistance` reduces each applicable
    // resistance by up to that much for this application only (iwr-adjustments' view), never raising damage. `dealt` is
    // the HP actually lost; a hit that took the target to 0 counts its full rolled damage (overkill is still damage taken).
    applyDamage: async (roll, victim, { multiplier = 1, bypassResistance = 0 } = {}) => {
      const scaled = multiplier === 1 ? roll : await roll.alter(multiplier, 0);
      await scaled.toMessage?.({ flavor: `${item.name}: ${victim.name ?? victim.actor?.name ?? victim.id} takes damage` });
      const before = hpTotal(victim.actor);
      const args = { damage: scaled, token: victim.token };
      if (bypassResistance > 0) {
        const adjustments = [{ source: item.name, stackKey: item.name, kind: "resistanceReduction", amount: bypassResistance, types: ["physical", entry.damage.type], appliesTo: "creatures" }];
        await applyDamageWithResistanceBypass(victim.actor, args, adjustments); // #3546: the wrapper-safe path
      } else {
        await victim.actor.applyDamage(args);
      }
      await applyDefeatIfReducedToZero(victim);
      const after = hpTotal(victim.actor);
      let dealt = Math.max(0, before - after);
      if (after === 0 && Number.isFinite(scaled?.total)) dealt = Math.max(dealt, scaled.total);
      // #2368: bleed is persistent in the system (no HP now); the creature "takes" it once the bleed condition is on it (an immune one never gets it).
      // #3232: only `bleed` is gated: no grab-save entry has another persistent type today; generalise this the day one does.
      if ((entry.damage ?? entry.followup?.damage)?.type === "bleed" && dealt === 0) dealt = persistentDamageTaken(victim.actor, "bleed", scaled); // the roll's total is 0 for persistent damage (pf2e), so count the bleed condition and the dice
      return { dealt };
    },
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    healTarget: (victim, amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }, { target: victim }), // #3041: There, There heals the held creature
    applyEffect: async (victim, uuid) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(victim, agentSelfEffectSource(combatant, item, effect, victim))).ok; // #3479: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MODULE_ID} | #2023: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    applyUntilHealed: (victim, value, conditionSlug) => applyUntilHealed(victim, { source: untilHealedSource(combatant), value, conditionSlug }), // #2367, #2730: Gnaw's Clumsy (undefined: Drained)
    persistentAmount: (victim, type) => persistentAmountNow(victim.actor, type), // #3600: Blood Siphon's amount (persistent-now.mjs)
    applyPersistentAmount: (victim, { type, amount, multiplier }) => applyPersistentAmount(victim.actor, { type, amount, multiplier, token: victim.token, DamageRoll: CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"), flavor: `${item.name}: ${victim.name ?? victim.id} takes damage` }),
    applyPersistentNow: (victim, { types }) => applyPersistentNow(victim.actor, { types, token: victim.token }), // #3600: Tissue Siphon takes the persistent bleed now (persistent-now.mjs)
    exposeAffliction: async (victim, affliction) => applyExposure({ combatant, item, target: victim, afflictions: await afflictionDeps(combat) }, { affliction }), // #3377: the Vargouille's Kiss starts the reviewed disease (afflictions.mjs rolls the save)
    grantTempHp: (amount) => writeLargerTempHp(combatant.actor, amount), // #2367: the temp HP go to the user
    targetHasTrait, // #2367
    ...(entry.cardKind === "wardingShift" ? forcedMoveDepsFor(combat, combatant) : {}), // #3671: Warding Shift moves the ally and Steps
    // #2369: the Drain Blood variants (npc-drain-variants-apply.mjs): each held creature rolls its own save; the held list is read fresh at resolution.
    rollSaveFor: async (victim, dc) => {
      const outcome = await rollSaveWithReactions(combat, combatant, victim, "fortitude", dc);
      return outcome ? { outcome } : null;
    },
    heldTargets: () => currentGrabTargets(combat, combatant).map((g) => g.target).filter((t) => actorHasCondition(t.actor, "grabbed")),
    rollTotal: rollDiceTotal,
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
    // #2370: the Middenworm's restricted Quickened (npc-drain-variants-apply.mjs), read fresh at the moment it is created.
    round: () => combat.round,
    createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    now: () => globalThis.game?.time?.worldTime ?? 0, // #2795: the world clock (the 1-day immunity, Devour's minute)
    setImmunityUntil: (victim, seconds) => setNpcAbilityImmunityUntil(combat, item.id, victim.id, (globalThis.game?.time?.worldTime ?? 0) + seconds), // #2795: #1817's post-save immunity, recorded for every outcome
    ...mortalReflectionDeps({ combatant, item, effectSource: agentSelfEffectSource }), // #2372: Mortal Reflection (mortal-reflection.mjs): the Speed effect, the copy, the origin traits
    ...smotheringGraspDeps(), // #2371: Smothering Grasp (smothering-grasp.mjs): the Blinded effect, the Remaining Air, the breathes and already-Blinded reads
    ...drainRiderDeps({ combatant, rollTotal: rollDiceTotal }), // #2746: the Drainberry Bush's berry clusters, the Strangleroot's Blood Engorged, the hourly Drained decrease (drain-blood-riders.mjs)
  };
  if (VARIANT_ABILITIES.includes(entry.ability)) return applyDrainVariant({ combatant, item, entry, target }, deps); // #2369
  return afterAttachedDrain(combat, combatant, entry, await (entry.ability === "bloodDrain" ? applyBloodDrain : applyGrabSave)({ combatant, item, entry, target }, deps)); // #2367, #2738: a landed attached drain marks the attach drained
}

/** #2369: the injected steps of the Anophilex's Drain Blood rider (drain-blood-rider.mjs), built where a Strike has just hit. */
function drainBloodRiderDeps(combat, combatant) {
  return {
    rollSave: (target, dc) => rollSaveWithReactions(combat, combatant, target, "fortitude", dc),
    applyCondition: (target, slug, value) => applyConditionWithReactions(combat, target, { slug, value }, { source: combatant }),
    createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    whisper: whisperGmContent,
  };
}

// --- #984: prose-table NPC abilities ----------------------------------------

/** Depth counter: a summon sweep's own deletions fire updateCombat (the turn
 * index shifts); module.mjs's hook ignores those while this is above 0 so the
 * current combatant isn't handed a second turn. */
let summonRemovalDepth = 0;
export function isSummonRemovalRunning() {
  return summonRemovalDepth > 0;
}

/**
 * Deletes summoned combatants with their token and temporary actor, never
 * throwing (a failed deletion is logged by the helpers). The combatants go
 * first (so Foundry advances/keeps the turn pointer once, cleanly), then the
 * token and actor. Returns the display names removed.
 */
export async function removeSummonedCombatants(combat, minions) {
  const doomed = (minions ?? []).filter(Boolean);
  if (!doomed.length) return [];
  const info = doomed.map((c) => ({
    id: c.id,
    name: c.name ?? c.actor?.name ?? c.id,
    tokenId: c.tokenId ?? c.token?.id ?? null,
    actorId: c.actorId ?? c.actor?.id ?? null,
  }));
  summonRemovalDepth += 1;
  try {
    // #1069: a steed being removed (dismissed, expired, orphaned) first lets
    // its rider down -- no lockout (only destruction records one).
    await dismountRidersOf(combat, doomed, "dismissed");
    try {
      await combat.deleteEmbeddedDocuments("Combatant", info.map((i) => i.id));
    } catch (err) {
      console.warn(`${MODULE_ID} | #983: removing summoned combatants failed:`, err?.message);
    }
    for (const i of info) await deleteSummonedTokenAndActor(combat.scene, i.tokenId, i.actorId);
  } finally {
    summonRemovalDepth -= 1;
  }
  return info.map((i) => i.name);
}

/** #983: combat end -- every remaining summoned token and its temporary actor
 * is deleted (no corpse, no loot), before resolveCombat counts XP or converts
 * defeated hostiles. Never throws. */
export async function removeSummonedTokensAtCombatEnd(combat, minions) {
  const list = (minions ?? []).filter(Boolean);
  if (!list.length) return;
  summonRemovalDepth += 1;
  try {
    // #1069: a rider still mounted when the fight ends is returned to normal first.
    await dismountRidersOf(combat, list, "combat-end");
    for (const c of list) {
      await deleteSummonedTokenAndActor(combat.scene, c.tokenId ?? c.token?.id ?? null, c.actorId ?? c.actor?.id ?? null);
    }
  } finally {
    summonRemovalDepth -= 1;
  }
}

/**
 * #983: the summon lifetime sweep. Removes (combatant, token, temporary
 * actor) with a public line:
 *  - a summon whose game-clock `expiresAtWorldTime` has passed (read fresh);
 *  - every summon of a defeated summoner (the default PF2e rule -- none of
 *    Summon Steed, Spider Minions or Summon Aquatic Ally states an exception,
 *    so the dismissal applies to all three);
 *  - at a round start (`roundStart`), a slain summon -- no corpse, no loot.
 * It never runs while a minion is the current combatant (the turn driver
 * skips it first) and never throws.
 */
export async function sweepSummonLifetimes(combat, roundStart = false) {
  try {
    // #1648: active GM only (updateCombat/updateCombatant fire on every GM client).
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM) || !isModuleCombat(combat)) return;
    if (combat.combatant?.getFlag?.(MODULE_ID, "minionOf")) return;
    const worldTime = game.time?.worldTime ?? 0;
    let minions = Array.from(combat.combatants ?? []).filter((c) => c.getFlag?.(MODULE_ID, "minionOf"));
    // #1069: a destroyed steed (0 HP / defeated) lets its rider down at once and
    // records the lockout; a steed whose token vanished just dismounts the rider.
    for (const m of minions.filter((c) => c.getFlag?.(MODULE_ID, "mountOf"))) {
      if (!m.token) {
        await dismountRidersOf(combat, [m], "token-deleted");
        await removeSummonedCombatants(combat, [m]);
      } else if (!isLiveMinion(m)) {
        await onMountDestroyed(combat, m, { remove: removeSummonedCombatants });
      }
    }
    minions = minions.filter((c) => Array.from(combat.combatants ?? []).includes(c));
    const batches = { expired: [], orphaned: [], slain: [] };
    for (const m of minions) {
      const summoner = combatantById(combat, m.getFlag(MODULE_ID, "minionOf"));
      const expiry = summonRecordOf(m)?.expiresAtWorldTime;
      if (summonerIsGone(summoner)) batches.orphaned.push(m);
      else if (typeof expiry === "number" && worldTime >= expiry) batches.expired.push(m);
      else if (roundStart && !isLiveMinion(m)) batches.slain.push(m);
    }
    for (const [kind, list] of Object.entries(batches)) {
      if (!list.length) continue;
      const names = await removeSummonedCombatants(combat, list);
      const why = { expired: "fades away as its duration ends", orphaned: "vanishes with its summoner", slain: "is gone" }[kind];
      await announceSummon(combat, `<p><strong>${escHtml(names.join(", "))}</strong> ${why}.</p>`);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: summon lifetime sweep failed:`, err?.message);
  }
}

/** #983: updateCombatant hook body -- a summoner flagged defeated has its
 * summons dismissed in the same turn instead of lingering to the next turn
 * change. Ignores minions' own updates. */
export async function dismissSummonsOfDefeatedSummoner(combatant, changes) {
  try {
    if (changes?.defeated !== true) return;
    // #1648: active GM only (updateCombatant fires on every GM client).
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const combat = combatant.combat ?? combatant.parent;
    // #1069: the steed itself was destroyed -- dismount, lockout, remove.
    if (combatant.getFlag?.(MODULE_ID, "mountOf")) {
      if (combat) await onMountDestroyed(combat, combatant, { remove: removeSummonedCombatants });
      return;
    }
    if (combatant.getFlag?.(MODULE_ID, "minionOf")) return;
    // #1069: a defeated rider is let down before its steed is swept away with it.
    const steedTokenId = combatant.actor?.getFlag?.(MODULE_ID, "mount")?.mountTokenId;
    if (combat && steedTokenId) await dismount(combat, combatant, { reason: "rider-defeated", ignoreIds: [steedTokenId] });
    if (combat) await sweepSummonLifetimes(combat);
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: defeated-summoner cleanup failed:`, err?.message);
  }
}

/** #983: a creature summon (namedCreature / summonSpell): spawns beside the
 * summoner as a minion combatant, applies its adjustment and traits, strips
 * the loot spawnCreatures rolled, then removes the summoner's previous summon
 * of this ability when the ability replaces it (spawn first, so a failed
 * summon never costs the summoner its existing steed). A spawn or setup
 * failure rolls everything back and spends nothing. Spell slots are not
 * consumed -- the ability's own frequency governs. */
async function applyCreatureSummon(combat, combatant, item, descriptor, candidate) {
  const ref = candidate.creatureRef;
  if (!ref?.pack || !ref?.id) return { performed: false };
  const api = makeFoundryApi(combat.scene);
  const sourceDoc = await game.packs?.get(ref.pack)?.getDocument(ref.id);
  const keep = itemKeys(Array.from(sourceDoc?.items ?? []));
  const duration = descriptor.params.duration;
  const worldTime = game.time?.worldTime ?? 0;
  let spawned = null;
  try {
    spawned = await spawnSummonCreature(
      { pack: ref.pack, id: ref.id },
      {
        nearActorId: combatant.actor.id,
        disposition: sideCombatant(combat, combatant).token?.disposition ?? -1, // #3289
        summonerCombatantId: combatant.id,
        summonerActorUuid: combatant.actor.uuid ?? null,
        itemId: item.id,
        kind: "creature",
        expiresAtWorldTime: duration.seconds ? worldTime + duration.seconds : null,
        persistsUntil: duration.persistsUntil,
        summonerInitiative: typeof combatant.initiative === "number" ? combatant.initiative : null,
        accept: forbiddenSpotAccept(combat, combatant.token), // #1843: never beside the summoner inside a forbidden zone
      },
      { api, combat },
    );
    if (!spawned) return { performed: false };
    await applySummonAdjustments(spawned.actorId, {
      adjustment: descriptor.shape === "namedCreature" ? descriptor.params.adjustment : null,
      addTraits: descriptor.shape === "namedCreature" ? descriptor.params.addTraits : [],
    });
    await stripSummonLoot(spawned.actorId, { keep });
  } catch (err) {
    console.error(`${MODULE_ID} | #983: summoning ${ref.name} failed:`, err);
    if (spawned) await removeSummonedCombatants(combat, [combatantById(combat, spawned.combatantId)]);
    await whisperGmContent(`<p><strong>${escHtml(item.name)} (${escHtml(combatant.name)}):</strong> the summon failed (${escHtml(err?.message ?? err)}) -- no action spent.</p>`);
    return { performed: false };
  }
  if (duration.replacePrevious) {
    await removeSummonedCombatants(combat, summonsOfItem(combat, combatant.id, item.id, [spawned.combatantId]));
  }
  await announceSummon(
    combat,
    `<p><strong>${escHtml(combatant.name)}</strong> summons ${indefiniteArticle(ref.name)} <strong>${escHtml(ref.name)}</strong>!</p>`,
  );
  return { performed: true, text: `summoned ${indefiniteArticle(ref.name)} ${ref.name}`, tone: "success", summonedCombatantId: spawned.combatantId };
}

/**
 * #1069: Phantom Mount. Re-checks the gates against live state, derives the
 * steed's statistics from the summoner's own, spawns the stock steed beside the
 * summoner (as a mount-kind minion that persists until slain or dismissed),
 * overwrites it with the derived values, strips its starting loot, then mounts
 * the rider (mount.mjs). Any failure after the spawn removes the steed and
 * spends nothing (a GM whisper says so).
 */
async function applyMountSummon(combat, combatant, item, descriptor) {
  const ready = mountSummonReadiness(combat, combatant, descriptor);
  if (!ready.ok) return { performed: false };
  const { stats } = ready;
  const api = makeFoundryApi(combat.scene);
  const ref = await resolveSummonChoice(api, mountBaseChoice(descriptor));
  if (!ref) return { performed: false };
  const sourceDoc = await game.packs?.get(ref.pack)?.getDocument(ref.id);
  const keep = itemKeys(Array.from(sourceDoc?.items ?? []));
  const steedName = `${combatant.name}'s Phantom Steed`;
  let spawned = null;
  try {
    // The unreadable-clock waiver is spent as soon as the ability is used.
    if (ready.clockUnreadable) await combat.setFlag?.(MODULE_ID, "mountClockWaived", true);
    spawned = await spawnSummonCreature(
      { pack: ref.pack, id: ref.id },
      {
        nearActorId: combatant.actor.id,
        disposition: sideCombatant(combat, combatant).token?.disposition ?? -1, // #3289
        summonerCombatantId: combatant.id,
        summonerActorUuid: combatant.actor.uuid ?? null,
        itemId: item.id,
        kind: "mount",
        expiresAtWorldTime: null,
        persistsUntil: "untilSlainDismissed",
        summonerInitiative: typeof combatant.initiative === "number" ? combatant.initiative : null,
        recordExtras: { lockoutSeconds: descriptor.params.lockoutSeconds },
        accept: mountSpotAccept(mountSpotContext(combat, combatant)),
      },
      { api, combat },
    );
    if (!spawned) return { performed: false };
    await applyDerivedStats(spawned.actorId, stats, { name: steedName });
    await combat.scene?.tokens?.get?.(spawned.tokenId)?.update?.({ name: steedName });
    await stripSummonLoot(spawned.actorId, { keep });
    const mountCombatant = combatantById(combat, spawned.combatantId) ?? { id: spawned.combatantId, tokenId: spawned.tokenId, actorId: spawned.actorId };
    const mounted = await mountRider(combat, combatant, mountCombatant, stats);
    if (!mounted?.mounted) throw new Error(mounted?.reason ?? "the rider could not mount");
  } catch (err) {
    console.error(`${MODULE_ID} | #1069: summoning a Phantom Mount failed:`, err);
    if (spawned) await removeSummonedCombatants(combat, [combatantById(combat, spawned.combatantId)]);
    await whisperGmContent(`<p><strong>${escHtml(item.name)} (${escHtml(combatant.name)}):</strong> the summon failed (${escHtml(err?.message ?? err)}) -- no action spent.</p>`);
    return { performed: false };
  }
  await announceSummon(
    combat,
    `<p><strong>${escHtml(combatant.name)}</strong> summons a supernatural steed (<strong>${escHtml(steedName)}</strong>) and rides it!</p>`,
  );
  return { performed: true, text: `summoned a Phantom Steed (${describeNpcSummon(descriptor, { stats })})`, tone: "success", summonedCombatantId: spawned.combatantId };
}

/** #983: executes an npcSummon candidate. The item is re-read and re-parsed
 * (it may have changed since the vocabulary was built); a stale, spent or
 * failed one returns `{performed: false}` (nothing spent). On success the
 * usage card is posted and a frequency use spent. */
export async function executeNpcSummonCandidate(combat, combatant, candidate) {
  const actor = combatant?.actor;
  const item = actorActionItems(actor).find((i) => i.id === candidate.itemId);
  if (!item) return { performed: false };
  const descriptor = parseSummonAbility(item);
  if (!descriptor || descriptor.shape !== candidate.shape) return { performed: false };
  if (descriptor.frequency && !(descriptor.frequency.value > 0)) return { performed: false };
  const result =
    descriptor.shape === "conjuredObjects"
      ? await applyConjuredObjects(combat, combatant, item, descriptor)
      : descriptor.shape === "derivedMount"
        ? await applyMountSummon(combat, combatant, item, descriptor)
        : await applyCreatureSummon(combat, combatant, item, descriptor, candidate);
  if (!result.performed) return result;
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: posting ${item.name}'s usage card failed:`, err?.message);
  }
  if (item.system.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
  return { ...result, attacks: 0 };
}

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
  { move = stepToward, strike = rollAndApplyStrike, strikeAt = rollAndApplyStrikeAtVariant } = {},
) {
  let strikes = 0;
  let moves = 0;
  for (let action = 0; action < 2; action += 1) {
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

/** #983: executes a dismissSummon candidate (free): the summoner's summons
 * of that ability are removed. */
export async function executeDismissSummonCandidate(combat, combatant, candidate) {
  const targets = summonsOfItem(combat, combatant.id, candidate.itemId);
  if (!targets.length) return { performed: false };
  const names = await removeSummonedCombatants(combat, targets);
  await announceSummon(combat, `<p><strong>${escHtml(combatant.name)}</strong> dismisses ${escHtml(names.join(", "))}.</p>`);
  return { performed: true, text: `dismissed ${names.join(", ")}`, tone: "neutral", attacks: 0 };
}

/** #910: a feat candidate that turned out impossible at execution time
 * (item/effect/target/weapon gone, or effect creation failed) spends no
 * actions; its pick is dropped from this turn's persisted picks so the
 * model can't re-choose it in a loop. */
async function skipUnperformedFeat(combat, combatant, candidate, rationale = null) {
  const turnState = getAgentTurnState(combat, combatant.id);
  const picks = (turnState.maneuverPicks ?? []).filter(
    (p) =>
      !(
        p?.type === candidate.type &&
        // #1117: a Mythic Point spend pick is `<slug>:spend<k>`.
        (p.slug === candidate.slug || (candidate.mythicSpend && p.slug === `${candidate.slug}:spend${candidate.mythicSpend}`)) &&
        (p.targetId || null) === candidate.targetId
      ),
  );
  await setAgentTurnState(combat, combatant.id, { ...turnState, maneuverPicks: picks });
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  // #925: not an action taken, so not on the public turn card -- the GM
  // alone hears about it, with the model's rationale for the attempt.
  await whisperGmContent(
    `<p><strong>${esc(candidate.name ?? candidate.slug)} (${esc(combatant.name)}):</strong> could not be used -- no action spent.</p>` +
      (rationale ? `<p><em>${esc(rationale)}</em></p>` : ""),
  );
  noteAgentPhase(combat, combatant.id, "decision");
  seam.armAgentTimeout(combat, combatant);
  return getPendingAgentTurn(combat);
}

/** #910: Lunge -- "Make a Strike with a melee weapon, increasing your
 * reach by 5 feet for that Strike." The feat's own rule elements (a
 * toggleable `lunge` RollOption in the default "all" domain, plus an
 * ActiveEffectLike adding 5 ft to reach predicated on it) are switched on
 * for exactly this Strike, then off again. Rolled at the turn's current
 * MAP; counts as one attack. */
async function executeLunge(combat, combatant, candidate, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const distance = chebyshevSquares(combatant.token, target.token, gridSize);
  const action = lungeStrikeFor(combatant.actor, distance, gridDistanceFt);
  if (!action) return { performed: false };
  const actionSlug = action.item?.slug ?? action.slug ?? action.label;
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  await combatant.actor.toggleRollOption("all", "lunge", candidate.itemId, true);
  let outcome;
  try {
    outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement);
  } finally {
    await combatant.actor.toggleRollOption("all", "lunge", candidate.itemId, false);
  }
  return { performed: true, attacks: 1, strikeOutcomes: [outcome ?? null] };
}

/** #910: Sudden Charge -- "Stride twice. If you end your movement within
 * melee reach of at least one enemy, you can make a melee Strike against
 * that enemy." Two ordinary approach Strides (each stops at melee reach on
 * its own, so a second Stride after the first already arrived is a no-op),
 * then one melee Strike at the turn's current MAP if the target is now in
 * reach of a ready melee strike. Reports the attacks actually made. */
async function executeSuddenCharge(combat, combatant, target) {
  await strideByPosture(combat, combatant, "approach", target);
  if (combatant.isDefeated) return { performed: true, attacks: 0, strikeOutcomes: [] };
  await strideByPosture(combat, combatant, "approach", target);
  if (combatant.isDefeated || target.isDefeated) return { performed: true, attacks: 0, strikeOutcomes: [] };

  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const action = readyMeleeStrikeActions(combatant.actor).find(
    (a) => strikeInReach(combatant, target, a, gridSize, gridDistanceFt).inReach,
  );
  if (!action) return { performed: true, attacks: 0, strikeOutcomes: [] };
  const actionSlug = action.item?.slug ?? action.slug ?? action.label;
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement);
  return { performed: true, attacks: 1, strikeOutcomes: [outcome ?? null] };
}

/** #910: Twin Feint -- "Make one Strike with each of your two melee
 * weapons, both against the same target. The target is automatically
 * Off-Guard against the second attack. Apply your multiple attack penalty
 * to the Strikes normally." Neither the feat's rule elements (empty) nor
 * the system automate the Off-Guard, so it is added for the second Strike
 * only and removed right after -- unless the target was already Off-Guard,
 * which is left untouched. The second Strike is skipped if the first one
 * defeated the target. Reports the attacks actually made. */
async function executeTwinFeint(combat, combatant, target) {
  const pair = twinFeintStrikePair(combatant.actor);
  if (!pair) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!pair.every((a) => strikeInReach(combatant, target, a, gridSize, gridDistanceFt).inReach)) {
    return { performed: false };
  }
  const [first, second] = pair.map((a) => a.item?.slug ?? a.slug ?? a.label);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);

  const firstOutcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, first, mapIncrement);
  if (target.isDefeated) return { performed: true, attacks: 1, strikeOutcomes: [firstOutcome ?? null] };

  const addOffGuard = !actorHasCondition(target.actor, "off-guard");
  if (addOffGuard) await target.actor.increaseCondition("off-guard");
  let secondOutcome;
  try {
    secondOutcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, second, mapIncrement + 1);
  } finally {
    if (addOffGuard) await target.actor.decreaseCondition("off-guard", { forceRemove: true });
  }
  return { performed: true, attacks: 2, strikeOutcomes: [firstOutcome ?? null, secondOutcome ?? null] };
}

/** #947: a `strikePlus` feat -- "Make a [melee] Strike. If you hit and
 * deal damage, the target is <condition> ...". Uses the best ready strike
 * the feat allows (targetedStrikeActionFor), rolled at the turn's current
 * MAP through the ordinary Strike pipeline; counts as one attack. A
 * finisher rolls with the system's own `finisher:<suboption>` toggle on
 * (Precise Strike's finisher dice, the feat's Note), then loses panache --
 * the system doesn't remove it itself. The rider lands only on a hit that
 * really dealt damage (the target's HP + temp HP went down), with the
 * degree's own condition/duration through #915's condition helper, and
 * never on a target immune to the feat (its fear/mental/emotion traits) or
 * to the condition. No usable strike at execution time: nothing spent. */
async function executeTargetedStrikeFeat(combat, combatant, item, descriptor, target, { extraDice = 0, skipUse = false, mapExtra = 0, strikeFields = null } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!hasLineOfSight(combat, combatant.token, target.token)) return { performed: false };
  const distance = chebyshevSquares(combatant.token, target.token, gridSize);
  const action = strikeFields?.action ?? targetedStrikeActionFor(combatant.actor, descriptor, distance, gridDistanceFt); // #3163: a sequence step may name its Strike
  if (!action) return { performed: false };
  const finisher = (descriptor.traits ?? []).includes("finisher") ? finisherRollOption(item) : null;
  if ((descriptor.traits ?? []).includes("finisher") && !finisher) return { performed: false };

  // #1117: extra Mythic Point spend units become extra dice of weapon damage
  // for this one Strike -- a temporary effect carrying the system's own
  // DamageDice rule on `strike-damage`, removed once the Strike resolves. A
  // failure to create it happens before anything is spent: nothing performed
  // (the caller refunds the points).
  let extraDiceEffectId = null;
  if (extraDice > 0) {
    extraDiceEffectId = await createMythicExtraDiceEffect(combatant.actor, item, extraDice);
    if (!extraDiceEffectId) return { performed: false };
  }
  // #1118: a sequence posts the feat card / spends its use once itself.
  if (!skipUse) await spendTargetedFeatUse(item);
  const actor = combatant.actor;
  const actionSlug = action.item?.slug ?? action.slug ?? action.label;
  const mapIncrement = getAgentTurnState(combat, combatant.id).mapIncrement + mapExtra;
  const hpBefore = hitPointsOf(target.actor);
  let outcome = null;
  if (finisher) await actor.toggleRollOption("all", "finisher", item.id, true, finisher.suboption);
  try {
    outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement, strikeFields?.extras ?? null); // #3163
  } finally {
    if (finisher) await actor.toggleRollOption("all", "finisher", item.id, false);
    if (extraDiceEffectId) await removeMythicExtraDiceEffect(actor, extraDiceEffectId);
  }
  const gmLines = [];
  if (finisher) {
    // "you lose your panache immediately after performing a finisher"
    const panache = (actor.itemTypes?.effect ?? []).filter((e) => e?.slug === "effect-panache").map((e) => e.id);
    if (panache.length) {
      try {
        await actor.deleteEmbeddedDocuments("Item", panache);
      } catch (err) {
        console.error(`#947: removing panache after ${item.name} failed:`, err.message);
        gmLines.push("Panache could not be removed -- remove it by hand");
      }
    }
  }

  let rider = null;
  if (outcome === "success" || outcome === "criticalSuccess") {
    const degree = descriptor.params.degrees[outcome];
    const dealtDamage = hitPointsOf(target.actor) < hpBefore;
    if (!dealtDamage) {
      rider = "no damage, no effect";
    } else if (target.isDefeated) {
      rider = null;
    } else if (
      target.actor?.isImmuneTo?.(item) === true ||
      degree.conditions.some((c) => target.actor?.isImmuneTo?.(c.slug) === true)
    ) {
      rider = "immune";
    } else {
      try {
        rider = await applyNpcAbilityDegree(combat, combatant, item, target, degree);
      } catch (err) {
        console.error(`#947: ${item.name}'s rider failed:`, err.message);
        rider = "effect FAILED";
        gmLines.push(`${item.name}'s effect could not be applied -- apply by hand`);
      }
    }
  }
  const attackText = TARGETED_ATTACK_TEXT[outcome] ?? "no result";
  return {
    performed: true,
    attacks: 1,
    strikeOutcomes: [outcome ?? null],
    // #1859: whether the Strike really took HP off its target (Coordinated Charge reads it).
    strikeDamaged: [hitPointsOf(target.actor) < hpBefore],
    text: rider ? `${attackText}; ${rider}` : attackText,
    tone: outcome === "success" || outcome === "criticalSuccess" ? "success" : outcome ? "failure" : "neutral",
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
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
  if (!hasLineOfSight(combat, combatant.token, target.token)) return { performed: false };
  const distance = chebyshevSquares(combatant.token, target.token, gridSize);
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

/** #2317: the core collaborators rocketing-strafe-pistol.mjs gets (it never imports this file, #2388). */
const PISTOL_CORE = Object.freeze({ actorActionItems, npcMoveDescriptorFor, actionItemSlug, isAbilityRecharged, featGatingTraits, moverSpeedsOf, npcMoveBudget, planNpcMove, npcMoveStrikeActions, chebyshevSquares });

/** #2285: the core collaborators gunslinger-shot-feats.mjs gets (it never imports this file, #2388). */
const SHOT_FEAT_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, applyMisfire, getAgentTurnState, createZone, resolveImmuneUntil, HIT_TONES, REACH_EPSILON });

/** #2283: the core collaborators penetrating-fire.mjs gets (it never imports this file, #2388). */
const PENETRATING_FIRE_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, coverInputFor, resolveOpponent: resolveOpponentForTurn, hasLineOfSight, pf2eDistanceFeet, applyDefeatIfReducedToZero, withDialogsSuppressed, strikeUsable, HIT_TONES, REACH_EPSILON });

/** #2276: the core collaborators paired-shots.mjs gets (it never imports this file, #2388). */
const PAIRED_SHOTS_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, resolveShieldBlockForHit, resolveAllyProtection, applyDamageWithProtection, applyDefeatIfReducedToZero, HIT_TONES, REACH_EPSILON });

/** #2281: the core collaborators called-shot.mjs gets (it never imports this file, #2388). */
const CALLED_SHOT_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, REACH_EPSILON });

/** #2284: the core collaborators siegebreaker.mjs gets (it never imports this file, #2388). */
const SIEGEBREAKER_CORE = Object.freeze({ strideByPosture, rollAndApplyStrikeAtVariant, executeManeuverCandidate, getAgentTurnState, strikeUsable, chebyshevSquares });

/** #2251: the core collaborators trick-shot.mjs gets (it never imports this file, #2388). */
const TRICK_SHOT_CORE = Object.freeze({ getAgentTurnState, strikeUsable, withDialogsSuppressed, rollSharedDamageAndSaves, classDcOf, coverItemTokensForCombat, hasLineOfSight, pf2eDistanceFeet, REACH_EPSILON });

/** #2213: the core collaborators diabolic-impalement.mjs gets (it never imports this file, #2388). */
const DIABOLIC_IMPALEMENT_CORE = Object.freeze({ actionItemSlug, featGatingTraits, rollSkillAgainstDc, getAgentTurnState, applyBasicSaveDamage, whisperGmContent });

/** #2217: the core collaborators treasure-dive.mjs gets (it never imports this file, #2388). */
const HOARD_DIVE_CORE = Object.freeze({ rollSaveWithReactions, pushTokenStraight });

/** #2277: the core collaborators ostentatious-reload.mjs gets (it never imports this file, #2388). */
const OSTENTATIOUS_RELOAD_CORE = Object.freeze({ reloadOneInteract });

/** #3165: the core collaborators spellstrike-recharge-feats.mjs gets (it never imports this file, #2388). */
const RECHARGE_FEAT_CORE = Object.freeze({
  isSpellstrikeCharged, recordSpellstrikeCharge, stepToward, resolveOpponentForTurn, chebyshevSquares, hasLineOfSight, actionReachSquares, getAgentTurnState,
  twinStrikePair: twinFeintStrikePair, rollAndApplyStrikeAtVariant: (...args) => rollAndApplyStrikeAtVariant(...args), creaturesInShapeAt, rollSharedDamageAndSaves, pushTokenAway,
  isOpponent: (combat, me, c) => combatantOpponents(combat, me).some((o) => o.id === c.id),
  applyDefeat: (c) => applyDefeatIfReducedToZero(c),
  get DamageRoll() { return CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll") ?? CONFIG.Dice.rolls[0]; },
});

/** #3164: the core collaborators reload-composition-feats.mjs gets (it never imports this file, #2388): the Shove and Demoralize run through the module's own maneuver check and outcome. */
const RELOAD_COMPOSITION_CORE = Object.freeze({
  reloadOneInteract, spendFirearmRound, resolveOpponentForTurn, hasLineOfSight, chebyshevSquares, pf2eDistanceFeet, getAgentTurnState,
  mapModifier: computeManeuverMapModifier, itemModifier, rollSharedDamageAndSaves, classDcOf, pushTokenAway,
  shove: async (combat, combatant, target, modifiers) => {
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("shove", combatant, target, { modifiers }));
    return outcome ? { outcome, text: await applyManeuverOutcome("shove", combat, combatant, target, outcome) } : null;
  },
  demoralize: async (combat, combatant, target) => {
    if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return "immune";
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
    return outcome ? { outcome, text: await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill) } : null;
  },
});

/** #3958: the core collaborators battle-form-spells.mjs gets (it never imports this file, #2388); the globals are read at call time. */
const BATTLE_FORM_SPELL_CORE = Object.freeze({ castSpellEntry, fromUuid: (uuid) => fromUuid(uuid), user: () => game.user });

/** #3011: the core collaborators blast-attack-parity.mjs wraps for the AI Elemental Blast (it never imports this file, #2388). */
const BLAST_PARITY_CORE = Object.freeze({ lightFlatCheckMisses, withCoverBonus, preAttackAssist, applyOtherTriggeredReactions, resolveShieldBlockForHit });

/** #2272: the core collaborators npc-two-strike.mjs gets (it never imports this file, #2388). */
const TWO_STRIKE_CORE = Object.freeze({ detectableOpponents, hasLineOfSight, chebyshevSquares, unarmedStrikeActionFor, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, executeTwoUnarmedStrikes, applyConditionWithReactions, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, applyCondition: applyConditionWithReactions, conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }), kill: killCombatant });

/** #2831: the core collaborators word-of-advice.mjs gets (it never imports this file, #2388). */
const INFESTED_SHADOW_CORE = Object.freeze({ combatantOpponents, pf2eDistanceFeet, npcStrikeActions, actionItemSlug, featGatingTraits, placementDepsFor: (combat, user) => forcedMoveDepsFor(combat, user).reads, sceneTokens: (combat) => Array.from(combat.scene?.tokens?.contents ?? combat.scene?.tokens ?? []), getAgentTurnState, isHitOutcome, npcStrikeSeries, applyNpcAbilityDegree, afflictionDeps, applyExposure, whisperGmContent }); // #3743
const CONSUME_SOUL_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, npcStrikeActions, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, applyNpcSelfHeal, postNpcSelfUsage }); // #2832
const WORD_OF_ADVICE_CORE = Object.freeze({ combatantAllies, actorHasCondition, detectableOpponents, pf2eDistanceFeet, npcStrikeActions, inStrikeReach, bestMoveMode, strideByPosture, npcStrikeSeries, applyMoveBonusDamage, afterDamage: applyDefeatIfReducedToZero, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits });
/** #1949: the core collaborators ally-reaction-grants.mjs gets (it never imports this file, #2388). */
const ALLY_REACTION_GRANT_CORE = Object.freeze({ combatantAllies, actorHasCondition, actorIsSilenced, detectableOpponents, pf2eDistanceFeet, npcStrikeActions, inStrikeReach, getReactionUsed, markReactionUsed, hearsAndUnderstands, strideByPosture, npcStrikeSeries, statusModifier, actionItemSlug, featGatingTraits , allyAbilityEntries: seam.computeNpcSelfEntries, runAllyAbility: seam.executeNpcSelfCandidate, rankAbilities: (found) => buildNpcSelfVocabulary({ npcSelfEntries: found }) }); // #3735
/** #2846: the core collaborators npc-area-degree-execute.mjs gets (it never imports this file, #2388). */
/** #2382: the core collaborators npc-ended-by-execute.mjs gets (it never imports this file, #2388). */
export const ENDED_BY_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules, computeConePlacements, combatantAllies, getAgentTurnState, lastActionSatisfies, rollTotal: rollDiceTotal, applyFall: applyFallToCombatant, loseAirDeps: () => ({ startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null), announce: (html) => ChatMessage.create({ content: html }) }), interactCard: postInteractCard });
/** #3446: the afflictions deps (afflictionDeps) module.mjs hands to hazard-action-trigger.mjs, which cannot import this file (#2388). */
export const HAZARD_AFFLICTION_CORE = Object.freeze({ afflictions: afflictionDeps });
/** #2381: the core collaborators npc-ongoing-execute.mjs gets (it never imports this file, #2388). */
/** #2418: what smoke-cone-execute.mjs reads from the combat core. */
const SMOKE_CORE = Object.freeze({ isActiveGm: isActiveGmClient, isModuleCombat, rollSave: rollSaveWithReactions, saveAreaFor, applyDegree: applyNpcAbilityDegree, applyDefeat: applyDefeatIfReducedToZero });
/** #1991: what wall-of-fire-execute.mjs reads from the combat core (exported: module.mjs registers its hooks with it). */
export const WALL_OF_FIRE_CORE = Object.freeze({
  castSpellEntry, isActiveGm: isActiveGmClient, isModuleCombat, hasLineOfSight, gmCard: whisperGmContent, worldTime: () => globalThis.game?.time?.worldTime ?? 0,
  opponentsOf: combatantTargets, alliesOf: combatantAllies, applyBasicSaveDamage, chatLine: postPublicChat,
  rollDamage: async (formula) => { const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"); const roll = new DamageRollClass(formula); await roll.evaluate(); return roll; },
});
const ONGOING_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, getNpcAbilityImmunityUntil, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules, curseApplied: (effect, target) => postCurseCard(effect, target, curseCardDeps()), computeConePlacements, combatantAllies, fromUuid: (uuid) => globalThis.fromUuid(uuid) });
/** #2765: the core collaborators sound-mimicry.mjs gets (it never imports this file, #2388). */
const SELF_CHECK_HOST = Object.freeze({ rollSkillTotal, applyDegree: applyNpcAbilityDegree, setImmunity: setNpcAbilityImmunityUntil, findActiveStanceEffectId }); // #3215
const STEP_CORE = Object.freeze({ strideByPosture, immobilized: (actor) => actorHasAnyConditionOf(actor, IMMOBILIZING_CONDITION_SLUGS) }); // #3267
const MARK_HOST = Object.freeze({ createMark: createNpcMarkEffect }); // #3268
const RECALL_CHECK_HOST = Object.freeze({ recallKnowledge: runRecallKnowledge, applyDegree: applyNpcAbilityDegree, createMark: createNpcMarkEffect }); // #3266
const MIMICRY_CORE = Object.freeze({ combatantOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, actorHasCondition, rollSkillTotal, degreeVsDc, getNpcAbilityImmunityUntil, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules });
/** #2765: false-foe.mjs's core: the ongoing core plus the Deception roll and the target's own enemies. */
const FALSE_FOE_CORE = Object.freeze({ ...ONGOING_CORE, combatantAllies, rollSkillTotal, degreeVsDc });

/** #2381: the collaborators the ongoing-effect clock (ongoing-schedule.mjs scheduleDeps) gets: the table, a Will save rolled by the creature itself, the posted line and the GM whisper. */
export const ONGOING_SCHEDULE_CORE = Object.freeze({ loadTable: loadOngoingTable, table: getOngoingTable, rollSave: (combatant, descriptor) => rollNpcAbilitySave(combatant, combatant, null, { ...descriptor, rollOptions: [] }), setImmunity: setNpcAbilityImmunityUntil, post: (html) => ChatMessage.create({ content: html }), whisper: whisperGmContent }); // #2764: setImmunity
const AREA_DEGREE_CORE = Object.freeze({ combatantTargets, combatantAllies, computeConePlacements, rollSaveWithReactions, saveAreaFor, applyDegree: applyNpcAbilityDegree, applyDefeatIfReducedToZero, actionItemSlug, featGatingTraits });
export const SPELL_DEGREE_CORE = Object.freeze({ castSpellEntry, rollSaveWithReactions, applyDegree: applyNpcAbilityDegree, getImmunityUntil: getNpcAbilityImmunityUntil, markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker), heldMarker: (victim) => (victim.token?.document ?? victim.token)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null }); // #3988: the Escape marker of a row's hold; #3685: the core collaborators spell-degree-cast.mjs gets (it never imports this file, #2388)
/** #3481: the core collaborators npc-basic-burst-execute.mjs gets (it never imports this file, #2388). */
const BASIC_BURST_CORE = Object.freeze({ combatantTargets, combatantAllies, computeAreaPlacements, rollSaveWithReactions, saveAreaFor, applyBasicSaveDamage, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, whisperGmContent, strideByPosture, applyDegree: applyNpcAbilityDegree, computeConePlacements, createEffect: createTimedEffectFromRules, createZone, applyHpLoss: (combat, combatant, amount) => applyHpLoss(combatant?.actor, amount, { applyDefeat: () => applyDefeatIfReducedToZero(combatant) }), markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker) }); // #3828: the Escape record of a held condition; #3797: a selfHpLoss rider is HP loss; // #3718: a row's timed zone and the hold marker (the mist's flag); #3650: a cone mode; #3647: the riders (recharge, GM note, the Stride after); #3649: the failure riders

/** #2130: the core collaborators change-characters.mjs gets (it never imports this file, #2388). */
const CHANGE_CHARACTERS_CORE = Object.freeze({ isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, getAgentTurnState, maxActions: MAX_ACTIONS_PER_TURN, postPublicChat, whisperGmContent });

/** #2271: the collaborators blindheim-light.mjs needs (exported: module.mjs registers its updateToken hook with them). */
export const BLINDHEIM_CORE = Object.freeze({ rollSaveDetailed: rollNpcAbilitySaveDetailed, applyDegree: applyNpcAbilityDegree, applyConditionWithReactions, pf2eDistanceFeet, actionItemSlug, featGatingTraits, postUsage: postNpcSelfUsage, whisperGm: whisperGmContent, actionItems: actorActionItems });
/** #2981: the collaborators pleroma-spheres.mjs needs (it never imports this file, #2388); exported: module.mjs registers its hooks with them. */
export const PLEROMA_CORE = Object.freeze({
  isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, opponents: combatantOpponents, allies: combatantAllies, footprints: (combat, c) => otherCombatantFootprints(combat, c, combat.scene?.grid?.size ?? 100), lineOfSight: hasLineOfSight,
  creaturesInShapeAt, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, applyCondition: applyConditionWithReactions, kill: killCombatant,
  combatsOf: () => Array.from(game.combats ?? []), scenesOf: () => Array.from(game.scenes ?? []), actionItems: actorActionItems, whisperGm: whisperGmContent, postChat: postPublicChat,
});
export const AURA_ENTER_CORE = Object.freeze({ rollNpcAbilitySave, applyConditionWithReactions, scheduleConditionRemoval, recordNpcAbilityExpiry, removeTrackedCondition, pf2eDistanceFeet, auraCenterOf, isModuleCombat, isActiveGmClient, whisperGmContent }); // #2545: npc-aura-enter-hooks.mjs

/** #2316: the core collaborators combat-glide.mjs gets (it never imports this file, #2388). */
const GLIDE_CORE = Object.freeze({
  detectableOpponents, chebyshevSquares, pf2eDistanceFeet, planStrideToward, stepToward, postNpcSelfUsage,
  applyFallToCombatant, postNote: (text) => whisperGmContent(`<p>${text}</p>`),
});

installInstantBackup(Object.freeze({ getReactionUsed, resolveReactions, markReactionUsed })); // #2290: applyMisfire's reaction (it never imports this file, #2388)
installAllyReactions(Object.freeze({ rollAndApplyStrikeAtVariant })); // #2288: Instant Return's Strike (the module never imports this file, #2388)

/** #3256: the collaborators flyer-fall.mjs gets (it never imports this file, #2388). */
const FLYER_CORE = Object.freeze({
  applyFallToCombatant, postNote: (text) => whisperGmContent(`<p>${text}</p>`), rollSave: rollSaveWithReactions, moverSpeedsOf, hoverPreferred,
  isPlayerControlled: (c) => !isAgentEligible(c?.actor?.id, partyActorIds(), new Set([...(getRunState(c?.parent?.scene?.id)?.aiControlledActorIds ?? []), ...(isPartyMarkedAi(c) && c?.actor?.id ? [c.actor.id] : [])])),
});

/** #3256: the end of `combatant`'s turn (module.mjs's `pf2e.endTurn` hook, active GM only): an airborne flyer that used no Fly action this round falls. Never throws. */
export async function runFlyerFallAtEndOfTurn(combatant, combat = combatant?.combat) {
  await loadGlideTable(); // a Glide creature keeps its own rule, so the reviewed table must be loaded
  return flyerFallAtEndOfTurn(combatant, combat, FLYER_CORE);
}
export const runMountFallAtEndOfTurn = (combatant, combat = combatant?.combat) => groundMountsAtEndOfTurn(combat, combatant, FLYER_CORE); // #3614

/** #2316: the end of `combatant`'s turn (module.mjs's `pf2e.endTurn` hook, active GM only): a Desmohund aloft that did not Glide falls. Never throws. */
export async function runGlideFallAtEndOfTurn(combatant, combat = combatant?.combat) {
  await loadGlideTable(); // the turn may end before any offer loaded the reviewed table
  return glideFallAtEndOfTurn(combatant, combat, GLIDE_CORE);
}

/** #1118: the step executors of a `sequence` feat, bound to the executors that
 * already exist: movement (stepToward, #932), the system's skill-action macros
 * (runManeuverCheck, #909), Strike-plus (executeTargetedStrikeFeat, #933),
 * save outcomes (rollNpcAbilitySave + applyNpcAbilityDegree, #915/#935) and
 * timed conditions. Each returns `{ started, text, ... }` (started: false =
 * the step could not begin; nothing happened). Never throws a step's own
 * "cannot": those are `started: false`; real failures throw and the runner
 * reports and aborts. */
function sequenceStepExecutors(combat, combatant, item, descriptor) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const actor = combatant.actor;
  const conditionBlock = (conditions) => ({ none: false, conditions, penalties: [], immuneSeconds: null });
  const immuneTo = (target, conditions) =>
    target.actor?.isImmuneTo?.(item) === true || conditions.some((c) => target.actor?.isImmuneTo?.(c.slug) === true);
  const worldTime = () => globalThis.game?.time?.worldTime ?? 0;
  const gone = (target) => combatant.isDefeated || target.isDefeated;

  return {
    stride: async (step, { target }) => {
      if (gone(target)) return { started: false, text: "no target to Stride toward" };
      const before = chebyshevSquares(combatant.token, target.token, gridSize);
      const moved = await stepToward(combat, combatant, target, before, { maxFeet: step.maxFeet ?? null });
      if (moved === "no-speed" || moved === "no-route" || moved === "blocked") return { started: false, text: `cannot Stride (${moved})` };
      const after = chebyshevSquares(combatant.token, target.token, gridSize);
      const text = moved === "already-there" ? "already adjacent" : "strides";
      if (gone(target) || moved === "disrupted") return { started: true, stop: true, text: `${text}; movement disrupted` };
      if (step.endAdjacent === true && after > MELEE_REACH_SQUARES) return { started: true, stop: true, text: `${text}, ends out of reach` };
      return { started: true, text };
    },

    skillCheck: async (step, { target, dc }) => {
      if (gone(target)) return { started: false, text: "no target" };
      if (!hasLineOfSight(combat, combatant.token, target.token)) return { started: false, text: "target not visible" };
      // Feint: "You are within melee reach of the target you attempt to Feint." #1877: a step that carries its own
      // `rangeFeet` (Pistol Twirl: the weapon's first range increment) Feints at that range instead, and the range
      // test below is then the only distance rule. No existing Feint step sets `rangeFeet`.
      if (step.action === "feint" && step.rangeFeet === undefined && chebyshevSquares(combatant.token, target.token, gridSize) > MELEE_REACH_SQUARES) {
        return { started: false, text: "not within melee reach to Feint" };
      }
      if (step.rangeFeet !== undefined && !(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= step.rangeFeet)) {
        return { started: false, text: "out of range" };
      }
      const skills = [step.skill, step.alternateSkill].filter(Boolean);
      const skill = skills.sort((a, b) => (actor.skills?.[b]?.mod ?? -Infinity) - (actor.skills?.[a]?.mod ?? -Infinity))[0] ?? step.skill;
      const dcValue =
        step.against === "perceptionDC"
          ? (target.actor?.getStatistic?.("perception")?.dc?.value ?? target.actor?.perception?.dc?.value ?? null)
          : dc;
      if (!Number.isFinite(dcValue)) return { started: false, text: "no DC" };
      let outcome;
      if (step.action) {
        outcome = await runManeuverCheck(step.action, combatant, target, { skill, dc: dcValue });
      } else {
        const roll = await actor.skills?.[skill]?.roll?.({ dc: { value: dcValue }, skipDialog: true, createMessage: true });
        outcome = typeof roll?.degreeOfSuccess === "number" ? DEGREE_OUTCOMES[roll.degreeOfSuccess] : null;
      }
      if (!outcome) return { started: false, text: `${skill} check gave no result` };
      // #1860: Feint's Off-Guard is a melee-only timed effect (feint-off-guard-effect.mjs).
      const feintFx = step.offGuardAgainst ? await applyFeintOffGuard({ offGuardAgainst: step.offGuardAgainst, outcome, actor, target: target.actor, sourceName: item.name }) : null;
      const conditions = feintFx ? [] : outcome === "criticalSuccess" ? (step.onCriticalSuccess ?? step.onSuccess) : outcome === "success" ? step.onSuccess : [];
      let applied = feintFx?.text ?? "";
      if (conditions.length && !immuneTo(target, conditions)) {
        applied = await applyNpcAbilityDegree(combat, combatant, item, target, conditionBlock(conditions));
      } else if (conditions.length) {
        applied = "immune";
      }
      const note = outcome === "criticalFailure" ? step.onCriticalFailure?.approximate : undefined;
      const noteText = note ? [].concat(note).map((a) => a.text).filter(Boolean).join(" ") : "";
      return {
        started: true,
        outcome,
        text: `${step.action === "feint" ? "Feint" : skill}: ${outcome}${applied ? ` (${applied})` : ""}`,
        ...(noteText ? { gmNote: `${item.name}: ${noteText}` } : {}),
      };
    },

    strike: async (step, { target, state, steps, index }) => {
      // #3163: the Strike-sequence feats' step fields (a named weapon, a skipped step, a bonus, a held MAP); a plain step is unchanged.
      const fields = sequenceStrikeFields(step, { actor, state, steps, index, turn: getAgentTurnState(combat, combatant.id), distanceSquares: chebyshevSquares(combatant.token, target.token, gridSize), gridDistanceFt });
      if (fields.skip) return { started: true, silent: true, text: fields.skip };
      if (fields.abort) return { started: false, text: fields.abort };
      const result = await executeTargetedStrikeFeat(combat, combatant, item, sequenceStrikeDescriptor(step), target, {
        extraDice: step.extraDice ?? 0,
        skipUse: true,
        mapExtra: (step.mapIncrement ?? 0) + (state.attacksMade ?? 0) + fields.mapAdjust,
        strikeFields: fields,
      });
      if (!result?.performed) return { started: false, text: "no Strike possible" };
      state.attacksMade = (state.attacksMade ?? 0) + (result.attacks ?? 0);
      fields.settle(result);
      await endFeintOffGuard(target.actor, actor); // #1860: the Strike is the "next melee attack"
      return { started: true, ...result };
    },

    save: async (step, { target, dc }) => {
      if (gone(target)) return { started: false, text: "no target" };
      if (immuneTo(target, []) || worldTime() < getNpcAbilityImmunityUntil(combat, item.id, target.id)) {
        return { started: false, text: "target is temporarily immune" };
      }
      if (step.rangeFeet !== undefined && !(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= step.rangeFeet)) {
        return { started: false, text: "out of range" };
      }
      const stepDc = step.dc !== undefined ? resolveFeatDC(actor, step.dc) : dc;
      if (!Number.isFinite(stepDc)) return { started: false, text: "no DC" };
      const outcome = await rollNpcAbilitySave(combatant, target, item, {
        save: step.save,
        dc: stepDc,
        traits: item.system?.traits?.value ?? [],
        rollOptions: [],
      });
      if (!outcome) return { started: false, text: `${step.save} save gave no result`, gmNote: `${target.name}: no save result -- resolve ${item.name} by hand` };
      if (step.immuneSeconds) await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime() + step.immuneSeconds);
      const block = step.degrees?.[outcome];
      const applied = block ? await applyNpcAbilityDegree(combat, combatant, item, target, { penalties: [], immuneSeconds: null, ...block }, { dc: stepDc }) : "no effect";
      return { started: true, outcome, text: `${step.save} DC ${stepDc}: ${outcome} (${applied})` };
    },

    applyEffect: async (step, { target }) => {
      if (gone(target)) return { started: false, text: "no target" };
      if (step.rangeFeet !== undefined && !(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= step.rangeFeet)) {
        return { started: false, text: "out of range" };
      }
      const conditions = step.conditions.map((c) => ({ ...c, durationSeconds: step.durationSeconds }));
      if (conditions.length && immuneTo(target, conditions)) return { started: true, text: "immune" };
      const applied = conditions.length ? await applyNpcAbilityDegree(combat, combatant, item, target, conditionBlock(conditions)) : "no effect";
      return { started: true, text: applied };
    },
  };
}

/** #1855: an imprisoned creature's turn (Imprison Foe). Its turn is skipped:
 * the end-of-turn Will save runs for it at the DC stored on its removed-from-
 * play marker, one chat card reports it, the outcome shortens or ends the
 * marker (ending it returns the token through the deleteItem hook), and the
 * turn advances. Active GM only; guarded so a repeated updateCombat for the
 * same turn does nothing more. A marker without a stored DC (made before
 * #1855) skips the turn without a save and says so. Resolves true when the
 * turn was skipped (or already had been); never throws. */
export async function runImprisonedTurnStart(combat) {
  if (!isActiveGmClient()) return false;
  const combatant = combat?.combatant;
  if (!combatant?.actor || combatant.isDefeated) return false;
  let skipped = false;
  try {
    const effect = Array.from(combatant.actor.itemTypes?.effect ?? []).find((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG]);
    if (!effect) return false;
    const key = { combatantId: combatant.id, round: combat.round, turn: combat.turn };
    const handled = combat.getFlag?.(MODULE_ID, "imprisonTurnHandled");
    if (handled && handled.combatantId === key.combatantId && handled.round === key.round && handled.turn === key.turn) return true;
    await combat.setFlag?.(MODULE_ID, "imprisonTurnHandled", key);
    skipped = true;
    const flag = effect.flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG];
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
    const name = esc(combatant.name);
    let line;
    if (!Number.isFinite(flag.dc)) {
      line = `${name} is imprisoned and its turn is skipped. The end-of-turn Will save is unavailable (this imprisonment predates the stored save DC): the GM can end the effect by hand.`;
    } else {
      const imprisoner = combatantById(combat, flag.imprisonerId) ?? combatant;
      const outcome = await rollSaveWithReactions(combat, imprisoner, combatant, "will", flag.dc, {});
      const total = durationSecondsOf(effect.system?.duration);
      const remaining = Number.isFinite(effect.remainingDuration?.remaining) ? effect.remainingDuration.remaining : (total ?? NaN);
      const result = imprisonTurnOutcome(outcome, remaining);
      let effectText = "the imprisonment is unchanged";
      if (!outcome) effectText = "the save gave no result, so the imprisonment is unchanged";
      else if (result.action === "end") {
        await combatant.actor.deleteEmbeddedDocuments("Item", [effect.id]);
        effectText = "the imprisonment ends and it returns";
      } else if (result.action === "shorten") {
        const shorter = shortenedDuration(effect.system?.duration, ROUND_SECONDS);
        if (shorter) {
          await effect.update({ "system.duration": shorter });
          effectText = `the imprisonment is shortened by 1 round (${result.remainingSeconds} seconds left)`;
        }
      }
      line = `${name} is imprisoned and its turn is skipped. End-of-turn Will save vs DC ${flag.dc}: ${esc(outcome ?? "no result")}; ${effectText}.`;
    }
    await ChatMessage.create({ content: `<p>${line}</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #1855: imprisoned turn failed:`, err?.message);
  }
  if (skipped) {
    try {
      await combat.nextTurn();
    } catch (err) {
      console.error(`${MODULE_ID} | #1855: advancing past an imprisoned turn failed:`, err?.message);
    }
  }
  return skipped;
}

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
 * #1859: an ally's Coordinated Charge Stride. Walks it toward `struck`
 * through the module's own movement path (stepToward: wall-aware route,
 * terrain, occupancy, movement reactions), refusing any Stride that would not
 * end closer. The reaction is spent once the Stride happened (a disrupted one
 * included); a Stride that cannot be made spends nothing. Never throws.
 * Returns `{ performed, disrupted? }`.
 */
export async function executeCoordinatedChargeReaction(combat, chosen, struck = chosen?.ctx?.struck) {
  const reactor = chosen?.reactor;
  if (!reactor?.token || !struck?.token || reactor.isDefeated) return { performed: false };
  if (getReactionUsed(combat, reactor.id, combat.round)) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  let moved;
  try {
    moved = await stepToward(combat, reactor, struck, chebyshevSquares(reactor.token, struck.token, gridSize), { requireCloser: true });
  } catch (err) {
    console.error(`${MODULE_ID} | #1859: ${reactor.name}'s Coordinated Charge Stride failed:`, err?.message ?? err);
    return { performed: false };
  }
  if (moved !== "moved" && moved !== "disrupted") return { performed: false };
  await markReactionUsed(combat, reactor.id, combat.round);
  return { performed: true, ...(moved === "disrupted" ? { disrupted: true } : {}) };
}

/**
 * #1859: raises Coordinated Charge's reaction after the sequence resolves.
 * Does nothing unless the trigger fired (`coordinatedChargeTriggered`); then
 * offers the Stride to each qualifying ally through the reaction framework
 * (initiative order, one reaction each, the hybrid decision for AI allies, the
 * player prompt for player-character allies). `hooks` are resolveReactions'
 * test seams. Returns what ran.
 */
export async function raiseCoordinatedCharge(combat, user, struck, result, hooks = {}) {
  if (!coordinatedChargeTriggered(user, struck, result, combat)) {
    // #1859: a silent skip made the 0.134.79 live failure unreadable; say why nothing was raised.
    console.debug(`${MODULE_ID} | #1859: Coordinated Charge not raised (outcome ${result?.strikeOutcomes?.at?.(-1) ?? "none"}, damaged ${result?.strikeDamaged?.at?.(-1) ?? "unknown"})`);
    return [];
  }
  const options = collectCoordinatedChargeOptions(combat, user, struck, { ownersFor: hooks.ownersFor ?? null });
  console.debug(`${MODULE_ID} | #1859: Coordinated Charge raised: ${options.length} ally option(s) for ${struck.name}`);
  if (!options.length) return [];
  return resolveReactions(
    combat,
    { trigger: "coordinatedCharge", mover: user, options },
    (chosen) => executeCoordinatedChargeReaction(combat, chosen, struck),
    hooks,
  );
}

/** #947: a targeted feat with no selfEffect (feat-action-shapes.mjs).
 * Re-parses the item and re-resolves the target under the detection filter
 * every executor uses; the turn gates were re-checked when
 * applyAgentDecision rebuilt the vocabulary. Returns `{ performed, attacks,
 * ... }` like every feat executor. */
export async function executeTargetedActionFeat(combat, combatant, candidate) {
  const item = findFeatItem(combatant.actor, candidate.itemId);
  const descriptor = item ? parseTargetedFeat(item) : null;
  if (!descriptor) return { performed: false };
  const target = isSelfSequence(descriptor.params) ? combatant : resolveOpponentForTurn(combat, combatant, candidate.targetId); // #3338: Sacred Defense is on the actor itself
  if (!target) return { performed: false };
  // #1120: the offer is re-checked against the live state (the aura may have gone
  // down since the list was built); nothing is spent when it no longer holds.
  if (descriptor.requires && !kineticImpulseRequirementsHold(combatant.actor, descriptor, { round: combat.round })) return { performed: false };
  let junctionNote = null;
  let junctionDone = false;
  let junctionFired = false;
  const run = async (extraDice = 0) => {
    // #1120: the impulse junction resolves BEFORE the impulse's other effects, once.
    if (descriptor.requires && !junctionDone) {
      junctionDone = true;
      const j = await runKineticJunctionStep(combat, combatant, item, descriptor);
      junctionNote = j?.note ?? null;
      junctionFired = !!j && j.skipped !== "unavailable";
    }
    const result = await runShape(extraDice);
    if (!result) return result;
    return { ...result, ...(junctionNote ? { gmNote: [result.gmNote, junctionNote].filter(Boolean).join("\n") } : {}), ...(junctionFired ? { junctionFired: true } : {}) };
  };
  const runShape = (extraDice = 0) => {
    if (descriptor.shape === "strikePlus") return executeTargetedStrikeFeat(combat, combatant, item, descriptor, target, { extraDice });
    if (descriptor.shape === "twoUnarmedStrikes") return executeTwoUnarmedStrikes(combat, combatant, item, descriptor, target);
    if (descriptor.shape === "threeRangedStrikes") return executeThreeRangedStrikes({ combat, combatant, item, descriptor, target }, THREE_RANGED_CORE);
    if (descriptor.shape === "targetEffect") return executeTargetEffectFeat(combat, combatant, item, descriptor, target);
    if (descriptor.shape === "sequence") return executeSequenceFeat(combat, combatant, item, descriptor, target);
    return { performed: false };
  };
  // #1117: a feat with reviewed Mythic Point metadata only runs at a spend
  // level it offered; a feat without it never runs at one.
  if (!descriptor.mythic) return candidate.mythicSpend ? { performed: false } : run();
  return executeMythicSpendFeat(combatant, candidate, descriptor, run);
}

/** #1120: the junction step for an impulse that is about to resolve -- never
 * throws; a failure is logged and the impulse still resolves. */
async function runKineticJunctionStep(combat, combatant, item, descriptor) {
  try {
    const junctions = await resolveKineticJunctions(combatant.actor);
    return await runJunction({
      combatant,
      impulse: { element: impulseElementOf(descriptor.traits), cost: descriptor.cost },
      round: combat.round,
      deps: {
        junctions,
        applyEffect: async (d) => {
          const effect = await fromUuid(d.effectUuid);
          if (typeof effect?.toObject !== "function") return false;
          await combatant.actor.createEmbeddedDocuments("Item", [agentSelfEffectSource(combatant, item, effect)]);
          return true;
        },
      },
    });
  } catch (err) {
    console.error("#1120: the junction step failed:", err.message);
    return { applied: false };
  }
}

/** #1389: Distracting Spellstrike's Feint, "immediately before making the
 * Strike" -- the existing Feint skill-check step (Scout's Charge's, Deception
 * only: the Stealth swap is that feat's own), the basic Feint effects only. */
async function spellstrikeFeint(combat, combatant, item, target) {
  const step = { ...SCOUTS_CHARGE_PARAMS.steps[1] };
  delete step.alternateSkill;
  try {
    return await sequenceStepExecutors(combat, combatant, item, {}).skillCheck(step, { target });
  } catch (err) {
    console.warn("#1389: the Distracting Spellstrike Feint failed:", err?.message ?? err);
    return { started: false, text: "Feint failed" };
  }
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
      await castSpellEntry(combatant, entry, spell, { target: { document: targets[0].token }, createMessage: true });
    } catch (err) {
      await recordSpellstrikeCharge(combat, combatant.id, true);
      console.error(`#1389: casting ${spell.name} for Spellstrike failed:`, err?.message ?? err);
      return noop;
    }
    if (second) {
      // The daily use is spent once the first spell is cast; a failed second cast cannot refund the first slot (#1873).
      await spendTargetedFeatUse(featNow.item);
      try {
        await castSpellEntry(combatant, second.entry, second.spell, { target: { document: targets[0].token }, createMessage: true });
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
        applyDamage: (target, roll) => target.actor.applyDamage({ damage: roll, token: target.token }),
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
      (o) => o.id !== target.id && o.token && pf2eDistanceFeet(target.token, o.token, gridSize, gridDistanceFt) <= 5 && hasLineOfSight(combat, target.token, o.token),
    );
    for (const victim of victims) {
      try {
        const roll = new DamageRollClass(`${damage}[${damageType}]`);
        await roll.evaluate();
        await victim.actor.applyDamage({ damage: roll, token: victim.token });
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
async function executeSpellstrikeSupportMarked(combat, combatant, candidate) {
  const noop = { performed: false };
  const actor = combatant.actor;
  if (candidate.kind === "spellstrikeRecharge") {
    if (isSpellstrikeCharged(combat, combatant.id)) return noop;
    const feats = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
    if (candidate.slug === "recharge-spellstrike") {
      if (!feats.some((i) => i?.slug === "spellstrike")) return noop;
      await recordSpellstrikeCharge(combat, combatant.id, true);
      return { performed: true, attacks: 0, text: "Spellstrike recharged", tone: "success" };
    }
    const item = feats.find((i) => i?.id === candidate.itemId);
    if (!item || findMagusFeat(item)?.kind !== "rapidRecharge" || !(item.system?.frequency?.value > 0)) return noop;
    await spendTargetedFeatUse(item);
    await recordSpellstrikeCharge(combat, combatant.id, true);
    return { performed: true, attacks: 0, text: `${item.name}: Spellstrike recharged`, tone: "success" };
  }
  if (RECHARGE_FEAT_KINDS.has(candidate.kind)) { // #3165: Running Recharge, Recharging Flurry, Spell Crash
    const item = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].find((i) => i?.id === candidate.itemId);
    if (!item || findMagusFeat(item)?.kind !== candidate.kind || candidate.slug !== `spellstrike:${item.slug}`) return noop;
    return executeRechargeFeat(combat, combatant, candidate, { item }, RECHARGE_FEAT_CORE);
  }
  if (candidate.kind === "magusAnalysis") return executeMagusAnalysis(combat, combatant, candidate);
  if (candidate.kind === "maelstromFlow") return executeMaelstromFlow(combat, combatant, candidate, { spendUse: spendTargetedFeatUse }); // #2242
  if (candidate.kind !== "cascadingRay") return noop;

  const featNow = spellstrikeFeatNow(combat, combatant, candidate);
  if (!featNow || featNow.magusFeat?.kind !== "cascadingRay") return noop;
  const last = featureContextFor(combat, combatant).lastSpellstrike;
  if (!last || last.hit !== true) return noop;
  const damaged = new Set(last.targetIds ?? []);
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target || target.isDefeated || damaged.has(target.id)) return noop;
  if (!hasLineOfSight(combat, combatant.token, target.token)) return noop;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= CASCADING_RAY_RANGE_FEET)) return noop;
  const entry = actor.spellcasting?.contents?.find((e) => e.id === last.entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === last.spellId);
  const energy = (last.damageTypes ?? []).find((t) => CASCADING_RAY_ENERGY.has(t));
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  if (!spell || !energy || !DamageRollClass || !spell.rollAttack) return noop;

  const rank = spellstrikeRayRank(actor, spell, last.spellRank);
  const attackNumber = Math.min((last.mapVariant ?? 0) + 1, 3);
  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
  try {
    await spell.rollAttack(null, attackNumber, { target: target.actor, createMessage: true });
    const attackMessage = game.messages.contents.at(-1);
    const outcome = attackMessage?.flags?.pf2e?.context?.outcome ?? null;
    playAttackSpellSound(outcome, { damageType: energy });
    let text = `${energy} ray: ${outcome ?? "no result"}`;
    if (outcome === "success" || outcome === "criticalSuccess") {
      const roll = await rollForActor(combatant.actor, new DamageRollClass(`${Math.max(rank, 1)}d${last.fromSlot ? 8 : 4}[${energy}]`)); // #2863
      const crit = outcome === "criticalSuccess" && !immuneToCriticalHits(target.actor);
      const final = crit ? await roll.alter(2, 0) : roll;
      await target.actor.applyDamage({ damage: final, token: target.token, outcome });
      await applyDefeatIfReducedToZero(target);
    }
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [],
      results: [{ targetId: target.id, text, tone: outcome === "success" || outcome === "criticalSuccess" ? "success" : "failure" }],
      gmNote: outcome ? null : `${candidate.name ?? "Cascading Ray"}: no attack result -- resolve the ray by hand`,
    };
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck, "flags.pf2e.settings.showDamageDialogs": prevShowDamage });
  }
}

/**
 * #1390: Reloading Strike, Running Reload, Phalanx Breaker and Warning Shot (firearm-state.mjs GUNSLINGER_FEATS).
 * Everything is re-read now (a reaction or an earlier action may have changed it): the feat's pinned text and
 * Requirements, the weapon (still wielded, still loaded or reloadable), the ammunition and the target. A pick that
 * no longer holds returns `performed: false` and spends nothing.
 *  - Reloading Strike: the Strike (the other hand's one-handed melee weapon, or unarmed when that hand is empty) at
 *    the turn's multiple attack penalty, then one Interact to reload -- no free hand needed, no reactions -- even
 *    when the Strike misses.
 *  - Running Reload: a Stride toward the foe, then one Interact to reload (a Step and a Sneak are not modeled).
 *  - Phalanx Breaker: a ranged Strike with the two-handed weapon at the current penalty (the system spends the
 *    round), then on a hit the target is pushed 10 feet (20 on a critical hit); if the push meets an obstacle it
 *    takes bludgeoning damage equal to half the shooter's level.
 *  - Warning Shot: the firearm fires into the air (one round, spent here because no Strike roll spends it) and the
 *    shooter Demoralizes the foe at up to the weapon's maximum range; the macro's language penalty needs a roll
 *    option this module never sets, so there is none. It has no attack trait, so it adds no attack penalty.
 */
export async function executeGunslingerFeat(combat, combatant, candidate) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const now = gunslingerFeatNow(combat, combatant, candidate);
  if (!now) return noop;
  const kind = now.feat.kind;
  if (kind === "ostentatiousReload") return executeOstentatiousReload(combat, combatant, candidate, now, OSTENTATIOUS_RELOAD_CORE); // #2277: no target
  if (RELOAD_COMPOSITION_KINDS.has(kind)) return executeReloadCompositionFeat(combat, combatant, candidate, now, RELOAD_COMPOSITION_CORE); // #3164: Clear a Path, Raconteur's Reload, Spinning Crush
  if (kind === "trickShot") return executeTrickShot(combat, combatant, candidate, now, TRICK_SHOT_CORE); // #2251: the Strike is at an object, no target
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target || target.isDefeated || !hasLineOfSight(combat, combatant.token, target.token)) return noop;
  const squares = chebyshevSquares(combatant.token, target.token, gridSize);
  const feet = pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt);
  const strikerSlugOf = (a) => a.item?.slug ?? a.slug ?? a.label;

  if (kind === "reloadingStrike") {
    const setup = reloadingStrikeSetups(actor).find((s) => s.firearm.id === candidate.weaponId);
    if (!setup || !reloadsWithOneInteract(actor, setup.firearm)) return noop;
    const striker = readyMeleeStrikeActions(actor).find(
      (a) => (setup.melee ? a.item?.id === setup.melee.id : isUnarmedMeleeStrike(a)) && strikerSlugOf(a) === candidate.weaponSlug,
    );
    if (!striker || squares > actionReachSquares(striker, gridDistanceFt) + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const reloaded = combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${candidate.weaponSlug}: ${outcome}; ${reloaded ? `reloaded the ${reloaded.name}` : "could not reload"}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
      gmNote: reloaded ? null : `${now.item.name}: the ${setup.firearm.name} could not be reloaded after the Strike -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "runningReload") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    if (squares <= MELEE_REACH_SQUARES + REACH_EPSILON) return noop;
    const moved = await stepToward(combat, combatant, target, squares);
    if (moved === "no-speed" || moved === "no-route" || moved === "blocked" || moved === "already-there") return noop;
    const reloaded = moved === "disrupted" || combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: strides toward ${target.name}${reloaded ? `, reloaded the ${reloaded.name}` : moved === "disrupted" ? "; movement disrupted, no reload" : ", could not reload"}`,
      tone: reloaded ? "success" : "failure",
      gmNote: reloaded || moved === "disrupted" ? null : `${now.item.name}: the ${weapon.name} could not be reloaded after the Stride -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "nightwaveSpringingReload") {
    // #1880: the order rides in the candidate's `weaponSlug` ("leap-first" / "reload-first"); everything is re-read now.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    if (squares <= MELEE_REACH_SQUARES + REACH_EPSILON) return noop;
    const reloadFirst = candidate.weaponSlug === "reload-first";
    const reach = leapReachFeet(actor.system?.movement?.speeds?.land?.value ?? actor.system?.attributes?.speed?.value);
    const plan = planLeapMove(combat, combatant, { toward: target, maxFeet: reach });
    if (!plan) return noop; // nothing is spent when the Leap cannot be made
    let reloaded = null;
    let leapt = false;
    if (reloadFirst) {
      reloaded = await reloadOneInteract(actor, candidate.weaponId);
      if (!reloaded) return noop;
      leapt = await walkLeapMove(combat, combatant, plan);
    } else {
      leapt = await walkLeapMove(combat, combatant, plan);
      if (!leapt) return noop;
      await offerReactiveStrikesAgainst(combat, combatant, { trigger: "strideEnd", allowPlayers: true });
      reloaded = combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    }
    const parts = reloadFirst
      ? [reloaded ? `reloaded the ${reloaded.name}` : "could not reload", leapt ? `leapt toward ${target.name}` : "could not leap"]
      : [`leapt toward ${target.name}`, reloaded ? `reloaded the ${reloaded.name}` : "could not reload"];
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: ${parts.join(", then ")}`,
      tone: reloaded && leapt ? "success" : "failure",
      gmNote: reloaded ? null : `${now.item.name}: the ${weapon.name} could not be reloaded after the Leap -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "phalanxBreaker") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || handsOf(weapon) !== 2 || !ammoLoaded(weapon)) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    const increment = rangeIncrementFeet(weapon);
    if (!strike || increment === null || feet > increment + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    // The system's own Strike roll spends the round; spending it here too would count it twice.
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const results = [{ targetId: target.id, text: `${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }];
    if (HIT_TONES.has(outcome) && !target.isDefeated) {
      const pushFeet = outcome === "criticalSuccess" ? 20 : 10;
      const { blocked } = await pushReportingObstacle(combat, combatant, target, pushFeet);
      let text = `pushed back ${pushFeet} feet`;
      if (blocked) {
        const level = Number(actor.level ?? actor.system?.details?.level?.value);
        const damage = Number.isFinite(level) ? Math.floor(level / 2) : 0;
        text += "; stopped by an obstacle";
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        if (damage > 0 && DamageRollClass) {
          const roll = new DamageRollClass(`${damage}[bludgeoning]`);
          await roll.evaluate();
          await target.actor.applyDamage({ damage: roll, token: target.token });
          await applyDefeatIfReducedToZero(target);
          text += `, taking ${damage} bludgeoning damage`;
        }
      }
      results.push({ targetId: target.id, text, tone: "success" });
    }
    return { performed: true, attacks: 1, strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }], results };
  }

  if (kind === "warningShot") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || weapon.system?.group !== "firearm" || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return noop;
    // The shot is fired whether or not the Demoralize check resolves.
    if (!(await spendFirearmRound(weapon))) return noop;
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
    if (!outcome) {
      return { performed: true, attacks: 0, results: [], text: `${now.item.name}: no check result`, tone: "failure", gmNote: `${now.item.name}: no Demoralize result arrived -- resolve it manually (the round was spent).` };
    }
    const text = await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill);
    return { performed: true, attacks: 0, results: [], text: `${now.item.name}: ${outcome} (${text})`, tone: HIT_TONES.has(outcome) ? "success" : "failure" };
  }
  if (kind === "coverFire") {
    // #1878: every requirement is re-read now; a pick that no longer holds spends nothing.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    if (coverFireSpent(actor, combat.round)) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    if (!strike) return noop;
    let hasCover = false;
    try {
      hasCover = coverBetween(coverInputFor(combat, combatant, target)).bonus > 0;
    } catch (err) {
      console.warn(`${MODULE_ID} | #1878: cover calculation failed; the duck gets +2:`, err?.message ?? err);
    }
    // Spent once the decision is asked: the Strike always happens, the target cannot cancel it.
    await actor.setFlag?.(MODULE_ID, COVER_FIRE_ROUND_FLAG, combat.round);
    const duck = await askCoverFireDuck(combat, combatant, target, { hasCover });
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const notes = [];
    let acEffect = null;
    let outcome;
    try {
      let extras = null;
      if (duck.ducked) {
        const bonus = duckAcBonus(hasCover);
        try {
          [acEffect] = await target.actor.createEmbeddedDocuments("Item", [duckAcEffectSource({ bonus })]);
        } catch (err) {
          console.warn(`${MODULE_ID} | #1878: the duck's AC effect failed:`, err?.message ?? err);
          notes.push(`${now.item.name}: the target ducked but its +${bonus} AC could not be applied -- adjust the result by hand.`);
        }
      } else {
        const Modifier = game.pf2e?.Modifier;
        if (typeof Modifier === "function") extras = { modifiers: [new Modifier(gunslingerAttackBonus())] };
        else notes.push(`${now.item.name}: the target did not duck; the +1 circumstance bonus to hit could not be applied -- adjust the result by hand.`);
      }
      outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, extras);
    } finally {
      if (acEffect) {
        try { await acEffect.delete(); } catch (err) { console.warn(`${MODULE_ID} | #1878: could not remove the duck's AC effect:`, err?.message ?? err); }
      }
    }
    if (outcome === null || outcome === undefined) return noop;
    if (duck.ducked && !target.isDefeated) {
      const turns = Array.from(combat.turns ?? []);
      const [t, g] = [target.initiative, combatant.initiative];
      const later = Number.isFinite(t) && Number.isFinite(g) && t !== g ? t < g : turns.findIndex((c) => c.id === target.id) > turns.findIndex((c) => c.id === combatant.id);
      try {
        await createCopiesOnEachSegment(target, rangedPenaltyEffectSource({ targetInitiative: t, targetActsLaterThisRound: later, worldTime: game.time?.worldTime ?? 0 })); // #3489: every segment of a troop target
      } catch (err) {
        console.warn(`${MODULE_ID} | #1878: the ranged penalty effect failed:`, err?.message ?? err);
        notes.push(`${now.item.name}: apply the -2 circumstance penalty to ${target.name}'s ranged attack rolls until the end of its next turn by hand.`);
      }
    }
    const decisionText = duck.ducked ? `${target.name} ducks (${duck.source}): +${duckAcBonus(hasCover)} AC, -2 to its ranged attacks` : `${target.name} does not duck (${duck.source}): +1 to hit`;
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${decisionText}; ${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
      ...(notes.length ? { gmNote: notes.join("\n") } : {}),
    };
  }

  if (kind === "snipersAim" || kind === "vitalShot") {
    // #1879: every requirement is re-read now. The feat's own toggleable RollOption (its rule elements give the +2,
    // the extra die and the bleed, evaluated by pf2e) is on for exactly this Strike, as Lunge's is.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    const range = weapon ? maxRangeFeet(weapon) : null;
    if (!weapon || range === null || feet > range + REACH_EPSILON) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    if (!strike) return noop;
    const option = kind === "snipersAim" ? "snipers-aim" : "vital-shot";
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    try {
      await actor.toggleRollOption("all", option, now.item.id, true);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1879: could not switch on ${option}:`, err?.message ?? err);
      return noop;
    }
    let outcome;
    try {
      outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, kind === "snipersAim" ? { ignoreConcealment: true } : null);
    } finally {
      try { await actor.toggleRollOption("all", option, now.item.id, false); } catch (err) { console.warn(`${MODULE_ID} | #1879: could not clear ${option}:`, err?.message ?? err); }
    }
    if (outcome === null || outcome === undefined) return noop;
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${now.item.name}: ${weapon.name} ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
    };
  }

  if (kind === "twinShotKnockdown") {
    // #1879: every requirement is re-read now. Each Strike is passed by its own action (two identical pistols share a
    // slug), the second a step further down the multiple attack penalty and skipped if the first defeated the target.
    const pair = twinShotPair(actor);
    if (!pair) return noop;
    const strikes = pair.map((w) => (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === w.id));
    const ranges = pair.map(maxRangeFeet);
    if (strikes.some((st) => !st) || ranges.some((r) => r === null) || feet > Math.min(...ranges) + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const first = await rollAndApplyStrikeAtVariant(combat, combatant, target, strikerSlugOf(strikes[0]), mapIncrement, { strikeAction: strikes[0] });
    if (first === null || first === undefined) return noop;
    const strikeRecords = [{ slug: strikerSlugOf(strikes[0]), targetId: target.id, outcome: first }];
    const results = [{ targetId: target.id, text: `${pair[0].name}: ${first}`, tone: HIT_TONES.has(first) ? "success" : "failure" }];
    let second = null;
    if (!target.isDefeated) {
      second = (await rollAndApplyStrikeAtVariant(combat, combatant, target, strikerSlugOf(strikes[1]), mapIncrement + 1, { strikeAction: strikes[1] })) ?? null;
      if (second !== null) {
        strikeRecords.push({ slug: strikerSlugOf(strikes[1]), targetId: target.id, outcome: second });
        results.push({ targetId: target.id, text: `${pair[1].name}: ${second}`, tone: HIT_TONES.has(second) ? "success" : "failure" });
      }
    }
    // "If both Strikes are successful, the target is also knocked Prone."
    if (HIT_TONES.has(first) && HIT_TONES.has(second) && !target.isDefeated && !actorHasCondition(target.actor, "prone")) {
      await target.actor.increaseCondition("prone");
      results.push({ targetId: target.id, text: `${target.name} is knocked Prone`, tone: "success" });
    }
    return { performed: true, attacks: strikeRecords.length, strikeRecords, results };
  }

  if (kind === "headshot") {
    // #1879: every requirement is re-read now, including the minute, the headless list and the 1-day immunity.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    const dc = resolveFeatDC(actor, "class");
    const worldNow = globalThis.game?.time?.worldTime ?? 0;
    const memory = headshotMemoryFromFlag(actor.getFlag?.(MODULE_ID, HEADSHOT_MEMORY_FLAG));
    if (!strike || dc === null || !headshotTargetOk(actor, { id: target.id, actor: target.actor }, target, candidate.weaponSlug, memory, worldNow)) return noop;
    const sourceKey = immunitySourceKey(target.actor, target.token);
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const results = [{ targetId: target.id, text: `${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }];
    const notes = [];
    // "you get a critical success on your attack roll": the target must succeed at a Fortitude save against the class DC or die.
    if (outcome === "criticalSuccess" && !target.isDefeated) {
      const save = await rollNpcAbilitySave(combatant, target, now.item, { save: "fortitude", dc, traits: ["death", "incapacitation"], rollOptions: [] });
      if (!save) {
        notes.push(`${now.item.name}: no Fortitude save result for ${target.name} (DC ${dc}) -- resolve it by hand: a failure kills it, a survivor is immune to Headshot for 1 day.`);
      } else if (save === "failure" || save === "criticalFailure") {
        await killCombatant(target);
        results.push({ targetId: target.id, text: `${target.name} fails its Fortitude save (DC ${dc}) and dies`, tone: "success" });
      } else {
        results.push({ targetId: target.id, text: `${target.name} survives its Fortitude save (DC ${dc}) and is immune to Headshot for 1 day`, tone: "failure" });
        try {
          await actor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(actor.getFlag?.(MODULE_ID, "npcAbilityImmunity"), sourceKey, "headshot", worldNow + HEADSHOT_IMMUNITY_SECONDS, worldNow));
        } catch (err) {
          console.error(`${MODULE_ID} | #1879: recording the Headshot immunity failed:`, err?.message ?? err);
          notes.push(`${now.item.name}: ${target.name} is immune to Headshot for 1 day, but the record could not be written -- do not offer it again by hand.`);
        }
      }
    }
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results,
      ...(notes.length ? { gmNote: notes.join("\n") } : {}),
    };
  }

  if (kind === "pistolTwirl") {
    // #1877: every requirement is re-read now; a pick that no longer holds spends nothing.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !pistolTwirlWeapon(weapon) || !trainedInDeception(actor)) return noop;
    const increment = rangeIncrementFeet(weapon);
    if (feet > increment + REACH_EPSILON) return noop;
    // A Feint is not an attack: no round is spent and the multiple attack penalty is untouched.
    let feint;
    try {
      feint = await sequenceStepExecutors(combat, combatant, now.item, {}).skillCheck({ ...PISTOL_TWIRL_STEP, rangeFeet: increment }, { target });
    } catch (err) {
      console.warn("#1877: the Pistol Twirl Feint failed:", err?.message ?? err);
      return noop;
    }
    if (!feint?.started) return noop;
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: ${feint.text}`,
      tone: HIT_TONES.has(feint.outcome) ? "success" : "failure",
      ...(feint.gmNote ? { gmNote: feint.gmNote } : {}),
    };
  }
  if (kind === "riskyReload" || kind === "finalShot" || kind === "scatterBlast") return executeMisfireFeat(combat, combatant, candidate, now, { kind, target, feet, noop });
  if (kind === "smokeCurtain" || kind === "alchemicalShot") return executeShotFeat(combat, combatant, candidate, now, { target, feet, noop }, SHOT_FEAT_CORE); // #2285
  if (kind === "penetratingFire") return executePenetratingFire(combat, combatant, candidate, now, { target, feet, noop }, PENETRATING_FIRE_CORE); // #2283
  if (kind === "pairedShots") return executePairedShots(combat, combatant, candidate, now, { target, feet, noop }, PAIRED_SHOTS_CORE); // #2276
  if (kind === "calledShot") return executeCalledShot(combat, combatant, candidate, now, { target, feet, noop }, CALLED_SHOT_CORE); // #2281
  if (kind === "siegebreaker") return executeSiegebreaker(combat, combatant, candidate, now, { target, feet, noop }, SIEGEBREAKER_CORE); // #2284
  if (kind === "blastTackle") return executeBlastTackle(combat, combatant, candidate, now, { target, feet, noop }, SIEGEBREAKER_CORE); // #2284
  return noop;
}

/** #1876: Scatter Blast's critical failure. Breaks the firearm (the durability model: broken, not destroyed) and
 * deals its normal weapon damage -- fundamental and property runes included, read through the Strike's own
 * `damage({ getFormula: true })`, confirmed on a live Foundry 14 world to return a string such as "1d6 bludgeoning" --
 * to every non-defeated creature within 20 feet of the shooter (the shooter included), each with its own basic
 * Reflex save against the shooter's class DC. When the formula cannot be read the firearm still breaks and a GM
 * note asks for the damage to be rolled by hand. */
export async function explodeFirearm(combat, combatant, weapon) {
  const actor = combatant.actor;
  const lines = [];
  const strike = (actor.system?.actions ?? []).find((a) => a?.type === "strike" && a.item?.id === weapon.id);
  let parts = null;
  try {
    parts = damagePartsFromFormula(await strike?.damage?.({ getFormula: true }));
  } catch (err) {
    console.warn("#1876: could not read the firearm's damage formula:", err?.message ?? err);
  }
  const snap = snapshotItem(weapon);
  const broke = snap ? itemBreak(snap) : null;
  if (broke?.nowBroken) await weapon.update({ "system.hp.value": broke.newHp });
  else if (!broke?.wasBroken) {
    // #2341: no hit points to break (the compendium Blunderbuss is 0/0): the module's own broken marker.
    await markFirearmBroken(weapon);
    lines.push(`The ${weapon.name} has no hit points, so it is marked broken by the module (flag firearmBroken): it cannot be used until repaired; clear the flag once it is.`);
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const victims = combat.combatants.filter(
    (c) => c.token && !c.isDefeated && pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt) <= 20 + REACH_EPSILON,
  );
  if (!parts) {
    lines.push(`The ${weapon.name}'s damage could not be read: roll its normal damage by hand for ${victims.map((v) => v.name).join(", ")} (basic Reflex save, class DC ${classDcOf(actor) ?? "?"}).`);
    return { results: [], lines };
  }
  const shared = await rollSharedDamageAndSaves(combat, combatant, victims, { parts, save: "reflex", dc: classDcOf(actor), flavor: "(Scatter Blast explosion)", lead: "Explosion", rollOptions: areaDamageOptionsFor({ area: "burst" }) }); // #3385
  return { results: shared.results, lines: [...lines, ...shared.lines] };
}

/** #1876: Risky Reload, Final Shot and Scatter Blast. Everything is re-read now, as for the other Gunslinger feats. */
async function executeMisfireFeat(combat, combatant, candidate, now, { kind, target, feet, noop }) {
  if (!misfireRulePinned()) return noop;
  const actor = combatant.actor;
  const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon || !isRangedFirearm(weapon) || !firearmFunctional(weapon)) return noop;
  const notes = [];
  let upgradeSuccess = false;
  if (kind === "riskyReload") {
    const range = maxRangeFeet(weapon);
    if (!reloadsWithOneInteract(actor, weapon) || range === null || feet > range + REACH_EPSILON) return noop;
    if (!(await reloadOneInteract(actor, weapon.id))) return noop;
  } else if (kind === "finalShot") {
    const increment = rangeIncrementFeet(weapon);
    if (!isLoadable(weapon) || loadedRounds(weapon) !== 0 || !reloadsWithOneInteract(actor, weapon) || blackPowderCount(actor) < 3) return noop;
    if (increment === null || feet > increment + REACH_EPSILON) return noop;
    if (!(await reloadOneInteract(actor, weapon.id))) return noop;
    if (!(await spendBlackPowder(actor, 3))) notes.push(`${now.item.name}: the three extra black powder doses could not all be spent -- adjust the inventory by hand.`);
    upgradeSuccess = true;
  } else {
    const increment = rangeIncrementFeet(weapon);
    if (scatterFeet(weapon) === null || !ammoLoaded(weapon) || increment === null || feet > increment + REACH_EPSILON) return noop;
    notes.push(`${now.item.name}: the +20 ft range increment and +20 ft scatter radius are not modelled; the shot was taken inside the normal first increment.`);
  }
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const rolled = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, upgradeSuccess ? { upgradeSuccessToCrit: true } : null);
  if (rolled === null || rolled === undefined) {
    // The firearm was already reloaded (and the doses spent); the Strike could not be made.
    return { performed: true, attacks: 0, results: [], text: `${now.item.name}: reloaded, but no Strike could be made`, tone: "failure", gmNote: [...notes, `${now.item.name}: no Strike could be made after the reload.`].join("\n") };
  }
  let outcome = rolled;
  const texts = [`${weapon.name}: ${rolled}`];
  if (rolled === "failure" || rolled === "criticalFailure") {
    const misfire = await applyMisfire(combat, combatant, weapon);
    if (misfire) {
      outcome = "criticalFailure"; // a misfire from an attack retroactively makes it a critical failure
      texts.push(misfire.text);
    }
    if (kind === "scatterBlast" && rolled === "criticalFailure") {
      const blast = await explodeFirearm(combat, combatant, weapon);
      texts.push(`the ${weapon.name} explodes${blast.results.length ? ` (${blast.results.map((r) => `${combat.combatants.get?.(r.targetId)?.name ?? r.targetId}: ${r.outcome}`).join(", ")})` : ""}`);
      notes.push(...blast.lines);
    }
  }
  if (kind === "finalShot" && !combatant.isDefeated) {
    try {
      await actor.createEmbeddedDocuments("Item", [finalShotAftermathSource(combatant, now.item)]);
      texts.push("Off-Guard and Stunned 1 until the start of your next turn");
    } catch (err) {
      console.warn("#1876: Final Shot's aftermath effect failed:", err?.message ?? err);
      notes.push(`${now.item.name}: apply Off-Guard and Stunned 1 (until the start of your next turn) by hand.`);
    }
  }
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/** #910: dispatches a feat candidate to its executor. Every executor
 * returns `{ performed, attacks }` -- `performed: false` means nothing
 * happened and no action is spent. */
async function executeFeatCandidate(combat, combatant, candidate) {
  if (candidate.kind === "selfEffect") return executeSelfEffectFeat(combatant, candidate);
  if (candidate.kind === "targetedSelfEffect") return executeTargetedSelfEffectFeat(combat, combatant, candidate);
  if (candidate.kind === "targetedAction") return executeTargetedActionFeat(combat, combatant, candidate);
  if (candidate.kind === "kineticAura") return executeKineticAuraFeat(combat, combatant, candidate);
  if (candidate.kind === "spellshape") return executeSpellshapeFeat(combat, combatant, candidate);
  if (candidate.kind === "elementalTransformation") return executeElementalTransformationFeat(combat, combatant, candidate); // #1857
  if (candidate.kind === "clearAsAir") return executeClearAsAirFeat(combat, combatant, candidate); // #2167
  if (candidate.kind === "wallOfFire") return executeWallOfFire(combat, combatant, candidate, WALL_OF_FIRE_CORE); // #1991
  if (candidate.kind === "elementalBlast") return executeElementalBlast(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero, finish: finishDamageBy, parity: BLAST_PARITY_CORE }); // #2494, #3011
  if (candidate.kind === "twoElementInfusion") return executeTwoElementInfusion(combat, combatant, candidate); // #2169
  if (candidate.kind === "twoElementBlast") return executeTwoElementBlast(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero, finish: finishDamageBy }); // #2169
  if (candidate.kind === "freshProduce") return executeFreshProduceFeat(combat, combatant, candidate); // #2170
  if (candidate.kind === "eatProduce") return executeEatProduce(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero }); // #2170 (the defeat seam, for vitality damage to an undead eater)
  if (candidate.kind === "conflagration") return executeConflagrationFeat(combat, combatant, candidate, { rollNpcAbilitySave, applyBasicSaveDamage }); // #2168
  if (candidate.kind === "reload") return executeReload(combat, combatant, candidate); // #1390
  if (candidate.kind === "gunslinger") return executeGunslingerFeat(combat, combatant, candidate); // #1390
  if (candidate.kind === "devotedGuardian") return executeDevotedGuardian(combat, combatant, candidate); // #2586
  if (candidate.kind === "battleMedicine") return executeBattleMedicine(combat, combatant, candidate); // #2588
  if (candidate.kind === "noCauseForAlarm") return executeNoCauseForAlarm(combat, combatant, candidate); // #2589
  if (candidate.kind === "fatedDuel") return executeFatedDuel(combat, combatant, candidate, fatedDuelDeps()); // #2175
  if (candidate.kind === "pickUpDroppedWeapon") return executePickUpDroppedWeapon(combat, combatant, candidate); // #2277
  if (candidate.kind === "spellstrike") return executeSpellstrike(combat, combatant, candidate); // #1389
  if (candidate.kind === "spellstrikeRecharge" || candidate.kind === "cascadingRay" || candidate.kind === "magusAnalysis" || candidate.kind === "maelstromFlow" || RECHARGE_FEAT_KINDS.has(candidate.kind)) return executeSpellstrikeSupport(combat, combatant, candidate); // #3165
  if (candidate.kind !== "composite") return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return { performed: false };
  if (candidate.slug === "lunge") return executeLunge(combat, combatant, candidate, target);
  if (candidate.slug === "sudden-charge") return executeSuddenCharge(combat, combatant, target);
  if (candidate.slug === "twin-feint") return executeTwinFeint(combat, combatant, target);
  return { performed: false };
}


/** #1062: `combatant` rolls a save of its own (a flat DC, no origin) -- Brain
 * Loss's Fortitude/Will save. The same path and timeout as rollNpcAbilitySave. */
export async function rollNpcSelfSave(combatant, save, dc, item = null) {
  return rollNpcAbilitySave(combatant, combatant, item, { save, dc, traits: [], rollOptions: [] });
}

/** #915: `target` rolls its save against the NPC ability the way the
 * system's own inline @Check button does (ChatLogPF2e's inline-check
 * handler, read in the installed pf2e.mjs): a numeric DC, the NPC as the
 * roll's `origin`, the ability item, and the ability's traits (plus
 * `item:trait:<t>` for action traits and the @Check's own options) as
 * extra roll options. Check#roll checks `incapacitation` /
 * `item:trait:incapacitation` in those roll options -- its `traits`
 * argument is merged in only after that check -- and then shifts the degree
 * itself against the origin's level, so this never computes a shift. Reads
 * the degree off the returned roll (or the created message). `null` when
 * there is no such save, the roll fails, or it times out. */
export async function rollNpcAbilitySave(combatant, target, item, descriptor) {
  return (await rollNpcAbilitySaveDetailed(combatant, target, item, descriptor))?.outcome ?? null;
}

/** #1608: rollNpcAbilitySave's body, returning `{ outcome, rolled?, reflexMod?,
 * skillMod? }` (or null when there is no such statistic). `rolled` is only set
 * for a `descriptor.alternativeCheck` ability ("reflex" | "acrobatics"), so the
 * caller can name the statistic on the result card. Every other descriptor
 * rolls exactly as before. */
export async function rollNpcAbilitySaveDetailed(combatant, target, item, descriptor) {
  const alt = descriptor.alternativeCheck ?? null;
  let statistic = target.actor?.saves?.[descriptor.save];
  let chosen = null;
  let chosenSlug = descriptor.save;
  if (alt) {
    const skillStat = target.actor?.skills?.[alt.skill] ?? null;
    if (!statistic && !skillStat) return null;
    const reflexMod = statisticModifier(statistic);
    const skillMod = statisticModifier(skillStat);
    chosen = { reflexMod, skillMod };
    if (!statistic || (skillStat && pickAlternativeCheck({ reflexMod, skillMod }) === "skill")) {
      statistic = skillStat;
      chosenSlug = alt.skill;
    } else {
      chosenSlug = alt.save;
    }
    chosen.rolled = chosenSlug;
  }
  if (!statistic) return null;
  const actionTraits = globalThis.CONFIG?.PF2E?.actionTraits ?? {};
  // #1452: a Reflex save with `descriptor.area` is an area-effect save that
  // gets standard/greater cover from the area's origin (withSaveCover).
  // #1608: cover applies to the Reflex save only, never to an Acrobatics check.
  const areaSave = !!descriptor.area && chosenSlug === "reflex";
  const extraRollOptions = [
    ...new Set([
      ...descriptor.traits,
      ...descriptor.traits.filter((t) => t in actionTraits).map((t) => `item:trait:${t}`),
      ...descriptor.rollOptions,
      // #4005: every save type; an Acrobatics-style substitute check is not a save (#1452 pin), and cover below stays Reflex-only
      ...(["fortitude", "reflex", "will"].includes(chosenSlug)
        ? areaEffectOptionsFor({ item, area: descriptor.area, save: chosenSlug })
        : []),
    ]),
  ];
  await guidedByTheStarsBeforeSave(combatant, target, chosenSlug); // #3319
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), NPC_ABILITY_SAVE_TIMEOUT_MS);
  });
  const rollArgs = { origin: combatant.actor, item, extraRollOptions };
  let outcome;
  let roll;
  enterModuleSaveRoll();
  try {
    const doRoll = () =>
      statistic.roll({
        dc: { value: descriptor.dc },
        origin: rollArgs.origin,
        item,
        extraRollOptions,
        skipDialog: true,
        createMessage: true,
      });
    roll = await Promise.race([
      areaSave ? withSaveCover(combatant.combat ?? null, descriptor.area, target, doRoll) : doRoll(),
      timeout,
    ]);
    if (roll === undefined) return null;
    const degree = roll?.degreeOfSuccess;
    outcome =
      typeof degree === "number"
        ? (DEGREE_OUTCOMES[degree] ?? null)
        : (game.messages?.contents?.at(-1)?.flags?.pf2e?.context?.outcome ?? null);
  } finally {
    clearTimeout(timer);
    leaveModuleSaveRoll();
  }
  if (!outcome) return { outcome, ...(chosen ?? {}) };
  // #960: offer the saveRolled reactions; the adjusted outcome is what the
  // caller applies.
  const summary = summarizeSaveRoll(roll);
  const adjusted = await applySaveReactions(combatant?.combat ?? target?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc: descriptor.dc,
    saveSlug: chosenSlug,
    traits: extraRollOptions,
    reroll: saveRerollFor(target, chosenSlug, descriptor.dc, rollArgs),
  });
  return { outcome: adjusted, ...(chosen ?? {}) };
}

/** #1103: the collaborators afflictions.mjs needs, built from the module's
 * existing helpers: conditions through applyConditionWithReactions (the same
 * path an ability's own conditions take), removal as removeTrackedCondition
 * does it (decreaseCondition forceRemove), damage as a DamageRoll applied with
 * actor.applyDamage (then the defeat seam), and the save through
 * rollNpcAbilitySave (the executor's one save roll, for NPC and player targets
 * alike; a Treat Poison bonus lowers the DC by the same amount). */
async function afflictionDeps(combat) {
  const table = await loadAfflictionTableCached(descriptionHash);
  return {
    table,
    hashOf: descriptionHash,
    worldTime: () => globalThis.game?.time?.worldTime ?? 0,
    round: () => combat?.round ?? 0,
    rollDice: rollDiceTotal, // #2799: Flea Fever's 1d4 hours
    rollSave: (target, def, { bonus = 0 } = {}) =>
      rollNpcAbilitySave(target, target, null, { save: def.save.type, dc: def.save.dc - bonus, traits: def.traits, rollOptions: [] }),
    applyCondition: (target, condition) => applyConditionWithReactions(combat, target, condition, { source: null }),
    removeCondition: async (target, slug) => {
      await target.actor?.decreaseCondition?.(slug, { forceRemove: true });
    },
    applyDamage: async (target, { formula, type }) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`${formula}[${type}]`);
      await roll.evaluate();
      await target.actor.applyDamage({ damage: roll, token: target.token });
      await seam.applyDefeatIfReducedToZero(target);
    },
    post: (html) => ChatMessage.create({ content: html }),
    whisper: whisperGmContent,
    // #1666: stage 4 of Black Apoxia. A player character is raised to Dying (the GM decides whether it
    // stands); an NPC goes to 0 HP and through the normal defeat path (death reactions, corpse record).
    killTarget: async (target) => {
      if (target.isDefeated) return null;
      if (target.actor?.type === "character") {
        await target.actor.increaseCondition("dying");
        return "dying";
      }
      await target.actor.update({ "system.attributes.hp.value": 0 });
      await seam.applyDefeatIfReducedToZero(target);
      return "defeated";
    },
  };
}

/** #915: applies one parsed degree to one target and returns a short GM
 * description. A condition with no duration of its own (Frightened) is left
 * to its own decay (Frightened: #943's end-of-turn hook); one with a
 * duration is tracked for removal: rounds
 * count from the NPC's own turn (a duration ends at the start of the
 * creator's turn), and "until the end of its next turn" from the target's. */
async function applyNpcAbilityDegree(combat, combatant, item, target, degree, { dc = null, sustain = null, refresh = false, extraCtx = null } = {}) {
  if (!degree) return "no effect";
  // #1102: a sustainable ability's expiry entries carry the sustain tag (the
  // source and ability) so a Sustain can move them and a lapse can remove them.
  const recordExpiry = (entry) => recordNpcAbilityExpiry(combat, sustain ? { ...entry, sustain } : entry);
  const applied = [];
  for (const condition of degree.none ? [] : conditionsForTarget(degree.conditions, target.actor)) { // #2390: trait-gated conditions
    const name = condition.value != null ? `${condition.slug} ${condition.value}` : condition.slug;
    try {
      // #1102: a Sustain refreshes a condition already in place; it is not a new incoming condition.
      const present = refresh ? target.actor?.getCondition?.(condition.slug) : null; // per-actor: whether THIS segment receives the condition (a segment without it must still get it)
      const conditionResult =
        present && (condition.value == null || (present.value ?? 0) >= condition.value)
          ? false
          : await applyConditionWithReactions(combat, target, condition, { source: combatant }); // #960
      if (conditionResult === "negated") {
        applied.push(`${name} (negated)`);
        continue;
      }
      if (!conditionResult) {
        applied.push(`${name} (already at least that)`);
        // #1102: a Sustain still moves the expiry of a condition already in place.
        if (!refresh) continue;
      } else {
        applied.push(name);
      }
      const duration = condition.durationSeconds;
      if (duration === "actorNextTurnStart" || duration === "actorNextTurnEnd") {
        // #947: a character feat's "until the start/end of YOUR next turn"
        // counts from the acting combatant's own turn.
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: {
            untilRoundTurn:
              duration === "actorNextTurnStart"
                ? { round: (combat.round ?? 0) + 1, turn: combat.turn ?? 0 }
                : endOfTargetsNextTurn(combat, combatant.id),
          },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (duration === "untilNextTurn") {
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, target.id) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (duration === "targetNextTurnStart") {
        // #2447: "until its next turn begins" (Blinding Mane's success).
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { untilRoundTurn: startOfTargetsNextTurn(combat, target.id) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "string" && duration.startsWith("while:")) {
        // #933: Gnaw's "Slowed 1 as long as it remains sickened".
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { whileCondition: duration.slice("while:".length) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "number") {
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: {
            untilRoundTurn: {
              round: (combat.round ?? 0) + Math.ceil(duration / 6),
              turn: combat.turn ?? 0,
            },
          },
          expiresAtWorldTime: (globalThis.game?.time?.worldTime ?? 0) + duration,
          source: item.name,
          ...withThenConditions(degree, condition.slug), // #2390: Fascinating Display's rider once the fascination ends
        });
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #915: applying ${condition.slug} failed:`, err.message);
      applied.push(`${name} FAILED -- apply by hand`);
    }
  }
  for (const penalty of degree.none ? [] : (degree.penalties ?? [])) {
    const label = describeNpcPenalty(penalty);
    try {
      await applyTimedPenalty(combatant, item, target, penalty);
      applied.push(label);
    } catch (err) {
      console.error(`${MODULE_ID} | #935: applying ${label} failed:`, err?.message);
      applied.push(`${label} FAILED -- apply by hand`);
    }
  }
  const grant = await grantDegreeEffectItem({ combat, combatant, item, target, degree }); // #2449
  if (grant) applied.push(grant);
  // #987: the custom outcome kinds (waste actions, next-roll modifiers,
  // curses, forced movement, breath, resistance edits, memory loss).
  if (!degree.none && degree.effects?.length) {
    // #1103: an exposure needs the reviewed affliction table and the module's own helpers.
    const afflictions = degree.effects.some((e) => e.kind === "expose") ? await afflictionDeps(combat) : null;
    applied.push(
      ...(await applyOutcomeEffects(
        {
          combatant,
          item,
          target,
          dc,
          forcedMove: (effect) => executeForcedMoveOutcome(combat, combatant, target, effect),
          dropHeldItems: () => dropAllHeldItems(target.actor), // #1102
          ...(extraCtx ?? {}),
          ...(afflictions ? { afflictions } : {}),
          whisper: whisperGmContent,
          curseApplied: (effect, curseTarget) => postCurseCard(effect, curseTarget, curseCardDeps()),
          // #1097: a lasting, dismissible effect gets the GM's Dismiss card.
          dismissibleApplied: (effect, effectTarget) => postDismissCard(effect, effectTarget, curseCardDeps()),
        },
        degree.effects,
      )),
    );
  }
  if (degree.immuneSeconds) {
    await setNpcAbilityImmunityUntil(
      combat,
      item.id,
      target.id,
      (globalThis.game?.time?.worldTime ?? 0) + degree.immuneSeconds,
    );
    applied.push("temporarily immune");
  }
  return applied.join(", ") || "no effect";
}

/** #1104: executes a Solidify Mist candidate (area-move.mjs's executeSolidifyMist). */
async function executeSolidifyMistCandidate(combat, combatant, candidate) {
  return executeSolidifyMist(combat, combatant, candidate, {
    findItem: (c, itemId) => actorActionItems(c.actor).find((i) => i.id === itemId) ?? null,
    parse: parseSaveAbility,
    createZone: async (item, zone) => {
      const grid = combat.scene?.grid ?? {};
      const gridSize = grid.size ?? 100;
      const doc = combatant.token?.document ?? combatant.token;
      const w = (doc?.width ?? 1) * gridSize;
      const h = (doc?.height ?? 1) * gridSize;
      const slug = actionItemSlug(item);
      return createZone(combat.scene, {
        name: item.name,
        shape: zone.shape,
        distanceFeet: zone.distanceFeet,
        center: { x: (doc?.x ?? 0) + w / 2, y: (doc?.y ?? 0) + h / 2 },
        tokenRadiusPx: w / 2,
        gridSize,
        gridDistance: grid.distance ?? 5,
        terrain: zone.terrain,
        expiresAtRoundTurn: resolveImmuneUntil("untilSourceNextTurn", { combat, source: combatant })?.roundTurn ?? null,
        followsSource: zone.followsSource,
        sourceTokenId: combatant.token?.id ?? combatant.tokenId ?? null,
        itemKey: `${slug}|${combatant.id}`,
      });
    },
    enemiesInZone: (_c, src, radiusFeet) => {
      const deps = areaMoveDeps(combat, src, radiusFeet);
      return combatantOpponents(combat, src)
        .map((member) => ({ member, distanceFeet: deps.distanceFeet(src.token, member.token) }))
        .filter((e) => e.distanceFeet <= radiusFeet);
    },
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    markTarget: async (target, marker) => {
      const doc = target.token?.document ?? target.token;
      await doc?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker);
    },
    spendUse: async (item) => {
      const uses = item.system?.frequency?.value;
      if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
      await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), parseSaveAbility(item)?.rechargeFormula);
    },
    postCard: (item) => item.toMessage?.(),
    whisper: whisperGmContent,
  });
}

/** #1104: executes a Hurricane Blast candidate (area-move.mjs's
 * executeAreaMove over this file's save, degree and frequency machinery). */
async function executeAreaMoveCandidate(combat, combatant, candidate) {
  return executeAreaMove(combat, combatant, candidate, {
    findItem: (c, itemId) => actorActionItems(c.actor).find((i) => i.id === itemId) ?? null,
    parse: parseSaveAbility,
    affectedSet: (_combat, c, descriptor) => {
      const radiusFeet = descriptor.shape.distanceFeet;
      return affectedSetInAura(combat, c, {
        radiusFeet,
        excludeTraits: descriptor.areaMove.targeting.excludeTraits,
        includeAllies: descriptor.areaMove.targeting.includeAllies,
        ...areaMoveDeps(combat, c, radiusFeet),
      });
    },
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    spendUse: async (item) => {
      const uses = item.system?.frequency?.value;
      if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
    },
    postCard: (item) => item.toMessage?.(),
    whisper: whisperGmContent,
  });
}

/** #915: executes a chosen NPC save ability: re-resolves its targets,
 * spends frequency/recharge (as the system's own use-action card and the
 * breath weapons do), posts the ability card, then rolls each target's save
 * and -- in `auto` mode -- applies that degree ("As <degree>" blocks are
 * already resolved by the parser). `reportOnly` applies nothing; the GM
 * gets each degree's own text instead. A target outside the ability's
 * stated targets ("Any non-boggard") is unaffected (#935). One target's failure never stops the others. Returns
 * `{ performed }`: false (no action spent) only when the item or every
 * target is gone. */
async function executeNpcAbilityCandidate(combat, combatant, candidate) {
  const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
  const descriptor = item ? parseSaveAbility(item) : null;
  if (!descriptor || descriptor.family === "areaMove") return { performed: false }; // #1104: own executors
  // #1795: the requirement is checked again here (the aura can be switched off between offer and use).
  if (!abilityRequiresHold(combatant.actor, descriptor.requires)) {
    await whisperGmContent(`<p>${item.name}: its requirement no longer holds (the aura is off); not used.</p>`);
    return { performed: false };
  }
  let targets = detectableOpponents(combat, combatant).filter((c) =>
    (candidate.affectedIds ?? []).includes(c.id) && !(descriptor.groundOnly && isAirborne(c.token)),
  );
  if (descriptor.shape?.areaType) targets = withBondedGuardians(targets, combat); // #2360: an area also takes the host's hidden guardian (a single target does not)
  if (!targets.length) return { performed: false };

  // #1097: once per turn per target (Focus Beauty): a repeat is refused and
  // reported before anything is rolled or spent.
  if (descriptor.oncePerTurnPerTarget) {
    const turnState = getAgentTurnState(combat, combatant.id);
    const refused = targets.filter((t) => !oncePerTurnGuard(turnState, item.name, t.id).allowed);
    if (refused.length) {
      await whisperGmContent(`<p>${item.name}: already focused on ${refused.map((t) => t.name).join(", ")} this turn.</p>`);
      targets = targets.filter((t) => !refused.includes(t));
      if (!targets.length) return { performed: false };
    }
  }

  // #1785: once per round per target (Focused Gaze), read from the ability memory: a repeat is
  // refused and reported before anything is rolled or spent.
  if (descriptor.oncePerRoundPerTarget) {
    const refused = targets.filter((t) => !roundGuard(getAbilityMemory(combat, combatant.id, roundUseKey(actionItemSlug(item), t.id)), combat.round ?? 0).allowed);
    if (refused.length) {
      await whisperGmContent(`<p>${item.name}: already used on ${refused.map((t) => t.name).join(", ")} this round.</p>`);
      targets = targets.filter((t) => !refused.includes(t));
      if (!targets.length) return { performed: false };
    }
  }

  // #988: a random-table ability rolls its die once per use, before any
  // save; a failed roll leaves the action unspent and tells the GM.
  let rolled = null;
  if (descriptor.random) {
    rolled = await evaluateRandomTableRoll(descriptor.random);
    if (!rolled) {
      await whisperGmContent(`<p>${item.name}: the random-effect roll failed; resolve it by hand.</p>`);
      return { performed: false };
    }
  }

  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") {
    await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  }
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #915: posting ${item.name} failed:`, err.message);
  }
  if (rolled) await announceRandomTableRoll(rolled, item.name);

  // #925: reported on the AI turn card (which replaced this executor's own
  // GM whisper): each target's save and what landed is public; the DC, the
  // "apply by hand" instructions and the rider text are GM-only (gmNote).
  const worldTime = globalThis.game?.time?.worldTime ?? 0;
  const results = [];
  const usedTargetIds = [];
  // #1610: creatures whose failed save put liquid items at risk (consumed after the loop).
  const destructionQueue = [];
  const gmLines = [`${descriptor.save} DC ${descriptor.dc}`];
  // #1102: a sustainable ability records who it affected, on the source actor.
  const sustain = descriptor.sustain ?? null;
  const abilitySlug = actionItemSlug(item);
  const sustainTag = sustain ? { sourceId: combatant.id, abilitySlug } : null;
  const priorEntry = sustain ? readSustaining(combatant.actor)[abilitySlug] : null;
  const sustained = [];
  if (rolled) gmLines.push(`Rolled ${rolled.total} on the d${descriptor.random.die}: ${rolled.entry.text}`);
  for (const target of targets) {
    try {
      if (
        isImmuneToAbility(target.actor, item, descriptor.targeting) ||
        worldTime < getNpcAbilityImmunityUntil(combat, item.id, target.id)
      ) {
        results.push({ targetId: target.id, text: "immune" });
        continue;
      }
      if (npcAbilityExcludesTarget(descriptor, target.actor, { sourceLevel: combatant.actor?.level })) {
        results.push({ targetId: target.id, text: "unaffected" });
        continue;
      }
      // #1097: Giylea first counteracts a disguise / shape-change effect.
      if (descriptor.counteract) {
        const step = await runCounteractStep({ source: combatant, target, counteract: descriptor.counteract });
        gmLines.push(`${target.name}: ${step.note}`);
        if (step.performed) await whisperGmContent(`<p>${item.name} vs ${target.name}: ${step.note}.</p>`);
      }
      // #1097: an aura-linked ability reads "already affected" BEFORE the save.
      let priorAffected = false;
      if (descriptor.priorState) {
        const prior = evaluatePriorState({ target, priorState: descriptor.priorState, source: combatant });
        priorAffected = prior.affected;
        if (prior.error) {
          await whisperGmContent(`<p>${item.name}: prior-state lookup failed for ${target.name} (${prior.error}); treated as not already affected.</p>`);
        }
      }
      const saveTraits = priorAffected ? (descriptor.greater?.saveTraits ?? []) : [];
      let saveDescriptor = saveTraits.length ? { ...descriptor, traits: [...new Set([...descriptor.traits, ...saveTraits])] } : descriptor;
      // #1785: a target not already affected saves against the sibling aura (Focused Gaze: its type, DC
      // and roll options); an affected one keeps the ability's own inline check.
      if (descriptor.baseSave && !priorAffected) {
        saveDescriptor = { ...saveDescriptor, save: descriptor.baseSave.type, dc: descriptor.baseSave.dc, rollOptions: descriptor.baseSave.options };
        gmLines.push(`${target.name}: not already affected, saves against the aura (${descriptor.baseSave.type} DC ${descriptor.baseSave.dc})`);
      }
      const rolledSave = await rollNpcAbilitySaveDetailed(combatant, target, item, saveDescriptor);
      const outcome = rolledSave?.outcome ?? null;
      // #1608: an alternative check names the statistic it rolled.
      const rolledNote = rolledSave?.rolled ? describeAlternativeRoll(rolledSave) : null;
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result" });
        gmLines.push(`${target.name}: no save result -- resolve by hand`);
        continue;
      }
      if (descriptor.immuneSeconds) {
        await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime + descriptor.immuneSeconds);
      }
      // #1097: "temporarily immune until the start of the source's next turn".
      const immuneWindow = descriptor.immuneUntil ? resolveImmuneUntil(descriptor.immuneUntil, { combat, source: combatant }) : null;
      if (immuneWindow?.roundTurn) await setNpcAbilityTurnImmunity(combat, item.id, target.id, immuneWindow.roundTurn);
      if (descriptor.oncePerTurnPerTarget) usedTargetIds.push(target.id);
      // #1785: remembered only now that a save was actually rolled.
      if (descriptor.oncePerRoundPerTarget) await setAbilityMemory(combat, combatant.id, roundUseKey(abilitySlug, target.id), combat.round ?? 0);
      if (descriptor.mode === "auto") {
        // #988: a failed save applies the rolled table entry.
        let degree = rolled && descriptor.degrees[outcome]?.randomTable ? rolled.entry.outcome : descriptor.degrees[outcome];
        let auraNotes = [];
        let raiseState = null;
        if (descriptor.family === "auraLinked") {
          // #1097: the greater block for an already-affected failure, a rolled
          // duration resolved once, and the GM notes for what can't be modeled.
          const picked = pickBlock({ descriptor, degree: outcome, affected: priorAffected });
          const resolved = await resolveBlockDurations(picked, rollDiceTotal);
          degree = resolved.block;
          auraNotes = [...collectGmNotes(picked), ...resolved.notes];
          // #1784: a `raise` ability (Consume Death) raises an existing condition this creature's own gaze
          // applied, instead of applying the fresh value.
          if (descriptor.raise) {
            raiseState = planRaise(descriptor.raise, target, combatant, outcome);
            if (raiseState) degree = { ...degree, conditions: degree.conditions.map((c) => (c.slug === descriptor.raise.slug ? { ...c, value: raiseState.value } : c)) };
          }
        } else if (descriptor.family === "override") {
          // #1103: a reviewed override may carry GM notes for the pieces the
          // module cannot model (Flash Web's sickened lock, Steal Breath's riders).
          // #2448: a rolled duration is rolled once per affected creature (this loop runs per target).
          const resolved = await resolveBlockDurations(degree, rollDiceTotal);
          auraNotes = [...collectGmNotes(degree), ...resolved.notes];
          degree = resolved.block;
        }
        let sustainOptions = {};
        let record = null;
        if (sustain && degree && !degree.none) {
          // #1102: escalation raises this ability's condition on a target it already affects.
          const prior = priorEntry?.targets?.find((t) => t.id === target.id) ?? null;
          const escalated = escalatedDegree(degree, outcome, descriptor.escalation, prior);
          degree = escalated.degree;
          record = {
            id: target.id,
            outcome,
            ...(escalated.values ? { values: escalated.values } : {}),
            ...(descriptor.compulsion && (!descriptor.compulsion.criticalFailureOnly || outcome === "criticalFailure") ? { compelled: true } : {}),
          };
          sustainOptions = {
            sustain: sustainTag,
            extraCtx: {
              effectFlags: { sustained: sustainFlags({ sourceTokenId: combatant.token?.id ?? null, abilitySlug, maxRounds: sustain.maxRounds ?? null }) },
              effectCreated: (effect) => {
                record.effectId = effect.id;
              },
            },
          };
        }
        // #1795: a basic save's damage (Focus Gaze against the Solar Flare aura): rolled once, scaled by the degree.
        const basicNote = descriptor.basicDamage ? await applyAuraBasicDamage(descriptor.basicDamage, outcome, target) : null;
        const applied = await applyNpcAbilityDegree(combat, combatant, item, target, degree, {
          dc: descriptor.dc,
          ...sustainOptions,
          // #1610: a destroyLiquids outcome only queues; the dialog after the loop deletes.
          extraCtx: { ...(sustainOptions.extraCtx ?? {}), queueDestruction: (entry) => destructionQueue.push(entry) },
        });
        // #1784: an unflagged Drained the gaze's aura applied is claimed once this creature raises it.
        if (raiseState?.claim) await claimRaisedCondition(target, descriptor.raise, raiseState);
        const selfNotes = await applySelfEffects(combatant, degree?.selfEffects);
        for (const note of auraNotes) await whisperGmContent(`<p>${item.name} vs ${target.name}: ${note}</p>`);
        if (record) sustained.push(record);
        // #1105: a random-table result names the roll that picked its effect.
        const rolledEntry = rolled && descriptor.degrees[outcome]?.randomTable ? `rolled ${rolled.total} on the d${descriptor.random.die}: ` : "";
        results.push({ targetId: target.id, outcome, applied: [basicNote, `${rolledEntry}${applied}`, ...selfNotes].filter(Boolean).join("; "), ...(rolledNote ? { rolledNote } : {}) });
      } else {
        const text = descriptor.degreeText?.[outcome];
        results.push({ targetId: target.id, outcome, ...(rolledNote ? { rolledNote } : {}) });
        gmLines.push(`${target.name}: apply by hand: ${text ?? "see the ability card"}`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #915: ${item.name} against ${target.name} failed:`, err.message);
      results.push({ targetId: target.id, text: "not resolved" });
      gmLines.push(`${target.name}: failed (${err.message}) -- resolve by hand`);
    }
  }
  // #1610: the GM confirms which queued liquid items are destroyed (nothing is deleted before this).
  if (destructionQueue.length) await resolveItemDestruction({ item, queue: destructionQueue, results, gmLines });
  if (sustain && sustained.length) {
    await recordSustaining(combatant.actor, abilitySlug, buildSustainingEntry({ combat, combatant, item, descriptor, abilitySlug, sustained, priorEntry }));
  }
  if (descriptor.family === "override") { const appears = await revealForFrighten(combat, combatant, item); if (appears) gmLines.push(appears); } // #2874: Frighten reveals a poltergeist
  if (descriptor.riderText) gmLines.push(`Also applies (by hand): ${descriptor.riderText}`);
  if (descriptor.cardNote) gmLines.push(descriptor.cardNote);
  if (descriptor.mode === "auto" && descriptor.family === "sustained") gmLines.push("Outcome from the reviewed sustained-ability table");
  // #935: where an automatic outcome came from, for the GM's review.
  if (descriptor.mode === "auto" && descriptor.family === "inline") gmLines.push("Outcome parsed from the ability's inline text");
  if (descriptor.mode === "auto" && descriptor.family === "override") gmLines.push("Outcome from the reviewed override table");
  if (descriptor.mode === "auto" && descriptor.family === "auraLinked") gmLines.push("Outcome from the reviewed aura-linked table");
  return {
    performed: true,
    results,
    gmNote: gmLines.join("\n"),
    // #1097: recorded on the turn state by applyAgentDecision.
    ...(usedTargetIds.length ? { auraUsed: { abilityName: item.name, targetIds: usedTargetIds } } : {}),
  };
}

/**
 * #1795: a basic save's damage for an aura-linked ability whose damage was read from its sibling aura
 * (`{ formula, damageType }`): rolled once and applied as a basic save (none on a critical success, half
 * on a success, full on a failure, double on a critical failure). Returns the card text, or a hand-apply
 * note when it could not be applied. Never throws: the ability's conditions still apply.
 */
async function applyAuraBasicDamage(basic, outcome, target) {
  if (outcome === "criticalSuccess") return null;
  const label = `${basic.formula} ${basic.damageType}`;
  try {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const roll = new DamageRollClass(`${basic.formula}[${basic.damageType}]`);
    await roll.evaluate();
    await applyBasicSaveDamage(roll, outcome, target, null, { rollOptions: basic.rollOptions ?? [] }); // area-option-from-caller: basic.rollOptions is the sibling aura's own @Damage |options: tail (siblingDamageOf, #3635), never added here
    const scale = outcome === "success" ? "half" : outcome === "criticalFailure" ? "double" : "full";
    return `${label} damage (${scale})`;
  } catch (err) {
    console.error(`${MODULE_ID} | #1795: applying ${label} damage failed:`, err?.message);
    return `${label} damage could not be applied -- apply it by hand`;
  }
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
        await combatant.actor.applyDamage({ damage: roll, token: combatant.token });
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

/** Moves one target's expiry to the source's next turn end (re-applying the
 * degree's conditions without a roll: restoring any that ended).
 *
 * #1627 (owner ruling 2026-12-04): a Sustain never escalates. Soul Scream "can
 * Sustain it for up to 6 rounds; each time it does, it repeats the effect
 * without a new save", and only "further failed saves ... increase the
 * stupefied value by 1, to a maximum of Stupefied 4" (critical failure by 2).
 * A Sustain makes no save, so it is not a further failed save. The target's own
 * recorded degree is re-applied with `refresh: true`, and applyNpcAbilityDegree
 * treats a condition already at least that value as "already at least that",
 * so nothing rises. Escalation comes only from a new save (a creature entering
 * the emanation, or a fresh use). Pinned in tests/dungeon-combat-sustained-save.test.mjs. */
async function refreshSustainedTarget(combat, source, target, t, entry) {
  const item = actorActionItems(source.actor).find((i) => i.id === entry.itemId);
  const descriptor = item ? parseSaveAbility(item) : null;
  const degree = descriptor?.degrees?.[t.outcome];
  if (!degree || degree.none) return;
  const current = combat.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [];
  const stale = current.filter((e) => sustainTagMatches(e, source.id, entry.abilitySlug, target.id));
  if (stale.length) await combat.setFlag(MODULE_ID, "npcAbilityExpiry", current.filter((e) => !stale.includes(e)));
  // Conditions only: a repeat never re-grants an effect item or re-drops items.
  const repeat = { ...degree, effects: [], immuneSeconds: null };
  await applyNpcAbilityDegree(combat, source, item, target, repeat, {
    dc: descriptor.dc,
    sustain: { sourceId: source.id, abilitySlug: entry.abilitySlug },
    refresh: true,
  });
}

function sustainDepsFor(combat, combatant) {
  return {
    combat,
    targetOf: (id) => combatantById(combat, id),
    isAlive: sustainedAlive,
    inArea: (target, entry) => sustainTargetInArea(combat, combatant, target, entry),
    hasEffect: (target, entry, t) => sustainHasEffect(combatant, target, entry, t),
    refreshTarget: (target, t, entry) => refreshSustainedTarget(combat, combatant, target, t, entry),
    nextUntil: () => endOfTargetsNextTurn(combat, combatant.id),
    alliesInView: (entry) => sustainAlliesInView(combat, combatant, entry).filter((c) => !c.trusted),
    extendMark: (target, t, entry, designated) => extendSustainedMark(combat, combatant, target, t, entry, designated),
    whisper: whisperGmContent,
    ...selfSustainDeps(combatant.actor, combat), // #2490: a self-flagged record's effect check and extender
  };
}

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
    const distanceFeet = pf2eDistanceFeet(combatant.token, source.token, gridSize, gridDistanceFt);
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

/**
 * Executes exactly one chosen candidate for `combatantId`'s current turn in
 * `combat`, updates the per-turn state, and advances the turn once actions
 * run out or `endTurn` was chosen. Returns the pending-turn shape for the
 * *next* iteration (same shape getPendingAgentTurn returns), or `null` once
 * the turn has actually ended. The only mutation path an external process
 * ever reaches — see module.mjs's api.applyAgentDecision.
 */
export async function applyAgentDecision(
  combat,
  combatantId,
  candidateId,
  rationale = null,
  decisionInfo = null,
) {
  // #1188: nothing is decided while a soul-ability card waits for the GM.
  if (readPendingSoul(combat, combatantId)) return null;
  const pending = await getPendingAgentTurn(combat);
  if (!pending || pending.combatantId !== combatantId) return null;
  const candidate = pending.candidates.find((c) => c.id === candidateId);
  if (!candidate) return null;
  // #952: what else was offered for this decision (chosen one marked,
  // capped), and how it was made -- `decisionInfo` is
  // runAgentDecisionLoop's {source: "model", meta}; an external caller
  // (module.api) passes none and gets the alternatives alone.
  const { alternatives, moreCount } = buildDecisionAlternatives(pending.candidates, candidateId);
  const recordInfo = {
    alternatives,
    moreCount,
    meta: decisionInfo?.meta ?? null,
    candidateStage: decisionInfo?.candidateStage ?? null,
    confirmation: decisionInfo?.confirmation ?? null, // #1188
  };

  const combatant = combat.combatant;
  const hitPointsBefore = hitPointSnapshot(combat); // #3058: what the Strikes below really dealt is the target's drop
  // #925: whatever this candidate's executor returned, for the AI turn card
  // and agentLog (recordAgentAction below). Stays undefined when the
  // branch found nothing to act on (target gone).
  let executionResult;
  // #1688: how far a Stride moved (strideByPosture returns only a status string).
  let strideMove = null;
  // #920: who this action is hostile against, resolved under the same
  // detection filter every executor below uses -- ends any Antagonize floor
  // those combatants hold on this one once the action is really taken.
  let hostileIds = hostileTargetIdsOf(candidate);
  if (hostileIds.length) {
    const detectable = new Set(detectableOpponents(combat, combatant).map((c) => c.id));
    hostileIds = hostileIds.filter((id) => detectable.has(id));
  }
  // #910: what applyCandidateToTurnState charges -- a feat candidate gains
  // the number of Strikes its executor really made (MAP).
  let applied = candidate;
  // #1554: a candidate chosen before the creature assumed a form that forbids it is refused.
  const formRefusal = formExecutionRefusal(combatant.actor, candidate, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null));
  // #1664: and one chosen before Steal Breath landed (an auditory action while it can't speak).
  const speechRefusal = formRefusal ? null : speechExecutionRefusal(combatant.actor, candidate, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null));
  // #1674: and a bite chosen before the vermlek crawled into a body.
  const inhabitRefusal = formRefusal || speechRefusal ? null : inhabitExecutionRefusal(combatant.actor, candidate);
  // #1668: and a concentrate action chosen before the creature began raging.
  const rageRefusal = formRefusal || speechRefusal || inhabitRefusal ? null : rageExecutionRefusal(combatant.actor, candidate, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null));
  if (formRefusal || speechRefusal || inhabitRefusal || rageRefusal) {
    executionResult = { skipped: formRefusal ?? speechRefusal ?? inhabitRefusal ?? rageRefusal };
  } else if (candidate.type === "stride" && candidate.posture === "takeoff") {
    executionResult = await takeOff(combatant); // #2917: Fly straight up; one action, and none when nothing changed
    if (!executionResult.performed) applied = { ...candidate, cost: 0 };
  } else if (candidate.type === "stride" && candidate.posture === "landMount") {
    executionResult = await executeLandMount(combat, combatant, candidate); // #3643: Fly the mount to the ground; none when it is no longer airborne
    if (!executionResult.performed) applied = { ...candidate, cost: 0 };
  } else if (candidate.type === "stride" && (candidate.posture === "hover" || candidate.posture === "land")) {
    executionResult = await executeHoverOrLand(combat, combatant, candidate, FLYER_CORE); // #3256: Fly 0 feet or Fly to the ground; none when nothing changed
    if (!executionResult.performed) applied = { ...candidate, cost: 0 };
  } else if (candidate.type === "stride") {
    let target = candidate.targetId
      ? resolveOpponentForTurn(combat, combatant, candidate.targetId)
      : null;
    if (candidate.posture === "reposition") {
      // No real combatant to look up (#103) - a synthetic target whose
      // only job is to give strideByPosture/posturePath an {x, y} to
      // project away from. Re-resolved fresh here rather than trusting
      // stale position data off the candidate, matching every other
      // tier-resolving function in this file's "re-resolve at execution
      // time" convention - the hazard (or the combatant) may have moved
      // between candidate generation and this decision being applied.
      const gridSize = combat.scene?.grid?.size ?? 100;
      const hazard = nearestHazardousRegionPoint(
        combat.scene,
        combatant.token,
        gridSize,
      );
      target = hazard ? { token: { x: hazard.x, y: hazard.y } } : null;
    }
    // #2127: the mist's only Stride heads for its coffin (re-resolved now; a coffin that is gone leaves End Turn).
    if (candidate.mistEscape && mistEscapeExpired(mistEscapeRecord(combatant.actor), game.time?.worldTime ?? 0)) {
      await endMistEscape(combat, combatant, "expired", mistEscapeDeps());
      target = null;
    } else if (candidate.mistEscape) {
      const coffin = Array.from(combat.scene?.tokens?.contents ?? []).find((t) => t.id === mistEscapeRecord(combatant.actor)?.coffinTokenId);
      target = coffin ? { token: coffin } : null;
    }
    const strideFrom = { x: combatant.token.x, y: combatant.token.y };
    executionResult = await strideByPosture(combat, combatant, candidate.posture, target);
    if (isStrideRefusal(executionResult)) { // #3710: a Stride that did not happen is free, remembered for the turn, and told to the GM once
      applied = { ...candidate, cost: 0 };
      await setAgentTurnState(combat, combatant.id, recordRefusedStride(getAgentTurnState(combat, combatant.id), candidate));
      await whisperGmContent(game.i18n.format("PF2EDC.Dungeon.Agent.StrideRefused", { name: foundry.utils.escapeHTML?.(String(combatant.name)) ?? String(combatant.name), foe: foundry.utils.escapeHTML?.(String(target?.name ?? "its goal")) ?? String(target?.name ?? "its goal"), reason: executionResult.replaceAll("-", " ") }));
    }
    if (candidate.mistEscape && target && hasArrived(combatant.token, target.token, combat.scene?.grid?.size ?? 100)) await endMistEscape(combat, combatant, "arrived", mistEscapeDeps());
    // #1688: the log records how far the Stride went (straight-line squares between start and end).
    const gridFt = combat.scene?.grid?.distance ?? 5;
    strideMove = { mode: effectiveMoveMode(combatant.actor, "land"), feet: chebyshevSquares(strideFrom, { x: combatant.token.x, y: combatant.token.y }, combat.scene?.grid?.size ?? 100) * gridFt };
  } else if (candidate.type === "seek") {
    // #616: matrix/conditions refresh inside performSeek, so the next
    // getPendingAgentTurn (below) rebuilds candidates from the new matrix.
    // #1046: flip a marked-effect Seek toggle (Harsh Judgement) around each roll.
    const seekRiders = [];
    const seekResults = await performSeek(combat, combatant, {
      aroundRoll: async (sneakerId, run) => {
        const sneaker = combat.combatants.find((c) => c.id === sneakerId);
        const r = await withMarkedToggle(combat, combatant, sneaker, "seek", run);
        seekRiders.push(...r.riders);
        return r.result;
      },
    });
    executionResult = seekRiders.length ? { seekResults, riders: seekRiders } : seekResults;
  } else if (candidate.type === "strike" && formBlocksStrikeSlug(combatant.actor, candidate.actionSlug)) {
    // #1077: the creature assumed a form earlier this turn that can't Strike.
    executionResult = { skipped: "in a form that cannot Strike" };
  } else if (candidate.type === "strike") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target) {
      const gridSize = combat.scene?.grid?.size ?? 100;
      const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
      const action = (combatant.actor?.system?.actions ?? []).find(
        (a) =>
          a.type === "strike" &&
          (a.item?.slug ?? a.slug ?? a.label) === candidate.actionSlug,
      );
      const check = action
        ? strikeInReach(combatant, target, action, gridSize, gridDistanceFt)
        : null;
      if (check && !check.inReach) {
        hostileIds = [];
        await reportStrikeOutOfReach({
          combat,
          combatant,
          target,
          candidate,
          distance: check.distance,
          reach: check.reach,
        });
        executionResult = { skipped: "target out of reach" };
      } else {
        executionResult = await withSwallowOffGuard(combat, combatant, target, () => rollAndApplyStrikeAtVariant(
          combat,
          combatant,
          target,
          candidate.actionSlug,
          candidate.variantIndex,
        ));
      }
    }
  } else if (candidate.spellshape?.modification?.kind === "extraTargets") { executionResult = await castSplit(combat, combatant, candidate, { castSpellEntry, applyAttackSpellOutcome, applySaveSpellOutcome, applyDefeatIfReducedToZero }); // #2162, #2388: Split Shot / Split Hex live in spellshape-extra-targets.mjs
  } else if (candidate.type === "cast") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target && !reachCastOutOfRange(combat, combatant, target, candidate))
      executionResult = await castSpellAndApplySave(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        spellshapeCastOptions(candidate),
      );
  } else if (candidate.type === "castArea") {
    const targets = withBondedGuardians(detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    ), combat); // #2360: the host's hidden guardian takes the area too
    if (targets.length)
      executionResult = await castAreaSpellAndApplySaves(
        combatant,
        targets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        { centerType: candidate.centerType, centerId: candidate.centerId },
        spellshapeCastOptions(candidate),
      );
  } else if (candidate.type === "castAttack") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target && !reachCastOutOfRange(combat, combatant, target, candidate))
      executionResult = await castAttackSpellAndApplyRoll(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        spellshapeCastOptions(candidate),
      );
  } else if (candidate.type === "castDebuff") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target)
      executionResult = await castDebuffSpellAndApplyCondition(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        candidate.conditionsByOutcome,
      );
  } else if (candidate.type === "breathWeapon") {
    const targets = withBondedGuardians(detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    ), combat); // #2360: the host's hidden guardian takes the area too
    if (targets.length)
      executionResult = await castBreathWeaponAndApplyDamage(
        combat,
        combatant,
        targets,
        candidate.itemId,
        candidate.damageFormula,
        candidate.damageType,
        candidate.save,
        candidate.dc,
        candidate.rechargeFormula,
        { centerType: candidate.centerType, centerId: candidate.centerId },
        candidate.damage,
      );
    // #1700: a pending Volcanic Purge for this breath burns the creatures that failed their save.
    const breathItem = combatant.actor?.items?.get(candidate.itemId);
    if (breathItem && Array.isArray(executionResult)) await consumeVolcanicPurge(combat, combatant, actionItemSlug(breathItem), executionResult, targets);
    if (breathItem && Array.isArray(executionResult)) await recordSmoke(combat, combatant, { item: breathItem, centerType: candidate.centerType, centerId: candidate.centerId }, SMOKE_CORE); // #2418
  } else if (candidate.type === "multiStrike") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target) {
      // Re-resolved fresh here (not trusted from candidate-build time)
      // since the turn's mapIncrement is this decision's own starting MAP
      // variant for the whole bundle — same "re-resolve at execution time"
      // convention every other tier-resolving branch in this function uses.
      const turnState = getAgentTurnState(combat, combatant.id);
      executionResult = await withSwallowOffGuard(combat, combatant, target, () => castMultiStrikeBundleAndApply(
        combat,
        combatant,
        target,
        candidate.strikes,
        turnState.mapIncrement,
      ));
    }
  } else if (candidate.type === "castChain") {
    const opponentsById = new Map(
      detectableOpponents(combat, combatant).map((c) => [c.id, c]),
    );
    const orderedTargets = [candidate.targetId, ...candidate.chainedIds]
      .map((id) => opponentsById.get(id))
      .filter(Boolean);
    if (orderedTargets.length)
      executionResult = await castChainSpellAndApplySaves(
        combatant,
        orderedTargets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
      );
  } else if (candidate.type === "castHeal") {
    const target = combatantAllies(combat, combatant).find(
      (c) => c.id === candidate.targetId,
    );
    if (target)
      executionResult = await castHealSpellAndApply(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
      );
  } else if (candidate.type === "castBuff") {
    const target = combatantAllies(combat, combatant).find(
      (c) => c.id === candidate.targetId,
    );
    if (target)
      executionResult = await castBuffSpellAndApply(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
      );
  } else if (candidate.type === "castAreaTier") {
    const targets = withBondedGuardians(detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    ), combat); // #2360: the host's hidden guardian takes the area too
    if (targets.length)
      executionResult = await castTierScalingAreaSpellAndApplySaves(
        combatant,
        targets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        candidate.cost,
        { centerType: candidate.centerType, centerId: candidate.centerId },
      );
  } else if (candidate.type === "castDualHarm") {
    // The harm-direction effect only ever targets opponents (never an
    // ally, per #174's design) at both single-target tiers, so this
    // reuses #118's own castSpellAndApplySave unchanged - confirmed live
    // its damage roll applies correctly through the standard IWR-
    // respecting path regardless of which spell/creature-type combination
    // produced it.
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target)
      executionResult = await castSpellAndApplySave(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
      );
  } else if (candidate.type === "castDualHeal") {
    const target = combatantAllies(combat, combatant).find(
      (c) => c.id === candidate.targetId,
    );
    if (target)
      executionResult = await castDualHealAndApply(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        candidate.bonus,
      );
  } else if (candidate.type === "castDualArea") {
    // Unlike every other area candidate, this one draws from BOTH pools
    // without allegiance discrimination (#174, per the spell's own RAW
    // text) - harmIds/healIds may each contain a mix of opponent and
    // ally ids.
    const allNearby = [
      ...detectableOpponents(combat, combatant),
      ...combatantAllies(combat, combatant),
    ];
    const harmTargets = allNearby.filter((c) =>
      candidate.harmIds.includes(c.id),
    );
    const healTargets = allNearby.filter((c) =>
      candidate.healIds.includes(c.id),
    );
    if (harmTargets.length || healTargets.length)
      executionResult = await castDualAreaAndApply(
        combatant,
        harmTargets,
        healTargets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
      );
  } else if (candidate.type === "castTargetCount") {
    // Pre-selected targets are drawn from a single pool at candidate-build
    // time (allies for a healing-trait spell, opponents otherwise), but
    // dispatch doesn't need to know which - searching both is cheap and
    // correct regardless.
    const allNearby = [
      ...detectableOpponents(combat, combatant),
      ...combatantAllies(combat, combatant),
    ];
    const targets = allNearby.filter((c) => candidate.targetIds.includes(c.id));
    if (targets.length)
      executionResult = await castTargetCountSpellAndApply(
        combatant,
        targets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
      );
  } else if (candidate.type === "castAutoHitAreaTier") {
    const targets = withBondedGuardians(detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    ), combat); // #2360: the host's hidden guardian takes the area too
    if (targets.length)
      executionResult = await castAutoHitAreaSpellAndApplyDamage(
        combatant,
        targets,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        candidate.cost,
        { centerType: candidate.centerType, centerId: candidate.centerId },
      );
  } else if (candidate.type === "castBattleForm") { const result = await executeBattleFormSpell(combat, combatant, candidate, BATTLE_FORM_SPELL_CORE); if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale); executionResult = result; // #3958
  } else if (candidate.type === "maneuver") {
    executionResult = await executeManeuverCandidate(combat, combatant, candidate);
  } else if (candidate.type === "feat") {
    const result = await executeFeatCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "npcAbility") {
    const result = await executeNpcAbilityCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "npcMove") {
    const result = await executeNpcMoveCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    // #932: its Strike (if one was made) counts toward MAP, and only a
    // Strike makes the ability hostile (#920).
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    if (candidate.kind === "trample") {
      // #1346: Trample is hostile against exactly the creatures it ran over
      // (still filtered to those the trampler can detect).
      const detectable = new Set(detectableOpponents(combat, combatant).map((c) => c.id));
      hostileIds = (result.trampledIds ?? []).filter((id) => detectable.has(id));
    } else if (!result.attacks) hostileIds = [];
    executionResult = result;
  } else if (candidate.type === "npcSelf") {
    // #1188: Drain Soul / Trap Soul on a PC the setting guards -- hold for the
    // GM's card BEFORE any cost is spent or save rolled. Re-checked against the
    // live setting; `confirmed` marks the run the GM already allowed.
    if (SOUL_CONFIRM_FAMILIES.includes(candidate.family) && !decisionInfo?.confirmed) {
      const hold = await requestSoulConfirm(combat, combatant, candidate, { rationale, meta: decisionInfo?.meta ?? null });
      if (hold.confirmPending) return null;
      if (hold.excluded) {
        noteAgentPhase(combat, combatant.id, "decision");
        seam.armAgentTimeout(combat, combatant);
        return getPendingAgentTurn(combat);
      }
    }
    // #934: a self-buff or self-heal -- not hostile, no attack.
    const result = await executeNpcSelfCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    // #1747: a self ability that made a Strike (Defensive Slam) counts toward MAP and is hostile to its target.
    if (result.attacks) applied = { ...candidate, attacks: result.attacks };
    executionResult = result;
  } else if (candidate.type === "suppressCurse") {
    // #1096: suppress a suppressible curse for a round (1 action). A failed
    // disable spends nothing and the GM is told why.
    const result = await executeSuppressCurse(combatant, candidate, { combat, whisper: whisperGmContent });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "sustain") {
    // #1102: Sustain a live save-ability effect (1 action); nothing left to
    // sustain spends nothing.
    const result = candidate.spellSourceId
      ? await executeSpellSustain(combat, combatant, candidate) // #2346: a spell in play, not an ability record
      : await executeSustain(combatant, candidate, sustainDepsFor(combat, combatant));
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "retch") {
    // #2353: the 1-action Retch (Will DC 29) from Light of Avarice's sickness; a failed save still spends the action.
    const result = await executeRetch(combat, combatant, { rollSaveWithReactions, worldTime: () => globalThis.game?.time?.worldTime });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "dismissMark") {
    const result = await executeDismissMark(combatant, candidate, dismissDepsFor(combat));
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "saveOutcomeEscape") {
    // #987: the only action a restrictActions outcome allows.
    const result = await executeEscapeSave(combatant, candidate, saveOutcomeDeps());
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "npcSummon") {
    // #983: a summon or conjure -- not hostile, no attack; a failed spawn
    // spends nothing.
    const result = await executeNpcSummonCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "commandMinion") {
    // #983: the summoner spends its action; each minion takes its own two.
    const result = await executeCommandMinionCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "dismissSummon") {
    const result = await executeDismissSummonCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "areaMove") {
    // #1104: Hurricane Blast with the direction the AI scored best.
    const result = await executeAreaMoveCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "solidifyMist") {
    // #1104: the zone, then the single Immobilized creature.
    const result = await executeSolidifyMistCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "escapeMist") {
    const result = await executeEscapeMist(combatant, mistDeps(combat), { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement }); // #3161: Escape has the attack trait (MAP)
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "entanglingRune") {
    // #1611: the trapping rune's Region.
    const result = await executeEntanglingRuneCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "escapeRune") {
    const result = await executeEscapeRune(combatant, runeDeps(combat), { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "escapeWeb") {
    // #1663: Escape from a Flash Web (Athletics or Acrobatics vs the marker's DC).
    const result = await executeEscapeWeb(combatant, webDeps(combat), { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "escapeSwallow") {
    // #1421: the swallowed creature's Escape roll.
    const result = await executeSwallowEscape(combat, combatant, { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "escapeAttach") {
    // #2738: the attached host's Escape (an AI host; a player's card is read by handleAttachEscape).
    const result = await executeAttachEscape(combat, combatant, candidate, undefined, { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "escapeGrab") {
    // #2968: a held creature's Escape from one recorded grabber (attack trait: MAP, and it counts as an attack).
    const result = await executeEscapeGrab(combat, combatant, candidate, { mapIncrement: getAgentTurnState(combat, combatantId).mapIncrement, onCritFail: (c) => runEscapeCritFailReaction(combat, c, { collect: collectEscapeCritFailOptions, resolve: resolveReactions, execute: executeCounterStrikeReaction }) }); // #3505
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  } else if (candidate.type === "endTimedSelfState") {
    // #1743: the free-action early end of a timed self-state (Ectoplasmic Form).
    const result = await endTimedSelfState(combat, combatant, { reason: "earlyEnd", effectId: candidate.effectId });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "endedByInteract") {
    // #2382: an Interact toward an ended-by effect (npc-ended-by-execute.mjs counts it).
    const result = await executeInteract(combat, combatant, candidate, ENDED_BY_CORE);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "swirlTimedSelfState") {
    // #1747: Crimson Shroud's Interact.
    const result = await swirlTimedSelfState(combat, combatant, { effectId: candidate.effectId });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "dismissBeauty") {
    // #1097: the Naiad Queen's Dismiss of her lasting effect.
    const result = await executeDismiss(combatant, candidate, { combat, announce: (html) => announceSummon(combat, html) });
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "npcStrike") {
    const result = await executeNpcStrikeCandidate(combat, combatant, candidate);
    // Not legal any more (a stale grab, a target out of reach, a spent net):
    // nothing spent, the pick dropped.
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    // #933: each shape's own MAP rule ("counts as two attacks"; Constrict
    // and Rend are no attacks).
    applied = { ...candidate, attacks: result.attacks ?? 0 };
    executionResult = result;
  }

  // #1120: a cast carrying a spellshape that never started (no target, no save stat, a
  // stale spell) keeps the pending record and spends nothing.
  if (spellshapeCastFailed(candidate, executionResult)) {
    return skipUnperformedFeat(combat, combatant, { ...candidate, name: candidate.summary ?? candidate.id }, rationale);
  }

  // #1389: casting a conflux spell recharges the Spellstrike.
  await rechargeSpellstrikeFromConflux(combat, combatant, candidate, executionResult);

  const strikeRecords = annotateDamaged(strikeRecordsOf(candidate, executionResult), hitPointsBefore, hitPointSnapshot(combat)); // #3058
  // #933: the turn's Strikes, for Rend's "two consecutive Strikes".
  await appendTurnStrikeLog(combat, combatant.id, strikeRecordsOf(candidate, executionResult));
  // #992: hits landed on a creature, for Oath of the Avenger's invocation.
  await recordStrikeHarm(combat, combatant.id, strikeRecordsOf(candidate, executionResult));

  // #925: one row on this combatant's consolidated turn card (replacing the
  // old per-decision GM whisper and stalled-move whisper). Never throws.
  await recordAgentAction(combat, combatant, candidate, executionResult, rationale, decisionInfo?.source ?? "model", recordInfo);

  if (hostileIds.length) await clearAntagonizeOnHostileAction(combat, combatant, hostileIds);
  if (hostileIds.length) await afterHostileActionForClearAsAir(combatant.actor, { combat }); // #2167: a hostile action ends or weakens Clear as Air
  await afterOverflowImpulse(combatant.actor, candidate, executionResult, { combat }); // #2915: an overflow impulse drops the aura, one per round

  // #1668: a rage whose last enemy just fell (or whose creature just dropped) ends after the action.
  await checkRageEnds(combat, combatant);
  // #1747: a move action ends Harden Chitin.
  if (!executionResult?.skipped) await endMoveActionStates(combat, combatant, candidate);

  // #1688: the one write funnel of the creature event log.
  await recordCreatureEvent(combat, combatant, candidate, executionResult, {
    strikeRecords, // #3058: `damaged: false` on a hit that resistance or immunity absorbed in full
    move: strideMove,
  });
  await dropVolcanicPurge(combat, combatant, candidate); // #1700
  await rememberHeadshotDamage(combatant, strikeRecords); // #1879 (#3058: it already skips a hit marked `damaged: false`)

  const turnState = getAgentTurnState(combat, combatantId);
  const nextTurnState = recordLastAction(applyCandidateToTurnState(turnState, applied), {
    type: lastActionTypeOf(candidate),
    // #978: the Strikes just made, each with the damage types of its own
    // Strike's static weapon data (the roll result carries none).
    strikeRecords: strikeRecords.map((r) => ({
      ...r,
      damageTypes: damageTypesForStrike(
        (combatant.actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === r.slug),
      ),
    })),
    spellstrike: executionResult?.spellstrike ?? null, // #1389
  });
  // #1343: a cast that spent a divine spell slot arms Divine Weapon. The turn's
  // feat picks were fetched before the cast, so drop them once (only for an actor
  // that owns the feat) and the next decision re-reads a vocabulary that has it.
  const divineCast = divineSlotCastRecorded({ candidate, executionResult, actor: combatant.actor, turnState });
  nextTurnState.divineSlotCastThisTurn = divineCast.divineSlotCastThisTurn;
  if (divineCast.waterActionThisTurn) nextTurnState.waterActionThisTurn = true; // #3334: Shielding Wave's "used another ability with the water trait this turn"
  nextTurnState.lastAction = markLastActionDivineCast({ lastAction: nextTurnState.lastAction, candidate, executionResult, actor: combatant.actor }); // #3213
  // #1120: Channel Elements puts the aura up, which unlocks impulses the turn's
  // feat picks (fetched before it) never saw -- drop them so the next decision re-reads.
  if (candidate.type === "feat" && candidate.kind === "kineticAura") nextTurnState.maneuverPicks = null;
  // #1390: a Reload changes which weapons are loaded; the turn's feat picks (fetched before it) are stale.
  if (candidate.type === "feat" && (candidate.kind === "reload" || candidate.kind === "gunslinger")) nextTurnState.maneuverPicks = null;
  if (divineCast.offerChanged) {
    const feat = (combatant.actor?.itemTypes?.feat ?? combatant.actor?.items?.contents ?? []).find((i) => i.slug === "divine-weapon");
    if (feat && !actorAlreadyHasEffectFrom(combatant.actor, feat, null)) nextTurnState.maneuverPicks = null;
  }
  // #1097: Focus Beauty's once-per-turn record (the executor cannot write the
  // turn state itself: this write would supersede it).
  if (executionResult?.auraUsed) {
    let recorded = nextTurnState;
    for (const targetId of executionResult.auraUsed.targetIds) recorded = recordUse(recorded, executionResult.auraUsed.abilityName, targetId);
    nextTurnState.usedOnTargets = recorded.usedOnTargets;
  }
  await setAgentTurnState(combat, combatantId, nextTurnState);

  if (nextTurnState.actionsRemaining <= 0 && !liveExtraActions(nextTurnState.extraActions, { round: combat.round, turn: combat.turn }).length) {
    if (game.combats.has(combat.id) && combat.combatant?.id === combatantId)
      await combat.nextTurn();
    return null;
  }
  // Actions remain — re-arm the timeout for the next decision rather than
  // leaving this turn permanently unwatched after one action.
  noteAgentPhase(combat, combatant.id, "decision");
  seam.armAgentTimeout(combat, combatant);
  return getPendingAgentTurn(combat);
}
