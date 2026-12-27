// #3922: layered sounds: validation of the world setting, playback of the layers, and playSlot playing them on both its paths.
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
const { playSound } = await import("../scripts/audio.mjs");
const realAudio = await vi.importActual("../scripts/audio.mjs");
const { validateLayers, getSoundLayers, playLayers, clearLayerTimers, MAX_LAYERS, DEFAULT_LAYER_VOLUME } = await import("../scripts/sound-layers.mjs");
const { playDoorSound, setSoundTestHooks } = await import("../scripts/dungeon-sound.mjs");
const { SLOT_DEFAULTS } = await import("../scripts/sound-slots.mjs");

const OWN = "modules/pf2e-dungeon-crawl/assets/sounds";
const P = (n) => `modules/psfx/fake/${n}.ogg`; // an allowed prefix with made-up file names
const priorGame = globalThis.game;
afterAll(() => {
  globalThis.game = priorGame;
  setSoundTestHooks(null);
});

describe("validateLayers", () => {
  it("accepts a layer with a pool, offset and volume", () => {
    const { layers, problems } = validateLayers({ doorOpen: [{ pool: [P("a"), P("b")], offsetMs: 250, volume: 0.5 }] });
    expect(layers).toEqual({ doorOpen: [{ pool: [P("a"), P("b")], offsetMs: 250, volume: 0.5 }] });
    expect(problems).toEqual([]);
  });
  it("defaults the offset to 0 and the volume to the module's sound volume", () => {
    expect(DEFAULT_LAYER_VOLUME).toBe(realAudio.SOUND_VOLUME);
    const { layers } = validateLayers({ doorOpen: [{ pool: [P("a")] }] });
    expect(layers.doorOpen[0]).toEqual({ pool: [P("a")], offsetMs: 0, volume: DEFAULT_LAYER_VOLUME });
  });
  it("clamps an out-of-range offset and volume and says so", () => {
    const { layers, problems } = validateLayers({ doorOpen: [{ pool: [P("a")], offsetMs: 9000, volume: 5 }, { pool: [P("b")], offsetMs: -5, volume: 0 }] });
    expect(layers.doorOpen.map((l) => [l.offsetMs, l.volume])).toEqual([[2000, 1], [0, 0.1]]);
    expect(problems.length).toBeGreaterThanOrEqual(4);
  });
  it("a non-number offset or volume falls back to the default and is listed", () => {
    const { layers, problems } = validateLayers({ doorOpen: [{ pool: [P("a")], offsetMs: "soon", volume: NaN }] });
    expect(layers.doorOpen[0]).toEqual({ pool: [P("a")], offsetMs: 0, volume: DEFAULT_LAYER_VOLUME });
    expect(problems).toHaveLength(2);
  });
  it("refuses a fifth layer", () => {
    const five = Array.from({ length: MAX_LAYERS + 1 }, (_, i) => ({ pool: [P(`p${i}`)] }));
    const { layers, problems } = validateLayers({ doorOpen: five });
    expect(layers.doorOpen).toHaveLength(MAX_LAYERS);
    expect(problems.join(" ")).toMatch(/at most 4/);
  });
  it("drops an unknown slot, a disallowed or duplicate path, an empty layer and an over-long pool", () => {
    const { layers, problems } = validateLayers({
      nope: [{ pool: [P("a")] }],
      doorOpen: [{ pool: ["modules/other/x.ogg", P("a"), P("a")] }, { pool: ["modules/other/y.ogg"] }, { pool: Array.from({ length: 41 }, (_, i) => P(`m${i}`)) }, "junk", null],
    });
    expect(Object.keys(layers)).toEqual(["doorOpen"]);
    expect(layers.doorOpen).toEqual([{ pool: [P("a")], offsetMs: 0, volume: DEFAULT_LAYER_VOLUME }]);
    expect(problems.join("\n")).toMatch(/unknown sound slot "nope"/);
    expect(problems.join("\n")).toMatch(/not allowed/);
  });
  it("null is no layers; a non-object is ignored with a problem", () => {
    expect(validateLayers(null)).toEqual({ layers: {}, problems: [] });
    expect(validateLayers([1]).layers).toEqual({});
    expect(validateLayers("x").problems).toHaveLength(1);
  });
  it("a bare pool string or array of paths is accepted as one layer's pool", () => {
    expect(validateLayers({ doorOpen: [{ pool: P("a") }] }).layers.doorOpen[0].pool).toEqual([P("a")]);
  });
});

describe("getSoundLayers", () => {
  it("reads and validates the world setting; {} on any error", () => {
    globalThis.game = { settings: { get: vi.fn(() => ({ doorOpen: [{ pool: [P("a")] }] })) } };
    expect(getSoundLayers().doorOpen).toHaveLength(1);
    globalThis.game = { settings: { get: vi.fn(() => { throw new Error("no"); }) } };
    expect(getSoundLayers()).toEqual({});
  });
});

