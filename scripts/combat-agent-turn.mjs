/**
 * #2728 PR 11 of the recursive-group series: layers 27-29 of scripts/dungeon-combat.mjs, moved here verbatim -- the agent-turn setup
 * measurement, the pending agent turn with its candidate list, the feat-candidate executor and the NPC grab reactions.
 * No seam function lives here (armAgentTimeout moves in PR 12).
 * Everything below depends only on non-core modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { withTechnologyControl } from "./technology-control-combat.mjs"; // #2340
import { withoutRefusedStrides } from "./stride-refusal.mjs"; // #3710
import { mistEscapeCandidates } from "./mist-escape.mjs"; // #2127
import { dropWispRestricted } from "./corpselight.mjs"; // #2301
import { getRunState } from "./dungeon-runner.mjs";
import { knownInfoField } from "./strategic-assessment.mjs";
import { buildHeldPendingTurn } from "./scratch-hold-ai.mjs"; // #3082
import { vocabularyKeys, buildCandidateList, buildDecisionContext, parseConditionsByOutcome, hasSpellUsesRemaining, hasSpellSlotRemaining, parseBreathWeaponEffect, parseMultiStrikeBundle, parseChainHopDistance, parseActionGlyphTiers, parseTargetCountFormula, buildManeuverVocabulary, buildFeatVocabulary, buildNpcMoveVocabulary, buildNpcStrikeVocabulary, buildNpcSelfVocabulary, withLightFacts } from "./agent-candidates.mjs";
import { NOOP_TIMER, createSetupTimer } from "./setup-timing.mjs";
import { describeNpcMove } from "./npc-move-parse.mjs";
import { loadStrikeSaveTable } from "./npc-strike-save.mjs"; // #2379
import { loadMoveSaveTable } from "./npc-move-save.mjs";
import { loadDiveTable } from "./npc-powerful-dive.mjs"; // #2397
import { takeoffFor } from "./flyer-takeoff.mjs"; // #2917, #3256
import { hoverLandFor } from "./flyer-fall.mjs"; // #3256
import { landMountFor } from "./mount-land.mjs"; // #3643
import { loadHatTossTable } from "./hat-toss.mjs"; // #2758
import { controlledTurnMode } from "./controlled-creature.mjs"; // #2965
import { withThrallOrders } from "./controlled-creature-turn.mjs"; // #2965, #3291, #3531
import { riderFor, conditionFactsOf } from "./strike-target-riders.mjs"; // #2790
import { grabHoldsOf } from "./grab-limb-holds.mjs"; // #1917
import { loadSuspendBrandTable } from "./suspend-soul.mjs"; // #2766
import { loadPleromaTable } from "./pleroma-spheres.mjs"; // #2981
import { bondedCandidateFilter } from "./bond-lifecycle.mjs"; // #2011
import { loadFireTable } from "./npc-fire-abilities.mjs"; // #1591
import { swallowedAttackLegal } from "./npc-swallow.mjs"; // #1421
import { movementLightFacts } from "./light-adapter.mjs"; // #1424
import { describeStrikePlus } from "./npc-strike-shapes.mjs";
import { loadSpellRiderTable } from "./npc-spell-riders.mjs";
import { sideActorUuids } from "./dispelling-spellstrike.mjs"; // #2226
import { loadTimedTable } from "./npc-timed-self-state.mjs"; // #1743, #1747
import { dropInhabitRestricted } from "./inhabit-body.mjs"; // #1674
import { charmCandidates, calmCandidates } from "./npc-spell-outcome.mjs";
import { dropSpeechRestricted } from "./steal-breath.mjs";
import { restrictCandidates, suppressCurseCandidates } from "./save-outcome-hooks.mjs";
import { buildNpcSummonVocabulary } from "./npc-summon-vocabulary.mjs";
import { dropFormRestricted, formNote } from "./form-state.mjs";
import { getCreatureLog } from "./creature-events.mjs"; // #1688
import { withRetchCandidates } from "./light-of-avarice-retch.mjs"; // #2353
import { inlineDcBonus } from "./inline-dc-bonus.mjs"; // #2270
import { dropRageRestricted, rageNote } from "./npc-rage-execute.mjs"; // #1668
import { onGrabRecorded } from "./dungeon-strike-riders.mjs";
import { findActiveMarkEffects, markAnnotation, stratagemRestriction, dropRestrictedStrikes, stratagemManeuverNotes } from "./targeted-feat-actions.mjs";
import { coverFireSpent } from "./cover-fire.mjs"; // #1878
import { devotedGuardianEntries, executeDevotedGuardian } from "./devoted-guardian.mjs"; // #2586
import { withBondedGuardians, placementEntry } from "./guardian-defenses.mjs"; // #2360
import { battleMedicineEntries, executeBattleMedicine } from "./battle-medicine.mjs"; // #2588
import { noCauseForAlarmEntries, executeNoCauseForAlarm } from "./no-cause-for-alarm.mjs"; // #2589
import { fatedDuelEntries, executeFatedDuel } from "./fated-duel-feat.mjs"; // #2175
import { filterDuelOpponents } from "./fated-duel-guards.mjs"; // #2175
import { readyRange } from "./spellshape-state.mjs";
import { splitSpellFields, castRankField } from "./spellshape-extra-targets.mjs"; // #2162, #4038
import { opponentEnergyTally } from "./energy-ablation.mjs"; // #4038
import { computeClearAsAirEntries, executeClearAsAirFeat } from "./clear-as-air-feat.mjs"; // #2167
import { computeFreshProduceEntries, computeEatProduceEntries, executeFreshProduceFeat, executeEatProduce } from "./fresh-produce-feat.mjs"; // #2170
import { executeElementalBlast } from "./elemental-blast.mjs"; // #2494, #3391
import { blastVocabulary, executeTwoElementInfusion, executeTwoElementBlast } from "./two-element-blast.mjs"; // #2169
import { computeConflagrationEntries, executeConflagrationFeat } from "./conflagration-walk-feat.mjs"; // #2168
import { pistolMoveEntries } from "./rocketing-strafe-pistol.mjs"; // #2317
import { initNpcFirearms } from "./stat-block-firearm.mjs"; // #2744
import { trickShotObjectsOf } from "./trick-shot.mjs"; // #2251
import { RECHARGE_FEAT_KINDS, spellCrashVictims } from "./spellstrike-recharge-feats.mjs"; // #3165
import { battleFormOfferFor } from "./battle-form-spells.mjs"; // #3958
import { shieldOfferFor } from "./shield-cantrip.mjs"; // #4026
import { commandOfferFor } from "./command-companion.mjs"; // #4113
import { wallOfFireEntries, executeWallOfFire } from "./wall-of-fire-execute.mjs"; // #1991
import { executePickUpDroppedWeapon, pickUpEntries } from "./dropped-weapon.mjs"; // #2277
import { loadOngoingTable } from "./npc-ongoing-effects.mjs"; // #2381
import { linePlacements } from "./npc-ongoing-execute.mjs"; // #4353
import { loadSoundMimicryTable } from "./sound-mimicry.mjs"; // #2765
import { loadEndedByTable } from "./npc-ended-by.mjs"; // #2382
import { loadBlindheimTable } from "./blindheim-light.mjs"; // #2271
import { dropTroopImmune, troopTokens } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { segmentTokenIdsInRange } from "./troop-area-fanout.mjs"; // #4393
import { selfConditionSlugs } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { MODULE_ID, combatantAllies, isSpellInScope, spellRangeSquares, isDualNatureTieredSpellInScope, dualNatureHarmfulTrait, isTargetCountSpellInScope, isAutoHitAreaSpellInScope, resolveAutoHitAreaTiers, minimumVariableCost, isAreaSpellInScope, isTierScalingAreaSpellInScope, isAttackSpellInScope, isDebuffSpellInScope, isChainSpellInScope, isBreathWeaponInScope, actionItemSlug, isMultiStrikeBundleInScope, matchMultiStrikeActionSlug, actorHasAnyConditionOf, IMMOBILIZING_CONDITION_SLUGS, grabLimbOf, MELEE_MANEUVER_SLUGS, sizeOkForManeuver, holdsAnItem, actorHasFeatSlug, strikeUsable, computeReloadVocabularyEntries, MELEE_REACH_SQUARES, npcMeleeReachFeet, ensureCarryTable, ensureImpaleTable, isActiveGmClient, spellDamageTypes, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isModuleCombat, noteAgentPhase, chebyshevSquares, pf2eDistanceFeet, nearestHazardousRegionPoint, actionReachSquares, isVariableCostSpellInScope, minimumTierRangeSquares, resolveAreaSpellTiers, isHealSpellInScope, healSpellCost, isBuffSpellInScope, computeConePlacements, computeAreaPlacements, computeManeuverAttackerProfile, getDemoralizeImmunityUntil, immuneToDemoralize, executeReload, hasLineOfSight, executeSpellshapeFeat } from "./combat-leaves.mjs"; // #2388
import { healSpellRangeSquares, isAbilityRecharged, computeSpellshapeEntries, computeElementalTransformationEntries, getAgentTurnState, setAgentTurnState, swallowRecordOf, carriedNameFor, tokensAdjacent, executeSelfEffectFeat, executeKineticAuraFeat, executeElementalTransformationFeat, withCompulsion, withForcedStrike } from "./combat-leaves-2.mjs"; // #2388
import { seekableSneakerIds, resolveReactions, collectGrabReactorOptions, computeCompositeVocabularyEntries, featureContextFor, coverInputFor, withSustainCandidates } from "./combat-leaves-3.mjs"; // #2388
import { nearestOpponent, combatantTargets, hiddenTargets, hiddenOpponentFacts, resolveOpponentForTurn, collectFastSwallowOptions, computeSelfEffectVocabularyEntries, computeNpcSummonEntries, computeTargetedSelfEffectVocabularyEntries, computeGunslingerVocabularyEntries, computeSpellstrikeVocabularyEntries, planStrideToward, computeNpcAbilityVocabulary, computeNpcMoveEntries, computeNpcStrikeEntries, computeNpcProseEntries, executeTargetedSelfEffectFeat } from "./combat-leaves-4.mjs"; // #2388
import { seam } from "./combat-seams.mjs"; // #2728
import { fatedDuelDeps, PISTOL_CORE } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, FLYER_CORE, BLAST_PARITY_CORE } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { applyBasicSaveDamage, finishDamageBy, WALL_OF_FIRE_CORE } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { executeCounterStrikeReaction, TRICK_SHOT_CORE, executeLunge, executeTwinFeint } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, executeSuddenCharge } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { RECHARGE_FEAT_CORE } from "./combat-strike-executors.mjs"; // #2728 PR 8
import { computeTargetedActionVocabularyEntries, executeTargetedActionFeat, executeGunslingerFeat } from "./combat-npc-abilities.mjs"; // #2728 PR 9
import { computeNpcSelfEntries, executeFastSwallowReaction, computeKineticAuraEntries, executeSpellstrike, executeSpellstrikeSupport } from "./combat-self-and-casts.mjs"; // #2728 PR 10

/**
 * #1403: wires the reactorGrabs reactions to `recordGrab` (active GM client only); called once at
 * `ready`, beside registerChampionGrabReactions. `recordGrab` notifies observers on EVERY call,
 * including a re-record of the same grab, so each grab (grabber, target, round) is answered once.
 * Returns the unsubscribe function.
 */
