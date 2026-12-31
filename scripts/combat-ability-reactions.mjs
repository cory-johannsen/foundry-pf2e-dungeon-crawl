/**
 * #2728 PR 4 of the recursive-group series: layers 4-7 of scripts/dungeon-combat.mjs (plus the ally-protection symbols PR 3 deferred), moved
 * here verbatim -- champion, ally-protection and grab reactions, NPC ability saves and degrees, initiative reactions, the *_CORE host
 * tables and the mount/flyer falls.
 * Everything below depends only on non-combat modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the eight recursive-group seams only as `seam.*`; their registration stays in dungeon-combat.mjs.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { rollStatisticForActor, outcomeOfRoll } from "./roll-statistic-for-actor.mjs"; // #2863
import { livingFortificationAtInitiative } from "./trigger-timed-live.mjs"; // #3319
import { conditionsForTarget, withThenConditions } from "./npc-coupled-conditions.mjs";
import { makeFoundryApi } from "./foundry-api.mjs";
import { getRunState } from "./dungeon-runner.mjs";
import { damageTypesForStrike } from "./agent-candidates.mjs";
import { sourceActorOf, sourceFamilyOf, resolveImmuneUntil, postDismissCard } from "./aura-linked-save.mjs";
import { parseSaveAbility, describeNpcPenalty } from "./npc-ability-parse.mjs";
import { initiativeSpellItemFor, executeInitiativeSpell, loadInitiativeSpellTable, INITIATIVE_SPELL_UUIDS, INITIATIVE_SPELL_NAME } from "./npc-initiative-spells.mjs"; // #1903
import { chooseOneStrikeGatesPass } from "./npc-own-event.mjs"; // #1699, #1701
import { loadChooseOneTable, getChooseOneTable, matchChooseOneEntry, expandOptions, applyChooseOne, conditionValueOf, debilitationHeld } from "./npc-choose-one.mjs"; // #1701
import { hoverPreferred } from "./flyer-takeoff.mjs"; // #2917, #3256
import { flyerFallAtEndOfTurn } from "./flyer-fall.mjs"; // #3256
import { grantDegreeEffectItem } from "./npc-degree-effect-item.mjs"; // #2449
import { runOverwhelmTurnStart } from "./giant-ant-army.mjs"; // #2229
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { lastActionSatisfies } from "./npc-strike-shapes.mjs";
import { auraRadiusFeet } from "./npc-area-heal.mjs";
import { applySpellEffects, calmMarkersOf } from "./npc-spell-outcome.mjs";
import { postCurseCard, handleCounteractMessage, isCounteractMessage } from "./curse.mjs";
import { applyOutcomeEffects, createTimedEffectFromRules, startSuffocating } from "./save-outcome-effects.mjs";
import { restrictionFor } from "./save-outcome-hooks.mjs";
import { isImmuneToAbility } from "./sustained-effects.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { loadAfflictionTableCached, handleAfflictionMessage, classifyTreatMessage } from "./afflictions.mjs";
import { runGiggles } from "./form-giggles.mjs";
import { createZone } from "./prose-zones.mjs";
import { removeRune, RUNE_MARKER } from "./trigger-rune.mjs"; // #1611
import { landOnCreature } from "./carry-landing.mjs"; // #2220
import { affectedSetInAura, executeAreaMove, executeSolidifyMist, SOLIDIFY_MARKER } from "./area-move.mjs";
import { releaseGrab, onGrabRecorded, setCarryFallApplier, setCarryLandingApplier } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";
import { rollChaoticD6, createChaoticSpeedEffect, applyChaoticPersistent } from "./chaotic-spell.mjs"; // #2163
import { ROUND_SECONDS, durationSecondsOf, imprisonTurnOutcome, shortenedDuration } from "./imprison-turn.mjs";
import { REMOVED_FROM_PLAY_FLAG } from "./feat-action-sequences.mjs";
import { groundMountsAtEndOfTurn } from "./mount-fall.mjs"; // #3614
import { reactionItemsFor, isHitOutcome, reactionGmNoteHtml, degreeOfSuccess } from "./npc-reactions.mjs";
import { squareRect, isAdjacent, isCancelCheck } from "./npc-reactions-death.mjs";
import { championAllyResistance, runAegisRider } from "./npc-reactions-ally.mjs"; // #962, #1887
import { castRank } from "./npc-reactions-spells.mjs"; // #1021
import { applyInitiativeReactions, applyPreInitiativeActions, findStealthInitiativeNpcs, HOWL_DC, HOWL_IMMUNITY_FLAG } from "./npc-ambush.mjs";
import { preAttackAssist } from "./gunslinger-ally-reactions.mjs"; // #2288
import { loadGlideTable } from "./npc-glide.mjs"; // #2316
import { loadOngoingTable, getOngoingTable } from "./npc-ongoing-effects.mjs"; // #2381
import { postInteractCard } from "./ended-by-gm-card.mjs"; // #2382
import { scheduleConditionRemoval } from "./condition-timers.mjs"; // #1030
import { segmentStamp, creaturesBySegment } from "./troop-area-fanout.mjs"; // #4431
import { createCopiesOnEachSegment, segmentViews, segmentViewOf, troopTokens } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445; #4393
import { carriedCondition } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { canTargetState, stateFor } from "./stealth-detection.mjs";
import { MODULE_ID, partyActorIds, isAgentEligible, stealthDefaults, findSneakers, defaultIsActiveGm, resolvingCombatIds, isDownedCharacter, combatantAllies, REACH_EPSILON, actionItemSlug, actorActionItems, ownAuraRadiusFeet, reactionDecisionNote, postReactionChat, grabEscapeDc, degreeOneWorse, BASIC_SAVE_MULTIPLIER, hasTrait, actorHasAnyConditionOf, IMMOBILIZING_CONDITION_SLUGS, findActiveStanceEffectId, actorHasCondition, auraCenterOf, MELEE_REACH_SQUARES, strikeTone, curseCardDeps, isActiveGmClient, combatantById, applyNpcSelfHeal, writeLargerTempHp, degreeVsDc, postNpcSelfUsage, endOfTargetsNextTurn, startOfTargetsNextTurn, rollDiceTotal, sustainTagMatches, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isAiSource, ambushChatDeps, getCombatForRoom, isModuleCombat, combatSideStatus, combatantOpponents, lightFlatCheckMisses, chebyshevSquares, pf2eDistanceFeet, setAbilityRecharge, getReactionUsed, markReactionUsed, grabHolding, computeConePlacements, featGatingTraits, resolveRuneContext, hasLineOfSight, pendingBlastsOf, debilitationCtx, moverSpeedsOf, isPartyMarkedAi, strikeResultText, curseGmDeps, getNpcAbilityImmunityUntil, recordNpcAbilityExpiry, removeTrackedCondition, dropAllHeldItems, agentSelfEffectSource, createNpcMarkEffect, rollSkillTotal, runRecallKnowledge, applyTimedPenalty } from "./combat-leaves.mjs"; // #2388
import { isReactionActor, useReadTheCardsAtInitiative, warningHootAtInitiative, findModuleCombatForActor, isAbilityRecharged, enteredAura, resolveAreaHealRecipients, resolveAreaSegmentRecipients, runeRemovalDeps, getAgentTurnState, hasPendingBlasts, removePendingBlast, setNpcAbilityImmunityUntil, computeManeuverMapModifier, applyNpcAbilityCondition } from "./combat-leaves-2.mjs"; // #2388
import { detectableOpponents, resolveReactions, applyDamageWithProtection } from "./combat-leaves-3.mjs"; // #2388
import { applyDetection, collectAllyProtectionOptions, collectAllyGrabOptions, areaMoveDeps, pushTokenAway, pushTokenStraight, switchAttunementAtInitiative } from "./combat-leaves-4.mjs"; // #2388
import { seam } from "./combat-seams.mjs"; // #2728
import { resolveCombat, applyConditionWithReactions, rollNpcAbilitySaveDetailed, rollSaveWithReactions, applyFallToCombatant, withCoverBonus, applyOtherTriggeredReactions, resolveShieldBlockForHit, executeForcedMoveOutcome } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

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
  // #2051: Read the Cards is "about to roll initiative": before the first roll, in either path below.
  await applyPreInitiativeActions(combat, combatants, { partyIds, readTheCards: (c) => useReadTheCardsAtInitiative(combat, c) });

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

/** #1903: Diplomatic Solution (the Whisper Dragon family) casts Calm on every enemy it can see within 60 feet when
 * it rolls initiative. Run from applyInitiativeReactions once every initiative exists. Wall line of sight only: the
 * detection matrix is built after this step, so concealment, darkness and invisibility are not consulted. Never throws. */
