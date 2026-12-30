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

// #1452: saves and Stealth. Rules pinned from the installed pf2e 8.5.0 packs:
//  - journals/gm-screen "Terrain and Cover": Lesser Cover is "+1 circumstance
//    bonus to AC if line passes through creatures but no objects" and "Can
//    Hide: No"; Cover (Standard) is "+2 ... AC, Reflex saves against area
//    effects, and Stealth checks to Hide or Sneak"; Greater "As cover, but a
//    +4 bonus". The line is drawn "from the center of the attacker's space OR
//    BURST" to the target.
//  - other-effects/effect-cover: lesser is only on the `ac` FlatModifier; the
//    `reflex` modifier needs `area-effect`, the `stealth` one action:hide /
//    action:sneak / avoid-detection; none is limited by cover level except
//    greater-prone.
//  - actions/basic/take-cover: "...+4 circumstance bonus to AC; to Reflex
//    saves against area effects; and to Stealth checks".
describe("coverBetween forRoll (#1452)", () => {
  const run = (o = {}) =>
    coverBetween({ attacker: A, target: T, creatures: [], coverCells: [], targetEffectLevel: null, lineBlocked: false, ...o });
  const NONE = { level: "none", bonus: 0, source: "none" };

  it("ac is the default and unchanged", () => {
    const o = { creatures: [at("c", 2, 0)] };
    expect(run({ ...o, forRoll: "ac" })).toEqual(run(o));
    expect(run(o).level).toBe("lesser");
  });
  it.each(["save", "stealth"])("%s: lesser counts as none", (forRoll) => {
    expect(run({ creatures: [at("c", 2, 0)], forRoll })).toEqual(NONE);
    expect(run({ targetEffectLevel: "lesser", forRoll })).toEqual(NONE);
  });
  it.each(["save", "stealth"])("%s: standard and greater pass through", (forRoll) => {
    expect(run({ coverCells: [{ gx: 2, gy: 0 }], forRoll })).toEqual({ level: "standard", bonus: 2, source: "coverItem" });
    expect(run({ creatures: [at("c", 2, 0, "huge")], forRoll }).level).toBe("standard");
    expect(run({ targetEffectLevel: "greater", forRoll })).toEqual({ level: "greater", bonus: 4, source: "takeCover" });
  });
  it.each(["save", "stealth"])("%s: a lesser creature does not hide a standard cover item", (forRoll) => {
    expect(run({ creatures: [at("c", 1, 0)], coverCells: [{ gx: 2, gy: 0 }], forRoll }).level).toBe("standard");
  });
  it.each(["ac", "save", "stealth"])("%s: no line of effect wins", (forRoll) => {
    expect(run({ lineBlocked: true, coverCells: [{ gx: 2, gy: 0 }], forRoll })).toEqual({ level: "noLineOfEffect", bonus: 0, source: "wall" });
  });
  it.each(["save", "stealth"])("%s: origin on the target or adjacent gives none", (forRoll) => {
    expect(run({ attacker: at("a", 4, 0), forRoll })).toEqual(NONE);
    expect(run({ attacker: at("a", 3, 0), coverCells: [{ gx: 2, gy: 0 }], creatures: [at("c", 3, 0)], forRoll })).toEqual(NONE);
  });
  it("an invalid forRoll reads as ac", () => {
    expect(run({ creatures: [at("c", 2, 0)], forRoll: "bogus" }).level).toBe("lesser");
    expect(run({ creatures: [at("c", 2, 0)], forRoll: null }).level).toBe("lesser");
  });
});

