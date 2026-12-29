// #4172: a supported sound module's map (validate, expand, load, pool). Every path is a made-up modules/fake-pack/... one.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import {
  validateSoundMap,
  collectFiles,
  expandSoundMap,
  supportedModules,
  loadSoundPackMaps,
  mappedPool,
  mappedSourceOf,
  effectivePool,
  setSoundPackMapsForTests,
} from "../scripts/sound-pack-maps.mjs";
import { ALLOWED_PREFIXES, MAX_POOL_SIZE, MAX_CANDIDATES_PER_FOLDER, MAX_BROWSE_DEPTH } from "../scripts/sound-slots.mjs";

const FP = "modules/fake-pack/";
const added = [];
beforeAll(() => {
  for (const p of [FP, "modules/fake-two/"]) if (!ALLOWED_PREFIXES.includes(p)) { ALLOWED_PREFIXES.push(p); added.push(p); }
});
afterAll(() => {
  for (const p of added) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(p), 1);
});
afterEach(() => setSoundPackMapsForTests(null));

const map = (slots, version = 1) => ({ version, slots });

describe("validateSoundMap", () => {
  it("keeps full game paths for files and folders", () => {
    const r = validateSoundMap(map({ strikeMiss: ["a/one.wav", "a/folder"], doorOpen: ["two.ogg"] }), "fake-pack");
    expect(r.fatal).toBe(false);
    expect(r.problems).toEqual([]);
    expect(r.slots).toEqual({ strikeMiss: [`${FP}a/one.wav`, `${FP}a/folder`], doorOpen: [`${FP}two.ogg`] });
  });
  it.each([
    ["an unknown slot", { noSuchSlot: ["a.wav"] }],
    ["a parent path", { strikeMiss: ["../x.wav"] }],
    ["a path outside the module", { strikeMiss: ["modules/fake-two/x.wav"] }],
    ["a double slash", { strikeMiss: ["a//x.wav"] }],
    ["a backslash", { strikeMiss: ["a\\x.wav"] }],
    ["a bad extension", { strikeMiss: ["x.txt"] }],
    ["a non-list value", { strikeMiss: "a.wav" }],
    ["a non-string entry", { strikeMiss: [42] }],
  ])("drops %s with one problem line and keeps the rest", (_n, bad) => {
    const r = validateSoundMap(map({ ...bad, doorOpen: ["keep.wav"] }), "fake-pack");
    expect(r.fatal).toBe(false);
    expect(r.problems).toHaveLength(1);
    expect(r.slots).toEqual({ doorOpen: [`${FP}keep.wav`] });
  });
  it("a wrong version, a string, an array, null and a non-object slots are fatal with no slots", () => {
    for (const raw of [map({ strikeMiss: ["a.wav"] }, 2), "x", [], null, { version: 1, slots: [] }, { version: 1 }]) {
      const r = validateSoundMap(raw, "fake-pack");
      expect(r.fatal, JSON.stringify(raw)).toBe(true);
      expect(r.slots).toEqual({});
      expect(r.problems.length).toBeGreaterThan(0);
    }
  });
  it("an unsafe module id yields nothing", () => {
    expect(validateSoundMap(map({ strikeMiss: ["a.wav"] }), "../evil").fatal).toBe(true);
  });
});

const tree = (t) => async (f) => {
  if (!(f in t)) throw new Error("no such folder");
  return t[f];
};

