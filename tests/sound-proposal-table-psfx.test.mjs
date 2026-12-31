import { describe, it, expect } from "vitest";
import { PACK_TABLES } from "../tools/lib/sound-proposal-tables.mjs";
import { SLOT_DEFAULTS, SHORTLIST } from "../scripts/sound-slots.mjs";
import { proposeFile } from "../tools/lib/sound-proposals.mjs";

// #4403 Task 7 step 1: the psfx folder-keyword table. Data only; the verifier runs the proposer on the installed pack.
const table = PACK_TABLES.psfx;
const slotKeys = Object.keys(SLOT_DEFAULTS);

describe("PACK_TABLES.psfx (#4403)", () => {
  it("exists and every slot key is a real slot", () => {
    expect(table && typeof table).toBe("object");
    expect(Object.keys(table).length).toBeGreaterThan(0);
    for (const slot of Object.keys(table)) expect(slotKeys, slot).toContain(slot);
  });
  it("every keyword is a non-empty string and names a folder the shortlist already offers for that slot (no keyword drifts from the checked layout)", () => {
    for (const [slot, words] of Object.entries(table)) {
      expect(Array.isArray(words) && words.length > 0, slot).toBe(true);
      for (const w of words) {
        expect(typeof w === "string" && w.trim().length > 0, `${slot}: ${w}`).toBe(true);
        expect(SHORTLIST[slot] ?? [], `${slot}: ${w}`).toContain(`modules/psfx/library/${w}`);
      }
    }
  });
  it("the strike and door slots the module already names are covered", () => {
    for (const slot of ["strikeHitSlashing", "strikeHitPiercing", "strikeHitBludgeoning", "strikeHitBow", "doorOpen", "doorLock", "doorUnlock"]) expect(table[slot], slot).toBeDefined();
  });
  it("a file in a table folder is proposed for its slot, a file elsewhere is not (names only; no audio is read)", () => {
    expect(proposeFile("psfx", "library/doors/clean/some-door.ogg", table, slotKeys)).toContain("doorOpen");
    expect(proposeFile("psfx", "library/creature/sleeping/x.ogg", table, slotKeys)).toEqual([]);
  });
});
