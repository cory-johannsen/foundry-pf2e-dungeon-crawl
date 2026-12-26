/**
 * #3820: one way for the module to place a token. Foundry's `teleport` operation option is deprecated (removed in v15), so a scripted
 * placement is a `displace` move marked with the module's own operation option `pf2edcScripted`. The movement tracker guard
 * (tracker-scripted-moves.mjs) and Wall of Fire (wall-of-fire-execute.mjs) read the marker to tell a scripted placement from a player's
 * drag. A leaf: imports nothing.
 */
export const SCRIPTED_MOVE_OPTION = "pf2edcScripted";

const isMove = (changes) => changes?.x !== undefined || changes?.y !== undefined;

/** Resolves once `doc` holds the destination axes `changes` names (x, y, elevation), or after `timeoutMs`. Skips axes the document does not carry as numbers. */
async function landed(doc, changes, timeoutMs, pollMs) {
  const axes = ["x", "y", "elevation"].filter((k) => Number.isFinite(changes?.[k]) && Number.isFinite(doc?.[k]));
  const there = () => axes.every((k) => doc[k] === changes[k]);
  if (!axes.length || there()) return;
  let waited = 0;
  while (waited < timeoutMs && !there()) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    waited += pollMs;
  }
  if (!there()) traceNotLanded(doc, changes, timeoutMs);
}

const reported = new Set();
/** One console.info line per distinct destination until reload: a move that did not land within the bound (the caller carries on). Never throws. */
function traceNotLanded(doc, changes, timeoutMs) {
  try {
    const detail = `the token is at ${doc?.x}, ${doc?.y} (elevation ${doc?.elevation}), not at ${changes.x ?? "-"}, ${changes.y ?? "-"} (elevation ${changes.elevation ?? "-"}) after ${timeoutMs} ms`;
    if (reported.has(detail)) return;
    reported.add(detail);
    console.info(`pf2e-dungeon-crawl | #3820 placeToken did not land: ${detail}`);
  } catch { /* a trace never breaks a placement */ }
}

/**
 * Places `token` (a Token or a TokenDocument). An x/y change is `token.move({ ...changes, action: "displace" }, { pf2edcScripted: true, ...options })`
 * (displace skips walls and fires no Reactive Strike; a movementAction is never written through update()). A change with no x/y (elevation only)
 * is not a move: a marked document update. A token without `move` falls back to the same marked update.
 */
export async function placeToken(token, changes, options = {}, { landTimeoutMs = 2000, pollMs = 25 } = {}) {
  const { teleport: _deprecated, ...rest } = options ?? {}; // the deprecated option is never forwarded
  const marked = { ...rest, [SCRIPTED_MOVE_OPTION]: true };
  const mover = typeof token?.move === "function" ? token : typeof token?.object?.move === "function" ? token.object : null;
  if (mover && isMove(changes)) {
    const moved = await mover.move({ ...changes, action: "displace" }, marked);
    await landed(token?.document ?? token, changes, landTimeoutMs, pollMs); // v14 animates a move and the document keeps its old position until it lands
    return moved;
  }
  const doc = typeof token?.update === "function" ? token : token?.document;
  return await doc.update(changes, marked);
}
