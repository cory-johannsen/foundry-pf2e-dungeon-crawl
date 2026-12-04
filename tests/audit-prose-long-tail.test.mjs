import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyLongTail, rankLongTail, longTailRows, buildFixture, buildReport, SOURCE, CLASSES } from "../tools/audit-prose-long-tail.mjs";

// #1078: the ranked long-tail audit (classifier, ranking, deterministic output).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const row = (ability, text, extra = {}) => ({ ability, text, creatureCount: 1, creatures: [], descriptionHash: "00000000000000", ...extra });

describe("classifyLongTail", () => {
  it("a fire-extinguish text is fire/light and served", () => {
    const r = classifyLongTail(row("Drench", "The mephit puts out all fires in a @Template[emanation|distance:5]. It extinguishes all non-magical fires."));
    expect(r).toMatchObject({ cls: "fire/light", served: true });
  });
  it("controlling a fire spell is fire/light but not served", () => {
    const r = classifyLongTail(row("Manipulate Flames", "The red dragon attempts to take control of a magical fire or a fire spell within 100 feet."));
    expect(r).toMatchObject({ cls: "fire/light", served: false });
  });
  it("a halo/aura text is aura-source and served", () => {
    const r = classifyLongTail(row("Direct Halo", "The dragon tosses their halo to a square within 90 feet. While the halo is deployed in this way, the dragon loses their inspiring presence aura, and the aura instead emanates from the halo with the same emanation radius."));
    expect(r).toMatchObject({ cls: "aura-source", served: true });
  });
  it("a telepathy text is sense/communication (#1194), never served", () => {
    expect(classifyLongTail(row("Whisper", "The creature speaks telepathically to a creature within 60 feet."))).toMatchObject({ cls: "sense/communication", served: false });
  });
  it("a stowing text is item-handling", () => {
    expect(classifyLongTail(row("Stash", "The thief stows an item in a hidden pocket."))).toMatchObject({ cls: "item-handling", served: false });
  });
  it("a contract text is unmodeled", () => {
    expect(classifyLongTail(row("Contract", "The devil binds a willing creature to a contract.", { category: "other" }))).toMatchObject({ cls: "unmodeled", served: false });
  });
  it("a bare 'fires an arrow' is not a fire source", () => {
    expect(classifyLongTail(row("Volley", "The archer fires one arrow at each creature in the cone.")).cls).not.toBe("fire/light");
  });
  it("a transformation row is left to #1077", () => {
    expect(classifyLongTail(row("Turn to Mist", "The creature turns to mist.", { category: "transformation" })).cls).toBe("unmodeled");
  });
});

describe("rankLongTail", () => {
  const environments = {
    a__wide: ["any"],
    a__narrow: ["forest"],
    a__other: ["forest", "swamp"],
    b__x: ["forest"],
    b__y: ["swamp"],
    b__z: ["plains"],
  };
  it("scores creatures x summed encounter frequency, with 'any' counting as every environment and unknown creatures as 1", () => {
    // 3 distinct non-any environments (forest, swamp, plains) -> "any" = 3
    const rows = [
      row("Wide", "x", { creatureCount: 1, creatures: ["Wide"] }),
      row("Narrow", "x", { creatureCount: 2, creatures: ["Narrow", "Other"] }),
      row("Unknown", "x", { creatureCount: 1, creatures: ["Nobody"] }),
    ];
    const ranked = rankLongTail(rows, { environments });
    expect(Object.fromEntries(ranked.map((g) => [g.ability, g.score]))).toEqual({ Wide: 1 * 3, Narrow: 2 * (1 + 2), Unknown: 1 });
    expect(ranked.map((g) => g.ability)).toEqual(["Narrow", "Wide", "Unknown"]);
  });
  it("counts creatures beyond the listed names as 1 each", () => {
    const ranked = rankLongTail([row("Many", "x", { creatureCount: 6, creatures: ["Wide"] })], { environments });
    expect(ranked[0].score).toBe(6 * (3 + 5));
  });
  it("breaks ties by ability name, then hash", () => {
    const ranked = rankLongTail([row("Beta", "x", { descriptionHash: "2" }), row("Alpha", "x", { descriptionHash: "9" }), row("Alpha", "x", { descriptionHash: "1" })], { environments });
    expect(ranked.map((g) => `${g.ability}${g.hash}`)).toEqual(["Alpha1", "Alpha9", "Beta2"]);
  });
});

describe("shipped fixture", () => {
  const inventory = load("tests/fixtures/npc-prose-audit.json");
  const environments = load("data/creature-environments.json").creatures;
  const built = () => buildFixture(rankLongTail(longTailRows(inventory), { environments }), SOURCE);

  it("is deterministic and equal to the committed fixture (regenerate with node tools/audit-prose-long-tail.mjs)", () => {
    expect(JSON.stringify(built())).toBe(JSON.stringify(built()));
    expect(built()).toEqual(load("tests/fixtures/npc-prose-long-tail-audit.json"));
  });
  it("covers every inexpressible row once, with a known class and a reason", () => {
    const fixture = load("tests/fixtures/npc-prose-long-tail-audit.json");
    expect(fixture.groups).toHaveLength(inventory.entries.filter((e) => e.expressible === "no").length);
    for (const g of fixture.groups) {
      expect(CLASSES).toContain(g.cls);
      expect(typeof g.reason).toBe("string");
    }
    expect(JSON.stringify(fixture)).not.toMatch(/20\d\d-\d\d-\d\dT/); // no timestamps
  });
  it("renders a report with every class", () => {
    const report = buildReport(built().groups);
    for (const cls of CLASSES) expect(report).toContain(`## ${cls}:`);
  });
});
