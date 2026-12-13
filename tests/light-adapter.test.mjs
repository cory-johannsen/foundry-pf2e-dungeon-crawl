// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  LIGHT_VISIBILITY_SETTING,
  readLightSources,
  lightAtPoint,
  tokenPoint,
  visibilityBetween,
  lightFactsFor,
  lightVisibilityEnabled,
  injectLightFlagFields,
  originRank,
} from "../scripts/light-adapter.mjs";
import { lightAt } from "../scripts/light-model.mjs";
import * as obscuringZones from "../scripts/obscuring-zones.mjs";
import { spellAreaRegion, installCaster, GRID } from "./helpers/reaction-wiring-stubs.mjs";

// #1424: the thin Foundry adapter: scene.lights / baseline / token lights /
// darkness spell Regions -> light-model sources, and the single
// visibilityBetween(combat, observerToken, targetToken) entry point.

// #1774: lets one test make the cloud read throw.
vi.mock("../scripts/obscuring-zones.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, obscuringCloudsAt: vi.fn(actual.obscuringCloudsAt) };
});

const FLAGS = "pf2e-dungeon-crawl";
const px = (ft) => (ft * GRID) / 5;

const ambient = ({ id = "L1", x = 0, y = 0, bright = 20, dim = 40, luminosity = 0.5, negative = false, hidden = false, flags = {} } = {}) => ({
  id,
  x,
  y,
  hidden,
  config: { bright, dim, luminosity, negative },
  flags,
  delete: vi.fn(async () => {}),
});
const scene = ({ lights = [], tokens = [], regions = [], darkness = 0, globalLight = null } = {}) => ({
  id: "s1",
  grid: { size: GRID, distance: 5 },
  environment: { darknessLevel: darkness, ...(globalLight ? { globalLight } : {}) },
  lights,
  tokens,
  regions,
});
const token = (id, x, y, senses = [], extra = {}) => ({
  id,
  x,
  y,
  width: 1,
  height: 1,
  elevation: 0,
  light: { bright: 0, dim: 0 },
  actor: { system: { perception: { senses } } },
  ...extra,
});
const combatOf = (sc) => ({ scene: sc });
const flagged = (magical, rank) => ({ [FLAGS]: { magical, rank } });

let warn;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.game = { settings: { get: vi.fn(() => true) } };
});
afterEach(() => {
  warn.mockRestore();
  delete globalThis.game;
  delete globalThis.fromUuidSync;
});

