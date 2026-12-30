import { describe, it, expect } from "vitest";
import { fanOutSegments } from "../scripts/troop-area-fanout.mjs";

// #4383: the pure fan-out. Views are shaped like segmentViews() (segmentTokenId + realCombatant); plain combatants have neither.
const real = (id) => ({ id });
const view = (c, tokenId) => ({ id: c.id, segmentTokenId: tokenId, realCombatant: c });

describe("fanOutSegments (#4383)", () => {
  const troop = real("troop");
  const solo = real("solo");
  const s1 = view(troop, "t1");
  const s2 = view(troop, "t2");

  it("replaces a troop target by each caught segment view, in the finder's order", () => {
    expect(fanOutSegments([troop], [s2, s1])).toEqual([s2, s1]);
  });
  it("keeps a non-troop target as it was", () => {
    expect(fanOutSegments([solo], [solo])).toEqual([solo]);
    expect(fanOutSegments([solo], [])).toEqual([solo]);
  });
  it("keeps the list's own order: a troop between two creatures fans out in place", () => {
    const other = real("other");
    expect(fanOutSegments([solo, troop, other], [solo, s1, s2, other])).toEqual([solo, s1, s2, other]);
  });
  it("a troop the finder caught no segment of stays one entry (the route's own geometry chose it)", () => {
    expect(fanOutSegments([troop], [solo])).toEqual([troop]);
    expect(fanOutSegments([troop], null)).toEqual([troop]);
  });
  it("only the caught segments: a troop with three segments of which two are in the area gives two entries", () => {
    expect(fanOutSegments([troop], [s1, s2])).toHaveLength(2);
  });
  it("a segment token caught twice is one entry", () => {
    expect(fanOutSegments([troop], [s1, s1, s2])).toEqual([s1, s2]);
  });
  it("a target that is itself a segment view fans out to the caught views of its troop", () => {
    expect(fanOutSegments([s1], [s1, s2])).toEqual([s1, s2]);
  });
  it("a caught segment of a creature that is not a target is not added", () => {
    expect(fanOutSegments([solo], [s1, s2])).toEqual([solo]);
  });
  it("never throws on nothing", () => {
    expect(fanOutSegments(null, null)).toEqual([]);
    expect(fanOutSegments([null], [null])).toEqual([null]);
  });
});

import { fanOutByTokenIds } from "../scripts/troop-area-fanout.mjs";
describe("fanOutByTokenIds (#4383)", () => {
  const troop = { id: "troop" };
  const viewsOf = (c) => (c.id === "troop" ? [{ id: "troop", segmentTokenId: "t1", realCombatant: c }, { id: "troop", segmentTokenId: "t2", realCombatant: c }, { id: "troop", segmentTokenId: "t3", realCombatant: c }] : [c]);
  it("becomes the views of exactly the recorded segment tokens", () => {
    expect(fanOutByTokenIds([troop], { troop: ["t3", "t1"] }, viewsOf).map((v) => v.segmentTokenId)).toEqual(["t1", "t3"]);
  });
  it("an unrecorded target, no record, or no viewsOf leaves the list as it was", () => {
    const solo = { id: "solo" };
    expect(fanOutByTokenIds([solo, troop], { troop: ["t2"] }, viewsOf).map((v) => v.segmentTokenId ?? v.id)).toEqual(["solo", "t2"]);
    expect(fanOutByTokenIds([troop], undefined, viewsOf)).toEqual([troop]);
    expect(fanOutByTokenIds([troop], { troop: ["t2"] })).toEqual([troop]);
    expect(fanOutByTokenIds([troop], { troop: [] }, viewsOf)).toEqual([troop]);
  });
  it("recorded ids that match no live segment keep the target (nothing the route affected is dropped)", () => {
    expect(fanOutByTokenIds([troop], { troop: ["gone"] }, viewsOf)).toEqual([troop]);
  });
});
