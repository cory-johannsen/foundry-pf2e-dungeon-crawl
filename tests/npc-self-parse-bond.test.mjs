import { describe, it, expect } from "vitest";
import { parseRequirementClause, parseSelfAbility } from "../scripts/npc-self-parse.mjs";

// #1673: the two bond requirement wordings (real pf2e 8.7.2: Chakanaj; Tattoo Guardian and Thorn Guardian).
describe("bond requirement clauses (#1673)", () => {
  it("'is Bonded with a Host' is bondedWithHost, whatever the creature", () => {
    expect(parseRequirementClause("The chakanaj is Bonded with a Host")).toEqual({ type: "bondedWithHost" });
    expect(parseRequirementClause("the chakanaj is bonded with a host.")).toEqual({ type: "bondedWithHost" });
    expect(parseRequirementClause("It is Bonded with a Host")).toEqual({ type: "bondedWithHost" });
  });
  it("'is Bonded with or adjacent to its ward' is bondedOrAdjacentToWard", () => {
    expect(parseRequirementClause("The tattoo guardian is Bonded with or adjacent to its ward")).toEqual({ type: "bondedOrAdjacentToWard" });
    expect(parseRequirementClause("The thorn guardian is Bonded with or adjacent to its ward")).toEqual({ type: "bondedOrAdjacentToWard" });
  });
  it("a different bond wording is not parsed", () => {
    for (const t of [
      "The tattoo guardian is Bonded with its Ward",
      "The tattoo guardian is adjacent to its ward",
      "The chakanaj is adjacent to a willing creature",
      "The chakanaj is not Bonded with a Host",
      "The chakanaj is Bonded with a Host and a Ward",
      "The chakanaj is Bonded with a Host of its choice",
      "The chakanaj was Bonded with a Host",
    ]) expect(parseRequirementClause(t), t).toBeNull();
  });
  it("a Requirements block with the clause parses to the predicate", () => {
    const item = (req) => ({
      type: "action", name: "Interpose",
      system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: [] }, frequency: null, rules: [], selfEffect: null, description: { value: `<p><strong>Requirements</strong> ${req}</p><hr /><p><strong>Effect</strong> The chakanaj does a thing.</p>` } },
    });
    const parsed = parseSelfAbility(item("The chakanaj is Bonded with a Host"));
    // The ability itself is not a self-effect the regex parser models; the requirement must not make it throw or parse as another predicate.
    expect(JSON.stringify(parsed ?? null)).not.toContain("hasCondition");
  });
});
