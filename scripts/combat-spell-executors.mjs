/**
 * #2728 PR 5 of the recursive-group series: layers 8-13 of scripts/dungeon-combat.mjs (plus setOwnEventDeps / ownEventDepsOverride, which
 * PR 1 deferred), moved here verbatim -- the cast*Marked spell executors, own-event reactions, aura saves, applyBasicSaveDamage, the
 * dispel riders and the *_CORE spell host tables.
 * Everything below depends only on non-combat modules, on earlier combat-* modules and on itself.  It never imports the core
 * (#2388) and reaches the eight recursive-group seams only as `seam.*`; their registration stays in dungeon-combat.mjs.
 * The core re-exports every name it exported before and imports back the rest it still uses.
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { onceRoll } from "./area-damage-once.mjs"; // #4485
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { withControlExtras } from "./technology-control-combat.mjs"; // #2340
import { logNotOffered } from "./offered-options-log.mjs"; // #2143
import { executeBodyguardEffect } from "./icy-protection.mjs"; // #2149
import { readForces, recordAttack } from "./force-hostility.mjs";
import { parseSpellEffectUuid } from "./agent-candidates.mjs";
import { largerTempHp } from "./aura-linked-save.mjs";
import { loadTriggerTable, persistentBleedFrom, executeTriggerAbility } from "./npc-trigger-abilities.mjs"; // #1699, #1759
import { emitOwnEvent, applyTrackedDamage, finishOwnDamage, withOwnDamage, hasOffGuard, attackSawOffGuard, noteStrikeOffGuard } from "./npc-own-event.mjs"; // #1699, #1701
import { loadChooseOneTable } from "./npc-choose-one.mjs"; // #1701
import { applyEventHistory } from "./npc-event-history-apply.mjs"; // #1688
import { applyNearbyCreature } from "./npc-nearby-creature-apply.mjs"; // #1687
import { loadRiderTable } from "./npc-spell-weapon-riders.mjs"; // #1700
import { loadStrikeSaveTable } from "./npc-strike-save.mjs"; // #2379
import { resolveDrainBloodRider } from "./drain-blood-rider.mjs"; // #2369, #2368
import { resolveAttachRider } from "./attach-rider.mjs"; // #2738
import { resolveStrikeExposureRider } from "./strike-exposure-rider.mjs"; // #3665
import { healApplyArgs } from "./heal-args.mjs"; // #3228, #3277
import { getCarryTable } from "./npc-carry.mjs";
import { TRAMPLE_OUTCOME_TEXT } from "./npc-trample.mjs";
import { findSpellRider, cachedSpellRiderTable } from "./npc-spell-riders.mjs";
import { dispelEffect } from "./npc-dispel.mjs";
import { castInnateSpell } from "./npc-innate-cast.mjs";
import { erosionAuraBearers, auraInRange } from "./strike-equipment-riders.mjs";
import { mirrorImmunity, secondsWindow } from "./immunity-effect.mjs";
import { strikeDamageFormula } from "./creature-events.mjs"; // #1688
import { endNamedToggle } from "./npc-prose-execute.mjs";
import { loadRageTable } from "./npc-rage.mjs"; // #1668
import { withZoneTargetToggle } from "./prose-zones.mjs";
import { onRuneEvent, freeRuneHeld, handleRuneRemoveRequest } from "./trigger-rune.mjs"; // #1611
import { setTriggerHandler } from "./trigger-region-behavior.mjs"; // #1611
import { SOLIDIFY_MARKER } from "./area-move.mjs";
import { playStrikeSound, playSpellSaveSound, playHealSound } from "./dungeon-sound.mjs";
import { spellDamageType } from "./sound-slots.mjs"; // #2120
import { postStrikeRiderReminder, postCriticalSpecializationReminder, resolveGrabRider, resolveTailImpalement, resolveKnockdownRider, resolveAthleticsRider, PUSH_RIDER_SLUGS } from "./dungeon-strike-riders.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";
import { isSlotCast } from "./sustaining-steel.mjs"; // #1872
import { spellstrikeSpellRank } from "./spellstrike.mjs";
import { isDivineSlotCast } from "./agent-feature-state.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { selfSustainDeps } from "./impulse-sustain-deps.mjs"; // #2490
import { isHitOutcome } from "./npc-reactions.mjs";
import { squareRect, inEmanation } from "./npc-reactions-death.mjs";
import { applyAllyAssistReactions, preAttackAssist, recordFakeOutDamage } from "./gunslinger-ally-reactions.mjs"; // #2288
import { scheduleConditionRemoval } from "./condition-timers.mjs"; // #1030
import { segmentLabel, segmentViews, damageActorOf, createCopiesOnEachSegment } from "./troop-segments.mjs"; // #2231, #2530, #3047, #3445
import { stampedEffectSource } from "./extra-reaction.mjs"; // #3609: Create Opening's extra reaction and the effect stamps
import { strikeOrigin } from "./troop-strike-origin.mjs"; // #4384
import { troopConditionValueOf } from "./combat-condition-reads.mjs"; // #3602: decide-only condition reads cover every troop segment
import { tumbleThroughDeps } from "./tumble-through.mjs"; // #3610
import { MODULE_ID, postPublicChat, isDownedCharacter, combatantAllies, actionItemSlug, actorActionItems, reactionDecisionNote, auraCenterOf, strikeUsable, isMeleeStrikeAction, tokenCell, sameSideAs, beginDamageBy, AREA_SHAPES, strikeSoundContext, ensureImpaleTable, SAVE_OUTCOME_TEXT, dispelLine, carryBypass, isActiveGmClient, combatantById, applyNpcSelfHeal, writeLargerTempHp, rollSkillAgainstDc, degreeVsDc, postNpcSelfUsage, escHtml, endOfTargetsNextTurn, sustainedAlive, extendSustainedMark, whisperGmContent } from "./combat-primitives.mjs"; // #2388
import { isModuleCombat, maybeBreakStakePick, maybeRevealGoDark, combatantOpponents, lightFlatCheckMisses, pf2eDistanceFeet, setAbilityRecharge, getReactionUsed, markReactionUsed, featGatingTraits, RUNE_SOCKET, runeTokenView, hasLineOfSight, executeSustainingSteel, areaOriginFor, drawCriticalCardForStrike, rollStrikeDamageOverride, runOnDamageRedirect, planDispelCast, getNpcAbilityImmunityUntil, recordNpcAbilityExpiry, agentSelfEffectSource, rollSkillTotal, sustainHasEffect, appendAgentActionRecord, renderAgentTurnCard } from "./combat-leaves.mjs"; // #2388
import { isAbilityRecharged, resolveAreaSegmentRecipients, runeRemovalDeps, getAgentTurnState, saveAreaFor, tokensAdjacent, creaturesInShapeAt, areaGeometryNote, withMarkedToggle, sustainTargetInArea, sustainAlliesInView, strikeReachingTokens, strikeTargetToken } from "./combat-leaves-2.mjs"; // #2388
import { resolveReactions, applyDamageWithProtection, runeInteractDeps, executeDivineWeapon, coverInputFor } from "./combat-leaves-3.mjs"; // #2388
import { combatantTargets, applyTargetedByAttackReactions, pushTokenAway, executeFrenzy, proseDeps } from "./combat-leaves-4.mjs"; // #2388
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { seam } from "./combat-seams.mjs"; // #2728
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236, #4305: a leaf
import { isHazardCombatant } from "./hazard-turn.mjs"; // #4318: a hazard attacker never offers a reaction
import { offersBasicSaveReactions } from "./basic-save-reactions.mjs"; // #4318: a leaf
import { applyConditionWithReactions, rollSaveWithReactions, executeTossMove, withCoverBonus, applyOtherTriggeredReactions, resolveShieldBlockForHit, runPassiveEquipmentRiders } from "./combat-base-reactions.mjs"; // #2728 PR 3
import { rollNpcAbilitySave, resolveAllyProtection, ONGOING_CORE, runeEventDeps, triggerAbilityDeps, executeChooseOneStrike, drainBloodRiderDeps, afflictionDeps, applyNpcAbilityDegree, refreshSustainedTarget } from "./combat-ability-reactions.mjs"; // #2728 PR 4

/** #2145: the Foundry-bound steps runAuraEndTurnSaves takes through its deps bag. */
function auraSaveDeps(combat) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  return {
    isActiveGm: isActiveGmClient,
    isModuleCombat,
    auraCenterOf,
    distanceFeet: (center, token) => pf2eDistanceFeet(center, token, gridSize, gridDistanceFt),
    rollNpcAbilitySave,
    rollDamage: async (formula) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(formula);
      await roll.evaluate();
      return roll;
    },
    applyBasicSaveDamage,
    applyCondition: applyConditionWithReactions,
    scheduleRemoval: (c, target, slug, opts) => scheduleConditionRemoval(c, target, slug, opts, { record: recordNpcAbilityExpiry, endOfNextTurn: endOfTargetsNextTurn }),
    recordExpiry: recordNpcAbilityExpiry,
    chatLine: ({ bearer, aura, creature, outcome, save, dc, applied }) =>
      ChatMessage.create({
        content: game.i18n.format("PF2EDC.Dungeon.Combat.AuraOwnSaveChat", {
          bearer: esc(bearer), aura: esc(aura), creature: esc(creature), result: esc(SAVE_OUTCOME_TEXT[outcome] ?? outcome), save: esc(save), dc, applied: applied ? ` (${esc(applied)})` : "",
        }),
      }),
    whisperGm: whisperGmContent,
  };
}

