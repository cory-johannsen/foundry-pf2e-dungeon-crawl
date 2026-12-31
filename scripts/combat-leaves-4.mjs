/**
 * #2388: the fifth leaf block of scripts/dungeon-combat.mjs (what depended only on combat-primitives.mjs, combat-leaves.mjs and combat-leaves-2.mjs and combat-leaves-3.mjs: nothing here refers to anything left in the
 * core). Moved verbatim, in source order; every export is re-exported by dungeon-combat.mjs, which also imports what it still uses.
 * This module never imports dungeon-combat.mjs. The module-level `let` bindings stay in the core: their writers are above layer 0.
 */
import { nearestSquares, anySegmentSees, nearestPair } from "./troop-reach.mjs"; // #4441
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { battleFormGuardRefuses } from "./battle-form.mjs";
import { barrierShieldActive } from "./barrier-shield.mjs"; // #3984
import { actorIsDeafened, createCopiesOnEachSegment, deleteOnEachSegment, isTroop, segmentViews, troopConditionValue, troopConditions, troopHasCondition } from "./troop-segments.mjs"; // #3445, #3491
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431
import { findCombatantForSpeaker, findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { withBondedGuardians } from "./guardian-defenses.mjs"; // #2360
import { dispellablePlan } from "./dispelling-spellstrike.mjs"; // #2226
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
import { makeFoundryApi, SIZE_ORDER } from "./foundry-api.mjs";
import { escapeAttachCandidates, attachOnPushed } from "./attach-rider.mjs"; // #2738
import { escapeGrabCandidates } from "./escape-grab.mjs"; // #2968
import { escapeBlockedThisRound, blockEscape } from "./escape-block.mjs"; // #2968
import { areHostile, forcesWriteValue, readForces } from "./force-hostility.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #3289
import { pendingInitiativeIds } from "./player-initiative.mjs";
import { hasSpellUsesRemaining, hasSpellSlotRemaining, parseBreathWeaponEffect, buildNpcAbilityVocabulary, npcAbilityRangeSquares } from "./agent-candidates.mjs";
import { applyHealing as applyNpcHealing } from "./npc-regeneration.mjs";
import { dismissCandidates } from "./aura-linked-save.mjs";
import { parseSaveAbility, actorDoesNotBreathe } from "./npc-ability-parse.mjs";
import { parseMovementAbility, npcMoveBudget, affectedCreaturesAlongPath, scorePathHits } from "./npc-move-parse.mjs";
import { hoardDiveDescriptor, planHoardDiveMove } from "./treasure-dive.mjs"; // #2217
import { isExitStageItem } from "./exit-stage.mjs"; // #2458
import { diveDescriptor, diveEntryFor, divePlanProblem } from "./npc-powerful-dive.mjs"; // #2397
import { isBonusStridePlan, bonusStridePostures, planBonusStrideReposition } from "./reposition-bonus-strides.mjs"; // #2159
import { clearDamageSources, presetChoices } from "./npc-trigger-abilities.mjs";
import { loadEventTable, matchEventEntry } from "./npc-event-history.mjs";
import { loadPossessionTable, matchPossessionEntry } from "./npc-fungal-possession.mjs";
import { loadChooseOneTable, matchChooseOneEntry, expandOptions, debilitationUseful } from "./npc-choose-one.mjs";
import { loadOwnStateTable, ownStateEntryFor } from "./npc-own-state.mjs";
import { isApplicableOwnState, describeOwnState, recheckParry } from "./npc-own-state-apply.mjs";
import { loadRiderTable, matchRiderEntry, hasRiderEffect } from "./npc-spell-weapon-riders.mjs";
import { applyAllyArea, withDurationOverride, moduleEffectDoc } from "./npc-ally-area-apply.mjs"; // #1945: the row's duration override and authored effect
import { withEndFlags } from "./troop-defence.mjs"; // #2270
import { syncWhileAdjacentNow } from "./troop-defence-hooks.mjs"; // #3224
import { withForcedStrikeFlag, withRolledDuration, withBadge, withExpiry } from "./forced-strike.mjs"; // #2835
import { spotlightKeyOf, removePreviousSpotlight, withSpotlightSource, spotlightLossText } from "./spotlight-designation.mjs"; // #2271
import { loadMarkedTable, markedEntryFor, legalFoes, markEffectsToRemove } from "./npc-marked-target.mjs";
import { loadCheckTable, checkEntriesFor, legalCheckTargets, targetCap, immuneToTraits } from "./npc-check-abilities.mjs";
import { selfCheckCandidate } from "./npc-check-self.mjs"; // #3215
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { loadFireTable, fireEntryFor, foesInFireRange, attunementMet, breathDamageType, readEruption, readAreaSave, findAttunement, currentAttunement, chooseAttunement, switchAttunement } from "./npc-fire-abilities.mjs";
import { ruptureFrees } from "./npc-swallow.mjs";
import { getCarryTable, carryDestination, carryEntries } from "./npc-carry.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { lineIsAllWater } from "./water-walking.mjs"; // #3258
import { trampleBudget, trampleSetAlong, rankTrampleRoutes } from "./npc-trample.mjs";
import { lastActionSatisfies } from "./npc-strike-shapes.mjs";
import { spellRangeFeet, ambushToggleRule, planAmbushDestination } from "./npc-spell-riders.mjs";
import { findInnateSpell } from "./npc-innate-cast.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { hearsAndUnderstands, restrictedQuickenedSource, withRestrictedExtra } from "./hear-and-understand.mjs";
import { transformCombatant } from "./combatant-transform.mjs";
import { auraRadiusFeet } from "./npc-area-heal.mjs";
import { dyingStakes, readTrapSoulGems, dyingTargetScore } from "./npc-dying-abilities.mjs";
import { recordCorpseConsumed } from "./pc-corpses.mjs";
import { corpsesNear, isConsumedBy } from "./corpses.mjs";
import { restoreCursesOf } from "./curse.mjs";
import { escapeWebCandidates } from "./flash-web.mjs";
import { endedByInteractCandidates } from "./npc-ended-by-execute.mjs"; // #2382
import { immunitySourceKey, readActorImmunity, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { usedRecently } from "./npc-check-marks.mjs"; // #3268
import { createTimedEffectFromRules } from "./save-outcome-effects.mjs";
import { entriesEndedByAttack } from "./sustained-effects.mjs";
import { handleOngoingAttack, endOngoingRecord, ongoingEntryLookup } from "./ongoing-schedule.mjs"; // #2381
import { endFascinatedOnHostile } from "./fascinated-ends.mjs"; // #3297
import { parseSummonAbility, describeNpcSummon, SUMMON_SPELL_TABLE, SUMMON_RESTRICTIONS } from "./npc-summon-parse.mjs";
import { loadProseAbilityTable, descriptionHash } from "./npc-prose-table.mjs";
import { cleanupPendingExposures } from "./afflictions.mjs";
import { effectiveMoveMode, isRangedStrike } from "./form-state.mjs";
import { buildNpcProseVocabulary } from "./npc-prose-abilities.mjs";
import { getAbilityMemory, clearAllAbilityMemory } from "./ability-memory.mjs";
import { getCreatureLog, clearCreatureEvents, struckAndHitThisTurn } from "./creature-events.mjs";
import { strikeThenSaveTargets } from "./npc-strike-save-execute.mjs"; // #2379
import { hatTossRangeSquares } from "./hat-toss.mjs"; // #2758
import { moveSaveDescriptor, setFor as moveSaveSetFor } from "./npc-move-save.mjs"; // #2380
import { routeThroughMost } from "./move-save-route.mjs"; // #4461
import { requiredEndStrike, isOptionalEndStrike, optionalEndStrikePlan } from "./npc-optional-end-strike.mjs"; // #2809
import { takeSpellControl } from "./spells-in-play-turn.mjs"; // #2346
import { controlPairs as technologyControlPairs, TECHNOLOGY_CONTROL_FLAG } from "./technology-control.mjs"; // #2340
import { findBestiaryEntry } from "./linked-effect.mjs";
import { applyHazardBuff, buffableHazardsInEmanation, opposingCanReach } from "./hazard-buffs.mjs";
import { claimItems, collectFlaggedItems, readReachFeet, releaseStolenItems } from "./stolen-items.mjs";
import { endProseToggles, endForms, onFormEffectDeleted, onFormConditionCreated } from "./npc-prose-execute.mjs";
import { alliesInEmanation } from "./npc-prose-allies.mjs"; // #3094
import { startRage, frenzyEntryFor, endRage, checkRageEnds as checkRageEndsWith, onRageEffectDeleted, endRages } from "./npc-rage-execute.mjs";
import { applyFatiguedAfter } from "./timed-fatigued.mjs"; // #2703
import { applyTempHpLockout } from "./rage-temp-lockout.mjs"; // #2834
import { candidateHaloSquares, haloSquareLegal } from "./aura-source.mjs";
import { extinguish as extinguishFireSource, fireControllerOf, fireSourcesInEmanation, fireSourcesInSquare, fireSquaresNear, fireSourcesOnScene, setFireController } from "./fire-sources.mjs";
import { liveMinionsOf, summonRecordOf, resolveSummonChoice, summonSpellCreatures } from "./npc-summon.mjs";
import { findPath, stepCostOf, stepLegal, hasLineOfSight as sightLineClear } from "./pathfinding.mjs";
import { forcedWalkFor } from "./scratch-forced-route.mjs"; // #4459
import { footprint } from "./placement.mjs";
import { extendStrikeRoute, extendsStrikeRoute } from "./npc-move-strike-route.mjs";
import { walkTokenThroughSteps } from "./token-walk.mjs";
import { findZones } from "./prose-zones.mjs";
import { interactRemoveRune, bindRuneCard } from "./trigger-rune.mjs";
import { sizeRank as areaSizeRank, actorSizeOf as areaActorSizeOf, orbitToken, affectedSetInAura, chooseAreaMove, areaMoveSummary, planStraightLine, escapeMistCandidates, executeEscapeMist, escapeRuneCandidates } from "./area-move.mjs";
import { coverBetween } from "./cover-calc.mjs";
import { playHealSound } from "./dungeon-sound.mjs";
import { currentGrabTarget, currentGrabTargets, grabEntriesOf, releaseGrab, grabRecordOf } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { SELF_EFFECT_DENYLIST } from "./self-effect-denylist.mjs";
import { summarizeEffect, effectDurationLabel, effectRelevanceTier } from "./self-effect-summary.mjs";
import { classifyTargetEffect, resolveTargetedSelfEffectConfig, summarizeMarkEffect, bindTokenMarkEffect, selectRollOptionSuboption, markedTokenUuids, stratagemPickSlug, stratagemSummary, availableStratagems } from "./targeted-feat-actions.mjs";
import { toggleBeneficiaryHolds } from "./marked-toggle-effects.mjs";
import { parseFeatRequirements } from "./marked-target-requirements.mjs";
import { featRequirementsHold } from "./feat-requirement-predicates.mjs";
import { coverFireDuckOption } from "./cover-fire.mjs";
import { inArcaneCascade } from "./sustaining-steel.mjs";
import { resolveMonsterHunter } from "./monster-hunter.mjs";
import { isMountainStance, mountainStanceNote, mountainStanceRequirement, tokenDocOf } from "./mountain-stance.mjs";
import { tossCellsInReach } from "./toss-move.mjs";
import { MAELSTROM_RUNES, maelstromWeapons } from "./maelstrom-flow.mjs";
import { doubleSpellstrikePairs, findMagusFeat, knowledgeSkillFor, overwhelmingAvailable, overwhelmingSafe, isImprovisedWeapon, spellCanDealDamage, spellMaxTargets, spellstrikeEligibleSpell, spellstrikeReach, spellstrikeSpellRank, splitAssignments } from "./spellstrike.mjs";
import { leapDistanceFeet, leapReachFeet, pickLeapCell } from "./leap-move.mjs";
import { SHOT_FEAT_KINDS, shotFeatRequirements, shotFeatSummary, shotFeatWeapons } from "./gunslinger-shot-feats.mjs"; // #2285
import { lesserCoverFromNear, penetratingFireSummary, penetratingFireWeapons } from "./penetrating-fire.mjs"; // #2283
import { pairedShotsPair, pairedShotsSummary } from "./paired-shots.mjs"; // #2276
import { calledShotPartFor, calledShotSummary, calledShotWeapons } from "./called-shot.mjs"; // #2281
import { blastTackleSummary, landSpeedFeet, siegebreakerSummary, siegebreakerWeapons } from "./siegebreaker.mjs"; // #2284
import { trickShotDice, trickShotLevelOf, trickShotSummary, trickShotWeapons } from "./trick-shot.mjs"; // #2251
import { easyDcForLevel } from "./skill-challenge-mechanics.mjs"; // #2251
import { bothLoaded, ostentatiousOffer, ostentatiousSummary } from "./ostentatious-reload.mjs"; // #2277
import { RELOAD_COMPOSITION_KINDS, reloadCompositionOffers } from "./reload-composition-feats.mjs"; // #3164
import { isOneHandedSword, rechargeFeatOffers } from "./spellstrike-recharge-feats.mjs"; // #3165
import { alchemicalBombOf, twinShotPair, HEADSHOT_MEMORY_FLAG, headshotMemoryFromFlag, ammoLoaded, blackPowderCount, findGunslingerFeat, firearmFunctional, handsOf, isLoadable, isRangedFirearm, loadedRounds, maxRangeFeet, misfireRulePinned, penetratingFirePairs, rangeIncrementFeet, reloadingStrikeSetups, scatterFeet, wieldedWeapons } from "./firearm-state.mjs";
import { isSpellstrikeCharged, recordOathInvoked, recordSpellstrikeCharge } from "./agent-feature-state.mjs";
import { bestRecallSkill, recallDcOf } from "./npc-check-recall.mjs"; // #3266
import { CHOICE_EFFECT_ALLOWLIST, legalChoices, applyChoice } from "./feat-effect-choices.mjs";
import { noteHiddenForChoice } from "./hidden-choice-log.mjs";
import { resolveFeatDC } from "./feat-action-sequences.mjs";
import { isHostileCheckContext } from "./antagonize.mjs";
import { reactionItemsFor, withinFeet, isHitOutcome, defensiveReactionMode, reactionGmNoteHtml, degreeOfSuccess, COORDINATED_CHARGE_REACTION_DEF } from "./npc-reactions.mjs";
import { ferocityOffered, parseDelayedBlast, resolveBlastDamageType, isLivingActor } from "./npc-reactions-death.mjs";
import { damageTypesInclude } from "./npc-reactions-bespoke.mjs";
import { isEncumbered } from "./npc-reactions-ally.mjs";
import { messageTargets, CRITICAL_HINT_TTL_MS, scuttleCandidates, scoreScuttleCell, pickScuttleCell } from "./ostovite-chariot.mjs";
import { grantAnchoriteQuickened } from "./npc-ambush.mjs";
import { isUnarmedMeleeStrike } from "./flurry-of-blows-logic.mjs";
import { DETECTION, applySeekOutcome, canTargetState, initialDetection, stateFor, uniformCondition } from "./stealth-detection.mjs";
import { MODULE_ID, spellRangeSquares, partyActorIds, finishing, DISPLAY_CONDITIONS, stealthDefaults, findSneakers, unpauseIfGmLessRun, gmNote, postPublicChat, isDownedCharacter, combatantAllies, REACH_EPSILON, isBreathWeaponInScope, actionItemSlug, actorActionItems, hpBeforeUpdate, actorKey, reactionDecisionNote, attackReactionsInFlight, isGmLessCombat, tokenCenter, SELF_EFFECT_VOCABULARY_CAP, isUnsafeSelfEffect, isUnsafeSelfEffectForNpc, FEAT_EXCLUDED_TRAITS, featActionCost, hasUnresolvedChoiceSet, actorAlreadyHasEffectFrom, findActiveStanceEffectId, actorHasCondition, localizeKey, heldItemsOf, requirementNeedsOpponents, npcMeleeReachFeet, hpMissing, corpseArmorClass, indefiniteArticle, summonSlug, mountBaseChoice, TARGETED_SELF_EFFECT_VOCABULARY_CAP, actorHasFeatSlug, strikeUsable, SPELLSTRIKE_ACTIONS, SPELLSTRIKE_VOCABULARY_CAP, WHIRLWIND_TARGET_CAP, SPLIT_ASSIGNMENT_CAP, CASCADING_RAY_RANGE_FEET, spellstrikeSpellChoices, spellCastsLeft, spontaneousSlotPool, GUNSLINGER_VOCABULARY_CAP, headshotTargetOk, trainedInDeception, pistolTwirlWeapon, misfireStrikeFor, reloadsWithOneInteract, MELEE_REACH_SQUARES, tokenCell, sceneBounds, sceneWallBlockedEdges, cellOccupied, posturePath, rawPosition, pathCost, forcedStepBlocked, sameSideAs, SCUTTLE_HAZARD_KINDS, LEAP_BLOCKING_CONDITIONS, stealthCoverClause, markedAudience, FIRE_SELF_FAMILIES, namesOf, ruptureMessagesUsed, damageOfMessage, SWALLOW_CUT_ACTION, impaleActionEntry, stepsBeforeForbidden, positionAt, timedMoveLookup, teleportPlaceGate, TOW_IMMOBILE_CONDITIONS, grabLimbMatches, byHpThenId, npcNetItem, actorSizeOf, isAirborne, actorHasAnyTrait, isActiveGmClient, combatantById, findCombatantByTokenId, tokenIdFromUuid, findFeatItem, timedCombatOf, writeLargerTempHp, degreeVsDc, postNpcSelfUsage, grabbedLivingTarget, ownStateHealBlocked, VOLCANIC_PURGE_KEY, escHtml, sweepOrphanedGrantedConditions, MAGUS_ANALYSIS_SLUG, MAGUS_ANALYSIS_IMMUNITY_SECONDS, endOfTargetsNextTurn, rollDiceTotal, whisperGmContent } from "./combat-primitives.mjs";
import { requiredCombatants } from "./ally-event-targets.mjs"; // #3356
import { loadNextRollPatchTable, patchEffectSource } from "./effect-next-roll-patches.mjs"; // #3356
import { loadIncomingEndsTable, stampIncomingEnds } from "./incoming-attack-lifecycle.mjs"; // #3599
import { meteoricReachFeet, meteoricStrikes } from "./meteoric-spellstrike.mjs"; // #2225
import { hasDistractingHalfling } from "./tumble-through.mjs";
import { combatantsSee, applyBestiaryEffect, isAiSource, isExcludedFromAutoPlay, ambushChatDeps, refreshDisplayCondition, isModuleCombat, isBurrowedCombatant, combatantOpponents, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, setAbilityRecharge, getReactionUsed, markReactionUsed, attackReactionContext, computeConePlacements, computeAreaPlacements, getDemoralizeImmunityUntil, immuneToDemoralize, selfEffectFrequencyLabel, featGatingTraits, hasAbilityImmunity, actorIsSilenced, RUNE_SOCKET, hasStratagemStrike, hasAnyReadyStrike, gunslingerBaseHolds, readyMeleeStrikeActions, snapTokenToGrid, hasLineOfSight, reportMoveOverlap, walkPath, fallbackLanding, deathHandledRounds, readSwallows, debilitationCtx, clearSwallowOffGuard, SWALLOW_CUT_SELECTOR, confirmSwallowCut, carryPlanFor, shieldWallDescriptor, impaleActionDescriptor, forbiddenCellChecker, straightLineWalk, moverSpeedsOf, sceneInMoonlight, getTurnStrikeLog, netsHurled, strikeDescriptorFor, planDispelCast, getNpcAbilityImmunityUntil, recordNpcAbilityExpiry, agentSelfEffectSource, runRecallKnowledge } from "./combat-leaves.mjs";
import { isReactionActor, strikeInReach, isAbilityRecharged, locateCombatantForActor, postReactionConfirmCard, choiceSelfEffectEntries, resolveDyingTargets, readInfusedCorpse, eligibleFontCorpses, isHazardCellFor, mistDeps, twinFeintStrikePair, getAgentTurnState, reportPreMoveOverlap, strideEndsCloser, spendSaveReactionEconomy, livingCoverFootprints, swallowRecordOf, markedAllyFacts, writeSwallows, carriedNameFor, fireMoveDescriptor, carryCappedBudget, buildMoverCellCost, npcMoveStrikeActions, npcMoveStrikeFrom, trampleParties, attackedThisTurnIds, inStrikeReach, tokensAdjacent, createLinkedEffectOnSelf, haloBoard, adjacentRecordedEffects } from "./combat-leaves-2.mjs";
import { takeCoverEntry } from "./take-cover.mjs"; // #3339
import { seekableSneakerIds, detectableOpponents, lightHiddenOpponents, computeReadyNpcAbilities, resolveReactions, collectAllyAcBonusOptions, collectChampionOptions, npcSelfRequirementHolds, grabbedCountOf, resolveAllyBuffTargets, resolveHearCommandTargets, soulPolicyFor, resolvePuppeteerSubjects, burstCounts, mountSummonReadiness, webDeps, runeDeps, runeInteractDeps, featureContextFor, movementBlockedEdges, otherCombatantFootprints, pickDyingStrike, walkLeapMove, collectSaveReactionOptions, executeSaveReaction, executeConditionReaction, coverInputFor, swallowCandidate, swallowEscapeCandidates, heldStrikeEntry, blockingTerrainKind, strideStrikeActions, towCreature, npcStrikeActions, npcStrikeActionsMany, originalFootprintFree, clearAntagonizeOnHostileAction, timedSelfStateCandidates, cleanupAgentSelfEffectsPass, endSustainedOnTarget } from "./combat-leaves-3.mjs";
import { combatantForTokenId, combatantTokenIds, combatantTokenId } from "./troop-combatants.mjs"; // #3495
import { placeToken } from "./scripted-move.mjs"; // #3820
import { frequencySpendUpdate, isFrequencyAvailable } from "./frequency-refill.mjs"; // #3335

/** Starts a combat that was waiting on player initiative. Idempotent and
 * safe to call concurrently: resolves true only for the call that started it. */
export async function finishPendingInitiative(combat, deps = {}) {
  const flag = combat.getFlag?.(MODULE_ID, "awaitingInitiative");
  if (!flag) return false;
  if (combat.started) {
    await combat.unsetFlag(MODULE_ID, "awaitingInitiative");
    return false;
  }
  if (finishing.has(combat.id)) return false;
  finishing.add(combat.id);
  try {
    await combat.unsetFlag(MODULE_ID, "awaitingInitiative");
    const partyIds = deps.partyIds ?? partyActorIds();
    const all = Array.from(combat.combatants ?? []);
    const rolled = findSneakers(all, partyIds).map((c) => ({
      combatant: c,
      result: Number(c.initiative ?? 0),
    }));
    if (rolled.length) await applyDetection(combat, all, rolled, deps, partyIds);
    await combat.startCombat();
    await grantAnchoriteQuickened(combat, ambushChatDeps());
    unpauseIfGmLessRun(combat.scene?.id);
    return true;
  } finally {
    finishing.delete(combat.id);
  }
}

/** GM "Start now": rolls every still-pending waiter (Stealth for Avoiding
 * Notice members, a plain autoroll for the rest), then starts the combat. */
export async function forceStartPendingInitiative(combat, deps = {}) {
  const d = { ...stealthDefaults, ...deps };
  const flag = combat.getFlag?.(MODULE_ID, "awaitingInitiative");
  const partyIds = d.partyIds ?? partyActorIds();
  const pendingIds = new Set(pendingInitiativeIds(flag, combat.combatants));
  const pending = Array.from(combat.combatants ?? []).filter((c) => pendingIds.has(c.id));
  const sneakers = findSneakers(pending, partyIds);
  const sneakerIds = new Set(sneakers.map((c) => c.id));
  const others = pending.filter((c) => !sneakerIds.has(c.id)).map((c) => c.id);
  if (others.length) await combat.rollInitiative(others, { skipDialog: true });
  if (sneakers.length) {
    const updates = [];
    for (const c of sneakers) {
      const roll = await d.rollStealth(c.actor);
      updates.push({ id: c.id, value: Number(roll?.total ?? 0), statistic: "stealth" });
    }
    await combat.setMultipleInitiatives(updates);
  }
  return finishPendingInitiative(combat, deps);
}

/** #616/#1327: the detection matrix, display conditions and chat for the
 * sneakers in `rolled` (`{combatant, result}[]`), split out of the roll so a
 * player-rolled start can run it after every initiative exists. */
export async function applyDetection(combat, combatants, rolled, deps, partyIds) {
  const d = { ...stealthDefaults, ...deps };
  const sneakers = rolled.map((r) => r.combatant);
  const sneakerIds = new Set(sneakers.map((c) => c.id));
  const partyCombatants = combatants.filter((c) => partyIds.has(c.actor?.id));

  // Observers are the sneakers' opponents (the same rule `combatantOpponents`
  // uses: token disposition, or force hostility when the combat has a #1083
  // forces table), not "everyone outside the party": a friendly encounter
  // Friend or neutral NPC never notices/alarms.
  const sneakerSides = new Set(sneakers.map((c) => sideCombatant(combat, c).token?.disposition));
  const hasForces = !!readForces(combat);
  const hostiles = combatants.filter(
    (c) =>
      !sneakerIds.has(c.id) &&
      !partyIds.has(c.actor?.id) &&
      (hasForces
        ? sneakers.some((sn) => areHostile(combat, sn, c))
        : [...sneakerSides].some((side) => sideCombatant(combat, c).token?.disposition !== side)),
  );
  const hasObservedNonSneaker = partyCombatants.some(
    (c) => !sneakerIds.has(c.id) && !c.isDefeated,
  );
  // #1452: per-observer cover, computed once per (sneaker, hostile) pair.
  const coverFn = d.coverBonus ?? ((sneaker, hostile) => stealthCoverBonus(combat, sneaker.token, hostile.token));
  const coverBonuses = new Map();
  for (const sn of sneakers) {
    for (const h of hostiles) {
      let bonus = 0;
      try {
        bonus = Number(coverFn(sn, h));
      } catch (err) {
        console.warn(`${MODULE_ID} | stealth cover failed for ${sn.name} vs ${h.name}; no bonus`, err);
      }
      coverBonuses.set(`${sn.id}|${h.id}`, Number.isFinite(bonus) ? bonus : 0);
    }
  }
  const dcOf = (h) => h.actor?.perception?.dc?.value ?? Infinity;
  const matrix = initialDetection({
    hasObservedNonSneaker,
    sneakers: rolled.map((r) => ({ id: r.combatant.id, result: r.result })),
    hostiles: hostiles.map((h) => ({
      id: h.id,
      // A hostile with no readable Perception DC is treated as noticing
      // (safe: it can then fight instead of stalling the combat unaware).
      dc: dcOf(h),
    })),
    coverBonus: (sneakerId, hostileId) => coverBonuses.get(`${sneakerId}|${hostileId}`) ?? 0,
  });
  // The stored maps are merged by setFlag; a re-init must drop old rows (forcesWriteValue sends `-=` markers).
  await combat.setFlag(MODULE_ID, "detection", forcesWriteValue(combat.getFlag?.(MODULE_ID, "detection"), matrix));

  const applied = {};
  for (const r of rolled) {
    const slug = uniformCondition(matrix, r.combatant.id);
    if (!DISPLAY_CONDITIONS.has(slug)) continue;
    if (d.hasCondition(r.combatant.actor, slug)) continue;
    await d.setCondition(r.combatant.actor, slug, true);
    applied[r.combatant.id] = { actorId: r.combatant.actor.id, slug };
  }
  await combat.setFlag(MODULE_ID, "appliedConditions", forcesWriteValue(combat.getFlag?.(MODULE_ID, "appliedConditions"), applied));

  for (const r of rolled) {
    const row = matrix[r.combatant.id] ?? {};
    const observers = hostiles
      .filter((h) => row[h.id] === DETECTION.OBSERVED)
      .map((h) => h.name);
    // #1452: noted only where cover turned this pair's outcome (a miss became a hit).
    const cover = stealthCoverClause(
      hostiles
        .map((h) => ({ h, bonus: coverBonuses.get(`${r.combatant.id}|${h.id}`) ?? 0 }))
        .filter(({ h, bonus }) => bonus > 0 && r.result < dcOf(h) && r.result + bonus >= dcOf(h))
        .map(({ h, bonus }) => ({ bonus, hostile: h.name })),
    );
    if (observers.length) {
      await d.chat("PF2EDC.Dungeon.Combat.StealthNoticedChat", {
        name: r.combatant.name,
        result: r.result,
        observers: observers.join(", "),
        cover,
      });
    } else if (hostiles.every((h) => row[h.id] === DETECTION.UNNOTICED)) {
      await d.chat("PF2EDC.Dungeon.Combat.StealthUnnoticedChat", {
        name: r.combatant.name,
        result: r.result,
        cover,
      });
    } else {
      // The alarm rule (another party member was spotted) turned this
      // sneaker's unnoticed pairs into undetected: the foes know someone is
      // about, they just can't place this character.
      await d.chat("PF2EDC.Dungeon.Combat.StealthUndetectedChat", {
        name: r.combatant.name,
        result: r.result,
        cover,
      });
    }
  }
}

/**
 * #616: one Seek action by `hostile`: Perception vs each seekable sneaker's
 * Stealth DC (RAW outcomes via applySeekOutcome). Only that (sneaker, hostile)
 * pair changes. Refreshes display conditions and posts a chat line per change.
 * Returns [{ sneakerId, dc, outcome, from, to }].
 */
export async function performSeek(combat, hostile, deps = {}) {
  const d = { aroundRoll: (_sneakerId, run) => run(), ...stealthDefaults, ...deps };
  const results = [];
  const seekIds = seekableSneakerIds(combat, hostile);
  if (!seekIds.length) return results;
  let matrix = combat.getFlag?.(MODULE_ID, "detection") ?? {};
  for (const sneakerId of seekIds) {
    const sneaker = combat.combatants.find((c) => c.id === sneakerId);
    const baseDc = sneaker?.actor?.skills?.stealth?.dc?.value;
    if (baseDc === undefined || baseDc === null) continue;
    // #1452: the sneaker's cover against THIS seeker raises the Stealth DC.
    let coverBonus = 0;
    try {
      coverBonus = Number(d.coverBonus ? d.coverBonus(sneaker, hostile) : stealthCoverBonus(combat, sneaker.token, hostile.token));
    } catch {
      coverBonus = 0;
    }
    if (!Number.isFinite(coverBonus)) coverBonus = 0;
    const dc = baseDc + coverBonus;
    // #1046: lets the caller flip a marked-effect toggle around exactly this roll.
    const outcome = await d.aroundRoll(sneakerId, () => d.rollPerception(hostile.actor, dc));
    const from = stateFor(matrix, sneakerId, hostile.id);
    const to = applySeekOutcome(from, outcome);
    results.push({ sneakerId, dc, outcome, from, to });
    if (to === from) continue;
    matrix = { ...matrix, [sneakerId]: { ...matrix[sneakerId], [hostile.id]: to } };
    await combat.setFlag(MODULE_ID, "detection", matrix);
    await refreshDisplayCondition(combat, sneaker, matrix, d);
    await d.chat("PF2EDC.Dungeon.Combat.SeekChat", {
      hostile: hostile.name,
      name: sneaker.name,
      state: to,
      cover: coverBonus > 0 ? stealthCoverClause([{ bonus: coverBonus, hostile: hostile.name }]) : "",
    });
  }
  return results;
}

/** `combatantOpponents` minus downed player characters -- who an AI may
 * choose to attack/target. Physical presence (blocking, landing) must keep
 * using the unfiltered `combatantOpponents`. */
export function combatantTargets(combat, combatant) {
  return detectableOpponents(combat, combatant).filter(
    (c) => !isDownedCharacter(c),
  );
}

/** #616: re-resolve an opponent by id for executing an agent decision, under
 * the same detection filter that built the candidates, so a stale candidate
 * id can never resolve to an unobserved PC. */
export function resolveOpponentForTurn(combat, combatant, id) {
  return detectableOpponents(combat, combatant).find((c) => c.id === id);
}

/**
 * #4075: `resolveOpponentForTurn` plus the light-hidden opponents. ONLY the executions that roll the DC 11 flat check call it (the Strike, #4075; the single spell attack, Split Shot / Split Hex's attack form and Cascading Ray, #4108; the single-target save, debuff and dual-harm casts and Split Hex's save form, #4132): it, like the Elemental
 * Blast, rolls the DC 11 flat check before the attack. Every other executor keeps the observed-only resolver, so a model-supplied id naming a
 * hidden creature is still refused where no flat check exists.
 */
export function resolveAttackTargetForTurn(combat, combatant, id) {
  return resolveOpponentForTurn(combat, combatant, id) ?? hiddenTargets(combat, combatant).find((c) => c.id === id);
}

/** #4075: the light-hidden opponents (see `lightHiddenOpponents`) minus downed player characters: who an attack that rolls the hidden flat check may target. */
export function hiddenTargets(combat, combatant) {
  return lightHiddenOpponents(combat, combatant).filter((c) => !isDownedCharacter(c));
}

/**
 * #4075: the two shapes the candidate builders read for `targets` (hiddenTargets, already narrowed by the caller): `summaries` is the `opponents` row
 * (flagged `visibility: "hidden"`, which makes a Strike name the DC 11 flat check) and `featTargets` is the featTargetOpponents row
 * the Elemental Blast reads. Never throws; an unreadable list is empty.
 */
export function hiddenOpponentFacts(combat, combatant, targets, { gridSize = 100, gridDistanceFt = 5 } = {}) {
  const summaries = [];
  const featTargets = [];
  try {
    for (const c of targets ?? []) {
      const seesToward = (a, b) => hasLineOfSight(combat, a, b);
      const distanceSquares = nearestSquares(combatant, c, gridSize, chebyshevSquares, seesToward); // #4441: the nearest segment on each end
      const los = anySegmentSees(combatant, c, seesToward);
      summaries.push({ id: c.id, name: c.name, distanceSquares, hp: c.actor?.system?.attributes?.hp?.value ?? null, hasLineOfSight: los, visibility: "hidden" });
      featTargets.push({ id: c.id, name: c.name, hasLineOfSight: los, distanceSquares, tokenUuid: c.token?.uuid ?? null, token: c.token, distanceFeet: nearestSquares(combatant, c, gridSize, (a, b, g) => pf2eDistanceFeet(a, b, g, gridDistanceFt), seesToward), actor: c.actor });
    }
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #4075: the hidden-target facts could not be read; offering none:", err?.message ?? err);
    return { summaries: [], featTargets: [] };
  }
  return { summaries, featTargets };
}

/**
 * #1422: brings a Crumble-burrowed creature back up at the start of its turn.
 * Burrowing down is vertical, so it surfaces on the nearest unoccupied,
 * in-bounds, passable square within its Speed of the burrow point (its own
 * square when free), reachable around walls. It then un-hides and the
 * `burrowed` flag is cleared. With no such square it stays hidden one more
 * turn and the GM is whispered (the next turn start retries); a failure is
 * logged and whispered, never thrown. Returns `{ surfaced, reason? }`.
 */
export async function surfaceBurrowed(combat, combatant) {
  if (!isBurrowedCombatant(combatant)) return { surfaced: false, reason: "not-burrowed" };
  const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
  try {
    const token = combatant.token;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const speeds = moverSpeedsOf(combatant.actor);
    const speedFt = speeds.land ?? Math.max(0, ...Object.values(speeds));
    const speedSquares = Math.floor(speedFt / gridDistanceFt);
    const start = tokenCell(token, gridSize);
    const spot = findSurfacingCell(combat, combatant, start, speedSquares, gridSize);
    if (!spot) {
      await whisperGmContent(
        `<p><strong>${esc(combatant.name)}</strong> cannot surface: no free square within its Speed of its burrow point. It stays burrowed and hidden one more turn and will try again.</p>`,
      );
      return { surfaced: false, reason: "no-free-square" };
    }
    if (spot.gx !== start.gx || spot.gy !== start.gy) {
      await token.move({ x: spot.gx * gridSize, y: spot.gy * gridSize, action: "displace" });
    }
    await token.update({ hidden: false, [`flags.${MODULE_ID}.-=burrowed`]: null });
    await postPublicChat(`<p><strong>${esc(combatant.name)}</strong> surfaces from the ground.</p>`);
    return { surfaced: true };
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: surfacing ${combatant?.name} failed:`, err?.message ?? err);
    try {
      await whisperGmContent(`<p><strong>${esc(combatant?.name)}</strong> failed to surface automatically; it stays burrowed and hidden. Surface it by hand if needed.</p>`);
    } catch {
      /* the log above is the record */
    }
    return { surfaced: false, reason: "error" };
  }
}

/** The nearest free square (ring by ring from `start`, within `speedSquares`)
 * a surfacing creature may take: in bounds, not occupied, passable terrain,
 * reachable around walls within its Speed. Null when none. */
export function findSurfacingCell(combat, combatant, start, speedSquares, gridSize) {
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const moverFootprint = footprint(combatant.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const cost = buildMoverCellCost(combat, combatant, "land");
  const walls = sceneWallBlockedEdges(combat);
  for (let radius = 0; radius <= speedSquares; radius += 1) {
    const ring = [];
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === radius) ring.push({ gx: start.gx + dx, gy: start.gy + dy });
      }
    }
    for (const cell of ring) {
      if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx > bounds.gx1 || cell.gy > bounds.gy1)) continue;
      if (cellOccupied(cell, occupants, moverFootprint)) continue;
      if (cost && !(cost(cell) < Infinity)) continue;
      if (radius > 0) {
        const path = findPath(start, cell, walls, bounds, 20000, moverFootprint, cost);
        if (!path || path.length - 1 > speedSquares) continue;
      }
      return cell;
    }
  }
  return null;
}

// --- #1422: Overwhelming Light (counteractEffect) ---------------------------

/**
 * #1878: Cover Fire's duck decision. The target decides before the Strike is rolled, through the reaction decision
 * plumbing (an NPC target by the hybrid decision with the 5 s agent request, a player-character target by the
 * Use/Decline card). It is not a reaction and spends none. Every fallback declines: a timeout, no answer, a closed
 * card, no connected owner or a service failure means no duck. Never throws. Returns `{ ducked, source }` where
 * `source` is the decision's own (`model`, `player`, `timeout`, `declined`, `fallback`) or `"none"` (no decision
 * was reached, for example a player target with no connected owner).
 */
export async function askCoverFireDuck(combat, gunslinger, target, { hasCover = false, deps = {} } = {}) {
  if (!target || target.isDefeated || !target.token) return { ducked: false, source: "none" };
  let source = "none";
  try {
    const ran = await resolveReactions(
      combat,
      { trigger: "coverFire", mover: gunslinger, subject: target, options: [coverFireDuckOption({ gunslinger, target, hasCover })] },
      async () => ({ performed: true }),
      { ...deps, onDecision: (decision) => { source = decision?.source ?? "none"; } },
    );
    return { ducked: ran.length > 0, source };
  } catch (err) {
    console.warn(`${MODULE_ID} | #1878: the Cover Fire duck decision failed; no duck:`, err?.message ?? err);
    return { ducked: false, source };
  }
}

/**
 * #931: the defensive reactions (`acBonus` / `damageReduction`) `reactor`
 * could use against `attacker` for `trigger` -- the shared gates
 * (agent-controlled, not defeated, reaction unused this round, observed
 * the attacker) plus each row's own: Swat Projectile only against a
 * physical ranged attack; Shield Block only with a raised, unbroken,
 * undestroyed shield (PF2e's own requirement -- `applyDamage` refuses a
 * shield block otherwise). `ctxBase` carries the trigger's numbers.
 */
export function collectDefensiveReactionOptions(combat, reactor, attacker, trigger, ctxBaseIn) {
  // #1386: `allowPlayers` is a collector flag, not trigger data.
  const { allowPlayers = false, ...ctxBase } = ctxBaseIn ?? {};
  if (!isReactionActor(reactor, { allowPlayers, sourceIsAi: isAiSource(attacker) })) return [];
  if (reactor.isDefeated || !reactor.actor) return [];
  if (getReactionUsed(combat, reactor.id, combat.round)) return [];
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  if (attacker && !canTargetState(stateFor(matrix, attacker.id, reactor.id))) return [];
  const options = [];
  for (const { def, item } of reactionItemsFor(reactor.actor)) {
    if (!def.triggers.includes(trigger)) continue;
    if (def.requiresPhysicalRanged && !ctxBase.isPhysicalRanged) continue;
    if (def.requiresStrike && !ctxBase.isStrike) continue; // #1880: Hit the Dirt! answers a Strike, not a spell attack
    // #1887: Shell Block -- "a creature adjacent to [it] targets it with a melee attack".
    if (def.requiresAdjacentMelee && !(ctxBase.isMelee === true && attacker?.token && reactor.token && tokensAdjacent(reactor, attacker, combat.scene?.grid?.size ?? 100))) continue;
    // #962: Nimble Dodge's requirement -- "you are not encumbered".
    if (def.requiresNotEncumbered && isEncumbered(reactor.actor)) continue;
    const ctx = { ...ctxBase, item };
    if (def.leapProne) {
      // #1880: Hit the Dirt!'s Leap, planned now so the policy knows whether the reactor can move at all.
      const feet = leapReachFeet(reactor.actor.system?.movement?.speeds?.land?.value ?? reactor.actor.system?.attributes?.speed?.value);
      ctx.leapCell = planLeapMove(combat, reactor, { awayFrom: attacker, maxFeet: feet })?.cell ?? null;
    }
    if (def.kind === "damageReduction") {
      const shield = reactor.actor.attributes?.shield;
      if (!shield?.raised || shield.broken || shield.destroyed) continue;
      if (barrierShieldActive(reactor.actor)) continue; // #3984: Shield modified into a Barrier Shield: "You can't use the Shield Block reaction"
      ctx.shieldHardness = shield.hardness ?? 0;
      ctx.shieldName = shield.name ?? "shield";
    }
    if (def.kind === "damageGrapple") {
      // #1022: Electric Reflexes -- needs electricity damage and an adjacent
      // opponent (the attacker when adjacent, else the most hurt).
      const gridSize = combat.scene?.grid?.size ?? 100;
      const adjacent = combatantOpponents(combat, reactor)
        .filter((o) => o.actor && tokensAdjacent(reactor, o, gridSize))
        .sort((a, b) => (a.id === attacker?.id ? -1 : 0) - (b.id === attacker?.id ? -1 : 0) || byHpThenId(a, b));
      ctx.takesElectricity = damageTypesInclude(ctxBase.damageTypes);
      ctx.adjacentOpponentId = adjacent[0]?.id ?? null;
      ctx.reactorHp = reactor.actor.system?.attributes?.hp?.value ?? 0;
    }
    options.push({ reactor, def, ctx });
  }
  return options;
}

/**
 * #931: executes an AC-bonus reaction (Wing Deflection, Ghost Dodge, Swat
 * Projectile) against a resolved attack -- the policy already confirmed the
 * bonus turns the hit into a miss. PF2e bakes an attack's degree of success
 * into its chat card at roll time (CheckRoll), so the card is not rewritten:
 * the reaction is recorded (economy, plus `reactionAttackMisses` keyed by
 * the attack message so the paired damage roll is skipped) and announced.
 * Returns `{ turnedToMiss, newOutcome }`.
 */
export async function executeAcBonusReaction(combat, chosen, attacker, decision, { attackMessageId = null } = {}) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  // #1880: Hit the Dirt! Leaps (the movement is the +2 AC), then lands Prone "regardless of whether or not the
  // triggering attack hits" and even if the Leap itself could not be made.
  if (def.leapProne) {
    try {
      if (ctx.leapCell) await walkLeapMove(combat, reactor, { cell: ctx.leapCell });
      if (!actorHasCondition(reactor.actor, "prone")) await reactor.actor.increaseCondition("prone");
    } catch (err) {
      console.error(`${MODULE_ID} | #1880: ${reactor?.name}'s ${def.label} Leap or fall failed:`, err?.message ?? err);
    }
  }
  const newOutcome = degreeOfSuccess(Number(ctx.rollTotal), Number(ctx.dcValue) + def.acBonus, ctx.natural);
  if (attackMessageId) {
    const misses = combat.getFlag(MODULE_ID, "reactionAttackMisses") ?? {};
    await combat.setFlag(MODULE_ID, "reactionAttackMisses", {
      ...misses,
      [attackMessageId]: { reactorId: reactor.id, defId: def.id, round: combat.round },
    });
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content = game.i18n.format(def.kind === "allyAcBonus" ? "PF2EDC.Dungeon.Combat.ReactionAllyAcBonusChat" : "PF2EDC.Dungeon.Combat.ReactionAcBonusChat", {
    name: esc(reactor.name),
    reaction: esc(def.label),
    bonus: def.acBonus,
    attacker: esc(attacker?.name ?? "the attacker"),
    ally: esc(ctx.allyName ?? "an ally"), // #1880
  });
  const numbers = `Attack ${ctx.rollTotal} vs AC ${ctx.dcValue} -> ${ctx.dcValue + def.acBonus} (+${def.acBonus} circumstance).`;
  await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, numbers)) });
  return { turnedToMiss: true, newOutcome };
}

