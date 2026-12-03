import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import {
  PHASES,
  ACTIVITY_WEIGHTS,
  phaseFromHour,
  timeOfDay,
  activityWeight,
  makeActivityWeigher,
  pickWeighted,
  normalizeActivity,
  currentHour,
  currentPhase,
} from "../scripts/time-of-day.mjs";

describe("phaseFromHour", () => {
  it.each([
    [0, "night"],
    [4.99, "night"],
    [5, "dawn"],
    [6.99, "dawn"],
    [7, "day"],
    [12, "day"],
    [17.99, "day"],
    [18, "dusk"],
    [19.99, "dusk"],
    [20, "night"],
    [23.99, "night"],
  ])("hour %s is %s", (h, phase) => {
    expect(phaseFromHour(h)).toBe(phase);
  });
  it.each([[NaN], [Infinity], [-1], [24], [30], ["7"], [null], [undefined]])(
    "returns null for %s",
    (h) => {
      expect(phaseFromHour(h)).toBeNull();
    },
  );
  it("exports the documented boundaries", () => {
    expect(PHASES).toEqual({ dawn: [5, 7], day: [7, 18], dusk: [18, 20], night: [20, 5] });
  });
});

describe("timeOfDay", () => {
  const hourOf = (s) => (s / 3600) % 24;
  it("maps world seconds through hourOf", () => {
    expect(timeOfDay(6 * 3600, { hourOf })).toBe("dawn");
    expect(timeOfDay(17 * 3600 + 3599, { hourOf })).toBe("day");
    expect(timeOfDay(18 * 3600, { hourOf })).toBe("dusk");
    expect(timeOfDay(26 * 3600, { hourOf })).toBe("night");
  });
  it("returns null for non-finite input or an unreadable hourOf", () => {
    expect(timeOfDay(NaN, { hourOf })).toBeNull();
    expect(timeOfDay(undefined, { hourOf })).toBeNull();
    expect(timeOfDay(100, { hourOf: () => { throw new Error("x"); } })).toBeNull();
    expect(timeOfDay(100, { hourOf: () => NaN })).toBeNull();
  });
  it("defaults to hours since midnight of world time zero", () => {
    expect(timeOfDay(21 * 3600)).toBe("night");
    expect(timeOfDay(-3600)).toBe("night");
  });
});

describe("activityWeight", () => {
  const { match, mismatch, neutral } = ACTIVITY_WEIGHTS;
  it("has the documented constants", () => {
    expect(ACTIVITY_WEIGHTS).toEqual({ match: 3, mismatch: 1 / 3, neutral: 1 });
  });
  it.each([
    ["night", "nocturnal", match],
    ["night", "diurnal", mismatch],
    ["night", "either", neutral],
    ["night", undefined, neutral],
    ["day", "diurnal", match],
    ["day", "nocturnal", mismatch],
    ["day", "either", neutral],
    ["day", undefined, neutral],
    ["dawn", "nocturnal", neutral],
    ["dawn", "diurnal", neutral],
    ["dusk", "nocturnal", neutral],
    ["dusk", "diurnal", neutral],
    [null, "nocturnal", neutral],
    [null, "diurnal", neutral],
  ])("%s + %s -> %s", (phase, activity, w) => {
    expect(activityWeight({ phase, activity })).toBe(w);
  });
});

describe("makeActivityWeigher", () => {
  const activity = { ghoul: "nocturnal", "giant-eagle": "diurnal" };
  it("weighs creatures by slug", () => {
    const w = makeActivityWeigher({ phase: "night", activity, enabled: true });
    expect(w.isNeutral).toBe(false);
    expect(w({ slug: "ghoul" })).toBe(3);
    expect(w({ slug: "giant-eagle" })).toBe(1 / 3);
    expect(w({ slug: "goblin" })).toBe(1);
    expect(w({ slug: null })).toBe(1);
    expect(w({})).toBe(1);
  });
  it.each([
    ["disabled", { phase: "night", activity, enabled: false }],
    ["null phase", { phase: null, activity, enabled: true }],
    ["dawn", { phase: "dawn", activity, enabled: true }],
    ["dusk", { phase: "dusk", activity, enabled: true }],
  ])("is neutral when %s", (_n, args) => {
    const w = makeActivityWeigher(args);
    expect(w.isNeutral).toBe(true);
    expect(w({ slug: "ghoul" })).toBe(1);
  });
  it("tolerates a missing activity map", () => {
    const w = makeActivityWeigher({ phase: "night", activity: null, enabled: true });
    expect(w({ slug: "ghoul" })).toBe(1);
  });
});

