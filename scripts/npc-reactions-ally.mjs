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
import { stripHtml } from "./npc-reaction-text.mjs";

/** The champion's aura radius when the actor data does not say otherwise
 * (the Champion's Aura class feature is a 15-foot emanation). */
export const DEFAULT_CHAMPION_AURA_FEET = 15;

/** The ally's resistance to all damage against the triggering damage: 2 + the
 * champion's level. */
export function championAllyResistance(level) {
  const n = Number(level);
  return 2 + (Number.isFinite(n) ? n : 0);
}

/**
 * #1887: the resistance an NPC protector's own item states ("The ally gains resistance 10 to all damage against the
 * triggering damage ..."): the integer after "resistance " in the item's plain description, or null when the text has
 * none or more than one (an unreadable or ambiguous item is never offered). Archon's Protection, Archon's Aegis and the
 * Shabti's Glimpse of Redemption each carry their own number (3, 5, 6, 10, 15 or 20 in pf2e 8.7.2).
 */
export function readTextResistance(item) {
  const text = stripHtml(item?.system?.description?.value);
  const found = [...text.matchAll(/\bresistance (\d+)\b/gi)];
  if (found.length !== 1) return null;
  const n = Number(found[0][1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** A throwaway PF2e effect granting resistance to all damage, created on the
 * ally for the duration of ONE applyDamage call. PF2e then applies it with
 * the ally's own weaknesses and resistances (highest applicable resistance
 * wins, per RAW) and the damage roll stays a roll, so persistent-damage
 * conditions still attach. */
export function allyResistanceEffectSource(resistance, label = "Ally protection") {
  return {
    type: "effect",
    name: `${label} (triggering damage)`,
    img: "icons/svg/shield.svg",
    system: {
      slug: "pf2edc-ally-protection",
      description: { value: "" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [{ key: "Resistance", type: "all-damage", value: Number(resistance) || 0 }],
      tokenIcon: { show: false },
    },
    flags: { "pf2e-dungeon-crawl": { allyProtectionTemp: true } },
  };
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
