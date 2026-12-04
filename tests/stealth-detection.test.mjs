import { describe, it, expect, vi } from "vitest";
import {
  DETECTION,
  avoidingNoticeActorIds,
  actorIdsWithExplorationActivity,
  initialDetection,
  canTargetState,
  stateFor,
  afterAttack,
  applySeekOutcome,
  hostileAwareness,
  uniformCondition,
  effectiveDetection,
} from "../scripts/stealth-detection.mjs";

describe("DETECTION", () => {
  it("has the four PF2e states", () => {
    expect(DETECTION).toEqual({
      UNNOTICED: "unnoticed",
      UNDETECTED: "undetected",
      HIDDEN: "hidden",
      OBSERVED: "observed",
    });
  });
});

describe("avoidingNoticeActorIds", () => {
  const item = { id: "i1", slug: "avoid-notice" };
  const other = { id: "i2", slug: "scout" };
  it("returns actors whose exploration includes an avoid-notice item", () => {
    const actors = [
      { id: "a", exploration: ["i1"], items: [item, other] },
      { id: "b", exploration: ["i2"], items: [item, other] },
    ];
    expect(avoidingNoticeActorIds(actors)).toEqual(["a"]);
  });
  it("returns nothing without the item", () => {
    expect(avoidingNoticeActorIds([{ id: "a", exploration: ["i2"], items: [other] }])).toEqual([]);
  });
  it("ignores an owned avoid-notice item that is not selected in exploration", () => {
    expect(avoidingNoticeActorIds([{ id: "a", exploration: [], items: [item] }])).toEqual([]);
  });
  it("handles empty input and missing arrays", () => {
    expect(avoidingNoticeActorIds([])).toEqual([]);
    expect(avoidingNoticeActorIds([{ id: "a" }])).toEqual([]);
  });
});

describe("initialDetection", () => {
  it("result equal to DC is unnoticed", () => {
    expect(initialDetection({ sneakers: [{ id: "s", result: 15 }], hostiles: [{ id: "h", dc: 15 }] }))
      .toEqual({ s: { h: "unnoticed" } });
  });
  it("result above DC is unnoticed", () => {
    expect(initialDetection({ sneakers: [{ id: "s", result: 20 }], hostiles: [{ id: "h", dc: 15 }] }).s.h)
      .toBe("unnoticed");
  });
  it("result one below DC is observed", () => {
    expect(initialDetection({ sneakers: [{ id: "s", result: 14 }], hostiles: [{ id: "h", dc: 15 }] }).s.h)
      .toBe("observed");
  });
  it("alarm rule: one observed pair turns every unnoticed pair undetected", () => {
    const m = initialDetection({
      sneakers: [{ id: "s1", result: 20 }, { id: "s2", result: 5 }],
      hostiles: [{ id: "h1", dc: 15 }, { id: "h2", dc: 25 }],
    });
    expect(m).toEqual({
      s1: { h1: "undetected", h2: "observed" },
      s2: { h1: "observed", h2: "observed" },
    });
  });
  it("alarm rule leaves observed pairs observed", () => {
    const m = initialDetection({
      sneakers: [{ id: "s", result: 10 }],
      hostiles: [{ id: "h1", dc: 10 }, { id: "h2", dc: 11 }],
    });
    expect(m.s).toEqual({ h1: "undetected", h2: "observed" });
  });
  it("all unnoticed stays unnoticed", () => {
    const m = initialDetection({
      sneakers: [{ id: "s1", result: 20 }, { id: "s2", result: 18 }],
      hostiles: [{ id: "h1", dc: 15 }, { id: "h2", dc: 16 }],
    });
    expect(m).toEqual({
      s1: { h1: "unnoticed", h2: "unnoticed" },
      s2: { h1: "unnoticed", h2: "unnoticed" },
    });
  });
  it("no sneakers or no hostiles", () => {
    expect(initialDetection({ sneakers: [], hostiles: [{ id: "h", dc: 10 }] })).toEqual({});
    expect(initialDetection({ sneakers: [{ id: "s", result: 10 }], hostiles: [] })).toEqual({ s: {} });
  });
});

