import { describe, it, expect } from "vitest";
import {
  MAX_PINS_PER_FORCE,
  normalizePins,
  addPin,
  removePin,
  setPinCount,
  pinKey,
  pinnedXp,
  fillerCap,
  pinnedFoes,
  pinSummary,
} from "../scripts/encounter-pins.mjs";
import { xpFor } from "../scripts/encounter-roster.mjs";

const troll = { pack: "pf2e.b1", id: "t1", name: "Troll", level: 5 };

describe("normalizePins (#1222)", () => {
  it("defaults count to 1 and keeps the snapshot fields", () => {
    expect(normalizePins([troll])).toEqual([{ ...troll, count: 1 }]);
  });
  it("coerces non-arrays to []", () => {
    for (const v of [undefined, null, "x", 5, {}]) expect(normalizePins(v)).toEqual([]);
  });
  it("drops entries with empty pack/id, non-finite level, or non-objects", () => {
    expect(
      normalizePins([
        { ...troll, pack: "" },
        { ...troll, id: "" },
        { ...troll, level: NaN },
        { ...troll, level: "abc" },
        null,
        "x",
        troll,
      ]),
    ).toEqual([{ ...troll, count: 1 }]);
  });
  it("clamps/defaults count to integers 1..20", () => {
    const c = (count) => normalizePins([{ ...troll, count }])[0].count;
    expect(c(0)).toBe(1);
    expect(c(-3)).toBe(1);
    expect(c(21)).toBe(20);
    expect(c("x")).toBe(1);
    expect(c(undefined)).toBe(1);
    expect(c(2.7)).toBe(2);
    expect(c("4")).toBe(4);
  });
  it("merges duplicate pack/id entries by summing counts (clamped)", () => {
    expect(normalizePins([{ ...troll, count: 2 }, { ...troll, count: 3 }])[0].count).toBe(5);
    expect(normalizePins([{ ...troll, count: 15 }, { ...troll, count: 15 }])[0].count).toBe(20);
  });
  it("caps the array at MAX_PINS_PER_FORCE", () => {
    expect(MAX_PINS_PER_FORCE).toBe(10);
    const many = Array.from({ length: 15 }, (_, i) => ({ ...troll, id: `c${i}` }));
    expect(normalizePins(many)).toHaveLength(10);
  });
  it("coerces a missing name to the id", () => {
    expect(normalizePins([{ pack: "p", id: "i", level: 1 }])[0].name).toBe("i");
  });
});

describe("addPin / removePin / setPinCount", () => {
  it("adds a new pin with count 1", () => {
    expect(addPin([], troll)).toEqual([{ ...troll, count: 1 }]);
  });
  it("increments when already pinned", () => {
    const pins = addPin(addPin([], troll), troll);
    expect(pins).toEqual([{ ...troll, count: 2 }]);
  });
  it("does not exceed MAX_PINS_PER_FORCE distinct entries", () => {
    let pins = [];
    for (let i = 0; i < 12; i++) pins = addPin(pins, { ...troll, id: `c${i}` });
    expect(pins).toHaveLength(10);
  });
  it("incrementing is clamped at 20", () => {
    expect(addPin([{ ...troll, count: 20 }], troll)[0].count).toBe(20);
  });
  it("removes by key", () => {
    const pins = normalizePins([troll, { ...troll, id: "t2" }]);
    expect(removePin(pins, pinKey(troll)).map((p) => p.id)).toEqual(["t2"]);
  });
  it("sets a count (clamped) by key", () => {
    const pins = normalizePins([troll]);
    expect(setPinCount(pins, pinKey(troll), 4)[0].count).toBe(4);
    expect(setPinCount(pins, pinKey(troll), 99)[0].count).toBe(20);
    expect(setPinCount(pins, pinKey(troll), 0)[0].count).toBe(1);
  });
});

