import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { walksOnWater, WATER_PASSIVES, lineIsAllWater } from "../scripts/water-walking.mjs";
import { buildCellCost, MODE_RULES } from "../scripts/terrain-modes.mjs";
import { makeTerrainContext, terrainAt } from "../scripts/terrain.mjs";
import { parseCatalogueWithProblems, buildTerrainZoneRegionData } from "../scripts/encounter-maps.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3258 Task 1. LIVE STEP (plan Task 1 Step 1): UNVERIFIED LIVE. The worker makes no live Foundry call; the shapes below are settled
// from pf2e 8.7.2 (pack data at ~/pf2e-data, tag pf2e-8.7.2, and pf2e.mjs) and from npc-summon.mjs ~203:
//  - the flag: npc-summon.mjs writes `flags.pf2e-dungeon-crawl.walkOnWater` as `!!stats.walkOnWater`, a boolean, so the read is `=== true`.
//  - pf2e's base Item `get slug()` is `this.system.slug` with NO name fallback (pf2e.mjs, class near "getDefaultArtwork"), so an item
//    whose pack text has `system.slug: null` (the passives: Water Stride, Water Glide) reads slug null live too; the match falls back to
//    the sluggified name, as cat-fall.mjs does. A constant Water Walk spell carries `system.slug: "water-walk"` in every pack
//    entry (Danava Titan, Rusalka, Gogiteth, Riekanoy, Davik Nettles) and its NAME ends "(Constant)" ("Water Walk (Constant)",
//    "... (Constant) (Self Only)"); the at-will Loblobi and the cast Tripkee Rain-Caller carry the same slug but are not constant.
//  - the pf2e 8.7.2 packs hold NO Water Walk effect item (spell-effects has none), so there is no active-effect slug to match; none is invented.
//  - Riekanoy also has a passive action "Water Walk" ("is under the effects of ... Water Walk at all times"); its constant spell entry already counts.

const spellItem = (name, slug = "water-walk", type = "spell") => ({ name, type, slug, system: { slug } });
const passive = (name, html) => ({ name, type: "action", slug: null, system: { slug: null, actionType: { value: "passive" }, description: { value: html } } });
const withItems = (items, flag) => ({ items, getFlag: (scope, key) => (scope === "pf2e-dungeon-crawl" && key === "walkOnWater" ? flag : undefined) });
const STRIDE_BOG = "<p>The bog strider can stand and move on the surface of water or other liquids without falling through. The bog strider can go underwater if they wish, but they must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";
const STRIDE_LOUSE = "<p>The ore louse can stand and move on the surface of water or other liquids without falling through. The ore louse can go underwater if it wishes, but it must Swim to do so.</p>";
const GLIDE = "<p>The quoppopak can stand and move on the surface of water or other liquids without falling through. It can go underwater if it wishes, but it must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";

describe("walksOnWater (#3258)", () => {
  it("is true for the summon flag, a boolean true", () => {
    expect(walksOnWater(withItems([], true))).toBe(true);
    expect(walksOnWater({ flags: { "pf2e-dungeon-crawl": { walkOnWater: true } } })).toBe(true);
  });
  it("is false for flag false, an unset flag, a non-boolean flag, no source and a missing actor", () => {
    expect(walksOnWater(withItems([], false))).toBe(false);
    expect(walksOnWater(withItems([], undefined))).toBe(false);
    expect(walksOnWater(withItems([], "yes"))).toBe(false);
    expect(walksOnWater(withItems([passive("Darkvision", "<p>x</p>")], undefined))).toBe(false);
    expect(walksOnWater(null)).toBe(false);
    expect(walksOnWater(undefined)).toBe(false);
    expect(walksOnWater({})).toBe(false);
  });
  it("is true for each pinned passive by name and hash (the live shape: slug null, an items Collection with contents)", () => {
    for (const [name, html] of [["Water Stride", STRIDE_BOG], ["Water Stride", STRIDE_LOUSE], ["Water Glide", GLIDE]]) {
      expect(walksOnWater(withItems([passive(name, html)])), name).toBe(true);
      expect(walksOnWater({ items: { contents: [passive(name, html)] } }), `${name} contents`).toBe(true);
    }
    expect(WATER_PASSIVES.map((p) => p.descriptionHash)).toEqual(["1d2a1f395f16c7", "0dde3dfc99a193", "17c411e673f54d"]);
  });
  it("is false for a changed Water Stride or Water Glide text, a wrong name, or a non-action item", () => {
    expect(walksOnWater(withItems([passive("Water Stride", STRIDE_BOG.replace("stand and move on", "sink beneath"))]))).toBe(false);
    expect(walksOnWater(withItems([passive("Water Glide", GLIDE.replace("without falling through", "while falling through"))]))).toBe(false);
    expect(walksOnWater(withItems([passive("Water Skip", STRIDE_BOG)]))).toBe(false);
    expect(walksOnWater(withItems([{ ...passive("Water Stride", STRIDE_BOG), type: "feat" }]))).toBe(false);
  });
  it("is true for a constant Water Walk spell entry, by slug, in either the live (system.slug) or the item-getter shape", () => {
    expect(walksOnWater(withItems([spellItem("Water Walk (Constant)")]))).toBe(true);
    expect(walksOnWater(withItems([spellItem("Water Walk (Constant) (Self Only)")]))).toBe(true);
    expect(walksOnWater(withItems([{ name: "Water Walk (Constant)", type: "spell", system: { slug: "water-walk" } }]))).toBe(true);
  });
  it("is false for a Water Walk that is not constant (at will, cast), another spell, or a constant entry of another spell", () => {
    expect(walksOnWater(withItems([spellItem("Water Walk (At Will) (Loblobi Can Dismiss the Spell)")]))).toBe(false);
    expect(walksOnWater(withItems([spellItem("Water Walk")]))).toBe(false);
    expect(walksOnWater(withItems([spellItem("Fly (Constant)", "fly")]))).toBe(false);
  });
  it("never throws on a hostile actor", () => {
    expect(walksOnWater({ get items() { throw new Error("x"); }, getFlag() { throw new Error("y"); } })).toBe(false);
  });
});

