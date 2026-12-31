/**
 * #2388: the second leaf layer of scripts/dungeon-combat.mjs (what depended only on combat-primitives.mjs: nothing here refers to anything left in the
 * core). Moved verbatim, in source order; every export is re-exported by dungeon-combat.mjs, which also imports what it still uses.
 * This module never imports dungeon-combat.mjs. The module-level `let` bindings stay in the core: their writers are above layer 0.
 */
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { entryActorOf } from "./troop-area-fanout.mjs"; // #4431
import { actorIsDeafened, createCopiesOnEachSegment, deleteOnEachSegmentOf, troopConditions, troopHasCondition, troopSegmentActors, troopTokens } from "./troop-segments.mjs"; // #3445, #3479
import { applyRiderConditions } from "./npc-coupled-conditions.mjs"; // #2390
import { sideActorUuids } from "./dispelling-spellstrike.mjs"; // #2226
import { tokenInArea, AREA_INCLUSION_TEST } from "./area-inclusion.mjs"; // #4256: any square of a creature's space
import { withBondedGuardians, placementEntry } from "./guardian-defenses.mjs"; // #2360
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { isHazardCombatant } from "./hazard-turn.mjs"; // #2664
import { areHostile, forcesWriteValue, isAlliedForceCombatant, readForces } from "./force-hostility.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #2965
import { getRunState, ensureAiHistoryId } from "./dungeon-runner.mjs";
import { archiveAiLogToJournals } from "./ai-history-journals.mjs";
import { encounterLabel, runDisplayName } from "./ai-history-pages.mjs";
import { logCombatantLabel } from "./ui/ai-action-log-view.mjs";
import { parseAreaSpellTierOverrides, parseSpellEffectUuid, AGENT_MELEE_REACH_SQUARES, DEMORALIZE_RANGE_SQUARES, MANEUVER_DEFS } from "./agent-candidates.mjs";
import { raiseDyingCapped } from "./npc-regeneration.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { parseSaveAbility, describeNpcPenalty } from "./npc-ability-parse.mjs";
import { hasUndyingMythItem, loadUndyingMythTable, undyingMythOffer } from "./undying-myth.mjs";
import { loadTriggerTable, neverFallOffer, getTriggerTable } from "./npc-trigger-abilities.mjs";
import { mistEscapeOffer } from "./mist-escape.mjs";
import { hasOffGuard } from "./npc-own-event.mjs";
import { hostSpaceOrigin } from "./npc-fungal-possession.mjs";
import { withWornMeleeFallback } from "./npc-own-state.mjs";
import { getRiderTable, matchRiderEntry } from "./npc-spell-weapon-riders.mjs";
import { getCarryTable, carryAllowance, carryForbidsFly } from "./npc-carry.mjs";
import { immuneToCriticalHits, doubleOnCrit, releaseExpiredGrab } from "./npc-move-trailing.mjs";
import { makeTerrainContext } from "./terrain.mjs";
import { visibilityBetween } from "./light-adapter.mjs";
import { bleedLockedRecovery } from "./bleed-lock.mjs";
import { flatCheckDcFor } from "./light-model.mjs";
import { unevenZoneFor, walkStepsBalanced } from "./terrain-balance.mjs";
import { forbiddenZoneCheck } from "./terrain-modes.mjs";
import { parseStrikePlusAbility } from "./npc-strike-shapes.mjs";
import { removeHealedWounds, parseDamageCard, woundFollowUp, precisionFormula, cardHasWoundDie, isRendCard } from "./surgical-wound.mjs";
import { chooseDispelTarget, effectCounteractDc } from "./npc-dispel.mjs";
import { findInnateSpell } from "./npc-innate-cast.mjs";
import { parseSelfAbility } from "./npc-self-parse.mjs";
import { restrictedQuickenedSource } from "./hear-and-understand.mjs";
import { readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied } from "./npc-brain-collect.mjs";
import { soulConfirmResolvedContent } from "./soul-confirm.mjs";
import { loadCorpseTable } from "./npc-corpse-table.mjs";
import { timedEntryFor, buildDrawbackEffect, reduceConditionValue, CANNOT_ACT_CONDITIONS } from "./npc-timed-self-state.mjs";
import { loadInhabitTable, inhabitEntryFor, performInhabit, performAbandon } from "./inhabit-body.mjs";
import { corpsesNear, isConsumedBy } from "./corpses.mjs";
import { endCharmOnHostileAction, counteractSpellMarkers } from "./npc-spell-outcome.mjs";
import { handleBreathMessage, registerAirActions, markModuleDeletion, restoreAir } from "./breath-hooks.mjs";
import { isCounteractMessage, classifyCounteractMessage, counteractBeatsCurse } from "./curse.mjs";
import { confirmDestruction, applyDestruction } from "./item-destruction-dialog.mjs";
import { mirrorImmunity, resolveImmunityContext } from "./immunity-effect.mjs";
import { readActorImmunity } from "./npc-ability-immunity-record.mjs";
import { withEndsWithCombat, withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2878, #2905
import { createTimedEffectFromRules, timedEffectDuration, startSuffocating, removeStealKnowledgePartner, createRemainingAir } from "./save-outcome-effects.mjs";
import { handleMemoryMarkerEnded } from "./save-outcome-hooks.mjs";
import { readSustaining, recordSustaining, pendingMoveMarks, cellChanged } from "./sustained-effects.mjs";
import { mountPartnerIds, dismount, riderOfMount } from "./mount.mjs";
import { unitedPartnerIds } from "./united-companions.mjs"; // #3985
import { currentForm, effectiveMoveModes, formSharesSpaces } from "./form-state.mjs";
import { getAbilityMemory, setAbilityMemory, clearAbilityMemory } from "./ability-memory.mjs";
import { findBestiaryEntry } from "./linked-effect.mjs";
import { releaseStolenItems } from "./stolen-items.mjs";
import { findPath, stepCostOf, hasLineOfSight as sightLineClear } from "./pathfinding.mjs";
import { anySegmentSees, nearestPair } from "./troop-reach.mjs"; // #4534
import { footprint, overlaps, freeSpot } from "./placement.mjs";
import { readPacingSetting, walkTokenThroughSteps } from "./token-walk.mjs";
import { RUNE_MARKER } from "./trigger-rune.mjs";
import { SOLIDIFY_MARKER } from "./area-move.mjs";
import { COVER_BONUS } from "./cover-calc.mjs";
import { playHealSound, playReactionSound } from "./dungeon-sound.mjs";
import { currentGrabTargets, grabEntriesOf, releaseGrab, grabRecordOf, carrierHasImpaled, handleGrabConditionRemoved } from "./dungeon-strike-riders.mjs";
import { drawAndApplyCriticalCard, hitDeckCategory, fumbleDeckCategory, naturalD20, criticalCardKindFor } from "./dungeon-critical-deck.mjs";
import { fetchCombatDecision } from "./agent-service-client.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { eligibilityModifiers } from "./maneuver-feat-modifiers.mjs";
import { renderAgentTurnCardHtml } from "./agent-action-display.mjs";
import { bindTokenMarkEffect } from "./targeted-feat-actions.mjs";
import { selectChoice } from "./feat-effect-choices.mjs"; // #3268
import { persistentConditions, sustainingSteelPlan } from "./sustaining-steel.mjs";
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { doubleSpellstrikePairs, spellstrikeSpellRank } from "./spellstrike.mjs";
import { reloadNpcFirearm, npcFirearmById } from "./stat-block-firearm.mjs"; // #2744
import { HEADSHOT_MEMORY_FLAG, headshotMemoryFromFlag, headshotMemoryToFlag, rememberDamage, findReloadAmmo, firearmFunctional, hasEmptyChamber, isJammed, JAMMED_FLAG, maxRangeFeet, misfireOutcome, reloadCost, wieldedWeapons } from "./firearm-state.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { parseTargetedFeat } from "./feat-action-shapes.mjs";
import { describeModification, sameModification } from "./spellshape-state.mjs";
import { mythicSpendLevels } from "./feat-action-allowlist.mjs";
import { elementalTransformationPlan, kineticState } from "./kinetic-state.mjs";
import { canSpendMythic, gainMythic, spendMythic } from "./mythic-points.mjs";
import { REMOVED_FROM_PLAY_FLAG } from "./feat-action-sequences.mjs";
import { readAntagonizeMap } from "./antagonize.mjs";
import { offerInstantBackup } from "./instant-backup.mjs"; // #2290
import { REACTION_DECISION_TIMEOUT_MS, isGmLessRunState, isMeleeAttackOptions } from "./npc-reactions.mjs";
import { squareRect } from "./npc-reactions-death.mjs";
import { allyResistanceEffectSource } from "./npc-reactions-ally.mjs";
import { allocateReduction } from "./damage-reduction-allocation.mjs"; // #4159
import { damageAmountsOf } from "./triggering-damage-type.mjs"; // #4159
import { playerReactionOwners, reactionPromptHtml, playerReactionTimeoutMs, scratchPlayerIdsFor } from "./player-reactions.mjs";
import { dueReawakens } from "./npc-reactions-other-death.mjs";
import { rebuildChariot } from "./ostovite-chariot.mjs";
import { stakePickEntry, breaksStakePick, isPickBrokenItem, applyStakePickBreak, clearStakePickBreak, STAKE_PICK_EFFECT_FLAG } from "./vool-stake-pick.mjs";
import { cachedGoDarkRevealTable, loadGoDarkRevealTable, goDarkRevealEntry, revealsGoDark, revealGoDark, clearGoDarkReveal, GO_DARK_REVEAL_FLAG } from "./go-dark-reveal.mjs";
import { ironCommandExtraSpiritDamage } from "./enemy-choice.mjs";
import { uniformCondition } from "./stealth-detection.mjs";
import { RECALL_TARGET_OPTION } from "./combat-primitives.mjs"; // #3326
import { MODULE_ID, partyActorIds, isAgentEligible, DISPLAY_CONDITIONS, stealthDefaults, ambushEscape, defaultIsActiveGm, stakePickTable, gmNote, goDarkGM, REBUILD_ACTION, REBUILD_SECONDS, rebuildText, postPublicChat, ACTION_PACE_DELAY_MS, agentFallbackReasons, AGENT_FALLBACK_REASONS_MAX, agentTurnKey, candidateStageInfos, CANDIDATE_FAILURE_DEFAULT_THRESHOLD, AGENT_PHASES, AGENT_PHASE_MAX, agentPhases, agentTimerGenerations, isDyingDefeatedCharacter, isDownedCharacter, footprintGapSquares, spellRangeSquares, isDualNatureTieredSpellInScope, minimumVariableCost, actionItemSlug, matchMultiStrikeActionSlug, actorActionItems, hpBeforeUpdate, actorKey, crumbleEmitted, damagedEmitted, proximityEndTurnOffered, playerReactionRegistry, reactionLabelFor, isStrikeAttackContext, hasTrait, CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID, findAttackMessageForDamage, soulI18n, soulEsc, SOUL_RESULT_KEYS, tokenCenter, MELEE_MANEUVER_SLUGS, hasFreeHandOrManeuverWeapon, actorFeatSlugs, DEMORALIZE_BLOCKING_IMMUNITIES, isUnsafeSelfEffectForNpc, FREQUENCY_PER_LABELS, FEAT_TURN_GATING_TRAITS, hasUnresolvedChoiceSet, actorHasCondition, heldItemsOf, castSpellOf, isFoeCorpse, conditionValue, INFUSED_FLAG, INFUSED_BY_FLAG, strikeUsable, finisherRollOption, kineticImpulseRequirementsHold, spellCastsLeft, spontaneousSlotPool, hasHeadshotFeat, GUNSLINGER_OWN_REQUIREMENT, reloadsWithOneInteract, isMeleeStrikeAction, isMeleeWeaponStrike, MELEE_REACH_SQUARES, tokenCell, sceneWallBlockedEdges, cellOccupied, pathCost, balanceOffGuard, deathReactionsHandled, nextTurnStartOf, COVER_EFFECT_SLUG, AREA_SHAPES, isCell, drawHitCardMultiplier, SWALLOWS_FLAG, SWALLOW_OFF_GUARD_FLAG, SWALLOW_CUT_ACTION, CARRY_MODE_OF, shieldWallEntry, impaleActionEntry, FLY_ELEVATION_FT, NPC_MOVE_MODES, NPC_MOVE_MODE_LABEL, strikeDamageType, NPC_STRIKE_HIT_TEXT, fireStrikeDescriptor, damageCardAttacker, woundCardsHandled, MANEUVER_CHECK_TIMEOUT_MS, maneuverRiderExpired, resolveBreathSubject, isActiveGmClient, combatantById, whileConditionEnded, dropHeldItem, itemHasTrait, actorHasPanache, findFeatItem, timedEntryByKey, applyNpcSelfHeal, writeLargerTempHp, rollSkillAgainstDc, SOUL_DRAINED_FLAG, DOOMED_MAX, postNpcSelfUsage, VOLCANIC_PURGE_KEY, rollPersistentRecovery, escHtml, spendTargetedFeatUse, npcPenaltyEffectDuration, otherVisibleTokenFootprints, HIT_TONES, DEGREE_OUTCOMES, endOfTargetsNextTurn, sustainPrevPositions, whisperGmContent, SOUL_CONFIRMATION_ANSWERS } from "./combat-primitives.mjs";
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { devourModifiers } from "./last-strike-followups.mjs"; // #2794
import { filterPartyTokens } from "./encounter-participants.mjs"; // #3078
import { combatantForToken } from "./troop-combatants.mjs"; // #3495
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { hasFlySpeed } from "./fly-speed.mjs"; // #3696
import { traceTimedHook } from "./timed-hook-trace.mjs"; // #3696
import { mergeExtraActionSeeds } from "./restricted-quickened-merge.mjs"; // #2960
import { placeToken } from "./scripted-move.mjs"; // #3820
import { isFrequencyAvailable } from "./frequency-refill.mjs"; // #3338

/** #2778: the combatant flag a GM sets to mark a party member AI-controlled on a scene with no module run (the run list is the store
 * when a run exists). It ends with the combat. */
export const PARTY_AI_FLAG = "partyAiControlled";

/** #2778: whether `combatant` carries the no-run party AI-control mark. */
export function isPartyMarkedAi(combatant) {
  return combatant?.getFlag?.(MODULE_ID, PARTY_AI_FLAG) === true;
}

/** #2778: the AI-controlled actor ids for `combatant`'s scene: the run list, plus the combatant's own actor when it carries the mark. */
function aiControlledIdsFor(combatant, run) {
  const ids = new Set(run?.aiControlledActorIds ?? []);
  if (combatant?.actor?.id && isPartyMarkedAi(combatant)) ids.add(combatant.actor.id);
  return ids;
}

/** #1386: the connected, non-GM owners of a (non-AI) party reactor -- the
 * players prompted for its reaction. Live-world defaults for
 * `playerReactionOwners`; `[]` when the combatant is not promptable. */
export function livePlayerReactionOwners(reactor, { sourceIsAi = true } = {}) {
  const actor = reactor?.actor;
  if (!actor) return [];
  const sceneId = reactor.parent?.scene?.id ?? reactor.combat?.scene?.id;
  const run = sceneId ? getRunState(sceneId) : null;
  return playerReactionOwners(actor, {
    users: Array.from(game.users ?? []),
    aiControlledIds: aiControlledIdsFor(reactor, run),
    isGmLess: isGmLessRunState(run),
    partyIds: partyActorIds(),
    sourceIsAi,
    scratchPlayerIds: scratchPlayerIdsFor(reactor), // #4380
  });
}

/** #1386: whether `source` (a combatant) is AI-controlled. */
export function isAiSource(source) {
  return !!source?.getFlag?.(MODULE_ID, "agentControlled");
}

/** Whether autoPlayCombatantTurnIfDue's turn-due combatant is excluded from
 * auto-play entirely: true for a human party member or a manually-added,
 * player-summoned ally (neither ever gets the agentControlled flag); false
 * for a run's AI-controlled party actor or a real NPC (both do). */
export function isExcludedFromAutoPlay(combatant, partyIds) {
  return (
    !combatant.getFlag(MODULE_ID, "agentControlled") &&
    (partyIds.has(combatant.actor?.id) || combatant.actor?.hasPlayerOwner)
  );
}

/** Every token on `scene` carrying `flagKey === flagValue`, plus every
 * current party token — excluding cover items (#96/#146) and trap hazards
 * (#135), neither of which ever takes a turn. Cover-item tokens carry the
 * exact same `dungeonSlot`/`encounterId` flag monster tokens do (so
 * `resolveCombat`'s own cleanup can find and delete them alongside an
 * encounter's monsters), which without this exclusion made them match here
 * too: an inert, action-less hazard Actor got a real Combatant, defaulting
 * to `agentControlled: true` and showing up in initiative — see
 * `coverItemTokensForCombat`'s docblock below, which already documented
 * "cover items are never Combatants" as the intended behavior this flag
 * collision was silently violating. A trap hazard's own `dungeonSlot` flag
 * (`dungeon-scene.mjs`'s `populateSlotTrap`) is never actually reached by
 * this filter in practice — a `trap` room never starts a Combat
 * at all — but excluding it here anyway costs nothing and closes off the
 * exact same class of bug before it can ever recur for a hazard actor that,
 * like a cover item, should never take a turn either. */
export function combatantTokens(scene, flagKey, flagValue, participants = null) {
  const monsterTokens = scene.tokens.filter(
    (t) =>
      t.getFlag(MODULE_ID, flagKey) === flagValue &&
      !t.getFlag(MODULE_ID, "coverItem") &&
      !t.getFlag(MODULE_ID, "trapHazard"),
  );
  const partyIds = partyActorIds();
  // #3078: with `participants` (the actor ids the GM ticked) a left-out member's token stays on the scene, no combatant.
  const partyTokens = filterPartyTokens(scene.tokens.filter((t) => partyIds.has(t.actor?.id)), partyIds, participants);
  return [...monsterTokens, ...partyTokens];
}

export const ambushChatDeps = () => ({ esc: ambushEscape, chat: (content) => ChatMessage.create({ content }) });

/**
 * #616: `deleteCombat` cleanup. Removes only the display conditions this
 * module recorded in `appliedConditions` (never one the actor already had)
 * and clears the detection flags.
 */
export async function clearDetection(combat, deps = {}) {
  const d = { ...stealthDefaults, ...deps };
  const applied = combat.getFlag?.(MODULE_ID, "appliedConditions");
  if (applied) {
    for (const [combatantId, rec] of Object.entries(applied)) {
      const actor =
        combat.combatants?.get?.(combatantId)?.actor ?? game.actors?.get?.(rec.actorId);
      if (!actor) continue;
      await d.setCondition(actor, rec.slug, false);
    }
  }
  // No unsetFlag: this runs from `deleteCombat`, when the document is already
  // gone (the update would be rejected) and its flags go with it.
}

/**
 * #1083: `deleteCombat` cleanup. Restores the original name and clears the
 * ring (#1328) and any legacy tint on tokens spawned for an encounter force
 * (flag `forceId`). Legacy
 * tokens are untouched; deleted tokens are skipped; errors are logged only.
 */
export async function clearForceDecorations(combat) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  for (const combatant of combat?.combatants ?? []) {
    try {
      const token = combatant?.token;
      if (!token) continue;
      const flags = token.flags?.[MODULE_ID];
      if (!flags?.forceId) continue;
      const scene = combat.scene;
      if (scene?.tokens?.get && !scene.tokens.get(token.id)) continue;
      const payload = { name: flags.originalName ?? token.name };
      const before = flags.ringBefore;
      if (before) {
        payload["ring.enabled"] = before.enabled ?? false;
        payload["ring.colors.ring"] = before.ring ?? null;
        if (before.subjectScale != null) payload["ring.subject.scale"] = before.subjectScale;
      } else {
        payload["ring.enabled"] = false;
      }
      if (token.texture?.tint) payload["texture.tint"] = null;
      await token.update(payload);
    } catch (err) {
      console.error("pf2e-dungeon-crawl | #1083: force decoration cleanup failed:", err?.message ?? err);
    }
  }
}

/**
 * #616: re-derive one sneaker's display condition from the current matrix.
 * Removes a condition this module applied if it no longer matches, applies the
 * new uniform one when the actor lacks it (recorded in `appliedConditions`),
 * and never touches a condition the actor already had from elsewhere.
 */
export async function refreshDisplayCondition(combat, sneakerCombatant, matrix, deps = {}) {
  const d = { ...stealthDefaults, ...deps };
  const actor = sneakerCombatant.actor;
  if (!actor) return;
  const applied = { ...(combat.getFlag?.(MODULE_ID, "appliedConditions") ?? {}) };
  const desired = uniformCondition(matrix, sneakerCombatant.id);
  const wanted = DISPLAY_CONDITIONS.has(desired) ? desired : null;
  const ours = applied[sneakerCombatant.id];
  if (ours && ours.slug === wanted) return;
  let changed = false;
  if (ours) {
    await d.setCondition(actor, ours.slug, false);
    delete applied[sneakerCombatant.id];
    changed = true;
  }
  if (wanted && !d.hasCondition(actor, wanted)) {
    await d.setCondition(actor, wanted, true);
    applied[sneakerCombatant.id] = { actorId: actor.id, slug: wanted };
    changed = true;
  }
  if (changed) await combat.setFlag(MODULE_ID, "appliedConditions", forcesWriteValue(combat.getFlag?.(MODULE_ID, "appliedConditions"), applied));
}

/** #616: a spell card (no attack roll) with a hostile effect: it has a save/
 * defense or deals damage, and is not a healing spell. Needs the cast item on
 * the message; without enough data it is NOT hostile (never breaks stealth). */
export function isHostileSpellCard(message) {
  if (message?.flags?.pf2e?.origin?.type !== "spell") return false;
  const spell = message.item;
  if (!spell) return false;
  const traits = spell.traits ?? spell.system?.traits?.value;
  const hasTrait = (t) => (traits?.has ? traits.has(t) : Array.isArray(traits) && traits.includes(t));
  if (hasTrait("healing")) return false;
  const hasSave = Boolean(spell.system?.defense?.save?.statistic);
  const kinds = spell.damageKinds;
  const hasDamage = kinds?.has
    ? kinds.has("damage")
    : Object.keys(spell.system?.damage ?? {}).length > 0;
  return hasSave || hasDamage;
}

/** Flips a single combatant's agentControlled flag — the GM's per-combatant
 * override (module.mjs's Combat Tracker context-menu entry). A no-op guard
 * against toggling a real party member on by mistake, since one should
 * never have the flag in the first place. */
export async function toggleAgentControlled(combatant) {
  const aiControlledIds = aiControlledIdsFor(
    combatant,
    getRunState(combatant.parent?.scene?.id),
  );
  if (!isAgentEligible(combatant.actor?.id, partyActorIds(), aiControlledIds))
    return;
  const current = combatant.getFlag(MODULE_ID, "agentControlled") ?? false;
  await combatant.setFlag(MODULE_ID, "agentControlled", !current);
}

export function getCombatForRoom(scene, slot) {
  return (
    game.combats.find(
      (c) =>
        c.scene?.id === scene.id &&
        c.getFlag(MODULE_ID, "dungeonSlot") === slot,
    ) ?? null
  );
}

export function isModuleCombat(c) {
  return (
    c.getFlag(MODULE_ID, "dungeonSlot") != null ||
    c.getFlag(MODULE_ID, "encounterId") != null
  );
}

/** `{ hostilesDefeated, partyDefeated }` — both false while the fight's
 * still going. A party combatant counts as defeated here once it's
 * actually `isDefeated` OR (#580) incapacitated via `isDownedCharacter`
 * (dying/unconscious) -- a downed PC deliberately never gets `isDefeated`
 * set (so a GM can still stabilize them), but once #410 stopped hostile
 * AI from ever attacking a downed PC again, waiting for actual death left
 * combat stalled forever the moment every PC went down -- the state is
 * already terminal from there, since nothing else in this module can
 * change it. A non-character party member (e.g. a summoned ally) still
 * needs the real `isDefeated` flag, same as today -- the dying/
 * stabilization nuance is specific to PF2e player characters, same
 * scoping `isDownedCharacter` itself already uses. */
export function combatSideStatus(combat) {
  const groups = { hostile: [], party: [] };
  for (const c of combat.combatants) {
    // #983: a summoned minion never decides the fight -- the fight ends when
    // its side's own combatants are down (resolveCombat then removes it).
    if (c.getFlag?.(MODULE_ID, "minionOf")) continue;
    if (isHazardCombatant(c)) continue; // #2664: a hazard never decides the fight
    (c.token?.disposition === -1 ? groups.hostile : groups.party).push(c);
  }
  // #1443: a creature of a force allied with the party fights on the party's
  // side (hostilesDefeated is unchanged) but never keeps the party from being
  // defeated -- the party loses when its own characters and other friendly
  // combatants are down, even with an allied creature still standing.
  const forces = readForces(combat);
  const partyGroup = forces
    ? groups.party.filter((c) => !isAlliedForceCombatant(forces, c))
    : groups.party;
  return {
    hostilesDefeated:
      groups.hostile.length > 0 && groups.hostile.every((c) => c.isDefeated),
    partyDefeated:
      groups.party.length > 0 &&
      partyGroup.every((c) => c.isDefeated || isDownedCharacter(c)),
  };
}

/** Cover-item (#96) tokens belonging to this combat's own room/encounter —
 * scoped the same way combatantTokens scopes monster tokens, but read off
 * `combat`'s own flag instead of taking flagKey/flagValue as parameters,
 * since resolveCombat only ever has the Combat itself to go on. Cover items
 * are never Combatants (they don't act, so they never join initiative),
 * so they can't be found via `combat.combatants` the way NPCs are below —
 * this scans the scene's tokens directly instead. */
export function coverItemTokensForCombat(combat) {
  const scene = combat.scene;
  const dungeonSlot = combat.getFlag(MODULE_ID, "dungeonSlot");
  const encounterId = combat.getFlag(MODULE_ID, "encounterId");
  if (!scene || (dungeonSlot == null && encounterId == null)) return [];
  return scene.tokens.filter((t) => {
    if (!t.getFlag(MODULE_ID, "coverItem")) return false;
    if (dungeonSlot != null)
      return t.getFlag(MODULE_ID, "dungeonSlot") === dungeonSlot;
    return t.getFlag(MODULE_ID, "encounterId") === encounterId;
  });
}

/**
 * #953: archives `combat`'s AI action log (#925's agentLog flag, which dies
 * with the Combat) into the run's two AI action history journals -- a public
 * page (what + result) and a GM-only page (rationale, alternatives, decision
 * metadata) -- before resolveCombat deletes the Combat. A dungeon combat
 * goes to its run's journals (keyed by the run's persisted aiHistoryId,
 * created on first use); a standalone (encounterId-only) combat, or one
 * whose run state is gone, goes to a per-scene "standalone-<sceneId>" pair
 * so its history is not silently dropped. A combat with no AI actions
 * touches nothing (not even the settings).
 *
 * Names are snapshotted here, while the combatants still exist: the public
 * page uses the names players may see (PF2e token-name visibility, the
 * #925/#950 rule), the GM page the real ones.
 *
 * Never throws: any failure (including failing to persist the history id)
 * is logged and skipped, so combat resolution and rewards always proceed.
 * GM-client only, like resolveCombat itself. Returns the archive result or
 * null.
 */
