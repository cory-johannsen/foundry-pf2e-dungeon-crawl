/**
 * #1278: a human player's Defensive Advance (Champion flourish, 2 actions:
 * "You Raise your Shield and Stride. If you end your movement within melee
 * reach of at least one enemy, you can make a melee Strike against that
 * enemy").
 *
 * The PF2E Automated Action Tracker (pf2e-auto-action-tracker) models the
 * feat as one 2-action activity but only absorbs its parts at no extra cost
 * in the order Raise a Shield -> Stride -> Strike, and players Stride first,
 * which breaks the activity and charges every later action again. This
 * module (1) raises the shield the moment the feat card appears and (2)
 * Strikes the targeted enemy when the first completed movement ends in melee
 * reach, both on the acting player's own client, through the normal PF2e
 * pipeline, so the tracker, handleManualStrikeDamage and the reaction hooks
 * treat the Strike exactly like a manual one.
 */
import { rollTargetToken } from "./troop-reach.mjs"; // #4441
import {
  isModuleCombat, isMeleeStrikeAction, chebyshevSquares, actionReachSquares,
} from "./dungeon-combat.mjs";
import { areHostile } from "./force-hostility.mjs";
import {
  TRACKER_NAMESPACE, isDefensiveAdvanceMessage, createPendingStore, armPending,
  peekPending, consumePending, resolveTargetToken, validateTarget, pickMeleeStrike,
  mapVariantIndex, clearPendingWhere, logHasMessage, activityHasMoveChild, activityHasRaiseChild, isShieldRaiseCard,
  degreeToOutcome, summarizeTrackerLog, describeChatMessage, staleRaiseEffectIds,
} from "./defensive-advance-logic.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";
import { combatantForToken, combatantForTokenId, combatantTokenId } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = "PF2EDC.Dungeon.Combat.DefensiveAdvance";
const TAG = `${MODULE_ID} | #1278:`;

/** Client-local pending Strikes, keyed by token id (see armPending). */
export const pendingDefensiveAdvance = createPendingStore();

/**
 * #1278: the moveToken hook fires BEFORE the token document updates, so the
 * document still holds the START square. The end of the move is
 * `movement.destination`, else the last waypoint, else the document itself.
 */
export function moveEndPosition(tokenDoc, movement) {
  const last = (list) => (Array.isArray(list) && list.length ? list[list.length - 1] : null);
  const end = movement?.destination ?? last(movement?.pending?.waypoints) ?? last(movement?.passed?.waypoints);
  const x = Number.isFinite(end?.x) ? end.x : tokenDoc.x;
  const y = Number.isFinite(end?.y) ? end.y : tokenDoc.y;
  return { x, y, width: tokenDoc.width, height: tokenDoc.height };
}

