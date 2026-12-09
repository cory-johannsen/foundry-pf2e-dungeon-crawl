/**
 * #950: pure view-building for the AI Action Log window -- no Foundry API
 * surface, so the redaction rule (GM-only rows/fields never reach a non-GM)
 * is testable apart from the app shell that renders it.
 *
 * Input records are the ones #925's recordAgentAction (dungeon-combat.mjs)
 * appends to `flags.pf2e-dungeon-crawl.agentLog` on the Combat:
 * `{combatantId, tokenId, round, turn, index, candidateId, type, kind, cost,
 * summary, target: {id, name}|null, result: {text, tone}, gmNote, rationale,
 * source: "model"|"fallback", visibility: "all"|"gm"}`.
 *
 * Rows are built field by field, never by spreading the record, so a GM-only
 * field can only reach a non-GM template by being added here on purpose.
 */

import { buildDecisionDetails, renderDecisionDetailsHtml, confirmationClause, mythicClause, kineticClause, spellshapeClause } from "./ai-decision-details.mjs";

export { confirmationClause, mythicClause, kineticClause, spellshapeClause };

const TONES = new Set(["success", "failure", "neutral"]);

/** The name a viewer may see for `combatant` -- PF2e's own token name
 * visibility (the metagame setting + TokenDocument#playersCanSeeName) is
 * respected for players, the same rule #925's chat card uses. */
export function logCombatantLabel(combatant, { isGM, hideNames }) {
  if (!combatant) return null;
  if (!isGM && hideNames && combatant.token?.playersCanSeeName === false) return "Unknown creature";
  return combatant.token?.name ?? combatant.name ?? null;
}

