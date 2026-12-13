/**
 * #1424: the pure light + visibility model. No Foundry globals and no
 * Foundry-dependent imports: `light-adapter.mjs` reads the scene and feeds
 * this plain data; dungeon-combat.mjs and agent-candidates.mjs consume it.
 *
 * Rules (read from the installed pf2e packs, not memory):
 *  - Player Core p.432 "Light" (gm-screen journal): "In bright light ...
 *    creatures and objects can be observed clearly by anyone with average
 *    vision or better. Areas in shadow or lit by weak light sources are in dim
 *    light. Creatures and objects in dim light have the Concealed condition,
 *    unless the seeker has darkvision or low-light vision, or a precise sense
 *    other than vision. A creature or object within darkness is Hidden or
 *    undetected unless the seeker has darkvision or a precise sense other than
 *    vision. A creature without darkvision or another means of perceiving in
 *    darkness has the Blinded condition while in darkness, though it might be
 *    able to see illuminated areas beyond the darkness. If a creature can see
 *    into an illuminated area, it can observe creatures within that
 *    illuminated area normally."
 *  - Darkness (2nd rank, darkness trait): "prevents light from penetrating or
 *    emanating within the area. Light does not enter the area and any
 *    non-magical light sources ... do not emanate any light while inside the
 *    area ... This also suppresses magical light of your darkness spell's rank
 *    or lower. Light can't pass through, so creatures in the area can't see
 *    outside." Heightened (4th): "Even creatures with darkvision (but not
 *    greater darkvision) can barely see through the darkness. They treat
 *    targets seen through the darkness as Concealed."
 *  - Greater darkvision: "can see through even forms of magical darkness";
 *    low-light vision "ignores the Concealed condition due to dim light".
 *  - Concealed: DC 5 flat check; Hidden: DC 11 (see `flatCheckDcFor`).
 *
 * Deviation from the plan, recorded in the PR: the plan said an observer in
 * darkness with no way to see reads EVERY target hidden. Player Core says it is
 * blinded in darkness "though it might be able to see illuminated areas
 * beyond" and "can observe creatures within that illuminated area normally", so
 * outside MAGICAL darkness (where the Darkness spell says creatures inside
 * cannot see outside) such an observer still sees lit targets by the normal
 * target-light rules; only inside magical darkness is every target hidden.
 */

/** #1459 will feed the scene's `environment.darknessLevel` into this baseline. */
export const BASELINE_THRESHOLDS = { dark: 0.75, dim: 0.25 };

/** Darkness (and other darkness spells) heightened to this rank or higher
 * defeats ordinary darkvision (targets read concealed); greater darkvision is
 * never defeated. Darkness spell, "Heightened (4th)". */
export const DARKVISION_DEFEATED_RANK = 4;

const LEVEL_ORDER = { dark: 0, dim: 1, bright: 2 };

/** Scene darkness (0..1) -> the baseline light level. */
export function baselineLevel(darkness) {
  const d = Number(darkness);
  if (!Number.isFinite(d)) return "bright";
  if (d >= BASELINE_THRESHOLDS.dark) return "dark";
  if (d >= BASELINE_THRESHOLDS.dim) return "dim";
  return "bright";
}

/**
 * The module's own flags on an ambient light: `{ magical, rank }`. No flags,
 * a non-boolean `magical` or anything malformed is non-magical; an invalid
 * rank is `null` (treated as the lowest rank).
 */
export function normalizeLightFlags(flags) {
  if (!flags || typeof flags !== "object" || flags.magical !== true) return { magical: false, rank: null };
  return { magical: true, rank: normalizeRank(flags.rank) };
}

