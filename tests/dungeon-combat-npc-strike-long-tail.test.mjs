import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { turnState } from "./helpers/feat-execution-fixture.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";

// #1048: the long-tail override descriptors run through the existing
// multiStrikeVariant / eachInReach executors. Descriptions are the real
// compendium items from the overrides fixture.
const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-strike-long-tail-overrides.json", import.meta.url), "utf8"));
const textOf = (name) => entries.find((e) => e.name === name).item.system.description.value;
const costOf = (name) => entries.find((e) => e.name === name).item.system.actions.value;
const slugOf = (name) => name.toLowerCase().replace(/ /g, "-");

beforeEach(() => installStrikeGlobals());

describe("long-tail overrides: executors", () => {
  it("Twin Bites: two fangs Strikes, each against a different target, MAP rising only afterwards", async () => {
    const fangs = strike("fangs");
    const item = ability({ name: "Twin Bites", description: textOf("Twin Bites"), cost: costOf("Twin Bites") });
    const foes = [opponent("a", 2, 1), opponent("b", 2, 2), opponent("c", 1, 2)];
    const { combat } = setup({ item, strikes: [fangs], opponents: foes, picks: [{ type: "npcStrike", slug: slugOf("Twin Bites"), targetId: "a" }] });
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcStrikeVocabulary[0].shape).toBe("multiStrikeVariant");
    expect(pending.npcStrikeVocabulary[0].targetIds).toHaveLength(2);
    const ids = pending.npcStrikeVocabulary[0].targetIds.join(",");
    await applyAgentDecision(combat, "npc", `npcStrike:ab1:${ids}`, "r");
    const hit = fangs.variants[0].roll.mock.calls.map((c) => c[0].target.document);
    expect(hit).toHaveLength(2);
    expect(new Set(hit).size).toBe(2);
    expect(fangs.variants[1].roll).not.toHaveBeenCalled();
    expect(turnState(combat).mapIncrement).toBe(2);
  });

  for (const [name, limb] of [["Spike Storm", "spike"], ["Vine Lash", "vine"]]) {
    it(`${name}: one ${limb} Strike per enemy in reach, MAP rising only after all of them`, async () => {
      const limbStrike = strike(limb);
      const item = ability({ name, description: textOf(name), cost: costOf(name) });
      const foes = [opponent("a", 2, 1, { hp: 30 }), opponent("b", 2, 2, { hp: 10 }), opponent("far", 9, 1)];
      const { combat } = setup({ item, strikes: [limbStrike], opponents: foes, picks: [{ type: "npcStrike", slug: slugOf(name), targetId: "b" }] });
      const pending = await getPendingAgentTurn(combat);
      expect(pending.npcStrikeVocabulary[0].shape).toBe("eachInReach");
      expect(pending.npcStrikeVocabulary[0].targetIds).toEqual(["b", "a"]);
      await applyAgentDecision(combat, "npc", "npcStrike:ab1:b,a", "r");
      expect(limbStrike.variants[0].roll).toHaveBeenCalledTimes(2);
      expect(limbStrike.variants[1].roll).not.toHaveBeenCalled();
      expect(turnState(combat).mapIncrement).toBe(2);
    });
  }
});
