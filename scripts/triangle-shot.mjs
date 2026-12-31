/**
 * #1754: a human player's Triangle Shot (Monk 18, 2 actions: "Make three ranged
 * Strikes against a single target with the required weapon, each using your
 * current multiple attack penalty, and you take an additional -2 penalty. This
 * counts as two attacks ... combine the attacks' damage ... Stunning Blows
 * applies ... If all three Strikes hit, the target takes 3d6 persistent bleed
 * damage."). Triggered by the feat's chat card on the author's own client,
 * structured like onFlurryCard (flurry-of-blows.mjs), whose combined-damage
 * poster and Stunning Blows runner it reuses.
 *
 *  - The three Strikes use ONE MAP variant (the current step); the -2 is the
 *    feat's own `triangle-shot` RollOption + FlatModifier, switched on by passing
 *    the roll option on each roll (no hand-built modifier).
 *  - Each hit's damage is held; the combined damage posts once.
 *  - The bleed: the persistent-damage condition cannot be made through
 *    actor.increaseCondition (pf2e opens a dialog for it and returns null), so,
 *    as #1672's bleed does, it is a persistent DamageRoll applied through
 *    actor.applyDamage (pf2e builds the condition from the roll's persistent
 *    instance, `criticalHit` only for degreeOfSuccess 3, so a critical never
 *    doubles it). A player client cannot update the target, so it asks the GM
 *    client through the module socket (`triangleShotBleedRelay`).
 */
import { nearestSquares, rollTargetToken } from "./troop-reach.mjs"; // #4441
import { areHostile } from "./force-hostility.mjs";
import { degreeToOutcome, TRACKER_NAMESPACE } from "./defensive-advance-logic.mjs";
import { waitForTrackerLog } from "./defensive-advance.mjs";
import { eligibleFlurryTargets, logHasMessage } from "./flurry-of-blows-logic.mjs";
import {
  defaultDeps as flurryDefaultDeps, runStunningBlows, appliedDamageAfter, SOCKET,
} from "./flurry-of-blows.mjs";
import { totalHitPoints } from "./stunning-blows.mjs";
import {
  isTriangleShotMessage, inMonasticArcherStance, pickBowStrike, triangleShotVariant, allThreeHit, hasTriangleShot,
  wouldDefeatHeld, TRIANGLE_SHOT_OPTION, isStanding, applyBleedWith,
} from "./triangle-shot-logic.mjs";
import { combatantForTokenId, combatantTokenId } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = "PF2EDC.Dungeon.Combat.TriangleShot";
const TAG = `${MODULE_ID} | #1754:`;
const RELAY_TYPE = "triangleShotBleedRelay";
const handledBleeds = new Set();

const trackerLogOf = (combatant) => combatant?.flags?.[TRACKER_NAMESPACE]?.log;

/** Rolls and applies the bleed (GM client only); resolves whether it was applied. */
export async function applyBleedNow(target, rollerActor = null) {
  const DamageRoll = globalThis.CONFIG.Dice.rolls.find((r) => r.name === "DamageRoll");
  return applyBleedWith(target, DamageRoll, rollerActor);
}

/** After the combined damage landed: apply the bleed (GM client) or ask the GM client to (player client). Never throws. */
export async function deliverBleed({ combat, mover, target, cardId }, d) {
  try {
    if (!isStanding(target)) return d.log?.debug?.(`${TAG} target defeated; no bleed`);
    if (d.game.user?.isGM) return void (await (d.applyBleedNow ?? applyBleedNow)(target, mover?.actor ?? null));
    d.game.socket.emit(SOCKET, { type: RELAY_TYPE, combatId: combat.id, monkId: mover.id, targetId: target.id, cardId });
  } catch (err) {
    d.log?.error?.(`${TAG} Triangle Shot bleed failed:`, err?.message ?? err);
  }
}

/**
 * GM client: a player's Triangle Shot asked for its bleed. The sender is the
 * socket-authenticated id; it must own the Monk, the Monk must have the feat
 * and be on turn, the target must be hostile and standing, and one card
 * resolves once per creature. The GM client rolls the bleed itself. Never throws.
 */
export async function handleTriangleShotBleedRelay(msg, senderId, deps = {}) {
  const d = { areHostile, log: console, game: globalThis.game, ...deps };
  try {
    const game = d.game;
    if (!game?.user?.isGM || msg?.type !== RELAY_TYPE || !senderId) return false;
    const user = game.users?.get?.(senderId);
    const combat = game.combats?.get?.(msg.combatId);
    const monk = combat?.combatants?.get?.(msg.monkId);
    const target = combat?.combatants?.get?.(msg.targetId);
    if (!user || !combat || !monk || !target || typeof msg.cardId !== "string") return false;
    if (!(combat.started ?? combat.round > 0) || combat.combatant?.id !== monk.id) return false;
    if (!monk.actor?.testUserPermission?.(user, "OWNER") || monk.getFlag?.(MODULE_ID, "agentControlled")) return false;
    if (!hasTriangleShot(monk.actor)) return false;
    if (!isStanding(target) || !d.areHostile(combat, monk, target)) return false;
    const key = `${msg.cardId}:${msg.targetId}`;
    if (handledBleeds.has(key)) return false;
    handledBleeds.add(key);
    return await (d.applyBleedNow ?? applyBleedNow)(target, monk.actor);
  } catch (err) {
    d.log?.error?.(`${TAG} Triangle Shot bleed relay failed:`, err?.message ?? err);
    return false;
  }
}

