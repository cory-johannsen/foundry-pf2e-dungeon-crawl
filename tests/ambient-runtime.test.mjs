// #4281: the managed ambient playlist and its triggers. Playlist/PlaylistSound stand-ins carry the live fields
// (flags object, playing, repeat, fade, volume, channel); every path is a made-up modules/fake-pack/... one.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import {
  startAmbient,
  combatAmbient,
  stopAmbient,
  restoreAmbient,
  applyAmbientSettings,
  runsChanged,
  registerAmbientHooks,
  managedPlaylist,
  ambientSettingsOf,
  AMBIENT_PLAYLIST_NAME,
} from "../scripts/ambient-runtime.mjs";
import { setAmbientMapsForTests } from "../scripts/sound-pack-maps.mjs";
import { ALLOWED_PREFIXES } from "../scripts/sound-slots.mjs";

const FP = "modules/fake-pack/";
const M = "pf2e-dungeon-crawl";
const added = [];
beforeAll(() => {
  if (!ALLOWED_PREFIXES.includes(FP)) { ALLOWED_PREFIXES.push(FP); added.push(FP); }
});
afterAll(() => {
  for (const p of added) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(p), 1);
});

class FakeSound {
  constructor(data, playlist) {
    Object.assign(this, { playing: false, repeat: false, volume: 0.5, fade: 0 }, data);
    this.playlist = playlist;
  }
  async update(d) {
    Object.assign(this, d);
    return this;
  }
}
class FakePlaylist {
  static created = [];
  static async create(data) {
    const p = new FakePlaylist(data);
    FakePlaylist.created.push(p);
    return p;
  }
  constructor(data) {
    Object.assign(this, { playing: false, sounds: [], flags: {} }, data);
    this.deleted = false;
    this.stops = 0;
  }
  async createEmbeddedDocuments(_type, list) {
    const docs = list.map((d) => new FakeSound(d, this));
    this.sounds.push(...docs);
    return docs;
  }
  async playSound(s) {
    s.playing = true;
    this.playing = true;
    return this;
  }
  async stopSound(s) {
    this.stops += 1;
    s.playing = false;
    this.playing = this.sounds.some((x) => x.playing);
    return this;
  }
  async stopAll() {
    for (const s of this.sounds) s.playing = false;
    this.playing = false;
    return this;
  }
  async delete() {
    this.deleted = true;
    G.playlists = G.playlists.filter((p) => p !== this);
  }
}

let G;
let logs;
const scene = (id = "s1", extra = {}) => ({ id, name: "Some Dungeon", flags: {}, ...extra });
const state = (extra = {}) => ({ seed: "seed-1", environment: "forest", completed: false, ...extra });
const combatIn = (sceneId, id = "c1", module = true) => ({ id, scene: { id: sceneId }, module });
const files = {
  [`${FP}amb/forest`]: [`${FP}amb/forest/bed-1.ogg`, `${FP}amb/forest/bed-2.ogg`],
  [`${FP}amb/encounter`]: [`${FP}amb/encounter/layer-1.ogg`],
};
const deps = (over = {}) => {
  const d = {
    get game() { return G; },
    isActiveGm: () => true,
    isModuleCombat: (c) => c.module === true,
    isScratchScene: (s) => s.scratch === true,
    isRealPlayScene: () => true,
    Playlist: FakePlaylist,
    simultaneousMode: 2,
    browse: async (folder) => ({ files: files[folder] ?? [], dirs: [] }),
    runs: () => G.runs,
    log: { warn: (m) => logs.push(["warn", m]), error: (m) => logs.push(["error", m]) },
    ...over,
  };
  return d;
};
const mapped = () => setAmbientMapsForTests({ "fake-pack": { forest: [`${FP}amb/forest`], encounter: [`${FP}amb/encounter`] } });

beforeEach(() => {
  FakePlaylist.created = [];
  logs = [];
  G = { playlists: [], combats: [], runs: {}, scenes: { active: scene("s1"), viewed: null } };
  const orig = FakePlaylist.create;
  FakePlaylist.create = async (data) => {
    const p = await orig.call(FakePlaylist, data);
    G.playlists.push(p);
    return p;
  };
  FakePlaylist._orig = orig;
  mapped();
});
afterEach(() => {
  FakePlaylist.create = FakePlaylist._orig;
  setAmbientMapsForTests(null);
});

