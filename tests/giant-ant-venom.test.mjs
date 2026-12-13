import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { loadAfflictionTable, resolveAffliction, matchesSourceItem, startingStage } from "../scripts/afflictions.mjs";

// #2229: the Giant Ant Venom affliction row, reviewed against the real pf2e 8.7.2 item text (the Giant Ant Army's passive
// "Giant Ant Venom", tests/fixtures/giant-ant-army-slice.json) with the Jungle Drake Venom row's unit conventions
// (durations and maxDuration in seconds, 6 per round).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const raw = load("data/npc-afflictions.json");
const schema = load("data/schema/npc-afflictions.schema.json");
const slice = load("tests/fixtures/giant-ant-army-slice.json");
const venomItem = slice.items.find((i) => i.name === "Giant Ant Venom");
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const venom = () => table.entries.get("giant-ant-venom");
const jungle = () => table.entries.get("jungle-drake-venom");

describe("the Giant Ant Venom row", () => {
  it("is in the shipped table, validates against the schema and loads (not disabled)", () => {
    expect(new Ajv({ allErrors: true, strict: false }).compile(schema)(raw)).toBe(true);
    expect(table.disabled).toEqual([]);
    expect(venom()).toBeTruthy();
    expect(resolveAffliction("Giant Ant Venom", table)).toBe(venom());
  });
  it("copies the item's numbers: poison, Fortitude DC 24, maximum duration 6 rounds, 2d8 / 3d6 / 2d10 poison with Enfeebled 1 / 2 / 3 for 1 round each", () => {
    const v = venom();
    expect(v).toMatchObject({ name: "Giant Ant Venom", slug: "giant-ant-venom", traits: ["poison"], level: slice.actor.system.details.level.value, save: { type: "fortitude", dc: 24 } });
    expect(v.stages.map((s) => [s.damage, s.conditions])).toEqual([
      [[{ formula: "2d8", type: "poison" }], [{ slug: "enfeebled", value: 1 }]],
      [[{ formula: "3d6", type: "poison" }], [{ slug: "enfeebled", value: 2 }]],
      [[{ formula: "2d10", type: "poison" }], [{ slug: "enfeebled", value: 3 }]],
    ]);
    // Same units as Jungle Drake Venom: "6 rounds" is 36 seconds, "1 round" is 6.
    expect(jungle().maxDuration).toBe(36);
    expect(jungle().stages.every((s) => s.duration === 6)).toBe(true);
    expect(v.maxDuration).toBe(36);
    expect(v.stages.map((s) => s.duration)).toEqual([6, 6, 6]);
  });
  it("every number in the row appears in the real item text", () => {
    const text = venomItem.system.description.value;
    expect(text).toContain("dc:24");
    expect(text).toContain("Maximum Duration</strong> 6 rounds");
    for (const f of ["2d8[poison]", "3d6[poison]", "2d10[poison]"]) expect(text).toContain(f);
    for (const n of [1, 2, 3]) expect(text).toContain(`Enfeebled ${n}} (1 round)`);
  });
  it("is pinned to the real item: its reviewed hash is the item's description hash, the live item matches and a changed text does not", () => {
    expect(venom().reviewed.textHash).toBe(venomItem.descriptionHash);
    expect(venom().reviewed.sourceText).toBe(venomItem.system.description.value);
    expect(matchesSourceItem(venom(), venomItem.system.description.value, { hashOf: descriptionHash })).toBe(true);
    expect(matchesSourceItem(venom(), venomItem.system.description.value.replace("dc:24", "dc:25"), { hashOf: descriptionHash })).toBe(false);
  });
  it("a stale reviewed text disables the row", () => {
    const stale = structuredClone(raw);
    stale.find((e) => e.slug === "giant-ant-venom").reviewed.sourceText += " changed";
    const out = loadAfflictionTable(stale, { hashOf: descriptionHash });
    expect(out.entries.has("giant-ant-venom")).toBe(false);
    expect(out.disabled.map((d) => d.slug)).toEqual(["giant-ant-venom"]);
  });
  it("starts at stage 1 on a failure and not at all on a success (the shared GM Core degrees)", () => {
    expect(startingStage({ degree: "failure", definition: venom() })).toBe(1);
    expect(startingStage({ degree: "criticalFailure", definition: venom() })).toBeGreaterThanOrEqual(1);
    expect(startingStage({ degree: "success", definition: venom() })).toBeNull();
  });
});
