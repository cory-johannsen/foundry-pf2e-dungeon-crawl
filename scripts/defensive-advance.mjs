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
import {
  isModuleCombat, isMeleeStrikeAction, chebyshevSquares, actionReachSquares,
} from "./dungeon-combat.mjs";
import { areHostile } from "./force-hostility.mjs";
import {
  TRACKER_NAMESPACE, isDefensiveAdvanceMessage, createPendingStore, armPending,
  peekPending, consumePending, resolveTargetToken, validateTarget, pickMeleeStrike,
  mapVariantIndex, clearPendingWhere, logHasMessage, activityHasMoveChild, degreeToOutcome,
} from "./defensive-advance-logic.mjs";
import { rollStrikeDamage } from "./strike-damage.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const LANG = "PF2EDC.Dungeon.Combat.DefensiveAdvance";
const TAG = `${MODULE_ID} | #1278:`;

/** Client-local pending Strikes, keyed by token id (see armPending). */
export const pendingDefensiveAdvance = createPendingStore();

/** Idle time after the last keyboard step before the Stride counts as finished (#1278). */
export const KEYBOARD_SETTLE_MS = 600;
/** Latest keyboard moveToken sequence number per token, so only the final step acts. */
const keyboardSteps = new Map();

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

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function defaultDeps() {
  return {
    game: globalThis.game,
    log: console,
    notify: (key) => globalThis.ui?.notifications?.warn(globalThis.game.i18n.localize(key)),
    raiseAShield: (args) => globalThis.game.pf2e.actions.raiseAShield(args),
    sleepFn: defaultSleep,
    isModuleCombat,
    isMeleeStrikeAction,
    chebyshevSquares,
    actionReachSquares,
    areHostile,
    withDialogsSuppressed: (g, fn) => withDialogsSuppressed(g, fn),
  };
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
    const mover = combat.combatants.find((c) => c.tokenId === message.speaker?.token);
    if (!mover || mover.isDefeated) return;
    if (mover.getFlag(MODULE_ID, "agentControlled")) return;
    if (combat.combatant?.id !== mover.id) return;

    // Arm first so a fast drag during the tracker wait still finds it armed.
    armPending(pendingDefensiveAdvance, {
      tokenId: mover.tokenId, combatId: combat.id, combatantId: mover.id,
      round: combat.round, featMessageId: message.id,
    });

    await waitForTrackerLog(mover, (log) => logHasMessage(log, message.id), { sleepFn: d.sleepFn });

    const shield = mover.actor?.heldShield;
    if (!shield) return d.notify(`${LANG}.NoShield`);
    // raiseAShield is a toggle: with the effect present it LOWERS the shield.
    if (shield.isRaised) return d.notify(`${LANG}.ShieldAlreadyRaised`);
    await d.raiseAShield({ actors: [mover.actor] });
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

    // #1278: a keyboard Stride fires one moveToken per arrow press; only the
    // last step (no further step within the settle window) ends the movement.
    if (movement.method === "keyboard") {
      const seq = (keyboardSteps.get(tokenDoc.id) ?? 0) + 1;
      keyboardSteps.set(tokenDoc.id, seq);
      await d.sleepFn(KEYBOARD_SETTLE_MS);
      if (keyboardSteps.get(tokenDoc.id) !== seq) return exit("keyboard step superseded by a later step", { seq });
      keyboardSteps.delete(tokenDoc.id);
      if (!peekPending(pendingDefensiveAdvance, tokenDoc.id)) return exit("pending Strike gone after the keyboard settle");
    }

    const pending = consumePending(pendingDefensiveAdvance, tokenDoc.id);
    const combat = d.game.combats?.get(pending.combatId);
    if (!combat || combat.round !== pending.round || combat.combatant?.id !== pending.combatantId) {
      return exit("combat, round or turn no longer matches", { armedRound: pending.round, round: combat?.round, turn: combat?.combatant?.id, expected: pending.combatantId });
    }
    const mover = combat.combatants.get(pending.combatantId);
    if (!mover || mover.isDefeated) return exit("mover missing or defeated");

    const targeted = resolveTargetToken(d.game.user?.targets);
    if (!targeted.ok) return d.notify(`${LANG}.TargetOne`);
    const targetDoc = targeted.token.document ?? targeted.token;
    const target = combat.combatants.find((c) => c.tokenId === targetDoc.id);
    const verdict = validateTarget({
      targetCombatant: target,
      moverCombatant: mover,
      hostile: !!target && d.areHostile(combat, mover, target),
    });
    if (!verdict.ok) return d.notify(`${LANG}.TargetInvalid`);

    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const distance = d.chebyshevSquares(moveEndPosition(tokenDoc, movement), target.token, gridSize);
    const strike = pickMeleeStrike(mover.actor?.system?.actions, distance, {
      reachOf: (a) => d.actionReachSquares(a, gridDistanceFt),
      isMelee: d.isMeleeStrikeAction,
    });
    if (!strike) {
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
    let variantIndex = 0;
    if (Array.isArray(log)) variantIndex = mapVariantIndex(log);
    else d.notify(`${LANG}.MapUnknown`);
    const variant = strike.variants[Math.min(variantIndex, strike.variants.length - 1)];

    d.log.info?.(`${TAG} Defensive Advance rolling Strike`, { strike: strike.name, variantIndex, distance });
    const targetRef = { document: target.token };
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
