/**
 * #963: the interception layer for defensive NPC reactions. #931/#960 can only
 * react to a PLAYER's attack, damage or condition after the system produced
 * it; this layer decides synchronously, from replicated data, BEFORE the
 * result lands, using only public Foundry hooks plus one guarded method
 * wrapper:
 *  - `preCreateChatMessage`: an AC-bonus reaction (Wing Deflection, Ghost
 *    Dodge, Swat Projectile) corrects a player Strike's attack card so a hit
 *    that the bonus turns into a miss is created as a miss. The message
 *    carries a `reactionIntercept` flag; the ACTIVE GM's `createChatMessage`
 *    handler commits it (reaction used, announcement, the paired damage roll
 *    skipped) -- the flag on the message is the relay, no socket needed, and
 *    the commit re-checks the authoritative reaction-used state.
 *  - the same pair of hooks for a player's spell-cast card (#1391): the
 *    `spellCast` reactions of #1021 are decided on the casting client and
 *    committed by the GM from a `spellReaction` flag.
 *  - `preCreateItem` (GM client only): a harmful condition is cancelled before
 *    it exists (Slough Skin); the commit runs on that same GM client.
 *  - `ActorPF2e#applyDamage` wrapper (GM client only): Shield Block is
 *    committed first, then the damage is applied with `shieldBlockRequest`.
 * Decisions are deterministic (no agent-service call). Every entry point is
 * fail-open: an error leaves the roll/condition/damage untouched, a GM kill
 * switch (`reactionInterception` setting) is read on every call, and when the
 * layer is off or the system version is unverified the #931/#960 retroactive
 * paths remain.
 *
 * #1392 save cards: a `saving-throw` card the system rolled for an AI-controlled
 * saver is corrected by `interceptSaveMessage` (same `preCreateChatMessage` seam)
 * when a DETERMINISTIC reaction (Golden Luck, Reality Twist, Abrogation of
 * Consequences, Free Mind, a character's save-bonus feat) improves its degree. The
 * reroll reactions stay on #1035's `Check.roll` path.
 * Gate verdict (pf2e 8.7.2, /srv/foundry/data/Data/systems/pf2e/pf2e.mjs): nothing in
 * the system reads a saving-throw message's `flags.pf2e.context.outcome` after the
 * card exists except (a) the damage card's own Apply button, which reads the DAMAGE
 * card's outcome (:55688, never the save's), and (b) the card's rendered flavor; the
 * system's reroll rebuilds from a fresh roll (:19565-19625) and `degreeOfSuccess` on
 * the roll (`roll.options.degreeOfSuccess`, :19368) is NOT edited, exactly as for the
 * attack card (#963). The consumers of the flag are the module's own
 * `createChatMessage` handlers (breath-hooks.mjs `classifyBreathMessage`, the #1094
 * escape-save handler, mythic points, flash-web), which run AFTER `preCreateChatMessage`
 * and so see the corrected outcome. The documented limit: the roll total and the
 * "by N" offset on the card are the system's original; only the degree, the flag and
 * the label change. A flag edit is therefore sufficient for module-side consumers and
 * for the table; nothing else in pf2e reads it. The commit flag is `saveReactionIntercept`
 * (NOT `reactionIntercept`: the attack commit handler consumes that key).
 *
 * #1392 relay verdict (no `commitReaction` action is built; pinned in
 * tests/reaction-intercept-relay.test.mjs). pf2e's system socket routes only
 * `itemTransfer`, `refreshSceneControls` and `showSheet` (pf2e.mjs :123780-123805), so
 * no write is moved to a GM client before its hook: a document write and its `preCreate`
 * hook run on the client that performs it.
 *  - Condition negation (`preCreateItem`, Slough Skin): the pf2e effect button applies a
 *    self-effect to the speaker's own actor (:57690-57725) and condition links apply to
 *    the clicking user's selected tokens, so a player client can only create a condition
 *    on a creature it owns, never on an agent-controlled NPC; the module's own and relayed
 *    applications run on the GM client. If a player client ever does create one (an NPC the
 *    GM granted it), this hook does nothing there and #960's `createItem` handler on the
 *    active GM deletes the condition retroactively.
 *  - Damage (`applyDamage` wrapper): the Apply button applies to the card's own token (an
 *    `actor-is-target` card) or to `game.user.getActiveTokens()` (:55641-55690), the
 *    clicking user's selected tokens, so a player client reaches `applyDamage` only for a
 *    creature it owns; the wrapper is installed on GM clients only (`onReady`).
 * Foundry core's embedded-document permission check is not readable on this host (core
 * source is absent) and is left to the live verifier. Every other commit (attack, spell,
 * save reroll, Unveil Secret, corrected save card) already rides a flag on a message the
 * player's own client creates.
 */
import { hpTotal, recordAppliedDamage } from "./damage-types-taken.mjs"; // #3317
import { decideAcBonus, decideConditionNegation, decideSaveAdjustment, decideShieldBlock, decideTriggeringTypeResist } from "./reaction-intercept-core.mjs";
import { CHECK_DEGREE_LABELS, patchDegreeInFlavor } from "./reaction-intercept-html.mjs";
import { saveTraits } from "./npc-reactions-saves.mjs";
import { damageAmountsOf } from "./triggering-damage-type.mjs"; // #3336
import { findSceneCombatantForSpeaker } from "./save-speaker-combatant.mjs"; // #3187
import { isHitOutcome } from "./npc-reactions.mjs";
import { markSpellReactionForPlayerCast } from "./spell-intercept.mjs";
import { buildSpellSaveStamp, AREA_SHAPES, aiSaveTargets, areaFor, pickSpellConditions, damageCardLink, aiDamageTargets, regionForCard, burstOriginCell, waitForRegion, saveKeyOf, tokenIdsInShape, emanationAround, AI_SAVE_REGION_WAIT_MS, SPELL_SAVE_FLAG, AI_SAVES_ROLLED_FLAG, AI_SAVE_OUTCOMES_FLAG, AI_DAMAGE_APPLIED_FLAG } from "./spell-save-auto.mjs"; // #4259, #4268
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #4268
import { lookupSpellDegreeRow, getSpellDegreeTable, loadSpellDegreeTable, applyRowDegreeTo, degreeItemFor } from "./spell-degree-cast.mjs"; // #4298
import { parseConditionsByOutcome } from "./agent-candidates.mjs"; // #4298
import { troopImmune, troopImmuneNote } from "./troop-segments.mjs"; // #4298
import {
  attackReactionContext,
  attackReactionsInFlight,
  collectConditionReactionOptions,
  collectDefensiveReactionOptions,
  collectPlayerSpellReactionOptions,
  collectSaveReactionOptions,
  commitPlayerSpellReaction,
  commitSaveAdjustmentReaction,
  commitSaveRerollReaction,
  commitUnveilSecretReveal,
  executeAcBonusReaction,
  executeConditionReaction,
  executeShieldBlock,
  getReactionUsed,
  isActiveGmClient,
  isExcludedFromAutoPlay,
  isModuleApplyingCondition,
  isModuleCombat,
  isModuleRollingSave,
  partyActorIds,
  applyDamageWithProtection,
  resolveAllyProtection,
  rollNpcSelfSave,
  rollSaveWithReactions,
  applyBasicSaveDamage,
  applyConditionWithReactions,
  SPELL_DEGREE_CORE,
} from "./dungeon-combat.mjs";
import { applyBrainLoss, brainLossDamage, brainLossProfile, brainLossTrigger, readBrainState, syncBrainStupefied, writeBrainState } from "./npc-brain-collect.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { markDeactivatedFor } from "./npc-regeneration.mjs"; // #1671
import { adjustmentsFor, describeChanges, getTimedAdjustments, withIwrAdjustments } from "./iwr-adjustments.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495
import { troopTokens, segmentViews } from "./troop-segments.mjs"; // #4393
import { areHostile } from "./force-hostility.mjs"; // #4438
import { markDamageWrapperInstalled, noteIwrKeySeen, IWR_ARGS_KEY } from "./damage-wrapper-state.mjs"; // #3329
import { forwardHazardDamage } from "./hazard-damage-seam.mjs"; // #3452
import { shareLifeApplyDamage } from "./share-life-seam.mjs"; // #2827
import { companionStandInFor } from "./united-companions.mjs"; // #4113
import { defendOurUnionFor, loadDefendOurUnionPin } from "./defend-our-union.mjs"; // #4089
import { ALLY_REACTION_GRANT_CORE } from "./combat-death-and-movement.mjs"; // #4089: the Stride and Strike primitives of ally-reaction-grants (#1949)

