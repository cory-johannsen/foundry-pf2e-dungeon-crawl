/**
 * #2863: physical dice for the rolls pf2e builds itself. `rollStatisticForActor(actor, statistic, args)` replaces
 * `statistic.roll(args)` for a save, a skill check or a perception check of a player-owned actor: the whole system roll is relayed to the
 * owning, online, opted-in player's client (so pf2e builds the check there and that player's dice configuration applies, a manual method
 * prompting their own dialog), the card is created on that client, and the GM's code gets back an object it can read like the roll.
 * Everything else (an AI actor, no opted-in online owner, a blind roll, a roll with no card, an argument that is not a UUID or plain data,
 * a timeout, a closed dialog, a GM override, a malformed reply, a socket error) runs ONE local `statistic.roll(args)` with the same
 * arguments. An argument is never dropped: a roll that cannot be described in plain data is made digitally.
 *
 * Imports only `roll-for-actor.mjs` (the relay, the pending list and the Override) and the import-free `module-roll-marker.mjs`, nothing from the combat files.
 */
import { isModuleRolling, withModuleRoll } from "./module-roll-marker.mjs"; // import-free (#2543): a card the module rolls carries the same marker when the owner's client creates it
import { relayToPlayer, defaultRelayDeps, SOCKET, consumeCancelled, showRelayBanner, answerPending, physicalRollUserFor, DEFAULT_TIMEOUT_SECONDS, MIN_TIMEOUT_SECONDS } from "./roll-for-actor.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const STATISTIC_REQUEST = "statisticRollRequest";
export const STATISTIC_RESPONSE = "statisticRollResponse";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The pf2e statistic a slug names: `"perception"`, `"skill:<slug>"` or `"save:<slug>"`; null when the actor has none. */
export function statisticFor(actor, slug) {
  if (typeof slug !== "string" || !actor) return null;
  if (slug === "perception") return actor.perception ?? null;
  const [kind, name] = slug.split(":");
  if (kind === "save") return actor.saves?.[name] ?? null;
  if (kind === "skill") return actor.skills?.[name] ?? actor.getStatistic?.(name) ?? null;
  return null;
}

class NotPlain extends Error {}
const uuidOf = (doc, what) => {
  const uuid = doc?.document?.uuid ?? doc?.uuid;
  if (typeof uuid !== "string" || !uuid) throw new NotPlain(`${what} has no uuid`);
  return uuid;
};

/** `args` as plain request data, or throws NotPlain naming the argument that cannot travel. */
export function serialiseStatisticArgs(args) {
  if (!isObj(args)) throw new NotPlain("arguments are not an object");
  const out = { extraRollOptions: [], modifiers: [], skipDialog: true };
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    switch (key) {
      case "dc":
        if (!isObj(value) || !Number.isFinite(value.value) || Object.keys(value).some((k) => k !== "value")) throw new NotPlain("dc is not {value:number}");
        out.dc = value.value;
        break;
      case "createMessage":
        if (value !== true) throw new NotPlain("no chat card is made");
        break;
      case "skipDialog":
        break; // the player's own dice configuration is the prompt; the system's check dialog is always skipped on the relayed roll
      case "rollMode":
        if (value !== "publicroll") throw new NotPlain("blind or secret roll");
        break;
      case "extraRollOptions":
        if (!Array.isArray(value) || value.some((o) => typeof o !== "string")) throw new NotPlain("extraRollOptions");
        out.extraRollOptions = [...value];
        break;
      case "traits":
        if (!Array.isArray(value) || value.some((t) => typeof t !== "string")) throw new NotPlain("traits");
        out.traits = [...value];
        break;
      case "modifiers":
        if (!Array.isArray(value) || value.some((m) => typeof m?.toObject !== "function")) throw new NotPlain("a modifier without toObject");
        out.modifiers = value.map((m) => m.toObject());
        break;
      case "origin":
        out.originUuid = uuidOf(value, "origin");
        break;
      case "item":
        out.itemUuid = uuidOf(value, "item");
        break;
      case "token":
        out.tokenUuid = uuidOf(value, "token");
        break;
      default:
        throw new NotPlain(`the ${key} argument`);
    }
  }
  return out;
}

const DEGREES = [0, 1, 2, 3];
/** The object a relayed roll hands back: the fields the callers read off a CheckRoll (`total`, `degreeOfSuccess`, `options.degreeOfSuccess`,
 * `dice`) plus `messageId` (the player's card) and `natural`. Null when the reply is not well formed. */