export function registerNpcGrabReactions() {
  const answered = new Set();
  return onGrabRecorded(async (combat, grabber, target) => {
    if (!isActiveGmClient()) return;
    const key = `${combat.id}:${grabber.id}:${target.id}:${combat.round}`;
    if (answered.has(key)) return;
    if (answered.size > 200) answered.clear();
    answered.add(key);
    try {
      const limb = grabLimbOf(combat, grabber.id, target.id); // #1865: the entry for this target
      const options = [...collectGrabReactorOptions(combat, grabber, target, limb), ...(await collectFastSwallowOptions(combat, grabber, target, limb))];
      if (!options.length) return;
      await resolveReactions(combat, { trigger: "reactorGrabs", mover: target, options }, (chosen, decision) =>
        chosen.def.shape === "useAbility"
          ? executeFastSwallowReaction(combat, chosen, target, decision)
          : executeCounterStrikeReaction(combat, chosen, target, decision),
      );
    } catch (err) {
      console.error(`${MODULE_ID} | #1403: grab reaction failed:`, err?.message ?? err);
    }
  });
}

/**
 * The current decision point for the due combatant, or `null` if there's
 * nothing for an external agent to decide right now (no combat due, the
 * current combatant isn't agent-controlled, or it's already defeated). The
 * *only* read surface `tools/agent-loop`'s poller uses — see module.mjs's
 * api.getPendingAgentTurn.
 */
