import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { runAudit, spendsMythicPoints, inPopulation, classifyEntry } from "../tools/audit-archetype-feats.mjs";

// #998: the committed audit fixture is every action/free-action archetype or
// mythic feat/action with no selfEffect in pf2e 8.5.0 (feats-srd, actionspf2e).
const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/archetype-mythic-feat-audit.json", import.meta.url), "utf8"));
const outcomeOf = (slug) => AUDIT.entries.find((r) => r.slug === slug)?.outcome;

describe("audit-archetype-feats (#998)", () => {
  it("re-derives every fixture row's classification from its own text, in deterministic rank order", () => {
    const rows = runAudit(AUDIT.entries);
    expect(rows.map((r) => [r.slug, r.outcome, r.reason])).toEqual(AUDIT.entries.map((r) => [r.slug, r.outcome, r.reason]));
    expect(runAudit([...AUDIT.entries].reverse()).map((r) => r.slug)).toEqual(rows.map((r) => r.slug));
  });

  it("classifies Scout's Charge, Lassoing Lash, Boaster's Challenge, Command Attention as never parses", () => {
    for (const slug of ["scouts-charge", "lassoing-lash", "boasters-challenge", "command-attention"]) {
      expect(outcomeOf(slug)).toBeDefined();
      expect(outcomeOf(slug)).not.toBe("parses");
    }
  });

  it("excludes Fated Duel and Imprison Foe as Mythic-Point-spending", () => {
    for (const slug of ["fated-duel", "imprison-foe"]) expect(outcomeOf(slug)).toBe("mythicPointExcluded");
  });

  it("matches both the bare and numbered Mythic Point phrasing, from the text not the trait", () => {
    expect(spendsMythicPoints("<p>Spend a Mythic Point, and choose one opponent...</p>")).toBe(true);
    expect(spendsMythicPoints("Spend 1 Mythic Point to force a creature...")).toBe(true);
    expect(spendsMythicPoints("You call out a foe, causing them to become flustered...")).toBe(false);
  });

  it("only audits action/free-action archetype or mythic items with no selfEffect", () => {
    const base = { type: "feat", actionType: "action", actions: 1, traits: ["archetype"], selfEffect: null };
    expect(inPopulation(base)).toBe(true);
    expect(inPopulation({ ...base, traits: ["fighter"] })).toBe(false);
    expect(inPopulation({ ...base, actionType: "passive" })).toBe(false);
    expect(inPopulation({ ...base, selfEffect: { uuid: "x" } })).toBe(false);
  });

  it("classifies a shape-complete archetype feat as parses (shapes are measured with the class gate bypassed)", () => {
    const entry = {
      ...{ type: "feat", slug: "x", name: "X", actionType: "action", actions: 1, traits: ["archetype"], frequency: null },
      description: "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>",
    };
    expect(classifyEntry(entry).outcome).toBe("parses");
  });

  it("fixture counts match its entries and the population is the real, large long tail", () => {
    const counts = {};
    for (const e of AUDIT.entries) counts[e.outcome] = (counts[e.outcome] ?? 0) + 1;
    expect(counts).toEqual(AUDIT.counts);
    expect(AUDIT.entries.length).toBeGreaterThan(68);
  });
});