function toRound(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** #1109: the GM-only "learned ..." clause for a Strike record that carried a
 * Strategic Assessment reveal (`assessment: {kind, text}`), else null. */
export function assessmentClause(record) {
  const text = record?.assessment?.text;
  return typeof text === "string" && text ? `learned ${text} (Strategic Assessment)` : null;
}

/** Fields of a record every viewer may see. */
const PUBLIC_FIELDS = [
  "combatantId",
  "tokenId",
  "round",
  "turn",
  "index",
  "type",
  "kind",
  "cost",
  "summary",
  "target",
  "result",
  "visibility",
];

/**
 * #951: the one shared definition of "what this viewer may see" of an
 * agentLog -- used by buildAiLogView (the #950 window) and by #951's
 * buildCombatantDigest (Combat Tracker row, token hover), so those surfaces
 * can never disagree about it. Anything that isn't an array reads as empty
 * and non-object entries are dropped. A GM gets the records unchanged; a
 * non-GM loses every `visibility: "gm"` record (a hidden token's actions)
 * and gets copies of the rest carrying the public fields only -- never the
 * rationale, the GM note, the fallback/model source, the candidate id or
 * #952's decision details (alternatives, moreCount, meta, fallbackReason).
 * Array order (append order, i.e. chronological) is kept.
 */
export function visibleRecords(records, isGM) {
  const list = Array.isArray(records) ? records.filter((r) => r && typeof r === "object") : [];
  if (isGM === true) return list;
  return list
    .filter((r) => r.visibility !== "gm")
    .map((r) => {
      const out = {};
      for (const key of PUBLIC_FIELDS) if (Object.hasOwn(r, key)) out[key] = r[key];
      return out;
    });
}

/**
 * `records` the combat's agentLog (anything that isn't an array reads as
 * empty); `combatantInfo` `{[combatantId]: {name, img}}`; the filters
 * `combatantId`/`round` (null/"" = all; a value absent from the visible log
 * also means all, so a stale filter never silently empties the list).
 * Returns `{rows, combatants, rounds, roundOptions, selectedCombatantId,
 * selectedRound}`; the option lists are built from the rows this viewer may
 * see, so a player's filters never name a hidden actor.
 */
export function buildAiLogView(
  records,
  combatantInfo,
  { combatantId = null, round = null, isGM = false, expandedRounds = null, unreadByRound = null } = {},
) {
  const visible = visibleRecords(records, isGM);
  const info = (id) => combatantInfo?.[id] ?? null;

  const combatantIds = [...new Set(visible.map((r) => r.combatantId))];
  const rounds = [...new Set(visible.map((r) => toRound(r.round)).filter((n) => n !== null))].sort((a, b) => a - b);

  const selectedCombatantId = combatantId && combatantIds.includes(combatantId) ? combatantId : null;
  const wantedRound = toRound(round);
  const selectedRound = wantedRound !== null && rounds.includes(wantedRound) ? wantedRound : null;

  const rows = visible
    .filter(
      (r) =>
        (selectedCombatantId === null || r.combatantId === selectedCombatantId) &&
        (selectedRound === null || toRound(r.round) === selectedRound),
    )
    .map((r) => ({
      combatantId: r.combatantId ?? null,
      combatantName: info(r.combatantId)?.name ?? "Unknown",
      img: info(r.combatantId)?.img ?? null,
      tokenId: r.tokenId ?? null,
      round: toRound(r.round),
      turn: Number.isInteger(r.turn) ? r.turn : null,
      cost: Number.isInteger(r.cost) && r.cost >= 1 && r.cost <= 3 ? r.cost : null,
      summary: typeof r.summary === "string" && r.summary ? r.summary : "Action",
      targetName: r.target?.name ?? null,
      resultText: r.result?.text ?? "done",
      tone: TONES.has(r.result?.tone) ? r.result.tone : "neutral",
      rationale: isGM ? (r.rationale || null) : null,
      gmNote: isGM ? (r.gmNote || null) : null,
      // #1109: GM-only, like the note beside it.
      assessmentText: isGM ? assessmentClause(r) : null,
      // #1117: GM-only Mythic Point spend/gain clause.
      mythicText: isGM ? mythicClause(r) : null,
      // #1120: GM-only kinetic aura/junction and spellshape clauses.
      kineticText: isGM ? kineticClause(r) : null,
      spellshapeText: isGM ? spellshapeClause(r) : null,
      // #1188: GM-only "GM allowed / declined" clause.
      confirmationText: isGM ? confirmationClause(r) : null,
      fallback: isGM && r.source === "fallback",
      gmOnly: isGM && r.visibility === "gm",
      // #952: the GM-only "Details" disclosure, pre-escaped HTML ("" when
      // there is nothing to show, and always for a non-GM).
      detailsHtml: isGM ? renderDecisionDetailsHtml(buildDecisionDetails(r, { isGM: true })) : "",
    }));

  // #1003: rows bucketed by round (null/"No round" first, then ascending);
  // built from the already-redacted rows, so redaction is inherited.
  const buckets = new Map();
  for (const row of rows) {
    if (!buckets.has(row.round)) buckets.set(row.round, []);
    buckets.get(row.round).push(row);
  }
  const bucketRounds = [...buckets.keys()].sort((a, b) => (a === null ? -1 : b === null ? 1 : a - b));
  const defaultExpanded = new Set();
  const numeric = bucketRounds.filter((n) => n !== null);
  if (numeric.length) defaultExpanded.add(Math.max(...numeric));
  else if (bucketRounds.length) defaultExpanded.add(null);
  const expandedSet = expandedRounds instanceof Set ? expandedRounds : defaultExpanded;
  const groups = bucketRounds.map((r) => ({
    round: r,
    key: roundKey(r),
    noRound: r === null,
    count: buckets.get(r).length,
    rows: buckets.get(r),
    expanded: selectedRound !== null ? true : expandedSet.has(r),
    unread: (unreadByRound instanceof Map ? unreadByRound.get(r) : 0) ?? 0,
  }));

  // #1233: GM-only whole-combat candidate-stage fallback count (ignores the filters).
  const stage = isGM === true ? countCandidateStageFallbacks(records) : null;

  return {
    rows,
    groups,
    candidateStageSummary: stage && stage.fallbacks >= 1 ? stage : null,
    combatants: combatantIds.map((id) => ({
      id,
      name: info(id)?.name ?? "Unknown",
      ...(id === selectedCombatantId ? { selected: true } : {}),
    })),
    rounds,
    roundOptions: rounds.map((value) => ({ value, selected: value === selectedRound })),
    selectedCombatantId,
    selectedRound,
  };
}

const isPlainObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * #1233: how many turns the candidate stage fell back on. A turn is a record
 * carrying `candidateStage` with a string `status`; it is a fallback when
 * `candidateStage.fallback === true`. Junk entries are skipped, never thrown on.
 */
export function countCandidateStageFallbacks(records) {
  let fallbacks = 0;
  let turns = 0;
  if (!Array.isArray(records)) return { fallbacks, turns };
  for (const r of records) {
    const stage = isPlainObject(r) ? r.candidateStage : null;
    if (!isPlainObject(stage) || typeof stage.status !== "string") continue;
    turns++;
    if (stage.fallback === true) fallbacks++;
  }
  return { fallbacks, turns };
}

/** #1003: the `data-round` key for a round (`"none"` for no round). */
export function roundKey(round) {
  return round === null || round === undefined ? "none" : String(round);
}

/** #1003: inverse of roundKey -- `null` for "none", `undefined` if unparseable. */
export function parseRoundKey(key) {
  if (key === "none") return null;
  if (typeof key !== "string" || key.trim() === "") return undefined;
  const n = Number(key);
  return Number.isFinite(n) ? n : undefined;
}

/** #1003: visible row counts per round, ignoring combatant/round filters. */
export function roundCounts(records, isGM) {
  const counts = new Map();
  for (const r of visibleRecords(records, isGM)) {
    const k = toRound(r.round);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

/**
 * #1003: next expand/unread state from per-round counts. `state` is
 * `{expanded: Set, unread: Map, seen: Map}` or null on first render. Never
 * mutates its input. The log is append-only, so a count rise in a collapsed
 * round is the number of new rows there; a new round expands itself.
 */
export function advanceRoundState(state, counts) {
  const seen = new Map(counts);
  if (!state || !(state.expanded instanceof Set)) {
    const numeric = [...counts.keys()].filter((n) => n !== null);
    const expanded = new Set();
    if (numeric.length) expanded.add(Math.max(...numeric));
    else if (counts.size) expanded.add(null);
    return { expanded, unread: new Map(), seen };
  }
  const expanded = new Set();
  const unread = new Map();
  for (const [r, count] of counts) {
    if (!state.seen.has(r)) {
      expanded.add(r);
      continue;
    }
    const wasExpanded = state.expanded.has(r);
    if (wasExpanded) expanded.add(r);
    const prev = state.seen.get(r);
    const carried = state.unread.get(r) ?? 0;
    if (count < prev) {
      // log shrank for this round: drop stale unread
      continue;
    }
    const delta = wasExpanded ? 0 : count - prev;
    if (carried + delta > 0) unread.set(r, carried + delta);
  }
  return { expanded, unread, seen };
}
