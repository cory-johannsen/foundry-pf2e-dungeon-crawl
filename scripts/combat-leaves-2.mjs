/**
 * #2388: the third leaf layer of scripts/dungeon-combat.mjs (what depended only on combat-primitives.mjs and combat-leaves.mjs: nothing here refers to anything left in the
 * core). Moved verbatim, in source order; every export is re-exported by dungeon-combat.mjs, which also imports what it still uses.
 * This module never imports dungeon-combat.mjs. The module-level `let` bindings stay in the core: their writers are above layer 0.
 */
import { warnNoPromptableOwnerLive, warnPromptTimedOutLive } from "./reaction-prompt-diagnostics.mjs"; // #4214
import { battleFormGuardRefuses } from "./battle-form.mjs";
import { parseFeatRequirements, actorHasEffectSlug } from "./marked-target-requirements.mjs";
import { energyTypesTakenWithin } from "./damage-types-taken.mjs";
import { findCombatantForSpeaker, findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { fireActionFinished } from "./hazard-action-trigger.mjs"; // #3446
import { traceRecordAgentAction } from "./hazard-action-trigger.mjs"; // #3708
import { markFlew } from "./flyer-fall.mjs"; // #3256
import { applyArcaneShroudAftereffect } from "./arcane-shroud.mjs"; // #2240
import { forcesWriteValue, readForces, recordAttack } from "./force-hostility.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #3289
import { blockEscape } from "./escape-block.mjs"; // #2968
import { rollUnarmedEscape } from "./unarmed-escape.mjs"; // #2968
import { getRunState } from "./dungeon-runner.mjs";
import { takeAssessment } from "./strategic-assessment.mjs";
import { initAgentTurnState, maneuverHasAttackTrait, liveExtraActions, nextFailureRun, buildStrikeCandidates } from "./agent-candidates.mjs";
import { roundTurnReached } from "./aura-linked-save.mjs";
import { parseSaveAbility, npcAbilityExcludesTarget } from "./npc-ability-parse.mjs";
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431
import { actorIsDeafened, createCopiesOnEachSegment, createOnEachSegment, deleteOnEachSegment, deleteSegmentCopies, segmentLabel, segmentViewOf, segmentViews, snapshotSegmentCopies, troopHasCondition, troopTokens } from "./troop-segments.mjs"; // #2530, #3445
import { cellLabel, geometryLines } from "./area-geometry-note.mjs"; // #4190
import { groupTroopTokens, combatantCreationData } from "./troop-combatants.mjs"; // #3495
import { useUndyingMyth } from "./undying-myth.mjs";
import { initiativeActionItemFor, loadInitiativeActionsTable, useReadTheCards, useWarningHoot, HOOT_FLAG } from "./npc-initiative-actions.mjs";
import { getTriggerTable, matchTriggerEntry, takeDamageSource, damageSourceKeys, useNeverFall, presetChoices } from "./npc-trigger-abilities.mjs";
import { annotateStrikeRecords } from "./npc-own-event.mjs";
import { describeChooseOne } from "./npc-choose-one.mjs";
import { describeNearbyEntry } from "./npc-nearby-creature.mjs";
import { rollBreachType, breachEffectSource, mergeExtraRules, describeBreachTable, riderEffectFlag } from "./npc-spell-weapon-riders.mjs";
import { describeDrainOffer } from "./npc-drain-apply.mjs";
import { describeGrabSaveOffer } from "./npc-grab-save.mjs";
import { markEffectsToRemove } from "./npc-marked-target.mjs";
import { endMarksOnCritHit } from "./npc-check-marks.mjs"; // #3268
import { gateFactsFromItems, describeGate, roomTagsFromFlag, ownEffectLive, liveStacks } from "./npc-gated-self.mjs";
import { describeOption } from "./npc-cast-with-ability.mjs";
import { describeCheckEntry } from "./npc-check-abilities.mjs";
import { fireEntryFor, attunementMet, getFireTable } from "./npc-fire-abilities.mjs";
import { makeTerrainContext } from "./terrain.mjs";
import { findMagicalDarknessAreasAt } from "./magical-darkness.mjs";
import { buildCellCost } from "./terrain-modes.mjs";
import { sizeAtMost } from "./npc-trample.mjs";
import { recordedEffectsOn } from "./npc-counteract-targets.mjs";
import { hearsAndUnderstands } from "./hear-and-understand.mjs";
import { dyingTargetScore, soulReturnCandidates, readSoulMode, readSoulTimeoutS } from "./npc-dying-abilities.mjs";
import { loadTimedTable, escalatedModifier } from "./npc-timed-self-state.mjs";
import { restoreSuspended } from "./npc-suspended-effects.mjs";
import { corpsesNear, isConsumedBy } from "./corpses.mjs";
import { registerSubmergedHooks } from "./submerged-regions.mjs";
import { bindCurseCard } from "./curse.mjs";
import { isFrightenedLocked } from "./unveil-secret.mjs";
import { resolveImmunityContext, secondsWindow } from "./immunity-effect.mjs";
import { withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { createTimedEffectFromRules } from "./save-outcome-effects.mjs";
import { compulsionOf, compelledCandidates } from "./sustained-effects.mjs";
import { ongoingCompulsionOf } from "./npc-ongoing-effects.mjs"; // #2381
import { forcedStrikeOn, forcedStrikeCandidates } from "./forced-strike.mjs"; // #2835
import { appendWastedActions, TRACKER_ID } from "./action-tracker-log.mjs";
import { mountPartnerIds } from "./mount.mjs";
import { unitedPartnerIds, withWeAreOneToggle } from "./united-companions.mjs"; // #3985
import { formSharesSpaces, isRangedStrike } from "./form-state.mjs";
import { getAbilityMemory, clearAbilityMemory } from "./ability-memory.mjs";
import { buildEvent, appendEvent, getCreatureLog, setCreatureLog } from "./creature-events.mjs";
import { onCasterAction } from "./sound-mimicry.mjs"; // #3295: the caster's next action spends its Sound Mimicry record
import { actorMatchesNames } from "./npc-ally-area-table.mjs";
import { hasLineOfSight as sightLineClear } from "./pathfinding.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { createZone, removeZone } from "./prose-zones.mjs";
import { executeEntanglingRune, runeCardHtml, runeCardFlags } from "./trigger-rune.mjs";
import { isEmptyLoot, normalizeLoot } from "./encounter-loot.mjs";
import { currentGrabTargets, grabEntriesOf, releaseGrab, setGrabCarry } from "./dungeon-strike-riders.mjs";
import { maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";
import { describeAgentAction } from "./agent-action-display.mjs";
import { summarizeEffect, effectDurationLabel, effectRelevanceTier } from "./self-effect-summary.mjs";
import { toggleEntryForEffect } from "./marked-toggle-effects.mjs";
import { freshSpellTypes } from "./arcane-cascade-type.mjs"; // #3146
import { lastCastGateHolds } from "./cast-derived-choices.mjs"; // #3337
import { parryBonusFor } from "./parry-bonus.mjs"; // #3320
import { multiPickCtx } from "./multi-pick-choices.mjs"; // #3334
import { twoWeaponsOneLoaded, failedStrikeSetsUpFinish, holdsCombinationWeapon } from "./sequence-strike-fields.mjs"; // #3163
import { CHOICE_EFFECT_ALLOWLIST, CHOICE_ENTRIES_PER_FEAT_CAP, legalChoices, isUnsafeChoiceEffect, applyChoice, restrictChoices, choiceCombinations, applyWeaponPick } from "./feat-effect-choices.mjs";
import { parseTargetedFeat } from "./feat-action-shapes.mjs";
import { describeModification, readyRange, widenSpellRanges } from "./spellshape-state.mjs";
import { KINETIC_SLUGS, auraEffectSource, kineticState, markAuraChannelled } from "./kinetic-state.mjs";
import { REMOVED_FROM_PLAY_FLAG } from "./feat-action-sequences.mjs";
import { ANTAGONIZE_FEAT_SLUG, readAntagonizeMap, frightenedFloorFor } from "./antagonize.mjs";
import { reactionItemsFor, withinFeet, isAdjacentSquares, reactionGmNoteHtml, reactionDefById, reactionCandidateId } from "./npc-reactions.mjs";
import { counteractRank, rollCounteract, parseCounteractStats } from "./counteract.mjs";
import { isAdjacent, isLivingActor, subjectMatches, firstFailingSubjectClause, parseHealingFormula, lifesenseRangeFeet, sceneIsShadowPlane } from "./npc-reactions-death.mjs";
import { seedMapCarry, consumeMapCarry } from "./npc-opportune-dodge.mjs";
import { isHarmfulCondition } from "./npc-reactions-saves.mjs";
import { frequencySpendUpdate, isFrequencyAvailable, dailyUseRecordUpdate } from "./frequency-refill.mjs"; // #2289, #4034
import { reactionPromptHtml, playerReactionTimeoutMs } from "./player-reactions.mjs";
import { reawakenEligible } from "./npc-reactions-other-death.mjs";
import { stashHpBefore, noteCriticalDamage, clearCriticalHint, loadOstoviteTables, cachedOstoviteTables, messageTargets, CRITICAL_HINT_TTL_MS } from "./ostovite-chariot.mjs";
import { shouldClearReveal, clearGoDarkReveal } from "./go-dark-reveal.mjs";
import { ANCHORITE_FLAG } from "./npc-ambush.mjs";
import { pickUnarmedStrike, isUnarmedMeleeStrike } from "./flurry-of-blows-logic.mjs";
import { unableToChoose, chooseEnemyOutcomeByPolicy } from "./enemy-choice.mjs";
import { canTargetState, hostileAwareness, stateFor, afterAttack, DETECTION } from "./stealth-detection.mjs";
import { sameSpeaker, footprintCells, MODULE_ID, partyActorIds, isAgentEligible, gmNote, goDarkGM, goDarkInvisibleGone, REBUILD_ACTION, chariotRebuildAvailable, confirmChariotRebuild, postPublicChat, CANDIDATE_FAILURE_FLAG, escapeChatHtml, isDownedCharacter, combatantAllies, REACH_EPSILON, spellRangeSquares, actionItemSlug, matchMultiStrikeActionSlug, actorActionItems, damagerMessagesUsed, positionCentre, playerReactionRegistry, promptEffectText, enemyChoiceSnapshot, reactionDecisionNote, postSelfReactionChat, isGmLessCombat, tokenCenter, actorFeatSlugs, actorAlreadyHasEffectFrom, findActiveStanceEffectId, actorHasCondition, localizeKey, actorIsRaging, castSpellOf, actorTraitSet, ALLY_HEAL_CAP, npcMeleeReachFeet, auraCenterOf, DYING_TARGET_CAP, actorLevelOf, conditionValue, INFUSED_FLAG, INFUSED_BY_FLAG, strikeUsable, historyStateFields, isMeleeStrikeAction, isMeleeWeaponStrike, MELEE_REACH_SQUARES, tokenCell, sceneBounds, sceneWallBlockedEdges, cellOccupied, sameSideAs, findPreparedHeal, SAVE_OUTCOME_LABELS, SWALLOWS_FLAG, terrainKindsAround, ensureCarryTable, positionAt, markedToggleLabel, promptCurseCounteract, combatantById, whileConditionEnded, remainingTimeLabel, itemHasTrait, actorHasPanache, findFeatItem, timedEntryByKey, systemFlagScope, timedCombatOf, applyNpcSelfHeal, writeLargerTempHp, SOUL_DRAINED_FLAG, SOUL_RETURN_FEET, SOUL_RETURN_SECONDS, SOUL_RETURN_DONE_FLAG, postNpcSelfUsage, VOLCANIC_PURGE_KEY, escHtml, spendTargetedFeatUse, sustainTagMatches, extendSustainedMark, compulsionReported, whisperGmContent } from "./combat-primitives.mjs";
import { traceTimedHook } from "./timed-hook-trace.mjs"; // #3696
import { withFirstAttackToggle } from "./first-attack-toggle.mjs"; // #3352
import { ENERGY_WARD_TYPES, ENERGY_WARD_RESISTANCE, ENERGY_WARD_EFFECT_UUID, triggeringEnergyType, setEnergyWard, applyEnergyWardsWith } from "./triggering-damage-type.mjs"; // #3336
import { combatantsSee, reloadOneInteract, livePlayerReactionOwners, isAiSource, combatantTokens, ambushChatDeps, refreshDisplayCondition, isModuleCombat, maybeBreakStakePick, maybeRevealGoDark, goDarkFlag, REBUILD_SELECTOR, runChariotRebuild, readCandidateFailureThreshold, isBurrowedCombatant, combatantOpponents, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, minimumTierRangeSquares, getAbilityRecharge, setAbilityRecharge, getReactionUsed, markReactionUsed, rememberHpBeforeUpdate, closePromptCard, requestEnemyChoiceCard, applyDamageWithAllyResistanceInner, updatePendingReactionMap, currentStoredAgentTurnState, selfEffectFrequencyLabel, featGatingTraits, withKillFacts, hasAbilityImmunity, actorIsSilenced, soulSetting, clearInfusion, hazardousRegionAt, untriggeredTrapNamesAt, mistMarkerOf, freeFromMist, runeMarkerOf, freeFromRuneHold, targetedStrikeActionAllowed, elementalTransformationNow, targetedActionUsable, senseTraitAgainst, readyMeleeStrikeActions, seedRestrictedExtraActions, hasLineOfSight, reportMoveOverlap, deathHandledRounds, freeDeathCancelOffer, pendingBlastsOf, livingCoverTokens, areaOriginFor, readSwallows, carryPlanFor, moveElevationFor, forbiddenCellChecker, moverSpeedsOf, getTurnStrikeLog, applyBestiaryEffect, defaultMarkedToggleGmNote, curseGmDeps, makeSubmergedDeps, whisperAntagonize, getNpcAbilityTurnImmunity, mirrorImmunityFromCombat, removeTrackedCondition, npcAbilityConditionExpired, findManeuverWeapon, agentSelfEffectSource, timedStateOf, timedItemFor, cannotActNow, landAfterTimedFlight, restoreDrainedSoul, purgeEntryFor, announceSummon, removeMarksTargeting, targetEffectDuration, placeReturningToken, tagConditionSource, dismissDepsFor, appendAgentActionRecord, renderAgentTurnCard, agentDisplayName, decisionDetailFields } from "./combat-leaves.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { nearestSquares, segmentsInReach, segmentTokensOf, nearestSegmentToken } from "./troop-reach.mjs"; // #4435, #4450
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { placeToken } from "./scripted-move.mjs"; // #3820

/**
 * #1386: whether `reactor` (a combatant) may be offered a reaction by a
 * collector. An AI-controlled combatant always may (today's behavior). A
 * player-controlled party combatant only when the collector is on an
 * awaitable AI-origin path (`allowPlayers`), the trigger's source is an AI
 * action (`sourceIsAi`) and a connected non-GM owner can be prompted.
 * `allowPlayers` defaults to false: every synchronous hook path keeps it so.
 */
export function isReactionActor(reactor, { allowPlayers = false, sourceIsAi = true, ownersOf = livePlayerReactionOwners } = {}) {
  if (reactor?.getFlag?.(MODULE_ID, "agentControlled")) return true;
  if (!allowPlayers || !sourceIsAi) return false;
  if (ownersOf(reactor, { sourceIsAi }).length > 0) return true;
  warnNoPromptableOwnerLive(reactor); // #4214: no connected owner = no prompt and no reaction; tell the GM why, once per combat and actor
  return false;
}

/**
 * Every non-party combatant defaults to agent-controlled
 * (flags["pf2e-dungeon-crawl"].agentControlled) the instant it's added to a Combat — a GM can disable it
 * per-combatant via the Combat Tracker's own context menu (module.mjs's
 * get{Combat,Encounter}TrackerContextOptions hooks). Party combatants never get the flag,
 * matching the partyActorIds() split ITEM-8's own reopening already uses.
 */
export async function createCombat(scene, flagKey, flagValue, { forces = null, loot = null, participants = null } = {}) {
  // #3078: the chosen party subset (actor ids); null/empty = the whole party and no flag.
  const subset = Array.isArray(participants) && participants.length ? participants : null;
  const tokens = combatantTokens(scene, flagKey, flagValue, subset);
  if (!tokens.length) return null;
  const combat = await Combat.create({ scene: scene.id });
  await combat.setFlag(MODULE_ID, flagKey, flagValue);
  // #1083: multi-force encounters carry their forces table from the start.
  if (forces) await combat.setFlag(MODULE_ID, "forces", forces);
  // #1562: the GM-specified loot of this encounter (source docs + quantities), paid on a victory.
  if (loot && !isEmptyLoot(loot)) await combat.setFlag(MODULE_ID, "loot", normalizeLoot(loot));
  if (subset) await combat.setFlag(MODULE_ID, "participants", subset);
  const partyIds = partyActorIds();
  const aiControlledIds = new Set(
    getRunState(scene.id)?.aiControlledActorIds ?? [],
  );
  const combatants = await combat.createEmbeddedDocuments(
    "Combatant",
    // #3495: a troop is one token-less combatant (like pf2e's own); its flag lets pf2e's getters reach every segment.
    groupTroopTokens(tokens, scene.id).map((t) =>
      combatantCreationData(t, scene.id, { flags: isAgentEligible(t.actor?.id, partyIds, aiControlledIds) ? { [MODULE_ID]: { agentControlled: true } } : {} }),
    ),
  );
  await applyEnergyWardsAtStart(combatants); // #3336: a Facetbound Cascader begins combat with its ward on cold
  return { combat, combatants, partyIds };
}

/** #2051: Read the Cards (the harrowkin family): rolls 1d6 publicly and gives the rolled suit's effect for 1 minute
 * just before the harrowkin's initiative is rolled. Never throws. */
export async function useReadTheCardsAtInitiative(combat, combatant) {
  if (!Array.from(combatant?.actor?.items ?? []).some((i) => i?.name === "Read the Cards")) return { performed: false };
  await loadInitiativeActionsTable();
  const found = initiativeActionItemFor(combatant.actor, undefined, "readTheCards");
  if (!found) return { performed: false };
  return useReadTheCards(combatant, found.item, {
    ...ambushChatDeps(),
    combatId: combat?.id,
    rollD6: async (c) => {
      const roll = await new Roll("1d6").evaluate();
      await roll.toMessage?.({ flavor: `${c.name}: Read the Cards (1d6 for a suit)` });
      return roll.total;
    },
    createEffect: (c, item, rules, seconds, opts) => createTimedEffectFromRules(c, item, c, rules, seconds, opts),
  });
}

/** #2051: Warning Hoot (Stone-Breasted Owl, Aspect of Ruun): +1 circumstance to each ally's rolled initiative total once
 * the owl has rolled Perception (or Survival) initiative. Run from applyInitiativeReactions after the anchorite's +4,
 * which it never stacks with. Never throws. */
export async function warningHootAtInitiative(combat, owl) {
  if (!Array.from(owl?.actor?.items ?? []).some((i) => i?.name === "Warning Hoot")) return { hooted: false };
  await loadInitiativeActionsTable();
  const found = initiativeActionItemFor(owl.actor, undefined, "warningHoot");
  if (!found) return { hooted: false };
  const statisticOf = (c) => c.flags?.pf2e?.initiativeStatistic ?? c.actor?.system?.initiative?.statistic ?? null;
  return useWarningHoot(owl, found.item, {
    ...ambushChatDeps(),
    statistic: statisticOf,
    allies: (c) => combatantAllies(combat, c),
    anchoriteIds: () => combat.getFlag?.(MODULE_ID, ANCHORITE_FLAG) ?? [],
    hootedIds: () => combat.getFlag?.(MODULE_ID, HOOT_FLAG) ?? [],
    // The statistic is passed so Combat#setInitiative keeps it (it resets to the actor's default otherwise).
    setInitiative: (c, value) => combat.setInitiative(c.id, value, statisticOf(c) ?? undefined),
    recordHooted: (ids) => combat.setFlag(MODULE_ID, HOOT_FLAG, ids),
  });
}

/**
 * #616: what a hostile knows about the party under the stealth matrix, or
 * `null` when there is no matrix (nothing to do: today's behavior). Downed
 * and defeated opponents are ignored (they are not valid targets anyway).
 */
export function stealthAwarenessFor(combat, combatant) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  if (!matrix) return null;
  const ids = combatantOpponents(combat, combatant)
    .filter((c) => !isDownedCharacter(c))
    .map((c) => c.id);
  return hostileAwareness(matrix, combatant.id, ids);
}

/** #616: the attack reveal itself (see handleStealthBreakMessage). */
export async function revealSneakerAfterAttack(combat, sneaker, d) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  if (!matrix) return;
  const next = afterAttack(matrix, sneaker.id);
  if (JSON.stringify(next) === JSON.stringify(matrix)) return;
  await combat.setFlag(MODULE_ID, "detection", next);
  await refreshDisplayCondition(combat, sneaker, next, d);
  await d.chat("PF2EDC.Dungeon.Combat.StealthRevealedChat", { name: sneaker.name });
}

/**
 * #4145: the module combat an ACTOR hook (updateActor, createItem of a condition) should re-check, or null. It is scoped to the actor's own scene: a base actor sits
 * in the combats of several scenes (a creature the generator spawns on every scene, a party character), and the old actor-id-only lookup returned the first combat of
 * the world, so a change while one scene was generating could resolve (and delete) another scene's combat. Order: (1) a combat holding this very actor object (an
 * unlinked token's own synthetic actor), (2) the combat of the actor's token's scene, (3) the single module combat holding the actor id, (4) the active combat when it
 * holds the actor; otherwise null (named limit: an actor in several combats with none of these telling them apart resolves nothing here; the combatant-defeated hook
 * still resolves).
 */
export function findModuleCombatForActor(actor) {
  const actorId = typeof actor === "string" ? actor : actor?.id;
  if (!actorId) return null;
  const all = Array.from(game.combats?.contents ?? game.combats ?? []).filter((c) => isModuleCombat(c) && c.combatants.some((cb) => cb.actorId === actorId));
  if (!all.length) return null;
  const exact = typeof actor === "object" ? all.filter((c) => c.combatants.some((cb) => cb.actor === actor)) : [];
  if (exact.length === 1) return exact[0];
  const sceneId = typeof actor === "object" ? actor.token?.parent?.id ?? actor.token?.scene?.id ?? null : null;
  const onScene = sceneId ? all.filter((c) => c.scene?.id === sceneId) : [];
  if (onScene.length === 1) return onScene[0];
  if (all.length === 1) return all[0];
  const active = game.combat;
  return active && all.includes(active) ? active : null;
}

/** Hook target for `preUpdateActor` -- module.mjs registers this. Remembers
 * the HP before an update that touches it and warms the reviewed tables. */
export function handleOstoviteActorPreUpdate(actor, changes, options) {
  try {
    if (typeof changes?.system?.attributes?.hp?.value !== "number") return;
    rememberHpBeforeUpdate(actor);
    stashHpBefore(actor, changes, options);
    if (!cachedOstoviteTables()) void loadOstoviteTables();
  } catch (err) {
    console.warn(`${MODULE_ID} | #1156: preUpdateActor chariot stash failed:`, err?.message ?? err);
  }
}

/** createChatMessage hook target: a manual (non-module) attack roll that
 * critically fails with the pick breaks it too. Active GM only. `deps`:
 * `table`, `isActiveGM`, `resolveActor(message)`. */
export async function handleManualStakePickBreak(message, deps = {}) {
  try {
    const isGM = deps.isActiveGM ? deps.isActiveGM() : Boolean(game.users?.activeGM?.isSelf);
    if (!isGM) return { applied: false };
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll" || context.outcome !== "criticalFailure") return { applied: false };
    const actor = deps.resolveActor
      ? deps.resolveActor(message)
      : game.scenes?.get(message.speaker?.scene)?.tokens?.get(message.speaker?.token)?.actor ?? game.actors?.get(message.speaker?.actor);
    const item = message.item ?? actor?.items?.get?.(String(message.flags?.pf2e?.origin?.uuid ?? "").split(".").pop());
    return await maybeBreakStakePick(actor, item, context.outcome, deps.table ? { table: deps.table } : {});
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: manual stake pick break failed:`, err?.message ?? err);
    return { applied: false };
  }
}

// --- #1394: Go Dark's revealing attack makes the Invisible wisp Hidden ----------

/** createChatMessage hook target: a manual (non-module) attack roll with the
 * wisp's revealing attack reveals it too, any outcome. Active GM only. `deps`:
 * `table`, `isActiveGM`, `resolveActor(message)`, `token`, `grid`, `postChat`. */
export async function handleManualGoDarkReveal(message, deps = {}) {
  try {
    const isGM = deps.isActiveGM ? deps.isActiveGM() : Boolean(game.users?.activeGM?.isSelf);
    if (!isGM) return { applied: false };
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll") return { applied: false };
    const actor = deps.resolveActor
      ? deps.resolveActor(message)
      : game.scenes?.get(message.speaker?.scene)?.tokens?.get(message.speaker?.token)?.actor ?? game.actors?.get(message.speaker?.actor);
    const item = message.item ?? actor?.items?.get?.(String(message.flags?.pf2e?.origin?.uuid ?? "").split(".").pop()) ?? actor?.items?.find?.((i) => i.id === String(message.flags?.pf2e?.origin?.uuid ?? "").split(".").pop());
    const { isActiveGM: _gm, resolveActor: _ra, ...rest } = deps;
    return await maybeRevealGoDark(actor, item, rest);
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: manual Go Dark reveal failed:`, err?.message ?? err);
    return { applied: false };
  }
}

/** updateToken hook target: the revealed wisp moved to another grid cell or
 * elevation, so it is unseen again. Cells, not pixels. Active GM only; never
 * throws. `deps`: `isActiveGM`, `grid`. */
export async function handleGoDarkRevealTokenMoved(tokenDoc, changes, deps = {}) {
  try {
    if (!changes || !("x" in changes || "y" in changes || "elevation" in changes)) return false;
    if (!goDarkGM(deps)) return false;
    const actor = tokenDoc?.actor;
    const flag = goDarkFlag(actor);
    if (!flag) return false;
    if (flag.tokenId && tokenDoc.id !== flag.tokenId) return false;
    const grid = deps.grid ?? tokenDoc.parent?.grid?.size ?? tokenDoc.scene?.grid?.size ?? canvas?.grid?.size;
    const token = { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y, elevation: changes.elevation ?? tokenDoc.elevation };
    if (!shouldClearReveal({ flag, token, grid })) return false;
    return await clearGoDarkReveal({ actor });
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: clearing the Go Dark reveal on a move failed:`, err?.message ?? err);
    return false;
  }
}

/** deleteItem hook target: a real invisible condition item ended (a spell, the
 * GM). Clears the reveal when no Invisible is left. Active GM only; never
 * throws. */
export async function handleGoDarkRevealInvisibleEnded(item, deps = {}) {
  try {
    if (item?.type !== "condition" || (item.slug ?? item.system?.slug) !== "invisible") return false;
    if (!goDarkGM(deps)) return false;
    const actor = item.parent;
    if (!goDarkFlag(actor) || troopHasCondition(actor, "invisible")) return false;
    return await clearGoDarkReveal({ actor });
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: clearing the Go Dark reveal on Invisible ending failed:`, err?.message ?? err);
    return false;
  }
}

/** updateItem hook target: Go Dark's Invisible is in-memory only (no item to
 * delete), so turning Go Dark off, or switching it to Hidden, arrives as an
 * update to the Go Dark item's rules. Clears the reveal once the wisp is no
 * longer Invisible. Active GM only; never throws. */
