// #950: pure filtering/redaction for the AI Action Log window. Records use
// the real shape #925's recordAgentAction (dungeon-combat.mjs) writes.
import { describe, it, expect } from "vitest";
import {
  advanceRoundState,
  buildAiLogView,
  countCandidateStageFallbacks,
  logCombatantLabel,
  mythicClause,
  parseRoundKey,
  roundCounts,
  roundKey,
  visibleRecords,
} from "../scripts/ui/ai-action-log-view.mjs";

const info = {
  c1: { name: "Goblin", img: "goblin.webp" },
  c2: { name: "Fighter", img: "fighter.webp" },
  c3: { name: "Shadow", img: "shadow.webp" },
};

function rec(over) {
  return {
    combatantId: "c1",
    tokenId: "t1",
    round: 1,
    turn: 0,
    index: 0,
    candidateId: "x",
    type: "strike",
    kind: null,
    cost: 1,
    summary: "Dagger",
    target: { id: "c2", name: "Fighter" },
    result: { text: "hit", tone: "success" },
    gmNote: null,
    rationale: null,
    source: "model",
    visibility: "all",
    ...over,
  };
}

const records = [
  rec({ rationale: "Closest.", gmNote: "DC 18" }),
  rec({ combatantId: "c2", tokenId: "t2", turn: 1, summary: "Longsword", target: { id: "c1", name: "Goblin" }, result: { text: "miss", tone: "failure" }, source: "fallback" }),
  rec({ combatantId: "c3", tokenId: "t3", round: 2, summary: "Claw", rationale: "Hidden monster logic.", visibility: "gm" }),
];

const ALL = { combatantId: null, round: null };

describe("buildAiLogView (#950)", () => {
  it("shows every row, with rationale, GM note and fallback tag, to a GM", () => {
    const view = buildAiLogView(records, info, { ...ALL, isGM: true });
    expect(view.rows).toHaveLength(3);
    expect(view.rows[0].rationale).toBe("Closest.");
    expect(view.rows[0].gmNote).toBe("DC 18");
    expect(view.rows[1].fallback).toBe(true);
    expect(view.rows[2].gmOnly).toBe(true);
  });

  it("drops GM-only rows and strips rationale/GM note/fallback for a non-GM", () => {
    const view = buildAiLogView(records, info, { ...ALL, isGM: false });
    expect(view.rows).toHaveLength(2);
    expect(view.rows.map((r) => r.combatantId)).toEqual(["c1", "c2"]);
    for (const row of view.rows) {
      expect(row.rationale).toBeNull();
      expect(row.gmNote).toBeNull();
      expect(row.fallback).toBe(false);
      expect(row.gmOnly).toBe(false);
      expect(row.source).toBeUndefined();
      expect(JSON.stringify(row)).not.toContain("Closest.");
      expect(JSON.stringify(row)).not.toContain("DC 18");
    }
  });

  it("builds the combatant/round option lists from visible rows only (never reveals the hidden actor to a player)", () => {
    const view = buildAiLogView(records, info, { ...ALL, isGM: false });
    expect(view.combatants).toEqual([
      { id: "c1", name: "Goblin" },
      { id: "c2", name: "Fighter" },
    ]);
    expect(view.rounds).toEqual([1]);
  });

  it("a GM sees the hidden actor and its round in the option lists", () => {
    const view = buildAiLogView(records, info, { ...ALL, isGM: true });
    expect(view.combatants.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
    expect(view.rounds).toEqual([1, 2]);
  });

  it("applies the combatant filter and marks the selected option", () => {
    const view = buildAiLogView(records, info, { combatantId: "c1", round: null, isGM: true });
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0].combatantId).toBe("c1");
    expect(view.combatants.find((c) => c.id === "c1").selected).toBe(true);
    expect(view.selectedCombatantId).toBe("c1");
  });

  it("applies the round filter (a string round from a <select> works too)", () => {
    for (const round of [2, "2"]) {
      const view = buildAiLogView(records, info, { combatantId: null, round, isGM: true });
      expect(view.rows).toHaveLength(1);
      expect(view.rows[0].round).toBe(2);
      expect(view.selectedRound).toBe(2);
      expect(view.roundOptions.find((r) => r.value === 2).selected).toBe(true);
    }
  });

  it("a filter value absent from the visible log is treated as \"all\" (no rows silently hidden)", () => {
    const stale = buildAiLogView(records, info, { combatantId: "does-not-exist", round: 9, isGM: true });
    expect(stale.rows).toHaveLength(3);
    expect(stale.selectedCombatantId).toBeNull();
    expect(stale.selectedRound).toBeNull();
    // A player pre-filtered to the hidden actor sees everything they may see.
    const hidden = buildAiLogView(records, info, { combatantId: "c3", round: null, isGM: false });
    expect(hidden.rows).toHaveLength(2);
  });

  it("keeps log order, and carries what a row renders", () => {
    const view = buildAiLogView(records, info, { ...ALL, isGM: true });
    expect(view.rows.map((r) => r.summary)).toEqual(["Dagger", "Longsword", "Claw"]);
    expect(view.rows[0]).toMatchObject({
      combatantName: "Goblin",
      img: "goblin.webp",
      tokenId: "t1",
      round: 1,
      turn: 0,
      cost: 1,
      targetName: "Fighter",
      resultText: "hit",
      tone: "success",
    });
  });

  it("handles a malformed (non-array) log as empty", () => {
    for (const bad of [null, undefined, {}, "x"]) {
      expect(buildAiLogView(bad, info, { ...ALL, isGM: true })).toMatchObject({ rows: [], combatants: [], rounds: [] });
    }
  });

  it("skips malformed entries and fills missing fields with generic labels, never throws", () => {
    const view = buildAiLogView(
      [null, "junk", { combatantId: "ghost", round: 1 }],
      {},
      { ...ALL, isGM: true },
    );
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({
      combatantName: "Unknown",
      img: null,
      summary: "Action",
      targetName: null,
      resultText: "done",
      tone: "neutral",
      tokenId: null,
      cost: null,
    });
  });

  it("an unknown result tone renders as neutral", () => {
    const view = buildAiLogView([rec({ result: { text: "x", tone: "weird" } })], info, { ...ALL, isGM: true });
    expect(view.rows[0].tone).toBe("neutral");
  });
});

