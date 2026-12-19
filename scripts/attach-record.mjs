/**
 * #2738: the attach record. A creature whose Strike carries the `attach` effect and hits a larger target "attaches" to it: it moves
 * with the target, is Off-Guard, and (for the blood-drinkers) a drained host takes persistent bleed when it is killed or pushed away.
 * The record is a Combat flag, `attachRecord = { [attackerCombatantId]: entry }` (one attach per attacher), not an entry of the grab
 * record: every grab reader (`currentGrabTargets` wants a Grabbed or Restrained host, the carry and release code walks the list) would
 * otherwise read a host that is not held as held. Same lifecycle and clearing points as a grab (the defeat path, the combatant leaving,
 * combat end). This file is the pure record logic plus the flag store; no combat module is imported (#2388).
 *
 * Entry: `{ attackerId, hostId, hostActorUuid, limb, escapeDc, drained, round, bleedOnEnd, offGuard }`
 *   - escapeDc: the entry's own Escape DC (Bee Borer 19) or null (then the attacker's Athletics DC, as for a grab);
 *   - drained: true once the attacker has landed a drain on the host (the text's "a creature it has drained blood from");
 *   - bleedOnEnd: false for the Bee Borer (its text has no bleed rule);
 *   - offGuard: "attacker" or "both" (the Bee Borer's host is Off-Guard too).
 * A module flag MERGES on write in Foundry (#2418): a removed key is sent as a `-=key` marker through `forcesWriteValue`.
 */
import { forcesWriteValue } from "./force-hostility.mjs";
import { sizeRank, actorSizeOf } from "./area-move.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const ATTACH_FLAG = "attachRecord";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** True when the host is STRICTLY larger than the attacker; an unreadable size on either side is false (fail closed). */
export function isLarger(attackerActor, hostActor) {
  const a = sizeRank(actorSizeOf(attackerActor));
  const h = sizeRank(actorSizeOf(hostActor));
  return a >= 0 && h >= 0 && h > a;
}

/** The stored record as a plain object; a malformed entry (no attacker or host id) is dropped. */
export function readAttaches(combat) {
  const stored = combat?.getFlag?.(MODULE_ID, ATTACH_FLAG);
  if (!isObj(stored)) return {};
  const out = {};
  for (const [id, e] of Object.entries(stored)) {
    if (id.startsWith("-=") || !isObj(e) || typeof e.attackerId !== "string" || typeof e.hostId !== "string") continue;
    out[id] = e;
  }
  return out;
}

/** The attacher's record, or null. */
export function attachOf(combat, attackerId) {
  return readAttaches(combat)[attackerId] ?? null;
}

/** Every record whose host is `hostId`. */
export function attachersOf(combat, hostId) {
  return Object.values(readAttaches(combat)).filter((e) => e.hostId === hostId);
}

/** A combatant by id from a Collection (`get`) or an Array. */
export function combatantById(combat, id) {
  const list = combat?.combatants;
  if (!list || id == null) return null;
  if (typeof list.get === "function") return list.get(id) ?? null;
  return Array.from(list).find((c) => c?.id === id) ?? null;
}

/**
 * The host combatant the attacher is attached to right now, or null: no record, a record whose host or attacher is gone from the combat or
 * defeated, a host with no actor, or a record that names an actor other than the one now behind the host (a replaced token). A stale
 * record is never trusted, so a drain is never offered against a creature the attacher is not on.
 */
export function attachedHostOf(combat, attackerId) {
  const entry = attachOf(combat, attackerId);
  if (!entry) return null;
  const attacker = combatantById(combat, attackerId);
  const host = combatantById(combat, entry.hostId);
  if (!attacker || attacker.isDefeated || !host || host.isDefeated || !host.actor) return null;
  if (entry.hostActorUuid && host.actor.uuid && entry.hostActorUuid !== host.actor.uuid) return null;
  return host;
}

async function write(combat, next) {
  await combat.setFlag(MODULE_ID, ATTACH_FLAG, forcesWriteValue(readAttaches(combat), next));
}

/** Records `attacker` as attached to `host`, replacing any earlier record of the attacker (one attach at a time). */
export async function setAttach(combat, attacker, host, { limb = null, escapeDc = null, bleedOnEnd = true, offGuard = "attacker" } = {}) {
  const entry = {
    attackerId: attacker.id,
    hostId: host.id,
    hostActorUuid: host.actor?.uuid ?? null,
    limb,
    escapeDc: Number.isFinite(escapeDc) ? escapeDc : null,
    drained: false,
    round: combat?.round ?? 0,
    bleedOnEnd: bleedOnEnd === true,
    offGuard: offGuard === "both" ? "both" : "attacker",
  };
  await write(combat, { ...readAttaches(combat), [attacker.id]: entry });
  return entry;
}

/** Marks the attacher's record `drained` (it has landed a drain on its host). Nothing is written without a record. */
export async function markDrained(combat, attackerId) {
  const all = readAttaches(combat);
  if (!all[attackerId] || all[attackerId].drained === true) return false;
  await write(combat, { ...all, [attackerId]: { ...all[attackerId], drained: true } });
  return true;
}

/** Removes the attacher's record; returns the removed entry or null. */
export async function clearAttach(combat, attackerId) {
  const all = readAttaches(combat);
  const entry = all[attackerId];
  if (!entry) return null;
  const { [attackerId]: _gone, ...rest } = all;
  await write(combat, rest);
  return entry;
}

/** Removes every record in which `combatantId` is the attacker or the host; returns the removed entries. */
export async function clearAttachesInvolving(combat, combatantId) {
  const all = readAttaches(combat);
  const removed = Object.values(all).filter((e) => e.attackerId === combatantId || e.hostId === combatantId);
  if (!removed.length) return [];
  const next = { ...all };
  for (const e of removed) delete next[e.attackerId];
  await write(combat, next);
  return removed;
}
