/**
 * #3492: keeps the module's own scripted token moves away from pf2e-auto-action-tracker's movement handler.
 *
 * The tracker (0.19.1) registers an `updateToken` hook that runs `handleTokenUpdate` for every position change of a
 * combatant's token made by the current user. In its native mode it reads the token's movement history; an empty history, or
 * one that is a shorter prefix of the last one, is taken for a player's Ctrl+Z and the tracker pops its last logged action(s)
 * ("Undo Correction: Movement undo detected. Reverted: Occultism Check", seen after Accelerating Inquest's Step). The module
 * moves AI tokens with `token.move({ action: "displace" })` (a per-call action, #631), which is not a player's drag or
 * keyboard move, so those moves must not reach the handler. A player's walk, stride, climb, fly... still does.
 *
 * Foundry-free (the hook table is passed in). Imports only the leaf scripted-move.mjs (the marker name).
 */

import { SCRIPTED_MOVE_OPTION } from "./scripted-move.mjs";

/** Movement actions the module itself uses for scripted moves (token-walk.mjs, defensive-advance.mjs's own skip). */
const SCRIPTED_ACTIONS = new Set(["displace", "blink"]);

/** Marks a wrapped hook function, so a second guard pass does not wrap it again. */
export const TRACKER_HOOK_MARK = "__pf2edcTrackerGuard";

const lastOf = (list) => (Array.isArray(list) && list.length ? list[list.length - 1] : null);

/**
 * Whether an updateToken is a scripted move: `options.pf2edcScripted` is true (#3820; the live shape had the deprecated `teleport`), or the last entry of its `_movementHistory`, or the last waypoint of the
 * last `_movement` entry, carries the `displace` or `blink` action. Live shape: `{ x, y, _movementHistory: [{ x, y, action, movementId }], _id }`.
 */
export function isScriptedMove(changes, options) {
  if (!changes || typeof changes !== "object") return false;
  // Live (#3492, v0.134.465): token.move({ action: "displace" }) reaches updateToken as changes { x, y, _id } with NO movement history in
  // the payload. #3820: the module marks its own placements with the pf2edcScripted option (scripted-move.mjs), not the deprecated teleport one; a
  // player's drag or key move never carries it.
  if (options && typeof options === "object" && (options[SCRIPTED_MOVE_OPTION] === true || options.teleport === true)) return true; // TRANSITIONAL (#3820): the legacy teleport read goes in the last batch
  const history = lastOf(changes._movementHistory);
  if (history && SCRIPTED_ACTIONS.has(history.action)) return true;
  const moves = changes._movement && typeof changes._movement === "object" ? Object.values(changes._movement) : [];
  const waypoint = lastOf(moves.at(-1)?.waypoints);
  return !!waypoint && SCRIPTED_ACTIONS.has(waypoint.action);
}

/** Whether a registered hook function is the tracker's movement handler (its source calls `handleTokenUpdate`). */
const isTrackerMoveHook = (fn) => typeof fn === "function" && !fn[TRACKER_HOOK_MARK] && String(fn).includes("handleTokenUpdate");

/**
 * Wraps the tracker's `updateToken` entries in `hooks.events` so a scripted move (isScriptedMove) returns before the tracker's handler.
 * Returns how many entries it wrapped (0 when the tracker is absent, already guarded, or the table is unreadable). Fails open: a payload
 * the predicate cannot read goes to the tracker as before.
 */
export function guardTrackerMoveHooks(hooks) {
  let wrapped = 0;
  try {
    const entries = hooks?.events?.updateToken;
    if (!Array.isArray(entries)) return 0;
    for (const entry of entries) {
      if (!entry || !isTrackerMoveHook(entry.fn)) continue;
      const original = entry.fn;
      const guarded = function (changesOwner, changes, options, ...rest) {
        let scripted = false;
        try { scripted = isScriptedMove(changes, options); } catch { scripted = false; }
        if (scripted) return undefined;
        return original.call(this, changesOwner, changes, options, ...rest);
      };
      guarded[TRACKER_HOOK_MARK] = true;
      guarded.toString = () => String(original);
      entry.fn = guarded;
      wrapped += 1;
    }
  } catch {
    return wrapped;
  }
  return wrapped;
}