describe("startAmbient", () => {
  it("creates the flagged playlist with a looping bed and layer, and plays only the bed", async () => {
    expect(await startAmbient(scene(), state(), deps())).toBe(true);
    const pl = managedPlaylist(deps());
    expect(pl.name).toBe(AMBIENT_PLAYLIST_NAME);
    expect(pl.flags[M].ambient).toBe(true);
    expect(pl.flags[M].runScene).toBe("s1");
    expect(pl.channel).toBe("environment");
    expect(pl.mode).toBe(2);
    const bed = pl.sounds.find((s) => s.flags[M].ambientKey === "bed");
    const layer = pl.sounds.find((s) => s.flags[M].ambientKey === "encounter");
    expect(bed).toMatchObject({ repeat: true, volume: 0.4, playing: true, channel: "environment" });
    expect(bed.fade).toBeGreaterThan(0);
    expect(files[`${FP}amb/forest`]).toContain(bed.path);
    expect(layer).toMatchObject({ repeat: true, playing: false, path: `${FP}amb/encounter/layer-1.ogg` });
  });
  it("uses the run's volume from state", async () => {
    await startAmbient(scene(), state({ ambient: { enabled: true, volume: 0.9 } }), deps());
    expect(managedPlaylist(deps()).sounds.every((s) => s.volume === 0.9)).toBe(true);
  });
  it("keeps the same bed for the same seed across runs of the function", async () => {
    await startAmbient(scene(), state(), deps());
    const a = managedPlaylist(deps()).sounds[0].path;
    G.playlists = [];
    await startAmbient(scene(), state(), deps());
    expect(managedPlaylist(deps()).sounds[0].path).toBe(a);
  });
  it("enabled:false plays nothing and stops what plays", async () => {
    await startAmbient(scene(), state(), deps());
    const pl = managedPlaylist(deps());
    await startAmbient(scene(), state({ ambient: { enabled: false, volume: 0.4 } }), deps());
    expect(pl.deleted).toBe(true);
    expect(G.playlists).toEqual([]);
    FakePlaylist.created = [];
    await startAmbient(scene(), state({ ambient: { enabled: false } }), deps());
    expect(FakePlaylist.created).toEqual([]);
  });
  it("a scratch scene plays nothing and creates no playlist", async () => {
    expect(await startAmbient(scene("z", { scratch: true }), state(), deps())).toBe(false);
    expect(FakePlaylist.created).toEqual([]);
  });
  it("a scene that is not real play creates no playlist", async () => {
    expect(await startAmbient(scene(), state(), deps({ isRealPlayScene: () => false }))).toBe(false);
    expect(FakePlaylist.created).toEqual([]);
  });
  it("no ambient map (no sounds module) creates no playlist and logs nothing at error level", async () => {
    setAmbientMapsForTests(null);
    expect(await startAmbient(scene(), state(), deps())).toBe(false);
    expect(FakePlaylist.created).toEqual([]);
    expect(logs).toEqual([]);
  });
  it("an environment with no mapping still gets the layer alone, and an empty folder gives no bed", async () => {
    await startAmbient(scene(), state({ environment: "desert" }), deps());
    const pl = managedPlaylist(deps());
    expect(pl.sounds.map((s) => s.flags[M].ambientKey)).toEqual(["encounter"]);
    expect(pl.playing).toBe(false);
  });
  it("a non-GM client does nothing", async () => {
    expect(await startAmbient(scene(), state(), deps({ isActiveGm: () => false }))).toBe(false);
    expect(FakePlaylist.created).toEqual([]);
  });
  it("a reload adds no duplicate sound and does not replay a playing bed", async () => {
    await startAmbient(scene(), state(), deps());
    const pl = managedPlaylist(deps());
    const playSound = vi.spyOn(pl, "playSound");
    await startAmbient(scene(), state(), deps());
    expect(pl.sounds).toHaveLength(2);
    expect(FakePlaylist.created).toHaveLength(1);
    expect(playSound).not.toHaveBeenCalled();
  });
  it("a browse failure logs one warning and never throws", async () => {
    const r = await startAmbient(scene(), state(), deps({ browse: async () => { throw new Error("no listing"); } }));
    expect(r).toBe(false);
    expect(logs.every(([lvl]) => lvl === "warn")).toBe(true);
  });
  it("a failing Playlist.create logs a warning and returns false", async () => {
    const r = await startAmbient(scene(), state(), deps({ Playlist: { create: async () => { throw new Error("denied"); } } }));
    expect(r).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0][1]).toContain("#4281");
  });
});

