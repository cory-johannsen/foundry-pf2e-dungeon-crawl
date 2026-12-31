/**
 * #2863: physical dice for player-controlled actors. `rollForActor(actor, roll, options)` replaces
 * `await roll.evaluate()` at the module's roll sites. For an actor owned by an online, opted-in player it sends the
 * UNEVALUATED roll to that player's client (the player resolves it with their own dice configuration, so a manual
 * method prompts their own entry dialog) and returns the evaluated roll that comes back; for everything else
 * (an AI actor, an offline or opted-out owner, no player owner) it evaluates digitally and sends nothing. A timeout,
 * a closed dialog, a malformed reply or a socket error falls back to one digital evaluation; a late reply is ignored.
 *
 * Pure apart from `defaultDeps`: every Foundry global is behind `deps`, so the logic is testable without Foundry.
 * This file imports only the import-free `dialog-deadline.mjs` leaf, so any roll site may import it without a cycle.
 */
import { makeDeadline, showCountdownBanner } from "./dialog-deadline.mjs"; // #4376
const MODULE_ID = "pf2e-dungeon-crawl";
export const SOCKET = `module.${MODULE_ID}`;
export const PHYSICAL_DICE_SETTING = "physicalDice";
export const PHYSICAL_DICE_TIMEOUT_SETTING = "physicalDiceTimeoutSeconds";
export const DEFAULT_TIMEOUT_SECONDS = 60;
export const MIN_TIMEOUT_SECONDS = 10;
const OWNER = 3;
/** Request ids the GM cancelled (overridden or timed out) that this player client has not answered yet. */
const CANCELLED = new Set();

/** userId -> true when that player's client has told us it rolls its characters' dice by hand. */
const STATE = new Map();
/** id -> { id, userId, userName, actorName, settle } for every request still waiting for an answer. */
const PENDING = new Map();
let PENDING_LISTENER = null;
/** The combat tracker re-renders its "waiting for <player>'s dice" line through this (set from the UI file). */
export function setPendingListener(fn) {
  PENDING_LISTENER = typeof fn === "function" ? fn : null;
}
const pendingChanged = () => {
  try {
    PENDING_LISTENER?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: the pending-roll listener failed:`, err?.message ?? err);
  }
};

export function setPhysicalDiceState(userId, on) {
  if (!userId) return;
  if (on) STATE.set(userId, true);
  else STATE.delete(userId);
}
export const physicalDiceStateFor = (userId) => STATE.get(userId) === true;
/** Whether the GM cancelled request `id` before this player client answered it; true once, then forgotten. */
export const consumeCancelled = (id) => CANCELLED.delete(id);
/** GM side: hands a player's reply for request `id` to the waiting roll (`payload` null = closed); only from the user it went to. */
export function answerPending(id, userId, payload) {
  const entry = PENDING.get(id);
  if (!entry || (userId && userId !== entry.userId)) return false;
  entry.settle(isObj(payload) ? { kind: "reply", json: payload } : { kind: "closed" });
  return true;
}
export function resetPhysicalDiceForTests() {
  STATE.clear();
  PENDING.clear();
  PENDING_LISTENER = null;
  CANCELLED.clear();
}

/** The pending requests, for the combat tracker's "waiting for <player>'s dice" line. */
export function pendingPhysicalRolls() {
  return [...PENDING.values()].map(({ id, userId, userName, actorName }) => ({ id, userId, userName, actorName }));
}

/** The GM's "Override: roll digitally": resolves the pending roll digitally and cancels the prompt. */
export function overridePendingRoll(id) {
  const entry = PENDING.get(id);
  if (!entry) return false;
  entry.settle({ kind: "override" });
  return true;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** An evaluated roll's JSON as a reply must carry it: the class and formula it was sent with, evaluated, with a
 * finite total and every dice term holding results. Anything else is treated as no answer. */
export function validReplyJson(json, sent) {
  if (!isObj(json) || json.evaluated !== true || !Number.isFinite(json.total)) return false;
  if (typeof json.formula !== "string" || json.class !== sent?.class) return false;
  if (!Array.isArray(json.terms)) return false;
  return json.terms.every((t) => !isObj(t) || !("faces" in t) || (Array.isArray(t.results) && t.results.length > 0 && t.results.every((r) => Number.isInteger(r?.result) && r.result >= 1 && r.result <= t.faces)));
}

/** The player who should roll for `actor` by hand, or null: an owner who is not a GM and not the AI user, is online
 * and has told us their `physicalDice` setting is on. */
export function physicalRollUserFor(actor, deps = defaultDeps()) {
  const ownership = actor?.ownership;
  if (!isObj(ownership)) return null;
  const agentId = deps.agentUserId?.() ?? null;
  for (const user of deps.users() ?? []) {
    if (!user || user.isGM || !user.active || user.id === agentId) continue;
    if (ownership[user.id] !== OWNER) continue;
    if (!deps.stateFor(user.id)) continue;
    return user;
  }
  return null;
}

/** Evaluates `roll` for `actor`; resolves to the evaluated roll (the one given, or a rebuilt one carrying the
 * player's entered results with `options.handRolled`). Never rejects for a helper failure: it falls back to digital. */
export async function rollForActor(actor, roll, options = {}, deps = defaultDeps()) {
  return relayToPlayer(
    actor,
    {
      prepare: () => roll.toJSON(),
      prepareError: "serialising the roll failed, rolling digitally",
      request: (id, user, sent) => ({ type: "physicalDice-request", id, userId: user.id, roll: sent, flavor: options.flavor ?? null }),
      digital: () => deps.evaluateDigital(roll),
      digitalFailed: () => roll,
      accept: (json, sent) => {
        let rebuilt = null;
        try {
          if (validReplyJson(json, sent)) rebuilt = deps.rebuild(json);
        } catch (err) {
          console.error(`${MODULE_ID} | #2863: rebuilding the player's roll failed:`, err?.message ?? err);
        }
        if (!rebuilt) return null;
        rebuilt.options = { ...(rebuilt.options ?? {}), handRolled: true };
        if (options.flavor) rebuilt.options.flavor = options.flavor;
        return rebuilt;
      },
    },
    options,
    deps,
  );
}