/**
 * #931: AC-bonus reactions against an attack this module rolled itself (an
 * AI attacker's Strike) -- automatic in every mode (spec: the module owns
 * this attack). Returns the outcome the rest of the Strike resolves with:
 * the reaction's adjusted degree when one turned the hit into a miss, else
 * `outcome` unchanged. Never throws.
 * #2919: `ctxOverrides` (optional) is merged over the message-derived context; the Elemental Blast passes `{ isStrike: false,
 * isMelee, isPhysicalRanged }` because a blast has no Strike and is physical only for a physical damage type. Strike callers pass none.
 */
export async function applyTargetedByAttackReactions(combat, attacker, target, attackMessage, outcome, ctxOverrides = null) {
  if (!isHitOutcome(outcome)) return outcome;
  try {
    let current = outcome;
    if (target?.getFlag?.(MODULE_ID, "agentControlled")) {
      const options = collectDefensiveReactionOptions(
        combat,
        target,
        attacker,
        "targetedByAttack",
        { ...attackReactionContext(attackMessage, outcome), ...ctxOverrides },
      );
      if (options.length) {
        const ran = await resolveReactions(
          combat,
          { trigger: "targetedByAttack", mover: attacker, options },
          (chosen, decision) => executeAcBonusReaction(combat, chosen, attacker, decision),
        );
        current = ran.find((r) => r.result?.turnedToMiss)?.result.newOutcome ?? outcome;
      }
    }
    // #1880: an ally's AC-bonus reaction (Deflecting Shot) when the hit still stands. The numbers are the attack's own,
    // so the policy judges the +2 against the roll as made.
    if (isHitOutcome(current)) {
      const allyOptions = collectAllyAcBonusOptions(combat, attacker, target, { ...attackReactionContext(attackMessage, current), ...ctxOverrides });
      if (allyOptions.length) {
        const ran = await resolveReactions(
          combat,
          { trigger: "allyTargetedByAttack", mover: attacker, options: allyOptions },
          (chosen, decision) => executeAcBonusReaction(combat, chosen, attacker, decision),
        );
        current = ran.find((r) => r.result?.turnedToMiss)?.result.newOutcome ?? current;
      }
    }
    return current;
  } catch (err) {
    console.error(`${MODULE_ID} | #931: AC-bonus reaction check failed:`, err?.message ?? err);
    return outcome;
  }
}

/**
 * #2312: the free squares within `reactor`'s horn reach that `target` could be tossed to: in the scene, unoccupied, not forbidden, and
 * in the reactor's line of sight (a wall between them rules a square out). `reachSquares` is the horn's reach.
 */
export function tossFreeCells(combat, reactor, target, reachSquares) {
  const ctx = forcedMoveContext(combat, reactor, target);
  const gridSize = ctx.gridSize;
  const from = tokenCell(reactor.token, gridSize);
  return tossCellsInReach(from, tokenCell(target.token, gridSize), reachSquares).filter((c) => {
    const b = ctx.bounds;
    if (b && (c.gx < b.gx0 || c.gx > b.gx1 || c.gy < b.gy0 || c.gy > b.gy1)) return false;
    if (cellOccupied(c, ctx.occupants, ctx.moverFootprint)) return false;
    if (ctx.isForbidden?.(c)) return false;
    return hasLineOfSight(combat, reactor.token, { x: c.gx * gridSize, y: c.gy * gridSize, width: 1, height: 1 });
  });
}

/**
 * #962: the champion ally-protection reactions (Retributive Strike, Flash of
 * Grandeur) available when `attacker` is about to damage `target`: every
 * agent-controlled, not-defeated champion on the target's side, other than
 * the target, with an unused reaction, who observed the attacker, with the
 * target inside the champion's aura (and itself within it). A Strike-bearing
 * row (`counterStrike`) carries the ready melee Strike in reach as
 * `ctx.actionSlug` (absent when the enemy is out of reach -- the resistance
 * still applies).
 */
export function collectAllyProtectionOptions(combat, attacker, target, { allowPlayers = false, allowNpc = false } = {}) {
  // #1030: the damaged target itself is a candidate for the self-trigger rows
  // (Iron Command) only; every other reactor for the ally rows.
  // #1887: `allowNpc` admits an NPC reactor for the rows that opt in (`npcReactor`); each damage seam sets it.
  return collectChampionOptions(combat, attacker, target, { allowPlayers, allowNpc, trigger: "enemyDamagesAlly", includeSelf: true });
}

/** #1030: Liberating Step's grab/restrain trigger -- the same gates as the
 * damage collector, rows listing `enemyGrabsAlly` only, and the ally is
 * freeable by definition (the grab was just recorded). */
export function collectAllyGrabOptions(combat, grabber, target, { allowPlayers = false } = {}) {
  return collectChampionOptions(combat, grabber, target, { allowPlayers, trigger: "enemyGrabsAlly" });
}

/**
 * #1421: the Fast Swallow options (a reactorGrabs `useAbility` def) `grabber` has for having just
 * Grabbed `target` with `limb`: the reactor needs an unspent reaction and a reviewed Swallow Whole
 * item that swallowCandidate accepts for exactly this target (it enforces the live grab, the size and
 * capacity rules and the reviewed table). The grab is stored before the observers run, so the record
 * is readable here. Async because swallowCandidate loads the table.
 */
export async function collectFastSwallowOptions(combat, grabber, target, limb) {
  if (!grabber?.actor || !grabber.token || !target?.token || grabber.isDefeated || target.isDefeated) return [];
  if (!isReactionActor(grabber)) return [];
  if (getReactionUsed(combat, grabber.id, combat.round)) return [];
  if (!combatantOpponents(combat, grabber).some((c) => c.id === target.id)) return [];
  const options = [];
  for (const { def, item } of reactionItemsFor(grabber.actor)) {
    if (!def.derived || def.triggers[0] !== "reactorGrabs" || def.shape !== "useAbility") continue;
    if (def.useAbility?.ability !== "swallowWhole") continue;
    const wanted = def.triggerParams?.limb ?? null;
    if (wanted && String(limb ?? "").toLowerCase() !== wanted) continue;
    for (const swallowItem of actorActionItems(grabber.actor)) {
      const live = await swallowCandidate(combat, grabber, swallowItem);
      if (!live) continue;
      if (live.target.id === target.id) {
        options.push({ reactor: grabber, def, ctx: { item, swallowItem, actionSlug: null, attackTotal: null, dcValue: null, natural: null, outcome: null } });
      }
      break;
    }
  }
  return options;
}

/**
 * #931: an AC-bonus reaction (Wing Deflection, Ghost Dodge, Swat
 * Projectile) against a human player's Strike on an agent-controlled
 * creature. The system rolled and posted the attack, so this runs after it
 * resolved (spec): when the reaction's bonus would turn the hit into a miss
 * the reaction is used -- automatically with no human GM (a hosted GM-less
 * run), through a one-click GM-confirm card when a human GM runs the table
 * -- and the paired damage roll is skipped (`handleManualStrikeDamage`).
 * AI attackers' own Strikes resolve this inline in `rollAndApplyStrike*`.
 * Active GM only; registered against `createChatMessage` in module.mjs.
 */
export async function handleAttackRollForReactions(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" || context.action !== "strike") return;
  if (!isHitOutcome(context.outcome)) return;
  const targetTokenId = context.target?.token?.split(".").pop();
  if (!targetTokenId) return;
  const found = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: an unlinked player's Strike has no speaker.token
  if (!found) return;
  const { combat, combatant: attacker } = found;
  const target = combatantForTokenId(combat, targetTokenId); // #3495
  if (!attacker || attacker.isDefeated || !target) return;
  if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;

  const work = (async () => {
    const options = collectDefensiveReactionOptions(
      combat,
      target,
      attacker,
      "targetedByAttack",
      attackReactionContext(message, context.outcome),
    );
    if (!options.length) return;
    const mode = defensiveReactionMode({ attackerIsPlayerDriven: true, gmLess: isGmLessCombat(combat) });
    await resolveReactions(combat, { trigger: "targetedByAttack", mover: attacker, options }, (chosen, decision) =>
      mode === "automatic"
        ? executeAcBonusReaction(combat, chosen, attacker, decision, { attackMessageId: message.id })
        : postReactionConfirmCard(combat, chosen, attacker, decision, { attackMessageId: message.id }),
    );
  })().catch((err) =>
    console.error(`${MODULE_ID} | #931: attack-roll reaction check failed:`, err?.message ?? err),
  );
  if (message.id) attackReactionsInFlight.set(message.id, work);
  try {
    await work;
  } finally {
    if (message.id) attackReactionsInFlight.delete(message.id);
  }
}

/** Why an allowed Drain Soul / Trap Soul can no longer run, or null when it still can. */
export function soulStaleReason(combat, combatant, rec) {
  const target = combatantById(combat, rec.targetId);
  if (!target || target.isDefeated) return "the target is no longer in the fight";
  if (soulPolicyFor(combat, target.actor, rec.abilitySlug) === "hide") return "the setting no longer allows it";
  const item = actorActionItems(combatant?.actor).find((i) => actionItemSlug(i) === rec.abilitySlug);
  const descriptor = item ? parseSelfAbility(item) : null;
  if (!descriptor) return "the ability is no longer available";
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).some((t) => t.combatant.id === rec.targetId);
  return found ? null : "the target is no longer dying or in reach";
}

export const __test__npcSelfRequirementHolds = (...args) => npcSelfRequirementHolds(...args);

export const __test__applyTargetedByAttackReactions = (...args) => applyTargetedByAttackReactions(...args); // #1880

// #1069: movement-occupancy seams for the mounted-rider tests.
export const __test__otherCombatantFootprints = (...args) => otherCombatantFootprints(...args);

export const __test__movementBlockedEdges = (...args) => movementBlockedEdges(...args);

/** #910/#914: the self-effect vocabulary category, on character actors only
 * (NPC abilities are #915). #914 replaced #910's stances+Rage allowlist with
 * a derived filter: any one-action/free item with a resolvable selfEffect,
 * kept by #910's per-turn gates (excluded traits, cost, frequency, the
 * item's own unresolved ChoiceSet, Rage's Fatigued requirement, already
 * active), the linked effect's own safety checks (isUnsafeSelfEffect) and
 * the reviewed SELF_EFFECT_DENYLIST. Scans both itemTypes.action and
 * itemTypes.feat (the system's own self-effect marker lives on both).
 * Returns plain `{itemId, slug, name, cost, replacesStance, traits,
 * effectSummary, durationLabel, frequencyLabel}` entries for
 * agent-candidates.mjs's buildFeatVocabulary, sorted by relevance tier
 * (stable, so ties keep item order) and capped. Any item whose data can't
 * be read is excluded, never defaulted to available. */
export async function computeSelfEffectVocabularyEntries(actor, actionsRemaining, { turnState = null } = {}) {
  if (actor?.type !== "character") return [];
  const scored = [];
  const items = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  for (const item of items) {
    try {
      const selfEffect = item.system?.selfEffect;
      if (!selfEffect?.uuid) continue;
      const traits = item.system?.traits?.value ?? [];
      const isStance = traits.includes("stance");
      if (SELF_EFFECT_DENYLIST.has(item.slug)) continue;
      if (traits.some((t) => FEAT_EXCLUDED_TRAITS.has(t))) continue;
      const cost = featActionCost(item);
      if (cost === null || cost > actionsRemaining) continue;
      if (!isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) continue; // #3335: a PT1M/PT10M/PT1H use refills by the world clock (#3338)
      if (hasUnresolvedChoiceSet(item)) continue;
      // Rage's own requirement: "You aren't Fatigued or raging."
      if (item.slug === "rage" && actorHasCondition(actor, "fatigued")) continue;
      const effect = await fromUuid(selfEffect.uuid);
      if (!effect) continue;
      // #991: the reviewed choice/Off-Guard-grant feats take their own path.
      const choiceConfig = CHOICE_EFFECT_ALLOWLIST[item.slug];
      if (choiceConfig) {
        // #3315: the feat's own Requirements (closed set; unparsable or unmet = not offered).
        if (choiceConfig.requiresFeatRequirements) {
          const requirements = parseFeatRequirements(item.system?.description?.value);
          if (!requirements || !requirements.every((p) => npcSelfRequirementHolds(p, actor, []))) continue;
        }
        if (battleFormGuardRefuses(actor, choiceConfig, tokenDocOf(actor))) continue; // #3316: no second battle form; Worm Form's 3x3 space
        scored.push(...(await choiceSelfEffectEntries(actor, item, effect, choiceConfig, { cost, isStance, turnState })));
        continue;
      }
      const rules = effect.system?.rules ?? [];
      const duration = effect.system?.duration;
      const targetDependence = classifyTargetEffect(rules, effect.system?.slug);
      if (isUnsafeSelfEffect(rules, duration, targetDependence)) {
        noteHiddenForChoice(actor, item, rules, duration); // #3147: name a feat hidden only for its choice
        continue;
      }
      // #946: the target-conditional effects #914 used to exclude are
      // admitted only when their own Requirements hold (Point Blank
      // Stance's ranged weapon, Spell Parry's free hand); a requirement
      // outside the closed set excludes the item.
      if (targetDependence === "targetConditional") {
        const requirements = parseFeatRequirements(item.system?.description?.value);
        if (!requirements || !requirements.every((p) => npcSelfRequirementHolds(p, actor, []))) continue;
      }
      if (actorAlreadyHasEffectFrom(actor, item, effect.slug)) continue;
      // #2587: Mountain Stance's "unarmored and touching the ground" (the feat text must still match the pinned hash).
      const mountain = isMountainStance(item) ? mountainStanceRequirement(actor, tokenDocOf(actor)) : null;
      if (mountain?.ok === false) continue;
      const mountainNote = mountain?.ok === null ? mountainStanceNote(mountain) : "";
      const replacesStance = isStance ? await findActiveStanceEffectId(actor) : null;
      scored.push({
        tier: effectRelevanceTier(rules),
        entry: {
          itemId: item.id,
          slug: item.slug,
          name: item.name,
          cost,
          replacesStance,
          traits: featGatingTraits(item),
          effectSummary:
            (targetDependence === "targetConditional"
              ? `${summarizeEffect(rules)} (conditional on the roll's target)`
              : summarizeEffect(rules)) + (mountainNote ? ` (${mountainNote})` : ""),
          durationLabel: effectDurationLabel(duration),
          frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
        },
      });
    } catch (err) {
      console.warn(`#910: skipping unreadable feat item ${item?.name ?? item?.id}:`, err.message);
    }
  }
  scored.sort((a, b) => a.tier - b.tier);
  const entries = scored.slice(0, vocabularyCap(SELF_EFFECT_VOCABULARY_CAP)).map((s) => s.entry);
  const takeCover = takeCoverEntry(actor, actionsRemaining); // #3339: a basic action, no actor item behind it
  return takeCover ? [...entries, takeCover] : entries;
}

/** #1064: the Drain Soul / Trap Soul entries (one per eligible dying target);
 * Trap Soul additionally needs an unspent gem. #1188: each (ability, target)
 * pair goes through the soul-ability policy -- `hide` drops it, `confirm`
 * keeps it marked `needsConfirm` (the executor holds it for a GM card). */
export function dyingEntries(combat, combatant, descriptor, base) {
  if (descriptor.family === "dyingTrap" && !(readTrapSoulGems(combatant.actor, globalThis.game?.time?.worldTime, descriptor.params.gems).used < descriptor.params.gems)) return [];
  const entries = [];
  for (const t of resolveDyingTargets(combat, combatant, descriptor)) {
    const policy = soulPolicyFor(combat, t.combatant.actor, base.slug); // #2144: Soul Feeding goes through the gate too (it was exempt, #1685)
    if (policy === "hide") continue;
    const summary = describeNpcSelfAbility(descriptor, { targetName: t.combatant.name ?? t.combatant.actor?.name ?? t.combatant.id, side: t.side, dying: t.dying });
    entries.push({
      ...base,
      family: descriptor.family,
      targetId: t.combatant.id,
      affectedIds: [t.combatant.id],
      stakes: dyingStakes(descriptor),
      dyingScore: dyingTargetScore(t.dying, t.doomed),
      summary: policy === "confirm" ? `${summary} -- requires GM confirmation` : summary,
      ...(policy === "confirm" ? { needsConfirm: true } : {}),
    });
  }
  return entries;
}

/** #1063: the Necro Puppeteer entries (one per legal subject). */
export function puppeteerEntries(combat, combatant, descriptor, base) {
  return resolvePuppeteerSubjects(combat, combatant, descriptor.params).map((r) => ({
    ...base,
    family: "corpseMoveBlast",
    targetId: r.subject.id,
    summary: describeNpcSelfAbility(descriptor, { blast: { enemies: r.enemies, allies: r.allies } }),
  }));
}

/** #1063: the corpses `combatant` could Ravenous Repast right now: within
 * its melee reach, dead no longer than the window, with the required trait
 * and level in life, not already fed on by it, never its own, and only when
 * it has the named Strike. Youngest first. */
export function eligibleRepastCorpses(combat, combatant, descriptor, slug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  if (!npcStrikeActions(combatant.actor, params.strike, gridDistanceFt).length) return [];
  const eater = combatant.token?.uuid ?? combatant.actor?.uuid;
  return corpsesNear(Array.from(combat.scene?.tokens ?? []), combatant.token, {
    withinFeet: npcMeleeReachFeet(combatant.actor),
    maxAgeSeconds: params.windowSeconds,
    now: globalThis.game?.time?.worldTime,
    gridSize,
    gridDistanceFt,
    allowNonFlesh: true,
    measure: (snapshot, from) => pf2eDistanceFeet(snapshot, from, gridSize, gridDistanceFt) / gridDistanceFt,
  }).filter(
    (c) =>
      c.tokenId !== combatant.token?.id &&
      (c.record.traits ?? []).includes(params.requiredTrait) &&
      Number(c.record.level) >= params.minLevel &&
      !isConsumedBy(c.record, eater, slug),
  );
}

export function repastEntries(combat, combatant, descriptor, base) {
  return eligibleRepastCorpses(combat, combatant, descriptor, base.slug).map((corpse) => ({
    ...base, family: "corpseStrikeTransform", targetId: corpse.tokenId, summary: describeNpcSelfAbility(descriptor),
  }));
}

/** #1063: Font of Death's entries -- the synthetic 1-action release while an
 * infusion is live (offered only when the burst favors us), otherwise one
 * infuse entry per eligible corpse (3 actions). */
export function fontEntries(combat, combatant, descriptor, item, base, actionsRemaining) {
  const infusion = readInfusedCorpse(combatant.actor, combat.scene, globalThis.game?.time?.worldTime);
  if (infusion) {
    if (actionsRemaining < 1) return [];
    const token = Array.from(combat.scene?.tokens ?? []).find((t) => t.id === infusion.tokenId);
    const counts = burstCounts(combat, combatant, token, descriptor.params.area.feet);
    if (!(counts.enemies - counts.allies > 0)) return [];
    return [{
      ...base, family: "corpseRelease", slug: `${base.slug}-release`, cost: 1, targetId: infusion.tokenId,
      summary: describeNpcSelfAbility({ family: "corpseRelease", params: descriptor.params }, { blast: counts }),
    }];
  }
  if (descriptor.cost > actionsRemaining) return [];
  return eligibleFontCorpses(combat, combatant, descriptor, base.slug).map((corpse) => ({
    ...base, family: "corpseInfuse", targetId: corpse.tokenId, summary: describeNpcSelfAbility(descriptor),
  }));
}

/** #1104: the deps area-move.mjs's chooser and executors need, bound to this
 * combat and `source` (the aura bearer). */
export function areaMoveDeps(combat, source, radiusFeet) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const opponentIds = new Set(combatantOpponents(combat, source).map((c) => c.id));
  const allyIds = new Set(combatantAllies(combat, source).map((c) => c.id));
  const friends = [source, ...combatantAllies(combat, source)];
  const tokenAt = (cell, member) => ({ x: cell.gx * gridSize, y: cell.gy * gridSize, width: member.token?.width ?? 1, height: member.token?.height ?? 1 });
  return {
    gridSize,
    gridFeet,
    distanceFeet: (a, b) => pf2eDistanceFeet(a, b, gridSize, gridFeet),
    isAlly: (_s, other) => allyIds.has(other.id),
    isEnemy: (_s, member) => opponentIds.has(member.id),
    cellOf: (member) => tokenCell(member.token, gridSize),
    // "directly away": the straight, eight-way push (planStraightPush; pushTokenAway shares it, #1631).
    planPush: (src, member, feet) => planStraightPushDestination(combat, src, member, feet),
    context: forcedMoveContext,
    adjacentToFriendly: (cell, member) =>
      friends.some((f) => f.id !== member.id && f.token && chebyshevSquares(tokenAt(cell, member), f.token, gridSize) <= MELEE_REACH_SQUARES),
    inAura: (cell, member) => pf2eDistanceFeet(source.token, tokenAt(cell, member), gridSize, gridFeet) <= radiusFeet,
    isHazardCell: (cell, member) => isHazardCellFor(combat, cell, member),
    isRangedAttacker: (combatant) => (combatant.actor?.system?.actions ?? []).some((a) => isRangedStrike(a)),
  };
}

/**
 * #1104: the Hurricane Blast entries `combatant` can use now -- one per
 * ready ability, naming the best direction (push away / orbit clockwise /
 * orbit counterclockwise) and how many enemies and allies it moves. An
 * ability is not offered when its cost does not fit, its once-per-round use
 * is spent (PF2e's own frequency refresh restores it at the creature's turn
 * start), it is recharging, nobody is in the aura, or no direction is a net
 * gain (area-move.mjs's chooseAreaMove). Never throws.
 */
export function computeAreaMoveEntries(combat, combatant, actionsRemaining) {
  const entries = [];
  if (combatant?.actor?.type !== "npc") return computeHeldEscapeEntries(combat, combatant, actionsRemaining); // #2959: the held-creature Escape is not npc-only
  for (const item of actorActionItems(combatant.actor)) {
    try {
      const d = parseSaveAbility(item);
      if (d?.family !== "areaMove") continue;
      if (d.areaMove.kind === "solidifyMist") {
        const entry = solidifyMistEntry(combat, combatant, item, d, actionsRemaining);
        if (entry) entries.push(entry);
        continue;
      }
      if (d.areaMove.kind === "entanglingRune") {
        const entry = entanglingRuneEntry(combat, combatant, item, d, actionsRemaining);
        if (entry) entries.push(entry);
        continue;
      }
      if (d.areaMove.kind !== "hurricaneBlast") continue;
      if (d.cost > actionsRemaining) continue;
      const uses = d.frequency?.value;
      if (d.frequency && !(typeof uses === "number" && uses > 0)) continue;
      const slug = actionItemSlug(item);
      if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
      const radiusFeet = d.shape.distanceFeet;
      const deps = areaMoveDeps(combat, combatant, radiusFeet);
      const { members, notes } = affectedSetInAura(combat, combatant, {
        radiusFeet,
        excludeTraits: d.areaMove.targeting.excludeTraits,
        includeAllies: d.areaMove.targeting.includeAllies,
        ...deps,
      });
      for (const note of notes) console.warn(`${MODULE_ID} | #1104: ${item.name}: ${note}`);
      if (!members.length) continue;
      const best = chooseAreaMove({ combat, source: combatant, set: members, options: d.areaMove.choice, feet: d.areaMove.feet, deps });
      if (!best) continue;
      entries.push({
        type: "areaMove",
        itemId: item.id,
        slug,
        name: item.name,
        cost: d.cost,
        option: best.option,
        descriptorKey: d.areaMove.kind,
        affectedIds: members.filter((m) => deps.isEnemy(combatant, m)).map((m) => m.id),
        summary: `${areaMoveSummary(item.name, best)} (${d.save} DC ${d.dc} to avoid it, ${d.areaMove.feet} ft)`,
      });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1104: skipping unreadable area-move item ${item?.name ?? item?.id}:`, err?.message);
    }
  }
  entries.push(...computeHeldEscapeEntries(combat, combatant, actionsRemaining));
  return entries;
}

/**
 * #1104 / #1611 / #1663 / #1421 / #2382: what a HELD creature can do about it -- Escape the mist, a rune, a web or an ended-by effect such as
 * Hair Snare (1 action each), an Interact toward an ended-by effect, Escape a swallower. Whatever the actor's type: a character-type AI hero is
 * held like an npc is (#2959). Never throws on a missing actor; `[]` when the creature is not held or has no action left.
 */
export function computeHeldEscapeEntries(combat, combatant, actionsRemaining) {
  const entries = [];
  if (!combatant?.actor) return entries;
  if (actionsRemaining >= 1) {
    // #2968: a critical failure of any Escape bars every Escape until the creature's next turn; an Interact is not an Escape.
    const barred = escapeBlockedThisRound(combat, combatant.id);
    // #1104: a creature held by Solidify Mist may Escape (1 action).
    if (!barred) for (const c of escapeMistCandidates(combatant, mistDeps(combat))) entries.push({ ...c, itemId: null, descriptorKey: "escapeMist" });
    // #1611: a creature held by an Entangling Rune may Escape too (1 action).
    if (!barred) for (const c of escapeRuneCandidates(combatant, runeDeps(combat))) entries.push({ ...c, itemId: null, descriptorKey: "escapeRune" });
    // #1663: a creature caught in a Flash Web may Escape the web (1 action).
    if (!barred) for (const c of escapeWebCandidates(combatant, webDeps(combat))) entries.push({ ...c, itemId: null, descriptorKey: "escapeWeb" });
    // #2382: an Interact toward an ended-by effect on this creature, or on an adjacent ally of it (1 action).
    for (const c of endedByInteractCandidates(combat, combatant, { combatantAllies, pf2eDistanceFeet })) entries.push({ ...c, itemId: null, descriptorKey: "endedByInteract" });
    // #1421: a swallowed creature may Escape from inside the swallower (1 action).
    if (!barred) for (const c of swallowEscapeCandidates(combatant, { combat })) entries.push({ ...c, itemId: null, descriptorKey: "escapeSwallow" });
    // #2738: an attached creature on this one may be Escaped (1 action each, an AI host only).
    if (!barred) for (const c of escapeAttachCandidates(combatant, { combat })) entries.push({ ...c, itemId: null, descriptorKey: "escapeAttach" });
    // #2968: a creature held by a recorded grab may Escape each holder (1 action, an AI creature only).
    if (!barred) for (const c of escapeGrabCandidates(combatant, { combat })) entries.push({ ...c, itemId: null, descriptorKey: "escapeGrab" });
  }
  return entries;
}

/** The Entangling Rune candidate: offered when the ability is ready, no rune
 * of this dragon is up and some enemy within the stated range (with line of
 * sight) can be caught: the burst is centred on the enemy whose 10 ft burst
 * catches the most enemies and no ally (none when allies would be caught). */
export function entanglingRuneEntry(combat, combatant, item, d, actionsRemaining) {
  if (d.cost > actionsRemaining) return null;
  const slug = actionItemSlug(item);
  if (!isAbilityRecharged(combat, combatant.id, slug)) return null;
  if (d.frequency && !(d.frequency.value > 0)) return null;
  const sourceTokenId = combatant.token?.id ?? combatant.tokenId ?? null;
  if (findZones(combat.scene, { sourceTokenId, itemKey: `${slug}|${combatant.id}` }).length) return null;
  const { distanceFeet: burstFeet, rangeFeet } = d.shape;
  const deps = areaMoveDeps(combat, combatant, burstFeet);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const enemies = combatantOpponents(combat, combatant);
  const allies = combatantAllies(combat, combatant);
  let best = null;
  for (const center of enemies) {
    if (deps.distanceFeet(combatant.token, center.token) > rangeFeet || !combatantsSee(combat, combatant, center)) continue;
    const caught = enemies.filter((e) => deps.distanceFeet(center.token, e.token) <= burstFeet).length;
    const friends = allies.filter((a) => deps.distanceFeet(center.token, a.token) <= burstFeet).length;
    if (friends > 0 || caught < 1) continue;
    if (!best || caught > best.caught || (caught === best.caught && String(center.id) < String(best.center.id))) best = { center, caught };
  }
  if (!best) return null;
  const point = tokenCenter(best.center.token, gridSize);
  return {
    type: "entanglingRune",
    itemId: item.id,
    slug,
    name: item.name,
    cost: d.cost,
    descriptorKey: d.areaMove.kind,
    center: { x: point.x, y: point.y },
    affectedIds: enemies.filter((e) => deps.distanceFeet(best.center.token, e.token) <= burstFeet).map((e) => e.id),
    summary: `${item.name}: a ${burstFeet} ft trapping rune near ${best.center.name ?? best.center.id} that holds one creature that enters or ends its turn in it (${d.save} DC ${d.dc})`,
  };
}

/** #1611: module.mjs's renderChatMessageHTML hook -- the rune card's "Remove
 * rune (Interact)" button. The GM acts directly; a player's click is relayed
 * to the active GM client with the player's controlled token. */
export function bindRuneCardButton(message, html) {
  bindRuneCard(message, html, {
    request: async ({ sceneId, regionId }) => {
      if (game.user?.isGM) {
        const scene = game.scenes?.get?.(sceneId);
        const result = await interactRemoveRune({ scene, regionId, token: null, isGM: true }, runeInteractDeps(scene));
        if (!result.ok) ui.notifications?.warn?.(result.text);
        return;
      }
      const tokenId = canvas?.tokens?.controlled?.[0]?.document?.id ?? null;
      if (!tokenId) return ui.notifications?.warn?.("Select your token first.");
      game.socket.emit(RUNE_SOCKET, { type: "rune-remove-request", sceneId, regionId, tokenId });
    },
  });
}

/** The Solidify Mist candidate: offered when the ability is ready and a
 * Medium-or-smaller enemy stands in its cloud (its action has no other use
 * that the AI can value) and the cloud is not already up. */
export function solidifyMistEntry(combat, combatant, item, d, actionsRemaining) {
  if (d.cost > actionsRemaining) return null;
  const slug = actionItemSlug(item);
  if (!isAbilityRecharged(combat, combatant.id, slug)) return null;
  if (d.frequency && !(d.frequency.value > 0)) return null;
  const sourceTokenId = combatant.token?.id ?? combatant.tokenId ?? null;
  if (findZones(combat.scene, { sourceTokenId, itemKey: `${slug}|${combatant.id}` }).length) return null;
  const deps = areaMoveDeps(combat, combatant, d.areaMove.zone.distanceFeet);
  const maxRank = areaSizeRank(d.areaMove.singleTargetSave.maxSize);
  const targets = combatantOpponents(combat, combatant).filter(
    (m) => deps.distanceFeet(combatant.token, m.token) <= d.areaMove.zone.distanceFeet && areaSizeRank(areaActorSizeOf(m.actor)) >= 0 && areaSizeRank(areaActorSizeOf(m.actor)) <= maxRank,
  );
  if (!targets.length) return null;
  return {
    type: "solidifyMist",
    itemId: item.id,
    slug,
    name: item.name,
    cost: d.cost,
    descriptorKey: d.areaMove.kind,
    affectedIds: targets.map((m) => m.id),
    summary: `${item.name}: difficult terrain in ${d.areaMove.zone.distanceFeet} ft and one Medium or smaller creature held (${d.save} DC ${d.dc})`,
  };
}

/**
 * #983: the NPC summon/conjure entries (npc-summon-parse.mjs) plus the
 * commands/dismissals for the summoner's live minions `combatant` can use
 * right now -- the Foundry-touching half of the npcSummon vocabulary. NPC
 * actors only. A summon is kept only when its cost fits, frequency uses
 * remain and it isn't recharging; a creature summon also needs a free slot
 * under `maxAlive` unless it replaces the previous one (Summon Steed); an
 * unresolvable creature choice drops that one option. A conjured-object
 * ability is offered once (its state is recorded on the actor). A
 * `commandMinion` entry exists per live minion (one per ability when it
 * directs all of them, as Spider Minions does); `dismissSummon` when the text
 * names Dismissing and a live summon of that item exists. Returns plain
 * entries for npc-summon-vocabulary.mjs's buildNpcSummonVocabulary.
 */
export async function computeNpcSummonEntries(combat, combatant, actionsRemaining) {
  const actor = combatant?.actor;
  if (actor?.type !== "npc") return computeHeldEscapeEntries(combat, combatant, actionsRemaining); // #2959: a held character-type AI hero is offered its Escape too
  const entries = [];
  let api = null;
  const getApi = () => (api ??= makeFoundryApi(combat.scene));
  const items = actorActionItems(actor);
  const parsedByItemId = new Map();

  // #1097: Dismiss for the lasting effects this creature placed on an ally or
  // neutral creature (cost 1, concentrate).
  for (const entry of dismissCandidates(combatant, combat)) {
    if (entry.cost <= actionsRemaining) entries.push(entry);
  }

  // #1743: the free-action early end of a timed self-state (Ectoplasmic Form).
  for (const entry of timedSelfStateCandidates(combat, combatant)) {
    if (entry.cost <= actionsRemaining) entries.push(entry);
  }

  // #1104: Hurricane Blast, with the direction the AI scored best.
  entries.push(...computeAreaMoveEntries(combat, combatant, actionsRemaining));

  for (const item of items) {
    try {
      const d = parseSummonAbility(item);
      if (!d) continue;
      parsedByItemId.set(item.id, d);
      const slug = actionItemSlug(item);
      const live = liveMinionsOf(combat, combatant.id, item.id);
      if (d.shape !== "conjuredObjects" && d.params.dismissable && live.length) {
        entries.push({
          type: "dismissSummon",
          itemId: item.id,
          slug: `dismiss-${slug}`,
          name: `Dismiss ${item.name}`,
          cost: 0,
          summary: `dismisses ${live.map((c) => c.name ?? c.actor?.name).join(", ")} (free)`,
        });
      }
      if (d.cost > actionsRemaining) continue;
      const uses = d.frequency?.value;
      if (d.frequency && !(typeof uses === "number" && uses > 0)) continue;
      if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
      const base = { type: "npcSummon", shape: d.shape, itemId: item.id, name: item.name, cost: d.cost };
      if (d.shape === "conjuredObjects") {
        if (actor.getFlag?.(MODULE_ID, "conjured")?.[item.id]) continue;
        entries.push({ ...base, slug, creatureRef: null, summary: describeNpcSummon(d) });
        continue;
      }
      if (d.shape === "derivedMount") {
        // #1069: Phantom Mount -- gated on the live mount, lockout, room and
        // readable summoner statistics; the base steed must resolve too.
        const ready = mountSummonReadiness(combat, combatant, d);
        if (!ready.ok) continue;
        if (!(await resolveSummonChoice(getApi(), mountBaseChoice(d)))) continue;
        entries.push({ ...base, slug, creatureRef: null, summary: describeNpcSummon(d, { stats: ready.stats }) });
        continue;
      }
      if (d.params.maxAlive != null && !d.params.duration.replacePrevious && live.length >= d.params.maxAlive) continue;
      let refs;
      if (d.shape === "namedCreature") {
        refs = [];
        for (const choice of d.params.choices) {
          const ref = await resolveSummonChoice(getApi(), choice);
          if (ref) refs.push(ref);
        }
      } else {
        refs = await summonSpellCreatures(getApi(), d.params, { spellTable: SUMMON_SPELL_TABLE, restrictions: SUMMON_RESTRICTIONS });
      }
      for (const ref of refs) {
        entries.push({
          ...base,
          slug: `${slug}:${summonSlug(ref.name)}`,
          creatureRef: ref,
          summary: describeNpcSummon(d, { creatureLabel: `${indefiniteArticle(ref.name)} ${ref.name.toLowerCase()}` }),
        });
      }
    } catch (err) {
      console.warn(`#983: skipping unreadable NPC summon item ${item?.name ?? item?.id}:`, err.message);
    }
  }

  // Commands to the summoner's own live minions (PF2e minion trait: it acts
  // only when its summoner spends an action; it then takes 2 actions).
  if (actionsRemaining >= 1) {
    const grouped = new Map();
    for (const minion of liveMinionsOf(combat, combatant.id)) {
      // #1069: a ridden steed takes no turn of its own and is never commanded.
      if (minion.getFlag?.(MODULE_ID, "mountOf")) continue;
      const record = summonRecordOf(minion);
      const d = record ? parsedByItemId.get(record.itemId) : null;
      const name = minion.name ?? minion.actor?.name ?? minion.id;
      if (d?.params?.directsAll) {
        const group = grouped.get(record.itemId) ?? { ids: [], names: [] };
        group.ids.push(minion.id);
        group.names.push(name);
        grouped.set(record.itemId, group);
      } else {
        entries.push({
          type: "commandMinion",
          itemId: record?.itemId ?? null,
          slug: `command-${minion.id}`,
          name: `Command ${name}`,
          cost: 1,
          minionIds: [minion.id],
          summary: `command ${name} (it takes 2 actions)`,
        });
      }
    }
    for (const [itemId, group] of grouped) {
      const item = items.find((i) => i.id === itemId);
      entries.push({
        type: "commandMinion",
        itemId,
        slug: `command-${summonSlug(item?.name ?? itemId)}-all`,
        name: `Command ${item?.name ?? "minions"}`,
        cost: 1,
        minionIds: group.ids,
        summary: `command all ${group.ids.length} (${group.names.join(", ")}); each takes 2 actions`,
      });
    }
  }
  return entries;
}

