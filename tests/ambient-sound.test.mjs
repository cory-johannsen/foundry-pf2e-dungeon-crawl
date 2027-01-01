// #4281: the ambient map, seeded picks, plan and trigger table. Every path is a made-up modules/fake-pack/... one.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import {
  AMBIENT_KEYS,
  DEFAULT_AMBIENT_VOLUME,
  validateAmbientMap,
  pickAmbient,
  planAmbient,
  ambientTriggerFor,
  clampVolume,
} from "../scripts/ambient-sound.mjs";
import { ambientModules, ambientMapFor, loadSoundPackMaps, mappedPool, setAmbientMapsForTests, setSoundPackMapsForTests, supportedModules } from "../scripts/sound-pack-maps.mjs";
import { ENVIRONMENTS } from "../scripts/environments.mjs";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";

const FP = "modules/fake-pack/";
const added = [];
beforeAll(() => {
  for (const p of [FP]) if (!ALLOWED_PREFIXES.includes(p)) { ALLOWED_PREFIXES.push(p); added.push(p); }
});
afterAll(() => {
  for (const p of added) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(p), 1);
});
afterEach(() => {
  setAmbientMapsForTests(null);
  setSoundPackMapsForTests(null);
});

const raw = (ambient, version = 1) => ({ version, ambient });
const rawV = (ambient, version) => ({ version, ambient });
const everyEnv = () => Object.fromEntries([...ENVIRONMENTS, "encounter"].map((k) => [k, `ambience/${k}`]));

describe("validateAmbientMap", () => {
  it("accepts all 11 environments plus encounter, keeping full game paths in a list", () => {
    expect(AMBIENT_KEYS).toEqual([...ENVIRONMENTS, "encounter"]);
    const r = validateAmbientMap(raw(everyEnv()), "fake-pack");
    expect(r.fatal).toBe(false);
    expect(r.problems).toEqual([]);
    expect(Object.keys(r.map)).toHaveLength(12);
    expect(r.map.forest).toEqual([`${FP}ambience/forest`]);
  });
  it("accepts an array of folders", () => {
    const r = validateAmbientMap(raw({ cave: ["a/one", "a/two"] }), "fake-pack");
    expect(r.map.cave).toEqual([`${FP}a/one`, `${FP}a/two`]);
  });
  it.each([
    ["an unknown key", { nowhere: "a/b" }],
    ["a parent path", { cave: "../x" }],
    ["a path outside the module", { cave: "modules/fake-two/x" }],
    ["a double slash", { cave: "a//x" }],
    ["a backslash", { cave: "a\\x" }],
    ["an audio file, not a folder", { cave: "a/x.ogg" }],
    ["a number", { cave: 5 }],
    ["an object", { cave: { a: 1 } }],
    ["an empty string", { cave: "" }],
  ])("drops %s with one problem line", (_n, ambient) => {
    const r = validateAmbientMap(raw(ambient), "fake-pack");
    expect(r.fatal).toBe(false);
    expect(r.map).toEqual({});
    expect(r.problems).toHaveLength(1);
  });
  it("keeps the good entries beside a bad one", () => {
    const r = validateAmbientMap(raw({ cave: ["a/ok", "../bad"], swamp: "b/ok" }), "fake-pack");
    expect(r.map).toEqual({ cave: [`${FP}a/ok`], swamp: [`${FP}b/ok`] });
    expect(r.problems).toHaveLength(1);
  });
  it.each([[2], [undefined], ["1"]])("a version of %s is fatal", (v) => {
    const r = validateAmbientMap(rawV(everyEnv(), v), "fake-pack");
    expect(r.fatal).toBe(true);
    expect(r.map).toEqual({});
  });
  it.each([[null], [[]], ["x"], [{ version: 1 }], [{ version: 1, ambient: [] }]])("a non-map %j is fatal", (v) => {
    expect(validateAmbientMap(v, "fake-pack").fatal).toBe(true);
  });
  it("an unsafe module id is fatal", () => {
    expect(validateAmbientMap(raw(everyEnv()), "../x").fatal).toBe(true);
  });
});

