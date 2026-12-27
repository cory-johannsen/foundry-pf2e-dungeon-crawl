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
import { withTechnologyControl } from "./technology-control-combat.mjs"; // #2340
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { withUnsettlingMovement } from "./unsettling-movement.mjs"; // #2016
import { makeUnsettlingDeps } from "./unsettling-movement-hooks.mjs"; // #2016
import { applyNpcClaimCorpse, claimOffered } from "./corpselight-hooks.mjs"; // #2301
import { isStrideRefusal, recordRefusedStride, withoutRefusedStrides } from "./stride-refusal.mjs"; // #3710
import { mistEscapeCandidates, hasArrived, mistEscapeExpired, mistEscapeRecord } from "./mist-escape.mjs"; // #2127
import { endMistEscape } from "./mist-escape-runtime.mjs"; // #2127
import { dropWispRestricted } from "./corpselight.mjs"; // #2301
import { isWarshardWeapon } from "./warshard-weapon.mjs"; // #1858
import { SIZE_ORDER } from "./foundry-api.mjs";
import { areHostile, forceIdOf, forcesWriteValue, isAlliedForceCombatant } from "./force-hostility.mjs";
import {
  pendingInitiativeIds,
} from "./player-initiative.mjs";
import { getRunState, ensureAiHistoryId } from "./dungeon-runner.mjs";
import { knownInfoField, takeAssessment } from "./strategic-assessment.mjs";
import { archiveAiLogToJournals } from "./ai-history-journals.mjs";
import { encounterLabel, runDisplayName } from "./ai-history-pages.mjs";
import { logCombatantLabel } from "./ui/ai-action-log-view.mjs";
import { aiTurnsHeld, holdAgentTurn, buildHeldPendingTurn } from "./scratch-hold-ai.mjs"; // #3082
import { dancingActionsUsed } from "./forced-actions.mjs"; // #3450
import {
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
  parseReactiveStrikeWeaponRestriction,
  AGENT_MELEE_REACH_SQUARES,
  DEMORALIZE_RANGE_SQUARES,
  buildManeuverVocabulary,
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
  modelFacingSelfVocabulary, // #2726
} from "./agent-candidates.mjs";
import { hitPointSnapshot, annotateDamaged } from "./strike-damage-dealt.mjs"; // #3058
import { NOOP_TIMER, createSetupTimer, summarizeSetup, formatSetupLine } from "./setup-timing.mjs";
import { isRegenerationActive, applyHealing as applyNpcHealing } from "./npc-regeneration.mjs"; // #1671, #1931
import { bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "./bond.mjs"; // #1673
import { raisedValue, isOwnRaisable, requiresHolds, recordUse, roundTurnReached, dismissCandidates, executeDismiss } from "./aura-linked-save.mjs";
import { describeNpcAbility, actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { parseMovementAbility, describeNpcMove, scorePathHits } from "./npc-move-parse.mjs";
import { hasUndyingMythItem, loadUndyingMythTable, undyingMythOffer, useUndyingMyth } from "./undying-myth.mjs"; // #1675
import { initiativeActionItemFor, loadInitiativeActionsTable, useReadTheCards, useWarningHoot, HOOT_FLAG } from "./npc-initiative-actions.mjs"; // #2051
import { getTriggerTable, matchTriggerEntry, takeDamageSource, clearDamageSources, neverFallOffer, useNeverFall, presetChoices } from "./npc-trigger-abilities.mjs"; // #1699, #1759
import { emitOwnEvent, beginOwnDamage, damageTypesOfRoll, attackIsSneakAttack, annotateStrikeRecords } from "./npc-own-event.mjs"; // #1699, #1701
import { registerTurnStartFeatDeps } from "./turn-start-feat-trigger.mjs"; // #2166
import { loadEventTable, getEventTable, matchEventEntry } from "./npc-event-history.mjs"; // #1688
import { loadPossessionTable, matchPossessionEntry, hostSpaceOrigin } from "./npc-fungal-possession.mjs"; // #1702
import { loadChooseOneTable, matchChooseOneEntry, describeChooseOne, debilitationUseful } from "./npc-choose-one.mjs"; // #1701
import { inMarkerHolds } from "./scene-marker.mjs"; // #1935
import { lockedOut as healLockedOut, readCounter, ensureCounter } from "./npc-heal-records.mjs"; // #1935
import { wieldingTwoMelee, oneHandedWeaponHandFree, onlyWielding, hpBelow, loadOwnStateTable, ownStateEntryFor, withWornMeleeFallback } from "./npc-own-state.mjs"; // #1686
import { isApplicableOwnState, describeOwnState, recheckParry, isLivingTarget } from "./npc-own-state-apply.mjs"; // #1686
import { loadNearbyTable, matchNearbyEntry, nearbyCreaturesFor, pickNearest, describeNearbyEntry } from "./npc-nearby-creature.mjs"; // #1687
import {
  loadRiderTable, getRiderTable, matchRiderEntry, divineWeaponEntryFor, rollBreachType, breachEffectSource, mergeExtraRules, describeBreachTable, hasRiderEffect, riderEffectFlag,
} from "./npc-spell-weapon-riders.mjs"; // #1700
import { loadDrainTable, drainEntryFor, drainCheckNeeded } from "./npc-drain.mjs"; // #1684
import { describeDrainOffer } from "./npc-drain-apply.mjs"; // #1684
import { loadStrikeSaveTable } from "./npc-strike-save.mjs"; // #2379
import { loadMoveSaveTable } from "./npc-move-save.mjs";
import { executeSpellSustain } from "./spells-in-play-turn.mjs"; // #2346 // #2380
import { finishMoveSave } from "./npc-move-save-execute.mjs"; // #2380
import { takeOptionalEndStrike } from "./npc-optional-end-strike.mjs"; // #2809
import { loadDiveTable } from "./npc-powerful-dive.mjs"; // #2397
import { takeoffFor, takeOff } from "./flyer-takeoff.mjs"; // #2917, #3256
import { hoverLandFor, executeHoverOrLand } from "./flyer-fall.mjs"; // #3256
import { landMountFor, executeLandMount } from "./mount-land.mjs"; // #3643
import { executeStrikeThenSave } from "./npc-strike-save-execute.mjs"; // #2379
import { placeToken } from "./scripted-move.mjs"; // #3820
import { loadHatTossTable, executeHatToss } from "./hat-toss.mjs"; // #2758
import { controlledTurnMode, announceControlledTurn } from "./controlled-creature.mjs"; // #2965
import { withThrallOrders, endRefusedThrallTurn, heuristicThrallOrders, heuristicTurnRefused } from "./controlled-creature-turn.mjs"; // #2965, #3291, #3531
import { loadGrabSaveTable, grabSaveEntryFor, grabSaveTargets, describeGrabSaveOffer } from "./npc-grab-save.mjs"; // #2023
import { CORPSE_HEAL_EFFECT_FAMILY, applyCorpseHealEffect } from "./npc-corpse-heal-effect.mjs"; // #3041
import { loadStrikeRiderTable, riderFor, conditionFactsOf } from "./strike-target-riders.mjs"; // #2790
import { grabHoldsOf } from "./grab-limb-holds.mjs"; // #1917
import { executeAttachEscape } from "./attach-rider.mjs"; // #2738
import { executeEscapeGrab } from "./escape-grab.mjs"; // #2968
import { runEscapeCritFailReaction } from "./escape-crit-fail-reaction.mjs"; // #3505
import { loadAttachTable } from "./npc-attach.mjs"; // #2738
import { costScaledAreaSaveEntries, executeCostScaledAreaSave } from "./mandible-frenzy.mjs"; // #2230
import { bloodSprayEntries, executeBloodSpray, BLOOD_SPRAY_FAMILY } from "./blood-engorged.mjs"; // #2746
import { suspendSoulEntries, executeSuspendSoul, loadSuspendBrandTable, SUSPEND_SOUL_FAMILY } from "./suspend-soul.mjs"; // #2766
import { brandEntries, executeBrand, BRAND_FAMILY } from "./brand-of-impenitent.mjs"; // #2766
import { swarmingBitesEntries, executeSwarmingBites, runFollowUp, SWARMING_BITES_FAMILY } from "./swarming-bites.mjs"; // #2799
import { loadPleromaTable, pleromaEntries, executeGenerateSphere, executePropelSphere, GENERATE_FAMILY, PROPEL_FAMILY } from "./pleroma-spheres.mjs"; // #2981
import { armyGrabEntries, executeArmyGrab, ARMY_GRAB_FAMILY } from "./giant-ant-army.mjs"; // #2229
import { bondEntries, executeBondAbility, bondedCandidateFilter, isHiddenBondedGuardian, retaliateGate, BOND_FAMILY, RELEASE_FAMILY } from "./bond-lifecycle.mjs"; // #2011
import { applyAllyArea } from "./npc-ally-area-apply.mjs"; // #1758
import { loadMarkedTable, getMarkedTable, markedEntryFor, legalFoes, allyAudience } from "./npc-marked-target.mjs"; // #1760
import { loadGatedTable, getGatedTable, gatedEntryFor, entryWired, evaluateGate, gateFactsFromItems, consumptionPlan, describeGate, roomTagsFromFlag, usesFlagRecharge, GATED_SELF_FLAG } from "./npc-gated-self.mjs"; // #1744
import { applyGatedSelf } from "./npc-gated-self-apply.mjs"; // #1744
import { loadCastTable, getCastTable, castEntryFor, describeOption } from "./npc-cast-with-ability.mjs"; // #1748
import { castWithAbilityCandidates, applyNpcCastWithAbility } from "./npc-cast-with-ability-runtime.mjs"; // #1748
import { loadCheckTable, getCheckTable, checkEntryFor, legalCheckTargets, targetCap, skipImmune, marksOf, immuneToTraits, describeCheckEntry } from "./npc-check-abilities.mjs"; // #1761
import { loadFireTable, fireEntryFor, foesInFireRange, attunementMet, readAreaSave, getFireTable, findAttunement, currentAttunement, chooseAttunement, switchAttunement } from "./npc-fire-abilities.mjs"; // #1591
import { loadSwallowTable, swallowEntryFor, swallowDecision, ruptureFrees, swallowedAttackLegal } from "./npc-swallow.mjs"; // #1421
import { getCarryTable, loadCarryTable, carryAllowance, carryForbidsFly, carryDestination, carryEntries } from "./npc-carry.mjs";
import { immuneToCriticalHits, releaseExpiredGrab, requireAllNamedStrikes } from "./npc-move-trailing.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { isAtopRockOrEarth } from "./rock-earth-terrain.mjs";
import { findMagicalDarknessAreasAt } from "./magical-darkness.mjs";
import { visibilityBetween, movementLightFacts, readLightSources } from "./light-adapter.mjs"; // #1424
import { bleedLockedRecovery } from "./bleed-lock.mjs"; // #1965
import { flatCheckDcFor, lightAt } from "./light-model.mjs"; // #1424
import { unevenZoneFor, walkStepsBalanced } from "./terrain-balance.mjs";
import { buildCellCost, forbiddenZoneCheck } from "./terrain-modes.mjs";
import { sizeAtMost, trampleBudget, rankTrampleRoutes } from "./npc-trample.mjs";
import { parseStrikePlusAbility, describeStrikePlus } from "./npc-strike-shapes.mjs";
import { removeHealedWounds, parseDamageCard, woundFollowUp, precisionFormula, cardHasWoundDie, isRendCard } from "./surgical-wound.mjs";
import { loadSpellRiderTable, spellRangeFeet, ambushToggleRule, planAmbushDestination } from "./npc-spell-riders.mjs";
import { chooseDispelTarget, effectCounteractDc } from "./npc-dispel.mjs";
import { applyDispellingSpellstrike, sideActorUuids } from "./dispelling-spellstrike.mjs"; // #2226
import { playHeuristicSpellstrike } from "./heuristic-spellstrike.mjs"; // #2801
import { recordedEffectsOn } from "./npc-counteract-targets.mjs";
import { findInnateSpell } from "./npc-innate-cast.mjs";
import {
  auraHardnessReduction,
} from "./strike-equipment-riders.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { parseTelepathyRangeFeet, isOgre, isEvil, restrictedQuickenedSource, withRestrictedExtra } from "./hear-and-understand.mjs";
import { transformCombatant } from "./combatant-transform.mjs";
import { standardArmorClass } from "./npc-corpse-targeting-parse.mjs";
import { readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied, SECURE_BRAIN_SLUG } from "./npc-brain-collect.mjs";
import { averageHealFormula } from "./npc-area-heal.mjs";
import { soulConfirmResolvedContent, SOUL_CONFIRM_FAMILIES } from "./soul-confirm.mjs"; // #1188; #2144
import { dyingStakes, dyingTargetScore, soulReturnCandidates, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS, SOUL_ALWAYS_ALLOWED_FLAG } from "./npc-dying-abilities.mjs";
import { recordCorpseConsumed } from "./pc-corpses.mjs";
import { loadCorpseTable } from "./npc-corpse-table.mjs"; // #1685
import { loadTimedTable, getTimedTable, teleportPreconditionHolds, lockedOut, buildShedArmorEffect, buildImbueRighteousnessEffect, buildCrimsonShroudEffect, buildCrimsonShroudSwirlEffect, buildDrawbackEffect, reduceConditionValue, isDeactivatedItem, CANNOT_ACT_CONDITIONS } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { restoreSuspended } from "./npc-suspended-effects.mjs"; // #1932
import { isInhabiting, loadInhabitTable, inhabitEntryFor, inhabitEntries, performInhabit, performAbandon, reconcileInhabit, dropInhabitRestricted, inhabitExecutionRefusal } from "./inhabit-body.mjs"; // #1674
import { corpseDisplayName, corpsesNear, isConsumedBy, describeCorpseAge } from "./corpses.mjs";
import { charmCandidates, calmCandidates, endCharmOnHostileAction, counteractSpellMarkers } from "./npc-spell-outcome.mjs";
import { handleBreathMessage, bindSuffocationCard, registerAirActions, markModuleDeletion, restoreAir } from "./breath-hooks.mjs";
import { registerSubmergedHooks } from "./submerged-regions.mjs"; // #1201
import { isUnlimitedCurse, restoreCursesOf, bindCurseCard, classifyCounteractMessage, counteractBeatsCurse, refreshTokenFilter, registerCurseItemIcons } from "./curse.mjs";
import { confirmDestruction, applyDestruction } from "./item-destruction-dialog.mjs";
import { isFrightenedLocked } from "./unveil-secret.mjs";
import { flashWebMarkerOf, escapeWebCandidates, executeEscapeWeb, freeFromWeb, escapeDegreeFromRoll } from "./flash-web.mjs";
import { dropSpeechRestricted, speechExecutionRefusal } from "./steal-breath.mjs";
import { resolveImmunityContext } from "./immunity-effect.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { findSaveOutcomeEffects, timedEffectDuration, removeStealKnowledgePartner, createRemainingAir } from "./save-outcome-effects.mjs";
import {
  onCombatantTurnStart as saveOutcomeTurnStart,
  onCombatantTurnEnd as saveOutcomeTurnEnd,
  restrictCandidates,
  executeEscapeSave,
  suppressCurseCandidates,
  executeSuppressCurse,
  handleMemoryMarkerEnded,
} from "./save-outcome-hooks.mjs";
import {
  pendingMoveMarks,
  cellChanged,
  escalate,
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
import { SUMMON_SPELL_TABLE, SUMMON_RESTRICTIONS } from "./npc-summon-parse.mjs";
import { buildNpcSummonVocabulary } from "./npc-summon-vocabulary.mjs";
import { deriveMountStats, summonerStatsOf } from "./summon-derive.mjs";
import {
  MOUNT_BLOCKING_CONDITIONS,
  mountLockoutActive,
  activeMountOf,
  findMountSpot,
  mountPartnerIds,
  riderOfMount,
} from "./mount.mjs";
import { loadProseAbilityTable, descriptionHash } from "./npc-prose-table.mjs";
import { cleanupPendingExposures, findAfflictions, onAfflictionTurn } from "./afflictions.mjs";
import { currentForm, dropFormRestricted, effectiveMoveMode, effectiveMoveModes, formExecutionRefusal, formNote, formSharesSpaces, formRestrictsStrike, isRangedStrike } from "./form-state.mjs";
import { buildNpcProseVocabulary } from "./npc-prose-abilities.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs"; // #1394
import { clearAbilityMemory, clearAllAbilityMemory } from "./ability-memory.mjs";
import {
  buildEvent, appendEvent, rollTurn, snapshotHeld, getCreatureLog, setCreatureLog, clearCreatureEvents,
  lastActionWas, usedAbilityRecently, heldCreatureTookDamage, struckAndHitThisTurn, 
} from "./creature-events.mjs"; // #1688
import { findBestiaryEntry } from "./linked-effect.mjs";
import { applyHazardBuff, buffableHazardsInEmanation, opposingCanReach } from "./hazard-buffs.mjs";
import { claimItems, collectFlaggedItems, readReachFeet, releaseStolenItems } from "./stolen-items.mjs"; // #1979
import { withRetchCandidates, executeRetch } from "./light-of-avarice-retch.mjs"; // #2353
import { executeNpcProseCandidate, endProseToggles, endForms, onFormEffectDeleted, onFormConditionCreated } from "./npc-prose-execute.mjs";
import { loadRageTable } from "./npc-rage.mjs"; // #1668
import { loadAllyAreaTable, actorMatchesNames } from "./npc-ally-area-table.mjs"; // #1758, #1967
import { inlineDcBonus } from "./inline-dc-bonus.mjs"; // #2270
import { loadAllySingleTable } from "./npc-ally-single-table.mjs"; // #1759
import { rageEntries, applyRage, startRage, frenzyEntryFor, dismissRage, endRage, checkRageEnds as checkRageEndsWith, onRageEffectDeleted, endRages, dropRageRestricted, rageExecutionRefusal, rageNote } from "./npc-rage-execute.mjs"; // #1668
import { auraCenterPoint, candidateHaloSquares, haloSquareLegal } from "./aura-source.mjs";
import { extinguish as extinguishFireSource, fireControllerOf, fireSourcesInEmanation, fireSourcesInSquare, fireSquaresNear, fireSourcesOnScene, setFireController } from "./fire-sources.mjs";
import {
  liveMinionsOf,
  isLiveMinion,
  minionCombatantsOf,
  summonSpellCreatures,
} from "./npc-summon.mjs";
import {
  findPath,
  blockedEdgesFromWalls,
  hasLineOfSight as sightLineClear,
  wallBlocksMovement,
} from "./pathfinding.mjs";
import { overlaps, freeSpot } from "./placement.mjs";
import { readPacingSetting } from "./token-walk.mjs";
import { findZones, removeZone } from "./prose-zones.mjs";
import { executeEntanglingRune, interactRemoveRune, runeCardHtml, runeCardFlags, bindRuneCard } from "./trigger-rune.mjs"; // #1611
import { sizeRank as areaSizeRank, actorSizeOf as areaActorSizeOf, orbitToken, chooseAreaMove, areaMoveSummary, planStraightLine, escapeMistCandidates, executeEscapeMist, escapeRuneCandidates, executeEscapeRune } from "./area-move.mjs";
import {
  playAttackSpellSound,
  playReactionSound,
} from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import {
  currentGrabTarget,
  grabEntriesOf,
  releaseGrab,
  carrierHasImpaled,
  onGrabRecorded,
  GRAB_CONDITION_SLUGS,
  handleGrabConditionRemoved,
} from "./dungeon-strike-riders.mjs";
import {
  hitDeckCategory,
  fumbleDeckCategory,
  naturalD20,
} from "./dungeon-critical-deck.mjs";
import { fetchCombatDecision, fetchCombatCandidates } from "./agent-service-client.mjs";
import { setTrapSaveCover } from "./trap-combat.mjs";
import { isHazardCombatant } from "./hazard-turn.mjs"; // #2664
import { playHazardTurn } from "./hazard-turn-runtime.mjs"; // #2664
import { eligibilityModifiers } from "./maneuver-feat-modifiers.mjs";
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
import { coverFireDuckOption, coverFireSpent } from "./cover-fire.mjs"; // #1878
import { endFeintOffGuard } from "./feint-off-guard-effect.mjs";
import { inArcaneCascade, persistentConditions, sustainingSteelPlan } from "./sustaining-steel.mjs"; // #1872
import { devotedGuardianEntries, executeDevotedGuardian } from "./devoted-guardian.mjs"; // #2586
import { withBondedGuardians, placementEntry } from "./guardian-defenses.mjs"; // #2360
import { battleMedicineEntries, executeBattleMedicine } from "./battle-medicine.mjs"; // #2588
import { noCauseForAlarmEntries, executeNoCauseForAlarm } from "./no-cause-for-alarm.mjs"; // #2589
import { fatedDuelEntries, executeFatedDuel } from "./fated-duel-feat.mjs"; // #2175
import { filterDuelOpponents } from "./fated-duel-guards.mjs"; // #2175
import { resolveMonsterHunter } from "./monster-hunter.mjs"; // #2593
import { isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs"; // #2587
import { tossCellsInReach } from "./toss-move.mjs"; // #2312
import { MAELSTROM_RUNES, maelstromWeapons } from "./maelstrom-flow.mjs"; // #2242
import { applyMeteoricTrail, readMeteoricType } from "./meteoric-spellstrike.mjs"; // #2225
import { doubleSpellstrikePairs, effectiveSpellRank, knowledgeSkillFor, overwhelmingAvailable, overwhelmingBypass, overwhelmingSafe, chooseWhirlwindTargets, applyShatteringSpellstrike, isImprovisedWeapon, isUnbreakableWeapon, rechargesSpellstrike, spellCanDealDamage, spellMaxTargets, spellstrikeEligibleSpell, spellstrikeReach, splitAssignments } from "./spellstrike.mjs";
import { leapDistanceFeet, pickLeapCell } from "./leap-move.mjs"; // #1880
import { deflectingShotWeapon, damagedWithinMinute, headshotMemoryToFlag, isHeadless, rememberDamage, blackPowderItems, findGunslingerFeat, findReloadAmmo, isFlaggedBroken, hasEmptyChamber, isJammed, JAMMED_FLAG, misfireOutcome, reloadCost } from "./firearm-state.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs"; // #1876
import { buildFeatureContext, divineSlotCastRecorded, markLastActionDivineCast, isSpellstrikeCharged, readFeatureState, recordOathInvoked, recordSpellstrikeCharge, recordStrikeHarm } from "./agent-feature-state.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  legalChoices,
  isUnsafeChoiceEffect,
  applyChoice,
} from "./feat-effect-choices.mjs";
import { OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { applyModificationToCast, consumeSpellshape, describeModification, readyRange, reactionWastesSpellshape, sameModification, spellshapeCastFailed, spellshapeHistory, widenSpellRanges } from "./spellshape-state.mjs";
import { castSplit, splitSpellFields } from "./spellshape-extra-targets.mjs"; // #2162
import {
  auraEffectSource,
  elementalTransformationPlan,
  kineticAuraEntry,
  kineticHistory,
  kineticRequiresHold,
  kineticState,
  markAuraChannelled,
} from "./kinetic-state.mjs";
import { restoreFromPlay } from "./feat-action-sequences.mjs";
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
import { afterOverflowImpulse } from "./kinetic-overflow.mjs"; // #2915
import { computeFreshProduceEntries, computeEatProduceEntries, executeFreshProduceFeat, executeEatProduce } from "./fresh-produce-feat.mjs"; // #2170
import { executeElementalBlast, blastUnlockEntries } from "./elemental-blast.mjs"; // #2494, #3391
import { blastVocabulary, executeTwoElementInfusion, executeTwoElementBlast } from "./two-element-blast.mjs"; // #2169
import { computeConflagrationEntries, executeConflagrationFeat } from "./conflagration-walk-feat.mjs"; // #2168
import {
  REACTION_DECISION_TIMEOUT_MS,
  moveTriggerIndex,
  approachTriggerIndex,
  withinFeet,
  isAdjacentSquares,
  decideReaction,
  escapeReactionHtml,
  reactionDefById,
  resolveReactionDef,
  reactionCandidateId,
  parseCrumbleDepthFeet,
  hasAttackTraitOption,
  isMeleeAttackOptions, // #1887
  COORDINATED_CHARGE_REACTION_DEF,
} from "./npc-reactions.mjs";
import { counteractRank, rollCounteract, parseCounteractStats } from "./counteract.mjs";
import {
  ferocityOffered,
  parseFerocityRider,
  dyingStrikeLimb,
  dyingStrikeIsRandom,
  parseDelayedBlast,
  isLivingActor,
  subjectMatches,
  parseHealingFormula,
  lifesenseRangeFeet,
  sceneIsShadowPlane,
} from "./npc-reactions-death.mjs";
import { damageTypesInclude } from "./npc-reactions-bespoke.mjs";
import {
  allyInChampionAura,
  championAuraFeet,
  isEncumbered,
  allyResistanceEffectSource,
  readTextResistance,
  readAegisRider,
  readGlimpseNumbers,
} from "./npc-reactions-ally.mjs"; // #962, #1887
import { isMagicalSave, saveBonusOutcome } from "./character-reaction-feats.mjs";
import { seedMapCarry, consumeMapCarry } from "./npc-opportune-dodge.mjs"; // #1898
import { saveReactionApplies, runSaveReaction } from "./npc-reactions-saves.mjs";
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import {
  playerReactionOwners,
  createPromptRegistry,
  canAnswerReactionPrompt,
  reactionPromptHtml,
  playerReactionTimeoutMs,
} from "./player-reactions.mjs"; // #1386
import {
  reawakenEligible,
  dueReawakens,
} from "./npc-reactions-other-death.mjs";
import {
  strikeAvailable,
  chariotFlagState,
  rebuildChariot,
  chariotState,
  stashHpBefore,
  noteCriticalDamage,
  clearCriticalHint,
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
  ANCHORITE_FLAG, // #2051
} from "./npc-ambush.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";
import { pickUnarmedStrike } from "./flurry-of-blows-logic.mjs"; // #1718
import { glideEntries, executeGlide } from "./combat-glide.mjs"; // #2316
import { pistolMoveEntries, descriptorForCandidate } from "./rocketing-strafe-pistol.mjs"; // #2317
import { initNpcFirearms } from "./stat-block-firearm.mjs"; // #2744
import { trickShotObjectsOf } from "./trick-shot.mjs"; // #2251
import { RECHARGE_FEAT_KINDS, applySwordLightEmanation, spellCrashVictims } from "./spellstrike-recharge-feats.mjs"; // #3165
import { battleFormOfferFor, executeBattleFormSpell } from "./battle-form-spells.mjs"; // #3958
import { loadSmokeTable } from "./smoke-cone.mjs"; // #2418
import { recordSmoke, runSmokeBlast, runSmokeTurnEnd } from "./smoke-cone-execute.mjs"; // #2418
import { wallOfFireEntries, executeWallOfFire, runWallTurnStart } from "./wall-of-fire-execute.mjs"; // #1991
import { diabolicImpalementEntries, executeDiabolicImpalement, DIABOLIC_IMPALEMENT_FAMILY } from "./diabolic-impalement.mjs"; // #2213
import { finishHoardDive } from "./treasure-dive.mjs"; // #2217
import { executePickUpDroppedWeapon, pickUpEntries } from "./dropped-weapon.mjs"; // #2277
import { installInstantBackup } from "./instant-backup.mjs"; // #2290
import { installAllyReactions } from "./gunslinger-ally-reactions.mjs"; // #2288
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
import { ongoingEntries, executeOngoing, ONGOING_FAMILY } from "./npc-ongoing-execute.mjs"; // #2381
import { loadAreaDegreeTable, areaDegreeEntryFor, getAreaDegreeTable, AREA_DEGREE_FAMILY } from "./npc-area-degree.mjs"; // #2846
import { areaDegreeEntries, executeAreaDegree } from "./npc-area-degree-execute.mjs"; // #2846
import { loadBasicBurstTable, basicBurstEntryFor, getBasicBurstTable, BASIC_BURST_FAMILY } from "./npc-basic-burst.mjs"; // #3481
import { basicBurstEntries, executeBasicBurst } from "./npc-basic-burst-execute.mjs"; // #3481
import { changeCharactersEntries, executeChangeCharacters, secondActAtTurnStart, CHANGE_CHARACTERS_FAMILY } from "./change-characters.mjs"; // #2130
import { isChangeCharactersItem } from "./change-characters-logic.mjs"; // #2130
import { loadBlindheimTable, blindheimEntryFor, getBlindheimTable, blindheimEntries, executeBlindheimLight, BLINDHEIM_FAMILY } from "./blindheim-light.mjs"; // #2271
import { unableToChoose, chooseEnemyOutcomeByPolicy, ironCommandExtraSpiritDamage } from "./enemy-choice.mjs"; // #1030
import { classifyTinkerTarget, degreeName } from "./npc-check-heal.mjs"; // #1176
import { dropTroopImmune } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { selfConditionSlugs } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import {
  DETECTION,
  applySeekOutcome,
  avoidingNoticeActorIds,
  hostileAwareness,
  initialDetection,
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
  findSneakers,
  endUnawareTurn,
  STEALTH_BREAK_TYPES,
  unpauseIfGmLessRun,
  moveLootToParty,
  stakePickTable,
  gmNote,
  goDarkGM,
  goDarkInvisibleGone,
  REBUILD_ACTION,
  REBUILD_SECONDS,
  chariotRebuildAvailable,
  rebuildText,
  confirmChariotRebuild,
  AUTO_PLAY_DELAY_MS,
  ACTION_PACE_DELAY_MS,
  AGENT_TIMEOUT_MS,
  CANDIDATES_TIMEOUT_MS,
  agentFallbackReasons,
  AGENT_FALLBACK_REASONS_MAX,
  candidateStageInfos,
  CANDIDATE_FAILURE_FLAG,
  CANDIDATE_FAILURE_DEFAULT_THRESHOLD,
  escapeChatHtml,
  AGENT_PHASES,
  agentPhases,
  isTimeoutError,
  isDyingDefeatedCharacter,
  combatantAllies,
  footprintGapSquares,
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
  crumbleEmitted,
  damagedEmitted,
  damagerMessagesUsed,
  positionCentre,
  ownAuraRadiusFeet,
  initiativeIndexOf,
  playerReactionRegistry,
  promptEffectText,
  enemyChoiceSnapshot,
  reactionLabelFor,
  reactionDecisionNote,
  postReactionChat,
  isStrikeAttackContext,
  OTHER_TRIGGERED_KINDS,
  FREEABLE_CONDITION_SLUGS,
  actorHasAnyConditionOf,
  CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID,
  IMMOBILIZING_CONDITION_SLUGS,
  grabLimbOf,
  findAttackMessageForDamage,
  attackReactionsInFlight,
  isGmLessCombat,
  soulI18n,
  soulEsc,
  SOUL_RESULT_KEYS,
  soulConfirmationRecord,
  tokenCenter,
  MELEE_MANEUVER_SLUGS,
  hasFreeHandOrManeuverWeapon,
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
  actorHasCondition,
  actorIsRaging,
  weaponIsRanged,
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
  isFoeCorpse,
  DYING_TARGET_CAP,
  EIGHT_DIRECTIONS,
  PUPPETEER_CAP,
  isUndeadActor,
  corpseArmorClass,
  INFUSED_BY_FLAG,
  summonSlug,
  TARGETED_SELF_EFFECT_VOCABULARY_CAP,
  actorHasFeatSlug,
  formBlocksStrikeSlug,
  strikeUsable,
  spendFirearmRound,
  historyStateFields,
  spellshapeCastOptions,
  SPELLSTRIKE_ACTIONS,
  SPELLSTRIKE_VOCABULARY_CAP,
  WHIRLWIND_TARGET_CAP,
  SPLIT_ASSIGNMENT_CAP,
  spellstrikeSpellChoices,
  spellCastsLeft,
  spontaneousSlotPool,
  computeReloadVocabularyEntries,
  GUNSLINGER_VOCABULARY_CAP,
  hasHeadshotFeat,
  GUNSLINGER_OWN_REQUIREMENT,
  misfireStrikeFor,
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
  pathCost,
  balanceOffGuard,
  forcedStepBlocked,
  deathReactionsHandled,
  findPreparedHeal,
  SCUTTLE_HAZARD_KINDS,
  LEAP_BLOCKING_CONDITIONS,
  SAVE_OUTCOME_LABELS,
  COVER_EFFECT_UUID,
  COVER_EFFECT_SLUG,
  footprintCells,
  stealthCoverClause,
  strikeSoundContext,
  SWALLOWS_FLAG,
  markedAudience,
  terrainKindsAround,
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
  strideStrikeLimbs,
  timedMoveLookup,
  teleportPlaceGate,
  computeChargeDistance,
  resolveChargeRider,
  TOW_IMMOBILE_CONDITIONS,
  resolveCombatantName,
  strikeRecordsOf,
  grabLimbMatches,
  byHpThenId,
  npcNetItem,
  actorSizeOf,
  fireStrikeDescriptor,
  damageCardAttacker,
  woundCardsHandled,
  actorHasAnyTrait,
  NPC_STRIKE_MULTI_TARGET,
  markedToggleLabel,
  MANEUVER_CHECK_TIMEOUT_MS,
  maneuverRiderExpired,
  promptCurseCounteract,
  refreshCurseTokenFilter,
  resolveBreathSubject,
  isActiveGmClient,
  combatantById,
  findCombatantByTokenId,
  tokenIdFromUuid,
  whileConditionEnded,
  remainingTimeLabel,
  itemHasTrait,
  actorHasPanache,
  timedCombatOf,
  isMoveActionCandidate,
  applyNpcSelfHeal,
  rollSkillAgainstDc,
  SOUL_RETURN_FEET,
  SOUL_RETURN_SECONDS,
  DOOMED_MAX,
  SOUL_RETURN_DONE_FLAG,
  clearBrainHeld,
  postNpcSelfUsage,
  VOLCANIC_PURGE_KEY,
  rollPersistentRecovery,
  escHtml,
  sweepOrphanedGrantedConditions,
  spendTargetedFeatUse,
  npcPenaltyEffectDuration,
  otherVisibleTokenFootprints,
  spellDamageTypes,
  SPELLSTRIKE_HIT,
  MAGUS_ANALYSIS_SLUG,
  MAGUS_ANALYSIS_IMMUNITY_SECONDS,
  rechargeSpellstrikeFromConflux,
  damagePartsFromFormula,
  endOfTargetsNextTurn,
  sustainPrevPositions,
  compulsionReported,
  whisperGmContent,
  SOUL_CONFIRMATION_ANSWERS,
} from "./combat-primitives.mjs"; // #2388
import {
  livePlayerReactionOwners,
  isExcludedFromAutoPlay,
  combatantTokens,
  clearDetection,
  clearForceDecorations,
  refreshDisplayCondition,
  isHostileSpellCard,
  toggleAgentControlled,
  getCombatForRoom,
  isModuleCombat,
  combatSideStatus,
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
  thrownStrikeFor,
  reactionDecisionRequester,
  answerPlayerReactionPrompt,
  cancelPlayerReactionPrompts,
  cancelPlayerReactionPromptsForReactor,
  closePromptCard,
  requestEnemyChoiceCard,
  attackReactionContext,
  grabHolding,
  applyDamageWithAllyResistanceInner,
  safeFindAttackMessage,
  findPendingReactionId,
  updatePendingReaction,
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
  eligibleCorpsesFor,
  soulSetting,
  mistMarkerOf,
  freeFromMist,
  runeMarkerOf,
  freeFromRuneHold,
  hasStratagemStrike,
  hasAnyReadyStrike,
  targetedStrikeActionAllowed,
  executeReload,
  rememberHeadshotDamage,
  gunslingerBaseHolds,
  elementalTransformationNow,
  seedRestrictedExtraActions,
  snapTokenToGrid,
  hasLineOfSight,
  reportMoveOverlap,
  walkPath,
  fallbackLanding,
  walkStepsOnTerrainBare,
  applyDuePendingReawakens,
  livingCoverTokens,
  existingCoverLevel,
  areaOriginFor,
  readSwallows,
  clearSwallowOffGuard,
  handleStolenItemsOnDefeat,
  SWALLOW_CUT_SELECTOR,
  confirmSwallowCut,
  shieldWallDescriptor,
  impaleActionDescriptor,
  moveElevationFor,
  forbiddenCellChecker,
  straightLineWalk,
  sceneInMoonlight,
  npcMoveGmNote,
  rollStrikeDamageOverride,
  applyPounceHidden,
  expireImpalingGrabs,
  getTurnStrikeLog,
  netsHurled,
  strikeDescriptorFor,
  handleSurgicalWoundActorUpdate,
  handleDamageRollForWound,
  setStrikeToggle,
  defaultMarkedToggleGmNote,
  sweepExpiredManeuverRiders,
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
  npcAbilityConditionExpired,
  findManeuverWeapon,
  timedItemFor,
  landAfterTimedFlight,
  timedSwirlOf,
  escalationSkipped,
  applyNpcInhabit,
  applyNpcExtractBones,
  applyNpcSecureBrain,
  raiseDoomed,
  restoreDrainedSoul,
  applyNpcFungalPossession,
  applyNpcVolcanicPurge,
  purgeEntryFor,
  dropVolcanicPurge,
  handlePersistentFireEnded,
  recoverFromPersistent,
  handleMemoryMarkerDeleted,
  handleStealKnowledgePartnerDeleted,
  announceSummon,
  removeMarksTargeting,
  targetEffectDuration,
  placeReturningToken,
  executeSpellshapeFeat,
  doubleSpellstrikePairNow,
  applyMisfire,
  finalShotAftermathSource,
  tagConditionSource,
  rememberTokenPosition,
  markSustainedSourceMoved,
  dismissDepsFor,
  clearSustainingForCombat,
  appendAgentActionRecord,
  renderAgentTurnCard,
  agentDisplayName,
  decisionDetailFields,
} from "./combat-leaves.mjs"; // #2388
import {
  isReactionActor,
  useReadTheCardsAtInitiative,
  warningHootAtInitiative,
  stealthAwarenessFor,
  revealSneakerAfterAttack,
  handleOstoviteActorPreUpdate,
  handleManualStakePickBreak,
  handleManualGoDarkReveal,
  handleGoDarkRevealTokenMoved,
  handleGoDarkRevealInvisibleEnded,
  handleGoDarkRevealGoDarkToggled,
  handleChariotRebuildHud,
  noteCandidateFailureRun,
  strikeInReach,
  reachCastOutOfRange,
  healSpellRangeSquares,
  isAbilityRecharged,
  strikeReactionAt,
  collectEscapeMoveOptions,
  collectDarknessCounteractOptions,
  enteredAura,
  requestPlayerReactionDecision,
  chooseEnemyOutcome,
  executeOverwhelmingLight,
  executeShieldBlock,
  applyDamageWithAllyResistance,
  handleAttackForRetaliationInner,
  readPendingSoul,
  choiceSelfEffectEntries,
  actorIsAiControlled,
  heldCreaturesOf,
  recordCreatureEvent,
  allyMatchesBuffFilter,
  rankSingleAllies,
  resolveAllyHealTargets,
  checkHealPool,
  resolveAreaHealRecipients,
  eligibleBrainCorpses,
  resolveDyingTargets,
  soulModeNow,
  soulTimeoutNow,
  readInfusedCorpse,
  eligibleFontCorpses,
  isHazardCellFor,
  mistDeps,
  executeEntanglingRuneCandidate,
  computeSpellshapeEntries,
  computeElementalTransformationEntries,
  getAgentTurnState,
  setAgentTurnState,
  hostileFootprints,
  collectOtherDeathReactionOptions,
  spendSaveReactionEconomy,
  commitUnveilSecretReveal,
  collectConditionReactionOptions,
  hasPendingBlasts,
  activeCoverCells,
  livingCoverFootprints,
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
  buildMoverCellCost,
  setMoverElevation,
  applyTeleportExtras,
  attackedThisTurnIds,
  appendTurnStrikeLog,
  readyNpcStrikes,
  tokensAdjacent,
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
  executeSelfEffectFeat,
  applyNpcSelfEffect,
  settleTimedSelfState,
  applyNpcCorpseTempHp,
  returnDrainedSouls,
  clearInfusedCorpses,
  consumeVolcanicPurge,
  applyNpcWeaponRider,
  haloBoard,
  adjacentRecordedEffects,
  endMarksOnCombatantGone,
  removedFromPlayDeps,
  coordinatedChargeTriggered,
  executeKineticAuraFeat,
  executeElementalTransformationFeat,
  endSustainedConditions,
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
  collectProximityReactionOptions,
  collectBurrowOptions,
  collectDamagedOptions,
  resolveReactions,
  collectAllyAcBonusOptions,
  collectOtherTriggeredOptions,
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
  webDeps,
  runeDeps,
  computeCompositeVocabularyEntries,
  featureContextFor,
  movementBlockedEdges,
  pickDyingStrike,
  walkLeapMove,
  collectSaveReactionOptions,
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
  clearPounceDeferral,
  towCreature,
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
} from "./combat-leaves-3.mjs"; // #2388
import {
  finishPendingInitiative,
  forceStartPendingInitiative,
  applyDetection,
  performSeek,
  combatantTargets,
  hiddenTargets, // #4075
  hiddenOpponentFacts, // #4075
  resolveAttackTargetForTurn, // #4075
  resolveOpponentForTurn,
  surfaceBurrowed,
  askCoverFireDuck,
  collectDefensiveReactionOptions,
  executeAcBonusReaction,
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
  computeAreaMoveEntries,
  bindRuneCardButton,
  computeNpcSummonEntries,
  computeTargetedSelfEffectVocabularyEntries,
  computeGunslingerVocabularyEntries,
  computeSpellstrikeVocabularyEntries,
  nearestOpponent,
  planStrideToward,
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
  finishCarry,
  planNpcMove,
  computeNpcMoveEntries,
  applyPushOnHit,
  towFailedSaves,
  npcStrikeOptions,
  computeNpcStrikeEntries,
  handleAntagonizeHostileMessage,
  rageDeps,
  checkRageEnds,
  handleRageEffectDeleted,
  endRagesAtCombatEnd,
  endRageOnDefeat,
  applyNpcAllyEffect,
  applyNpcHearCommandQuickened,
  applyNpcCorpseStrikeTransform,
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
  handleAttackEndsCompulsion,
} from "./combat-leaves-4.mjs"; // #2388
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { registerSeam, seam } from "./combat-seams.mjs"; // #2728
import { nextAgentTimerGeneration, rollNpcAbilitySaveDetailed, rollSaveWithReactions, answerSaveReaction, CONSUME_SOUL_CORE, CHANGE_CHARACTERS_CORE, mistEscapeDeps, withSaveCover, fatedDuelDeps, PISTOL_CORE, executeForcedMoveOutcome, executeStrikeWithOnHit, applyNpcAfterStrikeUse, applyNpcMarkedTarget, executeManeuverCandidate, requestSoulConfirm, executeNpcSummonCandidate, executeDismissSummonCandidate } from "./combat-base-reactions.mjs"; // #2728 PR 3
export { nextAgentTimerGeneration, executeInvokingReaction, emitDamagedAtopTerrain, handleCrumbleActorUpdate, executeShoveReaction, executeTossMove, executeEscapeMove, requestSoulConfirm, applyFallToCombatant, setKineticJunctions, executeForcedMoveOutcome, isModuleApplyingCondition, isModuleRollingSave, applySaveReactions, rollSaveWithReactions, handleSaveRollForReactions, applyConditionWithReactions, handleConditionCreatedForReactions, mistEscapeDeps, withCoverBonus, withSaveCover, isSummonRemovalRunning, removeSummonedCombatants, removeSummonedTokensAtCombatEnd, sweepSummonLifetimes, dismissSummonsOfDefeatedSummoner, executeNpcSummonCandidate, executeDismissSummonCandidate, rollNpcAbilitySaveDetailed } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, armyDeps, MIMICRY_CORE, ONGOING_CORE, ENDED_BY_CORE, BLINDHEIM_CORE, afflictionDeps, FLYER_CORE, applyNpcAbilityDegree, HOARD_DIVE_CORE, executePostMoveSave, hatCore, applyNpcAreaSaveCondition, applyNpcChooseOne, applyNpcAreaHeal, BLAST_PARITY_CORE, executeAreaMoveCandidate, executeSolidifyMistCandidate } from "./combat-ability-reactions.mjs"; // #2728 PR 4
export { rollStealthInitiativeAndDetect, castInitiativeSpell, resolveSlotCombat, autoResolveIfDecided, maybeResolveCombatForActor, maybeResolveCombatForCondition, maybeResolveCombatForCombatant, resolveAuraEntryReactions, executeSaveConditionReaction, executeSaveDamageReaction, executeSaveEffectWithDamageReaction, attemptEscapeFromGrab, executeLiberatingStep, handleAllyGrabbed, registerChampionGrabReactions, executeAllyProtection, resolveAllyProtection, registerCarryFallApplier, maybeResolveCombat, handleSelfDestructCancelCheck, applyOverwhelmTurnStart, executePostMoveSave, controlledCore, CHAOTIC_CORE, runGigglesAtEndOfTurn, runCounteractCurseMessage, ENDED_BY_CORE, HAZARD_AFFLICTION_CORE, ONGOING_SCHEDULE_CORE, BLINDHEIM_CORE, AURA_ENTER_CORE, runFlyerFallAtEndOfTurn, runMountFallAtEndOfTurn, runImprisonedTurnStart, rollNpcSelfSave, rollNpcAbilitySave } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { DIABOLIC_IMPALEMENT_CORE, applyBasicSaveDamage, costScaledDeps, FALSE_FOE_CORE, ownEventDeps, sustainDepsFor, UNLEASH_PSYCHE_CORE, finishDamageBy, WALL_OF_FIRE_CORE, executeConstrictLike, executeLastActionFollowUp, executeLastActionDispel, castSpellEntry, applyNpcEventHistory, applyNpcNearbyCreature, castChainSpellAndApplySaves, castBuffSpellAndApply, BATTLE_FORM_SPELL_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
export { registerTriggerRuneWiring, executeOwnEventReaction, setOwnEventDeps, handlePersistentBleedForBloodletting, applyErosionAuraTurnStart, executePointAreaSave, runDispellingStrikeRider, applyBasicSaveDamage, castChainSpellAndApplySaves, WALL_OF_FIRE_CORE, SPELL_DEGREE_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { executeAllyProtectionBody, interceptSpellCasting, executeCounterStrikeReaction, rollAndApplyStrikeAtVariant, INFESTED_SHADOW_CORE, castDualHealAndApply, TRICK_SHOT_CORE, executeHeldStrike, applyCarryRider, applyPathDamage, executeStrikeAgainstGrabbed, executeExtendedReachStrike, executeTwoTargetStrikes, executeEachInReach, executeStrikePlusSelfBuff, executeStrikeWithBleedOnDamage, executeCastThenStrike, applyNpcReleaseCorpse, applyNpcCorpseMoveBlast, executeLunge, executeTwinFeint, castDebuffSpellAndApplyCondition, castMultiStrikeBundleAndApply, castHealSpellAndApply, castDualAreaAndApply, castTargetCountSpellAndApply } from "./combat-strike-reactions.mjs"; // #2728 PR 6
export { handleReactorDamagedActorUpdate, resolveProximityTurnReactions, runAuraOwnSaves, executeStrikeReaction, executeCounterStrikeReaction, commitSkillCheckReaction, handleSkillCheckForReactions, handleEscapeCritFail, interceptSpellCasting, collectPlayerSpellReactionOptions, commitPlayerSpellReaction, detonateDuePendingBlasts, applyPathDamage, applyCarryRider, castDualAreaAndApply, castTargetCountSpellAndApply, setTimedStrikeSeam, explodeFirearm } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, strideByPosture, executeAttackTriggeredReaction, GLIDE_CORE, ALLY_REACTION_GRANT_CORE, timedSelfStateEntries, stepToward, walkNpcMoveSteps, executeStrideStrikeChain, applyNpcCheckVsDc, applyNpcTimedSelfState, applyNpcTelepathicStride, spellstrikeFeint, executeSuddenCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
export { startCombat, handleOstoviteActorUpdate, runProximityTurnReactions, executeStrideStrikeReaction, handleAttackRollForOtherReactions, offerReactiveStrikesAgainst, handleRangedAttackForReactiveStrike, handleTokenMoveForReactions, stepToward, applyDefeatIfReducedToZero, emitChariotDestroyed, strideByPosture, applyNpcTimedSelfState, runGlideFallAtEndOfTurn, executeCoordinatedChargeReaction, raiseCoordinatedCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { applyManualStrikeDamage, WORD_OF_ADVICE_CORE, AREA_DEGREE_CORE, BASIC_BURST_CORE, RECHARGE_FEAT_CORE, executeNpcTrample, executeStrideStrikes, moveSaveDeps, executeNpcMoveStrike, castBreathWeaponAndApplyDamage, strikeSaveCore, executeEquipmentStrike, executeSingleRollMultiAC, executeRend, executeStrikeWithAreaSave, SMOKE_CORE, applyNpcCheckHeal, applyDevastatingEmanation } from "./combat-strike-executors.mjs"; // #2728 PR 8
export { startCombatForRoom, startCombatForEncounterId, setSpellshapeDeps, applySpellshapeEffects, castBreathWeaponAndApplyDamage, applyDevastatingEmanation } from "./combat-strike-executors.mjs"; // #2728 PR 8
import { continueManualStrikeDamage, PLEROMA_CORE, TWO_STRIKE_CORE, computeTargetedActionVocabularyEntries, rollAndApplyStrike, applyNpcGrabSave, executeFireThenUse, rollSwallowDamage, executeBundleWithBothHitRider, executeMultiStrikeVariant, applySaveSpellOutcomeMarked, castAreaSpellAndApplySavesMarked, applyAttackSpellOutcome, saveOutcomeDeps, applyNpcOwnState, applyNpcFoeAreaDamage, applyNpcDrain, applyNpcDrainSoul, applyNpcSoulFeeding, applyNpcTrapSoul, executeSpellstrikeSupportMarked, executeTargetedActionFeat, executeGunslingerFeat, castTierScalingAreaSpellAndApplySaves, castAutoHitAreaSpellAndApplyDamage, executeNpcAbilityCandidate } from "./combat-npc-abilities.mjs"; // #2728 PR 9
export { autoDefeatZeroHpNpcs, computeTargetedActionVocabularyEntries, rollAndApplyStrike, castTierScalingAreaSpellAndApplySaves, applyAttackSpellOutcome, castAutoHitAreaSpellAndApplyDamage, PLEROMA_CORE, executeTargetedActionFeat, executeGunslingerFeat } from "./combat-npc-abilities.mjs"; // #2728 PR 9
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

// --- #1156: the ostovite's bone chariot ---------------------------------

// --- #1249: Vool's wooden stake pick breaks on a critical failure --------------

// --- ITEM-8: automating a non-player combatant's own turn ---------------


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

// --- #1402: reactorDamaged (Retaliating Strike, Vengeful Throw) ------------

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

// --- #1188: GM confirmation for soul abilities against dying PCs ------------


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


// --- #1699: own-event triggers (ownStrikeHit, ownDamageDealt, ownSpellCast) ---

// #2166: the turn-start trigger (turn-start-feat-trigger.mjs) fires through these deps; module.mjs's updateCombat handler calls it.
registerTurnStartFeatDeps(() => ({
  isActiveGm: isActiveGmClient, isModuleCombat, emitOwnEvent, ownEventDeps,
  selfEffectVocabulary: computeSelfEffectVocabularyEntries, runSelfEffectFeat: executeSelfEffectFeat,
  executeSustain: (combat, combatant, candidate) => executeSustain(combatant, candidate, sustainDepsFor(combat, combatant)),
  secondAct: (combat, combatant) => secondActAtTurnStart(combat, combatant, CHANGE_CHARACTERS_CORE), // #2130
  psyche: UNLEASH_PSYCHE_CORE, // #2845
  markStanceUsed: async (combat, combatantId) => setAgentTurnState(combat, combatantId, { ...getAgentTurnState(combat, combatantId), stanceUsed: true }),
}));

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
  const hiddenFacts = hiddenOpponentFacts(combat, combatant, filterDuelOpponents(combat, combatant, hiddenTargets(combat, combatant)), { gridSize, gridDistanceFt }); // #4075: light-hidden opponents, offered only to Strike, spell attack and Elemental Blast (they roll the DC 11 flat check)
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
    ...blastVocabulary(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, { hiddenOpponents: hiddenFacts.featTargets }), // #2169, #2494: Elemental Blast, Two-Element Infusion and the combined blast (fail-closed, never throws)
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
    hiddenOpponents: hiddenFacts.summaries, // #4075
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

installInstantBackup(Object.freeze({ getReactionUsed, resolveReactions, markReactionUsed })); // #2290: applyMisfire's reaction (it never imports this file, #2388)
installAllyReactions(Object.freeze({ rollAndApplyStrikeAtVariant })); // #2288: Instant Return's Strike (the module never imports this file, #2388)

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
    const target = resolveAttackTargetForTurn(combat, combatant, candidate.targetId); // #4075: a light-hidden target resolves; rollAndApplyStrikeAtVariant rolls the DC 11 flat check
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
    const target = resolveAttackTargetForTurn(combat, combatant, candidate.targetId); // #4075: castAttackSpellAndApplyRoll rolls the DC 11 flat check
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
