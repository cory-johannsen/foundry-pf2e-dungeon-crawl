import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseDamageLink, parseBasicCheckLink, DAMAGE_LINK_PATTERN, BASIC_CHECK_LINK_PATTERN } from "../scripts/damage-link-options.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3636 / #3635: the `@Damage[...|options:...]` and `@Check[...|basic|options:...]` enrichers. Real pack texts (Guthallath: no tail;
// Avatar of Yig: `options:area-damage` / `options:area-effect`) next to plain shapes, and the malformed shapes that must fail closed.
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const erosionHtml = (rel) => {
  const pack = JSON.parse(readFileSync(`${data.packsDir}/${rel}.json`, "utf8"));
  return pack.items.find((i) => i.name === "Erosion Aura").system.description.value;
};
const GUTHALLATH = erosionHtml("pathfinder-monster-core/guthallath");
const YIG = erosionHtml("vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig");

describe("parseDamageLink", () => {
  it("Guthallath's real text (no tail) yields no options", () => {
    expect(parseDamageLink(GUTHALLATH)).toEqual({ formula: "6d6", damageType: "bludgeoning", rollOptions: [] });
  });
  it("Avatar of Yig's real text yields area-damage", () => {
    expect(parseDamageLink(YIG)).toEqual({ formula: "6d10", damageType: "bludgeoning", rollOptions: ["area-damage"] });
  });
  it("keeps several options in text order, once each", () => {
    expect(parseDamageLink("@Damage[2d6[fire]|options:area-damage,sinful-bite]").rollOptions).toEqual(["area-damage", "sinful-bite"]);
    expect(parseDamageLink("@Damage[2d6[fire]|options:area-damage, area-damage ,x]").rollOptions).toEqual(["area-damage", "x"]);
  });
  it("accepts a flat modifier and a parenthesised formula (parentheses dropped)", () => {
    expect(parseDamageLink("@Damage[2d6+3[fire]]")).toMatchObject({ formula: "2d6+3" });
    expect(parseDamageLink("@Damage[(3d8+6)[piercing]|options:area-damage]")).toEqual({ formula: "3d8+6", damageType: "piercing", rollOptions: ["area-damage"] });
  });
  it("fails closed on anything outside the grammar", () => {
    for (const bad of [
      "@Damage[6d6[fire]|options:]",
      "@Damage[6d6[fire]|options:a|options:b]",
      "@Damage[6d6[fire]|options:a|extra]",
      "@Damage[6d6[fire]|options:a,,b]",
      "@Damage[6d6[fire]|options:A B]",
      "@Damage[6d6[fire]|options:area-damage",
      "@Damage[6d6[fire]",
      "@Damage[2d6+1d4[fire]]",
      "@Damage[6d6[fire],1d6[cold]]",
      "@Damage[6d6[Fire]]",
      "@Damage[6d6]",
      "no enricher at all",
      "",
      null,
    ]) expect(parseDamageLink(bad), String(bad)).toBeNull();
  });
  it("reads the FIRST @Damage only: a malformed first enricher is not rescued by a later valid one", () => {
    expect(parseDamageLink("@Damage[6d6[fire]|options:] and @Damage[1d6[cold]]")).toBeNull();
    expect(parseDamageLink("@Damage[1d6[cold]] and @Damage[6d6[fire]|options:]")).toMatchObject({ formula: "1d6" });
  });
});

describe("parseBasicCheckLink", () => {
  it("Avatar of Yig's real @Check (options:area-effect) is read, the option parsed not dropped", () => {
    expect(parseBasicCheckLink(YIG)).toEqual({ save: "fortitude", dc: 43, options: ["area-effect"] });
  });
  it("Guthallath's real @Check has no options", () => {
    expect(parseBasicCheckLink(GUTHALLATH)).toEqual({ save: "fortitude", dc: 39, options: [] });
  });
  it("is null for a non-basic check, an unknown save, an empty tail and a second tail", () => {
    for (const bad of ["@Check[reflex|dc:20]", "@Check[perception|dc:20|basic]", "@Check[will|dc:20|basic|options:]", "@Check[will|dc:20|basic|options:a|options:b]", "@Check[will|dc:20|basic|traits:fire]", "@Check[will|basic|dc:20]"]) {
      expect(parseBasicCheckLink(bad), bad).toBeNull();
    }
  });
});

describe("exported patterns", () => {
  it("are global regexes that match the two real enrichers", () => {
    expect(DAMAGE_LINK_PATTERN.global).toBe(true);
    expect(BASIC_CHECK_LINK_PATTERN.global).toBe(true);
    expect([...YIG.matchAll(new RegExp(DAMAGE_LINK_PATTERN))]).toHaveLength(1);
    expect([...YIG.matchAll(new RegExp(BASIC_CHECK_LINK_PATTERN))]).toHaveLength(1);
  });
});