/** The mover's Stride distance in feet (its land/primary speed), 25 when unreadable. */
export function strideFeet(actor) {
  const v = Number(actor?.system?.attributes?.speed?.value ?? actor?.attributes?.speed?.value);
  return Number.isFinite(v) && v > 0 ? v : 25;
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function defaultDeps() {
  return {
    game: globalThis.game,
    log: console,
    notify: (key) => globalThis.ui?.notifications?.warn(globalThis.game.i18n.localize(key)),
    raiseAShield: (args) => globalThis.game.pf2e.actions.raiseAShield(args),
    renderTemplate: (path, data) => globalThis.foundry.applications.handlebars.renderTemplate(path, data),
    localize: (key) => globalThis.game.i18n.localize(key),
    format: (key, data) => globalThis.game.i18n.format(key, data),
    speakerFor: (actor, token) => globalThis.ChatMessage.getSpeaker({ actor, token }),
    createChatMessage: (data) => globalThis.ChatMessage.create(data),
    sleepFn: defaultSleep,
    deleteItems: (actor, ids) => actor.deleteEmbeddedDocuments("Item", ids),
    hooks: globalThis.Hooks,
    strideFeet,
    isModuleCombat,
    isMeleeStrikeAction,
    chebyshevSquares,
    actionReachSquares,
    areHostile,
    withDialogsSuppressed: (g, fn) => withDialogsSuppressed(g, fn),
  };
}

// pf2e 8.7.2's own chat/action templates (the ones its Raise a Shield card is built from).
const ACTION_FLAVOR_TEMPLATE = "systems/pf2e/templates/chat/action/flavor.hbs";
const ACTION_CONTENT_TEMPLATE = "systems/pf2e/templates/chat/action/content.hbs";
const EMOTE_STYLE = () => globalThis.CONST?.CHAT_MESSAGE_STYLES?.EMOTE ?? 2;

/**
 * #1278: posts the Raise a Shield card pf2e leaves out. pf2e's raiseAShield creates the effect
 * but posts its card only when `game.combat` is set on the raising client, and the tracker claims
 * the activity's first step only from a chat message: a plain emote with no origin / item /
 * context, an `h4.action` title and the action glyph (GenericActionDetector). Built from pf2e's
 * own templates so the shape is the one the tracker already recognises.
 */
export async function postRaiseShieldCard(mover, shield, d) {
  const actor = mover.actor;
  const flavor = await d.renderTemplate(ACTION_FLAVOR_TEMPLATE, {
    action: { title: d.localize("PF2E.Actions.RaiseAShield.Title"), glyph: "1" }, traits: [],
  });
  const content = await d.renderTemplate(ACTION_CONTENT_TEMPLATE, {
    imgPath: shield.img,
    message: d.format("PF2E.Actions.RaiseAShield.Content", { actor: actor.name, weapon: shield.name, shield: shield.name }),
  });
  return d.createChatMessage({
    style: EMOTE_STYLE(), speaker: d.speakerFor(actor, mover.token), flavor, content,
  });
}

const trackerLogOf = (combatant) => combatant?.flags?.[TRACKER_NAMESPACE]?.log;

/**
 * Poll the combatant's tracker log until `predicate(log)` holds, up to
 * `attempts` sleeps. The tracker records actions through an async GM socket
 * call, so an action we trigger can be evaluated before the entry it depends
 * on exists. Resolves false on timeout (callers proceed anyway).
 */
export async function waitForTrackerLog(combatant, predicate, { attempts = 20, intervalMs = 100, sleepFn = defaultSleep } = {}) {
  for (let i = 0; i < attempts; i++) {
    if (predicate(trackerLogOf(combatant) ?? [])) return true;
    await sleepFn(intervalMs);
  }
  return predicate(trackerLogOf(combatant) ?? []);
}

/**
 * createChatMessage: the author's own client reacts to their Defensive
 * Advance feat card. Raises the shield (never lowering a raised one) and
 * arms the pending Strike. Never throws.
 */
export async function onDefensiveAdviceCard(message, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!isDefensiveAdvanceMessage(message)) return;
    if (message.author?.id !== d.game.user?.id) return;
    const sceneId = message.speaker?.scene;
    const combat = d.game.combats?.contents?.find(
      (c) => c.scene?.id === sceneId && d.isModuleCombat(c) && (c.started ?? c.round > 0),
    );
    if (!combat) return;
    const mover = combatantForTokenId(combat, message.speaker?.token);
    if (!mover || mover.isDefeated) return;
    if (mover.getFlag(MODULE_ID, "agentControlled")) return;
    if (combat.combatant?.id !== mover.id) return;

    // Arm first so a fast drag during the tracker wait still finds it armed.
    armPending(pendingDefensiveAdvance, {
      tokenId: combatantTokenId(mover), combatId: combat.id, combatantId: mover.id,
      round: combat.round, featMessageId: message.id,
    });

    await waitForTrackerLog(mover, (log) => logHasMessage(log, message.id), { sleepFn: d.sleepFn });

    const shield = mover.actor?.heldShield;
    if (!shield) return d.notify(`${LANG}.NoShield`);
    // raiseAShield is a toggle: with the effect present it LOWERS the shield, so an already-raised
    // shield is left alone. The feat still costs 2 actions (RAW), so the tracker still needs its
    // raise step (a bookkeeping card; pf2e posts none when the raise is not performed).
    if (shield.isRaised) {
      d.notify(`${LANG}.ShieldAlreadyRaised`);
      try {
        await postRaiseShieldCard(mover, shield, d);
        await waitForTrackerLog(mover, (log) => activityHasRaiseChild(log, message.id), { sleepFn: d.sleepFn });
      } catch (err) {
        d.log.error?.(`${TAG} Defensive Advance raise card (shield already raised) failed:`, err?.message ?? err);
      }
      return;
    }
    // #1278: which chat messages does the shield raise create? pf2e may create none.
    const seen = [];
    const hookId = d.hooks?.on?.("createChatMessage", (m) => seen.push(describeChatMessage(m)));
    let posted = false;
    try {
      // Not raised, yet a Raise a Shield effect is on the actor: last turn's expired one. pf2e's
      // raiseAShield would delete it (a toggle) and leave the shield down with no card; clear it first.
      const stale = staleRaiseEffectIds(mover.actor);
      if (stale.length) await d.deleteItems(mover.actor, stale);
      await d.raiseAShield({ actors: [mover.actor] });
      const who = { tokenId: combatantTokenId(mover), actorId: mover.actor?.id };
      // The tracker's chain is raise THEN stride: with no raise card from pf2e it would never see
      // the raise and every later step would be charged again, so post the card pf2e did not.
      if (mover.actor?.heldShield?.isRaised && !seen.some((m) => isShieldRaiseCard(m, who))) {
        await postRaiseShieldCard(mover, shield, d);
        posted = true;
      }
      // ...and let the tracker absorb the raise as the activity's first step before any Stride.
      await waitForTrackerLog(mover, (log) => activityHasRaiseChild(log, message.id), { sleepFn: d.sleepFn });
    } finally {
      d.hooks?.off?.("createChatMessage", hookId);
    }
    d.log.info?.(`${TAG} chat messages created by the shield raise`, {
      combatId: d.game.combat?.id ?? null, started: d.game.combat?.started ?? null, sameCombat: d.game.combat?.id === combat.id,
      raised: !!mover.actor?.heldShield?.isRaised, postedRaiseCard: posted, messages: seen,
    });
    d.log.info?.(`${TAG} tracker log after the shield raise`, summarizeTrackerLog(trackerLogOf(mover)));
  } catch (err) {
    d.log.error?.(`${TAG} Defensive Advance feat handler failed:`, err?.message ?? err);
  }
}

