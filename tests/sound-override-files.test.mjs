// #4282 Task 2: the static CI gate for data/sound-overrides/. It checks every real project file (none yet: each pack's file is an
// owner-authored commit that must pass this) and, so the checker itself is proved, a made-up modules/fake-pack fixture plus negative cases.
// CI cannot check the 4 s cap (packs are not installed there): tools/audit-sound-durations.mjs --overrides does, locally.
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, MAX_POOL_SIZE, isHitSlot, isMissSlot } from "../scripts/sound-slots.mjs";
import { validateSoundMap } from "../scripts/sound-pack-maps.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "data", "sound-overrides");
const FIXTURE_DIR = join(ROOT, "tests", "fixtures", "sound-overrides");
import { SAFE_ID, overrideNames, checkOverrideFile, checkIndex } from "./helpers/override-file-check.mjs";
export { checkOverrideFile, checkIndex };

describe("the real data/sound-overrides/ folder", () => {
  const names = readdirSync(DIR);
  it("index.json equals the folder's *.json names minus index.json, sorted, with no duplicate", () => {
    expect(names).toContain("index.json");
    expect(checkIndex(JSON.parse(readFileSync(join(DIR, "index.json"), "utf8")), names)).toEqual([]);
  });
  it.each(overrideNames(names))("%s passes every static rule", (name) => {
    expect(checkOverrideFile(name, JSON.parse(readFileSync(join(DIR, name), "utf8")))).toEqual([]);
  });
  it("holds only json files (the index and the pack files)", () => {
    expect(names.filter((n) => !n.endsWith(".json"))).toEqual([]);
  });
});

describe("the checker, on the made-up fake-pack fixture", () => {
  const fixture = JSON.parse(readFileSync(join(FIXTURE_DIR, "fake-pack.json"), "utf8"));
  it("passes the fixture", () => {
    expect(checkOverrideFile("fake-pack.json", fixture)).toEqual([]);
  });
  it("leaves ALLOWED_PREFIXES as it found it", () => {
    const before = [...ALLOWED_PREFIXES];
    expect(checkOverrideFile("leak-probe.json", fixture)).toEqual([]); // an id no earlier test used, so a leak cannot hide behind one
    expect(ALLOWED_PREFIXES).toEqual(before);
  });
  it("accepts a file with no unmapped block", () => {
    const { unmapped: _u, ...bare } = fixture;
    expect(checkOverrideFile("fake-pack.json", bare)).toEqual([]);
  });
  const bad = (patch) => ({ ...fixture, ...patch });
  it.each([
    ["an unsafe file name", "bad name.json", fixture, /file name/],
    ["a non-json file name", "fake-pack.txt", fixture, /file name/],
    ["a non-object", "fake-pack.json", [], /not an object/],
    ["a wrong version", "fake-pack.json", bad({ version: 2 }), /version must be 1/],
    ["a typo'd top-level key", "fake-pack.json", bad({ unmaped: {} }), /unknown top-level key "unmaped"/],
    ["slots not an object", "fake-pack.json", bad({ slots: [] }), /slots must be an object/],
    ["an unknown slot key", "fake-pack.json", bad({ slots: { noSuchSlot: ["a.wav"] } }), /"noSuchSlot" is not a slot key/],
    ["an empty list", "fake-pack.json", bad({ slots: { strikeMiss: [] } }), /non-empty list/],
    ["a non-list", "fake-pack.json", bad({ slots: { strikeMiss: "a.wav" } }), /non-empty list/],
    ["a non-string entry", "fake-pack.json", bad({ slots: { strikeMiss: [4] } }), /non-string entry/],
    ["an absolute game path", "fake-pack.json", bad({ slots: { strikeMiss: ["modules/fake-pack/a.wav"] } }), /must be relative/],
    ["a parent path", "fake-pack.json", bad({ slots: { strikeMiss: ["../a.wav"] } }), /not a safe relative path/],
    ["a backslash", "fake-pack.json", bad({ slots: { strikeMiss: ["a\\b.wav"] } }), /not a safe relative path/],
    ["a double slash", "fake-pack.json", bad({ slots: { strikeMiss: ["a//b.wav"] } }), /not a safe relative path/],
    ["a bad extension", "fake-pack.json", bad({ slots: { strikeMiss: ["a.txt"] } }), /the loader would drop/],
    ["too many entries", "fake-pack.json", bad({ slots: { strikeMiss: Array.from({ length: MAX_POOL_SIZE + 1 }, (_v, i) => `s/${i}.wav`) } }), /more than 40/],
    ["a sound on a hit slot and a miss slot", "fake-pack.json", bad({ slots: { strikeMiss: ["s/x.wav"], strikeHitSlashing: ["s/x.wav"] } }), /on hit slot "strikeHitSlashing" and miss slot "strikeMiss"/],
    ["the same sound percent-encoded on both sides", "fake-pack.json", bad({ slots: { strikeMiss: ["s/a%20b.wav"], strikeHitSlashing: ["s/a b.wav"] } }), /hit slot/],
    ["unmapped not an object", "fake-pack.json", bad({ unmapped: [] }), /unmapped must be an object/],
    ["an unmapped key that is no slot", "fake-pack.json", bad({ unmapped: { nope: "why" } }), /unmapped "nope" is not a slot key/],
    ["an unmapped reason that is empty", "fake-pack.json", bad({ unmapped: { doorLock: "  " } }), /needs a one-line reason/],
    ["a slot both mapped and unmapped", "fake-pack.json", bad({ unmapped: { doorOpen: "why" } }), /both mapped and unmapped/],
  ])("fails %s with a clear message", (_n, name, raw, message) => {
    const problems = checkOverrideFile(name, raw);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join("\n")).toMatch(message);
  });
  it("a folder entry (no extension) passes and is not counted as a file on both sides", () => {
    expect(checkOverrideFile("fake-pack.json", bad({ slots: { strikeMiss: ["s/folder"], strikeHitSlashing: ["s/folder"] } }))).toEqual([]);
  });
  it("two miss slots may share a sound; two hit slots may share a sound", () => {
    expect(checkOverrideFile("fake-pack.json", bad({ slots: { strikeMiss: ["s/x.wav"], spellMissFire: ["s/x.wav"], strikeHitSlashing: ["s/y.wav"], strikeHitPiercing: ["s/y.wav"] } }))).toEqual([]);
  });
});

