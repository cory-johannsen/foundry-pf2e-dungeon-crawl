import { readFileSync } from "node:fs";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  MODULE_ID, SPELL_REGION_FLAG, SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS, SPELL_REGION_NOT_LINGERING,
  parseSpellDurationSeconds, qualifiesForSpellRegion, spellRegionShape, castKeyOf, buildSpellRegionData, placeSpellRegion,
  sweepExpiredSpellRegions, removeCombatSpellRegions, registerSpellRegionHooks,
} from "../scripts/spell-region.mjs";
import { spellFireRegionSources, extinguish } from "../scripts/fire-sources.mjs";
import { removeAllZones } from "../scripts/prose-zones.mjs";
import { findMagicalDarknessAreasAt } from "../scripts/magical-darkness.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installCaster } from "./helpers/reaction-wiring-stubs.mjs";

// #2115: the gate and the Region data an AI NPC's lasting fire or darkness area cast places.
const data = checkPf2eDataDir();
const PACK_SPELLS = {
  Darkness: "spells/spells/rank-2/darkness.json",
  Darklight: "spells/focus/darklight.json",
  "Ash Cloud": "spells/spells/rank-2/ash-cloud.json",
  "Incendiary Fog": "spells/spells/rank-5/incendiary-fog.json",
  "Searing Rain": "spells/spells/rank-5/searing-rain.json",
  "Incendiary Aura": "spells/focus/incendiary-aura.json",
  Wildfire: "spells/focus/wildfire.json",
  "Shroud of Flame": "spells/focus/shroud-of-flame.json",
  "Earth's Bile": "spells/focus/earths-bile.json",
  Dehydrate: "spells/spells/rank-1/dehydrate.json",
  "Pyroclastic Truth": "spells/impossible-spells/pyroclastic-truth.json",
  Fireball: "spells/spells/rank-3/fireball.json",
  "Floating Flame": "spells/spells/rank-2/floating-flame.json",
  "Swallow Light": "spells/spells/rank-2/swallow-light.json",
  "Wall of Fire": "spells/spells/rank-4/wall-of-fire.json",
  "Flame Vortex": "spells/spells/rank-6/flame-vortex.json",
  Geyser: "spells/spells/rank-5/geyser.json",
};
const sluggify = (s) => s.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const GRID = 100;

/** A spell item as the AI casts it: the real pack source, a prepared-item slug, and the origin data getOriginData returns live. */
export function packSpell(name, { rank = 2, actor = "Actor.caster1" } = {}) {
  requirePf2eDataDir();
  const json = JSON.parse(readFileSync(`${data.packsDir}/${PACK_SPELLS[name]}`, "utf8"));
  const slug = sluggify(json.name);
  return {
    id: "spell1", name: json.name, slug, type: "spell", system: structuredClone(json.system),
    getOriginData: () => ({ actor, uuid: `${actor}.Item.spell1`, type: "spell", rollOptions: [`origin:item:slug:${slug}`, `origin:item:rank:${rank}`], castRank: rank, variant: null }),
  };
}
const burstAt = { centerPx: { x: 450, y: 350 }, gridSize: GRID };
const casterBase = { x: 200, y: 300, width: 1, height: 1, shape: 4 };

// The live shape, read read-only 2026-12-13 (Foundry 14.371, pf2e 8.7.2): a prepared Bless item had area {type:"emanation", value:15} (a Number),
// duration {value:"1 minute", sustained:false}, traits.value an Array, and getOriginData() { actor, uuid (strings), type:"spell", rollOptions, castRank, variant:null }.
const liveSpell = (over = {}) => ({
  id: "6sZAJAOCCuZzXmxq", name: "Darkness", slug: "darkness", type: "spell",
  system: { area: { type: "burst", value: 20 }, duration: { value: "1 minute", sustained: false }, traits: { value: ["concentrate", "darkness", "manipulate"] } },
  getOriginData: () => ({ actor: "Actor.JXoEHUzeuuvD5m75", uuid: "Actor.JXoEHUzeuuvD5m75.Item.6sZAJAOCCuZzXmxq", type: "spell", rollOptions: ["origin:item:rank:2"], castRank: 2, variant: null }),
  ...over,
});
const withSystem = (spell, patch) => ({ ...spell, system: { ...spell.system, ...patch } });

