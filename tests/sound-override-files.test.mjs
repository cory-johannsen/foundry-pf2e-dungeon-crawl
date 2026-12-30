// #4282 Task 2: the static CI gate for data/sound-overrides/. It checks every real project file (none yet: each pack's file is an
// owner-authored commit that must pass this) and, so the checker itself is proved, a made-up modules/fake-pack fixture plus negative cases.
// CI cannot check the 3 s cap (packs are not installed there): tools/audit-sound-durations.mjs --overrides does, locally.
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, MAX_POOL_SIZE, isHitSlot, isMissSlot } from "../scripts/sound-slots.mjs";
import { validateSoundMap } from "../scripts/sound-pack-maps.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "data", "sound-overrides");
const FIXTURE_DIR = join(ROOT, "tests", "fixtures", "sound-overrides");
const SAFE_ID = /^[A-Za-z0-9._-]+$/;
const decoded = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
const hasExtension = (p) => /\.[A-Za-z0-9]{1,5}$/.test(p.split("/").pop() ?? "");

/** The file names in `data/sound-overrides/` that are project files (everything `*.json` but the index). */
const overrideNames = (names) => names.filter((n) => n.endsWith(".json") && n !== "index.json");

/** Problems (strings) of one project file, `name` = its file name (`<module id>.json`). Empty = passes. */
export function checkOverrideFile(name, raw) {
  const problems = [];
  const id = name.replace(/\.json$/, "");
  if (!name.endsWith(".json") || !SAFE_ID.test(id) || id === "." || id === "..") return [`${name}: the file name is not <safe module id>.json`];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [`${name}: not an object`];
  for (const key of Object.keys(raw)) if (!["version", "slots", "unmapped"].includes(key)) problems.push(`${name}: unknown top-level key "${key}"`);
  if (raw.version !== 1) problems.push(`${name}: version must be 1`);
  if (!raw.slots || typeof raw.slots !== "object" || Array.isArray(raw.slots)) return [...problems, `${name}: slots must be an object`];
  const hitFiles = new Map();
  const missFiles = new Map();
  for (const [slot, list] of Object.entries(raw.slots)) {
    if (!(slot in SLOT_DEFAULTS)) problems.push(`${name}: "${slot}" is not a slot key`);
    if (!Array.isArray(list) || !list.length) {
      problems.push(`${name}: slot "${slot}" must be a non-empty list`);
      continue;
    }
    if (list.length > MAX_POOL_SIZE) problems.push(`${name}: slot "${slot}" lists ${list.length} entries, more than ${MAX_POOL_SIZE}`);
    for (const entry of list) {
      if (typeof entry !== "string" || !entry) {
        problems.push(`${name}: slot "${slot}" has a non-string entry`);
        continue;
      }
      if (entry.startsWith("modules/") || entry.startsWith("/")) problems.push(`${name}: slot "${slot}" entry "${entry}" must be relative to modules/${id}/`);
      if (entry.includes("..") || entry.includes("\\") || entry.includes("//") || entry.includes(":")) problems.push(`${name}: slot "${slot}" entry "${entry}" is not a safe relative path`);
      if (hasExtension(entry)) {
        const bucket = isHitSlot(slot) ? hitFiles : isMissSlot(slot) ? missFiles : null;
        if (bucket && !bucket.has(decoded(entry))) bucket.set(decoded(entry), slot);
      }
    }
  }
  for (const [path, miss] of missFiles) if (hitFiles.has(path)) problems.push(`${name}: "${path}" is on hit slot "${hitFiles.get(path)}" and miss slot "${miss}"`);
  if (raw.unmapped !== undefined) {
    if (!raw.unmapped || typeof raw.unmapped !== "object" || Array.isArray(raw.unmapped)) problems.push(`${name}: unmapped must be an object`);
    else {
      for (const [slot, reason] of Object.entries(raw.unmapped)) {
        if (!(slot in SLOT_DEFAULTS)) problems.push(`${name}: unmapped "${slot}" is not a slot key`);
        if (typeof reason !== "string" || !reason.trim()) problems.push(`${name}: unmapped "${slot}" needs a one-line reason`);
        if (slot in raw.slots) problems.push(`${name}: "${slot}" is both mapped and unmapped`);
      }
    }
  }
  // What the loader would do with it: nothing may be dropped (the loader's own validator, with the pack's prefix allowed for the call).
  if (!problems.length) {
    const prefix = `modules/${id}/`;
    const had = ALLOWED_PREFIXES.includes(prefix);
    if (!had) ALLOWED_PREFIXES.push(prefix);
    try {
      const checked = validateSoundMap(raw, id);
      for (const p of checked.problems) problems.push(`${name}: the loader would drop: ${p}`);
    } finally {
      if (!had) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(prefix), 1);
    }
  }
  return problems;
}

/** Problems of the index against the folder's file names. Empty = passes. */
export function checkIndex(index, names) {
  const problems = [];
  if (!index || typeof index !== "object" || Array.isArray(index) || index.version !== 1 || !Array.isArray(index.modules)) return ["index.json must be { version: 1, modules: [...] }"];
  const listed = index.modules;
  for (const id of listed) if (typeof id !== "string" || !SAFE_ID.test(id) || id === "." || id === "..") problems.push(`index.json: ${JSON.stringify(id)} is not a safe module id`);
  if (new Set(listed).size !== listed.length) problems.push("index.json: duplicate module id");
  if (JSON.stringify(listed) !== JSON.stringify([...listed].sort())) problems.push("index.json: modules must be sorted");
  const files = overrideNames(names).map((n) => n.replace(/\.json$/, ""));
  for (const id of files) if (!listed.includes(id)) problems.push(`index.json: missing "${id}" (it has a file)`);
  for (const id of listed) if (!files.includes(id)) problems.push(`index.json: lists "${id}" with no file`);
  return problems;
}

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
