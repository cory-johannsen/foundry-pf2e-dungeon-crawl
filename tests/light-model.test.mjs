import { describe, it, expect } from "vitest";
import {
  lightAt,
  visibilityOf,
  sensesOf,
  normalizeLightFlags,
  baselineLevel,
  BASELINE_THRESHOLDS,
  obscuringVisibility,
  mutualConcealment,
  worseVisibility,
} from "../scripts/light-model.mjs";

// #1424: the pure light + visibility model. Rules wording is Player Core
// p.432 (Light) and the Darkness spell (4th-rank heightening), read from the
// installed pf2e packs, see the comments in scripts/light-model.mjs.

const at = (x = 0, y = 0) => ({ x, y });
const torch = { kind: "light", center: at(0, 0), brightRadius: 20, dimRadius: 40, magical: false, rank: null };
const magicLight = (rank) => ({ kind: "light", center: at(0, 0), brightRadius: 20, dimRadius: 40, magical: true, rank });
const darkness = (magical, rank = null, r = 30) => ({ kind: "darkness", center: at(0, 0), brightRadius: r, dimRadius: r, magical, rank });
const baseline = (darkness) => ({ kind: "baseline", darkness });

describe("normalizeLightFlags", () => {
  it("reads magical + rank", () => {
    expect(normalizeLightFlags({ magical: true, rank: 4 })).toEqual({ magical: true, rank: 4 });
  });
  it("no flags / malformed flags are non-magical", () => {
    expect(normalizeLightFlags(undefined)).toEqual({ magical: false, rank: null });
    expect(normalizeLightFlags(null)).toEqual({ magical: false, rank: null });
    expect(normalizeLightFlags("yes")).toEqual({ magical: false, rank: null });
    expect(normalizeLightFlags({ magical: "true", rank: 3 })).toEqual({ magical: false, rank: null });
    expect(normalizeLightFlags({ magical: 1, rank: 3 })).toEqual({ magical: false, rank: null });
  });
  it("an invalid rank reads as null (lowest)", () => {
    for (const rank of ["x", -1, NaN, Infinity, undefined, null, 2.5]) {
      expect(normalizeLightFlags({ magical: true, rank })).toEqual({ magical: true, rank: null });
    }
    expect(normalizeLightFlags({ magical: true, rank: "3" })).toEqual({ magical: true, rank: 3 });
  });
});

describe("baselineLevel", () => {
  it("uses the named thresholds", () => {
    expect(BASELINE_THRESHOLDS).toEqual({ dark: 0.75, dim: 0.25 });
    expect(baselineLevel(0)).toBe("bright");
    expect(baselineLevel(0.24)).toBe("bright");
    expect(baselineLevel(0.25)).toBe("dim");
    expect(baselineLevel(0.74)).toBe("dim");
    expect(baselineLevel(0.75)).toBe("dark");
    expect(baselineLevel(1)).toBe("dark");
    expect(baselineLevel(undefined)).toBe("bright");
    expect(baselineLevel("junk")).toBe("bright");
  });
});

