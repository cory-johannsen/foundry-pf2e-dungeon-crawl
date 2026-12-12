// #600: SoundPreviewApp -- GM-only preview menu. Guards that a preview click
// never broadcasts to players, and that the menu is registered GM-restricted.
import { describe, it, expect, vi, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));

const priorFoundry = globalThis.foundry;
globalThis.foundry = {
  applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (Base) => Base } },
};

const { SoundPreviewApp, setBrowseForTests } = await import("../scripts/ui/sound-preview-app.mjs");
const { playSound } = await import("../scripts/audio.mjs");
const { soundPreviewEntries } = await import("../scripts/dungeon-sound.mjs");
const { SHORTLIST } = await import("../scripts/sound-slots.mjs");

const priorGame = globalThis.game;
afterAll(() => {
  globalThis.foundry = priorFoundry;
  globalThis.game = priorGame;
});

describe("SoundPreviewApp", () => {
  const path = "modules/pf2e-dungeon-crawl/assets/sounds/door-open.ogg";

  it("play action plays the clicked path locally, never broadcast to players", () => {
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: { soundPath: path } });
    expect(playSound).toHaveBeenCalledTimes(1);
    expect(playSound).toHaveBeenCalledWith(path, { broadcast: false });
  });

  it("play action does nothing without a sound path", () => {
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: {} });
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, undefined);
    expect(playSound).not.toHaveBeenCalled();
  });

  it("_prepareContext lists every previewable sound with its pool, default and candidates (#2120)", async () => {
    const ctx = await new SoundPreviewApp()._prepareContext();
    const entries = soundPreviewEntries();
    expect(ctx.sounds.map((r) => r.key)).toEqual(entries.map((r) => r.key));
    expect(ctx.sounds).toHaveLength(14 + 2 + 20 + 1);
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.path).toBe(entries.find((r) => r.key === "heal").path);
    expect(heal.defaults).toEqual([heal.path]);
    expect(heal.pool).toEqual([heal.path]);
    expect(heal.overridden).toBe(false);
  });
});

const PACK = "modules/psfx/1st-level-spells/cure-wounds";
const A = `${PACK}/a.ogg`;
const B = `${PACK}/b.ogg`;
let stored;
let isGM;
let set;
function setup() {
  stored = {};
  isGM = true;
  set = vi.fn(async (_m, _k, v) => {
    stored = v;
  });
  globalThis.game = {
    user: { get isGM() { return isGM; } },
    settings: { get: vi.fn(() => stored), set },
  };
  setBrowseForTests(null);
}
const act = (name, app, dataset) => SoundPreviewApp.DEFAULT_OPTIONS.actions[name].call(app, {}, { dataset });

describe("override actions (#2120)", () => {
  it("useThis stores a single-file override", async () => {
    setup();
    await act("useThis", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored).toEqual({ heal: [A] });
  });
  it("addToPool builds a pool, ignoring duplicates and disallowed paths", async () => {
    setup();
    const app = new SoundPreviewApp();
    await act("addToPool", app, { slot: "heal", soundPath: A });
    await act("addToPool", app, { slot: "heal", soundPath: B });
    await act("addToPool", app, { slot: "heal", soundPath: A });
    await act("addToPool", app, { slot: "heal", soundPath: "modules/other/x.ogg" });
    await act("addToPool", app, { slot: "nope", soundPath: A });
    expect(stored).toEqual({ heal: [A, B] });
  });
  it("addToPool stops at 40 paths", async () => {
    setup();
    stored = { heal: Array.from({ length: 40 }, (_, i) => `modules/psfx/s${i}.ogg`) };
    await act("addToPool", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored.heal).toHaveLength(40);
    expect(stored.heal).not.toContain(A);
  });
  it("removeFromPool drops one path, and the slot when it was the last", async () => {
    setup();
    stored = { heal: [A, B] };
    await act("removeFromPool", new SoundPreviewApp(), { slot: "heal", soundPath: A });
    expect(stored).toEqual({ heal: [B] });
    await act("removeFromPool", new SoundPreviewApp(), { slot: "heal", soundPath: B });
    expect(stored).toEqual({});
  });
  it("resetSlot removes only that slot; clearAll empties the setting", async () => {
    setup();
    stored = { heal: [A], doorOpen: [B] };
    await act("resetSlot", new SoundPreviewApp(), { slot: "heal" });
    expect(stored).toEqual({ doorOpen: [B] });
    await act("clearAll", new SoundPreviewApp(), {});
    expect(stored).toEqual({});
  });
  it("a non-GM changes nothing", async () => {
    setup();
    isGM = false;
    stored = { doorOpen: [B] };
    for (const name of ["useThis", "addToPool", "removeFromPool", "resetSlot", "clearAll"]) {
      await act(name, new SoundPreviewApp(), { slot: "heal", soundPath: A });
    }
    expect(set).not.toHaveBeenCalled();
  });
  it("play still never broadcasts", () => {
    setup();
    playSound.mockClear();
    SoundPreviewApp.DEFAULT_OPTIONS.actions.play({}, { dataset: { soundPath: A } });
    expect(playSound).toHaveBeenCalledWith(A, { broadcast: false });
  });
});

describe("candidates (#2120)", () => {
  it("lists browsed file names for a shortlisted slot, capped at 60 per folder, audio files only", async () => {
    setup();
    const files = Array.from({ length: 80 }, (_, i) => `${PACK}/f${i}.ogg`).concat([`${PACK}/readme.txt`]);
    const browse = vi.fn(async (folder) => ({ files: folder === PACK ? files : [], dirs: [] }));
    setBrowseForTests(browse);
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(browse).toHaveBeenCalledWith(PACK);
    expect(heal.candidates).toHaveLength(60);
    expect(heal.candidates[0]).toEqual({ path: `${PACK}/f0.ogg`, name: "f0.ogg" });
    expect(heal.packMissing).toBe(false);
  });
  it("a failing browse gives no candidates and packMissing, never an exception", async () => {
    setup();
    setBrowseForTests(async () => {
      throw new Error("no such folder");
    });
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.candidates).toEqual([]);
    expect(heal.packMissing).toBe(true);
    const generic = ctx.sounds.find((r) => r.key === "spellHit");
    expect(generic.packMissing).toBe(false);
    expect(SHORTLIST.spellHit).toBeUndefined();
  });
  it("shows the current override as the pool and flags it", async () => {
    setup();
    setBrowseForTests(async () => ({ files: [], dirs: [] }));
    stored = { heal: [A, B] };
    const ctx = await new SoundPreviewApp()._prepareContext();
    const heal = ctx.sounds.find((r) => r.key === "heal");
    expect(heal.pool).toEqual([A, B]);
    expect(heal.overridden).toBe(true);
    expect(ctx.isGM).toBe(true);
  });
});

describe("settings-menu registration", () => {
  it("module.mjs registers the soundPreview menu GM-restricted with SoundPreviewApp", () => {
    const src = readFileSync(
      fileURLToPath(new URL("../scripts/module.mjs", import.meta.url)),
      "utf8",
    );
    const start = src.indexOf('registerMenu(MODULE_ID, "soundPreview"');
    expect(start).toBeGreaterThan(-1);
    const block = src.slice(start, src.indexOf("});", start));
    expect(block).toContain("restricted: true");
    expect(block).toContain("type: SoundPreviewApp");
  });
});
