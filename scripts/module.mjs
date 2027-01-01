import { trackHookChain } from "./hook-chains.mjs"; // #4370
import { watchPf2eTurnEvents } from "./pf2e-turn-events.mjs"; // #4370
import { loadSpellNeverOffered } from "./spell-never-offered.mjs"; // #3924
import { loadBattleFormSpells } from "./battle-form-spells.mjs"; // #3958
import { loadShieldCantripPin } from "./shield-cantrip.mjs"; // #4026
import { loadSoundPackMaps } from "./sound-pack-maps.mjs"; // #4172
import { registerAmbientHooks } from "./ambient-runtime.mjs"; // #4281
import { isRealPlayScene } from "./scratch-rewards.mjs"; // #4281
import { registerStatisticRollSocket } from "./roll-statistic-for-actor.mjs"; // #2863
import { registerTerrainArt, registerTerrainArtSetting, resyncAllScenes, openTerrainLegend, explainSceneTerrainArt } from "./terrain-art-hooks.mjs"; // #4373
import { createTerrainArtApi } from "./scratch-terrain-art-api.mjs"; // #4373
import { terrainLegendSceneTool } from "./terrain-art.mjs"; // #4373
import { PHYSICAL_DICE_SETTING, PHYSICAL_DICE_TIMEOUT_SETTING, DEFAULT_TIMEOUT_SECONDS, MIN_TIMEOUT_SECONDS, registerPhysicalDiceSocket, announcePhysicalDiceState } from "./roll-for-actor.mjs"; // #2863
import { loadRoutineTable, routineFor } from "./hazard-turn.mjs"; // #2664; #3759
import { renderHazardSheetHint } from "./hazard-sheet-hint.mjs"; // #3759
import { setHazardSaveCore } from "./hazard-turn-runtime.mjs"; // #3251
import { playHazardLavaTurnStart } from "./hazard-turn-runtime.mjs"; // #3448
import { getHazardSaveCore } from "./hazard-turn-runtime.mjs"; // #3452
import { setHazardCastCore } from "./hazard-turn-runtime.mjs"; // #3449
import { loadSpellDegreeTable } from "./spell-degree-cast.mjs"; // #3685
import { clearAllForcedActions, setForcedActionsCore, startTurnDancing } from "./forced-actions.mjs"; // #3450
import { markReactionUsed } from "./combat-leaves.mjs"; // #3450
import { handleQuestFoeDefeated } from "./quest-foe.mjs"; // #4270
import { handleQuestChanges } from "./quest-rewards.mjs"; // #4270
import { setQuestChangeHandler } from "./dungeon-runner.mjs"; // #4270
import { applyMisfire, getReactionUsed } from "./combat-leaves.mjs"; // #2734: the misfire button calls applyMisfire only (it offers Instant Backup itself)
import { installPlayerMisfireButton, registerMisfireSocket } from "./player-misfire-button.mjs"; // #2734
import { isExcludedFromAutoPlay } from "./combat-leaves.mjs"; // #3450
import { nearestOpponent } from "./combat-leaves-4.mjs"; // #3450
import { getAgentTurnState, setAgentTurnState } from "./combat-leaves-2.mjs"; // #3450
import { installHazardActionTrigger, setHazardAfflictionCore } from "./hazard-action-trigger.mjs"; // #3446
import { installHazardFloodExposure, setHazardFloodAfflictionCore } from "./hazard-flood-exposure.mjs"; // #3606
import { setHazardCombatStarter } from "./hazard-start-combat.mjs"; // #4308
import { installHazardChannelsButton } from "./hazard-channels-button.mjs"; // #3757
import { getNpcAbilityImmunityUntil } from "./combat-leaves.mjs"; // #3251
import { registerPhysicalDiceTracker } from "./ui/physical-dice-tracker.mjs"; // #2863
import { sinkMountsAtEndOfTurn } from "./mount-sink.mjs"; // #3471
import { onLavaTurnStart, LAVA_HEAT_SETTING, LAVA_IMMERSION_SETTING, LAVA_HEAT_FEET_SETTING, DEFAULT_HEAT_DICE, DEFAULT_IMMERSION_DICE, DEFAULT_HEAT_FEET } from "./lava-surface.mjs"; // #3472
import { onLashStrikeMessage, sweepLashFloors } from "./remorseless-lash-hooks.mjs"; // #2591
import { aiControlMenuItems, handleAiControlHud, onAiControlTurnEnd } from "./gm-ai-control.mjs"; // #2321
import { handleRegurgitateHud } from "./regurgitate-hud.mjs"; // #2354
import { handlePartDisableHud } from "./hazard-part-hud.mjs"; // #3689
import { registerUnitedCompanionHooks } from "./united-companions.mjs"; // #3985
import { handleUnitedCompanionHud } from "./united-companion-hud.mjs"; // #3985
import { registerMistEscapeHooks } from "./mist-escape-runtime.mjs"; // #2127
import { registerOngoingHooks, scheduleDeps } from "./ongoing-schedule.mjs"; // #2381
import { registerFascinatedDamageHooks } from "./fascinated-ends.mjs"; // #3297
import { registerArcaneShroudHooks } from "./arcane-shroud.mjs"; // #2240
import { registerArcaneCascadeTypeHooks } from "./arcane-cascade-type.mjs"; // #2225
import { registerClearAsAirHooks } from "./clear-as-air-feat.mjs"; // #2167
import { registerFreshProduceHooks } from "./fresh-produce-feat.mjs"; // #2170
import { onPanicSaveMessage } from "./panic-the-dead-hooks.mjs"; // #2590
import { markWispTurnStart, wispEndOfTurn } from "./corpselight-hooks.mjs"; // #2301
import { handleMountainStanceEffectChange, handleMountainStanceCard } from "./mountain-stance.mjs"; // #2587
import { handleStanceEffectCreated } from "./stance-guard.mjs"; // #2587
import { handleStanceActorHook, handleStanceItemHook } from "./stance-requirement-watch.mjs"; // #3129
import { onUnifiedStanceEntered, onUnifiedStanceEnded } from "./unified-stance.mjs"; // #4015
import { loadStanceRequirementTable } from "./stance-requirements.mjs"; // #3124
import { emitTurnStart } from "./turn-start-feat-trigger.mjs"; // #2166
import { handleMaelstromFlowEffectDeleted } from "./maelstrom-flow.mjs"; // #2242
import { handleTroopDemoralizeMessage, handleTroopPreUpdate, handleTroopUpdate, troopConditionValue } from "./troop-segments.mjs";
import { clearMandibleFrenzyOnTurnEnd } from "./mandible-frenzy.mjs"; // #2230
import { onPcDeadSignal, onPcReviveSignal } from "./pc-corpses.mjs";
import { handlePreUpdateItem as handleUnveilPreUpdate, handlePreDeleteItem as handleUnveilPreDelete, registerUnveilSecretSocket } from "./unveil-secret.mjs";
import { handleCorpseLootChange, cancelPendingCorpseRechecks } from "./corpse-cleanup.mjs";
import { renderLootStashButton } from "./loot-to-stash.mjs";
import { loadSpellEffectIndex } from "./npc-random-table.mjs";
import { loadSpellOutcomeSupport, rememberHpBeforeSleepUpdate, handleSleepActorUpdate } from "./npc-spell-outcome.mjs";
import { handleDamageTakenUpdate } from "./damage-taken-record.mjs"; // #2833
import { handleParryItemChange } from "./npc-own-state-apply.mjs"; // #1686
import { parseDegreeBlock } from "./npc-ability-parse.mjs";
import { returnAfterHandDeletedCombat } from "./encounter-scene.mjs";
import { EMPTY_LIBRARY, FORCE_PRESETS_SETTING } from "./force-presets.mjs";
import { AGENT_USER_SETTING, agentUserChoices, installToastGate, refreshAgentUserChoices } from "./agent-seat.mjs"; // #1269
import { generateEncounter } from "./encounter-generator.mjs";
import { registerModuleActorSweep } from "./module-actor-folder.mjs"; // #1650
import { restoreStaleSuspensions } from "./form-state.mjs"; // #1556
import { sweepStaleSuspended } from "./npc-suspended-effects.mjs"; // #1932
import { sweepEngorgedRules } from "./blood-engorged.mjs"; // #3237
import { announceAgentModels, fetchAgentHealth, formatModelStatusLines } from "./agent-model-status.mjs"; // #1656
import { registerTrackerContextMenu } from "./tracker-context-menu.mjs"; // #1630
import { forceHostilityMenuItem } from "./force-hostility-dialog.mjs"; // #1224
import { setLootMenuItem } from "./set-loot-dialog.mjs"; // #2208
import { handleCombatantCreatedForAlliedForce } from "./force-allied.mjs"; // #1443
import {
  DungeonApp,
  resolveCurrentRoom,
  retreatFromCard,
  claimTreasureFor,
  attemptPuzzleStageFor,
  attemptSkillChallengeFor,
  skillLabel,
  startDungeonRun,
} from "./ui/dungeon-app.mjs";
import { SOUL_MODE_SETTING, SOUL_TIMEOUT_SETTING } from "./npc-dying-abilities.mjs"; // #1188
import { bindSoulConfirmCard } from "./soul-confirm.mjs"; // #1188
import { doorSoundForWallTransition, playDoorSound } from "./dungeon-sound.mjs";
import { handleConditionCreatedSound } from "./condition-sounds.mjs"; // #2235
import { SoundPreviewApp } from "./ui/sound-preview-app.mjs";
import { findTokenControl, marchingOrderSceneTool, refreshMarchingOrderWindow } from "./ui/marching-order-app.mjs";
import { cursePanelSceneTool, registerCursePanelRefresh } from "./ui/curse-panel-app.mjs"; // #1209
import {
  aiActionLogSceneTool,
  bindAiActionLogCardLink,
  openAiActionLog,
  refreshAiActionLogHistory,
  refreshAiActionLogRuns,
  refreshAiActionLogViews,
  shouldRefreshAiActionLog,
} from "./ui/ai-action-log-app.mjs";
import { registerAiActionLogTab } from "./ui/ai-action-log-tab.mjs";
import { downloadAiHistory } from "./ai-history-download.mjs";
import { registerJournalDownloadControls } from "./ai-history-journal-controls.mjs";
import { registerJournalEncounterControl } from "./journal-encounter.mjs";
import { retreatCardActionFor } from "./dungeon-retreat.mjs";
import { useStairs, defaultStairsDeps } from "./dungeon-stairs.mjs";
import { createScratchDungeonApi } from "./scratch-dungeon.mjs"; // #4177
import { isScratchScene } from "./scratch-dungeon.mjs"; // #4281
import { createForcedDecisionApi, clearForcedDecisions, clearForcedDecisionsOnScene } from "./forced-decisions.mjs"; // #4188
import { createHeuristicTurnApi } from "./scratch-heuristic-turn.mjs"; // #4284
import { createRunCandidateApi } from "./scratch-run-candidate.mjs"; // #4306
import { createDisableHazardApi } from "./scratch-disable-hazard.mjs"; // #4316
import { createFixtureItemApi, removeFixtureItems, removeFixtureItemsOnScene, chainCleanups } from "./fixture-items.mjs"; // #4191
import { createScratchKineticistApi } from "./scratch-kineticist.mjs"; // #4420
import { createScratchMagusApi } from "./scratch-magus.mjs"; // #4473
import { createScratchGunslingerApi } from "./scratch-gunslinger.mjs"; // #4474
import { removeScratchClassActorsOnScene } from "./scratch-class-builder.mjs"; // #4473: the one cleanup every scratch class builder shares
import { warnStaleRunEntriesLive } from "./stale-run-entries.mjs"; // #4214
import { withGoalResolved, levelChain, chainWithOrphans } from "./dungeon-levels.mjs"; // #4177
import { loadTrapPlacementTable, placementFor, triggerOf } from "./trap-placement.mjs"; // #4177
import { forcedReportOf } from "./scratch-force-trap.mjs"; // #4177
import { registerPlayerInitiativeHooks } from "./player-initiative-hooks.mjs";
import { reactionConfirmActionFor } from "./npc-reactions.mjs";
import { loadFireTable } from "./npc-fire-abilities.mjs"; // #1980
import { loadSaveOverridesTable } from "./npc-save-overrides-table.mjs"; // #1613
import { loadSkillReactionTable } from "./npc-skill-reactions.mjs"; // #1893
import { loadImpulseSustainTable } from "./impulse-sustain.mjs"; // #2490
import { commitSkillReroll } from "./npc-skill-reaction-rolls.mjs"; // #1893
import { bindReactionPromptCard, armReactionCountdown, setScratchPlayerResolver } from "./player-reactions.mjs"; // #1386, #4380, #4376
import {
  abandonRun,
  getRunState,
  replaceRunState,
  getAllRunStates,
  revealRoomFeature,
  findActiveHostedRun,
  findHostedRunForBroadcast,
  getPendingSkillChallengeCustomization,
  applySkillChallengeCustomization,
  getPendingPuzzleCustomization,
  applyPuzzleCustomization,
  getPendingNarrativeCustomization,
  applyNarrativeCustomization,
  getPendingTreasureCustomization,
  applyTreasureCustomization,
  roomPlayerDescription,
  resolveRoomIfCurrent, // #4194
} from "./dungeon-runner.mjs";
import {
  attemptableCharacters,
  decideOpenDungeon,
  decideGmLessBroadcast,
  broadcastAutoOpenAllowed,
} from "./dungeon-permissions.mjs";
import {
  presentRoomDescription,
  registerRoomDescriptionSocket,
} from "./room-description.mjs";
import {
  registerDungeonActionSocket,
  requestDungeonAction,
  refusalNotice,
} from "./dungeon-remote.mjs";
import {
  routeTargetTokenEvent,
  noticeForUnroutedPropClick, // #4390
  runRoomFeatureAction,
} from "./room-feature-tokens.mjs";
import {
  handleDungeonDoorOpened,
  roomKindAllowsTrackerAutoOpen,
  teardownDungeonChain,
  cleanupDeletedDungeonScene,
  applyRoomFeatureUsedArtForScene,
  buildPopulateAndUnlockGraphNode, // #4182
} from "./dungeon-scene.mjs";
import {
  maybeResolveCombatForActor,
  startCombat as startCombatFor4184, // #4184: the production startCombat for module.api.testing.startScratchCombat
  maybeResolveCombatForCondition,
  autoDefeatZeroHpNpcs,
  handleCrumbleActorUpdate,
  handleSwallowRuptureActorUpdate, // #1421
  handleSurgicalWoundActorUpdate, // #1763
  handleDamageRollForWound, // #1763
  handleSwallowCorpseHud, // #1421
  handleReactorDamagedActorUpdate,
  handleOstoviteActorPreUpdate,
  handleOstoviteActorUpdate,
  handleManualStakePickBreak,
  handleManualGoDarkReveal, // #1394
  handleGoDarkRevealTokenMoved,
  handleGoDarkRevealInvisibleEnded,
  handleGoDarkRevealGoDarkToggled,
  clearGoDarkRevealsAtCombatEnd,
  handleStakePickEffectDeleted,
  detonateDuePendingBlasts,
  hasPendingBlasts, // #4370
  combatSideStatus, // #4370
  applyDuePendingReawakens,
  handleSelfDestructCancelCheck,
  maybeResolveCombat,
  maybeResolveCombatForCombatant,
  autoPlayCombatantTurnIfDue,
  runProximityTurnReactions,
  runAuraOwnSaves,
  runCreatureEventsTurnChange,
  applyErosionAuraTurnStart,
  applyOverwhelmTurnStart, // #2229
  sweepExpiredManeuverRiders,
  sweepExpiredNpcAbilityConditions,
  ONGOING_SCHEDULE_CORE, // #2381
  sweepSustainedEffects,
  runSustainedTurnStart,
  runImprisonedTurnStart,
  handleAttackEndsCompulsion,
  clearSustainingForCombat,
  settleNpcAbilityConditionsAtCombatEnd,
  getPendingAgentTurn,
  playHeuristicTurn, // #4284: the fallback turn, handed to the scratch heuristic-turn hook
  measureAgentSetup,
  applyAgentDecision,
  toggleAgentControlled,
  handleRangedAttackForReactiveStrike,
  handleAttackRollForOtherReactions,
  handleSkillCheckForReactions,
  handleEscapeCritFail,
  handleManualStrikeDamage,
  handlePersistentBleedForBloodletting,
  handleAttackRollForReactions,
  handleSaveRollForReactions,
  isModuleRollingSave,
  handleConditionCreatedForReactions,
  handleAttackForRetaliation,
  handleTokenMoveForReactions,
  answerReactionConfirm,
  answerSoulConfirm, // #1188
  expireSoulConfirmsForCombat, // #1188
  answerPlayerReactionPrompt,
  playerReactionRegistry, // #4380
  cancelPlayerReactionPrompts,
  cancelPlayerReactionPromptsForReactor,
  offerReactiveStrikesAgainst,
  clearDetection,
  clearForceDecorations,
  handleStealthBreakMessage,
  cleanupAgentSelfEffects,
  endTimedSelfStatesAtCombatEnd,
  handleTimedSelfStateEffectDeleted,
  handleRageEffectDeleted,
  handlePersistentFireEnded,
  sweepExpiredTimedSelfStates,
  clearBrainHeld,
  clearInfusedCorpses,
  runSaveOutcomeTurnStart,
  bindCurseSuppressCard, // #1096
  ENDED_BY_CORE, // #2382
  HAZARD_AFFLICTION_CORE, // #3446
  registerTriggerRuneWiring, // #1611
  bindRuneCardButton, // #1611
  runCounteractCurseMessage, // #1096
  refreshCurseTokenFilter, // #1096
  registerCurseItemIcons, // #1208
  expireImpalingGrabs,
  runSaveOutcomeTurnEnd,
  controlledCore, // #2965
  runBreathMessage, // #1095
  runSpellOutcomeMessage, // #1105
  bindSuffocationCardRender, // #1095
  installAirActions, // #1095
  installSubmergedRegions, // #1201
  endMarksOnCombatantGone,
  handleChariotRebuildHud, // #1247
  handleRemovedFromPlayMarkerDeleted,
  decayFrightenedAtEndOfTurn,
  runGigglesAtEndOfTurn,
  runGlideFallAtEndOfTurn, // #2316
  runFlyerFallAtEndOfTurn, // #3256
  runMountFallAtEndOfTurn, // #3614
  handleDemoralizeForAntagonize,
  handleAntagonizeHostileMessage,
  sweepAntagonizeFloors,
  handleFrightenedRemovedForAntagonize,
  clearAntagonizeForCombat,
  handleGrabConditionRemovedForGrabState,
  sweepSummonLifetimes,
  endProseTogglesAtCombatEnd,
  endSwallowsAtCombatEnd,
  handleSwallowCombatantGone,
  handleStolenItemsOnDefeat,
  handleSwallowerTokenDeleted,
  handleFormEffectDeleted,
  handleFormConditionCreated,
  handleMemoryMarkerDeleted,
  handleStealKnowledgePartnerDeleted,
  dismissSummonsOfDefeatedSummoner,
  isSummonRemovalRunning,
  registerChampionGrabReactions,
  registerCarryFallApplier,
  registerNpcGrabReactions,
  rollSaveWithReactions, // #2763
  applyConditionWithReactions, // #2763
  recordMythicEvent,
  gmSustainedDeps, // #1624 #1625
  rememberTokenPosition, // #1626
  markSustainedSourceMoved, // #1626
  recheckOwnStateParry, // #1686
  isModuleCombat, // #2586
  applyDefeatIfReducedToZero, // #2301
  mistEscapeDeps, // #2127
  BLINDHEIM_CORE, // #2271
  PLEROMA_CORE, // #2981
  AURA_ENTER_CORE, // #2545
  WALL_OF_FIRE_CORE, // #1991
  noteAgentPhase, // #3082
  armAgentTimeout, // #3082
  runAgentDecisionLoop, // #3082
  applyBasicSaveDamage, // #3251
  stepToward, // #3450
  castAreaSpellAndApplySaves, // #3449
  SPELL_DEGREE_CORE, // #3685
  resolveAllyProtection, // #4236
  applyDamageWithProtection, // #4236
} from "./dungeon-combat.mjs";
import { setDamageReactionsCore } from "./damage-reactions.mjs"; // #4236
import { IWR_ARGS_KEY, isDamageWrapperInstalled, iwrKeysSeen } from "./damage-wrapper-state.mjs"; // #4263
import { sweepSpellsInPlay } from "./spells-in-play-turn.mjs"; // #2346
import { registerDevotedGuardianHooks, registerDevotedGuardianSocket } from "./devoted-guardian.mjs"; // #2586
import { registerShieldWallHooks } from "./shield-wall.mjs"; // #3983
import { registerBarrierShieldHooks } from "./barrier-shield.mjs"; // #3984
import { registerTakeCoverHooks } from "./take-cover-watch.mjs"; // #3339
import { registerFatedDuelHooks } from "./fated-duel-hooks.mjs"; // #2175
import { registerUntilHealedHooks } from "./until-healed.mjs"; // #2367
import { registerDrainDecayHooks } from "./drain-decay.mjs"; // #2746
import { registerConditionExpiryHooks } from "./npc-condition-expiry.mjs"; // #2727
import { registerAfflictionClock } from "./affliction-clock.mjs"; // #3562
import { registerNaturalInvisibilityHooks } from "./natural-invisibility.mjs"; // #2874
import { registerIsolationHooks } from "./isolating-lash.mjs"; // #2758
import { registerControlledHooks, sideTokenDisposition, controlledTurnMode } from "./controlled-creature.mjs"; // #2965
import { registerSuspendHooks, installSuspendHealingWrapper } from "./suspend-soul.mjs"; // #2766
import { repentMenuItem } from "./brand-of-impenitent.mjs"; // #2766
import { registerCurseHooks } from "./curse-hooks.mjs"; // #2763
import { registerCurseRestSocket, registerCurseRestHook } from "./curse-rest-relay.mjs"; // #3229
import { installCursedHealingWrapper } from "./cursed-healing.mjs"; // #2763
import { registerOpkherabGrab } from "./opkherab-grab.mjs"; // #2763
import { loadCursePassives, getCursePassives } from "./curse-passives.mjs"; // #2763
import { isLivingActor } from "./npc-blood-drain-apply.mjs"; // #2763
import { registerAttachHooks } from "./attach-rider.mjs"; // #2738
import { registerWillingHooks, setWilling } from "./willing-signal.mjs"; // #3244
import { registerTroopMovementHooks } from "./troop-movement.mjs"; // #3512
import { registerHpTierHooks } from "./hp-tier-effect.mjs"; // #2730
import { registerWhileGrabbedHooks } from "./while-grabbed.mjs"; // #2371
import { registerBattleMedicineHooks, registerBattleMedicineSocket } from "./battle-medicine.mjs"; // #2588
import { registerNoCauseForAlarmHooks, registerNoCauseForAlarmSocket } from "./no-cause-for-alarm.mjs"; // #2589
import { registerMonsterHunterHooks, registerMonsterHunterSocket } from "./monster-hunter.mjs"; // #2593
import { registerMarshalStanceHooks } from "./marshal-stance-riders.mjs"; // #3326
import { registerIncomingAttackLifecycle } from "./incoming-attack-lifecycle.mjs"; // #3599
import { registerInventiveOffensiveHooks } from "./inventive-offensive.mjs"; // #3360
import { runHazardTurn } from "./scratch-hazard-turn.mjs"; // #3458
import { isScratchPlayerActor, assertScratchHeldCombat } from "./scratch-hazard-turn.mjs"; // #4380; #4459
import { createForcedRouteApi } from "./scratch-forced-route-api.mjs"; // #4459
import { setBurstCenter, clearBurstCenter } from "./scratch-burst-center.mjs"; // #4483
import { createBurstCenterProvider } from "./scratch-burst-centers.mjs"; // #4483
import { burstPlacementsFor } from "./npc-basic-burst-execute.mjs"; // #4483
import { loadBasicBurstTable } from "./npc-basic-burst.mjs"; // #4483
import { BASIC_BURST_CORE } from "./combat-strike-executors.mjs"; // #4483
import { areaSpellPlacementsForCandidate, npcAbilityBurstPlacements } from "./scratch-area-placements.mjs"; // #4483, #4521
import { noteForcedRouteTurn, clearRoutesOfCombat } from "./scratch-forced-route.mjs"; // #4459
import { readHeldTurn } from "./scratch-held-turn.mjs"; // #4192
import { sustainedEffectsMenuItem } from "./sustained-effects-dialog.mjs"; // #1624 #1625 #1628
import { bindDismissCard } from "./aura-linked-save.mjs"; // #1097
import { handleRepairForTinker, clearTinkerLimit } from "./npc-check-heal.mjs"; // #1176
import { registerProseZoneHooks, configureZoneEffects, onZoneEffectEvent } from "./prose-zones.mjs";
import { registerHazardBuffHooks } from "./hazard-buffs.mjs";
import { registerMundaneItemHooks } from "./mundane-item-restore.mjs"; // #2334
import { registerLightOfAvariceHooks } from "./light-of-avarice-conditions.mjs"; // #2353
import { registerTechnologyControlHooks } from "./technology-control-combat.mjs"; // #2340
import { registerAreaMoveHooks } from "./area-move.mjs";
import { onEscapeMessage as onFlashWebEscapeMessage } from "./flash-web.mjs";
import { bindInteractCard } from "./ended-by-gm-card.mjs"; // #2382
import { registerSoundMimicryHooks, setSoundMimicryHost } from "./sound-mimicry.mjs"; // #3295, #3294
import { bindSoundMimicryCard, postMimicryCard, lastSaveRollOf } from "./sound-mimicry-controls.mjs"; // #3294
import { onFastHealingCard, applyHealing as applyRegenerationHealing, advanceDeactivation, clearRegenerationAtCombatEnd } from "./npc-regeneration.mjs"; // #1671
import { registerAuraSourceHooks } from "./aura-source.mjs";
import { subtractXpOnLevelUp } from "./dungeon-leveling.mjs";
import { preserveCombatantFlagNamespaces } from "./combatant-flag-guard.mjs";
import { guardTrackerMoveHooks } from "./tracker-scripted-moves.mjs"; // #3492
import { registerNpcConditionClockHooks } from "./npc-condition-clock.mjs"; // #1350
import { installCheckRollInterception } from "./check-roll-install.mjs";
import { registerMythicGainHooks } from "./mythic-points.mjs";
import { registerReactionInterception } from "./reaction-intercept.mjs";
import { installActionRestriction } from "./action-restriction-install.mjs";
import { checkActionTracker } from "./action-tracker-log.mjs";
import { onPreUpdateCombatantRelay, registerCombatantWriteRelay } from "./combatant-write-relay.mjs";
import { registerDefensiveAdvanceHooks } from "./defensive-advance.mjs";
import { registerFlurryOfBlowsHooks, registerFlurryOfBlowsSocket } from "./flurry-of-blows.mjs"; // #1718
import { registerTriangleShotHooks, registerTriangleShotSocket } from "./triangle-shot.mjs"; // #1754
import { registerViciousSwingHooks } from "./vicious-swing.mjs";
import {
  followLeaderIfDue,
  followLeaderOnDoorOpened,
  resnapDriftedTokens,
} from "./dungeon-follow.mjs";
import {
  getPendingTrapCustomization,
  applyTrapCustomization,
  handleTrapTokenMove,
  attemptTrapDisableForScene,
  whisperGMEscaped, // #3450
} from "./trap-combat.mjs";
import { loadHazardReactionTable } from "./hazard-reactions.mjs"; // #2311
import {
  installHazardReactions,
  setHazardReactionCore, // #3452
  handleHazardSkillCheck,
  handleHazardAttack,
  handleHazardHpChange,
  handleHazardApproach, // #3450
  handleHazardDestroyed, // #3450
  handleHazardRoomEntry,
} from "./hazard-reaction-runtime.mjs"; // #2311
import { handleDoorTrapUpdate, handleDoorTrapChat } from "./door-trap-triggers.mjs"; // #4140
import { registerFlankedIndicator } from "./flanking-indicator.mjs";
import { installTroopFlankable } from "./troop-flankable.mjs"; // #2938
import { registerAuraOverlay } from "./aura-overlay.mjs";
import { registerAirCounter } from "./air-counter.mjs";
import { registerCoverIndicator } from "./cover-indicator.mjs";
import { registerAiActionDetail } from "./ui/ai-action-detail.mjs";
import { safeRegister } from "./safe-register.mjs";
import { registerBlindheimLightHook } from "./blindheim-light.mjs"; // #2271
import { registerAuraEnterHooks, runAuraEnterTurnEvents, runAuraEntryChecks, runAuraEnterStartHalf, runAuraEnterEndHalf } from "./npc-aura-enter-hooks.mjs"; // #2545, #4417
import { createScratchTurnApi } from "./scratch-turn-handlers.mjs"; // #4417
import { positionOf as tokenPositionOf } from "./token-destination.mjs"; // #4417
import { combatantForTokenId as troopCombatantForTokenId } from "./troop-combatants.mjs"; // #4417
import { registerWallOfFireHooks } from "./wall-of-fire-execute.mjs"; // #1991
import { loadWallTable } from "./wall-of-fire.mjs"; // #1991
import { registerSpellRegionHooks } from "./spell-region.mjs"; // #2115
import { registerPleromaHooks } from "./pleroma-spheres.mjs"; // #2981
import { registerHumanCombatSounds } from "./human-combat-sound-hook.mjs"; // #2543
import { registerEffectStartStamp } from "./effect-start-stamp.mjs"; // #1762
import { registerStrategicAssessment } from "./strategic-assessment.mjs";
import { promptTrapDisable } from "./ui/trap-disable-dialog.mjs";
import { promptPuzzleStage } from "./ui/puzzle-stage-dialog.mjs";
import { promptSkillChallenge } from "./ui/skill-challenge-dialog.mjs";
import { handleRoomFeatureClick } from "./room-feature-check.mjs";
import { registerGenerator } from "./generator-registry.mjs";
import { DefaultGenerator } from "./default-generator.mjs";
import { ensureWorldMacros } from "./world-macros.mjs";
import { registerTerrainRegionBehavior } from "./terrain-region-behavior.mjs";
import { registerSceneMarkerRegionBehavior } from "./scene-marker-region-behavior.mjs"; // #1935
import { registerTriggerRegionBehavior } from "./trigger-region-behavior.mjs"; // #1611
import { registerZoneEffectRegionBehavior, setZoneEffectHandler } from "./zone-effect-region-behavior.mjs"; // #1762
import {
  ROOM_KIND_TIME_COST_DEFAULTS,
  isValidRoomKindTimeCostUpdate,
  mergeRoomKindTimeCosts,
} from "./game-clock.mjs";
import { TIME_OF_DAY_SETTING } from "./time-of-day.mjs";
import { LIGHT_VISIBILITY_SETTING, injectLightFlagFields } from "./light-adapter.mjs"; // #1424
import { registerPhaseChipHook } from "./time-of-day-chip.mjs";
import { registerMountHooks } from "./mount.mjs"; // #1069
import { registerBondHooks } from "./bond-lifecycle.mjs"; // #2011
import { registerTroopDefenceHooks } from "./troop-defence-hooks.mjs"; // #2270
import { registerUnleashPsycheHooks } from "./unleash-psyche.mjs"; // #2845
import { registerCloakHooks } from "./cloak-of-high-tide.mjs"; // #3729
import { isActiveGmClient, combatantAllies, whisperGmContent, writeLargerTempHp, rollSkillAgainstDc, degreeVsDc, partyActorIds } from "./combat-primitives.mjs"; // #2845, #2763, #3294, #3450
import { setNpcAbilityImmunityUntil } from "./combat-leaves-2.mjs"; // #3294: the "name spoken" correction removes the 24-hour immunity
import { naturalD20 } from "./dungeon-critical-deck.mjs"; // #3294: the natural d20 of a stored save roll
import { runArtMigration, ART_MIGRATED_SETTING } from "./art-module-migration.mjs"; // #1992
import { handleWarshardHud } from "./warshard-weapon.mjs"; // #1858
import { handleCastBoonDeleted } from "./npc-cast-with-ability-runtime.mjs"; // #1748
import { explainNpcAbilityGates } from "./npc-ability-gates.mjs"; // #2970
import { explainDeathReactions } from "./explain-death-reactions.mjs"; // #4514
import { evaluateOtherDeathReactors } from "./combat-leaves-2.mjs"; // #4514
import { isOtherDeathHandled } from "./combat-primitives.mjs"; // #4514
import { getTriggerTable, matchTriggerEntry, frequencySpent, emanationFeet } from "./npc-trigger-abilities.mjs"; // #4514, #4512
import { probeLightFlatCheck } from "./flat-check-probe.mjs"; // #2863
import { startCombatEntry } from "./start-combat-entry.mjs"; // #3040
import { handleGrabberUnconscious, handleGrabberLeftCombat, handleGrabberDefeated } from "./dungeon-strike-riders.mjs"; // #2805
import { handleHoldCleared } from "./scratch-hold-ai.mjs"; // #3082

