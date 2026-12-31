/**
 * #2728 PR 9 of the recursive-group series: layer 24 of scripts/dungeon-combat.mjs, moved here verbatim -- the NPC abilities:
 * the targeted-action and spellstrike-support feats, the marked area-spell casts, the NPC drain / soul-feeding / trap-soul / own-state /
 * grab-save abilities, the two-strike and pleroma *_CORE host tables, and executeNpcAbilityCandidate.
 * No recursive-group seam function lives here (all eight registerSeam calls stay in the core).
 * Everything below depends only on non-core modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the seam functions only as `seam.*`.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { onceRoll } from "./area-damage-once.mjs"; // #4485
import { nearestSquares, anySegmentSees } from "./troop-reach.mjs"; // #4441
import { hazardHasNoHp } from "./hazard-hp.mjs"; // #4228
import { withModuleRoll } from "./module-roll-marker.mjs"; // #2543
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
import { initAgentTurnState, MANEUVER_DEFS } from "./agent-candidates.mjs";
import { evaluateRandomTableRoll, announceRandomTableRoll } from "./npc-random-table.mjs";
import { evaluatePriorState, pickBlock, collectGmNotes, resolveBlockDurations, oncePerTurnGuard, roundGuard, resolveImmuneUntil, runCounteractStep } from "./aura-linked-save.mjs";
import { parseSaveAbility, npcAbilityExcludesTarget, descriptorForShape } from "./npc-ability-parse.mjs";
import { entrySlug, recordLockout as recordHealLockout, spendCounter } from "./npc-heal-records.mjs"; // #1935
import { applyOwnState } from "./npc-own-state-apply.mjs"; // #1686
import { applyDrain, grantDrainEffect } from "./npc-drain-apply.mjs"; // #1684
import { revealForFrighten } from "./natural-invisibility.mjs"; // #2874
import { applyGrabSave } from "./npc-grab-save-apply.mjs"; // #2023
import { smotheringGraspDeps } from "./smothering-grasp-live.mjs"; // #2371
import { mortalReflectionDeps } from "./mortal-reflection-live.mjs"; // #2372
import { applyBloodDrain, targetHasTrait } from "./npc-blood-drain-apply.mjs"; // #2367
import { applyDrainVariant } from "./npc-drain-variants-apply.mjs"; // #2369
import { VARIANT_ABILITIES } from "./npc-drain-variants.mjs"; // #2369
import { persistentDamageTaken } from "./persistent-damage-taken.mjs"; // #2368
import { afterAttachedDrain } from "./attach-rider.mjs"; // #2738
import { applyUntilHealed, untilHealedSource } from "./until-healed.mjs"; // #2367
import { drainRiderDeps } from "./drain-blood-riders.mjs"; // #2746
import { breathDamageType, readEruption } from "./npc-fire-abilities.mjs"; // #1591
import { immuneToCriticalHits } from "./npc-move-trailing.mjs";
import { readTrapSoulGems, useTrapSoulGem } from "./npc-dying-abilities.mjs";
import { isPcDead, writePcCorpseRecords } from "./pc-corpses.mjs";
import { writeCorpseRecord, readCorpseRecord } from "./corpses.mjs";
import { dropKeptDamageSource } from "./npc-trigger-abilities.mjs"; // #4512
import { immunitySourceKey, withImmunityEntry } from "./npc-ability-immunity-record.mjs";
import { createTimedEffectFromRules, startSuffocating } from "./save-outcome-effects.mjs";
import { resolveSuffocationRoll } from "./save-outcome-hooks.mjs";
import { readSustaining, recordSustaining, isImmuneToAbility, sustainFlags } from "./sustained-effects.mjs";
import { appendWastedActions, TRACKER_ID } from "./action-tracker-log.mjs";
import { applyPersistentNow, applyPersistentAmount, persistentAmountNow } from "./persistent-now.mjs"; // #3600
import { applyExposure } from "./afflictions.mjs";
import { getAbilityMemory, setAbilityMemory } from "./ability-memory.mjs";
import { coverBetween } from "./cover-calc.mjs";
import { playSpellSaveSound, playAttackSpellSound } from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import { currentGrabTargets } from "./dungeon-strike-riders.mjs";
import { drawAndApplyCriticalCard, criticalCardKindFor } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { PISTOL_TWIRL_STEP } from "./feat-action-overrides.mjs";
import { COVER_FIRE_ROUND_FLAG, coverFireSpent, duckAcBonus, duckAcEffectSource, gunslingerAttackBonus, rangedPenaltyEffectSource } from "./cover-fire.mjs"; // #1878
import { placeSpellRegion } from "./spell-region.mjs"; // #2115
import { withBondedGuardians } from "./guardian-defenses.mjs"; // #2360
import { executeMaelstromFlow } from "./maelstrom-flow.mjs"; // #2242
import { findMagusFeat } from "./spellstrike.mjs";
import { leapReachFeet } from "./leap-move.mjs"; // #1880
import { twinShotPair, HEADSHOT_IMMUNITY_SECONDS, HEADSHOT_MEMORY_FLAG, headshotMemoryFromFlag, ammoLoaded, handsOf, isRangedFirearm, maxRangeFeet, rangeIncrementFeet, reloadingStrikeSetups, wieldedWeapons } from "./firearm-state.mjs";
import { isSpellstrikeCharged, recordSpellstrikeCharge } from "./agent-feature-state.mjs";
import { parseTargetedFeat, summarizeTargetedFeat } from "./feat-action-shapes.mjs";
import { shapeDamageRoll } from "./chaotic-spell.mjs"; // #2163
import { mythicSpendLevels } from "./feat-action-allowlist.mjs";
import { mythicPoints } from "./mythic-points.mjs";
import { isSelfSequence } from "./sacred-defense.mjs"; // #3338
import { resolveFeatDC } from "./feat-action-sequences.mjs";
import { rollForActor } from "./roll-for-actor.mjs"; // #2863
import { isHitOutcome } from "./npc-reactions.mjs";
import { isUnarmedMeleeStrike } from "./flurry-of-blows-logic.mjs"; // #1718
import { executeThreeRangedStrikes, threeRangedStrikesOffered } from "./combat-three-ranged-strikes.mjs"; // #1754
import { executeShotFeat } from "./gunslinger-shot-feats.mjs"; // #2285
import { executePenetratingFire } from "./penetrating-fire.mjs"; // #2283
import { executePairedShots } from "./paired-shots.mjs"; // #2276
import { executeBlastTackle, executeSiegebreaker } from "./siegebreaker.mjs"; // #2284
import { executeCalledShot } from "./called-shot.mjs"; // #2281
import { executeTrickShot } from "./trick-shot.mjs"; // #2251
import { executeOstentatiousReload } from "./ostentatious-reload.mjs"; // #2277
import { RELOAD_COMPOSITION_KINDS, executeReloadCompositionFeat } from "./reload-composition-feats.mjs"; // #3164
import { RECHARGE_FEAT_KINDS, executeRechargeFeat } from "./spellstrike-recharge-feats.mjs"; // #3165
import { createOnEachSegment, createCopiesOnEachSegment, deleteOnEachSegment } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { troopConditionValueOf } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { MODULE_ID, postPublicChat, combatantAllies, REACH_EPSILON, actionItemSlug, actorActionItems, actorHasCondition, heldItemsOf, actorLevelOf, conditionValue, strikeUsable, spendFirearmRound, TARGETED_ACTION_VOCABULARY_CAP, kineticImpulseRequirementsHold, CASCADING_RAY_RANGE_FEET, headshotTargetOk, trainedInDeception, pistolTwirlWeapon, reloadsWithOneInteract, mythicSpendSummary, MELEE_REACH_SQUARES, drawHitCardMultiplier, swallowDamageFormula, isAirborne, strikeTone, SAVE_OUTCOME_TEXT, explicitModifier, carryBypass, findFeatItem, applyNpcSelfHeal, writeLargerTempHp, rollSkillAgainstDc, SOUL_DRAINED_FLAG, DYING_DEATH_VALUE, ordinal, SOUL_TRAPPED_FLAG, grabbedLivingTarget, ownStateHealBlocked, spendTargetedFeatUse, CASCADING_RAY_ENERGY, spellstrikeRayRank, HIT_TONES, describeAlternativeRoll, abilityRequiresHold, roundUseKey, planRaise, rollDiceTotal, escalatedDegree, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { combatantsSee, isModuleCombat, lightFlatCheckMisses, combatantOpponents, chebyshevSquares, pf2eDistanceFeet, actionReachSquares, setAbilityRecharge, getDemoralizeImmunityUntil, immuneToDemoralize, featGatingTraits, targetedActionUsable, senseTraitAgainst, targetEffectMarkedTokens, readyMeleeStrikeActions, hasLineOfSight, applyBestiaryEffect, strikeResultText, runManeuverCheck, attackedOrCastThisTurn, getNpcAbilityImmunityUntil, recordNpcAbilityExpiry, agentSelfEffectSource, raiseDoomed, announceAndWhisper, executeMythicSpendFeat, reloadOneInteract, claimRaisedCondition, resolveItemDestruction, buildSustainingEntry } from "./combat-leaves.mjs"; // #2388
import { isAbilityRecharged, resolveDyingTargets, unarmedStrikeActionFor, targetedStrikeActionFor, getAgentTurnState, setAgentTurnState, saveAreaFor, creaturesInShapeAt, emanationGeometryNote, shapeGeometryNote, setNpcAbilityImmunityUntil, setNpcAbilityTurnImmunity, isOpponentTarget, executeTargetEffectFeat, applyNpcAbilityCondition } from "./combat-leaves-2.mjs"; // #2388
import { segmentLabel } from "./troop-segments.mjs"; // #4383
import { fanOutSegments } from "./troop-area-fanout.mjs"; // #4383: one save per caught troop segment
import { areaCaughtViews } from "./troop-area-caught.mjs"; // #4383
import { detectableOpponents, sequenceVocabularyEntries, featureContextFor, otherCombatantFootprints, walkLeapMove, coverInputFor, npcStrikeActions, forcedMoveDepsFor } from "./combat-leaves-3.mjs"; // #2388
import { resolveOpponentForTurn, resolveAttackTargetForTurn, askCoverFireDuck, planLeapMove, multiStrikeVariantActions, ownStateRequirementsHold, spellstrikeFeatNow, executeMagusAnalysis, gunslingerFeatNow, pushReportingObstacle } from "./combat-leaves-4.mjs"; // #2388
import { combatantTokenIds } from "./troop-combatants.mjs"; // #3495
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { applyConditionWithReactions, rollNpcAbilitySaveDetailed, rollSaveWithReactions, resolvePlayerShieldBlock, applyManeuverOutcome, runKineticJunctionStep, OSTENTATIOUS_RELOAD_CORE } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, afflictionDeps, applyNpcAbilityDegree, CHAOTIC_CORE } from "./combat-ability-reactions.mjs"; // #2728 PR 4
import { applyBasicSaveDamage, applyRedirectedSpell, castSpellEntry, applyAuraBasicDamage } from "./combat-spell-executors.mjs"; // #2728 PR 5
import { interceptSpellCasting, rollAndApplyStrikeAtVariant, TRICK_SHOT_CORE, npcStrikeSeries, executeTargetedStrikeFeat, RELOAD_COMPOSITION_CORE, executeMisfireFeat, SHOT_FEAT_CORE, CALLED_SHOT_CORE } from "./combat-strike-reactions.mjs"; // #2728 PR 6
import { applyDefeatIfReducedToZero, runOtherDeathReactions, stepToward, sequenceStepExecutors, offerReactiveStrikesAgainst, SIEGEBREAKER_CORE } from "./combat-death-and-movement.mjs"; // #2728 PR 7
import { maybeRunDeathReactionAfterSystemDefeat, applyManualStrikeDamage, THREE_RANGED_CORE, rollAndApplyStrikeMarked, RECHARGE_FEAT_CORE, rollAndApplyDamage, castBreathWeaponAndApplyDamage, applyAllHitRider, applyBasicSaveDamagePlusCriticalDeath, applySpellshapeEffects, castTierScalingAreaSpellAndApplySavesMarked, castAutoHitAreaSpellAndApplyDamageMarked, killCombatant, executeTwoUnarmedStrikes, executeSequenceFeat, PENETRATING_FIRE_CORE, PAIRED_SHOTS_CORE, applySelfEffects } from "./combat-strike-executors.mjs"; // #2728 PR 8
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf
import { applyDamageWithResistanceBypass, reactionsSkippedNotice } from "./iwr-bypass-damage.mjs"; // #2023, #3546: Crush Chitin ignores the first 5 of a resistance (#4263: handed to the damage reactions helper)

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
  if ((actor.system?.attributes?.hp?.value ?? 1) > 0) { dropKeptDamageSource(actor.id); return; } // #4512: a healed target keeps no killer note for a later death
  if (hazardHasNoHp(actor)) return; // #4228: a hazard with 0 maximum HP (Blood Drain) is never "reduced to 0": defeating it would skip its routine turn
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
        // #4512: the system's own defeat means the seam's `!isDefeated` branch never ran the OTHER creatures' "died" reactions (Thus Always to Tyrants, Soul Feast, ...): run them
        // here, once per death (the per-round handled key) and never for a corpse hit again (its corpse record is already written); a diff with no HP change is not a damage hit.
        if (combatant.isDefeated && typeof changes?.system?.attributes?.hp?.value === "number" && !readCorpseRecord(combatant.token)) {
          await runOtherDeathReactions(combat, combatant, "died");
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

/** #931: the rest of a player Strike's damage step -- Shield Block (which
 * may itself wait for a GM-confirm card), then the damage application. */
