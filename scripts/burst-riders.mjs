/**
 * #3649: the failure riders of a basic-save burst row (`riders: { fail?: Rider[], criticalFailure?: Rider[] }`): a condition, a penalty or persistent
 * damage a creature takes AFTER the burst's damage, from its own save degree. `fail` applies on a failure OR a critical failure (RAW "on a failure"
 * includes a critical failure); `criticalFailure` on a critical failure only, and where both lists name the same condition (or the same penalty
 * selectors) the critical failure's replaces the failure's (Impaling Barrage is Clumsy 2 on a critical failure, not 1 plus 2).
 *
 * A Rider is exactly one of
 *   { condition: { slug, value?, rounds | minutes | untilSourceTurn: true, escapeDc? } }   (no duration: the condition has its own end, Prone, Immobilized;
 *     #3828 `escapeDc`: the Escape DC the pack text states for a held condition, `[[/act escape dc=25]]`; grabbed, immobilized or restrained only)
 *   { penalty: { type, value, selectors, rounds | minutes } }
 *   { persistent: { formula, type } }
 *   { selfHpLoss: { formula } }                                                 (HP the USER loses once after the burst, never typed damage)
 *   { hold: { condition: "immobilized", escapeDC, subject } }                   (#3718: Immobilized until the creature Escapes or the row's `zone` ends;
 *                                                                                 `subject` is what holds it, "the roots"; only on a row with a zone)
 * The condition, penalty and persistent checks are the hazard degree vocabulary of #3447 (`degreeProblems` in hazard-routine-save.mjs), so one set of
 * known condition ids, penalty types, selectors and persistent types serves both. `untilSourceTurn` is the degree applier's own
 * `actorNextTurnStart` duration ("until the start of the source's next turn", counted from the source combatant's turn, #947).
 * Pure: never imports dungeon-combat.mjs (#2388).
 */
import { degreeProblems } from "./hazard-routine-save.mjs";

const LISTS = Object.freeze(["fail", "criticalFailure", "always"]); // #3797: `always` holds only selfHpLoss (the user's own loss whatever the saves)
const KINDS = Object.freeze(["condition", "penalty", "persistent", "selfHpLoss", "hold"]);
const SECONDS_PER_ROUND = 6;
const SECONDS_PER_MINUTE = 60;
const HOLDING = Object.freeze(["grabbed", "immobilized", "restrained"]); // #3828: the conditions an Escape ends
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The problems with one rider (empty when valid), by the hazard degree checks on the one-field degree it stands for. */
function oneRiderProblems(r, where) {
  if (!isObj(r)) return [`${where} must be an object`];
  const kinds = Object.keys(r);
  if (kinds.length !== 1 || !KINDS.includes(kinds[0])) return [`${where} must have exactly one of ${KINDS.join(", ")}`];
  const kind = kinds[0];
  const body = r[kind];
  if (!isObj(body)) return [`${where}.${kind} must be an object`];
  if (kind === "selfHpLoss") return Object.keys(body).length === 1 && /^[\dd+\-() ]+$/.test(String(body.formula ?? "")) && /\d/.test(String(body.formula)) ? [] : [`${where}.selfHpLoss must be { formula }`];
  if (kind === "hold") { // #3718
    const p = [];
    for (const k of Object.keys(body)) if (!["condition", "escapeDC", "subject"].includes(k)) p.push(`${where}.hold: unknown field ${JSON.stringify(k)}`);
    if (body.condition !== "immobilized") p.push(`${where}.hold.condition must be "immobilized"`);
    if (!Number.isInteger(body.escapeDC) || body.escapeDC < 1) p.push(`${where}.hold.escapeDC must be a positive integer`);
    if (typeof body.subject !== "string" || !body.subject.trim()) p.push(`${where}.hold.subject must be a non-empty string`);
    return p;
  }
  if (kind === "condition") {
    const { untilSourceTurn, escapeDc, ...rest } = body;
    if (escapeDc !== undefined) {
      if (!Number.isInteger(escapeDc) || escapeDc <= 0) return [`${where}.condition.escapeDc must be a positive integer`];
      if (!HOLDING.includes(body.slug)) return [`${where}.condition.escapeDc only applies to ${HOLDING.join(", ").replace(/, ([a-z]+)$/, " or $1")}`];
    }
    if (untilSourceTurn !== undefined) {
      if (untilSourceTurn !== true) return [`${where}.condition.untilSourceTurn must be true`];
      if (rest.rounds !== undefined || rest.minutes !== undefined) return [`${where}.condition: give untilSourceTurn or rounds or minutes, not both`];
    }
    // The hazard vocabulary wants a duration on a condition row only when durationRequired; a condition with none keeps its own end.
    return degreeProblems({ conditions: [rest] }, `${where}`).filter((m) => !/rounds or minutes required/.test(m));
  }
  return degreeProblems({ [kind === "penalty" ? "penalties" : "persistent"]: kind === "penalty" ? [body] : body }, where);
}

/** The problems with a row's `riders` (empty when valid). */
export function riderProblems(riders, where = "riders") {
  if (!isObj(riders)) return [`${where} must be an object`];
  const p = [];
  const keys = Object.keys(riders);
  if (keys.length === 0) p.push(`${where} must not be empty`);
  for (const k of keys) {
    if (!LISTS.includes(k)) {
      p.push(`${where}.${k} is not a list (fail or criticalFailure)`);
      continue;
    }
    if (!Array.isArray(riders[k]) || riders[k].length === 0) p.push(`${where}.${k} must be a non-empty array`);
    else riders[k].forEach((r, i) => p.push(...(k === "always" && !isObj(r?.selfHpLoss) ? [`${where}.always[${i}] must be a selfHpLoss (a creature's rider is per save degree)`] : oneRiderProblems(r, `${where}.${k}[${i}]`))));
  }
  return p;
}