/** #1611: module.mjs's ready hook -- connects the trigger Region behavior to
 * the rune handler, frees held creatures when a rune Region goes away
 * (expiry, Remove, combat end), and receives players' Remove clicks. */
export function registerTriggerRuneWiring() {
  setTriggerHandler((args) => onRuneEvent(args, runeEventDeps()));
  Hooks.on("deleteRegion", async (region) => {
    try {
      if (!isActiveGmClient() || !region?.getFlag?.(MODULE_ID, "zone")?.rune) return;
      await freeRuneHeld(region.parent, region.id, runeRemovalDeps(region.parent));
    } catch (err) {
      console.warn(`${MODULE_ID} | #1611: releasing a rune's held creature failed:`, err?.message);
    }
  });
  game.socket?.on?.(RUNE_SOCKET, (msg, senderId) =>
    handleRuneRemoveRequest(msg, senderId, {
      isActiveGM: isActiveGmClient,
      sceneOf: (id) => game.scenes?.get?.(id) ?? null,
      tokenOf: (scene, id) => runeTokenView(scene.tokens?.get?.(id), scene.grid?.size ?? 100),
      ownsToken: (userId, scene, id) => {
        const user = game.users?.get?.(userId);
        return !!user && scene.tokens?.get?.(id)?.actor?.testUserPermission?.(user, "OWNER") === true;
      },
      isGMUser: (userId) => game.users?.get?.(userId)?.isGM === true,
      reply: (userId, text) => ChatMessage.create({ content: `<p>${text}</p>`, whisper: [userId] }),
      ...runeInteractDeps(game.scenes?.get?.(msg?.sceneId)),
    }),
  );
}

/** #1699: runs a free trigger ability, then tells the GM what it could not automate. Spends no reaction. */
async function executeFreeTriggerAbility(combat, chosen) {
  const result = await executeTriggerAbility({ ...chosen, combat }, triggerAbilityDeps());
  if (result?.gmNote) await whisperGmContent(`<p>${foundry.utils.escapeHTML?.(String(result.gmNote)) ?? result.gmNote}</p>`);
  return result;
}

/** The executors for the own-event kinds; a free ability spends no reaction and posts its own card. */
export const executeOwnEventReaction = (combat, chosen, decision) =>
  chosen.def.shape === "tossMove" ? executeTossMove(combat, chosen, decision) // #2312: a reaction, not a free ability
  : chosen.def.kind === "frenzy" ? executeFrenzy(combat, chosen)
    : chosen.def.kind === "divineWeapon" ? executeDivineWeapon(combat, chosen)
      : chosen.def.kind === "sustainingSteel" ? executeSustainingSteel(combat, chosen)
      : chosen.def.kind === "bodyguardEffect" ? executeBodyguardEffect({ combat, reactor: chosen.reactor, ...chosen.ctx }, triggerAbilityDeps()) // #2149
      : chosen.def.kind === "debilitate" || chosen.def.kind === "chooseOneStrike" ? executeChooseOneStrike(combat, chosen)
        : executeFreeTriggerAbility(combat, chosen);

