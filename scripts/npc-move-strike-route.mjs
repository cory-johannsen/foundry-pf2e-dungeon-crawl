// scripts/npc-move-strike-route.mjs
// #1898: the route of a "moves and makes N Strikes at different creatures" ability (Rocketing Strafe, Flying Leap,
// Heads Will Roll!, Darting Flurry, Rolling Assault, ...). The approach walk stops at the first square in reach of
// the chosen target, so a second creature standing beside or behind it was never in reach of any point on the
// route and the ability made one Strike. The movement is the creature's whole Speed ("at any point during that
// movement"), so the route is continued, within the movement left, to the next creature it could not yet reach.
// Pure: every map lookup comes in through `deps`.

/**
 * Whether a `plan.strideStrikes` spec is one whose route is extended to reach another creature: up to N Strikes
 * (N >= 2) over the whole movement, each at a creature not struck yet. Not a Strike per Stride (Skittering
 * Assault), not a plan that may repeat a target (Aerial Attack), and not named Strikes (Darting Flurry: its text
 * says "at any point during the Stride" and no more, so it Strikes what is in reach, as before #3050).
 */
export function extendsStrikeRoute(spec) {
  return !(spec.perStride || spec.allowRepeatTarget === true || Array.isArray(spec.strikes) || !(spec.maxStrikes > 1));
}

/**
 * Continues `steps` (the cells walked after `start`) so that up to `maxStrikes` distinct creatures are in reach at
 * some point on the route. Returns the whole step list (the input unchanged when nothing needs adding).
 *
 * `opponents`: candidates, the chosen target first; `deps`:
 *   canStrikeFrom(cell, opponent) -> truthy when a Strike from `cell` reaches `opponent`
 *   routeTo(fromCell, opponent, squaresLeft) -> the cells of a walk from `fromCell` toward `opponent` within
 *     `squaresLeft` of movement (a walk may stop short; it is only used when it ends in reach), or null
 *   costOf(cells, fromCell) -> the movement those cells cost
 *   distanceBetween(cell, opponent) -> squares, to order the candidates nearest first
 */
export function extendStrikeRoute({ start, steps, opponents, maxStrikes, budgetSquares }, deps) {
  let route = [...steps];
  let cell = route.at(-1) ?? start;
  const alive = opponents.filter((o) => !o.isDefeated);
  const points = () => [start, ...route];
  const reached = (opponent) => points().some((p) => deps.canStrikeFrom(p, opponent));
  for (let guard = 0; guard < maxStrikes; guard += 1) {
    const missing = alive.filter((o) => !reached(o));
    if (alive.length - missing.length >= maxStrikes || !missing.length) break;
    const left = budgetSquares - deps.costOf(route, start);
    if (left <= 0) break;
    const ordered = [...missing].sort((a, b) => deps.distanceBetween(cell, a) - deps.distanceBetween(cell, b));
    let extended = false;
    for (const opponent of ordered) {
      const more = deps.routeTo(cell, opponent, left);
      if (!more?.length || !deps.canStrikeFrom(more.at(-1), opponent)) continue;
      route = [...route, ...more];
      cell = route.at(-1);
      extended = true;
      break;
    }
    if (!extended) break;
  }
  return route;
}
