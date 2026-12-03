import { describe, it, expect, vi, afterEach } from "vitest";
import { isTimeOfDayEnabled, weigherForNow } from "../scripts/time-of-day.mjs";

afterEach(() => vi.unstubAllGlobals());
const stub = (enabled, hour) =>
  vi.stubGlobal("game", {
    settings: { get: (_m, k) => (k === "timeOfDayAffectsEncounters" ? enabled : undefined) },
    pf2e: { worldClock: { worldTime: { hour, minute: 0 } } },
  });

describe("isTimeOfDayEnabled", () => {
  it("reads the world setting", () => {
    stub(true, 1);
    expect(isTimeOfDayEnabled()).toBe(true);
    stub(false, 1);
    expect(isTimeOfDayEnabled()).toBe(false);
  });
  it("is false when the setting cannot be read", () => {
    vi.stubGlobal("game", {});
    expect(isTimeOfDayEnabled()).toBe(false);
    vi.stubGlobal("game", { settings: { get: () => { throw new Error("unregistered"); } } });
    expect(isTimeOfDayEnabled()).toBe(false);
  });
});

describe("weigherForNow", () => {
  const loadActivity = async () => ({ ghoul: "nocturnal" });
  it("is biased at night when enabled", async () => {
    stub(true, 22);
    const w = await weigherForNow({ loadActivity });
    expect(w.isNeutral).toBe(false);
    expect(w({ slug: "ghoul" })).toBe(3);
  });
  it("is neutral when disabled, at dawn, or when the activity load fails", async () => {
    stub(false, 22);
    expect((await weigherForNow({ loadActivity })).isNeutral).toBe(true);
    stub(true, 6);
    expect((await weigherForNow({ loadActivity })).isNeutral).toBe(true);
    stub(true, 22);
    const w = await weigherForNow({ loadActivity: async () => { throw new Error("x"); } });
    expect(w({ slug: "ghoul" })).toBe(1);
  });
});
