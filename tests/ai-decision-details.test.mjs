import { describe, it, expect } from "vitest";
import {
  buildDecisionAlternatives,
  buildDecisionDetails,
  renderDecisionDetailsHtml,
  DECISION_ALTERNATIVES_CAP,
} from "../scripts/ui/ai-decision-details.mjs";

// #952: GM-only alternatives considered and decision metadata.

const cand = (i, over = {}) => ({ id: `c${i}`, type: "strike", summary: `Option ${i}`, ...over });

describe("buildDecisionAlternatives (#952)", () => {
  it("lists every candidate in offered order with the chosen one marked", () => {
    const { alternatives, moreCount } = buildDecisionAlternatives([cand(0), cand(1), cand(2)], "c1");
    expect(alternatives).toEqual([
      { id: "c0", summary: "Option 0", chosen: false },
      { id: "c1", summary: "Option 1", chosen: true },
      { id: "c2", summary: "Option 2", chosen: false },
    ]);
    expect(moreCount).toBe(0);
  });

  it("keeps exactly 12 without a moreCount when 12 were offered", () => {
    const list = Array.from({ length: 12 }, (_, i) => cand(i));
    const { alternatives, moreCount } = buildDecisionAlternatives(list, "c11");
    expect(DECISION_ALTERNATIVES_CAP).toBe(12);
    expect(alternatives).toHaveLength(12);
    expect(alternatives[11]).toMatchObject({ id: "c11", chosen: true });
    expect(moreCount).toBe(0);
  });

  it("caps at 12 and keeps the chosen candidate (first) even when it was offered past the cap", () => {
    const list = Array.from({ length: 20 }, (_, i) => cand(i));
    const { alternatives, moreCount } = buildDecisionAlternatives(list, "c17");
    expect(alternatives).toHaveLength(12);
    expect(alternatives[0]).toEqual({ id: "c17", summary: "Option 17", chosen: true });
    expect(alternatives.slice(1).map((a) => a.id)).toEqual(Array.from({ length: 11 }, (_, i) => `c${i}`));
    expect(alternatives.filter((a) => a.chosen)).toHaveLength(1);
    expect(moreCount).toBe(8);
  });

  it("caps an over-long list whose chosen id isn't in it (an external pick) at 12, none marked", () => {
    const list = Array.from({ length: 15 }, (_, i) => cand(i));
    const { alternatives, moreCount } = buildDecisionAlternatives(list, "zzz");
    expect(alternatives).toHaveLength(12);
    expect(alternatives.some((a) => a.chosen)).toBe(false);
    expect(moreCount).toBe(3);
  });

  it("falls back to the type for a missing summary and truncates very long ones", () => {
    const { alternatives } = buildDecisionAlternatives(
      [{ id: "a", type: "seek" }, { id: "b", type: "strike", summary: "x".repeat(300) }],
      "a",
    );
    expect(alternatives[0].summary).toBe("seek");
    expect(alternatives[1].summary.length).toBeLessThanOrEqual(100);
  });

  it("yields no alternatives (never throws) for a non-list", () => {
    expect(buildDecisionAlternatives(undefined, "a")).toEqual({ alternatives: [], moreCount: 0 });
    expect(buildDecisionAlternatives([null, 3], "a")).toEqual({ alternatives: [], moreCount: 0 });
  });
});

const record = {
  alternatives: [
    { id: "a", summary: "Strike Goblin", chosen: true },
    { id: "b", summary: "Strike Fighter", chosen: false },
  ],
  moreCount: 3,
  meta: {
    provider: "litellm",
    model: "openrouter/nvidia/nemotron-3.5-lightning:free",
    tier: "reasoning",
    clientMs: 2310,
    serverMs: 2140,
    usage: { promptTokens: 1830, completionTokens: 64, totalTokens: 1894 },
    costUsd: 0.0112,
  },
  fallbackReason: null,
};