let ownEventDepsOverride = null;
/** Test seam: overrides parts of the own-event deps (null restores them). */
export function setOwnEventDeps(overrides) {
  ownEventDepsOverride = overrides;
}
const ownEventDeps = () => ({
  resolveReactions,
  execute: executeOwnEventReaction,
  loadTriggerTable: async () => { await loadTriggerTable(); await loadRageTable(); await loadRiderTable(); await loadChooseOneTable(); await loadStrikeSaveTable(); }, // #2379, #1669: the frenzy rows read the rage table; #1700: Divine Weapon the rider table; #1701: the choose-one table
  distanceFeet: (combat, a, b) => nearestSquares(a, b, combat.scene?.grid?.size ?? 100, (tA, tB, gz) => pf2eDistanceFeet(tA, tB, gz, combat.scene?.grid?.distance ?? 5)), // #4441
  logNotOffered: (combat, reactor, trigger, labels) => logNotOffered({ combat, reactor, trigger, labels }, { append: appendAgentActionRecord, render: renderAgentTurnCard }), // #2143
  ...(ownEventDepsOverride ?? {}),
});
/** #2845: the collaborators unleash-psyche.mjs gets (it never imports this file, #2388): the plain-save damage is applyBasicSaveDamage's full-damage branch. */
const UNLEASH_PSYCHE_CORE = Object.freeze({
  emanation: resolveAreaSegmentRecipients, rollSave: rollNpcAbilitySave, applyCondition: applyConditionWithReactions,
  applyFullDamage: (roll, target, attacker, item) => applyBasicSaveDamage(roll, "failure", target, attacker, { rollOptions: areaDamageOptionsFor({ item }) }), // #3385: area iff the ability text says options:area-damage
  postUsage: postNpcSelfUsage,
});

/**
 * #2088: createChatMessage (active GM only): a persistent bleed tick makes every creature within reach of the bleeding
 * one a reactor for `nearbyPersistentBleed` (Bloodletting). The bleeding creature's own ability does not fire (it is
 * not adjacent to itself); reach and the once-per-round frequency are the table entry's and the executor's checks.
 */
