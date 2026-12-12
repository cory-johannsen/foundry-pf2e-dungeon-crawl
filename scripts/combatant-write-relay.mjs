/**
 * #1254: the PF2E Automated Action Tracker writes two bookkeeping flags on the
 * acting combatant from the PLAYER's client; Foundry rejects a non-GM
 * Combatant update, so the player got an error toast. These pure helpers
 * decide which player-client updates to relay through the GM and validate the
 * GM-side apply. Closed list on purpose: nothing else is ever relayed.
 */
export const RELAY_NAMESPACE = "pf2e-auto-action-tracker";
export const RELAY_FLAG_KEYS = ["pendingDamageQueue", "pendingAttackQueue"];
export const MAX_QUEUE = 50;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function isValidQueueValue(v) {
  if (!Array.isArray(v) || v.length > MAX_QUEUE) return false;
  // Index loop, not every(): every() skips sparse-array holes.
  for (let i = 0; i < v.length; i++) if (typeof v[i] !== "string") return false;
  return true;
}

export function classifyCombatantUpdate(changes, userIsGM) {
  const NO = { relay: false };
  if (userIsGM || !isObj(changes)) return NO;
  let expanded;
  try {
    expanded = expand(changes);
  } catch {
    return NO;
  }
  const keys = Object.keys(expanded).filter((k) => k !== "_id");
  if (keys.length !== 1 || keys[0] !== "flags" || !isObj(expanded.flags)) return NO;
  const namespaces = Object.keys(expanded.flags);
  if (namespaces.length !== 1 || namespaces[0] !== RELAY_NAMESPACE) return NO;
  const ns = expanded.flags[RELAY_NAMESPACE];
  if (!isObj(ns)) return NO;
  const flagKeys = Object.keys(ns);
  if (flagKeys.length !== 1 || !RELAY_FLAG_KEYS.includes(flagKeys[0])) return NO;
  const value = ns[flagKeys[0]];
  if (!isValidQueueValue(value)) return NO;
  return { relay: true, flagKey: flagKeys[0], value };
}

// Dotted-key expansion with deep merge (own implementation so mixed
// expanded/dotted shapes are all seen, and so tests need no foundry.utils).
// Throws on prototype-pollution path segments; the caller treats that as "do not relay".
const BAD_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
function merge(target, key, value) {
  if (isObj(value) && isObj(target[key])) {
    for (const [k, v] of Object.entries(value)) merge(target[key], k, v);
  } else {
    target[key] = value;
  }
}
function expand(obj) {
  const out = {};
  for (const [path, value] of Object.entries(obj)) {
    const parts = path.split(".");
    if (parts.some((p) => BAD_SEGMENTS.has(p))) throw new Error("unsafe key");
    let cur = out;
    for (const p of parts.slice(0, -1)) {
      if (!isObj(cur[p])) cur[p] = {};
      cur = cur[p];
    }
    merge(cur, parts.at(-1), isObj(value) ? structuredCloneSafe(value) : value);
  }
  return out;
}
function structuredCloneSafe(v) {
  const o = {};
  for (const [k, x] of Object.entries(v)) {
    if (BAD_SEGMENTS.has(k)) throw new Error("unsafe key");
    o[k] = isObj(x) ? structuredCloneSafe(x) : x;
  }
  return o;
}

export function validateRelayMessage(msg, { combat, senderUser }) {
  if (!RELAY_FLAG_KEYS.includes(msg?.flagKey)) return { ok: false, reason: "flag not relayable" };
  if (!isValidQueueValue(msg.value)) return { ok: false, reason: "bad value" };
  if (!combat) return { ok: false, reason: "unknown combat" };
  const combatant = combat.combatants?.get?.(msg.combatantId);
  if (!combatant) return { ok: false, reason: "unknown combatant" };
  if (!senderUser) return { ok: false, reason: "unknown sender" };
  if (!combatant.actor?.testUserPermission?.(senderUser, "OWNER")) return { ok: false, reason: "sender does not own the actor" };
  return { ok: true, combatant, flagKey: msg.flagKey, value: msg.value };
}

/**
 * #1327: a player rolling their own initiative writes `initiative` on their
 * Combatant, which Foundry rejects for non-GMs ("lacks permission to update
 * Combatant"). A finite `initiative` change is relayed.
 *
 * #2314: the pf2e system's own roll path (EncounterPF2e#setMultipleInitiatives, read from the live 14.371 world)
 * does not write a bare initiative. It writes
 *   { _id, initiative: value, flags: { pf2e: { initiativeStatistic: statistic ?? null, overridePriority: { [value]: overridePriority } } } }
 * and `overridePriority` is undefined for an ordinary roll (the key is present, the value undefined). That change was
 * not on the closed list, so the server rejected it. It is relayed now, but only in exactly that shape: the
 * `flags` object holds the `pf2e` namespace only, whose keys are `initiativeStatistic` (a short slug or null) and
 * `overridePriority` (one entry, keyed by the rolled value, holding a finite number or nothing). Anything else
 * (another namespace, another pf2e key such as `roundOfLastTurn`, an odd value) is not relayed. The relay carries
 * primitives (`pf2e: { statistic, priority }`), never the object, and the GM side rebuilds pf2e's own shape.
 */