describe("readLightSources", () => {
  it("scene darkness becomes the baseline source", () => {
    const src = readLightSources(scene({ darkness: 0.8 }));
    expect(src).toContainEqual(expect.objectContaining({ kind: "baseline", darkness: 0.8 }));
  });
  it("global illumination inside its darkness range lights the baseline", () => {
    const on = readLightSources(scene({ darkness: 0.8, globalLight: { enabled: true, darkness: { min: 0, max: 1 } } }));
    expect(on.find((s) => s.kind === "baseline").darkness).toBe(0);
    const outOfRange = readLightSources(scene({ darkness: 0.8, globalLight: { enabled: true, darkness: { min: 0, max: 0.5 } } }));
    expect(outOfRange.find((s) => s.kind === "baseline").darkness).toBe(0.8);
  });
  it("positive-luminosity ambient lights are light sources with radii converted to pixels", () => {
    const [light] = readLightSources(scene({ lights: [ambient({ x: 300, y: 400, bright: 20, dim: 40 })] })).filter((s) => s.kind === "light");
    expect(light).toMatchObject({ kind: "light", center: { x: 300, y: 400 }, brightRadius: px(20), dimRadius: px(40), magical: false, rank: null });
  });
  it("negative luminosity (or config.negative) is a darkness source", () => {
    const a = readLightSources(scene({ lights: [ambient({ luminosity: -0.5 })] }));
    expect(a.filter((s) => s.kind === "darkness")).toHaveLength(1);
    const b = readLightSources(scene({ lights: [ambient({ negative: true })] }));
    expect(b.filter((s) => s.kind === "darkness")).toHaveLength(1);
  });
  it("reads the Magical/Rank flags through normalizeLightFlags", () => {
    const s = readLightSources(scene({ lights: [ambient({ flags: flagged(true, 4), luminosity: -1 }), ambient({ id: "L2", flags: { [FLAGS]: { magical: "yes", rank: 4 } } })] }));
    expect(s.find((x) => x.kind === "darkness")).toMatchObject({ magical: true, rank: 4 });
    expect(s.find((x) => x.kind === "light")).toMatchObject({ magical: false, rank: null });
  });
  it("skips hidden lights and zero-luminosity lights quietly", () => {
    const s = readLightSources(scene({ lights: [ambient({ hidden: true }), ambient({ luminosity: 0 })] }));
    expect(s.filter((x) => x.kind !== "baseline")).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });
  it("skips (and logs) a light it cannot interpret, without throwing", () => {
    const broken = { id: "bad", x: "a", config: null, flags: {} };
    const noCfg = { id: "bad2", x: 1, y: 2, config: { bright: "x", dim: NaN, luminosity: 1 } };
    const s = readLightSources(scene({ lights: [broken, null, noCfg, ambient()] }));
    expect(s.filter((x) => x.kind === "light")).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
  });
  it("token lights are non-magical light sources centred on the token", () => {
    const t = token("t1", 100, 200, [], { light: { bright: 10, dim: 20 } });
    const s = readLightSources(scene({ tokens: [t, token("t2", 0, 0)] })).filter((x) => x.kind === "light");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ center: { x: 150, y: 250 }, brightRadius: px(10), dimRadius: px(20), magical: false });
  });
  it("a darkness spell Region becomes a magical darkness source with its cast rank", () => {
    const region = spellAreaRegion({ castRank: 4 });
    const [d] = readLightSources(scene({ regions: [region] })).filter((s) => s.kind === "darkness");
    expect(d).toMatchObject({ magical: true, rank: 4 });
    expect(d.contains({ x: 250, y: 250 })).toBe(true);
    expect(d.contains({ x: 99999, y: 250 })).toBe(false);
  });
  it("ignores non-darkness spell areas, GM regions and non-spell origins", () => {
    const fire = spellAreaRegion({ name: "Fireball", slug: "fireball", traits: ["fire"] });
    const gm = { id: "gm", flags: {}, testPoint: () => true };
    const hazard = spellAreaRegion({ type: "hazard" });
    expect(readLightSources(scene({ regions: [fire, gm, hazard] })).filter((s) => s.kind === "darkness")).toHaveLength(0);
  });
  it("a missing scene or collections reads as no sources and never throws", () => {
    expect(readLightSources(null)).toEqual([]);
    expect(readLightSources({})).toEqual([]);
    expect(readLightSources({ lights: { contents: [ambient()] }, grid: { size: 100, distance: 5 } }).filter((s) => s.kind === "light")).toHaveLength(1);
  });
});

describe("originRank", () => {
  it("cast rank, then rank roll option, then the spell item's level", () => {
    expect(originRank({ castRank: 3 }, null)).toBe(3);
    expect(originRank({ rollOptions: ["origin:item:rank:5"] }, null)).toBe(5);
    expect(originRank({}, { system: { level: { value: 2 } } })).toBe(2);
    expect(originRank({}, null)).toBeNull();
  });
});

describe("tokenPoint / lightAtPoint", () => {
  it("centres a token on its footprint", () => {
    expect(tokenPoint(scene(), token("a", 200, 300))).toMatchObject({ x: 250, y: 350 });
    expect(tokenPoint(scene(), { ...token("a", 0, 0), width: 2, height: 2 })).toMatchObject({ x: 100, y: 100 });
  });
  it("lightAtPoint combines every source", () => {
    const sc = scene({ darkness: 1, lights: [ambient({ x: 0, y: 0, bright: 20, dim: 40 })] });
    expect(lightAtPoint(sc, { x: 10, y: 0 }).level).toBe("bright");
    expect(lightAtPoint(sc, { x: 5000, y: 0 }).level).toBe("dark");
  });
});