describe("lightAt", () => {
  it("no sources at all is bright (an unlit scene with no darkness set)", () => {
    expect(lightAt([], at())).toEqual({ level: "bright", magical: false, rank: null });
  });
  it("a point in no source falls back to the baseline", () => {
    expect(lightAt([baseline(0.9)], at(500, 500)).level).toBe("dark");
    expect(lightAt([baseline(0.5)], at(500, 500)).level).toBe("dim");
    expect(lightAt([baseline(0.1)], at(500, 500)).level).toBe("bright");
  });
  it("a light alone: bright inside the bright radius, dim to the dim radius, else baseline", () => {
    const s = [baseline(1), torch];
    expect(lightAt(s, at(10, 0)).level).toBe("bright");
    expect(lightAt(s, at(20, 0)).level).toBe("bright");
    expect(lightAt(s, at(30, 0)).level).toBe("dim");
    expect(lightAt(s, at(40, 0)).level).toBe("dim");
    expect(lightAt(s, at(41, 0)).level).toBe("dark");
  });
  it("a darkness source alone darkens a bright scene inside its radius only", () => {
    const s = [baseline(0), darkness(false)];
    expect(lightAt(s, at(10, 0))).toEqual({ level: "dark", magical: false, rank: null });
    expect(lightAt(s, at(31, 0)).level).toBe("bright");
  });
  it("magical darkness reports magical + rank", () => {
    expect(lightAt([darkness(true, 4)], at(0, 0))).toEqual({ level: "dark", magical: true, rank: 4 });
  });
  it("the brightest light wins over a dimmer overlapping one and over the baseline", () => {
    const dimOnly = { kind: "light", center: at(0, 0), brightRadius: 0, dimRadius: 50, magical: false, rank: null };
    expect(lightAt([baseline(0.1), dimOnly, torch], at(10, 0)).level).toBe("bright");
    expect(lightAt([baseline(0.1), dimOnly], at(10, 0)).level).toBe("bright"); // baseline is brighter
    expect(lightAt([baseline(1), dimOnly], at(10, 0)).level).toBe("dim");
  });
  it("non-magical darkness is overcome by any light, and by nothing else", () => {
    expect(lightAt([baseline(0), darkness(false), torch], at(10, 0)).level).toBe("bright");
    expect(lightAt([baseline(0), darkness(false), torch], at(28, 0)).level).toBe("dim");
    // the baseline does not light a non-magical darkness area
    expect(lightAt([baseline(0), darkness(false)], at(5, 0)).level).toBe("dark");
  });
  it("non-magical light never shines inside magical darkness", () => {
    expect(lightAt([baseline(0), darkness(true, 2), torch], at(10, 0))).toEqual({ level: "dark", magical: true, rank: 2 });
  });
  it("magical light shines in magical darkness only when its rank is strictly higher", () => {
    expect(lightAt([darkness(true, 2), magicLight(3)], at(10, 0))).toEqual({ level: "bright", magical: true, rank: 3 });
    expect(lightAt([darkness(true, 2), magicLight(2)], at(10, 0)).level).toBe("dark"); // equal stays dark
    expect(lightAt([darkness(true, 2), magicLight(1)], at(10, 0)).level).toBe("dark");
    expect(lightAt([darkness(true, 2), magicLight(null)], at(10, 0)).level).toBe("dark"); // null = lowest
    expect(lightAt([darkness(true, null), magicLight(0)], at(10, 0)).level).toBe("bright"); // rank 0 beats unknown
  });
  it("with several overlapping magical darknesses the light must beat the highest rank", () => {
    const two = [darkness(true, 2), darkness(true, 4), magicLight(3)];
    expect(lightAt(two, at(10, 0))).toEqual({ level: "dark", magical: true, rank: 4 });
  });
  it("magical light also lights a non-magical darkness", () => {
    expect(lightAt([darkness(false), magicLight(1)], at(10, 0)).level).toBe("bright");
  });
  it("a point in the light's dim ring inside magical darkness it beats is dim", () => {
    expect(lightAt([darkness(true, 1, 100), magicLight(3)], at(30, 0))).toEqual({ level: "dim", magical: true, rank: 3 });
  });
  it("supports a containment predicate (spell Regions) instead of a circle", () => {
    const region = { kind: "darkness", contains: (p) => p.x >= 100 && p.x <= 200, magical: true, rank: 2 };
    expect(lightAt([baseline(0), region], at(150, 0)).level).toBe("dark");
    expect(lightAt([baseline(0), region], at(50, 0)).level).toBe("bright");
  });
  it("skips (and never throws on) a source it cannot interpret", () => {
    const junk = [null, 7, { kind: "wat" }, { kind: "light" }, { kind: "light", center: at(0, 0), brightRadius: "x", dimRadius: NaN }, { kind: "darkness", contains: () => { throw new Error("boom"); } }];
    expect(lightAt([baseline(0.5), ...junk], at(0, 0)).level).toBe("dim");
    expect(lightAt(null, at(0, 0)).level).toBe("bright");
    expect(lightAt([torch], null).level).toBe("bright");
  });
});

const NONE = { darkvision: false, greaterDarkvision: false, lowLight: false, preciseNonVisual: false };
const lvl = (level, magical = false, rank = null) => ({ level, magical, rank });
const vis = (senses, observerLight, targetLight) =>
  visibilityOf({ observerSenses: { ...NONE, ...senses }, observerLight, targetLight });