export const MAX_INITIATIVE = 200;
export const MAX_PRIORITY = 100;
const STATISTIC_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const PF2E_FLAG_KEYS = ["initiativeStatistic", "overridePriority"];

export function isValidInitiative(v) {
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_INITIATIVE;
}

const isValidStatistic = (v) => v === null || (typeof v === "string" && STATISTIC_PATTERN.test(v));
const isValidPriority = (v) => v === null || (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_PRIORITY);

/** #2314: the pf2e flags of an initiative change as primitives `{ statistic?, priority? }`, or null when they are not
 * exactly the pf2e roll shape. `priority` is null for "no override" (undefined or null in the write). */
function readPf2eInitiativeFlags(flags, value) {
  if (!isObj(flags) || Object.keys(flags).length !== 1 || !isObj(flags.pf2e)) return null;
  const keys = Object.keys(flags.pf2e);
  if (!keys.length || keys.some((k) => !PF2E_FLAG_KEYS.includes(k))) return null;
  const out = {};
  if ("initiativeStatistic" in flags.pf2e) {
    if (!isValidStatistic(flags.pf2e.initiativeStatistic)) return null;
    out.statistic = flags.pf2e.initiativeStatistic;
  }
  if ("overridePriority" in flags.pf2e) {
    const op = flags.pf2e.overridePriority;
    if (!isObj(op)) return null;
    const opKeys = Object.keys(op);
    if (opKeys.length > 1 || opKeys.some((k) => k !== String(value))) return null; // keyed by the rolled value
    const p = op[String(value)];
    const priority = p === undefined ? null : p;
    if (!isValidPriority(priority)) return null;
    out.priority = priority;
  }
  return out;
}

/** #2314: pf2e's own flags shape rebuilt from validated primitives (the player's local source and the GM's update
 * both use it). `overridePriority` is `{ [value]: undefined }` for no override, exactly as the system writes it. */
export function pf2eInitiativeFlags(value, pf2e) {
  const out = {};
  if ("statistic" in pf2e) out.initiativeStatistic = pf2e.statistic;
  if ("priority" in pf2e) out.overridePriority = { [value]: pf2e.priority ?? undefined };
  return { pf2e: out };
}

export function classifyInitiativeUpdate(changes, userIsGM) {
  const NO = { relay: false };
  if (userIsGM || !isObj(changes)) return NO;
  let expanded;
  try {
    expanded = expand(changes); // the dotted form of the same write ("flags.pf2e.initiativeStatistic") is seen too
  } catch {
    return NO;
  }
  const keys = Object.keys(expanded).filter((k) => k !== "_id");
  if (!keys.includes("initiative") || keys.some((k) => k !== "initiative" && k !== "flags")) return NO;
  if (!isValidInitiative(expanded.initiative)) return NO;
  if (!keys.includes("flags")) return { relay: true, value: expanded.initiative };
  const pf2e = readPf2eInitiativeFlags(expanded.flags, expanded.initiative);
  if (!pf2e) return NO;
  return { relay: true, value: expanded.initiative, pf2e };
}

export function validateInitiativeRelay(msg, { combat, senderUser }) {
  if (!isValidInitiative(msg?.value)) return { ok: false, reason: "bad value" };
  // #2314: optional pf2e statistic and priority, as primitives; rebuilt into pf2e's own flags shape here.
  let flags;
  if (msg.pf2e !== undefined) {
    const p = msg.pf2e;
    const keys = isObj(p) ? Object.keys(p) : [];
    const ok =
      isObj(p) &&
      keys.length > 0 &&
      keys.every((k) => k === "statistic" || k === "priority") &&
      (!("statistic" in p) || isValidStatistic(p.statistic)) &&
      (!("priority" in p) || isValidPriority(p.priority));
    if (!ok) return { ok: false, reason: "bad flags" };
    flags = pf2eInitiativeFlags(msg.value, p);
  }
  if (!combat) return { ok: false, reason: "unknown combat" };
  const combatant = combat.combatants?.get?.(msg.combatantId);
  if (!combatant) return { ok: false, reason: "unknown combatant" };
  if (!senderUser) return { ok: false, reason: "unknown sender" };
  if (!combatant.actor?.testUserPermission?.(senderUser, "OWNER")) return { ok: false, reason: "sender does not own the actor" };
  return { ok: true, combatant, value: msg.value, ...(flags ? { flags } : {}) };
}

