// #4214 suspect (4): a leftover hosted (GM-less) run entry whose scene is gone. The module reads isGmLessCombat from the COMBAT'S OWN scene's entry, so a stale entry elsewhere must not
// change a combat's reactions (pinned), and the GM is told about the stale entry at ready (read-only: nothing is deleted). LIVE shapes: dungeonRuns is `{ [sceneId]: state }`, scenes a Collection.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { staleHostedRuns, createStaleRunWarner } from "../scripts/stale-run-entries.mjs";
import { isGmLessRunState } from "../scripts/npc-reactions.mjs";

const runs = {
  S_GONE: { hostUserId: "u1", completed: false },
  S_GONE_DONE: { hostUserId: "u1", completed: true },
  S_GONE_NOHOST: { hostUserId: null, completed: false },
  S_LIVE: { hostUserId: "u2", completed: false },
  S_LIVE_GM: { completed: false },
};
const hasScene = (id) => id.startsWith("S_LIVE");

describe("staleHostedRuns (#4214)", () => {
  it("lists only hosted, uncompleted entries whose scene no longer exists", () => {
    expect(staleHostedRuns(runs, hasScene)).toEqual([{ sceneId: "S_GONE", hostUserId: "u1" }]);
  });
  it("is empty for no runs, unreadable runs or no scene test", () => {
    expect(staleHostedRuns({}, hasScene)).toEqual([]);
    expect(staleHostedRuns(null, hasScene)).toEqual([]);
    expect(staleHostedRuns(runs, null)).toEqual([]);
  });
  it("the per-combat GM-less test reads only the combat's own scene entry (a stale entry elsewhere changes nothing)", () => {
    expect(isGmLessRunState(runs.S_LIVE_GM)).toBe(false);
    expect(isGmLessRunState(runs.S_GONE)).toBe(true); // only a combat ON that scene would read it
    const src = readFileSync(new URL("../scripts/combat-primitives.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/export function isGmLessCombat\(combat\) \{\s*try \{\s*return isGmLessRunState\(getRunState\(combat\.scene\?\.id\)\);/);
  });
});

describe("the ready warning (#4214)", () => {
  let posted;
  let toasts;
  beforeEach(() => {
    posted = [];
    toasts = [];
  });
  const mk = (over = {}) => createStaleRunWarner({
    getRuns: () => runs, hasScene, isActiveGm: () => true, post: async (h) => void posted.push(h), notify: (m) => toasts.push(m), t: (k, d) => `${k}${JSON.stringify(d)}`, ...over,
  });
  it("tells the active GM once, naming the scene id and host, and deletes nothing", () => {
    const warn = mk();
    expect(warn()).toBe(true);
    expect(warn()).toBe(false);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toContain("S_GONE");
    expect(posted[0]).toContain("u1");
    expect(toasts).toHaveLength(1);
  });
  it("says nothing with no stale entry, or on a client that is not the active GM", () => {
    expect(mk({ getRuns: () => ({ S_LIVE: runs.S_LIVE }) })()).toBe(false);
    expect(mk({ isActiveGm: () => false })()).toBe(false);
    expect(posted).toHaveLength(0);
  });
  it("never throws when the runs are unreadable", () => {
    expect(mk({ getRuns: () => { throw new Error("no setting"); } })()).toBe(false);
  });
  it("module.mjs runs it at ready", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => warnStaleRunEntriesLive\(\)\);/);
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Dungeon.StaleRunWarn"]).toBeTruthy();
    expect(lang["PF2EDC.Dungeon.StaleRunToast"]).toBeTruthy();
  });
});
