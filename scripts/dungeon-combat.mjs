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
import { makeFoundryApi, SIZE_ORDER } from "./foundry-api.mjs";
import { areHostile, forceIdOf, readForces, recordAttack } from "./force-hostility.mjs";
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
import {
  initAgentTurnState,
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
} from "./agent-candidates.mjs";
import { NOOP_TIMER, createSetupTimer, summarizeSetup, formatSetupLine } from "./setup-timing.mjs";
import { evaluateRandomTableRoll, announceRandomTableRoll } from "./npc-random-table.mjs";
import { parseSaveAbility, describeNpcAbility, describeNpcPenalty, npcAbilityExcludesTarget } from "./npc-ability-parse.mjs";
import { parseMovementAbility, npcMoveBudget, describeNpcMove, affectedCreaturesAlongPath, scorePathHits } from "./npc-move-parse.mjs";
import { immuneToCriticalHits, doubleOnCrit, applyGrabOnHit, applyChargeExtraDamage, applyStrikeDamageBonus, applyPostHitSave, releaseExpiredGrab, splitStrides, runStrideStrikes, runStrideStrikeChain } from "./npc-move-trailing.mjs";
import { makeTerrainContext } from "./terrain.mjs";
import { isAtopRockOrEarth } from "./rock-earth-terrain.mjs";
import { findMagicalDarknessAreasAt } from "./magical-darkness.mjs";
import { unevenZoneFor, walkStepsBalanced } from "./terrain-balance.mjs";
import { buildCellCost } from "./terrain-modes.mjs";
import { sizeAtMost, trampleBudget, trampleSetAlong, rankTrampleRoutes, trampleMultiplier } from "./npc-trample.mjs";
import { parseStrikePlusAbility, describeStrikePlus, lastActionSatisfies } from "./npc-strike-shapes.mjs";
import {
  applyEquipmentDamage,
  applyPassiveEquipmentRiders,
  erosionAuraBearers,
  auraHardnessReduction,
} from "./strike-equipment-riders.mjs";
import { parseSelfAbility, describeNpcSelfAbility } from "./npc-self-parse.mjs";
import { transformCombatant } from "./combatant-transform.mjs";
import { standardArmorClass } from "./npc-corpse-targeting-parse.mjs";
import { readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied, clearHeldBrain, SECURE_BRAIN_SLUG } from "./npc-brain-collect.mjs";
import { auraRadiusFeet, averageHealFormula } from "./npc-area-heal.mjs";
import { buildSoulStakesText, soulConfirmCardHtml, soulConfirmRecord, soulConfirmResolvedContent } from "./soul-confirm.mjs"; // #1188
import { dyingStakes, readTrapSoulGems, dyingTargetScore, soulReturnCandidates, useTrapSoulGem, soulAbilityPolicy, targetIsPc, readSoulMode, readSoulTimeoutS, SOUL_ALWAYS_ALLOWED_FLAG } from "./npc-dying-abilities.mjs";
import { isPcDead, writePcCorpseRecords, recordCorpseConsumed } from "./pc-corpses.mjs";
import { corpseDisplayName, writeCorpseRecord, readCorpseRecord, corpsesNear, isConsumedBy, markConsumed, describeCorpseAge } from "./corpses.mjs";
import { handleBreathMessage, bindSuffocationCard, registerAirActions, markModuleDeletion } from "./breath-hooks.mjs";
import { isUnlimitedCurse, restoreCursesOf, postCurseCard, bindCurseCard, handleCounteractMessage, refreshTokenFilter } from "./curse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules, timedEffectDuration, startSuffocating } from "./save-outcome-effects.mjs";
import {
  onCombatantTurnStart as saveOutcomeTurnStart,
  onCombatantTurnEnd as saveOutcomeTurnEnd,
  restrictCandidates,
  executeEscapeSave,
  restrictionFor,
  resolveSuffocationRoll,
  suppressCurseCandidates,
  executeSuppressCurse,
} from "./save-outcome-hooks.mjs";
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
import { loadProseAbilityTable } from "./npc-prose-table.mjs";
import { formNote, formRestrictsStrike } from "./form-state.mjs";
import { buildNpcProseVocabulary } from "./npc-prose-abilities.mjs";
import { executeNpcProseCandidate, endProseToggles, endForms, onFormEffectDeleted } from "./npc-prose-execute.mjs";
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
import { footprint, overlaps } from "./placement.mjs";
import { readPacingSetting, walkTokenThroughSteps } from "./token-walk.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { markResolving, clearResolving, returnFromEncounterScene } from "./encounter-scene.mjs";
import { coverFlatEffectData } from "./cover-items.mjs";
import { coverBetween, COVER_BONUS } from "./cover-calc.mjs";
import {
  playStrikeSound,
  playSpellSaveSound,
  playAttackSpellSound,
  playCreatureDeathSound,
} from "./dungeon-sound.mjs";
import {
  postStrikeRiderReminder,
  postCriticalSpecializationReminder,
  resolveGrabRider,
  resolveKnockdownRider,
  resolveAthleticsRider,
  PUSH_RIDER_SLUGS,
  recordGrab,
  clearGrabsInvolving,
  currentGrabTarget,
  releaseGrab,
  grabRecordOf,
  onGrabRecorded,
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
import { buildFeatureContext, divineSlotCastRecorded, readFeatureState, recordOathInvoked, recordStrikeHarm } from "./agent-feature-state.mjs";
import {
  CHOICE_EFFECT_ALLOWLIST,
  CHOICE_ENTRIES_PER_FEAT_CAP,
  legalChoices,
  isUnsafeChoiceEffect,
  applyChoice,
} from "./feat-effect-choices.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { parseTargetedFeat, summarizeTargetedFeat } from "./feat-action-shapes.mjs";
import { applyModificationToCast, describeModification, sameModification, spellshapeCastFailed, spellshapeHistory } from "./spellshape-state.mjs";
import { mythicSpendLevels } from "./feat-action-allowlist.mjs";
import {
  KINETIC_SLUGS,
  auraEffectSource,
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
import { REMOVED_FROM_PLAY_FLAG, applyApproximate, resolveFeatDC, restoreFromPlay, runSequence, sequenceRequirementsHold } from "./feat-action-sequences.mjs";
import {
  ANTAGONIZE_FEAT_SLUG,
  readAntagonizeMap,
  frightenedFloorFor,
  sensesAntagonizer,
  evaluateAntagonizeEntry,
  isHostileCheckContext,
  hostileTargetIdsOf,
} from "./antagonize.mjs";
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
  reactionCandidateId,
  degreeOfSuccess,
  parseCrumbleDepthFeet,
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
} from "./npc-reactions-ally.mjs"; // #962
import { isMagicalSave, saveBonusOutcome } from "./character-reaction-feats.mjs";
import { saveReactionApplies, runSaveReaction, saveTraits, isHarmfulCondition } from "./npc-reactions-saves.mjs";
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
  detectChariotDamage,
  stashHpBefore,
  noteCriticalDamage,
  clearCriticalHint,
  awaitChariotTransition,
  loadOstoviteTables,
  cachedOstoviteTables,
  scuttleCandidates,
  scoreScuttleCell,
  pickScuttleCell,
} from "./ostovite-chariot.mjs";
import {
  resolveAmbushReactions,
  applyInitiativeReactions,
  grantAnchoriteQuickened,
  findStealthInitiativeNpcs,
  HOWL_DC,
  HOWL_IMMUNITY_FLAG,
} from "./npc-ambush.mjs";
import { splitmix32, seedFromString } from "./prng.mjs";
import { unableToChoose, chooseEnemyOutcomeByPolicy, ironCommandDice, ironCommandExtraSpiritDamage } from "./enemy-choice.mjs"; // #1030
import { scheduleConditionRemoval } from "./condition-timers.mjs"; // #1030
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
} from "./stealth-detection.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
// #361 revert of #141's own fix -- see dungeon-follow.mjs's own matching
// comment for the full story: {animation:{duration:0}} correctly stopped
// the interrupted-animation drift #141 diagnosed, but live-confirmed it
// also reliably triggers a genuine Foundry v14 core bug in its own
// #preUpdateMovement, aborting the calling function before any move could
// complete -- strictly worse than the drift it fixed. Reverted pending a
// fix that doesn't trigger the Foundry-core bug (see #361).

/** Ids of the actual party characters — this module's own definition of
 * "a real party member," used instead of Foundry's `hasPlayerOwner` wherever
 * a combatant needs to be told apart from an automated one. A solo-GM world
 * with no separate player-role users (confirmed live on the real deployed
 * world: one `Gamemaster`-role user owns every party actor directly) makes
 * `hasPlayerOwner` false for actual party characters too, since that getter
 * only counts non-GM users — this membership check doesn't depend on how
 * the world's users/ownership happen to be set up. */
export function partyActorIds() {
  return new Set((game.actors?.party?.members ?? []).map((m) => m.id));
}

/** Whether a combatant with this actor id should default to
 * agent-controlled: every non-party actor always does (unchanged NPC
 * behavior); a party actor only does when this run flagged it AI-controlled
 * at start (#20 — its owning player isn't logged in). */
export function isAgentEligible(actorId, partyIds, aiControlledIds) {
  return !partyIds.has(actorId) || aiControlledIds.has(actorId);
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
    aiControlledIds: new Set(run?.aiControlledActorIds ?? []),
    isGmLess: isGmLessRunState(run),
    partyIds: partyActorIds(),
    sourceIsAi,
  });
}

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
  return ownersOf(reactor, { sourceIsAi }).length > 0;
}

/** #1386: whether `source` (a combatant) is AI-controlled. */
function isAiSource(source) {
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
function combatantTokens(scene, flagKey, flagValue) {
  const monsterTokens = scene.tokens.filter(
    (t) =>
      t.getFlag(MODULE_ID, flagKey) === flagValue &&
      !t.getFlag(MODULE_ID, "coverItem") &&
      !t.getFlag(MODULE_ID, "trapHazard"),
  );
  const partyIds = partyActorIds();
  const partyTokens = scene.tokens.filter((t) => partyIds.has(t.actor?.id));
  return [...monsterTokens, ...partyTokens];
}

/**
 * Every non-party combatant defaults to agent-controlled
 * (flags["pf2e-dungeon-crawl"].agentControlled) the instant it's added to a Combat — a GM can disable it
 * per-combatant via the Combat Tracker's own context menu (module.mjs's
 * getCombatTrackerEntryContext hook). Party combatants never get the flag,
 * matching the partyActorIds() split ITEM-8's own reopening already uses.
 */
async function createCombat(scene, flagKey, flagValue, { forces = null } = {}) {
  const tokens = combatantTokens(scene, flagKey, flagValue);
  if (!tokens.length) return null;
  const combat = await Combat.create({ scene: scene.id });
  await combat.setFlag(MODULE_ID, flagKey, flagValue);
  // #1083: multi-force encounters carry their forces table from the start.
  if (forces) await combat.setFlag(MODULE_ID, "forces", forces);
  const partyIds = partyActorIds();
  const aiControlledIds = new Set(
    getRunState(scene.id)?.aiControlledActorIds ?? [],
  );
  const combatants = await combat.createEmbeddedDocuments(
    "Combatant",
    tokens.map((t) => ({
      tokenId: t.id,
      sceneId: scene.id,
      ...(isAgentEligible(t.actor?.id, partyIds, aiControlledIds)
        ? { flags: { [MODULE_ID]: { agentControlled: true } } }
        : {}),
    })),
  );
  return { combat, combatants, partyIds };
}

export async function startCombat(scene, flagKey, flagValue, { forces = null } = {}, deps = {}) {
  const created = await createCombat(scene, flagKey, flagValue, { forces });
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

/** #1327: combat ids whose pending-initiative finish is running (guards two
 * players rolling at once / Start now racing the last roll). */
const finishing = new Set();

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

/** #616: display conditions this module applies to a sneaker. */
const DISPLAY_CONDITIONS = new Set([DETECTION.UNNOTICED, DETECTION.UNDETECTED]);

const stealthDefaults = {
  rollStealth: (actor) =>
    withDialogsSuppressed(() => actor.skills.stealth.roll({ createMessage: true })),
  hasCondition: (actor, slug) =>
    Boolean(actor.hasCondition?.(slug) ?? actor.conditions?.bySlug?.(slug)?.length),
  // #616: Statistic#roll resolves to the CheckRoll, which carries
  // degreeOfSuccess (0 crit fail .. 3 crit success). Falling back to the last
  // chat message's context outcome is racy under concurrent rolls, so it is
  // only used when the roll result itself is unavailable.
  rollPerception: (actor, dc) =>
    withDialogsSuppressed(async () => {
      const roll = await actor.perception.roll({ dc: { value: dc }, createMessage: true });
      const byDegree = ["criticalFailure", "failure", "success", "criticalSuccess"];
      if (byDegree[roll?.degreeOfSuccess]) return byDegree[roll.degreeOfSuccess];
      // Fallback only when the roll carried no degree AND the newest chat
      // message is this actor's own roll (racy otherwise).
      const last = game.messages?.contents?.at(-1);
      const speakerActor = last?.actor?.id ?? last?.speaker?.actor;
      return speakerActor === actor.id
        ? (last?.flags?.pf2e?.context?.outcome ?? "failure")
        : "failure";
    }),
  setCondition: async (actor, slug, active) => {
    if (active) await actor.increaseCondition(slug);
    else await actor.decreaseCondition(slug, { forceRemove: true });
  },
  chat: async (key, data) => {
    const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
    const safe = Object.fromEntries(
      Object.entries(data ?? {}).map(([k, v]) => [k, esc(v)]),
    );
    await ChatMessage.create({ content: game.i18n.format(key, safe) });
  },
};

/**
 * #616: Rolls initiative for a freshly created combat. Party members who are
 * Avoiding Notice roll Stealth (PF2e "Initiative with Stealth"); everyone else
 * goes through `combat.rollInitiative` exactly as before. With no sneaker this
 * is a single unchanged `rollInitiative(allIds, {skipDialog:true})` call and
 * nothing else. Otherwise it stores the detection matrix
 * (`flags[MODULE_ID].detection`) and, for display, applies the `unnoticed` /
 * `undetected` condition when uniform across hostiles (recorded in
 * `appliedConditions` so `clearDetection` removes only what we added).
 */
export function findSneakers(combatants, partyIds) {
  const partyCombatants = combatants.filter((c) => partyIds.has(c.actor?.id));
  const sneakingActorIds = new Set(
    avoidingNoticeActorIds(
      partyCombatants.map((c) => ({
        id: c.actor.id,
        exploration: c.actor.system?.exploration ?? [],
        items: Array.from(c.actor.items ?? []).map((i) => ({ id: i.id, slug: i.slug })),
      })),
    ),
  );
  return partyCombatants.filter(
    (c) => sneakingActorIds.has(c.actor.id) && c.actor.skills?.stealth,
  );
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

const ambushEscape = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
const ambushChatDeps = () => ({ esc: ambushEscape, chat: (content) => ChatMessage.create({ content }) });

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
  const sneakerSides = new Set(sneakers.map((c) => c.token?.disposition));
  const hasForces = !!readForces(combat);
  const hostiles = combatants.filter(
    (c) =>
      !sneakerIds.has(c.id) &&
      !partyIds.has(c.actor?.id) &&
      (hasForces
        ? sneakers.some((sn) => areHostile(combat, sn, c))
        : [...sneakerSides].some((side) => c.token?.disposition !== side)),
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
  await combat.setFlag(MODULE_ID, "detection", matrix);

  const applied = {};
  for (const r of rolled) {
    const slug = uniformCondition(matrix, r.combatant.id);
    if (!DISPLAY_CONDITIONS.has(slug)) continue;
    if (d.hasCondition(r.combatant.actor, slug)) continue;
    await d.setCondition(r.combatant.actor, slug, true);
    applied[r.combatant.id] = { actorId: r.combatant.actor.id, slug };
  }
  await combat.setFlag(MODULE_ID, "appliedConditions", applied);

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
 * #616: what a hostile knows about the party under the stealth matrix, or
 * `null` when there is no matrix (nothing to do: today's behavior). Downed
 * and defeated opponents are ignored (they are not valid targets anyway).
 */
function stealthAwarenessFor(combat, combatant) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  if (!matrix) return null;
  const ids = combatantOpponents(combat, combatant)
    .filter((c) => !isDownedCharacter(c))
    .map((c) => c.id);
  return hostileAwareness(matrix, combatant.id, ids);
}

/** #616: true when every sneaker is unnoticed by this hostile (it takes no offensive action). */
function isUnawareHostile(combat, combatant) {
  return Boolean(stealthAwarenessFor(combat, combatant)?.unaware);
}

/** #616: ids of sneakers this hostile may Seek: only when it has no observed target. */
function seekableSneakerIds(combat, combatant) {
  const awareness = stealthAwarenessFor(combat, combatant);
  if (!awareness || awareness.targetable.length) return [];
  return awareness.seekable;
}

/** #616: an unaware hostile ends its turn at once (no agent call, no timeout wait). */
async function endUnawareTurn(combat, combatant) {
  if (game.combats.has(combat.id) && combat.combatant?.id === combatant.id) {
    await combat.nextTurn();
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
  if (changed) await combat.setFlag(MODULE_ID, "appliedConditions", applied);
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

const STEALTH_BREAK_TYPES = new Set(["attack-roll", "spell-attack-roll"]);

/** #616: a spell card (no attack roll) with a hostile effect: it has a save/
 * defense or deals damage, and is not a healing spell. Needs the cast item on
 * the message; without enough data it is NOT hostile (never breaks stealth). */
function isHostileSpellCard(message) {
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

/** #616: the attack reveal itself (see handleStealthBreakMessage). */
async function revealSneakerAfterAttack(combat, sneaker, d) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  if (!matrix) return;
  const next = afterAttack(matrix, sneaker.id);
  if (JSON.stringify(next) === JSON.stringify(matrix)) return;
  await combat.setFlag(MODULE_ID, "detection", next);
  await refreshDisplayCondition(combat, sneaker, next, d);
  await d.chat("PF2EDC.Dungeon.Combat.StealthRevealedChat", { name: sneaker.name });
}

/** Flips a single combatant's agentControlled flag — the GM's per-combatant
 * override (module.mjs's Combat Tracker context-menu entry). A no-op guard
 * against toggling a real party member on by mistake, since one should
 * never have the flag in the first place. */
export async function toggleAgentControlled(combatant) {
  const aiControlledIds = new Set(
    getRunState(combatant.parent?.scene?.id)?.aiControlledActorIds ?? [],
  );
  if (!isAgentEligible(combatant.actor?.id, partyActorIds(), aiControlledIds))
    return;
  const current = combatant.getFlag(MODULE_ID, "agentControlled") ?? false;
  await combatant.setFlag(MODULE_ID, "agentControlled", !current);
}

// #93 pre-flight fix (Step 3d): renamed from startCombatForSlot/
// getCombatForSlot — purely a name change, both are already generic
// (scene, value) pass-throughs that never do arithmetic on the value, so
// this is safe now that the value is a room id string instead of an
// integer physicalSlot. The `dungeonSlot` flag NAME is unchanged (see
// dungeon-scene.mjs's buildPopulateAndUnlockGraphNode).
export const startCombatForRoom = (scene, slot) =>
  startCombat(scene, "dungeonSlot", slot);
/** #1296: create the Combat (flags, forces, combatants) without rolling initiative or starting it. */
export async function stageCombatForEncounterId(scene, encounterId, { forces = null } = {}) {
  const created = await createCombat(scene, "encounterId", encounterId, { forces });
  return created?.combat ?? null;
}
export const startCombatForEncounterId = (scene, encounterId, { forces = null } = {}) =>
  startCombat(scene, "encounterId", encounterId, { forces });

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

/**
 * A human GM's deliberate pause (e.g. a table break) is only ever unpaused
 * by that human — this module never touches it. A GM-less run has no human
 * GM present to do that, so the Agent-GM client driving it unpauses the
 * game itself; otherwise the pause overlay blocks every party member's own
 * turn with nobody able to lift it. Scoped to runs `dungeon-runner.mjs`
 * reports as non-GM-hosted (`hostUserId` set) so a normal GM-run table is
 * never affected.
 *
 * #18: called from `startCombat` and every combat turn/round change below,
 * but also — and most importantly — from `startDungeonRun`
 * (ui/dungeon-app.mjs) right as a GM-less run begins. Nothing else in this
 * module ever sets `game.paused`; it comes from Foundry's own core
 * behavior (e.g. the game re-pausing on world reactivation or a GM client
 * reconnecting), which can land at any point, not just mid-combat. Without
 * the run-start call, a run that began already paused had no code path
 * that would ever lift it until its first combat happened to start.
 */
export function unpauseIfGmLessRun(sceneId) {
  if (game.paused && sceneId && getRunState(sceneId)?.hostUserId) {
    game.togglePause(false, { broadcast: true });
  }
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
    (c.token?.disposition === -1 ? groups.hostile : groups.party).push(c);
  }
  return {
    hostilesDefeated:
      groups.hostile.length > 0 && groups.hostile.every((c) => c.isDefeated),
    partyDefeated:
      groups.party.length > 0 &&
      groups.party.every((c) => c.isDefeated || isDownedCharacter(c)),
  };
}

/** Cover-item (#96) tokens belonging to this combat's own room/encounter —
 * scoped the same way combatantTokens scopes monster tokens, but read off
 * `combat`'s own flag instead of taking flagKey/flagValue as parameters,
 * since resolveCombat only ever has the Combat itself to go on. Cover items
 * are never Combatants (they don't act, so they never join initiative),
 * so they can't be found via `combat.combatants` the way NPCs are below —
 * this scans the scene's tokens directly instead. */
function coverItemTokensForCombat(combat) {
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
export async function archiveCombatAiLog(combat, { settingsRef, journalDeps } = {}) {
  try {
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

/**
 * #1296: copies the lootable items and coins of defeated hostiles onto the
 * party actor. Returns what moved; skips safely with no party or no loot.
 */
export async function moveLootToParty(defeatedCombatants, party) {
  if (!party) return { items: 0, coins: false, coinText: "" };
  const itemDataList = [];
  const totals = {};
  for (const c of defeatedCombatants ?? []) {
    const source = c.actor.toObject();
    for (const i of source.items ?? []) {
      // Coins are `treasure` items (stackGroup "coins"); addCoins pays them below.
      if (i.system?.stackGroup === "coins") continue;
      if (LOOTABLE_ITEM_TYPES.includes(i.type)) itemDataList.push({ ...i, _id: undefined });
    }
    const coinsObj = c.actor.inventory?.coins?.toObject?.() ?? { ...(c.actor.inventory?.coins ?? {}) };
    for (const [k, v] of Object.entries(coinsObj)) {
      if (Number(v) > 0) totals[k] = (totals[k] ?? 0) + Number(v);
    }
  }
  const hasCoins = Object.keys(totals).length > 0;
  if (!itemDataList.length && !hasCoins) return { items: 0, coins: false, coinText: "" };
  if (itemDataList.length) await party.createEmbeddedDocuments("Item", itemDataList);
  if (hasCoins) await party.inventory.addCoins(totals);
  const coinText = ["pp", "gp", "sp", "cp"]
    .filter((k) => totals[k])
    .map((k) => `${totals[k]} ${k}`)
    .join(", ");
  return { items: itemDataList.length, coins: hasCoins, coinText };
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
  // has no such trigger, so its defeated hostiles never convert to loot.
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
      !c.getFlag?.(MODULE_ID, "minionOf"),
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
  const npcTokenIds = otherNpcCombatants.map((c) => c.tokenId).filter(Boolean);
  const npcActorIds = [...new Set(otherNpcCombatants.map((c) => c.actor.id))];
  const coverTokens = coverItemTokensForCombat(combat);
  const coverTokenIds = coverTokens.map((t) => t.id);
  const coverActorIds = [
    ...new Set(coverTokens.map((t) => t.actor?.id).filter(Boolean)),
  ];

  if (outcome === "victory") {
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
    // #1296: scene encounters pay their loot straight to the party.
    if (encScene) {
      let moved = null;
      try {
        moved = await moveLootToParty(defeatedHostileCombatants, game.actors?.party);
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
      if (combatant.tokenId) emptyDefeatedTokenIds.push(combatant.tokenId);
      if (originalActorId) emptyDefeatedActorIds.push(originalActorId);
      continue;
    }
    if (originalActorId) lootedOriginalActorIds.push(originalActorId);
    const [lootActor] = await Actor.createDocuments([
      {
        ...source,
        _id: undefined,
        type: "loot",
        name: `${combatant.actor.name} (corpse)`,
        items: lootItems,
        ownership: { default: 3 },
      },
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
 * Guards against `autoResolveIfDecided` running more than once concurrently
 * for the same combat. Foundry does not await the async hook callbacks this
 * module registers (`updateActor`/`updateCombatant`) — when several
 * combatants are defeated close together (routine under fully-automated
 * play: agent-controlled turns and cascading kills happen far faster than a
 * human GM ever clicks through them), each defeat's hook firing can reach
 * `autoResolveIfDecided` before an earlier firing's own `resolveCombat` call
 * has finished, and the `game.combats.has(combat.id)` check alone doesn't
 * close that window — the combat document isn't deleted until near the end
 * of `resolveCombat`, well after several concurrent callers may have
 * already read it. The result, confirmed live: several overlapping
 * `resolveCombat` calls each doing their own read-increment-write on the
 * same party members' XP, racing each other and losing updates — see
 * BUG-4 in docs/bugs.md.
 *
 * The check-and-claim below is safe with no lock needed beyond a plain
 * `Set`: JS has no true parallelism, so nothing can run between the
 * `.has()` check and the `.add()` claim on the same line — whichever
 * invocation's hook callback is scheduled first always wins the claim
 * before any other can observe it unclaimed, even though the two
 * invocations themselves originate from independent, unawaited hook
 * dispatches.
 */
const resolvingCombatIds = new Set();

/**
 * If `combat` has just been decided (one side wholly defeated), grants
 * rewards and deletes it, returning `{ outcome, dungeonSlot, scene }` for the
 * caller to advance the room with (`dungeonSlot` is null for a standalone
 * `encounterId`-flagged combat, which has no room to advance). Returns null
 * while the fight's still undecided, if another update already resolved it
 * first (`game.combats` no longer has it), or if another concurrent call is
 * already resolving it right now (see `resolvingCombatIds` above).
 */
export async function autoResolveIfDecided(combat) {
  if (!game.user.isGM || !game.combats.has(combat.id)) return null;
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
    await resolveCombat(combat, outcome, makeFoundryApi());
    return { outcome, dungeonSlot, scene };
  } finally {
    resolvingCombatIds.delete(combat.id);
  }
}

/** The module's own combat currently involving `actorId`, if any — shared
 * by every hook target below that needs to find "is this actor's combat
 * decided yet" from something other than the Combat/Combatant document
 * itself. */
function findModuleCombatForActor(actorId) {
  return game.combats.find(
    (c) => isModuleCombat(c) && c.combatants.some((cb) => cb.actorId === actorId),
  );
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

/** The module combat, combatant and token an actor is fighting in (token
 * falls back to the actor's own active token). */
function locateChariotCombat(actor) {
  const combat = (game.combats?.contents ?? []).find(
    (c) => isModuleCombat(c) && c.combatants.some((cb) => cb.actorId === actor.id),
  );
  const combatant = combat?.combatants.find((cb) => cb.actorId === actor.id) ?? null;
  const token = combatant?.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? null;
  return { combat: combat ?? null, token };
}

async function postPublicChat(html) {
  await ChatMessage.create({ content: html });
}

/** Hook target for `updateCombatant` — module.mjs registers this. */
export function maybeResolveCombatForCombatant(combatant, changes) {
  if (!("defeated" in changes)) return null;
  const combat = combatant.parent;
  return combat && isModuleCombat(combat) ? autoResolveIfDecided(combat) : null;
}

// --- ITEM-8: automating a non-player combatant's own turn ---------------

const AUTO_PLAY_DELAY_MS = 700;
// #479: how long an agent-controlled combatant's turn pauses between one
// applied action and the next decision, on both the agent-decision path
// (runAgentDecisionLoop) and the heuristic fallback (playHeuristicTurn) --
// so a turn's actions resolve visibly one at a time instead of all at
// once. Shared by both paths rather than two separate constants.
// Deliberately a different value from AUTO_PLAY_DELAY_MS so a test spying
// on setTimeout by delay value can never confuse the two.
// DEFAULT value (ms); the live value is the world setting
// `actionPaceDelayMs`, read at call time by actionPaceDelayMs().
const ACTION_PACE_DELAY_MS = 1200;

const actionPaceDelayMs = () =>
  readPacingSetting("actionPaceDelayMs", ACTION_PACE_DELAY_MS);

// How long an agent-controlled combatant's turn waits for an external
// decision (via getPendingAgentTurn/applyAgentDecision, Task 3) before
// falling back to the heuristic for the rest of that turn — re-armed after
// every applied action, not just once per turn, so a poller that stalls
// mid-turn (rather than never starting at all) still recovers.
export const AGENT_TIMEOUT_MS = 45000;
/** #1204: cap on the once-per-turn candidates call; a slow call then costs only
 * the maneuver/ability picks, not the turn. Reused by #1148's timeout text. */
export const CANDIDATES_TIMEOUT_MS = 20000;

// #952: why an agent-controlled turn's fallback fired, noted at the moment
// the cause is known (runAgentDecisionLoop) and read when armAgentTimeout's
// timer fires. Kept in memory on this client -- the loop and the timer
// always run in the same client -- rather than in the agentTurnState flag,
// because every setAgentTurnState write bumps the counter armAgentTimeout
// uses to detect a superseded timer, so recording the reason there would
// silently cancel the very fallback it describes. Keyed by the exact turn
// (combat, combatant, round, turn) so a stale reason never leaks into a
// later turn.
const agentFallbackReasons = new Map();
const AGENT_FALLBACK_REASONS_MAX = 200;

function agentTurnKey(combat, combatantId) {
  return `${combat?.id}:${combatantId}:${combat?.round}:${combat?.turn}`;
}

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

function clearAgentFallbackReason(combat, combatantId) {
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

// #1148: the candidate-stage block of the current turn, kept beside the
// fallback reasons (same turn key, bounded, consumed once) because the
// loop-local `candidateStage` is lost when the decision call fails and the
// loop returns -- armAgentTimeout takes it for the heuristic's first record.
const candidateStageInfos = new Map();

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

// #1205: the phase of the turn the fallback timer is currently watching
// ("setup" | "candidates" | "decision"), kept beside the fallback reasons
// (same turn key, bounded, consumed when the timer fires). A turn resumed
// after a reload has none, and the fallback then reads as it always did.
const AGENT_PHASES = new Set(["setup", "candidates", "decision"]);
const AGENT_PHASE_MAX = 200;
const agentPhases = new Map();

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

// #1205: each arm of the fallback timer takes a fresh generation for its
// turn; a timer fires only while it is still the latest, so a re-arm at a
// phase boundary supersedes the earlier timer without a turn-state write
// (which would bump the write counter). The value comes from one monotonic
// counter so an evicted-then-reused key can never collide with an old one.
const agentTimerGenerations = new Map();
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

/** True while `gen` is this turn's latest arm (or its entry was evicted, so a
 * live timer fails open rather than silently dying). */
export function isLatestAgentTimer(combat, combatantId, gen) {
  return (agentTimerGenerations.get(agentTurnKey(combat, combatantId)) ?? gen) === gen;
}

function isTimeoutError(err) {
  try {
    return err?.kind === "timeout" || err?.name === "TimeoutError" || err?.name === "AbortError";
  } catch {
    return false;
  }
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
    armTimeout = armAgentTimeout,
    makeSetupTimer = createSetupTimer,
  } = {},
) {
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
      if (turnState.maneuverPicks === null) {
        let picks = [];
        const candidateVocabulary = [
          ...(pending.maneuverVocabulary ?? []),
          ...(pending.featVocabulary ?? []),
          ...(pending.npcAbilityVocabulary ?? []),
          ...(pending.npcMoveVocabulary ?? []),
          ...(pending.npcStrikeVocabulary ?? []),
          ...(pending.npcSelfVocabulary ?? []),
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
        } catch (err) {
          candidateStage = null;
          console.error("agent-service: classifying the candidate stage failed:", err?.message);
        }
        await setAgentTurnState(combat, pending.combatantId, {
          ...turnState,
          maneuverPicks: picks,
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
export function combatantOpponents(combat, combatant) {
  if (readForces(combat))
    return combat.combatants.filter(
      (c) =>
        c.id !== combatant.id &&
        !c.isDefeated &&
        c.token &&
        areHostile(combat, combatant, c),
    );
  const mySide = combatant.token?.disposition;
  return combat.combatants.filter(
    (c) =>
      c.id !== combatant.id &&
      !c.isDefeated &&
      c.token &&
      c.token.disposition !== mySide,
  );
}

/** #410: true for a player character who is currently unconscious or dying.
 * Monsters/NPCs are never "downed" for targeting purposes. */
function isDownedCharacter(combatant) {
  if (combatant.actor?.type !== "character") return false;
  return Array.from(combatant.actor?.conditions ?? []).some(
    (c) => c.slug === "unconscious" || c.slug === "dying",
  );
}

/** `combatantOpponents` minus downed player characters -- who an AI may
 * choose to attack/target. Physical presence (blocking, landing) must keep
 * using the unfiltered `combatantOpponents`. */
function combatantTargets(combat, combatant) {
  return detectableOpponents(combat, combatant).filter(
    (c) => !isDownedCharacter(c),
  );
}

/** #616: `combatantOpponents` minus any opponent that `combatant` has not
 * observed per the combat's stealth detection matrix (keyed sneaker id ->
 * hostile id). Combatants absent from the matrix are always observed, so a
 * no-sneaker combat is unchanged and party-side targeting of hostiles is
 * unaffected. Targeting only: physical blocking must keep using the
 * unfiltered `combatantOpponents`. */
function detectableOpponents(combat, combatant) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  // #1422: a Crumble-burrowed creature is underground, not a valid target.
  const opponents = combatantOpponents(combat, combatant).filter((c) => !isBurrowedCombatant(c));
  if (!matrix) return opponents;
  return opponents.filter((c) =>
    canTargetState(stateFor(matrix, c.id, combatant.id)),
  );
}

/** #616: re-resolve an opponent by id for executing an agent decision, under
 * the same detection filter that built the candidates, so a stale candidate
 * id can never resolve to an unobserved PC. */
function resolveOpponentForTurn(combat, combatant, id) {
  return detectableOpponents(combat, combatant).find((c) => c.id === id);
}

/** Every other still-alive combatant on `combatant`'s own side — the
 * mirror image of `combatantOpponents`, added for #126's ally-aware area
 * spell placement scoring (which opponents an area candidate catches is
 * only half the picture; which allies it would also catch is the other
 * half). */
export function combatantAllies(combat, combatant) {
  if (readForces(combat))
    return combat.combatants.filter(
      (c) =>
        c.id !== combatant.id &&
        !c.isDefeated &&
        c.token &&
        forceIdOf(c) === forceIdOf(combatant),
    );
  const mySide = combatant.token?.disposition;
  return combat.combatants.filter(
    (c) =>
      c.id !== combatant.id &&
      !c.isDefeated &&
      c.token &&
      c.token.disposition === mySide,
  );
}

/** Chebyshev (8-directional) grid distance between two tokens' positions, in
 * squares — matches how this module already measures everything else
 * (dungeon-layout.mjs's grid-unit geometry), not true PF2e diagonal-cost
 * movement rules. */
export function chebyshevSquares(a, b, gridSize) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  return Math.max(dx, dy, 0);
}

/** #551: footprint-aware -- the nearest-cell gap, per axis, between the two
 * tokens' rectangles (width/height in cells, default 1), in squares. For two
 * 1x1 tokens this is the |top-left delta| / gridSize exactly. */
function footprintGapSquares(a, b, gridSize) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    const aMax = aMin + ((aSize ?? 1) - 1);
    const bMax = bMin + ((bSize ?? 1) - 1);
    return Math.max(aMin - bMax, bMin - aMax, 0);
  };
  return { dx: axis(a.x, a.width, b.x, b.width), dy: axis(a.y, a.height, b.y, b.height) };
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

const REACH_EPSILON = 1e-6;

/** #551: whether `action` can reach `target` from `combatant`'s current
 * footprint-aware position. */
function strikeInReach(combatant, target, action, gridSize, gridDistanceFt) {
  const distance = chebyshevSquares(combatant.token, target.token, gridSize);
  const reach = actionReachSquares(action, gridDistanceFt);
  return { inReach: distance <= reach + REACH_EPSILON, distance, reach };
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
function nearestHazardousRegionPoint(scene, token, gridSize) {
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
 * True for a spell squarely inside #118's scope: single-target (no `area`,
 * and `target.value` names exactly one creature — not "plus any number of
 * additional creatures", Chain Lightning's multi-target shape, explicitly
 * deferred to a follow-up issue), save-based damage (a `defense.save`
 * statistic and at least one damage instance), and a fixed 1/2/3-action
 * cost (excludes a variable range like "1 to 3" and a ritual-style
 * duration like "1 hour"). Confirmed live against the real bestiary
 * (Spirit Blast, Void Warp, Vitality Lash all match; Chain Lightning,
 * Harm/Heal's variable cost, and no-save utility spells don't). Also
 * excludes any spell with the `healing` trait (#132) — confirmed live that
 * casting a dual-nature heal-the-living/damage-the-undead spell like Heal
 * at a living enemy via this exact save/damage mechanism produces zero
 * effect (a wasted turn, not a harmful one): the resulting damage roll
 * carries ambiguous `kinds: ["damage", "healing"]` that `applyDamage`
 * doesn't resolve on its own. Harm itself has no `healing` trait and stays
 * in scope — it's a genuine damage spell against a living target.
 */
function isSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.traits?.value?.includes("healing")) return false;
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\b/.test(targetValue) || /plus|additional/i.test(targetValue))
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/** Squares a single-target spell reaches, from its free-text `range.value`
 * ("30 feet", confirmed live) — `null` when unparseable, since a spell we
 * can't validate as reachable is safer to leave off the candidate list
 * than to guess a range for. */
function spellRangeSquares(spell, gridDistanceFt) {
  const match = /^(\d+)\s*feet$/i.exec(
    (spell.system?.range?.value ?? "").trim(),
  );
  return match ? Number(match[1]) / gridDistanceFt : null;
}

/**
 * True for a spell squarely inside #174's scope: a dual-nature spell whose
 * SHAPE changes with action cost, not just its magnitude — Harm/Heal-
 * shaped, confirmed live as the only real examples: single-target at 1-2
 * actions, a self-centered area at 3, living creatures take one effect and
 * undead take the opposite. Detected structurally, not by spell name: a
 * genuinely variable cost ("1 to 3"), a `defense.save` statistic, a single
 * damage instance, `target.value` mentioning both "living" and "undead"
 * (the dual-nature signal — #122's own broadened single-target regex also
 * matches Harm/Heal's target text, but doesn't distinguish a dual-nature
 * spell from an ordinary one), and at least one action-glyph tier
 * (`parseActionGlyphTiers`) carrying an `area` — the actual shape-change
 * signal, mirroring #140's `isTierScalingAreaSpellInScope`'s own "at least
 * one parseable override" gate.
 */
function isDualNatureTieredSpellInScope(spell) {
  const system = spell.system ?? {};
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  if (!system.defense?.save?.statistic) return false;
  if (Object.keys(system.damage ?? {}).length !== 1) return false;
  const targetValue = system.target?.value ?? "";
  if (!/living/i.test(targetValue) || !/undead/i.test(targetValue))
    return false;
  const tiers = parseActionGlyphTiers(system.description?.value ?? "");
  return Object.values(tiers).some((t) => t.area != null);
}

/**
 * Which creature type a #174-scoped dual-nature spell's damage side
 * targets — derived from the `healing` trait, the same signal #132 already
 * uses to tell Harm and Heal apart: Heal (has `healing`) heals the living
 * and damages the undead; Harm (no `healing` trait) damages the living and
 * heals the undead.
 */
function dualNatureHarmfulTrait(spell) {
  return spell.system?.traits?.value?.includes("healing") ? "undead" : "living";
}

/**
 * True for a spell squarely inside #175's scope: a target-count-scaling
 * spell whose number of independent targets grows with action cost
 * (Rebuke Death-shaped — "1 living creature per action spent to Cast this
 * Spell", confirmed live), rather than #140's shared area or #174's
 * shape-changing pattern. Detected via `parseTargetCountFormula` directly
 * against the spell's own structured `target.value` field — unlike #140/
 * #174, no description-HTML parsing is needed at all, since PF2e already
 * structures this signal. A genuinely variable cost and at least one
 * damage/healing instance round out the check, mirroring every other
 * variable-cost scope filter in this file.
 */
function isTargetCountSpellInScope(spell) {
  const system = spell.system ?? {};
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return parseTargetCountFormula(system.target?.value ?? "") != null;
}

/**
 * True for a spell squarely inside #176's scope: an area spell whose lower
 * tiers are ordinary save-scaled damage but whose top tier bypasses the
 * save entirely (Force Rain-shaped — confirmed live: "Creatures in the
 * area don't attempt a saving throw and instead automatically take 20
 * force damage"). Broadens #140's own `burst`/`emanation`-only area-type
 * check to also accept `square` — confirmed live Force Rain's own
 * structured minimum tier is a single 5-foot square, not a burst/
 * emanation, so #140's existing filter never sees it at all regardless of
 * this ticket's own scope (no risk of double-matching). A genuinely
 * variable cost, a save statistic (present for the lower, save-scaled
 * tiers even though the top tier ends up bypassing it), a damage instance,
 * and at least one parsed tier actually flagged `noSave` (the real
 * shape-defining signal, mirroring #140's own "at least one parseable
 * override" gate) round out the check.
 */
function isAutoHitAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation" && areaType !== "square")
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  const tiers = parseAutoHitAreaTiers(system.description?.value ?? "");
  return Object.values(tiers).some((t) => t.noSave);
}

/**
 * Every cost tier of a #176-scoped auto-hit-at-max-tier area spell, keyed
 * by cost — unlike #140's `resolveAreaSpellTiers`, every tier (including
 * the minimum) comes from `parseAutoHitAreaTiers` directly, since Force
 * Rain's own action-glyph clauses reliably carry a damage phrase at every
 * tier, even the one with no `@Template` enricher; only `radiusFeet` falls
 * back to the spell's own structured `system.area` when a tier's clause
 * has no `@Template` of its own (true for the minimum tier). A structured
 * `area.type` of `"square"` means a single grid cell — a *footprint size*,
 * not a radius-from-center the way `burst`/`emanation`'s `value` is —
 * confirmed live Force Rain's own minimum tier is exactly this shape
 * ("a single 5-foot square"), so treating its `value` as a radius would
 * wrongly pull in the center's neighbors too; it resolves to radius 0
 * (the chosen center only) instead. A hypothetical minimum tier with a
 * genuine `burst`/`emanation` structured area (no real example exists
 * today) still falls back to that area's own `value` as a true radius,
 * matching #140's established convention.
 */
function resolveAutoHitAreaTiers(spell) {
  const system = spell.system ?? {};
  const parsed = parseAutoHitAreaTiers(system.description?.value ?? "");
  const tiers = {};
  for (const [costStr, tier] of Object.entries(parsed)) {
    const cost = Number(costStr);
    const radiusFeet = tier.area
      ? tier.area.value
      : system.area?.type === "square"
        ? 0
        : (system.area?.value ?? 0);
    tiers[cost] = {
      cost,
      radiusFeet,
      noSave: tier.noSave,
      damage: tier.noSave
        ? []
        : [{ formula: tier.damageFormula, type: tier.damageType }],
      flatDamage: tier.noSave ? tier.flatDamage : null,
      damageType: tier.damageType,
    };
  }
  return tiers;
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
function isVariableCostSpellInScope(spell) {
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

/** The cheapest action-cost tier of a #122-scoped variable-cost spell
 * ("1 to 3" → 1), or `null` if unparseable. */
function minimumVariableCost(spell) {
  const match = /^([123])\s+to\s+[123]$/.exec(spell.system?.time?.value ?? "");
  return match ? Number(match[1]) : null;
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
function minimumTierRangeSquares(spell, gridDistanceFt) {
  const rangeValue = (spell.system?.range?.value ?? "").trim().toLowerCase();
  if (rangeValue === "touch" || rangeValue === "varies")
    return MELEE_REACH_SQUARES;
  return spellRangeSquares(spell, gridDistanceFt);
}

/**
 * True for an area spell squarely inside #119's scope: a `burst` or
 * `emanation` (both simple "radius from a point" shapes — confirmed live
 * against the real bestiary that cone/line/cylinder/square/cube exist too,
 * but need directional geometry this module doesn't compute, so they're
 * deferred to a follow-up issue), save-based damage (a `defense.save`
 * statistic and at least one damage instance), and a fixed 1/2/3-action
 * cost — the same damage/save/cost shape as #118's isSpellInScope, just
 * without the single-target requirement.
 */
function isAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation") return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/**
 * True for a spell squarely inside #140's scope: otherwise shaped exactly
 * like #119's area spells (burst/emanation, save-based damage), but with a
 * genuinely variable `time.value` ("1 to 3") *and* at least one parseable
 * tier override (`parseAreaSpellTierOverrides`) — a variable-cost area
 * spell whose higher tiers can't be parsed at all (no "If you use N
 * actions..." phrasing found) is left to #122's fixed-at-minimum-cost
 * handling instead, same as any other variable-cost spell.
 */
function isTierScalingAreaSpellInScope(spell) {
  const system = spell.system ?? {};
  const areaType = system.area?.type;
  if (areaType !== "burst" && areaType !== "emanation") return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]\s+to\s+[123]$/.test(system.time?.value ?? "")) return false;
  return (
    Object.keys(parseAreaSpellTierOverrides(system.description?.value ?? ""))
      .length > 0
  );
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
function resolveAreaSpellTiers(spell) {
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
 * True for a spell squarely inside #120's scope: single-target, attack-roll
 * damage (confirmed live: `system.defense = {passive: {statistic: 'ac'},
 * save: null}` is the real discriminator — `rollAttack`/`rollDamage` exist
 * as methods on every spell document regardless of type, so their mere
 * presence isn't a signal), a non-empty damage instance, and a fixed 1/2/3
 * action cost. Unlike #118's `isSpellInScope`, `target.value` must be
 * exactly `"1 creature"` rather than matched with a loose leading-"1"
 * regex — sampling turned up real spells like Slashing Gust
 * (`"1 or 2 creatures"`) that a looser match would wrongly let through.
 */
function isAttackSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.area != null) return false;
  if ((system.target?.value ?? "") !== "1 creature") return false;
  if (system.defense?.passive?.statistic !== "ac") return false;
  if (system.defense?.save != null) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  return /^[123]$/.test(system.time?.value ?? "");
}

/**
 * True for a spell squarely inside #121's scope: single-target, save-based,
 * no damage component (a pure debuff/condition spell — #118 already covers
 * save-based *damage* spells), a fixed 1/2/3 action cost, and — the part
 * that actually determines whether this module can do anything useful with
 * it — at least one outcome in its raw description text tags a condition
 * via `parseConditionsByOutcome`'s `@UUID[...]{...}` syntax. A spell that's
 * otherwise in scope but has zero parseable condition tags (a narrative-only
 * effect like "the target must commit to an action") is deliberately
 * excluded rather than offered as a cast-with-no-automated-effect
 * candidate — confirmed live this scope filter would only pick up a
 * meaningful subset of narratively-varied debuff spells, by design.
 */
function isDebuffSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.area != null) return false;
  if ((system.target?.value ?? "") !== "1 creature") return false;
  if (!system.defense?.save?.statistic) return false;
  if (Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]$/.test(system.time?.value ?? "")) return false;
  return /@UUID\[Compendium\.pf2e\.conditionitems\.Item\.[^\]]+\]\{[^}]+\}/.test(
    system.description?.value ?? "",
  );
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
function isHealSpellInScope(spell) {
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
function healSpellCost(spell) {
  const timeValue = spell.system?.time?.value ?? "";
  if (/^[123]$/.test(timeValue)) return Number(timeValue);
  return minimumVariableCost(spell);
}

/** The range (in squares) of a #132-scoped heal spell — reuses #122's
 * `minimumTierRangeSquares` for a variable-cost spell like Heal (whose
 * range is "varies", touch-only at the minimum tier), or plain
 * `spellRangeSquares` for a fixed-cost one. */
function healSpellRangeSquares(spell, gridDistanceFt) {
  const timeValue = spell.system?.time?.value ?? "";
  if (/^[123]\s+to\s+[123]$/.test(timeValue)) {
    return minimumTierRangeSquares(spell, gridDistanceFt);
  }
  return spellRangeSquares(spell, gridDistanceFt);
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
function isBuffSpellInScope(spell) {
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
 * True for a spell squarely inside #127's scope: a Chain Lightning-shaped
 * chain spell — no area, save-based damage, a fixed 1/2/3 action cost, and
 * a `target.value` of the exact "plus any number of additional creatures"
 * shape #118's `isSpellInScope`/#119's area scope both explicitly exclude.
 * Also requires a parseable hop distance (`parseChainHopDistance`), since
 * without one there's no way to know how far the chain can reach between
 * targets.
 */
function isChainSpellInScope(spell) {
  const system = spell.system ?? {};
  if (system.area != null) return false;
  const targetValue = system.target?.value ?? "";
  if (!/^1\s+creature/i.test(targetValue)) return false;
  if (!/plus/i.test(targetValue) || !/additional/i.test(targetValue))
    return false;
  if (!system.defense?.save?.statistic) return false;
  if (!Object.keys(system.damage ?? {}).length) return false;
  if (!/^[123]$/.test(system.time?.value ?? "")) return false;
  return parseChainHopDistance(system.description?.value ?? "") != null;
}

/**
 * True for a non-spell NPC action item squarely inside #123's scope: an
 * offensive action with a fixed action cost whose description parses as a
 * breath weapon via `parseBreathWeaponEffect` (cone, basic-save damage).
 * Confirmed live this correctly identifies a real dragon's breath weapon
 * among its other action items (reactions, passive traits, multi-strike
 * bundles) without needing to special-case any of those other shapes —
 * they simply never match `parseBreathWeaponEffect`'s enricher pattern.
 */
function isBreathWeaponInScope(item) {
  if (item.type !== "action") return false;
  if (item.system.category !== "offensive") return false;
  if (typeof item.system.actions?.value !== "number") return false;
  return parseBreathWeaponEffect(item.system.description?.value ?? "") != null;
}

/** A readable, stable identifier for a non-spell action item — confirmed
 * live `item.slug` is null for these (unlike a spell, where it reliably
 * falls back to a slugified name), so this derives one from the item's own
 * name instead, falling back to its document id only if that's somehow
 * empty too. */
function actionItemSlug(item) {
  const fromName = (item.name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  return item.slug || fromName || item.id;
}

/**
 * True for a non-spell NPC action item squarely inside #154's scope: a
 * fixed-action-cost item whose description parses as a multi-strike bundle
 * via `parseMultiStrikeBundle` (Draconic Frenzy-shaped: "N <name> Strike(s)
 * ... in any order"). Naturally mutually exclusive with
 * `isBreathWeaponInScope` — a breath weapon's description carries
 * `@Damage`/`@Template`/`@Check` enrichers and no "Strike(s)" prose at all,
 * confirmed live across the same real dragon bestiary actors used to
 * research this feature.
 */
function isMultiStrikeBundleInScope(item) {
  if (item.type !== "action") return false;
  if (typeof item.system.actions?.value !== "number") return false;
  return parseMultiStrikeBundle(item.system.description?.value ?? "") != null;
}

/**
 * Fuzzy-matches a multi-strike bundle's parsed strike name (e.g. "claw",
 * "horns") against `readyActions`' own slugs/labels, stripping a trailing
 * "s" from both sides before comparing — confirmed live real content uses a
 * plural noun as the strike name ("one horns Strike") even when the actual
 * Strike's own slug/label is singular, and the reverse could just as
 * plausibly occur, so both sides are normalized the same way. Returns the
 * matched ready action, or `null` if none matches.
 */
function matchMultiStrikeActionSlug(name, readyActions) {
  const normalized = name.toLowerCase().replace(/s$/, "");
  return (
    readyActions.find((a) => {
      const slugNormalized = (a.slug ?? "").toLowerCase().replace(/s$/, "");
      const labelNormalized = (a.label ?? "").toLowerCase().replace(/s$/, "");
      return slugNormalized === normalized || labelNormalized === normalized;
    }) ?? null
  );
}

/**
 * The stored recharge state for `itemSlug` on `combatantId`, or `null` if
 * it's never been used this combat (and so is always available). Recharge
 * state persists across rounds/turns (unlike `agentTurnState`, which is
 * per-turn) since a breath weapon's cooldown is measured in rounds — stored
 * under its own flag key, keyed by combatant then ability slug, so
 * multiple combatants' recharging abilities never collide.
 */
function getAbilityRecharge(combat, combatantId, itemSlug) {
  const stored = combat.getFlag(MODULE_ID, "abilityRecharge") ?? {};
  return stored[combatantId]?.[itemSlug] ?? null;
}

/** Rolls `rechargeFormula` and records that `itemSlug` becomes available
 * again once `combat.round` reaches `combat.round + <rolled value>` —
 * called right after a breath weapon is used. An ability with no
 * `rechargeFormula` at all (parsed as `null`) is never recorded and stays
 * always-available. */
async function setAbilityRecharge(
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

/** False only while `itemSlug` is still on cooldown for `combatantId`. */
function isAbilityRecharged(combat, combatantId, itemSlug) {
  const recharge = getAbilityRecharge(combat, combatantId, itemSlug);
  if (!recharge) return true;
  return combat.round >= recharge.availableAtRound;
}

/** #915: an actor's own action items (bestiary abilities are always
 * `type: "action"`). */
function actorActionItems(actor) {
  return (
    actor?.itemTypes?.action ??
    Array.from(actor?.items ?? []).filter((i) => i?.type === "action")
  );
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
    const descriptor = parseSaveAbility(item);
    if (!descriptor) continue;
    const uses = descriptor.frequency?.value;
    if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
    const slug = actionItemSlug(item);
    if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
    const worldTime = globalThis.game?.time?.worldTime ?? 0;
    const immuneIds = targets
      .filter((t) => {
        if (worldTime < getNpcAbilityImmunityUntil(combat, item.id, t.id)) return true;
        // #935: outside the ability's stated targets ("Any non-boggard").
        if (npcAbilityExcludesTarget(descriptor, t.actor)) return true;
        try {
          return t.actor?.isImmuneTo?.(item) === true;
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
    };
    if (descriptor.shape.areaType) {
      readyAreaAbilities.push({
        ...base,
        areaType: descriptor.shape.areaType,
        distanceFeet: descriptor.shape.distanceFeet,
        rangeFeet: descriptor.shape.rangeFeet ?? null,
      });
    } else {
      readySingleTargetAbilities.push({ ...base, rangeFeet: descriptor.shape.rangeFeet });
    }
  }
  return { readyAreaAbilities, readySingleTargetAbilities };
}

/**
 * True for a non-spell NPC action item squarely inside #202's scope: a
 * reaction (`system.actionType.value === "reaction"`) named "Reactive
 * Strike" or "Attack of Opportunity" (PF2e Remaster renamed the same core
 * mechanic; both names appear across real bestiary content depending on
 * a creature's own publication era) — confirmed live this correctly
 * identifies the single most common reaction across a broad bestiary
 * sample, distinct from every other reaction shape (Twisting Tail,
 * Freezing Blood, Wing Deflection, etc. — #202's own research found these
 * too varied to parse generally, hence the narrow v1 scope).
 */
function isReactiveStrikeInScope(item) {
  // #962: a character's Reactive Strike is a class feat; an NPC's is an action.
  if (item.type !== "action" && item.type !== "feat") return false;
  if (item.system.actionType?.value !== "reaction") return false;
  return /^(Reactive Strike|Attack of Opportunity)\b/i.test(item.name ?? "");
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

/** Records that `combatantId` has spent their reaction for `round`. */
export async function markReactionUsed(combat, combatantId, round) {
  const stored = combat.getFlag(MODULE_ID, "reactionUsed") ?? {};
  await combat.setFlag(MODULE_ID, "reactionUsed", {
    ...stored,
    [combatantId]: round,
  });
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
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    const item = (reactor.actor?.items ?? []).find(isReactiveStrikeInScope);
    if (!item) continue;
    // #91: reach alone doesn't mean a Reactive Strike can actually land --
    // a reach weapon can measure "in range" straight through a solid wall.
    if (!hasLineOfSight(combat, reactor.token, mover.token)) continue;

    const matched = strikeReactionAt(
      reactor,
      parseReactiveStrikeWeaponRestriction(item.name),
      mover.token,
      gridSize,
      gridDistanceFt,
    );
    if (!matched) continue;

    opportunities.push({ reactor, actionSlug: matched.slug });
  }
  return opportunities;
}

/**
 * #202/#931: the ready melee Strike `reactor` would make against a creature
 * standing at `position` (a token or a token-shaped `{x, y, width,
 * height}`), or null -- the first ready melee Strike whose reach covers that
 * position, restricted to the named attack when `restriction` is given
 * (an "(Jaws Only)" item suffix, or a registry reaction's own limb such as
 * Twisting Tail's tail). A ranged action's range increment never counts
 * (#21: these are melee Strikes).
 */
function strikeReactionAt(reactor, restriction, position, gridSize, gridDistanceFt) {
  const readyActions = (reactor.actor?.system?.actions ?? [])
    .filter((a) => strikeUsable(a) && !a.item?.isRanged)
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
function collectStrikeReactionOptions(combat, mover, event, gridSize, gridDistanceFt) {
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const skip = event.skipReactorIds ?? null;
  const reactors = combatantOpponents(combat, mover)
    .filter((c) => !isDownedCharacter(c))
    .filter((c) => canTargetState(stateFor(matrix, mover.id, c.id)));
  const options = [];
  for (const reactor of reactors) {
    if (skip?.has(reactor.id)) continue;
    if (!isReactionActor(reactor, { allowPlayers: !!event.allowPlayers, sourceIsAi: isAiSource(mover) })) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    for (const { def, item } of reactionItemsFor(reactor.actor)) {
      if (def.kind !== "strike" || !def.triggers.includes(event.trigger)) continue;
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
        const squares = chebyshevSquares(reactor.token, subject.token, gridSize);
        if (event.trigger === "proximityEndTurn") {
          if (!isAdjacentSquares(squares)) continue;
        } else if (event.trigger === "proximityStartTurn") {
          if (!withinFeet(squares, params.rangeFeet, gridDistanceFt)) continue;
        } else {
          continue;
        }
        if (!hasLineOfSight(combat, reactor.token, subject.token)) continue;
      }
      const matched = strikeReactionAt(reactor, def.limb, point, gridSize, gridDistanceFt);
      if (!matched) continue;
      options.push({ reactor, def, ctx: { item, actionSlug: matched.slug, triggerIndex, point } });
    }
  }
  return options;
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
      if (!isAdjacentSquares(chebyshevSquares(reactor.token, subject.token, gridSize))) continue;
      if (!hasLineOfSight(combat, reactor.token, subject.token)) continue;
      options.push({ reactor, def: found.def, ctx: { item: found.item, subject } });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Slink option collection failed:`, err?.message ?? err);
    return [];
  }
  return options;
}

/** #1422: the `def.kind`s `executeInvokingReaction` dispatches. */
const INVOKING_REACTION_KINDS = new Set(["escapeMove", "burrowAway", "counteractEffect"]);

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
      return await executeEscapeMove(combat, reactor, ctx.subject, def, { strideByPosture: deps.strideByPosture ?? strideByPosture });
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

/** `actor uuid (or id)` -> the HP it had before its latest HP-changing update
 * (written by the preUpdateActor handler); the damage seam's baseline. */
const hpBeforeUpdate = new Map();

function actorKey(actor) {
  return actor?.uuid ?? actor?.id ?? null;
}

function rememberHpBeforeUpdate(actor) {
  const key = actorKey(actor);
  const hp = actor?.system?.attributes?.hp?.value;
  if (key && Number.isFinite(hp)) hpBeforeUpdate.set(key, hp);
}

/** combat id -> Set of `combatantId:round:turn:hpAfter` keys already offered
 * Crumble, so one HP drop never emits twice (damage seam + updateActor
 * fallback). Pruned of finished combats on every emission. */
const crumbleEmitted = new Map();

function crumbleAlreadyEmitted(combat, target, hpAfter) {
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

/**
 * #1422: whether HP lost by `target` came from a hostile source. A known
 * `source` combatant counts when it is an opponent of `target`. When the
 * source is unknown (system-applied damage, and the module's damage seam,
 * which is not told the attacker) the creature whose turn it is stands in:
 * hostile only when that creature is an opponent of `target` (so persistent
 * damage on its own turn, an ally's turn or no active turn is not hostile).
 */
function damageSourceIsHostile(combat, target, source) {
  const who = source ?? combat.combatant ?? null;
  if (!who || who.id === target.id) return false;
  return combatantOpponents(combat, target).some((c) => c.id === who.id);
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

/** The module combat and combatant `actor` is fighting as (null when none). */
function locateCombatantForActor(actor) {
  for (const combat of game.combats?.contents ?? []) {
    if (!isModuleCombat(combat)) continue;
    const combatant = combat.combatants.find((cb) => cb.actor === actor || (cb.actor?.uuid && cb.actor.uuid === actor?.uuid));
    if (combatant) return { combat, combatant };
  }
  return null;
}

/**
 * #1422: the `updateActor` fallback -- HP dropped for a module-combat
 * combatant (system-applied damage; the source is unknown, so the current
 * turn decides hostility). Hooked from module.mjs's updateActor handler.
 * Returns `{ emitted, reason? }`. Never throws.
 */
export async function handleCrumbleActorUpdate(actor, changes, options) {
  try {
    if (typeof changes?.system?.attributes?.hp?.value !== "number") return { emitted: false, reason: "no-hp-change" };
    const located = locateCombatantForActor(actor);
    if (!located) return { emitted: false, reason: "no-combatant" };
    const hpAfter = actor.system?.attributes?.hp?.value;
    let hpBefore = options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor));
    if (!Number.isFinite(hpBefore) && Number.isFinite(options?.damageTaken) && options.damageTaken > 0 && Number.isFinite(hpAfter)) {
      hpBefore = hpAfter + options.damageTaken;
    }
    return await emitDamagedAtopTerrain(located.combat, located.combatant, { hpBefore, hpAfter });
  } catch (err) {
    console.error(`${MODULE_ID} | #1422: Crumble updateActor fallback failed:`, err?.message ?? err);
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
function findSurfacingCell(combat, combatant, start, speedSquares, gridSize) {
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

/** The centre point of a token-shaped position, for Region containment. */
function positionCentre(pos, gridSize, elevation = 0) {
  return { x: pos.x + ((pos.width ?? 1) * gridSize) / 2, y: pos.y + ((pos.height ?? 1) * gridSize) / 2, elevation };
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

/** #1344: reactors already offered the end-of-turn trigger for a subject this
 * turn (`${combat.id}:${subject.id}` -> Set of reactor ids), so a Stride that
 * ends adjacent and a turn end that follows never offer the same reactor
 * twice -- even when it declined the first time. Cleared at each turn change. */
const proximityEndTurnOffered = new Map();

/** #1344: the combatant whose turn was current after the last turn change
 * (combat id -> combatant id); the previous-combatant fallback when
 * `combat.previous` is missing. */
const lastTurnCombatantId = new Map();

function clearProximityEndTurnOffered(combat) {
  const prefix = `${combat.id}:`;
  for (const key of [...proximityEndTurnOffered.keys()]) {
    if (key.startsWith(prefix)) proximityEndTurnOffered.delete(key);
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
        INVOKING_REACTION_KINDS.has(chosen.def.kind)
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

/** #931: the combatants' initiative order (`combat.turns`), falling back to
 * the combatant collection's own order. */
function initiativeIndexOf(combat) {
  const order = Array.isArray(combat.turns) && combat.turns.length
    ? combat.turns
    : Array.from(combat.combatants ?? []);
  const index = new Map(order.map((c, i) => [c?.id, i]));
  return (id) => index.get(id) ?? Number.MAX_SAFE_INTEGER;
}

/**
 * #931: the agent-service requester the hybrid decision uses when one
 * creature has several eligible reactions for the same trigger -- null (the
 * deterministic fallback) when no agent service is configured. The request
 * reuses /v1/combat-decision's own `{candidates}` contract (no service
 * change), with the reaction's situation in `self`/`reaction` so every
 * provider sees it, and a 5 s timeout instead of the turn decision's 35 s.
 */
function reactionDecisionRequester(combat, reactor, mover, trigger) {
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
  { requestDecisionFor = null, requestPlayerDecisionFor = null, ownersFor = null } = {},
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
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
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
        const owners = (ownersFor ?? livePlayerReactionOwners)(reactor, { sourceIsAi: isAiSource(source) });
        if (!owners.length) continue;
        requestPlayerDecision = ({ candidates }) =>
          (requestPlayerDecisionFor ?? requestPlayerReactionDecision)(combat, reactor, owners, {
            candidates,
            trigger: event.trigger,
            mover: source,
            options: group,
          });
      }
      const requestDecision =
        !isPlayerReactor && group.length > 1
          ? (requestDecisionFor ?? reactionDecisionRequester)(combat, reactor, event.mover, event.trigger)
          : null;
      const decision = await decideReaction(
        group.map((o) => ({ def: o.def, ctx: o.ctx, option: o })),
        {
          reactorId: reactor.id,
          requestDecision,
          requestPlayerDecision,
          describe: (o) => `${reactor.name}: ${o.def.label} against ${event.mover?.name ?? event.subject?.name ?? "the attacker"}`,
        },
      );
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
    } catch (err) {
      console.error(`${MODULE_ID} | #931: resolving ${reactor.name}'s reaction failed:`, err?.message ?? err);
    }
  }
  return ran;
}

/** #1386: the module's pending player reaction prompts (GM client). Timers
 * go through `globalThis` at call time so tests can fake them. */
export const playerReactionRegistry = createPromptRegistry({
  setTimeout: (...a) => globalThis.setTimeout(...a),
  clearTimeout: (...a) => globalThis.clearTimeout(...a),
  randomId: () => foundry.utils.randomID(),
});

/** One-line effect text for a reaction option on a prompt card. */
function promptEffectText(option) {
  const { def, ctx } = option;
  if (def.kind === "acBonus") return `+${def.acBonus} circumstance bonus to AC against this attack.`;
  if (def.kind === "damageReduction") {
    return `Block ${ctx?.incomingDamage ?? "the"} damage with ${ctx?.shieldName ?? "your shield"} (Hardness ${ctx?.shieldHardness ?? "?"}).`;
  }
  return "";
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
    const byId = new Map(options.map((o) => [reactionCandidateId(o.def.id, reactor.id), o]));
    const optionIds = candidates.map((c) => c.id).filter((id) => id !== "decline");
    const ownerIds = owners.map((u) => u.id);
    prompt = playerReactionRegistry.open({ combatId: combat.id, reactorId: reactor.id, ownerIds, optionIds, timeoutMs });
    const html = reactionPromptHtml({
      reactorName: reactor.name,
      triggerText: trigger,
      options: optionIds.map((id) => {
        const o = byId.get(id);
        return { id, label: o?.def.label ?? id, effect: o ? promptEffectText(o) : "" };
      }),
      timeoutSeconds: Math.round(timeoutMs / 1000),
      esc,
      format: () => t("ReactionPromptCard", { name: reactor.name, mover: mover?.name ?? "the attacker", trigger }),
      labels: {
        use: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptUse"),
        decline: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptDecline"),
        timeoutNote: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptTimeoutNote"),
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
    return { choiceId: result.choiceId, source: result.source };
  } catch (err) {
    console.error(`${MODULE_ID} | #1386: player reaction prompt failed:`, err?.message ?? err);
    if (prompt) playerReactionRegistry.cancel(prompt.promptId, "error");
    return { choiceId: null, source: "declined" };
  }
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
async function closePromptCard(card, combat, promptId, reactor, ownerIds, result, byId, t) {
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

/** #1030: the plain `{ traits, conditions }` snapshot `unableToChoose` reads. */
function enemyChoiceSnapshot(enemy) {
  const actor = enemy?.actor;
  const traits = [];
  try {
    const t = actor?.traits ?? actor?.system?.traits?.value ?? [];
    for (const x of Array.from(t)) traits.push(String(x?.slug ?? x));
  } catch {
    // unreadable traits count as none
  }
  const conditions = ["unconscious", "paralyzed", "dead"].filter((slug) => {
    try {
      return !!actor?.hasCondition?.(slug) || Array.from(actor?.conditions ?? []).some((c) => c?.slug === slug);
    } catch {
      return false;
    }
  });
  return { traits, conditions };
}

/**
 * #1030: posts the whispered two-button card (reusing #1386's prompt registry,
 * card flag and click/socket relay unchanged) and resolves the registry's
 * `{ choiceId, source }`. The Decline button, a timeout, a cancel (combat
 * deleted) all resolve `choiceId: null`; a card failure is a decline.
 */
async function requestEnemyChoiceCard({ combat, reaction, reactor, enemy, options, owners, ownerIds = owners.map((u) => u.id) }) {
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
      timeoutSeconds: Math.round(timeoutMs / 1000),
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
        timeoutNote: game.i18n.localize("PF2EDC.Dungeon.Combat.ReactionPromptTimeoutNote"),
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

function reactionLabelFor(reaction) {
  return reactionDefById(reaction)?.label ?? reaction;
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

/** #931: the GM-only "why" of a reaction -- the model's rationale or the
 * fallback's reason; deterministic single-option reactions carry none. */
function reactionDecisionNote(decision, extra = null) {
  const parts = [];
  if (decision?.source === "model" && decision.rationale) parts.push(decision.rationale);
  else if (decision?.source === "fallback") {
    parts.push(decision.rationale ?? "Several reactions were possible; used the default priority.");
  }
  if (extra) parts.push(extra);
  return parts.join(" ");
}

/** #931: the public announcement for a registry reaction (#202's own line
 * for Reactive Strike, unchanged), plus a GM-only note of why. */
async function postReactionChat(reactor, target, def, note = "") {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content =
    def.id === "reactive-strike"
      ? game.i18n.format("PF2EDC.Dungeon.Combat.ReactiveStrikeChat", {
          name: esc(reactor.name),
          target: esc(target.name),
        })
      : game.i18n.format("PF2EDC.Dungeon.Combat.ReactionChat", {
          name: esc(reactor.name),
          reaction: esc(def.label),
          target: esc(target.name),
        });
  await ChatMessage.create({ content: content + reactionGmNoteHtml(note) });
}

/** #931: whether `item` carries its own roll-option + FlatModifier rule
 * elements for `option` (Monster Core's Twisting Tail does: toggling the
 * `twisting-tail` roll option applies the -2 via the system, confirmed live
 * on pf2e 8.5.0). */
function itemHasRollOptionModifier(item, option) {
  const rules = item?.system?.rules ?? [];
  return (
    rules.some((r) => r?.key === "RollOption" && r.option === option) &&
    rules.some((r) => r?.key === "FlatModifier" && (r.predicate ?? []).includes(option))
  );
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
async function executeStrikeReaction(combat, chosen, mover, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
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
    // #962: Nimble Dodge's requirement -- "you are not encumbered".
    if (def.requiresNotEncumbered && isEncumbered(reactor.actor)) continue;
    const ctx = { ...ctxBase, item };
    if (def.kind === "damageReduction") {
      const shield = reactor.actor.attributes?.shield;
      if (!shield?.raised || shield.broken || shield.destroyed) continue;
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
  };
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
  const newOutcome = degreeOfSuccess(Number(ctx.rollTotal), Number(ctx.dcValue) + def.acBonus, ctx.natural);
  if (attackMessageId) {
    const misses = combat.getFlag(MODULE_ID, "reactionAttackMisses") ?? {};
    await combat.setFlag(MODULE_ID, "reactionAttackMisses", {
      ...misses,
      [attackMessageId]: { reactorId: reactor.id, defId: def.id, round: combat.round },
    });
  }
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const content = game.i18n.format("PF2EDC.Dungeon.Combat.ReactionAcBonusChat", {
    name: esc(reactor.name),
    reaction: esc(def.label),
    bonus: def.acBonus,
    attacker: esc(attacker?.name ?? "the attacker"),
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
 */
async function applyTargetedByAttackReactions(combat, attacker, target, attackMessage, outcome) {
  if (!isHitOutcome(outcome) || !target?.getFlag?.(MODULE_ID, "agentControlled")) return outcome;
  try {
    const options = collectDefensiveReactionOptions(
      combat,
      target,
      attacker,
      "targetedByAttack",
      attackReactionContext(attackMessage, outcome),
    );
    if (!options.length) return outcome;
    const ran = await resolveReactions(
      combat,
      { trigger: "targetedByAttack", mover: attacker, options },
      (chosen, decision) => executeAcBonusReaction(combat, chosen, attacker, decision),
    );
    return ran.find((r) => r.result?.turnedToMiss)?.result.newOutcome ?? outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #931: AC-bonus reaction check failed:`, err?.message ?? err);
    return outcome;
  }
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
function collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome, { allowPlayers = false } = {}) {
  const context = attackMessage?.flags?.pf2e?.context ?? {};
  const isRanged = (context.options ?? []).includes("ranged");
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const matrix = combat.getFlag?.(MODULE_ID, "detection");
  const roll = attackMessage?.rolls?.[0];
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
      const params = def.triggerParams ?? {};
      const kind = def.triggers[0];
      if (kind === "allyAttacked") {
        if (!target || target.id === reactor.id) continue;
        if (!combatantAllies(combat, reactor).some((c) => c.id === target.id)) continue;
      } else if (kind === "attackedInReach") {
        if (params.targetsReactor && target?.id !== reactor.id) continue;
        if (params.melee && isRanged) continue;
        if (params.rangeFeet != null) {
          const feet = chebyshevSquares(reactor.token, attacker.token, gridSize) * gridDistanceFt;
          if (feet > params.rangeFeet) continue;
        }
      } else if (kind === "reactorHit") {
        if (target?.id !== reactor.id) continue;
        if (params.crit ? outcome !== "criticalSuccess" : !isHitOutcome(outcome)) continue;
        if (params.melee && isRanged) continue;
      }
      const matched = strikeReactionAt(reactor, def.limb, attacker.token, gridSize, gridDistanceFt);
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

/** #961: the trigger kinds this module emits attack-roll events for. */
const OTHER_TRIGGERED_KINDS = ["allyAttacked", "attackedInReach", "reactorHit"];

/**
 * #961: executes an actor-derived counter-Strike -- records the reaction
 * first, rolls the named-limb Strike at the triggering creature (with the
 * reaction's own attack penalty, e.g. Tail Lash's -2), announces it, and when
 * it hits applies the "-N penalty to the triggering roll" rider
 * retroactively: if that penalty would have turned the triggering attack's
 * hit into a miss, the result is `{ turnedToMiss, newOutcome }` (the caller
 * drops the attack's damage, the same way an AC-bonus reaction does).
 * Returns `{ outcome, turnedToMiss, newOutcome }`.
 */
async function executeCounterStrikeReaction(combat, chosen, attacker, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  const extras = { report: {} };
  if (def.penalty) {
    const Modifier = game.pf2e?.Modifier;
    if (typeof Modifier === "function") {
      extras.modifiers = [new Modifier({ slug: def.id, label: def.label, modifier: def.penalty, type: "untyped" })];
    }
  }
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, attacker, ctx.actionSlug, 0, extras);
  const notes = [];
  let turnedToMiss = false;
  let newOutcome = ctx.outcome;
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
  await postReactionChat(reactor, attacker, def, reactionDecisionNote(decision, notes.join(" ")));
  return { outcome, turnedToMiss, newOutcome };
}

/** The public announcement for a reaction whose effect is on the reactor
 * itself (no "against <target>" phrasing), plus the GM-only note. */
async function postSelfReactionChat(reactor, def, text, note = "") {
  const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
  await ChatMessage.create({
    content: `<p><strong>${esc(reactor.name)}</strong> uses <strong>${esc(def.label)}</strong>: ${esc(text)}</p>${reactionGmNoteHtml(note)}`,
  });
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
export async function executeEscapeMove(combat, reactor, attacker, def, { strideByPosture: strideFn = strideByPosture } = {}) {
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

/**
 * #961: attack-triggered counter-Strikes against an attack this module
 * rolled itself (an AI attacker's Strike): run inline after the attack
 * resolved. Returns the outcome the rest of the Strike resolves with (a
 * retroactive penalty may turn the hit into a miss). Never throws.
 */
async function applyOtherTriggeredReactions(combat, attacker, target, attackMessage, outcome) {
  try {
    if (!attackMessage || attackMessage.flags?.pf2e?.context?.action !== "strike") return outcome;
    const options = collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome, { allowPlayers: true });
    if (!options.length) return outcome;
    const ran = await resolveReactions(
      combat,
      { trigger: "attackedInReach", mover: attacker, options },
      (chosen, decision) => executeCounterStrikeReaction(combat, chosen, attacker, decision),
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
  const sceneId = message.speaker?.scene;
  const attackerTokenId = message.speaker?.token;
  if (!sceneId || !attackerTokenId) return;
  const combat = game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c));
  if (!combat) return;
  const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
  if (!attacker || attacker.isDefeated) return;
  if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;
  const targetTokenId = context.target?.token?.split(".").pop();
  const target = targetTokenId ? combat.combatants.find((c) => c.tokenId === targetTokenId) : null;

  const prior = message.id ? attackReactionsInFlight.get(message.id) : null;
  const work = (async () => {
    if (prior) await prior;
    const options = collectOtherTriggeredOptions(combat, attacker, target, message, context.outcome);
    if (!options.length) return;
    await resolveReactions(
      combat,
      { trigger: "attackedInReach", mover: attacker, options },
      async (chosen, decision) => {
        const result = await executeCounterStrikeReaction(combat, chosen, attacker, decision);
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

/** #931: executes Shield Block -- records the reaction and announces it;
 * the caller passes `shieldBlockRequest: true` to its single `applyDamage`
 * (never a second damage application), and the system applies Hardness and
 * the shield's own damage. */
export async function executeShieldBlock(combat, chosen, attacker, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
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
export function collectAllyProtectionOptions(combat, attacker, target, { allowPlayers = false } = {}) {
  // #1030: the damaged target itself is a candidate for the self-trigger rows
  // (Iron Command) only; every other reactor for the ally rows.
  return collectChampionOptions(combat, attacker, target, { allowPlayers, trigger: "enemyDamagesAlly", includeSelf: true });
}

/** #1030: the conditions that leave an ally something for Liberating Step to
 * free it from (the reaction is not worth spending otherwise). */
const FREEABLE_CONDITION_SLUGS = Object.freeze(["grabbed", "restrained", "immobilized", "paralyzed"]);

function actorHasAnyConditionOf(actor, slugs) {
  try {
    if (typeof actor?.hasCondition === "function" && slugs.some((s) => actor.hasCondition(s))) return true;
  } catch {
    // fall through to the collection scan
  }
  try {
    return Array.from(actor?.conditions ?? []).some((c) => slugs.includes(c?.slug));
  } catch {
    return false;
  }
}

/** #1030: Liberating Step's grab/restrain trigger -- the same gates as the
 * damage collector, rows listing `enemyGrabsAlly` only, and the ally is
 * freeable by definition (the grab was just recorded). */
export function collectAllyGrabOptions(combat, grabber, target, { allowPlayers = false } = {}) {
  return collectChampionOptions(combat, grabber, target, { allowPlayers, trigger: "enemyGrabsAlly" });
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
function collectChampionOptions(combat, attacker, target, { allowPlayers = false, trigger = "enemyDamagesAlly", includeSelf = false } = {}) {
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
    // #962 scope: AI-controlled party CHARACTERS only (an NPC champion's own
    // ally protection is not wired).
    if (reactor.actor.type !== "character") continue;
    if (isDownedCharacter(reactor)) continue;
    if (!isReactionActor(reactor, { allowPlayers, sourceIsAi: isAiSource(attacker) })) continue;
    if (getReactionUsed(combat, reactor.id, combat.round)) continue;
    if (!canTargetState(stateFor(matrix, attacker.id, reactor.id))) continue;
    const wanted = self ? "enemyDamagesSelf" : trigger;
    const rows = reactionItemsFor(reactor.actor).filter(({ def }) => def.triggers.includes(wanted));
    if (!rows.length) continue;
    // Ally cases: the damaged/grabbed ally must be in the champion's aura.
    // Self case (Iron Command): the damaging ENEMY must be.
    const feet = pf2eDistanceFeet(reactor.token, (self ? attacker : target).token, gridSize, gridDistanceFt);
    if (!allyInChampionAura(feet, championAuraFeet(reactor.actor))) continue;
    for (const { def, item } of rows) {
      const ctx = { item, actionSlug: null, allyFreeable: self ? false : allyFreeable, trigger: trigger === "enemyGrabsAlly" ? "grab" : "damage" };
      if (def.counterStrike && hasLineOfSight(combat, reactor.token, attacker.token)) {
        const matched = strikeReactionAt(reactor, null, attacker.token, gridSize, gridDistanceFt);
        if (matched) ctx.actionSlug = matched.slug;
      }
      options.push({ reactor, def, ctx });
    }
  }
  return options;
}

/** #962: Flash of Grandeur's linked effect -- "the attacker is affected by
 * Revealing Light until the end of your next turn": a timed effect on the
 * attacker (origin: the champion) granting the Dazzled condition, which
 * PF2e removes with the effect. Returns whether it was created. */
async function applyRevealingLight(reactor, attacker, item) {
  try {
    const pack = game.packs?.get?.("pf2e.conditionitems");
    const index = await pack?.getIndex?.();
    const dazzled = Array.from(index ?? []).find((e) => e.name === "Dazzled");
    if (!dazzled) return false;
    const source = {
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
    };
    await attacker.actor.createEmbeddedDocuments("Item", [source]);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #962: Revealing Light failed:`, err?.message ?? err);
    return false;
  }
}

/** The pf2e compendium's own Effect: Champion's Extra Damage (granted by
 * Destructive Vengeance, Iron Command and Selfish Shield): a `TokenMark`
 * (`champions-extra-damage`) plus the level-scaled spirit FlatModifier
 * (predicated on the mark, doubled for an Iniquity champion), duration 1
 * round to the end of the champion's next turn. */
const CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID = "Compendium.pf2e.feat-effects.Item.2a6fuugiPpICe3Li";

/**
 * #1030: Iron Command's linked effect -- "your Strikes against [the enemy]
 * deal 1 extra spirit damage until the end of your next turn" (2 at level 9,
 * 3 at 16), whichever option the enemy chose. Created on the champion from
 * the compendium effect with its `TokenMark` bound to the enemy's token (the
 * system's own marked-target rule, the same binding #946/#922 use); if the
 * compendium effect cannot be read, a hand-built equivalent is used. Returns
 * whether the effect was created; never throws.
 */
async function applyIronCommandExtraDamage(reactor, enemy, item) {
  try {
    const tokenUuid = enemy?.token?.uuid ?? enemy?.token?.document?.uuid;
    if (!tokenUuid || typeof reactor?.actor?.createEmbeddedDocuments !== "function") return false;
    const level = reactor.actor?.system?.details?.level?.value ?? reactor.actor?.level;
    let source = null;
    try {
      const effect = await fromUuid(CHAMPIONS_EXTRA_DAMAGE_EFFECT_UUID);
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
              damageType: "spirit",
              value: ironCommandExtraSpiritDamage(level),
              predicate: ["target:mark:iron-command"],
            },
          ],
          tokenIcon: { show: true },
        },
      };
    }
    const doc = {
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
    };
    delete doc._id;
    await reactor.actor.createEmbeddedDocuments("Item", [doc]);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #1030: Iron Command extra damage effect failed:`, err?.message ?? err);
    return false;
  }
}

/** #1030: whether `actor` is immune / resistant to mental damage. */
function mentalDamageProfile(actor) {
  let mentalImmune = false;
  let mentalResistant = false;
  try {
    mentalImmune =
      Array.from(actor?.attributes?.immunities ?? []).some((i) => i?.type === "mental") || actor?.isImmuneTo?.("mental") === true;
    mentalResistant = Array.from(actor?.attributes?.resistances ?? []).some(
      (r) => (r?.type === "mental" || r?.type === "all-damage") && Number(r?.value) > 0,
    );
  } catch {
    // unreadable IWR data counts as none
  }
  return { mentalImmune, mentalResistant };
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
        if (!attacker.actor.hasCondition?.("prone")) await attacker.actor.increaseCondition("prone");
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
        await applyDefeatIfReducedToZero(attacker);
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

const IMMOBILIZING_CONDITION_SLUGS = Object.freeze(["grabbed", "restrained", "immobilized", "paralyzed"]);

/** #1030: the grab record (plus its `grabberId`) holding `ally`, preferring
 * `preferGrabberId`'s own record, or null. */
function grabHolding(combat, ally, preferGrabberId = null) {
  const grabs = combat?.getFlag?.(MODULE_ID, "grabs");
  if (!grabs || typeof grabs !== "object") return null;
  const preferred = preferGrabberId ? grabs[preferGrabberId] : null;
  if (preferred?.targetId === ally.id) return { ...preferred, grabberId: preferGrabberId };
  const hit = Object.entries(grabs).find(([, g]) => g?.targetId === ally.id);
  return hit ? { ...hit[1], grabberId: hit[0] } : null;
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
    let dc = Number(grab.escapeDc);
    if (!Number.isFinite(dc)) {
      const stat = grabber?.actor?.getStatistic?.("athletics") ?? grabber?.actor?.skills?.athletics ?? null;
      dc = Number(stat?.dc?.value);
      if (!Number.isFinite(dc) && Number.isFinite(Number(stat?.mod))) dc = 10 + Number(stat.mod);
    }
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
      await best.stat.roll({ dc: { value: dc }, createMessage: true });
      outcome = game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
    }
    if (outcome === "success" || outcome === "criticalSuccess") {
      await releaseGrab(combat, { id: grab.grabberId });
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
      const strideFn = deps.strideFn ?? strideByPosture;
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
    return await executeAllyProtectionBody(combat, chosen, attacker, target, decision);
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
  let resistance = championAllyResistance(level);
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
    const choiceOutcome = await chooseEnemyOutcome({
      combat,
      reaction: def.id,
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
        `${attacker.name} refuses (${choiceOutcome.source}): ${target.name} resists ${resistance} against the triggering damage; ${attacker.name} becomes Enfeebled 2 until the end of its next turn.`,
      );
      after = async () => {
        const applied = await applyNpcAbilityCondition(attacker.actor, { slug: "enfeebled", value: 2 });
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
export async function resolveAllyProtection(combat, attacker, target, { allowPlayers = false, incomingDamage = 0 } = {}) {
  const none = () => ({ resistance: 0, negate: false, after: null });
  try {
    if (!isModuleCombat(combat)) return none();
    const all = collectAllyProtectionOptions(combat, attacker, target, { allowPlayers }).map((o) => ({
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
  const outcome = await applyDamageWithAllyResistance(actor, args, protection?.resistance ?? 0);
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
 * #962: `actor.applyDamage(args)` with the ally-protection resistance (all
 * damage, against THIS damage only) in force: a temporary PF2e effect carries
 * a Resistance rule element for the one call and is removed afterwards, so the
 * ally's own weaknesses/resistances combine per RAW and persistent damage
 * still attaches. With no resistance it is a plain applyDamage. If the effect
 * cannot be created the damage is applied unreduced (never lost).
 */
export async function applyDamageWithAllyResistance(actor, args, resistance) {
  // #1156: a critical hit is not visible in the HP update itself; note it for
  // the chariot detector for the duration of this one damage call.
  if (args?.outcome === "criticalSuccess" && actor?.id) {
    noteCriticalDamage(actor.id, { round: game.combat?.round ?? null, turn: game.combat?.turn ?? null });
    try {
      return await applyDamageWithAllyResistanceInner(actor, args, resistance);
    } finally {
      clearCriticalHint(actor.id);
    }
  }
  return applyDamageWithAllyResistanceInner(actor, args, resistance);
}

async function applyDamageWithAllyResistanceInner(actor, args, resistance) {
  if (!resistance || typeof actor?.createEmbeddedDocuments !== "function") return actor.applyDamage(args);
  let ids = [];
  try {
    const created = await actor.createEmbeddedDocuments("Item", [allyResistanceEffectSource(resistance)]);
    ids = Array.from(created ?? []).map((d) => d?.id).filter(Boolean);
  } catch (err) {
    console.error(`${MODULE_ID} | #962: ally resistance effect failed:`, err?.message ?? err);
  }
  try {
    return await actor.applyDamage(args);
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

/** #1022: the damage types of a PF2e DamageRoll (`instances[].type`). */
function damageRollTypes(roll) {
  try {
    return (roll?.instances ?? []).map((i) => i.type).filter(Boolean);
  } catch {
    return [];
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
        await applyDefeatIfReducedToZero(t);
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

  const sceneId = message.speaker?.scene;
  const attackerTokenId = message.speaker?.token;
  if (!sceneId || !attackerTokenId) return;
  const combat = game.combats.contents.find(
    (c) => c.scene?.id === sceneId && isModuleCombat(c),
  );
  if (!combat) return;
  const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
  if (!attacker || attacker.isDefeated) return;

  await offerReactiveStrikesAgainst(combat, attacker, { trigger: "rangedAttack" });
}

/**
 * #976: the attack-roll chat message a manual Strike's damage-roll
 * `damageMessage` was rolled from -- the nearest earlier
 * `context.type === "attack-roll"` message from the same speaker token and
 * the same weapon (`flags.pf2e.origin.uuid`), accepted only when its own
 * stored target and outcome also match the damage roll's. Scans back from
 * the damage message's own position (not blindly `.at(-1)`), since other
 * messages (riders, reminders, other combatants' rolls) can land in
 * between. Returns `null` when no such message is found or the nearest one
 * disagrees -- callers treat that as "natural face unknown", which draws
 * no card.
 */
export function findAttackMessageForDamage(damageMessage) {
  const all = game.messages?.contents ?? [];
  const context = damageMessage?.flags?.pf2e?.context;
  const tokenId = damageMessage?.speaker?.token;
  if (!context || !tokenId) return null;
  const originUuid = damageMessage.flags?.pf2e?.origin?.uuid ?? null;
  const ownIndex =
    damageMessage.id != null
      ? all.findIndex((m) => m?.id === damageMessage.id)
      : -1;
  const start = (ownIndex >= 0 ? ownIndex : all.length) - 1;
  for (let i = start; i >= 0; i--) {
    const candidate = all[i];
    const candidateContext = candidate?.flags?.pf2e?.context;
    if (candidateContext?.type !== "attack-roll") continue;
    if (candidate.speaker?.token !== tokenId) continue;
    if (
      originUuid &&
      candidate.flags?.pf2e?.origin?.uuid !== originUuid
    )
      continue;
    const targetMatches =
      !context.target?.token ||
      candidateContext.target?.token === context.target.token;
    return targetMatches && candidateContext.outcome === context.outcome
      ? candidate
      : null;
  }
  return null;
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
  if (!game.user.isGM) return;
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

  const sceneId = message.speaker?.scene;
  const attackerTokenId = message.speaker?.token;
  if (!sceneId || !attackerTokenId) return;
  const combat = game.combats.contents.find(
    (c) => c.scene?.id === sceneId && isModuleCombat(c),
  );
  if (!combat) return;
  const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
  if (!attacker || attacker.isDefeated) return;
  if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;

  // A target's UUID is always `...Scene.<id>.Token.<id>` for a live combat
  // token (linked or unlinked actor alike) — the trailing segment is the
  // token document's own id, the same id `Combatant#tokenId` carries.
  const targetTokenUuid = context.target?.token;
  if (!targetTokenUuid) return;
  const targetTokenId = targetTokenUuid.split(".").pop();
  const target = combat.combatants.find((c) => c.tokenId === targetTokenId);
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

/** #931: `findAttackMessageForDamage`, never throwing. */
function safeFindAttackMessage(message) {
  try {
    return findAttackMessageForDamage(message);
  } catch {
    return null;
  }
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
  const protection = await resolveAllyProtection(combat, attacker, target, { incomingDamage: Number(damageRoll.total) || 0 }); // #962/#1030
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

/** #931: attack-roll message ids whose reaction check is still running, so
 * the paired damage roll waits for it instead of racing it. */
export const attackReactionsInFlight = new Map();

/** #931: whether `combat` belongs to a hosted GM-less run (no human GM --
 * the relay's always-connected Agent account is a GM user, so the user list
 * cannot tell). Unreadable run state reads as "a GM is present". */
export function isGmLessCombat(combat) {
  try {
    return isGmLessRunState(getRunState(combat.scene?.id));
  } catch {
    return false;
  }
}

function findPendingReactionId(combat, predicate) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  return Object.keys(pending).find((id) => predicate(pending[id])) ?? null;
}

async function updatePendingReaction(combat, confirmId, changes) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  if (!pending[confirmId]) return;
  await combat.setFlag(MODULE_ID, "pendingReactions", {
    ...pending,
    [confirmId]: { ...pending[confirmId], ...changes },
  });
}

/**
 * #931: the one-click GM-confirm card for a defensive reaction against a
 * player's Strike at a table with a human GM (never in GM-less mode, see
 * `defensiveReactionMode`). Records what the click needs (ids and the
 * trigger's numbers -- never live documents) under
 * `flags.pf2e-dungeon-crawl.pendingReactions` on the combat; the damage of
 * that Strike waits for the answer. Returns `{ confirmPending: true }`.
 */
async function postReactionConfirmCard(combat, chosen, attacker, decision, { attackMessageId = null, damageMessageId = null } = {}) {
  const { reactor, def, ctx } = chosen;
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

async function updatePendingReactionMap(combat, confirmId, record) {
  const pending = combat.getFlag(MODULE_ID, "pendingReactions") ?? {};
  await combat.setFlag(MODULE_ID, "pendingReactions", { ...pending, [confirmId]: record });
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
  const sceneId = message.speaker?.scene;
  const attackerTokenId = message.speaker?.token;
  const targetTokenId = context.target?.token?.split(".").pop();
  if (!sceneId || !attackerTokenId || !targetTokenId) return;
  const combat = game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c));
  if (!combat) return;
  const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
  const target = combat.combatants.find((c) => c.tokenId === targetTokenId);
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

async function handleAttackForRetaliationInner(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" && context?.type !== "damage-roll") return;
  const sceneId = message.speaker?.scene;
  const attackerTokenId = message.speaker?.token;
  const targetTokenId = context.target?.token?.split(".").pop();
  if (!sceneId || !attackerTokenId || !targetTokenId) return;
  const combat = game.combats.contents.find((c) => c.scene?.id === sceneId && isModuleCombat(c));
  if (!combat || !readForces(combat)) return;
  const attacker = combat.combatants.find((c) => c.tokenId === attackerTokenId);
  const victim = combat.combatants.find((c) => c.tokenId === targetTokenId);
  if (!attacker || !victim) return;
  await recordAttack(combat, attacker, victim);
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
  const def = reactionDefById(pending.defId);
  const reactor = combatantById(combat, pending.reactorId);
  const attacker = pending.attackerId ? combatantById(combat, pending.attackerId) : null;
  let use = !!accept && !!def;
  let reason = use ? null : "declined by the GM";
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

const soulI18n = (key, data) => game.i18n.format(key, data);
const soulEsc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);

/** Whether this turn's state has a confirm card set (an unreadable state reads as none). */
function turnHasPendingConfirm(combat, combatantId) {
  try {
    return !!getAgentTurnState(combat, combatantId).pendingConfirm;
  } catch {
    return false;
  }
}

/** The still-pending soul-ability record this turn is held on, or null. */
function readPendingSoul(combat, combatantId) {
  try {
    const confirmId = currentStoredAgentTurnState(combat, combatantId)?.pendingConfirm;
    if (!confirmId) return null;
    const record = (combat.getFlag(MODULE_ID, "pendingReactions") ?? {})[confirmId];
    return record?.kind === "soulAbility" && record.status === "pending" ? { confirmId, record } : null;
  } catch {
    return null;
  }
}

/** Adds the declined/forbidden (ability, target) pair to this turn's exclusions
 * (and applies `extra` to the same turn-state write). */
async function excludeSoulPair(combat, combatantId, candidate, extra = {}) {
  const ts = getAgentTurnState(combat, combatantId);
  const pair = { abilitySlug: candidate.slug, targetId: candidate.targetId };
  const has = ts.excludedCandidates.some((e) => e.abilitySlug === pair.abilitySlug && e.targetId === pair.targetId);
  await setAgentTurnState(combat, combatantId, { ...ts, excludedCandidates: has ? ts.excludedCandidates : [...ts.excludedCandidates, pair], ...extra });
}

/**
 * #1188: before a chosen Drain Soul / Trap Soul candidate spends anything,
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
    if (policy === "hide" || !descriptor || (descriptor.family !== "dyingDrain" && descriptor.family !== "dyingTrap")) {
      await excludeSoulPair(combat, combatant.id, candidate);
      return { excluded: true };
    }
    const targetName = target.name ?? target.actor?.name ?? target.id;
    const { params } = descriptor;
    const stakes = buildSoulStakesText({
      family: descriptor.family, target: targetName, dc: params.dc,
      dying: conditionValue(target.actor, "dying"), doomed: conditionValue(target.actor, "doomed"),
      doomedByDegree: params.doomedByDegree, restrictRank: params.restrictRank, drained: params.drained,
    });
    const confirmId = foundry.utils.randomID();
    try {
      await updatePendingReactionMap(
        combat,
        confirmId,
        soulConfirmRecord({
          abilitySlug: candidate.slug, actorId: combatant.id, targetId: candidate.targetId, candidateId: candidate.id,
          round: combat.round, turn: combat.turn, timeoutS: soulTimeoutNow(), now: Date.now(), rationale, meta,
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
    armAgentTimeout(combat, combatant);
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

const SOUL_RESULT_KEYS = {
  allowed: "PF2EDC.Dungeon.Combat.SoulConfirmAllowed",
  alwaysAllowed: "PF2EDC.Dungeon.Combat.SoulConfirmAlwaysAllowed",
  declined: "PF2EDC.Dungeon.Combat.SoulConfirmDeclined",
  timedOut: "PF2EDC.Dungeon.Combat.SoulConfirmTimedOut",
  expired: "PF2EDC.Dungeon.Combat.SoulConfirmExpired",
};

/** Why an allowed Drain Soul / Trap Soul can no longer run, or null when it still can. */
function soulStaleReason(combat, combatant, rec) {
  const target = combatantById(combat, rec.targetId);
  if (!target || target.isDefeated) return "the target is no longer in the fight";
  if (soulPolicyFor(combat, target.actor, rec.abilitySlug) === "hide") return "the setting no longer allows it";
  const item = actorActionItems(combatant?.actor).find((i) => actionItemSlug(i) === rec.abilitySlug);
  const descriptor = item ? parseSelfAbility(item) : null;
  if (!descriptor) return "the ability is no longer available";
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).some((t) => t.combatant.id === rec.targetId);
  return found ? null : "the target is no longer dying or in reach";
}

/** #1188: the AI-history `confirmation` block for `outcome`. */
function soulConfirmationRecord(rec, outcome, extra = {}) {
  const answeredBy = outcome === "timedOut" || outcome === "expired" ? null : (game.user?.name ?? game.user?.id ?? null);
  return {
    requested: true,
    answer: outcome === "aborted" ? "declined" : outcome,
    ...(answeredBy ? { answeredBy } : {}),
    ms: Math.max(0, Date.now() - Number(rec.postedAt ?? Date.now())),
    ...extra,
  };
}

/** #1188: logs a declined / timed-out / stale soul-ability card as a GM-only
 * record naming the excluded (ability, target); never throws. */
async function recordSoulDeclined(combat, combatant, rec, outcome, candidate) {
  try {
    const item = actorActionItems(combatant.actor).find((i) => actionItemSlug(i) === rec.abilitySlug);
    const target = combatantById(combat, rec.targetId);
    const abilityName = item?.name ?? rec.abilitySlug;
    const targetName = target?.name ?? target?.actor?.name ?? rec.targetId;
    const stub = { id: rec.candidateId, type: "npcSelf", family: "dyingDrain", slug: rec.abilitySlug, name: abilityName, targetId: rec.targetId, cost: null };
    const text = outcome === "timedOut" ? "GM did not answer -- not used" : outcome === "expired" ? "confirmation expired -- not used" : outcome === "aborted" ? "no longer possible -- not used" : "declined by the GM -- not used";
    await recordAgentAction(combat, combatant, stub, { performed: false, text, tone: "neutral" }, rec.rationale ?? null, "model", {
      gmOnly: true,
      confirmation: soulConfirmationRecord(rec, outcome, { excluded: { abilitySlug: candidate.slug, abilityName, targetId: candidate.targetId, targetName } }),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #1188: recording the declined soul ability failed:`, err?.message);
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

/** #931: a dragged/keyboard move's path as one position per square --
 * origin first, then every square entered along each waypoint segment. */
function expandMovementPath(points, gridSize) {
  const cells = [];
  const push = (gx, gy, w, h) => {
    const last = cells.at(-1);
    if (last && last.gx === gx && last.gy === gy) return;
    cells.push({ gx, gy, w, h });
  };
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const gx = Math.round(p.x / gridSize);
    const gy = Math.round(p.y / gridSize);
    if (i === 0) {
      push(gx, gy, p.width, p.height);
      continue;
    }
    const from = cells.at(-1);
    const n = Math.max(Math.abs(gx - from.gx), Math.abs(gy - from.gy));
    for (let k = 1; k <= n; k++) {
      push(
        from.gx + Math.round(((gx - from.gx) * k) / n),
        from.gy + Math.round(((gy - from.gy) * k) / n),
        p.width,
        p.height,
      );
    }
  }
  return cells.map((c) => ({ x: c.gx * gridSize, y: c.gy * gridSize, width: c.w ?? 1, height: c.h ?? 1 }));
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
    const mover = combat.combatants.find((c) => c.tokenId === tokenDoc.id);
    if (!mover || mover.isDefeated) return;
    if (mover.getFlag(MODULE_ID, "agentControlled")) return;
    if (combat.combatant?.id !== mover.id) return;
    const gridSize = scene.grid?.size ?? 100;
    const path = expandMovementPath([movement.origin, ...waypoints], gridSize);
    if (path.length <= 2) return;
    const ran = await resolveStrikeReactions(combat, mover, { trigger: "move", path });
    const disrupting = ran.find((r) => r.result?.disrupted);
    if (!disrupting || mover.isDefeated) return;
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

/**
 * The real Foundry-computed set of opponents caught by a cone template
 * aimed at each of `rawOpponents` in turn (one placement option per
 * opponent, matching #119's per-opponent burst placements) — confirmed
 * live this is exact containment, not the Chebyshev-square approximation
 * #119 itself uses (see #150, filed to bring #119 in line with this).
 * Creates every candidate template in one batch, computes each one's
 * shape, reads containment, then deletes all of them — the scene must be
 * the currently *viewed* one for `_computeShape()` to populate `.shape`,
 * the same constraint #120's `rollAttack` has for its own reason. Caller
 * is responsible for the scene already being viewed (or accepting that
 * this returns empty placements if it isn't).
 */
/** A token's true geometric center in pixels — `token.x`/`token.y` is
 * always its top-left corner, and `token.width`/`token.height` (in grid
 * squares, not pixels) is 1 for a Medium creature but larger for
 * Large/Huge/Gargantuan ones (confirmed live: an adult dragon's own token
 * is 3×3). Assuming a fixed one-square offset silently miscenters the cone
 * origin — and every candidate aim-direction computed from it — for any
 * non-Medium creature, exactly the size class most breath-weapon-bearing
 * creatures fall into. */
function tokenCenter(token, gridSize) {
  return {
    x: token.x + ((token.width ?? 1) * gridSize) / 2,
    y: token.y + ((token.height ?? 1) * gridSize) / 2,
  };
}

async function computeConePlacements(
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
      const contained = (pool) =>
        shape
          ? pool
              .filter((o) => {
                const center = tokenCenter(o.token, gridSize);
                return shape.contains(center.x - origin.x, center.y - origin.y);
              })
              .map((o) => ({ id: o.id, name: o.name }))
          : [];
      // #915: allies too, for an NPC ability that affects every creature.
      return {
        centerType: "opponent",
        centerId: rawOpponents[i].id,
        affected: contained(rawOpponents),
        affectedAllies: contained(rawAllies),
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
async function computeAreaPlacements(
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
      const contained = (pool) =>
        shape
          ? pool
              .filter((o) => {
                const center = tokenCenter(o.token, gridSize);
                return shape.contains(center.x - origin.x, center.y - origin.y);
              })
              .map((o) => ({ id: o.id, name: o.name }))
          : [];
      return {
        centerType: centers[i].centerType,
        centerId: centers[i].centerId,
        affected: contained(rawOpponents),
        affectedAllies: contained(rawAllies),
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
function currentStoredAgentTurnState(combat, combatantId) {
  const stored = combat.getFlag(MODULE_ID, "agentTurnState");
  if (
    stored?.combatantId === combatantId &&
    stored.round === combat.round &&
    stored.turn === combat.turn
  )
    return stored;
  return null;
}

const MELEE_MANEUVER_SLUGS = ["trip", "shove", "grapple", "disarm"];

/**
 * #909: whether `actor` can satisfy a melee maneuver's free-hand
 * requirement — either a literal free hand (`handsFree`, confirmed
 * present only on CharacterPF2e actors in the installed system — not
 * NPCs) or a currently-held weapon carrying `slug` as one of its own
 * traits (PF2e's own "or a weapon with the matching trait" exception,
 * e.g. a trip-trait weapon for Trip). An actor with no `handsFree` getter
 * at all (every NPC) defaults to eligible, matching
 * dungeon-strike-riders.mjs's resolveAthleticsRider precedent of gating
 * NPC maneuvers on skill existence alone, never hand state.
 */
function hasFreeHandOrManeuverWeapon(actor, slug) {
  if (typeof actor?.handsFree === "number" && actor.handsFree > 0) return true;
  const heldWeapons = (actor?.itemTypes?.weapon ?? []).filter(
    (w) => w.system?.equipped?.carryType === "held",
  );
  if (heldWeapons.some((w) => (w.system?.traits?.value ?? []).includes(slug))) return true;
  return actor?.handsFree === undefined;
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

/** #911: the slugs of `actor`'s own feat items (the maneuver-feat table's
 * input). Unreadable item data yields no slugs -- base RAW, never more
 * permissive. */
function actorFeatSlugs(actor) {
  try {
    return Array.from(actor?.items ?? [])
      .filter((i) => i?.type === "feat" && typeof i.slug === "string")
      .map((i) => i.slug);
  } catch {
    return [];
  }
}

/** #909: PF2e's own "target no more than one size larger than you"
 * prerequisite, shared verbatim by Trip/Shove/Grapple/Disarm (confirmed
 * in each action's own lang/action-en.json text). `capSteps` widens it
 * (#911: Titan Wrestler, 2 or 3). Unreadable size data on either side
 * defaults to allowed rather than blocking the maneuver on a data gap. */
export function sizeOkForManeuver(attackerActor, targetActor, capSteps = 1) {
  const attackerIdx = SIZE_ORDER.indexOf(attackerActor?.system?.traits?.size?.value);
  const targetIdx = SIZE_ORDER.indexOf(targetActor?.system?.traits?.size?.value);
  if (attackerIdx < 0 || targetIdx < 0) return true;
  return targetIdx - attackerIdx <= capSteps;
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

/** #909: Demoralize carries the emotion, fear and mental traits (the
 * installed system's own `demoralize` action definition), so a target
 * immune to any of those (e.g. a mindless undead's mental immunity) can
 * never be affected by it -- excluded from the vocabulary rather than
 * offered as a wasted action. */
const DEMORALIZE_BLOCKING_IMMUNITIES = new Set(["mental", "emotion", "fear-effects"]);

/** #909: Disarm "knock[s] an item out of a creature's grasp" -- a target
 * holding nothing (e.g. an NPC with only natural attacks) can't be
 * Disarmed. Unreadable item data counts as holding nothing. */
export function holdsAnItem(actor) {
  return Array.from(actor?.items ?? []).some(
    (i) => i?.system?.equipped?.carryType === "held",
  );
}

export function immuneToDemoralize(targetActor) {
  return (targetActor?.attributes?.immunities ?? []).some((i) =>
    DEMORALIZE_BLOCKING_IMMUNITIES.has(i?.type),
  );
}

/** #1294: PF2e RAW -- a creature immune to critical hits takes normal damage
 * from a crit, so the crit deck is skipped against it. Reads the same derived
 * `actor.attributes.immunities` list the system's own applyIWR reads (entries
 * of `type: "critical-hits"`). */
export { immuneToCriticalHits };

/** #914: at most this many self-effect entries are sent per turn (spec
 * Decision 5), most tactically relevant first. */
const SELF_EFFECT_VOCABULARY_CAP = 12;

/** #914/#946: the deterministic checks against a linked effect's OWN rule
 * elements/duration that decide whether this module can apply it to an AI
 * actor unattended. True (unsafe) on any hit: an unresolved ChoiceSet (the
 * system would open a choice dialog), GrantItem (granted items this module
 * doesn't track or clean up), no rules at all (nothing to apply), an
 * hours/days duration (outlives the encounter by design), or a target
 * dependence classifyTargetEffect calls `marked` (needs a chosen creature --
 * the targetedSelfEffect kind, #922/#946) or `unsupported`. #946: a
 * `targetConditional` effect (only `target:` roll-option predicates, which
 * the system tests against each roll's own target -- Point Blank Stance,
 * Spell Parry) is safe; #914's old blanket target: rule wrongly excluded
 * it. The classified live compendium population is
 * tests/fixtures/self-effect-audit-snapshot.json. */
function isUnsafeSelfEffect(rules, duration, classification = classifyTargetEffect(rules)) {
  if (rules.length === 0) return true;
  if (duration?.unit === "hours" || duration?.unit === "days") return true;
  if (classification === "marked" || classification === "unsupported") return true;
  return rules.some((r) => r?.key === "ChoiceSet" || r?.key === "GrantItem");
}

/** #934: the NPC counterpart of isUnsafeSelfEffect, for monster abilities
 * (npc-self-parse.mjs). Same exclusions, refined both ways:
 *  - a `GrantItem` is allowed in exactly one shape: `inMemoryOnly` and
 *    pointing at a `conditionitems` entry (Thesis Shield's Concealed) -- a
 *    condition that exists only while the effect does, nothing to track.
 *    Every other GrantItem stays excluded for #914's reason.
 *  - a sustained effect (needs a Sustain action every turn) is excluded.
 *  - an `unlimited` duration is excluded unless the ability is a stance: a
 *    monster's unlimited effect ends on a prose condition the effect doesn't
 *    model (Harden Chitin "until they next take a move action", Death Gasp),
 *    whereas a stance lasts until the encounter ends -- which
 *    cleanupAgentSelfEffects enforces. */
function isUnsafeSelfEffectForNpc(rules, duration, { stance = false } = {}) {
  if (rules.length === 0) return true;
  if (duration?.unit === "hours" || duration?.unit === "days") return true;
  if (duration?.sustained) return true;
  if (duration?.unit === "unlimited" && !stance) return true;
  return rules.some((r) => {
    if (r?.key === "GrantItem") {
      return !(r.inMemoryOnly === true && /^Compendium\.pf2e\.conditionitems\./.test(r.uuid ?? ""));
    }
    if (r?.key === "ChoiceSet" || r?.key === "TokenMark") return true;
    const text = JSON.stringify(r);
    return text.includes("target:") || /@target\b/.test(text);
  });
}

export const __test__isUnsafeSelfEffectForNpc = isUnsafeSelfEffectForNpc;
// #1069: movement-occupancy seams for the mounted-rider tests.
export const __test__otherCombatantFootprints = (...args) => otherCombatantFootprints(...args);
export const __test__movementBlockedEdges = (...args) => movementBlockedEdges(...args);

/** #914: PF2e `frequency.per` values (ISO-8601 durations or plain units)
 * as words the reasoning model can read. Unknown values pass through. */
const FREQUENCY_PER_LABELS = {
  PT1M: "minute",
  PT10M: "10 minutes",
  PT1H: "hour",
  PT24H: "day",
  P1W: "week",
  P1M: "month",
};

function selfEffectFrequencyLabel(frequency) {
  if (!frequency) return null;
  const per = frequency.per ?? "day";
  return `${frequency.max ?? 1}/${FREQUENCY_PER_LABELS[per] ?? per}`;
}

/** #910: traits that keep an activatable item out of the turn-time
 * vocabulary (not usable in an encounter turn). */
const FEAT_EXCLUDED_TRAITS = new Set(["exploration", "downtime"]);

/** #910: the action traits that gate per-turn reuse, carried on vocabulary
 * entries so agent-candidates.mjs can enforce PF2e's one-flourish-per-turn
 * and one-stance-action-per-round rules. */
const FEAT_TURN_GATING_TRAITS = ["flourish", "stance", "finisher"];

function featGatingTraits(item) {
  const traits = item.system?.traits?.value ?? [];
  return FEAT_TURN_GATING_TRAITS.filter((t) => traits.includes(t));
}

/** #910: an action/free-action item's real cost, or null for anything else
 * (passive, reaction, unreadable). */
function featActionCost(item) {
  const actionType = item.system?.actionType?.value;
  if (actionType === "free") return 0;
  if (actionType !== "action") return null;
  const cost = item.system?.actions?.value;
  return typeof cost === "number" && cost > 0 ? cost : null;
}

/** #910: a PF2e `ChoiceSet` rule still unresolved on this item (no
 * selection recorded under its flag) -- such an item is excluded; this
 * module never invents a choice for an AI actor's own feat. */
function hasUnresolvedChoiceSet(item) {
  const rules = item.system?.rules ?? [];
  return rules.some(
    (r) =>
      r?.key === "ChoiceSet" &&
      typeof r.flag === "string" &&
      item.flags?.pf2e?.rulesSelections?.[r.flag] === undefined,
  );
}

/** #910: whether `actor` already has the effect `item` would apply --
 * either an effect created from this very item (PF2e's own self-effect
 * handler writes `system.context.origin.item` = the action's uuid) or the
 * same linked effect from any other source (same slug), so a buff is never
 * re-offered while active (Rage: "you aren't ... raging"). */
function actorAlreadyHasEffectFrom(actor, item, effectSlug) {
  return (actor.itemTypes?.effect ?? []).some(
    (e) =>
      e.system?.context?.origin?.item === item.uuid ||
      (effectSlug && e.slug === effectSlug),
  );
}

/** #910: the id of an active stance effect on `actor`, or null. An effect
 * is a stance when it carries the stance trait itself (the system copies
 * the action's effect-valid traits onto it) or its origin item does. PF2e
 * RAW: entering a stance ends any stance you're already in. */
async function findActiveStanceEffectId(actor) {
  for (const effect of actor.itemTypes?.effect ?? []) {
    if ((effect.system?.traits?.value ?? []).includes("stance")) return effect.id;
    const originItemUuid = effect.system?.context?.origin?.item;
    if (!originItemUuid) continue;
    const originItem = await fromUuid(originItemUuid);
    if (originItem?.system?.traits?.value?.includes("stance")) return effect.id;
  }
  return null;
}

function actorHasCondition(actor, slug) {
  return Array.from(actor?.conditions ?? []).some((c) => c.slug === slug);
}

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
export async function computeSelfEffectVocabularyEntries(actor, actionsRemaining) {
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
      const frequencyValue = item.system?.frequency?.value;
      if (item.system?.frequency && !(frequencyValue > 0)) continue;
      if (hasUnresolvedChoiceSet(item)) continue;
      // Rage's own requirement: "You aren't Fatigued or raging."
      if (item.slug === "rage" && actorHasCondition(actor, "fatigued")) continue;
      const effect = await fromUuid(selfEffect.uuid);
      if (!effect) continue;
      // #991: the reviewed choice/Off-Guard-grant feats take their own path.
      const choiceConfig = CHOICE_EFFECT_ALLOWLIST[item.slug];
      if (choiceConfig) {
        scored.push(...(await choiceSelfEffectEntries(actor, item, effect, choiceConfig, { cost, isStance })));
        continue;
      }
      const rules = effect.system?.rules ?? [];
      const duration = effect.system?.duration;
      const targetDependence = classifyTargetEffect(rules, effect.system?.slug);
      if (isUnsafeSelfEffect(rules, duration, targetDependence)) continue;
      // #946: the target-conditional effects #914 used to exclude are
      // admitted only when their own Requirements hold (Point Blank
      // Stance's ranged weapon, Spell Parry's free hand); a requirement
      // outside the closed set excludes the item.
      if (targetDependence === "targetConditional") {
        const requirements = parseFeatRequirements(item.system?.description?.value);
        if (!requirements || !requirements.every((p) => npcSelfRequirementHolds(p, actor, []))) continue;
      }
      if (actorAlreadyHasEffectFrom(actor, item, effect.slug)) continue;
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
            targetDependence === "targetConditional"
              ? `${summarizeEffect(rules)} (conditional on the roll's target)`
              : summarizeEffect(rules),
          durationLabel: effectDurationLabel(duration),
          frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
        },
      });
    } catch (err) {
      console.warn(`#910: skipping unreadable feat item ${item?.name ?? item?.id}:`, err.message);
    }
  }
  scored.sort((a, b) => a.tier - b.tier);
  return scored.slice(0, SELF_EFFECT_VOCABULARY_CAP).map((s) => s.entry);
}

const localizeKey = (key) => globalThis.game?.i18n?.localize?.(key) ?? key;

function actorIsRaging(actor) {
  return (actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-rage");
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
async function choiceSelfEffectEntries(actor, item, effect, config, { cost, isStance }) {
  if (typeof effect.toObject !== "function") return [];
  const source = effect.toObject();
  const rules = source.system?.rules ?? [];
  const duration = source.system?.duration;
  if (isUnsafeChoiceEffect(rules, duration, config)) return [];
  const traits = item.system?.traits?.value ?? [];
  const raging = actorIsRaging(actor);
  if (config.requiresRaging && !raging) return [];
  if (raging && traits.includes("concentrate") && !traits.includes("rage")) return [];
  if (actorAlreadyHasEffectFrom(actor, item, effect.slug)) return [];
  const legal = legalChoices(source, actor, localizeKey);
  if (legal === null || legal.length > 1) return [];
  const options = legal.length ? legal[0].options.slice(0, CHOICE_ENTRIES_PER_FEAT_CAP) : [null];
  if (!options.length) return [];
  const replacesStance = isStance ? await findActiveStanceEffectId(actor) : null;
  const summary = `${summarizeEffect(rules)} (${config.note})`;
  return options.map((option) => ({
    tier: effectRelevanceTier(rules),
    entry: {
      itemId: item.id,
      slug: option ? `${item.slug}:${option.value}` : item.slug,
      ...(option ? { baseSlug: item.slug, choice: { ruleIndex: legal[0].ruleIndex, value: option.value, label: option.label } } : {}),
      name: item.name,
      cost,
      replacesStance,
      traits: featGatingTraits(item),
      effectSummary: option ? `${summary} [${option.label}]` : summary,
      durationLabel: effectDurationLabel(duration),
      frequencyLabel: selfEffectFrequencyLabel(item.system?.frequency),
      ...(config.requiresDivineSlotCast ? { requiresDivineSlotCast: true } : {}),
    },
  }));
}

/** #934: an actor's held items (weapons, shields) -- PF2e's own
 * `system.equipped.carryType`. */
function heldItemsOf(actor) {
  return Array.from(actor?.items ?? []).filter((i) => i?.system?.equipped?.carryType === "held");
}

function itemNameIncludes(item, name) {
  return String(item?.name ?? "").toLowerCase().includes(name);
}

/** #934: "under a fear effect" -- a condition/effect carrying the PF2e
 * `fear` trait, or the Frightened condition itself (the fear condition: a
 * creature that is frightened is gripped by fear). */
function underFearEffect(actor) {
  if (actorHasCondition(actor, "frightened")) return true;
  const items = [...Array.from(actor?.conditions ?? []), ...(actor?.itemTypes?.effect ?? [])];
  return items.some((i) => (i?.system?.traits?.value ?? []).includes("fear"));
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
function npcSelfRequirementHolds(predicate, actor, opponents) {
  switch (predicate?.type) {
    case "handFree": {
      const hands = heldItemsOf(actor).reduce((n, i) => n + (Number(i.system.equipped.handsHeld) || 0), 0);
      return hands < 2;
    }
    case "wieldingRanged":
      // #946: "You are wielding a ranged weapon" -- a held weapon with a
      // range (WeaponPF2e#isRanged is `!!system.range`).
      return heldItemsOf(actor).some((i) => i?.type === "weapon" && !!i.system?.range);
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

/** #934: the condition slugs an effect's own `GrantItem` rules grant. */
async function grantedConditionSlugs(rules) {
  const slugs = new Set();
  for (const rule of rules) {
    if (rule?.key !== "GrantItem" || !/^Compendium\.pf2e\.conditionitems\./.test(rule.uuid ?? "")) continue;
    const condition = await fromUuid(rule.uuid);
    if (condition?.slug) slugs.add(condition.slug);
  }
  return slugs;
}

const ALLY_BUFF_FAMILIES = new Set(["allyEffectArea", "allyEffectSingle"]);

/** #981: one closed subject filter (npc-self-parse.mjs) against an ally:
 * `ancestryOrTrait` is a trait slug on the ally actor ("orc", "hryngar");
 * `levelAtMost` bounds the ally's level by the acting creature's own
 * ("of equal or lower level") or a number. Unreadable data -> false. */
function allyMatchesBuffFilter(filter, allyActor, actor) {
  if (filter?.type === "ancestryOrTrait") {
    const traits = new Set([...(allyActor?.system?.traits?.value ?? []), ...Array.from(allyActor?.traits ?? [])]);
    return traits.has(filter.value);
  }
  if (filter?.type === "levelAtMost") {
    const level = Number(allyActor?.system?.details?.level?.value ?? allyActor?.level);
    const bound = filter.value === "self" ? Number(actor?.system?.details?.level?.value ?? actor?.level) : Number(filter.value);
    return Number.isFinite(level) && Number.isFinite(bound) && level <= bound;
  }
  return false;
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
 * Opponents are never candidates -- and, unlike a damaging area, standing in
 * the shape costs nothing: this never avoids enemies in the radius.
 */
function resolveAllyBuffTargets(combat, combatant, descriptor, item, effectSlug) {
  const actor = combatant.actor;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const params = descriptor.params;
  const isArea = descriptor.family === "allyEffectArea";
  const reach = isArea ? params.distanceFeet : params.rangeFeet;
  const pool = combatantAllies(combat, combatant).filter(
    (c) => c.actor && !actorHasCondition(c.actor, "unconscious") && !actorHasCondition(c.actor, "dying"),
  );
  if (isArea && params.includeSelf) pool.unshift(combatant);
  return pool.filter((c) => {
    if (c !== combatant) {
      if (pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt) > reach) return false;
      if (!hasLineOfSight(combat, combatant.token, c.token)) return false;
    }
    if (isArea) {
      if (!(params.filters ?? []).every((f) => allyMatchesBuffFilter(f, c.actor, actor))) return false;
    } else if (params.targetFilter !== "creature" && !allyMatchesBuffFilter({ type: "ancestryOrTrait", value: params.targetFilter }, c.actor, actor)) {
      return false;
    }
    return !actorAlreadyHasEffectFrom(c.actor, item, effectSlug);
  });
}

const ALLY_HEAL_CAP = 3;

/** #1056: the creature's melee reach in feet: the longest `reach-N` trait on
 * its melee Strikes, never less than 5 ft. */
function npcMeleeReachFeet(actor) {
  let feet = 5;
  for (const melee of actor?.itemTypes?.melee ?? []) {
    for (const trait of melee?.system?.traits?.value ?? []) {
      const m = /^reach-(\d+)$/.exec(trait);
      if (m) feet = Math.max(feet, Number(m[1]));
    }
  }
  return feet;
}

/** #1056: whether `actor` is inside an unexpired `abilityImmunity` window
 * for `slug` (written by applyNpcAllyHeal; compared with world time). */
function hasAbilityImmunity(actor, slug) {
  const until = actor?.flags?.[MODULE_ID]?.abilityImmunity?.[slug];
  const now = globalThis.game?.time?.worldTime;
  return typeof until === "number" && typeof now === "number" && until > now;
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
      const distance = c === combatant ? 0 : pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt);
      return { c, distance, fraction: hp && hp.max > 0 ? hp.value / hp.max : 1 };
    })
    .filter(({ c, distance, fraction }) => {
      if (!(fraction < 1)) return false;
      if (c !== combatant) {
        if (distance > reachFeet) return false;
        if (!hasLineOfSight(combat, combatant.token, c.token)) return false;
      }
      if (hasAbilityImmunity(c.actor, slug)) return false;
      return !(effectSlug && (c.actor.itemTypes?.effect ?? []).some((e) => e.slug === effectSlug));
    })
    .sort((a, b) => a.fraction - b.fraction || a.distance - b.distance || String(a.c.id).localeCompare(String(b.c.id)))
    .slice(0, ALLY_HEAL_CAP)
    .map(({ c }) => c);
}

/** #1057: where an aura is centered -- the bearer's token today; the future
 * movable halo ("Direct Halo") swaps this one seam. */
export function auraCenterOf(combatant) {
  return combatant.token;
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

/** #1057: orders area-heal entries: heal entries with a positive net score
 * first (highest score, then fewer enemies healed, then effect name), then
 * the non-heal effects. A non-positive heal is dropped. */
export function rankAreaHealEntries(entries) {
  const byName = (a, b) => String(a.effect).localeCompare(String(b.effect));
  const heals = entries
    .filter((e) => e.kind === "heal" && e.score > 0)
    .sort((a, b) => b.score - a.score || (a.enemiesHealed ?? 0) - (b.enemiesHealed ?? 0) || byName(a, b));
  const others = entries.filter((e) => e.kind !== "heal").sort(byName);
  return [...heals, ...others];
}

const hpMissing = (c) => {
  const hp = c.actor?.system?.attributes?.hp;
  return hp && typeof hp.max === "number" && typeof hp.value === "number" ? Math.max(0, hp.max - hp.value) : 0;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** #1057: the vocabulary entries for one areaHeal ability, one per usable
 * effect; empty when the aura radius is unreadable or nobody is in it. */
function areaHealEntries(combat, combatant, descriptor, item, base) {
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

/**
 * #982: the corpses on the viewed scene `combatant` could feed on with
 * `descriptor` (a parsed corpse ability) RIGHT NOW: adjacent, within the
 * ability's age window of a freshly read `game.time.worldTime` (never cached
 * across a turn -- the vocabulary and the executor each call this), and not
 * already consumed by this creature for this ability when the text says
 * "only once". Youngest first. The eater's own token is never a corpse.
 */
function eligibleCorpsesFor(combat, combatant, descriptor, slug) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const eater = combatant.token?.uuid ?? combatant.actor?.uuid;
  return corpsesNear(Array.from(combat.scene?.tokens ?? []), combatant.token, {
    adjacent: true,
    maxAgeSeconds: descriptor.corpse.maxAgeSeconds,
    now: globalThis.game?.time?.worldTime,
    gridSize,
    gridDistanceFt,
  }).filter((c) => c.tokenId !== combatant.token?.id && !(descriptor.corpse.oncePerCorpse && isConsumedBy(c.record, eater, slug)));
}

/**
 * #1062: the corpses `combatant` could Collect a Brain from right now: within
 * its melee reach (PF2e distance), no older than the ability's window (a
 * freshly read world clock), not already collected from by this creature,
 * never its own. Youngest first.
 */
function eligibleBrainCorpses(combat, combatant, descriptor, slug) {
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

/** #1062: the Collect Brain entries (one per eligible corpse) while no brain
 * is held, or the single Secure Brain follow-up while one is. Either needs an
 * empty, non-destroyed blister. */
function brainEntries(combat, combatant, descriptor, item, base) {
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

/** #1064: how many dying targets one Drain Soul / Trap Soul offers. */
const DYING_TARGET_CAP = 3;

const actorLevelOf = (actor) => Number(actor?.system?.details?.level?.value ?? actor?.level ?? 0) || 0;
const conditionValue = (actor, slug) => Number(actor?.getCondition?.(slug)?.value ?? 0) || 0;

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
    if (descriptor.family === "dyingDrain") {
      if (chebyshevSquares(combatant.token, c.token, gridSize) > Math.floor(descriptor.params.adjacentFeet / (combat.scene?.grid?.distance ?? 5))) continue;
    } else {
      if (actorLevelOf(c.actor) > descriptor.params.levelCap) continue;
      if (!hasLineOfSight(combat, combatant.token, c.token)) continue;
    }
    const side = c.actor?.type === "character" ? "party member" : enemyIds.has(c.id) ? "enemy" : "ally";
    out.push({ combatant: c, dying, doomed: conditionValue(c.actor, "doomed"), side });
  }
  return out
    .sort((a, b) => dyingTargetScore(b.dying, b.doomed) - dyingTargetScore(a.dying, a.doomed) || String(a.combatant.id).localeCompare(String(b.combatant.id)))
    .slice(0, cap);
}

/** #1188: the live soul-ability world settings, read through `game.settings`
 * (a missing or unregistered setting reads as `automatic` / 120 s). */
const soulSetting = (key) => globalThis.game?.settings?.get?.(MODULE_ID, key);
export const soulModeNow = () => readSoulMode(soulSetting);
export const soulTimeoutNow = () => readSoulTimeoutS(soulSetting);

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

/** #1064: the Drain Soul / Trap Soul entries (one per eligible dying target);
 * Trap Soul additionally needs an unspent gem. #1188: each (ability, target)
 * pair goes through the soul-ability policy -- `hide` drops it, `confirm`
 * keeps it marked `needsConfirm` (the executor holds it for a GM card). */
function dyingEntries(combat, combatant, descriptor, base) {
  if (descriptor.family === "dyingTrap" && !(readTrapSoulGems(combatant.actor, globalThis.game?.time?.worldTime, descriptor.params.gems).used < descriptor.params.gems)) return [];
  const entries = [];
  for (const t of resolveDyingTargets(combat, combatant, descriptor)) {
    const policy = soulPolicyFor(combat, t.combatant.actor, base.slug);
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

const EIGHT_DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const PUPPETEER_CAP = 3;

/** #1063: a token-like rectangle for `token` placed at pixel (x, y). */
const placedAt = (token, x, y) => ({ x, y, width: token.width ?? 1, height: token.height ?? 1 });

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
    if (subjectCombatant && Number(subjectCombatant.actor?.getCondition?.("dying")?.value ?? 0) > 0) kind = "dying";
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
    let best = null;
    for (const [dx, dy] of EIGHT_DIRECTIONS) {
      let cell = start;
      let steps = 0;
      while (steps < maxSteps) {
        const next = { gx: cell.gx + dx, gy: cell.gy + dy };
        if (bounds && (next.gx < bounds.gx0 || next.gy < bounds.gy0 || next.gx > bounds.gx1 || next.gy > bounds.gy1)) break;
        if (isBlocked(cell, next) || occupied(next)) break;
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

function isUndeadActor(actor) {
  if (!actor) return false;
  if (actor.traits?.has?.("undead")) return true;
  return (actor.system?.traits?.value ?? []).includes("undead");
}

/** #1063: the Necro Puppeteer entries (one per legal subject). */
function puppeteerEntries(combat, combatant, descriptor, base) {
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
function eligibleRepastCorpses(combat, combatant, descriptor, slug) {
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

function repastEntries(combat, combatant, descriptor, base) {
  return eligibleRepastCorpses(combat, combatant, descriptor, base.slug).map((corpse) => ({
    ...base, family: "corpseStrikeTransform", targetId: corpse.tokenId, summary: describeNpcSelfAbility(descriptor),
  }));
}

/** #1063: the AC a Strike against a corpse must beat -- the corpse actor's own
 * AC while its token still has an actor, else the GM Core standard AC for the
 * level recorded at death. */
export function corpseArmorClass(token, record) {
  const ac = token?.actor?.armorClass?.value;
  return Number.isFinite(ac) ? ac : standardArmorClass(record?.level);
}

const INFUSED_FLAG = "infusedCorpse";
const INFUSED_BY_FLAG = "infusedBy";

/** #1063: best-effort removal of an actor's infusion flag and its corpse
 * token's marker. Never throws. */
async function clearInfusion(actor, scene, tokenId) {
  try {
    await actor?.unsetFlag?.(MODULE_ID, INFUSED_FLAG);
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
function eligibleFontCorpses(combat, combatant, descriptor, slug) {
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

/** #1063: the enemies and allies a burst centered on `token` would catch
 * (the actor itself counts as an ally). */
function burstCounts(combat, combatant, token, feet) {
  const enemyIds = new Set(combatantOpponents(combat, combatant).map((c) => c.id));
  let enemies = 0;
  let allies = 0;
  for (const c of creaturesInShapeAt(combat, placedAt(token, token.x, token.y), { feet, exclude: [token.id] })) {
    if (enemyIds.has(c.id)) enemies += 1;
    else allies += 1;
  }
  return { enemies, allies };
}

/** #1063: Font of Death's entries -- the synthetic 1-action release while an
 * infusion is live (offered only when the burst favors us), otherwise one
 * infuse entry per eligible corpse (3 actions). */
function fontEntries(combat, combatant, descriptor, item, base, actionsRemaining) {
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
  if (actor?.type !== "npc") return [];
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
      const descriptor = parseSelfAbility(item);
      if (!descriptor) continue;
      // #1063: Font of Death's 1-action release is checked per entry.
      if (descriptor.cost > actionsRemaining && descriptor.family !== "corpseInfuse") continue;
      const uses = descriptor.frequency?.value;
      if (descriptor.frequency && !(typeof uses === "number" && uses > 0)) continue;
      const slug = actionItemSlug(item);
      if (!isAbilityRecharged(combat, combatant.id, slug)) continue;
      const traits = item.system?.traits?.value ?? [];
      if (descriptor.family === "dyingDrain" || descriptor.family === "dyingTrap") {
        // #1064: one entry per eligible dying creature (either side).
        entries.push(...dyingEntries(combat, combatant, descriptor, {
          itemId: item.id, slug, name: item.name, cost: descriptor.cost, traits: featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
        }));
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
        if (isUnsafeSelfEffectForNpc(rules, duration, { stance: traits.includes("stance") })) continue;
        effectSlug = effect.slug;
        // #981: an ally buff is gated per ally below, not on the actor itself.
        if (!ALLY_BUFF_FAMILIES.has(descriptor.family) && actorAlreadyHasEffectFrom(actor, item, effect.slug)) continue;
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
      const needsOpponents = descriptor.requirements.some((r) => r.type === "enemyWithin");
      const opponentsForCheck = needsOpponents ? opponentsInFeet() : [];
      // #982: a corpseNear requirement is resolved per corpse below.
      if (!descriptor.requirements.every((p) => p.type === "corpseNear" || npcSelfRequirementHolds(p, actor, opponentsForCheck))) continue;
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
      entries.push({ ...base, summary: describeNpcSelfAbility(descriptor, { hpFraction, ...effectInfo }) });
    } catch (err) {
      console.warn(`#934: skipping unreadable NPC action item ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries;
}

function indefiniteArticle(name) {
  return /^[aeiou]/i.test(name) ? "an" : "a";
}

function summonSlug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

/** #1069: the `resolveSummonChoice` input for a derivedMount's stock steed. */
function mountBaseChoice(descriptor) {
  const { pack, name } = descriptor.params.base;
  return { name, uuid: `Compendium.${pack}.Actor.${name}` };
}

/** #1069: the free-2x2 predicate pieces for a summoner (scene occupancy, wall
 * predicate, bounds) -- shared by the gate and the spawn so they agree. */
function mountSpotContext(combat, combatant) {
  const grid = combat.scene?.grid?.size ?? 100;
  const summoner = footprint(combatant.token, grid);
  const occupied = Array.from(combat.scene?.tokens ?? []).map((t) => footprint(t, grid));
  const isBlocked = sceneWallBlockedEdges(combat);
  const bounds = sceneBounds(combat, grid);
  return { summoner, occupied, isBlocked, bounds };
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
function mountSummonReadiness(combat, combatant, descriptor) {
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
  if (actor?.type !== "npc") return [];
  const entries = [];
  let api = null;
  const getApi = () => (api ??= makeFoundryApi(combat.scene));
  const items = actorActionItems(actor);
  const parsedByItemId = new Map();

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

/** #922: at most this many targeted self-effect entries (one per legal
 * target) are sent per turn, in opponent order -- the same order the Strike
 * candidates use. */
const TARGETED_SELF_EFFECT_VOCABULARY_CAP = 12;

/** #922: whether `actor` has a ready Strike Devise a Stratagem's attack
 * stratagem can apply to -- the effect's own SubstituteRoll predicate: an
 * agile or finesse weapon, or a ranged one that isn't thrown. Without one
 * the stored d20 can never replace a Strike roll. */
/** #990: whether `actor` has the feat `slug`. */
function actorHasFeatSlug(actor, slug) {
  return (actor?.itemTypes?.feat ?? []).some((f) => f?.slug === slug);
}

function hasStratagemStrike(actor) {
  return (actor?.system?.actions ?? []).some((a) => {
    if (a.type !== "strike" || a.ready === false) return false;
    const traits = a.item?.system?.traits?.value ?? [];
    if (traits.includes("agile") || traits.includes("finesse")) return true;
    return !isMeleeStrikeAction(a) && !traits.some((t) => String(t).startsWith("thrown"));
  });
}

/** #1077: whether the actor's form forbids the Strike named `slug`. */
function formBlocksStrikeSlug(actor, slug) {
  const action = (actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === slug);
  return !!action && formRestrictsStrike(actor, action);
}

/** #1051: a Strike the owner can actually make. PF2e leaves `ready` true for
 * a weapon that is broken or destroyed (it only checks equipped/hands), so
 * the module excludes them from every Strike candidate/vocabulary it builds. */
export function strikeUsable(action) {
  return (
    action?.type === "strike" &&
    action.ready !== false &&
    action.item?.isBroken !== true &&
    action.item?.isDestroyed !== true &&
    // #1156: the ostovite's bone spike needs its chariot.
    strikeAvailable(action, chariotFlagState(action.item?.actor)) &&
    // #1077: a form that can't attack (Crystalline Dust Form) removes the Strike.
    !formRestrictsStrike(action.item?.actor, action)
  );
}

/** #1046: any ready Strike (a toggleable marked effect's Strike beneficiary;
 * unlike hasStratagemStrike, an ordinary melee weapon qualifies). */
function hasAnyReadyStrike(actor) {
  return (actor?.system?.actions ?? []).some((a) => strikeUsable(a));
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
      if (item.system?.frequency && !(item.system.frequency.value > 0)) continue;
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
      if (config.needsHearing && actorHasCondition(actor, "deafened")) continue;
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
  return entries.slice(0, TARGETED_SELF_EFFECT_VOCABULARY_CAP);
}

/** #947: at most this many targeted-action entries per turn. */
const TARGETED_ACTION_VOCABULARY_CAP = 12;

/** #947: the system's own finisher toggle on a finisher feat -- a
 * toggleable `RollOption` for `finisher` with the feat's suboption
 * (Unbalancing Finisher: `finisher:unbalancing`), which switches Precise
 * Strike's finisher dice and the feat's own Note on for the Strike. Null
 * when the item has none (its finisher damage couldn't be rolled). */
function finisherRollOption(item) {
  const rule = (item?.system?.rules ?? []).find(
    (r) => r?.key === "RollOption" && r.option === "finisher" && r.toggleable && Array.isArray(r.suboptions),
  );
  const suboption = rule?.suboptions?.[0]?.value;
  return typeof suboption === "string" && suboption ? { suboption } : null;
}

/** #947: whether ready strike `action` may make a `strikePlus` feat's
 * Strike: a melee Strike when the feat says "melee Strike"; Resounding
 * Blow's "wielding a melee weapon that deals bludgeoning damage" -- a held
 * melee weapon (not an unarmed attack) whose damage type is that one; and a
 * finisher's "weapons that deal additional damage with precise strike" --
 * an agile or finesse melee attack (Precise Strike's own predicate). */
function targetedStrikeActionAllowed(action, descriptor) {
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

/** #947: the best ready strike (highest attack modifier) `descriptor` may
 * use against a target `distanceSquares` away, or null. */
function targetedStrikeActionFor(actor, descriptor, distanceSquares, gridDistanceFt) {
  const usable = (actor?.system?.actions ?? []).filter(
    (a) =>
      targetedStrikeActionAllowed(a, descriptor) &&
      distanceSquares <= actionReachSquares(a, gridDistanceFt) + REACH_EPSILON,
  );
  usable.sort((a, b) => (b.totalModifier ?? 0) - (a.totalModifier ?? 0));
  return usable[0] ?? null;
}

/** #947: the turn-level gates a parsed targeted feat must pass before any
 * target is considered: cost, frequency, the action traits' own rules
 * (rage: only while raging, and a raging actor can't use a concentrate
 * action without the rage trait; finisher: only with panache, never after a
 * finisher this turn, and only with the system's finisher toggle to roll it;
 * press: only while a multiple attack penalty applies), and a `targetEffect`
 * needs an active token for its TokenMark. Flourish/stance are
 * buildFeatVocabulary's own gates. */
/** #1120: whether a descriptor's kinetic `requires` hold for `actor` now
 * (`assumeAura`: as if the aura were up). Closed-world -- never throws. */
function kineticImpulseRequirementsHold(actor, descriptor, { assumeAura = false, round } = {}) {
  try {
    let state = kineticState(actor, { round });
    if (assumeAura) state = { ...state, auraActive: true };
    return kineticRequiresHold(descriptor.requires, { state, actionCost: descriptor.cost, impulseElement: impulseElementOf(descriptor.traits) });
  } catch {
    return false;
  }
}

/** #1120: the `kinetic` / `spellshape` AI-history fields for an action just taken
 * (`{}` for an ordinary action, so those records are unchanged). Never throws. */
function historyStateFields(candidate, executionResult, combatant, round) {
  try {
    const out = {};
    const kinetic = kineticHistory(candidate, executionResult, kineticState(combatant.actor, { round }));
    if (kinetic) out.kinetic = kinetic;
    const spellshape = spellshapeHistory(candidate);
    if (spellshape) out.spellshape = spellshape;
    return out;
  } catch {
    return {};
  }
}

/** #1120: the executor options for a cast candidate carrying a spellshape, or null
 * (an un-shaped cast, or a modification with no executor -- the latter never reaches
 * here because applyPendingSpellshape filters it). */
function spellshapeCastOptions(candidate) {
  return candidate.spellshape ? applyModificationToCast({ candidate, modification: candidate.spellshape.modification }) : null;
}

/** #1120: the Channel Elements vocabulary entry, offered only when the aura is
 * down and bringing it up unlocks an allowlisted aura-dependent impulse that is
 * otherwise available (re-checked with one action fewer). Returns 0 or 1 entry
 * for buildFeatVocabulary's `kineticAuraEntries`. */
export function computeKineticAuraEntries(actor, opponents, turnState, gridDistanceFt = 5) {
  try {
    if (actor?.type !== "character") return [];
    const actionsRemaining = turnState?.actionsRemaining ?? 0;
    const probe = kineticAuraEntry(actor, [{}], { actionsRemaining });
    if (!probe) return [];
    const unlocked = computeTargetedActionVocabularyEntries(
      actor,
      opponents,
      { ...turnState, actionsRemaining: actionsRemaining - probe.cost },
      gridDistanceFt,
      { assumeAura: true },
    ).filter((e) => e.requires?.some((p) => p.type === "auraActive"));
    const entry = kineticAuraEntry(actor, unlocked, { actionsRemaining });
    return entry ? [entry] : [];
  } catch (err) {
    console.warn("#1120: skipping Channel Elements:", err.message);
    return [];
  }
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

function targetedActionUsable(actor, item, descriptor, turnState) {
  if (descriptor.cost > (turnState?.actionsRemaining ?? 0)) return false;
  if (item.system?.frequency && !(item.system.frequency.value > 0)) return false;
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
function senseTraitAgainst(targetActor) {
  if (!actorHasCondition(targetActor, "blinded")) return "visual";
  if (!actorHasCondition(targetActor, "deafened")) return "auditory";
  return null;
}

/** #947: this actor's active agent-created targetEffect marks from `item`,
 * by marked token uuid. */
function targetEffectMarkedTokens(actor, item) {
  return (actor.itemTypes?.effect ?? [])
    .filter((e) => e?.flags?.[MODULE_ID]?.targetedActionItemId === item.id)
    .map((e) => e.flags[MODULE_ID].markTargetTokenUuid)
    .filter(Boolean);
}

/** #1117: "2 Mythic Points: <summary>; +1 extra weapon damage die" -- the
 * deterministic summary of a point-spending feat at spend level `k`. */
function mythicSpendSummary(descriptor, targetName, k) {
  const extra = k - descriptor.mythic.mythicCost;
  const points = `${k} Mythic Point${k === 1 ? "" : "s"}`;
  const rider = extra > 0 ? `; +${extra} extra weapon damage ${extra === 1 ? "die" : "dice"}` : "";
  return `${points}: ${summarizeTargetedFeat(descriptor, targetName)}${rider}`;
}

/** #1118: the Strike a sequence's `strike` step makes, as the strikePlus-shaped
 * descriptor targetedStrikeActionAllowed/executeTargetedStrikeFeat read: its
 * `weaponRequirement` (melee / a damage type) and its `onHit` conditions. */
function sequenceStrikeDescriptor(step) {
  const wr = step.weaponRequirement ?? {};
  const onHit = { conditions: step.onHit ?? [] };
  return {
    shape: "strikePlus",
    traits: [],
    requirements: { weapon: wr.damageType ? { melee: true, damageType: wr.damageType } : null },
    params: { melee: wr.melee === true || !!wr.damageType, degrees: { success: onHit, criticalSuccess: onHit } },
  };
}

/** #1118: whether `actor` holds a ready Strike that satisfies a sequence's
 * `weapon` predicate (the `requires` form of a weapon requirement). */
function sequenceWeaponMatches(actor, predicate) {
  const wr = { params: { melee: predicate.melee === true || !!predicate.damageType }, requirements: { weapon: predicate.damageType ? { melee: true, damageType: predicate.damageType } : null } };
  return (actor?.system?.actions ?? []).some((a) => targetedStrikeActionAllowed(a, wr));
}

/** #1118: the legal targets of a `sequence` feat, one entry per opponent the
 * FIRST step can start against (stride: any visible enemy; strike: within
 * reach of an allowed ready Strike; skillCheck/save/applyEffect: visible and,
 * with `rangeFeet`, within it), after the sequence's own gates: every strike
 * step needs an allowed ready Strike, the DC must resolve, a Mythic spend must
 * be affordable and the `requires` must hold for that target. */
function sequenceVocabularyEntries(actor, item, descriptor, opponents, turnState, gridDistanceFt) {
  const { params } = descriptor;
  const dc = params.dc !== undefined ? resolveFeatDC(actor, params.dc) : null;
  if (params.dc !== undefined && dc === null) return [];
  if (params.spend?.mythic && !canSpendMythic(actor, params.spend.mythic)) return [];
  const strikeSteps = params.steps.filter((st) => st.kind === "strike");
  for (const st of strikeSteps) {
    const pseudo = sequenceStrikeDescriptor(st);
    if (!(actor.system?.actions ?? []).some((a) => targetedStrikeActionAllowed(a, pseudo))) return [];
  }
  const first = params.steps[0];
  const entries = [];
  for (const o of opponents ?? []) {
    if (o.hasLineOfSight === false) continue;
    if (first.kind === "strike") {
      if (!targetedStrikeActionFor(actor, sequenceStrikeDescriptor(first), o.distanceSquares, gridDistanceFt)) continue;
    } else if (first.kind !== "stride" && first.rangeFeet !== undefined && !(o.distanceFeet <= first.rangeFeet)) {
      continue;
    }
    if (!sequenceRequirementsHold({ requires: params.requires, lastAction: turnState?.lastAction ?? null, target: o, weaponMatches: (p) => sequenceWeaponMatches(actor, p) })) continue;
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
export function computeTargetedActionVocabularyEntries(actor, opponents, turnState, gridDistanceFt = 5, { assumeAura = false } = {}) {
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
      if (descriptor.shape === "spellshape") continue; // #1120: offered by computeSpellshapeEntries
      if (descriptor.shape === "sequence") {
        entries.push(...sequenceVocabularyEntries(actor, item, descriptor, opponents, turnState, gridDistanceFt));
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
            attack: descriptor.shape === "strikePlus",
            effectSummary: k ? mythicSpendSummary(descriptor, o.name, k) : summarizeTargetedFeat(descriptor, o.name),
            ...(descriptor.requires ? { requires: descriptor.requires } : {}),
          });
        }
      }
    } catch (err) {
      console.warn(`#947: skipping unreadable targeted action ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries.slice(0, TARGETED_ACTION_VOCABULARY_CAP);
}

/** #910: whether a strike action is a melee one -- the same "finite
 * positive range increment means ranged" rule actionReachSquares uses
 * (number on PC weapons, `{increment}` on NPC items). */
export function isMeleeStrikeAction(action) {
  const range = action?.item?.system?.range;
  const increment = typeof range === "number" ? range : range?.increment;
  if (Number.isFinite(increment) && increment > 0) return false;
  return !(action?.item?.system?.traits?.value ?? []).some((t) =>
    String(t).startsWith("range-increment"),
  );
}

function readyMeleeStrikeActions(actor) {
  return (actor?.system?.actions ?? []).filter(
    (a) => strikeUsable(a) && isMeleeStrikeAction(a),
  );
}

/** #910: Lunge's "You are wielding a melee weapon" -- a real weapon item,
 * not an unarmed attack. */
function isMeleeWeaponStrike(action) {
  return action.item?.type === "weapon" && action.item?.system?.category !== "unarmed";
}

/** #910: Twin Feint's "two melee weapons, each in a different hand": two
 * distinct held weapon items each wielded in exactly one hand (so,
 * necessarily, different hands). Returns the two strike actions, or null. */
function twinFeintStrikePair(actor) {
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
function lungeStrikeFor(actor, distanceSquares, gridDistanceFt) {
  const extra = 5 / gridDistanceFt;
  return (
    readyMeleeStrikeActions(actor).find((a) => {
      if (!isMeleeWeaponStrike(a)) return false;
      const reach = actionReachSquares(a, gridDistanceFt);
      return distanceSquares > reach + REACH_EPSILON && distanceSquares <= reach + extra + REACH_EPSILON;
    }) ?? null
  );
}

const COMPOSITE_FEAT_SLUGS = new Set(["sudden-charge", "lunge", "twin-feint"]);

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
      const speedFt = actor.system?.movement?.speeds?.land?.value ?? 0;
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
function featureContextFor(combat, combatant, turnState = null) {
  const allyIds = new Set(combatantAllies(combat, combatant).map((c) => c.id).filter((id) => id !== combatant.id));
  return buildFeatureContext({
    state: readFeatureState(combat),
    combatant,
    lastAction: (turnState ?? getAgentTurnState(combat, combatant.id)).lastAction ?? null,
    allyIds,
  });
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
        commanded: stored.commanded ?? [],
        divineSlotCastThisTurn: stored.divineSlotCastThisTurn ?? false,
        // #1188: state stored before this field existed reads the defaults.
        excludedCandidates: stored.excludedCandidates ?? [],
        pendingConfirm: stored.pendingConfirm ?? null,
        // #1120: state stored before this field existed reads null.
        pendingSpellshape: stored.pendingSpellshape ?? null,
      }
    : initAgentTurnState();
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
  await combat.setFlag(MODULE_ID, "agentTurnState", {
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
    commanded: turnState.commanded ?? [],
    divineSlotCastThisTurn: turnState.divineSlotCastThisTurn ?? false,
    // #1188
    excludedCandidates: turnState.excludedCandidates ?? [],
    pendingConfirm: turnState.pendingConfirm ?? null,
    // #1120
    pendingSpellshape: turnState.pendingSpellshape ?? null,
    counter,
  });
}

/** The closest opposing combatant, or null if none remain. */
function nearestOpponent(combat, combatant) {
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

const MELEE_REACH_SQUARES = 1;

/** Grid-square {gx, gy} for a token's position. Tokens here are always
 * exactly grid-aligned (one square), same "pixel / gridSize, no center
 * offset" convention chebyshevSquares already uses. */
function tokenCell(token, gridSize) {
  return {
    gx: Math.round(token.x / gridSize),
    gy: Math.round(token.y / gridSize),
  };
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
async function snapTokenToGrid(token, gridSize) {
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

/** {gx0, gy0, gx1, gy1} bounding every grid square the scene actually
 * covers, so findPath's search space stays finite even on this generator's
 * deliberately over-provisioned canvas (ITEM-20). Null (unbounded search) if
 * the scene has no usable dimensions yet. */
function sceneBounds(combat, gridSize) {
  const width = combat.scene?.width;
  const height = combat.scene?.height;
  if (!width || !height) return null;
  return {
    gx0: 0,
    gy0: 0,
    gx1: Math.ceil(width / gridSize) - 1,
    gy1: Math.ceil(height / gridSize) - 1,
  };
}

// wallBlocksMovement (shared, pathfinding.mjs, #884): a wall blocks movement
// if its own `move` sense says so, unless it's a door currently standing
// open — this generator's doors transition CLOSED/LOCKED -> OPEN when a
// player opens one (handleDungeonDoorOpened, dungeon-scene.mjs), so a party
// that's already opened a door shouldn't find it treated as a wall.

/** The isBlocked(a, b) predicate for this combat's real scene walls alone
 * (no combatant-occupancy blocking) — the shared wall-lookup both
 * `movementBlockedEdges` (movement, below) and `hasLineOfSight` (#91,
 * ranged/spell target eligibility) build on, so a wall/door blocks both the
 * same way from one single source of wall data. */
function sceneWallBlockedEdges(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const walls = (combat.scene?.walls?.contents ?? [])
    .filter(wallBlocksMovement)
    .map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
  return blockedEdgesFromWalls(walls, gridSize);
}

/** The isBlocked(a, b) predicate pathfinding.mjs's findPath expects, built
 * from this combat's real scene walls, plus — #27 — every hostile
 * combatant's own occupied square: a Stride must never pass through an
 * enemy's space, any more than it can pass through a wall. `excludeCell`,
 * if given, is dropped from the hostile-block list (see
 * `hostileFootprints`'s own docblock for why that's needed). */
function movementBlockedEdges(combat, combatant, excludeCell = null) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const wallBlocked = sceneWallBlockedEdges(combat);
  const hostiles = hostileFootprints(combat, combatant, gridSize, excludeCell);
  // #567: living cover is never subject to the excludeCell exemption.
  const cover = livingCoverFootprints(combat, gridSize);
  return (a, b) =>
    wallBlocked(a, b) || cellOccupied(b, hostiles) || cellOccupied(b, cover);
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

/** Footprints (placement.mjs's {gx,gy,gw,gh} shape) of every hostile
 * combatant relative to `combatant` — #27: a Stride must never pass
 * through an enemy's space. `excludeCell`, if given, drops any hostile
 * whose own footprint sits exactly there — the specific square a Stride
 * is approaching (an opponent's own square) would otherwise become
 * permanently unreachable to findPath, even though walkPath's own
 * landing check (see otherCombatantFootprints below) already guarantees the
 * mover never actually ends up standing there. */
function hostileFootprints(combat, combatant, gridSize, excludeCell = null) {
  const partners = new Set(mountPartnerIds(combatant)); // #1069: never its own mount
  return combatantOpponents(combat, combatant)
    .filter((c) => !partners.has(c.id))
    .map((c) => footprint(c.token, gridSize))
    .filter(
      (f) =>
        !(excludeCell && f.gx === excludeCell.gx && f.gy === excludeCell.gy),
    );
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
function otherCombatantFootprints(combat, combatant, gridSize) {
  // #1069: a mounted rider is never blocked by its own mount (and vice versa);
  // every other creature still blocks. Empty for an unmounted combatant.
  const partners = new Set(mountPartnerIds(combatant));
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

/** Whether the mover's own `moverFootprint.gw × moverFootprint.gh` block,
 * anchored top-left at `cell`, overlaps any footprint in `footprints` — the
 * shared occupancy check `movementBlockedEdges` and `walkPath` both need.
 * `moverFootprint` defaults to a single square (#140: every pre-existing
 * caller that doesn't pass one keeps today's exact 1x1 behavior). */
function cellOccupied(cell, footprints, moverFootprint = { gw: 1, gh: 1 }) {
  return footprints.some((f) =>
    overlaps(
      { gx: cell.gx, gy: cell.gy, gw: moverFootprint.gw, gh: moverFootprint.gh },
      f,
    ),
  );
}

/**
 * A real, wall-aware path from `start` toward `targetCell` (#100) — straight
 * to it for an approach, or toward a point projected directly away from it
 * for a retreat, trying progressively shorter retreat distances if the
 * farthest one isn't reachable (a wall directly behind the retreater
 * shouldn't cancel the retreat outright, just shorten it). `speedSquares`
 * bounds how far a retreat goal is projected; how much of the returned path
 * is actually walked is still the caller's own speed clamp. Returns `null`
 * if no path exists at all. `reposition` (#103, hazard avoidance) shares
 * this exact "project directly away" branch with `retreat` — mechanically
 * identical (move away from a point), just away from a hazard's own
 * position instead of an opponent's, kept as its own `posture` value
 * upstream in `buildMovementCandidates`'s candidate data purely for a
 * distinct summary/intent, not a different movement algorithm.
 */
function posturePath(
  start,
  targetCell,
  posture,
  speedSquares,
  isBlocked,
  bounds,
  moverFootprint = { gw: 1, gh: 1 },
  cellCost = undefined,
) {
  if (posture !== "retreat" && posture !== "reposition")
    return findPath(start, targetCell, isBlocked, bounds, 20000, moverFootprint, cellCost);

  const dx = Math.sign(start.gx - targetCell.gx) || 1;
  const dy = Math.sign(start.gy - targetCell.gy) || 1;
  for (let dist = Math.max(1, speedSquares); dist >= 1; dist -= 1) {
    let gx = start.gx + dx * dist;
    let gy = start.gy + dy * dist;
    if (bounds) {
      gx = Math.min(Math.max(gx, bounds.gx0), bounds.gx1);
      gy = Math.min(Math.max(gy, bounds.gy0), bounds.gy1);
    }
    const path = findPath(
      start,
      { gx, gy },
      isBlocked,
      bounds,
      20000,
      moverFootprint,
      cellCost,
    );
    if (path && path.length > 1) return path;
  }
  return null;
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
    const grid = gridSize ?? combat.scene?.grid?.size ?? 100;
    const mine = footprint(combatant.token, grid);
    const partners = new Set(mountPartnerIds(combatant)); // #1069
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
          disposition: c.token.disposition,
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
        disposition: combatant.token.disposition,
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

/** #551 diagnostic: an agent Strike was about to roll but the target is
 * beyond the action's reach. Warns and whispers the GM once; never throws. */
async function reportStrikeOutOfReach({
  combat,
  combatant,
  target,
  candidate,
  distance,
  reach,
}) {
  try {
    const tok = (c) => ({
      id: c.id,
      name: c.name ?? c.token?.name ?? null,
      x: c.token?.x,
      y: c.token?.y,
      width: c.token?.width,
      height: c.token?.height,
    });
    const payload = {
      attacker: tok(combatant),
      target: tok(target),
      candidateId: candidate.id,
      actionSlug: candidate.actionSlug,
      distance,
      reach,
      round: combat.round ?? null,
      turn: combat.turn ?? null,
    };
    console.warn(
      "pf2e-dungeon-crawl | strike skipped: target out of reach",
      payload,
    );
    const esc = (t) =>
      String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
    await ChatMessage.create({
      content:
        `<p>Diagnostic #551: ${esc(payload.attacker.name ?? payload.attacker.id)} ` +
        `tried ${esc(candidate.actionSlug)} vs ` +
        `${esc(payload.target.name ?? payload.target.id)} but the target is ` +
        `${distance} squares away (reach ${reach}) — strike skipped</p>` +
        `<details><summary>Payload</summary><pre>${esc(
          JSON.stringify(payload, null, 2),
        )}</pre></details>`,
      whisper: gmIds,
    });
  } catch (err) {
    console.debug("pf2e-dungeon-crawl | reportStrikeOutOfReach failed", err);
  }
}

/** #554 diagnostic: the pre-move variant of reportMoveOverlap, called right
 * after a mover function's own snapTokenToGrid and before any early return
 * can fire -- catches an overlap that already existed or that the snap
 * itself produced (`preSnap` is the token's raw {x, y} captured before the
 * snap). Returns whether it reported, so the post-walk check can skip a
 * duplicate whisper for the same call. Never throws, never moves anything. */
async function reportPreMoveOverlap(fn, combat, combatant, preSnap, gridSize, target) {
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

/** Raw {x, y} of `token` for the #554 pre-snap capture; never throws. */
function rawPosition(token) {
  return { x: token?.x, y: token?.y };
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
function walkPath(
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

/** #973: total movement cost of `path` (every cell after the first); one
 * unit per step when there is no cost function. */
function pathCost(path, cellCost) {
  if (!cellCost) return path.length - 1;
  let total = 0;
  for (let i = 1; i < path.length; i += 1) total += stepCostOf(cellCost, path[i]);
  return total;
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
function fallbackLanding(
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

/** Off-Guard conditions this module applied for Balance, per actor. */
const balanceOffGuard = new WeakSet();

/**
 * #973: walks `steps` for an AI mover, resolving a Balance check (PF2e's
 * Acrobatics action) as each uneven-ground square is entered. A flyer, and a
 * scene with no terrain, walk exactly as before (`walkTokenThroughSteps`).
 * Returns `{ stopped }`: true when a failed Balance ended the move.
 */
async function walkStepsOnTerrain(combat, mover, steps, gridSize) {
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
        const roll = await withDialogsSuppressed(() => actor.skills?.acrobatics?.roll({ dc: { value: dc }, createMessage: true }));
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

/** #931: tells the table a reaction disrupted `mover`'s move action. */
async function postMoveDisruptedNote(mover, disruptor) {
  if (!disruptor) return;
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  await ChatMessage.create({
    content: game.i18n.format("PF2EDC.Dungeon.Combat.ReactionDisruptedMove", {
      name: esc(disruptor.reactor.name),
      reaction: esc(disruptor.def.label),
      target: esc(mover.name),
    }),
  });
}

/**
 * Moves `combatant`'s token toward `target`'s token along a real,
 * wall-aware path (#100), up to its own speed, stopping once adjacent
 * (MELEE_REACH_SQUARES). A no-op (beyond `snapTokenToGrid`'s own possible
 * correction, #86) if already adjacent, if the combatant has no speed to
 * move with, or if no path to the target exists at all.
 */
export async function stepToward(combat, combatant, target, distanceSquares, { maxFeet = null } = {}) {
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
  if (distanceSquares <= MELEE_REACH_SQUARES) return "already-there";
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  // Confirmed live: an NPC's land speed lives at system.movement.speeds.land,
  // not system.attributes.speed (which doesn't exist) — the wrong path
  // silently gave 0 in an earlier version of this function, so nothing ever
  // moved.
  const speedFt = combatant.actor?.system?.movement?.speeds?.land?.value ?? 0;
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
  // #1344: a Stride that ends adjacent also offers the end-of-turn trigger
  // (deduplicated against the turn end that follows).
  await resolveProximityTurnReactions(combat, combatant, { trigger: "proximityEndTurn" });
  // #1422: Overwhelming Light for a mover that entered magical darkness.
  await resolveDarknessAfterWalk(combat, combatant, start, waypoint.steps, gridSize);
  return walk.disrupted ? "disrupted" : "moved";
}

/**
 * Moves `target`'s token directly away from `attacker`'s token along a
 * real, wall-aware path, up to `distanceSquares` -- #51's push/
 * improved-push rider resolution (a real Shove attempt's forced
 * movement). Reuses `posturePath`'s own "retreat" branch as-is: it already
 * projects a point directly away from a reference cell and shortens the
 * distance progressively if the farthest one isn't reachable, so calling
 * it with `attacker`'s cell as that reference point and `target` as the
 * mover gets the exact same "shorten instead of cancel" behavior a wall
 * right behind the target should have, with no new projection logic of
 * its own. `stopWithinSquares: 0` in the `walkPath` call, same as
 * `posturePath`'s own retreat callers use, since a push has no "stop
 * short of melee range" concept to honor. A no-op beyond `snapTokenToGrid`'s
 * own possible correction (#86) if `target` has nowhere to go -- fully
 * boxed in by walls or other combatants -- rather than throwing.
 */
export async function pushTokenAway(combat, attacker, target, distanceSquares) {
  const gridSize = combat.scene?.grid?.size ?? 100;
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
  const moverFootprint = footprint(target.token, gridSize);
  const start = tokenCell(target.token, gridSize);
  const awayFrom = tokenCell(attacker.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const isBlocked = movementBlockedEdges(combat, target);
  const path = posturePath(
    start,
    awayFrom,
    "retreat",
    distanceSquares,
    isBlocked,
    bounds,
    moverFootprint,
  );
  if (!path) return;

  const occupants = otherCombatantFootprints(combat, target, gridSize);
  const waypoint = walkPath(
    path,
    awayFrom,
    distanceSquares,
    0,
    occupants,
    moverFootprint,
  );
  if (!waypoint) return;
  await walkTokenThroughSteps(target.token, waypoint.steps, gridSize);
  if (!preReported)
  await reportMoveOverlap({
    combat,
    combatant: target,
    kind: "pushTokenAway",
    posture: "retreat",
    targetCombatant: attacker,
    startCell: start,
    goalCell: awayFrom,
    path,
    steps: waypoint.steps,
    occupantsSnapshot: occupants,
    speedSquares: distanceSquares,
    stopWithin: 0,
    gridSize,
  });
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
  if (!path) return { movedSquares: 0 };
  const occupants = otherCombatantFootprints(combat, target, gridSize);
  const waypoint = walkPath(path, toward, distanceSquares, 1, occupants, moverFootprint);
  if (!waypoint) return { movedSquares: 0 };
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
  return { movedSquares: waypoint.steps.length };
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
  await walkTokenThroughSteps(target.token, waypoint.steps, gridSize);
  return { movedSquares: waypoint.steps.length };
}

/** #987: a `forcedMove` save outcome (push or pull N feet from the acting
 * creature). Reports the distance actually moved; a blocked move is
 * reported, not an error. */
export async function executeForcedMoveOutcome(combat, combatant, target, effect) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(effect.feet / gridFeet);
  const before = tokenCell(target.token, gridSize);
  if (effect.op === "pull") await pullTokenToward(combat, combatant, target, squares);
  else await pushTokenAway(combat, combatant, target, squares);
  const after = tokenCell(target.token, gridSize);
  const movedFeet = Math.max(Math.abs(after.gx - before.gx), Math.abs(after.gy - before.gy)) * gridFeet;
  const verb = effect.op === "pull" ? "pulled" : "pushed";
  return movedFeet === 0 ? `${verb} 0 of ${effect.feet} ft (blocked)` : `${verb} ${movedFeet} of ${effect.feet} ft`;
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
    await target.actor.increaseCondition("dying");
    // #1065: a party character that reaches its dying limit leaves a corpse.
    if (isPcDead(target.actor)) await writePcCorpseRecords(target.actor);
  } else if (!target.isDefeated) {
    await target.toggleDefeated();
    // #982: a defeated NPC leaves a corpse record on its token.
    await writeCorpseRecord(target);
    // #1062: a defeated jah-tohl drops the brain it was holding.
    await clearHeldBrain(target.actor);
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
    if (typeof combat?.setFlag === "function") await clearGrabsInvolving(combat, target.id);
    // #1019: reactions to the death (Soul Feast, Reawaken!, Material Leap).
    if (combat) await runOtherDeathReactions(combat, target, "died");
  }
}

// --- #959: death-triggered NPC reactions (reducedToZero) -----------------

/** `${combatId}:${combatantId}` -> Set of rounds a death reaction already
 * ran for that combatant (mirrors the `deathReactionHandled` combat flag;
 * the in-memory copy is what makes two concurrent paths -- the damage seam
 * and the `updateActor` fallback -- agree synchronously). */
const deathReactionsHandled = new Map();
/** `${combatId}:${combatantId}` -> promise of a death reaction in flight, so
 * a second defeat path waits instead of defeating the creature mid-reaction. */
const deathReactionsInFlight = new Map();

function deathHandledRounds(combat, combatantId) {
  const key = `${combat.id}:${combatantId}`;
  let rounds = deathReactionsHandled.get(key);
  if (!rounds) {
    rounds = new Set(combat.getFlag?.(MODULE_ID, "deathReactionHandled")?.[combatantId] ?? []);
    deathReactionsHandled.set(key, rounds);
  }
  return rounds;
}

async function persistDeathHandled(combat, combatantId) {
  const stored = combat.getFlag?.(MODULE_ID, "deathReactionHandled") ?? {};
  await combat.setFlag(MODULE_ID, "deathReactionHandled", {
    ...stored,
    [combatantId]: [...deathHandledRounds(combat, combatantId)],
  });
}

/** #959: the legal Strike a Strike-before-dying reaction makes -- a ready
 * melee Strike (restricted to the named limb) against an opponent in reach
 * and line of sight. Death Slam picks a seeded-random creature within reach
 * (reproducible per combat/round/reactor); the others the weakest. Returns
 * `{ target, actionSlug }` or null. */
function pickDyingStrike(combat, reactor, item) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const limb = dyingStrikeLimb(item.name);
  if (limb === undefined) return null;
  const choices = [];
  for (const opponent of combatantOpponents(combat, reactor)) {
    if (isDownedCharacter(opponent) || !opponent.token) continue;
    if (!hasLineOfSight(combat, reactor.token, opponent.token)) continue;
    const matched = strikeReactionAt(reactor, limb, opponent.token, gridSize, gridDistanceFt);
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

/** #959: the `reducedToZero` options for `reactor` -- the shared gates
 * (agent-controlled NPC, reaction unused this round) plus each kind's own
 * eligibility (Ferocity: Wounded below 3 and a parseable rider; Strike
 * before dying: a legal Strike; Self-Destruct: a parseable item). A creature
 * that already took a one-shot death reaction in an earlier round never
 * gets another (a corpse hit again). `allowDefeated` lets the system-defeat
 * fallback look at a creature the system already marked defeated. */
function collectDeathReactionOptions(combat, reactor, { allowDefeated = false } = {}) {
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
      if ((reactor.actor.getCondition?.("wounded")?.value ?? 0) >= 3) continue;
      options.push({ reactor, def, ctx: { item } });
    } else if (def.kind === "dyingStrike") {
      if (everHandled) continue;
      const choice = pickDyingStrike(combat, reactor, item);
      if (choice) options.push({ reactor, def, ctx: { item, ...choice } });
    } else if (def.kind === "delayedBlast") {
      if (everHandled) continue;
      const params = parseDelayedBlast(item);
      if (params) options.push({ reactor, def, ctx: { item, params } });
    }
  }
  return options;
}

/** #959: Ferocity -- the creature stays at 1 HP and its Wounded value
 * increases by 1 (it is only offered below Wounded 3); Mortic Ferocity's
 * rider condition lasts until the end of its next turn. */
async function executeFerocity(combat, reactor, item) {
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

/** #959: the reaction Strike a dying creature makes (Final Spite, Death
 * Frenzy, Death Slam), before it is defeated. */
async function executeDyingStrike(combat, reactor, ctx) {
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, ctx.target, ctx.actionSlug, 0);
  return { performed: true, outcome, target: ctx.target };
}

/** The (round, turn) at which the reactor's next turn begins. */
function nextTurnStartOf(combat, combatantId) {
  const turns = Array.from(combat.turns ?? combat.combatants ?? []);
  const index = turns.findIndex((c) => c.id === combatantId);
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (index < 0) return { round: round + 1, turn: 0 };
  return index > turn ? { round, turn: index } : { round: round + 1, turn: index };
}

/** #959: Self-Destruct's first half -- records the pending blast (the
 * creature is defeated as normal; the explosion fires at the start of what
 * would have been its next turn unless an adjacent creature cancels it). */
async function executeSelfDestructSetup(combat, reactor, ctx) {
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

async function executeDeathReaction(combat, chosen, decision) {
  const { reactor, def, ctx } = chosen;
  await markReactionUsed(combat, reactor.id, combat.round);
  let result = {};
  if (def.kind === "cancelDefeat") result = await executeFerocity(combat, reactor, ctx.item);
  else if (def.kind === "dyingStrike") {
    await postReactionChat(reactor, ctx.target, def, reactionDecisionNote(decision));
    result = await executeDyingStrike(combat, reactor, ctx);
  } else if (def.kind === "delayedBlast") result = await executeSelfDestructSetup(combat, reactor, ctx);
  return result;
}

// --- #1019: reactions to ANOTHER creature dropping or dying ---------------

/** `${combatId}:${subjectId}:${round}:${trigger}` already resolved, so the
 * damage seam and any second defeat path never run the same event twice. */
const otherDeathHandled = new Set();

/** Whether `a` and `b` are on the same side (forces when the combat has
 * them, token disposition otherwise) -- combatantAllies' own rule, minus its
 * defeated filter (a dead subject is still the reactor's ally). */
function sameSideAs(combat, a, b) {
  if (readForces(combat)) return forceIdOf(a) === forceIdOf(b);
  return a.token?.disposition === b.token?.disposition;
}

/** The reactor's own Heal spell with a slot/use left, plus the 2-action
 * tier's bonus ("increase the hit points restored by 8"), or null. */
function findPreparedHeal(actor) {
  for (const entry of actor?.spellcasting?.contents ?? []) {
    for (const spell of entry.spells?.contents ?? []) {
      if (spell.slug !== "heal" || !hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) continue;
      const tiers = parseActionGlyphTiers(spell.system?.description?.value ?? "");
      return { spellId: spell.id, entryId: entry.id, bonus: tiers[2]?.bonus ?? 0 };
    }
  }
  return null;
}

/**
 * #1019: the options for `trigger` ("reducedToZero" | "died") about
 * `subject`, from every OTHER agent-controlled, standing combatant -- these
 * reactions answer allies, any creature, or a sensed one, not just the
 * subject's opponents. Each registry row's `subject` filter is evaluated
 * against measured facts, then its kind's own eligibility is checked.
 */
export function collectOtherDeathReactionOptions(combat, subject, trigger) {
  const options = [];
  if (!subject?.token) return options;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const subjectAlive = isLivingActor(subject.actor);
  for (const reactor of combat.combatants) {
    try {
      if (reactor.isDefeated || !reactor.token || !reactor.actor) continue;
      if (!reactor.getFlag?.(MODULE_ID, "agentControlled")) continue;
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
      // #1156: a `self` row answers only its own creature's event; every
      // other row never answers the subject itself (as before).
      const isSelf = reactor.id === subject.id;
      const found = reactionItemsFor(reactor.actor).filter(
        ({ def }) => def.subject && def.triggers.includes(trigger) && (def.subject.relation === "self") === isSelf,
      );
      if (!found.length) continue;
      const distanceFt = pf2eDistanceFeet(reactor.token, subject.token, gridSize, gridDistanceFt);
      const lifesense = lifesenseRangeFeet(reactor.actor);
      const sameSide = sameSideAs(combat, reactor, subject);
      const facts = {
        isSelf,
        sameSide,
        subjectAlive,
        squares: chebyshevSquares(reactor.token, subject.token, gridSize),
        distanceFt,
        canSee: hasLineOfSight(combat, reactor.token, subject.token),
        canSense: lifesense != null && subjectAlive && distanceFt <= lifesense,
      };
      for (const { def, item } of found) {
        if (!subjectMatches(def.subject, facts)) continue;
        const ctx = { item, subject };
        if (def.kind === "healOnDeath") {
          if (!parseHealingFormula(item)) continue;
        } else if (def.kind === "saveAlly") {
          const heal = findPreparedHeal(reactor.actor);
          if (!heal || subject.actor?.system?.traits?.value?.includes("undead")) continue;
          const speedFt = reactor.actor.system?.movement?.speeds?.land?.value ?? 0;
          if (distanceFt > speedFt + 30) continue;
          ctx.heal = heal;
        } else if (def.kind === "preserveDowned") {
          if (subject.actor?.getFlag?.(MODULE_ID, "preservePrey")?.round === combat.round) continue;
        } else if (def.kind === "resurrect") {
          if (!reawakenEligible({ subject, sameSide })) continue;
        } else if (def.kind === "planarLeap") {
          if (!sceneIsShadowPlane(combat.scene)) continue;
        } else if (def.kind === "scuttleAway") {
          // #1156: a creature at 0 HP cannot move.
          if ((subject.actor?.system?.attributes?.hp?.value ?? 0) <= 0) continue;
        } else continue;
        options.push({ reactor, def, ctx });
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #1019: skipping ${reactor?.name} as an other-death reactor:`, err?.message ?? err);
    }
  }
  return options;
}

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
  await markReactionUsed(combat, reactor.id, combat.round);
  const deps = {
    applyNpcSelfHeal,
    strideTowards: (c, r, s) => strideByPosture(c, r, "approach", s),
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

/** Terrain kinds that make a Scuttle Away destination a hazard to avoid. */
const SCUTTLE_HAZARD_KINDS = new Set(["uneven", "lava", "chasm", "water"]);

/**
 * The deterministic Scuttle Away destination for `combatant`: every Step
 * (5 ft, ordinary ground) and Stride (up to its land Speed) cell the same
 * wall-, occupancy- and terrain-aware pathing a Stride uses can reach, scored
 * by ostovite-chariot's scoreScuttleCell, best Stride only past STRIDE_MARGIN.
 * Returns `{ cell, mode, steps, score }` or null when no cell is legal.
 */
function planScuttleMove(combat, combatant) {
  const token = combatant.token;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const start = tokenCell(token, gridSize);
  const fp = footprint(token, gridSize);
  const speedFeet = combatant.actor?.system?.movement?.speeds?.land?.value ?? 0;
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

/** Walks the Scuttle Away route with no move-triggered reactions (the move is
 * the reaction's own effect). */
async function walkScuttleMove(combat, reactor, plan) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  await walkNpcMoveSteps(combat, reactor, tokenCell(reactor.token, gridSize), plan.steps, gridSize, { suppressReactions: true });
}

async function announceScuttle(reactor, outcome) {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  const key = outcome === "moved" ? "PF2EDC.Ostovite.Scuttles" : "PF2EDC.Ostovite.ScuttleBlocked";
  await ChatMessage.create({ content: `<p>${game.i18n.format(key, { name: esc(reactor.name) })}</p>` });
}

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
    const options = collectOtherDeathReactionOptions(combat, subject, trigger);
    if (!options.length) return [];
    otherDeathHandled.add(key);
    return await resolveReactions(combat, { trigger, subject, options }, (chosen, decision) =>
      executeOtherDeathReaction(combat, chosen, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1019: other-creature ${trigger} reactions failed:`, err?.message ?? err);
    return [];
  }
}

// --- #960: save- and condition-triggered reactions -------------------------

const SAVE_SLUGS = ["fortitude", "reflex", "will"];
const SAVE_OUTCOME_LABELS = {
  criticalSuccess: "a critical success",
  success: "a success",
  failure: "a failure",
  criticalFailure: "a critical failure",
};

/** Saves/conditions the module is driving itself right now (it rolled, or is
 * applying, them): the system-owned handlers below ignore these, since the
 * module-owned path already offered the reactions. */
let moduleSaveRollDepth = 0;
let moduleConditionDepth = 0;
/** #963: whether the module itself is applying a condition right now (the
 * interception layer must not negate a module-owned application). */
export const isModuleApplyingCondition = () => moduleConditionDepth > 0;
/** #1035: whether the module is rolling a save itself right now (the
 * `Check.roll` reroll interception must leave those to applySaveReactions). */
export const isModuleRollingSave = () => moduleSaveRollDepth > 0;
/** Save messages / condition items the system-owned handlers already ran. */
const handledSaveMessages = new Set();

/** A just-made save roll as `{ total, natural, outcome }` (the roll the
 * statistic returned, falling back to the newest chat message). */
function summarizeSaveRoll(roll) {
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

/** #960: a function that rolls `saver`'s save again (Cat's Luck, Shift Fate,
 * Distracting Frolic) -- a real, visible chat message, never a silent swap.
 * `rollArgs` carries the original roll's origin / options when it had any.
 * Returns `{ total, natural, outcome }` or null when it cannot be rolled. */
function saveRerollFor(saver, saveSlug, dc, rollArgs = {}) {
  return async () => {
    const statistic = saver?.actor?.saves?.[saveSlug];
    if (!statistic) return null;
    moduleSaveRollDepth++;
    try {
      const roll = await statistic.roll({ dc: { value: dc }, createMessage: true, skipDialog: true, ...rollArgs });
      const summary = summarizeSaveRoll(roll);
      return summary.outcome ? summary : null;
    } catch (err) {
      console.error(`${MODULE_ID} | #960: re-rolling ${saver?.name}'s ${saveSlug} save failed:`, err?.message ?? err);
      return null;
    } finally {
      moduleSaveRollDepth--;
    }
  };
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
          distanceFt ??= pf2eDistanceFeet(reactor.token, saver.token, gridSize, gridDistanceFt);
          if (def.withinFeet != null && distanceFt > def.withinFeet) continue;
          sees ??= hasLineOfSight(combat, reactor.token, saver.token);
          if (!sees) continue;
        }
        if (def.kind === "saveBonus") {
          // #1031: the reactor's own magical save only (Leshy Superstition).
          if (!isSelf || !isMagicalSave(event)) continue;
        } else if (!saveReactionApplies(def.id, event, item)) continue;
        const frequency = item.system?.frequency;
        if (frequency && !(frequency.value > 0)) continue;
        if (def.id === "golden-luck" && !isAbilityRecharged(combat, reactor.id, actionItemSlug(item))) continue;
        options.push({ reactor, def, ctx: { item, event, saverIsAllyOfReactor: sameSide, subject: saver } });
      }
    } catch (err) {
      console.warn(`${MODULE_ID} | #960: skipping ${reactor?.name} as a save reactor:`, err?.message ?? err);
    }
  }
  return options;
}

/** Spends a reaction's own economy beyond the round slot: a frequency use
 * (Cat's Luck, Slough Skin: once per day) and Golden Luck's 1d4-round
 * recharge. */
async function spendSaveReactionEconomy(combat, reactor, def, item) {
  const uses = item?.system?.frequency?.value;
  if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  if (def.id === "golden-luck") {
    const formula = /\[\[\/gmr (\d+d\d+) #Recharge/.exec(item?.system?.description?.value ?? "")?.[1] ?? "1d4";
    await setAbilityRecharge(combat, reactor.id, actionItemSlug(item), formula);
  }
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
 * #960: executes one chosen `saveRolled` reaction. `state.event` is the save
 * as it currently stands (an earlier reactor may already have changed it);
 * a stale option is skipped without spending anything. On success it marks
 * the reaction used, spends its frequency/recharge, posts the public line
 * (and, for a save the system owns, a GM note that the card still shows the
 * original), and updates `state.event` so the next reactor sees the result.
 * Returns `{ adjustedOutcome, newRoll }` or `{}` when nothing happened.
 */
async function executeSaveReaction(combat, chosen, decision, state, reroll) {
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
    result = await runSaveReaction(def.id, event, { reroll, item: ctx.item, actor: reactor.actor }); // #1021: item/actor for Capture Spell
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
      (await interceptSpellCasting(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, caster, [target], options.spell, dc, {
        requiresSave: true,
        autoRedirect: false,
        tradition: options.tradition,
      }));
    if (intercepted.cancelledCasting || intercepted.cancelledFor.has(target.id)) return "criticalSuccess";
  }
  let roll;
  moduleSaveRollDepth++;
  try {
    // #1452: a Reflex save against an area effect carries `area-effect` (what
    // Effect: Cover's reflex modifier is predicated on) and gets standard /
    // greater cover from the area's origin. No `area` -> exactly the old roll.
    const areaSave = options.area && saveSlug === "reflex";
    const rollArgs = areaSave
      ? { dc: { value: dc }, createMessage: true, extraRollOptions: ["area-effect"] }
      : { dc: { value: dc }, createMessage: true };
    roll = areaSave
      ? await withSaveCover(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, options.area, target, () => saveStat.roll(rollArgs))
      : await saveStat.roll(rollArgs);
  } finally {
    moduleSaveRollDepth--;
  }
  const outcome = game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
  if (!outcome) return outcome;
  const summary = summarizeSaveRoll(roll);
  const traits = options.traits ?? options.spell?.system?.traits?.value ?? [];
  return applySaveReactions(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc,
    saveSlug,
    traits,
    owned: true,
    spell: options.spell ? { name: options.spell.name, rank: castRank(options.spell), casterName: caster?.name } : null,
  });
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
      await applyBasicSaveDamage(roll, outcome, caster);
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
    await applyBasicSaveDamage(damageRoll, outcome, combatant);
  }
}

/** #960: a save-reaction GM-confirm card for a save the system rolled (a
 * player's spell against an agent-controlled creature) at a table with a
 * human GM. Uses #931's pending-reaction record and the same Use/No buttons;
 * `answerSaveReaction` finishes it. */
async function postSaveReactionConfirmCard(combat, chosen, saver, decision, event, messageId) {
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

/** Records on the save's chat message that a reaction changed its outcome
 * (the system's own card is left as rolled). */
async function recordAdjustedSaveMessage(message, adjusted, original) {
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
    if (!isActiveGmClient() || moduleSaveRollDepth > 0) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "saving-throw" || !context.outcome) return;
    if (message.id && handledSaveMessages.has(message.id)) return;
    // #1035: a reroll reaction already shaped this card before it existed.
    if (message.flags?.[MODULE_ID]?.saveRerollReaction) return;
    const found = findCombatantByTokenId(message.speaker?.token);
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
  moduleConditionDepth++;
  try {
    return await applyNpcAbilityCondition(target.actor, condition);
  } finally {
    moduleConditionDepth--;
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
    if (!isActiveGmClient() || moduleConditionDepth > 0) return;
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

async function postConditionConfirmCard(combat, chosen, reactor, decision, item) {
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

/** #960: the GM's answer to a Slough Skin confirm card. */
async function answerConditionReaction(combat, pending, reactor, def, use) {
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
      await combatant.actor.increaseCondition("dying");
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
  if (deathHandledRounds(combat, combatant.id).has(combat.round)) return;
  if (!collectDeathReactionOptions(combat, combatant, { allowDefeated: true }).length) return;
  await combatant.toggleDefeated();
  await applyDefeatIfReducedToZero(combatant);
}

function pendingBlastsOf(combat) {
  return combat?.getFlag?.(MODULE_ID, "pendingBlasts") ?? [];
}

/** #959: a pending Self-Destruct must detonate or be cancelled before the
 * combat can resolve, even once every hostile is defeated. */
export function hasPendingBlasts(combat) {
  return pendingBlastsOf(combat).length > 0;
}

async function removePendingBlast(combat, blastId) {
  await combat.setFlag(
    MODULE_ID,
    "pendingBlasts",
    pendingBlastsOf(combat).filter((b) => b.id !== blastId),
  );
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
        await applyBasicSaveDamage(roll, outcome, target);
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
    if (!auraHardnessReduction(combat, bearer, creature, aura.radiusFeet)) continue;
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
      await applyBasicSaveDamage(roll, outcome, creature);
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

/** Grid cells currently occupied by an undestroyed cover item (#96) on this
 * combat's scene — a hazard actor cover-items.mjs's spawnCoverItems flagged
 * `flags["pf2e-dungeon-crawl"].coverItem` at spawn time, filtered to ones that still have HP
 * (a destroyed cover item no longer blocks a line of fire, whatever state
 * its token/actor happen to still be in on the scene). */
function activeCoverCells(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  return livingCoverTokens(combat).map((t) => tokenCell(t, gridSize));
}

/** Single source of truth for "living cover" (#96, #567): scene tokens
 * flagged `coverItem` whose actor still has HP. Corpses, destroyed cover
 * and any other non-combatant token are never included. */
function livingCoverTokens(combat) {
  return (combat.scene?.tokens ?? []).filter(
    (t) =>
      t.getFlag(MODULE_ID, "coverItem") &&
      (t.actor?.system?.attributes?.hp?.value ?? 0) > 0,
  );
}

/** Footprints of every living cover item (#567) -- impassable and
 * unlandable for AI combat movement. */
function livingCoverFootprints(combat, gridSize) {
  return livingCoverTokens(combat).map((t) => footprint(t, gridSize));
}

/** The PF2e system's own "Effect: Cover" item (#1441): pack
 * pf2e.other-effects, id I9lfZUiCwMiGogVi (also the Take Cover action's
 * selfEffect). Its rules[0] is a ChoiceSet `{flag: "cover"}` whose choices are
 * `{bonus, level}` objects; a rule source already carrying `selection` equal
 * to one of them skips the prompt, and the system writes
 * `flags.pf2e.rulesSelections.cover = {bonus, level}` on the created item. */
export const COVER_EFFECT_UUID = "Compendium.pf2e.other-effects.Item.I9lfZUiCwMiGogVi";
const COVER_EFFECT_SLUG = "effect-cover";

let coverFallbackLogged = false;

/** The cover level of an "Effect: Cover" already on `actor` (e.g. from Take
 * Cover), or null. "greater-prone" is ignored: the system's own predicate
 * limits it to ranged attacks against a prone target, which the calculator
 * does not model. */
function existingCoverLevel(actor) {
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

/** Plain-value input for `coverBetween` (#1441) built from the live combat:
 * every creature token on the scene (allies included) except the attacker,
 * the target, cover items, hazards, corpses and defeated combatants. */
export function coverInputFor(combat, attacker, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const sizeOf = (token) => actorSizeOf(token?.actor);
  const cellOf = (token) => ({ ...tokenCell(token, gridSize), id: token.id, size: sizeOf(token) });
  const defeated = new Set(
    Array.from(combat.combatants ?? [])
      .filter((c) => c.isDefeated)
      .map((c) => c.token?.id ?? c.tokenId),
  );
  const creatures = [];
  for (const t of combat.scene?.tokens ?? []) {
    if (t.id === attacker.token.id || t.id === target.token.id) continue;
    if (t.getFlag?.(MODULE_ID, "coverItem") || readCorpseRecord(t)) continue;
    if (defeated.has(t.id)) continue;
    const type = t.actor?.type;
    if (type !== "character" && type !== "npc" && type !== "familiar") continue;
    creatures.push(cellOf(t));
  }
  return {
    attacker: cellOf(attacker.token),
    target: cellOf(target.token),
    creatures,
    coverCells: activeCoverCells(combat),
    targetEffectLevel: existingCoverLevel(target.actor),
    lineBlocked: !hasLineOfSight(combat, attacker.token, target.token),
  };
}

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

const AREA_ORIGIN_TOKEN_ID = "__area-origin__";
const AREA_SHAPES = new Set(["burst", "cone", "line", "emanation"]);
const isCell = (c) => !!c && Number.isFinite(c.gx) && Number.isFinite(c.gy);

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

/**
 * #1452: the `{ origin, shape }` an area-effect call site passes as
 * `options.area` / `descriptor.area`, or undefined (no bonus) when the shape
 * is unknown or its origin cell cannot be found. `ctx` is the candidate's
 * `{ centerType, centerId }`: a burst is centered on the combatant `centerId`.
 */
function saveAreaFor(combat, caster, shape, ctx) {
  try {
    const gridSize = combat?.scene?.grid?.size ?? 100;
    const casterCell = caster?.token ? tokenCell(caster.token, gridSize) : null;
    let burstCenter = null;
    if (shape === "burst" && ctx?.centerId) {
      const center = Array.from(combat?.combatants ?? []).find((c) => c.id === ctx.centerId);
      if (center?.token) burstCenter = tokenCell(center.token, gridSize);
    }
    const origin = areaOriginFor(shape, { burstCenter, casterCell });
    return origin ? { origin, shape } : undefined;
  } catch {
    return undefined;
  }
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

/** #1452: the " (+N cover vs <hostile>)" clause appended to a Stealth chat
 * line; "" for no notes. */
function stealthCoverClause(notes) {
  return notes
    .map(({ bonus, hostile }) =>
      globalThis.game?.i18n?.format?.("PF2EDC.Dungeon.Combat.StealthCoverNote", { bonus, hostile }) ??
      ` (+${bonus} cover vs ${hostile})`,
    )
    .join("");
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
 * The plain-value context playStrikeSound (dungeon-sound.mjs) needs to pick
 * a hit sound, pulled off a live strike/target — kept as a thin extraction
 * step so the actual bucketing logic stays pure and testable there.
 *
 * `weaponGroup` comes from `item.system.group`, which only a real Weapon
 * item carries (a party member's own gear) — a monster's synthetic
 * "melee"/"ranged" strike item has no group at all, so `weaponGroup` only
 * ever matters for the ranged bow/crossbow split, where it's a player
 * weapon either way.
 *
 * `damageType` needed two different paths, confirmed live against both a
 * real weapon and a monster's natural attack — a real Weapon item (a
 * Longsword) carries it as the *singular* `system.damage.damageType`, but a
 * monster's synthetic strike item has no `system.damage` at all and carries
 * it instead in `system.damageRolls`, a map of one-or-more named damage
 * instances. Checking only the first (monster) path silently left every
 * player weapon attack with no damage type at all, always falling through
 * to the bludgeoning default regardless of the weapon actually swung.
 *
 * `blocked` is a heuristic, not a confirmed Shield Block reaction: PF2e
 * exposes no "was Shield Block used on this hit" flag to check directly, so
 * this reads whether the target's shield was raised at the moment the hit
 * landed instead — true whenever Shield Block was available to use, whether
 * or not the player actually triggered it.
 */
function strikeSoundContext(strike, target) {
  const damageRolls = Object.values(strike.item?.system?.damageRolls ?? {});
  return {
    isRanged: !!strike.item?.isRanged,
    weaponGroup: strike.item?.system?.group ?? null,
    damageType:
      strike.item?.system?.damage?.damageType ??
      damageRolls[0]?.damageType ??
      null,
    blocked: target.actor?.system?.attributes?.shield?.raised === true,
  };
}

/**
 * Draws a hit-deck critical card and returns its damage multiplier (#61 --
 * 1/2/3, default 1) -- the one "draw + extract damageMultiplier" step
 * shared by both #61 (Strikes, via `drawCriticalCardForStrike` below) and
 * #75 (spell-attack crits, `castAttackSpellAndApplyRoll`). Deliberately
 * does NOT decide how a caller applies the multiplier: `strike.critical()`
 * already pre-doubles on a critical hit, so a Strike only needs an
 * ADDITIONAL scaling on top of that (`.alter(1.5, 0)` for a card's
 * "Triple damage."). The scaled roll is the value alter() RETURNS (#1289).
 * `spell.rollDamage()` never pre-doubles, so a spell
 * needs the FULL multiplier applied instead (`.alter(3, 0)`). That math
 * genuinely differs per caller and stays at each call site -- unifying it
 * here would be the wrong kind of "sharing" (deduping code that isn't
 * actually the same operation).
 */
async function drawHitCardMultiplier(
  category,
  { combatant, target, damageType },
) {
  const draw = await drawAndApplyCriticalCard("hit", category, {
    combatant,
    target,
    damageType,
  });
  return draw?.damageMultiplier ?? 1;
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
async function drawCriticalCardForStrike(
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

/**
 * Rolls `combatant`'s first ready strike against `target` and, on a hit,
 * rolls and applies damage — confirmed live (see ITEM-8 in docs/backlog.md):
 * a strike's own roll()/damage() never forwards a skipDialog option, so the
 * *user's* own showCheckDialogs/showDamageDialogs flags are toggled off for
 * the duration and always restored in the finally, even on error. `{document:
 * target.token}` as the roll target works with no dependency on which scene
 * is currently rendered on this client's canvas.
 */
export async function rollAndApplyStrike(combat, combatant, target) {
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

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });

  try {
    return await withCoverBonus(combat, combatant, target, async () => {
      const targetRef = { document: target.token };
      await strike.variants[0].roll({ target: targetRef, createMessage: true });
      // #976: capture the attack message itself right here -- the rider
      // resolution below can post further chat messages before the card
      // draw, so a later `.at(-1)` would no longer be the attack roll.
      const attackMessage = game.messages.contents.at(-1);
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
      const outcome = await applyOtherTriggeredReactions(combat, combatant, target, attackMessage, acOutcome);
      const natural = naturalD20(attackMessage?.rolls?.[0]);
      const soundContext = strikeSoundContext(strike, target);
      playStrikeSound(outcome, soundContext);
      await postStrikeRiderReminder(combatant, strike, outcome);
      await resolveGrabRider(combatant, target, strike, outcome, combat);
      await resolveKnockdownRider(combatant, target, strike, outcome);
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
          const protection = await resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(finalRoll.total) || 0 }); // #962/#1386/#1030 (AI attacker, awaitable)
          await applyDamageWithProtection(target.actor, {
            damage: finalRoll,
            token: target.token,
            outcome,
            ...(shieldBlock ? { shieldBlockRequest: true } : {}),
          }, protection);
          await applyDefeatIfReducedToZero(target);
          // Critical specialization's own Note (#36) only ever lands on the
          // DAMAGE message strike.damage() just created above, not the
          // attack-roll message `outcome` was read from -- see
          // dungeon-strike-riders.mjs's file header for why.
          await postCriticalSpecializationReminder(combatant, outcome);
          dealtRoll = finalRoll;
        }
        // #979: passive equipment riders (Destructive Strike, ...).
        await runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, dealtRoll, null, { shieldBlocked });
      }
      return outcome;
    });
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
  if (isExcludedFromAutoPlay(combatant, partyActorIds())) return;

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

  if (combatant.getFlag(MODULE_ID, "agentControlled")) {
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
  let actionsLeft = 3;
  let target = nearestOpponent(combat, combatant);
  while (!target && actionsLeft > 0 && seekableSneakerIds(combat, combatant).length) {
    const sought = await seek(combat, combatant);
    await report({ id: "seek", type: "seek", summary: "Seek", cost: 1 }, sought);
    actionsLeft -= 1;
    target = nearestOpponent(combat, combatant);
    if (!target && actionsLeft > 0) await pace();
  }
  if (target) {
    // Unchanged behavior at a full 3 actions (move + strike). After Seeking,
    // a single action left is spent on the strike if adjacent, else the move.
    const canMove = actionsLeft >= 2 || target.distanceSquares > 1;
    const canStrike = actionsLeft >= 2 || target.distanceSquares <= 1;
    if (canMove) {
      const moved = await move(combat, combatant, target.combatant, target.distanceSquares);
      // Already adjacent: nothing was done, nothing to log.
      if (moved !== "already-there") {
        await report(
          { id: `stride:approach:${target.combatant.id}`, type: "stride", posture: "approach", targetId: target.combatant.id, summary: "Stride", cost: 1 },
          moved,
        );
      }
    }
    if (canMove && canStrike) await pace();
    if (canStrike) {
      const outcome = await strike(combat, combatant, target.combatant);
      await report(
        { id: `strike:${target.combatant.id}`, type: "strike", targetId: target.combatant.id, summary: "Strike", cost: 1 },
        outcome ?? { skipped: "no Strike in reach" },
      );
    }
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
  return timer.time("total", () => buildPendingAgentTurn(combat, timer));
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
    !combatant.getFlag(MODULE_ID, "agentControlled") ||
    // #983: a minion is never polled for its own decision.
    combatant.getFlag(MODULE_ID, "minionOf")
  )
    return null;

  const turnState = getAgentTurnState(combat, combatant.id);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;

  const rawOpponents = combatantTargets(combat, combatant);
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
      ),
    ),
    // #1120: allowlisted spellshape feats (set the pending record).
    spellshapeEntries: computeSpellshapeEntries(combatant.actor, turnState),
    // #1120: Channel Elements, only when it unlocks an allowlisted impulse.
    kineticAuraEntries: timer.time("kineticAura", () =>
      computeKineticAuraEntries(combatant.actor, featTargetOpponents, turnState, gridDistanceFt),
    ),
    turnState,
  });

  // #915: NPC save-based special abilities (Terrifying Display, Vanth's
  // Curse, ...), the third category sent to the same once-per-turn call.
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
  const npcMoveVocabulary = buildNpcMoveVocabulary({
    npcMoveEntries: timer.time("npcMove", () =>
      computeNpcMoveEntries(combat, combatant, rawOpponents, turnState.actionsRemaining),
    ),
    opponents,
    hasRangedOrReach,
    turnState,
    describe: (entry, { posture, targetName, count, hits }) =>
      describeNpcMove(entry.plan, { mode: entry.mode, feet: entry.feet, posture, targetName, count, hits }),
  });

  // #933: NPC Strike-plus abilities (Death Roll, Constrict, Wide Swing,
  // Mangling Rend, Hurl Net, Rend, ...), the fifth category in the same
  // once-per-turn call.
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
          const rangeSquares = spellRangeSquares(spell, gridDistanceFt);
          if (rangeSquares == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            rangeSquares,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            entryId: entry.id,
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
            affected: withinRadius(center.token),
            affectedAllies: withinRadiusAllies(center.token),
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
      save: effect.save,
      dc: effect.dc,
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
    conditions: Array.from(combatant.actor?.conditions ?? []).map(
      (c) => c.slug,
    ),
    // #1077: e.g. "in Crystalline Dust Form: cannot Strike".
    ...(formNote(combatant.actor) ? { formNote: formNote(combatant.actor) } : {}),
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
  const candidates = restrictCandidates(withCurseCandidates(dropRestrictedStrikes(buildCandidateList({
    seekTargets,
    opponents,
    readyActions,
    readySpells: [...readySpells, ...readyVariableCostSpells],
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
  }), stratagemRestriction(combatant.getFlag?.(MODULE_ID, "stratagemNoStrike"), combat))), combatant.actor, turnState.actionsRemaining);
  return {
    combatId: combat.id,
    combatantId: combatant.id,
    context: buildDecisionContext({
      self,
      opponents,
      allies,
      candidates,
      roundNumber: combat.round,
    }),
    candidates,
    maneuverVocabulary,
    featVocabulary,
    npcAbilityVocabulary,
    npcMoveVocabulary,
    npcStrikeVocabulary,
    npcSelfVocabulary,
    npcSummonVocabulary,
  };
}

/** #915: getPendingAgentTurn's NPC-ability vocabulary -- readiness from
 * computeReadyNpcAbilities, then real template placements for each area
 * ability: an emanation is one self-centered placement; a cone uses the
 * breath-weapon cone placements; a burst is centered on each visible
 * opponent within its stated range (the area spells' own burst
 * convention). Any other shape (line, ...) has no placement helper and is
 * not offered. */
async function computeNpcAbilityVocabulary(
  combat,
  combatant,
  rawOpponents,
  rawAllies,
  opponents,
  actionsRemaining,
  gridSize,
) {
  const { readyAreaAbilities: rawArea, readySingleTargetAbilities } =
    computeReadyNpcAbilities(combat, combatant, [...rawOpponents, ...rawAllies]);
  const readyAreaAbilities = [];
  for (const ability of rawArea) {
    if (ability.cost > actionsRemaining) continue;
    let placements;
    if (ability.areaType === "emanation") {
      placements = await computeAreaPlacements(
        combat,
        [{ centerType: "self", centerId: null, originToken: combatant.token }],
        rawOpponents,
        rawAllies,
        ability.distanceFeet,
      );
    } else if (ability.areaType === "cone") {
      placements = await computeConePlacements(
        combat,
        combatant.token,
        rawOpponents,
        ability.distanceFeet,
        rawAllies,
      );
    } else if (ability.areaType === "burst" && ability.rangeFeet) {
      const rangeSquares = Math.floor(ability.rangeFeet / 5);
      const centers = rawOpponents
        .filter(
          (o) =>
            chebyshevSquares(combatant.token, o.token, gridSize) <= rangeSquares &&
            hasLineOfSight(combat, combatant.token, o.token),
        )
        .map((o) => ({ centerType: "opponent", centerId: o.id, originToken: o.token }));
      placements = await computeAreaPlacements(
        combat,
        centers,
        rawOpponents,
        rawAllies,
        ability.distanceFeet,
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
  { maxSquares = null, mode = "land", suppressReactions = false, endFoeFreeSquares = 0 } = {},
) {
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
  if (maxSquares != null) speedSquares = Math.min(speedSquares, maxSquares);
  if (speedSquares <= 0 || !target) return "no-speed";

  let plan = planPostureWalk(combat, combatant, posture, target, speedSquares, { mode });
  if (plan.status !== "ok") return plan.status;
  // #1027: "must end its movement in a location that isn't within 5 feet of a
  // foe" -- stop on the last square of the walk that qualifies.
  if (endFoeFreeSquares > 0 && plan.waypoint.steps?.length) {
    const trimmed = trimStepsToFoeFreeEnd(combat, combatant, plan, endFoeFreeSquares, gridSize);
    if (!trimmed) return "no-clear-square";
    plan = trimmed;
  }
  // #933: RAW, moving ends a grab the mover holds.
  if (plan.waypoint.steps?.length) await releaseGrab(combat, combatant);
  // #973: a Stride is a land move -- a flyer lands before it starts.
  if (plan.waypoint.steps?.length) await setMoverElevation(combatant, mode);
  // #931: Twisting Tail / Wing Rebuff fire mid-move and can stop it. #1027: a
  // move that "doesn't trigger reactions" (Slink) walks with none checked.
  const walk = suppressReactions
    ? await walkNpcMoveSteps(combat, combatant, plan.start, plan.waypoint.steps, gridSize, { suppressReactions: true })
    : await walkWithMoveReactions(combat, combatant, plan.start, plan.waypoint.steps, gridSize);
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
    // #1344: see stepToward -- end-of-turn proximity trigger, deduplicated.
    await resolveProximityTurnReactions(combat, combatant, { trigger: "proximityEndTurn" });
    // #1422: Overwhelming Light for a mover that entered magical darkness.
    await resolveDarknessAfterWalk(combat, combatant, plan.start, plan.waypoint.steps, gridSize);
  }
  return walk.disrupted ? "disrupted" : "moved";
}

/**
 * #1027: `plan` cut back to its last step that ends more than `squares` from
 * every foe (Chebyshev, footprint-aware) and is not occupied, or `null` when
 * no step qualifies. Moves nothing.
 */
function trimStepsToFoeFreeEnd(combat, combatant, plan, squares, gridSize) {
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

/** Default flying height (ft) a Fly move puts the token at. */
export const FLY_ELEVATION_FT = 10;

/** The elevation a mover in `mode` moves at: a flyer is raised to at least
 * FLY_ELEVATION_FT, every other mode is on the floor (0). */
export function moveElevationFor(mode, currentElevation = 0) {
  return mode === "fly" ? Math.max(Number(currentElevation) || 0, FLY_ELEVATION_FT) : 0;
}

/**
 * `(cell) => cost` for `combatant` moving in `mode`, or `undefined` when the
 * scene has no terrain (the literal no-cost-function path, so pathing is
 * unchanged). Any failure building it falls back to no terrain.
 */
function buildMoverCellCost(combat, combatant, mode) {
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const ctx = makeTerrainContext(combat.scene, gridSize);
    if (!ctx) return undefined;
    const elevation = moveElevationFor(mode, combatant.token?.elevation);
    return buildCellCost(ctx, mode, combatant.actor, elevation, {
      tokenId: combatant.token?.id ?? null,
      footprint: footprint(combatant.token, gridSize),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #973: terrain context failed; pathing without terrain:`, err?.message ?? err);
    return undefined;
  }
}

/** The terrain kind that stopped a route only terrain blocked: the first
 * Infinity-cost square on the terrain-free route, read back from the scene. */
function blockingTerrainKind(combat, combatant, plain, mode) {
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

/**
 * Sets the mover's token elevation for a move in `mode`: raised for Fly,
 * reset to 0 for anything else (landing). Writes nothing when it is already
 * right; a failed write is reported to the GM and the move proceeds at the
 * previous elevation.
 */
async function setMoverElevation(combatant, mode) {
  const token = combatant?.token;
  if (!token) return;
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
function planPostureWalk(combat, combatant, posture, target, speedSquares, { straightLine = false, mode = "land" } = {}) {
  const planned = planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode);
  // #973: a route cut off ONLY by terrain says so (and what blocked it).
  if (planned.cellCost && (planned.status === "no-route" || planned.status === "blocked")) {
    const plain = planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode, true);
    if (plain.status === "ok") {
      return { ...planned, status: "blocked-by-terrain", terrainKind: blockingTerrainKind(combat, combatant, plain, mode) };
    }
  }
  return planned;
}

function planPostureWalkWith(combat, combatant, posture, target, speedSquares, straightLine, mode, ignoreTerrain = false) {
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
 * #932: "in a straight line" (Eagle Dive, Sprint) -- the grid line from
 * `start` toward `targetCell` (approach) or directly away from it
 * (retreat), walked square by square until the budget runs out, a wall or
 * hostile blocks the next step, the scene ends, or (approach) the next
 * square would go inside `stopWithin` of the target. Lands on the last
 * unoccupied square reached. Returns `{cell, steps}` like walkPath, or null.
 */
function straightLineWalk(start, targetCell, posture, speedSquares, stopWithin, isBlocked, bounds, occupants, moverFootprint, cellCost = undefined) {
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

const NPC_MOVE_MODES = ["land", "fly", "swim", "burrow", "climb"];
const NPC_MOVE_MODE_LABEL = { land: "land", fly: "fly", swim: "swim", burrow: "burrow", climb: "climb" };

/** The mover's Speeds in feet by movement type -- the system's own
 * `system.movement.speeds[type].value` (pf2e 8.5.0 leaves a type the
 * creature lacks `null`). Types without a positive Speed are omitted. */
function moverSpeedsOf(actor) {
  const speeds = actor?.system?.movement?.speeds ?? {};
  const out = {};
  for (const mode of NPC_MOVE_MODES) {
    const value = Number(speeds[mode]?.value ?? 0);
    if (value > 0) out[mode] = value;
  }
  return out;
}

/** `cell` as a token-shaped position for `token` (footprint-aware). */
function positionAt(cell, token, gridSize) {
  return {
    x: cell.gx * gridSize,
    y: cell.gy * gridSize,
    width: token?.width ?? 1,
    height: token?.height ?? 1,
  };
}

/** The ready melee Strikes a movement ability's Strike may use: the named
 * limb(s) ("talon", "beak or talon"), or every ready melee Strike when the
 * text names none ("makes a Strike", "makes a melee Strike"). */
function npcMoveStrikeActions(actor, limbs, gridDistanceFt) {
  const melee = readyMeleeStrikeActions(actor).map((a) => ({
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
function npcMoveStrikeFrom(combat, mover, target, cell, actions, gridSize) {
  if (!target?.token) return null;
  const position = positionAt(cell, mover.token, gridSize);
  const distance = chebyshevSquares(position, target.token, gridSize);
  const action = actions.find((a) => distance <= a.reachSquares + REACH_EPSILON);
  if (!action) return null;
  return hasLineOfSight(combat, position, target.token) ? action : null;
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
function planNpcTeleport(combat, combatant, posture, target, rangeSquares) {
  if (!target?.token || !(rangeSquares > 0)) return null;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const me = combatant.token;
  const moverFootprint = footprint(me, gridSize);
  const start = tokenCell(me, gridSize);
  const targetCell = tokenCell(target.token, gridSize);
  const bounds = sceneBounds(combat, gridSize);
  const occupants = otherCombatantFootprints(combat, combatant, gridSize);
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
    return cell;
  }
  return null;
}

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
function planNpcMove(combat, combatant, descriptor, posture, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const plan = descriptor?.plan;
  if (!plan || !target?.token) return { ok: false, reason: "no-target" };
  if (plan.kind === "teleport") {
    const cell = planNpcTeleport(combat, combatant, posture, target, Math.floor(plan.teleportFeet / gridDistanceFt));
    return cell ? { ok: true, kind: "teleport", cell } : { ok: false, reason: "no-destination" };
  }
  const budget = npcMoveBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt);
  if (!budget) return { ok: false, reason: "no-speed" };
  if (!plan.strike) {
    if (posture !== "approach" && posture !== "retreat") return { ok: false, reason: "posture" };
    // #1038: Skittering Assault Strides toward the target, Striking on the way.
    if (plan.strideStrikes) {
      if (posture !== "approach") return { ok: false, reason: "posture" };
      if (!npcMoveStrikeActions(combatant.actor, [plan.strideStrikes.limb], gridDistanceFt).length) return { ok: false, reason: "no-ready-strike" };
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
    const walk = planPostureWalk(combat, combatant, posture, target, budget.squares, { straightLine: plan.straightLine, mode: budget.mode });
    if (plan.strideStrikes && walk.status === "ok" && !walk.waypoint.steps.length) return { ok: false, reason: "already-in-reach" };
    return walk.status === "ok" ? { ok: true, kind: "move", budget, walk } : { ok: false, reason: walk.status, terrainKind: walk.terrainKind };
  }

  if (posture !== "approach" && !(posture === "hitAndRun" && plan.strike.timing === "any")) {
    return { ok: false, reason: "posture" };
  }
  const actions = npcMoveStrikeActions(combatant.actor, plan.strike.limbs, gridDistanceFt);
  if (!actions.length) return { ok: false, reason: "no-ready-strike" };
  const start = tokenCell(combatant.token, gridSize);
  const atStart = npcMoveStrikeFrom(combat, combatant, target, start, actions, gridSize);
  if (posture === "approach" && atStart) return { ok: false, reason: "already-in-reach" };
  if (atStart) {
    return { ok: true, kind: "strike", budget, start, steps: [], action: atStart, retreatSquares: budget.squares };
  }
  const walk = planPostureWalk(combat, combatant, "approach", target, budget.squares, { straightLine: plan.straightLine, mode: budget.mode });
  if (walk.status !== "ok") return { ok: false, reason: walk.status, terrainKind: walk.terrainKind };
  const steps = walk.waypoint.steps;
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

/** #986: who a Trample may pass through (`eligible`: still-alive hostile
 * creatures at or below `maxSize`, as `{ id, footprint }`) and who blocks it
 * (`blockers`: allies, neutrals and larger hostiles -- the reverse of
 * movementBlockedEdges, which blocks every hostile and no ally). Read from
 * live state, so a creature whose disposition flipped is re-classified. */
function trampleParties(combat, combatant, maxSize, gridSize) {
  const forces = readForces(combat);
  const eligible = [];
  const blockers = [];
  for (const c of combatantOpponents(combat, combatant)) {
    const fp = footprint(c.token, gridSize);
    const hostile = forces || c.token.disposition !== 0;
    if (hostile && sizeAtMost(c.actor?.system?.traits?.size?.value, maxSize)) eligible.push({ id: c.id, footprint: fp });
    else blockers.push(fp);
  }
  const partners = new Set(mountPartnerIds(combatant)); // #1069: not its own mount
  for (const c of combatantAllies(combat, combatant)) if (!partners.has(c.id)) blockers.push(footprint(c.token, gridSize));
  return { eligible, blockers };
}

/**
 * #986: plans one Trample toward `target` (moving nothing): the Stride's
 * path may cross eligible hostiles but never walls, living cover, allies,
 * neutrals or larger creatures, ends on an unoccupied square within
 * double-Speed squares, and tramples at least one creature. Tries each
 * landing square along the line through `target`, keeping the route that
 * tramples the most (then walks the least). Returns `{ ok: false, reason }`
 * or `{ ok: true, budget, start, steps, trampleIds, action }`.
 */
function planNpcTrample(combat, combatant, descriptor, target) {
  const plan = descriptor?.plan;
  if (plan?.kind !== "trample" || !target?.token) return { ok: false, reason: "no-target" };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const budget = trampleBudget(plan, moverSpeedsOf(combatant.actor), gridDistanceFt);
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
function computeNpcTrampleEntry(combat, combatant, descriptor, base, targets) {
  const routes = [];
  for (const target of targets) {
    const planned = planNpcTrample(combat, combatant, descriptor, target);
    if (planned.ok) routes.push({ targetId: target.id, trampleIds: planned.trampleIds, length: planned.steps.length });
  }
  const ranked = rankTrampleRoutes(routes);
  if (!ranked.length) return null;
  const budget = trampleBudget(descriptor.plan, moverSpeedsOf(combatant.actor), combat.scene?.grid?.distance ?? 5);
  return {
    ...base,
    kind: "trample",
    mode: budget.mode,
    feet: budget.feet,
    speedSquares: budget.squares,
    trampleOptions: ranked.map((r) => ({ posture: "approach", targetId: r.targetId, trampleCount: r.trampleIds.length })),
  };
}

const TRAMPLE_OUTCOME_TEXT = Object.freeze({
  criticalSuccess: "no damage",
  success: "half damage",
  failure: "full damage",
  criticalFailure: "double damage",
});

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
  await releaseGrab(combat, combatant);
  const walk = await walkNpcMoveSteps(combat, combatant, planned.start, planned.steps, gridSize, {});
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
        if (multiplier > 0) {
          // alter() returns a new roll, so the shared base stays intact.
          const scaled = multiplier === 1 ? damageRoll : await damageRoll.alter(multiplier, 0);
          await victim.actor.applyDamage({ damage: scaled, token: victim.token, outcome });
          await applyDefeatIfReducedToZero(victim);
        }
        result.results.push({ targetId: victim.id, outcome, text: TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage" });
      } catch (err) {
        console.error(`${MODULE_ID} | #986: trampling ${victim.name} failed:`, err.message);
        lines.push(`${victim.name}: failed (${err.message}) -- resolve by hand`);
      }
    }
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck });
  }
  result.riders = [`trampled ${trampled.length}: ${result.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ")}`];
  if (lines.length) result.gmNote = lines.join("\n");
  return result;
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
    const descriptor = parseMovementAbility(item);
    if (!descriptor) continue;
    if (descriptor.cost > actionsRemaining) continue;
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
      if (teleportOptions.length) entries.push({ ...base, kind: "teleport", teleportOptions });
      continue;
    }
    const budget = npcMoveBudget(plan, speeds, gridDistanceFt);
    if (!budget) continue;
    const movement = { mode: budget.mode, feet: budget.feet, speedSquares: budget.squares };
    if (!plan.strike) {
      // #973: in a scene with terrain, a plain move is only offered for the
      // (posture, target) pairs its mode can really route (no swim move
      // without water, no fly move under a ceiling); a terrain-free scene keeps
      // the unconditional entry.
      let validPostures;
      if (plan.strideStrikes || plan.pathDamage || plan.strideStrikeChain || makeTerrainContext(combat.scene, combat.scene?.grid?.size ?? 100)) {
        validPostures = [];
        const gridSize = combat.scene?.grid?.size ?? 100;
        const enemyIds = plan.pathDamage ? new Set(combatantOpponents(combat, combatant).map((c) => c.id)) : null;
        for (const t of targets) {
          for (const posture of ["approach", "retreat"]) {
            const planned = planNpcMove(combat, combatant, descriptor, posture, t);
            if (!planned.ok) continue;
            const option = { posture, targetId: t.id };
            if (plan.pathDamage) {
              // #1388: advisory counts at the planning position (execution recomputes from the walked path).
              const path = [planned.walk.start, ...planned.walk.waypoint.steps];
              const affected = affectedCreaturesAlongPath(combat, combatant, path, { feet: plan.pathDamage.feet, gridSize, gridDistanceFt });
              option.hits = scorePathHits(affected, (c) => enemyIds.has(c.id));
            }
            validPostures.push(option);
          }
        }
        if (!validPostures.length) continue;
      }
      entries.push({ ...base, kind: "move", ...movement, ...(validPostures ? { validPostures } : {}) });
      continue;
    }
    const postures = plan.strike.timing === "any" ? ["approach", "hitAndRun"] : ["approach"];
    const strikeOptions = [];
    for (const target of targets) {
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

/** #932: the GM-only notes for a movement ability's use -- what this module
 * did not model (elevation, a non-land movement type's terrain rules). */
function npcMoveGmNote(plan, budget) {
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

/** The feet a charge clause measures: `pathLength` = the squares actually
 * walked (`steps`, each one grid square) and `straightLine` = the distance
 * between the start and end squares ("from its starting position"). */
export function computeChargeDistance({ steps = [], start, end, measure, gridDistanceFt = 5 }) {
  if (measure === "straightLine") {
    if (!start || !end) return 0;
    return Math.max(Math.abs(end.gx - start.gx), Math.abs(end.gy - start.gy)) * gridDistanceFt;
  }
  return steps.length * gridDistanceFt;
}

/** The type of a Strike's own first damage roll, for an override that
 * states none ("the Strike's damage is increased to 3d12+12"). */
function strikeDamageType(strike) {
  const rolls = Object.values(strike?.item?.system?.damageRolls ?? {});
  return rolls.find((r) => r?.damageType)?.damageType ?? null;
}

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

/** #972: a charge rider's effect on one Strike: `{ applied, extras, note }`.
 * `extras` is what rollAndApplyStrikeAtVariant takes (a circumstance
 * modifier, a damage override). */
export function resolveChargeRider(charge, distanceFeet) {
  if (!charge) return { applied: false, extras: {}, note: null };
  if (distanceFeet < charge.minFeet) {
    return { applied: false, extras: {}, note: `charge not met (${distanceFeet} of ${charge.minFeet} ft)` };
  }
  const extras = {};
  const notes = [];
  if (charge.attackBonus) {
    const Modifier = game.pf2e?.Modifier;
    if (typeof Modifier === "function") {
      extras.modifiers = [
        new Modifier({ slug: "charge", label: "Charge", modifier: charge.attackBonus, type: "circumstance" }),
      ];
      notes.push(`+${charge.attackBonus} to hit`);
    } else {
      notes.push("attack bonus not applied");
    }
  }
  if (charge.damageOverride) {
    extras.damageOverride = charge.damageOverride;
    notes.push(`damage ${charge.damageOverride.formula}`);
  }
  // #1038: an extra damage term is rolled after the Strike, not through extras.
  if (charge.extraDamage) notes.push(`+${charge.extraDamage.formula} damage`);
  return { applied: true, extras, note: `charged ${distanceFeet} ft (${notes.join(", ")})` };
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

/** #972: always run after the Strike (also on error): clears the deferral so
 * a stale flag never suppresses a later break, then runs the normal reveal
 * the deferral skipped. */
export async function clearPounceDeferral(combat, combatant) {
  await combat.setFlag(MODULE_ID, "stealthBreakDeferred", null);
  const sneaker = combat.combatants?.get?.(combatant.id) ?? combatant;
  await revealSneakerAfterAttack(combat, sneaker, stealthDefaults);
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
  const affected = affectedCreaturesAlongPath(combat, mover, path, { feet: rider.feet, gridSize, gridDistanceFt });
  return rollSharedDamageAndSaves(combat, mover, affected, {
    parts: [{ formula: rider.formula, type: rider.type }],
    save: rider.save,
    dc: rider.dc,
    flavor: "along its path",
    lead: "Path damage",
  });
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
async function rollSharedDamageAndSaves(combat, mover, victims, { parts, save, dc, flavor, lead = "Damage" }) {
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
        const outcome = await rollSaveWithReactions(combat, mover, victim, save, dc);
        if (!outcome) {
          lines.push(`${victim.name}: no save result -- resolve by hand`);
          continue;
        }
        await applyBasicSaveDamage(damageRoll, outcome, victim);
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
async function executeNpcMoveCandidate(combat, combatant, candidate) {
  const item = actorActionItems(combatant.actor).find((i) => i.id === candidate.itemId);
  const descriptor = item ? parseMovementAbility(item) : null;
  if (!descriptor) return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  await snapTokenToGrid(combatant.token, gridSize);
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
  // #933: RAW, moving (or teleporting) ends a grab the mover holds.
  const moves = planned.kind === "teleport" || planned.kind === "move" || planned.steps?.length > 0 || planned.retreatSquares > 0;
  if (moves) await releaseGrab(combat, combatant);
  // #973: a Fly move raises the token before it walks (Region tests along the
  // path then use that elevation); any other move lands it first.
  if (moves && planned.kind !== "teleport") await setMoverElevation(combatant, planned.budget.mode);
  const suppressReactions = plan.suppressReactions === true;

  if (planned.kind === "teleport") {
    await combatant.token.move({ x: planned.cell.gx * gridSize, y: planned.cell.gy * gridSize, action: "displace" });
    return { ...result, moveStatus: "teleported" };
  }
  if (planned.kind === "move" && plan.strideStrikeChain) {
    return executeStrideStrikeChain(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
  }
  if (planned.kind === "move" && plan.strideStrikes) {
    return executeStrideStrikes(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
  }
  if (planned.kind === "move") {
    const walk = await walkNpcMoveSteps(combat, combatant, planned.walk.start, planned.walk.waypoint.steps, gridSize, { suppressReactions });
    result.moveStatus = walk.disrupted ? "disrupted" : "moved";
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
    }
    // #972: Intimidating Display-style save for creatures the move ends beside.
    if (plan.postMoveSave && !walk.disrupted && !combatant.isDefeated) {
      const saves = await executePostMoveSave(combat, combatant, item, plan.postMoveSave);
      result.results = saves.results;
      result.riders = saves.adjacentCount
        ? [`${plan.postMoveSave.save} save: ${saves.results.map((r) => `${resolveCombatantName(combat, r.targetId)} ${r.text}`).join(", ")}`]
        : ["no adjacent creature, no save"];
      if (saves.lines.length) result.gmNote = [result.gmNote, ...saves.lines].filter(Boolean).join("\n");
    }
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

/** #1038: Skittering Assault -- walks the planned route Stride by Stride,
 * making up to one Strike per Stride at a different creature in reach, every
 * Strike at the turn's multiple attack penalty from before the ability (the
 * attacks are counted into it afterwards by the caller). The loop itself is
 * npc-move-trailing.mjs's runStrideStrikes. */
async function executeStrideStrikes(combat, combatant, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions }) {
  const actions = npcMoveStrikeActions(combatant.actor, [plan.strideStrikes.limb], gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const cellCost = planned.walk.cellCost;
  const segments = splitStrides(planned.walk.waypoint.steps, planned.budget.squares / (plan.repeat ?? 1), (cell) => (cellCost ? stepCostOf(cellCost, cell) : 1));
  const opponents = [target, ...detectableOpponents(combat, combatant).filter((c) => c.id !== target.id)];
  const run = await runStrideStrikes(
    { segments, start: planned.walk.start, opponents, endsOnCritFailure: plan.strideStrikes.endsOnCritFailure },
    {
      canStrikeFrom: (cell, opponent) => npcMoveStrikeFrom(combat, combatant, opponent, cell, actions, gridSize),
      walk: async (from, steps) => {
        const walked = await walkNpcMoveSteps(combat, combatant, from, steps, gridSize, { suppressReactions });
        return { disrupted: walked.disrupted, cell: tokenCell(combatant.token, gridSize) };
      },
      strike: (opponent, action) => rollAndApplyStrikeAtVariant(combat, combatant, opponent, action.slug, mapIncrement),
      isDown: () => combatant.isDefeated === true,
    },
  );
  result.moveStatus = run.moveStatus;
  result.attacks = run.attacks;
  result.strikeOutcomes = run.strikeOutcomes;
  result.strikeRecords = run.strikeRecords;
  result.riders = [
    run.attacks
      ? `${run.attacks} Strike${run.attacks === 1 ? "" : "s"} at ${run.strikeRecords.map((r) => resolveCombatantName(combat, r.targetId)).join(", ")}${run.ended === "critical failure" ? "; a critical failure ended it" : ""}`
      : "no creature in reach during any Stride",
  ];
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

/** #1038: module.mjs's updateCombat hook -- an Impaling Charge grab ends at
 * the start of its grabber's next turn. Active GM only. */
export async function expireImpalingGrabs(combat) {
  if (!isActiveGmClient()) return;
  const combatant = combat?.combatant;
  if (combatant) await releaseExpiredGrab(combat, combatant, { grabRecordOf, releaseGrab });
}

/** A combatant's display name by id (report lines). */
function resolveCombatantName(combat, id) {
  return combat.combatants?.get?.(id)?.name ?? id;
}

/** #932/#972: the walk-then-Strike half of executeNpcMoveCandidate. */
async function executeNpcMoveStrike(combat, combatant, candidate, planned, plan, result, target, { gridSize, gridDistanceFt, suppressReactions }) {
  const first = await walkNpcMoveSteps(combat, combatant, planned.start, planned.steps, gridSize, { suppressReactions });
  if (first.disrupted || combatant.isDefeated) {
    return { ...result, moveStatus: "disrupted", strikeSkipped: "move disrupted" };
  }
  result.moveStatus = planned.steps.length ? "moved" : "stayed";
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
    const grab = await applyGrabOnHit(combat, combatant, target, outcome, plan);
    if (grab.note) {
      riders.push(grab.note);
      result.gmNote = [result.gmNote, `Impaling grab: Escape DC ${plan.grabOnHit.escapeDc}; it ends at the start of ${combatant.name}'s next turn.`].filter(Boolean).join("\n");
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
        rollSave: (descriptor) => rollNpcAbilitySave(combatant, target, candidate.item, descriptor),
        shove: (squares) => pushTokenAway(combat, combatant, target, Math.max(1, Math.round(squares))),
        applyProne: () => applyNpcAbilityDegree(combat, combatant, candidate.item, target, { conditions: [{ slug: "prone" }] }),
        targetSize: (t) => t.actor?.system?.traits?.size?.value,
      });
      if (saved.note) riders.push(saved.note);
    }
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

const NPC_STRIKE_HIT_TEXT = Object.freeze({
  criticalSuccess: "critical hit",
  success: "hit",
  failure: "miss",
  criticalFailure: "critical miss",
});

/** #933: the Strikes of the current turn and round, in order, as
 * `{ slug, targetId, outcome }` -- Rend's "hit the same enemy with two
 * consecutive Strikes of the listed type in the same round". Kept on its own
 * combat flag (not the per-turn decision state), keyed by combatant and
 * round so a new round or another combatant's turn starts empty. */
function getTurnStrikeLog(combat, combatantId) {
  const stored = combat.getFlag?.(MODULE_ID, "agentStrikeLog");
  if (!stored || stored.combatantId !== combatantId || stored.round !== combat.round) return [];
  return Array.isArray(stored.records) ? stored.records : [];
}

async function appendTurnStrikeLog(combat, combatantId, records) {
  if (!records?.length) return;
  const current = getTurnStrikeLog(combat, combatantId);
  await combat.setFlag(MODULE_ID, "agentStrikeLog", {
    combatantId,
    round: combat.round,
    records: [...current, ...records].slice(-8),
  });
}

/** #933: the Strikes an executed candidate made, for the turn's Strike log.
 * A Strike whose weapon this can't name (a composite feat's) is logged with
 * `slug: null`, which breaks a Rend chain rather than faking one. */
export function strikeRecordsOf(candidate, executionResult) {
  const r = executionResult;
  if (!candidate) return [];
  if (candidate.type === "strike" && typeof r === "string") {
    return [{ slug: candidate.actionSlug, targetId: candidate.targetId, outcome: r }];
  }
  if (candidate.type === "multiStrike" && Array.isArray(r)) {
    return r.map((s) => ({ slug: s?.actionSlug ?? null, targetId: candidate.targetId, outcome: s?.outcome ?? null }));
  }
  if ((candidate.type === "npcMove" || candidate.type === "npcStrike") && Array.isArray(r?.strikeRecords)) {
    return r.strikeRecords;
  }
  if (candidate.type === "feat" && (r?.attacks ?? 0) > 0) {
    return Array.from({ length: r.attacks }, (_v, i) => ({
      slug: null,
      targetId: candidate.targetId ?? null,
      outcome: r.strikeOutcomes?.[i] ?? null,
    }));
  }
  return [];
}

/** #933: the ready Strike actions a shape may use: the named limb (a
 * melee or ranged Strike), or -- `limb` null, "makes a melee Strike" --
 * every ready melee Strike. `{ slug, label, reachSquares, action }`. */
function readyNpcStrikes(actor, gridDistanceFt) {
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

function npcStrikeActions(actor, limb, gridDistanceFt) {
  const ready = readyNpcStrikes(actor, gridDistanceFt);
  if (!limb) return ready.filter((a) => a.melee);
  const matched = matchMultiStrikeActionSlug(limb, ready);
  return matched ? [matched] : [];
}

/** #978: every ready Strike a (possibly plural) body-part name covers --
 * "maws" is the Acid, Flame and Shock Maw Strikes, "legs" the Leg Strike;
 * a multi-word name ("tail lash") must match the Strike's whole name. In
 * slug order, for deterministic assignment. */
function npcStrikeActionsMany(actor, limb, gridDistanceFt) {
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

/** Grab requirements may name the body part ("Grabbed with its talons",
 * "Grabbed by claws only"); the record keeps the Strike the grab rode on. */
function grabLimbMatches(required, recorded) {
  if (!required) return true;
  if (!recorded) return false;
  const norm = (s) => String(s).toLowerCase().replace(/s$/, "");
  return norm(recorded) === norm(required) || norm(recorded).includes(norm(required));
}

function inStrikeReach(combat, combatant, target, squares, gridSize) {
  if (!target?.token) return false;
  return (
    chebyshevSquares(combatant.token, target.token, gridSize) <= squares + REACH_EPSILON &&
    hasLineOfSight(combat, combatant.token, target.token)
  );
}

function tokensAdjacent(a, b, gridSize) {
  return chebyshevSquares(a.token, b.token, gridSize) <= MELEE_REACH_SQUARES;
}

/** Lowest current HP first, then id -- the order secondary targets of a
 * multi-target ability are chosen in (focus the most hurt). */
function byHpThenId(a, b) {
  const hp = (c) => c.actor?.system?.attributes?.hp?.value ?? Infinity;
  return hp(a) - hp(b) || String(a.id).localeCompare(String(b.id));
}

/** Hurl Net's "wielding a net": a physical Net item; each one can be hurled
 * once (it leaves the creature's hands with the throw). */
function npcNetItem(actor) {
  return (
    Array.from(actor?.items ?? []).find(
      (i) => ["equipment", "weapon"].includes(i?.type) && /^net$/i.test(String(i?.name ?? "").trim()),
    ) ?? null
  );
}

function netsHurled(combat, combatantId) {
  return combat.getFlag?.(MODULE_ID, "npcNetsHurled")?.[combatantId] ?? 0;
}

async function recordNetHurled(combat, combatantId) {
  const current = combat.getFlag?.(MODULE_ID, "npcNetsHurled") ?? {};
  await combat.setFlag(MODULE_ID, "npcNetsHurled", { ...current, [combatantId]: (current[combatantId] ?? 0) + 1 });
}

function actorSizeOf(actor) {
  return actor?.size ?? actor?.system?.traits?.size?.value ?? "med";
}

/** #978: the Strikes a multiStrikeVariant uses: the one named limb, or
 * `count` distinct Strikes of a plural name ("different maws"). `null` when
 * the creature doesn't have them. */
function multiStrikeVariantActions(actor, params, gridDistanceFt) {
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
function planEachInReach(combat, combatant, params, live, gridDistanceFt, gridSize) {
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

/** #978: the creatures (friend or foe, never the actor) caught by an
 * emanation centered on the actor, with a clear line to it, and not
 * excluded by the ability's own subject filter ("each non-cloud giant").
 * Measured edge to edge in squares (chebyshevSquares is footprint-aware). */
function creaturesInEmanation(combat, combatant, params) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(params.area.distanceFeet / gridDistanceFt);
  const descriptor = { targetFilter: params.subjectFilter };
  return Array.from(combat.combatants ?? []).filter(
    (c) =>
      c.id !== combatant.id &&
      !c.isDefeated &&
      c.token &&
      chebyshevSquares(combatant.token, c.token, gridSize) <= squares + REACH_EPSILON &&
      hasLineOfSight(combat, combatant.token, c.token) &&
      !npcAbilityExcludesTarget(descriptor, c.actor),
  );
}

/** #1063: the live creatures (friend or foe) whose footprint is within a
 * burst/emanation of `feet` centered on `center` (a token-like `{x, y, width,
 * height}` point), with a clear line from it, minus `exclude` (combatant or
 * token ids). Measured edge to edge in squares like creaturesInEmanation. */
export function creaturesInShapeAt(combat, center, { feet, exclude = [] }) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const squares = Math.floor(feet / gridDistanceFt);
  const skip = new Set(exclude);
  return Array.from(combat.combatants ?? []).filter(
    (c) =>
      !c.isDefeated &&
      c.token &&
      !skip.has(c.id) &&
      !skip.has(c.token.id) &&
      chebyshevSquares(center, c.token, gridSize) <= squares + REACH_EPSILON &&
      hasLineOfSight(combat, center, c.token),
  );
}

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
        results.push({ targetId: creature.id, text: `${save} DC ${dc}: no save result`, tone: "neutral" });
        gmLines.push(`${creature.name}: ${save} DC ${dc}: no save result -- resolve by hand`);
        continue;
      }
      await applyBasicSaveDamage(roll, outcome, creature);
      const failed = outcome === "failure" || outcome === "criticalFailure";
      results.push({
        targetId: creature.id,
        text: SAVE_OUTCOME_TEXT[outcome],
        tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral",
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1063: ${item.name}'s area save against ${creature.name} failed:`, err?.message);
      gmLines.push(`${creature.name}: ${item.name}'s area effect failed (${err?.message}) -- apply by hand`);
    }
  }
  return { results, gmLines };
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
function npcStrikeOptions(combat, combatant, item, descriptor, targets) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const actor = combatant.actor;
  const { shape, params, requirement } = descriptor;
  const live = targets.filter((t) => t?.token && !t.isDefeated);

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
      .filter((t) => params.targetMode !== "grabbedOrRestrained" || t.id === grabbedId || t.actor?.getCondition?.("restrained"))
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
    const reach = Math.min(...picked.map((a) => a.reachSquares));
    const inReach = live.filter((t) => inStrikeReach(combat, combatant, t, reach, gridSize));
    if (params.targetMode === "same") return inReach.map((t) => ({ targetIds: [t.id] }));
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

  if (shape === "strikePlusSelfBuff") {
    const [action] = npcStrikeActions(actor, params.limb, gridDistanceFt);
    if (!action) return [];
    return live.filter((t) => inStrikeReach(combat, combatant, t, action.reachSquares, gridSize)).map((t) => ({ targetIds: [t.id] }));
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
    const descriptor = parseStrikePlusAbility(item);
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

/** #933: a pf2e circumstance Modifier for an ability's attack bonus (Death
 * Roll's +2), or null when the system class is unavailable. */
function circumstanceModifier(slug, label, value) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type: "circumstance" });
}

/** #933: creates a linked bestiary effect ("Effect: Mangling Rend", "Effect:
 * Hurl Net") on `target`, the way the system's own chat-card button does:
 * the compendium source, an origin context (the NPC, its token and the
 * ability), the target, and -- for an effect with a degree-of-success
 * ChoiceSet (Hurl Net) -- that choice pre-selected so no prompt opens. The
 * link is name-based, which `fromUuid` doesn't resolve, so the pack index
 * is searched by name. Returns true when the effect was created. */
async function applyBestiaryEffect(combatant, item, target, effectName, { selection = null, flags = null } = {}) {
  try {
    const pack = game.packs?.get?.("pf2e.bestiary-effects");
    const index = await pack?.getIndex?.();
    const entry = Array.from(index ?? []).find((e) => e.name === effectName);
    const doc = entry ? await pack.getDocument(entry._id) : null;
    if (typeof doc?.toObject !== "function") return false;
    const source = doc.toObject();
    delete source._id;
    if (flags) source.flags = foundry.utils.mergeObject(source.flags ?? {}, flags);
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
    await target.actor.createEmbeddedDocuments("Item", [source]);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #933: applying ${effectName} failed:`, err?.message);
    return false;
  }
}

/** Rolls the given Strikes against `target` one after another (each at its
 * own MAP variant), stopping once the target is defeated. Returns the
 * outcomes of the Strikes really made. */
async function npcStrikeSeries(combat, combatant, target, actionSlug, variants, extras = null) {
  const outcomes = [];
  for (const variant of variants) {
    if (target.isDefeated || combatant.isDefeated) break;
    outcomes.push((await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, variant, extras)) ?? null);
  }
  return outcomes;
}

function strikeResultText(outcomes) {
  return outcomes.map((o) => NPC_STRIKE_HIT_TEXT[o] ?? "no result").join(", ") || "no Strike made";
}

function strikeTone(outcomes) {
  if (!outcomes.length) return "neutral";
  if (outcomes.every(isHitOutcome)) return "success";
  if (!outcomes.some(isHitOutcome)) return "failure";
  return "neutral";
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

const SAVE_OUTCOME_TEXT = Object.freeze({
  criticalSuccess: "critical success",
  success: "success",
  failure: "failure",
  criticalFailure: "critical failure",
});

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
    await applyBasicSaveDamage(roll, outcome, target);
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
  try {
    const damageRoll = await withDialogsSuppressed(() =>
      rollStrikeDamage(action.action, { target: { document: target.token }, outcome: "success", createMessage: true }),
    );
    if (damageRoll) {
      await target.actor.applyDamage({ damage: damageRoll, token: target.token, outcome: "success" });
      await applyDefeatIfReducedToZero(target);
      text = `${damageRoll.total ?? "?"} damage`;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #933: Rend damage failed:`, err?.message);
    return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text: "not resolved", tone: "neutral" }], gmLines: [`Rend failed (${err?.message}) -- apply ${action.label} damage by hand`] };
  }
  return { attacks: 0, strikeRecords: [], results: [{ targetId: target.id, text, tone: "success" }], gmLines: [] };
}

/** #978: a pf2e Modifier for an ability's own explicit penalty/bonus. */
function explicitModifier(slug, label, value, type) {
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier !== "function" || !value) return null;
  return new Modifier({ slug, label, modifier: value, type });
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
    await applyBasicSaveDamage(roll, outcome, creature);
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
  await applyBasicSaveDamage(roll, outcome, target);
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
    const action = picked[params.limbMode === "differentEach" ? i : 0];
    const variant = params.mapRule === "deferredIncrease" ? mapIncrement : mapIncrement + records.length;
    const outcome = (await rollAndApplyStrikeAtVariant(combat, combatant, target, action.slug, variant, penalty ? { modifiers: [penalty] } : null)) ?? null;
    records.push({ slug: action.slug, targetId: target.id, outcome });
    const row = results.get(target.id) ?? { targetId: target.id, outcomes: [] };
    row.outcomes.push(outcome);
    results.set(target.id, row);
  }
  const applied = [];
  const gmLines = [];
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
          results.push({ targetId: creature.id, text: `${params.save} DC ${params.dc}: no save result`, tone: "neutral" });
          gmLines.push(`${creature.name}: ${params.save} DC ${params.dc}: no save result -- resolve by hand`);
          continue;
        }
        const effect = await applyNpcAbilityDegree(combat, combatant, item, creature, params.degrees[outcome]);
        const failed = outcome === "failure" || outcome === "criticalFailure";
        results.push({
          targetId: creature.id,
          text: [SAVE_OUTCOME_TEXT[outcome], effect !== "no effect" ? effect : null].filter(Boolean).join(": "),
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
        if (combatant.actor?.getCondition?.("quickened")) {
          text.push("already quickened");
        } else {
          const turnState = getAgentTurnState(combat, combatant.id);
          const entry = { count: 1, restrictTo: [...buff.restrictTo], expiresAt: { round: combat.round ?? 0, turn: combat.turn ?? 0 } };
          await setAgentTurnState(combat, combatant.id, { ...turnState, extraActions: [...(turnState.extraActions ?? []), entry] });
          text.push(`gains an extra action for ${buff.restrictTo.join(" and ")} only`);
        }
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

const NPC_STRIKE_EXECUTORS = Object.freeze({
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
});
const NPC_STRIKE_MULTI_TARGET = new Set(["twoTargetStrikes", "singleRollMultiAC", "multiStrikeVariant", "eachInReach"]);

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
  const descriptor = item ? parseStrikePlusAbility(item) : null;
  if (!descriptor || descriptor.shape !== candidate.shape) return { performed: false };
  const targets = (candidate.targetIds ?? []).map((id) => resolveOpponentForTurn(combat, combatant, id));
  if (!targets.length || targets.some((t) => !t)) return { performed: false };
  await snapTokenToGrid(combatant.token, combat.scene?.grid?.size ?? 100);
  const key = candidate.targetIds.join(",");
  const options = npcStrikeOptions(combat, combatant, item, descriptor, combatantTargets(combat, combatant));
  if (!options.some((o) => o.targetIds.join(",") === key)) return { performed: false, reason: "not legal now" };

  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") {
    await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  }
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
    outcome = await run();
  } catch (err) {
    console.error(`${MODULE_ID} | #933: ${item.name} failed:`, err?.message);
    outcome = {
      attacks: 0,
      strikeRecords: [],
      results: targets.map((t) => ({ targetId: t.id, text: "not resolved", tone: "neutral" })),
      gmLines: [`${item.name} failed (${err?.message}) -- resolve by hand`],
    };
  }
  return {
    performed: true,
    attacks: outcome.attacks ?? 0,
    results: outcome.results ?? [],
    strikeRecords: outcome.strikeRecords ?? [],
    gmNote: outcome.gmLines?.length ? outcome.gmLines.join("\n") : null,
  };
}

/** #979: the optional `extras.onDamage(roll, outcome) -> boolean` hook of
 * rollAndApplyStrikeAtVariant: true means the caller already handled the
 * Strike's damage (it went to the target's armor) and the creature must not
 * take it as well. Any error means "not handled" -- the creature takes the
 * damage as normal. */
async function runOnDamageRedirect(extras, roll, outcome) {
  if (typeof extras?.onDamage !== "function") return false;
  try {
    return (await extras.onDamage(roll, outcome)) === true;
  } catch (err) {
    console.error(`${MODULE_ID} | #979: the damage redirect failed:`, err?.message);
    return false;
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
      applyDefeat: applyDefeatIfReducedToZero,
    });
    if (lines?.length && report) report.equipment = [...(report.equipment ?? []), ...lines];
  } catch (err) {
    console.error(`${MODULE_ID} | #979: passive equipment riders failed:`, err?.message);
  }
}

/** #1046: strips the compendium's "Effect: " prefix for rider text. */
function markedToggleLabel(item) {
  return String(item?.name ?? item?.slug ?? "effect").replace(/^Effect:\s*/, "");
}

/** #1046: GM-facing whisper for a toggle that could not be applied (the
 * action still runs, the effect's standing penalty then applies as RAW). */
async function defaultMarkedToggleGmNote(text) {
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
export async function withMarkedToggle(combat, combatant, target, action, run, deps = {}) {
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

/** Rolls one strike at a specific MAP `variantIndex` against `target` and
 * applies damage on a hit — the same dialog-suppression/roll/damage/
 * applyDamage sequence rollAndApplyStrike already uses, generalized to a
 * caller-chosen variant instead of always variants[0].
 * #931: `extras` (reaction Strikes only) adds roll options / modifiers to
 * the attack roll (Twisting Tail's -2) and `extras.report.pushed` reports a
 * successful push rider (Wing Rebuff's disruption). */
async function rollAndApplyStrikeAtVariant(
  combat,
  combatant,
  target,
  actionSlug,
  variantIndex,
  extras = null,
) {
  const strike = (combatant.actor?.system?.actions ?? []).find(
    (a) =>
      strikeUsable(a) &&
      (a.item?.slug ?? a.slug ?? a.label) === actionSlug,
  );
  if (!strike) return null;
  // #1083: see rollAndApplyStrike -- record only an attack that proceeds.
  if (readForces(combat)) await recordAttack(combat, combatant, target);

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    // #1046: the toggle spans the attack AND damage rolls (Nothing Personal's is a damage-domain toggle).
    const toggled = await withMarkedToggle(combat, combatant, target, "strike", () => withCoverBonus(combat, combatant, target, async () => {
      const targetRef = { document: target.token };
      const variant =
        strike.variants[Math.min(variantIndex, strike.variants.length - 1)];
      await variant.roll({
        target: targetRef,
        createMessage: true,
        ...(extras?.rollOptions?.length ? { options: [...extras.rollOptions] } : {}),
        ...(extras?.modifiers?.length ? { modifiers: [...extras.modifiers] } : {}),
      });
      // #976: see rollAndApplyStrike -- capture the attack message before
      // any rider can post a newer one.
      const attackMessage = game.messages.contents.at(-1);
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
      const outcome = await applyOtherTriggeredReactions(combat, combatant, target, attackMessage, acOutcome);
      const natural = naturalD20(attackMessage?.rolls?.[0]);
      const soundContext = strikeSoundContext(strike, target);
      playStrikeSound(outcome, soundContext);
      await postStrikeRiderReminder(combatant, strike, outcome);
      await resolveGrabRider(combatant, target, strike, outcome, combat);
      await resolveKnockdownRider(combatant, target, strike, outcome);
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
            const protection = await resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(finalRoll.total) || 0 }); // #962/#1386/#1030 (AI attacker, awaitable)
            await applyDamageWithProtection(target.actor, {
              damage: finalRoll,
              token: target.token,
              outcome,
              ...(shieldBlock ? { shieldBlockRequest: true } : {}),
            }, protection);
            await applyDefeatIfReducedToZero(target);
          }
          // See rollAndApplyStrike's identical comment -- the crit-spec
          // Note (#36) only ever lands on this damage message, not the
          // attack-roll one `outcome` came from.
          await postCriticalSpecializationReminder(combatant, outcome);
        }
        // #979: passive equipment riders (Destructive Strike, ...).
        await runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, dealtRoll, extras?.report, { shieldBlocked });
      }
      return outcome;
    }));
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
export async function applyBasicSaveDamage(damageRoll, outcome, target) {
  if (!damageRoll || outcome === "criticalSuccess") return;
  const scaled =
    outcome === "success"
      ? await damageRoll.alter(0.5, 0)
      : outcome === "criticalFailure"
        ? await damageRoll.alter(2, 0)
        : damageRoll; // failure: full damage, unscaled
  await target.actor.applyDamage({
    damage: scaled,
    token: target.token,
    outcome,
  });
  await applyDefeatIfReducedToZero(target);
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
        const roll = new DamageRollClass(formula);
        await roll.evaluate();
        if (kind === "attack") {
          const finalRoll = damageMultiplier != null ? await roll.alter(Math.max(damageMultiplier, 2), 0) : roll;
          await target.actor.applyDamage({ damage: finalRoll, token: target.token, outcome });
          await applyDefeatIfReducedToZero(target);
        } else {
          await applyBasicSaveDamage(roll, outcome, target);
        }
      }
    }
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
    await entry.cast(spell, { target: targetRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const intercepted = await interceptSpellCasting(combatant.combat, combatant, [target], spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
    const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted });
    playSpellSaveSound(outcome);
    const damageRoll = await spell.rollDamage?.({
      target: targetRef,
      outcome,
      createMessage: true,
    });
    await applyBasicSaveDamage(damageRoll, outcome, target);
    await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "save" }); // #1120
    await applyRedirectedSpell(combatant, intercepted, spell, save, dc); // #1021
    return outcome;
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
export async function castAreaSpellAndApplySaves(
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
    await entry.cast(spell, { createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const intercepted = await interceptSpellCasting(combatant.combat, combatant, targets, spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const targetRef = { document: target.token };
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted, area });
      playSpellSaveSound(outcome);
      const damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
      await applyBasicSaveDamage(damageRoll, outcome, target);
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
export async function castTierScalingAreaSpellAndApplySaves(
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
    await entry.cast(spell, { createMessage: true });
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
      playSpellSaveSound(outcome);
      if (outcome !== "criticalSuccess") {
        const roll = new DamageRollClass(formula);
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
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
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
export async function castAttackSpellAndApplyRoll(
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
    await entry.cast(spell, { target: targetRef, createMessage: true });
    await spell.rollAttack(null, 1, {
      target: target.actor,
      createMessage: true,
    });
    const attackMessage = game.messages.contents.at(-1);
    const outcome = attackMessage?.flags?.pf2e?.context?.outcome ?? null;
    playAttackSpellSound(outcome);
    // #976: a card only draws on a natural 20 crit / natural 1 fumble
    // (criticalCardKindFor). A 10+-margin crit still gets PF2e's own
    // baseline doubling below via `damageMultiplier = 1` (the #79
    // Math.max floor), just no card.
    const cardKind = criticalCardKindFor(
      outcome,
      naturalD20(attackMessage?.rolls?.[0]),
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
      const damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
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
        await target.actor.applyDamage({
          damage: finalRoll,
          token: target.token,
          outcome,
        });
        await applyDefeatIfReducedToZero(target);
        await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "attack", damageMultiplier }); // #1120
      }
    }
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

  const saveStat = target.actor?.saves?.[save];
  if (!saveStat) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
  });
  try {
    const targetRef = { document: target.token };
    await entry.cast(spell, { target: targetRef, createMessage: true });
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
      moduleConditionDepth++;
      try {
        await target.actor.increaseCondition(
          slug,
          value != null ? { value } : undefined,
        );
      } finally {
        moduleConditionDepth--;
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
    await entry.cast(spell, { target: primaryRef, createMessage: true });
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
      await applyBasicSaveDamage(damageRoll, outcome, target);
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
async function castHealSpellAndApply(combatant, target, spellId, entryId) {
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
    await entry.cast(spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage({
        damage: -healRoll.total,
        token: target.token,
      });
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
    await entry.cast(spell, { target: targetRef, createMessage: true });
    const effectDoc = await fromUuid(effectUuid);
    if (!effectDoc) return null;
    await target.actor.createEmbeddedDocuments("Item", [effectDoc.toObject()]);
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
async function castDualHealAndApply(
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
    await entry.cast(spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage({
        damage: -(healRoll.total + bonus),
        token: target.token,
      });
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
export async function castDualAreaAndApply(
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
    await entry.cast(spell, { createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    for (const target of harmTargets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const targetRef = { document: target.token };
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, area });
      playSpellSaveSound(outcome);
      const damageRoll = await spell.rollDamage?.({
        target: targetRef,
        outcome,
        createMessage: true,
      });
      await applyBasicSaveDamage(damageRoll, outcome, target);
      outcomes.push({ targetId: target.id, effect: "harm", outcome });
    }
    for (const target of healTargets) {
      const targetRef = { document: target.token };
      const healRoll = await spell.rollDamage?.({
        target: targetRef,
        createMessage: true,
      });
      if (healRoll?.total != null) {
        await target.actor.applyDamage({
          damage: -healRoll.total,
          token: target.token,
        });
      }
      outcomes.push({
        targetId: target.id,
        effect: "heal",
        healed: healRoll?.total ?? null,
      });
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
export async function castTargetCountSpellAndApply(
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
    await entry.cast(spell, { target: primaryRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    for (const target of targets) {
      const targetRef = { document: target.token };
      if (save) {
        const saveStat = target.actor?.saves?.[save];
        if (!saveStat) continue;
        const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell });
        playSpellSaveSound(outcome);
        const damageRoll = await spell.rollDamage?.({
          target: targetRef,
          outcome,
          createMessage: true,
        });
        await applyBasicSaveDamage(damageRoll, outcome, target);
        outcomes.push({ targetId: target.id, outcome });
      } else {
        const healRoll = await spell.rollDamage?.({
          target: targetRef,
          createMessage: true,
        });
        if (healRoll?.total != null) {
          await target.actor.applyDamage({
            damage: -healRoll.total,
            token: target.token,
          });
        }
        outcomes.push({ targetId: target.id, healed: healRoll?.total ?? null });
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
export async function castAutoHitAreaSpellAndApplyDamage(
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
    await entry.cast(spell, { createMessage: true });
    const DamageRollClass = CONFIG.Dice.rolls.find(
      (c) => c.name === "DamageRoll",
    );
    const outcomes = [];
    if (tier.noSave) {
      for (const target of targets) {
        const roll = new DamageRollClass(
          `(${tier.flatDamage})[${tier.damageType}]`,
        );
        await roll.evaluate();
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
        playSpellSaveSound(outcome);
        if (outcome !== "criticalSuccess") {
          const roll = new DamageRollClass(formula);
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
        const roll = new DamageRollClass(`(${damageFormula})[${damageType}]`);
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

/** #909: upper bound on waiting for a maneuver macro's callback. The
 * macro never returns its own promise and never calls `callback` when its
 * check can't be rolled at all (e.g. a CheckContextError for a missing
 * statistic, which it only reports via ui.notifications) -- without this,
 * that case would hang the agent's turn forever. */
const MANEUVER_CHECK_TIMEOUT_MS = 30000;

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
function runManeuverCheck(slug, combatant, target, { modifiers, skill, dc = null } = {}) {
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
      game.pf2e.actions[slug]({
        actors: [combatant.actor],
        target: () => ({ actor: target.actor, token: target.token }),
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
async function recordManeuverRiderExpiry(combat, entry) {
  const current = combat.getFlag(MODULE_ID, "maneuverRiderExpiry") ?? [];
  await combat.setFlag(MODULE_ID, "maneuverRiderExpiry", [...current, entry]);
}

/** #911: whether a tracked rider has run out at the combat's current
 * (round, turn). `untilRoundTurn` ("for 1 round": Terrified Retreat's
 * Fleeing) ends once that (round, turn) is reached or passed;
 * `afterRoundTurn` ("before the end of your turn": Sly Disarm's Off-Guard)
 * ends the moment the current (round, turn) differs from the granting one.
 * A malformed entry counts as expired so it never lingers. */
function maneuverRiderExpired(combat, expiry) {
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (expiry?.untilRoundTurn) {
    const { round: r, turn: t } = expiry.untilRoundTurn;
    return round > r || (round === r && turn >= t);
  }
  if (expiry?.afterRoundTurn) {
    const { round: r, turn: t } = expiry.afterRoundTurn;
    return round !== r || turn !== t;
  }
  return true;
}

/** #911: PF2e's Fleeing condition item carries no duration at all
 * (`duration: {unit: "unlimited"}`), and Sly Disarm's turn-limited
 * Off-Guard has no system-tracked duration either -- this module removes
 * both itself on turn/round change (module.mjs's updateCombat hook). GM
 * only, since that hook fires on every client. A removal that fails is
 * logged and the entry dropped; it never aborts the rest of the sweep. */
export async function sweepExpiredManeuverRiders(combat) {
  if (globalThis.game?.user && !game.user.isGM) return;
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

/** #987: whether combatant `c` attacked or cast a spell this round, read from
 * the AI action log (a human's turn is not logged, so it counts as no). */
function attackedOrCastThisTurn(combat, c) {
  const log = combat.getFlag?.(MODULE_ID, "agentLog");
  if (!Array.isArray(log)) return false;
  return log.some(
    (r) => r?.combatantId === c.id && r?.round === combat.round && /^(?:strike|cast|npcStrike|breathWeapon)/.test(String(r?.type ?? "")),
  );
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
    findCombatant: (card) => game.combats?.get?.(card.combatId)?.combatants?.find?.((x) => x.tokenId === card.tokenId || x.actor?.id === card.actorId) ?? null,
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

/** #1096: collaborators for the curse card (posting and the suppress button). */
function curseCardDeps() {
  return {
    createMessage: (data) => ChatMessage.create(data),
    playerOwnersOf: (actor) =>
      (game.users?.filter?.((u) => !u.isGM && actor?.testUserPermission?.(u, "OWNER")) ?? []).map((u) => u.id),
    gmIds: () => (game.users?.filter?.((u) => u.isGM) ?? []).map((u) => u.id),
  };
}

/** #1096: collaborators for removing a curse (announce, GM whisper). */
function curseGmDeps() {
  return { announce: (html) => ChatMessage.create({ content: html }), whisper: whisperGmContent };
}

/** #1096: the GM's counteract modifier and rank for "Counteract curse". */
async function promptCurseCounteract() {
  const DialogV2 = foundry.applications.api.DialogV2;
  const content =
    `<div class="form-group"><label>Counteract modifier</label><input type="number" name="modifier" value="0" step="1"></div>` +
    `<div class="form-group"><label>Counteract rank</label><input type="number" name="rank" value="1" min="0" step="1"></div>`;
  const result = await DialogV2.prompt({
    window: { title: "Counteract curse" },
    content,
    ok: {
      label: "Counteract",
      callback: (_event, button) => ({
        modifier: Number(button.form.elements.modifier.value),
        rank: Number(button.form.elements.rank.value),
      }),
    },
    rejectClose: false,
  });
  return result && Number.isFinite(result.modifier) && Number.isFinite(result.rank) ? result : null;
}

/** #1096: module.mjs's createChatMessage hook -- a PF2e counteract check aimed
 * at a cursed creature removes the curse when it beats it (active GM only). */
export async function runCounteractCurseMessage(message) {
  await handleCounteractMessage(message, {
    isActiveGm: isActiveGmClient,
    targetActors: async (msg, result) => {
      if (result.targetActorUuid) {
        const actor = await fromUuid(result.targetActorUuid);
        return actor ? [actor.actor ?? actor] : [];
      }
      // A spell's own Counteract button records no target: use the roller's targeted tokens.
      const author = game.users?.get?.(msg.author?.id ?? msg.author ?? msg.user?.id);
      return Array.from(author?.targets ?? [])
        .map((t) => t.actor)
        .filter(Boolean);
    },
    ...curseGmDeps(),
  });
}

/** #1096: module.mjs's refreshToken hook -- the curse's grayscale token filter. */
export function refreshCurseTokenFilter(token) {
  refreshTokenFilter(token);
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

/** #987: module.mjs's updateCombat hook -- the start of the current
 * combatant's turn (waste/restrict-actions outcomes). Active GM only. */
export async function runSaveOutcomeTurnStart(combat) {
  if (!isActiveGmClient()) return;
  const combatant = combat?.combatant;
  if (combatant) await saveOutcomeTurnStart(combat, combatant, saveOutcomeDeps());
}

/** #987: module.mjs's pf2e.endTurn hook -- air tracking and suffocation
 * checks. Active GM only. */
export async function runSaveOutcomeTurnEnd(combatant) {
  if (!isActiveGmClient()) return;
  const combat = combatant?.parent ?? combatant?.combat ?? null;
  if (combat) await saveOutcomeTurnEnd(combat, combatant, saveOutcomeDeps());
}

/** #1095: the actor (as a combatant when in combat) a breath-relevant chat
 * message is about: the victim of a critical hit, or the speaker of a save /
 * spell card. */
function resolveBreathSubject(c) {
  const tokenId = c.tokenId ?? null;
  let tokenDoc = null;
  if (c.tokenUuid && typeof fromUuidSync === "function") tokenDoc = fromUuidSync(c.tokenUuid);
  tokenDoc ??= tokenId ? game.scenes?.viewed?.tokens?.get?.(tokenId) ?? canvas?.scene?.tokens?.get?.(tokenId) : null;
  const combatant = tokenId ? game.combat?.combatants?.find?.((x) => x.tokenId === tokenId) : null;
  if (combatant?.actor) return combatant;
  const actor = tokenDoc?.actor ?? (c.actorId ? game.actors?.get?.(c.actorId) : null);
  return actor ? { actor, name: tokenDoc?.name ?? actor.name, token: tokenDoc } : null;
}

/** #1095: module.mjs's renderChatMessageHTML hook -- the GM's suffocation card buttons. */
export function bindSuffocationCardRender(message, html) {
  bindSuffocationCard(message, html, { isGm: () => game.user?.isGM === true, makeDeps: saveOutcomeDeps });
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

/** #920: true on the one client that should mutate state from a global
 * hook (the active GM), matching the #616/#943 gates. */
export function isActiveGmClient() {
  return game.users?.activeGM?.isSelf ?? game.user?.isGM ?? false;
}

/** #920: a best-effort GM whisper about an Antagonize floor; never throws. */
async function whisperAntagonize(text) {
  try {
    const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
    await whisperGmContent(`<p><strong>Antagonize:</strong> ${esc(text)}</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize report failed:`, err?.message);
  }
}

/** #920: the combatant in `combat` with id `id` (an EmbeddedCollection or a
 * plain array alike). */
function combatantById(combat, id) {
  return Array.from(combat?.combatants ?? []).find((c) => c.id === id) ?? null;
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
async function removeAntagonizeEntries(combat, frightened, ids, reason) {
  const actor = frightened?.actor;
  const map = readAntagonizeMap(actor);
  const removing = ids.filter((id) => Object.hasOwn(map, id));
  if (!removing.length) return;
  try {
    if (removing.length === Object.keys(map).length) {
      await actor.unsetFlag(MODULE_ID, "antagonize");
    } else {
      for (const id of removing) await actor.unsetFlag(MODULE_ID, `antagonize.${id}`);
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

/** #920: the frightened creature `frightened` used a hostile action against
 * the combatants `targetIds`; each of those that holds an Antagonize floor on
 * it loses that floor. Others' floors are untouched. */
export async function clearAntagonizeOnHostileAction(combat, frightened, targetIds) {
  try {
    await removeAntagonizeEntries(combat, frightened, targetIds ?? [], "it used a hostile action against them");
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize hostile-action clear failed:`, err?.message);
  }
}

/** #920: the combat holding a combatant for `tokenId`, and that combatant. */
function findCombatantByTokenId(tokenId) {
  if (!tokenId) return null;
  for (const combat of game.combats?.contents ?? []) {
    const combatant = Array.from(combat.combatants ?? []).find((c) => c.tokenId === tokenId);
    if (combatant) return { combat, combatant };
  }
  return null;
}

/** The trailing token-document id of a token UUID ("Scene.<id>.Token.<id>"),
 * which is what `Combatant#tokenId` carries. */
function tokenIdFromUuid(uuid) {
  return typeof uuid === "string" && uuid ? uuid.split(".").pop() : null;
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
    const found = findCombatantByTokenId(message.speaker?.token);
    if (!found) return;
    const targetTokenId = tokenIdFromUuid(context.target?.token);
    const target = Array.from(found.combat.combatants ?? []).find((c) => c.tokenId === targetTokenId);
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
    if (context.type === "saving-throw") {
      actorTokenId = tokenIdFromUuid(context.origin?.token);
      victimTokenId = message.speaker?.token;
    } else if (isHostileCheckContext(context)) {
      actorTokenId = message.speaker?.token;
      victimTokenId = tokenIdFromUuid(context.target?.token);
    } else {
      return;
    }
    if (!actorTokenId || !victimTokenId || actorTokenId === victimTokenId) return;
    const found = findCombatantByTokenId(actorTokenId);
    if (!found) return;
    const victim = Array.from(found.combat.combatants ?? []).find((c) => c.tokenId === victimTokenId);
    if (!victim) return;
    await clearAntagonizeOnHostileAction(found.combat, found.combatant, [victim.id]);
  } catch (err) {
    console.error(`${MODULE_ID} | #920: Antagonize hostile-action handler failed:`, err?.message);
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
      if (!combatant.actor.getCondition?.("frightened")) {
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
    await actor.unsetFlag(MODULE_ID, "antagonize");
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
      await actor.unsetFlag(MODULE_ID, "antagonize");
    } catch (err) {
      console.error(`${MODULE_ID} | #920: clearing Antagonize floors at combat end failed:`, err?.message);
    }
  }
}

/** #915: an NPC ability's "temporarily immune ... for N" window, as a
 * game-clock (worldTime) timestamp keyed by ability item then target --
 * the same shape #909's demoralizeImmunity uses. 0 when never recorded. */
export function getNpcAbilityImmunityUntil(combat, itemId, targetId) {
  return combat.getFlag(MODULE_ID, "npcAbilityImmunity")?.[itemId]?.[targetId] ?? 0;
}

export async function setNpcAbilityImmunityUntil(combat, itemId, targetId, worldTimeExpiry) {
  const current = combat.getFlag(MODULE_ID, "npcAbilityImmunity") ?? {};
  await combat.setFlag(MODULE_ID, "npcAbilityImmunity", {
    ...current,
    [itemId]: { ...(current[itemId] ?? {}), [targetId]: worldTimeExpiry },
  });
}

/** #915: tracks a condition an NPC ability applied with a duration, for
 * sweepExpiredNpcAbilityConditions. A sibling of #911's
 * recordManeuverRiderExpiry under its own flag (same entry/expiry shapes),
 * plus `expiresAtWorldTime` for the end-of-combat settle. */
export async function recordNpcAbilityExpiry(combat, entry) {
  const current = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
  await combat.setFlag(MODULE_ID, "npcAbilityExpiry", [...current, entry]);
}

async function removeTrackedCondition(combat, entry) {
  if (!entry?.targetId || !entry?.conditionSlug) return;
  try {
    const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry.targetId);
    await target?.actor?.decreaseCondition?.(entry.conditionSlug, { forceRemove: true });
  } catch (err) {
    console.error(`${MODULE_ID} | #915: removing expired ${entry.conditionSlug} failed:`, err.message);
  }
}

/** #915: removes NPC-ability conditions whose duration ran out at this
 * (round, turn) -- PF2e condition items carry no duration of their own, so
 * the module removes them, exactly as #911 does for maneuver riders
 * (module.mjs's updateCombat hook, GM only). A failed removal is logged and
 * its entry dropped; it never aborts the rest of the sweep. */
export async function sweepExpiredNpcAbilityConditions(combat) {
  if (globalThis.game?.user && !game.user.isGM) return;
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

/** #933: whether the target of a tracked `whileCondition` entry no longer
 * carries that condition (Gnaw's Slowed ends once Sickened is gone). A
 * target that left the combat counts as expired. */
function whileConditionEnded(combat, entry) {
  const target = Array.from(combat.combatants ?? []).find((c) => c.id === entry?.targetId);
  if (!target?.actor) return true;
  return !Array.from(target.actor.conditions ?? []).some((c) => c?.slug === entry.expiry.whileCondition);
}

function npcAbilityConditionExpired(combat, entry) {
  if (entry?.expiry?.whileCondition) return whileConditionEnded(combat, entry);
  return maneuverRiderExpired(combat, entry?.expiry);
}

function remainingTimeLabel(seconds) {
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} minutes`;
  return `${Math.max(1, Math.ceil(seconds))} seconds`;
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
      return `<li>${escLinked(name)}: ${escLinked(entry.conditionSlug)} (while ${escLinked(entry.expiry.whileCondition)}${entry.source ? `, ${escLinked(entry.source)}` : ""})</li>`;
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

/** #909: Disarm's critical success -- "the item falls to the ground in the
 * target's space": the target's first held item stops being held. */
async function dropHeldItem(actor) {
  const item = Array.from(actor?.items ?? []).find(
    (i) => i?.system?.equipped?.carryType === "held",
  );
  if (!item) return null;
  await item.update({
    "system.equipped.carryType": "dropped",
    "system.equipped.handsHeld": 0,
  });
  return item;
}

/** PF2e RAW outcome table for the five basic maneuvers, verbatim from the
 * installed system's lang/action-en.json (see this feature's spec) -- none
 * of the five macros auto-apply their own outcome, so every effect here is
 * applied by hand, mirroring dungeon-strike-riders.mjs's
 * applyConditionOnSuccess precedent. Returns a short description for the
 * GM whisper. */
async function applyManeuverOutcome(slug, combat, combatant, target, outcome, skillUsed = MANEUVER_DEFS[slug]?.skill) {
  const base = await applyBaseManeuverOutcome(slug, combat, combatant, target, outcome);
  // #911: feat riders land after (and never undo) the base RAW outcome.
  const riders = await applyManeuverRiders(combat, combatant, target, slug, outcome, skillUsed);
  // #979: Rust also triggers on a successful Disarm.
  if (slug === "disarm") {
    const lines = await applyPassiveEquipmentRiders(combat, combatant, target, outcome, { trigger: "disarm" }).catch(() => []);
    riders.push(...lines);
  }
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
      await applyDefeatIfReducedToZero(target);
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
      await recordGrab(combat, combatant, target);
      return "target is Restrained";
    }
    if (outcome === "success") {
      await target.actor.increaseCondition("grabbed");
      await recordGrab(combat, combatant, target);
      return "target is Grabbed";
    }
  } else if (slug === "disarm") {
    if (outcome === "criticalSuccess") {
      const item = await dropHeldItem(target.actor);
      return item ? `${item.name} falls to the ground` : "target holds nothing to drop";
    }
    if (outcome === "success") {
      const effect = await fromUuid("Compendium.pf2e.other-effects.Item.PuDS0DEq0CnaSIFV");
      if (effect) await target.actor.createEmbeddedDocuments("Item", [effect.toObject()]);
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
        await applyDefeatIfReducedToZero(target);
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

const MANEUVER_RIDER_FEAT_NAMES = Object.freeze({
  crushingGrabDamage: "Crushing Grab",
  slyDisarmOffGuard: "Sly Disarm",
  terrifiedRetreatFleeing: "Terrified Retreat",
});

/** #940: whether `item` carries `trait` -- a real PF2e item exposes a
 * `traits` Set; a plain data object only `system.traits.value`. */
function itemHasTrait(item, trait) {
  if (typeof item?.traits?.has === "function") return item.traits.has(trait);
  return (item?.system?.traits?.value ?? []).includes(trait);
}

/** #940: the weapon the system's own maneuver macro will treat as the one
 * used for maneuver `slug`, or null for an unarmed/free-hand maneuver.
 * Mirrors ActionMacroHelpers.getBestEquippedItemForAction (private to the
 * system, so not callable from here): a character's ready strike actions
 * whose item has the trait (Trip also accepts `ranged-trip`), an NPC's
 * equipped weapons with it; on a tie the first wins. The system breaks
 * ties by weapon potency bonus; the potency rune is the stand-in here. */
function findManeuverWeapon(actor, slug) {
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
function computeManeuverMapModifier(actor, slug, mapIncrement) {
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

/** #919: whether `actor` has panache -- the PF2e system tracks it as the
 * `effect-panache` effect item (confirmed live). Unreadable data reads as
 * no panache, never the more favorable value. */
function actorHasPanache(actor) {
  try {
    return Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.slug === "effect-panache");
  } catch {
    return false;
  }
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
  const result = await applyManeuverOutcome(
    candidate.slug,
    combat,
    combatant,
    target,
    outcome,
    candidate.skill ?? MANEUVER_DEFS[candidate.slug]?.skill,
  );
  return { outcome, text: result };
}

/** #910: the action/feat item a feat candidate names, or null. */
function findFeatItem(actor, itemId) {
  return (
    [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? [])].find(
      (i) => i.id === itemId,
    ) ?? null
  );
}

/** #910: the source for `effect` applied by `combatant`'s own `item` to
 * itself, the way the system's apply-effect chat button builds it: the
 * effect's source merged with an origin context (actor/token/item uuids, the
 * item's origin roll options), the actor itself as target, and only the
 * action traits that are valid effect traits. #914: tagged agent-created
 * for cleanupAgentSelfEffects. Shared by #934's NPC self-effects. */
function agentSelfEffectSource(combatant, item, effect, target = combatant) {
  const actor = combatant.actor;
  const tokenUuid = combatant.token?.uuid ?? null;
  const effectTraits = CONFIG.PF2E?.effectTraits ?? {};
  const traits = (item.system.traits?.value ?? []).filter((t) => t in effectTraits);
  return foundry.utils.mergeObject(effect.toObject(), {
    _id: null,
    flags: { [MODULE_ID]: { agentSelfEffect: true } },
    system: {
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
  });
}

/** #910: applies a self-effect action (stance/Rage) the way the installed
 * PF2e system's own chat-card button does (ChatLogPF2e#onClickApplyEffect,
 * a UI handler with no public API): the linked effect's source merged
 * with an origin context (actor/token/item uuids, the item's origin roll
 * options), the actor itself as target, and only the action traits that
 * are valid effect traits. The new effect is created first; only then is
 * a replaced stance removed, the usage card posted and the item's
 * frequency spent (mirroring createUseActionMessage), so a failed creation
 * leaves no side effects. Returns `{ performed, attacks }`. */
async function executeSelfEffectFeat(combatant, candidate) {
  const actor = combatant.actor;
  const item = findFeatItem(actor, candidate.itemId);
  const uuid = item?.system?.selfEffect?.uuid;
  if (!uuid) return { performed: false };
  const effect = await fromUuid(uuid);
  if (typeof effect?.toObject !== "function") return { performed: false };

  let source = agentSelfEffectSource(combatant, item, effect);
  // #991: a choice/Off-Guard-grant feat re-validates its pick against the
  // live actor and bakes it into the source so the system never prompts; a
  // stale pick, or a pick on any other feat, fails with nothing spent.
  const choiceConfig = CHOICE_EFFECT_ALLOWLIST[item.slug];
  if (candidate.choice && !choiceConfig) return { performed: false };
  if (choiceConfig) {
    if (isUnsafeChoiceEffect(source.system?.rules, source.system?.duration, choiceConfig)) return { performed: false };
    if (choiceConfig.requiresRaging && !actorIsRaging(actor)) return { performed: false };
    source = applyChoice(source, actor, candidate.choice, localizeKey);
    if (!source) return { performed: false };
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
  if (item.system.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
  return { performed: true, attacks: 0, effectName: effect.name ?? item.name };
}

/** #934: an npcSelf effect ability (selfEffectAction / linkedEffectSelf):
 * the linked effect applied to the monster exactly as executeSelfEffectFeat
 * applies a character's (agentSelfEffectSource), created first so a failed
 * creation spends nothing. RAW: entering a stance ends the one you were in. */
async function applyNpcSelfEffect(combatant, item, descriptor) {
  const actor = combatant.actor;
  const effect = await fromUuid(descriptor.params.effectUuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  const isStance = (item.system?.traits?.value ?? []).includes("stance");
  const previousStance = isStance ? await findActiveStanceEffectId(actor) : null;
  try {
    await actor.createEmbeddedDocuments("Item", [agentSelfEffectSource(combatant, item, effect)]);
  } catch (err) {
    console.error(`#934: applying ${item.name}'s effect failed:`, err.message);
    return { performed: false };
  }
  if (previousStance) {
    try {
      await actor.deleteEmbeddedDocuments("Item", [previousStance]);
    } catch (err) {
      console.error("#934: removing the previous stance effect failed:", err.message);
    }
  }
  return { performed: true, text: `gains ${effect.name ?? item.name}`, tone: "success" };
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
async function applyNpcAllyEffect(combat, combatant, item, descriptor, candidate) {
  const effect = await fromUuid(descriptor.params.effectUuid);
  if (typeof effect?.toObject !== "function") return { performed: false };
  let targets = resolveAllyBuffTargets(combat, combatant, descriptor, item, effect.slug);
  if (descriptor.family === "allyEffectSingle") targets = targets.filter((t) => t.id === candidate.targetId);
  if (!targets.length) return { performed: false };
  const given = [];
  const failed = [];
  for (const target of targets) {
    try {
      await target.actor.createEmbeddedDocuments("Item", [agentSelfEffectSource(combatant, item, effect, target)]);
      given.push(target);
    } catch (err) {
      failed.push(target);
      console.error(`#981: applying ${item.name}'s effect to ${target.name ?? target.id} failed:`, err.message);
    }
  }
  if (!given.length) return { performed: false };
  const names = (list) => list.map((t) => t.name ?? t.actor?.name ?? t.id).join(", ");
  return {
    performed: true,
    text: `gives ${effect.name ?? item.name} to ${names(given)}`,
    tone: "success",
    ...(failed.length ? { gmNote: `${item.name}: could not apply ${effect.name ?? "the effect"} to ${names(failed)}.` } : {}),
  };
}

/** #934: an npcSelf heal: rolls the ability's own formula (posted to chat)
 * and applies it as healing through the system's own `applyDamage` with a
 * negative amount -- the confirmed-live shape #132's castHealSpellAndApply
 * uses; the system clamps at maximum HP and applies healing-received
 * modifiers. Reports what was actually regained. */
async function applyNpcSelfHeal(combatant, item, descriptor, { target = combatant } = {}) {
  const actor = combatant.actor;
  const targetActor = target.actor;
  const before = targetActor.system?.attributes?.hp?.value;
  const max = targetActor.system?.attributes?.hp?.max;
  let total;
  try {
    const roll = await new Roll(descriptor.params.formula, actor.getRollData?.() ?? {}).evaluate();
    total = roll.total;
    try {
      await roll.toMessage?.({
        speaker: typeof ChatMessage?.getSpeaker === "function" ? ChatMessage.getSpeaker({ actor, token: combatant.token }) : undefined,
        flavor: `${item.name}: healing`,
      });
    } catch (err) {
      console.warn(`#934: posting ${item.name}'s healing roll failed:`, err.message);
    }
    await targetActor.applyDamage({ damage: -total, token: target.token });
  } catch (err) {
    console.error(`#934: applying ${item.name}'s healing failed:`, err.message);
    return { performed: false };
  }
  const after = targetActor.system?.attributes?.hp?.value;
  const healed =
    typeof before === "number" && typeof after === "number" && after !== before
      ? Math.max(0, after - before)
      : Math.max(0, Math.min(total, (typeof max === "number" ? max : Infinity) - (before ?? 0)));
  return { performed: true, healed, text: `heals ${healed} HP`, tone: healed > 0 ? "success" : "neutral", target };
}

/** #1056: an allyHeal npcSelf (Dero Medicine). The target is re-resolved from
 * the live board (stale/immune/out of reach -> nothing spent); the heal rolls
 * and applies first, then the linked rider effect is created on the target
 * (origin = the acting NPC; its own 1-hour duration keeps it past combat-end
 * cleanup, which only removes unlimited-duration effects) and the
 * `abilityImmunity` flag is written whether or not the effect landed. A
 * failed effect creation leaves the heal in place and returns a GM note. */
async function applyNpcAllyHeal(combat, combatant, item, descriptor, candidate) {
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
      await target.actor.createEmbeddedDocuments("Item", [agentSelfEffectSource(combatant, item, effect, target)]);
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
      await c.actor.applyDamage({ damage: -total, token: c.token });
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

/** #1062: Collect Brain, step one: re-validates the corpse (still present,
 * within the window and reach, not collected from, no brain held, an empty
 * blister), records the held brain and marks the corpse consumed. No heal. */
async function applyNpcCollectBrain(combat, combatant, item, descriptor, candidate) {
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

/** #1062: Collect Brain, step two (Secure Brain, the Interact): needs the held
 * brain and an empty blister; heals (when the ability heals) before any state
 * changes, then fills the blister, clears the held brain and refreshes
 * Stupefied. */
async function applyNpcSecureBrain(combatant, item, descriptor) {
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
    if (typeof token.move === "function") await token.move({ x: resolved.destination.x, y: resolved.destination.y, action: "displace" });
    else await token.update({ x: resolved.destination.x, y: resolved.destination.y }, { teleport: true });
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

const nameOfCombatantId = (combat, id) => (combat.combatants ?? []).find((c) => c.id === id)?.name ?? id;

/** A degree of success (0-3) of `total` against `dc`, shifted by a natural 20/1. */
function degreeVsDc(total, dc, natural) {
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total <= dc - 10 ? 0 : 1;
  if (natural === 20) degree = Math.min(3, degree + 1);
  else if (natural === 1) degree = Math.max(0, degree - 1);
  return degree;
}

/** #1063: Ravenous Repast -- the jaws Strike against the corpse (a direct
 * attack roll against its AC; no executor attacks a non-combatant), the flat
 * check, the transformation on success. The corpse is always spent and the
 * action/frequency are spent by the caller (a failed flat check still costs
 * them). The Strike's hit does not gate the flat check. */
async function applyNpcCorpseStrikeTransform(combat, combatant, item, descriptor, candidate) {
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

/** #1063: Font of Death, step one -- re-validates the corpse and that no
 * infusion is live, then records the infusion on the actor and the corpse. */
async function applyNpcInfuseCorpse(combat, combatant, item, descriptor, candidate) {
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

const SOUL_DRAINED_FLAG = "soulDrained";
// Fallback soul-return window (Drain Soul states 100 ft and 1 minute) for a
// record written without one.
const SOUL_RETURN_FEET = 100;
const SOUL_RETURN_SECONDS = 60;
/** PF2e: a creature dies when its dying value reaches 4 minus its doomed
 * value (pf2e.mjs prepareDerivedData: `dying.max = 4 - doomed.value`; the
 * Doomed condition text: "die upon reaching dying 3 instead of dying 4" at
 * Doomed 1). The installed system (8.5.0) does NOT turn a raised Doomed into
 * death by itself -- `ActorPF2e#isDead` only reads the dead status or 0 HP
 * without dying/unconscious -- so Drain Soul checks the threshold after the
 * increases and kills through killCombatant. */
const DYING_DEATH_VALUE = 4;
const DOOMED_MAX = 4;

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

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th")}`;

/** Posts `content` publicly and whispers the same to the GM; never throws. */
async function announceAndWhisper(content, gmContent = content) {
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

/** Whether `target`'s side is hostile to the soul eater (a party member always is). */
function isOpponentTarget(combat, combatant, target) {
  return target.actor?.type === "character" || combatantOpponents(combat, combatant).some((c) => c.id === target.id);
}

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


const SOUL_RETURN_DONE_FLAG = "soulReturnDone";

/** Restores one drained creature: its dead state is removed, Doomed dropped,
 * and it is left Unconscious and dying 1. A party member's Dead status is
 * toggled off (the system never reverses it on its own); an NPC goes back
 * through `Combatant#toggleDefeated({to:false})` -- which toggles the Dead
 * overlay as well (pf2e.mjs CombatantPF2e#toggleDefeated) -- and loses its
 * corpse record. Dying 1 is `increaseCondition("dying")` on a cleared Dying
 * (the system cascades the rest). */
async function restoreDrainedSoul(combat, token) {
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
  if (!actor.getCondition?.("unconscious")) await actor.increaseCondition("unconscious");
  for (const doc of [token, actor]) await doc?.unsetFlag?.(MODULE_ID, SOUL_DRAINED_FLAG);
}

/**
 * #1064: at the soul eater's defeat, every creature it drained (`soulDrained.by`
 * is its combatant id) that died no more than a minute ago and lies within 100
 * ft of it comes back to life, announced publicly. Once per soul eater (a guard
 * flag); a removed or unrestorable token is skipped without stopping the rest.
 * Resolves to the restored names.
 */
export async function returnDrainedSouls(combat, soulEater) {
  const actor = soulEater?.actor;
  if (!actor || !combat || actor.getFlag?.(MODULE_ID, SOUL_RETURN_DONE_FLAG)) return [];
  try {
    await actor.setFlag?.(MODULE_ID, SOUL_RETURN_DONE_FLAG, true);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1064: writing the soul-return guard failed:`, err?.message);
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const records = [];
  for (const token of Array.from(combat.scene?.tokens ?? [])) {
    if (token.id === soulEater.token?.id) continue;
    const soulDrained = token.getFlag?.(MODULE_ID, SOUL_DRAINED_FLAG) ?? token.actor?.getFlag?.(MODULE_ID, SOUL_DRAINED_FLAG);
    if (soulDrained) records.push({ token, soulDrained, position: { x: token.x, y: token.y, width: token.width, height: token.height } });
  }
  if (!records.length || !soulEater.token) return [];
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


const SOUL_TRAPPED_FLAG = "soulTrapped";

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

/** #1063: drops every live infusion on the combat's actors (combat end). */
export async function clearInfusedCorpses(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const raw = combatant?.actor?.getFlag?.(MODULE_ID, INFUSED_FLAG);
    if (raw) await clearInfusion(combatant.actor, combat.scene, raw.tokenId);
  }
}

/** #1062: drops every held brain on the combat's actors (combat end). */
export async function clearBrainHeld(combat) {
  for (const combatant of combat?.combatants ?? []) await clearHeldBrain(combatant?.actor);
}

/** #934: executes an npcSelf candidate. The item is re-read and re-parsed
 * (it may have changed since the vocabulary was built); a stale or spent
 * one returns `{performed: false}` (nothing spent). After the effect/heal
 * succeeds: the usage card is posted, a frequency use spent, the ability's
 * own recharge recorded, and a recharge its text puts on ANOTHER of the
 * creature's abilities (the voidglutton's Feed on Fear -> Consume Light)
 * recorded in the same shared store every NPC category checks. */
export async function executeNpcSelfCandidate(combat, combatant, candidate) {
  // #984: a prose-table ability has its own executor (npc-prose-execute.mjs).
  if (candidate.family === "prose") return executeNpcProseCandidate(combat, combatant, candidate, await proseDeps());
  const actor = combatant?.actor;
  const item = actorActionItems(actor).find((i) => i.id === candidate.itemId);
  if (!item) return { performed: false };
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

  // #1064: the dying-creature abilities spend no item frequency (Trap Soul's is
  // per gem, tracked on a flag) and have no recharge; they post the usage card.
  if (descriptor.family === "dyingDrain" || descriptor.family === "dyingTrap") {
    const dyingResult = descriptor.family === "dyingDrain"
      ? await applyNpcDrainSoul(combat, combatant, item, descriptor, candidate)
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

  let result;
  if (descriptor.family === "selfHeal") result = await applyNpcSelfHeal(combatant, item, descriptor);
  else if (descriptor.family === "corpseCollect") result = await applyNpcCollectBrain(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseStrikeTransform") result = await applyNpcCorpseStrikeTransform(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseInfuse") result = await applyNpcInfuseCorpse(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "corpseMoveBlast") result = await applyNpcCorpseMoveBlast(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "allyHeal") result = await applyNpcAllyHeal(combat, combatant, item, descriptor, candidate);
  else if (descriptor.family === "areaHeal") result = await applyNpcAreaHeal(combat, combatant, item, descriptor, candidate);
  else if (ALLY_BUFF_FAMILIES.has(descriptor.family)) result = await applyNpcAllyEffect(combat, combatant, item, descriptor, candidate);
  else result = await applyNpcSelfEffect(combatant, item, descriptor);
  if (!result.performed) return result;

  if (corpse) {
    // #982: the corpse is spent for this (eater, ability); the loot is untouched.
    // #1065: a party character's corpse gets the shared PC announcements.
    const consumed = await recordCorpseConsumed(combat, combatant, corpse, actionItemSlug(item), item.name);
    if (consumed.gmNote) result = { ...result, gmNote: consumed.gmNote };
    if (!consumed.announced) {
      try {
        const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
        await ChatMessage.create({ content: `${esc(combatant.name ?? combatant.actor?.name ?? "A creature")} devours part of the ${esc(corpse.record.name)} corpse.` });
      } catch (err) {
        console.warn("#982: announcing the corpse feeding failed:", err.message);
      }
    }
  }

  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#934: posting ${item.name}'s usage card failed:`, err.message);
  }
  if (item.system.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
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

/** The Foundry-owned helpers the prose-ability files take by injection. */
async function proseDeps() {
  return {
    table: await loadProseAbilityTable(),
    actorActionItems,
    actionItemSlug,
    isAbilityRecharged,
    record: recordNpcAbilityExpiry,
    endOfNextTurn: endOfTargetsNextTurn,
    createTimedEffectFromRules,
    // #1077: transformations.
    loadFormBase: async ({ pack, name }) => {
      const p = game.packs?.get?.(pack);
      const entry = Array.from((await p?.getIndex?.()) ?? []).find((e) => e.name === name);
      const doc = entry ? await p.getDocument(entry._id) : null;
      return typeof doc?.toObject === "function" ? doc.toObject() : null;
    },
    createLinkedEffect: (combatant, item, uuid) =>
      applyBestiaryEffect(combatant, item, combatant, uuid.replace(/^.*\.Item\./, ""), { flags: { [MODULE_ID]: { agentSelfEffect: true } } }),
    announce: (content) => ChatMessage.create({ content: foundry.utils.escapeHTML?.(content) ?? content }),
  };
}

/** #1077: module.mjs's `deleteItem` hook -- a form effect that expired or was deleted ends the form. Active GM only. */
export async function handleFormEffectDeleted(item) {
  if (!isActiveGmClient()) return;
  await onFormEffectDeleted(item, await proseDeps());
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

/** #984: combat-end -- every prose toggle still on is turned off. */
export async function endProseTogglesAtCombatEnd(combat) {
  const deps = await proseDeps();
  await endProseToggles(combat, deps);
  await endForms(combat, deps); // #1077
}

// --- #983: NPC summon/conjure execution ------------------------------------

/** Depth counter: a summon sweep's own deletions fire updateCombat (the turn
 * index shifts); module.mjs's hook ignores those while this is above 0 so the
 * current combatant isn't handed a second turn. */
let summonRemovalDepth = 0;
export function isSummonRemovalRunning() {
  return summonRemovalDepth > 0;
}

const escHtml = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);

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

/** #1069: dismounts the rider of every steed combatant in `minions` (never
 * throws; a non-steed minion is skipped). The steed's own token doesn't block
 * the landing -- it is going away. */
async function dismountRidersOf(combat, minions, reason) {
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

/** The minion combatants (live or not yet cleaned up) a summoner has from one
 * ability item, optionally excluding some combatant ids. */
function summonsOfItem(combat, summonerCombatantId, itemId, exceptIds = []) {
  return minionCombatantsOf(combat, summonerCombatantId).filter(
    (c) => summonRecordOf(c)?.itemId === itemId && !exceptIds.includes(c.id),
  );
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

/** Whether a summoner is gone for good: defeated, or at 0 HP though nothing
 * flagged it defeated (a damage path this module doesn't automate -- #476). */
function summonerIsGone(summoner) {
  if (!summoner) return true;
  if (summoner.isDefeated) return true;
  const hp = summoner.actor?.system?.attributes?.hp?.value;
  return typeof hp === "number" && hp <= 0;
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
    if (!game.user?.isGM || !isModuleCombat(combat)) return;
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

async function announceSummon(combat, html) {
  try {
    await ChatMessage.create({ content: html });
  } catch (err) {
    console.warn(`${MODULE_ID} | #983: posting a summon announcement failed:`, err?.message);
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
        disposition: combatant.token?.disposition ?? -1,
        summonerCombatantId: combatant.id,
        summonerActorUuid: combatant.actor.uuid ?? null,
        itemId: item.id,
        kind: "creature",
        expiresAtWorldTime: duration.seconds ? worldTime + duration.seconds : null,
        persistsUntil: duration.persistsUntil,
        summonerInitiative: typeof combatant.initiative === "number" ? combatant.initiative : null,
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
        disposition: combatant.token?.disposition ?? -1,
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

/** #983: a conjured-object ability: the reviewed definition is recorded as
 * state on the actor (the bikkhasura's "Spirit Blade" Strike is already on its
 * sheet) with the dispel rule reported to the GM. */
async function applyConjuredObjects(combat, combatant, item, descriptor) {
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
async function executeTargetedSelfEffectFeat(combat, combatant, candidate) {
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
  if (config.requiresSight && !hasLineOfSight(combat, combatant.token, target.token)) return { performed: false };
  if (config.rangeFeet != null) {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    if (!(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= config.rangeFeet)) return { performed: false };
  }
  if (config.targetNotMindless && (target.actor?.system?.traits?.value ?? []).includes("mindless")) return { performed: false };
  if (config.needsHearing && actorHasCondition(actor, "deafened")) return { performed: false };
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
        actor.perception.roll({ dc: { value: dc }, createMessage: true, skipDialog: true }),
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
  if (item.system.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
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
  await sweepOrphanedGrantedConditions(combat);
}

/** #991: after the effect cleanup, deletes any condition on a combat actor
 * whose `flags.pf2e.grantedBy` names an item that no longer exists on THAT
 * SAME actor (Come and Get Me's Off-Guard outliving its effect). The system
 * normally deletes granted items with their granter; this is the safety net
 * for when that didn't happen. Conditions only -- Off-Guard is the one
 * GrantItem this module introduces; scoped per actor, never cross-actor; an
 * error on one actor never blocks the rest. */
export async function sweepOrphanedGrantedConditions(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant?.actor;
    if (!actor) continue;
    try {
      const items = Array.from(actor.items ?? []);
      const ids = new Set(items.map((i) => i.id));
      const orphans = items.filter((i) => {
        const grantedBy = i.flags?.pf2e?.grantedBy?.id;
        return i.type === "condition" && typeof grantedBy === "string" && grantedBy && !ids.has(grantedBy);
      });
      if (!orphans.length) continue;
      console.debug(`#991: removing orphaned granted ${orphans.map((i) => i.name).join(", ")} from ${actor.name}`);
      await actor.deleteEmbeddedDocuments("Item", orphans.map((i) => i.id));
    } catch (err) {
      console.error(`#991: orphaned granted-item sweep failed on ${actor?.name}:`, err.message);
    }
  }
}

async function cleanupAgentSelfEffectsPass(combat) {
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant?.actor;
    if (!actor) continue;
    const toRemove = (actor.itemTypes?.effect ?? []).filter(
      (e) =>
        e.flags?.[MODULE_ID]?.agentSelfEffect === true &&
        // #1096: an unlimited curse (Curse of Darkness) outlives the fight.
        !isUnlimitedCurse(e) &&
        (e.system?.duration?.unit === "unlimited" ||
          !!e.flags?.[MODULE_ID]?.markTargetTokenUuid ||
          // #991: Come and Get Me ends with the rage, so with the encounter.
          e.flags?.[MODULE_ID]?.endsWithCombat === true ||
          // #1118: a creature removed from play returns when the encounter ends.
          !!e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG]),
    );
    if (!toRemove.length) continue;
    markModuleDeletion(toRemove.map((e) => e.id)); // #1095: not an air-effect expiry
    // #1118: show the tokens again first (the delete hook is idempotent with this).
    await restoreFromPlay(actor, removedFromPlayDeps, { markers: toRemove.map((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG]).filter(Boolean) });
    try {
      await actor.deleteEmbeddedDocuments("Item", toRemove.map((e) => e.id));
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

/** #946: removes every agent-created mark (tagged both `agentSelfEffect`
 * and `markTargetTokenUuid`) bound to `tokenUuid`, on every combatant of
 * `combat` -- the marked creature was defeated or left the combat, which
 * ends the mark by the feats' own text (Duelist's Challenge "until it's
 * defeated, it flees from the encounter, or the encounter ends"). A failed
 * removal is logged and reported to the GM, never thrown; one combatant's
 * failure never blocks another's. */
export async function removeMarksTargeting(combat, tokenUuid) {
  if (!tokenUuid) return;
  for (const combatant of combat?.combatants ?? []) {
    const actor = combatant?.actor;
    if (!actor) continue;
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
  armAgentTimeout(combat, combatant);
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

const TARGETED_ATTACK_TEXT = Object.freeze({
  criticalSuccess: "critical hit",
  success: "hit",
  failure: "miss",
  criticalFailure: "critical miss",
});

function hitPointsOf(actor) {
  const hp = actor?.system?.attributes?.hp;
  return (Number(hp?.value) || 0) + (Number(hp?.temp) || 0);
}

/** #947: spends a used targeted feat's frequency and posts its card (the
 * system's own usage message). */
async function spendTargetedFeatUse(item) {
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#947: posting ${item.name}'s usage card failed:`, err.message);
  }
  if (item.system?.frequency && item.system.frequency.value > 0) {
    await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  }
}

/** #1117: a temporary effect granting `dice` extra dice of weapon damage on
 * the actor's Strikes (the system's DamageDice rule element with no `dieSize`,
 * so the dice take the weapon's own die size -- needs live verification).
 * Returns the created item id, or null when it could not be created. */
async function createMythicExtraDiceEffect(actor, item, dice) {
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

async function removeMythicExtraDiceEffect(actor, effectId) {
  try {
    await actor.deleteEmbeddedDocuments("Item", [effectId]);
  } catch (err) {
    console.error("#1117: removing the Mythic extra-dice effect failed:", err.message);
  }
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
async function executeTargetedStrikeFeat(combat, combatant, item, descriptor, target, { extraDice = 0, skipUse = false, mapExtra = 0 } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!hasLineOfSight(combat, combatant.token, target.token)) return { performed: false };
  const distance = chebyshevSquares(combatant.token, target.token, gridSize);
  const action = targetedStrikeActionFor(combatant.actor, descriptor, distance, gridDistanceFt);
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
    outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement);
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
    text: rider ? `${attackText}; ${rider}` : attackText,
    tone: outcome === "success" || outcome === "criticalSuccess" ? "success" : outcome ? "failure" : "neutral",
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
}

/** #935: a numeric duration as the system's effect duration (#987: now
 * shared in save-outcome-effects.mjs). */
const npcPenaltyEffectDuration = timedEffectDuration;

/** #947: the system effect duration for a targetEffect's own duration on
 * the ACTOR (the effect is the actor's): "until the end/start of your next
 * turn" is one round expiring at the actor's turn end/start. */
function targetEffectDuration(durationSeconds) {
  if (durationSeconds === "actorNextTurnEnd") return { value: 1, unit: "rounds", expiry: "turn-end", sustained: false };
  if (durationSeconds === "actorNextTurnStart") return { value: 1, unit: "rounds", expiry: "turn-start", sustained: false };
  return npcPenaltyEffectDuration(durationSeconds);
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
async function executeTargetEffectFeat(combat, combatant, item, descriptor, target) {
  const actor = combatant.actor;
  const { params } = descriptor;
  const targetTokenUuid = target.token?.uuid;
  if (!targetTokenUuid) return { performed: false };
  if (typeof actor.getActiveTokens !== "function" || actor.getActiveTokens().length === 0) return { performed: false };
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!(pf2eDistanceFeet(combatant.token, target.token, gridSize, gridDistanceFt) <= params.rangeFeet)) return { performed: false };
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
      // Feint: "You are within melee reach of the target you attempt to Feint."
      if (step.action === "feint" && chebyshevSquares(combatant.token, target.token, gridSize) > MELEE_REACH_SQUARES) {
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
      const conditions = outcome === "criticalSuccess" ? (step.onCriticalSuccess ?? step.onSuccess) : outcome === "success" ? step.onSuccess : [];
      let applied = "";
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

    strike: async (step, { target, state }) => {
      const result = await executeTargetedStrikeFeat(combat, combatant, item, sequenceStrikeDescriptor(step), target, {
        extraDice: step.extraDice ?? 0,
        skipUse: true,
        mapExtra: (step.mapIncrement ?? 0) + (state.attacksMade ?? 0),
      });
      if (!result?.performed) return { started: false, text: "no Strike possible" };
      state.attacksMade = (state.attacksMade ?? 0) + (result.attacks ?? 0);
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

/** #1118: the effects `applyApproximate` needs, bound to Foundry: a timed
 * marker effect on the target (agent-tagged, so combat-end cleanup finds it)
 * carrying the removeFromPlay flag, and the GM whisper. */
function sequenceApproximateDeps(combatant, item) {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  return {
    label: item.name,
    createMarker: async ({ target, durationSeconds, restoreHidden }) => {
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
            flags: { [MODULE_ID]: { agentSelfEffect: true, [REMOVED_FROM_PLAY_FLAG]: { restoreHidden, tokenUuid: target.token?.uuid ?? null } } },
          },
        ])) ?? [];
      if (!created) throw new Error("the marker effect was not created");
      return created;
    },
    deleteMarker: (marker) => marker?.actor?.deleteEmbeddedDocuments?.("Item", [marker.id]) ?? null,
    whisper: (text) => whisperGmContent(`<p><strong>${esc(item.name)} (${esc(combatant.name)}):</strong> ${esc(text)}</p>`),
  };
}

/** #1118: the deps restoreFromPlay needs: a marker's token by uuid, and the
 * removeFromPlay marker effects on an actor. */
const removedFromPlayDeps = {
  tokenOf: async (_subject, flag) => (flag?.tokenUuid ? await fromUuid(flag.tokenUuid) : null),
  markers: (actor) =>
    (actor?.itemTypes?.effect ?? [])
      .filter((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG])
      .map((e) => ({ id: e.id, flag: e.flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG] })),
  deleteMarkers: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
};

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
    requirementsHold: () =>
      sequenceRequirementsHold({
        requires: params.requires,
        lastAction: getAgentTurnState(combat, combatant.id).lastAction,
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
  return runSequence({ descriptor: { ...descriptor, slug: item.slug }, combat, combatant, target, deps });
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
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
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

/** #1120: Channel Elements -- applies the system's own Effect: Kinetic Aura (the
 * effect the sheet's Channel Elements button applies through the action's
 * selfEffect), with the aura-size choice pre-answered (10 ft, always legal), posts
 * the action card and marks the round (once per round). The action's optional
 * "also use a 1-action Elemental Blast or stance impulse" is not run (a separate
 * candidate). A failed effect creation spends nothing. NEEDS LIVE VERIFICATION:
 * that the system accepts the pre-chosen auraRadius selection (same mechanism as
 * #991's choice effects) and that the Aura rule then registers the aura. */
async function executeKineticAuraFeat(combat, combatant, candidate) {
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

/** #1120: a spellshape feat -- "if your next action is to Cast a Spell ...". Re-parses
 * the item (the reviewed modification must still match its text) and posts the feat
 * card; the PENDING RECORD is set by the turn-state transition once this reports
 * `performed`. Nothing is rolled or applied here. */
async function executeSpellshapeFeat(combat, combatant, candidate) {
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
async function executeMythicSpendFeat(combatant, candidate, descriptor, run) {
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

/** #910: dispatches a feat candidate to its executor. Every executor
 * returns `{ performed, attacks }` -- `performed: false` means nothing
 * happened and no action is spent. */
async function executeFeatCandidate(combat, combatant, candidate) {
  if (candidate.kind === "selfEffect") return executeSelfEffectFeat(combatant, candidate);
  if (candidate.kind === "targetedSelfEffect") return executeTargetedSelfEffectFeat(combat, combatant, candidate);
  if (candidate.kind === "targetedAction") return executeTargetedActionFeat(combat, combatant, candidate);
  if (candidate.kind === "kineticAura") return executeKineticAuraFeat(combat, combatant, candidate);
  if (candidate.kind === "spellshape") return executeSpellshapeFeat(combat, combatant, candidate);
  if (candidate.kind !== "composite") return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return { performed: false };
  if (candidate.slug === "lunge") return executeLunge(combat, combatant, candidate, target);
  if (candidate.slug === "sudden-charge") return executeSuddenCharge(combat, combatant, target);
  if (candidate.slug === "twin-feint") return executeTwinFeint(combat, combatant, target);
  return { performed: false };
}

/** #915: upper bound on one save roll -- a roll that never settles (a
 * dialog that slipped through, a broken hook) must not hang the turn. */
const NPC_ABILITY_SAVE_TIMEOUT_MS = 30000;
const DEGREE_OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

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
async function rollNpcAbilitySave(combatant, target, item, descriptor) {
  const statistic = target.actor?.saves?.[descriptor.save];
  if (!statistic) return null;
  const actionTraits = globalThis.CONFIG?.PF2E?.actionTraits ?? {};
  // #1452: a Reflex save with `descriptor.area` is an area-effect save that
  // gets standard/greater cover from the area's origin (withSaveCover).
  const areaSave = !!descriptor.area && descriptor.save === "reflex";
  const extraRollOptions = [
    ...new Set([
      ...descriptor.traits,
      ...descriptor.traits.filter((t) => t in actionTraits).map((t) => `item:trait:${t}`),
      ...descriptor.rollOptions,
      ...(areaSave ? ["area-effect"] : []),
    ]),
  ];
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), NPC_ABILITY_SAVE_TIMEOUT_MS);
  });
  const rollArgs = { origin: combatant.actor, item, extraRollOptions };
  let outcome;
  let roll;
  moduleSaveRollDepth++;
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
    moduleSaveRollDepth--;
  }
  if (!outcome) return outcome;
  // #960: offer the saveRolled reactions; the adjusted outcome is what the
  // caller applies.
  const summary = summarizeSaveRoll(roll);
  return applySaveReactions(combatant?.combat ?? target?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc: descriptor.dc,
    saveSlug: descriptor.save,
    traits: extraRollOptions,
    reroll: saveRerollFor(target, descriptor.save, descriptor.dc, rollArgs),
  });
}

/** #915: PF2e never stacks a valued condition -- "you take the higher
 * value" -- whereas actor.increaseCondition(slug, {value}) adds to an
 * existing one. Returns whether anything changed. */
async function applyNpcAbilityCondition(actor, { slug, value }) {
  const existing = actor.getCondition?.(slug) ?? null;
  if (value == null) {
    if (existing) return false;
    await actor.increaseCondition(slug);
    return true;
  }
  const current = existing?.value ?? 0;
  if (existing && current >= value) return false;
  await actor.increaseCondition(slug, { value: existing ? value - current : value });
  return true;
}

/** #915: when a condition "until the end of its next turn" ends: the
 * (round, turn) right after the target's next turn. */
export function endOfTargetsNextTurn(combat, targetId) {
  const turns = Array.from(combat.turns ?? combat.combatants ?? []);
  const index = turns.findIndex((c) => c.id === targetId);
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  if (index < 0) return { round: round + 1, turn };
  const nextRound = index > turn ? round : round + 1;
  return index + 1 >= turns.length
    ? { round: nextRound + 1, turn: 0 }
    : { round: nextRound, turn: index + 1 };
}

/** #935: a penalty outcome ("a -1 status penalty to attack rolls for 1
 * minute") as a small effect item on the target, the shape of the system's
 * own bestiary effects (Effect: Hamstring: `type: "effect"`, a
 * `system.duration`, one FlatModifier rule per selector). The item's own
 * duration expires it -- the system's effect handling, not a module sweep
 * (unlike conditions, which carry no duration). The NPC is the effect's
 * origin, so the system counts its duration from the NPC's turn. Throws on
 * a failed creation (the caller reports it). */
async function applyTimedPenalty(combatant, item, target, penalty) {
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

/** #915: applies one parsed degree to one target and returns a short GM
 * description. A condition with no duration of its own (Frightened) is left
 * to its own decay (Frightened: #943's end-of-turn hook); one with a
 * duration is tracked for removal: rounds
 * count from the NPC's own turn (a duration ends at the start of the
 * creator's turn), and "until the end of its next turn" from the target's. */
async function applyNpcAbilityDegree(combat, combatant, item, target, degree, { dc = null } = {}) {
  if (!degree) return "no effect";
  const applied = [];
  for (const condition of degree.none ? [] : degree.conditions) {
    const name = condition.value != null ? `${condition.slug} ${condition.value}` : condition.slug;
    try {
      const conditionResult = await applyConditionWithReactions(combat, target, condition, { source: combatant }); // #960
      if (conditionResult === "negated") {
        applied.push(`${name} (negated)`);
        continue;
      }
      if (!conditionResult) {
        applied.push(`${name} (already at least that)`);
        continue;
      }
      applied.push(name);
      const duration = condition.durationSeconds;
      if (duration === "actorNextTurnStart" || duration === "actorNextTurnEnd") {
        // #947: a character feat's "until the start/end of YOUR next turn"
        // counts from the acting combatant's own turn.
        await recordNpcAbilityExpiry(combat, {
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
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, target.id) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "string" && duration.startsWith("while:")) {
        // #933: Gnaw's "Slowed 1 as long as it remains sickened".
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { whileCondition: duration.slice("while:".length) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "number") {
        await recordNpcAbilityExpiry(combat, {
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
  // #987: the custom outcome kinds (waste actions, next-roll modifiers,
  // curses, forced movement, breath, resistance edits, memory loss).
  if (!degree.none && degree.effects?.length) {
    applied.push(
      ...(await applyOutcomeEffects(
        {
          combatant,
          item,
          target,
          dc,
          forcedMove: (effect) => executeForcedMoveOutcome(combat, combatant, target, effect),
          whisper: whisperGmContent,
          curseApplied: (effect, curseTarget) => postCurseCard(effect, curseTarget, curseCardDeps()),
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
  if (!descriptor) return { performed: false };
  const targets = detectableOpponents(combat, combatant).filter((c) =>
    (candidate.affectedIds ?? []).includes(c.id),
  );
  if (!targets.length) return { performed: false };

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
  const gmLines = [`${descriptor.save} DC ${descriptor.dc}`];
  if (rolled) gmLines.push(`Rolled ${rolled.total} on the d${descriptor.random.die}: ${rolled.entry.text}`);
  for (const target of targets) {
    try {
      if (
        target.actor?.isImmuneTo?.(item) === true ||
        worldTime < getNpcAbilityImmunityUntil(combat, item.id, target.id)
      ) {
        results.push({ targetId: target.id, text: "immune" });
        continue;
      }
      if (npcAbilityExcludesTarget(descriptor, target.actor)) {
        results.push({ targetId: target.id, text: "unaffected" });
        continue;
      }
      const outcome = await rollNpcAbilitySave(combatant, target, item, descriptor);
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result" });
        gmLines.push(`${target.name}: no save result -- resolve by hand`);
        continue;
      }
      if (descriptor.immuneSeconds) {
        await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime + descriptor.immuneSeconds);
      }
      if (descriptor.mode === "auto") {
        // #988: a failed save applies the rolled table entry.
        const degree = rolled && descriptor.degrees[outcome]?.randomTable ? rolled.entry.outcome : descriptor.degrees[outcome];
        const applied = await applyNpcAbilityDegree(combat, combatant, item, target, degree, { dc: descriptor.dc });
        results.push({ targetId: target.id, outcome, applied });
      } else {
        const text = descriptor.degreeText?.[outcome];
        results.push({ targetId: target.id, outcome });
        gmLines.push(`${target.name}: apply by hand: ${text ?? "see the ability card"}`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #915: ${item.name} against ${target.name} failed:`, err.message);
      results.push({ targetId: target.id, text: "not resolved" });
      gmLines.push(`${target.name}: failed (${err.message}) -- resolve by hand`);
    }
  }
  if (descriptor.riderText) gmLines.push(`Also applies (by hand): ${descriptor.riderText}`);
  // #935: where an automatic outcome came from, for the GM's review.
  if (descriptor.mode === "auto" && descriptor.family === "inline") gmLines.push("Outcome parsed from the ability's inline text");
  if (descriptor.mode === "auto" && descriptor.family === "override") gmLines.push("Outcome from the reviewed override table");
  return { performed: true, results, gmNote: gmLines.join("\n") };
}

async function whisperGmContent(content) {
  const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create({ content, whisper: gmIds });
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
    const firstIsGmOnly = [...records].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))[0]?.visibility === "gm";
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
function agentDisplayName(combat, id) {
  const c = combatantById(combat, id);
  if (!c) return null;
  const hideNames = game.pf2e?.settings?.tokens?.nameVisibility === true;
  if (hideNames && c.token?.playersCanSeeName === false) return "an unknown creature";
  return c.token?.name ?? c.name ?? null;
}

const SOUL_CONFIRMATION_ANSWERS = new Set(["allowed", "alwaysAllowed", "declined", "timedOut", "expired"]);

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

/** #925: logs the action `combatant` just took and refreshes its turn card.
 * `executionResult` is whatever the candidate's executor returned. */
async function recordAgentAction(
  combat,
  combatant,
  candidate,
  executionResult,
  rationale,
  source = "model",
  decisionInfo = null,
) {
  let display;
  try {
    display = describeAgentAction(candidate, executionResult, {
      nameOf: (id) => agentDisplayName(combat, id),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #925: describing the AI action failed:`, err?.message);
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
    gmNote: display.gmNote,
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
  if (stored) await renderAgentTurnCard(combat, combatant.id, round);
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
  // #925: whatever this candidate's executor returned, for the AI turn card
  // and agentLog (recordAgentAction below). Stays undefined when the
  // branch found nothing to act on (target gone).
  let executionResult;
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
  if (candidate.type === "stride") {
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
    executionResult = await strideByPosture(combat, combatant, candidate.posture, target);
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
        executionResult = await rollAndApplyStrikeAtVariant(
          combat,
          combatant,
          target,
          candidate.actionSlug,
          candidate.variantIndex,
        );
      }
    }
  } else if (candidate.type === "cast") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target)
      executionResult = await castSpellAndApplySave(
        combatant,
        target,
        candidate.spellId,
        candidate.entryId,
        candidate.save,
        spellshapeCastOptions(candidate),
      );
  } else if (candidate.type === "castArea") {
    const targets = detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    );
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
    if (target)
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
    const targets = detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    );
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
      );
  } else if (candidate.type === "multiStrike") {
    const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
    if (target) {
      // Re-resolved fresh here (not trusted from candidate-build time)
      // since the turn's mapIncrement is this decision's own starting MAP
      // variant for the whole bundle — same "re-resolve at execution time"
      // convention every other tier-resolving branch in this function uses.
      const turnState = getAgentTurnState(combat, combatant.id);
      executionResult = await castMultiStrikeBundleAndApply(
        combat,
        combatant,
        target,
        candidate.strikes,
        turnState.mapIncrement,
      );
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
    const targets = detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    );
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
    const targets = detectableOpponents(combat, combatant).filter((c) =>
      candidate.affectedIds.includes(c.id),
    );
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
    if ((candidate.family === "dyingDrain" || candidate.family === "dyingTrap") && !decisionInfo?.confirmed) {
      const hold = await requestSoulConfirm(combat, combatant, candidate, { rationale, meta: decisionInfo?.meta ?? null });
      if (hold.confirmPending) return null;
      if (hold.excluded) {
        noteAgentPhase(combat, combatant.id, "decision");
        armAgentTimeout(combat, combatant);
        return getPendingAgentTurn(combat);
      }
    }
    // #934: a self-buff or self-heal -- not hostile, no attack.
    const result = await executeNpcSelfCandidate(combat, combatant, candidate);
    if (!result.performed) return skipUnperformedFeat(combat, combatant, candidate, rationale);
    executionResult = result;
  } else if (candidate.type === "suppressCurse") {
    // #1096: suppress a suppressible curse for a round (1 action). A failed
    // disable spends nothing and the GM is told why.
    const result = await executeSuppressCurse(combatant, candidate, { combat, whisper: whisperGmContent });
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

  // #933: the turn's Strikes, for Rend's "two consecutive Strikes".
  await appendTurnStrikeLog(combat, combatant.id, strikeRecordsOf(candidate, executionResult));
  // #992: hits landed on a creature, for Oath of the Avenger's invocation.
  await recordStrikeHarm(combat, combatant.id, strikeRecordsOf(candidate, executionResult));

  // #925: one row on this combatant's consolidated turn card (replacing the
  // old per-decision GM whisper and stalled-move whisper). Never throws.
  await recordAgentAction(combat, combatant, candidate, executionResult, rationale, "model", recordInfo);

  if (hostileIds.length) await clearAntagonizeOnHostileAction(combat, combatant, hostileIds);

  const turnState = getAgentTurnState(combat, combatantId);
  const nextTurnState = recordLastAction(applyCandidateToTurnState(turnState, applied), {
    type: lastActionTypeOf(candidate),
    // #978: the Strikes just made, each with the damage types of its own
    // Strike's static weapon data (the roll result carries none).
    strikeRecords: strikeRecordsOf(candidate, executionResult).map((r) => ({
      ...r,
      damageTypes: damageTypesForStrike(
        (combatant.actor?.system?.actions ?? []).find((a) => a.type === "strike" && (a.item?.slug ?? a.slug ?? a.label) === r.slug),
      ),
    })),
  });
  // #1343: a cast that spent a divine spell slot arms Divine Weapon. The turn's
  // feat picks were fetched before the cast, so drop them once (only for an actor
  // that owns the feat) and the next decision re-reads a vocabulary that has it.
  const divineCast = divineSlotCastRecorded({ candidate, executionResult, actor: combatant.actor, turnState });
  nextTurnState.divineSlotCastThisTurn = divineCast.divineSlotCastThisTurn;
  // #1120: Channel Elements puts the aura up, which unlocks impulses the turn's
  // feat picks (fetched before it) never saw -- drop them so the next decision re-reads.
  if (candidate.type === "feat" && candidate.kind === "kineticAura") nextTurnState.maneuverPicks = null;
  if (divineCast.offerChanged) {
    const feat = (combatant.actor?.itemTypes?.feat ?? combatant.actor?.items?.contents ?? []).find((i) => i.slug === "divine-weapon");
    if (feat && !actorAlreadyHasEffectFrom(combatant.actor, feat, null)) nextTurnState.maneuverPicks = null;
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
  armAgentTimeout(combat, combatant);
  return getPendingAgentTurn(combat);
}
