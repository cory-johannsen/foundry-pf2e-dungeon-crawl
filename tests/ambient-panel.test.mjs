// #4281 Task 3: the GM's Ambient toggle and volume in the dungeon panel. No hbs harness exists, so the template, lang and
// app wiring are read as text (like room-feature-template-gating); the model and setAmbient run for real.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { ambientPanelModel, DEFAULT_AMBIENT_VOLUME } from "../scripts/ambient-sound.mjs";
import { setAmbient, getRunState } from "../scripts/dungeon-runner.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const template = read("../templates/dungeon-tracker.hbs");
const lang = JSON.parse(read("../lang/en.json"));
const app = read("../scripts/ui/dungeon-app.mjs");
const css = read("../styles/dungeon.css");

const memorySettings = (runs) => ({
  store: { "pf2e-dungeon-crawl": { dungeonRuns: runs } },
  get(mod, key) { return this.store[mod]?.[key]; },
  async set(mod, key, value) { this.store[mod][key] = value; },
});

describe("ambientPanelModel", () => {
  it("a non-GM gets no model (no control at all)", () => {
    expect(ambientPanelModel({ isGM: false, available: true, state: {} })).toBeNull();
    expect(ambientPanelModel({ isGM: undefined, available: true, state: {} })).toBeNull();
  });
  it("a GM with the library sees the control enabled at the run's values", () => {
    const m = ambientPanelModel({ isGM: true, available: true, state: { ambient: { enabled: false, volume: 0.25 } } });
    expect(m).toEqual({ available: true, enabled: false, volume: 0.25, percent: 25, reasonKey: null });
  });
  it("an older run without state.ambient reads enabled at the default volume", () => {
    const m = ambientPanelModel({ isGM: true, available: true, state: {} });
    expect(m).toMatchObject({ enabled: true, volume: DEFAULT_AMBIENT_VOLUME, percent: 40 });
  });
  it("no library: unavailable, with the reason key", () => {
    const m = ambientPanelModel({ isGM: true, available: false, state: {} });
    expect(m.available).toBe(false);
    expect(m.reasonKey).toBe("PF2EDC.Dungeon.Ambient.NoLibrary");
  });
  it("clamps a bad stored volume", () => {
    expect(ambientPanelModel({ isGM: true, available: true, state: { ambient: { volume: 9 } } }).percent).toBe(100);
    expect(ambientPanelModel({ isGM: true, available: true, state: { ambient: { volume: "x" } } }).percent).toBe(40);
  });
  it("a missing state is treated as an older run", () => {
    expect(ambientPanelModel({ isGM: true, available: true, state: null }).enabled).toBe(true);
  });
});

describe("setAmbient", () => {
  const runs = () => ({ s1: { seed: "x", environment: "forest", completed: false } });
  it("persists enabled and a clamped volume in run state, keeping the rest", async () => {
    const settingsRef = memorySettings(runs());
    const st = await setAmbient("s1", { enabled: false, volume: 3 }, { settingsRef });
    expect(st.ambient).toEqual({ enabled: false, volume: 1 });
    expect(getRunState("s1", { settingsRef }).seed).toBe("x");
    expect(getRunState("s1", { settingsRef }).ambient).toEqual({ enabled: false, volume: 1 });
  });
  it("a partial change keeps the other field", async () => {
    const settingsRef = memorySettings(runs());
    await setAmbient("s1", { volume: 0.2 }, { settingsRef });
    expect((await setAmbient("s1", { enabled: false }, { settingsRef })).ambient).toEqual({ enabled: false, volume: 0.2 });
  });
  it("an older run starts from enabled at the default volume", async () => {
    const settingsRef = memorySettings(runs());
    expect((await setAmbient("s1", { enabled: true }, { settingsRef })).ambient).toEqual({ enabled: true, volume: DEFAULT_AMBIENT_VOLUME });
  });
  it("a missing run returns null and writes nothing", async () => {
    const settingsRef = memorySettings({});
    expect(await setAmbient("nope", { enabled: false }, { settingsRef })).toBeNull();
    expect(settingsRef.store["pf2e-dungeon-crawl"].dungeonRuns).toEqual({});
  });
  it("a non-boolean enabled and a NaN volume are not stored as given", async () => {
    const settingsRef = memorySettings(runs());
    const st = await setAmbient("s1", { enabled: "yes", volume: NaN }, { settingsRef });
    expect(st.ambient).toEqual({ enabled: true, volume: DEFAULT_AMBIENT_VOLUME });
  });
});

describe("the panel wiring", () => {
  it("the template shows the block only for a model, with a toggle and a slider", () => {
    expect(template).toMatch(/\{\{#if ambient\}\}/);
    expect(template).toContain('data-action="toggleAmbient"');
    expect(template).toMatch(/type="range"[^>]*name="ambientVolume"|name="ambientVolume"[^>]*type="range"/);
    expect(template).toContain("PF2EDC.Dungeon.Ambient.Label");
    expect(template).toMatch(/\{\{#unless ambient\.available\}\}[\s\S]*?disabled/);
  });
  it("the template adds no new isGM wrapper (the room-feature gate pins the count)", () => {
    expect((template.match(/#if isGM/g) ?? []).length).toBe(1);
  });
  it("the lang keys exist, and the no-library reason says so", () => {
    for (const k of ["Label", "On", "Off", "Volume", "NoLibrary"]) expect(lang[`PF2EDC.Dungeon.Ambient.${k}`]?.length).toBeGreaterThan(0);
    expect(lang["PF2EDC.Dungeon.Ambient.NoLibrary"]).toContain("sound library isn't installed");
  });
  it("every Ambient key the template or app uses exists in lang", () => {
    const used = new Set([...(template + app).matchAll(/PF2EDC\.Dungeon\.Ambient\.[A-Za-z]+/g)].map((m) => m[0]));
    expect(used.size).toBeGreaterThan(0);
    for (const k of used) expect(lang[k], k).toBeTruthy();
  });
  it("the app registers the action, builds the model from the library answer and is GM-only", () => {
    expect(app).toMatch(/toggleAmbient:\s*DungeonApp\.#onToggleAmbient/);
    expect(app).toMatch(/ambientPanelModel\(\{[^}]*isGM: game\.user\.isGM[^}]*available: ambientAvailable\(\)/s);
    const toggle = app.slice(app.indexOf("static async #onToggleAmbient()"), app.indexOf("static async #onAmbientVolume("));
    const volume = app.slice(app.indexOf("static async #onAmbientVolume("), app.indexOf("static async #onRevealRoomFeature("));
    for (const body of [toggle, volume]) expect(body).toMatch(/^[^]*?\{\s*if \(!game\.user\.isGM\) return;/);
    expect(app).toContain("setAmbient(");
    expect(app).toMatch(/ambientVolume/);
  });
  it("the stylesheet styles the block", () => {
    expect(css).toContain(".pf2edc-dungeon__ambient");
  });
});
