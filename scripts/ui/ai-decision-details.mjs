/**
 * #952: the GM-only "Details" of an AI action -- the other candidates
 * offered that turn (the chosen one marked) and how the decision was made
 * (provider, model/tier, latency, token usage/cost, why the heuristic
 * fallback fired). Pure, no Foundry API surface: dungeon-combat.mjs stores
 * `buildDecisionAlternatives`'s output and the decision `meta` on #925's
 * agentLog record; #925's chat card, #950's log window and #951's tracker
 * row all render it through `buildDecisionDetails` +
 * `renderDecisionDetailsHtml`, so the three can never disagree.
 *
 * GM-only by construction: `buildDecisionDetails` returns null for a
 * non-GM, and #950's `visibleRecords` never copies the
 * alternatives/meta/fallbackReason fields into a non-GM's records in the
 * first place. Client-side hiding only, as for the rationale (#925).
 *
 * Deliberately imports nothing (its own tiny escape) so
 * agent-action-display.mjs, ai-action-digest.mjs and ai-action-log-view.mjs
 * can all import it without a cycle.
 */

export const DECISION_ALTERNATIVES_CAP = 12;
const SUMMARY_MAX = 100;

const TIMEOUT_PHASE_LABELS = { setup: "setup", candidates: "the candidates call", decision: "the decision call" };
const FALLBACK_LABELS = Object.freeze({
  timeout: "timed out",
  error: "the decision call failed",
  "apply-error": "applying the decision failed",
  unconfigured: "no agent service configured",
});

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function truncate(text, max = SUMMARY_MAX) {
  const s = String(text ?? "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * The alternatives stored on a record: every candidate offered for this
 * decision as `{id, summary, chosen}` (summary falls back to the candidate
 * type, truncated), in offered order. Over `cap`, the chosen candidate is
 * moved to the front so truncation can never drop it, the rest keep their
 * order, and `moreCount` says how many were cut. Never throws; anything
 * that isn't a candidate list yields no alternatives.
 */
export function buildDecisionAlternatives(candidates, chosenId, { cap = DECISION_ALTERNATIVES_CAP } = {}) {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && typeof c === "object") : [];
  const toEntry = (c) => ({
    id: c.id ?? null,
    summary: truncate(c.summary || c.type || c.id || "Action"),
    chosen: c.id === chosenId,
  });
  if (list.length <= cap) return { alternatives: list.map(toEntry), moreCount: 0 };
  const chosen = list.find((c) => c.id === chosenId);
  const rest = list.filter((c) => c !== chosen);
  const kept = chosen ? [chosen, ...rest.slice(0, cap - 1)] : rest.slice(0, cap);
  return { alternatives: kept.map(toEntry), moreCount: list.length - kept.length };
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

function costText(costUsd) {
  if (costUsd === 0) return "$0";
  if (Math.abs(costUsd) < 0.001) return `≈ $${costUsd.toPrecision(2)}`;
  return `≈ $${costUsd.toFixed(3)}`;
}

const plainObject = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/** "Provider: x · Model: y (z tier)" -- parts present only; null when none. */
function modelText(meta, { provider = true } = {}) {
  const providerName = typeof meta.provider === "string" && meta.provider ? meta.provider : null;
  const model = typeof meta.model === "string" && meta.model ? meta.model : null;
  const tier = typeof meta.tier === "string" && meta.tier ? meta.tier : null;
  const parts = [];
  if (provider && providerName) parts.push(`Provider: ${providerName}`);
  if (model) parts.push(`Model: ${model}${tier && tier !== model ? ` (${tier} tier)` : ""}`);
  else if (tier) parts.push(`Tier: ${tier}`);
  return parts.length ? parts.join(" · ") : null;
}

/** "3.3 s (server 3.1 s)" / "3.3 s" / "server 3.1 s"; null when neither. */
function latencyText(meta) {
  const clientMs = isFiniteNumber(meta.clientMs) ? meta.clientMs : null;
  const serverMs = isFiniteNumber(meta.serverMs) ? meta.serverMs : null;
  if (clientMs !== null && serverMs !== null) return `${seconds(clientMs)} (server ${seconds(serverMs)})`;
  if (clientMs !== null) return seconds(clientMs);
  if (serverMs !== null) return `server ${seconds(serverMs)}`;
  return null;
}

/** "Tokens: 4,392 (≈ $0.021)" / "Cost: ..."; null when neither. */
function usageText(meta) {
  const total = isFiniteNumber(meta.usage?.totalTokens) ? meta.usage.totalTokens : null;
  const cost = isFiniteNumber(meta.costUsd) ? meta.costUsd : null;
  if (total !== null) {
    const tokens = total.toLocaleString("en-US");
    return cost !== null ? `Tokens: ${tokens} (${costText(cost)})` : `Tokens: ${tokens}`;
  }
  return cost !== null ? `Cost: ${costText(cost)}` : null;
}

// #1188: the GM-confirmation answers of a soul-ability card (Drain Soul /
// Trap Soul on a dying PC) and how each reads in the log.
const CONFIRMATION_CLAUSES = Object.freeze({
  allowed: "GM allowed",
  alwaysAllowed: "GM allowed for the rest of this combat",
  declined: "GM declined -- re-decided",
  timedOut: "GM did not answer in time -- re-decided",
  expired: "GM confirmation expired",
});
const CONFIRMATION_VERBS = Object.freeze({
  allowed: "allowed",
  alwaysAllowed: "allowed for the rest of this combat",
  declined: "declined",
  timedOut: "timed out",
  expired: "expired",
});

/** #1117: the GM-only "(spent 2 mythic points, 1 left)" / "(gained 1 mythic
 * point, 2 now)" clause for a record carrying Mythic Point fields
 * (`mythicSpent` -- negative for a gain -- `mythicBefore`, `mythicAfter`), else null. */
export function mythicClause(record) {
  if (!record || typeof record !== "object") return null;
  const { mythicSpent: spent, mythicBefore: before, mythicAfter: after } = record;
  if (![spent, before, after].every((n) => Number.isInteger(n)) || spent === 0) return null;
  const n = Math.abs(spent);
  const noun = `mythic point${n === 1 ? "" : "s"}`;
  return spent > 0 ? `(spent ${n} ${noun}, ${after} left)` : `(gained ${n} ${noun}, ${after} now)`;
}

/** #1120: the GM-only kinetic state clause for a record's `kinetic` field
 * (`{ auraActive, element, junctionUsed }`), or null. */
export function kineticClause(record) {
  const k = record?.kinetic;
  if (!k || typeof k !== "object" || typeof k.auraActive !== "boolean") return null;
  if (!k.auraActive) return "(kinetic aura down)";
  const element = typeof k.element === "string" && k.element ? ` (${k.element})` : "";
  return `(kinetic aura up${element}${k.junctionUsed === true ? ", junction used" : ""})`;
}

/** #1120: the GM-only spellshape clause for a record's `spellshape` field
 * (`{ slug, consumedBy? }`), or null. */
export function spellshapeClause(record) {
  const s = record?.spellshape;
  if (!s || typeof s !== "object" || typeof s.slug !== "string" || !s.slug) return null;
  const name = s.slug.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  return typeof s.consumedBy === "string" && s.consumedBy ? `(${name} applied to ${s.consumedBy})` : `(${name} set for the next spell)`;
}

/** The short GM-only clause for a record's `confirmation`, or null. */
export function confirmationClause(record) {
  const answer = record?.confirmation?.answer;
  return Object.hasOwn(CONFIRMATION_CLAUSES, answer) ? CONFIRMATION_CLAUSES[answer] : null;
}

/** The full-record lines for a record's `confirmation` (none when absent/malformed). */
function confirmationLines(record) {
  const c = record?.confirmation;
  if (!confirmationClause(record)) return [];
  const by = typeof c.answeredBy === "string" && c.answeredBy && c.answer !== "timedOut" && c.answer !== "expired" ? ` by ${c.answeredBy}` : "";
  const after = isFiniteNumber(c.ms) && c.ms >= 0 ? ` after ${seconds(c.ms)}` : "";
  const lines = [`GM confirmation: ${CONFIRMATION_VERBS[c.answer]}${by}${after}`];
  const ex = c.excluded;
  if (ex && typeof ex === "object" && (ex.abilityName || ex.abilitySlug)) {
    lines.push(`Excluded this turn: ${truncate(ex.abilityName ?? ex.abilitySlug)} on ${truncate(ex.targetName ?? ex.targetId ?? "?")}`);
  }
  return lines;
}

/** The metadata lines, one per field present -- an absent field adds no
 * line (never "undefined"). */
function metadataLines(record, failure = null) {
  const meta = plainObject(record?.meta);
  const lines = [];
  const model = modelText(meta);
  if (model) lines.push(model);
  const latency = latencyText(meta);
  if (latency) lines.push(`Latency: ${latency}`);
  // #1207: getPendingAgentTurn's setup time, on the turn's first record only.
  const setupMs = plainObject(meta.setup).totalMs;
  if (isFiniteNumber(setupMs)) lines.push(`Setup: ${setupMs} ms`);
  const usage = usageText(meta);
  if (usage) lines.push(usage);

  const reason = typeof record?.fallbackReason === "string" && record.fallbackReason ? record.fallbackReason : null;
  if (reason) {
    let label = FALLBACK_LABELS[reason] ?? reason;
    if (reason === "timeout" && isFiniteNumber(meta.timeoutMs)) label = `timed out after ${Math.round(meta.timeoutMs / 1000)} s`;
    // #1205: the phase the timer was watching when it fired.
    if (reason === "timeout" && Object.hasOwn(TIMEOUT_PHASE_LABELS, meta.timeoutPhase)) label += ` while waiting on ${TIMEOUT_PHASE_LABELS[meta.timeoutPhase]}`;
    // #1148: both stages fell back in one turn -> one joined line.
    if (failure) {
      const when = failure.seconds ? `${failure.status}, ${failure.seconds}` : failure.status;
      lines.push(`Candidate stage fell back (${when}) → deterministic candidates; decision stage fell back (${label})`);
    } else {
      lines.push(`Fallback: ${label}`);
    }
  }
  lines.push(...confirmationLines(record));
  return lines;
}

// #1009: kept local (this module imports nothing) -- mirrors
// agent-candidates.mjs's CANDIDATE_STAGE_DROPPED_CAP.
const STAGE_DROPPED_RENDER_CAP = 12;

const DROP_REASON_LABELS = Object.freeze({
  "unknown-id": "not in the offered options",
  "wrong-target": "wrong target",
  "not-legal": "not legal",
  duplicate: "duplicate",
});

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

// #1148: statuses meaning the turn fell back to deterministic candidates --
// mirrors agent-candidates.mjs's isFallbackStatus (this module imports nothing).
const FALLBACK_STATUSES = new Set(["timeout", "network", "http", "malformed"]);
const REASON_MAX = 160;

/** `{status, seconds}` for a stage that fell back, else null. */
function stageFailure(stage) {
  if (typeof stage?.status !== "string" || !FALLBACK_STATUSES.has(stage.status)) return null;
  const ms = plainObject(stage.meta).clientMs;
  return { status: stage.status, seconds: isFiniteNumber(ms) && ms >= 0 ? seconds(ms) : null };
}

function boundedReason(reason) {
  if (typeof reason !== "string") return null;
  const text = reason.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, REASON_MAX) : null;
}

/** #1009: the "Candidate stage" lines for a record's `candidateStage`, or
 * null when it is absent/unusable. Every line is present only when its
 * fields exist; dropped entries are re-bounded here for a hand-edited flag. */
function candidateStageLines(stage) {
  if (!stage || typeof stage !== "object" || Array.isArray(stage)) return null;
  const vocab = plainObject(stage.vocabulary);
  const picks = plainObject(stage.picks);
  const meta = plainObject(stage.meta);
  const lines = [];

  // #1148: a failed stage (the turn used deterministic candidates) gets its
  // own lines instead of the picks summary; ok-empty is a quiet note.
  const failure = stageFailure(stage);
  if (failure) {
    const http = Number.isInteger(stage.httpStatus) ? `, HTTP ${stage.httpStatus}` : "";
    const after = failure.seconds ? ` after ${failure.seconds}` : "";
    lines.push(`Candidate stage: failed (${failure.status}${http})${after} — used deterministic candidates`);
    const reason = boundedReason(stage.reason);
    if (reason) lines.push(`Reason: ${reason}`);
    const failTypes = Object.entries(plainObject(vocab.byType))
      .filter(([, n]) => count(n) !== null)
      .map(([type, n]) => `${type} ${n}`);
    if (failTypes.length) lines.push(`Vocabulary: ${failTypes.join(", ")}`);
    return { lines, failure };
  }
  const quietEmpty = stage.status === "ok-empty";

  const total = count(vocab.total);
  const returned = count(picks.returned);
  const accepted = count(picks.accepted);
  const droppedList = Array.isArray(picks.dropped) ? picks.dropped.filter((d) => d && typeof d === "object") : [];
  const droppedMore = count(picks.droppedMore) ?? 0;
  const droppedCount = droppedList.length + droppedMore;
  const head = [];
  if (total !== null) head.push(`${total} options`);
  if (returned !== null) {
    let t = `${returned} picks`;
    if (accepted !== null) t += ` (${accepted} accepted${droppedCount ? `, ${droppedCount} dropped` : ""})`;
    head.push(t);
  }
  if (quietEmpty) lines.push("Candidate stage: no picks proposed");
  else if (head.length) lines.push(`Candidate stage: ${head.join(" → ")}`);

  const model = modelText(meta);
  const latency = latencyText(meta);
  const modelLine = [model, latency].filter(Boolean).join(" · ");
  if (modelLine) lines.push(modelLine);
  const usage = usageText(meta);
  if (usage) lines.push(usage);

  const byType = plainObject(vocab.byType);
  const typeParts = Object.entries(byType)
    .filter(([, n]) => count(n) !== null)
    .map(([type, n]) => `${type} ${n}`);
  if (typeParts.length) lines.push(`Vocabulary: ${typeParts.join(", ")}`);

  for (const d of droppedList.slice(0, STAGE_DROPPED_RENDER_CAP)) {
    const reason = typeof d.reason === "string" ? d.reason : "";
    const label = DROP_REASON_LABELS[reason] ?? reason;
    lines.push(`Dropped: ${truncate(d.id ?? "?")}${label ? ` (${label})` : ""}`);
  }
  const hidden = droppedMore + Math.max(0, droppedList.length - STAGE_DROPPED_RENDER_CAP);
  if (hidden > 0) lines.push(`+${hidden} more dropped`);

  return lines.length ? { lines } : null;
}

/**
 * `record` an agentLog record; returns null for a non-GM (strictly null, so
 * a template that forgets the check renders nothing rather than an empty
 * disclosure) or when the record has nothing to show; otherwise
 * `{alternatives: [{summary, chosen}], moreCount, lines, stage}` where
 * `stage` is `{lines}` (#1009's candidate-stage block) or null.
 */
export function buildDecisionDetails(record, { isGM } = {}) {
  if (isGM !== true) return null;
  if (!record || typeof record !== "object") return null;
  const alternatives = Array.isArray(record.alternatives)
    ? record.alternatives
        .filter((a) => a && typeof a === "object")
        .map((a) => ({ summary: truncate(a.summary || a.id || "Action"), chosen: a.chosen === true }))
    : [];
  const stageResult = candidateStageLines(record.candidateStage);
  const failure = stageResult?.failure ?? null;
  const lines = metadataLines(record, failure);
  if (!alternatives.length && !lines.length && !stageResult) return null;
  const moreCount = Number.isInteger(record.moreCount) && record.moreCount > 0 ? record.moreCount : 0;
  return { alternatives, moreCount, lines, stage: stageResult ? { lines: stageResult.lines } : null, badges: failure ? ["fallback"] : [] };
}

/**
 * The collapsed `<details>` disclosure for `details` (buildDecisionDetails'
 * output), or "" for null. Every string is escaped (candidate summaries
 * carry creature names; model names come from an external service).
 * `gmVisibility` adds `data-visibility="gm"` so PF2e's chat renderer
 * (UserVisibilityPF2e.process, pf2e 8.5.0: any `[data-visibility=gm]`
 * element is removed for non-GM users) strips it from a public chat card.
 */
export function renderDecisionDetailsHtml(details, { gmVisibility = false } = {}) {
  if (!details) return "";
  const alternatives = details.alternatives.length
    ? `<ul class="pf2edc-ai-alternatives">` +
      details.alternatives
        .map((a) =>
          a.chosen
            ? `<li class="pf2edc-ai-alternative pf2edc-ai-alternative-chosen"><strong>${escapeHtml(a.summary)}</strong> (chosen)</li>`
            : `<li class="pf2edc-ai-alternative">${escapeHtml(a.summary)}</li>`,
        )
        .join("") +
      (details.moreCount > 0 ? `<li class="pf2edc-ai-alternative-more">+${details.moreCount} more</li>` : "") +
      `</ul>`
    : "";
  const lines = details.lines.length
    ? `<div class="pf2edc-ai-decision-meta">${details.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}</div>`
    : "";
  const stage = details.stage?.lines?.length
    ? `<div class="pf2edc-ai-candidate-stage"><div class="pf2edc-ai-alternatives-label">Candidate stage</div>` +
      details.stage.lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("") +
      `</div>`
    : "";
  const badges = (Array.isArray(details.badges) ? details.badges : [])
    .map((b) => ` <span class="pf2edc-ai-badge">${escapeHtml(b)}</span>`)
    .join("");
  const heading = details.alternatives.length ? `<div class="pf2edc-ai-alternatives-label">Alternatives considered</div>` : "";
  return (
    `<details class="pf2edc-ai-details"${gmVisibility ? ` data-visibility="gm"` : ""}>` +
    `<summary>Details${badges}</summary>${heading}${alternatives}${lines}${stage}</details>`
  );
}
