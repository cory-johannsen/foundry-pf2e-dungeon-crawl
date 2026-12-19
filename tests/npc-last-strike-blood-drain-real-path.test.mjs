import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2368 live report: after a Void Zombie's Feeding Tendril Strike through applyAgentDecision, was Blood Drain offered? The real pf2e item
// carries the slug "feed-on-blood" (the pack's own), so its vocabulary entry is named "Blood Drain" but slugged "feed-on-blood".
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const REAL = bloodDrainPackItems().find((r) => r.hash === "1ed493e2c1ce14");

beforeEach(() => { installStrikeGlobals(); setGrabSaveTable(TABLE); });

describe("Void Zombie Blood Drain through the real decision path", () => {
  it.each(["success", "criticalSuccess"])("is offered after a %s Feeding Tendril Strike, slugged feed-on-blood", async (outcome) => {
    const a = ability({ name: REAL.item.name, description: REAL.item.system.description.value });
    a.slug = "feed-on-blood";
    a.system.slug = "feed-on-blood";
    const tendril = strike("feeding-tendril", { outcomes: [outcome] });
    tendril.item.system.attackEffects = { value: ["feed-on-blood"] };
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item: a, strikes: [tendril], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:feeding-tendril:pc", "r");
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary.map((e) => [e.name, e.slug, e.targetId])).toEqual([["Blood Drain", "feed-on-blood", "pc"]]);
  });
});