export async function archiveCombatAiLog(combat, { settingsRef, journalDeps, isActiveGm = defaultIsActiveGm } = {}) {
  try {
    // #1633: every connected GM runs the resolution; only the active one may
    // create the journals or both create a full set.
    if (!isActiveGm()) return null;
    const records = combat?.getFlag?.(MODULE_ID, "agentLog");
    if (!Array.isArray(records) || !records.some((r) => r && typeof r === "object")) return null;
    const scene = combat.scene ?? null;
    const sceneId = scene?.id ?? null;
    const runOpts = settingsRef ? { settingsRef } : {};
    const runState = sceneId ? getRunState(sceneId, runOpts) : null;
    const historyId = runState
      ? await ensureAiHistoryId(sceneId, runOpts)
      : sceneId
        ? `standalone-${sceneId}`
        : null;
    if (!historyId) return null;

    const hideNames = game.pf2e?.settings?.tokens?.nameVisibility === true;
    const publicNames = {};
    const gmNames = {};
    for (const c of combat.combatants ?? []) {
      publicNames[c.id] = logCombatantLabel(c, { isGM: false, hideNames }) ?? "Unknown";
      gmNames[c.id] = logCombatantLabel(c, { isGM: true, hideNames }) ?? "Unknown";
    }
    const kindLabel = (kind) => {
      const key = `PF2EDC.Dungeon.Kind.${kind}`;
      const text = game.i18n?.localize?.(key);
      return text && text !== key ? text : kind;
    };
    const label = encounterLabel({
      roomId: combat.getFlag(MODULE_ID, "dungeonSlot") ?? null,
      runState,
      sceneName: scene?.name ?? null,
      kindLabel,
    });
    const displayName = runState
      ? runDisplayName(scene?.name, runState.createdAt)
      : (scene?.name ?? "Encounters");
    return await archiveAiLogToJournals(
      { records, combatId: combat.id, historyId, sceneId, displayName, label, publicNames, gmNames, round: combat.round ?? null },
      journalDeps,
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #953: archiving the AI action history failed:`, err?.message);
    return null;
  }
}

/** The break, from a Strike's resolved outcome: a critical failure with the
 * reviewed pick on the reviewed Vool breaks it. Never throws, so the Strike
 * result stands. `deps`: `table`, `gmNote`. */
export async function maybeBreakStakePick(actor, item, outcome, deps = {}) {
  try {
    if (outcome !== "criticalFailure" || !actor || !item) return { applied: false };
    const table = deps.table ?? (await stakePickTable());
    const entry = stakePickEntry(actor, table);
    if (!entry || !breaksStakePick({ outcome, item, entry })) return { applied: false };
    const res = await applyStakePickBreak({ actor, entry }, { table, gmNote: deps.gmNote ?? gmNote });
    if (res.applied) {
      try {
        await (deps.postChat ?? postPublicChat)(`<p>${foundry.utils.escapeHTML(actor.name)}'s wooden stake pick breaks and is useless until repaired.</p>`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1249: the break announcement failed:`, err?.message ?? err);
      }
    }
    return res;
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: stake pick break check failed:`, err?.message ?? err);
    return { applied: false };
  }
}

/** The reveal, from a Strike's attack item: the entry's named attack while the
 * wisp is Invisible through Go Dark makes it Hidden whatever the outcome ("if
 * it uses"). Never throws, so the Strike result stands. `deps`: `table`,
 * `token`, `grid`, `postChat`. */
export async function maybeRevealGoDark(actor, item, deps = {}) {
  try {
    if (!actor || !item) return { applied: false };
    // Only a creature with a Go Dark action pays for (and triggers) the table load.
    const goDarkItems = actor.items?.contents ?? actor.items ?? [];
    if (!Array.from(goDarkItems).some((i) => i?.type === "action" && i.name === "Go Dark")) return { applied: false };
    const table = deps.table ?? cachedGoDarkRevealTable() ?? (await loadGoDarkRevealTable());
    const hit = goDarkRevealEntry(actor, table);
    if (!hit || !revealsGoDark({ actor, item, entry: hit.entry })) return { applied: false };
    const token = deps.token ?? actor.getActiveTokens?.(false, true)?.[0];
    if (!token) return { applied: false };
    return await revealGoDark({ actor, token, grid: deps.grid }, { postChat: deps.postChat ?? postPublicChat });
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: Go Dark reveal check failed:`, err?.message ?? err);
    return { applied: false };
  }
}

export const goDarkFlag = (actor) => actor?.getFlag?.(MODULE_ID, GO_DARK_REVEAL_FLAG) ?? null;

/** Combat end: every Go Dark reveal this module recorded is cleared, one
 * failing actor not stopping the rest. Active GM only; never throws. */
export async function clearGoDarkRevealsAtCombatEnd(combat, deps = {}) {
  try {
    if (!goDarkGM(deps)) return;
    const combatants = combat?.combatants?.contents ?? Array.from(combat?.combatants ?? []);
    for (const c of combatants) {
      try {
        if (c?.actor) await clearGoDarkReveal({ actor: c.actor });
      } catch (err) {
        console.error(`${MODULE_ID} | #1394: clearing a Go Dark reveal at combat end failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1394: Go Dark combat-end sweep failed:`, err?.message ?? err);
  }
}

/** deleteItem hook target: a GM deleting the "broken" effect by hand clears
 * the flag so the pick is usable again. `deps`: `table`, `isActiveGM`,
 * `actorOf(item)`. */
export async function handleStakePickEffectDeleted(item, deps = {}) {
  try {
    const isGM = deps.isActiveGM ? deps.isActiveGM() : Boolean(game.users?.activeGM?.isSelf);
    if (!isGM || item?.type !== "effect") return;
    const marked = item.getFlag?.(MODULE_ID, STAKE_PICK_EFFECT_FLAG) ?? item.flags?.[MODULE_ID]?.[STAKE_PICK_EFFECT_FLAG];
    if (marked !== true) return;
    const actor = deps.actorOf ? deps.actorOf(item) : item.parent;
    const entry = stakePickEntry(actor, deps.table ?? (await stakePickTable()));
    if (!entry || !isPickBrokenItem(entry.weapon)) return;
    await clearStakePickBreak({ actor, entry });
  } catch (err) {
    console.error(`${MODULE_ID} | #1249: clearing the broken stake pick failed:`, err?.message ?? err);
  }
}

// --- #1247: GM-attested bone chariot rebuild --------------------------------

export const REBUILD_SELECTOR = `button[data-action="${REBUILD_ACTION}"]`;

/**
 * Confirm, rebuild, then (optionally) advance the world clock 10 minutes.
 * `confirm()` resolves `{ ok, advance }`; a clock failure never undoes the
 * rebuild and an incomplete rebuild neither advances the clock nor clears
 * the destroyed marker (rebuildChariot), so the GM can run it again.
 */
export async function runChariotRebuild({ actor, token = null, confirm, advanceClock, deps }) {
  const none = { rebuilt: false, advanced: false };
  try {
    const choice = await confirm();
    if (!choice?.ok) return none;
    const result = await rebuildChariot({ actor, token }, deps);
    if (!result.applied) {
      deps.notifyWarn?.(rebuildText("PF2EDC.Ostovite.RebuildFailed", `Rebuilding ${actor.name}'s bone chariot did not finish; run it again.`, { name: actor.name }));
      return none;
    }
    let advanced = false;
    if (choice.advance) {
      try {
        await advanceClock(REBUILD_SECONDS);
        advanced = true;
      } catch (err) {
        console.warn(`${MODULE_ID} | #1247: advancing the world clock failed:`, err?.message ?? err);
      }
    }
    return { rebuilt: true, advanced };
  } catch (err) {
    console.error(`${MODULE_ID} | #1247: chariot rebuild failed:`, err?.message ?? err);
    return none;
  }
}

export const actionPaceDelayMs = () =>
  readPacingSetting("actionPaceDelayMs", ACTION_PACE_DELAY_MS);

/** #952: notes why this turn's fallback will fire: "error" (the decision
 * call failed), "apply-error" (applying the decided candidate failed) or
 * "unconfigured" (no agent service URL). */
export function noteAgentFallbackReason(combat, combatantId, reason) {
  const key = agentTurnKey(combat, combatantId);
  agentFallbackReasons.delete(key);
  agentFallbackReasons.set(key, reason);
  // Bounded: a turn advanced by hand never fires its timer to consume this.
  while (agentFallbackReasons.size > AGENT_FALLBACK_REASONS_MAX) {
    agentFallbackReasons.delete(agentFallbackReasons.keys().next().value);
  }
}

export function clearAgentFallbackReason(combat, combatantId) {
  agentFallbackReasons.delete(agentTurnKey(combat, combatantId));
}

/** #952: the reason noted for this exact turn, consumed -- "timeout" when
 * none was noted (the decision call is still pending, or never answered). */
export function takeAgentFallbackReason(combat, combatantId) {
  const key = agentTurnKey(combat, combatantId);
  const reason = agentFallbackReasons.get(key) ?? "timeout";
  agentFallbackReasons.delete(key);
  return reason;
}

export function noteCandidateStageInfo(combat, combatantId, info) {
  const key = agentTurnKey(combat, combatantId);
  candidateStageInfos.delete(key);
  candidateStageInfos.set(key, info);
  while (candidateStageInfos.size > AGENT_FALLBACK_REASONS_MAX) {
    candidateStageInfos.delete(candidateStageInfos.keys().next().value);
  }
}

/** #1148: the stage info noted for this exact turn, consumed; null when none. */
export function takeCandidateStageInfo(combat, combatantId) {
  const key = agentTurnKey(combat, combatantId);
  const info = candidateStageInfos.get(key) ?? null;
  candidateStageInfos.delete(key);
  return info;
}

export function readCandidateFailureThreshold() {
  const raw = game.settings.get(MODULE_ID, "candidateFailureWhisperThreshold");
  return Number.isInteger(raw) && raw >= 0 ? raw : CANDIDATE_FAILURE_DEFAULT_THRESHOLD;
}

export function noteAgentPhase(combat, combatantId, phase) {
  if (!AGENT_PHASES.has(phase)) return;
  const key = agentTurnKey(combat, combatantId);
  agentPhases.delete(key);
  agentPhases.set(key, phase);
  while (agentPhases.size > AGENT_PHASE_MAX) {
    agentPhases.delete(agentPhases.keys().next().value);
  }
}

/** #1205: the phase noted for this exact turn, consumed; null when none. */
export function takeAgentPhase(combat, combatantId) {
  const key = agentTurnKey(combat, combatantId);
  const phase = agentPhases.get(key) ?? null;
  agentPhases.delete(key);
  return phase;
}

/** True while `gen` is this turn's latest arm (or its entry was evicted, so a
 * live timer fails open rather than silently dying). */
export function isLatestAgentTimer(combat, combatantId, gen) {
  return (agentTimerGenerations.get(agentTurnKey(combat, combatantId)) ?? gen) === gen;
}

/** #1422: whether `combatant`'s token is burrowed (Crumble: `hidden` plus the
 * `burrowed` token flag). Burrowed creatures are excluded from target
 * selection and from the reaction collectors until they surface. */
export function isBurrowedCombatant(combatant) {
  const token = combatant?.token;
  const flag = token?.getFlag?.(MODULE_ID, "burrowed") ?? token?.flags?.[MODULE_ID]?.burrowed;
  return Boolean(flag);
}

/** Every other still-alive combatant on the opposing side (token disposition
 * differs from `combatant`'s own) — "opposing side" here is just disposition,
 * the same two-bucket split combatSideStatus already uses. #1083: a combat
 * with a `forces` table instead uses force hostility (areHostile). */
export function combatantOpponents(combat, combatant, { includeDyingDefeated = false } = {}) {
  // #2033: `includeDyingDefeated` also keeps a player character that reads defeated but is still dying (not dead).
  const alive = (c) => !c.isDefeated || (includeDyingDefeated && isDyingDefeatedCharacter(c));
  if (readForces(combat))
    return combat.combatants.filter(
      (c) =>
        c.id !== combatant.id &&
        alive(c) &&
        c.token &&
        !isHazardCombatant(c) && // #2664
        areHostile(combat, combatant, c),
    );
  const mySide = sideCombatant(combat, combatant).token?.disposition; // #2965: a controlled creature fights for its controller
  return combat.combatants.filter(
    (c) =>
      c.id !== combatant.id &&
      alive(c) &&
      c.token &&
      !isHazardCombatant(c) && // #2664
      sideCombatant(combat, c).token?.disposition !== mySide,
  );
}

/**
 * #1424: before a module-run Strike, the flat check PF2e requires against a
 * concealed (DC 5) or hidden (DC 11) target, by the attacker's own view of it
 * (Concealed / Hidden conditions). Returns true when the check FAILED and the
 * attack misses (reported in chat, no damage). A clear target rolls nothing; a
 * roll that cannot be made is reported to the GM and the attack proceeds as it
 * would without the check. Players' own rolls never reach this. Never throws.
 * #1879: `ignoreConcealment` skips only the concealed (DC 5) check. #4081: `attackName` is the word the cards use ("Strike", "spell attack").
 */
export async function lightFlatCheckMisses(combat, attacker, target, { ignoreConcealment = false, attackName = "Strike" } = {}) {
  try {
    const visibility = visibilityBetween(combat, attacker?.token, target?.token);
    // #1879: Sniper's Aim ignores the target's concealment; a Hidden target is not concealed and still needs its check.
    if (ignoreConcealment && visibility === "concealed") return false;
    const dc = flatCheckDcFor(visibility);
    if (dc === null) return false;
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
    let total;
    try {
      const flat = await rollForActor(attacker.actor, new Roll("1d20")); // #2863: a player's own dice when they opted in
      await flat.toMessage?.({ flavor: `${attacker.name}: flat check DC ${dc} (${target.name} is ${visibility})` });
      total = Number(flat.total);
      if (!Number.isFinite(total)) throw new Error("no flat check total");
    } catch (err) {
      console.error(`${MODULE_ID} | #1424: the ${visibility} flat check failed:`, err?.message ?? err);
      await ChatMessage.create({
        content: `<p>${esc(attacker.name)}'s DC ${dc} flat check against ${esc(target.name)} (${esc(visibility)}) could not be rolled: the ${esc(attackName)} proceeds without it.</p>`,
        whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
      });
      return false;
    }
    if (total >= dc) return false;
    await ChatMessage.create({
      content: `<p>${esc(attacker.name)}'s ${esc(attackName)} against ${esc(target.name)} fails the DC ${dc} flat check (rolled ${total}): the target is ${esc(visibility)}, so the attack has no effect.</p>`,
    });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1424: the light flat check errored:`, err?.message ?? err);
    return false;
  }
}

/** Chebyshev (8-directional) grid distance between two tokens' positions, in
 * squares — matches how this module already measures everything else
 * (dungeon-layout.mjs's grid-unit geometry), not true PF2e diagonal-cost
 * movement rules. */
export function chebyshevSquares(a, b, gridSize) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  return Math.max(dx, dy, 0);
}

/** #934: PF2e RAW distance in feet between two tokens -- every second
 * diagonal square counts double (Player Core, "Measuring Distance") -- for
 * requirement checks that name a distance ("an enemy within 15 feet"). */
export function pf2eDistanceFeet(a, b, gridSize, gridDistanceFt = 5) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  const diagonal = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diagonal;
  return (straight + diagonal + Math.floor(diagonal / 2)) * gridDistanceFt;
}

/**
 * The nearest hazardous Region to `token`, within 1 square (the only
 * distance `buildMovementCandidates`'s own `hazard.distanceSquares <= 1`
 * check ever cares about — #103), or `null` if none is that close. A
 * hazard is any Region on the scene carrying this module's own
 * `hazardous` flag (per live discussion — GM-placed, deliberate, no
 * attempt to infer danger from PF2e's built-in terrain-flavor or
 * movement-cost region behaviors, which don't reliably signal "worth
 * repositioning away from" on their own: mirrors this module's existing
 * `coverItem`/`trapHazard` token-flag convention, just on a Region
 * instead of a Token). Tests the combatant's own cell first, then its 8
 * Chebyshev-adjacent cells, each at cell *center* (confirmed live
 * `Region#testPoint` needs `{x, y, elevation}` bundled into one point
 * object — passing `elevation` as a second argument, the naive reading of
 * the method's own name, silently returns `false` for every point, a real
 * footgun caught live before it shipped). Returns the matching cell's own
 * top-left corner (`x`, `y`) — the same convention every real token's own
 * position already uses — not its center, since `applyAgentDecision`
 * feeds this straight back into `tokenCell` (a plain `pixel / gridSize`
 * round) to build a synthetic retreat-from target: a center point doesn't
 * round-trip through that to the intended cell, a real off-by-one caught
 * live before it shipped. Recomputed fresh at execution time rather than
 * threaded through the candidate, matching every other tier-resolving
 * function in this file's convention.
 */
export function nearestHazardousRegionPoint(scene, token, gridSize) {
  const hazardRegions = (scene?.regions ?? []).filter((r) =>
    r.getFlag(MODULE_ID, "hazardous"),
  );
  if (!hazardRegions.length) return null;
  const elevation = token.elevation ?? 0;
  const gx0 = Math.round(token.x / gridSize);
  const gy0 = Math.round(token.y / gridSize);
  for (let dist = 0; dist <= 1; dist++) {
    for (let dgy = -dist; dgy <= dist; dgy++) {
      for (let dgx = -dist; dgx <= dist; dgx++) {
        if (Math.max(Math.abs(dgx), Math.abs(dgy)) !== dist) continue;
        const gx = gx0 + dgx;
        const gy = gy0 + dgy;
        const testX = gx * gridSize + gridSize / 2;
        const testY = gy * gridSize + gridSize / 2;
        if (
          hazardRegions.some((r) =>
            r.testPoint({ x: testX, y: testY, elevation }),
          )
        ) {
          return { distanceSquares: dist, x: gx * gridSize, y: gy * gridSize };
        }
      }
    }
  }
  return null;
}

/** Reach for one ready action, in squares -- a `reach-N` trait (N in feet)
 * takes priority; otherwise a ranged action's own range increment (feet);
 * otherwise plain melee reach. Confirmed live: a PF2e strike's `.traits`
 * array carries entries like `{name: 'reach-20', ...}`. `.item.system.range`
 * has two live shapes: NPC items use an object `{increment, max}` in feet
 * (`null` increment for melee), while PC weapon items use a plain NUMBER in
 * feet (e.g. 120 for a heavy crossbow) and `null` for melee (#614). Only a
 * finite positive increment counts as ranged; anything else is melee. */
export function actionReachSquares(action, gridDistanceFt) {
  const reachTrait = (action.traits ?? []).find((t) =>
    /^reach-\d+$/.test(t.name ?? ""),
  );
  if (reachTrait) return Number(reachTrait.name.split("-")[1]) / gridDistanceFt;
  const range = action.item?.system?.range;
  const rangeIncrement = typeof range === "number" ? range : range?.increment;
  if (Number.isFinite(rangeIncrement) && rangeIncrement > 0)
    return rangeIncrement / gridDistanceFt;
  return MELEE_REACH_SQUARES;
}

/**
 * True for a spell squarely inside #122's *fixed-at-minimum-cost* scope:
 * otherwise shaped exactly like #118's single-target save-based damage
 * spells, but with a genuinely variable `time.value` ("1 to 3", not "1 to
 * 3 rounds"-style duration text) instead of a fixed 1/2/3 — #122 always
 * casts at the cheapest tier, never the more powerful multi-action
 * versions (a real, disclosed limitation; full multi-tier support is a
 * follow-up issue). `target.value` is broadened from #118's exact `"1
 * creature"` match to also accept Harm/Heal's own phrasing ("1 living
 * creature or 1 willing undead creature") — confirmed live this still
 * excludes every count-scaling case in the real spell pool ("1 to 3
 * willing creatures", "1 or more creatures", "1 creature per action
 * spent...") because they either end in a plural "creatures" or have
 * trailing text after the final "creature"/"undead", neither of which
 * this pattern allows. Also excludes any spell with the `healing` trait
 * (#132) — Heal itself matches this filter's other criteria exactly (it's
 * variable-cost, has `defense.save`, and non-empty `damage`), but confirmed
 * live that casting it at a living enemy this way produces zero effect
 * rather than damage, since its damage roll carries ambiguous
 * `kinds: ["damage", "healing"]` — Harm has no `healing` trait and stays
 * in scope. Also excludes any #174-scoped dual-nature tiered spell (Harm
 * itself, once #174 shipped) — superseded by its own dedicated multi-tier
 * pathway, which this fixed-at-minimum-cost filter would otherwise offer
 * as a redundant, strictly-worse 1-action-only duplicate candidate.
 */
export function isVariableCostSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.traits?.value?.includes("healing")) return false;
  if (isDualNatureTieredSpellInScope(spell)) return false;
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (
    !/^1(\s\w+)*\screature(\sor\s1(\s\w+)*\s(creature|undead))?$/i.test(
      targetValue,
    )
  )
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]\s+to\s+[123]$/.test(system.time?.value ?? "");
}

/**
 * Squares a #122-scoped spell reaches *at its minimum cost tier* — reuses
 * `spellRangeSquares` for an ordinary "N feet" value, but `system.range`
 * itself doesn't vary by tier (PF2e stores only one range per spell item),
 * so a spell whose range genuinely changes with cost (Harm/Heal: touch at
 * 1 action, 30 feet at 2-3) shows `"varies"` here instead of a real value —
 * confirmed live, across four sampled spells (Harm, Heal, Soul Cutter,
 * Spirit Ward), that "varies" reliably means touch/adjacent-only at the
 * cheapest tier, read directly from each spell's own tier-1 description
 * text. A literal `"touch"` range value (not tied to variable cost at all)
 * gets the same melee-reach treatment.
 */
export function minimumTierRangeSquares(spell, gridDistanceFt) {
  const rangeValue = (spell.system?.range?.value ?? "").trim().toLowerCase();
  if (rangeValue === "touch" || rangeValue === "varies")
    return MELEE_REACH_SQUARES;
  return spellRangeSquares(spell, gridDistanceFt);
}

/**
 * Every cost tier of a #140-scoped tier-scaling area spell, keyed by cost —
 * the minimum tier (usually 1 action) comes from the spell's own
 * structured `system.area`/`system.damage` fields (matching #122's
 * "minimum tier = structured data" convention), and any higher tiers come
 * from `parseAreaSpellTierOverrides`'s parsed prose. A spell whose minimum
 * tier isn't itself the cheapest end of its `"N to M"` range (shouldn't
 * happen given `isTierScalingAreaSpellInScope`'s own filtering, but
 * defensive regardless) is skipped for that base entry.
 */
export function resolveAreaSpellTiers(spell) {
  const system = spell.system ?? {};
  const tiers = {
    ...parseAreaSpellTierOverrides(system.description?.value ?? ""),
  };
  const minCost = minimumVariableCost(spell);
  if (minCost != null) {
    tiers[minCost] = {
      cost: minCost,
      radiusFeet: system.area?.value ?? 0,
      damage: Object.values(system.damage ?? {}).map((d) => ({
        formula: d.formula,
        type: d.type,
      })),
    };
  }
  return tiers;
}

/**
 * True for a spell squarely inside #132's scope: single-target, has the
 * `healing` trait (confirmed live this is the real, structured signal for
 * "this spell heals a living creature" — the static `system.damage[].kinds`
 * field is empty at the data level, only the *rolled* result carries
 * `["damage", "healing"]`, so trait is the only reliable pre-cast check),
 * and a fixed 1/2/3 *or* variable ("1 to 3") action cost — Heal itself is
 * variable-cost, so this accepts both shapes and `healSpellCost` picks the
 * right one, reusing #122's minimum-tier convention for the variable case.
 * Deliberately excludes multi-target phrasing ("you and up to 9 allies",
 * Soothing Ballad's shape) — single-ally healing only for v1, matching
 * every other slice's narrow-first pattern; ally buffs (a different
 * mechanic — typically unconditional, no save) are a separate follow-up.
 * Also excludes any #174-scoped dual-nature tiered spell (Heal, once #174
 * shipped) for the same reason #122's filter does — superseded by its own
 * dedicated multi-tier pathway.
 */
export function isHealSpellInScope(spell) {
  const system = spell.system ?? {};
  if (!system.traits?.value?.includes("healing")) return false;
  if (isDualNatureTieredSpellInScope(spell)) return false;
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\b/.test(targetValue)) return false;
  if (/plus|additional|allies|and up to/i.test(targetValue)) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  const timeValue = system.time?.value ?? "";
  return /^[123]$/.test(timeValue) || /^[123]\s+to\s+[123]$/.test(timeValue);
}

/** The action cost to cast a #132-scoped heal spell — its own fixed 1/2/3
 * value, or (for a variable-cost spell like Heal) the cheapest tier via
 * #122's `minimumVariableCost`. */
export function healSpellCost(spell) {
  const timeValue = spell.system?.time?.value ?? "";
  if (/^[123]$/.test(timeValue)) return Number(timeValue);
  return minimumVariableCost(spell);
}

/**
 * True for a spell squarely inside #170's scope: single-ally, no save, no
 * damage, a fixed 1/2/3 action cost, and a parseable linked Spell Effect
 * (`parseSpellEffectUuid`) — confirmed live (Mountain Resilience) this is
 * the real, structured signal for "this spell grants an unconditional
 * status effect," the same way the `healing` trait is #132's own signal.
 * Deliberately excludes the `healing` trait (#132's own domain, even
 * though a couple of healing spells also carry a linked Spell Effect —
 * Regenerate, sampled during research), any save-based spell (#121's
 * domain), and multi-target/variable-cost phrasing ("varies",
 * Blessing of Defiance's own shape, or "1 to 3", Infuse Vitality's) — v1
 * is single-target, fixed-cost only, matching every other slice's
 * narrow-first pattern.
 */
export function isBuffSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.traits?.value?.includes("healing")) return false;
  if (isDualNatureTieredSpellInScope(spell)) return false;
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\b/.test(targetValue)) return false;
  if (/plus|additional|allies|and up to/i.test(targetValue)) return false;
  if (system.defense?.save?.statistic) return false;
  if (Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]$/.test(system.time?.value ?? "")) return false;
  return parseSpellEffectUuid(system.description?.value ?? "") != null;
}

/**
 * The stored recharge state for `itemSlug` on `combatantId`, or `null` if
 * it's never been used this combat (and so is always available). Recharge
 * state persists across rounds/turns (unlike `agentTurnState`, which is
 * per-turn) since a breath weapon's cooldown is measured in rounds — stored
 * under its own flag key, keyed by combatant then ability slug, so
 * multiple combatants' recharging abilities never collide.
 */
export function getAbilityRecharge(combat, combatantId, itemSlug) {
  const stored = combat.getFlag(MODULE_ID, "abilityRecharge") ?? {};
  return stored[combatantId]?.[itemSlug] ?? null;
}

/** Rolls `rechargeFormula` and records that `itemSlug` becomes available
 * again once `combat.round` reaches `combat.round + <rolled value>` —
 * called right after a breath weapon is used. An ability with no
 * `rechargeFormula` at all (parsed as `null`) is never recorded and stays
 * always-available. */
export async function setAbilityRecharge(
  combat,
  combatantId,
  itemSlug,
  rechargeFormula,
) {
  if (!rechargeFormula) return;
  const roll = await new Roll(rechargeFormula).evaluate();
  const stored = combat.getFlag(MODULE_ID, "abilityRecharge") ?? {};
  const forCombatant = stored[combatantId] ?? {};
  await combat.setFlag(MODULE_ID, "abilityRecharge", {
    ...stored,
    [combatantId]: {
      ...forCombatant,
      [itemSlug]: { availableAtRound: combat.round + roll.total },
    },
  });
}

/**
 * Whether `combatantId` has already used their one-per-round reaction
 * this round (#202) — confirmed live PF2e's own system tracks no reaction
 * economy on the actor at all (only `focus`/`mythicPoints` resources
 * exist), so this module tracks it itself, the same per-combatant combat
 * flag shape `abilityRecharge` already uses, keyed by round instead of an
 * item slug (a reaction is per-*creature*, not per-ability, unlike a
 * breath weapon's own independent recharge).
 */
export function getReactionUsed(combat, combatantId, round) {
  const stored = combat.getFlag(MODULE_ID, "reactionUsed") ?? {};
  return stored[combatantId] === round;
}

/**
 * Records that `combatantId` has spent their reaction for `round`, then plays the reaction sound (#2236):
 * `sound` is an optional named slot key (Shield Block, Reactive Strike), else the generic reactionUsed slot.
 * Runs on the GM client (it writes a combat flag); playSound broadcasts. A failing sound is logged and
 * never blocks the reaction; a failed write plays nothing.
 */
export async function markReactionUsed(combat, combatantId, round, sound) {
  const stored = combat.getFlag(MODULE_ID, "reactionUsed") ?? {};
  await combat.setFlag(MODULE_ID, "reactionUsed", {
    ...stored,
    [combatantId]: round,
  });
  try {
    void playReactionSound(sound);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2236: reaction sound failed:`, err?.message ?? err);
  }
}

export function rememberHpBeforeUpdate(actor) {
  const key = actorKey(actor);
  const hp = actor?.system?.attributes?.hp?.value;
  if (key && Number.isFinite(hp)) hpBeforeUpdate.set(key, hp);
}

export function crumbleAlreadyEmitted(combat, target, hpAfter) {
  for (const id of [...crumbleEmitted.keys()]) {
    if (id !== combat.id && !game.combats?.get?.(id)) crumbleEmitted.delete(id);
  }
  const keys = crumbleEmitted.get(combat.id) ?? new Set();
  const key = `${target.id}:${combat.round}:${combat.turn ?? 0}:${hpAfter}`;
  if (keys.has(key)) return true;
  keys.add(key);
  crumbleEmitted.set(combat.id, keys);
  return false;
}

export function damagedAlreadyEmitted(combat, target, hpAfter) {
  for (const id of [...damagedEmitted.keys()]) {
    if (id !== combat.id && !game.combats?.get?.(id)) damagedEmitted.delete(id);
  }
  const keys = damagedEmitted.get(combat.id) ?? new Set();
  const key = `${target.id}:${combat.round}:${hpAfter}`;
  if (keys.has(key)) return true;
  keys.add(key);
  damagedEmitted.set(combat.id, keys);
  return false;
}

/** The thrown (ranged) Strike of `reactor` whose limb is `limb`, within its maximum
 * range of `distanceFeet`, or null. A thrown Spear shares its slug with the melee
 * Spear, so it is identified by the ranged flag or a `thrown` trait (also among a
 * Strike's alternate usages), never by slug alone. */
export function thrownStrikeFor(reactor, limb, distanceFeet) {
  const isThrown = (a) =>
    !!a.item?.isRanged ||
    (a.traits ?? []).some((t) => /^thrown/.test(t?.name ?? "")) ||
    (a.item?.system?.traits?.value ?? []).some((t) => /^thrown/.test(String(t)));
  const candidates = (reactor.actor?.system?.actions ?? [])
    .flatMap((a) => [a, ...(Array.isArray(a.altUsages) ? a.altUsages : [])])
    .filter((a) => strikeUsable(a) && isThrown(a))
    .map((a) => ({ slug: a.item?.slug ?? a.slug ?? a.label, label: a.label, action: a }));
  const matched = (limb ? matchMultiStrikeActionSlug(limb, candidates) : candidates[0]) ?? null;
  if (!matched) return null;
  const max = maxRangeFeet(matched.action.item);
  if (max && Number.isFinite(distanceFeet) && distanceFeet > max) return null;
  return matched;
}

export function clearProximityEndTurnOffered(combat) {
  const prefix = `${combat.id}:`;
  for (const key of [...proximityEndTurnOffered.keys()]) {
    if (key.startsWith(prefix)) proximityEndTurnOffered.delete(key);
  }
}

/**
 * #931: the agent-service requester the hybrid decision uses when one
 * creature has several eligible reactions for the same trigger -- null (the
 * deterministic fallback) when no agent service is configured. The request
 * reuses /v1/combat-decision's own `{candidates}` contract (no service
 * change), with the reaction's situation in `self`/`reaction` so every
 * provider sees it, and a 5 s timeout instead of the turn decision's 35 s.
 */
export function reactionDecisionRequester(combat, reactor, mover, trigger) {
  let baseUrl;
  let serviceKey;
  try {
    baseUrl = game.settings.get(MODULE_ID, "agentServiceUrl");
    serviceKey = game.settings.get(MODULE_ID, "agentServiceApiKey");
  } catch {
    return null;
  }
  if (!baseUrl) return null;
  return async ({ candidates }) =>
    fetchCombatDecision({
      baseUrl,
      apiKey: serviceKey,
      timeoutMs: REACTION_DECISION_TIMEOUT_MS,
      context: {
        decisionKind: "reaction",
        self: {
          id: reactor.id,
          name: reactor.name,
          hp: reactor.actor?.system?.attributes?.hp?.value ?? null,
          reactionTrigger: trigger,
        },
        opponents: mover ? [{ id: mover.id, name: mover.name }] : [],
        reaction: {
          trigger,
          triggeringCreature: mover?.name ?? null,
          note: "Choose at most one reaction; a creature has one reaction per round. 'decline' keeps it for later this round.",
        },
        roundNumber: combat.round,
        candidates,
        actorProfile: { tier: "standard" },
      },
    });
}

/**
 * #1386: answers a pending prompt (GM client, where the registry lives).
 * The registry enforces owner-or-GM, the option list and first-answer-wins;
 * returns true only for the answer that settled it.
 */
export function answerPlayerReactionPrompt(promptId, choiceId, user) {
  try {
    return playerReactionRegistry.answer(promptId, choiceId ?? null, user);
  } catch (err) {
    console.error(`${MODULE_ID} | #1386: answering a reaction prompt failed:`, err?.message ?? err);
    return false;
  }
}

