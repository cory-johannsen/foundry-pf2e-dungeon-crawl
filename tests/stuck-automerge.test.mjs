import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { planActions, LABEL, MARKER_1, MARKER_2, BODY_1, BODY_2 } from "../tools/stuck-automerge.mjs";

// #2806: the pure planner. Fixture shapes are the live `gh pr list --json number,mergeStateStatus,autoMergeRequest,labels` output
// (checked 2026-12-19): autoMergeRequest an object when armed and null when not, labels an Array of { name }, mergeStateStatus a string.
const ARMED = { authorEmail: null, commitBody: "Refs #1, stays open", commitHeadline: "fix(#1): x", mergeMethod: "SQUASH", enabledAt: "2026-12-19T23:28:56Z", enabledBy: { login: "someone", is_bot: false } };
const pr = (number, mergeStateStatus, { armed = true, labels = [] } = {}) => ({ number, mergeStateStatus, autoMergeRequest: armed ? ARMED : null, labels: labels.map((name) => ({ name })) });
const NOW = "2026-12-20T01:00:00Z";
const ago = (min) => new Date(new Date(NOW).getTime() - min * 60000).toISOString();
const none = () => false;
const plan = (prs, o = {}) => planActions({ prs, now: NOW, labeledAtOf: () => null, hasComment: none, ...o });

describe("planActions", () => {
  it("a DIRTY auto-merge PR with no label gets the label, then comment 1", () => {
    expect(plan([pr(7, "DIRTY")])).toEqual([{ type: "label", number: 7 }, { type: "comment", number: 7, marker: MARKER_1, body: BODY_1 }]);
  });
  it("30 minutes after the labeled event, comment 2 once; at 29 nothing; and never twice", () => {
    const labelled = [pr(7, "DIRTY", { labels: [LABEL] })];
    const has1 = (n, m) => m === MARKER_1;
    expect(plan(labelled, { hasComment: has1, labeledAtOf: () => ago(31) })).toEqual([{ type: "comment", number: 7, marker: MARKER_2, body: BODY_2 }]);
    expect(plan(labelled, { hasComment: has1, labeledAtOf: () => ago(29) })).toEqual([]);
    expect(plan(labelled, { hasComment: () => true, labeledAtOf: () => ago(90) })).toEqual([]);
  });
  it("a label that appears without a recorded time never triggers comment 2", () => {
    expect(plan([pr(7, "DIRTY", { labels: [LABEL] })], { hasComment: (n, m) => m === MARKER_1 })).toEqual([]);
  });
  it("a human-removed label returns without repeating comment 1", () => {
    expect(plan([pr(7, "DIRTY")], { hasComment: (n, m) => m === MARKER_1 })).toEqual([{ type: "label", number: 7 }]);
  });
  it("a DIRTY PR without auto-merge, CLEAN, BLOCKED and UNKNOWN ones get nothing", () => {
    expect(plan([pr(1, "DIRTY", { armed: false }), pr(2, "CLEAN"), pr(3, "BLOCKED"), pr(4, "UNKNOWN"), pr(5, "BEHIND")])).toEqual([]);
  });
  it("a labelled PR that is no longer DIRTY loses the label; an UNKNOWN one (still computing) keeps it", () => {
    expect(plan([pr(7, "CLEAN", { labels: [LABEL] }), pr(8, "BLOCKED", { labels: [LABEL] }), pr(9, "UNKNOWN", { labels: [LABEL] }), pr(10, "DIRTY", { armed: false, labels: [LABEL] })]))
      .toEqual([{ type: "unlabel", number: 7 }, { type: "unlabel", number: 8 }, { type: "unlabel", number: 10 }]);
  });
  it("other labels do not count", () => {
    expect(plan([pr(7, "CLEAN", { labels: ["bug"] })])).toEqual([]);
  });
  it("no comment body contains an at-sign, and the actions follow PR order", () => {
    expect(BODY_1).not.toContain("@");
    expect(BODY_2).not.toContain("@");
    const out = plan([pr(9, "DIRTY"), pr(3, "DIRTY")]);
    expect(out.map((a) => a.number)).toEqual([9, 9, 3, 3]);
  });
});

describe("stuck-automerge workflow", () => {
  const yml = readFileSync(new URL("../.github/workflows/stuck-automerge.yml", import.meta.url), "utf8");
  it("runs every 15 minutes with narrow permissions, no secrets and a concurrency group", () => {
    expect(yml).toMatch(/cron: "\*\/15 \* \* \* \*"/);
    expect(yml).toMatch(/pull-requests: write/);
    expect(yml).toMatch(/issues: write/);
    expect(yml).toMatch(/contents: read/);
    expect(yml).toMatch(/GH_TOKEN: \$\{\{ github\.token \}\}/);
    expect(yml).not.toMatch(/secrets\./);
    expect(yml).toMatch(/group: stuck-automerge/);
    expect(yml).not.toMatch(/npm ci/);
  });
});
