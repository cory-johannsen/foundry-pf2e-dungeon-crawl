/**
 * #2728 PR 6 of the recursive-group series: layers 14-16 of scripts/dungeon-combat.mjs, moved here verbatim -- the strike reactions,
 * skill-check and escape reactions, death and dying strikes, the held / extended-reach / two-target / each-in-reach strike executors,
 * the cast*AndApply spell bodies, the targeted-strike and shot feat executors and their *_CORE host tables.  Two of the eight
 * recursive-group seam functions live here (executeAllyProtectionBody, interceptSpellCasting); their registerSeam calls stay in the core.
 * Everything below depends only on non-combat modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the other seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { MANEUVER_DEFS } from "./agent-candidates.mjs";
import { resolveImmuneUntil } from "./aura-linked-save.mjs";
import { affectedCreaturesAlongPath } from "./npc-move-parse.mjs";
import { executeExitStage } from "./exit-stage.mjs"; // #2458
import { EXIT_STAGE_CORE } from "./exit-stage-core.mjs"; // #2458
import { placeToken } from "./scripted-move.mjs"; // #3820
import { applyRetaliateRiders } from "./bond-lifecycle.mjs"; // #2011
import { riderDegreeBlock, riderDamageFormula, conditionValueOf as riderConditionValueOf } from "./npc-carry-rider.mjs";
import { castInnateSpell } from "./npc-innate-cast.mjs";
import { readCorpseRecord, markConsumed } from "./corpses.mjs";
import { applyExposure } from "./afflictions.mjs";
import { setAbilityMemory } from "./ability-memory.mjs";
import { releaseStolenItems } from "./stolen-items.mjs"; // #1979
import { createZone } from "./prose-zones.mjs";
import { reactionSoundSlot } from "./dungeon-sound.mjs";
import { currentGrabTargets, releaseGrab, setGrabCarry, grabRecordOf } from "./dungeon-strike-riders.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { castDebuffViaDegreeRow } from "./cast-debuff-degree-route.mjs"; // #3900
import { ammoLoaded, blackPowderCount, firearmFunctional, markFirearmBroken, isLoadable, isRangedFirearm, loadedRounds, maxRangeFeet, misfireRulePinned, rangeIncrementFeet, scatterFeet, wieldedWeapons } from "./firearm-state.mjs";
import { itemBreak, snapshotItem } from "./equipment-damage.mjs"; // #1876
import { classDcOf } from "./feat-action-sequences.mjs";
import { reactionItemsFor, isHitOutcome, reactionGmNoteHtml, degreeOfSuccess, isActionSkillCheck, SKILL_REACTION_HANDLED_OPTION } from "./npc-reactions.mjs";
import { championAllyResistance } from "./npc-reactions-ally.mjs"; // #962, #1887
import { isHarmfulCondition } from "./npc-reactions-saves.mjs";
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import { interceptAiCastSpell, collectSpellCastReactionOptions, NO_INTERCEPTION } from "./spell-intercept.mjs"; // #1021
import { scheduleConditionRemoval } from "./condition-timers.mjs"; // #1030
import { runAuraEndTurnSaves, loadAuraSaveTable } from "./npc-aura-save.mjs"; // #2145
import { spendReactionFor } from "./extra-reaction.mjs"; // #3609: Create Opening's extra reaction and the effect stamps
import { grantStrikeBuffExtraAction } from "./restricted-quickened-merge.mjs"; // #3972
import { settleHookChains } from "./hook-chains.mjs"; // #4370
import { MODULE_ID, resolvingCombatIds, REACH_EPSILON, actionItemSlug, INVOKING_REACTION_KINDS, hpBeforeUpdate, actorKey, proximityEndTurnOffered, lastTurnCombatantId, reactionDecisionNote, postReactionChat, itemHasRollOptionModifier, noRangePenaltyOffset, escapeCardsHandled, actorHasCondition, plural, placedAt, strikeUsable, spendFirearmRound, finisherRollOption, reloadsWithOneInteract, tokenCell, postMoveDisruptedNote, circumstanceModifier, itemModifier, strikeTone, SAVE_OUTCOME_TEXT, explicitModifier, actorHpPool, nameOfCombatantId, TARGETED_ATTACK_TEXT, hitPointsOf, spendTargetedFeatUse, removeMythicExtraDiceEffect, spendBlackPowder, damagePartsFromFormula, HIT_TONES, endOfTargetsNextTurn, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { combatantsSee, isModuleCombat, lightFlatCheckMisses, coverItemTokensForCombat, combatantOpponents, chebyshevSquares, pf2eDistanceFeet, setAbilityRecharge, markReactionUsed, damagedAlreadyEmitted, applyRevealingLight, getDemoralizeImmunityUntil, immuneToDemoralize, featGatingTraits, clearInfusion, hasLineOfSight, executeSelfDestructSetup, pendingBlastsOf, strikeResultText, runManeuverCheck, recordNpcAbilityExpiry, createMythicExtraDiceEffect, reloadOneInteract, applyMisfire, finalShotAftermathSource, applyTimedPenalty } from "./combat-leaves.mjs"; // #2388
import { strikeInReach, spellTargetView, collectEscapeMoveOptions, locateCombatantForActor, takeDamagerOf, chooseEnemyOutcome, readInfusedCorpse, targetedStrikeActionFor, twinFeintStrikePair, lungeStrikeFor, getAgentTurnState, setAgentTurnState, collectConditionReactionOptions, removePendingBlast, npcMoveStrikeActions, npcMoveStrikeFrom, computeManeuverMapModifier, applyNpcAbilityCondition } from "./combat-leaves-2.mjs"; // #2388
import { collectStrikeReactionOptions, collectProximityReactionOptions, collectDamagedOptions, resolveReactions, collectActionInReachSkillOptions, collectEscapeCritFailOptions, resolvePuppeteerSubjects, walkStepsOnTerrain, executeFerocity, executeConditionReaction, npcStrikeActions, forcedMoveDepsFor } from "./combat-leaves-3.mjs"; // #2388
import { resolveOpponentForTurn, pushTokenAway, pullTokenToward, planEachInReach, planDimensionalAmbush, pickTimedStrike } from "./combat-leaves-4.mjs"; // #2388
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4431
import { creaturesBySegment } from "./troop-area-fanout.mjs"; // #4431
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { seam } from "./combat-seams.mjs"; // #2728
import { enterModuleCondition, leaveModuleCondition, getTimedStrikeSeamState, setTimedStrikeSeamState } from "./combat-state.mjs"; // #2728
import { executeShoveReaction, executeInvokingReaction, applyConditionWithReactions, rollSaveWithReactions, executeIronCommand, applyManeuverOutcome } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { executeSaveConditionReaction, executeSaveDamageReaction, rollNpcAbilitySave, executeLiberatingStep, aegisAfterStep, afflictionDeps, applyNpcAbilityDegree } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { auraSaveDeps, applyBasicSaveDamage, spellInterceptDeps, detonateBlast, rollSharedDamageAndSaves, emitOwnSpellCast, rollAndApplyStrikeAtVariantMarked, castSpellEntry, SPELL_DEGREE_CORE, castHealSpellAndApplyMarked, castDualHealAndApplyMarked, castDualAreaAndApplyMarked, castTargetCountSpellAndApplyMarked, executePointAreaSave } from "./combat-spell-executors.mjs"; // #2728 PR 5

/**
 * #1402: the `updateActor` emitter for `reactorDamaged`: a module-combat
 * combatant's HP strictly decreased (and it is still standing). Active GM only.
 * The damage source is the newest unconsumed chat message aimed at the actor;
 * the pass is deduplicated per (combatant, round, HP after). Resolves the
 * options through `resolveReactions`, each Strike against its own chosen
 * target. Returns `{ emitted, reason?, ran? }`. Never throws.
 * `deps.now` / `deps.messages` are test seams.
 */
