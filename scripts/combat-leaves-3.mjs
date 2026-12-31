/**
 * #2388: the fourth leaf layer of scripts/dungeon-combat.mjs (what depended only on combat-primitives.mjs, combat-leaves.mjs and combat-leaves-2.mjs: nothing here refers to anything left in the
 * core). Moved verbatim, in source order; every export is re-exported by dungeon-combat.mjs, which also imports what it still uses.
 * This module never imports dungeon-combat.mjs. The module-level `let` bindings stay in the core: their writers are above layer 0.
 */
import { nearestSquares, nearestSegmentToken } from "./troop-reach.mjs"; // #4441
import { rageRoundsRemaining } from "./rage-rounds.mjs"; // #3318
import { shieldBlockStateOf, afterShieldBlock } from "./shield-cantrip.mjs"; // #4026
import { isSelfSequence, selfSequenceOffer } from "./sacred-defense.mjs"; // #3338
import { energyTypesTakenWithin } from "./damage-types-taken.mjs";
import { actorHasEffectSlug } from "./marked-target-requirements.mjs";
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { endArcaneShroudEffects } from "./arcane-shroud.mjs"; // #2240
import { isWarshardWeapon } from "./warshard-weapon.mjs";
import { parseReactiveStrikeWeaponRestriction, MAX_ACTIONS_PER_TURN } from "./agent-candidates.mjs";
import { isRegenerationActive } from "./npc-regeneration.mjs";
import { bondedWithHost, bondedOrAdjacentToWard, bondTargetToken } from "./bond.mjs";
import { oncePerTurnGuard, roundGuard } from "./aura-linked-save.mjs";
import { parseSaveAbility, describeNpcAbility, npcAbilityExcludesTarget, descriptorForShape } from "./npc-ability-parse.mjs";
import { blindheimEntryFor, getBlindheimTable } from "./blindheim-light.mjs"; // #2271
import { pleromaEntryFor } from "./pleroma-spheres.mjs"; // #2981
import { ongoingOffered, getOngoingTable } from "./npc-ongoing-effects.mjs"; // #2381
import { soundMimicryEntryFor, getSoundMimicryTable } from "./sound-mimicry.mjs"; // #2765
import { endedByEntryFor, getEndedByTable } from "./npc-ended-by.mjs"; // #2382
import { suspendBrandEntryFor, getSuspendBrandTable } from "./suspend-soul.mjs"; // #2766
import { isLightOfAvariceAction } from "./light-of-avarice.mjs"; // #2353
import { inMarkerHolds } from "./scene-marker.mjs";
import { wieldingTwoMelee, oneHandedWeaponHandFree, onlyWielding, hpBelow } from "./npc-own-state.mjs";
import { bleedingNearbyInCombat, SOBER_FLAG } from "./npc-rage.mjs"; // #2260, #2834
import { loadNearbyTable, matchNearbyEntry, nearbyCreaturesFor, pickNearest } from "./npc-nearby-creature.mjs";
import { getRiderTable, divineWeaponEntryFor } from "./npc-spell-weapon-riders.mjs";
import { loadDrainTable, drainEntryFor, drainCheckNeeded } from "./npc-drain.mjs";
import { loadGrabSaveTable, grabSaveEntryFor, grabSaveTargets } from "./npc-grab-save.mjs";
import { attachedHostOf } from "./attach-record.mjs"; // #2738
import { hasSmotheringBlind } from "./smothering-grasp-live.mjs"; // #2371
import { reflectionCopyableCount } from "./mortal-reflection-live.mjs"; // #2372
import { isLivingActor, targetHasTrait } from "./npc-blood-drain-apply.mjs"; // #2367, #2795
import { alreadyDrainedBy } from "./until-healed.mjs"; // #2367
import { hasBlood, lastStrikeTargetId } from "./blood-target.mjs"; // #2368
import { isHiddenBondedGuardian, retaliateGate } from "./bond-lifecycle.mjs";
import { loadGatedTable, gatedEntryFor, entryWired, evaluateGate, consumptionPlan, liveStacks, usesFlagRecharge, GATED_SELF_FLAG } from "./npc-gated-self.mjs";
import { applyGatedSelf } from "./npc-gated-self-apply.mjs";
import { loadSwallowTable, swallowEntryFor, swallowDecision } from "./npc-swallow.mjs";
import { requireAllNamedStrikes } from "./npc-move-trailing.mjs";
import { makeTerrainContext, terrainAt } from "./terrain.mjs";
import { isAtopRockOrEarth } from "./rock-earth-terrain.mjs";
import { visibilityBetween } from "./light-adapter.mjs";
import { lastActionSatisfies } from "./npc-strike-shapes.mjs";
import { describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { hearsAndUnderstands, parseTelepathyRangeFeet, isOgre, isEvil } from "./hear-and-understand.mjs";
import { readBrainState, emptyBlisters, writeBrainState, SECURE_BRAIN_SLUG } from "./npc-brain-collect.mjs";
import { auraRadiusFeet, averageHealFormula } from "./npc-area-heal.mjs";
import { soulAbilityPolicy, targetIsPc, SOUL_ALWAYS_ALLOWED_FLAG } from "./npc-dying-abilities.mjs";
import { recordCorpseConsumed } from "./pc-corpses.mjs";
import { buildCrimsonShroudSwirlEffect } from "./npc-timed-self-state.mjs";
import { isInhabiting } from "./inhabit-body.mjs";
import { corpseDisplayName, readCorpseRecord, describeCorpseAge } from "./corpses.mjs";
import { markModuleDeletion } from "./breath-hooks.mjs";
import { isUnlimitedCurse } from "./curse.mjs";
import { escapeDegreeFromRoll, escapeMarkerOf, freeFromEscape } from "./flash-web.mjs"; // #2382: the web and the ended-by Escape
import { mirrorImmunity, secondsWindow } from "./immunity-effect.mjs";
import { readSustaining, recordSustaining, isImmuneToAbility, buildSustainCandidates, buildDismissCandidates, lapseReason } from "./sustained-effects.mjs";
import { spellSustainCandidates } from "./spells-in-play-turn.mjs"; // #2346
import { deriveMountStats, summonerStatsOf } from "./summon-derive.mjs";
import { MOUNT_BLOCKING_CONDITIONS, mountLockoutActive, activeMountOf, findMountSpot, mountPartnerIds } from "./mount.mjs";
import { unitedPartnerIds, coverSharedWith } from "./united-companions.mjs"; // #3985
import { currentForm, formSharesSpaces } from "./form-state.mjs";
import { getAbilityMemory } from "./ability-memory.mjs";
import { requiredCombatants } from "./ally-event-targets.mjs"; // #3356
import { rollTurn, snapshotHeld, getCreatureLog, setCreatureLog, lastActionWas, usedAbilityRecently, heldCreatureTookDamage, dealtDamageSince, actionsTaken } from "./creature-events.mjs";
import { hasTakenDamage } from "./damage-taken-record.mjs"; // #2833
import { footprint, overlaps } from "./placement.mjs";
import { removeRune } from "./trigger-rune.mjs";
import { actorSizeOf as areaActorSizeOf } from "./area-move.mjs";
import { currentGrabTarget, currentGrabTargets } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { deflectingShotWeapon, wieldedWeapons } from "./firearm-state.mjs";
import { buildFeatureContext, readFeatureState } from "./agent-feature-state.mjs";
import { summarizeTargetedFeat, OFF_GUARD_CONDITION_UUID } from "./feat-action-shapes.mjs";
import { consumeSpellshape, reactionWastesSpellshape } from "./spellshape-state.mjs";
import { canSpendMythic } from "./mythic-points.mjs";
import { REMOVED_FROM_PLAY_FLAG, resolveFeatDC, restoreFromPlay, sequenceRequirementsHold } from "./feat-action-sequences.mjs";
import { readAntagonizeMap, sensesAntagonizer, evaluateAntagonizeEntry } from "./antagonize.mjs";
import { reactionItemsFor, moveTriggerIndex, approachTriggerIndex, withinFeet, isAdjacentSquares, decideReaction, isHitOutcome, reactionGmNoteHtml, reactionDefById, parseCrumbleDepthFeet, isActionSkillCheck, hasAttackTraitOption } from "./npc-reactions.mjs";
import { parseFerocityRider, dyingStrikeLimb, dyingStrikeIsRandom, isAdjacent } from "./npc-reactions-death.mjs";
import { allyInChampionAura, championAuraFeet, readTextResistance, readAegisRider, readGlimpseNumbers, readIronCommandNumbers } from "./npc-reactions-ally.mjs";
import { isMagicalSave, saveBonusOutcome } from "./character-reaction-feats.mjs";
import { saveReactionApplies, runSaveReaction } from "./npc-reactions-saves.mjs";
import { isFrequencyAvailable } from "./frequency-refill.mjs"; // #2289
import { splitmix32, seedFromString } from "./prng.mjs";
import { classifyTinkerTarget } from "./npc-check-heal.mjs";
import { canTargetState, stateFor, effectiveDetection } from "./stealth-detection.mjs";
import { actorIsDeafened, createCopiesOnEachSegment, createOnEachSegment, dedupeTroopCombatants, deleteOnEachSegment, troopConditionValue, troopConditions, troopHasCondition, troopSegmentActors, troopTokens } from "./troop-segments.mjs"; // #2530, #3445, #3479
import { coverTokensOf, pickCoverSegments } from "./troop-cover.mjs"; // #2530
import { coverBetween } from "./cover-calc.mjs"; // #2530
import { effectTraitsToCheck, buffEffectTraits, immuneTraitsOf } from "./effect-trait-immunity.mjs"; // #3122, #3130
import { extraReactionAgainst } from "./extra-reaction.mjs"; // #3609
import { stepUsesStrikeFields, pickStrikeAction } from "./sequence-strike-fields.mjs"; // #3163
import { MODULE_ID, stealthDefaults, STEALTH_BREAK_TYPES, gmNote, isDyingDefeatedCharacter, isDownedCharacter, combatantAllies, REACH_EPSILON, actionItemSlug, matchMultiStrikeActionSlug, actorActionItems, isReactiveStrikeInScope, glanceBlocked, initiativeIndexOf, reactionDecisionNote, OTHER_TRIGGERED_KINDS, grabEscapeDc, postSelfReactionChat, FREEABLE_CONDITION_SLUGS, actorHasAnyConditionOf, isGmLessCombat, soulConfirmationRecord, featActionCost, actorAlreadyHasEffectFrom, findActiveStanceEffectId, actorHasCondition, weaponIsRanged, heldItemsOf, itemNameIncludes, eventsOfCtx, strikeReachFeet, npcMeleeReachFeet, CHECK_HEAL_CAP, rankAreaHealEntries, hpMissing, plural, EIGHT_DIRECTIONS, PUPPETEER_CAP, placedAt, isUndeadActor, INFUSED_FLAG, INFUSED_BY_FLAG, strikeUsable, sequenceStrikeDescriptor, COMPOSITE_FEAT_SLUGS, tokenCell, sceneBounds, sceneWallBlockedEdges, cellOccupied, sameSideAs, SAVE_OUTCOME_LABELS, footprintCells, SWALLOW_OFF_GUARD_FLAG, strideStrikeLimbs, actorSizeOf, isActiveGmClient, combatantById, findCombatantByTokenId, tokenIdFromUuid, timedEntryByKey, isMoveActionCandidate, applyNpcSelfHeal, writeLargerTempHp, postNpcSelfUsage, endOfTargetsNextTurn, abilityRequiresHold, roundUseKey, sustainedAlive, whisperGmContent } from "./combat-primitives.mjs";
import { logOfferedOptions } from "./offered-options-log.mjs"; // #2143
import { forcedRequesterFor } from "./forced-decisions.mjs"; // #4188
import { endsWithCombatOnly } from "./combat-scoped-effect.mjs"; // #2905
import { ownEffectPresent } from "./impulse-sustain.mjs"; // #2490
import { isHelplessTarget, helplessInReachOfCombatant } from "./npc-helpless-target.mjs"; // #2944
import { livePlayerReactionOwners, isAiSource, isHostileSpellCard, isModuleCombat, isBurrowedCombatant, combatantOpponents, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, setAbilityRecharge, getReactionUsed, markReactionUsed, thrownStrikeFor, reactionDecisionRequester, featGatingTraits, noteMissingMarker, ownStateHeldItems, underFearEffect, hasAbilityImmunity, actorIsSilenced, runeMarkerOf, freeFromRuneHold, targetedStrikeActionAllowed, readyMeleeStrikeActions, hasLineOfSight, walkStepsOnTerrainBare, existingCoverLevel, readSwallows, moveElevationFor, forbiddenCellChecker, moverSpeedsOf, whisperAntagonize, getNpcAbilityImmunityUntil, recordNpcAbilityExpiry, agentSelfEffectSource, timedStateOf, timedItemFor, cannotActNow, timedSwirlOf, escalationSkipped, recoverFromPersistent, appendAgentActionRecord, renderAgentTurnCard } from "./combat-leaves.mjs";
import { isReactionActor, createCombat, stealthAwarenessFor, revealSneakerAfterAttack, isAbilityRecharged, strikeReactionAt, requestPlayerReactionDecision, applyDamageWithAllyResistance, handleAttackForRetaliationInner, actorIsAiControlled, heldCreaturesOf, allyMatchesBuffFilter, resolveAllyHealTargets, standingOpponents, checkHealPool, resolveAreaHealRecipients, eligibleBrainCorpses, soulModeNow, readInfusedCorpse, eligibleFontCorpses, mountSpotContext, mistDeps, runeRemovalDeps, targetedStrikeActionFor, sequenceWeaponMatches, twinFeintStrikePair, lungeStrikeFor, getAgentTurnState, setAgentTurnState, hostileFootprints, spendSaveReactionEconomy, activeCoverCells, livingCoverFootprints, swallowRecordOf, readGateFacts, swallowTargetScope, followSwallowed, buildMoverCellCost, npcMoveStrikeActions, npcMoveStrikeFrom, readyNpcStrikes, creaturesInShapeAt, recordAntagonizeFloor, removeAntagonizeEntries, isNpcAbilityTurnImmune, timedEffectsOf, settleTimedSelfState, applyNpcWeaponRider, removedFromPlayDeps, applyNpcAbilityCondition, endSustainedConditions, sustainAlliesInView, recordAgentAction } from "./combat-leaves-2.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { traceTimedHook, actorGoneAfterDelete } from "./timed-hook-trace.mjs"; // #3696
import { hazardousRegionAt, untriggeredTrapNamesAt } from "./combat-leaves.mjs"; // #3671: Warding Shift never moves an ally onto a hazard
import { chooseForcedCell, stepInto, moveCreatureTo } from "./forced-move-single.mjs"; // #3671
import { placeToken } from "./scripted-move.mjs"; // #3820

/** #616: true when every sneaker is unnoticed by this hostile (it takes no offensive action). */
export function isUnawareHostile(combat, combatant) {
  return Boolean(stealthAwarenessFor(combat, combatant)?.unaware);
}

/** #616: ids of sneakers this hostile may Seek: only when it has no observed target. */
export function seekableSneakerIds(combat, combatant) {
  const awareness = stealthAwarenessFor(combat, combatant);
  if (!awareness || awareness.targetable.length) return [];
  return awareness.seekable;
}

/**
 * #616: a sneaker's own attack roll (Strike or spell attack) reveals its
 * position: its unnoticed/undetected pairs become hidden (`afterAttack`);
 * observed pairs and other sneakers are untouched, and a hostile Seek can
 * later upgrade hidden again. Acts only on the active GM client, only for a
 * sneaker (a key of the detection matrix) in a module combat; a hostile's or
 * non-sneaker's attack, a non-attack message, or no active combat is a no-op
 * with no matrix write. Posts a chat line only when something changed.
 */
export async function handleStealthBreakMessage(message, deps = {}) {
  const d = { ...stealthDefaults, ...deps };
  const isGm = d.isActiveGm ?? (game.users?.activeGM?.isSelf ?? game.user?.isGM);
  if (!isGm) return;
  if (
    !STEALTH_BREAK_TYPES.has(message?.flags?.pf2e?.context?.type) &&
    !isHostileSpellCard(message)
  )
    return;
  const actorId = message.actor?.id ?? message.speaker?.actor;
  if (!actorId) return;
  const combats = d.combats ?? game.combats?.contents ?? [];
  for (const combat of combats) {
    if (!isModuleCombat(combat)) continue;
    const matrix = combat.getFlag?.(MODULE_ID, "detection");
    if (!matrix) continue;
    const sneaker = combat.combatants.find(
      (c) => c.actor?.id === actorId && Object.hasOwn(matrix, c.id),
    );
    if (!sneaker) continue;
    // #972: Pounce's "remains hidden until after the attack" -- the break
    // for exactly this attack is deferred; clearPounceDeferral reveals.
    if (combat.getFlag?.(MODULE_ID, "stealthBreakDeferred")?.combatantId === sneaker.id) return;
    await revealSneakerAfterAttack(combat, sneaker, d);
    return;
  }
}

/** #1296: create the Combat (flags, forces, combatants) without rolling initiative or starting it. */
export async function stageCombatForEncounterId(scene, encounterId, { forces = null, loot = null, participants = null } = {}) {
  const created = await createCombat(scene, "encounterId", encounterId, { forces, loot, ...(participants ? { participants } : {}) });
  return created?.combat ?? null;
}

/** #616: `combatantOpponents` minus any opponent that `combatant` has not
 * observed per the combat's stealth detection matrix (keyed sneaker id ->
 * hostile id). Combatants absent from the matrix are always observed, so a
 * no-sneaker combat is unchanged and party-side targeting of hostiles is
 * unaffected. Targeting only: physical blocking must keep using the
 * unfiltered `combatantOpponents`. */
export function detectableOpponents(combat, combatant) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  // #1424: a target the light model reads as hidden to THIS observer (darkness
  // it cannot see through) is dropped like any other hidden state; concealed
  // stays targetable (the Strike rolls a flat check instead). Reads degrade
  // to clear, and the lightAffectsVisibility setting switches it off.
  return targetablePool(combat, combatant).filter((c) =>
    canTargetState(
      effectiveDetection(
        matrix ? stateFor(matrix, c.id, combatant.id) : undefined,
        visibilityBetween(combat, combatant.token, c.token),
      ),
    ),
  );
}

/** The opponents `combatant` may ever target, before any detection filter (shared by `detectableOpponents` and `lightHiddenOpponents`). */
function targetablePool(combat, combatant) {
  // #1422: a Crumble-burrowed creature is underground, not a valid target.
  return swallowTargetScope(combat, combatant, combatantOpponents(combat, combatant).filter((c) => !isBurrowedCombatant(c) && !isHiddenBondedGuardian(c))); // #2011: a hidden bonded guardian is never a target
}

/**
 * #4075: the opponents `detectableOpponents` drops ONLY because the light model reads them as hidden to `combatant` (total darkness and no
 * darkvision or precise non-visual sense; low-light vision does not see in darkness). RAW (Hidden): the attacker "must succeed at a flat check
 * (DC 11) when targeting you with an attack, spell, or other effect", so such an opponent is a legal target for an action that rolls that check
 * (the Strike, the single Elemental Blast and every spell attack roll `lightFlatCheckMisses` first; the single-target save, debuff and dual-harm casts roll it too, #4132; an area effect is exempt and stays out). A creature the stealth matrix holds as hidden, undetected or unnoticed is NOT
 * listed (no flat check is rolled for it: named limit). Never carry this list into reactions, flanking, off-guard or area sets.
 */
export function lightHiddenOpponents(combat, combatant) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  return targetablePool(combat, combatant).filter((c) => {
    const state = matrix ? stateFor(matrix, c.id, combatant.id) : undefined;
    return canTargetState(state) && visibilityBetween(combat, combatant.token, c.token) === "hidden";
  });
}

/**
 * #915: the Foundry-touching half of NPC-ability readiness -- parses each
 * action item with npc-ability-parse.mjs's pure parser, drops anything out
 * of frequency uses or still recharging (the same name-derived slug and
 * `abilityRecharge` store breath weapons use), and splits survivors into
 * area (template / group-range) vs single-target (range) lists. `targets`
 * (opponent/ally combatants) are checked against the system's own
 * `actor.isImmuneTo(item)` -- a mindless creature immune to mental effects
 * is never counted or targeted. Area placements are computed by the caller
 * (getPendingAgentTurn), which owns the canvas.
 */