describe("logCombatantLabel (#950)", () => {
  const combatant = (playersCanSeeName) => ({ name: "Combatant", token: { name: "Ogre", playersCanSeeName } });

  it("uses the token name", () => {
    expect(logCombatantLabel(combatant(true), { isGM: false, hideNames: true })).toBe("Ogre");
  });

  it("hides a name PF2e hides from players", () => {
    expect(logCombatantLabel(combatant(false), { isGM: false, hideNames: true })).toBe("Unknown creature");
  });

  it("a GM always sees the real name; the setting off never hides it", () => {
    expect(logCombatantLabel(combatant(false), { isGM: true, hideNames: true })).toBe("Ogre");
    expect(logCombatantLabel(combatant(false), { isGM: false, hideNames: false })).toBe("Ogre");
  });

  it("falls back to the combatant name, then null", () => {
    expect(logCombatantLabel({ name: "Bob" }, { isGM: false, hideNames: false })).toBe("Bob");
    expect(logCombatantLabel(null, { isGM: false, hideNames: false })).toBeNull();
  });
});

describe("visibleRecords (#951: the shared visibility rule)", () => {
  it("returns a GM every well-formed record unchanged, in log order", () => {
    const out = visibleRecords(records, true);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe(records[0]);
    expect(out.map((r) => r.summary)).toEqual(["Dagger", "Longsword", "Claw"]);
  });

  it("drops GM-only records for a non-GM and strips every GM-only field", () => {
    const out = visibleRecords(records, false);
    expect(out.map((r) => r.combatantId)).toEqual(["c1", "c2"]);
    for (const r of out) {
      expect(r).not.toHaveProperty("rationale");
      expect(r).not.toHaveProperty("gmNote");
      expect(r).not.toHaveProperty("source");
      expect(r).not.toHaveProperty("candidateId");
      expect(JSON.stringify(r)).not.toContain("Closest.");
      expect(JSON.stringify(r)).not.toContain("DC 18");
    }
    expect(out[0]).toMatchObject({ summary: "Dagger", target: { id: "c2", name: "Fighter" }, result: { text: "hit", tone: "success" }, round: 1, index: 0 });
  });

  it("never mutates the stored records", () => {
    const copy = JSON.parse(JSON.stringify(records));
    visibleRecords(records, false);
    expect(records).toEqual(copy);
  });

  it("treats anything but true as non-GM", () => {
    for (const isGM of [undefined, null, "yes", 1]) {
      expect(visibleRecords(records, isGM).some((r) => r.visibility === "gm")).toBe(false);
    }
  });

  it("reads a malformed log as empty and skips malformed entries", () => {
    for (const bad of [null, undefined, {}, "x"]) expect(visibleRecords(bad, true)).toEqual([]);
    expect(visibleRecords([null, "junk", 3, { combatantId: "c1" }], false)).toEqual([{ combatantId: "c1" }]);
  });

  it("buildAiLogView shows exactly the records visibleRecords lets through", () => {
    for (const isGM of [true, false]) {
      const view = buildAiLogView(records, info, { ...ALL, isGM });
      expect(view.rows.map((r) => r.summary)).toEqual(visibleRecords(records, isGM).map((r) => r.summary));
    }
  });
});