export async function handleGoDarkRevealGoDarkToggled(item, changes, deps = {}) {
  try {
    if (item?.type !== "action" || item.name !== "Go Dark") return false;
    if (changes?.system?.rules === undefined && changes?.["system.rules"] === undefined) return false;
    if (!goDarkGM(deps)) return false;
    const actor = item.parent;
    if (!goDarkFlag(actor) || !goDarkInvisibleGone(actor)) return false;
    return await clearGoDarkReveal({ actor });
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: clearing the Go Dark reveal on a toggle failed:`, err?.message ?? err);
    return false;
  }
}

/** `renderTokenHUD` handler: adds the GM-only "Rebuild bone chariot" button.
 * `overrides` (tables, warm, run) are test seams. */
export function handleChariotRebuildHud(app, element, overrides = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(REBUILD_SELECTOR)?.remove();
    const actor = app?.object?.document?.actor ?? null;
    if (!actor) return;
    const tables = "tables" in overrides ? overrides.tables : cachedOstoviteTables();
    if (!tables) {
      (overrides.warm ?? loadOstoviteTables)();
      return;
    }
    if (!chariotRebuildAvailable({ actor, isGM: Boolean(game.user?.isGM), table: tables.table })) return;
    const label = game.i18n.localize("PF2EDC.Ostovite.RebuildButton");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = REBUILD_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.innerHTML = '<i class="fa-solid fa-hammer"></i>';
    const token = app.object?.document ?? null;
    const run =
      overrides.run ??
      (() =>
        runChariotRebuild({
          actor,
          token,
          confirm: confirmChariotRebuild,
          advanceClock: (seconds) => game.time.advance(seconds),
          deps: {
            table: tables.table,
            postChat: postPublicChat,
            whisperGM: (html) => ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }),
            notifyWarn: (msg) => ui.notifications?.warn(msg),
          },
        }));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void run();
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #1247: rebuild-chariot HUD button failed:`, err?.message ?? err);
  }
}

/** The module combat, combatant and token an actor is fighting in (token
 * falls back to the actor's own active token). */
export function locateChariotCombat(actor) {
  const combat = (game.combats?.contents ?? []).find(
    (c) => isModuleCombat(c) && c.combatants.some((cb) => cb.actorId === actor.id),
  );
  const combatant = combat?.combatants.find((cb) => cb.actorId === actor.id) ?? null;
  const token = combatant?.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
  return { combat: combat ?? null, token };
}

export async function noteCandidateFailureRun(combat, stage, deps = {}) {
  try {
    const isActiveGm = deps.isActiveGm ?? (() => game.users?.activeGM?.isSelf === true);
    if (!isActiveGm()) return;
    const threshold = (deps.getThreshold ?? readCandidateFailureThreshold)();
    const prev = combat.getFlag(MODULE_ID, CANDIDATE_FAILURE_FLAG);
    const { state, whisper } = nextFailureRun(prev, stage, threshold);
    const before = { run: Number.isFinite(prev?.run) ? prev.run : 0, notified: prev?.notified === true };
    if (before.run !== state.run || before.notified !== state.notified) {
      await combat.setFlag(MODULE_ID, CANDIDATE_FAILURE_FLAG, state);
    }
    if (!whisper) return;
    const createMessage = deps.createMessage ?? ((data) => ChatMessage.create(data));
    await createMessage({
      content: game.i18n.format("PF2EDC.Dungeon.Combat.CandidateFailureWhisper", {
        count: escapeChatHtml(state.run),
        // "status: reason", or just the status when there is no reason.
        detail: escapeChatHtml(stage?.reason ? `${stage.status}: ${stage.reason}` : stage?.status),
      }),
      whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    });
  } catch (err) {
    console.error("agent-service: candidate failure whisper failed:", err?.message);
  }
}

/** #551: whether `action` can reach `target` from `combatant`'s current
 * footprint-aware position. */
export function strikeInReach(combatant, target, action, gridSize, gridDistanceFt) {
  const distance = nearestSquares(combatant, target, gridSize, chebyshevSquares); // #4435: a troop reaches from its nearest segment on each end
  const reach = actionReachSquares(action, gridDistanceFt);
  return { inReach: distance <= reach + REACH_EPSILON, distance, reach };
}

/** #1856: whether a cast candidate carrying a Reach Spell (extendRange) record has its
 * target beyond the extended range now (a stale pick: the target moved since the
 * candidates were built). False for every cast without such a record. */
export function reachCastOutOfRange(combat, combatant, target, candidate) {
  const mod = candidate.spellshape?.modification;
  if (mod?.kind !== "extendRange") return false;
  const spell = combatant.actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId)?.spells?.contents?.find((sp) => sp.id === candidate.spellId);
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const range = readyRange(spell?.system?.range?.value, gridDistanceFt, mod);
  if (!range) return true;
  const [widened] = widenSpellRanges([range], mod, gridDistanceFt);
  return nearestSquares(combatant, target, combat.scene?.grid?.size ?? 100, chebyshevSquares) > widened.rangeSquares; // #4441
}

/** The range (in squares) of a #132-scoped heal spell — reuses #122's
 * `minimumTierRangeSquares` for a variable-cost spell like Heal (whose
 * range is "varies", touch-only at the minimum tier), or plain
 * `spellRangeSquares` for a fixed-cost one. */
export function healSpellRangeSquares(spell, gridDistanceFt) {
  const timeValue = spell.system?.time?.value ?? "";
  if (/^[123]\s+to\s+[123]$/.test(timeValue)) {
    return minimumTierRangeSquares(spell, gridDistanceFt);
  }
  return spellRangeSquares(spell, gridDistanceFt);
}

/** False only while `itemSlug` is still on cooldown for `combatantId`. */
export function isAbilityRecharged(combat, combatantId, itemSlug) {
  const recharge = getAbilityRecharge(combat, combatantId, itemSlug);
  if (!recharge) return true;
  return combat.round >= recharge.availableAtRound;
}

/**
 * #202/#931: the ready melee Strike `reactor` would make against a creature
 * standing at `position` (a token or a token-shaped `{x, y, width,
 * height}`), or null -- the first ready melee Strike whose reach covers that
 * position, restricted to the named attack when `restriction` is given
 * (an "(Jaws Only)" item suffix, or a registry reaction's own limb such as
 * Twisting Tail's tail). A ranged action's range increment never counts
 * (#21: these are melee Strikes).
 * #1344: `namedStrike` (a derived proximity reaction whose own text names the
 * Strike, e.g. Telekinetic Defense's "makes a telekinetic object Strike") also
 * accepts that named Strike when it is ranged (the Poltergeist's is a melee
 * item with `range.increment 60`, so `isRanged` is true); the range increment
 * still has to cover the position. Needs a `restriction`; no other caller sets it.
 */
export function strikeReactionAt(reactor, restriction, position, gridSize, gridDistanceFt, { namedStrike = false } = {}) {
  const readyActions = (reactor.actor?.system?.actions ?? [])
    .filter((a) => strikeUsable(a) && (!a.item?.isRanged || (namedStrike && !!restriction)))
    .map((a) => ({
      slug: a.item?.slug ?? a.slug ?? a.label,
      label: a.label,
      reachSquares: actionReachSquares(a, gridDistanceFt),
    }));
  const distanceSquares = chebyshevSquares(reactor.token, position, gridSize);
  const inReachActions = readyActions.filter((a) => distanceSquares <= a.reachSquares);
  if (!inReachActions.length) return null;
  return restriction
    ? matchMultiStrikeActionSlug(restriction, inReachActions)
    : inReachActions[0];
}

/**
 * #1422: Slink-shaped (`kind: "escapeMove"`) options for `subject`'s end of
 * turn / Stride end: an agent-controlled, not-defeated, not-burrowed opponent
 * of `subject` with its reaction unused that observed the subject, has line of
 * sight, and is adjacent (Chebyshev <= 1 square, so the viper's own space
 * counts). RAW (Monster Core viper): "A creature ends its movement adjacent to
 * the viper or within the viper's space." Same gates as
 * `collectProximityReactionOptions`; `event = { trigger, skipReactorIds? }`.
 * `ctx` is `{ item, subject }`. Never throws.
 */
export function collectEscapeMoveOptions(combat, subject, event, gridSize, gridDistanceFt) {
  const options = [];
  try {
    if (event?.trigger !== "proximityEndTurn") return options;
    void gridDistanceFt;
    const matrix = combat.getFlag?.(MODULE_ID, "detection");
    const skip = event.skipReactorIds ?? null;
    for (const reactor of combatantOpponents(combat, subject)) {
      if (reactor.id === subject.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
      if (skip?.has(reactor.id) || isBurrowedCombatant(reactor)) continue;
      if (isDownedCharacter(reactor)) continue;
      if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
      if (!canTargetState(stateFor(matrix, subject.id, reactor.id))) continue;
      const found = reactionItemsFor(reactor.actor).find(({ def }) => def.kind === "escapeMove" && def.triggers.includes(event.trigger));
      if (!found) continue;
      if (!isAdjacentSquares(nearestSquares(reactor, subject, gridSize, chebyshevSquares))) continue; // #4441
      if (!combatantsSee(combat, reactor, subject)) continue;
      options.push({ reactor, def: found.def, ctx: { item: found.item, subject } });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Slink option collection failed:`, err?.message ?? err);
    return [];
  }
  return options;
}

/**
 * #1422: whether HP lost by `target` came from a hostile source. A known
 * `source` combatant counts when it is an opponent of `target`. When the
 * source is unknown (system-applied damage, and the module's damage seam,
 * which is not told the attacker) the creature whose turn it is stands in:
 * hostile only when that creature is an opponent of `target` (so persistent
 * damage on its own turn, an ally's turn or no active turn is not hostile).
 */
export function damageSourceIsHostile(combat, target, source) {
  const who = source ?? combat.combatant ?? null;
  if (!who || who.id === target.id) return false;
  return combatantOpponents(combat, target).some((c) => c.id === who.id);
}

/** The module combat and combatant `actor` is fighting as (null when none). */
export function locateCombatantForActor(actor) {
  for (const combat of game.combats?.contents ?? []) {
    if (!isModuleCombat(combat)) continue;
    const combatant = combat.combatants.find((cb) => cb.actor === actor || (cb.actor?.uuid && cb.actor.uuid === actor?.uuid));
    if (combatant) return { combat, combatant };
  }
  return null;
}

/**
 * #1402: the creature that dealt the damage `target` just took: the newest
 * unconsumed chat message (within the hint window) aimed at the target's actor
 * names it in `speaker.token`. Every unconsumed message from that same speaker
 * aimed at the target is consumed with it (an attack roll and its damage roll
 * are one hit), so a later drop never reuses it. Only an opponent of `target`
 * counts; null when unreadable. Never throws.
 *
 * Named limit (#3154): a speaker with no token pairs by actor id, so two tokens
 * of one actor hitting the same target with the same weapon within one window
 * could be paired; the final combatant lookup still returns no match then.
 */
export function takeDamagerOf(combat, target, { now = Date.now(), messages = null } = {}) {
  try {
    const tokenIds = Array.from(target.actor?.getActiveTokens?.(false, true) ?? []).map((t) => t?.id).filter(Boolean);
    if (target.tokenId) tokenIds.push(target.tokenId);
    const list = Array.from(messages ?? game.messages?.contents ?? []);
    const fresh = (m) => {
      if (!m || (m.id && damagerMessagesUsed.has(m.id))) return false;
      const stamp = Number(m.timestamp);
      if (Number.isFinite(stamp) && now - stamp > CRITICAL_HINT_TTL_MS) return false;
      return !!(m.speaker?.token || m.speaker?.actor) && messageTargets(m, target.actor?.id, tokenIds); // #3154: an unlinked damager has no speaker.token
    };
    let found = null;
    for (let i = list.length - 1; i >= 0 && !found; i -= 1) if (fresh(list[i])) found = list[i];
    if (!found) return null;
    for (const m of list) {
      if (m?.id && sameSpeaker(m.speaker, found.speaker) && fresh(m)) {
        damagerMessagesUsed.add(m.id);
        if (damagerMessagesUsed.size > 200) damagerMessagesUsed.delete(damagerMessagesUsed.values().next().value);
      }
    }
    const who = findCombatantForSpeaker(found.speaker, [combat])?.combatant ?? null;
    if (!who || who.id === target.id || who.isDefeated || !who.token) return null;
    return combatantOpponents(combat, target).some((c) => c.id === who.id) ? who : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: reading the damage source failed:`, err?.message ?? err);
    return null;
  }
}

/**
 * #1422: Overwhelming Light options for `subject` itself (RAW: the reactor
 * "enters an area of magical darkness or begins its turn in an area of magical
 * darkness" -- only its own movement and turn count). `event = { trigger:
 * "enteredOrBeganInDarkness", path? }`. Without `path` (the begin-turn case)
 * the area at the subject's own square counts. With `path` (the positions of a
 * move, origin first) a darkness area counts when some later position is
 * inside it and the previous one was not, so it was entered, passing through
 * included; staying inside one area is not entering it. A recognized area
 * with no resolvable caster DC is not offered (nothing to roll against).
 * Gates: agent-controlled, not defeated/downed/burrowed, reaction unused.
 * Returns `[{ reactor, def, ctx: { item, darkness } }]`; never throws.
 */
export function collectDarknessCounteractOptions(combat, subject, event) {
  try {
    if (event?.trigger !== "enteredOrBeganInDarkness") return [];
    if (!subject || subject.isDefeated || !subject.actor || !subject.token) return [];
    if (isBurrowedCombatant(subject) || isDownedCharacter(subject)) return [];
    if (!subject.getFlag?.(MODULE_ID, "agentControlled")) return [];
    if (getReactionUsed(combat, subject.id, combat.round)) return [];
    const found = reactionItemsFor(subject.actor).find(
      ({ def }) => def.kind === "counteractEffect" && def.triggers.includes(event.trigger),
    );
    if (!found) return [];
    const scene = combat.scene;
    const gridSize = scene?.grid?.size ?? 100;
    const elevation = subject.token.elevation ?? 0;
    const areasAt = (pos) => findMagicalDarknessAreasAt(scene, positionCentre(pos, gridSize, elevation));
    let darkness = null;
    if (Array.isArray(event.path) && event.path.length) {
      let previous = new Set(areasAt(event.path[0]).map((a) => a.id));
      for (const pos of event.path.slice(1)) {
        const here = areasAt(pos);
        const entered = here.filter((a) => !previous.has(a.id) && a.dc != null);
        if (entered.length) {
          darkness = entered[0];
          break;
        }
        previous = new Set(here.map((a) => a.id));
      }
    } else {
      const here = areasAt(subject.token);
      darkness = here.find((a) => a.dc != null) ?? null;
    }
    if (!darkness) return [];
    const { name, rank, dc, remove } = darkness;
    return [{ reactor: subject, def: found.def, ctx: { item: found.item, darkness: { name, rank, dc, remove } } }];
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Overwhelming Light option collection failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #1888: whether a walk entered a reactor's aura: the start cell is beyond `radiusFeet` of the
 * reactor and some step cell is within it (footprint-aware RAW distance, `pf2eDistanceFeet`). A
 * walk that passes through the aura and ends outside still entered it; one that starts inside, or
 * never comes within, did not. `startPoint` and `steps` are `{ gx, gy }` grid cells, exactly what
 * the Stride-end seams hold (`plan.start`, `plan.waypoint.steps`). Pure.
 */
export function enteredAura({ reactorToken, moverToken, startPoint, steps, radiusFeet, gridSize, gridDistanceFt = 5 }) {
  if (!reactorToken || !startPoint || !steps?.length || !Number.isFinite(radiusFeet)) return false;
  const within = (cell) => pf2eDistanceFeet(reactorToken, positionAt(cell, moverToken, gridSize), gridSize, gridDistanceFt) <= radiusFeet;
  if (within(startPoint)) return false;
  return steps.some(within);
}

/**
 * #1386: asks a player to Use or Decline a reaction an AI action triggered.
 * Opens a registry prompt (timeout from the world setting), posts ONE card
 * whispered to the owners and every GM, awaits the answer, then edits the
 * card to its final state. Resolves the `{ choiceId, source }` that
 * `decideReaction` consumes. Never throws: a card failure is a decline.
 */
export async function requestPlayerReactionDecision(combat, reactor, owners, { candidates = [], trigger = null, mover = null, options = [] } = {}) {
  let prompt = null;
  let card = null;
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const t = (key, data) => game.i18n.format(`PF2EDC.Dungeon.Combat.${key}`, data);
  try {
    let raw;
    try {
      raw = game.settings.get(MODULE_ID, "playerReactionTimeoutSeconds");
    } catch {
      raw = null;
    }
    const timeoutMs = playerReactionTimeoutMs(raw);
    const byId = new Map(options.map((o) => [reactionCandidateId(o.def.id, reactor.id, o.optionKey ?? null), o])); // #1701
    const optionIds = candidates.map((c) => c.id).filter((id) => id !== "decline");
    const ownerIds = owners.map((u) => u.id);
    prompt = playerReactionRegistry.open({ combatId: combat.id, reactorId: reactor.id, ownerIds, optionIds, labels: Object.fromEntries(optionIds.map((id) => [id, byId.get(id)?.def.label ?? id])), timeoutMs }); // #4380: labels, so a scratch answer can name an option
    const html = reactionPromptHtml({
      reactorName: reactor.name,
      triggerText: trigger,
      options: optionIds.map((id) => {
        const o = byId.get(id);
        return { id, label: o?.def.label ?? id, effect: o ? promptEffectText(o) : "" };
      }),
      deadline: prompt.deadline, // #4376
      esc,
      format: () => t("ReactionPromptCard", { name: reactor.name, mover: mover?.name ?? "the attacker", trigger }),
      labels: {
        use: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptUse"),
        decline: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptDecline"),
        countdown: game.i18n.localize("PF2EDC.Countdown.Label"),
        zero: game.i18n.localize("PF2EDC.Countdown.ZeroReaction"),
      },
    });
    const whisper = [
      ...new Set([...ownerIds, ...ChatMessage.getWhisperRecipients("GM").map((u) => u.id)]),
    ];
    card = await ChatMessage.create({
      content: html,
      whisper,
      flags: {
        [MODULE_ID]: {
          reactionPrompt: { combatId: combat.id, promptId: prompt.promptId, reactorId: reactor.id, ownerIds },
        },
      },
    });
    const result = await prompt.promise;
    await closePromptCard(card, combat, prompt.promptId, reactor, ownerIds, result, byId, t);
    if (result.source === "timeout") warnPromptTimedOutLive({ reactor, ownerNames: owners.map((u) => u.name ?? u.id), seconds: Math.round(timeoutMs / 1000) }); // #4214: a silent decline is now visible to the GM
    return { choiceId: result.choiceId, source: result.source };
  } catch (err) {
    console.error(`${MODULE_ID} | #1386: player reaction prompt failed:`, err?.message ?? err);
    if (prompt) playerReactionRegistry.cancel(prompt.promptId, "error");
    return { choiceId: null, source: "declined" };
  }
}

/**
 * #1030: the damaging enemy's choice for Glimpse of Redemption (Repent /
 * Refuse) or Iron Command (Kneel / Refuse). A creature that cannot choose
 * (mindless, unconscious, paralyzed, dead) and every AI-controlled enemy get
 * the deterministic policy (`enemy-choice.mjs`); a human-controlled enemy
 * with a live owner gets a whispered two-button card, answered by a click or
 * -- on timeout, decline, cancel, no owner, GM-less mode, or any failure -- by
 * the same policy. Posts one public result line ("<enemy> repents", with
 * "(auto)" when the policy chose). Never throws.
 *
 * `inputs` are the policy inputs (`forfeitedDamage`, `level`, `mentalImmune`,
 * `mentalResistant`); `deps` overrides `owners`, `gmLess`, `request`, `chat`
 * for tests.
 */
export async function chooseEnemyOutcome({ combat, reaction, reactor, enemy, ally = null, options, inputs = {} }, deps = {}) {
  void ally;
  const unable = unableToChoose(enemyChoiceSnapshot(enemy));
  const byPolicy = () => chooseEnemyOutcomeByPolicy({ reaction, ...inputs, unable });
  let result;
  try {
    if (unable || isAiSource(enemy)) {
      result = byPolicy();
    } else {
      // The champion's reaction is an AI action, so the enemy PC is prompted
      // as an AI-origin trigger target (`sourceIsAi: true`).
      const owners = (deps.owners ?? livePlayerReactionOwners)(enemy, { sourceIsAi: true });
      const gmLess = deps.gmLess ?? isGmLessCombat(combat);
      if (!owners.length || gmLess) {
        result = byPolicy();
      } else {
        const answer = await (deps.request ?? requestEnemyChoiceCard)({ combat, reaction, reactor, enemy, options, owners });
        result = options.some((o) => o.id === answer?.choiceId) ? { choice: answer.choiceId, source: "player" } : byPolicy();
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: enemy choice failed, using the policy:`, err?.message ?? err);
    result = byPolicy();
  }
  try {
    const t = (key, data) => game.i18n.format(`PF2EDC.Dungeon.Combat.${key}`, data);
    const verbKey = { repent: "EnemyChoiceRepents", refuse: "EnemyChoiceRefuses", kneel: "EnemyChoiceKneels" }[result.choice];
    const verb = verbKey ? game.i18n.localize(`PF2EDC.Dungeon.Combat.${verbKey}`) : result.choice;
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    const content = `<p>${esc(t("EnemyChoiceResult", { enemy: enemy?.name ?? "The enemy", verb, auto: result.source === "policy" ? " (auto)" : "" }))}</p>`;
    await (deps.chat ?? ((data) => ChatMessage.create(data)))({ content });
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: enemy choice result line failed:`, err?.message ?? err);
  }
  return result;
}

/**
 * #1027: Overwhelming Light -- "attempts to counteract the magical darkness
 * (counteract rank 7, counteract modifier +23)" through the RAW counteract
 * helper (#1021). The reactor's own rank and modifier are read from its item
 * text (`parseCounteractStats`), falling back to the registry row's reviewed
 * numbers. `darknessEffect` is `{ name?, rank | level, dc }` -- the darkness
 * spell's counteract rank (or half its level, rounded up) and the DC to beat
 * (the caster's spell DC); the caller that recognizes magical darkness owns
 * both. Without a DC nothing is rolled or spent. `remove` (optional) deletes
 * the darkness effect/template on success; a failing removal is reported to
 * the GM, never thrown. Returns the roll plus `{ counteracted, removed }`.
 */
export async function executeOverwhelmingLight(combat, reactor, darknessEffect, { rng, item = null, remove = null } = {}) {
  try {
    const def = reactionDefById("overwhelming-light");
    const dc = Number(darknessEffect?.dc);
    if (!Number.isFinite(dc)) return { counteracted: false, reason: "no-dc" };
    const stats = parseCounteractStats(item?.system?.description?.value);
    const rank = stats.rank ?? def.counteract.rank;
    const modifier = stats.modifier ?? def.counteract.modifier;
    const targetRank = counteractRank(darknessEffect);
    await markReactionUsed(combat, reactor.id, combat.round);
    const roll = rollCounteract({ modifier, dc, counteractorRank: rank, targetRank, rng });
    let removed = false;
    let removalNote = "";
    if (roll.counteracted && typeof remove === "function") {
      try {
        await remove();
        removed = true;
      } catch (err) {
        removalNote = " The darkness effect could not be removed automatically: remove it by hand.";
        console.error(`${MODULE_ID} | #1027: removing the counteracted darkness failed:`, err?.message ?? err);
      }
    }
    const darkness = darknessEffect?.name ? `the ${darknessEffect.name}` : "the magical darkness";
    const detail = `Counteract rank ${rank}: ${roll.total} vs DC ${dc} (${roll.degree}) against rank ${targetRank}.${removalNote}`;
    await postSelfReactionChat(
      reactor,
      def,
      roll.counteracted ? `dispels ${darkness} with overwhelming light!` : `fails to overcome ${darkness}.`,
      detail,
    );
    return { ...roll, removed };
  } catch (err) {
    console.error(`${MODULE_ID} | #1027: ${reactor?.name}'s Overwhelming Light failed:`, err?.message ?? err);
    return { counteracted: false, reason: "error" };
  }
}

/** #931: executes Shield Block -- records the reaction and announces it;
 * the caller passes `shieldBlockRequest: true` to its single `applyDamage`
 * (never a second damage application), and the system applies Hardness and
 * the shield's own damage. */
export async function executeShieldBlock(combat, chosen, attacker, decision) {
  const { reactor, def, ctx } = chosen;
  if (def.kind === "resistTriggeringType") return executeEnergyWardReaction(combat, chosen, attacker, decision); // #3336: every damageIncoming call site dispatches here
  await markReactionUsed(combat, reactor.id, combat.round, "reactionShieldBlock"); // #2236
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
    name: esc(reactor.name),
    reaction: esc(def.label),
    target: esc(attacker?.name ?? "the attacker"),
  });
  const numbers = `${ctx.incomingDamage} damage vs ${ctx.shieldName} Hardness ${ctx.shieldHardness}.`;
  await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, numbers)) });
  return { shieldBlock: true };
}

/** #3336: the effect source for one ward and the live glue `setEnergyWard` needs (the pack read is `applyBestiaryEffect`'s). */
const energyWardDeps = () => ({
  effectsOf: (actor) => Array.from(actor?.itemTypes?.effect ?? []),
  createEffect: (combatant, item, type) => applyBestiaryEffect(combatant, item, combatant, ENERGY_WARD_EFFECT_UUID, { selection: type, flags: { [MODULE_ID]: { agentSelfEffect: true, energyWard: type } } }),
  deleteEffects: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
});

/**
 * #3336: Energy Ward (the Facetbound Cascader): resistance 15 to the triggering damage, created BEFORE the hit is applied so the very hit is
 * resisted (the Shield Block ordering). The type is the one on the incoming roll (`triggeringEnergyType`); an earlier ward is replaced. Spent
 * reaction, announced, never throws; a creation that fails leaves the hit unresisted (`energyWard: null`). Returns `{ energyWard: type | null }`;
 * no `shieldBlock`, so the caller applies the damage as for any other hit.
 */
