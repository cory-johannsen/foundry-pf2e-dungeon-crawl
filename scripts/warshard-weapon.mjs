/**
 * #1858: the Warshard Warrior's warshard weapon -- the pure half.
 *
 * A weapon is "the warshard weapon" through the module flag
 * `flags.pf2e-dungeon-crawl.warshardWeapon` on the weapon item:
 *  - `true`: a GM choice (the Token HUD action). Never overwritten by a default.
 *  - `"default"`: the marker for a computed default. It is not authoritative:
 *    the default is recomputed from the sheet each time (a weapon swap never
 *    leaves a stale default), so only `true` counts by itself.
 * An AI-controlled character with the Warshard Warrior Dedication and no
 * GM-chosen weapon defaults to its primary wielded weapon at expert
 * proficiency or better.
 */
import { wieldedWeapons } from "./firearm-state.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const WARSHARD_FLAG = "warshardWeapon";
export const WARSHARD_DEDICATION_SLUG = "warshard-warrior-dedication";
export const WARSHARD_DEFAULT = "default";

const flagOf = (item) => item?.getFlag?.(MODULE_ID, WARSHARD_FLAG) ?? item?.flags?.[MODULE_ID]?.[WARSHARD_FLAG];

const EXPERT = 2;
const rankOf = (weapon) => Number(weapon?.proficiencyRank ?? weapon?.system?.proficiencyRank ?? 0);

/** The actor's computed default warshard weapon: its first wielded weapon at expert or better, or null
 * (no Dedication, a GM-chosen weapon exists, or nothing qualifies). */
export function defaultWarshardWeapon(actor) {
  if (!(actor?.itemTypes?.feat ?? []).some((f) => f?.slug === WARSHARD_DEDICATION_SLUG)) return null;
  const weapons = Array.from(actor?.itemTypes?.weapon ?? actor?.items ?? []).filter((i) => i?.type === "weapon");
  if (weapons.some((w) => flagOf(w) === true)) return null;
  return wieldedWeapons(actor).find((w) => rankOf(w) >= EXPERT) ?? null;
}

/** Whether `item` is the actor's warshard weapon: a GM choice, or (for an AI-controlled actor) the default. */
export function isWarshardWeapon(item, { actor, isAi = false } = {}) {
  if (!item) return false;
  if (flagOf(item) === true) return true;
  return !!isAi && defaultWarshardWeapon(actor) === item;
}