describe("parseSpellDurationSeconds", () => {
  it("reads N round(s), minute(s), hour(s) and day(s) from the live string form, and from the { value } object", () => {
    expect(parseSpellDurationSeconds("1 minute")).toBe(60);
    expect(parseSpellDurationSeconds("1 round")).toBe(6);
    expect(parseSpellDurationSeconds("10 rounds")).toBe(60);
    expect(parseSpellDurationSeconds("1 hour")).toBe(3600);
    expect(parseSpellDurationSeconds("2 days")).toBe(172800);
    expect(parseSpellDurationSeconds({ value: "1 minute", sustained: false })).toBe(60);
  });
  it("is null for instantaneous, empty and unreadable durations", () => {
    for (const d of ["", "instant", "instantaneous", "until the end of the target's next turn", "unlimited", null, undefined, {}, { value: "" }, 5]) expect(parseSpellDurationSeconds(d)).toBeNull();
  });
});

describe("qualifiesForSpellRegion", () => {
  it("accepts a lasting fire or darkness area spell, with the traits an Array or a Set", () => {
    expect(qualifiesForSpellRegion(liveSpell())).toBe(true);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { traits: { value: new Set(["fire"]) } }))).toBe(true);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { traits: { value: ["fire", "concentrate"] } }))).toBe(true);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { area: { type: "emanation", value: "10" } }))).toBe(true);
  });
  it("refuses an instant area, a lasting non-fire non-darkness area, a spell with no area, and a duration it cannot read", () => {
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { duration: { value: "", sustained: false } }))).toBe(false);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { duration: { value: "until the end of the target's next turn", sustained: false } }))).toBe(false);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { traits: { value: ["cold", "water"] } }))).toBe(false);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { area: null }))).toBe(false);
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { area: { type: "burst", value: 0 } }))).toBe(false);
    expect(qualifiesForSpellRegion(null)).toBe(false);
    expect(qualifiesForSpellRegion({})).toBe(false);
  });
  it("refuses a sustained spell: nothing in the module sustains it, so by the rules it ends at the end of the caster's turn", () => {
    expect(qualifiesForSpellRegion(withSystem(liveSpell(), { duration: { value: "1 minute", sustained: true } }))).toBe(false);
  });
  it("refuses the spells named in SPELL_REGION_NOT_LINGERING (the area is instantaneous; the duration is on the creatures)", () => {
    expect(SPELL_REGION_NOT_LINGERING).toEqual(["dehydrate", "pyroclastic-truth"]);
    expect(qualifiesForSpellRegion(liveSpell({ slug: "dehydrate", name: "Dehydrate" }))).toBe(false);
  });
  it("names the owner-approval constant for the combat-end rule", () => {
    expect(SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS).toBe(60);
    const src = readFileSync(new URL("../scripts/spell-region.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS[^\n]*\/\/ OWNER APPROVAL NEEDED/);
    expect(src).toMatch(/SPELL_REGION_NOT_LINGERING[^\n]*\/\/ OWNER APPROVAL NEEDED/);
  });
  it.skipIf(data.missing)("over the real pack spells: the lingering fire and darkness areas qualify and everything else stays off", () => {
    const on = ["Darkness", "Darklight", "Ash Cloud", "Incendiary Fog", "Searing Rain", "Incendiary Aura", "Swallow Light"];
    const off = ["Floating Flame", "Wildfire", "Shroud of Flame", "Earth's Bile", "Dehydrate", "Pyroclastic Truth", "Fireball", "Wall of Fire", "Flame Vortex"];
    for (const n of on) expect(qualifiesForSpellRegion(packSpell(n)), `${n} qualifies`).toBe(true);
    for (const n of off) expect(qualifiesForSpellRegion(packSpell(n)), `${n} stays off`).toBe(false);
  });
});

