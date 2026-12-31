// #4403 Task 4: the pure exporter and its gate. Made-up pack (fake-pack), made-up file names; durations are injected.
import { describe, it, expect } from "vitest";
import { buildOverrideFile } from "../tools/lib/sound-override-export.mjs";
import { overrideCoverage } from "../tools/lib/sound-duration-audit.mjs";
import { SLOT_DEFAULTS } from "../scripts/sound-slots.mjs";
import { checkOverrideFile } from "./helpers/override-file-check.mjs";

const slotKeys = Object.keys(SLOT_DEFAULTS);
const M = "modules/fake-pack";
const lengths = new Map();
const durationOf = (p) => (lengths.has(p) ? lengths.get(p) : 1);
const build = (tags, extra = {}) => buildOverrideFile({ id: "fake-pack", tags, slotKeys, durationOf, ...extra });

describe("buildOverrideFile", () => {
  it("builds the sorted file: slots by key, paths sorted, every other slot unmapped 'left to the shortlist', and it passes the static CI rules", () => {
    const { file, problems, coverage } = build({ "z/two.wav": ["strikeHitSlashing"], "a/one.wav": ["strikeHitSlashing"], "m/miss.wav": ["strikeMiss"] });
    expect(problems).toEqual([]);
    expect(Object.keys(file.slots)).toEqual(["strikeHitSlashing", "strikeMiss"]);
    expect(file.slots.strikeHitSlashing).toEqual(["a/one.wav", "z/two.wav"]);
    expect(file.slots.strikeMiss).toEqual(["m/miss.wav"]);
    expect(file.unmapped.doorOpen).toBe("left to the shortlist");
    expect(Object.keys(file.unmapped)).toHaveLength(slotKeys.length - 2);
    expect(file.version).toBe(1);
    expect(coverage).toEqual(overrideCoverage({ id: "fake-pack", raw: file, slotKeys }));
    expect(coverage.mapped).toBe(2);
  });
  it("free tags are ignored and a file with only free tags maps nothing", () => {
    const { file, problems } = build({ "a/one.wav": ["hit", "miss", "impact", "ambient"], "a/two.wav": ["doorOpen", "hit"] });
    expect(problems).toEqual([]);
    expect(file.slots).toEqual({ doorOpen: ["a/two.wav"] });
  });
  it("a tag that is neither a slot key nor a free tag (a typo) refuses and names the tag and the file", () => {
    const { file, problems } = build({ "a/one.wav": ["strikeMis"] });
    expect(file).toBeNull();
    expect(problems).toEqual(['unknown tag "strikeMis" on a/one.wav (not a slot key or a free tag)']);
  });
  it("a file over 4 s refuses and names its seconds; exactly 4 s passes", () => {
    lengths.set(`${M}/a/long.wav`, 5);
    lengths.set(`${M}/a/edge.wav`, 4);
    lengths.set(`${M}/a/mid.wav`, 3.5);
    const long = build({ "a/long.wav": ["strikeMiss"] });
    expect(long.file).toBeNull();
    expect(long.problems[0]).toMatch(/strikeMiss.*a\/long\.wav.*5\.00 s/);
    expect(long.problems[0]).toMatch(/^over 4 s: strikeMiss: /);
    expect(build({ "a/mid.wav": ["strikeMiss"] }).problems).toEqual([]);
    expect(build({ "a/edge.wav": ["strikeMiss"] }).problems).toEqual([]);
    lengths.clear();
  });
  it("a file whose length cannot be read refuses as an unreadable length", () => {
    lengths.set(`${M}/a/junk.wav`, null);
    const r = build({ "a/junk.wav": ["strikeMiss"] });
    expect(r.file).toBeNull();
    expect(r.problems[0]).toMatch(/unreadable length.*strikeMiss.*a\/junk\.wav/);
    lengths.clear();
  });
  it("one file on a hit slot and a miss slot refuses naming both slots", () => {
    const r = build({ "a/one.wav": ["strikeMiss", "strikeHitSlashing"] });
    expect(r.file).toBeNull();
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/a\/one\.wav is on hit slot strikeHitSlashing and miss slot strikeMiss/);
  });
  it("names with spaces, %20 and non-ASCII characters keep their exact relative paths", () => {
    const rel = "Sub Dir é/my file%20x ü.wav";
    const { file, problems } = build({ [rel]: ["doorOpen"] });
    expect(problems).toEqual([]);
    expect(file.slots.doorOpen).toEqual([rel]);
  });
  it("durationOf is asked with the game path modules/<id>/<rel>", () => {
    const seen = [];
    build({ "a/one.wav": ["doorOpen"] }, { durationOf: (p) => (seen.push(p), 1) });
    expect(seen).toEqual([`${M}/a/one.wav`]);
  });
  it("a pool over the module's pool size refuses", () => {
    const tags = {};
    for (let i = 0; i < 41; i++) tags[`a/f${i}.wav`] = ["doorOpen"];
    const r = build(tags);
    expect(r.file).toBeNull();
    expect(r.problems[0]).toMatch(/doorOpen.*41.*40/);
  });
  it("the same tags in any key order give the identical file", () => {
    const a = build({ "b.wav": ["doorOpen"], "a.wav": ["doorOpen", "heal"] });
    const b = build({ "a.wav": ["heal", "doorOpen"], "b.wav": ["doorOpen"] });
    expect(JSON.stringify(a.file)).toBe(JSON.stringify(b.file));
  });
  it("no tags at all builds an all-unmapped file that still passes the static rules", () => {
    const { file, problems } = build({});
    expect(problems).toEqual([]);
    expect(file.slots).toEqual({});
    expect(checkOverrideFile("fake-pack.json", file)).toEqual([]);
  });
  it("what it builds passes the static CI rules", () => {
    const { file } = build({ "d/open.wav": ["doorOpen"], "s/miss.wav": ["strikeMiss"] });
    expect(checkOverrideFile("fake-pack.json", file)).toEqual([]);
  });
});
