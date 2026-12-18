import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { validateSaveOverridesTable } from "../scripts/npc-save-overrides-table.mjs";

// #2447: the override table accepts exactly one new named duration, "targetNextTurnStart".
const SHIPPED = JSON.parse(readFileSync(new URL("../data/npc-save-overrides.json", import.meta.url), "utf8"));
const base = SHIPPED.entries.find((e) => e.key === "save-override|menacing-growl-077757");
const withDuration = (v) => {
  const e = structuredClone(base);
  e.descriptor.degrees.success.conditions[0].durationSeconds = v;
  return validateSaveOverridesTable({ entries: [e] });
};

describe("the validator's named durations (#2447)", () => {
  it("accepts targetNextTurnStart", () => {
    const r = withDuration("targetNextTurnStart");
    expect(r.problems).toEqual([]);
    expect(r.entries).toHaveLength(1);
  });
  it.each(["bogus", "actorNextTurnStart", "targetNextTurnEnd", 0, -5, 1.5, ""])("still refuses %j", (v) => {
    const r = withDuration(v);
    expect(r.entries).toHaveLength(0);
    expect(r.problems.join(" ")).toMatch(/duration must be/);
  });
  it.each([null, 60, "untilNextTurn", "while:sickened"])("keeps accepting %j", (v) => {
    expect(withDuration(v).problems).toEqual([]);
  });
  it("the problem message names the new duration", () => {
    expect(withDuration("bogus").problems.join(" ")).toMatch(/targetNextTurnStart/);
  });
});