// The pinned texts are the pf2e 8.7.2 pack text (skips without the pinned checkout).
const data = checkPf2eDataDir();
describe("the pinned passives are the pf2e 8.7.2 pack text", () => {
  it.skipIf(data.missing)("each pin matches a real Water Stride / Water Glide item and a constant Water Walk spell has the slug", () => {
    const pack = (file) => JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8"));
    const hashes = [];
    for (const [file, name] of [["pathfinder-bestiary-2/bog-strider.json", "Water Stride"], ["rage-of-elements-bestiary/ore-louse.json", "Water Stride"], ["pathfinder-bestiary-2/quoppopak.json", "Water Glide"], ["stolen-fate-bestiary/book-2-the-destiny-war/quoppopak-mummy.json", "Water Glide"]]) {
      const item = pack(file).items.find((i) => i.name === name);
      expect(item.system.actionType.value, file).toBe("passive");
      hashes.push(descriptionHash(item.system.description.value));
    }
    expect([...new Set(hashes)].sort()).toEqual(WATER_PASSIVES.map((p) => p.descriptionHash).sort());
    for (const file of ["pathfinder-monster-core-2/danava-titan.json", "pathfinder-monster-core-2/rusalka.json", "kingmaker-bestiary/davik-nettles.json", "night-of-the-gray-death-bestiary/riekanoy.json", "bastion-of-blasphemies-bestiary/chapter-8-the-vault/gogiteth-bastion-of-blasphemies.json"]) {
      const spell = pack(file).items.find((i) => i.type === "spell" && /^Water Walk \(Constant\)/.test(i.name));
      expect(walksOnWater(withItems([spell])), file).toBe(true);
    }
  });
});

// ---- the terrain gate -------------------------------------------------------------------------------------------------------------
/** The plain object terrainAt produces: `kinds` a Set, `difficulty`, `zones` (the live zone shape of a module Terrain behaviour). */
const zone = (kind, extra = {}) => ({ kind, balanceDC: null, appliesToModes: null, excludeSourceTokenId: null, submerged: false, ...extra });
function ctx(byCell, difficulty = 0) {
  return {
    at: (cell) => {
      const zones = (byCell[`${cell.gx},${cell.gy}`] ?? []).map((k) => (typeof k === "string" ? zone(k) : k));
      return { kinds: new Set(zones.map((z) => z.kind)), difficulty, zones };
    },
  };
}
const c = (gx, gy = 0) => ({ gx, gy });
const walker = withItems([], true);
const plain = withItems([], undefined);