describe("canTargetState", () => {
  it("only observed (or missing) is targetable", () => {
    expect(canTargetState("observed")).toBe(true);
    expect(canTargetState(undefined)).toBe(true);
    expect(canTargetState("hidden")).toBe(false);
    expect(canTargetState("undetected")).toBe(false);
    expect(canTargetState("unnoticed")).toBe(false);
  });
});

describe("stateFor", () => {
  const m = { s: { h: "hidden" } };
  it("returns the stored state", () => expect(stateFor(m, "s", "h")).toBe("hidden"));
  it("defaults to observed when absent", () => {
    expect(stateFor(m, "s", "x")).toBe("observed");
    expect(stateFor(m, "nope", "h")).toBe("observed");
    expect(stateFor(undefined, "s", "h")).toBe("observed");
    expect(stateFor(null, "s", "h")).toBe("observed");
  });
});

describe("afterAttack", () => {
  const m = {
    s1: { a: "unnoticed", b: "undetected", c: "observed", d: "hidden" },
    s2: { a: "unnoticed" },
  };
  it("reveals unnoticed/undetected as hidden for that sneaker only", () => {
    const r = afterAttack(m, "s1");
    expect(r.s1).toEqual({ a: "hidden", b: "hidden", c: "observed", d: "hidden" });
    expect(r.s2).toEqual({ a: "unnoticed" });
  });
  it("does not mutate the input", () => {
    const snap = JSON.parse(JSON.stringify(m));
    const r = afterAttack(m, "s1");
    expect(m).toEqual(snap);
    expect(r).not.toBe(m);
    expect(r.s1).not.toBe(m.s1);
  });
  it("unknown sneaker returns an equal matrix", () => {
    expect(afterAttack(m, "zz")).toEqual(m);
  });
});

describe("applySeekOutcome", () => {
  const rows = {
    observed: { criticalSuccess: "observed", success: "observed", failure: "observed", criticalFailure: "observed" },
    unnoticed: { criticalSuccess: "unnoticed", success: "unnoticed", failure: "unnoticed", criticalFailure: "unnoticed" },
    hidden: { criticalSuccess: "observed", success: "observed", failure: "hidden", criticalFailure: "hidden" },
    undetected: { criticalSuccess: "observed", success: "hidden", failure: "undetected", criticalFailure: "undetected" },
  };
  for (const [state, outcomes] of Object.entries(rows)) {
    for (const [outcome, expected] of Object.entries(outcomes)) {
      it(`${state} + ${outcome} -> ${expected}`, () => {
        expect(applySeekOutcome(state, outcome)).toBe(expected);
      });
    }
  }
});

describe("hostileAwareness", () => {
  it("unaware when every sneaker is unnoticed", () => {
    const m = { s1: { h: "unnoticed" }, s2: { h: "unnoticed" } };
    expect(hostileAwareness(m, "h", ["s1", "s2"])).toEqual({ targetable: [], seekable: [], unaware: true });
  });
  it("seekable when hidden or undetected", () => {
    const m = { s1: { h: "hidden" }, s2: { h: "undetected" } };
    expect(hostileAwareness(m, "h", ["s1", "s2"])).toEqual({ targetable: [], seekable: ["s1", "s2"], unaware: false });
  });
  it("targetable when observed", () => {
    const m = { s1: { h: "observed" } };
    expect(hostileAwareness(m, "h", ["s1"])).toEqual({ targetable: ["s1"], seekable: [], unaware: false });
  });
  it("mixed states", () => {
    const m = { s1: { h: "observed" }, s2: { h: "hidden" }, s3: { h: "unnoticed" } };
    expect(hostileAwareness(m, "h", ["s1", "s2", "s3"])).toEqual({
      targetable: ["s1"], seekable: ["s2"], unaware: false,
    });
  });
  it("unnoticed alongside a non-sneaker party member is not unaware", () => {
    const m = { s1: { h: "unnoticed" } };
    const r = hostileAwareness(m, "h", ["s1", "p"]);
    expect(r).toEqual({ targetable: ["p"], seekable: [], unaware: false });
  });
  it("no sneakers: everyone targetable, never unaware", () => {
    expect(hostileAwareness({}, "h", ["p1", "p2"])).toEqual({ targetable: ["p1", "p2"], seekable: [], unaware: false });
    expect(hostileAwareness(undefined, "h", ["p1"])).toEqual({ targetable: ["p1"], seekable: [], unaware: false });
  });
  it("unknown party ids are targetable", () => {
    const m = { s1: { h: "hidden" } };
    expect(hostileAwareness(m, "h", ["s1", "ghost"])).toEqual({
      targetable: ["ghost"], seekable: ["s1"], unaware: false,
    });
  });
  it("empty party is not unaware", () => {
    expect(hostileAwareness({ s1: { h: "unnoticed" } }, "h", []).unaware).toBe(false);
  });
});

