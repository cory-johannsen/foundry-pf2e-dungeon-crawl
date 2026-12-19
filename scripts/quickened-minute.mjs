/**
 * #2739: the Chupacabra's Suck Blood (and the False Devil's Chupar): "The chupacabra gains the Quickened condition for 1 minute and can use
 * the extra action only for Strike and Stride actions. A chupacabra can't Suck Blood again while it is quickened in this way."
 *
 * Pure: no Foundry globals. The effect is the recurring form of the module's restricted Quickened (#1967, `seedRestrictedExtraActions` seeds
 * one extra action every turn while the effect exists), built from `restrictedQuickenedSource` (#1772) with a 1-minute world-time duration
 * (the Chaotic Spawning shape): a minutes duration runs on the world clock, so it is not combat-scoped (#2878/#2905: see the allow-list entry in tests/combat-end-effect-guard.test.mjs) and a combat
 * that ends inside the minute leaves it. It carries the key of the ability that made it, which is also the "not again while quickened in this
 * way" guard (`hasQuickenedBy`).
 *
 * NAMED LIMIT: Quickened from another source is not stacked (`alreadyQuickened`). RAW a creature quickened from several sources uses the extra
 * action only once, for whichever source's allowed actions fit; the module seeds one extra action per restricted-Quickened effect, so a second
 * effect would grant two. While another Quickened lasts, this ability's Drained still applies and its Quickened is not granted.
 */
import { restrictedQuickenedSource } from "./hear-and-understand.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The effect source for a `minutes`-long Quickened whose extra action only `restrictTo` kinds may spend; `abilityKey` is the table entry's key. */
export function quickenedMinuteSource({ name, abilityName, abilityKey, restrictTo, minutes }) {
  const base = restrictedQuickenedSource({ name, abilityName, restrictTo, round: 0 });
  const only = restrictTo.map((r) => r[0].toUpperCase() + r.slice(1)).join(" or ");
  const flags = { agentSelfEffect: base.flags[MODULE_ID].agentSelfEffect }; // only the agent tag: a minutes duration is world time, not the combat
  return {
    ...base,
    system: {
      ...base.system,
      description: { value: `<p>${name ?? "A creature"}'s ${abilityName}: you are Quickened for ${minutes === 1 ? "1 minute" : `${minutes} minutes`}, but can use the extra action only for ${only} actions.</p>` },
      duration: { value: minutes, unit: "minutes", expiry: "turn-start", sustained: false },
    },
    flags: { [MODULE_ID]: { ...flags, restrictedQuickened: { restrictTo: [...restrictTo], recurring: true }, quickenedBy: abilityKey } },
  };
}

/** Every embedded effect of `actor`: `itemTypes.effect` (live) and, failing that, `items` (an Array or a Collection). Never throws. */
function effectsOf(actor) {
  try {
    const typed = actor?.itemTypes?.effect;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items);
  } catch { /* unreadable: no effects */ }
  return [];
}

/** Whether `actor` carries an effect this ability (`abilityKey`) made: it is still quickened "in this way". */
export function hasQuickenedBy(actor, abilityKey) {
  if (typeof abilityKey !== "string" || !abilityKey) return false;
  return effectsOf(actor).some((e) => e?.flags?.[MODULE_ID]?.quickenedBy === abilityKey);
}

/** Whether `actor` is Quickened by any source the module can see: a restricted-Quickened effect (any source) or the `quickened` condition. */
export function alreadyQuickened(actor) {
  if (effectsOf(actor).some((e) => !!e?.flags?.[MODULE_ID]?.restrictedQuickened)) return true;
  try {
    const conditions = actor?.conditions;
    if (!conditions) return false;
    const bySlug = typeof conditions.bySlug === "function" ? conditions.bySlug("quickened") : null;
    if (Array.isArray(bySlug) ? bySlug.length > 0 : !!bySlug && typeof bySlug === "object") return true;
    if (typeof conditions[Symbol.iterator] === "function") return Array.from(typeof conditions.values === "function" ? conditions.values() : conditions).some((c) => c?.slug === "quickened");
  } catch { /* unreadable: not quickened */ }
  return false;
}