export function computeReadyNpcAbilities(combat, combatant, targets = []) {
  const readyAreaAbilities = [];
  const readySingleTargetAbilities = [];
  for (const item of actorActionItems(combatant.actor)) {
    if (blindheimEntryFor(item, getBlindheimTable())) continue; // #2271: the Blindheim's Spotlight is the reviewed light switch, not a report-only area save
    if (pleromaEntryFor(combatant.actor, item)) continue; // #2981: the Pleroma's Generate Sphere is the reviewed sphere, not a report-only area save
    if (ongoingOffered(item, getOngoingTable())) continue; // #2381: a reviewed ongoing-effect text has its own offer, not a report-only save
    if (soundMimicryEntryFor(item, getSoundMimicryTable())) continue; // #2765: Luring Cry is the reviewed offer (sound-mimicry.mjs), not a report-only save
    if (endedByEntryFor(item, getEndedByTable())) continue; // #2382: a reviewed ended-by text has its own offer, not a report-only save
    if (suspendBrandEntryFor(combatant.actor, item, getSuspendBrandTable())) continue; // #2766: Suspend Soul is the reviewed single-target offer (suspend-soul.mjs), not a report-only save
    if (isLightOfAvariceAction(item)) continue; // #2353: the Nalfeshnee's Light of Avarice is the reviewed prose entry, not a report-only save
    const descriptor = parseSaveAbility(item);
    if (!descriptor) continue;
    // #1104: Hurricane Blast / Solidify Mist move or immobilize allies and
    // pick one creature themselves -- they are offered through the
    // area-move entries (computeNpcSummonEntries), never as a plain area save.
    if (descriptor.family === "areaMove") continue;
    // #1795: a requirement-gated ability (Focus Gaze: the Solar Flare aura is active) is offered only while it holds.
    if (!abilityRequiresHold(combatant.actor, descriptor.requires)) continue;
    const uses = descriptor.frequency?.value;
    if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
    const worldTime = globalThis.game?.time?.worldTime ?? 0;
    // #1097: Focus Beauty is once per turn per target.
    const usedThisTurn = descriptor.oncePerTurnPerTarget ? getAgentTurnState(combat, combatant.id) : null;
    const immuneIds = targets
      .filter((t) => {
        if (worldTime < getNpcAbilityImmunityUntil(combat, item.id, t.id)) return true;
        if (isNpcAbilityTurnImmune(combat, item.id, t.id)) return true;
        if (usedThisTurn && !oncePerTurnGuard(usedThisTurn, item.name, t.id).allowed) return true;
        // #1785: Focused Gaze is once per round per target.
        if (descriptor.oncePerRoundPerTarget && !roundGuard(getAbilityMemory(combat, combatant.id, roundUseKey(slug, t.id)), combat.round ?? 0).allowed) return true;
        // #935: outside the ability's stated targets ("Any non-boggard").
        if (npcAbilityExcludesTarget(descriptor, t.actor, { sourceLevel: combatant.actor?.level })) return true;
        try {
          // #1102: Haunting Melody affects mindless creatures.
          return isImmuneToAbility(t.actor, item, descriptor.targeting);
        } catch {
          return false;
        }
      })
      .map((t) => t.id);
    const base = {
      itemId: item.id,
      slug,
      name: item.name,
      mode: descriptor.mode,
      cost: descriptor.cost,
      summary: describeNpcAbility(descriptor),
      affectsAllies: descriptor.affectsAllies,
      immuneIds,
      // #1608: "standing atop" -- airborne creatures are never in the area.
      ...(descriptor.groundOnly ? { groundOnly: true } : {}),
    };
    if (descriptor.shape.areaType) {
      readyAreaAbilities.push({
        ...base,
        areaType: descriptor.shape.areaType,
        distanceFeet: descriptor.shape.distanceFeet,
        rangeFeet: descriptor.shape.rangeFeet ?? null,
      });
      // #4521: "the zoaem's choice of a @Template[A] or a @Template[B]": a second entry for the other shape. It rides the SAME `base` (so the one immunity, recharge, frequency and
      // cost gate above applies once per item: one use serves either), with its own slug so a model pick and `runCandidate` name exactly one.
      if (descriptor.alternateShape) {
        const alt = descriptorForShape(descriptor, "alternate");
        readyAreaAbilities.push({
          ...base,
          slug: `${slug}--alternate`,
          name: `${item.name} (${alt.shape.areaType})`,
          summary: describeNpcAbility(alt),
          areaType: alt.shape.areaType,
          distanceFeet: alt.shape.distanceFeet,
          rangeFeet: alt.shape.rangeFeet ?? null,
          shapeKey: "alternate",
        });
      }
    } else {
      readySingleTargetAbilities.push({ ...base, rangeFeet: descriptor.shape.rangeFeet });
    }
  }
  return { readyAreaAbilities, readySingleTargetAbilities };
}

/**
 * Every currently-eligible Reactive Strike opportunity against `mover` —
 * one entry per agent-controlled opponent with an unused reaction this
 * round, an in-scope Reactive Strike/Attack of Opportunity item, and a
 * ready melee Strike action that reaches `mover`'s current position — a
 * ranged action's own range increment doesn't count (#21: PF2e's Reactive
 * Strike is a melee Strike only). Pure detection: takes no action itself,
 * so every trigger source (a ranged attack-roll chat message, an agent's
 * own Stride, a GM's manual check) shares one answer to "who gets to react
 * right now."
 */
export function findReactiveStrikeOpportunities(
  combat,
  mover,
  gridSize,
  gridDistanceFt,
) {
  const opportunities = [];
  // #616: a reactor must have OBSERVED the mover (the mover is the matrix
  // row, the reactor the column) -- not the reverse, which is what
  // `combatantTargets(combat, mover)` filters on.
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const reactors = combatantOpponents(combat, mover)
    .filter((c) => !isDownedCharacter(c))
    .filter((c) => canTargetState(stateFor(matrix, mover.id, c.id)));
  for (const reactor of reactors) {
    if (!reactor.getFlag(MODULE_ID, "agentControlled")) continue;
    if (getReactionUsed(combat, reactor.id, combat.round) && !extraReactionAgainst(reactor, mover)) continue; // #3609: Create Opening's extra reaction is a Reactive Strike against that opponent
    const item = (reactor.actor?.items ?? []).find(isReactiveStrikeInScope);
    if (!item) continue;
    // #91: reach alone doesn't mean a Reactive Strike can actually land --
    // a reach weapon can measure "in range" straight through a solid wall.
    if (!hasLineOfSight(combat, reactor.token, mover.token)) continue;

    const matched = strikeReactionAt(
      reactor,
      parseReactiveStrikeWeaponRestriction(item.name),
      nearestTokenOf(reactor, mover, gridSize), // #4441
      gridSize,
      gridDistanceFt,
    );
    if (!matched) continue;

    opportunities.push({ reactor, actionSlug: matched.slug });
  }
  return opportunities;
}

/**
 * #931: every (reactor, registry reaction) pair a Strike-kind reaction
 * trigger fires for against `mover` -- #202's shared gates (an
 * agent-controlled, not-downed opponent that OBSERVED the mover, with its
 * reaction unused this round, line of sight, a ready melee Strike in reach,
 * the item's limb restriction) generalized to every Strike reaction in the
 * registry (npc-reactions.mjs).
 *
 * `event.trigger` picks the registry rows (`def.triggers`). For a `move`
 * event, `event.path` is the mover's positions (origin first, destination
 * last) and each reaction fires at `moveTriggerIndex` of its own
 * `moveTrigger` -- reach and line of sight are measured to each position.
 * Every other trigger measures to the mover's current position. `ctx`
 * carries `{ item, actionSlug, triggerIndex, point }`. `event.onlyDisrupting`
 * keeps only reactions that can disrupt the move (Twisting Tail, Wing
 * Rebuff); `event.skipReactorIds` drops reactors already resolved.
 */
export function collectStrikeReactionOptions(combat, mover, event, gridSize, gridDistanceFt) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const skip = event.skipReactorIds ?? null;
  const reactors = combatantOpponents(combat, mover)
    .filter((c) => !isDownedCharacter(c))
    .filter((c) => canTargetState(stateFor(matrix, mover.id, c.id)));
  const options = [];
  for (const reactor of reactors) {
    if (skip?.has(reactor.id)) continue;
    if (!isReactionActor(reactor, { allowPlayers: !!event.allowPlayers, sourceIsAi: isAiSource(mover) })) continue;
    const reactionUsed = getReactionUsed(combat, reactor.id, combat.round);
    const extraReaction = reactionUsed ? extraReactionAgainst(reactor, mover) : null; // #3609
    if (reactionUsed && !extraReaction) continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (def.kind !== "strike" || !def.triggers.includes(event.trigger)) continue;
      if (reactionUsed && def.id !== "reactive-strike") continue; // #3609: the extra reaction is for a Reactive Strike only
      if (event.onlyDisrupting && !def.disrupts) continue;
      const restriction = def.limb ?? parseReactiveStrikeWeaponRestriction(item.name);
      let point = mover.token;
      let triggerIndex = null;
      if (event.trigger === "move") {
        const path = event.path ?? [];
        const inReach = path.map(
          (pos) =>
            !!strikeReactionAt(reactor, restriction, pos, gridSize, gridDistanceFt) &&
            hasLineOfSight(combat, reactor.token, pos),
        );
        triggerIndex = moveTriggerIndex(def.moveTrigger, inReach);
        if (triggerIndex < 0) continue;
        point = path[triggerIndex];
      } else if (!hasLineOfSight(combat, reactor.token, mover.token)) {
        continue;
      }
      const matched = strikeReactionAt(reactor, restriction, point, gridSize, gridDistanceFt);
      if (!matched) continue;
      options.push({ reactor, def, ctx: { item, actionSlug: matched.slug, triggerIndex, point } });
    }
  }
  return options;
}

/** #4441: the token of `target` (a troop's nearest segment to `reactor`, else its own token) a reactor's Strike reach is measured to; falls back to `target.token`. */
function nearestTokenOf(reactor, target, gridSize) {
  return nearestSegmentToken(reactor?.token, target, { gridSize, measure: chebyshevSquares, seesFrom: () => true }) ?? target?.token;
}

/**
 * #1344: the actor-derived counter-Strikes (`proximityApproach`,
 * `proximityEndTurn`, `proximityStartTurn`) that `subject`'s movement or turn
 * boundary triggers. Same gates as `collectOtherTriggeredOptions`: an
 * agent-controlled, not-defeated opponent that OBSERVED the subject, reaction
 * unused this round, line of sight, and a ready melee Strike (the def's limb)
 * in reach of `point`.
 *
 * `event = { trigger, path?, skipReactorIds? }`. Approach: `path` is the
 * subject's positions (origin first); fires at the FIRST in-range square only
 * when the origin was beyond range. End of turn: the subject is adjacent
 * (Chebyshev <= 1 square). Start of turn: the subject is within `rangeFeet`.
 * `ctx` carries `{ item, actionSlug, triggerIndex, point }` (`triggerIndex`
 * is null for the two turn kinds).
 */
export function collectProximityReactionOptions(combat, subject, event, gridSize, gridDistanceFt) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const skip = event.skipReactorIds ?? null;
  const options = [];
  // #1422: a burrowed creature (Crumble) is underground: it neither reacts nor is reacted to.
  if (isBurrowedCombatant(subject)) return options;
  for (const reactor of combatantOpponents(combat, subject)) {
    if (reactor.id === subject.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    if (skip?.has(reactor.id) || isBurrowedCombatant(reactor)) continue;
    if (isDownedCharacter(reactor)) continue;
    if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, subject.id, reactor.id))) continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (!def.derived || def.triggers[0] !== event.trigger) continue;
      const params = def.triggerParams ?? {};
      let point = subject.token;
      let triggerIndex = null;
      if (event.trigger === "proximityApproach") {
        const path = event.path ?? [];
        const inRange = path.map(
          (pos) =>
            withinFeet(chebyshevSquares(reactor.token, pos, gridSize), params.rangeFeet, gridDistanceFt) &&
            hasLineOfSight(combat, reactor.token, pos),
        );
        triggerIndex = approachTriggerIndex(inRange);
        if (triggerIndex < 0) continue;
        point = path[triggerIndex];
      } else {
        const squares = nearestSquares(reactor, subject, gridSize, chebyshevSquares); // #4441
        if (event.trigger === "proximityEndTurn") {
          // #2312: a reach-based reaction (the Long-horned Bison's Toss) fires inside its limb's reach, not only adjacent; the limb's own
          // reach is checked by strikeReactionAt below.
          if (!params.reach && !isAdjacentSquares(squares)) continue;
        } else if (event.trigger === "proximityStartTurn") {
          if (!withinFeet(squares, params.rangeFeet, gridDistanceFt)) continue;
        } else {
          continue;
        }
        // #4441: the gate above measured the nearest segment, so the Strike reach test and the line of sight below must use that segment's token too (a
        // troop with only a later segment in reach was never offered, e.g. the Long-horned Bison's Toss); the subject's own token when it has no segments
        point = nearestTokenOf(reactor, subject, gridSize);
        if (!hasLineOfSight(combat, reactor.token, point)) continue;
      }
      // #1646: a saveCondition reaction (Petrifying Glance) needs no Strike; a
      // target it cannot affect (blind vs a visual item, already Slowed) costs
      // the reactor no reaction.
      if (def.shape === "saveCondition") {
        if (glanceBlocked(subject.actor, item)) continue;
        options.push({ reactor, def, ctx: { item, actionSlug: null, triggerIndex: null, point } });
        continue;
      }
      const matched = strikeReactionAt(reactor, def.limb, point, gridSize, gridDistanceFt, { namedStrike: true });
      if (!matched) continue;
      options.push({ reactor, def, ctx: { item, actionSlug: matched.slug, triggerIndex, point } });
    }
  }
  return options;
}

/**
 * #1422: the Crumble option for `target` after a hostile hit: `event =
 * { trigger: "damagedAtopTerrain", source? }`. Agent-controlled, not
 * defeated, still above 0 HP (a dropped creature is the #959 death-reaction
 * path's), not already burrowed, reaction unused, Crumble recharged, a real
 * burrowing Crumble item (`parseCrumbleDepthFeet`), and atop rock or earth
 * (`isAtopRockOrEarth`). Returns `[{ reactor, def, ctx: { item, source } }]`.
 * Never throws.
 */
export function collectBurrowOptions(combat, target, event) {
  try {
    if (event?.trigger !== "damagedAtopTerrain") return [];
    if (!target || target.isDefeated || !target.actor || !target.token) return [];
    if (isBurrowedCombatant(target) || isDownedCharacter(target)) return [];
    if (!target.getFlag?.(MODULE_ID, "agentControlled")) return [];
    if ((target.actor.system?.attributes?.hp?.value ?? 0) <= 0) return [];
    if (getReactionUsed(combat, target.id, combat.round)) return [];
    const found = reactionItemsFor(target.actor).find(
      ({ def }) => def.kind === "burrowAway" && def.triggers.includes(event.trigger),
    );
    if (!found || parseCrumbleDepthFeet(found.item) == null) return [];
    if (!isAbilityRecharged(combat, target.id, actionItemSlug(found.item))) return [];
    if (!isAtopRockOrEarth(combat.scene, target.token)) return [];
    return [{ reactor: target, def: found.def, ctx: { item: found.item, source: event.source ?? null } }];
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Crumble option collection failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #1402: the `reactorDamaged` options for `reactor` (the combatant that just
 * took damage) from `damager` (its source combatant, or null when unreadable).
 * Shared gates: agent-controlled, standing, above 0 HP, reaction unused. Each
 * `reactorDamaged` counter-Strike def (reviewed riders only) needs a target:
 *  - `requireSourceMinFeet` (Vengeful Throw): a readable damager at least that
 *    far away, in line of sight, struck with the limb's THROWN Strike;
 *  - `targetSource: "damager"` (Retaliating Strike): the damager when adjacent,
 *    else any adjacent opponent (also when the source is unreadable), struck
 *    with the limb's melee Strike.
 * Returns `[{ reactor, def, target, ctx }]`. Never throws.
 */
export function collectDamagedOptions(combat, reactor, damager) {
  try {
    if (!combat || !reactor?.actor || !reactor.token || reactor.isDefeated || isDownedCharacter(reactor)) return [];
    if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) return [];
    if ((reactor.actor.system?.attributes?.hp?.value ?? 0) <= 0) return [];
    if (getReactionUsed(combat, reactor.id, combat.round)) return [];
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const matrix = combat.getFlag?.(MODULE_ID, "detection");
    const feetTo = (c) => nearestSquares(reactor, c, gridSize, chebyshevSquares) * gridDistanceFt; // #4441
    const reachable = (c) =>
      !!c?.token && !c.isDefeated && hasLineOfSight(combat, reactor.token, c.token) && canTargetState(stateFor(matrix, c.id, reactor.id));
    const options = [];
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (!def.derived || def.triggers[0] !== "reactorDamaged" || def.shape === "saveDamage") continue;
      const riders = def.riders ?? {};
      if (riders.targetSource !== "damager") continue; // unreviewed wording: never guess a target
      const minFeet = riders.requireSourceMinFeet ?? def.triggerParams?.minDistanceFeet ?? null;
      let target = null;
      let strike = null;
      if (minFeet != null) {
        if (!damager || !reachable(damager) || feetTo(damager) < minFeet) continue;
        target = damager;
        if (riders.ranged) {
          strike = thrownStrikeFor(reactor, def.limb, feetTo(damager));
          if (!strike) continue;
        }
      } else {
        const adjacent = (c) => nearestSquares(reactor, c, gridSize, chebyshevSquares) <= 1; // #4441
        target =
          damager && reachable(damager) && adjacent(damager)
            ? damager
            : combatantOpponents(combat, reactor).find((c) => c.id !== reactor.id && !isDownedCharacter(c) && adjacent(c) && reachable(c)) ?? null;
        if (!target) continue;
      }
      if (!strike) {
        strike = strikeReactionAt(reactor, def.limb, nearestTokenOf(reactor, target, gridSize), gridSize, gridDistanceFt); // #4441
        if (!strike) continue;
      }
      options.push({
        reactor,
        def,
        target,
        ctx: { item, actionSlug: strike.slug, ...(riders.ranged ? { strike: strike.action } : {}), attackTotal: null, dcValue: null, natural: null, outcome: null },
      });
    }
    return options;
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: damaged-reaction collection failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #931: the one dispatcher every reaction trigger path calls. `options` are
 * the eligible `[{ reactor, def, ctx }]` for this trigger; they are grouped
 * per reactor (a creature has one reaction per round, so two creatures never
 * compete for one slot), resolved in initiative order, each by the hybrid
 * decision (`decideReaction`), and the winner is handed to `execute(chosen,
 * decision)`. Before each reactor, the economy (`getReactionUsed`) and the
 * mover/reactor being still in the fight are re-checked -- an earlier
 * reactor's Strike may have dropped the mover. Never throws: a failing
 * decision or executor is logged and the remaining reactors still resolve.
 * Returns `[{ reactor, def, ctx, decision, result }]` for what ran.
 */
export async function resolveReactions(
  combat,
  event,
  execute,
  { requestDecisionFor = null, requestPlayerDecisionFor = null, ownersFor = null, onDecision = null } = {},
) {
  const groups = new Map();
  for (const option of event.options ?? []) {
    const list = groups.get(option.reactor.id) ?? [];
    list.push(option);
    groups.set(option.reactor.id, list);
  }
  const initiative = initiativeIndexOf(combat);
  // A move's reactions resolve in path order (the square each fires on),
  // then initiative order -- and none past the square a disrupting reaction
  // stopped the move on.
  const firstIndex = (group) => Math.min(...group.map((o) => o.ctx?.triggerIndex ?? 0));
  const ordered = [...groups.values()].sort(
    (a, b) => firstIndex(a) - firstIndex(b) || initiative(a[0].reactor.id) - initiative(b[0].reactor.id),
  );
  const ran = [];
  let disruptedAt = Infinity;
  for (const group of ordered) {
    const reactor = group[0].reactor;
    try {
      if (firstIndex(group) > disruptedAt) break;
      // #1699: a free option (no reaction spent) runs even once the reaction is used.
      if (getReactionUsed(combat, reactor.id, combat.round) && !group.every((o) => o.def?.free || (o.def?.id === "reactive-strike" && extraReactionAgainst(reactor, event.mover)))) continue; // #3609: Create Opening's extra Reactive Strike reaction
      if (reactor.isDefeated || !reactor.token) continue;
      if (event.mover && (event.mover.isDefeated || !event.mover.token)) break;
      // #1386: a reactor that is not AI-controlled is a player's party actor
      // (the collectors only admit one for an AI-origin awaitable trigger).
      // It is routed through the player prompt, never the policy/agent
      // service; no connected owner means no prompt and no reaction.
      const isPlayerReactor =
        typeof reactor.getFlag === "function" && !reactor.getFlag(MODULE_ID, "agentControlled");
      let requestPlayerDecision = null;
      if (isPlayerReactor) {
        const source = event.mover ?? event.subject;
        // #2734: the guard (a non-AI source prompts nobody) stops a player being prompted for ANOTHER player's action; a reaction to the reactor's OWN action
        // (`event.ownTrigger`, set by Instant Backup for the Gunslinger's own misfire) is prompted to the reactor's own owners.
        const ownAction = event.ownTrigger === true && !!source && source.id === reactor.id;
        const owners = (ownersFor ?? livePlayerReactionOwners)(reactor, { sourceIsAi: isAiSource(source) || ownAction });
        if (!owners.length) continue;
        requestPlayerDecision = ({ candidates }) =>
          (requestPlayerDecisionFor ?? requestPlayerReactionDecision)(combat, reactor, owners, {
            candidates,
            trigger: event.trigger,
            mover: source,
            options: group,
          });
      }
      const asksDecision = !isPlayerReactor && (group.length > 1 || group[0].def.decision); // #1669: a decision row asks even alone
      const forced = asksDecision ? forcedRequesterFor({ combat, reactor, group, isPlayerReactor }) : null; // #4188: a GM-only, scratch-only test hook; null in real play, and for a single non-decision option (the policy path)
      const requestDecision = asksDecision
        ? (forced?.request ?? (requestDecisionFor ?? reactionDecisionRequester)(combat, reactor, event.mover, event.trigger))
        : null;
      const decided = await decideReaction(
        group.map((o) => ({ def: o.def, ctx: o.ctx, option: o })),
        {
          reactorId: reactor.id,
          requestDecision,
          requestPlayerDecision,
          describe: (o) => o.ctx?.summary ?? `${reactor.name}: ${o.def.label} against ${event.mover?.name ?? event.subject?.name ?? "the attacker"}`,
        },
      );
      const decision = forced && requestDecision === forced.request ? forced.mark(decided) : decided; // #4188: the forced outcome reports source "forced"
      // #1878: the caller may want the decision's source (model, player, timeout, declined ...) even for a decline.
      try { onDecision?.(decision, reactor); } catch { /* a reporting hook never blocks the reaction */ }
      await logOfferedOptions({ combat, reactor, group, decision }, { append: appendAgentActionRecord, render: renderAgentTurnCard }); // #2143: what was offered, GM-only
      if (!decision.choice) continue;
      // #1386: the player may have taken a while; re-check the economy and
      // that the reactor and mover are still standing before executing.
      if (isPlayerReactor) {
        if (getReactionUsed(combat, reactor.id, combat.round)) continue;
        if (reactor.isDefeated || !reactor.token) continue;
        if (event.mover && (event.mover.isDefeated || !event.mover.token)) break;
      }
      const chosen = decision.choice.option;
      const result = await execute(chosen, decision);
      ran.push({ ...chosen, decision, result });
      if (result?.disrupted) disruptedAt = Math.min(disruptedAt, chosen.ctx?.triggerIndex ?? 0);
      // #2190: a reaction on the caster's own turn wastes a pending spellshape
      if (reactionWastesSpellshape({ currentCombatantId: combat.combatant?.id, reactorId: reactor.id, free: chosen.def?.free })) {
        const turnState = getAgentTurnState(combat, reactor.id);
        if (turnState?.pendingSpellshape) await setAgentTurnState(combat, reactor.id, consumeSpellshape(turnState));
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #931: resolving ${reactor.name}'s reaction failed:`, err?.message ?? err);
    }
  }
  return ran;
}

/**
 * #1880: the ally AC-bonus reactions (Deflecting Shot) an attack by `attacker` on `target` triggers: each other
 * AI-controlled, conscious character on the target's side that can see the attacker (an observed attacker with a clear
 * line), has its reaction free, and wields a loaded firearm or crossbow whose first range increment reaches the target.
 * `ctxBase` is `attackReactionContext`'s numbers. Returns `[{ reactor, def, ctx }]`; the policy decides after the roll.
 */
export function collectAllyAcBonusOptions(combat, attacker, target, ctxBaseIn) {
  const { allowPlayers = false, ...ctxBase } = ctxBaseIn ?? {};
  if (!attacker?.token || !target?.token || attacker.id === target.id) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const options = [];
  for (const reactor of combatantAllies(combat, target)) {
    if (reactor.id === attacker.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    if (reactor.actor.type !== "character" || isDownedCharacter(reactor)) continue;
    if (!isReactionActor(reactor, { allowPlayers, sourceIsAi: isAiSource(attacker) })) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, attacker.id, reactor.id))) continue; // "you can see the attacker"
    if (!hasLineOfSight(combat, reactor.token, attacker.token)) continue;
    const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes("allyTargetedByAttack"));
    if (!rows.length) continue;
    const feet = nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    const weapon = deflectingShotWeapon(reactor.actor, feet);
    if (!weapon) continue;
    for (const { def, item } of rows) {
      options.push({ reactor, def, ctx: { ...ctxBase, item, allyId: target.id, allyName: target.name, weaponName: weapon.name } });
    }
  }
  return options;
}

