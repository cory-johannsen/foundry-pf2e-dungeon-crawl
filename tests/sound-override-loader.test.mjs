// #4282 Task 1: the project's per-pack sound override files (data/sound-overrides/<id>.json) load for ACTIVE, flagless modules
// named in the static index. Fake pack only (modules/fake-pack, modules/fake-two); no real sound pack file or module id.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  projectOverrideModules,
  loadSoundPackMaps,
  mappedPool,
  mappedSourceOf,
  mappedCache,
  slotCoverage,
  effectivePool,
  setSoundPackMapsForTests,
} from "../scripts/sound-pack-maps.mjs";
import { buildOverrideFile } from "../tools/lib/sound-override-export.mjs";
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, isAllowedSoundPath } from "../scripts/sound-slots.mjs";

const INDEX_URL = "modules/pf2e-dungeon-crawl/data/sound-overrides/index.json";
const fileUrl = (id) => `modules/pf2e-dungeon-crawl/data/sound-overrides/${id}.json`;
const FP = "modules/fake-pack/";
const FT = "modules/fake-two/";
const FLAG = "pf2e-dungeon-crawl";

const baseline = [...ALLOWED_PREFIXES];
beforeEach(() => {
  ALLOWED_PREFIXES.splice(0, ALLOWED_PREFIXES.length, ...baseline);
  setSoundPackMapsForTests(null);
});
afterEach(() => {
  ALLOWED_PREFIXES.splice(0, ALLOWED_PREFIXES.length, ...baseline);
  setSoundPackMapsForTests(null);
});

/** What a pack that ships its own map already has: its prefix allowed (the existing #4172 rule). */
const allow = (...ids) => ids.forEach((id) => ALLOWED_PREFIXES.push(`modules/${id}/`));
const mod = (id, extra = {}) => ({ id, active: true, flags: {}, ...extra });
const withOwnMap = (id) => mod(id, { flags: { [FLAG]: { soundMap: "sound-map.json" } } });
const file = (slots, extra = {}) => ({ version: 1, slots, ...extra });
const tree = (t) => async (f) => {
  if (!(f in t)) throw new Error("no such folder");
  return t[f];
};
/** A fetcher over a url -> json table; an unknown url rejects like a 404. */
const fetchOf = (table) =>
  vi.fn(async (url) => {
    if (!(url in table)) throw new Error("HTTP 404");
    return table[url];
  });
const run = (modules, table, extra = {}) => {
  const log = vi.fn();
  const fetchJson = fetchOf(table);
  return loadSoundPackMaps({ modules, fetchJson, browse: tree({}), log, ...extra }).then(() => ({ log, fetchJson }));
};

