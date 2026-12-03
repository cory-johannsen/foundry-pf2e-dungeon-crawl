import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { buildDecisionDetails, renderDecisionDetailsHtml, confirmationClause } from "../scripts/ui/ai-decision-details.mjs";
import { buildAiLogView, visibleRecords } from "../scripts/ui/ai-action-log-view.mjs";
import { buildGmPageHtml, buildPublicPageHtml } from "../scripts/ai-history-pages.mjs";
import { decisionDetailFields } from "../scripts/dungeon-combat.mjs";

// #1188: the GM-confirmation record in the AI action history (#925/#953).

const conf = (answer, over = {}) => ({ requested: true, answer, answeredBy: "gm1", ms: 12300, ...over });
const rec = (over = {}) => ({
  combatantId: "c1", tokenId: "t1", round: 1, turn: 0, index: 0, candidateId: "npcSelf:ds1:pc", type: "npcSelf", cost: 3,
  summary: "Drain Soul", target: { id: "pc", name: "Valeros" }, result: { text: "Will DC 25: success", tone: "success" },
  gmNote: null, rationale: null, source: "model", visibility: "all", ...over,
});
const info = { c1: { name: "Soul Eater", img: null } };
const ALL = { combatantId: null, round: null };

describe("confirmationClause (#1188)", () => {
  it.each([
    ["allowed", "GM allowed"],
    ["alwaysAllowed", "GM allowed for the rest of this combat"],
    ["declined", "GM declined -- re-decided"],
    ["timedOut", "GM did not answer in time -- re-decided"],
    ["expired", "GM confirmation expired"],
  ])("%s -> %s", (answer, text) => {
    expect(confirmationClause(rec({ confirmation: conf(answer) }))).toBe(text);
  });
  it("is null without a (valid) confirmation", () => {
    expect(confirmationClause(rec())).toBeNull();
    expect(confirmationClause(rec({ confirmation: "x" }))).toBeNull();
    expect(confirmationClause(rec({ confirmation: { requested: true, answer: "bogus" } }))).toBeNull();
  });
});

describe("decision details carry the full confirmation record (#1188)", () => {
  it("shows the answer, who answered and how long it took", () => {
    const d = buildDecisionDetails(rec({ confirmation: conf("allowed") }), { isGM: true });
    expect(d.lines).toContain("GM confirmation: allowed by gm1 after 12.3 s");
    expect(renderDecisionDetailsHtml(d)).toContain("GM confirmation: allowed by gm1 after 12.3 s");
  });
  it("a declined record names the excluded (ability, target)", () => {
    const d = buildDecisionDetails(rec({ confirmation: conf("declined", { excluded: { abilitySlug: "drain-soul", abilityName: "Drain Soul", targetId: "pc", targetName: "Valeros" } }) }), { isGM: true });
    expect(d.lines.join("\n")).toContain("GM confirmation: declined by gm1 after 12.3 s");
    expect(d.lines.join("\n")).toContain("Excluded this turn: Drain Soul on Valeros");
  });
  it("a timeout has no answerer", () => {
    const d = buildDecisionDetails(rec({ confirmation: { requested: true, answer: "timedOut", ms: 120000 } }), { isGM: true });
    expect(d.lines).toContain("GM confirmation: timed out after 120.0 s");
  });
  it("is null for a non-GM, and a record without it renders as before", () => {
    expect(buildDecisionDetails(rec({ confirmation: conf("allowed") }), { isGM: false })).toBeNull();
    expect(buildDecisionDetails(rec(), { isGM: true })).toBeNull();
  });
});

describe("the AI log view (#1188)", () => {
  const withConf = rec({ confirmation: conf("declined") });
  it("gives the GM a clause on that row only", () => {
    const view = buildAiLogView([withConf, rec({ index: 1 })], info, { ...ALL, isGM: true });
    expect(view.rows[0].confirmationText).toBe("GM declined -- re-decided");
    expect(view.rows[1].confirmationText).toBeNull();
    expect(view.rows[0].detailsHtml).toContain("GM confirmation: declined");
  });
  it("never reaches a non-GM", () => {
    const view = buildAiLogView([withConf], info, { ...ALL, isGM: false });
    expect(view.rows[0].confirmationText).toBeNull();
    expect(JSON.stringify(view)).not.toMatch(/GM declined|GM confirmation|gm1/);
    expect(visibleRecords([withConf], false)[0]).not.toHaveProperty("confirmation");
  });
  it("the template shows the clause", () => {
    const template = readFileSync(new URL("../templates/ai-action-log.hbs", import.meta.url), "utf8");
    expect(template).toContain("this.confirmationText");
  });
});

describe("the history journal pages (#1188)", () => {
  const records = [rec({ confirmation: conf("allowed") })];
  it("the GM page shows the clause and the full record", () => {
    const html = buildGmPageHtml(records, { names: { c1: "Soul Eater" } });
    expect(html).toContain("GM allowed");
    expect(html).toContain("GM confirmation: allowed by gm1 after 12.3 s");
  });
  it("the public page shows nothing new", () => {
    const html = buildPublicPageHtml(records, { names: { c1: "Soul Eater" } });
    expect(html).not.toMatch(/GM allowed|GM confirmation|gm1/);
  });
  it("records without a confirmation render as before", () => {
    expect(buildGmPageHtml([rec()], { names: { c1: "x" } })).not.toContain("GM confirmation");
  });
});

describe("decisionDetailFields confirmation (#1188)", () => {
  it("passes a well-formed confirmation through", () => {
    expect(decisionDetailFields({ confirmation: conf("allowed") }).confirmation).toEqual(conf("allowed"));
  });
  it("drops a malformed one and adds nothing otherwise", () => {
    expect(decisionDetailFields({ confirmation: "x" })).toEqual({});
    expect(decisionDetailFields({ confirmation: { requested: true, answer: "bogus" } })).toEqual({});
    expect(decisionDetailFields({})).toEqual({});
  });
});