describe("collectFiles", () => {
  it("files directly in the folder win and sub-folders are not read", async () => {
    const browse = vi.fn(tree({ [`${FP}f`]: { files: [`${FP}f/a.wav`], dirs: [`${FP}f/sub`] } }));
    expect(await collectFiles(`${FP}f`, browse)).toEqual([`${FP}f/a.wav`]);
    expect(browse).toHaveBeenCalledTimes(1);
  });
  it("a folder with only sub-folders descends, up to MAX_BROWSE_DEPTH", async () => {
    const dirAt = (n) => `${FP}f${"/d".repeat(n)}`;
    const browse = async (f) => {
      const n = (f.slice(`${FP}f`.length).match(/\/d/g) ?? []).length;
      return { files: n === MAX_BROWSE_DEPTH ? [`${f}/deep.wav`] : [], dirs: [dirAt(n + 1)] };
    };
    expect(await collectFiles(`${FP}f`, browse)).toEqual([`${dirAt(MAX_BROWSE_DEPTH)}/deep.wav`]);
    const tooDeep = async (f) => {
      const n = (f.slice(`${FP}f`.length).match(/\/d/g) ?? []).length;
      return { files: n === MAX_BROWSE_DEPTH + 1 ? [`${f}/toodeep.wav`] : [], dirs: [dirAt(n + 1)] };
    };
    expect(await collectFiles(`${FP}f`, tooDeep)).toEqual([]);
  });
  it("caps each folder at MAX_CANDIDATES_PER_FOLDER and drops disallowed names", async () => {
    const files = [...Array.from({ length: MAX_CANDIDATES_PER_FOLDER + 20 }, (_, i) => `${FP}f/n${i}.wav`), "modules/evil/x.wav", `${FP}f/../y.wav`];
    const out = await collectFiles(`${FP}f`, async () => ({ files, dirs: [] }));
    expect(out).toHaveLength(MAX_CANDIDATES_PER_FOLDER);
    expect(out.every((p) => p.startsWith(FP) && !p.includes(".."))).toBe(true);
  });
  it("a failing sub-folder is skipped, a failing first listing throws", async () => {
    const browse = tree({ [`${FP}f`]: { files: [], dirs: [`${FP}f/bad`, `${FP}f/ok`] }, [`${FP}f/ok`]: { files: [`${FP}f/ok/z.wav`], dirs: [] } });
    expect(await collectFiles(`${FP}f`, browse)).toEqual([`${FP}f/ok/z.wav`]);
    await expect(collectFiles(`${FP}missing`, browse)).rejects.toThrow();
  });
});

describe("expandSoundMap", () => {
  it("a folder entry becomes its files, a file entry stays", async () => {
    const browse = tree({ [`${FP}f`]: { files: [`${FP}f/a.wav`, `${FP}f/b.wav`], dirs: [] } });
    const r = await expandSoundMap({ strikeMiss: [`${FP}f`, `${FP}single.wav`] }, browse);
    expect(r.slots.strikeMiss).toEqual([`${FP}f/a.wav`, `${FP}f/b.wav`, `${FP}single.wav`]);
    expect(r.problems).toEqual([]);
  });
  it("the same file by an encoded and a plain name appears once", async () => {
    const browse = tree({ [`${FP}f`]: { files: [`${FP}f/a%20b.wav`], dirs: [] } });
    const r = await expandSoundMap({ strikeMiss: [`${FP}f`, `${FP}f/a b.wav`] }, browse);
    expect(r.slots.strikeMiss).toEqual([`${FP}f/a%20b.wav`]);
  });
  it("keeps the first MAX_POOL_SIZE in file order with a problem line", async () => {
    const files = Array.from({ length: MAX_POOL_SIZE + 10 }, (_, i) => `${FP}f/n${String(i).padStart(2, "0")}.wav`);
    const r = await expandSoundMap({ strikeMiss: [`${FP}f`] }, async () => ({ files, dirs: [] }));
    expect(r.slots.strikeMiss).toEqual(files.slice(0, MAX_POOL_SIZE));
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/strikeMiss/);
  });
  it("a folder that fails to list drops that entry with a problem line and keeps the others", async () => {
    const r = await expandSoundMap({ strikeMiss: [`${FP}gone`, `${FP}ok.wav`] }, tree({}));
    expect(r.slots.strikeMiss).toEqual([`${FP}ok.wav`]);
    expect(r.problems).toHaveLength(1);
  });
});

describe("supportedModules", () => {
  const live = (id, active, flags) => ({ id, active, flags });
  const mod = (id, soundMap) => live(id, true, { "pf2e-dungeon-crawl": { soundMap } });
  it("an active module with the flag and an allowed prefix is returned (plain objects and a Map of them, as the live collection is)", () => {
    expect(supportedModules([mod("fake-pack", "sound-map.json")])).toEqual([{ id: "fake-pack", mapFile: "sound-map.json" }]);
    const collection = new Map([["fake-pack", mod("fake-pack", "sound-map.json")]]);
    expect(supportedModules(collection)).toEqual([{ id: "fake-pack", mapFile: "sound-map.json" }]);
  });
  it("skips inactive, flagless, an unsafe flag value and an id outside ALLOWED_PREFIXES", () => {
    const list = [
      live("fake-pack", false, { "pf2e-dungeon-crawl": { soundMap: "sound-map.json" } }),
      live("fake-two", true, {}),
      live("fake-two", true, undefined),
      mod("fake-two", "../x.json"),
      mod("fake-two", "a//x.json"),
      mod("fake-two", "a\\x.json"),
      mod("fake-two", 7),
      mod("not-allowed", "sound-map.json"),
    ];
    expect(supportedModules(list)).toEqual([]);
  });
});