async function continueManualStrikeDamage(combat, message, attacker, target) {
  const shieldBlock = await resolvePlayerShieldBlock(combat, message, attacker, target);
  if (shieldBlock === "deferred") return;
  await applyManualStrikeDamage(combat, message, attacker, target, {
    shieldBlock: shieldBlock === "block",
  });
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
export function computeTargetedActionVocabularyEntries(actor, opponents, turnState, gridDistanceFt = 5, { assumeAura = false, lastEvent = null } = {}) {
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
      if (descriptor.shape === "spellshape" || descriptor.shape === "spellEffectSelf" || descriptor.shape === "conditionSelf" || descriptor.shape === "producePlant" || descriptor.shape === "conflagration") continue; // #1120/#1857/#2167/#2168/#2170: offered by computeSpellshapeEntries / computeElementalTransformationEntries / computeClearAsAirEntries / computeFreshProduceEntries / computeConflagrationEntries
      if (descriptor.shape === "sequence") {
        entries.push(...sequenceVocabularyEntries(actor, item, descriptor, opponents, turnState, gridDistanceFt, lastEvent));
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
        } else if (descriptor.shape === "twoUnarmedStrikes") {
          // #1718: Flurry of Blows needs a ready unarmed melee Strike in reach.
          if (o.hasLineOfSight === false) continue;
          if (!unarmedStrikeActionFor(actor, o.distanceSquares, gridDistanceFt)) continue;
        } else if (descriptor.shape === "threeRangedStrikes") {
          // #1754: Triangle Shot needs the stance and a ready bow in range.
          if (o.hasLineOfSight === false || !threeRangedStrikesOffered(actor, o.distanceSquares, gridDistanceFt, THREE_RANGED_CORE)) continue;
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
            attack: descriptor.shape === "strikePlus" || descriptor.shape === "twoUnarmedStrikes" || descriptor.shape === "threeRangedStrikes",
            effectSummary: k ? mythicSpendSummary(descriptor, o.name, k) : summarizeTargetedFeat(descriptor, o.name),
            ...(descriptor.requires ? { requires: descriptor.requires } : {}),
          });
        }
      }
    } catch (err) {
      console.warn(`#947: skipping unreadable targeted action ${item?.name ?? item?.id}:`, err.message);
    }
  }
  return entries.slice(0, vocabularyCap(TARGETED_ACTION_VOCABULARY_CAP)); // #3082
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
export function rollAndApplyStrike(...args) { return withModuleRoll(() => rollAndApplyStrikeMarked(...args)); } // #2543: the marker for the human-combat-sound hook

/** #1421: rolls the swallow's @Damage formula once and applies it to `target`
 * through the module's damage seam (resistances apply). Returns the total. */
async function rollSwallowDamage(target, damage, flavor, by = null) {
  return rollAndApplyDamage(target, swallowDamageFormula(damage), flavor, by); // #4263: `by` = { combat, combatant: the swallower }; none means plain damage
}

/** #1591: the damage of a `foeAreaDamage` ability to each live foe: one roll per foe through the damage seam, no
 * save. A foe whose damage throws (an immunity the system reports as an error) is noted and skipped; the
 * ability is still spent. */
async function applyNpcFoeAreaDamage(combat, combatant, item, live) {
  const { damage, damageType } = live.descriptor.params;
  try {
    await item.toMessage?.();
  } catch (err) {
    console.warn(`#1591: posting ${item.name}'s usage card failed:`, err.message);
  }
  const hit = [];
  const failed = [];
  // #4485: ONE roll for the whole area (owner ruling), posted once; every foe takes the same total through its own resistances
  const sharedRoll = onceRoll(async () => {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const r = new DamageRollClass(`${damage}[${damageType}]`);
    await r.evaluate();
    await r.toMessage?.({ flavor: item.name });
    return r;
  });
  for (const foe of live.foes) {
    const name = foe.name ?? foe.actor?.name ?? foe.id;
    try {
      await rollAndApplyDamage(foe, `${damage}[${damageType}]`, `${item.name}: ${name}`, { combat, combatant }, sharedRoll);
      hit.push(name);
    } catch (err) {
      console.error(`${MODULE_ID} | #1591: ${item.name} damage to ${name} failed:`, err?.message ?? err);
      failed.push(name);
    }
  }
  const parts = [hit.length ? `${damage} ${damageType} damage to ${hit.join(", ")}` : null, failed.length ? `could not damage ${failed.join(", ")} (apply ${damage} ${damageType} by hand)` : null];
  return { performed: true, text: parts.filter(Boolean).join("; ") };
}

/**
 * #1591: the free use a `moveThenUse` ability makes after its move: the creature's own `thenUse.itemSlug` action
 * (the Totum Font's Elemental Eruption), read by readEruption, its damage type taken from the attunement, against
 * the detectable opponents within its emanation of the NEW position. Opponents only (the shared breath path hits
 * foes), so an ally in the blast is left to the GM; says so in the GM note. A missing item or an unreadable text
 * skips the use with a GM note: the move stands. Never throws.
 */
async function executeFireThenUse(combat, combatant, item, thenUse) {
  const eruption = actorActionItems(combatant.actor).find((i) => actionItemSlug(i) === thenUse.itemSlug);
  const read = eruption ? readEruption(eruption) : null;
  if (!read) return { rider: `no ${thenUse.itemSlug}`, gmNote: `${item.name}: ${thenUse.itemSlug} is missing or its text changed; use it by hand.` };
  try {
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const targets = withBondedGuardians(detectableOpponents(combat, combatant), combat).filter((c) => nearestSquares(combatant, c, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= read.distanceFeet); // #2857: the hidden guardian takes the Eruption with its host // #4441
    const damageType = breathDamageType(eruption, combatant.actor, read.damageType);
    const outcomes = targets.length
      ? await castBreathWeaponAndApplyDamage(combat, combatant, targets, eruption.id, read.formula, damageType, read.save, read.dc, null)
      : [];
    const named = targets.map((t) => t.name ?? t.actor?.name ?? t.id);
    return {
      rider: targets.length ? `${eruption.name}: ${read.formula} ${damageType} (basic ${read.save} DC ${read.dc}) to ${named.join(", ")}` : `${eruption.name}: no creature in range`,
      gmNote: `${eruption.name}: opponents only; apply it by hand to any ally within ${read.distanceFeet} feet.`,
      results: (outcomes ?? []).map((o) => ({ targetId: o.targetId, outcome: o.outcome, text: o.outcome })),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #1591: ${eruption.name} failed:`, err?.message ?? err);
    return { rider: `${eruption.name} failed`, gmNote: `${eruption.name}: failed (${err?.message ?? err}); resolve it by hand.` };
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
    const action = params.limbCaps ? picked[i].action : picked[params.limbMode === "differentEach" ? i : 0];
    const variant = params.mapRule === "deferredIncrease" ? mapIncrement : mapIncrement + records.length;
    const outcome = (await rollAndApplyStrikeAtVariant(combat, combatant, target, action.slug, variant, penalty ? { modifiers: [penalty] } : null)) ?? null;
    records.push({ slug: action.slug, targetId: target.id, outcome });
    const row = results.get(target.id) ?? { targetId: target.id, outcomes: [] };
    row.outcomes.push(outcome);
    results.set(target.id, row);
  }
  const applied = [];
  const gmLines = [];
  if (params.acBonusEffect && records.length) {
    // #1763: Sixfold Flurry -- a circumstance bonus to AC for the Strikes not taken.
    const { baseCount, maxBonus, effectName } = params.acBonusEffect;
    const bonus = Math.min(maxBonus, Math.max(0, baseCount - strikeCount));
    if (bonus > 0) {
      const made = await applyBestiaryEffect(combatant, item, combatant, effectName, { selection: bonus, flags: { [MODULE_ID]: { agentSelfEffect: true } } });
      if (made) applied.push(`+${bonus} AC for 1 round`);
      else gmLines.push(`${effectName} could not be applied -- give ${combatant.name} a +${bonus} circumstance bonus to AC for 1 round by hand`);
    }
  }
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

async function applySaveSpellOutcomeMarked(combatant, target, spell, entry, save, castOptions = null) {
  const targetRef = { document: target.token };
  const dc = entry.statistic?.dc?.value ?? 10;
  const intercepted = await interceptSpellCasting(combatant.combat, combatant, [target], spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
  const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted });
  playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
  let damageRoll = await spell.rollDamage?.({
    target: targetRef,
    outcome,
    createMessage: true,
  });
  damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
  await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { bypass: castOptions?.bypass ?? null, rollOptions: areaDamageOptionsFor({ item: spell }) }); // #1871, #3385
  await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "save" }); // #1120
  await applyRedirectedSpell(combatant, intercepted, spell, save, dc); // #1021
  return outcome;
}