/** #922/#946: the targeted self-effect vocabulary category (character
 * actors only, like #910/#914's self-effects): every action/feat item with
 * a linked self-effect that resolveTargetedSelfEffectConfig accepts --
 * #922's Hunt Prey / Devise a Stratagem, plus #946's derived marked-target
 * items (Smite, Duelist's Challenge, Size Up) -- kept by #910's per-turn
 * gates (excluded traits, cost, frequency, unresolved ChoiceSet), whose
 * linked effect really carries the bindable TokenMark rule, and whose own
 * Requirements hold (the closed #934/#946 predicate set). One entry per
 * legal target. `opponents` are `{id, name, hasLineOfSight, tokenUuid,
 * distanceFeet, actor}` for the opponents this actor can currently target
 * (stealth matrix already applied). The system ignores TokenMark on an
 * actor with no token on the viewed canvas, so such an actor gets no
 * entries. A concentrate action isn't offered while raging. Per target:
 * "you can see" needs line of sight, "within N feet" the PF2e distance,
 * "non-mindless" a target without the mindless trait, and "see and hear" an
 * actor that isn't deafened. A mark that moves on re-use (Hunt Prey, Smite,
 * Size Up) is never offered against the creature it already marks; any
 * other (Devise a Stratagem, Duelist's Challenge) isn't offered while its
 * mark is active. Devise a Stratagem (#990) is offered once per (target,
 * stratagem): `attack` needs a Strike its d20 can apply to (the only
 * stratagem whose rule does), `skill` always, `defensive` the Defensive
 * Stratagem feat; each entry's `slug` is `devise-a-stratagem:<stratagem>`
 * (the model picks by slug) with `baseSlug`/`stratagem` alongside. Returns
 * plain `{itemId, slug, name, cost, targetId, traits, effectSummary}`
 * entries for buildFeatVocabulary. */
export async function computeTargetedSelfEffectVocabularyEntries(actor, opponents, actionsRemaining, featureCtx = null) {
  if (actor?.type !== "character") return [];
  if (typeof actor.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return [];
  const entries = [];
  const items = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  const effects = actor.itemTypes?.effect ?? [];
  // Rage: "You can't use actions with the concentrate trait unless they also
  // have the rage trait".
  const raging = effects.some((e) => e?.slug === "effect-rage");
  for (const item of items) {
    try {
      const uuid = item?.system?.selfEffect?.uuid;
      if (!uuid) continue;
      const traits = item.system?.traits?.value ?? [];
      if (traits.some((t) => FEAT_EXCLUDED_TRAITS.has(t))) continue;
      if (raging && traits.includes("concentrate") && !traits.includes("rage")) continue;
      const cost = featActionCost(item);
      if (cost === null || cost > actionsRemaining) continue;
      if (!isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) continue; // #3335: a PT1M/PT10M/PT1H use refills by the world clock (Enforce Oath, Strix Vengeance)
      if (hasUnresolvedChoiceSet(item)) continue;
      const effect = await fromUuid(uuid);
      if (typeof effect?.toObject !== "function") continue;
      const source = effect.toObject();
      const config = resolveTargetedSelfEffectConfig(item, source);
      if (!config) continue;
      if (!bindTokenMarkEffect(source, config.markSlug, "probe")) continue;
      // #991: the Perception-check feat's `bonus` ChoiceSet must be one the
      // roll's degree can fill (a single set offering both +1 and +2).
      if (config.perceptionCheck) {
        const legal = legalChoices(source, actor, localizeKey);
        const values = legal?.length === 1 ? legal[0].options.map((o) => o.value) : [];
        if (!values.includes(1) || !values.includes(2)) continue;
      }
      // #992: Requirements that read tracked state (previous Strike, planned
      // course of action, sworn oath) go through featureCtx; absent -> false.
      if (!featRequirementsHold(config.requirements, featureCtx, (p) => npcSelfRequirementHolds(p, actor, opponents ?? []))) continue;
      if (config.needsHearing && actorIsDeafened(actor)) continue;
      const marked = markedTokenUuids(effects, config.markSlug);
      if (!config.exclusiveMark && marked.length > 0) continue;
      const stratagems = config.stratagems
        ? availableStratagems(config, {
            hasFeat: (slug) => actorHasFeatSlug(actor, slug),
            hasStrike: hasStratagemStrike(actor),
          })
        : [null];
      const durationLabel = effectDurationLabel(source.system?.duration);
      const readyStrike = config.toggle ? hasAnyReadyStrike(actor) : false;
      for (const o of opponents ?? []) {
        if (!o.tokenUuid) continue;
        // #1046: a toggleable marked effect is only worth binding when its
        // beneficiary action is plausible against this target.
        if (config.toggle && !toggleBeneficiaryHolds(config.toggle, o, { hasReadyStrike: readyStrike })) continue;
        if (config.requiresSight && o.hasLineOfSight === false) continue;
        if (config.rangeFeet != null && !(o.distanceFeet <= config.rangeFeet)) continue;
        if (config.targetNotMindless && (o.actor?.system?.traits?.value ?? []).includes("mindless")) continue;
        if (config.exclusiveMark && marked.includes(o.tokenUuid)) continue;
        if (!featRequirementsHold(config.requirements, featureCtx, null, o)) continue;
        for (const st of stratagems) {
          entries.push({
            itemId: item.id,
            slug: st ? stratagemPickSlug(item.slug, st.value) : item.slug,
            ...(st ? { baseSlug: item.slug, stratagem: st.value } : {}),
            name: item.name,
            cost,
            targetId: o.id,
            traits: featGatingTraits(item),
            effectSummary: st
              ? stratagemSummary(st.value, o.name)
              : item.slug === "hunt-prey"
                ? `mark prey: +bonuses vs ${o.name}`
                : config.perceptionCheck
                  ? `Perception check vs ${o.name}'s Will DC; on success +1 (critical success +2) circumstance AC and saves vs ${o.name}'s attacks until the end of your next turn, nothing on a failure`
                  : summarizeMarkEffect(source.system?.rules, config.markSlug, o.name, durationLabel) +
                    (config.toggle?.penaltyNote ? ` [${config.toggle.penaltyNote}]` : ""),
          });
        }
      }
    } catch (err) {
      console.warn(`#922: skipping unreadable targeted action ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries.slice(0, vocabularyCap(TARGETED_SELF_EFFECT_VOCABULARY_CAP));
}

/**
 * #1390: the reviewed Gunslinger feats (firearm-state.mjs GUNSLINGER_FEATS) for buildFeatVocabulary's
 * `gunslingerEntries`. `opponents` are the featTargetOpponents; `ctx` is `{ featureCtx, gridDistanceFt,
 * demoralizeImmune(opponent) }` (`featureCtx` carries the wielded firearms; absent means nothing is known, so
 * nothing is offered). Each feat needs its own Requirements to hold and an action cost it can afford:
 *  - Reloading Strike: one entry per (firearm, striking weapon, foe in reach) -- the other hand's one-handed
 *    melee weapon, or an unarmed attack when that hand is empty -- while the firearm has a chamber it can fill
 *    with one Interact;
 *  - Running Reload: one entry per (unloaded weapon, foe it can Stride toward);
 *  - Phalanx Breaker: one entry per (two-handed loaded firearm or crossbow, foe within its first range increment);
 *  - Warning Shot: one entry per (loaded firearm, foe within its maximum range that can be Demoralized).
 * Every entry has `kind` "gunslinger", `gunslingerKind`, a `slug` unique per (weapon, striker), `baseSlug`
 * ("gunslinger:<feat>"), `weaponId` (the firearm), `weaponSlug` (the weapon that Strikes), `cost`, `targetId`, `summary`.
 */
export function computeGunslingerVocabularyEntries(actor, opponents, actionsRemaining, ctx = {}) {
  try {
    if (actor?.type !== "character") return [];
    const featureCtx = ctx?.featureCtx ?? null;
    if (!featureCtx) return []; // closed world: the wielded weapons are unknown
    const gridDistanceFt = ctx?.gridDistanceFt ?? 5;
    const foes = (opponents ?? []).filter((o) => o.hasLineOfSight !== false);
    const baseHolds = (p) => npcSelfRequirementHolds(p, actor, opponents ?? []);
    const entries = [];
    const used = new Set();
    const slugFor = (base, weapon) => {
      const slug = used.has(base) ? `${base}:${weapon.id}` : base;
      used.add(slug);
      return slug;
    };
    const weaponSlugOf = (w) => w.slug ?? w.system?.slug ?? w.id;
    const strikeFor = (weapon) => (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id);
    const readyMelee = readyMeleeStrikeActions(actor);

    for (const item of [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])]) {
      const feat = item?.slug ? findGunslingerFeat(item) : null;
      if (!feat) continue;
      const cost = featActionCost(item);
      if (cost === null || cost > actionsRemaining) continue;
      const requirements = shotFeatRequirements(feat, parseFeatRequirements(item.system?.description?.value)); // #2285
      if (requirements === null || !featRequirementsHold(requirements, featureCtx, gunslingerBaseHolds(feat, baseHolds))) continue;
      const baseSlug = `gunslinger:${item.slug}`;
      const make = (gunslingerKind, slug, weapon, strikerSlug, target, summary) => ({
        kind: "gunslinger", gunslingerKind, itemId: item.id, slug, baseSlug, name: item.name, cost, targetId: target.id,
        traits: featGatingTraits(item), weaponId: weapon.id, weaponSlug: strikerSlug, summary,
      });
      const label = (o) => o.name ?? o.id;

      if (feat.kind === "reloadingStrike") {
        for (const { firearm, melee } of reloadingStrikeSetups(actor)) {
          if (!reloadsWithOneInteract(actor, firearm)) continue;
          const strikers = readyMelee.filter((a) => (melee ? a.item?.id === melee.id : isUnarmedMeleeStrike(a)));
          const seen = new Set();
          for (const striker of strikers) {
            const strikerSlug = striker.item?.slug ?? striker.slug ?? striker.label;
            if (!strikerSlug || seen.has(strikerSlug)) continue;
            seen.add(strikerSlug);
            const slug = slugFor(`${baseSlug}:${weaponSlugOf(firearm)}:${strikerSlug}`, firearm);
            const reach = actionReachSquares(striker, gridDistanceFt);
            for (const o of foes.filter((x) => x.distanceSquares <= reach + REACH_EPSILON)) {
              entries.push(make("reloadingStrike", slug, firearm, strikerSlug, o,
                `${item.name} (1 action): Strike ${label(o)} with your ${strikerSlug}, then reload your ${firearm.name} in the same movement`));
            }
          }
        }
      } else if (feat.kind === "runningReload") {
        const targets = foes.filter((o) => o.distanceSquares > MELEE_REACH_SQUARES + REACH_EPSILON).sort((a, b) => a.distanceSquares - b.distanceSquares);
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) continue;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of targets) {
            entries.push(make("runningReload", slug, weapon, null, o,
              `${item.name} (1 action): Stride toward ${label(o)}, then reload your ${weapon.name}`));
          }
        }
      } else if (feat.kind === "nightwaveSpringingReload") {
        // #1880: a Leap (Speed 15+) toward a foe out of melee reach, and one Interact to reload, in either order.
        // The executor plans the Leap cell; here the reach and the reload gate the offer.
        if (leapReachFeet(actor.system?.movement?.speeds?.land?.value ?? actor.system?.attributes?.speed?.value) <= 0) continue;
        const targets = foes.filter((o) => o.distanceSquares > MELEE_REACH_SQUARES + REACH_EPSILON).sort((a, b) => a.distanceSquares - b.distanceSquares);
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) continue;
          for (const order of ["leap-first", "reload-first"]) {
            const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}:${order}`, weapon);
            for (const o of targets) {
              entries.push(make("nightwaveSpringingReload", slug, weapon, order, o, order === "leap-first"
                ? `${item.name} (1 action): Leap toward ${label(o)}, then reload your ${weapon.name}`
                : `${item.name} (1 action): reload your ${weapon.name}, then Leap toward ${label(o)}`));
            }
          }
        }
      } else if (feat.kind === "phalanxBreaker") {
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || handsOf(weapon) !== 2 || !ammoLoaded(weapon)) continue;
          const strike = strikeFor(weapon);
          const increment = rangeIncrementFeet(weapon);
          if (!strike || increment === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= increment + REACH_EPSILON)) {
            entries.push(make("phalanxBreaker", slug, weapon, strikerSlug, o,
              `${item.name} (2 actions): shoot ${label(o)} with your ${weapon.name}; a hit pushes it back 10 feet (20 on a critical hit), bludgeoning it if it hits an obstacle`));
          }
        }
      } else if (feat.kind === "warningShot") {
        for (const weapon of wieldedWeapons(actor)) {
          if (weapon.system?.group !== "firearm" || !ammoLoaded(weapon)) continue;
          const range = maxRangeFeet(weapon);
          if (range === null) continue;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON && ctx?.demoralizeImmune?.(x) !== true)) {
            entries.push(make("warningShot", slug, weapon, null, o,
              `${item.name} (1 action): fire your ${weapon.name} into the air to Demoralize ${label(o)} at up to ${range} feet, with no language penalty (spends a round)`));
          }
        }
      } else if (feat.kind === "coverFire") {
        // #1878: once per round; a loaded firearm or crossbow and a foe within its maximum range.
        if (ctx?.coverFireSpent === true) continue;
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || !ammoLoaded(weapon)) continue;
          const range = maxRangeFeet(weapon);
          const strike = strikeFor(weapon);
          if (range === null || !strike) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON)) {
            entries.push(make("coverFire", slug, weapon, strikerSlug, o,
              `${item.name} (1 action): ${label(o)} decides whether to duck, then you shoot it with your ${weapon.name}; a duck gives it +2 AC (+4 with cover) and -2 to its ranged attacks until the end of its next turn, no duck gives you +1 to hit`));
          }
        }
      } else if (feat.kind === "snipersAim" || feat.kind === "vitalShot") {
        // #1879: "Make a ranged (weapon) Strike": any wielded ranged weapon with a usable Strike (a loaded firearm or
        // crossbow, a bow with ammunition, a thrown weapon) and a foe within its maximum range.
        for (const weapon of wieldedWeapons(actor)) {
          const range = maxRangeFeet(weapon);
          const strike = strikeFor(weapon);
          if (range === null || !strike) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON)) {
            entries.push(make(feat.kind, slug, weapon, strikerSlug, o, feat.kind === "snipersAim"
              ? `${item.name} (2 actions): shoot ${label(o)} with your ${weapon.name} with a +2 circumstance bonus to hit, ignoring its concealment`
              : `${item.name} (2 actions): shoot ${label(o)} with your ${weapon.name}; if it is Off-Guard the Strike deals an extra weapon die and it takes persistent bleed damage`));
          }
        }
      } else if (feat.kind === "twinShotKnockdown") {
        // #1879: a loaded crossbow or firearm in each hand; the foe must be within both weapons' maximum range.
        const pair = twinShotPair(actor);
        if (!pair) continue;
        const strikes = pair.map(strikeFor);
        const ranges = pair.map(maxRangeFeet);
        if (strikes.some((st) => !st) || ranges.some((r) => r === null)) continue;
        const reach = Math.min(...ranges);
        const strikerSlug = strikes[0].item?.slug ?? strikes[0].slug ?? strikes[0].label;
        const slug = slugFor(baseSlug, pair[0]);
        for (const o of foes.filter((x) => x.distanceFeet <= reach + REACH_EPSILON)) {
          entries.push(make("twinShotKnockdown", slug, pair[0], strikerSlug, o,
            `${item.name} (2 actions): shoot ${label(o)} once with each of your ${pair[0].name} and ${pair[1].name}; if both Strikes succeed it is knocked Prone`));
        }
      } else if (feat.kind === "pairedShots") {
        // #2276: two loaded one-handed firearms or crossbows, one per hand; the foe must be within the shorter maximum range.
        const pair = pairedShotsPair(actor, strikeUsable);
        if (!pair) continue;
        const strikerSlug = pair.strikes[0].item?.slug ?? pair.strikes[0].slug ?? pair.strikes[0].label;
        const slug = slugFor(`${baseSlug}:${weaponSlugOf(pair.weapons[0])}+${weaponSlugOf(pair.weapons[1])}`, pair.weapons[0]);
        for (const o of foes.filter((x) => x.distanceFeet <= pair.reach + REACH_EPSILON)) {
          entries.push({ ...make("pairedShots", slug, pair.weapons[0], strikerSlug, o,
            pairedShotsSummary({ itemName: item.name, foeLabel: label(o), weaponNames: pair.weapons.map((w) => w.name) })), secondWeaponId: pair.weapons[1].id });
        }
      } else if (feat.kind === "calledShot") {
        // #2281: a loaded firearm or crossbow and a foe within its range; one entry per foe at the part its scorer picks.
        for (const weapon of calledShotWeapons(actor)) {
          const strike = strikeFor(weapon);
          const range = maxRangeFeet(weapon);
          if (!strike || range === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON)) {
            const part = calledShotPartFor(o);
            const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}:${o.id}:${part}`, weapon);
            entries.push({ ...make("calledShot", slug, weapon, strikerSlug, o, calledShotSummary({ itemName: item.name, foeLabel: label(o), weaponName: weapon.name, part })), calledShotPart: part });
          }
        }
      } else if (feat.kind === "siegebreaker" || feat.kind === "blastTackle") {
        // #2284: a loaded kickback or scatter firearm or two-handed crossbow. Siegebreaker: a foe within a Stride and a square (Leap is not
        // modelled); Blast Tackle: a foe in melee reach (the Grapple).
        const reachFeet = feat.kind === "siegebreaker" ? landSpeedFeet(actor) + gridDistanceFt : 0;
        for (const weapon of siegebreakerWeapons(actor)) {
          const strike = strikeFor(weapon);
          if (!strike) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          const inRange = feat.kind === "siegebreaker" ? (o) => landSpeedFeet(actor) > 0 && o.distanceFeet <= reachFeet + REACH_EPSILON : (o) => o.distanceSquares <= MELEE_REACH_SQUARES + REACH_EPSILON;
          for (const o of foes.filter(inRange)) {
            const summary = feat.kind === "siegebreaker" ? siegebreakerSummary({ itemName: item.name, foeLabel: label(o), weaponName: weapon.name }) : blastTackleSummary({ itemName: item.name, foeLabel: label(o), weaponName: weapon.name });
            entries.push(make(feat.kind, slug, weapon, strikerSlug, o, summary));
          }
        }
      } else if (feat.kind === "trickShot") {
        // #2251: a loaded firearm or crossbow and an explosive object (a barrel cover item or an `explosive` Region) in sight and range;
        // one entry per (weapon, object). No foe is named: the Strike is at the object. The class DC must be readable (the burst's save).
        if (resolveFeatDC(actor, "class") === null) continue;
        const level = trickShotLevelOf(actor);
        for (const weapon of trickShotWeapons(actor)) {
          const strike = strikeFor(weapon);
          const range = maxRangeFeet(weapon);
          if (!strike || range === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          for (const object of ctx?.trickShotObjects?.(range) ?? []) {
            const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}:${object.id}`, weapon);
            entries.push({
              ...make("trickShot", slug, weapon, strikerSlug, { id: null }, trickShotSummary({ itemName: item.name, weaponName: weapon.name, object, dc: easyDcForLevel(level), dice: trickShotDice(level), caught: (object.victims ?? []).map((c) => c.name ?? c.id) })),
              targetId: null, trickShotObject: object.id,
            });
          }
        }
      } else if (feat.kind === "ostentatiousReload") {
        // #2277: no target: two held one-handed firearms (loaded or not) and a Performance skill; one entry, carrying both weapons.
        const offer = ostentatiousOffer(actor, actionsRemaining);
        if (!offer) continue;
        const [first, second] = offer.weapons;
        const slug = slugFor(baseSlug, first);
        entries.push({
          ...make("ostentatiousReload", slug, first, null, { id: null }, ostentatiousSummary({ itemName: item.name, weaponNames: offer.weapons.map((w) => w.name), bothLoaded: bothLoaded(offer.weapons) })),
          targetId: null, secondWeaponId: second.id,
        });
      } else if (RELOAD_COMPOSITION_KINDS.has(feat.kind)) {
        // #3164: Clear a Path, Raconteur's Reload, Spinning Crush; the leaf names the (weapon, foe) offers and their summaries.
        const offers = reloadCompositionOffers(feat.kind, { actor, itemName: item.name, foes, ctx });
        for (const { weapon, foe, summary } of offers) {
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          entries.push(make(feat.kind, slug, weapon, null, foe ?? { id: null }, summary));
        }
      } else if (feat.kind === "headshot") {
        // #1879: a firearm or crossbow Strike at a target this Gunslinger damaged with the same weapon in the last
        // minute, that is not headless and is not in its 1-day immunity; the save needs a class DC to roll against.
        if (resolveFeatDC(actor, "class") === null) continue;
        const worldNow = ctx?.worldTime ?? globalThis.game?.time?.worldTime ?? 0;
        const memory = headshotMemoryFromFlag(actor.getFlag?.(MODULE_ID, HEADSHOT_MEMORY_FLAG));
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || !ammoLoaded(weapon)) continue;
          const range = maxRangeFeet(weapon);
          const strike = strikeFor(weapon);
          if (range === null || !strike) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON && headshotTargetOk(actor, x, { id: x.id, actor: x.actor, token: { uuid: x.tokenUuid ?? x.token?.uuid } }, strikerSlug, memory, worldNow))) {
            entries.push(make("headshot", slug, weapon, strikerSlug, o,
              `${item.name} (2 actions): shoot ${label(o)} with your ${weapon.name}; you damaged it with this weapon within the last minute, so a critical hit makes it succeed at a Fortitude save against your class DC or die (a death and incapacitation effect)`));
          }
        }
      } else if (feat.kind === "pistolTwirl") {
        // #1877: a Feint from range. The prerequisite is trained Deception; the Requirements are a wielded, loaded,
        // one-handed ranged weapon (any ranged weapon, not only a firearm); the foe must be inside its first increment.
        if (!trainedInDeception(actor)) continue;
        for (const weapon of wieldedWeapons(actor)) {
          if (!pistolTwirlWeapon(weapon)) continue;
          const increment = rangeIncrementFeet(weapon);
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= increment + REACH_EPSILON)) {
            entries.push(make("pistolTwirl", slug, weapon, null, o,
              `${item.name} (1 action): Feint ${label(o)} from range with your ${weapon.name} (Deception against its Perception DC, up to ${increment} feet); a success makes it Off-Guard against your melee and ranged attacks, a critical failure makes you Off-Guard against its melee and ranged attacks`));
          }
        }
      } else if (feat.kind === "riskyReload" || feat.kind === "finalShot" || feat.kind === "scatterBlast") {
        // #1876: the misfire feats are offered only while the misfire rule is pinned.
        if (!misfireRulePinned()) continue;
        for (const weapon of wieldedWeapons(actor)) {
          if (!isRangedFirearm(weapon) || !firearmFunctional(weapon)) continue;
          const strike = misfireStrikeFor(actor, weapon);
          if (!strike) continue;
          let reach;
          let line;
          if (feat.kind === "riskyReload") {
            if (!reloadsWithOneInteract(actor, weapon)) continue;
            reach = maxRangeFeet(weapon);
            line = (o) => `${item.name} (1 action): reload your ${weapon.name} and Strike ${label(o)}; if the Strike fails, the firearm misfires and jams`;
          } else if (feat.kind === "finalShot") {
            if (!isLoadable(weapon) || loadedRounds(weapon) !== 0 || !reloadsWithOneInteract(actor, weapon) || blackPowderCount(actor) < 3) continue;
            reach = rangeIncrementFeet(weapon);
            line = (o) => `${item.name} (3 actions): reload your ${weapon.name} with three extra doses of black powder and Strike ${label(o)}; a success becomes a critical success, a failure misfires, and you are Off-Guard and Stunned 1 until your next turn`;
          } else {
            if (scatterFeet(weapon) === null || !ammoLoaded(weapon)) continue;
            reach = rangeIncrementFeet(weapon); // the +20 ft increment and scatter radius are not modelled: offered inside the normal first increment only
            line = (o) => `${item.name} (2 actions): shoot ${label(o)} with your ${weapon.name}; a failure misfires, a critical failure misfires and the firearm explodes (breaks, and deals its damage in a 20-foot burst around you, basic Reflex)`;
          }
          if (reach === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= reach + REACH_EPSILON)) {
            entries.push(make(feat.kind, slug, weapon, strikerSlug, o, line(o)));
          }
        }
      } else if (feat.kind === "penetratingFire") {
        // #2283: a loaded firearm or crossbow and a (near, far) pair where the nearer foe gives the other lesser cover.
        const inputs = new Map();
        const gives = (near, far) => {
          if (typeof ctx?.coverInputFor !== "function" || !near.token?.id) return false;
          if (!inputs.has(far.id)) inputs.set(far.id, ctx.coverInputFor(far));
          return lesserCoverFromNear(inputs.get(far.id), near.token.id);
        };
        for (const weapon of penetratingFireWeapons(actor)) {
          const strike = strikeFor(weapon);
          const range = maxRangeFeet(weapon);
          if (!strike || range === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const byId = new Map(foes.map((o) => [o.id, o]));
          for (const { nearId, farId } of penetratingFirePairs({ foes, distanceFeet: (o) => o.distanceFeet, maxRangeFeet: range, gives })) {
            const near = byId.get(nearId);
            const far = byId.get(farId);
            const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}:${nearId}:${farId}`, weapon);
            entries.push({ ...make("penetratingFire", slug, weapon, strikerSlug, near, penetratingFireSummary({ itemName: item.name, nearLabel: label(near), farLabel: label(far), weaponName: weapon.name })), secondTargetId: farId });
          }
        }
      } else if (SHOT_FEAT_KINDS.has(feat.kind)) {
        // #2285: Smoke Curtain and Alchemical Shot: a Strike with a loaded firearm at a foe within its range, plus the carried-item Requirement.
        const bomb = feat.kind === "alchemicalShot" ? alchemicalBombOf(actor) : null;
        for (const weapon of shotFeatWeapons(feat.kind, actor)) {
          const strike = misfireStrikeFor(actor, weapon);
          const range = maxRangeFeet(weapon);
          if (!strike || range === null) continue;
          const strikerSlug = strike.item?.slug ?? strike.slug ?? strike.label;
          const slug = slugFor(`${baseSlug}:${weaponSlugOf(weapon)}`, weapon);
          for (const o of foes.filter((x) => x.distanceFeet <= range + REACH_EPSILON)) {
            entries.push(make(feat.kind, slug, weapon, strikerSlug, o, shotFeatSummary(feat.kind, { itemName: item.name, foeLabel: label(o), weaponName: weapon.name, bombName: bomb?.name })));
          }
        }
      }
    }
    return entries.slice(0, vocabularyCap(GUNSLINGER_VOCABULARY_CAP));
  } catch (err) {
    console.warn("#1390: skipping Gunslinger candidates:", err?.message ?? err);
    return [];
  }
}

/**
 * #1389: the Spellstrike candidates for buildFeatVocabulary's
 * `spellstrikeEntries`. `opponents` are the featTargetOpponents (id, name,
 * hasLineOfSight, distanceSquares, distanceFeet, actor); `ctx` is
 * `{ featureCtx, gridDistanceFt, adjacent(a, b) }` -- `featureCtx` from
 * featureContextFor (the charge and the last Spellstrike; absent means nothing
 * is charged), `adjacent` whether two opponents touch.
 *
 * Entries (`kind` "spellstrike" | "spellstrikeRecharge" | "cascadingRay"):
 *  - Spellstrike: one per (ready melee Strike, eligible spell, target in
 *    reach with line of sight), only while charged, 2 actions;
 *  - Recharge Spellstrike (1 action) and Rapid Recharge (free, daily): only
 *    while spent;
 *  - the reviewed Magus feats (spellstrike.mjs), each only when its own
 *    Requirements hold: Spell Swipe (3 actions; `secondTargetId` is the
 *    adjacent foe in reach with the least HP), Lunging Spellstrike (staff,
 *    reach grown by the spell's rank), Distracting Spellstrike (free hand),
 *    Cascading Ray (1 action, a foe the Spellstrike did not damage within 120 ft).
 * Every entry has `slug` (unique per pick, the model's handle), `baseSlug`
 * ("spellstrike", "spellstrike:<feat>", "recharge-spellstrike"), `cost`,
 * `targetId`, `summary`; Strike entries add `weaponSlug`, `spellId`,
 * `entryId`, `spellRank`.
 */
/** #3165: the Magus feats whose own branch re-reads the Requirements (the text parses to clauses nothing evaluates). */
const RECHARGE_BYPASS = new Set(["runningRecharge", "rechargingFlurry", "spellCrash", "swordLight"]);

export function computeSpellstrikeVocabularyEntries(actor, opponents, actionsRemaining, ctx = {}) {
  try {
    if (actor?.type !== "character") return [];
    const feats = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
    const feature = feats.find((i) => i?.slug === "spellstrike");
    if (!feature) return [];
    const featureCtx = ctx?.featureCtx ?? null;
    if (!featureCtx) return []; // closed world: the charge is unknown
    const gridDistanceFt = ctx?.gridDistanceFt ?? 5;
    const worldTime = Number.isFinite(ctx?.worldTime) ? ctx.worldTime : 0; // #1874: the immunity window is world time
    const charged = featureCtx?.spellstrikeCharged === true;
    const foes = opponents ?? [];
    const baseHolds = (p) => npcSelfRequirementHolds(p, actor, foes);
    const entries = [];

    if (!charged) {
      if (actionsRemaining >= 1) {
        const recharge = feats.find((i) => i?.slug === "recharge-spellstrike") ?? feature;
        entries.push({
          kind: "spellstrikeRecharge", itemId: recharge.id, slug: "recharge-spellstrike", baseSlug: "recharge-spellstrike",
          name: "Recharge Spellstrike", cost: 1, targetId: null,
          summary: "Recharge Spellstrike (1 action, concentrate): spend an action to make Spellstrike usable again",
        });
      }
      const rapid = feats.find((i) => i?.slug === "rapid-recharge");
      const rapidEntry = rapid ? findMagusFeat(rapid) : null;
      if (rapidEntry && rapid.system?.frequency?.value > 0) {
        entries.push({
          kind: "spellstrikeRecharge", itemId: rapid.id, slug: "spellstrike:rapid-recharge", baseSlug: "spellstrike:rapid-recharge",
          name: rapid.name, cost: 0, targetId: null,
          summary: `${rapid.name} (free action, once per day): recharge Spellstrike without spending an action`,
        });
      }
    }

    const magusLevel = Number(actor.system?.details?.level?.value ?? actor.level);
    const sideIds = Array.isArray(ctx?.sideIds) ? [actor.uuid, ...ctx.sideIds].filter(Boolean) : [actor.uuid].filter(Boolean); // #2226
    const reachable = (action, spell, magusFeat) => {
      const weapon = { reachFeet: magusFeat?.kind === "meteoric" ? meteoricReachFeet(action) : actionReachSquares(action, gridDistanceFt) * gridDistanceFt, baseItem: action.item?.system?.baseItem, slug: action.item?.slug }; // #2225: the first range increment
      return spellstrikeReach(weapon, spell, magusFeat?.kind) / gridDistanceFt;
    };
    const inReachOf = (squares) => foes.filter((o) => o.hasLineOfSight !== false && o.distanceSquares <= squares + REACH_EPSILON);

    // One Strike-making entry per (weapon, spell, target) for `base`.
    const strikeEntries = (base, item, cost, magusFeat, extra) => {
      const out = [];
      const seen = new Set();
      for (const { spell, entry, rank } of spellstrikeSpellChoices(actor)) {
        if (magusFeat?.kind === "devastating" && !spellCanDealDamage(spell)) continue; // #1871
        if (magusFeat?.kind === "overwhelming" && !overwhelmingSafe(spell)) continue; // #1871: no persistent, sustained or ongoing damage
        if (magusFeat?.kind === "lunging" || magusFeat?.kind === "meteoric" || magusFeat?.kind === "swordLight") { // #3165: Sword-Light's spell is no cantrip or focus spell either // #2225: Meteoric's spell can't be a cantrip or focus spell either
          const traits = spell.system?.traits?.value ?? [];
          if (traits.includes("cantrip") || traits.includes("focus")) continue;
        }
        for (const weapon of magusFeat?.kind === "meteoric" ? meteoricStrikes(actor) : readyMeleeStrikeActions(actor)) { // #2225: a ranged Strike for Meteoric only
          const weaponSlug = weapon.item?.slug ?? weapon.slug ?? weapon.label;
          if (!weaponSlug) continue;
          if (magusFeat?.kind === "shattering" && !isImprovisedWeapon(weapon.item)) continue; // #2227
          if (magusFeat?.kind === "lunging" && !(weapon.item?.system?.baseItem === "staff" || weapon.item?.slug === "staff")) continue;
          if (magusFeat?.kind === "swordLight" && !isOneHandedSword(weapon.item)) continue; // #3165
          const key = `${weaponSlug}:${spell.slug}-r${rank}`;
          if (seen.has(key)) continue;
          seen.add(key);
          // #1871: Overwhelming Spellstrike only against a target whose every energy resistance is at or below the Magus's level.
          const inReach = inReachOf(reachable(weapon, spell, magusFeat));
          const candidates = magusFeat?.kind === "overwhelming" ? inReach.filter((o) => overwhelmingAvailable(spell, o.actor, magusLevel))
            : magusFeat?.kind === "dispelling" ? inReach.filter((o) => dispellablePlan(o.actor, sideIds)) // #2226: nothing to counteract, nothing offered
            : inReach;
          for (const target of extra(candidates, spell, rank)) {
            out.push({
              kind: "spellstrike", itemId: item.id, slug: `${base}:${key}`, baseSlug: base, name: item.name, cost,
              targetId: target.targetId, ...(target.secondTargetId ? { secondTargetId: target.secondTargetId } : {}),
              ...(target.targetIds ? { targetIds: target.targetIds } : {}),
              weaponSlug, spellId: spell.id, entryId: entry.id, spellRank: rank,
              summary: `${item.name}: Strike ${target.label} with your ${weapon.label ?? weaponSlug}, channelling ${spell.name} (rank ${rank}) through it (${cost} actions)`,
            });
          }
        }
      }
      return out.slice(0, vocabularyCap(SPELLSTRIKE_VOCABULARY_CAP));
    };
    const singles = (targets) => targets.map((o) => ({ targetId: o.id, label: o.name ?? o.id }));

    if (charged && actionsRemaining >= SPELLSTRIKE_ACTIONS) {
      entries.push(...strikeEntries("spellstrike", feature, SPELLSTRIKE_ACTIONS, null, singles));
    }

    for (const item of feats) {
      const magusFeat = item?.slug && item.slug !== "rapid-recharge" ? findMagusFeat(item) : null;
      if (!magusFeat) continue;
      const cost = featActionCost(item);
      if (cost === null || cost > actionsRemaining) continue;
      // #2246: Split Spellstrike's "two melee weapons, each in a different hand" is outside the closed requirement set; its branch
      // checks the pair itself (twinFeintStrikePair) and the charge, and the pinned text guarantees the clause.
      const requirements = magusFeat.kind === "split" || magusFeat.kind === "shattering" || magusFeat.kind === "maelstromFlow" || magusFeat.kind === "meteoric" || RECHARGE_BYPASS.has(magusFeat.kind) ? [] : parseFeatRequirements(item.system?.description?.value);
      if (requirements === null || !featRequirementsHold(requirements, featureCtx, baseHolds)) continue;
      const base = `spellstrike:${item.slug}`;
      if (magusFeat.kind === "spellSwipe") {
        entries.push(...strikeEntries(base, item, cost, magusFeat, (inReach) =>
          inReach.flatMap((a) => {
            const partner = inReach.filter((b) => b.id !== a.id && ctx?.adjacent?.(a, b) === true).sort(byHpThenId)[0];
            return partner ? [{ targetId: a.id, secondTargetId: partner.id, label: `${a.name ?? a.id} and ${partner.name ?? partner.id}` }] : [];
          }),
        ));
      } else if (magusFeat.kind === "whirlwind") {
        // #2241: one entry per (weapon, spell) carrying every foe in reach (distance, then id), for a spell that can target 2 or more.
        if (!charged) continue;
        entries.push(...strikeEntries(base, item, cost, magusFeat, (inReach, spell, rank) => {
          if (!(spellMaxTargets(spell, rank) >= 2) || inReach.length === 0) return [];
          const ordered = [...inReach].sort((a, b) => (a.distanceSquares ?? 0) - (b.distanceSquares ?? 0) || String(a.id).localeCompare(String(b.id)));
          const ids = ordered.slice(0, WHIRLWIND_TARGET_CAP).map((o) => o.id);
          return [{ targetId: ids[0], targetIds: ids, label: ordered.length > 1 ? `${ordered.length} foes in reach` : (ordered[0].name ?? ordered[0].id) }];
        }));
      } else if (magusFeat.kind === "split") {
        // #2246: two held melee weapons (one per hand), each Strike at a different foe in that weapon's own reach.
        if (!charged) continue;
        const pair = twinFeintStrikePair(actor);
        if (!pair) continue;
        const slugOf = (a) => a.item?.slug ?? a.slug ?? a.label;
        const [wa, wb] = pair;
        if (!slugOf(wa) || !slugOf(wb) || slugOf(wa) === slugOf(wb)) continue;
        const weapons = [wa, wb].map((w) => ({ slug: slugOf(w), reachSquares: actionReachSquares(w, gridDistanceFt) + REACH_EPSILON }));
        const sighted = foes.filter((o) => o.hasLineOfSight !== false);
        const out = [];
        for (const { spell, entry, rank } of spellstrikeSpellChoices(actor)) {
          if (!(spellMaxTargets(spell, rank) >= 2)) continue;
          for (const x of splitAssignments(weapons, sighted).slice(0, SPLIT_ASSIGNMENT_CAP)) {
            const nameOf = (id) => foes.find((o) => o.id === id)?.name ?? id;
            out.push({
              kind: "spellstrike", itemId: item.id, slug: `${base}:${x.weaponA}+${x.weaponB}:${spell.slug}-r${rank}:${x.targetA}>${x.targetB}`, baseSlug: base,
              name: item.name, cost, targetId: x.targetA, secondTargetId: x.targetB, weaponSlug: x.weaponA, secondWeaponSlug: x.weaponB,
              spellId: spell.id, entryId: entry.id, spellRank: rank,
              summary: `${item.name}: Strike ${nameOf(x.targetA)} with your ${x.weaponA} and ${nameOf(x.targetB)} with your ${x.weaponB}, channelling ${spell.name} (rank ${rank}) through both (${cost} actions)`,
            });
          }
        }
        entries.push(...out.slice(0, vocabularyCap(SPELLSTRIKE_VOCABULARY_CAP)));
      } else if (magusFeat.kind === "lunging" || magusFeat.kind === "distracting" || magusFeat.kind === "devastating" || magusFeat.kind === "overwhelming" || magusFeat.kind === "shattering" || magusFeat.kind === "dispelling" || magusFeat.kind === "meteoric" || magusFeat.kind === "swordLight") {
        if (!charged) continue;
        if (magusFeat.kind === "shattering" && inArcaneCascade(actor) !== true) continue; // #2227: the stance must be readable and on
        entries.push(...strikeEntries(base, item, cost, magusFeat, singles));
      } else if (magusFeat.kind === "doubleSpellstrike") {
        // #1873: the real action is once per day: offered only while a use is left (the Rapid Recharge pattern).
        if (!charged || !(item.system?.frequency?.value > 0)) continue;
        const level = Number(actor.system?.details?.level?.value ?? actor.level);
        const pairs = doubleSpellstrikePairs(spellstrikeSpellChoices(actor), {
          actorLevel: level,
          focusPoints: actor.system?.resources?.focus?.value ?? 0,
          slotsAvailable: (e, spell) => spellCastsLeft(spell, e),
          sharedPool: spontaneousSlotPool,
        });
        const out = [];
        for (const { first, second } of pairs) {
          for (const weapon of readyMeleeStrikeActions(actor)) {
            const weaponSlug = weapon.item?.slug ?? weapon.slug ?? weapon.label;
            if (!weaponSlug) continue;
            const reach = Math.min(reachable(weapon, first.spell, null), reachable(weapon, second.spell, null));
            const key = `${weaponSlug}:${first.spell.slug}-r${first.rank}+${second.spell.slug}-r${second.rank}`;
            for (const o of inReachOf(reach)) {
              out.push({
                kind: "spellstrike", itemId: item.id, slug: `${base}:${key}`, baseSlug: base, name: item.name, cost, targetId: o.id,
                weaponSlug, spellId: first.spell.id, entryId: first.entry.id, spellRank: first.rank,
                secondSpellId: second.spell.id, secondEntryId: second.entry.id, secondSpellRank: second.rank,
                summary: `${item.name} (once per day): Strike ${o.name ?? o.id} with your ${weapon.label ?? weaponSlug}, casting ${first.spell.name} (rank ${first.rank}) and ${second.spell.name} (rank ${second.rank}) through it (${cost} actions)`,
              });
            }
          }
        }
        entries.push(...out.slice(0, vocabularyCap(SPELLSTRIKE_VOCABULARY_CAP)));
      } else if (magusFeat.kind === "runningRecharge" || magusFeat.kind === "rechargingFlurry" || magusFeat.kind === "spellCrash") {
        // #3165: Running Recharge and Recharging Flurry only while the Spellstrike is spent (they recharge it); Spell Crash only while charged (it spends it).
        if ((magusFeat.kind === "spellCrash") !== charged) continue;
        const pair = magusFeat.kind === "rechargingFlurry" ? twinFeintStrikePair(actor) : null;
        for (const o of rechargeFeatOffers(magusFeat.kind, { actor, itemName: item.name, foes, pair, ctx })) {
          const slug = magusFeat.kind === "spellCrash" ? `${base}:r${o.spellRank}:${o.area}` : base;
          entries.push({
            kind: magusFeat.kind, itemId: item.id, slug, baseSlug: base, name: item.name, cost, targetId: o.foe?.id ?? null,
            ...(o.weaponSlug ? { weaponSlug: o.weaponSlug, secondWeaponSlug: o.secondWeaponSlug } : {}),
            ...(o.spellId ? { entryId: o.entryId, spellId: o.spellId, spellRank: o.spellRank, area: o.area } : {}),
            summary: o.summary,
          });
        }
      } else if (magusFeat.kind === "maelstromFlow") {
        // #2242: a non-Strike activity (1 action, once per hour): one entry per rune per held improvised weapon with no application on it.
        if (!(item.system?.frequency?.value > 0)) continue;
        for (const weapon of maelstromWeapons(actor)) {
          for (const rune of MAELSTROM_RUNES) {
            entries.push({
              kind: "maelstromFlow", itemId: item.id, slug: `${base}:${weapon.id}:${rune}`, baseSlug: base, name: item.name, cost, targetId: null,
              weaponId: weapon.id, rune,
              summary: `${item.name} (once per hour): your ${weapon.name} gains the ${rune} rune for 1 minute, then is destroyed (unless Hardness above your level or unbreakable)`,
            });
          }
        }
      } else if (magusFeat.kind === "magusAnalysis") {
        // #1874: a Recall Knowledge check that recharges the Spellstrike, so only while it is spent; the analysed creature is
        // immune to it for 1 day (the #1817 world-time flag on this actor, keyed by the creature's token UUID).
        if (charged) continue;
        for (const o of foes) {
          if (o.hasLineOfSight === false) continue;
          if (readActorImmunity(actor, immunitySourceKey(o.actor, o.token), MAGUS_ANALYSIS_SLUG) > worldTime) continue;
          entries.push({
            kind: "magusAnalysis", itemId: item.id, slug: base, baseSlug: base, name: item.name, cost, targetId: o.id,
            summary: `${item.name}: Recall Knowledge about ${o.name ?? o.id} (+1 if you hit it with a Strike this turn), then recharge your Spellstrike (1 action; ${o.name ?? o.id} is then immune for 1 day)`,
          });
        }
      } else if (magusFeat.kind === "cascadingRay") {
        const last = featureCtx?.lastSpellstrike;
        const damaged = new Set(last?.targetIds ?? [featureCtx?.lastAction?.strike?.targetId].filter(Boolean));
        // #4108: the light-hidden foes (ctx.hiddenOpponents, the featTargets rows of hiddenOpponentFacts) join THIS branch only: the ray's executor rolls the DC 11 flat check (#4107); every other kind keeps `foes`
        const hiddenFoes = (Array.isArray(ctx?.hiddenOpponents) ? ctx.hiddenOpponents : []).filter((h) => !foes.some((f) => f.id === h.id));
        for (const o of [...foes, ...hiddenFoes]) {
          if (damaged.has(o.id) || o.hasLineOfSight === false || !(o.distanceFeet <= CASCADING_RAY_RANGE_FEET)) continue;
          const hiddenMark = hiddenFoes.includes(o) ? " [hidden: DC 11 flat check first]" : "";
          entries.push({
            kind: "cascadingRay", itemId: item.id, slug: base, baseSlug: base, name: item.name, cost, targetId: o.id,
            summary: `${item.name}: a ray of the Spellstrike's energy at ${o.name ?? o.id} (spell attack, same multiple attack penalty, 1 action)${hiddenMark}`,
          });
        }
      }
    }
    return entries;
  } catch (err) {
    console.warn("#1389: skipping Spellstrike candidates:", err?.message ?? err);
    return [];
  }
}

