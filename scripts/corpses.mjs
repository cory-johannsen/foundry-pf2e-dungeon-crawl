/**
 * #982: corpse records and queries for the corpse-based NPC abilities
 * (Consume Flesh, Feed). A defeated NPC's token carries
 * `flags.pf2e-dungeon-crawl.corpse` -- death time on the game clock,
 * position, creature data and a consumed-by set. The flag lives on the
 * TOKEN document (not the actor) because the loot conversion (#172)
 * repoints the same token at a new loot actor, so a token flag survives it.
 *
 * Everything but `writeCorpseRecord` is pure over token snapshots
 * (`{id, x, y, width, height, getFlag}`); this file imports only the dependency-free pending-damagers map.
 */

import { pendingDamagersFor } from "./pending-damagers.mjs"; // #2302

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "corpse";

/** Recorded traits that leave no flesh to feed on. A documented, reviewable
 * default (spec: "the corpse of a creature"): constructs, elementals and
 * incorporeal creatures have none, and undead are "destroyed", not "dead"
 * (the same wording split Augrael's own text draws). */
export const NON_FLESH_TRAITS = new Set(["construct", "elemental", "incorporeal", "spirit", "undead"]);

/** #1685: creature sizes in ascending order, as a corpse record stores them. */
const SIZE_ORDER = ["tiny", "sm", "med", "lg", "huge", "grg"];

const TIME_UNIT_SECONDS = { round: 6, minute: 60, hour: 3600, day: 86400 };
export { TIME_UNIT_SECONDS };

/** #1065: creature types a corpse record reports, in priority order (the
 * first found among a creature's traits wins). */
const CREATURE_TYPES = [
  "humanoid", "animal", "beast", "fey", "fiend", "celestial", "dragon", "giant", "monitor",
  "plant", "fungus", "aberration", "ooze", "construct", "elemental", "spirit", "undead",
];

/** The creature type among `traits`, or `null` (pure). */
export function corpseCreatureType(traits) {
  const have = new Set((traits ?? []).map(String));
  return CREATURE_TYPES.find((t) => have.has(t)) ?? null;
}

/** #1065: whether dead party characters leave corpses (world setting
 * `deadPcCorpses`). True when the setting or `game` is unavailable. */
export function pcCorpsesEnabled() {
  try {
    const value = globalThis.game?.settings?.get?.(MODULE_ID, "deadPcCorpses");
    return value === undefined || value === null ? true : !!value;
  } catch {
    return true;
  }
}

/** #1065: the corpse's name for summaries; a party member's is marked. */
export function corpseDisplayName(corpse) {
  const name = corpse?.record?.name ?? "creature";
  return corpse?.record?.pc ? `${name} (a fallen party member)` : name;
}

/** #2088: `record` ({targetId: [attackerId, ...]}) with `attackerId` added to the target's list (pure, de-duplicating, never mutating). */
export function withDamager(record, targetId, attackerId) {
  const base = record && typeof record === "object" ? record : {};
  if (targetId == null || attackerId == null) return { ...base };
  const list = Array.isArray(base[targetId]) ? base[targetId] : [];
  return { ...base, [targetId]: list.includes(attackerId) ? [...list] : [...list, attackerId] };
}

/** The record for a newly defeated combatant (pure). `helpedKillBy` (#2088): the combatant ids that damaged it. */
export function buildCorpseRecord(combatant, { now, round = null, helpedKillBy = [] } = {}) {
  const actor = combatant?.actor;
  const token = combatant?.token;
  const traits = [...new Set([...(actor?.system?.traits?.value ?? []), ...Array.from(actor?.traits ?? [])])].map(String);
  return {
    diedAtWorldTime: now,
    round,
    x: token?.x ?? null,
    y: token?.y ?? null,
    name: actor?.name ?? token?.name ?? "creature",
    level: Number(actor?.system?.details?.level?.value ?? actor?.level ?? 0) || 0,
    size: actor?.system?.traits?.size?.value ?? actor?.size ?? null,
    traits,
    consumedBy: [],
    pc: actor?.type === "character",
    creatureType: corpseCreatureType(traits),
    helpedKillBy: [...helpedKillBy],
  };
}

