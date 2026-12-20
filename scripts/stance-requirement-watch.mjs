/**
 * #3129: an active stance ends, with a whisper, when a later change violates its Requirements (#3124's table through
 * scripts/stance-requirements.mjs; the guard, scripts/stance-guard.mjs, only checks entering). Triggers: an equipped-state change, a
 * deletion or a creation of a weapon, armor, shield or equipment item; Fatigued or Encumbered gained or lost; an actor's traits changing.
 * After a one-frame settle (a stow-and-draw swap is two updates) the actor is re-read and every active stance effect is evaluated; ONLY
 * `ok === false` ends it (its companions too). An unreadable value, a stance with no row (or drifted text) and the stances the module cannot
 * read (NOT_ENFORCEABLE_STANCES) never end. No automatic re-entry. Only the changing user's client acts. Never imports dungeon-combat.mjs.
 */

const GEAR_TYPES = new Set(["weapon", "armor", "shield", "equipment"]);
const WATCHED_CONDITIONS = new Set(["fatigued", "encumbered"]);

const touches = (changes, root, key) => changes?.[root]?.[key] !== undefined || Object.keys(changes ?? {}).some((k) => k === `${root}.${key}` || k.startsWith(`${root}.${key}.`));

/** Whether a document change can violate a stance requirement. `kind`: "create" | "update" | "delete"; `changes` is the update diff (live shape: nested partial, or flat dot-keys). */
export function relevantChange(kind, item, changes) {
  const type = item?.type;
  if (type === "condition") return (kind === "create" || kind === "delete") && WATCHED_CONDITIONS.has(item.slug ?? item.system?.slug);
  if (!GEAR_TYPES.has(type)) return false;
  if (kind === "delete") return true;
  if (kind === "create") return item.system?.equipped !== undefined;
  if (kind === "update") return touches(changes, "system", "equipped");
  return false;
}

/** Whether an actor update changes `system.traits` (a `notTrait` requirement may now fail). */
export function relevantActorChange(changes) {
  return touches(changes, "system", "traits");
}

/** "<Feat> ended: it needs you <requirement>, but <failed facts>." (beside `stanceRequirementMessage`; `entry` carries the requirement text). */
export function stanceEndedMessage(featName, entry, result) {
  return `${featName} ended: it needs you ${entry?.requirement ?? "to meet its requirement"}, but ${(result?.failed ?? []).map((f) => f.fact).join(" and ")}.`;
}

export async function handleStanceRelevantChange() { return "none"; } // task 2 stub
export function handleStanceItemHook() { return undefined; }
export function handleStanceActorHook() { return undefined; }