describe("spellRegionShape", () => {
  it("a burst is a circle at the centre with radius feet / 5 * grid size (pf2e's own shapeDataFromEffectArea)", () => {
    expect(spellRegionShape(liveSpell(), burstAt)).toMatchObject({ type: "circle", x: 450, y: 350, radius: 400 });
    expect(spellRegionShape(liveSpell({ system: { ...liveSpell().system, area: { type: "burst", value: "10" } } }), { ...burstAt, gridSize: 50 })).toMatchObject({ radius: 100 });
  });
  it("a cylinder is the same circle", () => {
    expect(spellRegionShape(withSystem(liveSpell(), { area: { type: "cylinder", value: 10 } }), burstAt)).toMatchObject({ type: "circle", radius: 200 });
  });
  it("an emanation is pf2e's emanation shape on the caster's token base, not a circle", () => {
    expect(spellRegionShape(withSystem(liveSpell(), { area: { type: "emanation", value: 10 } }), { ...burstAt, casterBase })).toEqual({
      type: "emanation", radius: 200, hole: false, base: { type: "token", x: 200, y: 300, width: 1, height: 1, shape: 4 },
    });
  });
  it("is null for an emanation with no caster base, a burst with no centre, a cone, a square, a line and no area", () => {
    expect(spellRegionShape(withSystem(liveSpell(), { area: { type: "emanation", value: 10 } }), burstAt)).toBeNull();
    expect(spellRegionShape(liveSpell(), { gridSize: GRID })).toBeNull();
    for (const type of ["cone", "square", "line", "cube"]) expect(spellRegionShape(withSystem(liveSpell(), { area: { type, value: 15 } }), { ...burstAt, casterBase })).toBeNull();
    expect(spellRegionShape(withSystem(liveSpell(), { area: null }), burstAt)).toBeNull();
  });
});

describe("castKeyOf", () => {
  it("joins the scene, caster, spell, round, turn and centre", () => {
    expect(castKeyOf({ sceneId: "s", combatantId: "c", spellId: "sp", round: 2, turn: 1, centerType: "opponent", centerId: "o" })).toBe("s:c:sp:2:1:opponent:o");
    expect(castKeyOf({ sceneId: "s", combatantId: "c", spellId: "sp", round: 2, turn: 1, centerType: "self" })).toBe("s:c:sp:2:1:self:");
  });
});

describe("buildSpellRegionData", () => {
  const args = (spell, extra = {}) => ({ spell, ...burstAt, casterBase, worldTime: 1000, castKey: "k1", ...extra });
  it("carries the origin flags a player's placed spell gets (placeRegionFromItem), areaShape and the module flag", () => {
    const d = buildSpellRegionData(args(liveSpell()));
    expect(d.name).toBe("Darkness");
    expect(d.shapes).toEqual([expect.objectContaining({ type: "circle", x: 450, y: 350, radius: 400 })]);
    expect(d.flags.pf2e.areaShape).toBe("burst");
    expect(d.flags.pf2e.origin).toEqual({
      name: "Darkness", slug: "darkness", traits: ["concentrate", "darkness", "manipulate"],
      actor: "Actor.JXoEHUzeuuvD5m75", uuid: "Actor.JXoEHUzeuuvD5m75.Item.6sZAJAOCCuZzXmxq", type: "spell", rollOptions: ["origin:item:rank:2"], castRank: 2, variant: null,
    });
    expect(d.flags[MODULE_ID][SPELL_REGION_FLAG]).toEqual({ castKey: "k1", expiresAtWorldTime: 1060, endsWithCombat: true });
    expect(d.behaviors).toBeUndefined();
  });
  it("copies the traits into a fresh Array (also from a Set) so the item is not aliased", () => {
    const spell = withSystem(liveSpell(), { traits: { value: new Set(["fire", "manipulate"]) } });
    const d = buildSpellRegionData(args(spell));
    expect(Array.isArray(d.flags.pf2e.origin.traits)).toBe(true);
    expect(d.flags.pf2e.origin.traits).toEqual(["fire", "manipulate"]);
  });
  it("a 1 hour spell does not end with combat; its expiry is world time plus 3600", () => {
    const d = buildSpellRegionData(args(withSystem(liveSpell(), { duration: { value: "1 hour", sustained: false } })));
    expect(d.flags[MODULE_ID][SPELL_REGION_FLAG]).toEqual({ castKey: "k1", expiresAtWorldTime: 4600, endsWithCombat: false });
  });
  it("an emanation Region is pf2e's emanation shape", () => {
    const d = buildSpellRegionData(args(withSystem(liveSpell(), { area: { type: "emanation", value: 10 }, traits: { value: ["fire"] } })));
    expect(d.shapes[0]).toMatchObject({ type: "emanation", radius: 200, base: { type: "token", x: 200, y: 300 } });
    expect(d.flags.pf2e.areaShape).toBe("emanation");
  });
  it("is null for a spell that does not qualify, has no getOriginData, or has no shape", () => {
    expect(buildSpellRegionData(args(withSystem(liveSpell(), { duration: { value: "", sustained: false } })))).toBeNull();
    expect(buildSpellRegionData(args(liveSpell({ getOriginData: undefined })))).toBeNull();
    expect(buildSpellRegionData(args(withSystem(liveSpell(), { area: { type: "cone", value: 15 } })))).toBeNull();
    expect(buildSpellRegionData(args(liveSpell({ getOriginData: () => { throw new Error("no actor"); } })))).toBeNull();
  });
  it("a tier's radius overrides the item's area (a tier-scaling spell grows with its cost)", () => {
    expect(buildSpellRegionData(args(liveSpell(), { radiusFeet: 10 })).shapes[0].radius).toBe(200);
  });
});