async function castAreaSpellAndApplySavesMarked(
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
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    await placeSpellRegion(combatant.combat?.scene, combatant, spell, areaCtx); // #2115
    const dc = entry.statistic?.dc?.value ?? 10;
    const intercepted = await interceptSpellCasting(combatant.combat, combatant, targets, spell, dc, { autoRedirect: true, tradition: entry.tradition }); // #1021
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    // #4485: ONE damage roll for the cast (owner ruling): the spell's own card, rolled once for the first target; each target's save, scaling and IWR stay its own
    const sharedRoll = onceRoll(async () => {
      let damageRoll = await spell.rollDamage?.({
        target: { document: targets[0]?.token },
        createMessage: true,
      });
      return damageRoll;
    });
    for (const target of targets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, intercepted, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      let damageRoll = await sharedRoll();
      if (!damageRoll) {
        console.error(`${MODULE_ID} | #4485: ${spell.name}'s damage roll failed; resolve it by hand for ${target.name ?? target.id}`);
        outcomes.push({ targetId: target.id, outcome });
        continue;
      }
      damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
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
export function castTierScalingAreaSpellAndApplySaves(...args) { return withModuleRoll(() => castTierScalingAreaSpellAndApplySavesMarked(...args)); } // #2543: the marker for the human-combat-sound hook
/**
 * #1389: the half of `castAttackSpellAndApplyRoll` that follows the attack
 * roll: the critical card, then the spell's damage on a hit (doubled on a
 * critical hit) and the spellshape rider. `outcome` is the spell attack's
 * degree -- for a Spellstrike, the Strike's own. `natural` is the attack's
 * natural d20 (null: no critical card can draw). The caller owns the dialog
 * suppression.
 */
export async function applyAttackSpellOutcome(combatant, target, spell, outcome, castOptions = null, { natural = null } = {}) {
  const targetRef = { document: target.token };
  // #976: a card only draws on a natural 20 crit / natural 1 fumble
  // (criticalCardKindFor). A 10+-margin crit still gets PF2e's own
  // baseline doubling below via `damageMultiplier = 1` (the #79
  // Math.max floor), just no card.
  const cardKind = criticalCardKindFor(
    outcome,
    natural,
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
    let damageRoll = await spell.rollDamage?.({
      target: targetRef,
      outcome,
      createMessage: true,
    });
    damageRoll = await shapeDamageRoll(damageRoll, { castOptions, combatant, target, spell, core: CHAOTIC_CORE }); // #2163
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
      carryBypass(finalRoll, castOptions?.bypass); // #1871: alter() returns a new roll with fresh options
      await offerEnemyDamageReactions(combatant.combat, combatant, target, { // dmg-reaction: wired an NPC's attack spell outcome
        damage: finalRoll,
        token: target.token,
        outcome,
      });
      await applyDefeatIfReducedToZero(target);
      await applySpellshapeEffects({ cast: castOptions, combatant, target, spell, outcome, kind: "attack", damageMultiplier }); // #1120
    }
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
export function castAutoHitAreaSpellAndApplyDamage(...args) { return withModuleRoll(() => castAutoHitAreaSpellAndApplyDamageMarked(...args)); } // #2543: the marker for the human-combat-sound hook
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
    findCombatant: (card) => game.combats?.get?.(card.combatId)?.combatants?.find?.((x) => combatantTokenIds(x).includes(card.tokenId) || x.actor?.id === card.actorId) ?? null,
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
      await c.actor.applyDamage({ damage: roll.total, token: c.token }); // dmg-reaction: persistent suffocation damage to the creature itself, no enemy attacker
      await applyDefeatIfReducedToZero(c);
    },
    kill: (c) => killCombatant(c),
  };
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


/**
 * #1685: Soul Feeding. The adjacent dying target is re-resolved from the live
 * board (stale, not dying or out of reach: nothing spent). A failed or
 * critically failed Will save raises its dying by `dyingIncrease` (a creature
 * that reaches the death threshold, 4 less its doomed, dies through the same
 * killCombatant path Drain Soul uses) and only then does the user heal; a
 * success changes nothing. A condition change that throws is a GM note and no
 * heal. The usage card is posted by the caller.
 */
async function applyNpcSoulFeeding(combat, combatant, item, descriptor, candidate) {
  const found = resolveDyingTargets(combat, combatant, descriptor, { cap: Infinity }).find((t) => t.combatant.id === candidate.targetId);
  if (!found) return { performed: false };
  const target = found.combatant;
  const { params } = descriptor;
  const outcome = await rollNpcAbilitySave(combatant, target, item, {
    save: params.save, dc: params.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: [],
  });
  const base = { ability: item.name, target: target.id, attacks: 0 };
  if (!outcome) {
    return {
      ...base, performed: true, tone: "neutral", degree: null, healed: 0, died: false,
      text: `Will DC ${params.dc}: no save result`,
      gmNote: `${target.name}: ${item.name}'s Will save produced no result -- resolve by hand`,
    };
  }
  const failed = outcome === "failure" || outcome === "criticalFailure";
  let dying = conditionValue(target.actor, "dying");
  let died = false;
  let healed = 0;
  let gmNote;
  if (failed) {
    try {
      for (let i = 0; i < params.dyingIncrease; i += 1) await target.actor.increaseCondition("dying");
      dying = conditionValue(target.actor, "dying");
      died = dying >= DYING_DEATH_VALUE - conditionValue(target.actor, "doomed");
    } catch (err) {
      console.error(`${MODULE_ID} | #1685: raising ${target.name}'s dying failed:`, err?.message);
      gmNote = `${target.name}: could not raise dying (${err?.message}) -- apply ${item.name}'s dying +${params.dyingIncrease} and ${combatant.name}'s ${params.healFormula} healing by hand`;
    }
    if (!gmNote) {
      if (died) {
        try {
          await killCombatant(target);
        } catch (err) {
          console.error(`${MODULE_ID} | #1685: applying ${target.name}'s death failed:`, err?.message);
          gmNote = `${target.name}: ${item.name} brought it to dying ${dying} but the death could not be applied (${err?.message}) -- mark it dead by hand`;
        }
      }
      const heal = await applyNpcSelfHeal(combatant, item, { params: { formula: params.healFormula } });
      healed = heal.performed ? heal.healed : 0;
      if (!heal.performed) gmNote = [gmNote, `${combatant.name}: could not apply ${item.name}'s ${params.healFormula} healing -- apply by hand`].filter(Boolean).join("\n");
    }
  }
  const opponent = isOpponentTarget(combat, combatant, target);
  return {
    ...base,
    performed: true,
    degree: outcome,
    dying,
    healed,
    died,
    tone: failed && !gmNote ? (opponent ? "success" : "failure") : "neutral",
    text: `${target.name} Will DC ${params.dc}: ${SAVE_OUTCOME_TEXT[outcome]}${failed ? `; dying ${dying}, ${combatant.name} regains ${healed} HP${died ? `; ${target.name} dies` : ""}` : "; unaffected"}`,
    ...(gmNote ? { gmNote } : {}),
  };
}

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

/** #1686: applies a reviewed own-state entry (npc-own-state-apply.mjs holds the logic; this builds its deps). */
async function applyNpcOwnState(combat, combatant, item, entry) {
  const actor = combatant.actor;
  const withParryFlag = (source, flags) => (flags ? foundry.utils.mergeObject(source, { flags: { [MODULE_ID]: flags } }) : source);
  const deps = {
    requirementsHold: (requirements) => ownStateRequirementsHold(combat, combatant, requirements),
    heldItems: () => heldItemsOf(actor),
    parryEffectIds: () => Array.from(actor.itemTypes?.effect ?? []).filter((e) => e.flags?.[MODULE_ID]?.parry).map((e) => e.id),
    deleteEffects: async (ids) => {
      try {
        await deleteOnEachSegment(combatant, ids); // #3445: the copies on the other troop segments too
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: removing the previous parry effect failed:`, err?.message);
      }
    },
    createEffect: async (uuid, flags) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return await createOnEachSegment(combatant, (a, token) => withParryFlag(agentSelfEffectSource(combatant, item, effect, { actor: a, token }), flags)); // #3047
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    createAcEffect: async ({ bonus, type }, flags) => {
      try {
        const rules = [{ key: "FlatModifier", selector: "ac", type, value: bonus, label: item.name }];
        const made = await createTimedEffectFromRules(combatant, item, combatant, rules, 6, {
          name: `${item.name} (effect)`,
          flags: { [MODULE_ID]: { agentSelfEffect: true, ...(flags ?? {}) } },
        });
        return !!made;
      } catch (err) {
        console.error(`${MODULE_ID} | #1686: applying ${item.name}'s AC effect failed:`, err?.message);
        return false;
      }
    },
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    healBlocked: (e) => ownStateHealBlocked(actor, e, { roll: false }), // #1935
    recordLockout: (e, seconds) => recordHealLockout(actor, entrySlug(e), seconds, globalThis.game?.time?.worldTime ?? 0),
    spendCounter: (spec) => spendCounter(actor, spec.key, globalThis.game?.time?.worldTime ?? 0, spec), // #2151: the soonest-expiring cluster
    grabbedLivingTarget: () => grabbedLivingTarget(combat, combatant),
    rollSave: (target, descriptor) => rollNpcAbilitySave(combatant, target, item, descriptor),
    kill: killCombatant,
    tempHp: (amount) => writeLargerTempHp(actor, amount),
    raiseCondition: async (slug, value) => {
      const existing = actor.getCondition?.(slug) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      await actor.increaseCondition(slug, { value: existing ? value - current : value });
      return { applied: true };
    },
    recordExpiry: (slug, seconds) =>
      recordNpcAbilityExpiry(combat, {
        targetId: combatant.id,
        conditionSlug: slug,
        expiry: { untilRoundTurn: { round: (combat.round ?? 0) + Math.ceil(seconds / 6), turn: combat.turn ?? 0 } },
        expiresAtWorldTime: (globalThis.game?.time?.worldTime ?? 0) + seconds,
        source: item.name,
      }),
  };
  return applyOwnState({ combat, combatant, item, entry }, deps);
}

/** #1684: applies a reviewed drain (npc-drain-apply.mjs holds the logic; this builds its deps from the module's helpers). */
async function applyNpcDrain(combat, combatant, item, { entry, target, grabbed, dc }) {
  const deps = {
    rollCheck: (checkDc) => rollSkillAgainstDc(combatant.actor, "athletics", checkDc),
    conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }),
    applyCondition: (victim, slug, value) => applyConditionWithReactions(combat, victim, { slug, value }, { source: combatant }),
    kill: killCombatant,
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[${damageType}]`);
      await roll.evaluate();
      await roll.toMessage?.({ flavor: `${item.name}: ${target.name ?? target.actor?.name ?? target.id} takes damage` });
      return roll;
    },
    applyDamage: async (roll, victim) => {
      await offerEnemyDamageReactions(combat, combatant, victim, { damage: roll, token: victim.token }); // dmg-reaction: wired the drain damage
      await applyDefeatIfReducedToZero(victim);
    },
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    grantTempHp: writeLargerTempHp,
    grantEffect: grantDrainEffect, // #2847
  };
  return applyDrain({ combatant, item, entry, target, grabbed, dc }, deps);
}

/** #2023: applies a reviewed grabbed-creature save ability (npc-grab-save-apply.mjs holds the logic; this builds its deps from the module's helpers). */
async function applyNpcGrabSave(combat, combatant, item, { entry, target }) {
  const skipNotes = new Set(); // #4294: GM-only notes a skipped damage reaction adds to this grab's record line
  const hpTotal = (actor) => {
    const hp = actor?.system?.attributes?.hp;
    return (Number(hp?.value) || 0) + (Number.isFinite(hp?.temp) ? hp.temp : 0);
  };
  const deps = {
    rollSave: async (dc, descriptor = null) => {
      // #3377: Siphon Mind's Will save carries the ability's traits and the check's own roll options (the NPC-ability save the inline @Check button takes)
      const outcome = descriptor ? await rollNpcAbilitySave(combatant, target, item, { save: descriptor.save, dc, traits: descriptor.traits ?? [], rollOptions: descriptor.rollOptions ?? [] }) : await rollSaveWithReactions(combat, combatant, target, "fortitude", dc);
      return outcome ? { outcome } : null;
    },
    conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }),
    applyCondition: (victim, slug, value) => applyConditionWithReactions(combat, victim, { slug, value }, { source: combatant }),
    kill: killCombatant,
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(`(${formula})[${damageType}]`);
      await roll.evaluate();
      return roll;
    },
    // The basic-save multiplier scales the roll (alter returns a new roll); `bypassResistance` reduces each applicable
    // resistance by up to that much for this application only (iwr-adjustments' view), never raising damage. `dealt` is
    // the HP actually lost; a hit that took the target to 0 counts its full rolled damage (overkill is still damage taken).
    applyDamage: async (roll, victim, { multiplier = 1, bypassResistance = 0 } = {}) => {
      const scaled = multiplier === 1 ? roll : await roll.alter(multiplier, 0);
      await scaled.toMessage?.({ flavor: `${item.name}: ${victim.name ?? victim.actor?.name ?? victim.id} takes damage` });
      const before = hpTotal(victim.actor);
      const args = { damage: scaled, token: victim.token };
      if (bypassResistance > 0) {
        const adjustments = [{ source: item.name, stackKey: item.name, kind: "resistanceReduction", amount: bypassResistance, types: ["physical", entry.damage.type], appliesTo: "creatures" }];
        await offerEnemyDamageReactions(combat, combatant, victim, args, undefined, { iwrAdjustments: adjustments, plainBypass: applyDamageWithResistanceBypass, onReactionsSkipped: reactionsSkippedNotice({ note: (m) => skipNotes.add(m) }) }); // dmg-reaction: wired the grab damage through the Crush Chitin resistance bypass (#3546, #4263)
      } else {
        await offerEnemyDamageReactions(combat, combatant, victim, args); // dmg-reaction: wired the grab damage
      }
      await applyDefeatIfReducedToZero(victim);
      const after = hpTotal(victim.actor);
      let dealt = Math.max(0, before - after);
      if (after === 0 && Number.isFinite(scaled?.total)) dealt = Math.max(dealt, scaled.total);
      // #2368: bleed is persistent in the system (no HP now); the creature "takes" it once the bleed condition is on it (an immune one never gets it).
      // #3232: only `bleed` is gated: no grab-save entry has another persistent type today; generalise this the day one does.
      if ((entry.damage ?? entry.followup?.damage)?.type === "bleed" && dealt === 0) dealt = persistentDamageTaken(victim.actor, "bleed", scaled); // the roll's total is 0 for persistent damage (pf2e), so count the bleed condition and the dice
      return { dealt };
    },
    heal: (amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }),
    healTarget: (victim, amount) => applyNpcSelfHeal(combatant, item, { params: { formula: String(amount) } }, { target: victim }), // #3041: There, There heals the held creature
    applyEffect: async (victim, uuid) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(victim, agentSelfEffectSource(combatant, item, effect, victim))).ok; // #3479: every troop segment, false when the own actor dropped it
      } catch (err) {
        console.error(`${MODULE_ID} | #2023: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    applyUntilHealed: (victim, value, conditionSlug) => applyUntilHealed(victim, { source: untilHealedSource(combatant), value, conditionSlug }), // #2367, #2730: Gnaw's Clumsy (undefined: Drained)
    persistentAmount: (victim, type) => persistentAmountNow(victim.actor, type), // #3600: Blood Siphon's amount (persistent-now.mjs)
    applyPersistentAmount: (victim, { type, amount, multiplier }) => applyPersistentAmount(victim.actor, { type, amount, multiplier, token: victim.token, DamageRoll: CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"), flavor: `${item.name}: ${victim.name ?? victim.id} takes damage` }),
    applyPersistentNow: (victim, { types }) => applyPersistentNow(victim.actor, { types, token: victim.token }), // #3600: Tissue Siphon takes the persistent bleed now (persistent-now.mjs)
    exposeAffliction: async (victim, affliction) => applyExposure({ combatant, item, target: victim, afflictions: await afflictionDeps(combat) }, { affliction }), // #3377: the Vargouille's Kiss starts the reviewed disease (afflictions.mjs rolls the save)
    grantTempHp: (amount) => writeLargerTempHp(combatant.actor, amount), // #2367: the temp HP go to the user
    targetHasTrait, // #2367
    ...(entry.cardKind === "wardingShift" ? forcedMoveDepsFor(combat, combatant) : {}), // #3671: Warding Shift moves the ally and Steps
    // #2369: the Drain Blood variants (npc-drain-variants-apply.mjs): each held creature rolls its own save; the held list is read fresh at resolution.
    rollSaveFor: async (victim, dc) => {
      const outcome = await rollSaveWithReactions(combat, combatant, victim, "fortitude", dc);
      return outcome ? { outcome } : null;
    },
    heldTargets: () => currentGrabTargets(combat, combatant).map((g) => g.target).filter((t) => actorHasCondition(t.actor, "grabbed")),
    rollTotal: rollDiceTotal,
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
    // #2370: the Middenworm's restricted Quickened (npc-drain-variants-apply.mjs), read fresh at the moment it is created.
    round: () => combat.round,
    createEffect: (actor, source) => actor.createEmbeddedDocuments("Item", [source]),
    now: () => globalThis.game?.time?.worldTime ?? 0, // #2795: the world clock (the 1-day immunity, Devour's minute)
    setImmunityUntil: (victim, seconds) => setNpcAbilityImmunityUntil(combat, item.id, victim.id, (globalThis.game?.time?.worldTime ?? 0) + seconds), // #2795: #1817's post-save immunity, recorded for every outcome
    ...mortalReflectionDeps({ combatant, item, effectSource: agentSelfEffectSource }), // #2372: Mortal Reflection (mortal-reflection.mjs): the Speed effect, the copy, the origin traits
    ...smotheringGraspDeps(), // #2371: Smothering Grasp (smothering-grasp.mjs): the Blinded effect, the Remaining Air, the breathes and already-Blinded reads
    ...drainRiderDeps({ combatant, rollTotal: rollDiceTotal }), // #2746: the Drainberry Bush's berry clusters, the Strangleroot's Blood Engorged, the hourly Drained decrease (drain-blood-riders.mjs)
  };
  const withSkipNotes = (result) => (skipNotes.size && result && typeof result === "object" ? { ...result, gmNote: [result.gmNote, ...skipNotes].filter(Boolean).join("\n") } : result); // #4294
  if (VARIANT_ABILITIES.includes(entry.ability)) return withSkipNotes(await applyDrainVariant({ combatant, item, entry, target }, deps)); // #2369
  return withSkipNotes(await afterAttachedDrain(combat, combatant, entry, await (entry.ability === "bloodDrain" ? applyBloodDrain : applyGrabSave)({ combatant, item, entry, target }, deps))); // #2367, #2738: a landed attached drain marks the attach drained
}

/** #2272: the core collaborators npc-two-strike.mjs gets (it never imports this file, #2388). */
const TWO_STRIKE_CORE = Object.freeze({ detectableOpponents, hasLineOfSight, chebyshevSquares, unarmedStrikeActionFor, isAbilityRecharged, setAbilityRecharge, actionItemSlug, featGatingTraits, executeTwoUnarmedStrikes, applyConditionWithReactions, rollSave: rollNpcAbilitySave, applyDegree: applyNpcAbilityDegree, applyCondition: applyConditionWithReactions, conditionValue: (actor, slug) => troopConditionValueOf(actor, slug, { rethrow: true }), kill: killCombatant });

/** #2981: the collaborators pleroma-spheres.mjs needs (it never imports this file, #2388); exported: module.mjs registers its hooks with them. */
export const PLEROMA_CORE = Object.freeze({
  isActiveGM: () => game.users?.activeGM?.isSelf ?? game.user?.isGM, opponents: combatantOpponents, allies: combatantAllies, footprints: (combat, c) => otherCombatantFootprints(combat, c, combat.scene?.grid?.size ?? 100), lineOfSight: hasLineOfSight,
  creaturesInShapeAt, shapeGeometryNote, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, applyCondition: applyConditionWithReactions, kill: killCombatant,
  combatsOf: () => Array.from(game.combats ?? []), scenesOf: () => Array.from(game.scenes ?? []), actionItems: actorActionItems, whisperGm: whisperGmContent, postChat: postPublicChat,
});

/** #947: a targeted feat with no selfEffect (feat-action-shapes.mjs).
 * Re-parses the item and re-resolves the target under the detection filter
 * every executor uses; the turn gates were re-checked when
 * applyAgentDecision rebuilt the vocabulary. Returns `{ performed, attacks,
 * ... }` like every feat executor. */
export async function executeTargetedActionFeat(combat, combatant, candidate) {
  const item = findFeatItem(combatant.actor, candidate.itemId);
  const descriptor = item ? parseTargetedFeat(item) : null;
  if (!descriptor) return { performed: false };
  const target = isSelfSequence(descriptor.params) ? combatant : resolveOpponentForTurn(combat, combatant, candidate.targetId); // #3338: Sacred Defense is on the actor itself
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
    if (descriptor.shape === "twoUnarmedStrikes") return executeTwoUnarmedStrikes(combat, combatant, item, descriptor, target);
    if (descriptor.shape === "threeRangedStrikes") return executeThreeRangedStrikes({ combat, combatant, item, descriptor, target }, THREE_RANGED_CORE);
    if (descriptor.shape === "targetEffect") return executeTargetEffectFeat(combat, combatant, item, descriptor, target);
    if (descriptor.shape === "sequence") return executeSequenceFeat(combat, combatant, item, descriptor, target);
    return { performed: false };
  };
  // #1117: a feat with reviewed Mythic Point metadata only runs at a spend
  // level it offered; a feat without it never runs at one.
  if (!descriptor.mythic) return candidate.mythicSpend ? { performed: false } : run();
  return executeMythicSpendFeat(combatant, candidate, descriptor, run);
}