export async function handlePersistentBleedForBloodletting(message) {
  try {
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const bleed = persistentBleedFrom(message);
    if (!bleed) return;
    const combat = game.combats.contents.find((c) => (!bleed.sceneId || c.scene?.id === bleed.sceneId) && isModuleCombat(c));
    const damaged = combat?.combatants.find((c) => (bleed.targetTokenId && c === combatantForTokenId(combat, bleed.targetTokenId)) || (!bleed.targetTokenId && c.actorId === bleed.targetActorId));
    if (!damaged?.token) return;
    const ctx = { target: damaged, damageTypes: ["bleed"], damaged: bleed.amount };
    for (const reactor of combat.combatants) {
      if (reactor.id === damaged.id) continue;
      await emitOwnEvent(combat, reactor, "nearbyPersistentBleed", ctx, ownEventDeps());
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2088: persistent bleed reactions failed:`, err?.message ?? err);
  }
}

/** #1699: `ownSpellCast`, once per cast, right after the spell is cast. */
async function emitOwnSpellCast(combatant, { divineSlot = false, spell = null, entry = null } = {}) {
  // #1700: Divine Weapon reads divineSlot. #1872: Sustaining Steel reads the spell, the rank it was cast at and whether a
  // spell slot paid for it; a cast with no spell (the innate-cast sites) carries neither and never offers it.
  const ctx = { divineSlot };
  if (spell) {
    const rank = spell.rank ?? spellstrikeSpellRank(spell); // SpellPF2e#rank is the cast rank (pf2e.mjs 54452)
    Object.assign(ctx, { spell, spellRank: Number.isFinite(rank) ? rank : null, slotCast: isSlotCast(entry, spell) });
  }
  await emitOwnEvent(combatant?.combat, combatant, "ownSpellCast", ctx, ownEventDeps());
}

/**
 * #1699: `entry.cast(spell, opts)`, then the caster's `ownSpellCast`.
 * Known gap: PF2e's SpellcastingEntry#cast resolves void (no cast/cancel
 * signal), so a cancelled or declined cast still emits ownSpellCast; the
 * castInnateSpell sites can check `cast.cast` because that wrapper returns one.
 */
async function castSpellEntry(combatant, entry, spell, opts) {
  const cast = await entry.cast(spell, opts);
  await emitOwnSpellCast(combatant, { divineSlot: isDivineSlotCast(entry, spell), spell, entry });
  return cast;
}

const finishDamageBy = (combat, tracked, outcome) => { const c = combat ?? tracked?.attacker?.combat; const memo = recordFakeOutDamage(c, tracked); return finishOwnDamage(c, tracked, outcome, ownEventDeps()).then((r) => memo.then(() => r)); }; // #2288: Fake Out's damage memory, started beside (never before) the own-event emission, which keeps its synchronous start

// --- #960: save- and condition-triggered reactions -------------------------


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
      await applyBasicSaveDamage(roll, outcome, caster, reactor, { reactions: false }); // not-area: the one caster takes the feedback // dmg-reaction: counter Alter Dweomer's feedback is a reaction's own damage
      return outcome;
    },
  };
}

/** #1021: Retune / Reflect Spell (portal eater) turned a spell back on its
 * caster: the caster saves against its own DC and takes the damage, once per
 * redirect. The `noIntercept` marker stops the re-run being intercepted. */
async function applyRedirectedSpell(combatant, intercepted, spell, save, dc) {
  for (let i = 0; i < intercepted.redirects.length; i++) {
    const outcome = await rollSaveWithReactions(combatant.combat, combatant, combatant, save, dc, {});
    const damageRoll = await spell.rollDamage?.({ target: { document: combatant.token }, outcome, createMessage: true });
    await applyBasicSaveDamage(damageRoll, outcome, combatant, null, { rollOptions: areaDamageOptionsFor({ item: spell }), reactions: false }); // #3385 // dmg-reaction: self a redirected spell hurts its own caster
  }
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
  // #4393: a troop is caught SEGMENT by segment (each segment's own token in the emanation, its own save), the blast being an area ("make any checks or saves separately for each segment")
  const affected = Array.from(combat.combatants)
    .filter((c) => c.id !== blast.reactorId && c.token && c.actor && (!c.isDefeated || isDownedCharacter(c)))
    .flatMap((c) => segmentViews(c))
    .filter((c) => c.token && inEmanation(blast.rect, squareRect(c.token, gridSize), params.distanceFeet, blast.feetPerSquare));
  if (!affected.length) return affected;
  await withDialogsSuppressed(async () => {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const roll = new DamageRollClass(`(${params.damageFormula})[${params.damageType}]`);
    await roll.evaluate();
    for (const target of affected) {
      try {
        const saveStat = target.actor.saves?.[params.save];
        if (!saveStat) continue;
        const saveRoll = await rollStatisticForActor(target.actor, `save:${params.save}`, { dc: { value: params.dc }, createMessage: true }); // #2863
        const degree = saveRoll?.degreeOfSuccess;
        const outcome =
          degree != null
            ? ["criticalFailure", "failure", "success", "criticalSuccess"][degree]
            : (game.messages.contents.at(-1)?.flags?.pf2e?.context?.outcome ?? "failure");
        await applyBasicSaveDamage(roll, outcome, target, combat.combatants.get?.(blast.reactorId) ?? null, { rollOptions: areaDamageOptionsFor({ area: "burst" }) }); // #3385: the blast is a burst; #4318: its source is the self-destructing creature
      } catch (err) {
        console.error(`${MODULE_ID} | #959: Self-Destruct on ${target.name} failed:`, err?.message ?? err);
      }
    }
  });
  return affected;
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
   // #4393: a troop is in the aura SEGMENT by segment (each by its own token) and each segment rolls its own save ("make any checks or saves separately for each segment")
   for (const seg of segmentViews(creature)) {
    if (!auraInRange(combat, bearer, seg, aura.radiusFeet)) continue;
    try {
      const outcome = await rollNpcAbilitySave(bearer, seg, item, {
        save: aura.save,
        dc: aura.dc,
        traits: [...(item.system?.traits?.value ?? [])],
        rollOptions: [],
      });
      if (!outcome) {
        await whisperGmContent(`<p>${esc(segmentLabel(seg))}${esc(creature.name)}: ${esc(item.name)} ${aura.save} DC ${aura.dc}: no save result -- apply ${esc(aura.damage)} by hand.</p>`);
        continue;
      }
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      const roll = new DamageRollClass(aura.damage);
      await roll.evaluate();
      await applyBasicSaveDamage(roll, outcome, seg, bearer, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the aura text says options:area-damage
      await ChatMessage.create({
        content: `<p>${esc(bearer.name)}'s ${esc(item.name)}: ${esc(segmentLabel(seg))}${esc(creature.name)} ${esc(SAVE_OUTCOME_TEXT[outcome] ?? outcome)} on the ${esc(aura.save)} save (DC ${aura.dc}).</p>`,
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #979: ${item.name} against ${creature.name} failed:`, err?.message);
    }
   }
  }
}

/** #2230: the module's combat helpers mandible-frenzy.mjs takes through its deps bag (it imports nothing from this file). */
function costScaledDeps() {
  return { opponents: combatantOpponents, lineOfSight: hasLineOfSight, rollSave: rollNpcAbilitySave, applyBasicSaveDamage, areaOriginFor };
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
async function rollSharedDamageAndSaves(combat, mover, victims, { parts, save, dc, flavor, lead = "Damage", rollOptions = null, area = null }) {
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
        const outcome = await rollSaveWithReactions(combat, mover, victim, save, dc, area ? { area } : {}); // #3164: Spinning Crush's save carries area-effect
        if (!outcome) {
          lines.push(`${victim.name}: no save result -- resolve by hand`);
          continue;
        }
        await applyBasicSaveDamage(damageRoll, outcome, victim, mover, { rollOptions }); // area-option-from-caller: #3385 the caller's areaDamageOptionsFor( result
        results.push({ targetId: victim.id, target: victim, outcome, text: TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage" }); // #4393: `target` is the very victim (a troop segment view shares its combatant's id), so a rider lands on the segment that failed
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
  gmLines.push(...areaGeometryNote(combat, { kind: shape === "emanation" ? "emanation" : "burst", feet, name: item.name, user: combatant, centre: center, exclude }, targets)); // #4190: GM-only, [] with no troop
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
        results.push({ targetId: creature.id, text: `${segmentLabel(creature)}${save} DC ${dc}: no save result`, tone: "neutral" });
        gmLines.push(`${creature.name}: ${save} DC ${dc}: no save result -- resolve by hand`);
        continue;
      }
      await applyBasicSaveDamage(roll, outcome, creature, combatant, { rollOptions: areaDamageOptionsFor({ item, area: shape }) }); // #3385
      const failed = outcome === "failure" || outcome === "criticalFailure";
      results.push({
        targetId: creature.id,
        text: `${segmentLabel(creature)}${SAVE_OUTCOME_TEXT[outcome]}`,
        tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral",
      });
    } catch (err) {
      console.error(`${MODULE_ID} | #1063: ${item.name}'s area save against ${creature.name} failed:`, err?.message);
      gmLines.push(`${creature.name}: ${item.name}'s area effect failed (${err?.message}) -- apply by hand`);
    }
  }
  return { results, gmLines };
}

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
    await applyBasicSaveDamage(roll, outcome, target, combatant); // not-area: Constrict hits the one grabbed creature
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
      ? Array.from(combat.combatants ?? []).filter((c) => c.id !== target.id && !c.isDefeated && c.token).flatMap((c) => segmentViews(c).filter((v) => tokensAdjacent(v, target, gridSize))) // #4393: per adjacent segment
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
    await applyBasicSaveDamage(roll, outcome, creature, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // #3385: area iff the ability text says options:area-damage
    const failed = outcome === "failure" || outcome === "criticalFailure";
    results.push({ targetId: creature.id, text: SAVE_OUTCOME_TEXT[outcome], tone: enemyIds.has(creature.id) ? (failed ? "success" : "failure") : "neutral" });
  }
  if (!affected.length) results.push({ targetId: target.id, text: "no creature adjacent", tone: "neutral" });
  return { attacks: 0, strikeRecords: [], results, gmLines };
}

/**
 * #1047: Drain Magic. Dispel Magic on the creature the jaws Strike hit (its
 * best spell effect); a counteract of rank R sets the caster's temporary HP
 * to max(current, multiplier x R) -- temp HP never stack. Not an attack.
 * Nothing to dispel or a failed cast aborts (`{ aborted: true }`).
 */
async function executeLastActionDispel(combat, combatant, item, descriptor, target) {
  const { params } = descriptor;
  const plan = planDispelCast(combat, combatant, target, params.spellSlug);
  if (!plan) return { aborted: true, reason: "nothing to dispel" };
  const cast = await castInnateSpell({ combatant, spellSlug: params.spellSlug, target });
  if (!cast.cast) return { aborted: true, reason: `${params.spellSlug} could not be cast` };
  await emitOwnSpellCast(combatant); // #1699
  const result = await dispelEffect({ chosen: plan.chosen, modifier: cast.attackMod, dc: plan.dc, spellRank: cast.rank });
  const label = plan.chosen.effect.name ?? "an effect";
  const parts = [dispelLine(item.name, label, plan.dc, result)];
  const gmLines = [];
  if (result.counteracted) {
    const gained = params.tempHpMultiplier * result.counteractedRank;
    const hp = combatant.actor?.system?.attributes?.hp;
    const current = Number(hp?.temp ?? 0) || 0;
    if (gained > current) {
      try {
        await combatant.actor.update({ "system.attributes.hp.temp": gained });
        parts.push(`gains ${gained} temporary HP`);
      } catch (err) {
        console.error(`${MODULE_ID} | #1047: ${item.name}'s temp HP failed:`, err?.message);
        gmLines.push(`${item.name}: could not set ${gained} temporary HP -- apply by hand`);
      }
    } else {
      parts.push(`already has ${current} temporary HP (not lowered)`);
    }
  }
  return {
    attacks: 0,
    strikeRecords: [],
    results: [{ targetId: target.id, text: parts.join("; "), tone: result.counteracted ? "success" : "neutral" }],
    gmLines,
  };
}