export async function executeEnergyWardReaction(combat, chosen, attacker, decision) {
  const { reactor, def, ctx } = chosen;
  const type = triggeringEnergyType(ctx.damageTypes, def.allowed ?? ENERGY_WARD_TYPES, ctx.damageAmounts);
  if (!type) return { energyWard: null };
  await markReactionUsed(combat, reactor.id, combat.round);
  let created = false;
  try {
    created = await setEnergyWard(reactor, ctx.item, type, energyWardDeps());
  } catch (err) {
    console.error(`${MODULE_ID} | #3336: ${reactor?.name}'s Energy Ward failed:`, err?.message ?? err);
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", { name: esc(reactor.name), reaction: esc(def.label), target: esc(attacker?.name ?? "the attacker") });
  const numbers = created ? `Resistance ${def.resistance ?? ENERGY_WARD_RESISTANCE} to ${type} (the triggering damage).` : `The ward to ${type} could not be applied.`;
  await ChatMessage.create({ content: content + reactionGmNoteHtml(reactionDecisionNote(decision, numbers)) });
  return { energyWard: created ? type : null };
}

/** #3336: combat start, called from `createCombat`: each Cascader begins with its ward set to cold. Never throws. */
export const applyEnergyWardsAtStart = (combatants) => applyEnergyWardsWith(combatants, energyWardDeps());

/**
 * #962: `actor.applyDamage(args)` with the ally-protection resistance (all
 * damage, against THIS damage only) in force: a temporary PF2e effect carries
 * a Resistance rule element for the one call and is removed afterwards, so the
 * ally's own weaknesses/resistances combine per RAW and persistent damage
 * still attaches. #4159: `reduction` is a fixed total (Defend Our Union), split into typed shares. With neither it is a plain applyDamage. If the effect
 * cannot be created the damage is applied unreduced (never lost).
 */
export async function applyDamageWithAllyResistance(actor, args, resistance, reduction = 0) {
  // #1156: a critical hit is not visible in the HP update itself; note it for
  // the chariot detector for the duration of this one damage call.
  if (args?.outcome === "criticalSuccess" && actor?.id) {
    noteCriticalDamage(actor.id, { round: game.combat?.round ?? null, turn: game.combat?.turn ?? null });
    try {
      return await applyDamageWithAllyResistanceInner(actor, args, resistance, reduction);
    } finally {
      clearCriticalHint(actor.id);
    }
  }
  return applyDamageWithAllyResistanceInner(actor, args, resistance, reduction);
}

/**
 * #931: the one-click GM-confirm card for a defensive reaction against a
 * player's Strike at a table with a human GM (never in GM-less mode, see
 * `defensiveReactionMode`). Records what the click needs (ids and the
 * trigger's numbers -- never live documents) under
 * `flags.pf2e-dungeon-crawl.pendingReactions` on the combat; the damage of
 * that Strike waits for the answer. Returns `{ confirmPending: true }`.
 */
export async function postReactionConfirmCard(combat, chosen, attacker, decision, { attackMessageId = null, damageMessageId = null } = {}) {
  const { reactor, def, ctx } = chosen;
  if (def.kind === "resistTriggeringType") return executeEnergyWardReaction(combat, chosen, attacker, decision); // #3336: a defensive buff the module owns, never held for a GM card
  const confirmId = foundry.utils.randomID();
  await updatePendingReactionMap(combat, confirmId, {
    kind: def.kind,
    defId: def.id,
    reactorId: reactor.id,
    attackerId: attacker?.id ?? null,
    attackMessageId,
    damageMessageId,
    round: combat.round,
    status: "pending",
    ctx: {
      rollTotal: ctx.rollTotal ?? null,
      dcValue: ctx.dcValue ?? null,
      natural: ctx.natural ?? null,
      outcome: ctx.outcome ?? null,
      incomingDamage: ctx.incomingDamage ?? null,
      shieldHardness: ctx.shieldHardness ?? null,
      shieldName: ctx.shieldName ?? null,
    },
  });
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const effect =
    def.kind === "acBonus"
      ? `+${def.acBonus} circumstance bonus to AC turns the hit (${ctx.rollTotal} vs AC ${ctx.dcValue}) into a miss. Its damage waits for your answer.`
      : `block ${ctx.incomingDamage} damage with ${ctx.shieldName} (Hardness ${ctx.shieldHardness}). The damage waits for your answer.`;
  const content =
    game.i18n.format("PF2EDC.Dungeon.Combat.ReactionConfirmCard", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      attacker: esc(attacker?.name ?? "the attacker"),
      effect: esc(effect),
    }) +
    `<div class="pf2edc-reaction-confirm">` +
    `<button type="button" data-pf2edc-reaction="accept">${esc(game.i18n.format("PF2EDC.Dungeon.Combat.ReactionConfirmUse", { reaction: def.label }))}</button>` +
    `<button type="button" data-pf2edc-reaction="decline">${esc(game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionConfirmDecline"))}</button>` +
    `</div>` +
    reactionGmNoteHtml(reactionDecisionNote(decision));
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    flags: { [MODULE_ID]: { reactionConfirm: { combatId: combat.id, confirmId } } },
  });
  return { confirmPending: true, confirmId };
}

export async function handleAttackForRetaliationInner(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" && context?.type !== "damage-roll") return;
  const targetTokenId = context.target?.token?.split(".").pop();
  if (!targetTokenId) return;
  const foundAttacker = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: an unlinked attacker has no speaker.token
  const combat = foundAttacker?.combat;
  if (!combat || !readForces(combat)) return;
  const attacker = foundAttacker.combatant;
  const victim = combatantForTokenId(combat, targetTokenId); // #3495
  if (!attacker || !victim) return;
  await recordAttack(combat, attacker, victim);
}

/** The still-pending soul-ability record this turn is held on, or null. */
export function readPendingSoul(combat, combatantId) {
  try {
    const confirmId = currentStoredAgentTurnState(combat, combatantId)?.pendingConfirm;
    if (!confirmId) return null;
    const record = (combat.getFlag(MODULE_ID, "pendingReactions") ?? {})[confirmId];
    return record?.kind === "soulAbility" && record.status === "pending" ? { confirmId, record } : null;
  } catch {
    return null;
  }
}

/** #3334: the live facts `restrictChoices` reads for an entry's `choicesFrom` (owned unarmed attacks, water divisor, reloadable firearms). The water
 * divisor reads the turn's `waterActionThisTurn` from the actor's own combatant; any unreadable turn state counts as no water action. */
function multiPickRestrictCtx(actor, config, combat, combatantId = actor?.combatant?.id, turnState = null) {
  let waterActionThisTurn = false;
  if (config?.choicesFrom === "waterDivisor") {
    try {
      waterActionThisTurn = !!(combat && combatantId) && getAgentTurnState(combat, combatantId)?.waterActionThisTurn === true;
    } catch {
      waterActionThisTurn = false;
    }
  }
  return multiPickCtx(actor, config, { combat, waterActionThisTurn, turnState: castTurnState(config, combat, combatantId, turnState) });
}

/** #3337: the turn state whose `lastAction.spellCast` an entry with a cast gate or a cast-derived `choicesFrom` reads (null for any other entry, or when it cannot be read). */
function castTurnState(config, combat, combatantId, turnState = null) {
  if (!config?.requiresLastActionCast && config?.choicesFrom !== "castRank" && config?.choicesFrom !== "castInstead") return null;
  if (turnState && typeof turnState === "object") return turnState; // #4083: the build's own turn state, the object its other cast gates read (one source per build, not a second read of the stored flag)
  try {
    return combat && combatantId ? getAgentTurnState(combat, combatantId) : null;
  } catch {
    return null;
  }
}

/** #991: the vocabulary entries of one CHOICE_EFFECT_ALLOWLIST feat (Hunt
 * Runelord, Come and Get Me, Intensified Element Stance): the same #914 gates
 * as any self-effect (already applied by the caller: cost, frequency, traits)
 * plus the effect's own safety check (isUnsafeChoiceEffect), a rage-trait
 * action needing Rage and a concentrate action refusing it, and not already
 * active. One entry per LEGAL choice (legalChoices against the actor's
 * current roll options/items; none legal means not offered), each with its
 * own pick slug `<slug>:<value>` and `choice: {ruleIndex, value, label}`;
 * a feat without a ChoiceSet yields the one plain entry. Returns scored
 * `{tier, entry}` pairs. */
export async function choiceSelfEffectEntries(actor, item, effect, config, { cost, isStance, turnState = null }) {
  if (typeof effect.toObject !== "function") return [];
  const source = effect.toObject();
  const rules = source.system?.rules ?? [];
  const duration = source.system?.duration;
  if (isUnsafeChoiceEffect(rules, duration, config)) return [];
  const traits = item.system?.traits?.value ?? [];
  const raging = actorIsRaging(actor);
  if (config.requiresRaging && !raging) return [];
  if (config.requiresSkillRank && !(Number(actor?.skills?.[config.requiresSkillRank.skill]?.rank) >= config.requiresSkillRank.rank)) return []; // #3335: Inspiring Recitation needs Performance trained
  if (raging && traits.includes("concentrate") && !traits.includes("rage")) return [];
  if (actorAlreadyHasEffectFrom(actor, item, effect.slug)) return [];
  const legal = legalChoices(source, actor, localizeKey, config);
  if (legal === null) return [];
  // #3146: Arcane Cascade offers each damage type of the spell cast this very round and turn (force always).
  const spellTypes = config.choicesFrom === "lastSpellCast" ? freshSpellTypes(actor, actor.combatant?.combat ?? game.combat) : undefined;
  const takenTypes = config.choicesFrom === "recentEnergyDamage" ? energyTypesTakenWithin(actor, globalThis.game?.time?.worldTime) : undefined; // #3317
  const parryBonus = config.choicesFrom === "parryBonus" ? parryBonusFor(actor, config.parryFeat) : undefined; // #3320
  const pickCtx = multiPickRestrictCtx(actor, config, actor.combatant?.combat ?? globalThis.game?.combat ?? null, actor?.combatant?.id, turnState); // #3334, #4083
  // #3214: several free ChoiceSets: one entry per surviving combination, the choice carrying an ordered `picks` list.
  const combos =
    legal.length > 1 ? choiceCombinations(legal, config, (picks) => legalChoices(source, actor, localizeKey, config, picks), { actor, ctx: pickCtx }) : null;
  if (combos && combos.length > CHOICE_ENTRIES_PER_FEAT_CAP) {
    console.debug(`pf2e-dungeon-crawl | ${item.slug}: ${combos.length} choice combinations exceed CHOICE_ENTRIES_PER_FEAT_CAP (${CHOICE_ENTRIES_PER_FEAT_CAP}); not offered`);
    return [];
  }
  const options = combos
    ? combos.map((c) => ({
        value: c.picks.map((p) => p.value).join("+"),
        label: c.picks.map((p) => p.label).join(" + "),
        picks: c.picks.map(({ ruleIndex, value }) => ({ ruleIndex, value })),
        ruleIndex: c.picks[0].ruleIndex,
      }))
    : legal.length
      ? applyWeaponPick(restrictChoices(legal[0].options, config, { ...pickCtx, flag: legal[0].flag, setCount: 1, spellTypes, takenTypes, parryBonus }), config, actor).slice(0, CHOICE_ENTRIES_PER_FEAT_CAP).map((o) => ({ ...o, ruleIndex: legal[0].ruleIndex }))
      : [null];
  if (!options.length) {
    // #3348: an NPC or hazard has no skill ranks, so a rank-gated ChoiceSet can come up empty; say why instead of dropping it silently.
    if (actor?.type === "npc" || actor?.type === "hazard") console.debug(`pf2e-dungeon-crawl | ${item.slug}: dropped: NPC has no skill ranks`);
    return [];
  }
  const replacesStance = isStance ? await findActiveStanceEffectId(actor) : null;
  const summary = `${summarizeEffect(rules)} (${config.note})`;
  return options.map((option) => ({
    tier: effectRelevanceTier(rules),
    entry: {
      itemId: item.id,
      slug: option ? `${item.slug}:${option.value}` : item.slug,
      ...(option ? { baseSlug: item.slug, choice: { ruleIndex: option.ruleIndex, value: option.value, label: option.label, ...(option.picks ? { picks: option.picks } : {}) } } : {}),
      name: item.name,
      cost,
      replacesStance,
      traits: featGatingTraits(item),
      effectSummary: option ? `${summary} [${option.label}]` : summary,
      durationLabel: effectDurationLabel(duration),
      frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
      ...(config.requiresDivineSlotCast ? { requiresDivineSlotCast: true } : {}),
      ...(config.requiresLastActionDivineCast ? { requiresLastActionDivineCast: true } : {}), // #3213
      ...(config.requiresLastActionCast ? { requiresLastActionCast: true, ...(config.nonCantrip ? { nonCantrip: true } : {}), ...(config.dealtEnergy ? { dealtEnergy: true } : {}) } : {}), // #3335, #3337
    },
  }));
}

/** #1858: whether the actor is an AI-controlled combatant in any combat. */
export function actorIsAiControlled(actor) {
  return Array.from(globalThis.game?.combats ?? []).some((c) =>
    Array.from(c.combatants ?? []).some((cb) => cb.actor?.id === actor?.id && isAiSource(cb)),
  );
}

/** #1688: the creatures `combatantId` holds right now, `{ swallowed: Combatant[], grabbed: Combatant[] }`
 * (the `swallows` records naming it as swallower; the live grab record). */
export function heldCreaturesOf(combat, combatantId) {
  const holder = combatantById(combat, combatantId);
  const swallowed = Object.entries(readSwallows(combat))
    .filter(([, r]) => r?.swallowerId === combatantId)
    .map(([id]) => combatantById(combat, id))
    .filter(Boolean);
  // #1865: every creature the holder grabs, not just the first.
  const grabbed = holder ? currentGrabTargets(combat, holder).map((g) => g.target) : [];
  return { swallowed, grabbed };
}

/** #1688: the funnel's write -- the event an executed candidate left, appended to the combatant's log.
 * Never throws (the log is advisory; a failed write must not stall the turn). */
export async function recordCreatureEvent(combat, combatant, candidate, executionResult, { strikeRecords, move }) {
  await endMarksOnCritHit(combat, combatant, strikeRecords); // #3268: a critical hit ends the caster's endsOnCritHit mark on that creature (never throws)
  try {
    const log = getCreatureLog(combat, combatant.id);
    const item = candidate.itemId ? Array.from(combatant.actor?.items ?? []).find((i) => i.id === candidate.itemId) : null;
    const event = buildEvent(candidate, executionResult, {
      round: combat.round ?? 0,
      turn: combat.turn, // #3356: the initiative slot, for the allyEvent window
      index: log.current.length,
      worldTime: globalThis.game?.time?.worldTime ?? 0,
      name: item?.name ?? null,
      strikeRecords: withKillFacts(combat, annotateStrikeRecords(combatant.id, strikeRecords)), // #1701: the target's Off-Guard state at the hit
      move,
      spell: castSpellOf(combatant.actor, candidate), // #1700
    });
    if (event) await setCreatureLog(combat, combatant.id, appendEvent(log, event));
    if (event) await onCasterAction(combat, combatant.id, event); // #3295 (never throws)
  } catch (err) {
    console.error(`${MODULE_ID} | #1688: recording the creature event failed:`, err?.message ?? err);
  }
}

/** #981: one closed subject filter (npc-self-parse.mjs, or the #1758 table) against an ally:
 * `ancestryOrTrait` is a trait slug on the ally actor ("orc", "hryngar");
 * `levelAtMost` bounds the ally's level by the acting creature's own
 * ("of equal or lower level") or a number. #1758: `hears` (the ally hears the
 * actor within `ctx.rangeFeet`, and shares a language unless `understand` is
 * false: the same inputs as Bellowing Command), `alignmentTrait` (the legacy
 * `good`/`evil`/`lawful`/`chaotic` trait), `traitGroup` (any of a list of
 * traits) and `living` (neither undead nor a construct). `ctx` is
 * `{ combatant, ally, gridSize, gridDistanceFt, rangeFeet }`, passed by
 * resolveAllyBuffTargets. Unreadable data -> false.
 */
export function allyMatchesBuffFilter(filter, allyActor, actor, ctx = null) {
  if (filter?.type === "ancestryOrTrait") {
    const traits = new Set([...(allyActor?.system?.traits?.value ?? []), ...Array.from(allyActor?.traits ?? [])]);
    return traits.has(filter.value);
  }
  if (filter?.type === "levelAtMost") {
    const level = Number(allyActor?.system?.details?.level?.value ?? allyActor?.level);
    const bound = filter.value === "self" ? Number(actor?.system?.details?.level?.value ?? actor?.level) : Number(filter.value);
    return Number.isFinite(level) && Number.isFinite(bound) && level <= bound;
  }
  if (filter?.type === "hears") {
    if (allyActor === actor) return true;
    if (!ctx?.combatant?.token || !ctx.ally?.token) return false;
    return hearsAndUnderstands({
      distanceFeet: pf2eDistanceFeet(ctx.combatant.token, ctx.ally.token, ctx.gridSize, ctx.gridDistanceFt),
      rangeFeet: ctx.rangeFeet,
      understand: filter.understand !== false,
      userSilenced: actorIsSilenced(actor),
      userLanguages: actor?.system?.details?.languages?.value ?? null,
      allyDeafened: allyActor?.conditions == null ? null : actorIsDeafened(allyActor),
      allyLanguages: allyActor?.system?.details?.languages?.value ?? null,
    });
  }
  // #1949: Artificer's Command, "a level lower than hers": strictly lower than the user's. Unreadable level -> false.
  if (filter?.type === "lowerLevelThanSelf") {
    const level = Number(allyActor?.system?.details?.level?.value ?? allyActor?.level);
    const own = Number(actor?.system?.details?.level?.value ?? actor?.level);
    return Number.isFinite(level) && Number.isFinite(own) && level < own;
  }
  // #3356: an auditory effect's recipient must not be Deafened (troop-aware, #3445); unreadable conditions -> false.
  if (filter?.type === "notDeafened") return allyActor?.conditions != null && !actorIsDeafened(allyActor);
  // #4549: Flight Commander of Dis, "unholy allies with fly Speeds": the live movement speeds (moverSpeedsOf), a fly Speed above 0; unreadable -> false.
  if (filter?.type === "hasFlySpeed") return Number(moverSpeedsOf(allyActor)?.fly ?? 0) > 0;
  // #1949: "can perceive her" is PF2e's any-sense rule (a precise or imprecise sense): no line of effect is needed (a hearing-only ally
  // perceives), a Deafened-only or Blinded-only ally still perceives, one both Blinded and Deafened has no sense the module models, and
  // the module's detection state of the user for that ally (stateFor, the matrix detectableOpponents reads; absent = observed) is
  // unnoticed / undetected when it cannot. `observed` and `hidden` (located by an imprecise sense) pass. Unreadable data -> false.
  if (filter?.type === "perceivesUser") {
    try {
      const userId = ctx?.combatant?.id;
      const allyId = ctx?.ally?.id;
      if (!userId || !allyId || allyActor?.conditions == null) return false;
      const state = stateFor(ctx.combat?.getFlag?.(MODULE_ID, "detection"), userId, allyId);
      if (state !== DETECTION.OBSERVED && state !== DETECTION.HIDDEN) return false; // unnoticed / undetected, or a value the module does not know
      return !(actorHasCondition(allyActor, "blinded") && actorIsDeafened(allyActor));
    } catch {
      return false;
    }
  }
  // #3224: "one creature they can see and hear" (the Ninth Army Bodyguard's Defense): the USER sees the ally (line of sight, the user not Blinded) and hears it
  // (hearsAndUnderstands with the roles swapped: the ally is the speaker, so `userSilenced` is the ALLY's silence, and the user is the listener, so
  // `allyDeafened` is the USER's Deafened; the distance is the entry's own range). Unreadable data (a missing token or condition list) -> false.
  if (filter?.type === "userSeesAndHearsTarget") {
    try {
      if (!ctx?.combat || !ctx.combatant?.token || !ctx.ally?.token) return false;
      if (actor?.conditions == null || allyActor?.conditions == null) return false;
      if (actorHasCondition(actor, "blinded")) return false;
      if (!combatantsSee(ctx.combat, ctx.combatant, ctx.ally)) return false;
      return hearsAndUnderstands({
        distanceFeet: pf2eDistanceFeet(ctx.combatant.token, ctx.ally.token, ctx.gridSize, ctx.gridDistanceFt),
        rangeFeet: ctx.rangeFeet,
        understand: false,
        userSilenced: actorIsSilenced(allyActor),
        allyDeafened: actorIsDeafened(actor),
      });
    } catch {
      return false;
    }
  }
  if (filter?.type === "nameMatches") return actorMatchesNames(allyActor, filter.value); // #1967
  // #2270: the PF2e auditory trait (an auditory effect "has its effect only if the target can hear it"; Deafened: "immune to auditory effects"). Unreadable conditions -> false.
  if (filter?.type === "notDeafened") return allyActor?.conditions != null && !actorIsDeafened(allyActor);
  // #1946: the ally carries an aura effect of the user's own aura (`flags.pf2e.aura = { slug, origin }`, origin the aura source actor's uuid, read live). Unreadable -> false.
  if (filter?.type === "hasAuraEffect") {
    if (typeof filter.slug !== "string" || !filter.slug || typeof actor?.uuid !== "string" || !actor.uuid) return false;
    return Array.from(allyActor?.itemTypes?.effect ?? []).some((e) => e?.flags?.pf2e?.aura?.slug === filter.slug && e.flags.pf2e.aura.origin === actor.uuid);
  }
  if (filter?.type === "alignmentTrait") return actorTraitSet(allyActor)?.has(filter.value) ?? false;
  if (filter?.type === "traitGroup") {
    const traits = actorTraitSet(allyActor);
    return Boolean(traits) && (filter.value ?? []).some((t) => traits.has(t));
  }
  if (filter?.type === "living") {
    const traits = actorTraitSet(allyActor);
    return Boolean(traits) && !traits.has("undead") && !traits.has("construct");
  }
  return false;
}

/** #1759: the order a single-ally table entry offers its allies: the most wounded first for a heal or temporary HP,
 * otherwise the nearest first; ties by distance, then id. The caller applies the cap of 3. */
export function rankSingleAllies(combat, combatant, allies, params) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const byWounds = Boolean(params.heal || params.tempHp);
  return allies
    .map((ally) => {
      const hp = ally.actor?.system?.attributes?.hp;
      return { ally, distance: nearestSquares(combatant, ally, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), fraction: hp && hp.max > 0 ? hp.value / hp.max : 1 }; // #4441
    })
    .sort((a, b) => (byWounds ? a.fraction - b.fraction : 0) || a.distance - b.distance || String(a.ally.id).localeCompare(String(b.ally.id)))
    .map((r) => r.ally);
}

/**
 * #1056: the targets an allyHeal ability (Dero Medicine) would heal right
 * now: the actor itself plus standing allies in melee reach with line of
 * sight, wounded, and not immune (carrying the linked effect, or an
 * unexpired abilityImmunity flag). Lowest HP fraction first, ties by
 * distance then id, capped at 3. Computed fresh by the vocabulary builder
 * and again by the executor.
 */
export function resolveAllyHealTargets(combat, combatant, descriptor, item, effectSlug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const reachFeet = npcMeleeReachFeet(combatant.actor);
  const slug = actionItemSlug(item);
  const pool = combatantAllies(combat, combatant).filter(
    (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying"),
  );
  pool.unshift(combatant);
  return pool
    .map((c) => {
      const hp = c.actor?.system?.attributes?.hp;
      const distance = c === combatant ? 0 : nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
      return { c, distance, fraction: hp && hp.max > 0 ? hp.value / hp.max : 1 };
    })
    .filter(({ c, distance, fraction }) => {
      if (!(fraction < 1)) return false;
      if (c !== combatant) {
        if (distance > reachFeet) return false;
        if (!combatantsSee(combat, combatant, c)) return false;
      }
      if (hasAbilityImmunity(c.actor, slug)) return false;
      return !(effectSlug && (c.actor.itemTypes?.effect ?? []).some((e) => e.slug === effectSlug));
    })
    .sort((a, b) => a.fraction - b.fraction || a.distance - b.distance || String(a.c.id).localeCompare(String(b.c.id)))
    .slice(0, ALLY_HEAL_CAP)
    .map(({ c }) => c);
}

/** #1772: the standing opponents of `combatant` (not unconscious or dying). */
export function standingOpponents(combat, combatant) {
  return combatantOpponents(combat, combatant).filter(
    (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying"),
  );
}

/** #1176: the creatures an NPC Tinker (checkHeal) ability could act on:
 * combatants, plus hazard tokens that are not combatants (a hazard's side is
 * its token disposition against the actor's: equal = allied, opposite =
 * enemy, neutral = neither). */
export function checkHealPool(combat, combatant) {
  const allies = new Set(combatantAllies(combat, combatant).map((c) => c.id));
  const enemies = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  const pool = [];
  const seenTokens = new Set();
  for (const c of combat.combatants ?? []) {
    if (c.token?.id) seenTokens.add(c.token.id);
    if (c.id === combatant.id || c.isDefeated || !c.actor || !c.token) continue;
    pool.push({ c, side: allies.has(c.id) ? "ally" : enemies.has(c.id) ? "enemy" : null });
  }
  const mine = sideCombatant(combat, combatant).token?.disposition; // #3289
  for (const token of Array.from(combat.scene?.tokens ?? [])) {
    if (!token?.actor || token.actor.type !== "hazard" || seenTokens.has(token.id)) continue;
    const theirs = token.disposition;
    const side = typeof mine === "number" && typeof theirs === "number" ? (theirs === mine ? "ally" : theirs * mine < 0 ? "enemy" : null) : null;
    pool.push({ c: { id: token.id, name: token.name, actor: token.actor, token, isDefeated: false, isHazardToken: true }, side });
  }
  return pool;
}

/** #1057: every non-defeated combatant other than the bearer within
 * `radiusFeet` of the aura center (edge to edge, PF2e distance; an aura needs
 * no line of sight), split into the bearer's allies and everyone else. */
export function resolveAreaHealRecipients(combat, combatant, radiusFeet) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const center = auraCenterOf(combatant);
  const allyIds = new Set(combatantAllies(combat, combatant).map((c) => c.id));
  const allies = [];
  const enemies = [];
  for (const c of Array.from(combat.combatants ?? [])) {
    if (c.id === combatant.id || c.isDefeated || !c.token || !c.actor) continue;
    if (pf2eDistanceFeet(center, c.token, gridSize, gridDistanceFt) > radiusFeet) continue;
    (allyIds.has(c.id) ? allies : enemies).push(c);
  }
  return { allies, enemies };
}

/**
 * #4431: `resolveAreaHealRecipients` for the routes that ROLL A SAVE: every troop SEGMENT inside `radiusFeet` of the aura centre, each by its OWN token, as a
 * segment view (its own `token`, `actor` and `segmentTokenId`; the combatant's id), so each segment saves separately and a failure lands on its own actor ("make
 * any checks or saves separately for each segment", NPC Core p. 231). A segment outside is left out even when the lead token is inside, and one inside is found
 * when the lead token is outside. A plain creature is one entry as before. A caller giving an effect to the combatant dedupes by `id`.
 */
export function resolveAreaSegmentRecipients(combat, combatant, radiusFeet) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const center = auraCenterOf(combatant);
  const allyIds = new Set(combatantAllies(combat, combatant).map((c) => c.id));
  const allies = [];
  const enemies = [];
  for (const c of Array.from(combat.combatants ?? [])) {
    if (c.id === combatant.id || c.isDefeated || !c.token || !c.actor) continue;
    for (const v of segmentViews(c)) {
      if (!v.token || !v.actor || !inEmanationReach((a, b) => pf2eDistanceFeet(a, b, gridSize, gridDistanceFt), center, v, radiusFeet, gridSize)) continue; // #4431: a segment must be FULLY within the emanation (NPC Core p. 231)
      (allyIds.has(c.id) ? allies : enemies).push(v);
    }
  }
  return { allies, enemies };
}

/**
 * #1062: the corpses `combatant` could Collect a Brain from right now: within
 * its melee reach (PF2e distance), no older than the ability's window (a
 * freshly read world clock), not already collected from by this creature,
 * never its own. Youngest first.
 */
export function eligibleBrainCorpses(combat, combatant, descriptor, slug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const eater = combatant.token?.uuid ?? combatant.actor?.uuid;
  return corpsesNear(Array.from(combat.scene?.tokens ?? []), combatant.token, {
    withinFeet: npcMeleeReachFeet(combatant.actor),
    maxAgeSeconds: descriptor.params.maxAgeSeconds,
    now: globalThis.game?.time?.worldTime,
    gridSize,
    gridDistanceFt,
    measure: (snapshot, from) => pf2eDistanceFeet(snapshot, from, gridSize, gridDistanceFt) / gridDistanceFt,
  }).filter((c) => c.tokenId !== combatant.token?.id && !isConsumedBy(c.record, eater, slug));
}

