/**
 * #986: pure helpers for the NPC Trample ability (no Foundry API surface).
 *
 * Trample (Bestiary glossary, PF2E.NPC.Abilities.Glossary.Trample): "The
 * monster Strides up to double its Speed and can move through the spaces of
 * creatures of the listed size, Trampling each creature whose space it
 * enters. The monster can attempt to Trample the same creature only once in
 * a single use of Trample. The monster deals the damage of the listed
 * Strike, but trampled creatures can attempt a basic Reflex save at the
 * listed DC (no damage on a critical success, half damage on a success,
 * double damage on a critical failure)."
 *
 * The ability item itself is only `<size> or smaller, <limb>,
 * @Check[reflex|dc:N|basic]` plus the glossary token (optionally with a
 * trailing " save"). Anything else (an extra rider such as "Stride up to
 * triple its Speed", a Swim variant, a prone damage bonus) is not parsed:
 * the ability is simply not offered.
 */

/** PF2e size ordering, smallest first. */
export const SIZE_ORDER = Object.freeze(["tiny", "sm", "med", "lg", "huge", "grg"]);

export const SIZE_WORDS = Object.freeze({
  tiny: "tiny",
  small: "sm",
  medium: "med",
  large: "lg",
  huge: "huge",
  gargantuan: "grg",
});

/** Whether a creature of `candidateSize` is `maxSize` or smaller. */
export function sizeAtMost(candidateSize, maxSize) {
  const a = SIZE_ORDER.indexOf(candidateSize);
  const b = SIZE_ORDER.indexOf(maxSize);
  if (a < 0 || b < 0) return false;
  return a <= b;
}

const TRAMPLE_TEXT = new RegExp(
  "^(?<size>Tiny|Small|Medium|Large|Huge|Gargantuan) or smaller, (?<limb>[A-Za-z][A-Za-z \\-]*?), " +
    "@Check\\[reflex\\|dc:(?<dc>\\d+)\\|basic\\](?: save)?" +
    "(?: @Localize\\[PF2E\\.NPC\\.Abilities\\.Glossary\\.Trample\\])?$",
  "i",
);

/**
 * `parseTrample(item)` -> `{ cost, frequency, rechargeFormula: null, mode:
 * "auto", plan: { kind: "trample", speedFactor: 2, maxSize, limb, save:
 * "reflex", dc, suppressReactions: false } }` or null. The limb is only
 * named here; the caller resolves it to a ready Strike. Never throws.
 */
