/**
 * #2728 PR 7 of the recursive-group series: layers 17-22 of scripts/dungeon-combat.mjs, moved here verbatim -- startCombat and the ambush
 * start, the attack-, move- and death-triggered reactions, reactive strikes, applyDefeatIfReducedToZero and the dying / death reaction
 * runners, the NPC move and stride-strike executors, timed self-state, sudden and coordinated charge, glide and their *_CORE host tables.
 * Three of the eight recursive-group seam functions live here (applyDefeatIfReducedToZero, strideByPosture, executeAttackTriggeredReaction);
 * their registerSeam calls stay in the core.
 * Everything below depends only on non-combat modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the other seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { hazardHasNoHp } from "./hazard-hp.mjs"; // #4228
import { collapseMergedCorpselight } from "./corpselight-hooks.mjs"; // #2301
import { isMistEscapeActive } from "./mist-escape.mjs"; // #2127
import { useMistEscape } from "./mist-escape-runtime.mjs"; // #2127
import { partitionInitiativeRollers, defaultOwnerOnline, postInitiativePrompt } from "./player-initiative.mjs";
import { getRunState } from "./dungeon-runner.mjs";
import { MANEUVER_DEFS, buildNpcSelfVocabulary } from "./agent-candidates.mjs";
import { raiseDyingCapped } from "./npc-regeneration.mjs"; // #1671, #1931
import { loadTriggerTable, splitFreeOptions } from "./npc-trigger-abilities.mjs"; // #1699, #1759
import { logNotOffered } from "./offered-options-log.mjs"; // #4512
import { appendAgentActionRecord, renderAgentTurnCard } from "./combat-leaves.mjs"; // #4512
import { endAttachesOnDefeat } from "./attach-rider.mjs"; // #2738
import { applyNpcRecallCheck } from "./npc-check-recall.mjs"; // #3266
import { applyMarkOutcomes, recordUse as recordDayUse } from "./npc-check-marks.mjs"; // #3268
import { runStepOutcome } from "./npc-step.mjs"; // #3267
import { applyNpcSelfCheck } from "./npc-check-self.mjs"; // #3215
import { degreesForTargets, outcomesFor, immunityToWrite, toDegree, stepsOf, moduleEffectsOf } from "./npc-check-abilities.mjs"; // #1761
import { runModuleEffectOutcome } from "./module-off-guard-effect.mjs"; // #3627
import { runStrideStrikeChain } from "./npc-move-trailing.mjs";
import { hearsAndUnderstands, bestMoveMode } from "./hear-and-understand.mjs";
import { clearHeldBrain } from "./npc-brain-collect.mjs";
import { isPcDead, writePcCorpseRecords } from "./pc-corpses.mjs";
import { timedEntryFor, durationSpec, durationFromSpec, describeTimedSelfState, lockoutStamp, escalatedModifier, lowestDamageMeleeStrike, DEACTIVATED_FLAG, LOCKOUT_FLAG } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { ownSetupFlags } from "./timed-setup-flags.mjs";
import { suspendMatchingEffects, suspensionNotes } from "./npc-suspended-effects.mjs"; // #1932
import { writeCorpseRecord } from "./corpses.mjs";
import { effectiveMoveMode } from "./form-state.mjs";
import { playCreatureDeathSound } from "./dungeon-sound.mjs";
import { releaseGrabsOf } from "./dungeon-strike-riders.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { SCOUTS_CHARGE_PARAMS } from "./feat-action-overrides.mjs";
import { applyFeintOffGuard, endFeintOffGuard } from "./feint-off-guard-effect.mjs";
import { endDuelsAtDefeat } from "./fated-duel-guards.mjs"; // #2175
import { resolveFeatDC } from "./feat-action-sequences.mjs";
import { offerAllyMoveEndReactions } from "./ally-move-reactions.mjs"; // #3626
import { isGmLessRunState } from "./npc-reactions.mjs";
import { runStrideStrikeReaction, writeMapCarry } from "./npc-opportune-dodge.mjs"; // #1898
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import { executeSoulFeast, executeResponsiveRecovery, executePreservePrey, executeReawaken, executeMaterialLeap, executeScuttleAway } from "./npc-reactions-other-death.mjs";
import { applyChariotDestroyed, detectChariotDamage, awaitChariotTransition, loadOstoviteTables, cachedOstoviteTables } from "./ostovite-chariot.mjs";
import { resolveAmbushReactions, grantAnchoriteQuickened } from "./npc-ambush.mjs";
import { glideFallAtEndOfTurn } from "./combat-glide.mjs"; // #2316
import { applyImpaleTurnEnd } from "./diabolic-impalement.mjs"; // #2213
import { loadGlideTable } from "./npc-glide.mjs"; // #2316
import { createOnEachSegmentDetailed, deleteOnEachSegment, snapshotSegmentCopies, mirrorOfTimedSelfState } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { MODULE_ID, partyActorIds, findSneakers, ambushEscape, unpauseIfGmLessRun, postPublicChat, isDownedCharacter, combatantAllies, actionItemSlug, lastTurnCombatantId, reactionDecisionNote, postReactionChat, postSelfReactionChat, actorHasAnyConditionOf, IMMOBILIZING_CONDITION_SLUGS, attackReactionsInFlight, isGmLessCombat, expandMovementPath, findActiveStanceEffectId, actorHasCondition, INFUSED_FLAG, strikeUsable, sequenceStrikeDescriptor, MELEE_REACH_SQUARES, tokenCell, rawPosition, postMoveDisruptedNote, deathReactionsInFlight, nextTurnStartOf, otherDeathHandled, announceScuttle, ensureCarryTable, resolveCombatantName, statusModifier, timedEntryByKey, systemFlagScope, timedEffectSource, timedLockedOut, applyNpcSelfHeal, postNpcSelfUsage, CHECK_DEGREE_WORDS, HIT_TONES, DEGREE_OUTCOMES, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isExcludedFromAutoPlay, ambushChatDeps, isModuleCombat, isBurrowedCombatant, chebyshevSquares, pf2eDistanceFeet, getReactionUsed, markReactionUsed, clearProximityEndTurnOffered, selfEffectFrequencyLabel, featGatingTraits, actorIsSilenced, clearInfusion, readyMeleeStrikeActions, snapTokenToGrid, hasLineOfSight, reportMoveOverlap, deathHandledRounds, carryPlanFor, moverSpeedsOf, runManeuverCheck, getNpcAbilityImmunityUntil, agentSelfEffectSource, timedStateOf, cannotActNow, reduceTimedConditions, applyTimedDrawback, rollSkillTotal } from "./combat-leaves.mjs"; // #2388
import { createCombat, locateChariotCombat, strikeInReach, isAbilityRecharged, standingOpponents, getAgentTurnState, reportPreMoveOverlap, strideEndsCloser, persistDeathHandled, collectOtherDeathReactionOptions, collectOtherDeathReactionVerdicts, runFreeDeathCancels, beginCarryOrRelease, trimStepsToFoeFreeEnd, setMoverElevation, npcMoveStrikeActions, npcMoveStrikeFrom, inStrikeReach, setNpcAbilityImmunityUntil, timedEffectsOf, escalateTimedSelfState, returnDrainedSouls, coordinatedChargeTriggered, applyNpcAbilityCondition } from "./combat-leaves-2.mjs"; // #2388
import { detectableOpponents, collectProximityReactionOptions, resolveReactions, collectOtherTriggeredOptions, resolveHearCommandTargets, walkStepsOnTerrain, npcStrikeActions, vanishOnDefeat, endTimedSelfStatesOnDefeat } from "./combat-leaves-3.mjs"; // #2388
import { surfaceBurrowed, planStrideToward, collectDeathReactionOptions, planScuttleMove, finishCarry, planPostureWalk, endRageOnDefeat, collectCoordinatedChargeOptions } from "./combat-leaves-4.mjs"; // #2388
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { sequenceStrikeFields } from "./sequence-strike-fields.mjs"; // #3163
import { seam } from "./combat-seams.mjs"; // #2728
import { resolveDarknessReactions, applyFallToCombatant, resolveDarknessAfterWalk, crumbleAtDamageSeam, mistEscapeDeps, MARK_HOST, applyManeuverOutcome, executeManeuverCandidate } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollStealthInitiativeAndDetect, executeSaveDamageReaction, rollNpcAbilitySave, executeSaveEffectWithDamageReaction, resolveAuraEntryReactions, applyNpcAbilityDegree, SELF_CHECK_HOST, RECALL_CHECK_HOST } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { DIABOLIC_IMPALEMENT_CORE, executeFreeTriggerAbility, rollSharedDamageAndSaves } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { resolveProximityTurnReactions, executeCounterStrikeReaction, rollAndApplyStrikeAtVariant, resolveStrikeReactions, walkWithMoveReactions, castDualHealAndApply, executeDeathReaction, npcStrikeSeries, currentTimedStrikeSeam, executeTargetedStrikeFeat } from "./combat-strike-reactions.mjs"; // #2728 PR 6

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
  if (hazardHasNoHp(target.actor)) return; // #4228: no hit points to lose (Blood Drain's 0/0): never defeated by "0 HP"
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
    // #4228: a token with no combatant (no combat) has no toggleDefeated: it gets the dead status on its actor, which is what the combatant's own toggle applies.
    if (typeof target.toggleDefeated === "function") await target.toggleDefeated();
    else await target.actor?.toggleStatusEffect?.("dead", { active: true, overlay: true });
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
/** #4512: for each reactor row that passed the relation gate but failed another, one GM-only agent-log line naming the first failing gate and the killer the death saw (#2143 parity). Never throws. */
async function logOtherDeathNotOffered(combat, subject, trigger, verdicts, killerId) {
  try {
    const skip = new Set(["self relation", "subject:relation"]);
    for (const v of verdicts ?? []) {
      if (v.offered || !v.ability || !v.firstFailingGate || skip.has(v.firstFailingGate) || String(v.firstFailingGate).startsWith("error:")) continue;
      const killer = trigger === "died" ? `; killer ${killerId ?? "unknown"}` : "";
      await logNotOffered({ combat, reactor: v.reactor, trigger, labels: [`${v.ability} (${subject.name} ${trigger}${killer}; failed at ${v.firstFailingGate})`] }, { append: appendAgentActionRecord, render: renderAgentTurnCard });
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #4512: logging the not-offered death rows failed:`, err?.message ?? err);
  }
}

async function runOtherDeathReactions(combat, subject, trigger) {
  try {
    const key = `${combat.id}:${subject.id}:${combat.round}:${trigger}`;
    if (otherDeathHandled.has(key)) return [];
    if (trigger === "died") await loadTriggerTable(); // #1699: the hash-pinned table the died rows check
    const { options, verdicts, killerId } = collectOtherDeathReactionVerdicts(combat, subject, trigger);
    await logOtherDeathNotOffered(combat, subject, trigger, verdicts, killerId); // #4512: a row the creature has that did not pass its gates is said so in the AI log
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
        pool.sort((a, b) => nearestSquares(combatant, a, gridSize, chebyshevSquares) - nearestSquares(combatant, b, gridSize, chebyshevSquares)); // #4441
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
        .map((o) => ({ o, d: nearestSquares(target, o, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) })) // #4441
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

/** #2284: the core collaborators siegebreaker.mjs gets (it never imports this file, #2388). */
const SIEGEBREAKER_CORE = Object.freeze({ strideByPosture, rollAndApplyStrikeAtVariant, executeManeuverCandidate, getAgentTurnState, strikeUsable, chebyshevSquares });

/** #1949: the core collaborators ally-reaction-grants.mjs gets (it never imports this file, #2388). */
const ALLY_REACTION_GRANT_CORE = Object.freeze({ combatantAllies, actorHasCondition, actorIsSilenced, detectableOpponents, pf2eDistanceFeet, npcStrikeActions, inStrikeReach, getReactionUsed, markReactionUsed, hearsAndUnderstands, strideByPosture, npcStrikeSeries, statusModifier, actionItemSlug, featGatingTraits , allyAbilityEntries: seam.computeNpcSelfEntries, runAllyAbility: seam.executeNpcSelfCandidate, rankAbilities: (found) => buildNpcSelfVocabulary({ npcSelfEntries: found }) }); // #3735

const STEP_CORE = Object.freeze({ strideByPosture, immobilized: (actor) => actorHasAnyConditionOf(actor, IMMOBILIZING_CONDITION_SLUGS) }); // #3267

/** #2316: the core collaborators combat-glide.mjs gets (it never imports this file, #2388). */
const GLIDE_CORE = Object.freeze({
  detectableOpponents, chebyshevSquares, pf2eDistanceFeet, planStrideToward, stepToward, postNpcSelfUsage,
  applyFallToCombatant, postNote: (text) => whisperGmContent(`<p>${text}</p>`),
});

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
      const before = nearestSquares(combatant, target, gridSize, chebyshevSquares); // #4441
      const moved = await stepToward(combat, combatant, target, before, { maxFeet: step.maxFeet ?? null });
      if (moved === "no-speed" || moved === "no-route" || moved === "blocked") return { started: false, text: `cannot Stride (${moved})` };
      const after = nearestSquares(combatant, target, gridSize, chebyshevSquares); // #4441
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
      if (step.action === "feint" && step.rangeFeet === undefined && nearestSquares(combatant, target, gridSize, chebyshevSquares) > MELEE_REACH_SQUARES) { // #4441
        return { started: false, text: "not within melee reach to Feint" };
      }
      if (step.rangeFeet !== undefined && !(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= step.rangeFeet)) { // #4441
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
      const fields = sequenceStrikeFields(step, { actor, state, steps, index, turn: getAgentTurnState(combat, combatant.id), distanceSquares: nearestSquares(combatant, target, gridSize, chebyshevSquares), gridDistanceFt }); // #4441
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
      if (step.rangeFeet !== undefined && !(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= step.rangeFeet)) { // #4441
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
      if (step.rangeFeet !== undefined && !(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= step.rangeFeet)) { // #4441
        return { started: false, text: "out of range" };
      }
      const conditions = step.conditions.map((c) => ({ ...c, durationSeconds: step.durationSeconds }));
      if (conditions.length && immuneTo(target, conditions)) return { started: true, text: "immune" };
      const applied = conditions.length ? await applyNpcAbilityDegree(combat, combatant, item, target, conditionBlock(conditions)) : "no effect";
      return { started: true, text: applied };
    },
  };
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
    moved = await stepToward(combat, reactor, struck, nearestSquares(reactor, struck, gridSize, chebyshevSquares), { requireCloser: true }); // #4441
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

// Moved names the core still uses but did not export (it imports them back):
export { executeAttackTriggeredReaction, GLIDE_CORE, ALLY_REACTION_GRANT_CORE, timedSelfStateEntries, walkNpcMoveSteps, executeStrideStrikeChain, npcFlyAfterStrike, applyNpcCheckVsDc, applyNpcTelepathicStride, sequenceStepExecutors, spellstrikeFeint, SIEGEBREAKER_CORE, executeSuddenCharge };