describe("the index check, on made-up folder listings", () => {
  const ok = { version: 1, modules: ["fake-pack", "fake-two"] };
  const names = ["fake-pack.json", "fake-two.json", "index.json"];
  it("passes an index equal to the folder", () => {
    expect(checkIndex(ok, names)).toEqual([]);
    expect(checkIndex({ version: 1, modules: [] }, ["index.json"])).toEqual([]);
  });
  it("names the missing id and the extra id", () => {
    expect(checkIndex({ version: 1, modules: ["fake-pack"] }, names)).toEqual(['index.json: missing "fake-two" (it has a file)']);
    expect(checkIndex(ok, ["fake-pack.json", "index.json"])).toEqual(['index.json: lists "fake-two" with no file']);
  });
  it("fails an unsorted list, a duplicate and an unsafe id", () => {
    expect(checkIndex({ version: 1, modules: ["fake-two", "fake-pack"] }, names).join()).toMatch(/sorted/);
    expect(checkIndex({ version: 1, modules: ["fake-pack", "fake-pack", "fake-two"] }, names).join()).toMatch(/duplicate/);
    expect(checkIndex({ version: 1, modules: ["a/b"] }, ["index.json"]).join()).toMatch(/not a safe module id/);
  });
  it("fails a malformed index", () => {
    for (const raw of [null, [], { modules: [] }, { version: 2, modules: [] }, { version: 1, modules: "x" }]) expect(checkIndex(raw, names)).toHaveLength(1);
  });
  it("ignores non-json names and index.json when counting files", () => {
    expect(checkIndex({ version: 1, modules: [] }, ["index.json", "notes.txt"])).toEqual([]);
  });
});