/**
 * #1047: Dispelling Strike (balor, leydroth, treerazer), a free action once
 * per round: when the creature hits with a Strike it casts its innate Dispel
 * Magic at the best dispellable effect on the creature struck. Run at every
 * module-owned Strike's post-hit seam. Only a hit casts; nothing dispellable
 * (or no innate Dispel Magic, or already used this round) casts nothing and
 * spends nothing -- the Strike is unchanged. The counteract roll is always
 * reported. Never throws; returns `{ line }` (also put in `report.dispel`
 * when the caller passed a report) or null. `deps` are test seams.
 */
export async function runDispellingStrikeRider(combat, combatant, target, outcome, report = null, deps = {}) {
  try {
    if (!isHitOutcome(outcome) || target?.isDefeated) return null;
    const actor = combatant?.actor;
    const rider = actorActionItems(actor)
      .map((item) => findSpellRider(item, cachedSpellRiderTable()))
      .find((found) => found?.shape === "dispelRider");
    if (!rider) return null;
    if (rider.params.oncePerRound && actor.getFlag?.(MODULE_ID, "dispelStrikeRound") === combat?.round) return null;
    const plan = planDispelCast(combat, combatant, target, rider.params.spellSlug);
    if (!plan) return null;
    const cast = await castInnateSpell({ combatant, spellSlug: rider.params.spellSlug, target });
    if (!cast.cast) return null;
    await emitOwnSpellCast(combatant); // #1699
    if (rider.params.oncePerRound) await actor.setFlag?.(MODULE_ID, "dispelStrikeRound", combat?.round);
    const result = await dispelEffect(
      { chosen: plan.chosen, modifier: cast.attackMod, dc: plan.dc, spellRank: cast.rank },
      { rollCounteract: deps.rollCounteract, deleteEffect: deps.deleteEffect, rng: deps.rng },
    );
    const line = dispelLine(`${combatant.name}'s Dispelling Strike`, plan.chosen.effect.name ?? "an effect", plan.dc, result);
    if (report) report.dispel = line;
    try {
      await ChatMessage.create({ content: `<p>${escHtml(line)}</p>` });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1047: posting the Dispelling Strike line failed:`, err?.message);
    }
    return { line };
  } catch (err) {
    console.error(`${MODULE_ID} | #1047: Dispelling Strike failed:`, err?.message ?? err);
    return null;
  }
}

async function rollAndApplyStrikeAtVariantMarked(
  combat,
  combatant,
  target,
  actionSlug,
  variantIndex,
  extras = null,
) {
  // #1402: a caller that already chose the exact Strike (Vengeful Throw's thrown
  // Spear, which shares its slug with the melee Spear) passes it in `extras.strikeAction`.
  const strike =
    extras?.strikeAction ??
    (combatant.actor?.system?.actions ?? []).find(
      (a) =>
        strikeUsable(a) &&
        (a.item?.slug ?? a.slug ?? a.label) === actionSlug,
    );
  if (!strike) return null;
  // #1083: see rollAndApplyStrike -- record only an attack that proceeds.
  if (readForces(combat)) await recordAttack(combat, combatant, target);
  // #1424: see rollAndApplyStrike -- the concealed/hidden flat check.
  if (await lightFlatCheckMisses(combat, combatant, target, { ignoreConcealment: extras?.ignoreConcealment === true })) return "failure"; // #1879

  const prevShowCheck = game.user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevShowDamage = game.user.flags?.pf2e?.settings?.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    // #1046: the toggle spans the attack AND damage rolls (Nothing Personal's is a damage-domain toggle).
    const origin = strikeOrigin(combat, combatant, target, strike, { coverInputFor, reachingTokens: (tokens, tgt) => strikeReachingTokens(combat, strike, tokens, tgt, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5), targetTokenFor: (from, tgt) => strikeTargetToken(combat, strike, from, tgt, combat.scene?.grid?.size ?? 100, combat.scene?.grid?.distance ?? 5) }); // #4384: a troop attacks from the segment that flanks / has the least cover
    const toggled = await withMarkedToggle(combat, combatant, target, "strike", () => withZoneTargetToggle(combat, combatant, target, () => withCoverBonus(combat, origin.attacker, target, async () => {
      const targetRef = { document: origin.targetToken ?? target.token }; // #4450: a troop target's nearest in-reach segment
      const variant =
        origin.strike.variants[Math.min(variantIndex, origin.strike.variants.length - 1)];
      const offGuardBefore = hasOffGuard(target.actor); // #1699: read before the roll and its riders
      await variant.roll({
        target: targetRef,
        createMessage: true,
        ...(extras?.rollOptions?.length ? { options: [...extras.rollOptions] } : {}),
        ...(await preAttackAssist(combat, combatant, target, withControlExtras(combat, combatant, target, extras))), // #2288, #2340: extras.modifiers plus Fake Out's
      });
      // #976: see rollAndApplyStrike -- capture the attack message before
      // any rider can post a newer one.
      const attackMessage = game.messages.contents.at(-1);
      noteStrikeOffGuard(combatant.id, target.id, offGuardBefore || attackSawOffGuard(attackMessage)); // #1701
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
      const reactedOutcome = await applyAllyAssistReactions(combat, combatant, target, attackMessage, await applyOtherTriggeredReactions(combat, combatant, target, attackMessage, acOutcome), strike); // #2288
      // #1876: Final Shot -- "If you roll a success, the attack is instead a critical success."
      const outcome = extras?.upgradeSuccessToCrit && reactedOutcome === "success" ? "criticalSuccess" : reactedOutcome;
      await maybeBreakStakePick(combatant.actor, strike.item, outcome); // #1249
      await maybeRevealGoDark(combatant.actor, strike.item); // #1394
      const natural = naturalD20(attackMessage?.rolls?.[0]);
      const soundContext = strikeSoundContext(strike, target, attackMessage);
      playStrikeSound(outcome, soundContext);
      await postStrikeRiderReminder(combatant, strike, outcome);
      await resolveGrabRider(combatant, target, strike, outcome, combat);
      await ensureImpaleTable(combatant); // #1863: Tail Impalement
      await resolveTailImpalement(combatant, target, strike, outcome, combat, getCarryTable());
      await resolveKnockdownRider(combatant, target, strike, outcome);
      await resolveDrainBloodRider(combat, combatant, target, strike, outcome, drainBloodRiderDeps(combat, combatant)); // #2369
      await resolveAttachRider(combat, combatant, target, strike, outcome); // #2738
      await resolveStrikeExposureRider(combat, combatant, target, strike, outcome, { afflictions: afflictionDeps }); // #3665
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
            const protection = await resolveAllyProtection(combat, combatant, target, { allowPlayers: true, incomingDamage: Number(finalRoll.total) || 0, allowNpc: true }); // #962/#1386/#1030, #1887 (AI attacker, awaitable)
            const tracked = beginDamageBy(combatant, target, finalRoll, "strike", { offGuardBefore, attackMessage, limb: strike.slug, melee: isMeleeStrikeAction(strike) }); // #1699, #1701, #2379
            await withOwnDamage(tracked, async () => { // #1699: a throw drops the damage-source note
              await applyTrackedDamage(tracked, () => applyDamageWithProtection(target.actor, {
                damage: finalRoll,
                token: target.token,
                outcome,
                ...(shieldBlock ? { shieldBlockRequest: true } : {}),
              }, protection));
              await seam.applyDefeatIfReducedToZero(target);
              await finishDamageBy(combat, tracked, outcome); // #1699
            });
          }
          // See rollAndApplyStrike's identical comment -- the crit-spec
          // Note (#36) only ever lands on this damage message, not the
          // attack-roll one `outcome` came from.
          await postCriticalSpecializationReminder(combatant, outcome);
        }
        // #1047: Dispelling Strike (balor, leydroth, treerazer).
        await runDispellingStrikeRider(combat, combatant, target, outcome, extras?.report);
        // #979: passive equipment riders (Destructive Strike, ...).
        await runPassiveEquipmentRiders(combat, combatant, target, outcome, strike, dealtRoll, extras?.report, { shieldBlocked });
      }
      return outcome;
    })));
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
export async function applyBasicSaveDamage(damageRoll, outcome, target, attacker = null, { bypass = null, skipIWR = false, rollOptions = null, iwrBypass = null, reactions = true } = {}) {
  if (!damageRoll || outcome === "criticalSuccess") return;
  const scaled =
    outcome === "success"
      ? await damageRoll.alter(0.5, 0)
      : outcome === "criticalFailure"
        ? await damageRoll.alter(2, 0)
        : damageRoll; // failure: full damage, unscaled
  carryBypass(scaled, bypass); // #1871: alter() returns a new roll with fresh options
  // #1699: with an attacker in scope the source is noted before the damage and its own-event triggers follow.
  const tracked = beginDamageBy(attacker, target, scaled, "save");
  await withOwnDamage(tracked, async () => { // a throw drops the damage-source note
    const args = {
      damage: scaled,
      token: target.token,
      outcome,
      ...(skipIWR ? { skipIWR: true } : {}), // #2981: the Pleroma's sphere damages "regardless of its normal immunities"
      ...(iwrBypass ? { pf2edcIwr: iwrBypass } : {}), // #3329: the one-shot immunity-only key the applyDamage wrapper consumes (reaction-intercept.mjs)
      ...(rollOptions ? { rollOptions: new Set(rollOptions) } : {}), // #3248: e.g. ["area-damage"] so an area-damage weakness applies; #3249: pf2e wants a Set (it calls .has at 0 HP)
    };
    // #4318 (#4305): an enemy creature's own ability damaging a creature on the other side offers the damaged creature's damage reactions (Iron Command, ...) through the #4236
    // seam by default; a caller that must not (a Strike's own line, a reaction's rider, a hazard, persistent or environmental damage) passes `reactions: false` and says why.
    // The seam applies through the target's own actor, so a troop's segment actor (a different damage actor) keeps the plain call.
    const viaSeam = offersBasicSaveReactions({ attacker, target, reactions, combatantOpponents, damageActorOf, isHazardCombatant });
    await applyTrackedDamage(tracked, () => (viaSeam
      ? offerEnemyDamageReactions(attacker.combat, attacker, target, args) // dmg-reaction: wired a basic-save funnel's damage
      : damageActorOf(target).applyDamage(args))); // dmg-reaction: helper the plain branch when no reaction is offered
    await seam.applyDefeatIfReducedToZero(target);
    if (attacker) await finishDamageBy(null, tracked, outcome);
  });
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
    await castSpellEntry(combatant, entry, spell, { target: primaryRef, createMessage: true });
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
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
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

async function castHealSpellAndApplyMarked(combatant, target, spellId, entryId) {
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
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell })); // dmg-reaction: heal heal spell
      if (healRoll.total > 0) playHealSound(); // #2120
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
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const effectDoc = await fromUuid(effectUuid);
    if (!effectDoc) return null;
    await createCopiesOnEachSegment(target, effectDoc.toObject()); // #3489: every segment of a troop ally
    return effectDoc.name;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
    });
  }
}