/** #4459: the guards of the forced-route hooks, read from `game` inside each call (never at load). */
/** #4483: the legal burst centres of a picked candidate (runCandidate's `centerId`): the production placements, read at call time. */
const BURST_CENTERS = createBurstCenterProvider({
  basicBurstPlacements: async (combat, combatant, picked) => {
    await loadBasicBurstTable();
    const item = combatant.actor?.items?.get?.(picked.itemId);
    return item ? await burstPlacementsFor(combat, combatant, item, picked, BASIC_BURST_CORE) : null;
  },
  areaPlacements: (combat, combatant, picked) => areaSpellPlacementsForCandidate(combat, combatant, picked),
  npcBurstPlacements: (combat, combatant, picked) => npcAbilityBurstPlacements(combat, combatant, picked), // #4521
});
const FORCED_ROUTE_DEPS = {
  assertHeld: assertScratchHeldCombat,
  isGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false,
  getCombat: (id) => game.combats?.get?.(id),
  isPlayerActor: (combatant) => {
    const actor = combatant?.actor;
    const party = Array.from(game.actors?.party?.members ?? []).map((m) => m?.id);
    return !actor || actor.type === "character" || actor.type === "party" || actor.hasPlayerOwner === true || party.includes(actor.id);
  },
};

const MODULE_ID = "pf2e-dungeon-crawl";
// #4417: the production turn handlers `testing.runTurnHandlers` runs, keyed by scratch-turn-handlers.mjs's START_HANDLERS / END_HANDLERS names (a view of the combat, `{ changes, combatant }`).
const SCRATCH_TURN_HANDLERS = {
  detonateDuePendingBlasts: (view) => detonateDuePendingBlasts(view),
  applyErosionAuraTurnStart: (view) => applyErosionAuraTurnStart(view),
  runAuraEnterStartHalf: (view, ctx) => runAuraEnterStartHalf(view, ctx.combatant, AURA_ENTER_CORE),
  applyOverwhelmTurnStart: (view) => applyOverwhelmTurnStart(view),
  runSustainedTurnStart: (view) => runSustainedTurnStart(view),
  runAuraOwnSaves: (view, ctx) => runAuraOwnSaves(view, ctx.changes),
  runAuraEnterEndHalf: (view, ctx) => runAuraEnterEndHalf(view, ctx.combatant, AURA_ENTER_CORE, { round: view.previous?.round, turn: view.previous?.turn }),
  clearMandibleFrenzyOnTurnEnd: (view, ctx) => clearMandibleFrenzyOnTurnEnd(view, ctx.changes),
};