/** #1386: resolves a combat's pending prompts as a cancel (combat deleted). */
export function cancelPlayerReactionPrompts(combatId, reason = "combat-ended") {
  return playerReactionRegistry.cancelWhere((p) => p.combatId === combatId, reason);
}

/** #1386: resolves the pending prompts of one reactor (defeated/removed). */
export function cancelPlayerReactionPromptsForReactor(combatId, reactorId, reason = "reactor-defeated") {
  return playerReactionRegistry.cancelWhere((p) => p.combatId === combatId && p.reactorId === reactorId, reason);
}

/** Edits a prompt card to its final, button-less state. Never throws. */
export async function closePromptCard(card, combat, promptId, reactor, ownerIds, result, byId, t) {
  try {
    if (typeof card?.update !== "function") return;
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    let line;
    if (result.source === "timeout") line = t("ReactionPromptTimedOut", { name: reactor.name });
    else if (result.source === "cancelled") line = t("ReactionPromptCancelled", { name: reactor.name });
    else if (result.choiceId) {
      line = t("ReactionPromptUsed", { name: reactor.name, reaction: byId.get(result.choiceId)?.def.label ?? "a reaction" });
    } else line = t("ReactionPromptDeclined", { name: reactor.name });
    await card.update({
      content: `<p><em>${esc(line)}</em></p>`,
      flags: { [MODULE_ID]: { reactionPrompt: { combatId: combat.id, promptId, reactorId: reactor.id, ownerIds, resolved: true } } },
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1386: closing the reaction prompt card failed:`, err?.message ?? err);
  }
}

/**
 * #1030: posts the whispered two-button card (reusing #1386's prompt registry,
 * card flag and click/socket relay unchanged) and resolves the registry's
 * `{ choiceId, source }`. The Decline button, a timeout, a cancel (combat
 * deleted) all resolve `choiceId: null`; a card failure is a decline.
 */
export async function requestEnemyChoiceCard({ combat, reaction, reactor, enemy, options, owners, ownerIds = owners.map((u) => u.id) }) {
  let prompt = null;
  let card = null;
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  try {
    let raw;
    try {
      raw = game.settings.get(MODULE_ID, "playerReactionTimeoutSeconds");
    } catch {
      raw = null;
    }
    const timeoutMs = playerReactionTimeoutMs(raw);
    prompt = playerReactionRegistry.open({
      combatId: combat.id,
      reactorId: enemy.id,
      ownerIds,
      optionIds: options.map((o) => o.id),
      timeoutMs,
    });
    const html = reactionPromptHtml({
      reactorName: enemy.name,
      triggerText: reaction,
      options: options.map((o) => ({ id: o.id, label: o.label, effect: "" })),
      deadline: prompt.deadline, // #4376
      esc,
      format: () =>
        game.i18n.format("PF2EDC.Dungeon.Combat.EnemyChoiceCard", {
          reactor: reactor.name,
          reaction: reactionLabelFor(reaction),
          enemy: enemy.name,
        }),
      labels: {
        // The buttons are the options themselves ("Repent"), not "Use ...".
        use: "{reaction}",
        decline: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptDecline"),
        countdown: game.i18n.localize("PF2EDC.Countdown.Label"),
        zero: game.i18n.localize("PF2EDC.Countdown.ZeroReaction"),
      },
    });
    const whisper = [...new Set([...ownerIds, ...ChatMessage.getWhisperRecipients("GM").map((u) => u.id)])];
    card = await ChatMessage.create({
      content: html,
      whisper,
      flags: { [MODULE_ID]: { reactionPrompt: { combatId: combat.id, promptId: prompt.promptId, reactorId: enemy.id, ownerIds } } },
    });
    const result = await prompt.promise;
    try {
      await card?.update?.({
        content: `<p><em>${esc(game.i18n.format("PF2EDC.Dungeon.Combat.EnemyChoiceCard", { reactor: reactor.name, reaction: reactionLabelFor(reaction), enemy: enemy.name }))}</em></p>`,
        flags: { [MODULE_ID]: { reactionPrompt: { combatId: combat.id, promptId: prompt.promptId, reactorId: enemy.id, ownerIds, resolved: true } } },
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1030: closing the enemy choice card failed:`, err?.message ?? err);
    }
    return { choiceId: result.choiceId, source: result.source };
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: enemy choice card failed:`, err?.message ?? err);
    if (prompt) playerReactionRegistry.cancel(prompt.promptId, "error");
    return { choiceId: null, source: "declined" };
  }
}

/** #931: the trigger numbers an attack-roll chat message carries. */
export function attackReactionContext(attackMessage, outcome) {
  const context = attackMessage?.flags?.pf2e?.context ?? {};
  const roll = attackMessage?.rolls?.[0];
  return {
    rollTotal: roll?.total ?? null,
    dcValue: context.dc?.value ?? null,
    natural: naturalD20(roll),
    outcome,
    isPhysicalRanged: (context.options ?? []).includes("ranged"),
    isMelee: isMeleeAttackOptions(context.options), // #1887: Shell Block answers a melee attack
    isStrike: isStrikeAttackContext(context),
  };
}

/** #962: Flash of Grandeur's linked effect -- "the attacker is affected by
 * Revealing Light until the end of your next turn": a timed effect on the
 * attacker (origin: the champion) granting the Dazzled condition, which
 * PF2e removes with the effect. Returns whether it was created. */
export async function applyRevealingLight(reactor, attacker, item) {
  try {
    const pack = game.packs?.get?.("pf2e.conditionitems");
    const index = await pack?.getIndex?.();
    const dazzled = Array.from(index ?? []).find((e) => e.name === "Dazzled");
    if (!dazzled) return false;
    const source = withModuleEndsWithCombat({ // #2905: until the end of the champion's next turn (rounds, turn-end)
      name: "Revealing Light (Flash of Grandeur)",
      type: "effect",
      img: item?.img ?? "icons/svg/light.svg",
      system: {
        slug: "effect-revealing-light-flash-of-grandeur",
        description: { value: "<p>Dazzled by Flash of Grandeur's Revealing Light until the end of the champion's next turn.</p>" },
        duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false },
        level: { value: reactor.actor?.level ?? 0 },
        rules: [
          {
            key: "GrantItem",
            uuid: `Compendium.pf2e.conditionitems.Item.${dazzled._id}`,
            onDeleteActions: { grantee: "cascade" },
          },
        ],
        tokenIcon: { show: true },
        traits: { value: [] },
        context: {
          origin: { actor: reactor.actor?.uuid ?? null, token: reactor.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
          target: { actor: attacker.actor?.uuid ?? null, token: attacker.token?.uuid ?? null },
          roll: null,
        },
      },
      flags: { [MODULE_ID]: { championRevealingLight: true } },
    });
    await createCopiesOnEachSegment(attacker, source); // #3489: every segment of a troop attacker (the effect persists; an attack reads the segment it lands on)
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #962: Revealing Light failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * #1030: Iron Command's linked effect -- "your Strikes against [the enemy]
 * deal 1 extra spirit damage until the end of your next turn" (2 at level 9,
 * 3 at 16), whichever option the enemy chose. Created on the champion from
 * the compendium effect with its `TokenMark` bound to the enemy's token (the
 * system's own marked-target rule, the same binding #946/#922 use); if the
 * compendium effect cannot be read, a hand-built equivalent is used. Returns
 * whether the effect was created; never throws.
 */
export async function applyIronCommandExtraDamage(reactor, enemy, item, numbers = null) {
  try {
    const tokenUuid = enemy?.token?.uuid ?? enemy?.token?.document?.uuid;
    if (!tokenUuid || typeof reactor?.actor?.createEmbeddedDocuments !== "function") return false;
    const level = reactor.actor?.system?.details?.level?.value ?? reactor.actor?.level;
    let source = null;
    try {
      // #4189: an NPC's own number and type win over the pack effect's champion level table (it is never read for them)
      const effect = numbers ? null : await fromUuid(CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID);
      const raw = typeof effect?.toObject === "function" ? effect.toObject() : null;
      source = raw ? bindTokenMarkEffect(raw, "champions-extra-damage", tokenUuid) : null;
    } catch {
      source = null;
    }
    if (!source) {
      source = {
        name: "Effect: Iron Command",
        type: "effect",
        img: item?.img ?? "icons/svg/aura.svg",
        system: {
          slug: "effect-iron-command",
          description: { value: "<p>Your Strikes against the commanded enemy deal extra spirit damage until the end of your next turn.</p>" },
          duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false },
          rules: [
            { key: "TokenMark", slug: "iron-command", uuid: tokenUuid },
            {
              key: "FlatModifier",
              selector: "strike-damage",
              damageType: numbers?.type ?? "spirit",
              value: numbers?.extra ?? ironCommandExtraSpiritDamage(level),
              predicate: ["target:mark:iron-command"],
            },
          ],
          tokenIcon: { show: true },
        },
      };
    }
    const doc = withModuleEndsWithCombat({ // #2905: 1 round, turn-end (the pack effect and the hand-built fallback alike)
      ...source,
      system: {
        ...source.system,
        level: { value: Number(level) || 0 },
        context: {
          origin: { actor: reactor.actor?.uuid ?? null, token: reactor.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
          target: { actor: enemy.actor?.uuid ?? null, token: tokenUuid },
          roll: null,
        },
      },
      flags: { ...(source.flags ?? {}), [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), ironCommandEffect: true } },
    });
    delete doc._id;
    await reactor.actor.createEmbeddedDocuments("Item", [doc]);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: Iron Command extra damage effect failed:`, err?.message ?? err);
    return false;
  }
}

/** #1030: the grab record (plus its `grabberId`) holding `ally`, preferring
 * `preferGrabberId`'s own record, or null. */
export function grabHolding(combat, ally, preferGrabberId = null) {
  // #1865: a grabber holds a list of targets; the entry naming `ally` is the one that holds it.
  const grabs = combat?.getFlag?.(MODULE_ID, "grabs");
  if (!grabs || typeof grabs !== "object") return null;
  const entryFor = (grabberId) => grabEntriesOf(combat, grabberId).find((e) => e.targetId === ally.id);
  const preferred = preferGrabberId ? entryFor(preferGrabberId) : null;
  if (preferred) return { ...preferred, grabberId: preferGrabberId };
  for (const grabberId of Object.keys(grabs)) {
    const hit = entryFor(grabberId);
    if (hit) return { ...hit, grabberId };
  }
  return null;
}

export async function applyDamageWithAllyResistanceInner(actor, args, resistance, reduction = 0) {
  // #4159: `reduction` is a fixed total (Defend Our Union): split over the hit's damage types as typed resistances so pf2e's per-instance
  // resistance removes exactly that total. A hit with no readable per-type amounts is one instance: an all-damage resistance of that size is exact.
  const fixed = Number(reduction) > 0 ? Number(reduction) : 0;
  let typed = {};
  if (fixed) {
    const amounts = damageAmountsOf(args?.damage);
    if (Object.keys(amounts).length) typed = allocateReduction(fixed, amounts);
    else resistance = Math.max(Number(resistance) || 0, fixed);
  }
  if ((!resistance && !Object.keys(typed).length) || typeof actor?.createEmbeddedDocuments !== "function") return actor.applyDamage(args); // dmg-reaction: helper the ally resistance funnel
  let ids = [];
  try {
    const created = await actor.createEmbeddedDocuments("Item", [allyResistanceEffectSource(resistance, undefined, typed)]);
    ids = Array.from(created ?? []).map((d) => d?.id).filter(Boolean);
  } catch (err) {
    console.error(`${MODULE_ID} | #962: ally resistance effect failed:`, err?.message ?? err);
  }
  try {
    return await actor.applyDamage(args); // dmg-reaction: helper the ally resistance funnel
  } finally {
    if (ids.length) {
      try {
        await actor.deleteEmbeddedDocuments("Item", ids);
      } catch (err) {
        console.error(`${MODULE_ID} | #962: ally resistance effect cleanup failed:`, err?.message ?? err);
      }
    }
  }
}

/** #931: `findAttackMessageForDamage`, never throwing. */
export function safeFindAttackMessage(message) {
  try {
    return findAttackMessageForDamage(message);
  } catch {
    return null;
  }
}

export function findPendingReactionId(combat, predicate) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  return Object.keys(pending).find((id) => predicate(pending[id])) ?? null;
}

export async function updatePendingReaction(combat, confirmId, changes) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  if (!pending[confirmId]) return;
  await combat.setFlag(MODULE_ID, "pendingReactions", {
    ...pending,
    [confirmId]: { ...pending[confirmId], ...changes },
  });
}

export async function updatePendingReactionMap(combat, confirmId, record) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  await combat.setFlag(MODULE_ID, "pendingReactions", { ...pending, [confirmId]: record });
}

/** #1188: combat end -- close every unresolved soul card of this combat as
 * expired (nothing executes); a no-op for a combat without any. */
