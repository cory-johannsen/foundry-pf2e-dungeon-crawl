/**
 * #3229: a player's Rest for the Night reaches the active GM, who runs the wasting-curse rest handler (`onRest`, curse-hooks.mjs) for it.
 * `pf2e.restForTheNight` is a `Hooks.callAll` (pf2e 8.7.2), so it fires only on the client that ran the rest; the GM-only handler in
 * curse-hooks.mjs never sees a player's own rest. The player's client sends a closed message `{ type: "curse-rest", actorId }` on the module
 * socket; the GM validates (owner, character, wasting curse, not handled within RECENT_MS), waits a settle delay so the rest's own `deleteItem`
 * for Drained reaches the GM client before `onRest` reads the actor, then runs `onRest`. No HP or condition data crosses the relay.
 *
 * `game.socket` does not exist at module load (#1568, #2642): module.mjs registers `registerCurseRestSocket` from a `Hooks.once("ready")`
 * handler through `safeRegister`, never at top level. Never imports dungeon-combat.mjs (#2388).
 */
import { MODULE_ID } from "./curse-common.mjs";
import { wastingCursesOn } from "./wasting-curse.mjs";
import { onRest, handledRecently, markHandled } from "./curse-hooks.mjs";

const TAG = `${MODULE_ID} | #3229:`;
/** The module socket channel (module.<id>) and the message type a player's client sends the active GM client. */
export const SOCKET = `module.${MODULE_ID}`;
export const RELAY_TYPE = "curse-rest";
/** Real milliseconds the GM waits before `onRest`, so the rest's `deleteItem` for Drained has reached the GM client. Measured live on 2026-12-21 (#3229): across five cursed rests (one heavy, 40 extra effects) the relayed message arrived 26-53 ms AFTER the Drained delete, so 1500 ms is over 25x the worst gap and is kept; floor 500, ceiling 5000. */
export const SETTLE_MS = 1500;

const defaultDeps = () => {
  const game = globalThis.game;
  return {
    game,
    log: console,
    emit: (msg) => game.socket.emit(SOCKET, msg),
    settle: () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS)),
    isActiveGm: () => game?.users?.activeGM?.isSelf === true,
    ownsActor: (actor, user) => !!actor?.testUserPermission?.(user, "OWNER"),
    onRest,
    handledRecently,
    markHandled,
    now: () => Date.now(),
  };
};

/** Player side: tells the active GM that `actor` rested. True when a message was emitted; false (nothing sent) for a GM, a non-character, no wasting curse or no socket. Never throws. */
export function sendCurseRest(actor, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!actor || actor.type !== "character" || d.game?.user?.isGM || !d.game?.socket) return false;
    if (!wastingCursesOn(actor).length) return false;
    d.emit({ type: RELAY_TYPE, actorId: actor.id });
    return true;
  } catch (err) {
    d.log?.error?.(`${TAG} sending the curse rest failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Pure: is this message acceptable? `ctx`: { actor, sender (a User), handledRecently(actor) -> boolean }. `{ ok }` or `{ ok: false, reason }`.
 */
export function validateCurseRest(msg, { actor, sender, handledRecently: recent, ownsActor } = {}) {
  const keys = msg && typeof msg === "object" ? Object.keys(msg) : [];
  if (msg?.type !== RELAY_TYPE || keys.length !== 2 || !keys.includes("type") || !keys.includes("actorId")) return { ok: false, reason: "not a closed curse-rest message" };
  if (typeof msg.actorId !== "string" || !msg.actorId) return { ok: false, reason: "actorId is not a string" };
  if (!sender) return { ok: false, reason: "unknown sender" };
  if (!actor) return { ok: false, reason: "unknown actor" };
  if (actor.type !== "character") return { ok: false, reason: "not a character" };
  const owns = ownsActor ?? ((a, u) => !!a?.testUserPermission?.(u, "OWNER"));
  if (!owns(actor, sender)) return { ok: false, reason: "sender does not own the actor" };
  if (!wastingCursesOn(actor).length) return { ok: false, reason: "no wasting curse" };
  if (typeof recent === "function" && recent(actor)) return { ok: false, reason: "already handled" };
  return { ok: true };
}

/**
 * GM side: validates, waits the settle delay, re-reads the actor, runs `onRest` once. `{ ran }`; never throws.
 * The actor is marked handled before the wait so a duplicate arriving during it is skipped.
 */
export async function handleCurseRest(msg, senderId, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!senderId || !d.isActiveGm()) return { ran: false };
    const sender = d.game?.users?.get?.(senderId);
    const actor = typeof msg?.actorId === "string" ? d.game?.actors?.get?.(msg.actorId) : null;
    const verdict = validateCurseRest(msg, { actor, sender, ownsActor: d.ownsActor, handledRecently: (a) => d.handledRecently(a, d) });
    if (!verdict.ok) return { ran: false };
    d.markHandled(actor, d);
    await d.settle();
    const fresh = d.game?.actors?.get?.(msg.actorId);
    if (!fresh) return { ran: false };
    await d.onRest(fresh, d);
    return { ran: true };
  } catch (err) {
    d.log?.error?.(`${TAG} the curse rest relay failed:`, err?.message ?? err);
    return { ran: false };
  }
}

/** The GM-side socket receiver. Registered once, at ready, by module.mjs through `safeRegister`. `deps` are the live handlers (whisper, rollSave, isActiveGm); `deps.handle` replaces the handler (tests). */
export function registerCurseRestSocket(socket = globalThis.game?.socket, deps = {}) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket is missing at ready; a player's curse rest will not reach the GM`);
    return;
  }
  const handle = deps.handle ?? handleCurseRest;
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) handle(msg, senderId, deps);
  });
}

/** The player-side `pf2e.restForTheNight` listener (one). module.mjs registers it through `safeRegister`; it sends only for a cursed character. */
export function registerCurseRestHook(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("pf2e.restForTheNight", (actor) => {
    sendCurseRest(actor, deps);
  });
}
