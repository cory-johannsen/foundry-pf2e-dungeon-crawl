import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { SCREEN_ABILITY_TICKETS, UNMODELED_TARGET_GROUPS } from "../tools/npc-self-audit.mjs";

// #4549 Task 3: the audit golden after Bark Orders, Flight Commander of Dis and Witty Repartee are modeled and Change Shape (the Sublime
// Breath) is recorded as correctly never offered. The golden is regenerated (UPDATE_NPC_SELF_AUDIT=1), never hand-edited.
const golden = JSON.parse(readFileSync(new URL("./fixtures/npc-self-ability-audit.json", import.meta.url), "utf8"));
const rowOf = (creature, ability) => golden.rows.find((r) => r.creature === creature && r.ability === ability);

describe("the unmodeled-target remainder in the audit golden (#4549)", () => {
  it("Chief Sootscale's Bark Orders and the Munagola's Flight Commander of Dis are offered through the ally-area family", () => {
    for (const [creature, ability] of [["Chief Sootscale", "Bark Orders"], ["Munagola", "Flight Commander of Dis"]]) {
      expect(rowOf(creature, ability), ability).toMatchObject({ family: "allyEffectArea" });
      expect(rowOf(creature, ability).summary, ability).toBeTruthy();
    }
  });
  it("the Kaztili's Witty Repartee is handled by the check-vs-DC table (an own offer, not counted as a parsed family)", () => {
    expect(rowOf("Kaztili", "Witty Repartee")).toMatchObject({ family: null, shape: "handledElsewhere", handlers: ["checkVsDc"] });
  });
  it("the Sublime Breath's Change Shape stays an unmodeledTarget row, recorded as never offered for want of an observer model", () => {
    expect(rowOf("Sublime Breath", "Change Shape")).toMatchObject({ family: null, shape: "unmodeledTarget" });
    expect(typeof golden.abilityTickets["Change Shape"].neverOffered).toBe("string");
    expect(golden.abilityTickets["Change Shape"].neverOffered).toMatch(/observer/);
    expect(SCREEN_ABILITY_TICKETS["Change Shape"]).toEqual(golden.abilityTickets["Change Shape"]);
  });
  it("Hold Sergeant's Bark Orders is the unchanged other text", () => {
    expect(rowOf("Hold Sergeant", "Bark Orders")).toEqual({ creature: "Hold Sergeant", ability: "Bark Orders", family: "allyEffectArea", summary: "buffs 0 allies within 60 ft (): effect" });
  });
  it("no unmodeledTarget group is left (A, D and L are gone), and the counts moved by exactly the three rows", () => {
    expect(UNMODELED_TARGET_GROUPS).toEqual({});
    expect(golden.offeredCount).toBe(243);
    expect(golden.familyCounts.allyEffectArea).toBe(30);
    expect(golden.shapeCounts.unmodeledTarget).toBe(49); // 52 before: Bark Orders, Flight Commander of Dis and Witty Repartee left it
  });
});
