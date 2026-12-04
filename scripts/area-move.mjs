/**
 * #1104: area forced movement (Hurricane Blast) and the mixed zone-plus-save
 * pattern (Solidify Mist).
 *
 * This file is the pure and dependency-injected half: the aura-affected-set
 * filter, the orbit ring geometry, the AI's direction scoring, and the
 * executors. Everything that needs dungeon-combat.mjs's private movement
 * machinery (wall/occupancy-aware path planning, saves, applying a degree) is
 * injected through `deps`, so this file imports nothing from it (the
 * dependency runs dungeon-combat.mjs -> area-move.mjs, never back) and every
 * rule here is testable without a Foundry runtime.
 *
 * Rules (PF2e as written): Hurricane Blast moves ALL matching creatures in
 * the aura, allies of the source included; creatures that cannot be read
 * (unknown size/traits) are skipped with a note, never guessed at.
 */

const SIZE_ORDER = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);
const SIZE_ALIASES = Object.freeze({
  tiny: "tiny", sm: "small", small: "small", med: "medium", medium: "medium",
  lg: "large", large: "large", huge: "huge", grg: "gargantuan", gargantuan: "gargantuan",
});

/** Index of a size name in tiny..gargantuan; -1 when unknown. */
export function sizeRank(size) {
  return SIZE_ORDER.indexOf(SIZE_ALIASES[String(size ?? "").toLowerCase()] ?? "");
}

/** The actor's size as a long name ("medium"), or null when unreadable. */
export function actorSizeOf(actor) {
  const raw = actor?.system?.traits?.size?.value ?? (typeof actor?.size === "string" ? actor.size : null);
  return SIZE_ALIASES[String(raw ?? "").toLowerCase()] ?? null;
}

/** The actor's creature traits as a Set of strings, or null when unreadable. */
export function actorTraitsOf(actor) {
  const system = actor?.system?.traits?.value;
  if (Array.isArray(system)) return new Set(system.map(String));
  const live = actor?.traits;
  if (live && typeof live[Symbol.iterator] === "function") return new Set([...live].map(String));
  return null;
}

/**
 * The creatures a source's aura acts on: every non-defeated combatant other
 * than the source inside the emanation (edge to edge, through
 * `opts.distanceFeet`, an aura needing no line of sight), minus the reviewed
 * targeting exclusions. Allies are included unless `includeAllies` is false
 * (then `opts.isAlly(source, other)` decides who counts as one).
 *
 * opts: { radiusFeet, excludeTraits = [], maxSize = null, includeAllies =
 *   true, isAlly, distanceFeet(a, b) -> feet (token to token), centerOf?(source) }
 * Returns `{ members, notes }`; `notes` names each creature skipped because
 * its size or traits could not be read (only checked when the filter that
 * needs them applies).
 */
export function affectedSetInAura(combat, source, opts = {}) {
  const { radiusFeet, excludeTraits = [], maxSize = null, includeAllies = true, isAlly = () => false, distanceFeet, centerOf } = opts;
  const members = [];
  const notes = [];
  const center = centerOf ? centerOf(source) : source?.token;
  const limit = maxSize ? sizeRank(maxSize) : -1;
  for (const other of Array.from(combat?.combatants ?? [])) {
    if (!other || other.id === source?.id || other.isDefeated || !other.token) continue;
    if (distanceFeet(center, other.token) > radiusFeet) continue;
    if (!includeAllies && isAlly(source, other)) continue;
    const label = other.name ?? other.id;
    if (excludeTraits.length) {
      const traits = actorTraitsOf(other.actor);
      if (!traits) {
        notes.push(`${label} skipped: its creature traits could not be read`);
        continue;
      }
      if (excludeTraits.some((t) => traits.has(t))) continue;
    }
    if (maxSize) {
      const size = actorSizeOf(other.actor);
      if (!size) {
        notes.push(`${label} skipped: its size could not be read`);
        continue;
      }
      if (sizeRank(size) > limit) continue;
    }
    members.push(other);
  }
  return { members, notes };
}
