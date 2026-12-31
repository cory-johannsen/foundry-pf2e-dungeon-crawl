/**
 * #4431: the reach of an EMANATION or aura against a troop SEGMENT. NPC Core p. 231 (Troop Defenses): "an ability that Demoralizes all creatures within 30 feet of you would affect all
 * segments that are fully within that range", so a segment is caught only when its FAR edge is in range (the module's ruling, #2530, `creaturesInEmanation`); any other creature is
 * caught by any part. Pure and import-free: `measure(source, token)` is the route's own token-to-token distance in feet.
 */

/** The 1x1 squares of `token`'s footprint as tokens (pixels, grid squares). */
function cellsOf(token, gridSize) {
  const w = Math.max(1, Math.round(Number(token?.width) || 1));
  const h = Math.max(1, Math.round(Number(token?.height) || 1));
  const out = [];
  for (let i = 0; i < w; i += 1) for (let j = 0; j < h; j += 1) out.push({ x: token.x + i * gridSize, y: token.y + j * gridSize, width: 1, height: 1 });
  return out;
}

/** The distance in feet from `source` to the FAR edge of `token`: the farthest of its footprint squares. */
export function farEdgeFeet(measure, source, token, gridSize = 100) {
  let far = 0;
  for (const cell of cellsOf(token, gridSize)) far = Math.max(far, measure(source, cell));
  return far;
}

/** Whether `view` (a creature, or a troop segment view with a `segmentTokenId`) is inside `feet` of `source` for an emanation: a segment by its far edge, anything else by any part. */
export function inEmanationReach(measure, source, view, feet, gridSize = 100) {
  if (!view?.token) return false;
  const d = view.segmentTokenId != null ? farEdgeFeet(measure, source, view.token, gridSize) : measure(source, view.token);
  return d <= feet;
}
