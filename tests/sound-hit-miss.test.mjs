// #4195 Task 2: a hit list and a miss list never offer the same file. Fake names only (no pack file names): the grid is made up.
import { describe, it, expect } from "vitest";
import { SHORTLIST, SLOT_DEFAULTS, isHitSlot, isMissSlot, shortlistFileMatches } from "../scripts/sound-slots.mjs";

const NAMES = ["whoosh 01", "Swoosh_heavy", "swipe-2", "whooshes", "impact 3", "plain", "Zap Bang", "Wood Whoosh Long", "thud"];
const ext = (n) => `${n}.ogg`;
const slots = Object.keys(SLOT_DEFAULTS);
const HIT = slots.filter(isHitSlot);
const MISS = slots.filter(isMissSlot);
const hitFolders = new Set(HIT.flatMap((s) => SHORTLIST[s] ?? []));
const sharedFolders = [...new Set(MISS.flatMap((s) => SHORTLIST[s] ?? []))].filter((f) => hitFolders.has(f));
const plainShared = sharedFolders.filter((f) => !f.startsWith("modules/gAudioBundle-")); // bundle folders also filter by name pattern
const missOnlyFolders = [...new Set(MISS.flatMap((s) => SHORTLIST[s] ?? []))].filter((f) => !hitFolders.has(f));

describe("isMissSlot", () => {
  it("is true for exactly the miss slots (the list is pinned so a new miss slot is noticed) and false for hit slots and reactionUsed", () => {
    expect(MISS.sort()).toEqual([
      "spellMiss", "spellMissAcid", "spellMissCold", "spellMissElectricity", "spellMissFire", "spellMissForce", "spellMissMental",
      "spellMissPoison", "spellMissSonic", "spellMissVitality", "spellMissVoid", "strikeCriticalMiss", "strikeMiss",
    ].sort());
    for (const s of HIT) expect(isMissSlot(s), s).toBe(false);
    expect(isMissSlot("reactionUsed")).toBe(false);
    expect(isHitSlot("reactionUsed")).toBe(false);
    expect(isMissSlot("doorOpen")).toBe(false);
  });
});

describe("no file is on both a hit list and a miss list", () => {
  it("there is at least one real shared folder and one miss-only folder to check", () => {
    expect(sharedFolders.length).toBeGreaterThan(0);
    expect(missOnlyFolders.length).toBeGreaterThan(0);
  });
  it("for every real hit slot x miss slot x shared folder x name, both are never true", () => {
    const both = [];
    for (const folder of sharedFolders) for (const n of NAMES) for (const h of HIT) for (const m of MISS) {
      const p = `${folder}/${ext(n)}`;
      if (shortlistFileMatches(h, p) && shortlistFileMatches(m, p)) both.push(`${h}+${m}: ${p}`);
    }
    expect(both).toEqual([]);
  });
  it("a miss slot lists only the whoosh/swoosh/swipe names of a shared folder", () => {
    const folder = plainShared[0];
    const m = MISS.find((s) => (SHORTLIST[s] ?? []).includes(folder));
    expect(shortlistFileMatches(m, `${folder}/${ext("whoosh 01")}`)).toBe(true);
    expect(shortlistFileMatches(m, `${folder}/${ext("Swoosh_heavy")}`)).toBe(true);
    expect(shortlistFileMatches(m, `${folder}/${ext("swipe-2")}`)).toBe(true);
    expect(shortlistFileMatches(m, `${folder}/${ext("impact 3")}`)).toBe(false);
    expect(shortlistFileMatches(m, `${folder}/${ext("plain")}`)).toBe(false);
  });
  it("a miss slot over a folder no hit slot uses lists every file", () => {
    for (const folder of missOnlyFolders) {
      const m = MISS.find((s) => (SHORTLIST[s] ?? []).includes(folder));
      for (const n of NAMES) {
        const p = `${folder}/${ext(n)}`;
        if (p.startsWith("modules/gAudioBundle-")) continue; // bundle folders also filter by name pattern
        expect(shortlistFileMatches(m, p), `${m} ${p}`).toBe(true);
      }
    }
  });
  it("the path is compared decoded and a folder name that only shares a prefix is not 'under' the hit folder", () => {
    const folder = plainShared[0];
    const m = MISS.find((s) => (SHORTLIST[s] ?? []).includes(folder));
    expect(shortlistFileMatches(m, `${folder}/impact%203.ogg`)).toBe(false);
    expect(shortlistFileMatches(m, `${folder}-extra/impact 3.ogg`)).toBe(true);
  });
});

describe("the #2456 hit rule is unchanged", () => {
  it("a hit slot never lists a whoosh-family name, in any pack, and lists other names", () => {
    const folder = [...hitFolders].find((f) => !f.startsWith("modules/gAudioBundle-"));
    for (const h of HIT) {
      expect(shortlistFileMatches(h, `${folder}/${ext("whoosh 01")}`)).toBe(false);
      expect(shortlistFileMatches(h, `some/other/${ext("Swoosh_heavy")}`)).toBe(false);
    }
    expect(shortlistFileMatches("strikeHitSlashing", `${SHORTLIST.strikeHitSlashing[0]}/${ext("impact 3")}`)).toBe(true);
  });
  it("a slot that is neither hit nor miss (reactionUsed, doors) is not filtered by the new rule", () => {
    const folder = SHORTLIST.reactionUsed[0];
    expect(shortlistFileMatches("reactionUsed", `${folder}/${ext("impact 3")}`)).toBe(true);
  });
});
