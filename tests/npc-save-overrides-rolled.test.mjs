import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";

// #2448: a condition's durationSeconds may be a rolled duration { dice: "NdM", unit: "rounds" }, validated like the JSON schema says.
const HTML = "<p>The ooze gasps. Creatures within @Template[emanation|distance:20] must attempt a @Check[will|dc:20] save.</p>";
const degree = (over = {}) => ({ none: false, conditions: [], penalties: [], immuneSeconds: null, ...over });
const cond = (durationSeconds) => ({ slug: "fascinated", value: null, durationSeconds });
const entry = (failureDuration, over = {}) => ({
  key: "save-override|gasp", name: "Gasp", save: "will", descriptionHash: descriptionHash(HTML),
  descriptor: { degrees: { criticalSuccess: degree({ none: true }), success: degree({ none: true }), failure: degree({ conditions: [cond(failureDuration)] }), criticalFailure: degree({ conditions: [cond(failureDuration)] }) } },
  reviewer: "test", approvedBy: "https://github.com/x/y/issues/1#issuecomment-1", fixture: { name: "Gasp", descriptionHash: descriptionHash(HTML) }, ...over,
});
const table = (e) => ({ version: 1, entries: [e] });
const schema = JSON.parse(readFileSync(new URL("../data/schema/npc-save-overrides.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv({ strict: false });
const schemaOk = (raw) => ajv.compile(schema)(raw);

describe("rolled condition durations (#2448)", () => {
  it.each([[{ dice: "1d4", unit: "rounds" }], [{ dice: "2d6", unit: "rounds" }], [null], [60], ["untilNextTurn"]])("accepts %j", (d) => {
    expect(validateSaveOverridesTable(table(entry(d))).problems).toEqual([]);
    expect(schemaOk(table(entry(d)))).toBe(true);
  });
  it.each([
    [{ dice: "1d4", unit: "minutes" }], [{ dice: "d4", unit: "rounds" }], ["1d4"], [{}], [{ dice: "1d4" }],
    [{ dice: "1d4", unit: "rounds", extra: 1 }], [{ dice: 4, unit: "rounds" }], [0], [1.5],
  ])("rejects %j in the validator and the schema", (d) => {
    const r = validateSaveOverridesTable(table(entry(d)));
    expect(r.entries).toEqual([]);
    expect(r.problems.join(" ")).toMatch(/duration/);
    expect(schemaOk(table(entry(d)))).toBe(false);
  });
  it("a rolled duration on a penalty or an immunity window is still rejected", () => {
    const pen = entry(null);
    pen.descriptor.degrees.failure.penalties = [{ type: "status", value: -1, selectors: ["all"], durationSeconds: { dice: "1d4", unit: "rounds" } }];
    expect(validateSaveOverridesTable(table(pen)).entries).toEqual([]);
    const imm = entry(null);
    imm.descriptor.degrees.success.immuneSeconds = { dice: "1d4", unit: "rounds" };
    expect(validateSaveOverridesTable(table(imm)).entries).toEqual([]);
  });
});