export async function expireSoulConfirmsForCombat(combat) {
  const text = game.i18n.localize(SOUL_RESULT_KEYS.expired);
  for (const message of Array.from(game.messages?.contents ?? [])) {
    const card = message?.flags?.[MODULE_ID]?.soulConfirm;
    if (!card || card.combatId !== combat.id || card.resolved) continue;
    try {
      await message.update({
        content: soulConfirmResolvedContent(message.content, text, { esc: soulEsc, t: soulI18n }),
        [`flags.${MODULE_ID}.soulConfirm.resolved`]: true,
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1188: expiring a soul-ability card failed:`, err?.message);
    }
  }
}

export async function computeConePlacements(
  combat,
  casterToken,
  rawOpponents,
  distanceFeet,
  rawAllies = [],
) {
  const scene = combat.scene;
  if (!scene || game.scenes.viewed?.id !== scene.id) return [];
  const gridSize = scene.grid?.size ?? 100;
  const origin = tokenCenter(casterToken, gridSize);

  const templateData = rawOpponents.map((aim) => {
    const aimCenter = tokenCenter(aim.token, gridSize);
    const direction =
      (Math.atan2(aimCenter.y - origin.y, aimCenter.x - origin.x) * 180) /
      Math.PI;
    return {
      t: "cone",
      x: origin.x,
      y: origin.y,
      direction,
      angle: 90,
      distance: distanceFeet,
      hidden: true,
    };
  });
  if (!templateData.length) return [];

  const created = await scene.createEmbeddedDocuments(
    "MeasuredTemplate",
    templateData,
  );
  try {
    return created.map((templateDoc, i) => {
      const canvasObject = canvas.templates?.get(templateDoc.id);
      if (
        canvasObject &&
        !canvasObject.shape &&
        typeof canvasObject._computeShape === "function"
      ) {
        canvasObject.shape = canvasObject._computeShape();
      }
      const shape = canvasObject?.shape ?? null;
      // #4383: a troop is caught per SEGMENT (each of its tokens is tested, #2530/#4242 as for a burst) and the entry names the caught segment tokens, so the executors fan out to one save each.
      const contained = (pool) =>
        shape
          ? pool
              .map((o) => ({ o, caught: areaTokensOf(o).filter((t) => tokenInArea(shape, origin, t, gridSize)) })) // #4256: any square of the creature's space
              .filter(({ caught }) => caught.length)
              .map(({ o, caught }) => caughtEntry(o, caught))
          : [];
      // #915: allies too, for an NPC ability that affects every creature.
      return {
        centerType: "opponent",
        centerId: rawOpponents[i].id,
        affected: withBondedGuardians(contained(rawOpponents), combat, { asEntry: placementEntry }), // #2360
        affectedAllies: withBondedGuardians(contained(rawAllies), combat, { asEntry: placementEntry }),
      };
    });
  } finally {
    await scene.deleteEmbeddedDocuments(
      "MeasuredTemplate",
      created.map((t) => t.id),
    );
  }
}

/**
 * #4383: a placement entry `{ id, name }`, plus `segmentTokenIds` (the ids of the caught segment tokens) when the entry is a troop that has more than one segment token: the
 * area then affects each caught segment with its own save ("make any checks or saves separately for each segment", Troop Defenses). Anything else is the bare entry it always was.
 */
function caughtEntry(o, caughtTokens) {
  const entry = { id: o.id, name: o.name };
  try {
    if (troopTokens(o).length > 1) entry.segmentTokenIds = caughtTokens.map((t) => t.id);
  } catch { /* a pseudo entry: the bare entry */ }
  return entry;
}

/** #4242: the tokens an area tests for a pool entry: a troop's segment tokens, any other entry's own token (none when it has none). */
function areaTokensOf(entry) {
  try {
    return troopTokens(entry);
  } catch {
    return entry?.token ? [entry.token] : [];
  }
}

/**
 * #4242: the per-placement measurement `{ centre, radiusFeet, rows }` (read-only; the placement's `affected` lists do not depend on it). `centre` is the
 * burst origin in scene pixels and its grid cell, `test` names the inclusion test applied; a row is `{ id, name, side, inTemplate, centreFeet, segment? }`: one per token tested, `inTemplate` is
 * whether ANY square of the token's space is in the template (`test`, area-inclusion.mjs; #4256), `centreFeet` the straight-line distance between the two centres in feet, and
 * `segment: { index, count }` on a troop's segment token. Rows: every token in the template plus the 12 nearest outside it, nearest first. Never throws:
 * on any failure the placement just has no `measure`.
 */
function measureOf(origin, radiusFeet, foes, allies, shape, gridSize, gridDistanceFt) {
  try {
    const rows = [];
    for (const [side, pool] of [["foe", foes], ["ally", allies]]) {
      for (const o of pool) {
        const tokens = areaTokensOf(o);
        tokens.forEach((token, index) => {
          const c = tokenCenter(token, gridSize);
          const row = {
            id: o.id, name: o.name, side,
            inTemplate: tokenInArea(shape, origin, token, gridSize),
            centreFeet: Math.round((Math.hypot(c.x - origin.x, c.y - origin.y) / gridSize) * gridDistanceFt),
          };
          if (tokens.length > 1) row.segment = { index: index + 1, count: tokens.length };
          rows.push(row);
        });
      }
    }
    const byDistance = (a, b) => a.centreFeet - b.centreFeet;
    const inside = rows.filter((r) => r.inTemplate).sort(byDistance);
    const outside = rows.filter((r) => !r.inTemplate).sort(byDistance).slice(0, AREA_MEASURE_OUTSIDE_ROWS);
    return {
      centre: { x: origin.x, y: origin.y, gx: Math.floor(origin.x / gridSize), gy: Math.floor(origin.y / gridSize) },
      radiusFeet,
      test: AREA_INCLUSION_TEST,
      rows: [...inside, ...outside].sort(byDistance),
    };
  } catch (err) {
    console.warn(`${MODULE_ID} | #4242: measuring an area placement failed:`, err?.message ?? err);
    return undefined;
  }
}
const AREA_MEASURE_OUTSIDE_ROWS = 12;


/**
 * The real Foundry-computed set of opponents/allies caught by a circular
 * burst/emanation template centered at each of `centers` in turn — the
 * same exact-containment approach `computeConePlacements` already uses for
 * breath-weapon cones, replacing the Chebyshev-square approximation (a
 * burst/emanation's circle vs. its bounding square, whose far diagonal
 * corners a real circle wouldn't reach) #119/#140/#176 all used before
 * (see #150). `centers` carries each candidate placement's own
 * `centerType`/`centerId` (matching the caller's existing placement
 * shape) alongside the real `originToken` to center the template on —
 * `combatant.token` for an emanation's single self-centered placement,
 * each opponent's own token for a burst's per-opponent placements. Same
 * viewed-scene requirement and batch-create/compute/read/delete pattern as
 * `computeConePlacements` — see that function's own comment for why.
 */
export async function computeAreaPlacements(
  combat,
  centers,
  rawOpponents,
  rawAllies,
  radiusFeet,
) {
  const scene = combat.scene;
  if (!scene || game.scenes.viewed?.id !== scene.id || !centers.length)
    return [];
  const gridSize = scene.grid?.size ?? 100;

  const templateData = centers.map((center) => {
    const origin = tokenCenter(center.originToken, gridSize);
    return {
      t: "circle",
      x: origin.x,
      y: origin.y,
      distance: radiusFeet,
      hidden: true,
    };
  });

  const created = await scene.createEmbeddedDocuments(
    "MeasuredTemplate",
    templateData,
  );
  try {
    return created.map((templateDoc, i) => {
      const canvasObject = canvas.templates?.get(templateDoc.id);
      if (
        canvasObject &&
        !canvasObject.shape &&
        typeof canvasObject._computeShape === "function"
      ) {
        canvasObject.shape = canvasObject._computeShape();
      }
      const shape = canvasObject?.shape ?? null;
      const origin = tokenCenter(centers[i].originToken, gridSize);
      // #4242: every token of an entry is tested on its own (a troop's segment tokens; any other entry is its one token), and the entry is in the area
      // when ANY of them has a square in the template -- as creaturesInShapeAt does for a troop (#2530). A non-troop keeps its single-token test.
      const insideTemplate = (token) => tokenInArea(shape, origin, token, gridSize); // #4256: ANY square of the token's space (a Large creature clipped by the edge is in)
      const contained = (pool) =>
        shape
          ? pool
              .map((o) => ({ o, caught: areaTokensOf(o).filter(insideTemplate) }))
              .filter(({ caught }) => caught.length)
              .map(({ o, caught }) => caughtEntry(o, caught)) // #4383: names the caught segment tokens of a troop
          : [];
      const measure = shape ? measureOf(origin, radiusFeet, rawOpponents, rawAllies, shape, gridSize, scene.grid?.distance ?? 5) : undefined;
      return {
        centerType: centers[i].centerType,
        centerId: centers[i].centerId,
        ...(centers[i].centerTokenId ? { centerTokenId: centers[i].centerTokenId } : {}), // #4486
        affected: withBondedGuardians(contained(rawOpponents), combat, { asEntry: placementEntry }), // #2360
        affectedAllies: withBondedGuardians(contained(rawAllies), combat, { asEntry: placementEntry }),
        ...(measure ? { measure } : {}),
      };
    });
  } finally {
    await scene.deleteEmbeddedDocuments(
      "MeasuredTemplate",
      created.map((t) => t.id),
    );
  }
}

/**
 * The raw stored `agentTurnState` flag, but only when it actually belongs to
 * this exact turn — same `combatantId` *and* the same `round`/`turn` the
 * Combat is on right now. `combatantId` alone isn't enough: the same
 * combatant returns to this same check on every one of its future turns, so
 * comparing only `combatantId` can't tell "still mid-turn" from "this
 * combatant's turn again, next round" — which is exactly what left a lone
 * agent-controlled NPC permanently passive from round 2 onward (its
 * exhausted `actionsRemaining: 0` from the previous round kept matching).
 * Returns `null` whenever the stored flag doesn't match, so callers fall
 * back to a fresh state.
 */
export function currentStoredAgentTurnState(combat, combatantId) {
  const stored = combat.getFlag(MODULE_ID, "agentTurnState");
  if (
    stored?.combatantId === combatantId &&
    stored.round === combat.round &&
    stored.turn === combat.turn
  )
    return stored;
  return null;
}

/** #909: this turn's real maneuver eligibility for `actor`, in the plain
 * shape agent-candidates.mjs's buildManeuverVocabulary expects —
 * everything Foundry-specific (skill existence, free hand/weapon trait)
 * is resolved here; that file never touches a real actor document. */
export function computeManeuverAttackerProfile(actor) {
  const profile = {};
  const hasAthletics = !!actor?.skills?.athletics;
  const hasIntimidation = !!actor?.skills?.intimidation;
  // #911: feat-driven size-cap widening (Titan Wrestler) and skill
  // substitution (Sly Disarm) from the curated maneuver-feat table.
  const modifiers = eligibilityModifiers(actorFeatSlugs(actor), {
    athleticsRank: actor?.skills?.athletics?.rank,
    athleticsMod: actor?.skills?.athletics?.mod,
    thieveryMod: actor?.skills?.thievery?.mod,
  });
  for (const slug of MELEE_MANEUVER_SLUGS) {
    profile[slug] = {
      eligible: hasAthletics && hasFreeHandOrManeuverWeapon(actor, slug),
      reachSquares: AGENT_MELEE_REACH_SQUARES,
      skill: modifiers.skill[slug] ?? MANEUVER_DEFS[slug].skill,
      sizeCapSteps: modifiers.sizeCapSteps[slug] ?? 1,
    };
  }
  // #910: Rage -- "You can't use actions with the concentrate trait unless
  // they also have the rage trait"; Demoralize is concentrate, not rage.
  const raging = (actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-rage");
  profile.demoralize = {
    eligible: hasIntimidation && !raging,
    reachSquares: DEMORALIZE_RANGE_SQUARES,
    skill: MANEUVER_DEFS.demoralize.skill,
    sizeCapSteps: 1,
  };
  return profile;
}

/** #909: Demoralize's own 10-minute re-attempt immunity (PF2e RAW: "the
 * target is temporarily immune to your attempts to Demoralize it for 10
 * minutes", regardless of outcome) — tracked as a real worldTime
 * timestamp (reusing #785's game clock) rather than a round count, scoped
 * to this Combat document the same way agentTurnState already is. Returns
 * 0 (never immune) when nothing has been recorded yet for this pair. */
export function getDemoralizeImmunityUntil(combat, attackerId, targetId) {
  return combat.getFlag(MODULE_ID, "demoralizeImmunity")?.[attackerId]?.[targetId] ?? 0;
}

export async function setDemoralizeImmunityUntil(combat, attackerId, targetId, worldTimeExpiry) {
  const current = combat.getFlag(MODULE_ID, "demoralizeImmunity") ?? {};
  await combat.setFlag(MODULE_ID, "demoralizeImmunity", {
    ...current,
    [attackerId]: { ...(current[attackerId] ?? {}), [targetId]: worldTimeExpiry },
  });
}

export function immuneToDemoralize(targetActor) {
  return (targetActor?.attributes?.immunities ?? []).some((i) =>
    DEMORALIZE_BLOCKING_IMMUNITIES.has(i?.type),
  );
}

export const __test__castSpellOf = castSpellOf;

export const __test__isUnsafeSelfEffectForNpc = isUnsafeSelfEffectForNpc;

export function selfEffectFrequencyLabel(frequency) {
  if (!frequency) return null;
  const per = frequency.per ?? "day";
  return `${frequency.max ?? 1}/${FREQUENCY_PER_LABELS[per] ?? per}`;
}

export function featGatingTraits(item) {
  const traits = item.system?.traits?.value ?? [];
  return FEAT_TURN_GATING_TRAITS.filter((t) => traits.includes(t));
}

/** #1935: the one-line GM note (and log line) naming the scene marker an ability needs but the scene lacks. */
export function noteMissingMarker({ slug, sceneName }) {
  console.info(`${MODULE_ID} | #1935: scene ${sceneName ?? ""} has no Scene marker Region "${slug}"; the abilities that need it are not offered`);
  whisperGmContent(`<p>No Scene marker Region "${escHtml(slug)}" in this scene, so the abilities that need it are not offered. Draw a Region over it and give it a Dungeon Crawl Scene Marker behavior with that slug.</p>`).catch(() => {});
}

/** #1686: the held items with the narrow worn-weapon fallback (npc-own-state.mjs withWornMeleeFallback; removable). */
export function ownStateHeldItems(actor) {
  return withWornMeleeFallback(heldItemsOf(actor), Array.from(actor?.items ?? []));
}

/** #934: "under a fear effect" -- a condition/effect carrying the PF2e
 * `fear` trait, or the Frightened condition itself (the fear condition: a
 * creature that is frightened is gripped by fear). */
export function underFearEffect(actor) {
  if (actorHasCondition(actor, "frightened")) return true;
  const items = [...troopConditions(actor), ...(actor?.itemTypes?.effect ?? [])];
  return items.some((i) => (i?.system?.traits?.value ?? []).includes("fear"));
}

/** #1702: each Strike record with whether its target ended defeated and the target's size (read after the Strike). */
export function withKillFacts(combat, records) {
  return (records ?? []).map((r) => {
    if (!r || r.targetId == null) return r;
    const target = combatantById(combat, r.targetId);
    if (!target) return r;
    const hp = target.actor?.system?.attributes?.hp?.value;
    const size = target.actor?.system?.traits?.size?.value;
    return {
      ...r,
      killed: target.isDefeated === true || (typeof hp === "number" && hp <= 0),
      ...(typeof size === "string" && size ? { targetSize: size } : {}),
    };
  });
}

/** #1056: whether `actor` is inside an unexpired `abilityImmunity` window
 * for `slug` (written by applyNpcAllyHeal; compared with world time). */
export function hasAbilityImmunity(actor, slug) {
  const until = actor?.flags?.[MODULE_ID]?.abilityImmunity?.[slug];
  const now = globalThis.game?.time?.worldTime;
  return typeof until === "number" && typeof now === "number" && until > now;
}

/** #1772: a silenced speaker. PF2e has no stock `silenced` condition; a
 * table that adds one (condition or effect slug) is honored. */
export function actorIsSilenced(actor) {
  if (actorHasCondition(actor, "silenced")) return true;
  return (actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "silenced");
}

/**
 * #982: the corpses on the viewed scene `combatant` could feed on with
 * `descriptor` (a parsed corpse ability) RIGHT NOW: adjacent, within the
 * ability's age window of a freshly read `game.time.worldTime` (never cached
 * across a turn -- the vocabulary and the executor each call this), and not
 * already consumed by this creature for this ability when the text says
 * "only once". Youngest first. The eater's own token is never a corpse.
 */
export function eligibleCorpsesFor(combat, combatant, descriptor, slug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const eater = combatant.token?.uuid ?? combatant.actor?.uuid;
  return corpsesNear(Array.from(combat.scene?.tokens ?? []), combatant.token, {
    adjacent: true,
    maxAgeSeconds: descriptor.corpse.maxAgeSeconds,
    now: globalThis.game?.time?.worldTime,
    gridSize,
    gridDistanceFt,
    minSize: descriptor.corpse.minSize ?? null,
    maxSize: descriptor.corpse.maxSize ?? null, // #2301
    claimWindowSeconds: descriptor.corpse.claimWindowSeconds ?? null, // #2301
    requireTraits: descriptor.corpse.requireTraits ?? null,
    orNames: descriptor.corpse.orNames ?? null,
    excludeTraits: descriptor.corpse.excludeTraits ?? null,
    sameSpace: !!descriptor.corpse.sameSpace,
    allowNonFlesh: !!descriptor.corpse.allowNonFlesh,
    helpedKillBy: descriptor.corpse.helpedKillBySelf ? combatant.id : null, // #2088
  }).filter((c) => c.tokenId !== combatant.token?.id && !(descriptor.corpse.oncePerCorpse && isConsumedBy(c.record, eater, slug)) && (!descriptor.corpse.foeOnly || isFoeCorpse(combat, combatant, c)));
}

/** #1188: the live soul-ability world settings, read through `game.settings`
 * (a missing or unregistered setting reads as `automatic` / 120 s). */
export const soulSetting = (key) => globalThis.game?.settings?.get?.(MODULE_ID, key);

/** #1063: best-effort removal of an actor's infusion flag and its corpse
 * token's marker. Never throws. */
export async function clearInfusion(actor, scene, tokenId) {
  try {
    await clearFlag(actor, MODULE_ID, INFUSED_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1063: clearing the infusion flag failed:`, err?.message);
  }
  try {
    const token = tokenId ? Array.from(scene?.tokens ?? []).find((t) => t.id === tokenId) : null;
    await token?.unsetFlag?.(MODULE_ID, INFUSED_BY_FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1063: clearing the infused corpse marker failed:`, err?.message);
  }
}

/** True when a hazardous-flagged Region covers the centre of the cell block
 * `member`'s footprint would occupy anchored at `cell`. Read only. */
export function hazardousRegionAt(combat, cell, member) {
  const scene = combat.scene;
  const gridSize = scene?.grid?.size ?? 100;
  const fp = footprint(member.token, gridSize);
  const elevation = member.token?.elevation ?? 0;
  const point = { x: cell.gx * gridSize + (fp.gw * gridSize) / 2, y: cell.gy * gridSize + (fp.gh * gridSize) / 2, elevation };
  return Array.from(scene?.regions?.contents ?? scene?.regions ?? []).some(
    (region) => region?.getFlag?.(MODULE_ID, "hazardous") && region.testPoint?.(point),
  );
}

/** Names of the untriggered trap hazards (#753) whose footprint overlaps the
 * cells `member` would occupy anchored at `cell`. Read only. */
export function untriggeredTrapNamesAt(combat, cell, member) {
  const scene = combat.scene;
  const gridSize = scene?.grid?.size ?? 100;
  const fp = footprint(member.token, gridSize);
  const rect = { gx: cell.gx, gy: cell.gy, gw: fp.gw, gh: fp.gh };
  const names = [];
  for (const t of Array.from(scene?.tokens?.contents ?? scene?.tokens ?? [])) {
    if (!t?.getFlag?.(MODULE_ID, "trapHazard")) continue;
    if (t.actor?.getFlag?.(MODULE_ID, "trapTriggered")) continue;
    if (overlaps(rect, footprint(t, gridSize))) names.push(t.name ?? t.actor?.name ?? "a trap");
  }
  return names;
}

/** The token-flag marker of a creature held by Solidify Mist, or null. */
export function mistMarkerOf(tokenOrCombatant) {
  const token = tokenOrCombatant?.token ?? tokenOrCombatant;
  const doc = token?.document ?? token;
  return doc?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null;
}

/** Frees a creature from Solidify Mist: removes Immobilized (#3988: or Restrained, when the marker says that is what holds it) and the marker. */
export async function freeFromMist(combat, tokenOrCombatant) {
  const token = tokenOrCombatant?.token ?? tokenOrCombatant;
  const doc = token?.document ?? token;
  const actor = tokenOrCombatant?.actor ?? doc?.actor;
  const held = doc?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER)?.condition === "restrained" ? "restrained" : "immobilized";
  await actor?.decreaseCondition?.(held, { forceRemove: true });
  await doc?.unsetFlag?.(MODULE_ID, SOLIDIFY_MARKER);
}

/** The token-flag marker of a creature held by an Entangling Rune, or null. */
export function runeMarkerOf(tokenOrCombatant) {
  const token = tokenOrCombatant?.token ?? tokenOrCombatant;
  const doc = token?.document ?? token;
  return doc?.getFlag?.(MODULE_ID, RUNE_MARKER) ?? null;
}

/** Frees a creature held by a rune: removes Immobilized (tolerating its
 * absence) and the marker. */
export async function freeFromRuneHold(tokenOrCombatant) {
  const token = tokenOrCombatant?.token ?? tokenOrCombatant;
  const doc = token?.document ?? token;
  const actor = tokenOrCombatant?.actor ?? doc?.actor;
  try {
    await actor?.decreaseCondition?.("immobilized", { forceRemove: true });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1611: removing Immobilized from a rune hold failed:`, err?.message);
  }
  await doc?.unsetFlag?.(MODULE_ID, RUNE_MARKER);
}

/** #1611: the live context of a rune event -- the combat, the dragon's
 * combatant (or, once it is gone, a stand-in over its actor), the triggering
 * creature's combatant and the ability's item and descriptor; null when any
 * piece cannot be resolved. */
export function resolveRuneContext({ rune, tokenDocument }) {
  const combat = game.combat ?? null;
  if (!combat) return null;
  const target = combatantForToken(combat, tokenDocument); // #3495: any troop segment
  if (!target?.actor) return null;
  let source = Array.from(combat.combatants ?? []).find((c) => c.tokenId === rune.sourceTokenId || c.token?.id === rune.sourceTokenId || c.id === rune.sourceCombatantId);
  let actor = source?.actor ?? game.actors?.get?.(rune.sourceActorId) ?? null;
  const item = actorActionItems(actor).find((i) => i.id === rune.itemId) ?? null;
  const descriptor = item ? parseSaveAbility(item) : null;
  if (!item || descriptor?.areaMove?.kind !== "entanglingRune") return null;
  source = source ?? { id: rune.sourceCombatantId ?? null, name: actor?.name ?? "The rune", actor, combat };
  return { combat, source, target, item, descriptor };
}

export const RUNE_SOCKET = `module.${MODULE_ID}`;

/** The token as interactRemoveRune reads it: { center, sizePx }. */
export function runeTokenView(tokenDoc, gridSize) {
  if (!tokenDoc) return null;
  return { center: tokenCenter(tokenDoc, gridSize), sizePx: (tokenDoc.width ?? 1) * gridSize };
}

export function hasStratagemStrike(actor) {
  return (actor?.system?.actions ?? []).some((a) => {
    if (a.type !== "strike" || a.ready === false) return false;
    const traits = a.item?.system?.traits?.value ?? [];
    if (traits.includes("agile") || traits.includes("finesse")) return true;
    return !isMeleeStrikeAction(a) && !traits.some((t) => String(t).startsWith("thrown"));
  });
}

/** #1046: any ready Strike (a toggleable marked effect's Strike beneficiary;
 * unlike hasStratagemStrike, an ordinary melee weapon qualifies). */
export function hasAnyReadyStrike(actor) {
  return (actor?.system?.actions ?? []).some((a) => strikeUsable(a));
}

/** #947: whether ready strike `action` may make a `strikePlus` feat's
 * Strike: a melee Strike when the feat says "melee Strike"; Resounding
 * Blow's "wielding a melee weapon that deals bludgeoning damage" -- a held
 * melee weapon (not an unarmed attack) whose damage type is that one; and a
 * finisher's "weapons that deal additional damage with precise strike" --
 * an agile or finesse melee attack (Precise Strike's own predicate). */
export function targetedStrikeActionAllowed(action, descriptor) {
  if (action?.type !== "strike" || action.ready === false) return false;
  if (descriptor.params.melee && !isMeleeStrikeAction(action)) return false;
  const weapon = descriptor.requirements?.weapon;
  if (weapon) {
    if (!isMeleeStrikeAction(action) || !isMeleeWeaponStrike(action)) return false;
    if (action.item?.system?.equipped?.carryType !== "held") return false;
    if (action.item?.system?.damage?.damageType !== weapon.damageType) return false;
  }
  if ((descriptor.traits ?? []).includes("finisher")) {
    if (!isMeleeStrikeAction(action)) return false;
    const traits = action.item?.system?.traits?.value ?? [];
    if (!traits.includes("agile") && !traits.includes("finesse")) return false;
  }
  return true;
}

/**
 * #1390: executes a Reload candidate. Everything is re-read now: the weapon must
 * still be wielded, loadable with an empty chamber, cost what was offered, and
 * the actor must still carry ammunition; otherwise `{ performed: false }` and
 * nothing is spent. The round goes in through the weapon's own `attach` (which
 * also takes it off the ammo stack), one chamber per call.
 */
export async function executeReload(combat, combatant, candidate) {
  const noop = { performed: false };
  try {
    const actor = combatant?.actor;
    // #2744: an NPC's stat-block pistol is reloaded from its ammo stack and counted by the module.
    const statBlock = actor?.type === "npc" ? npcFirearmById(actor, candidate?.weaponId) : null;
    if (statBlock) {
      if (reloadCost(statBlock) !== candidate.cost || !(await reloadNpcFirearm(actor, statBlock))) return noop;
      return { performed: true, attacks: 0, results: [], gmNote: null, text: `Reloaded the ${statBlock.name}`, tone: "success" };
    }
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate?.weaponId);
    // #1876: the Interact that clears a misfire's jam (the weapon can be reloaded and fired again afterwards).
    if (candidate?.clearJam) {
      if (!weapon || !isJammed(weapon) || weapon.isBroken === true || candidate.cost !== 1) return noop;
      await weapon.setFlag(MODULE_ID, JAMMED_FLAG, false);
      return { performed: true, attacks: 0, results: [], gmNote: null, text: `Cleared the jam in the ${weapon.name}`, tone: "success" };
    }
    if (!weapon || !hasEmptyChamber(weapon) || !firearmFunctional(weapon)) return noop;
    const cost = reloadCost(weapon);
    if (cost === null || cost < 1 || cost !== candidate.cost) return noop;
    const ammo = findReloadAmmo(actor, weapon);
    if (!ammo) return noop;
    await weapon.attach(ammo, { quantity: 1, stack: true });
    return { performed: true, attacks: 0, results: [], gmNote: null, text: `Reloaded the ${weapon.name}`, tone: "success" };
  } catch (err) {
    console.warn("#1390: reload failed:", err?.message ?? err);
    return noop;
  }
}

/** #1879: a Gunslinger who owns Headshot remembers each hit it damages a creature with, per weapon, for a minute
 * (the creature event log keeps only two turns). `records` are the Strike records of the executed candidate; a hit
 * not marked `damaged: false` counts. The weapon is the Strike's slug (two identical weapons share it). Never throws. */
export async function rememberHeadshotDamage(combatant, records) {
  try {
    const actor = combatant?.actor;
    if (!hasHeadshotFeat(actor) || typeof actor.setFlag !== "function") return;
    const worldTime = globalThis.game?.time?.worldTime ?? 0;
    let memory = headshotMemoryFromFlag(actor.getFlag?.(MODULE_ID, HEADSHOT_MEMORY_FLAG));
    let changed = false;
    for (const r of records ?? []) {
      if (!r || !HIT_TONES.has(r.outcome) || r.damaged === false || !r.slug || !r.targetId) continue;
      memory = rememberDamage(memory, { targetId: r.targetId, weaponKey: r.slug, worldTime });
      changed = true;
    }
    if (changed) await actor.setFlag(MODULE_ID, HEADSHOT_MEMORY_FLAG, headshotMemoryToFlag(memory));
  } catch (err) {
    console.warn(`${MODULE_ID} | #1879: recording the Headshot memory failed:`, err?.message ?? err);
  }
}

export const gunslingerBaseHolds = (feat, baseHolds) => (p) =>
  p?.type === "wielding" && GUNSLINGER_OWN_REQUIREMENT[feat.kind] === p.name ? true : baseHolds(p);

/** #1857: `{ descriptor, element, rank }` when Elemental Transformation (`item`) may be used by `actor` now, else null:
 * its gate is deactivated, it has exactly one kinetic element, the heightened rank reaches the spell's own rank, and
 * it is neither in a #1077 form nor already in Elemental Form (no stacking). Never throws. */
export function elementalTransformationNow(actor, item) {
  try {
    const descriptor = parseTargetedFeat(item);
    if (descriptor?.shape !== "spellEffectSelf" || !kineticImpulseRequirementsHold(actor, descriptor)) return null;
    if (currentForm(actor) || (actor.itemTypes?.effect ?? []).some((e) => e?.slug === "spell-effect-elemental-form")) return null;
    const plan = elementalTransformationPlan(kineticState(actor), actor.level);
    return plan ? { descriptor, ...plan } : null;
  } catch {
    return null;
  }
}

export function targetedActionUsable(actor, item, descriptor, turnState) {
  if (descriptor.cost > (turnState?.actionsRemaining ?? 0)) return false;
  if (item.system?.frequency && !isFrequencyAvailable(item, globalThis.game?.time?.worldTime)) return false; // #3338: an hourly use that has come due is available again
  if (hasUnresolvedChoiceSet(item)) return false;
  const traits = descriptor.traits ?? [];
  const raging = (actor.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-rage");
  if (traits.includes("rage") && !raging) return false;
  if (raging && traits.includes("concentrate") && !traits.includes("rage")) return false;
  if (traits.includes("finisher")) {
    if (turnState?.finisherUsed || !actorHasPanache(actor) || !finisherRollOption(item)) return false;
  }
  if (traits.includes("press") && !((turnState?.mapIncrement ?? 0) > 0)) return false;
  if (descriptor.shape === "targetEffect") {
    if (typeof actor.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return false;
  }
  return true;
}

/** #947: the sense a `targetEffect` with a visual-or-auditory trait choice
 * uses against `targetActor` -- visual unless it's blinded, else auditory
 * unless it's deafened; null when it can perceive neither. */
export function senseTraitAgainst(targetActor) {
  if (!actorHasCondition(targetActor, "blinded")) return "visual";
  if (!actorIsDeafened(targetActor)) return "auditory";
  return null;
}

/** #947: this actor's active agent-created targetEffect marks from `item`,
 * by marked token uuid. */
export function targetEffectMarkedTokens(actor, item) {
  return (actor.itemTypes?.effect ?? [])
    .filter((e) => e?.flags?.[MODULE_ID]?.targetedActionItemId === item.id)
    .map((e) => e.flags[MODULE_ID].markTargetTokenUuid)
    .filter(Boolean);
}

export function readyMeleeStrikeActions(actor) {
  return (actor?.system?.actions ?? []).filter(
    (a) => strikeUsable(a) && isMeleeStrikeAction(a),
  );
}

/** #1772: Bellowing Command's restricted Quickened. A fresh turn state for a
 * combatant carrying a `restrictedQuickened` effect for the current round
 * gains one restricted extra action (count 1, `restrictTo`) that lapses at the
 * end of that turn. Effects for any other round are ignored, so it seeds the
 * ally's one next turn and never again. #1967: a `recurring` flag seeds every
 * turn it exists, with `restrictToActions` (names) when it carries them. Pure: returns a new state. */
export function seedRestrictedExtraActions(combat, combatantId, turnState) {
  const combatant = Array.from(combat.combatants ?? []).find((c) => c.id === combatantId);
  const seeded = [];
  for (const effect of combatant?.actor?.itemTypes?.effect ?? []) {
    const flag = effect?.flags?.[MODULE_ID]?.restrictedQuickened;
    // #1967: a `recurring` flag (Chaotic Spawning, a 1-minute effect) seeds on every turn while the effect exists
    // and may name the abilities the extra action is limited to; a one-shot flag seeds only in its own round.
    if (!flag || (flag.recurring !== true && flag.round !== combat.round)) continue;
    seeded.push({
      count: 1,
      restrictTo: [...(flag.restrictTo ?? [])],
      ...(Array.isArray(flag.restrictToActions) && flag.restrictToActions.length ? { restrictToActions: [...flag.restrictToActions] } : {}),
      expiresAt: { round: combat.round, turn: combat.turn },
    });
  }
  if (!seeded.length) return turnState;
  // #2960: several sources are ONE extra action (Quickened: any single action allowed by any of the effects); one source is unchanged.
  return { ...turnState, extraGranted: true, extraActions: [...(turnState.extraActions ?? []), ...mergeExtraActionSeeds(seeded)] }; // #3972: the turn has had its extra action
}

/** Corrects `token`'s own stored position to its nearest grid cell if it
 * isn't already exactly grid-aligned -- #86: a token can end up off-grid
 * (visibly straddling four grid squares) for reasons entirely outside this
 * module's own movement math, e.g. a manual, unsnapped drag in Foundry's own
 * UI. Every mover function below has at least one early-return path
 * (already in range, no speed, no path, no valid waypoint) that only ever
 * *reads* the mover/target's current position to decide whether to act, and
 * previously left that position completely untouched otherwise -- silently
 * preserving a pre-existing off-grid position for the rest of that
 * combatant's turns, since nothing else in this module ever re-validates a
 * token it isn't actively moving. Called unconditionally, before any of
 * those early returns can fire, so a bad existing position gets corrected
 * even on a turn that otherwise wouldn't move the token at all. A no-op (no
 * `move` call) when the token is already aligned -- overwhelmingly the
 * common case -- so this never adds a second write alongside a real move's
 * own single write. */
export async function snapTokenToGrid(token, gridSize) {
  const cell = tokenCell(token, gridSize);
  const snappedX = cell.gx * gridSize;
  const snappedY = cell.gy * gridSize;
  if (token.x !== snappedX || token.y !== snappedY) {
    // #141: Foundry v14 runs every TokenDocument#update({x,y}) through its own
    // movement pipeline, which re-checks wall collisions on the straight-line
    // path even for a scripted update -- if that line clips a wall, Foundry
    // silently substitutes a quarter-cell "collision waypoint" instead of the
    // exact cell requested. This module already does its own wall-aware
    // pathfinding before ever calling update(), so that check is redundant
    // and is the actual mechanism putting tokens off-grid. Foundry's
    // `displace` movement action (walls: null) bypasses it -- same fix as
    // dungeon-follow.mjs's #87/PR #407, ported here for combat movement's
    // own four call sites. #631: originally passed the deprecated update
    // option { teleport: true } (which maps to `displace`); now
    // token.move({ action: "displace" }), whose per-call action does not
    // persist movementAction on the document.
    await token.move({ x: snappedX, y: snappedY, action: "displace" });
  }
}

/**
 * Whether `attackerToken` has a clear, wall-unobstructed straight line to
 * `targetToken` — #91: ranged Strikes and ranged/area spells were
 * targetable purely by grid distance, with no wall/door check at all, so a
 * target in an entirely different room (behind a solid wall) could be hit.
 * Grid/edge-based rather than Foundry's own canvas vision primitives
 * (`canvas.walls`, `canvas.effects.visibility`) deliberately: those depend
 * on a live, rendered canvas, which isn't guaranteed to exist on whichever
 * client executes a relay-driven, GM-less agent turn (no human necessarily
 * looking at that scene) — the same reasoning pathfinding.mjs's own
 * docblock already gives for why movement pathing here is
 * Foundry-canvas-decoupled, not just Scene-document-decoupled. Reuses
 * `sceneWallBlockedEdges`'s own wall-lookup, so a wall or door blocks a
 * shot exactly the same way it already blocks movement, including
 * `wallBlocksMovement`'s existing open-door exception (an open door, reveal
 * door or otherwise, never blocks — the module's own
 * `dungeonRevealDoorForSlot`/`dungeonDoorToSlot` flags are irrelevant to
 * this, same as they already are for movement, since `wallBlocksMovement`
 * only ever consults the native `door`/`ds` fields).
 */
export function hasLineOfSight(combat, attackerToken, targetToken) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const isBlocked = sceneWallBlockedEdges(combat);
  const start = tokenCell(attackerToken, gridSize);
  const goal = tokenCell(targetToken, gridSize);
  return sightLineClear(start, goal, isBlocked);
}

/**
 * #4534: whether combatant `a` has line of sight to combatant `b` from ANY segment of either (Troop Defenses, NPC Core p.231: measure line of sight from any segment);
 * a non-troop, or a per-segment view, is its one token, so this is `hasLineOfSight(combat, a.token, b.token)` for them.
 */
export function combatantsSee(combat, a, b) {
  return anySegmentSees(a, b, (ta, tb) => hasLineOfSight(combat, ta, tb));
}

/** #3021: whether the #554 overlap diagnostic may post its GM chat card (world setting `debugMoveOverlap`, default off; unreadable = off). */
function moveOverlapCardsEnabled() {
  try {
    return globalThis.game?.settings?.get?.(MODULE_ID, "debugMoveOverlap") === true;
  } catch {
    return false;
  }
}

/**
 * #554 DIAGNOSTIC ONLY: after a hop-walk finishes, re-reads the mover's live
 * final footprint and every other still-alive combatant's live footprint,
 * and -- only if the mover ended on top of someone -- logs a console warning
 * and whispers the GM one chat message carrying everything needed to
 * reconstruct how it happened (the planned path/steps, the occupants
 * snapshot the move used vs. the live footprints, whether the token ended
 * where the plan said it would). Emits nothing at all for a normal move.
 * Never alters movement: it only reads, and any error inside is swallowed so
 * it can never throw into the caller's move. `combatant` is whichever
 * combatant's token was moved (the pushed target, for pushTokenAway).
 */
export async function reportMoveOverlap({
  combat,
  combatant,
  kind,
  posture = null,
  targetCombatant = null,
  startCell,
  goalCell,
  path,
  steps,
  occupantsSnapshot,
  speedSquares,
  stopWithin,
  gridSize,
  extra = null,
}) {
  try {
    // #1972: a form that shares squares ends its moves on other creatures on purpose; nothing to report.
    if (formSharesSpaces(combatant?.actor)) return false;
    const grid = gridSize ?? combat.scene?.grid?.size ?? 100;
    const mine = footprint(combatant.token, grid);
    const partners = new Set([...mountPartnerIds(combatant), ...unitedPartnerIds(combat, combatant)]); // #1069; #3985: a united pair may share a space
    const liveOthers = combat.combatants
      .filter((c) => c.id !== combatant.id && c.token && !partners.has(c.id))
      .map((c) => {
        const fp = footprint(c.token, grid);
        return {
          id: c.id,
          name: c.name ?? c.token?.name ?? null,
          x: c.token.x,
          y: c.token.y,
          cell: { gx: fp.gx, gy: fp.gy },
          disposition: sideCombatant(combat, c).token.disposition, // #3289
          isDefeated: !!c.isDefeated,
          width: c.token.width,
          height: c.token.height,
          fp,
        };
      });
    const hit = liveOthers.filter((o) => !o.isDefeated && overlaps(mine, o.fp));
    if (!hit.length) return false;

    const key = (f) => `${f.gx},${f.gy},${f.gw},${f.gh}`;
    const liveAliveKeys = liveOthers
      .filter((o) => !o.isDefeated)
      .map((o) => key(o.fp))
      .sort();
    const snapKeys = (occupantsSnapshot ?? []).map(key).sort();
    const occupantsChanged =
      JSON.stringify(liveAliveKeys) !== JSON.stringify(snapKeys);
    const lastStep = steps?.[steps.length - 1];
    const finalCellWasPlanned =
      !!lastStep && lastStep.gx === mine.gx && lastStep.gy === mine.gy;
    const cells = (list) => (list ?? []).map((c) => ({ gx: c.gx, gy: c.gy }));
    const payload = {
      kind,
      posture,
      mover: {
        id: combatant.id,
        name: combatant.name ?? combatant.token?.name ?? null,
        disposition: sideCombatant(combat, combatant).token.disposition, // #3289
        width: combatant.token.width,
        height: combatant.token.height,
      },
      startCell,
      goalCell,
      targetId: targetCombatant?.id ?? null,
      speedSquares,
      stopWithin,
      path: cells(path),
      steps: cells(steps),
      liveFinalCell: { gx: mine.gx, gy: mine.gy },
      overlapped: hit.map((o) => ({ id: o.id, name: o.name, cell: o.cell })),
      occupantsSnapshot: (occupantsSnapshot ?? []).map((f) => ({ ...f })),
      liveOthers: liveOthers.map(({ fp, ...rest }) => rest),
      occupantsChanged,
      finalCellWasPlanned,
      round: combat.round ?? null,
      turn: combat.turn ?? null,
      moduleVersion: game.modules?.get?.(MODULE_ID)?.version ?? null,
      ...(extra ?? {}),
    };
    console.warn(
      "pf2e-dungeon-crawl | move ended overlapping a combatant",
      payload,
    );
    // #3021: the chat card is a debug aid behind a world setting (default off); the console.warn above always stays.
    if (!moveOverlapCardsEnabled()) return true;
    const esc = (t) =>
      String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const moverName = payload.mover.name ?? payload.mover.id;
    const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    await ChatMessage.create({
      content:
        `<p>Diagnostic #554: ${esc(moverName)} ended its ${esc(kind)} on ` +
        `${esc(hit[0].name ?? hit[0].id)}'s square</p>` +
        `<details><summary>Payload</summary><pre>${esc(
          JSON.stringify(payload, null, 2),
        )}</pre></details>`,
      whisper: gmIds,
    });
    return true;
  } catch (err) {
    console.debug("pf2e-dungeon-crawl | reportMoveOverlap failed", err);
    return false;
  }
}

/**
 * Walks up to `speedSquares` steps of `path` (a findPath result, `path[0]`
 * === the mover's own current cell), stopping early once within
 * `stopWithinSquares` (Chebyshev) of `targetCell` — the same "don't
 * overshoot into melee range" clamp this module has always applied, now
 * checked per-waypoint against a possibly-curved route instead of computed
 * once for a straight line. `stopWithinSquares` of `0` (retreat's case)
 * never stops early; only the speed budget and the path's own length do.
 * `occupantFootprints` (#27) is every other combatant's footprint the mover
 * must never end its own movement on top of, ally or hostile — passing
 * through one of these cells on the way further along the path is still
 * fine, so a waypoint sitting on one is simply skipped as a candidate stop
 * rather than treated as blocking the route. Returns `{cell, steps}` —
 * `cell` is the destination {gx, gy} actually reached, `steps` is every
 * intermediate cell from the mover's own current cell up to and including
 * `cell`, in travel order — or `null` if the mover shouldn't move at all
 * (no path, or every waypoint is within the stop distance already or
 * occupied).
 */
export function walkPath(
  path,
  targetCell,
  speedSquares,
  stopWithinSquares,
  occupantFootprints = [],
  moverFootprint = { gw: 1, gh: 1 },
  cellCost = undefined,
) {
  let stepIndex = 0;
  // #973: with a cost function the budget is in cost units (difficult terrain
  // eats extra); without one every step costs 1, exactly as before.
  let spent = 0;
  for (let i = 1; i < path.length && (cellCost ? true : i <= speedSquares); i += 1) {
    if (cellCost) {
      spent += stepCostOf(cellCost, path[i]);
      if (spent > speedSquares) break;
    }
    if (stopWithinSquares > 0) {
      const remaining = Math.max(
        Math.abs(path[i].gx - targetCell.gx),
        Math.abs(path[i].gy - targetCell.gy),
      );
      if (remaining < stopWithinSquares) break;
    }
    // #27: still allowed to pass through this cell (e.g. an ally's square)
    // on the way further along the path, but it never becomes the mover's
    // own final resting cell — only record it as a candidate stop if it's
    // unoccupied.
    if (!cellOccupied(path[i], occupantFootprints, moverFootprint)) {
      stepIndex = i;
    }
  }
  return stepIndex > 0
    ? { cell: path[stepIndex], steps: path.slice(1, stepIndex + 1) }
    : null;
}

/**
 * #606: fallback landing for an approach when `walkPath` found nothing on
 * the single shortest path (its penultimate cells were all held by allies,
 * e.g. a party member standing just inside a doorway, so the one A* route
 * had no unoccupied cell to stop on). Searches every cell within
 * `speedSquares` for an unoccupied one strictly closer to `targetCell` than
 * `start` (and not inside the `stopWithinSquares` clamp), reachable by a real
 * wall/hostile-aware path no longer than the speed budget (passing THROUGH
 * allies is still fine). Prefers the cell nearest the target, then the
 * shortest walk. Returns `{cell, steps}` like walkPath, or `null`.
 */
export function fallbackLanding(
  start,
  targetCell,
  speedSquares,
  stopWithinSquares,
  isBlocked,
  bounds,
  occupantFootprints,
  moverFootprint = { gw: 1, gh: 1 },
  cellCost = undefined,
) {
  const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
  const startDist = cheb(start, targetCell);
  const candidates = [];
  for (let dx = -speedSquares; dx <= speedSquares; dx += 1) {
    for (let dy = -speedSquares; dy <= speedSquares; dy += 1) {
      if (dx === 0 && dy === 0) continue;
      const cell = { gx: start.gx + dx, gy: start.gy + dy };
      const d = cheb(cell, targetCell);
      if (d >= startDist) continue;
      if (stopWithinSquares > 0 && d < stopWithinSquares) continue;
      if (cellOccupied(cell, occupantFootprints, moverFootprint)) continue;
      candidates.push({ cell, d, walk: Math.max(Math.abs(dx), Math.abs(dy)) });
    }
  }
  candidates.sort((a, b) => a.d - b.d || a.walk - b.walk);
  for (const { cell } of candidates) {
    const path = findPath(
      start,
      cell,
      (a, b) =>
        (b.gx === targetCell.gx && b.gy === targetCell.gy) || isBlocked(a, b),
      bounds,
      2000,
      moverFootprint,
      cellCost,
    );
    // The approach's own target square is exempt from hostile blocking (so
    // findPath can reach it); a walk must still never pass through it.
    if (
      path &&
      path.length > 1 &&
      pathCost(path, cellCost) <= speedSquares &&
      !path.some((p) => p.gx === targetCell.gx && p.gy === targetCell.gy)
    )
      return { cell, steps: path.slice(1) };
  }
  return null;
}

export async function walkStepsOnTerrainBare(combat, mover, steps, gridSize) {
  const token = mover.token;
  let ctx = null;
  try {
    if ((Number(token?.elevation) || 0) <= 0) ctx = makeTerrainContext(combat?.scene, gridSize);
  } catch {
    ctx = null;
  }
  const unevenAt = (cell) => {
    if (!ctx || !cell) return null;
    try {
      return unevenZoneFor(ctx.at(cell, 0, "land"), { mode: "land", tokenId: token?.id ?? null });
    } catch {
      return null;
    }
  };
  if (!steps.some(unevenAt)) {
    await walkTokenThroughSteps(token, steps, gridSize);
    return { stopped: false };
  }
  const actor = mover.actor;
  return walkStepsBalanced(
    steps,
    {
      unevenAt,
      walk: (cells) => walkTokenThroughSteps(token, cells, gridSize),
      rollBalance: async (dc) => {
        const roll = await withDialogsSuppressed(() => rollStatisticForActor(actor, "skill:acrobatics", { dc: { value: dc }, createMessage: true })); // #2863
        const degree = roll?.degreeOfSuccess;
        return degree != null ? ["criticalFailure", "failure", "success", "criticalSuccess"][degree] : "failure";
      },
      hasOffGuard: () => actorHasCondition(actor, "off-guard"),
      addOffGuard: async () => {
        await actor.increaseCondition("off-guard");
        balanceOffGuard.add(actor);
      },
      removeOffGuard: async () => {
        if (!balanceOffGuard.has(actor)) return;
        balanceOffGuard.delete(actor);
        await actor.decreaseCondition("off-guard");
      },
      fallProne: () => actor.increaseCondition("prone"),
      note: (text) =>
        ChatMessage.create({ content: `<p><strong>${foundry.utils.escapeHTML?.(mover.name ?? "A creature") ?? mover.name}</strong> ${text}.</p>`, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }),
    },
    { startUneven: !!unevenAt(tokenCell(token, gridSize)) },
  );
}

export function deathHandledRounds(combat, combatantId) {
  const key = `${combat.id}:${combatantId}`;
  let rounds = deathReactionsHandled.get(key);
  if (!rounds) {
    rounds = new Set(combat.getFlag?.(MODULE_ID, "deathReactionHandled")?.[combatantId] ?? []);
    deathReactionsHandled.set(key, rounds);
  }
  return rounds;
}

/** #959: Self-Destruct's first half -- records the pending blast (the
 * creature is defeated as normal; the explosion fires at the start of what
 * would have been its next turn unless an adjacent creature cancels it). */
export async function executeSelfDestructSetup(combat, reactor, ctx) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const pending = combat.getFlag(MODULE_ID, "pendingBlasts") ?? [];
  await combat.setFlag(MODULE_ID, "pendingBlasts", [
    ...pending,
    {
      id: foundry.utils.randomID(),
      reactorId: reactor.id,
      reactorName: reactor.name,
      rect: squareRect(reactor.token, gridSize),
      feetPerSquare: combat.scene?.grid?.distance ?? 5,
      detonateAt: nextTurnStartOf(combat, reactor.id),
      params: ctx.params,
    },
  ]);
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.SelfDestructStartChat", {
      name: esc(reactor.name),
      statistic: esc(ctx.params.cancel.statistic),
      dc: ctx.params.cancel.dc,
    }),
  });
  return { blastPending: true };
}