async function executeSpellstrikeSupportMarked(combat, combatant, candidate) {
  const noop = { performed: false };
  const actor = combatant.actor;
  if (candidate.kind === "spellstrikeRecharge") {
    if (isSpellstrikeCharged(combat, combatant.id)) return noop;
    const feats = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
    if (candidate.slug === "recharge-spellstrike") {
      if (!feats.some((i) => i?.slug === "spellstrike")) return noop;
      await recordSpellstrikeCharge(combat, combatant.id, true);
      return { performed: true, attacks: 0, text: "Spellstrike recharged", tone: "success" };
    }
    const item = feats.find((i) => i?.id === candidate.itemId);
    if (!item || findMagusFeat(item)?.kind !== "rapidRecharge" || !(item.system?.frequency?.value > 0)) return noop;
    await spendTargetedFeatUse(item);
    await recordSpellstrikeCharge(combat, combatant.id, true);
    return { performed: true, attacks: 0, text: `${item.name}: Spellstrike recharged`, tone: "success" };
  }
  if (RECHARGE_FEAT_KINDS.has(candidate.kind)) { // #3165: Running Recharge, Recharging Flurry, Spell Crash
    const item = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])].find((i) => i?.id === candidate.itemId);
    if (!item || findMagusFeat(item)?.kind !== candidate.kind || candidate.slug !== `spellstrike:${item.slug}`) return noop;
    return executeRechargeFeat(combat, combatant, candidate, { item }, RECHARGE_FEAT_CORE);
  }
  if (candidate.kind === "magusAnalysis") return executeMagusAnalysis(combat, combatant, candidate);
  if (candidate.kind === "maelstromFlow") return executeMaelstromFlow(combat, combatant, candidate, { spendUse: spendTargetedFeatUse }); // #2242
  if (candidate.kind !== "cascadingRay") return noop;

  const featNow = spellstrikeFeatNow(combat, combatant, candidate);
  if (!featNow || featNow.magusFeat?.kind !== "cascadingRay") return noop;
  const last = featureContextFor(combat, combatant).lastSpellstrike;
  if (!last || last.hit !== true) return noop;
  const damaged = new Set(last.targetIds ?? []);
  const target = resolveAttackTargetForTurn(combat, combatant, candidate.targetId); // #4108: a light-hidden target resolves; the DC 11 flat check below (#4107) comes before the ray
  if (!target || target.isDefeated || damaged.has(target.id)) return noop;
  if (!combatantsSee(combat, combatant, target)) return noop;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (!(nearestSquares(combatant, target, gridSize, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, gridDistanceFt)) <= CASCADING_RAY_RANGE_FEET)) return noop; // #4441
  const entry = actor.spellcasting?.contents?.find((e) => e.id === last.entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === last.spellId);
  const energy = (last.damageTypes ?? []).find((t) => CASCADING_RAY_ENERGY.has(t));
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  if (!spell || !energy || !DamageRollClass || !spell.rollAttack) return noop;

  const rank = spellstrikeRayRank(actor, spell, last.spellRank);
  const attackNumber = Math.min((last.mapVariant ?? 0) + 1, 3);
  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
  try {
    // #4107: RAW Concealed (DC 5) / Hidden (DC 11): the flat check comes before the ray's attack roll; a miss spends the action and rolls nothing
    if (await lightFlatCheckMisses(combat, combatant, target, { attackName: "spell attack" })) {
      return { performed: true, attacks: 1, strikeRecords: [], results: [{ targetId: target.id, text: `${energy} ray: flat check failed, no effect`, tone: "failure" }], gmNote: null };
    }
    await spell.rollAttack(null, attackNumber, { target: target.actor, createMessage: true });
    const attackMessage = game.messages.contents.at(-1);
    const outcome = attackMessage?.flags?.pf2e?.context?.outcome ?? null;
    playAttackSpellSound(outcome, { damageType: energy });
    let text = `${energy} ray: ${outcome ?? "no result"}`;
    if (outcome === "success" || outcome === "criticalSuccess") {
      const roll = await rollForActor(combatant.actor, new DamageRollClass(`${Math.max(rank, 1)}d${last.fromSlot ? 8 : 4}[${energy}]`)); // #2863
      const crit = outcome === "criticalSuccess" && !immuneToCriticalHits(target.actor);
      const final = crit ? await roll.alter(2, 0) : roll;
      await offerEnemyDamageReactions(combat, combatant, target, { damage: final, token: target.token, outcome }); // dmg-reaction: wired the support Spellstrike's ray
      await applyDefeatIfReducedToZero(target);
    }
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [],
      results: [{ targetId: target.id, text, tone: outcome === "success" || outcome === "criticalSuccess" ? "success" : "failure" }],
      gmNote: outcome ? null : `${candidate.name ?? "Cascading Ray"}: no attack result -- resolve the ray by hand`,
    };
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevShowCheck, "flags.pf2e.settings.showDamageDialogs": prevShowDamage });
  }
}

