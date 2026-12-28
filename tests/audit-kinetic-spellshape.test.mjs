// #1120: the audit's state-aware classification of the #999 impulse-state and
// spellshape rows ("parses-with-state" / "parses-with-modification"), the
// `modification` column, and the closed spellshape modification grammar.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { classifyEntry, runAudit, hasImpulseState } from "../tools/audit-archetype-feats.mjs";
import { classifySpellshape, MODIFICATION_KINDS, validateModification } from "../scripts/spellshape-state.mjs";

const load = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const CASTER = load("caster-feat-audit.json");
const KINETICIST = load("kineticist-feat-audit.json");
const row = (f, slug) => f.entries.find((r) => r.slug === slug);

const base = { type: "feat", slug: "x", name: "X", actionType: "action", actions: 1, traits: ["wizard", "concentrate", "spellshape"], frequency: null, selfEffect: null };

describe("classifySpellshape", () => {
  it("Reach Spell reduces to extendRange (+30 ft, touch to 30 ft)", () => {
    const r = classifySpellshape(row(CASTER, "reach-spell"));
    expect(r.outcome).toBe("parses-with-modification");
    expect(r.modification).toEqual({ kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } });
    expect(validateModification(r.modification)).toBe(true);
  });
  it("Dizzying Spell reduces to an addRider on a single-target Will-save spell", () => {
    const r = classifySpellshape(row(CASTER, "dizzying-spell"));
    expect(r.outcome).toBe("parses-with-modification");
    expect(r.modification).toEqual({
      kind: "addRider",
      appliesTo: { save: "will", singleTarget: true },
      onFailure: { slug: "stupefied", value: 2, durationRounds: 1 },
      onCriticalFailure: { slug: "stupefied", value: 3, durationRounds: 1 },
    });
    expect(validateModification(r.modification)).toBe(true);
  });
  it.each(["widen-spell", "nonlethal-spell", "cryptic-spell", "quickened-casting", "bond-conservation", "sow-spell"])("%s does not reduce to a closed modification and stays spellshape with a reason", (slug) => {
    const r = classifySpellshape(row(CASTER, slug));
    expect(r.outcome).toBe("spellshape");
    expect(r.reason).toMatch(/\S/);
  });
  it("a spellshape that takes 2 actions or a Frequency/Trigger/Requirements block does not reduce", () => {
    const text = row(CASTER, "reach-spell").description;
    expect(classifySpellshape({ ...base, actions: 2, description: text }).outcome).toBe("spellshape");
    expect(classifySpellshape({ ...base, description: "<p><strong>Frequency</strong> once per day</p><hr />" + text }).outcome).toBe("spellshape");
    expect(classifySpellshape({ ...base, description: "<p><strong>Requirements</strong> You're in natural terrain.</p><hr />" + text }).outcome).toBe("spellshape");
  });
  it("trailing unconsumed text keeps the feat out (all-or-nothing)", () => {
    const text = row(CASTER, "reach-spell").description.replace("</p>", " You also gain a +1 bonus.</p>");
    expect(classifySpellshape({ ...base, description: text }).outcome).toBe("spellshape");
  });
});

describe("validateModification (closed kinds)", () => {
  it("freezes the seven reviewed kinds (#4038: selfResistance)", () => {
    expect(MODIFICATION_KINDS).toEqual(["addDamageType", "changeDamageType", "extraTargets", "extendRange", "addRider", "extraDice", "selfResistance"]);
    expect(Object.isFrozen(MODIFICATION_KINDS)).toBe(true);
  });
  it("rejects an unknown kind and malformed parameters", () => {
    expect(validateModification({ kind: "nonlethal" })).toBe(false);
    expect(validateModification({ kind: "extendRange", feet: 0 })).toBe(false);
    expect(validateModification({ kind: "extraDice", dice: "1d6" })).toBe(false); // needs a damage type
    expect(validateModification({ kind: "extraDice", dice: "1d6", damageType: "fire" })).toBe(true);
    expect(validateModification({ kind: "addDamageType", dice: "1d6", damageType: "fire" })).toBe(true);
    expect(validateModification({ kind: "changeDamageType", from: ["fire"], to: "cold" })).toBe(true);
    expect(validateModification({ kind: "extraTargets", count: 1, mode: "singleRollHalf" })).toBe(true);
    expect(validateModification({ kind: "addRider", onFailure: { slug: "not-a-condition" } })).toBe(false);
    expect(validateModification(null)).toBe(false);
  });
});