describe("uniformCondition", () => {
  it("unnoticed when all unnoticed", () => {
    expect(uniformCondition({ s: { a: "unnoticed", b: "unnoticed" } }, "s")).toBe("unnoticed");
  });
  it("undetected when all undetected", () => {
    expect(uniformCondition({ s: { a: "undetected", b: "undetected" } }, "s")).toBe("undetected");
  });
  it("hidden when all hidden", () => {
    expect(uniformCondition({ s: { a: "hidden" } }, "s")).toBe("hidden");
  });
  it("null when mixed", () => {
    expect(uniformCondition({ s: { a: "unnoticed", b: "undetected" } }, "s")).toBeNull();
    expect(uniformCondition({ s: { a: "observed", b: "observed" } }, "s")).toBeNull();
  });
  it("null for unknown sneaker or empty row", () => {
    expect(uniformCondition({ s: {} }, "s")).toBeNull();
    expect(uniformCondition({}, "s")).toBeNull();
  });
});

describe("initialDetection hasObservedNonSneaker (#616)", () => {
  it("fires the alarm when a non-sneaking party member is observed", () => {
    const m = initialDetection({
      sneakers: [{ id: "s", result: 30 }],
      hostiles: [{ id: "h", dc: 10 }],
      hasObservedNonSneaker: true,
    });
    expect(m).toEqual({ s: { h: "undetected" } });
  });
  it("defaults to false (unchanged)", () => {
    const m = initialDetection({ sneakers: [{ id: "s", result: 30 }], hostiles: [{ id: "h", dc: 10 }] });
    expect(m).toEqual({ s: { h: "unnoticed" } });
  });
  it("no hostiles: nothing to alarm", () => {
    expect(initialDetection({ sneakers: [{ id: "s", result: 1 }], hostiles: [], hasObservedNonSneaker: true })).toEqual({ s: {} });
  });
});

describe("actorIdsWithExplorationActivity (#755)", () => {
  it("matches the requested slug among selected activities only", () => {
    const actors = [
      { id: "a", exploration: ["i1"], items: [{ id: "i1", slug: "search" }] },
      { id: "b", exploration: [], items: [{ id: "i2", slug: "search" }] },
      { id: "c", exploration: ["i3"], items: [{ id: "i3", slug: "avoid-notice" }] },
    ];
    expect(actorIdsWithExplorationActivity(actors, "search")).toEqual(["a"]);
    expect(actorIdsWithExplorationActivity(actors, "avoid-notice")).toEqual(["c"]);
  });
});