describe("loadSoundPackMaps", () => {
  const modules = (...ids) => ids.map((id) => ({ id, active: true, flags: { "pf2e-dungeon-crawl": { soundMap: "sound-map.json" } } }));
  const good = (slots) => map(slots);
  it("a good module fills the cache the pool reads", async () => {
    const fetchJson = vi.fn(async () => good({ strikeMiss: ["f"] }));
    const browse = tree({ [`${FP}f`]: { files: [`${FP}f/a.wav`], dirs: [] } });
    await loadSoundPackMaps({ modules: modules("fake-pack"), fetchJson, browse, log: vi.fn() });
    expect(fetchJson).toHaveBeenCalledWith("modules/fake-pack/sound-map.json");
    expect(mappedPool("strikeMiss")).toEqual([`${FP}f/a.wav`]);
    expect(mappedSourceOf("strikeMiss", `${FP}f/a.wav`)).toBe("fake-pack");
    expect(mappedSourceOf("strikeMiss", "modules/fake-two/z.wav")).toBeNull();
  });
  it("a rejecting fetch skips only that module and logs", async () => {
    const log = vi.fn();
    const fetchJson = async (url) => {
      if (url.includes("fake-pack")) throw new Error("HTTP 404");
      return good({ doorOpen: ["d.wav"] });
    };
    await loadSoundPackMaps({ modules: modules("fake-pack", "fake-two"), fetchJson, browse: tree({}), log });
    expect(mappedPool("doorOpen")).toEqual(["modules/fake-two/d.wav"]);
    expect(log).toHaveBeenCalled();
  });
  it("a malformed map logs its problems and contributes nothing", async () => {
    const log = vi.fn();
    await loadSoundPackMaps({ modules: modules("fake-pack"), fetchJson: async () => ({ version: 9 }), browse: tree({}), log });
    expect(mappedPool("strikeMiss")).toEqual([]);
    expect(log).toHaveBeenCalled();
  });
  it("two modules mapping one slot are unioned, de-duplicated", async () => {
    const fetchJson = async (url) => good({ strikeMiss: [url.includes("fake-pack") ? "a.wav" : "b.wav"] });
    await loadSoundPackMaps({ modules: modules("fake-pack", "fake-two"), fetchJson, browse: tree({}), log: vi.fn() });
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a.wav`, "modules/fake-two/b.wav"]);
    expect(mappedSourceOf("strikeMiss", "modules/fake-two/b.wav")).toBe("fake-two");
  });
  it("with no supported module the pool is empty, and it never rejects whatever the deps do", async () => {
    await loadSoundPackMaps({ modules: [], fetchJson: async () => ({}), browse: tree({}), log: vi.fn() });
    expect(mappedPool("strikeMiss")).toEqual([]);
    await expect(loadSoundPackMaps({ modules: null, fetchJson: null, browse: null, log: null })).resolves.toBeUndefined();
    await expect(loadSoundPackMaps({ modules: { values() { throw new Error("boom"); } } })).resolves.toBeUndefined();
  });
  it("a reload replaces the cache (a module deactivated drops out)", async () => {
    const fetchJson = async () => good({ strikeMiss: ["a.wav"] });
    await loadSoundPackMaps({ modules: modules("fake-pack"), fetchJson, browse: tree({}), log: vi.fn() });
    await loadSoundPackMaps({ modules: [], fetchJson, browse: tree({}), log: vi.fn() });
    expect(mappedPool("strikeMiss")).toEqual([]);
  });
  it("mappedPool returns a copy and an unknown slot is []", () => {
    setSoundPackMapsForTests({ "fake-pack": { strikeMiss: [`${FP}a.wav`] } });
    mappedPool("strikeMiss").push("x");
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a.wav`]);
    expect(mappedPool("noSuchSlot")).toEqual([]);
  });
});

describe("effectivePool", () => {
  it("defaults first, de-duplicated by decoded name", () => {
    expect(effectivePool(["a.ogg", "b.ogg"], [`${FP}c.wav`, "b.ogg", `${FP}d%20e.wav`, `${FP}d e.wav`])).toEqual(["a.ogg", "b.ogg", `${FP}c.wav`, `${FP}d%20e.wav`]);
  });
  it("an empty default gives only the mapped paths, both empty give []", () => {
    expect(effectivePool([], [`${FP}c.wav`])).toEqual([`${FP}c.wav`]);
    expect(effectivePool([], [])).toEqual([]);
    expect(effectivePool(undefined, undefined)).toEqual([]);
  });
});