describe("decision details (#952)", () => {
  const detailed = [
    rec({
      alternatives: [{ id: "x", summary: "Dagger vs Fighter", chosen: true }, { id: "y", summary: "Secret flank route", chosen: false }],
      moreCount: 4,
      meta: { provider: "litellm", model: "secret-model", tier: "fast", clientMs: 1200, serverMs: 1000, usage: { totalTokens: 50 }, costUsd: 0.5 },
    }),
    rec({ index: 1, source: "fallback", fallbackReason: "error", meta: { provider: "heuristic" } }),
  ];
  const DETAIL_FIELDS = ["alternatives", "moreCount", "meta", "fallbackReason", "candidateId", "source", "rationale", "gmNote"];

  it("visibleRecords never gives a non-GM the alternatives, meta or fallback reason", () => {
    for (const r of visibleRecords(detailed, false)) {
      for (const field of DETAIL_FIELDS) expect(r).not.toHaveProperty(field);
      const json = JSON.stringify(r);
      for (const secret of ["Secret flank route", "secret-model", "litellm", "heuristic", "error"]) expect(json).not.toContain(secret);
    }
    // Only an explicit `true` is a GM.
    for (const r of visibleRecords(detailed, "yes")) expect(r).not.toHaveProperty("meta");
  });

  it("visibleRecords keeps them for a GM", () => {
    const [first, second] = visibleRecords(detailed, true);
    expect(first.alternatives).toHaveLength(2);
    expect(first.meta.provider).toBe("litellm");
    expect(second.fallbackReason).toBe("error");
  });

  it("gives each GM row a collapsed Details disclosure and every non-GM row none", () => {
    const gm = buildAiLogView(detailed, info, { ...ALL, isGM: true });
    expect(gm.rows[0].detailsHtml).toMatch(/^<details class="pf2edc-ai-details"><summary>Details<\/summary>/);
    expect(gm.rows[0].detailsHtml).toContain("Secret flank route");
    expect(gm.rows[0].detailsHtml).toContain("+4 more");
    expect(gm.rows[0].detailsHtml).toContain("Latency: 1.2 s (server 1.0 s)");
    expect(gm.rows[1].detailsHtml).toContain("Fallback: the decision call failed");

    const player = buildAiLogView(detailed, info, { ...ALL, isGM: false });
    for (const row of player.rows) {
      expect(row.detailsHtml).toBe("");
      expect(JSON.stringify(row)).not.toMatch(/Secret flank route|secret-model|Details/);
    }
  });

  it("gives an old record without details no disclosure, even for a GM", () => {
    expect(buildAiLogView([rec({})], info, { ...ALL, isGM: true }).rows[0].detailsHtml).toBe("");
  });
});