/**
 * #1390: Reloading Strike, Running Reload, Phalanx Breaker and Warning Shot (firearm-state.mjs GUNSLINGER_FEATS).
 * Everything is re-read now (a reaction or an earlier action may have changed it): the feat's pinned text and
 * Requirements, the weapon (still wielded, still loaded or reloadable), the ammunition and the target. A pick that
 * no longer holds returns `performed: false` and spends nothing.
 *  - Reloading Strike: the Strike (the other hand's one-handed melee weapon, or unarmed when that hand is empty) at
 *    the turn's multiple attack penalty, then one Interact to reload -- no free hand needed, no reactions -- even
 *    when the Strike misses.
 *  - Running Reload: a Stride toward the foe, then one Interact to reload (a Step and a Sneak are not modeled).
 *  - Phalanx Breaker: a ranged Strike with the two-handed weapon at the current penalty (the system spends the
 *    round), then on a hit the target is pushed 10 feet (20 on a critical hit); if the push meets an obstacle it
 *    takes bludgeoning damage equal to half the shooter's level.
 *  - Warning Shot: the firearm fires into the air (one round, spent here because no Strike roll spends it) and the
 *    shooter Demoralizes the foe at up to the weapon's maximum range; the macro's language penalty needs a roll
 *    option this module never sets, so there is none. It has no attack trait, so it adds no attack penalty.
 */