/**
 * #1064: the dying creatures `combatant` could target with Drain Soul
 * (`dyingDrain`: adjacent, one square edge to edge) or Trap Soul (`dyingTrap`:
 * line of sight, level at most the gems' cap), ranked (higher dying first, a
 * doomed condition breaking ties) and capped at three. Owner decision on #1064:
 * dying player characters are legal targets, so this reads the combatants
 * directly -- it does NOT go through combatantTargets / isDownedCharacter
 * (#410), which hide downed PCs from an AI's attacks. Any side qualifies; the
 * actor itself, defeated and tokenless combatants never do.
 */
export function resolveDyingTargets(combat, combatant, descriptor, { cap = DYING_TARGET_CAP } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  const out = [];
  for (const c of combat.combatants ?? []) {
    if (c.id === combatant.id || c.isDefeated || !c.token) continue;
    const dying = conditionValue(c.actor, "dying");
    if (!(dying > 0)) continue;
    if (descriptor.family === "dyingDrain" || descriptor.family === "dyingFeed") {
      if (nearestSquares(combatant, c, gridSize, chebyshevSquares) > Math.floor(descriptor.params.adjacentFeet / (combat.scene?.grid?.distance ?? 5))) continue; // #4441
    } else {
      if (actorLevelOf(c.actor) > descriptor.params.levelCap) continue;
      if (!combatantsSee(combat, combatant, c)) continue;
    }
    const side = c.actor?.type === "character" ? "party member" : enemyIds.has(c.id) ? "enemy" : "ally";
    out.push({ combatant: c, dying, doomed: conditionValue(c.actor, "doomed"), side });
  }
  return out
    .sort((a, b) => dyingTargetScore(b.dying, b.doomed) - dyingTargetScore(a.dying, a.doomed) || String(a.combatant.id).localeCompare(String(b.combatant.id)))
    .slice(0, cap);
}

export const soulModeNow = () => readSoulMode(soulSetting);

export const soulTimeoutNow = () => readSoulTimeoutS(soulSetting);

/**
 * #1063: `actor`'s live Font of Death infusion `{ tokenId, infusedAt,
 * expiresAt }`, or `null`. Lazily expires: a malformed flag, one whose hour
 * has elapsed (`now >= expiresAt`) or whose corpse token is no longer on
 * `scene` is cleared (best effort) and reads as none.
 */
export function readInfusedCorpse(actor, scene, now) {
  const raw = actor?.getFlag?.(MODULE_ID, INFUSED_FLAG);
  if (!raw) return null;
  const valid = typeof raw.tokenId === "string" && Number.isFinite(raw.infusedAt) && Number.isFinite(raw.expiresAt);
  const onScene = valid && Array.from(scene?.tokens ?? []).some((t) => t.id === raw.tokenId);
  if (valid && onScene && Number.isFinite(now) && now < raw.expiresAt) return raw;
  void clearInfusion(actor, scene, valid ? raw.tokenId : null);
  return null;
}

/** #1063: the corpses `combatant` could infuse right now (touch reach, died
 * within the window, any creature kind, not already infused, not released
 * through this ability before, never its own). Youngest first. */
export function eligibleFontCorpses(combat, combatant, descriptor, slug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const eater = combatant.token?.uuid ?? combatant.actor?.uuid;
  return corpsesNear(Array.from(combat.scene?.tokens ?? []), combatant.token, {
    withinFeet: npcMeleeReachFeet(combatant.actor),
    maxAgeSeconds: descriptor.params.windowSeconds,
    now: globalThis.game?.time?.worldTime,
    gridSize,
    gridDistanceFt,
    allowNonFlesh: true,
    measure: (snapshot, from) => pf2eDistanceFeet(snapshot, from, gridSize, gridDistanceFt) / gridDistanceFt,
  }).filter((c) => c.tokenId !== combatant.token?.id && !c.token.getFlag?.(MODULE_ID, INFUSED_BY_FLAG) && !isConsumedBy(c.record, eater, slug));
}

/** #1069: the free-2x2 predicate pieces for a summoner (scene occupancy, wall
 * predicate, bounds) -- shared by the gate and the spawn so they agree. */
export function mountSpotContext(combat, combatant) {
  const grid = combat.scene?.grid?.size ?? 100;
  const summoner = footprint(combatant.token, grid);
  const occupied = Array.from(combat.scene?.tokens ?? []).map((t) => footprint(t, grid));
  const isBlocked = sceneWallBlockedEdges(combat);
  const bounds = sceneBounds(combat, grid);
  return { summoner, occupied, isBlocked, bounds, isForbidden: forbiddenCellChecker(combat, combatant.token) }; // #1843
}

/** True when `cell` is hazardous for `member`: a hazardous Region or an
 * untriggered trap footprint. Read only. */
export function isHazardCellFor(combat, cell, member) {
  return hazardousRegionAt(combat, cell, member) || untriggeredTrapNamesAt(combat, cell, member).length > 0;
}

export function mistDeps(combat) {
  return {
    markerOf: mistMarkerOf,
    free: (t) => freeFromMist(combat, t),
    blockEscape: (c) => blockEscape(combat, c.id), // #2968
    rollSkill: async (c, slug, dc, modifiers = []) => {
      if (slug === "unarmed") return rollUnarmedEscape(c, dc, modifiers); // #2968: Escape's default statistic, the best unarmed Strike (#3161: with the MAP)
      await c.actor?.skills?.[slug]?.roll?.({ dc: { value: dc }, createMessage: true, skipDialog: true, ...(modifiers.length ? { modifiers } : {}) });
      return game.messages?.contents?.at?.(-1)?.flags?.pf2e?.context?.outcome ?? null;
    },
  };
}

/** The deps trigger-rune.mjs's removal functions need, bound to a scene. */
export function runeRemovalDeps(scene) {
  return { markerOf: runeMarkerOf, free: (t) => freeFromRuneHold(t), removeZone: (regionId) => removeZone(scene, regionId) };
}

/** #1611: the trigger-behavior zone and the rune card, over executeEntanglingRune. */
export async function executeEntanglingRuneCandidate(combat, combatant, candidate) {
  return executeEntanglingRune(combat, combatant, candidate, {
    findItem: (c, itemId) => actorActionItems(c.actor).find((i) => i.id === itemId) ?? null,
    parse: parseSaveAbility,
    createZone: async (item, zone, { center, rune }) => {
      const grid = combat.scene?.grid ?? {};
      return createZone(combat.scene, {
        name: item.name,
        shape: zone.shape,
        distanceFeet: zone.distanceFeet,
        center,
        gridSize: grid.size ?? 100,
        gridDistance: grid.distance ?? 5,
        behavior: "trigger",
        rune,
        persistsWithoutSource: zone.persistsWithoutSource,
        durationSeconds: zone.durationSeconds,
        sourceTokenId: rune.sourceTokenId,
        itemKey: `${actionItemSlug(item)}|${combatant.id}`,
      });
    },
    insideTokens: (center, radiusFeet) => {
      const gridSize = combat.scene?.grid?.size ?? 100;
      const gridFeet = combat.scene?.grid?.distance ?? 5;
      const radiusPx = (radiusFeet / gridFeet) * gridSize;
      return Array.from(combat.scene?.tokens?.contents ?? combat.scene?.tokens ?? [])
        .filter((t) => {
          const c = tokenCenter(t, gridSize);
          return Math.hypot(c.x - center.x, c.y - center.y) <= radiusPx;
        })
        .map((t) => t.id);
    },
    spendUse: async (item) => {
      const uses = item.system?.frequency?.value;
      if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
      await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), parseSaveAbility(item)?.rechargeFormula);
    },
    postCard: async (item, { regionId }) => {
      const descriptor = parseSaveAbility(item);
      await ChatMessage.create({
        content: runeCardHtml(item.name, { regionId, dc: descriptor?.dc }),
        flags: runeCardFlags(regionId, combat.scene?.id ?? null),
      });
    },
    whisper: whisperGmContent,
  });
}

/** #1718: the best ready unarmed melee Strike reaching a target
 * `distanceSquares` away, or null (Flurry of Blows). */
export function unarmedStrikeActionFor(actor, distanceSquares, gridDistanceFt) {
  return pickUnarmedStrike((actor?.system?.actions ?? []).filter((a) => strikeUsable(a)), distanceSquares, {
    reachOf: (a) => actionReachSquares(a, gridDistanceFt),
    isUnarmedMelee: (a) => isUnarmedMeleeStrike(a) && isMeleeStrikeAction(a),
  });
}

/** #947: the best ready strike (highest attack modifier) `descriptor` may
 * use against a target `distanceSquares` away, or null. */
export function targetedStrikeActionFor(actor, descriptor, distanceSquares, gridDistanceFt) {
  const usable = (actor?.system?.actions ?? []).filter(
    (a) =>
      targetedStrikeActionAllowed(a, descriptor) &&
      distanceSquares <= actionReachSquares(a, gridDistanceFt) + REACH_EPSILON,
  );
  usable.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
  return usable[0] ?? null;
}

/** #1120: the allowlisted spellshape feats `actor` can use now (cost, frequency and
 * trait gates as for every targeted feat; a spellcaster only). The spellshape
 * descriptor already guarantees a reviewed modification that matches the feat text. */
export function computeSpellshapeEntries(actor, turnState) {
  if (actor?.type !== "character" || !(actor.spellcasting?.contents?.length > 0)) return [];
  const entries = [];
  for (const item of [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])]) {
    try {
      const descriptor = parseTargetedFeat(item);
      if (descriptor?.shape !== "spellshape" || !targetedActionUsable(actor, item, descriptor, turnState)) continue;
      entries.push({
        itemId: item.id,
        slug: item.slug,
        name: item.name,
        cost: descriptor.cost,
        traits: featGatingTraits(item),
        modification: descriptor.params.modification,
        effectSummary: `your next spell gains ${describeModification(descriptor.params.modification)}`,
      });
    } catch (err) {
      console.warn(`#1120: skipping unreadable spellshape ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries;
}

/** #1857: the Elemental Transformation vocabulary entry (0 or 1) for `actor`. */
export function computeElementalTransformationEntries(actor, turnState) {
  if (actor?.type !== "character") return [];
  const entries = [];
  for (const item of [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])]) {
    const now = elementalTransformationNow(actor, item);
    if (!now || !targetedActionUsable(actor, item, now.descriptor, turnState)) continue;
    entries.push({
      itemId: item.id, slug: item.slug, name: item.name, cost: now.descriptor.cost, traits: featGatingTraits(item),
      element: now.element, rank: now.rank,
      effectSummary: `become an Elemental Form (${now.element}, rank ${now.rank}); once per day`,
    });
  }
  return entries;
}

/** #1118: whether `actor` holds a ready Strike that satisfies a sequence's
 * `weapon` predicate (the `requires` form of a weapon requirement). */
export function sequenceWeaponMatches(actor, predicate) {
  // #3163: the Strike-sequence feats' own weapon requirements (a combination weapon, two weapons, a failed one-handed firearm Strike).
  if (predicate.type === "twoWeapons") return twoWeaponsOneLoaded(actor);
  if (predicate.type === "lastStrikeFailed") return failedStrikeSetsUpFinish(actor, predicate.limb);
  if (predicate.combination === true) return holdsCombinationWeapon(actor);
  const wr = { params: { melee: predicate.melee === true || !!predicate.damageType }, requirements: { weapon: predicate.damageType ? { melee: true, damageType: predicate.damageType } : null } };
  return (actor?.system?.actions ?? []).some((a) => targetedStrikeActionAllowed(a, wr));
}

/** #910: Twin Feint's "two melee weapons, each in a different hand": two
 * distinct held weapon items each wielded in exactly one hand (so,
 * necessarily, different hands). Returns the two strike actions, or null. */
export function twinFeintStrikePair(actor) {
  const byItem = new Map();
  for (const a of readyMeleeStrikeActions(actor)) {
    if (!isMeleeWeaponStrike(a)) continue;
    const equipped = a.item?.system?.equipped;
    if (equipped?.carryType !== "held" || equipped?.handsHeld !== 1) continue;
    if (!byItem.has(a.item.id)) byItem.set(a.item.id, a);
  }
  const pair = [...byItem.values()].slice(0, 2);
  return pair.length === 2 ? pair : null;
}

/** #910: Lunge's strike for a target `distanceSquares` away -- the first
 * melee weapon strike whose reach falls exactly 5 ft short of it. */
export function lungeStrikeFor(actor, distanceSquares, gridDistanceFt) {
  const extra = 5 / gridDistanceFt;
  return (
    readyMeleeStrikeActions(actor).find((a) => {
      if (!isMeleeWeaponStrike(a)) return false;
      const reach = actionReachSquares(a, gridDistanceFt);
      return distanceSquares > reach + REACH_EPSILON && distanceSquares <= reach + extra + REACH_EPSILON;
    }) ?? null
  );
}

/** Reads back Combat's own per-turn agent bookkeeping, or a fresh one
 * (`initAgentTurnState()`) if this is the first decision seen for this exact
 * combatant/round/turn — see `currentStoredAgentTurnState` above. */
export function getAgentTurnState(combat, combatantId) {
  const stored = currentStoredAgentTurnState(combat, combatantId);
  return stored
    ? {
        actionsRemaining: stored.actionsRemaining,
        mapIncrement: stored.mapIncrement,
        maneuverPicks: stored.maneuverPicks ?? null,
        flourishUsed: stored.flourishUsed ?? false,
        stanceUsed: stored.stanceUsed ?? false,
        finisherUsed: stored.finisherUsed ?? false,
        lastAction: stored.lastAction ?? null,
        // #978: a restricted extra action lapses once its expiresAt passes.
        extraActions: liveExtraActions(stored.extraActions, { round: combat.round, turn: combat.turn }),
        extraGranted: stored.extraGranted === true, // #3972: the turn already had its one extra action (a spent one counts)
        commanded: stored.commanded ?? [],
        divineSlotCastThisTurn: stored.divineSlotCastThisTurn ?? false,
        ...(stored.waterActionThisTurn === true ? { waterActionThisTurn: true } : {}), // #3334: present only once a water-trait action was taken
        // #1188: state stored before this field existed reads the defaults.
        excludedCandidates: stored.excludedCandidates ?? [],
        pendingConfirm: stored.pendingConfirm ?? null,
        // #1120: state stored before this field existed reads null.
        pendingSpellshape: stored.pendingSpellshape ?? null,
        // #2169: state stored before this field existed reads null.
        pendingInfusion: stored.pendingInfusion ?? null,
        // #1097: state stored before this field existed reads {}.
        usedOnTargets: stored.usedOnTargets ?? {},
        // #1686: state stored before this field existed reads false (no attack action yet).
        attackActionUsed: stored.attackActionUsed ?? false,
        // #2332: what the turn's picks were fetched against; absent until the first picks are fetched, and for state stored before this field existed (no refetch).
        ...(Array.isArray(stored.offeredKeys) ? { offeredKeys: stored.offeredKeys } : {}),
        // #3710: the (posture, target) Strides refused this turn; absent until one is, and for state stored before this field existed.
        ...(Array.isArray(stored.refusedStrides) ? { refusedStrides: stored.refusedStrides } : {}),
      }
    : seedMapCarry(combat, combatantId, seedRestrictedExtraActions(combat, combatantId, initAgentTurnState()), MODULE_ID); // #1898
}

/** Writes the per-turn state back, tagged with the combat's current
 * `round`/`turn` (so a later turn can never mistake this for "still
 * current," see `currentStoredAgentTurnState`) and a `counter` that
 * increments on every write for this same turn. `armAgentTimeout` captures
 * that counter at arm time and re-checks it before firing its fallback, so
 * a timer superseded by a real decision already applied can tell it's stale
 * instead of firing on top of a turn that's still being played. */
export async function setAgentTurnState(combat, combatantId, turnState) {
  const counter =
    (currentStoredAgentTurnState(combat, combatantId)?.counter ?? 0) + 1;
  // setFlag merges objects: send the previous turn's dropped keys (usedOnTargets) as `-=` markers.
  const previous = combat.getFlag?.(MODULE_ID, "agentTurnState");
  await combat.setFlag(MODULE_ID, "agentTurnState", forcesWriteValue(previous, {
    combatantId,
    round: combat.round,
    turn: combat.turn,
    actionsRemaining: turnState.actionsRemaining,
    mapIncrement: turnState.mapIncrement,
    maneuverPicks: turnState.maneuverPicks ?? null,
    flourishUsed: turnState.flourishUsed ?? false,
    stanceUsed: turnState.stanceUsed ?? false,
    finisherUsed: turnState.finisherUsed ?? false,
    lastAction: turnState.lastAction ?? null,
    extraActions: turnState.extraActions ?? [],
    extraGranted: turnState.extraGranted === true, // #3972
    commanded: turnState.commanded ?? [],
    divineSlotCastThisTurn: turnState.divineSlotCastThisTurn ?? false,
    ...(turnState.waterActionThisTurn === true ? { waterActionThisTurn: true } : {}), // #3334
    // #1188
    excludedCandidates: turnState.excludedCandidates ?? [],
    pendingConfirm: turnState.pendingConfirm ?? null,
    // #1120
    pendingSpellshape: turnState.pendingSpellshape ?? null,
    // #2169
    pendingInfusion: turnState.pendingInfusion ?? null,
    // #1097
    usedOnTargets: turnState.usedOnTargets ?? {},
    // #1686
    attackActionUsed: turnState.attackActionUsed ?? false,
    ...(Array.isArray(turnState.offeredKeys) ? { offeredKeys: turnState.offeredKeys } : {}), // #2332
    ...(Array.isArray(turnState.refusedStrides) ? { refusedStrides: turnState.refusedStrides } : {}), // #3710
    counter,
  }));
  await consumeMapCarry(combat, combatantId, MODULE_ID); // #1898: Opportune Dodge's carried penalty was seeded into this turn's first state
}

/** Footprints (placement.mjs's {gx,gy,gw,gh} shape) of every hostile
 * combatant relative to `combatant` — #27: a Stride must never pass
 * through an enemy's space. `excludeCell`, if given, drops any hostile
 * whose own footprint sits exactly there — the specific square a Stride
 * is approaching (an opponent's own square) would otherwise become
 * permanently unreachable to findPath, even though walkPath's own
 * landing check (see otherCombatantFootprints below) already guarantees the
 * mover never actually ends up standing there. */
export function hostileFootprints(combat, combatant, gridSize, excludeCell = null, { passThroughMaxSize = null } = {}) {
  // #1972: a form that shares squares (Cloud of Giggles) is never blocked by a creature; living cover and walls still are.
  if (formSharesSpaces(combatant?.actor)) return [];
  const partners = new Set([...mountPartnerIds(combatant), ...unitedPartnerIds(combat, combatant)]); // #1069: never its own mount; #3985: nor its united companion
  // #1972: a mover standing inside such a form's space is not walled in by it (it shares the space, so it may leave).
  const mine = combatant?.token ? footprint(combatant.token, gridSize) : null;
  return combatantOpponents(combat, combatant)
    .filter((c) => !partners.has(c.id))
    .filter((c) => !(passThroughMaxSize && sizeAtMost(c.actor?.system?.traits?.size?.value, passThroughMaxSize))) // #2380: a creature this small is passed through
    .filter((c) => !(mine && c.token && formSharesSpaces(c.actor) && overlaps(mine, footprint(c.token, gridSize))))
    .map((c) => footprint(c.token, gridSize))
    .filter(
      (f) =>
        !(excludeCell && f.gx === excludeCell.gx && f.gy === excludeCell.gy),
    );
}

/** #554 diagnostic: the pre-move variant of reportMoveOverlap, called right
 * after a mover function's own snapTokenToGrid and before any early return
 * can fire -- catches an overlap that already existed or that the snap
 * itself produced (`preSnap` is the token's raw {x, y} captured before the
 * snap). Returns whether it reported, so the post-walk check can skip a
 * duplicate whisper for the same call. Never throws, never moves anything. */
export async function reportPreMoveOverlap(fn, combat, combatant, preSnap, gridSize, target) {
  try {
    const t = combatant.token;
    return await reportMoveOverlap({
      combat,
      combatant,
      kind: `${fn}:pre-move`,
      targetCombatant: target ?? null,
      startCell: tokenCell(t, gridSize),
      gridSize,
      extra: {
        preSnapPosition: preSnap,
        snapMoved: preSnap.x !== t.x || preSnap.y !== t.y,
        earlyReturnPossible: true,
      },
    });
  } catch (err) {
    console.debug("pf2e-dungeon-crawl | reportPreMoveOverlap failed", err);
    return false;
  }
}

/** #1859: whether the planned Stride lands the mover strictly closer to `target`
 * (footprint-aware squares) than where it stands. */
export function strideEndsCloser(plan, mover, target) {
  const { gridSize, waypoint } = plan;
  const there = { x: waypoint.cell.gx * gridSize, y: waypoint.cell.gy * gridSize, width: mover.token.width, height: mover.token.height };
  return chebyshevSquares(there, target.token, gridSize) < chebyshevSquares(mover.token, target.token, gridSize);
}

export async function persistDeathHandled(combat, combatantId) {
  const stored = combat.getFlag?.(MODULE_ID, "deathReactionHandled") ?? {};
  await combat.setFlag(MODULE_ID, "deathReactionHandled", {
    ...stored,
    [combatantId]: [...deathHandledRounds(combat, combatantId)],
  });
}

/**
 * #1019: the options for `trigger` ("reducedToZero" | "died") about
 * `subject`, from every OTHER agent-controlled, standing combatant -- these
 * reactions answer allies, any creature, or a sensed one, not just the
 * subject's opponents. Each registry row's `subject` filter is evaluated
 * against measured facts, then its kind's own eligibility is checked.
 */
export function collectOtherDeathReactionOptions(combat, subject, trigger) {
  return collectOtherDeathReactionVerdicts(combat, subject, trigger).options;
}

/** #4512: `collectOtherDeathReactionOptions` with the verdicts and the killer the death saw (the note is read ONCE), so a row that did not pass its gates can be logged: `{ options, verdicts, killerId }`. */
export function collectOtherDeathReactionVerdicts(combat, subject, trigger) {
  if (!subject?.token) return { options: [], verdicts: [], killerId: null };
  // #1699: who killed the subject, read ONCE per death so every reactor sees
  // the same source (the note is cleared on read).
  const noteKeys = trigger === "died" ? damageSourceKeys() : []; // #4512: which actor ids held a note when the death looked
  const note = trigger === "died" ? takeDamageSource(subject.actor?.id) : null;
  const stale = note?.keptRound !== undefined && note.keptRound !== (combat.round ?? 0); // #4512: a note kept for a late read is good for its own round only
  const killerId = stale ? null : (note?.attackerCombatantId ?? null);
  const verdicts = evaluateOtherDeathReactors(combat, subject, trigger, { killerId, triggerTable: getTriggerTable() });
  for (const v of verdicts) if (v.firstFailingGate?.startsWith("error:")) console.warn(`${MODULE_ID} | #1019: skipping ${v.reactor?.name} as an other-death reactor:`, v.firstFailingGate.slice(7));
  return { options: verdicts.filter((v) => v.offered).map((v) => v.option), verdicts, killerId, lookup: { actorId: subject.actor?.id ?? null, tokenActorId: subject.token?.actor?.id ?? null, noteKeys } };
}

/**
 * #4514: the per-reactor evaluation behind `collectOtherDeathReactionOptions`, one verdict per row with its first failing gate and the facts
 * measured: `{ reactor, ability, defId, offered, firstFailingGate, facts, option? }`. The collector offers exactly the offered verdicts' `option`s, so
 * the explainer and the real offer are one code path. Reads only: the killer is a PARAMETER (`killerId`; `killerKnown: false` reports it as
 * unknown), never read from the note. A reactor-level failure (defeated, no token or actor, not agent-controlled, no row for this trigger) is one verdict with
 * `ability: null`; a reactor that throws is one `error:` verdict and the others still evaluate.
 */
export function evaluateOtherDeathReactors(combat, subject, trigger, { killerId = null, killerKnown = true, triggerTable = getTriggerTable() } = {}) {
  const verdicts = [];
  if (!subject?.token) return verdicts;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const subjectAlive = isLivingActor(subject.actor);
  const levelOf = (c) => Number(c.actor?.system?.details?.level?.value ?? c.actor?.level);
  const reactorVerdict = (reactor, gate, facts = {}) => ({ reactor, ability: null, defId: null, offered: false, firstFailingGate: gate, facts });
  for (const reactor of combat.combatants) {
    try {
      if (reactor.isDefeated) { verdicts.push(reactorVerdict(reactor, "defeated")); continue; }
      if (!reactor.token || !reactor.actor) { verdicts.push(reactorVerdict(reactor, "no token or actor")); continue; }
      const agentControlled = Boolean(reactor.getFlag?.(MODULE_ID, "agentControlled"));
      if (!agentControlled) { verdicts.push(reactorVerdict(reactor, "not agentControlled", { agentControlled })); continue; }
      // #1699: a spent reaction only rules out the non-free rows.
      const reactionSpent = getReactionUsed(combat, reactor.id, combat.round);
      // #1156: a `self` row answers only its own creature's event; every
      // other row never answers the subject itself (as before).
      const isSelf = reactor.id === subject.id;
      const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.subject && def.triggers.includes(trigger));
      if (!rows.length) { verdicts.push(reactorVerdict(reactor, "no row for this trigger", { agentControlled })); continue; }
      const distanceFt = nearestSquares(reactor, subject, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
      const lifesense = lifesenseRangeFeet(reactor.actor);
      const sameSide = sameSideAs(combat, reactor, subject);
      const facts = {
        isSelf,
        sameSide,
        subjectAlive,
        squares: nearestSquares(reactor, subject, gridSize, chebyshevSquares), // #4441
        distanceFt,
        canSee: combatantsSee(combat, reactor, subject),
        canSense: lifesense != null && subjectAlive && distanceFt <= lifesense,
        killedByReactor: killerKnown ? killerId != null && killerId === reactor.id : "unknown",
        subjectLevel: levelOf(subject),
        reactorLevel: levelOf(reactor),
        wasLiving: subjectAlive,
        agentControlled,
      };
      const verdict = (def, item, offered, firstFailingGate, option) => ({ reactor, ability: item?.name ?? null, defId: def.id, offered, firstFailingGate, facts, ...(option ? { option } : {}) });
      for (const { def, item } of rows) {
        if ((def.subject.relation === "self") !== isSelf) { verdicts.push(verdict(def, item, false, "self relation")); continue; }
        if (reactionSpent && !def.free) { verdicts.push(verdict(def, item, false, "reaction spent")); continue; }
        // an unknown killer is judged on every other clause first, then reported as unknown (never as a plain pass or fail)
        const clause = firstFailingSubjectClause(def.subject, { ...facts, killedByReactor: facts.killedByReactor === "unknown" ? true : facts.killedByReactor });
        if (clause) { verdicts.push(verdict(def, item, false, `subject:${clause}`)); continue; }
        if (facts.killedByReactor === "unknown" && def.subject.killedByReactor) { verdicts.push(verdict(def, item, false, "subject:killedByReactor (killer unknown)")); continue; }
        const ctx = { item, subject };
        let fail = null;
        if (def.kind === "healOnDeath") {
          if (!parseHealingFormula(item)) fail = "kind:healOnDeath no healing formula";
        } else if (def.kind === "saveAlly") {
          const heal = findPreparedHeal(reactor.actor);
          if (!heal) fail = "kind:saveAlly no prepared Heal";
          else if (subject.actor?.system?.traits?.value?.includes("undead")) fail = "kind:saveAlly subject is undead";
          else {
            const speedFt = moverSpeedsOf(reactor.actor).land ?? 0; // #1972: none in a fly-only form
            if (distanceFt > speedFt + 30) fail = "kind:saveAlly out of reach";
            else ctx.heal = heal;
          }
        } else if (def.kind === "preserveDowned") {
          if (subject.actor?.getFlag?.(MODULE_ID, "preservePrey")?.round === combat.round) fail = "kind:preserveDowned already preserved this round";
        } else if (def.kind === "resurrect") {
          if (!reawakenEligible({ subject, sameSide })) fail = "kind:resurrect not eligible";
        } else if (def.kind === "planarLeap") {
          if (!sceneIsShadowPlane(combat.scene)) fail = "kind:planarLeap scene is not the Shadow Plane";
        } else if (def.kind === "scuttleAway") {
          // #1156: a creature at 0 HP cannot move.
          if ((subject.actor?.system?.attributes?.hp?.value ?? 0) <= 0) fail = "kind:scuttleAway subject at 0 HP";
        } else if (def.kind === "healOnKill" || def.kind === "killAura") {
          // #1699: only an item whose text still matches its reviewed entry.
          const entry = matchTriggerEntry(triggerTable, item);
          if (!entry) fail = `kind:${def.kind} table hash mismatch`;
          else if (entry.trigger !== trigger) fail = `kind:${def.kind} table trigger differs`;
          else ctx.entry = entry;
        } else fail = "kind:unsupported";
        if (fail) { verdicts.push(verdict(def, item, false, fail)); continue; }
        verdicts.push(verdict(def, item, true, null, { reactor, def, ctx }));
      }
    } catch (err) {
      verdicts.push(reactorVerdict(reactor, `error: ${err?.message ?? err}`));
    }
  }
  return verdicts;
}

/** Spends a reaction's own economy beyond the round slot: a frequency use
 * (Cat's Luck, Slough Skin: once per day) and Golden Luck's 1d4-round
 * recharge. */
export async function spendSaveReactionEconomy(combat, reactor, def, item) {
  // #2289: also stamps an hourly frequency's refill time (frequency-refill.mjs); a per-day use is spent exactly as before.
  const spend = frequencySpendUpdate(item, game.time?.worldTime);
  if (spend) await item.update(spend);
  if (def.id === "golden-luck") {
    const formula = /\[\[\/gmr (\d+d\d+) #Recharge/.exec(item?.system?.description?.value ?? "")?.[1] ?? "1d4";
    await setAbilityRecharge(combat, reactor.id, actionItemSlug(item), formula);
  }
}

/**
 * #1612: commits an Unveil Secret reveal that already shaped a check's one chat
 * card. `c` is the card's `unveilSecretReveal` flag. Active GM only (the caller
 * checks). The marker is ended whenever the commit arrives (the lower roll
 * already happened); the dragon's reaction is spent only if it still has one.
 * Returns true when the reaction was spent now, false when it was already spent
 * or the record is stale (nothing is spent or announced twice).
 */
export async function commitUnveilSecretReveal(combat, c) {
  const members = Array.from(combat?.combatants ?? []);
  const dragon = members.find((m) => m.id === c?.dragonId);
  const roller = members.find((m) => m.id === c?.rollerId);
  if (!dragon || combat.round !== c.round) return false;
  try {
    const marker = roller?.actor?.items?.get?.(c.markerId);
    if (marker) await marker.delete();
  } catch (err) {
    console.warn(`${MODULE_ID} | #1612: could not end the Unveil Secret effect:`, err?.message ?? err);
  }
  if (getReactionUsed(combat, dragon.id, combat.round)) return false;
  await markReactionUsed(combat, dragon.id, combat.round);
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.UnveilSecretRevealChat", {
      name: esc(dragon.name),
      target: esc(roller?.name ?? "the creature"),
    }),
  });
  return true;
}