export function relayedRollFromReply(reply) {
  if (!isObj(reply) || !Number.isFinite(reply.total) || !DEGREES.includes(reply.degreeOfSuccess)) return null;
  const natural = Number.isInteger(reply.natural) && reply.natural >= 1 && reply.natural <= 20 ? reply.natural : null;
  const messageId = typeof reply.messageId === "string" && reply.messageId ? reply.messageId : null;
  return {
    total: reply.total,
    degreeOfSuccess: reply.degreeOfSuccess,
    natural,
    messageId,
    options: { degreeOfSuccess: reply.degreeOfSuccess, handRolled: true },
    dice: natural ? [{ faces: 20, total: natural, results: [{ result: natural, active: true }] }] : [], // `total` as a Die term has it (rollSkillTotal reads it)
    handRolled: true,
    relayed: true,
  };
}

/**
 * Rolls `statistic` for `actor` with `args` exactly as `statistic.roll(args)` would, on the owning player's client when that player rolls
 * by hand. Resolves to what `statistic.roll(args)` returns on the local path, or a relayed-roll object (`relayedRollFromReply`).
 */
export async function rollStatisticForActor(actor, statistic, args, deps = defaultRelayDeps()) {
  const local = () => statisticFor(actor, statistic)?.roll?.(args);
  let user = null;
  try {
    user = physicalRollUserFor(actor, deps);
  } catch {
    return local();
  }
  if (!user) return local();
  if (!statisticFor(actor, statistic)) return local();
  let plain;
  try {
    if (typeof actor.uuid !== "string" || !actor.uuid) throw new NotPlain("the actor has no uuid");
    plain = serialiseStatisticArgs(args);
  } catch (err) {
    if (!(err instanceof NotPlain)) throw err;
    console.info(`${MODULE_ID} | #2863: ${actor?.name}'s ${statistic} roll is made digitally (${err.message})`);
    return local();
  }
  return relayToPlayer(
    actor,
    {
      prepare: () => ({ actorUuid: actor.uuid, statistic, moduleRolled: isModuleRolling(), ...plain }),
      request: (id, u, prepared) => ({ type: STATISTIC_REQUEST, id, userId: u.id, ...prepared }),
      digital: () => local(),
      accept: (reply) => relayedRollFromReply(reply),
    },
    {},
    deps,
  );
}

/**
 * Extra milliseconds a caller's own timeout must allow when it waits on a roll for `actor`: 0 unless the roll would be relayed to a player,
 * else the relay's own wait (the table timeout setting) plus ten seconds for the digital fallback. A caller that gives up sooner would walk
 * away from a roll that is still pending and then get a second one.
 */
export function relayWaitMs(actor, deps = defaultRelayDeps()) {
  try {
    if (!physicalRollUserFor(actor, deps)) return 0;
    const seconds = Math.max(MIN_TIMEOUT_SECONDS, Number(deps.timeoutSeconds?.() ?? DEFAULT_TIMEOUT_SECONDS) || DEFAULT_TIMEOUT_SECONDS);
    return (seconds + 10) * 1000;
  } catch {
    return 0;
  }
}

const DEGREE_OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];
/**
 * The outcome ("criticalFailure" .. "criticalSuccess") of the check a call site just rolled through `rollStatisticForActor`. A relayed roll
 * is read by its own card id (`game.messages.get(messageId)`, never "the last message", which may be someone else's), falling back to the
 * degree the player's client reported; a local roll keeps the long-standing read of the newest chat message's context.
 */
export function outcomeOfRoll(roll, messages = globalThis.game?.messages) {
  if (roll?.relayed) {
    const card = roll.messageId ? messages?.get?.(roll.messageId) : null;
    return card?.flags?.pf2e?.context?.outcome ?? DEGREE_OUTCOMES[roll.degreeOfSuccess] ?? null;
  }
  return messages?.contents?.at(-1)?.flags?.pf2e?.context?.outcome ?? null;
}

/** GM side: a player's reply (`statisticRollResponse`) goes to the roll waiting for it. */
export function handleStatisticReply(msg) {
  if (!isObj(msg) || msg.type !== STATISTIC_RESPONSE) return;
  answerPending(msg.id, msg.userId, isObj(msg.result) ? msg.result : null);
}

/** The natural d20 of a pf2e check roll: the kept result of its first d20 term, or null. */
function naturalOf(roll) {
  const d20 = (roll?.dice ?? []).find((d) => d?.faces === 20);
  const kept = (d20?.results ?? []).find((r) => r?.active && !r?.discarded);
  return Number.isInteger(kept?.result) ? kept.result : null;
}

/** True when a Die term of the roll was fulfilled by the Manual method (the player typed the value). Live shape (probed 0.134.754):
 * a Manual-entry roll has `term.method === "manual"` on its Die terms (OperatorTerm null); a digital roll has `method` null; the field
 * survives `toJSON` / `Roll.fromData`. */
export function wasRolledByHand(roll) {
  return (roll?.terms ?? []).some((t) => t?.method === "manual" && Array.isArray(t?.results));
}

