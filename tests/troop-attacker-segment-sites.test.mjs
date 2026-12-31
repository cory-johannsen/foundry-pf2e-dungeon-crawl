// #4384 Task 1: every place a Strike's attack is rolled from `actor.system.actions[..].variants[..]`. A troop is an NPC, so only the sites that roll for an
// NPC combatant's Strike (the two executors) pick a segment; the rest roll a human player's feat Strike. A NEW site fails this test until it is classified
// here (naming #4384), so a troop attack path cannot be added without choosing its segment.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

const SCRIPTS = new URL("../scripts/", import.meta.url).pathname;
// file -> why. `pick`: rolls an NPC combatant's Strike (a troop can be the attacker): the segment is chosen there.
const SITES = {
  "combat-strike-executors.mjs": "pick: rollAndApplyStrikeMarked, any NPC combatant (variants[0])",
  "combat-spell-executors.mjs": "pick: rollAndApplyStrikeAtVariantMarked, an NPC's Strike at a caller-chosen MAP variant (the executor behind npcStrikeSeries)",
  "defensive-advance.mjs": "not a troop: a human player's Fighter feat (rolled on the player's own client)",
  "flurry-of-blows.mjs": "not a troop: a human player's Monk feat",
  "gunslinger-ally-reactions.mjs": "not a troop: a player character's reaction Strike",
  "triangle-shot.mjs": "not a troop: a human player's Gunslinger feat",
  "trick-shot.mjs": "not a troop: a human player's Gunslinger feat",
  "vicious-swing.mjs": "not a troop: a human player's Fighter feat",
};
const code = (line) => !/^\s*(\/\/|\*|\/\*)/.test(line);

describe("strike roll sites (#4384)", () => {
  it("the files that roll a Strike variant are exactly the classified set", () => {
    const found = readdirSync(SCRIPTS)
      .filter((f) => f.endsWith(".mjs"))
      .filter((f) => readFileSync(SCRIPTS + f, "utf8").split("\n").some((l) => code(l) && /\.variants\[/.test(l)))
      .sort();
    expect(found, "a new Strike roll site: classify it in tests/troop-attacker-segment-sites.test.mjs (#4384: does a troop roll here?)").toEqual(Object.keys(SITES).sort());
  });
  it("every site that can roll for a troop (pick) is wired to pick the attacker segment", () => {
    for (const [file, why] of Object.entries(SITES)) {
      if (!why.startsWith("pick")) continue;
      expect(readFileSync(SCRIPTS + file, "utf8"), file).toMatch(/strikeOrigin\(/);
    }
  });
});