/** A rider's identity for the replace rule: a condition by slug, a penalty by its selectors+type, anything else by itself (never replaced). */
const identity = (r) => (r.hold ? "hold" : r.condition ? `c:${r.condition.slug}` : r.penalty ? `p:${r.penalty.type}:${[...r.penalty.selectors].sort().join(",")}` : null);

/** The riders a creature that rolled `outcome` takes, in table order: a failure the `fail` list; a critical failure `fail` merged with `criticalFailure`
 * (a critical failure rider replaces a failure rider of the same identity); anything else none. */
export function ridersFor(row, outcome) {
  const r = row?.riders;
  if (!r || (outcome !== "failure" && outcome !== "criticalFailure")) return [];
  const fail = r.fail ?? [];
  if (outcome === "failure") return fail.map((x) => structuredClone(x));
  const crit = r.criticalFailure ?? [];
  const replaced = new Set(crit.map(identity).filter(Boolean));
  return [...fail.filter((x) => !replaced.has(identity(x))), ...crit].map((x) => structuredClone(x));
}

const secondsOf = (o) => (o.untilSourceTurn ? "actorNextTurnStart" : o.rounds !== undefined ? o.rounds * SECONDS_PER_ROUND : o.minutes !== undefined ? o.minutes * SECONDS_PER_MINUTE : undefined);

/**
 * Splits riders for the executor: `degree` is the one object `applyNpcAbilityDegree` reads (`conditions`, `penalties`, durations in seconds, or the
 * `actorNextTurnStart` duration; a condition with no duration carries none), `persistent` the `{ formula, type }` list and `selfHpLoss` the one formula
 * (the first, or null). #3718: a `hold` is the degree's Immobilized (no duration: it has its own end) and, in `holds`, the hold to record once the condition
 * really landed (the key is present only when a hold rider is).
 */
export function splitRiders(riders) {
  const degree = { none: false, conditions: [], penalties: [], effects: [], immuneSeconds: null };
  const persistent = [];
  const escapes = []; // #3828: { slug, dc } of each held condition whose text states an Escape DC
  let selfHpLoss = null;
  const holds = [];
  for (const r of riders ?? []) {
    if (r.hold) {
      degree.conditions.push({ slug: r.hold.condition });
      holds.push({ condition: r.hold.condition, escapeDC: r.hold.escapeDC, subject: r.hold.subject });
    } else if (r.condition) {
      const d = secondsOf(r.condition);
      if (r.condition.escapeDc !== undefined) escapes.push({ slug: r.condition.slug, dc: r.condition.escapeDc });
      degree.conditions.push({ slug: r.condition.slug, ...(r.condition.value !== undefined ? { value: r.condition.value } : {}), ...(d !== undefined ? { durationSeconds: d } : {}) });
    } else if (r.penalty) degree.penalties.push({ type: r.penalty.type, value: r.penalty.value, selectors: [...r.penalty.selectors], durationSeconds: secondsOf(r.penalty) });
    else if (r.persistent) persistent.push({ formula: r.persistent.formula, type: r.persistent.type });
    else if (r.selfHpLoss && selfHpLoss === null) selfHpLoss = r.selfHpLoss.formula;
  }
  return { degree, persistent, selfHpLoss, escapes, ...(holds.length ? { holds } : {}) };
}

/** #3718: whether any list of `riders` holds a `hold` rider (a hold needs the row's zone). */
export const hasHold = (riders) => !!riders && Object.values(riders).some((list) => Array.isArray(list) && list.some((r) => r?.hold));

/** The user's HP-loss formula for a burst whose victims rolled `outcomes` (the first rider that asks for it, or null): once per use, never per victim. */
export function selfHpLossFor(row, outcomes) {
  const always = (row?.riders?.always ?? []).find((r) => r?.selfHpLoss)?.selfHpLoss?.formula; // #3797: unconditional ("then loses 1d4 Hit Points")
  if (always) return always;
  for (const o of outcomes) {
    const f = splitRiders(ridersFor(row, o)).selfHpLoss;
    if (f) return f;
  }
  return null;
}

/**
 * #3828: the ended-by record (scripts/npc-ended-by.mjs, `flags.pf2e-dungeon-crawl.endedBy`) for a held condition a rider just applied, so the existing
 * Escape (flash-web.mjs `escapeMarkerOf`, the AI's Escape candidate and a player's Escape card) can end it against the DC the pack text states.
 * `grantedItemIds` are only the condition items THIS use created (a condition the creature already had from another source is not ended).
 */
export function escapeRecord({ item, combatant, slug, dc, grantedItemIds, outcome }) {
  return {
    key: `burst-rider|${String(item?.slug ?? item?.name ?? "ability").toLowerCase().replace(/[^a-z0-9]+/g, "-")}|${slug}`,
    sourceAbility: item?.name ?? "the ability",
    source: { combatantId: combatant?.id ?? null, actorId: combatant?.actor?.id ?? null, itemName: item?.name ?? null },
    escape: { dc },
    interact: null, replaces: null, grantedItemIds: [...grantedItemIds], airEffectId: null, outcome,
  };
}