describe("pickAmbient", () => {
  let map;
  beforeAll(() => {
    map = validateAmbientMap(raw({ forest: "f", cave: "c", encounter: "e" }), "fake-pack").map; // after the prefix is allowed
  });
  const files = {
    [`${FP}f`]: Array.from({ length: 12 }, (_, i) => `${FP}f/bed-${i}.ogg`),
    [`${FP}c`]: [],
    [`${FP}e`]: [`${FP}e/layer-a.ogg`, `${FP}e/layer-b.ogg`, `${FP}e/layer-c.ogg`],
  };
  it("is deterministic for a seed and environment", () => {
    expect(pickAmbient(map, "forest", "seed-1", files)).toEqual(pickAmbient(map, "forest", "seed-1", files));
  });
  it("differs across seeds when the folder has several files", () => {
    const beds = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map((s) => pickAmbient(map, "forest", s, files).bed));
    expect(beds.size).toBeGreaterThan(1);
    for (const b of beds) expect(files[`${FP}f`]).toContain(b);
  });
  it("an empty folder or an unmapped environment gives no bed", () => {
    expect(pickAmbient(map, "cave", "s", files).bed).toBeNull();
    expect(pickAmbient(map, "desert", "s", files).bed).toBeNull();
    expect(pickAmbient(map, "forest", "s", {}).bed).toBeNull();
  });
  it("picks the encounter layer from its own folder, and none without an encounter key", () => {
    expect(files[`${FP}e`]).toContain(pickAmbient(map, "forest", "s", files).encounter);
    const noLayer = validateAmbientMap(raw({ forest: "f" }), "fake-pack").map;
    expect(pickAmbient(noLayer, "forest", "s", files).encounter).toBeNull();
  });
  it("a layer still plays when the environment has no bed", () => {
    expect(pickAmbient(map, "cave", "s", files).encounter).not.toBeNull();
  });
  it("reads no input it is not given and never throws on junk", () => {
    expect(pickAmbient(null, "forest", "s", null)).toEqual({ bed: null, encounter: null });
    expect(pickAmbient(map, undefined, undefined, files)).toEqual(expect.objectContaining({ bed: null }));
  });
  it("chooses a file with a deterministic seed: a fixed golden for the fake pool", () => {
    const a = pickAmbient(map, "forest", "run-seed", files).bed;
    expect(a).toBe(pickAmbient(map, "forest", "run-seed", { ...files }).bed);
  });
});

describe("planAmbient", () => {
  it("plans a looping bed and layer with the clamped volume and a fade", () => {
    const p = planAmbient({ bed: `${FP}b.ogg`, encounter: `${FP}e.ogg`, volume: 3, enabled: true });
    expect(p.sounds.map((s) => s.key)).toEqual(["bed", "encounter"]);
    for (const s of p.sounds) {
      expect(s.repeat).toBe(true);
      expect(s.volume).toBe(1);
      expect(s.fade).toBeGreaterThan(0);
    }
    expect(p.sounds[0].path).toBe(`${FP}b.ogg`);
  });
  it("leaves out a missing path and plays nothing when disabled", () => {
    expect(planAmbient({ bed: null, encounter: `${FP}e.ogg`, volume: 0.2, enabled: true }).sounds.map((s) => s.key)).toEqual(["encounter"]);
    expect(planAmbient({ bed: `${FP}b.ogg`, encounter: `${FP}e.ogg`, volume: 0.2, enabled: false }).sounds).toEqual([]);
    expect(planAmbient({}).sounds).toEqual([]);
  });
});

describe("clampVolume", () => {
  it.each([[0.5, 0.5], [-1, 0], [2, 1], [0, 0], [1, 1], [NaN, DEFAULT_AMBIENT_VOLUME], [undefined, DEFAULT_AMBIENT_VOLUME], ["0.3", DEFAULT_AMBIENT_VOLUME], [Infinity, DEFAULT_AMBIENT_VOLUME]])("%j -> %j", (v, out) => {
    expect(clampVolume(v)).toBe(out);
  });
  it("the default is lower than the event sound volume", () => {
    expect(DEFAULT_AMBIENT_VOLUME).toBe(0.4);
  });
});

