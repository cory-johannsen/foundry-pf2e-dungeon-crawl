// #1105: condition UUIDs must be keyed by the real document id, checked against the
// pf2e 8.7.2 `conditionitems` data (tests/fixtures/pf2e-condition-ids.json, derived
// from the pack's _source files), because Foundry resolves compendium UUIDs by id only.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CONDITION_IDS, conditionItemUuid } from "../scripts/condition-uuid.mjs";

const REAL = JSON.parse(readFileSync("tests/fixtures/pf2e-condition-ids.json", "utf8"));

describe("conditionItemUuid (#1105)", () => {
  it("the id table is exactly the real pf2e 8.7.2 conditionitems slug -> _id data", () => {
    expect({ ...CONDITION_IDS }).toEqual(REAL);
  });
  it("Unconscious resolves to the real id, not the capitalised slug the Sleep grant used", () => {
    expect(conditionItemUuid("unconscious")).toBe("Compendium.pf2e.conditionitems.Item.fBnFDH2MTzgFijKf");
    expect(conditionItemUuid("unconscious")).not.toMatch(/Item\.Unconscious$/);
  });
  it("every condition's uuid ends in its real _id", () => {
    for (const [slug, id] of Object.entries(REAL)) expect(conditionItemUuid(slug)).toBe(`Compendium.pf2e.conditionitems.Item.${id}`);
  });
  it("an unknown slug yields null", () => {
    expect(conditionItemUuid("not-a-condition")).toBeNull();
    expect(conditionItemUuid(undefined)).toBeNull();
  });
});
