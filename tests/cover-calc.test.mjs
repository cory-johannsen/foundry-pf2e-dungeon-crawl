import { describe, it, expect } from "vitest";
import {
  coverBetween,
  COVER_BONUS,
  COVER_LEVELS,
  sizeIndex,
  higherCover,
} from "../scripts/cover-calc.mjs";

// Rules pinned from the installed pf2e 8.5.0 data packs (read, not recalled):
//  - journals/gm-screen "Terrain and Cover" (Player Core pg. 423-424): Lesser
//    cover +1 AC "if line passes through creatures but no objects", Standard
//    +2, Greater +4; the line runs from the center of the attacker's space to
//    the center of the target's space.
//  - other-effects/effect-cover ("Effect: Cover"): choices lesser 1 /
//    standard 2 / greater 4 (+ greater-prone 4).
//  - actions/basic/take-cover: "If you would have standard cover, you instead
//    gain greater cover ... Otherwise, you gain standard cover."
// The "two sizes larger than both attacker and target gives standard cover"
// wording is NOT in the installed packs; it comes from the issue #1441 spec.

const at = (id, gx, gy, size = "med") => ({ id, gx, gy, size });
const A = at("a", 0, 0);
const T = at("t", 4, 0);

describe("constants", () => {
  it("bonus table", () => {
    expect(COVER_BONUS).toEqual({ none: 0, lesser: 1, standard: 2, greater: 4 });
    expect(COVER_LEVELS).toEqual(["none", "lesser", "standard", "greater"]);
  });
  it("sizeIndex orders sizes and is -1 for junk", () => {
    expect(sizeIndex("tiny")).toBe(0);
    expect(sizeIndex("med")).toBe(2);
    expect(sizeIndex("grg")).toBe(5);
    expect(sizeIndex("bogus")).toBe(-1);
  });
  it("higherCover picks the better level", () => {
    expect(higherCover("lesser", "standard")).toBe("standard");
    expect(higherCover("greater", "none")).toBe("greater");
    expect(higherCover("none", "none")).toBe("none");
  });
});

describe("coverBetween", () => {
  const run = (o = {}) =>
    coverBetween({ attacker: A, target: T, creatures: [], coverCells: [], targetEffectLevel: null, lineBlocked: false, ...o });

  it("open ground is none", () => {
    expect(run()).toEqual({ level: "none", bonus: 0, source: "none" });
  });
  it("one creature in the line is lesser", () => {
    expect(run({ creatures: [at("c", 2, 0)] })).toEqual({ level: "lesser", bonus: 1, source: "creature" });
  });
  it("several creatures are still lesser", () => {
    expect(run({ creatures: [at("c", 1, 0), at("d", 2, 0), at("e", 3, 0)] }).level).toBe("lesser");
  });
  it("a creature two sizes larger than both is standard", () => {
    expect(run({ creatures: [at("c", 2, 0, "huge")] })).toEqual({ level: "standard", bonus: 2, source: "largeCreature" });
  });
  it("only one size larger stays lesser", () => {
    expect(run({ creatures: [at("c", 2, 0, "lg")] }).level).toBe("lesser");
  });
  it("two sizes larger than the target but not the attacker stays lesser", () => {
    const big = at("a", 0, 0, "lg");
    expect(run({ attacker: big, creatures: [at("c", 2, 0, "huge")] }).level).toBe("lesser");
  });
  it("a cover item is standard", () => {
    expect(run({ coverCells: [{ gx: 2, gy: 0 }] })).toEqual({ level: "standard", bonus: 2, source: "coverItem" });
  });
  it("creature plus cover item is standard", () => {
    expect(run({ creatures: [at("c", 1, 0)], coverCells: [{ gx: 2, gy: 0 }] }).level).toBe("standard");
  });
  it("an existing cover effect on the target counts at its own level", () => {
    expect(run({ targetEffectLevel: "standard" })).toEqual({ level: "standard", bonus: 2, source: "takeCover" });
    expect(run({ targetEffectLevel: "greater" })).toEqual({ level: "greater", bonus: 4, source: "takeCover" });
    expect(run({ targetEffectLevel: "lesser" }).level).toBe("lesser");
  });
  it("the highest source wins and is named", () => {
    const r = run({ creatures: [at("c", 1, 0)], coverCells: [{ gx: 2, gy: 0 }], targetEffectLevel: "greater" });
    expect(r).toEqual({ level: "greater", bonus: 4, source: "takeCover" });
    expect(run({ creatures: [at("c", 1, 0)], targetEffectLevel: "lesser" }).level).toBe("lesser");
  });
  it("attacker and target themselves never give cover", () => {
    expect(run({ creatures: [A, T] }).level).toBe("none");
    // a duplicate of the endpoints by id at an in-between cell is still excluded
    expect(run({ creatures: [at("a", 2, 0), at("t", 3, 0)] }).level).toBe("none");
  });
  it("allies count (the calculator does not look at disposition)", () => {
    expect(run({ creatures: [{ ...at("ally", 2, 0), disposition: 1 }] }).level).toBe("lesser");
  });
  it("same cell and adjacent have no cell strictly between", () => {
    expect(coverBetween({ attacker: A, target: A, creatures: [at("c", 0, 0)], coverCells: [{ gx: 0, gy: 0 }] }).level).toBe("none");
    expect(coverBetween({ attacker: A, target: at("t", 1, 0), creatures: [at("c", 0, 0), at("d", 1, 0)], coverCells: [{ gx: 1, gy: 0 }] }).level).toBe("none");
  });
  it("adjacent attacker still faces the target's own cover effect", () => {
    const r = coverBetween({ attacker: A, target: at("t", 1, 0), targetEffectLevel: "standard" });
    expect(r).toEqual({ level: "standard", bonus: 2, source: "takeCover" });
  });
  it("a wall is noLineOfEffect and beats everything", () => {
    const r = run({ lineBlocked: true, creatures: [at("c", 2, 0, "huge")], coverCells: [{ gx: 2, gy: 0 }], targetEffectLevel: "greater" });
    expect(r).toEqual({ level: "noLineOfEffect", bonus: 0, source: "wall" });
  });
  it("diagonal and shallow-diagonal lines pick up creatures (supercover)", () => {
    expect(run({ target: at("t", 4, 4), creatures: [at("c", 2, 2)] }).level).toBe("lesser");
    expect(run({ target: at("t", 4, 1), creatures: [at("c", 2, 1)] }).level).toBe("lesser");
    expect(run({ target: at("t", 4, 4), creatures: [at("c", 3, 0)] }).level).toBe("none");
  });
  it("creatures off the line give nothing", () => {
    expect(run({ creatures: [at("c", 2, 3)] }).level).toBe("none");
  });
  it("missing or non-finite input is none and never throws", () => {
    expect(coverBetween()).toEqual({ level: "none", bonus: 0, source: "none" });
    expect(coverBetween({})).toEqual({ level: "none", bonus: 0, source: "none" });
    expect(coverBetween({ attacker: { gx: NaN, gy: 0 }, target: T })).toEqual({ level: "none", bonus: 0, source: "none" });
    expect(run({ creatures: [{ id: "x", gx: undefined, gy: 0 }, null] }).level).toBe("none");
    expect(run({ creatures: null, coverCells: undefined }).level).toBe("none");
    expect(run({ targetEffectLevel: "bogus" }).level).toBe("none");
  });
});
