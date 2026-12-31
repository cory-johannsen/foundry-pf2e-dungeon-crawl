/**
 * #1718: a human player's Flurry of Blows (Monk flourish, 1 action: "Make two
 * unarmed Strikes. If both hit the same creature, combine their damage for the
 * purpose of resistances and weaknesses. Apply your multiple attack penalty
 * normally."). Triggered by the feat's chat card on the author's own client;
 * no movement is involved. Structure mirrors defensive-advance.mjs, without
 * its keyboard-settle / pending-state logic.
 *
 * COMBINED-DAMAGE MECHANISM (the Task 1 spike, verified against the installed
 * pf2e source, applyIWR / actor.applyDamage):
 *  - pf2e applies resistances and weaknesses per DamageInstance of the roll
 *    it is handed. Two separate damage messages, each applied by
 *    handleManualStrikeDamage, would subtract a resistance once per Strike.
 *    A roll holding two same-type instances would too.
 *  - So when both Strikes hit, neither damage roll posts its own message
 *    (`createMessage: false` returns the evaluated DamageRoll and posts
 *    nothing). The two rolls' instances are merged into ONE instance per
 *    damage type (combineHits / damageFormulaFor), evaluated as a fixed-number
 *    DamageRoll, and posted as a single damage-roll message from the player.
 *    handleManualStrikeDamage then applies it once through the normal path
 *    (Shield Block, critical deck, defeat), and pf2e's applyIWR subtracts
 *    each resistance once from the sum.
 *  - A single hit posts its own roll through the same helper.
 *  - Tracker side: with one damage message in the activity the tracker's
 *    DamageCombinator (needs two) does nothing, so it cannot double-post.
 *  - Because damage is held until both Strikes are rolled, "the first Strike
 *    defeats the target" is judged conservatively (wouldDefeat): the first
 *    hit alone must be lethal and the target must have no resistances or
 *    immunities. Otherwise the second Strike is still rolled and the combined
 *    damage resolves the kill.
 */
import { nearestSquares, rollTargetToken } from "./troop-reach.mjs"; // #4441
import { areHostile } from "./force-hostility.mjs";
import { degreeToOutcome, TRACKER_NAMESPACE } from "./defensive-advance-logic.mjs";
import { defaultDeps as defensiveAdvanceDeps, waitForTrackerLog } from "./defensive-advance.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import {
  isFlurryMessage, eligibleFlurryTargets, defaultFlurryPicks, groupHitsByTarget, pickUnarmedStrike, flurryVariants, flourishAlreadyUsed,
  logHasMessage, isUnarmedMeleeStrike, buildCombinedDamageRoll, wouldDefeatTarget,
} from "./flurry-of-blows-logic.mjs";

import { resolveStunningBlows, stunningBlowsActive, totalHitPoints } from "./stunning-blows.mjs"; // #1751
import { combatantForTokenId, combatantTokenId } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = "PF2EDC.Dungeon.Combat.Flurry";
const TAG = `${MODULE_ID} | #1718:`;

const escapeHtml = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function isFlourishMessage(id) {
  const m = globalThis.game?.messages?.get?.(id);
  if (!m) return false;
  if (m.item?.traits?.has?.("flourish")) return true;
  const opts = m.flags?.pf2e?.origin?.rollOptions;
  return Array.isArray(opts) && opts.includes("origin:item:trait:flourish");
}

/**
 * Posts the damage of the Flurry's hits as ONE damage-roll chat message from
 * the player (see the mechanism note atop this file). `hits` is
 * `[{ roll, outcome }]`, one entry per Strike that hit.
 */
export async function postFlurryDamage({ strike, mover, target, hits, titleKey = `${LANG}.DamageTitle` }) {
  const g = globalThis;
  const roll = await buildCombinedDamageRoll(hits, {
    DamageRoll: g.CONFIG.Dice.rolls.find((r) => r.name === "DamageRoll"),
    targetActor: target.actor,
    userId: g.game.userId,
  });
  const outcome = hits.some((h) => h.outcome === "criticalSuccess") ? "criticalSuccess" : "success";
  const item = strike.item;
  const tokenDoc = mover.token;
  const targetRef = target.actor && target.token ? { actor: target.actor.uuid, token: target.token.uuid } : null;
  const title = g.game.i18n.localize(titleKey);
  const targetName = escapeHtml(target.name ?? target.token?.name ?? "");
  await roll.toMessage({
    speaker: g.ChatMessage.getSpeaker({ actor: mover.actor, token: tokenDoc }),
    flavor: `<h4 class="action"><strong>${title}</strong>${targetName ? `: ${targetName}` : ""}</h4>`,
    flags: {
      pf2e: {
        context: {
          type: "damage-roll",
          sourceType: "attack",
          actor: mover.actor?.id ?? null,
          token: tokenDoc?.id ?? null,
          target: targetRef,
          domains: [],
          options: ["damage-roll", `item:type:${item?.type ?? "weapon"}`],
          outcome,
          messageMode: g.game.settings?.get?.("core", "messageMode"),
        },
        target: targetRef,
        origin: item?.getOriginData?.(),
      },
    },
  }, { create: true });
}


