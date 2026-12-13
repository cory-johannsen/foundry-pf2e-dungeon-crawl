// #2474: sound tags in the game (pure). All names are made up (licence: no real
// pack file or folder name is committed); every fixture path is under
// modules/fake-pack/.
import { describe, it, expect, vi } from "vitest";
import { validateTags, tagsOfPath, taggedFilesForSlot, getSoundTags, SOUND_TAGS_SETTING } from "../scripts/sound-tags.mjs";
import { SLOT_DEFAULTS, SHORTLIST_NAME_PATTERNS } from "../scripts/sound-slots.mjs";

const fakeAllowed = (p) => typeof p === "string" && p.startsWith("modules/fake-pack/");
// On-disk shape (sound-tags.json) and the live shape (the world setting: a plain Object, JSON round-tripped).
const FILE = { version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": ["doorOpen", "hit"], "Folder B/delta four.ogg": ["doorOpen"], "Folder B/eps five.ogg": ["heal"] } } };
const LIVE = JSON.parse(JSON.stringify(FILE));

describe("licence guard", () => {
  it("every fixture path starts with modules/fake-pack/", () => {
    for (const [id, files] of Object.entries(FILE.packs)) for (const rel of Object.keys(files)) expect(`modules/${id}/${rel}`.startsWith("modules/fake-pack/")).toBe(true);
  });
});

describe("validateTags", () => {
  it("accepts the file shape, the live Object shape and {} (an unset world)", () => {
    expect(validateTags(FILE).problems).toEqual([]);
    expect(validateTags(LIVE).tags).toEqual(FILE.packs);
    expect(validateTags({})).toEqual({ tags: {}, problems: [] });
    expect(validateTags(undefined).tags).toEqual({});
  });
  it("normalizes tags (trim, dedupe, sort)", () => {
    const { tags } = validateTags({ version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": [" hit ", "doorOpen", "hit"] } } });
    expect(tags["fake-pack"]["Folder A/alpha one.ogg"]).toEqual(["doorOpen", "hit"]);
  });
  it("drops a non-array tag list with a problem and keeps the rest", () => {
    const { tags, problems } = validateTags({ version: 1, packs: { "fake-pack": { "Folder A/alpha one.ogg": "doorOpen", "Folder B/eps five.ogg": ["heal"] } } });
    expect(tags).toEqual({ "fake-pack": { "Folder B/eps five.ogg": ["heal"] } });
    expect(problems).toHaveLength(1);
  });
  it("malformed settings (array, string, Map, wrong version, bad packs) give no tags and a problem, never a throw", () => {
    for (const raw of [[], "x", 5, new Map([["packs", {}]]), { version: 2, packs: {} }, { version: 1, packs: [] }, { version: 1, packs: { "fake-pack": [] } }]) {
      const r = validateTags(raw);
      expect(r.tags).toEqual({});
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
});

describe("tagsOfPath", () => {
  it("matches the decoded game path", () => {
    expect(tagsOfPath(FILE.packs, "modules/fake-pack/Folder A/alpha one.ogg")).toEqual(["doorOpen", "hit"]);
  });
  it("matches a percent-encoded browse path against the decoded key (live FilePicker shape)", () => {
    expect(tagsOfPath(FILE.packs, "modules/fake-pack/Folder%20A/alpha%20one.ogg")).toEqual(["doorOpen", "hit"]);
  });
  it("an untagged path, a foreign module and a malformed escape give no tags and never throw", () => {
    expect(tagsOfPath(FILE.packs, "modules/fake-pack/Folder A/none.ogg")).toEqual([]);
    expect(tagsOfPath(FILE.packs, "modules/other/Folder A/alpha one.ogg")).toEqual([]);
    expect(tagsOfPath(FILE.packs, "modules/fake-pack/Folder%E0%A4%A/alpha one.ogg")).toEqual([]);
    expect(tagsOfPath(FILE.packs, undefined)).toEqual([]);
  });
});

describe("taggedFilesForSlot", () => {
  it("lists the game paths tagged with the slot key, allowed paths only", () => {
    expect(taggedFilesForSlot(FILE.packs, "doorOpen", fakeAllowed)).toEqual(["modules/fake-pack/Folder A/alpha one.ogg", "modules/fake-pack/Folder B/delta four.ogg"]);
    expect(taggedFilesForSlot(LIVE.packs, "heal", fakeAllowed)).toEqual(["modules/fake-pack/Folder B/eps five.ogg"]);
  });
  it("the real allow-list rejects a path outside the sound modules", () => {
    expect(taggedFilesForSlot(FILE.packs, "doorOpen")).toEqual([]);
  });
  it("a slot nothing is tagged for, and a free tag, give nothing", () => {
    expect(taggedFilesForSlot(FILE.packs, "condition.prone", fakeAllowed)).toEqual([]);
    expect(taggedFilesForSlot(FILE.packs, "hit", fakeAllowed)).toEqual(["modules/fake-pack/Folder A/alpha one.ogg"]); // matched by key; "hit" is not a slot so no row asks for it
  });
});

describe("getSoundTags (reads the world setting)", () => {
  const withSetting = (value, fn) => {
    const prior = globalThis.game;
    globalThis.game = { settings: { get: vi.fn((m, k) => (fn ? fn(m, k) : value)) } };
    try {
      return getSoundTags();
    } finally {
      globalThis.game = prior;
    }
  };
  it("{} is no tags; populated validates; malformed is no tags", () => {
    expect(withSetting({})).toEqual({});
    expect(withSetting(LIVE)).toEqual(FILE.packs);
    expect(withSetting("junk")).toEqual({});
  });
  it("a throwing settings read is no tags, and it reads soundTags only", () => {
    expect(withSetting(null, () => { throw new Error("unregistered"); })).toEqual({});
    const keys = [];
    withSetting({}, (m, k) => (keys.push(k), {}));
    expect(keys).toEqual([SOUND_TAGS_SETTING]);
  });
});

describe("tags never change defaults or patterns", () => {
  it("validating and querying tags leaves SLOT_DEFAULTS and SHORTLIST_NAME_PATTERNS unchanged", () => {
    const before = JSON.stringify([SLOT_DEFAULTS, Object.entries(SHORTLIST_NAME_PATTERNS).map(([k, re]) => [k, re.source, re.flags])]);
    validateTags(LIVE);
    taggedFilesForSlot(LIVE.packs, "doorOpen", fakeAllowed);
    tagsOfPath(LIVE.packs, "modules/fake-pack/Folder A/alpha one.ogg");
    expect(JSON.stringify([SLOT_DEFAULTS, Object.entries(SHORTLIST_NAME_PATTERNS).map(([k, re]) => [k, re.source, re.flags])])).toBe(before);
  });
});