Hooks.once("init", () => {
  // #1004: the always-available AI Log sidebar tab (never throws; warns and falls back to the window).
  registerAiActionLogTab();
  // #973: the module's Terrain Region behavior (kind vocabulary for terrain-aware movement).
  try {
    registerTerrainRegionBehavior();
  } catch (err) {
    console.error(`${MODULE_ID} | #973: registering the Terrain Region behavior failed:`, err?.message ?? err);
  }
  // #1935: the Scene Marker Region behavior (a slug labelling a GM-drawn object or location).
  try {
    registerSceneMarkerRegionBehavior();
  } catch (err) {
    console.error(`${MODULE_ID} | #1935: registering the Scene Marker Region behavior failed:`, err?.message ?? err);
  }
  // #1611: the Trigger Region behavior (Entangling Rune); its handler is wired from dungeon-combat.mjs.
  try {
    registerTriggerRegionBehavior();
  } catch (err) {
    console.error(`${MODULE_ID} | #1611: registering the Trigger Region behavior failed:`, err?.message ?? err);
  }
  // #1762: the Zone Effect Region behavior (creature effects synced on enter and exit); wired below, at module load.
  try {
    registerZoneEffectRegionBehavior();
  } catch (err) {
    console.error(`${MODULE_ID} | #1762: registering the Zone Effect Region behavior failed:`, err?.message ?? err);
  }
  // #1992: set once the old creature-art prefix was rewritten to the art module's.
  game.settings.register(MODULE_ID, ART_MIGRATED_SETTING, {
    scope: "world",
    config: false,
    type: Boolean,
    default: false,
  });
  game.settings.register(MODULE_ID, "dungeonRuns", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  // #1223: GM-only library of named encounter-builder force presets (API-less; the builder dialog reads/writes it).
  game.settings.register(MODULE_ID, FORCE_PRESETS_SETTING, {
    scope: "world",
    config: false,
    restricted: true,
    type: Object,
    default: EMPTY_LIBRARY,
  });
  // #1269: the automated Agent user whose screen stays free of toasts/popups in a GM-less run.
  game.settings.register(MODULE_ID, AGENT_USER_SETTING, {
    name: "PF2EDC.Settings.AgentUserId.Name",
    hint: "PF2EDC.Settings.AgentUserId.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "",
    choices: agentUserChoices(game.users, game.i18n.localize("PF2EDC.Settings.AgentUserId.Default")),
  });
  // #2863: a player rolls their own characters' module-run dice by hand (read on their client, told to the GM).
  game.settings.register(MODULE_ID, PHYSICAL_DICE_SETTING, {
    name: "PF2EDC.Settings.PhysicalDice.Name",
    hint: "PF2EDC.Settings.PhysicalDice.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => announcePhysicalDiceState(), // told to the GM, whose client cannot read this client setting
  });
  // #4373: terrain Regions get a picture (Drawings); off leaves the flat Region colours.
  registerTerrainArtSetting((...args) => game.settings.register(...args), () => resyncAllScenes());
  // #3472: lava damage dice (GM Core gives only a category: Minor heat, Massive immersion); a single NdM term, an invalid value falls back to the default.
  game.settings.register(MODULE_ID, LAVA_HEAT_SETTING, {
    name: "PF2EDC.Settings.LavaHeatDice.Name",
    hint: "PF2EDC.Settings.LavaHeatDice.Hint",
    scope: "world",
    config: true,
    restricted: true,
    type: String,
    default: DEFAULT_HEAT_DICE,
  });
  game.settings.register(MODULE_ID, LAVA_IMMERSION_SETTING, {
    name: "PF2EDC.Settings.LavaImmersionDice.Name",
    hint: "PF2EDC.Settings.LavaImmersionDice.Hint",
    scope: "world",
    config: true,
    restricted: true,
    type: String,
    default: DEFAULT_IMMERSION_DICE,
  });
  // #3668: how far lava's heat reaches before contact (GM Core gives no distance: an owner call); 0 turns the reach off.
  game.settings.register(MODULE_ID, LAVA_HEAT_FEET_SETTING, {
    name: "PF2EDC.Settings.LavaHeatFeet.Name",
    hint: "PF2EDC.Settings.LavaHeatFeet.Hint",
    scope: "world",
    config: true,
    restricted: true,
    type: Number,
    default: DEFAULT_HEAT_FEET,
  });
  game.settings.register(MODULE_ID, PHYSICAL_DICE_TIMEOUT_SETTING, {
    name: "PF2EDC.Settings.PhysicalDiceTimeout.Name",
    hint: "PF2EDC.Settings.PhysicalDiceTimeout.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: DEFAULT_TIMEOUT_SECONDS,
    range: { min: MIN_TIMEOUT_SECONDS, max: 600, step: 5 },
  });
  // #3021: the #554 move-overlap diagnostic's GM chat card (the console warning always stays).
  game.settings.register(MODULE_ID, "debugMoveOverlap", {
    name: "PF2EDC.Settings.DebugMoveOverlap.Name",
    hint: "PF2EDC.Settings.DebugMoveOverlap.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  // #1095: GM confirmation before a player character's suffocation save rolls.
  game.settings.register(MODULE_ID, "suffocationConfirm", {
    name: "PF2EDC.Settings.SuffocationConfirm.Name",
    hint: "PF2EDC.Settings.SuffocationConfirm.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  // #1198: strict (block) or advisory (warn only) enforcement of a restricted human's disallowed rolls.
  game.settings.register(MODULE_ID, "restrictionEnforcement", {
    name: "PF2EDC.Settings.RestrictionEnforcement.Name",
    hint: "PF2EDC.Settings.RestrictionEnforcement.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      block: "PF2EDC.Settings.RestrictionEnforcement.Block",
      warn: "PF2EDC.Settings.RestrictionEnforcement.Warn",
    },
    default: "block",
  });
  // #1234: consecutive candidate-stage failures before the GM is whispered (0 = off).
  game.settings.register(MODULE_ID, "candidateFailureWhisperThreshold", {
    name: "PF2EDC.Settings.CandidateFailureWhisperThreshold.Name",
    hint: "PF2EDC.Settings.CandidateFailureWhisperThreshold.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: 3,
    range: { min: 0, max: 20, step: 1 },
  });
  // #1236: the History window's last-viewed run (per browser, hidden).
  game.settings.register(MODULE_ID, "aiHistoryLastRun", { scope: "client", config: false, type: Object, default: {} });
  // #1152: last-used journal-sheet download format (hidden, per browser).
  game.settings.register(MODULE_ID, "aiHistoryDownloadFormat", { scope: "client", config: false, type: String, default: "md" });
  registerJournalDownloadControls(Hooks);
  // #785: per-room-kind time-cost registry for the game clock. config:
  // false (no GM settings-menu UI) -- matches dungeonRuns's own
  // internal-only convention. Only ever written through
  // api.setRoomKindTimeCost below, never a direct game.settings.set from
  // a relayed agent script (the foundry-rest relay's own text filter
  // refuses that literal).
  game.settings.register(MODULE_ID, "roomKindTimeCosts", {
    scope: "world",
    config: false,
    type: Object,
    default: ROOM_KIND_TIME_COST_DEFAULTS,
  });
  // Client scope, not world: a world-scope setting's value syncs to every
  // connected client (players included) regardless of config visibility,
  // which would expose the GM's bearer token via game.settings.get(). Each
  // GM's browser holds its own copy instead.
  game.settings.register(MODULE_ID, "agentServiceUrl", {
    name: "PF2EDC.Settings.AgentServiceUrlLabel",
    hint: "PF2EDC.Settings.AgentServiceUrlHint",
    scope: "client",
    config: true,
    type: String,
    default: "",
  });
  game.settings.register(MODULE_ID, "agentServiceApiKey", {
    name: "PF2EDC.Settings.AgentServiceApiKeyLabel",
    hint: "PF2EDC.Settings.AgentServiceApiKeyHint",
    scope: "client",
    config: true,
    type: String,
    default: "",
  });
  // #1386: how long an AI action waits on a player's reaction prompt card.
  game.settings.register(MODULE_ID, "playerReactionTimeoutSeconds", {
    name: "PF2EDC.Settings.PlayerReactionTimeout.Name",
    hint: "PF2EDC.Settings.PlayerReactionTimeout.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 5, max: 300, step: 1 },
    default: 30,
  });
  // #1031: which groups of character reaction feats AI-controlled party
  // members may use (vocabulary only; #963's interception switch is separate).
  for (const [key, group] of [
    ["characterReactionsClass", "Class"],
    ["characterReactionsAncestry", "Ancestry"],
    ["characterReactionsArchetype", "Archetype"],
    ["characterReactionsGeneralSkill", "GeneralSkill"],
  ]) {
    game.settings.register(MODULE_ID, key, {
      name: `PF2EDC.Settings.CharacterReactions.${group}.Name`,
      hint: `PF2EDC.Settings.CharacterReactions.${group}.Hint`,
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
    });
  }
  // #903: time of day (dawn/day/dusk/night) softly biases encounter
  // selection, is passed to the customization agent and shown as a chip.
  game.settings.register(MODULE_ID, TIME_OF_DAY_SETTING, {
    name: "PF2EDC.Settings.TimeOfDay.Name",
    hint: "PF2EDC.Settings.TimeOfDay.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  // #1424: magical darkness / dim light / darkness change what an observer
  // can see; the module's own actions (detection, AI targeting, attack flat
  // checks, candidate facts) honour it unless this is switched off.
  game.settings.register(MODULE_ID, LIGHT_VISIBILITY_SETTING, {
    name: "PF2EDC.Settings.LightVisibility.Name",
    hint: "PF2EDC.Settings.LightVisibility.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  // #439: at a dead end, turn back to the last fork without a button press.
  game.settings.register(MODULE_ID, "autoRetreat", {
    name: "PF2EDC.Settings.AutoRetreat.Name",
    hint: "PF2EDC.Settings.AutoRetreat.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  // #1065: dead party characters leave corpses the corpse abilities can use.
  game.settings.register(MODULE_ID, "deadPcCorpses", {
    name: "PF2EDC.Settings.DeadPcCorpses.Name",
    hint: "PF2EDC.Settings.DeadPcCorpses.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  // #479: live-tunable pacing of AI-controlled combat (milliseconds).
  game.settings.register(MODULE_ID, "movementStepDelayMs", {
    name: "PF2EDC.Settings.MovementStepDelayMs.Name",
    hint: "PF2EDC.Settings.MovementStepDelayMs.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 100, max: 3000, step: 50 },
    default: 600,
  });
  // #689: pacing of out-of-combat followers.
  game.settings.register(MODULE_ID, "followerStepDelayMs", {
    name: "PF2EDC.Settings.FollowerStepDelayMs.Name",
    hint: "PF2EDC.Settings.FollowerStepDelayMs.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 50, max: 3000, step: 50 },
    default: 150,
  });
  game.settings.register(MODULE_ID, "actionPaceDelayMs", {
    name: "PF2EDC.Settings.ActionPaceDelayMs.Name",
    hint: "PF2EDC.Settings.ActionPaceDelayMs.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 5000, step: 100 },
    default: 1200,
  });
  // #1188: optional GM confirmation before Drain Soul / Trap Soul hits a dying PC.
  game.settings.register(MODULE_ID, SOUL_MODE_SETTING, {
    name: "PF2EDC.Settings.SoulAbilitiesOnPcs.Name",
    hint: "PF2EDC.Settings.SoulAbilitiesOnPcs.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      automatic: "PF2EDC.Settings.SoulAbilitiesOnPcs.Automatic",
      confirm: "PF2EDC.Settings.SoulAbilitiesOnPcs.Confirm",
      never: "PF2EDC.Settings.SoulAbilitiesOnPcs.Never",
    },
    default: "automatic",
  });
  game.settings.register(MODULE_ID, SOUL_TIMEOUT_SETTING, {
    name: "PF2EDC.Settings.SoulAbilityConfirmTimeoutS.Name",
    hint: "PF2EDC.Settings.SoulAbilityConfirmTimeoutS.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 15, max: 900, step: 5 },
    default: 120,
  });
  // #2120: per-slot sound overrides ({ slot: path | [paths] }), edited only in the sound preview window.
  game.settings.register(MODULE_ID, "soundOverrides", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  // #1043: generated terrain Regions (water, chasm, rubble, stone) in new dungeon runs' rooms; read per room at build time.
  game.settings.register(MODULE_ID, "generateTerrainRegions", {
    name: "PF2EDC.Settings.GenerateTerrainRegions.Name",
    hint: "PF2EDC.Settings.GenerateTerrainRegions.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  // #3922: per-slot extra sound layers ({ slot: [{ pool, offsetMs, volume }] }), edited only in the sound preview window.
  game.settings.register(MODULE_ID, "soundLayers", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  // #2474: owner-editable sound tags ({ version: 1, packs }), imported in the sound preview window; only adds candidates.
  game.settings.register(MODULE_ID, "soundTags", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  // #600: lets a GM audition every dungeon-crawl sound effect without
  // triggering the real game event each one is tied to.
  game.settings.registerMenu(MODULE_ID, "soundPreview", {
    name: "PF2EDC.SoundPreview.Title",
    label: "PF2EDC.Settings.SoundPreview.Label",
    hint: "PF2EDC.Settings.SoundPreview.Hint",
    icon: "fa-solid fa-volume-high",
    type: SoundPreviewApp,
    restricted: true,
  });
});

Hooks.once("ready", async () => {
  registerGenerator(DefaultGenerator);
  const module = game.modules.get(MODULE_ID);
  module.api = {
    generateEncounter: (options) => generateEncounter(options),
    // #3244: GM-only: mark a token's actor willing (true) or not (false); cleared at combat end.
    setWilling: (token, value) => setWilling(token, value),
    // #1176: GM-only: clear a Tinker target's once-until-Repaired limit
    // (token or actor uuid), for a repair done off the system's Repair action.
    clearTinkerLimit: async (uuid) => {
      if (!game.user.isGM) return false;
      return clearTinkerLimit(await fromUuid(uuid));
    },
    // #950: the AI Action Log window, optionally pre-filtered
    // ({combatantId?, round?}); open to every user.
    openAiActionLog: (filters) => openAiActionLog(filters),
    // #1014: save the run's archived AI action history ({format: "md"|"json"}).
    // #1153: also {scope: "run"|"encounter", combatId?}.
    downloadAiHistory: (opts) => downloadAiHistory(opts),
    openDungeon: () => {
      const decision = decideOpenDungeon(findActiveHostedRun());
      if (decision.action === "warnAlreadyHosted") {
        const hostUser = game.users.get(decision.hostUserId);
        return ui.notifications.warn(
          game.i18n.format("PF2EDC.Dungeon.AlreadyHostedWarning", {
            host: hostUser?.name ?? "?",
          }),
        );
      }
      return new DungeonApp().render(true);
    },
    resetDungeon: async (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      const targetSceneId = sceneId ?? canvas?.scene?.id;
      if (!targetSceneId) return;
      const scene = game.scenes.get(targetSceneId);
      // #95: every level of a multi-level run goes; a single-level run is
      // torn down exactly as before.
      if (scene) await teardownDungeonChain(targetSceneId);
      else await abandonRun({ sceneId: targetSceneId });
    },
    getPendingAgentTurn: async (combatId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      const combat = game.combats.get(combatId ?? game.combat?.id);
      return combat ? await getPendingAgentTurn(combat) : null;
    },
    // #1207: GM-only benchmark of the AI turn setup (read-only).
    measureAgentSetup: (combat, options) => measureAgentSetup(combat, options),
    // #2970: read-only: why each NPC ability of a combatant is or is not offered ({combatId?, combatantId?, actorName?}).
    explainNpcAbilityGates: (opts) => explainNpcAbilityGates(opts),
    // #4514: read-only: why each other creature's died / reducedToZero reaction to `subjectId` was or was not offered, from the offer's own evaluator ({combatId?, subjectId, killerId?, trigger?}); the killer is a parameter, the killer note is never read.
    explainDeathReactions: (opts) => explainDeathReactions(opts, { game, evaluate: evaluateOtherDeathReactors, isHandled: isOtherDeathHandled, frequencySpent, emanationFeet, matchTriggerEntry, getTriggerTable }),
    // #2863: why the pre-Strike light flat check is or is not due for an attacker/target; run: true runs the real check (the owner is prompted).
    probeLightFlatCheck: (opts) => probeLightFlatCheck(opts),
    // #3040: TEST/VERIFICATION entry point: starts a REAL combat on a scratch scene (scene or scene id); returns the Combat id.
    startCombat: (scene, flagKey, flagValue, opts) => startCombatEntry(scene, flagKey, flagValue, opts),
    // #4177: TEST/VERIFICATION entry point, GM only: { startDungeon, descendDungeon, deleteScratchDungeon } build, descend and delete a SCRATCH dungeon (a `zz-scratch` scene);
    // it touches nothing else (no party move, no scene activation, no combat, no setting write). Not for real play.
    testing: createScratchDungeonApi({
      startDungeonRun, useStairs, defaultStairsDeps, buildRoom: buildPopulateAndUnlockGraphNode, getRunState, replaceRunState, getAllRunStates, abandonRun,
      withGoalResolved, levelChain, chainWithOrphans, loadTrapPlacementTable, placementFor, triggerOf, forcedReportOf, startCombat: startCombatFor4184,
      afterDelete: chainCleanups(clearForcedDecisionsOnScene, removeFixtureItemsOnScene, removeScratchClassActorsOnScene), // #4188: a deleted scratch scene drops its forced reaction decisions; #4191: and its fixture item copies
      // #4188: { forceReactionDecision, clearForcedDecisions, forcedDecisions } force a decision-row reaction (Icy Protection) on a scratch combat, no agent service; #4191: { grantFixtureItem } copies a pack feat, action or spell onto a scratch actor
      extraApi: { ...createForcedDecisionApi(), ...createFixtureItemApi(), ...createHeuristicTurnApi({ play: playHeuristicTurn }), ...createRunCandidateApi({ getPending: (c) => getPendingAgentTurn(c), apply: applyAgentDecision, burstCenters: BURST_CENTERS.burstCenters, setCenter: setBurstCenter, clearCenter: clearBurstCenter, registry: playerReactionRegistry, answer: answerPlayerReactionPrompt }), ...createScratchTurnApi({ handlers: SCRATCH_TURN_HANDLERS, entry: { run: runAuraEntryChecks, core: AURA_ENTER_CORE, positionOf: tokenPositionOf, combatantForTokenId: troopCombatantForTokenId } }), ...createDisableHazardApi({ attempt: attemptTrapDisableForScene }), ...createScratchKineticistApi(), ...createScratchMagusApi(), ...createScratchGunslingerApi(), ...createForcedRouteApi(FORCED_ROUTE_DEPS), ...createTerrainArtApi({ explain: explainSceneTerrainArt, getScene: (id) => game.scenes?.get(id), isGM: () => game.user?.isGM === true }) }, // #4373: { explainTerrainArt } read-only terrain-art dry run; #4459: { forceRoute, clearForcedRoute }; #4420: { buildScratchKineticist, placeScratchFire }; #4473: { buildScratchMagus }; #4474: { buildScratchGunslinger, setScratchFirearmLoaded }; // #4284: { playHeuristicTurn } plays the no-AI-service fallback turn on a held scratch combat
    }),
    // #3458: TEST/VERIFICATION entry point: runs the production hazard turn once on a scratch combat held by holdAi (throws elsewhere).
    runHazardTurn: (combatId, opts) => runHazardTurn(combatId, opts),
    // #4192: TEST/VERIFICATION entry point, GM only: reads what a dancing AI creature did at the start of its held turn on a scratch combat (read-only by default; opts.includePending: true also builds the held pending turn, which WRITES the turn's vocabulary picks and NPC firearm models as flags on the scratch combat: ask the owner first). The scratch guard (held, zz, not real play), not this namespace, protects it.
    readHeldTurn: (combatId, combatantId, opts) => readHeldTurn(combatId, combatantId, opts, { getTurnState: getAgentTurnState, getPending: (combat) => getPendingAgentTurn(combat) }),
    applyAgentDecision: (
      combatId,
      combatantId,
      candidateId,
      rationale = null,
    ) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      const combat = game.combats.get(combatId);
      return combat
        ? applyAgentDecision(combat, combatantId, candidateId, rationale)
        : null;
    },
    postAgentLoopStatus: async () => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      const baseUrl = game.settings.get(MODULE_ID, "agentServiceUrl");
      let reachable = false;
      let models = null;
      if (baseUrl) {
        // #1656: ?recheck=1 so a fix shows without restarting the service.
        ({ reachable, models } = await fetchAgentHealth(baseUrl, { recheck: true }));
      }
      const key = !baseUrl
        ? "PF2EDC.Dungeon.Combat.AgentServiceStatusNotConfigured"
        : reachable
          ? "PF2EDC.Dungeon.Combat.AgentServiceStatusReachable"
          : "PF2EDC.Dungeon.Combat.AgentServiceStatusUnreachable";
      const lines = [game.i18n.localize(key)];
      const modelLines = formatModelStatusLines(models);
      if (modelLines.length) {
        lines.push(
          game.i18n.localize("PF2EDC.Dungeon.Combat.AgentModelStatusHeader"),
          ...modelLines,
        );
      }
      const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
      return ChatMessage.create({ content: lines.join("<br>"), whisper: gmIds });
    },
    // #785: the agent service's only way to tune per-room-kind time
    // costs -- never a direct game.settings.set (the foundry-rest relay's
    // own script filter refuses that literal text).
    setRoomKindTimeCost: (kind, minutes) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      if (!isValidRoomKindTimeCostUpdate(kind, minutes)) {
        return ui.notifications.warn(
          `${MODULE_ID} | Invalid room kind time cost: ${kind} = ${minutes}`,
        );
      }
      const current = game.settings.get(MODULE_ID, "roomKindTimeCosts");
      return game.settings.set(MODULE_ID, "roomKindTimeCosts", {
        ...current,
        [kind]: minutes,
      });
    },
    getRoomKindTimeCosts: () =>
      mergeRoomKindTimeCosts(game.settings.get(MODULE_ID, "roomKindTimeCosts")),
    getPendingTrapCustomization: (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return getPendingTrapCustomization(sceneId ?? canvas?.scene?.id);
    },
    applyTrapCustomization: (actorId, customization) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return applyTrapCustomization(actorId, customization);
    },
    getPendingSkillChallengeCustomization: (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return getPendingSkillChallengeCustomization(
        sceneId ?? canvas?.scene?.id,
      );
    },
    applySkillChallengeCustomization: (sceneId, roomId, customization) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return applySkillChallengeCustomization(
        sceneId ?? canvas?.scene?.id,
        roomId,
        customization,
      );
    },
    getPendingPuzzleCustomization: (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return getPendingPuzzleCustomization(sceneId ?? canvas?.scene?.id);
    },
    applyPuzzleCustomization: (sceneId, roomId, customization) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return applyPuzzleCustomization(
        sceneId ?? canvas?.scene?.id,
        roomId,
        customization,
      );
    },
    getPendingNarrativeCustomization: (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return getPendingNarrativeCustomization(sceneId ?? canvas?.scene?.id);
    },
    applyNarrativeCustomization: (sceneId, roomId, customization) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return applyNarrativeCustomization(
        sceneId ?? canvas?.scene?.id,
        roomId,
        customization,
      );
    },
    getPendingTreasureCustomization: (sceneId) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return getPendingTreasureCustomization(sceneId ?? canvas?.scene?.id);
    },
    applyTreasureCustomization: (sceneId, roomId, customization) => {
      if (!game.user.isGM)
        return ui.notifications.warn(
          game.i18n.localize("PF2EDC.Dungeon.GmOnlyWarning"),
        );
      return applyTreasureCustomization(
        sceneId ?? canvas?.scene?.id,
        roomId,
        customization,
      );
    },
    registerGenerator,
  };
  if (game.user.isGM) {
    try {
      await ensureWorldMacros();
    } catch (e) {
      console.error(`${MODULE_ID} | ensureWorldMacros failed`, e);
    }
  }
  console.log(
    `${MODULE_ID} | ready — api attached to game.modules.get('${MODULE_ID}').api`,
  );
});

Hooks.once("ready", registerDungeonActionSocket);
Hooks.once("ready", () => warnStaleRunEntriesLive()); // #4214
// #1980: the fire table also gates the Totum Font's reactions, which can fire before it has had a turn.
// #3492: the action tracker takes the module's own scripted (displace) moves for a player's movement undo and reverts the last logged action.
Hooks.once("ready", () => { const n = guardTrackerMoveHooks(Hooks); if (n) console.debug(`${MODULE_ID} | #3492: guarded ${n} tracker movement hook(s) against scripted moves`); });
// #1350: a timed NPC-ability condition also ends when the world clock passes its minute, with no turn change.
Hooks.once("ready", () => registerNpcConditionClockHooks(Hooks, { sweep: sweepExpiredNpcAbilityConditions, combats: () => game.combats, isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM }));
Hooks.once("ready", () => loadFireTable());
Hooks.once("ready", () => loadSpellNeverOffered()); // #3924: the reviewed spells an NPC caster is never offered
Hooks.once("ready", () => loadBattleFormSpells()); // #3958: the reviewed battle-form spells the AI casts on itself
Hooks.once("ready", () => loadShieldCantripPin()); // #4026: the pinned Shield cantrip the AI casts on itself
Hooks.once("ready", () => loadSoundPackMaps()); // #4172: a supported sound module's mapped sounds join the default pools (nothing is read at load)
Hooks.once("ready", () => loadWallTable()); // #1991: the AI Wall of Fire row
Hooks.once("ready", () => loadSaveOverridesTable()); // #1613: the reviewed save-ability outcomes the parser consults
Hooks.once("ready", () => loadHazardReactionTable().then(() => installHazardReactions())); // #2311: hazard reactions fired by a check, an attack or a room entry
Hooks.once("ready", () => loadImpulseSustainTable()); // #2490: the reviewed kineticist impulses whose own effect may be Sustained
Hooks.once("ready", () => loadRoutineTable()); // #2664: the reviewed hazard turn routines
Hooks.once("ready", () => loadSpellDegreeTable()); // #3685: the reviewed condition spells a hazard casts (the Wheel of Misery)
setHazardAfflictionCore(HAZARD_AFFLICTION_CORE.afflictions); // #3446: a hazard dart's affliction (Flesset Poison)
installHazardActionTrigger(); // #3446: Continuous Barrage's GM button for a player character's action
setHazardFloodAfflictionCore(HAZARD_AFFLICTION_CORE.afflictions); installHazardFloodExposure(); // #3606: the Perilous Flash Flood's filth fever button
Hooks.once("ready", () => safeRegister("installHazardChannelsButton", () => installHazardChannelsButton())); // #3757: the Lava Flume Tube card's "set the channels" button
Hooks.once("ready", () => safeRegister("installTroopFlankable", () => installTroopFlankable())); // #2938: a troop segment can be flanked (the NPC prepareBaseData sets it true; a later rule element still wins)

/** #2734: the "Firearm misfired" button on a Gunslinger's firearm Strike card. Every dep reads `game` lazily (nothing at load); the click runs on the active GM client, a player's click is relayed to it. */
const PLAYER_MISFIRE_DEPS = {
  getCombat: () => (game.combat && isModuleCombat(game.combat) ? game.combat : null),
  isGm: () => game.users?.activeGM?.isSelf === true,
  canUse: (actor) => game.user?.isGM === true || actor?.testUserPermission?.(game.user, "OWNER") === true,
  ownsActor: (actor, user) => user?.isGM === true || actor?.testUserPermission?.(user, "OWNER") === true,
  getMessage: (id) => game.messages?.get(id),
  getUser: (id) => game.users?.get(id),
  getReactionUsed,
  applyMisfire,
  relay: (msg) => game.socket.emit(`module.${MODULE_ID}`, msg),
  say: (content, { combatant } = {}) => ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML(content)}</p>`, speaker: ChatMessage.getSpeaker({ token: combatant?.token }) }),
};
safeRegister("installPlayerMisfireButton", () => installPlayerMisfireButton(Hooks, PLAYER_MISFIRE_DEPS)); // #2734
Hooks.once("ready", () => safeRegister("registerMisfireSocket", () => registerMisfireSocket(game.socket, PLAYER_MISFIRE_DEPS))); // #2734: the GM-side receiver
setForcedActionsCore({ stepToward, nearestOpponent, getTurnState: getAgentTurnState, setTurnState: setAgentTurnState, isActiveGm: isActiveGmClient, isModuleCombat, isPlayerTurn: (c) => isExcludedFromAutoPlay(c, partyActorIds()) || controlledTurnMode(c.combat, c) === "gm", whisper: whisperGMEscaped, markReactionUsed }); // #3450: the Dance of Death's dancing (a player character or a GM-driven creature gets a card, an AI creature Strides)
setDamageReactionsCore({ resolveAllyProtection, applyDamageWithProtection, bypass: { installed: isDamageWrapperInstalled, keysSeen: iwrKeysSeen, key: IWR_ARGS_KEY } }); // #4236: an enemy creature's ability damage offers the damage reactions (a call that reads nothing at load)
setQuestChangeHandler(handleQuestChanges); // #4270: quest rewards are paid once their changes are saved
setHazardSaveCore({ rollSave: ENDED_BY_CORE.rollSave, applyDegree: ENDED_BY_CORE.applyDegree, applyBasicSaveDamage, getImmunityUntil: getNpcAbilityImmunityUntil }); // #3251: a routine step's own save
setHazardReactionCore({ saveCore: getHazardSaveCore(), markReactionUsed }); // #3452: Lockdown Protocol runs the routine's eruption step through the same save core and spends the hazard's reaction
setHazardCastCore({ castAreaSpellAndApplySaves, spellDegreeCore: SPELL_DEGREE_CORE }); // #3449: the Wheel of Misery's burst and line, cast through a proxy caster; #3685: its condition spells (Sleep, Paralyze, Blindness, Enfeeble) are cast from their reviewed spell-degree rows
setHazardCombatStarter((scene, flagKey, flagValue, opts) => startCombatFor4184(scene, flagKey, flagValue, opts)); // #4308: a complex hazard that fires with no combat starts the party-plus-hazard combat (a call that reads nothing at load)
Hooks.once("ready", () => loadSkillReactionTable()); // #1893: the reviewed luck / reroll / boost reactions and their gate verdicts
Hooks.once("ready", () => loadStanceRequirementTable()); // #3124: every stance's own Requirements, checked when a player enters it
Hooks.once("ready", () => runArtMigration(game)); // #1992
Hooks.once("ready", announceAgentModels); // #1656
Hooks.once("ready", registerModuleActorSweep); // #1650
// #1556: give back fast healing a form suspended when the world was left mid-form (active GM only).
Hooks.once("ready", async () => {
  if (game.users?.activeGM?.isSelf !== true) return;
  const tokenActors = Array.from(game.scenes ?? []).flatMap((sc) => Array.from(sc.tokens ?? []).map((t) => t.actor)).filter((a) => a && !a.token?.actorLink);
  const everyActor = [...Array.from(game.actors ?? []), ...tokenActors];
  await restoreStaleSuspensions(everyActor);
  await sweepStaleSuspended(everyActor); // #1932: effects Death Gasp suspended when the world was left mid-breath
});
// #3237: an engorged Strangleroot made before the bleed-immunity rule existed gains it (active GM only; the sweep checks).
Hooks.once("ready", () => safeRegister("sweepEngorgedRules", async () => {
  try {
    const tokenActors = Array.from(game.scenes ?? []).flatMap((sc) => Array.from(sc.tokens ?? []).map((t) => t.actor)).filter((a) => a && !a.token?.actorLink);
    await sweepEngorgedRules([...Array.from(game.actors ?? []), ...tokenActors]);
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #3237: the Blood Engorged rule sweep failed:", err?.message ?? err);
  }
}));
Hooks.once("ready", registerCombatantWriteRelay);
Hooks.once("ready", registerTriggerRuneWiring); // #1611
// #1034: pre-roll AC-bonus reactions via a guarded Check.roll wrapper (GM client).
Hooks.once("ready", installCheckRollInterception);
/** #1612: the Unveil Secret reveal prompt's GM relay (every client; only the active GM answers). */
Hooks.once("ready", () => registerUnveilSecretSocket());
// #1030: Liberating Step reacts to a recorded grab/restrain of a champion's ally.
Hooks.once("ready", registerChampionGrabReactions);
Hooks.once("ready", registerCarryFallApplier); // #1868
// #1403: a mantis's leg grab triggers Deadly Mandibles (pull, then a mandibles Strike).
Hooks.once("ready", registerNpcGrabReactions);
// #963: player-flow reaction interception (kill switch: reactionInterception setting).
Hooks.once("init", registerReactionInterception);
Hooks.once("init", installActionRestriction);
Hooks.once("ready", registerRoomDescriptionSocket);
// #2642: the Stunning Blows / Triangle Shot GM relays need game.socket, which only exists at ready.
Hooks.once("ready", () => safeRegister("registerPhysicalDiceSocket", () => registerPhysicalDiceSocket())); // #2863
Hooks.once("ready", () => safeRegister("registerStatisticRollSocket", () => registerStatisticRollSocket())); // #2863: the player-side statistic roll relay
Hooks.once("ready", () => safeRegister("registerTerrainArt", () => registerTerrainArt())); // #4373: terrain Drawings follow terrain Regions
Hooks.once("ready", () => safeRegister("registerPhysicalDiceTracker", () => registerPhysicalDiceTracker())); // #2863: the GM's pending-roll line
Hooks.once("ready", () => safeRegister("registerFlurryOfBlowsSocket", () => registerFlurryOfBlowsSocket()));
Hooks.once("ready", () => safeRegister("registerTriangleShotSocket", () => registerTriangleShotSocket()));
Hooks.once("ready", () => safeRegister("registerDevotedGuardianSocket", () => registerDevotedGuardianSocket())); // #2586
Hooks.once("ready", () => safeRegister("registerBattleMedicineSocket", () => registerBattleMedicineSocket())); // #2588
Hooks.once("ready", () => safeRegister("registerNoCauseForAlarmSocket", () => registerNoCauseForAlarmSocket())); // #2589
Hooks.once("ready", () => safeRegister("registerMonsterHunterSocket", () => registerMonsterHunterSocket())); // #2593
// #1269: swallow toasts on the Agent seat during a GM-less run (every client installs; only the seat is gated).
Hooks.once("ready", () => {
  refreshAgentUserChoices();
  installToastGate();
});
// #988: which spells have an effect item (random-table outcomes need one).
Hooks.once("ready", loadSpellEffectIndex);
// #1105: the reviewed spell equivalents, the outcome grammar and the Charm/Sleep resolution (so Draxie Dust is offered).
Hooks.once("ready", () => loadSpellOutcomeSupport({ parse: (text) => parseDegreeBlock(text, { effects: true }) }));

/** #158: opens the Dungeon Crawl tracker if it isn't already rendered. */
function openDungeonTrackerIfNotOpen() {
  if (!foundry.applications.instances.get("pf2edc-dungeon-app"))
    new DungeonApp().render(true);
}

/** #868: updateWall can't see the previous door state, so remember it here
 * (consumed and deleted by the matching updateWall) to tell LOCKED->CLOSED
 * (unlock sound) from OPEN->CLOSED (open sound). */
const prevWallDs = new Map();
Hooks.on("preUpdateWall", (wall, changes) => {
  if (changes.ds !== undefined) prevWallDs.set(wall.id, wall.ds);
});

Hooks.on("updateWall", async (wall, changes, _options, userId) => {
  followLeaderOnDoorOpened(wall, changes);
  const prevDs = prevWallDs.get(wall.id);
  prevWallDs.delete(wall.id);
  handleDoorTrapUpdate(wall, changes, prevDs, userId); // #4140: a door-bound trap fires from the door opening (never rejects; active GM only)
  // #868: every connected client plays its own door sound reactively, from the
  // wall state Foundry's document sync already delivers to everyone -- no
  // longer dependent on a GM client running the state-mutation code below.
  if (changes.ds !== undefined) {
    const sound = doorSoundForWallTransition(changes.ds, {
      hasRevealFlag: !!wall.getFlag(MODULE_ID, "dungeonRevealDoorForSlot"),
      hasStubFlag: !!wall.getFlag(MODULE_ID, "dungeonStubDoorFor"),
      hasGateFlag: !!wall.getFlag(MODULE_ID, "dungeonDoorToRoomId"),
    }, prevDs);
    if (sound) playDoorSound(sound, { broadcast: false });
  }
  if (changes.ds !== CONST.WALL_DOOR_STATES.OPEN) return;
  const { autoOpenTracker } = await handleDungeonDoorOpened(
    wall.parent?.id,
    wall.id,
  );
  if (autoOpenTracker) openDungeonTrackerIfNotOpen();
});

/** #611/#623: a player targeting a room-feature prop token triggers its
 * room's treasure claim / puzzle or challenge reveal. Thin wrapper: the
 * decision is the pure routeTargetTokenEvent; a GM client runs the
 * authoritative runRoomFeatureAction itself, anyone else relays it.
 * `token` is the canvas Token placeable -- flags and scene come from its
 * document (`token.document`), with `token.*` fallbacks for a document. */
const propNoticeGuard = new Map(); // #4390
async function triggerRoomFeatureToken(user, token, targeted) {
  const doc = token?.document ?? token;
  const sceneId = doc?.parent?.id ?? token?.scene?.id;
  const click = {
    userId: user?.id,
    gameUserId: game.user?.id,
    targeted,
    flags: doc?.flags?.[MODULE_ID],
    sceneId,
  };
  const route = routeTargetTokenEvent({ ...click, state: sceneId ? getRunState(sceneId) : null });
  if (!route) {
    // #4390: the click found no route (no hosted run, a run this user cannot act in, a refused plan): say why, once, for a real click on a prop token.
    noticeForUnroutedPropClick({ click, tokenId: doc?.id, now: Date.now(), guard: propNoticeGuard, refuse: refusalNotice });
    return;
  }
  const isGM = game.user.isGM;
  const runState = getRunState(sceneId);
  try {
    await handleRoomFeatureClick(route, {
      isGM,
      relay: requestDungeonAction,
      refuse: refusalNotice, // #4378
      runAction: (r) =>
        runRoomFeatureAction(r, {
          getRunState,
          claimTreasureFor,
          revealRoomFeature,
          applyUsedArt: applyRoomFeatureUsedArtForScene,
          presentDescription: (a) =>
            presentRoomDescription({ ...a, interactorUserId: game.user.id }),
        }),
      onError: (err) =>
        console.error(`${MODULE_ID} | room-feature interaction failed`, err),
      getRunState,
      // #822: the GM/host may pick any party character; any other player
      // only the ones they own (the GM-side relay handler re-checks).
      characters: attemptableCharacters({
        userId: game.user.id,
        isGM,
        isHost: !!runState?.hostUserId && runState.hostUserId === game.user.id,
        partyMembers: game.actors?.party?.members ?? [],
      }).map(({ id, name }) => ({ id, name })),
      skillLabel,
      promptPuzzleStage,
      promptSkillChallenge,
      attemptPuzzleStageFor,
      attemptSkillChallengeFor,
      notify: (msg) => ui.notifications.warn(msg),
      localize: (key) => game.i18n.localize(key),
      roomDescription: (room) => roomPlayerDescription(room),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | room-feature check prompt failed`, err);
  }
}

Hooks.on("targetToken", (user, token, targeted) =>
  triggerRoomFeatureToken(user, token, targeted),
);

/** A plain left-click on a token only selects it, and Foundry never routes a
 * click on a token the player doesn't own to it -- listeners bound on the
 * token (or the stage) don't see it either. Door clicks work for every
 * player because Foundry's DoorControl is not a placeable: it is a
 * standalone display object on the controls layer with its own pointerdown
 * handler. Do the same for room-feature props: one invisible, clickable
 * control per prop token, positioned over it. Rebuilt wholesale whenever
 * the canvas is ready or a prop token is created, moved or deleted. */
let roomFeatureControls = [];

function clearRoomFeatureControls() {
  for (const c of roomFeatureControls) c.destroy?.({ children: true });
  roomFeatureControls = [];
}

/** #754: token ids with a disable prompt currently open (no double dialogs). */
const trapDisableInFlight = new Set();

/** #754: click on a detected trap token. Reads only token-document data --
 * non-GM clients can't read the hazard actor. */
async function triggerTrapDisableClick(doc) {
  if (trapDisableInFlight.has(doc.id)) return;
  trapDisableInFlight.add(doc.id);
  try {
    const sceneId = doc.parent?.id;
    if (!game.user.isGM && refusalNotice("attemptTrapDisable", { sceneId })) return; // #4378: say why, before any dialog
    // The whole party, like the tracker's other skill checks; the GM-side
    // handler re-checks that the requester may roll for the party.
    const characters = (game.actors?.party?.members ?? []).filter(
      (actor) => actor.type === "character",
    );
    if (!characters.length) {
      ui.notifications.warn(
        game.i18n.localize("PF2EDC.Dungeon.Trap.DisableNoCharacters"),
      );
      return;
    }
    const checks = doc.flags?.[MODULE_ID]?.trapDisableChecks;
    if (!Array.isArray(checks) || checks.length === 0) {
      ui.notifications.warn(
        game.i18n.localize("PF2EDC.Dungeon.Trap.CannotDisable"),
      );
      return;
    }
    const choice = await promptTrapDisable(checks, characters);
    if (!choice?.actorId || !choice?.skill) return;
    if (game.user.isGM) {
      await attemptTrapDisableForScene(sceneId, choice.actorId, choice.skill);
    } else {
      await requestDungeonAction("attemptTrapDisable", {
        sceneId,
        actorId: choice.actorId,
        skill: choice.skill,
      });
    }
  } finally {
    trapDisableInFlight.delete(doc.id);
  }
}

/** #95: a click on a stairs tile. The GM acts directly; anyone else relays
 * `useStairs` (authorized by WIDENED_ACTIONS + party ownership). */
async function triggerStairsClick(doc) {
  const sceneId = doc.parent?.id;
  const direction = doc.flags?.[MODULE_ID]?.dungeonStairs?.direction;
  if (!sceneId || !direction) return;
  if (game.user.isGM) {
    const r = await useStairs(sceneId, direction);
    if (r.status === "locked") {
      ui.notifications.warn(game.i18n.localize("PF2EDC.Dungeon.Stairs.Locked"));
    }
    return;
  }
  if (refusalNotice("useStairs", { sceneId })) return; // #4378
  await requestDungeonAction("useStairs", { sceneId, direction }, { timeoutMs: 60_000 });
}

function syncRoomFeatureControls() {
  clearRoomFeatureControls();
  const layer = canvas?.controls;
  const scene = canvas?.scene;
  if (!layer || !scene) return;
  const size = canvas.grid?.size ?? 100;
  for (const doc of scene.tokens) {
    const flags = doc.flags?.[MODULE_ID];
    const isFeature = !!flags?.roomFeatureKind;
    const isTrap = !!flags?.trapHazard && !doc.hidden && !flags?.trapSpent;
    if (!isFeature && !isTrap) continue;
    const control = new PIXI.Graphics();
    const w = (doc.width || 1) * size;
    const h = (doc.height || 1) * size;
    control.beginFill(0xffffff, 0.001);
    control.drawRect(0, 0, w, h);
    control.endFill();
    control.hitArea = new PIXI.Rectangle(0, 0, w, h);
    control.position.set(doc.x, doc.y);
    control.eventMode = "static";
    control.cursor = "pointer";
    control.on("pointerdown", (event) => {
      if (event?.button !== undefined && event.button !== 0) return;
      event.stopPropagation?.();
      if (!isFeature) {
        triggerTrapDisableClick(doc).catch((err) =>
          console.error(`${MODULE_ID} | trap disable click failed`, err),
        );
        return;
      }
      triggerRoomFeatureToken(game.user, { document: doc }, true).catch((err) =>
        console.error(`${MODULE_ID} | room-feature click failed`, err),
      );
    });
    layer.addChild(control);
    roomFeatureControls.push(control);
  }
  // #95: stairs tiles are clickable for every player, like the props above.
  for (const doc of scene.tiles ?? []) {
    if (!doc.flags?.[MODULE_ID]?.dungeonStairs) continue;
    const control = new PIXI.Graphics();
    const w = doc.width || size;
    const h = doc.height || size;
    control.beginFill(0xffffff, 0.001);
    control.drawRect(0, 0, w, h);
    control.endFill();
    control.hitArea = new PIXI.Rectangle(0, 0, w, h);
    control.position.set(doc.x, doc.y);
    control.eventMode = "static";
    control.cursor = "pointer";
    control.on("pointerdown", (event) => {
      if (event?.button !== undefined && event.button !== 0) return;
      event.stopPropagation?.();
      triggerStairsClick(doc).catch((err) =>
        console.error(`${MODULE_ID} | stairs click failed`, err),
      );
    });
    layer.addChild(control);
    roomFeatureControls.push(control);
  }
}

Hooks.on("canvasReady", syncRoomFeatureControls);
for (const hook of ["createTile", "deleteTile"]) {
  Hooks.on(hook, (doc) => {
    if (
      doc?.parent?.id === canvas?.scene?.id &&
      doc?.flags?.[MODULE_ID]?.dungeonStairs
    )
      syncRoomFeatureControls();
  });
}
Hooks.on("canvasTearDown", clearRoomFeatureControls);
for (const hook of ["createToken", "updateToken", "deleteToken"]) {
  Hooks.on(hook, (doc) => {
    // `doc` is the full document (updateToken's 2nd arg is only the changes),
    // so hidden / trapSpent changes on a trap token are covered by trapHazard.
    const f = doc?.flags?.[MODULE_ID];
    if (
      doc?.parent?.id === canvas?.scene?.id &&
      (f?.roomFeatureKind !== undefined || f?.trapHazard !== undefined)
    )
      syncRoomFeatureControls();
  });
}

/** #439: binds the "Turn back" button on the retreat chat card (posted by
 * dungeon-scene.mjs's announceRetreatIfAvailable). Disabled, not removed, for a
 * user who is neither a GM nor the run's host. */
Hooks.on("renderChatMessageHTML", (message, html) => {
  const action = retreatCardActionFor(message, {
    isGM: game.user.isGM,
    hostUserId: getRunState(message?.flags?.[MODULE_ID]?.retreatCard?.sceneId)
      ?.hostUserId,
    userId: game.user.id,
  });
  if (!action) return;
  const button = html.querySelector?.("button[data-pf2edc-retreat]");
  if (!button) return;
  button.disabled = !action.enabled;
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    try {
      await retreatFromCard(action.sceneId);
    } finally {
      // Re-enable so a refused press (e.g. active combat) can be retried; a
      // successful retreat makes a repeat press a refused no-op anyway.
      button.disabled = !action.enabled;
    }
  });
});

/** #931: binds the "Use <reaction>" / "No reaction" buttons on a
 * defensive-reaction GM-confirm card (dungeon-combat.mjs's
 * postReactionConfirmCard). GM only; disabled once answered. */
Hooks.on("renderChatMessageHTML", (message, html) => {
  const action = reactionConfirmActionFor(message, { isGM: game.user.isGM });
  if (!action) return;
  const buttons = Array.from(html.querySelectorAll?.("button[data-pf2edc-reaction]") ?? []);
  for (const button of buttons) {
    button.disabled = !action.enabled;
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      if (button.disabled) return;
      for (const b of buttons) b.disabled = true;
      try {
        await answerReactionConfirm(
          action.combatId,
          action.confirmId,
          button.dataset.pf2edcReaction === "accept",
          { cardMessage: message },
        );
      } catch (err) {
        console.error(`${MODULE_ID} | #931: answering the reaction card failed`, err);
        for (const b of buttons) b.disabled = false;
      }
    });
  }
});

/** #1188: Allow / Decline / Allow-for-the-combat buttons on a soul-ability
 * confirm card (dungeon-combat.mjs's requestSoulConfirm). GM only. */
Hooks.on("renderChatMessageHTML", (message, html) =>
  bindSoulConfirmCard(message, html, { isGM: game.user.isGM, answer: answerSoulConfirm }),
);

/** #1386: Use / Decline buttons on a player reaction prompt card. A player
 * client relays its click to the GM client holding the pending prompt. */
Hooks.on("renderChatMessageHTML", (message, html) =>
  bindReactionPromptCard(message, html, {
    userId: game.user.id,
    isGM: game.user.isGM,
    answerLocal: (promptId, choiceId) => answerPlayerReactionPrompt(promptId, choiceId, game.user),
    relay: ({ promptId, choiceId }) =>
      game.socket.emit(`module.${MODULE_ID}`, { type: "reaction-prompt-answer", promptId, choiceId, userId: game.user.id }),
  }),
);

/** #4376: a reaction prompt card shows its live countdown (true remaining time on a re-render) and starts the shared ticker. */
Hooks.on("renderChatMessageHTML", (message, html) => armReactionCountdown(message, html));

/** #950: the "action log" link on #925's per-turn AI card opens the AI
 * Action Log pre-filtered to that card's combatant. */
Hooks.on("renderChatMessageHTML", (message, html) => bindAiActionLogCardLink(message, html));

/** #109: keeps every non-host, non-GM client's DungeonApp in sync with a
 * GM-less run. */
let lastBroadcastSceneId = null;
function syncGmLessDungeonBroadcast({ openOnlyForNewRun = false } = {}) {
  const existing = foundry.applications.instances.get("pf2edc-dungeon-app");
  const hostedRun = findHostedRunForBroadcast();
  // #845: same room-kind rule as the GM-side door-open path. Both callers of
  // this function (dungeonRuns setting change, canvasReady) share it.
  // #852: a setting write for an ALREADY-hosted run (e.g. a marching-order
  // reorder) must not re-open a tracker the player closed; only a run that
  // newly appears on this client may.
  const isNewRun = hostedRun?.sceneId !== lastBroadcastSceneId;
  lastBroadcastSceneId = hostedRun?.sceneId ?? null;
  const decision = decideGmLessBroadcast(hostedRun, !!existing, {
    autoOpenAllowed:
      (!openOnlyForNewRun || isNewRun) &&
      broadcastAutoOpenAllowed(hostedRun, {
        getRunState,
        roomKindAllowsTrackerAutoOpen,
      }),
  });
  if (decision.action === "open") new DungeonApp().render(true);
  else if (decision.action === "render") existing.render();
  else if (decision.action === "close") existing.close();
}

function onDungeonRunsSettingChanged(setting) {
  if (setting.key !== `${MODULE_ID}.dungeonRuns`) return;
  syncGmLessDungeonBroadcast({ openOnlyForNewRun: true });
  // #852: an open marching-order window reflects a change made from another
  // client or an automatic follow-the-leader reconcile, GM-less or not.
  refreshMarchingOrderWindow(foundry.applications.instances);
}
// #903: refresh the tracker's time-of-day chip as the world clock moves.
registerPhaseChipHook(Hooks);
Hooks.on("updateSetting", onDungeonRunsSettingChanged);
Hooks.on("createSetting", onDungeonRunsSettingChanged);
Hooks.on("canvasReady", () => syncGmLessDungeonBroadcast());

/**
 * #14: a dungeon scene deleted outside the tracker's own Abandon flow (most
 * likely a GM deleting it directly via Foundry's Scene Directory) skips
 * teardownDungeonRun entirely, orphaning both its dungeonRuns settings entry
 * and any NPC/corpse actors its encounters spawned — Actors aren't embedded
 * in the Scene document, so Foundry's own delete cascade can't clean those
 * up for us. The normal Abandon flow (abandonDungeonRun) already prunes the
 * settings entry via abandonRun *before* calling teardownDungeonRun's own
 * scene.delete(), so by the time this hook fires for that path,
 * getRunState is already null and this is a no-op — it only ever does real
 * work for a scene deleted through some other path. Gated on isGM since
 * Actor.deleteDocuments is a GM-only operation; every connected client sees
 * this hook, but only the GM(s) among them can act on it.
 */
Hooks.on("deleteScene", (scene) => cleanupDeletedDungeonScene(scene));

/** Advances a dungeon room the instant its Combat auto-resolves. */
async function onCombatAutoResolved(result) {
  // #4194: only a combat of the run's current room advances it
  await resolveRoomIfCurrent(result, { getRunState, resolveCurrentRoom });
}

safeRegister("registerFatedDuelHooks", () => registerFatedDuelHooks(Hooks)); // #2175: before the updateActor handlers below, so a duel revert lands before the defeat
safeRegister("registerUntilHealedHooks", () => registerUntilHealedHooks(Hooks)); // #2367: Drained until healed ends on any HP rise (no socket, so top level like the duel pair)
safeRegister("registerIsolationHooks", () => registerIsolationHooks(Hooks)); // #2758: Isolating Lash's detection pairs end with the window or the target's defeat
safeRegister("registerNaturalInvisibilityHooks", () => registerNaturalInvisibilityHooks(Hooks)); // #2874: a poltergeist is Invisible in combat, Frighten reveals it, its next turn hides it again
safeRegister("registerDrainDecayHooks", () => registerDrainDecayHooks(Hooks)); // #2746: the Strangleroot's Drained decreases by 1 per hour (updateWorldTime, active GM only)
safeRegister("registerConditionExpiryHooks", () => registerConditionExpiryHooks(Hooks, { whisper: whisperGmContent })); // #2727: a timed NPC-ability condition outside a combat ends on the world clock (updateWorldTime and ready, active GM only)
safeRegister("registerAfflictionClock", () => registerAfflictionClock(Hooks, { afflictionDeps: HAZARD_AFFLICTION_CORE.afflictions })); // #3562: hour- and day-scale afflictions advance out of combat (updateWorldTime, active GM only)
safeRegister("registerSuspendHooks", () => registerSuspendHooks(Hooks)); // #2766: Suspend Soul's HP and dying guards on every client (the revert and the expiry sweep are active GM only)
Hooks.once("ready", () => safeRegister("installSuspendHealingWrapper", () => installSuspendHealingWrapper({ whisper: whisperGmContent, rollSave: async (actor, dc) => { const r = await rollSkillAgainstDc(actor, "will", dc); return r ? { outcome: r.degree } : null; } }))); // #2766: a magical heal on a suspended creature rolls a new Will save
// #2763: the Death Grip / wasting curse endings and the rest save (pf2e.restForTheNight), active GM only; the halving wrapper runs on every client (a player's own Heal click).
const CURSE_REST_DEPS = { isActiveGm: isActiveGmClient, whisper: whisperGmContent, rollSave: async (actor, dc) => { const r = await rollSkillAgainstDc(actor, "fortitude", dc); return r ? { outcome: r.degree } : null; } }; // #2763, #3229
safeRegister("registerCurseHooks", () => registerCurseHooks(Hooks, CURSE_REST_DEPS));
safeRegister("registerCurseRestHook", () => registerCurseRestHook(Hooks)); // #3229: a player's own Rest for the Night is relayed to the active GM (no socket touched here)
Hooks.once("ready", () => safeRegister("registerCurseRestSocket", () => registerCurseRestSocket(undefined, CURSE_REST_DEPS))); // #3229: the GM-side receiver
Hooks.once("ready", () => safeRegister("installCursedHealingWrapper", () => installCursedHealingWrapper({ whisper: whisperGmContent })));
Hooks.once("ready", async () => {
  await loadCursePassives();
  safeRegister("registerOpkherabGrab", () => registerOpkherabGrab({
    table: getCursePassives,
    isActiveGm: isActiveGmClient,
    isLiving: isLivingActor,
    rollSaveFor: async (victim, dc, { combat, grabber }) => { const outcome = await rollSaveWithReactions(combat, grabber, victim, "fortitude", dc); return outcome ? { outcome } : null; },
    conditionValue: (actor, slug) => troopConditionValue(actor, slug),
    applyCondition: (victim, slug, value, { combat, grabber }) => applyConditionWithReactions(combat, victim, { slug, value }, { source: grabber }),
    grantTempHp: writeLargerTempHp,
    post: (html) => ChatMessage.create({ content: html }),
  }));
});
safeRegister("registerAttachHooks", () => registerAttachHooks(Hooks)); // #2738: an attacher follows its host, the host's Escape card, the record ends with the combat (no socket)
safeRegister("registerSoundMimicryHooks", () => registerSoundMimicryHooks(Hooks, { isGm: isActiveGmClient })); // #3295: the caster's turn end, defeat or removal spends its Sound Mimicry record
/** #3294: the GM's correction buttons on the Sound Mimicry and Luring Cry cards. The collaborators come from the exports the combat core already shares (dungeon-combat.mjs is frozen, #2388). */
const SOUND_MIMICRY_CARD_DEPS = {
  isGm: () => game.user?.isGM === true,
  combatById: (id) => game.combats?.get?.(id) ?? null,
  notify: (text) => ui.notifications?.info?.(text),
  core: { degreeVsDc, applyDegree: ENDED_BY_CORE.applyDegree, createEffect: ENDED_BY_CORE.createEffect, setImmunity: setNpcAbilityImmunityUntil, worldTime: () => game.time?.worldTime ?? 0 },
};
safeRegister("setSoundMimicryHost", () => setSoundMimicryHost({ postCard: postMimicryCard, lastSaveRoll: (target) => lastSaveRollOf(game.messages?.contents, target?.actor, naturalD20) }));
Hooks.on("renderChatMessageHTML", (message, html) =>
  bindSoundMimicryCard(message, html, SOUND_MIMICRY_CARD_DEPS),
);
safeRegister("registerWillingHooks", () => registerWillingHooks(Hooks, { isModuleCombat, isActiveGm: isActiveGmClient })); // #3244: GM-only Willing HUD toggle; the flag is cleared at combat end
// #3512: the other segments of a troop follow the segment that moved (AI hops, a player's or GM's drag); active GM only, in this module's combat only.
Hooks.once("ready", () => safeRegister("registerTroopMovementHooks", () => registerTroopMovementHooks(Hooks, { isActiveGm: isActiveGmClient, isModuleCombat })));
safeRegister("registerHpTierHooks", () => registerHpTierHooks(Hooks)); // #2730: Shadow's Displeasure tiers follow the HP value (no socket)
safeRegister("registerWhileGrabbedHooks", () => registerWhileGrabbedHooks(Hooks)); // #2371: whileGrabbed effects (Smothering Grasp, held-breath air) end when the last Grabbed or Restrained goes
// #1156: remember the HP before an update (for the ostovite chariot detector).
Hooks.on("preUpdateActor", (actor, changes, options) => handleOstoviteActorPreUpdate(actor, changes, options));
// #1105: Sleep ends when the sleeper takes damage (HP baseline here, the drop in updateActor).
Hooks.on("preUpdateActor", (actor, changes) => rememberHpBeforeSleepUpdate(actor, changes));
// #1688 / #2773: Feed on Blood's Drained ends on healing through the shared until-healed pair (registerUntilHealedHooks).
// #2231: a troop's healing is held at the threshold it dropped to; the cap is recorded when HP falls into a lower tier.
Hooks.on("preUpdateActor", handleTroopPreUpdate);
// #1247: GM-only "Rebuild bone chariot" action in the Token HUD.
Hooks.on("renderTokenHUD", (app, element) => handleChariotRebuildHud(app, element));
Hooks.on("renderTokenHUD", (app, element) => handleWarshardHud(app, element)); // #1858
// #1421: GM-only "Cut free" action on a dead swallower that still holds a creature.
Hooks.on("renderTokenHUD", (app, element) => handleSwallowCorpseHud(app, element));
Hooks.on("renderTokenHUD", (app, element) => handleAiControlHud(app, element, { autoPlay: autoPlayCombatantTurnIfDue })); // #2321
Hooks.on("renderTokenHUD", (app, element) => handleRegurgitateHud(app, element)); // #2354: GM-only, Nalfeshnee Claim Wealth
Hooks.on("renderTokenHUD", (app, element) => handlePartDisableHud(app, element)); // #3689: GM-only, mark a hazard part disabled
Hooks.on("renderTokenHUD", (app, element) => handleUnitedCompanionHud(app, element)); // #3985: GM-only, pair/unpair the united companion
safeRegister("registerUnitedCompanionHooks", () => registerUnitedCompanionHooks(Hooks)); // #3985: auto-pair at combat start, clean up on token delete
Hooks.on("updateActor", trackHookChain(async (actor, changes, options) => { // #4370: tracked, so a blast settles the kills' chains before the combat can end
  // #1156: a destroyed bone chariot lands its transition before the defeat.
  await handleOstoviteActorUpdate(actor, changes, options);
  await autoDefeatZeroHpNpcs(actor, changes);
  // #1422: a Crumble creature damaged by a hostile source atop rock or earth.
  await handleCrumbleActorUpdate(actor, changes, options);
  // #1421: a single piercing or slashing hit at a swallower's Rupture value frees what it swallowed.
  await handleSwallowRuptureActorUpdate(actor, changes, options);
  // #1763: a creature restored to maximum HP closes Surgical Rend's wound.
  await handleSurgicalWoundActorUpdate(actor, changes);
  // #1402: a creature with a reactorDamaged reaction (Retaliating Strike, Vengeful Throw) that took damage.
  await handleReactorDamagedActorUpdate(actor, changes, options);
  // #1105: a sleeper that took damage wakes (active GM; errors are contained inside).
  await handleSleepActorUpdate(actor, changes, options, { announce: (html) => ChatMessage.create({ content: html }) });
  // #1065: a party character raised above 0 HP is alive again; its corpse
  // record goes (a dead one is written by autoDefeatZeroHpNpcs above).
  if (typeof changes?.system?.attributes?.hp?.value === "number" && changes.system.attributes.hp.value > 0) {
    await onPcReviveSignal(actor);
  }
  onCombatAutoResolved(await maybeResolveCombatForActor(actor));
  // #853: this hook fires on every connected client; only the active GM
  // subtracts, so the carry-over is written once, not once per client.
  if (game.users?.activeGM?.isSelf) await subtractXpOnLevelUp(actor, changes);
}));
// #2231: a troop at 0 HP disperses (a GM note; no condition).
Hooks.on("updateActor", handleTroopUpdate);
Hooks.on("updateActor", handleDamageTakenUpdate); // #2833: the per-combat "has taken damage" record (Fanatical Frenzy); active GM only, inside
Hooks.on("updateActor", (actor, changes) => handleHazardHpChange(actor, changes)); // #2311: a hit that leaves the shelf standing
Hooks.on("updateActor", (actor, changes) => handleHazardDestroyed(actor, changes)); // #3450: a destroyed orchestra releases its dancers
/** #1065: the core `dead` status effect appearing on / leaving a party
 * character (pf2e 8.5 marks death with it) writes / clears its corpse record. */
Hooks.on("createActiveEffect", (effect) => {
  if (effect?.statuses?.has?.("dead")) return onPcDeadSignal(effect.parent);
});
Hooks.on("deleteActiveEffect", (effect) => {
  if (effect?.statuses?.has?.("dead")) return onPcReviveSignal(effect.parent);
});
/** #1065: a party character combatant marked (un)defeated. */
Hooks.on("updateCombatant", (combatant, changes) => {
  if (changes?.defeated === true) return onPcDeadSignal(combatant.actor, { assumeDead: true });
  if (changes?.defeated === false) return onPcReviveSignal(combatant.actor);
});
Hooks.on("createItem", trackHookChain(async (item) => { // #4370
  // #1931: falling Unconscious ends a form that says so (Fold Form); a failure here never blocks the rest.
  Promise.resolve(handleFormConditionCreated(item)).catch((err) => console.warn(`${MODULE_ID} | #1931: ending a form on Unconscious failed:`, err?.message ?? err));
  onCombatAutoResolved(await maybeResolveCombatForCondition(item));
}));
/** #960: Slough Skin negation of a harmful condition the system applied. */
Hooks.on("createItem", handleConditionCreatedForReactions);
/** #2235: a sound when a condition is first applied (active GM client, token on the viewed scene). */
// Wrapped: the hook's second argument is the create options, not the handler's test deps.
Hooks.on("createItem", (item) => handleConditionCreatedSound(item));
Hooks.on("updateCombatant", trackHookChain(async (combatant, changes) => // #4370
  onCombatAutoResolved(
    await maybeResolveCombatForCombatant(combatant, changes),
  ),
));

/** #1254: a player client cannot write a Combatant; relay the tracker's two
 * queue flags through the GM. MUST stay registered before the #1212 hook below:
 * returning false cancels the update so the guard never sees a relayed write. */
Hooks.on("preUpdateCombatant", (c, ch, o, uid) => onPreUpdateCombatantRelay(c, ch, o, uid));

/** #1212: pf2e-auto-action-tracker writes combatants with
 * `{ diff: false, recursive: false }`, which replaces the whole `flags`
 * object and wiped `agentControlled` (stalling AI turns). Keep the other
 * flag namespaces on such updates. Runs on the client that makes the update. */
Hooks.on("preUpdateCombatant", (combatant, changes, options) => {
  try {
    const restored = preserveCombatantFlagNamespaces(
      combatant?._source?.flags ?? combatant?.flags,
      changes,
      options,
    );
    if (restored.length)
      console.debug(`pf2e-dungeon-crawl | #1212: kept combatant flag namespaces across a non-recursive update: ${restored.join(", ")}`);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1212: flag guard failed:", err.message);
  }
});

/** #1386: a defeated or removed reactor's pending prompt resolves as a decline. */
Hooks.on("updateCombatant", (combatant, changes) => {
  if (changes?.defeated === true) cancelPlayerReactionPromptsForReactor(combatant.parent?.id ?? combatant.combat?.id, combatant.id);
});
Hooks.on("deleteCombatant", (combatant) =>
  cancelPlayerReactionPromptsForReactor(combatant.parent?.id ?? combatant.combat?.id, combatant.id, "reactor-removed"),
);

/** #946: an agent-created mark ends when its creature is defeated or
 * leaves the combat (fled, removed). */
Hooks.on("updateCombatant", (combatant, changes) =>
  endMarksOnCombatantGone(combatant, changes ?? {}).catch((err) =>
    console.error("pf2e-dungeon-crawl | #946: mark cleanup failed:", err.message),
  ),
);
Hooks.on("deleteCombatant", (combatant) =>
  endMarksOnCombatantGone(combatant).catch((err) =>
    console.error("pf2e-dungeon-crawl | #946: mark cleanup failed:", err.message),
  ),
);

/** #2805: a grab ends when the grabber can no longer hold it: defeated, deleted from the combat, or gaining Unconscious (each caught: a failure never blocks the other hooks). */
Hooks.on("createItem", (item) => handleGrabberUnconscious(item).catch((err) => console.error("pf2e-dungeon-crawl | #2805: grabber Unconscious release failed:", err.message)));
Hooks.on("deleteCombatant", (combatant) => handleGrabberLeftCombat(combatant).catch((err) => console.error("pf2e-dungeon-crawl | #2805: grabber left-combat release failed:", err.message)));
Hooks.on("updateCombatant", (combatant, changes) => handleGrabberDefeated(combatant, changes ?? {}).catch((err) => console.error("pf2e-dungeon-crawl | #2805: grabber defeated release failed:", err.message)));

/** ITEM-8: plays a non-player combatant's turn automatically. #911: first
 * removes any maneuver-rider condition (Fleeing, Sly Disarm's Off-Guard)
 * whose duration ran out with this turn/round change, so it is gone before
 * the next turn plays; #915 does the same for NPC-ability conditions. */
// #3082: clearing a scene's holdAi flag restarts the held AI turn through the calls the turn start makes (not awaited, like there).
const restartAgentTurn = (combat, combatant) => {
  noteAgentPhase(combat, combatant.id, "setup");
  armAgentTimeout(combat, combatant);
  runAgentDecisionLoop(combat, combatant);
};
Hooks.on("updateScene", (scene, changes) => {
  handleHoldCleared(scene, changes, { resume: restartAgentTurn }).catch((err) => console.error("pf2e-dungeon-crawl | #3082: holdAi resume failed:", err?.message));
});

Hooks.on("updateCombat", async (combat, changes) => {
  if (changes.turn === undefined && changes.round === undefined) return;
  // #983: a summon sweep's own deletions shift the turn index; they must not
  // start a second turn for the current combatant.
  if (isSummonRemovalRunning()) return;
  // #4370: a delayed blast detonates inside this turn change, which pf2e itself finishes detached (its own turn-start and turn-end writes); the watcher starts HERE, before the first await, because
  // its hooks fire a few awaits later. Only a combat with a pending blast watches, so no other turn change ever waits.
  const pf2eTurn = hasPendingBlasts(combat) ? watchPf2eTurnEvents(combat) : null;
  await sweepExpiredManeuverRiders(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #911: maneuver rider sweep failed:", err.message),
  );
  await sweepExpiredNpcAbilityConditions(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #915: npc-ability condition sweep failed:", err.message),
  );
  // #1743: a timed self-state PF2e's own expiry missed settles a round late.
  await sweepExpiredTimedSelfStates(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1743: timed self-state sweep failed:", err?.message),
  );
  // #1102: sustained save effects lapse when their source does not Sustain.
  await sweepSustainedEffects(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1102: sustained-effect sweep failed:", err.message),
  );
  // #2346: a spell in play lapses when its AI controller does not Sustain it (or is gone).
  await sweepSpellsInPlay(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #2346: spells-in-play sweep failed:", err?.message),
  );
  // #920: Antagonize floors end after a full round without sensing the
  // antagonizer (sampled here, at turn changes) or once Frightened is gone.
  await sweepAntagonizeFloors(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #920: Antagonize sweep failed:", err.message),
  );
  // #2591: Remorseless Lash floors end at the start of the Lash user's next turn.
  await sweepLashFloors(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #2591: Remorseless Lash sweep failed:", err.message),
  );
  // #959: a pending Self-Destruct detonates at the start of what would have
  // been its creature's next turn; the fight may be decided by it.
  if (await detonateDuePendingBlasts(combat).catch((err) => {
    console.error("pf2e-dungeon-crawl | #959: Self-Destruct detonation failed:", err.message);
    return true; // #4370: the combat was held during the detonation; the re-check below must still run
  })) {
    // #4370: only a blast that decides the fight waits: pf2e's own turn-change writes must be issued before the combat ends and its tokens go.
    const sides = combatSideStatus(combat);
    if (sides.hostilesDefeated || sides.partyDefeated) await pf2eTurn?.settled();
    const resolved = await maybeResolveCombat(combat);
    onCombatAutoResolved(resolved);
    // #4370: the blast decided the fight: the combat is over (deleted), so none of the turn-start steps below may write to it.
    if (resolved || !game.combats?.has?.(combat.id)) return;
  }
  pf2eTurn?.dispose(); // #4370: nothing detonated (or the fight goes on): the listeners go
  // #1019: a creature Reawaken! returned to life gets its Dying 1 now.
  await applyDuePendingReawakens(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1019: Reawaken! turn start failed:", err.message),
  );
  // #1102: a compelled creature's range check / reminder before its turn is played.
  await runSustainedTurnStart(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1102: sustained turn start failed:", err.message),
  );
  // #987: a wasted-action outcome is applied before the AI's turn is played.
  await runSaveOutcomeTurnStart(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #987: save-outcome turn start failed:", err.message),
  );
  // #1038: an Impaling Charge grab ends at the start of its grabber's turn.
  await expireImpalingGrabs(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1038: grab expiry failed:", err.message),
  );
  // #983: expired/orphaned summons (and, at a round start, slain ones) leave
  // before the next turn is played.
  await sweepSummonLifetimes(combat, changes.round !== undefined);
  // #979: a creature starting its turn inside an Erosion Aura takes its damage.
  await applyErosionAuraTurnStart(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #979: Erosion Aura failed:", err.message),
  );
  // #2229: the Giant Ant Army's Overwhelm: a pinned creature is stung at the start of its turn; the pin ends at the army's next turn.
  await applyOverwhelmTurnStart(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #2229: Overwhelm turn start failed:", err.message),
  );
  // #2230: the army whose turn just ended loses its Mandible Frenzy failures record (#2229 reads it only on that turn).
  await clearMandibleFrenzyOnTurnEnd(combat, changes);
  // #2145: the creature whose turn just ended attempts the saves of the auras it ended it in (before #1344 advances lastTurnCombatantId).
  await runAuraOwnSaves(combat, changes);
  // #2545: the Bioluminescent Maelstrom's end-of-turn re-save and turn-start pull.
  await runAuraEnterTurnEvents(combat, changes, AURA_ENTER_CORE);
  // #1344: proximity reactions (previous combatant's end of turn, current
  // combatant's start of turn) resolve before the next AI turn plays.
  await runProximityTurnReactions(combat, changes);
  // #1688: held-creature HP snapshot for the turn that ended, log rollover for the turn that starts.
  await runCreatureEventsTurnChange(combat, changes);
  // #1855: an imprisoned creature's turn is skipped with its end-of-turn Will
  // save run for it; advancing the turn fires the next updateCombat, which plays on.
  if (await runImprisonedTurnStart(combat).catch((err) => {
    console.error("pf2e-dungeon-crawl | #1855: imprisoned turn start failed:", err?.message);
    return false;
  })) return;
  await startTurnDancing(combat); // #3450: a dancing creature spends its counted actions (Strides) first, or its card goes to the GM; before the plan is built
  // #2166: a free feat whose Trigger is "Your turn begins" (Imperious Aura, Effortless Impulse) is spent before the plan is built.
  await emitTurnStart(combat);
  autoPlayCombatantTurnIfDue(combat);
});

/** #983: a summoner flagged defeated takes its summons with it, same turn. */
// #1443: a late joiner carrying an allied force's forceId flag becomes friendly.
Hooks.on("createCombatant", (combatant) => handleCombatantCreatedForAlliedForce(combatant));
Hooks.on("updateCombatant", (combatant, changes) => dismissSummonsOfDefeatedSummoner(combatant, changes ?? {}));
/** #1421: a defeated or removed swallower frees what it swallowed; a deleted token too. */
Hooks.on("updateCombatant", (combatant, changes) => handleSwallowCombatantGone(combatant, changes ?? {}));
Hooks.on("deleteCombatant", (combatant) => handleSwallowCombatantGone(combatant, {}, { deleted: true }));
/** #1979: a defeated creature vomits up what Claim Wealth stole, as a loot token on its square. */
Hooks.on("updateCombatant", (combatant, changes) => handleStolenItemsOnDefeat(combatant, changes ?? {}));
/** #4270: defeating a side quest's named foe completes the goal. */
Hooks.on("updateCombatant", (combatant, changes) => handleQuestFoeDefeated(combatant, changes ?? {}));
Hooks.on("deleteToken", (tokenDoc) => handleSwallowerTokenDeleted(tokenDoc));

/** #1327: auto-start / Start now / stale-flag cleanup for player-rolled initiative. */
registerPlayerInitiativeHooks(Hooks);

/** #984: prose-ability zones follow, expire with, and are cleaned up after
 * their source (prose-zones.mjs; active GM only, handled inside). */
registerProseZoneHooks(Hooks);
registerHazardBuffHooks(Hooks); // #1966: Catchy Slogan's hazard buffs end on their own world-time clock
registerMundaneItemHooks(Hooks); // #2334: an item Arcane Consumption made mundane gets its magical trait back
registerLightOfAvariceHooks(Hooks); // #2353: the conditions of a glowing item, and the glow's three clocks
registerTechnologyControlHooks(Hooks); // #2340: Technology Control's pick ends on its own clock
{
  // #1762: zone creature effects. The deps keep prose-zones.mjs free of combat code; each effect is
  // flagged with its region id (never agentSelfEffect) and found again by that flag.
  const regionIdOf = (item) => item?.getFlag?.(MODULE_ID, "zoneEffect")?.regionId ?? item?.flags?.[MODULE_ID]?.zoneEffect?.regionId;
  const zoneEffectDeps = {
    isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM,
    fromUuid: (uuid) => fromUuid(uuid),
    createEffectOn: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    holdsEffect: (actor, regionId) => actor.items.some((i) => regionIdOf(i) === regionId),
    removeEffectFrom: async (actor, regionId) => {
      const ids = actor.items.filter((i) => regionIdOf(i) === regionId).map((i) => i.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    },
    dispositionOf: (tokenId, scene) => sideTokenDisposition(game.combat, tokenId, scene?.tokens?.get?.(tokenId)?.disposition ?? 0), // #3289
  };
  configureZoneEffects(zoneEffectDeps);
  setZoneEffectHandler((args) => onZoneEffectEvent(args, zoneEffectDeps));
}
registerAreaMoveHooks(Hooks); // #1104: Solidify Mist endings
// #1078: a deployed halo is recalled on defeat, token deletion and combat end; a dangling flag is swept at turn start.
registerAuraSourceHooks(Hooks);

/** #950: an open AI Action Log window follows the viewed combat's agentLog
 * (every client -- the flag replicates), a combat starting/ending, and a
 * scene change (the viewed combat is per scene). */
Hooks.on("updateCombat", (combat, changes) => {
  if (shouldRefreshAiActionLog(changes)) refreshAiActionLogViews(foundry.applications.instances);
});
// #4281: the managed ambient playlist (a looping bed per run, a combat layer); the active GM client only, nothing read at load. After the main updateCombat handler above.
safeRegister("registerAmbientHooks", () => registerAmbientHooks(Hooks, { isActiveGm: isActiveGmClient, isModuleCombat, isScratchScene, isRealPlayScene }));
Hooks.once("ready", () => safeRegister("forcedDecisionsCleanup", () => Hooks.on("deleteCombat", (combat) => { try { clearForcedDecisions(combat?.id); } catch { /* a cleanup never breaks the other deleteCombat hooks */ } }))); // #4188: a deleted combat drops its forced reaction decisions
// #4380: a flagged zz scratch clone on a held zz scene is promptable for its reactions (the combat leaves cannot import the scratch modules, so they read this through player-reactions.mjs).
Hooks.once("ready", () => safeRegister("scratchPlayerResolver", () => setScratchPlayerResolver((reactor) => (isScratchPlayerActor(reactor?.actor, reactor?.parent?.scene ?? reactor?.combat?.scene, { partyMemberIds: partyActorIds() }) ? [reactor.actor.id] : []))));
Hooks.once("ready", () => safeRegister("fixtureItemsCleanup", () => Hooks.on("deleteCombat", (combat) => { removeFixtureItems(combat?.id).catch(() => {}); }))); // #4191: a deleted combat removes its fixture item copies (removeFixtureItems never throws)
for (const hook of ["createCombat", "deleteCombat", "canvasReady"]) {
  Hooks.on(hook, () => refreshAiActionLogViews(foundry.applications.instances));
}
/** #1013: a finished combat's archive page (#953) shows up in History. */
Hooks.on("createJournalEntryPage", (page) => refreshAiActionLogHistory(page, foundry.applications.instances));
/** #1150: a new/removed run journal updates History's run select. */
Hooks.on("createJournalEntry", (entry) => refreshAiActionLogRuns(entry, foundry.applications.instances));
Hooks.on("deleteJournalEntry", (entry) => refreshAiActionLogRuns(entry, foundry.applications.instances));

/** #20: moves AI-controlled party actors' tokens toward the run's leader
 * as the party explores between fights. */
Hooks.on("updateToken", followLeaderIfDue);

/** #141: self-heals any token that lands off-grid after a position update,
 * on any scene this module manages — a separate concern from
 * `followLeaderIfDue` on the same hook, not gated to the leader/followers
 * or to outside-combat only. */
Hooks.on("updateToken", resnapDriftedTokens);
/** #753: detect/trigger a trap when a party token approaches or steps
 * onto its footprint. */
Hooks.on("updateToken", (tokenDoc, changes) => handleTrapTokenMove(tokenDoc, changes));
Hooks.on("updateToken", (tokenDoc, changes) => handleHazardRoomEntry(tokenDoc, changes)); // #2311: Spew Toxins (a creature enters the room)
Hooks.on("updateToken", (tokenDoc, changes) => handleHazardApproach(tokenDoc, changes)); // #3450: the Dance of Death's Prelude (a creature within 30 feet)
safeRegister("registerBlindheimLightHook", () => registerBlindheimLightHook(Hooks, BLINDHEIM_CORE)); // #2271: a creature enters the Blindheim's light
safeRegister("registerAuraEnterHooks", () => registerAuraEnterHooks(Hooks, AURA_ENTER_CORE)); // #2545: a creature enters the Bioluminescent Maelstrom
safeRegister("registerWallOfFireHooks", () => registerWallOfFireHooks(Hooks, WALL_OF_FIRE_CORE)); // #1991: a creature crosses a Wall of Fire

/** #1626: Hypnosis compels once its source actually moved -- remembered by
 * event on the sustaining record. preUpdateToken only captures the old cell. */
Hooks.on("preUpdateToken", (tokenDoc, changes) => rememberTokenPosition(tokenDoc, changes));
Hooks.on("updateToken", (tokenDoc, changes) => markSustainedSourceMoved(tokenDoc, changes));

/** #1069: a mounted rider's steed token follows it (and, in later hooks,
 * dismounts it); registered in mount.mjs. */
safeRegister("registerMountHooks", () => registerMountHooks(Hooks));
// #2127: Mist Escape ends at the world-clock limit or when the combat is deleted.
safeRegister("registerMistEscapeHooks", () => registerMistEscapeHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, combatsOf: () => Array.from(game.combats ?? []), deps: mistEscapeDeps }));
safeRegister("registerFascinatedDamageHooks", () => registerFascinatedDamageHooks(Hooks, { isActiveGM: isActiveGmClient, isModuleCombat, combatantAllies })); // #3297: Fascinated ends on damage from a creature (the updateActor pending-damager stamp, a PC Apply's damage-taken message origin)
// #2381: the ongoing effects' clock (repeat saves, decay, Vanth's dying rule): updateWorldTime, a turn change and a gained condition.
safeRegister("registerOngoingHooks", () => registerOngoingHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, deps: () => scheduleDeps(ONGOING_SCHEDULE_CORE) }));
// #2240: Arcane Shroud ends with the stance (its effect deleted, a turn boundary).
safeRegister("registerArcaneShroudHooks", () => registerArcaneShroudHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM }));
// #2225: the damage type Arcane Cascade carries (a spell cast, then the stance entered the same turn), read by Meteoric Spellstrike.
safeRegister("registerArcaneCascadeTypeHooks", () => registerArcaneCascadeTypeHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, activeCombat: () => game.combat, actorOf: (message) => game.actors?.get(message?.speaker?.actor) ?? null }));
// #2167: a hostile roll by a kineticist under Clear as Air ends or weakens the effect (by level).
safeRegister("registerClearAsAirHooks", () => registerClearAsAirHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, activeCombat: () => game.combat, actorOf: (message) => game.actors?.get(message?.speaker?.actor) ?? null }));
// #2170: Fresh Produce withers at its grower's next turn start (and at the combat's end); a player's own use of a piece is read from its use card.
safeRegister("registerFreshProduceHooks", () => registerFreshProduceHooks(Hooks, { isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, actorOf: (message) => game.actors?.get(message?.speaker?.actor) ?? null }));
/** #2011: a bonded guardian's hidden token follows its host and is freed when the host is deleted or defeated; registered in bond-lifecycle.mjs. */
safeRegister("registerBondHooks", () => registerBondHooks(Hooks));
safeRegister("registerTroopDefenceHooks", () => registerTroopDefenceHooks(Hooks)); // #2270: an infantry that becomes Deafened loses Commanding Shout
safeRegister("registerCloakHooks", () => registerCloakHooks(Hooks, { isActiveGm: isActiveGmClient })); // #3729: the Tide Giant's cloak of high tide is off when the combat ends
safeRegister("registerUnleashPsycheHooks", () => registerUnleashPsycheHooks(Hooks, { isActiveGm: isActiveGmClient })); // #2845: Tisbah loses Unleash Psyche when Unconscious
safeRegister("registerSpellRegionHooks", () => registerSpellRegionHooks(Hooks)); // #2115: an AI cast's fire or darkness Region ends with its duration or the combat
safeRegister("registerPleromaHooks", () => registerPleromaHooks(Hooks, PLEROMA_CORE)); // #2981: a Pleroma sphere ends with its minute, its range or the combat
safeRegister("registerJournalEncounterControl", () => registerJournalEncounterControl(Hooks)); // #1719

