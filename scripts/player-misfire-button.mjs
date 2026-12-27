/**
 * #2734: a "Firearm misfired" button on a player Gunslinger's firearm Strike card. Nothing watches a player's own Strike rolls (the
 * system does not automate misfire), so applyMisfire (combat-leaves.mjs), which jams the firearm and then offers Instant Backup (#2290)
 * itself, never ran for a player. The player's feats define when a shot misfires, so the click declares it: it calls the injected
 * `applyMisfire(combat, combatant, weapon)` and NOTHING else. The reaction is offered by applyMisfire, so calling offerInstantBackup here
 * as well would offer it twice. The reactor is a player, so resolveReactions sends the #1386 Use/Decline card to its owner.
 *
 * The click must run on the ACTIVE GM client: applyMisfire writes the combat's reactionUsed flag and the player prompt registry lives on
 * the GM's client (a player owns neither the Combat nor the registry). A player's click therefore sends the closed message
 * `{ type: "player-misfire", messageId }` on the module socket; the GM validates (sender owns the actor, or is a GM) and runs the same
 * `onMisfireClick`. A GM click runs it directly. The one-shot flag on the message is written on the GM client only.
 *
 * Live shapes (pf2e 8.7.2, ChatMessagePF2e attack roll): `flags.pf2e.context` { type: "attack-roll", actor (id), token (id), options (Array),
 * outcome }, `flags.pf2e.origin` { actor, uuid (the weapon: "...Actor.<id>.Item.<id>", a Scene.Token path for an unlinked token), type: "weapon" }.
 * The combatant is found by the context's token id, the weapon by the origin uuid's trailing item id on the combatant's own actor (so an
 * unlinked token's synthetic actor is the one read). UNVERIFIED-LIVE until a read-only capture of a real card (probe in the PR).
 *
 * Leaf (#2388): imports the firearm helpers, the reaction registry lookup and the Instant Backup id, never dungeon-combat.mjs or the combat
 * leaves; applyMisfire, the combat lookup, the reaction-spent read and the socket arrive through `deps`. Every entry point swallows its errors.
 */
import { handsHeldOf, isJammed, misfireOutcome } from "./firearm-state.mjs";
import { reactionItemsFor } from "./npc-reactions.mjs";
import { INSTANT_BACKUP_ID } from "./instant-backup.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const MISFIRE_BUTTON_ATTR = "data-pf2edc-misfire";
export const MISFIRE_FLAG = "misfireDeclared";
export const RELAY_TYPE = "player-misfire";
export const SOCKET = `module.${MODULE_ID}`;
const KEY = "PF2EDC.Misfire";
const TAG = `${MODULE_ID} | #2734:`;

/** Messages whose click is running now (a double click before the flag lands). */
const inFlight = new Set();

const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
function text(key, fallback) {
  try {
    const loc = globalThis.game?.i18n?.localize?.(`${KEY}.${key}`);
    if (typeof loc === "string" && loc !== `${KEY}.${key}`) return loc;
  } catch { /* the English words */ }
  return fallback;
}
const listOf = (c) => (Array.isArray(c) ? c : Array.from(c?.contents ?? c ?? []));

/** `{ combat, combatant, weapon }` for a firearm Strike card of a character holding Instant Backup, else null. Ignores who is viewing. */
function strikeContext(message, deps) {
  try {
    const ctx = message?.flags?.pf2e?.context;
    if (ctx?.type !== "attack-roll") return null;
    const combat = deps.getCombat?.();
    if (!combat) return null;
    const tokenId = ctx.token ?? message.speaker?.token;
    if (!tokenId) return null;
    const combatant = listOf(combat.combatants).find((c) => (c?.tokenId ?? c?.token?.id) === tokenId);
    const actor = combatant?.actor;
    if (actor?.type !== "character") return null;
    if (!reactionItemsFor(actor).some(({ def }) => def.id === INSTANT_BACKUP_ID)) return null;
    const itemId = String(message.flags?.pf2e?.origin?.uuid ?? "").split(".").pop();
    const weapon = actor.items?.get?.(itemId) ?? listOf(actor.items).find((i) => i?.id === itemId);
    if (!weapon || weapon.type !== "weapon" || weapon.system?.group !== "firearm" || handsHeldOf(weapon) <= 0) return null;
    return { combat, combatant, weapon };
  } catch (err) {
    console.warn(`${TAG} reading the Strike card failed:`, err?.message ?? err);
    return null;
  }
}

/** Whether `message` gets the button on this client: a module combat, a firearm Strike of a feat-holding character, and a viewer who may use it. */
export function shouldOfferMisfireButton(message, deps = {}) {
  try {
    const found = strikeContext(message, deps);
    return !!found && deps.canUse?.(found.combatant.actor) === true;
  } catch {
    return false;
  }
}

