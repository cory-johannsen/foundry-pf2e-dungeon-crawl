/**
 * #3122: "does this creature's immunity make it unaffected by an effect carrying these traits?" Pure; no Foundry and no combat imports.
 *
 * Rule (Player Core, Immunity): "If you have immunity to effects with a certain trait (such as death effects, poison, or disease), you are
 * unaffected by effects with that trait." There is no exception for beneficial or healing effects, so There, There (emotion, healing, mental)
 * and Inspiring Display (auditory, emotion, linguistic, mental) do nothing to an emotion- or mental-immune creature.
 *
 * Read the way the system reads one (pf2e 8.7.2, pf2e.mjs IWR#describe, lines 13973 and 13993): `actor.attributes.immunities` is an Array of
 * pf2e `Immunity` objects, each answering `test(rollOptionSet)` (its type's predicate minus its exceptions'):
 *   emotion -> [item:type:effect, item:trait:emotion]
 *   mental  -> { or: [damage:type:mental, { and: [item:type:effect, item:trait:mental] }] }
 * so the question is asked of the roll options an effect carrying the ability's traits has: `item:type:effect` plus `item:trait:<t>` for
 * each trait. A plain `{ type, exceptions }` row (the compendium shape) is read with the same rule: the type covers a trait when it IS that
 * trait, and an exception that covers one of the traits cancels it. An unreadable list, row or `test()` fails closed (immune), as
 * blood-target.mjs does for bleed. Generic on purpose: #3130 (the other emotion / mental buffs) calls the same function.
 */

/** The effect traits whose immunity this module reads. */
export const EFFECT_IMMUNITY_TRAITS = Object.freeze(["emotion", "mental"]);

const traitsOf = (list) => (list instanceof Set ? [...list] : Array.isArray(list) ? list : []);

/** The item's own traits that an immunity can cancel: its `system.traits.value` (Array in the source, Set on some live documents) intersected with emotion / mental. */
export function abilityEffectTraits(item) {
  const own = traitsOf(item?.system?.traits?.value);
  return EFFECT_IMMUNITY_TRAITS.filter((t) => own.includes(t));
}

/**
 * The traits to check for `item`: `abilityEffectTraits(item)`, except that an item whose trait list cannot be read at all is checked for both
 * (fail closed, like an unreadable immunity list), so a missing list never lets an immune creature through.
 */
export function effectTraitsToCheck(item) {
  const list = item?.system?.traits?.value;
  return Array.isArray(list) || list instanceof Set ? abilityEffectTraits(item) : [...EFFECT_IMMUNITY_TRAITS];
}

/** The roll options an effect carrying `traits` has, as pf2e's own Immunity predicates see it. */
const effectRollOptions = (traits) => new Set(["item:type:effect", ...traits.map((t) => `item:trait:${t}`)]);

const typeOf = (x) => (typeof x === "string" ? x : x?.type);

/**
 * One immunity row: true / false, or null when it cannot be read. `exceptionTraits` (default `traits`) are the traits an exception is matched
 * against, for a caller (hazard-immunity.mjs, #3682) that asks about one trait at a time but whose source carries more.
 */
export function rowImmune(row, traits, options, exceptionTraits = traits) {
  if (!row || typeof row !== "object") return null;
  if (typeof row.test === "function") return row.test(options) === true; // the live Immunity: the system's own predicate
  if (typeof row.type !== "string") return null;
  const exceptions = Array.isArray(row.exceptions) ? row.exceptions : [];
  return traits.includes(row.type) && !exceptions.some((e) => exceptionTraits.includes(typeOf(e)));
}

/**
 * True when `actor` has an immunity that covers an effect carrying any of `traits`, or when that cannot be read (fail closed). With no
 * traits there is nothing to be immune to: false. `traits` is normally `abilityEffectTraits(item)`.
 */
export function immuneToEffectTraits(actor, traits) {
  const wanted = traitsOf(traits).filter((t) => typeof t === "string");
  if (!wanted.length) return false;
  let list;
  try {
    list = actor?.attributes?.immunities ?? actor?.system?.attributes?.immunities;
  } catch {
    return true; // a getter that throws is as unreadable as a missing list
  }
  if (!Array.isArray(list)) return true;
  const options = effectRollOptions(wanted);
  for (const row of list) {
    let immune = null;
    try {
      immune = rowImmune(row, wanted, options);
    } catch {
      immune = null;
    }
    if (immune !== false) return true; // immune, or unreadable
  }
  return false;
}

/** The subset of `traits` the actor is immune to (each asked alone), in `traits` order; an unreadable list is immune to all (fail closed). */
export function immuneTraitsOf(actor, traits) {
  return traitsOf(traits).filter((t) => typeof t === "string" && immuneToEffectTraits(actor, [t]));
}

/**
 * #3130: the traits an ally buff is checked for: a table entry's own reviewed `effectTraits` (#3122, Inspiring Display) when its descriptor
 * carries them, else the ability item's own emotion / mental traits (`effectTraitsToCheck`), so a row without either trait is never blocked.
 */
export function buffEffectTraits(params, item) {
  return Array.isArray(params?.effectTraits) ? params.effectTraits : effectTraitsToCheck(item);
}