/** #769: client-side, write-nothing "Flanked" badge on flanked tokens in combat. */
safeRegister("registerFlankedIndicator", () => registerFlankedIndicator());
safeRegister("registerCoverIndicator", () => registerCoverIndicator()); // #1441
/** #1709: client-side, write-nothing always-visible overlay for pf2e Aura rule elements. */
safeRegister("registerAuraOverlay", () => registerAuraOverlay());
safeRegister("registerAirCounter", () => registerAirCounter());

/** #1117: AI mythic characters' calling-specific Mythic Point gains (mythic-points.mjs). */
safeRegister("registerMythicGainHooks", () => registerMythicGainHooks(Hooks, { recordEvent: recordMythicEvent }));

/** #951: an AI combatant's latest action under its Combat Tracker row
 * (click to expand) and in a tooltip over its hovered token -- every
 * client, read-only; the GM alone sees rationale and hidden actors. */
safeRegister("registerAiActionDetail", () => registerAiActionDetail());

/** #1109: Strategic Assessment reveals on a Devise-substituted Strike hit. */
safeRegister("registerStrategicAssessment", () => registerStrategicAssessment());

// #2231: a player's Demoralize aimed at a troop earns the GM a note (troops are immune to single-target non-damaging effects).
Hooks.on("createChatMessage", handleTroopDemoralizeMessage);