/**
 * #1720: asks the player which creature gets the first and which the second
 * Strike. `eligible` is `[{ token, combatant }]`, `defaults` `{ first, second }`.
 * Resolves `{ first, second }` (entries of `eligible`), or null when the
 * dialog is cancelled or closed. Never rejects.
 */
export async function pickFlurryTargets(eligible, defaults) {
  const g = globalThis;
  try {
    const loc = (k) => g.game.i18n.localize(`${LANG}.${k}`);
    const select = (name, picked) =>
      `<div class="form-group"><label>${escapeHtml(loc(name === "first" ? "PickFirst" : "PickSecond"))}</label><select name="${name}">` +
      eligible.map((e) => `<option value="${escapeHtml(e.combatant.id)}"${e.combatant.id === picked?.combatant?.id ? " selected" : ""}>${escapeHtml(e.combatant.name ?? e.token?.name)}</option>`).join("") +
      "</select></div>";
    const result = await g.foundry.applications.api.DialogV2.prompt({
      window: { title: loc("PickerTitle") },
      content: select("first", defaults.first) + select("second", defaults.second),
      ok: {
        label: loc("PickerOk"),
        callback: (_event, button) => {
          const byId = (id) => eligible.find((e) => e.combatant.id === id) ?? null;
          const first = byId(button.form.elements.first.value);
          const second = byId(button.form.elements.second.value);
          return first && second ? { first, second } : null;
        },
      },
      rejectClose: false,
    });
    return result?.first && result?.second ? result : null;
  } catch {
    return null;
  }
}

/** #1720: one chat line naming both creatures when the Strikes go to different ones. */
async function announceFlurryTargets({ mover, first, second }) {
  const g = globalThis;
  try {
    const text = g.game.i18n.format(`${LANG}.Targets`, { first: escapeHtml(first.name), second: escapeHtml(second.name) });
    await g.ChatMessage.create({
      speaker: g.ChatMessage.getSpeaker({ actor: mover.actor, token: mover.token }),
      content: `<p>${text}</p>`,
    });
  } catch (err) {
    g.console?.warn?.(`${TAG} could not post the Flurry targets line:`, err?.message ?? err);
  }
}

export function defaultDeps() {
  return {
    ...defensiveAdvanceDeps(),
    areHostile,
    rollStrikeDamage,
    postDamage: postFlurryDamage,
    wouldDefeat: wouldDefeatTarget,
    isFlourish: isFlourishMessage,
    pickTargets: pickFlurryTargets,
    announceTargets: announceFlurryTargets,
  };
}

const trackerLogOf = (combatant) => combatant?.flags?.[TRACKER_NAMESPACE]?.log;

/**
 * createChatMessage: the author's own client rolls both unarmed Strikes when
 * their Flurry of Blows feat card appears. Never throws.
 */
