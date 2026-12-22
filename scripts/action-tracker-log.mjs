/**
 * #1094: adapter that records wasted actions in the PF2E Automated Action
 * Tracker's per-combatant log, so a human-driven character's pips show the
 * actions as spent (#987 "waste N actions").
 *
 * Discovery (offline: no tracker install was available, so this rests on the
 * repo's recorded tracker contract -- tests/combatant-flag-guard.test.mjs,
 * defensive-advance-logic.mjs, tests/defensive-advance-contract.test.mjs --
 * and the spec; verified against pf2e-auto-action-tracker v0.19.1 docs only,
 * to be confirmed in the live check):
 *   flags.pf2e-auto-action-tracker.log           array of entries
 *   flags.pf2e-auto-action-tracker.actionsSpent  number, written together with
 *                                                the log in one combatant.update
 *   system entry: { type: "system", cost, msgId: "System", label,
 *     isQuickenedEligible, category: "system", linkedMessages: [] }
 * The tracker's slot data is not read (not observable offline); capacity is
 * computed from PF2e's own conditions, the same numbers the pips show.
 */
import { troopConditionValue } from "./troop-segments.mjs"; // #3480

export const TRACKER_ID = "pf2e-auto-action-tracker";
const LOG_KEY = `flags.${TRACKER_ID}.log`;
const SPENT_KEY = `flags.${TRACKER_ID}.actionsSpent`;
const DEFAULT_CAPACITY = 3;

/** True when the tracker's flags look like v0.19.1's. */
export function trackerShapeOk(flags) {
  if (flags === undefined || flags === null) return true;
  if (typeof flags !== "object") return false;
  if (flags.log !== undefined && !Array.isArray(flags.log)) return false;
  if (flags.actionsSpent !== undefined && !(typeof flags.actionsSpent === "number" && Number.isFinite(flags.actionsSpent))) return false;
  return true;
}

export function buildWastedEntry({ cost, label }) {
  return { type: "system", cost, msgId: "System", label, isQuickenedEligible: false, category: "system", linkedMessages: [] };
}

function conditionValue(actor, slug) {
  return troopConditionValue(actor, slug); // #3480: a troop reads its maximum segment value (0 absent, 1 valueless)
}

/** Actions left this turn (capacity - actionsSpent), or null when the actor's
 * conditions cannot be read. */
export function remainingCapacity({ flags, actor }) {
  if (typeof actor?.getCondition !== "function") return null;
  try {
    const spent = typeof flags?.actionsSpent === "number" ? flags.actionsSpent : 0;
    if (conditionValue(actor, "paralyzed") > 0) return 0;
    const capacity = DEFAULT_CAPACITY + (conditionValue(actor, "quickened") > 0 ? 1 : 0) - conditionValue(actor, "slowed") - conditionValue(actor, "stunned");
    return Math.max(0, Math.max(0, capacity) - spent);
  } catch {
    return null;
  }
}

/** The write to make, or why not. Pure. */
export function planWastedWrite({ flags, n, label, actor, warn }) {
  if (!trackerShapeOk(flags)) return { skip: "shape" };
  const log = flags?.log ?? [];
  if (log.some((e) => e?.label === label)) return { skip: "duplicate" };
  let remaining = remainingCapacity({ flags, actor });
  if (remaining === null) {
    warn?.("action capacity unreadable; assuming 3 actions");
    remaining = Math.max(0, DEFAULT_CAPACITY - (flags?.actionsSpent ?? 0));
  }
  const cost = Math.min(Math.floor(Number(n) || 0), remaining);
  if (cost <= 0) return { skip: "no-capacity" };
  return {
    update: { [LOG_KEY]: [...log, buildWastedEntry({ cost, label })], [SPENT_KEY]: (flags?.actionsSpent ?? 0) + cost },
    cost,
  };
}

/** GM client only. One `combatant.update` carrying both keys. */
export async function appendWastedActions(combatant, { n, label }, { isGM, warn } = {}) {
  if (!isGM) return { written: false, reason: "not-gm" };
  try {
    const flags = combatant?.flags?.[TRACKER_ID];
    const plan = planWastedWrite({ flags, n, label, actor: combatant?.actor, warn });
    if (plan.skip) return { written: false, reason: plan.skip };
    await combatant.update(plan.update);
    return { written: true, cost: plan.cost };
  } catch {
    return { written: false, reason: "write-failed" };
  }
}

let trackerWarned = false;
/** Test seam. */
export function resetTrackerCheck() {
  trackerWarned = false;
}

/** World-ready check: warns once per session (via `notify`) when the tracker is inactive. */
export function checkActionTracker({ game, notify }) {
  const mod = game?.modules?.get?.(TRACKER_ID);
  const active = mod?.active === true;
  if (!active && !trackerWarned) {
    trackerWarned = true;
    notify?.("PF2EDC.ActionTracker.Inactive");
  }
  return { active, version: mod?.version ?? null };
}
