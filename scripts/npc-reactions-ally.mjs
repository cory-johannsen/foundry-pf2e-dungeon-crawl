/**
 * #962: pure helpers for the champion ally-protection reactions (Retributive
 * Strike, Flash of Grandeur) -- no Foundry API surface. dungeon-combat.mjs
 * owns the geometry, the collector, the executor and the damage seams; this
 * file owns the numbers.
 *
 * RAW (Player Core, champion reactions, read from the pf2e packs): "An enemy
 * damages your ally, and both are in your champion's aura. The ally gains
 * resistance to all damage against the triggering damage equal to 2 + your
 * level." The resistance covers the TRIGGERING damage only -- it never
 * persists as a standing resistance.
 */

/** The champion's aura radius when the actor data does not say otherwise
 * (the Champion's Aura class feature is a 15-foot emanation). */
export const DEFAULT_CHAMPION_AURA_FEET = 15;

/** The ally's resistance to all damage against the triggering damage: 2 + the
 * champion's level. */
export function championAllyResistance(level) {
  const n = Number(level);
  return 2 + (Number.isFinite(n) ? n : 0);
}

/** `total` damage after `resistance`, never below 0. */
export function resistedDamageTotal(total, resistance) {
  const t = Number(total);
  if (!Number.isFinite(t)) return 0;
  return Math.max(0, t - Math.max(0, Number(resistance) || 0));
}

/** The champion's aura radius in feet: the largest `Aura` rule-element radius
 * on an item whose slug/name mentions "champion" (data is read defensively;
 * anything unreadable falls back to the 15-foot default). */
export function championAuraFeet(actor) {
  let best = null;
  try {
    for (const item of Array.from(actor?.items ?? [])) {
      const label = `${item?.slug ?? item?.system?.slug ?? ""} ${item?.name ?? ""}`;
      if (!/champion/i.test(label)) continue;
      for (const rule of item?.system?.rules ?? []) {
        if (rule?.key !== "Aura") continue;
        const radius = Number(rule.radius);
        if (Number.isFinite(radius) && radius > 0) best = Math.max(best ?? 0, radius);
      }
    }
  } catch {
    best = null;
  }
  return best ?? DEFAULT_CHAMPION_AURA_FEET;
}

/** Whether the reactor and the damaged ally are both in the reactor's aura:
 * the ally is within `auraFeet` of the reactor (the reactor is trivially in
 * its own aura). */
export function allyInChampionAura(reactorToAllyFeet, auraFeet) {
  const feet = Number(reactorToAllyFeet);
  return Number.isFinite(feet) && feet <= auraFeet;
}

/** Whether `actor` is encumbered (Nimble Dodge: "you are not encumbered").
 * Unreadable data counts as encumbered, so the reaction is skipped (spec:
 * unreadable data excludes the reaction). */
export function isEncumbered(actor) {
  try {
    if (typeof actor?.hasCondition === "function") return !!actor.hasCondition("encumbered");
    const by = actor?.conditions?.bySlug?.("encumbered");
    if (by) return by.length > 0;
    return false;
  } catch {
    return true;
  }
}
