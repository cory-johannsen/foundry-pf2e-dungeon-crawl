import { describe, it, expect } from "vitest";
import { vocabularyKeys, initAgentTurnState } from "../scripts/agent-candidates.mjs";

describe("vocabularyKeys (#2332)", () => {
  it("keys every entry by type, slug and target, deduplicated and sorted, across lists", () => {
    const keys = vocabularyKeys([
      [{ type: "npcMove", slug: "haul-away", targetId: "gob" }, { type: "npcMove", slug: "haul-away", targetId: "gob" }],
      [{ type: "feat", slug: "reload", targetId: null }],
      undefined,
      [null, { type: "x" }, "junk"],
    ]);
    expect(keys).toEqual(["feat\u0000reload\u0000", "npcMove\u0000haul-away\u0000gob"]);
  });
  it("the fresh turn state does not carry the field (it is written with the first picks)", () => {
    expect("offeredKeys" in initAgentTurnState()).toBe(false);
  });
});