const MODULE_ID = "pf2e-dungeon-crawl";
const SETTING = "reactionInterception";

/** PF2e system versions whose message/applyDamage shapes were read directly (8.5.0; 8.7.2 in #1726). */
export const VERIFIED_INTERCEPT_PF2E_VERSIONS = Object.freeze(["8.5.0", "8.7.2"]);

const HOLD_SETTING = "reactionHoldTimeoutMs";
const PHASES = ["attackCard", "createCondition", "applyDamage", "saveReroll", "spellCast", "saveCard"];
const SAVE_SLUGS = ["fortitude", "reflex", "will"];
const MAX_PHASE_ERRORS = 3;

let versionVerified = false;
const phaseErrors = { attackCard: 0, createCondition: 0, applyDamage: 0, saveReroll: 0, spellCast: 0, saveCard: 0 };
/** `reactorId:round` pairs this client already committed, covering the gap
 * before the (async) authoritative flag write lands. */
const spentLocally = new Set();
const committedIds = new Set();

/** Test seam. */
export function resetInterceptionState({ verified = false } = {}) {
  versionVerified = verified;
  for (const p of PHASES) phaseErrors[p] = 0;
  spentLocally.clear();
  committedIds.clear();
  warnedIwr = false;
}

/** The GM kill switch, read on every call (never cached). */
export function interceptionEnabled(phase = null) {
  if (!versionVerified) return false;
  if (phase && phaseErrors[phase] >= MAX_PHASE_ERRORS) return false;
  try {
    return game.settings.get(MODULE_ID, SETTING) !== false;
  } catch {
    return true;
  }
}

/** #1375: the GM `reactionInterception` setting alone (no version/error gates;
 * the Check.roll wrapper has its own version gate at install time). Read on
 * every roll; an unreadable setting counts as on (fail-open). */
export function reactionInterceptionSettingOn() {
  try {
    return game.settings.get(MODULE_ID, SETTING) !== false;
  } catch {
    return true;
  }
}

/** #1035: how long a save roll may be held for a reroll reaction (ms; 0
 * disables holding and leaves the after-the-fact #960 path). Read on every
 * roll. Also 0 while the interception kill switch is off or errored out. */
export function saveRerollHoldMs() {
  if (!interceptionEnabled("saveReroll")) return 0;
  try {
    const ms = Number(game.settings.get(MODULE_ID, HOLD_SETTING));
    return Number.isFinite(ms) && ms >= 0 ? ms : 3000;
  } catch {
    return 3000;
  }
}

/** #1035: the shared save-reaction gates, minus reactors this client already
 * reserved (the authoritative write lags the roll by a GM round-trip). */
export function collectSaveRerollOptions(combat, saver, event) {
  return collectSaveReactionOptions(combat, saver, event).filter((o) => !spentLocally.has(spentKey(o.reactor, combat)));
}

/** #1035: reserves a reactor locally the moment its reroll actually happens. */
export function reserveSaveRerollReactor(reactor, combat) {
  spentLocally.add(spentKey(reactor, combat));
}

/** #1612: whether `dragon` may still reveal a secret this round: its reaction
 * is unspent in the authoritative flag and not reserved by this client. */
export function unveilReactionAvailable(combat, dragon) {
  return !getReactionUsed(combat, dragon.id, combat.round) && !spentLocally.has(spentKey(dragon, combat));
}

/** #1035: `rerollDecider` errors count toward the per-phase auto-disable. */
export function recordSaveRerollError(err) {
  recordError("saveReroll", err);
}

function recordError(phase, err) {
  phaseErrors[phase]++;
  console.error(`${MODULE_ID} | #963: ${phase} interception failed:`, err?.message ?? err);
  if (phaseErrors[phase] === MAX_PHASE_ERRORS) {
    console.warn(`${MODULE_ID} | #963: ${phase} interception disabled for this session after repeated errors.`);
    try {
      if (game.user?.isGM) ui.notifications?.warn?.(`PF2E Dungeon Crawl: reaction interception (${phase}) disabled after repeated errors; the retroactive reaction path stays in effect.`);
    } catch { /* best effort */ }
  }
}

const tokenIdFromUuid = (uuid) => (typeof uuid === "string" && uuid ? uuid.split(".").pop() : null);
const spentKey = (reactor, combat) => `${reactor.id}:${combat.round}`;

async function whisperGm(html) {
  try {
    await ChatMessage.create({ content: html, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) });
  } catch { /* best effort */ }
}

// --- the combatant a card's speaker belongs to (#3187) -----------------------

/**
 * Synchronous. The `{ combat, combatant }` the message's speaker is: the speaker's token when it names one (a stale token
 * matches nothing, no actor fallback), else the one combatant holding `speaker.actor` across the module's combats on the
 * message's scene (#3154's rule, `findSceneCombatantForSpeaker`). pf2e names only LINKED tokens in `speaker.token`, so an
 * unlinked creature's GM-sheet roll carries the actor alone. Two tokens of one actor cannot be told apart: null, with one
 * console debug line (nothing is guessed). `label` names the interceptor in that line.
 */
function speakerCombatant(message, label) {
  const found = findSceneCombatantForSpeaker(message, isModuleCombat);
  if (found || message?.speaker?.token) return found;
  const actorId = message?.speaker?.actor;
  const sceneId = message?.speaker?.scene;
  if (!actorId || !sceneId) return null;
  let matches = 0;
  for (const combat of game.combats?.contents ?? []) {
    if (combat.scene?.id !== sceneId || !isModuleCombat(combat)) continue;
    for (const c of Array.from(combat.combatants ?? [])) if (c.actor?.id === actorId) matches += 1;
  }
  if (matches > 1) console.debug(`${MODULE_ID} | ${label} interception skipped: ${matches} combatants share actor ${actorId} and the speaker names no token`);
  return null;
}

// --- preCreateChatMessage: a player Strike's attack card ---------------------

/**
 * Synchronous; never throws, never returns a value (so it can never cancel a
 * message). Mutates the pending message only when an AC-bonus reaction turns
 * the hit into a miss.
 */
export function interceptChatMessage(message, data) {
  try {
    if (!interceptionEnabled("attackCard")) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll" || context.action !== "strike") return;
    if (!isHitOutcome(context.outcome)) return;
    if (message.flags?.[MODULE_ID]?.reactionIntercept) return;
    const targetTokenId = tokenIdFromUuid(context.target?.token);
    if (!targetTokenId) return;
    const found = speakerCombatant(message, "attackCard");
    if (!found) return;
    const { combat, combatant: attacker } = found;
    const target = combatantForTokenId(combat, targetTokenId); // #3495
    if (attacker.isDefeated || !target || target.id === attacker.id) return;
    // Only a human-driven attacker: AI Strikes resolve their own reactions inline.
    if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return;

    const event = attackReactionContext(message, context.outcome);
    const options = collectDefensiveReactionOptions(combat, target, attacker, "targetedByAttack", event).filter(
      (o) => !spentLocally.has(spentKey(o.reactor, combat)),
    );
    const decision = decideAcBonus(options, event);
    if (!decision) return;

    const { reactor, def } = decision.option;
    spentLocally.add(spentKey(reactor, combat));
    const commit = {
      commitId: foundry.utils.randomID(),
      combatId: combat.id,
      reactorId: reactor.id,
      defId: def.id,
      attackerId: attacker.id,
      round: combat.round,
      original: context.outcome,
      adjusted: decision.newDegree,
      rollTotal: event.rollTotal,
      dcValue: event.dcValue,
      natural: event.natural,
    };
    const flavor = message.flavor ?? data?.flavor ?? "";
    message.updateSource({
      "flags.pf2e.context.outcome": decision.newDegree,
      [`flags.${MODULE_ID}.reactionIntercept`]: commit,
      flavor: patchDegreeInFlavor(flavor, decision.newDegree, degreeLabels()),
    });
  } catch (err) {
    recordError("attackCard", err);
  }
}

/** Localized degree labels (`scope` "Attack" or "Check", the system's own
 * `PF2E.Check.Result.Degree.<scope>.*`), falling back to the helper's English. */