/** The closest opposing combatant, or null if none remain. */
export function nearestOpponent(combat, combatant) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const me = combatant.token;
  let best = null;
  let bestDistance = Infinity;
  for (const opponent of combatantTargets(combat, combatant)) {
    const distance = chebyshevSquares(me, opponent.token, gridSize);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = opponent;
    }
  }
  return best ? { combatant: best, distanceSquares: bestDistance } : null;
}

/**
 * The route stepToward walks, planned without moving anything: the wall-aware
 * path, the speed budget and the landing waypoint. Returns the failure string
 * stepToward reports ("already-there", "no-speed", "no-route", "blocked") or
 * `{ gridSize, start, goal, path, occupants, speedSquares, waypoint }`.
 * Shared with the Coordinated Charge collector (#1859), which asks whether an
 * ally's Stride would end closer before offering the reaction.
 */
export function planStrideToward(combat, combatant, target, distanceSquares, { maxFeet = null } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  if (distanceSquares <= MELEE_REACH_SQUARES) return "already-there";
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  // Confirmed live: an NPC's land speed lives at system.movement.speeds.land,
  // not system.attributes.speed (which doesn't exist) — the wrong path
  // silently gave 0 in an earlier version of this function, so nothing ever
  // moved.
  // #1972: in a form that only flies the Stride is a fly move.
  const speedFt = combatant.actor?.system?.movement?.speeds?.[effectiveMoveMode(combatant.actor, "land")]?.value ?? 0;
  // #1118: a sequence's stride may cap the distance (`maxFeet`).
  const speedSquares = Math.floor((maxFeet ? Math.min(speedFt, maxFeet) : speedFt) / gridDistanceFt);
  if (speedSquares <= 0) return "no-speed";

  const me = combatant.token;
  const dest = target.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const goal = tokenCell(dest, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(combat, combatant, goal);
  const path = findPath(start, goal, isBlocked, bounds, 20000, moverFootprint);
  if (!path) return "no-route";

  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const waypoint = walkPath(
    path,
    goal,
    speedSquares,
    MELEE_REACH_SQUARES,
    occupants,
    moverFootprint,
  ) ??
    fallbackLanding(
      start,
      goal,
      speedSquares,
      MELEE_REACH_SQUARES,
      isBlocked,
      bounds,
      occupants,
      moverFootprint,
    );
  if (!waypoint) return "blocked";
  return { gridSize, start, goal, path, occupants, speedSquares, waypoint };
}

/**
 * Moves `target`'s token in a straight line directly away from `attacker`'s
 * token, up to `distanceSquares` squares of forced movement -- #51's push/
 * improved-push rider resolution (a real Shove attempt's forced movement).
 * #1631: PF2e forced movement is a straight line away from the source, so
 * this is the same eight-way projection as pushTokenStraight (the direction
 * nearest the vector between the two creatures' centres; a target due east
 * stays on its row, due north on its column), with the same wall, scene-edge
 * and occupancy checks: the push stops at the first obstacle rather than
 * detouring. The distance is `distanceSquares * grid feet` of PF2e movement
 * (a diagonal push covers fewer squares). A no-op beyond `snapTokenToGrid`'s
 * own possible correction (#86) if `target` has nowhere to go -- fully
 * boxed in by walls or other combatants -- rather than throwing.
 */
export async function pushTokenAway(combat, attacker, target, distanceSquares) {
  await pushTokenAwayWithSteps(combat, attacker, target, distanceSquares);
}

/** #1104: pushTokenAway, returning the cells the target was walked through
 * (empty when it did not move) so a forced move's hazards can be resolved. */
export async function pushTokenAwayWithSteps(combat, attacker, target, distanceSquares) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const preSnap = rawPosition(target.token);
  await snapTokenToGrid(target.token, gridSize);
  const preReported = await reportPreMoveOverlap(
    "pushTokenAway",
    combat,
    target,
    preSnap,
    gridSize,
    attacker,
  );
  const ctx = forcedMoveContext(combat, attacker, target);
  const { steps } = planStraightLine(ctx, distanceSquares * gridFeet);
  if (!steps.length) return [];
  await walkTokenThroughSteps(target.token, steps, gridSize);
  await attachOnPushed(combat, target); // #2738: an attacher pushed away while attached
  if (!preReported)
    await reportMoveOverlap({
      combat,
      combatant: target,
      kind: "pushTokenAway",
      posture: "retreat",
      targetCombatant: attacker,
      startCell: ctx.start,
      goalCell: steps[steps.length - 1],
      path: [ctx.start, ...steps],
      steps,
      occupantsSnapshot: ctx.occupants,
      speedSquares: distanceSquares,
      stopWithin: 0,
      gridSize,
    });
  return steps;
}

/** #1104: where pushing `target` `distanceSquares` directly away from
 * `attacker` would leave it -- `{ cell, steps }` or null when it cannot move.
 * Non-mutating (the AI's direction planner); the same straight line
 * pushTokenAway walks (#1631). */
export function planPushDestination(combat, attacker, target, distanceSquares) {
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  return planStraightPushDestination(combat, attacker, target, distanceSquares * gridFeet);
}

/**
 * #987: pulls `target`'s token toward `source`'s along a real, wall-aware
 * path, up to `distanceSquares`, stopping adjacent to the source (never on
 * it) or at the last legal cell when a wall or an occupied cell blocks the
 * way. Built on pushTokenAway's own pieces (posturePath/walkPath, the same
 * pre-snap and overlap diagnostics). Returns `{ movedSquares }` -- zero is a
 * blocked pull, not an error.
 */
export async function pullTokenToward(combat, source, target, distanceSquares) {
  const { movedSquares } = await pullTokenTowardWithSteps(combat, source, target, distanceSquares);
  return { movedSquares };
}

/** #1104: pullTokenToward, also returning the cells walked through. */
export async function pullTokenTowardWithSteps(combat, source, target, distanceSquares) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const preSnap = rawPosition(target.token);
  await snapTokenToGrid(target.token, gridSize);
  const preReported = await reportPreMoveOverlap("pullTokenToward", combat, target, preSnap, gridSize, source);
  const moverFootprint = footprint(target.token, gridSize);
  const start = tokenCell(target.token, gridSize);
  const toward = tokenCell(source.token, gridSize);
  const path = posturePath(
    start,
    toward,
    "approach",
    distanceSquares,
    // The source's own square must stay reachable as the path's goal.
    movementBlockedEdges(combat, target, toward),
    sceneBounds(combat, gridSize),
    moverFootprint,
  );
  if (!path) return { movedSquares: 0, steps: [] };
  const occupants = otherCombatantFootprints(combat, target, gridSize);
  const waypoint = walkPath(path, toward, distanceSquares, 1, occupants, moverFootprint);
  if (!waypoint) return { movedSquares: 0, steps: [] };
  // #1843: a pull stops at the last allowed cell, as it does at a wall.
  waypoint.steps = stepsBeforeForbidden(waypoint.steps, forbiddenCellChecker(combat, target.token, { startExempt: true }), moverFootprint);
  if (!waypoint.steps.length) return { movedSquares: 0, steps: [] };
  await walkTokenThroughSteps(target.token, waypoint.steps, gridSize);
  if (!preReported)
    await reportMoveOverlap({
      combat,
      combatant: target,
      kind: "pullTokenToward",
      posture: "approach",
      targetCombatant: source,
      startCell: start,
      goalCell: toward,
      path,
      steps: waypoint.steps,
      occupantsSnapshot: occupants,
      speedSquares: distanceSquares,
      stopWithin: 1,
      gridSize,
    });
  return { movedSquares: waypoint.steps.length, steps: waypoint.steps };
}

/**
 * #987: moves `target`'s token up to `distanceSquares` in the fixed
 * direction `{ dx, dy }` (each -1, 0 or 1), shortening the move until a
 * reachable cell is found; a no-op (`movedSquares: 0`) when it cannot move
 * at all.
 */
export async function moveTokenBy(combat, target, direction, distanceSquares) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  await snapTokenToGrid(target.token, gridSize);
  const moverFootprint = footprint(target.token, gridSize);
  const start = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(combat, target);
  const dx = Math.sign(direction?.dx ?? 0);
  const dy = Math.sign(direction?.dy ?? 0);
  if (!dx && !dy) return { movedSquares: 0 };
  let path = null;
  let goal = start;
  for (let dist = Math.max(1, distanceSquares); dist >= 1 && !path; dist -= 1) {
    let gx = start.gx + dx * dist;
    let gy = start.gy + dy * dist;
    if (bounds) {
      gx = Math.min(Math.max(gx, bounds.gx0), bounds.gx1);
      gy = Math.min(Math.max(gy, bounds.gy0), bounds.gy1);
    }
    goal = { gx, gy };
    const found = findPath(start, goal, isBlocked, bounds, 20000, moverFootprint);
    if (found && found.length > 1) path = found;
  }
  if (!path) return { movedSquares: 0 };
  const occupants = otherCombatantFootprints(combat, target, gridSize);
  const waypoint = walkPath(path, goal, distanceSquares, 0, occupants, moverFootprint);
  if (!waypoint) return { movedSquares: 0 };
  waypoint.steps = stepsBeforeForbidden(waypoint.steps, forbiddenCellChecker(combat, target.token, { startExempt: true }), moverFootprint); // #1843
  if (!waypoint.steps.length) return { movedSquares: 0 };
  await walkTokenThroughSteps(target.token, waypoint.steps, gridSize);
  return { movedSquares: waypoint.steps.length };
}

/**
 * #1104: pushes `target` `feet` in a straight line directly away from
 * `source`'s space -- the eight-way direction closest to the vector between
 * the two creatures' centres (area-move.mjs's directionAway), cell by cell,
 * stopping at the first wall edge, occupied cell or scene edge (a forced
 * move never detours around an obstacle). pushTokenAway (#1631) now shares
 * this straight projection. The distance is `feet` of PF2e movement (a diagonal push
 * covers fewer squares). Returns `{ movedFeet, steps, stoppedBy }`; a blocked
 * push is a result, not an error.
 */
export async function pushTokenStraight(combat, source, target, feet) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  await snapTokenToGrid(target.token, gridSize);
  const plan = planStraightLine(forcedMoveContext(combat, source, target), feet);
  if (plan.steps.length) await walkTokenThroughSteps(target.token, plan.steps, gridSize);
  return { movedFeet: plan.movedFeet, steps: plan.steps, stoppedBy: plan.stoppedBy };
}

/** #1104: where a straight push of `feet` would leave `target` -- `{ cell,
 * steps }` or null. Non-mutating (the AI's direction planner). */
export function planStraightPushDestination(combat, source, target, feet) {
  const { steps } = planStraightLine(forcedMoveContext(combat, source, target), feet);
  return steps.length ? { cell: steps[steps.length - 1], steps } : null;
}

/** #1104: the live movement context orbit planning needs for `target`
 * (planOrbit's `ctx`): the same walls, hostile/cover blocking and occupant
 * footprints pushTokenAway uses, plus the source's own centre. Read only. */
export function forcedMoveContext(combat, source, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const sourceFootprint = footprint(source.token, gridSize);
  return {
    gridSize,
    gridFeet,
    centerPx: {
      x: sourceFootprint.gx * gridSize + (sourceFootprint.gw * gridSize) / 2,
      y: sourceFootprint.gy * gridSize + (sourceFootprint.gh * gridSize) / 2,
    },
    start: tokenCell(target.token, gridSize),
    moverFootprint: footprint(target.token, gridSize),
    bounds: sceneBounds(combat, gridSize),
    isBlocked: forcedStepBlocked(movementBlockedEdges(combat, target), footprint(target.token, gridSize)),
    occupants: otherCombatantFootprints(combat, target, gridSize),
    isForbidden: forbiddenCellChecker(combat, target.token, { startExempt: true }), // #1843
  };
}

/** #1104: moves `target` `feet` clockwise/counterclockwise around `source`
 * (area-move.mjs's orbitToken over this file's wall/occupancy machinery).
 * Returns `{ moved, requested, stoppedBy, steps }`; a blocked orbit is a
 * result, not an error. */
export function orbitTokenAround(combat, source, target, feet, direction) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  return orbitToken(combat, source, target, feet, direction, {
    snap: (t) => snapTokenToGrid(t.token, gridSize),
    context: forcedMoveContext,
    walk: walkTokenThroughSteps,
  });
}

const unreadableSelfDestructWarned = new Set();
/** #4343: a Self-Destruct whose text parseDelayedBlast cannot read never arms; say so once per creature and text (the item card alone was whispered before). */
function warnUnreadableSelfDestruct(reactor, item) {
  const key = `${reactor?.actor?.id ?? reactor?.id}|${item?.id ?? item?.name}`;
  if (unreadableSelfDestructWarned.has(key)) return;
  unreadableSelfDestructWarned.add(key);
  console.warn(`${MODULE_ID} | #4343: ${reactor?.name ?? "a creature"}'s Self-Destruct text could not be read (no damage, template, save or Disable a Device clause matched, or its flags.system.powerSource is missing or not cold/electricity/fire/poison); it will not arm`);
}

/** #959: the `reducedToZero` options for `reactor` -- the shared gates
 * (agent-controlled NPC, reaction unused this round) plus each kind's own
 * eligibility (Ferocity: Wounded below 3 and a parseable rider; Strike
 * before dying: a legal Strike; Self-Destruct: a parseable item). A creature
 * that already took a one-shot death reaction in an earlier round never
 * gets another (a corpse hit again). `allowDefeated` lets the system-defeat
 * fallback look at a creature the system already marked defeated. */
export function collectDeathReactionOptions(combat, reactor, { allowDefeated = false } = {}) {
  if (!reactor?.getFlag?.(MODULE_ID, "agentControlled")) return [];
  if (!reactor.actor || reactor.actor.type === "character" || !reactor.token) return [];
  if (reactor.isDefeated && !allowDefeated) return [];
  if (getReactionUsed(combat, reactor.id, combat.round)) return [];
  const everHandled = deathHandledRounds(combat, reactor.id).size > 0;
  const options = [];
  for (const { def, item } of reactionItemsFor(reactor.actor)) {
    if (!def.triggers.includes("reducedToZero")) continue;
    if (def.kind === "cancelDefeat") {
      if (!ferocityOffered(item)) continue;
      if (troopConditionValue(reactor.actor, "wounded") >= 3) continue;
      options.push({ reactor, def, ctx: { item } });
    } else if (def.kind === "dyingStrike") {
      if (everHandled) continue;
      const choice = pickDyingStrike(combat, reactor, item);
      if (choice) options.push({ reactor, def, ctx: { item, ...choice } });
    } else if (def.kind === "delayedBlast") {
      if (everHandled) continue;
      const params = resolveBlastDamageType(parseDelayedBlast(item), reactor.actor); // #4348: a power-source type is read from the actor first
      if (params) options.push({ reactor, def, ctx: { item, params } });
      else warnUnreadableSelfDestruct(reactor, item); // #4343: never a silent miss
    } else if (def.kind === "exitStage") {
      if (isExitStageItem(item)) options.push({ reactor, def, ctx: { item } }); // #2458
    }
  }
  return options;
}

/**
 * #3626: the wall-, occupancy- and terrain-aware ground pathing a Stride uses, as `walkable(cell)` -> `{ cost, steps }` | null for
 * `combatant`, plus the grid and the mover's own start cell and footprint. Shared by the Scuttle Away planner and the Step planner.
 */
export function groundWalkability(combat, combatant) {
  const token = combatant.token;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const start = tokenCell(token, gridSize);
  const fp = footprint(token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(combat, combatant, null);
  const cellCost = buildMoverCellCost(combat, combatant, "land");
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const walkable = (cell) => {
    if (cellOccupied(cell, occupants, fp)) return null;
    const path = findPath(start, cell, isBlocked, bounds, 3000, fp, cellCost);
    if (!path || path.length < 2) return null;
    const steps = path.slice(1);
    const cost = cellCost ? steps.reduce((n, c) => n + stepCostOf(cellCost, c), 0) : steps.length;
    return Number.isFinite(cost) ? { cost, steps } : null;
  };
  return { gridSize, gridDistanceFt, start, fp, walkable };
}

/**
 * The deterministic Scuttle Away destination for `combatant`: every Step
 * (5 ft, ordinary ground) and Stride (up to its land Speed) cell the same
 * wall-, occupancy- and terrain-aware pathing a Stride uses can reach, scored
 * by ostovite-chariot's scoreScuttleCell, best Stride only past STRIDE_MARGIN.
 * Returns `{ cell, mode, steps, score }` or null when no cell is legal.
 */
export function planScuttleMove(combat, combatant) {
  const { gridSize, gridDistanceFt, start, fp, walkable } = groundWalkability(combat, combatant);
  const speedFeet = moverSpeedsOf(combatant.actor).land ?? 0; // #1972: none in a fly-only form
  const candidates = scuttleCandidates({ origin: start, speedFeet, gridDistanceFt, walkable });
  const opponents = combatantOpponents(combat, combatant).filter((o) => o.token).map((o) => footprint(o.token, gridSize));
  const wallBlocked = sceneWallBlockedEdges(combat);
  const terrain = makeTerrainContext(combat.scene, gridSize);
  const hazardFn = terrain
    ? (cell) => [...terrain.at(cell, 0, "land").kinds].some((k) => SCUTTLE_HAZARD_KINDS.has(k))
    : null;
  const coverFn = (cell, opp) => !sightLineClear(cell, { gx: opp.gx, gy: opp.gy }, wallBlocked);
  return pickScuttleCell(candidates, (cell) => scoreScuttleCell(cell, { opponents, coverFn, hazardFn, footprint: fp }));
}

/**
 * #1880: where `combatant` can Leap (leap-move.mjs): the best free cell within `maxFeet`, farthest from `awayFrom` or
 * nearest to `toward` (combatants). A Leap is a jump, so no path is walked; the line to the cell must be free of walls,
 * and the cell free of creatures, forbidden zones and hazardous terrain. Returns `{ cell }` or null (also for a
 * creature that cannot move, a reach of 0 or no improving cell). Plans only: nothing moves.
 */
export function planLeapMove(combat, combatant, { awayFrom = null, toward = null, maxFeet = 0 } = {}) {
  try {
    if (!(maxFeet > 0) || !combatant?.token || LEAP_BLOCKING_CONDITIONS.some((slug) => actorHasCondition(combatant.actor, slug))) return null;
    const anchor = awayFrom ?? toward;
    if (!anchor?.token) return null;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const reach = Math.floor(maxFeet / gridDistanceFt);
    const start = tokenCell(combatant.token, gridSize);
    const fp = footprint(combatant.token, gridSize);
    const bounds = sceneBounds(combat, gridSize);
    const occupants = otherCombatantFootprints(combat, combatant, gridSize);
    const isForbidden = forbiddenCellChecker(combat, combatant.token);
    const walls = sceneWallBlockedEdges(combat);
    const terrain = makeTerrainContext(combat.scene, gridSize);
    const hazard = terrain ? (cell) => [...terrain.at(cell, 0, "land").kinds].some((k) => SCUTTLE_HAZARD_KINDS.has(k)) : null;
    const cells = [];
    for (let dx = -reach; dx <= reach; dx += 1) {
      for (let dy = -reach; dy <= reach; dy += 1) {
        if (dx === 0 && dy === 0) continue;
        if (leapDistanceFeet(dx, dy, gridDistanceFt) > maxFeet) continue;
        const cell = { gx: start.gx + dx, gy: start.gy + dy };
        if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + fp.gw - 1 > bounds.gx1 || cell.gy + fp.gh - 1 > bounds.gy1)) continue;
        if (cellOccupied(cell, occupants, fp) || isForbidden?.(cell, fp) || hazard?.(cell)) continue;
        if (!sightLineClear(start, cell, walls)) continue;
        cells.push(cell);
      }
    }
    const anchorCell = tokenCell(anchor.token, gridSize);
    const cell = pickLeapCell(cells, { origin: start, ...(awayFrom ? { awayFrom: anchorCell } : { toward: anchorCell }), gridDistanceFt });
    return cell ? { cell } : null;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1880: planning a Leap failed:`, err?.message ?? err);
    return null;
  }
}

/** #1669: starts the chosen triggered frenzy (a free action: no reaction spent) after re-checking it still applies. */
export async function executeFrenzy(combat, { reactor, ctx }) {
  const entry = frenzyEntryFor(reactor.actor, ctx.item, ctx);
  if (!entry || entry.key !== ctx.entry?.key) return { performed: false };
  return startRage(combat, reactor, ctx.item, entry, rageDeps(combat));
}

/**
 * #1035: commits a reroll reaction (Cat's Luck, Shift Fate, Distracting
 * Frolic) that already shaped a system-rolled save's one chat card. `c` is
 * the card's `saveRerollReaction` flag. Active GM only (the caller checks):
 * re-validates against authoritative state, then spends the reaction and its
 * frequency and announces it. Returns true when committed, false when it was
 * no longer valid (a race: the card stands, nothing is applied twice).
 */
export async function commitSaveRerollReaction(combat, c) {
  const members = Array.from(combat?.combatants ?? []);
  const reactor = members.find((m) => m.id === c?.reactorId);
  const saver = members.find((m) => m.id === c?.saverId);
  if (!reactor || !saver || combat.round !== c.round || getReactionUsed(combat, reactor.id, combat.round)) return false;
  const event = { outcome: "failure", dc: c.dc ?? undefined, saveSlug: c.saveSlug, traits: c.traits ?? [], owned: true };
  const chosen = collectSaveReactionOptions(combat, saver, event).find((o) => o.reactor.id === reactor.id && o.def.id === c.defId);
  if (!chosen) return false;
  await markReactionUsed(combat, reactor.id, combat.round);
  try {
    await spendSaveReactionEconomy(combat, reactor, chosen.def, chosen.ctx.item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1035: could not spend ${chosen.def.label}'s frequency:`, err?.message ?? err);
  }
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.SaveRerollReactionChat", {
      name: esc(reactor.name),
      reaction: esc(chosen.def.label),
      saver: esc(saver.name),
    }),
  });
  return true;
}

/**
 * #1392: commits a deterministic save reaction (Golden Luck, Reality Twist, Abrogation of
 * Consequences, Free Mind, a character's save-bonus feat) that already corrected a
 * system-rolled save's one chat card before it existed. `c` is the card's
 * `saveReactionIntercept` record. Active GM only (the caller checks): re-validates against
 * authoritative state (round, reaction unused, the reaction still applies to the recorded
 * save), then runs the reaction's own effects once (reaction used, frequency / recharge,
 * the public line). The card is already corrected, so no "apply by hand" note. Returns
 * true when committed, false when no longer valid (the card stands, nothing is applied twice).
 */
export async function commitSaveAdjustmentReaction(combat, c) {
  const members = Array.from(combat?.combatants ?? []);
  const reactor = members.find((m) => m.id === c?.reactorId);
  const saver = members.find((m) => m.id === c?.saverId);
  if (!reactor || !saver || combat.round !== c.round || getReactionUsed(combat, reactor.id, combat.round)) return false;
  const event = { outcome: c.original, total: c.total ?? null, natural: c.natural ?? null, dc: c.dc, saveSlug: c.saveSlug, traits: c.traits ?? [], owned: true };
  const chosen = collectSaveReactionOptions(combat, saver, event).find((o) => o.reactor.id === reactor.id && o.def.id === c.defId);
  if (!chosen) return false;
  const result = await executeSaveReaction(combat, chosen, { source: "policy", rationale: null }, { event }, null);
  return !!result?.adjustedOutcome;
}

/** #960: the GM's answer to a Slough Skin confirm card. */
export async function answerConditionReaction(combat, pending, reactor, def, use) {
  if (!use || !reactor || !def) return;
  const item = pending.condition?.itemUuid ? await fromUuid(pending.condition.itemUuid) : null;
  if (!item) return;
  const item2 = reactionItemsFor(reactor.actor).find((f) => f.def.id === def.id)?.item;
  await executeConditionReaction(
    combat,
    { reactor, def, ctx: { item: item2, conditionSlug: pending.condition.conditionSlug } },
    { source: "gm", rationale: null },
  );
  await item.delete();
}

/**
 * #1452: the Stealth bonus `sneakerToken`'s cover gives against the observing
 * `hostileToken`, as a number (0 when none). Rules (pf2e 8.5.0 packs): standard
 * cover +2 / greater +4 to "Stealth checks to Hide or Sneak"; lesser cover
 * "Can Hide: No", so `coverBetween(..., forRoll: "stealth")` maps it to none.
 * The line runs from the observer to the sneaker. Never throws; any failure is
 * 0 so detection always runs.
 */
export function stealthCoverBonus(combat, sneakerToken, hostileToken) {
  try {
    if (!combat || !sneakerToken || !hostileToken) return 0;
    // A token without a real position (a bare stub, an unplaced token) has no
    // line to draw; hasLineOfSight would walk NaN cells forever.
    if (![sneakerToken.x, sneakerToken.y, hostileToken.x, hostileToken.y].every(Number.isFinite)) return 0;
    const input = coverInputFor(
      combat,
      { token: hostileToken },
      { token: sneakerToken, actor: sneakerToken.actor },
    );
    const bonus = coverBetween({ ...input, forRoll: "stealth" }).bonus;
    return Number.isFinite(bonus) ? bonus : 0;
  } catch (err) {
    console.warn(`${MODULE_ID} | stealth cover calculation failed; no cover bonus`, err);
    return 0;
  }
}

/** #915: getPendingAgentTurn's NPC-ability vocabulary -- readiness from
 * computeReadyNpcAbilities, then real template placements for each area
 * ability: an emanation is one self-centered placement; a cone uses the
 * breath-weapon cone placements; a burst is centered on each visible
 * opponent within its stated range (the area spells' own burst
 * convention). Any other shape (line, ...) has no placement helper and is
 * not offered. */
export async function computeNpcAbilityVocabulary(
  combat,
  combatant,
  allRawOpponents,
  allRawAllies,
  opponents,
  actionsRemaining,
  gridSize,
  placers = {}, // #2970: the read-only gate printout swaps the template-making placements for plain geometry
) {
  const placeArea = placers.area ?? computeAreaPlacements;
  const placeCone = placers.cone ?? computeConePlacements;
  const { readyAreaAbilities: rawArea, readySingleTargetAbilities } =
    computeReadyNpcAbilities(combat, combatant, [...allRawOpponents, ...allRawAllies]);
  const readyAreaAbilities = [];
  for (const ability of rawArea) {
    if (ability.cost > actionsRemaining) continue;
    // #1608: a groundOnly ability's placements count (and centre on) grounded creatures only.
    const rawOpponents = ability.groundOnly ? allRawOpponents.filter((o) => !isAirborne(o.token)) : allRawOpponents;
    const rawAllies = ability.groundOnly ? allRawAllies.filter((o) => !isAirborne(o.token)) : allRawAllies;
    let placements;
    if (ability.areaType === "emanation") {
      placements = await placeArea(
        combat,
        [{ centerType: "self", centerId: null, originToken: combatant.token }],
        rawOpponents,
        rawAllies,
        ability.distanceFeet,
        ability,
      );
    } else if (ability.areaType === "cone") {
      placements = await placeCone(
        combat,
        combatant.token,
        rawOpponents,
        ability.distanceFeet,
        rawAllies,
        ability,
      );
    } else if (ability.areaType === "burst" && ability.rangeFeet) {
      const centers = npcBurstCenters(combat, combatant, rawOpponents, npcAbilityRangeSquares(ability.rangeFeet), gridSize);
      placements = await placeArea(
        combat,
        centers,
        rawOpponents,
        rawAllies,
        ability.distanceFeet,
        ability,
      );
    } else {
      continue;
    }
    readyAreaAbilities.push({ ...ability, placements });
  }
  return buildNpcAbilityVocabulary({
    readyAreaAbilities,
    readySingleTargetAbilities,
    opponents,
    actionsRemaining,
  });
}

// --- #1421: Swallow Whole -------------------------------------------------

/**
 * #1688: whether `item` is a reviewed event-history ability (npc-event-history.mjs) whose history holds right
 * now: `{ entry, targetId, damagedIds, victimIds? }` or null (#2799: `victimIds` for a `targets: "damaged"` rider). The entry's predicates are read against the creature's event
 * log, its frequency must not be spent and there must be something to gain (a heal needs HP missing, Soulfire
 * Inhalation a creature damaged, a rider its live target, Keep Up With Me! an eligible ally). Re-resolved live by
 * the executor. A changed description (hash mismatch) is not an entry, so is never offered.
 */
export async function eventHistoryCandidate(combat, combatant, item) {
  const entry = matchEventEntry(await loadEventTable(), item);
  if (!entry) return null;
  const actor = combatant.actor;
  const ctx = { combat, combatantId: combatant.id };
  if (!entry.requirements.every((p) => npcSelfRequirementHolds(p, actor, [], ctx))) return null;
  const log = getCreatureLog(combat, combatant.id);
  const last = log.current.at(-1);
  if (entry.frequency) {
    const uses = item.system?.frequency?.value;
    if (typeof uses === "number" && uses <= 0) return null;
    const window = { round: "turn", minute: "minute" }[entry.frequency.per];
    if (window && npcSelfRequirementHolds({ type: "usedAbilityRecently", name: item.name, window }, actor, [], ctx)) return null;
  }
  const hp = actor?.system?.attributes?.hp;
  const hpMissing = typeof hp?.value === "number" && hp.value < hp.max;
  const damagedIds = last?.damagedIds ?? [];
  if (entry.heal?.perDamaged && !damagedIds.length) return null;
  if (entry.rider?.kind === "healConditions" && !hpMissing) return null; // Rampant Growth: HP missing
  const slug = actionItemSlug(item);
  let effectSlug = null;
  if (entry.effect) {
    const effect = await fromUuid(entry.effect.uuid);
    if (!effect) return null;
    effectSlug = effect.slug;
    if (entry.rider?.kind !== "allyEffect" && entry.rider?.kind !== "lastStrikeTargetEffect" && actorAlreadyHasEffectFrom(actor, item, effectSlug)) return null;
  }
  let targetId = null;
  let victimIds;
  if (entry.rider?.kind === "condition" && entry.rider.targets === "damaged") {
    // #2799: every creature the last action damaged that is still standing and not immune to the ability (Suck Blood: "Each victim"); none left: no offer
    victimIds = damagedIds.filter((id) => {
      const victim = combatantById(combat, id);
      return !!victim && !victim.isDefeated && !!victim.actor && !hasAbilityImmunity(victim.actor, slug);
    });
    if (!victimIds.length) return null;
  } else if (entry.rider?.kind === "condition" || entry.rider?.kind === "saveOutcomes" || entry.damage) {
    // the rider's (or the minimum damage's) target is the last action's first target, still standing and not immune
    const target = combatantById(combat, last?.targetIds?.[0]);
    if (!target || target.isDefeated || !target.actor || hasAbilityImmunity(target.actor, slug)) return null;
    targetId = target.id;
  } else if (entry.rider?.kind === "lastStrikeTargetEffect") {
    // #3609 Create Opening: the opponent the last Strike hit, still standing, not already penalised by this creature's effect (the log's first target; the requirement proved a hit)
    const target = combatantById(combat, last?.targetIds?.[0]);
    if (!target || target.isDefeated || !target.actor || target.id === combatant.id || hasAbilityImmunity(target.actor, slug)) return null;
    if (actorAlreadyHasEffectFrom(target.actor, item, effectSlug)) return null;
    targetId = target.id;
  } else if (entry.rider?.kind === "tumbleThenEffect") {
    // #3610: the nearest standing opponent within the creature's Speed (a Tumble Through is a Stride through its space) that does not already
    // carry this creature's Distracting Halfling effect
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const speed = landSpeedFeet(actor); // #3610 (live): the prepared system.movement.speeds.land.value; a live NPC has no attributes.speed
    if (!(speed > 0) || !combatant.token) {
      console.debug(`${MODULE_ID} | #3610: ${item.name} not offered to ${combatant.name ?? combatant.id}: ${combatant.token ? "no readable land Speed (system.movement.speeds.land.value)" : "no token"}`);
      return null;
    }
    const foe = combatantOpponents(combat, combatant)
      .filter((c) => !c.isDefeated && c.actor && c.token && !hasAbilityImmunity(c.actor, slug) && !hasDistractingHalfling(c.actor, actor.id))
      .map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) })) // #4441
      .filter(({ d }) => d <= speed)
      .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)))[0]?.c;
    if (!foe) {
      console.debug(`${MODULE_ID} | #3610: ${item.name} not offered to ${combatant.name ?? combatant.id}: no standing opponent within ${speed} ft without its effect`);
      return null;
    }
    targetId = foe.id;
  } else if (entry.rider?.kind === "allyEffect") {
    // the nearest eligible ally in range, never one carrying an excluded trait (a troop)
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const descriptor = { family: "allyEffectSingle", params: { rangeFeet: entry.rider.rangeFeet, targetFilter: "creature" } };
    const ally = resolveAllyBuffTargets(combat, combatant, descriptor, item, effectSlug)
      .filter((c) => !entry.rider.excludeTraits.some((t) => Array.from(c.actor?.system?.traits?.value ?? []).includes(t)))
      .map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) })) // #4441
      .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)))[0]?.c;
    if (!ally) return null;
    targetId = ally.id;
  }
  return { entry, targetId, damagedIds, ...(victimIds ? { victimIds } : {}) };
}