/** #3011: whether `message` is the attack roll of a Strike or of an impulse attack (an Elemental Blast): the two attacks counter-Strikes read. */
export function isStrikeOrImpulseAttackMessage(message) {
  const action = message?.flags?.pf2e?.context?.action;
  return action === "strike" || action === "elemental-blast";
}

/**
 * #961: the actor-derived counter-Strike reactions (`allyAttacked`,
 * `attackedInReach`, `reactorHit`) that an attack by `attacker` on `target`
 * triggers. Shared gates as #202/#931: an agent-controlled, not-defeated
 * opponent of the attacker that OBSERVED it, reaction unused this round,
 * line of sight, and a ready melee Strike (the def's limb) in reach of the
 * attacker. `ctx` carries `{ item, actionSlug, attackTotal, dcValue,
 * natural, outcome }`.
 */
export function collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome, { allowPlayers = false } = {}) {
  const context = attackMessage?.flags?.pf2e?.context ?? {};
  const isRanged = (context.options ?? []).includes("ranged");
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const roll = attackMessage?.rolls?.[0];
  const isImpulse = context.action === "elemental-blast"; // #3011: an impulse attack only triggers rows whose own text says "attack"
  const options = [];
  for (const reactor of combatantOpponents(combat, attacker)) {
    if (reactor.id === attacker.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    if (isDownedCharacter(reactor)) continue;
    if (!isReactionActor(reactor, { allowPlayers, sourceIsAi: isAiSource(attacker) })) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, attacker.id, reactor.id))) continue;
    if (!hasLineOfSight(combat, reactor.token, attacker.token)) continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (!def.derived || !OTHER_TRIGGERED_KINDS.includes(def.triggers[0])) continue;
      if (isImpulse && def.onImpulseAttack !== true) continue; // #3011
      const params = def.triggerParams ?? {};
      const kind = def.triggers[0];
      if (kind === "allyAttacked") {
        if (!target || target.id === reactor.id) continue;
        if (!combatantAllies(combat, reactor).some((c) => c.id === target.id)) continue;
        if (params.bondGate && !retaliateGate(reactor.actor, combat.scene, target.token?.id, params.bondGate)) continue; // #2011: Retaliate answers only an attack on its own host or ward
      } else if (kind === "attackedInReach" || kind === "actionInReach") {
        // #1403: actionInReach's Strike half is this same path (its skill-check half is a separate emitter);
        // its params carry no targetsReactor/melee/rangeFeet, so only the limb-reach gate below applies.
        if (params.targetsReactor && target?.id !== reactor.id) continue;
        if (params.melee && isRanged) continue;
        // #1888: Trip Up's crit-fail half fires only on the attacker's critical failure (its aura half
        // is emitted from the Stride-end seams, resolveAuraEntryReactions).
        if (params.critFail && outcome !== "criticalFailure") continue;
        if (params.rangeFeet != null) {
          const feet = nearestSquares(reactor, attacker, gridSize, chebyshevSquares) * gridDistanceFt; // #4441
          if (feet > params.rangeFeet) continue;
        }
      } else if (kind === "reactorHit") {
        if (target?.id !== reactor.id) continue;
        if (params.crit ? outcome !== "criticalSuccess" : !isHitOutcome(outcome)) continue;
        if (params.melee && isRanged) continue;
      }
      // #1402: a save-damage reaction (Boiling Blood, Hell's Sting) is not a Strike: the
      // attacker is already in contact (a critical MELEE hit), so no Strike of the reactor's is needed.
      // #1888: nor is a save-effect-with-damage reaction (Trip Up).
      // #1898: nor is a stride-and-Strike reaction (Opportune Dodge): it needs only a ready melee Strike, the reach is checked on its route.
      const matched = def.shape === "saveDamage" || def.shape === "saveEffectWithDamage" ? { slug: null } : def.shape === "strideStrike" ? (readyMeleeStrikeActions(reactor.actor).length ? { slug: null } : null) : strikeReactionAt(reactor, def.limb, nearestTokenOf(reactor, attacker, gridSize), gridSize, gridDistanceFt);
      if (!matched) continue;
      options.push({
        reactor,
        def,
        ctx: {
          item,
          actionSlug: matched.slug,
          attackTotal: roll?.total ?? null,
          dcValue: context.dc?.value ?? null,
          natural: naturalD20(roll),
          outcome,
        },
      });
    }
  }
  return options;
}

/**
 * #1403: the actionInReach reactions a skill check made as an action triggers, BEFORE it is rolled
 * (the Check.roll wrapper's collector). The same gates as `collectOtherTriggeredOptions` -- an
 * agent-controlled, not-defeated opponent of the roller that observed it, reaction unused this round,
 * line of sight, the def's limb Strike in reach -- plus: the check must have been made AS AN ACTION
 * (`isActionSkillCheck`, a source-derived marker), and a row worded "as part of an attack action"
 * (`attackActionOnly`, the Bog dragons) needs the attack trait. `rollContext` is
 * `{ type, options, action, slug }`. Returns `[{ reactor, def, ctx }]`.
 */
export function collectActionInReachSkillOptions(combat, roller, rollContext) {
  const rollOptions = Array.from(rollContext?.options ?? []);
  if (!isActionSkillCheck(rollOptions, rollContext?.action)) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const options = [];
  for (const reactor of combatantOpponents(combat, roller)) {
    if (reactor.id === roller.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    if (isDownedCharacter(reactor)) continue;
    if (!isReactionActor(reactor)) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, roller.id, reactor.id))) continue;
    if (!hasLineOfSight(combat, reactor.token, roller.token)) continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (!def.derived || def.triggers[0] !== "actionInReach" || !def.triggerParams?.skillCheck) continue;
      if (def.triggerParams.attackActionOnly && !hasAttackTraitOption(rollOptions)) continue;
      try {
        if (typeof def.policy === "function" && !def.policy({ item })) continue;
      } catch {
        continue;
      }
      const matched = strikeReactionAt(reactor, def.limb, nearestTokenOf(reactor, roller, gridSize), gridSize, gridDistanceFt);
      if (!matched) continue;
      options.push({ reactor, def, ctx: { item, actionSlug: matched.slug, attackTotal: null, dcValue: null, natural: null, outcome: null } });
    }
  }
  return options;
}

/**
 * #1893: the escapeCritFail reactions (Savage, Tear Flesh) that `roller`'s Escape triggers: each opposing,
 * agent-controlled, not-defeated reactor with an unused reaction and line of sight that really HOLDS the roller
 * (`currentGrabTargets`: its own grab record, a still-present Grabbed or Restrained), whose def covers the
 * roller's condition (the Wyvern's text adds Restrained) and that has a ready Strike of the def's limb in reach.
 * The degree is the card's own `outcome`; a card with none (an untargeted Escape) is judged from its `roll`
 * against the grabber's Escape DC, and without either nothing is offered. Returns `[{ reactor, def, ctx }]`.
 */
export function collectEscapeCritFailOptions(combat, roller, { outcome = null, roll = null } = {}) {
  if (!roller?.actor || !roller.token || roller.isDefeated) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const options = [];
  for (const reactor of combatantOpponents(combat, roller)) {
    if (reactor.id === roller.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    if (isDownedCharacter(reactor) || !isReactionActor(reactor)) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    const held = currentGrabTargets(combat, reactor).find((g) => g.target.id === roller.id);
    if (!held || !hasLineOfSight(combat, reactor.token, roller.token)) continue;
    if ((outcome ?? escapeDegreeFromRoll(roll, grabEscapeDc(reactor, held.record))) !== "criticalFailure") continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (!def.derived || def.triggers[0] !== "escapeCritFail") continue;
      if (!actorHasAnyConditionOf(roller.actor, def.triggerParams?.conditions ?? [])) continue;
      const matched = strikeReactionAt(reactor, def.limb, nearestTokenOf(reactor, roller, gridSize), gridSize, gridDistanceFt);
      if (!matched) continue;
      options.push({ reactor, def, ctx: { item, actionSlug: matched.slug, attackTotal: null, dcValue: null, natural: null, outcome: null } });
    }
  }
  return options;
}

/**
 * #1027: Crumble -- "crumbles into the ground, Burrowing down N feet. This
 * Burrowing does not trigger reactions." (N is the item's own: 10, 15 or 20.)
 * Burrowing down is vertical: the token does not change squares. It is hidden
 * and flagged `burrowed: { depthFeet, round }` (`surfaceBurrowed` brings it
 * back up at the start of its next turn). Recharge: "can't Crumble again for 1d4 rounds" through the shared
 * `abilityRecharge` store. A same-named item that is not the burrowing
 * reaction (`parseCrumbleDepthFeet` is null) never runs, and a failed write
 * aborts before the reaction is spent. Returns `{ burrowed, depthFeet? }`.
 */
export async function executeCrumble(combat, reactor, item) {
  try {
    const depthFeet = parseCrumbleDepthFeet(item);
    if (depthFeet == null) return { burrowed: false, reason: "not-crumble" };
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, reactor.id, slug)) return { burrowed: false, reason: "recharging" };
    await reactor.token.update({ hidden: true, [`flags.${MODULE_ID}.burrowed`]: { depthFeet, round: combat.round } });
    await markReactionUsed(combat, reactor.id, combat.round);
    const formula = /\[\[\/gmr (\d+d\d+) #Recharge/.exec(item?.system?.description?.value ?? "")?.[1] ?? "1d4";
    await setAbilityRecharge(combat, reactor.id, slug, formula);
    await postSelfReactionChat(
      reactor,
      reactionDefById("crumble"),
      `crumbles into the ground, Burrowing down ${depthFeet} feet.`,
      "Burrowed: the token is hidden and surfaces automatically at the start of its next turn.",
    );
    return { burrowed: true, depthFeet };
  } catch (err) {
    console.error(`${MODULE_ID} | #1027: ${reactor?.name}'s Crumble failed:`, err?.message ?? err);
    return { burrowed: false, reason: "error" };
  }
}

/** #4305: the distance in feet from `token` to the nearest of `subject`'s tokens (a troop's segments; any other creature's own token). */
function nearestFeetToTroop(token, subject, gridSize, gridDistanceFt) {
  return Math.min(...troopTokens(subject).map((t) => pf2eDistanceFeet(token, t, gridSize, gridDistanceFt))); // the caller has checked `subject.token`, so there is at least one
}

/**
 * #1030: the shared collector behind the champion reactions at the damage /
 * grab seams. `trigger` is `enemyDamagesAlly` (Retributive Strike, Flash of
 * Grandeur, Glimpse of Redemption, Liberating Step on damage) or
 * `enemyGrabsAlly` (Liberating Step on a fresh grab). With `includeSelf` the
 * damaged `target` is also a candidate, for `enemyDamagesSelf` rows only
 * (Iron Command), where the *enemy* -- not an ally -- must be in the
 * champion's aura. Rows are filtered per case.
 */
export function collectChampionOptions(combat, attacker, target, { allowPlayers = false, allowNpc = false, trigger = "enemyDamagesAlly", includeSelf = false } = {}) {
  if (!attacker?.token || !target?.token || attacker.id === target.id) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const options = [];
  const allyFreeable = trigger === "enemyGrabsAlly" || actorHasAnyConditionOf(target.actor, FREEABLE_CONDITION_SLUGS);
  const candidates = combatantAllies(combat, target).map((reactor) => ({ reactor, self: false }));
  if (includeSelf) candidates.push({ reactor: target, self: true });
  for (const { reactor, self } of candidates) {
    if (reactor.id === attacker.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
    // #962 scope: AI-controlled party CHARACTERS only. #1887: an NPC reactor only where the seam allows it
    // (`allowNpc`) and only for the rows that opt in (`npcReactor`: Archon's Protection and its kin).
    const npcReactor = reactor.actor.type === "npc";
    if (reactor.actor.type !== "character" && !(npcReactor && allowNpc)) continue;
    if (!npcReactor && isDownedCharacter(reactor)) continue;
    if (!isReactionActor(reactor, { allowPlayers, sourceIsAi: isAiSource(attacker) })) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, attacker.id, reactor.id))) continue;
    const wanted = self ? "enemyDamagesSelf" : trigger;
    const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes(wanted) && (!npcReactor || def.npcReactor));
    if (!rows.length) continue;
    // Ally cases: the damaged/grabbed ally must be in the champion's aura.
    // Self case (Iron Command): the damaging ENEMY must be.
    // #4305: a troop attacker occupies every segment's square (RAW: distance runs between the nearest squares of the two creatures), so its reach is measured from the nearest segment, not its main token.
    const enemyFeet = nearestFeetToTroop(reactor.token, attacker, gridSize, gridDistanceFt);
    const feet = self ? enemyFeet : nearestSquares(reactor, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    const hostile = npcReactor ? combatantOpponents(combat, reactor).some((c) => c.id === attacker.id) : true;
    for (const { def, item } of rows) {
      if (def.bothWithinFeet) {
        // #1887: "both are within N feet of the reactor" (not the champion's aura); never the reactor itself as the ally.
        if (self || !hostile || !allyInChampionAura(feet, def.bothWithinFeet) || !allyInChampionAura(enemyFeet, def.bothWithinFeet)) continue;
      } else if (def.withinFeet) {
        // #4189: "an enemy within N feet damages you" (an NPC's own Iron Command): the reactor is the damaged creature and the damaging enemy a hostile within N feet of it.
        if (!self || !hostile || !allyInChampionAura(enemyFeet, def.withinFeet)) continue;
      } else if (!allyInChampionAura(feet, championAuraFeet(reactor.actor))) continue;
      const ctx = { item, actionSlug: null, allyFreeable: self ? false : allyFreeable, trigger: trigger === "enemyGrabsAlly" ? "grab" : "damage" };
      if (def.resistanceFromText) {
        // #1887: the item's own resistance; an unreadable or ambiguous text is never offered.
        ctx.resistance = readTextResistance(item);
        if (ctx.resistance == null) continue;
      }
      if (def.aegis && !(ctx.aegis = readAegisRider(item))) continue; // #1887: Archon's Aegis's save and damage
      if (def.glimpseFromText && !(ctx.glimpse = readGlimpseNumbers(item))) continue; // #1887: the Shabti's own numbers
      if (def.ironCommandFromText && !(ctx.ironCommand = readIronCommandNumbers(item))) continue; // #4189: the NPC's own dice and extra damage
      if (def.counterStrike && hasLineOfSight(combat, reactor.token, attacker.token)) {
        const matched = strikeReactionAt(reactor, null, nearestTokenOf(reactor, attacker, gridSize), gridSize, gridDistanceFt);
        if (matched) ctx.actionSlug = matched.slug;
      }
      options.push({ reactor, def, ctx });
    }
  }
  return options;
}

/**
 * #1403: the reactorGrabs reactions (Deadly Mandibles) `grabber` has for having just Grabbed
 * `target` with `limb` (the stored grab record's limb). The grabber itself is the reactor: an
 * agent-controlled, not-defeated creature whose reaction is unused, with the def's limb match
 * (`triggerParams.limb`; a null limb on either side never matches) and a ready melee Strike of the
 * def's limb. A `pullFirst` row needs no reach (the pull brings the target in); any other row needs
 * the Strike to reach the target now.
 */
export function collectGrabReactorOptions(combat, grabber, target, limb) {
  if (!grabber?.actor || !grabber.token || !target?.token || grabber.isDefeated || target.isDefeated) return [];
  if (!isReactionActor(grabber)) return [];
  if (getReactionUsed(combat, grabber.id, combat.round)) return [];
  if (!combatantOpponents(combat, grabber).some((c) => c.id === target.id)) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const options = [];
  for (const { def, item } of reactionItemsFor(grabber.actor)) {
    if (!def.derived || def.triggers[0] !== "reactorGrabs") continue;
    const wanted = def.triggerParams?.limb ?? null;
    if (wanted && String(limb ?? "").toLowerCase() !== wanted) continue;
    // #1421: Fast Swallow (a useAbility def) is collected by collectFastSwallowOptions.
    if (def.shape === "useAbility") continue;
    let matched;
    if (def.riders?.pullFirst) {
      const ready = (grabber.actor.system?.actions ?? [])
        .filter((a) => strikeUsable(a) && !a.item?.isRanged)
        .map((a) => ({ slug: a.item?.slug ?? a.slug ?? a.label, label: a.label }));
      matched = def.limb ? matchMultiStrikeActionSlug(def.limb, ready) : ready[0] ?? null;
    } else {
      matched = strikeReactionAt(grabber, def.limb, nearestTokenOf(grabber, target, gridSize), gridSize, gridDistanceFt);
    }
    if (!matched) continue;
    options.push({ reactor: grabber, def, ctx: { item, actionSlug: matched.slug, attackTotal: null, dcValue: null, natural: null, outcome: null } });
  }
  return options;
}

/**
 * #1030: applies `args` to `actor` under a protection result. `negate`
 * (Glimpse's Repent) skips the damage entirely and does not run `after`;
 * otherwise the damage is applied with the protection's resistance in force
 * and, only if that resolved without throwing, `protection.after` runs (its
 * errors are logged and swallowed). Replaces `applyDamageWithAllyResistance`
 * at every damage seam.
 */
export async function applyDamageWithProtection(actor, args, protection) {
  if (protection?.negate) return undefined;
  const shieldState = args?.shieldBlockRequest ? shieldBlockStateOf(actor) : null; // #4026: read before the damage; the spell ends only after it
  const outcome = await applyDamageWithAllyResistance(actor, args, protection?.resistance ?? 0, protection?.reduction ?? 0); // #4159: a fixed reduction rides beside the per-instance resistance
  if (shieldState) await afterShieldBlock(actor, shieldState); // #4026: Shield ends after a Shield Block (never before the damage: pf2e reads its hardness)
  if (typeof protection?.after === "function") {
    try {
      await protection.after();
    } catch (err) {
      console.error(`${MODULE_ID} | #1030: post-damage reaction step failed:`, err?.message ?? err);
    }
  }
  return outcome;
}

/**
 * #1083: any attack or damage roll (hit or miss) between combatants of a
 * combat with a forces table records retaliation, so a force that was
 * attacked becomes hostile to its attacker's force. Active GM only.
 */
export async function handleAttackForRetaliation(message) {
  try {
    await handleAttackForRetaliationInner(message);
  } catch (err) {
    console.error(`${MODULE_ID} | #1083: retaliation hook failed:`, err?.message ?? err);
  }
}

/** Whether this turn's state has a confirm card set (an unreadable state reads as none). */
export function turnHasPendingConfirm(combat, combatantId) {
  try {
    return !!getAgentTurnState(combat, combatantId).pendingConfirm;
  } catch {
    return false;
  }
}

/** Adds the declined/forbidden (ability, target) pair to this turn's exclusions
 * (and applies `extra` to the same turn-state write). */
export async function excludeSoulPair(combat, combatantId, candidate, extra = {}) {
  const ts = getAgentTurnState(combat, combatantId);
  const pair = { abilitySlug: candidate.slug, targetId: candidate.targetId };
  const has = ts.excludedCandidates.some((e) => e.abilitySlug === pair.abilitySlug && e.targetId === pair.targetId);
  await setAgentTurnState(combat, combatantId, { ...ts, excludedCandidates: has ? ts.excludedCandidates : [...ts.excludedCandidates, pair], ...extra });
}

/** #1188: logs a declined / timed-out / stale soul-ability card as a GM-only
 * record naming the excluded (ability, target); never throws. */
