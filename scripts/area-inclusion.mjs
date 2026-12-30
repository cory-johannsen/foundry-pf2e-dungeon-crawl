/**
 * #4256: which creatures a template-placed area (a burst, an emanation or a cone, all circle/cone MeasuredTemplates tested by `shape.contains`) catches.
 * Player Core p. 428 (Archives of Nethys, Area; Rules.aspx?ID=2384/2385): a burst affects "each creature whose space (or even one square of its space) is within the
 * burst" and a line "each creature whose space it overlaps". A square is in a template when its CENTRE is (the grid highlight), so a token is in the area when ANY square
 * of its footprint has its centre in the shape, not only the token's single centre point: a Medium (1x1) token is its one square, exactly as before, while a Large
 * (2x2) or bigger creature clipped by the edge is caught. Emanation and cone have no inclusion sentence there; they are read the same way (the specifier's call on
 * #4256, for the owner to review). Imports nothing.
 */

/** What `measure.test` reports and the placement log prints ("any square in template"): the test this module applies. */
export const AREA_INCLUSION_TEST = "any square";

/** The centre of every grid square of a token's footprint, in scene pixels (width/height in grid units, at least 1; a 1x1 token is its one centre). */
export function tokenSquareCentres(token, gridSize) {
  const w = Math.max(1, Math.round(token?.width ?? 1));
  const h = Math.max(1, Math.round(token?.height ?? 1));
  const out = [];
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) out.push({ x: (token?.x ?? 0) + (dx + 0.5) * gridSize, y: (token?.y ?? 0) + (dy + 0.5) * gridSize });
  }
  return out;
}

/** Whether any square of `token` is in `shape` (a PIXI shape's `contains(dx, dy)` in template-local pixels) for a template at `origin` `{ x, y }`. */
export function tokenInArea(shape, origin, token, gridSize) {
  return tokenSquareCentres(token, gridSize).some((c) => shape.contains(c.x - origin.x, c.y - origin.y) === true);
}