/**
 * #1701: whether `item` is a reviewed choose-one ability offered by the creature's event log (a requirements entry:
 * Wicked Bite, Thrune Agent's Debilitating Strike): `{ entry, target, targetId, critical, options }` or null. The
 * entry's predicates are read against the log, the target is the last Strike's first target (still standing), and
 * `options` are the expanded options (`both` only after a critical hit; a debilitation already carried, or one that
 * would change nothing, is dropped). A trigger entry (Kharostan's, the Strike-hit debilitations) is a reaction, never
 * offered here. Re-resolved live by the executor; a changed description is not an entry, so never offered.
 */
export async function chooseOneCandidate(combat, combatant, item) {
  const entry = matchChooseOneEntry(await loadChooseOneTable(), item);
  if (!entry || entry.trigger || !entry.requirements) return null;
  const actor = combatant.actor;
  const ctx = { combat, combatantId: combatant.id };
  if (!entry.requirements.every((p) => npcSelfRequirementHolds(p, actor, [], ctx))) return null;
  if (entry.frequency === "item") {
    const uses = item.system?.frequency?.value;
    if (typeof uses === "number" && uses <= 0) return null;
  }
  const last = getCreatureLog(combat, combatant.id).current.at(-1);
  const target = combatantById(combat, last?.targetIds?.[0]);
  if (!target || target.isDefeated || !target.actor || target.id === combatant.id) return null;
  const critical = last.outcome === "criticalSuccess";
  let options = expandOptions(entry, { critical });
  if (entry.kind === "debilitation") options = options.filter((o) => debilitationUseful({ ...debilitationCtx(combat, combatant, target), option: entry.options.find((x) => x.key === o.key) }));
  if (!options.length) return null;
  return { entry, target, targetId: target.id, critical, options };
}

/**
 * #1700: whether `item` is a reviewed spell weapon rider (npc-spell-weapon-riders.mjs) usable right now:
 * `{ entry }` or null. The entry's requirement (the previous action was a non-cantrip cast) is read from the
 * creature event log, its once-per-turn frequency must not be spent, its Strike (a trident) must be owned and its
 * own effect not already on the creature. Divine Weapon is a trigger (npc-own-event.mjs), never offered here.
 * Re-resolved live by the executor; a changed description is not an entry, so never offered.
 */
export async function riderCandidate(combat, combatant, item) {
  const entry = matchRiderEntry(await loadRiderTable(), item);
  if (!entry || entry.family === "divineWeapon") return null;
  const actor = combatant.actor;
  const ctx = { combat, combatantId: combatant.id };
  if (entry.family === "volcanicPurge") {
    // one pending purge at a time; the named breath must be ready with a target (its cost joins the actions needed)
    if (getAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY) === entry.purge.breathSlug) return null;
    const breath = await purgeBreathOffer(combat, combatant, entry);
    return breath ? { entry, breathCost: breath.cost, breathName: breath.name } : null;
  }
  if (!entry.requirements.every((p) => npcSelfRequirementHolds(p, actor, [], ctx))) return null;
  if (entry.frequency === "item") {
    const uses = item.system?.frequency?.value;
    if (typeof uses === "number" && uses <= 0) return null;
    if (npcSelfRequirementHolds({ type: "usedAbilityRecently", name: item.name, window: "turn" }, actor, [], ctx)) return null;
  }
  if (entry.requiresStrike && !(actor.system?.actions ?? []).some((a) => a.type === "strike" && (a.slug ?? a.item?.slug) === entry.requiresStrike)) return null;
  if (hasRiderEffect(actor, entry.key)) return null;
  if (entry.effectUuid && typeof (await fromUuid(entry.effectUuid))?.toObject !== "function") return null;
  return { entry };
}

/**
 * #1760: the foes `combatant` can mark with the reviewed marked-target ability `item` right now, nearest first
 * then the lowest HP fraction: `[{ entry, target }]` (empty when the item has no table entry, its frequency is
 * spent, or the caster has no active token on the viewed canvas -- the system ignores a TokenMark then). Foe
 * facts are read live: sight from the wall-aware line, hearing from the CASTER (the texts say "see or hear the
 * prey": a deafened or unreadable caster hears nothing), distance footprint-aware, the foe's token uuid must
 * resolve; a Blinded caster sees no foe (#3374). The foe this ability already marks is not offered again. Re-resolved live by the executor.
 */
export async function markedTargetCandidates(combat, combatant, item) {
  const entry = markedEntryFor(item, await loadMarkedTable());
  if (!entry) return [];
  const actor = combatant.actor;
  if (typeof actor?.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return [];
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0) return [];
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const casterHears = actor.conditions != null && !actorIsDeafened(actor);
  const casterSees = actor.conditions != null && !actorHasCondition(actor, "blinded"); // #3374: "see" is the caster's own sight, fail-closed like hearing
  const pool = detectableOpponents(combat, combatant).filter((c) => c.actor && c.token?.uuid);
  const current = markEffectsToRemove(actor.itemTypes?.effect ?? [], entry.abilitySlug, combatant.id)
    .map((e) => e.flags?.[MODULE_ID]?.markTargetTokenUuid);
  const currentFoe = pool.find((c) => current.includes(c.token.uuid));
  const byId = new Map();
  const foes = pool.map((c) => {
    const hp = c.actor.system?.attributes?.hp;
    const traits = c.actor.system?.traits?.value ?? [];
    byId.set(c.id, { c, fraction: hp?.max > 0 ? hp.value / hp.max : 1 });
    return {
      id: c.id, defeated: c.isDefeated === true,
      hasLineOfSight: casterSees && combatantsSee(combat, combatant, c),
      canHear: casterHears,
      distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
      willMod: c.actor.saves?.will?.mod, living: !traits.includes("undead") && !traits.includes("construct"),
    };
  });
  const allyFacts = entry.allyEffect ? markedAllyFacts(combat, combatant, entry) : [];
  // #1760 Task 3: the audience is per foe (an ally already marked on THAT foe is skipped); an entry whose caster
  // does not gain the mark (Davai!) with no audience for a foe has nothing to do, so that foe is not offered.
  return legalFoes(entry, foes, { currentFoeId: currentFoe?.id ?? null })
    .map((f) => ({ ...byId.get(f.id), distanceFeet: f.distanceFeet }))
    .sort((a, b) => a.distanceFeet - b.distanceFeet || a.fraction - b.fraction || String(a.c.id).localeCompare(String(b.c.id)))
    .map(({ c }) => ({ entry, target: c, audience: markedAudience(entry, allyFacts, c.token.uuid) }))
    .filter((found) => entry.selfGains !== false || found.audience.length > 0)
    .slice(0, vocabularyCap(TARGETED_SELF_EFFECT_VOCABULARY_CAP)); // #922: the same per-ability cap as the other one-entry-per-target abilities
}

/**
 * #1761: the foe sets `combatant` can use the reviewed check-and-debuff ability `item` on right now:
 * `[{ entry, targets }]` (`one`: one entry per legal foe; `two` and `area`: one entry with the best two or every
 * legal foe; empty when the item has no table entry, its frequency is spent, nothing is legal, or the caster has no
 * active token). Foe facts are read live: line of sight from the wall-aware line, hearing (and a shared language)
 * from `hearsAndUnderstands` with the caster's silenced state, distance footprint-aware, the foe's DC from its
 * statistic, an active immunity window against this ability (or Demoralize's own), and immunity to the traits the
 * check carries. Foes are ranked nearest first, then the lowest HP fraction. Re-resolved live by the executor.
 */
export async function checkAbilityCandidates(combat, combatant, item) {
  // #4549: an item may carry an ally row and a foe row (Witty Repartee); each row resolves its own targets, the ally row first.
  const out = [];
  for (const entry of checkEntriesFor(item, await loadCheckTable())) out.push(...(await checkCandidatesForEntry(combat, combatant, item, entry)));
  return out;
}

async function checkCandidatesForEntry(combat, combatant, item, entry) {
  const actor = combatant.actor;
  if (typeof actor?.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return [];
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0) return [];
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return [];
  if (entry.check?.kind === "recallKnowledge" && !bestRecallSkill(actor, entry.check.skills)) return []; // #3266: none of the listed skills is readable
  if (entry.targets.mode === "self") return [selfCheckCandidate({ entry, item, combatant, now: globalThis.game?.time?.worldTime ?? 0, immunityUntil: getNpcAbilityImmunityUntil(combat, item.id, combatant.id) })].filter(Boolean); // #3215: a stance rolled for the marshal itself, no foe
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const rangeFeet = entry.targets.rangeFeet;
  const traits = [...(item.system?.traits?.value ?? []), ...(entry.extraTraits ?? [])];
  const now = globalThis.game?.time?.worldTime ?? 0;
  const silenced = actorIsSilenced(actor);
  const casterSees = actor.conditions != null && !actorHasCondition(actor, "blinded"); // #3268
  const byId = new Map();
  // #3491 (live FAIL: Goblin Song offered against a troop): a `one` / `two` row whose effect lands on the target covers fewer than 5 creatures, so a troop (any segment) is not a legal target (NPC Core, Troop Defenses); the pick takes the next legal foe. `area` (every foe in range) keeps it.
  const troopImmune = entry.effectOnTarget === true && entry.targets.mode !== "area";
  const pool = entry.side === "ally" ? combatantAllies(combat, combatant).filter((c) => c !== combatant) : combatantTargets(combat, combatant); // #4549: an ally row reads the caster's allies, never the caster
  const foes = pool.filter((c) => c.actor && c.token && !(troopImmune && isTroop(c.actor))).map((c) => {
    const hp = c.actor.system?.attributes?.hp;
    byId.set(c.id, { c, fraction: hp?.max > 0 ? hp.value / hp.max : 1 });
    const distanceFeet = nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    const hearing = {
      distanceFeet, rangeFeet, userSilenced: silenced, userLanguages: actor.system?.details?.languages?.value ?? null,
      allyDeafened: c.actor.conditions == null ? null : actorIsDeafened(c.actor),
      allyLanguages: c.actor.system?.details?.languages?.value ?? null,
    };
    const demoralize = entry.check?.kind === "demoralize";
    const dc = entry.check?.kind === "skill" ? c.actor.saves?.[entry.check.dc]?.dc?.value : entry.check?.kind === "recallKnowledge" ? recallDcOf(c) : null; // #3266: the target's Recall Knowledge DC (null: not offered)
    return {
      id: c.id, defeated: c.isDefeated === true, distanceFeet,
      hasLineOfSight: combatantsSee(combat, combatant, c),
      canHear: hearsAndUnderstands({ ...hearing, understand: false }),
      understands: hearsAndUnderstands({ ...hearing, understand: true }),
      dc: Number.isFinite(dc) ? dc : null,
      living: isLivingActor(c.actor), // #3268: "one living creature"
      casterSees, // #3268: a Blinded (or unreadable) caster sees no creature
      immune: demoralize
        ? now < getDemoralizeImmunityUntil(combat, combatant.id, c.id)
        : (entry.check !== null && now < getNpcAbilityImmunityUntil(combat, item.id, c.id)) || (entry.oncePerCreaturePerDay === true && usedRecently(actor, c, entry.key, now)), // #3268
      immuneToTraits: demoralize ? immuneToDemoralize(c.actor) : immuneToTraits(traits, c.actor.attributes?.immunities),
    };
  });
  const legal = legalCheckTargets(entry, foes)
    .map((f) => ({ ...byId.get(f.id), distanceFeet: f.distanceFeet }))
    .sort((a, b) => a.distanceFeet - b.distanceFeet || a.fraction - b.fraction || String(a.c.id).localeCompare(String(b.c.id)))
    .map(({ c }) => c);
  if (!legal.length) return [];
  if (entry.targets.mode === "one") return legal.slice(0, vocabularyCap(TARGETED_SELF_EFFECT_VOCABULARY_CAP)).map((c) => ({ entry, targets: [c] }));
  return [{ entry, targets: legal.slice(0, targetCap(entry)) }];
}

/** #1748: what the Ballad of the cast-with-ability family reads from this file (the ally-area resolver and the system-built effect source), handed to npc-cast-with-ability-runtime.mjs. */
export function castAbilityHost(combat, combatant) {
  return { combat, combatant, resolveAllyBuffTargets, effectSource: agentSelfEffectSource };
}

/**
 * #1702: whether `item` is the reviewed Fungal Possession (npc-fungal-possession.mjs) and its requirement holds
 * right now (the last action was a Strike that killed a target of size Medium or smaller, read from the creature
 * event log) and the killed target's token is still on the scene: `{ entry, hostId, corpseTokenId }` or null.
 * Re-resolved live by the executor. A changed description (hash mismatch) is not an entry.
 */
export async function possessionCandidate(combat, combatant, item) {
  const entry = matchPossessionEntry(await loadPossessionTable(), item);
  if (!entry) return null;
  const ctx = { combat, combatantId: combatant.id };
  if (!entry.requirements.every((p) => npcSelfRequirementHolds(p, combatant.actor, [], ctx))) return null;
  const last = getCreatureLog(combat, combatant.id).current.at(-1);
  const host = combatantById(combat, last?.targetIds?.[0]);
  const token = host?.token?.document ?? host?.token;
  const tokenId = token?.id ?? host?.tokenId ?? null;
  if (!host || !token || tokenId == null) return null;
  const onScene = combat.scene?.tokens?.get ? combat.scene.tokens.get(tokenId) : token; // a deleted corpse token cannot be entered
  if (!onScene) return null;
  return { entry, hostId: host.id, corpseTokenId: tokenId };
}

/**
 * #1591: whether `item` is a reviewed `foeAreaDamage` ability (the ravener's Manipulate Flames) that has a target
 * right now: `{ descriptor, foes }` or null. The foes are the detectable opponents within the entry's range (by
 * their PF2e distance) taking persistent damage of the entry's type; allies and anyone else are never hit. A table
 * that failed to load, or text that no longer matches its hash, yields null.
 */
export async function fireAreaCandidate(combat, combatant, item) {
  const entry = fireEntryFor(item, await loadFireTable());
  if (entry?.family !== "foeAreaDamage") return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const foes = foesInFireRange({
    foes: withBondedGuardians(detectableOpponents(combat, combatant), combat), // #2857: a host in the area brings its hidden guardian; its own persistent fire decides
    distanceFeetOf: (c) => nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
    rangeFeet: entry.rangeFeet,
    persistentType: entry.persistentType,
  });
  if (!foes.length) return null;
  const cost = item.system?.actionType?.value === "action" ? Number(item.system?.actions?.value) : NaN;
  if (!(cost >= 1 && cost <= 3)) return null;
  const descriptor = {
    family: "foeAreaDamage", cost, frequency: null, requirements: [], rechargeFormula: null, crossRecharge: null,
    glowRider: false, corpse: null, conditions: [],
    params: { damage: entry.damage, damageType: entry.damageType, rangeFeet: entry.rangeFeet, persistentType: entry.persistentType },
  };
  return { descriptor, foes };
}

/**
 * #1980: whether `item` is a reviewed Totum Font self ability that can be used right now: `{ entry, cost, targets,
 * targetId, summary }` or null. Every gate is checked live: the table entry (name and text hash), the font's own
 * attunement roll option (an unreadable list never meets it), a 1..3-action item, and the family's own target gate.
 * `eruptionPush` (Overflowing Tide): the font's Elemental Eruption must be present and readable (readEruption),
 * and a detectable opponent must stand in its emanation.
 */
export async function fireSelfCandidate(combat, combatant, item) {
  const entry = fireEntryFor(item, await loadFireTable());
  if (!entry || !FIRE_SELF_FAMILIES.has(entry.family)) return null;
  // Entomb is a free action (cost 0); every other family is a 1..3-action item.
  const free = entry.family === "afterStrikeUse";
  const type = item.system?.actionType?.value;
  if (type !== (free ? "free" : "action")) return null;
  const cost = free ? 0 : Number(item.system?.actions?.value);
  if (!free && !(cost >= 1 && cost <= 3)) return null;
  let options = null;
  try {
    options = combatant.actor?.getRollOptions?.() ?? null;
  } catch {
    options = null;
  }
  if (!attunementMet(options, entry.requiresRollOption)) return null;
  if (entry.family === "afterStrikeUse") {
    // "its last action was a successful tendril Strike": the turn's lastAction record (a Strike that hit, by that
    // limb); the Grapple is on that Strike's target, who must still be a detectable opponent and not already held.
    const last = getAgentTurnState(combat, combatant.id).lastAction;
    if (!lastActionSatisfies(last, [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: entry.afterStrike.limb }])) return null;
    const target = detectableOpponents(combat, combatant).find((c) => c.id === last.strike.targetId && !c.isDefeated);
    if (!target) return null;
    if (grabEntriesOf(combat, combatant.id).some((g) => g.targetId === target.id)) return null;
    return { entry, cost, targets: [target], targetId: target.id, summary: `${item.name}: attempt an Athletics check to Grapple ${namesOf([target])[0]}, the target of the last Strike (free action)` };
  }
  if (entry.family === "areaSaveCondition") {
    // The radius, save and DC are the item's own text; an entry that disagrees with it is not offered.
    const read = readAreaSave(item);
    if (!read || read.radiusFeet !== entry.radiusFeet || read.save !== entry.save || read.dc !== entry.dc) return null;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const measure = (a, b) => pf2eDistanceFeet(a, b, gridSize, gridDistanceFt);
    // #4431: "each creature within 20 feet": a troop is judged SEGMENT by segment and a segment must be fully within (NPC Core p. 231), each saving on its own
    const targets = withBondedGuardians(detectableOpponents(combat, combatant), combat).flatMap((c) => segmentViews(c)).filter((c) => inEmanationReach(measure, combatant.token, c, read.radiusFeet, gridSize)); // #2360
    if (!targets.length) return null;
    return {
      entry, cost, targets, targetId: null, read,
      summary: `${item.name}: ${namesOf(targets).join(", ")} must succeed at a ${read.save} DC ${read.dc} save or become ${entry.onFail.condition} ${entry.onFail.value} for ${entry.onFail.durationSeconds / 60} minute (${entry.escalation.condition} for one already ${entry.escalation.whenCarrying} by ${entry.escalation.source})`,
    };
  }
  if (entry.family === "eruptionPush") {
    const eruption = actorActionItems(combatant.actor).find((i) => actionItemSlug(i) === entry.then.itemSlug);
    const read = eruption ? readEruption(eruption) : null;
    if (!read) return null;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const targets = withBondedGuardians(detectableOpponents(combat, combatant), combat).filter((c) => nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= read.distanceFeet); // #2857: the Eruption's save and damage reach the hidden guardian; the push does not (applyNpcEruptionPush) // #4441
    if (!targets.length) return null;
    return {
      entry, cost, targets, targetId: null,
      summary: `${item.name}: ${eruption.name} (${read.formula} ${breathDamageType(eruption, combatant.actor, read.damageType)}, basic ${read.save} DC ${read.dc}) on ${namesOf(targets).join(", ")}, then each is pushed ${entry.push.feet} feet (${entry.push.successFeet} on a successful save)`,
    };
  }
  return null;
}

/**
 * #1980: how many opposing creatures each element's reviewed ability could reach from where `combatant` is now
 * (element to count; the most any one ability of that element reaches): Tempest Charge the creatures beyond reach
 * and within the Fly move plus reach, Serrated Flurry the creatures in reach when there are enough for its Strikes,
 * Entomb the creatures in reach, Overflowing Tide the creatures in the Eruption's emanation, Briar's Hold the
 * creatures within its radius. An ability the font does not carry, or whose text cannot be read, counts 0, and the
 * fire abilities (which need a creature already burning) count 0. A rough "has targets" signal, not a plan.
 */
export function attunementTargetCounts(combat, combatant, table) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const actor = combatant.actor;
  const items = actorActionItems(actor);
  const distances = detectableOpponents(combat, combatant).map((c) => nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))); // #4441
  const within = (feet) => distances.filter((d) => d <= feet).length;
  const reachOf = (limb) => {
    const strike = Array.from(actor?.system?.actions ?? []).find((a) => a?.slug === limb);
    return strike ? actionReachSquares(strike, gridDistanceFt) * gridDistanceFt : 0;
  };
  const counts = {};
  for (const entry of table) {
    const element = typeof entry.requiresRollOption === "string" && entry.requiresRollOption.startsWith("elemental-attunement:") ? entry.requiresRollOption.slice("elemental-attunement:".length) : null;
    if (!element) continue;
    const item = items.find((i) => fireEntryFor(i, table) === entry);
    if (!item) continue;
    let n = 0;
    if (entry.family === "moveThenStrike") {
      const reach = reachOf(entry.strike.limb);
      n = reach ? within(entry.move.feet + reach) - within(reach) : 0;
    } else if (entry.family === "multiStrike") {
      const reach = reachOf(entry.limb);
      n = within(reach) >= entry.strikes ? within(reach) : 0;
    } else if (entry.family === "afterStrikeUse") {
      n = within(reachOf(entry.afterStrike.limb));
    } else if (entry.family === "eruptionPush") {
      const eruption = items.find((i) => actionItemSlug(i) === entry.then.itemSlug);
      const read = eruption ? readEruption(eruption) : null;
      n = read ? within(read.distanceFeet) : 0;
    } else if (entry.family === "areaSaveCondition") {
      const read = readAreaSave(item);
      n = read ? within(read.radiusFeet) : 0;
    }
    counts[element] = Math.max(counts[element] ?? 0, n);
  }
  return counts;
}

/** #1980: the font's attunement state: `{ item, elements, current, counts }`, or null when it has no reviewed
 * attunement item or its current element cannot be read. */
export async function attunementState(combat, combatant) {
  const table = await loadFireTable();
  const found = findAttunement(combatant.actor, table);
  if (!found) return null;
  let options = null;
  try {
    options = combatant.actor.getRollOptions?.() ?? null;
  } catch {
    options = null;
  }
  const current = currentAttunement(options, found.elements);
  if (!current) return null;
  return { ...found, current, table, counts: attunementTargetCounts(combat, combatant, table) };
}

/**
 * #1980: the free attunement change when initiative is rolled ("or as a free action when they roll initiative"):
 * the element whose abilities reach the most creatures from the opening positions, the current one when none does
 * (or on a tie). Returns `{ switched, element?, note? }`; `switched` is false when nothing changed or the system
 * did not take the write (the note says so).
 */
export async function switchAttunementAtInitiative(combat, combatant) {
  const state = await attunementState(combat, combatant);
  if (!state) return { switched: false };
  const element = chooseAttunement({ elements: state.elements, current: state.current, targetsByElement: state.counts });
  if (!element || element === state.current) return { switched: false };
  const result = await switchAttunement(combatant.actor, element, state.table);
  return result.switched ? { switched: true, element } : { switched: false, note: result.note };
}

/**
 * #1421: ends the swallow of `swallowedId`. Removes only what the module
 * applied (recorded conditions, its Remaining Air effect, the Off-Guard it put
 * on the swallower), deletes the record and, unless `place` is false, puts the
 * creature on the first free square beside the swallower (carryDestination;
 * the swallower's token when gone is replaced by the creature's own cell, and
 * none free means the nearest free square and a GM note). `clearRecord: false`
 * leaves the flag alone (the combat is being deleted). Returns `{ exited }`.
 */
export async function endSwallow(combat, swallowedId, { reason = "ended", place = true, clearRecord = true, gridSize = combat?.scene?.grid?.size ?? 100 } = {}) {
  const record = swallowRecordOf(combat, swallowedId);
  if (!record) return { exited: false };
  const combatants = Array.from(combat.combatants ?? []);
  const victim = combatants.find((c) => c.id === swallowedId) ?? null;
  const swallower = combatants.find((c) => c.id === record.swallowerId) ?? null;
  const name = victim?.name ?? swallowedId;
  const gm = [];
  const actor = victim?.actor;
  try {
    for (const slug of record.appliedConditions ?? []) {
      if (actorHasCondition(actor, slug)) await actor.decreaseCondition?.(slug, { forceRemove: true });
    }
    for (const id of record.effectIds ?? []) {
      const effect = actor?.items?.get?.(id) ?? Array.from(actor?.itemTypes?.effect ?? []).find((e) => e.id === id);
      await effect?.delete?.();
    }
    await clearSwallowOffGuard(combat, swallowedId, swallower);
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: clearing ${name}'s swallowed state failed:`, err?.message ?? err);
    gm.push(`${name}: could not clear every swallowed condition; check Grabbed, Slowed and Remaining Air by hand.`);
  }
  if (clearRecord) await writeSwallows(combat, (r) => { delete r[swallowedId]; }, { unset: true });
  if (place && victim?.token) {
    try {
      const placed = await placeSwallowedExit(combat, victim, swallower, record, gridSize);
      if (!placed.adjacent) gm.push(`${name}: no free square beside ${swallower?.name ?? "the swallower"}; placed on the nearest free square.`);
      if (!swallower?.token) gm.push(`${swallower?.name ?? "The swallower"}'s token is gone; ${name} was freed where it stood.`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1421: placing ${name} at the exit failed:`, err?.message ?? err);
      gm.push(`${name}: could not be placed beside the swallower; place the token by hand.`);
    }
  }
  if (gm.length) {
    try {
      await whisperGmContent(`<p><strong>${escHtml(name)}</strong> (${escHtml(reason)}): ${gm.map(escHtml).join(" ")}</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1421: posting the GM note failed:`, err?.message ?? err);
    }
  }
  return { exited: true };
}

/** #1421: the exit square: first free neighbour via carryDestination, else the nearest free square within 8. */
export async function placeSwallowedExit(combat, victim, swallower, record, gridSize) {
  const carrierToken = swallower?.token ?? victim.token;
  const carrierFp = footprint(carrierToken, gridSize);
  const victimFp = footprint(victim.token, gridSize);
  const occupants = otherCombatantFootprints(combat, victim, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const wallBlocked = sceneWallBlockedEdges(combat);
  const isForbidden = forbiddenCellChecker(combat, victim.token); // #1843
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
  const isFree = (cell, { w, h }, { ignoreWalls = false } = {}) => {
    if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + w - 1 > bounds.gx1 || cell.gy + h - 1 > bounds.gy1)) return false;
    if (cellOccupied(cell, occupants, { gw: w, gh: h })) return false;
    if (isForbidden?.(cell, { gw: w, gh: h })) return false;
    if (ignoreWalls) return true;
    const a = { gx: clamp(cell.gx, carrierFp.gx, carrierFp.gx + carrierFp.gw - 1), gy: clamp(cell.gy, carrierFp.gy, carrierFp.gy + carrierFp.gh - 1) };
    const b = { gx: clamp(a.gx, cell.gx, cell.gx + w - 1), gy: clamp(a.gy, cell.gy, cell.gy + h - 1) };
    return !wallBlocked(a, b);
  };
  const size = { w: victimFp.gw, h: victimFp.gh };
  const origin = { gx: carrierFp.gx, gy: carrierFp.gy };
  let cell = carryDestination({ carrierCell: origin, carrierFootprint: { gx: carrierFp.gx, gy: carrierFp.gy, w: carrierFp.gw, h: carrierFp.gh }, carriedFootprint: size, isFree });
  const adjacent = !!cell;
  if (!cell) {
    outer: for (let r = 1; r <= 8; r += 1) {
      for (let gy = origin.gy - r; gy <= origin.gy + r; gy += 1) {
        for (let gx = origin.gx - r; gx <= origin.gx + r; gx += 1) {
          if (Math.max(Math.abs(gx - origin.gx), Math.abs(gy - origin.gy)) !== r) continue;
          if (isFree({ gx, gy }, size, { ignoreWalls: true })) {
            cell = { gx, gy };
            break outer;
          }
        }
      }
    }
  }
  if (!cell) return { adjacent: false, placed: false };
  await placeToken(victim.token, { x: cell.gx * gridSize, y: cell.gy * gridSize, elevation: Number(record.restoreElevation) || 0 });
  return { adjacent, placed: true };
}

/** #1421: every swallow held by `swallowerId` ends (the swallower fell or its token was deleted). */
export async function endSwallowsHeldBy(combat, swallowerId, { reason = "swallower gone" } = {}) {
  const ids = Object.entries(readSwallows(combat)).filter(([, r]) => r?.swallowerId === swallowerId).map(([id]) => id);
  for (const id of ids) await endSwallow(combat, id, { reason });
  return ids.length;
}

/** #1421: combat end -- every swallow ends (conditions, air, off-guard); the
 * record goes with the combat document, so the flag is left alone. Never throws. */
export async function endSwallowsAtCombatEnd(combat) {
  for (const id of Object.keys(readSwallows(combat))) {
    try {
      await endSwallow(combat, id, { reason: "combat ended", place: false, clearRecord: false });
    } catch (err) {
      console.error(`${MODULE_ID} | #1421: ending a swallow at combat end failed:`, err?.message ?? err);
    }
  }
}

/** #1421: updateCombatant hook body -- a defeated swallower frees its victims; a defeated or removed victim's record goes. */
export async function handleSwallowCombatantGone(combatant, changes, { deleted = false } = {}) {
  try {
    if (!deleted && changes?.defeated !== true) return;
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const combat = combatant.combat ?? combatant.parent;
    if (!combat) return;
    await endSwallowsHeldBy(combat, combatant.id, { reason: deleted ? "swallower removed" : "swallower defeated" });
    if (deleted && swallowRecordOf(combat, combatant.id)) {
      await writeSwallows(combat, (r) => { delete r[combatant.id]; }, { unset: true });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: swallower-gone cleanup failed:`, err?.message ?? err);
  }
}

/** #1421: deleteToken hook body -- the token of a swallower is gone: free its victims where they stand (GM told). */
export async function handleSwallowerTokenDeleted(tokenDoc) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    for (const combat of Array.from(game.combats?.contents ?? [])) {
      const gone = Array.from(combat.combatants ?? []).find((c) => c.tokenId === tokenDoc?.id);
      if (!gone) continue;
      // The deleted token is no longer a placement anchor.
      await endSwallowsHeldBy(combat, gone.id, { reason: "swallower's token deleted" });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: swallower token cleanup failed:`, err?.message ?? err);
  }
}

// --- #1421: leaving the swallower (Escape, Rupture, cutting the corpse open) ---

/**
 * #1421: a swallowed creature's Escape. The better of Athletics and Acrobatics
 * against the record's DC; a success frees it beside the swallower
 * (reason "escaped") and releases any OTHER creature the swallower's jaws
 * still grab; a failure changes nothing. `deps.rollSkill(combatant, slug, dc)`
 * -> outcome (defaults to a real skill roll).
 */
export async function executeSwallowEscape(combat, combatant, deps = {}) { // deps.mapIncrement (#3161): Escape has the attack trait
  const record = swallowRecordOf(combat, combatant?.id);
  if (!record) return { performed: false };
  const rollSkill = deps.rollSkill ?? mistDeps(combat).rollSkill;
  const result = await executeEscapeMist(
    combatant,
    {
      markerOf: () => ({ escapeDC: record.escapeDc }),
      rollSkill,
      blockEscape: (c) => blockEscape(combat, c.id), // #2968
      free: async () => {
        await endSwallow(combat, combatant.id, { reason: "escaped" });
        const swallower = Array.from(combat.combatants ?? []).find((c) => c.id === record.swallowerId);
        if (swallower && grabRecordOf(combat, swallower.id)) await releaseGrab(combat, swallower);
      },
    },
    { subject: "the swallower", mapIncrement: deps.mapIncrement ?? 0 },
  );
  return result;
}

/**
 * #1421: the `updateActor` detector for Rupture. A swallower's HP dropped: the
 * HP-before stash says it did, the newest unread damage chat message aimed at
 * it says by how much of which type in ONE attack or spell. Every swallowed
 * creature whose Rupture is met by that single hit's piercing and slashing
 * damage is freed (reason "ruptured"); nothing sums across hits. Active GM
 * only; each message is read once. Returns `{ freed }`. Never throws.
 */
export async function handleSwallowRuptureActorUpdate(actor, changes, options, deps = {}) {
  const none = { freed: [] };
  try {
    if (!actor || !hasDamageSignal(changes, options)) return none; // #2020: damage absorbed by temp HP counts
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return none;
    const hpAfter = actor.system?.attributes?.hp?.value;
    const hpBefore = options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor));
    if (!(damageTakenIn({ changes, options, before: hpBefore, after: hpAfter }) > 0)) return none;
    const located = locateCombatantForActor(actor);
    if (!located) return none;
    const { combat, combatant } = located;
    const held = Object.entries(readSwallows(combat)).filter(([, r]) => r?.swallowerId === combatant.id);
    if (!held.length) return none;
    const now = deps.now?.() ?? Date.now();
    const tokenIds = Array.from(actor.getActiveTokens?.(false, true) ?? []).map((t) => t?.id).filter(Boolean);
    tokenIds.push(...combatantTokenIds(combatant));
    const list = Array.from(deps.messages?.() ?? game.messages?.contents ?? []);
    let found = null;
    for (let i = list.length - 1; i >= 0 && !found; i -= 1) {
      const m = list[i];
      if (!m || (m.id && ruptureMessagesUsed.has(m.id))) continue;
      const stamp = Number(m.timestamp);
      if (Number.isFinite(stamp) && now - stamp > CRITICAL_HINT_TTL_MS) continue;
      if (!messageTargets(m, actor.id, tokenIds) || !damageOfMessage(m)) continue;
      found = m;
    }
    if (!found) return none;
    if (found.id) {
      ruptureMessagesUsed.add(found.id);
      if (ruptureMessagesUsed.size > 200) ruptureMessagesUsed.delete(ruptureMessagesUsed.values().next().value);
    }
    const { instances } = damageOfMessage(found);
    const cutting = instances.filter((i) => i.type === "piercing" || i.type === "slashing");
    const amount = cutting.reduce((sum, i) => sum + i.total, 0);
    const damageTypes = [...new Set(cutting.map((i) => i.type))];
    const freed = [];
    for (const [id, record] of held) {
      if (!ruptureFrees({ damageTypes, amount, rupture: record.rupture })) continue;
      const { exited } = await endSwallow(combat, id, { reason: "ruptured" });
      if (exited) freed.push(id);
    }
    return { freed };
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: Rupture detection failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * #1421: cutting a dead swallower open. After the GM confirms who is spending
 * the combined 3 actions (a weapon or unarmed attack dealing piercing or
 * slashing), every creature it holds is freed (reason "cut"). Returns
 * `{ freed, cutter? }`; a declined or nameless confirm frees nobody.
 */
export async function runSwallowCut({ combat, swallower, confirm = confirmSwallowCut }) {
  const held = Object.entries(readSwallows(combat)).filter(([, r]) => r?.swallowerId === swallower?.id).map(([id]) => id);
  if (!held.length) return { freed: [] };
  const names = held.map((id) => Array.from(combat.combatants ?? []).find((c) => c.id === id)?.name ?? id);
  const defaultCutter = combat.combatant?.name ?? "";
  const answer = await confirm({ names, swallowerName: swallower?.name, defaultCutter });
  if (!answer?.ok || !String(answer.cutter ?? "").trim()) return { freed: [] };
  const cutter = String(answer.cutter).trim();
  const freed = [];
  for (const id of held) {
    const { exited } = await endSwallow(combat, id, { reason: "cut" });
    if (exited) freed.push(id);
  }
  try {
    await postPublicChat(`<p><strong>${escHtml(cutter)}</strong> cuts ${escHtml(names.join(", "))} free of ${escHtml(swallower?.name ?? "the swallower")} (3 actions, piercing or slashing).</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: posting the cut-free note failed:`, err?.message ?? err);
  }
  return { freed, cutter };
}

/** #1421: `renderTokenHUD` handler -- the GM-only "Cut free" button, only on a
 * dead swallower that still holds a swallowed creature. `overrides.run` is a test seam. */
export function handleSwallowCorpseHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(SWALLOW_CUT_SELECTOR)?.remove();
    if (!game.user?.isGM) return;
    const tokenId = app?.object?.document?.id ?? null;
    if (!tokenId) return;
    let found = null;
    for (const combat of Array.from(game.combats?.contents ?? [])) {
      if (!isModuleCombat(combat)) continue;
      const swallower = combatantForTokenId(combat, tokenId);
      if (!swallower) continue;
      const dead = swallower.isDefeated || swallower.actor?.system?.attributes?.hp?.value <= 0;
      if (dead && Object.values(readSwallows(combat)).some((r) => r?.swallowerId === swallower.id)) found = { combat, swallower };
      break;
    }
    if (!found) return;
    const label = game.i18n.localize("PF2EDC.Swallow.CutButton");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = SWALLOW_CUT_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.innerHTML = '<i class="fa-solid fa-scissors"></i>';
    const run = overrides.run ?? (() => runSwallowCut(found));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void run();
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: cut-free HUD button failed:`, err?.message ?? err);
  }
}

/**
 * #1385: a parse-shaped descriptor for an `action` entry of the carry table
 * the creature holds (Haul Away, Slither): a plain move whose modes are the
 * entry's Stride and Fly parts that really carry the captive now. Null with no
 * live grab, for a non-action item, a drifted text, or when no mode carries.
 * The Speed fraction is not part of the plan: carryCappedBudget applies it.
 */
export function carryActionDescriptor(combat, combatant, item) {
  if (!item || !currentGrabTargets(combat, combatant).length) return null; // #1865
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  const hash = descriptionHash(item.system?.description?.value);
  // #1864: a path-damage row (Shoving Shield Wall) is its own descriptor; a row with `requires` is offered only while they hold.
  const entries = carryEntries(combatant.actor, getCarryTable()).filter(
    (e) => e.kind === "action" && !e.impale && !e.pathDamage && !e.hoardDive && e.name === item.name && e.descriptionHash === hash && carryRowGates(combat, combatant, e),
  );
  if (!entries.length) return null;
  const modes = [];
  let via = null;
  for (const entry of entries) {
    for (const key of Array.isArray(entry.mode) ? entry.mode : [entry.mode]) {
      const mode = key === "stride" ? "land" : key === "fly" ? "fly" : key === "swim" ? "swim" : null;
      if (!mode || modes.includes(mode)) continue;
      const cp = carryPlanFor(combat, combatant, mode, entry);
      if (cp?.allowance.carry && !cp.blocked) {
        modes.push(mode);
        via ??= entry;
      }
    }
  }
  if (!modes.length) return null;
  return {
    cost: Number(item.system?.actions?.value) || 1,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    carryAction: true,
    plan: {
      kind: "move", modes, speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: null, jump: false, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null, strikeDamageBonus: null,
      // #1864: the table row this descriptor came from (dropAtEnd, strikeOption); it is the only row whose carry this move may use.
      ...(via.requires || via.dropAtEnd || via.strikeOption ? { carryVia: via } : {}),
    },
  };
}

/**
 * #1864: whether a carry row's `requires` (the #1688 event-log predicates) all hold for `combatant` now. A row with no
 * `requires` always passes. A missing or unreadable log, a thrown predicate or an unknown predicate fails closed.
 */
export function carryRowGates(combat, combatant, entry) {
  if (!entry?.requires?.length) return true;
  try {
    const ctx = { combat, combatantId: combatant.id };
    return entry.requires.every((predicate) => npcSelfRequirementHolds(predicate, combatant.actor, [], ctx) === true);
  } catch {
    return false;
  }
}

/** The movement descriptor of `item` for `combatant`: a reviewed impale row decides on its own (it never falls through to
 * the generic parse, which would drop the impale), else the parsed, carry-table and fire-table chain. */
export function npcMoveDescriptorFor(combat, combatant, item, actor = combatant?.actor) {
  if (impaleActionEntry(combatant, item)) return impaleActionDescriptor(combat, combatant, item);
  return parseMovementAbility(item, timedMoveLookup(actor)) ?? shieldWallDescriptor(combatant, item) ?? moveSaveDescriptor(combatant, item) ?? hoardDiveDescriptor(combat, combatant, item, carryRowGates) ?? diveDescriptor(diveEntryFor(item), item) ?? carryActionDescriptor(combat, combatant, item) ?? fireMoveDescriptor(combat, combatant, item);
}

/**
 * #1385: after a carry move, puts the carried token on an open square beside
 * the carrier (carryDestination: nearest the carrier's pre-move cell `start`,
 * then lowest gy, then gx) at the carrier's elevation, placed with
 * `{ teleport: true }` like every scripted token placement (#141). A square
 * is open when it is in the scene, holds no creature or living cover, and no
 * wall stands between it and the carrier. No open square, a failed placement,
 * a defeated carrier or a vanished captive releases the grab (the creature
 * stays where it is) and whispers the GM. A record without a carry block is
 * left alone. Returns `{ placed, released }`; never throws.
 */
export async function finishCarry(combat, combatant, { start = null, gridSize = combat?.scene?.grid?.size ?? 100 } = {}) {
  const note = async (why) => {
    if (!why) return;
    try {
      await whisperGmContent(`<p><strong>${combatant?.name ?? "A creature"}</strong>: ${why}</p>`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1385: posting the GM note failed:`, err?.message ?? err);
    }
  };
  // #1865: a creature that cannot be set down is released on its own; the others are still placed.
  const releaseOne = async (targetId, why) => {
    await releaseGrab(combat, combatant, { targetId });
    await note(why);
  };
  let placed = false;
  let released = false;
  try {
    const carried = grabEntriesOf(combat, combatant?.id).filter((e) => e.carry);
    if (!carried.length) return { placed: false, released: false };
    if (combatant.isDefeated) {
      await releaseGrab(combat, combatant);
      return { placed: false, released: true };
    }
    const carrierFp = footprint(combatant.token, gridSize);
    const occupants = otherCombatantFootprints(combat, combatant, gridSize);
    const bounds = sceneBounds(combat, gridSize);
    const wallBlocked = sceneWallBlockedEdges(combat);
    const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    for (const entry of carried) {
      const captive = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
      if (!captive?.token || captive.isDefeated) {
        await releaseOne(entry.targetId, null);
        released = true;
        continue;
      }
      const name = captive.name ?? "the carried creature";
      const carriedFp = footprint(captive.token, gridSize);
      // The captive's own square is free for it (it may land beside where it was); every square given
      // to an earlier captive below stays taken.
      const own = occupants.findIndex((f) => f.gx === carriedFp.gx && f.gy === carriedFp.gy && f.gw === carriedFp.gw && f.gh === carriedFp.gh);
      const taken = occupants.filter((_, i) => i !== own);
      const isForbidden = forbiddenCellChecker(combat, captive.token); // #1843
      const isFree = (cell, { w, h }) => {
        if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx + w - 1 > bounds.gx1 || cell.gy + h - 1 > bounds.gy1)) return false;
        if (cellOccupied(cell, taken, { gw: w, gh: h })) return false;
        if (isForbidden?.(cell, { gw: w, gh: h })) return false;
        // The two nearest squares of the carrier and the placed token: no wall between them.
        const a = { gx: clamp(cell.gx, carrierFp.gx, carrierFp.gx + carrierFp.gw - 1), gy: clamp(cell.gy, carrierFp.gy, carrierFp.gy + carrierFp.gh - 1) };
        const b = { gx: clamp(a.gx, cell.gx, cell.gx + w - 1), gy: clamp(a.gy, cell.gy, cell.gy + h - 1) };
        return !wallBlocked(a, b);
      };
      const dest = carryDestination({
        carrierCell: start ?? { gx: carrierFp.gx, gy: carrierFp.gy },
        carrierFootprint: { gx: carrierFp.gx, gy: carrierFp.gy, w: carrierFp.gw, h: carrierFp.gh },
        carriedFootprint: { w: carriedFp.gw, h: carriedFp.gh },
        isFree,
      });
      if (!dest) {
        await releaseOne(entry.targetId, `no open square beside it to set ${name} down, so the grab is released.`);
        released = true;
        continue;
      }
      try {
        await placeToken(captive.token, { x: dest.gx * gridSize, y: dest.gy * gridSize, elevation: Number(combatant.token.elevation) || 0 });
      } catch (err) {
        console.error(`${MODULE_ID} | #1385: placing the carried token failed:`, err?.message ?? err);
        await releaseOne(entry.targetId, `could not place ${name} beside it, so the grab is released.`);
        released = true;
        continue;
      }
      // The captive moved: its old square opens (it is not in `occupants` any more) and its new one is taken.
      if (own >= 0) occupants.splice(own, 1);
      occupants.push({ gx: dest.gx, gy: dest.gy, gw: carriedFp.gw, gh: carriedFp.gh });
      placed = true;
    }
    return { placed, released };
  } catch (err) {
    console.error(`${MODULE_ID} | #1385: finishing a carry failed:`, err?.message ?? err);
    try {
      await releaseGrab(combat, combatant);
    } catch {
      /* releaseGrab never throws; belt and braces */
    }
    return { placed: false, released: true };
  }
}