/**
 * #1872: Sustaining Steel, a free action after a spell-slot cast (no reaction spent). Re-plans against the live actor, heals
 * the rank (double in Arcane Cascade; the system clamps at maximum HP) through `applyDamage` with a negative amount, ends
 * persistent vitality and void damage with no check after a vitality or void spell, and otherwise rolls one flat check per
 * persistent void condition at that condition's own DC. The heal and the persistent step are independent.
 */
export function executeSustainingSteel(...args) { return withModuleRoll(() => executeSustainingSteelMarked(...args)); } // #2543: the marker for the human-combat-sound hook
async function executeSustainingSteelMarked(combat, { reactor, ctx }) {
  const actor = reactor.actor;
  const plan = sustainingSteelPlan({ actor, item: ctx.item, spell: ctx.spell, rank: ctx.spellRank, slotCast: ctx.slotCast === true });
  if (!plan) return { performed: false };
  const notes = [];
  let acted = false;
  const hp = actor.system?.attributes?.hp;
  const room = typeof hp?.value === "number" && typeof hp?.max === "number" ? hp.max - hp.value : 0;
  const heal = Math.min(plan.heal, room);
  if (heal > 0) {
    try {
      await actor.applyDamage(healApplyArgs({ amount: heal, token: reactor.token, item: ctx.item })); // dmg-reaction: heal Sustaining Steel heal
      const after = actor.system?.attributes?.hp?.value;
      const healed = typeof after === "number" && after !== hp.value ? Math.max(0, after - hp.value) : heal;
      if (healed > 0) {
        acted = true;
        notes.push(`regains ${healed} HP${plan.doubled ? " (Arcane Cascade)" : ""}`);
        playHealSound();
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1872: Sustaining Steel healing failed:`, err?.message ?? err);
    }
  }
  try {
    if (plan.persistent.autoTypes.length) {
      const ending = persistentConditions(actor, plan.persistent.autoTypes);
      if (ending.length) {
        await actor.deleteEmbeddedDocuments("Item", ending.map((c) => c.id));
        acted = true;
        notes.push(`persistent ${[...new Set(ending.map((c) => c.system.persistent.damageType))].join(" and ")} damage ends`);
      }
    } else {
      for (const condition of persistentConditions(actor, plan.persistent.rollTypes)) {
        const r = await rollPersistentRecovery(actor, condition, ctx.item.name);
        acted = true;
        notes.push(`flat check ${r.total} vs DC ${r.dc}: ${r.removed ? "persistent void damage ends" : "persistent void damage continues"}`);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1872: Sustaining Steel persistent step failed:`, err?.message ?? err);
  }
  if (!acted) return { performed: false };
  await postNpcSelfUsage(ctx.item);
  return { performed: true, text: notes.join("; ") };
}

/** A just-made save roll as `{ total, natural, outcome }` (the roll the
 * statistic returned, falling back to the newest chat message). */
export function summarizeSaveRoll(roll) {
  const message = globalThis.game?.messages?.contents?.at(-1);
  const fromMessage = message?.rolls?.[0];
  const degree = roll?.degreeOfSuccess;
  return {
    total: roll?.total ?? fromMessage?.total ?? null,
    natural: naturalD20(roll?.dice ? roll : fromMessage),
    outcome:
      typeof degree === "number"
        ? (DEGREE_OUTCOMES[degree] ?? null)
        : (message?.flags?.pf2e?.context?.outcome ?? null),
  };
}

/** Records on the save's chat message that a reaction changed its outcome
 * (the system's own card is left as rolled). */
export async function recordAdjustedSaveMessage(message, adjusted, original) {
  if (!message?.update || !adjusted || adjusted === original) return;
  try {
    await message.update({
      [`flags.${MODULE_ID}.reactionAdjustedOutcome`]: adjusted,
      [`flags.${MODULE_ID}.reactionOriginalOutcome`]: original,
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #960: could not flag the adjusted save message:`, err?.message ?? err);
  }
}

/** #1019: Reawaken! returns a creature "with Dying 1 at the start of its next
 * turn" -- applies the queued Dying 1 once that turn is reached (GM only).
 * An NPC then leaves the fight again (defeat bookkeeping, no Dead). */
export async function applyDuePendingReawakens(combat) {
  if (!game.users?.activeGM?.isSelf || !combat) return false;
  const pending = combat.getFlag?.(MODULE_ID, "pendingReawakens") ?? [];
  const due = dueReawakens(pending, combat.round ?? 0, combat.turn ?? 0);
  if (!due.length) return false;
  await combat.setFlag(MODULE_ID, "pendingReawakens", pending.filter((p) => !due.includes(p)));
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  for (const entry of due) {
    try {
      const combatant = combat.combatants.get?.(entry.combatantId) ?? combat.combatants.find((c) => c.id === entry.combatantId);
      if (!combatant?.actor || combatant.isDefeated) continue;
      await raiseDyingCapped(combatant.actor); // #1671
      if (combatant.actor.type !== "character") await combatant.update({ defeated: true });
      await ChatMessage.create({
        content: `<p><strong>${esc(combatant.name)}</strong> has been returned to life by ${esc(entry.reactorName)}'s Reawaken! and is Dying 1.</p>`,
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1019: applying Reawaken! failed:`, err?.message ?? err);
    }
  }
  return true;
}

/** #1675: the Undying Myth `reactor` could use now (same gates as the death
 * reactions, minus the reaction-used check: it is a free action), or null. */
export async function freeDeathCancelOffer(reactor, { allowDefeated = false } = {}) {
  if (!reactor?.getFlag?.(MODULE_ID, "agentControlled") || !reactor.token) return null;
  if (!reactor.actor || reactor.actor.type !== "npc" || (reactor.isDefeated && !allowDefeated)) return null;
  // Undying Myth (#1675) is offered first; Never Fall (#1699) only when it is not.
  if (hasUndyingMythItem(reactor.actor)) {
    await loadUndyingMythTable();
    const offer = undyingMythOffer(reactor.actor);
    if (offer) return offer;
  }
  const items = Array.from(reactor.actor.items ?? []);
  if (!items.some((i) => /^(?:Never Fall|Mist Escape)\b/i.test(i?.name ?? ""))) return null;
  await loadTriggerTable();
  const neverFall = neverFallOffer(reactor.actor, game.time?.worldTime ?? 0);
  if (neverFall) return neverFall;
  // #2127: Mist Escape comes after Never Fall (a creature with both stands first).
  return mistEscapeOffer(reactor.actor, reactor.parent?.scene ?? reactor.combat?.scene ?? reactor.token?.parent ?? null, reactor.token?.document ?? reactor.token, getTriggerTable());
}

export function pendingBlastsOf(combat) {
  return combat?.getFlag?.(MODULE_ID, "pendingBlasts") ?? [];
}

/** Single source of truth for "living cover" (#96, #567): scene tokens
 * flagged `coverItem` whose actor still has HP. Corpses, destroyed cover
 * and any other non-combatant token are never included. */
export function livingCoverTokens(combat) {
  return (combat.scene?.tokens ?? []).filter(
    (t) =>
      t.getFlag(MODULE_ID, "coverItem") &&
      (t.actor?.system?.attributes?.hp?.value ?? 0) > 0,
  );
}

/** The cover level of an "Effect: Cover" already on `actor` (e.g. from Take
 * Cover), or null. "greater-prone" is ignored: the system's own predicate
 * limits it to ranged attacks against a prone target, which the calculator
 * does not model. */
export function existingCoverLevel(actor) {
  let best = null;
  for (const item of actor?.items ?? []) {
    if (item?.type !== "effect") continue;
    const slug = item.slug ?? item.system?.slug;
    const source = item.sourceId ?? item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
    if (slug !== COVER_EFFECT_SLUG && !String(source ?? "").endsWith("I9lfZUiCwMiGogVi")) continue;
    const level = item.flags?.pf2e?.rulesSelections?.cover?.level;
    if (!(level in COVER_BONUS) || level === "none") continue;
    if (best === null || COVER_BONUS[level] > COVER_BONUS[best]) best = level;
  }
  return best;
}

/**
 * #1452: where cover is measured from for an area effect. Player Core's
 * Terrain and Cover table (gm-screen journal): "Draw a line from the center of
 * the attacker's space or burst to the center of the target's space" -- a
 * burst's origin is its center, a cone, line or emanation's the caster's own
 * cell. An unknown shape or a missing cell is `null` (no area is passed, so no
 * bonus). Pure.
 */
export function areaOriginFor(shape, { burstCenter, casterCell } = {}) {
  if (shape === "burst") return isCell(burstCenter) ? { gx: burstCenter.gx, gy: burstCenter.gy } : null;
  if (AREA_SHAPES.has(shape)) return isCell(casterCell) ? { gx: casterCell.gx, gy: casterCell.gy } : null;
  return null;
}

/**
 * Draws a #28 critical-deck card for a Strike's outcome, right alongside the
 * existing playStrikeSound call -- a no-op for any outcome other than a
 * clean crit/fumble. `soundContext` is `strikeSoundContext`'s own result,
 * reused here rather than recomputed: its `damageType`/`isRanged` are
 * exactly the signals the Hit/Fumble deck category derivation is defined
 * against. `strike.item?.system?.category === "unarmed"` is PF2e's own
 * weapon-item field for this (confirmed against the system's Weapon data
 * model: `category` is one of "unarmed"/"simple"/"martial"/"advanced" --
 * the same field already gates access-to-training feats elsewhere in the
 * system).
 *
 * Returns the drawn card's damage multiplier (#61 -- 1/2/3, default 1) so
 * the caller can `.alter()` its own already-in-flight `strike.critical()`
 * roll once it resolves; only ever non-1 on the criticalSuccess/hit-deck
 * branch (a fumble has no damage roll to scale).
 *
 * #976: `natural` is the attack roll's own natural d20 face
 * (`naturalD20`, read off the attack message the caller captured) -- a
 * card only draws on a natural 20 crit / natural 1 fumble
 * (`criticalCardKindFor`); a 10+-margin crit/fumble on any other face, or
 * an unknown face, returns 1 and draws nothing. The caller's own crit
 * damage (strike.critical()'s pre-doubling) is unaffected either way.
 */
export async function drawCriticalCardForStrike(
  outcome,
  strike,
  soundContext,
  combatant,
  target,
  natural = null,
) {
  const kind = criticalCardKindFor(outcome, natural);
  if (kind === "hit") {
    // #1294: no crit card against a creature immune to critical hits.
    if (immuneToCriticalHits(target?.actor)) return 1;
    return drawHitCardMultiplier(hitDeckCategory(soundContext.damageType), {
      combatant,
      target,
      damageType: soundContext.damageType,
    });
  } else if (kind === "fumble") {
    await drawAndApplyCriticalCard(
      "fumble",
      fumbleDeckCategory({
        isRanged: soundContext.isRanged,
        isUnarmed: strike.item?.system?.category === "unarmed",
      }),
      // #60: `strike` lets a weapon-HP-damage fumble card resolve the
      // attacker's actual weapon item -- never threaded into the
      // criticalSuccess/hit-deck branch above, since a weapon breaking
      // from fumbling doesn't apply on a crit success.
      { combatant, target, strike },
    );
  }
  return 1;
}

/** #1421: the swallowed-creature records, `{ [swallowedCombatantId]: {...} }`. */
export function readSwallows(combat) {
  const stored = combat?.getFlag?.(MODULE_ID, SWALLOWS_FLAG);
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

/** #1701: the debilitation helpers over the combat's recorded expiries (the logic is in npc-choose-one.mjs). */
export const debilitationCtx = (combat, combatant, target) => ({ target, attackerId: combatant.id, attackerUuid: combatant.actor?.uuid, expiry: combat.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [] });

/** #1421: removes the Off-Guard effect a swallowed creature's attacks put on its swallower (matched by origin flag). */
export async function clearSwallowOffGuard(combat, swallowedId, swallower) {
  const effects = (swallower?.actor?.itemTypes?.effect ?? []).filter((e) => e?.flags?.[MODULE_ID]?.[SWALLOW_OFF_GUARD_FLAG] === swallowedId);
  for (const e of effects) await e.delete?.();
}

/**
 * #1979: updateCombatant hook body -- a defeated creature (Claim Wealth's nalfeshnee) vomits up every stolen item as a
 * loot token on its square. Active GM only; a deleted combatant is not a death and drops nothing. Never throws.
 */
export async function handleStolenItemsOnDefeat(combatant, changes) {
  try {
    if (changes?.defeated !== true) return;
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const token = combatant?.token?.document ?? combatant?.token;
    await releaseStolenItems(combatant?.actor, token, { reason: "death" });
  } catch (err) {
    console.error(`${MODULE_ID} | #1979: dropping the stolen items on defeat failed:`, err?.message ?? err);
  }
}

export const SWALLOW_CUT_SELECTOR = `button[data-action="${SWALLOW_CUT_ACTION}"]`;

/** #1421: asks the GM who is cutting (3 combined actions, a piercing or slashing weapon or unarmed attack). */
export async function confirmSwallowCut({ names, defaultCutter }) {
  const loc = (k, d) => game.i18n.format?.(k, d) ?? k;
  const result = await foundry.applications.api.DialogV2.confirm({
    window: { title: game.i18n.localize("PF2EDC.Swallow.CutTitle") },
    content: `<p>${escHtml(loc("PF2EDC.Swallow.CutPrompt", { names: names.join(", ") }))}</p><label>${escHtml(game.i18n.localize("PF2EDC.Swallow.CutWho"))} <input type="text" name="cutter" value="${escHtml(defaultCutter ?? "")}"></label>`,
    yes: { callback: (_event, button) => String(button.form?.elements?.cutter?.value ?? "").trim() },
    rejectClose: false,
  });
  return result ? { ok: true, cutter: result } : { ok: false };
}

/**
 * What a `mode` move means for `combatant`'s live grab, or null when it holds
 * none: `{ grab, key, allowance, blocked }`. `allowance` is carryAllowance's
 * verdict (read live: the table, the captive's size and grab conditions);
 * `blocked` is a Fly move the creature may not make at all while holding a
 * creature that cannot Fly (Predatory Grab). Sync: the table must be loaded.
 */
export function carryPlanFor(combat, combatant, mode, via = null) {
  const live = currentGrabTargets(combat, combatant);
  if (!live.length) return null;
  const key = CARRY_MODE_OF[mode];
  if (!key) return { grab: live[0], grabs: live.map((grab) => ({ grab, allowance: { carry: false, reason: `a ${mode} move cannot carry` } })), key: null, allowance: { carry: false, reason: `a ${mode} move cannot carry` }, blocked: false };
  const table = getCarryTable();
  // #1865: each held creature is judged on its own (its size and grab condition); the plan names
  // them all, and the single-creature fields (`grab`, `allowance`) are the first one the ability
  // permits (else the first held), with the lowest Speed fraction and any Encumbered of the permitted ones.
  const grabs = live.map((grab) => ({
    grab,
    allowance: carryAllowance({ actor: combatant.actor, grabRecord: grab.record, targetActor: grab.target.actor, mode: key, table, via }),
  }));
  const permitted = grabs.filter((g) => g.allowance.carry);
  const lead = permitted[0] ?? grabs[0];
  const allowance = permitted.length
    ? {
        ...lead.allowance,
        speedFraction: Math.min(...permitted.map((g) => g.allowance.speedFraction)),
        encumbered: permitted.some((g) => g.allowance.encumbered),
      }
    : lead.allowance;
  const blocked = key === "fly" && grabs.some((g) => carryForbidsFly({ actor: combatant.actor, targetActor: g.grab.target.actor, table }));
  return { grab: lead.grab, grabs, key, allowance, blocked };
}

/**
 * #1864: a parse-shaped descriptor for a reviewed `pathDamage` row (Shoving Shield Wall): a Stride whose path damages
 * every enemy whose square the mover begins in or passes through (`feet: 0`, a footprint overlap; enemies only) with a
 * shared roll and one basic save each, and tows a creature that fails for the rest of the Stride. It needs no grab, passes
 * through enemies' squares, and costs the item's own actions. Null for a non-action item or a drifted text. Sync: the
 * table must be loaded.
 */
export function shieldWallDescriptor(combatant, item) {
  const entry = shieldWallEntry(combatant, item);
  if (!entry) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  const { formula, type, save, dc, carryOnFailure } = entry.pathDamage;
  return {
    cost: Number(item.system?.actions?.value) || 2,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: ["land"], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: null, jump: false, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, grabOnHit: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null, strikeDamageBonus: null,
      pathDamage: { formula, type, save, dc, feet: 0, carryOnFailure, enemiesOnly: true, ...(areaDamageOptionsFor({ item }).length ? { rollOptions: ["area-damage"] } : {}) }, // #3385: Shoving Shield Wall's @Damage carries options:area-damage
      passThroughEnemies: true,
    },
  };
}

/**
 * #1863: a parse-shaped descriptor for a reviewed Impaling Charge (`impale` action row): Stride, then a horn Strike;
 * on a hit the target is impaled (Grabbed, no expiry, the row's fixed Escape DC) and a critical hit adds the row's
 * Restrained rounds. Null for a non-action item, a drifted text, an unreadable limb, and while the carrier has
 * a creature impaled ("The dragon doesn't have a creature impaled on their horn"). Sync: the table must be loaded.
 */
export function impaleActionDescriptor(combat, combatant, item) {
  if (!item) return null;
  const actionType = item.system?.actionType?.value;
  if (actionType && actionType !== "action") return null;
  const entry = impaleActionEntry(combatant, item);
  if (!entry) return null;
  if (carrierHasImpaled(combat, combatant.id)) return null;
  const limb = /\battempts? an? ([a-z]+) Strike\b/i.exec(String(item.system?.description?.value ?? "").replace(/<[^>]+>/g, " "))?.[1]?.toLowerCase();
  if (!limb) return null;
  return {
    cost: Number(item.system?.actions?.value) || 2,
    frequency: item.system?.frequency ?? null,
    rechargeFormula: null,
    mode: "auto",
    plan: {
      kind: "move", modes: ["land"], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, bonusType: null, straightLine: false,
      elevationNote: null, strike: { limbs: [limb], timing: "end" }, jump: false, suppressReactions: false, charge: null, pushOnHit: null, pounceHidden: false,
      postMoveSave: null, pathDamage: null, strideStrikes: null, postHitSave: null, demoralizeOnHit: null, strikeDamageBonus: null,
      grabOnHit: { impaled: true, untilNextTurn: false, escapeDc: entry.impale.escapeDC ?? null, criticalRestrainedRounds: entry.impale.criticalRestrainedRounds ?? null },
    },
  };
}

/** The elevation a mover in `mode` moves at: a flyer is raised to at least
 * FLY_ELEVATION_FT, every other mode is on the floor (0). */
export function moveElevationFor(mode, currentElevation = 0) {
  return mode === "fly" ? Math.max(Number(currentElevation) || 0, FLY_ELEVATION_FT) : 0;
}

/**
 * #1843: `(cell, footprint) => boolean` -- is a placement of `token`'s size at `cell` inside a GM-drawn
 * forbidden zone? `null` when the scene has no terrain Regions (callers then run their literal old path).
 * `startExempt` (forced moves) leaves the zone the token already stands in passable.
 */
export function forbiddenCellChecker(combat, token, { startExempt = false } = {}) {
  try {
    const gridSize = combat?.scene?.grid?.size ?? 100;
    const ctx = makeTerrainContext(combat?.scene, gridSize);
    if (!ctx) return null;
    return forbiddenZoneCheck(ctx, Number(token?.elevation) || 0, {
      startCell: startExempt ? tokenCell(token, gridSize) : null,
      footprint: footprint(token, gridSize),
    });
  } catch {
    return null;
  }
}

/**
 * #932: "in a straight line" (Eagle Dive, Sprint) -- the grid line from
 * `start` toward `targetCell` (approach) or directly away from it
 * (retreat), walked square by square until the budget runs out, a wall or
 * hostile blocks the next step, the scene ends, or (approach) the next
 * square would go inside `stopWithin` of the target. Lands on the last
 * unoccupied square reached. Returns `{cell, steps}` like walkPath, or null.
 */
export function straightLineWalk(start, targetCell, posture, speedSquares, stopWithin, isBlocked, bounds, occupants, moverFootprint, cellCost = undefined) {
  const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));
  const sign = posture === "approach" ? 1 : -1;
  const dx = sign * (targetCell.gx - start.gx);
  const dy = sign * (targetCell.gy - start.gy);
  const n = Math.max(Math.abs(dx), Math.abs(dy));
  if (n === 0) return null;
  const line = [];
  let prev = start;
  let spent = 0;
  for (let k = 1; cellCost ? true : k <= speedSquares; k += 1) {
    const cell = { gx: start.gx + Math.round((dx * k) / n), gy: start.gy + Math.round((dy * k) / n) };
    if (cellCost) {
      // #973: the budget is in cost units; a cell the mode cannot enter ends the line.
      const cost = stepCostOf(cellCost, cell);
      spent += cost;
      if (cost === Infinity || spent > speedSquares) break;
    }
    if (bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 ||
      cell.gx + moverFootprint.gw - 1 > bounds.gx1 || cell.gy + moverFootprint.gh - 1 > bounds.gy1)) break;
    if (stopWithin > 0 && cheb(cell, targetCell) < stopWithin) break;
    if (isBlocked(prev, cell)) break;
    line.push(cell);
    prev = cell;
  }
  let landing = -1;
  line.forEach((cell, i) => {
    if (!cellOccupied(cell, occupants, moverFootprint)) landing = i;
  });
  return landing >= 0 ? { cell: line[landing], steps: line.slice(0, landing + 1) } : null;
}

// ---------------------------------------------------------------------------
// #932: NPC movement abilities (Gallop, Swift Leap, Swoop, Eagle Dive, Rush,
// Phase Jump, ...). npc-move-parse.mjs recognizes the ability; this section
// owns the geometry: which (posture, target) pairs are really possible right
// now, and executing one. Movement reuses the posture planner above (the
// same wall/occupancy-aware route a Stride takes); alternate movement types
// (Fly, Swim, Burrow, Climb) use the same 2-D pathing with that type's Speed
// -- elevation and mode-specific terrain are not modeled (#973).

/** The mover's Speeds in feet by movement type -- the system's own
 * `system.movement.speeds[type].value` (pf2e 8.5.0 leaves a type the
 * creature lacks `null`). Types without a positive Speed are omitted. */
export function moverSpeedsOf(actor) {
  const speeds = actor?.system?.movement?.speeds ?? {};
  const out = {};
  // #1972: a form that only flies leaves only the fly Speed.
  for (const mode of effectiveMoveModes(actor, NPC_MOVE_MODES)) {
    const value = Number(speeds[mode]?.value ?? 0);
    if (value > 0) out[mode] = value;
  }
  return out;
}

/** #1743: whether the scene is moonlit. The module has no time of day, so a GM marks a night-outdoor scene with the
 * scene flag `moonlight` (true); anything else (unset, unreadable) is not moonlight, the shorter range. */
export function sceneInMoonlight(scene) {
  try {
    return scene?.getFlag?.(MODULE_ID, "moonlight") === true;
  } catch {
    return false;
  }
}

/** #932: the GM-only notes for a movement ability's use -- what this module
 * did not model (elevation, a non-land movement type's terrain rules). */
export function npcMoveGmNote(plan, budget) {
  const lines = [];
  if (budget?.mode && budget.mode !== "land") {
    lines.push(`Used its ${NPC_MOVE_MODE_LABEL[budget.mode]} Speed; ${NPC_MOVE_MODE_LABEL[budget.mode]} terrain comes from the scene's Regions (#973).`);
  }
  if (budget?.mode === "fly") lines.push(`Flying at ${FLY_ELEVATION_FT} ft: elevation not included in reach, range or templates.`);
  if (plan?.elevationNote) lines.push(`The ability requires ${plan.elevationNote}; the descent is not modeled.`);
  if (plan?.suppressReactions) lines.push("This movement triggers no reactions.");
  if (plan?.kind === "teleport") lines.push("Teleportation: no movement reactions.");
  return lines.length ? lines.join("\n") : null;
}

// --- #972: movement-ability riders ----------------------------------------

/** #972: a charge clause's damage override rolled as a real PF2e DamageRoll
 * (the way the critical-card riders roll theirs): `(formula)[type]`, doubled
 * on a critical hit. Replaces -- never adds to -- the Strike's own damage
 * (rollAndApplyStrikeAtVariant skips strike.damage() when it gets one).
 * `null` when the system's DamageRoll class is missing. */
export async function rollStrikeDamageOverride(strike, override, outcome, combatant = null, target = null) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) return null;
  const type = override.type ?? strikeDamageType(strike) ?? "untyped";
  const roll = new DamageRollClass(`(${override.formula})[${type}]`);
  await roll.evaluate();
  const final = await doubleOnCrit(roll, outcome, target?.actor);
  try {
    await final.toMessage?.({
      flavor: `<strong>${strike.label ?? "Strike"}</strong> (charge damage${outcome === "criticalSuccess" ? ", critical hit" : ""})`,
      ...(combatant && typeof ChatMessage.getSpeaker === "function"
        ? { speaker: ChatMessage.getSpeaker({ actor: combatant.actor, token: combatant.token }) }
        : {}),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #972: posting the charge damage failed:`, err.message);
  }
  return final;
}

/** #972: Pounce -- reads, once at the START of the action, whether
 * `combatant` is a sneaker still hidden/undetected/unnoticed from anyone
 * (the detection matrix is `{ [sneakerId]: { [hostileId]: state } }`), and
 * if so defers the stealth break for the Strike. The rider never re-checks
 * after the move. */
export async function applyPounceHidden(combat, combatant) {
  const row = combat.getFlag?.(MODULE_ID, "detection")?.[combatant.id] ?? {};
  const wasHidden = Object.values(row).some((state) => state === "hidden" || state === "undetected" || state === "unnoticed");
  if (wasHidden) await combat.setFlag(MODULE_ID, "stealthBreakDeferred", { combatantId: combatant.id });
  return { wasHidden };
}

/** #1038: module.mjs's updateCombat hook -- an Impaling Charge grab ends at
 * the start of its grabber's next turn. Active GM only. */
export async function expireImpalingGrabs(combat) {
  if (!isActiveGmClient()) return;
  const combatant = combat?.combatant;
  if (combatant) await releaseExpiredGrab(combat, combatant, { grabRecordOf, releaseGrab, grabEntriesOf });
}

/** #933: the Strikes of the current turn and round, in order, as
 * `{ slug, targetId, outcome }` -- Rend's "hit the same enemy with two
 * consecutive Strikes of the listed type in the same round". Kept on its own
 * combat flag (not the per-turn decision state), keyed by combatant and
 * round so a new round or another combatant's turn starts empty. */
export function getTurnStrikeLog(combat, combatantId) {
  const stored = combat.getFlag?.(MODULE_ID, "agentStrikeLog");
  if (!stored || stored.combatantId !== combatantId || stored.round !== combat.round) return [];
  return Array.isArray(stored.records) ? stored.records : [];
}

export function netsHurled(combat, combatantId) {
  return combat.getFlag?.(MODULE_ID, "npcNetsHurled")?.[combatantId] ?? 0;
}

export async function recordNetHurled(combat, combatantId) {
  const current = combat.getFlag?.(MODULE_ID, "npcNetsHurled") ?? {};
  await combat.setFlag(MODULE_ID, "npcNetsHurled", { ...current, [combatantId]: (current[combatantId] ?? 0) + 1 });
}

/** #1980: the reviewed fire-table Strike descriptor of `item`, else the parsed Strike-plus one. */
export function strikeDescriptorFor(combatant, item) {
  return fireStrikeDescriptor(combatant, item) ?? parseStrikePlusAbility(item);
}

/** #933: creates a linked bestiary effect ("Effect: Mangling Rend", "Effect:
 * Hurl Net") on `target`, the way the system's own chat-card button does:
 * the compendium source, an origin context (the NPC, its token and the
 * ability), the target, and -- for an effect with a degree-of-success
 * ChoiceSet (Hurl Net) -- that choice pre-selected so no prompt opens. The
 * link is name-based, which `fromUuid` doesn't resolve, so the pack index
 * is searched by name. Returns true when the effect was created. */
export async function applyBestiaryEffect(combatant, item, target, effectName, { selection = null, flags = null, durationRounds = null } = {}) {
  try {
    const pack = game.packs?.get?.("pf2e.bestiary-effects");
    const index = await pack?.getIndex?.();
    const entry = findBestiaryEntry(index, effectName);
    const doc = entry ? await pack.getDocument(entry._id) : null;
    if (typeof doc?.toObject !== "function") return false;
    const source = doc.toObject();
    delete source._id;
    // #2343: remember the pack entry, so a recast finds (and replaces) it by source.
    source._stats = { ...(source._stats ?? {}), compendiumSource: `Compendium.pf2e.bestiary-effects.Item.${entry._id}` };
    if (flags) source.flags = foundry.utils.mergeObject(source.flags ?? {}, flags);
    // #1956: a duration the table computed (Inhale Light: 1 + the counteracted effect's rank rounds, ending at turn end).
    if (Number.isInteger(durationRounds) && durationRounds > 0) {
      source.system = { ...source.system, duration: { value: durationRounds, unit: "rounds", expiry: "turn-end", sustained: false } };
    }
    if (selection) {
      for (const rule of source.system?.rules ?? []) {
        if (rule?.key === "ChoiceSet") rule.selection = selection;
      }
    }
    source.system = {
      ...source.system,
      context: {
        origin: {
          actor: combatant.actor?.uuid ?? null,
          token: combatant.token?.uuid ?? null,
          item: item?.uuid ?? null,
          spellcasting: null,
          rollOptions: [],
        },
        target: { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null },
        roll: null,
      },
    };
    return (await createCopiesOnEachSegment(target, withEndsWithCombat(source))).ok; // #2878; #3445: every segment of a troop, false when the own actor dropped it (immune)
  } catch (err) {
    console.error(`${MODULE_ID} | #933: applying ${effectName} failed:`, err?.message);
    return false;
  }
}

export function strikeResultText(outcomes) {
  const text = outcomes.map((o) => NPC_STRIKE_HIT_TEXT[o] ?? "no result").join(", ") || "no Strike made";
  return [text, ...(outcomes.dispelLines ?? [])].join("; ");
}

/**
 * #1763: the `updateActor` check that closes Surgical Rend's wound -- once a
 * wounded creature is restored to its maximum Hit Points the effect is
 * deleted. Active GM only; ignores updates that do not touch HP. Never throws.
 */
export async function handleSurgicalWoundActorUpdate(actor, changes) {
  try {
    if (!changes?.system?.attributes?.hp) return 0;
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return 0;
    return await removeHealedWounds(actor);
  } catch (err) {
    console.error(`${MODULE_ID} | #1763: closing the surgical wound failed:`, err?.message);
    return 0;
  }
}

/**
 * #1763: Surgical Rend's "+1d6 precision from any attacker". A Strike's damage
 * card (player- or module-rolled alike) against a wounded creature gets ONE
 * separate follow-up of 1d6 precision (2d6 on a critical hit) of the card's
 * damage type, applied to the card's own target. The original roll is not
 * edited (no rule element on the target can add dice to an attacker's roll),
 * so weaknesses and resistances apply to the extra damage on their own.
 * Active GM only; each message once. Never throws.
 */
export async function handleDamageRollForWound(message) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "damage-roll") return;
    if (!context.options?.includes("item:type:weapon") && !context.options?.includes("item:type:melee")) return;
    if (message.id && woundCardsHandled.has(message.id)) return;
    const card = parseDamageCard(message);
    if (!card) return;
    const token = fromUuidSync?.(context.target.token) ?? null;
    const actor = token?.actor ?? null;
    const follow = woundFollowUp(card, actor);
    if (!follow) return;
    // #2049: a card whose own roll already carries the die (the attacker's DamageDice rule fired, so the card has the
    // rule's target option) gets no second one; a card whose rule did not fire (an AI Strike has no target context
    // when pf2e builds its damage) still gets the follow-up.
    if (cardHasWoundDie(message, damageCardAttacker(message))) return;
    // #2049: a Rend damage card is not a Strike: no wound die.
    if (isRendCard(message)) return;
    if (message.id) {
      woundCardsHandled.add(message.id);
      if (woundCardsHandled.size > 200) woundCardsHandled.delete(woundCardsHandled.values().next().value);
    }
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const roll = await rollForActor(damageCardAttacker(message), new DamageRollClass(precisionFormula(follow))); // #2863: the attacker's own dice when they opted in
    await actor.applyDamage({ damage: roll, token, outcome: "success" }); // dmg-reaction: persistent a wound follow-up damage roll
    const name = globalThis.foundry?.utils?.escapeHTML?.(actor.name ?? "The target") ?? actor.name ?? "The target";
    await ChatMessage.create({ content: `<p>${name} takes ${roll.total ?? follow.formula} extra precision damage from the surgical wound.</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #1763: the surgical wound follow-up failed:`, err?.message);
  }
}