describe("pinnedXp / fillerCap", () => {
  it("sums count * xpFor(level - partyLevel)", () => {
    const pins = normalizePins([{ ...troll, count: 2 }, { pack: "p", id: "g", name: "G", level: 1 }]);
    expect(pinnedXp(pins, 5, xpFor)).toBe(2 * xpFor(0) + xpFor(-4));
  });
  it("clamps offsets below -4 and above +4 via xpFor", () => {
    expect(pinnedXp([{ ...troll, level: -1, count: 1 }], 10, xpFor)).toBe(xpFor(-4));
    expect(pinnedXp([{ ...troll, level: 20, count: 1 }], 1, xpFor)).toBe(xpFor(4));
  });
  it("is 0 for no pins", () => {
    expect(pinnedXp([], 3, xpFor)).toBe(0);
    expect(pinnedXp(undefined, 3, xpFor)).toBe(0);
  });
  it("fillerCap is never negative", () => {
    expect(fillerCap(80, 30)).toBe(50);
    expect(fillerCap(80, 80)).toBe(0);
    expect(fillerCap(80, 200)).toBe(0);
  });
});

describe("pinnedFoes / pinSummary", () => {
  it("tags pinned foes", () => {
    expect(pinnedFoes(normalizePins([{ ...troll, count: 2 }]))).toEqual([
      { pack: "pf2e.b1", id: "t1", name: "Troll", level: 5, count: 2, pinned: true },
    ]);
  });
  it("reports distinct and total", () => {
    expect(pinSummary(normalizePins([{ ...troll, count: 2 }, { ...troll, id: "x" }]))).toEqual({ distinct: 2, total: 3 });
    expect(pinSummary(undefined)).toEqual({ distinct: 0, total: 0 });
  });
});

import { mergePinsIntoRoster } from "../scripts/encounter-pins.mjs";

describe("mergePinsIntoRoster", () => {
  const fmt = (k, d) => `${k}|${JSON.stringify(d)}`;
  const base = () => ({ foes: [{ pack: "p", id: "g", name: "G", level: 1, count: 1 }], friend: null, twins: null, lurker: null });
  const resolveAll = async () => true;
  it("returns the roster untouched when there are no pins", async () => {
    const r = base();
    const out = await mergePinsIntoRoster(r, [], { resolve: resolveAll, partyLevel: 3, cap: 80, format: fmt });
    expect(out).toEqual(r);
  });
  it("prepends pinned foes and does not mutate the input", async () => {
    const r = base();
    const out = await mergePinsIntoRoster(r, normalizePins([troll]), { resolve: resolveAll, partyLevel: 5, cap: 80, format: fmt });
    expect(out.foes[0]).toEqual({ ...troll, count: 1, pinned: true });
    expect(out.foes).toHaveLength(2);
    expect(r.foes).toHaveLength(1);
  });
  it("warns PinUnresolved naming the pin and skips it; a throwing resolver counts as unresolved", async () => {
    const out = await mergePinsIntoRoster(base(), normalizePins([troll]), {
      resolve: async () => { throw new Error("boom"); },
      partyLevel: 5, cap: 80, format: fmt,
    });
    expect(out.foes.some((f) => f.pinned)).toBe(false);
    expect(out.warnings[0]).toContain("PF2EDC.Encounter.PinUnresolved");
    expect(out.warnings[0]).toContain("Troll");
  });
  it("warns PinOverBudget when pinned XP exceeds the cap", async () => {
    const out = await mergePinsIntoRoster(base(), normalizePins([{ ...troll, count: 20 }]), {
      resolve: resolveAll, partyLevel: 5, cap: 80, format: fmt, forceName: "F1", xpFor,
    });
    expect(out.warnings.some((w) => w.includes("PF2EDC.Encounter.PinOverBudget"))).toBe(true);
  });
  it("no over-budget warning when within cap", async () => {
    const out = await mergePinsIntoRoster(base(), normalizePins([troll]), { resolve: resolveAll, partyLevel: 5, cap: 80, format: fmt, xpFor });
    expect(out.warnings ?? []).toEqual([]);
  });
});
