// #1004: shared view logic for the AI Action Log window and sidebar tab.
import { describe, it, expect } from "vitest";
import {
  AiActionLogViewMixin,
  buildAiLogContext,
  combatantInfo,
} from "../scripts/ui/ai-action-log-core.mjs";
import { buildAiLogView, advanceRoundState, roundCounts } from "../scripts/ui/ai-action-log-view.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function rec(over) {
  return {
    combatantId: "c1",
    tokenId: "t1",
    round: 1,
    turn: 0,
    index: 0,
    type: "strike",
    cost: 1,
    summary: "Jaws",
    target: { id: "c2", name: "Valeros" },
    ...over,
  };
}

function fakeCombat(log, id = "combat1") {
  return {
    id,
    getFlag: (m, k) => (k === "agentLog" ? log : k === "dungeonSlot" ? 1 : null),
    combatants: [
      { id: "c1", name: "Goblin", img: "g.png", isNPC: true, hidden: false },
      { id: "c2", name: "Valeros", img: "v.png", isNPC: false, hidden: false },
    ],
  };
}

const emptyState = () => ({ combatId: null, combatantId: null, round: null, roundState: null });

describe("AiActionLogViewMixin", () => {
  const View = AiActionLogViewMixin(class { async _prepareContext() {} });
  it("setFilters / filters", () => {
    const v = new View();
    v.setFilters({ combatantId: "c1", round: "2" });
    expect(v.filters).toEqual({ combatantId: "c1", round: 2 });
    v.setFilters({ combatantId: "", round: null });
    expect(v.filters).toEqual({ combatantId: null, round: null });
  });
  it("toggleRound rejects unknown key", () => {
    expect(new View().toggleRound("99")).toBe(false);
  });
  it("toggleRound flips a known round and clears its unread", async () => {
    const prior = globalThis.game;
    globalThis.game = { combat: fakeCombat([rec({})]), user: { isGM: true } };
    try {
      const v = new View();
      const ctx = await v._prepareContext();
      const before = ctx.groups.find((g) => g.round === 1)?.expanded;
      expect(v.toggleRound("1")).toBe(true);
      const after = (await v._prepareContext()).groups.find((g) => g.round === 1)?.expanded;
      expect(after).toBe(!before);
    } finally {
      globalThis.game = prior;
    }
  });
});

describe("buildAiLogContext", () => {
  it("no combat", () => {
    const { context } = buildAiLogContext({ combat: null, state: emptyState(), isGM: true, info: {} });
    expect(context.hasCombat).toBe(false);
    expect(context.groups).toEqual([]);
  });

  const log = [rec({ index: 0 }), rec({ index: 1, visibility: "gm", summary: "Secret" })];
  const combat = fakeCombat(log);
  const info = { c1: { name: "Goblin", img: "g.png" }, c2: { name: "Valeros", img: "v.png" } };

  it("golden GM view equals buildAiLogView", () => {
    const { context, state } = buildAiLogContext({ combat, state: emptyState(), isGM: true, info });
    const rs = advanceRoundState(null, roundCounts(log, true));
    const view = buildAiLogView(log, info, {
      combatantId: null,
      round: null,
      isGM: true,
      expandedRounds: rs.expanded,
      unreadByRound: rs.unread,
    });
    expect(context).toEqual({ hasCombat: true, canPan: true, isGM: true, ...view });
    expect(state.combatId).toBe("combat1");
  });

  it("non-GM has no GM-only rows", () => {
    const { context } = buildAiLogContext({ combat, state: emptyState(), isGM: false, info });
    const rows = context.groups.flatMap((g) => g.rows ?? []);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.summary === "Secret")).toBe(false);
  });

  it("changed combat id resets filters", () => {
    const state = { combatId: "old", combatantId: "c1", round: 2, roundState: { expanded: new Set(), unread: new Map(), seen: new Set([1]) } };
    const { state: next } = buildAiLogContext({ combat, state, isGM: true, info });
    expect(next.combatId).toBe("combat1");
    expect(next.combatantId).toBeNull();
    expect(next.round).toBeNull();
    expect(next.roundState).not.toBe(state.roundState);
  });
});

describe("combatantInfo", () => {
  it("maps combatants", () => {
    globalThis.game = { pf2e: { settings: { tokens: { nameVisibility: false } } } };
    const out = combatantInfo(fakeCombat([]), true);
    expect(Object.keys(out)).toEqual(["c1", "c2"]);
    delete globalThis.game;
  });
});

describe("candidateStageSummary in the context (#1233)", () => {
  const fb = [
    rec({ index: 0, candidateStage: { status: "timeout", fallback: true } }),
    rec({ index: 1, round: 2, candidateStage: { status: "ok", fallback: false } }),
  ];
  const ctx = (combat, isGM) => buildAiLogContext({ combat, state: emptyState(), isGM, info: {} }).context;
  it("carries the whole-combat count for the GM only", () => {
    expect(ctx(fakeCombat(fb), true).candidateStageSummary).toEqual({ fallbacks: 1, turns: 2 });
    expect(ctx(fakeCombat(fb), false).candidateStageSummary).toBeNull();
  });
  it("is null with no agentLog", () => {
    expect(ctx(fakeCombat(undefined), true).candidateStageSummary).toBeNull();
  });
});