describe("projectOverrideModules", () => {
  const index = { version: 1, modules: ["fake-pack", "fake-two"] };
  it("lists ACTIVE, flagless modules whose id is in the index, in module order", () => {
    expect(projectOverrideModules([mod("fake-two"), mod("fake-pack"), mod("other")], index)).toEqual([
      { id: "fake-two", file: fileUrl("fake-two") },
      { id: "fake-pack", file: fileUrl("fake-pack") },
    ]);
  });
  it("skips an inactive module, a module with its own soundMap flag and an id not in the index", () => {
    const list = projectOverrideModules([mod("fake-pack", { active: false }), withOwnMap("fake-two"), mod("other")], index);
    expect(list).toEqual([]);
  });
  it("takes a Map, a Collection-like and an Array of [id, module] pairs, like supportedModules", () => {
    const a = mod("fake-pack");
    expect(projectOverrideModules(new Map([["fake-pack", a]]), index).map((m) => m.id)).toEqual(["fake-pack"]);
    expect(projectOverrideModules({ values: () => [a][Symbol.iterator]() }, index).map((m) => m.id)).toEqual(["fake-pack"]);
    expect(projectOverrideModules([["fake-pack", a]], index).map((m) => m.id)).toEqual(["fake-pack"]);
  });
  it("an unsafe index id, a non-string id and a malformed index give nothing", () => {
    expect(projectOverrideModules([mod("../evil")], { version: 1, modules: ["../evil"] })).toEqual([]);
    expect(projectOverrideModules([mod("fake-pack")], { version: 1, modules: [42, null, "a/b"] })).toEqual([]);
    for (const bad of [null, undefined, "x", [], { modules: "fake-pack" }, { version: 2, modules: ["fake-pack"] }]) {
      expect(projectOverrideModules([mod("fake-pack")], bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe("loadSoundPackMaps: project override files", () => {
  const index = { version: 1, modules: ["fake-pack"] };
  const table = (slots = { strikeMiss: ["a.wav"] }, extra = {}) => ({ [INDEX_URL]: index, [fileUrl("fake-pack")]: file(slots, extra) });

  it("an active module in the index adds its pool; mappedSourceOf names the module", async () => {
    await run([mod("fake-pack")], table());
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a.wav`]);
    expect(mappedSourceOf("strikeMiss", `${FP}a.wav`)).toBe("fake-pack");
    expect(slotCoverage(mappedCache(), ["strikeMiss", "doorOpen"])).toEqual([{ moduleId: "fake-pack", mapped: 1, total: 2 }]);
  });
  it("fetches the index once and each project file by its url", async () => {
    const { fetchJson } = await run([mod("fake-pack")], table());
    expect(fetchJson.mock.calls.map((c) => c[0])).toEqual([INDEX_URL, fileUrl("fake-pack")]);
  });
  it("an inactive module adds nothing and its file is never fetched", async () => {
    const { fetchJson } = await run([mod("fake-pack", { active: false })], table());
    expect(mappedPool("strikeMiss")).toEqual([]);
    expect(fetchJson.mock.calls.map((c) => c[0])).not.toContain(fileUrl("fake-pack"));
  });
  it("a module that ships its own soundMap keeps it: the project file is ignored with one log line and no project path is cached", async () => {
    allow("fake-pack");
    const t = { ...table({ strikeMiss: ["project.wav"] }), "modules/fake-pack/sound-map.json": file({ doorOpen: ["own.wav"] }) };
    const { log, fetchJson } = await run([withOwnMap("fake-pack")], t);
    expect(mappedPool("doorOpen")).toEqual([`${FP}own.wav`]);
    expect(mappedPool("strikeMiss")).toEqual([]);
    expect(fetchJson.mock.calls.map((c) => c[0])).not.toContain(fileUrl("fake-pack"));
    const lines = log.mock.calls.map((c) => c[0]).filter((l) => l.includes("#4282"));
    expect(lines).toEqual(["pf2e-dungeon-crawl | #4282: fake-pack ships its own sound map; the project file is ignored"]);
  });
  it("a module not in the index gets no project file", async () => {
    await run([mod("fake-two")], table());
    expect(mappedPool("strikeMiss")).toEqual([]);
  });
  it.each([
    ["bad JSON (a rejecting fetch)", undefined],
    ["a wrong version", { version: 2, slots: { strikeMiss: ["a.wav"] } }],
    ["slots not an object", { version: 1, slots: ["a.wav"] }],
    ["a string", "nope"],
    ["null", null],
  ])("a malformed project file (%s) contributes nothing, logs, and does not stop the next module", async (_n, bad) => {
    const t = { [INDEX_URL]: { version: 1, modules: ["fake-pack", "fake-two"] }, [fileUrl("fake-two")]: file({ doorOpen: ["d.wav"] }) };
    if (bad !== undefined) t[fileUrl("fake-pack")] = bad;
    const { log } = await run([mod("fake-pack"), mod("fake-two")], t);
    expect(mappedCache()["fake-pack"]).toBeUndefined();
    expect(mappedPool("doorOpen")).toEqual([`${FT}d.wav`]);
    expect(log).toHaveBeenCalled();
  });
  it("a missing or unreadable index means no project files; the pack maps still load", async () => {
    allow("fake-pack");
    const t = { "modules/fake-pack/sound-map.json": file({ doorOpen: ["own.wav"] }) };
    const { log } = await run([withOwnMap("fake-pack"), mod("fake-two")], t);
    expect(mappedPool("doorOpen")).toEqual([`${FP}own.wav`]);
    expect(log).toHaveBeenCalled();
    setSoundPackMapsForTests(null);
    await run([mod("fake-pack")], { [INDEX_URL]: "garbage" });
    expect(mappedCache()).toEqual({});
  });
  it("an empty index fetches no project file and behaves as before", async () => {
    allow("fake-pack");
    const t = { [INDEX_URL]: { version: 1, modules: [] }, "modules/fake-pack/sound-map.json": file({ doorOpen: ["own.wav"] }) };
    const { fetchJson } = await run([withOwnMap("fake-pack")], t);
    expect(fetchJson.mock.calls.map((c) => c[0])).toEqual(["modules/fake-pack/sound-map.json", INDEX_URL]);
    expect(mappedPool("doorOpen")).toEqual([`${FP}own.wav`]);
  });
  it("with no module at all the index is not even fetched", async () => {
    const { fetchJson } = await run([], table());
    expect(fetchJson).not.toHaveBeenCalled();
  });
  it("an index id that is not a safe id is skipped with a log line and gets no allowed prefix", async () => {
    const t = { [INDEX_URL]: { version: 1, modules: ["bad/id", "fake-pack"] }, [fileUrl("fake-pack")]: file({ strikeMiss: ["a.wav"] }) };
    const { log } = await run([mod("bad/id"), mod("fake-pack")], t);
    expect(ALLOWED_PREFIXES).not.toContain("modules/bad/id/");
    expect(log.mock.calls.map((c) => c[0]).some((l) => l.includes("#4282") && l.includes("bad/id"))).toBe(true);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}a.wav`]);
  });
  it("registers modules/<id>/ once (a second load adds no duplicate) and then isAllowedSoundPath accepts the pack's files", async () => {
    expect(isAllowedSoundPath(`${FP}a.wav`)).toBe(false);
    await run([mod("fake-pack")], table());
    await run([mod("fake-pack")], table());
    expect(ALLOWED_PREFIXES.filter((p) => p === FP)).toHaveLength(1);
    expect(isAllowedSoundPath(`${FP}a.wav`)).toBe(true);
  });
  it("the prefix is added only for a module that loads (an inactive or own-map one gets none from the index)", async () => {
    await run([mod("fake-pack", { active: false })], table());
    expect(ALLOWED_PREFIXES).not.toContain(FP);
  });
  it("folders expand through the supplied browse and the hit/miss drop applies", async () => {
    const t = table({ strikeHitBludgeoning: ["f"], strikeMiss: ["f", "only-miss.wav"] });
    const browse = tree({ [`${FP}f`]: { files: [`${FP}f/x.wav`], dirs: [] } });
    await run([mod("fake-pack")], t, { browse });
    expect(mappedPool("strikeHitBludgeoning")).toEqual([`${FP}f/x.wav`]);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}only-miss.wav`]);
  });
  it("the unmapped key is ignored by the loader", async () => {
    await run([mod("fake-pack")], table({ strikeMiss: ["a.wav"] }, { unmapped: { doorOpen: "no match" } }));
    expect(mappedCache()["fake-pack"]).toEqual({ strikeMiss: [`${FP}a.wav`] });
  });
  it("one failing project file does not stop the others", async () => {
    const t = { [INDEX_URL]: { version: 1, modules: ["fake-pack", "fake-two"] }, [fileUrl("fake-two")]: file({ doorOpen: ["d.wav"] }) };
    await run([mod("fake-pack"), mod("fake-two")], t);
    expect(mappedPool("doorOpen")).toEqual([`${FT}d.wav`]);
  });
  it("load order is the pack maps first, then the project files", async () => {
    allow("fake-pack");
    const t = {
      [INDEX_URL]: { version: 1, modules: ["fake-two"] },
      "modules/fake-pack/sound-map.json": file({ strikeMiss: ["own.wav"] }),
      [fileUrl("fake-two")]: file({ strikeMiss: ["proj.wav"] }),
    };
    await run([mod("fake-two"), withOwnMap("fake-pack")], t);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}own.wav`, `${FT}proj.wav`]);
    expect(Object.keys(mappedCache())).toEqual(["fake-pack", "fake-two"]);
  });
  it("precedence is unchanged: the default tier unions the mapped paths after the defaults (the owner's saved overrides replace the whole pool elsewhere)", async () => {
    await run([mod("fake-pack")], table());
    expect(effectivePool(["d.ogg"], mappedPool("strikeMiss"))).toEqual(["d.ogg", `${FP}a.wav`]);
  });
  it("a module list whose iteration throws never rejects", async () => {
    await expect(loadSoundPackMaps({ modules: { values() { throw new Error("boom"); } }, log: vi.fn() })).resolves.toBeUndefined();
  });
});

describe("loadSoundPackMaps: a file the exporter built (#4403)", () => {
  it("loads with no problems and every mapped path becomes a pool entry", async () => {
    const { file: built } = buildOverrideFile({ id: "fake-pack", tags: { "d/open one.wav": ["doorOpen"], "s/miss.wav": ["strikeMiss"] }, slotKeys: Object.keys(SLOT_DEFAULTS), durationOf: () => 1 });
    const { log } = await run([mod("fake-pack")], { [INDEX_URL]: { version: 1, modules: ["fake-pack"] }, [fileUrl("fake-pack")]: built });
    expect(log).not.toHaveBeenCalled();
    expect(mappedPool("doorOpen")).toEqual([`${FP}d/open one.wav`]);
    expect(mappedPool("strikeMiss")).toEqual([`${FP}s/miss.wav`]);
  });
});