/**
 * The relay shared by every roll the module hands to a player's client (#2863): `rollForActor` (an unevaluated roll) and
 * `rollStatisticForActor` (a whole `statistic.roll()`). `spec`: `prepare()` builds the plain data to send (a throw means digital),
 * `request(id, user, prepared)` is the socket message, `digital()` the one local fallback, `digitalFailed()` what to resolve with when
 * even that throws (omitted: the error rejects), `accept(payload, prepared)` the validated result of a reply or null for no answer.
 * An ineligible actor, a timeout, a closed dialog, an Override, a malformed reply and a socket error all end in exactly one `digital()`.
 */
export async function relayToPlayer(actor, spec, options = {}, deps = defaultDeps()) {
  let user = null;
  try {
    user = physicalRollUserFor(actor, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: reading who rolls for ${actor?.name} failed, rolling digitally:`, err?.message ?? err);
  }
  if (!user) return spec.digital();

  const seconds = Math.max(MIN_TIMEOUT_SECONDS, Number(options.timeoutSeconds ?? deps.timeoutSeconds?.() ?? DEFAULT_TIMEOUT_SECONDS) || DEFAULT_TIMEOUT_SECONDS);
  const id = deps.randomId();
  const deadline = makeDeadline(seconds * 1000, deps.now?.() ?? Date.now()); // #4376: sent with the request so the player's countdown matches this wait
  let sent;
  try {
    sent = spec.prepare();
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: ${spec.prepareError ?? "preparing the roll failed, rolling digitally"}:`, err?.message ?? err);
    return spec.digital();
  }

  return new Promise((resolve, reject) => {
    let done = false;
    let timer = null;
    const finish = async (result) => {
      if (done) return;
      done = true;
      PENDING.delete(id);
      pendingChanged();
      if (timer !== null) deps.clearTimeout(timer);
      resolve(result);
    };
    const digital = async (why) => {
      if (done) return;
      done = true;
      PENDING.delete(id);
      pendingChanged();
      if (timer !== null) deps.clearTimeout(timer);
      try {
        if (why === "noAnswer") deps.postChat(deps.noAnswerLine(user, actor));
        if (why === "override" || why === "noAnswer") deps.emit({ type: "physicalDice-cancel", id, userId: user.id });
      } catch (err) {
        console.error(`${MODULE_ID} | #2863: posting the fallback line failed:`, err?.message ?? err);
      }
      try {
        resolve(await spec.digital());
      } catch (err) {
        console.error(`${MODULE_ID} | #2863: the digital fallback roll failed:`, err?.message ?? err);
        if (spec.digitalFailed) resolve(spec.digitalFailed());
        else reject(err);
      }
    };
    const settle = (answer) => {
      if (done) return;
      if (answer?.kind === "override") return void digital("override");
      if (answer?.kind === "reply") {
        const accepted = spec.accept(answer.json, sent);
        if (!accepted) return void digital("noAnswer");
        return void finish(accepted);
      }
      return void digital("noAnswer");
    };
    PENDING.set(id, { id, userId: user.id, userName: user.name, actorName: actor?.name ?? "", settle });
    pendingChanged();
    try {
      timer = deps.setTimeout(() => settle({ kind: "timeout" }), seconds * 1000);
      deps.emit({ ...spec.request(id, user, sent), deadline });
    } catch (err) {
      console.error(`${MODULE_ID} | #2863: sending the roll to ${user.name} failed, rolling digitally:`, err?.message ?? err);
      digital("error");
    }
  });
}

/** GM side of the socket: replies and opt-in announcements. Ignores anything else and anything not for a pending id. */
export function handlePhysicalDiceMessage(msg) {
  if (!isObj(msg)) return;
  if (msg.type === "physicalDice-state") return void setPhysicalDiceState(msg.userId, msg.on === true);
  if (msg.type === "physicalDice-response") {
    const entry = PENDING.get(msg.id);
    // A reply only counts from the user the request went to (the socket carries no sender, so the id is the check).
    if (!entry || (msg.userId && msg.userId !== entry.userId)) return;
    entry.settle(isObj(msg.roll) ? { kind: "reply", json: msg.roll } : { kind: "closed" });
  }
}