/** #1980: sets (or clears) the item's own toggleable roll option (`{ domain, option }`) through the system's
 * `actor.toggleRollOption`; true when the call succeeded, false (logged) when it is missing or throws. Never throws. */
export async function setStrikeToggle(actor, toggle, item, on) {
  try {
    if (typeof actor?.toggleRollOption !== "function") throw new Error("actor.toggleRollOption is unavailable");
    await actor.toggleRollOption(toggle.domain, toggle.option, item.id, on);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1980: could not ${on ? "set" : "clear"} the ${toggle.option} toggle:`, err?.message ?? err);
    return false;
  }
}

/** #979: the optional `extras.onDamage(roll, outcome) -> boolean` hook of
 * rollAndApplyStrikeAtVariant: true means the caller already handled the
 * Strike's damage (it went to the target's armor) and the creature must not
 * take it as well. Any error means "not handled" -- the creature takes the
 * damage as normal. */
export async function runOnDamageRedirect(extras, roll, outcome) {
  if (typeof extras?.onDamage !== "function") return false;
  try {
    return (await extras.onDamage(roll, outcome)) === true;
  } catch (err) {
    console.error(`${MODULE_ID} | #979: the damage redirect failed:`, err?.message);
    return false;
  }
}

/**
 * #1047: what a Dispel Magic cast from `combatant`'s innate entry would
 * counteract on `target`: `{ chosen, dc }` (chooseDispelTarget plus the
 * effect's own counteract DC), or null when the creature lacks the spell,
 * nothing is dispellable or the DC cannot be determined (nothing is cast,
 * nothing spent). `sideIds` keeps the NPC's own side's effects out.
 */
export function planDispelCast(combat, combatant, target, spellSlug) {
  if (!findInnateSpell(combatant.actor, spellSlug)) return null;
  const sideIds = sideActorUuids(combat, combatant); // #2226: shared with Dispelling Spellstrike
  const chosen = chooseDispelTarget(target?.actor, { sideIds });
  if (!chosen) return null;
  const dc = effectCounteractDc(chosen.effect);
  if (dc == null) {
    console.debug(`${MODULE_ID} | #1047: ${chosen.effect.name}'s counteract DC is unknown; not dispelled`);
    return null;
  }
  return { chosen, dc };
}

/** #1046: GM-facing whisper for a toggle that could not be applied (the
 * action still runs, the effect's standing penalty then applies as RAW). */
export async function defaultMarkedToggleGmNote(text) {
  console.warn(`${MODULE_ID} | #1046: ${text}`);
  try {
    await ChatMessage.create({
      content: `<p><em>${escHtml(text)}</em></p>`,
      whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1046: GM note failed:`, err?.message);
  }
}

/**
 * #909: game.pf2e.actions.<slug>() (trip/shove/grapple/disarm/demoralize)
 * is fire-and-forget -- confirmed in the installed system's bundled source,
 * none of the five action functions `return` their own
 * simpleRollActionCheck(...) promise. The only way to know the roll
 * finished is the `callback` option, so this bridges that callback to a
 * promise. Resolves `null` if no outcome arrives in time or the macro
 * throws synchronously. `modifiers` is passed straight through to the
 * macro's own check (the hook a multiple attack penalty for the four
 * attack-trait maneuvers will use, #940). `skill` (#911) overrides the
 * statistic rolled; omitted, the macro uses the maneuver's base skill.
 */
export function runManeuverCheck(slug, combatant, target, { modifiers, skill, dc = null } = {}) {
  if (slug === "demoralize") modifiers = [...(modifiers ?? []), ...devourModifiers(combatant?.actor, target)]; // #2794: the Gau Cho Rong's Devour, +2 circumstance against that creature for 1 minute
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome ?? null);
    };
    const timer = setTimeout(() => finish(null), MANEUVER_CHECK_TIMEOUT_MS);
    try {
      // The macro's default string-slug DC is not resolved against our
      // synthetic target in this system build, so pass a numeric DC.
      // #1118: a sequence step passes the DC it already resolved.
      let dcValue = Number.isFinite(dc) ? dc : null;
      try {
        const dcSlug = MANEUVER_DEFS[slug]?.dcSlug;
        if (dcValue === null) dcValue = dcSlug ? target.actor?.getStatistic?.(dcSlug)?.dc?.value : null;
      } catch {
        dcValue = null;
      }
      // #4534: a troop's maneuver is made by the segment that is nearest the target (RAW: the segment in reach acts), against the target's nearest segment: pf2e reads the
      // acting token and the target token for the check; a non-troop (or no pair) is the combatant's own actor and the target's own token, as before
      const pair = nearestPair(combatant, target, { gridSize: combatant?.combat?.scene?.grid?.size ?? 100, measure: chebyshevSquares });
      game.pf2e.actions[slug]({
        actors: [pair?.from?.actor ?? combatant.actor],
        target: () => ({ actor: target.actor, token: pair?.to ?? target.token }),
        event: null,
        ...(Number.isFinite(dcValue) ? { difficultyClass: { value: dcValue } } : {}),
        ...(modifiers?.length ? { modifiers } : {}),
        // #911: a feat-substituted statistic (Sly Disarm: Thievery) goes
        // through the macro's own `skill` option; the DC above is still the
        // maneuver's own defense (Disarm: Reflex) regardless of the skill.
        ...(skill ? { skill } : {}),
        callback: ({ outcome }) => finish(outcome),
      });
    } catch (err) {
      console.error(`#909: ${slug} maneuver macro failed:`, err.message);
      finish(null);
    }
  });
}

/** #911: tracks a module-applied maneuver rider condition for removal by
 * sweepExpiredManeuverRiders. Same combat-flag precedent as the recharge
 * tracking (`availableAtRound`) and demoralizeImmunity. */
export async function recordManeuverRiderExpiry(combat, entry) {
  const current = combat.getFlag(MODULE_ID, "maneuverRiderExpiry") ?? [];
  await combat.setFlag(MODULE_ID, "maneuverRiderExpiry", [...current, entry]);
}

/** #911: PF2e's Fleeing condition item carries no duration at all
 * (`duration: {unit: "unlimited"}`), and Sly Disarm's turn-limited
 * Off-Guard has no system-tracked duration either -- this module removes
 * both itself on turn/round change (module.mjs's updateCombat hook). GM
 * only, since that hook fires on every client. A removal that fails is
 * logged and the entry dropped; it never aborts the rest of the sweep. */
export async function sweepExpiredManeuverRiders(combat) {
  // #1648: every GM client fires updateCombat; only the active GM sweeps.
  if (globalThis.game?.user && !(game.users?.activeGM?.isSelf ?? game.user.isGM)) return;
  if (typeof combat?.getFlag !== "function") return;
  const entries = combat.getFlag(MODULE_ID, "maneuverRiderExpiry") ?? [];
  if (!Array.isArray(entries) || !entries.length) return;
  const remaining = [];
  for (const entry of entries) {
    if (!maneuverRiderExpired(combat, entry?.expiry)) {
      remaining.push(entry);
      continue;
    }
    if (!entry?.targetId || !entry?.conditionSlug) continue;
    try {
      const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
      await target?.actor?.decreaseCondition?.(entry.conditionSlug, { forceRemove: true });
    } catch (err) {
      console.error(`${MODULE_ID} | #911: removing expired ${entry.conditionSlug} failed:`, err.message);
    }
  }
  if (remaining.length !== entries.length) {
    await combat.setFlag(MODULE_ID, "maneuverRiderExpiry", remaining);
  }
}

/** #987: whether combatant `c` attacked or cast a spell this round, read from
 * the AI action log (a human's turn is not logged, so it counts as no). */
export function attackedOrCastThisTurn(combat, c) {
  const log = combat.getFlag?.(MODULE_ID, "agentLog");
  if (!Array.isArray(log)) return false;
  return log.some(
    (r) => r?.combatantId === c.id && r?.round === combat.round && /^(?:strike|cast|npcStrike|breathWeapon)/.test(String(r?.type ?? "")),
  );
}

/** #1096: collaborators for removing a curse (announce, GM whisper). */
export function curseGmDeps() {
  return { announce: (html) => ChatMessage.create({ content: html }), whisper: whisperGmContent };
}

/** #1095: the GM "Spoke" / "Breathes again" actions and the air-expiry listener. */
export function installAirActions() {
  registerAirActions({
    isActiveGm: isActiveGmClient,
    isGm: () => game.user?.isGM === true,
    findSubject: (card) => resolveBreathSubject({ tokenId: card.tokenId, actorId: card.actorId }),
    startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null),
    announce: (html) => ChatMessage.create({ content: html }),
    whisperAirCard: (html, card) =>
      ChatMessage.create({
        content: html,
        whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
        flags: { [MODULE_ID]: { airCard: card } },
      }),
  });
}

/** #1201: the Foundry dependencies of submerged-regions.mjs. `pointOf` is the
 * token's centre (with elevation), the point the Region test uses. */
export function makeSubmergedDeps() {
  return {
    isActiveGm: isActiveGmClient,
    pointOf: (t, at = t) => { // #3859: `at` is the position the token is at or moving to (positionOf); the document's own x/y when omitted
      const grid = t.parent?.grid?.size ?? 100;
      return { x: at.x + ((at.width ?? t.width ?? 1) * grid) / 2, y: at.y + ((at.height ?? t.height ?? 1) * grid) / 2, elevation: t.elevation ?? 0 };
    },
    createAir: (actor) => createRemainingAir(actor, { submerged: true }),
    restoreAir,
    announce: (html) => ChatMessage.create({ content: html }),
    tokensOf: (scene) => Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []),
  };
}

/** #1105: module.mjs's createChatMessage hook -- Charm ends when its caster
 * uses a hostile action against the charmed creature, and a counteract check
 * ends a spell marker (Charm / Sleep) it beats. Active GM only; never throws. */
export async function runSpellOutcomeMessage(message) {
  try {
    if (!isActiveGmClient()) return;
    const announce = (html) => ChatMessage.create({ content: html });
    const speakerActor = async (msg) => {
      const tokenUuid = msg.speaker?.scene && msg.speaker?.token ? `Scene.${msg.speaker.scene}.Token.${msg.speaker.token}` : null;
      const token = tokenUuid ? await fromUuid(tokenUuid) : null;
      return token?.actor ?? game.actors?.get?.(msg.speaker?.actor) ?? null;
    };
    const resolveActor = async (uuid) => {
      const doc = await fromUuid(uuid);
      return doc?.actor ?? doc ?? null;
    };
    const markDeletion = (ids) => markModuleDeletion(ids);
    // #1903: Calm's break reaches every creature the caster calmed, not only the one attacked.
    const allActors = () => Array.from(game.combat?.combatants ?? []).map((c) => c.actor).filter(Boolean);
    await endCharmOnHostileAction(message, { isActiveGm: isActiveGmClient, resolveActor, resolveSpeakerActor: speakerActor, announce, markDeletion, allActors });
    if (isCounteractMessage(message)) {
      const targetActors = async (msg, result) => {
        if (result.targetActorUuid) {
          const actor = await resolveActor(result.targetActorUuid);
          return actor ? [actor] : [];
        }
        const author = game.users?.get?.(msg.author?.id ?? msg.author ?? msg.user?.id);
        return Array.from(author?.targets ?? []).map((t) => t.actor).filter(Boolean);
      };
      await counteractSpellMarkers(message, { isActiveGm: isActiveGmClient, classify: classifyCounteractMessage, beats: counteractBeatsCurse, targetActors, announce, markDeletion });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1105: spell-outcome message handling failed:`, err?.message ?? err);
  }
}

/** #1095: module.mjs's createChatMessage hook -- a critical hit / critical
 * save failure costs a round of air, a spell cast all of it. */
export async function runBreathMessage(message) {
  await handleBreathMessage(message, {
    isActiveGm: isActiveGmClient,
    resolveSubject: resolveBreathSubject,
    startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null),
    announce: (html) => ChatMessage.create({ content: html }),
  });
}

/** #920: a best-effort GM whisper about an Antagonize floor; never throws. */
export async function whisperAntagonize(text) {
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await whisperGmContent(`<p><strong>Antagonize:</strong> ${esc(text)}</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize report failed:`, err?.message);
  }
}

/** #920: a deleted Frightened condition takes its Antagonize floors with it
 * (the floor only constrains that condition; a later, unrelated Frightened
 * must decay normally). Registered against `deleteItem` in module.mjs. */
export async function handleFrightenedRemovedForAntagonize(item) {
  try {
    if (!isActiveGmClient()) return;
    if (item?.type !== "condition" || item.slug !== "frightened") return;
    const actor = item.actor ?? item.parent;
    if (!Object.keys(readAntagonizeMap(actor)).length) return;
    if (actor.getCondition?.("frightened")) return;
    await clearFlag(actor, MODULE_ID, "antagonize");
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize Frightened-removal clear failed:`, err?.message);
  }
}

/** #933: module.mjs's `deleteItem` hook -- a Grabbed/Restrained condition
 * leaving an actor (Escape, the GM, a release) ends the grab records that
 * target it in every combat (dungeon-strike-riders.mjs). The records live
 * on the Combat document, so a combat's end needs no cleanup of its own. */
export async function handleGrabConditionRemovedForGrabState(item) {
  await handleGrabConditionRemoved(item, {
    combats: Array.from(game.combats?.contents ?? []),
    isGm: isActiveGmClient(),
  });
}

/** #920: a deleted combat ends every Antagonize floor its combatants hold --
 * entries are keyed by this combat's combatant ids and sensing is only
 * tracked during combat. Called from module.mjs's deleteCombat hook. */
export async function clearAntagonizeForCombat(combat) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const actor = combatant?.actor;
    if (!Object.keys(readAntagonizeMap(actor)).length) continue;
    try {
      await clearFlag(actor, MODULE_ID, "antagonize");
    } catch (err) {
      console.error(`${MODULE_ID} | #920: clearing Antagonize floors at combat end failed:`, err?.message);
    }
  }
}

/** #915: an NPC ability's "temporarily immune ... for N" window, as a
 * game-clock (worldTime) timestamp. #1817: the durable record is a flag on the
 * target actor (keyed by the source token UUID and the ability slug) so it
 * outlives the combat; the Combat flag (item id then target) is the in-fight
 * copy. Returns the later of the two; 0 when never recorded. */
export function getNpcAbilityImmunityUntil(combat, itemId, targetId) {
  const fromCombat = combat?.getFlag?.(MODULE_ID, "npcAbilityImmunity")?.[itemId]?.[targetId] ?? 0; // #4187: a hazard's room-entry save (Blood Drain) runs with no module combat; the actor flag below is the only window then
  const ctx = resolveImmunityContext(combat, itemId, targetId);
  if (!ctx?.sourceKey) return fromCombat;
  const now = globalThis.game?.time?.worldTime ?? 0;
  const fromActor = readActorImmunity(ctx.targetActor, ctx.sourceKey, actionItemSlug(ctx.item));
  return Math.max(fromCombat, fromActor > now ? fromActor : 0);
}

/** #1097: an NPC ability's "temporarily immune until the start of the
 * source's next turn" window, as a `{ round, turn }` expiry keyed by ability
 * item then target (a sibling of the worldTime windows above). */
export function getNpcAbilityTurnImmunity(combat, itemId, targetId) {
  return combat.getFlag(MODULE_ID, "npcAbilityTurnImmunity")?.[itemId]?.[targetId] ?? null;
}

/** #1210: resolves the target and source and mirrors the immunity as an
 * effect. Never throws and never blocks the flag write that precedes it. */
export async function mirrorImmunityFromCombat(combat, itemId, targetId, makeWindow, { actors = null } = {}) { // #4393: a troop's segment actors each get their own effect
  try {
    const ctx = resolveImmunityContext(combat, itemId, targetId);
    if (ctx) for (const targetActor of actors ?? [ctx.targetActor]) await mirrorImmunity({ ...ctx, targetActor, window: makeWindow() });
  } catch (err) {
    console.error(`${MODULE_ID} | #1210: mirroring immunity failed:`, err?.message);
  }
}

/** #915: tracks a condition an NPC ability applied with a duration, for
 * sweepExpiredNpcAbilityConditions. A sibling of #911's
 * recordManeuverRiderExpiry under its own flag (same entry/expiry shapes),
 * plus `expiresAtWorldTime` for the end-of-combat settle. */
export async function recordNpcAbilityExpiry(combat, entry) {
  const current = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
  await combat.setFlag(MODULE_ID, "npcAbilityExpiry", [...current, entry]);
}

export async function removeTrackedCondition(combat, entry) {
  if (entry?.targetId && entry?.effectItemId) {
    // #2449: a pack effect item a degree granted (it lived while its condition did)
    try {
      const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
      await entryActorOf(target, entry)?.items?.get?.(entry.effectItemId)?.delete?.(); // #4431: the segment's own actor
    } catch (err) {
      console.error(`${MODULE_ID} | #2449: removing the effect item failed:`, err.message);
    }
    return;
  }
  if (!entry?.targetId || !entry?.conditionSlug) return;
  try {
    const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
    // #4431: an entry written for one troop SEGMENT (`segmentTokenId`) lifts the condition from that segment's own actor, where it was applied
    const actor = entryActorOf(target, entry);
    await actor?.decreaseCondition?.(entry.conditionSlug, { forceRemove: true });
    await applyRiderConditions(actor, entry.then); // #2390: the rider that waits for this condition to end
  } catch (err) {
    console.error(`${MODULE_ID} | #915: removing expired ${entry.conditionSlug} failed:`, err.message);
  }
}

export function npcAbilityConditionExpired(combat, entry) {
  if (entry?.expiry?.whileCondition) return whileConditionEnded(combat, entry);
  // #1350: the world clock ends a timed condition too (a condition item carries no duration of its own, so "Confused for 1 minute" lives
  // only in this entry): the round/turn limit counts rounds played, the clock counts the minute even when time advances with no round.
  const end = entry?.expiresAtWorldTime;
  if (typeof end === "number" && Number.isFinite(end) && (globalThis.game?.time?.worldTime ?? 0) >= end) return true;
  return maneuverRiderExpired(combat, entry?.expiry);
}

/** #1102: Hypnosis's critical failure -- "fascinated creatures drop whatever
 * items they are carrying": every held item stops being held. */
export async function dropAllHeldItems(actor) {
  let dropped = 0;
  for (let i = 0; i < 4; i += 1) {
    if (!(await dropHeldItem(actor))) break;
    dropped += 1;
  }
  return dropped ? `drops ${dropped} held item${dropped === 1 ? "" : "s"}` : "drops nothing (no held items)";
}

/** #940: the weapon the system's own maneuver macro will treat as the one
 * used for maneuver `slug`, or null for an unarmed/free-hand maneuver.
 * Mirrors ActionMacroHelpers.getBestEquippedItemForAction (private to the
 * system, so not callable from here): a character's ready strike actions
 * whose item has the trait (Trip also accepts `ranged-trip`), an NPC's
 * equipped weapons with it; on a tie the first wins. The system breaks
 * ties by weapon potency bonus; the potency rune is the stand-in here. */
export function findManeuverWeapon(actor, slug) {
  const traits = slug === "trip" ? ["trip", "ranged-trip"] : [slug];
  const isCharacter =
    typeof actor?.isOfType === "function" ? actor.isOfType("character") : actor?.type === "character";
  const candidates = traits.flatMap((trait) =>
    isCharacter
      ? (actor?.system?.actions ?? []).flatMap((a) =>
          a?.ready && itemHasTrait(a.item, trait) ? [a.item] : [],
        )
      : (actor?.itemTypes?.weapon ?? []).filter((w) => w?.isEquipped && itemHasTrait(w, trait)),
  );
  const potency = (w) => w?.system?.runes?.potency ?? 0;
  return candidates.reduce((best, w) => (potency(w) > potency(best) ? w : best), candidates[0]) ?? null;
}

