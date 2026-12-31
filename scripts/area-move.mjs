/**
 * #1104: area forced movement (Hurricane Blast) and the mixed zone-plus-save
 * pattern (Solidify Mist).
 *
 * This file is the pure and dependency-injected half: the aura-affected-set
 * filter, the orbit ring geometry, the AI's direction scoring, and the
 * executors. Everything that needs dungeon-combat.mjs's private movement
 * machinery (wall/occupancy-aware path planning, saves, applying a degree) is
 * injected through `deps`, so this file imports nothing from it (the
 * dependency runs dungeon-combat.mjs -> area-move.mjs, never back) and every
 * rule here is testable without a Foundry runtime.
 *
 * Rules (PF2e as written): Hurricane Blast moves ALL matching creatures in
 * the aura, allies of the source included; creatures that cannot be read
 * (unknown size/traits) are skipped with a note, never guessed at.
 */
import { bestUnarmedStrike } from "./unarmed-escape.mjs"; // #2968
import { escapeMapModifiers } from "./escape-map.mjs"; // #3161
import { isHiddenBondedGuardian } from "./bond.mjs"; // #2857
import { segmentViews } from "./troop-segments.mjs"; // #4431
import { markForced, clearForced } from "./troop-forced-moves.mjs"; // #4431
import { inEmanationReach } from "./troop-far-edge.mjs"; // #4431

const SIZE_ORDER = Object.freeze(["tiny", "small", "medium", "large", "huge", "gargantuan"]);
const SIZE_ALIASES = Object.freeze({
  tiny: "tiny", sm: "small", small: "small", med: "medium", medium: "medium",
  lg: "large", large: "large", huge: "huge", grg: "gargantuan", gargantuan: "gargantuan",
});

/** Index of a size name in tiny..gargantuan; -1 when unknown. */
export function sizeRank(size) {
  return SIZE_ORDER.indexOf(SIZE_ALIASES[String(size ?? "").toLowerCase()] ?? "");
}

/** The actor's size as a long name ("medium"), or null when unreadable. */
export function actorSizeOf(actor) {
  const raw = actor?.system?.traits?.size?.value ?? (typeof actor?.size === "string" ? actor.size : null);
  return SIZE_ALIASES[String(raw ?? "").toLowerCase()] ?? null;
}

/** The actor's creature traits as a Set of strings, or null when unreadable. */
export function actorTraitsOf(actor) {
  const system = actor?.system?.traits?.value;
  if (Array.isArray(system)) return new Set(system.map(String));
  const live = actor?.traits;
  if (live && typeof live[Symbol.iterator] === "function") return new Set([...live].map(String));
  return null;
}

/**
 * The creatures a source's aura acts on: every non-defeated combatant other
 * than the source inside the emanation (edge to edge, through
 * `opts.distanceFeet`, an aura needing no line of sight), minus the reviewed
 * targeting exclusions. Allies are included unless `includeAllies` is false
 * (then `opts.isAlly(source, other)` decides who counts as one).
 *
 * opts: { radiusFeet, excludeTraits = [], maxSize = null, includeAllies =
 *   true, isAlly, distanceFeet(a, b) -> feet (token to token), centerOf?(source) }
 * Returns `{ members, notes }`; `notes` names each creature skipped because
 * its size or traits could not be read (only checked when the filter that
 * needs them applies).
 */
export function affectedSetInAura(combat, source, opts = {}) {
  const { radiusFeet, excludeTraits = [], maxSize = null, includeAllies = true, isAlly = () => false, distanceFeet, centerOf } = opts;
  const members = [];
  const notes = [];
  const center = centerOf ? centerOf(source) : source?.token;
  const limit = maxSize ? sizeRank(maxSize) : -1;
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    if (!combatant || combatant.id === source?.id || combatant.isDefeated || !combatant.token) continue;
    if (isHiddenBondedGuardian(combatant)) continue; // #2857: "moves with its host": the blast's save only decides the move, and a hidden guardian is never moved on its own
    // #4431: a troop is judged (and saves, and is moved) SEGMENT by SEGMENT, each by its own token ("make any checks or saves separately for each segment", NPC Core p. 231)
    for (const other of segmentViews(combatant)) {
      if (!other.token) continue;
      if (!inEmanationReach(distanceFeet, center, other, radiusFeet, opts.gridSize ?? 100)) continue; // #4431: a troop segment must be fully within the aura
      if (!includeAllies && isAlly(source, other)) continue;
      const label = other.name ?? other.id;
      if (excludeTraits.length) {
        const traits = actorTraitsOf(other.actor);
        if (!traits) {
          notes.push(`${label} skipped: its creature traits could not be read`);
          continue;
        }
        if (excludeTraits.some((t) => traits.has(t))) continue;
      }
      if (maxSize) {
        const size = actorSizeOf(other.actor);
        if (!size) {
          notes.push(`${label} skipped: its size could not be read`);
          continue;
        }
        if (sizeRank(size) > limit) continue;
      }
      members.push(other);
    }
  }
  return { members, notes };
}

// ---------------------------------------------------------------------------
// The orbit operation: moving a creature around the source along its ring
// ---------------------------------------------------------------------------

/** Samples per cell of arc length when walking a ring; fine enough that no
 * two consecutive samples skip a grid cell. */
const ORBIT_SAMPLES_PER_CELL = 16;

const cheb = (a, b) => Math.max(Math.abs(a.gx - b.gx), Math.abs(a.gy - b.gy));

/** The cells strictly between `a` and `b` along a straight line, plus `b`
 * (used only to bridge a gap between two samples, which the sampling density
 * should make impossible). */