/**
 * Runs `fn` with this user's PF2e check/damage roll dialogs off, restoring
 * the previous values afterwards (the same per-user flag toggle
 * rollAndApplyStrike uses; a player may update their own user flags).
 */
export async function withDialogsSuppressed(game, fn) {
  const settings = game.user.flags?.pf2e?.settings ?? {};
  const prevCheck = settings.showCheckDialogs;
  const prevDamage = settings.showDamageDialogs;
  await game.user.update({
    "flags.pf2e.settings.showCheckDialogs": false,
    "flags.pf2e.settings.showDamageDialogs": false,
  });
  try {
    return await fn();
  } finally {
    await game.user.update({
      "flags.pf2e.settings.showCheckDialogs": prevCheck,
      "flags.pf2e.settings.showDamageDialogs": prevDamage,
    });
  }
}

/**
 * moveToken: the first completed movement of a token with a pending
 * Defensive Advance ends the Stride. If the one targeted enemy is then in
 * melee reach, roll a melee Strike at it exactly as the player would
 * (attack, then damage on a hit); handleManualStrikeDamage applies the
 * damage. `hookArgs` are the moveToken arguments after (tokenDoc, movement);
 * if one is a User other than the local user, the move is not ours and the
 * pending state is left alone. Never throws.
 */