/** #910: the source for `effect` applied by `combatant`'s own `item` to
 * itself, the way the system's apply-effect chat button builds it: the
 * effect's source merged with an origin context (actor/token/item uuids, the
 * item's origin roll options), the actor itself as target, and only the
 * action traits that are valid effect traits. #914: tagged agent-created
 * for cleanupAgentSelfEffects. Shared by #934's NPC self-effects. */
export function agentSelfEffectSource(combatant, item, effect, target = combatant, { until = null } = {}) {
  const actor = combatant.actor;
  const tokenUuid = combatant.token?.uuid ?? null;
  const effectTraits = CONFIG.PF2E?.effectTraits ?? {};
  const traits = (item.system.traits?.value ?? []).filter((t) => t in effectTraits);
  // #1762: PF2e counts a turn-start/turn-end expiry from `system.start.initiative`, which the system fills from the
  // target's own combatant. A copy made on another creature must count from the ORIGIN's turn (the acting NPC's),
  // so its initiative goes in with the world time, as for an effect a combatant applies.
  const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
  return withEndsWithCombat(foundry.utils.mergeObject(effect.toObject(), {
    _id: null,
    flags: { [MODULE_ID]: { agentSelfEffect: true } },
    system: {
      // #2833: "until the end of its turn" for a pack effect with an unlimited duration (Bully's Rage): pf2e's own end-of-turn
      // form (rounds, value 0, expiry turn-end), counted from the acting creature's initiative set below.
      ...(until === "endOfTurn" ? { duration: { value: 0, unit: "rounds", expiry: "turn-end", sustained: false } } : {}),
      ...(initiative === null ? {} : { start: { value: globalThis.game?.time?.worldTime ?? 0, initiative } }),
      context: {
        origin: {
          actor: actor.uuid,
          token: tokenUuid,
          item: item.uuid,
          spellcasting: null,
          rollOptions: item.getOriginData?.().rollOptions ?? [],
        },
        // #981: an ally buff's effect lives on the ally; the acting NPC
        // stays the origin.
        target: { actor: target.actor.uuid, token: target.token?.uuid ?? null },
        roll: null,
      },
      traits: { value: traits },
    },
  }));
}

export const timedStateOf = (effect) => effect?.flags?.[MODULE_ID]?.timedSelfState ?? null;

/** The ability item on `actor` the table entry matches (by name and description hash). */
export const timedItemFor = (actor, entry) => actorActionItems(actor).find((i) => timedEntryFor(actor, i)?.key === entry.key) ?? null;

/** Whether `actor` is in a condition that stops it acting (an escalating state ends). */
export const cannotActNow = (actor) => CANNOT_ACT_CONDITIONS.some((slug) => actorHasCondition(actor, slug));

// --- #1668: the rage and frenzy family (npc-rage.mjs / npc-rage-execute.mjs) ----------------------------------

/** #1747: lowers each valued condition on `actor` by the rule's amount, skipping its exceptions; GM notes for failures. */
export async function reduceTimedConditions(actor, rule, item) {
  const notes = [];
  for (const condition of Array.from(actor.conditions ?? [])) {
    if (!condition?.slug || rule.except.includes(condition.slug)) continue;
    const value = condition.value;
    const reduced = reduceConditionValue(value, rule.amount);
    if (!reduced) continue; // a condition without a value is unaffected
    try {
      for (let i = 0; i < value - reduced.value; i += 1) await actor.decreaseCondition(condition.slug);
    } catch (err) {
      console.error(`${MODULE_ID} | #1747: lowering ${condition.slug} failed:`, err?.message ?? err);
      notes.push(`${item.name}: could not lower ${condition.slug}.`);
    }
  }
  return notes;
}

/** #1747: the drawback of an entry (Pray to the Rotting God's Slowed 1): an effect granting the condition for its
 * time, unless the creature already has it at least that high. */
export async function applyTimedDrawback(actor, drawback, item) {
  const existing = Array.from(actor.conditions ?? []).find((c) => c?.slug === drawback.condition);
  if (existing && Number(existing.value) >= drawback.value) return [];
  try {
    await actor.createEmbeddedDocuments("Item", [buildDrawbackEffect(drawback, item.name)]);
    return [];
  } catch (err) {
    console.error(`${MODULE_ID} | #1747: applying ${item.name}'s drawback failed:`, err?.message ?? err);
    return [`${item.name}: the ${drawback.condition} ${drawback.value} drawback did not apply; apply it by hand.`];
  }
}

/** #1743: when Ride the Moonbeams' flight ends, a token whose elevation changed during it goes back to the
 * elevation it had when the effect was granted (`startElevation`), unless the creature has its own fly Speed.
 * A token still at that elevation (a hag on a raised level that never flew) is left alone, and an effect
 * with no recorded elevation changes nothing. A plain elevation write: nothing here applies falling damage. */
export async function landAfterTimedFlight(actor, startElevation) {
  const who = actor?.id ?? "";
  if (typeof startElevation !== "number") return traceTimedHook("landing-no-start-elevation", who);
  if (hasFlySpeed(actor)) return traceTimedHook("landing-has-fly-speed", who); // #3696: the prepared fly Speed, from any source (the effect is already deleted)
  // #3696: the TokenDocuments (getActiveTokens(false, true)), which carry `elevation` and `update`; the canvas TokenObjects it returns by default do
  // not (the landing never moved a token live). An unlinked actor's own `actor.token` is the fallback when no token is on the viewed canvas.
  const docs = Array.from(actor?.getActiveTokens?.(false, true) ?? []);
  const tokens = docs.length ? docs : actor?.token ? [actor.token] : [];
  if (!tokens.length) traceTimedHook("landing-no-token", who);
  for (const token of tokens) {
    if ((Number(token?.elevation) || 0) === startElevation) {
      traceTimedHook("landing-already-at-start", who);
      continue;
    }
    try {
      await token.update({ elevation: startElevation });
      traceTimedHook("landed", who);
    } catch (err) {
      console.error(`${MODULE_ID} | #1743: landing ${actor?.name} failed:`, err?.message ?? err);
    }
  }
}

/** #1747: whether `actor` already swirled the shroud `effectId` (the swirl effect names it). */
export const timedSwirlOf = (actor, effectId) => (actor?.itemTypes?.effect ?? []).find((e) => e.flags?.[MODULE_ID]?.timedSwirl === effectId) ?? null;

/** #1747: whether an escalating state's creature has had a turn since its last use without repeating it: its last use was
 * before the previous round, or in the previous round and its turn in this one has already passed. */
export function escalationSkipped(combat, combatant, rec) {
  if (!timedEntryByKey(rec.entryKey)?.escalates?.endsIfSkipped || !Number.isFinite(rec.lastRound)) return false;
  if (combat.round > rec.lastRound + 1) return true;
  if (combat.round < rec.lastRound + 1) return false;
  const index = (combat.turns ?? []).findIndex((t) => t.id === combatant.id);
  return index >= 0 && Number(combat.turn) > index;
}

/** #1674: Inhabit Body / Abandon Body. Abandon heals through the self-heal path, after checking the table's
 * amount against the item's own @Damage healing (a mismatch refuses); the usage card is posted on success. */
export async function applyNpcInhabit(combat, combatant, item, candidate) {
  const entry = inhabitEntryFor(item, await loadInhabitTable());
  if (!entry || entry.ability !== candidate.family) return { performed: false };
  let result;
  if (entry.ability === "inhabit") {
    result = await performInhabit(combat, combatant, item, entry, candidate.targetId);
  } else {
    await loadCorpseTable();
    const parsed = parseSelfAbility(item);
    if (parsed?.family !== "selfHeal" || parsed.params.formula !== String(entry.heal)) return { performed: false };
    result = await performAbandon(combat, combatant, item, entry, { heal: () => applyNpcSelfHeal(combatant, item, parsed) });
  }
  if (!result.performed) return result;
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#1674: posting ${item.name}'s usage card failed:`, err.message);
  }
  return { ...result, attacks: 0 };
}

/** #1685: Extract Bones (the corpse is destroyed by the caller's `destroy` flag). 50 temporary
 * HP (the larger of existing and new, plus a one-hour effect so they expire) and Quickened for
 * the creature's next round with the extra action restricted to Stride, through #1772's
 * restricted-Quickened source. A failure of either effect is a GM note, never a refusal. */
export async function applyNpcExtractBones(combat, combatant, item, descriptor) {
  const actor = combatant.actor;
  const { tempHp, restrictTo } = descriptor.params;
  const notes = [];
  const origin = {
    actor: actor.uuid, token: combatant.token?.uuid ?? null, item: item.uuid, spellcasting: null,
    rollOptions: item.getOriginData?.().rollOptions ?? [],
  };
  const context = { origin, target: { actor: actor.uuid, token: combatant.token?.uuid ?? null }, roll: null };
  try {
    await actor.createEmbeddedDocuments("Item", [{
      name: `${item.name} (temporary HP)`, type: "effect", img: "icons/svg/aura.svg",
      system: {
        description: { value: `<p>${tempHp} temporary Hit Points from ${item.name}.</p>` },
        duration: { value: 1, unit: "hours", expiry: "turn-start", sustained: false },
        rules: [{ key: "TempHP", value: tempHp }], tokenIcon: { show: true }, traits: { value: [] }, context,
      },
      flags: { [MODULE_ID]: { agentSelfEffect: true } },
    }]);
  } catch (err) {
    console.error(`#1685: ${item.name}'s temporary HP effect failed:`, err.message);
    notes.push(`${item.name}: could not create the 1-hour temporary HP effect; the temporary HP will not expire on their own.`);
  }
  try {
    await writeLargerTempHp(actor, tempHp);
  } catch (err) {
    console.error(`#1685: ${item.name}'s temporary HP failed:`, err.message);
    notes.push(`${item.name}: could not set ${tempHp} temporary HP -- apply by hand.`);
  }
  try {
    const source = foundry.utils.mergeObject(
      restrictedQuickenedSource({ name: combatant.name ?? actor.name, abilityName: item.name, restrictTo, round: combat.round + 1 }),
      { system: { context } },
    );
    await actor.createEmbeddedDocuments("Item", [source]);
  } catch (err) {
    console.error(`#1685: applying ${item.name}'s Quickened failed:`, err.message);
    notes.push(`${item.name}: could not apply Quickened (${restrictTo.join(" or ")} only); add it by hand.`);
  }
  return { performed: true, text: `destroys the corpse for ${tempHp} temporary HP and a ${restrictTo.join(" or ")}-only extra action`, tone: "success", ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}

/** #1176: the +1 circumstance attack bonus as a 1-minute timed effect, used
 * when the ability's linked bestiary effect cannot be resolved. */
export function tinkerFallbackEffectSource(combatant, item, target) {
  return {
    type: "effect",
    name: "Effect: Tinker (+1 circumstance bonus to attack rolls)",
    img: item.img,
    flags: { [MODULE_ID]: { agentSelfEffect: true } },
    system: {
      slug: "effect-tinker-fallback",
      description: { value: "<p>+1 circumstance bonus to attack rolls.</p>" },
      duration: { value: 1, unit: "minutes", sustained: false, expiry: "turn-start" },
      rules: [{ key: "FlatModifier", selector: "attack-roll", type: "circumstance", value: 1 }],
      tokenIcon: { show: true },
      context: {
        origin: { actor: combatant.actor.uuid, token: combatant.token?.uuid ?? null, item: item.uuid, spellcasting: null, rollOptions: [] },
        target: { actor: target.actor.uuid, token: target.token?.uuid ?? null },
        roll: null,
      },
    },
  };
}

/** #1249: Instinctual Tinker's repair mode. Re-verifies the pick is still
 * broken (stale -> nothing spent), rolls a flat Crafting DC 20 check, and on a
 * success or critical success clears the break. A failure or critical failure
 * leaves it broken with no damage (the text gives none). */
export async function applyStakePickRepair(combatant, item, params) {
  const actor = combatant.actor;
  const table = await stakePickTable();
  const entry = params.stakePick ? stakePickEntry(actor, table) : null;
  if (!entry || !isPickBrokenItem(entry.weapon)) return { performed: false };
  const rolled = await rollSkillAgainstDc(actor, params.stakePick.skill, params.stakePick.dc);
  if (!rolled) return { performed: false };
  const result = { performed: true, degree: rolled.degree, target: { id: combatant.id, name: combatant.name ?? actor.name }, tone: "failure" };
  if (rolled.degree === "success" || rolled.degree === "criticalSuccess") {
    try {
      await clearStakePickBreak({ actor, entry });
      result.tone = "success";
      result.text = "repairs their wooden stake pick";
    } catch (err) {
      console.error(`#1249: clearing the broken stake pick failed:`, err.message);
      result.tone = "neutral";
      result.text = "repairs their wooden stake pick";
      result.gmNote = `${item.name}: the repair succeeded but the broken-pick marker could not be cleared; remove the "Wooden stake pick: broken" effect by hand.`;
    }
  } else {
    result.text = "fails to repair their wooden stake pick";
  }
  return result;
}

/** #1062: Collect Brain, step two (Secure Brain, the Interact): needs the held
 * brain and an empty blister; heals (when the ability heals) before any state
 * changes, then fills the blister, clears the held brain and refreshes
 * Stupefied. */
export async function applyNpcSecureBrain(combatant, item, descriptor) {
  const actor = combatant.actor;
  const state = readBrainState(actor);
  if (!state.heldBrain || emptyBlisters(state) <= 0) return { performed: false };
  let healed = 0;
  if (descriptor.params.heal) {
    const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: String(descriptor.params.heal) } });
    if (!heal.performed) return { performed: false };
    healed = heal.healed;
  }
  try {
    await writeBrainState(actor, { filled: state.filled + 1, heldBrain: null });
  } catch (err) {
    console.error(`#1062: recording ${item.name}'s secured brain failed:`, err.message);
    return { performed: false };
  }
  await syncBrainStupefied(actor);
  return { performed: true, healed, text: "secures the brain", tone: "success", attacks: 0 };
}

/** Raises `actor`'s Doomed by `by` (repeated increaseCondition, which stacks
 * on an existing Doomed), stopping at `max`. Resolves to the new value;
 * errors propagate to the caller. */
export async function raiseDoomed(actor, by, { max = DOOMED_MAX } = {}) {
  for (let i = 0; i < by; i += 1) {
    if (conditionValue(actor, "doomed") >= max) break;
    await actor.increaseCondition("doomed", { max });
  }
  return conditionValue(actor, "doomed");
}

/** Posts `content` publicly and whispers the same to the GM; never throws. */
export async function announceAndWhisper(content, gmContent = content) {
  try {
    await ChatMessage.create({ content });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1064: announcing failed:`, err?.message);
  }
  try {
    await whisperGmContent(gmContent);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1064: whispering the GM failed:`, err?.message);
  }
}

/** Restores one drained creature: its dead state is removed, Doomed dropped,
 * and it is left Unconscious and dying 1. A party member's Dead status is
 * toggled off (the system never reverses it on its own); an NPC goes back
 * through `Combatant#toggleDefeated({to:false})` -- which toggles the Dead
 * overlay as well (pf2e.mjs CombatantPF2e#toggleDefeated) -- and loses its
 * corpse record. Dying 1 is `increaseCondition("dying")` on a cleared Dying
 * (the system cascades the rest). */
export async function restoreDrainedSoul(combat, token) {
  const actor = token.actor;
  if (actor?.type === "character") {
    await actor.toggleStatusEffect?.("dead", { active: false, overlay: true });
  } else {
    const c = (combat.combatants ?? []).find((x) => x.token?.id === token.id);
    if (c?.isDefeated) await c.toggleDefeated({ to: false });
    await token.unsetFlag?.(MODULE_ID, "corpse");
  }
  await actor.decreaseCondition("doomed", { forceRemove: true });
  await actor.decreaseCondition("dying", { forceRemove: true });
  await actor.increaseCondition("dying");
  if (!troopHasCondition(actor, "unconscious")) await actor.increaseCondition("unconscious");
  for (const doc of [token, actor]) await clearFlag(doc, MODULE_ID, SOUL_DRAINED_FLAG);
}

/**
 * #1702: Fungal Possession: the creature regains the entry's 3d4 HP and moves into the killed target's space
 * (a direct placement with { teleport: true }, the lesson of #141 and #87: a plain update would be wall-constrained
 * and animate), centered on the corpse token. The corpse record and the creature's abilities and Speeds are left
 * as they are. A corpse token that is gone returns { performed: false } before anything is spent.
 */
export async function applyNpcFungalPossession(combat, combatant, item, entry, candidate) {
  const host = combatantById(combat, candidate.hostId);
  const hostToken = host?.token?.document ?? host?.token;
  const token = combatant.token?.document ?? combatant.token;
  if (!hostToken || !token || typeof token.update !== "function") return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const to = hostSpaceOrigin({ host: hostToken, self: token, gridSize });
  const healed = await applyNpcSelfHeal(combatant, item, { params: { formula: entry.healFormula } });
  if (!healed.performed) return { performed: false };
  try {
    await placeToken(token, { x: to.x, y: to.y });
  } catch (err) {
    console.error(`${MODULE_ID} | #1702: moving into ${host.name ?? host.id}'s space failed:`, err?.message ?? err);
    return { performed: true, healed: healed.healed, text: `${healed.text}; could not move into the host's space (see the console)`, tone: "neutral" };
  }
  return { performed: true, healed: healed.healed, text: `${healed.text} and moves into ${host.name ?? host.actor?.name ?? "the host"}'s space`, tone: "success" };
}

/** Sets the pending purge: the next action, if it is the named breath, adds the persistent fire and the Speed penalty. */
export async function applyNpcVolcanicPurge(combat, combatant, { entry, breathName }) {
  await setAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY, entry.purge.breathSlug);
  return { performed: true, text: `the next action, if it is ${breathName}, adds ${entry.purge.persistentFormula} persistent ${entry.purge.persistentType} damage and a Speed penalty to each creature that fails its save`, tone: "success" };
}

/** The Volcanic Purge entry and item `actor` holds for the breath `breathSlug`, or null. */
export function purgeEntryFor(actor, breathSlug) {
  for (const item of actorActionItems(actor)) {
    const entry = matchRiderEntry(getRiderTable(), item);
    if (entry?.family === "volcanicPurge" && entry.purge.breathSlug === breathSlug) return { entry, item };
  }
  return null;
}

/** The action funnel's rule: any action other than Volcanic Purge itself spends a pending purge unused. Never throws. */
export async function dropVolcanicPurge(combat, combatant, candidate) {
  try {
    if (getAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY) == null) return;
    if (candidate?.type === "npcSelf" && candidate.family === "weaponRider") {
      const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
      if (matchRiderEntry(getRiderTable(), item)?.family === "volcanicPurge") return;
    }
    await clearAbilityMemory(combat, combatant.id, VOLCANIC_PURGE_KEY);
  } catch (err) {
    console.error(`${MODULE_ID} | #1700: clearing Volcanic Purge failed:`, err?.message ?? err);
  }
}

/** deleteItem: a fire persistent-damage condition ending removes the creature's module-made Volcanic Purge effect (its penalty is for as long as it burns). Active GM client only. */
export async function handlePersistentFireEnded(item) {
  try {
    if (!globalThis.game?.users?.activeGM?.isSelf) return;
    if (item?.slug !== "persistent-damage" || item.system?.persistent?.damageType !== "fire") return;
    const actor = item.parent;
    const ids = (actor?.itemTypes?.effect ?? []).filter((e) => e.flags?.[MODULE_ID]?.volcanicPurge).map((e) => e.id);
    if (ids.length) await deleteOnEachSegmentOf(actor, ids); // #3479: the copies on a troop's other segments go with it
  } catch (err) {
    console.error(`${MODULE_ID} | #1700: removing the Volcanic Purge effect failed:`, err?.message ?? err);
  }
}

/**
 * The effect `effectUuid` (exactly one TokenMark `markSlug`) created on `recipient`'s actor, the mark bound to the
 * foe's token, the way executeTargetedSelfEffectFeat creates a character's mark: origin context from `combatant`
 * and `item`, `agentSelfEffect` + `markTargetTokenUuid` so removeMarksTargeting ends it when the foe is defeated
 * or leaves and combat end sweeps it, plus the family's own `flags`. Shared by #1760's marked-target abilities and
 * #1761's check-first marks. The created effect, or null when refused (an unresolvable or unbindable effect, a
 * mark the system dropped); never throws.
 */
export async function createNpcMarkEffect(combatant, item, recipient, target, { effectUuid, markSlug, flags = {}, selection = null, ticket = "#1761" }) {
  const actor = combatant.actor;
  try {
    const effect = await fromUuid(effectUuid);
    if (typeof effect?.toObject !== "function") return null;
    let bound = bindTokenMarkEffect(effect.toObject(), markSlug, target.token?.uuid);
    if (bound && selection) {
      // #3268: the effect's ChoiceSet pick (Medical Malpractice's 1d6 or 2d6), baked in the way the system's own choice dialog would.
      const index = (bound.system?.rules ?? []).findIndex((r) => r?.key === "ChoiceSet" && r.flag === selection.flag);
      bound = index >= 0 ? selectChoice(bound, index, selection.value) : null;
    }
    if (!bound) {
      console.error(`${MODULE_ID} | ${ticket}: ${item.name}'s effect has no bindable ${markSlug} mark -- not applied to ${recipient.name}.`);
      return null;
    }
    const tokenUuid = combatant.token?.uuid ?? null;
    const effectTraits = CONFIG.PF2E?.effectTraits ?? {};
    const source = foundry.utils.mergeObject(bound, {
      _id: null,
      flags: { [MODULE_ID]: { agentSelfEffect: true, markTargetTokenUuid: target.token.uuid, ...flags } },
      system: {
        context: {
          origin: { actor: actor.uuid, token: tokenUuid, item: item.uuid, spellcasting: null, rollOptions: item.getOriginData?.().rollOptions ?? [] },
          target: { actor: recipient.actor.uuid, token: recipient.token?.uuid ?? null },
          roll: null,
        },
        traits: { value: (item.system?.traits?.value ?? []).filter((t) => t in effectTraits) },
      },
    });
    const [created] = (await createCopiesOnEachSegment(recipient, source)).created ?? []; // #3479: every segment of a troop recipient, [] when its own actor dropped it
    return created ?? null; // TokenMarkRuleElement#preCreate drops the item when the uuid does not resolve to a token
  } catch (err) {
    console.error(`${MODULE_ID} | ${ticket}: applying ${item.name}'s effect to ${recipient.name} failed:`, err?.message);
    return null;
  }
}

/**
 * #1761: one skill roll by `actor`: `{ total, natural }` (natural the d20), or null when the statistic cannot be
 * rolled. No DC is passed, so the chat card shows the total without judging it against one target's DC; the caller
 * compares the total to each target's own DC. Dialogs are suppressed.
 */
export async function rollSkillTotal(actor, skillSlug) {
  try {
    const statistic = actor?.skills?.[skillSlug] ?? actor?.getStatistic?.(skillSlug);
    if (typeof statistic?.roll !== "function") return null;
    const roll = await withDialogsSuppressed(() => rollStatisticForActor(actor, `skill:${skillSlug}`, { createMessage: true })); // #2863
    if (!Number.isFinite(roll?.total)) return null;
    const d20 = (roll.dice ?? []).find((d) => d?.faces === 20) ?? roll.dice?.[0];
    return { total: roll.total, natural: Number.isFinite(d20?.total) ? d20.total : null };
  } catch (err) {
    console.error(`${MODULE_ID} | #1761: ${skillSlug} check failed:`, err?.message);
    return null;
  }
}

/**
 * #1744: Wallow's "immediate flat check to recover from a single source of persistent acid, fire, or mental damage".
 * The module has no recovery handling of its own (PF2e rolls the flat check itself at the end of the creature's turn
 * and cannot take a reduced DC), so one persistent-damage condition of the first listed type present is checked:
 * its own DC (15, or 10 once assisted) less `dcReduction`; a success removes it. Returns `{ text }` or null (none).
 */
export async function recoverFromPersistent(combatant, item, { types, dcReduction = 0 }) {
  const actor = combatant.actor;
  const conditions = Array.from(actor.itemTypes?.condition ?? actor.conditions ?? []).filter((c) => (c?.slug ?? c?.system?.slug) === "persistent-damage");
  const found = types.map((type) => conditions.find((c) => c.system?.persistent?.damageType === type)).find(Boolean);
  if (!found) return null;
  const locked = bleedLockedRecovery(combatant, found); // #1965: Sanguine Rain's bleed lock
  if (locked) return locked;
  const r = await rollPersistentRecovery(actor, found, item.name, dcReduction);
  if (!r.removed) return { text: `flat check ${r.total} vs DC ${r.dc}: still suffering persistent ${r.type} damage` };
  return { text: `flat check ${r.total} vs DC ${r.dc}: recovers from persistent ${r.type} damage` };
}

/** #1214: module.mjs's `deleteItem` hook -- a timed memory marker that ended tells the GM the creature forgets. Active GM only. */
export async function handleMemoryMarkerDeleted(item) {
  if (!isActiveGmClient()) return;
  await handleMemoryMarkerEnded(item, { isActiveGm: true, whisper: whisperGmContent });
}

/** #1609: module.mjs's `deleteItem` hook -- deleting one Steal Knowledge effect deletes its partner. Active GM only. */
export async function handleStealKnowledgePartnerDeleted(item) {
  if (!isActiveGmClient()) return;
  await removeStealKnowledgePartner(item, { fromUuid: (uuid) => globalThis.fromUuid(uuid) });
}

/** #1069: dismounts the rider of every steed combatant in `minions` (never
 * throws; a non-steed minion is skipped). The steed's own token doesn't block
 * the landing -- it is going away. */
export async function dismountRidersOf(combat, minions, reason) {
  for (const m of minions ?? []) {
    try {
      if (!m?.getFlag?.(MODULE_ID, "mountOf")) continue;
      const rider = riderOfMount(combat, m);
      if (rider) await dismount(combat, rider, { reason, ignoreIds: [m.tokenId ?? m.token?.id].filter(Boolean) });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1069: dismounting before removal failed:`, err?.message);
    }
  }
}

export async function announceSummon(combat, html) {
  try {
    await ChatMessage.create({ content: html });
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: posting a summon announcement failed:`, err?.message);
  }
}

/** #946: removes every agent-created mark (tagged both `agentSelfEffect`
 * and `markTargetTokenUuid`) bound to `tokenUuid`, on every combatant of
 * `combat` -- the marked creature was defeated or left the combat, which
 * ends the mark by the feats' own text (Duelist's Challenge "until it's
 * defeated, it flees from the encounter, or the encounter ends"). A failed
 * removal is logged and reported to the GM, never thrown; one combatant's
 * failure never blocks another's. */
export async function removeMarksTargeting(combat, tokenUuid) {
  if (!tokenUuid) return;
  for (const { actor } of [...(combat?.combatants ?? [])].flatMap((combatant) => troopSegmentActors(combatant))) { // #3479: a troop's other segments carry copies of the mark
    const toRemove = (actor.itemTypes?.effect ?? []).filter(
      (e) => e.flags?.[MODULE_ID]?.agentSelfEffect === true && e.flags?.[MODULE_ID]?.markTargetTokenUuid === tokenUuid,
    );
    if (!toRemove.length) continue;
    try {
      await actor.deleteEmbeddedDocuments("Item", toRemove.map((e) => e.id));
    } catch (err) {
      console.error(`#946: failed to remove ${actor.name}'s mark on ${tokenUuid}:`, err.message);
      try {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
        await whisperGmContent(
          `<p><strong>${esc(actor.name)}:</strong> could not remove ${toRemove.map((e) => esc(e.name)).join(", ")} from a defeated creature -- remove manually.</p>`,
        );
      } catch {
        // Reporting is best-effort; cleanup never blocks combat resolution.
      }
    }
  }
}

/** #1117: a temporary effect granting `dice` extra dice of weapon damage on
 * the actor's Strikes (the system's DamageDice rule element with no `dieSize`,
 * so the dice take the weapon's own die size -- needs live verification).
 * Returns the created item id, or null when it could not be created. */
export async function createMythicExtraDiceEffect(actor, item, dice) {
  try {
    const [created] =
      (await actor.createEmbeddedDocuments("Item", [
        {
          name: `Effect: ${item.name} (Mythic Points)`,
          type: "effect",
          img: item.img ?? "icons/svg/downgrade.svg",
          system: {
            slug: `effect-${item.slug}-mythic-extra-dice`,
            description: { value: `<p>${dice} extra ${dice === 1 ? "die" : "dice"} of weapon damage from Mythic Points spent on ${item.name}.</p>` },
            duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
            level: { value: actor.level ?? 0 },
            rules: [{ key: "DamageDice", selector: ["strike-damage"], diceNumber: dice, label: `${item.name} (Mythic Points)` }],
            tokenIcon: { show: false },
          },
          flags: { [MODULE_ID]: { agentSelfEffect: true, mythicExtraDice: true } },
        },
      ])) ?? [];
    return created?.id ?? null;
  } catch (err) {
    console.error(`#1117: creating ${item.name}'s extra-dice effect failed:`, err.message);
    return null;
  }
}

/** #947: the system effect duration for a targetEffect's own duration on
 * the ACTOR (the effect is the actor's): "until the end/start of your next
 * turn" is one round expiring at the actor's turn end/start. */
