/**
 * #3602: the condition reads `dungeon-combat.mjs` makes to DECIDE something, read across a troop's segments (a troop is one creature, RAW; #3480).
 * Four thin readers over `troop-segments.mjs`. A non-troop actor behaves exactly as before. Each takes `{ rethrow: true }` for a caller inside a
 * try/catch that leaves state alone (the default is fail-soft: false, [], null, 0). A read that feeds an edit, delete or per-segment create of the
 * same condition item stays per-actor in `dungeon-combat.mjs` and says so with a `// per-actor: <why>` marker (tests/dungeon-combat-condition-reads-guard).
 * Never imports dungeon-combat.mjs (#2388).
 */
import { troopHasCondition, troopConditions, troopCondition, troopConditionValue } from "./troop-segments.mjs";

/** Whether the creature has condition `slug` on any segment. */
export function troopPresent(actor, slug, opts) {
  return troopHasCondition(actor, slug, opts);
}

/** The creature's condition slugs, the union across segments, once each (the actor's own first). */
export function selfConditionSlugs(actor, opts) {
  const slugs = troopConditions(actor, opts).map((c) => c?.slug ?? c?.system?.slug).filter((s) => typeof s === "string" && s);
  return [...new Set(slugs)];
}

/** The condition ITEM for `slug` from any segment (its flags intact), or null. */
export function carriedCondition(actor, slug, opts) {
  return troopCondition(actor, slug, opts);
}

/** The condition's value, the maximum across segments (a valueless present condition is 1, an absent one 0). Named so it does not shadow npc-choose-one's `conditionValueOf`. */
export function troopConditionValueOf(actor, slug, opts) {
  return troopConditionValue(actor, slug, opts);
}