/** #960: a save-reaction GM-confirm card for a save the system rolled (a
 * player's spell against an agent-controlled creature) at a table with a
 * human GM. Uses #931's pending-reaction record and the same Use/No buttons;
 * `answerSaveReaction` finishes it. */
export async function postSaveReactionConfirmCard(combat, chosen, saver, decision, event, messageId) {
  const { reactor, def } = chosen;
  const confirmId = foundry.utils.randomID();
  await updatePendingReactionMap(combat, confirmId, {
    kind: def.kind,
    defId: def.id,
    reactorId: reactor.id,
    attackerId: null,
    round: combat.round,
    status: "pending",
    save: { saverId: saver.id, messageId, event, saverIsAllyOfReactor: chosen.ctx.saverIsAllyOfReactor },
    ctx: {},
  });
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content =
    game.i18n.format("PF2EDC.Dungeon.Combat.SaveReactionConfirmCard", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      saver: esc(saver.name),
      result: esc(SAVE_OUTCOME_LABELS[event.outcome] ?? event.outcome),
    }) +
    `<div class="pf2edc-reaction-confirm">` +
    `<button type="button" data-pf2edc-reaction="accept">${esc(game.i18n.format("PF2EDC.Dungeon.Combat.ReactionConfirmUse", { reaction: def.label }))}</button>` +
    `<button type="button" data-pf2edc-reaction="decline">${esc(game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionConfirmDecline"))}</button>` +
    `</div>` +
    reactionGmNoteHtml(reactionDecisionNote(decision));
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    flags: { [MODULE_ID]: { reactionConfirm: { combatId: combat.id, confirmId } } },
  });
  return { confirmPending: true, confirmId };
}

/** The `conditionIncoming` options for a harmful `conditionSlug` about to be
 * applied to `reactor` itself (Slough Skin is self-only). */
export function collectConditionReactionOptions(combat, reactor, conditionSlug) {
  if (!isHarmfulCondition(conditionSlug)) return [];
  if (!reactor?.getFlag?.(MODULE_ID, "agentControlled")) return [];
  if (reactor.isDefeated || !reactor.actor || reactor.actor.type === "character" || !reactor.token) return [];
  if (getReactionUsed(combat, reactor.id, combat.round)) return [];
  const options = [];
  for (const { def, item } of reactionItemsFor(reactor.actor)) {
    if (!def.triggers.includes("conditionIncoming")) continue;
    const frequency = item.system?.frequency;
    if (frequency && !(frequency.value > 0)) continue;
    options.push({ reactor, def, ctx: { item, subject: reactor, conditionSlug } });
  }
  return options;
}

export async function postConditionConfirmCard(combat, chosen, reactor, decision, item) {
  const { def } = chosen;
  const confirmId = foundry.utils.randomID();
  await updatePendingReactionMap(combat, confirmId, {
    kind: def.kind,
    defId: def.id,
    reactorId: reactor.id,
    attackerId: null,
    round: combat.round,
    status: "pending",
    condition: { itemUuid: item.uuid, conditionSlug: chosen.ctx.conditionSlug },
    ctx: {},
  });
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content =
    game.i18n.format("PF2EDC.Dungeon.Combat.ConditionReactionConfirmCard", {
      name: esc(reactor.name),
      reaction: esc(def.label),
      condition: esc(chosen.ctx.conditionSlug),
    }) +
    `<div class="pf2edc-reaction-confirm">` +
    `<button type="button" data-pf2edc-reaction="accept">${esc(game.i18n.format("PF2EDC.Dungeon.Combat.ReactionConfirmUse", { reaction: def.label }))}</button>` +
    `<button type="button" data-pf2edc-reaction="decline">${esc(game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionConfirmDecline"))}</button>` +
    `</div>` +
    reactionGmNoteHtml(reactionDecisionNote(decision));
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    flags: { [MODULE_ID]: { reactionConfirm: { combatId: combat.id, confirmId } } },
  });
  return { confirmPending: true, confirmId };
}

/** #1675: Undying Myth cancels the defeat before any reaction runs; no
 * reaction is spent and `deathHandledRounds` is untouched. Never throws. */
export async function runFreeDeathCancels(combat, target, opts) {
  try {
    const offer = await freeDeathCancelOffer(target, opts);
    if (!offer) return { cancelled: false };
    if (offer.neverFall) return await useNeverFall(target.actor, target.name, game.time?.worldTime ?? 0);
    if (offer.mistEscape) return { cancelled: false, mistEscape: offer }; // #2127: started by the seam, which owns the Turn to Mist runner
    return await useUndyingMyth(target.actor, target.name);
  } catch (err) {
    console.error(`${MODULE_ID} | #1675: free death cancel failed:`, err?.message ?? err);
    return { cancelled: false };
  }
}

/** #959: a pending Self-Destruct must detonate or be cancelled before the
 * combat can resolve, even once every hostile is defeated. */
export function hasPendingBlasts(combat) {
  return pendingBlastsOf(combat).length > 0;
}

export async function removePendingBlast(combat, blastId) {
  await combat.setFlag(
    MODULE_ID,
    "pendingBlasts",
    pendingBlastsOf(combat).filter((b) => b.id !== blastId),
  );
}

/** Grid cells currently occupied by an undestroyed cover item (#96) on this
 * combat's scene — a hazard actor cover-items.mjs's spawnCoverItems flagged
 * `flags["pf2e-dungeon-crawl"].coverItem` at spawn time, filtered to ones that still have HP
 * (a destroyed cover item no longer blocks a line of fire, whatever state
 * its token/actor happen to still be in on the scene). */
export function activeCoverCells(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  return livingCoverTokens(combat).map((t) => tokenCell(t, gridSize));
}

/** Footprints of every living cover item (#567) -- impassable and
 * unlandable for AI combat movement. */
export function livingCoverFootprints(combat, gridSize) {
  return livingCoverTokens(combat).map((t) => footprint(t, gridSize));
}

/**
 * #1452: the `{ origin, shape }` an area-effect call site passes as
 * `options.area` / `descriptor.area`, or undefined (no bonus) when the shape
 * is unknown or its origin cell cannot be found. `ctx` is the candidate's
 * `{ centerType, centerId }`: a burst is centered on the combatant `centerId`.
 */
export function saveAreaFor(combat, caster, shape, ctx) {
  try {
    const gridSize = combat?.scene?.grid?.size ?? 100;
    const casterCell = caster?.token ? tokenCell(caster.token, gridSize) : null;
    let burstCenter = null;
    if (shape === "burst" && ctx?.centerId) {
      const center = Array.from(combat?.combatants ?? []).find((c) => c.id === ctx.centerId);
      const centreToken = ctx.centerTokenId ? segmentTokensOf(center).find((t) => t?.id === ctx.centerTokenId) : null; // #4486: the segment the burst was centred on (a troop's later segment), else the primary
      if (centreToken ?? center?.token) burstCenter = tokenCell(centreToken ?? center.token, gridSize);
    }
    const origin = areaOriginFor(shape, { burstCenter, casterCell });
    return origin ? { origin, shape } : undefined;
  } catch {
    return undefined;
  }
}

/** #1421: the swallow record for `combatantId`, or null. */
export function swallowRecordOf(combat, combatantId) {
  return readSwallows(combat)[combatantId] ?? null;
}

/** #1701: the vocabulary entries of an offered choose-one ability: one per option (the option key rides in `effect`). */
export function chooseOneEntries(combat, combatant, item, { entry, target, targetId, options }) {
  const targetName = target.name ?? target.actor?.name ?? targetId;
  return options.map((option) => ({
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "chooseOne", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: entry.frequency === "item" ? selfEffectFrequencyLabel(item.system?.frequency) : null,
    targetId, affectedIds: [targetId], effect: option.key, entryKey: entry.key,
    summary: describeChooseOne(entry, option, { targetName }),
  }));
}

/** #1700: the vocabulary entry for an offered weapon rider (family `weaponRider`). */
export function weaponRiderEntry(combatant, item, { entry, breathName }) {
  const summary = entry.family === "breach"
    ? `${item.name}: until the end of the turn the weapon deals an extra 2d6 damage, its type rolled once on a d20 (${describeBreachTable(entry.table)})`
    : entry.family === "volcanicPurge"
      ? `${item.name}: if the next action is ${breathName}, each creature that fails its save also takes ${entry.purge.persistentFormula} persistent ${entry.purge.persistentType} damage and a -10 ft Speed penalty while it burns (use it, then ${breathName}, as the very next action)`
      : `${item.name}: gains its effect (the weapon's extra damage and traits)`;
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "weaponRider", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: entry.frequency === "item" ? selfEffectFrequencyLabel(item.system?.frequency) : null,
    targetId: null, affectedIds: [combatant.id], summary,
  };
}

/** #2023: the vocabulary entry for one offered grabbed-creature save target (family `grabSave`). */
export function grabSaveVocabularyEntry(item, { entry, target }) {
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "grabSave", cost: entry.variant?.cost ?? 1, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: target.id, affectedIds: [target.id],
    summary: describeGrabSaveOffer(entry, target.name ?? target.actor?.name ?? target.id),
  };
}

/** #1684: the vocabulary entry for one offered drain victim (family `drain`). */
export function drainVocabularyEntry(item, { entry, target, grabbed }) {
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "drain", cost: 1, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: target.id, affectedIds: [target.id],
    summary: describeDrainOffer(entry, target.name ?? target.actor?.name ?? target.id, { grabbed }),
  };
}

/**
 * #1760 Task 3: the facts allyAudience reads for each of the caster's standing allies (the same side as
 * combatantAllies): `canHear` / `understands` through #1758's hearsAndUnderstands inputs (the caster's silenced
 * and the ally's deafened state, shared language) within the entry's audienceRangeFeet, `canSee` within that
 * range with a wall-aware line and no blinded condition, plus the standing flags. `marks` is the foe token uuids
 * this ability+caster already marks on the ally.
 */
export function markedAllyFacts(combat, combatant, entry) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const rangeFeet = entry.audienceRangeFeet ?? 30;
  const caster = combatant.actor;
  return combatantAllies(combat, combatant).filter((c) => c.actor && c.token).map((c) => {
    const distanceFeet = nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    const base = {
      distanceFeet, rangeFeet, userSilenced: actorIsSilenced(caster), userLanguages: caster?.system?.details?.languages?.value ?? null,
      allyDeafened: c.actor.conditions == null ? null : actorIsDeafened(c.actor),
      allyLanguages: c.actor.system?.details?.languages?.value ?? null,
    };
    return {
      id: c.id, combatant: c,
      canHear: hearsAndUnderstands({ ...base, understand: false }),
      understands: hearsAndUnderstands({ ...base, understand: true }),
      canSee: distanceFeet <= rangeFeet && !actorHasCondition(c.actor, "blinded") && combatantsSee(combat, combatant, c),
      unconscious: actorHasCondition(c.actor, "unconscious"), dying: actorHasCondition(c.actor, "dying"), defeated: c.isDefeated === true,
      marks: markEffectsToRemove(c.actor.itemTypes?.effect ?? [], entry.abilitySlug, combatant.id).map((e) => e.flags?.[MODULE_ID]?.markTargetTokenUuid),
    };
  });
}

/** #1761: the vocabulary entry for one offered foe set of a check-and-debuff ability (family `checkVsDc`). */
export function checkAbilityEntry(item, { entry, targets }) {
  const names = targets.map((t) => t.name ?? t.actor?.name ?? t.id);
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "checkVsDc", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: targets[0].id, affectedIds: targets.map((t) => t.id), entryKey: entry.key, // #4549: which row (an ally and a foe row share an item)
    checkKind: entry.check?.kind ?? null, targetMode: entry.targets?.mode, effectOnTarget: entry.effectOnTarget, // #3491: what the troop filter reads
    summary: describeCheckEntry(entry, names),
  };
}

/** #1760: the vocabulary entry for one offered foe of a marked-target ability (family `markedTarget`). */
export function markedTargetEntry(item, { entry, target, audience = [] }) {
  const foeName = target.name ?? target.actor?.name ?? target.id;
  const how = { hear: "hear", see: "see", hearOrSee: "hear or see" }[entry.allyEffect?.audience] ?? "hear";
  const names = audience.map((a) => a.name ?? a.actor?.name ?? a.id).join(", ");
  const sharing = audience.length ? `; allies who ${how} you: ${names}` : "";
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "markedTarget", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: target.id, affectedIds: [target.id],
    summary: entry.selfGains === false
      ? `${item.name}: marks ${foeName} for allies who ${how} you: ${names}`
      : `${item.name}: marks ${foeName}${entry.riders?.includes("demoralize") ? " and attempts to Demoralize it" : ""}${sharing} (the bonuses and penalties apply to ${foeName} only)`,
  };
}

/**
 * #1744: the gate facts of `combatant`'s actor for `entry`: its items and silver (npc-gated-self.mjs reads them),
 * the terrain it needs (a terrain gate: its own `withinSquares` ring; Wallow's amounts: its own cells only, a
 * neighbouring Region is not "in" the area), the room tags (the token's `flags.pf2e-dungeon-crawl.terrain`, which
 * #1393's encounter placement writes as "mud" for a swamp room), and whether it is inside the entry's immunity window.
 */
export function readGateFacts(combat, combatant, entry = null, item = null) {
  const items = combatant?.actor?.items;
  const list = Array.isArray(items) ? items : Array.isArray(items?.contents) ? items.contents : null;
  const squares = entry?.gate?.kind === "terrain" ? entry.gate.withinSquares : entry?.amounts ? 0 : null;
  const tokenDoc = combatant?.token?.document ?? combatant?.token;
  return {
    ...gateFactsFromItems(list),
    terrainKinds: squares === null ? null : terrainKindsAround(combat, combatant, squares),
    roomTags: roomTagsFromFlag(tokenDoc?.flags?.[MODULE_ID]?.terrain),
    immune: entry?.immunityMinutes && item ? hasAbilityImmunity(combatant?.actor, actionItemSlug(item)) : false,
    stanceLive: entry?.stance === true && ownEffectLive(combatant?.actor?.itemTypes?.effect, entry), // #2272
    stacks: entry?.stacks ? liveStacks(combatant?.actor?.itemTypes?.effect, entry) : null, // #2266
  };
}

/** #1748: the vocabulary entry for one offered option of a cast-with-ability ability (family `castWithAbility`): its own name and slug, the option key as `effect`. */
export function castWithAbilityEntry(item, { entry, option }) {
  return {
    itemId: item.id, slug: `${actionItemSlug(item)}-${option.key}`, name: option.label, family: "castWithAbility", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: null, affectedIds: [], effect: option.key, entryKey: entry.key,
    summary: describeOption(entry, option),
  };
}

/** #1744: the vocabulary entry for an offered gated self ability (family `gatedSelf`). */
export function gatedSelfEntry(item, { entry }) {
  const does = [
    entry.amounts ? `gains ${entry.amounts.base} temporary HP (${entry.amounts.enhanced} in ${[...entry.enhancedWhen.terrain, ...entry.enhancedWhen.roomTags].join(", ")}), then flat-checks to recover from one persistent ${entry.persistentRecovery?.types.join("/")} effect` : entry.effectUuid ? "gains its effect" : null,
    entry.heal ? `regains ${entry.heal} HP` : null,
    entry.immunityMinutes ? `then immune for ${entry.immunityMinutes} minutes` : null,
  ].filter(Boolean).join(" and ");
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "gatedSelf", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId: null, affectedIds: [],
    summary: `${item.name}: ${[describeGate(entry), does].filter(Boolean).join(", then ")}`,
  };
}

/** #1687: the vocabulary entry for an offered nearby-creature ability (family `nearbyCreature`). */
export function nearbyCreatureEntry(item, { entry, hit, count }) {
  const targetId = entry.rider ? hit.id : null;
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "nearbyCreature", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
    targetId, affectedIds: targetId ? [targetId] : [],
    summary: describeNearbyEntry(entry, item.name, hit, count),
  };
}

/** #1702: the vocabulary entry for an offered Fungal Possession (family `fungalPossession`). */
export function fungalPossessionEntry(item, { entry }) {
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "fungalPossession", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
    summary: `${item.name}: regains ${entry.healFormula} HP and moves into the space of the target it just killed`,
  };
}

/** #1688: the vocabulary entry for an offered event-history ability (family `eventHistory`). */
export function eventHistoryEntry(combat, combatant, item, { entry, targetId, damagedIds, victimIds }) {
  const who = (id) => { const c = combatantById(combat, id); return c?.name ?? c?.actor?.name ?? id; };
  const parts = [];
  if (entry.effect) parts.push(entry.rider?.kind === "allyEffect" ? `gives ${who(targetId)} its effect` : "gains its effect");
  if (entry.tempHp) parts.push(`${entry.tempHp} temporary HP`);
  if (entry.heal?.perDamaged && victimIds) parts.push(`regains ${entry.heal.perDamaged * victimIds.length} HP (${entry.heal.perDamaged} per victim drained)`); // #2799
  else if (entry.heal?.perDamaged) parts.push(`regains ${entry.heal.perDamaged * damagedIds.length} HP (${entry.heal.perDamaged} per creature damaged, the excess as temporary HP)`);
  else if (entry.heal) parts.push(`regains ${entry.heal.formula} HP`);
  if (entry.damage) parts.push(`deals ${who(targetId)} minimum Strike damage`);
  const r = entry.rider;
  if (r?.kind === "condition" && r.targets === "damaged") parts.push(`each damaged victim (${(victimIds ?? []).map(who).join(", ")}) becomes ${r.slug} ${r.value}`); // #2799
  else if (r?.kind === "condition") parts.push(`${who(targetId)} becomes ${r.slug} ${r.value}${r.endsOnHealing ? " until it receives healing" : ""}`);
  if (r?.kind === "healConditions") parts.push(`removes ${r.remove.join(" and ")}${r.reduce ? ` and lowers ${r.reduce.slug} by ${r.reduce.by}` : ""}`);
  if (r?.kind === "saveOutcomes") {
    const fail = r.outcomes.failure;
    parts.push(`${who(targetId)} makes a DC ${r.dc} ${r.save} save; on a failure it becomes ${fail.condition.slug} ${fail.condition.value}${fail.heal ? ` and the user regains ${fail.heal} HP` : ""}`);
  }
  return {
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: "eventHistory", cost: entry.cost, traits: featGatingTraits(item),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: selfEffectFrequencyLabel(entry.frequency),
    targetId, affectedIds: targetId ? [targetId] : (victimIds ?? []),
    summary: `${item.name}: ${parts.join("; ")}`,
  };
}

/** #1421: read-modify-write of the swallow records. `mutate(records)` edits a
 * copy. A removal unsets the flag first (a merge would keep the removed key). */
export async function writeSwallows(combat, mutate, { unset = false } = {}) {
  const before = readSwallows(combat);
  const next = { ...before };
  mutate(next);
  if (unset) await combat.unsetFlag?.(MODULE_ID, SWALLOWS_FLAG);
  await combat.setFlag(MODULE_ID, SWALLOWS_FLAG, next);
}

/**
 * #1421: narrows an AI combatant's opponent list around Swallow Whole. A
 * swallowed AI creature may target only its swallower; a swallower never
 * targets a creature it has swallowed. Player-controlled creatures are left
 * alone (the GM adjudicates).
 */
export function swallowTargetScope(combat, combatant, opponents) {
  if (!combatant?.getFlag?.(MODULE_ID, "agentControlled")) return opponents;
  const swallows = readSwallows(combat);
  const own = swallows[combatant.id];
  if (own) return opponents.filter((c) => c.id === own.swallowerId);
  const held = new Set(Object.entries(swallows).filter(([, r]) => r?.swallowerId === combatant.id).map(([id]) => id));
  return held.size ? opponents.filter((c) => !held.has(c.id)) : opponents;
}

/**
 * #1421: puts every creature swallowed by `swallower` in the swallower's cell
 * at its elevation, `{ teleport: true }` like every scripted placement (#141).
 * Runs after every walk; never throws.
 */
export async function followSwallowed(combat, swallower) {
  try {
    const held = Object.entries(readSwallows(combat)).filter(([, r]) => r?.swallowerId === swallower?.id);
    if (!held.length || !swallower?.token) return;
    for (const [id] of held) {
      const victim = Array.from(combat.combatants ?? []).find((c) => c.id === id);
      if (!victim?.token) continue;
      const to = { x: swallower.token.x, y: swallower.token.y, elevation: Number(swallower.token.elevation) || 0 };
      if (victim.token.x === to.x && victim.token.y === to.y && (Number(victim.token.elevation) || 0) === to.elevation) continue;
      try {
        await placeToken(victim.token, to);
      } catch (err) {
        console.error(`${MODULE_ID} | #1421: moving ${victim.name} with its swallower failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1421: following swallowed creatures failed:`, err?.message ?? err);
  }
}

/** Whom a plain Stride of `combatant` would bring along (the captive's name),
 * or null: no live grab, no permitting carry ability, or a blocked move. */
export function carriedNameFor(combat, combatant, mode = "land", via = null) {
  const cp = carryPlanFor(combat, combatant, mode, via);
  if (!cp || !cp.allowance.carry || cp.blocked) return null;
  // #1865: every creature the move brings along, by name.
  return cp.grabs.filter((g) => g.allowance.carry).map((g) => g.grab.target.name ?? "the captive").join(", ");
}

/**
 * #1591: a parse-shaped descriptor for a reviewed `moveThenUse` ability (the Totum Font's Brilliance of Flame):
 * a plain fixed-distance move whose plan carries `thenUse`, the free use that follows it. Null for a drifted
 * text, a non-action item, an unmet attunement (the actor's roll options must hold `requiresRollOption`; an
 * unreadable list never does) or an actor with no Speed for the move's mode. Sync: the table must be loaded.
 */
export function fireMoveDescriptor(combat, combatant, item) {
  if (!item) return null;
  if (item.system?.actionType?.value !== "action") return null;
  const entry = fireEntryFor(item, getFireTable());
  if (entry?.family !== "moveThenUse" && entry?.family !== "moveThenStrike") return null;
  let options = null;
  try {
    options = combatant.actor?.getRollOptions?.() ?? null;
  } catch {
    options = null;
  }
  if (entry.requiresRollOption && !attunementMet(options, entry.requiresRollOption)) return null;
  if (!(moverSpeedsOf(combatant.actor)[entry.move.mode] > 0)) return null;
  const cost = Number(item.system?.actions?.value);
  if (!(cost >= 1 && cost <= 3)) return null;
  return {
    cost,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: [entry.move.mode], speedFactor: 1, repeat: 1, fixedFeet: entry.move.feet, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: entry.family === "moveThenStrike" ? { limbs: [entry.strike.limb], timing: "end" } : null, jump: false,
      // #1980: Tempest Charge's Strike is at "a creature it hasn't attacked this turn".
      ...(entry.family === "moveThenStrike" && entry.strike.notAttackedThisTurn ? { notAttackedThisTurn: true } : {}), suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, pathDamage: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null, strikeDamageBonus: null,
      ...(entry.family === "moveThenUse" ? { thenUse: { itemSlug: entry.then.itemSlug, cost: entry.then.cost } } : {}),
    },
  };
}

/** `budget` (npcMoveBudget's `{ mode, squares, feet }`) as a carrying
 * `combatant` could really move: a carry ability's Speed fraction applied
 * (`floor(squares x speedFraction)`), `null` when nothing is left or when the
 * Fly restriction forbids the move. An unencumbered or non-carrying mover's
 * budget is returned unchanged. */
export function carryCappedBudget(combat, combatant, budget, via = null) {
  if (!budget) return budget;
  const cp = carryPlanFor(combat, combatant, budget.mode, via);
  if (!cp) return budget;
  if (cp.blocked) return null;
  const fraction = cp.allowance.carry ? cp.allowance.speedFraction : 1;
  if (!(fraction < 1)) return budget;
  const squares = Math.floor(budget.squares * fraction);
  if (squares <= 0) return null;
  return { ...budget, squares, feet: Math.round((budget.feet / budget.squares) * squares) };
}

/**
 * #1385: the move-time replacement for `releaseGrab`. When the mover's
 * reviewed carry ability permits this `mode` move (carryAllowance), the grab
 * is kept: a `carry` block is written on the record (the elevation to restore,
 * kept from an earlier carry move), Encumbered is applied through the native
 * condition where the entry says so and the actor does not already have it,
 * and the result is `{ carrying: true, maxSquares }` -- `maxSquares` is
 * `floor(speedSquares x speedFraction)` when the entry slows the carrier and
 * `speedSquares` is given, else null. Anything else releases the grab as
 * before and returns `{ carrying: false, maxSquares: null }`. Never throws.
 */
export async function beginCarryOrRelease(combat, combatant, mode, { speedSquares = null, via = null } = {}) {
  const release = async () => {
    await releaseGrab(combat, combatant);
    return { carrying: false, maxSquares: null };
  };
  try {
    await ensureCarryTable(combat, combatant);
    const cp = carryPlanFor(combat, combatant, mode, via);
    if (!cp?.allowance.carry) return await release();
    const { key, allowance } = cp;
    // #1865: a creature the ability does not permit is released as a plain move releases it (RAW: the
    // grab ends when the grabber moves away); the permitted ones stay held and come along.
    const carried = cp.grabs.filter((g) => g.allowance.carry);
    for (const g of cp.grabs) if (!g.allowance.carry) await releaseGrab(combat, combatant, { targetId: g.grab.target.id });
    const prior = grabEntriesOf(combat, combatant.id).find((e) => e.carry?.encumberedApplied === true)?.carry ?? {};
    let encumberedApplied = prior.encumberedApplied === true;
    const alreadyEncumbered = troopHasCondition(combatant.actor, "encumbered");
    if (allowance.encumbered && !encumberedApplied && !alreadyEncumbered) {
      try {
        await combatant.actor.increaseCondition("encumbered");
        encumberedApplied = true;
      } catch (err) {
        console.error(`${MODULE_ID} | #1385: applying Encumbered failed:`, err?.message ?? err);
      }
    }
    for (const { grab, allowance: own } of carried) {
      const before = grab.record.carry ?? {};
      const restoreElevation = Number.isFinite(before.restoreElevation) ? before.restoreElevation : Number(grab.target.token?.elevation) || 0;
      await setGrabCarry(combat, combatant.id, { mode: key, restoreElevation, encumberedApplied, encumbering: own.encumbered === true }, { targetId: grab.target.id });
    }
    const maxSquares = speedSquares != null && allowance.speedFraction < 1 ? Math.floor(speedSquares * allowance.speedFraction) : null;
    return { carrying: true, maxSquares };
  } catch (err) {
    console.error(`${MODULE_ID} | #1385: carry check failed; releasing the grab:`, err?.message ?? err);
    return await release();
  }
}

/**
 * #1027: `plan` cut back to its last step that ends more than `squares` from
 * every foe (Chebyshev, footprint-aware) and is not occupied, or `null` when
 * no step qualifies. Moves nothing.
 */
export function trimStepsToFoeFreeEnd(combat, combatant, plan, squares, gridSize) {
  const foes = combatantOpponents(combat, combatant);
  const moverFootprint = footprint(combatant.token, gridSize);
  const steps = plan.waypoint.steps;
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const at = positionAt(steps[i], combatant.token, gridSize);
    if (cellOccupied(steps[i], plan.occupants, moverFootprint)) continue;
    if (foes.some((f) => chebyshevSquares(at, f.token, gridSize) <= squares)) continue;
    return { ...plan, waypoint: { ...plan.waypoint, steps: steps.slice(0, i + 1), cell: steps[i] } };
  }
  return null;
}