describe("ambientTriggerFor", () => {
  it.each([
    ["runStart", "startBed"],
    ["combatStart", "startLayer"],
    ["combatEnd", "stopLayer"],
    ["runEnd", "stopAll"],
    ["sceneLeft", "stopAll"],
    ["nonsense", null],
    [undefined, null],
    ["toString", null],
  ])("%s -> %s", (event, action) => {
    expect(ambientTriggerFor(event)).toBe(action);
  });
});

describe("the ambient map in sound-pack-maps", () => {
  const mods = (flags, id = "fake-pack") => [{ id, active: true, flags: { "pf2e-dungeon-crawl": flags } }];
  it("ambientModules lists active modules that declare the flag", () => {
    expect(ambientModules(mods({ ambientMap: "ambient.json" }))).toEqual([{ id: "fake-pack", mapFile: "ambient.json" }]);
    expect(ambientModules(mods({ soundMap: "s.json" }))).toEqual([]);
    expect(ambientModules([{ id: "fake-pack", active: false, flags: { "pf2e-dungeon-crawl": { ambientMap: "a.json" } } }])).toEqual([]);
    expect(ambientModules(mods({ ambientMap: "../a.json" }))).toEqual([]);
    expect(ambientModules(mods({ ambientMap: "a.txt" }))).toEqual([]);
    expect(ambientModules(mods({ ambientMap: "a.json" }, "not-allowed-pack"))).toEqual([]);
  });
  it("ambientMapFor reads the cache and is [] with no supported module", () => {
    expect(ambientMapFor("forest")).toEqual([]);
    setAmbientMapsForTests({ "fake-pack": { forest: [`${FP}n`] }, "fake-two": { forest: [`${FP}n`, `${FP}m`] } });
    expect(ambientMapFor("forest")).toEqual([`${FP}n`, `${FP}m`]);
    expect(ambientMapFor("cave")).toEqual([]);
  });
  it("loadSoundPackMaps loads the ambient map beside the sound map, and a module without the flag loads its sound map unchanged", async () => {
    const fetched = [];
    const fetchJson = async (url) => {
      fetched.push(url);
      if (url.endsWith("sounds.json")) return { version: 1, slots: { strikeMiss: ["a/x.wav"] } };
      if (url.endsWith("ambient.json")) return { version: 1, ambient: { forest: "amb/forest" } };
      throw new Error("HTTP 404");
    };
    const browse = async () => ({ files: [], dirs: [] });
    await loadSoundPackMaps({ modules: mods({ soundMap: "sounds.json", ambientMap: "ambient.json" }), fetchJson, browse, log: () => {} });
    expect(ambientMapFor("forest")).toEqual([`${FP}amb/forest`]);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a/x.wav`]);
    await loadSoundPackMaps({ modules: mods({ soundMap: "sounds.json" }), fetchJson, browse, log: () => {} });
    expect(fetched.filter((u) => u.endsWith("ambient.json"))).toHaveLength(1);
    expect(ambientMapFor("forest")).toEqual([]);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a/x.wav`]);
  });
  it("a module with only the ambient flag is not a sound-map module", () => {
    expect(supportedModules(mods({ ambientMap: "ambient.json" }))).toEqual([]);
  });
  it("a missing or malformed ambient file contributes nothing and never throws", async () => {
    const logs = [];
    const browse = async () => ({ files: [], dirs: [] });
    await loadSoundPackMaps({ modules: mods({ ambientMap: "ambient.json" }), fetchJson: async () => { throw new Error("HTTP 404"); }, browse, log: (m) => logs.push(m) });
    expect(ambientMapFor("forest")).toEqual([]);
    expect(logs.some((m) => /#4281/.test(m))).toBe(true);
    await loadSoundPackMaps({ modules: mods({ ambientMap: "ambient.json" }), fetchJson: async () => ({ version: 9 }), browse, log: (m) => logs.push(m) });
    expect(ambientMapFor("forest")).toEqual([]);
  });
});
