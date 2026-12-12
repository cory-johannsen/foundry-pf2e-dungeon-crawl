import { describe, it, expect } from "vitest";
import { imprisonTurnOutcome, durationSecondsOf, shortenedDuration, ROUND_SECONDS } from "../scripts/imprison-turn.mjs";

// #1855: the pure rules of an imprisoned creature's end-of-turn Will save.

describe("imprisonTurnOutcome", () => {
  it("a critical success ends the imprisonment whatever is left", () => {
    expect(imprisonTurnOutcome("criticalSuccess", 60)).toEqual({ action: "end", remainingSeconds: 0 });
    expect(imprisonTurnOutcome("criticalSuccess", 3)).toEqual({ action: "end", remainingSeconds: 0 });
  });
  it("a success shortens by one round (6 s)", () => {
    expect(imprisonTurnOutcome("success", 60)).toEqual({ action: "shorten", remainingSeconds: 54 });
    expect(imprisonTurnOutcome("success", 12)).toEqual({ action: "shorten", remainingSeconds: 6 });
  });
  it("a success with 6 s or less left ends it", () => {
    expect(imprisonTurnOutcome("success", 6)).toEqual({ action: "end", remainingSeconds: 0 });
    expect(imprisonTurnOutcome("success", 3)).toEqual({ action: "end", remainingSeconds: 0 });
    expect(imprisonTurnOutcome("success", 0)).toEqual({ action: "end", remainingSeconds: 0 });
  });
  it("a failure and a critical failure change nothing", () => {
    expect(imprisonTurnOutcome("failure", 60)).toEqual({ action: "none", remainingSeconds: 60 });
    expect(imprisonTurnOutcome("criticalFailure", 33)).toEqual({ action: "none", remainingSeconds: 33 });
  });
  it("an unknown or missing outcome changes nothing", () => {
    expect(imprisonTurnOutcome(null, 60)).toEqual({ action: "none", remainingSeconds: 60 });
    expect(imprisonTurnOutcome("bogus", 60)).toEqual({ action: "none", remainingSeconds: 60 });
  });
  it("an unreadable remaining duration never shortens: a success ends only on 0 or less, else none", () => {
    expect(imprisonTurnOutcome("success", NaN)).toEqual({ action: "none", remainingSeconds: NaN });
  });
  it("a round is 6 seconds", () => expect(ROUND_SECONDS).toBe(6));
});

describe("effect duration helpers", () => {
  it("reads rounds, minutes, hours and days as seconds; anything else is null", () => {
    expect(durationSecondsOf({ value: 1, unit: "minutes" })).toBe(60);
    expect(durationSecondsOf({ value: 10, unit: "rounds" })).toBe(60);
    expect(durationSecondsOf({ value: 1, unit: "hours" })).toBe(3600);
    expect(durationSecondsOf({ value: 1, unit: "days" })).toBe(86400);
    expect(durationSecondsOf({ value: -1, unit: "unlimited" })).toBeNull();
    expect(durationSecondsOf(null)).toBeNull();
  });
  it("shortens a duration by seconds, as rounds, keeping its expiry", () => {
    expect(shortenedDuration({ value: 1, unit: "minutes", expiry: "turn-start", sustained: false }, 6)).toEqual({ value: 9, unit: "rounds", expiry: "turn-start", sustained: false });
    expect(shortenedDuration({ value: 9, unit: "rounds", expiry: "turn-start" }, 6)).toEqual({ value: 8, unit: "rounds", expiry: "turn-start" });
  });
  it("never shortens to below one round, and leaves an unreadable duration alone", () => {
    expect(shortenedDuration({ value: 1, unit: "rounds" }, 6)).toEqual({ value: 1, unit: "rounds" });
    expect(shortenedDuration({ value: -1, unit: "unlimited" }, 6)).toBeNull();
  });
});