/**
 * The route half of a posture move (strideByPosture, #932's movement
 * abilities): a real, wall-aware path from `combatant`'s cell toward
 * (`approach`) or away from (`retreat`/`reposition`) `target`, walked up to
 * `speedSquares` -- an approach stops at melee reach, and falls back to
 * `fallbackLanding` when every cell on the shortest path is taken (#606).
 * `straightLine` (Eagle Dive, Sprint: "in a straight line") walks one
 * straight grid line instead of a pathfound route. Moves nothing. Returns
 * `{ status: "ok"|"no-route"|"blocked", start, targetCell, path, waypoint,
 * occupants, stopWithin }`.
 */
export function planPostureWalk(combat, combatant, posture, target, speedSquares, { straightLine = false, mode = "land", passThroughHostiles = false } = {}) {
  const planned = planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode, false, passThroughHostiles);
  // #973: a route cut off ONLY by terrain says so (and what blocked it).
  if (planned.cellCost && (planned.status === "no-route" || planned.status === "blocked")) {
    const plain = planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode, true, passThroughHostiles);
    if (plain.status === "ok") {
      return { ...planned, status: "blocked-by-terrain", terrainKind: blockingTerrainKind(combat, combatant, plain, mode) };
    }
  }
  return planned;
}

export function planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode, ignoreTerrain = false, passThroughHostiles = false) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const moverCost = ignoreTerrain ? undefined : buildMoverCellCost(combat, combatant, mode);
  // The approach goal is the target's own square, only a pathfinding anchor
  // (the walk stops in reach), so terrain on it never bars the route there.
  const goalCell = tokenCell(target.token, gridSize);
  const cellCost = moverCost && posture === "approach"
    ? (cell) => (cell.gx === goalCell.gx && cell.gy === goalCell.gy ? 1 : moverCost(cell))
    : moverCost;
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(
    combat,
    combatant,
    posture === "approach" ? targetCell : null,
    { passThroughHostiles },
  );
  const stopWithin = posture === "approach" ? MELEE_REACH_SQUARES : 0;
  const base = { start, targetCell, stopWithin };
  if (straightLine) {
    const occupants = otherCombatantFootprints(combat, combatant, gridSize);
    const waypoint = straightLineWalk(start, targetCell, posture, speedSquares, stopWithin, isBlocked, bounds, occupants, moverFootprint, cellCost);
    if (!waypoint) return { ...base, status: "blocked", path: null, waypoint: null, occupants, cellCost };
    return { ...base, status: "ok", path: [start, ...waypoint.steps], waypoint, occupants, cellCost };
  }
  const path = posturePath(
    start,
    targetCell,
    posture,
    speedSquares,
    isBlocked,
    bounds,
    moverFootprint,
    cellCost,
  );
  if (!path) return { ...base, status: "no-route", path: null, waypoint: null, occupants: [], cellCost };

  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const waypoint = walkPath(
    path,
    targetCell,
    speedSquares,
    stopWithin,
    occupants,
    moverFootprint,
    cellCost,
  ) ??
    (posture === "approach"
      ? fallbackLanding(
          start,
          targetCell,
          speedSquares,
          stopWithin,
          isBlocked,
          bounds,
          occupants,
          moverFootprint,
          cellCost,
        )
      : null);
  if (!waypoint) return { ...base, status: "blocked", path, waypoint: null, occupants, cellCost };
  return { ...base, status: "ok", path, waypoint, occupants, cellCost };
}

/**
 * #1564: the first Stride of a Stride-and-Strike chain when the target is already in reach: the cheapest walk
 * of at least one square, within `speedSquares`, to a free cell that is still in reach of `target` (`inReach(cell)`;
 * default one square, footprint-aware), by the same terrain, edge-blocking and token-occupancy rules as an approach.
 * Ties on cost go to the cell nearest the start, then lowest row, then lowest column. Same walk shape as
 * planPostureWalk (`status` "ok" | "no-route"); moves nothing.
 */
export function planRepositionWalk(combat, combatant, target, speedSquares, { mode = "land", inReach = null } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const cellCost = buildMoverCellCost(combat, combatant, mode);
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(combat, combatant, null);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const reaches = inReach ?? ((cell) => chebyshevSquares(positionAt(cell, me, gridSize), target.token, gridSize) <= MELEE_REACH_SQUARES + REACH_EPSILON);
  const base = { start, targetCell, stopWithin: 0, occupants, cellCost };
  let best = null;
  for (let dy = -speedSquares; dy <= speedSquares; dy += 1) {
    for (let dx = -speedSquares; dx <= speedSquares; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      if (bounds && (cell.gx < bounds.gx0 || cell.gx > bounds.gx1 || cell.gy < bounds.gy0 || cell.gy > bounds.gy1)) continue;
      if (cellOccupied(cell, occupants, moverFootprint) || !reaches(cell)) continue;
      const path = findPath(start, cell, isBlocked, bounds, 2000, moverFootprint, cellCost);
      if (!path || path.length < 2) continue;
      const cost = pathCost(path, cellCost);
      if (cost > speedSquares) continue;
      const key = [cost, Math.max(Math.abs(dx), Math.abs(dy)), cell.gy, cell.gx];
      const differs = best ? key.findIndex((v, i) => v !== best.key[i]) : -1;
      if (!best || (differs >= 0 && key[differs] < best.key[differs])) best = { key, path };
    }
  }
  if (!best) return { ...base, status: "no-route", path: null, waypoint: null };
  const steps = best.path.slice(1);
  return { ...base, status: "ok", path: best.path, waypoint: { cell: steps.at(-1), steps } };
}

/**
 * #1898: a "moves and Strikes N different creatures" plan (plan.strideStrikes) walks on past the square in reach of the
 * chosen target while movement is left and another creature is not yet in reach of any point on the route
 * (npc-move-strike-route.mjs). Same walk shape back; a plan with one Strike, a Strike per Stride, named Strikes (Darting Flurry) or
 * repeat targets is returned as it was.
 */
function extendMoveStrikeWalk(combat, combatant, spec, target, budget, walk, gridSize, gridDistanceFt) {
  if (!extendsStrikeRoute(spec)) return walk;
  const actions = strideStrikeActions(combatant.actor, spec, gridDistanceFt);
  // #3052: a walk with no waypoint (`blocked` beside the target) extends from where the creature stands, but only when the target is in reach there.
  const walked = walk.waypoint?.steps ?? [];
  if (!walk.waypoint && !npcMoveStrikeFrom(combat, combatant, target, walk.start, actions, gridSize)) return walk;
  const opponents = [target, ...detectableOpponents(combat, combatant).filter((c) => c.id !== target.id)].filter((c) => c.token);
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const steps = extendStrikeRoute(
    { start: walk.start, steps: walked, opponents, maxStrikes: spec.maxStrikes, budgetSquares: budget.squares },
    {
      canStrikeFrom: (cell, opponent) => !!npcMoveStrikeFrom(combat, combatant, opponent, cell, actions, gridSize),
      distanceBetween: (cell, opponent) => chebyshevSquares(positionAt(cell, me, gridSize), opponent.token, gridSize),
      costOf: (cells, from) => pathCost([from, ...cells], walk.cellCost),
      routeTo: (from, opponent, squaresLeft) => {
        const goal = tokenCell(opponent.token, gridSize);
        const cost = walk.cellCost ? (cell) => (cell.gx === goal.gx && cell.gy === goal.gy ? 1 : walk.cellCost(cell)) : undefined;
        const path = posturePath(from, goal, "approach", squaresLeft, movementBlockedEdges(combat, combatant, goal), bounds, moverFootprint, cost);
        return path ? walkPath(path, goal, squaresLeft, MELEE_REACH_SQUARES, walk.occupants, moverFootprint, cost)?.steps ?? null : null;
      },
    },
  );
  if (steps.length === walked.length) return walk;
  return { ...walk, status: "ok", path: [walk.start, ...steps], waypoint: { cell: steps.at(-1), steps } };
}

/** #1564: planNpcMove's `reposition` for a Stride-and-Strike chain plan: the target must already be in reach, and
 * a real first Stride must keep it there. Returns planNpcMove's move result, flagged `reposition`. */
export function planChainReposition(combat, combatant, plan, target, budget, gridSize, gridDistanceFt) {
  const actions = plan.strideStrikeChain ? npcMoveStrikeActions(combatant.actor, [], gridDistanceFt) : strideStrikeActions(combatant.actor, plan.strideStrikes, gridDistanceFt);
  if (!actions.length) return { ok: false, reason: "no-ready-strike" };
  if (!npcMoveStrikeFrom(combat, combatant, target, tokenCell(combatant.token, gridSize), actions, gridSize)) return { ok: false, reason: "not-in-reach" };
  const walk = planRepositionWalk(combat, combatant, target, budget.squares, { mode: budget.mode, inReach: (cell) => !!npcMoveStrikeFrom(combat, combatant, target, cell, actions, gridSize) });
  return walk.status === "ok" ? { ok: true, kind: "move", budget, walk, reposition: true } : { ok: false, reason: walk.status };
}

/**
 * #932: a teleport destination for `combatant` within `rangeSquares` of its
 * own square, or null. PF2e's teleportation needs no path, so walls between
 * don't matter for the move itself, but the destination must be a free
 * square (no creature or living cover) the creature can see from where it
 * stands -- this module's conservative reading, which also keeps it inside
 * the explored map. `next-to`: a square adjacent to `target` (with a clear
 * line to it), the shortest jump first; not offered when already adjacent.
 * `away-from`: the square farthest from `target` (strictly farther than now),
 * then the shortest jump. Ties break on the straightest jump, then grid
 * position, so the choice is deterministic.
 */
export function planNpcTeleport(combat, combatant, posture, target, rangeSquares, { destOk = null } = {}) {
  if (!target?.token || !(rangeSquares > 0)) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const isForbidden = forbiddenCellChecker(combat, me); // #1843
  const current = chebyshevSquares(me, target.token, gridSize);
  if (posture === "next-to" && current <= MELEE_REACH_SQUARES) return null;
  if (posture !== "next-to" && posture !== "away-from") return null;
  const candidates = [];
  for (let dx = -rangeSquares; dx <= rangeSquares; dx += 1) {
    for (let dy = -rangeSquares; dy <= rangeSquares; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      if (
        bounds &&
        (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 ||
          cell.gx + moverFootprint.gw - 1 > bounds.gx1 ||
          cell.gy + moverFootprint.gh - 1 > bounds.gy1)
      )
        continue;
      const distance = chebyshevSquares(positionAt(cell, me, gridSize), target.token, gridSize);
      if (posture === "next-to" ? distance > MELEE_REACH_SQUARES : distance <= current) continue;
      if (cellOccupied(cell, occupants, moverFootprint)) continue;
      if (isForbidden?.(cell, moverFootprint)) continue;
      const jump = Math.max(Math.abs(dx), Math.abs(dy));
      const straightness = dx * dx + dy * dy;
      const key = posture === "next-to"
        ? [jump, straightness, cell.gy, cell.gx]
        : [-distance, jump, straightness, cell.gy, cell.gx];
      candidates.push({ cell, key });
    }
  }
  candidates.sort((a, b) => {
    for (let i = 0; i < a.key.length; i += 1) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i];
    return 0;
  });
  const walls = sceneWallBlockedEdges(combat);
  for (const { cell } of candidates) {
    if (!sightLineClear(start, cell, walls)) continue;
    if (posture === "next-to" && !sightLineClear(cell, targetCell, walls)) continue;
    if (destOk && !destOk(cell)) continue;
    return cell;
  }
  return null;
}

/**
 * #3258: Water Sprint's "smooth water" check on the squares a walk would cross: a failure reason, or null when the line is all
 * water with no difficult terrain. Fails closed: no terrain Regions, no squares or an unreadable square all say "not-smooth-water".
 */
function overWaterProblem(combat, combatant, plan, steps, gridSize) {
  if (!plan.overWaterOnly) return null;
  const ok = lineIsAllWater(makeTerrainContext(combat.scene, gridSize), steps, { elevation: 0 /* a land move reads ground level, as moveElevationFor("land") */, footprint: footprint(combatant.token, gridSize) });
  return ok ? null : "not-smooth-water";
}

/** #4459: the production helpers the forced-route seam reads (it is an import-free leaf, so they arrive here). */
export const forcedRouteDeps = () => ({ tokenCell, footprint, sceneBounds, movementBlockedEdges, buildMoverCellCost, otherCombatantFootprints, cellOccupied, stepLegal, stepCostOf }); // read at call time: the leaves import one another in cycles

/**
 * #932: plans one use of a parsed movement ability (`descriptor`, from
 * parseMovementAbility) against `target` in `posture`, moving nothing.
 * Returns `{ ok: false, reason }` or `{ ok: true, kind, ... }`:
 *  - `teleport`: `{ cell }` (planNpcTeleport).
 *  - `move` (`approach`/`retreat`): `{ budget, walk }` -- planPostureWalk
 *    with the ability's own budget (npcMoveBudget: the best usable Speed
 *    among its movement types, factor, per-move bonus, repeats).
 *  - `strike` (`approach`, or `hitAndRun` for a Strike "at any point during
 *    that movement"): `{ budget, start, steps, action, retreatSquares }` --
 *    walk `steps`, Strike with `action`, then (hitAndRun) move away with the
 *    `retreatSquares` left. A Strike "at the end of that movement" needs the
 *    whole move to end in reach; "at any point" Strikes from the first free
 *    square in reach. An approach that already starts in reach is not
 *    offered (that is a plain Strike).
 */
export function planNpcMove(combat, combatant, descriptor, posture, target, opts = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const plan = descriptor?.plan;
  if (!plan || !target?.token) return { ok: false, reason: "no-target" };
  if (plan.kind === "teleport") {
    // #1743: a reviewed teleport's terrain/light requirements hold at its start and at the destination, and its
    // range is the longer one in moonlight; an unmatched teleport has no extras and plans exactly as before.
    const x = plan.extras ?? null;
    const gate = x?.requireTerrain || x?.requireLight ? teleportPlaceGate(combat, combatant, x) : null;
    if (gate && !gate.holdsAt(tokenCell(combatant.token, gridSize))) return { ok: false, reason: "precondition" };
    const feet = x?.moonlightFeet && sceneInMoonlight(combat.scene) ? x.moonlightFeet : plan.teleportFeet;
    const cell = planNpcTeleport(combat, combatant, posture, target, Math.floor(feet / gridDistanceFt), gate ? { destOk: gate.holdsAt } : {});
    return cell ? { ok: true, kind: "teleport", cell } : { ok: false, reason: "no-destination" };
  }
  const moveBudget = npcMoveBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt);
  // #1385: a plain move of a carrier moves at its carry Speed fraction (strike and chain variants release instead).
  // #2809: an OPTIONAL end Strike (Wailing Dive) does not make the move a Strike plan: it plans as a plain move.
  const budget = requiredEndStrike(plan) || plan.strideStrikes || plan.strideStrikeChain ? moveBudget : carryCappedBudget(combat, combatant, moveBudget, plan.carryVia ?? null);
  if (!budget) return { ok: false, reason: moveBudget ? "carry-blocked" : "no-speed" };
  if (!requiredEndStrike(plan)) {
    // #1564: a chain plan standing in reach of the target may take a real first Stride to another square in reach.
    if (posture === "reposition" && (plan.strideStrikes || plan.strideStrikeChain)) return planChainReposition(combat, combatant, plan, target, budget, gridSize, gridDistanceFt);
    if (posture !== "approach" && posture !== "retreat") return { ok: false, reason: "posture" };
    // #1038: Skittering Assault Strides toward the target, Striking on the way.
    if (plan.strideStrikes) {
      if (posture !== "approach") return { ok: false, reason: "posture" };
      if (!strideStrikeActions(combatant.actor, plan.strideStrikes, gridDistanceFt).length) return { ok: false, reason: "no-ready-strike" };
    }
    // #1388: Dance of Burning War -- the first Stride-and-Strike must be feasible.
    if (plan.strideStrikeChain) {
      if (posture !== "approach") return { ok: false, reason: "posture" };
      const actions = npcMoveStrikeActions(combatant.actor, [], gridDistanceFt);
      if (!actions.length) return { ok: false, reason: "no-ready-strike" };
      const chainWalk = planPostureWalk(combat, combatant, "approach", target, budget.squares, { straightLine: false, mode: budget.mode });
      if (chainWalk.status !== "ok") return { ok: false, reason: chainWalk.status, terrainKind: chainWalk.terrainKind };
      const end = chainWalk.waypoint.steps.at(-1) ?? tokenCell(combatant.token, gridSize);
      if (!npcMoveStrikeFrom(combat, combatant, target, end, actions, gridSize)) return { ok: false, reason: "out-of-reach" };
      return { ok: true, kind: "move", budget, walk: chainWalk };
    }
    const walkOpts = { straightLine: plan.straightLine, mode: budget.mode, passThroughHostiles: plan.passThroughEnemies === true ? true : plan.passThroughMaxSize ?? false };
    let walk = forcedWalkFor(combat, combatant, { budget, passThroughHostiles: walkOpts.passThroughHostiles, deps: forcedRouteDeps() }) ?? planPostureWalk(combat, combatant, posture, target, budget.squares, walkOpts); // #4459: a scratch forced route, else the planner
    if (plan.moveSave?.entry?.set === "path" && !plan.straightLine && walk.status === "ok" && !walk.forced) {
      // #4461: "each creature it passes through" saves: of the planner's own route and the straight line through the target, take the one that enters more creatures
      const countOf = (w) => moveSaveSetFor(plan.moveSave.entry, combat, combatant, [w.start, ...w.waypoint.steps], moveSaveSetOpts(gridSize, gridDistanceFt)).length;
      walk = routeThroughMost([walk, planPostureWalk(combat, combatant, posture, target, budget.squares, { ...walkOpts, straightLine: true })], countOf) ?? walk;
    }
    if (plan.hoardDive) return planHoardDiveMove(combat, combatant, posture, target, budget, walk, { movementBlockedEdges, buildMoverCellCost, otherCombatantFootprints }, MELEE_REACH_SQUARES); // #2217: the Stride must pass through the hoard Region
    if (plan.strideStrikes && (walk.status === "ok" || walk.status === "blocked")) {
      const extended = extendMoveStrikeWalk(combat, combatant, plan.strideStrikes, target, budget, walk, gridSize, gridDistanceFt); // #1898
      if (extended !== walk) return { ok: true, kind: "move", budget, walk: extended };
      // #3052: a target already in reach (the walk is `blocked` beside it, or `ok` with no steps) is only a plain Strike unless the walk goes on to a second creature.
      if (walk.status === "ok") return walk.waypoint.steps.length ? { ok: true, kind: "move", budget, walk } : { ok: false, reason: "already-in-reach" };
    }
    if (walk.status !== "ok") return { ok: false, reason: walk.status, terrainKind: walk.terrainKind };
    const notSmooth = overWaterProblem(combat, combatant, plan, walk.waypoint.steps, gridSize); // #3258
    if (notSmooth) return { ok: false, reason: notSmooth };
    // #2809: the optional end Strike rides on the plain move (its saves and scoring are untouched).
    if (posture === "approach" && isOptionalEndStrike(plan)) {
      const actions = npcMoveStrikeActions(combatant.actor, plan.strike.limbs, gridDistanceFt);
      const from = walk.waypoint.steps.at(-1) ?? tokenCell(combatant.token, gridSize);
      return { ok: true, kind: "move", budget, walk, ...optionalEndStrikePlan({ actions, strikeAt: (cell) => npcMoveStrikeFrom(combat, combatant, target, cell, actions, gridSize), from }) };
    }
    return { ok: true, kind: "move", budget, walk };
  }

  if (posture !== "approach" && !(posture === "hitAndRun" && plan.strike.timing === "any") && !(posture === "reposition" && isBonusStridePlan(plan))) {
    return { ok: false, reason: "posture" };
  }
  const actions = npcMoveStrikeActions(combatant.actor, plan.strike.limbs, gridDistanceFt);
  if (!actions.length) return { ok: false, reason: "no-ready-strike" };
  const start = tokenCell(combatant.token, gridSize);
  const atStart = npcMoveStrikeFrom(combat, combatant, target, start, actions, gridSize);
  if (posture === "approach" && atStart) return { ok: false, reason: "already-in-reach" };
  // #2159: a bonus Stride-and-Strike already in reach takes a real first Stride to another square in reach.
  if (posture === "reposition") {
    return planBonusStrideReposition({
      budget, start, atStart,
      walk: () => planRepositionWalk(combat, combatant, target, budget.squares, { mode: budget.mode, inReach: (cell) => !!npcMoveStrikeFrom(combat, combatant, target, cell, actions, gridSize) }),
      strikeAt: (cell) => npcMoveStrikeFrom(combat, combatant, target, cell, actions, gridSize),
    });
  }
  if (atStart) {
    return { ok: true, kind: "strike", budget, start, steps: [], action: atStart, retreatSquares: budget.squares };
  }
  const walk = planPostureWalk(combat, combatant, "approach", target, budget.squares, { straightLine: plan.straightLine, mode: budget.mode });
  if (walk.status !== "ok") return { ok: false, reason: walk.status, terrainKind: walk.terrainKind };
  const steps = walk.waypoint.steps;
  const notSmooth = overWaterProblem(combat, combatant, plan, steps, gridSize); // #3258
  if (notSmooth) return { ok: false, reason: notSmooth };
  if (plan.dive) {
    // #2397: Powerful Dive -- an enemy the carrier's size or smaller; forward and down enough, read off the token elevations.
    const why = divePlanProblem(plan.dive, { carrierSize: combatant.actor?.system?.traits?.size?.value, targetSize: target.actor?.system?.traits?.size?.value, startElevation: opts.startElevation ?? combatant.token?.elevation ?? 0, landingElevation: target.token?.elevation ?? 0, start, steps, gridDistanceFt });
    if (why) return { ok: false, reason: why };
  }
  if (plan.strike.timing === "end") {
    const action = npcMoveStrikeFrom(combat, combatant, target, steps.at(-1) ?? start, actions, gridSize);
    if (!action) return { ok: false, reason: "out-of-reach" };
    return { ok: true, kind: "strike", budget, start, steps, action, retreatSquares: 0 };
  }
  const moverFootprint = footprint(combatant.token, gridSize);
  for (let i = 0; i < steps.length; i += 1) {
    if (cellOccupied(steps[i], walk.occupants, moverFootprint)) continue;
    const action = npcMoveStrikeFrom(combat, combatant, target, steps[i], actions, gridSize);
    if (!action) continue;
    const retreatSquares = posture === "hitAndRun" ? budget.squares - pathCost([start, ...steps.slice(0, i + 1)], walk.cellCost) : 0;
    if (posture === "hitAndRun" && retreatSquares <= 0) return { ok: false, reason: "no-budget" };
    return { ok: true, kind: "strike", budget, start, steps: steps.slice(0, i + 1), action, retreatSquares };
  }
  return { ok: false, reason: "out-of-reach" };
}

// --- #986: Trample ---------------------------------------------------------

/**
 * #986: plans one Trample toward `target` (moving nothing): the Stride's
 * path may cross eligible hostiles but never walls, living cover, allies,
 * neutrals or larger creatures, ends on an unoccupied square within
 * double-Speed squares, and tramples at least one creature. Tries each
 * landing square along the line through `target`, keeping the route that
 * tramples the most (then walks the least). Returns `{ ok: false, reason }`
 * or `{ ok: true, budget, start, steps, trampleIds, action }`.
 */
export function planNpcTrample(combat, combatant, descriptor, target) {
  const plan = descriptor?.plan;
  if (plan?.kind !== "trample" || !target?.token) return { ok: false, reason: "no-target" };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const budget = carryCappedBudget(combat, combatant, trampleBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt));
  if (!budget) return { ok: false, reason: "no-speed" };
  const action = npcMoveStrikeActions(combatant.actor, [plan.limb], gridDistanceFt)[0] ?? null;
  if (!action) return { ok: false, reason: "no-ready-strike" };
  const moverFootprint = footprint(combatant.token, gridSize);
  const start = tokenCell(combatant.token, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const dx = targetCell.gx - start.gx;
  const dy = targetCell.gy - start.gy;
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  if (n === 0) return { ok: false, reason: "no-route" };
  const { eligible, blockers } = trampleParties(combat, combatant, plan.maxSize, gridSize);
  const wallBlocked = sceneWallBlockedEdges(combat);
  const cover = livingCoverFootprints(combat, gridSize);
  const isBlocked = (a, b) => wallBlocked(a, b) || cellOccupied(b, blockers) || cellOccupied(b, cover);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  // The Stride follows the straight line through `target`; a plain shortest
  // path would skirt around every eligible creature, so it is chained from
  // one creature's first line square to the next (each leg is a real
  // wall-aware path) and ends on a free landing square along the line.
  const lineCell = (k) => ({ gx: start.gx + Math.round((dx * k) / n), gy: start.gy + Math.round((dy * k) / n) });
  let best = null;
  for (let dist = budget.squares; dist >= 1; dist -= 1) {
    const goal = lineCell(dist);
    if (goal.gx === start.gx && goal.gy === start.gy) continue;
    if (cellOccupied(goal, occupants, moverFootprint)) continue;
    const waypoints = [];
    const entered = new Set();
    for (let k = 1; k < dist; k += 1) {
      const ids = trampleSetAlong([lineCell(k)], moverFootprint, eligible).filter((id) => !entered.has(id));
      if (!ids.length) continue;
      ids.forEach((id) => entered.add(id));
      waypoints.push(lineCell(k));
    }
    waypoints.push(goal);
    const steps = [];
    let from = start;
    let ok = true;
    for (const to of waypoints) {
      if (to.gx === from.gx && to.gy === from.gy) continue;
      const leg = findPath(from, to, isBlocked, bounds, 20000, moverFootprint);
      if (!leg || leg.length < 2) {
        ok = false;
        break;
      }
      steps.push(...leg.slice(1));
      if (steps.length > budget.squares) {
        ok = false;
        break;
      }
      from = to;
    }
    if (!ok || !steps.length) continue;
    const trampleIds = trampleSetAlong(steps, moverFootprint, eligible);
    if (!trampleIds.length) continue;
    if (!best || trampleIds.length > best.trampleIds.length || (trampleIds.length === best.trampleIds.length && steps.length < best.steps.length)) {
      best = { ok: true, budget, start, steps, trampleIds, action };
    }
  }
  return best ?? { ok: false, reason: "nobody-to-trample" };
}

/** #986: the Trample entry for computeNpcMoveEntries: the (target, trample
 * count) pairs planNpcTrample found, deduped by trample set, best first,
 * capped at 6. Null when no target gives a route. */
export function computeNpcTrampleEntry(combat, combatant, descriptor, base, targets) {
  const routes = [];
  for (const target of targets) {
    const planned = planNpcTrample(combat, combatant, descriptor, target);
    if (planned.ok) routes.push({ targetId: target.id, trampleIds: planned.trampleIds, length: planned.steps.length });
  }
  const ranked = rankTrampleRoutes(routes);
  if (!ranked.length) return null;
  const budget = carryCappedBudget(combat, combatant, trampleBudget(descriptor.plan, moverSpeedsOf(combatant.actor), combat.scene?.grid?.distance ?? 5));
  return {
    ...base,
    kind: "trample",
    mode: budget.mode,
    feet: budget.feet,
    speedSquares: budget.squares,
    trampleOptions: ranked.map((r) => ({ posture: "approach", targetId: r.targetId, trampleCount: r.trampleIds.length })),
  };
}

/** #2380: the injected checks the move-save sets read (line of sight, living, breathing), shared by the offer and the executor. */
export function moveSaveSetOpts(gridSize, gridDistanceFt) {
  return { gridSize, gridDistanceFt, hasLineOfSight, isLiving: isLivingActor, doesNotBreathe: actorDoesNotBreathe, opponentsOf: combatantOpponents }; // #3849: foesOnly
}

/**
 * #932: the movement abilities `combatant` (an NPC) can use right now, as
 * buildNpcMoveVocabulary's entries: parsed (npc-move-parse.mjs), affordable
 * this turn, with frequency uses left and off recharge (the same
 * name-derived slug and `abilityRecharge` store breath weapons and #915's
 * abilities use), and with a Speed for one of its movement types. A
 * move-plus-Strike or teleport entry carries the (posture, target) pairs
 * planNpcMove found really possible against `targets`; a plain move's
 * postures are chosen by the builder.
 */
export function computeNpcMoveEntries(combat, combatant, targets, actionsRemaining) {
  const actor = combatant?.actor;
  if (actor?.type !== "npc") return [];
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const speeds = moverSpeedsOf(actor);
  const entries = [];
  for (const item of actorActionItems(actor)) {
    // #1385: an `action` entry of the carry table is a Stride-and-carry move while its grab is live.
    const descriptor = npcMoveDescriptorFor(combat, combatant, item, actor);
    if (!descriptor) continue;
    if (descriptor.cost > actionsRemaining) continue;
    if (descriptor.plan.moveSave?.entry.aiOffered === false) continue; // #2380: reviewed, but not offered (Flying Wheel needs Devour Tail)
    const uses = descriptor.frequency?.value;
    if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
    const { plan } = descriptor;
    const base = { itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item), plan };
    if (plan.kind === "trample") {
      const trampleEntry = computeNpcTrampleEntry(combat, combatant, descriptor, base, targets);
      if (trampleEntry) entries.push(trampleEntry);
      continue;
    }
    if (plan.kind === "teleport") {
      const teleportOptions = [];
      for (const target of targets) {
        for (const posture of ["next-to", "away-from"]) {
          if (planNpcMove(combat, combatant, descriptor, posture, target).ok) {
            teleportOptions.push({ posture, targetId: target.id });
          }
        }
      }
      if (teleportOptions.length) {
        entries.push({ ...base, kind: "teleport", teleportOptions });
        // #1743: Shadow Step's 2-action use heals; its own candidate, offered only to a creature that is hurt.
        const x = plan.extras;
        const hp = actor.system?.attributes?.hp;
        if (x?.heal && x.healAtCost > descriptor.cost && x.healAtCost <= actionsRemaining && typeof hp?.value === "number" && hp.value < hp.max) {
          entries.push({ ...base, slug: `${slug}:heal`, cost: x.healAtCost, variant: "heal", kind: "teleport", teleportOptions });
        }
      }
      continue;
    }
    // #1864: Punishing Momentum's alternative, a Strike at the held creature; it needs no Speed.
    if (plan.carryVia?.strikeOption) {
      const stinger = heldStrikeEntry(combat, combatant, base, plan.carryVia.strikeOption, targets, gridDistanceFt);
      if (stinger) entries.push(stinger);
    }
    const rawBudget = npcMoveBudget(plan, speeds, gridDistanceFt);
    // #1385: the model-facing distance is what a carrier can really move.
    const budget = requiredEndStrike(plan) || plan.strideStrikes || plan.strideStrikeChain ? rawBudget : carryCappedBudget(combat, combatant, rawBudget, plan.carryVia ?? null);
    if (!budget) continue;
    const movement = { mode: budget.mode, feet: budget.feet, speedSquares: budget.squares };
    if (!requiredEndStrike(plan)) {
      const chain = !!(plan.strideStrikes || plan.strideStrikeChain); // #1564
      // #973: in a scene with terrain, a plain move is only offered for the
      // (posture, target) pairs its mode can really route (no swim move
      // without water, no fly move under a ceiling); a terrain-free scene keeps
      // the unconditional entry.
      let validPostures;
      if (plan.strideStrikes || plan.pathDamage || plan.moveSave || plan.hoardDive || plan.strideStrikeChain || makeTerrainContext(combat.scene, combat.scene?.grid?.size ?? 100)) {
        validPostures = [];
        const gridSize = combat.scene?.grid?.size ?? 100;
        const enemyIds = plan.pathDamage || plan.moveSave ? new Set(combatantOpponents(combat, combatant).map((c) => c.id)) : null;
        for (const t of targets) {
          // #1564: a chain plan may also take a first Stride that stays in reach of an adjacent opponent.
          for (const posture of chain ? ["approach", "retreat", "reposition"] : ["approach", "retreat"]) {
            const planned = planNpcMove(combat, combatant, descriptor, posture, t);
            if (!planned.ok) continue;
            const option = { posture, targetId: t.id };
            if (plan.pathDamage) {
              // #1388: advisory counts at the planning position (execution recomputes from the walked path).
              const path = [planned.walk.start, ...planned.walk.waypoint.steps];
              const affected = affectedCreaturesAlongPath(combat, combatant, path, { feet: plan.pathDamage.feet, gridSize, gridDistanceFt })
                .filter((c) => !plan.pathDamage.enemiesOnly || enemyIds.has(c.id)); // #1864
              option.hits = scorePathHits(affected, (c) => enemyIds.has(c.id));
            }
            if (plan.moveSave) {
              // #2380: the creatures the planned path would roll (allies too: "each creature"); an option that catches no enemy is dropped.
              const path = [planned.walk.start, ...planned.walk.waypoint.steps];
              option.hits = scorePathHits(moveSaveSetFor(plan.moveSave.entry, combat, combatant, path, moveSaveSetOpts(gridSize, gridDistanceFt)), (c) => enemyIds.has(c.id));
              if (!option.hits.enemies) continue;
            }
            validPostures.push(option);
          }
        }
        if (!validPostures.length) continue;
      }
      // #1385: a move that really brings the captive along says so (a Strike-plus or chain variant releases instead).
      const carrying = plan.strideStrikes || plan.strideStrikeChain ? null : carriedNameFor(combat, combatant, budget.mode, plan.carryVia ?? null);
      entries.push({
        ...base, kind: "move", ...movement, ...(chain ? { chain: true } : {}), ...(validPostures ? { validPostures } : {}),
        ...(carrying ? { carrying, carryAction: descriptor.carryAction === true } : {}),
      });
      continue;
    }
    const postures = bonusStridePostures(plan); // #2159: a bonus entry also gets `reposition`
    const strikeOptions = [];
    const attacked = plan.notAttackedThisTurn ? attackedThisTurnIds(combat, combatant.id) : null; // #1980
    for (const target of targets) {
      if (attacked?.has(target.id)) continue;
      for (const posture of postures) {
        if (planNpcMove(combat, combatant, descriptor, posture, target).ok) {
          strikeOptions.push({ posture, targetId: target.id });
        }
      }
    }
    if (strikeOptions.length) entries.push({ ...base, kind: "strike", ...movement, strikeOptions });
  }
  return entries;
}