const SOCKET = "module.pf2e-dungeon-crawl";
const defaultDeps = () => ({ game: globalThis.game, log: console });

/**
 * preUpdateCombatant (player client): when the update is only a tracker queue
 * flag, apply it to the local source and relay the write through the active GM,
 * then cancel the (server-rejected) original. Returns undefined — let the
 * original proceed — for anything else or on any error.
 */
export function onPreUpdateCombatantRelay(combatant, changes, options, userId, deps = {}) {
  const { game, log } = { ...defaultDeps(), ...deps };
  try {
    if (!game?.user || userId !== game.user.id) return undefined;
    const ini = classifyInitiativeUpdate(changes, !!game.user.isGM);
    if (ini.relay) {
      if (!game.users?.activeGM) {
        log.debug?.("pf2e-dungeon-crawl | #1327: no GM online, initiative not persisted");
        return undefined;
      }
      combatant.updateSource({ initiative: ini.value, ...(ini.pf2e ? { flags: pf2eInitiativeFlags(ini.value, ini.pf2e) } : {}) });
      game.socket.emit(SOCKET, {
        type: "combatantInitiativeRelay",
        combatId: combatant.parent?.id,
        combatantId: combatant.id,
        value: ini.value,
        userId: game.user.id,
        ...(ini.pf2e ? { pf2e: ini.pf2e } : {}),
      });
      return false;
    }
    const r = classifyCombatantUpdate(changes, !!game.user.isGM);
    if (!r.relay) return undefined;
    combatant.updateSource({ flags: { [RELAY_NAMESPACE]: { [r.flagKey]: r.value } } });
    if (game.users?.activeGM) {
      game.socket.emit(SOCKET, {
        type: "combatantFlagRelay",
        combatId: combatant.parent?.id,
        combatantId: combatant.id,
        flagKey: r.flagKey,
        value: r.value,
        userId: game.user.id,
      });
    } else {
      log.debug?.("pf2e-dungeon-crawl | #1254: no GM online, queue not persisted");
    }
    return false;
  } catch (err) {
    log.error?.("pf2e-dungeon-crawl | #1254: combatant write relay failed:", err?.message ?? err);
    return undefined;
  }
}

/** GM side: validate a relayed message and persist the flag. Active GM client only. */
export async function handleCombatantFlagRelay(msg, deps = {}) {
  const { game, log } = { ...defaultDeps(), ...deps };
  try {
    if (!game?.users?.activeGM?.isSelf) return false;
    const v = validateRelayMessage(msg, {
      combat: game.combats?.get?.(msg?.combatId),
      senderUser: game.users.get(msg?.userId),
    });
    if (!v.ok) {
      log.debug?.(`pf2e-dungeon-crawl | #1254: relay rejected: ${v.reason}`);
      return false;
    }
    await v.combatant.setFlag(RELAY_NAMESPACE, v.flagKey, v.value);
    return true;
  } catch (err) {
    log.error?.("pf2e-dungeon-crawl | #1254: relay apply failed:", err?.message ?? err);
    return false;
  }
}

/** GM side (#1327): validate a relayed initiative and persist it. Active GM client only. */
export async function handleCombatantInitiativeRelay(msg, deps = {}) {
  const { game, log } = { ...defaultDeps(), ...deps };
  try {
    if (!game?.users?.activeGM?.isSelf) return false;
    const v = validateInitiativeRelay(msg, {
      combat: game.combats?.get?.(msg?.combatId),
      senderUser: game.users.get(msg?.userId),
    });
    if (!v.ok) {
      log.debug?.(`pf2e-dungeon-crawl | #1327: initiative relay rejected: ${v.reason}`);
      return false;
    }
    await v.combatant.update({ initiative: v.value, ...(v.flags ? { flags: v.flags } : {}) });
    return true;
  } catch (err) {
    log.error?.("pf2e-dungeon-crawl | #1327: initiative relay apply failed:", err?.message ?? err);
    return false;
  }
}

export function registerCombatantWriteRelay() {
  // Foundry passes the authenticated sender id as the 2nd listener argument;
  // msg.userId is attacker-controlled and must never be trusted on its own.
  globalThis.game.socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type !== "combatantFlagRelay" && msg?.type !== "combatantInitiativeRelay") return;
    if (!senderId || (msg.userId !== undefined && msg.userId !== senderId)) {
      console.debug("pf2e-dungeon-crawl | #1254: relay dropped: unauthenticated or spoofed sender");
      return;
    }
    const handle = msg.type === "combatantInitiativeRelay" ? handleCombatantInitiativeRelay : handleCombatantFlagRelay;
    handle({ ...msg, userId: senderId });
  });
}
