// #4403 Task 1: the pure proposer. Made-up pack ids, folders and file names only (fake-pack); no real pack name appears here.
import { describe, it, expect } from "vitest";
import { proposeFile, proposePack } from "../tools/lib/sound-proposals.mjs";
import { PACK_TABLES } from "../tools/lib/sound-proposal-tables.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";

const slotKeys = Object.keys(SLOT_DEFAULTS);
const table = { doorOpen: ["creaky gates"], strikeMiss: ["air moves"], strikeHitSlashing: ["blade work"], spellMiss: ["air moves"], ghostSlot: ["anything"] };

describe("proposeFile", () => {
  it("a file under a folder holding a table keyword is proposed that slot", () => {
    expect(proposeFile("fake-pack", "Creaky Gates/a.ogg", table, slotKeys)).toEqual(["doorOpen"]);
  });
  it("matches case-insensitively, with _ - . and spaces folded to one space", () => {
    expect(proposeFile("fake-pack", "creaky_gates/a.ogg", table, slotKeys)).toEqual(["doorOpen"]);
    expect(proposeFile("fake-pack", "x/CREAKY-GATES/a.ogg", table, slotKeys)).toEqual(["doorOpen"]);
  });
  it("a file in an unrelated folder (or the pack root) gets nothing", () => {
    expect(proposeFile("fake-pack", "other/a.ogg", table, slotKeys)).toEqual([]);
    expect(proposeFile("fake-pack", "a.ogg", table, slotKeys)).toEqual([]);
  });
  it("a bundle-style (name-gated) pack proposes a slot only when the file name fits the module's name pattern", () => {
    expect(proposeFile("gAudioBundle-1", "Creaky Gates/Wooden door open.ogg", table, slotKeys)).toEqual(["doorOpen"]);
    expect(proposeFile("gAudioBundle-1", "Creaky Gates/Thunder.ogg", table, slotKeys)).toEqual([]);
  });
  it("a whoosh-family name is never proposed a hit slot", () => {
    expect(proposeFile("fake-pack", "Blade Work/big whoosh.ogg", table, slotKeys)).toEqual([]);
    expect(proposeFile("fake-pack", "Blade Work/clean cut.ogg", table, slotKeys)).toEqual(["strikeHitSlashing"]);
  });
  it("a miss slot is not proposed a file from a folder a hit slot shortlists, unless its name is miss-family (the module's own rule)", () => {
    // fake-pack has no shortlisted folders, so the rule only drops hit slots for whoosh names here: pin that the miss slot keeps a plain file.
    expect(proposeFile("fake-pack", "Air Moves/plain.ogg", table, slotKeys)).toEqual(["spellMiss", "strikeMiss"]);
  });
  it("a table slot key that is not a real slot is ignored", () => {
    expect(proposeFile("fake-pack", "anything/a.ogg", table, slotKeys)).toEqual([]);
    expect(proposeFile("fake-pack", "creaky gates/a.ogg", { doorOpen: ["creaky gates"] }, ["strikeMiss"])).toEqual([]);
  });
  it("an empty or missing table proposes nothing", () => {
    expect(proposeFile("fake-pack", "creaky gates/a.ogg", {}, slotKeys)).toEqual([]);
    expect(proposeFile("fake-pack", "creaky gates/a.ogg", undefined, slotKeys)).toEqual([]);
  });
});

describe("proposePack", () => {
  const folders = { "Creaky Gates": ["a.ogg", "b.ogg"], "other": ["c.ogg"], ".": ["root.ogg"] };
  it("counts files, proposed, untouched and lists table slots with no proposal", () => {
    const r = proposePack({ id: "fake-pack", folders, table: { doorOpen: ["creaky gates"], strikeMiss: ["nowhere"] }, slotKeys });
    expect(r.proposals).toEqual({ "Creaky Gates/a.ogg": ["doorOpen"], "Creaky Gates/b.ogg": ["doorOpen"] });
    expect(r.report).toEqual({ files: 4, proposed: 2, untouched: 2, slotsWithNone: ["strikeMiss"] });
  });
  it("keeps a name with spaces, %20 and non-ASCII characters exactly in its key", () => {
    const f = { "Creaky Gates/sub é": ["my file%20x ü.ogg"] };
    const r = proposePack({ id: "fake-pack", folders: f, table: { doorOpen: ["creaky gates"] }, slotKeys });
    expect(Object.keys(r.proposals)).toEqual(["Creaky Gates/sub é/my file%20x ü.ogg"]);
  });
  it("folder keywords match the decoded folder path", () => {
    const r = proposePack({ id: "fake-pack", folders: { "Creaky%20Gates": ["a.ogg"] }, table: { doorOpen: ["creaky gates"] }, slotKeys });
    expect(Object.keys(r.proposals)).toEqual(["Creaky%20Gates/a.ogg"]);
  });
  it("the same input twice gives an identical result, keys sorted", () => {
    const f = { "Creaky Gates": ["z.ogg", "a.ogg"] };
    const a = proposePack({ id: "fake-pack", folders: f, table, slotKeys });
    const b = proposePack({ id: "fake-pack", folders: { "Creaky Gates": ["a.ogg", "z.ogg"] }, table, slotKeys });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(Object.keys(a.proposals)).toEqual(["Creaky Gates/a.ogg", "Creaky Gates/z.ogg"]);
  });
  it("a pack with no files reports zeros and every table slot as having none", () => {
    expect(proposePack({ id: "fake-pack", folders: {}, table: { doorOpen: ["x"] }, slotKeys }).report).toEqual({ files: 0, proposed: 0, untouched: 0, slotsWithNone: ["doorOpen"] });
  });
});

describe("PACK_TABLES", () => {
  it("every entry maps real slot keys to non-empty keyword strings", () => {
    for (const [id, t] of Object.entries(PACK_TABLES)) {
      expect(typeof id).toBe("string");
      for (const [slot, words] of Object.entries(t)) {
        expect(slot in SLOT_DEFAULTS, `${id}: ${slot}`).toBe(true);
        expect(words.length).toBeGreaterThan(0);
        for (const w of words) expect(typeof w === "string" && w.trim() !== "").toBe(true);
      }
    }
  });
});