export async function recordSoulDeclined(combat, combatant, rec, outcome, candidate) {
  try {
    const item = actorActionItems(combatant.actor).find((i) => actionItemSlug(i) === rec.abilitySlug);
    const target = combatantById(combat, rec.targetId);
    const abilityName = item?.name ?? rec.abilitySlug;
    const targetName = target?.name ?? target?.actor?.name ?? rec.targetId;
    const stub = { id: rec.candidateId, type: "npcSelf", family: rec.family ?? "dyingDrain", slug: rec.abilitySlug, name: abilityName, targetId: rec.targetId, cost: null };
    const text = outcome === "timedOut" ? "GM did not answer -- not used" : outcome === "expired" ? "confirmation expired -- not used" : outcome === "aborted" ? "no longer possible -- not used" : "declined by the GM -- not used";
    await recordAgentAction(combat, combatant, stub, { performed: false, text, tone: "neutral" }, rec.rationale ?? null, "model", {
      gmOnly: true,
      confirmation: soulConfirmationRecord(rec, outcome, { excluded: { abilitySlug: candidate.slug, abilityName, targetId: candidate.targetId, targetName } }),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1188: recording the declined soul ability failed:`, err?.message);
  }
}

/** #934: one npc-self-parse.mjs requirement predicate against the actor and
 * its detectable opponents (`{actor, distanceFeet}`). Unknown predicate ->
 * false.
 *  - handFree: the hands its held items occupy (`equipped.handsHeld`) leave
 *    one free. Bestiary weapons are carried `worn` with no hands held, so
 *    the system's own state is what's read -- nothing is inferred.
 *  - wielding: a held item of that name, or a Strike (NPC `melee` item) of
 *    that name -- an NPC's Strikes are the weapons its stat block wields.
 *  - wearing: a worn item of that name.
 *  - wieldingRanged (#946): a held ranged weapon.
 * #946: also evaluates a character's own self-effect Requirements
 * (marked-target-requirements.mjs) -- the same closed predicate set. */
export function npcSelfRequirementHolds(predicate, actor, opponents, ctx = {}) {
  switch (predicate?.type) {
    case "abilityUsedSince":
      // #1672: the per-combat ability memory (ability-memory.mjs); no combat context -> false.
      return getAbilityMemory(ctx.combat, ctx.combatantId, predicate.memory) === predicate.state;
    // #1688: the creature event log (creature-events.mjs); ctx.events overrides the combat flag.
    case "lastActionWas":
      return lastActionWas(eventsOfCtx(ctx), predicate, {
        conditionsOf: (id) => troopConditions(combatantById(ctx.combat, id)?.actor).map((c) => c.slug),
        traitsOf: (id) => Array.from(combatantById(ctx.combat, id)?.actor?.system?.traits?.value ?? []),
      });
    case "actionsTaken": // #3610: the creature's own log this turn
      return actionsTaken(eventsOfCtx(ctx), predicate);
    // #3356: another creature on the side Struck (and hit / critically hit) in the last round (ally-event-targets.mjs); needs the live combat.
    case "allyEvent": {
      const me = combatantById(ctx.combat, ctx.combatantId);
      return !!me && requiredCombatants(ctx.combat, me, predicate).length > 0;
    }
    case "usedAbilityRecently":
      return usedAbilityRecently(eventsOfCtx(ctx), predicate, { round: ctx.combat?.round ?? 0, worldTime: globalThis.game?.time?.worldTime ?? 0, heldIds: predicate.target === "held" ? (heldCreaturesOf(ctx.combat, ctx.combatantId).grabbed ?? []).map((c) => c.id) : [] }); // #2397
    case "heldCreatureTookDamage": {
      const held = heldCreaturesOf(ctx.combat, ctx.combatantId)[predicate.source] ?? [];
      return heldCreatureTookDamage(eventsOfCtx(ctx), predicate, {
        heldIds: held.map((c) => c.id),
        hpOf: (id) => combatantById(ctx.combat, id)?.actor?.system?.attributes?.hp?.value,
      });
    }
    case "dealtDamageSince":
      return dealtDamageSince(eventsOfCtx(ctx)); // #2833: Bully's Rage: damage dealt this turn or last (creature-events.mjs)
    case "drunk":
      return (actor?.getFlag?.(MODULE_ID, SOBER_FLAG) ?? actor?.flags?.[MODULE_ID]?.[SOBER_FLAG]) !== true; // #2834: drunk unless the GM marked the creature sober
    case "damageTaken":
      return hasTakenDamage(actor, ctx.combat); // #2833: Fanatical Frenzy: the per-combat record (damage-taken-record.mjs)
    // #1686: the own-state predicates (npc-own-state.mjs) read the held items, HP and turn state.
    case "wieldingTwoMelee":
      return wieldingTwoMelee(heldItemsOf(actor));
    case "oneHandedWeaponHandFree":
      return oneHandedWeaponHandFree(ownStateHeldItems(actor));
    case "onlyWielding":
      return onlyWielding(ownStateHeldItems(actor), predicate.name);
    case "inMarker": {
      // #1935: a GM-drawn Scene marker Region (scene-marker.mjs); the token and scene come from the combat, else the canvas.
      const token = combatantById(ctx.combat, ctx.combatantId)?.token ?? actor?.getActiveTokens?.()?.[0]?.document ?? null;
      return inMarkerHolds(predicate, { scene: ctx.combat?.scene ?? globalThis.canvas?.scene, token, note: ctx.markerNote ?? noteMissingMarker });
    }
    case "hpBelow":
      return hpBelow(actor, predicate.value) && (!predicate.enemyAdjacent || opponents.some((o) => o.distanceFeet <= 5));
    case "always":
      return true; // #3047: an own-state ability with nothing to check (Close Ranks)
    case "noAttackActionThisTurn":
      return !(ctx.turnState ?? (ctx.combat ? getAgentTurnState(ctx.combat, ctx.combatantId) : null))?.attackActionUsed;
    case "handFree": {
      const hands = heldItemsOf(actor).reduce((n, i) => n + (Number(i.system.equipped.handsHeld) || 0), 0);
      return hands < 2;
    }
    case "wieldingRanged":
      // #946: "You are wielding a ranged weapon" -- a held weapon with a
      // range (WeaponPF2e#isRanged is `!!system.range`).
      return heldItemsOf(actor).some((i) => i?.type === "weapon" && !!i.system?.range);
    case "inhabitingBody":
      // #1674: the vermlek's inhabited-body record (inhabit-body.mjs), of the named kind when given.
      return isInhabiting(actor, predicate.kind ?? null);
    case "notInhabitingBody":
      return !isInhabiting(actor);
    case "regenerationActive":
      // #1671: a live regeneration rule that listed damage has not deactivated (npc-regeneration.mjs).
      return isRegenerationActive(actor);
    case "hasEffect":
      // #3315: "You're under the effects of <reviewed effect>": the actor carries that effect item (actor.itemTypes.effect).
      return actorHasEffectSlug(actor, predicate.effectSlug);
    case "energyDamageTakenLastMinute":
      // #3317: an energy type recorded within the last minute of world time (damage-types-taken.mjs); closed-world.
      return energyTypesTakenWithin(actor, globalThis.game?.time?.worldTime).length > 0;
    case "nimbusActive":
      // #1858: the Ascended Celestial nimbus toggle (roll option on the `all` domain; the toggle is disabled
      // while Channel Divine Spark is active, so a disabled option is simply absent/false).
      return actor?.rollOptions?.all?.["ascended-celestial-nimbus"] === true;
    // #1673: the bond record (bond.mjs): the scene and the guardian's token come from ctx = { combat, combatantId }.
    case "bondedWithHost":
      return bondedWithHost(actor, ctx.combat?.scene);
    case "bondedOrAdjacentToWard": {
      const gridSize = ctx.combat?.scene?.grid?.size ?? 100;
      return bondedOrAdjacentToWard(actor, ctx.combat?.scene, {
        selfToken: combatantById(ctx.combat, ctx.combatantId)?.token,
        isAdjacent: (a, b) => chebyshevSquares(a, b, gridSize) <= 1,
      });
    }
    case "wieldingWarshardWeapon":
    case "wieldingMeleeWarshardWeapon": {
      // #1858: a wielded weapon flagged as the warshard weapon (warshard-weapon.mjs).
      const isAi = actorIsAiControlled(actor);
      return wieldedWeapons(actor).some(
        (w) => isWarshardWeapon(w, { actor, isAi }) && (predicate.type === "wieldingWarshardWeapon" || !weaponIsRanged(w)),
      );
    }
    case "wieldingWeaponGroup":
      return wieldedWeapons(actor).some((w) => (predicate.groups ?? []).includes(w?.system?.group));
    case "wielding":
      return (
        heldItemsOf(actor).some((i) => itemNameIncludes(i, predicate.name)) ||
        (actor?.itemTypes?.melee ?? []).some((i) => itemNameIncludes(i, predicate.name))
      );
    case "wearing":
      return Array.from(actor?.items ?? []).some(
        (i) => i?.system?.equipped?.carryType === "worn" && itemNameIncludes(i, predicate.name),
      );
    case "hasCondition":
      return actorHasCondition(actor, predicate.slug);
    case "notHasCondition":
      return !actorHasCondition(actor, predicate.slug);
    case "creatureBleedingNearby": {
      // #2260: Scent of Blood: a creature taking bleed damage within the actor's own scent range (npc-rage.mjs); the match goes on ctx for the card.
      const found = bleedingNearbyInCombat(ctx.combat, ctx.combatantId, actor, predicate.sense, pf2eDistanceFeet);
      ctx.bleeding = found;
      return found !== null;
    }
    case "helplessTargetInReach": // #2944
      return helplessInReachOfCombatant(ctx.combat, ctx.combatantId, { combatantById, combatantOpponents, hasCondition: actorHasCondition, distanceFeet: pf2eDistanceFeet, reachOf: npcMeleeReachFeet });
    case "enemyWithin":
      return opponents.some(
        (o) =>
          o.distanceFeet <= predicate.feet &&
          predicate.conditions.some((c) => (c === "fear-effect" ? underFearEffect(o.actor) : actorHasCondition(o.actor, c))),
      );
    default:
      return false;
  }
}

/** #1702: how many creatures `combatantId` holds grabbed (the live grab records it is the grabber of). */
export function grabbedCountOf(combat, combatantId) {
  return heldCreaturesOf(combat, combatantId).grabbed.length;
}

/**
 * #1688: a turn change (the updateCombat hook). The combatant whose turn just ended snapshots the HP of the
 * creatures it holds (`heldHpAtTurnEnd`, the baseline of "has taken damage since the end of its last turn");
 * the combatant whose turn starts rolls its log (current -> previous). Never throws.
 */
export async function runCreatureEventsTurnChange(combat, changes) {
  if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const previousId = combat.previous?.combatantId ?? null;
    if (previousId && combatantById(combat, previousId)) {
      const held = heldCreaturesOf(combat, previousId);
      const hpById = Object.fromEntries(
        [...held.swallowed, ...held.grabbed]
          .map((c) => [c.id, c.actor?.system?.attributes?.hp?.value])
          .filter(([, hp]) => typeof hp === "number"),
      );
      await setCreatureLog(combat, previousId, snapshotHeld(getCreatureLog(combat, previousId), hpById));
    }
    const current = combat.combatant ?? null;
    if (current?.id) await setCreatureLog(combat, current.id, rollTurn(getCreatureLog(combat, current.id)));
  } catch (err) {
    console.error(`${MODULE_ID} | #1688: creature event turn change failed:`, err?.message ?? err);
  }
}

/**
 * #981: the allies an ally-buff ability (allyEffectArea / allyEffectSingle)
 * would really affect right now -- computed fresh from the live board by
 * both the vocabulary builder and the executor (an ally can move, fall or
 * receive the effect from elsewhere in between). Allies are the acting
 * creature's own side (combatantAllies), standing (defeated, unconscious
 * and dying ones excluded), within the ability's distance (PF2e RAW
 * distance) with line of sight, passing every subject filter, and not
 * already carrying the effect (same origin item or same effect slug). An
 * area includes the actor itself only when the text says "themself and".
 * Opponents are never candidates (except for a reviewed `audience: "all"`
 * area, #1762) -- and, unlike a damaging area, standing in
 * the shape costs nothing: this never avoids enemies in the radius.
 * #3130: a creature immune to an emotion / mental trait the ability carries is unaffected (Player Core, Immunity) and is dropped, the
 * user included; `immuneOut` (an Array, optional) collects each such creature as `{ target, traits }` for the result summary.
 */
export function resolveAllyBuffTargets(combat, combatant, descriptor, item, effectSlug, immuneOut = null) {
  const actor = combatant.actor;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const params = descriptor.params;
  const isArea = descriptor.family === "allyEffectArea";
  // #1673: a bond-target entry (Interpose) has one legal target, the token the actor's bond record names, at any range.
  if (!isArea && params.targetFilter === "bond-target") {
    const token = bondTargetToken(actor, combat.scene);
    const host = token ? Array.from(combat.combatants).find((c) => c !== combatant && c.actor && (c.token?.id ?? c.tokenId) === token.id) : null;
    return host && !host.isDefeated && !actorAlreadyHasEffectFrom(host.actor, item, effectSlug) ? [host] : [];
  }
  // #3356: an event-striker entry (Obvious Flattery) has one kind of legal target, the ally whose logged Strike the requirement names, at any range.
  if (!isArea && params.targetFilter === "event-striker") {
    const predicate = (descriptor.requirements ?? []).find((r) => r?.type === "allyEvent"); // none: allyEvents matches nothing, so no target
    const strikers = requiredCombatants(combat, combatant, predicate).filter(
      (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying") && !actorAlreadyHasEffectFrom(c.actor, item, effectSlug) && (params.filters ?? []).every((f) => allyMatchesBuffFilter(f, c.actor, actor, { combat, combatant, ally: c })),
    );
    return dedupeTroopCombatants(strikers.filter((c) => !immuneTraitsOf(c.actor, buffEffectTraits(params, item)).length));
  }
  // #1759: a table entry's "reach" range is the creature's own melee reach.
  const reach = isArea ? params.distanceFeet : params.rangeFeet === "reach" ? npcMeleeReachFeet(actor) : params.rangeFeet;
  // #1758: a table entry's immunity window (#1056's abilityImmunity flag, written when the ability lands):
  // an ally inside an unexpired one is skipped; a "self" window (Healing Pulse's lockout) also leaves no
  // target while the user itself is inside it.
  const windowSlug = params.immunityWindow ? actionItemSlug(item) : null;
  if (windowSlug && params.immunityWindow.appliesTo === "self" && hasAbilityImmunity(actor, windowSlug)) return [];
  const pool = combatantAllies(combat, combatant).filter(
    (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying"),
  );
  // #1762: audience "all" (Scraping Clamor, "all creatures within 30 feet") adds the standing opponents; unset is allies only.
  // #2726: a reviewed single entry whose text allows any creature (Spotlight) takes the same key.
  if (params.audience === "all") pool.push(...combatantOpponents(combat, combatant).filter((c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying")));
  if (params.includeSelf) pool.unshift(combatant); // #2270: a reviewed single-ally entry may name the user a legal target (Raise Defenses)
  const sceneWide = isArea && params.distanceFeet === "scene"; // #2270: Commanding Shout's "within earshot" is not measured (no distance, no line of sight)
  // #1949: an entry whose ally must "perceive" the user (Artificer's Command) tests that with any sense through its own `perceivesUser` filter, not line of sight.
  const bySenseNotSight = (params.filters ?? []).some((f) => f?.type === "perceivesUser");
  const targets = pool.filter((c) => {
    if (c !== combatant && !sceneWide) {
      if (nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) > reach) return false; // #4441
      if (!bySenseNotSight && !hasLineOfSight(combat, combatant.token, c.token)) return false;
    }
    if (isArea) {
      const ctx = { combat, combatant, ally: c, gridSize, gridDistanceFt, rangeFeet: reach };
      if (!(params.filters ?? []).every((f) => allyMatchesBuffFilter(f, c.actor, actor, ctx))) return false;
    } else {
      if (params.targetFilter !== "creature" && !allyMatchesBuffFilter({ type: "ancestryOrTrait", value: params.targetFilter }, c.actor, actor)) return false;
      // #1759: a reviewed single-ally entry may need the ally to hear (and understand) the creature.
      const ctx = { combat, combatant, ally: c, gridSize, gridDistanceFt, rangeFeet: reach };
      if (!(params.filters ?? []).every((f) => allyMatchesBuffFilter(f, c.actor, actor, ctx))) return false;
      // #1759: a heal with no effect (Medic!) is only worth offering to a wounded creature.
      if (params.heal && !params.effectUuid) {
        const hp = c.actor?.system?.attributes?.hp;
        if (!(hp && hp.max > 0 && hp.value < hp.max)) return false;
      }
    }
    // #3122/#3130: a creature immune to the ability's emotion / mental traits (an unreadable list too) is unaffected (Player Core, Immunity).
    const immune = immuneTraitsOf(c.actor, buffEffectTraits(params, item));
    if (immune.length) {
      immuneOut?.push({ target: c, traits: immune });
      return false;
    }
    if (windowSlug && hasAbilityImmunity(c.actor, windowSlug)) return false;
    return !actorAlreadyHasEffectFrom(c.actor, item, effectSlug);
  });
  // #3168: a heal-only area ability (Healing Pulse: "restores 5d8 Hit Points to the turtle and each living ally") restores nothing
  // when no creature it would reach is below max HP (temp HP does not count toward full), so it is not offered and the lockout is not
  // burned; the offer and applyNpcAllyEffect both resolve here. With one creature hurt, every candidate still gets the heal.
  if (isArea && params.heal && !params.effectUuid && !targets.some((c) => {
    const hp = c.actor?.system?.attributes?.hp;
    return hp && hp.max > 0 && hp.value < hp.max;
  })) return [];
  return dedupeTroopCombatants(targets); // #3479: a troop that is several combatants is one recipient
}

/** #1759: the order a Command offers its allies for one choice, deterministic. The attack choice favors allies
 * with a Strike in reach of a hostile creature (then the nearest to one); the Speed choice favors allies far from
 * their targets (the farthest from the nearest hostile first). Ties by id. The caller applies the cap. */
export function rankCommandChoices(combat, combatant, allies, choiceKey) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const foes = standingOpponents(combat, combatant);
  const rows = allies.map((ally) => {
    const distance = foes.reduce((best, foe) => Math.min(best, nearestSquares(ally, foe, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt))), Infinity); // #4441
    return { ally, distance, engaged: distance <= strikeReachFeet(ally.actor) };
  });
  const byId = (a, b) => String(a.ally.id).localeCompare(String(b.ally.id));
  if (choiceKey === "speed") rows.sort((a, b) => b.distance - a.distance || byId(a, b));
  else rows.sort((a, b) => Number(b.engaged) - Number(a.engaged) || a.distance - b.distance || byId(a, b));
  return rows.map((r) => r.ally);
}

/**
 * #1772: the allies a hearCommandQuickened (Bellowing Command) or
 * telepathicStride (Tactician of Cocytus) ability would really affect right
 * now. Standing allies (never the user) that pass the family's filter:
 * Bellowing needs an ogre within range that hears and understands (not
 * Deafened, user not silenced, shared language; no line of sight) and does
 * not already carry the restricted Quickened; Tactician needs an evil ally
 * within the user's readable telepathy range that is not already within
 * melee reach of a standing opponent (and at least one opponent on the
 * board). An unreadable language list, Deafened state or telepathy range
 * excludes rather than guesses. Computed fresh by the vocabulary builder
 * and again by the executor.
 */
export function resolveHearCommandTargets(combat, combatant, descriptor) {
  return dedupeTroopCombatants(resolveHearCommandTargetsRaw(combat, combatant, descriptor)); // #3479: a troop that is several combatants is one recipient
}
function resolveHearCommandTargetsRaw(combat, combatant, descriptor) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const user = combatant.actor;
  const params = descriptor.params ?? {};
  const pool = combatantAllies(combat, combatant).filter(
    (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying"),
  );
  if (descriptor.family === "hearCommandQuickened") {
    const userLanguages = user?.system?.details?.languages?.value ?? null;
    return pool.filter((c) => {
      if (!isOgre(c.actor)) return false;
      if ((c.actor.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.restrictedQuickened)) return false;
      return hearsAndUnderstands({
        distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
        rangeFeet: params.rangeFeet,
        userSilenced: actorIsSilenced(user),
        userLanguages,
        allyDeafened: c.actor.conditions == null ? null : actorIsDeafened(c.actor),
        allyLanguages: c.actor.system?.details?.languages?.value ?? null,
      });
    });
  }
  if (descriptor.family === "telepathicStride") {
    const rangeFeet = parseTelepathyRangeFeet(user?.system?.details?.languages?.details);
    if (rangeFeet == null) return [];
    const opponents = standingOpponents(combat, combatant);
    if (!opponents.length) return [];
    return pool.filter((c) => {
      if (!isEvil(c.actor)) return false;
      if (!hearsAndUnderstands({ distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), rangeFeet, telepathic: true })) return false; // #4441
      const reach = npcMeleeReachFeet(c.actor);
      return !opponents.some((o) => nearestSquares(c, o, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= reach); // #4441
    });
  }
  return [];
}

/**
 * #1176: the legal targets of a checkHeal ability right now, one entry per
 * (target, mode). Heal mode: adjacent allied constructs/hazards below max HP
 * and not flagged repaired, lowest HP fraction first; damage mode: adjacent
 * enemy constructs/hazards, highest HP fraction first; each capped at 3.
 * A target above the level gate is dropped (`noSuccess`) or kept with a
 * note (`noBetterThanFailure`). Computed by the vocabulary builder and
 * again by the executor.
 */
export function resolveCheckHealTargets(combat, combatant, descriptor, _item) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const actorLevel = combatant.actor?.system?.details?.level?.value;
  if (!Number.isFinite(actorLevel)) return [];
  const legal = [];
  for (const { c, side } of checkHealPool(combat, combatant)) {
    if (!side) continue;
    const info = classifyTinkerTarget({ descriptor, actor: c.actor, actorLevel, side, moduleId: MODULE_ID });
    if (!info) continue;
    const distance = nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
    if (distance > descriptor.reach) continue;
    if (!hasLineOfSight(combat, combatant.token, c.token)) continue;
    legal.push({ combatant: c, mode: info.mode, dc: info.dc, level: info.level, fraction: info.fraction, gateNote: info.gateNote, distance });
  }
  const rank = (mode, dir) =>
    legal
      .filter((e) => e.mode === mode)
      .sort((a, b) => dir * (a.fraction - b.fraction) || a.distance - b.distance || String(a.combatant.id).localeCompare(String(b.combatant.id)))
      .slice(0, CHECK_HEAL_CAP);
  return [...rank("heal", 1), ...rank("damage", -1)];
}

/** #1057: the vocabulary entries for one areaHeal ability, one per usable
 * effect; empty when the aura radius is unreadable or nobody is in it. */
export function areaHealEntries(combat, combatant, descriptor, item, base) {
  const radius = auraRadiusFeet(combatant.actor, descriptor.params.aura);
  if (radius === null) return [];
  const { allies, enemies } = resolveAreaHealRecipients(combat, combatant, radius);
  if (!allies.length && !enemies.length) return [];
  const out = [];
  for (const effect of descriptor.params.effects) {
    const slug = `${base.slug}-${effect.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const common = { ...base, slug, family: "areaHeal", effect: effect.name, targetId: null };
    if (effect.kind === "heal") {
      const avg = averageHealFormula(effect.formula);
      if (avg === null) continue;
      const hurtAllies = allies.filter((c) => hpMissing(c) > 0);
      const hurtEnemies = enemies.filter((c) => hpMissing(c) > 0);
      const sum = (list) => list.reduce((n, c) => n + hpMissing(c), 0);
      const capped = (list) => list.reduce((n, c) => n + Math.min(hpMissing(c), avg), 0);
      const parts = [];
      if (hurtAllies.length) parts.push(`${plural(hurtAllies.length, "ally", "allies")} (missing ${sum(hurtAllies)} HP)`);
      if (hurtEnemies.length) parts.push(`${plural(hurtEnemies.length, "enemy", "enemies")} (missing ${sum(hurtEnemies)} HP)`);
      out.push({
        ...common,
        kind: "heal",
        alliesHealed: hurtAllies.length,
        enemiesHealed: hurtEnemies.length,
        healAmountEstimate: avg,
        hpMissingAllies: sum(hurtAllies),
        score: capped(hurtAllies) - capped(hurtEnemies),
        affectedIds: [...hurtAllies, ...hurtEnemies].map((c) => c.id),
        summary: `${item.name} - ${effect.name}: heals ${effect.formula} (~${Math.round(avg)}) to ${parts.join(" and ")}`,
      });
    } else if (effect.kind === "pushOut") {
      if (!(enemies.length > allies.length)) continue;
      const names = [plural(enemies.length, "enemy", "enemies")];
      if (allies.length) names.push(plural(allies.length, "ally", "allies"));
      out.push({
        ...common,
        kind: "pushOut",
        alliesPushed: allies.length,
        enemiesPushed: enemies.length,
        score: enemies.length - allies.length,
        affectedIds: [...allies, ...enemies].map((c) => c.id),
        summary: `${item.name} - ${effect.name}: pushes ${names.join(" and ")} out of the aura (Fortitude DC ${effect.dc})`,
      });
    }
  }
  return rankAreaHealEntries(out);
}

/** #1062: the Collect Brain entries (one per eligible corpse) while no brain
 * is held, or the single Secure Brain follow-up while one is. Either needs an
 * empty, non-destroyed blister. */
export function brainEntries(combat, combatant, descriptor, item, base) {
  const state = readBrainState(combatant.actor);
  if (emptyBlisters(state) <= 0) return [];
  if (state.heldBrain) {
    return [{
      ...base, family: "brainSecure", slug: SECURE_BRAIN_SLUG, targetId: null, pending: "heldBrain",
      summary: describeNpcSelfAbility({ family: "brainSecure", params: descriptor.params }),
    }];
  }
  return eligibleBrainCorpses(combat, combatant, descriptor, base.slug).map((corpse) => ({
    ...base,
    family: "corpseCollect",
    targetId: corpse.tokenId,
    summary: describeNpcSelfAbility(descriptor, { corpse: { name: corpseDisplayName(corpse), ageLabel: describeCorpseAge(corpse.age) } }),
  }));
}

/**
 * #1188: `"offer" | "confirm" | "hide"` for one (ability, target actor) pair
 * against the LIVE setting. `gmPresent` is `!isGmLessCombat(combat)` (the
 * hosted run's always-connected Agent account is a GM user, so the user list
 * cannot tell -- #931's rule) and an active GM user; `alwaysAllowed` is the
 * combat's "allow for the rest of this combat" flag for this ability slug.
 * The `automatic` mode short-circuits before anything else is read.
 */
export function soulPolicyFor(combat, targetActor, abilitySlug) {
  const mode = soulModeNow();
  if (mode === "automatic") return "offer";
  let isPc = false;
  try {
    isPc = targetIsPc(targetActor, globalThis.game?.actors?.party?.members);
  } catch {
    isPc = false;
  }
  let alwaysAllowed = false;
  try {
    alwaysAllowed = combat.getFlag?.(MODULE_ID, SOUL_ALWAYS_ALLOWED_FLAG)?.[abilitySlug] === true;
  } catch {
    alwaysAllowed = false;
  }
  const gmPresent = !isGmLessCombat(combat) && !!globalThis.game?.users?.activeGM;
  return soulAbilityPolicy({ mode, targetIsPc: isPc, gmPresent, alwaysAllowed });
}

/**
 * #1063: Necro Puppeteer's legal subjects -- an undead creature (either
 * side), a dying creature, or a #982 corpse token the dragon can see within
 * range -- each with the straight-line destination (up to `moveFeet`, stopped
 * short by walls, the map edge or another creature) whose emanation catches
 * the best `enemies - allies` (the dragon itself counts as an ally; the
 * subject is never hit by its own wave). Only a destination that catches more
 * enemies than allies is kept; one entry per subject, best three by score
 * then closeness to the dragon.
 */
export function resolvePuppeteerSubjects(combat, combatant, params) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const maxSteps = Math.floor(params.moveFeet / gridDistanceFt);
  const isBlocked = sceneWallBlockedEdges(combat);
  const bounds = sceneBounds(combat, gridSize);
  const selfTokenId = combatant.token?.id;
  const byTokenId = new Map();
  for (const c of combat.combatants ?? []) if (c.token) byTokenId.set(c.token.id, { token: c.token, combatant: c });
  for (const token of Array.from(combat.scene?.tokens ?? [])) {
    if (!byTokenId.has(token.id)) byTokenId.set(token.id, { token, combatant: null });
  }
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  const enemyScore = (center, excludeIds) => {
    let enemies = 0;
    let allies = 0;
    for (const c of creaturesInShapeAt(combat, center, { feet: params.area.feet, exclude: excludeIds })) {
      if (enemyIds.has(c.id)) enemies += 1;
      else allies += 1;
    }
    return { enemies, allies };
  };
  const out = [];
  for (const { token, combatant: subjectCombatant } of byTokenId.values()) {
    if (token.id === selfTokenId) continue;
    let kind = null;
    if (subjectCombatant && troopConditionValue(subjectCombatant.actor, "dying") > 0) kind = "dying";
    else if (subjectCombatant && !subjectCombatant.isDefeated && isUndeadActor(subjectCombatant.actor)) kind = "undead";
    else if (readCorpseRecord(token)) kind = "corpse";
    if (!kind) continue;
    if (pf2eDistanceFeet(combatant.token, token, gridSize, gridDistanceFt) > params.rangeFeet) continue;
    if (!hasLineOfSight(combat, combatant.token, token)) continue;
    const others = (combat.combatants ?? []).filter((c) => !c.isDefeated && c.token && c.token.id !== token.id);
    const occupied = (cell) =>
      others.some((c) => {
        const o = tokenCell(c.token, gridSize);
        return cell.gx >= o.gx && cell.gx < o.gx + (c.token.width ?? 1) && cell.gy >= o.gy && cell.gy < o.gy + (c.token.height ?? 1);
      });
    const start = tokenCell(token, gridSize);
    const isForbidden = forbiddenCellChecker(combat, token, { startExempt: true }); // #1843
    let best = null;
    for (const [dx, dy] of EIGHT_DIRECTIONS) {
      let cell = start;
      let steps = 0;
      while (steps < maxSteps) {
        const next = { gx: cell.gx + dx, gy: cell.gy + dy };
        if (bounds && (next.gx < bounds.gx0 || next.gy < bounds.gy0 || next.gx > bounds.gx1 || next.gy > bounds.gy1)) break;
        if (isBlocked(cell, next) || occupied(next) || isForbidden?.(next)) break;
        cell = next;
        steps += 1;
      }
      if (!steps) continue;
      const destination = { x: cell.gx * gridSize, y: cell.gy * gridSize };
      const exclude = subjectCombatant ? [subjectCombatant.id, token.id] : [token.id];
      const counts = enemyScore(placedAt(token, destination.x, destination.y), exclude);
      const score = counts.enemies - counts.allies;
      const distance = chebyshevSquares(combatant.token, placedAt(token, destination.x, destination.y), gridSize);
      if (!best || score > best.score || (score === best.score && distance < best.distance)) best = { ...counts, score, distance, destination };
    }
    if (!best || !(best.score > 0)) continue;
    out.push({ subject: { kind, id: token.id }, destination: best.destination, enemies: best.enemies, allies: best.allies, score: best.score, distance: best.distance });
  }
  return out
    .sort((a, b) => b.score - a.score || a.distance - b.distance || String(a.subject.id).localeCompare(String(b.subject.id)))
    .slice(0, PUPPETEER_CAP)
    .map(({ distance: _distance, ...entry }) => entry);
}

/** #1063: the enemies and allies a burst centered on `token` would catch
 * (the actor itself counts as an ally). */
export function burstCounts(combat, combatant, token, feet) {
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  let enemies = 0;
  let allies = 0;
  for (const c of creaturesInShapeAt(combat, placedAt(token, token.x, token.y), { feet, exclude: [token.id] })) {
    if (enemyIds.has(c.id)) enemies += 1;
    else allies += 1;
  }
  return { enemies, allies };
}

/**
 * #1069: whether Phantom Mount can be used right now, with the derived steed
 * statistics. Not ready: a live mount already exists (a stale flag does not
 * count), the one-hour lockout hasn't passed, the summoner is prone /
 * unconscious / dying / held, its statistics can't be read, or there is no free
 * adjacent 2x2 area. A readable clock is required to honour the lockout; an
 * unreadable one waives it once per combat (the executor records
 * `mountClockWaived` on the combat).
 */
export function mountSummonReadiness(combat, combatant, descriptor) {
  const actor = combatant?.actor;
  if (!actor || !combatant.token) return { ok: false, reason: "no summoner" };
  if (activeMountOf(combat, combatant)) return { ok: false, reason: "already mounted" };
  const now = game.time?.worldTime;
  const clockWaived = !!combat.getFlag?.(MODULE_ID, "mountClockWaived");
  if (mountLockoutActive(actor, now, { clockWaived })) return { ok: false, reason: "lockout" };
  if (MOUNT_BLOCKING_CONDITIONS.some((slug) => actorHasCondition(actor, slug))) return { ok: false, reason: "summoner condition" };
  const summoner = summonerStatsOf(actor);
  if (!summoner) return { ok: false, reason: "summoner statistics unreadable" };
  let stats;
  try {
    stats = deriveMountStats({
      summoner,
      offsets: { ac: descriptor.params.acOffset, save: descriptor.params.saveOffset },
      hpDivisor: descriptor.params.hpDivisor,
    });
  } catch (err) {
    return { ok: false, reason: err?.message ?? "derivation failed" };
  }
  if (!findMountSpot(mountSpotContext(combat, combatant))) return { ok: false, reason: "no room" };
  return { ok: true, stats, clockUnreadable: !Number.isFinite(now) && actor.getFlag?.(MODULE_ID, "mountLockoutUntil") != null };
}

/** #1663: the deps for Escaping a Flash Web: the marker (its Escape DC), freeing
 * (marker and Immobilized) and the same Athletics/Acrobatics roll as the mist. */
export function webDeps(combat) {
  return {
    markerOf: (c) => escapeMarkerOf(c?.actor), // #2382: the web's marker, else an ended-by effect that carries an Escape DC
    free: (c) => freeFromEscape(c.actor),
    rollSkill: mistDeps(combat).rollSkill,
    blockEscape: mistDeps(combat).blockEscape, // #2968
  };
}

// ---------------------------------------------------------------------------
// #1611: Entangling Rune (trigger-rune.mjs over the trigger Region behavior)
// ---------------------------------------------------------------------------

/** Escape from a rune: Athletics/Acrobatics vs the save DC; a success frees
 * the creature AND removes the rune (it vanishes when a creature Escapes it). */
export function runeDeps(combat) {
  return {
    markerOf: runeMarkerOf,
    free: async (t, marker) => {
      await freeFromRuneHold(t);
      await removeRune(combat.scene, marker.zoneRegionId, runeRemovalDeps(combat.scene));
    },
    rollSkill: mistDeps(combat).rollSkill,
    blockEscape: mistDeps(combat).blockEscape, // #2968
  };
}

/** The deps interactRemoveRune needs on `scene`. */
export function runeInteractDeps(scene) {
  const gridSizePx = scene?.grid?.size ?? 100;
  return {
    regionOf: (sc, id) => sc?.regions?.get?.(id) ?? null,
    geometry: (region) => {
      const shape = region.shapes?.[0] ?? region._source?.shapes?.[0] ?? {};
      return { center: { x: shape.x, y: shape.y }, radiusPx: shape.radius };
    },
    gridSizePx,
    removeRune: (regionId) => removeRune(scene, regionId, runeRemovalDeps(scene)),
  };
}

/** #1118: the legal targets of a `sequence` feat, one entry per opponent the
 * FIRST step can start against (stride: any visible enemy; strike: within
 * reach of an allowed ready Strike; skillCheck/save/applyEffect: visible and,
 * with `rangeFeet`, within it), after the sequence's own gates: every strike
 * step needs an allowed ready Strike, the DC must resolve, a Mythic spend must
 * be affordable and the `requires` must hold for that target. */
export function sequenceVocabularyEntries(actor, item, descriptor, opponents, turnState, gridDistanceFt, lastEvent = null) {
  const { params } = descriptor;
  // #3338: a sequence that starts with a check on the actor itself (Sacred Defense) has no opponent: one entry with no target.
  if (isSelfSequence(params)) return selfSequenceOffer(actor, item, descriptor, summarizeTargetedFeat);
  const dc = params.dc !== undefined ? resolveFeatDC(actor, params.dc) : null;
  if (params.dc !== undefined && dc === null) return [];
  if (params.spend?.mythic && !canSpendMythic(actor, params.spend.mythic)) return [];
  // #3318: a sequence that reads the rounds left in Rage is offered only while a running Rage can be read.
  if (params.steps.some((st) => st.kind === "selfEffect" && st.valueFrom === "rageRounds") && rageRoundsRemaining(actor) === null) return [];
  const strikeSteps = params.steps.filter((st) => st.kind === "strike");
  for (const st of strikeSteps) {
    const pseudo = sequenceStrikeDescriptor(st);
    // #3163: a step with the Strike-sequence fields names its own weapon (a combination weapon's melee mode is an alternate usage).
    if (stepUsesStrikeFields(st)) {
      if (!pickStrikeAction(st, { actor, lastAction: turnState?.lastAction ?? null })) return [];
    } else if (!(actor.system?.actions ?? []).some((a) => targetedStrikeActionAllowed(a, pseudo))) return [];
  }
  const first = params.steps[0];
  const entries = [];
  for (const o of opponents ?? []) {
    if (o.hasLineOfSight === false) continue;
    if (first.kind === "strike") {
      if (stepUsesStrikeFields(first) ? !pickStrikeAction(first, { actor, distanceSquares: o.distanceSquares, gridDistanceFt, lastAction: turnState?.lastAction ?? null }) : !targetedStrikeActionFor(actor, sequenceStrikeDescriptor(first), o.distanceSquares, gridDistanceFt)) continue;
    } else if (first.kind !== "stride" && first.rangeFeet !== undefined && !(o.distanceFeet <= first.rangeFeet)) {
      continue;
    }
    if (!sequenceRequirementsHold({ requires: params.requires, lastAction: turnState?.lastAction ?? null, lastEvent, target: o, weaponMatches: (p) => sequenceWeaponMatches(actor, p) })) continue;
    entries.push({
      itemId: item.id,
      slug: item.slug,
      name: item.name,
      cost: descriptor.cost,
      targetId: o.id,
      traits: featGatingTraits(item),
      attack: strikeSteps.length > 0,
      effectSummary: summarizeTargetedFeat({ ...descriptor, dc }, o.name),
    });
  }
  return entries;
}

/** #910: the curated composite-feat allowlist's own eligibility -- each
 * feat's real PF2e requirement (installed system text) checked against the
 * actor's ready strikes; character actors only. `opponents` is the
 * serialized `{id, distanceSquares, hasLineOfSight}` list
 * getPendingAgentTurn already builds.
 *  - Lunge: wielding a melee weapon; target just beyond its reach.
 *  - Sudden Charge: any melee Strike; target out of reach now but within
 *    reach after two Strides.
 *  - Twin Feint: two one-handed melee weapons; target in reach of both. */
export function computeCompositeVocabularyEntries(actor, opponents, actionsRemaining, gridDistanceFt = 5) {
  if (actor?.type !== "character") return [];
  const entries = [];
  const feats = (actor.itemTypes?.feat ?? []).filter((f) => COMPOSITE_FEAT_SLUGS.has(f.slug));
  const meleeActions = readyMeleeStrikeActions(actor);
  const visible = (opponents ?? []).filter((o) => o.hasLineOfSight !== false);

  for (const feat of feats) {
    const cost = featActionCost(feat);
    if (cost === null || cost > actionsRemaining) continue;
    if (feat.system?.frequency && !(feat.system.frequency.value > 0)) continue;
    const base = { itemId: feat.id, slug: feat.slug, name: feat.name, cost, traits: featGatingTraits(feat) };

    if (feat.slug === "lunge") {
      for (const o of visible) {
        if (lungeStrikeFor(actor, o.distanceSquares, gridDistanceFt)) entries.push({ ...base, targetId: o.id });
      }
    } else if (feat.slug === "sudden-charge") {
      if (meleeActions.length === 0) continue;
      const maxReach = Math.max(...meleeActions.map((a) => actionReachSquares(a, gridDistanceFt)));
      const speedFt = moverSpeedsOf(actor).land ?? 0; // #1972: none in a fly-only form
      const twoStridesSquares = 2 * Math.floor(speedFt / gridDistanceFt);
      for (const o of visible) {
        if (o.distanceSquares > maxReach + REACH_EPSILON && o.distanceSquares - maxReach <= twoStridesSquares + REACH_EPSILON) {
          entries.push({ ...base, targetId: o.id });
        }
      }
    } else if (feat.slug === "twin-feint") {
      const pair = twinFeintStrikePair(actor);
      if (!pair) continue;
      const reach = Math.min(...pair.map((a) => actionReachSquares(a, gridDistanceFt)));
      for (const o of visible) {
        if (o.distanceSquares <= reach + REACH_EPSILON) entries.push({ ...base, targetId: o.id });
      }
    }
  }
  return entries;
}

/** #992: the tracked-state context the Requirements predicates read. */
export function featureContextFor(combat, combatant, turnState = null) {
  const allyIds = new Set(combatantAllies(combat, combatant).map((c) => c.id).filter((id) => id !== combatant.id));
  return buildFeatureContext({
    state: readFeatureState(combat),
    combatant,
    lastAction: (turnState ?? getAgentTurnState(combat, combatant.id)).lastAction ?? null,
    allyIds,
    combatStarted: combat?.started === true,
  });
}

/** The isBlocked(a, b) predicate pathfinding.mjs's findPath expects, built
 * from this combat's real scene walls, plus — #27 — every hostile
 * combatant's own occupied square: a Stride must never pass through an
 * enemy's space, any more than it can pass through a wall. `excludeCell`,
 * if given, is dropped from the hostile-block list (see
 * `hostileFootprints`'s own docblock for why that's needed). */
export function movementBlockedEdges(combat, combatant, excludeCell = null, { passThroughHostiles = false } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const wallBlocked = sceneWallBlockedEdges(combat);
  // #1864: Shoving Shield Wall passes through enemies' squares; walls and living cover still block.
  // #2380: a size ("med") passes through hostiles at or below it only; true passes through every hostile.
  const hostiles = passThroughHostiles === true ? [] : hostileFootprints(combat, combatant, gridSize, excludeCell, { passThroughMaxSize: passThroughHostiles || null });
  // #567: living cover is never subject to the excludeCell exemption.
  const cover = livingCoverFootprints(combat, gridSize);
  return (a, b) =>
    wallBlocked(a, b) || cellOccupied(b, hostiles) || cellOccupied(b, cover);
}

/** Footprints of every living cover item (#567) plus every OTHER
 * still-alive combatant (i.e. excluding
 * `combatant` itself), ally or hostile, relative to `combatant` — #27: a
 * Stride may never end its movement sharing a square with anyone, even an
 * ally (PF2e disallows it without an explicit exception this module
 * doesn't model). Passing THROUGH an ally's square is still fine; only
 * walkPath's landing choice consults this list, never findPath's
 * edge-blocking (which only cares about hostiles, via hostileFootprints
 * above). */
export function otherCombatantFootprints(combat, combatant, gridSize) {
  // #1972: a form that shares squares may end a move on another creature; only living cover still blocks a landing.
  if (formSharesSpaces(combatant?.actor)) return livingCoverFootprints(combat, gridSize);
  // #1069: a mounted rider is never blocked by its own mount (and vice versa);
  // every other creature still blocks. Empty for an unmounted combatant.
  const partners = new Set([...mountPartnerIds(combatant), ...unitedPartnerIds(combat, combatant)]); // #3985: a united companion is never blocked either
  return [
    ...[
      ...combatantOpponents(combat, combatant),
      ...combatantAllies(combat, combatant),
    ]
      .filter((c) => !partners.has(c.id))
      .map((c) => footprint(c.token, gridSize)),
    // #567: a mover also never ends on a living cover item (non-combatant).
    ...livingCoverFootprints(combat, gridSize),
  ];
}

/**
 * #973: walks `steps` for an AI mover, resolving a Balance check (PF2e's
 * Acrobatics action) as each uneven-ground square is entered. A flyer, and a
 * scene with no terrain, walk exactly as before (`walkTokenThroughSteps`).
 * Returns `{ stopped }`: true when a failed Balance ended the move.
 */
export async function walkStepsOnTerrain(combat, mover, steps, gridSize) {
  const walked = await walkStepsOnTerrainBare(combat, mover, steps, gridSize);
  // #1421: whatever a mover swallowed travels inside it (every walk, carry or not).
  await followSwallowed(combat, mover);
  return walked;
}

/** #959: the legal Strike a Strike-before-dying reaction makes -- a ready
 * melee Strike (restricted to the named limb) against an opponent in reach
 * and line of sight. Death Slam picks a seeded-random creature within reach
 * (reproducible per combat/round/reactor); the others the weakest. Returns
 * `{ target, actionSlug }` or null. */
export function pickDyingStrike(combat, reactor, item) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const limb = dyingStrikeLimb(item.name);
  if (limb === undefined) return null;
  const choices = [];
  for (const opponent of combatantOpponents(combat, reactor)) {
    if (isDownedCharacter(opponent) || !opponent.token) continue;
    if (!hasLineOfSight(combat, reactor.token, opponent.token)) continue;
    const matched = strikeReactionAt(reactor, limb, nearestTokenOf(reactor, opponent, gridSize), gridSize, gridDistanceFt);
    if (matched) choices.push({ target: opponent, actionSlug: matched.slug });
  }
  if (!choices.length) return null;
  choices.sort(
    (a, b) =>
      (a.target.actor?.system?.attributes?.hp?.value ?? 0) - (b.target.actor?.system?.attributes?.hp?.value ?? 0) ||
      String(a.target.id).localeCompare(String(b.target.id)),
  );
  if (!dyingStrikeIsRandom(item.name)) return choices[0];
  const rand = splitmix32(seedFromString(`${combat.id}:${combat.round}:${reactor.id}:death-slam`));
  return choices[Math.floor(rand() * choices.length)];
}

/** #959: Ferocity -- the creature stays at 1 HP and its Wounded value
 * increases by 1 (it is only offered below Wounded 3); Mortic Ferocity's
 * rider condition lasts until the end of its next turn. */
export async function executeFerocity(combat, reactor, item) {
  const actor = reactor.actor;
  await actor.update({ "system.attributes.hp.value": 1 });
  await actor.increaseCondition("wounded");
  const rider = parseFerocityRider(item);
  if (rider && (await applyNpcAbilityCondition(actor, { slug: rider.slug, value: null }))) {
    await recordNpcAbilityExpiry(combat, {
      targetId: reactor.id,
      conditionSlug: rider.slug,
      expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, reactor.id) },
      expiresAtWorldTime: null,
      source: item.name,
    });
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.FerocityChat", { name: esc(reactor.name) }),
  });
  return { cancelled: true };
}

/**
 * #1880: places `combatant`'s token on the planned Leap cell with a scripted update (`{ teleport: true }`, like every
 * scripted placement: a plain update is wall-collision constrained, #141) and returns whether it arrived. A Leap
 * triggers no reactions of its own here (it is part of the reaction or action that called it). Never throws.
 */
export async function walkLeapMove(combat, combatant, plan) {
  if (!plan?.cell || !combatant?.token) return false;
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    await placeToken(combatant.token, { x: plan.cell.gx * gridSize, y: plan.cell.gy * gridSize });
    await followSwallowed(combat, combatant);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1880: the Leap's move failed:`, err?.message ?? err);
    return false;
  }
}

/** #1700: Divine Weapon, a free action after a divine-slot cast: the entry is re-checked, the effect applied, the card posted. */
export async function executeDivineWeapon(combat, { reactor, ctx }) {
  const entry = divineWeaponEntryFor(ctx.item, { divineSlot: ctx.divineSlot }, { table: getRiderTable(), ownTurn: combat.combatant?.id === reactor.id, actor: reactor.actor });
  if (!entry || entry.key !== ctx.entry?.key) return { performed: false };
  const result = await applyNpcWeaponRider(combat, reactor, ctx.item, entry);
  if (!result.performed) return result;
  await postNpcSelfUsage(ctx.item);
  return result;
}

/**
 * #960: the `saveRolled` options for one save. `event` is `{ outcome, total,
 * natural, dc, saveSlug, traits, owned }`. Own-save rows (Golden Luck,
 * Reality Twist, Abrogation of Consequences, Cat's Luck) are offered only to
 * the saver; other-creature rows (Shift Fate, Distracting Frolic, Free Mind)
 * only to a different agent-controlled creature that can see the saver, in
 * range, and (Frolic, Free Mind) on the saver's side. Each row's own trigger
 * clause is `saveReactionApplies`; frequency uses (Cat's Luck) and Golden
 * Luck's recharge are checked here.
 */
export function collectSaveReactionOptions(combat, saver, event) {
  const options = [];
  if (!saver?.token || !combat?.combatants || !event?.outcome) return options;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  for (const reactor of Array.from(combat.combatants)) {
    try {
      if (reactor.isDefeated || !reactor.token || !reactor.actor) continue;
      if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
      // #1031: a character only reacts through its derived (character feat) defs.
      const isCharacter = reactor.actor.type === "character";
      const found = reactionItemsFor(reactor.actor).filter(
        ({ def }) => def.triggers.includes("saveRolled") && (!isCharacter || def.characterDerived),
      );
      if (!found.length) continue;
      const isSelf = reactor.id === saver.id;
      const sameSide = isSelf || sameSideAs(combat, reactor, saver);
      let distanceFt = null;
      let sees = null;
      for (const { def, item } of found) {
        if (def.kind === "ownSaveAdjust" && !isSelf) continue;
        if (def.kind === "otherSaveAdjust") {
          if (isSelf) continue;
          if (def.allyOnly && !sameSide) continue;
          distanceFt ??= nearestSquares(reactor, saver, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)); // #4441
          if (def.withinFeet != null && distanceFt > def.withinFeet) continue;
          sees ??= hasLineOfSight(combat, reactor.token, saver.token);
          if (!sees) continue;
        }
        if (def.kind === "saveBonus") {
          // #1031: the reactor's own magical save only (Leshy Superstition).
          if (!isSelf || !isMagicalSave(event)) continue;
        } else if (!saveReactionApplies(def.id, event, item)) continue;
        if (!isFrequencyAvailable(item, game.time?.worldTime)) continue; // #2289: a use left, or an hourly refill that has come due
        if (def.id === "golden-luck" && !isAbilityRecharged(combat, reactor.id, actionItemSlug(item))) continue;
        options.push({ reactor, def, ctx: { item, event, saverIsAllyOfReactor: sameSide, subject: saver } });
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #960: skipping ${reactor?.name} as a save reactor:`, err?.message ?? err);
    }
  }
  return options;
}

/**
 * #960: executes one chosen `saveRolled` reaction. `state.event` is the save
 * as it currently stands (an earlier reactor may already have changed it);
 * a stale option is skipped without spending anything. On success it marks
 * the reaction used, spends its frequency/recharge, posts the public line
 * (and, for a save the system owns, a GM note that the card still shows the
 * original), and updates `state.event` so the next reactor sees the result.
 * Returns `{ adjustedOutcome, newRoll }` or `{}` when nothing happened.
 */
export async function executeSaveReaction(combat, chosen, decision, state, reroll) {
  const { reactor, def, ctx } = chosen;
  const event = { ...state.event, saverIsAllyOfReactor: ctx.saverIsAllyOfReactor };
  let result;
  if (def.kind === "saveBonus") {
    // #1031: a retroactive circumstance bonus to the reactor's own magical save.
    if (reactor.id !== ctx.subject?.id || !isMagicalSave(event)) return {};
    const bonus = saveBonusOutcome(event, { bonus: def.bonus, type: def.bonusType });
    result = bonus && { outcome: bonus.outcome, newRoll: { total: bonus.total, natural: bonus.natural }, note: bonus.note };
  } else {
    if (!saveReactionApplies(def.id, event, ctx.item)) return {};
    result = await runSaveReaction(def.id, event, { reroll, item: ctx.item, actor: reactor.actor, rerollBonus: def.rerollBonus }); // #2289: Grit and Tenacity's +2 // #1021: item/actor for Capture Spell
  }
  if (!result) return {};
  await markReactionUsed(combat, reactor.id, combat.round);
  try {
    await spendSaveReactionEconomy(combat, reactor, def, ctx.item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #960: could not spend ${def.label}'s frequency/recharge:`, err?.message ?? err);
  }
  const adjustedOutcome = result.outcome ?? event.outcome;
  const picked = result.chosen ?? result.newRoll ?? null;
  const previous = state.event;
  state.event = {
    ...previous,
    outcome: adjustedOutcome,
    total: picked && adjustedOutcome !== previous.outcome ? (picked.total ?? previous.total) : previous.total,
    natural: picked && adjustedOutcome !== previous.outcome ? (picked.natural ?? null) : previous.natural,
  };
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const gmNote =
    reactionDecisionNote(decision, result.note) +
    (previous.owned === false && adjustedOutcome !== previous.outcome
      ? " The save's own chat card still shows the original result; apply the adjusted one by hand."
      : "");
  await ChatMessage.create({
    content:
      game.i18n.format("PF2EDC.Dungeon.Combat.SaveReactionChat", {
        name: esc(reactor.name),
        reaction: esc(def.label),
        saver: esc(ctx.subject?.name ?? "the creature"),
        result: esc(SAVE_OUTCOME_LABELS[adjustedOutcome] ?? adjustedOutcome),
      }) + (result.announce ? `<p>${esc(result.announce)}</p>` : "") + reactionGmNoteHtml(gmNote),
  });
  return { adjustedOutcome, newRoll: result.newRoll ?? result.chosen ?? null };
}

export async function executeConditionReaction(combat, chosen, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  try {
    await spendSaveReactionEconomy(combat, reactor, def, ctx.item);
  } catch (err) {
    console.warn(`${MODULE_ID} | #960: could not spend ${def.label}'s frequency:`, err?.message ?? err);
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content:
      game.i18n.format("PF2EDC.Dungeon.Combat.ConditionReactionChat", {
        name: esc(reactor.name),
        reaction: esc(def.label),
        condition: esc(ctx.conditionSlug),
      }) +
      reactionGmNoteHtml(
        reactionDecisionNote(
          decision,
          "Effects from artifacts, deities or similarly powerful sources cannot be avoided this way; the module cannot see a source's power, so it treats every condition as avoidable.",
        ),
      ),
  });
  return { negated: true };
}

/** Plain-value input for `coverBetween` (#1441) built from the live combat:
 * every creature token on the scene (allies included) except the attacker,
 * the target, cover items, hazards, corpses and defeated combatants. */
export function coverInputFor(combat, attacker, target) {
  // #2530: a troop on either side may be measured from any segment centre (troop-cover.mjs); a non-troop pair has one
  // token each and takes the single build below, unchanged.
  const attackerSegments = troopTokens(attacker);
  const targetSegments = troopTokens(target);
  if (attackerSegments.length <= 1 && targetSegments.length <= 1) return coverInputForPair(combat, attacker, target, attacker.token, target.token, new Set());
  const own = new Set([...attackerSegments, ...targetSegments].map((t) => t.id)); // a troop's segments never cover it
  const attackerTokens = coverTokensOf(attacker);
  const targetTokens = coverTokensOf(target);
  const build = (a, t) => coverInputForPair(combat, attacker, target, a, t, own);
  const pair = pickCoverSegments(attackerTokens, targetTokens, build, (input) => (input.lineBlocked ? Infinity : coverBetween(input).bonus));
  return build(pair.attacker ?? attacker.token, pair.target ?? target.token);
}

function coverInputForPair(combat, attacker, target, attackerToken, targetToken, excludeIds) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const sizeOf = (token) => actorSizeOf(token?.actor);
  const cellOf = (token) => ({ ...tokenCell(token, gridSize), id: token.id, size: sizeOf(token) });
  const defeated = new Set(
    Array.from(combat.combatants ?? [])
      .filter((c) => c.isDefeated)
      .map((c) => c.token?.id ?? c.tokenId),
  );
  const sharedWith = coverSharedWith(combat, attacker, target);
  const creatures = [];
  for (const t of combat.scene?.tokens ?? []) {
    if (t.id === attacker.token.id || t.id === target.token.id || t.id === attackerToken.id || t.id === targetToken.id || excludeIds.has(t.id)) continue;
    if (t.getFlag?.(MODULE_ID, "coverItem") || readCorpseRecord(t)) continue;
    if (defeated.has(t.id)) continue;
    const type = t.actor?.type;
    if (type !== "character" && type !== "npc" && type !== "familiar") continue;
    creatures.push({ ...cellOf(t), cells: footprintCells(t, gridSize) });
  }
  return {
    attacker: cellOf(attackerToken),
    target: cellOf(targetToken),
    creatures,
    coverCells: activeCoverCells(combat),
    targetEffectLevel: existingCoverLevel(target.actor),
    lineBlocked: !hasLineOfSight(combat, attackerToken, targetToken),
    ...(sharedWith ? { sharedWith } : {}), // #3985: the target's united partner shares its space (Lesser cover)
  };
}

/**
 * #1421: whether `item` is a reviewed Swallow Whole the creature can use right
 * now: `{ descriptor, target, grab, dc }` or null. Needs a live grab (grabbed or
 * restrained by this combatant, not stale), a target at or below the entry's
 * size that is not already swallowed, and room (swallowDecision). A table that
 * failed to load, or text that no longer matches its hash, yields null.
 */
export async function swallowCandidate(combat, combatant, item) {
  if (!currentGrabTarget(combat, combatant)) return null; // nothing to load or decide without a grab
  const table = await loadSwallowTable();
  const found = swallowEntryFor({ items: [item] }, table);
  if (!found || found.item !== item) return null;
  const grab = currentGrabTarget(combat, combatant);
  if (!grab || swallowRecordOf(combat, grab.target.id)) return null;
  const { entry } = found;
  const swallows = readSwallows(combat);
  const swallowedSizes = Object.entries(swallows)
    .filter(([, r]) => r?.swallowerId === combatant.id)
    .map(([id, r]) => {
      const held = Array.from(combat.combatants ?? []).find((c) => c.id === id);
      return areaActorSizeOf(held?.actor) ?? r.targetSize ?? r.size;
    });
  const decision = swallowDecision({ size: entry.size, targetSize: areaActorSizeOf(grab.target.actor), swallowedSizes, capacity: entry.capacity ?? 1 });
  if (!decision.ok) return null;
  const dc = grab.target.actor?.saves?.reflex?.dc?.value;
  if (!Number.isFinite(dc)) return null;
  const descriptor = {
    family: "swallowWhole", cost: 1, frequency: null, requirements: [], rechargeFormula: null, crossRecharge: null,
    glowRider: false, corpse: null, conditions: [],
    params: { size: entry.size, damage: entry.damage, damageTypes: entry.damageTypes, rupture: entry.rupture, capacity: entry.capacity ?? 1 },
  };
  return { descriptor, target: grab.target, grab, dc };
}

/**
 * #1687: whether `item` is a reviewed nearby-creature ability (npc-nearby-creature.mjs) usable right now:
 * `{ entry, hit }` (hit = the nearest matching creature) or null. Every other living combatant is a candidate
 * (`isEnemy` from combatantOpponents, footprint-aware distance); the entry's frequency must not be spent, a
 * heal needs HP missing, its effect must not be active, and a `turnStartOnly` entry needs nothing done yet
 * this turn. Re-resolved live by the executor. A changed description is not an entry, so never offered.
 * #2033: a `healPerMatch` entry also returns `count` (every qualifying creature once; a PC flagged defeated but
 * still dying counts) and needs HP missing.
 */
export async function nearbyCandidate(combat, combatant, item) {
  const entry = matchNearbyEntry(await loadNearbyTable(), item);
  if (!entry) return null;
  const actor = combatant.actor;
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0) return null;
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return null;
  const hp = actor?.system?.attributes?.hp;
  if ((entry.healFormula || entry.healPerMatch) && !(typeof hp?.value === "number" && hp.value < hp.max)) return null;
  if (entry.turnStartOnly) {
    const ts = getAgentTurnState(combat, combatant.id);
    if (ts.lastAction !== null || ts.actionsRemaining !== MAX_ACTIONS_PER_TURN) return null;
  }
  if (entry.effectUuid) {
    const effect = await fromUuid(entry.effectUuid);
    if (!effect || actorAlreadyHasEffectFrom(actor, item, effect.slug)) return null;
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const dying = entry.healPerMatch ? { includeDyingDefeated: true } : {}; // #2033: "Dying" must count a defeated-flagged PC
  const enemyIds = new Set(combatantOpponents(combat, combatant, dying).map((c) => c.id));
  const creatures = Array.from(combat.combatants ?? [])
    .filter((c) => c.id !== combatant.id && (!c.isDefeated || (dying.includeDyingDefeated && isDyingDefeatedCharacter(c))) && c.token && c.actor)
    .map((c) => {
      const cur = c.actor.system?.attributes?.hp?.value;
      return {
        id: c.id, actor: c.actor, name: c.name ?? c.actor.name, isEnemy: enemyIds.has(c.id),
        distanceFeet: nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
        hp: Number.isFinite(cur) ? cur : Infinity,
      };
    });
  const self = { id: combatant.id, actor };
  let hit = null;
  let count;
  for (const predicate of entry.requirements) {
    const hits = nearbyCreaturesFor(predicate, self, creatures, { underFearEffect });
    const found = pickNearest(hits);
    if (!found) return null;
    hit ??= found;
    if (entry.healPerMatch) count ??= hits.length; // #2033: each qualifying creature counts once
  }
  return count === undefined ? { entry, hit } : { entry, hit, count };
}

/**
 * #1684: the victims `combatant` can use the reviewed drain ability `item` on right now, most wounded first:
 * `[{ entry, target, grabbed, dc }]` (empty when the item has no table entry, its frequency is spent or nothing
 * qualifies). An opponent within the user's footprint-aware melee reach that the entry's targetRule accepts:
 * `helpless` (Grabbed, Paralyzed, Restrained or Unconscious), `bleeding` (a persistent bleed) or `lastFangsStrike`
 * (the target of this turn's last action, a fangs Strike that hit). A willing creature counts only when the GM marked it
 * willing (#3244, `isWilling`); an ally is never an opponent, so never drained. The user's HP does not gate (temporary HP is useful at full HP). Re-resolved live by the executor.
 */
export async function drainCandidates(combat, combatant, item) {
  const entry = drainEntryFor(item, await loadDrainTable());
  if (!entry) return [];
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0) return [];
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const reachFeet = npcMeleeReachFeet(combatant.actor);
  let pool = combatantOpponents(combat, combatant).filter((c) => c.actor && !c.isDefeated);
  if (entry.targetRule === "lastFangsStrike") {
    const last = getAgentTurnState(combat, combatant.id).lastAction;
    if (!lastActionSatisfies(last, [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: "fangs" }])) return [];
    pool = pool.filter((c) => c.id === last.strike.targetId);
  } else if (entry.targetRule === "bleeding") {
    pool = pool.filter((c) => troopConditions(c.actor).some((k) => k.slug === "persistent-damage" && k.system?.persistent?.damageType === "bleed"));
  } else {
    pool = pool.filter((c) => isHelplessTarget(c.actor, actorHasCondition)); // #2944
  }
  const found = [];
  for (const target of pool) {
    if (nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) > reachFeet) continue; // #4441
    const grabbed = actorHasCondition(target.actor, "grabbed");
    const dc = target.actor.saves?.fortitude?.dc?.value;
    if (drainCheckNeeded(entry, grabbed) && !Number.isFinite(dc)) continue; // nothing to roll against
    const hp = target.actor.system?.attributes?.hp;
    found.push({ entry, target, grabbed, dc: Number.isFinite(dc) ? dc : null, fraction: hp?.max > 0 ? hp.value / hp.max : 1 });
  }
  return found
    .sort((a, b) => a.fraction - b.fraction || String(a.target.id).localeCompare(String(b.target.id)))
    .map(({ fraction, ...rest }) => rest);
}