/** #202: reactive/triggered NPC abilities (ranged-Strike-triggered Reactive
 * Strike/Attack of Opportunity). */
Hooks.on("createChatMessage", handleRangedAttackForReactiveStrike);

/** #931: AC-bonus NPC reactions (Wing Deflection, Ghost Dodge, Swat
 * Projectile) against a human player's Strike -- after the roll resolves. */
Hooks.on("createChatMessage", handleAttackRollForReactions);

/** #960: save-triggered NPC reactions (Golden Luck, Cat's Luck, Free Mind,
 * ...) on a save the system rolled, e.g. a player's spell against a monster. */
Hooks.on("createChatMessage", handleSaveRollForReactions);
/** #2590: Panic the Dead -- a player's Heal cast whose undead target fails its Fortitude save is also Frightened 1 (Fleeing on a critical failure). The AI's casts are handled at its save seam. */
Hooks.on("createChatMessage", (message) => onPanicSaveMessage(message, isModuleRollingSave));

/** #961: attack-triggered counter-Strike NPC reactions (Tail Lash, Avenging
 * Bite, ...) against a human player's Strike. */
Hooks.on("createChatMessage", handleAttackRollForOtherReactions);
// #1403: actionInReach skill-check fallback for a player-client check the Check.roll wrapper never saw.
Hooks.on("createChatMessage", handleSkillCheckForReactions);
Hooks.on("createChatMessage", (message) => handleDoorTrapChat(message)); // #4140: a Pick a Lock card beside a locked door fires Poisoned Lock
Hooks.on("createChatMessage", handleHazardSkillCheck); // #2311: Steam Jet (a failed skill check in the field)
Hooks.on("createChatMessage", handleHazardAttack); // #2311: Toppling Shelves (an attack that does not destroy it)
// #1893: Savage and Tear Flesh strike a creature they hold that critically fails an Escape.
Hooks.on("createChatMessage", handleEscapeCritFail);
// #1893: the active GM commits a luck reroll (Halfling Luck, Fate's Threads) that shaped a check's one card.
Hooks.on("createChatMessage", commitSkillReroll);