describe("combatAmbient", () => {
  beforeEach(async () => {
    G.runs = { s1: state() };
    await startAmbient(scene(), state(), deps());
  });
  const layer = () => managedPlaylist(deps()).sounds.find((s) => s.flags[M].ambientKey === "encounter");
  const bed = () => managedPlaylist(deps()).sounds.find((s) => s.flags[M].ambientKey === "bed");
  it("a module combat in the run's scene plays the layer over the bed; its end stops only the layer", async () => {
    const c = combatIn("s1");
    G.combats = [c];
    await combatAmbient(c, true, deps());
    expect(layer().playing).toBe(true);
    expect(bed().playing).toBe(true);
    G.combats = [];
    await combatAmbient(c, false, deps());
    expect(layer().playing).toBe(false);
    expect(bed().playing).toBe(true);
  });
  it("a second createCombat while the layer already plays does not replay it", async () => {
    const c = combatIn("s1");
    await combatAmbient(c, true, deps());
    const playSound = vi.spyOn(managedPlaylist(deps()), "playSound");
    await combatAmbient(combatIn("s1", "c2"), true, deps());
    expect(playSound).not.toHaveBeenCalled();
  });
  it("a second deleteCombat for the same combat stops nothing twice", async () => {
    const c = combatIn("s1");
    G.combats = [c];
    await combatAmbient(c, true, deps());
    G.combats = [];
    await combatAmbient(c, false, deps());
    await combatAmbient(c, false, deps());
    expect(managedPlaylist(deps()).stops).toBe(1);
  });
  it("two combats back to back: the layer never sticks and never stops early", async () => {
    const a = combatIn("s1", "a");
    const b = combatIn("s1", "b");
    G.combats = [a];
    await combatAmbient(a, true, deps());
    G.combats = [a, b];
    await combatAmbient(b, true, deps());
    G.combats = [b];
    await combatAmbient(a, false, deps());
    expect(layer().playing).toBe(true);
    G.combats = [];
    await combatAmbient(b, false, deps());
    expect(layer().playing).toBe(false);
  });
  it("a combat that is not a module combat, or is in another scene, is ignored", async () => {
    await combatAmbient(combatIn("s1", "x", false), true, deps());
    await combatAmbient(combatIn("s2", "y"), true, deps());
    expect(layer().playing).toBe(false);
  });
  it("a non-GM client does nothing", async () => {
    await combatAmbient(combatIn("s1"), true, deps({ isActiveGm: () => false }));
    expect(layer().playing).toBe(false);
  });
  it("ambient turned off for the run keeps the layer silent", async () => {
    G.runs = { s1: state({ ambient: { enabled: false } }) };
    await combatAmbient(combatIn("s1"), true, deps());
    expect(layer().playing).toBe(false);
  });
  it("without a managed playlist it does nothing", async () => {
    await stopAmbient(deps());
    expect(await combatAmbient(combatIn("s1"), true, deps())).toBe(false);
  });
});

describe("stopAmbient", () => {
  it("stops and removes both sounds and the playlist", async () => {
    await startAmbient(scene(), state(), deps());
    const pl = managedPlaylist(deps());
    await stopAmbient(deps());
    expect(pl.deleted).toBe(true);
    expect(pl.sounds.every((s) => !s.playing)).toBe(true);
    expect(managedPlaylist(deps())).toBeNull();
  });
  it("never touches a playlist without the module flag", async () => {
    const other = new FakePlaylist({ name: AMBIENT_PLAYLIST_NAME, flags: {} });
    other.sounds.push(new FakeSound({ name: "x", playing: true }, other));
    G.playlists.push(other);
    await stopAmbient(deps());
    expect(other.deleted).toBe(false);
    expect(other.sounds[0].playing).toBe(true);
    await startAmbient(scene(), state(), deps());
    expect(G.playlists).toHaveLength(2);
    expect(other.sounds).toHaveLength(1);
  });
  it("a non-GM client does nothing and a missing playlist is not an error", async () => {
    await startAmbient(scene(), state(), deps());
    expect(await stopAmbient(deps({ isActiveGm: () => false }))).toBe(false);
    expect(managedPlaylist(deps())).not.toBeNull();
    await stopAmbient(deps());
    expect(await stopAmbient(deps())).toBe(false);
    expect(logs).toEqual([]);
  });
});