/**
 * #2023: the creatures `combatant` can use the reviewed grabbed-creature save ability `item` (Take Root, Crush Chitin,
 * Suck Innards) on right now: `[{ entry, target, dc }]` (empty when the item has no table entry, its frequency is spent
 * or nothing qualifies). Opponents within the user's footprint-aware melee reach; "held by this user" reads the live
 * grab record through `currentGrabTargets` (record plus a still-present Grabbed or Restrained condition), so an
 * unreadable holder is never offered. A willing or allied creature is never an opponent, so never targeted (as in
 * #1684). Re-resolved live by the executor.
 */
export async function grabSaveCandidates(combat, combatant, item) {
  const entry = grabSaveEntryFor(item, await loadGrabSaveTable());
  if (!entry) return [];
  // Once per round is the recharge flag below (the use count is never restored for a per-round item, as in gatedSelfCandidate).
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0 && item.system?.frequency?.per !== "round") return [];
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const reachFeet = npcMeleeReachFeet(combatant.actor);
  // #3377: Warding Shift's targets are the user's allies (a card ability: entry.cardKind), every other grab-save ability's are its opponents
  const pool = (entry.cardKind === "wardingShift" ? combatantAllies(combat, combatant) : combatantOpponents(combat, combatant)).filter((c) => c.actor && !c.isDefeated);
  return grabSaveTargets({
    combatant, entry, pool,
    deps: {
      heldIds: (user) => currentGrabTargets(combat, user).map((g) => g.target.id),
      heldLimbs: (user) => currentGrabTargets(combat, user).map((g) => ({ id: g.target.id, limb: g.record?.limb ?? null })), // #2730: Gnaw needs the jaws grab
      attachedHostId: (user) => attachedHostOf(combat, user.id)?.id ?? null, // #2738: the creature this one is attached to
      hasCondition: actorHasCondition,
      inReach: (user, target) => nearestSquares(user, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= reachFeet, // #4441
      adjacent: (user, target) => nearestSquares(user, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= 5, // #2369: the Fulthrethu's "adjacent" // #4441
      withinFeet: (user, target, feet) => nearestSquares(user, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= feet, // #3600: Blood Siphon's 20 feet // #4441
      lineOfSight: (user, target) => hasLineOfSight(combat, user.token, target.token), // #3600
      isLiving: isLivingActor, // #2367
      targetHasTrait, // #2795: Taste Blood's "living humanoid"
      isImmune: (_user, target) => (globalThis.game?.time?.worldTime ?? 0) < getNpcAbilityImmunityUntil(combat, item.id, target.id), // #2795: its 1-day immunity (#1817)
      alreadyDrained: alreadyDrainedBy, // #2367
      // #2368: the previous action, read fresh from the turn state at the moment of the check (never held across an await).
      lastStrikeTarget: (user, e) => lastStrikeTargetId(getAgentTurnState(combat, user.id).lastAction, e.lastStrike.limb, { damaged: e.lastStrike.damaged === true }), // #2795: "a Strike that damaged the target"
      hasBlood, // #2368: "a target with blood" = not immune to bleed
      effectTraits: effectTraitsToCheck(item), // #3122: There, There's emotion and mental traits, for the held creature's immunity
      hasBlindEffect: hasSmotheringBlind, // #2371: Smothering Grasp is not offered again on a creature it already blinded
      copyableCount: reflectionCopyableCount, // #2372: Mortal Reflection lists a target carrying a copyable effect first
      ...(entry.cardKind === "wardingShift" ? { forcedCell: forcedMoveDepsFor(combat, combatant).forcedCell } : {}), // #3671: no legal square, no offer
    },
  }).map((target) => ({ entry, target, dc: entry.dc ?? null }));
}

/** Terrain kinds a walker cannot stand on (terrain.mjs): Warding Shift never moves an ally into them. */
const BARRED_TERRAIN = ["chasm", "forbidden", "water"];

/**
 * #3671: the reads and the write Warding Shift's forced move needs, bound to this combat and its user: `forcedCell(user, ally)` (forced-move-single.mjs's
 * `chooseForcedCell` over the scene's real walls, footprints, hazard Regions and terrain), `shouldStep(user, vacated, ally)` (`stepInto`; never for a creature
 * larger than one square: a NAMED LIMIT) and `moveCreatureTo(token, cell)` (the scripted placement). Foes are the user's opponents still standing;
 * "reaching" is the foe's melee reach to any square the creature would occupy. Walls are checked anchor to anchor.
 */
export function forcedMoveDepsFor(combat, user) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const wallBlocked = sceneWallBlockedEdges(combat);
  const bounds = sceneBounds(combat, gridSize);
  const standing = (list) => list.filter((c) => c.actor && !c.isDefeated);
  const footAt = (cell, creature) => { const f = footprint(creature.token, gridSize); return { gx: cell.gx, gy: cell.gy, gw: f.gw, gh: f.gh }; };
  const stubAt = (cell, creature) => { const f = footAt(cell, creature); return { x: f.gx * gridSize, y: f.gy * gridSize, width: f.gw, height: f.gh }; };
  const inScene = (f) => (bounds ? f.gx >= bounds.gx0 && f.gy >= bounds.gy0 && f.gx + f.gw - 1 <= bounds.gx1 && f.gy + f.gh - 1 <= bounds.gy1 : f.gx >= 0 && f.gy >= 0);
  const kindsAt = (cell, creature) => {
    const f = footAt(cell, creature);
    const out = new Set();
    for (const c of footprintCells({ x: f.gx * gridSize, y: f.gy * gridSize, width: f.gw, height: f.gh }, gridSize)) {
      for (const k of terrainAt(combat.scene, { x: c.gx * gridSize + gridSize / 2, y: c.gy * gridSize + gridSize / 2, elevation: creature.token?.elevation ?? 0 })?.kinds ?? []) out.add(k);
    }
    return out;
  };
  const exposure = (cell, creature, foes) => foes.filter((foe) => pf2eDistanceFeet(stubAt(cell, creature), foe.token, gridSize, gridDistanceFt) <= npcMeleeReachFeet(foe.actor)).length;
  const isHazard = (cell, creature) => hazardousRegionAt(combat, cell, creature) || untriggeredTrapNamesAt(combat, cell, creature).length > 0;
  const deps = {
    gridSize,
    isFree: (cell, creature) => {
      const f = footAt(cell, creature);
      if (!inScene(f)) return false;
      const own = footprint(creature.token, gridSize);
      const others = otherCombatantFootprints(combat, user, gridSize);
      const at = others.findIndex((o) => o.gx === own.gx && o.gy === own.gy && o.gw === own.gw && o.gh === own.gh);
      if (at >= 0) others.splice(at, 1); // the ally's own square is not an obstacle to itself
      return ![...others, footprint(user.token, gridSize)].some((o) => overlaps(o, f));
    },
    wallBetween: (a, b) => wallBlocked(a, b) === true,
    isHazard,
    isLava: (cell, creature) => kindsAt(cell, creature).has("lava"),
    isBarred: (cell, creature) => BARRED_TERRAIN.some((k) => kindsAt(cell, creature).has(k)),
    foesReaching: exposure,
    nearestAllyDistance: (cell, creature, allies) => allies.reduce((best, a) => Math.min(best, pf2eDistanceFeet(stubAt(cell, creature), a.token, gridSize, gridDistanceFt)), Infinity),
  };
  return {
    forcedCell: (actor, ally) => chooseForcedCell({ ally, user: actor, foes: standing(combatantOpponents(combat, actor)), allies: standing(combatantAllies(combat, actor)).filter((c) => c.id !== ally.id), deps }),
    shouldStep: (actor, vacated, ally) => {
      const a = footprint(ally.token, gridSize);
      const u = footprint(actor.token, gridSize);
      if (a.gw !== 1 || a.gh !== 1 || u.gw !== 1 || u.gh !== 1) return false; // NAMED LIMIT: the Step is taken only when both creatures are one square
      return stepInto(actor, vacated, { foes: standing(combatantOpponents(combat, actor)), userCell: tokenCell(actor.token, gridSize), isHazard, foesReaching: exposure }).step;
    },
    moveCreatureTo: (token, cell) => moveCreatureTo(token, cell, gridSize),
    reads: deps, // #3743: the square reads themselves (free, wall, hazard, lava, barred), for Infested Shadow's stand-in square
  };
}

/**
 * #1744: the reviewed gated self ability `item` as `{ entry }` when `combatant` can use it right now, else null: the
 * item has a table entry whose gate kind is wired, its frequency is not spent (a once-per-round frequency is the
 * one-round recharge instead: the use count is never restored) and it is recharged, and the gate holds against the
 * actor's live facts. Re-resolved by the executor.
 */
export async function gatedSelfCandidate(combat, combatant, item) {
  const entry = gatedEntryFor(item, await loadGatedTable());
  if (!entry || !entryWired(entry)) return null;
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number" && uses <= 0 && !usesFlagRecharge(item.system?.frequency)) return null; // #2266: per round and per turn
  if (!isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) return null;
  return evaluateGate(entry, await readGateFacts(combat, combatant, entry, item)).ok ? { entry } : null;
}

/**
 * #1421: runs `roll` (a swallowed creature's attack on its swallower) with the
 * swallower Off-Guard, via a flagged effect that grants the condition. Same
 * lifecycle as `withCoverBonus` (the nearest per-attack precedent): created
 * just before the roll, deleted in a `finally`; `endSwallow` also deletes it by
 * the origin flag, so nothing outlives the swallow. No-op for any other attack.
 */
export async function withSwallowOffGuard(combat, attacker, target, roll) {
  const record = swallowRecordOf(combat, attacker?.id);
  if (!record || record.swallowerId !== target?.id) return roll();
  let effect = null;
  try {
    [effect] = (await target.actor.createEmbeddedDocuments("Item", [{
      name: "Effect: Swallowed Attacker",
      type: "effect",
      img: "icons/svg/downgrade.svg",
      system: {
        slug: "effect-swallowed-attacker",
        description: { value: `<p>${target.name} is off-guard against attacks from ${attacker.name}, who is inside it.</p>` },
        duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
        rules: [{ key: "GrantItem", uuid: OFF_GUARD_CONDITION_UUID }],
      },
      flags: { [MODULE_ID]: { [SWALLOW_OFF_GUARD_FLAG]: attacker.id } },
    }])) ?? [];
  } catch (err) {
    console.warn(`${MODULE_ID} | #1421: applying Off-Guard to the swallower failed`, err);
  }
  try {
    return await roll();
  } finally {
    if (effect) await effect.delete();
  }
}

/** #1421: the Escape candidate for an AI creature that is swallowed (1 action,
 * Athletics or Acrobatics against the record's escape DC). A player character
 * gets none: the GM adjudicates their Escape. `deps.combat`. */
export function swallowEscapeCandidates(combatant, deps) {
  const record = swallowRecordOf(deps?.combat, combatant?.id);
  if (!record || !Number.isFinite(record.escapeDc)) return [];
  if (combatant?.actor?.type === "character" || combatant?.actor?.hasPlayerOwner) return [];
  return [{ type: "escapeSwallow", slug: "escape-the-swallower", name: "Escape the swallower", cost: 1, dc: record.escapeDc, summary: `Escape from inside the swallower (Athletics or Acrobatics vs DC ${record.escapeDc})` }];
}

/**
 * #1864: the vocabulary entry for a carry row's `strikeOption` (Punishing Momentum's stinger): a Strike with the
 * named limb at a creature this creature holds, from where it stands (no move), `circumstanceBonus` on the attack roll.
 * Only a held creature in reach is an option. Null with no ready Strike of that limb or no such creature.
 */
export function heldStrikeEntry(combat, combatant, base, option, targets, gridDistanceFt) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const actions = npcMoveStrikeActions(combatant.actor, [option.limb], gridDistanceFt);
  if (!actions.length) return null;
  const heldIds = new Set(currentGrabTargets(combat, combatant).map((g) => g.target.id));
  const here = tokenCell(combatant.token, gridSize);
  const strikeOptions = (targets ?? [])
    .filter((t) => heldIds.has(t.id) && !t.isDefeated && npcMoveStrikeFrom(combat, combatant, t, here, actions, gridSize))
    .map((t) => ({ posture: "approach", targetId: t.id }));
  if (!strikeOptions.length) return null;
  return {
    ...base,
    slug: `${base.slug}:stinger`,
    variant: "stinger",
    kind: "strike",
    plan: { kind: "heldStrike", heldStrike: { limb: option.limb, circumstanceBonus: option.circumstanceBonus } },
    strikeOptions,
  };
}