describe("round groups (#1003)", () => {
  const mixed = [rec({ round: 2, summary: "a" }), rec({ round: 1 }), rec({ round: null }), rec({ round: 2, summary: "b" })];

  it("buckets filtered rows by round, ascending, null round first", () => {
    const { groups } = buildAiLogView(mixed, info, { isGM: true });
    expect(groups.map((g) => g.round)).toEqual([null, 1, 2]);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 2]);
    expect(groups[2].rows.map((r) => r.summary)).toEqual(["a", "b"]);
    expect(groups.map((g) => g.key)).toEqual(["none", "1", "2"]);
  });

  it("default expansion: highest round expanded, earlier collapsed", () => {
    const g = buildAiLogView([rec({ round: 1 }), rec({ round: 2 })], info, { isGM: true }).groups;
    expect(g.map((x) => x.expanded)).toEqual([false, true]);
    expect(buildAiLogView([rec({ round: null })], info, { isGM: true }).groups[0].expanded).toBe(true);
  });

  it("expandedRounds and unreadByRound are copied in", () => {
    const g = buildAiLogView([rec({ round: 1 }), rec({ round: 2 })], info, {
      isGM: true,
      expandedRounds: new Set([1]),
      unreadByRound: new Map([[1, 0], [2, 3]]),
    }).groups;
    expect(g[0]).toMatchObject({ expanded: true, unread: 0 });
    expect(g[1]).toMatchObject({ expanded: false, unread: 3 });
  });

  it("a round filter yields one group, forced expanded", () => {
    const g = buildAiLogView(mixed, info, { isGM: true, round: 1, expandedRounds: new Set() }).groups;
    expect(g).toHaveLength(1);
    expect(g[0].expanded).toBe(true);
  });

  it("a player's counts exclude GM-only rows", () => {
    const g = buildAiLogView([rec({ round: 1 }), rec({ round: 1, visibility: "gm" })], info, { isGM: false }).groups;
    expect(g[0].count).toBe(1);
  });

  it("empty or malformed log gives groups []", () => {
    expect(buildAiLogView(undefined, info).groups).toEqual([]);
    expect(buildAiLogView("x", info).groups).toEqual([]);
    expect(buildAiLogView([], info).groups).toEqual([]);
  });

  it("roundKey/parseRoundKey round-trip", () => {
    expect(roundKey(null)).toBe("none");
    expect(parseRoundKey("none")).toBeNull();
    expect(parseRoundKey("3")).toBe(3);
    expect(parseRoundKey("bogus")).toBeUndefined();
    expect(parseRoundKey(undefined)).toBeUndefined();
  });

  it("roundCounts ignores filters and redacts for players", () => {
    const log = [rec({ round: 1 }), rec({ round: 1, visibility: "gm" }), rec({ round: null })];
    expect([...roundCounts(log, true)]).toEqual([[1, 2], [null, 1]]);
    expect([...roundCounts(log, false)]).toEqual([[1, 1], [null, 1]]);
  });
});