describe("restoreAmbient", () => {
  it("a reload with the run's bed already playing adds no duplicate and restarts nothing", async () => {
    G.runs = { s1: state() };
    await startAmbient(scene(), state(), deps());
    const pl = managedPlaylist(deps());
    const playSound = vi.spyOn(pl, "playSound");
    await restoreAmbient(deps());
    expect(pl.sounds).toHaveLength(2);
    expect(playSound).not.toHaveBeenCalled();
  });
  it("no playlist but a live run in the current scene starts the bed", async () => {
    G.runs = { s1: state() };
    await restoreAmbient(deps());
    expect(managedPlaylist(deps())).not.toBeNull();
  });
  it("a playlist whose run is gone or whose scene is not current is stopped", async () => {
    G.runs = { s1: state() };
    await startAmbient(scene(), state(), deps());
    G.runs = {};
    await restoreAmbient(deps());
    expect(managedPlaylist(deps())).toBeNull();
    G.runs = { s1: state() };
    await startAmbient(scene(), state(), deps());
    G.scenes.active = scene("other");
    await restoreAmbient(deps());
    expect(managedPlaylist(deps())).toBeNull();
  });
  it("a completed run and a non-GM client do nothing", async () => {
    G.runs = { s1: state({ completed: true }) };
    await restoreAmbient(deps());
    expect(FakePlaylist.created).toEqual([]);
    G.runs = { s1: state() };
    await restoreAmbient(deps({ isActiveGm: () => false }));
    expect(FakePlaylist.created).toEqual([]);
  });
});

describe("applyAmbientSettings", () => {
  it("a volume change updates the playing sounds", async () => {
    await startAmbient(scene(), state(), deps());
    await applyAmbientSettings(scene(), state({ ambient: { enabled: true, volume: 0.15 } }), deps());
    expect(managedPlaylist(deps()).sounds.every((s) => s.volume === 0.15)).toBe(true);
  });
  it("off stops, on starts again", async () => {
    await startAmbient(scene(), state(), deps());
    await applyAmbientSettings(scene(), state({ ambient: { enabled: false } }), deps());
    expect(managedPlaylist(deps())).toBeNull();
    await applyAmbientSettings(scene(), state({ ambient: { enabled: true, volume: 0.3 } }), deps());
    expect(managedPlaylist(deps()).sounds.find((s) => s.flags[M].ambientKey === "bed").playing).toBe(true);
  });
});

describe("ambientSettingsOf", () => {
  it("an older run without state.ambient reads enabled at the default volume; volume is clamped", () => {
    expect(ambientSettingsOf({})).toEqual({ enabled: true, volume: 0.4 });
    expect(ambientSettingsOf(null)).toEqual({ enabled: true, volume: 0.4 });
    expect(ambientSettingsOf({ ambient: { enabled: false, volume: 5 } })).toEqual({ enabled: false, volume: 1 });
  });
});

describe("runsChanged", () => {
  it("a new run in the current scene starts the bed; its completion or removal stops it", async () => {
    await runsChanged({}, { s1: state() }, deps());
    expect(managedPlaylist(deps())).not.toBeNull();
    await runsChanged({ s1: state() }, { s1: state({ completed: true }) }, deps());
    expect(managedPlaylist(deps())).toBeNull();
    await runsChanged({}, { s1: state() }, deps());
    await runsChanged({ s1: state() }, {}, deps());
    expect(managedPlaylist(deps())).toBeNull();
  });
  it("a run in another scene starts nothing; an unchanged run is ignored", async () => {
    await runsChanged({}, { other: state() }, deps());
    expect(FakePlaylist.created).toEqual([]);
    await startAmbient(scene(), state(), deps());
    await runsChanged({ s1: state() }, { s1: state() }, deps());
    expect(FakePlaylist.created).toHaveLength(1);
  });
  it("an ambient toggle or volume change in the run applies", async () => {
    G.runs = { s1: state() };
    await runsChanged({}, { s1: state() }, deps());
    await runsChanged({ s1: state() }, { s1: state({ ambient: { enabled: true, volume: 0.2 } }) }, deps());
    expect(managedPlaylist(deps()).sounds.every((s) => s.volume === 0.2)).toBe(true);
  });
  it("removing another scene's run leaves this scene's playlist alone", async () => {
    await runsChanged({}, { s1: state() }, deps());
    await runsChanged({ s1: state(), s9: state() }, { s1: state() }, deps());
    expect(managedPlaylist(deps())).not.toBeNull();
  });
});