export async function castInitiativeSpell(combat, dragon, partyIds = new Set()) {
  if (!Array.from(dragon?.actor?.items ?? []).some((i) => INITIATIVE_SPELL_NAME.test(i?.name ?? ""))) return { cast: false, targets: [] };
  await loadInitiativeSpellTable();
  const found = initiativeSpellItemFor(dragon.actor);
  if (!found) return { cast: false, targets: [] };
  const { item, row } = found;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  // #4492: the saves are per segment view (#4431) but the Calm effect create already fans out to EVERY segment actor of the troop
  // (createTimedEffectFromRules), so a later failing view of the same troop would stack a second copy on each segment. A view whose own actor
  // already holds this dragon's Calm marker (the fan-out of an earlier view reached it) is already calmed and creates nothing.
  // Named limit: a worse degree on a later segment adds nothing to a segment already calmed.
  const calmedBy = (actor) => calmMarkersOf(actor).some((e) => e?.system?.context?.origin?.actor === dragon.actor?.uuid);
  return executeInitiativeSpell(dragon, row, item, {
    ...ambushChatDeps(),
    // #4431: a troop is every segment view, each in range / in sight by its own token and each saving by itself
    enemies: (c) => creaturesBySegment(combatantOpponents(combat, c), troopTokens, segmentViewOf, () => true),
    distanceFeet: (a, b) => nearestSquares(a, b, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)), // #4441
    canSee: (a, b) => hasLineOfSight(combat, a.token, b.token),
    rollWill: (enemy, dc) => rollNpcAbilitySave(dragon, enemy, item, { save: "will", dc, traits: item.system?.traits?.value ?? [], rollOptions: [] }),
    applyCalm: async (enemy, degree, rank) => {
      if (calmedBy(enemy.actor)) return { applied: true, via: "troop", items: [] };
      return applySpellEffects(
        { ctx: { combatant: dragon, item, target: enemy, dc: row.dc, whisper: (html) => whisperGmContent(html).catch(() => {}) }, spellSlug: row.spell, spellUuid: INITIATIVE_SPELL_UUIDS[row.spell], abilityDC: row.dc, rank, degree },
        { applyOutcomeEffects, createTimedEffectFromRules },
      );
    },
    isPlayerCharacter: (enemy) => partyIds.has?.(enemy.actor?.id) === true,
    whisper: (html) => whisperGmContent(html).catch(() => {}),
  });
}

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
    // #1980: the Totum Font's free attunement change at initiative.
    attunement: async (combatant) => {
      const result = await switchAttunementAtInitiative(combat, combatant);
      if (result.note) await whisperGmContent(result.note).catch(() => {});
      return result;
    },
    initiativeSpell: (combatant) => castInitiativeSpell(combat, combatant, partyIds), // #1903
    warningHoot: (combatant) => warningHootAtInitiative(combat, combatant), // #2051
    livingFortification: (combatant) => livingFortificationAtInitiative(combat, combatant), // #3319
    howlDeps: (howler) => {
      const item = Array.from(howler.actor?.items ?? []).find((i) => /^Warning Howl\b/i.test(i.name ?? ""));
      return {
        ...ambushChatDeps(),
        creatures: creaturesBySegment(Array.from(combat.combatants ?? []), troopTokens, segmentViewOf, () => true), // #4431: every troop segment, within 30 ft by its own token, each saving by itself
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
 * If `combat` has just been decided (one side wholly defeated), grants
 * rewards and deletes it, returning `{ outcome, dungeonSlot, scene }` for the
 * caller to advance the room with (`dungeonSlot` is null for a standalone
 * `encounterId`-flagged combat, which has no room to advance). Returns null
 * while the fight's still undecided, if another update already resolved it
 * first (`game.combats` no longer has it), or if another concurrent call is
 * already resolving it right now (see `resolvingCombatIds` above), or on a
 * GM client that is not the active GM (#1648).
 */
export async function autoResolveIfDecided(combat, { api = null, anyGm = false, isActiveGm = defaultIsActiveGm } = {}) {
  if (!game.user.isGM || !game.combats.has(combat.id)) return null;
  // #1648: the hooks that reach here fire on every connected GM client, and
  // resolution pays XP/loot and posts chat; only the active GM may run it
  // (any GM when none is flagged active). `anyGm` is for a deliberate action
  // by the GM at this very client (the force-hostility dialog), which no other
  // client is also performing.
  if (!anyGm && !isActiveGm()) return null;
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
    await resolveCombat(combat, outcome, api ?? makeFoundryApi());
    return { outcome, dungeonSlot, scene };
  } finally {
    resolvingCombatIds.delete(combat.id);
  }
}

/** Hook target for `updateActor` — module.mjs registers this. */
export function maybeResolveCombatForActor(actor) {
  const combat = findModuleCombatForActor(actor); // #4145: scoped to the actor's own scene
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
  const combat = findModuleCombatForActor(actor); // #4145: scoped to the actor's own scene
  return combat ? autoResolveIfDecided(combat) : null;
}

/** Hook target for `updateCombatant` — module.mjs registers this. */
export function maybeResolveCombatForCombatant(combatant, changes) {
  if (!("defeated" in changes)) return null;
  const combat = combatant.parent;
  return combat && isModuleCombat(combat) ? autoResolveIfDecided(combat) : null;
}

/**
 * #1888: Trip Up's aura half -- "a creature moves into a space within the gimmerling's treacherous
 * aura". Called at the two Stride-end seams (stepToward, strideByPosture) with the walk's start
 * cell and steps. For each opposing, agent-controlled, not-defeated reactor with an offered
 * saveEffectWithDamage def that has the `aura` param, an unused reaction, a readable aura radius,
 * line of sight and an `enteredAura` result, the option runs through `resolveReactions` against the
 * mover. APPROXIMATION: it resolves after the walk, with the mover on its final square, not on the
 * square it crossed the line (the save and its effects do not depend on where in the aura). With
 * `disrupted` only the squares the token actually reached count. Only a Stride counts. One option per
 * reactor per walk; the spent reaction stops a second offer. Never throws.
 */
export async function resolveAuraEntryReactions(combat, mover, { start, steps, gridSize, disrupted = false } = {}) {
  try {
    if (!mover?.token || mover.isDefeated || !steps?.length || !isModuleCombat(combat)) return [];
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    let walked = steps;
    if (disrupted) {
      const at = steps.findLastIndex((c) => c.gx * gridSize === mover.token.x && c.gy * gridSize === mover.token.y);
      walked = at >= 0 ? steps.slice(0, at + 1) : [];
    }
    if (!walked.length) return [];
    const matrix = combat.getFlag?.(MODULE_ID, "detection");
    const options = [];
    for (const reactor of combatantOpponents(combat, mover)) {
      if (reactor.id === mover.id || reactor.isDefeated || !reactor.actor || !reactor.token) continue;
      if (isDownedCharacter(reactor)) continue;
      if (!isReactionActor(reactor, { sourceIsAi: isAiSource(mover) })) continue;
      if (getReactionUsed(combat, reactor.id, combat.round)) continue;
      if (!canTargetState(stateFor(matrix, mover.id, reactor.id))) continue;
      const found = reactionItemsFor(reactor.actor).find(
        ({ def }) => def.derived && def.shape === "saveEffectWithDamage" && def.triggerParams?.aura,
      );
      if (!found) continue;
      const radiusFeet = ownAuraRadiusFeet(reactor.actor);
      if (radiusFeet == null) continue;
      if (!enteredAura({ reactorToken: reactor.token, moverToken: mover.token, startPoint: start, steps: walked, radiusFeet, gridSize, gridDistanceFt })) continue;
      if (!hasLineOfSight(combat, reactor.token, mover.token)) continue;
      options.push({ reactor, def: found.def, ctx: { item: found.item, actionSlug: null, outcome: null } });
    }
    if (!options.length) return [];
    return await resolveReactions(
      combat,
      { trigger: "enteredAura", mover, options },
      (chosen, decision) => executeSaveEffectWithDamageReaction(combat, chosen, mover, decision),
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #1888: aura-entry reaction check failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #1646: executes a `saveCondition` reaction (Petrifying Glance): the target
 * attempts the item's own Fortitude save (DC read from its first inline
 * `@Check`), and a failure or critical failure applies the def's conditions
 * (Slowed 1 for 60 s tagged `petrifyingGaze`, so Petrifying Gaze can read it).
 * With no readable DC nothing is rolled and the reaction is not spent. A
 * success or critical success applies nothing. Never throws. Returns
 * `{ performed, outcome? }`. `deps.rollSave` / `deps.applyDegree` are test seams.
 */
export async function executeSaveConditionReaction(combat, chosen, target, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const applyDegree = deps.applyDegree ?? applyNpcAbilityDegree;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(String(item?.system?.description?.value ?? ""));
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    if (!Number.isFinite(dc)) return { performed: false };
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = {
      save: def.saveCondition.save,
      dc,
      traits: [...(item.system?.traits?.value ?? [])],
      rollOptions: [],
      area: false,
    };
    const rolled = await rollSave(reactor, target, item, descriptor);
    const outcome = rolled?.outcome ?? null;
    let result = "no result";
    if (outcome === "failure" || outcome === "criticalFailure") {
      result = await applyDegree(
        combat,
        reactor,
        item,
        target,
        { none: false, conditions: def.saveCondition.failureConditions, penalties: [], immuneSeconds: null },
        { dc },
      );
    } else if (outcome) {
      result = "no effect";
    }
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `${target.name}: ${outcome ?? "no result"} vs DC ${dc} (${result}).`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1646: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1402: executes a `saveDamage` reaction (Boiling Blood, Hell's Sting): the attacker rolls the
 * item's own save (DC from its first inline `@Check`, dice and type from its `@Damage`, both per
 * creature) and takes basic-save damage -- double on a critical failure, full on a failure, half
 * on a success, none on a critical success -- rolled as a PF2e damage roll and applied through
 * the module's damage funnel (ally protection, then `applyDamage`, so the attacker's
 * resistances and weaknesses apply). With `def.saveDamage.holyWorse` (Hell's Sting) a creature
 * with the `holy` trait uses the outcome one degree worse than it rolled. An unreadable DC or
 * formula runs nothing and does not spend the reaction. Never throws.
 * Returns `{ performed, outcome? }`. `deps.rollSave` / `deps.rollDamage` are test seams.
 */
export async function executeSaveDamageReaction(combat, chosen, attacker, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const text = String(item?.system?.description?.value ?? "");
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(text);
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    const damageMatch = /@Damage\[(\d+d\d+)\[([a-z-]+)\]\]/i.exec(text);
    if (!Number.isFinite(dc) || !damageMatch) return { performed: false };
    const formula = `${damageMatch[1]}[${damageMatch[2].toLowerCase()}]`;
    const spec = def.saveDamage ?? {};
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = { save: spec.save, dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [], area: false };
    const rolled = await rollSave(reactor, attacker, item, descriptor);
    let outcome = rolled?.outcome ?? null;
    const notes = [];
    if (outcome && spec.holyWorse && hasTrait(attacker.actor, "holy")) {
      const worse = degreeOneWorse(outcome);
      if (worse !== outcome) notes.push(`Holy: ${outcome} counts as ${worse}.`);
      outcome = worse;
    }
    const multiplier = outcome ? (BASIC_SAVE_MULTIPLIER[outcome] ?? 0) : 0;
    let dealt = null;
    if (multiplier > 0) {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const base = await new DamageRollClass(formula).evaluate();
      const scaled = multiplier === 1 ? base : await base.alter(multiplier, 0);
      dealt = scaled.total ?? null;
      const protection = await resolveAllyProtection(combat, reactor, attacker, { incomingDamage: Number(scaled.total) || 0 });
      await applyDamageWithProtection(attacker.actor, { damage: scaled, token: attacker.token, outcome }, protection);
      await seam.applyDefeatIfReducedToZero(attacker);
    }
    await postReactionChat(
      reactor,
      attacker,
      def,
      reactionDecisionNote(decision, `${attacker.name}: ${outcome ?? "no result"} vs DC ${dc} (${formula}${dealt != null ? `, ${dealt} before resistances` : ", no damage"}). ${notes.join(" ")}`.trim()),
    );
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1402: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #1888: executes a `saveEffectWithDamage` reaction (Trip Up, Gimmerling and Werendegar): the
 * triggering creature attempts the item's own Reflex save (DC from its first inline `@Check`, dice
 * and type from its first `@Damage`). By degree: critical success nothing; success Off-Guard until
 * the start of its next turn; failure the damage and the same Off-Guard; critical failure the
 * damage, the Off-Guard and Prone. The damage is rolled as a PF2e damage roll and applied through
 * the module's damage funnel (ally protection, then `applyDamage`, so resistances apply), then
 * defeat is checked. Off-Guard is timed with `scheduleConditionRemoval` (only when this call
 * applied it, so an Off-Guard the target already had is never removed early); Prone has no timer.
 * An unreadable DC or formula runs nothing and does not spend the reaction. Never throws.
 * Returns `{ performed, outcome? }`. `deps.rollSave` / `deps.rollDamage` / `deps.applyCondition`
 * are test seams.
 */
export async function executeSaveEffectWithDamageReaction(combat, chosen, target, decision, deps = {}) {
  const rollSave = deps.rollSave ?? rollNpcAbilitySaveDetailed;
  const applyCondition = deps.applyCondition ?? applyNpcAbilityCondition;
  const { reactor, def, ctx } = chosen;
  try {
    const item = ctx.item;
    const text = String(item?.system?.description?.value ?? "");
    const dcMatch = /@Check\[[^\]]*?\bdc:(\d+)/.exec(text);
    const dc = dcMatch ? Number(dcMatch[1]) : null;
    const damageMatch = /@Damage\[(\d+d\d+)\[([a-z-]+)\]\]/i.exec(text);
    if (!Number.isFinite(dc) || !damageMatch) return { performed: false };
    const formula = `${damageMatch[1]}[${damageMatch[2].toLowerCase()}]`;
    const spec = def.saveEffectWithDamage ?? {};
    await markReactionUsed(combat, reactor.id, combat.round);
    const descriptor = { save: spec.save ?? "reflex", dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [], area: false };
    const rolled = await rollSave(reactor, target, item, descriptor);
    const outcome = rolled?.outcome ?? null;
    const takesDamage = outcome === "failure" || outcome === "criticalFailure";
    const offGuard = takesDamage || outcome === "success";
    const prone = outcome === "criticalFailure";
    let dealt = null;
    if (takesDamage) {
      const damage = deps.rollDamage
        ? await deps.rollDamage(formula)
        : await new (CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"))(formula).evaluate();
      dealt = damage?.total ?? null;
      const protection = await resolveAllyProtection(combat, reactor, target, { incomingDamage: Number(damage?.total) || 0 });
      await applyDamageWithProtection(target.actor, { damage, token: target.token, outcome }, protection);
      await seam.applyDefeatIfReducedToZero(target);
    }
    const applied = [];
    if (offGuard && !target.isDefeated) {
      if (await applyCondition(target.actor, { slug: "off-guard" })) {
        applied.push("Off-Guard until the start of its next turn");
        await scheduleConditionRemoval(
          combat,
          target,
          "off-guard",
          { until: "startOfNextTurn", source: def.label },
          { record: recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn },
        );
      } else {
        applied.push("already Off-Guard");
      }
    }
    if (prone && !target.isDefeated) {
      if (await applyCondition(target.actor, { slug: "prone" })) applied.push("knocked Prone");
      else applied.push("already Prone");
    }
    const result = [
      `${takesDamage ? `${formula}${dealt != null ? `, ${dealt} before resistances` : ""}` : "no damage"}`,
      applied.join(", ") || "no condition",
    ].join("; ");
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `${target.name}: ${outcome ?? "no result"} vs DC ${dc} (${result}).`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #1888: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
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
    const dc = grabEscapeDc(grabber, grab);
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
      const escapeRoll = await rollStatisticForActor(ally.actor, `skill:${best.slug}`, { dc: { value: dc }, createMessage: true, skipDialog: true }); // #3196: no check dialog; #2863
      outcome = outcomeOfRoll(escapeRoll);
    }
    if (outcome === "success" || outcome === "criticalSuccess") {
      await releaseGrab(combat, { id: grab.grabberId }, { targetId: ally.id }); // #1865: only this captive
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
      const strideFn = deps.strideFn ?? seam.strideByPosture;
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
    return await seam.executeAllyProtectionBody(combat, chosen, attacker, target, decision);
  } finally {
    inChampionReaction = outer;
  }
}

/** #1030: set while a champion reaction (or the grab trigger) is resolving, so
 * a reaction caused by one never starts another. */
let inChampionReaction = false;

/**
 * #1887: Archon's Aegis's post-damage step -- "the enemy takes 1d8+4 piercing damage (basic Reflex save)". The save is the
 * enemy's own, the damage a PF2e damage roll scaled by the basic-save degree, applied through the module's damage funnel
 * (the enemy's own allies' protection, then `applyDamage`); the logic is `runAegisRider` (npc-reactions-ally.mjs).
 */
function aegisAfterStep(combat, reactor, attacker, ctx, def) {
  return async () => {
    const item = ctx.item;
    const result = await runAegisRider({
      rider: ctx.aegis,
      rollSave: ({ save, dc }) => rollNpcAbilitySaveDetailed(reactor, attacker, item, { save, dc, traits: [...(item?.system?.traits?.value ?? [])], rollOptions: [], area: false }),
      rollDamage: async (formula, multiplier) => {
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const base = await new DamageRollClass(formula).evaluate();
        return multiplier === 1 ? base : await base.alter(multiplier, 0);
      },
      applyDamage: async (roll, outcome) => {
        const protection = await resolveAllyProtection(combat, reactor, attacker, { incomingDamage: Number(roll?.total) || 0 });
        await applyDamageWithProtection(attacker.actor, { damage: roll, token: attacker.token, outcome }, protection);
        await seam.applyDefeatIfReducedToZero(attacker);
      },
    });
    await postReactionChat(reactor, attacker, def, `${attacker.name}: ${result.note}`);
  };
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
export async function resolveAllyProtection(combat, attacker, target, { allowPlayers = false, incomingDamage = 0, allowNpc = false } = {}) {
  const none = () => ({ resistance: 0, negate: false, after: null });
  try {
    if (!isModuleCombat(combat)) return none();
    // #1887: `allowNpc` is passed only by the damage seams whose resistance lands before the damage (tests/npc-ally-protection.test.mjs).
    const all = collectAllyProtectionOptions(combat, attacker, target, { allowPlayers, allowNpc }).map((o) => ({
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

/** #1868: registers the fall applier a carried creature's release uses (called once at `ready`). */
export function registerCarryFallApplier() {
  setCarryFallApplier((combat, captive, fall) => applyFallToCombatant(combat, captive, fall));
  // #2220: the creature a released carried creature lands on saves (DC 15 Reflex) and takes damage by degree.
  setCarryLandingApplier((combat, faller, occupant, fall) =>
    landOnCreature(combat, faller, occupant, fall, { rollSave: rollSaveWithReactions, applyDamage: applyFallToCombatant }));
}

function runeEventDeps() {
  return {
    isActiveGM: isActiveGmClient,
    runeOf: (region) => region?.getFlag?.(MODULE_ID, "zone")?.rune ?? null,
    writeRune: async (region, rune) => {
      const zone = region.getFlag?.(MODULE_ID, "zone") ?? {};
      await region.setFlag?.(MODULE_ID, "zone", { ...zone, rune });
    },
    resolve: resolveRuneContext,
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    markTarget: async (target, marker) => {
      const doc = target.token?.document ?? target.token;
      await doc?.setFlag?.(MODULE_ID, RUNE_MARKER, marker);
    },
    removeZone: (region) => removeRune(region.parent, region.id, runeRemovalDeps(region.parent)),
    whisper: whisperGmContent,
  };
}

/** #1699: the Foundry side of the free trigger abilities (npc-trigger-abilities.mjs holds the logic). */
function triggerAbilityDeps() {
  const typesOf = (opponent) => [...new Set((opponent.actor?.system?.actions ?? []).filter((a) => a.type === "strike").flatMap((a) => damageTypesForStrike(a)))];
  return {
    applyNpcSelfHeal,
    rollSave: rollNpcAbilitySave,
    loadEffect: (uuid) => fromUuid(uuid),
    effectSource: agentSelfEffectSource,
    createEffectItem: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    grantTempHp: writeLargerTempHp,
    applyDegree: applyNpcAbilityDegree, // #2379
    getImmunityUntil: getNpcAbilityImmunityUntil,
    get worldTime() { return globalThis.game?.time?.worldTime ?? 0; },
    postUsage: postNpcSelfUsage,
    whisperGm: whisperGmContent, // #4512: an aura whose size cannot be read says so
    emanation: resolveAreaSegmentRecipients, // #4431: the kill aura saves per troop segment
    distanceFeet: (combat, a, b) => nearestSquares(a, b, combat.scene?.grid?.size ?? 100, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, combat.scene?.grid?.distance ?? 5)), // #4441
    opponentStrikeTypes: (combat, reactor) => detectableOpponents(combat, reactor).map(typesOf),
  };
}

/**
 * #1701: applies the chosen option of Kharostan's Wicked Bite or a Debilitating Strike (a free action: no reaction
 * spent). The entry, the gate facts of the hit, the frequency and the live target are re-checked; a debilitation
 * the target already carries refuses inside the applier. The usage card and one frequency use come last.
 */
async function executeChooseOneStrike(combat, { reactor, ctx }) {
  await loadChooseOneTable();
  const entry = matchChooseOneEntry(getChooseOneTable(), ctx.item);
  if (!entry || entry.key !== ctx.entry?.key || entry.trigger !== "ownStrikeHit") return { performed: false };
  const target = combatantById(combat, ctx.target?.id);
  if (!target || !chooseOneStrikeGatesPass(entry, { ...ctx, target })) return { performed: false };
  const uses = ctx.item.system?.frequency?.value;
  if (entry.frequency === "item" && typeof uses === "number" && uses <= 0) return { performed: false };
  const option = expandOptions(entry, { critical: ctx.outcome === "criticalSuccess" }).find((o) => o.key === ctx.option?.key);
  if (!option) return { performed: false };
  const result = await applyNpcChooseOne(combat, reactor, ctx.item, entry, option, target);
  if (!result.performed) return result;
  await postNpcSelfUsage(ctx.item);
  return result;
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

/**
 * #1701: applies one chosen option of a reviewed choose-one ability to `target` (npc-choose-one.mjs holds the
 * logic; this builds its Foundry-touching deps from the helpers the precedent families use). Returns
 * `{ performed, text, tone, healed?, target? }`; the caller posts the usage card.
 */
async function applyNpcChooseOne(combat, combatant, item, entry, option, target) {
  const now = () => globalThis.game?.time?.worldTime ?? 0;
  const deps = {
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    conditionValue: conditionValueOf,
    // Raised by the difference, never lowered; a valued condition goes up one step at a time (a new one starts at `value`).
    raiseCondition: async (actor, slug, value, expiry) => {
      const current = conditionValueOf(actor, slug);
      if (value === undefined) {
        if (!current) await actor.increaseCondition(slug);
      } else if (!current) await actor.increaseCondition(slug, { value });
      else for (let i = current; i < value; i += 1) await actor.increaseCondition(slug);
      if (!expiry) return;
      if (expiry.seconds) {
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id, conditionSlug: slug,
          expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(expiry.seconds / 6), turn: combat.turn ?? 0 } },
          expiresAtWorldTime: now() + expiry.seconds, source: item.name,
        });
      } else if (expiry.untilEndOfNextTurn) {
        await recordNpcAbilityExpiry(combat, {
          targetId: target.id, conditionSlug: slug,
          expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, combatant.id) },
          expiresAtWorldTime: null, source: item.name, debilitation: { by: combatant.id, key: expiry.debilitation },
        });
      }
    },
    createEffect: async (effectTarget, uuid, flags) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        const source = agentSelfEffectSource(combatant, item, effect, effectTarget);
        source.flags[MODULE_ID] = { ...(source.flags[MODULE_ID] ?? {}), ...(flags ?? {}) };
        return await createCopiesOnEachSegment(effectTarget, source).then((r) => r.ok); // #3445: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MODULE_ID} | #1701: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    hasDebilitation: (debilTarget, key) => debilitationHeld({ ...debilitationCtx(combat, combatant, debilTarget), key }),
  };
  return applyChooseOne({ combat, combatant, item, entry, option, target }, deps);
}

/** #2229: the module's combat helpers giant-ant-army.mjs takes through its deps bag (it imports nothing from this file). */
function armyDeps() {
  return {
    mapModifier: (combat, combatant) => computeManeuverMapModifier(combatant.actor, "grapple", getAgentTurnState(combat, combatant.id).mapIncrement),
    afflictions: (combat) => afflictionDeps(combat),
    isActiveGm: () => !!game.users?.activeGM?.isSelf,
    isModuleCombat,
  };
}

/** #2229: module.mjs's updateCombat hook, beside Erosion Aura's: Overwhelm's pin ends at the army's next turn and stings the pinned creature at the start of its turn. */
export function applyOverwhelmTurnStart(combat) {
  return runOverwhelmTurnStart(combat, armyDeps());
}

/**
 * #1980: Briar's Hold: each opposing creature within the radius rolls the save (the font as origin, the item's traits
 * passed so the system applies incapacitation). A failure or critical failure applies `onFail` for its duration
 * (Slowed 1 for 1 minute); a creature that already carries this font's own tagged `escalation.whenCarrying` condition
 * (flagged by this ability and this actor when it was applied) becomes `escalation.condition` instead. A success
 * changes nothing. Allies are not rolled; the GM is told.
 */
async function applyNpcAreaSaveCondition(combat, combatant, item, live) {
  await postNpcSelfUsage(item);
  const { entry, read } = live;
  const traits = Array.from(item.system?.traits?.value ?? []);
  const lines = [];
  for (const foe of live.targets) {
    const name = foe.name ?? foe.actor?.name ?? foe.id;
    try {
      const outcome = await rollNpcAbilitySave(combatant, foe, item, { save: read.save, dc: read.dc, traits, rollOptions: [], area: null });
      if (!outcome) {
        lines.push(`${name}: no save result -- resolve by hand`);
        continue;
      }
      if (outcome === "success" || outcome === "criticalSuccess") {
        lines.push(`${name}: ${outcome}, unaffected`);
        continue;
      }
      const carried = carriedCondition(foe.actor, entry.escalation.whenCarrying, { rethrow: true });
      const escalate = !!carried && sourceFamilyOf(carried) === entry.escalation.source && sourceActorOf(carried) === (combatant.actor?.id ?? null);
      const condition = escalate
        ? { slug: entry.escalation.condition, value: null, durationSeconds: entry.escalation.durationSeconds, sourceFamily: entry.escalation.source }
        : { slug: entry.onFail.condition, value: entry.onFail.value, durationSeconds: entry.onFail.durationSeconds, sourceFamily: entry.escalation.source };
      const applied = await applyNpcAbilityDegree(combat, combatant, item, foe, { conditions: [condition], penalties: [], effects: [] });
      lines.push(`${name}: ${outcome}, ${applied}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #1980: ${item.name} on ${name} failed:`, err?.message ?? err);
      lines.push(`${name}: could not be resolved -- apply by hand`);
    }
  }
  return {
    performed: true,
    text: lines.join("; "),
    gmNote: `${item.name}: opponents only; roll it by hand for any ally within ${read.radiusFeet} feet.`,
  };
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
  // #4393: a troop is adjacent SEGMENT by segment (each segment token on its own) and each adjacent segment saves ("make any checks or saves separately for each segment")
  const adjacent = Array.from(combat.combatants ?? [])
    .filter((t) => t.id !== combatant.id && !t.isDefeated && t.token)
    .flatMap((t) => segmentViews(t).filter((v) => chebyshevSquares(combatant.token, v.token, gridSize) <= MELEE_REACH_SQUARES + REACH_EPSILON));
  const windowActors = new Map(); // combatant id -> { target, actors }: ONE window per combatant, written after the loop so a second segment is not skipped as "immune"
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
        if (target.segmentTokenId != null) { // #4393: written once per troop, with every segment that rolled
          const held = windowActors.get(target.id) ?? { actors: [] };
          held.actors.push(target.actor);
          windowActors.set(target.id, held);
        } else await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime + descriptor.immuneSeconds);
      }
      const applied = await applyNpcAbilityDegree(combat, combatant, item, target, descriptor.degrees[outcome]);
      results.push({ targetId: target.id, outcome, text: applied });
    } catch (err) {
      console.error(`${MODULE_ID} | #972: ${item.name} against ${target.name} failed:`, err.message);
      results.push({ targetId: target.id, text: "not resolved" });
      lines.push(`${target.name}: failed (${err.message}) -- resolve by hand`);
    }
  }
  for (const [id, { actors }] of windowActors) {
    try {
      await setNpcAbilityImmunityUntil(combat, item.id, id, worldTime + descriptor.immuneSeconds, { actors });
    } catch (err) {
      console.error(`${MODULE_ID} | #4393: ${item.name}'s immunity window for ${id} failed:`, err.message);
    }
  }
  return { results, lines, adjacentCount: adjacent.length };
}

/** #2965: what controlled-creature.mjs takes from this file (module.mjs registers its hooks with it). */
export function controlledCore() {
  const stupefied = { conditions: [{ slug: "stupefied", value: 2, durationSeconds: 3600 }] }; // "Stupefied 2 for 1 hour"
  return {
    post: (html) => ChatMessage.create({ content: html }),
    rollSave: (_combat, thrall, controller, spec) => rollNpcAbilitySave(controller, thrall, null, { save: spec.save, dc: spec.dc, traits: spec.traits ?? [], rollOptions: [] }),
    applyStupefied: (combat, thrall, controller, record) => applyNpcAbilityDegree(combat, controller ?? thrall, { name: record?.label ?? record?.key ?? "Controlled" }, thrall, stupefied),
  };
}

/** #2758: the combat steps Hat Toss's executor takes (hat-toss.mjs imports no combat module). */
function hatCore() {
  return {
    getAgentTurnState, distanceFeet: (c, a, b) => nearestSquares(a, b, c.scene?.grid?.size ?? 100, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, c.scene?.grid?.distance ?? 5)), maneuverMapPenalty, // #4441
    withCoverBonus, Roll, degreeOfSuccess, naturalD20, isHitOutcome, strikeResultText, strikeTone, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, removeTrackedCondition,
  };
}

/** #2163: the deps bag chaotic-spell.mjs runs on (it never imports this file). */
export const CHAOTIC_CORE = Object.freeze({ rollD6: rollChaoticD6, applyDegree: applyNpcAbilityDegree, createSpeedEffect: createChaoticSpeedEffect, applyPersistent: applyChaoticPersistent, castRank, gmCard: whisperGmContent });

/**
 * #1972: Cloud of Giggles' injected machinery: the module's own Will save, and Off-Guard through the module's own
 * condition path with an expiry on the DRAGON's clock ("until the end of the dragon's next turn"; the usual
 * `scheduleConditionRemoval` keys expiry to the victim's own turn). A creature that giggles again replaces its
 * earlier Cloud entry, so the old expiry (which falls due at this very turn change) cannot strip the new Off-Guard.
 */
function giggleDeps() {
  return {
    rollWill: (combat, dragon, victim, dc) => rollSaveWithReactions(combat, dragon, victim, "will", dc, {}),
    endOfNextTurn: endOfTargetsNextTurn,
    applyOffGuard: async (combat, dragon, victim, { until }) => {
      const applied = await applyConditionWithReactions(combat, victim, { slug: "off-guard", value: null }, { source: dragon });
      if (applied === "negated") return false;
      const current = combat.getFlag(MODULE_ID, "npcAbilityExpiry") ?? [];
      const segmentTokenId = victim.segmentTokenId ?? null; // #4431: a troop segment's Off-Guard is on that segment's actor, so its expiry names the segment
      const own = (e) => e?.targetId === victim.id && e?.conditionSlug === "off-guard" && e?.source === "Cloud of Giggles" && (e?.segmentTokenId ?? null) === segmentTokenId;
      // Off-Guard that is already there from another source, with no Cloud entry of ours: not ours to track.
      if (!applied && !current.some(own)) return false;
      await combat.setFlag(MODULE_ID, "npcAbilityExpiry", [
        ...current.filter((e) => !own(e)),
        { targetId: victim.id, conditionSlug: "off-guard", expiry: { untilRoundTurn: until }, expiresAtWorldTime: null, source: "Cloud of Giggles", ...(segmentTokenId != null ? { segmentTokenId } : {}) },
      ]);
      return true;
    },
  };
}

/**
 * #1972: the end of `combatant`'s turn -- module.mjs's `pf2e.endTurn` hook (active GM only). A dragon in
 * Cloud of Giggles makes every creature sharing its space save or giggle. Never throws.
 */
export async function runGigglesAtEndOfTurn(combatant, combat = combatant?.combat) {
  if (!combatant?.actor || !combat) return;
  try {
    await runGiggles(combat, combatant, giggleDeps());
  } catch (err) {
    console.error(`${MODULE_ID} | #1972: the end-of-turn giggles failed:`, err?.message ?? err);
  }
}

/** #1096: module.mjs's createChatMessage hook -- a PF2e counteract check aimed
 * at a cursed creature removes the curse when it beats it (active GM only). */
export async function runCounteractCurseMessage(message) {
  const targetActors = async (msg, result) => {
    if (result.targetActorUuid) {
      const actor = await fromUuid(result.targetActorUuid);
      return actor ? [actor.actor ?? actor] : [];
    }
    // A spell's own Counteract button records no target: use the roller's targeted tokens.
    const author = game.users?.get?.(msg.author?.id ?? msg.author ?? msg.user?.id);
    return Array.from(author?.targets ?? [])
      .map((t) => t.actor)
      .filter(Boolean);
  };
  await handleCounteractMessage(message, { isActiveGm: isActiveGmClient, targetActors, ...curseGmDeps() });
  // #1103: the same listener also counteracts module afflictions and reads
  // Treat Poison / Disease (one createChatMessage hook, not two).
  try {
    if (isActiveGmClient() && (isCounteractMessage(message) || classifyTreatMessage(message))) {
      const deps = await afflictionDeps(game.combat ?? null);
      await handleAfflictionMessage(message, { ...deps, isActiveGm: isActiveGmClient, targetActors });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1103: affliction message handling failed:`, err?.message);
  }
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
  // #4431: Repulsion's save and push are per troop SEGMENT (fully within the aura); the heal goes to the troop's one HP pool, so it keeps the combatant list
  const { allies: segAllies, enemies: segEnemies } = effect.kind === "pushOut" ? resolveAreaSegmentRecipients(combat, combatant, radius) : { allies, enemies };
  const recipients = [...segAllies.map((c) => ({ c, side: "ally" })), ...segEnemies.map((c) => ({ c, side: "enemy" }))];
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
      await c.actor.applyDamage(healApplyArgs({ amount: total, token: c.token, item })); // dmg-reaction: heal NPC area heal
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

/** #2369: the injected steps of the Anophilex's Drain Blood rider (drain-blood-rider.mjs), built where a Strike has just hit. */
function drainBloodRiderDeps(combat, combatant) {
  return {
    rollSave: (target, dc) => rollSaveWithReactions(combat, combatant, target, "fortitude", dc),
    applyCondition: (target, slug, value) => applyConditionWithReactions(combat, target, { slug, value }, { source: combatant }),
    createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    whisper: whisperGmContent,
  };
}

/** #2217: the core collaborators treasure-dive.mjs gets (it never imports this file, #2388). */
const HOARD_DIVE_CORE = Object.freeze({ rollSaveWithReactions, pushTokenStraight });

/** #3011: the core collaborators blast-attack-parity.mjs wraps for the AI Elemental Blast (it never imports this file, #2388). */
const BLAST_PARITY_CORE = Object.freeze({ lightFlatCheckMisses, withCoverBonus, preAttackAssist, applyOtherTriggeredReactions, resolveShieldBlockForHit });

/** #2846: the core collaborators npc-area-degree-execute.mjs gets (it never imports this file, #2388). */
/** #2382: the core collaborators npc-ended-by-execute.mjs gets (it never imports this file, #2388). */
export const ENDED_BY_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules, computeConePlacements, combatantAllies, getAgentTurnState, lastActionSatisfies, rollTotal: rollDiceTotal, applyFall: applyFallToCombatant, loseAirDeps: () => ({ startSuffocating: (c) => startSuffocating({ combatant: c, item: null, target: c, dc: null }, null), announce: (html) => ChatMessage.create({ content: html }) }), interactCard: postInteractCard });
/** #3446: the afflictions deps (afflictionDeps) module.mjs hands to hazard-action-trigger.mjs, which cannot import this file (#2388). */
export const HAZARD_AFFLICTION_CORE = Object.freeze({ afflictions: afflictionDeps });

const ONGOING_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, isAbilityRecharged, setAbilityRecharge, getNpcAbilityImmunityUntil, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules, curseApplied: (effect, target) => postCurseCard(effect, target, curseCardDeps()), computeConePlacements, combatantAllies, fromUuid: (uuid) => globalThis.fromUuid(uuid) });
/** #2765: the core collaborators sound-mimicry.mjs gets (it never imports this file, #2388). */
const SELF_CHECK_HOST = Object.freeze({ rollSkillTotal, applyDegree: applyNpcAbilityDegree, setImmunity: setNpcAbilityImmunityUntil, findActiveStanceEffectId }); // #3215

const RECALL_CHECK_HOST = Object.freeze({ recallKnowledge: runRecallKnowledge, applyDegree: applyNpcAbilityDegree, createMark: createNpcMarkEffect }); // #3266
const MIMICRY_CORE = Object.freeze({ combatantOpponents, pf2eDistanceFeet, actionItemSlug, featGatingTraits, actorHasCondition, rollSkillTotal, degreeVsDc, getNpcAbilityImmunityUntil, isImmuneToAbility, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, createEffect: createTimedEffectFromRules });

/** #2381: the collaborators the ongoing-effect clock (ongoing-schedule.mjs scheduleDeps) gets: the table, a Will save rolled by the creature itself, the posted line and the GM whisper. */
export const ONGOING_SCHEDULE_CORE = Object.freeze({ loadTable: loadOngoingTable, table: getOngoingTable, rollSave: (combatant, descriptor) => rollNpcAbilitySave(combatant, combatant, null, { ...descriptor, rollOptions: [] }), setImmunity: setNpcAbilityImmunityUntil, post: (html) => ChatMessage.create({ content: html }), whisper: whisperGmContent }); // #2764: setImmunity

/** #2271: the collaborators blindheim-light.mjs needs (exported: module.mjs registers its updateToken hook with them). */
export const BLINDHEIM_CORE = Object.freeze({ rollSaveDetailed: rollNpcAbilitySaveDetailed, applyDegree: applyNpcAbilityDegree, applyConditionWithReactions, pf2eDistanceFeet, actionItemSlug, featGatingTraits, postUsage: postNpcSelfUsage, whisperGm: whisperGmContent, actionItems: actorActionItems });

export const AURA_ENTER_CORE = Object.freeze({ rollNpcAbilitySave, applyConditionWithReactions, scheduleConditionRemoval, recordNpcAbilityExpiry, removeTrackedCondition, pf2eDistanceFeet, auraCenterOf, isModuleCombat, isActiveGmClient, whisperGmContent }); // #2545: npc-aura-enter-hooks.mjs

/** #3256: the collaborators flyer-fall.mjs gets (it never imports this file, #2388). */
const FLYER_CORE = Object.freeze({
  applyFallToCombatant, postNote: (text) => whisperGmContent(`<p>${text}</p>`), rollSave: rollSaveWithReactions, moverSpeedsOf, hoverPreferred,
  isPlayerControlled: (c) => !isAgentEligible(c?.actor?.id, partyActorIds(), new Set([...(getRunState(c?.parent?.scene?.id)?.aiControlledActorIds ?? []), ...(isPartyMarkedAi(c) && c?.actor?.id ? [c.actor.id] : [])])),
});

/** #3256: the end of `combatant`'s turn (module.mjs's `pf2e.endTurn` hook, active GM only): an airborne flyer that used no Fly action this round falls. Never throws. */
export async function runFlyerFallAtEndOfTurn(combatant, combat = combatant?.combat) {
  await loadGlideTable(); // a Glide creature keeps its own rule, so the reviewed table must be loaded
  return flyerFallAtEndOfTurn(combatant, combat, FLYER_CORE);
}
export const runMountFallAtEndOfTurn = (combatant, combat = combatant?.combat) => groundMountsAtEndOfTurn(combat, combatant, FLYER_CORE); // #3614

/** #1855: an imprisoned creature's turn (Imprison Foe). Its turn is skipped:
 * the end-of-turn Will save runs for it at the DC stored on its removed-from-
 * play marker, one chat card reports it, the outcome shortens or ends the
 * marker (ending it returns the token through the deleteItem hook), and the
 * turn advances. Active GM only; guarded so a repeated updateCombat for the
 * same turn does nothing more. A marker without a stored DC (made before
 * #1855) skips the turn without a save and says so. Resolves true when the
 * turn was skipped (or already had been); never throws. */
export async function runImprisonedTurnStart(combat) {
  if (!isActiveGmClient()) return false;
  const combatant = combat?.combatant;
  if (!combatant?.actor || combatant.isDefeated) return false;
  let skipped = false;
  try {
    const effect = Array.from(combatant.actor.itemTypes?.effect ?? []).find((e) => e.flags?.[MODULE_ID]?.[REMOVED_FROM_PLAY_FLAG]);
    if (!effect) return false;
    const key = { combatantId: combatant.id, round: combat.round, turn: combat.turn };
    const handled = combat.getFlag?.(MODULE_ID, "imprisonTurnHandled");
    if (handled && handled.combatantId === key.combatantId && handled.round === key.round && handled.turn === key.turn) return true;
    await combat.setFlag?.(MODULE_ID, "imprisonTurnHandled", key);
    skipped = true;
    const flag = effect.flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG];
    const esc = (v) => foundry.utils?.escapeHTML?.(String(v)) ?? String(v);
    const name = esc(combatant.name);
    let line;
    if (!Number.isFinite(flag.dc)) {
      line = `${name} is imprisoned and its turn is skipped. The end-of-turn Will save is unavailable (this imprisonment predates the stored save DC): the GM can end the effect by hand.`;
    } else {
      const imprisoner = combatantById(combat, flag.imprisonerId) ?? combatant;
      const outcome = await rollSaveWithReactions(combat, imprisoner, combatant, "will", flag.dc, {});
      const total = durationSecondsOf(effect.system?.duration);
      const remaining = Number.isFinite(effect.remainingDuration?.remaining) ? effect.remainingDuration.remaining : (total ?? NaN);
      const result = imprisonTurnOutcome(outcome, remaining);
      let effectText = "the imprisonment is unchanged";
      if (!outcome) effectText = "the save gave no result, so the imprisonment is unchanged";
      else if (result.action === "end") {
        await combatant.actor.deleteEmbeddedDocuments("Item", [effect.id]);
        effectText = "the imprisonment ends and it returns";
      } else if (result.action === "shorten") {
        const shorter = shortenedDuration(effect.system?.duration, ROUND_SECONDS);
        if (shorter) {
          await effect.update({ "system.duration": shorter });
          effectText = `the imprisonment is shortened by 1 round (${result.remainingSeconds} seconds left)`;
        }
      }
      line = `${name} is imprisoned and its turn is skipped. End-of-turn Will save vs DC ${flag.dc}: ${esc(outcome ?? "no result")}; ${effectText}.`;
    }
    await ChatMessage.create({ content: `<p>${line}</p>` });
  } catch (err) {
    console.error(`${MODULE_ID} | #1855: imprisoned turn failed:`, err?.message);
  }
  if (skipped) {
    try {
      await combat.nextTurn();
    } catch (err) {
      console.error(`${MODULE_ID} | #1855: advancing past an imprisoned turn failed:`, err?.message);
    }
  }
  return skipped;
}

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
export async function rollNpcAbilitySave(combatant, target, item, descriptor) {
  return (await rollNpcAbilitySaveDetailed(combatant, target, item, descriptor))?.outcome ?? null;
}

/** #1103: the collaborators afflictions.mjs needs, built from the module's
 * existing helpers: conditions through applyConditionWithReactions (the same
 * path an ability's own conditions take), removal as removeTrackedCondition
 * does it (decreaseCondition forceRemove), damage as a DamageRoll applied with
 * actor.applyDamage (then the defeat seam), and the save through
 * rollNpcAbilitySave (the executor's one save roll, for NPC and player targets
 * alike; a Treat Poison bonus lowers the DC by the same amount). */
async function afflictionDeps(combat) {
  const table = await loadAfflictionTableCached(descriptionHash);
  return {
    table,
    hashOf: descriptionHash,
    worldTime: () => globalThis.game?.time?.worldTime ?? 0,
    round: () => combat?.round ?? 0,
    rollDice: rollDiceTotal, // #2799: Flea Fever's 1d4 hours
    rollSave: (target, def, { bonus = 0 } = {}) =>
      rollNpcAbilitySave(target, target, null, { save: def.save.type, dc: def.save.dc - bonus, traits: def.traits, rollOptions: [] }),
    applyCondition: (target, condition) => applyConditionWithReactions(combat, target, condition, { source: null }),
    removeCondition: async (target, slug) => {
      await target.actor?.decreaseCondition?.(slug, { forceRemove: true });
    },
    applyDamage: async (target, { formula, type }, { by = null } = {}) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`${formula}[${type}]`);
      await roll.evaluate();
      if (by) await offerEnemyDamageReactions(by.combat, by.combatant, target, { damage: roll, token: target.token }); // dmg-reaction: wired the giant ant sting, the one caller that names its attacker
      else await target.actor.applyDamage({ damage: roll, token: target.token }); // dmg-reaction: persistent affliction stage damage has no attacker
      await seam.applyDefeatIfReducedToZero(target);
    },
    post: (html) => ChatMessage.create({ content: html }),
    whisper: whisperGmContent,
    // #1666: stage 4 of Black Apoxia. A player character is raised to Dying (the GM decides whether it
    // stands); an NPC goes to 0 HP and through the normal defeat path (death reactions, corpse record).
    killTarget: async (target) => {
      if (target.isDefeated) return null;
      if (target.actor?.type === "character") {
        await target.actor.increaseCondition("dying");
        return "dying";
      }
      await target.actor.update({ "system.attributes.hp.value": 0 });
      await seam.applyDefeatIfReducedToZero(target);
      return "defeated";
    },
  };
}

