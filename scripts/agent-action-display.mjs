/**
 * #925: pure display helpers for the consolidated per-turn AI action card.
 * No Foundry API surface: dungeon-combat.mjs captures each executor's own
 * return value, passes it here to be described, appends the result to the
 * combat's `agentLog`, and renders the card HTML with
 * `renderAgentTurnCardHtml`.
 *
 * Public vs GM-only: everything a record's `summary`/`targetName`/`result`
 * says is shown to the whole table. Anything GM-only (the model's rationale,
 * DCs, d20 values, "apply by hand" instructions, a stalled stride's cause)
 * goes in `gmNote`/`rationale`, which the card wraps in
 * `data-visibility="gm"` -- PF2e's TextEditorPF2e.enrichHTML (which core
 * ChatMessage#renderHTML runs the content through) removes those elements
 * for every non-GM client (UserVisibilityPF2e.process, pf2e 8.5.0).
 *
 * The public summary is the action's own name only (never the candidate's
 * full `summary`, which can carry the reasoning model's pick rationale, a
 * MAP variant index, or a Devise a Stratagem d20 value).
 */

import { MANEUVER_DEFS } from "./agent-candidates.mjs";
import { buildDecisionDetails, renderDecisionDetailsHtml, mythicClause, kineticClause, spellshapeClause } from "./ui/ai-decision-details.mjs";

const NEUTRAL_DONE = Object.freeze({ text: "done", tone: "neutral" });

/** The acting creature's own attack roll (Strike, spell attack). */
const ATTACK_RESULT = Object.freeze({
  criticalSuccess: { text: "critical hit", tone: "success" },
  success: { text: "hit", tone: "success" },
  failure: { text: "miss", tone: "failure" },
  criticalFailure: { text: "critical miss", tone: "failure" },
});

/** A target's saving throw against the acting creature -- the target
 * succeeding is a failure from the actor's side, hence the inverted tone. */
const SAVE_RESULT = Object.freeze({
  criticalSuccess: { text: "saved (critical)", tone: "failure" },
  success: { text: "saved", tone: "failure" },
  failure: { text: "failed save", tone: "success" },
  criticalFailure: { text: "failed save (critical)", tone: "success" },
});

/** The acting creature's own skill check (a maneuver). */
const CHECK_RESULT = Object.freeze({
  criticalSuccess: { text: "critical success", tone: "success" },
  success: { text: "success", tone: "success" },
  failure: { text: "failure", tone: "failure" },
  criticalFailure: { text: "critical failure", tone: "failure" },
});

const STRIDE_RESULT = Object.freeze({
  moved: { text: "moved", tone: "neutral" },
  blocked: {
    text: "blocked",
    tone: "failure",
    gmNote: "A route exists, but every reachable square is occupied.",
  },
  "no-route": { text: "no route", tone: "neutral" },
  // #973: the route exists but terrain (water, lava, a chasm, stone, a ceiling) bars this movement type.
  "blocked-by-terrain": {
    text: "blocked by terrain",
    tone: "neutral",
    gmNote: "A route exists on plain floor, but the terrain in the way is impassable for this movement type.",
  },
  // #1843: the only route to the target crosses a GM-drawn forbidden zone.
  "blocked-by-forbidden-zone": {
    text: "blocked by a forbidden zone",
    tone: "neutral",
    gmNote: "A route exists, but the target was unreachable because of a forbidden zone on the way.",
  },
  "no-speed": { text: "could not move", tone: "neutral" },
  // #931: a Twisting Tail hit / Wing Rebuff push stopped the move part-way.
  disrupted: {
    text: "move disrupted",
    tone: "failure",
    gmNote: "A reaction disrupted the move action; the creature stopped where the reaction hit it.",
  },
});

/** #932: a movement ability's movement part (executeNpcMoveCandidate's
 * `moveStatus`). */
const NPC_MOVE_STATUS = Object.freeze({
  moved: { text: "moved", tone: "neutral" },
  stayed: { text: "stayed", tone: "neutral" },
  teleported: { text: "teleported", tone: "neutral" },
  disrupted: { text: "move disrupted", tone: "failure" },
});

/** Every candidate type whose executor returns the target's save outcomes
 * as `[{targetId, outcome}]` (castAutoHitAreaTier's no-save tier returns
 * `{targetId, total}` instead; castDualArea/castTargetCount mix in
 * `{targetId, healed}` heal entries). */