export function parseTrample(item) {
  try {
    if (item?.type !== undefined && item.type !== "action") return null;
    const actionType = item?.system?.actionType?.value;
    if (actionType !== undefined && actionType !== "action") return null;
    const raw = item?.system?.description?.value;
    if (!raw || typeof raw !== "string") return null;
    // "Trample (Ooze Form Only)": a gate this module cannot verify.
    if (/\(/.test(String(item?.name ?? ""))) return null;
    const hasToken = raw.includes("PF2E.NPC.Abilities.Glossary.Trample");
    // Either the glossary token, or an ability literally named Trample.
    if (!hasToken && String(item?.name ?? "").trim() !== "Trample") return null;
    const text = raw
      .replace(/<hr\s*\/?>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const m = TRAMPLE_TEXT.exec(text);
    if (!m) return null;
    const cost = item?.system?.actions?.value;
    if (!(cost >= 1 && cost <= 3)) return null;
    return {
      cost,
      frequency: item.system?.frequency ?? null,
      rechargeFormula: null,
      mode: "auto",
      plan: {
        kind: "trample",
        speedFactor: 2,
        maxSize: SIZE_WORDS[m.groups.size.toLowerCase()],
        limb: m.groups.limb.trim().toLowerCase(),
        save: "reflex",
        dc: Number(m.groups.dc),
        suppressReactions: false,
      },
    };
  } catch {
    return null;
  }
}

/** The Trample Stride's budget in squares: double the Speed of `plan.mode` ("land" by default; #2380: Keelhaul swims and
 * Flying Wheel flies "as Trample"). Null when the creature has no such Speed. */
export function trampleBudget(plan, speeds, gridDistanceFt = 5) {
  const mode = plan?.mode ?? "land";
  const speed = Number(speeds?.[mode] ?? 0);
  if (!(speed > 0)) return null;
  const squares = Math.floor((speed * (plan?.speedFactor ?? 2)) / gridDistanceFt);
  return squares > 0 ? { mode, squares, feet: squares * gridDistanceFt } : null;
}

const overlapsRect = (a, b) =>
  a.gx < b.gx + b.gw && a.gx + a.gw > b.gx && a.gy < b.gy + b.gh && a.gy + a.gh > b.gy;

/**
 * The creatures a walk tramples: every eligible creature (`eligible`: `[{
 * id, footprint }]`) whose footprint the mover's own footprint (`gw` x `gh`)
 * overlaps at ANY of `cells` (the cells the mover occupied, start included
 * or not), each counted once, in the order the path first entered them.
 */
export function trampleSetAlong(cells, moverSize, eligible) {
  const seen = new Set();
  const out = [];
  for (const cell of cells) {
    const rect = { gx: cell.gx, gy: cell.gy, gw: moverSize.gw, gh: moverSize.gh };
    for (const e of eligible) {
      if (seen.has(e.id)) continue;
      if (overlapsRect(rect, e.footprint)) {
        seen.add(e.id);
        out.push(e.id);
      }
    }
  }
  return out;
}

/**
 * #4432: the segment tokens of each troop the mover's cells overlap: `{ <combatant id>: [segment token ids] }`, in path order. Only an `eligible`
 * entry that names a `segmentTokenId` (one per segment of a multi-segment troop, trampleParties) contributes; a creature with one token is absent.
 */
export function trampleSegmentsAlong(cells, moverSize, eligible) {
  const out = {};
  for (const cell of cells) {
    const rect = { gx: cell.gx, gy: cell.gy, gw: moverSize.gw, gh: moverSize.gh };
    for (const e of eligible) {
      if (e.segmentTokenId == null || !overlapsRect(rect, e.footprint)) continue;
      const list = (out[e.id] ??= []);
      if (!list.includes(e.segmentTokenId)) list.push(e.segmentTokenId);
    }
  }
  return out;
}

/**
 * Dedupes route options by trample set, ranks them (most creatures first,
 * then the shorter walk, then a stable input order) and caps the list.
 * `routes`: `[{ targetId, trampleIds, length }]`.
 */
export function rankTrampleRoutes(routes, cap = 6) {
  const bySet = new Map();
  for (const route of routes) {
    if (!route.trampleIds?.length) continue;
    const key = [...route.trampleIds].sort().join("|");
    const prev = bySet.get(key);
    if (!prev || route.length < prev.length) bySet.set(key, route);
  }
  return [...bySet.values()]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => b.r.trampleIds.length - a.r.trampleIds.length || a.r.length - b.r.length || a.i - b.i)
    .slice(0, cap)
    .map(({ r }) => r);
}

/**
 * How a creature's basic Reflex save scales the one shared damage roll:
 * `{ multiplier }` where 0 = no damage (critical success), 0.5, 1, 2.
 */
export function trampleMultiplier(outcome) {
  switch (outcome) {
    case "criticalSuccess":
      return 0;
    case "success":
      return 0.5;
    case "criticalFailure":
      return 2;
    default:
      return 1;
  }
}

/** What a creature's basic save does to the shared Trample roll, in words. */
export const TRAMPLE_OUTCOME_TEXT = Object.freeze({
  criticalSuccess: "no damage",
  success: "half damage",
  failure: "full damage",
  criticalFailure: "double damage",
});

const TRAMPLE_SCALING_WORD = Object.freeze({ criticalSuccess: "none", success: "half", failure: "full", criticalFailure: "double" });
const TRAMPLE_OUTCOME_WORDS = Object.freeze({ criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" });

/**
 * #1347: one trampled creature's line on the result card and AI Action Log:
 * "Goblin 9 damage (half, success)". `amount` is the scaled rolled damage, not
 * HP lost (resistances, weaknesses and temp HP are not reflected). An amount
 * that is not a finite number falls back to the old "<name> half damage" text.
 */
export function describeTrampleResult({ name, outcome, amount }) {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return `${name} ${TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage"}`;
  return `${name} ${amount} damage (${TRAMPLE_SCALING_WORD[outcome] ?? "full"}, ${TRAMPLE_OUTCOME_WORDS[outcome] ?? outcome})`;
}

/** The deterministic one-line description the reasoning model sees. */
export function describeTrample(plan, { count = null, targetName = null } = {}) {
  const who = count == null ? "creatures in its path" : `${count} creature${count === 1 ? "" : "s"}`;
  const toward = targetName ? ` toward ${targetName}` : "";
  return `Trample: Stride up to double Speed${toward}, trampling ${who} of size ${plan.maxSize} or smaller (${plan.limb} damage, basic Reflex DC ${plan.dc})`;
}
