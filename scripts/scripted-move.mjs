/**
 * #3820: one way for the module to place a token. Foundry's `teleport` operation option is deprecated (removed in v15), so a scripted
 * placement is a `displace` move marked with the module's own operation option `pf2edcScripted`. The movement tracker guard
 * (tracker-scripted-moves.mjs) and Wall of Fire (wall-of-fire-execute.mjs) read the marker to tell a scripted placement from a player's
 * drag. A leaf: imports nothing.
 */
export const SCRIPTED_MOVE_OPTION = "pf2edcScripted";

const isMove = (changes) => changes?.x !== undefined || changes?.y !== undefined;

/**
 * Places `token` (a Token or a TokenDocument). An x/y change is `token.move({ ...changes, action: "displace" }, { pf2edcScripted: true, ...options })`
 * (displace skips walls and fires no Reactive Strike; a movementAction is never written through update()). A change with no x/y (elevation only)
 * is not a move: a marked document update. A token without `move` falls back to the same marked update.
 */
export async function placeToken(token, changes, options = {}) {
  const { teleport: _deprecated, ...rest } = options ?? {}; // the deprecated option is never forwarded
  const marked = { ...rest, [SCRIPTED_MOVE_OPTION]: true };
  const mover = typeof token?.move === "function" ? token : typeof token?.object?.move === "function" ? token.object : null;
  if (mover && isMove(changes)) return await mover.move({ ...changes, action: "displace" }, marked);
  const doc = typeof token?.update === "function" ? token : token?.document;
  return await doc.update(changes, marked);
}