/** #972: the push-on-hit rider. Both wordings ("the target is pushed" and an
 * "automatic" push) need the Strike to hit; the push stops at the last legal
 * square (pushTokenAway). Returns the report line, or null when nothing
 * was pushed. */
export async function applyPushOnHit(combat, combatant, target, pushOnHit, outcome, gridDistanceFt, { push = pushTokenAway } = {}) {
  if (!pushOnHit || (outcome !== "success" && outcome !== "criticalSuccess")) return null;
  if (!target?.token || target.isDefeated) return null;
  await push(combat, combatant, target, Math.max(1, Math.round(pushOnHit.feet / gridDistanceFt)));
  return `pushed ${target.name} ${pushOnHit.feet} ft`;
}

/**
 * #1864: Shoving Shield Wall's tow: every creature in `hit.results` (applyPathDamage's) that failed or critically failed
 * its save, is still up, is not Immobilized, Paralyzed, Restrained or Grabbed, and has a token, is towed from the first
 * square of `path` whose footprint overlaps it (towCreature). Returns the report lines: `{ towed: names, notes }`.
 */
export async function towFailedSaves(combat, mover, hit, path, { gridSize, gridDistanceFt }) {
  const towed = [];
  const notes = [];
  for (const r of hit?.results ?? []) {
    if (r.outcome !== "failure" && r.outcome !== "criticalFailure") continue;
    const creature = combatantById(combat, r.targetId);
    if (!creature?.token || creature.isDefeated || creature.id === mover.id) continue;
    const slugs = troopConditions(creature.actor).map((c) => c?.slug);
    if (TOW_IMMOBILE_CONDITIONS.some((c) => slugs.includes(c))) {
      notes.push(`${creature.name ?? "A creature"} is ${slugs.find((x) => TOW_IMMOBILE_CONDITIONS.includes(x))} and is not carried along.`);
      continue;
    }
    const contact = path.findIndex((cell) => affectedCreaturesAlongPath(combat, mover, [cell], { feet: 0, gridSize, gridDistanceFt }).some((c) => c.id === creature.id));
    if (contact < 0) continue;
    const out = await towCreature(combat, creature, { mover, path, fromIndex: contact, gridSize });
    if (out.moved) towed.push(creature.name ?? creature.id);
    if (out.stoppedShort) notes.push(`${creature.name ?? "A creature"} was stopped short by a wall or another creature while being carried along.`);
  }
  return { towed, notes };
}

/** #978: the Strikes a multiStrikeVariant uses: the one named limb, or
 * `count` distinct Strikes of a plural name ("different maws"). `null` when
 * the creature doesn't have them. */
export function multiStrikeVariantActions(actor, params, gridDistanceFt) {
  if (params.limbCaps) {
    // #1763: capped limbs (Sixfold Flurry), `[{ action, limb }]` in cap order
    // (longswords first), one slot per allowed Strike with that limb.
    const slots = [];
    for (const [limb, cap] of Object.entries(params.limbCaps)) {
      const [action] = npcStrikeActions(actor, limb, gridDistanceFt);
      if (action) for (let i = 0; i < cap; i += 1) slots.push({ action, limb });
    }
    return slots.length >= (params.minCount ?? 1) ? slots : null;
  }
  if (params.limbMode === "differentEach") {
    const many = npcStrikeActionsMany(actor, params.limb, gridDistanceFt);
    return many.length >= params.count ? many.slice(0, params.count) : null;
  }
  const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
  return action ? [action] : null;
}

/**
 * #978: Thrash's deterministic limb assignment. Every enemy in reach is
 * Struck once. The capped limbs ("up to once with its jaws", "one with each
 * of its maws") are spent first, on the most hurt enemies the limb reaches;
 * the "any number of times" limb takes the rest. An enemy no remaining limb
 * reaches is not Struck. `[{ target, slot }]` in priority order (lowest HP
 * first), `slot.action` the Strike.
 */
export function planEachInReach(combat, combatant, params, live, gridDistanceFt, gridSize) {
  const slots = [];
  const unlimited = [];
  for (const [limb, cap] of Object.entries(params.perLimbMax ?? {})) {
    const matches = npcStrikeActionsMany(combatant.actor, limb, gridDistanceFt);
    if (cap === "each") for (const action of matches) slots.push({ action, remaining: 1 });
    else if (cap === "any") {
      if (matches[0]) unlimited.push({ action: matches[0], remaining: Infinity });
    } else if (matches[0]) slots.push({ action: matches[0], remaining: cap });
  }
  slots.push(...unlimited);
  const plan = [];
  for (const target of [...live].sort(byHpThenId)) {
    const slot = slots.find((s) => s.remaining > 0 && inStrikeReach(combat, combatant, target, s.action.reachSquares, gridSize));
    if (!slot) continue;
    slot.remaining -= 1;
    plan.push({ target, slot });
  }
  return plan;
}

/**
 * #1047: Dimensional Ambush's plan against `target`: the Translocate spell
 * and its readable range, the melee Strike, the item's own extra-dice toggle,
 * and the destination (a free cell within the Strike's reach of the target,
 * inside the spell's range and in line of sight, planAmbushDestination), or
 * null when any part is missing (the ability is then not offered).
 */
export function planDimensionalAmbush(combat, combatant, item, descriptor, target) {
  if (!target?.token) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const found = findInnateSpell(combatant.actor, params.spellSlug);
  if (!found) {
    console.debug(`${MODULE_ID} | #1047: ${combatant.name} has no innate ${params.spellSlug}; ${item.name} not offered`);
    return null;
  }
  const rangeFeet = spellRangeFeet(found.spell);
  if (rangeFeet == null) {
    console.debug(`${MODULE_ID} | #1047: ${params.spellSlug}'s range is unreadable; ${item.name} not offered`);
    return null;
  }
  const toggle = ambushToggleRule(item);
  const [action] = npcStrikeActions(combatant.actor, null, gridDistanceFt);
  if (!toggle || !action) return null;
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
  const walls = sceneWallBlockedEdges(combat);
  const isForbidden = forbiddenCellChecker(combat, me); // #1843
  const cell = planAmbushDestination({
    start,
    rangeSquares: Math.floor(rangeFeet / gridDistanceFt),
    isCandidate: (c) => chebyshevSquares(positionAt(c, me, gridSize), target.token, gridSize) <= action.reachSquares + REACH_EPSILON,
    isFree: (c) =>
      !(bounds && (c.gx < bounds.gx0 || c.gy < bounds.gy0 || c.gx + moverFootprint.gw - 1 > bounds.gx1 || c.gy + moverFootprint.gh - 1 > bounds.gy1)) &&
      !cellOccupied(c, occupants, moverFootprint) &&
      !isForbidden?.(c, moverFootprint),
    isVisible: (c) => sightLineClear(start, c, walls) && sightLineClear(c, targetCell, walls),
  });
  return cell ? { cell, action, toggle, spell: found.spell } : null;
}

/**
 * #933: the target groups a parsed Strike-plus ability (`descriptor`) can be
 * used against right now, as `[{ targetIds }]` (first id = primary target),
 * checked against the live board: the named Strike is ready, targets are in
 * its reach (or the ability's stated reach/range) with a clear line, the
 * grab record is live (and made with the required body part), Hurl Net's
 * size cap and net, Rend's two consecutive hits. `targets` are the
 * combatants the creature may target (detection-filtered).
 */
export function npcStrikeOptions(combat, combatant, item, descriptor, targets) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const actor = combatant.actor;
  const { shape, params, requirement } = descriptor;
  let live = targets.filter((t) => t?.token && !t.isDefeated);
  // #3356: an ability that names a required creature by another creature's logged Strike (Mercy Stroke) targets only those creatures.
  if (requirement?.allyEvent) {
    const required = new Set(requiredCombatants(combat, combatant, requirement.allyEvent).map((c) => c.id));
    live = live.filter((t) => required.has(t.id));
  }

  if (requirement?.grabbed) {
    const grab = currentGrabTarget(combat, combatant);
    if (!grab || !grabLimbMatches(requirement.grabLimb, grab.record.limb)) return [];
    const target = live.find((t) => t.id === grab.target.id);
    if (!target) return [];
    if (shape === "constrictLike") return [{ targetIds: [target.id] }];
    if (shape !== "strikeAgainstGrabbed" && shape !== "equipmentStrike") return [];
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action || !inStrikeReach(combat, combatant, target, action.reachSquares, gridSize)) return [];
    return [{ targetIds: [target.id] }];
  }

  if (shape === "equipmentStrike") {
    // #979: a plain Strike on any foe in reach -- or, for Pierce Armor, only
    // a grabbed (the live grab record) or Restrained one.
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    const grabbedId = currentGrabTarget(combat, combatant)?.target?.id ?? null;
    return live
      .filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize))
      .filter((t) => params.targetMode !== "grabbedOrRestrained" || t.id === grabbedId || troopHasCondition(t.actor, "restrained"))
      .map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "extendedReachStrike") {
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    const reach = Math.floor(params.reachFeet / gridDistanceFt);
    // Only worth its extra action beyond the Strike's normal reach.
    return live
      .filter((t) => inStrikeReach(combat, combatant, t, reach, gridSize))
      .filter((t) => !inStrikeReach(combat, combatant, t, action.reachSquares, gridSize))
      .map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "twoTargetStrikes" || shape === "singleRollMultiAC" || shape === "bundleWithBothHitRider") {
    const actions = npcStrikeActions(actor, params.limb, gridDistanceFt);
    const action = actions[0];
    if (!action) return [];
    const inReach = live.filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize));
    if (shape === "bundleWithBothHitRider") return inReach.map((t) => ({ targetIds: [t.id] }));
    const options = [];
    for (const primary of inReach) {
      const others = inReach.filter((t) => t.id !== primary.id).sort(byHpThenId);
      if (shape === "twoTargetStrikes") {
        const partner = others.find((t) => !params.adjacentTargets || tokensAdjacent(primary, t, gridSize));
        if (partner) options.push({ targetIds: [primary.id, partner.id] });
        continue;
      }
      const group = [primary];
      for (const t of others) {
        if (group.length >= params.maxTargets) break;
        const fits =
          params.adjacency === "eachOther"
            ? group.every((g) => tokensAdjacent(g, t, gridSize))
            : params.adjacency === "atLeastOne"
              ? group.some((g) => tokensAdjacent(g, t, gridSize))
              : true;
        if (fits) group.push(t);
      }
      // One foe only would just be a Strike that costs two attacks of MAP.
      if (group.length >= 2) options.push({ targetIds: group.map((g) => g.id) });
    }
    return options;
  }

  if (shape === "strikeWithOnHit") {
    if (requirement?.item !== "net") return [];
    const net = npcNetItem(actor);
    const quantity = Number(net?.system?.quantity ?? 1) || 1;
    if (!net || netsHurled(combat, combatant.id) >= quantity) return [];
    const range = Math.floor(params.rangeFeet / gridDistanceFt);
    const cap = SIZE_ORDER.indexOf(params.sizeCap);
    return live
      .filter((t) => inStrikeReach(combat, combatant, t, range, gridSize))
      .filter((t) => {
        const size = SIZE_ORDER.indexOf(actorSizeOf(t.actor));
        return cap >= 0 && size >= 0 && size <= cap;
      })
      .map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "lastActionFollowUp") {
    // #978: only while the turn's own last-action record satisfies every
    // predicate; a stale or missing record offers nothing.
    const last = getAgentTurnState(combat, combatant.id).lastAction;
    const isLiving = (id) => {
      const mode = combat.combatants.find((c) => c.id === id)?.actor?.modeOfBeing;
      return mode === undefined ? true : mode === "living";
    };
    if (!lastActionSatisfies(last, params.predicates, { isLiving })) return [];
    const struck = live.find((t) => t.id === last.strike.targetId);
    return struck ? [{ targetIds: [struck.id] }] : [];
  }

  if (shape === "multiStrikeVariant") {
    const picked = multiStrikeVariantActions(actor, params, gridDistanceFt);
    if (!picked) return [];
    const reach = Math.min(...picked.map((a) => (params.limbCaps ? a.action : a).reachSquares));
    const inReach = live.filter((t) => inStrikeReach(combat, combatant, t, reach, gridSize));
    if (params.targetMode === "same") return inReach.map((t) => ({ targetIds: [t.id] }));
    if (params.limbCaps) {
      // #1763: one candidate per legal total, best-ranked targets first.
      const ranked = [...inReach].sort(byHpThenId);
      const most = Math.min(params.upTo ?? params.count, picked.length, ranked.length);
      const totals = [];
      for (let n = params.minCount ?? 2; n <= most; n += 1) totals.push({ targetIds: ranked.slice(0, n).map((t) => t.id), count: n });
      return totals;
    }
    const options = [];
    for (const primary of inReach) {
      const group = [primary, ...inReach.filter((t) => t.id !== primary.id).sort(byHpThenId)].slice(0, params.count);
      // One foe only would just be a Strike with extra MAP bookkeeping.
      if (group.length >= 2) options.push({ targetIds: group.map((g) => g.id) });
    }
    return options;
  }

  if (shape === "eachInReach") {
    const plan = planEachInReach(combat, combatant, params, live, gridDistanceFt, gridSize);
    return plan.length ? [{ targetIds: plan.map((p) => p.target.id) }] : [];
  }

  if (shape === "strikeWithAreaSave") {
    const [action] = npcStrikeActions(actor, params.strike.limb, gridDistanceFt);
    if (!action) return [];
    // The emanation is centered on the actor, so every Strike target
    // catches the same creatures: no per-target ranking to do.
    return live.filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize)).map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "strikeThenSave") return strikeThenSaveTargets(combat, combatant, params.entry, live, { npcStrikeActions, inStrikeReach, creatureLog: (c, who) => getCreatureLog(c, who.id), isImmune: (t) => t.actor?.isImmuneTo?.(item) === true || (globalThis.game?.time?.worldTime ?? 0) < getNpcAbilityImmunityUntil(combat, item.id, t.id) }); // #2379, #2965

  // #2758: Hat Toss: any foe within six range increments in line of sight (the executor refuses a farther one).
  if (shape === "hatToss") return live.filter((t) => inStrikeReach(combat, combatant, t, hatTossRangeSquares(params.entry, gridDistanceFt), gridSize)).map((t) => ({ targetIds: [t.id] }));

  if (shape === "strikePlusSelfBuff") {
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    return live.filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize)).map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "strikeWithBleedOnDamage") {
    // #1672: Flay -- a blade Strike, only against a target of one of the listed kinds.
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    return live
      .filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize))
      .filter((t) => actorHasAnyTrait(t.actor, params.targetTraitsAny))
      .map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "lastActionDispel") {
    // #1047: Drain Magic -- only straight after a successful jaws Strike (the
    // turn's own last-action record), with an innate Dispel Magic and
    // something on the struck creature to dispel.
    const last = getAgentTurnState(combat, combatant.id).lastAction;
    if (!lastActionSatisfies(last, requirement?.lastAction ?? [])) return [];
    const struck = live.find((t) => t.id === last.strike.targetId);
    if (!struck || !planDispelCast(combat, combatant, struck, params.spellSlug)) return [];
    return [{ targetIds: [struck.id] }];
  }

  if (shape === "castThenStrike") {
    // #1047: Translocate next to the target, then a melee Strike.
    return live.filter((t) => planDimensionalAmbush(combat, combatant, item, descriptor, t)).map((t) => ({ targetIds: [t.id] }));
  }

  if (shape === "rend") {
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    const log = getTurnStrikeLog(combat, combatant.id);
    const [a, b] = log.slice(-2);
    if (!a || !b) return [];
    if (a.slug !== action.slug || b.slug !== action.slug || a.targetId !== b.targetId) return [];
    if (!isHitOutcome(a.outcome) || !isHitOutcome(b.outcome)) return [];
    const target = live.find((t) => t.id === a.targetId);
    return target ? [{ targetIds: [target.id] }] : [];
  }
  return [];
}

/**
 * #933: the Strike-plus abilities `combatant` (an NPC) can use right now, as
 * buildNpcStrikeVocabulary's entries: parsed (npc-strike-shapes.mjs),
 * affordable this turn, with frequency uses left and off recharge, and with
 * at least one legal target group (npcStrikeOptions).
 */
export function computeNpcStrikeEntries(combat, combatant, targets, actionsRemaining) {
  const actor = combatant?.actor;
  if (actor?.type !== "npc") return [];
  const entries = [];
  for (const item of actorActionItems(actor)) {
    const descriptor = strikeDescriptorFor(combatant, item);
    if (!descriptor) continue;
    if (descriptor.cost > actionsRemaining) continue;
    const uses = descriptor.frequency?.value;
    if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
    const options = npcStrikeOptions(combat, combatant, item, descriptor, targets);
    if (!options.length) continue;
    entries.push({
      itemId: item.id,
      slug,
      name: item.name,
      cost: descriptor.cost,
      shape: descriptor.shape,
      traits: featGatingTraits(item),
      descriptor,
      options,
    });
  }
  return entries;
}

/** #920: ends a floor when the frightened creature uses a hostile action
 * against its antagonizer, as seen in a chat message: an attack, spell
 * attack or damage roll, or a hostile skill check (antagonize.mjs
 * isHostileCheckContext) the creature rolled against the antagonizer
 * (`context.target`); or a saving throw the antagonizer rolled against an
 * effect whose `context.origin` is the creature. Registered against
 * `createChatMessage` in module.mjs; never throws. */
export async function handleAntagonizeHostileMessage(message) {
  try {
    if (!isActiveGmClient()) return;
    const context = message?.flags?.pf2e?.context;
    if (!context) return;
    let actorTokenId;
    let victimTokenId;
    // #3154: an unlinked actor's roll has no speaker.token; its combatant is found by the actor id.
    const speakerTokenId = message.speaker?.token ?? combatantTokenId(findCombatantForSpeaker(message.speaker)?.combatant) ?? undefined;
    if (context.type === "saving-throw") {
      actorTokenId = tokenIdFromUuid(context.origin?.token);
      victimTokenId = speakerTokenId;
    } else if (isHostileCheckContext(context)) {
      actorTokenId = speakerTokenId;
      victimTokenId = tokenIdFromUuid(context.target?.token);
    } else {
      return;
    }
    if (!actorTokenId || !victimTokenId || actorTokenId === victimTokenId) return;
    const found = findCombatantByTokenId(actorTokenId);
    if (!found) return;
    const victim = combatantForTokenId(found.combat, victimTokenId); // #3495
    if (!victim) return;
    await clearAntagonizeOnHostileAction(found.combat, found.combatant, [victim.id]);
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize hostile-action handler failed:`, err?.message);
  }
}

/** The nearest detectable opponent a usable Strike reaches, with that Strike's slug: `{ target, slug }` or null. */
export function pickTimedStrike(combat, combatant) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const strikes = (combatant.actor?.system?.actions ?? []).filter((a) => strikeUsable(a));
  const opponents = detectableOpponents(combat, combatant)
    .map((c) => ({ c, d: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) })) // #4441
    .sort((a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id)));
  for (const { c } of opponents) {
    const action = strikes.find((a) => strikeInReach(combatant, c, a, gridSize, gridDistanceFt).inReach);
    if (action) return { target: c, slug: action.item?.slug ?? action.slug ?? action.label };
  }
  return null;
}

/** The Foundry and combat helpers npc-rage-execute.mjs runs on. */
export function rageDeps(combat = null) {
  return {
    actionItemSlug,
    isAbilityRecharged,
    requirementHolds: npcSelfRequirementHolds,
    hasCondition: actorHasCondition,
    enemiesPerceived: (combat, combatant) => detectableOpponents(combat, combatant).length > 0,
    createMarker: createTimedEffectFromRules,
    postUsage: postNpcSelfUsage,
    setTempHp: (actor, value) => actor.update({ "system.attributes.hp.temp": value }),
    now: () => globalThis.game?.time?.worldTime,
    announce: (content) => ChatMessage.create({ content: foundry.utils.escapeHTML?.(content) ?? content }),
    applyFatigued: applyFatiguedAfter, // #2703: the entry's own Fatigued duration (null = none stated: indefinite)
    applyTempHpLockout, // #2834: the Drunkard's "can't gain temporary HP from this action for 1 minute"
    // The cooldown runs on the combat flag the other recharges use, keyed by the rage item's slug.
    startCooldown: async (actor, record, entry) => {
      const fight = combat ?? timedCombatOf(actor);
      const combatant = Array.from(fight?.combatants ?? []).find((c) => c.actor?.uuid === actor.uuid);
      const item = actorActionItems(actor).find((i) => i.id === record.itemId);
      if (fight && combatant && item) await setAbilityRecharge(fight, combatant.id, actionItemSlug(item), entry.cooldown);
    },
  };
}

/** #1668: ends `combatant`'s rage if an end condition holds (turn start, after each action). */
export async function checkRageEnds(combat, combatant) {
  return checkRageEndsWith(combat, combatant, rageDeps(combat));
}

/** #1668: module.mjs's `deleteItem` hook -- the marker of a live rage that expired or was deleted ends it. Active GM only. */
export async function handleRageEffectDeleted(item) {
  try {
    if (!isActiveGmClient()) return;
    // A dungeon cleanup deletes the whole actor: its effects go with it, and there is nothing left to end.
    const parent = item?.parent;
    if (parent && (parent._deleting === true || parent._deleted === true || (parent.collection && parent.id && !parent.collection.has(parent.id)))) return;
    await onRageEffectDeleted(item, rageDeps());
  } catch (err) {
    console.error(`${MODULE_ID} | #1668: ending a rage whose marker was deleted failed:`, err?.message ?? err);
  }
}

/** #1668: combat end -- every rage ends. */
export async function endRagesAtCombatEnd(combat) {
  await endRages(combat, rageDeps(combat));
}

/** #1668: a defeated creature's rage ends (marker and its temp HP cleaned). */
export async function endRageOnDefeat(actor) {
  await endRage(actor, rageDeps(), { reason: "unconscious" });
}

/** #981: an ally-buff npcSelf (allyEffectArea / allyEffectSingle): the linked
 * effect created on each ally the buff really affects NOW -- the affected set
 * is recomputed from the live board (never trusted from vocabulary-build
 * time), an ally that already has the effect is skipped, and one failed
 * creation doesn't stop the others. The action is spent only when at least
 * one effect was created (`performed: false` otherwise, nothing spent). The
 * acting NPC is the origin of every effect, the ally its target; each is
 * tagged agentSelfEffect for combat-end cleanup (cleanupAgentSelfEffects
 * scans every combatant). */
export function applyNpcAllyEffect(...args) { return withModuleRoll(() => applyNpcAllyEffectMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function applyNpcAllyEffectMarked(combat, combatant, item, descriptor, candidate) {
  const params = descriptor.params;
  await loadNextRollPatchTable(); // #3356
  await loadIncomingEndsTable(); // #3599
  const effect = params.effectUuid ? await fromUuid(params.effectUuid) : null;
  if (params.effectUuid ? typeof effect?.toObject !== "function" : !params.heal) return { performed: false };
  // #1945: a row's other linked effects (Unfettered Movement) and its authored effect (the Off-Guard benefit) ride with the first; one that does not resolve spends nothing.
  const extraEffects = [];
  for (const uuid of params.extraEffectUuids ?? []) {
    const more = await fromUuid(uuid);
    if (typeof more?.toObject !== "function") return { performed: false };
    extraEffects.push(more);
  }
  if (params.moduleEffect) extraEffects.push(moduleEffectDoc(params.moduleEffect));
  const immuneOut = []; // #3130: allies the live board now finds immune to the ability's emotion / mental traits (named in the summary)
  let targets = resolveAllyBuffTargets(combat, combatant, descriptor, item, effect?.slug, immuneOut);
  if (descriptor.family === "allyEffectSingle") targets = targets.filter((t) => t.id === candidate.targetId);
  if (!targets.length) return { performed: false };
  // #1759: a Command's chosen option (the candidate's `effect` key) must be one of the entry's; its ChoiceSet is preset
  // to that option of the effect's own list so the system never prompts.
  let choice = null;
  if (params.choices) {
    choice = params.choices.find((c) => c.key === candidate.effect) ?? null;
    if (!choice) return { performed: false };
  }
  const withChoice = (source) => {
    if (!choice) return source;
    const rule = (source.system?.rules ?? []).find((r) => r?.key === "ChoiceSet" && r.flag === choice.flag);
    const value = rule?.choices?.[choice.index]?.value;
    const preset = value === undefined ? null : presetChoices(source, { [choice.flag]: value });
    if (!preset) throw new Error(`${item.name}: the ${choice.key} option is not in ${source.name}'s ChoiceSet`);
    // the pack's rules read the selection from flags.system as well (npc-prose-execute.mjs does the same)
    return { ...preset, flags: { ...preset.flags, system: { ...preset.flags?.system, rulesSelections: { ...preset.flags?.system?.rulesSelections, [choice.flag]: value } } } };
  };
  // #2835: a text that rolls its own duration (Stoke the Fervent's 2d4 rounds) rolls it ONCE for the whole use; a failed roll spends nothing.
  let rolledRounds = null;
  if (params.durationRounds) {
    try {
      rolledRounds = (await new Roll(params.durationRounds).evaluate()).total;
    } catch (err) {
      console.error(`#2835: rolling ${item.name}'s duration failed:`, err?.message);
    }
    if (!Number.isInteger(rolledRounds) || rolledRounds < 1) return { performed: false };
  }
  const forStoke = (source) => {
    const timed = rolledRounds ? withRolledDuration(source, rolledRounds) : source;
    const expired = withExpiry(timed, params.expiry); // #3044: the table's turn-end expiry
    const marked = params.forcedStrike ? withForcedStrikeFlag(expired, item) : expired;
    return stampIncomingEnds(patchEffectSource(withBadge(marked, params.badge)), combatant.actor?.id); // #3599: ends on the next incoming attack; #1946: Prepare Fangs' counter; #3356: pf2e's removeAfterRoll for a reviewed "next roll" effect
  };
  // #2271: a replacesPrevious entry (the Theater Phantasm's Spotlight) first ends this designator's earlier effect and flags the new one.
  const designator = params.replacesPrevious ? spotlightKeyOf(combatant) : null;
  const lost = designator ? await removePreviousSpotlight(combat.scene, params.effectUuid, designator, effect?.name) : [];
  const flagged = (source) => (designator ? withSpotlightSource(source, designator) : source);
  // #1758: the table's extras (Inspired Recitation's window, Healing Pulse's heal) run in npc-ally-area-apply.mjs.
  const applied = await applyAllyArea(
    { item, params, effectName: effect ? [effect, ...extraEffects].map((e) => e.name ?? item.name).join(", ") : null, targets, self: combatant, durationRounds: rolledRounds, immune: descriptor.family === "allyEffectSingle" ? immuneOut.filter((i) => i.target.id === candidate.targetId) : immuneOut },
    {
      // #1967: Chaotic Spawning's effect carries the recurring named extra-action restriction.
      createEffect: async (target) => { for (const eff of [effect, ...extraEffects]) { if (!(await createCopiesOnEachSegment(target, withDurationOverride(forStoke(flagged(withEndFlags(withRestrictedExtra(withChoice(agentSelfEffectSource(combatant, item, eff, target)), params.restrictedExtra), params, combatant, target))), params.durationOverride), { skipPresent: true })).ok) throw new Error("the creature dropped the effect"); } }, // #3445: every segment of a troop ally; #2270: the end-condition flags; #2271: the designator flag; #2835: the rolled duration and the forced-Strike marker
      writeTempHp: (target, amount) => writeLargerTempHp(target.actor, amount),
      isAgentControlled: (target) => target.getFlag?.(MODULE_ID, "agentControlled") === true, // #2835
      onHealed: () => playHealSound(), // #2120
      rollHeal: async (formula) => {
        const roll = await new Roll(formula, combatant.actor.getRollData?.() ?? {}).evaluate();
        try {
          await roll.toMessage?.({
            speaker: typeof ChatMessage?.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor: combatant.actor, token: combatant.token }) : undefined,
            flavor: `${item.name}: healing`,
          });
        } catch (err) {
          console.warn(`#1758: posting ${item.name}'s healing roll failed:`, err.message);
        }
        return roll.total;
      },
      // Healing, not damage: the system's own negative bare number with skipIWR (an electricity-immune ally still heals).
      heal: async (target, total) => {
        const hp = target.actor.system?.attributes?.hp;
        const before = hp?.value;
        await target.actor.applyDamage(healApplyArgs({ amount: total, token: target.token, item, skipIWR: true })); // dmg-reaction: heal NPC ally effect heal
        const after = target.actor.system?.attributes?.hp?.value;
        return typeof before === "number" && typeof after === "number" ? Math.max(0, after - before) : total;
      },
      writeWindow: async (target, seconds) => {
        const now = globalThis.game?.time?.worldTime ?? 0;
        const live = Object.fromEntries(
          Object.entries(target.actor.flags?.[MODULE_ID]?.abilityImmunity ?? {}).filter(([, until]) => typeof until === "number" && until > now),
        );
        await target.actor.setFlag(MODULE_ID, "abilityImmunity", { ...live, [actionItemSlug(item)]: now + seconds });
      },
    },
  );
  if (params.whileAdjacent && applied.performed) await syncWhileAdjacentNow(combat.scene, combatant.token?.id); // #3224: on at once when the pair is already adjacent
  const lossText = designator && applied.performed ? spotlightLossText(lost, targets[0]?.actor?.id) : "";
  return lossText ? { ...applied, text: `${applied.text}; ${lossText}` } : applied;
}

/** #1772: Bellowing Command. The targets are re-resolved from the live board
 * (nothing spent when none qualify); each gets one restricted-Quickened
 * effect created on it (origin = the acting NPC), carrying the round of its
 * own next turn: this round when it acts after the commander, else the next.
 * One failed creation never stops the others and adds a GM note. */
export async function applyNpcHearCommandQuickened(combat, combatant, item, descriptor) {
  const targets = resolveHearCommandTargets(combat, combatant, descriptor);
  if (!targets.length) return { performed: false };
  const turns = Array.from(combat.turns ?? []);
  const myIndex = turns.findIndex((t) => t.id === combatant.id);
  const given = [];
  const failed = [];
  for (const target of targets) {
    const index = turns.findIndex((t) => t.id === target.id);
    const round = index > myIndex && myIndex >= 0 ? combat.round : combat.round + 1;
    try {
      const source = foundry.utils.mergeObject(
        restrictedQuickenedSource({ name: combatant.name ?? combatant.actor?.name, abilityName: item.name, restrictTo: descriptor.params.restrictTo, round }),
        {
          system: {
            context: {
              origin: {
                actor: combatant.actor.uuid,
                token: combatant.token?.uuid ?? null,
                item: item.uuid,
                spellcasting: null,
                rollOptions: item.getOriginData?.().rollOptions ?? [],
              },
              target: { actor: target.actor.uuid, token: target.token?.uuid ?? null },
              roll: null,
            },
          },
        },
      );
      if (!(await createCopiesOnEachSegment(target, source, { skipPresent: true })).ok) throw new Error("the creature dropped the effect"); // #3445: every segment of a troop ally; #3479: not twice
      given.push(target);
    } catch (err) {
      failed.push(target);
      console.error(`#1772: applying ${item.name} to ${target.name ?? target.id} failed:`, err.message);
    }
  }
  if (!given.length) return { performed: false };
  const names = (list) => list.map((t) => t.name ?? t.actor?.name ?? t.id).join(", ");
  return {
    performed: true,
    text: `commands ${names(given)} to hasten (Quickened, Step or Stride only)`,
    tone: "success",
    ...(failed.length ? { gmNote: `${item.name}: could not apply Quickened to ${names(failed)}.` } : {}),
  };
}

/** #1063: Ravenous Repast -- the jaws Strike against the corpse (a direct
 * attack roll against its AC; no executor attacks a non-combatant), the flat
 * check, the transformation on success. The corpse is always spent and the
 * action/frequency are spent by the caller (a failed flat check still costs
 * them). The Strike's hit does not gate the flat check. */
export async function applyNpcCorpseStrikeTransform(combat, combatant, item, descriptor, candidate) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const slug = actionItemSlug(item);
  const corpse = eligibleRepastCorpses(combat, combatant, descriptor, slug).find((c) => c.tokenId === candidate.targetId);
  if (!corpse) return { performed: false };
  const [strike] = npcStrikeActions(combatant.actor, params.strike, gridDistanceFt);
  const gmLines = [];
  const corpseName = corpse.record.name ?? "creature";
  const parts = [];

  // The jaws Strike, with the turn's multiple attack penalty.
  const ac = corpseArmorClass(corpse.token, corpse.record);
  const modifier = Number(strike.action?.totalModifier);
  if (Number.isFinite(modifier)) {
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const map = -5 * Math.min(2, Math.max(0, mapIncrement ?? 0));
    const sign = modifier + map < 0 ? "-" : "+";
    try {
      const roll = new Roll(`1d20 ${sign} ${Math.abs(modifier + map)}`);
      await roll.evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: ${strike.label ?? params.strike} Strike against ${corpseName} (AC ${ac})` });
      const degree = degreeVsDc(roll.total, ac, naturalD20(roll));
      parts.push(`${strike.label ?? params.strike} ${degree === 3 ? "critical hit" : degree === 2 ? "hit" : degree === 1 ? "miss" : "critical miss"} against AC ${ac} (${roll.total})`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1063: ${item.name}'s Strike roll failed:`, err?.message);
      gmLines.push(`${item.name}: the Strike roll failed -- resolve by hand`);
    }
  } else {
    gmLines.push(`${item.name}: the ${params.strike} attack modifier is unreadable -- resolve the Strike by hand`);
  }

  // The flat check.
  let success = false;
  try {
    const flat = new Roll("1d20");
    await flat.evaluate();
    await flat.toMessage?.({ flavor: `${item.name}: flat check DC ${params.flatDc}` });
    success = flat.total >= params.flatDc;
    parts.push(`flat check ${flat.total} vs DC ${params.flatDc}: ${success ? "success" : "failure"}`);
  } catch (err) {
    console.error(`${MODULE_ID} | #1063: ${item.name}'s flat check failed:`, err?.message);
    gmLines.push(`${item.name}: the flat check failed -- resolve by hand`);
  }

  // The transformation.
  let transformed = false;
  if (success) {
    const out = await transformCombatant(combat, combatant, params.transformInto, { note: "1 Hit Point in their soul ward" });
    transformed = Boolean(out?.transformed);
    if (transformed) parts.push(`transforms into a ${params.transformInto}`);
    else gmLines.push(`${item.name}: could not transform into a ${params.transformInto} (${out?.reason ?? "unknown"}) -- change the token by hand`);
  }

  // The corpse is spent either way.
  const consumed = await recordCorpseConsumed(combat, combatant, corpse, slug, item.name, {
    failureNote: `${item.name}: could not record the corpse as consumed.`,
  });
  if (consumed.gmNote) gmLines.push(consumed.gmNote);
  return {
    performed: true,
    text: `feeds on ${corpseName}: ${parts.join("; ")}`,
    tone: transformed ? "success" : "neutral",
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
}

/** #1686: the combatant's detectable opponents with their PF2e distances (what `hpBelow`/`enemyWithin` read). */
export function ownStateOpponents(combat, combatant) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  return detectableOpponents(combat, combatant).map((c) => ({
    actor: c.actor,
    distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
  }));
}

/** #1686: the requirement list evaluated live (the context is the turn state's, via combat and the combatant id). */
export function ownStateRequirementsHold(combat, combatant, requirements) {
  const opponents = requirements.some(requirementNeedsOpponents) ? ownStateOpponents(combat, combatant) : [];
  return requirements.every((p) => npcSelfRequirementHolds(p, combatant.actor, opponents, { combat, combatantId: combatant.id }));
}

/** #1686: the vocabulary entry for an own-state ability, or null when it is not offerable now. */
export async function ownStateOffer(combat, combatant, item, descriptor, actionsRemaining) {
  const own = ownStateEntryFor(item);
  const actor = combatant.actor;
  if (!isApplicableOwnState(own) || own.key !== descriptor.ownStateEntryKey || own.cost > actionsRemaining) return null;
  const uses = descriptor.frequency?.value;
  if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) return null;
  if (!ownStateRequirementsHold(combat, combatant, own.requirements)) return null;
  if (await ownStateHealBlocked(actor, own)) return null; // #1935
  if (own.effect.kind === "killSave" && !grabbedLivingTarget(combat, combatant)) return null; // #1686: Overtake Soul needs a Grabbed living creature
  // A linked effect that is unsafe for an NPC, unresolvable, or already running is not offered; a parry repeats on purpose.
  const effect = own.effect.kind === "linkedEffect" ? await fromUuid(own.effect.uuid) : null;
  if (own.effect.kind === "linkedEffect") {
    if (!effect) return null;
    if (isUnsafeSelfEffectForNpc(effect.system?.rules ?? [], effect.system?.duration, { stance: false })) return null;
    if (!own.parryTracked && actorAlreadyHasEffectFrom(actor, item, effect.slug)) return null;
  }
  const heal = own.effect.kind === "heal";
  const hp = actor.system?.attributes?.hp;
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "ownState", cost: own.cost, traits: featGatingTraits(item),
    hpFraction: heal && hp?.max > 0 ? hp.value / hp.max : null, tier: 2, effectSummary: null, durationLabel: null,
    frequencyLabel: selfEffectFrequencyLabel(descriptor.frequency),
    summary: describeOwnState(own, item),
  };
}

/** #1686: re-checks one actor's parry effects against its current held items (npc-own-state-apply.mjs recheckParry),
 * with the offer's own held-item reader and evaluator so the two can never disagree. Called by the GM-only
 * `updateItem`/`deleteItem` hooks in module.mjs. */