// #1452: per-pair cover bonus. Player Core's Terrain and Cover table (pf2e
// 8.5.0 gm-screen journal): standard cover is +2 (greater +4) to "Stealth
// checks to Hide or Sneak"; the bonus is computed per observer and added to the
// sneaker's result for that (sneaker, hostile) pair.
describe("initialDetection coverBonus (#1452)", () => {
  const sneakers = [{ id: "s", result: 14 }];
  const hostiles = [
    { id: "behindCover", dc: 15 },
    { id: "inTheOpen", dc: 15 },
  ];

  it("a per-pair bonus lets one hostile miss and another notice for the same result", () => {
    const m = initialDetection({
      sneakers,
      hostiles,
      coverBonus: (s, h) => (h === "behindCover" ? 2 : 0),
    });
    // behindCover: 14+2 >= 15 unnoticed; inTheOpen: 14 < 15 observed -> alarm turns the unnoticed pair undetected
    expect(m.s).toEqual({ behindCover: "undetected", inTheOpen: "observed" });
  });
  it("with cover against every observer nobody notices", () => {
    const m = initialDetection({ sneakers, hostiles, coverBonus: () => 2 });
    expect(m.s).toEqual({ behindCover: "unnoticed", inTheOpen: "unnoticed" });
  });
  it("the default (and a zero bonus) reproduces today's matrix, alarm rule included", () => {
    const base = initialDetection({ sneakers, hostiles });
    expect(initialDetection({ sneakers, hostiles, coverBonus: () => 0 })).toEqual(base);
    expect(base.s).toEqual({ behindCover: "observed", inTheOpen: "observed" });
    expect(
      initialDetection({ sneakers: [{ id: "s", result: 20 }], hostiles, hasObservedNonSneaker: true, coverBonus: () => 0 }).s,
    ).toEqual({ behindCover: "undetected", inTheOpen: "undetected" });
  });
  it("the alarm rule still applies on top of cover", () => {
    const m = initialDetection({ sneakers: [{ id: "s", result: 14 }], hostiles: [{ id: "h", dc: 15 }], hasObservedNonSneaker: true, coverBonus: () => 2 });
    expect(m.s).toEqual({ h: "undetected" });
  });
  it("a non-finite bonus counts as 0 and the callback gets (sneakerId, hostileId)", () => {
    const spy = vi.fn(() => NaN);
    const m = initialDetection({ sneakers, hostiles: [{ id: "h", dc: 15 }], coverBonus: spy });
    expect(spy).toHaveBeenCalledWith("s", "h");
    expect(m.s).toEqual({ h: "observed" });
    expect(initialDetection({ sneakers, hostiles: [{ id: "h", dc: 15 }], coverBonus: () => "2" }).s).toEqual({ h: "observed" });
  });
});

describe("effectiveDetection (#1424: light visibility as an extra input)", () => {
  it("a target that is hidden by light to the observer reads as hidden when the matrix says observed or has no entry", () => {
    expect(effectiveDetection(DETECTION.OBSERVED, "hidden")).toBe(DETECTION.HIDDEN);
    expect(effectiveDetection(undefined, "hidden")).toBe(DETECTION.HIDDEN);
    expect(effectiveDetection(null, "hidden")).toBe(DETECTION.HIDDEN);
  });
  it("never alters the matrix's own states (unnoticed / undetected / hidden stay)", () => {
    for (const s of [DETECTION.UNNOTICED, DETECTION.UNDETECTED, DETECTION.HIDDEN]) {
      expect(effectiveDetection(s, "hidden")).toBe(s);
      expect(effectiveDetection(s, "clear")).toBe(s);
    }
  });
  it("concealed and clear leave the state untouched (concealed stays targetable, with a flat check)", () => {
    expect(effectiveDetection(DETECTION.OBSERVED, "concealed")).toBe(DETECTION.OBSERVED);
    expect(effectiveDetection(DETECTION.OBSERVED, "clear")).toBe(DETECTION.OBSERVED);
    expect(effectiveDetection(undefined, "clear")).toBeUndefined();
    expect(canTargetState(effectiveDetection(DETECTION.OBSERVED, "concealed"))).toBe(true);
    expect(canTargetState(effectiveDetection(DETECTION.OBSERVED, "hidden"))).toBe(false);
  });
});