function bridge(a, b) {
  const n = cheb(a, b);
  const out = [];
  for (let i = 1; i <= n; i += 1) {
    out.push({ gx: Math.round(a.gx + ((b.gx - a.gx) * i) / n), gy: Math.round(a.gy + ((b.gy - a.gy) * i) / n) });
  }
  return out;
}

/** PF2e movement cost of one step: a diagonal costs 1 for the first, 2 for
 * the second, and so on alternately (Player Core, "Measuring Distance"). */
function stepCost(prev, next, diagonalsSoFar) {
  const diagonal = prev.gx !== next.gx && prev.gy !== next.gy;
  if (!diagonal) return { cost: 1, diagonalsSoFar };
  const count = diagonalsSoFar + 1;
  return { cost: count % 2 === 0 ? 2 : 1, diagonalsSoFar: count };
}

/**
 * The grid cells a creature passes through when moved `feet` around
 * `center` (pixels; the source's own centre) starting at the anchor cell
 * `start`, in order, EXCLUDING the start cell. Pure.
 *
 * Convention: y increases downward, as on the map, so `clockwise` is
 * clockwise as seen on the map (a creature east of the source moves toward
 * the south first) and `counterclockwise` the opposite.
 *
 * The target's polar position around the source is rotated by the arc length
 * of `feet` at its current radius (radius clamped to at least one cell, so a
 * too-close target orbits the source's own ring), sampled finely and
 * discretized to the cells the arc crosses. The move is then capped at
 * `feet` of PF2e movement (every second diagonal counts double), so a path
 * that needs more cells than the arc is long still never moves farther than
 * the effect says.
 *
 * `footprint` ({ gw, gh }, default 1x1) is the mover's size: the anchor is
 * the top-left cell, and the ring is walked by the mover's centre.
 */
export function orbitPath({ center, start, feet, direction, gridSize = 100, gridFeet = 5, footprint = { gw: 1, gh: 1 } }) {
  if (!(feet > 0)) return [];
  const gw = footprint.gw ?? 1;
  const gh = footprint.gh ?? 1;
  const cx = center.x / gridSize;
  const cy = center.y / gridSize;
  const dx = start.gx + gw / 2 - cx;
  const dy = start.gy + gh / 2 - cy;
  const distance = Math.hypot(dx, dy);
  if (distance < 1e-9) return []; // sharing the source's centre: no ring to follow
  const radius = Math.max(distance, 1);
  const arcCells = feet / gridFeet;
  const sweep = (direction === "counterclockwise" ? -1 : 1) * (arcCells / radius);
  const theta0 = Math.atan2(dy, dx);
  const samples = Math.max(2, Math.ceil(arcCells * ORBIT_SAMPLES_PER_CELL));
  const anchorAt = (theta) => ({
    gx: Math.floor(cx + radius * Math.cos(theta) - gw / 2 + 0.5 + 1e-9),
    gy: Math.floor(cy + radius * Math.sin(theta) - gh / 2 + 0.5 + 1e-9),
  });
  const visited = [];
  let last = { gx: start.gx, gy: start.gy };
  for (let i = 1; i <= samples; i += 1) {
    const cell = anchorAt(theta0 + (sweep * i) / samples);
    if (cell.gx === last.gx && cell.gy === last.gy) continue;
    for (const step of bridge(last, cell)) visited.push(step);
    last = cell;
  }
  // Cap at `feet` of movement.
  const budget = Math.floor(feet / gridFeet);
  const out = [];
  let spent = 0;
  let diagonals = 0;
  let prev = { gx: start.gx, gy: start.gy };
  for (const cell of visited) {
    const next = stepCost(prev, cell, diagonals);
    if (spent + next.cost > budget) break;
    spent += next.cost;
    diagonals = next.diagonalsSoFar;
    out.push(cell);
    prev = cell;
  }
  return out;
}

const rectsOverlap = (a, b) => a.gx < b.gx + b.gw && b.gx < a.gx + a.gw && a.gy < b.gy + b.gh && b.gy < a.gy + a.gh;

/**
 * Plans an orbit without moving anything. `ctx` is the live movement
 * context: { gridSize, gridFeet, centerPx (the source's centre, pixels),
 * start ({gx,gy}), moverFootprint ({gw,gh}), bounds ({gx0,gy0,gx1,gy1}|null),
 * isBlocked(fromCell, toCell) (walls, and any creature the mover cannot
 * enter), occupants (footprints no one may end on or enter) }.
 *
 * Walks the ring cell by cell and stops at the last legal cell: an occupied
 * cell stops it ("occupied"), as does a wall edge or the scene's bounds
 * ("wall"). Returns { steps, movedFeet, requested, stoppedBy }; a blocked
 * move is a result, not an error.
 */
export function planOrbit(ctx, feet, direction) {
  const { gridSize, gridFeet, start, moverFootprint = { gw: 1, gh: 1 } } = ctx;
  const path = orbitPath({ center: ctx.centerPx, start, feet, direction, gridSize, gridFeet, footprint: moverFootprint });
  return walkCells(ctx, path, feet);
}

/**
 * Walks `cells` (the planned route from `ctx.start`, in order) and stops at
 * the last legal cell: an occupied cell stops it ("occupied"), as does a wall
 * edge or the scene's bounds ("wall"). Shared by orbits and straight pushes.
 * Returns { steps, movedFeet, requested, stoppedBy }.
 */