export function recheckOwnStateParry(actor) {
  const MOD = MODULE_ID;
  const parryEffects = () => Array.from(actor?.itemTypes?.effect ?? []).filter((e) => e.flags?.[MOD]?.parry);
  const combatant = () => game.combat?.combatants?.find((c) => c.actor?.id === actor.id) ?? { actor, token: actor.token ?? actor.getActiveTokens?.()[0]?.document ?? null };
  // #3445: the hook's actor may be a segment other than the combatant's own; the segments are then read from that actor
  const segmentOwner = () => { const c = combatant(); return c.actor === actor ? c : { actor, token: actor.token ?? null }; };
  return recheckParry(actor, {
    table: () => loadOwnStateTable(),
    parryEffects,
    heldItems: () => heldItemsOf(actor),
    requirementsHold: (requirements) => requirements.every((p) => npcSelfRequirementHolds(p, actor, [], {})),
    deleteEffects: (ids) => deleteOnEachSegment(segmentOwner(), ids), // #3445: the copies on the other troop segments too
    createEffect: async (uuid, flags) => {
      try {
        const item = actor.items.get(flags?.parry?.itemId);
        const effect = await fromUuid(uuid);
        if (!item || typeof effect?.toObject !== "function") return false;
        const source = foundry.utils.mergeObject(agentSelfEffectSource(combatant(), item, effect), { flags: { [MOD]: flags } });
        return (await createCopiesOnEachSegment(segmentOwner(), source)).ok; // #3445: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MOD} | #1686: swapping the parry effect failed:`, err?.message);
        return false;
      }
    },
    announce: (text) => ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML?.(text) ?? text}</p>` }),
    itemName: (itemId) => actor.items.get(itemId)?.name ?? null,
  });
}

/** The creature's breath the purge `entry` names, when it is ready and has a target: `{ cost, name }` or null. */
export async function purgeBreathOffer(combat, combatant, entry) {
  const breath = actorActionItems(combatant.actor).find((i) => isBreathWeaponInScope(i) && actionItemSlug(i) === entry.purge.breathSlug);
  if (!breath || !isAbilityRecharged(combat, combatant.id, entry.purge.breathSlug)) return null;
  const effect = parseBreathWeaponEffect(breath.system.description?.value ?? "", { actor: breath.actor }); // #4353
  const placements = await computeConePlacements(combat, combatant.token, combatantTargets(combat, combatant), effect.distanceFeet);
  return placements.some((p) => p.affected.length > 0) ? { cost: breath.system.actions.value, name: breath.name } : null;
}

/** The Foundry-owned helpers the prose-ability files take by injection. */
export async function proseDeps() {
  return {
    table: await loadProseAbilityTable(),
    actorActionItems,
    actionItemSlug,
    isAbilityRecharged,
    setAbilityRecharge,
    // #1774: the terrain kinds under the combatant's token centre (null when unreadable).
    terrainKindsAt: (combat, combatant) => {
      try {
        const scene = combat?.scene;
        const doc = combatant?.token?.document ?? combatant?.token;
        if (!scene || !doc) return null;
        const size = scene.grid?.size ?? 100;
        const point = { x: (doc.x ?? 0) + ((doc.width ?? 1) * size) / 2, y: (doc.y ?? 0) + ((doc.height ?? 1) * size) / 2, elevation: doc.elevation ?? 0 };
        return terrainAt(scene, point).kinds;
      } catch {
        return null;
      }
    },
    // #1702: the creatures the combatant holds grabbed (for grabbedCountAtMost).
    grabbedCountOf: (combat, combatant) => grabbedCountOf(combat, combatant?.id),
    // #1702: the token centres of the combatant's living opponents (a cone zone faces the most of them).
    opponentPoints: (combat, combatant) => {
      const size = combat?.scene?.grid?.size ?? 100;
      return Array.from(combat?.combatants ?? [])
        .filter((c) => c.id !== combatant.id && !c.isDefeated && !sameSideAs(combat, combatant, c))
        .map((c) => c.token?.document ?? c.token)
        .filter(Boolean)
        .map((t) => ({ x: (t.x ?? 0) + ((t.width ?? 1) * size) / 2, y: (t.y ?? 0) + ((t.height ?? 1) * size) / 2 }));
    },
    record: recordNpcAbilityExpiry,
    endOfNextTurn: endOfTargetsNextTurn,
    createTimedEffectFromRules,
    // #3094: Cleansing Earth -- the standing allies in the emanation, and the pack's own effect on one of them (a table uuid, resolved by id).
    alliesInEmanation,
    createEffectOn: (combatant, item, target, uuid) => applyBestiaryEffect(combatant, item, target, uuid),
    // #1972: Dismissing a form that shares squares needs room for the original size.
    originalFootprintFree,
    // #1077: transformations.
    loadFormBase: async ({ pack, name }) => {
      const p = game.packs?.get?.(pack);
      const entry = Array.from((await p?.getIndex?.()) ?? []).find((e) => e.name === name);
      const doc = entry ? await p.getDocument(entry._id) : null;
      return typeof doc?.toObject === "function" ? doc.toObject() : null;
    },
    createLinkedEffect: createLinkedEffectOnSelf,
    // #2343: the pack entry's name for a linked-effect uuid (the recast match falls back to it).
    linkedEffectName: async (uuid) => {
      const pack = game.packs?.get?.("pf2e.bestiary-effects");
      return findBestiaryEntry(await pack?.getIndex?.(), uuid)?.name ?? null;
    },
    announce: (content) => ChatMessage.create({ content: foundry.utils.escapeHTML?.(content) ?? content }),
    // #1931: Metabolize Mutagen's healing roll and its application (the system's own healing path).
    rollTotal: (formula) => rollDiceTotal(formula),
    healActor: (combatant, amount) => applyNpcHealing(combatant.actor, combatant.token?.object ?? combatant.token ?? null, { total: amount }),
    // #1078: Drench -- the lit fires in the creature's emanation, and putting one out.
    fireSourcesNear: (combatant, feet) => {
      const scene = combatant?.parent?.scene ?? combatant?.combat?.scene ?? combatant?.token?.parent ?? null;
      const token = combatant?.token?.document ?? combatant?.token;
      if (!scene || !token) return [];
      return fireSourcesInEmanation(fireSourcesOnScene(scene), token, feet, { gridSize: scene.grid?.size ?? 100, gridDistanceFt: scene.grid?.distance ?? 5 });
    },
    // #1966: Catchy Slogan -- the buffable Strike traps in the emanation, whether an opposing creature can walk to one,
    // the pack's own effect (the table carries its uuid) and the world clock its 6 seconds run on.
    buffableHazardsNear: (combatant, feet) => {
      const scene = combatant?.parent?.scene ?? combatant?.combat?.scene ?? combatant?.token?.parent ?? null;
      const token = combatant?.token?.document ?? combatant?.token;
      if (!scene || !token) return [];
      return buffableHazardsInEmanation(scene, token, feet);
    },
    opposingCanReach: (combat, combatant, hazards) => {
      const opponents = Array.from(combat?.combatants ?? [])
        .filter((c) => c.id !== combatant.id && !c.isDefeated && !sameSideAs(combat, combatant, c))
        .map((c) => {
          const doc = c.token?.document ?? c.token;
          return doc ? { x: doc.x, y: doc.y, width: doc.width, height: doc.height, actor: c.actor } : null;
        });
      return opposingCanReach(opponents, hazards, { gridSize: combat?.scene?.grid?.size ?? 100, gridDistance: combat?.scene?.grid?.distance ?? 5 });
    },
    loadEffectSource: async (uuid) => {
      const pack = game.packs?.get?.("pf2e.bestiary-effects");
      const entry = findBestiaryEntry(await pack?.getIndex?.(), uuid);
      const doc = entry ? await pack.getDocument(entry._id) : null;
      return typeof doc?.toObject === "function" ? doc.toObject() : null;
    },
    applyHazardBuff,
    worldTime: () => game.time?.worldTime,
    // #2340: Technology Control -- the (target, chosen creature) pairs within range (opponents as the module reads them) and the marker write.
    controlPairs: (combat, combatant, rangeFeet) => technologyControlPairs(combat, combatant, { rangeFeet, opponentsOf: combatantOpponents }),
    writeControlMarker: (actor, marker) => actor.setFlag(MODULE_ID, TECHNOLOGY_CONTROL_FLAG, marker),
    // #1979: Claim Wealth -- the glowing, unattended items on loot tokens within the creature's own reach (the greatest reach-N of its
    // Strikes), re-read live, and the claim into its stolenItems record at the world time.
    flaggedItemsInReach: (combat, combatant) => {
      const gridDistance = combat?.scene?.grid?.distance ?? 5;
      return collectFlaggedItems(combat, combatant, { reachSquares: Math.floor(readReachFeet(combatant?.actor) / gridDistance), now: game.time?.worldTime, distanceSquares: chebyshevSquares });
    },
    claimItems: (actor, entries) => claimItems(actor, entries, { now: game.time?.worldTime }),
    // #2355: claiming an extradimensional item makes the demon vomit everything it holds.
    releaseStolenItems: (actor, token, opts) => releaseStolenItems(actor, token, opts),
    // #1592: Drench on a single square -- the fire-bearing squares near the creature, and one square's fires re-read live.
    fireSquaresNear: (combatant) => {
      const scene = combatant?.parent?.scene ?? combatant?.combat?.scene ?? combatant?.token?.parent ?? null;
      const token = combatant?.token?.document ?? combatant?.token;
      if (!scene || !token) return [];
      return fireSquaresNear(fireSourcesOnScene(scene), token, { gridSize: scene.grid?.size ?? 100 });
    },
    fireSourcesInSquare: (combatant, point) => {
      const scene = combatant?.parent?.scene ?? combatant?.combat?.scene ?? combatant?.token?.parent ?? null;
      if (!scene || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return [];
      const gridSize = scene.grid?.size ?? 100;
      return fireSourcesInSquare(fireSourcesOnScene(scene), { gx: Math.floor(point.x / gridSize), gy: Math.floor(point.y / gridSize) }, { gridSize });
    },
    // #1078: Direct Halo -- the best squares to toss it to, and re-validating the chosen one.
    haloSquares: (combat, combatant, step) => {
      const radius = auraRadiusFeet(combatant.actor, step.auraName ?? "Inspiring Presence");
      if (radius === null) return [];
      return candidateHaloSquares(haloBoard(combat, combatant), { rangeFeet: step.rangeFeet, auraRadiusFeet: radius });
    },
    haloSquareLegal: (combat, combatant, point, step) => haloSquareLegal(haloBoard(combat, combatant), point, { rangeFeet: step.rangeFeet }),
    extinguishFire: (source) => {
      const scene = game.scenes?.get?.(source.sceneId) ?? canvas?.scene;
      return extinguishFireSource(scene, source);
    },
    // #1978: Manipulate Flames -- the dragon's side, who controls a fire (the scene flag), recording control, and the GM note.
    alliesOf: combatantAllies,
    fireControllerOf: (combat, source) => fireControllerOf(combat?.scene, source.id),
    setFireController,
    transferControl: takeSpellControl, // #2346
    whisperGm: (text) => whisperGmContent(`<p>${foundry.utils.escapeHTML(text)}</p>`),
    // #1956: Arcane Consumption -- the recorded effects next to the creature, and ending one (a failed delete is a note).
    adjacentRecordedEffects,
    endRecordedEffect: async (effect) => {
      try {
        await effect.delete();
        return { removed: true };
      } catch (err) {
        return { removed: false, note: `could not remove ${effect?.name ?? "the effect"} (${err?.message ?? err}); remove it by hand` };
      }
    },
  };
}

/** #1077: module.mjs's `deleteItem` hook -- a form effect that expired or was deleted ends the form. Active GM only. */
export async function handleFormEffectDeleted(item) {
  if (!isActiveGmClient()) return;
  await onFormEffectDeleted(item, await proseDeps());
}

/** #1931: module.mjs's `createItem` hook -- falling Unconscious ends a form recorded `endsOnUnconscious` (Fold Form). Active GM only. */
export async function handleFormConditionCreated(item) {
  if (!isActiveGmClient()) return;
  if (item?.type !== "condition" || item?.slug !== "unconscious") return;
  await onFormConditionCreated(item, await proseDeps());
}

/** #984: the prose-family entries for `combatant` (buildNpcProseVocabulary). */
export async function computeNpcProseEntries(combat, combatant, actionsRemaining) {
  try {
    return buildNpcProseVocabulary(combat, combatant, actionsRemaining, await proseDeps());
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: prose vocabulary failed:`, err?.message);
    return [];
  }
}

/** #4271: one combat-end step, never throwing: a failure is logged and the next step still runs. */
async function endStep(label, step) {
  try {
    await step();
  } catch (err) {
    console.error(`${MODULE_ID} | #4271: combat-end step "${label}" failed:`, err?.message ?? err);
  }
}

/**
 * #984: combat-end -- every prose toggle still on is turned off. The deleteCombat hook passes the DELETED document, so the two flag memories (#1672 ability memory, #1688
 * creature events) are cleared only when the combat is still in `game.combats`: on a deleted one they went with the document and updating it throws "Combat id does not
 * exist" (#4271). Each step is isolated (#4271): one failure is logged and the rest still run.
 */
export async function endProseTogglesAtCombatEnd(combat) {
  clearDamageSources(); // #1699: no damage-source note outlives the fight
  let deps = null;
  await endStep("prose dependencies", async () => { deps = await proseDeps(); });
  if (deps) await endStep("prose toggles", () => endProseToggles(combat, deps));
  if (deps) await endStep("forms", () => endForms(combat, deps)); // #1077
  await endStep("rages", () => endRagesAtCombatEnd(combat)); // #1668
  if (!game.combats?.has?.(combat?.id)) return;
  await endStep("ability memory", () => clearAllAbilityMemory(combat)); // #1672
  await endStep("creature events", () => clearCreatureEvents(combat)); // #1688
}

// --- #983: NPC summon/conjure execution ------------------------------------

/** #922/#946: a marked-target self-effect (Hunt Prey, Devise a Stratagem,
 * Smite, Duelist's Challenge, Size Up). The linked effect is created the
 * way executeSelfEffectFeat (and the system's own apply-effect button)
 * does, after binding its TokenMark rule to the chosen opponent's token
 * (so TokenMarkRuleElement#preCreate neither reads the user's targets nor
 * opens its interactive prompt) and, for Devise, selecting the `attack`
 * stratagem on its RollOption rule's `selection` (the field the system's
 * own toggle writes). Everything afterwards -- the bonuses/penalties, the
 * d20 replacing the next Strike against the marked creature -- is the
 * system's own rule elements. The vocabulary's target checks (sight,
 * range, non-mindless, the item's Requirements) are re-checked against the
 * live state. The new effect is created first; only then is a prior mark
 * of a re-designating item removed (Hunt Prey/Smite/Size Up: one mark at a
 * time), the usage card posted and frequency spent, so a failed creation
 * leaves no side effects and spends no action. #946: the effect is tagged
 * with the marked token (`markTargetTokenUuid`) so removeMarksTargeting can
 * end it when that creature is defeated or leaves the combat. Returns
 * `{ performed, attacks }`. */
export async function executeTargetedSelfEffectFeat(combat, combatant, candidate) {
  const actor = combatant.actor;
  const item = findFeatItem(actor, candidate.itemId);
  const uuid = item?.system?.selfEffect?.uuid;
  if (!uuid) return { performed: false };
  const effect = await fromUuid(uuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  const config = resolveTargetedSelfEffectConfig(item, effect.toObject());
  if (!config) return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  const targetTokenUuid = target?.token?.uuid;
  if (!targetTokenUuid) return { performed: false };
  if (config.requiresSight && !combatantsSee(combat, combatant, target)) return { performed: false };
  if (config.rangeFeet != null) {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    if (!(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= config.rangeFeet)) return { performed: false }; // #4441
  }
  if (config.targetNotMindless && (target.actor?.system?.traits?.value ?? []).includes("mindless")) return { performed: false };
  if (config.needsHearing && actorIsDeafened(actor)) return { performed: false };
  const featureCtx = featureContextFor(combat, combatant);
  if (!featRequirementsHold(config.requirements, featureCtx, (p) => npcSelfRequirementHolds(p, actor, []))) return { performed: false };
  if (!featRequirementsHold(config.requirements, featureCtx, null, { id: target.id, tokenUuid: targetTokenUuid, actor: target.actor })) return { performed: false };
  // The system ignores a TokenMark on an actor with no token on the viewed
  // canvas -- the effect would be created unbound.
  if (typeof actor.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return { performed: false };

  // #990: a stratagem pick must be one the config lists, and the feat-gated
  // one needs its feat NOW (a forged or stale pick must fail, never fall
  // back to `attack`); the attack stratagem needs a Strike to apply to.
  let stratagem = null;
  if (config.stratagems) {
    stratagem = config.stratagems.find((st) => st.value === candidate.stratagem) ?? null;
    if (!stratagem) return { performed: false };
    if (stratagem.requiresFeat && !actorHasFeatSlug(actor, stratagem.requiresFeat)) return { performed: false };
    if (stratagem.requiresStrike && !hasStratagemStrike(actor)) return { performed: false };
  }
  let bound = bindTokenMarkEffect(effect.toObject(), config.markSlug, targetTokenUuid);
  if (bound && stratagem) {
    bound = selectRollOptionSuboption(bound, config.suboptionOption, stratagem.value);
  } else if (bound && config.suboption) {
    bound = selectRollOptionSuboption(bound, config.suboption.option, config.suboption.value);
  }
  if (!bound) {
    console.error(`#922: ${item.name}'s effect has no bindable ${config.markSlug} mark -- not applied.`);
    return { performed: false };
  }

  // #991: Unfazed Assessment -- the actor attempts a Perception check against
  // the target's CURRENT Will DC (read now, not at vocabulary-build time); the
  // effect's `bonus` ChoiceSet takes the degree (+1 success, +2 critical
  // success). Both variants are built first so a broken effect shape fails
  // with nothing spent; a failure or worse still spends the action (the
  // actor "attempts" the check) but creates no effect.
  if (config.perceptionCheck) {
    const dc = target.actor?.saves?.will?.dc?.value;
    const legal = legalChoices(bound, actor, localizeKey);
    const bonusSet = legal?.length === 1 ? legal[0] : null;
    if (!Number.isFinite(dc) || !bonusSet) return { performed: false };
    const bonusSource = (value) => applyChoice(bound, actor, { ruleIndex: bonusSet.ruleIndex, value }, localizeKey);
    const onSuccess = bonusSource(1);
    const onCritical = bonusSource(2);
    if (!onSuccess || !onCritical) return { performed: false };
    let degree;
    try {
      const roll = await withDialogsSuppressed(() =>
        rollStatisticForActor(actor, "perception", { dc: { value: dc }, createMessage: true, skipDialog: true }), // #2863
      );
      degree = roll?.degreeOfSuccess;
    } catch (err) {
      console.error(`#991: ${item.name}'s Perception check failed:`, err.message);
      return { performed: false };
    }
    if (typeof degree !== "number") return { performed: false };
    if (degree < 2) {
      try {
        await item.toMessage?.();
      } catch (err) {
        console.warn(`#991: posting ${item.name}'s usage card failed:`, err.message);
      }
      return { performed: true, attacks: 0, text: "fails to size up its target", tone: "failure" };
    }
    bound = degree === 3 ? onCritical : onSuccess;
  }

  const priorMarkIds = config.exclusiveMark
    ? (actor.itemTypes?.effect ?? [])
        .filter((e) => (e.system?.rules ?? []).some((r) => r?.key === "TokenMark" && r.slug === config.markSlug))
        .map((e) => e.id)
    : [];
  const tokenUuid = combatant.token?.uuid ?? null;
  const effectTraits = CONFIG.PF2E?.effectTraits ?? {};
  const traits = (item.system.traits?.value ?? []).filter((t) => t in effectTraits);
  let created;
  try {
    const source = foundry.utils.mergeObject(bound, {
      _id: null,
      // #914: agent-created -- an unlimited one (Hunt Prey) is removed at
      // combat end by cleanupAgentSelfEffects. #946: the marked token, for
      // removeMarksTargeting (defeat/removal) and combat-end cleanup.
      flags: { [MODULE_ID]: { agentSelfEffect: true, markTargetTokenUuid: targetTokenUuid } },
      system: {
        context: {
          origin: {
            actor: actor.uuid,
            token: tokenUuid,
            item: item.uuid,
            spellcasting: null,
            rollOptions: item.getOriginData?.().rollOptions ?? [],
          },
          target: { actor: actor.uuid, token: tokenUuid },
          roll: null,
        },
        traits: { value: traits },
      },
    });
    [created] = (await actor.createEmbeddedDocuments("Item", [source])) ?? [];
  } catch (err) {
    console.error(`#922: applying ${item.name}'s effect failed:`, err.message);
    return { performed: false };
  }
  // TokenMarkRuleElement#preCreate drops the item from creation when the
  // uuid doesn't resolve to a token.
  if (!created) return { performed: false };
  // #992: using Enforce Oath against a creature IS invoking the oath against
  // it (Oath of the Avenger's invocation takes no action); recorded so the
  // creature stays sworn against for the rest of the fight.
  if (config.requirements.some((p) => p.type === "swornOathAgainst")) await recordOathInvoked(combat, combatant.id, targetTokenUuid);

  const stale = priorMarkIds.filter((id) => id !== created.id);
  if (stale.length) {
    try {
      await actor.deleteEmbeddedDocuments("Item", stale);
    } catch (err) {
      console.error(`#922: removing the previous ${item.name} designation failed:`, err.message);
    }
  }
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#922: posting ${item.name}'s usage card failed:`, err.message);
  }
  // #3335: an hourly use also stamps its refill time and spends from max when due (frequency-refill.mjs); any other frequency spends one use as before.
  const spend = frequencySpendUpdate(item, globalThis.game?.time?.worldTime);
  if (spend && isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) await item.update(spend);
  // #925: reported on the AI turn card (which replaced this executor's own
  // GM whisper). The Devise a Stratagem d20 is the GM's to know -- GM-only.
  const d20 = created.system?.badge?.value;
  // #990: the skill and defensive stratagems both end with "You can't
  // attempt to Strike the target until the start of your next turn" -- the
  // candidate filter reads this flag each time it builds candidates.
  if (stratagem && stratagem.value !== "attack") {
    try {
      await combatant.setFlag(MODULE_ID, "stratagemNoStrike", {
        targetId: candidate.targetId,
        combatId: combat.id,
        round: combat.round,
      });
    } catch (err) {
      console.warn(`#990: recording the stratagem Strike restriction failed:`, err.message);
    }
  }
  if (candidate.slug === "hunt-prey") await resolveMonsterHunter(combat, combatant, { prey: target }); // #2593: the free Recall Knowledge (Monster Hunter)
  const text =
    candidate.slug === "hunt-prey"
      ? "hunts its target as prey"
      : candidate.slug === "devise-a-stratagem"
        ? `devises ${stratagem ? `a${stratagem.value === "attack" ? "n" : ""} ${stratagem.value} ` : "a "}stratagem against its target`
        : "marks its target";
  const gmNote =
    candidate.slug === "devise-a-stratagem" && typeof d20 === "number" ? `Stratagem d20 = ${d20}` : null;
  return { performed: true, attacks: 0, text, ...(gmNote ? { gmNote } : {}) };
}

/** #914: effects the AI-actor pipeline created (executeSelfEffectFeat's
 * `flags[MODULE_ID].agentSelfEffect` tag) whose own duration is `unlimited`
 * would otherwise outlive the encounter -- removed once, when combat ends.
 * Round/minute/encounter-duration effects are left alone: PF2e's own
 * duration handling expires them, and removing one early would be wrong.
 * #946: an agent-created MARK (tagged `markTargetTokenUuid`) is removed at
 * combat end whatever its duration (Size Up's 1 day): it points at a
 * creature of this fight (#946 spec, mark lifecycle). A failed removal is
 * logged and reported to the GM, never thrown. */
export async function cleanupAgentSelfEffects(combat) {
  // #1096: a curse suppressed for "a round" does not stay off past the fight.
  for (const combatant of combat?.combatants ?? []) {
    try {
      await restoreCursesOf(combatant?.actor);
    } catch (err) {
      console.error(`${MODULE_ID} | #1096: restoring suppressed curses at combat end failed:`, err?.message);
    }
  }
  await cleanupAgentSelfEffectsPass(combat);
  // #1103: an exposure whose initial save never resolved ends with the fight;
  // a started affliction (and its conditions) stays.
  for (const combatant of combat?.combatants ?? []) {
    try {
      await cleanupPendingExposures(combatant?.actor);
    } catch (err) {
      console.error(`${MODULE_ID} | #1103: pending exposure cleanup failed:`, err?.message);
    }
  }
  await sweepOrphanedGrantedConditions(combat);
}

/**
 * #1859: the allies of `user` who may Stride closer to `struck` as a reaction:
 * an ally (not the user, not defeated or downed, with a token) within 60 feet
 * of the user, with line of sight to it ("saw you hit"), a reaction free this
 * round, and a Stride within its Speed that ends strictly closer to `struck`
 * (planStrideToward, the same plan the Stride walks). `[{ reactor, def, ctx }]`.
 * A player-character ally is admitted only through the awaitable AI-origin
 * path (isReactionActor), i.e. with a connected owner to prompt.
 */
export function collectCoordinatedChargeOptions(combat, user, struck, { ownersFor = null } = {}) {
  if (!user?.token || !struck?.token) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const options = [];
  for (const ally of combatantAllies(combat, user)) {
    if (ally.id === user.id || ally.id === struck.id || ally.isDefeated || !ally.actor || !ally.token) continue;
    if (isDownedCharacter(ally)) continue;
    if (!isReactionActor(ally, { allowPlayers: true, sourceIsAi: isAiSource(user), ...(ownersFor ? { ownersOf: ownersFor } : {}) })) continue;
    if (getReactionUsed(combat, ally.id, combat.round)) continue;
    if (!(nearestSquares(ally, user, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= 60)) continue; // #4441
    if (!combatantsSee(combat, ally, user)) continue;
    const plan = planStrideToward(combat, ally, struck, nearestSquares(ally, struck, gridSize, chebyshevSquares)); // #4441
    if (typeof plan === "string" || !strideEndsCloser(plan, ally, struck)) continue;
    options.push({
      reactor: ally,
      def: COORDINATED_CHARGE_REACTION_DEF,
      ctx: { struck, user, summary: `${ally.name}: Stride toward ${struck.name} (Coordinated Charge)` },
    });
  }
  return options;
}

/**
 * #4441: the centres a burst with a stated range may be placed on: one per foe with a segment within `rangeSquares` of one of the caster's own segments and a clear line between them, centred on THAT
 * segment (a troop's primary may be out of range while a later segment is in; the burst must not be centred out of range). A non-troop pair is its own tokens, as before.
 */
export function npcBurstCenters(combat, combatant, opponents, rangeSquares, gridSize) {
  const seesToward = (a, b) => hasLineOfSight(combat, a, b);
  const centers = [];
  for (const o of opponents) {
    const pair = nearestPair(combatant, o, { squares: rangeSquares, gridSize, measure: chebyshevSquares, seesFrom: seesToward });
    if (pair) centers.push({ centerType: "opponent", centerId: o.id, centerTokenId: pair.to.id ?? null, originToken: pair.to }); // #4486: the placement names the segment it is centred on
  }
  return centers;
}

/**
 * #4486: the centres an AI-cast AREA spell's burst may be placed on: `npcBurstCenters` with the spell's own range (`system.range`, "N feet"; a range the module cannot read caps nothing). Each foe is
 * centred on its nearest in-range, seen segment (a troop's primary may be out of range or unseen while a later segment is not); a foe with no such segment gets no centre. Before #4486 every foe was
 * a centre on its primary token, in range or not.
 */
export function areaSpellCenters(combat, combatant, spell, opponents, gridDistanceFt, gridSize) {
  const range = spellRangeSquares(spell, gridDistanceFt);
  return npcBurstCenters(combat, combatant, opponents, range ?? Infinity, gridSize);
}

/** #1389: a Spellstrike's foes in the shape the Requirements predicates read
 * (distance and sight from `combatant`, as the vocabulary builder passes them). */
export function spellstrikeFoes(combat, combatant) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const seesToward = (a, b) => hasLineOfSight(combat, a, b);
  return detectableOpponents(combat, combatant).map((c) => ({
    id: c.id, name: c.name, token: c.token, actor: c.actor,
    hasLineOfSight: anySegmentSees(combatant, c, seesToward), // #4441: the nearest segment on each end
    distanceSquares: nearestSquares(combatant, c, gridSize, chebyshevSquares, seesToward),
    distanceFeet: nearestSquares(combatant, c, gridSize, (a, b, g) => pf2eDistanceFeet(a, b, g, gridDistanceFt), seesToward),
  }));
}

/** #1389: the reviewed Magus feat a Spellstrike-family candidate names, whose
 * own Requirements still hold now. `{ item, magusFeat }` (both null for the
 * plain Spellstrike), or false when the feat is gone, its text drifted or a
 * Requirement no longer holds. */
export function spellstrikeFeatNow(combat, combatant, candidate) {
  if (candidate.slug === "spellstrike") return { item: null, magusFeat: null };
  const actor = combatant.actor;
  const item = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].find((i) => i?.id === candidate.itemId);
  const magusFeat = item ? findMagusFeat(item) : null;
  if (!magusFeat || `spellstrike:${item.slug}` !== candidate.slug) return false;
  const requirements = magusFeat.kind === "split" || magusFeat.kind === "shattering" || magusFeat.kind === "meteoric" || RECHARGE_BYPASS.has(magusFeat.kind) ? [] : parseFeatRequirements(item.system?.description?.value); // #2246, #2227, #3165: checked by the executor
  if (requirements === null) return false;
  const foes = spellstrikeFoes(combat, combatant);
  if (!featRequirementsHold(requirements, featureContextFor(combat, combatant), (p) => npcSelfRequirementHolds(p, actor, foes))) return false;
  return { item, magusFeat };
}

/** #1389: the cast, the weapon and the in-reach targets a Spellstrike pick
 * still resolves to now (a reaction or an earlier action may have changed any
 * of them), or null. The spell is re-judged with the vocabulary's own rules. */
export function resolveSpellstrikePick(combat, combatant, candidate, kind, targetIds) {
  const actor = combatant.actor;
  const entry = actor.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === candidate.spellId);
  if (!entry || !spell || !spellstrikeEligibleSpell(spell)) return null;
  if (spellstrikeSpellRank(spell) !== candidate.spellRank) return null;
  if (!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) return null;
  const traits = spell.system?.traits?.value ?? [];
  if (traits.includes("focus") && !((actor.system?.resources?.focus?.value ?? 0) > 0)) return null;
  if ((kind === "lunging" || kind === "meteoric" || kind === "swordLight") && (traits.includes("cantrip") || traits.includes("focus"))) return null;
  // #2225: Meteoric Spellstrike resolves a ranged Strike, every other kind a melee one.
  const weapon = (kind === "meteoric" ? meteoricStrikes(actor) : readyMeleeStrikeActions(actor)).find((a) => (a.item?.slug ?? a.slug ?? a.label) === candidate.weaponSlug);
  if (!weapon) return null;
  if (kind === "lunging" && !(weapon.item?.system?.baseItem === "staff" || weapon.item?.slug === "staff")) return null;
  if (kind === "swordLight" && !isOneHandedSword(weapon.item)) return null; // #3165
  // #2227: Shattering Spellstrike needs the stance and a weapon flagged improvised, re-read now.
  if (kind === "shattering" && (inArcaneCascade(actor) !== true || !isImprovisedWeapon(weapon.item))) return null;
  // #2246: Split Spellstrike strikes with the two weapons held one per hand (the same reader as Twin Feint), each at its own foe.
  let secondWeapon = null;
  if (kind === "split") {
    const pair = twinFeintStrikePair(actor);
    const slugOf = (a) => a?.item?.slug ?? a?.slug ?? a?.label;
    if (!pair || candidate.weaponSlug === candidate.secondWeaponSlug) return null;
    const held = new Set(pair.map(slugOf));
    if (!held.has(candidate.weaponSlug) || !held.has(candidate.secondWeaponSlug)) return null;
    secondWeapon = pair.find((a) => slugOf(a) === candidate.secondWeaponSlug);
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const reachFeet = spellstrikeReach(
    { reachFeet: kind === "meteoric" ? meteoricReachFeet(weapon) : actionReachSquares(weapon, gridDistanceFt) * gridDistanceFt, baseItem: weapon.item?.system?.baseItem, slug: weapon.item?.slug },
    spell,
    kind,
  );
  const targets = [];
  for (const [index, id] of targetIds.entries()) {
    const target = resolveOpponentForTurn(combat, combatant, id);
    const ownReachFeet = kind === "split" && index === 1 ? actionReachSquares(secondWeapon, gridDistanceFt) * gridDistanceFt : reachFeet;
    const seesToward = (a, b) => hasLineOfSight(combat, a, b);
    const out = !target || target.isDefeated || !anySegmentSees(combatant, target, seesToward)
      || nearestSquares(combatant, target, gridSize, chebyshevSquares) > ownReachFeet / gridDistanceFt + REACH_EPSILON; // #4441
    if (out) {
      if (kind === "whirlwind") continue; // #2241: a foe gone or out of reach is skipped; the rest are still struck
      return null;
    }
    targets.push(target);
  }
  if (kind === "whirlwind" && targets.length === 0) return null;
  if (kind !== "whirlwind" && kind !== "split" && targets.length === 2 && !tokensAdjacent(targets[0], targets[1], gridSize)) return null;
  // #1871: Overwhelming Spellstrike is re-judged against the target's resistances now (a reaction may have changed them).
  if (kind === "overwhelming" && !targets.every((t) => overwhelmingAvailable(spell, t.actor, Number(actor.system?.details?.level?.value ?? actor.level)))) return null;
  return { entry, spell, weapon, targets, weaponSlug: candidate.weaponSlug };
}

/**
 * #1874: Magus's Analysis (1 action): a Recall Knowledge check about a visible creature, then the Spellstrike recharges whatever
 * the degree; the creature is immune to Magus's Analysis for 1 day (86400 s of world time, the #1817 actor flag on the Magus keyed
 * by the creature's token UUID, so it holds across combats). The +1 circumstance bonus is the item's own FlatModifier under the roll
 * option `maguss-analysis`, passed only after a Strike hit this creature earlier this turn (the creature event log); the module adds
 * no modifier and no DC (the system's hidden identification DC applies to an NPC; no DC means no degree, and the GM is told).
 * Re-checks everything now and returns `performed: false`, spending nothing, when it no longer holds.
 */
export async function executeMagusAnalysis(combat, combatant, candidate) {
  const noop = { performed: false };
  const actor = combatant.actor;
  if (isSpellstrikeCharged(combat, combatant.id)) return noop; // nothing to recharge
  const item = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].find((i) => i?.id === candidate.itemId);
  if (!item || findMagusFeat(item)?.kind !== "magusAnalysis") return noop;
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target || target.isDefeated || !combatantsSee(combat, combatant, target)) return noop;
  const now = globalThis.game?.time?.worldTime ?? 0;
  const sourceKey = immunitySourceKey(target.actor, target.token);
  if (readActorImmunity(actor, sourceKey, MAGUS_ANALYSIS_SLUG) > now) return noop;

  const name = target.name ?? target.id;
  const hit = struckAndHitThisTurn(getCreatureLog(combat, combatant.id), target.id);
  const statistic = knowledgeSkillFor(actor, target);
  const { rolled, outcome } = await runRecallKnowledge(actor, target, { statistic, rollOptions: hit ? [MAGUS_ANALYSIS_SLUG] : [] });
  await recordSpellstrikeCharge(combat, combatant.id, true);

  const notes = [];
  const label = `${item.name}: Recall Knowledge about ${name}${statistic ? ` (${statistic}${hit ? ", +1 circumstance: a Strike hit it this turn" : ""})` : ""}`;
  if (outcome) notes.push(`${label}: ${outcome} -- the roll card is secret to the GM. Spellstrike recharged.`);
  else if (rolled) notes.push(`${label}: rolled with no DC (the system has no identification DC for ${name} and ${statistic}) -- read the total off the card and judge the result by hand. Spellstrike recharged.`);
  else notes.push(`${label}: no check result (the check could not be rolled) -- resolve the Recall Knowledge by hand. Spellstrike recharged.`);

  if (!sourceKey) {
    notes.push(`${item.name}: ${name} has no token or actor UUID to key the 1-day immunity on -- do not offer it again against ${name} by hand.`);
  } else {
    try {
      await actor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(actor.getFlag?.(MODULE_ID, "npcAbilityImmunity"), sourceKey, MAGUS_ANALYSIS_SLUG, now + MAGUS_ANALYSIS_IMMUNITY_SECONDS, now));
    } catch (err) {
      console.error(`${MODULE_ID} | #1874: recording the Magus's Analysis immunity failed:`, err?.message ?? err);
      notes.push(`${item.name}: ${name} is immune to it for 1 day, but the record could not be written -- do not offer it again by hand.`);
    }
  }
  return { performed: true, attacks: 0, text: `${item.name}: ${name} analysed, Spellstrike recharged`, tone: "success", gmNote: notes.join("\n") };
}

/** #1390: the reviewed Gunslinger feat a `gunslinger` candidate names, whose own Requirements still hold now:
 * `{ item, feat }`, or false when the feat is gone, its text drifted, the cost changed or a Requirement fails. */
export function gunslingerFeatNow(combat, combatant, candidate) {
  const actor = combatant.actor;
  const item = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].find((i) => i?.id === candidate.itemId);
  const feat = item ? findGunslingerFeat(item) : null;
  if (!feat || feat.kind !== candidate.gunslingerKind || candidate.slug !== `gunslinger:${item.slug}`) return false;
  if (featActionCost(item) !== candidate.cost) return false;
  const requirements = shotFeatRequirements(feat, parseFeatRequirements(item.system?.description?.value)); // #2285
  if (requirements === null) return false;
  const foes = spellstrikeFoes(combat, combatant);
  if (!featRequirementsHold(requirements, featureContextFor(combat, combatant), gunslingerBaseHolds(feat, (p) => npcSelfRequirementHolds(p, actor, foes)))) return false;
  return { item, feat };
}

/** #1390: pushes `target` `feet` straight away from `attacker`, reporting whether an obstacle (a wall, the scene
 * edge or another creature) stopped it short. */
export async function pushReportingObstacle(combat, attacker, target, feet) {
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const plan = planStraightLine(forcedMoveContext(combat, attacker, target), feet);
  await pushTokenAway(combat, attacker, target, feet / gridFeet);
  return { blocked: !!plan.stoppedBy };
}

/** #1102: an attack on a creature a sustained effect fascinates/compels ends
 * the effect for it ("if the creature is attacked, the fascination ends").
 * Registered on createChatMessage; active GM only. Never throws. */
export async function handleAttackEndsCompulsion(message) {
  try {
    if (!isActiveGmClient()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll") return;
    const sceneId = message.speaker?.scene;
    const targetTokenId = context.target?.token?.split(".").pop();
    if (!sceneId || !targetTokenId) return;
    const combat = game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c));
    const victim = combatantForTokenId(combat, targetTokenId); // #3495
    if (!victim) return;
    for (const { actor, slug, entry } of entriesEndedByAttack(combat, victim.id)) {
      await endSustainedOnTarget(combat, actor, slug, entry, victim.id);
    }
    const attacker = findCombatantForSpeaker(message.speaker, [combat])?.combatant ?? null; // #3154: no speaker.token for an unlinked rusalka
    // #3297: the general rule (any Fascinated, the victim's or an ally's) replaces the inline removal above; the sustained loop already ended its effects
    await endFascinatedOnHostile(combat, victim, attacker?.id ?? null, { alliesOf: (c) => combatantAllies(combat, c), removeFascinated: (actor) => actor.decreaseCondition?.("fascinated", { forceRemove: true }), endRecord: endOngoingRecord, entryByKey: await ongoingEntryLookup() });
    if (attacker) await handleOngoingAttack(combat, victim, attacker.id, { alliesOf: (c) => combatantAllies(combat, c) }); // #2381: Beckoning Call, Worm Trill; #2764: Spray Pollen
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: ending a compulsion on attack failed:`, err?.message);
  }
}
