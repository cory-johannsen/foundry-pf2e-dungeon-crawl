import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// #95 ratchet: every `partyLevel()` call is a place a dungeon room could read
// the flat live party level. Difficulty sites must go through
// levelAdjustedPartyLevel(state); the sites below are the only ones allowed to
// read the live level directly (definition, the adjusted helper, the generator
// fallback when no override is given, and the two XP reads that must stay
// relative to the real party). A new unadjusted site fails this test.
const ALLOWED = {
  "foundry-api.mjs": 1, // the `async partyLevel() {` method definition
  "dungeon-scene.mjs": 1, // levelAdjustedPartyLevel
  "encounter-generator.mjs": 1, // partyLevelOverride ?? live fallback
  "combat-base-reactions.mjs": 1, // combat XP, real party level (#2728 PR 3: resolveCombatInner moved here)
  "scratch-rewards.mjs": 1, // #3076: the would-be combat XP in the rewards-skipped note, real party level
  "ui/dungeon-app.mjs": 2, // trap XP (real party level) + startDungeonRun capturing levels.partyLevel
};

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".mjs") ? [p] : [];
  });
}

describe("difficulty call-site ratchet (#95)", () => {
  it("only the allowlisted files read partyLevel() directly, with exact counts", () => {
    const root = new URL("../scripts/", import.meta.url).pathname;
    const found = {};
    for (const file of walk(root)) {
      const rel = file.slice(root.length);
      const src = readFileSync(file, "utf8")
        // comments mention partyLevel() in prose; only count code lines
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
        .join("\n");
      const n = (src.match(/\bpartyLevel\(\)/g) ?? []).length;
      if (n) found[rel] = n;
    }
    const expected = Object.fromEntries(Object.entries(ALLOWED).filter(([, v]) => v > 0));
    expect(found).toEqual(expected);
  });

  it("the difficulty sites route through levelAdjustedPartyLevel", () => {
    const read = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
    const scene = read("dungeon-scene.mjs");
    // corridor trap, room trap, puzzle DCs: three partyLevel: sites
    expect((scene.match(/partyLevel: await levelAdjustedPartyLevel\(state\)/g) ?? []).length).toBe(3);
    // combat roster
    expect(scene).toContain("partyLevelOverride: await levelAdjustedPartyLevel(state)");
    const app = read("ui/dungeon-app.mjs");
    // treasure outcome slot, friendly_aid, claimTreasureFor, skill-challenge DC
    expect((app.match(/levelAdjustedPartyLevel\(/g) ?? []).length).toBe(4);
  });
});