function walkCells(ctx, cells, feet) {
  const { gridFeet, start, moverFootprint = { gw: 1, gh: 1 }, bounds = null, isBlocked = () => false, occupants = [] } = ctx;
  const steps = [];
  let stoppedBy = null;
  let spent = 0;
  let diagonals = 0;
  let prev = { gx: start.gx, gy: start.gy };
  for (const cell of cells) {
    const rect = { gx: cell.gx, gy: cell.gy, gw: moverFootprint.gw ?? 1, gh: moverFootprint.gh ?? 1 };
    if (occupants.some((o) => rectsOverlap(rect, o))) { stoppedBy = "occupied"; break; }
    const outOfBounds = bounds && (cell.gx < bounds.gx0 || cell.gy < bounds.gy0 || cell.gx > bounds.gx1 || cell.gy > bounds.gy1);
    // #1843: a forbidden zone stops a forced move at the last allowed cell, exactly as a wall does.
    if (outOfBounds || isBlocked(prev, cell) || ctx.isForbidden?.(cell, moverFootprint)) { stoppedBy = "wall"; break; }
    const next = stepCost(prev, cell, diagonals);
    spent += next.cost;
    diagonals = next.diagonalsSoFar;
    steps.push({ gx: cell.gx, gy: cell.gy });
    prev = cell;
  }
  return { steps, movedFeet: spent * gridFeet, requested: feet, stoppedBy };
}

/**
 * Plans a straight push of `feet` directly away from the source (same `ctx`
 * as planOrbit): the eight-way direction closest to the vector from the
 * source's centre to the mover's (directionAway), one cell at a time, never
 * detouring around an obstacle. A diagonal push covers fewer squares (20 ft
 * is 3 diagonal squares). Non-mutating.
 */
export function planStraightLine(ctx, feet) {
  const { gridSize, gridFeet, start, moverFootprint = { gw: 1, gh: 1 } } = ctx;
  const gw = moverFootprint.gw ?? 1;
  const gh = moverFootprint.gh ?? 1;
  const direction = directionAway(
    { x: ctx.centerPx.x / gridSize, y: ctx.centerPx.y / gridSize },
    { x: start.gx + gw / 2, y: start.gy + gh / 2 },
  );
  if (!direction) return { steps: [], movedFeet: 0, requested: feet, stoppedBy: null };
  const squares = straightMoveSquares(feet, gridFeet, direction);
  const cells = [];
  for (let i = 1; i <= squares; i += 1) cells.push({ gx: start.gx + direction.dx * i, gy: start.gy + direction.dy * i });
  return { ...walkCells(ctx, cells, feet), direction };
}

/**
 * Moves `target` `feet` clockwise or counterclockwise around `source`,
 * through the same wall and occupancy checks as pushTokenAway (the caller's
 * `deps` expose them): `deps.snap(target)` corrects an off-grid token first,
 * `deps.context(combat, source, target)` returns planOrbit's context, and
 * `deps.walk(token, steps, gridSize)` writes the hops. Returns
 * { moved (feet), requested, stoppedBy: "wall"|"occupied"|null, steps }.
 */
export async function orbitToken(combat, source, target, feet, direction, deps) {
  await deps.snap(target);
  const ctx = deps.context(combat, source, target);
  const plan = planOrbit(ctx, feet, direction);
  if (plan.steps.length) await deps.walk(target.token, plan.steps, ctx.gridSize);
  return { moved: plan.movedFeet, requested: feet, stoppedBy: plan.stoppedBy, steps: plan.steps };
}

// ---------------------------------------------------------------------------
// Straight "directly away" movement
// ---------------------------------------------------------------------------

const TAN_HALF_OCTANT = Math.tan(Math.PI / 8);

/**
 * The eight-way grid direction `{ dx, dy }` (each -1, 0 or 1) closest to the
 * vector from `from` to `to` (centres, in cells; y down), or null when they
 * coincide. "Directly away" from a source: a target level with the source
 * goes straight along the row, one at a knight's angle goes along the nearer
 * of the two axes or the diagonal. Pure.
 */
export function directionAway(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return null;
  return {
    dx: Math.abs(dx) >= Math.abs(dy) * TAN_HALF_OCTANT ? Math.sign(dx) : 0,
    dy: Math.abs(dy) >= Math.abs(dx) * TAN_HALF_OCTANT ? Math.sign(dy) : 0,
  };
}

const isDiagonal = (direction) => !!direction && direction.dx !== 0 && direction.dy !== 0;

/** PF2e movement cost, in squares, of `n` steps in one direction: a
 * diagonal run costs n + floor(n / 2) (every second diagonal counts double). */
const runCost = (n, direction) => (isDiagonal(direction) ? n + Math.floor(n / 2) : n);

/** How many squares `feet` of forced movement covers going `direction`:
 * 20 ft is 4 squares straight but only 3 diagonal squares (5 + 10 + 5). */
export function straightMoveSquares(feet, gridFeet, direction) {
  const units = Math.floor(feet / gridFeet);
  let n = units;
  while (n > 0 && runCost(n, direction) > units) n -= 1;
  return Math.max(0, n);
}

/** The feet `squares` squares cost going `direction`. */
export function straightMoveFeet(squares, direction, gridFeet) {
  return runCost(squares, direction) * gridFeet;
}

// ---------------------------------------------------------------------------
// AI direction choice
// ---------------------------------------------------------------------------

/**
 * Scoring weights for a Hurricane Blast direction. PLANNING DECISION: the
 * spec leaves the exact numbers open; these are fixed constants chosen so one
 * clearly useful displacement outweighs the small "moved at all" terms and
 * an ally displaced the same way cancels it.
 *   enemyDisplaced   an enemy moved out of melee reach of the source's allies,
 *                    out of the source's aura, or into a hazard
 *   enemyMovedRanged an enemy moved at all while the source is a ranged attacker
 *   allyDisplaced    an ally moved the same way (out of reach/aura, into a hazard)
 *   allyMoved        an ally moved at all
 */