export async function executeGunslingerFeat(combat, combatant, candidate) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const now = gunslingerFeatNow(combat, combatant, candidate);
  if (!now) return noop;
  const kind = now.feat.kind;
  if (kind === "ostentatiousReload") return executeOstentatiousReload(combat, combatant, candidate, now, OSTENTATIOUS_RELOAD_CORE); // #2277: no target
  if (RELOAD_COMPOSITION_KINDS.has(kind)) return executeReloadCompositionFeat(combat, combatant, candidate, now, RELOAD_COMPOSITION_CORE); // #3164: Clear a Path, Raconteur's Reload, Spinning Crush
  if (kind === "trickShot") return executeTrickShot(combat, combatant, candidate, now, TRICK_SHOT_CORE); // #2251: the Strike is at an object, no target
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const target = resolveOpponentForTurn(combat, combatant, candidate.targetId);
  const seesToward = (a, b) => hasLineOfSight(combat, a, b);
  if (!target || target.isDefeated || !anySegmentSees(combatant, target, seesToward)) return noop; // #4441: the nearest segment on each end
  const squares = nearestSquares(combatant, target, gridSize, chebyshevSquares);
  const feet = nearestSquares(combatant, target, gridSize, (a, b, g) => pf2eDistanceFeet(a, b, g, gridDistanceFt));
  const strikerSlugOf = (a) => a.item?.slug ?? a.slug ?? a.label;

  if (kind === "reloadingStrike") {
    const setup = reloadingStrikeSetups(actor).find((s) => s.firearm.id === candidate.weaponId);
    if (!setup || !reloadsWithOneInteract(actor, setup.firearm)) return noop;
    const striker = readyMeleeStrikeActions(actor).find(
      (a) => (setup.melee ? a.item?.id === setup.melee.id : isUnarmedMeleeStrike(a)) && strikerSlugOf(a) === candidate.weaponSlug,
    );
    if (!striker || squares > actionReachSquares(striker, gridDistanceFt) + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const reloaded = combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${candidate.weaponSlug}: ${outcome}; ${reloaded ? `reloaded the ${reloaded.name}` : "could not reload"}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
      gmNote: reloaded ? null : `${now.item.name}: the ${setup.firearm.name} could not be reloaded after the Strike -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "runningReload") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    if (squares <= MELEE_REACH_SQUARES + REACH_EPSILON) return noop;
    const moved = await stepToward(combat, combatant, target, squares);
    if (moved === "no-speed" || moved === "no-route" || moved === "blocked" || moved === "already-there") return noop;
    const reloaded = moved === "disrupted" || combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: strides toward ${target.name}${reloaded ? `, reloaded the ${reloaded.name}` : moved === "disrupted" ? "; movement disrupted, no reload" : ", could not reload"}`,
      tone: reloaded ? "success" : "failure",
      gmNote: reloaded || moved === "disrupted" ? null : `${now.item.name}: the ${weapon.name} could not be reloaded after the Stride -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "nightwaveSpringingReload") {
    // #1880: the order rides in the candidate's `weaponSlug` ("leap-first" / "reload-first"); everything is re-read now.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !reloadsWithOneInteract(actor, weapon)) return noop;
    if (squares <= MELEE_REACH_SQUARES + REACH_EPSILON) return noop;
    const reloadFirst = candidate.weaponSlug === "reload-first";
    const reach = leapReachFeet(actor.system?.movement?.speeds?.land?.value ?? actor.system?.attributes?.speed?.value);
    const plan = planLeapMove(combat, combatant, { toward: target, maxFeet: reach });
    if (!plan) return noop; // nothing is spent when the Leap cannot be made
    let reloaded = null;
    let leapt = false;
    if (reloadFirst) {
      reloaded = await reloadOneInteract(actor, candidate.weaponId);
      if (!reloaded) return noop;
      leapt = await walkLeapMove(combat, combatant, plan);
    } else {
      leapt = await walkLeapMove(combat, combatant, plan);
      if (!leapt) return noop;
      await offerReactiveStrikesAgainst(combat, combatant, { trigger: "strideEnd", allowPlayers: true });
      reloaded = combatant.isDefeated ? null : await reloadOneInteract(actor, candidate.weaponId);
    }
    const parts = reloadFirst
      ? [reloaded ? `reloaded the ${reloaded.name}` : "could not reload", leapt ? `leapt toward ${target.name}` : "could not leap"]
      : [`leapt toward ${target.name}`, reloaded ? `reloaded the ${reloaded.name}` : "could not reload"];
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: ${parts.join(", then ")}`,
      tone: reloaded && leapt ? "success" : "failure",
      gmNote: reloaded ? null : `${now.item.name}: the ${weapon.name} could not be reloaded after the Leap -- reload it by hand if that is wrong`,
    };
  }

  if (kind === "phalanxBreaker") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || handsOf(weapon) !== 2 || !ammoLoaded(weapon)) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    const increment = rangeIncrementFeet(weapon);
    if (!strike || increment === null || feet > increment + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    // The system's own Strike roll spends the round; spending it here too would count it twice.
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const results = [{ targetId: target.id, text: `${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }];
    if (HIT_TONES.has(outcome) && !target.isDefeated) {
      const pushFeet = outcome === "criticalSuccess" ? 20 : 10;
      const { blocked } = await pushReportingObstacle(combat, combatant, target, pushFeet);
      let text = `pushed back ${pushFeet} feet`;
      if (blocked) {
        const level = Number(actor.level ?? actor.system?.details?.level?.value);
        const damage = Number.isFinite(level) ? Math.floor(level / 2) : 0;
        text += "; stopped by an obstacle";
        const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
        if (damage > 0 && DamageRollClass) {
          const roll = new DamageRollClass(`${damage}[bludgeoning]`);
          await roll.evaluate();
          await offerEnemyDamageReactions(combat, combatant, target, { damage: roll, token: target.token }); // dmg-reaction: wired the Gunslinger feat's bludgeoning damage
          await applyDefeatIfReducedToZero(target);
          text += `, taking ${damage} bludgeoning damage`;
        }
      }
      results.push({ targetId: target.id, text, tone: "success" });
    }
    return { performed: true, attacks: 1, strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }], results };
  }

  if (kind === "warningShot") {
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || weapon.system?.group !== "firearm" || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    if (immuneToDemoralize(target.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(combat, combatant.id, target.id)) return noop;
    // The shot is fired whether or not the Demoralize check resolves.
    if (!(await spendFirearmRound(weapon))) return noop;
    const outcome = await withDialogsSuppressed(() => runManeuverCheck("demoralize", combatant, target, {}));
    if (!outcome) {
      return { performed: true, attacks: 0, results: [], text: `${now.item.name}: no check result`, tone: "failure", gmNote: `${now.item.name}: no Demoralize result arrived -- resolve it manually (the round was spent).` };
    }
    const text = await applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize?.skill);
    return { performed: true, attacks: 0, results: [], text: `${now.item.name}: ${outcome} (${text})`, tone: HIT_TONES.has(outcome) ? "success" : "failure" };
  }
  if (kind === "coverFire") {
    // #1878: every requirement is re-read now; a pick that no longer holds spends nothing.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    if (coverFireSpent(actor, combat.round)) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    if (!strike) return noop;
    let hasCover = false;
    try {
      hasCover = coverBetween(coverInputFor(combat, combatant, target)).bonus > 0;
    } catch (err) {
      console.warn(`${MODULE_ID} | #1878: cover calculation failed; the duck gets +2:`, err?.message ?? err);
    }
    // Spent once the decision is asked: the Strike always happens, the target cannot cancel it.
    await actor.setFlag?.(MODULE_ID, COVER_FIRE_ROUND_FLAG, combat.round);
    const duck = await askCoverFireDuck(combat, combatant, target, { hasCover });
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const notes = [];
    let acEffect = null;
    let outcome;
    try {
      let extras = null;
      if (duck.ducked) {
        const bonus = duckAcBonus(hasCover);
        try {
          [acEffect] = await target.actor.createEmbeddedDocuments("Item", [duckAcEffectSource({ bonus })]);
        } catch (err) {
          console.warn(`${MODULE_ID} | #1878: the duck's AC effect failed:`, err?.message ?? err);
          notes.push(`${now.item.name}: the target ducked but its +${bonus} AC could not be applied -- adjust the result by hand.`);
        }
      } else {
        const Modifier = game.pf2e?.Modifier;
        if (typeof Modifier === "function") extras = { modifiers: [new Modifier(gunslingerAttackBonus())] };
        else notes.push(`${now.item.name}: the target did not duck; the +1 circumstance bonus to hit could not be applied -- adjust the result by hand.`);
      }
      outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, extras);
    } finally {
      if (acEffect) {
        try { await acEffect.delete(); } catch (err) { console.warn(`${MODULE_ID} | #1878: could not remove the duck's AC effect:`, err?.message ?? err); }
      }
    }
    if (outcome === null || outcome === undefined) return noop;
    if (duck.ducked && !target.isDefeated) {
      const turns = Array.from(combat.turns ?? []);
      const [t, g] = [target.initiative, combatant.initiative];
      const later = Number.isFinite(t) && Number.isFinite(g) && t !== g ? t < g : turns.findIndex((c) => c.id === target.id) > turns.findIndex((c) => c.id === combatant.id);
      try {
        await createCopiesOnEachSegment(target, rangedPenaltyEffectSource({ targetInitiative: t, targetActsLaterThisRound: later, worldTime: game.time?.worldTime ?? 0 })); // #3489: every segment of a troop target
      } catch (err) {
        console.warn(`${MODULE_ID} | #1878: the ranged penalty effect failed:`, err?.message ?? err);
        notes.push(`${now.item.name}: apply the -2 circumstance penalty to ${target.name}'s ranged attack rolls until the end of its next turn by hand.`);
      }
    }
    const decisionText = duck.ducked ? `${target.name} ducks (${duck.source}): +${duckAcBonus(hasCover)} AC, -2 to its ranged attacks` : `${target.name} does not duck (${duck.source}): +1 to hit`;
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${decisionText}; ${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
      ...(notes.length ? { gmNote: notes.join("\n") } : {}),
    };
  }

  if (kind === "snipersAim" || kind === "vitalShot") {
    // #1879: every requirement is re-read now. The feat's own toggleable RollOption (its rule elements give the +2,
    // the extra die and the bleed, evaluated by pf2e) is on for exactly this Strike, as Lunge's is.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    const range = weapon ? maxRangeFeet(weapon) : null;
    if (!weapon || range === null || feet > range + REACH_EPSILON) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    if (!strike) return noop;
    const option = kind === "snipersAim" ? "snipers-aim" : "vital-shot";
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    try {
      await actor.toggleRollOption("all", option, now.item.id, true);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1879: could not switch on ${option}:`, err?.message ?? err);
      return noop;
    }
    let outcome;
    try {
      outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement, kind === "snipersAim" ? { ignoreConcealment: true } : null);
    } finally {
      try { await actor.toggleRollOption("all", option, now.item.id, false); } catch (err) { console.warn(`${MODULE_ID} | #1879: could not clear ${option}:`, err?.message ?? err); }
    }
    if (outcome === null || outcome === undefined) return noop;
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results: [{ targetId: target.id, text: `${now.item.name}: ${weapon.name} ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }],
    };
  }

  if (kind === "twinShotKnockdown") {
    // #1879: every requirement is re-read now. Each Strike is passed by its own action (two identical pistols share a
    // slug), the second a step further down the multiple attack penalty and skipped if the first defeated the target.
    const pair = twinShotPair(actor);
    if (!pair) return noop;
    const strikes = pair.map((w) => (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === w.id));
    const ranges = pair.map(maxRangeFeet);
    if (strikes.some((st) => !st) || ranges.some((r) => r === null) || feet > Math.min(...ranges) + REACH_EPSILON) return noop;
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const first = await rollAndApplyStrikeAtVariant(combat, combatant, target, strikerSlugOf(strikes[0]), mapIncrement, { strikeAction: strikes[0] });
    if (first === null || first === undefined) return noop;
    const strikeRecords = [{ slug: strikerSlugOf(strikes[0]), targetId: target.id, outcome: first }];
    const results = [{ targetId: target.id, text: `${pair[0].name}: ${first}`, tone: HIT_TONES.has(first) ? "success" : "failure" }];
    let second = null;
    if (!target.isDefeated) {
      second = (await rollAndApplyStrikeAtVariant(combat, combatant, target, strikerSlugOf(strikes[1]), mapIncrement + 1, { strikeAction: strikes[1] })) ?? null;
      if (second !== null) {
        strikeRecords.push({ slug: strikerSlugOf(strikes[1]), targetId: target.id, outcome: second });
        results.push({ targetId: target.id, text: `${pair[1].name}: ${second}`, tone: HIT_TONES.has(second) ? "success" : "failure" });
      }
    }
    // "If both Strikes are successful, the target is also knocked Prone."
    if (HIT_TONES.has(first) && HIT_TONES.has(second) && !target.isDefeated && !actorHasCondition(target.actor, "prone")) {
      await target.actor.increaseCondition("prone");
      results.push({ targetId: target.id, text: `${target.name} is knocked Prone`, tone: "success" });
    }
    return { performed: true, attacks: strikeRecords.length, strikeRecords, results };
  }

  if (kind === "headshot") {
    // #1879: every requirement is re-read now, including the minute, the headless list and the 1-day immunity.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !isRangedFirearm(weapon) || !ammoLoaded(weapon)) return noop;
    const range = maxRangeFeet(weapon);
    if (range === null || feet > range + REACH_EPSILON) return noop;
    const strike = (actor.system?.actions ?? []).find((a) => strikeUsable(a) && a.item?.id === weapon.id && strikerSlugOf(a) === candidate.weaponSlug);
    const dc = resolveFeatDC(actor, "class");
    const worldNow = globalThis.game?.time?.worldTime ?? 0;
    const memory = headshotMemoryFromFlag(actor.getFlag?.(MODULE_ID, HEADSHOT_MEMORY_FLAG));
    if (!strike || dc === null || !headshotTargetOk(actor, { id: target.id, actor: target.actor }, target, candidate.weaponSlug, memory, worldNow)) return noop;
    const sourceKey = immunitySourceKey(target.actor, target.token);
    const { mapIncrement } = getAgentTurnState(combat, combatant.id);
    const outcome = await rollAndApplyStrikeAtVariant(combat, combatant, target, candidate.weaponSlug, mapIncrement);
    if (outcome === null || outcome === undefined) return noop;
    const results = [{ targetId: target.id, text: `${weapon.name}: ${outcome}`, tone: HIT_TONES.has(outcome) ? "success" : "failure" }];
    const notes = [];
    // "you get a critical success on your attack roll": the target must succeed at a Fortitude save against the class DC or die.
    if (outcome === "criticalSuccess" && !target.isDefeated) {
      const save = await rollNpcAbilitySave(combatant, target, now.item, { save: "fortitude", dc, traits: ["death", "incapacitation"], rollOptions: [] });
      if (!save) {
        notes.push(`${now.item.name}: no Fortitude save result for ${target.name} (DC ${dc}) -- resolve it by hand: a failure kills it, a survivor is immune to Headshot for 1 day.`);
      } else if (save === "failure" || save === "criticalFailure") {
        await killCombatant(target);
        results.push({ targetId: target.id, text: `${target.name} fails its Fortitude save (DC ${dc}) and dies`, tone: "success" });
      } else {
        results.push({ targetId: target.id, text: `${target.name} survives its Fortitude save (DC ${dc}) and is immune to Headshot for 1 day`, tone: "failure" });
        try {
          await actor.setFlag(MODULE_ID, "npcAbilityImmunity", withImmunityEntry(actor.getFlag?.(MODULE_ID, "npcAbilityImmunity"), sourceKey, "headshot", worldNow + HEADSHOT_IMMUNITY_SECONDS, worldNow));
        } catch (err) {
          console.error(`${MODULE_ID} | #1879: recording the Headshot immunity failed:`, err?.message ?? err);
          notes.push(`${now.item.name}: ${target.name} is immune to Headshot for 1 day, but the record could not be written -- do not offer it again by hand.`);
        }
      }
    }
    return {
      performed: true,
      attacks: 1,
      strikeRecords: [{ slug: candidate.weaponSlug, targetId: target.id, outcome }],
      results,
      ...(notes.length ? { gmNote: notes.join("\n") } : {}),
    };
  }

  if (kind === "pistolTwirl") {
    // #1877: every requirement is re-read now; a pick that no longer holds spends nothing.
    const weapon = wieldedWeapons(actor).find((w) => w.id === candidate.weaponId);
    if (!weapon || !pistolTwirlWeapon(weapon) || !trainedInDeception(actor)) return noop;
    const increment = rangeIncrementFeet(weapon);
    if (feet > increment + REACH_EPSILON) return noop;
    // A Feint is not an attack: no round is spent and the multiple attack penalty is untouched.
    let feint;
    try {
      feint = await sequenceStepExecutors(combat, combatant, now.item, {}).skillCheck({ ...PISTOL_TWIRL_STEP, rangeFeet: increment }, { target });
    } catch (err) {
      console.warn("#1877: the Pistol Twirl Feint failed:", err?.message ?? err);
      return noop;
    }
    if (!feint?.started) return noop;
    return {
      performed: true,
      attacks: 0,
      results: [],
      text: `${now.item.name}: ${feint.text}`,
      tone: HIT_TONES.has(feint.outcome) ? "success" : "failure",
      ...(feint.gmNote ? { gmNote: feint.gmNote } : {}),
    };
  }
  if (kind === "riskyReload" || kind === "finalShot" || kind === "scatterBlast") return executeMisfireFeat(combat, combatant, candidate, now, { kind, target, feet, noop });
  if (kind === "smokeCurtain" || kind === "alchemicalShot") return executeShotFeat(combat, combatant, candidate, now, { target, feet, noop }, SHOT_FEAT_CORE); // #2285
  if (kind === "penetratingFire") return executePenetratingFire(combat, combatant, candidate, now, { target, feet, noop }, PENETRATING_FIRE_CORE); // #2283
  if (kind === "pairedShots") return executePairedShots(combat, combatant, candidate, now, { target, feet, noop }, PAIRED_SHOTS_CORE); // #2276
  if (kind === "calledShot") return executeCalledShot(combat, combatant, candidate, now, { target, feet, noop }, CALLED_SHOT_CORE); // #2281
  if (kind === "siegebreaker") return executeSiegebreaker(combat, combatant, candidate, now, { target, feet, noop }, SIEGEBREAKER_CORE); // #2284
  if (kind === "blastTackle") return executeBlastTackle(combat, combatant, candidate, now, { target, feet, noop }, SIEGEBREAKER_CORE); // #2284
  return noop;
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
  const descriptor = item ? descriptorForShape(parseSaveAbility(item), candidate.shapeKey) : null; // #4521: the shape the chosen entry names
  if (!descriptor || descriptor.family === "areaMove") return { performed: false }; // #1104: own executors
  // #1795: the requirement is checked again here (the aura can be switched off between offer and use).
  if (!abilityRequiresHold(combatant.actor, descriptor.requires)) {
    await whisperGmContent(`<p>${item.name}: its requirement no longer holds (the aura is off); not used.</p>`);
    return { performed: false };
  }
  let targets = detectableOpponents(combat, combatant).filter((c) =>
    (candidate.affectedIds ?? []).includes(c.id) && !(descriptor.groundOnly && isAirborne(c.token)),
  );
  if (descriptor.shape?.areaType) targets = withBondedGuardians(targets, combat); // #2360: an area also takes the host's hidden guardian (a single target does not)
  if (!targets.length) return { performed: false };

  // #1097: once per turn per target (Focus Beauty): a repeat is refused and
  // reported before anything is rolled or spent.
  if (descriptor.oncePerTurnPerTarget) {
    const turnState = getAgentTurnState(combat, combatant.id);
    const refused = targets.filter((t) => !oncePerTurnGuard(turnState, item.name, t.id).allowed);
    if (refused.length) {
      await whisperGmContent(`<p>${item.name}: already focused on ${refused.map((t) => t.name).join(", ")} this turn.</p>`);
      targets = targets.filter((t) => !refused.includes(t));
      if (!targets.length) return { performed: false };
    }
  }

  // #1785: once per round per target (Focused Gaze), read from the ability memory: a repeat is
  // refused and reported before anything is rolled or spent.
  if (descriptor.oncePerRoundPerTarget) {
    const refused = targets.filter((t) => !roundGuard(getAbilityMemory(combat, combatant.id, roundUseKey(actionItemSlug(item), t.id)), combat.round ?? 0).allowed);
    if (refused.length) {
      await whisperGmContent(`<p>${item.name}: already used on ${refused.map((t) => t.name).join(", ")} this round.</p>`);
      targets = targets.filter((t) => !refused.includes(t));
      if (!targets.length) return { performed: false };
    }
  }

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
  const usedTargetIds = [];
  // #1610: creatures whose failed save put liquid items at risk (consumed after the loop).
  const destructionQueue = [];
  const gmLines = [`${descriptor.save} DC ${descriptor.dc}`];
  // #4383: an area ability affects every segment of a troop in range, each with its own save and its own result (Troop Defenses, "make any checks or saves separately for each
  // segment"): the troop's combatant becomes one entry per caught segment, measured by the same finder the #4190 note uses. Not an area (or no troop caught): `targets` as it was.
  targets = fanOutSegments(targets, areaCaughtViews(combat, combatant, descriptor, candidate));
  // The "temporarily immune" window is written by the FIRST segment's save: every segment of the troop reads the state from before this use, not what a sibling just wrote.
  const immuneBefore = new Map();
  const wasImmune = (t) => {
    const id = (t.realCombatant ?? t).id;
    if (!immuneBefore.has(id)) immuneBefore.set(id, worldTime < getNpcAbilityImmunityUntil(combat, item.id, id));
    return immuneBefore.get(id);
  };
  const immunityWritten = new Set();
  const segmentImmunity = new Map(); // #4393: combatant id -> the segment actors that rolled
  // #1102: a sustainable ability records who it affected, on the source actor.
  const sustain = descriptor.sustain ?? null;
  const abilitySlug = actionItemSlug(item);
  const sustainTag = sustain ? { sourceId: combatant.id, abilitySlug } : null;
  const priorEntry = sustain ? readSustaining(combatant.actor)[abilitySlug] : null;
  const sustained = [];
  if (rolled) gmLines.push(`Rolled ${rolled.total} on the d${descriptor.random.die}: ${rolled.entry.text}`);
  for (const target of targets) {
    const firstResult = results.length;
    try {
      if (
        isImmuneToAbility(target.actor, item, descriptor.targeting) ||
        wasImmune(target)
      ) {
        results.push({ targetId: target.id, text: "immune" });
        continue;
      }
      if (npcAbilityExcludesTarget(descriptor, target.actor, { sourceLevel: combatant.actor?.level })) {
        results.push({ targetId: target.id, text: "unaffected" });
        continue;
      }
      // #1097: Giylea first counteracts a disguise / shape-change effect.
      if (descriptor.counteract) {
        const step = await runCounteractStep({ source: combatant, target, counteract: descriptor.counteract });
        gmLines.push(`${target.name}: ${step.note}`);
        if (step.performed) await whisperGmContent(`<p>${item.name} vs ${target.name}: ${step.note}.</p>`);
      }
      // #1097: an aura-linked ability reads "already affected" BEFORE the save.
      let priorAffected = false;
      if (descriptor.priorState) {
        const prior = evaluatePriorState({ target, priorState: descriptor.priorState, source: combatant });
        priorAffected = prior.affected;
        if (prior.error) {
          await whisperGmContent(`<p>${item.name}: prior-state lookup failed for ${target.name} (${prior.error}); treated as not already affected.</p>`);
        }
      }
      const saveTraits = priorAffected ? (descriptor.greater?.saveTraits ?? []) : [];
      let saveDescriptor = saveTraits.length ? { ...descriptor, traits: [...new Set([...descriptor.traits, ...saveTraits])] } : descriptor;
      // #1785: a target not already affected saves against the sibling aura (Focused Gaze: its type, DC
      // and roll options); an affected one keeps the ability's own inline check.
      if (descriptor.baseSave && !priorAffected) {
        saveDescriptor = { ...saveDescriptor, save: descriptor.baseSave.type, dc: descriptor.baseSave.dc, rollOptions: descriptor.baseSave.options };
        gmLines.push(`${target.name}: not already affected, saves against the aura (${descriptor.baseSave.type} DC ${descriptor.baseSave.dc})`);
      }
      const rolledSave = await rollNpcAbilitySaveDetailed(combatant, target, item, saveDescriptor);
      const outcome = rolledSave?.outcome ?? null;
      // #1608: an alternative check names the statistic it rolled.
      const rolledNote = rolledSave?.rolled ? describeAlternativeRoll(rolledSave) : null;
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result" });
        gmLines.push(`${target.name}: no save result -- resolve by hand`);
        continue;
      }
      if (descriptor.immuneSeconds && target.segmentTokenId != null) {
        // #4393: each troop segment made its OWN save, so each gets the window on its OWN actor; written after every save of this use is rolled (a sibling's window never reads as this segment's)
        const own = segmentImmunity.get(target.id) ?? [];
        own.push(target.actor);
        segmentImmunity.set(target.id, own);
      } else if (descriptor.immuneSeconds && !immunityWritten.has(target.id)) {
        immunityWritten.add(target.id);
        await setNpcAbilityImmunityUntil(combat, item.id, target.id, worldTime + descriptor.immuneSeconds);
      }
      // #1097: "temporarily immune until the start of the source's next turn".
      const immuneWindow = descriptor.immuneUntil ? resolveImmuneUntil(descriptor.immuneUntil, { combat, source: combatant }) : null;
      if (immuneWindow?.roundTurn) await setNpcAbilityTurnImmunity(combat, item.id, target.id, immuneWindow.roundTurn);
      if (descriptor.oncePerTurnPerTarget) usedTargetIds.push(target.id);
      // #1785: remembered only now that a save was actually rolled.
      if (descriptor.oncePerRoundPerTarget) await setAbilityMemory(combat, combatant.id, roundUseKey(abilitySlug, target.id), combat.round ?? 0);
      if (descriptor.mode === "auto") {
        // #988: a failed save applies the rolled table entry.
        let degree = rolled && descriptor.degrees[outcome]?.randomTable ? rolled.entry.outcome : descriptor.degrees[outcome];
        let auraNotes = [];
        let raiseState = null;
        if (descriptor.family === "auraLinked") {
          // #1097: the greater block for an already-affected failure, a rolled
          // duration resolved once, and the GM notes for what can't be modeled.
          const picked = pickBlock({ descriptor, degree: outcome, affected: priorAffected });
          const resolved = await resolveBlockDurations(picked, rollDiceTotal);
          degree = resolved.block;
          auraNotes = [...collectGmNotes(picked), ...resolved.notes];
          // #1784: a `raise` ability (Consume Death) raises an existing condition this creature's own gaze
          // applied, instead of applying the fresh value.
          if (descriptor.raise) {
            raiseState = planRaise(descriptor.raise, target, combatant, outcome);
            if (raiseState) degree = { ...degree, conditions: degree.conditions.map((c) => (c.slug === descriptor.raise.slug ? { ...c, value: raiseState.value } : c)) };
          }
        } else if (descriptor.family === "override") {
          // #1103: a reviewed override may carry GM notes for the pieces the
          // module cannot model (Flash Web's sickened lock, Steal Breath's riders).
          // #2448: a rolled duration is rolled once per affected creature (this loop runs per target).
          const resolved = await resolveBlockDurations(degree, rollDiceTotal);
          auraNotes = [...collectGmNotes(degree), ...resolved.notes];
          degree = resolved.block;
        }
        let sustainOptions = {};
        let record = null;
        if (sustain && degree && !degree.none) {
          // #1102: escalation raises this ability's condition on a target it already affects.
          const prior = priorEntry?.targets?.find((t) => t.id === target.id) ?? null;
          const escalated = escalatedDegree(degree, outcome, descriptor.escalation, prior);
          degree = escalated.degree;
          record = {
            id: target.id,
            outcome,
            ...(escalated.values ? { values: escalated.values } : {}),
            ...(descriptor.compulsion && (!descriptor.compulsion.criticalFailureOnly || outcome === "criticalFailure") ? { compelled: true } : {}),
          };
          sustainOptions = {
            sustain: sustainTag,
            extraCtx: {
              effectFlags: { sustained: sustainFlags({ sourceTokenId: combatant.token?.id ?? null, abilitySlug, maxRounds: sustain.maxRounds ?? null }) },
              effectCreated: (effect) => {
                record.effectId = effect.id;
              },
            },
          };
        }
        // #1795: a basic save's damage (Focus Gaze against the Solar Flare aura): rolled once, scaled by the degree.
        const basicNote = descriptor.basicDamage ? await applyAuraBasicDamage(descriptor.basicDamage, outcome, target, combatant) : null;
        const applied = await applyNpcAbilityDegree(combat, combatant, item, target, degree, {
          dc: descriptor.dc,
          ...sustainOptions,
          // #1610: a destroyLiquids outcome only queues; the dialog after the loop deletes.
          extraCtx: { ...(sustainOptions.extraCtx ?? {}), queueDestruction: (entry) => destructionQueue.push(entry) },
        });
        // #1784: an unflagged Drained the gaze's aura applied is claimed once this creature raises it.
        if (raiseState?.claim) await claimRaisedCondition(target, descriptor.raise, raiseState);
        const selfNotes = await applySelfEffects(combatant, degree?.selfEffects);
        for (const note of auraNotes) await whisperGmContent(`<p>${item.name} vs ${target.name}: ${note}</p>`);
        if (record) sustained.push(record);
        // #1105: a random-table result names the roll that picked its effect.
        const rolledEntry = rolled && descriptor.degrees[outcome]?.randomTable ? `rolled ${rolled.total} on the d${descriptor.random.die}: ` : "";
        results.push({ targetId: target.id, outcome, applied: [basicNote, `${rolledEntry}${applied}`, ...selfNotes].filter(Boolean).join("; "), ...(rolledNote ? { rolledNote } : {}) });
      } else {
        const text = descriptor.degreeText?.[outcome];
        results.push({ targetId: target.id, outcome, ...(rolledNote ? { rolledNote } : {}) });
        gmLines.push(`${target.name}: apply by hand: ${text ?? "see the ability card"}`);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #915: ${item.name} against ${target.name} failed:`, err.message);
      results.push({ targetId: target.id, text: "not resolved" });
      gmLines.push(`${target.name}: failed (${err.message}) -- resolve by hand`);
    } finally {
      // #4383: a troop's caught segment names itself on every line it produced ("segment 2 of 2"), so the card lists each segment with its own save.
      const segment = segmentLabel(target).replace(/: $/, "");
      if (segment) for (const r of results.slice(firstResult)) r.segment ??= segment;
    }
  }
  for (const [id, actors] of segmentImmunity) await setNpcAbilityImmunityUntil(combat, item.id, id, worldTime + descriptor.immuneSeconds, { actors }); // #4393: read-before (wasImmune), write-after-all
  // #1610: the GM confirms which queued liquid items are destroyed (nothing is deleted before this).
  if (destructionQueue.length) await resolveItemDestruction({ item, queue: destructionQueue, results, gmLines });
  if (sustain && sustained.length) {
    await recordSustaining(combatant.actor, abilitySlug, buildSustainingEntry({ combat, combatant, item, descriptor, abilitySlug, sustained, priorEntry }));
  }
  if (descriptor.family === "override") { const appears = await revealForFrighten(combat, combatant, item); if (appears) gmLines.push(appears); } // #2874: Frighten reveals a poltergeist
  // #4306: an emanation or burst ability (Frightful Chorus) prints the #4190 troop geometry, GM-only, [] with no troop on either side; it re-measures for the note and never changes who was affected.
  if (descriptor.shape?.areaType === "emanation") gmLines.push(...emanationGeometryNote(combat, combatant, descriptor.shape.distanceFeet, item.name));
  else if (descriptor.shape?.areaType === "burst") gmLines.push(...shapeGeometryNote(combat, combatant, (combat.combatants?.get?.(candidate.centerId) ?? Array.from(combat.combatants ?? []).find((c) => c.id === candidate.centerId))?.token, { kind: "burst", feet: descriptor.shape.distanceFeet, name: item.name }));
  if (descriptor.riderText) gmLines.push(`Also applies (by hand): ${descriptor.riderText}`);
  if (descriptor.cardNote) gmLines.push(descriptor.cardNote);
  if (descriptor.mode === "auto" && descriptor.family === "sustained") gmLines.push("Outcome from the reviewed sustained-ability table");
  // #935: where an automatic outcome came from, for the GM's review.
  if (descriptor.mode === "auto" && descriptor.family === "inline") gmLines.push("Outcome parsed from the ability's inline text");
  if (descriptor.mode === "auto" && descriptor.family === "override") gmLines.push("Outcome from the reviewed override table");
  if (descriptor.mode === "auto" && descriptor.family === "auraLinked") gmLines.push("Outcome from the reviewed aura-linked table");
  return {
    performed: true,
    results,
    gmNote: gmLines.join("\n"),
    // #1097: recorded on the turn state by applyAgentDecision.
    ...(usedTargetIds.length ? { auraUsed: { abilityName: item.name, targetIds: usedTargetIds } } : {}),
  };
}

// Moved names the core still uses but did not export (it imports them back):
export { continueManualStrikeDamage, TWO_STRIKE_CORE, applyNpcGrabSave, executeFireThenUse, rollSwallowDamage, executeBundleWithBothHitRider, executeMultiStrikeVariant, applySaveSpellOutcomeMarked, castAreaSpellAndApplySavesMarked, saveOutcomeDeps, applyNpcOwnState, applyNpcFoeAreaDamage, applyNpcDrain, applyNpcDrainSoul, applyNpcSoulFeeding, applyNpcTrapSoul, executeSpellstrikeSupportMarked, executeNpcAbilityCandidate };