export async function handleReactorDamagedActorUpdate(actor, changes, options, deps = {}) {
  try {
    if (!actor || !hasDamageSignal(changes, options)) return { emitted: false, reason: "no-hp-change" }; // #2020
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return { emitted: false, reason: "not-active-gm" };
    const hpAfter = actor.system?.attributes?.hp?.value;
    const taken = damageTakenIn({ changes, options, before: options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)), after: hpAfter });
    if (!(taken > 0 && Number.isFinite(hpAfter))) return { emitted: false, reason: "no-damage" };
    if (!(hpAfter > 0)) return { emitted: false, reason: "not-standing" };
    const located = locateCombatantForActor(actor);
    if (!located) return { emitted: false, reason: "no-combatant" };
    const { combat, combatant } = located;
    if (!reactionItemsFor(actor).some(({ def }) => def.derived && def.triggers?.[0] === "reactorDamaged")) return { emitted: false, reason: "no-reaction" };
    if (damagedAlreadyEmitted(combat, combatant, hpAfter)) return { emitted: false, reason: "duplicate" };
    const damager = takeDamagerOf(combat, combatant, { now: deps.now?.() ?? Date.now(), messages: deps.messages?.() ?? null });
    const found = collectDamagedOptions(combat, combatant, damager);
    if (!found.length) return { emitted: false, reason: "not-offered" };
    const ran = await resolveReactions(
      combat,
      { trigger: "reactorDamaged", mover: damager, subject: combatant, options: found },
      (chosen, decision) => executeCounterStrikeReaction(combat, chosen, chosen.target, decision),
    );
    return { emitted: true, ran };
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: reactorDamaged emit failed:`, err?.message ?? err);
    return { emitted: false, reason: "error" };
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
        chosen.def.shape === "shoveReaction"
          ? executeShoveReaction(combat, chosen, subject, decision) // #2312
          : chosen.def.shape === "saveCondition"
          ? executeSaveConditionReaction(combat, chosen, subject, decision)
          : chosen.def.shape === "saveDamage"
            ? executeSaveDamageReaction(combat, chosen, subject, decision)
          : INVOKING_REACTION_KINDS.has(chosen.def.kind)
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
 * #2145: the `updateCombat` addition for an aura's own save. When a turn or round changed, the combatant whose turn just ended
 * (`combat.previous.combatantId`, else the one this module saw as current after the last turn change) attempts the saves of
 * the reviewed auras it ended its turn in (npc-aura-save.mjs). Called BEFORE runProximityTurnReactions, which advances
 * `lastTurnCombatantId`. Never throws.
 */
export async function runAuraOwnSaves(combat, changes) {
  if (!combat || (changes?.turn === undefined && changes?.round === undefined)) return;
  try {
    const previousId = combat.previous?.combatantId ?? lastTurnCombatantId.get(combat.id) ?? null;
    const previous = previousId ? combat.combatants?.get?.(previousId) ?? null : null;
    if (!previous) return;
    await loadAuraSaveTable();
    await runAuraEndTurnSaves(combat, previous, auraSaveDeps(combat));
  } catch (err) {
    console.error(`${MODULE_ID} | #2145: aura own saves failed:`, err?.message ?? err);
  }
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
export async function executeStrikeReaction(combat, chosen, mover, decision) {
  const { reactor, def, ctx } = chosen;
  await spendReactionFor(combat, reactor, mover, reactionSoundSlot(def), { reactiveStrike: def.id === "reactive-strike" }); // #2236; #3609: Create Opening's extra reaction first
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
 * #961: executes an actor-derived counter-Strike -- records the reaction
 * first, rolls the named-limb Strike at the triggering creature (with the
 * reaction's own attack penalty, e.g. Tail Lash's -2), announces it, and when
 * it hits applies the "-N penalty to the triggering roll" rider
 * retroactively: if that penalty would have turned the triggering attack's
 * hit into a miss, the result is `{ turnedToMiss, newOutcome }` (the caller
 * drops the attack's damage, the same way an AC-bonus reaction does).
 *
 * #1402: `def.riders` (reviewed override riders):
 *  - `shiftFirst`: Step one square toward the attacker before the Strike (no
 *    reactions); a Step that fails or throws still lets the Strike happen.
 *  - `noMap`: the Strike is always made at the first (no-penalty) variant and
 *    touches no MAP bookkeeping -- as every counter-Strike already does.
 *  - `disruptOnCrit`: a critical-hit Strike disrupts the triggering action
 *    (`disrupted: true`); a triggering hit is then dropped like a turned-to-miss
 *    (`turnedToMiss`, `newOutcome: "failure"`), so every caller that already
 *    drops damage for a turned-to-miss does so here.
 *  - `noRangePenalty` (+ `noRangePenaltyThroughIncrement`): cancels the thrown
 *    Strike's range-increment penalty through that increment.
 *  - `pullFirst` (#1403): pull the target adjacent to the reactor first (Deadly Mandibles); a pull
 *    that moves nothing leaves the reaction unspent and returns `{ performed: false }`.
 * `deps.strideByPosture` and `deps.pullTokenToward` are test seams.
 * Returns `{ outcome, turnedToMiss, newOutcome, disrupted? }`.
 */
export async function executeCounterStrikeReaction(combat, chosen, attacker, decision, deps = {}) {
  const { reactor, def, ctx } = chosen;
  const riders = def.riders ?? {};
  const notes = [];
  // #1403: Deadly Mandibles pulls the creature adjacent BEFORE anything is spent. A pull that moves
  // nothing (no legal adjacent space) spends no reaction and rolls nothing; a target already adjacent
  // needs no pull.
  let outOfReach = false;
  if (riders.pullFirst) {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const distance = nearestSquares(reactor, attacker, gridSize, chebyshevSquares); // #4441
    if (distance > 1) {
      const pull = deps.pullTokenToward ?? pullTokenToward;
      let moved = 0;
      try {
        moved = Number((await pull(combat, reactor, attacker, distance - 1))?.movedSquares) || 0;
      } catch (err) {
        console.error(`${MODULE_ID} | #1403: ${reactor?.name}'s ${def?.label} pull failed:`, err?.message ?? err);
      }
      if (moved <= 0) return { performed: false, outcome: null, turnedToMiss: false, newOutcome: ctx.outcome };
      notes.push(`${reactor.name} pulls ${attacker?.name ?? "the creature"} ${moved} square${moved === 1 ? "" : "s"} toward it.`);
      outOfReach = nearestSquares(reactor, attacker, gridSize, chebyshevSquares) > 1; // #4441
    }
  }
  await markReactionUsed(combat, reactor.id, combat.round);
  if (outOfReach) {
    notes.push("The creature could not be pulled adjacent, so no Strike is made.");
    await postReactionChat(reactor, attacker, def, reactionDecisionNote(decision, notes.join(" ")));
    return { performed: true, outcome: null, turnedToMiss: false, newOutcome: ctx.outcome };
  }
  if (riders.shiftFirst) {
    try {
      const stride = deps.strideByPosture ?? seam.strideByPosture;
      const moved = await stride(combat, reactor, "approach", attacker, { maxSquares: 1, suppressReactions: true });
      notes.push(moved === "moved" ? `${reactor.name} shifts toward ${attacker?.name ?? "the attacker"}.` : `${reactor.name} could not shift (${moved}).`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1402: ${reactor?.name}'s ${def?.label} Step failed:`, err?.message ?? err);
    }
  }
  const extras = { report: {} };
  const modifiers = [];
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier === "function") {
    if (def.penalty) modifiers.push(new Modifier({ slug: def.id, label: def.label, modifier: def.penalty, type: "untyped" }));
    if (riders.noRangePenalty) {
      const gridSize = combat.scene?.grid?.size ?? 100;
      const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
      const strike = ctx.strike ?? (reactor.actor?.system?.actions ?? []).find((a) => (a.item?.slug ?? a.slug ?? a.label) === ctx.actionSlug);
      const offset = noRangePenaltyOffset(strike, nearestSquares(reactor, attacker, gridSize, chebyshevSquares) * gridDistanceFt, riders.noRangePenaltyThroughIncrement ?? 2); // #4441
      if (offset) modifiers.push(new Modifier({ slug: `${def.id}-no-range-penalty`, label: `${def.label} (no range increment penalty)`, modifier: offset, type: "untyped" }));
    }
  }
  if (modifiers.length) extras.modifiers = modifiers;
  if (ctx.strike) extras.strikeAction = ctx.strike;
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, attacker, ctx.actionSlug, 0, extras);
  notes.push(...(await applyRetaliateRiders(riders, { reactor, attacker, outcome }, { applyBasicSaveDamage }))); // #2011: Retaliate's bleed and Impersonating note
  let turnedToMiss = false;
  let newOutcome = ctx.outcome;
  let disrupted = false;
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
  // #1403: a skill check is not an attack roll, so there is no total to re-judge. Before the roll the
  // wrapper applies the penalty itself; after the fact (a player's own roll) it is too late for either.
  if (ctx.skillCheck && ctx.afterTheFact) {
    notes.push("The skill check was already rolled on the player's side, so this Strike came too late to apply its penalty or disrupt the action.");
  } else if (ctx.skillCheck && penalty && isHitOutcome(outcome)) {
    notes.push(`The skill check takes a ${penalty.value} ${penalty.type} penalty.`);
  }
  if (riders.disruptOnCrit && outcome === "criticalSuccess" && !(ctx.skillCheck && ctx.afterTheFact)) {
    disrupted = true;
    notes.push("Critical hit: the triggering action is disrupted.");
    if (isHitOutcome(ctx.outcome)) {
      turnedToMiss = true;
      newOutcome = "failure";
    }
  }
  await postReactionChat(reactor, attacker, def, reactionDecisionNote(decision, notes.join(" ")));
  return { outcome, turnedToMiss, newOutcome, ...(riders.disruptOnCrit ? { disrupted } : {}) };
}

/**
 * #1403: runs one chosen actionInReach reaction against a skill check that has NOT been rolled yet
 * (the wrapper awaits this): the reaction is spent and the limb Strike made at the roller. Returns
 * `{ penalty, cancel }` for the wrapper -- `penalty` is the def's "-N circumstance penalty to the
 * triggering roll" as a modifier descriptor when the Strike hit (Tail Lash; null for Wrappings Lash),
 * `cancel` is true when a critical hit disrupted the action (Wrappings Lash). A miss changes nothing.
 */
export async function commitSkillCheckReaction(combat, chosen, roller, _check, _context) {
  const { def } = chosen;
  const result = await executeCounterStrikeReaction(
    combat,
    { ...chosen, ctx: { ...chosen.ctx, skillCheck: true, outcome: null } },
    roller,
    { source: "policy", rationale: null },
  );
  const retro = def.retroactivePenalty;
  const penalty =
    retro && isHitOutcome(result.outcome)
      ? { slug: def.id, label: def.label, modifier: Number(retro.value), type: retro.type ?? "circumstance" }
      : null;
  return { penalty, cancel: result.disrupted === true };
}

/**
 * #1403: the fallback for a skill check the Check.roll wrapper never saw -- a player's own roll on a
 * player client (the wrapper's commit writes the combat flag, so it is GM-only). From the chat card,
 * the reaction's Strike still happens, but AFTER the fact: it can apply no -2 and cancel nothing, and
 * its chat note says so. A check the wrapper already answered carries SKILL_REACTION_HANDLED_OPTION
 * and is skipped. Active GM only; registered against `createChatMessage` in module.mjs.
 */
export async function handleSkillCheckForReactions(message) {
  if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
  const context = message.flags?.pf2e?.context;
  if (context?.type !== "skill-check") return;
  const options = Array.from(context.options ?? []);
  if (options.includes("secret") || options.includes(SKILL_REACTION_HANDLED_OPTION)) return;
  if (!isActionSkillCheck(options, context.action)) return;
  const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's roll
  if (!found0 || found0.combatant.isDefeated) return;
  const { combat, combatant: roller } = found0;
  try {
    const found = collectActionInReachSkillOptions(combat, roller, { type: context.type, options, action: context.action ?? null, slug: null });
    if (!found.length) return;
    await resolveReactions(combat, { trigger: "actionInReach", mover: roller, options: found }, (chosen, decision) =>
      executeCounterStrikeReaction(combat, { ...chosen, ctx: { ...chosen.ctx, skillCheck: true, afterTheFact: true, outcome: null } }, roller, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1403: skill-check reaction fallback failed:`, err?.message ?? err);
  }
}

/**
 * #1893: `createChatMessage`, active GM only: a creature's Escape skill check (the system action's card, roll
 * option `action:escape`; an unarmed Escape is an attack roll and is not a skill check) that critically failed
 * gives the creature holding it its Savage / Tear Flesh Strike. Registered against `createChatMessage` in
 * module.mjs. Never throws.
 */
export async function handleEscapeCritFail(message) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check") return;
    if (!Array.from(context.options ?? []).includes("action:escape") && context.action !== "escape") return;
    if (context.outcome != null && context.outcome !== "criticalFailure") return;
    const found0 = findSceneCombatantForSpeaker(message, isModuleCombat); // #3154: no speaker.token on an unlinked actor's roll
    const combat = found0?.combat;
    const roller = found0?.combatant;
    if (!roller || roller.isDefeated) return;
    if (message.id) {
      if (escapeCardsHandled.has(message.id)) return;
      escapeCardsHandled.add(message.id);
      if (escapeCardsHandled.size > 200) escapeCardsHandled.delete(escapeCardsHandled.values().next().value);
    }
    const found = collectEscapeCritFailOptions(combat, roller, { outcome: context.outcome ?? null, roll: message.rolls?.[0] ?? null });
    if (!found.length) return;
    await resolveReactions(combat, { trigger: "escapeCritFail", mover: roller, options: found }, (chosen, decision) =>
      executeCounterStrikeReaction(combat, chosen, roller, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1893: escape-critical-failure reaction failed:`, err?.message ?? err);
  }
}

async function executeAllyProtectionBody(combat, chosen, attacker, target, decision) {
  const { reactor, def, ctx } = chosen;
  if (def.kind === "allyFree") return executeLiberatingStep(combat, chosen, attacker, target, decision, ctx.trigger ?? "damage");
  await markReactionUsed(combat, reactor.id, combat.round);
  const level = reactor.actor?.system?.details?.level?.value ?? reactor.actor?.level;
  if (def.kind === "selfChoice") return executeIronCommand(combat, chosen, attacker, decision, level);
  let resistance = ctx.resistance ?? championAllyResistance(level); // #1887: an NPC protector's own number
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
    const enfeebled = ctx.glimpse?.enfeebled ?? 2; // #1887: the item's own Enfeebled value (the champion's is 2)
    const choiceOutcome = await chooseEnemyOutcome({
      combat,
      reaction: def.enemyChoice === "glimpse" ? "glimpse-of-redemption" : def.id, // #1887: the NPC row shares the policy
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
        `${attacker.name} refuses (${choiceOutcome.source}): ${target.name} resists ${resistance} against the triggering damage; ${attacker.name} becomes Enfeebled ${enfeebled} until the end of its next turn.`,
      );
      after = async () => {
        const applied = await applyNpcAbilityCondition(attacker.actor, { slug: "enfeebled", value: enfeebled });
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
  if (def.aegis && ctx.aegis) after = aegisAfterStep(combat, reactor, attacker, ctx, def); // #1887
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

/** #959: the reaction Strike a dying creature makes (Final Spite, Death
 * Frenzy, Death Slam), before it is defeated. */
async function executeDyingStrike(combat, reactor, ctx) {
  const outcome = await rollAndApplyStrikeAtVariant(combat, reactor, ctx.target, ctx.actionSlug, 0);
  return { performed: true, outcome, target: ctx.target };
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
  else if (def.kind === "exitStage") result = await executeExitStage(combat, reactor, ctx.item, EXIT_STAGE_CORE); // #2458
  return result;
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
  // #4370: the blast's pending record is gone before it detonates, so the usual hold (autoResolveIfDecided waits for pending blasts) no longer applies; a foe it kills would let
  // the combat end while creatures in the emanation still have to save and take damage. The combat is held (as a resolution in progress is) until every blast has finished; the caller's
  // own re-check (maybeResolveCombat) ends it afterwards. A hold another resolution already owns is left alone.
  const holding = due.length > 0 && !resolvingCombatIds.has(combat.id);
  if (holding) resolvingCombatIds.add(combat.id);
  try {
    for (const blast of due) {
      await removePendingBlast(combat, blast.id);
      await detonateBlast(combat, blast);
    }
    // #4370: the kills' own hook chains (updateActor, createItem, updateCombatant in module.mjs) are detached from the damage and still write (the corpse record on the token);
    // they settle here, inside the hold, before the caller's re-check can end the combat and delete the tokens.
    if (due.length) await settleHookChains();
  } finally {
    if (holding) resolvingCombatIds.delete(combat.id);
  }
  return due.length > 0;
}

/**
 * #1864: executes Punishing Momentum's Strike option: one Strike with the row's limb at a creature the mover still
 * holds, in reach where it stands, with the row's circumstance bonus on the attack roll only (the damage is the
 * Strike's own). Nothing moves and the grab is kept. Spends the action's frequency and recharge like any move
 * ability. A target that is not held, defeated or out of reach, or a stale row, performs nothing. Never throws past
 * the Strike itself.
 */
async function executeHeldStrike(combat, combatant, candidate, item, descriptor, target, { gridSize, gridDistanceFt }) {
  const option = descriptor.plan.carryVia?.strikeOption;
  if (!option) return { performed: false };
  if (target.isDefeated || !currentGrabTargets(combat, combatant).some((g) => g.target.id === target.id)) return { performed: false, reason: "not-held" };
  const actions = npcMoveStrikeActions(combatant.actor, [option.limb], gridDistanceFt);
  const action = npcMoveStrikeFrom(combat, combatant, target, tokenCell(combatant.token, gridSize), actions, gridSize);
  if (!action) return { performed: false, reason: "out-of-reach" };
  const uses = item.system?.frequency?.value;
  if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
  await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), descriptor.rechargeFormula);
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #1864: posting ${item.name} failed:`, err.message);
  }
  const extras = {};
  const note = `+${option.circumstanceBonus} circumstance to the attack roll`;
  const Modifier = game.pf2e?.Modifier;
  if (typeof Modifier === "function") {
    extras.modifiers = [new Modifier({ slug: "punishing-momentum", label: item.name, modifier: option.circumstanceBonus, type: "circumstance" })];
  }
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, action.slug, mapIncrement, extras);
  return {
    performed: true, moveStatus: "stayed", attacks: 1, strikeOutcomes: [outcome ?? null], strikeSkipped: null,
    strikeRecords: [{ slug: action.slug, targetId: target.id, outcome: outcome ?? null }],
    riders: [typeof Modifier === "function" ? note : `${note} (not applied: no Modifier class)`],
    gmNote: null,
  };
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
  let affected = affectedCreaturesAlongPath(combat, mover, path, { feet: rider.feet, gridSize, gridDistanceFt });
  // #1864: "enemies" (Shoving Shield Wall) leaves allies and neutrals alone; the other path-damage texts say "each creature".
  if (rider.enemiesOnly) {
    const enemyIds = new Set(combatantOpponents(combat, mover).map((c) => c.id));
    affected = affected.filter((c) => enemyIds.has(c.id));
  }
  return rollSharedDamageAndSaves(combat, mover, affected, {
    rollOptions: rider.rollOptions ?? null, // #3385: set where the plan is built, from the ability's own text
    parts: [{ formula: rider.formula, type: rider.type }],
    save: rider.save,
    dc: rider.dc,
    flavor: "along its path",
    lead: "Path damage",
  });
}

/**
 * #1862: a carry entry's `dragRider` (Rough Rampage) for the creature the carrier just dragged along.
 * The damage is rolled ONCE through the shared damage-and-basic-save body, then a failure applies the
 * entry's Clumsy (a critical failure its stronger one) with no duration; the Clumsy the module really
 * added is recorded on the grab record's carry block so the grab ending takes it off again
 * (settleCarry). The captive is the grab record's target; no record, a defeated captive or a
 * `dragRider`-less entry is a no-op. Never throws; a failure becomes a GM line.
 * Returns `{ results: [{ targetId, outcome, text }], lines }`.
 */
export async function applyCarryRider(combat, combatant, item, entry) {
  const none = { results: [], lines: [] };
  try {
    const rider = entry?.dragRider;
    const record = grabRecordOf(combat, combatant?.id);
    if (!rider || !record?.carry) return none;
    const captive = Array.from(combat.combatants ?? []).find((c) => c.id === record.targetId);
    if (!captive?.actor || captive.isDefeated) return none;
    const hit = await rollSharedDamageAndSaves(combat, combatant, [captive], {
      parts: [{ formula: riderDamageFormula(rider), type: rider.type }],
      save: rider.save,
      dc: rider.dc,
      flavor: `dragging ${captive.name ?? "its captive"} (${item?.name ?? "carry"})`,
      lead: item?.name ?? "Carry",
    });
    const [done] = hit.results;
    // The damage may have defeated the captive (which ends the grab and its carry): nothing more to add.
    const still = grabRecordOf(combat, combatant.id);
    if (done && still?.targetId === captive.id && !captive.isDefeated) {
      const block = riderDegreeBlock(rider, done.outcome);
      if (block.conditions.length) {
        const slug = block.conditions[0].slug;
        const before = riderConditionValueOf(captive.actor, slug);
        const applied = await applyNpcAbilityDegree(combat, combatant, item, captive, block);
        const gained = Math.max(0, riderConditionValueOf(captive.actor, slug) - before);
        if (gained > 0) {
          const prior = still.carry?.clumsyApplied?.slug === slug ? Number(still.carry.clumsyApplied.value) || 0 : 0;
          await setGrabCarry(combat, combatant.id, { clumsyApplied: { slug, value: prior + gained } });
        }
        hit.lines.push(`${captive.name ?? "The captive"}: ${applied}`);
      }
    }
    return hit;
  } catch (err) {
    console.error(`${MODULE_ID} | #1862: the carry rider failed:`, err?.message ?? err);
    return { results: [], lines: [`${item?.name ?? "Carry"}: the damage and condition rider failed (${err?.message ?? err}); resolve it by hand.`] };
  }
}

/** Rolls the given Strikes against `target` one after another (each at its
 * own MAP variant), stopping once the target is defeated. Returns the
 * outcomes of the Strikes really made. */
async function npcStrikeSeries(combat, combatant, target, actionSlug, variants, extras = null) {
  const outcomes = [];
  // #1047: a Dispelling Strike line (set by the post-hit rider) rides on the
  // outcomes array so strikeResultText reports it with the Strike.
  const report = extras?.report ?? {};
  const withReport = extras?.report ? extras : { ...extras, report };
  for (const variant of variants) {
    if (target.isDefeated || combatant.isDefeated) break;
    outcomes.push((await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, variant, withReport)) ?? null);
    if (report.dispel) {
      (outcomes.dispelLines ??= []).push(report.dispel);
      delete report.dispel;
    }
  }
  return outcomes;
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
        text.push(await grantStrikeBuffExtraAction(combat, combatant, buff, { getAgentTurnState, setAgentTurnState })); // #3972: one extra action for any mix of sources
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

/**
 * #1047: Dimensional Ambush. Re-plans the destination, casts the innate
 * Translocate, displaces the token there and Strikes with the item's own
 * extra-dice toggle (`power-attack`, three DamageDice) switched on, always
 * off again in `finally`. The Strike counts as `mapCount` attacks. No
 * destination, a failed cast or a blocked move aborts before the Strike
 * (`{ aborted: true }`: nothing is spent).
 */
async function executeCastThenStrike(combat, combatant, item, descriptor, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const { params } = descriptor;
  const plan = planDimensionalAmbush(combat, combatant, item, descriptor, target);
  if (!plan) return { aborted: true, reason: "no destination" };
  const cast = await castInnateSpell({ combatant, spellSlug: params.spellSlug });
  if (!cast.cast) return { aborted: true, reason: `${params.spellSlug} could not be cast` };
  await emitOwnSpellCast(combatant); // #1699
  const token = combatant.token;
  try {
    await placeToken(token, { x: plan.cell.gx * gridSize, y: plan.cell.gy * gridSize }); // #3820
  } catch (err) {
    console.error(`${MODULE_ID} | #1047: ${combatant.name}'s teleport failed:`, err?.message);
    return { aborted: true, reason: "the destination is blocked" };
  }
  await releaseGrab(combat, combatant); // RAW: teleporting ends a grab the mover holds (#933)
  await releaseStolenItems(combatant.actor, token, { reason: "teleport", at: { x: plan.cell.gx * gridSize, y: plan.cell.gy * gridSize } }); // #1979
  const actor = combatant.actor;
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  let outcomes = [];
  try {
    await actor.toggleRollOption(plan.toggle.domain, plan.toggle.option, item.id, true);
    outcomes = await npcStrikeSeries(combat, combatant, target, plan.action.slug, [mapIncrement]);
  } finally {
    try {
      await actor.toggleRollOption(plan.toggle.domain, plan.toggle.option, item.id, false);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1047: could not clear the ${plan.toggle.option} toggle:`, err?.message);
    }
  }
  return {
    attacks: params.mapCount,
    strikeRecords: outcomes.map((outcome) => ({ slug: plan.action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: `teleports next to the target; ${strikeResultText(outcomes)}`, tone: strikeTone(outcomes) }],
    gmLines: [],
  };
}

/** #1672: Flay (Skitterstitch, Skinstitch). One Strike at the current MAP through
 * npcStrikeSeries. A hit (success or critical success) records `setMemory` for
 * Stitch Skin; if the Strike also dealt damage and the target still stands, a
 * persistent bleed is added.
 *
 * "Dealt damage" is the target's own HP+temp HP dropping across the Strike (the
 * Strike path applies damage through the system and reports nothing back), and
 * only counts when the Strike also rolled a total above 0 (seen through an
 * observing onDamage that returns false so the damage is still applied normally).
 * APPROXIMATION: when the target's HP is unreadable, a rolled total above 0 is
 * treated as damage dealt. The persistent bleed goes through the system's own
 * applyDamage with a persistent DamageRoll (the same path the critical deck uses,
 * #50), which creates the persistent-damage condition with its default flat DC 15. */
async function executeStrikeWithBleedOnDamage(combat, combatant, item, descriptor, target) {
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const { params } = descriptor;
  const [action] = npcStrikeActions(combatant.actor, params.limb, gridDistanceFt);
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  let rolledTotal = 0;
  const extras = {
    onDamage: async (roll) => {
      rolledTotal += Number(roll?.total) || 0;
      return false; // observe only: the Strike applies its own damage
    },
  };
  const poolBefore = actorHpPool(target.actor);
  const outcomes = await npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement], extras);
  const poolAfter = actorHpPool(target.actor);
  const text = [strikeResultText(outcomes)];
  const gmLines = [];
  const hit = outcomes.length === 1 && isHitOutcome(outcomes[0]);
  if (hit) {
    try {
      await setAbilityMemory(combat, combatant.id, params.setMemory, "succeeded");
      const dealt = rolledTotal > 0 && (poolBefore == null || poolAfter == null ? true : poolAfter < poolBefore);
      if (!dealt) {
        text.push("no damage dealt: no bleed");
      } else if (!target.isDefeated) {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(params.bleed.formula.replace("[bleed]", "[persistent,bleed]"));
        await roll.evaluate();
        await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: counter a bleed rider of a Strike that offered reactions
        text.push(`${params.bleed.formula.replace("[bleed]", "")} persistent bleed`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1672: ${item.name}'s bleed failed:`, err?.message);
      gmLines.push(`${item.name}: the persistent bleed failed (${err?.message}) -- apply ${params.bleed.formula.replace("[bleed]", "")} persistent bleed by hand`);
    }
  }
  return {
    attacks: outcomes.length,
    strikeRecords: outcomes.map((outcome) => ({ slug: action.slug, targetId: target.id, outcome })),
    results: [{ targetId: target.id, text: text.join("; "), tone: strikeTone(outcomes) }],
    gmLines,
  };
}

/** Rolls one strike at a specific MAP `variantIndex` against `target` and
 * applies damage on a hit — the same dialog-suppression/roll/damage/
 * applyDamage sequence rollAndApplyStrike already uses, generalized to a
 * caller-chosen variant instead of always variants[0].
 * #931: `extras` (reaction Strikes only) adds roll options / modifiers to
 * the attack roll (Twisting Tail's -2) and `extras.report.pushed` reports a
 * successful push rider (Wing Rebuff's disruption). */
function rollAndApplyStrikeAtVariant(...args) { return withModuleRoll(() => rollAndApplyStrikeAtVariantMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
  target = spellTargetView(combatant.combat, combatant.token, target); // #4486: a troop target's nearest seen segment decides the cast, the save and the condition
  const routed = await castDebuffViaDegreeRow(SPELL_DEGREE_CORE, combatant, target, spellId, entryId, { save }); // #3900: a spell with a reviewed row casts through it
  if (routed.handled) return routed.outcome;
  const flatMiss = (t) => lightFlatCheckMisses(combatant.combat ?? combatant.parent ?? null, combatant, t, { attackName: "spell" }); // #4132: RAW Concealed (DC 5) / Hidden (DC 11); a miss is "success" (unaffected: these return SAVE degrees)

  const saveStat = target.actor?.saves?.[save];
  if (!saveStat) return null;

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
  });
  try {
    const targetRef = { document: target.token };
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    if (await flatMiss(target)) return "success"; // #4132: no save, no condition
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
      enterModuleCondition();
      try {
        await target.actor.increaseCondition(
          slug,
          value != null ? { value } : undefined,
        );
      } finally {
        leaveModuleCondition();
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
function castHealSpellAndApply(...args) { return withModuleRoll(() => castHealSpellAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
function castDualHealAndApply(...args) { return withModuleRoll(() => castDualHealAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
export function castDualAreaAndApply(...args) { return withModuleRoll(() => castDualAreaAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
export function castTargetCountSpellAndApply(...args) { return withModuleRoll(() => castTargetCountSpellAndApplyMarked(...args)); } // #2543: the marker for the human-combat-sound hook

const DEFAULT_TIMED_STRIKE_SEAM = Object.freeze({ pick: pickTimedStrike, strikeAt: (...args) => rollAndApplyStrikeAtVariant(...args) });
const currentTimedStrikeSeam = () => getTimedStrikeSeamState() ?? DEFAULT_TIMED_STRIKE_SEAM; // #2728: the value lives in combat-state.mjs, the default stays here
/** Test seam: replaces `pick` and/or `strikeAt` (null restores both). */
export function setTimedStrikeSeam(overrides) {
  setTimedStrikeSeamState(overrides ? { ...DEFAULT_TIMED_STRIKE_SEAM, ...overrides } : null);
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
    await placeToken(token, { x: resolved.destination.x, y: resolved.destination.y }); // #3820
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

/** #910: Lunge -- "Make a Strike with a melee weapon, increasing your
 * reach by 5 feet for that Strike." The feat's own rule elements (a
 * toggleable `lunge` RollOption in the default "all" domain, plus an
 * ActiveEffectLike adding 5 ft to reach predicated on it) are switched on
 * for exactly this Strike, then off again. Rolled at the turn's current
 * MAP; counts as one attack. */
async function executeLunge(combat, combatant, candidate, target) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const distance = nearestSquares(combatant, target, gridSize, chebyshevSquares); // #4441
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
async function executeTargetedStrikeFeat(combat, combatant, item, descriptor, target, { extraDice = 0, skipUse = false, mapExtra = 0, strikeFields = null } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!combatantsSee(combat, combatant, target)) return { performed: false };
  const distance = nearestSquares(combatant, target, gridSize, chebyshevSquares); // #4441
  const action = strikeFields?.action ?? targetedStrikeActionFor(combatant.actor, descriptor, distance, gridDistanceFt); // #3163: a sequence step may name its Strike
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
    outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, actionSlug, mapIncrement, strikeFields?.extras ?? null); // #3163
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
    // #1859: whether the Strike really took HP off its target (Coordinated Charge reads it).
    strikeDamaged: [hitPointsOf(target.actor) < hpBefore],
    text: rider ? `${attackText}; ${rider}` : attackText,
    tone: outcome === "success" || outcome === "criticalSuccess" ? "success" : outcome ? "failure" : "neutral",
    ...(gmLines.length ? { gmNote: gmLines.join("\n") } : {}),
  };
}

/** #2285: the core collaborators gunslinger-shot-feats.mjs gets (it never imports this file, #2388). */
const SHOT_FEAT_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, applyMisfire, getAgentTurnState, createZone, resolveImmuneUntil, HIT_TONES, REACH_EPSILON });

/** #2281: the core collaborators called-shot.mjs gets (it never imports this file, #2388). */
const CALLED_SHOT_CORE = Object.freeze({ rollAndApplyStrikeAtVariant, getAgentTurnState, strikeUsable, REACH_EPSILON });

/** #2251: the core collaborators trick-shot.mjs gets (it never imports this file, #2388). */
const TRICK_SHOT_CORE = Object.freeze({ getAgentTurnState, strikeUsable, withDialogsSuppressed, rollSharedDamageAndSaves, classDcOf, coverItemTokensForCombat, hasLineOfSight, pf2eDistanceFeet, REACH_EPSILON });

/** #3164: the core collaborators reload-composition-feats.mjs gets (it never imports this file, #2388): the Shove and Demoralize run through the module's own maneuver check and outcome. */
const RELOAD_COMPOSITION_CORE = Object.freeze({
  reloadOneInteract, spendFirearmRound, resolveOpponentForTurn, hasLineOfSight, chebyshevSquares, pf2eDistanceFeet, getAgentTurnState,
  mapModifier: computeManeuverMapModifier, itemModifier, rollSharedDamageAndSaves, classDcOf, pushTokenAway,
  shove: async (combat, combatant, target, modifiers) => {
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("shove", combatant, target, { modifiers }));
    return outcome ? { outcome, text: await applyManeuverOutcome("shove", combat, combatant, target, outcome) } : null;
  },
  demoralize: async (combat, combatant, target) => {
    if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return "immune";
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
    return outcome ? { outcome, text: await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill) } : null;
  },
});

/** #2831: the core collaborators word-of-advice.mjs gets (it never imports this file, #2388). */
const INFESTED_SHADOW_CORE = Object.freeze({ combatantOpponents, pf2eDistanceFeet, npcStrikeActions, actionItemSlug, featGatingTraits, placementDepsFor: (combat, user) => forcedMoveDepsFor(combat, user).reads, sceneTokens: (combat) => Array.from(combat.scene?.tokens?.contents ?? combat.scene?.tokens ?? []), getAgentTurnState, isHitOutcome, npcStrikeSeries, applyNpcAbilityDegree, afflictionDeps, applyExposure, whisperGmContent }); // #3743

/** #1876: Scatter Blast's critical failure. Breaks the firearm (the durability model: broken, not destroyed) and
 * deals its normal weapon damage -- fundamental and property runes included, read through the Strike's own
 * `damage({ getFormula: true })`, confirmed on a live Foundry 14 world to return a string such as "1d6 bludgeoning" --
 * to every non-defeated creature within 20 feet of the shooter (the shooter included), each with its own basic
 * Reflex save against the shooter's class DC. When the formula cannot be read the firearm still breaks and a GM
 * note asks for the damage to be rolled by hand. */
export async function explodeFirearm(combat, combatant, weapon) {
  const actor = combatant.actor;
  const lines = [];
  const strike = (actor.system?.actions ?? []).find((a) => a?.type === "strike" && a.item?.id === weapon.id);
  let parts = null;
  try {
    parts = damagePartsFromFormula(await strike?.damage?.({ getFormula: true }));
  } catch (err) {
    console.warn("#1876: could not read the firearm's damage formula:", err?.message ?? err);
  }
  const snap = snapshotItem(weapon);
  const broke = snap ? itemBreak(snap) : null;
  if (broke?.nowBroken) await weapon.update({ "system.hp.value": broke.newHp });
  else if (!broke?.wasBroken) {
    // #2341: no hit points to break (the compendium Blunderbuss is 0/0): the module's own broken marker.
    await markFirearmBroken(weapon);
    lines.push(`The ${weapon.name} has no hit points, so it is marked broken by the module (flag firearmBroken): it cannot be used until repaired; clear the flag once it is.`);
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  // #4431: a troop is tested on every segment token, and each segment within 20 feet saves by itself
  const victims = creaturesBySegment(
    combat.combatants.filter((c) => c.token && !c.isDefeated), troopTokens, segmentViewOf,
    (token) => pf2eDistanceFeet(combatant.token, token, gridSize, gridDistanceFt) <= 20 + REACH_EPSILON,
  );
  if (!parts) {
    lines.push(`The ${weapon.name}'s damage could not be read: roll its normal damage by hand for ${victims.map((v) => v.name).join(", ")} (basic Reflex save, class DC ${classDcOf(actor) ?? "?"}).`);
    return { results: [], lines };
  }
  const shared = await rollSharedDamageAndSaves(combat, combatant, victims, { parts, save: "reflex", dc: classDcOf(actor), flavor: "(Scatter Blast explosion)", lead: "Explosion", rollOptions: areaDamageOptionsFor({ area: "burst" }) }); // #3385
  return { results: shared.results, lines: [...lines, ...shared.lines] };
}

/** #1876: Risky Reload, Final Shot and Scatter Blast. Everything is re-read now, as for the other Gunslinger feats. */
async function executeMisfireFeat(combat, combatant, candidate, now, { kind, target, feet, noop }) {
  if (!misfireRulePinned()) return noop;
  const actor = combatant.actor;
  const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
  if (!weapon || !isRangedFirearm(weapon) || !firearmFunctional(weapon)) return noop;
  const notes = [];
  let upgradeSuccess = false;
  if (kind === "riskyReload") {
    const range = maxRangeFeet(weapon);
    if (!reloadsWithOneInteract(actor, weapon) || range === null || feet > range + REACH_EPSILON) return noop;
    if (!(await reloadOneInteract(actor, weapon.id))) return noop;
  } else if (kind === "finalShot") {
    const increment = rangeIncrementFeet(weapon);
    if (!isLoadable(weapon) || loadedRounds(weapon) !== 0 || !reloadsWithOneInteract(actor, weapon) || blackPowderCount(actor) < 3) return noop;
    if (increment === null || feet > increment + REACH_EPSILON) return noop;
    if (!(await reloadOneInteract(actor, weapon.id))) return noop;
    if (!(await spendBlackPowder(actor, 3))) notes.push(`${now.item.name}: the three extra black powder doses could not all be spent -- adjust the inventory by hand.`);
    upgradeSuccess = true;
  } else {
    const increment = rangeIncrementFeet(weapon);
    if (scatterFeet(weapon) === null || !ammoLoaded(weapon) || increment === null || feet > increment + REACH_EPSILON) return noop;
    notes.push(`${now.item.name}: the +20 ft range increment and +20 ft scatter radius are not modelled; the shot was taken inside the normal first increment.`);
  }
  const { mapIncrement } = getAgentTurnState(combat, combatant.id);
  const rolled = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, upgradeSuccess ? { upgradeSuccessToCrit: true } : null);
  if (rolled === null || rolled === undefined) {
    // The firearm was already reloaded (and the doses spent); the Strike could not be made.
    return { performed: true, attacks: 0, results: [], text: `${now.item.name}: reloaded, but no Strike could be made`, tone: "failure", gmNote: [...notes, `${now.item.name}: no Strike could be made after the reload.`].join("\n") };
  }
  let outcome = rolled;
  const texts = [`${weapon.name}: ${rolled}`];
  if (rolled === "failure" || rolled === "criticalFailure") {
    const misfire = await applyMisfire(combat, combatant, weapon);
    if (misfire) {
      outcome = "criticalFailure"; // a misfire from an attack retroactively makes it a critical failure
      texts.push(misfire.text);
    }
    if (kind === "scatterBlast" && rolled === "criticalFailure") {
      const blast = await explodeFirearm(combat, combatant, weapon);
      texts.push(`the ${weapon.name} explodes${blast.results.length ? ` (${blast.results.map((r) => `${combat.combatants.get?.(r.targetId)?.name ?? r.targetId}: ${r.outcome}`).join(", ")})` : ""}`);
      notes.push(...blast.lines);
    }
  }
  if (kind === "finalShot" && !combatant.isDefeated) {
    try {
      await actor.createEmbeddedDocuments("Item", [finalShotAftermathSource(combatant, now.item)]);
      texts.push("Off-Guard and Stunned 1 until the start of your next turn");
    } catch (err) {
      console.warn("#1876: Final Shot's aftermath effect failed:", err?.message ?? err);
      notes.push(`${now.item.name}: apply Off-Guard and Stunned 1 (until the start of your next turn) by hand.`);
    }
  }
  return {
    performed: true,
    attacks: 1,
    strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
    results: [{ targetId: target.id, text: texts.join("; "), tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

// Moved names the core still uses but did not export (it imports them back):
export { executeAllyProtectionBody, rollAndApplyStrikeAtVariant, resolveStrikeReactions, INFESTED_SHADOW_CORE, walkWithMoveReactions, castDualHealAndApply, executeDeathReaction, TRICK_SHOT_CORE, executeHeldStrike, npcStrikeSeries, executeStrikeAgainstGrabbed, executeExtendedReachStrike, executeTwoTargetStrikes, executeEachInReach, executeStrikePlusSelfBuff, executeStrikeWithBleedOnDamage, executeCastThenStrike, currentTimedStrikeSeam, applyNpcReleaseCorpse, applyNpcCorpseMoveBlast, executeTargetedStrikeFeat, RELOAD_COMPOSITION_CORE, executeMisfireFeat, SHOT_FEAT_CORE, CALLED_SHOT_CORE, executeLunge, executeTwinFeint, castDebuffSpellAndApplyCondition, castMultiStrikeBundleAndApply, castHealSpellAndApply };
