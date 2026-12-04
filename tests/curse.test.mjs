import { describe, it, expect } from "vitest";
import { buildCurseRecord, findCurses, isUnlimitedCurse, curseOf } from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const effect = (curse, unit = "rounds") => ({ id: "e", flags: { [MODULE]: { curse } }, system: { duration: { unit } } });

describe("buildCurseRecord (#1096)", () => {
  it("reads the counteract level from the actor and the DC from the context", () => {
    expect(buildCurseRecord({ sourceAbility: "All Becomes Flame", actor: { level: 11 }, dc: 32, suppressible: true })).toEqual({
      sourceAbility: "All Becomes Flame",
      counteractLevel: 11,
      counteractDC: 32,
      suppressible: true,
      suppressedUntil: null,
      removableOnlyBy: null,
      grantedItemIds: [],
    });
  });

  it("an explicit rank hint wins over the actor level, and removableOnlyBy is carried", () => {
    const r = buildCurseRecord({ sourceAbility: "X", actor: { level: 3 }, dc: null, rankHint: 9, removableOnlyBy: "wish" });
    expect(r.counteractLevel).toBe(9);
    expect(r.counteractDC).toBeNull();
    expect(r.suppressible).toBe(false);
    expect(r.removableOnlyBy).toBe("wish");
  });
});

describe("findCurses / isUnlimitedCurse (#1096)", () => {
  it("finds only effects carrying a curse flag", () => {
    const a = effect({ sourceAbility: "A" });
    const b = { id: "b", flags: {}, system: {} };
    expect(findCurses({ itemTypes: { effect: [a, b] } })).toEqual([a]);
    expect(findCurses(null)).toEqual([]);
  });

  it("an unlimited-duration curse is unlimited; a timed one and a non-curse are not", () => {
    expect(isUnlimitedCurse(effect({ x: 1 }, "unlimited"))).toBe(true);
    expect(isUnlimitedCurse(effect({ x: 1 }, "hours"))).toBe(false);
    expect(isUnlimitedCurse({ flags: {}, system: { duration: { unit: "unlimited" } } })).toBe(false);
    expect(curseOf(effect({ x: 1 }))).toEqual({ x: 1 });
  });
});
