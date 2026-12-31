/**
 * #1972: Cloud of Giggles' end-of-turn giggles. "If the dragon ends their turn sharing the same
 * space as other creatures, each of those creatures must attempt a Will save or be Off-Guard from
 * a fit of giggles until the end of the dragon's next turn."
 *
 * `runGiggles` is the pure rules step; the save roll and the Off-Guard application (the module's
 * own save and condition paths) are injected, so `dungeon-combat.mjs` owns the wiring. The form
 * record (`form-state.mjs`) carries the entry's Will DC.
 */
import { formGiggles } from "./form-state.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { troopTokens, segmentViewOf } from "./troop-segments.mjs"; // #4431

const MODULE_ID = "pf2e-dungeon-crawl";

/** The creatures already rolled this turn, per dragon: `{ key, ids }` (one turn's worth is kept). */
const ROLLED = new Map();

/** Failure and critical failure of the Will save are the ones that giggle. */
const GIGGLES = new Set(["failure", "criticalFailure"]);

const tokenOf = (combatant) => combatant?.token?.document ?? combatant?.token ?? null;

/**
 * Rolls the Will save for every living creature (other than `combatant`) whose footprint overlaps
 * the cloud's, once each per turn, and applies Off-Guard until the end of the dragon's next turn on
 * a failure. A no-op unless `combatant`'s form carries giggles. Never throws: one creature failing
 * never stops the others.
 *
 * deps: `rollWill(combat, dragon, victim, dc) => outcome`, `applyOffGuard(combat, dragon, victim, { until })`,
 * `endOfNextTurn(combat, combatantId) => { round, turn }`.
 * Returns `{ saved: ids, giggling: ids }`.
 */
export async function runGiggles(combat, combatant, deps) {
  const result = { saved: [], giggling: [] };
  try {
    const giggles = formGiggles(combatant?.actor);
    const token = tokenOf(combatant);
    if (!giggles || !token) return result;
    const grid = combat?.scene?.grid?.size ?? 100;
    const mine = footprint(token, grid);
    const key = `${combat?.id ?? ""}|${combat?.round ?? 0}`;
    const seen = ROLLED.get(combatant.id);
    const ids = seen?.key === key ? seen.ids : new Set();
    ROLLED.set(combatant.id, { key, ids });
    const until = deps.endOfNextTurn(combat, combatant.id);
    for (const creature of Array.from(combat?.combatants ?? [])) {
      if (creature.id === combatant.id || creature.isDefeated || !tokenOf(creature)) continue;
      // #4431: a troop shares the space when ANY segment token does, and each such segment saves by itself ("make any checks or saves separately for each segment"):
      // one entry per segment token (a segment view), keyed by combatant and token so the once-per-turn guard is per segment.
      const tokens = troopTokens(creature);
      const parts = tokens.length > 1 ? tokens.map((t) => ({ key: `${creature.id}|${t.id}`, there: t, victim: segmentViewOf(creature, t) })) : [{ key: creature.id, there: tokenOf(creature), victim: creature }];
      for (const { key, there, victim } of parts) {
        if (ids.has(key) || !overlaps(mine, footprint(there, grid))) continue;
        ids.add(key);
        try {
          const outcome = await deps.rollWill(combat, combatant, victim, giggles.dc);
          if (!GIGGLES.has(outcome)) {
            result.saved.push(victim.id);
            continue;
          }
          result.giggling.push(victim.id);
          await deps.applyOffGuard(combat, combatant, victim, { until });
        } catch (err) {
          console.error(`${MODULE_ID} | #1972: Cloud of Giggles save for ${victim.name ?? victim.id} failed:`, err?.message ?? err);
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1972: Cloud of Giggles failed:`, err?.message ?? err);
  }
  return result;
}