describe("visibilityBetween", () => {
  const human = token("h", 0, 0, []);
  const dvNpc = token("d", 0, 0, [{ type: "darkvision", acuity: "precise" }]);
  const target = token("t", 1000, 0, []);

  it("a human and a darkvision observer read a target in a dark scene differently", () => {
    const sc = scene({ darkness: 1 });
    expect(visibilityBetween(combatOf(sc), human, target)).toBe("hidden");
    expect(visibilityBetween(combatOf(sc), dvNpc, target)).toBe("clear");
  });
  it("a lit target is clear to the human, a dim one is concealed", () => {
    const lit = scene({ darkness: 1, lights: [ambient({ x: 1050, y: 50, bright: 20, dim: 40 })] });
    expect(visibilityBetween(combatOf(lit), human, target)).toBe("clear");
    const dimLit = scene({ darkness: 1, lights: [ambient({ x: 1050, y: 50, bright: 0, dim: 20 })] });
    expect(visibilityBetween(combatOf(dimLit), human, target)).toBe("concealed");
  });
  it("magical darkness rank 4 over the target: darkvision sees it concealed", () => {
    const sc = scene({ lights: [ambient({ x: 1050, y: 50, bright: 20, dim: 20, luminosity: -1, flags: flagged(true, 4) })] });
    expect(visibilityBetween(combatOf(sc), dvNpc, target)).toBe("concealed");
    expect(visibilityBetween(combatOf(sc), human, target)).toBe("hidden");
  });
  it("is clear with the setting off", () => {
    globalThis.game.settings.get = vi.fn((_m, key) => (key === LIGHT_VISIBILITY_SETTING ? false : undefined));
    expect(lightVisibilityEnabled()).toBe(false);
    expect(visibilityBetween(combatOf(scene({ darkness: 1 })), human, target)).toBe("clear");
  });
  it("is clear (and logs) when anything it reads throws", () => {
    const sc = scene({ darkness: 1 });
    Object.defineProperty(sc, "lights", { get() { throw new Error("boom"); } });
    expect(visibilityBetween(combatOf(sc), human, target)).toBe("clear");
    expect(visibilityBetween(null, human, target)).toBe("clear");
    expect(visibilityBetween(combatOf(scene({ darkness: 1 })), null, target)).toBe("clear");
    expect(visibilityBetween(combatOf(scene({ darkness: 1 })), human, human)).toBe("clear");
  });
  it("the setting defaults to on when unreadable", () => {
    delete globalThis.game;
    expect(lightVisibilityEnabled()).toBe(true);
    globalThis.game = { settings: { get: () => { throw new Error("unregistered"); } } };
    expect(lightVisibilityEnabled()).toBe(true);
  });
});

describe("visibilityBetween with Ink Cloud Regions (#1774)", () => {
  const circle = (cx, cy, r) => ({ x, y }) => Math.hypot(x - cx, y - cy) <= r;
  const cloudRegion = (id, cx, cy, r, blocksSight = false) => ({
    id, behaviors: [], testPoint: circle(cx, cy, r),
    flags: { [FLAGS]: { zone: { obscuring: { blocksSight } } } },
    getFlag: (ns, key) => (ns === FLAGS && key === "zone" ? { obscuring: { blocksSight } } : undefined),
  });
  const waterRegion = { id: "w", behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }], testPoint: () => true, flags: {} };
  const cloudAt = (...clouds) => scene({ regions: [waterRegion, ...clouds] });
  // Centre of a token at (x, 0) is (x + GRID / 2, GRID / 2).
  const observer = (x = 3000, senses = []) => token("o", x, 0, senses);
  const inside = token("t", 200, 0, []);
  const inside2 = token("t2", 300, 0, []);
  const landMan = token("land", 200, 0, []);

  it("a target inside a cloud reads hidden to an observer outside it", () => {
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400));
    expect(visibilityBetween(combatOf(sc), observer(), inside)).toBe("hidden");
  });
  it("an observer inside the same non-sight-blocking cloud sees clear", () => {
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400));
    expect(visibilityBetween(combatOf(sc), inside2, inside)).toBe("clear");
  });
  it("an observer with a precise non-visual sense is unaffected", () => {
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400));
    expect(visibilityBetween(combatOf(sc), observer(3000, [{ type: "tremorsense", acuity: "precise" }]), inside)).toBe("clear");
  });
  it("a creature in the circle but on land is not hidden", () => {
    const sc = scene({ regions: [cloudRegion("c1", 250, 50, 400)] });
    expect(visibilityBetween(combatOf(sc), observer(), landMan)).toBe("clear");
  });
  it("an observer in a sight-blocking cloud sees every other creature as hidden", () => {
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400, true));
    expect(visibilityBetween(combatOf(sc), inside2, inside)).toBe("hidden");
    expect(visibilityBetween(combatOf(sc), inside2, observer())).toBe("hidden");
  });
  it("two overlapping clouds do not escalate past hidden", () => {
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400), cloudRegion("c2", 250, 50, 400));
    expect(visibilityBetween(combatOf(sc), observer(), inside)).toBe("hidden");
  });
  it("with the setting off the cloud has no effect on visibility", () => {
    globalThis.game.settings.get = vi.fn((_m, key) => (key === LIGHT_VISIBILITY_SETTING ? false : undefined));
    const sc = cloudAt(cloudRegion("c1", 250, 50, 400));
    expect(visibilityBetween(combatOf(sc), observer(), inside)).toBe("clear");
  });
  it("a dark-light hidden plus a cloud stays hidden; dim-light concealed plus a cloud becomes hidden", () => {
    const sc = scene({ darkness: 1, regions: [waterRegion, cloudRegion("c1", 250, 50, 400)] });
    expect(visibilityBetween(combatOf(sc), observer(), inside)).toBe("hidden");
    const dim = scene({ darkness: 1, lights: [ambient({ x: 250, y: 50, bright: 0, dim: 20 })], regions: [waterRegion, cloudRegion("c1", 250, 50, 400)] });
    const noCloud = scene({ darkness: 1, lights: [ambient({ x: 250, y: 50, bright: 0, dim: 20 })] });
    expect(visibilityBetween(combatOf(noCloud), observer(), inside)).toBe("concealed");
    expect(visibilityBetween(combatOf(dim), observer(), inside)).toBe("hidden");
  });
  it("a thrown error from the cloud read leaves the light result", () => {
    const dimLit = scene({ darkness: 1, lights: [ambient({ x: 250, y: 50, bright: 0, dim: 20 })] });
    obscuringZones.obscuringCloudsAt.mockImplementationOnce(() => { throw new Error("boom"); });
    expect(visibilityBetween(combatOf(dimLit), observer(), inside)).toBe("concealed");
  });
});