// --- #973: terrain- and elevation-aware movement ---------------------------

/**
 * `(cell) => cost` for `combatant` moving in `mode`, or `undefined` when the
 * scene has no terrain (the literal no-cost-function path, so pathing is
 * unchanged). Any failure building it falls back to no terrain.
 */
export function buildMoverCellCost(combat, combatant, mode) {
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const ctx = makeTerrainContext(combat.scene, gridSize);
    if (!ctx) return undefined;
    const elevation = moveElevationFor(mode, combatant.token?.elevation);
    return buildCellCost(ctx, mode, combatant.actor, elevation, {
      tokenId: combatant.token?.id ?? null,
      footprint: footprint(combatant.token, gridSize),
      startCell: tokenCell(combatant.token, gridSize), // #1843: a forbidden zone the mover stands in may be left
      // #1702: an enemy-only zone costs a mover that is on the opposing side of the zone's source token.
      isEnemyOf: (sourceTokenId) => {
        const source = Array.from(combat.combatants ?? []).find((c) => (c.token?.id ?? c.tokenId) === sourceTokenId);
        return source ? !sameSideAs(combat, combatant, source) : true;
      },
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #973: terrain context failed; pathing without terrain:`, err?.message ?? err);
    return undefined;
  }
}

/** #1843: the `accept` predicate a spawn's free-spot search also honours, or undefined with no forbidden zones to avoid. */
export function forbiddenSpotAccept(combat, token) {
  const isForbidden = forbiddenCellChecker(combat, token);
  return isForbidden ? (spot) => !isForbidden(spot, { gw: spot.gw ?? 1, gh: spot.gh ?? 1 }) : undefined;
}

/**
 * Sets the mover's token elevation for a move in `mode`: raised for Fly,
 * reset to 0 for anything else (landing). Writes nothing when it is already
 * right; a failed write is reported to the GM and the move proceeds at the
 * previous elevation.
 */
export async function setMoverElevation(combatant, mode) {
  const token = combatant?.token;
  if (!token) return;
  if (mode === "fly") await markFlew(combatant.actor, combatant.combat ?? globalThis.game?.combat); // #3256: a Fly action this turn, so the end-of-turn fall does not apply
  const current = Number(token.elevation) || 0;
  const wanted = moveElevationFor(mode, current);
  if (wanted === current) return;
  try {
    await token.update({ elevation: wanted });
  } catch (err) {
    console.error(`${MODULE_ID} | #973: setting elevation failed:`, err?.message ?? err);
    globalThis.ui?.notifications?.warn?.(`${combatant.name ?? "A creature"}: could not set elevation to ${wanted} ft; moving at ${current} ft.`);
  }
}

/** The ready melee Strikes a movement ability's Strike may use: the named
 * limb(s) ("talon", "beak or talon"), or every ready melee Strike when the
 * text names none ("makes a Strike", "makes a melee Strike"). */
export function npcMoveStrikeActions(actor, limbs, gridDistanceFt, { ranged = false, named = false } = {}) {
  // #2317: Rocketing Strafe's slide pistol Strike: the ready ranged Strikes, their reach the first range increment.
  // #3056: a plan that names its Strikes (Darting Flurry's "harrow card", a melee item with the thrown-20 trait, which
  // pf2e gives a range increment of 20) matches every ready Strike by name, not only the ones with no range.
  const pool = ranged || named ? (actor?.system?.actions ?? []).filter((a) => strikeUsable(a) && (named || isRangedStrike(a))) : readyMeleeStrikeActions(actor);
  const melee = pool.map((a) => ({
    slug: a.item?.slug ?? a.slug ?? a.label,
    label: a.label,
    reachSquares: actionReachSquares(a, gridDistanceFt),
  }));
  if (!limbs?.length) return melee;
  const out = [];
  for (const limb of limbs) {
    const matched = matchMultiStrikeActionSlug(limb, melee);
    if (matched && !out.includes(matched)) out.push(matched);
  }
  return out;
}

/** The first of `actions` that can hit `target` with `mover` standing on
 * `cell`: in reach (footprint-aware) and a clear line (#91), or null. */
export function npcMoveStrikeFrom(combat, mover, target, cell, actions, gridSize) {
  if (!target?.token) return null;
  const position = positionAt(cell, mover.token, gridSize);
  const distance = chebyshevSquares(position, target.token, gridSize);
  const action = actions.find((a) => distance <= a.reachSquares + REACH_EPSILON);
  if (!action) return null;
  return hasLineOfSight(combat, position, target.token) ? action : null;
}

/** #986: who a Trample may pass through (`eligible`: still-alive hostile
 * creatures at or below `maxSize`, as `{ id, footprint }`) and who blocks it
 * (`blockers`: allies, neutrals and larger hostiles -- the reverse of
 * movementBlockedEdges, which blocks every hostile and no ally). Read from
 * live state, so a creature whose disposition flipped is re-classified. */
export function trampleParties(combat, combatant, maxSize, gridSize) {
  const forces = readForces(combat);
  const eligible = [];
  const blockers = [];
  // #1385: a creature the trampler carries along is neither run over nor in the way.
  const carried = carryPlanFor(combat, combatant, "land");
  const carriedId = carried?.allowance.carry ? carried.grab.target.id : null;
  for (const c of combatantOpponents(combat, combatant)) {
    if (c.id === carriedId) continue;
    // #4432: a troop is on the grid with every segment token: each one is run over or blocks (the lead alone was tested before)
    const tokens = troopTokens(c);
    const parts = tokens.length > 1 ? tokens.map((t) => ({ segmentTokenId: t.id, fp: footprint(t, gridSize) })) : [{ fp: footprint(c.token, gridSize) }];
    const hostile = forces || sideCombatant(combat, c).token.disposition !== 0; // #3289
    for (const part of parts) {
      if (hostile && sizeAtMost(c.actor?.system?.traits?.size?.value, maxSize)) eligible.push({ id: c.id, ...(part.segmentTokenId != null ? { segmentTokenId: part.segmentTokenId } : {}), footprint: part.fp });
      else blockers.push(part.fp);
    }
  }
  const partners = new Set([...mountPartnerIds(combatant), ...unitedPartnerIds(combat, combatant)]); // #1069: not its own mount; #3985: nor its united companion
  for (const c of combatantAllies(combat, combatant)) if (!partners.has(c.id)) for (const t of troopTokens(c).length ? troopTokens(c) : [c.token]) blockers.push(footprint(t, gridSize)); // #4432: every segment of an allied troop
  return { eligible, blockers };
}

/**
 * #1743: what a reviewed teleport does after the move: the heal (Forest Step always; Shadow Step only on its
 * 2-action variant) through the self-heal path, and the granted effect (Ride the Moonbeams' fly Speed) created
 * like a timed self-state: marked `timedSelfState` and NOT `agentSelfEffect`, so the combat-end sweep leaves
 * it to its own expiry, which lands the creature (settleTimedSelfState). Failures are GM notes, never thrown.
 */
export async function applyTeleportExtras(combat, combatant, item, plan, candidate) {
  const x = plan.extras;
  const notes = [];
  if (x.heal && (!x.healAtCost || candidate.variant === "heal")) {
    const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: x.heal } });
    notes.push(heal.performed ? `${item.name}: heals ${heal.healed} HP` : `${item.name}: the ${x.heal} heal did not apply`);
  }
  if (x.grantEffect && x.effectUuid) {
    try {
      const effect = await fromUuid(x.effectUuid);
      if (typeof effect?.toObject !== "function") throw new Error("the effect could not be resolved");
      const source = agentSelfEffectSource(combatant, item, effect);
      source.flags = { ...source.flags, [MODULE_ID]: { timedSelfState: { entryKey: x.entryKey, endsAtRound: combat.round + 1, startElevation: Number(combatant.token?.elevation) || 0 } } };
      if (!(await createCopiesOnEachSegment(combatant, source)).ok) throw new Error("the creature dropped the effect"); // #3445: every troop segment; an immune creature resolves []
    } catch (err) {
      console.error(`${MODULE_ID} | #1743: applying ${item.name}'s effect failed:`, err?.message ?? err);
      notes.push(`${item.name}: could not apply its fly Speed effect.`);
    }
  }
  return { gmNote: notes.join("\n") || null };
}

/** #1980: the ids of the creatures `combatantId` has made a Strike against this turn (the #933 Strike log: every
 * executed Strike action's records, the Strike-plus and move-Strike abilities included), for "a creature it hasn't
 * attacked this turn". The log keeps its last 8 Strikes, and a spell attack or a non-Strike attack is not in it. */
export function attackedThisTurnIds(combat, combatantId) {
  return new Set(getTurnStrikeLog(combat, combatantId).map((r) => r?.targetId).filter((id) => id != null));
}

export async function appendTurnStrikeLog(combat, combatantId, records) {
  if (!records?.length) return;
  const current = getTurnStrikeLog(combat, combatantId);
  await combat.setFlag(MODULE_ID, "agentStrikeLog", {
    combatantId,
    round: combat.round,
    records: [...current, ...records].slice(-8),
  });
}

/** #933: the ready Strike actions a shape may use: the named limb (a
 * melee or ranged Strike), or -- `limb` null, "makes a melee Strike" --
 * every ready melee Strike. `{ slug, label, reachSquares, action }`. */
export function readyNpcStrikes(actor, gridDistanceFt) {
  return (actor?.system?.actions ?? [])
    .filter((a) => strikeUsable(a))
    .map((a) => ({
      slug: a.item?.slug ?? a.slug ?? a.label,
      label: a.label,
      reachSquares: actionReachSquares(a, gridDistanceFt),
      action: a,
      melee: isMeleeStrikeAction(a),
    }));
}

export function inStrikeReach(combat, combatant, target, squares, gridSize) {
  if (!target?.token) return false;
  // #4435: reach AND line of sight from the SAME pair of segments (a troop reaches from its nearest segment on each end; a non-troop is one pair, as before).
  return segmentsInReach(combatant, target, { squares, gridSize, measure: chebyshevSquares, seesFrom: (a, b) => hasLineOfSight(combat, a, b), epsilon: REACH_EPSILON }).length > 0;
}

/**
 * #4435: of `tokens` (a troop's segment tokens), the ones from which `action` reaches `target` and sees it (some segment of the target within the action's reach, with a clear line).
 * `strikeOrigin` takes it as `reachingTokens`, so a troop's Strike is rolled only from a segment that can make it.
 */
export function strikeReachingTokens(combat, action, tokens, target, gridSize, gridDistanceFt) {
  const squares = actionReachSquares(action, gridDistanceFt);
  const targets = segmentTokensOf(target);
  return tokens.filter((a) => targets.some((b) => chebyshevSquares(a, b, gridSize) <= squares + REACH_EPSILON && hasLineOfSight(combat, a, b)));
}

/** #4450: `nearestSegmentToken` for a Strike: the segment of `target` the roll from `fromToken` reads (nearest within the action's reach with a clear line), or null (keep `target.token`). */
export function strikeTargetToken(combat, action, fromToken, target, gridSize, gridDistanceFt) {
  return nearestSegmentToken(fromToken, target, {
    squares: actionReachSquares(action, gridDistanceFt), gridSize, measure: chebyshevSquares, epsilon: REACH_EPSILON, seesFrom: (a, b) => hasLineOfSight(combat, a, b),
  });
}

/**
 * #4486: the segment token a single-target SPELL is aimed at (Spellstrike's cast, a save or attack spell): `fromToken`'s nearest segment of `target` that it sees (a troop's primary may be far or
 * unseen while a later segment is not), else `target.token` (a non-troop, or nothing seen: today's behaviour). The range gate is the caller's (#4435); this picks only the token pf2e reads AC, cover and flanking from.
 */
export function spellTargetToken(combat, fromToken, target) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  return nearestSegmentToken(fromToken, target, { gridSize, measure: chebyshevSquares, seesFrom: (a, b) => hasLineOfSight(combat, a, b) }) ?? target?.token ?? null;
}

/**
 * #4486 (live fail): the combatant a single-target spell is aimed at, the save rolled by and the damage applied to: the near segment's VIEW of a troop `target` (that segment's own
 * token and actor, everything else the real combatant's; the same view the area spells use), else `target` itself (a non-troop, or nothing seen). `spellTargetToken` alone only moved the cast card.
 */
export function spellTargetView(combat, fromToken, target) {
  const token = spellTargetToken(combat, fromToken, target);
  return token && target && token !== target.token ? segmentViewOf(target, token) : target;
}

export function tokensAdjacent(a, b, gridSize) {
  return nearestSquares(a, b, gridSize, chebyshevSquares) <= MELEE_REACH_SQUARES; // #4441
}

/**
 * #2530: how far (in squares, as chebyshevSquares measures) the FAR edge of `token` is from `source`: the largest
 * distance to any square of its footprint. A troop segment is "fully within" a range when this is within the range.
 */
function farEdgeSquares(source, token, gridSize) {
  let far = 0;
  for (const cell of footprintCells(token, gridSize)) {
    far = Math.max(far, chebyshevSquares(source, { x: cell.gx * gridSize, y: cell.gy * gridSize, width: 1, height: 1 }, gridSize));
  }
  return far;
}

/** #978: the creatures (friend or foe, never the actor) caught by an
 * emanation centered on the actor, with a clear line to it, and not
 * excluded by the ability's own subject filter ("each non-cloud giant").
 * Measured edge to edge in squares (chebyshevSquares is footprint-aware). */
export function creaturesInEmanation(combat, combatant, params) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(params.area.distanceFeet / gridDistanceFt);
  const descriptor = { targetFilter: params.subjectFilter };
  // #2530: "affects all segments in range (make any checks or saves separately for each segment)": the area reaches
  // from every segment of a troop user and catches each segment of a troop target on its own.
  const sources = troopTokens(combatant);
  // The troop text's example ("an ability that Demoralizes all creatures within 30 feet of you would affect all
  // segments that are fully within that range"): a SEGMENT is caught only when its far edge is in range, so a segment
  // half inside the emanation is not. Any other creature (a non-troop, or a single-segment troop) keeps any-part-in-range.
  // #4190: the nearest source that reaches it is the one the measurement (recorded for the GM note) names.
  const reach = (token, isSegment) => {
    let best = null;
    for (const [index, s] of sources.entries()) {
      const d = isSegment ? farEdgeSquares(s, token, gridSize) : chebyshevSquares(s, token, gridSize);
      if (d <= squares + REACH_EPSILON && hasLineOfSight(combat, s, token) && (!best || d < best.squares)) best = { squares: d, index };
    }
    return best;
  };
  const out = [];
  const measures = new Map();
  for (const c of Array.from(combat.combatants ?? [])) {
    if (c.id === combatant.id || c.isDefeated || !c.token) continue;
    const caught = [];
    for (const v of segmentViews(c)) {
      if (!v.token) continue;
      const isSegment = v.segmentTokenId != null;
      const hit = reach(v.token, isSegment);
      if (!hit) continue;
      caught.push(v);
      if (sources.length > 1 || isSegment) { // #4190: only a troop on either side is measured for the note
        measures.set(v, {
          fromLabel: sources.length > 1 ? `segment ${hit.index + 1} of ${sources.length} of ${combatant.name}` : combatant.name,
          toLabel: isSegment ? segmentLabel(v).replace(/: $/, "") : c.name,
          feet: hit.squares * gridDistanceFt, reachFeet: params.area.distanceFeet, rule: isSegment ? "fully-within" : "any-part", los: true,
        });
      }
    }
    if (caught.length && !npcAbilityExcludesTarget(descriptor, c.actor)) out.push(...caught);
  }
  return withMeasures(out, measures);
}

/** #4190: attaches the recorded measurements as a NON-enumerable `measures` Map, so the array's contents, order and length are what #2530 returned. */
function withMeasures(list, measures) {
  if (measures.size) Object.defineProperty(list, "measures", { value: measures, enumerable: false, configurable: true });
  return list;
}

/** #4190: the measurement `{ fromLabel, toLabel, feet, reachFeet, rule, los }` of each view an area finder caught for a troop (a Map; empty when no troop was involved). */
export function measuresOf(caught) {
  return caught?.measures instanceof Map ? caught.measures : new Map();
}

/** #4190: edge-to-edge distance in squares from `source` to `token`: the near edge, or the far edge with `{ far: true }` (the #2530 segment rule). */
export function areaDistanceSquares(source, token, gridSize, { far = false } = {}) {
  return far ? farEdgeSquares(source, token, gridSize) : chebyshevSquares(source, token, gridSize);
}

/** #4190: the GM-note lines of an area a troop is on either side of (see area-geometry-note.mjs); [] otherwise, and never throws. */
export function areaGeometryNote(combat, area, caught) {
  return geometryLines(combat, area, caught, { measure: areaDistanceSquares, measuresOf, los: hasLineOfSight });
}

/**
 * #4306: the note lines of a SELF emanation an executor resolved with its own target list (the caught set it was handed carries no recorded measurements): the emanation is measured again
 * with `creaturesInEmanation` FOR THE NOTE ONLY, never to change who is affected. [] with no troop on either side and on any failure.
 */
export function emanationGeometryNote(combat, combatant, feet, name) {
  try {
    if (!(feet > 0)) return [];
    return areaGeometryNote(combat, { kind: "emanation", feet, name, user: combatant }, creaturesInEmanation(combat, combatant, { area: { distanceFeet: feet } }));
  } catch {
    return [];
  }
}

/** #4306: the same for a burst or point emanation centred on `centre` (a token-like `{ x, y, width, height }`), `exclude` the combatant/token ids the executor skips. */
export function shapeGeometryNote(combat, combatant, centre, { kind, feet, name, exclude = [] }) {
  try {
    if (!(feet > 0) || !centre) return [];
    return areaGeometryNote(combat, { kind, feet, name, user: combatant, centre, exclude }, creaturesInShapeAt(combat, centre, { feet, exclude, shape: kind === "emanation" ? "emanation" : null }));
  } catch {
    return [];
  }
}

/** #4242: the GM-note lines of a candidate's `placementNote` (why its area centre was chosen: counts, the other centres, the rule, the measured tokens); [] without one. Never throws. */
export function placementNoteLines(candidate) {
  const note = candidate?.placementNote;
  if (!note) return [];
  return geometryLines({}, { kind: "placement", placement: note.chosen, others: note.others, label: note.label, why: note.why }, [], {});
}

/** #1063: the live creatures (friend or foe) whose footprint is within a
 * burst/emanation of `feet` centered on `center` (a token-like `{x, y, width,
 * height}` point), with a clear line from it, minus `exclude` (combatant or
 * token ids). Measured edge to edge in squares like creaturesInEmanation. */
export function creaturesInShapeAt(combat, center, { feet, exclude = [], shape = null }) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(feet / gridDistanceFt);
  const skip = new Set(exclude);
  const out = [];
  const measures = new Map();
  for (const c of Array.from(combat.combatants ?? [])) {
    if (c.isDefeated || !c.token || skip.has(c.id)) continue;
    // #2530: each segment of a troop is tested (and returned) on its own
    for (const v of segmentViews(c)) {
      const token = v.token;
      if (!token || skip.has(token.id)) continue;
      // A point emanation is distance-based: a troop SEGMENT must be fully within it (see creaturesInEmanation). A
      // burst or any other template area ("creatures in the area") has no troop rule in the text: this is a NAMED
      // READING, any part of a segment in the area (edge to edge, as for every creature).
      const farRule = shape === "emanation" && v.segmentTokenId != null;
      const dist = farRule ? farEdgeSquares(center, token, gridSize) : chebyshevSquares(center, token, gridSize);
      if (dist <= squares + REACH_EPSILON && hasLineOfSight(combat, center, token)) {
        out.push(v);
        if (v.segmentTokenId != null) { // #4190: a troop target is measured for the note
          measures.set(v, { fromLabel: `cell ${cellLabel(tokenCell(center, gridSize))}`, toLabel: segmentLabel(v).replace(/: $/, ""), feet: dist * gridDistanceFt, reachFeet: feet, rule: farRule ? "fully-within" : "any-part", los: true });
        }
      }
    }
  }
  return withMeasures(out, measures);
}

/** #2343: the prose ops' `createLinkedEffect`: a table uuid (`Compendium.pf2e.bestiary-effects.Item.<id>`) or a name,
 * resolved by id first. */
export function createLinkedEffectOnSelf(combatant, item, uuid, { durationRounds = null } = {}) {
  return applyBestiaryEffect(combatant, item, combatant, uuid, { flags: { [MODULE_ID]: { agentSelfEffect: true } }, durationRounds });
}

/**
 * #1046: flips the PF2e toggle of every active marked-toggle effect
 * (marked-toggle-effects.mjs) the actor holds for `action` against `target`,
 * runs `run()` (the roll the toggle benefits), and always clears the toggle
 * in `finally`. A toggle is set only when the roll's target is the creature
 * the effect marks; a `firstPerRound` entry also only when its
 * `markedToggleUsedRound` flag is not already this round, and that flag is
 * written once `run()` resolves. A missing/failed toggleRollOption skips the
 * toggle (GM note) -- the action still runs. Returns
 * `{ result, riders }`; with no matching effect it is just `run()`.
 */
export async function withMarkedToggle(combat, combatant, target, action, runInner, deps = {}) {
  const run = () => withWeAreOneToggle(combat, combatant, target, action, () => withFirstAttackToggle(combat, combatant, target, action, runInner, deps), deps); // #3985: We Are One Off-Guard around the Strike; #3352: the first-attack / hunted-prey toggles of Mark for Death, Hunt Will and the Hunt Prey family
  const actor = combatant?.actor;
  const targetUuid = target?.token?.uuid;
  const matches = (actor?.itemTypes?.effect ?? []).filter((item) => {
    if (item?.flags?.[MODULE_ID]?.agentSelfEffect !== true) return false;
    const entry = toggleEntryForEffect(item.slug);
    if (!entry || entry.action !== action) return false;
    if (!targetUuid || item.flags[MODULE_ID].markTargetTokenUuid !== targetUuid) return false;
    if (entry.scope === "firstPerRound" && item.flags[MODULE_ID].markedToggleUsedRound === combat?.round) return false;
    return true;
  });
  if (!matches.length) return { result: await run(), riders: [] };
  const gmNote = deps.gmNote ?? defaultMarkedToggleGmNote;
  const applied = [];
  for (const item of matches) {
    const entry = toggleEntryForEffect(item.slug);
    try {
      if (typeof actor.toggleRollOption !== "function") throw new Error("actor.toggleRollOption is unavailable");
      await actor.toggleRollOption(entry.domain, entry.option, item.id, true);
      applied.push({ item, entry });
    } catch (err) {
      await gmNote(`${markedToggleLabel(item)}: could not set toggle "${entry.option}" (${err?.message}); the roll proceeds without it.`);
    }
  }
  let result;
  try {
    result = await run();
    for (const { item, entry } of applied) {
      if (entry.scope !== "firstPerRound") continue;
      try {
        await item.setFlag(MODULE_ID, "markedToggleUsedRound", combat?.round);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1046: could not record first-strike round:`, err?.message);
      }
    }
  } finally {
    for (const { item, entry } of applied) {
      try {
        await actor.toggleRollOption(entry.domain, entry.option, item.id, false);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1046: could not clear toggle "${entry.option}":`, err?.message);
      }
    }
  }
  return { result, riders: applied.map(({ item }) => `${markedToggleLabel(item)} toggle applied`) };
}

/** #943: PF2e RAW -- "at the end of each of your turns, the value of your
 * frightened condition decreases by 1." The pf2e system (8.5.0) does not
 * do this itself: ConditionPF2e#onEndTurn only acts on persistent damage.
 * Called from module.mjs's `pf2e.endTurn` hook for every combatant, player-
 * or AI-controlled. `actor.decreaseCondition("frightened")` drops a valued
 * condition by 1 and deletes it at 0. Never throws: a failure is logged so
 * it can't break other `pf2e.endTurn` listeners. */
