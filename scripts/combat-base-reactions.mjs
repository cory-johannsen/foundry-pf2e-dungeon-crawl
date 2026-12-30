/**
 * #2728 PR 3 of the recursive-group series: layers 0-3 of scripts/dungeon-combat.mjs, moved here verbatim -- the save, condition and
 * cover reactions, forced moves and escapes, terrain reactions, the summon lifecycle, maneuver outcomes and `resolveCombat*`.
 * Everything below depends only on non-combat modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the eight recursive-group seams only as `seam.*`; their registration stays in dungeon-combat.mjs.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { rollStatisticForActor, outcomeOfRoll, relayWaitMs } from "./roll-statistic-for-actor.mjs"; // #2863
import { guidedByTheStarsBeforeSave } from "./trigger-timed-live.mjs"; // #3319
import { controlDc } from "./technology-control-combat.mjs"; // #2340
import { panicAfterAiSave } from "./panic-the-dead-hooks.mjs"; // #2590
import { gritRerollArgs } from "./grit-and-tenacity.mjs"; // #2289
import { makeFoundryApi } from "./foundry-api.mjs";
import { totalCombatXp } from "./combat-rewards.mjs";
import { skipScratchRewards } from "./scratch-rewards.mjs"; // #3076
import { withActorFolder, moduleCreatedActorIds } from "./module-actor-folder.mjs"; // #1650; #4194
import { MANEUVER_DEFS, MAX_ACTIONS_PER_TURN } from "./agent-candidates.mjs";
import { pickAlternativeCheck } from "./npc-ability-parse.mjs";
import { npcMoveBudget } from "./npc-move-parse.mjs";
import { sideCombatant } from "./controlled-creature.mjs"; // #2965
import { markEffectsToRemove, MARKED_BY_FLAG, MARK_CASTER_FLAG } from "./npc-marked-target.mjs"; // #1760
import { applyMarkedTarget } from "./npc-marked-target-apply.mjs"; // #1760
import { applyPassiveEquipmentRiders } from "./strike-equipment-riders.mjs";
import { parseSelfAbility } from "./npc-self-parse.mjs";
import { recordExpiryOutsideCombat } from "./npc-condition-expiry.mjs"; // #2727
import { buildSoulStakesText, soulConfirmCardHtml, soulConfirmRecord, SOUL_CONFIRM_FAMILIES } from "./soul-confirm.mjs"; // #1188; #2144
import { parseSummonAbility, describeNpcSummon } from "./npc-summon-parse.mjs";
import { mountSpotAccept, mountRider, dismount, onMountDestroyed } from "./mount.mjs";
import { matchProseEntry } from "./npc-prose-table.mjs";
import { executeNpcProseCandidate, endForm } from "./npc-prose-execute.mjs";
import { spawnSummonCreature, stripSummonLoot, applySummonAdjustments, deleteSummonedTokenAndActor, itemKeys, isLiveMinion, summonRecordOf, resolveSummonChoice, applyDerivedStats } from "./npc-summon.mjs";
import { walkTokenThroughSteps } from "./token-walk.mjs";
import { catFallReduction } from "./cat-fall.mjs"; // #2592
import { softLandingReduction, landingKindsAtCell } from "./carry-landing.mjs"; // #4243
import { resolveForcedMoveHazards } from "./area-move.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { payEncounterLoot } from "./force-loot.mjs"; // #2208 (the #1562 list model is read there)
import { markResolving, clearResolving, returnFromEncounterScene } from "./encounter-scene.mjs";
import { coverFlatEffectData } from "./cover-items.mjs";
import { coverBetween, COVER_BONUS } from "./cover-calc.mjs";
import { recordGrab } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { hasDamageSignal, damageTakenIn } from "./damage-delta.mjs"; // #2020
import { isHazardCombatant } from "./hazard-turn.mjs"; // #2664
import { ridersFor, maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";
import { pickTossCell } from "./toss-move.mjs"; // #2312
import { KINETIC_SLUGS, impulseElementOf, loadJunctions, runJunction } from "./kinetic-state.mjs";
import { reactionItemsFor, isHitOutcome, defensiveReactionMode, reactionGmNoteHtml, degreeOfSuccess } from "./npc-reactions.mjs";
import { executeElectricReflexes } from "./npc-reactions-bespoke.mjs";
import { saveTraits, isHarmfulCondition } from "./npc-reactions-saves.mjs";
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3135, #3154
import { castRank } from "./npc-reactions-spells.mjs"; // #1021
import { ironCommandDice } from "./enemy-choice.mjs"; // #1030
import { pickIronCommandType, ironCommandTypeProfile } from "./npc-reactions-ally.mjs"; // #4189
import { createCopiesOnEachSegment } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { damageAmountsOf } from "./triggering-damage-type.mjs"; // #3336
import { troopPresent } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { MODULE_ID, partyActorIds, postPublicChat, agentTurnKey, AGENT_PHASE_MAX, agentTimerGenerations, isDownedCharacter, combatantAllies, actionItemSlug, actorActionItems, hpBeforeUpdate, actorKey, reactionDecisionNote, postReactionChat, postSelfReactionChat, mentalDamageProfile, damageRollTypes, isGmLessCombat, soulI18n, soulEsc, actorFeatSlugs, actorHasCondition, conditionValue, indefiniteArticle, mountBaseChoice, MELEE_REACH_SQUARES, tokenCell, SAVE_SLUGS, handledSaveMessages, COVER_EFFECT_UUID, AREA_ORIGIN_TOKEN_ID, isCell, positionAt, strikeTone, isActiveGmClient, combatantById, dropHeldItem, MANEUVER_RIDER_FEAT_NAMES, applyNpcSelfHeal, rollSkillAgainstDc, postNpcSelfUsage, escHtml, summonsOfItem, summonerIsGone, NPC_ABILITY_SAVE_TIMEOUT_MS, DEGREE_OUTCOMES, statisticModifier, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isModuleCombat, coverItemTokensForCombat, archiveCombatAiLog, noteAgentPhase, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, setAbilityRecharge, getReactionUsed, markReactionUsed, crumbleAlreadyEmitted, applyIronCommandExtraDamage, updatePendingReaction, updatePendingReactionMap, getDemoralizeImmunityUntil, setDemoralizeImmunityUntil, immuneToDemoralize, featGatingTraits, hazardousRegionAt, untriggeredTrapNamesAt, summarizeSaveRoll, recordAdjustedSaveMessage, moverSpeedsOf, recordNetHurled, applyBestiaryEffect, strikeResultText, runManeuverCheck, recordManeuverRiderExpiry, agentSelfEffectSource, createNpcMarkEffect, dismountRidersOf, announceSummon, reloadOneInteract } from "./combat-leaves.mjs"; // #2388
import { isAbilityRecharged, damageSourceIsHostile, locateCombatantForActor, collectDarknessCounteractOptions, chooseEnemyOutcome, executeOverwhelmingLight, executeShieldBlock, postReactionConfirmCard, soulTimeoutNow, mountSpotContext, getAgentTurnState, setAgentTurnState, postSaveReactionConfirmCard, collectConditionReactionOptions, postConditionConfirmCard, forbiddenSpotAccept, npcMoveStrikeActions, recordAntagonizeFloor, computeManeuverMapModifier, applyConjuredObjects, applyNpcAbilityCondition } from "./combat-leaves-2.mjs"; // #2388
import { detectableOpponents, collectBurrowOptions, resolveReactions, collectOtherTriggeredOptions, isStrikeOrImpulseAttackMessage, executeCrumble, excludeSoulPair, soulPolicyFor, mountSummonReadiness, collectSaveReactionOptions, executeSaveReaction, executeConditionReaction, coverInputFor, npcStrikeActions } from "./combat-leaves-3.mjs"; // #2388
import { combatantTargets, resolveOpponentForTurn, collectDefensiveReactionOptions, tossFreeCells, pushTokenAway, pushTokenAwayWithSteps, pullTokenTowardWithSteps, pushTokenStraight, orbitTokenAround, npcMoveDescriptorFor, planNpcMove, proseDeps } from "./combat-leaves-4.mjs"; // #2388
import { combatantTokenIds } from "./troop-combatants.mjs"; // #3495
import { areaEffectOptionsFor } from "./area-effect-option.mjs"; // #4005
import { seam } from "./combat-seams.mjs"; // #2728
import { removeCombatantsBeforeCombatEnd } from "./combatant-leave.mjs"; // #4319
import { enterModuleSaveRoll, leaveModuleSaveRoll, isModuleSaveRolling, enterModuleCondition, leaveModuleCondition, isModuleConditionApplying } from "./combat-state.mjs"; // #2728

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
  // has no such trigger, so its defeated hostiles never convert to corpses;
  // their gear and coins are paid to the party stash instead (#1309).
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
      !c.getFlag?.(MODULE_ID, "minionOf") &&
      !isHazardCombatant(c), // #2664: the hazard is no XP, loot or deletion subject; its token stays on the map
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
  const npcTokenIds = otherNpcCombatants.flatMap((c) => combatantTokenIds(c));
  const npcActorIds = [...new Set(otherNpcCombatants.map((c) => c.actor.id))];
  const coverTokens = coverItemTokensForCombat(combat);
  const coverTokenIds = coverTokens.map((t) => t.id);
  const coverActorIds = [
    ...new Set(coverTokens.map((t) => t.actor?.id).filter(Boolean)),
  ];

  if (outcome === "victory" && !(await skipScratchRewards(combat, defeatedHostileCombatants, api))) {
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
    // #1296: scene encounters and standalone fights pay their loot straight
    // to the party (#1309).
    if (encScene || !isDungeonRunCombat) {
      let moved = null;
      try {
        // #1562/#2208: the encounter-wide list and each fully defeated force's own list (force-loot.mjs); with no list
        // anywhere this is today's single transfer.
        moved = await payEncounterLoot(combat, defeatedHostileCombatants, game.actors?.party);
        if (moved.failed) ui.notifications?.warn(game.i18n.localize("PF2EDC.Encounter.LootFailed"));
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
      emptyDefeatedTokenIds.push(...combatantTokenIds(combatant));
      if (originalActorId) emptyDefeatedActorIds.push(originalActorId);
      continue;
    }
    if (originalActorId) lootedOriginalActorIds.push(originalActorId);
    const [lootActor] = await Actor.createDocuments([
      await withActorFolder({
        ...source,
        _id: undefined,
        type: "loot",
        name: `${combatant.actor.name} (corpse)`,
        items: lootItems,
        ownership: { default: 3 },
      }),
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
  // #4194: only actors the module created (its "Dungeon Crawl" folder, never a character) are deleted below; a world actor outside it keeps its actor and loses only its token.
  const dedupedLootedOriginalActorIds = moduleCreatedActorIds(new Set(lootedOriginalActorIds));
  if (dedupedLootedOriginalActorIds.length)
    await Actor.deleteDocuments(dedupedLootedOriginalActorIds);
  // #4319: a living (or otherwise not-yet-converted) non-Party NPC's COMBATANT leaves the combat before the combat is deleted. Foundry/the system answers a combatant leaving with a
  // detached, non-awaited update on the Combat (verifier run A, v0.134.741, no module code): deleted after combat.delete() it logs "The Combat <id> does not exist in combats", and
  // deleting its token after the combat hit its synthetic actor instead ("undefined id [..] does not exist in the EmbeddedCollection collection", v0.134.733). Removing the combatant
  // first, with the detached update given COMBATANT_LEAVE_SETTLE_MS to land while the combat exists, avoids both; the tokens and actors still go after the combat as before.
  await removeCombatantsBeforeCombatEnd(combat, otherNpcCombatants.map((c) => c.id).filter(Boolean));
  await combat.delete();
  const allNpcTokenIds = [...npcTokenIds, ...emptyDefeatedTokenIds];
  const allNpcActorIds = moduleCreatedActorIds(
    new Set([...npcActorIds, ...emptyDefeatedActorIds]),
  );
  if (allNpcTokenIds.length && scene)
    await scene.deleteEmbeddedDocuments("Token", allNpcTokenIds);
  if (allNpcActorIds.length) await Actor.deleteDocuments(allNpcActorIds);
  if (coverTokenIds.length && scene)
    await scene.deleteEmbeddedDocuments("Token", coverTokenIds);
  const ownedCoverActorIds = moduleCreatedActorIds(coverActorIds); // #4194
  if (ownedCoverActorIds.length) await Actor.deleteDocuments(ownedCoverActorIds);
}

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
      // quoted on purpose: tools/combat-symbol-graph.mjs counts a bare key as a reference to the symbol and would re-create the recursive component (#2728)
      return await executeEscapeMove(combat, reactor, ctx.subject, def, { "strideByPosture": deps.strideByPosture ?? seam.strideByPosture });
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

/**
 * #1422: the `updateActor` fallback -- HP dropped for a module-combat
 * combatant (system-applied damage; the source is unknown, so the current
 * turn decides hostility). Hooked from module.mjs's updateActor handler.
 * Returns `{ emitted, reason? }`. Never throws.
 */