describe("buildCellCost: a water walker in land mode (#3258)", () => {
  const terrain = ctx({ "0,0": ["water"], "1,0": ["lava"], "2,0": ["chasm"], "3,0": ["forbidden"], "4,0": ["climbable"], "5,0": ["water", "lava"] });
  it("pays 1 for a water cell (not Infinity, not difficult); everyone else still cannot enter it", () => {
    expect(buildCellCost(terrain, "land", walker, 0)(c(0))).toBe(1);
    expect(buildCellCost(terrain, "land", plain, 0)(c(0))).toBe(Infinity);
    expect(buildCellCost(terrain, "land", {}, 0)(c(0))).toBe(Infinity);
  });
  it("still cannot cross lava, a chasm, a forbidden zone or a climbable wall, even where water is also present", () => {
    const cost = buildCellCost(terrain, "land", walker, 0);
    expect([cost(c(1)), cost(c(2)), cost(c(3)), cost(c(4)), cost(c(5))]).toEqual([Infinity, Infinity, Infinity, Infinity, Infinity]);
  });
  it("swim, fly and climb are unchanged for both (the gate is the land mode only)", () => {
    for (const actor of [walker, plain]) {
      const swim = buildCellCost(terrain, "swim", actor, 0);
      expect([swim(c(0)), swim(c(9))]).toEqual([1, Infinity]);
      const fly = buildCellCost(terrain, "fly", actor, 10);
      expect([fly(c(0)), fly(c(1)), fly(c(3))]).toEqual([1, 1, Infinity]);
      expect(buildCellCost(terrain, "climb", actor, 0)(c(0))).toBe(Infinity);
    }
  });
  it("MODE_RULES is untouched (the gate lives in buildCellCost)", () => {
    expect(MODE_RULES.land.blockedBy).toEqual(["water", "lava", "chasm", "climbable", "forbidden"]);
    expect(Object.isFrozen(MODE_RULES)).toBe(true);
  });
  it("water with a difficult zone over it keeps the zone's extra for the walker (2 for difficult, 3 for greater)", () => {
    expect(buildCellCost(ctx({ "0,0": ["water"] }, 1), "land", walker, 0)(c(0))).toBe(2);
    expect(buildCellCost(ctx({ "0,0": ["water"] }, 2), "land", walker, 0)(c(0))).toBe(3);
    expect(buildCellCost(ctx({ "0,0": ["water"] }, 1), "land", plain, 0)(c(0))).toBe(Infinity);
  });
  it("a large walker over water pays the worst cost under any square it covers", () => {
    const cost = buildCellCost(ctx({ "0,0": ["water"], "1,0": ["water"], "0,1": ["water"], "1,1": ["lava"] }), "land", walker, 0, { footprint: { gw: 2, gh: 2 } });
    expect(cost(c(0))).toBe(Infinity);
  });
  it("a scoped (appliesToModes / levels) zone still costs the walker its extra beside water", () => {
    const cost = buildCellCost(ctx({ "0,0": ["water", zone("rubble", { appliesToModes: ["land"] })] }), "land", walker, 0);
    expect(cost(c(0))).toBe(2);
  });
});