function degreeLabels(scope = "Attack") {
  const out = {};
  try {
    for (const d of ["criticalFailure", "failure", "success", "criticalSuccess"]) {
      const key = `PF2E.Check.Result.Degree.${scope}.${d}`;
      const text = game.i18n?.localize?.(key);
      if (text && text !== key) out[d] = text;
    }
  } catch { /* defaults */ }
  return Object.keys(out).length === 4 ? out : undefined;
}

/**
 * createChatMessage, ACTIVE GM only: commits an intercepted attack. Marks the
 * paired damage roll as a miss regardless of the outcome of the reaction
 * economy check (the adjusted card already shows a miss); the reaction's own
 * side effects (used flag, announcement) happen once, only if the
 * authoritative state still shows the reaction unused. Never throws.
 */
export async function commitInterceptedAttack(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.reactionIntercept;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat) return;
    const work = (async () => {
      const members = Array.from(combat.combatants ?? []);
      const reactor = members.find((x) => x.id === c.reactorId);
      const attacker = members.find((x) => x.id === c.attackerId);
      let committed = false;
      if (reactor && attacker && !getReactionUsed(combat, reactor.id, combat.round) && combat.round === c.round) {
        const ctx = {
          rollTotal: c.rollTotal,
          dcValue: c.dcValue,
          natural: c.natural,
          outcome: c.original,
          isPhysicalRanged: (message.flags?.pf2e?.context?.options ?? []).includes("ranged"),
          isMelee: attackReactionContext(message, c.original).isMelee, // #1887
          isStrike: attackReactionContext(message, c.original).isStrike, // #1880
        };
        const chosen = collectDefensiveReactionOptions(combat, reactor, attacker, "targetedByAttack", ctx).find(
          (o) => o.def.id === c.defId,
        );
        if (chosen) {
          await executeAcBonusReaction(combat, chosen, attacker, { source: "policy", rationale: null }, { attackMessageId: message.id });
          committed = true;
        }
      }
      if (!committed) {
        // Rejected (a race: spent a moment earlier, or no longer eligible): the
        // adjustment on the card stands; keep the paired damage roll skipped.
        const misses = combat.getFlag(MODULE_ID, "reactionAttackMisses") ?? {};
        await combat.setFlag(MODULE_ID, "reactionAttackMisses", {
          ...misses,
          [message.id]: { reactorId: c.reactorId, defId: c.defId, round: c.round },
        });
        const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
        await whisperGm(
          `<p>${esc(reactor?.name ?? "A reactor")}'s ${esc(c.defId)} was already spent (or no longer valid) when its commit arrived. The attack card already shows a miss and stands; the reaction's own effects were not applied a second time.</p>`,
        );
      }
    })().catch((err) => console.error(`${MODULE_ID} | #963: attack commit failed:`, err?.message ?? err));
    if (message.id) attackReactionsInFlight.set(message.id, work);
    try {
      await work;
    } finally {
      if (message.id && attackReactionsInFlight.get(message.id) === work) attackReactionsInFlight.delete(message.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #963: attack commit failed:`, err?.message ?? err);
  }
}

// --- preCreateChatMessage / createChatMessage: a player's spell cast (#1391) --

/**
 * Synchronous; never throws or cancels. A human-driven caster's spell-cast
 * card is checked for `spellCast` reactions (Counterspell, Canceling Rune,
 * Retune, Alter Dweomer, Reflect Spell) by agent-controlled reactors; when
 * one is eligible the card is stamped with `flags.<module>.spellReaction`
 * (via #1021's `markSpellReactionForPlayerCast`) and the ACTIVE GM commits it
 * on `createChatMessage`. The targets are the casting user's current targets:
 * `preCreateChatMessage` only runs on the creating client, so they are live.
 */
export function interceptSpellMessage(message) {
  try {
    if (!interceptionEnabled("spellCast")) return;
    const origin = message?.flags?.pf2e?.origin;
    if (origin?.type !== "spell") return;
    const contextType = message.flags.pf2e.context?.type;
    if (contextType && contextType !== "spell-cast") return; // an attack/save/damage roll, not the cast card
    if (message.flags?.[MODULE_ID]?.spellReaction) return;
    const found = speakerCombatant(message, "spellCast");
    if (!found) return;
    const { combat, combatant: caster } = found;
    const members = Array.from(combat.combatants ?? []);
    if (caster.isDefeated) return;
    // Only a human-driven caster: AI casts resolve their own reactions inline (#1021).
    if (!isExcludedFromAutoPlay(caster, partyActorIds())) return;
    const spell = message.item;
    const dc = Number(spell?.spellcasting?.statistic?.dc?.value);
    if (!spell || !Number.isFinite(dc)) return;
    const targetTokenIds = Array.from(game.user?.targets ?? []).map((t) => t?.document?.id ?? t?.id);
    const targets = members.filter((c) => c.id !== caster.id && targetTokenIds.some((id) => combatantForTokenId(combat, id) === c)); // #3495
    const tradition = message.flags.pf2e.casting?.tradition ?? spell.spellcasting?.tradition ?? null;
    const requiresSave = !!spell.system?.defense?.save;
    const options = collectPlayerSpellReactionOptions(combat, caster, targets, spell, dc, { tradition, requiresSave }).filter(
      (o) => !spentLocally.has(spentKey(o.reactor, combat)),
    );
    // #4259: the save stamp is written whether or not a reaction is eligible (the common case has none); it and the reaction stamp go out in ONE updateSource.
    // #4393: a troop target is saved for SEGMENT by segment: the stamp names the targeted segment tokens of each troop
    const segments = {};
    for (const t of targets) {
      const toks = troopTokens(t);
      if (toks.length > 1) segments[t.id] = toks.map((k) => k.id).filter((id) => targetTokenIds.includes(id));
    }
    const saveStamp = message.flags?.[MODULE_ID]?.[SPELL_SAVE_FLAG] ? null : buildSpellSaveStamp({ combat, caster, targets, spell, dc, segments, troopsInPlay: members.some((c) => c.id !== caster.id && !c.isDefeated && troopTokens(c).length > 1) });
    if (!options.length) {
      if (saveStamp) message.updateSource({ flags: { [MODULE_ID]: { ...message.flags?.[MODULE_ID], [SPELL_SAVE_FLAG]: saveStamp } } });
      return;
    }
    const reactorIds = [...new Set(options.map((o) => o.reactor.id))];
    for (const o of options) spentLocally.add(spentKey(o.reactor, combat));
    const decision = {
      commitId: foundry.utils.randomID(),
      combatId: combat.id,
      casterId: caster.id,
      round: combat.round,
      targetIds: targets.map((t) => t.id),
      reactorIds,
      dc,
      tradition,
      requiresSave,
    };
    const marked = markSpellReactionForPlayerCast({ flags: message.flags }, decision);
    message.updateSource({ flags: { [MODULE_ID]: saveStamp ? { ...marked.flags[MODULE_ID], [SPELL_SAVE_FLAG]: saveStamp } : marked.flags[MODULE_ID] } });
  } catch (err) {
    recordError("spellCast", err);
  }
}

/**
 * createChatMessage, ACTIVE GM only: commits a marked spell cast -- the
 * reactors' counteract rolls run now against the authoritative reaction
 * state. Idempotent per `commitId`; a stale round is skipped. The cast card
 * has already resolved for the table, so the outcome is announced for the GM
 * to apply by hand (no automatic redirect). Never throws.
 */
export async function commitInterceptedSpell(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.spellReaction;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat || combat.round !== c.round) return;
    await commitPlayerSpellReaction(combat, c, message.item);
  } catch (err) {
    console.error(`${MODULE_ID} | #1391: spell-reaction commit failed:`, err?.message ?? err);
  }
}

// --- createChatMessage: an AI target of a player's spell rolls its save automatically (#4259) ---

/** Message ids this client has already handled (the persisted `aiSavesRolled` flag backs it across a reload). */
const aiSaveCards = new Set();

/**
 * createChatMessage, on the client that acts for the AI (`isActiveGmClient()`) only: a player's spell card stamped `spellSave` (by `interceptSpellMessage`) has each AI-controlled,
 * living target roll its save through `rollSaveWithReactions` (cover, the `area-effect` option and the save reactions), once per card: an in-memory set of message ids plus the
 * persisted `aiSavesRolled` flag (target ids), written BEFORE the rolls so a reload or a second client never rolls twice. `intercepted` is pre-filled with no cancellations: #1391
 * already committed the counteract-style reactions for this cast. Targets roll one after another (the roll helper's module-save flag is module-wide). One GM whisper names the
 * creatures rolled for (the card's own button cannot be removed: a click rolls a second save). Never throws; failures log `#4259`.
 */