describe("visibilityOf", () => {
  it("bright light is clear for everyone", () => {
    expect(vis({}, lvl("bright"), lvl("bright"))).toBe("clear");
  });
  it("a target in dim light is concealed unless darkvision, low-light or a precise non-visual sense", () => {
    expect(vis({}, lvl("bright"), lvl("dim"))).toBe("concealed");
    expect(vis({ lowLight: true }, lvl("bright"), lvl("dim"))).toBe("clear");
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dim"))).toBe("clear");
    expect(vis({ greaterDarkvision: true }, lvl("bright"), lvl("dim"))).toBe("clear");
    expect(vis({ preciseNonVisual: true }, lvl("bright"), lvl("dim"))).toBe("clear");
  });
  it("a target in darkness is hidden unless darkvision or a precise non-visual sense", () => {
    expect(vis({}, lvl("bright"), lvl("dark"))).toBe("hidden");
    expect(vis({ lowLight: true }, lvl("bright"), lvl("dark"))).toBe("hidden");
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark"))).toBe("clear");
    expect(vis({ greaterDarkvision: true }, lvl("bright"), lvl("dark"))).toBe("clear");
    expect(vis({ preciseNonVisual: true }, lvl("bright"), lvl("dark"))).toBe("clear");
  });
  it("non-magical or low-rank magical darkness does not defeat darkvision", () => {
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark", true, 2))).toBe("clear");
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark", true, 3))).toBe("clear");
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark", true, null))).toBe("clear");
  });
  it("Darkness heightened to 4th: darkvision (not greater) sees targets through it as concealed", () => {
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark", true, 4))).toBe("concealed");
    expect(vis({ darkvision: true }, lvl("bright"), lvl("dark", true, 7))).toBe("concealed");
  });
  it("greater darkvision and precise non-visual senses see through any magical darkness", () => {
    expect(vis({ darkvision: true, greaterDarkvision: true }, lvl("bright"), lvl("dark", true, 4))).toBe("clear");
    expect(vis({ greaterDarkvision: true }, lvl("bright"), lvl("dark", true, 9))).toBe("clear");
    expect(vis({ preciseNonVisual: true }, lvl("bright"), lvl("dark", true, 4))).toBe("clear");
  });
  it("an observer inside rank-4+ magical darkness with darkvision sees even lit targets as concealed", () => {
    expect(vis({ darkvision: true }, lvl("dark", true, 4), lvl("bright"))).toBe("concealed");
    expect(vis({ greaterDarkvision: true }, lvl("dark", true, 4), lvl("bright"))).toBe("clear");
  });
  it("an observer in darkness with no way to see is blinded: it can still see lit areas beyond non-magical darkness", () => {
    // Player Core p.432: "If a creature can see into an illuminated area, it can observe creatures within normally."
    expect(vis({}, lvl("dark"), lvl("bright"))).toBe("clear");
    expect(vis({}, lvl("dark"), lvl("dim"))).toBe("concealed");
    expect(vis({}, lvl("dark"), lvl("dark"))).toBe("hidden");
  });
  it("an observer inside magical darkness with no way to see cannot see outside it: every target is hidden", () => {
    // Darkness spell: "Light can't pass through, so creatures in the area can't see outside."
    expect(vis({}, lvl("dark", true, 2), lvl("bright"))).toBe("hidden");
    expect(vis({ lowLight: true }, lvl("dark", true, 2), lvl("dim"))).toBe("hidden");
  });
  it("an observer in darkness with darkvision or a precise sense is not blinded", () => {
    expect(vis({ darkvision: true }, lvl("dark"), lvl("bright"))).toBe("clear");
    expect(vis({ preciseNonVisual: true }, lvl("dark", true, 2), lvl("bright"))).toBe("clear");
  });
  it("missing inputs degrade to clear without throwing", () => {
    expect(visibilityOf({})).toBe("clear");
    expect(visibilityOf({ observerSenses: null, observerLight: null, targetLight: null })).toBe("clear");
    expect(visibilityOf()).toBe("clear");
  });
});

describe("sensesOf", () => {
  const actor = (senses) => ({ system: { perception: { senses } } });
  it("reads each sense", () => {
    expect(sensesOf(actor([{ type: "darkvision", acuity: "precise" }]))).toEqual({ ...NONE, darkvision: true, lowLight: true });
    expect(sensesOf(actor([{ type: "greater-darkvision" }]))).toEqual({ ...NONE, darkvision: true, greaterDarkvision: true, lowLight: true });
    expect(sensesOf(actor([{ type: "low-light-vision" }]))).toEqual({ ...NONE, lowLight: true });
  });
  it("precise non-visual: a precise acuity on a type that is not a vision sense", () => {
    expect(sensesOf(actor([{ type: "echolocation", acuity: "precise" }])).preciseNonVisual).toBe(true);
    expect(sensesOf(actor([{ type: "echolocation" }])).preciseNonVisual).toBe(true); // system default is precise
    expect(sensesOf(actor([{ type: "tremorsense", acuity: "precise", range: 30 }])).preciseNonVisual).toBe(true);
    expect(sensesOf(actor([{ type: "tremorsense", acuity: "imprecise" }])).preciseNonVisual).toBe(false);
    expect(sensesOf(actor([{ type: "scent", acuity: "imprecise" }])).preciseNonVisual).toBe(false);
    // the vision senses are precise too but are not "other than vision"
    for (const type of ["darkvision", "greater-darkvision", "low-light-vision", "see-invisibility", "infrared-vision", "truesight"]) {
      expect(sensesOf(actor([{ type, acuity: "precise" }])).preciseNonVisual).toBe(false);
    }
  });
  it("accepts a Collection-like senses value", () => {
    const col = { values: () => [{ type: "darkvision" }][Symbol.iterator]() };
    expect(sensesOf(actor(col)).darkvision).toBe(true);
  });
  it("a missing or odd shape is all false and never throws", () => {
    for (const a of [null, undefined, {}, { system: {} }, actor(undefined), actor(null), actor("x"), actor(5), actor([null, 3, {}])]) {
      expect(sensesOf(a)).toEqual(NONE);
    }
  });
});