/** The player's client: runs a `physicalDice-request` addressed to this user. The roll is rebuilt from the GM's unevaluated JSON and
 * evaluated here, so this user's own dice configuration applies (a manual method prompts their entry dialog). Replies once with the
 * evaluated JSON, or `roll: null` when it could not be evaluated (closed dialog, error), which the GM treats as no answer. A
 * `physicalDice-cancel` for the id (the GM overrode or the wait ended) suppresses the reply. */
export async function handlePlayerRequest(msg, deps = defaultDeps()) {
  if (!isObj(msg) || !deps.userId || msg.userId !== deps.userId()) return;
  if (msg.type === "physicalDice-cancel") return void CANCELLED.add(msg.id);
  if (msg.type !== "physicalDice-request") return;
  let json = null;
  const hideBanner = showRelayBanner(msg, deps);
  try {
    const roll = deps.rebuild(msg.roll);
    await roll.evaluate();
    json = roll.toJSON();
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: rolling by hand failed or was closed:`, err?.message ?? err);
  } finally {
    hideBanner();
  }
  if (CANCELLED.delete(msg.id)) return;
  deps.emit({ type: "physicalDice-response", id: msg.id, userId: msg.userId, roll: json });
}

/** #4376: the player's countdown banner for a request that carries a deadline (Foundry's own entry dialog has no markup of ours to put it in).
 * Returns the remover; no deadline, no `showBanner` dep, or a throw all give a no-op: the roll itself never depends on the banner. */
export function showRelayBanner(msg, deps) {
  try {
    if (!Number.isFinite(msg?.deadline) || typeof deps?.showBanner !== "function") return () => {};
    const hide = deps.showBanner({ deadline: msg.deadline });
    return typeof hide === "function" ? hide : () => {};
  } catch (err) {
    console.error(`${MODULE_ID} | #4376: showing the countdown failed:`, err?.message ?? err);
    return () => {};
  }
}

/** Tells the GM this player's `physicalDice` setting (at connect, on change, and when the GM asks). */
export function announcePhysicalDiceState(deps = defaultDeps()) {
  try {
    deps.emit({ type: "physicalDice-state", userId: deps.userId(), on: deps.settingOn() === true });
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: announcing the dice setting failed:`, err?.message ?? err);
  }
}

/** Registered on every client. The GM's listener takes replies and opt-in announcements and asks the players for theirs; a player's
 * listener runs requests addressed to it and answers the GM's state request. */
export function registerPhysicalDiceSocket(deps = defaultDeps()) {
  const gm = deps.isGm();
  deps.onMessage(async (msg) => {
    if (gm) return void handlePhysicalDiceMessage(msg);
    if (msg?.type === "physicalDice-state-request") return void announcePhysicalDiceState(deps);
    await handlePlayerRequest(msg, deps);
  });
  if (gm) deps.emit?.({ type: "physicalDice-state-request" });
  else if (deps.userId && deps.settingOn) announcePhysicalDiceState(deps);
}

/** The one place this file touches `socket.on`: kept in its own function so the #2642 registration-timing guard
 * tracks it by name (it is only ever called from the ready-time `registerPhysicalDiceSocket`). */
function listenOnSocket(handler) {
  return game.socket.on(SOCKET, handler);
}

export { defaultDeps as defaultRelayDeps };
function defaultDeps() {
  return {
    users: () => Array.from(game.users ?? []),
    stateFor: (userId) => physicalDiceStateFor(userId),
    agentUserId: () => game.settings.get(MODULE_ID, "agentUserId") || null,
    emit: (msg) => game.socket.emit(SOCKET, msg),
    onMessage: (handler) => listenOnSocket(handler),
    isGm: () => !!game.user?.isGM,
    userId: () => game.user?.id ?? null,
    settingOn: () => game.settings.get(MODULE_ID, PHYSICAL_DICE_SETTING) === true,
    timeoutSeconds: () => game.settings.get(MODULE_ID, PHYSICAL_DICE_TIMEOUT_SETTING),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (t) => globalThis.clearTimeout(t),
    randomId: () => foundry.utils.randomID(),
    evaluateDigital: async (roll) => roll.evaluate(),
    rebuild: (json) => Roll.fromData(json),
    showBanner: ({ deadline }) => showCountdownBanner({ deadline, label: game.i18n.localize("PF2EDC.Countdown.Label"), zeroLabel: game.i18n.localize("PF2EDC.Countdown.ZeroPhysicalDice") }),
    postChat: (content) => ChatMessage.create({ content }),
    noAnswerLine: (user, actor) => game.i18n.format("PF2EDC.PhysicalDice.NoAnswer", { user: user.name, actor: actor?.name ?? "" }),
  };
}
