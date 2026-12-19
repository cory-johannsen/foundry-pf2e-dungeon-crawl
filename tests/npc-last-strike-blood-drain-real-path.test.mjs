import { describe, it, expect, beforeEach } from "vitest";
import { applyAgentDecision, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setGrabSaveTable, validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { ability, strike, opponent, setup, installStrikeGlobals } from "./helpers/npc-strike-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";
import { readFileSync } from "node:fs";

// #2368 live failure (v0.134.313): after a Void Zombie's critical Feeding Tendril Strike through applyAgentDecision, Blood Drain was never
// offered. This drives the real path (a Strike executed by applyAgentDecision writes lastAction, then the next decision's vocabulary is built)
// with the real pf2e item in its LIVE shape (the pack names the ability "Blood Drain" but gives it the slug "feed-on-blood").
const TABLE = validateGrabSaveTable(JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"))).entries;
const REAL = bloodDrainPackItems().find((r) => r.hash === "1ed493e2c1ce14");

beforeEach(() => { installStrikeGlobals(); setGrabSaveTable(TABLE); });

function liveItem() {
  const a = ability({ name: REAL.item.name, description: REAL.item.system.description.value });
  a.slug = "feed-on-blood";
  a.system.slug = "feed-on-blood";
  return a;
}

describe("Void Zombie Blood Drain through the real decision path", () => {
  it.each(["success", "criticalSuccess"])("is offered to the next decision after a %s Feeding Tendril Strike", async (outcome) => {
    const tendril = strike("feeding-tendril", { outcomes: [outcome] });
    tendril.item.system.attackEffects = { value: ["feed-on-blood"] }; // live: the Feeding Tendril lists the ability slug as its attack effect
    const pc = opponent("pc", 2, 1);
    const { combat } = setup({ item: liveItem(), strikes: [tendril], opponents: [pc], picks: [] });
    await applyAgentDecision(combat, "npc", "strike:feeding-tendril:pc", "r");
    const pending = await getPendingAgentTurn(combat);
    expect(pending.npcSelfVocabulary.map((e) => e.name)).toEqual(["Blood Drain"]);
  });
});