/** The terrain kind that stopped a route only terrain blocked: the first
 * Infinity-cost square on the terrain-free route, read back from the scene. */
export function blockingTerrainKind(combat, combatant, plain, mode) {
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const cost = buildMoverCellCost(combat, combatant, mode);
    const ctx = makeTerrainContext(combat.scene, gridSize);
    const cell = (plain.path ?? []).find((c, i) => i > 0 && cost(c) === Infinity);
    if (!cell || !ctx) return null;
    const { kinds } = ctx.at(cell, moveElevationFor(mode, combatant.token?.elevation), mode);
    return [...kinds][0] ?? null;
  } catch {
    return null;
  }
}

/** #1898: the ready Strikes of a plan.strideStrikes; named Strikes (Darting Flurry) need every one of them. */
export function strideStrikeActions(actor, spec, gridDistanceFt) {
  return requireAllNamedStrikes(spec, npcMoveStrikeActions(actor, strideStrikeLimbs(spec), gridDistanceFt, { ranged: spec.ranged === true, named: Array.isArray(spec.strikes) })); // #2317
}

/** #972: always run after the Strike (also on error): clears the deferral so
 * a stale flag never suppresses a later break, then runs the normal reveal
 * the deferral skipped. */
export async function clearPounceDeferral(combat, combatant) {
  await combat.setFlag(MODULE_ID, "stealthBreakDeferred", null);
  const sneaker = combat.combatants?.get?.(combatant.id) ?? combatant;
  await revealSneakerAfterAttack(combat, sneaker, stealthDefaults);
}

