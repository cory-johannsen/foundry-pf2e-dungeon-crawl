import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { validateRoutineTable } from "../scripts/hazard-turn.mjs";

// #2664: the shipped table validates whole (rows are added by review, each with a fixture pinned to name + hash).
describe("data/hazard-routines.json", () => {
  it("every shipped row validates", () => {
    const { problems } = validateRoutineTable(JSON.parse(readFileSync(new URL("../data/hazard-routines.json", import.meta.url), "utf8")));
    expect(problems).toEqual([]);
  });
});