describe("buildDecisionDetails (#952)", () => {
  it("returns strictly null for a non-GM user, whatever the record carries", () => {
    expect(buildDecisionDetails(record, { isGM: false })).toBeNull();
    expect(buildDecisionDetails(record, {})).toBeNull();
    expect(buildDecisionDetails(record)).toBeNull();
  });

  it("returns null when there is nothing to show", () => {
    expect(buildDecisionDetails({}, { isGM: true })).toBeNull();
    expect(buildDecisionDetails({ alternatives: [], meta: {} }, { isGM: true })).toBeNull();
    expect(buildDecisionDetails(null, { isGM: true })).toBeNull();
  });

  it("builds alternatives, moreCount and formatted lines for a GM", () => {
    const details = buildDecisionDetails(record, { isGM: true });
    expect(details.alternatives).toEqual([
      { summary: "Strike Goblin", chosen: true },
      { summary: "Strike Fighter", chosen: false },
    ]);
    expect(details.moreCount).toBe(3);
    expect(details.lines).toEqual([
      "Provider: litellm · Model: openrouter/nvidia/nemotron-3.5-lightning:free (reasoning tier)",
      "Latency: 2.3 s (server 2.1 s)",
      "Tokens: 1,894 (≈ $0.011)",
    ]);
  });

  it("shows the setup time (#1207) beside the latency line, and no line when absent", () => {
    const details = buildDecisionDetails(
      { meta: { provider: "laya", clientMs: 2000, setup: { totalMs: 11234, top: [{ name: "npcAbility", ms: 7810 }] } } },
      { isGM: true },
    );
    expect(details.lines).toEqual(["Provider: laya", "Latency: 2.0 s", "Setup: 11234 ms"]);
    expect(buildDecisionDetails({ meta: { provider: "laya", setup: "junk" } }, { isGM: true }).lines).toEqual(["Provider: laya"]);
  });

  it("names the model once when it is the tier alias itself", () => {
    const details = buildDecisionDetails({ meta: { provider: "litellm", model: "fast", tier: "fast" } }, { isGM: true });
    expect(details.lines).toEqual(["Provider: litellm · Model: fast"]);
  });

  it("omits a line for every absent field rather than printing undefined", () => {
    const details = buildDecisionDetails({ meta: { provider: "laya", serverMs: 50 } }, { isGM: true });
    expect(details.lines).toEqual(["Provider: laya", "Latency: server 0.1 s"]);
    expect(details.lines.join(" ")).not.toContain("undefined");
    expect(details.alternatives).toEqual([]);
  });

  it("formats a zero cost, a tiny cost and a cost without token counts", () => {
    expect(buildDecisionDetails({ meta: { usage: { totalTokens: 113 }, costUsd: 0 } }, { isGM: true }).lines).toEqual(["Tokens: 113 ($0)"]);
    expect(buildDecisionDetails({ meta: { usage: { totalTokens: 12 }, costUsd: 0.0004 } }, { isGM: true }).lines).toEqual(["Tokens: 12 (≈ $0.00040)"]);
    expect(buildDecisionDetails({ meta: { costUsd: 0.25 } }, { isGM: true }).lines).toEqual(["Cost: ≈ $0.250"]);
  });

  it("ignores malformed meta values instead of throwing", () => {
    const details = buildDecisionDetails(
      { alternatives: [{ id: "a", summary: "A", chosen: true }], meta: { clientMs: "slow", usage: "lots", costUsd: NaN, provider: 7 } },
      { isGM: true },
    );
    expect(details.lines).toEqual([]);
    expect(buildDecisionDetails({ meta: "nonsense" }, { isGM: true })).toBeNull();
  });

  it("words each fallback reason", () => {
    const lines = (fallbackReason, meta = { provider: "heuristic" }) => buildDecisionDetails({ fallbackReason, meta }, { isGM: true }).lines;
    expect(lines("timeout", { provider: "heuristic", timeoutMs: 45000 })).toEqual(["Provider: heuristic", "Fallback: timed out after 45 s"]);
    expect(lines("timeout")).toContain("Fallback: timed out");
    // #1205: the pending phase, when recorded.
    expect(lines("timeout", { provider: "heuristic", timeoutMs: 45000, timeoutPhase: "candidates" })).toEqual([
      "Provider: heuristic",
      "Fallback: timed out after 45 s while waiting on the candidates call",
    ]);
    expect(lines("timeout", { provider: "heuristic", timeoutMs: 45000, timeoutPhase: "bogus" })).toContain("Fallback: timed out after 45 s");
    expect(lines("error")).toContain("Fallback: the decision call failed");
    expect(lines("apply-error")).toContain("Fallback: applying the decision failed");
    expect(lines("unconfigured")).toContain("Fallback: no agent service configured");
  });

  it("truncates a very long stored alternative summary for display", () => {
    const details = buildDecisionDetails({ alternatives: [{ id: "a", summary: "x".repeat(200), chosen: true }] }, { isGM: true });
    expect(details.alternatives[0].summary.length).toBeLessThanOrEqual(100);
  });
});