async function castDualHealAndApplyMarked(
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
    await castSpellEntry(combatant, entry, spell, { target: targetRef, createMessage: true });
    const healRoll = await spell.rollDamage?.({
      target: targetRef,
      createMessage: true,
    });
    if (healRoll?.total != null) {
      await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total + bonus, token: target.token, item: spell })); // dmg-reaction: heal heal spell
      if (healRoll.total + bonus > 0) playHealSound(); // #2120
    }
    return healRoll?.total != null ? healRoll.total + bonus : null;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

async function castDualAreaAndApplyMarked(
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
    await castSpellEntry(combatant, entry, spell, { createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    const area = saveAreaFor(combatant.combat, combatant, spell.system?.area?.type, areaCtx); // #1452
    // #4485: ONE damage roll for the harmed targets (owner ruling); the heal loop below is healing and keeps its own rolls
    const sharedHarm = onceRoll(() => spell.rollDamage?.({ target: { document: harmTargets[0]?.token }, createMessage: true }));
    for (const target of harmTargets) {
      const saveStat = target.actor?.saves?.[save];
      if (!saveStat) continue;
      const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell, area });
      playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
      const damageRoll = await sharedHarm();
      await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
      outcomes.push({ targetId: target.id, effect: "harm", outcome });
    }
    for (const target of healTargets) {
      const targetRef = { document: target.token };
      const healRoll = await spell.rollDamage?.({
        target: targetRef,
        createMessage: true,
      });
      if (healRoll?.total != null) {
        await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell })); // dmg-reaction: heal heal spell
      }
      outcomes.push({
        targetId: target.id,
        effect: "heal",
        healed: healRoll?.total ?? null,
      });
    }
    if (outcomes.some((o) => o.healed > 0)) playHealSound(); // #2120: once per area heal
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