export async function handleCrumbleActorUpdate(actor, changes, options) {
  try {
    if (!hasDamageSignal(changes, options)) return { emitted: false, reason: "no-hp-change" }; // #2020
    const located = locateCombatantForActor(actor);
    if (!located) return { emitted: false, reason: "no-combatant" };
    const hpAfter = actor.system?.attributes?.hp?.value;
    const taken = damageTakenIn({ changes, options, before: options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)), after: hpAfter });
    // A temp-only hit leaves hpAfter unchanged: hand the seam an hpBefore that reads as the damage it was (#2020).
    const hpBefore = taken > 0 && Number.isFinite(hpAfter) ? hpAfter + taken : (options?.pf2edcHpBefore ?? hpBeforeUpdate.get(actorKey(actor)));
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

/**
 * #2312: executes the Long-horned Bison's Toss: the reactor Shoves the creature that ended its movement within reach of its horn, through
 * the module's own maneuver check (Athletics against the target's Fortitude DC) and RAW Shove outcome. A reaction, not the bison's turn, so no
 * multiple attack penalty; "can't Stride after the creature" is a card note. `deps.check(reactor, target)` -> degree | null and
 * `deps.apply(reactor, target, degree)` -> text are test seams. Never throws. Returns `{ performed, outcome? }`.
 */