/**
 * The click, on the active GM client. `{ done: true, text }` once the misfire was declared, else `{ done: false, reason }` with `not-offered`,
 * `used`, `unpinned`, `jammed`, `reaction-spent` or `error`. Sets the one-shot flag, then calls `deps.applyMisfire` once.
 */
export async function onMisfireClick(message, deps = {}) {
  const key = message?.id ?? message;
  try {
    const found = strikeContext(message, deps);
    if (!found) return { done: false, reason: "not-offered" };
    if (flagOf(message, MISFIRE_FLAG) === true || inFlight.has(key)) return { done: false, reason: "used" };
    if (!misfireOutcome()) return { done: false, reason: "unpinned" };
    const { combat, combatant, weapon } = found;
    if (isJammed(weapon)) return { done: false, reason: "jammed" };
    if (deps.getReactionUsed?.(combat, combatant.id, combat.round)) return { done: false, reason: "reaction-spent" };
    inFlight.add(key);
    try {
      await message.setFlag(MODULE_ID, MISFIRE_FLAG, true);
      const result = await deps.applyMisfire(combat, combatant, weapon);
      const line = `${combatant.name}: ${result?.text ?? "the firearm misfires"}`;
      try { await deps.say?.(line, { combatant, weapon }); } catch (err) { console.warn(`${TAG} announcing the misfire failed:`, err?.message ?? err); }
      return { done: true, text: line };
    } finally {
      inFlight.delete(key);
    }
  } catch (err) {
    console.error(`${TAG} the misfire click failed:`, err?.message ?? err);
    return { done: false, reason: "error" };
  }
}

/** Player side: tells the active GM client to run the click for `message`. True when sent. */
export function sendMisfireRequest(message, deps = {}) {
  try {
    if (!message?.id || typeof deps.relay !== "function") return false;
    deps.relay({ type: RELAY_TYPE, messageId: message.id });
    return true;
  } catch (err) {
    console.error(`${TAG} sending the misfire request failed:`, err?.message ?? err);
    return false;
  }
}

/** GM side: validates a relayed request (closed shape, active GM, the sender owns the actor) and runs the click. `{ ran }`; never throws. */
export async function handleMisfireRelay(msg, senderId, deps = {}) {
  try {
    if (!deps.isGm?.()) return { ran: false };
    const keys = msg && typeof msg === "object" ? Object.keys(msg) : [];
    if (msg?.type !== RELAY_TYPE || keys.length !== 2 || typeof msg.messageId !== "string" || !msg.messageId) return { ran: false };
    const message = deps.getMessage?.(msg.messageId);
    const found = message ? strikeContext(message, deps) : null;
    if (!found) return { ran: false };
    const sender = deps.getUser?.(senderId) ?? senderId;
    if (!deps.ownsActor?.(found.combatant.actor, sender)) return { ran: false };
    const out = await onMisfireClick(message, deps);
    return { ran: out.done === true, reason: out.reason };
  } catch (err) {
    console.error(`${TAG} the misfire relay failed:`, err?.message ?? err);
    return { ran: false };
  }
}

/** `renderChatMessageHTML`: adds the button to an offered card (disabled once used). Never throws. */
export function bindMisfireButton(message, html, deps = {}) {
  try {
    if (!shouldOfferMisfireButton(message, deps)) return;
    const root = html?.[0] ?? html;
    const container = root?.querySelector?.(".message-content") ?? root;
    const button = root?.ownerDocument?.createElement?.("button") ?? globalThis.document?.createElement?.("button");
    if (!container || !button) return;
    button.setAttribute("type", "button");
    button.setAttribute(MISFIRE_BUTTON_ATTR, "");
    button.textContent = text("Button", "Firearm misfired");
    if (flagOf(message, MISFIRE_FLAG) === true) button.disabled = true;
    button.addEventListener("click", async (ev) => {
      ev.preventDefault?.();
      if (button.disabled) return;
      button.disabled = true;
      if (deps.isGm?.()) await onMisfireClick(message, deps);
      else sendMisfireRequest(message, deps);
    });
    container.append(button);
  } catch (err) {
    console.error(`${TAG} binding the misfire button failed:`, err?.message ?? err);
  }
}

/** Registers the chat hook (module.mjs, once at load; every `deps` read is lazy). */
export function installPlayerMisfireButton(hooks, deps = {}) {
  hooks.on("renderChatMessageHTML", (message, html) => bindMisfireButton(message, html, deps));
}

/** The GM-side socket receiver (module.mjs registers it at ready, never at load). */
export function registerMisfireSocket(socket, deps = {}) {
  if (!socket?.on) {
    console.error(`${TAG} game.socket is missing at ready; a player's misfire click will not reach the GM`);
    return;
  }
  socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type === RELAY_TYPE) void handleMisfireRelay(msg, senderId, deps);
  });
}