/** #915: applies one parsed degree to one target and returns a short GM
 * description. A condition with no duration of its own (Frightened) is left
 * to its own decay (Frightened: #943's end-of-turn hook); one with a
 * duration is tracked for removal: rounds
 * count from the NPC's own turn (a duration ends at the start of the
 * creator's turn), and "until the end of its next turn" from the target's. */
async function applyNpcAbilityDegree(combat, combatant, item, target, degree, { dc = null, sustain = null, refresh = false, extraCtx = null } = {}) {
  if (!degree) return "no effect";
  // #1102: a sustainable ability's expiry entries carry the sustain tag (the
  // source and ability) so a Sustain can move them and a lapse can remove them.
  const recordExpiry = (entry) => recordNpcAbilityExpiry(combat, { ...entry, ...segmentStamp(target), ...(sustain ? { sustain } : {}) }); // #4431: the target segment
  const applied = [];
  for (const condition of degree.none ? [] : conditionsForTarget(degree.conditions, target.actor)) { // #2390: trait-gated conditions
    const name = condition.value != null ? `${condition.slug} ${condition.value}` : condition.slug;
    try {
      // #1102: a Sustain refreshes a condition already in place; it is not a new incoming condition.
      const present = refresh ? target.actor?.getCondition?.(condition.slug) : null; // per-actor: whether THIS segment receives the condition (a segment without it must still get it)
      const conditionResult =
        present && (condition.value == null || (present.value ?? 0) >= condition.value)
          ? false
          : await applyConditionWithReactions(combat, target, condition, { source: combatant }); // #960
      if (conditionResult === "negated") {
        applied.push(`${name} (negated)`);
        continue;
      }
      if (!conditionResult) {
        applied.push(`${name} (already at least that)`);
        // #1102: a Sustain still moves the expiry of a condition already in place.
        if (!refresh) continue;
      } else {
        applied.push(name);
      }
      const duration = condition.durationSeconds;
      if (duration === "actorNextTurnStart" || duration === "actorNextTurnEnd") {
        // #947: a character feat's "until the start/end of YOUR next turn"
        // counts from the acting combatant's own turn.
        await recordExpiry({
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
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { untilRoundTurn: endOfTargetsNextTurn(combat, target.id) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (duration === "targetNextTurnStart") {
        // #2447: "until its next turn begins" (Blinding Mane's success).
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { untilRoundTurn: startOfTargetsNextTurn(combat, target.id) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "string" && duration.startsWith("while:")) {
        // #933: Gnaw's "Slowed 1 as long as it remains sickened".
        await recordExpiry({
          targetId: target.id,
          conditionSlug: condition.slug,
          expiry: { whileCondition: duration.slice("while:".length) },
          expiresAtWorldTime: null,
          source: item.name,
        });
      } else if (typeof duration === "number") {
        await recordExpiry({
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
          ...withThenConditions(degree, condition.slug), // #2390: Fascinating Display's rider once the fascination ends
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
  const grant = await grantDegreeEffectItem({ combat, combatant, item, target, degree }); // #2449
  if (grant) applied.push(grant);
  // #987: the custom outcome kinds (waste actions, next-roll modifiers,
  // curses, forced movement, breath, resistance edits, memory loss).
  if (!degree.none && degree.effects?.length) {
    // #1103: an exposure needs the reviewed affliction table and the module's own helpers.
    const afflictions = degree.effects.some((e) => e.kind === "expose") ? await afflictionDeps(combat) : null;
    applied.push(
      ...(await applyOutcomeEffects(
        {
          combatant,
          item,
          target,
          dc,
          forcedMove: (effect) => executeForcedMoveOutcome(combat, combatant, target, effect),
          dropHeldItems: () => dropAllHeldItems(target.actor), // #1102
          ...(extraCtx ?? {}),
          ...(afflictions ? { afflictions } : {}),
          whisper: whisperGmContent,
          curseApplied: (effect, curseTarget) => postCurseCard(effect, curseTarget, curseCardDeps()),
          // #1097: a lasting, dismissible effect gets the GM's Dismiss card.
          dismissibleApplied: (effect, effectTarget) => postDismissCard(effect, effectTarget, curseCardDeps()),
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
      target.segmentTokenId != null ? { actors: [target.actor] } : {}, // #4393: a troop segment made its OWN save, so the window lands on ITS actor, not the combatant's first segment
    );
    applied.push("temporarily immune");
  }
  return applied.join(", ") || "no effect";
}

/** #1104: executes a Solidify Mist candidate (area-move.mjs's executeSolidifyMist). */
async function executeSolidifyMistCandidate(combat, combatant, candidate) {
  return executeSolidifyMist(combat, combatant, candidate, {
    findItem: (c, itemId) => actorActionItems(c.actor).find((i) => i.id === itemId) ?? null,
    parse: parseSaveAbility,
    createZone: async (item, zone) => {
      const grid = combat.scene?.grid ?? {};
      const gridSize = grid.size ?? 100;
      const doc = combatant.token?.document ?? combatant.token;
      const w = (doc?.width ?? 1) * gridSize;
      const h = (doc?.height ?? 1) * gridSize;
      const slug = actionItemSlug(item);
      return createZone(combat.scene, {
        name: item.name,
        shape: zone.shape,
        distanceFeet: zone.distanceFeet,
        center: { x: (doc?.x ?? 0) + w / 2, y: (doc?.y ?? 0) + h / 2 },
        tokenRadiusPx: w / 2,
        gridSize,
        gridDistance: grid.distance ?? 5,
        terrain: zone.terrain,
        expiresAtRoundTurn: resolveImmuneUntil("untilSourceNextTurn", { combat, source: combatant })?.roundTurn ?? null,
        followsSource: zone.followsSource,
        sourceTokenId: combatant.token?.id ?? combatant.tokenId ?? null,
        itemKey: `${slug}|${combatant.id}`,
      });
    },
    enemiesInZone: (_c, src, radiusFeet) => {
      const deps = areaMoveDeps(combat, src, radiusFeet);
      return combatantOpponents(combat, src)
        .map((member) => ({ member, distanceFeet: deps.distanceFeet(src.token, member.token) }))
        .filter((e) => e.distanceFeet <= radiusFeet);
    },
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    markTarget: async (target, marker) => {
      const doc = target.token?.document ?? target.token;
      await doc?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker);
    },
    spendUse: async (item) => {
      const uses = item.system?.frequency?.value;
      if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
      await setAbilityRecharge(combat, combatant.id, actionItemSlug(item), parseSaveAbility(item)?.rechargeFormula);
    },
    postCard: (item) => item.toMessage?.(),
    whisper: whisperGmContent,
  });
}

/** #1104: executes a Hurricane Blast candidate (area-move.mjs's
 * executeAreaMove over this file's save, degree and frequency machinery). */
async function executeAreaMoveCandidate(combat, combatant, candidate) {
  return executeAreaMove(combat, combatant, candidate, {
    findItem: (c, itemId) => actorActionItems(c.actor).find((i) => i.id === itemId) ?? null,
    parse: parseSaveAbility,
    affectedSet: (_combat, c, descriptor) => {
      const radiusFeet = descriptor.shape.distanceFeet;
      return affectedSetInAura(combat, c, {
        radiusFeet,
        excludeTraits: descriptor.areaMove.targeting.excludeTraits,
        includeAllies: descriptor.areaMove.targeting.includeAllies,
        ...areaMoveDeps(combat, c, radiusFeet),
      });
    },
    rollSave: rollNpcAbilitySave,
    applyDegree: applyNpcAbilityDegree,
    spendUse: async (item) => {
      const uses = item.system?.frequency?.value;
      if (typeof uses === "number") await item.update({ "system.frequency.value": Math.max(0, uses - 1) });
    },
    postCard: (item) => item.toMessage?.(),
    whisper: whisperGmContent,
  });
}

/** Moves one target's expiry to the source's next turn end (re-applying the
 * degree's conditions without a roll: restoring any that ended).
 *
 * #1627 (owner ruling 2026-12-04): a Sustain never escalates. Soul Scream "can
 * Sustain it for up to 6 rounds; each time it does, it repeats the effect
 * without a new save", and only "further failed saves ... increase the
 * stupefied value by 1, to a maximum of Stupefied 4" (critical failure by 2).
 * A Sustain makes no save, so it is not a further failed save. The target's own
 * recorded degree is re-applied with `refresh: true`, and applyNpcAbilityDegree
 * treats a condition already at least that value as "already at least that",
 * so nothing rises. Escalation comes only from a new save (a creature entering
 * the emanation, or a fresh use). Pinned in tests/dungeon-combat-sustained-save.test.mjs. */
async function refreshSustainedTarget(combat, source, target, t, entry) {
  const item = actorActionItems(source.actor).find((i) => i.id === entry.itemId);
  const descriptor = item ? parseSaveAbility(item) : null;
  const degree = descriptor?.degrees?.[t.outcome];
  if (!degree || degree.none) return;
  const current = combat.getFlag?.(MODULE_ID, "npcAbilityExpiry") ?? [];
  const stale = current.filter((e) => sustainTagMatches(e, source.id, entry.abilitySlug, target.id));
  if (stale.length) await combat.setFlag(MODULE_ID, "npcAbilityExpiry", current.filter((e) => !stale.includes(e)));
  // Conditions only: a repeat never re-grants an effect item or re-drops items.
  const repeat = { ...degree, effects: [], immuneSeconds: null };
  await applyNpcAbilityDegree(combat, source, item, target, repeat, {
    dc: descriptor.dc,
    sustain: { sourceId: source.id, abilitySlug: entry.abilitySlug },
    refresh: true,
  });
}

// Moved names the core still uses but did not export (it imports them back):
export { aegisAfterStep, armyDeps, MIMICRY_CORE, ONGOING_CORE, runeEventDeps, triggerAbilityDeps, executeChooseOneStrike, drainBloodRiderDeps, afflictionDeps, FLYER_CORE, applyNpcAbilityDegree, HOARD_DIVE_CORE, hatCore, applyNpcAreaSaveCondition, applyNpcChooseOne, applyNpcAreaHeal, SELF_CHECK_HOST, RECALL_CHECK_HOST, BLAST_PARITY_CORE, refreshSustainedTarget, executeAreaMoveCandidate, executeSolidifyMistCandidate };