/** The #2863 "rolled by hand" mark on the card the player's client created: a flavor suffix and the module flag `handRolled`.
 * Never throws (a card that cannot be updated stays unmarked and the roll still counts). Returns true when the card was marked. */
export async function markCardHandRolled(messageId, messages = globalThis.game?.messages, label = defaultHandRolledLabel()) {
  try {
    const card = messageId ? messages?.get?.(messageId) : null;
    if (!card?.update) return false;
    const flavor = `${card.flavor ?? ""} <span class="pf2edc-hand-rolled">(${label})</span>`.trim();
    await card.update({ flavor, [`flags.${MODULE_ID}.handRolled`]: true });
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: marking the hand-rolled card failed:`, err?.message ?? err);
    return false;
  }
}

function defaultHandRolledLabel() {
  return globalThis.game?.i18n?.localize?.("PF2EDC.PhysicalDice.RolledByHand") ?? "rolled by hand";
}

/**
 * The player's client: runs a `statisticRollRequest` addressed to this user. It resolves the UUIDs, rebuilds the modifiers and rolls the
 * same statistic with `createMessage: true` (so the card is theirs, like a roll from their sheet), then replies once with the plain result,
 * or `result: null` when the roll was closed or failed. A request the GM cancelled in the meantime is not answered.
 */
export async function handleStatisticRequest(msg, deps = playerDeps()) {
  if (!isObj(msg) || msg.type !== STATISTIC_REQUEST || !deps.userId || msg.userId !== deps.userId()) return;
  let result = null;
  const hideBanner = showRelayBanner(msg, deps); // #4376
  try {
    const actor = await deps.fromUuid(msg.actorUuid);
    const stat = statisticFor(actor, msg.statistic);
    if (!stat) throw new Error(`no ${msg.statistic} statistic`);
    const args = { createMessage: true, skipDialog: true };
    if (Number.isFinite(msg.dc)) args.dc = { value: msg.dc };
    if (msg.extraRollOptions?.length) args.extraRollOptions = msg.extraRollOptions;
    if (msg.traits?.length) args.traits = msg.traits;
    if (msg.modifiers?.length) args.modifiers = msg.modifiers.map((m) => deps.buildModifier(m));
    if (msg.originUuid) args.origin = await deps.fromUuid(msg.originUuid);
    if (msg.itemUuid) args.item = await deps.fromUuid(msg.itemUuid);
    if (msg.tokenUuid) {
      const token = await deps.fromUuid(msg.tokenUuid);
      args.token = token?.object ?? token; // the system takes the canvas Token, the UUID names its document
    }
    const roll = msg.moduleRolled === true ? await withModuleRoll(() => stat.roll(args)) : await stat.roll(args); // #2543: the same marker a GM-side module roll gets
    if (roll && Number.isFinite(roll.total)) {
      const degree = roll.degreeOfSuccess ?? roll.options?.degreeOfSuccess;
      result = {
        total: roll.total,
        degreeOfSuccess: degree,
        natural: naturalOf(roll),
        messageId: deps.cardIdFor(roll, actor),
      };
      if (deps.markHandRolled && wasRolledByHand(roll)) await deps.markHandRolled(result.messageId); // only a value the player typed is "by hand"
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2863: rolling ${msg.statistic} by hand failed or was closed:`, err?.message ?? err);
  } finally {
    hideBanner();
  }
  if (consumeCancelled(msg.id)) return;
  deps.emit({ type: STATISTIC_RESPONSE, id: msg.id, userId: msg.userId, result });
}

/** Registered on every client from `module.mjs` at `ready`: the GM takes replies, a player runs requests addressed to them. */
export function registerStatisticRollSocket(deps = playerDeps()) {
  const gm = deps.isGm();
  deps.onMessage(async (msg) => {
    if (gm) return void handleStatisticReply(msg);
    await handleStatisticRequest(msg, deps);
  });
}

/** The one place this file touches `socket.on` (see the #2642 registration-timing guard): only called from the ready-time register function. */
function listenOnSocket(handler) {
  return game.socket.on(SOCKET, handler);
}

function playerDeps() {
  return {
    ...defaultRelayDeps(),
    onMessage: (handler) => listenOnSocket(handler),
    fromUuid: (uuid) => fromUuid(uuid),
    buildModifier: (obj) => new game.pf2e.Modifier(obj),
    markHandRolled: (messageId) => markCardHandRolled(messageId),
    /** The player's own card for this roll: their latest message whose first roll has the same total, or null. */
    cardIdFor: (roll, actor) => {
      const mine = (game.messages?.contents ?? []).filter((m) => m.author?.id === game.user?.id || m.user?.id === game.user?.id);
      const card = [...mine].reverse().find((m) => m.rolls?.[0]?.total === roll.total && (!m.speaker?.actor || m.speaker.actor === actor?.id));
      return card?.id ?? null;
    },
  };
}