export async function decayFrightenedAtEndOfTurn(combatant) {
  const actor = combatant?.actor;
  if (!actor) return;
  try {
    const condition = actor.getCondition("frightened");
    if (!condition) return;
    // #1612: Unveil Secret locks Frightened until the secret is revealed or 1 minute passes.
    if (isFrightenedLocked(actor)) return;
    // #920: Antagonize holds Frightened at 1 while any antagonizer's floor
    // lasts (antagonize.mjs).
    const floor = frightenedFloorFor(actor);
    if ((condition.value ?? 0) <= floor) {
      if (floor > 0) await whisperAntagonize(`${actor.name}'s Frightened stays at ${floor} (Antagonize).`);
      return;
    }
    await actor.decreaseCondition("frightened");
  } catch (err) {
    console.error(`${MODULE_ID} | #943: Frightened end-of-turn decay failed:`, err?.message);
  }
}

/** #1096: module.mjs's renderChatMessageHTML hook -- binds the curse card's
 * "Suppress curse (1 action)" button for the effect's owner or the GM. */
export function bindCurseSuppressCard(message, html) {
  bindCurseCard(message, html, {
    fromUuid: (uuid) => fromUuid(uuid),
    isGM: () => game.user?.isGM === true,
    canAct: (actor) => game.user?.isGM === true || actor?.testUserPermission?.(game.user, "OWNER") === true,
    promptCounteract: promptCurseCounteract,
    gmDeps: curseGmDeps,
    combatantFor: (actor) => {
      const combat = game.combat ?? null;
      const combatant = combat?.combatants?.find?.((c) => c.actorId === actor?.id) ?? null;
      return { combat, combatant };
    },
    humanDeps: () => ({
      announce: (text) => ChatMessage.create({ content: text }),
      trackerActive: () => game.modules?.get(TRACKER_ID)?.active === true,
      appendWastedActions: (c, args) =>
        appendWastedActions(c, args, {
          isGM: game.user?.isGM === true,
          warn: (m) => console.warn(`${MODULE_ID} | #1096: ${m}`),
        }),
    }),
    notify: (m) => ui.notifications?.warn?.(m),
  });
}

/** #1201: registers the hooks that start and stop Remaining Air for tokens
 * ending movement in a submerged water Region (module.mjs, beside installAirActions). */
export function installSubmergedRegions() {
  registerSubmergedHooks(makeSubmergedDeps());
}

/** #920: records `antagonizer`'s Antagonize floor on `target` after a
 * successful Demoralize -- only when the antagonizer really has the feat
 * (slug `antagonize`). Keyed by the antagonizer's combatant id (see
 * antagonize.mjs); a repeat Demoralize by the same antagonizer restarts its
 * entry. Returns whether a floor was recorded. A failed write is logged and
 * reported; it never affects the Demoralize result itself. */
export async function recordAntagonizeFloor(antagonizer, target) {
  const actor = target?.actor;
  if (!antagonizer?.id || !actor || antagonizer.id === target.id) return false;
  if (!actorFeatSlugs(antagonizer.actor).includes(ANTAGONIZE_FEAT_SLUG)) return false;
  try {
    await actor.setFlag(MODULE_ID, `antagonize.${antagonizer.id}`, {
      antagonizerUuid: antagonizer.actor?.uuid ?? null,
      sinceWorldTime: game.time?.worldTime ?? 0,
      unsensedSince: null,
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #920: recording an Antagonize floor failed:`, err?.message);
    await whisperAntagonize(
      `could not record ${antagonizer.name}'s floor on ${target.name} -- keep its Frightened at 1 by hand.`,
    );
    return false;
  }
}

/** #920: removes the given antagonizers' entries from `frightened`'s map
 * (the whole flag when none would remain) and reports each, naming why. */
export async function removeAntagonizeEntries(combat, frightened, ids, reason) {
  const actor = frightened?.actor;
  const map = readAntagonizeMap(actor);
  const removing = ids.filter((id) => Object.hasOwn(map, id));
  if (!removing.length) return;
  try {
    if (removing.length === Object.keys(map).length) {
      await clearFlag(actor, MODULE_ID, "antagonize");
    } else {
      for (const id of removing) await clearFlag(actor, MODULE_ID, `antagonize.${id}`);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #920: clearing an Antagonize floor failed:`, err?.message);
    return;
  }
  for (const id of removing) {
    const name = combatantById(combat, id)?.name ?? "its antagonizer";
    await whisperAntagonize(`${frightened.name}'s floor from ${name} ends (${reason}).`);
  }
}

export async function setNpcAbilityImmunityUntil(combat, itemId, targetId, worldTimeExpiry, { actors = null } = {}) { // #4393: `actors` = a troop's segment actors that each rolled their own save
  const current = combat.getFlag(MODULE_ID, "npcAbilityImmunity") ?? {};
  await combat.setFlag(MODULE_ID, "npcAbilityImmunity", {
    ...current,
    [itemId]: { ...(current[itemId] ?? {}), [targetId]: worldTimeExpiry },
  });
  // #1817: the durable copy on the target actor; never blocks the Combat flag.
  try {
    const ctx = resolveImmunityContext(combat, itemId, targetId);
    for (const targetActor of actors ?? [ctx?.targetActor]) {
      if (ctx?.sourceKey && typeof targetActor?.setFlag === "function") {
        const now = globalThis.game?.time?.worldTime ?? 0;
        const existing = targetActor.getFlag?.(MODULE_ID, "npcAbilityImmunity");
        await targetActor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(existing, ctx.sourceKey, actionItemSlug(ctx.item), worldTimeExpiry, now));
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1817: recording post-save immunity on the target actor failed:`, err?.message);
  }
  // #1210: display-only mirror on the effects list; gating stays on the flag.
  await mirrorImmunityFromCombat(combat, itemId, targetId, () => secondsWindow(worldTimeExpiry), { actors });
}

export async function setNpcAbilityTurnImmunity(combat, itemId, targetId, roundTurn) {
  const current = combat.getFlag(MODULE_ID, "npcAbilityTurnImmunity") ?? {};
  await combat.setFlag(MODULE_ID, "npcAbilityTurnImmunity", {
    ...current,
    [itemId]: { ...(current[itemId] ?? {}), [targetId]: roundTurn },
  });
  await mirrorImmunityFromCombat(combat, itemId, targetId, () => ({ kind: "untilSourceTurn" }));
}

/** True while `targetId` is inside that window. */
export function isNpcAbilityTurnImmune(combat, itemId, targetId) {
  const expiry = getNpcAbilityTurnImmunity(combat, itemId, targetId);
  return !!expiry && !roundTurnReached({ round: combat.round ?? 0, turn: combat.turn ?? 0 }, expiry);
}

/** #915: removes NPC-ability conditions whose duration ran out at this
 * (round, turn) -- PF2e condition items carry no duration of their own, so
 * the module removes them, exactly as #911 does for maneuver riders
 * (module.mjs's updateCombat hook, GM only). A failed removal is logged and
 * its entry dropped; it never aborts the rest of the sweep. */
export async function sweepExpiredNpcAbilityConditions(combat) {
  // #1648: active GM only (the updateCombat hook fires on every GM client).
  if (globalThis.game?.user && !(game.users?.activeGM?.isSelf ?? game.user.isGM)) return;
  if (typeof combat?.getFlag !== "function") return;
  const entries = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
  if (!Array.isArray(entries) || !entries.length) return;
  const remaining = [];
  for (const entry of entries) {
    if (!npcAbilityConditionExpired(combat, entry)) {
      remaining.push(entry);
      continue;
    }
    await removeTrackedCondition(combat, entry);
  }
  if (remaining.length !== entries.length) {
    await combat.setFlag(MODULE_ID, "npcAbilityExpiry", remaining);
  }
}

/** #915: when a combat ends, a condition whose duration is turn-scoped or
 * already over on the game clock is removed; one that still has time left
 * (a "for 1 hour" Stupefied) is left on the creature and the GM is whispered
 * what remains, rather than silently dropping or orphaning it. */
export async function settleNpcAbilityConditionsAtCombatEnd(combat) {
  if (typeof combat?.getFlag !== "function") return;
  const entries = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
  if (!Array.isArray(entries) || !entries.length) return;
  const now = globalThis.game?.time?.worldTime ?? 0;
  const lingering = [];
  const linked = [];
  for (const entry of entries) {
    const end = entry?.expiresAtWorldTime;
    if (entry?.expiry?.whileCondition) {
      // #933: lasts as long as another condition -- still running if that
      // one is.
      if (whileConditionEnded(combat, entry)) await removeTrackedCondition(combat, entry);
      else linked.push(entry);
    } else if (typeof end === "number" && end > now) lingering.push(entry);
    else await removeTrackedCondition(combat, entry);
  }
  if (linked.length) {
    const escLinked = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    const items = linked.map((entry) => {
      const name = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId)?.name ?? entry.targetId;
      return `<li>${escLinked(name)}: ${escLinked(entry.conditionSlug ?? (entry.effectItemId ? "effect item" : ""))} (while ${escLinked(entry.expiry.whileCondition)}${entry.source ? `, ${escLinked(entry.source)}` : ""})</li>`;
    });
    await whisperGmContent(
      `<p><strong>Monster ability conditions tied to another condition:</strong> remove each when that condition ends.</p><ul>${items.join("")}</ul>`,
    );
  }
  if (!lingering.length) return;
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  const lines = lingering.map((entry) => {
    const name = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId)?.name ?? entry.targetId;
    return `<li>${esc(name)}: ${esc(entry.conditionSlug)} (${esc(remainingTimeLabel(entry.expiresAtWorldTime - now))} left${entry.source ? `, ${esc(entry.source)}` : ""})</li>`;
  });
  await whisperGmContent(
    `<p><strong>Monster ability conditions still running:</strong> remove each by hand when its time is up.</p><ul>${lines.join("")}</ul>`,
  );
}

/**
 * #940: the multiple attack penalty modifier for an attack-trait maneuver
 * (Trip/Shove/Grapple/Disarm) at this turn's `mapIncrement`, or null when
 * none applies (the first attack of the turn, or Demoralize, which has no
 * attack trait). The system's maneuver macros forward a caller-supplied
 * `modifiers` array to the roll but add no MAP themselves, and its own
 * `calculateMAPs` is module-private (not on game.pf2e), so the values here
 * mirror it: -4/-8 when the maneuver's weapon is agile, else -5/-10 --
 * the same -5/-10 the system's Statistic#getChatData falls back to when
 * no item is involved (an unarmed/free-hand maneuver is never agile).
 * #919: the value comes from the pure maneuverMapPenalty, which also
 * applies the Agile Maneuvers feat (-4/-8, or -3/-6 with an agile weapon
 * and Panache); this function only gathers the actor-side inputs.
 * Rule-element MAP overrides (`synthetics.multipleAttackPenalties`) are
 * not applied.
 */
export function computeManeuverMapModifier(actor, slug, mapIncrement) {
  if (!maneuverHasAttackTrait(slug) || !(mapIncrement > 0)) return null;
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function") {
    console.warn(`#940: game.pf2e.Modifier unavailable -- ${slug} rolled without MAP`);
    return null;
  }
  const value = maneuverMapPenalty({
    attackNumber: mapIncrement + 1,
    weaponIsAgile: itemHasTrait(findManeuverWeapon(actor, slug), "agile"),
    featSlugs: actorFeatSlugs(actor),
    hasPanache: actorHasPanache(actor),
  });
  if (value === 0) return null;
  return new Modifier({
    slug: "multiple-attack-penalty",
    label: "PF2E.MultipleAttackPenalty",
    modifier: value,
    type: "untyped",
  });
}

/** #3339: executors for self-effect offers with no actor item behind them (Take Cover, a basic action), keyed by the offer's `itemId`; take-cover.mjs registers its own (this module cannot import it: its level read goes through combat-leaves-3). */
export const SELF_EFFECT_EXECUTORS = new Map();

/** #910: applies a self-effect action (stance/Rage) the way the installed
 * PF2e system's own chat-card button does (ChatLogPF2e#onClickApplyEffect,
 * a UI handler with no public API): the linked effect's source merged
 * with an origin context (actor/token/item uuids, the item's origin roll
 * options), the actor itself as target, and only the action traits that
 * are valid effect traits. The new effect is created first; only then is
 * a replaced stance removed, the usage card posted and the item's
 * frequency spent (mirroring createUseActionMessage), so a failed creation
 * leaves no side effects. Returns `{ performed, attacks }`. */
export async function executeSelfEffectFeat(combatant, candidate) {
  const extension = SELF_EFFECT_EXECUTORS.get(candidate?.itemId); // #3339
  if (extension) return extension(combatant, candidate);
  const actor = combatant.actor;
  const item = findFeatItem(actor, candidate.itemId);
  const uuid = item?.system?.selfEffect?.uuid;
  if (!uuid) return { performed: false };
  const effect = await fromUuid(uuid);
  if (typeof effect?.toObject !== "function") return { performed: false };

  const choiceConfig = CHOICE_EFFECT_ALLOWLIST[item.slug];
  let source = agentSelfEffectSource(combatant, item, effect, combatant, { until: choiceConfig?.until ?? null }); // #3334: "until the end of your turn" for a pack effect with no end (Mineral Deposits)
  // #991: a choice/Off-Guard-grant feat re-validates its pick against the
  // live actor and bakes it into the source so the system never prompts; a
  // stale pick, or a pick on any other feat, fails with nothing spent.
  if (candidate.choice && !choiceConfig) return { performed: false };
  if (choiceConfig?.oncePerDay && !isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) return { performed: false }; // #4034: the day's use is already recorded
  if (choiceConfig) {
    if (isUnsafeChoiceEffect(source.system?.rules, source.system?.duration, choiceConfig)) return { performed: false };
    if (choiceConfig.requiresRaging && !actorIsRaging(actor)) return { performed: false };
    if (battleFormGuardRefuses(actor, choiceConfig, combatant.token?.document ?? combatant.token ?? actor.getActiveTokens?.()?.[0]?.document ?? actor.token)) return { performed: false }; // #3316
    if (choiceConfig.requiresFeatRequirements) {
      // #3315/#3317: re-check the feat's Requirements at execution; only the reviewed hasEffect and energyDamageTakenLastMinute predicates are evaluated here, anything else fails closed.
      const requirements = parseFeatRequirements(item.system?.description?.value);
      const worldTime = globalThis.game?.time?.worldTime;
      const holds = (p) => (p.type === "hasEffect" ? actorHasEffectSlug(actor, p.effectSlug) : p.type === "energyDamageTakenLastMinute" ? energyTypesTakenWithin(actor, worldTime).length > 0 : false);
      if (!requirements || !requirements.every(holds)) return { performed: false };
    }
    const spellTypes = choiceConfig.choicesFrom === "lastSpellCast" ? freshSpellTypes(actor, combatant.combat ?? actor.combatant?.combat ?? game.combat) : undefined; // #3146
    const takenTypes = choiceConfig.choicesFrom === "recentEnergyDamage" ? energyTypesTakenWithin(actor, globalThis.game?.time?.worldTime) : undefined; // #3317
    const parryBonus = choiceConfig.choicesFrom === "parryBonus" ? parryBonusFor(actor, choiceConfig.parryFeat) : undefined; // #3320
    const pickCtx = multiPickRestrictCtx(actor, choiceConfig, combatant.combat ?? actor.combatant?.combat ?? globalThis.game?.combat ?? null, combatant.id); // #3334
    // #3337: the cast gate (most recent action a non-cantrip cast, one that dealt energy damage for Energy Ward) holds NOW, not only when the entry was offered.
    if (choiceConfig.requiresLastActionCast && !lastCastGateHolds(choiceConfig, castTurnState(choiceConfig, combatant.combat ?? actor.combatant?.combat ?? globalThis.game?.combat ?? null, combatant.id))) return { performed: false };
    source = applyChoice(source, actor, candidate.choice, localizeKey, choiceConfig, { ...pickCtx, spellTypes, takenTypes, parryBonus });
    if (!source) return { performed: false };
    // #3334: Exploding Bullet's "Interact to reload your firearm" comes first; the weapon is the pick just validated against the wielded unloaded one-Interact firearms. A failed reload spends nothing.
    if (choiceConfig.reloadsFirearm) {
      const weaponId = source.flags?.pf2e?.rulesSelections?.[choiceConfig.reloadsFirearm];
      if (typeof weaponId !== "string" || !(await reloadOneInteract(actor, weaponId))) return { performed: false };
    }
    if (choiceConfig.endsWithCombat) {
      source = { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], endsWithCombat: true } } };
    }
  }

  try {
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error(`#910: applying ${item.name}'s effect failed:`, err.message);
    return { performed: false };
  }

  // PF2e RAW: entering a stance ends the one you were in.
  if (
    candidate.replacesStance &&
    (actor.itemTypes?.effect ?? []).some((e) => e.id === candidate.replacesStance)
  ) {
    try {
      await actor.deleteEmbeddedDocuments("Item", [candidate.replacesStance]);
    } catch (err) {
      console.error("#910: removing the previous stance effect failed:", err.message);
    }
  }
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#910: posting ${item.name}'s usage card failed:`, err.message);
  }
  // #3335: an hourly use also stamps its refill time (frequency-refill.mjs) and spends from max when that is due; any other frequency spends one use as before.
  const spend = frequencySpendUpdate(item, globalThis.game?.time?.worldTime) ?? (choiceConfig?.oncePerDay ? dailyUseRecordUpdate(item) : null); // #4034: a once-per-day feat with no frequency records its use
  if (spend && isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) await item.update(spend);
  // #2240: a Magus with Arcane Shroud gains an aftereffect spell on entering Arcane Cascade.
  const shroud = await applyArcaneShroudAftereffect(combatant, item, { fromUuid, sourceOf: agentSelfEffectSource });
  return { performed: true, attacks: 0, effectName: effect.name ?? item.name, ...(shroud.applied ? { aftereffect: shroud.text } : {}) };
}

/** #934: an npcSelf effect ability (selfEffectAction / linkedEffectSelf):
 * the linked effect applied to the monster exactly as executeSelfEffectFeat
 * applies a character's (agentSelfEffectSource), created first so a failed
 * creation spends nothing. RAW: entering a stance ends the one you were in. */
export async function applyNpcSelfEffect(combatant, item, descriptor) {
  const actor = combatant.actor;
  const effect = await fromUuid(descriptor.params.effectUuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  const isStance = (item.system?.traits?.value ?? []).includes("stance");
  const previousStance = isStance ? await findActiveStanceEffectId(actor) : null;
  const previousCopies = previousStance ? snapshotSegmentCopies(combatant, [previousStance]) : null; // #3445: taken before the new effect exists
  try {
    // #3445: every troop segment (an attack reads the segment it hits); none claimed when the own actor dropped it
    if (!(await createOnEachSegment(combatant, (a, token) => agentSelfEffectSource(combatant, item, effect, { actor: a, token }), { refresh: false }))) return { performed: false };
  } catch (err) {
    console.error(`#934: applying ${item.name}'s effect failed:`, err.message);
    return { performed: false };
  }
  if (previousStance) {
    try {
      await deleteOnEachSegment(combatant, [previousStance], previousCopies);
    } catch (err) {
      console.error("#934: removing the previous stance effect failed:", err.message);
    }
  }
  return { performed: true, text: `gains ${effect.name ?? item.name}`, tone: "success" };
}

// --- #1743: timed self-states (Ectoplasmic Form, Death Gasp, Shed Armor) ----------------------------------------

export const timedEffectsOf = (actor) => (actor?.itemTypes?.effect ?? []).filter((e) => timedStateOf(e));

/** #1747: a repeat use of an escalating state (Monologue): once per round, the bonuses grow by the entry's step. */
export async function escalateTimedSelfState(combat, combatant, item, entry, effect) {
  const rec = timedStateOf(effect);
  if (rec.settled || rec.lastRound === combat.round || cannotActNow(combatant.actor)) return { performed: false };
  const stack = (rec.stack ?? 1) + 1;
  const value = escalatedModifier(entry, stack);
  try {
    await effect.update({ "system.badge.value": value });
    await effect.setFlag(MODULE_ID, "timedSelfState", { ...rec, stack, lastRound: combat.round });
  } catch (err) {
    console.error(`${MODULE_ID} | #1747: raising ${item.name} failed:`, err?.message ?? err);
    return { performed: false };
  }
  await postNpcSelfUsage(item);
  return { performed: true, attacks: 0, text: `uses ${item.name} again (Will saves +${value}, spell damage +${value * 2})`, tone: "success" };
}

/**
 * #1743: settles a timed self-state exactly once, whichever way it ended: clears its set-up flags, removes the
 * effect when it is still there, and (for an entry with a recharge) starts the recharge in `combat`. `reason`:
 * earlyEnd / expired / swept (recharge starts), defeated / combatEnd (it does not). The `settled` mark on the
 * effect makes a second path (the delete hook after an early end) a no-op.
 */
export async function settleTimedSelfState(effect, { reason, combat = null }) {
  const actor = effect?.parent ?? effect?.actor ?? null;
  const rec = timedStateOf(effect);
  if (!actor || !rec || rec.settled) return traceTimedHook(!actor ? "no-actor" : !rec ? "no-timed-state" : "already-settled", actor?.id ?? effect?.id ?? "") ?? false; // #3696
  await loadTimedTable();
  const entry = timedEntryByKey(rec.entryKey);
  if (!entry) traceTimedHook("unknown-entry", rec.entryKey ?? ""); // #3696
  try {
    await effect.setFlag?.(MODULE_ID, "timedSelfState", { ...rec, settled: true });
  } catch {
    // the effect may already be gone (natural expiry)
  }
  if (entry) {
    for (const name of Object.keys(entry.setup?.flags ?? {})) {
      try {
        await clearFlag(actor, systemFlagScope(), name);
      } catch (err) {
        console.error(`${MODULE_ID} | #1743: clearing flag ${name} failed:`, err?.message ?? err);
      }
    }
  }
  if ((actor.itemTypes?.effect ?? []).includes(effect)) {
    const copies = snapshotSegmentCopies({ actor, token: actor.token ?? null }, [effect.id]); // #3445: the mirrors on the other troop segments
    try {
      await effect.delete();
      await deleteSegmentCopies(copies);
    } catch (err) {
      console.error(`${MODULE_ID} | #1743: removing ${effect.name} failed:`, err?.message ?? err);
    }
  }
  // #1932: the breath is over: suspended effects come back (a defeated creature's are dropped).
  if (entry?.suspends) await restoreSuspended(actor, effect.id, { drop: reason === "defeated" }).catch((err) => console.error(`${MODULE_ID} | #1932: restoring failed:`, err?.message ?? err));
  // #1743: a creature still airborne on Ride the Moonbeams' flight floats down: no fall damage, just the ground.
  if (entry?.teleport?.extras?.grantEffect) await landAfterTimedFlight(actor, rec.startElevation);
  else if (entry) traceTimedHook("no-landing-for-entry", rec.entryKey ?? ""); // #3696
  const rechargeReasons = ["earlyEnd", "expired", "swept"];
  const fight = combat ?? timedCombatOf(actor);
  if (entry?.recharge && rechargeReasons.includes(reason) && fight) {
    const combatant = Array.from(fight.combatants ?? []).find((c) => c.actor?.uuid === actor.uuid);
    const item = timedItemFor(actor, entry);
    if (combatant && item) await setAbilityRecharge(fight, combatant.id, actionItemSlug(item), entry.recharge.formula);
  }
  return true;
}

/** #1685: Consume Organ. The linked compendium effect (+1 status to attack and
 * damage, 10 minutes) replaces any earlier copy from this ability (a second
 * corpse refreshes, never stacks) and the 15 temporary HP are written as the
 * larger of the two. A failed effect creation spends nothing. */
export async function applyNpcCorpseTempHp(combatant, item, descriptor) {
  const actor = combatant.actor;
  const { amount, effectUuid } = descriptor.params;
  let effectName = null;
  if (effectUuid) {
    const effect = await fromUuid(effectUuid);
    if (typeof effect?.toObject !== "function") return { performed: false };
    try {
      const stale = (actor.itemTypes?.effect ?? [])
        .filter((e) => e.system?.context?.origin?.item === item.uuid || (effect.slug && e.slug === effect.slug))
        .map((e) => e.id);
      if (stale.length) await deleteOnEachSegment(combatant, stale); // #3445
      if (!(await createOnEachSegment(combatant, (a, token) => agentSelfEffectSource(combatant, item, effect, { actor: a, token }), { refresh: false }))) return { performed: false };
    } catch (err) {
      console.error(`#1685: applying ${item.name}'s effect failed:`, err.message);
      return { performed: false };
    }
    effectName = effect.name ?? item.name;
  }
  if (!amount) return { performed: true, text: `gains ${effectName}`, tone: "success" }; // #2088: an effect-only corpse ability
  try {
    await writeLargerTempHp(actor, amount);
  } catch (err) {
    console.error(`#1685: ${item.name}'s temporary HP failed:`, err.message);
  }
  return { performed: true, text: `gains ${amount} temporary HP${effectName ? ` and ${effectName}` : ""}`, tone: "success" };
}

/** Whether `target`'s side is hostile to the soul eater (a party member always is). */
export function isOpponentTarget(combat, combatant, target) {
  return target.actor?.type === "character" || combatantOpponents(combat, combatant).some((c) => c.id === target.id);
}

/**
 * #1064: at the soul eater's defeat, every creature it drained (`soulDrained.by`
 * is its combatant id) that died no more than a minute ago and lies within 100
 * ft of it comes back to life, announced publicly. Once per soul eater (a guard
 * flag, written only once something is drained, #4319); a removed or unrestorable token is skipped without stopping the rest.
 * Resolves to the restored names.
 */
export async function returnDrainedSouls(combat, soulEater) {
  const actor = soulEater?.actor;
  if (!actor || !combat || actor.getFlag?.(MODULE_ID, SOUL_RETURN_DONE_FLAG)) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const records = [];
  for (const token of Array.from(combat.scene?.tokens ?? [])) {
    if (token.id === soulEater.token?.id) continue;
    const soulDrained = token.getFlag?.(MODULE_ID, SOUL_DRAINED_FLAG) ?? token.actor?.getFlag?.(MODULE_ID, SOUL_DRAINED_FLAG);
    if (soulDrained) records.push({ token, soulDrained, position: { x: token.x, y: token.y, width: token.width, height: token.height } });
  }
  if (!records.length || !soulEater.token) return []; // #4319: nothing drained, nothing to guard: no write (this runs for EVERY defeated NPC)
  // #4319: an unlinked token the combat-end cleanup already removed has nowhere to hold the flag (its write failed on every normal combat end).
  const scene = combat.scene;
  if (typeof scene?.tokens?.get === "function" && !scene.tokens.get(soulEater.token.id)) {
    console.warn(`${MODULE_ID} | #1064: ${soulEater.name ?? "the soul eater"}'s token is already gone; its drained souls are not returned`);
    return [];
  }
  try {
    await actor.setFlag?.(MODULE_ID, SOUL_RETURN_DONE_FLAG, true);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1064: writing the soul-return guard failed:`, err?.message);
  }
  const restored = [];
  // Each record carries the window the Drain Soul text stated when it was used.
  const candidates = records.filter((r) =>
    soulReturnCandidates([r], soulEater.id, soulEater.token, globalThis.game?.time?.worldTime, {
      feet: r.soulDrained.soulReturn?.feet ?? SOUL_RETURN_FEET,
      seconds: r.soulDrained.soulReturn?.seconds ?? SOUL_RETURN_SECONDS,
      gridSize,
      gridDistanceFt,
    }).length,
  );
  for (const { token } of candidates) {
    const name = token.actor?.name ?? token.name ?? "creature";
    try {
      await restoreDrainedSoul(combat, token);
      restored.push(name);
      const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
      await ChatMessage.create({ content: `${esc(soulEater.name ?? "The soul eater")} is slain, and the soul of ${esc(name)} returns to its body: restored to life, Unconscious and dying 1, no longer Doomed.` });
    } catch (err) {
      console.error(`${MODULE_ID} | #1064: returning ${name}'s soul failed:`, err?.message);
      await whisperGmContent(`Could not return ${foundry.utils.escapeHTML?.(String(name)) ?? name}'s soul (${err?.message}); restore them by hand.`).catch(() => {});
    }
  }
  return restored;
}

