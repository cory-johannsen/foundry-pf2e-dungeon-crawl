import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { parseSaveAbility, npcAbilityExcludesTarget } from "../scripts/npc-ability-parse.mjs";
import { validateSaveOverridesTable, setSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2885: Derghodaemon's Stare (pf2e 8.7.2 pathfinder-bestiary-2): the text states no range. Owner ruling 2026-12-19: reach is line of
// sight with no distance cap; the visual trait needs the target to see. Compendium shape: item.system.traits.value an Array; live
// target actors carry `traits` as a Set (both shapes below).
const RAW = JSON.parse(readFileSync(new URL("./fixtures/derghodaemons-stare-item.json", import.meta.url), "utf8"));
const table = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const { entries, problems } = validateSaveOverridesTable(table);
const item = () => structuredClone(RAW);
beforeEach(() => setSaveOverridesTable(entries));
afterEach(() => setSaveOverridesTable([]));

describe("Derghodaemon's Stare row", () => {
  const d = () => parseSaveAbility(item(), { siblings: [] });
  it("the shipped table has no problem line", () => expect(problems).toEqual([]));
  it("the row is pinned to the pack text's hash", () => {
    expect(descriptionHash(RAW.system.description.value)).toBe("0c65360b1386db");
    expect(entries.some((e) => e.name === "Derghodaemon's Stare" && e.descriptionHash === "0c65360b1386db")).toBe(true);
  });
  it("parses as an auto override: Will DC 32, no distance cap, 10 minutes of immunity", () => {
    expect(d()).toMatchObject({ mode: "auto", family: "override", save: "will", dc: 32, lineOfSightOnly: true, immuneSeconds: 600 });
    expect(d().shape.rangeFeet).toBe(Infinity);
  });
  it("degrees: success none, failure Confused 1 round, critical failure Confused 1 minute", () => {
    const g = d().degrees;
    expect(g.criticalSuccess.none).toBe(true);
    expect(g.success.none).toBe(true);
    expect(g.failure.conditions.map((c) => [c.slug, c.durationSeconds])).toEqual([["confused", 6]]);
    expect(g.criticalFailure.conditions.map((c) => [c.slug, c.durationSeconds])).toEqual([["confused", 60]]);
  });
  it("keeps the item's incapacitation trait so a higher-level target improves its save degree", () => {
    expect(d().traits).toContain("incapacitation");
  });
  it("an evil target is excluded (live Set and compendium Array); a non-evil one is not", () => {
    const f = d();
    expect(npcAbilityExcludesTarget(f, { traits: new Set(["evil", "fiend"]) })).toBe(true);
    expect(npcAbilityExcludesTarget(f, { system: { traits: { value: ["evil"] } } })).toBe(true);
    expect(npcAbilityExcludesTarget(f, { traits: new Set(["humanoid"]) })).toBe(false);
  });
  it("a changed text drops the row (no range, so the ability is not parsed as auto)", () => {
    const it2 = item(); it2.system.description.value = it2.system.description.value.replace("DC 32", "DC 33").replace("dc:32", "dc:33").replace("10 minutes", "5 minutes");
    expect(parseSaveAbility(it2, { siblings: [] })?.family).not.toBe("override");
  });
});

describe("a Blinded target cannot see the visual ability (#2885, the existing requiresSight filter)", () => {
  const stare = () => parseSaveAbility(structuredClone(RAW), { siblings: [] });
  it("requiresSight is carried and excludes a Blinded target (live hasCondition and compendium getCondition shapes), not a sighted one", () => {
    expect(stare().targetFilter.requiresSight).toBe(true);
    expect(npcAbilityExcludesTarget(stare(), { traits: new Set(), hasCondition: (s) => s === "blinded" })).toBe(true);
    expect(npcAbilityExcludesTarget(stare(), { traits: new Set(), getCondition: (s) => (s === "blinded" ? {} : null) })).toBe(true);
    expect(npcAbilityExcludesTarget(stare(), { traits: new Set(), hasCondition: () => false })).toBe(false);
  });
  it("lineOfSightOnly cannot be combined with a shape or be false", () => {
    const base = JSON.parse(JSON.stringify(table)); const row = base.entries.find((e) => e.name === "Derghodaemon's Stare");
    row.descriptor.shape = { rangeFeet: 30 };
    expect(validateSaveOverridesTable(base).problems.join(" ")).toMatch(/lineOfSightOnly cannot be combined/);
    delete row.descriptor.shape; row.descriptor.targetFilter.requiresSight = false;
    expect(validateSaveOverridesTable(base).problems.join(" ")).toMatch(/targetFilter must be/);
    row.descriptor.targetFilter.requiresSight = true; row.descriptor.lineOfSightOnly = false;
    expect(validateSaveOverridesTable(base).problems.join(" ")).toMatch(/must be true/);
  });
});