describe("pickWeighted", () => {
  const pool = ["a", "b", "c", "d"];
  it("with equal weights reproduces the old expression with exactly one rng call", () => {
    for (const r of [0, 0.24, 0.25, 0.5, 0.99]) {
      const rng = vi.fn(() => r);
      expect(pickWeighted(pool, rng, () => 1)).toBe(pool[Math.floor(r * pool.length)]);
      expect(rng).toHaveBeenCalledTimes(1);
    }
    const neutral = makeActivityWeigher({ phase: null, activity: {}, enabled: true });
    const rng = vi.fn(() => 0.6);
    expect(pickWeighted(pool, rng, neutral)).toBe("c");
    expect(rng).toHaveBeenCalledTimes(1);
  });
  it("accepts a missing weigher as equal weights", () => {
    expect(pickWeighted(pool, () => 0.5)).toBe("c");
  });
  it("follows the cumulative distribution with one rng call", () => {
    const weights = { a: 3, b: 1, c: 1, d: 1 }; // total 6
    const w = (x) => weights[x];
    const at = (r) => pickWeighted(pool, () => r, w);
    expect(at(0)).toBe("a");
    expect(at(0.49)).toBe("a"); // 0.49*6 = 2.94 < 3
    expect(at(0.5)).toBe("b"); // 3.0
    expect(at(0.67)).toBe("c");
    expect(at(0.84)).toBe("d");
    expect(at(0.9999)).toBe("d");
    const rng = vi.fn(() => 0.1);
    pickWeighted(pool, rng, w);
    expect(rng).toHaveBeenCalledTimes(1);
  });
  it("can still reach every candidate (never removes one)", () => {
    const w = (x) => (x === "a" ? 3 : 1 / 3);
    const seen = new Set();
    for (let i = 0; i < 1000; i++) seen.add(pickWeighted(pool, () => i / 1000, w));
    expect(seen).toEqual(new Set(pool));
  });
  it("falls back to weight 1 for a throwing or invalid weight", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = (x) => {
      if (x === "a") throw new Error("boom");
      if (x === "b") return NaN;
      if (x === "c") return 0;
      return -2;
    };
    // every weight became 1 -> equal-weights path
    expect(pickWeighted(pool, () => 0.5, w)).toBe("c");
    expect(pickWeighted(pool, () => 0.0, w)).toBe("a");
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
    warn.mockRestore();
  });
  it("returns undefined for an empty pool", () => {
    expect(pickWeighted([], () => 0.5, () => 1)).toBeUndefined();
  });
});

describe("normalizeActivity", () => {
  it("keeps valid entries and drops the rest", () => {
    expect(
      normalizeActivity({ a: "nocturnal", b: "diurnal", c: "either", d: "sometimes", e: 3, f: null }),
    ).toEqual({ a: "nocturnal", b: "diurnal", c: "either" });
  });
  it.each([[null], [undefined], [[]], ["x"], [5], [true]])("returns {} for %s", (v) => {
    expect(normalizeActivity(v)).toEqual({});
  });
  it("ignores prototype-polluting keys", () => {
    const raw = JSON.parse('{"__proto__":"nocturnal","ok":"diurnal"}');
    const out = normalizeActivity(raw);
    expect(Object.keys(out)).toEqual(["ok"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });
});

describe("data/creature-activity.json", () => {
  const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
  const schema = load("data/schema/creature-activity.schema.json");
  const data = load("data/creature-activity.json");
  it("validates against its schema", () => {
    const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
    expect(validate(data)).toBe(true);
  });
  it("has at least 8 entries, all valid, and survives normalizeActivity untouched", () => {
    expect(Object.keys(data).length).toBeGreaterThanOrEqual(8);
    expect(normalizeActivity(data)).toEqual(data);
  });
  it("the schema rejects an invalid value", () => {
    const validate = new Ajv({ strict: false }).compile(schema);
    expect(validate({ ghoul: "sometimes" })).toBe(false);
  });
});

describe("currentHour / currentPhase (Foundry side)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reads the PF2e World Clock's UTC DateTime", () => {
    vi.stubGlobal("game", { pf2e: { worldClock: { worldTime: { hour: 18, minute: 30 } } } });
    expect(currentHour()).toBe(18.5);
    expect(currentPhase()).toBe("dusk");
  });
  it("falls back to worldCreatedOn + game.time.worldTime", () => {
    vi.stubGlobal("game", {
      settings: { get: () => ({ worldCreatedOn: "2026-01-01T06:00:00.000Z" }) },
      time: { worldTime: 14 * 3600 },
    });
    expect(currentHour()).toBe(20);
    expect(currentPhase()).toBe("night");
  });
  it("is null when the clock is unreadable", () => {
    vi.stubGlobal("game", {});
    expect(currentHour()).toBeNull();
    expect(currentPhase()).toBeNull();
    vi.stubGlobal("game", { pf2e: { get worldClock() { throw new Error("x"); } } });
    expect(currentPhase()).toBeNull();
  });
});