/** #959: an adjacent creature's successful Disable a Device check cancels a
 * pending Self-Destruct. */
Hooks.on("createChatMessage", async (message) => onCombatAutoResolved(await handleSelfDestructCancelCheck(message)));

/** #1102: an attack on a creature fascinated/compelled by a sustained effect ends it for that creature. */
Hooks.on("createChatMessage", handleAttackEndsCompulsion);

/** #1083: an attack on another force makes that force hostile to the attacker. */
Hooks.on("createChatMessage", handleAttackForRetaliation);

/** #931: a human player's own token move provokes move-triggered NPC
 * reactions (Reactive Strike/AoO, Twisting Tail, Wing Rebuff). */
Hooks.on("moveToken", (tokenDoc, movement) => handleTokenMoveForReactions(tokenDoc, movement));

/** #47: auto-applies a human party member's manual Strike damage to its
 * roll's own already-correct target, instead of relying on PF2e's own
 * manual "Apply Damage" button (which resolves from live selection state). */
Hooks.on("createChatMessage", handleManualStrikeDamage);
// #2543: combat sounds for a player's own sheet rolls in a module combat, and the marker that keeps module-rolled messages from playing twice (active GM only).
safeRegister("registerHumanCombatSounds", () => registerHumanCombatSounds(Hooks, { isModuleCombat }));
// #1762: a module-made effect keeps the initiative its data carries (pf2e's _preCreate overwrites it from game.combat, null on a client viewing another scene).
safeRegister("registerEffectStartStamp", () => registerEffectStartStamp(Hooks));
// #2088: a persistent bleed tick next to Father Skinsaw gives him Bloodletting (active GM only).
Hooks.on("createChatMessage", handlePersistentBleedForBloodletting);
// #1763: a wounded creature (Surgical Rend) takes +1d6 precision from any Strike that hits it.
Hooks.on("createChatMessage", handleDamageRollForWound);

