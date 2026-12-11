import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { AURA_LINKED_ABILITIES, PARALYZING_GAZE_FAMILY, auraLinkedAuditRows } from "../scripts/npc-aura-linked-abilities.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

// #1785: the three Focused Gaze entries against the real pf2e items and each creature's own
// Paralyzing Gaze aura (fixture).
const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/focused-gaze-items.json", import.meta.url), "utf8"));
const rowOf = (creature) => FIXTURE.find((r) => r.creature === creature);
const parse = (creature, { withAura = true, mutate = null } = {}) => {
  const item = structuredClone(rowOf(creature).focused);
  if (mutate) item.system.description.value = mutate(item.system.description.value);
  return parseSaveAbility(item, { siblings: withAura ? [structuredClone(rowOf(creature).aura)] : [] });
};
const entryFor = (creature) => AURA_LINKED_ABILITIES.find((e) => e.name === "Focused Gaze" && e.creatures?.includes(creature));
const conds = (block) => block.conditions.map((c) => ({ slug: c.slug, value: c.value, durationSeconds: c.durationSeconds, sourceFamily: c.sourceFamily }));

describe("Focused Gaze entries (#1785)", () => {
  it.each([["Hatched Shemhazian", 31, 31], ["Shemhazian", 35, 35], ["The Inkmaster", 35, 35]])(
    "%s parses automatic: Fortitude DC %i on the affected branch, the aura's DC %i on the base branch",
    (creature, dc, baseDc) => {
      const d = parse(creature);
      expect(d).toMatchObject({ mode: "auto", family: "auraLinked", save: "fortitude", dc, cost: 1, shape: { rangeFeet: 30 }, oncePerRoundPerTarget: true });
      expect(d.reportReasons).toEqual([]);
      expect(d.baseSave).toEqual({ type: "fortitude", dc: baseDc, options: ["inflicts:slowed", "inflicts:paralyzed"] });
      expect(d.traits).toContain("incapacitation");
      expect(d.rollOptions).toContain("inflicts:paralyzed");
      expect(d.priorState).toEqual({ kind: "condition", slug: "slowed", taggedBy: PARALYZING_GAZE_FAMILY, sameSource: true });
    },
  );
  it("the Hatched Shemhazian's two saves differ from the Shemhazian's", () => {
    expect(parse("Hatched Shemhazian").dc).toBe(31);
    expect(parse("Hatched Shemhazian").baseSave.dc).toBe(31);
    expect(parse("Shemhazian").dc).toBe(35);
  });
  it.each(["Hatched Shemhazian", "Shemhazian", "The Inkmaster"])("%s: not Slowed by the gaze -> Slowed 1 / Paralyzed for 1 round, flagged; Slowed by it -> Paralyzed on a failure", (creature) => {
    const d = parse(creature);
    expect(conds(d.degrees.failure)).toEqual([{ slug: "slowed", value: 1, durationSeconds: 6, sourceFamily: "paralyzingGaze" }]);
    expect(conds(d.degrees.criticalFailure)).toEqual([{ slug: "paralyzed", value: null, durationSeconds: 6, sourceFamily: undefined }]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.criticalSuccess.none).toBe(true);
    expect(conds(d.greater.failure)).toEqual([{ slug: "paralyzed", value: null, durationSeconds: 6, sourceFamily: undefined }]);
    expect(d.greater.criticalFailure).toBeUndefined();
  });
  it("the Shemhazians exclude demons; the Inkmaster excludes the evil, not a demon without the evil trait", () => {
    expect(parse("Hatched Shemhazian").targetFilter).toEqual({ requiresSight: true, excludeTraits: ["demon"] });
    expect(parse("Shemhazian").targetFilter).toEqual({ requiresSight: true, excludeTraits: ["demon"] });
    expect(parse("The Inkmaster").targetFilter).toEqual({ requiresSight: true, excludeTraits: ["evil"] });
  });
  it.each(["Hatched Shemhazian", "Shemhazian", "The Inkmaster"])("%s stays reportOnly without its own Paralyzing Gaze item (never a guessed DC)", (creature) => {
    const d = parse(creature, { withAura: false });
    expect(d).toMatchObject({ mode: "reportOnly" });
    expect(d.family).not.toBe("auraLinked");
    expect(d).not.toHaveProperty("baseSave");
  });
  it("stays reportOnly when the aura has no DC or a different save type", () => {
    const item = structuredClone(rowOf("Shemhazian").focused);
    const aura = structuredClone(rowOf("Shemhazian").aura);
    aura.system.description.value = aura.system.description.value.replace("dc:35", "dc:abc");
    expect(parseSaveAbility(item, { siblings: [aura] })?.mode).toBe("reportOnly");
    const aura2 = structuredClone(rowOf("Shemhazian").aura);
    aura2.system.description.value = aura2.system.description.value.replace("@Check[fortitude", "@Check[will");
    expect(parseSaveAbility(structuredClone(rowOf("Shemhazian").focused), { siblings: [aura2] })?.mode).toBe("reportOnly");
  });
  it("a one-word change to a verified string disables only that entry's ability", () => {
    const changed = (creature) => parse(creature, { mutate: (h) => h.replace("focuses their gaze", "fixes their gaze") });
    for (const creature of ["Hatched Shemhazian", "Shemhazian", "The Inkmaster"]) expect(changed(creature)?.family ?? null).not.toBe("auraLinked");
    expect(parse("Shemhazian").family).toBe("auraLinked");
    expect(parse("The Inkmaster").family).toBe("auraLinked");
  });
  it("each entry is pinned to its own creature's text", () => {
    const plain = (creature) => rowOf(creature).focused.system.description.value;
    expect(entryFor("Hatched Shemhazian").verifiedText.join(" ")).toContain("dc:31");
    expect(entryFor("Shemhazian").verifiedText.join(" ")).toContain("dc:35");
    expect(entryFor("The Inkmaster").verifiedText.join(" ")).toContain("non-evil");
    expect(plain("Shemhazian")).toContain("non-demon");
  });
  it("the audit rows list the three entries with their creatures", () => {
    const rows = auraLinkedAuditRows().filter((r) => r.name === "Focused Gaze" && r.creatures.some((c) => /shemhazian|inkmaster/i.test(c)));
    expect(rows.flatMap((r) => r.creatures).sort()).toEqual(["Hatched Shemhazian", "Shemhazian", "The Inkmaster"]);
  });
});