/**
 * #1864: tows `creature` along `path` (the cells the mover walked, start included) for the rest of the Stride: the
 * creature moves the same distance and direction as the mover did from `path[fromIndex]` to the end of the path, one
 * square at a time, and stops at the first square that is out of the scene, behind a wall, in a forbidden zone or
 * occupied by another creature (the mover itself never blocks: the creature rides on its shields). It is placed once,
 * with `{ teleport: true }` like every scripted placement (#141). `{ moved, stoppedShort }`; never throws (a failed
 * placement is `moved: false`).
 */
export async function towCreature(combat, creature, { mover = null, path, fromIndex, gridSize = combat?.scene?.grid?.size ?? 100 } = {}) {
  const none = { moved: false, stoppedShort: false };
  try {
    if (!creature?.token || !Array.isArray(path) || !Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= path.length - 1) return none;
    const fp = footprint(creature.token, gridSize);
    const bounds = sceneBounds(combat, gridSize);
    const wallBlocked = sceneWallBlockedEdges(combat);
    const isForbidden = forbiddenCellChecker(combat, creature.token);
    const taken = [
      ...Array.from(combat.combatants ?? [])
        .filter((c) => c?.token && !c.isDefeated && c.id !== creature.id && c.id !== mover?.id)
        .map((c) => footprint(c.token, gridSize)),
      ...livingCoverFootprints(combat, gridSize),
    ];
    let cur = { gx: fp.gx, gy: fp.gy };
    let stoppedShort = false;
    for (let k = fromIndex + 1; k < path.length; k += 1) {
      const next = { gx: cur.gx + (path[k].gx - path[k - 1].gx), gy: cur.gy + (path[k].gy - path[k - 1].gy) };
      const outside = bounds && (next.gx < bounds.gx0 || next.gy < bounds.gy0 || next.gx + fp.gw - 1 > bounds.gx1 || next.gy + fp.gh - 1 > bounds.gy1);
      let blocked = outside || cellOccupied(next, taken, { gw: fp.gw, gh: fp.gh }) || isForbidden?.(next, { gw: fp.gw, gh: fp.gh });
      for (let oy = 0; !blocked && oy < fp.gh; oy += 1) {
        for (let ox = 0; !blocked && ox < fp.gw; ox += 1) {
          if (wallBlocked({ gx: cur.gx + ox, gy: cur.gy + oy }, { gx: next.gx + ox, gy: next.gy + oy })) blocked = true;
        }
      }
      if (blocked) {
        stoppedShort = true;
        break;
      }
      cur = next;
    }
    if (cur.gx === fp.gx && cur.gy === fp.gy) return { moved: false, stoppedShort };
    await placeToken(creature.token, { x: cur.gx * gridSize, y: cur.gy * gridSize });
    return { moved: true, stoppedShort };
  } catch (err) {
    console.error(`${MODULE_ID} | #1864: towing a creature failed:`, err?.message ?? err);
    return none;
  }
}

export function npcStrikeActions(actor, limb, gridDistanceFt) {
  const ready = readyNpcStrikes(actor, gridDistanceFt);
  if (!limb) return ready.filter((a) => a.melee);
  const matched = matchMultiStrikeActionSlug(limb, ready);
  return matched ? [matched] : [];
}

/** #978: every ready Strike a (possibly plural) body-part name covers --
 * "maws" is the Acid, Flame and Shock Maw Strikes, "legs" the Leg Strike;
 * a multi-word name ("tail lash") must match the Strike's whole name. In
 * slug order, for deterministic assignment. */
export function npcStrikeActionsMany(actor, limb, gridDistanceFt) {
  const words = (text) =>
    String(text ?? "")
      .toLowerCase()
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map((w) => w.replace(/s$/, ""));
  const want = words(limb);
  if (!want.length) return [];
  return readyNpcStrikes(actor, gridDistanceFt)
    .filter((a) => {
      const slug = words(a.slug);
      const label = words(a.label);
      return want.length > 1
        ? slug.join(" ") === want.join(" ") || label.join(" ") === want.join(" ")
        : slug.includes(want[0]) || label.includes(want[0]);
    })
    .sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
}

/**
 * #1972: whether the form's original footprint (`originalFootprint`, kept on the form record when the token
 * grew) fits at the creature's current top-left square: no wall edge inside it, no other living creature or
 * living cover item overlapping it. Dismissing Cloud of Giggles needs this ("as long as it has space to take
 * its original size"). A record with no footprint (nothing was resized) has nothing to check: true.
 */
export function originalFootprintFree(combat, combatant) {
  const original = currentForm(combatant?.actor)?.originalFootprint;
  const token = combatant?.token?.document ?? combatant?.token;
  if (!original || !token) return true;
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const here = footprint(token, gridSize);
  const fit = { gx: here.gx, gy: here.gy, gw: original.gw, gh: original.gh };
  const blocked = sceneWallBlockedEdges(combat);
  for (let dx = 0; dx < fit.gw; dx += 1) {
    for (let dy = 0; dy < fit.gh; dy += 1) {
      const a = { gx: fit.gx + dx, gy: fit.gy + dy };
      if (dx + 1 < fit.gw && blocked(a, { gx: a.gx + 1, gy: a.gy })) return false;
      if (dy + 1 < fit.gh && blocked(a, { gx: a.gx, gy: a.gy + 1 })) return false;
    }
  }
  const others = Array.from(combat?.combatants ?? [])
    .filter((c) => c.id !== combatant.id && !c.isDefeated && (c.token?.document ?? c.token))
    .map((c) => footprint(c.token?.document ?? c.token, gridSize));
  return !others.some((f) => overlaps(fit, f)) && !livingCoverFootprints(combat, gridSize).some((f) => overlaps(fit, f));
}

/** #920: the frightened creature `frightened` used a hostile action against
 * the combatants `targetIds`; each of those that holds an Antagonize floor on
 * it loses that floor. Others' floors are untouched. */
export async function clearAntagonizeOnHostileAction(combat, frightened, targetIds) {
  try {
    await removeAntagonizeEntries(combat, frightened, targetIds ?? [], "it used a hostile action against them");
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize hostile-action clear failed:`, err?.message);
  }
  // #2240: the shared hostile-action point (the AI decision path and a rolled attack): Arcane Shroud's Invisibility ends.
  await endArcaneShroudEffects(frightened?.actor, { hostile: true });
}

/** #920: creates an Antagonize floor from a Demoralize check rolled through
 * the system's own action with a target (a player's roll): the message's
 * `flags.pf2e.context` then carries `options` with `action:demoralize`, the
 * `outcome` and `target.token`. The AI's own Demoralize (#909) rolls with a
 * numeric DC, so the system records no target for it (confirmed live: every
 * agent Demoralize message has `context.target === null`); that path records
 * its floor in applyBaseManeuverOutcome instead. Registered against
 * `createChatMessage` in module.mjs; never throws. */
export async function handleDemoralizeForAntagonize(message) {
  try {
    if (!isActiveGmClient()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check") return;
    if (!context.options?.includes("action:demoralize")) return;
    if (context.outcome !== "success" && context.outcome !== "criticalSuccess") return;
    const found = findCombatantForSpeaker(message.speaker); // #3154: an unlinked actor's check has no speaker.token
    if (!found) return;
    const targetTokenId = tokenIdFromUuid(context.target?.token);
    const target = combatantForTokenId(found.combat, targetTokenId); // #3495
    if (!target) return;
    if (await recordAntagonizeFloor(found.combatant, target)) {
      await whisperAntagonize(
        `${target.name}'s Frightened can't fall below 1 while ${found.combatant.name} holds it.`,
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize Demoralize handler failed:`, err?.message);
  }
}

/** #920: at every turn change (module.mjs's updateCombat hook), for each
 * combatant holding Antagonize floors: drop them all once it is defeated or
 * no longer Frightened; drop one whose antagonizer is gone or defeated; and
 * sample whether it still senses each antagonizer (the #616 detection
 * matrix: hidden still counts as sensed), dropping a floor once a full round
 * has passed without sensing (antagonize.mjs evaluateAntagonizeEntry). A
 * failure for one combatant is logged and leaves its floors untouched. */
export async function sweepAntagonizeFloors(combat) {
  if (!isActiveGmClient()) return;
  const matrix = combat?.getFlag?.(MODULE_ID, "detection") ?? null;
  const round = combat?.round ?? 0;
  const turn = combat?.turn ?? 0;
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const map = readAntagonizeMap(combatant.actor);
    const ids = Object.keys(map);
    if (!ids.length) continue;
    try {
      if (combatant.isDefeated) {
        await removeAntagonizeEntries(combat, combatant, ids, "it is defeated");
        continue;
      }
      if (!troopHasCondition(combatant.actor, "frightened", { rethrow: true })) { // #3480: an unreadable creature keeps its floors (the catch below logs), it does not read as "not Frightened"
        await removeAntagonizeEntries(combat, combatant, ids, "it is no longer Frightened");
        continue;
      }
      const gone = [];
      const lostSense = [];
      for (const id of ids) {
        const antagonizer = combatantById(combat, id);
        if (!antagonizer || antagonizer.isDefeated) {
          gone.push(id);
          continue;
        }
        const state = matrix ? stateFor(matrix, antagonizer.id, combatant.id) : undefined;
        const { entry, expired } = evaluateAntagonizeEntry(map[id], {
          sensed: sensesAntagonizer(state),
          round,
          turn,
        });
        if (expired) {
          lostSense.push(id);
        } else if (JSON.stringify(entry.unsensedSince ?? null) !== JSON.stringify(map[id].unsensedSince ?? null)) {
          await combatant.actor.setFlag(MODULE_ID, `antagonize.${id}.unsensedSince`, entry.unsensedSince);
        }
      }
      if (gone.length) await removeAntagonizeEntries(combat, combatant, gone, "the antagonizer is defeated or gone");
      if (lostSense.length) {
        await removeAntagonizeEntries(combat, combatant, lostSense, "it could not observe or sense them for a round");
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #920: Antagonize sense sweep failed for ${combatant.name}:`, err?.message);
    }
  }
}

/** #1743: the free-action early-end candidates (type `endTimedSelfState`, cost 0) for the timed self-states
 * `combatant` has running whose entry allows one; `[]` otherwise. */
export function timedSelfStateCandidates(_combat, combatant) {
  const out = [];
  for (const effect of timedEffectsOf(combatant?.actor)) {
    const entry = timedEntryByKey(timedStateOf(effect).entryKey);
    // #1747: Crimson Shroud's Interact (a 1-action candidate, once per shroud).
    if (entry?.interact && !timedStateOf(effect).settled && !timedSwirlOf(combatant.actor, effect.id)) {
      const shroud = timedItemFor(combatant.actor, entry);
      if (shroud) {
        out.push({
          type: "swirlTimedSelfState",
          id: `swirlTimedSelfState:${effect.id}`,
          slug: `swirl-${actionItemSlug(shroud)}`,
          name: `Swirl ${shroud.name}`,
          cost: 1,
          traits: ["manipulate"],
          itemId: shroud.id,
          entryKey: entry.key,
          effectId: effect.id,
          summary: `Interact with the shroud: +${entry.interact.acBonus} circumstance bonus to AC until the start of its next turn`,
        });
      }
    }
    const item = entry?.earlyEnd ? timedItemFor(combatant.actor, entry) : null;
    if (!item || timedStateOf(effect).settled) continue;
    const slug = actionItemSlug(item);
    out.push({
      type: "endTimedSelfState",
      id: `endTimedSelfState:${effect.id}`,
      slug: `end-${slug}`,
      name: `End ${item.name}`,
      cost: entry.earlyEnd.cost,
      traits: [],
      itemId: item.id,
      entryKey: entry.key,
      effectId: effect.id,
      summary: `ends ${item.name} early (free action); it can't be used again until its recharge ends`,
    });
  }
  return out;
}

/** #1747: Crimson Shroud's Interact: a 1-action swirl of the running shroud for its AC bonus until the creature's next
 * turn, once per shroud. Refused when the shroud is gone, has no swirl, or was already swirled. */
export async function swirlTimedSelfState(combat, combatant, { effectId = null } = {}) {
  const actor = combatant?.actor;
  const effect = timedEffectsOf(actor).find((e) => e.id === effectId && !timedStateOf(e).settled);
  const entry = effect ? timedEntryByKey(timedStateOf(effect).entryKey) : null;
  const item = entry?.interact ? timedItemFor(actor, entry) : null;
  if (!item || timedSwirlOf(actor, effect.id)) return { performed: false };
  const source = agentSelfEffectSource(combatant, item, { toObject: () => buildCrimsonShroudSwirlEffect(entry.interact.acBonus) });
  source.flags = { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], timedSwirl: effect.id } };
  try {
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error(`${MODULE_ID} | #1747: swirling ${item.name} failed:`, err?.message ?? err);
    return { performed: false };
  }
  return { performed: true, attacks: 0, text: `swirls ${item.name} (+${entry.interact.acBonus} circumstance bonus to AC until its next turn)`, tone: "success" };
}

