import { describe, it, expect } from "vitest";
import { createSetupTimer, NOOP_TIMER, summarizeSetup, formatSetupLine } from "../scripts/setup-timing.mjs";

// #1207: pure per-builder timer for getPendingAgentTurn.

function fakeClock(steps) {
  let i = 0;
  return () => steps[Math.min(i++, steps.length - 1)];
}

describe("createSetupTimer", () => {
  it("times a sync fn and returns its value", () => {
    const t = createSetupTimer(fakeClock([0, 40]));
    expect(t.time("a", () => 7)).toBe(7);
    expect(t.report().entries).toEqual([{ name: "a", ms: 40 }]);
  });

  it("times an async fn and returns the same promise result", async () => {
    const t = createSetupTimer(fakeClock([100, 350]));
    await expect(t.time("a", async () => "x")).resolves.toBe("x");
    expect(t.report().entries).toEqual([{ name: "a", ms: 250 }]);
  });

  it("sorts slowest first and rounds to whole ms", () => {
    const t = createSetupTimer(fakeClock([0, 10.4, 10.4, 60.6]));
    t.time("fast", () => 1);
    t.time("slow", () => 2);
    expect(t.report().entries).toEqual([
      { name: "slow", ms: 50 },
      { name: "fast", ms: 10 },
    ]);
  });

  it("accumulates repeated names with a count", () => {
    const t = createSetupTimer(fakeClock([0, 10, 10, 30, 30, 35]));
    t.time("areaPlacements", () => 1);
    t.time("areaPlacements", () => 2);
    t.time("areaPlacements", () => 3);
    expect(t.report().entries).toEqual([{ name: "areaPlacements", ms: 35, count: 3 }]);
  });

  it("totalMs is the `total` entry when present (and total is not listed), else the sum", () => {
    const a = createSetupTimer(fakeClock([0, 10, 10, 30]));
    a.time("x", () => 1);
    a.time("y", () => 1);
    expect(a.report().totalMs).toBe(30);
    const b = createSetupTimer(fakeClock([0, 10, 30, 100]));
    b.time("total", () => b.time("x", () => 1));
    const r = b.report();
    expect(r.totalMs).toBe(100);
    expect(r.entries).toEqual([{ name: "x", ms: 20 }]);
    expect(r.entries.find((e) => e.name === "total")).toBeUndefined();
  });

  it("propagates sync and async errors unchanged and still records", async () => {
    const t = createSetupTimer(fakeClock([0, 5, 5, 9]));
    const err = new Error("boom");
    expect(() => t.time("a", () => { throw err; })).toThrow(err);
    await expect(t.time("b", async () => { throw err; })).rejects.toBe(err);
    expect(t.report().entries.map((e) => e.name).sort()).toEqual(["a", "b"]);
  });

  it("a throwing clock never changes the result", async () => {
    const t = createSetupTimer(() => { throw new Error("clock"); });
    expect(t.time("a", () => 5)).toBe(5);
    await expect(t.time("b", async () => 6)).resolves.toBe(6);
    expect(() => t.report()).not.toThrow();
  });
});

describe("NOOP_TIMER", () => {
  it("runs fn and records nothing", async () => {
    expect(NOOP_TIMER.time("a", () => 3)).toBe(3);
    await expect(NOOP_TIMER.time("a", async () => 4)).resolves.toBe(4);
    expect(NOOP_TIMER.report()).toEqual({ totalMs: 0, entries: [] });
  });
});

describe("summarizeSetup / formatSetupLine", () => {
  const report = {
    totalMs: 11234,
    entries: [
      { name: "npcAbility", ms: 7810 },
      { name: "selfEffect", ms: 2290 },
      { name: "areaPlacements", ms: 604, count: 3 },
      { name: "d", ms: 5 },
      { name: "e", ms: 4 },
      { name: "f", ms: 3 },
    ],
  };
  it("keeps the top 5 as {name, ms}", () => {
    const s = summarizeSetup(report);
    expect(s.totalMs).toBe(11234);
    expect(s.top).toEqual([
      { name: "npcAbility", ms: 7810 },
      { name: "selfEffect", ms: 2290 },
      { name: "areaPlacements", ms: 604 },
      { name: "d", ms: 5 },
      { name: "e", ms: 4 },
    ]);
  });
  it("formats the spec line above 2 s and null at or below", () => {
    expect(formatSetupLine(report)).toBe(
      "pf2e-dungeon-crawl: agent setup 11234 ms (npcAbility 7810, selfEffect 2290, areaPlacements 604)",
    );
    expect(formatSetupLine({ totalMs: 2000, entries: [] })).toBeNull();
  });
});
