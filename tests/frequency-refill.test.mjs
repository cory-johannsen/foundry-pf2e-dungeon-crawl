// #2289: an hourly (`per: "PT1H"`) reaction frequency. PF2e refills a frequency only at rest or daily preparation, so the module stamps
// `flags.pf2e-dungeon-crawl.frequencyRefillAt = worldTime + 3600` when a PT1H use is spent, and treats the use as available again once
// the world clock reaches the stamp. Frequencies in the live shape (`system.frequency { value, max, per }`, per a plain string).
import { describe, it, expect } from "vitest";
import { frequencySpendUpdate, isFrequencyAvailable, perSeconds } from "../scripts/frequency-refill.mjs";

const MODULE = "pf2e-dungeon-crawl";
const item = ({ value = 1, max = 1, per = "PT1H", refillAt = undefined } = {}) => ({
  system: { frequency: { value, max, per } },
  flags: refillAt === undefined ? {} : { [MODULE]: { frequencyRefillAt: refillAt } },
});

describe("perSeconds", () => {
  it("maps a minute to 60, ten minutes to 600, an hour to 3600 and everything else to null (#3653)", () => {
    expect(perSeconds("PT1M")).toBe(60);
    expect(perSeconds("PT10M")).toBe(600);
    expect(perSeconds("PT1H")).toBe(3600);
    for (const per of ["day", "round", "turn", "week", "PT24H", "P1W", "toString", "constructor", "", null, undefined]) expect(perSeconds(per)).toBeNull();
  });
});

describe("frequencySpendUpdate", () => {
  it("spends one use and stamps the refill time for an hourly frequency, in one update", () => {
    expect(frequencySpendUpdate(item({ value: 1 }), 7359)).toEqual({
      "system.frequency.value": 0,
      [`flags.${MODULE}.frequencyRefillAt`]: 7359 + 3600,
    });
  });

  it("only spends a use for a per-day, per-round or missing frequency (no stamp, as before)", () => {
    expect(frequencySpendUpdate(item({ value: 1, per: "day" }), 7359)).toEqual({ "system.frequency.value": 0 });
    expect(frequencySpendUpdate(item({ value: 2, max: 2, per: "round" }), 7359)).toEqual({ "system.frequency.value": 1 });
    expect(frequencySpendUpdate({ system: {} }, 7359)).toBeNull();
  });

  it("starts from max when the refill is already due, so the use is spent from a full frequency", () => {
    expect(frequencySpendUpdate(item({ value: 0, max: 1, refillAt: 5000 }), 7359)).toEqual({
      "system.frequency.value": 0,
      [`flags.${MODULE}.frequencyRefillAt`]: 7359 + 3600,
    });
    expect(frequencySpendUpdate(item({ value: 0, max: 2, refillAt: 5000 }), 7359)).toMatchObject({ "system.frequency.value": 1 });
  });

  it("stamps ten minutes and a minute ahead, and PT10M is available again at now+600 and not at now+599 (#3653)", () => {
    expect(frequencySpendUpdate(item({ value: 1, per: "PT10M" }), 1000)).toEqual({ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 1600 });
    expect(frequencySpendUpdate(item({ value: 1, per: "PT1M" }), 1000)).toEqual({ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 1060 });
    const spent = item({ value: 0, per: "PT10M", refillAt: 1600 });
    expect(isFrequencyAvailable(spent, 1599)).toBe(false);
    expect(isFrequencyAvailable(spent, 1600)).toBe(true);
    expect(isFrequencyAvailable(item({ value: 0, per: "PT1M", refillAt: 1060 }), 1059)).toBe(false);
    expect(isFrequencyAvailable(item({ value: 0, per: "PT1M", refillAt: 1060 }), 1060)).toBe(true);
    expect(isFrequencyAvailable(item({ value: 0, per: "day", refillAt: 1 }), 99999)).toBe(false);
  });

  it("never goes below zero", () => {
    expect(frequencySpendUpdate(item({ value: 0, per: "day" }), 7359)).toEqual({ "system.frequency.value": 0 });
  });

  it("does not stamp without a world clock", () => {
    expect(frequencySpendUpdate(item({ value: 1 }), undefined)).toEqual({ "system.frequency.value": 0 });
  });
});

describe("isFrequencyAvailable", () => {
  it("is true with a use left, whatever the stamp", () => {
    expect(isFrequencyAvailable(item({ value: 1 }), 100)).toBe(true);
    expect(isFrequencyAvailable(item({ value: 1, refillAt: 9999 }), 100)).toBe(true);
  });

  it("is false with no use left and no stamp, or before the stamp", () => {
    expect(isFrequencyAvailable(item({ value: 0 }), 100)).toBe(false);
    expect(isFrequencyAvailable(item({ value: 0, refillAt: 3959 }), 3958)).toBe(false);
  });

  it("is true again at or after the stamp for an hourly frequency", () => {
    expect(isFrequencyAvailable(item({ value: 0, refillAt: 3959 }), 3959)).toBe(true);
    expect(isFrequencyAvailable(item({ value: 0, refillAt: 3959 }), 90000)).toBe(true);
  });

  it("ignores the stamp on a per-day frequency (the system's rest refill owns it)", () => {
    expect(isFrequencyAvailable(item({ value: 0, per: "day", refillAt: 0 }), 90000)).toBe(false);
  });

  it("an item with no frequency is always available; a missing clock never refills", () => {
    expect(isFrequencyAvailable({ system: {} }, 100)).toBe(true);
    expect(isFrequencyAvailable(item({ value: 0, refillAt: 0 }), undefined)).toBe(false);
  });

  it("reads the stamp through getFlag on a live document", () => {
    const doc = { system: { frequency: { value: 0, max: 1, per: "PT1H" } }, getFlag: (m, k) => (m === MODULE && k === "frequencyRefillAt" ? 200 : undefined) };
    expect(isFrequencyAvailable(doc, 200)).toBe(true);
    expect(isFrequencyAvailable(doc, 199)).toBe(false);
  });
});
