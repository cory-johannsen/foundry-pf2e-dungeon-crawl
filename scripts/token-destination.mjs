/**
 * #2586: where a moving token WILL be. v14 fires updateToken once, when a move starts, and the token DOCUMENT keeps its old position until
 * the movement animation lands, with no later updateToken, so a hook that judges positions has to read the destination from the payload.
 * Shared by every hook that needs it (the Devoted Guardian recheck first). Imports nothing.
 *
 * `pendingArrivals` holds, by token id, the axes the payload gave (`{ x?, y?, width?, height? }`; the rest comes from the document). An
 * entry is replaced by a newer payload for the token, and dropped when the document holds every stored axis (the move landed) or the token
 * is deleted / gone from the scene. No timeout: a move that never lands keeps its entry until a newer payload or the delete.
 */
const pendingArrivals = new Map();
export const POSITION_AXES = ["x", "y", "width", "height"];
export const finiteAxes = (src) => Object.fromEntries(POSITION_AXES.filter((k) => Number.isFinite(src?.[k])).map((k) => [k, src[k]]));
/** Forgets every pending destination (tests). */
export const clearArrivals = () => pendingArrivals.clear();
/** Remembers a token's pending destination (the partial axes `movementDestination` read). */
export const recordArrival = (tokenId, dest) => { if (dest && tokenId != null) pendingArrivals.set(tokenId, dest); };
/** Forgets one token's pending destination (the token was deleted). */
export const forgetArrival = (tokenId) => pendingArrivals.delete(tokenId);

/**
 * The destination an updateToken payload carries: top-level x/y/width/height; an axis it lacks comes from `_movement`'s destination (or its last
 * waypoint), then from the last `_movementHistory` waypoint (live shape: `{x, _movementHistory: [..., {x, y, action, movementId, ...}], _id}`).
 * Returns only the axes it could read, or null when none.
 */
export function movementDestination(changes) {
  const moves = Object.values(changes?._movement && typeof changes._movement === "object" ? changes._movement : {});
  const last = moves.at(-1);
  const history = Array.isArray(changes?._movementHistory) ? changes._movementHistory : [];
  const dest = { ...finiteAxes(history.at(-1)), ...finiteAxes(last?.waypoints?.at?.(-1)), ...finiteAxes(last?.destination), ...finiteAxes(changes) };
  return Object.keys(dest).length ? dest : null;
}

/** `tokens` with each pending (or explicitly given) destination laid over its token: plain `{id, actor, x, y, width, height}`, nothing else read. */
export function withArrivals(tokens, given = {}) {
  const byId = new Map(tokens.map((t) => [t.id, t]));
  for (const [id, dest] of pendingArrivals) {
    const doc = byId.get(id);
    if (!doc || POSITION_AXES.every((k) => !(k in dest) || doc[k] === dest[k])) pendingArrivals.delete(id);
  }
  const arrivals = { ...Object.fromEntries(pendingArrivals), ...given };
  return tokens.map((t) => {
    const dest = arrivals[t.id];
    return dest ? { id: t.id, actor: t.actor, x: t.x, y: t.y, width: t.width, height: t.height, ...finiteAxes(dest) } : t;
  });
}

