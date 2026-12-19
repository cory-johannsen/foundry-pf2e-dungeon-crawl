import { describe, it, expect } from "vitest";
import { withRemovalMarkers } from "../scripts/flag-write.mjs";
import { forcesWriteValue } from "../scripts/force-hostility.mjs";
import { mergingFlagStore } from "./helpers/merging-flag-store.mjs";

// #2137
describe("withRemovalMarkers", () => {
  it("marks a dropped top-level key", () => {
    expect(withRemovalMarkers({ a: 1, b: 2 }, { a: 1 })).toEqual({ a: 1, "-=b": null });
  });
  it("recurses into nested plain objects", () => {
    expect(withRemovalMarkers({ g: { x: 1, y: 2 } }, { g: { x: 1 } })).toEqual({ g: { x: 1, "-=y": null } });
  });
  it("arrays are replaced wholesale and never marked", () => {
    expect(withRemovalMarkers({ l: [1, 2, 3] }, { l: [1] })).toEqual({ l: [1] });
    expect(withRemovalMarkers({ l: [1] }, {})).toEqual({ "-=l": null });
  });
  it("a prev key already starting -= is not marked again", () => {
    expect(withRemovalMarkers({ "-=k": null, a: 1 }, { a: 1 })).toEqual({ a: 1 });
  });
  it("a missing prev adds nothing; a non-table next is returned as is", () => {
    expect(withRemovalMarkers(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(withRemovalMarkers({ a: 1 }, "x")).toBe("x");
    expect(withRemovalMarkers({ a: 1 }, null)).toBeNull();
    expect(withRemovalMarkers({ a: 1 }, [1])).toEqual([1]);
  });
  it("never mutates its arguments", () => {
    const prev = { a: 1, b: { c: 1 } }, next = { b: {} };
    withRemovalMarkers(prev, next);
    expect(prev).toEqual({ a: 1, b: { c: 1 } });
    expect(next).toEqual({ b: {} });
  });
  it("forcesWriteValue is the same function's result over pinned inputs (byte-identical to before)", () => {
    const cases = [
      [{ a: 1, b: 2 }, { a: 1 }, { a: 1, "-=b": null }],
      [{ g: { x: 1, y: 2 } }, { g: { x: 1 } }, { g: { x: 1, "-=y": null } }],
      [{ "-=k": null, a: 1 }, { a: 1 }, { a: 1 }],
      [{ a: 1 }, "str", "str"],
    ];
    for (const [p, n, want] of cases) expect(forcesWriteValue(p, n)).toEqual(want);
  });
});

describe("the merging flag fake follows Foundry", () => {
  const S = "m";
  it("setFlag merges: a dropped key stays", async () => {
    const s = mergingFlagStore({ [S]: { rec: { a: 1, b: 2 } } });
    await s.setFlag(S, "rec", { a: 5 });
    expect(s.getFlag(S, "rec")).toEqual({ a: 5, b: 2 });
  });
  it("-=key deletes, also nested; a -= on a missing key is a no-op", async () => {
    const s = mergingFlagStore({ [S]: { rec: { a: 1, g: { x: 1, y: 2 } } } });
    await s.setFlag(S, "rec", { "-=a": null, g: { "-=y": null }, "-=nope": null });
    expect(s.getFlag(S, "rec")).toEqual({ g: { x: 1 } });
  });
  it("arrays are replaced, not merged", async () => {
    const s = mergingFlagStore({ [S]: { rec: { l: [1, 2, 3] } } });
    await s.setFlag(S, "rec", { l: [9] });
    expect(s.getFlag(S, "rec").l).toEqual([9]);
  });
  it("a dotted-key update merges the same way", async () => {
    const s = mergingFlagStore({ [S]: { affliction: { stage: 1, onsetUntil: 5 } } });
    await s.update({ [`flags.${S}.affliction`]: { stage: 2 } });
    expect(s.getFlag(S, "affliction")).toEqual({ stage: 2, onsetUntil: 5 });
    await s.update({ [`flags.${S}.affliction`]: { "-=onsetUntil": null } });
    expect(s.getFlag(S, "affliction")).toEqual({ stage: 2 });
  });
  it("unsetFlag removes the whole key", async () => {
    const s = mergingFlagStore({ [S]: { rec: { a: 1 } } });
    await s.unsetFlag(S, "rec");
    expect(s.getFlag(S, "rec")).toBeUndefined();
  });
});