export async function executeShoveReaction(combat, chosen, target, decision, deps = {}) {
  const { reactor, def } = chosen;
  try {
    if (getReactionUsed(combat, reactor.id, combat.round)) return { performed: false };
    const check = deps.check ?? ((r, t) => withDialogsSuppressed(() => runManeuverCheck("shove", r, t, {})));
    const apply = deps.apply ?? ((r, t, outcome) => applyManeuverOutcome("shove", combat, r, t, outcome));
    await markReactionUsed(combat, reactor.id, combat.round);
    const outcome = await check(reactor, target);
    const text = outcome ? (await apply(reactor, target, outcome)) || "no effect" : "no result";
    const hit = outcome === "success" || outcome === "criticalSuccess";
    const stride = hit ? ` ${reactor.name} can't Stride after ${target.name}.` : "";
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, `Shove ${target.name}: ${outcome ?? "no result"} (${text}).${stride}`));
    return { performed: true, outcome };
  } catch (err) {
    console.error(`${MODULE_ID} | #2312: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/**
 * #2312: executes the Beheaded Bison's Toss after its own damaging horn Strike: Athletics against the target's Fortitude DC
 * (`target.actor.saves.fortitude.dc.value`); a success or critical success moves the target to the cell `pickTossCell` chooses (flanked by the
 * bison's allies when possible), as a forced move (the token is displaced, then the drop-offs and hazards of the new cell apply); a failure,
 * a critical failure or no free cell leaves it. The reaction is spent once the roll is made. An unreadable DC runs nothing and spends nothing.
 * `deps`: rollSkill(actor, skill, dc), freeCells(combat, reactor, target, reach), allies(combat, reactor), place(target, cell),
 * hazards(combat, target, steps) are test seams. Never throws. Returns `{ performed, moved? }`.
 */
export async function executeTossMove(combat, chosen, decision, deps = {}) {
  const { reactor, def, ctx } = chosen;
  try {
    const target = ctx.target;
    const dc = Number(target?.actor?.saves?.fortitude?.dc?.value);
    if (!target?.token || !Number.isFinite(dc)) return { performed: false };
    if (getReactionUsed(combat, reactor.id, combat.round)) return { performed: false };
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const horn = (reactor.actor?.system?.actions ?? []).find((a) => (a.item?.slug ?? a.slug) === (ctx.limb ?? def.limb));
    const reach = horn ? actionReachSquares(horn, gridFeet) : 1;
    const rollSkill = deps.rollSkill ?? rollSkillAgainstDc;
    await markReactionUsed(combat, reactor.id, combat.round);
    const rolled = await rollSkill(reactor.actor, "athletics", dc);
    const moves = rolled?.degree === "success" || rolled?.degree === "criticalSuccess";
    let cell = null;
    if (moves) {
      const free = (deps.freeCells ?? tossFreeCells)(combat, reactor, target, reach);
      const allies = (deps.allies ?? ((c, r) => combatantAllies(c, r).map((a) => tokenCell(a.token, gridSize))))(combat, reactor);
      cell = pickTossCell(free, { reactor: tokenCell(reactor.token, gridSize), target: tokenCell(target.token, gridSize), allies });
    }
    let line;
    if (!rolled) line = `${reactor.name}'s Athletics check could not be rolled: ${target.name} stays.`;
    else if (!moves) line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: ${target.name} stays in place.`;
    else if (!cell) line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: no free space within reach, ${target.name} stays.`;
    else {
      await (deps.place ?? ((t, c) => walkTokenThroughSteps(t.token, [c], gridSize)))(target, cell);
      const notes = await (deps.hazards ?? ((cb, t, steps) => resolveForcedMoveHazards(cb, t, steps, forcedMoveHazardDeps(cb))))(combat, target, [cell]);
      line = `Athletics ${rolled.total} vs Fortitude DC ${dc}: ${target.name} is tossed to another space within reach.${notes.length ? ` ${notes.join(" ")}` : ""}`;
    }
    await postReactionChat(reactor, target, def, reactionDecisionNote(decision, line));
    return { performed: true, moved: !!cell };
  } catch (err) {
    console.error(`${MODULE_ID} | #2312: ${reactor?.name}'s ${def?.label} failed:`, err?.message ?? err);
    return { performed: false };
  }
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
// quoted on purpose (#2728): tools/combat-symbol-graph.mjs counts a bare `strideByPosture` key as a reference to the symbol and would re-create the recursive component
export async function executeEscapeMove(combat, reactor, attacker, def, { "strideByPosture": strideFn = seam.strideByPosture } = {}) {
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
 * #961: attack-triggered counter-Strikes against an attack this module
 * rolled itself (an AI attacker's Strike): run inline after the attack
 * resolved. Returns the outcome the rest of the Strike resolves with (a
 * retroactive penalty may turn the hit into a miss). Never throws.
 */
async function applyOtherTriggeredReactions(combat, attacker, target, attackMessage, outcome) {
  try {
    if (!isStrikeOrImpulseAttackMessage(attackMessage)) return outcome; // #3011: a blast's rows are filtered by onImpulseAttack in the collector
    const options = collectOtherTriggeredOptions(combat, attacker, target, attackMessage, outcome, { allowPlayers: true });
    if (!options.length) return outcome;
    const ran = await resolveReactions(
      combat,
      { trigger: "attackedInReach", mover: attacker, options },
      (chosen, decision) => seam.executeAttackTriggeredReaction(combat, chosen, attacker, decision),
    );
    return ran.find((r) => r.result?.turnedToMiss)?.result.newOutcome ?? outcome;
  } catch (err) {
    console.error(`${MODULE_ID} | #961: attack-triggered reaction check failed:`, err?.message ?? err);
    return outcome;
  }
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
  const numbers = ctx?.ironCommand ?? null; // #4189: an NPC's own dice and extra damage (the champion has none: the level table)
  await markReactionUsed(combat, reactor.id, combat.round);
  const after = async () => {
    const hp = Number(reactor.actor?.system?.attributes?.hp?.value);
    if (reactor.isDefeated || isDownedCharacter(reactor) || (Number.isFinite(hp) && hp <= 0)) return;
    if (!attacker?.actor) return;
    const notes = [];
    const outcome = await chooseEnemyOutcome({
      combat,
      reaction: "iron-command", // #4189: the NPC row shares the champion's policy
      reactor,
      enemy: attacker,
      options: [
        { id: "kneel", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceKneel") },
        { id: "refuse", label: game.i18n.localize("PF2EDC.Dungeon.Combat.EnemyChoiceRefuse") },
      ],
      inputs: { level, dice: numbers?.dice, ...mentalDamageProfile(attacker.actor) },
    });
    if (outcome.choice === "kneel") {
      try {
        if (!troopPresent(attacker.actor, "prone", { rethrow: true })) await attacker.actor.increaseCondition("prone");
        notes.push(`${attacker.name} kneels (${outcome.source}) and drops Prone.`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1030: Iron Command Kneel failed:`, err?.message ?? err);
        notes.push(`${attacker.name} kneels (${outcome.source}); Prone could not be applied -- apply it manually.`);
      }
    } else {
      try {
        const dice = numbers?.dice ?? ironCommandDice(level);
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        const roll = new DamageRollClass(`${dice}d6[mental]`);
        await roll.evaluate();
        await attacker.actor.applyDamage({ damage: roll, token: attacker.token }); // dmg-reaction: counter Iron Command Refuse damage; no re-entry
        await seam.applyDefeatIfReducedToZero(attacker);
        notes.push(`${attacker.name} refuses (${outcome.source}) and takes ${roll.total} mental damage (${dice}d6, no save).`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1030: Iron Command mental damage failed:`, err?.message ?? err);
        notes.push(`${attacker.name} refuses (${outcome.source}); the mental damage could not be applied -- apply it manually.`);
      }
    }
    const extra = numbers ? { extra: numbers.extra, type: pickIronCommandType(ironCommandTypeProfile(attacker.actor)) } : null; // #4189: "spirit or void" is the reactor's choice each time
    const marked = await applyIronCommandExtraDamage(reactor, attacker, ctx.item, extra);
    const extraType = extra?.type ?? "spirit";
    notes.push(
      marked
        ? `${reactor.name}'s Strikes against ${attacker.name} deal ${extra ? `${extra.extra} ` : ""}extra ${extraType} damage until the end of their next turn.`
        : `The extra ${extraType} damage effect could not be applied -- apply the extra damage manually.`,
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
        await t.actor.applyDamage({ damage: roll, token: t.token }); // dmg-reaction: counter Electric Reflexes damage; no re-entry
        await seam.applyDefeatIfReducedToZero(t);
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
      damageAmounts: damageAmountsOf(damageRoll), // #3336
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
 * #931: Shield Block against a player's Strike damage -- `"block"` (used
 * automatically: GM-less run), `"deferred"` (a GM-confirm card holds the
 * damage) or `"none"`. Never throws.
 */
async function resolvePlayerShieldBlock(combat, message, attacker, target) {
  try {
    const options = collectDefensiveReactionOptions(combat, target, attacker, "damageIncoming", {
      incomingDamage: Number(message.rolls?.[0]?.total ?? 0),
      damageTypes: damageRollTypes(message.rolls?.[0]),
      damageAmounts: damageAmountsOf(message.rolls?.[0]), // #3336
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
 * #1188: before a chosen Drain Soul / Trap Soul / Soul Feeding (#2144) candidate spends anything,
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
    if (policy === "hide" || !descriptor || !SOUL_CONFIRM_FAMILIES.includes(descriptor.family)) {
      await excludeSoulPair(combat, combatant.id, candidate);
      return { excluded: true };
    }
    const targetName = target.name ?? target.actor?.name ?? target.id;
    const { params } = descriptor;
    const stakes = buildSoulStakesText({
      family: descriptor.family, target: targetName, dc: params.dc,
      dying: conditionValue(target.actor, "dying"), doomed: conditionValue(target.actor, "doomed"),
      doomedByDegree: params.doomedByDegree, restrictRank: params.restrictRank, drained: params.drained,
      dyingIncrease: params.dyingIncrease, healFormula: params.healFormula, // #2144
    });
    const confirmId = foundry.utils.randomID();
    try {
      await updatePendingReactionMap(
        combat,
        confirmId,
        soulConfirmRecord({
          abilitySlug: candidate.slug, actorId: combatant.id, targetId: candidate.targetId, candidateId: candidate.id,
          round: combat.round, turn: combat.turn, timeoutS: soulTimeoutNow(), now: Date.now(), rationale, meta, family: descriptor.family,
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
    seam.armAgentTimeout(combat, combatant);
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

/** #1104: what resolveForcedMoveHazards needs from this combat and scene. */
function forcedMoveHazardDeps(combat) {
  return {
    dropOffs: (scene) => {
      const list = scene?.getFlag?.(MODULE_ID, "dropOffs");
      return Array.isArray(list) ? list.filter((d) => Number.isFinite(d?.gx) && Number.isFinite(d?.gy) && Number.isFinite(d?.feet)) : [];
    },
    isHazardousCell: (cell, member) => hazardousRegionAt(combat, cell, member),
    untriggeredTrapsAt: (cell, member) => untriggeredTrapNamesAt(combat, cell, member ?? { token: { width: 1, height: 1, x: 0, y: 0 } }),
    isPartyActor: (actor) => !!actor && (globalThis.game?.actors?.party?.members ?? []).some((m) => m.id === actor.id),
    applyFall: (target, fall) => applyFallToCombatant(combat, target, fall),
    fallReduction: (target) => catFallReduction(target.actor), // #2592
    landingReduction: (target, cell, feet) => softLandingReduction(landingKindsAtCell(combat?.scene, cell, Math.max(0, (Number(target?.token?.elevation) || 0) - feet))), // #4243
  };
}

/**
 * #1104/#1868: applies a fall `{ damage, damageType, prone }` (area-move.mjs's `fallDamage`) to a
 * combatant: the damage through the system's applyDamage, the normal defeat step when it drops, and
 * Prone through the condition-reaction path. Shared by forced-move drop-offs and carry releases.
 */
export async function applyFallToCombatant(combat, target, fall) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(`${fall.damage}[${fall.damageType}]`);
  await roll.evaluate();
  await target.actor.applyDamage({ damage: roll, token: target.token }); // dmg-reaction: environment fall damage
  await seam.applyDefeatIfReducedToZero(target);
  if (fall.prone) await applyConditionWithReactions(combat, target, { slug: "prone", value: null, durationSeconds: null });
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

/** #987: a `forcedMove` save outcome (push, pull, or #1104 orbit N feet from
 * or around the acting creature). Reports the distance actually moved; a
 * blocked move is reported, not an error. #1104: after ANY forced move the
 * creature's path is checked for falls and hazards (area-move.mjs's
 * resolveForcedMoveHazards); where there are none the move is plain movement
 * and the text is unchanged. */
export async function executeForcedMoveOutcome(combat, combatant, target, effect) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  let text;
  let steps = [];
  if (effect.op === "orbit") {
    const direction = effect.direction === "counterclockwise" ? "counterclockwise" : "clockwise";
    const orbited = await orbitTokenAround(combat, combatant, target, effect.feet, direction);
    steps = orbited.steps;
    const why = orbited.stoppedBy ? ` (${orbited.stoppedBy})` : "";
    text =
      orbited.moved === 0
        ? `moved 0 of ${effect.feet} ft${why || " (blocked)"}`
        : `moved ${orbited.moved} of ${effect.feet} ft ${direction}${why}`;
  } else if (effect.op === "push" && effect.straight) {
    // #1104: a straight "directly away" push (Hurricane Blast).
    const pushed = await pushTokenStraight(combat, combatant, target, effect.feet);
    steps = pushed.steps;
    const why = pushed.stoppedBy ? ` (${pushed.stoppedBy})` : "";
    text = pushed.movedFeet === 0 ? `pushed 0 of ${effect.feet} ft${why || " (blocked)"}` : `pushed ${pushed.movedFeet} of ${effect.feet} ft${why}`;
  } else {
    const squares = Math.floor(effect.feet / gridFeet);
    const before = tokenCell(target.token, gridSize);
    if (effect.op === "pull") steps = (await pullTokenTowardWithSteps(combat, combatant, target, squares)).steps;
    else steps = await pushTokenAwayWithSteps(combat, combatant, target, squares);
    const after = tokenCell(target.token, gridSize);
    const movedFeet = Math.max(Math.abs(after.gx - before.gx), Math.abs(after.gy - before.gy)) * gridFeet;
    const verb = effect.op === "pull" ? "pulled" : "pushed";
    text = movedFeet === 0 ? `${verb} 0 of ${effect.feet} ft (blocked)` : `${verb} ${movedFeet} of ${effect.feet} ft`;
  }
  const notes = await resolveForcedMoveHazards(combat, target, steps, forcedMoveHazardDeps(combat));
  return notes.length ? `${text}; ${notes.join(" ")}` : text;
}

/** Saves/conditions the module is driving itself right now (it rolled, or is
 * applying, them): the system-owned handlers below ignore these, since the
 * module-owned path already offered the reactions. */
// #2728: the two depth counters live in combat-state.mjs (enter/leave accessors).
/** #963: whether the module itself is applying a condition right now (the
 * interception layer must not negate a module-owned application). */
export const isModuleApplyingCondition = () => isModuleConditionApplying();
/** #1035: whether the module is rolling a save itself right now (the
 * `Check.roll` reroll interception must leave those to applySaveReactions). */
export const isModuleRollingSave = () => isModuleSaveRolling();

/** #960: a function that rolls `saver`'s save again (Cat's Luck, Shift Fate,
 * Distracting Frolic) -- a real, visible chat message, never a silent swap.
 * `rollArgs` carries the original roll's origin / options when it had any.
 * Returns `{ total, natural, outcome }` or null when it cannot be rolled. */
function saveRerollFor(saver, saveSlug, dc, rollArgs = {}) {
  // #2289: `bonus` is a row's reroll bonus (Grit and Tenacity's +2 circumstance); the other rerolls roll plainly.
  return async (bonus = null) => {
    const statistic = saver?.actor?.saves?.[saveSlug];
    if (!statistic) return null;
    enterModuleSaveRoll();
    try {
      const roll = await rollStatisticForActor(saver.actor, `save:${saveSlug}`, { dc: { value: dc }, createMessage: true, skipDialog: true, ...rollArgs, ...gritRerollArgs(bonus) }); // #2863
      const summary = summarizeSaveRoll(roll);
      return summary.outcome ? summary : null;
    } catch (err) {
      console.error(`${MODULE_ID} | #960: re-rolling ${saver?.name}'s ${saveSlug} save failed:`, err?.message ?? err);
      return null;
    } finally {
      leaveModuleSaveRoll();
    }
  };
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
  dc = controlDc(combat, caster, target, dc); // #2340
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
      (await seam.interceptSpellCasting(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, caster, [target], options.spell, dc, {
        requiresSave: true,
        autoRedirect: false,
        tradition: options.tradition,
      }));
    if (intercepted.cancelledCasting || intercepted.cancelledFor.has(target.id)) return "criticalSuccess";
  }
  await guidedByTheStarsBeforeSave(caster, target, saveSlug, combat); // #4104: the second save funnel (every spell, breath and burst save); #3319 hooked only rollNpcAbilitySaveDetailed
  let roll;
  enterModuleSaveRoll();
  try {
    // #1452: a Reflex save against an area effect carries `area-effect` (what
    // Effect: Cover's reflex modifier is predicated on) and gets standard /
    // greater cover from the area's origin. No `area` -> exactly the old roll.
    const areaSave = options.area && saveSlug === "reflex";
    const areaOptions = areaEffectOptionsFor({ item: options.spell, area: options.area, save: saveSlug }); // #4005: every save type, not only Reflex
    const rollArgs = areaOptions.length
      ? { dc: { value: dc }, createMessage: true, extraRollOptions: areaOptions, ...(options.modifiers?.length ? { modifiers: options.modifiers } : {}) } // #3650: a per-target modifier (Reflective Arrows' bright-light penalty)
      : { dc: { value: dc }, createMessage: true, ...(options.modifiers?.length ? { modifiers: options.modifiers } : {}) };
    roll = areaSave
      ? await withSaveCover(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, options.area, target, () => rollStatisticForActor(target.actor, `save:${saveSlug}`, rollArgs)) // #2863
      : await rollStatisticForActor(target.actor, `save:${saveSlug}`, rollArgs);
  } finally {
    leaveModuleSaveRoll();
  }
  const outcome = outcomeOfRoll(roll); // #2863: a relayed roll is read by its own card id, a local one by the newest message as before
  if (!outcome) return outcome;
  const summary = summarizeSaveRoll(roll);
  const traits = options.traits ?? options.spell?.system?.traits?.value ?? [];
  const finalOutcome = await applySaveReactions(combat ?? caster?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc,
    saveSlug,
    traits,
    owned: true,
    spell: options.spell ? { name: options.spell.name, rank: castRank(options.spell), casterName: caster?.name } : null,
  });
  // #2590: Panic the Dead rides the final outcome of a Heal save (panic-the-dead-hooks.mjs; never throws).
  if (options.spell) await panicAfterAiSave(combat ?? caster?.combat ?? null, caster, target, options.spell, finalOutcome);
  return finalOutcome;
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
    if (!isActiveGmClient() || isModuleSaveRolling()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "saving-throw" || !context.outcome) return;
    if (message.id && handledSaveMessages.has(message.id)) return;
    // #1035: a reroll reaction already shaped this card before it existed.
    if (message.flags?.[MODULE_ID]?.saveRerollReaction || message.flags?.[MODULE_ID]?.unveilSecretReveal) return;
    // #1392: the interception layer already corrected this card before it existed.
    if (message.flags?.[MODULE_ID]?.saveReactionIntercept) return;
    const found = findCombatantForSpeaker(message.speaker) // #3135: no speaker.token on an unlinked actor's save;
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
  enterModuleCondition();
  try {
    // #1784: a condition that carries a `sourceFamily` is also flagged with the applying creature's
    // actor id, so a later use can tell "drained by THIS creature's gaze" from another Drained.
    const tagged = condition.sourceFamily && source?.actor?.id ? { ...condition, sourceActorId: source.actor.id } : condition;
    const applied = await applyNpcAbilityCondition(target.actor, tagged);
    await recordExpiryOutsideCombat(combat, target, tagged, applied, { source: source?.name ?? null }); // #2727: no combat holds the target: the actor store ends it on the world clock
    return applied;
  } finally {
    leaveModuleCondition();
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
    if (!isActiveGmClient() || isModuleConditionApplying()) return;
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

/** #2127: what mist-escape-runtime.mjs takes by injection: Turn to Mist through the prose executor, the form end, the defeat, the clock. */
export function mistEscapeDeps() {
  return {
    turnToMist: async (combat, combatant) => {
      const deps = await proseDeps();
      const item = deps.actorActionItems(combatant.actor).find((i) => /^Turn to Mist\b/i.test(i.name ?? ""));
      const entry = item ? matchProseEntry(deps.table, item).entry : null;
      if (!entry) return false;
      const out = await executeNpcProseCandidate(combat, combatant, { family: "prose", itemId: item.id, entryKey: entry.key, mode: "on" }, deps);
      return out?.performed === true;
    },
    endForm: async (actor, reason) => endForm(actor, await proseDeps(), { reason }),
    defeat: (combatant) => seam.applyDefeatIfReducedToZero(combatant),
    now: () => game.time?.worldTime ?? 0,
    announce: (html) => ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML?.(html) ?? html}</p>` }),
  };
}

let coverFallbackLogged = false;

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
      const result = coverBetween({ ...input, attacker: { ...input.attacker, pointOrigin: true }, forRoll: "save" }); // #4333: the burst's origin is a point with no size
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

/** #2175: the module's combat helpers fated-duel-feat.mjs takes through its deps bag (it imports nothing from this file). */
function fatedDuelDeps() {
  return {
    opponents: combatantTargets,
    resolveOpponent: resolveOpponentForTurn,
    pwol: () => globalThis.game?.pf2e?.settings?.variants?.pwol?.enabled === true,
    makeModifier: globalThis.game?.pf2e?.Modifier ? (o) => new game.pf2e.Modifier(o) : undefined,
    demoralize: async (combat, duelist, opponent, { modifiers }) => {
      if (immuneToDemoralize(opponent.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, duelist.id, opponent.id)) return { status: "immune" };
      const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", duelist, opponent, { modifiers }));
      if (!outcome) return { status: "noResult" };
      return { status: "rolled", outcome, text: await applyManeuverOutcome("demoralize", combat, duelist, opponent, outcome, MANEUVER_DEFS.demoralize?.skill) };
    },
  };
}

/** #2691: the injected steps of Terrifying Charge's free Demoralize (demoralize-on-hit.mjs): the existing Demoralize check and outcome, no action and no MAP. */
function demoralizeOnHitDeps() {
  return {
    immune: (combat, user, target) => immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, user.id, target.id),
    check: (_combat, user, target) => withDialogsSuppressed(() => runManeuverCheck("demoralize", user, target, {})),
    apply: (combat, user, target, outcome) => applyManeuverOutcome("demoralize", combat, user, target, outcome, MANEUVER_DEFS.demoralize?.skill),
  };
}

/**
 * #1980: Entomb: the Athletics Grapple (the module's own maneuver check at the turn's multiple attack penalty, and the
 * RAW Grapple outcome) on the target of the last Strike. The free action makes an attack-trait check, so it counts
 * toward the turn's MAP (`attacks: 1`). A target that is gone refuses before any check.
 */
async function applyNpcAfterStrikeUse(combat, combatant, item, live) {
  const result = await executeManeuverCandidate(combat, combatant, { slug: "grapple", targetId: live.targetId, skill: "athletics" });
  if (!result) return { performed: false };
  await postNpcSelfUsage(item);
  return { performed: true, attacks: 1, text: `Grapple: ${result.outcome ?? "no check result"}${result.text ? ` (${result.text})` : ""}`, gmNote: result.gmNote ?? null };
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
      applyDefeat: seam.applyDefeatIfReducedToZero,
    });
    if (lines?.length && report) report.equipment = [...(report.equipment ?? []), ...lines];
  } catch (err) {
    console.error(`${MODULE_ID} | #979: passive equipment riders failed:`, err?.message);
  }
}

/** PF2e RAW outcome table for the five basic maneuvers, verbatim from the
 * installed system's lang/action-en.json (see this feature's spec) -- none
 * of the five macros auto-apply their own outcome, so every effect here is
 * applied by hand, mirroring dungeon-strike-riders.mjs's
 * applyConditionOnSuccess precedent. Returns a short description for the
 * GM whisper. */
async function applyManeuverOutcome(slug, combat, combatant, target, outcome, skillUsed = MANEUVER_DEFS[slug]?.skill) {
  // #979: Rust also triggers on a successful Disarm.  #2896: it runs BEFORE the base outcome, so a
  // critical-success Disarm rusts the item while it is still held and only then drops it.
  const rustLines = slug === "disarm"
    ? await applyPassiveEquipmentRiders(combat, combatant, target, outcome, { trigger: "disarm" }).catch(() => [])
    : [];
  const base = await applyBaseManeuverOutcome(slug, combat, combatant, target, outcome);
  // #911: feat riders land after (and never undo) the base RAW outcome.
  const riders = await applyManeuverRiders(combat, combatant, target, slug, outcome, skillUsed);
  riders.push(...rustLines);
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
      await target.actor.applyDamage({ damage: roll, token: target.token }); // dmg-reaction: counter a maneuver outcome rider
      await seam.applyDefeatIfReducedToZero(target);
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
      await recordGrab(combat, combatant, target, { condition: "restrained" });
      return "target is Restrained";
    }
    if (outcome === "success") {
      await target.actor.increaseCondition("grabbed");
      await recordGrab(combat, combatant, target, { condition: "grabbed" });
      return "target is Grabbed";
    }
  } else if (slug === "disarm") {
    if (outcome === "criticalSuccess") {
      const item = await dropHeldItem(target.actor);
      return item ? `${item.name} falls to the ground` : "target holds nothing to drop";
    }
    if (outcome === "success") {
      const effect = await fromUuid("Compendium.pf2e.other-effects.Item.PuDS0DEq0CnaSIFV");
      if (effect) await createCopiesOnEachSegment(target, effect.toObject()); // #3489: every segment of a troop target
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
        await target.actor.applyDamage({ damage: roll, token: target.token }); // dmg-reaction: counter a maneuver rider
        await seam.applyDefeatIfReducedToZero(target);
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
  const targetWasProne = actorHasCondition(target.actor, "prone"); // #2833: read BEFORE the outcome applies Prone
  const result = await applyManeuverOutcome(
    candidate.slug,
    combat,
    combatant,
    target,
    outcome,
    candidate.skill ?? MANEUVER_DEFS[candidate.slug]?.skill,
  );
  return { outcome, text: result, targetWasProne };
}

/**
 * #1760: applies a reviewed marked-target entry (npc-marked-target-apply.mjs orders the steps; this builds its
 * Foundry-touching deps). The caster's effect is created the way executeTargetedSelfEffectFeat creates a
 * character's mark (TokenMark bound to the foe's token, origin context, `agentSelfEffect` + `markTargetTokenUuid`
 * so removeMarksTargeting ends it when the foe is defeated or leaves and combat end sweeps it), plus the family's
 * own `markedBy` / `markCasterId` flags that tell this ability's marks apart. `live` is a `markedTargetCandidates` item.
 */
async function applyNpcMarkedTarget(combat, combatant, item, { entry, target, audience = [] }) {
  // The effect `effectUuid` bound to the foe's token on `recipient` (the caster or an ally); null when refused.
  const createFor = (recipient, effectUuid) => createNpcMarkEffect(combatant, item, recipient, target, {
    effectUuid, markSlug: entry.markSlug, ticket: "#1760", flags: { [MARKED_BY_FLAG]: entry.abilitySlug, [MARK_CASTER_FLAG]: combatant.id },
  });
  const deps = {
    createMark: () => createFor(combatant, entry.casterEffectUuid),
    createAllyMark: (ally) => createFor(ally, entry.allyEffect.uuid),
    // This ability's earlier marks by this caster on the caster and on every combatant (a former audience), but
    // not the ones just created and not a mark on this same foe (an ally already marked on it is kept).
    priorMarkIds: (newIds) => {
      const refs = [];
      for (const holder of combat.combatants) {
        if (!holder.actor) continue;
        for (const e of markEffectsToRemove(holder.actor.itemTypes?.effect ?? [], entry.abilitySlug, combatant.id)) {
          if (!newIds.includes(e.id) && e.flags?.[MODULE_ID]?.markTargetTokenUuid !== target.token?.uuid) refs.push({ actor: holder.actor, id: e.id });
        }
      }
      return refs;
    },
    removeEffects: async (refs) => {
      const byActor = new Map();
      for (const { actor: holder, id } of refs) byActor.set(holder, [...(byActor.get(holder) ?? []), id]);
      for (const [holder, ids] of byActor) await holder.deleteEmbeddedDocuments("Item", ids);
    },
    demoralize: async () => {
      if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return { status: "immune" };
      const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
      if (!outcome) return { status: "none" };
      const text = await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill);
      return { status: "done", text: `${outcome} (${text})` };
    },
  };
  return applyMarkedTarget({ combatant, item, entry, foe: target, allies: audience }, deps);
}

/** Depth counter: a summon sweep's own deletions fire updateCombat (the turn
 * index shifts); module.mjs's hook ignores those while this is above 0 so the
 * current combatant isn't handed a second turn. */
let summonRemovalDepth = 0;
export function isSummonRemovalRunning() {
  return summonRemovalDepth > 0;
}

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
    // #1648: active GM only (updateCombat/updateCombatant fire on every GM client).
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM) || !isModuleCombat(combat)) return;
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
    // #1648: active GM only (updateCombatant fires on every GM client).
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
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
        disposition: sideCombatant(combat, combatant).token?.disposition ?? -1, // #3289
        summonerCombatantId: combatant.id,
        summonerActorUuid: combatant.actor.uuid ?? null,
        itemId: item.id,
        kind: "creature",
        expiresAtWorldTime: duration.seconds ? worldTime + duration.seconds : null,
        persistsUntil: duration.persistsUntil,
        summonerInitiative: typeof combatant.initiative === "number" ? combatant.initiative : null,
        accept: forbiddenSpotAccept(combat, combatant.token), // #1843: never beside the summoner inside a forbidden zone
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
        disposition: sideCombatant(combat, combatant).token?.disposition ?? -1, // #3289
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

/** #983: executes a dismissSummon candidate (free): the summoner's summons
 * of that ability are removed. */
export async function executeDismissSummonCandidate(combat, combatant, candidate) {
  const targets = summonsOfItem(combat, combatant.id, candidate.itemId);
  if (!targets.length) return { performed: false };
  const names = await removeSummonedCombatants(combat, targets);
  await announceSummon(combat, `<p><strong>${escHtml(combatant.name)}</strong> dismisses ${escHtml(names.join(", "))}.</p>`);
  return { performed: true, text: `dismissed ${names.join(", ")}`, tone: "neutral", attacks: 0 };
}

/** #2317: the core collaborators rocketing-strafe-pistol.mjs gets (it never imports this file, #2388). */
const PISTOL_CORE = Object.freeze({ actorActionItems, npcMoveDescriptorFor, actionItemSlug, isAbilityRecharged, featGatingTraits, moverSpeedsOf, npcMoveBudget, planNpcMove, npcMoveStrikeActions, chebyshevSquares });

/** #2277: the core collaborators ostentatious-reload.mjs gets (it never imports this file, #2388). */
const OSTENTATIOUS_RELOAD_CORE = Object.freeze({ reloadOneInteract });

const CONSUME_SOUL_CORE = Object.freeze({ detectableOpponents, pf2eDistanceFeet, npcStrikeActions, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, applyNpcSelfHeal, postNpcSelfUsage }); // #2832

const MARK_HOST = Object.freeze({ createMark: createNpcMarkEffect }); // #3268

/** #2130: the core collaborators change-characters.mjs gets (it never imports this file, #2388). */
const CHANGE_CHARACTERS_CORE = Object.freeze({ isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, getAgentTurnState, maxActions: MAX_ACTIONS_PER_TURN, postPublicChat, whisperGmContent });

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

/** #1608: rollNpcAbilitySave's body, returning `{ outcome, rolled?, reflexMod?,
 * skillMod? }` (or null when there is no such statistic). `rolled` is only set
 * for a `descriptor.alternativeCheck` ability ("reflex" | "acrobatics"), so the
 * caller can name the statistic on the result card. Every other descriptor
 * rolls exactly as before. */
export async function rollNpcAbilitySaveDetailed(combatant, target, item, descriptor) {
  const alt = descriptor.alternativeCheck ?? null;
  let statistic = target.actor?.saves?.[descriptor.save];
  let statisticSlug = `save:${descriptor.save}`; // #2863: names the statistic for rollStatisticForActor
  let chosen = null;
  let chosenSlug = descriptor.save;
  if (alt) {
    const skillStat = target.actor?.skills?.[alt.skill] ?? null;
    if (!statistic && !skillStat) return null;
    const reflexMod = statisticModifier(statistic);
    const skillMod = statisticModifier(skillStat);
    chosen = { reflexMod, skillMod };
    if (!statistic || (skillStat && pickAlternativeCheck({ reflexMod, skillMod }) === "skill")) {
      statistic = skillStat;
      statisticSlug = `skill:${alt.skill}`;
      chosenSlug = alt.skill;
    } else {
      chosenSlug = alt.save;
    }
    chosen.rolled = chosenSlug;
  }
  if (!statistic) return null;
  const actionTraits = globalThis.CONFIG?.PF2E?.actionTraits ?? {};
  // #1452: a Reflex save with `descriptor.area` is an area-effect save that
  // gets standard/greater cover from the area's origin (withSaveCover).
  // #1608: cover applies to the Reflex save only, never to an Acrobatics check.
  const areaSave = !!descriptor.area && chosenSlug === "reflex";
  const extraRollOptions = [
    ...new Set([
      ...descriptor.traits,
      ...descriptor.traits.filter((t) => t in actionTraits).map((t) => `item:trait:${t}`),
      ...descriptor.rollOptions,
      // #4005: every save type; an Acrobatics-style substitute check is not a save (#1452 pin), and cover below stays Reflex-only
      ...(["fortitude", "reflex", "will"].includes(chosenSlug)
        ? areaEffectOptionsFor({ item, area: descriptor.area, save: chosenSlug })
        : []),
    ]),
  ];
  await guidedByTheStarsBeforeSave(combatant, target, chosenSlug); // #3319
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(undefined), NPC_ABILITY_SAVE_TIMEOUT_MS + relayWaitMs(target.actor)); // #2863: a roll waiting on its owner outlasts the plain timeout
  });
  const rollArgs = { origin: combatant.actor, item, extraRollOptions };
  let outcome;
  let roll;
  enterModuleSaveRoll();
  try {
    const doRoll = () =>
      rollStatisticForActor(target.actor, statisticSlug, {
        dc: { value: descriptor.dc },
        origin: rollArgs.origin,
        item,
        extraRollOptions,
        skipDialog: true,
        createMessage: true,
      }); // #2863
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
    leaveModuleSaveRoll();
  }
  if (!outcome) return { outcome, ...(chosen ?? {}) };
  // #960: offer the saveRolled reactions; the adjusted outcome is what the
  // caller applies.
  const summary = summarizeSaveRoll(roll);
  const adjusted = await applySaveReactions(combatant?.combat ?? target?.combat ?? globalThis.game?.combat ?? null, target, {
    outcome,
    total: summary.total,
    natural: summary.natural,
    dc: descriptor.dc,
    saveSlug: chosenSlug,
    traits: extraRollOptions,
    reroll: saveRerollFor(target, chosenSlug, descriptor.dc, rollArgs),
  });
  return { outcome: adjusted, ...(chosen ?? {}) };
}

// Moved names the core still uses but did not export (it imports them back):
export { resolveCombat, resolveDarknessReactions, executeIronCommand, resolvePlayerShieldBlock, answerSaveReaction, CONSUME_SOUL_CORE, CHANGE_CHARACTERS_CORE, resolveDarknessAfterWalk, crumbleAtDamageSeam, applyOtherTriggeredReactions, resolveShieldBlockForHit, runPassiveEquipmentRiders, fatedDuelDeps, PISTOL_CORE, demoralizeOnHitDeps, executeStrikeWithOnHit, applyNpcAfterStrikeUse, applyNpcMarkedTarget, MARK_HOST, applyManeuverOutcome, executeManeuverCandidate, runKineticJunctionStep, OSTENTATIOUS_RELOAD_CORE };