/** #1063: drops every live infusion on the combat's actors (combat end). */
export async function clearInfusedCorpses(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const raw = combatant?.actor?.getFlag?.(MODULE_ID, INFUSED_FLAG);
    if (raw) await clearInfusion(combatant.actor, combat.scene, raw.tokenId);
  }
}

/**
 * The creature's breath `breathSlug` just resolved (`outcomes`: `{ targetId, outcome }` per target, `targets` the
 * combatants hit). A pending purge for that breath is spent: each creature that failed its save (failure or
 * critical failure) takes the persistent fire and gets Effect: Volcanic Purge (once). Returns `{ applied }`, the ids
 * it reached. A different breath leaves the entry alone (the funnel clears it). Never throws.
 */
export async function consumeVolcanicPurge(combat, combatant, breathSlug, outcomes, targets) {
  const none = { applied: [] };
  try {
    if (getAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY) !== breathSlug) return none;
    await clearAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY);
    const found = purgeEntryFor(combatant.actor, breathSlug);
    if (!found) return none;
    const { entry, item } = found;
    const { persistentFormula, persistentType, effectUuid } = entry.purge;
    const effect = await fromUuid(effectUuid);
    const applied = [];
    const unslowed = []; // #3479: took the fire, but its own actor dropped the Speed effect
    for (const o of outcomes ?? []) {
      if (o?.outcome !== "failure" && o?.outcome !== "criticalFailure") continue;
      const target = (targets ?? []).find((t) => t.id === o.targetId);
      if (!target?.actor) continue;
      try {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(`${persistentFormula}[persistent,${persistentType}]`);
        await roll.evaluate();
        await target.actor.applyDamage({ damage: roll, token: target.token, outcome: o.outcome }); // dmg-reaction: counter an ability rider consuming a marked effect
        const has = (target.actor.itemTypes?.effect ?? []).some((e) => e.flags?.[MODULE_ID]?.volcanicPurge);
        if (!has && typeof effect?.toObject === "function") {
          const source = agentSelfEffectSource(combatant, item, effect, target);
          source.flags[MODULE_ID].volcanicPurge = true;
          if (!(await createCopiesOnEachSegment(target, source)).ok) unslowed.push(target.id); // #3479: every segment of a troop foe; an immune creature resolves [] and is not slowed
        }
        applied.push(target.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #1700: Volcanic Purge on ${target.name} failed:`, err?.message ?? err);
      }
    }
    if (applied.length) {
      const names = applied.map((id) => (targets ?? []).find((t) => t.id === id)?.name ?? id).join(", ");
      await ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML?.(`Volcanic Purge: ${names} burn${applied.length === 1 ? "s" : ""} with ${persistentFormula} persistent ${persistentType} damage and a -10 ft Speed penalty while it lasts${unslowed.length ? ` (no Speed penalty on ${unslowed.map((id) => (targets ?? []).find((t) => t.id === id)?.name ?? id).join(", ")}: it dropped the effect)` : ""}.`) ?? names}</p>` });
    }
    return { applied, unslowed };
  } catch (err) {
    console.error(`${MODULE_ID} | #1700: consuming Volcanic Purge failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * #1700: puts a weapon rider's effect on `combatant` (Breach: a module effect of the seeded d20's type; the
 * others: the compendium effect, the Captain's copy with the +2 bleed). Returns `{ performed, text, tone }`;
 * nothing is created for an effect that cannot be built. Shared by the self actions and Divine Weapon.
 */
export async function applyNpcWeaponRider(combat, combatant, item, entry) {
  let effect;
  let text;
  let roll = null;
  if (entry.family === "breach") {
    const rolled = rollBreachType(entry, { combatId: combat.id, round: combat.round ?? 0, combatantId: combatant.id });
    if (!rolled.type) return { performed: false };
    roll = rolled;
    const data = breachEffectSource(entry, rolled.roll, rolled.type);
    effect = { name: data.name, toObject: () => data };
    text = `rolled ${rolled.roll} on the d20: the weapon deals an extra 2d6 ${rolled.type} damage until the end of the turn`;
  } else {
    const found = await fromUuid(entry.effectUuid);
    if (typeof found?.toObject !== "function") return { performed: false };
    effect = entry.extraRules ? { name: found.name, toObject: () => mergeExtraRules(found.toObject(), entry.extraRules) } : found;
    text = `gains ${found.name}`;
  }
  try {
    const source = agentSelfEffectSource(combatant, item, effect);
    source.flags[MODULE_ID].weaponRider = riderEffectFlag(entry, roll);
    if (!(await createCopiesOnEachSegment(combatant, source)).ok) return { performed: false }; // #3445: every troop segment, none claimed when the own actor dropped it
  } catch (err) {
    console.error(`${MODULE_ID} | #1700: applying ${item.name}'s effect failed:`, err?.message);
    return { performed: false };
  }
  if (roll) {
    try {
      await ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML?.(`${combatant.name ?? combatant.actor?.name ?? "A creature"} uses ${item.name}: ${text}.`) ?? text}</p>` });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1700: announcing ${item.name}'s roll failed:`, err?.message);
    }
  }
  return { performed: true, text, tone: "success" };
}

/**
 * #1078: the board `candidateHaloSquares` reads -- the bearer's footprint, the
 * wall-aware line of effect (walls block, creatures do not), and every other
 * living combatant split into the bearer's allies and everyone else (the same
 * split `resolveAreaHealRecipients` uses for the aura).
 */
export function haloBoard(combat, combatant) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const isBlocked = sceneWallBlockedEdges(combat);
  const footprintOf = (c) => ({ id: c.id, x: c.token.x, y: c.token.y, width: c.token.width ?? 1, height: c.token.height ?? 1 });
  const allyIds = new Set(combatantAllies(combat, combatant).map((c) => c.id));
  const others = Array.from(combat.combatants ?? []).filter((c) => c.id !== combatant.id && !c.isDefeated && c.token && c.actor);
  return {
    gridSize,
    gridDistanceFt,
    origin: footprintOf(combatant),
    lineOfEffect: (from, to) => sightLineClear(from, to, isBlocked),
    distanceFeet: (a, b) => pf2eDistanceFeet(a, b, gridSize, gridDistanceFt),
    allies: others.filter((c) => allyIds.has(c.id)).map(footprintOf),
    enemies: others.filter((c) => !allyIds.has(c.id)).map(footprintOf),
  };
}

/**
 * #1956: Arcane Consumption's targets -- the recorded magical effects (a spell marker or a curse with a counteract DC
 * and rank) on every living creature within 5 ft of `combatant`, skipping any effect its own side applied (the Dispel
 * Magic rule, #1047) or whose applier is unknown. `[{ effect, dc, rank, sourceActorUuid, holderCombatantId, holderName }]`.
 */
export function adjacentRecordedEffects(combat, combatant) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const sideIds = [combatant, ...combatantAllies(combat, combatant)].map((c) => c.actor?.uuid).filter(Boolean);
  const rows = [];
  for (const other of Array.from(combat?.combatants ?? [])) {
    if (other.id === combatant.id || other.isDefeated || !other.token || !other.actor) continue;
    if (nearestSquares(combatant, other, gridSize, chebyshevSquares) > 1 + REACH_EPSILON) continue; // #4441
    for (const r of recordedEffectsOn(other.actor, { sideIds, requireSource: true })) rows.push({ ...r, holderCombatantId: other.id, holderName: other.name ?? other.actor?.name ?? null });
  }
  return rows;
}

/** #983: a conjured-object ability: the reviewed definition is recorded as
 * state on the actor (the bikkhasura's "Spirit Blade" Strike is already on its
 * sheet) with the dispel rule reported to the GM. */
export async function applyConjuredObjects(combat, combatant, item, descriptor) {
  const definition = descriptor.params.definition;
  const actor = combatant.actor;
  const existing = actor.getFlag?.(MODULE_ID, "conjured") ?? {};
  await actor.setFlag(MODULE_ID, "conjured", {
    ...existing,
    [item.id]: {
      name: definition.name,
      count: definition.count,
      dispelDC: definition.dispel.dc,
      counteractRank: definition.dispel.counteractRank,
      conjuredAtWorldTime: game.time?.worldTime ?? 0,
    },
  });
  await announceSummon(
    combat,
    `<p><strong>${escHtml(combatant.name)}</strong> conjures ${definition.count} ${escHtml(definition.name.toLowerCase())}s!</p>`,
  );
  return {
    performed: true,
    text: `conjured ${definition.count} ${definition.name.toLowerCase()}s`,
    tone: "success",
    gmNote: `${item.name}: dispelled by a successful counteract check (rank ${definition.dispel.counteractRank}, DC ${definition.dispel.dc}); success dispels all ${definition.count}.`,
  };
}

/** #946: hook target for `updateCombatant` (a combatant newly marked
 * defeated) and `deleteCombatant` (it left the combat -- fled or was
 * removed): ends the marks on its token. Active GM only. */
export async function endMarksOnCombatantGone(combatant, changes = null) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  if (changes && changes.defeated !== true) return;
  const combat = combatant?.parent ?? combatant?.combat ?? null;
  if (!combat || !isModuleCombat(combat)) return;
  await removeMarksTargeting(combat, combatant.token?.uuid ?? null);
}

/** #947: a `targetEffect` feat -- Instant Opening: "Choose a target within
 * 30 feet. It's Off-Guard against your attacks until the end of your next
 * turn." Off-Guard against ONE creature's attacks is not the Off-Guard
 * condition (that would expose the target to everyone), so the module
 * builds the system's own per-attacker form, the shape of the system's
 * Effect: Pointed Question: an effect on the ACTOR with a TokenMark bound
 * to the target's token (pre-bound, so TokenMarkRuleElement#preCreate
 * opens no prompt) and an EphemeralEffect of the Off-Guard condition on the
 * actor's attack rolls predicated on the mark; the effect's own
 * duration (on the actor) ends it. It is tagged like #946's marks so
 * removeMarksTargeting/cleanupAgentSelfEffects end it with the target or
 * the combat. The sense trait (visual/auditory) is whichever the target can
 * perceive. Nothing is spent when the target is out of range, can't
 * perceive the distraction, or the effect isn't created. */
export async function executeTargetEffectFeat(combat, combatant, item, descriptor, target) {
  const actor = combatant.actor;
  const { params } = descriptor;
  const targetTokenUuid = target.token?.uuid;
  if (!targetTokenUuid) return { performed: false };
  if (typeof actor.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= params.rangeFeet)) return { performed: false }; // #4441
  const sense = params.senseChoice ? senseTraitAgainst(target.actor) : null;
  if (params.senseChoice && !sense) return { performed: false };

  const markSlug = item.slug;
  const effectTraits = CONFIG.PF2E?.effectTraits ?? {};
  const traits = [...(item.system.traits?.value ?? []), ...(sense ? [sense] : [])].filter((t) => t in effectTraits);
  const tokenUuid = combatant.token?.uuid ?? null;
  const source = {
    name: `Effect: ${item.name}`,
    type: "effect",
    img: item.img ?? "icons/svg/downgrade.svg",
    system: {
      slug: `effect-${item.slug}`,
      description: { value: `<p>${target.name} is off-guard against ${actor.name}'s attacks (${item.name}).</p>` },
      duration: targetEffectDuration(params.durationSeconds),
      level: { value: actor.level ?? 0 },
      rules: [
        { key: "TokenMark", slug: markSlug, uuid: targetTokenUuid },
        {
          key: "EphemeralEffect",
          affects: "target",
          selectors: ["attack-roll"],
          uuid: params.condition.uuid,
          // The system tests an `affects: "target"` EphemeralEffect against
          // the TARGET's contextual clone, where the origin's mark on it reads
          // `self:mark:<slug>` (CheckContext#cloneActor, pf2e 8.5.0) --
          // `target:mark:` never matches there (confirmed live: a marked
          // creature's AC 16 stayed 16 with it and dropped to 14 with this;
          // an unmarked creature's AC is untouched).
          predicate: [`self:mark:${markSlug}`],
        },
      ],
      tokenIcon: { show: true },
      traits: { value: traits },
      context: {
        origin: { actor: actor.uuid, token: tokenUuid, item: item.uuid, spellcasting: null, rollOptions: [] },
        target: { actor: actor.uuid, token: tokenUuid },
        roll: null,
      },
    },
    flags: {
      [MODULE_ID]: { agentSelfEffect: true, markTargetTokenUuid: targetTokenUuid, targetedActionItemId: item.id },
    },
  };
  let created;
  try {
    [created] = (await actor.createEmbeddedDocuments("Item", [source])) ?? [];
  } catch (err) {
    console.error(`#947: applying ${item.name}'s effect failed:`, err.message);
    return { performed: false };
  }
  if (!created) return { performed: false };
  await spendTargetedFeatUse(item);
  return { performed: true, attacks: 0, text: "off-guard against its attacks", tone: "success" };
}

/** #1118: the deps restoreFromPlay needs: a marker's token by uuid, and the
 * removeFromPlay marker effects on an actor. */
export const removedFromPlayDeps = {
  tokenOf: async (_subject, flag) => (flag?.tokenUuid ? await fromUuid(flag.tokenUuid) : null),
  markers: (actor) =>
    (actor?.itemTypes?.effect ?? [])
      .filter((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG])
      .map((e) => ({ id: e.id, flag: e.flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG] })),
  deleteMarkers: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
  // #1855: a returning creature goes back to the space it occupied, or the nearest free one by footprint.
  placeFree: (token, space) => placeReturningToken(token, space),
  whisper: (text) => whisperGmContent(`<p>${foundry.utils?.escapeHTML?.(String(text)) ?? String(text)}</p>`),
};

/**
 * #1859: whether Coordinated Charge's trigger fires: the sequence's own final
 * Strike hit (success or critical success) AND took hit points off an enemy
 * of `user`. A miss, a hit that dealt no damage, an ally target, and a
 * sequence whose Strike never resolved (the Stride failed) raise nothing.
 */
export function coordinatedChargeTriggered(user, struck, result, combat = null) {
  if (!user || !struck || user.isDefeated || !user.token || !struck.token) return false;
  const outcome = Array.isArray(result?.strikeOutcomes) ? result.strikeOutcomes.at(-1) : null;
  if (outcome !== "success" && outcome !== "criticalSuccess") return false;
  if (result.strikeDamaged?.at(-1) !== true) return false;
  // An enemy: hostile by the combat's own sides (forces), else by token disposition.
  return combat ? combatantOpponents(combat, user).some((c) => c.id === struck.id) : struck.token.disposition !== user.token.disposition;
}

/** #1120: Channel Elements -- applies the system's own Effect: Kinetic Aura (the
 * effect the sheet's Channel Elements button applies through the action's
 * selfEffect), with the aura-size choice pre-answered (10 ft, always legal), posts
 * the action card and marks the round (once per round). The action's optional
 * "also use a 1-action Elemental Blast or stance impulse" is not run (a separate
 * candidate). A failed effect creation spends nothing. NEEDS LIVE VERIFICATION:
 * that the system accepts the pre-chosen auraRadius selection (same mechanism as
 * #991's choice effects) and that the Aura rule then registers the aura. */
export async function executeKineticAuraFeat(combat, combatant, candidate) {
  const actor = combatant.actor;
  const item = findFeatItem(actor, candidate.itemId);
  const state = kineticState(actor, { round: combat.round });
  if (!item || !state.isKineticist || state.auraActive) return { performed: false };
  const effect = await fromUuid(item.system?.selfEffect?.uuid ?? KINETIC_SLUGS.auraEffectUuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  try {
    await actor.createEmbeddedDocuments("Item", [auraEffectSource(agentSelfEffectSource(combatant, item, effect), 10)]);
  } catch (err) {
    console.error("#1120: applying the kinetic aura effect failed:", err.message);
    return { performed: false };
  }
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn("#1120: posting the Channel Elements card failed:", err.message);
  }
  await markAuraChannelled(actor, combat.round);
  return { performed: true, attacks: 0, text: `Channel Elements: kinetic aura up (${state.elements.join("/")})`, tone: "success" };
}

/** #1857: Elemental Transformation -- creates the system's own Spell Effect: Elemental Form on the actor with its
 * ChoiceSet preset to the kinetic element and the heightened rank as the effect's level (the BattleForm brackets
 * read it). Everything is re-derived from the live actor; the candidate's element/rank must agree. The effect is
 * created first, so a failure spends nothing; the use is not recorded as a #1077 form. */
export async function executeElementalTransformationFeat(combat, combatant, candidate) {
  const actor = combatant.actor;
  const item = findFeatItem(actor, candidate.itemId);
  const now = item ? elementalTransformationNow(actor, item) : null;
  if (!now || now.element !== candidate.element || now.rank !== candidate.rank || !(item.system?.frequency?.value > 0)) return { performed: false };
  const { effectUuid, choiceFlag } = now.descriptor.params;
  const effect = await fromUuid(effectUuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  try {
    const preset = presetChoices(agentSelfEffectSource(combatant, item, effect), { [choiceFlag]: now.element });
    if (!preset) return { performed: false };
    const source = foundry.utils.mergeObject(preset, { system: { level: { value: now.rank } } });
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error("#1857: applying Elemental Form failed:", err.message);
    return { performed: false };
  }
  await spendTargetedFeatUse(item);
  return { performed: true, attacks: 0, text: `${item.name}: Elemental Form (${now.element}, rank ${now.rank})`, tone: "success" };
}

/** #915: PF2e never stacks a valued condition -- "you take the higher
 * value" -- whereas actor.increaseCondition(slug, {value}) adds to an
 * existing one. Returns whether anything changed. */
export async function applyNpcAbilityCondition(actor, { slug, value, sourceFamily = null, sourceActorId = null }) {
  const existing = actor.getCondition?.(slug) ?? null;
  if (value == null) {
    if (existing) return false;
    const made = await actor.increaseCondition(slug);
    await tagConditionSource(made, sourceFamily, sourceActorId);
    return true;
  }
  const current = existing?.value ?? 0;
  if (existing && current >= value) return false;
  const made = await actor.increaseCondition(slug, { value: existing ? value - current : value });
  // #1607: only a condition item this call created is tagged; one it merely
  // raised (an existing, possibly spell-made Slowed) is never retro-tagged.
  if (!existing) await tagConditionSource(made, sourceFamily, sourceActorId);
  return true;
}

/** Removes the tracked expiries (and the conditions they track) of one
 * sustained ability, optionally for a single target. */
export async function endSustainedConditions(combat, sourceId, slug, targetId = null) {
  const current = combat.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [];
  const removed = current.filter((e) => sustainTagMatches(e, sourceId, slug, targetId));
  if (!removed.length) return;
  await combat.setFlag(MODULE_ID, "npcAbilityExpiry", current.filter((e) => !removed.includes(e)));
  for (const entry of removed) await removeTrackedCondition(combat, entry);
}

export function sustainTargetInArea(combat, source, target, entry) {
  const shape = entry.shape ?? {};
  if (!shape.areaType) return true;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  return nearestSquares(source, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= (shape.distanceFeet ?? 0); // #4441
}

export function sustainAlliesInView(combat, source, entry) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const trusted = new Set(entry.trustedAllies ?? []);
  return combatantAllies(combat, source)
    .filter((c) => combatantsSee(combat, source, c))
    .map((c) => ({
      tokenId: c.tokenId ?? c.token?.id ?? c.token?.document?.id ?? null,
      name: c.name,
      distance: nearestSquares(source, c, gridSize, chebyshevSquares), // #4441
      trusted: trusted.has(c.tokenId ?? c.token?.id),
    }))
    .filter((c) => c.tokenId);
}

/** #1624 / #1625: the deps the GM's sustained-effects dialog needs for
 * `source`'s abilities: the AI's own mark removal / extension, with the
 * source's allies as a plain list (no line-of-sight requirement). */
export function gmSustainedDeps(combat, source) {
  const dismiss = dismissDepsFor(combat);
  return {
    ...dismiss,
    extendMark: (target, t, entry, designated) => extendSustainedMark(combat, source, target, t, entry, designated),
    alliesOf: (combatant = source) =>
      combatantAllies(combat, combatant)
        .map((c) => ({ tokenId: c.tokenId ?? c.token?.id ?? c.token?.document?.id ?? null, name: c.name }))
        .filter((a) => a.tokenId),
    whisper: whisperGmContent,
  };
}

/** #1102: a compelled AI creature's candidates are narrowed to moving toward
 * the source (or doing nothing), the way #987's restriction narrows to its
 * escape save. */
export function withCompulsion(list, combat, combatant) {
  try {
    const compulsion = compulsionOf(combat, combatant.id) ?? ongoingCompulsionOf(combat, combatant.id); // #2381: Beckoning Call
    if (!compulsion) return list;
    const source = combatantById(combat, compulsion.sourceCombatantId);
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    return compelledCandidates(list, combatant, {
      compulsion,
      isAgentControlled: (c) => c.getFlag?.(MODULE_ID, "agentControlled") === true,
      isAdjacent: () =>
        !!source && nearestSquares(combatant, source, combat.scene?.grid?.size ?? 100, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= gridDistanceFt, // #4441
      report: (text) => {
        const key = `${combat.id}:${combat.round}:${combatant.id}`;
        if (compulsionReported.has(key)) return;
        compulsionReported.add(key);
        whisperGmContent(`<p>${text}</p>`).catch(() => {});
      },
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: narrowing a compelled creature's candidates failed:`, err?.message);
    return list;
  }
}

const forcedStrikeReported = new Set(); // #2835: one GM line per creature per round

/** #2835: Stoke the Fervent's forced Strike. An affected module-driven creature on its last action of a turn it has not Struck in is narrowed to
 * Strikes: enemies first, else the allies it can reach with a ready Strike, else its turn ends with a GM line (forced-strike.mjs holds the
 * rule). `readyActions` are the creature's usable Strikes and `allies` the candidate builder's ally list (id, name, distanceSquares). */
export function withForcedStrike(list, combat, combatant, turnState, readyActions, allies) {
  try {
    const marker = forcedStrikeOn(combatant.actor);
    if (!marker) return list;
    return forcedStrikeCandidates(
      list,
      combatant,
      {
        forced: true,
        agentControlled: combatant.getFlag?.(MODULE_ID, "agentControlled") === true,
        actionsRemaining: turnState?.actionsRemaining,
        attackActionUsed: turnState?.attackActionUsed === true,
        hasReadyStrike: Array.isArray(readyActions) && readyActions.length > 0,
      },
      {
        allyStrikeCandidates: () =>
          buildStrikeCandidates({ readyActions, opponents: [...(allies ?? [])].sort((a, b) => a.distanceSquares - b.distanceSquares), mapIncrement: turnState?.mapIncrement ?? 0 }),
        report: (text) => {
          const key = `${combat.id}:${combat.round}:${combatant.id}`;
          if (forcedStrikeReported.has(key)) return;
          forcedStrikeReported.add(key);
          whisperGmContent(`<p>${text}</p>`).catch(() => {});
        },
      },
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #2835: narrowing a creature that must Strike failed:`, err?.message);
    return list;
  }
}

/** #925: logs the action `combatant` just took and refreshes its turn card.
 * `executionResult` is whatever the candidate's executor returned. */
export async function recordAgentAction(
  combat,
  combatant,
  candidate,
  executionResult,
  rationale,
  source = "model",
  decisionInfo = null,
) {
  traceRecordAgentAction("record-enter", combatant, candidate, executionResult); // #3708
  let display;
  try {
    display = describeAgentAction(candidate, executionResult, {
      nameOf: (id) => agentDisplayName(combat, id),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #925: describing the AI action failed:`, err?.message);
    traceRecordAgentAction("record-describe-failed", combatant, candidate, executionResult); // #3708
    return;
  }
  const round = combat.round ?? 0;
  // #1109: a Strategic Assessment reveal this Strike made (GM-only field).
  let assessment = null;
  try {
    assessment = await takeAssessment(combatant.actor?.uuid);
  } catch {
    assessment = null;
  }
  const stored = await appendAgentActionRecord(combat, {
    combatantId: combatant.id,
    tokenId: combatant.token?.id ?? combatant.tokenId ?? null,
    round,
    turn: combat.turn ?? 0,
    candidateId: candidate.id ?? null,
    type: candidate.type ?? null,
    kind: candidate.kind ?? null,
    cost: candidate.cost ?? null,
    summary: display.summary,
    target: display.targetId ? { id: display.targetId, name: display.targetName } : null,
    result: display.result,
    gmNote: [display.gmNote, ...placementNoteLines(candidate)].filter(Boolean).join("\n") || display.gmNote, // #4242: GM-only: why the area's centre was chosen
    rationale: rationale || null,
    source,
    // #1188: a declined soul-ability record is GM-only (nothing was done).
    visibility: combatant.token?.hidden === true || decisionInfo?.gmOnly === true ? "gm" : "all",
    // #952: GM-only decision details (#950's visibleRecords never passes
    // these to a non-GM).
    ...decisionDetailFields(decisionInfo),
    ...(assessment ? { assessment } : {}),
    // #1120: kinetic aura/junction state and spellshape use (GM-only fields).
    ...historyStateFields(candidate, executionResult, combatant, round),
    // #1117: Mythic Points this action spent (GM-only fields).
    ...(Number.isInteger(executionResult?.mythic?.spent)
      ? { mythicSpent: executionResult.mythic.spent, mythicBefore: executionResult.mythic.before, mythicAfter: executionResult.mythic.after }
      : {}),
  });
  traceRecordAgentAction("record-stored", combatant, candidate, executionResult, `stored=${Boolean(stored)}`); // #3708: the card render, then fireActionFinished, follow
  if (stored) await renderAgentTurnCard(combat, combatant.id, round);
  try { await fireActionFinished(combat, combatant, { executionResult, candidate }); } catch { /* #3446: a hazard's free action never reaches the turn */ }
}

/**
 * #1117: appends a Mythic Point event that is not an agent decision (Rewrite
 * Fate on a roll, a gain trigger) to the AI history, so the GM sees what a
 * point was spent on or earned by. `event` = `{ kind, summary, text, spent,
 * before, after }` (`spent` negative for a gain). The row is public unless the
 * token is hidden; the point fields are GM-only (see ui/ai-action-log-view).
 * Never throws.
 */
export async function recordMythicEvent(combat, combatant, event) {
  try {
    if (!combat || !combatant || !event) return;
    const round = combat.round ?? 0;
    const stored = await appendAgentActionRecord(combat, {
      combatantId: combatant.id,
      tokenId: combatant.token?.id ?? combatant.tokenId ?? null,
      round,
      turn: combat.turn ?? 0,
      candidateId: null,
      type: "mythic",
      kind: event.kind ?? null,
      cost: null,
      summary: event.summary,
      target: null,
      result: { text: event.text, tone: "neutral" },
      gmNote: null,
      rationale: null,
      source: "model",
      visibility: combatant.token?.hidden === true ? "gm" : "all",
      mythicSpent: event.spent,
      mythicBefore: event.before,
      mythicAfter: event.after,
    });
    if (stored) await renderAgentTurnCard(combat, combatant.id, round);
  } catch (err) {
    console.error(`${MODULE_ID} | #1117: recording the Mythic Point event failed:`, err?.message ?? err);
  }
}