/** #1747: a creature that drops while its Crimson Shroud is up vanishes, leaving its gear: the token is flagged
 * `vanished` (corpse readers skip it, #1938) and the GM is told once. True when it flagged the token. */
export async function vanishOnDefeat(combatant) {
  const actor = combatant?.actor;
  const shroud = timedEffectsOf(actor).find((e) => !timedStateOf(e).settled && timedEntryByKey(timedStateOf(e).entryKey)?.onDeath === "vanish");
  const token = combatant?.token;
  if (!shroud || !token || token.getFlag?.(MODULE_ID, "vanished")) return false;
  try {
    await token.setFlag(MODULE_ID, "vanished", true);
    await ChatMessage.create({
      content: `<p>${foundry.utils.escapeHTML?.(actor.name) ?? actor.name} died while its ${shroud.name.replace(/^Effect: /, "")} was active: its body vanishes, leaving only its gear. Its gear stays as a loot pile; the token is removed once the gear is taken.</p>`,
      whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1747: flagging ${actor?.name} vanished failed:`, err?.message ?? err);
    return false;
  }
}

/** #1743: ends a running timed self-state on `combatant` (the one with `effectId`, else the first). */
export async function endTimedSelfState(combat, combatant, { reason = "earlyEnd", effectId = null } = {}) {
  const effect = timedEffectsOf(combatant?.actor).find((e) => !timedStateOf(e).settled && (!effectId || e.id === effectId));
  if (!effect) return { performed: false };
  const entry = timedEntryByKey(timedStateOf(effect).entryKey);
  const item = entry ? timedItemFor(combatant.actor, entry) : null;
  if (!(await settleTimedSelfState(effect, { reason, combat }))) return { performed: false };
  return { performed: true, attacks: 0, text: `ends ${item?.name ?? effect.name}`, tone: "success" };
}

/** #1743: the deleteItem hook body: a timed effect that is gone (expired, removed by hand) settles. Active GM only. */
export async function handleTimedSelfStateEffectDeleted(item) {
  try {
    if (item?.type !== "effect") return traceTimedHook("not-an-effect", item?.type ?? "");
    if (!timedStateOf(item)) return traceTimedHook("no-timed-state");
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? false)) return traceTimedHook("not-active-gm", item?.id ?? "");
    // A dungeon cleanup deletes the whole actor: its effects go with it, and there is nothing left to settle.
    const parent = item.parent;
    if (actorGoneAfterDelete(parent)) return traceTimedHook("actor-gone", parent?.id ?? ""); // #3696: token-aware (an unlinked actor's id is not a key of its collection)
    await settleTimedSelfState(item, { reason: "expired" });
  } catch (err) {
    console.error(`${MODULE_ID} | #1743: settling a deleted timed self-state failed:`, err?.message ?? err);
  }
}

/** #1743: a dropped or defeated creature stops holding its breath: Death Gasp ends (no early-end rules, no recharge). */
export async function endTimedSelfStatesOnDefeat(actor) {
  for (const effect of timedEffectsOf(actor)) {
    const entry = timedEntryByKey(timedStateOf(effect).entryKey);
    // #1747: an escalating state ends when the creature cannot act.
    if (entry?.name !== "Death Gasp" && !entry?.escalates) continue;
    await settleTimedSelfState(effect, { reason: "defeated" });
  }
}

/** #1743: at combat end the round-counted states (Ectoplasmic Form, Death Gasp) end with the fight, flags
 * cleared and no recharge; a world-time state (Shed Armor) keeps running. */
export async function endTimedSelfStatesAtCombatEnd(combat) {
  for (const combatant of combat?.combatants ?? []) {
    for (const effect of timedEffectsOf(combatant?.actor)) {
      // #1747: a state that ends with a move action, the encounter or its escalation ends with the fight too.
      const entry = timedEntryByKey(timedStateOf(effect).entryKey);
      if (timedStateOf(effect).endsAtRound === undefined && !(entry?.endsOn === "moveAction" || entry?.endsOn === "encounter" || entry?.escalates)) continue;
      await settleTimedSelfState(effect, { reason: "combatEnd", combat });
    }
  }
}

/** #1743: safety net on each turn change: a round-counted state still on its actor a full round past its end
 * (PF2e's own expiry did not remove it) settles as expired. */
export async function sweepExpiredTimedSelfStates(combat) {
  if (!(globalThis.game?.users?.activeGM?.isSelf ?? false)) return;
  for (const combatant of combat?.combatants ?? []) {
    for (const effect of timedEffectsOf(combatant?.actor)) {
      const rec = timedStateOf(effect);
      const end = rec.endsAtRound;
      if (Number.isFinite(end) && combat.round > end) {
        await settleTimedSelfState(effect, { reason: "swept", combat });
      } else if (!rec.settled && timedEntryByKey(rec.entryKey)?.escalates && (cannotActNow(combatant.actor) || escalationSkipped(combat, combatant, rec))) {
        // #1747: Monologue ends when the creature cannot act, or its turn passes without taking it again.
        await settleTimedSelfState(effect, { reason: "escalationEnded", combat });
      }
    }
  }
}

/** #1747: a move action by `combatant` ends its states that last "until it next takes a move action" (Harden Chitin).
 * A Strike, a spell, a reaction or a forced move is not one. True when a state ended. */
export async function endMoveActionStates(combat, combatant, candidate) {
  if (!isMoveActionCandidate(candidate)) return false;
  let ended = false;
  for (const effect of timedEffectsOf(combatant?.actor)) {
    const rec = timedStateOf(effect);
    if (rec.settled || timedEntryByKey(rec.entryKey)?.endsOn !== "moveAction") continue;
    if (await settleTimedSelfState(effect, { reason: "moveAction", combat })) ended = true;
  }
  return ended;
}

/** #1056: an allyHeal npcSelf (Dero Medicine). The target is re-resolved from
 * the live board (stale/immune/out of reach -> nothing spent); the heal rolls
 * and applies first, then the linked rider effect is created on the target
 * (origin = the acting NPC; its own 1-hour duration keeps it past combat-end
 * cleanup, which only removes unlimited-duration effects) and the
 * `abilityImmunity` flag is written whether or not the effect landed. A
 * failed effect creation leaves the heal in place and returns a GM note. */
export async function applyNpcAllyHeal(combat, combatant, item, descriptor, candidate) {
  const { rider } = descriptor.params;
  const effect = await fromUuid(rider.effectUuid);
  const targets = resolveAllyHealTargets(combat, combatant, descriptor, item, effect?.slug ?? null);
  const target = targets.find((t) => t.id === candidate.targetId);
  if (!target) return { performed: false };
  const healResult = await applyNpcSelfHeal(combatant, item, descriptor, { target });
  if (!healResult.performed) return { performed: false };
  const targetName = target.name ?? target.actor?.name ?? target.id;
  let effectFailed = false;
  if (typeof effect?.toObject !== "function") {
    effectFailed = true;
  } else {
    try {
      if (!(await createCopiesOnEachSegment(target, agentSelfEffectSource(combatant, item, effect, target), { skipPresent: true })).ok) throw new Error("the creature dropped the effect"); // #3479: every segment of a troop ally
    } catch (err) {
      effectFailed = true;
      console.error(`#1056: applying ${item.name}'s effect to ${targetName} failed:`, err.message);
    }
  }
  try {
    const now = globalThis.game?.time?.worldTime ?? 0;
    const live = Object.fromEntries(
      Object.entries(target.actor.flags?.[MODULE_ID]?.abilityImmunity ?? {}).filter(([, until]) => typeof until === "number" && until > now),
    );
    await target.actor.setFlag(MODULE_ID, "abilityImmunity", { ...live, [actionItemSlug(item)]: now + rider.durationSeconds });
    // #1210: display-only mirror; mirrorImmunity never throws and never sets effectFailed.
    await mirrorImmunity({
      targetActor: target.actor,
      sourceActor: combatant.actor,
      item,
      window: secondsWindow(now + rider.durationSeconds, () => now),
    });
  } catch (err) {
    console.error(`#1056: recording ${item.name}'s immunity on ${targetName} failed:`, err.message);
    effectFailed = true;
  }
  return {
    performed: true,
    healed: healResult.healed,
    text: `heals ${targetName} for ${healResult.healed} HP`,
    target: { id: target.id, name: targetName },
    rider: { effect: effect?.name ?? null, ...rider.modifier, durationLabel: rider.durationLabel },
    tone: healResult.tone,
    ...(effectFailed ? { gmNote: `${item.name}: could not apply ${effect?.name ?? "the effect"} to ${targetName} (or record its immunity); add it manually.` } : {}),
  };
}

/** #1062: Collect Brain, step one: re-validates the corpse (still present,
 * within the window and reach, not collected from, no brain held, an empty
 * blister), records the held brain and marks the corpse consumed. No heal. */
export async function applyNpcCollectBrain(combat, combatant, item, descriptor, candidate) {
  const actor = combatant.actor;
  const slug = actionItemSlug(item);
  const corpse = eligibleBrainCorpses(combat, combatant, descriptor, slug).find((c) => c.tokenId === candidate.targetId);
  if (!corpse) return { performed: false };
  const state = readBrainState(actor);
  if (state.heldBrain || emptyBlisters(state) <= 0) return { performed: false };
  const corpseName = corpse.record.name ?? "creature";
  try {
    await writeBrainState(actor, {
      heldBrain: { fromCorpse: corpse.token?.uuid ?? String(corpse.tokenId), name: corpseName, collectedAt: globalThis.game?.time?.worldTime },
    });
  } catch (err) {
    console.error(`#1062: recording ${item.name}'s held brain failed:`, err.message);
    return { performed: false };
  }
  const { gmNote } = await recordCorpseConsumed(combat, combatant, corpse, slug, item.name, {
    failureNote: `${item.name}: could not record the corpse as consumed; a brain may be collected from it again.`,
  });
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await ChatMessage.create({ content: `${esc(combatant.name ?? actor.name ?? "A creature")} pries a brain free of ${esc(corpseName)}.` });
  } catch (err) {
    console.warn("#1062: announcing the brain collection failed:", err.message);
  }
  return { performed: true, text: "collects a brain", tone: "neutral", ...(gmNote ? { gmNote } : {}) };
}

/** #1063: Font of Death, step one -- re-validates the corpse and that no
 * infusion is live, then records the infusion on the actor and the corpse. */
export async function applyNpcInfuseCorpse(combat, combatant, item, descriptor, candidate) {
  const actor = combatant.actor;
  const now = globalThis.game?.time?.worldTime;
  if (readInfusedCorpse(actor, combat.scene, now)) return { performed: false };
  const corpse = eligibleFontCorpses(combat, combatant, descriptor, actionItemSlug(item)).find((c) => c.tokenId === candidate.targetId);
  if (!corpse) return { performed: false };
  try {
    await actor.setFlag(MODULE_ID, INFUSED_FLAG, { tokenId: corpse.tokenId, infusedAt: now, expiresAt: now + descriptor.params.releaseWindowSeconds });
  } catch (err) {
    console.error(`${MODULE_ID} | #1063: recording ${item.name}'s infusion failed:`, err?.message);
    return { performed: false };
  }
  let gmNote;
  try {
    await corpse.token.setFlag(MODULE_ID, INFUSED_BY_FLAG, actor.uuid);
  } catch (err) {
    console.error(`${MODULE_ID} | #1063: marking the infused corpse failed:`, err?.message);
    gmNote = `${item.name}: could not mark the corpse as infused.`;
  }
  const corpseName = corpse.record.name ?? "creature";
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await ChatMessage.create({ content: `${esc(combatant.name ?? actor.name ?? "A creature")} infuses the ${esc(corpseName)} corpse with void energy.` });
  } catch (err) {
    console.warn("#1063: announcing the infusion failed:", err?.message);
  }
  return { performed: true, text: `infuses ${corpseName} with void energy`, tone: "neutral", ...(gmNote ? { gmNote } : {}) };
}

/**
 * #1744: applies a reviewed gated self entry (npc-gated-self-apply.mjs orders the steps; this builds its deps). The
 * effect carries its own `gatedSelfEffect` flag and is NOT tagged `agentSelfEffect`, so the combat-end sweep leaves
 * it to its own 1 minute duration (#1249). Consumption goes through the actor's own embedded-document updates.
 */
export async function applyNpcGatedSelf(combat, combatant, item, { entry }) {
  const actor = combatant.actor;
  const deps = {
    readFacts: () => readGateFacts(combat, combatant, entry, item),
    prepareEffect: async (uuid) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return null;
        const source = agentSelfEffectSource(combatant, item, effect, combatant);
        delete source.flags[MODULE_ID].agentSelfEffect;
        source.flags[MODULE_ID][GATED_SELF_FLAG] = entry.abilitySlug;
        return source;
      } catch (err) {
        console.error(`${MODULE_ID} | #1744: resolving ${item.name}'s effect failed:`, err?.message);
        return null;
      }
    },
    consume: async () => {
      const plan = consumptionPlan(entry, Array.from(actor.items?.contents ?? actor.items ?? []));
      if (!plan) return false;
      try {
        const updates = plan.filter((op) => !op.delete).map((op) => ({ _id: op.id, "system.quantity": op.quantity }));
        const deletes = plan.filter((op) => op.delete).map((op) => op.id);
        if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
        if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
        return true;
      } catch (err) {
        console.error(`${MODULE_ID} | #1744: consuming for ${item.name} failed:`, err?.message);
        return false;
      }
    },
    removeStale: async () => {
      const stale = (actor.itemTypes?.effect ?? []).filter((e) => e.flags?.[MODULE_ID]?.[GATED_SELF_FLAG] === entry.abilitySlug).map((e) => e.id);
      if (stale.length) await deleteOnEachSegment(combatant, stale); // #3445
    },
    createEffect: async (source, { badgeTotal } = {}) => {
      try {
        // Wallow: the dice were rolled here, so the effect's formula badge (read by its TempHP rule) holds the total.
        if (badgeTotal !== undefined) source.system.badge = { ...(source.system.badge ?? { type: "formula", evaluate: true, reevaluate: null }), value: String(badgeTotal) };
        return await createOnEachSegment(combatant, (a, token) => (a === actor ? source : structuredClone(source)), { refresh: false }); // #3445: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MODULE_ID} | #1744: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    countStacks: () => liveStacks(actor.itemTypes?.effect, entry), // #2266: the card names the stack reached
    endOtherStance: async () => { // #2272: "entering a stance ends any stance you're already in" (the module's own stance rule)
      const other = await findActiveStanceEffectId(actor);
      if (other) await deleteOnEachSegment(combatant, [other]); // #3445
      return true;
    },
    rollTotal: async (formula) => {
      const roll = await new Roll(formula).evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: ${formula} temporary Hit Points` });
      return roll.total;
    },
    grantTempHp: (amount) => writeLargerTempHp(actor, amount),
    recoverPersistent: (spec) => recoverFromPersistent(combatant, item, spec),
    recordImmunity: async (seconds) => {
      const now = globalThis.game?.time?.worldTime ?? 0;
      const live = Object.fromEntries(Object.entries(actor.flags?.[MODULE_ID]?.abilityImmunity ?? {}).filter(([, until]) => typeof until === "number" && until > now));
      await actor.setFlag(MODULE_ID, "abilityImmunity", { ...live, [actionItemSlug(item)]: now + seconds });
    },
  };
  return applyGatedSelf({ item, entry }, deps);
}

/** The effects the combat-end sweep removes from `actor`. */
const sweptAtCombatEnd = (actor) => (actor.itemTypes?.effect ?? []).filter(
  (e) =>
    endsWithCombatOnly(e) || // #2905: an untagged module effect flagged endsWithCombat
    (e.flags?.[MODULE_ID]?.agentSelfEffect === true &&
    // #1096: an unlimited curse (Curse of Darkness) outlives the fight.
    !isUnlimitedCurse(e) &&
    (e.system?.duration?.unit === "unlimited" ||
      !!e.flags?.[MODULE_ID]?.markTargetTokenUuid ||
      // #991: Come and Get Me ends with the rage, so with the encounter.
      e.flags?.[MODULE_ID]?.endsWithCombat === true ||
      // #1118: a creature removed from play returns when the encounter ends.
      !!e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG])),
);

/** #3445: a troop's other segment actors carry their own copies of an effect the module created on every segment: the same sweep, minus the own actor's removed-from-play and record extras. */
async function sweepOtherSegments(combatant) {
  const [, ...rest] = troopSegmentActors(combatant);
  for (const { actor } of rest) {
    try {
      const ids = sweptAtCombatEnd(actor).map((e) => e.id);
      if (ids.length) {
        markModuleDeletion(ids);
        await actor.deleteEmbeddedDocuments("Item", ids);
      }
    } catch (err) {
      console.warn(`#3445: sweeping a troop segment's effects failed:`, err?.message ?? err);
    }
  }
}

export async function cleanupAgentSelfEffectsPass(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant?.actor;
    if (!actor) continue;
    await sweepOtherSegments(combatant);
    const toRemove = sweptAtCombatEnd(actor);
    if (!toRemove.length) continue;
    // #2765: a record that ends with the encounter (Luring Cry) took the conditions it granted with it (they carry no timer of their own)
    const grantedByRecord = toRemove.flatMap((e) => (e.flags?.[MODULE_ID]?.ongoing?.endsWithCombat === true ? e.flags[MODULE_ID].ongoing.grantedItemIds ?? [] : [])).filter((id) => !actor.items?.get || actor.items.get(id));
    markModuleDeletion(toRemove.map((e) => e.id)); // #1095: not an air-effect expiry
    // #1118: show the tokens again first (the delete hook is idempotent with this).
    await restoreFromPlay(actor, removedFromPlayDeps, { markers: toRemove.map((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG]).filter(Boolean) });
    try {
      await deleteOnEachSegment(combatant, [...toRemove.map((e) => e.id), ...grantedByRecord]); // #3479: a record's granted pack effect has copies on the other troop segments too
    } catch (err) {
      console.error(`#914: failed to clean up agent self-effects on ${actor.name}:`, err.message);
      try {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
        await whisperGmContent(
          `<p><strong>${esc(actor.name)}:</strong> could not remove ${toRemove.map((e) => esc(e.name)).join(", ")} after combat -- remove manually.</p>`,
        );
      } catch {
        // Reporting is best-effort; cleanup never blocks combat resolution.
      }
    }
  }
}

/** #1118: hook target for `deleteItem`: a removeFromPlay marker effect that
 * expired, was removed by hand, or was cleaned up at combat end shows its
 * creature's token again (restoreFromPlay is idempotent). Active GM only;
 * never throws into the hook. */
export async function handleRemovedFromPlayMarkerDeleted(item) {
  const flag = item?.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG];
  if (!flag || !isActiveGmClient()) return;
  try {
    await restoreFromPlay(null, removedFromPlayDeps, { markers: [flag] });
  } catch (err) {
    console.error(`${MODULE_ID} | #1118: restoring ${item?.name ?? "a creature"} after its removal from play failed:`, err?.message);
  }
}

/** Drops combatant `targetId` from a sustained use (its conditions end too). */
export async function endSustainedOnTarget(combat, sourceActor, slug, entry, targetId) {
  await endSustainedConditions(combat, entry.sourceCombatantId, slug, targetId);
  const targets = (entry.targets ?? []).filter((t) => t.id !== targetId);
  await recordSustaining(sourceActor, slug, targets.length ? { ...entry, targets } : null);
}

/** The AI's Sustain / Dismiss candidates for `combatant`, placed before
 * "end turn" in `list` (the same slot #1096's curse candidates use). */
export function withSustainCandidates(list, combat, combatant, actionsRemaining, rawOpponents, rawAllies) {
  try {
    const opponentIds = new Set(rawOpponents.map((o) => o.id));
    const ctx = {
      actionsRemaining,
      isAffectedEnemy: (t) => opponentIds.has(t.id),
      isHostileAlive: (t) => opponentIds.has(t.id),
      alliesAvailable: (entry) => sustainAlliesInView(combat, combatant, entry).filter((c) => !c.trusted).length,
      combatId: combat?.id, hasOwnEffect: (entry) => ownEffectPresent(combatant.actor, entry), // #2490
    };
    const extra = [...buildSustainCandidates(combatant.actor, ctx), ...buildDismissCandidates(combatant.actor, ctx), ...spellSustainCandidates(combat, combatant, actionsRemaining, rawOpponents)]; // #2346
    if (!extra.length) return list;
    const end = list.findIndex((c) => c.type === "endTurn");
    return end < 0 ? [...list, ...extra] : [...list.slice(0, end), ...extra, ...list.slice(end)];
  } catch (err) {
    console.error(`${MODULE_ID} | #1102: building Sustain candidates failed:`, err?.message);
    return list;
  }
}

/** #1102: module.mjs's updateCombat hook -- lapses sustained effects whose
 * source did not Sustain by its turn end, ends turn-limited effects at once
 * when the source is dead/unconscious/gone, and prunes Mark Target records
 * whose marks are gone. GM only. Never throws. */
export async function sweepSustainedEffects(combat) {
  if (!isActiveGmClient()) return;
  const now = { round: combat.round ?? 0, turn: combat.turn ?? 0 };
  for (const source of Array.from(combat?.combatants ?? [])) {
    try {
      for (const [slug, entry] of Object.entries(readSustaining(source.actor))) {
        if (!entry || entry.combatId !== combat.id) continue;
        const reason = lapseReason(entry, { sourceAlive: sustainedAlive(source), now });
        if (reason === "sourceLost") {
          await endSustainedConditions(combat, source.id, slug);
          await recordSustaining(source.actor, slug, null);
        } else if (reason === "expired") {
          await recordSustaining(source.actor, slug, null);
        } else if (!entry.until) {
          const keep = (entry.targets ?? []).filter((t) => {
            const c = combatantById(combat, t.id);
            if (!c || c.isDefeated) return false;
            return !(t.effectId && c.actor?.items?.get && !c.actor.items.get(t.effectId));
          });
          if (keep.length !== (entry.targets ?? []).length) await recordSustaining(source.actor, slug, keep.length ? { ...entry, targets: keep } : null);
        }
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1102: sustained-effect sweep failed:`, err?.message);
    }
  }
}