describe("classifyEntry, state-aware groups (#1120)", () => {
  it("a caster spellshape row that reduces becomes parses-with-modification, with a modification column", () => {
    const r = classifyEntry(row(CASTER, "reach-spell"), "caster");
    expect(r.outcome).toBe("parses-with-modification");
    expect(r.modification.kind).toBe("extendRange");
  });
  it("a spellshape row that does not reduce is still excluded as spellshape", () => {
    expect(classifyEntry(row(CASTER, "widen-spell"), "caster").outcome).toBe("spellshape");
  });
  it("a kineticist row with state text outside the closed set stays impulse-state", () => {
    expect(classifyEntry({ ...base, traits: ["kineticist", "impulse", "fire"], description: "<p>Choose a creature in your kinetic aura.</p>" }, "kineticist").outcome).toBe("impulse-state");
  });
  it("a kineticist row whose only state is the closed aura requirement and whose text parses becomes parses-with-state with `requires`", () => {
    const description = "<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr /><p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>";
    const r = classifyEntry({ ...base, traits: ["kineticist", "impulse", "fire"], description }, "kineticist");
    expect(r.outcome).toBe("parses-with-state");
    expect(r.requires).toEqual([{ type: "auraActive" }, { type: "elementIs", element: "fire" }]);
  });
  it("non-state groups are unchanged", () => {
    expect(classifyEntry({ ...base, traits: ["fighter"], description: "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>" }, "ancestry-skill").outcome).not.toBe("spellshape");
  });
});

describe("regenerated fixtures", () => {
  it("every spellshape-trait row is spellshape or parses-with-modification; every state-text kineticist row is impulse-state or parses-with-state", () => {
    for (const r of CASTER.entries.filter((e) => e.traits.includes("spellshape"))) expect(["spellshape", "parses-with-modification"]).toContain(r.outcome);
    for (const r of KINETICIST.entries.filter((e) => hasImpulseState(e.description))) expect(["impulse-state", "parses-with-state", "override"]).toContain(r.outcome); // #2166: override = a reviewed turn-start table entry
  });
  it("the caster fixture has exactly the six reviewed parses-with-modification rows, each with a valid modification", () => {
    const rows = CASTER.entries.filter((e) => e.outcome === "parses-with-modification");
    expect(rows.map((r) => r.slug).sort()).toEqual(["chaotic-spell", "dizzying-spell", "energy-ablation", "reach-spell", "split-hex", "split-shot"]);
    for (const r of rows) expect(validateModification(r.modification)).toBe(true);
    expect(CASTER.counts["parses-with-modification"]).toBe(6);
  });
  it("rows re-derive deterministically and rank state rows above plain excluded ones", () => {
    const rows = runAudit(CASTER.entries, "caster");
    expect(rows.map((r) => r.slug)).toEqual(CASTER.entries.map((r) => r.slug));
    const rank = rows.map((r) => r.outcome);
    expect(rank.indexOf("parses-with-modification")).toBeLessThan(rank.indexOf("spellshape"));
  });
});

// #1857: each kineticist impulse-state row carries its own reason; Elemental Transformation is modelled.
import { IMPULSE_STATE_REASONS } from "../scripts/kinetic-state.mjs";