describe("a built Region is read unchanged by the fire and darkness readers", () => {
  afterEach(() => vi.restoreAllMocks());
  /** A Region as the document holds it live: data from the builder, `bounds` a rectangle, testPoint a method, the collection `.contents`. */
  const liveRegion = (d, id = "reg1") => {
    const shape = d.shapes[0];
    const r = shape.radius;
    return { id, name: d.name, flags: structuredClone(d.flags), shapes: d.shapes, behaviors: { size: 0, contents: [] }, bounds: { x: shape.x - r, y: shape.y - r, width: 2 * r, height: 2 * r }, testPoint: ({ x, y }) => Math.hypot(x - shape.x, y - shape.y) <= r };
  };
  const sceneOf = (regions) => ({ id: "scene1", grid: { size: GRID, distance: 5 }, regions: { contents: regions, get: (id) => regions.find((x) => x.id === id) } });

  it("a fire Region: one lit magical spellFire source, rank and DC resolved", () => {
    installCaster({ dc: 27, level: 5 });
    const spell = withSystem(liveSpell({ name: "Incendiary Fog", slug: "incendiary-fog", getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [], castRank: 5, variant: null }) }), { traits: { value: ["concentrate", "fire", "manipulate"] } });
    const d = buildSpellRegionData({ spell, ...burstAt, worldTime: 0, castKey: "k" });
    const sources = spellFireRegionSources(sceneOf([liveRegion(d)]));
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ id: "region:reg1", kind: "spellFire", regionId: "reg1", magical: true, lit: true, spellRank: 5, casterDc: 27 });
  });
  it("a darkness Region: found at a point inside, rank and DC resolved, and not outside", () => {
    installCaster({ dc: 25, level: 2 });
    const spell = liveSpell({ getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [], castRank: 2, variant: null }) });
    const d = buildSpellRegionData({ spell, ...burstAt, worldTime: 0, castKey: "k" });
    const scene = sceneOf([liveRegion(d)]);
    expect(findMagicalDarknessAreasAt(scene, { x: 460, y: 360 })).toEqual([expect.objectContaining({ id: "reg1", name: "Darkness", rank: 2, dc: 25 })]);
    expect(findMagicalDarknessAreasAt(scene, { x: 2000, y: 2000 })).toEqual([]);
  });
  it("a plain-shaped Region (flags only, no getter objects) reads the same", () => {
    installCaster({ dc: 25, level: 2 });
    const spell = liveSpell({ getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [], castRank: 2, variant: null }) });
    const d = buildSpellRegionData({ spell, ...burstAt, worldTime: 0, castKey: "k" });
    const plain = { ...liveRegion(d), behaviors: [] };
    expect(findMagicalDarknessAreasAt(sceneOf([plain]), { x: 450, y: 350 })).toHaveLength(1);
  });
});

// ---- placeSpellRegion (#2115 Task 2) ---------------------------------------------------------------------------

/** A scene whose `regions` is a live-shaped collection (`.contents`, `.get`) and whose createEmbeddedDocuments stores what it is given. */
function fakeScene({ reject = false } = {}) {
  const contents = [];
  const scene = {
    id: "scene1", grid: { size: GRID, distance: 5 }, regions: { contents, get: (id) => contents.find((r) => r.id === id) },
    createEmbeddedDocuments: vi.fn(async (name, docs) => {
      if (reject) throw new Error("permission denied");
      return docs.map((d) => { const r = { id: `reg${contents.length + 1}`, ...structuredClone(d) }; contents.push(r); return r; });
    }),
  };
  return scene;
}
function fakeCaster({ round = 2, turn = 1 } = {}) {
  const target = { id: "opp", token: { x: 400, y: 300, width: 1, height: 1 } };
  const combatant = { id: "caster", token: { x: 100, y: 100, width: 1, height: 1, _source: { x: 100, y: 100, width: 1, height: 1, shape: 4 } } };
  combatant.combat = { round, turn, combatants: [combatant, target] };
  return combatant;
}
const gm = { isActiveGM: () => true, worldTime: () => 5000 };