describe("playLayers", () => {
  let play;
  let timers;
  const setTimeoutFn = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  beforeEach(() => {
    play = vi.fn();
    timers = [];
    clearLayerTimers();
  });
  afterEach(() => clearLayerTimers());
  const layersOf = (...ls) => ls.map((l) => ({ offsetMs: 0, volume: 0.7, ...l }));

  it("plays one existing path per layer at the layer's volume, with the base's broadcast rule", async () => {
    await playLayers("doorOpen", layersOf({ pool: [P("a")], volume: 0.3 }, { pool: [P("b"), P("c")], volume: 0.9 }), { exists: async () => true, rng: () => 0, play, broadcast: false, setTimeoutFn });
    expect(play.mock.calls).toEqual([[P("a"), { volume: 0.3, broadcast: false }], [P("b"), { volume: 0.9, broadcast: false }]]);
  });
  it("defaults the broadcast flag to the base's default (true)", async () => {
    await playLayers("doorOpen", layersOf({ pool: [P("a")] }), { exists: async () => true, rng: () => 0, play, setTimeoutFn });
    expect(play.mock.calls[0][1].broadcast).toBe(true);
  });
  it("picks among the layer's EXISTING files only; a layer with none is skipped, never replaced", async () => {
    const exists = async (p) => p === P("b");
    await playLayers("doorOpen", layersOf({ pool: [P("a"), P("b")] }, { pool: [P("x")] }), { exists, rng: () => 0, play, setTimeoutFn });
    expect(play.mock.calls.map((c) => c[0])).toEqual([P("b")]);
  });
  it("an offset delays that layer through the timer; offset 0 plays at once", async () => {
    await playLayers("doorOpen", layersOf({ pool: [P("a")], offsetMs: 300 }, { pool: [P("b")] }), { exists: async () => true, rng: () => 0, play, setTimeoutFn });
    expect(play.mock.calls.map((c) => c[0])).toEqual([P("b")]);
    expect(timers.map((t) => t.ms)).toEqual([300]);
    timers[0].fn();
    expect(play.mock.calls.map((c) => c[0])).toEqual([P("b"), P("a")]);
  });
  it("clearLayerTimers cancels pending offsets (real timers, faked clock)", async () => {
    vi.useFakeTimers();
    try {
      const pending = playLayers("doorOpen", layersOf({ pool: [P("a")], offsetMs: 500 }), { exists: async () => true, rng: () => 0, play });
      await vi.advanceTimersByTimeAsync(10);
      await pending;
      clearLayerTimers();
      await vi.advanceTimersByTimeAsync(1000);
      expect(play).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("never throws: a throwing exists or play is contained", async () => {
    await expect(playLayers("doorOpen", layersOf({ pool: [P("a")] }), { exists: async () => { throw new Error("x"); }, rng: () => 0, play, setTimeoutFn })).resolves.toBeUndefined();
    await expect(playLayers("doorOpen", layersOf({ pool: [P("a")] }), { exists: async () => true, rng: () => 0, play: () => { throw new Error("y"); }, setTimeoutFn })).resolves.toBeUndefined();
    await expect(playLayers("doorOpen", null, {})).resolves.toBeUndefined();
  });
});

describe("playSlot plays the layers on both of its paths", () => {
  let settings;
  beforeEach(() => {
    playSound.mockReset();
    settings = { soundOverrides: undefined, soundLayers: undefined };
    globalThis.game = { settings: { get: vi.fn((_m, k) => settings[k]) } };
    setSoundTestHooks({ exists: async () => true, rng: () => 0, log: () => {} });
  });
  afterEach(() => clearLayerTimers());
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it("a slot with no layers plays exactly as before", async () => {
    expect(await playDoorSound("open")).toBe(true);
    await settle();
    expect(playSound).toHaveBeenCalledTimes(1);
  });
  it("the bundled fast path: the base plays at once and each layer follows with its own volume", async () => {
    settings.soundLayers = { doorOpen: [{ pool: [P("a")], volume: 0.4 }, { pool: [P("b")], offsetMs: 0, volume: 0.6 }] };
    const base = playDoorSound("open");
    expect(playSound).toHaveBeenCalledTimes(1); // the base is played synchronously, before any layer
    expect(playSound.mock.calls[0][0].startsWith(OWN)).toBe(true);
    await base;
    await settle();
    expect(playSound.mock.calls.slice(1)).toEqual([[P("a"), { volume: 0.4, broadcast: true }], [P("b"), { volume: 0.6, broadcast: true }]]);
  });
  it("the resolveSlot path (a pack override): the base plays, then the layers", async () => {
    settings.soundOverrides = { doorOpen: [P("base")] };
    settings.soundLayers = { doorOpen: [{ pool: [P("a")], volume: 0.4 }] };
    expect(await playDoorSound("open")).toBe(true);
    await settle();
    expect(playSound.mock.calls.map((c) => c[0])).toEqual([P("base"), P("a")]);
  });
  it("a layer whose files are missing is silent and the base still plays at once", async () => {
    setSoundTestHooks({ exists: async (p) => p !== P("a"), rng: () => 0, log: () => {} });
    settings.soundLayers = { doorOpen: [{ pool: [P("a")] }] };
    await playDoorSound("open");
    await settle();
    expect(playSound).toHaveBeenCalledTimes(1);
  });
  it("a broadcast:false trigger reaches each layer", async () => {
    settings.soundLayers = { doorOpen: [{ pool: [P("a")] }] };
    const { playSlotKey } = await import("../scripts/dungeon-sound.mjs");
    await playSlotKey("doorOpen", { broadcast: false });
    await settle();
    expect(playSound.mock.calls.at(-1)[1].broadcast).toBe(false);
  });
  it("a layer whose existence check never answers neither delays nor blocks the base", async () => {
    setSoundTestHooks({ exists: async (p) => (p === P("base") ? true : new Promise(() => {})), rng: () => 0, log: () => {} });
    settings.soundOverrides = { doorOpen: [P("base")] };
    settings.soundLayers = { doorOpen: [{ pool: [P("a")] }] };
    expect(await playDoorSound("open")).toBe(true);
    expect(playSound.mock.calls.map((c) => c[0])).toEqual([P("base")]);
  });
  it("a throwing layer setting never breaks the base", async () => {
    globalThis.game = { settings: { get: vi.fn((_m, k) => { if (k === "soundLayers") throw new Error("boom"); return undefined; }) } };
    expect(await playDoorSound("open")).toBe(true);
    expect(SLOT_DEFAULTS.doorOpen).toBeTruthy();
  });
});
