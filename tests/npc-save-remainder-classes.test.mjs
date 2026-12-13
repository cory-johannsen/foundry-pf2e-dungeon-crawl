import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// #1613: the umbrella's classification of the NPC save abilities the audit leaves unoffered. Every one is in exactly
// one class, so a batch can never silently lose or double-count an ability. Generated from the spec's appendix with
// the batch 1 re-screen applied (see the fixture's `source` and `reclassified`).
const read = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8"));
const FIXTURE = read("npc-save-remainder-classes.json");
const AUDIT = read("npc-save-ability-audit.json");
const CLASSES = FIXTURE.classes;
const ALL = Object.values(CLASSES).flat();
// An ability a batch has shipped (an override moved it to offered) leaves the audit's remainder, but stays in its class
// here, so the classification keeps covering all 194 whichever batches have landed.
const SHIPPED = Object.values(FIXTURE.shipped ?? {}).flat();
const AUDIT_NAMES = [...AUDIT.remainder.ranked.map((r) => r.ability), ...SHIPPED];
// Trample is the audit's own known-different ability; Thrash and Project Terror are named by the spec but the audit
// carries them under other shapes (Project Terror) or not at all (Thrash).
const EXCLUDED = new Set(["Trample"]);
const DOCUMENTED_EXTRA = new Set(["Thrash", "Project Terror"]);

describe("npc save remainder classification (#1613)", () => {
  it("the classes are the umbrella's letters plus the new class K", () => {
    expect(Object.keys(CLASSES).sort()).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "U"]);
  });
  it("no ability is listed twice", () => {
    expect(ALL.filter((n, i) => ALL.indexOf(n) !== i)).toEqual([]);
  });
  it("classifies 194 abilities (the audit's 195 remainder minus Trample)", () => {
    expect(ALL).toHaveLength(194);
    expect(AUDIT_NAMES.filter((n) => !EXCLUDED.has(n))).toHaveLength(194);
  });
  it("every audit remainder ability except Trample is classified", () => {
    expect(AUDIT_NAMES.filter((n) => !EXCLUDED.has(n) && !ALL.includes(n))).toEqual([]);
  });
  it("no class lists a name the audit does not have, beyond the two documented exceptions", () => {
    expect(ALL.filter((n) => !AUDIT_NAMES.includes(n) && !DOCUMENTED_EXTRA.has(n))).toEqual([]);
  });
  it("class A is the twelve abilities that survived the full-text re-screen", () => {
    expect([...CLASSES.A].sort()).toEqual([
      "Blinding Mane", "Derghodaemon's Stare", "Funereal Dirge", "Light Pulse", "Menacing Growl", "Mesmerizing Melody",
      "Otherworldly Laugh", "Sleep Gas", "Spray Blinding Musk", "Spray Musk", "Stunning Screech", "Torturous Buzz",
    ]);
  });
  it("a shipped ability is no longer in the audit's remainder, and is in a class", () => {
    const remainder = AUDIT.remainder.ranked.map((r) => r.ability);
    for (const name of SHIPPED) {
      expect(remainder, name).not.toContain(name);
      expect(ALL, name).toContain(name);
    }
  });
  it("every reclassification names a real class, moved the ability there and gives a reason", () => {
    for (const [name, r] of Object.entries(FIXTURE.reclassified)) {
      expect(CLASSES[r.to], name).toBeDefined();
      expect(CLASSES[r.to], name).toContain(name);
      expect(CLASSES[r.from], name).not.toContain(name);
      expect(r.reason.length, name).toBeGreaterThan(10);
    }
  });
  it("tickets that own an ability are recorded without altering its name", () => {
    expect(FIXTURE.ownedBy).toMatchObject({ "Briar's Hold": "#1980", "Drain Blood": "#2369" });
    for (const n of Object.keys(FIXTURE.ownedBy)) expect(CLASSES.J).toContain(n);
  });
});