describe("kineticist impulse-state reasons (#1857)", () => {
  const GENERIC = [
    "effect text refers to the kinetic aura/gate/junction beyond the closed predicates (#1120)",
    "requirement refers to the kinetic aura/gate/junction outside the closed phrases (#1120)",
    "text does not parse through the shapes",
  ];
  const rows = KINETICIST.entries.filter((e) => e.outcome === "impulse-state");

  it("the 12 audited slugs are exactly the reasons table's keys (#2166 moved Imperious Aura and Effortless Impulse out)", () => {
    const slugs = [...rows.map((r) => r.slug), "elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration", "two-element-infusion"].sort(); // the modelled entries keep a drift reason
    expect(slugs).toEqual(Object.keys(IMPULSE_STATE_REASONS).sort());
    expect(slugs).toHaveLength(12);
  });
  it("every remaining impulse-state row has a non-empty, row-specific reason that is not a generic string", () => {
    expect(rows).toHaveLength(7); // #2167: Clear as Air, #2168: Walk Through the Conflagration, #2170: Fresh Produce, #2169: Two-Element Infusion moved out
    for (const r of rows) {
      expect(r.reason, r.slug).toBe(IMPULSE_STATE_REASONS[r.slug]);
      expect(r.reason.length, r.slug).toBeGreaterThan(20);
      expect(GENERIC, r.slug).not.toContain(r.reason);
    }
    expect(new Set(rows.map((r) => r.reason)).size).toBe(rows.length);
  });
  it("names the follow-up ticket where one exists (verified titles on GitHub)", () => {
    expect(IMPULSE_STATE_REASONS["two-element-infusion"]).toContain("#2169"); // #2169: modelled now, so the reason is the drift reason only
    for (const slug of ["crawling-fire", "igneogenesis", "rattle-the-earth", "drowning-mist", "eternal-torch", "omnikinesis", "extract-element"]) {
      expect(row(KINETICIST, slug).reason, slug).not.toMatch(/#\d{4}/);
    }
  });
  it("#2167: Clear as Air moved out: parses-with-state, conditionSelf, aura up and the air element", () => {
    expect(row(KINETICIST, "clear-as-air")).toMatchObject({ outcome: "parses-with-state", shape: "conditionSelf", requires: [{ type: "auraActive" }, { type: "elementIs", element: "air" }] });
    expect(IMPULSE_STATE_REASONS["clear-as-air"]).toContain("#2167");
  });
  it("#2169: Two-Element Infusion moved out: parses-with-state, infusion, aura up", () => {
    expect(row(KINETICIST, "two-element-infusion")).toMatchObject({ outcome: "parses-with-state", shape: "infusion", requires: [{ type: "auraActive" }] });
    expect(IMPULSE_STATE_REASONS["two-element-infusion"]).toContain("#2169");
  });
  it("#2169: the classifier itself (not only the stored row) reduces the reviewed text to the infusion shape", () => {
    const r = row(KINETICIST, "two-element-infusion");
    expect(classifyEntry({ ...r, outcome: undefined }, "kineticist")).toMatchObject({ outcome: "parses-with-state", shape: "infusion", requires: [{ type: "auraActive" }] });
  });
  it("#2169: a drifted Two-Element Infusion text falls back to impulse-state with the drift reason", () => {
    const r = row(KINETICIST, "two-element-infusion");
    const drifted = { ...r, outcome: undefined, description: r.description.replace("two of your", "three of your") };
    expect(classifyEntry(drifted, "kineticist")).toMatchObject({ outcome: "impulse-state", reason: IMPULSE_STATE_REASONS["two-element-infusion"] });
    expect(IMPULSE_STATE_REASONS["two-element-infusion"]).toMatch(/no longer matches the reviewed pf2e 8\.7\.2 wording/);
  });
  it("#2170: Fresh Produce moved out: parses-with-state, producePlant, aura up and the wood element", () => {
    expect(row(KINETICIST, "fresh-produce")).toMatchObject({ outcome: "parses-with-state", shape: "producePlant", requires: [{ type: "auraActive" }, { type: "elementIs", element: "wood" }] });
    expect(IMPULSE_STATE_REASONS["fresh-produce"]).toContain("#2170");
  });
  it("#2168: Walk Through the Conflagration moved out: parses-with-state, conflagration, aura up and the fire element", () => {
    expect(row(KINETICIST, "walk-through-the-conflagration")).toMatchObject({ outcome: "parses-with-state", shape: "conflagration", requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }] });
    expect(IMPULSE_STATE_REASONS["walk-through-the-conflagration"]).toContain("#2168");
  });
  it("Elemental Transformation moved out: parses-with-state, spellEffectSelf, gateDeactivated", () => {
    expect(row(KINETICIST, "elemental-transformation")).toMatchObject({ outcome: "parses-with-state", shape: "spellEffectSelf", requires: [{ type: "gateDeactivated" }] });
  });
  it("#2166: Imperious Aura and Effortless Impulse are no longer impulse-state: the reviewed turn-start table entries answer them (override)", () => {
    expect(row(KINETICIST, "imperious-aura")).toMatchObject({ outcome: "override", shape: "turnStart:imperious-aura", reason: null });
    expect(row(KINETICIST, "effortless-impulse")).toMatchObject({ outcome: "override", shape: "turnStart:effortless-impulse", reason: null });
    expect(Object.keys(IMPULSE_STATE_REASONS)).not.toContain("imperious-aura");
    expect(Object.keys(IMPULSE_STATE_REASONS)).not.toContain("effortless-impulse");
  });
  it("#2166: the classifier answers a pinned turn-start feat with the table, and a drifted text falls back to impulse-state", () => {
    const aura = row(KINETICIST, "imperious-aura");
    expect(classifyEntry(aura, "kineticist")).toMatchObject({ outcome: "override", shape: "turnStart:imperious-aura" });
    const drifted = { ...aura, outcome: undefined, description: aura.description.replace("Use a stance impulse", "Use any impulse") };
    expect(classifyEntry(drifted, "kineticist").outcome).toBe("impulse-state");
  });
  it("the fixture counts add up", () => {
    expect(KINETICIST.counts).toEqual({ unsupported: 77, noMechanicalOutcome: 5, "impulse-state": 7, "parses-with-state": 5, override: 2 });
    expect(Object.values(KINETICIST.counts).reduce((a, b) => a + b, 0)).toBe(KINETICIST.entries.length);
  });
});
