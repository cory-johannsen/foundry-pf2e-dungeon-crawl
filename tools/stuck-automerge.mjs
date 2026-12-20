#!/usr/bin/env node
// #2806: flags auto-merge PRs stuck DIRTY (conflicting with main, so auto-merge can never fire). First sight: the `needs-rebase`
// label and comment 1; 30 minutes after the label's `labeled` event, if the PR is still DIRTY, comment 2 once; a PR that is no
// longer DIRTY loses the label. Node built-ins and the gh CLI only. Comments never contain an at-sign (every agent's PRs carry the
// owner's login, so an at-mention would notify the owner).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LABEL = "needs-rebase";
export const MARKER_1 = "<!-- stuck-automerge:1 -->";
export const MARKER_2 = "<!-- stuck-automerge:2 -->";
export const SECOND_AFTER_MS = 30 * 60 * 1000;

export const BODY_1 = `${MARKER_1}\nThis pull request conflicts with main (merge state DIRTY), so its armed auto-merge cannot fire until the branch is rebased onto main. Rebase it, regenerate nothing by hand (the generated docs are rebuilt by CI), and push.`;
export const BODY_2 = `${MARKER_2}\nThis pull request has now been conflicting with main for 30 minutes with auto-merge armed and nothing has moved. It is stuck: it needs a rebase onto main before it can merge.`;

const hasLabel = (pr) => (pr.labels ?? []).some((l) => (l?.name ?? l) === LABEL);

/**
 * The actions for one pass, in PR order. `prs` is the `gh pr list --json number,mergeStateStatus,autoMergeRequest,labels` output,
 * `labeledAtOf(number)` the ISO time of the PR's latest `needs-rebase` labeled event (or null), `hasComment(number, marker)` whether
 * a comment with that hidden marker exists. `{ type: "label" | "unlabel", number }` or `{ type: "comment", number, marker, body }`.
 */
export function planActions({ prs, now, labeledAtOf, hasComment }) {
  const actions = [];
  const nowMs = new Date(now).getTime();
  for (const pr of prs ?? []) {
    const n = pr.number;
    const stuck = pr.mergeStateStatus === "DIRTY" && pr.autoMergeRequest != null;
    const labelled = hasLabel(pr);
    if (stuck) {
      if (!labelled) actions.push({ type: "label", number: n });
      if (!hasComment(n, MARKER_1)) actions.push({ type: "comment", number: n, marker: MARKER_1, body: BODY_1 });
      if (labelled && !hasComment(n, MARKER_2)) {
        const at = labeledAtOf(n);
        if (at && nowMs - new Date(at).getTime() >= SECOND_AFTER_MS) actions.push({ type: "comment", number: n, marker: MARKER_2, body: BODY_2 });
      }
    } else if (labelled && pr.mergeStateStatus !== "UNKNOWN") {
      actions.push({ type: "unlabel", number: n });
    }
  }
  return actions;
}

const gh = (args, input) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, input, stdio: ["pipe", "pipe", "pipe"] });
const ghJson = (args) => JSON.parse(gh(args) || "null");

/** Creates the label once, at run time, when the repository has none. */
function ensureLabel(repo) {
  const names = ghJson(["label", "list", "--repo", repo, "--limit", "200", "--json", "name"]).map((l) => l.name);
  if (!names.includes(LABEL)) gh(["label", "create", LABEL, "--repo", repo, "--color", "B60205", "--description", "Auto-merge is armed but the branch conflicts with main: rebase it"]);
}

/** One live pass. Never throws on one PR failing: it logs and goes on. Returns the actions it attempted. */
export function runOnce(repo = process.env.GITHUB_REPOSITORY, now = new Date().toISOString()) {
  const prs = ghJson(["pr", "list", "--repo", repo, "--state", "open", "--limit", "200", "--json", "number,mergeStateStatus,autoMergeRequest,labels"]);
  const relevant = prs.filter((p) => hasLabel(p) || (p.mergeStateStatus === "DIRTY" && p.autoMergeRequest != null));
  const labeledAt = new Map();
  const bodies = new Map();
  for (const p of relevant) {
    try {
      const events = ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues/${p.number}/events`]).flat();
      const times = events.filter((e) => e.event === "labeled" && e.label?.name === LABEL).map((e) => e.created_at).sort();
      labeledAt.set(p.number, times.at(-1) ?? null);
      const comments = ghJson(["api", "--paginate", "--slurp", `repos/${repo}/issues/${p.number}/comments`]).flat();
      bodies.set(p.number, comments.map((c) => c.body ?? "").join("\n"));
    } catch (err) {
      console.error(`stuck-automerge: PR #${p.number}: could not read its events or comments: ${err.message}`);
    }
  }
  const actions = planActions({
    prs: relevant.filter((p) => bodies.has(p.number)),
    now,
    labeledAtOf: (n) => labeledAt.get(n) ?? null,
    hasComment: (n, marker) => (bodies.get(n) ?? "").includes(marker),
  });
  let labelReady = false;
  for (const a of actions) {
    try {
      if (a.type === "label") {
        if (!labelReady) { ensureLabel(repo); labelReady = true; }
        gh(["api", "-X", "POST", `repos/${repo}/issues/${a.number}/labels`, "-f", `labels[]=${LABEL}`]);
      } else if (a.type === "unlabel") {
        gh(["api", "-X", "DELETE", `repos/${repo}/issues/${a.number}/labels/${LABEL}`]);
      } else {
        gh(["api", "-X", "POST", `repos/${repo}/issues/${a.number}/comments`, "-f", `body=${a.body}`]);
      }
      console.log(`stuck-automerge: #${a.number} ${a.type}`);
    } catch (err) {
      console.error(`stuck-automerge: #${a.number} ${a.type} failed: ${err.message}`);
    }
  }
  return actions;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runOnce();
