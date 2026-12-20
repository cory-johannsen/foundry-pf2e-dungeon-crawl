/**
 * #2763: what the Death Grip / Devour Life / wasting-curse modules share. Pure: no Foundry and no combat imports.
 *
 * `effectsOn` reads an actor's embedded effects the way the live document offers them (`itemTypes.effect`, an Array, or `items`, a
 * Collection or an Array); `sameSource` is until-healed.mjs's rule (tokens when both have one, else the actor id).
 *
 * `immuneToTraitEffects`: pf2e 8.7.2's IWR#describe has no case for the immunity types "death-effects" and "curse" (it answers
 * `unhandled:<type>`, which no roll option has), so the system itself reads the TYPE (pf2e.mjs, the death-effect check in applyDamage:
 * `immunities.some((e) => e.type === "death-effects")`). The same is done here: a row whose type is the ability trait's immunity type and
 * none of whose exceptions names it makes the creature unaffected. An unreadable list or row fails closed (immune), as effect-trait-immunity.mjs.
 */
export const MODULE_ID = "pf2e-dungeon-crawl";

/** The immunity type each ability trait is covered by. */
const IMMUNITY_TYPE = Object.freeze({ curse: "curse", death: "death-effects" });

export function effectsOn(actor) {
  let typed;
  try {
    typed = actor?.itemTypes?.effect;
  } catch {
    typed = undefined;
  }
  if (Array.isArray(typed)) return typed;
  try {
    return Array.from(actor?.items ?? []).filter((i) => i?.type === "effect");
  } catch {
    return [];
  }
}

/** True when the flag (or a source) names the same creature: tokens when both have one, else the actor id. */
export function sameSource(flag, source) {
  if (!flag || !source) return false;
  if (flag.sourceTokenId && (source.tokenId ?? null)) return flag.sourceTokenId === source.tokenId;
  return flag.sourceActorId != null && flag.sourceActorId === (source.actorId ?? null);
}

/** The effects of `actor` carrying `flags[MODULE_ID][key]` (those of `source` only, when given). */
export function flaggedEffects(actor, key, source = null) {
  return effectsOn(actor).filter((e) => {
    const flag = e?.flags?.[MODULE_ID]?.[key];
    return !!flag && (source ? sameSource(flag, source) : true);
  });
}

/** True when `actor` is unaffected by effects carrying `traits` ("curse", "death") by immunity, or when that cannot be read. */
export function immuneToTraitEffects(actor, traits) {
  const types = (Array.isArray(traits) ? traits : [...(traits ?? [])]).map((t) => IMMUNITY_TYPE[t]).filter(Boolean);
  if (!types.length) return false;
  let list;
  try {
    list = actor?.attributes?.immunities ?? actor?.system?.attributes?.immunities;
    list = list instanceof Set ? [...list] : list;
  } catch {
    return true;
  }
  if (!Array.isArray(list)) return true;
  for (const row of list) {
    let type;
    let exceptions = [];
    try {
      type = typeof row === "string" ? row : row?.type;
      exceptions = Array.isArray(row?.exceptions) ? row.exceptions : [];
    } catch {
      return true;
    }
    if (typeof type !== "string") return true;
    if (!types.includes(type)) continue;
    if (exceptions.some((x) => types.includes(typeof x === "string" ? x : x?.type))) continue;
    return true;
  }
  return false;
}

export const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
export const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
