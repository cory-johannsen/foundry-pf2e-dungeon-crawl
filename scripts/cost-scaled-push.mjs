/**
 * #3840: the push of a reviewed cost-scaled area save with `pushOnFailure` (the Dancing Night Parade's Wasshoi! Wasshoi!: "any creature that
 * fails its save is pushed 10 feet in any direction"). `pushFailed` pushes each victim that failed (a failure or a critical failure; the caller
 * passes only those) straight away from the caster, one of the "in any direction" choices (a named limit, #3840). The distance is the row's feet
 * converted to SQUARES by the scene grid (`pushTokenAwayWithSteps` takes squares). A troop caster pushes each victim away from its nearest segment
 * (as `segmentEnemiesInEmanation` measures from every segment). The push keeps its own walls, occupant and fall checks; a push that moved nothing
 * (or threw) is reported as blocked and never stops the next victim. A leaf: it imports only the combat leaf that owns the push (#2388).
 * `deps = { pushTokenAwayWithSteps? }` (tests inject it). Returns `{ pushed: ids, blocked: ids, text }`; never throws.
 */
import { pushTokenAwayWithSteps as realPush } from "./combat-leaves-4.mjs";
import { footprintGapSquares } from "./combat-primitives.mjs";
import { troopTokens } from "./troop-segments.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

/** The caster as the push sees it: the segment token nearest to `victim` (the caster itself when it is no troop). */
function casterFor(combat, combatant, victim) {
  const tokens = troopTokens(combatant) ?? [];
  if (tokens.length < 2) return combatant;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const dist = (t) => { const { dx, dy } = footprintGapSquares(t, victim.token, gridSize); return Math.max(dx, dy, 0); };
  const nearest = tokens.reduce((best, t) => (dist(t) < dist(best) ? t : best), tokens[0]);
  return { id: combatant.id, name: combatant.name, actor: combatant.actor, token: nearest };
}

export async function pushFailed(combat, combatant, entry, victims, deps = {}) {
  const none = { pushed: [], blocked: [], text: "" };
  try {
    const feet = entry?.pushOnFailure?.feet;
    if (!(feet > 0) || !victims?.length) return none;
    const push = deps.pushTokenAwayWithSteps ?? realPush;
    const squares = feet / (combat.scene?.grid?.distance ?? 5);
    const pushed = [];
    const blocked = [];
    const lines = [];
    for (const victim of victims) {
      try {
        const steps = await push(combat, casterFor(combat, combatant, victim), victim, squares);
        if (Array.isArray(steps) && steps.length) {
          pushed.push(victim.id);
          lines.push(`${nameOf(victim)} is pushed ${feet} feet, straight away from the parade`);
        } else {
          blocked.push(victim.id);
          lines.push(`${nameOf(victim)} could not be pushed (blocked), and stays where it is`);
        }
      } catch (err) {
        console.error(`${MODULE_ID} | #3840: pushing ${nameOf(victim)} failed:`, err?.message ?? err);
        blocked.push(victim.id);
        lines.push(`${nameOf(victim)} could not be pushed (${err?.message ?? err}): move it by hand`);
      }
    }
    return { pushed, blocked, text: lines.join("; ") };
  } catch (err) {
    console.error(`${MODULE_ID} | #3840: the push failed:`, err?.message ?? err);
    return none;
  }
}