/** A usable rank: a whole number >= 0 (numeric strings accepted), else `null`. */
export function normalizeRank(rank) {
  if (rank === null || rank === undefined || rank === "" || typeof rank === "boolean") return null;
  const n = Number(rank);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

const rankValue = (rank) => (Number.isFinite(rank) ? rank : -1); // null = lowest

function distanceTo(source, point) {
  const c = source.center;
  if (!c || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
  return Math.hypot(point.x - c.x, point.y - c.y);
}

/** Dim/bright coverage of a light source at `point`: "bright" | "dim" | null. */
function lightCoverage(source, point) {
  const d = distanceTo(source, point);
  const bright = Number(source.brightRadius);
  const dim = Number(source.dimRadius);
  if (d === null || !Number.isFinite(bright) || !Number.isFinite(dim) || bright < 0 || dim < 0) return null;
  if (d <= bright && bright > 0) return "bright";
  if (d <= Math.max(bright, dim) && Math.max(bright, dim) > 0) return "dim";
  return null;
}

/** Whether a darkness source covers `point` (a region predicate or a circle;
 * a darkness disc is fully dark out to its outer radius). */
function darknessCovers(source, point) {
  if (typeof source.contains === "function") return Boolean(source.contains(point));
  const d = distanceTo(source, point);
  const radius = Math.max(Number(source.brightRadius) || 0, Number(source.dimRadius) || 0);
  return d !== null && radius > 0 && d <= radius;
}

/**
 * How bright is `point` (`{x, y}`, same units as the sources' radii)?
 * `sources`: `{ kind: "baseline", darkness }` | `{ kind: "light", center,
 * brightRadius, dimRadius, magical, rank }` | `{ kind: "darkness", center,
 * brightRadius, dimRadius, magical, rank }` (or `contains(point)` instead of a
 * circle). Returns `{ level: "bright"|"dim"|"dark", magical, rank }` where
 * magical/rank describe what produced the level. Uninterpretable sources are
 * skipped; never throws.
 *
 * Combination (see the header): the brightest applicable light wins; magical
 * darkness suppresses every non-magical light and every magical light of rank
 * <= its own (a light with no rank is the lowest); non-magical darkness is
 * overcome by any light; with no darkness the scene baseline is one more
 * light level to beat; in darkness the baseline does not light anything.
 */
export function lightAt(sources, point) {
  const none = { level: "bright", magical: false, rank: null };
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return none;
  let baseline = "bright";
  const lights = [];
  const dark = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    try {
      if (!source || typeof source !== "object") continue;
      if (source.kind === "baseline") {
        baseline = baselineLevel(source.darkness);
      } else if (source.kind === "light") {
        const level = lightCoverage(source, point);
        if (level) lights.push({ level, magical: source.magical === true, rank: normalizeRank(source.rank) });
      } else if (source.kind === "darkness") {
        if (darknessCovers(source, point)) dark.push({ magical: source.magical === true, rank: normalizeRank(source.rank) });
      }
    } catch {
      // an uninterpretable source never breaks the others
    }
  }

  const magicalDark = dark.filter((d) => d.magical);
  const topDarkRank = magicalDark.reduce((m, d) => Math.max(m, rankValue(d.rank)), -1);
  const shining = magicalDark.length
    ? lights.filter((l) => l.magical && rankValue(l.rank) > topDarkRank)
    : lights;
  const best = shining.reduce((b, l) => (!b || LEVEL_ORDER[l.level] > LEVEL_ORDER[b.level] ? l : b), null);

  if (magicalDark.length) {
    if (best) return { level: best.level, magical: true, rank: best.rank };
    const ranks = magicalDark.map((d) => d.rank).filter((r) => r !== null);
    return { level: "dark", magical: true, rank: ranks.length ? Math.max(...ranks) : null };
  }
  if (dark.length) {
    return best ? { level: best.level, magical: best.magical, rank: best.rank } : { level: "dark", magical: false, rank: null };
  }
  if (best && LEVEL_ORDER[best.level] >= LEVEL_ORDER[baseline]) {
    return { level: best.level, magical: best.magical, rank: best.rank };
  }
  return { level: baseline, magical: false, rank: null };
}

const SEVERITY = { clear: 0, concealed: 1, hidden: 2 };
const worse = (a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a);

/** The more severe of two visibilities; a null/unknown one is ignored. */
export function worseVisibility(a, b) {
  if (!(b in SEVERITY)) return a;
  if (!(a in SEVERITY)) return b;
  return worse(a, b);
}

/**
 * #1774: what obscuring clouds (Ink Cloud) make of a target, or `null` when
 * they change nothing. `observerClouds` / `targetClouds` are
 * `[{ regionId, blocksSight }]` from `obscuringCloudsAt`. An observer with a
 * precise non-visual sense is unaffected. An observer inside a cloud that
 * blocks sight sees everything as "hidden"; a target inside any cloud the
 * observer is not also in reads "hidden" ("Undetected" is the cloud's own
 * wording; the model has no undetected state, so hidden is the recorded
 * approximation). Overlapping clouds do not stack.
 */
export function obscuringVisibility({ observerPreciseNonVisual = false, observerClouds = [], targetClouds = [] } = {}) {
  if (observerPreciseNonVisual) return null;
  if (observerClouds.some((c) => c.blocksSight)) return "hidden";
  if (!targetClouds.length) return null;
  const shared = new Set(observerClouds.map((c) => c.regionId));
  return targetClouds.some((c) => shared.has(c.regionId)) ? null : "hidden";
}

/**
 * #1965: mutual concealment (Sanguine Rain: "all creatures in the area are
 * Concealed from one another"). `observerZones` / `targetZones` are
 * `[{ regionId }]` from `concealingZonesAt`. "concealed" when observer and
 * target share a zone; a creature outside sees inside normally, so only
 * same-zone pairs count. An observer with a precise non-visual sense is
 * unaffected.
 */
export function mutualConcealment({ observerPreciseNonVisual = false, observerZones = [], targetZones = [] } = {}) {
  if (observerPreciseNonVisual) return null;
  const shared = new Set(observerZones.map((z) => z.regionId));
  return targetZones.some((z) => shared.has(z.regionId)) ? "concealed" : null;
}

const darkvisionDefeatedBy = (light) =>
  Boolean(light?.magical) && Number.isFinite(light.rank) && light.rank >= DARKVISION_DEFEATED_RANK;

/**
 * What `observer` makes of a target, per observer (never a token condition):
 * "clear" | "concealed" | "hidden". `observerSenses` is `sensesOf(actor)`;
 * `observerLight` / `targetLight` are `lightAt` results. Missing inputs read
 * as clear. See the header for the rules and the one recorded deviation.
 */
export function visibilityOf({ observerSenses, observerLight, targetLight } = {}) {
  const s = observerSenses ?? {};
  const greater = Boolean(s.greaterDarkvision);
  const dv = Boolean(s.darkvision) || greater;
  const precise = Boolean(s.preciseNonVisual);
  const lowLight = Boolean(s.lowLight) || dv;
  const canSeeInDark = dv || precise;
  const observerDark = observerLight?.level === "dark";

  // Darkness spell: light can't pass through, so a creature inside magical
  // darkness that cannot see in the dark cannot see outside it either.
  if (observerDark && !canSeeInDark && observerLight.magical) return "hidden";

  let result = "clear";
  if (targetLight?.level === "dark") {
    if (precise || greater) result = "clear";
    else if (dv) result = darkvisionDefeatedBy(targetLight) ? "concealed" : "clear";
    else result = "hidden";
  } else if (targetLight?.level === "dim") {
    result = precise || lowLight ? "clear" : "concealed";
  }
  // "They treat targets seen through the darkness as Concealed": darkvision
  // alone, looking out of a darkness it cannot fully see through.
  if (observerDark && dv && !greater && !precise && darkvisionDefeatedBy(observerLight)) {
    result = worse(result, "concealed");
  }
  return result;
}

/** Senses that are vision (precise, but not "a precise sense other than vision"). */
const VISUAL_SENSES = new Set([
  "darkvision",
  "greater-darkvision",
  "low-light-vision",
  "see-invisibility",
  "infrared-vision",
  "truesight",
]);
/** The pf2e system's default acuity for senses that do not store one (Xr in pf2e.mjs 8.5.0). */
const DEFAULT_PRECISE = new Set(["echolocation", "darkvision", "greater-darkvision", "infrared-vision", "low-light-vision", "see-invisibility", "truesight"]);

/**
 * `{ darkvision, greaterDarkvision, lowLight, preciseNonVisual }` from
 * `actor.system.perception.senses` (an array of `{ type, acuity?, range? }`
 * or a Collection-like). Greater darkvision implies darkvision, and
 * darkvision implies low-light vision (pf2e's own `condenseSenses`). A
 * missing or odd shape is all false.
 */
export function sensesOf(actor) {
  const out = { darkvision: false, greaterDarkvision: false, lowLight: false, preciseNonVisual: false };
  try {
    const raw = actor?.system?.perception?.senses;
    const list = Array.isArray(raw) ? raw : raw && typeof raw.values === "function" ? Array.from(raw.values()) : [];
    for (const sense of list) {
      const type = sense?.type ?? sense?.slug;
      if (typeof type !== "string") continue;
      if (type === "greater-darkvision") out.greaterDarkvision = true;
      else if (type === "darkvision") out.darkvision = true;
      else if (type === "low-light-vision") out.lowLight = true;
      const acuity = sense.acuity ?? (DEFAULT_PRECISE.has(type) ? "precise" : null);
      if (acuity === "precise" && !VISUAL_SENSES.has(type)) out.preciseNonVisual = true;
    }
  } catch {
    // an odd shape is all false
  }
  if (out.greaterDarkvision) out.darkvision = true;
  if (out.darkvision) out.lowLight = true;
  return out;
}

/** The flat-check DC a module-run attack must beat against a target of this
 * visibility: concealed 5, hidden 11 (Concealed / Hidden conditions: "must
 * succeed at a DC 5 / DC 11 flat check when targeting you with an attack,
 * spell, or other effect"; area effects are not subject to it), else none. */
export function flatCheckDcFor(visibility) {
  if (visibility === "concealed") return 5;
  if (visibility === "hidden") return 11;
  return null;
}