describe("obscuringVisibility (#1774)", () => {
  const c = (regionId, blocksSight = false) => ({ regionId, blocksSight });
  const run = (over) => obscuringVisibility({ observerPreciseNonVisual: false, observerClouds: [], targetClouds: [], ...over });

  it("a target in a cloud is hidden to an observer outside it", () => {
    expect(run({ targetClouds: [c("a")] })).toBe("hidden");
  });
  it("an observer with a precise non-visual sense is unaffected", () => {
    expect(run({ targetClouds: [c("a")], observerPreciseNonVisual: true })).toBeNull();
    expect(run({ observerClouds: [c("a", true)], observerPreciseNonVisual: true })).toBeNull();
  });
  it("observer and target in the same non-sight-blocking cloud see normally", () => {
    expect(run({ observerClouds: [c("a")], targetClouds: [c("a")] })).toBeNull();
  });
  it("an observer in a sight-blocking cloud sees everyone as hidden, even a cloud-mate or a creature in no cloud", () => {
    expect(run({ observerClouds: [c("a", true)], targetClouds: [c("a", true)] })).toBe("hidden");
    expect(run({ observerClouds: [c("a", true)] })).toBe("hidden");
  });
  it("an observer in a non-sight-blocking cloud sees a target outside any cloud normally", () => {
    expect(run({ observerClouds: [c("a")] })).toBeNull();
  });
  it("a target in a different cloud than the observer's is hidden", () => {
    expect(run({ observerClouds: [c("a")], targetClouds: [c("b")] })).toBe("hidden");
  });
  it("no clouds: null; overlapping clouds still just hidden", () => {
    expect(run({})).toBeNull();
    expect(run({ targetClouds: [c("a"), c("b")] })).toBe("hidden");
    expect(run({ observerClouds: [c("a", true), c("b", true)], targetClouds: [c("a"), c("b")] })).toBe("hidden");
  });
  it("missing inputs read as null", () => {
    expect(obscuringVisibility()).toBeNull();
    expect(obscuringVisibility({})).toBeNull();
  });
});

describe("worseVisibility (#1774)", () => {
  it("returns the more severe of two visibilities, ignoring null", () => {
    expect(worseVisibility("clear", "hidden")).toBe("hidden");
    expect(worseVisibility("hidden", "concealed")).toBe("hidden");
    expect(worseVisibility("concealed", "clear")).toBe("concealed");
    expect(worseVisibility("clear", null)).toBe("clear");
  });
});

describe("mutualConcealment (#1965)", () => {
  const z = (regionId) => ({ regionId });
  const run = (over) => mutualConcealment({ observerPreciseNonVisual: false, observerZones: [], targetZones: [], ...over });

  it("observer and target in the same zone read concealed", () => {
    expect(run({ observerZones: [z("r")], targetZones: [z("r")] })).toBe("concealed");
  });
  it("only same-zone pairs: observer outside or target outside reads null", () => {
    expect(run({ targetZones: [z("r")] })).toBeNull();
    expect(run({ observerZones: [z("r")] })).toBeNull();
  });
  it("different zones read null", () => {
    expect(run({ observerZones: [z("a")], targetZones: [z("b")] })).toBeNull();
  });
  it("overlapping zones with one shared id read concealed", () => {
    expect(run({ observerZones: [z("a"), z("b")], targetZones: [z("b"), z("c")] })).toBe("concealed");
  });
  it("a precise non-visual observer is unaffected", () => {
    expect(run({ observerPreciseNonVisual: true, observerZones: [z("r")], targetZones: [z("r")] })).toBeNull();
  });
  it("missing inputs read as null", () => {
    expect(mutualConcealment()).toBeNull();
    expect(mutualConcealment({})).toBeNull();
  });
});