export const AREA_MOVE_WEIGHTS = Object.freeze({ enemyDisplaced: 3, enemyMovedRanged: 1, allyDisplaced: -3, allyMoved: -1 });

const OPTION_LABELS = Object.freeze({ push: "push away", "orbit-cw": "orbit clockwise", "orbit-ccw": "orbit counterclockwise" });

/** "push away" / "orbit clockwise" / "orbit counterclockwise". */
export function areaMoveOptionLabel(option) {
  return OPTION_LABELS[option] ?? String(option);
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "Hurricane Blast: orbit clockwise, moves 3 enemies, 1 ally". */
export function areaMoveSummary(name, { option, moved }) {
  const parts = [];
  if (moved.enemies) parts.push(plural(moved.enemies, "enemy", "enemies"));
  if (moved.allies) parts.push(plural(moved.allies, "ally", "allies"));
  return `${name}: ${areaMoveOptionLabel(option)}${parts.length ? `, moves ${parts.join(", ")}` : ""}`;
}

/**
 * The destination cell of pushing `member` `feet` directly away from
 * `source`, without moving anything. `planner(source, member, feet)` is
 * dungeon-combat's non-mutating straight-push planner (the same walls and
 * occupancy checks as every forced move) returning `{ cell, steps }` or null.
 */
export function planPush({ source, member, feet, planner }) {
  const plan = planner(source, member, feet);
  return plan?.cell ?? null;
}

/** Where `option` would send `member`: its destination cell, or null when it
 * cannot move at all. Never moves a token. */
function optionDestination(option, { combat, source, member, feet, deps }) {
  if (deps.destination) return deps.destination(option, source, member);
  if (option === "push") return planPush({ source, member, feet, planner: deps.planPush });
  const plan = planOrbit(deps.context(combat, source, member), feet, option === "orbit-ccw" ? "counterclockwise" : "clockwise");
  return plan.steps.length ? plan.steps[plan.steps.length - 1] : null;
}

/**
 * Scores one direction's `moves` ([{ member, enemy, from, to }], from the
 * planner; a member whose `to` equals `from` did not move). See
 * AREA_MOVE_WEIGHTS. `deps`: adjacentToFriendly(cell, member) (within melee
 * reach of the source or one of its allies), inAura(cell, member),
 * isHazardCell(cell, member), isRangedAttacker(source).
 */
export function scoreAreaMove({ moves, source, deps }) {
  const w = AREA_MOVE_WEIGHTS;
  const ranged = !!deps.isRangedAttacker?.(source);
  let score = 0;
  for (const { member, enemy, from, to } of moves) {
    if (!to || (to.gx === from.gx && to.gy === from.gy)) continue;
    const displaced =
      (deps.adjacentToFriendly(from, member) && !deps.adjacentToFriendly(to, member)) ||
      (deps.inAura(from, member) && !deps.inAura(to, member)) ||
      !!deps.isHazardCell(to, member);
    if (enemy) score += (displaced ? w.enemyDisplaced : 0) + (ranged ? w.enemyMovedRanged : 0);
    else score += (displaced ? w.allyDisplaced : 0) + w.allyMoved;
  }
  return score;
}

/**
 * The best direction for the source to use, or `null` when none is a net
 * gain (the ability is then not offered this turn). Simulates each of
 * `options` for every member of `set` with the non-mutating planners and
 * scores it (scoreAreaMove); the first option wins a tie, so the order of
 * `options` is the tie-break. Returns `{ option, score, moved: { enemies,
 * allies } }`. `deps` adds `cellOf(member)` and `isEnemy(source, member)` to
 * scoreAreaMove's, plus either `destination(option, source, member)` or the
 * planners (`planPush`, `context`).
 */
export function chooseAreaMove({ combat, source, set, options, feet, deps }) {
  let best = null;
  for (const option of options) {
    const moves = set.map((member) => {
      const from = deps.cellOf(member);
      return { member, enemy: !!deps.isEnemy(source, member), from, to: optionDestination(option, { combat, source, member, feet, deps }) ?? from };
    });
    const score = scoreAreaMove({ moves, source, deps });
    if (score > 0 && (!best || score > best.score)) {
      const movedMoves = moves.filter((m) => m.to.gx !== m.from.gx || m.to.gy !== m.from.gy);
      best = {
        option,
        score,
        moved: { enemies: movedMoves.filter((m) => m.enemy).length, allies: movedMoves.filter((m) => !m.enemy).length },
      };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Falls and hazards after a forced move
// ---------------------------------------------------------------------------

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * PF2e falling (Player Core, "Falling"; the GM screen's rules text): more
 * than 5 feet is bludgeoning damage equal to half the distance fallen, and a
 * creature that takes any damage lands Prone. Pure.
 *
 * #2592: `reduction` shortens the fall first (Cat Fall, a water landing: they add), never below 0;
 * `landsOnFeet` (a legendary Acrobat's Cat Fall) takes no damage and is not Prone at any distance.
 * With no second argument the result is exactly the unreduced one.
 */
export function fallDamage(feet, { reduction = 0, landsOnFeet = false } = {}) {
  const effective = Math.max(0, feet - (Number.isFinite(reduction) ? reduction : 0));
  const damage = !landsOnFeet && effective > 5 ? Math.floor(effective / 2) : 0;
  return { formula: damage > 0 ? String(damage) : null, damage, damageType: "bludgeoning", prone: damage > 0 };
}

/**
 * #2592: the head of a fall note, "falls 30 ft", plus ", treated as 20 ft by Cat Fall" or " but lands on its
 * feet (Cat Fall)" when the adjustment changed what a fall of `feet` would have done. Pure.
 */
export function fallPhrase(feet, adjust) {
  const base = `falls ${feet} ft`;
  if (!adjust || (!adjust.reduction && !adjust.landsOnFeet)) return base;
  if (fallDamage(feet).damage === 0) return base;
  if (adjust.landsOnFeet) return `${base} but lands on its feet (Cat Fall)`;
  const sources = Array.isArray(adjust.sources) && adjust.sources.length ? adjust.sources : ["Cat Fall"]; // #4243: each source of the reduction is named
  return `${base}, treated as ${Math.max(0, feet - adjust.reduction)} ft by ${sources.join(" and ")}`;
}

/**
 * After any forced move: what the creature's path and landing cell trigger.
 * `steps` is the cells it was moved through, in order (empty when it did not
 * move: nothing happens). `deps`:
 *   dropOffs(scene) -> [{ gx, gy, feet }]   cells the scene marks as descents
 *     (scene flag `pf2e-dungeon-crawl.dropOffs`; no generator emits it yet);
 *   isHazardousCell(cell, target)           a Region the scene flags hazardous;
 *   untriggeredTrapsAt(cell) -> [name]      untriggered #753 trap footprints;
 *   isPartyActor(actor)                     party tokens already trigger traps
 *     through the movement hook (trap-combat.mjs handleTrapTokenMove, on every
 *     displace hop), so only a non-party creature is reported;
 *   fallReduction(target) -> { reduction, landsOnFeet } | undefined   (#2592) the faller's Cat Fall
 *     adjustment, passed to fallDamage; absent or throwing means a normal fall;
 *   landingReduction(target, cell, feet) -> number   (#4243) the water landing's 20 ft, added to Cat Fall's;
 *     absent, throwing or not a positive number means 0 from that source;
 *   applyFall(target, fall, { feet, cell }) applies the damage and Prone.
 * Failures are logged and reported as a note and never undo the move.
 * Returns the notes (GM-facing lines), `[]` for plain movement.
 */
export async function resolveForcedMoveHazards(combat, target, steps, deps) {
  const notes = [];
  if (!steps?.length) return notes;
  const name = target?.name ?? "A creature";
  // Drop-offs: the first descent on the path is the one that matters.
  try {
    const dropOffs = deps.dropOffs?.(combat?.scene) ?? [];
    const hit = steps.map((cell) => dropOffs.find((d) => d.gx === cell.gx && d.gy === cell.gy)).find(Boolean);
    if (hit) {
      let adjust;
      try {
        adjust = deps.fallReduction?.(target);
      } catch (err) {
        console.error(`${MODULE_ID} | #2592: reading ${name}'s Cat Fall failed:`, err?.message ?? err);
      }
      let water = 0; // #4243: a water landing shortens the fall by 20 ft and adds to Cat Fall's reduction (a forced move is never a dive)
      try {
        const w = deps.landingReduction?.(target, { gx: hit.gx, gy: hit.gy }, hit.feet);
        if (Number.isFinite(w) && w > 0) water = w;
      } catch (err) {
        console.error(`${MODULE_ID} | #4243: reading ${name}'s water landing failed:`, err?.message ?? err);
      }
      if (water) {
        const cat = Number.isFinite(adjust?.reduction) && adjust.reduction > 0 ? adjust.reduction : 0;
        adjust = { ...(adjust ?? {}), reduction: cat + water, landsOnFeet: !!adjust?.landsOnFeet, sources: [...(cat ? ["Cat Fall"] : []), "the water landing"] };
      }
      const fall = fallDamage(hit.feet, adjust);
      const phrase = fallPhrase(hit.feet, adjust);
      if (!fall.damage) {
        notes.push(`${name} ${phrase}: no damage.`);
      } else {
        try {
          await deps.applyFall(target, fall, { feet: hit.feet, cell: { gx: hit.gx, gy: hit.gy } });
          notes.push(`${name} ${phrase}: ${fall.damage} bludgeoning damage and lands Prone.`);
        } catch (err) {
          console.error(`${MODULE_ID} | #1104: applying ${name}'s fall failed:`, err?.message ?? err);
          notes.push(`${name} ${phrase} ( ${fall.damage} bludgeoning damage and Prone ) -- resolve by hand.`);
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: reading the scene's drop-offs failed:`, err?.message ?? err);
  }
  // Hazardous terrain regions: their own behaviours fire from the token move
  // itself; the GM is told.
  try {
    if (steps.some((cell) => deps.isHazardousCell?.(cell, target))) notes.push(`${name} was moved into a hazardous region.`);
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: checking hazardous regions failed:`, err?.message ?? err);
  }
  // Traps.
  try {
    if (!deps.isPartyActor?.(target?.actor)) {
      const names = new Set(steps.flatMap((cell) => deps.untriggeredTrapsAt?.(cell, target) ?? []));
      for (const trap of names) notes.push(`${name} was moved over ${trap}; the module triggers traps for party tokens only -- resolve it by hand if it should go off.`);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: checking traps failed:`, err?.message ?? err);
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Executing Hurricane Blast
// ---------------------------------------------------------------------------

/** The concrete forced-move effect for the source's chosen `option`. */
function moveEffectFor(option, feet) {
  if (option === "push") return { kind: "forcedMove", op: "push", feet, directionFrom: "source", straight: true };
  return { kind: "forcedMove", op: "orbit", direction: option === "orbit-ccw" ? "counterclockwise" : "clockwise", feet };
}

/** #4431: a troop segment result carries its segment token id. */
const segIdOf = (t) => (t?.segmentTokenId != null ? { segmentTokenId: t.segmentTokenId } : {});

/**
 * Executes one Hurricane Blast with the direction the candidate carries:
 * refuses (action unspent) when the once-per-round use is gone, the option is
 * not one of the ability's, or nobody is in the aura; otherwise spends the use,
 * posts the ability card, and for each creature in the aura -- independently,
 * one failure never stops the others -- rolls its save: success none, failure
 * the move, critical failure the move and the entry's rider (Prone for the
 * Djinni). The move is applied before the rider. Returns { performed, results,
 * gmNote } (the npcAbility result shape the turn card reads).
 *
 * `deps`: findItem(combatant, itemId), parse(item), affectedSet(combat,
 * combatant, descriptor) -> { members, notes }, rollSave(combatant, target,
 * item, descriptor) -> degree | null, applyDegree(combat, combatant, item,
 * target, degree, { dc }) -> text, spendUse(item), postCard(item),
 * whisper(html). The once-per-round limit is the item's own frequency counter,
 * which PF2e itself refreshes at the creature's turn start.
 */
export async function executeAreaMove(combat, combatant, candidate, deps) {
  const item = deps.findItem(combatant, candidate.itemId);
  const descriptor = item ? deps.parse(item) : null;
  if (descriptor?.family !== "areaMove" || descriptor.areaMove?.kind !== "hurricaneBlast") return { performed: false };
  const { areaMove } = descriptor;
  if (!areaMove.choice.includes(candidate.option)) return { performed: false };
  if (descriptor.frequency && !(descriptor.frequency.value > 0)) {
    await deps.whisper(`<p>${item.name}: already used this round (once per round); it is available again at the start of ${combatant.name}'s next turn.</p>`);
    return { performed: false };
  }
  const { members, notes } = deps.affectedSet(combat, combatant, descriptor);
  if (!members.length) return { performed: false };

  await deps.spendUse(item);
  try {
    await deps.postCard(item);
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: posting ${item.name} failed:`, err?.message ?? err);
  }

  const move = moveEffectFor(candidate.option, areaMove.feet);
  // #2587: the push or pull is forced movement, so the targets' saves carry the roll option (Mountain Stance's +2 reads it).
  const forcedMoveDescriptor = { ...descriptor, rollOptions: [...new Set([...(descriptor.rollOptions ?? []), "forced-movement"])] };
  const results = [];
  // #4431: every save first, then the pushes: a troop segment that is itself moved is marked forced so the troop cohesion step does not drag it a second time
  const rolled = [];
  for (const target of members) {
    try {
      rolled.push({ target, outcome: await deps.rollSave(combatant, target, item, forcedMoveDescriptor) });
    } catch (err) {
      console.error(`${MODULE_ID} | #1104: ${item.name} on ${target?.name ?? target?.id} failed:`, err?.message ?? err);
      rolled.push({ target, failed: true });
    }
  }
  const movedSegmentIds = rolled
    .filter((r) => !r.failed && r.outcome && descriptor.degrees[r.outcome] && !descriptor.degrees[r.outcome].none && r.target?.segmentTokenId != null)
    .map((r) => r.target.segmentTokenId);
  markForced(movedSegmentIds);
  try {
    for (const { target, outcome, failed } of rolled) {
      try {
        if (failed) {
          results.push({ targetId: target.id, text: "could not be resolved -- resolve by hand" });
          continue;
        }
        if (!outcome) {
          results.push({ targetId: target.id, text: "no save result -- resolve by hand" });
          continue;
        }
        const degree = descriptor.degrees[outcome];
        if (!degree || degree.none) {
          results.push({ targetId: target.id, ...segIdOf(target), outcome, applied: "avoids being moved" });
          continue;
        }
        const effects = (degree.effects ?? []).map((e) => (e.kind === "forcedMove" && e.op === "areaChoice" ? { ...move, feet: e.feet ?? move.feet } : e));
        const parts = [await deps.applyDegree(combat, combatant, item, target, { ...degree, conditions: [], penalties: [], effects }, { dc: descriptor.dc })];
        if (degree.conditions?.length) {
          parts.push(await deps.applyDegree(combat, combatant, item, target, { ...degree, effects: [], penalties: [] }, { dc: descriptor.dc }));
        }
        results.push({ targetId: target.id, ...segIdOf(target), outcome, applied: parts.filter(Boolean).join(", ") });
      } catch (err) {
        console.error(`${MODULE_ID} | #1104: ${item.name} on ${target?.name ?? target?.id} failed:`, err?.message ?? err);
        results.push({ targetId: target.id, text: "could not be resolved -- resolve by hand" });
      }
    }
  } finally {
    clearForced(movedSegmentIds);
  }
  const gmLines = [`${descriptor.save} DC ${descriptor.dc}`, `${areaMoveOptionLabel(candidate.option)}, ${areaMove.feet} ft`, ...notes];
  return { performed: true, results, gmNote: gmLines.join("\n") };
}

// ---------------------------------------------------------------------------
// Solidify Mist: a following difficult-terrain zone and one Immobilized creature
// ---------------------------------------------------------------------------

/** The token flag holding the Immobilized-by-mist record: `{ zoneRegionId,
 * escapeDC, sourceId, endsWhen }`. */
export const SOLIDIFY_MARKER = "solidifyMistHold";

/**
 * Executes Solidify Mist: (1) the aura becomes difficult terrain -- a
 * source-following zone -- until the start of the source's next turn; if the
 * zone cannot be created the action is NOT spent, no save is rolled and the GM
 * is told. (2) The source thickens the mist around ONE creature in the cloud
 * that is Medium or smaller; the executor picks the nearest such enemy (ties
 * by id), who rolls the save; on a failure or critical failure it is
 * Immobilized until it Escapes or is no longer in the cloud. No qualifying
 * creature leaves the zone alone (the action is still spent).
 *
 * `deps`: findItem, parse, createZone(item, spec) -> { regionId } (throws),
 * enemiesInZone(combat, combatant, radiusFeet) -> [{ member, distanceFeet }],
 * rollSave, applyDegree, markTarget(target, marker), spendUse, postCard, whisper.
 * Returns { performed, results, gmNote }.
 */
export async function executeSolidifyMist(combat, combatant, candidate, deps) {
  const item = deps.findItem(combatant, candidate.itemId);
  const descriptor = item ? deps.parse(item) : null;
  if (descriptor?.family !== "areaMove" || descriptor.areaMove?.kind !== "solidifyMist") return { performed: false };
  if (descriptor.frequency && !(descriptor.frequency.value > 0)) return { performed: false };
  const { zone, singleTargetSave } = descriptor.areaMove;

  let regionId;
  try {
    ({ regionId } = await deps.createZone(item, zone));
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: ${item.name} zone failed:`, err?.message ?? err);
    await deps.whisper(`<p>${item.name}: the difficult-terrain zone could not be created, so the action was not spent; resolve it by hand.</p>`);
    return { performed: false };
  }

  await deps.spendUse(item);
  try {
    await deps.postCard(item);
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: posting ${item.name} failed:`, err?.message ?? err);
  }

  const limit = sizeRank(singleTargetSave.maxSize);
  const pick = deps
    .enemiesInZone(combat, combatant, zone.distanceFeet)
    .filter(({ member }) => {
      const rank = sizeRank(actorSizeOf(member.actor));
      return rank >= 0 && rank <= limit;
    })
    .sort((a, b) => a.distanceFeet - b.distanceFeet || String(a.member.id).localeCompare(String(b.member.id)))[0];

  const results = [];
  const gmLines = [`${descriptor.save} DC ${descriptor.dc}; difficult terrain until the start of ${combatant.name}'s next turn`];
  if (pick) {
    const target = pick.member;
    try {
      const outcome = await deps.rollSave(combatant, target, item, descriptor);
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result -- resolve by hand" });
      } else {
        const degree = descriptor.degrees[outcome];
        if (!degree || degree.none) {
          results.push({ targetId: target.id, outcome, applied: "not held" });
        } else {
          const applied = await deps.applyDegree(combat, combatant, item, target, degree, { dc: descriptor.dc });
          // Only a clean Immobilized is bound to the mist: one that was
          // negated, already present or failed to apply must not be removed by
          // the mist's endings.
          if (String(applied).split(", ").includes("immobilized")) {
            await deps.markTarget(target, {
              zoneRegionId: regionId,
              escapeDC: descriptor.dc,
              sourceId: combatant.id,
              endsWhen: [...singleTargetSave.immobilized.endsWhen],
            });
          }
          results.push({ targetId: target.id, outcome, applied });
        }
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1104: ${item.name} on ${target?.name ?? target?.id} failed:`, err?.message ?? err);
      results.push({ targetId: target.id, text: "could not be resolved -- resolve by hand" });
    }
  } else {
    gmLines.push("no Medium or smaller enemy in the cloud; the zone alone was created");
  }
  return { performed: true, results, gmNote: gmLines.join("\n") };
}

/**
 * A token that moved: if it carries a mist marker and its new position is
 * outside the zone (or the zone is gone) it is freed. `deps`: markerOf(token),
 * zoneRegion(scene, regionId), insideZone(region, tokenDoc, changes), free(token, marker).
 */
export async function freeIfLeftZone(tokenDoc, changes, deps) {
  if (changes?.x === undefined && changes?.y === undefined) return false;
  const marker = deps.markerOf(tokenDoc);
  if (!marker) return false;
  if (!endsOnLeaving(marker)) return false; // #3718: a hold that ends with its Region or an Escape (the roots) is not undone by being moved out
  const region = deps.zoneRegion(tokenDoc.parent, marker.zoneRegionId);
  if (region && deps.insideZone(region, tokenDoc, changes)) return false;
  await deps.free(tokenDoc, marker);
  return true;
}

/** #3718: whether a hold ends when its creature is outside the Region: the mist's does (`endsWhen` has "leavesZone"), and so does a marker written before
 * `endsWhen` existed; the roots' (`["escape", "zoneEnds"]`) does not. */
const endsOnLeaving = (marker) => !Array.isArray(marker?.endsWhen) || marker.endsWhen.includes("leavesZone");

/** Frees every token of `scene` marked with `regionId` (the zone expired or
 * was removed). Returns how many were freed. */
export async function freeTokensOfZone(scene, regionId, deps) {
  let n = 0;
  for (const token of Array.from(scene?.tokens?.contents ?? scene?.tokens ?? [])) {
    const marker = deps.markerOf(token);
    if (marker?.zoneRegionId !== regionId) continue;
    try {
      await deps.free(token, marker);
      n++;
    } catch (err) {
      console.error(`${MODULE_ID} | #1104: freeing ${token?.name ?? token?.id} from the mist failed:`, err?.message ?? err);
    }
  }
  return n;
}

/** The Escape candidate for a creature held by the mist: an array of one, or
 * none without the marker. */
export function escapeMistCandidates(combatant, deps) {
  const marker = deps.markerOf(combatant);
  if (!marker) return [];
  const subject = holdSubjectOf(marker);
  return [{ type: "escapeMist", slug: "escape-the-mist", name: `Escape ${subject}`, cost: 1, dc: marker.escapeDC, summary: `Escape ${subject} (Athletics or Acrobatics vs DC ${marker.escapeDC})` }];
}

/** #3718: what holds the creature, from its marker's `subject` ("the roots"); the mist's marker names none, so it reads "the mist". */
const holdSubjectOf = (marker) => (typeof marker?.subject === "string" && marker.subject.trim() ? marker.subject.trim() : "the mist");

/** Escape: the better of Athletics and Acrobatics against the marker's DC
 * (PF2e Escape allows unarmed attack, Acrobatics or Athletics; unarmed is not
 * modelled). `deps`: markerOf, rollSkill(combatant, slug, dc) -> degree, free(combatant, marker), blockEscape(combatant)? (#2968, called on a critical failure). */
export async function executeEscapeMist(combatant, deps, { subject = undefined, mapIncrement = 0 } = {}) {
  const marker = deps.markerOf(combatant);
  if (!marker) return { performed: false };
  subject ??= holdSubjectOf(marker); // #3718: an explicit subject (a rune, a web, a swallower) wins; else the marker's, else "the mist"
  const mod = (s) => Number(s?.mod ?? s?.check?.mod ?? 0);
  const skills = ["athletics", "acrobatics"].map((slug) => ({ slug, stat: combatant.actor?.skills?.[slug] })).filter((s) => s.stat);
  // #2968: Escape's default statistic is the unarmed attack modifier; the best of it, Acrobatics and Athletics rolls (a tie goes to a skill).
  const unarmed = bestUnarmedStrike(combatant.actor);
  if (unarmed) skills.push({ slug: "unarmed", stat: { mod: unarmed.modifier } });
  skills.sort((a, b) => mod(b.stat) - mod(a.stat));
  const best = skills[0];
  if (!best) return { performed: true, freed: false, attacks: 1, text: `${combatant.name} has no Athletics or Acrobatics to Escape with; still Immobilized.` };
  let outcome = null;
  try {
    const map = escapeMapModifiers(mapIncrement); // #3161: Escape has the attack trait; no 4th argument at the first attack
    outcome = await (map.length ? deps.rollSkill(combatant, best.slug, marker.escapeDC, map) : deps.rollSkill(combatant, best.slug, marker.escapeDC));
  } catch (err) {
    console.error(`${MODULE_ID} | #1104: the Escape roll failed:`, err?.message ?? err);
  }
  if (outcome === "success" || outcome === "criticalSuccess") {
    await deps.free(combatant, marker);
    return { performed: true, freed: true, attacks: 1, text: `Escapes ${subject} (${best.slug} vs DC ${marker.escapeDC}, ${outcome}).` };
  }
  // #2968: "Critical Failure: ... you can't attempt to Escape again until your next turn" -- the caller's deps records the bar.
  if (outcome === "criticalFailure") {
    try { await deps.blockEscape?.(combatant); } catch (err) { console.error(`${MODULE_ID} | #2968: recording the Escape bar failed:`, err?.message ?? err); }
  }
  return { performed: true, freed: false, attacks: 1, text: `Fails to Escape (${best.slug} vs DC ${marker.escapeDC}, ${outcome ?? "no result"}); still Immobilized.` };
}

/** #1611: the Escape candidate for a creature held by an Entangling Rune
 * (same marker shape as the mist's; the DC is the rune's save DC). */
export function escapeRuneCandidates(combatant, deps) {
  const marker = deps.markerOf(combatant);
  if (!marker) return [];
  return [{ type: "escapeRune", slug: "escape-the-rune", name: "Escape the rune", cost: 1, dc: marker.escapeDC, summary: `Escape the rune (Athletics or Acrobatics vs DC ${marker.escapeDC})` }];
}

/** #1611: Escape from a rune: the mist's Escape roll, reported as the rune. */
export const executeEscapeRune = (combatant, deps, opts = {}) => executeEscapeMist(combatant, deps, { ...opts, subject: "the rune" });

/**
 * GM-client hooks that end the mist's hold (#1104): a held token that moves out
 * of the cloud is freed; the cloud moving with its source can leave one outside
 * it; and the cloud's Region being removed (expiry at the source's next turn,
 * the source defeated or its token deleted, combat end) frees everyone it held.
 */
export function registerAreaMoveHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM) {
  const deps = {
    markerOf: (t) => (t?.document ?? t)?.getFlag?.(MODULE_ID, SOLIDIFY_MARKER) ?? null,
    zoneRegion: (scene, id) => scene?.regions?.get?.(id) ?? null,
    insideZone: (region, tokenDoc, changes) => {
      const grid = tokenDoc.parent?.grid?.size ?? 100;
      const point = {
        x: (changes?.x ?? tokenDoc.x) + ((tokenDoc.width ?? 1) * grid) / 2,
        y: (changes?.y ?? tokenDoc.y) + ((tokenDoc.height ?? 1) * grid) / 2,
        elevation: changes?.elevation ?? tokenDoc.elevation ?? 0,
      };
      return !!region.testPoint?.(point);
    },
    free: async (tokenDoc) => {
      await tokenDoc.actor?.decreaseCondition?.("immobilized", { forceRemove: true });
      await tokenDoc.unsetFlag?.(MODULE_ID, SOLIDIFY_MARKER);
    },
  };
  const guarded = (label, fn) => async (...args) => {
    if (!isActiveGM()) return;
    try {
      await fn(...args);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1104: ${label} failed:`, err?.message);
    }
  };
  Hooks.on("updateToken", guarded("leaves-the-mist check", (tokenDoc, changes) => freeIfLeftZone(tokenDoc, changes, deps)));
  Hooks.on("updateRegion", guarded("mist re-check", async (region) => {
    const scene = region.parent;
    for (const token of Array.from(scene?.tokens?.contents ?? [])) {
      const marker = deps.markerOf(token);
      if (marker?.zoneRegionId === region.id && endsOnLeaving(marker) && !deps.insideZone(region, token, {})) await deps.free(token, marker);
    }
  }));
  Hooks.on("deleteRegion", guarded("mist release", (region) => freeTokensOfZone(region.parent, region.id, deps)));
}
