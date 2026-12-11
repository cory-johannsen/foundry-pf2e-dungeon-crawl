import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { AURA_LINKED_ABILITIES, DEATH_GAZE_FAMILY, auraLinkedAuditRows } from "../scripts/npc-aura-linked-abilities.mjs";
import { parseSaveAbility, renderNpcAbilityPlain } from "../scripts/npc-ability-parse.mjs";

// #1784: the two Consume Death entries against the real pf2e items and each creature's own
// Death-Stealing Gaze aura (fixture).
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/consume-death-items.json", import.meta.url), "utf8"));
const rowOf = (creature) => FIXTURE.find((r) => r.creature === creature);
const parse = (creature, { withSibling = true } = {}) => parseSaveAbility(structuredClone(rowOf(creature).gaze), { siblings: withSibling ? [structuredClone(rowOf(creature).sibling)] : [] });
const entryFor = (creature) => AURA_LINKED_ABILITIES.find((e) => e.name === "Consume Death" && e.creatures.includes(creature));
const conds = (block) => block.conditions.map((c) => ({ slug: c.slug, value: c.value, durationSeconds: c.durationSeconds, sourceFamily: c.sourceFamily }));

describe("Consume Death entries (#1784)", () => {
  it.each([["Vrolikai", 38], ["Ziberae", 38], ["Nabasu", 23]])("%s parses automatic with the DC %i of its own aura", (creature, dc) => {
    const d = parse(creature);
    expect(d).toMatchObject({ mode: "auto", family: "auraLinked", save: "fortitude", dc, cost: 1, shape: { rangeFeet: 30 }, immuneUntil: "untilSourceNextTurn", targetFilter: { requiresSight: true } });
    expect(d.reportReasons).toEqual([]);
    expect(d.raise).toEqual({ slug: "drained", sourceFlag: true, family: DEATH_GAZE_FAMILY, max: 4, failure: 1, criticalFailure: 2 });
  });
  it.each(["Vrolikai", "Ziberae", "Nabasu"])("%s: the degrees are Drained 1 / 2 tagged with the gaze family, +10 temporary HP, nothing on a success", (creature) => {
    const d = parse(creature);
    expect(conds(d.degrees.failure)).toEqual([{ slug: "drained", value: 1, durationSeconds: null, sourceFamily: "deathStealingGaze" }]);
    expect(conds(d.degrees.criticalFailure)).toEqual([{ slug: "drained", value: 2, durationSeconds: null, sourceFamily: "deathStealingGaze" }]);
    expect(d.degrees.failure.selfEffects).toEqual([{ kind: "tempHp", amount: 10 }]);
    expect(d.degrees.criticalFailure.selfEffects).toEqual([{ kind: "tempHp", amount: 10 }]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.success.selfEffects ?? null).toBeNull();
  });
  it("only the Nabasu's critical success has a self cost: 4d6 mental, with the disrupted case as a GM note", () => {
    expect(parse("Nabasu").degrees.criticalSuccess).toMatchObject({ none: true, selfEffects: [{ kind: "selfDamage", formula: "4d6", damageType: "mental" }] });
    expect(parse("Nabasu").degrees.criticalSuccess.gmNote).toMatch(/Disruptive Stance/);
    for (const creature of ["Vrolikai", "Ziberae"]) {
      expect(parse(creature).degrees.criticalSuccess.none).toBe(true);
      expect(parse(creature).degrees.criticalSuccess.selfEffects ?? null).toBeNull();
    }
  });
  it.each(["Vrolikai", "Ziberae", "Nabasu"])("%s is not offered without its own Death-Stealing Gaze item", (creature) => {
    expect(parse(creature, { withSibling: false })).toBeNull();
  });
  it.each(["Vrolikai", "Nabasu"])("%s: a one-word drift in the text disables the entry only", (creature) => {
    const item = structuredClone(rowOf(creature).gaze);
    item.system.description.value = item.system.description.value.replace("maximum of", "maximum XXdrift of");
    const d = parseSaveAbility(item, { siblings: [structuredClone(rowOf(creature).sibling)] });
    expect(d?.family ?? null).not.toBe("auraLinked");
  });
  it("the Vrolikai text matches the Ziberae's exactly, and neither entry matches the other creature's text", () => {
    expect(renderNpcAbilityPlain(rowOf("Vrolikai").gaze.system.description.value)).toBe(renderNpcAbilityPlain(rowOf("Ziberae").gaze.system.description.value));
    const nabasuText = renderNpcAbilityPlain(rowOf("Nabasu").gaze.system.description.value);
    const vrolikaiText = renderNpcAbilityPlain(rowOf("Vrolikai").gaze.system.description.value);
    expect(entryFor("Vrolikai").verifiedText.every((t) => nabasuText.includes(t))).toBe(false);
    expect(entryFor("Nabasu").verifiedText.every((t) => vrolikaiText.includes(t))).toBe(false);
    expect(entryFor("Vrolikai").verifiedText.every((t) => vrolikaiText.includes(t))).toBe(true);
    expect(entryFor("Nabasu").verifiedText.every((t) => nabasuText.includes(t))).toBe(true);
  });
  it("the audit rows list the two entries with their creatures and the Nabasu's note", () => {
    const rows = auraLinkedAuditRows().filter((r) => r.name === "Consume Death");
    expect(rows.map((r) => r.creatures)).toEqual([["Vrolikai", "Ziberae"], ["Nabasu"]]);
    expect(rows.every((r) => r.siblingSave)).toBe(true);
    expect(rows[1].gmNotes.join()).toMatch(/Starvation Vulnerability/);
    expect(rows[0].gmNotes).toEqual([]);
  });
});
