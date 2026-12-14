// #2802: the AI-turn card of a feat executor that returns {results} (and no `text`) must list those results, not "done".
// Real path: applyAgentDecision -> executeFeatCandidate -> executeGunslingerFeat -> executePairedShots, then the logged card record
// (combat flag agentLog, written by recordAgentAction through describeAgentAction). The other result-returning feat executors
// (Penetrating Fire, Trick Shot, Twin Shot, Reload, Demoralize-style) are checked with the entry shapes their executors return.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { psSetup, turnState } from "./helpers/paired-shots-fixture.mjs";

beforeEach(() => {
  installGlobals();
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
});
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

describe("Paired Shots through the real decision path puts its results on the card", () => {
  it("the logged card record lists each pistol's outcome, not just 'done'", async () => {
    const s = psSetup();
    const [entry] = (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.gunslingerKind === "pairedShots");
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    await getPendingAgentTurn(s.combat);
    await applyAgentDecision(s.combat, "gs", `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`, "r");
    const log = s.combat.getFlag("pf2e-dungeon-crawl", "agentLog") ?? [];
    const record = log.find((r) => r.kind === "gunslinger");
    expect(record).toBeTruthy();
    expect(record.result.text).not.toBe("done");
    expect(record.result.text).toMatch(/;/); // two pistols: two entries joined
  });
});

const describe2 = (candidate, result) => describeAgentAction({ type: "feat", targetId: "t1", ...candidate }, result, { nameOf: (id) => ({ t1: "Orc", t2: "Troll" })[id] ?? null }).result;

describe("every feat executor that returns {results} renders them (entry shapes as the executors return them)", () => {
  it("Penetrating Fire: near and far target entries", () => {
    const r = describe2({ kind: "gunslinger", gunslingerKind: "penetratingFire" }, {
      performed: true, attacks: 2, strikeRecords: [],
      results: [{ targetId: "t1", text: "Rifle: hit", tone: "success" }, { targetId: "t2", text: "Troll: no AC -- resolve by hand", tone: "neutral" }],
    });
    expect(r.text).toBe("Orc: Rifle: hit; Troll: no AC -- resolve by hand");
    expect(r.tone).toBe("neutral");
  });
  it("Twin Shot / Trick Shot style entries: tone aggregates (all success -> success)", () => {
    const r = describe2({ kind: "gunslinger" }, { performed: true, attacks: 2, results: [{ targetId: "t1", text: "Pistol: hit", tone: "success" }, { targetId: "t1", text: "Orc is knocked Prone", tone: "success" }] });
    expect(r.tone).toBe("success");
    expect(r.text).toBe("Orc: Pistol: hit; Orc is knocked Prone");
  });
  it("an executor's own text still wins over its results (Reload, mandible-style)", () => {
    expect(describe2({ kind: "reload" }, { performed: true, results: [], text: "Reloaded the Pistol", tone: "success" })).toEqual({ text: "Reloaded the Pistol", tone: "success" });
  });
  it("empty results with no other shape stay 'done'", () => {
    expect(describe2({ kind: "gunslinger" }, { performed: true, results: [] }).text).toBe("done");
  });
  it("strikeOutcomes keep their own rendering when there are no results", () => {
    expect(describe2({ kind: "composite" }, { performed: true, strikeOutcomes: ["success"] }).text).toBe("hit");
  });
});