describe("advanceRoundState (#1003)", () => {
  const counts = (o) => new Map(Object.entries(o).map(([k, v]) => [k === "none" ? null : Number(k), v]));

  it("first call expands the highest round, no unread, seen = counts", () => {
    const s = advanceRoundState(null, counts({ 1: 2, 2: 1 }));
    expect(s.expanded).toEqual(new Set([2]));
    expect(s.unread.size).toBe(0);
    expect(s.seen).toEqual(counts({ 1: 2, 2: 1 }));
  });

  it("a rise in a collapsed round adds unread; in an expanded round nothing", () => {
    const s0 = advanceRoundState(null, counts({ 1: 2, 2: 1 }));
    const s1 = advanceRoundState(s0, counts({ 1: 5, 2: 3 }));
    expect(s1.unread).toEqual(new Map([[1, 3]]));
    const s2 = advanceRoundState(s1, counts({ 1: 6, 2: 3 }));
    expect(s2.unread).toEqual(new Map([[1, 4]]));
  });

  it("a new round expands itself, leaving others untouched", () => {
    const s0 = advanceRoundState(null, counts({ 1: 2, 2: 1 }));
    const s1 = advanceRoundState(s0, counts({ 1: 2, 2: 1, 3: 1 }));
    expect(s1.expanded).toEqual(new Set([2, 3]));
    expect(s1.unread.size).toBe(0);
  });

  it("a falling count or vanished round drops stale entries", () => {
    const s0 = advanceRoundState(null, counts({ 1: 2, 2: 1 }));
    const s1 = advanceRoundState(s0, counts({ 1: 4, 2: 1 }));
    const s2 = advanceRoundState(s1, counts({ 1: 1 }));
    expect(s2.unread.size).toBe(0);
    expect(s2.expanded.size).toBe(0);
    expect([...s2.seen.keys()]).toEqual([1]);
  });

  it("only a null round on first call expands it; input is not mutated", () => {
    const s0 = advanceRoundState(null, counts({ none: 1 }));
    expect(s0.expanded).toEqual(new Set([null]));
    const snap = JSON.stringify([[...s0.expanded], [...s0.unread], [...s0.seen]]);
    advanceRoundState(s0, counts({ none: 3, 1: 1 }));
    expect(JSON.stringify([[...s0.expanded], [...s0.unread], [...s0.seen]])).toBe(snap);
  });
});

describe("candidate-stage fallback badge (#1148)", () => {
  const failedStage = { status: "network", reason: "fetch failed", httpStatus: null, fallback: true, deterministicUsed: true, meta: { clientMs: 900 } };
  it("shows the badge on a GM row only and never copies the new fields for a non-GM", () => {
    const records = [rec({ candidateStage: failedStage })];
    const gm = buildAiLogView(records, info, { isGM: true });
    expect(gm.rows[0].detailsHtml).toContain('<span class="pf2edc-ai-badge">fallback</span>');
    const player = buildAiLogView(records, info, { isGM: false });
    expect(player.rows[0].detailsHtml).toBe("");
    expect(JSON.stringify(player.rows)).not.toMatch(/fetch failed|network|badge/);
    expect(visibleRecords(records, false)[0]).not.toHaveProperty("candidateStage");
    expect(visibleRecords(records, true)[0].candidateStage.status).toBe("network");
  });
});

describe("Strategic Assessment on a Strike record (#1109)", () => {
  const assessed = rec({ summary: "Dagger vs Foe", assessment: { kind: "weakness", text: "highest weakness: fire 5" } });
  const plain = rec({ summary: "Stride" });

  it("gives the GM a learned clause on that row only", () => {
    const view = buildAiLogView([assessed, plain], info, { ...ALL, isGM: true });
    expect(view.rows[0].assessmentText).toBe("learned highest weakness: fire 5 (Strategic Assessment)");
    expect(view.rows[1].assessmentText).toBeNull();
  });

  it("never reaches a non-GM", () => {
    const view = buildAiLogView([assessed], info, { ...ALL, isGM: false });
    expect(view.rows[0].assessmentText).toBeNull();
    expect(JSON.stringify(view)).not.toContain("fire 5");
    expect(visibleRecords([assessed], false)[0]).not.toHaveProperty("assessment");
  });

  it("ignores a malformed assessment field", () => {
    const view = buildAiLogView([rec({ assessment: { kind: "weakness" } }), rec({ assessment: "x" })], info, { ...ALL, isGM: true });
    expect(view.rows.map((r) => r.assessmentText)).toEqual([null, null]);
  });
});