export function targetEffectDuration(durationSeconds) {
  if (durationSeconds === "actorNextTurnEnd") return { value: 1, unit: "rounds", expiry: "turn-end", sustained: false };
  if (durationSeconds === "actorNextTurnStart") return { value: 1, unit: "rounds", expiry: "turn-start", sustained: false };
  return npcPenaltyEffectDuration(durationSeconds);
}

/** #1118: the effects `applyApproximate` needs, bound to Foundry: a timed
 * marker effect on the target (agent-tagged, so combat-end cleanup finds it)
 * carrying the removeFromPlay flag, and the GM whisper. */
export function sequenceApproximateDeps(combatant, item) {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  return {
    label: item.name,
    createMarker: async ({ target, durationSeconds, restoreHidden, extras = null }) => {
      const [created] =
        (await target.actor.createEmbeddedDocuments("Item", [
          {
            name: `Effect: ${item.name} (removed from play)`,
            type: "effect",
            img: item.img ?? "icons/svg/aura.svg",
            system: {
              slug: `effect-${item.slug}-removed-from-play`,
              description: { value: `<p>${esc(target.name)} is removed from play by ${esc(combatant.name)}'s ${esc(item.name)}; its token returns when this effect ends.</p>` },
              duration: timedEffectDuration(durationSeconds),
              level: { value: combatant.actor?.level ?? 0 },
              rules: [],
              tokenIcon: { show: true },
            },
            flags: { [MODULE_ID]: { agentSelfEffect: true, [REMOVED_FROM_PLAY_FLAG]: { restoreHidden, tokenUuid: target.token?.uuid ?? null, ...(extras ?? {}) } } },
          },
        ])) ?? [];
      if (!created) throw new Error("the marker effect was not created");
      return created;
    },
    deleteMarker: (marker) => marker?.actor?.deleteEmbeddedDocuments?.("Item", [marker.id]) ?? null,
    whisper: (text) => whisperGmContent(`<p><strong>${esc(item.name)} (${esc(combatant.name)}):</strong> ${esc(text)}</p>`),
  };
}

/** #1855: puts `token` on `space` ({ x, y } pixels) when that footprint is
 * free of other visible tokens, else on the nearest free footprint (rings,
 * placement.mjs's freeSpot), inside the scene. Moves with `{ teleport: true }`
 * (a scripted placement, #141). Returns `{ moved, note? }`; with no free
 * footprint the token stays where it is. */
export async function placeReturningToken(token, space) {
  const gridSize = token.parent?.grid?.size ?? 100;
  const mine = footprint(token, gridSize);
  const wanted = { gx: Math.round(space.x / gridSize), gy: Math.round(space.y / gridSize), gw: mine.gw, gh: mine.gh };
  const occupied = otherVisibleTokenFootprints(token, gridSize);
  const rect = token.parent?.dimensions?.sceneRect;
  const inScene = (spot) =>
    !rect || (spot.gx * gridSize >= rect.x && spot.gy * gridSize >= rect.y && (spot.gx + spot.gw) * gridSize <= rect.x + rect.width && (spot.gy + spot.gh) * gridSize <= rect.y + rect.height);
  const free = (spot) => inScene(spot) && !occupied.some((o) => overlaps(spot, o));
  let destination = free(wanted) ? wanted : null;
  const filled = !destination;
  if (!destination) destination = freeSpot({ occupied, gx: wanted.gx, gy: wanted.gy, gw: wanted.gw, gh: wanted.gh, accept: inScene });
  if (!destination) return { moved: false, note: `${token.name ?? "A creature"} returns in place: its original space is filled and there is no free space nearby. Move it by hand.` };
  if (destination.gx === mine.gx && destination.gy === mine.gy) return { moved: false };
  await placeToken(token, { x: destination.gx * gridSize, y: destination.gy * gridSize });
  // #1979: a creature carrying Claim Wealth's stolen items vomits them up when a teleportation effect moves it.
  await releaseStolenItems(token.actor, token, { reason: "teleport", at: { x: destination.gx * gridSize, y: destination.gy * gridSize } });
  return { moved: true, ...(filled ? { note: `${token.name ?? "A creature"} returns to the nearest free space: its original space is now filled.` } : {}) };
}

/** #1120: a spellshape feat -- "if your next action is to Cast a Spell ...". Re-parses
 * the item (the reviewed modification must still match its text) and posts the feat
 * card; the PENDING RECORD is set by the turn-state transition once this reports
 * `performed`. Nothing is rolled or applied here. */
export async function executeSpellshapeFeat(combat, combatant, candidate) {
  const item = findFeatItem(combatant.actor, candidate.itemId);
  const descriptor = item ? parseTargetedFeat(item) : null;
  if (descriptor?.shape !== "spellshape" || !sameModification(descriptor.params.modification, candidate.modification)) return { performed: false };
  await spendTargetedFeatUse(item);
  return { performed: true, attacks: 0, text: `${item.name}: next spell gains ${describeModification(candidate.modification)}`, tone: "success" };
}

/** #1117: runs `run(extraDice)` after spending `candidate.mythicSpend` points.
 * The level is validated against the feat's own metadata (a forged level
 * never runs) and re-checked against the points on hand NOW -- a reaction may
 * have spent one since the list was built; either failure leaves the action
 * unspent. The points are spent BEFORE the effect and refunded exactly once
 * (gainMythic by use id) when the effect did not happen. A failed write
 * leaves everything untouched and reports to the GM. */
export async function executeMythicSpendFeat(combatant, candidate, descriptor, run) {
  const actor = combatant.actor;
  const k = candidate.mythicSpend;
  const levels = mythicSpendLevels({
    meta: descriptor.mythic,
    points: Number.MAX_SAFE_INTEGER,
    extraAllowed: descriptor.shape === "strikePlus",
  });
  if (!Number.isInteger(k) || !levels.includes(k)) return { performed: false };
  if (!canSpendMythic(actor, k)) return { performed: false };
  const useId = `${candidate.id ?? candidate.itemId}:${foundry.utils.randomID?.() ?? Math.random().toString(36).slice(2)}`;
  let spent;
  try {
    spent = await spendMythic(actor, k, { reason: candidate.name ?? candidate.slug, useId });
  } catch (err) {
    console.error(`#1117: spending ${k} Mythic Point(s) for ${candidate.name} failed:`, err.message);
    await whisperGmContent(`<p><strong>${candidate.name} (${combatant.name}):</strong> the Mythic Point write failed -- nothing was spent.</p>`);
    return { performed: false };
  }
  if (!spent) return { performed: false };
  let result;
  try {
    result = await run(k - descriptor.mythic.mythicCost);
  } catch (err) {
    console.error(`#1117: ${candidate.name} failed after spending its Mythic Points:`, err.message);
    result = { performed: false };
  }
  if (!result?.performed) {
    try {
      await gainMythic(actor, k, { reason: `refund ${candidate.name}`, useId });
    } catch (err) {
      console.error(`#1117: refunding ${k} Mythic Point(s) for ${candidate.name} failed:`, err.message);
      await whisperGmContent(`<p><strong>${candidate.name} (${combatant.name}):</strong> could not be used, and the ${k} Mythic Point(s) could not be refunded -- restore them by hand.</p>`);
    }
    return { performed: false };
  }
  return { ...result, mythic: { spent: k, before: spent.before, after: spent.after } };
}

/** #1873: whether the two re-resolved picks still form a legal Double Spellstrike pair now
 * (combined rank, per-pair slot and focus counts), through the same builder the vocabulary uses. */
export function doubleSpellstrikePairNow(actor, a, b) {
  const choice = (p) => ({ spell: p.spell, entry: p.entry, rank: spellstrikeSpellRank(p.spell) });
  const sameSpell = a.spell.id === b.spell.id && a.entry.id === b.entry.id;
  const pairs = doubleSpellstrikePairs(sameSpell ? [choice(a)] : [choice(a), choice(b)], {
    actorLevel: Number(actor?.system?.details?.level?.value ?? actor?.level),
    focusPoints: actor?.system?.resources?.focus?.value ?? 0,
    slotsAvailable: (e, spell) => spellCastsLeft(spell, e),
    sharedPool: spontaneousSlotPool,
  });
  return pairs.some((p) => (p.first.spell.id === a.spell.id && p.second.spell.id === b.spell.id) || (p.first.spell.id === b.spell.id && p.second.spell.id === a.spell.id));
}

/**
 * #1874: rolls the system's own Recall Knowledge action for `actor` about `target` (a combatant) with `statistic`.
 * Read against pf2e 8.7.2 (pf2e.mjs): `game.pf2e.actions` is a Collection keyed by slug (118668), so `.get("recall-knowledge")`
 * is the action (the legacy macro functions `runManeuverCheck` uses do not include it); its variant's `use(options)` (116781)
 * needs `options.statistic`, fills a hidden `difficultyClass` from the target NPC's `identificationDCs` (only when `options.target`
 * is an ActorPF2e or a TokenPF2e PLACEABLE, so a plain { actor, token } would silently fall back to the user's own targets), and
 * resolves to an Array of the callback arguments `{ actor, message, outcome, roll }` (SingleCheckActionVariant.use, 114395-114412);
 * `outcome` is the degree, null/undefined when the check had no DC. The roll options ride on `options.rollOptions`, which is how the
 * Magus's Analysis item's own `maguss-analysis` FlatModifier applies its +1. Dialogs are suppressed (the AI cannot answer one) and
 * the wait is bounded like a maneuver check. #3266: `dc` (a number) is passed as the hidden `difficultyClass` the variant honours when given (its
 * `!e.difficultyClass` guard), for a caller whose rule fixes the DC whatever skill is rolled (Sage's Analysis: any of five skills against the standard DC; the
 * system sets one only for a skill in the target's own `identificationDCs.skills`). Never throws; `{ rolled: false, outcome: null }` when no check could be rolled.
 */
export async function runRecallKnowledge(actor, target, { statistic, rollOptions = [], dc = null } = {}) {
  const none = { rolled: false, outcome: null };
  try {
    const action = globalThis.game?.pf2e?.actions?.get?.("recall-knowledge");
    if (!action?.use || !statistic) return none;
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), MANEUVER_CHECK_TIMEOUT_MS);
    });
    try {
      const returned = await withDialogsSuppressed(() => Promise.race([
        action.use({ actors: [actor], statistic, target: target.token?.object ?? target.actor, rollOptions: [...rollOptions, ...(target.token?.uuid ? [`${RECALL_TARGET_OPTION}:${target.token.uuid}`] : [])], event: null, ...(Number.isFinite(dc) ? { difficultyClass: { value: dc, visible: false } } : {}) }),
        timeout,
      ]));
      if (!Array.isArray(returned) || returned.length === 0) return none;
      const outcome = returned.map((r) => r?.outcome).find((o) => typeof o === "string" && o) ?? null;
      return { rolled: true, outcome };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1874: Recall Knowledge failed:`, err?.message ?? err);
    return none;
  }
}

/** #1390: loads one round into the wielded weapon `weaponId` with a single Interact, re-reading everything now.
 * The weapon, or null when it is no longer wielded, needs more than one Interact, has nothing to load or no ammunition. */
export async function reloadOneInteract(actor, weaponId) {
  const weapon = wieldedWeapons(actor).find((w) => w.id === weaponId);
  if (!weapon || !reloadsWithOneInteract(actor, weapon)) return null;
  const ammo = findReloadAmmo(actor, weapon);
  if (!ammo) return null;
  try {
    await weapon.attach(ammo, { quantity: 1, stack: true });
    return weapon;
  } catch (err) {
    console.warn("#1390: reload failed:", err?.message ?? err);
    return null;
  }
}

/** #1876: a misfire. The base rule (firearm-state.mjs MISFIRE_RULE, pinned from the owner's text) jams the firearm:
 * the attack is an automatic critical failure and an Interact must clear the jam before it can be reloaded or
 * fired. Null while the rule is unpinned (the feats are then off and never reach here). */
export async function applyMisfire(combat, combatant, weapon) {
  const outcome = misfireOutcome();
  if (!outcome) return null;
  await weapon.setFlag(MODULE_ID, JAMMED_FLAG, true);
  const backup = await offerInstantBackup(combat, combatant, weapon); // #2290: never throws
  return { text: backup ? `${outcome.text}; ${backup}` : outcome.text };
}

/** #1876: Final Shot's aftermath, "Regardless of your roll, after the attack you're Off-Guard until the start of
 * your next turn and Stunned 1", as one effect on the shooter that grants both conditions (a turn-start expiry,
 * counted from the shooter's own initiative as #1762 does). Tagged agentSelfEffect so combat end removes it. */
export function finalShotAftermathSource(combatant, item) {
  const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
  return {
    name: `Effect: ${item?.name ?? "Final Shot"}`,
    type: "effect",
    img: item?.img ?? "icons/svg/clockwork.svg",
    system: {
      description: { value: "<p>After the attack you are Off-Guard until the start of your next turn and Stunned 1.</p>" },
      duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
      ...(initiative === null ? {} : { start: { value: globalThis.game?.time?.worldTime ?? 0, initiative } }),
      rules: [
        { key: "GrantItem", uuid: conditionItemUuid("off-guard"), inMemoryOnly: true },
        { key: "GrantItem", uuid: conditionItemUuid("stunned"), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value: 1 }] },
      ],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true } }, // #2878: "until the start of your next turn"
  };
}

/** #1607: flags the condition item `increaseCondition` returned with the
 * family that applied it (`flags.pf2e-dungeon-crawl.sourceFamily`), so a later
 * save can tell this ability's condition from any other. The tag lives on the
 * condition, so it lapses with it. */
export async function tagConditionSource(item, sourceFamily, sourceActorId = null) {
  if (!sourceFamily || !item) return;
  try {
    await item.setFlag(MODULE_ID, "sourceFamily", sourceFamily);
    // #1784: and the creature that applied it (flags.pf2e-dungeon-crawl.sourceActorId).
    if (sourceActorId) await item.setFlag(MODULE_ID, "sourceActorId", sourceActorId);
  } catch (err) {
    console.error(`${MODULE_ID} | #1607: tagging ${item.slug ?? "condition"} failed:`, err?.message);
  }
}

/** #935: a penalty outcome ("a -1 status penalty to attack rolls for 1
 * minute") as a small effect item on the target, the shape of the system's
 * own bestiary effects (Effect: Hamstring: `type: "effect"`, a
 * `system.duration`, one FlatModifier rule per selector). The item's own
 * duration expires it -- the system's effect handling, not a module sweep
 * (unlike conditions, which carry no duration). The NPC is the effect's
 * origin, so the system counts its duration from the NPC's turn. Throws on
 * a failed creation (the caller reports it). */
export async function applyTimedPenalty(combatant, item, target, penalty) {
  await createTimedEffectFromRules(
    combatant,
    item,
    target,
    penalty.selectors.map((selector) => ({
      key: "FlatModifier",
      selector,
      type: penalty.type,
      value: penalty.value,
    })),
    penalty.durationSeconds,
    {
      name: `${item?.name ?? "NPC ability"} (penalty)`,
      img: item?.img ?? "icons/svg/downgrade.svg",
      description: `<p>${describeNpcPenalty(penalty)}, from ${item?.name ?? "an NPC ability"}.</p>`,
      flags: { [MODULE_ID]: { npcAbilityPenalty: true } },
    },
  );
}

/** #1784: flags the raised condition with this creature's family and id so later uses see it as theirs. */
export async function claimRaisedCondition(target, raise, raiseState) {
  try {
    const item = target.actor?.getCondition?.(raise.slug) ?? raiseState.item;
    await item?.setFlag?.(MODULE_ID, "sourceFamily", raise.family);
    if (raiseState.actorId) await item?.setFlag?.(MODULE_ID, "sourceActorId", raiseState.actorId);
  } catch (err) {
    console.error(`${MODULE_ID} | #1784: flagging the raised ${raise.slug} failed:`, err?.message);
  }
}

/** #1610: Corrupt Water's confirmation step. `queue` holds the creatures whose
 * failed save put liquid items at risk. Only the active GM's client opens the
 * dialog (the agent seat and a non-GM client auto-cancel); only ticked items are
 * deleted, the owning players are whispered what was destroyed, the GM gets a
 * result card, and each creature's turn-card line notes the outcome. Never
 * throws; a cancel, close or timeout destroys nothing. */
export async function resolveItemDestruction({ item, queue, results, gmLines }) {
  const L = (key, data = {}) =>
    Object.entries(data).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, String(v)), game.i18n?.localize?.(`PF2EDC.Dungeon.Combat.ItemDestruction.${key}`) ?? key);
  const label = (e) => `${e.name}${e.quantity > 1 ? ` x${e.quantity}` : ""}`;
  const noteTargets = (note) => {
    for (const { target } of queue) {
      const entry = results.find((r) => r.targetId === target.id);
      if (entry) entry.applied = [entry.applied, note].filter(Boolean).join(", ");
    }
  };
  try {
    // The key is the combatant id: unlinked tokens share their actor's id.
    const entries = queue.map(({ target, items }) => ({ actorId: target.id, name: target.name, items }));
    const selection = (game.users?.activeGM?.isSelf ?? game.user?.isGM) ? await confirmDestruction(entries) : null;
    if (!selection?.length) {
      const none = L("NoneDestroyed", { ability: item.name });
      gmLines.push(none);
      noteTargets("no items destroyed");
      await whisperGmContent(`<p>${foundry.utils.escapeHTML(none)}</p>`);
      return;
    }
    const actorOf = new Map(queue.map(({ target }) => [target.id, target]));
    const { destroyed, failed } = await applyDestruction(selection, {
      entries,
      deleteItems: (actorId, ids) => actorOf.get(actorId).actor.deleteEmbeddedDocuments("Item", ids),
    });
    const esc = (v) => foundry.utils.escapeHTML(String(v));
    const cardLines = [];
    for (const [actorId, target] of actorOf) {
      const mine = destroyed.filter((d) => d.actorId === actorId);
      if (!mine.length) continue;
      const items = mine.map(label).join(", ");
      cardLines.push(L("CardDestroyed", { ability: item.name, creature: target.name, items }));
      const entry = results.find((r) => r.targetId === target.id);
      if (entry) entry.applied = [entry.applied, `destroyed ${items}`].filter(Boolean).join(", ");
      const owners = Array.from(game.users ?? [])
        .filter((u) => !u.isGM && target.actor?.testUserPermission?.(u, "OWNER"))
        .map((u) => u.id);
      if (owners.length) await ChatMessage.create({ content: `<p>${esc(L("Destroyed", { ability: item.name, items }))}</p>`, whisper: owners });
    }
    for (const f of failed) cardLines.push(L("Failed", { ability: item.name, items: f.name }));
    if (!destroyed.length && !failed.length) cardLines.push(L("NoneDestroyed", { ability: item.name }));
    gmLines.push(...cardLines);
    await whisperGmContent(cardLines.map((l) => `<p>${esc(l)}</p>`).join(""));
  } catch (err) {
    console.error(`${MODULE_ID} | #1610: ${item.name} item destruction failed:`, err?.message ?? err);
    gmLines.push(`${item.name}: item destruction failed (${err?.message ?? err}) -- resolve by hand`);
  }
}

/** #1102: the `sustaining` record a use of a sustainable ability leaves on its source. */
export function buildSustainingEntry({ combat, combatant, item, descriptor, abilitySlug, sustained, priorEntry }) {
  const { sustain } = descriptor;
  const reRolled = new Set(sustained.map((t) => t.id));
  return {
    abilityName: item.name,
    actionName: sustain.actionName ?? "Sustain",
    itemId: item.id,
    abilitySlug,
    combatId: combat.id,
    sourceCombatantId: combatant.id,
    targets: [...(priorEntry?.targets ?? []).filter((t) => !reRolled.has(t.id)), ...sustained],
    roundsSustained: 0,
    maxRounds: sustain.maxRounds ?? null,
    repeatsWithoutSave: sustain.repeatsWithoutSave === true,
    until: sustain.expiry ? endOfTargetsNextTurn(combat, combatant.id) : null,
    shape: descriptor.shape ?? null,
    dismissible: sustain.dismissible === true,
    allyDesignation: sustain.allyDesignation ?? null,
    trustedAllies: [],
    compulsion: descriptor.compulsion ?? null,
    sourceMoved: false,
  };
}

/** `preUpdateToken` half: remembers the old position of a token that is about
 * to move. Never throws. */
export function rememberTokenPosition(tokenDoc, changes) {
  try {
    if (!tokenDoc?.id || (changes?.x === undefined && changes?.y === undefined)) return;
    sustainPrevPositions.set(tokenDoc.id, { x: tokenDoc.x, y: tokenDoc.y });
  } catch (err) {
    console.error(`${MODULE_ID} | #1626: remembering a token position failed:`, err?.message);
  }
}

/**
 * #1626: Hypnosis ("if the naga moves") tracked by event. When the updated
 * token is the source of a live compulsion record still waiting for its
 * source to move, and its grid cell really changed, the record is marked
 * `sourceMoved: true` (once). Active GM only; sub-cell resnap/drift writes
 * (#87) never change the cell, so they never count. Returns how many records
 * were marked; never throws. deps: { isActiveGm, combat, previousPosition }.
 */
export async function markSustainedSourceMoved(tokenDoc, changes, deps = {}) {
  try {
    if (changes?.x === undefined && changes?.y === undefined) return 0;
    const remembered = sustainPrevPositions.get(tokenDoc?.id);
    sustainPrevPositions.delete(tokenDoc?.id);
    const isActiveGm = deps.isActiveGm ?? (() => !!game.users?.activeGM?.isSelf);
    if (!isActiveGm()) return 0;
    const combat = (deps.combat ?? (() => game.combat))();
    if (!combat || !tokenDoc?.id) return 0;
    const source = Array.from(combat.combatants ?? []).find((c) => (c.tokenId ?? c.token?.id) === tokenDoc.id);
    if (!source?.actor) return 0;
    const slugs = pendingMoveMarks(source.actor);
    if (!slugs.length) return 0;
    const previous = deps.previousPosition ? deps.previousPosition(tokenDoc) : remembered;
    const next = { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y };
    // No remembered old cell (the pre-update ran on another client): a
    // position change cannot be told from drift, so count it as a move.
    const gridSize = combat.scene?.grid?.size ?? tokenDoc.parent?.grid?.size ?? 100;
    if (previous && !cellChanged(previous, next, gridSize)) return 0;
    let marked = 0;
    const records = readSustaining(source.actor);
    for (const slug of slugs) {
      if (await recordSustaining(source.actor, slug, { ...records[slug], sourceMoved: true })) marked += 1;
    }
    return marked;
  } catch (err) {
    console.error(`${MODULE_ID} | #1626: marking a sustained source as moved failed:`, err?.message);
    return 0;
  }
}

/** A refreshing ability needs the target to still carry its effect; one that
 * repeats without a save restores it, so only presence in the area matters. */
export function sustainHasEffect(source, target, entry, t) {
  if (entry.repeatsWithoutSave) return true;
  const item = actorActionItems(source.actor).find((i) => i.id === entry.itemId);
  const degree = item ? parseSaveAbility(item)?.degrees?.[t.outcome] : null;
  const slugs = (degree?.conditions ?? []).map((c) => c.slug);
  return slugs.length === 0 || slugs.some((slug) => troopHasCondition(target.actor, slug));
}

export function dismissDepsFor(combat) {
  return {
    targetOf: (id) => combatantById(combat, id),
    removeMark: async (target, t) => {
      if (t.effectId && target.actor?.items?.get?.(t.effectId)) await target.actor.deleteEmbeddedDocuments("Item", [t.effectId]);
    },
  };
}

/** #1102: when a combat ends, its sustained records and Mark Target effects
 * go with it ("1 day or until combat end"). Called from module.mjs's
 * deleteCombat hook. */
export async function clearSustainingForCombat(combat) {
  for (const source of Array.from(combat?.combatants ?? [])) {
    try {
      for (const [slug, entry] of Object.entries(readSustaining(source.actor))) {
        if (!entry || entry.combatId !== combat.id) continue;
        for (const t of entry.targets ?? []) {
          if (!t.effectId) continue;
          const target = combatantById(combat, t.id);
          if (target?.actor?.items?.get?.(t.effectId)) await target.actor.deleteEmbeddedDocuments("Item", [t.effectId]);
        }
        await recordSustaining(source.actor, slug, null);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1102: clearing sustained records at combat end failed:`, err?.message);
    }
  }
}

/** #925: appends one record to the per-combat AI action log
 * (`flags.pf2e-dungeon-crawl.agentLog` on the Combat document, deleted with
 * it when resolveCombat deletes the combat -- no cleanup code needed).
 * `index` is 0-based per (combatantId, round). Never throws: a failed write
 * is logged and the turn goes on. Returns the stored record, or null. */
export async function appendAgentActionRecord(combat, record) {
  try {
    const current = combat.getFlag(MODULE_ID, "agentLog");
    const log = Array.isArray(current) ? current : [];
    const index = log.filter(
      (r) => r?.combatantId === record.combatantId && r?.round === record.round,
    ).length;
    const stored = { ...record, index };
    await combat.setFlag(MODULE_ID, "agentLog", [...log, stored]);
    return stored;
  } catch (err) {
    console.error(`${MODULE_ID} | #925: appending the AI action record failed:`, err?.message);
    return null;
  }
}

/** #925: creates the consolidated AI turn card on the first logged action of
 * `combatantId` in `round`, and re-renders it in place for every later one --
 * one ChatMessage per (combatant, round), its id kept in
 * `flags.pf2e-dungeon-crawl.agentTurnCards` ({"<combatantId>:<round>": id})
 * on the Combat. A card whose message was deleted is recreated. The card is
 * public unless the first action's record is GM-only (the acting token was
 * hidden from players), in which case it is a GM whisper; a later GM-only
 * row in a public card is itself GM-only (renderAgentTurnCardHtml). Never
 * throws: a failing create/update is logged and the turn goes on. */
export async function renderAgentTurnCard(combat, combatantId, round) {
  try {
    const records = (combat.getFlag(MODULE_ID, "agentLog") ?? []).filter(
      (r) => r?.combatantId === combatantId && r?.round === round,
    );
    if (!records.length) return;
    const content = renderAgentTurnCardHtml({ round, records, combatantId });
    const cards = combat.getFlag(MODULE_ID, "agentTurnCards") ?? {};
    const key = `${combatantId}:${round}`;
    const existing = cards[key] ? game.messages?.get?.(cards[key]) : null;
    if (existing) {
      await existing.update({ content });
      return;
    }
    const combatant = combatantById(combat, combatantId);
    // #2143: an offered-options record is always GM-only and may come first; it must not make the whole card a GM whisper.
    const firstIsGmOnly = [...records].filter((r) => r?.type !== "offeredOptions").sort((a, b) => (a.index ?? 0) - (b.index ?? 0))[0]?.visibility === "gm";
    const speaker =
      typeof ChatMessage.getSpeaker === "function"
        ? ChatMessage.getSpeaker({ actor: combatant?.actor, token: combatant?.token })
        : undefined;
    const message = await ChatMessage.create({
      content,
      ...(speaker ? { speaker } : {}),
      flags: { [MODULE_ID]: { agentTurnCard: { combatId: combat.id, combatantId, round } } },
      ...(firstIsGmOnly
        ? { whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) }
        : {}),
    });
    if (message?.id) {
      await combat.setFlag(MODULE_ID, "agentTurnCards", { ...cards, [key]: message.id });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #925: rendering the AI turn card failed:`, err?.message);
  }
}

/** #925: the name the table sees for combatant `id` -- PF2e's own token
 * name visibility (metagame setting + TokenDocument#playersCanSeeName) is
 * respected so the public card never reveals a name PF2e itself hides. */
export function agentDisplayName(combat, id) {
  const c = combatantById(combat, id);
  if (!c) return null;
  const hideNames = game.pf2e?.settings?.tokens?.nameVisibility === true;
  if (hideNames && c.token?.playersCanSeeName === false) return "an unknown creature";
  return c.token?.name ?? c.name ?? null;
}

/** #952: the record fields for `decisionInfo` = `{alternatives?,
 * moreCount?, meta?, fallbackReason?}`; absent ones are left off the record
 * entirely, so an old-style record and a details-free one look the same. */
export function decisionDetailFields(decisionInfo) {
  if (!decisionInfo || typeof decisionInfo !== "object") return {};
  const out = {};
  if (Array.isArray(decisionInfo.alternatives) && decisionInfo.alternatives.length) {
    out.alternatives = decisionInfo.alternatives;
    out.moreCount = Number.isInteger(decisionInfo.moreCount) ? decisionInfo.moreCount : 0;
  }
  const meta = decisionInfo.meta;
  if (meta && typeof meta === "object" && !Array.isArray(meta) && Object.keys(meta).length) out.meta = meta;
  if (typeof decisionInfo.fallbackReason === "string" && decisionInfo.fallbackReason) {
    out.fallbackReason = decisionInfo.fallbackReason;
  }
  // #1009: the turn's candidate-stage block, on its first record only.
  const stage = decisionInfo.candidateStage;
  if (stage && typeof stage === "object" && !Array.isArray(stage) && Object.keys(stage).length) {
    out.candidateStage = stage;
  }
  // #1188: the GM's answer on a soul-ability confirmation card.
  const c = decisionInfo.confirmation;
  if (c && typeof c === "object" && !Array.isArray(c) && c.requested === true && SOUL_CONFIRMATION_ANSWERS.has(c.answer)) {
    out.confirmation = c;
  }
  return out;
}