/**
 * Writes the corpse record on a defeated NPC combatant's token, once
 * (idempotent: an existing record is never overwritten). Never for a party
 * character, and never when the clock is unreadable. Best-effort: a failure
 * is logged and defeat handling carries on.
 */
export async function writeCorpseRecord(combatant) {
  try {
    if (!combatant?.actor || combatant.actor.type === "character") return false;
    const token = combatant.token;
    if (!token || typeof token.setFlag !== "function") return false;
    if (token.getFlag?.(MODULE_ID, FLAG)) return false;
    if (token.parent?.tokens?.has?.(token.id) === false) return false; // #4370: the token left its scene (the combat ended and deleted it) before this write
    const now = globalThis.game?.time?.worldTime;
    if (!Number.isFinite(now)) return false;
    const round = globalThis.game?.combat?.round ?? combatant.parent?.round ?? null;
    let helpedKillBy = [];
    try { // #2088: a failed read of the damagers record never blocks the corpse
      const list = combatant.parent?.getFlag?.(MODULE_ID, "damagers")?.[combatant.id];
      if (Array.isArray(list)) helpedKillBy = list.map(String);
    } catch { /* unknown: empty */ }
    try { // #2302: a damage call still in flight (the system's own defeat runs inside it): its attacker helped kill; flag ids first
      for (const id of pendingDamagersFor(combatant.parent?.id, combatant.id)) if (!helpedKillBy.includes(String(id))) helpedKillBy.push(String(id));
    } catch { /* an unreadable pending map never blocks the corpse */ }
    await token.setFlag(MODULE_ID, FLAG, buildCorpseRecord(combatant, { now, round, helpedKillBy }));
    return true;
  } catch (err) {
    console.warn("#982: writing the corpse record failed:", err?.message ?? err);
    return false;
  }
}

/** #1938: true when the token's body vanished (Crimson Shroud, #1747: `vanishOnDefeat` sets the token flag `vanished` to true). Never throws. */
export function isVanished(token) {
  try {
    return token?.getFlag?.(MODULE_ID, "vanished") === true;
  } catch {
    return false;
  }
}

/** The token's corpse record, or `null` when absent or malformed. */
export function readCorpseRecord(token) {
  const record = token?.getFlag?.(MODULE_ID, FLAG);
  if (!record || typeof record !== "object" || !Number.isFinite(record.diedAtWorldTime)) return null;
  return record;
}

/** Chebyshev gap in squares between two footprints (width/height in cells). */
function squaresBetween(a, b, gridSize) {
  const axis = (aPos, aSize, bPos, bSize) => {
    const aMin = aPos / gridSize;
    const bMin = bPos / gridSize;
    return Math.max(aMin - (bMin + ((bSize ?? 1) - 1)), bMin - (aMin + ((aSize ?? 1) - 1)), 0);
  };
  return Math.max(axis(a.x, a.width, b.x, b.width), axis(a.y, a.height, b.y, b.height), 0);
}

/**
 * Corpses among `tokens` close enough to `from` and recent enough, youngest
 * first. `adjacent: true` means within one square (Chebyshev); otherwise
 * `withinFeet` over `gridDistanceFt`-foot squares. Age is `now -
 * diedAtWorldTime`, inclusive at `maxAgeSeconds`. A missing/malformed record
 * or an unreadable clock is never a corpse. Corpses with a NON_FLESH_TRAITS
 * trait are excluded unless `allowNonFlesh` (#1063: Font of Death takes any
 * creature that died). `measure(snapshot, from)` may replace the default
 * square measurement. #1685 filters: `minSize` (that size or larger; a record
 * without a known size never passes), `requireTraits` (any of; `orNames` is an
 * alternative to it, a substring of the record's name -- "another ore louse"),
 * `excludeTraits` and `sameSpace` (the footprints overlap, no gap squares). #2301: `maxSize` (that size or smaller)
 * and `claimWindowSeconds` (not claimed by a corpselight, `record.claimedByCorpselightAt`, within that many seconds).
 * #2088: `helpedKillBy` (a combatant id) keeps only corpses whose record lists it.
 */