describe("Mythic Point spend/gain on a record (#1117)", () => {
  const spent = rec({ summary: "Telling Blow", mythicSpent: 2, mythicBefore: 3, mythicAfter: 1 });
  const gained = rec({ summary: "Avenger of Envy", type: "mythic", kind: "gain", mythicSpent: -1, mythicBefore: 1, mythicAfter: 2 });
  const plain = rec({ summary: "Stride" });

  it("formats the clause for a spend, a gain, and singular points", () => {
    expect(mythicClause(spent)).toBe("(spent 2 mythic points, 1 left)");
    expect(mythicClause(rec({ mythicSpent: 1, mythicBefore: 3, mythicAfter: 2 }))).toBe("(spent 1 mythic point, 2 left)");
    expect(mythicClause(gained)).toBe("(gained 1 mythic point, 2 now)");
    expect(mythicClause(rec({ mythicSpent: -2, mythicBefore: 0, mythicAfter: 2 }))).toBe("(gained 2 mythic points, 2 now)");
  });

  it("is null for a record with no (or malformed) mythic fields", () => {
    expect(mythicClause(plain)).toBeNull();
    expect(mythicClause(rec({ mythicSpent: 0, mythicBefore: 1, mythicAfter: 1 }))).toBeNull();
    expect(mythicClause(rec({ mythicSpent: "2", mythicBefore: 3, mythicAfter: 1 }))).toBeNull();
    expect(mythicClause(rec({ mythicSpent: 2 }))).toBeNull();
    expect(mythicClause(null)).toBeNull();
  });

  it("gives the GM the clause on that row only", () => {
    const view = buildAiLogView([spent, plain], info, { ...ALL, isGM: true });
    expect(view.rows[0].mythicText).toBe("(spent 2 mythic points, 1 left)");
    expect(view.rows[1].mythicText).toBeNull();
  });

  it("never reaches a non-GM: not in the rows, not in the visible records", () => {
    const view = buildAiLogView([spent, gained], info, { ...ALL, isGM: false });
    expect(view.rows.map((r) => r.mythicText)).toEqual([null, null]);
    expect(JSON.stringify(view)).not.toMatch(/mythic points/);
    for (const key of ["mythicSpent", "mythicBefore", "mythicAfter"]) expect(visibleRecords([spent], false)[0]).not.toHaveProperty(key);
    expect(visibleRecords([spent], true)[0].mythicSpent).toBe(2);
  });
});


describe("countCandidateStageFallbacks (#1233)", () => {
  const stage = (status, fallback) => rec({ candidateStage: { status, fallback } });
  const mixed = [stage("ok", false), stage("timeout", true), stage("ok-empty", false)];

  it("is zero for empty or non-array input", () => {
    for (const v of [[], null, undefined, "x"]) expect(countCandidateStageFallbacks(v)).toEqual({ fallbacks: 0, turns: 0 });
  });
  it("counts fallbacks over turns; ok-empty counts toward turns only", () => {
    expect(countCandidateStageFallbacks(mixed)).toEqual({ fallbacks: 1, turns: 3 });
  });
  it("ignores records without a usable candidateStage and non-first records of a turn", () => {
    const junk = [rec({}), rec({ candidateStage: "x" }), rec({ candidateStage: {} }), rec({ candidateStage: [] }), null, "s", 4];
    expect(countCandidateStageFallbacks(junk)).toEqual({ fallbacks: 0, turns: 0 });
    expect(countCandidateStageFallbacks([...mixed, rec({}), rec({})])).toEqual({ fallbacks: 1, turns: 3 });
  });
  it("buildAiLogView exposes it to the GM only when fallbacks >= 1", () => {
    expect(buildAiLogView(mixed, {}, { isGM: true }).candidateStageSummary).toEqual({ fallbacks: 1, turns: 3 });
    expect(buildAiLogView([stage("ok", false)], {}, { isGM: true }).candidateStageSummary).toBeNull();
    expect(buildAiLogView(mixed, {}, { isGM: false }).candidateStageSummary).toBeNull();
  });
  it("ignores the round and combatant filters", () => {
    const recs = [
      rec({ round: 1, combatantId: "c1", candidateStage: { status: "ok", fallback: false } }),
      rec({ round: 2, combatantId: "c2", candidateStage: { status: "timeout", fallback: true } }),
    ];
    const all = buildAiLogView(recs, {}, { isGM: true }).candidateStageSummary;
    expect(all).toEqual({ fallbacks: 1, turns: 2 });
    expect(buildAiLogView(recs, {}, { isGM: true, round: 1 }).candidateStageSummary).toEqual(all);
    expect(buildAiLogView(recs, {}, { isGM: true, combatantId: "c1" }).candidateStageSummary).toEqual(all);
  });
});