// ---- the #2740 map water zones, in the shape they are really read ----------------------------------------------------------------------
const G = 64;
function pointIn(shape, { x, y }) {
  if (shape.type === "rectangle") return x >= shape.x && x < shape.x + shape.width && y >= shape.y && y < shape.y + shape.height;
  const pts = [];
  for (let i = 0; i < shape.points.length; i += 2) pts.push([shape.points[i], shape.points[i + 1]]);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function sceneFromMap(map) {
  const regions = buildTerrainZoneRegionData(map, { gridSize: G }).map((d, i) => ({
    id: `r${i}`,
    behaviors: { contents: d.behaviors.map((b) => ({ ...b, disabled: false })) },
    testPoint: (p) => pointIn(d.shapes[0], p),
  }));
  return { regions: { contents: regions } };
}
const catalogue = JSON.parse(readFileSync(new URL("../data/encounter-maps.json", import.meta.url), "utf8")).maps;
const { maps } = parseCatalogueWithProblems(catalogue);
const tarn = maps.find((m) => m.id === "alpine-meadow-tarn");
const scene = sceneFromMap(tarn);
const tctx = makeTerrainContext(scene, G);
const cells = [];
for (let gx = 0; gx < 32; gx += 1) for (let gy = 0; gy < 18; gy += 1) cells.push(c(gx, gy));
const info = (cell) => terrainAt(scene, { x: cell.gx * G + G / 2, y: cell.gy * G + G / 2, elevation: 0 }, "land");
const smoothWater = cells.filter((x) => info(x).kinds.has("water") && info(x).difficulty === 0);
const rubbleWater = cells.filter((x) => info(x).kinds.has("water") && info(x).difficulty > 0);
const dryGround = cells.filter((x) => info(x).kinds.size === 0 && info(x).difficulty === 0);

describe("the generated #2740 map water zones (alpine-meadow-tarn: shallow margin, deep centre, rubble on the margin)", () => {
  it("the fixture really holds smooth water, water under a difficult zone, deep (submerged) water and dry ground", () => {
    expect(smoothWater.length).toBeGreaterThan(5);
    expect(rubbleWater.length).toBeGreaterThan(0);
    expect(dryGround.length).toBeGreaterThan(5);
    expect(smoothWater.some((x) => info(x).zones.some((z) => z.submerged))).toBe(true);
    const t = info(smoothWater[0]);
    expect(t.kinds instanceof Set).toBe(true);
    expect(t.zones[0]).toMatchObject({ kind: "water" });
  });
  it("a walker crosses every smooth water cell at cost 1 and pays the rubble extra over the margin; a plain creature crosses none", () => {
    const walk = buildCellCost(tctx, "land", walker, 0);
    const norm = buildCellCost(tctx, "land", plain, 0);
    for (const x of smoothWater) {
      expect(walk(x)).toBe(1);
      expect(norm(x)).toBe(Infinity);
    }
    for (const x of rubbleWater) {
      expect(walk(x)).toBe(1 + info(x).difficulty);
      expect(norm(x)).toBe(Infinity);
    }
    for (const x of dryGround) expect(walk(x)).toBe(norm(x));
  });
  it("lineIsAllWater: true for a smooth line, false for a line through dry ground or water under a difficult zone, false with no terrain", () => {
    const run = (row) => smoothWater.filter((x) => x.gy === row);
    const row = [...new Set(smoothWater.map((x) => x.gy))].find((r) => run(r).length >= 3);
    const line = run(row).slice(0, 3);
    expect(lineIsAllWater(tctx, line)).toBe(true);
    expect(lineIsAllWater(tctx, [...line, dryGround[0]])).toBe(false);
    expect(lineIsAllWater(tctx, [...line, rubbleWater[0]])).toBe(false);
    expect(lineIsAllWater(null, line)).toBe(false);
    expect(lineIsAllWater(tctx, [])).toBe(false);
  });
});

describe("lineIsAllWater on the plain { kinds, difficulty, zones } shape (#3258)", () => {
  const line = [c(0), c(1), c(2)];
  const water = { "0,0": ["water"], "1,0": ["water"], "2,0": ["water"] };
  it("is true for a clean water line and checks the elevation and mode it is given", () => {
    expect(lineIsAllWater(ctx(water), line)).toBe(true);
    expect(lineIsAllWater({ at: (cell, elevation, mode) => (elevation === 0 && mode === "land" ? ctx(water).at(cell) : { kinds: new Set(), difficulty: 0, zones: [] }) }, line)).toBe(true);
  });
  it("is false when any square is land, difficult, lava, chasm, forbidden, rubble, uneven, or has a land-scoped cost zone", () => {
    for (const bad of ["lava", "chasm", "forbidden", "rubble", "uneven", "climbable"]) {
      expect(lineIsAllWater(ctx({ ...water, "1,0": ["water", bad] }), line), bad).toBe(false);
    }
    expect(lineIsAllWater(ctx({ ...water, "1,0": [] }), line)).toBe(false);
    expect(lineIsAllWater(ctx(water, 1), line)).toBe(false);
    expect(lineIsAllWater(ctx({ ...water, "1,0": ["water", zone("rubble", { appliesToModes: ["land"] })] }), line)).toBe(false);
    expect(lineIsAllWater(ctx({ ...water, "1,0": ["water", zone("rubble", { levels: { land: 1 } })] }), line)).toBe(false);
  });
  it("checks every square of a large mover's footprint", () => {
    const big = ctx({ ...water, "0,1": ["water"], "1,1": ["water"], "2,1": [] });
    expect(lineIsAllWater(big, [c(0), c(1)], { footprint: { gw: 1, gh: 2 } })).toBe(true);
    expect(lineIsAllWater(big, [c(0), c(1), c(2)], { footprint: { gw: 1, gh: 2 } })).toBe(false);
  });
  it("fails closed when the terrain read throws or the context has no reader", () => {
    expect(lineIsAllWater({ at() { throw new Error("x"); } }, line)).toBe(false);
    expect(lineIsAllWater({}, line)).toBe(false);
    expect(lineIsAllWater(ctx(water), undefined)).toBe(false);
  });
  it("accepts a kinds array as well as a Set", () => {
    expect(lineIsAllWater({ at: () => ({ kinds: ["water"], difficulty: 0, zones: [{ kind: "water" }] }) }, line)).toBe(true);
  });
});