/** #1249: a critical-failure attack roll with Vool's wooden stake pick breaks
 * it (also for manual rolls; the module's own Strike seam shares the guard). */
Hooks.on("createChatMessage", handleManualStakePickBreak);

/** #1394: an Invisible Go Dark wisp's revealing attack roll (also manual
 * rolls; the module's own Strike seam shares the in-flight guard) makes it Hidden. */
Hooks.on("createChatMessage", handleManualGoDarkReveal);

/** #1394: the revealed wisp is unseen again once it moves cell or elevation,
 * when its Invisible ends (Go Dark toggled off arrives as an updateItem: the
 * Go Dark Invisible is in-memory only; a real invisible item as a deleteItem)
 * and at combat end. */
Hooks.on("updateToken", (tokenDoc, changes) => handleGoDarkRevealTokenMoved(tokenDoc, changes));
Hooks.on("updateItem", (item, changes) => handleGoDarkRevealGoDarkToggled(item, changes));
Hooks.on("deleteItem", (item) => handleGoDarkRevealInvisibleEnded(item));

/** #1686: a parry effect (Twin Parry, Aldori Parry) ends, or Twin Parry's swaps between the +1 and parry-trait
 * effects, when the creature's held weapons change. A change to `system.equipped` of a weapon or shield, or its
 * deletion (deleteItem fires after the item is gone, so the check sees what remains), rechecks the owner. Active
 * GM client only (this hook fires on every client); effect items are not weapons, so a swap cannot loop. */
const ownStateParryDeps = { isGm: () => !!globalThis.game?.users?.activeGM?.isSelf, recheck: (actor) => recheckOwnStateParry(actor) };
Hooks.on("updateItem", function ownStateParryUpdateItem(item, changes) {
  return handleParryItemChange(item, { changes }, ownStateParryDeps);
});
Hooks.on("deleteItem", function ownStateParryDeleteItem(item) {
  return handleParryItemChange(item, { deleted: true }, ownStateParryDeps);
});

/** #1249: a GM deleting the "broken" effect by hand makes the pick usable again. */
Hooks.on("deleteItem", handleStakePickEffectDeleted);

/** #1743: a timed self-state's effect ending (expired, removed) clears its flags and starts its recharge. */
Hooks.on("deleteItem", handleTimedSelfStateEffectDeleted);

/** #2242: a Maelstrom Flow effect running out destroys its improvised weapon (an effect removed by hand does not). */
Hooks.on("deleteItem", (item) => handleMaelstromFlowEffectDeleted(item));

/** #2587: the Mountain Stance effect appearing or going adds or removes its +2 companion (Reposition and forced movement); a player's card gets the requirement note. */
Hooks.on("createItem", (item) => handleMountainStanceEffectChange(item));
/** #2587: a stance a player enters ends the other stance, a repeat entry makes no second copy, Mountain Stance is refused in armor (the creating user's client acts). */
Hooks.on("createItem", (item, _options, userId) => handleStanceEffectCreated(item, userId));
/** #4015: Unified Stance entered gives its companion the Quickened effect (the creating user's client acts, as the stance guard does). */
Hooks.on("createItem", (item, _options, userId) => (userId === globalThis.game?.user?.id ? onUnifiedStanceEntered(item) : undefined));
Hooks.on("deleteItem", (item) => handleMountainStanceEffectChange(item));
/** #4015: Unified Stance ending takes its companion's Quickened effect back (the deleting user's client acts, as the stance guard does). */
Hooks.on("deleteItem", (item, _options, userId) => (userId === globalThis.game?.user?.id ? onUnifiedStanceEnded(item) : undefined));
/** #3129: a later change that violates an active stance's Requirements ends it with a whisper (the changing user's client acts, after a one-frame settle). */
Hooks.on("updateItem", (item, changes, _options, userId) => handleStanceItemHook("update", item, changes, userId));
Hooks.on("createItem", (item, _options, userId) => handleStanceItemHook("create", item, undefined, userId));
Hooks.on("deleteItem", (item, _options, userId) => handleStanceItemHook("delete", item, undefined, userId));
Hooks.on("updateActor", (actor, changes, _options, userId) => handleStanceActorHook(actor, changes, userId));
Hooks.on("createChatMessage", (message) => handleMountainStanceCard(message, {
  actorOf: (m) => game.actors?.get?.(m.speaker?.actor) ?? null,
  post: (html) => ChatMessage.create({ content: html, whisper: [...ChatMessage.getWhisperRecipients("GM").map((u) => u.id), game.user.id] }),
}));

/** #1668: a rage marker ending (expired, removed) ends the rage: its temp HP, Fatigued and cooldown. */
Hooks.on("deleteItem", handleRageEffectDeleted);

/** #1748: a Don Mask boon ending (expired, removed) leaves the creature Fatigued. */
Hooks.on("deleteItem", handleCastBoonDeleted);

/** #1700: a fire persistent-damage condition ending removes the Volcanic Purge Speed-penalty effect it went with. */
Hooks.on("deleteItem", handlePersistentFireEnded);

/** #1278: a player's Defensive Advance raises their shield and auto-Strikes
 * the targeted enemy when the first movement ends in melee reach. */
safeRegister("registerDefensiveAdvanceHooks", () => registerDefensiveAdvanceHooks());
safeRegister("registerDevotedGuardianHooks", () => registerDevotedGuardianHooks(Hooks, { isModuleCombat })); // #2586
safeRegister("registerTakeCoverHooks", () => registerTakeCoverHooks(Hooks)); // #3339: Take Cover ends on a move, an attack roll or Unconscious (active GM client only)
safeRegister("registerShieldWallHooks", () => registerShieldWallHooks(Hooks)); // #3983: createItem (an ally Raises a Shield) and the wall's re-check hooks, active GM client only
safeRegister("registerBarrierShieldHooks", () => registerBarrierShieldHooks(Hooks)); // #3984: createItem (the caster's Spell Effect: Shield) and deleteItem, active GM client only
safeRegister("registerBattleMedicineHooks", () => registerBattleMedicineHooks()); // #2588
safeRegister("registerNoCauseForAlarmHooks", () => registerNoCauseForAlarmHooks()); // #2589
safeRegister("registerMonsterHunterHooks", () => registerMonsterHunterHooks()); // #2593
safeRegister("registerMarshalStanceHooks", () => registerMarshalStanceHooks()); // #3326
safeRegister("registerIncomingAttackLifecycle", () => registerIncomingAttackLifecycle()); // #3599
safeRegister("registerInventiveOffensiveHooks", () => registerInventiveOffensiveHooks()); // #3360
safeRegister("registerFlurryOfBlowsHooks", () => registerFlurryOfBlowsHooks()); // #1718
safeRegister("registerTriangleShotHooks", () => registerTriangleShotHooks()); // #1754
safeRegister("registerViciousSwingHooks", () => registerViciousSwingHooks());

/** #616: remove the Stealth display conditions this module applied and the
 * detection flags when a combat ends (active GM only, so it runs once). */
