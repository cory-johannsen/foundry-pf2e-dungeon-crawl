import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyLongTail, rankLongTail, longTailRows, buildFixture, buildReport, SOURCE, CLASSES, SENSE_SCREEN, SENSE_LIKE_RE } from "../tools/audit-prose-long-tail.mjs";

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
  it("a fire-table group is fire/light and served by hash (#1591): Brilliance of Flame, not the dragon's Manipulate Flames", () => {
    expect(classifyLongTail(row("Brilliance of Flame", "The font flies 30 feet.", { descriptionHash: "1bcd4d84edc4ac" }))).toMatchObject({ cls: "fire/light", served: true });
    // #1978: the red dragon's Manipulate Flames is served by the prose table's counteractFire entry, matched by name and hash.
    expect(classifyLongTail(row("Manipulate Flames", "The dragon takes control of a magical fire or a fire spell within 100 feet.", { descriptionHash: "1ab8752a6e971f" }))).toMatchObject({ cls: "fire/light", served: true, reason: expect.stringContaining("counteract") });
    // the Ravener's Manipulate Flames (a different hash) is served by the fire-ability table, never by the dragon's entry.
    expect(classifyLongTail(row("Manipulate Flames", "The dragon takes control of a magical fire or a fire spell within 100 feet.", { descriptionHash: "10f62a0360895e" }))).toMatchObject({ cls: "fire/light", served: true, reason: expect.stringContaining("fire-ability table") });
  });
  it("a halo/aura text is aura-source and served", () => {
    const r = classifyLongTail(row("Direct Halo", "The dragon tosses their halo to a square within 90 feet. While the halo is deployed in this way, the dragon loses their inspiring presence aura, and the aura instead emanates from the halo with the same emanation radius."));
    expect(r).toMatchObject({ cls: "aura-source", served: true });
  });
  it("a mapped row returns unmodeled with its ticket", () => {
    expect(classifyLongTail(row("Bark Orders", "The creature speaks a command.", { descriptionHash: "171eadf1ecc6e6" }))).toMatchObject({ cls: "unmodeled", served: false, ticket: 1758, reason: "owned by #1758" });
  });
  it("a mapped unmodeled row carries its unmodeledReason and no ticket", () => {
    const r = classifyLongTail(row("Burrowing Concealment", "The creature sees nothing.", { descriptionHash: "02fbcfb6bf627d" }));
    expect(r).toMatchObject({ cls: "unmodeled", served: false });
    expect(r.unmodeledReason).toBe(SENSE_SCREEN["Burrowing Concealment:02fbcfb6bf627d"].unmodeledReason);
    expect(r.unmodeledReason.length).toBeGreaterThan(0);
    expect(r.reason).toBe(r.unmodeledReason);
    expect(r).not.toHaveProperty("ticket");
  });
  it("an unmapped telepathy text is no longer classified sense/communication", () => {
    const r = classifyLongTail(row("Whisper", "The creature speaks telepathically to a creature within 60 feet."));
    expect(r.cls).toBe("unmodeled");
    expect(r).not.toHaveProperty("ticket");
    expect(CLASSES).not.toContain("sense/communication");
  });
  it("Focus Gaze rows map by hash", () => {
    // #1773 served seven of the eight Focus Gaze texts and #1795 the eighth (Anguished Flame), so no Focus Gaze hash carries a ticket now.
    const flame = classifyLongTail(row("Focus Gaze", "The creature sees.", { descriptionHash: "1ff2e39d3a7ca3" }));
    expect(flame.cls).toBe("unmodeled");
    expect(flame).not.toHaveProperty("ticket");
    const served = classifyLongTail(row("Focus Gaze", "The creature sees.", { descriptionHash: "02bdd52dab3770" }));
    expect(served).not.toHaveProperty("ticket");
    const unknown = classifyLongTail(row("Focus Gaze", "The creature sees.", { descriptionHash: "ffffffffffffff" }));
    expect(unknown.cls).toBe("unmodeled");
    expect(unknown).not.toHaveProperty("ticket");
  });
  it("SENSE_SCREEN has 11 entries with the spec's per-ticket counts (#1784 served the two Consume Death rows, #1795 Anguished Flame's Focus Gaze)", () => {
    const entries = Object.values(SENSE_SCREEN);
    expect(entries).toHaveLength(11);
    const byTicket = {};
    for (const e of entries) if ("ticket" in e) byTicket[e.ticket] = (byTicket[e.ticket] ?? 0) + 1;
    expect(byTicket).toEqual({ 1758: 1, 1761: 1 });
    const reasons = entries.filter((e) => "unmodeledReason" in e);
    expect(reasons).toHaveLength(9);
    for (const e of reasons) {
      expect(e).not.toHaveProperty("ticket");
      expect(e.unmodeledReason.length).toBeGreaterThan(0);
      expect(e.unmodeledReason).not.toMatch(/1194/);
    }
  });
  it("SENSE_LIKE_RE still detects sense-like words", () => {
    expect(SENSE_LIKE_RE.test("speaks telepathically")).toBe(true);
    expect(SENSE_LIKE_RE.test("strikes with a sword")).toBe(false);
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
  it("no group cites #1194", () => {
    expect(JSON.stringify(load("tests/fixtures/npc-prose-long-tail-audit.json"))).not.toContain("1194");
  });
  it("every previously sense-class row has a ticket or unmodeledReason", () => {
    const fixture = load("tests/fixtures/npc-prose-long-tail-audit.json");
    for (const key of Object.keys(SENSE_SCREEN)) {
      const hits = fixture.groups.filter((g) => `${g.ability}:${g.hash}` === key);
      expect(hits, key).toHaveLength(1);
      expect(("ticket" in hits[0]) !== ("unmodeledReason" in hits[0]), key).toBe(true);
    }
  });
  it("ratchet: no inventory row matching SENSE_LIKE_RE is unmapped", () => {
    const unmapped = [];
    for (const r of longTailRows(inventory)) {
      if (r.category === "transformation") continue;
      const g = classifyLongTail(r);
      if (g.cls === "aura-source" || g.cls === "fire/light") continue;
      if (SENSE_LIKE_RE.test(String(r.text ?? "")) && !(`${r.ability}:${r.descriptionHash}` in SENSE_SCREEN)) unmapped.push(`${r.ability}:${r.descriptionHash}`);
    }
    // item-handling rows that also match the detector are the known loose-word overlap; the screen's rows were all sense-class before.
    expect(unmapped).toEqual([]);
  });
  it("byClass has no sense/communication key and unmodeled count is 166 (#1784 served two, #1591 one, #2081 regenerated, #1795 one, #2011 Fly Free)", () => {
    const { byClass } = load("tests/fixtures/npc-prose-long-tail-audit.json").counts;
    expect(byClass).not.toHaveProperty("sense/communication");
    expect(byClass.unmodeled).toBe(166);
  });
  it("renders a report with every class", () => {
    const report = buildReport(built().groups);
    for (const cls of CLASSES) expect(report).toContain(`## ${cls}:`);
  });
});