export async function onFlurryCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const debug = (why) => d.log?.debug?.(`${TAG} Flurry of Blows skipped: ${why}`);
  try {
    if (!isFlurryMessage(message)) return;
    if (message.author?.id !== d.game.user?.id) return debug("card is not ours");
    const sceneId = message.speaker?.scene;
    const combat = d.game.combats?.contents?.find(
      (c) => c.scene?.id === sceneId && d.isModuleCombat(c) && (c.started ?? c.round > 0),
    );
    if (!combat) return debug("no started module combat on the card's scene");
    const mover = combatantForTokenId(combat, message.speaker?.token);
    if (!mover || mover.isDefeated) return debug("acting combatant missing or defeated");
    if (mover.getFlag(MODULE_ID, "agentControlled")) return debug("combatant is AI-controlled");
    if (combat.combatant?.id !== mover.id) return debug("not this combatant's turn");

    // The tracker charges the action when it logs the card; wait for that so
    // the MAP count and the flourish check see the settled log.
    await waitForTrackerLog(mover, (log) => logHasMessage(log, message.id), { sleepFn: d.sleepFn });

    if (flourishAlreadyUsed(trackerLogOf(mover), { excludeMsgId: message.id, isFlourish: d.isFlourish })) {
      d.notify(`${LANG}.FlourishUsed`);
      return debug("a flourish was already used this turn");
    }

    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const distanceOf = (entry) => nearestSquares(mover, entry.combatant, gridSize, d.chebyshevSquares); // #4441: the nearest segment of a troop target
    const eligible = eligibleFlurryTargets({
      targets: d.game.user?.targets, actorTokenId: combatantTokenId(mover), combat,
      isHostile: (c) => d.areHostile(combat, mover, c),
    });
    if (!eligible.length) {
      d.notify(`${LANG}.NoTarget`);
      return debug("no eligible target");
    }
    let picks = defaultFlurryPicks(eligible, distanceOf);
    if (eligible.length > 1) {
      picks = await d.pickTargets(eligible, picks);
      if (!picks) {
        d.notify(`${LANG}.Cancelled`);
        return debug("target picker cancelled");
      }
    }
    // #1720: each Strike is the best unarmed melee Strike in reach of its own target.
    const strikeFor = (entry) => pickUnarmedStrike(mover.actor?.system?.actions, distanceOf(entry), {
      reachOf: (a) => d.actionReachSquares(a, gridDistanceFt),
      isUnarmedMelee: isUnarmedMeleeStrike,
    });
    const firstStrike = strikeFor(picks.first);
    const secondStrike = strikeFor(picks.second);
    if (!firstStrike || !secondStrike) {
      d.notify(`${LANG}.NoStrike`);
      return debug("no ready unarmed melee Strike in reach");
    }
    const sameCreature = picks.first.combatant.id === picks.second.combatant.id;
    if (!sameCreature) await d.announceTargets({ mover, first: picks.first.combatant, second: picks.second.combatant });

    const log = trackerLogOf(mover);
    const [first, second] = Array.isArray(log) ? flurryVariants(log) : [0, 1];

    await d.withDialogsSuppressed(d.game, async () => {
      const strikeOnce = async (variantIndex, strike, entry) => {
        const targetRef = { document: rollTargetToken(mover.token, entry.combatant, { squares: d.actionReachSquares(strike, gridDistanceFt), gridSize, measure: d.chebyshevSquares }) }; // #4441
        const pickVariant = (i) => strike.variants[Math.min(i, strike.variants.length - 1)];
        const roll = await pickVariant(variantIndex).roll({ target: targetRef, createMessage: true, skipDialog: true });
        const outcome = degreeToOutcome(roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess);
        if (!outcome) return null;
        const damage = await d.rollStrikeDamage(strike, { target: targetRef, outcome, createMessage: false });
        return damage ? { roll: damage, outcome } : null;
      };

      const results = [];
      const one = await strikeOnce(first, firstStrike, picks.first);
      results.push({ combatantId: picks.first.combatant.id, hit: one });
      // The second Strike is skipped only when it would go to the same creature the first alone defeats.
      if (sameCreature && one && d.wouldDefeat(picks.first.combatant.actor, one.roll)) {
        d.log?.debug?.(`${TAG} first Strike alone defeats the target; skipping the second`);
      } else {
        const two = await strikeOnce(second, secondStrike, picks.second);
        results.push({ combatantId: picks.second.combatant.id, hit: two });
      }
      const groups = groupHitsByTarget(results);
      for (const group of groups) {
        const entry = group.combatantId === picks.first.combatant.id ? picks.first : picks.second;
        const strike = entry === picks.first ? firstStrike : secondStrike;
        const target = entry.combatant;
        const hpBefore = totalHitPoints(target.actor);
        await d.postDamage({ strike, mover, target, hits: group.hits });
        // #1751: Stunning Blows. Once per creature hit, with its own outcomes
        // and applied damage; its own failures never reach the Flurry or the other creature.
        await runStunningBlows({ combat, mover, target, outcomes: group.hits.map((h) => h.outcome), hpBefore, cardId: message.id }, d);
      }
    });
  } catch (err) {
    d.log.error?.(`${TAG} Flurry of Blows failed:`, err?.message ?? err);
  }
}

// --- #1751: Stunning Blows -----------------------------------------------------------

export const SOCKET = `module.${MODULE_ID}`;
const STUN_TAG = `${MODULE_ID} | #1751:`;
const OUTCOMES = new Set(["criticalSuccess", "success", "failure", "criticalFailure"]);
const handledCards = new Set();

