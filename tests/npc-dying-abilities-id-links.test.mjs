// #1680: pf2e 8.7.2 ships id-form condition/spell links (Item.<id>]{Label}); the
// Drain Soul / Trap Soul recognizers must read them (and still read name-form text).
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { recognizeDyingAbility } from "../scripts/npc-dying-abilities.mjs";
import { parseSelfAbility, splitAbilityBlocks } from "../scripts/npc-self-parse.mjs";

const live = JSON.parse(readFileSync(new URL("./fixtures/npc-dying-abilities-8-7-2.json", import.meta.url), "utf8"));
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-dying-abilities-slice.json", import.meta.url), "utf8"));
const withText = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });
const recognize = (item) => recognizeDyingAbility(item, { splitAbilityBlocks });
const drainItem = (html) => withText(slice["Drain Soul"][0].item, html);
const trapItem = (html) => withText(slice["Trap Soul"][0].item, html);

describe("id-form links (pf2e 8.7.2, #1680)", () => {
  it("recognizes the live Drain Soul text", () => {
    expect(recognize(drainItem(live.drainSoul))).toEqual({
      family: "dyingDrain",
      params: {
        save: "will", dc: 25, adjacentFeet: 5,
        doomedByDegree: { criticalSuccess: 0, success: 1, failure: 2, criticalFailure: 3 },
        restrictRank: 8, soulReturn: { feet: 100, seconds: 60 },
      },
    });
    expect(parseSelfAbility(drainItem(live.drainSoul))).toMatchObject({ family: "dyingDrain", params: { dc: 25 } });
  });

  it("recognizes the live Trap Soul text", () => {
    expect(recognize(trapItem(live.trapSoul))).toEqual({
      family: "dyingTrap",
      params: { save: "fortitude", dc: 38, drained: 2, levelCap: 17, gems: 10 },
    });
  });

  it("still recognizes the older name-form text", () => {
    expect(recognize(slice["Drain Soul"][0].item)?.family).toBe("dyingDrain");
    expect(recognize(slice["Trap Soul"][0].item)?.family).toBe("dyingTrap");
  });

  it("stays all-or-nothing: a link whose label names another condition is refused", () => {
    expect(recognize(drainItem(live.drainSoul.replace("{Dying}", "{Prone}")))).toBeNull();
    expect(recognize(drainItem(live.drainSoul.replace("{Unconscious}", "{Blinded}")))).toBeNull();
    expect(recognize(trapItem(live.trapSoul.replace("{Drained 2}", "{Enfeebled 2}")))).toBeNull();
    expect(recognize(trapItem(live.trapSoul.replace("{Seize Soul}", "{Gust of Wind}")))).toBeNull();
  });

  it("is still null for edited numbers and for a link that is not an id or the name", () => {
    expect(recognize(drainItem(live.drainSoul.replace("Doomed 3}", "Doomed 4}")))).toBeNull();
    expect(recognize(drainItem(live.drainSoul.replace("yZRUzMqrMmfLu0V1", "not-an-id")))).toBeNull();
  });
});