describe("renderDecisionDetailsHtml (#952)", () => {
  it("renders nothing for null (a non-GM's details)", () => {
    expect(renderDecisionDetailsHtml(null)).toBe("");
    expect(renderDecisionDetailsHtml(buildDecisionDetails(record, { isGM: false }))).toBe("");
  });

  it("renders a collapsed disclosure with the chosen alternative marked, +N more, and the lines", () => {
    const html = renderDecisionDetailsHtml(buildDecisionDetails(record, { isGM: true }));
    expect(html.startsWith('<details class="pf2edc-ai-details"><summary>Details</summary>')).toBe(true);
    expect(html).not.toMatch(/<details[^>]*\sopen[\s>=]/);
    expect(html).toContain('<li class="pf2edc-ai-alternative pf2edc-ai-alternative-chosen"><strong>Strike Goblin</strong> (chosen)</li>');
    expect(html).toContain('<li class="pf2edc-ai-alternative">Strike Fighter</li>');
    expect(html).toContain("+3 more");
    expect(html).toContain("<div>Latency: 2.3 s (server 2.1 s)</div>");
    expect(html).not.toContain("data-visibility");
  });

  it("marks the disclosure GM-only for a public chat card", () => {
    const html = renderDecisionDetailsHtml(buildDecisionDetails(record, { isGM: true }), { gmVisibility: true });
    expect(html.startsWith('<details class="pf2edc-ai-details" data-visibility="gm">')).toBe(true);
  });

  it("escapes hostile summaries and metadata", () => {
    const html = renderDecisionDetailsHtml(
      buildDecisionDetails({ alternatives: [{ id: "a", summary: "<script>x", chosen: true }], meta: { provider: "<img>" } }, { isGM: true }),
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img>");
    expect(html).toContain("&lt;script&gt;x");
  });
});

describe("candidate stage block (#1009)", () => {
  const stage = {
    meta: { provider: "litellm", model: "reasoning", tier: "reasoning", serverMs: 3120, clientMs: 3300, usage: { totalTokens: 4392 }, costUsd: 0.021 },
    vocabulary: { total: 31, byType: { maneuver: 6, feat: 9, npcAbility: 2 }, ids: ["maneuver:trip:opp1"], moreCount: 30 },
    picks: {
      returned: 8,
      accepted: 6,
      dropped: [
        { id: "maneuver:shove:opp9", reason: "wrong-target" },
        { id: "feat:nope", reason: "unknown-id" },
      ],
      droppedMore: 0,
    },
  };

  it("builds the stage lines for a GM", () => {
    const d = buildDecisionDetails({ candidateStage: stage }, { isGM: true });
    expect(d.stage.lines).toEqual([
      "Candidate stage: 31 options → 8 picks (6 accepted, 2 dropped)",
      "Provider: litellm · Model: reasoning · 3.3 s (server 3.1 s)",
      "Tokens: 4,392 (≈ $0.021)",
      "Vocabulary: maneuver 6, feat 9, npcAbility 2",
      "Dropped: maneuver:shove:opp9 (wrong target)",
      "Dropped: feat:nope (not in the offered options)",
    ]);
  });

  it("is null for a non-GM", () => {
    expect(buildDecisionDetails({ candidateStage: stage }, { isGM: false })).toBeNull();
  });

  it("returns details for a record carrying only a candidateStage, and stage null otherwise", () => {
    expect(buildDecisionDetails({ candidateStage: stage }, { isGM: true })).not.toBeNull();
    const d = buildDecisionDetails({ alternatives: [{ summary: "x", chosen: true }] }, { isGM: true });
    expect(d.stage).toBeNull();
  });

  it("shows no Model/Tokens lines when meta is missing", () => {
    const d = buildDecisionDetails({ candidateStage: { vocabulary: stage.vocabulary, picks: stage.picks } }, { isGM: true });
    expect(d.stage.lines.some((l) => /Model|Tokens|Cost/.test(l))).toBe(false);
    expect(d.stage.lines.join("\n")).not.toMatch(/undefined|NaN/);
  });

  it.each([["junk"], [[]], [{}]])("treats candidateStage %j as no stage", (candidateStage) => {
    expect(buildDecisionDetails({ candidateStage, alternatives: [{ summary: "x" }] }, { isGM: true }).stage).toBeNull();
    expect(buildDecisionDetails({ candidateStage }, { isGM: true })).toBeNull();
  });

  it("escapes HTML in ids and reasons", () => {
    const hostile = { picks: { returned: 1, accepted: 0, dropped: [{ id: "<img onerror=x>", reason: "<b>" }], droppedMore: 0 } };
    const html = renderDecisionDetailsHtml(buildDecisionDetails({ candidateStage: hostile }, { isGM: true }));
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;img onerror=x&gt;");
  });

  it("bounds a hand-edited oversized dropped list to 12 lines plus a more line", () => {
    const dropped = Array.from({ length: 30 }, (_, i) => ({ id: `feat:f${i}`, reason: "duplicate" }));
    const d = buildDecisionDetails({ candidateStage: { picks: { returned: 30, accepted: 0, dropped, droppedMore: 0 } } }, { isGM: true });
    expect(d.stage.lines.filter((l) => l.startsWith("Dropped:"))).toHaveLength(12);
    expect(d.stage.lines.at(-1)).toBe("+18 more dropped");
  });

  it("renders the block exactly once with a stage and not at all without", () => {
    const withStage = renderDecisionDetailsHtml(buildDecisionDetails({ candidateStage: stage }, { isGM: true }));
    expect(withStage.split("pf2edc-ai-candidate-stage").length - 1).toBe(1);
    const without = renderDecisionDetailsHtml(buildDecisionDetails({ alternatives: [{ summary: "x" }] }, { isGM: true }));
    expect(without).not.toContain("pf2edc-ai-candidate-stage");
  });
});

describe("candidate stage failure details (#1148)", () => {
  const failed = (over = {}) => ({
    status: "timeout", reason: "no response after 20 s", httpStatus: null, fallback: true, deterministicUsed: true,
    meta: { clientMs: 20000 },
    vocabulary: { total: 3, byType: { maneuver: 3 }, ids: [], moreCount: 0 },
    picks: { returned: 0, accepted: 0, dropped: [], droppedMore: 0 },
    ...over,
  });

  it("renders the failed lines: status, seconds, deterministic note and reason", () => {
    const d = buildDecisionDetails({ candidateStage: failed() }, { isGM: true });
    expect(d.stage.lines[0]).toBe("Candidate stage: failed (timeout) after 20.0 s — used deterministic candidates");
    expect(d.stage.lines).toContain("Reason: no response after 20 s");
    expect(d.stage.lines).toContain("Vocabulary: maneuver 3");
    expect(d.stage.lines.join("\n")).not.toMatch(/picks|undefined|NaN/);
  });

  it("folds the HTTP status into the first line", () => {
    const d = buildDecisionDetails({ candidateStage: failed({ status: "http", httpStatus: 502, reason: "boom", meta: { clientMs: 1200 } }) }, { isGM: true });
    expect(d.stage.lines[0]).toBe("Candidate stage: failed (http, HTTP 502) after 1.2 s — used deterministic candidates");
    expect(d.stage.lines[1]).toBe("Reason: boom");
  });

  it("ok-empty is a quiet note with no badge", () => {
    const stage = { status: "ok-empty", fallback: false, vocabulary: { total: 3 }, picks: { returned: 0, accepted: 0, dropped: [], droppedMore: 0 } };
    const d = buildDecisionDetails({ candidateStage: stage }, { isGM: true });
    expect(d.stage.lines[0]).toBe("Candidate stage: no picks proposed");
    expect(d.badges).toEqual([]);
    expect(renderDecisionDetailsHtml(d)).not.toContain("pf2edc-ai-badge");
  });

  it("ok and a missing status render the existing #1009 lines unchanged", () => {
    const base = { vocabulary: { total: 31, byType: {} }, picks: { returned: 8, accepted: 6, dropped: [], droppedMore: 0 } };
    const old = buildDecisionDetails({ candidateStage: base }, { isGM: true });
    const ok = buildDecisionDetails({ candidateStage: { ...base, status: "ok", fallback: false } }, { isGM: true });
    expect(old.stage.lines).toEqual(["Candidate stage: 31 options → 8 picks (6 accepted)"]);
    expect(ok.stage.lines).toEqual(old.stage.lines);
    expect(old.badges).toEqual([]);
    expect(ok.badges).toEqual([]);
  });

  it("joins both fallbacks into one line, replacing the plain Fallback line", () => {
    const d = buildDecisionDetails({ candidateStage: failed(), fallbackReason: "error" }, { isGM: true });
    expect(d.lines).toContain("Candidate stage fell back (timeout, 20.0 s) → deterministic candidates; decision stage fell back (the decision call failed)");
    expect(d.lines.some((l) => l.startsWith("Fallback:"))).toBe(false);
  });

  it("candidate-only and decision-only render individually", () => {
    const candOnly = buildDecisionDetails({ candidateStage: failed() }, { isGM: true });
    expect(candOnly.lines.join("\n")).not.toContain("decision stage fell back");
    const decOnly = buildDecisionDetails({ fallbackReason: "error", candidateStage: { status: "ok", vocabulary: { total: 1 } } }, { isGM: true });
    expect(decOnly.lines).toContain("Fallback: the decision call failed");
    expect(decOnly.lines.join("\n")).not.toContain("Candidate stage fell back");
  });

  it("badges: ['fallback'] and an escaped span inside the summary", () => {
    const d = buildDecisionDetails({ candidateStage: failed() }, { isGM: true });
    expect(d.badges).toEqual(["fallback"]);
    const html = renderDecisionDetailsHtml(d);
    expect(html).toContain('<summary>Details <span class="pf2edc-ai-badge">fallback</span></summary>');
  });

  it("escapes the reason", () => {
    const html = renderDecisionDetailsHtml(buildDecisionDetails({ candidateStage: failed({ reason: "<img onerror=x>" }) }, { isGM: true }));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img onerror=x&gt;");
  });

  it("caps a hand-edited huge reason at 160 chars on one line", () => {
    const d = buildDecisionDetails({ candidateStage: failed({ reason: "x\n".repeat(400) }) }, { isGM: true });
    const line = d.stage.lines.find((l) => l.startsWith("Reason: "));
    expect(line.length).toBeLessThanOrEqual("Reason: ".length + 160);
    expect(line).not.toContain("\n");
  });

  it("is strictly null for a non-GM", () => {
    expect(buildDecisionDetails({ candidateStage: failed(), fallbackReason: "error" }, { isGM: false })).toBeNull();
  });

  it("tolerates odd hand-edited fields without throwing", () => {
    for (const odd of [
      { status: 5, reason: {}, fallback: "yes", meta: "x" },
      { status: "http", reason: null, httpStatus: "502", meta: { clientMs: "NaN" } },
      { status: "bogus", fallback: true },
      { status: "timeout", meta: { clientMs: -5 }, reason: ["a"] },
    ]) {
      expect(() => renderDecisionDetailsHtml(buildDecisionDetails({ candidateStage: odd, fallbackReason: 7 }, { isGM: true }))).not.toThrow();
    }
    const unknown = buildDecisionDetails({ candidateStage: { status: "bogus", fallback: true, vocabulary: { total: 1 } } }, { isGM: true });
    expect(unknown.badges).toEqual([]);
  });
});
