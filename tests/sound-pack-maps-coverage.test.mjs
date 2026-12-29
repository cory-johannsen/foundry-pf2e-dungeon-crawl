// #4174 Task 1: how many slots each supported sound module maps, in the Sound Preview window. Fake modules only; slot keys, never sample names.
import { describe, it, expect, vi, afterAll, afterEach } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
const priorFoundry = globalThis.foundry;
const priorGame = globalThis.game;
globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base } } };
afterAll(() => {
  globalThis.foundry = priorFoundry;
  globalThis.game = priorGame;
});

const { SoundPreviewApp, setBrowseForTests } = await import("../scripts/ui/sound-preview-app.mjs");
const { slotCoverage, mappedCache, setSoundPackMapsForTests } = await import("../scripts/sound-pack-maps.mjs");
const { SLOT_DEFAULTS } = await import("../scripts/sound-slots.mjs");

const KEYS = Object.keys(SLOT_DEFAULTS);
const P = (n) => `modules/fake-pack/${n}.ogg`;
afterEach(() => setSoundPackMapsForTests(null));

describe("slotCoverage", () => {
  it("counts the slots with a non-empty pool, out of the given keys", () => {
    const cache = { "fake-pack": { strikeMiss: [P("a")], doorOpen: [P("b"), P("c")], heal: [P("d")] } };
    expect(slotCoverage(cache, KEYS)).toEqual([{ moduleId: "fake-pack", mapped: 3, total: KEYS.length }]);
  });
  it("an empty array is not mapped, and a key outside the list is not counted", () => {
    const cache = { "fake-pack": { strikeMiss: [], doorOpen: [P("b")], notASlot: [P("x")] } };
    expect(slotCoverage(cache, KEYS)[0].mapped).toBe(1);
    expect(slotCoverage(cache, ["strikeMiss", "doorOpen"])).toEqual([{ moduleId: "fake-pack", mapped: 1, total: 2 }]);
  });
  it("a slot key given twice counts once", () => {
    expect(slotCoverage({ "fake-pack": { heal: [P("d")] } }, ["heal", "heal", "doorOpen"])).toEqual([{ moduleId: "fake-pack", mapped: 1, total: 2 }]);
  });
  it("is [] for an empty cache and one entry per module in load order (an empty module reads 0)", () => {
    expect(slotCoverage({}, KEYS)).toEqual([]);
    expect(slotCoverage(null, KEYS)).toEqual([]);
    const cache = { "fake-two": {}, "fake-pack": { heal: [P("d")] } };
    expect(slotCoverage(cache, KEYS)).toEqual([
      { moduleId: "fake-two", mapped: 0, total: KEYS.length },
      { moduleId: "fake-pack", mapped: 1, total: KEYS.length },
    ]);
  });
  it("mappedCache returns a copy: changing it does not change the loaded maps", () => {
    setSoundPackMapsForTests({ "fake-pack": { heal: [P("d")] } });
    const copy = mappedCache();
    copy["fake-pack"].heal.push(P("z"));
    delete copy["fake-pack"].heal;
    expect(mappedCache()).toEqual({ "fake-pack": { heal: [P("d")] } });
  });
});

describe("the window context and template", () => {
  const ctxOf = async () => {
    setBrowseForTests?.(async () => ({ files: [], dirs: [] }));
    globalThis.game = { i18n: { localize: (k) => k, format: (k, d) => (k === "PF2EDC.SoundPreview.MapCoverage" ? `${d.module}: ${d.mapped} of ${d.total} slots mapped` : k) }, user: { isGM: true }, settings: { get: () => ({}) } };
    return new SoundPreviewApp()._prepareContext();
  };
  it("mapCoverage is [] with no supported module (no line, no error)", async () => {
    expect((await ctxOf()).mapCoverage).toEqual([]);
  });
  it("mapCoverage carries one line per loaded module with the count text", async () => {
    setSoundPackMapsForTests({ "fake-pack": { heal: [P("d")], doorOpen: [P("e")], strikeMiss: [] } });
    const ctx = await ctxOf();
    expect(ctx.mapCoverage).toEqual([{ moduleId: "fake-pack", text: `fake-pack: 2 of ${KEYS.length} slots mapped` }]);
  });
  it("the template renders each entry once above the slot list, and the lang key exists", () => {
    const hbs = readFileSync("templates/sound-preview.hbs", "utf8");
    expect(hbs).toMatch(/\{\{#each mapCoverage\}\}[\s\S]*\{\{this\.text\}\}/);
    expect(hbs.indexOf("mapCoverage")).toBeLessThan(hbs.indexOf("{{#each groups}}"));
    expect(JSON.parse(readFileSync("lang/en.json", "utf8"))["PF2EDC.SoundPreview.MapCoverage"]).toBe("{module}: {mapped} of {total} slots mapped");
  });
});