async function castTargetCountSpellAndApplyMarked(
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
    await castSpellEntry(combatant, entry, spell, { target: primaryRef, createMessage: true });
    const dc = entry.statistic?.dc?.value ?? 10;
    const outcomes = [];
    for (const target of targets) {
      const targetRef = { document: target.token };
      if (save) {
        const saveStat = target.actor?.saves?.[save];
        if (!saveStat) continue;
        const outcome = await rollSaveWithReactions(combatant.combat, combatant, target, save, dc, { spell });
        playSpellSaveSound(outcome, { damageType: spellDamageType(spell) });
        const damageRoll = await spell.rollDamage?.({
          target: targetRef,
          outcome,
          createMessage: true,
        });
        await applyBasicSaveDamage(damageRoll, outcome, target, combatant, { rollOptions: areaDamageOptionsFor({ item: spell }) }); // #3385: the spell rule
        outcomes.push({ targetId: target.id, outcome });
      } else {
        const healRoll = await spell.rollDamage?.({
          target: targetRef,
          createMessage: true,
        });
        if (healRoll?.total != null) {
          await target.actor.applyDamage(healApplyArgs({ amount: healRoll.total, token: target.token, item: spell })); // dmg-reaction: heal heal spell
        }
        outcomes.push({ targetId: target.id, healed: healRoll?.total ?? null });
      }
    }
    if (outcomes.some((o) => o.healed > 0)) playHealSound(); // #2120: once per area heal
    return outcomes;
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevShowCheck,
      "flags.pf2e.settings.showDamageDialogs": prevShowDamage,
    });
  }
}

/**
 * #1688: applies a reviewed event-history entry (npc-event-history-apply.mjs holds the logic; this builds its
 * Foundry-touching deps from the helpers the precedent families use). `candidate` is the live
 * `eventHistoryCandidate` result.
 */
async function applyNpcEventHistory(combat, combatant, item, entry, candidate) {
  const target = combatantById(combat, candidate.targetId);
  const slug = actionItemSlug(item);
  const deps = {
    ...tumbleThroughDeps(combat, combatant, item), // #3610
    createEffect: async (recipient, uuid, until = null) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(recipient, await stampedEffectSource(agentSelfEffectSource(combatant, item, effect, recipient, { until }), combatant))).ok; // #3445: every troop segment; #3609: the Create Opening and incoming-attack stamps
      } catch (err) {
        console.error(`${MODULE_ID} | #1688: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    grantTempHp: async (actor, amount) => {
      const existing = actor.system?.attributes?.hp?.temp ?? 0;
      const next = largerTempHp(existing, amount);
      if (next !== existing) await actor.update({ "system.attributes.hp.temp": next });
    },
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    // #1587 Feed: the Strike's own damage rolls evaluated minimised, applied once (resistances and weaknesses honoured by applyDamage).
    minimumStrikeDamage: async (victim, limb) => {
      const formula = strikeDamageFormula(combatant.actor?.items, limb);
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      if (!formula || !DamageRollClass) return { performed: false };
      const roll = await new DamageRollClass(formula).evaluate({ minimize: true });
      await applyBasicSaveDamage(roll, "failure", victim, combatant, { reactions: false }); // not-area: a Strike's damage // dmg-reaction: counter a Strike's own damage line offers its reactions through the Strike seam
      return { performed: true, total: roll.total };
    },
    conditionValue: (actor, condition) => troopConditionValueOf(actor, condition, { rethrow: true }),
    raiseCondition: async (actor, condition, value, flags = null) => {
      const existing = actor.getCondition?.(condition) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      const made = await actor.increaseCondition(condition, { value: existing ? value - current : value });
      for (const [key, flagValue] of Object.entries(flags ?? {})) await made?.setFlag?.(MODULE_ID, key, flagValue);
      return { applied: true };
    },
    removeCondition: (actor, condition) => actor.decreaseCondition(condition, { forceRemove: true }),
    lowerCondition: async (actor, condition, by) => {
      for (let i = 0; i < by && actor.getCondition?.(condition); i += 1) await actor.decreaseCondition(condition); // per-actor: each decrease edits this segment's own condition item
    },
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    recordExpiry: recordNpcAbilityExpiry,
    now: () => globalThis.game?.time?.worldTime ?? 0,
    writeImmunity: async (immuneTarget, seconds) => {
      try {
        const now = globalThis.game?.time?.worldTime ?? 0;
        const live = Object.fromEntries(
          Object.entries(immuneTarget.actor.flags?.[MODULE_ID]?.abilityImmunity ?? {}).filter(([, until]) => typeof until === "number" && until > now),
        );
        await immuneTarget.actor.setFlag(MODULE_ID, "abilityImmunity", { ...live, [slug]: now + seconds });
        await mirrorImmunity({ targetActor: immuneTarget.actor, sourceActor: combatant.actor, item, window: secondsWindow(now + seconds, () => now) });
      } catch (err) {
        console.error(`${MODULE_ID} | #1688: recording ${item.name}'s immunity failed:`, err?.message);
      }
    },
  };
  const victims = candidate.victimIds ? candidate.victimIds.map((id) => combatantById(combat, id)).filter(Boolean) : null; // #2799: a `targets: "damaged"` rider's creatures
  return applyEventHistory({ combat, combatant, item, entry, target, damagedIds: candidate.damagedIds ?? [], victims, slug }, deps);
}

// --- #1700: Volcanic Purge ---------------------------------------------------------------------------------------

/**
 * #1687: applies a reviewed nearby-creature entry (npc-nearby-creature-apply.mjs holds the logic; this builds its
 * Foundry-touching deps from the helpers the precedent families use). `live` is the `nearbyCandidate` result.
 */