export async function getPendingAgentTurn(combat, { timer = NOOP_TIMER } = {}) {
  // #1207: `timer` only measures; the result is identical with or without it.
  return buildHeldPendingTurn(combat, () => timer.time("total", () => buildPendingAgentTurn(combat, timer)), { getAgentTurnState, setAgentTurnState, vocabularyKeys }); // #3082 (held: every vocabulary entry is a candidate)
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
    !(combatant.getFlag(MODULE_ID, "agentControlled") || controlledTurnMode(combat, combatant) === "ai") || // #2965
    // #983: a minion is never polled for its own decision.
    combatant.getFlag(MODULE_ID, "minionOf")
  )
    return null;

  await initNpcFirearms(combatant.actor); // #2744: record each NPC firearm's model once, before its rounds are read
  const turnState = getAgentTurnState(combat, combatant.id);
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;

  const rawOpponents = filterDuelOpponents(combat, combatant, combatantTargets(combat, combatant)); // #2175: a duelist's opponents are only the other duelist
  const hiddenCombatants = filterDuelOpponents(combat, combatant, hiddenTargets(combat, combatant)); // #4132: the Combatants (not the summaries) behind the facts below, for the dual-harm tier pool
  const hiddenFacts = hiddenOpponentFacts(combat, combatant, hiddenCombatants, { gridSize, gridDistanceFt }); // #4075: light-hidden opponents, offered only to Strike and the single Elemental Blast (they roll the DC 11 flat check)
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
      ...(conditionFactsOf(c.actor) ? { conditionFacts: conditionFactsOf(c.actor) } : {}), // #2790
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
    // #1421: from inside a swallower only unarmed or light-Bulk-or-less weapon attacks.
    .filter((a) => !swallowRecordOf(combat, combatant.id) || swallowedAttackLegal(a.item))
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
    token: c.token,
    // #946: "within N feet" constraints/requirements, "non-mindless".
    distanceFeet: pf2eDistanceFeet(combatant.token, c.token, gridSize, gridDistanceFt),
    actor: c.actor,
  }));
  const featVocabulary = buildFeatVocabulary({
    selfEffectEntries: await timer.time("selfEffect", () =>
      computeSelfEffectVocabularyEntries(combatant.actor, turnState.actionsRemaining, { turnState }), // #4083: the cast context is this build's own turn state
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
        { lastEvent: getCreatureLog(combat, combatant.id).current.at(-1) ?? null },
      ),
    ),
    devotedGuardianEntries: devotedGuardianEntries(combat, combatant, turnState.actionsRemaining), // #2586
    battleMedicineEntries: battleMedicineEntries(combat, combatant, turnState.actionsRemaining), // #2588
    noCauseForAlarmEntries: noCauseForAlarmEntries(combat, combatant, turnState.actionsRemaining), // #2589
    fatedDuelEntries: fatedDuelEntries(combat, combatant, turnState.actionsRemaining, fatedDuelDeps()), // #2175
    droppedWeaponEntries: pickUpEntries(combat, combatant, turnState.actionsRemaining), // #2277
    // #1120: allowlisted spellshape feats (set the pending record).
    spellshapeEntries: computeSpellshapeEntries(combatant.actor, turnState),
    // #1857: Elemental Transformation (the gate is deactivated: become an Elemental Form).
    elementalTransformationEntries: computeElementalTransformationEntries(combatant.actor, turnState),
    clearAsAirEntries: computeClearAsAirEntries(combatant.actor, turnState), // #2167: Clear as Air (invisible until the end of the next turn)
    wallOfFireEntries: wallOfFireEntries(combat, combatant, featTargetOpponents, rawAllies, turnState, WALL_OF_FIRE_CORE), // #1991: the AI's Wall of Fire
    ...blastVocabulary(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, { hiddenOpponents: hiddenFacts.featTargets }), // #2169, #2494: Elemental Blast, Two-Element Infusion and the combined blast (fail-closed, never throws)
    freshProduceEntries: computeFreshProduceEntries(combat, combatant, turnState), // #2170: Fresh Produce (grow a healing piece for a creature in the aura)
    eatProduceEntries: computeEatProduceEntries(combatant.actor, turnState), // #2170: eat the Fresh Produce this creature holds
    conflagrationEntries: computeConflagrationEntries(combat, combatant, turnState), // #2168: Walk Through the Conflagration (a teleport beside an open flame, a fire whorl before or after)
    // #1390: Reload, one per unloaded firearm or crossbow the actor holds and can feed.
    reloadEntries: computeReloadVocabularyEntries(combatant.actor, turnState.actionsRemaining),
    // #1390: the reviewed Gunslinger feats (Reloading Strike, Running Reload, Phalanx Breaker, Warning Shot).
    gunslingerEntries: computeGunslingerVocabularyEntries(combatant.actor, featTargetOpponents, turnState.actionsRemaining, {
      featureCtx: featureContextFor(combat, combatant, turnState),
      gridDistanceFt,
      demoralizeImmune: (o) => immuneToDemoralize(o.actor) || (globalThis.game?.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, o.id),
      adjacentAllies: (rawAllies ?? []).filter((a) => a?.token && combatant.token && tokensAdjacent(combatant, a, gridSize)).length, // #3164: Spinning Crush hits allies too
      coverFireSpent: coverFireSpent(combatant.actor, combat.round), // #1878: once per round
      coverInputFor: (o) => coverInputFor(combat, combatant, o), // #2283: Penetrating Fire reads the cover between the shooter and a foe
      trickShotObjects: (rangeFeet) => trickShotObjectsOf(combat, combatant, rangeFeet, TRICK_SHOT_CORE), // #2251: barrels and `explosive` Regions in sight and range
    }),
    // #1389: a magus's Spellstrike, Recharge Spellstrike and the reviewed Magus feats.
    spellstrikeEntries: timer.time("spellstrike", () =>
      computeSpellstrikeVocabularyEntries(combatant.actor, featTargetOpponents, turnState.actionsRemaining, {
        featureCtx: featureContextFor(combat, combatant, turnState),
        hiddenOpponents: hiddenFacts.featTargets, // #4108: Cascading Ray only (its executor rolls the DC 11 flat check); the other Spellstrike kinds read the observed list
        gridDistanceFt,
        worldTime: globalThis.game?.time?.worldTime ?? 0, // #1874
        adjacent: (a, b) => !!a?.token && !!b?.token && tokensAdjacent(a, b, gridSize),
        sideIds: sideActorUuids(combat, combatant), // #2226: Dispelling Spellstrike never counteracts the Magus's own side's effects
        canStrideToward: (o, maxFeet) => { const t = resolveOpponentForTurn(combat, combatant, o.id); return !!t && typeof planStrideToward(combat, combatant, t, o.distanceSquares, { maxFeet }) !== "string"; }, // #3165: Running Recharge
        reachSquares: (strike) => actionReachSquares(strike, gridDistanceFt), // #3165: Recharging Flurry
        spellCrashVictims: (shape) => spellCrashVictims(combat, combatant, shape, RECHARGE_FEAT_CORE), // #3165: Spell Crash's area now
      }),
    ),
    // #1120: Channel Elements, only when it unlocks an allowlisted impulse.
    kineticAuraEntries: timer.time("kineticAura", () =>
      computeKineticAuraEntries(combatant.actor, featTargetOpponents, turnState, gridDistanceFt, combat.round),
    ),
    turnState,
  });

  // #915: NPC save-based special abilities (Terrifying Display, Vanth's
  // Curse, ...), the third category sent to the same once-per-turn call.
  await loadBlindheimTable(); // #2271: the area-save reader skips the reviewed Spotlight, so its table is read first
  await loadPleromaTable(); // #2981: ... and the reviewed Generate Sphere
  await loadOngoingTable(); // #2381: ... and the reviewed ongoing-effect texts
  await loadSoundMimicryTable(); // #2765: ... and the reviewed Luring Cry (not a report-only save)
  await loadEndedByTable(); // #2382: ... and the reviewed ended-by texts
  await loadSuspendBrandTable(); // #2766: ... and the reviewed Suspend Soul / Brand row (Suspend Soul is not a report-only save)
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
  await ensureCarryTable(combat, combatant); // #1385: the Speed fraction shows in the planned distance
  await ensureImpaleTable(combatant); // #1863
  await loadFireTable(); // #1591: fireMoveDescriptor matches items against the reviewed table
  await loadMoveSaveTable(); // #2380
  await loadDiveTable(); // #2397
  await loadTimedTable(); // #1743: parseMovementAbility reads the reviewed teleports through a lookup
  const npcMoveVocabulary = buildNpcMoveVocabulary({
    npcMoveEntries: timer.time("npcMove", () => {
      const moveEntries = computeNpcMoveEntries(combat, combatant, rawOpponents, turnState.actionsRemaining);
      return [...moveEntries, ...pistolMoveEntries(combat, combatant, rawOpponents, turnState.actionsRemaining, moveEntries, PISTOL_CORE)]; // #2317
    }),
    opponents,
    hasRangedOrReach,
    turnState,
    describe: (entry, { posture, targetName, count, hits }) =>
      describeNpcMove(entry.plan, { mode: entry.mode, feet: entry.feet, posture, targetName, count, hits, carrying: entry.carrying ?? null, carryAction: entry.carryAction === true, variant: entry.variant ?? null }),
  });

  // #933: NPC Strike-plus abilities (Death Roll, Constrict, Wide Swing,
  // Mangling Rend, Hurl Net, Rend, ...), the fifth category in the same
  // once-per-turn call.
  // #1047: the reviewed spell-rider table (Dimensional Ambush, Drain Magic) is read
  // synchronously by parseStrikePlusAbility; load it (cached) before the vocabulary.
  await loadSpellRiderTable();
  await loadStrikeSaveTable(); // #2379: parseStrikePlusAbility reads the reviewed Strike-with-a-save table synchronously
  await loadHatTossTable(); // #2758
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
          const range = readyRange(spell.system?.range?.value, gridDistanceFt, turnState.pendingSpellshape?.modification); // #1856
          if (range == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            ...range,
            save: spell.system.defense.save.statistic,
            basic: spell.system.defense.save.basic,
            entryId: entry.id,
            ...splitSpellFields(spell, entry, combatant.actor), // #2162
            damageTypes: spellDamageTypes(spell), // #2163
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
        damageTypes: spellDamageTypes(spell), // #2163
        ...castRankField(spell), // #4038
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
            affected: withBondedGuardians(withinRadius(center.token), combat, { asEntry: placementEntry }), // #2360
            affectedAllies: withBondedGuardians(withinRadiusAllies(center.token), combat, { asEntry: placementEntry }),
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
          const range = readyRange(spell.system?.range?.value, gridDistanceFt, turnState.pendingSpellshape?.modification); // #1856
          if (range == null) return null;
          return {
            id: spell.id,
            slug: spell.slug,
            label: spell.name,
            cost: Number(spell.system.time.value),
            ...range,
            entryId: entry.id,
            ...splitSpellFields(spell, entry, combatant.actor), // #2162
            damageTypes: spellDamageTypes(spell), // #2163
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
          const rangeSquares = spellRangeSquares(spell, gridDistanceFt, { touchSquares: npcMeleeReachFeet(combatant.actor) / gridDistanceFt }); // #4199: a touch debuff (Ghoulish Cravings) reaches the caster's own reach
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
            const harmTargets = [...rawOpponents, ...hiddenCombatants] // #4132: a light-hidden foe joins the HARM side only (castSpellAndApplySave rolls its DC 11 flat check); healTargets reads rawAllies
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
              .map((o) => ({ id: o.id, name: o.name, ...(hiddenCombatants.includes(o) ? { visibility: "hidden" } : {}) }));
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
            const segmentsIn = (c) => segmentTokenIdsInRange(c, combatant.token, radiusSquares, (o, t) => chebyshevSquares(o, t, gridSize), troopTokens); // #4393: a troop is in range by ANY segment
            const allNearby = [...rawOpponents, ...rawAllies].filter(
              (c) =>
                chebyshevSquares(combatant.token, c.token, gridSize) <=
                radiusSquares || segmentsIn(c).length > 0,
            );
            const harmTargets = allNearby
              .filter((c) => polarity(c) === "harm")
              .map((c) => { const ids = segmentsIn(c); return ids.length ? { id: c.id, name: c.name, segmentTokenIds: ids } : { id: c.id, name: c.name }; });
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
      { actor: item.actor }, // #4353
    );
    // #4353: a power-source line (the Juggernaut's electricity Energy Projector) is placed as a 5 ft wide line, every other breath as a cone
    const placements = effect.areaType === "line"
      ? linePlacements(combatant, rawOpponents, rawAllies, effect.distanceFeet, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5)
      : await timer.time("conePlacements", () =>
          computeConePlacements(combat, combatant.token, rawOpponents, effect.distanceFeet),
        );
    readyBreathWeapons.push({
      itemId: item.id,
      slug,
      label: item.name,
      cost: item.system.actions.value,
      damageFormula: effect.damageFormula,
      damageType: effect.damageType,
      damage: effect.damage,
      areaType: effect.areaType, // #4353
      save: effect.save,
      dc: effect.dc + inlineDcBonus(combatant.actor, slug), // #2270: an effect's inline-DC modifier (Commanding Shout, Fire Crossbows!)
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
    conditions: selfConditionSlugs(combatant.actor),
    // #1077: e.g. "in Crystalline Dust Form: cannot Strike".
    ...(formNote(combatant.actor) ? { formNote: formNote(combatant.actor) } : {}),
    // #1668: e.g. "raging: can't use concentrate actions except Seek and rage actions".
    ...(rageNote(combatant.actor) ? { rageNote: rageNote(combatant.actor) } : {}),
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
  // #1424: information only -- the light of the mover's square and each target's.
  const lightFacts = movementLightFacts(combat, combatant, rawOpponents);
  // #1102: Sustain / Dismiss join the list; a compelled creature is narrowed to moving toward its source.
  const withSustained = (list) => withTechnologyControl(withCompulsion(withForcedStrike(withRetchCandidates(withSustainCandidates(list, combat, combatant, turnState.actionsRemaining, rawOpponents, rawAllies), combat, combatant, turnState.actionsRemaining), combat, combatant, turnState, readyActions, allies), combat, combatant), combat, combatant); // #2340, #2353: Retch joins; #2835: the forced Strike
  const takeoff = takeoffFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining, targets: rawOpponents }) ?? hoverLandFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining, targets: rawOpponents }, FLYER_CORE); // #2917: the take-off Fly that sets up a Powerful Dive; #3256: an airborne flyer hovers or lands (never both with a take-off: grounded vs airborne)
  const candidates = mistEscapeCandidates(dropWispRestricted(bondedCandidateFilter(withLightFacts(dropTroopImmune(dropRageRestricted(dropSpeechRestricted(dropInhabitRestricted(dropFormRestricted(restrictCandidates(calmCandidates(charmCandidates(withSustained(withCurseCandidates(dropRestrictedStrikes(buildCandidateList({
    seekTargets,
    opponents,
    hiddenOpponents: hiddenFacts.summaries, // #4075
    readyActions,
    riders: riderFor(combatant.actor), // #2790
    grabHolds: grabHoldsOf(combat, combatant), // #1917: what each Grab limb holds
    readySpells: [...readySpells, ...readyVariableCostSpells],
    gridDistanceFt,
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
    carrying: carriedNameFor(combat, combatant, "land"), // #1385
    takeoff, // #2917
    landMount: landMountFor(combat, combatant, { actionsRemaining: turnState.actionsRemaining }), // #3643: an NPC owner's AI lands its airborne Marvelous Mount
    immobilized: actorHasAnyConditionOf(combatant.actor, IMMOBILIZING_CONDITION_SLUGS), // #3828
    battleFormOffer: battleFormOfferFor(combatant), // #3958
    shieldOffer: shieldOfferFor(combatant), // #4026
    commandOffer: commandOfferFor(combatant, { nearestOpponent }), // #4113
    opponentEnergy: opponentEnergyTally(rawOpponents.map((c) => c.actor)), // #4038: Energy Ablation's offer policy and type pick
  }), stratagemRestriction(combatant.getFlag?.(MODULE_ID, "stratagemNoStrike"), combat)))), combatant.actor, combat), combatant.actor), combatant.actor, turnState.actionsRemaining), combatant.actor), combatant.actor), combatant.actor, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null)), combatant.actor, (id) => (id ? combatant.actor?.items?.get?.(id) ?? null : null)), combat), lightFacts), combatant.actor, combat.scene), combatant.actor), combat, combatant); // #2127: a creature in its Mist Escape keeps only a Stride toward its coffin and End Turn; #1668: the rage wraps the speech restriction; #2011: a bonded guardian keeps only its release and End Turn; #2301: a wisp-form corpselight keeps only Claim Corpse, a move and End Turn
  const offeredCandidates = withoutRefusedStrides(withThrallOrders(candidates, combat, combatant), turnState); // #2965: a spectral thrall does not obey obviously self-destructive orders; #3710: nor is a Stride this turn already refused offered again (the mist escape and a compulsion build their own)
  return {
    combatId: combat.id,
    combatantId: combatant.id,
    context: buildDecisionContext({
      self,
      opponents,
      allies,
      candidates: offeredCandidates,
      roundNumber: combat.round,
    }),
    candidates: offeredCandidates,
    maneuverVocabulary,
    featVocabulary,
    npcAbilityVocabulary,
    npcMoveVocabulary,
    npcStrikeVocabulary,
    npcSelfVocabulary,
    npcSummonVocabulary,
  };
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
  seam.armAgentTimeout(combat, combatant);
  return getPendingAgentTurn(combat);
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
  if (candidate.kind === "elementalTransformation") return executeElementalTransformationFeat(combat, combatant, candidate); // #1857
  if (candidate.kind === "clearAsAir") return executeClearAsAirFeat(combat, combatant, candidate); // #2167
  if (candidate.kind === "wallOfFire") return executeWallOfFire(combat, combatant, candidate, WALL_OF_FIRE_CORE); // #1991
  if (candidate.kind === "elementalBlast") return executeElementalBlast(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero, finish: finishDamageBy, parity: BLAST_PARITY_CORE }); // #2494, #3011
  if (candidate.kind === "twoElementInfusion") return executeTwoElementInfusion(combat, combatant, candidate); // #2169
  if (candidate.kind === "twoElementBlast") return executeTwoElementBlast(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero, finish: finishDamageBy }); // #2169
  if (candidate.kind === "freshProduce") return executeFreshProduceFeat(combat, combatant, candidate); // #2170
  if (candidate.kind === "eatProduce") return executeEatProduce(combat, combatant, candidate, { defeat: applyDefeatIfReducedToZero }); // #2170 (the defeat seam, for vitality damage to an undead eater)
  if (candidate.kind === "conflagration") return executeConflagrationFeat(combat, combatant, candidate, { rollNpcAbilitySave, applyBasicSaveDamage }); // #2168
  if (candidate.kind === "reload") return executeReload(combat, combatant, candidate); // #1390
  if (candidate.kind === "gunslinger") return executeGunslingerFeat(combat, combatant, candidate); // #1390
  if (candidate.kind === "devotedGuardian") return executeDevotedGuardian(combat, combatant, candidate); // #2586
  if (candidate.kind === "battleMedicine") return executeBattleMedicine(combat, combatant, candidate); // #2588
  if (candidate.kind === "noCauseForAlarm") return executeNoCauseForAlarm(combat, combatant, candidate); // #2589
  if (candidate.kind === "fatedDuel") return executeFatedDuel(combat, combatant, candidate, fatedDuelDeps()); // #2175
  if (candidate.kind === "pickUpDroppedWeapon") return executePickUpDroppedWeapon(combat, combatant, candidate); // #2277
  if (candidate.kind === "spellstrike") return executeSpellstrike(combat, combatant, candidate); // #1389
  if (candidate.kind === "spellstrikeRecharge" || candidate.kind === "cascadingRay" || candidate.kind === "magusAnalysis" || candidate.kind === "maelstromFlow" || RECHARGE_FEAT_KINDS.has(candidate.kind)) return executeSpellstrikeSupport(combat, combatant, candidate); // #3165
  if (candidate.kind !== "composite") return { performed: false };
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  if (!target) return { performed: false };
  if (candidate.slug === "lunge") return executeLunge(combat, combatant, candidate, target);
  if (candidate.slug === "sudden-charge") return executeSuddenCharge(combat, combatant, target);
  if (candidate.slug === "twin-feint") return executeTwinFeint(combat, combatant, target);
  return { performed: false };
}

// Moved names the core still uses but did not export (it imports them back):
export { skipUnperformedFeat, executeFeatCandidate };