export async function onDefensiveAdviceMove(tokenDoc, movement, deps = {}, hookArgs = []) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!peekPending(pendingDefensiveAdvance, tokenDoc?.id)) return;
    const exit = (reason, extra) => {
      d.log.info?.(`${TAG} Defensive Advance moveToken exit: ${reason}`, extra ?? "");
    };
    const wp = (list) => (Array.isArray(list) ? list.length : "n/a");
    d.log.info?.(`${TAG} Defensive Advance moveToken seen`, {
      token: tokenDoc.id, method: movement?.method,
      passed: wp(movement?.passed?.waypoints), pending: wp(movement?.pending?.waypoints),
      destination: movement?.destination,
    });
    const actingUser = hookArgs.find((a) => a && typeof a === "object" && "isGM" in a);
    if (actingUser && actingUser.id !== d.game.user?.id) return exit("another user's move");
    if (!["dragging", "keyboard"].includes(movement?.method)) return exit(`unsupported movement method "${movement?.method}"`);
    const waypoints = movement.passed?.waypoints ?? [];
    if (!waypoints.length) return exit("no passed waypoints", { pending: movement.pending?.waypoints, destination: movement.destination });
    if (waypoints.some((w) => w?.action === "displace" || w?.action === "blink")) return exit("displace/blink movement");

    // #1278: a keyboard Stride fires one moveToken per arrow press and there
    // is no reliable "movement finished" signal, so it is never timed: the
    // pending Strike stays armed across steps (consumed only when a step ends
    // in reach, a check fails, or the Stride distance runs out). A drag is one
    // whole movement and is consumed at once.
    const keyboard = movement.method === "keyboard";
    const pending = keyboard ? peekPending(pendingDefensiveAdvance, tokenDoc.id) : consumePending(pendingDefensiveAdvance, tokenDoc.id);
    const spend = () => consumePending(pendingDefensiveAdvance, tokenDoc.id);
    // The hook fires before the document updates, so on the first step the doc is still at the Stride's start.
    if (keyboard) pending.start ??= { x: tokenDoc.x, y: tokenDoc.y, width: tokenDoc.width, height: tokenDoc.height };
    const combat = d.game.combats?.get(pending.combatId);
    if (!combat || combat.round !== pending.round || combat.combatant?.id !== pending.combatantId) {
      spend();
      return exit("combat, round or turn no longer matches", { armedRound: pending.round, round: combat?.round, turn: combat?.combatant?.id, expected: pending.combatantId });
    }
    const mover = combat.combatants.get(pending.combatantId);
    if (!mover || mover.isDefeated) {
      spend();
      return exit("mover missing or defeated");
    }

    const targeted = resolveTargetToken(d.game.user?.targets);
    if (!targeted.ok) {
      if (!keyboard) return d.notify(`${LANG}.TargetOne`);
      // Mid-Stride: keep the Strike armed (a target can still be set), warn once.
      if (!pending.warnedNoTarget) {
        pending.warnedNoTarget = true;
        d.notify(`${LANG}.TargetOne`);
      }
      return exit("keyboard step with no single target; Strike stays armed", { targets: targeted.reason });
    }
    const targetDoc = targeted.token.document ?? targeted.token;
    const target = combatantForToken(combat, targetDoc); // #3495
    const verdict = validateTarget({
      targetCombatant: target,
      moverCombatant: mover,
      hostile: !!target && d.areHostile(combat, mover, target),
    });
    if (!verdict.ok) {
      if (keyboard) spend();
      return d.notify(`${LANG}.TargetInvalid`);
    }

    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const endPosition = moveEndPosition(tokenDoc, movement);
    const nearest = rollTargetToken(endPosition, target, { gridSize, measure: d.chebyshevSquares }); // #4441: the nearest segment of a troop target
    const distance = d.chebyshevSquares(endPosition, nearest, gridSize);
    const strike = pickMeleeStrike(mover.actor?.system?.actions, distance, {
      reachOf: (a) => d.actionReachSquares(a, gridDistanceFt),
      isMelee: d.isMeleeStrikeAction,
    });
    if (!strike) {
      if (keyboard) {
        // Mid-Stride out of reach is normal; the Stride is over once its distance is spent.
        const end = moveEndPosition(tokenDoc, movement);
        const movedSquares = d.chebyshevSquares(end, pending.start, gridSize);
        const strideSquares = Math.floor(d.strideFeet(mover.actor) / gridDistanceFt);
        if (movedSquares <= strideSquares) {
          return exit("keyboard step out of reach; Stride continues", { distance, movedSquares, strideSquares });
        }
        spend();
      }
      return exit("no Strike in reach", {
        distance, gridDistanceFt,
        strikes: (mover.actor?.system?.actions ?? []).filter((a) => a?.type === "strike").map((a) => ({
          name: a.name, ready: a.ready, melee: d.isMeleeStrikeAction(a), reach: d.actionReachSquares(a, gridDistanceFt),
        })),
      });
    } // out of reach is normal after a short Stride; the Strike is optional

    // The tracker logs the Stride through an async GM socket call; let it land
    // first so the Strike is absorbed as the activity's third child.
    await waitForTrackerLog(mover, (log) => activityHasMoveChild(log, pending.featMessageId), { sleepFn: d.sleepFn });

    const log = trackerLogOf(mover);
    d.log.info?.(`${TAG} tracker log at Strike time`, summarizeTrackerLog(log));
    let variantIndex = 0;
    if (Array.isArray(log)) variantIndex = mapVariantIndex(log);
    else d.notify(`${LANG}.MapUnknown`);
    const variant = strike.variants[Math.min(variantIndex, strike.variants.length - 1)];

    if (keyboard) spend();
    d.log.info?.(`${TAG} Defensive Advance rolling Strike`, { strike: strike.label ?? strike.slug ?? strike.item?.name ?? strike.name, variantIndex, distance });
    const targetToken = rollTargetToken(endPosition, target, { squares: d.actionReachSquares(strike, gridDistanceFt), gridSize, measure: d.chebyshevSquares });
    const targetRef = { document: targetToken };
    await d.withDialogsSuppressed(d.game, async () => {
      const roll = await variant.roll({ target: targetRef, createMessage: true, skipDialog: true });
      const outcome = degreeToOutcome(roll?.degreeOfSuccess ?? roll?.options?.degreeOfSuccess);
      if (outcome) await rollStrikeDamage(strike, { target: targetRef, outcome, createMessage: true });
    });
  } catch (err) {
    d.log.error?.(`${TAG} Defensive Advance Strike failed:`, err?.message ?? err);
  }
}

/** Drop every pending Strike belonging to `combat` (turn over / combat gone). */
export function clearDefensiveAdvanceForCombat(combat) {
  return clearPendingWhere(pendingDefensiveAdvance, (e) => e.combatId === combat?.id);
}

/** updateCombat: any turn or round change ends an unspent Defensive Advance. */
export function onDefensiveAdviceCombatUpdate(combat, changes) {
  if (!changes || !("turn" in changes || "round" in changes)) return 0;
  return clearDefensiveAdvanceForCombat(combat);
}

/** Registers the four hooks. Wrapped so Foundry's extra hook arguments never become `deps`. */
export function registerDefensiveAdvanceHooks(hooks = globalThis.Hooks) {
  hooks.on("createChatMessage", (message) => onDefensiveAdviceCard(message));
  hooks.on("moveToken", (tokenDoc, movement, ...rest) => onDefensiveAdviceMove(tokenDoc, movement, {}, rest));
  hooks.on("updateCombat", (combat, changes) => onDefensiveAdviceCombatUpdate(combat, changes));
  hooks.on("deleteCombat", (combat) => clearDefensiveAdvanceForCombat(combat));
}