const PER_TARGET_TYPES = new Set([
  "castArea",
  "castAreaTier",
  "castAutoHitAreaTier",
  "breathWeapon",
  "castChain",
  "castDualArea",
  "castTargetCount",
  "npcAbility",
  "solidifyMist", // #1104: the same {results, gmNote} shape
  "entanglingRune", // #1611: the same {results, gmNote} shape
  "areaMove", // #1104: Hurricane Blast reports the npcAbility way ({ results, gmNote })
]);

/** Single-target types whose executor returns the target's save outcome. */
const SINGLE_SAVE_TYPES = new Set(["cast", "castDebuff", "castDualHarm"]);

/** Single-target types whose executor returns the actor's attack outcome. */
const SINGLE_ATTACK_TYPES = new Set(["strike", "castAttack"]);

/** Escapes text for HTML. Always applied to every string in the card --
 * candidate summaries carry creature names and rationale is free text from
 * an external model. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The action's own name for the public card -- see the file comment. */
export function publicActionLabel(candidate) {
  const type = candidate?.type;
  const summary = String(candidate?.summary ?? "");
  if (type === "endTurn") return "End turn";
  if (type === "seek") return "Seek";
  if (type === "stride") {
    if (candidate.posture === "approach") return "Move toward";
    if (candidate.posture === "retreat") return "Move away from";
    if (candidate.posture === "reposition") return "Move away from a hazard";
    if (candidate.posture === "takeoff") return "Take off"; // #2917
    if (candidate.posture === "hover") return "Hover"; // #3256
    if (candidate.posture === "land") return "Land"; // #3256
    if (candidate.posture === "landMount") return "Land the mount"; // #3643
    return "Move";
  }
  if (type === "maneuver") return MANEUVER_DEFS[candidate.slug]?.label ?? candidate.slug ?? "Maneuver";
  if ((type === "castBattleForm" || type === "castShield" || type === "commandCompanion") && typeof candidate.label === "string" && candidate.label) return candidate.label; // #3958: "Animal Form (bear)"
  if (type === "feat" || type === "npcAbility" || type === "npcMove" || type === "npcStrike" || type === "npcSelf" || type === "npcSummon" || type === "commandMinion" || type === "commandCompanion" || type === "dismissSummon" || type === "dismissBeauty" || type === "areaMove" || type === "solidifyMist" || type === "entanglingRune" || type === "escapeMist" || type === "escapeRune" || type === "escapeWeb" || type === "escapeSwallow" || type === "escapeAttach" || type === "escapeGrab" || type === "endTimedSelfState" || type === "swirlTimedSelfState" || type === "endedByInteract" || type === "sustain" || type === "dismissMark" || type === "retch") return candidate.name ?? candidate.slug ?? type;
  // Every other builder in agent-candidates.mjs leads its summary with the
  // action/spell label, followed by one of these separators.
  const cut = summary.search(/ vs | \(hits | on | heals | \(variant | \(\d+ actions?\)| — | \[/);
  const label = (cut >= 0 ? summary.slice(0, cut) : summary).trim();
  return label || type || "Action";
}

function aggregateTone(results) {
  if (!results.length) return "neutral";
  if (results.every((r) => r.tone === "success")) return "success";
  if (results.every((r) => r.tone === "failure")) return "failure";
  return "neutral";
}

/** One per-target entry from a multi-target executor -> `{text, tone}`. */
function describeTargetEntry(entry, nameOf) {
  const base = nameOf(entry?.targetId) ?? "a creature";
  const name = typeof entry?.segment === "string" && entry.segment ? `${base} (${entry.segment})` : base; // #4383: a troop's caught segment
  const save = SAVE_RESULT[entry?.outcome];
  if (save) {
    // npcAbility entries also say what the degree applied.
    const applied = typeof entry.applied === "string" && entry.applied ? ` -- ${entry.applied}` : "";
    // #1608: an alternative check names the statistic it rolled.
    const rolled = typeof entry.rolledNote === "string" && entry.rolledNote ? ` (${entry.rolledNote})` : "";
    return { text: `${name}: ${save.text}${rolled}${applied}`, tone: save.tone };
  }
  if (typeof entry?.text === "string" && entry.text) {
    // #2802: some executors already lead their line with the target's name; do not say it twice.
    const named = entry.text.startsWith(`${base}:`) || entry.text.startsWith(`${base} `);
    return { text: named ? entry.text : `${name}: ${entry.text}`, tone: entry.tone ?? "neutral" };
  }
  if ((entry && Object.hasOwn(entry, "healed")) || entry?.effect === "heal") {
    return typeof entry.healed === "number"
      ? { text: `${name}: healed ${entry.healed}`, tone: "success" }
      : { text: `${name}: no healing`, tone: "neutral" };
  }
  if (typeof entry?.total === "number") {
    return { text: `${name}: ${entry.total} damage`, tone: "success" };
  }
  return { text: `${name}: no result`, tone: "neutral" };
}

function describePerTarget(entries, nameOf) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const parts = entries.map((e) => describeTargetEntry(e, nameOf));
  return { text: parts.map((p) => p.text).join("; "), tone: aggregateTone(parts) };
}

function describeAttackList(outcomes) {
  const parts = outcomes.map((o) => ATTACK_RESULT[o] ?? { text: "no result", tone: "neutral" });
  if (!parts.length) return null;
  return { text: parts.map((p) => p.text).join(", "), tone: aggregateTone(parts) };
}

function resultFor(candidate, executionResult, nameOf) {
  const type = candidate?.type;
  const r = executionResult;
  if (type === "endTurn") return { text: "ends turn", tone: "neutral" };
  if (SINGLE_ATTACK_TYPES.has(type)) {
    if (r && typeof r === "object" && typeof r.skipped === "string") {
      return { text: `not made (${r.skipped})`, tone: "neutral" };
    }
    return ATTACK_RESULT[r] ?? null;
  }
  if (SINGLE_SAVE_TYPES.has(type)) return SAVE_RESULT[r] ?? null;
  if (type === "multiStrike") {
    return Array.isArray(r) ? describeAttackList(r.map((s) => s?.outcome)) : null;
  }
  if (PER_TARGET_TYPES.has(type)) {
    // npcAbility's executor returns {performed, results, gmNote}.
    const entries = type === "npcAbility" || type === "areaMove" || type === "solidifyMist" || type === "entanglingRune" ? r?.results : r;
    return describePerTarget(entries, nameOf);
  }
  if (type === "castHeal" || type === "castDualHeal") {
    if (typeof r === "number") return { text: `healed ${r}`, tone: "success" };
    return r === null ? { text: "no healing", tone: "neutral" } : null;
  }
  if (type === "castBuff") {
    if (typeof r === "string" && r) return { text: `gained ${r}`, tone: "success" };
    return r === null ? { text: "no effect", tone: "neutral" } : null;
  }
  if (type === "stride" && (candidate.posture === "takeoff" || candidate.posture === "hover" || candidate.posture === "land" || candidate.posture === "landMount")) return r?.performed ? { text: r.text, tone: "neutral" } : null; // #2917, #3256
  if (type === "stride") {
    const stride = STRIDE_RESULT[r];
    return stride ? { text: stride.text, tone: stride.tone } : null;
  }
  if (type === "seek") {
    // #1046: { seekResults, riders } when a marked-effect toggle was applied.
    const results = Array.isArray(r?.seekResults) ? r.seekResults : r;
    if (!Array.isArray(results)) return { text: "sought", tone: "neutral" };
    const riders = Array.isArray(r?.riders) && r.riders.length ? `; ${r.riders.join("; ")}` : "";
    const found = results.filter((s) => s && s.to !== s.from).length;
    return found
      ? { text: `${found} detection change${found === 1 ? "" : "s"}${riders}`, tone: "success" }
      : { text: `found nothing new${riders}`, tone: "neutral" };
  }
  if (type === "maneuver") {
    if (!r || typeof r !== "object") return null;
    const check = CHECK_RESULT[r.outcome];
    if (!check) return { text: r.text || "no check result", tone: "neutral" };
    return { text: r.text ? `${check.text}: ${r.text}` : check.text, tone: check.tone };
  }
  if (type === "npcMove") {
    if (!r || typeof r !== "object") return null;
    const move = NPC_MOVE_STATUS[r.moveStatus] ?? { text: "moved", tone: "neutral" };
    const strikes = Array.isArray(r.strikeOutcomes) && r.strikeOutcomes.length ? describeAttackList(r.strikeOutcomes) : null;
    // #972: what a charge / push / post-move save rider did.
    const riders = Array.isArray(r.riders) && r.riders.length ? `; ${r.riders.join("; ")}` : "";
    if (strikes) return { text: `${move.text}; ${strikes.text}${riders}`, tone: strikes.tone };
    if (riders && !r.strikeSkipped) return { text: `${move.text}${riders}`, tone: move.tone };
    if (typeof r.strikeSkipped === "string" && r.strikeSkipped) {
      // #2809: a skipped optional end Strike keeps the effects of the move (Wailing Dive's fly-over saves) on the card.
      return { text: `${move.text}${riders}; no Strike (${r.strikeSkipped})`, tone: move.tone === "failure" ? "failure" : "neutral" };
    }
    return { text: move.text, tone: move.tone };
  }
  if (type === "npcStrike") {
    // #933: executeNpcStrikeCandidate's per-target {targetId, text, tone}.
    if (!r || typeof r !== "object" || !Array.isArray(r.results) || !r.results.length) return null;
    if (r.results.length === 1) {
      const only = r.results[0];
      return { text: String(only?.text || "done"), tone: only?.tone ?? "neutral" };
    }
    return describePerTarget(r.results, nameOf);
  }
  if (type === "npcSelf" || type === "castBattleForm" || type === "castShield" || type === "npcSummon" || type === "commandMinion" || type === "commandCompanion" || type === "dismissSummon" || type === "dismissBeauty" || type === "escapeMist" || type === "escapeRune" || type === "escapeWeb" || type === "escapeSwallow" || type === "escapeAttach" || type === "escapeGrab" || type === "endTimedSelfState" || type === "swirlTimedSelfState" || type === "endedByInteract" || type === "sustain" || type === "dismissMark" || type === "retch") {
    // #934: executeNpcSelfCandidate's {performed, text, tone[, healed]}.
    if (!r || typeof r !== "object" || typeof r.text !== "string" || !r.text) return null;
    return { text: r.text, tone: r.tone ?? "success" };
  }
  if (type === "feat") {
    if (!r || typeof r !== "object") return null;
    if (typeof r.text === "string" && r.text) return { text: r.text, tone: r.tone ?? "success" };
    // #2226/#2802: a feat executor with no text of its own reports per-target lines as {results} (Spellstrike, Paired Shots,
    // Penetrating Fire, Trick Shot, Twin Shot, ...); other feats keep their own shapes.
    if (Array.isArray(r.results) && r.results.length) return describePerTarget(r.results, nameOf);
    if (Array.isArray(r.strikeOutcomes) && r.strikeOutcomes.length) return describeAttackList(r.strikeOutcomes);
    if (typeof r.effectName === "string" && r.effectName) return { text: `gained ${r.effectName}`, tone: "success" };
    if (Array.isArray(r.strikeOutcomes)) return { text: "no Strike made", tone: "neutral" };
    return null;
  }
  return null;
}

/** The GM-only note an executor attached to its own result, if any. */
function gmNoteFor(candidate, executionResult) {
  if (candidate?.type === "stride") return STRIDE_RESULT[executionResult]?.gmNote ?? null;
  const note = executionResult && typeof executionResult === "object" ? executionResult.gmNote : null;
  return typeof note === "string" && note ? note : null;
}

/** Single-target candidate types name their target on the row itself;
 * multi-target ones name each target inside the result instead. */
function targetIdFor(candidate) {
  if (!candidate?.targetId) return null;
  // #933: a Strike-plus ability against several targets names each in its result.
  if (candidate.type === "npcStrike" && (candidate.targetIds?.length ?? 0) > 1) return null;
  if (PER_TARGET_TYPES.has(candidate.type) && candidate.type !== "npcAbility" && candidate.type !== "areaMove" && candidate.type !== "solidifyMist" && candidate.type !== "entanglingRune") return null;
  if (candidate.type === "npcAbility" && (candidate.affectedIds?.length ?? 0) > 1) return null;
  return candidate.targetId;
}

/**
 * Describes one executed candidate for the card and the log:
 * `{ summary, targetId, targetName, result: {text, tone}, gmNote }`.
 * `executionResult` is whatever that candidate type's executor returned
 * (see applyAgentDecision); `nameOf(combatantId)` resolves a display name.
 * Never throws -- unreadable executor output reads as a neutral "done".
 */
export function describeAgentAction(candidate, executionResult, { nameOf = () => null } = {}) {
  const safeNameOf = (id) => {
    if (!id) return null;
    try {
      return nameOf(id) ?? null;
    } catch {
      return null;
    }
  };
  let result = null;
  let gmNote = null;
  let summary = candidate?.type ?? "Action";
  try {
    summary = publicActionLabel(candidate);
    result = resultFor(candidate, executionResult, safeNameOf);
    gmNote = gmNoteFor(candidate, executionResult);
  } catch {
    result = null;
  }
  const targetId = targetIdFor(candidate);
  return {
    summary,
    targetId,
    targetName: targetId ? safeNameOf(targetId) : null,
    result: result ?? { ...NEUTRAL_DONE },
    gmNote,
  };
}

const TONES = new Set(["success", "failure", "neutral"]);

// #1252: NOT the system's "action-glyph" class — the PF2E Automated Action
// Tracker logs any chat message containing the system glyph class as an
// "Unknown Action", so this card uses a module-owned class (styled to match
// in styles/dungeon.css).
function costGlyph(cost) {
  if (!Number.isInteger(cost) || cost < 1 || cost > 3) return "";
  return `<span class="pf2edc-action-glyph">${cost}</span> `;
}

/**
 * The card's HTML for one (combatant, round): one row per record, in
 * `index` order. A record with `visibility: "gm"` (its token was hidden
 * from players when it acted) is a GM-only row; rationale, the executor's
 * GM note, the fallback tag and #952's decision details are GM-only parts
 * of a row, and absent entirely (no empty element) when there's nothing to
 * show.
 */
export function renderAgentTurnCardHtml({ round, records, combatantId = null }) {
  const rows = [...(records ?? [])]
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((r) => {
      const tone = TONES.has(r?.result?.tone) ? r.result.tone : "neutral";
      const target = r?.target?.name ? ` <span class="pf2edc-agent-target">→ ${escapeHtml(r.target.name)}</span>` : "";
      const fallback = r?.source === "fallback"
        ? ` <span data-visibility="gm" class="pf2edc-agent-fallback">(fallback heuristic)</span>`
        : "";
      const note = r?.gmNote
        ? `<div data-visibility="gm" class="pf2edc-agent-note">${escapeHtml(r.gmNote).replace(/\n/g, "<br>")}</div>`
        : "";
      const rationale = r?.rationale
        ? `<div data-visibility="gm" class="pf2edc-agent-rationale"><em>${escapeHtml(r.rationale)}</em></div>`
        : "";
      // #1117: the Mythic Point spend/gain, GM-only.
      const mythicText = mythicClause(r);
      const mythic = mythicText ? `<div data-visibility="gm" class="pf2edc-agent-note">${escapeHtml(mythicText)}</div>` : "";
      // #1120: kinetic aura/junction and spellshape state, GM-only.
      const stateText = [kineticClause(r), spellshapeClause(r)].filter(Boolean).join(" ");
      const stateNote = stateText ? `<div data-visibility="gm" class="pf2edc-agent-note">${escapeHtml(stateText)}</div>` : "";
      // #952: alternatives considered and decision metadata -- built as the
      // GM sees them (the message content is the same for everyone) and
      // wrapped GM-only, so PF2e strips it for every other client.
      const details = renderDecisionDetailsHtml(buildDecisionDetails(r, { isGM: true }), { gmVisibility: true });
      const rowVisibility = r?.visibility === "gm" ? ` data-visibility="gm"` : "";
      return (
        `<li class="pf2edc-agent-action"${rowVisibility}>` +
        `${costGlyph(r?.cost)}<strong>${escapeHtml(r?.summary ?? "Action")}</strong>${target} ` +
        `<span class="pf2edc-agent-result pf2edc-agent-result-${tone}">${escapeHtml(r?.result?.text ?? "done")}</span>` +
        `${fallback}${note}${mythic}${stateNote}${rationale}${details}</li>`
      );
    })
    .join("");
  const roundLabel = Number.isFinite(round) ? ` — Round ${round}` : "";
  // #950: opens the AI Action Log pre-filtered to this combatant (bound in
  // module.mjs's renderChatMessageHTML hook).
  const logLink = combatantId
    ? ` <a class="pf2edc-agent-log-link" data-pf2edc-open-ai-log data-combatant-id="${escapeHtml(combatantId)}" title="AI Action Log"><i class="fa-solid fa-scroll"></i> log</a>`
    : "";
  return `<div class="pf2edc-agent-turn"><header class="pf2edc-agent-turn-header"><strong>AI turn</strong>${roundLabel}${logLink}</header><ol class="pf2edc-agent-actions">${rows}</ol></div>`;
}