Hooks.on("deleteCombat", async (combat) => {
  // #1386: close any pending player reaction prompt of this combat first
  // (whichever client holds it; a no-op elsewhere).
  cancelPlayerReactionPrompts(combat.id, "combat-ended");
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  // #1188: a soul-ability card still waiting for the GM expires with the fight.
  await expireSoulConfirmsForCombat(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1188: expiring soul-ability cards failed:", err?.message),
  );
  await clearDetection(combat);
  await clearAllForcedActions(combat).catch((err) => console.error("pf2e-dungeon-crawl | #3450: releasing the dancers at combat end failed:", err?.message)); // the Dance of Death's records end with the fight
  // #1083: restore names/rings of force-spawned tokens.
  await clearForceDecorations(combat);
  // #1743: round-counted timed self-states (Ectoplasmic Form, Death Gasp) end with the fight, flags cleared.
  await endTimedSelfStatesAtCombatEnd(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1743: ending timed self-states failed:", err?.message),
  );
  // #914: agent-created self-effects with an unlimited duration.
  await cleanupAgentSelfEffects(combat);
  // #1062: a held (not yet secured) brain does not outlive the fight.
  await clearBrainHeld(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1062: clearing held brains failed:", err.message),
  );
  // #1063: an infused (unreleased) corpse does not outlive the fight.
  await clearInfusedCorpses(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1063: clearing infused corpses failed:", err.message),
  );
  // #1394: a Go Dark reveal's Hidden goes before Go Dark itself is toggled off.
  await clearGoDarkRevealsAtCombatEnd(combat);
  // #984: prose-table toggles (Go Dark, Conjure Storm) still on.
  await endProseTogglesAtCombatEnd(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #984: ending prose toggles failed:", err.message),
  );
  // #1421: swallowed creatures leave their swallowers (conditions, air, off-guard).
  await endSwallowsAtCombatEnd(combat);
  // #1102: sustained save-effect records and Mark Target effects end with the fight.
  await clearSustainingForCombat(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #1102: clearing sustained records failed:", err?.message),
  );
  // #915: timed NPC-ability conditions that outlive the fight.
  await settleNpcAbilityConditionsAtCombatEnd(combat).catch((err) =>
    console.error("pf2e-dungeon-crawl | #915: npc-ability condition settle failed:", err.message),
  );
  // #920: Antagonize floors are keyed by this combat's combatants.
  await clearAntagonizeForCombat(combat);
  // #1296: a combat deleted by hand on an encounter scene still returns the party.
  try {
    await returnAfterHandDeletedCombat(combat);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1296: return after deleteCombat failed", err);
  }
});

/** #943: PF2e RAW decreases Frightened by 1 at the end of the frightened
 * creature's turn; the pf2e system doesn't (its condition end-of-turn
 * handling covers persistent damage only). `pf2e.endTurn` is fired from
 * Foundry's turn events, which run on the active GM's client; the gate is
 * kept anyway so a second client can never double-decrement. */
Hooks.on("pf2e.endTurn", (combatant, encounter) => {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  decayFrightenedAtEndOfTurn(combatant);
  // #1972: Cloud of Giggles -- creatures sharing the dragon's space save or giggle (form-giggles.mjs).
  runGigglesAtEndOfTurn(combatant, encounter ?? combatant?.combat);
  // #2316: a Desmohund aloft that did not Glide this turn falls (combat-glide.mjs).
  runGlideFallAtEndOfTurn(combatant, encounter ?? combatant?.combat);
  // #3256: any other airborne flyer that used no Fly action this round falls (flyer-fall.mjs).
  runFlyerFallAtEndOfTurn(combatant, encounter ?? combatant?.combat);
  // #3471: a rank-3 Marvelous Mount whose owner ends the turn on water with no solid ground sinks (mount-sink.mjs).
  sinkMountsAtEndOfTurn(encounter ?? combatant?.combat, combatant);
  // #3614: a rank-5 Marvelous Mount still airborne when its owner ends the turn falls (mount-fall.mjs).
  runMountFallAtEndOfTurn(combatant, encounter ?? combatant?.combat);
  // #987: air tracking and suffocation checks (save-outcome-hooks.mjs).
  runSaveOutcomeTurnEnd(combatant);
  // #2321: a party member returned to its player during its own turn is released now that the turn is over.
  onAiControlTurnEnd(combatant);
  // #2301: a corpselight that started its turn in wisp form checks flat DC 16 or loses 1 HP (corpselight-hooks.mjs).
  wispEndOfTurn(encounter ?? combatant?.combat, combatant, { applyDefeat: applyDefeatIfReducedToZero });
});

/** #2965: a spectral thrall's turn start/end, its new saves, and the controller or thrall falling or leaving (controlled-creature.mjs). */
safeRegister("registerControlledHooks", () => registerControlledHooks(Hooks, { isGm: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, deps: controlledCore }));

/** #1424: Magical / Rank fields on the ambient light sheet (stored as module flags). */
Hooks.on("renderAmbientLightConfig", (app, html) => {
  injectLightFlagFields(html?.[0] ?? html, app?.document ?? app?.object, (k) => game.i18n.localize(k));
});

/** #1096: the curse card's "Suppress curse (1 action)" button. */
Hooks.on("renderChatMessageHTML", (message, html) => bindCurseSuppressCard(message, html));
/** #2382: the GM's "Interact done (n of N)" card for a player held by an ended-by effect. */
Hooks.on("renderChatMessageHTML", (message, html) =>
  bindInteractCard(message, html, {
    isGm: () => game.user?.isGM === true,
    fromUuid: (uuid) => fromUuid(uuid),
    combatFor: (actor) => {
      const combat = game.combat ?? null;
      const holder = combat?.combatants?.find?.((c) => c.actorId === actor?.id) ?? null;
      return { combat, holder };
    },
    core: ENDED_BY_CORE,
    post: (content) => ChatMessage.create({ content }),
    notify: (m) => ui.notifications?.warn?.(m),
  }),
);
/** #1611: the Entangling Rune card's "Remove rune (Interact)" button. */
Hooks.on("renderChatMessageHTML", (message, html) => bindRuneCardButton(message, html));
/** #1097: the GM's "Dismiss effect" button on a lasting aura effect's card. */
Hooks.on("renderChatMessageHTML", (message, html) =>
  bindDismissCard(message, html, {
    isGM: () => game.user?.isGM === true,
    fromUuid: (uuid) => fromUuid(uuid),
    notify: (text) => ui.notifications?.info(text),
  }),
);
/** #1096: a counteract check against a cursed creature removes the curse. */
Hooks.on("createChatMessage", (message) => runCounteractCurseMessage(message));
/** #1096: Curse of Darkness's grayscale token filter follows the token flag. */
Hooks.on("refreshToken", (token) => refreshCurseTokenFilter(token));

/** #616: a sneaker's attack roll reveals it (active GM only, handled inside). */
Hooks.on("createChatMessage", handleStealthBreakMessage);
/** #1095: critical hits / critical save failures / spell casts cost air. */
Hooks.on("createChatMessage", runBreathMessage);
// #1105: Charm ends on its caster's hostile action; a counteract check ends Charm / Sleep.
Hooks.on("createChatMessage", runSpellOutcomeMessage);
Hooks.on("renderChatMessageHTML", bindSuffocationCardRender);
safeRegister("installAirActions", () => installAirActions());
safeRegister("registerCursePanelRefresh", () => registerCursePanelRefresh()); // #1209
safeRegister("installSubmergedRegions", () => installSubmergedRegions()); // #1201
safeRegister("registerCurseItemIcons", () => registerCurseItemIcons()); // #1208

/** #920: Antagonize -- a successful targeted Demoralize by an actor with the
 * feat floors the target's Frightened at 1 (the AI's own Demoralize records
 * it in the maneuver executor); the frightened creature's hostile action
 * against its antagonizer, or deleting its Frightened, ends the floor.
 * Active GM only, handled inside. */
Hooks.on("createChatMessage", handleDemoralizeForAntagonize);
Hooks.on("createChatMessage", handleAntagonizeHostileMessage);
/** #2591: Remorseless Lash -- a melee hit on a Frightened enemy by an actor with the feat holds its Frightened at 1 until the start of the Lash user's next turn. Active GM only, handled inside. */
Hooks.on("createChatMessage", (message) => onLashStrikeMessage(message));
/** #1176: a successful Repair clears a Tinker target's once-until-Repaired limit. */
Hooks.on("createChatMessage", (message) => handleRepairForTinker(message, { isActiveGm: game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false, fromUuid }));
/** #1663: a player's successful Escape frees them from a Flash Web (active GM only). */
Hooks.on("createChatMessage", (message) => onFlashWebEscapeMessage(message, { isActiveGm: () => game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false }));
/** #1671: an NPC's turn-start fast healing / regeneration card heals it once (active GM client only, NPCs only). */
const npcRegenerationDeps = () => ({
  isActiveGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
  localize: (key) => game.i18n.localize(key),
  heal: (actor, token, roll) => applyRegenerationHealing(actor, token, roll),
  note: (html) => ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }),
});
Hooks.on("createChatMessage", function npcRegenerationCard(message) {
  return onFastHealingCard(message, npcRegenerationDeps());
});
/** #1671: regeneration's deactivation mark advances with the creature's own turns (active GM client only):
 * `pending` (damaged) becomes `turn` when its next turn starts, and clears when that turn ends. */
const isActiveGmForRegeneration = () => !!globalThis.game?.users?.activeGM?.isSelf;
/** #2301: a corpselight records whether it starts its turn in wisp form (active GM client only). */
Hooks.on("pf2e.startTurn", function corpselightStartTurn(combatant) {
  if (!isActiveGmForRegeneration()) return null;
  return markWispTurnStart(combatant);
});
/** #3472: a creature that starts its turn on or near lava takes heat or the immersion damage (#3668, #3669) (active GM client only). */
Hooks.on("pf2e.startTurn", function lavaStartTurn(combatant) {
  if (!isActiveGmForRegeneration()) return null;
  return onLavaTurnStart(combatant, {
    settings: { heat: game.settings.get(MODULE_ID, LAVA_HEAT_SETTING), immersion: game.settings.get(MODULE_ID, LAVA_IMMERSION_SETTING), heatFeet: game.settings.get(MODULE_ID, LAVA_HEAT_FEET_SETTING) },
    rollFire: async (formula) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[fire]`);
      await roll.evaluate();
      return roll;
    },
    // outcome "failure" = full damage; fire immunity / resistance apply through applyDamage (no skipIWR, no bypass). Automatic, so no save.
    applyFire: (roll, target, attacker, opts) => applyBasicSaveDamage(roll, "failure", target, attacker ?? null, opts ?? {}), // area-option-from-caller: onLavaTurnStart passes areaDamageOptionsFor({ area: "emanation" }) for heat, none for immersion (#3668)
    post: (html) => ChatMessage.create({ content: html }),
  });
});
/** #3448: a creature that starts its turn in a Lava Flume Tube's lava takes 8d6 fire and is Immobilized (active GM client only). */
Hooks.on("pf2e.startTurn", function hazardLavaStartTurn(combatant) {
  if (!isActiveGmForRegeneration()) return null;
  return playHazardLavaTurnStart(combatant);
});
Hooks.on("pf2e.startTurn", function npcRegenerationStartTurn(combatant) {
  if (!isActiveGmForRegeneration()) return null;
  return advanceDeactivation(combatant?.actor, "startTurn");
});
Hooks.on("pf2e.endTurn", function npcRegenerationEndTurn(combatant) {
  if (!isActiveGmForRegeneration()) return null;
  return advanceDeactivation(combatant?.actor, "endTurn");
});
/** #1671: a combat ending clears any regeneration mark still on its NPCs. */
Hooks.on("deleteCombat", function npcRegenerationCombatEnd(combat) {
  if (!isActiveGmForRegeneration()) return null;
  return clearRegenerationAtCombatEnd(combat);
});
Hooks.on("deleteItem", handleFrightenedRemovedForAntagonize);
/** #1612: Unveil Secret locks the target's Frightened against reduction. Runs on
 * every client (reads only replicated data); returning false cancels. */
Hooks.on("preUpdateItem", (item, changes) => handleUnveilPreUpdate(item, changes));
Hooks.on("preDeleteItem", (item, options, userId) => handleUnveilPreDelete(item, options, userId));

/** #933: a Grabbed/Restrained condition removed from an actor (Escape, the
 * GM, a release) ends the module's record of who grabbed it. Active GM
 * only, handled inside. */
Hooks.on("deleteItem", handleGrabConditionRemovedForGrabState);

/** #1118: a removeFromPlay marker effect that expired or was removed (by
 * hand, or by combat-end cleanup) shows its creature's token again. */
Hooks.on("deleteItem", handleRemovedFromPlayMarkerDeleted);

/** #1077: a form effect (an NPC transformation) that expired or was deleted
 * ends the form -- record cleared, scraps line posted. Active GM only,
 * handled inside. */
Hooks.on("deleteItem", handleFormEffectDeleted);

/** #1214: a timed memory marker (Hesperid Queen) that ended tells the GM. */
Hooks.on("deleteItem", handleMemoryMarkerDeleted);

/** #1609: deleting one half of a Steal Knowledge pair (target dies, the GM
 * removes it) deletes the other. Active GM only, handled inside. */
Hooks.on("deleteItem", handleStealKnowledgePartnerDeleted);

/** #902: an emptied loot corpse is removed after a short delay unless a living
 * creature could still use it. PF2e loot actors hold coins as `treasure`
 * items, so taking loot or coins is an item delete, or a quantity update.
 * Active GM only, handled inside; a combat or scene change cancels pending
 * re-checks (the next sweep catches them). */
Hooks.on("deleteItem", (item) => handleCorpseLootChange(item?.parent));
Hooks.on("updateItem", (item) => handleCorpseLootChange(item?.parent));
Hooks.on("deleteCombat", () => cancelPendingCorpseRechecks());

/** #1067: Loot to Stash button on a defeated hostile's native loot sheet
 * (PF2e 8.5's LootSheetPF2e is ApplicationV1, so `html` is a jQuery object). */
Hooks.on("renderLootSheetPF2e", (sheet, html) => renderLootStashButton(sheet, html));
Hooks.once("ready", () => safeRegister("renderHazardSheetHint", () => Hooks.on("renderHazardSheetPF2e", (sheet, html) => renderHazardSheetHint(sheet, html, { routineFor })))); // #3759: the hazard sheet's read-only GM-flags block
Hooks.on("canvasReady", () => cancelPendingCorpseRechecks());

Hooks.on("getSceneControlButtons", (controls) => {
  const tokenControl = findTokenControl(controls);
  if (!tokenControl) return;
  const agentLoopButton = {
    name: "pf2edc-agent-loop-status",
    title: game.i18n.localize("PF2EDC.SceneControl.AgentLoopStatusLabel"),
    icon: "fa-solid fa-robot",
    visible: game.user.isGM,
    button: true,
    onChange: () => game.modules.get(MODULE_ID).api.postAgentLoopStatus(),
    onClick: () => game.modules.get(MODULE_ID).api.postAgentLoopStatus(),
  };
  // #852: visible to every connected user, not just the GM -- reachable
  // without the tracker (which no longer auto-opens, #771/#845).
  const marchingOrderButton = marchingOrderSceneTool((k) => game.i18n.localize(k));
  // #950: likewise for every user; what each one sees is decided in the window.
  const aiActionLogButton = aiActionLogSceneTool((k) => game.i18n.localize(k));
  // #1209: the GM's active-curses window.
  const cursePanelButton = cursePanelSceneTool((k) => game.i18n.localize(k));
  // #4373: every user; lists the terrain kinds on the viewed scene.
  const terrainLegendButton = terrainLegendSceneTool((k) => game.i18n.localize(k), () => openTerrainLegend());
  if (Array.isArray(tokenControl.tools)) {
    tokenControl.tools.push(agentLoopButton, marchingOrderButton, aiActionLogButton, cursePanelButton, terrainLegendButton);
  } else if (tokenControl.tools && typeof tokenControl.tools === "object") {
    tokenControl.tools["pf2edc-agent-loop-status"] = agentLoopButton;
    tokenControl.tools[marchingOrderButton.name] = marchingOrderButton;
    tokenControl.tools[aiActionLogButton.name] = aiActionLogButton;
    tokenControl.tools[cursePanelButton.name] = cursePanelButton;
    tokenControl.tools[terrainLegendButton.name] = terrainLegendButton;
  }
});

/** GM per-combatant override for the agentControlled default (Task 2). */
/** Legacy-shaped combatant context entries; adapted per core version below (#1630). */
function combatantContextEntries() {
  const items = [];
  items.push({
    name: "PF2EDC.Dungeon.Combat.ToggleAgentControlLabel",
    icon: '<i class="fa-solid fa-robot"></i>',
    condition: (li) => {
      const combatant = game.combat?.combatants.get(li.dataset.combatantId);
      return (
        // #1254: the toggle writes a Combatant flag; a player client cannot.
        !!game.user?.isGM &&
        !!combatant &&
        !game.actors?.party?.members?.some((m) => m.id === combatant.actor?.id)
      );
    },
    callback: (li) => {
      const combatant = game.combat?.combatants.get(li.dataset.combatantId);
      if (combatant && game.user?.isGM) toggleAgentControlled(combatant);
    },
  });
  items.push(...aiControlMenuItems({ autoPlay: autoPlayCombatantTurnIfDue })); // #2321: Mark AI-controlled / Return to player for a party member
  items.push(forceHostilityMenuItem({ onResolved: onCombatAutoResolved })); // #1224
  items.push(setLootMenuItem()); // #2208
  items.push(repentMenuItem()); // #2766: the GM marks a creature as having refused to repent (Brand of the Impenitent's requirement)
  items.push(sustainedEffectsMenuItem({ getDeps: (combatant) => gmSustainedDeps(game.combat, combatant) })); // #1624 #1625
  items.push({
    name: "PF2EDC.Dungeon.Combat.ReactiveStrikeCheckLabel",
    icon: '<i class="fa-solid fa-bolt"></i>',
    condition: (li) => {
      const combatant = game.combat?.combatants.get(li.dataset.combatantId);
      return game.user.isGM && !!combatant && !combatant.isDefeated;
    },
    callback: (li) => {
      if (!game.user.isGM) return;
      const combat = game.combat;
      const combatant = combat?.combatants.get(li.dataset.combatantId);
      if (combatant) offerReactiveStrikesAgainst(combat, combatant);
    },
  });
  return items;
}

// Foundry 14 only (#1630): see registerTrackerContextMenu for the real hook names.
registerTrackerContextMenu(Hooks, combatantContextEntries);

// #1094: one-time GM warning when the required action tracker module is inactive.
Hooks.once("ready", () => {
  if (!game.user?.isGM) return;
  checkActionTracker({ game, notify: (key) => ui.notifications?.warn(game.i18n.localize(key)) });
});
Hooks.once("ready", () => safeRegister("forcedRouteTurn", () => Hooks.on("updateCombat", (combat, changes) => { // #4459: a forced scratch route ends with the mover's turn
  try { if (changes && ("turn" in changes || "round" in changes)) noteForcedRouteTurn(combat); } catch (err) { console.warn("pf2e-dungeon-crawl | #4459: forced route turn check failed:", err?.message ?? err); }
})));
Hooks.once("ready", () => safeRegister("forcedRouteCleanup", () => Hooks.on("deleteCombat", (combat) => { // #4459: and with its combat
  try { clearRoutesOfCombat(combat?.id); } catch (err) { console.warn("pf2e-dungeon-crawl | #4459: forced route cleanup failed:", err?.message ?? err); }
})));
Hooks.once("ready", () => safeRegister("burstCenterCleanup", () => Hooks.on("deleteCombat", (combat) => { // #4483: a scratch burst centre override dies with its combat
  try { clearBurstCenter(combat?.id); } catch (err) { console.warn("pf2e-dungeon-crawl | #4483: burst centre cleanup failed:", err?.message ?? err); }
})));