describe("placeSpellRegion", () => {
  afterEach(() => vi.restoreAllMocks());
  const BURST = { centerType: "opponent", centerId: "opp" };

  it("a qualifying burst cast creates exactly one Region at the centre token with the built data", async () => {
    const scene = fakeScene();
    const out = await placeSpellRegion(scene, fakeCaster(), liveSpell(), BURST, gm);
    expect(out).toEqual({ placed: true, regionId: "reg1" });
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [name, [data]] = scene.createEmbeddedDocuments.mock.calls[0];
    expect(name).toBe("Region");
    expect(data.shapes[0]).toMatchObject({ type: "circle", x: 450, y: 350, radius: 400 });
    expect(data.flags[MODULE_ID][SPELL_REGION_FLAG]).toEqual({ castKey: "scene1:caster:6sZAJAOCCuZzXmxq:2:1:opponent:opp", expiresAtWorldTime: 5060, endsWithCombat: true });
  });
  it("an emanation is placed at the caster's own token", async () => {
    const scene = fakeScene();
    const spell = withSystem(liveSpell(), { area: { type: "emanation", value: 10 }, traits: { value: ["fire"] } });
    expect(await placeSpellRegion(scene, fakeCaster(), spell, { centerType: "self", centerId: null }, gm)).toMatchObject({ placed: true });
    expect(scene.createEmbeddedDocuments.mock.calls[0][1][0].shapes[0]).toMatchObject({ type: "emanation", radius: 200, base: { x: 100, y: 100, width: 1, height: 1, shape: 4 } });
  });
  it("the same cast again places no second Region, also when two calls race", async () => {
    const scene = fakeScene();
    const caster = fakeCaster();
    await placeSpellRegion(scene, caster, liveSpell(), BURST, gm);
    expect(await placeSpellRegion(scene, caster, liveSpell(), BURST, gm)).toEqual({ placed: false, reason: "already placed for this cast" });
    const racing = fakeScene();
    const both = await Promise.all([placeSpellRegion(racing, caster, liveSpell(), BURST, gm), placeSpellRegion(racing, caster, liveSpell(), BURST, gm)]);
    expect(both.filter((r) => r.placed)).toHaveLength(1);
    expect(racing.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a different turn, or a different centre, is a different cast", async () => {
    const scene = fakeScene();
    await placeSpellRegion(scene, fakeCaster({ turn: 1 }), liveSpell(), BURST, gm);
    await placeSpellRegion(scene, fakeCaster({ turn: 2 }), liveSpell(), BURST, gm);
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(2);
  });
  it("places nothing, and makes no createEmbeddedDocuments call, for an instant, non-fire, sustained or cone spell", async () => {
    const scene = fakeScene();
    const caster = fakeCaster();
    const no = [
      withSystem(liveSpell(), { duration: { value: "", sustained: false } }),
      withSystem(liveSpell(), { traits: { value: ["cold"] } }),
      withSystem(liveSpell(), { duration: { value: "1 minute", sustained: true } }),
      withSystem(liveSpell(), { area: { type: "cone", value: 15 } }),
    ];
    for (const spell of no) expect(await placeSpellRegion(scene, caster, spell, BURST, gm)).toMatchObject({ placed: false });
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("logs an unplaced shape (a cone) and says why", async () => {
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const out = await placeSpellRegion(fakeScene(), fakeCaster(), withSystem(liveSpell(), { area: { type: "cone", value: 15 } }), BURST, gm);
    expect(out).toEqual({ placed: false, reason: "no shape for this area" });
    expect(debug).toHaveBeenCalledOnce();
    expect(String(debug.mock.calls[0][0])).toMatch(/#2115.*unplaced/);
  });
  it("a burst whose centre combatant is gone is not placed", async () => {
    vi.spyOn(console, "debug").mockImplementation(() => {});
    const scene = fakeScene();
    expect(await placeSpellRegion(scene, fakeCaster(), liveSpell(), { centerType: "opponent", centerId: "gone" }, gm)).toMatchObject({ placed: false });
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a client that is not the active GM places nothing", async () => {
    const scene = fakeScene();
    expect(await placeSpellRegion(scene, fakeCaster(), liveSpell(), BURST, { ...gm, isActiveGM: () => false })).toEqual({ placed: false, reason: "not the active GM" });
    expect(scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a createEmbeddedDocuments that rejects resolves { placed: false }, warns once and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = await placeSpellRegion(fakeScene({ reject: true }), fakeCaster(), liveSpell(), BURST, gm);
    expect(out).toMatchObject({ placed: false, reason: "permission denied" });
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).toContain("#2115");
  });
  it("a missing scene, combatant or spell never throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const args of [[null, fakeCaster(), liveSpell()], [fakeScene(), null, liveSpell()], [fakeScene(), fakeCaster(), null]]) {
      await expect(placeSpellRegion(...args, BURST, gm)).resolves.toMatchObject({ placed: false });
    }
  });
});

// ---- ending the Region (#2115 Task 3) -----------------------------------------------------------------------

/** A scene holding Regions of every kind a scene can hold: the module's spell Regions, a player's placed spell, a prose zone, a GM's plain Region. */
function endingScene({ rejectIds = [] } = {}) {
  const spell = (id, expiresAtWorldTime, endsWithCombat) => ({ id, flags: { [MODULE_ID]: { [SPELL_REGION_FLAG]: { castKey: id, expiresAtWorldTime, endsWithCombat } }, pf2e: { origin: { type: "spell", traits: ["fire"] } } } });
  const contents = [
    spell("short", 1060, true), spell("hour", 4600, false), spell("late", 9000, true),
    { id: "player", flags: { pf2e: { origin: { type: "spell", traits: ["fire"] } } } },
    { id: "prose", flags: { [MODULE_ID]: { zone: { itemKey: "x", expiresAtWorldTime: 10, createdAtWorldTime: 0 } } } },
    { id: "gm", flags: {} },
  ];
  const scene = {
    id: "scene1", regions: { contents, get: (id) => contents.find((r) => r.id === id) },
    deleteEmbeddedDocuments: vi.fn(async (_name, ids) => {
      if (ids.some((id) => rejectIds.includes(id))) throw new Error("locked");
      for (const id of ids) contents.splice(contents.findIndex((r) => r.id === id), 1);
      return [];
    }),
  };
  return { scene, ids: () => contents.map((r) => r.id) };
}

describe("ending the Region", () => {
  afterEach(() => vi.restoreAllMocks());
  it("sweepExpiredSpellRegions removes the Regions whose expiry has passed and keeps the rest", async () => {
    const { scene, ids } = endingScene();
    expect(await sweepExpiredSpellRegions(scene, 1060)).toBe(1);
    expect(ids()).toEqual(["hour", "late", "player", "prose", "gm"]);
    expect(await sweepExpiredSpellRegions(scene, 4600)).toBe(1);
    expect(ids()).toEqual(["late", "player", "prose", "gm"]);
  });
  it("combat end removes the endsWithCombat Regions and keeps the 1-hour one", async () => {
    const { scene, ids } = endingScene();
    expect(await removeCombatSpellRegions(scene)).toBe(2);
    expect(ids()).toEqual(["hour", "player", "prose", "gm"]);
  });
  it("neither touches a player's placed spell Region, a prose zone or a plain Region, however old", async () => {
    const { scene, ids } = endingScene();
    await sweepExpiredSpellRegions(scene, 1e9);
    await removeCombatSpellRegions(scene);
    expect(ids()).toEqual(["player", "prose", "gm"]);
  });
  it("a removal that rejects is warned, does not stop the rest, and is not counted", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { scene, ids } = endingScene({ rejectIds: ["short"] });
    expect(await sweepExpiredSpellRegions(scene, 1e9)).toBe(2);
    expect(ids()).toEqual(["short", "player", "prose", "gm"]);
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).toContain("#2115");
  });
  it("prose zones' removeAllZones (the combat-end zone cleanup) leaves the module's spell Regions alone", async () => {
    const { scene, ids } = endingScene();
    scene.regions.contents.forEach((r) => { r.getFlag = (m, k) => r.flags?.[m]?.[k]; });
    await removeAllZones(scene);
    expect(ids()).toEqual(["short", "hour", "late", "player", "gm"]);
  });
  it("a missing scene is a no-op", async () => {
    expect(await sweepExpiredSpellRegions(null, 5)).toBe(0);
    expect(await removeCombatSpellRegions(undefined)).toBe(0);
  });

  describe("registerSpellRegionHooks", () => {
    const hooksFake = () => { const on = {}; return { on: vi.fn((name, fn) => { on[name] = fn; }), call: (name, ...a) => on[name]?.(...a), names: () => Object.keys(on) }; };
    it("registers updateCombat, updateWorldTime and deleteCombat", () => {
      const Hooks = hooksFake();
      registerSpellRegionHooks(Hooks, () => true);
      expect(Hooks.names().sort()).toEqual(["deleteCombat", "updateCombat", "updateWorldTime"]);
    });
    it("updateCombat sweeps the combat's scene by world time, deleteCombat removes the combat-bound Regions, updateWorldTime sweeps every scene", async () => {
      const Hooks = hooksFake();
      const a = endingScene();
      const b = endingScene();
      globalThis.game = { time: { worldTime: 1060 }, scenes: { contents: [a.scene, b.scene] } };
      registerSpellRegionHooks(Hooks, () => true);
      await Hooks.call("updateCombat", { scene: a.scene }, { round: 2 });
      expect(a.ids()).not.toContain("short");
      expect(b.ids()).toContain("short");
      await Hooks.call("updateWorldTime", 1060, 5);
      expect(b.ids()).not.toContain("short");
      await Hooks.call("deleteCombat", { scene: a.scene });
      expect(a.ids()).toEqual(["hour", "player", "prose", "gm"]);
    });
    it("does nothing on a client that is not the active GM", async () => {
      const Hooks = hooksFake();
      const a = endingScene();
      globalThis.game = { time: { worldTime: 1e9 }, scenes: { contents: [a.scene] } };
      registerSpellRegionHooks(Hooks, () => false);
      await Hooks.call("updateCombat", { scene: a.scene }, {});
      await Hooks.call("updateWorldTime", 1e9, 1);
      await Hooks.call("deleteCombat", { scene: a.scene });
      expect(a.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("a handler failure is warned and never thrown into Foundry's hook call", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const Hooks = hooksFake();
      registerSpellRegionHooks(Hooks, () => true);
      globalThis.game = { time: { worldTime: 5 }, scenes: { get contents() { throw new Error("boom"); } } };
      await expect(Hooks.call("updateWorldTime", 5, 1)).resolves.toBeUndefined();
    });
  });

  it("Drench's extinguish deletes a Region the module placed by id (the existing path, no change)", async () => {
    installCaster({ dc: 27, level: 5 });
    const spell = withSystem(liveSpell({ name: "Incendiary Fog", slug: "incendiary-fog", getOriginData: () => ({ actor: "Actor.caster1", uuid: "Actor.caster1.Item.spell1", type: "spell", rollOptions: [], castRank: 5, variant: null }) }), { traits: { value: ["concentrate", "fire", "manipulate"] } });
    const d = buildSpellRegionData({ spell, ...burstAt, worldTime: 0, castKey: "k" });
    const r = d.shapes[0].radius;
    const region = { id: "fogReg", flags: structuredClone(d.flags), shapes: d.shapes, bounds: { x: 450 - r, y: 350 - r, width: 2 * r, height: 2 * r }, testPoint: () => true };
    const contents = [region];
    const scene = { id: "scene1", grid: { size: GRID, distance: 5 }, regions: { contents, get: (id) => contents.find((x) => x.id === id) }, deleteEmbeddedDocuments: vi.fn(async (_n, ids) => { for (const id of ids) contents.splice(contents.findIndex((x) => x.id === id), 1); return []; }), getFlag: () => undefined };
    const [source] = spellFireRegionSources(scene);
    expect(source.id).toBe("region:fogReg");
    expect(await extinguish(scene, source)).toMatchObject({ extinguished: true });
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["fogReg"]);
    expect(contents).toHaveLength(0);
  });
});

describe("module.mjs registers the ending hooks (#2115)", () => {
  const moduleSrc = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("imports registerSpellRegionHooks from spell-region.mjs exactly once", () => {
    expect(moduleSrc.match(/import \{[^}]*\bregisterSpellRegionHooks\b[^}]*\} from "\.\/spell-region\.mjs"/g) ?? []).toHaveLength(1);
  });
  it("registers it through safeRegister with the Hooks global, once", () => {
    expect(moduleSrc.match(/^safeRegister\("registerSpellRegionHooks", \(\) => registerSpellRegionHooks\(Hooks\)\)/gm) ?? []).toHaveLength(1);
  });
});