describe("visibilityBetween with Sanguine Rain zones (#1965)", () => {
  const circle = (cx, cy, r) => ({ x, y }) => Math.hypot(x - cx, y - cy) <= r;
  const rainRegion = (id, cx, cy, r) => ({
    id, behaviors: [], testPoint: circle(cx, cy, r),
    flags: { [FLAGS]: { zone: { concealsWithin: true } } },
    getFlag: (ns, key) => (ns === FLAGS && key === "zone" ? { concealsWithin: true } : undefined),
  });
  const a = token("a", 200, 0, []);
  const b = token("b", 300, 0, []);
  const out = token("out", 3000, 0, []);

  it("two tokens in one rain read concealed to each other", () => {
    const sc = scene({ regions: [rainRegion("r1", 250, 50, 400)] });
    expect(visibilityBetween(combatOf(sc), a, b)).toBe("concealed");
    expect(visibilityBetween(combatOf(sc), b, a)).toBe("concealed");
  });
  it("a creature outside sees inside clear, and inside sees outside clear", () => {
    const sc = scene({ regions: [rainRegion("r1", 250, 50, 400)] });
    expect(visibilityBetween(combatOf(sc), out, a)).toBe("clear");
    expect(visibilityBetween(combatOf(sc), a, out)).toBe("clear");
  });
  it("a precise non-visual observer inside is unaffected", () => {
    const sc = scene({ regions: [rainRegion("r1", 250, 50, 400)] });
    const tremor = token("tr", 200, 0, [{ type: "tremorsense", acuity: "precise" }]);
    expect(visibilityBetween(combatOf(sc), tremor, b)).toBe("clear");
  });
  it("light that already reads hidden stays hidden", () => {
    const sc = scene({ darkness: 1, regions: [rainRegion("r1", 250, 50, 400)] });
    expect(visibilityBetween(combatOf(sc), a, b)).toBe("hidden");
  });
  it("a Region collection with .contents works", () => {
    const sc = scene({ regions: { contents: [rainRegion("r1", 250, 50, 400)] } });
    expect(visibilityBetween(combatOf(sc), a, b)).toBe("concealed");
  });
});