export function corpsesNear(
  tokens,
  from,
  { adjacent = false, withinFeet = null, maxAgeSeconds = Infinity, now, gridSize = 100, gridDistanceFt = 5, measure = null, allowNonFlesh = false, includePcs = pcCorpsesEnabled(), minSize = null, maxSize = null, claimWindowSeconds = null, requireTraits = null, orNames = null, excludeTraits = null, sameSpace = false, helpedKillBy = null } = {},
) {
  if (!Number.isFinite(now)) return [];
  const limitSquares = adjacent ? 1 : withinFeet != null ? withinFeet / gridDistanceFt : null;
  if (limitSquares == null) return [];
  const found = [];
  for (const token of tokens ?? []) {
    const record = readCorpseRecord(token);
    if (!record) continue;
    if (record.pc && !includePcs) continue;
    if (record.destroyed) continue; // #1685: Extract Bones leaves nothing to use
    if (record.husk) continue; // #1674: a vermlek crawled out of it; nothing is left to use
    if (isVanished(token)) continue; // #1938: the body vanished (Crimson Shroud), leaving only its gear
    if (!allowNonFlesh && (record.traits ?? []).some((t) => NON_FLESH_TRAITS.has(t))) continue;
    if (minSize) {
      const have = SIZE_ORDER.indexOf(record.size);
      if (have < 0 || have < SIZE_ORDER.indexOf(minSize)) continue;
    }
    if (maxSize) { // #2301: that size or smaller; a record without a known size never passes
      const have = SIZE_ORDER.indexOf(record.size);
      if (have < 0 || have > SIZE_ORDER.indexOf(maxSize)) continue;
    }
    if (claimWindowSeconds && record.claimedByCorpselightAt != null && now - record.claimedByCorpselightAt < claimWindowSeconds) continue; // #2301: claimed by a corpselight too recently
    const traits = record.traits ?? [];
    if (requireTraits?.length || orNames?.length) {
      const name = String(record.name ?? "").toLowerCase();
      const hasTrait = !!requireTraits?.some((t) => traits.includes(t));
      const hasName = !!orNames?.some((n) => name.includes(String(n).toLowerCase()));
      if (!hasTrait && !hasName) continue;
    }
    if (excludeTraits?.length && excludeTraits.some((t) => traits.includes(t))) continue;
    if (helpedKillBy != null && !(record.helpedKillBy ?? []).includes(helpedKillBy)) continue; // #2088
    const age = now - record.diedAtWorldTime;
    if (age < 0 || age > maxAgeSeconds) continue;
    const snapshot = {
      x: token.x ?? record.x,
      y: token.y ?? record.y,
      width: token.width ?? 1,
      height: token.height ?? 1,
    };
    if (!Number.isFinite(snapshot.x) || !Number.isFinite(snapshot.y)) continue;
    const distanceSquares = measure ? measure(snapshot, from) : squaresBetween(snapshot, from, gridSize);
    if (!(distanceSquares <= limitSquares)) continue;
    if (sameSpace && distanceSquares > 0) continue;
    found.push({ tokenId: token.id, token, record, age, distanceSquares });
  }
  return found.sort((a, b) => a.age - b.age);
}

const consumedKey = (eaterUuid, abilitySlug) => `${eaterUuid}:${abilitySlug}`;

/** Whether `eaterUuid` has already used `abilitySlug` on this corpse. */
export function isConsumedBy(record, eaterUuid, abilitySlug) {
  return (record?.consumedBy ?? []).includes(consumedKey(eaterUuid, abilitySlug));
}

/** A copy of `record` with (eater, ability) added to its consumed set. */
export function markConsumed(record, eaterUuid, abilitySlug) {
  const key = consumedKey(eaterUuid, abilitySlug);
  const consumedBy = record?.consumedBy ?? [];
  return { ...record, consumedBy: consumedBy.includes(key) ? [...consumedBy] : [...consumedBy, key] };
}

/** Human age for a summary ("died 2 minutes ago"). */
export function describeCorpseAge(ageSeconds) {
  if (ageSeconds < 60) return "just now";
  const [unit, seconds] = ageSeconds >= 3600 ? ["hour", 3600] : ["minute", 60];
  const n = Math.floor(ageSeconds / seconds);
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}
