/**
 * #1917: which creature each of a grabber's Grab limbs holds, for the AI's Strike candidates. A hold belongs to a limb
 * (`storeGrab`): a Grab Strike with an occupied limb releases the creature that limb holds, so the candidate says so and the
 * AI prefers a free Grab limb. Pure reads of the grab store; imports no combat code.
 */
import { currentGrabTargets, extractRiderEffects, GRAB_RIDER_SLUGS } from "./dungeon-strike-riders.mjs";

/**
 * `{ [strikeSlug]: { targetId, name } | null }` for every Strike of `combatant` that lists a Grab-family rider: the creature the
 * limb holds now (a live, non-impaled hold; impaled holds are never released by another grab), or null when the limb is free.
 * Strikes without Grab are absent. The key is the Strike's slug as the candidates carry it, lower-cased. Never throws: `{}`.
 */
export function grabHoldsOf(combat, combatant) {
  try {
    const actor = combatant?.actor;
    const actions = Array.from(actor?.system?.actions ?? []);
    const held = currentGrabTargets(combat, combatant).filter((g) => g.record.impaled !== true && g.record.limb);
    const out = {};
    for (const action of actions) {
      if (!extractRiderEffects(action, Array.from(actor?.items ?? [])).some((r) => GRAB_RIDER_SLUGS.has(r.slug))) continue;
      const key = String(action.item?.slug ?? action.slug ?? action.label ?? "").toLowerCase();
      if (!key) continue;
      const hit = held.find((g) => g.record.limb === key);
      out[key] = hit ? { targetId: hit.target.id, name: hit.target.name ?? hit.target.actor?.name ?? "the captive" } : null;
    }
    return out;
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1917: reading the Grab limbs failed:", err?.message ?? err);
    return {};
  }
}