describe("registerAmbientHooks", () => {
  const fakeHooks = () => {
    const on = {};
    const once = {};
    return { on: (n, f) => ((on[n] ??= []).push(f)), once: (n, f) => ((once[n] ??= []).push(f)), handlers: on, onceHandlers: once };
  };
  it("registers without reading game", () => {
    const hooks = fakeHooks();
    const saved = globalThis.game;
    globalThis.game = undefined;
    try {
      registerAmbientHooks(hooks, { isActiveGm: () => true });
    } finally {
      globalThis.game = saved;
    }
    expect(Object.keys(hooks.handlers).sort()).toEqual(["createCombat", "createSetting", "deleteCombat", "deleteSetting", "updateScene", "updateSetting"]);
    expect(Object.keys(hooks.onceHandlers)).toEqual(["ready"]);
  });
  it("the combat hooks and the run-map setting drive the playlist", async () => {
    const hooks = fakeHooks();
    registerAmbientHooks(hooks, deps());
    await hooks.onceHandlers.ready[0]();
    G.runs = { s1: state() };
    await hooks.handlers.updateSetting[0]({ key: `${M}.dungeonRuns`, value: G.runs });
    expect(managedPlaylist(deps())).not.toBeNull();
    const c = combatIn("s1");
    G.combats = [c];
    await hooks.handlers.createCombat[0](c);
    const layer = managedPlaylist(deps()).sounds.find((s) => s.flags[M].ambientKey === "encounter");
    expect(layer.playing).toBe(true);
    G.combats = [];
    await hooks.handlers.deleteCombat[0](c);
    expect(layer.playing).toBe(false);
    await hooks.handlers.updateSetting[0]({ key: `${M}.dungeonRuns`, value: JSON.stringify({}) });
    expect(managedPlaylist(deps())).toBeNull();
  });
  it("other settings are ignored", async () => {
    const hooks = fakeHooks();
    registerAmbientHooks(hooks, deps());
    await hooks.handlers.updateSetting[0]({ key: "core.something", value: {} });
    expect(FakePlaylist.created).toEqual([]);
  });
  it("deleteSetting of the run map stops the ambience", async () => {
    const hooks = fakeHooks();
    registerAmbientHooks(hooks, deps());
    G.runs = { s1: state() };
    await hooks.handlers.updateSetting[0]({ key: `${M}.dungeonRuns`, value: G.runs });
    await hooks.handlers.deleteSetting[0]({ key: `${M}.dungeonRuns` });
    expect(managedPlaylist(deps())).toBeNull();
  });
  it("updateScene: the party entering starts the bed, leaving stops it", async () => {
    const hooks = fakeHooks();
    registerAmbientHooks(hooks, deps());
    G.runs = { s1: state() };
    await hooks.handlers.updateScene[0](scene("s1"), { active: true });
    expect(managedPlaylist(deps())).not.toBeNull();
    await hooks.handlers.updateScene[0](scene("s1"), { active: false });
    expect(managedPlaylist(deps())).toBeNull();
    await hooks.handlers.updateScene[0](scene("s1"), { name: "renamed" });
    expect(FakePlaylist.created).toHaveLength(1);
  });
  it("activating a scene with no run stops a leftover playlist", async () => {
    const hooks = fakeHooks();
    registerAmbientHooks(hooks, deps());
    G.runs = { s1: state() };
    await startAmbient(scene(), state(), deps());
    await hooks.handlers.updateScene[0](scene("plain"), { active: true });
    expect(managedPlaylist(deps())).toBeNull();
  });
});
