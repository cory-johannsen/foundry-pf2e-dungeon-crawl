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
import { isStrideRefusal, recordRefusedStride } from "./stride-refusal.mjs"; // #3710
import { hasArrived, mistEscapeExpired, mistEscapeRecord } from "./mist-escape.mjs"; // #2127
import { endMistEscape } from "./mist-escape-runtime.mjs"; // #2127
import { isWarshardWeapon } from "./warshard-weapon.mjs"; // #1858
import { SIZE_ORDER } from "./foundry-api.mjs";
import { areHostile, forceIdOf, forcesWriteValue, isAlliedForceCombatant } from "./force-hostility.mjs";
import {
  pendingInitiativeIds,
} from "./player-initiative.mjs";
import { ensureAiHistoryId } from "./dungeon-runner.mjs";
import { takeAssessment } from "./strategic-assessment.mjs";
import { archiveAiLogToJournals } from "./ai-history-journals.mjs";
import { encounterLabel, runDisplayName } from "./ai-history-pages.mjs";
import { logCombatantLabel } from "./ui/ai-action-log-view.mjs";
import { aiTurnsHeld, holdAgentTurn } from "./scratch-hold-ai.mjs"; // #3082
import { dancingActionsUsed } from "./forced-actions.mjs"; // #3450
import {
  vocabularyKeys,
  isExcluded,
  applyCandidateToTurnState,
  parseAreaSpellTierOverrides,
  parseAutoHitAreaTiers,
  parseReactiveStrikeWeaponRestriction,
  AGENT_MELEE_REACH_SQUARES,
  DEMORALIZE_RANGE_SQUARES,
  maneuverHasAttackTrait,
  buildNpcAbilityVocabulary,
  damageTypesForStrike,
  lastActionTypeOf,
  recordLastAction,
  liveExtraActions,
  buildCandidateStageInfo,
  classifyCandidateStage,
  nextFailureRun,
  modelFacingSelfVocabulary, // #2726
} from "./agent-candidates.mjs";
import { hitPointSnapshot, annotateDamaged } from "./strike-damage-dealt.mjs"; // #3058
import { createSetupTimer, summarizeSetup, formatSetupLine } from "./setup-timing.mjs";
import { isRegenerationActive, applyHealing as applyNpcHealing } from "./npc-regeneration.mjs"; // #1671, #1931
import { bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "./bond.mjs"; // #1673
import { raisedValue, isOwnRaisable, requiresHolds, recordUse, roundTurnReached, dismissCandidates, executeDismiss } from "./aura-linked-save.mjs";
import { describeNpcAbility, actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { parseMovementAbility, scorePathHits } from "./npc-move-parse.mjs";
import { hasUndyingMythItem, loadUndyingMythTable, undyingMythOffer, useUndyingMyth } from "./undying-myth.mjs"; // #1675
import { initiativeActionItemFor, loadInitiativeActionsTable, useReadTheCards, useWarningHoot, HOOT_FLAG } from "./npc-initiative-actions.mjs"; // #2051
import { getTriggerTable, matchTriggerEntry, takeDamageSource, clearDamageSources, neverFallOffer, useNeverFall, presetChoices } from "./npc-trigger-abilities.mjs"; // #1699, #1759
import { emitOwnEvent, beginOwnDamage, damageTypesOfRoll, attackIsSneakAttack, annotateStrikeRecords } from "./npc-own-event.mjs"; // #1699, #1701
import { registerTurnStartFeatDeps } from "./turn-start-feat-trigger.mjs"; // #2166
import { loadEventTable } from "./npc-event-history.mjs"; // #1688
import { hostSpaceOrigin } from "./npc-fungal-possession.mjs"; // #1702
import { describeChooseOne, debilitationUseful } from "./npc-choose-one.mjs"; // #1701
import { inMarkerHolds } from "./scene-marker.mjs"; // #1935
import { lockedOut as healLockedOut, readCounter, ensureCounter } from "./npc-heal-records.mjs"; // #1935
import { wieldingTwoMelee, oneHandedWeaponHandFree, onlyWielding, hpBelow, withWornMeleeFallback } from "./npc-own-state.mjs"; // #1686
import { describeOwnState, recheckParry, isLivingTarget } from "./npc-own-state-apply.mjs"; // #1686
import { nearbyCreaturesFor, pickNearest, describeNearbyEntry } from "./npc-nearby-creature.mjs"; // #1687
import {
  divineWeaponEntryFor, rollBreachType, breachEffectSource, mergeExtraRules, describeBreachTable, hasRiderEffect, riderEffectFlag,
} from "./npc-spell-weapon-riders.mjs"; // #1700
import { drainCheckNeeded } from "./npc-drain.mjs"; // #1684
import { describeDrainOffer } from "./npc-drain-apply.mjs"; // #1684
import { executeSpellSustain } from "./spells-in-play-turn.mjs"; // #2346 // #2380
import { takeOff } from "./flyer-takeoff.mjs"; // #2917, #3256
import { executeHoverOrLand } from "./flyer-fall.mjs"; // #3256
import { executeLandMount } from "./mount-land.mjs"; // #3643
import { controlledTurnMode, announceControlledTurn } from "./controlled-creature.mjs"; // #2965
import { endRefusedThrallTurn, heuristicThrallOrders, heuristicTurnRefused } from "./controlled-creature-turn.mjs"; // #2965, #3291, #3531
import { grabSaveTargets, describeGrabSaveOffer } from "./npc-grab-save.mjs"; // #2023
import { executeAttachEscape } from "./attach-rider.mjs"; // #2738
import { executeEscapeGrab } from "./escape-grab.mjs"; // #2968
import { runEscapeCritFailReaction } from "./escape-crit-fail-reaction.mjs"; // #3505
import { retaliateGate } from "./bond-lifecycle.mjs"; // #2011
import { applyAllyArea } from "./npc-ally-area-apply.mjs"; // #1758
import { legalFoes, allyAudience } from "./npc-marked-target.mjs"; // #1760
import { entryWired, evaluateGate, gateFactsFromItems, consumptionPlan, describeGate, roomTagsFromFlag, GATED_SELF_FLAG } from "./npc-gated-self.mjs"; // #1744
import { applyGatedSelf } from "./npc-gated-self-apply.mjs"; // #1744
import { describeOption } from "./npc-cast-with-ability.mjs"; // #1748
import { legalCheckTargets, targetCap, skipImmune, marksOf, immuneToTraits, describeCheckEntry } from "./npc-check-abilities.mjs"; // #1761
import { foesInFireRange, attunementMet, readAreaSave, findAttunement, currentAttunement, chooseAttunement } from "./npc-fire-abilities.mjs"; // #1591
import { loadSwallowTable, swallowEntryFor, swallowDecision, ruptureFrees } from "./npc-swallow.mjs"; // #1421
import { loadCarryTable, carryAllowance, carryForbidsFly, carryDestination } from "./npc-carry.mjs";
import { immuneToCriticalHits, releaseExpiredGrab, requireAllNamedStrikes } from "./npc-move-trailing.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { isAtopRockOrEarth } from "./rock-earth-terrain.mjs";
import { findMagicalDarknessAreasAt } from "./magical-darkness.mjs";
import { visibilityBetween, readLightSources } from "./light-adapter.mjs"; // #1424
import { bleedLockedRecovery } from "./bleed-lock.mjs"; // #1965
import { flatCheckDcFor, lightAt } from "./light-model.mjs"; // #1424
import { unevenZoneFor, walkStepsBalanced } from "./terrain-balance.mjs";
import { buildCellCost, forbiddenZoneCheck } from "./terrain-modes.mjs";
import { sizeAtMost, trampleBudget, rankTrampleRoutes } from "./npc-trample.mjs";
import { parseStrikePlusAbility } from "./npc-strike-shapes.mjs";
import { removeHealedWounds, parseDamageCard, woundFollowUp, precisionFormula, cardHasWoundDie, isRendCard } from "./surgical-wound.mjs";
import { spellRangeFeet, ambushToggleRule, planAmbushDestination } from "./npc-spell-riders.mjs";
import { chooseDispelTarget, effectCounteractDc } from "./npc-dispel.mjs";
import { playHeuristicSpellstrike } from "./heuristic-spellstrike.mjs"; // #2801
import { recordedEffectsOn } from "./npc-counteract-targets.mjs";
import { findInnateSpell } from "./npc-innate-cast.mjs";
import {
  auraHardnessReduction,
} from "./strike-equipment-riders.mjs";
import { parseTelepathyRangeFeet, isOgre, isEvil, restrictedQuickenedSource, withRestrictedExtra } from "./hear-and-understand.mjs";
import { transformCombatant } from "./combatant-transform.mjs";
import { standardArmorClass } from "./npc-corpse-targeting-parse.mjs";
import { readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied, SECURE_BRAIN_SLUG } from "./npc-brain-collect.mjs";
import { averageHealFormula } from "./npc-area-heal.mjs";
import { soulConfirmResolvedContent, SOUL_CONFIRM_FAMILIES } from "./soul-confirm.mjs"; // #1188; #2144
import { dyingStakes, dyingTargetScore, soulReturnCandidates, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS, SOUL_ALWAYS_ALLOWED_FLAG } from "./npc-dying-abilities.mjs";
import { getTimedTable, teleportPreconditionHolds, lockedOut, buildShedArmorEffect, buildImbueRighteousnessEffect, buildCrimsonShroudEffect, buildCrimsonShroudSwirlEffect, buildDrawbackEffect, reduceConditionValue, isDeactivatedItem, CANNOT_ACT_CONDITIONS } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { restoreSuspended } from "./npc-suspended-effects.mjs"; // #1932
import { isInhabiting, performInhabit, performAbandon, inhabitExecutionRefusal } from "./inhabit-body.mjs"; // #1674
import { corpsesNear, isConsumedBy } from "./corpses.mjs";
import { endCharmOnHostileAction, counteractSpellMarkers } from "./npc-spell-outcome.mjs";
import { handleBreathMessage, registerAirActions, markModuleDeletion, restoreAir } from "./breath-hooks.mjs";
import { registerSubmergedHooks } from "./submerged-regions.mjs"; // #1201
import { isUnlimitedCurse, restoreCursesOf, bindCurseCard, classifyCounteractMessage, counteractBeatsCurse, refreshTokenFilter, registerCurseItemIcons } from "./curse.mjs";
import { confirmDestruction, applyDestruction } from "./item-destruction-dialog.mjs";
import { isFrightenedLocked } from "./unveil-secret.mjs";
import { flashWebMarkerOf, escapeWebCandidates, executeEscapeWeb, freeFromWeb, escapeDegreeFromRoll } from "./flash-web.mjs";
import { speechExecutionRefusal } from "./steal-breath.mjs";
import { resolveImmunityContext } from "./immunity-effect.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { timedEffectDuration, removeStealKnowledgePartner } from "./save-outcome-effects.mjs";
import {
  executeEscapeSave,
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
  compelledCandidates,
  entriesEndedByAttack,
  extendMarkEffect,
} from "./sustained-effects.mjs";
import { SUMMON_SPELL_TABLE, SUMMON_RESTRICTIONS } from "./npc-summon-parse.mjs";
import { deriveMountStats, summonerStatsOf } from "./summon-derive.mjs";
import {
  MOUNT_BLOCKING_CONDITIONS,
  mountLockoutActive,
  activeMountOf,
  findMountSpot,
  mountPartnerIds,
  riderOfMount,
} from "./mount.mjs";
import { loadProseAbilityTable } from "./npc-prose-table.mjs";
import { cleanupPendingExposures } from "./afflictions.mjs";
import { currentForm, effectiveMoveMode, effectiveMoveModes, formExecutionRefusal, formSharesSpaces, formRestrictsStrike, isRangedStrike } from "./form-state.mjs";
import { buildNpcProseVocabulary } from "./npc-prose-abilities.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs"; // #1394
import { clearAllAbilityMemory } from "./ability-memory.mjs";
import {
  buildEvent, appendEvent, rollTurn, snapshotHeld, setCreatureLog, clearCreatureEvents,
  lastActionWas, usedAbilityRecently, heldCreatureTookDamage, struckAndHitThisTurn, 
} from "./creature-events.mjs"; // #1688
import { findBestiaryEntry } from "./linked-effect.mjs";
import { applyHazardBuff, buffableHazardsInEmanation, opposingCanReach } from "./hazard-buffs.mjs";
import { claimItems, collectFlaggedItems, readReachFeet } from "./stolen-items.mjs"; // #1979
import { executeRetch } from "./light-of-avarice-retch.mjs"; // #2353
import { endProseToggles, endForms, onFormEffectDeleted, onFormConditionCreated } from "./npc-prose-execute.mjs";
import { actorMatchesNames } from "./npc-ally-area-table.mjs"; // #1758, #1967
import { startRage, frenzyEntryFor, endRage, checkRageEnds as checkRageEndsWith, onRageEffectDeleted, endRages, rageExecutionRefusal } from "./npc-rage-execute.mjs"; // #1668
import { auraCenterPoint, candidateHaloSquares, haloSquareLegal } from "./aura-source.mjs";
import { extinguish as extinguishFireSource, fireControllerOf, fireSourcesInEmanation, fireSourcesInSquare, fireSquaresNear, fireSourcesOnScene, setFireController } from "./fire-sources.mjs";
import {
  liveMinionsOf,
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
import { sizeRank as areaSizeRank, orbitToken, chooseAreaMove, areaMoveSummary, planStraightLine, escapeMistCandidates, executeEscapeMist, escapeRuneCandidates, executeEscapeRune } from "./area-move.mjs";
import {
  playReactionSound,
} from "./dungeon-sound.mjs";
import {
  currentGrabTarget,
  carrierHasImpaled,
  GRAB_CONDITION_SLUGS,
  handleGrabConditionRemoved,
} from "./dungeon-strike-riders.mjs";
import {
  hitDeckCategory,
  fumbleDeckCategory,
} from "./dungeon-critical-deck.mjs";
import { fetchCombatDecision, fetchCombatCandidates } from "./agent-service-client.mjs";
import { setTrapSaveCover } from "./trap-combat.mjs";
import { isHazardCombatant } from "./hazard-turn.mjs"; // #2664
import { playHazardTurn } from "./hazard-turn-runtime.mjs"; // #2664
import { eligibilityModifiers } from "./maneuver-feat-modifiers.mjs";
import { SELF_EFFECT_DENYLIST } from "./self-effect-denylist.mjs";
import { describeAgentAction, renderAgentTurnCardHtml } from "./agent-action-display.mjs";
import { buildDecisionAlternatives } from "./ui/ai-decision-details.mjs";
import {
  classifyTargetEffect,
  resolveTargetedSelfEffectConfig,
  summarizeMarkEffect,
  bindTokenMarkEffect,
  selectRollOptionSuboption,
  markedTokenUuids,
  stratagemPickSlug,
  stratagemSummary,
  availableStratagems,
} from "./targeted-feat-actions.mjs";
import { toggleBeneficiaryHolds, toggleEntryForEffect } from "./marked-toggle-effects.mjs";
import { parseFeatRequirements } from "./marked-target-requirements.mjs";
import { featRequirementsHold } from "./feat-requirement-predicates.mjs";
import { coverFireDuckOption } from "./cover-fire.mjs"; // #1878
import { persistentConditions, sustainingSteelPlan } from "./sustaining-steel.mjs"; // #1872
import { withBondedGuardians } from "./guardian-defenses.mjs"; // #2360
import { resolveMonsterHunter } from "./monster-hunter.mjs"; // #2593
import { isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs"; // #2587
import { tossCellsInReach } from "./toss-move.mjs"; // #2312
import { MAELSTROM_RUNES, maelstromWeapons } from "./maelstrom-flow.mjs"; // #2242
import { doubleSpellstrikePairs, effectiveSpellRank, knowledgeSkillFor, overwhelmingAvailable, overwhelmingSafe, isImprovisedWeapon, rechargesSpellstrike, spellCanDealDamage, spellstrikeEligibleSpell, spellstrikeReach, splitAssignments } from "./spellstrike.mjs";
import { leapDistanceFeet, pickLeapCell } from "./leap-move.mjs"; // #1880
import { deflectingShotWeapon, damagedWithinMinute, headshotMemoryToFlag, isHeadless, rememberDamage, blackPowderItems, findGunslingerFeat, findReloadAmmo, isFlaggedBroken, hasEmptyChamber, isJammed, JAMMED_FLAG, misfireOutcome, reloadCost } from "./firearm-state.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs"; // #1876
import { buildFeatureContext, divineSlotCastRecorded, markLastActionDivineCast, readFeatureState, recordOathInvoked, recordStrikeHarm } from "./agent-feature-state.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  legalChoices,
  isUnsafeChoiceEffect,
  applyChoice,
} from "./feat-effect-choices.mjs";
import { OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { applyModificationToCast, consumeSpellshape, describeModification, reactionWastesSpellshape, sameModification, spellshapeCastFailed, spellshapeHistory, widenSpellRanges } from "./spellshape-state.mjs";
import { castSplit } from "./spellshape-extra-targets.mjs"; // #2162
import {
  auraEffectSource,
  elementalTransformationPlan,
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
import { afterHostileActionForClearAsAir } from "./clear-as-air-feat.mjs"; // #2167
import { afterOverflowImpulse } from "./kinetic-overflow.mjs"; // #2915
import {
  REACTION_DECISION_TIMEOUT_MS,
  moveTriggerIndex,
  approachTriggerIndex,
  withinFeet,
  isAdjacentSquares,
  decideReaction,
  escapeReactionHtml,
  reactionDefById,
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
import { executeBattleFormSpell } from "./battle-form-spells.mjs"; // #3958
import { recordSmoke } from "./smoke-cone-execute.mjs"; // #2418
import { installInstantBackup } from "./instant-backup.mjs"; // #2290
import { installAllyReactions } from "./gunslinger-ally-reactions.mjs"; // #2288
import { executeInteract } from "./npc-ended-by-execute.mjs"; // #2382
import { secondActAtTurnStart } from "./change-characters.mjs"; // #2130
import { unableToChoose, chooseEnemyOutcomeByPolicy, ironCommandExtraSpiritDamage } from "./enemy-choice.mjs"; // #1030
import { classifyTinkerTarget, degreeName } from "./npc-check-heal.mjs"; // #1176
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
  actionItemSlug,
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
  isStrikeAttackContext,
  OTHER_TRIGGERED_KINDS,
  FREEABLE_CONDITION_SLUGS,
  CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID,
  grabLimbOf,
  findAttackMessageForDamage,
  attackReactionsInFlight,
  isGmLessCombat,
  soulI18n,
  soulEsc,
  SOUL_RESULT_KEYS,
  soulConfirmationRecord,
  tokenCenter,
  hasFreeHandOrManeuverWeapon,
  sizeOkForManeuver,
  DEMORALIZE_BLOCKING_IMMUNITIES,
  holdsAnItem,
  SELF_EFFECT_VOCABULARY_CAP,
  isUnsafeSelfEffect,
  FREQUENCY_PER_LABELS,
  FEAT_EXCLUDED_TRAITS,
  FEAT_TURN_GATING_TRAITS,
  featActionCost,
  hasUnresolvedChoiceSet,
  actorAlreadyHasEffectFrom,
  actorIsRaging,
  weaponIsRanged,
  itemNameIncludes,
  eventsOfCtx,
  castSpellOf,
  walkedFeet,
  actorTraitSet,
  strikeReachFeet,
  npcMeleeReachFeet,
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
  formBlocksStrikeSlug,
  strikeUsable,
  spendFirearmRound,
  historyStateFields,
  spellshapeCastOptions,
  SPELLSTRIKE_ACTIONS,
  SPELLSTRIKE_VOCABULARY_CAP,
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
  namesOf,
  SWALLOW_OFF_GUARD_FLAG,
  ruptureMessagesUsed,
  damageOfMessage,
  SWALLOW_CUT_ACTION,
  CARRY_MODE_OF,
  shieldWallEntry,
  impaleActionEntry,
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
  strikeRecordsOf,
  grabLimbMatches,
  byHpThenId,
  npcNetItem,
  actorSizeOf,
  fireStrikeDescriptor,
  damageCardAttacker,
  woundCardsHandled,
  actorHasAnyTrait,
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
  rollSkillAgainstDc,
  SOUL_RETURN_FEET,
  SOUL_RETURN_SECONDS,
  DOOMED_MAX,
  SOUL_RETURN_DONE_FLAG,
  clearBrainHeld,
  VOLCANIC_PURGE_KEY,
  rollPersistentRecovery,
  sweepOrphanedGrantedConditions,
  npcPenaltyEffectDuration,
  otherVisibleTokenFootprints,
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
  getAbilityRecharge,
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
  updatePendingReaction,
  expireSoulConfirmsForCombat,
  currentStoredAgentTurnState,
  computeManeuverAttackerProfile,
  getDemoralizeImmunityUntil,
  setDemoralizeImmunityUntil,
  immuneToDemoralize,
  __test__castSpellOf,
  __test__isUnsafeSelfEffectForNpc,
  noteMissingMarker,
  ownStateHeldItems,
  underFearEffect,
  withKillFacts,
  hasAbilityImmunity,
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
  rollStrikeDamageOverride,
  applyPounceHidden,
  expireImpalingGrabs,
  getTurnStrikeLog,
  netsHurled,
  handleSurgicalWoundActorUpdate,
  handleDamageRollForWound,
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
  raiseDoomed,
  restoreDrainedSoul,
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
  markedAllyFacts,
  readGateFacts,
  swallowTargetScope,
  followSwallowed,
  fireMoveDescriptor,
  carryCappedBudget,
  beginCarryOrRelease,
  buildMoverCellCost,
  appendTurnStrikeLog,
  readyNpcStrikes,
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
  settleTimedSelfState,
  returnDrainedSouls,
  clearInfusedCorpses,
  consumeVolcanicPurge,
  haloBoard,
  adjacentRecordedEffects,
  endMarksOnCombatantGone,
  removedFromPlayDeps,
  coordinatedChargeTriggered,
  endSustainedConditions,
  gmSustainedDeps,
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
  grabbedCountOf,
  runCreatureEventsTurnChange,
  resolveAllyBuffTargets,
  rankCommandChoices,
  resolveHearCommandTargets,
  resolveCheckHealTargets,
  soulPolicyFor,
  resolvePuppeteerSubjects,
  burstCounts,
  webDeps,
  runeDeps,
  computeCompositeVocabularyEntries,
  movementBlockedEdges,
  pickDyingStrike,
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
  cleanupAgentSelfEffectsPass,
  handleRemovedFromPlayMarkerDeleted,
  sweepSustainedEffects,
} from "./combat-leaves-3.mjs"; // #2388
import {
  finishPendingInitiative,
  forceStartPendingInitiative,
  applyDetection,
  performSeek,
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
  computeAreaMoveEntries,
  bindRuneCardButton,
  computeNpcSummonEntries,
  computeTargetedSelfEffectVocabularyEntries,
  computeGunslingerVocabularyEntries,
  computeSpellstrikeVocabularyEntries,
  nearestOpponent,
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
} from "./combat-leaves-4.mjs"; // #2388
import { registerSeam, seam } from "./combat-seams.mjs"; // #2728
import { nextAgentTimerGeneration, rollSaveWithReactions, CHANGE_CHARACTERS_CORE, mistEscapeDeps, withSaveCover, executeManeuverCandidate, requestSoulConfirm, executeNpcSummonCandidate, executeDismissSummonCandidate } from "./combat-base-reactions.mjs"; // #2728 PR 3
export { nextAgentTimerGeneration, executeInvokingReaction, emitDamagedAtopTerrain, handleCrumbleActorUpdate, executeShoveReaction, executeTossMove, executeEscapeMove, requestSoulConfirm, applyFallToCombatant, setKineticJunctions, executeForcedMoveOutcome, isModuleApplyingCondition, isModuleRollingSave, applySaveReactions, rollSaveWithReactions, handleSaveRollForReactions, applyConditionWithReactions, handleConditionCreatedForReactions, mistEscapeDeps, withCoverBonus, withSaveCover, isSummonRemovalRunning, removeSummonedCombatants, removeSummonedTokensAtCombatEnd, sweepSummonLifetimes, dismissSummonsOfDefeatedSummoner, executeNpcSummonCandidate, executeDismissSummonCandidate, rollNpcAbilitySaveDetailed } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { ENDED_BY_CORE, FLYER_CORE, executeAreaMoveCandidate, executeSolidifyMistCandidate } from "./combat-ability-reactions.mjs"; // #2728 PR 4
export { rollStealthInitiativeAndDetect, castInitiativeSpell, resolveSlotCombat, autoResolveIfDecided, maybeResolveCombatForActor, maybeResolveCombatForCondition, maybeResolveCombatForCombatant, resolveAuraEntryReactions, executeSaveConditionReaction, executeSaveDamageReaction, executeSaveEffectWithDamageReaction, attemptEscapeFromGrab, executeLiberatingStep, handleAllyGrabbed, registerChampionGrabReactions, executeAllyProtection, resolveAllyProtection, registerCarryFallApplier, maybeResolveCombat, handleSelfDestructCancelCheck, applyOverwhelmTurnStart, executePostMoveSave, controlledCore, CHAOTIC_CORE, runGigglesAtEndOfTurn, runCounteractCurseMessage, ENDED_BY_CORE, HAZARD_AFFLICTION_CORE, ONGOING_SCHEDULE_CORE, BLINDHEIM_CORE, AURA_ENTER_CORE, runFlyerFallAtEndOfTurn, runMountFallAtEndOfTurn, runImprisonedTurnStart, rollNpcSelfSave, rollNpcAbilitySave } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { ownEventDeps, sustainDepsFor, UNLEASH_PSYCHE_CORE, castSpellEntry, castChainSpellAndApplySaves, castBuffSpellAndApply, BATTLE_FORM_SPELL_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
export { registerTriggerRuneWiring, executeOwnEventReaction, setOwnEventDeps, handlePersistentBleedForBloodletting, applyErosionAuraTurnStart, executePointAreaSave, runDispellingStrikeRider, applyBasicSaveDamage, castChainSpellAndApplySaves, WALL_OF_FIRE_CORE, SPELL_DEGREE_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { executeAllyProtectionBody, interceptSpellCasting, executeCounterStrikeReaction, rollAndApplyStrikeAtVariant, castDualHealAndApply, castDebuffSpellAndApplyCondition, castMultiStrikeBundleAndApply, castHealSpellAndApply, castDualAreaAndApply, castTargetCountSpellAndApply } from "./combat-strike-reactions.mjs"; // #2728 PR 6
export { handleReactorDamagedActorUpdate, resolveProximityTurnReactions, runAuraOwnSaves, executeStrikeReaction, executeCounterStrikeReaction, commitSkillCheckReaction, handleSkillCheckForReactions, handleEscapeCritFail, interceptSpellCasting, collectPlayerSpellReactionOptions, commitPlayerSpellReaction, detonateDuePendingBlasts, applyPathDamage, applyCarryRider, castDualAreaAndApply, castTargetCountSpellAndApply, setTimedStrikeSeam, explodeFirearm } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, strideByPosture, executeAttackTriggeredReaction, stepToward } from "./combat-death-and-movement.mjs"; // #2728 PR 7
export { startCombat, handleOstoviteActorUpdate, runProximityTurnReactions, executeStrideStrikeReaction, handleAttackRollForOtherReactions, offerReactiveStrikesAgainst, handleRangedAttackForReactiveStrike, handleTokenMoveForReactions, stepToward, applyDefeatIfReducedToZero, emitChariotDestroyed, strideByPosture, applyNpcTimedSelfState, runGlideFallAtEndOfTurn, executeCoordinatedChargeReaction, raiseCoordinatedCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { castBreathWeaponAndApplyDamage, SMOKE_CORE } from "./combat-strike-executors.mjs"; // #2728 PR 8
export { startCombatForRoom, startCombatForEncounterId, setSpellshapeDeps, applySpellshapeEffects, castBreathWeaponAndApplyDamage, applyDevastatingEmanation } from "./combat-strike-executors.mjs"; // #2728 PR 8
import { rollAndApplyStrike, applyAttackSpellOutcome, saveOutcomeDeps, castTierScalingAreaSpellAndApplySaves, castAutoHitAreaSpellAndApplyDamage, executeNpcAbilityCandidate } from "./combat-npc-abilities.mjs"; // #2728 PR 9
export { autoDefeatZeroHpNpcs, computeTargetedActionVocabularyEntries, rollAndApplyStrike, castTierScalingAreaSpellAndApplySaves, applyAttackSpellOutcome, castAutoHitAreaSpellAndApplyDamage, PLEROMA_CORE, executeTargetedActionFeat, executeGunslingerFeat } from "./combat-npc-abilities.mjs"; // #2728 PR 9
import { computeNpcSelfEntries, executeNpcSelfCandidate, applySaveSpellOutcome, castSpellAndApplySave, castAreaSpellAndApplySaves, castAttackSpellAndApplyRoll, executeNpcMoveCandidate, executeCommandMinionCandidate, executeNpcStrikeCandidate } from "./combat-self-and-casts.mjs"; // #2728 PR 10
export { handleManualStrikeDamage, answerReactionConfirm, computeNpcSelfEntries, computeKineticAuraEntries, swallowTurnEnd, applyNpcSwallowWhole, executeNpcMoveCandidate, applySaveSpellOutcome, castSpellAndApplySave, castAreaSpellAndApplySaves, castAttackSpellAndApplyRoll, runSaveOutcomeTurnStart, runSaveOutcomeTurnEnd, bindSuffocationCardRender, executeNpcSelfCandidate, playMinionCommand, executeCommandMinionCandidate, executeSpellstrike, executeSpellstrikeSupport, runSustainedTurnStart } from "./combat-self-and-casts.mjs"; // #2728 PR 10
import { getPendingAgentTurn, skipUnperformedFeat, executeFeatCandidate } from "./combat-agent-turn.mjs"; // #2728 PR 11
export { registerNpcGrabReactions, getPendingAgentTurn, measureAgentSetup } from "./combat-agent-turn.mjs"; // #2728 PR 11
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

/** #1208: re-exported for module.mjs (no new import edge): grayscale item icons while cursed. */
export { registerCurseItemIcons };

installInstantBackup(Object.freeze({ getReactionUsed, resolveReactions, markReactionUsed })); // #2290: applyMisfire's reaction (it never imports this file, #2388)
installAllyReactions(Object.freeze({ rollAndApplyStrikeAtVariant })); // #2288: Instant Return's Strike (the module never imports this file, #2388)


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
