import { describe, it, expect } from "vitest";
import { parseRustAbility, strikeMatchesLimbs, rustAbilityOf } from "../scripts/rust-ability.mjs";

// #1051 (written after the code): unit pins for the Rust text parser. The
// end-to-end behavior over the real pack texts is in
// strike-equipment-riders-rust-limbs.test.mjs.
describe("parseRustAbility", () => {
  it("reads the Rust Monster's pack wording (HTML, @Damage, @UUID)", () => {
    const html =
      "<p>A rust monster's antenna causes metal to rapidly rust and corrode.</p>\n<p>If it succeeds at an antenna Strike or Disarm attempt with its antenna, the rust monster deals @Damage[2d6[untyped]] damage (doubled on a critical hit) to a metal item the target is wearing or holding, ignoring its Hardness.</p>";
    expect(parseRustAbility(html)).toEqual({ limbs: ["antenna"], critOnly: false, dice: "2d6", doubleOnCrit: true, disarm: true });
  });
  it("splits 'a or b' limbs and reads 3d6 / 'double damage'", () => {
    const text = "If it succeeds at a mandibles or oxidizing spit Strike, the ore louse deals @Damage[3d6[untyped]] damage (or double damage on a critical hit) to a metal item.";
    expect(parseRustAbility(text)).toMatchObject({ limbs: ["mandible", "oxidizing spit"], dice: "3d6", doubleOnCrit: true, disarm: false });
  });
  it("critical-only, undoubled (rust ooze wording)", () => {
    const text = "When a rust ooze critically succeeds at a pseudopod Strike, it deals @Damage[2d6[acid]] damage to a metal item the target is wearing or holding.";
    expect(parseRustAbility(text)).toMatchObject({ limbs: ["pseudopod"], critOnly: true, doubleOnCrit: false });
  });
  it("is null when no Strike is named or the text is missing", () => {
    expect(parseRustAbility("")).toBeNull();
    expect(parseRustAbility(undefined)).toBeNull();
    expect(parseRustAbility("Metal rusts.")).toBeNull();
    expect(rustAbilityOf({ system: {} })).toBeNull();
  });
});

describe("strikeMatchesLimbs", () => {
  it("matches label, slug, item slug or item name as whole words, plural-insensitive", () => {
    expect(strikeMatchesLimbs({ label: "Claw" }, ["claw"])).toBe(true);
    expect(strikeMatchesLimbs({ slug: "oxidizing-spit" }, ["oxidizing spit"])).toBe(true);
    expect(strikeMatchesLimbs({ item: { slug: "antenna" } }, ["antenna"])).toBe(true);
    expect(strikeMatchesLimbs({ item: { name: "Tongue" } }, ["tongue"])).toBe(true);
  });
  it("does not match a different limb or a substring of a word", () => {
    expect(strikeMatchesLimbs({ label: "Mandibles" }, ["antenna"])).toBe(false);
    expect(strikeMatchesLimbs({ label: "Tonguelash" }, ["tongue"])).toBe(false);
    expect(strikeMatchesLimbs({}, ["tongue"])).toBe(false);
    expect(strikeMatchesLimbs({ label: "Tongue" }, [])).toBe(false);
  });
});