/** Waits (polling the synced actor data) for the damage the GM applies to land; 0 when HP never moved. */
export async function appliedDamageAfter(target, hpBefore, d) {
  for (let i = 0; i < 20; i++) {
    const lost = hpBefore - totalHitPoints(target.actor);
    if (lost > 0) return lost;
    await d.sleepFn(150);
  }
  return 0;
}

async function postStunningLine(monk, text, d) {
  const g = globalThis;
  await g.ChatMessage.create({
    speaker: g.ChatMessage.getSpeaker({ actor: monk.actor, token: monk.token }),
    content: `<p>${text}</p>`,
  });
}

/**
 * After the combined damage was posted: measure the applied damage, then (GM
 * client) roll the save and apply Stunned, or (player client, which cannot
 * update the target) ask the GM client to do it through the module socket.
 * Never throws.
 */
export async function runStunningBlows({ combat, mover, target, outcomes, hpBefore, cardId }, d) {
  try {
    if (!stunningBlowsActive(mover.actor)) return;
    if (!outcomes.some((o) => o === "success" || o === "criticalSuccess")) return;
    const appliedDamage = await appliedDamageAfter(target, hpBefore, d);
    if (!appliedDamage) return d.log?.debug?.(`${STUN_TAG} no damage got through; no Stunning Blows save`);
    if (d.game.user?.isGM) {
      const r = await (d.resolveStunning ?? resolveStunningBlows)({ combat, monk: mover, target, outcomes, appliedDamage });
      if (r.fired) await postStunningLine(mover, r.text, d);
      return;
    }
    d.game.socket.emit(SOCKET, {
      type: "stunningBlowsRelay", combatId: combat.id, monkId: mover.id, targetId: target.id, outcomes, appliedDamage, cardId,
    });
  } catch (err) {
    d.log?.error?.(`${STUN_TAG} Stunning Blows failed:`, err?.message ?? err);
  }
}

/**
 * GM client: a player's Flurry asked for its Stunning Blows save. The sender is
 * the socket-authenticated id; it must own the Monk, the Monk must be on turn
 * with a hostile, living target, and one Flurry card resolves once. Never throws.
 */
export async function handleStunningBlowsRelay(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    const game = d.game;
    if (!game.user?.isGM || msg?.type !== "stunningBlowsRelay" || !senderId) return false;
    const user = game.users?.get?.(senderId);
    const combat = game.combats?.get?.(msg.combatId);
    const monk = combat?.combatants?.get?.(msg.monkId);
    const target = combat?.combatants?.get?.(msg.targetId);
    const outcomes = Array.isArray(msg.outcomes) ? msg.outcomes.filter((o) => OUTCOMES.has(o)).slice(0, 3) : [];
    if (!user || !combat || !monk || !target || !outcomes.length || typeof msg.cardId !== "string") return false;
    if (!(combat.started ?? combat.round > 0) || combat.combatant?.id !== monk.id) return false;
    if (!monk.actor?.testUserPermission?.(user, "OWNER") || monk.getFlag?.(MODULE_ID, "agentControlled")) return false;
    if (target.isDefeated || !d.areHostile(combat, monk, target)) return false;
    const handledKey = `${msg.cardId}:${msg.targetId}`; // #1720: one relay per creature of a card
    if (handledCards.has(handledKey)) return false;
    handledCards.add(handledKey);
    const r = await (d.resolveStunning ?? resolveStunningBlows)({
      combat, monk, target, outcomes, appliedDamage: Number(msg.appliedDamage) || 0,
    });
    if (r.fired) await postStunningLine(monk, r.text, d);
    return r.fired;
  } catch (err) {
    d.log?.error?.(`${STUN_TAG} Stunning Blows relay failed:`, err?.message ?? err);
    return false;
  }
}

/** Registers the createChatMessage hook (the socket listener is registerFlurryOfBlowsSocket; wrapped so Foundry's extra args never become `deps`). */
export function registerFlurryOfBlowsHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onFlurryCard(message));
}

/** #2642: the GM-side Stunning Blows relay listener. Registered from module.mjs's `ready`
 * hook: `game.socket` does not exist while the module's top level is evaluated. */
export function registerFlurryOfBlowsSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error(`${MODULE_ID} | #2642: game.socket missing at ready; Stunning Blows relay not registered`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === "stunningBlowsRelay") handleStunningBlowsRelay(msg, senderId);
  });
}
