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
import {
  isExcluded,
  parseAreaSpellTierOverrides,
  parseAutoHitAreaTiers,
  parseReactiveStrikeWeaponRestriction,
  AGENT_MELEE_REACH_SQUARES,
  DEMORALIZE_RANGE_SQUARES,
  maneuverHasAttackTrait,
  buildNpcAbilityVocabulary,
  nextFailureRun,
} from "./agent-candidates.mjs";
import { isRegenerationActive, applyHealing as applyNpcHealing } from "./npc-regeneration.mjs"; // #1671, #1931
import { bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "./bond.mjs"; // #1673
import { raisedValue, isOwnRaisable, requiresHolds, roundTurnReached, dismissCandidates } from "./aura-linked-save.mjs";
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
import { grabSaveTargets, describeGrabSaveOffer } from "./npc-grab-save.mjs"; // #2023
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
import { dyingStakes, dyingTargetScore, soulReturnCandidates, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS } from "./npc-dying-abilities.mjs";
import { getTimedTable, teleportPreconditionHolds, lockedOut, buildShedArmorEffect, buildImbueRighteousnessEffect, buildCrimsonShroudEffect, buildCrimsonShroudSwirlEffect, buildDrawbackEffect, reduceConditionValue, isDeactivatedItem, CANNOT_ACT_CONDITIONS } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { restoreSuspended } from "./npc-suspended-effects.mjs"; // #1932
import { isInhabiting, performInhabit, performAbandon } from "./inhabit-body.mjs"; // #1674
import { corpsesNear, isConsumedBy } from "./corpses.mjs";
import { endCharmOnHostileAction, counteractSpellMarkers } from "./npc-spell-outcome.mjs";
import { handleBreathMessage, registerAirActions, markModuleDeletion, restoreAir } from "./breath-hooks.mjs";
import { registerSubmergedHooks } from "./submerged-regions.mjs"; // #1201
import { isUnlimitedCurse, restoreCursesOf, bindCurseCard, classifyCounteractMessage, counteractBeatsCurse, refreshTokenFilter, registerCurseItemIcons } from "./curse.mjs";
import { confirmDestruction, applyDestruction } from "./item-destruction-dialog.mjs";
import { isFrightenedLocked } from "./unveil-secret.mjs";
import { flashWebMarkerOf, escapeWebCandidates, freeFromWeb, escapeDegreeFromRoll } from "./flash-web.mjs";
import { resolveImmunityContext } from "./immunity-effect.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { timedEffectDuration, removeStealKnowledgePartner } from "./save-outcome-effects.mjs";
import {
  handleMemoryMarkerEnded,
} from "./save-outcome-hooks.mjs";
import {
  pendingMoveMarks,
  cellChanged,
  escalate,
  buildSustainCandidates,
  executeSustain,
  buildDismissCandidates,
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
import { currentForm, effectiveMoveModes, formSharesSpaces, formRestrictsStrike, isRangedStrike } from "./form-state.mjs";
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
import { endProseToggles, endForms, onFormEffectDeleted, onFormConditionCreated } from "./npc-prose-execute.mjs";
import { actorMatchesNames } from "./npc-ally-area-table.mjs"; // #1758, #1967
import { startRage, frenzyEntryFor, endRage, checkRageEnds as checkRageEndsWith, onRageEffectDeleted, endRages } from "./npc-rage-execute.mjs"; // #1668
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
import { sizeRank as areaSizeRank, orbitToken, chooseAreaMove, areaMoveSummary, planStraightLine, escapeMistCandidates, escapeRuneCandidates } from "./area-move.mjs";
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
import { setTrapSaveCover } from "./trap-combat.mjs";
import { eligibilityModifiers } from "./maneuver-feat-modifiers.mjs";
import { SELF_EFFECT_DENYLIST } from "./self-effect-denylist.mjs";
import { describeAgentAction, renderAgentTurnCardHtml } from "./agent-action-display.mjs";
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
import { resolveMonsterHunter } from "./monster-hunter.mjs"; // #2593
import { isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs"; // #2587
import { tossCellsInReach } from "./toss-move.mjs"; // #2312
import { MAELSTROM_RUNES, maelstromWeapons } from "./maelstrom-flow.mjs"; // #2242
import { doubleSpellstrikePairs, effectiveSpellRank, knowledgeSkillFor, overwhelmingAvailable, overwhelmingSafe, isImprovisedWeapon, rechargesSpellstrike, spellCanDealDamage, spellstrikeEligibleSpell, spellstrikeReach, splitAssignments } from "./spellstrike.mjs";
import { leapDistanceFeet, pickLeapCell } from "./leap-move.mjs"; // #1880
import { deflectingShotWeapon, damagedWithinMinute, headshotMemoryToFlag, isHeadless, rememberDamage, blackPowderItems, findGunslingerFeat, findReloadAmmo, isFlaggedBroken, hasEmptyChamber, isJammed, JAMMED_FLAG, misfireOutcome, reloadCost } from "./firearm-state.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs"; // #1876
import { buildFeatureContext, readFeatureState, recordOathInvoked } from "./agent-feature-state.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  legalChoices,
  isUnsafeChoiceEffect,
  applyChoice,
} from "./feat-effect-choices.mjs";
import { OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { applyModificationToCast, consumeSpellshape, describeModification, reactionWastesSpellshape, sameModification, spellshapeHistory, widenSpellRanges } from "./spellshape-state.mjs";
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
} from "./antagonize.mjs";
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
import { installInstantBackup } from "./instant-backup.mjs"; // #2290
import { installAllyReactions } from "./gunslinger-ally-reactions.mjs"; // #2288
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
  partyActorIds,
  isAgentEligible,
  finishing,
  DISPLAY_CONDITIONS,
  findSneakers,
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
  isDyingDefeatedCharacter,
  combatantAllies,
  footprintGapSquares,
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
  strikeUsable,
  spendFirearmRound,
  historyStateFields,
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
  noteAgentFallbackReason,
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
  expireSoulConfirmsForCombat,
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
  removeMarksTargeting,
  targetEffectDuration,
  placeReturningToken,
  applyMisfire,
  finalShotAftermathSource,
  tagConditionSource,
  rememberTokenPosition,
  markSustainedSourceMoved,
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
  choiceSelfEffectEntries,
  actorIsAiControlled,
  heldCreaturesOf,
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
  recordMythicEvent,
} from "./combat-leaves-2.mjs"; // #2388
import {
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
  collectChampionOptions,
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
  burstCounts,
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
} from "./combat-leaves-4.mjs"; // #2388
import { registerSeam, seam } from "./combat-seams.mjs"; // #2728
import { CHANGE_CHARACTERS_CORE, withSaveCover } from "./combat-base-reactions.mjs"; // #2728 PR 3
export { nextAgentTimerGeneration, executeInvokingReaction, emitDamagedAtopTerrain, handleCrumbleActorUpdate, executeShoveReaction, executeTossMove, executeEscapeMove, requestSoulConfirm, applyFallToCombatant, setKineticJunctions, executeForcedMoveOutcome, isModuleApplyingCondition, isModuleRollingSave, applySaveReactions, rollSaveWithReactions, handleSaveRollForReactions, applyConditionWithReactions, handleConditionCreatedForReactions, mistEscapeDeps, withCoverBonus, withSaveCover, isSummonRemovalRunning, removeSummonedCombatants, removeSummonedTokensAtCombatEnd, sweepSummonLifetimes, dismissSummonsOfDefeatedSummoner, executeNpcSummonCandidate, executeDismissSummonCandidate, rollNpcAbilitySaveDetailed } from "./combat-base-reactions.mjs"; // #2728 PR 3
export { rollStealthInitiativeAndDetect, castInitiativeSpell, resolveSlotCombat, autoResolveIfDecided, maybeResolveCombatForActor, maybeResolveCombatForCondition, maybeResolveCombatForCombatant, resolveAuraEntryReactions, executeSaveConditionReaction, executeSaveDamageReaction, executeSaveEffectWithDamageReaction, attemptEscapeFromGrab, executeLiberatingStep, handleAllyGrabbed, registerChampionGrabReactions, executeAllyProtection, resolveAllyProtection, registerCarryFallApplier, maybeResolveCombat, handleSelfDestructCancelCheck, applyOverwhelmTurnStart, executePostMoveSave, controlledCore, CHAOTIC_CORE, runGigglesAtEndOfTurn, runCounteractCurseMessage, ENDED_BY_CORE, HAZARD_AFFLICTION_CORE, ONGOING_SCHEDULE_CORE, BLINDHEIM_CORE, AURA_ENTER_CORE, runFlyerFallAtEndOfTurn, runMountFallAtEndOfTurn, runImprisonedTurnStart, rollNpcSelfSave, rollNpcAbilitySave } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { ownEventDeps, sustainDepsFor, UNLEASH_PSYCHE_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
export { registerTriggerRuneWiring, executeOwnEventReaction, setOwnEventDeps, handlePersistentBleedForBloodletting, applyErosionAuraTurnStart, executePointAreaSave, runDispellingStrikeRider, applyBasicSaveDamage, castChainSpellAndApplySaves, WALL_OF_FIRE_CORE, SPELL_DEGREE_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { executeAllyProtectionBody, interceptSpellCasting, rollAndApplyStrikeAtVariant } from "./combat-strike-reactions.mjs"; // #2728 PR 6
export { handleReactorDamagedActorUpdate, resolveProximityTurnReactions, runAuraOwnSaves, executeStrikeReaction, executeCounterStrikeReaction, commitSkillCheckReaction, handleSkillCheckForReactions, handleEscapeCritFail, interceptSpellCasting, collectPlayerSpellReactionOptions, commitPlayerSpellReaction, detonateDuePendingBlasts, applyPathDamage, applyCarryRider, castDualAreaAndApply, castTargetCountSpellAndApply, setTimedStrikeSeam, explodeFirearm } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, strideByPosture, executeAttackTriggeredReaction } from "./combat-death-and-movement.mjs"; // #2728 PR 7
export { startCombat, handleOstoviteActorUpdate, runProximityTurnReactions, executeStrideStrikeReaction, handleAttackRollForOtherReactions, offerReactiveStrikesAgainst, handleRangedAttackForReactiveStrike, handleTokenMoveForReactions, stepToward, applyDefeatIfReducedToZero, emitChariotDestroyed, strideByPosture, applyNpcTimedSelfState, runGlideFallAtEndOfTurn, executeCoordinatedChargeReaction, raiseCoordinatedCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
export { startCombatForRoom, startCombatForEncounterId, setSpellshapeDeps, applySpellshapeEffects, castBreathWeaponAndApplyDamage, applyDevastatingEmanation } from "./combat-strike-executors.mjs"; // #2728 PR 8
export { autoDefeatZeroHpNpcs, computeTargetedActionVocabularyEntries, rollAndApplyStrike, castTierScalingAreaSpellAndApplySaves, applyAttackSpellOutcome, castAutoHitAreaSpellAndApplyDamage, PLEROMA_CORE, executeTargetedActionFeat, executeGunslingerFeat } from "./combat-npc-abilities.mjs"; // #2728 PR 9
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "./combat-self-and-casts.mjs"; // #2728 PR 10
export { handleManualStrikeDamage, answerReactionConfirm, computeNpcSelfEntries, computeKineticAuraEntries, swallowTurnEnd, applyNpcSwallowWhole, executeNpcMoveCandidate, applySaveSpellOutcome, castSpellAndApplySave, castAreaSpellAndApplySaves, castAttackSpellAndApplyRoll, runSaveOutcomeTurnStart, runSaveOutcomeTurnEnd, bindSuffocationCardRender, executeNpcSelfCandidate, playMinionCommand, executeCommandMinionCandidate, executeSpellstrike, executeSpellstrikeSupport, runSustainedTurnStart } from "./combat-self-and-casts.mjs"; // #2728 PR 10
export { registerNpcGrabReactions, getPendingAgentTurn, measureAgentSetup } from "./combat-agent-turn.mjs"; // #2728 PR 11
import { armAgentTimeout } from "./combat-agent-loop.mjs"; // #2728 PR 12
export { armAgentTimeout, runAgentDecisionLoop, answerSoulConfirm, resolveSoulConfirmTimeout, autoPlayCombatantTurnIfDue, playHeuristicTurn, applyAgentDecision } from "./combat-agent-loop.mjs"; // #2728 PR 12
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

// --- Task 3: external agent-controlled turn decisions --------------------

/** #1208: re-exported for module.mjs (no new import edge): grayscale item icons while cursed. */
export { registerCurseItemIcons };

installInstantBackup(Object.freeze({ getReactionUsed, resolveReactions, markReactionUsed })); // #2290: applyMisfire's reaction (it never imports this file, #2388)
installAllyReactions(Object.freeze({ rollAndApplyStrikeAtVariant })); // #2288: Instant Return's Strike (the module never imports this file, #2388)