describe("lightFactsFor", () => {
  it("reports the level and magical flag of the token's square", () => {
    const sc = scene({ lights: [ambient({ x: 50, y: 50, bright: 20, dim: 20, luminosity: -1, flags: flagged(true, 3) })] });
    expect(lightFactsFor(sc, token("a", 0, 0))).toEqual({ light: "dark", magical: true });
    expect(lightFactsFor(sc, token("b", 5000, 0))).toEqual({ light: "bright", magical: false });
  });
  it("is null with the setting off or on any failure", () => {
    globalThis.game.settings.get = () => false;
    expect(lightFactsFor(scene(), token("a", 0, 0))).toBeNull();
    globalThis.game.settings.get = () => true;
    expect(lightFactsFor(null, token("a", 0, 0))).toBeNull();
    expect(lightFactsFor(scene(), null)).toBeNull();
  });
});

describe("injectLightFlagFields (the ambient light sheet)", () => {
  const sheet = () => {
    document.body.innerHTML = `<form><div class="tab"></div><footer class="form-footer"><button>Save</button></footer></form>`;
    return document.body.firstElementChild;
  };
  const light = (flags) => ({ flags, getFlag: (m, k) => flags?.[m]?.[k] });
  const t = (k) => `L:${k}`;

  it("adds a Magical checkbox and a Rank number named for the module flags", () => {
    const root = sheet();
    injectLightFlagFields(root, light({}), t);
    const magical = root.querySelector(`input[name="flags.${FLAGS}.magical"]`);
    const rank = root.querySelector(`input[name="flags.${FLAGS}.rank"]`);
    expect(magical.type).toBe("checkbox");
    expect(rank.type).toBe("number");
    expect(magical.checked).toBe(false);
    expect(rank.closest(".form-group").hidden).toBe(true);
    expect(root.querySelector("footer").previousElementSibling.querySelector("input")).not.toBeNull();
  });
  it("shows the stored values, and the Rank field only while Magical is ticked", () => {
    const root = sheet();
    injectLightFlagFields(root, light({ [FLAGS]: { magical: true, rank: 4 } }), t);
    const magical = root.querySelector(`input[name="flags.${FLAGS}.magical"]`);
    const rank = root.querySelector(`input[name="flags.${FLAGS}.rank"]`);
    expect(magical.checked).toBe(true);
    expect(rank.value).toBe("4");
    expect(rank.closest(".form-group").hidden).toBe(false);
    magical.checked = false;
    magical.dispatchEvent(new Event("change"));
    expect(rank.closest(".form-group").hidden).toBe(true);
  });
  it("is idempotent across re-renders and tolerates a missing form", () => {
    const root = sheet();
    injectLightFlagFields(root, light({}), t);
    injectLightFlagFields(root, light({}), t);
    expect(root.querySelectorAll(`input[name="flags.${FLAGS}.magical"]`)).toHaveLength(1);
    expect(() => injectLightFlagFields(null, light({}), t)).not.toThrow();
    expect(() => injectLightFlagFields(document.createElement("div"), light({}), t)).not.toThrow();
  });
});

describe("module wiring", () => {
  const src = readFileSync(resolve(process.cwd(), "scripts/module.mjs"), "utf8");
  const lang = JSON.parse(readFileSync(resolve(process.cwd(), "lang/en.json"), "utf8"));
  it("registers lightAffectsVisibility as a visible world Boolean defaulting on", () => {
    expect(LIGHT_VISIBILITY_SETTING).toBe("lightAffectsVisibility");
    const block = src.match(/game\.settings\.register\(MODULE_ID, LIGHT_VISIBILITY_SETTING, \{[\s\S]*?\}\);/);
    expect(block).not.toBeNull();
    expect(block[0]).toMatch(/scope: "world"/);
    expect(block[0]).toMatch(/config: true/);
    expect(block[0]).toMatch(/type: Boolean/);
    expect(block[0]).toMatch(/default: true/);
  });
  it("hooks the ambient light sheet render", () => {
    expect(src).toMatch(/Hooks\.on\("renderAmbientLightConfig"/);
  });
  it("localizes the setting and the sheet fields", () => {
    for (const k of ["PF2EDC.Settings.LightVisibility.Name", "PF2EDC.Settings.LightVisibility.Hint", "PF2EDC.Light.Magical", "PF2EDC.Light.MagicalHint", "PF2EDC.Light.Rank", "PF2EDC.Light.RankHint"]) {
      expect(typeof lang[k]).toBe("string");
    }
  });
});