export function defaultDeps() {
  return {
    ...flurryDefaultDeps(),
    wouldDefeatHeld,
    applyBleed: deliverBleed,
    postDamage: (args) => flurryDefaultDeps().postDamage({ ...args, titleKey: `${LANG}.DamageTitle` }),
  };
}

/**
 * createChatMessage: the author's own client rolls the three Strikes when
 * their Triangle Shot feat card appears. Never throws.
 */
export async function onTriangleShotCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const debug = (why) => d.log?.debug?.(`${TAG} Triangle Shot skipped: ${why}`);
  try {
    if (!isTriangleShotMessage(message)) return;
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

    await waitForTrackerLog(mover, (log) => logHasMessage(log, message.id), { sleepFn: d.sleepFn });

    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const eligible = eligibleFlurryTargets({
      targets: d.game.user?.targets, actorTokenId: combatantTokenId(mover), combat,
      isHostile: (c) => d.areHostile(combat, mover, c),
    });
    if (!eligible.length) {
      d.notify(`${LANG}.NoTarget`);
      return debug("no eligible target");
    }
    if (eligible.length > 1) {
      d.notify(`${LANG}.MultipleTargets`);
      return debug("more than one target");
    }
    if (!inMonasticArcherStance(mover.actor)) {
      d.notify(`${LANG}.NoStance`);
      return debug("not in Monastic Archer Stance");
    }
    const [{ combatant: target }] = eligible;
    const distance = nearestSquares(mover, target, gridSize, d.chebyshevSquares); // #4441: the nearest segment of a troop target
    const strike = pickBowStrike(mover.actor?.system?.actions, distance, { reachOf: (a) => d.actionReachSquares(a, gridDistanceFt) });
    if (!strike) {
      d.notify(`${LANG}.NoBow`);
      return debug("no ready bow Strike in range");
    }

    const log = trackerLogOf(mover);
    const variantIndex = Array.isArray(log) ? triangleShotVariant(log) : 0;
    const targetRef = { document: rollTargetToken(mover.token, target, { squares: d.actionReachSquares(strike, gridDistanceFt), gridSize, measure: d.chebyshevSquares }) }; // #4441
    const variant = strike.variants[Math.min(variantIndex, strike.variants.length - 1)];

    await d.withDialogsSuppressed(d.game, async () => {
      const outcomes = [];
      const hits = [];
      for (let i = 0; i < 3; i++) {
        if (i > 0 && hits.length && d.wouldDefeatHeld(target.actor, hits.map((h) => h.roll))) {
          d.log?.debug?.(`${TAG} the held damage already defeats the target; stopping at ${i} Strike(s)`);
          break;
        }
        const roll = await variant.roll({ target: targetRef, createMessage: true, skipDialog: true, options: [TRIANGLE_SHOT_OPTION] });
        const outcome = degreeToOutcome(roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess);
        outcomes.push(outcome);
        if (outcome === "success" || outcome === "criticalSuccess") {
          const damage = await d.rollStrikeDamage(strike, { target: targetRef, outcome, createMessage: false });
          if (damage) hits.push({ roll: damage, outcome });
        }
      }
      const hpBefore = totalHitPoints(target.actor);
      if (hits.length) await d.postDamage({ strike, mover, target, hits });
      // Stunning Blows once, with every Strike's outcome (it waits for the applied damage).
      await runStunningBlows({ combat, mover, target, outcomes, hpBefore, cardId: message.id }, d);
      if (allThreeHit(outcomes) && hits.length === 3) {
        await appliedDamageAfter(target, hpBefore, d); // let the combined damage land before judging "defeated"
        if (isStanding(target)) await d.applyBleed({ combat, mover, target, cardId: message.id }, d);
      }
    });
  } catch (err) {
    d.log.error?.(`${TAG} Triangle Shot failed:`, err?.message ?? err);
  }
}

/** Registers the createChatMessage hook (the socket listener is registerTriangleShotSocket). */
export function registerTriangleShotHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onTriangleShotCard(message));
}

/** #2642: the GM-side bleed relay listener, registered from module.mjs's `ready` hook
 * (`game.socket` does not exist at top-level evaluation). */
export function registerTriangleShotSocket(socket = globalThis.game?.socket) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket missing at ready; bleed relay not registered`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handleTriangleShotBleedRelay(msg, senderId);
  });
}