describe("multi-cell creatures count by footprint (#1869)", () => {
  const huge = (cells) => ({ id: "e", gx: cells[0].gx, gy: cells[0].gy, size: "huge", cells });
  const block = (gx, gy, w = 3, h = 3) => Array.from({ length: w * h }, (_, i) => ({ gx: gx + (i % w), gy: gy + Math.floor(i / w) }));
  it("a Huge creature whose body covers the line gives standard cover although its top-left cell is off it", () => {
    const r = coverBetween({ attacker: A, target: T, creatures: [huge(block(1, -1))] });
    expect(r).toMatchObject({ level: "standard", source: "largeCreature" });
  });
  it("without a footprint the top-left cell alone decides (unchanged)", () => {
    const r = coverBetween({ attacker: A, target: T, creatures: [at("e", 1, -1, "huge")] });
    expect(r.level).toBe("none");
  });
  it("a footprint that never touches the cells strictly between gives nothing", () => {
    const r = coverBetween({ attacker: A, target: T, creatures: [huge(block(1, 1))] });
    expect(r.level).toBe("none");
  });
  it("a footprint covering only an endpoint cell is not between", () => {
    const r = coverBetween({ attacker: A, target: T, creatures: [{ id: "e", gx: 4, gy: 0, size: "med", cells: [{ gx: 4, gy: 0 }, { gx: 5, gy: 0 }] }] });
    expect(r.level).toBe("none");
  });
  it("a Large creature (one size up) over the line is lesser cover, not standard", () => {
    const r = coverBetween({ attacker: A, target: T, creatures: [{ id: "l", gx: 2, gy: -1, size: "lg", cells: block(2, -1, 2, 2) }] });
    expect(r).toMatchObject({ level: "lesser", source: "creature" });
  });
});

describe("sharedWith (#3985: We Are One)", () => {
  const base = { attacker: A, target: T, creatures: [], coverCells: [], lineBlocked: false };
  it("gives Lesser cover with nothing between, even for an adjacent attacker", () => {
    expect(coverBetween({ ...base, sharedWith: "partner" })).toEqual({ level: "lesser", bonus: 1, source: "sharedSpace" });
    expect(coverBetween({ ...base, attacker: at("a", 3, 0), sharedWith: "partner" }).bonus).toBe(1);
  });
  it("is absent-safe: no key, no change", () => {
    expect(coverBetween(base)).toEqual({ level: "none", bonus: 0, source: "none" });
  });
  it("a higher cover wins and a wall still blocks", () => {
    expect(coverBetween({ ...base, sharedWith: "p", coverCells: [{ gx: 2, gy: 0 }] }).level).toBe("standard");
    expect(coverBetween({ ...base, sharedWith: "p", lineBlocked: true }).level).toBe("noLineOfEffect");
  });
  it("Lesser counts for AC only", () => {
    expect(coverBetween({ ...base, sharedWith: "p", forRoll: "save" }).level).toBe("none");
  });
});

// #4333: a burst's origin is a point: it carries no size, so only the target's size is compared with the blocker's.
describe("coverBetween with a point origin (#4333)", () => {
  const cell = (id, gx, gy, size) => ({ id, gx, gy, size });
  const burst = (blockerSize, targetSize, over = {}) => coverBetween({
    attacker: { id: "__area-origin__", gx: 0, gy: 0, size: undefined, ...over },
    target: cell("t", 4, 0, targetSize),
    creatures: [cell("b", 2, 0, blockerSize)],
    forRoll: "save",
  });
  it("a point origin does not stop a Large blocker giving a Small target standard cover", () => {
    expect(burst("lg", "sm", { pointOrigin: true })).toMatchObject({ level: "standard", bonus: 2, source: "largeCreature" });
  });
  it("a Large blocker vs a Large target is lesser, none for a save", () => {
    expect(burst("lg", "lg", { pointOrigin: true })).toMatchObject({ level: "none", bonus: 0 });
    expect(coverBetween({ attacker: cell("o", 0, 0, undefined), target: cell("t", 4, 0, "lg"), creatures: [cell("b", 2, 0, "lg")] })).toMatchObject({ level: "lesser" });
  });
  it("an attacker whose size is unknown (NOT a point origin) stays conservative: lesser, never standard", () => {
    expect(coverBetween({ attacker: cell("a", 0, 0, undefined), target: cell("t", 4, 0, "sm"), creatures: [cell("b", 2, 0, "lg")] })).toMatchObject({ level: "lesser" });
  });
  it("a real attacker's size still counts with a point-free origin (a Large attacker is not two sizes below a Large blocker)", () => {
    expect(coverBetween({ attacker: cell("a", 0, 0, "lg"), target: cell("t", 4, 0, "sm"), creatures: [cell("b", 2, 0, "lg")] })).toMatchObject({ level: "lesser" });
    expect(coverBetween({ attacker: cell("a", 0, 0, "sm"), target: cell("t", 4, 0, "sm"), creatures: [cell("b", 2, 0, "lg")] })).toMatchObject({ level: "standard" });
  });
  it("an unknown target size never gives standard cover, point origin or not", () => {
    expect(burst("lg", undefined, { pointOrigin: true })).toMatchObject({ level: "none" });
  });
});
