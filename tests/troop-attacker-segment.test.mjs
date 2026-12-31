// #4384 Task 2: the pure attacker-segment picker. Plain-object segments (live shape: a token document with its own actor).
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { pickAttackerSegment } from "../scripts/troop-attacker-segment.mjs";

const seg = (id) => ({ id, actor: { id: `a-${id}` } });
const A = seg("A"), B = seg("B"), C = seg("C");
const target = { token: { id: "T" } };
const flank = (...ids) => (t) => ids.includes(t.id);
const rank = (m) => (t) => m[t.id];

describe("pickAttackerSegment", () => {
  it("one segment: returns it as 'only' without calling either callback", () => {
    const f = vi.fn(), c = vi.fn();
    expect(pickAttackerSegment([A], target, { isFlankingFrom: f, coverRankFrom: c })).toEqual({ token: A, reason: "only" });
    expect(f).not.toHaveBeenCalled();
    expect(c).not.toHaveBeenCalled();
  });
  it("the second flanks and the first does not: the second, 'flanking'", () => {
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank("B"), coverRankFrom: rank({ A: 0, B: 4 }) })).toEqual({ token: B, reason: "flanking" });
  });
  it("two flank: the lower cover rank wins, the first on a tie", () => {
    expect(pickAttackerSegment([A, B, C], target, { isFlankingFrom: flank("B", "C"), coverRankFrom: rank({ A: 0, B: 4, C: 2 }) }).token).toBe(C);
    expect(pickAttackerSegment([A, B, C], target, { isFlankingFrom: flank("B", "C"), coverRankFrom: rank({ A: 0, B: 2, C: 2 }) }).token).toBe(B);
  });
  it("none flanks: the least cover (ranks 2/0/4 -> the rank-0 one), 'cover'", () => {
    expect(pickAttackerSegment([A, B, C], target, { isFlankingFrom: flank(), coverRankFrom: rank({ A: 2, B: 0, C: 4 }) })).toEqual({ token: B, reason: "cover" });
  });
  it("pick 'mostCover' takes the highest rank", () => {
    expect(pickAttackerSegment([A, B, C], target, { isFlankingFrom: flank(), coverRankFrom: rank({ A: 2, B: 0, C: 4 }), pick: "mostCover" }).token).toBe(C);
  });
  it("equal cover on every segment and no flank: the first, 'first'", () => {
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank(), coverRankFrom: rank({ A: 0, B: 0 }) })).toEqual({ token: A, reason: "first" });
  });
  it("a throwing flank test for the first only: the second still wins", () => {
    const f = (t) => { if (t.id === "A") throw new Error("x"); return t.id === "B"; };
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: f, coverRankFrom: rank({ A: 0, B: 0 }) }).token).toBe(B);
  });
  it("every callback throws or is non-finite: the first segment, 'first'", () => {
    const boom = () => { throw new Error("x"); };
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: boom, coverRankFrom: boom })).toEqual({ token: A, reason: "first" });
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank(), coverRankFrom: () => NaN })).toEqual({ token: A, reason: "first" });
  });
  it("a segment with a non-finite rank has no line: a finite one beats it even when it is later in the list", () => {
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank(), coverRankFrom: rank({ A: NaN, B: 1 }) })).toEqual({ token: B, reason: "cover" });
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank(), coverRankFrom: rank({ A: Infinity, B: 3 }) }).token).toBe(B);
  });
  it("a throwing cover rank never hides a flanking segment (flanking is chosen on its own)", () => {
    const boom = () => { throw new Error("x"); };
    expect(pickAttackerSegment([A, B], target, { isFlankingFrom: flank("B"), coverRankFrom: boom })).toEqual({ token: B, reason: "flanking" });
  });
  it("no flanking callback at all: cover only; no cover callback: first", () => {
    expect(pickAttackerSegment([A, B], target, { coverRankFrom: rank({ A: 2, B: 0 }) }).token).toBe(B);
    expect(pickAttackerSegment([A, B], target, {}).token).toBe(A);
  });
  it("empty, null or undefined segments: { token: undefined, reason: 'first' }", () => {
    for (const s of [[], null, undefined]) expect(pickAttackerSegment(s, target, {})).toEqual({ token: undefined, reason: "first" });
  });
  it("is deterministic and does not reorder or mutate its input", () => {
    const list = [A, B, C];
    const r1 = pickAttackerSegment(list, target, { isFlankingFrom: flank("C"), coverRankFrom: rank({ A: 0, B: 0, C: 0 }) });
    expect(pickAttackerSegment(list, target, { isFlankingFrom: flank("C"), coverRankFrom: rank({ A: 0, B: 0, C: 0 }) })).toEqual(r1);
    expect(list).toEqual([A, B, C]);
  });
  it("the leaf imports nothing", () => {
    expect(readFileSync("scripts/troop-attacker-segment.mjs", "utf8")).not.toMatch(/^\s*import\s/m);
  });
});
