import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { findSpellOutcomeAbilities, auditSpellOutcomes, serializeAudit } from "../tools/audit-spell-outcomes.mjs";

// #1105 Task 6: audit of NPC abilities that "take the effects of" / are "as if
// affected by" a spell OUTSIDE random tables (Draxie Dust's own table path is
// the #1105 feature itself).
const uuid = (name) => `@UUID[Compendium.pf2e.spells-srd.Item.${name}]`;
const actor = (name, items) => ({ name, items: items.map(([n, html]) => ({ name: n, system: { description: { value: html } } })) });

const ACTORS = [
  actor("Zed", [["Beams", `<p>Everything in the line takes the effect of a hit from a 10th-rank ${uuid("Disintegrate")} spell (@Check[x]).</p>`]]),
  actor("Alpha", [
    ["Blood Possession", `<p>controlling them as if affected by the spell ${uuid("Possession")}. The target attempts</p>`],
    ["Dust", `<p>Roll.</p><ol><li>The target takes the effects of the ${uuid("Charm")} spell.</li><li>Nothing.</li></ol>`],
    ["Laughing Fit", `<p>It then takes the effects of a failure.</p>`],
    ["Plain", `<p>The target takes the effects of the Slow spell.</p>`],
  ]),
];

describe("findSpellOutcomeAbilities", () => {
  it("finds both phrasings outside random tables, including a plain-text spell name", () => {
    const { rows } = findSpellOutcomeAbilities(ACTORS);
    expect(rows.map((r) => `${r.creature}/${r.ability}/${r.spell}`)).toEqual([
      "Alpha/Blood Possession/possession",
      "Alpha/Plain/slow",
      "Zed/Beams/disintegrate",
    ]);
  });

  it("does not double-count the same text inside a random table, and reports how many it skipped", () => {
    const { rows, inRandomTable } = findSpellOutcomeAbilities(ACTORS);
    expect(rows.some((r) => r.ability === "Dust")).toBe(false);
    expect(inRandomTable).toBe(1);
  });

  it("ignores 'takes the effects of a failure' (no spell)", () => {
    expect(findSpellOutcomeAbilities([actor("A", [["L", "<p>It then takes the effects of a failure.</p>"]])]).rows).toEqual([]);
  });

  it("is order-independent and deduplicates identical rows", () => {
    const a = findSpellOutcomeAbilities(ACTORS).rows;
    const b = findSpellOutcomeAbilities([...ACTORS, ACTORS[0]].reverse()).rows;
    expect(b).toEqual(a);
  });
});

describe("auditSpellOutcomes", () => {
  const getSpell = (slug) => (slug === "possession" ? { slug } : null);
  it("classifies each row through the resolver and names the blocker", async () => {
    const resolve = async ({ slug }) => (slug === "possession" ? { via: "reviewed" } : { via: "none", reason: `spell ${slug} not found in the compendium` });
    const audit = await auditSpellOutcomes(ACTORS, { resolve });
    expect(audit.rows.find((r) => r.spell === "possession")).toMatchObject({ via: "reviewed", blocker: null });
    expect(audit.rows.find((r) => r.spell === "slow")).toMatchObject({ via: "none", blocker: expect.stringMatching(/not found/) });
    expect(audit.counts).toEqual({ found: 3, resolved: 1, unresolved: 2, inRandomTable: 1 });
    expect(getSpell("possession")).toBeTruthy();
  });

  it("serializes deterministically (no timestamps)", async () => {
    const resolve = async () => ({ via: "none", reason: "x" });
    const one = serializeAudit(await auditSpellOutcomes(ACTORS, { resolve }), "test");
    const two = serializeAudit(await auditSpellOutcomes([...ACTORS].reverse(), { resolve }), "test");
    expect(one).toBe(two);
    expect(JSON.parse(one)).toHaveProperty("source", "test");
  });
});

describe("the committed audit fixture", () => {
  // Ratchet: abilities this audit resolves never drop. Raise it when more resolve.
  const MIN_RESOLVED = 0;
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/npc-spell-outcome-audit.json", import.meta.url), "utf8"));

  it("is well formed and its counts match its rows", () => {
    expect(fixture.rows.length).toBe(fixture.counts.found);
    for (const r of fixture.rows) {
      expect(Object.keys(r).sort()).toEqual(["ability", "blocker", "creature", "spell", "via"]);
      expect(["spell", "reviewed", "none"]).toContain(r.via);
      expect(r.via === "none" ? typeof r.blocker : r.blocker).toBe(r.via === "none" ? "string" : null);
    }
    expect(fixture.counts.resolved + fixture.counts.unresolved).toBe(fixture.counts.found);
  });

  it("never resolves fewer abilities than the ratchet", () => {
    expect(fixture.counts.resolved).toBeGreaterThanOrEqual(MIN_RESOLVED);
  });

  it("covers the abilities this ticket found (Annihilation Beams, Blood Possession)", () => {
    const names = fixture.rows.map((r) => r.ability);
    expect(names).toContain("Annihilation Beams");
    expect(names).toContain("Blood Possession");
  });
});
