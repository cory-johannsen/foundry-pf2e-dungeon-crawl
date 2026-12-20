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

  it("excludes Fated Duel as Mythic-Point-spending; Imprison Foe and Scout's Charge are the shipped overrides (#1118)", () => {
    expect(outcomeOf("fated-duel")).toBe("mythicPointExcluded");
    for (const slug of ["imprison-foe", "scouts-charge"]) expect(outcomeOf(slug)).toBe("override");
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

describe("audit-archetype-feats point-spending columns (#1117)", () => {
  const base = { type: "feat", slug: "x", name: "X", actionType: "action", actions: 1, traits: ["mythic"], frequency: null, selfEffect: null };
  const RIDER = "Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.";

  it("gives every audited row a spendsMythicPoints column, and mythicCost/extraSpend only where the closed phrases consume the text", () => {
    for (const row of AUDIT.entries) {
      // #2700: a hand-reviewed override is classified before the spend columns, so its row carries none.
      if (row.outcome !== "override") expect(typeof row.spendsMythicPoints).toBe("boolean");
      if (row.mythicCost !== undefined) {
        expect(row.spendsMythicPoints).toBe(true);
        expect(row.mythicCost).toBeGreaterThanOrEqual(1);
      }
      if (row.extraSpend !== undefined) expect(row.mythicCost).toBeDefined();
    }
    expect(AUDIT.entries.filter((r) => r.spendsMythicPoints).length).toBeGreaterThan(40);
  });

  it("a closed-phrase point-spending feat is measured against the shapes with the spend sentence consumed (parses)", () => {
    const row = classifyEntry({ ...base, description: `<p>Spend a Mythic Point. ${RIDER}</p>` });
    expect(row).toMatchObject({ outcome: "parses", shape: "strikePlus", spendsMythicPoints: true, mythicCost: 1 });
    expect(row.extraSpend).toBeUndefined();
  });

  it("parses the 'one or more additional Mythic Points' phrase into extraSpend", () => {
    const row = classifyEntry({
      ...base,
      description: `<p>Spend a Mythic Point. ${RIDER} You can spend one or more additional Mythic Points, each adds one extra die of weapon damage.</p>`,
    });
    expect(row).toMatchObject({ outcome: "parses", mythicCost: 1, extraSpend: { max: 2, per: "weaponDamageDie" } });
  });

  it("a closed-phrase feat whose rest the shapes do not model is partial/unsupported, never parses", () => {
    const row = classifyEntry({ ...base, description: "<p>Spend a Mythic Point. You gain a +2 circumstance bonus to saves for 1 minute.</p>" });
    expect(row.spendsMythicPoints).toBe(true);
    expect(row.mythicCost).toBe(1);
    expect(row.outcome).not.toBe("parses");
  });

  it("point text outside the closed phrases stays excluded (unsupported) and carries no cost", () => {
    const row = classifyEntry({ ...base, description: "<p>Spend a Mythic Point, and choose one opponent. Make a Strike.</p>" });
    expect(row).toMatchObject({ outcome: "mythicPointExcluded", spendsMythicPoints: true });
    expect(row.mythicCost).toBeUndefined();
  });

  it("non-spending rows carry spendsMythicPoints false", () => {
    expect(classifyEntry({ ...base, description: `<p>${RIDER}</p>` })).toMatchObject({ outcome: "parses", spendsMythicPoints: false });
  });

  it("runAudit rows carry the new columns", () => {
    const [row] = runAudit([{ ...base, description: `<p>Spend a Mythic Point. ${RIDER}</p>` }]);
    expect(row).toMatchObject({ spendsMythicPoints: true, mythicCost: 1 });
  });
});