export async function rollAiSpellSaves(message) {
  try {
    if (!isActiveGmClient()) return;
    const stamp = message?.flags?.[MODULE_ID]?.[SPELL_SAVE_FLAG];
    if (!stamp || !message.id || aiSaveCards.has(message.id)) return;
    aiSaveCards.add(message.id);
    const combat = game.combats?.get?.(stamp.combatId);
    if (!combat || combat.round !== stamp.round || !isModuleCombat(combat)) return;
    const members = Array.from(combat.combatants?.contents ?? combat.combatants ?? []);
    const caster = members.find((c) => c.id === stamp.casterId);
    if (!caster || caster.isDefeated) return;
    const already = Array.isArray(message.flags?.[MODULE_ID]?.[AI_SAVES_ROLLED_FLAG]) ? message.flags[MODULE_ID][AI_SAVES_ROLLED_FLAG] : [];
    const partyIds = partyActorIds();
    const targets = aiSaveTargets(combat, stamp, { isAi: (c) => !isExcludedFromAutoPlay(c, partyIds), alreadyRolled: already });
    if (!targets.length && !AREA_SHAPES.has(stamp.areaShape)) return; // #4438: an area spell with nothing targeted still looks for a hostile troop inside the area
    await message.setFlag(MODULE_ID, AI_SAVES_ROLLED_FLAG, [...already, ...targets.map((t) => t.id)]);
    const spell = message.item;
    const run = rollTargetSaves(message, combat, caster, targets, stamp, spell);
    aiSaveRuns.set(message.id, run);
    try {
      await run;
    } finally {
      aiSaveRuns.delete(message.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #4259: rolling an AI target's spell save failed:`, err?.message ?? err);
  }
}

/** #4297: the in-flight save runs by cast card id (a burst's run waits for its Region), so the damage handler can wait for a card's saves. */
const aiSaveRuns = new Map();

/** The promise of `messageId`'s running AI saves, or null when none is running. */
export function pendingAiSaves(messageId) {
  return aiSaveRuns.get(messageId) ?? null;
}

/**
 * #4297: the `area` argument of a save: a burst waits (up to `AI_SAVE_REGION_WAIT_MS`) for the Region pf2e creates when the player places the area and takes its centre cell
 * as the cover origin; on a timeout (or an unreadable Region) it is undefined (no cover) with ONE GM whisper. A cone, line or emanation starts at the caster's cell and a spell
 * with no area shape has none; neither waits.
 */
async function areaForSave(message, combat, caster, stamp, spell) {
  if (stamp.areaShape !== "burst") return areaFor(combat, caster, stamp.areaShape);
  const scene = game.scenes?.get?.(combat.scene?.id) ?? combat.scene;
  const handlerRef = { fn: null };
  const region = await waitForRegion({
    find: () => regionForCard(scene?.regions, message.id),
    subscribe: (cb) => {
      handlerRef.fn = () => cb();
      Hooks.on("createRegion", handlerRef.fn);
      return () => Hooks.off("createRegion", handlerRef.fn);
    },
    timeoutMs: AI_SAVE_REGION_WAIT_MS,
  });
  const origin = region ? burstOriginCell(region, combat.scene?.grid?.size ?? 100) : null;
  if (origin) return { origin, shape: "burst" };
  await whisperGm(`<p>${foundry.utils.escapeHTML(String(spell?.name ?? "The spell"))}: no area was placed${region ? " that the module could read" : ""}; the save was rolled without cover.</p>`);
  return undefined;
}

/**
 * #4393/#4438: `{ inArea: { troop combatant id: [segment token ids inside the spell's area] }, extra: [hostile AI troops the player did not target but whose segments are inside] }`, or null when
 * the area cannot be read. The area is the placed pf2e Region's shape (burst, cone, line; waited for like the burst's), or for an emanation the caster's own footprint grown by the spell's area
 * (no Region needed). Every segment inside saves, targeted or not (Troop Defenses, NPC Core p. 231); a troop none of whose segments were targeted joins when it is hostile to the caster.
 */
async function areaSegments(message, combat, caster, targets, stamp, spell) {
  try {
    if (!["burst", "cone", "line", "emanation"].includes(stamp.areaShape)) return null;
    const size = combat.scene?.grid?.size ?? 100;
    const have = new Set(targets.map((t) => t.id));
    const rolledBefore = new Set(Array.isArray(message.flags?.[MODULE_ID]?.[AI_SAVES_ROLLED_FLAG]) ? message.flags[MODULE_ID][AI_SAVES_ROLLED_FLAG] : []); // #4438: a troop already rolled for (a reload, a second run) is not rolled again
    const partyIds = partyActorIds();
    const candidates = [
      ...targets.filter((t) => Array.isArray(stamp.segments?.[t.id])),
      ...Array.from(combat.combatants?.contents ?? combat.combatants ?? []).filter((c) => !have.has(c.id) && !rolledBefore.has(c.id) && c.id !== caster.id && !c.isDefeated && !isExcludedFromAutoPlay(c, partyIds) && troopTokens(c).length > 1 && areHostile(combat, caster, c)), // #3289: through the side helper
    ];
    if (!candidates.length) return null; // no troop to fan out: nothing to wait for (a cone or line with no troop never waits, #4297)
    let shape = null;
    if (stamp.areaShape === "emanation") {
      shape = emanationAround(caster.token, Number(spell?.system?.area?.value), combat.scene?.grid?.distance ?? 5, size);
    } else {
      const scene = game.scenes?.get?.(combat.scene?.id) ?? combat.scene;
      const region = regionForCard(scene?.regions, message.id) ?? (stamp.areaShape === "burst" ? null : await waitForCardRegion(message, scene));
      shape = region?.shapes?.[0] ?? null;
    }
    if (!shape) return null;
    const inArea = {};
    const extra = [];
    for (const t of candidates) {
      const ids = tokenIdsInShape(shape, troopTokens(t), size, { fullyWithin: stamp.areaShape === "emanation" }); // #4431: an emanation catches a segment only when fully within
      if (!ids.length) continue;
      inArea[t.id] = ids;
      if (!have.has(t.id)) extra.push(t);
    }
    return Object.keys(inArea).length ? { inArea, extra } : null;
  } catch {
    return null;
  }
}

/** #4438: the Region pf2e ties to a cast card, waiting (bounded, silently) for the player to place it. */
function waitForCardRegion(message, scene) {
  const handlerRef = { fn: null };
  return waitForRegion({
    find: () => regionForCard(scene?.regions, message.id),
    subscribe: (cb) => {
      handlerRef.fn = () => cb();
      Hooks.on("createRegion", handlerRef.fn);
      return () => Hooks.off("createRegion", handlerRef.fn);
    },
    timeoutMs: AI_SAVE_REGION_WAIT_MS,
  });
}

/** #4393: each target as the segment views its stamp names (a troop with a recorded segment list), else the target itself. */
function stampedSegments(targets, stamp, inArea = null) {
  return targets.flatMap((t) => {
    const ids = inArea?.[t.id] ?? stamp.segments?.[t.id]; // #4393: the placed burst's own segments win over the ones the player happened to target
    if (!Array.isArray(ids) || !ids.length) return [t];
    const views = segmentViews(t).filter((v) => ids.includes(v.segmentTokenId));
    return views.length ? views : [t];
  });
}

/** The rolls of one card's AI saves (after its once-per-card flag was written). Never throws. */
async function rollTargetSaves(message, combat, caster, targets, stamp, spell) {
  try {
    const area = await areaForSave(message, combat, caster, stamp, spell);
    const rolled = [];
    const outcomes = { ...(message.flags?.[MODULE_ID]?.[AI_SAVE_OUTCOMES_FLAG] ?? {}) };
    const found = await areaSegments(message, combat, caster, targets, stamp, spell);
    if (found?.extra?.length) await message.setFlag(MODULE_ID, AI_SAVES_ROLLED_FLAG, [...new Set([...(message.flags?.[MODULE_ID]?.[AI_SAVES_ROLLED_FLAG] ?? []), ...found.extra.map((t) => t.id)])]).catch((err) => console.error(`${MODULE_ID} | #4438: recording the untargeted troops rolled for failed:`, err?.message ?? err));
    const everyone = found?.extra?.length ? [...targets, ...found.extra] : targets; // #4438: a hostile troop the player did not target but the area covers
    for (const target of stampedSegments(everyone, stamp, found?.inArea ?? null)) {
      try {
        const outcome = await rollSaveWithReactions(combat, caster, target, stamp.save, stamp.dc, { spell, area, intercepted: { cancelledCasting: false, cancelledFor: new Set() } });
        if (typeof outcome === "string") outcomes[saveKeyOf(target.id, target.segmentTokenId)] = outcome; // #4268: the damage card scales per target from this (#4393: per segment of a troop)
        await applyAiSpellConditions(combat, caster, target, spell, stamp, outcome); // #4298: the spell's own conditions for this degree
        rolled.push(target.name ?? target.actor?.name ?? target.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #4259: ${target?.name ?? target?.id}'s automatic ${stamp.save} save failed:`, err?.message ?? err);
      }
    }
    if (Object.keys(outcomes).length) await message.setFlag(MODULE_ID, AI_SAVE_OUTCOMES_FLAG, outcomes).catch((err) => console.error(`${MODULE_ID} | #4268: recording the save outcomes failed:`, err?.message ?? err));
    if (rolled.length) {
      const esc = (v) => foundry.utils.escapeHTML(String(v));
      const dealsDamage = Object.keys(spell?.system?.damage ?? {}).length > 0;
      const damageNote = dealsDamage ? " The damage you roll for it is applied automatically too: do not click Apply on the damage card." : ""; // #4268
      await whisperGm(`<p>${rolled.map(esc).join(", ")}: the ${esc(stamp.save)} save against ${esc(spell?.name ?? "the spell")} was rolled automatically; do not click the card's save button (a click rolls a second save).${damageNote}</p>`);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #4297: rolling an AI target's spell saves failed:`, err?.message ?? err);
  }
}

/** #4298: the production collaborators of `applyAiSpellConditions` (a test passes its own). */
function conditionDeps() {
  return {
    lookupRow: async (spell) => {
      await loadSpellDegreeTable();
      return lookupSpellDegreeRow(getSpellDegreeTable(), spell).row;
    },
    parse: parseConditionsByOutcome,
    applyRow: applyRowDegreeTo,
    core: SPELL_DEGREE_CORE,
    applyCondition: applyConditionWithReactions,
    troopImmune,
    troopImmuneNote,
    whisperGm,
    getImmunityUntil: SPELL_DEGREE_CORE.getImmunityUntil,
    now: () => game.time?.worldTime ?? 0,
  };
}

/**
 * #4298: a player's plain spell applies ITS OWN conditions for the save `outcome` to an AI `target`: the reviewed spell-degree row first (through the shared
 * `applyRowDegreeTo`, so a degree's note, Escape hold and turn-end save behave as for an NPC's cast), else the spell text's condition tags through
 * `applyConditionWithReactions` (a negating reaction stops one: no note), else one GM whisper that the module cannot read the spell. A degree with nothing applies
 * nothing and says nothing. A single-target, non-damaging spell is dropped against a troop (its single-creature immunity) with the troop note; an area stamp is not.
 * The caster stays the source. Never throws: a failure logs `#4298` and the caller's next target still runs.
 */
export async function applyAiSpellConditions(combat, caster, target, spell, stamp, outcome, deps = conditionDeps()) {
  try {
    if (!outcome || !spell || !target?.actor) return;
    const damaging = Object.keys(spell.system?.damage ?? {}).length > 0;
    if (!stamp?.areaShape && !damaging && deps.troopImmune({ type: "castDebuff" }, target.actor)) {
      await deps.whisperGm(deps.troopImmuneNote(target.name ?? target.actor?.name));
      return;
    }
    const row = await deps.lookupRow(spell);
    const parsed = deps.parse(String(spell.system?.description?.value ?? ""));
    const pick = pickSpellConditions({ row, parsed, outcome, save: stamp?.save });
    const label = target.name ?? target.actor?.name ?? target.id;
    if (pick.source === "row") {
      const item = degreeItemFor(caster, spell.name, spell);
      const now = deps.now();
      if (now < (deps.getImmunityUntil?.(combat, item.id, target.id) ?? 0)) return; // the row's temporary-immunity window
      const results = [];
      const lines = [];
      const notes = [];
      await deps.applyRow(deps.core, { hazard: caster, combat, target, row, outcome, degree: pick.degree, dc: stamp.dc, item, now, results, lines, notes });
      const text = [...lines.map((l) => `${l}`), ...notes];
      if (text.length) await deps.whisperGm(`<p><strong>${foundry.utils.escapeHTML(String(spell.name))}</strong>: ${text.map((t) => foundry.utils.escapeHTML(String(t))).join("</p><p>")}</p>`);
    } else if (pick.source === "tags") {
      for (const condition of pick.conditions) {
        await deps.applyCondition(combat, target, condition, { source: caster });
      }
    } else if (pick.reason === "unreadable") {
      await deps.whisperGm(`<p>${foundry.utils.escapeHTML(String(label))}: ${foundry.utils.escapeHTML(String(spell.name))} ${foundry.utils.escapeHTML(String(outcome))}: its conditions are not readable by the module; apply them by hand.</p>`);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #4298: applying ${target?.name ?? target?.id}'s spell conditions failed:`, err?.message ?? err);
  }
}

/** #4297: waits for a cast card's running saves, never longer than the Region wait plus a margin (a stuck run releases the damage handler). */
async function awaitPendingSaves(castId) {
  const run = pendingAiSaves(castId);
  if (!run) return;
  let timer = null;
  try {
    await Promise.race([run, new Promise((resolve) => { timer = setTimeout(resolve, AI_SAVE_REGION_WAIT_MS + 5000); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Damage-card ids this client has already handled (the persisted `aiDamageApplied` flag backs it across a reload). */
const aiDamageCards = new Set();

/**
 * createChatMessage, acting client only (#4268): a player's spell DAMAGE card tied (by spell uuid, speaker and state: the live card names no cast card) to a cast card stamped by #4259 has the player's own roll (`message.rolls[0]`, never a
 * second roll) applied to each AI target whose save outcome the cast card recorded, scaled by that outcome through `applyBasicSaveDamage` (failure full, success half,
 * critical success none, critical failure double) with the same `rollOptions` the AI-caster path passes. Once per damage card (an in-memory set plus the persisted
 * `aiDamageApplied` flag on the CAST card, written BEFORE the damage); targets one after another; a player-controlled, defeated, unrecorded or already-applied target is untouched.
 * Never throws; failures log `#4268`.
 */
export async function applyAiSpellDamage(message) {
  try {
    if (!isActiveGmClient()) return;
    const pf = message?.flags?.pf2e;
    if (pf?.context?.type !== "damage-roll" || pf?.origin?.type !== "spell" || !message.id || aiDamageCards.has(message.id)) return;
    const stamped = Array.from(game.messages?.contents ?? []).slice(-60).filter((m) => m.flags?.[MODULE_ID]?.[SPELL_SAVE_FLAG]);
    const { cast, ambiguous } = damageCardLink(message, stamped, { liveRound: (st) => game.combats?.get?.(st.combatId)?.round, isPending: (m) => aiSaveRuns.has(m.id) });
    if (ambiguous) {
      aiDamageCards.add(message.id);
      await whisperGm(`<p>Two casts of ${foundry.utils.escapeHTML(String(message.item?.name ?? "the same spell"))} are waiting for damage: it was not applied automatically to either. Click Apply on the damage card.</p>`);
    }
    if (!cast) return; // none, or ambiguous (handled above)
    aiDamageCards.add(message.id);
    await awaitPendingSaves(cast.id); // #4297: the player's damage can arrive while the burst's saves still wait for its Region
    const stamp = cast.flags[MODULE_ID][SPELL_SAVE_FLAG];
    const combat = game.combats?.get?.(stamp.combatId);
    const roll = message.rolls?.[0];
    if (!combat || !roll || !isModuleCombat(combat)) return;
    const members = Array.from(combat.combatants?.contents ?? combat.combatants ?? []);
    const caster = members.find((c) => c.id === stamp.casterId);
    if (!caster) return;
    const already = Array.isArray(cast.flags?.[MODULE_ID]?.[AI_DAMAGE_APPLIED_FLAG]) ? cast.flags[MODULE_ID][AI_DAMAGE_APPLIED_FLAG] : [];
    const partyIds = partyActorIds();
    const todo = aiDamageTargets(cast, { alreadyApplied: already })
      .map((t) => {
        const real = members.find((c) => c.id === t.combatantId);
        return { ...t, target: real && t.segmentTokenId != null ? segmentViews(real).find((v) => v.segmentTokenId === t.segmentTokenId) ?? real : real }; // #4393: one segment's view
      })
      .filter((t) => t.target && !t.target.isDefeated && t.target.id !== caster.id && !isExcludedFromAutoPlay(t.target, partyIds));
    if (!todo.length) return;
    await cast.setFlag(MODULE_ID, AI_DAMAGE_APPLIED_FLAG, [...already, ...todo.map((t) => t.key ?? t.combatantId)]);
    for (const { target, outcome } of todo) {
      try {
        await applyBasicSaveDamage(roll, outcome, target, caster, { rollOptions: areaDamageOptionsFor({ item: cast.item }), reactions: false }); // #3385: the spell rule // dmg-reaction: counter a redirected spell is a reaction's own damage
      } catch (err) {
        console.error(`${MODULE_ID} | #4268: applying ${target?.name ?? target?.id}'s spell damage failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #4268: applying a player's spell damage to AI targets failed:`, err?.message ?? err);
  }
}

// --- preCreateChatMessage / createChatMessage: a deterministic save reaction (#1392) ---

/**
 * Synchronous; never throws or cancels. A `saving-throw` card the system rolled
 * for an agent-controlled saver in a module combat: when a deterministic reaction
 * (see decideSaveAdjustment) improves its degree, the card is created already
 * corrected -- `context.outcome`, the degree label in the flavor, the original and
 * adjusted outcome flags and a `saveReactionIntercept` commit record -- and the
 * ACTIVE GM commits it on `createChatMessage` (one public note, one commit, never a
 * second card). Left alone: a card the module rolled itself (`isModuleRollingSave`),
 * one a reroll already shaped (`saveRerollReaction`, `unveilSecretReveal`,
 * `rewriteFate`), one already intercepted, a player-controlled saver (those stay on
 * #960's retroactive path), and anything unreadable.
 */
export function interceptSaveMessage(message, data) {
  try {
    if (!interceptionEnabled("saveCard")) return;
    if (isModuleRollingSave()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "saving-throw" || !context.outcome) return;
    const own = message.flags?.[MODULE_ID];
    if (own?.saveReactionIntercept || own?.saveRerollReaction || own?.unveilSecretReveal || own?.rewriteFate) return;
    const found = speakerCombatant(message, "saveCard");
    if (!found) return;
    const { combat, combatant: saver } = found;
    if (saver.isDefeated || !saver.getFlag?.(MODULE_ID, "agentControlled")) return;
    const dc = Number(context.dc?.value);
    const saveSlug = SAVE_SLUGS.find((s) => Array.from(context.domains ?? []).includes(s)) ?? null;
    if (!Number.isFinite(dc) || !saveSlug) return;
    const roll = message.rolls?.[0];
    const event = {
      outcome: context.outcome,
      total: roll?.total ?? null,
      natural: naturalD20(roll),
      dc,
      saveSlug,
      traits: saveTraits(Array.from(context.options ?? [])),
      owned: true,
    };
    const options = collectSaveReactionOptions(combat, saver, event).filter((o) => !spentLocally.has(spentKey(o.reactor, combat)));
    const decision = decideSaveAdjustment(options, event);
    if (!decision) return;

    const { reactor, def } = decision.option;
    spentLocally.add(spentKey(reactor, combat));
    const commit = {
      kind: "save",
      commitId: foundry.utils.randomID(),
      combatId: combat.id,
      reactorId: reactor.id,
      defId: def.id,
      saverId: saver.id,
      round: combat.round,
      original: event.outcome,
      adjusted: decision.newDegree,
      total: event.total,
      natural: event.natural,
      dc,
      saveSlug,
      traits: event.traits,
    };
    const flavor = message.flavor ?? data?.flavor ?? "";
    const scope = context.dc?.scope === "attack" ? "Attack" : "Check";
    message.updateSource({
      "flags.pf2e.context.outcome": decision.newDegree,
      [`flags.${MODULE_ID}.saveReactionIntercept`]: commit,
      [`flags.${MODULE_ID}.reactionOriginalOutcome`]: event.outcome,
      [`flags.${MODULE_ID}.reactionAdjustedOutcome`]: decision.newDegree,
      flavor: patchDegreeInFlavor(flavor, decision.newDegree, degreeLabels(scope) ?? (scope === "Check" ? CHECK_DEGREE_LABELS : undefined)),
    });
  } catch (err) {
    recordError("saveCard", err);
  }
}

/**
 * createChatMessage, ACTIVE GM only: commits a corrected save card's reaction (the
 * reaction is spent, its frequency and recharge, one public line). Idempotent per
 * `commitId`; if the authoritative state no longer allows it the card stands and the
 * GM is told. Never throws.
 */
export async function commitInterceptedSave(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.saveReactionIntercept;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat) return;
    const committed = await commitSaveAdjustmentReaction(combat, c);
    if (!committed) {
      await whisperGm(
        `<p>${escapeHtml(c.defId)} was already spent (or no longer valid) when its commit arrived. The save card already shows the adjusted result and stands; the reaction's own effects were not applied a second time.</p>`,
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1392: save-card commit failed:`, err?.message ?? err);
  }
}

// --- createChatMessage: a reroll reaction on a system-rolled save (#1035) ---- ----

/**
 * createChatMessage, ACTIVE GM only: commits a Cat's Luck / Shift Fate /
 * Distracting Frolic reroll that shaped this save card (the flag on the one
 * final message is the relay, no socket). Idempotent per `commitId`; if the
 * authoritative state no longer allows it the card stands and the GM is told.
 * Never throws.
 */
export async function commitSaveReroll(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.saveRerollReaction;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat) return;
    const committed = await commitSaveRerollReaction(combat, c);
    if (!committed) {
      const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
      await whisperGm(
        `<p>${esc(c.defId)} was already spent (or no longer valid) when its commit arrived. The save card already shows the rerolled result and stands; the reaction's own effects were not applied a second time.</p>`,
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1035: save-reroll commit failed:`, err?.message ?? err);
  }
}

/**
 * #1612: createChatMessage, ACTIVE GM only: commits an Unveil Secret reveal that
 * shaped this check's card (the dragon's reaction is spent, the marker ends).
 * Idempotent per `commitId`; never throws.
 */
export async function commitUnveilSecret(message) {
  try {
    if (!isActiveGmClient()) return;
    const c = message?.flags?.[MODULE_ID]?.unveilSecretReveal;
    if (!c?.commitId || committedIds.has(c.commitId)) return;
    committedIds.add(c.commitId);
    const combat = game.combats?.get?.(c.combatId);
    if (!combat) return;
    const spent = await commitUnveilSecretReveal(combat, c);
    if (!spent) {
      await whisperGm(
        "<p>An Unveil Secret reveal arrived after the dragon's reaction was already spent (or no longer valid). The check card already shows the lower roll and stands; the Unveil Secret effect was ended.</p>",
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1612: Unveil Secret commit failed:`, err?.message ?? err);
  }
}

// --- preCreateItem: condition negation (GM client only) -----------------------

/** Returns `false` (cancel creation) only for a negated harmful condition;
 * otherwise `undefined`. Never throws. */
export function interceptCreateItem(item, data) {
  try {
    if (!interceptionEnabled("createCondition")) return undefined;
    // Only a GM client can commit the reaction; elsewhere #960's createItem path runs.
    if (!isActiveGmClient() || isModuleApplyingCondition()) return undefined;
    const actor = item?.parent;
    if (item?.type !== "condition" || !actor || actor.documentName !== "Actor" || actor.type === "character") return undefined;
    const slug = item.slug ?? item.system?.slug ?? data?.system?.slug;
    const combat = (game.combats?.contents ?? []).find(
      (c) => isModuleCombat(c) && Array.from(c.combatants ?? []).some((x) => x.actor?.id === actor.id),
    );
    if (!combat) return undefined;
    const reactor = Array.from(combat.combatants).find((x) => x.actor?.id === actor.id);
    if (!reactor || combat.combatant?.id === reactor.id) return undefined;
    const options = collectConditionReactionOptions(combat, reactor, slug).filter(
      (o) => !spentLocally.has(spentKey(o.reactor, combat)),
    );
    const chosen = decideConditionNegation(options);
    if (!chosen) return undefined;
    spentLocally.add(spentKey(reactor, combat));
    executeConditionReaction(combat, chosen, { source: "policy", rationale: null }).catch((err) => {
      console.error(`${MODULE_ID} | #963: condition-negation commit failed:`, err?.message ?? err);
      whisperGm(`<p>${reactor.name}'s condition negation could not be recorded after the condition was cancelled; check its reaction and frequency by hand.</p>`);
    });
    return false;
  } catch (err) {
    recordError("createCondition", err);
    return undefined;
  }
}

// --- applyDamage wrapper (GM client only) -------------------------------------

const damageTotal = (damage) => (typeof damage === "number" ? damage : Number(damage?.total ?? NaN));
const damageTypesOf = (damage) => {
  try {
    return (damage?.instances ?? []).map((i) => i.type).filter(Boolean);
  } catch {
    return [];
  }
};

/** #4113: a united minion companion has no combatant (pf2e refuses one), so a hit on its token finds the LORD's module combat, with the companion's stand-in as the target. */
function companionFallback(tokenId, args) {
  if (!tokenId) return null;
  const token = args?.token?.document ?? args?.token ?? null;
  for (const c of game.combats?.contents ?? []) {
    if (!isModuleCombat(c)) continue;
    const sceneToken = Array.from(c.scene?.tokens ?? []).find((t) => t?.id === tokenId) ?? token;
    const found = companionStandInFor(c, sceneToken);
    if (found) return { combat: c, target: found.standIn };
  }
  return null;
}

/** The module combat holding the damaged creature and its combatant, or null.
 * The token id wins; the actor id is the fallback. */
function moduleCombatFor(actor, args) {
  const tokenId = args?.token?.id ?? args?.token?.document?.id ?? null;
  const isTarget = (x) => x.actor?.id === actor?.id;
  const targetIn = (c) => (tokenId ? combatantForTokenId(c, tokenId) : Array.from(c.combatants ?? []).find(isTarget)); // #3495: any troop segment
  const combat = (game.combats?.contents ?? []).find((c) => isModuleCombat(c) && targetIn(c));
  if (!combat) return companionFallback(tokenId, args);
  const target = targetIn(combat);
  return target ? { combat, target } : null;
}

/** #3329: the module-owned, one-shot applyDamage arg key carrying `immunityIgnore`
 * adjustments (Propel Sphere); the wrapper merges it inside its synchronous IWR
 * window and strips it before pf2e sees the args. */
export { IWR_ARGS_KEY };

/** One-time GM whisper per session when the IWR shape check fails. */
let warnedIwr = false;

/** #1052: the IWR adjustment context for one damage application; `{}` (no
 * adjustment) when the layer is off, there is no module combat, or it throws. */
function iwrContext(actor, args) {
  try {
    // #3329: the one-shot bypass key in the args; a closed list of kinds (immunityIgnore, #3726 weakerOf, #3546 resistanceReduction: Crush Chitin).
    const raw = args?.[IWR_ARGS_KEY];
    const keyAdjustments = Array.isArray(raw) ? raw.filter((a) => a && typeof a === "object" && (a.kind === "immunityIgnore" || a.kind === "weakerOf" || a.kind === "resistanceReduction")) : [];
    let combatAdjustments = [];
    let targetName = null;
    if (interceptionEnabled("applyDamage")) {
      const found = moduleCombatFor(actor, args);
      if (found) {
        const { combat, target } = found;
        combatAdjustments = adjustmentsFor(combat, target, { timed: getTimedAdjustments(combat) });
        targetName = target.name ?? null;
      }
    }
    const adjustments = [...combatAdjustments, ...keyAdjustments];
    if (!adjustments.length) return {};
    return {
      adjustments,
      hold: keyAdjustments.length > 0, // #3329: the one-shot bypass stays in force until the original settles
      onShapeBroken: () => {
        if (warnedIwr) return;
        warnedIwr = true;
        whisperGm(`<p>IWR adjustments (#1052) were skipped: ${escapeHtml(actor?.name)}'s resistances, weaknesses or immunities have an unexpected shape. Apply any aura resistance change by hand.</p>`);
      },
      onChange: (changes) => {
        const lines = describeChanges(targetName ?? actor?.name ?? "the target", changes, adjustments);
        if (lines.length) whisperGm(lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(""));
      },
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #1052: resolving IWR adjustments failed:`, err?.message ?? err);
    return {};
  }
}

/** #4089: the primitives Defend Our Union runs on; a test seam replaces them. */
let defendUnionCore = () => ALLY_REACTION_GRANT_CORE;
export function setDefendOurUnionCore(fn) {
  defendUnionCore = typeof fn === "function" ? fn : () => ALLY_REACTION_GRANT_CORE;
}

const escapeHtml = (v) => foundry.utils.escapeHTML?.(String(v ?? "")) ?? String(v ?? "");

/**
 * Returns adjusted `applyDamage` args (`shieldBlockRequest: true`) after
 * committing Shield Block, or null for "no change". Only for damage whose
 * source is an identified, human-driven attacker's weapon/melee item (the
 * system's own Apply button passes `item`; the module's own damage calls pass
 * none, so they are never touched). Never throws.
 *
 * #1392: `args.item?.actor` is the only attacker identity PF2e 8.7.2 hands to
 * `applyDamage` (the card's origin item; the DamageRoll's options hold a user id
 * and `rollOptions` no actor), so damage with no item -- HP-bar edits, hand-made
 * rolls, a persistent-damage tick (its item is the target's own condition), a
 * trap/hazard (never human-driven) -- is unprotected by design. The contract is
 * pinned in tests/reaction-intercept-damage.test.mjs.
 */
export async function interceptDamage(actor, args) {
  try {
    if (!interceptionEnabled("applyDamage") || !isActiveGmClient()) return null;
    if (!args || args.shieldBlockRequest) return null;
    const item = args.item;
    const attackerActor = item?.actor;
    if (!attackerActor || !actor) return null;
    const total = damageTotal(args.damage);
    if (!Number.isFinite(total) || total <= 0) return null;
    const found = moduleCombatFor(actor, args);
    if (!found) return null;
    const { combat, target } = found;
    const members = Array.from(combat.combatants);
    const attacker = members.find((x) => x.actor?.id === attackerActor.id);
    if (!target || !attacker || target.id === attacker.id || attacker.isDefeated) return null;
    if (!isExcludedFromAutoPlay(attacker, partyActorIds())) return null;
    const damageTypes = damageTypesOf(args.damage);
    const damageAmounts = damageAmountsOf(args.damage); // #3336: per-type amounts, for the triggering-type pick
    const options = collectDefensiveReactionOptions(combat, target, attacker, "damageIncoming", {
      incomingDamage: total,
      damageTypes,
      damageAmounts,
    }).filter((o) => !spentLocally.has(spentKey(o.reactor, combat)));
    let adjusted = null;
    const chosen = decideShieldBlock(options, { itemType: item.type, damageTypes, incomingDamage: total });
    if (chosen) {
      spentLocally.add(spentKey(chosen.reactor, combat));
      await executeShieldBlock(combat, chosen, attacker, { source: "policy", rationale: null });
      adjusted = { ...args, shieldBlockRequest: true };
    }
    // #3336: Energy Ward (Facetbound Cascader): resistance to the triggering type, created before pf2e applies this damage. One reaction: not after a Shield Block.
    if (!chosen) {
      const ward = decideTriggeringTypeResist(options.filter((o) => !spentLocally.has(spentKey(o.reactor, combat))), { incomingDamage: total, damageTypes, damageAmounts });
      if (ward) {
        spentLocally.add(spentKey(ward.reactor, combat));
        await executeShieldBlock(combat, ward, attacker, { source: "policy", rationale: null }); // dispatches to executeEnergyWardReaction on the option's kind
      }
    }
    // #4089: Defend Our Union: the lord of a united companion Strides and Strikes the attacker; a successful Strike reduces the damage by a fixed total (#4159: `protection.reduction`, split into typed resistances by the damage funnel).
    await loadDefendOurUnionPin();
    const union = await defendOurUnionFor({ combat, target, attacker, args, total, core: defendUnionCore(), note: whisperGm });
    if (union?.text) await whisperGm(`<p>${escapeHtml(union.text)}</p>`);
    // #962: a champion's Retributive Strike / Flash of Grandeur for the damaged ally.
    const protection = await resolveAllyProtection(combat, attacker, target, { incomingDamage: total, allowNpc: true }); // #1887: #1392 (a)(b)(c) identify the attacker, and the resistance lands before the damage
    if (union?.reduction > 0) protection.reduction = union.reduction; // #4159: a fixed total, not a per-instance resistance; the champion's resistance is untouched
    if (protection.resistance || protection.reduction || protection.negate || protection.after) {
      adjusted = { ...(adjusted ?? args), __allyProtection: protection };
    }
    return adjusted;
  } catch (err) {
    recordError("applyDamage", err);
    return null;
  }
}

let inIntercept = false;

/** #1062: damage rolls Brain Loss already handled (a repeated application of
 * the same roll never destroys a second blister) and actors with a Brain Loss
 * check in flight (plain-number damage has no roll to key on). */
const brainLossSeen = new WeakSet();
const brainLossInFlight = new Set();

/**
 * #1062: the post-damage step. When the target is a jah-tohl-style creature
 * (Brain Blisters + Brain Loss passives) in a module combat and the damage
 * crosses a Brain Loss threshold, it rolls the DC from its own passive and
 * destroys a blister per failed save. Active GM client only; never throws, so
 * it can never fail the damage application.
 */
async function afterDamageApplied(actor, args) {
  try {
    await forwardHazardDamage(actor, args); // #3452: a hazard that took damage (the damage has landed: "takes the damage, then gains immunity")
    const profile = brainLossProfile(actor);
    if (!profile || !isActiveGmClient()) return;
    const found = moduleCombatFor(actor, args);
    if (!found) return;
    const saves = brainLossTrigger(brainLossDamage(args));
    if (!saves.length) return;
    const rollKey = args?.damage && typeof args.damage === "object" ? args.damage : null;
    if (rollKey ? brainLossSeen.has(rollKey) : brainLossInFlight.has(actor.id)) return;
    if (rollKey) brainLossSeen.add(rollKey);
    brainLossInFlight.add(actor.id);
    try {
      const hp = actor.system?.attributes?.hp?.value;
      if (typeof hp === "number" && hp <= 0) return;
      const item = Array.from(actor.items ?? []).find((i) => i?.name === "Brain Loss") ?? null;
      for (const save of saves) {
        const outcome = await rollNpcSelfSave(found.target, save, profile.dc, item);
        if (outcome !== "failure" && outcome !== "criticalFailure") continue;
        const next = applyBrainLoss(readBrainState(actor), true);
        await writeBrainState(actor, next);
        await syncBrainStupefied(actor);
        try {
          await ChatMessage.create({
            content: `<p>${escapeHtml(found.target.name ?? actor.name)} fails its DC ${profile.dc} ${save === "will" ? "Will" : "Fortitude"} save: a brain blister is destroyed (${next.destroyed} destroyed, ${next.filled} full).</p>`,
          });
        } catch (err) {
          console.warn(`${MODULE_ID} | #1062: announcing Brain Loss failed:`, err?.message ?? err);
        }
      }
    } finally {
      brainLossInFlight.delete(actor.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1062: Brain Loss failed:`, err?.message ?? err);
  }
}

/**
 * Wraps `documentClass.prototype.applyDamage` exactly once (a marker on the
 * wrapper, so a repeat call never double-wraps). The original is ALWAYS
 * called, with the original arguments when interception fails. `documentClass`
 * is injected for tests. Returns whether the wrapper is installed.
 */
export function installApplyDamageWrapper({ documentClass = globalThis.CONFIG?.Actor?.documentClass } = {}) {
  const proto = documentClass?.prototype;
  if (typeof proto?.applyDamage !== "function") return false;
  if (proto.applyDamage.__pf2edcWrapped) {
    markDamageWrapperInstalled();
    return true;
  }
  const original = proto.applyDamage;
  async function wrapped(args, ...rest) {
    const hpBefore = hpTotal(this); // #3317: the applied amount is the drop in hit points (plus temporary) across the original call
    // #1052: every call to the original goes through the IWR adjust-call-restore
    // window (context resolved at call time; synchronous around the call).
    // #3329: the one-shot `pf2edcIwr` key is read for the context, then stripped before pf2e sees the args.
    const callOriginal = (a) => {
      const hasKey = a && typeof a === "object" && IWR_ARGS_KEY in a;
      if (hasKey) noteIwrKeySeen(); // #3329: proof for the sender that this wrapper (not just a marker) received the key
      const { [IWR_ARGS_KEY]: _key, ...rest2 } = hasKey ? a : {};
      const clean = hasKey ? rest2 : a;
      return shareLifeApplyDamage(this, clean, (h) => withIwrAdjustments(this, h, (b) => original.call(this, b, ...rest), iwrContext(this, a))); // #2827: Share Life halves first, the host's IWR then applies to its half
    };
    let adjusted = args;
    if (!inIntercept) {
      inIntercept = true;
      try {
        adjusted = (await interceptDamage(this, args)) ?? args;
      } catch (err) {
        console.error(`${MODULE_ID} | #963: applyDamage wrapper failed:`, err?.message ?? err);
      } finally {
        inIntercept = false;
      }
    }
    // #1671: listed damage deactivates a regenerating NPC's regeneration BEFORE the damage lands.
    // Guarded on its own: a failure here never stops the damage.
    try {
      await markDeactivatedFor(this, adjusted);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1671: regeneration deactivation failed:`, err?.message ?? err);
    }
    // #962/#1030: ally protection rides along as a marker (the whole
    // `{ resistance, negate, after }` result) -- strip it before PF2e sees the
    // args. A negated (Repent) damage never reaches the original applyDamage.
    if (adjusted?.__allyProtection) {
      const { __allyProtection: protection, ...clean } = adjusted;
      const protectedResult = await applyDamageWithProtection(
        { createEmbeddedDocuments: (...a) => this.createEmbeddedDocuments(...a), deleteEmbeddedDocuments: (...a) => this.deleteEmbeddedDocuments(...a), applyDamage: (a) => callOriginal(a) },
        clean,
        protection,
      );
      await afterDamageApplied(this, clean);
      await recordAppliedDamage(this, clean.damage, hpBefore, globalThis.game?.time?.worldTime); // #3317
      return protectedResult;
    }
    const result = await callOriginal(adjusted);
    await afterDamageApplied(this, adjusted);
    await recordAppliedDamage(this, adjusted?.damage, hpBefore, globalThis.game?.time?.worldTime); // #3317
    return result;
  }
  wrapped.__pf2edcWrapped = true;
  wrapped.__pf2edcOriginal = original;
  proto.applyDamage = wrapped;
  markDamageWrapperInstalled();
  return true;
}

// --- registration --------------------------------------------------------------

function onReady() {
  const systemVersion = game.system?.version;
  if (!VERIFIED_INTERCEPT_PF2E_VERSIONS.includes(systemVersion)) {
    console.warn(
      `${MODULE_ID} | #963: PF2e system ${systemVersion} is not in the verified range; reaction interception disabled (#931/#960's retroactive path stays in effect).`,
    );
    return;
  }
  versionVerified = true;
  if (game.user?.isGM) {
    try {
      installApplyDamageWrapper({ documentClass: CONFIG.Actor.documentClass });
    } catch (err) {
      console.error(`${MODULE_ID} | #963: installing the applyDamage wrapper failed:`, err?.message ?? err);
    }
  }
}

/** Registers the kill-switch setting, the three hooks and the ready-time install. */
export function registerReactionInterception() {
  game.settings.register(MODULE_ID, SETTING, {
    name: "PF2EDC.Settings.ReactionInterception.Name",
    hint: "PF2EDC.Settings.ReactionInterception.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, HOLD_SETTING, {
    name: "PF2EDC.Settings.ReactionHoldTimeout.Name",
    hint: "PF2EDC.Settings.ReactionHoldTimeout.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: 3000,
    range: { min: 0, max: 10000, step: 250 },
  });
  Hooks.on("preCreateChatMessage", (message, data) => {
    interceptChatMessage(message, data);
    interceptSpellMessage(message);
    interceptSaveMessage(message, data);
  });
  Hooks.on("createChatMessage", commitInterceptedAttack);
  Hooks.on("createChatMessage", commitInterceptedSpell);
  Hooks.on("createChatMessage", rollAiSpellSaves); // #4259
  Hooks.on("createChatMessage", applyAiSpellDamage); // #4268
  Hooks.on("createChatMessage", commitInterceptedSave);
  Hooks.on("createChatMessage", commitSaveReroll);
  Hooks.on("createChatMessage", commitUnveilSecret);
  Hooks.on("preCreateItem", (item, data) => interceptCreateItem(item, data));
  Hooks.once("ready", onReady);
}