async function applyNpcNearbyCreature(combat, combatant, item, { entry, hit, count }) {
  const target = entry.rider ? combatantById(combat, hit.id) : null;
  const deps = {
    heal: (formula) => applyNpcSelfHeal(combatant, item, { params: { formula } }),
    rollSave: (saveTarget, descriptor) => rollNpcAbilitySave(combatant, saveTarget, item, descriptor),
    rollDamage: async (formula, damageType) => {
      const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
      return new DamageRollClass(`(${formula})[${damageType}]`).evaluate();
    },
    applyBasicSave: (roll, outcome, saveTarget) => applyBasicSaveDamage(roll, outcome, saveTarget, combatant, { rollOptions: areaDamageOptionsFor({ item }) }), // #3385: area iff the ability text says options:area-damage
    raiseCondition: async (actor, condition, value) => {
      const existing = actor.getCondition?.(condition) ?? null; // per-actor: the raise edits this segment's own condition item
      const current = existing?.value ?? 0;
      if (existing && current >= value) return { applied: false };
      await actor.increaseCondition(condition, { value: existing ? value - current : value });
      return { applied: true };
    },
    createEffect: async (uuid) => {
      try {
        const effect = await fromUuid(uuid);
        if (typeof effect?.toObject !== "function") return false;
        return (await createCopiesOnEachSegment(combatant, agentSelfEffectSource(combatant, item, effect, combatant))).ok; // #3445: every troop segment
      } catch (err) {
        console.error(`${MODULE_ID} | #1687: applying ${item.name}'s effect failed:`, err?.message);
        return false;
      }
    },
    grantTempHp: writeLargerTempHp,
    endToggle: async (name) => endNamedToggle(combatant.actor, name, await proseDeps()), // #3234
  };
  return applyNearbyCreature({ combatant, item, entry, hit, target, count }, deps);
}

/** #2213: the core collaborators diabolic-impalement.mjs gets (it never imports this file, #2388). */
const DIABOLIC_IMPALEMENT_CORE = Object.freeze({ actionItemSlug, featGatingTraits, rollSkillAgainstDc, getAgentTurnState, applyBasicSaveDamage, whisperGmContent });

/** #3958: the core collaborators battle-form-spells.mjs gets (it never imports this file, #2388); the globals are read at call time. */
const BATTLE_FORM_SPELL_CORE = Object.freeze({ castSpellEntry, fromUuid: (uuid) => fromUuid(uuid), user: () => game.user });

/** #1991: what wall-of-fire-execute.mjs reads from the combat core (exported: module.mjs registers its hooks with it). */
export const WALL_OF_FIRE_CORE = Object.freeze({
  castSpellEntry, isActiveGm: isActiveGmClient, isModuleCombat, hasLineOfSight, gmCard: whisperGmContent, worldTime: () => globalThis.game?.time?.worldTime ?? 0,
  opponentsOf: combatantTargets, alliesOf: combatantAllies, applyBasicSaveDamage, chatLine: postPublicChat,
  rollDamage: async (formula) => { const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"); const roll = new DamageRollClass(formula); await roll.evaluate(); return roll; },
});

/** #2765: false-foe.mjs's core: the ongoing core plus the Deception roll and the target's own enemies. */
const FALSE_FOE_CORE = Object.freeze({ ...ONGOING_CORE, combatantAllies, rollSkillTotal, degreeVsDc });

export const SPELL_DEGREE_CORE = Object.freeze({ castSpellEntry, rollSaveWithReactions, applyDegree: applyNpcAbilityDegree, getImmunityUntil: getNpcAbilityImmunityUntil, markHeld: (victim, marker) => (victim.token?.document ?? victim.token)?.setFlag?.(MODULE_ID, SOLIDIFY_MARKER, marker), heldMarker: (victim) => (victim.token?.document ?? victim.token)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null }); // #3988: the Escape marker of a row's hold; #3685: the core collaborators spell-degree-cast.mjs gets (it never imports this file, #2388)

/**
 * #1795: a basic save's damage for an aura-linked ability whose damage was read from its sibling aura
 * (`{ formula, damageType }`): rolled once and applied as a basic save (none on a critical success, half
 * on a success, full on a failure, double on a critical failure). Returns the card text, or a hand-apply
 * note when it could not be applied. Never throws: the ability's conditions still apply.
 */
async function applyAuraBasicDamage(basic, outcome, target, attacker = null) {
  if (outcome === "criticalSuccess") return null;
  const label = `${basic.formula} ${basic.damageType}`;
  try {
    const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
    const roll = new DamageRollClass(`${basic.formula}[${basic.damageType}]`);
    await roll.evaluate();
    await applyBasicSaveDamage(roll, outcome, target, attacker, { rollOptions: basic.rollOptions ?? [] }); // area-option-from-caller: basic.rollOptions is the sibling aura's own @Damage |options: tail (siblingDamageOf, #3635), never added here
    const scale = outcome === "success" ? "half" : outcome === "criticalFailure" ? "double" : "full";
    return `${label} damage (${scale})`;
  } catch (err) {
    console.error(`${MODULE_ID} | #1795: applying ${label} damage failed:`, err?.message);
    return `${label} damage could not be applied -- apply it by hand`;
  }
}

function sustainDepsFor(combat, combatant) {
  return {
    combat,
    targetOf: (id) => combatantById(combat, id),
    isAlive: sustainedAlive,
    inArea: (target, entry) => sustainTargetInArea(combat, combatant, target, entry),
    hasEffect: (target, entry, t) => sustainHasEffect(combatant, target, entry, t),
    refreshTarget: (target, t, entry) => refreshSustainedTarget(combat, combatant, target, t, entry),
    nextUntil: () => endOfTargetsNextTurn(combat, combatant.id),
    alliesInView: (entry) => sustainAlliesInView(combat, combatant, entry).filter((c) => !c.trusted),
    extendMark: (target, t, entry, designated) => extendSustainedMark(combat, combatant, target, t, entry, designated),
    whisper: whisperGmContent,
    ...selfSustainDeps(combatant.actor, combat), // #2490: a self-flagged record's effect check and extender
  };
}

// Moved names the core still uses but did not export (it imports them back):
export { DIABOLIC_IMPALEMENT_CORE, auraSaveDeps, costScaledDeps, FALSE_FOE_CORE, executeFreeTriggerAbility, ownEventDeps, sustainDepsFor, UNLEASH_PSYCHE_CORE, spellInterceptDeps, detonateBlast, finishDamageBy, rollSharedDamageAndSaves, emitOwnSpellCast, executeConstrictLike, executeLastActionFollowUp, executeLastActionDispel, rollAndApplyStrikeAtVariantMarked, applyRedirectedSpell, castSpellEntry, castHealSpellAndApplyMarked, castDualHealAndApplyMarked, castDualAreaAndApplyMarked, castTargetCountSpellAndApplyMarked, applyNpcEventHistory, applyNpcNearbyCreature, applyAuraBasicDamage, castBuffSpellAndApply, BATTLE_FORM_SPELL_CORE };
