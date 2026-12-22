// #3472: a creature that walks on liquids in general may cross lava; lava heat / immersion damage at turn start.
// Rules (GM Core, Lava Flows): heat "minor fire damage", immersion "massive fire damage each round"; defaults 2d6 / 20d6 are the owner's
// specifier calls inside the printed Environmental Damage ranges. Live shapes (pf2e 8.7.2): NPC immunities / resistances are Arrays of
// {type, value?}; a prepared Speed is `system.movement.speeds.<type>.value` (#3694; `attributes.speed` is deleted live); a spell entry is `type: "spell"`, slug "water-walk";
// terrainAt returns `{ kinds: Set, difficulty, zones }`; actor flags are read with getFlag. UNVERIFIED LIVE: the worker makes no live call.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { walksOnLiquid, walksOnWater, LIQUID_PASSIVES, WATER_PASSIVES } from "../scripts/water-walking.mjs";
import { buildCellCost } from "../scripts/terrain-modes.mjs";
import { makeTerrainContext, terrainAt, TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";
import { lavaDiceFrom, lavaDamageFor, onLavaTurnStart, DEFAULT_HEAT_DICE, DEFAULT_IMMERSION_DICE } from "../scripts/lava-surface.mjs";

const MOD = "pf2e-dungeon-crawl";
const spellItem = (name, slug = "water-walk") => ({ name, type: "spell", slug, system: { slug } });
const passive = (name, html) => ({ name, type: "action", slug: null, system: { slug: null, actionType: { value: "passive" }, description: { value: html } } });
const STRIDE_BOG = "<p>The bog strider can stand and move on the surface of water or other liquids without falling through. The bog strider can go underwater if they wish, but they must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";
const STRIDE_LOUSE = "<p>The ore louse can stand and move on the surface of water or other liquids without falling through. The ore louse can go underwater if it wishes, but it must Swim to do so.</p>";
const GLIDE = "<p>The quoppopak can stand and move on the surface of water or other liquids without falling through. It can go underwater if it wishes, but it must @UUID[Compendium.pf2e.actionspf2e.Item.Swim] to do so.</p>";
// A text that says only water / watery surfaces (the Tok-Nikrat Scouts' Water Stride is of this kind): not pinned, so no walker at all.
const STRIDE_WATER_ONLY = "<p>The scout can stride over watery surfaces and ignore difficult terrain caused by water or swamps.</p>";

const actorOf = ({ items = [], flag, fly = false, immunities = [], resistances = [] } = {}) => ({
  name: "Test", type: "npc", items: { contents: items },
  // #3694: the LIVE prepared shape (pf2e 8.7.2 prepareBaseData builds movement.speeds and deletes attributes.speed).
  system: { attributes: { immunities, resistances }, movement: { speeds: { land: { value: 25, base: 25 }, ...(fly ? { fly: { value: 40, base: 40 } } : {}) } } },
  getFlag: (scope, key) => (scope === MOD && key === "walkOnWater" ? flag : undefined),
});
const waterWalker = (extra) => actorOf({ items: [spellItem("Water Walk (Constant)")], ...extra });
const plain = (extra) => actorOf(extra);

// A lava terrain context (live shape: Region with a Terrain behavior; makeTerrainContext returns { at }).
const region = (kind) => ({ id: `r-${kind}`, behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, disabled: false, system: { kind } }], testPoint: () => true });
const sceneWith = (...kinds) => ({ id: "s1", grid: { size: 100, distance: 5 }, regions: kinds.map(region) });
const costOf = (scene, actor) => buildCellCost(makeTerrainContext(scene, 100), "land", actor, 0)({ gx: 1, gy: 1 });

describe("walksOnLiquid (#3472)", () => {
  it("is true for a constant Water Walk entry and false for an at-will one, a plain creature, the flag-only mount and a missing actor", () => {
    expect(walksOnLiquid(waterWalker())).toBe(true);
    expect(walksOnLiquid(actorOf({ items: [spellItem("Water Walk (At Will)")] }))).toBe(false);
    expect(walksOnLiquid(plain())).toBe(false);
    expect(walksOnLiquid(actorOf({ flag: true, items: [passive("Darkvision", "<p>x</p>")] }))).toBe(false);
    expect(walksOnLiquid(null)).toBe(false);
    expect(walksOnLiquid({ get items() { throw new Error("x"); } })).toBe(false);
  });
  it("is true for every pinned passive whose pack text says 'other liquids' (Bog Strider, Ore Louse, Quoppopak), in the plain items-array shape too", () => {
    for (const [name, html] of [["Water Stride", STRIDE_BOG], ["Water Stride", STRIDE_LOUSE], ["Water Glide", GLIDE]]) {
      expect(walksOnLiquid(actorOf({ items: [passive(name, html)] })), name).toBe(true);
      expect(walksOnLiquid({ items: [passive(name, html)] }), `${name} array`).toBe(true);
    }
    expect(LIQUID_PASSIVES.map((p) => p.descriptionHash).sort()).toEqual(WATER_PASSIVES.map((p) => p.descriptionHash).sort());
  });
  it("is false for a water-only Water Stride text (not pinned) and for a changed liquid text", () => {
    expect(walksOnLiquid(actorOf({ items: [passive("Water Stride", STRIDE_WATER_ONLY)] }))).toBe(false);
    expect(walksOnLiquid(actorOf({ items: [passive("Water Stride", STRIDE_BOG.replace("or other liquids", ""))] }))).toBe(false);
  });
});

describe("lava passability (#3472)", () => {
  it("a liquid-walker's land move enters lava; a plain creature, a water-only walker and a flag-only mount do not", () => {
    const lava = sceneWith("lava");
    expect(costOf(lava, waterWalker())).toBe(1);
    expect(costOf(lava, actorOf({ items: [passive("Water Stride", STRIDE_BOG)] }))).toBe(1);
    expect(costOf(lava, actorOf({ items: [passive("Water Glide", GLIDE)] }))).toBe(1);
    expect(costOf(lava, plain())).toBe(Infinity);
    expect(costOf(lava, actorOf({ flag: true }))).toBe(Infinity);
    expect(walksOnWater(actorOf({ items: [passive("Water Stride", STRIDE_WATER_ONLY)] }))).toBe(false);
    expect(costOf(lava, actorOf({ items: [passive("Water Stride", STRIDE_WATER_ONLY)] }))).toBe(Infinity);
  });
  it("the flag-only mount still crosses water, and a liquid-walker still cannot cross a chasm", () => {
    expect(costOf(sceneWith("water"), actorOf({ flag: true }))).toBe(1);
    expect(costOf(sceneWith("water"), waterWalker())).toBe(1);
    expect(costOf(sceneWith("chasm"), waterWalker())).toBe(Infinity);
  });
  it("a liquid-walker's CLIMB move stays barred by lava", () => {
    const cost = buildCellCost(makeTerrainContext(sceneWith("lava"), 100), "climb", waterWalker(), 0)({ gx: 1, gy: 1 });
    expect(cost).toBe(Infinity);
  });
});

describe("lavaDiceFrom (#3472)", () => {
  it("accepts a single NdM term (trimmed, case-folded) and falls back with a warning on anything else", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(lavaDiceFrom("3d6", "2d6")).toBe("3d6");
    expect(lavaDiceFrom(" 4D8 ", "2d6")).toBe("4d8");
    expect(warn).not.toHaveBeenCalled();
    for (const bad of ["", "abc", "2d6+1", "0d6", "2d1", 7, null, undefined, "2d6 fire"]) expect(lavaDiceFrom(bad, "2d6"), String(bad)).toBe("2d6");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
  it("defaults are 2d6 heat and 20d6 immersion", () => {
    expect(DEFAULT_HEAT_DICE).toBe("2d6");
    expect(DEFAULT_IMMERSION_DICE).toBe("20d6");
  });
});

describe("lavaDamageFor (#3472)", () => {
  const dice = { heat: "2d6", immersion: "20d6" };
  it("is null with no lava (a Set, an Array, or unreadable kinds)", () => {
    expect(lavaDamageFor(plain(), new Set(["water"]), dice)).toBeNull();
    expect(lavaDamageFor(plain(), ["stone"], dice)).toBeNull();
    expect(lavaDamageFor(plain(), null, dice)).toBeNull();
  });
  it("heat for a liquid-walker or a flier, immersion for everything else", () => {
    expect(lavaDamageFor(waterWalker(), new Set(["lava"]), dice)).toEqual({ formula: "2d6", kind: "heat" });
    expect(lavaDamageFor(plain({ fly: true }), ["lava"], dice)).toEqual({ formula: "2d6", kind: "heat" });
    expect(lavaDamageFor(plain(), new Set(["lava"]), dice)).toEqual({ formula: "20d6", kind: "immersion" });
    expect(lavaDamageFor(actorOf({ flag: true }), new Set(["lava"]), dice)).toEqual({ formula: "20d6", kind: "immersion" });
  });
});

describe("onLavaTurnStart (#3472)", () => {
  const combatantOf = (actor, scene = sceneWith("lava")) => ({ id: "c1", name: "Test", isDefeated: false, actor, token: { id: "t1", x: 100, y: 100, width: 1, height: 1, elevation: 0, parent: scene } });
  const depsOf = (over = {}) => {
    const applied = [];
    const posts = [];
    return {
      applied, posts,
      deps: {
        terrainAt,
        settings: { heat: "2d6", immersion: "20d6" },
        rollFire: vi.fn(async (formula) => ({ formula, fake: true })),
        applyDamage: vi.fn(async (...args) => { applied.push(args); }),
        post: vi.fn(async (html) => { posts.push(html); }),
        ...over,
      },
    };
  };

  it("a Water Walk creature on lava takes 2d6 fire through the shared applier (full damage, no IWR bypass), one card", async () => {
    const { deps, applied, posts } = depsOf();
    const c = combatantOf(waterWalker());
    await onLavaTurnStart(c, deps);
    expect(deps.rollFire).toHaveBeenCalledWith("2d6");
    expect(applied).toHaveLength(1);
    expect(applied[0][0]).toEqual({ formula: "2d6", fake: true });
    expect(applied[0][1]).toBe(c);
    expect(applied[0][2]).toBeUndefined();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatch(/heat/i);
  });
  it("a plain creature on lava takes 20d6; a flier takes only 2d6", async () => {
    let r = depsOf();
    await onLavaTurnStart(combatantOf(plain()), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("20d6");
    expect(r.posts[0]).toMatch(/immers/i);
    r = depsOf();
    await onLavaTurnStart(combatantOf(plain({ fly: true })), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("2d6");
  });
  it("fire immunity and resistance are not bypassed: the applier is called with no bypass option, so the damage path decides", async () => {
    const { deps, applied } = depsOf();
    await onLavaTurnStart(combatantOf(plain({ immunities: [{ type: "fire" }], resistances: [{ type: "fire", value: 10 }] })), deps);
    expect(applied).toHaveLength(1);
    expect(JSON.stringify(applied[0].slice(2))).not.toMatch(/skipIWR|bypass/);
  });
  it("does nothing off lava, for a defeated combatant, with no token, or with no scene; never throws", async () => {
    for (const c of [combatantOf(plain(), sceneWith("water")), { ...combatantOf(plain()), isDefeated: true }, { ...combatantOf(plain()), token: null }, combatantOf(plain(), null)]) {
      const { deps } = depsOf();
      await expect(onLavaTurnStart(c, deps)).resolves.toBeUndefined();
      expect(deps.applyDamage).not.toHaveBeenCalled();
    }
    const { deps } = depsOf({ applyDamage: vi.fn(async () => { throw new Error("boom"); }) });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(onLavaTurnStart(combatantOf(plain()), deps)).resolves.toBeUndefined();
    err.mockRestore();
  });
  it("a creature standing beside lava (the lava region does not contain its square) is untouched", async () => {
    const lava = sceneWith("lava");
    lava.regions[0].testPoint = () => false;
    const { deps } = depsOf();
    await onLavaTurnStart(combatantOf(plain(), lava), deps);
    expect(deps.applyDamage).not.toHaveBeenCalled();
  });
  it("the two settings change the dice and an invalid value falls back to the default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let r = depsOf({ settings: { heat: "3d6", immersion: "25d6" } });
    await onLavaTurnStart(combatantOf(waterWalker()), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("3d6");
    r = depsOf({ settings: { heat: "3d6", immersion: "25d6" } });
    await onLavaTurnStart(combatantOf(plain()), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("25d6");
    r = depsOf({ settings: { heat: "nonsense", immersion: "" } });
    await onLavaTurnStart(combatantOf(waterWalker()), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("2d6");
    r = depsOf({ settings: { heat: "nonsense", immersion: "" } });
    await onLavaTurnStart(combatantOf(plain()), r.deps);
    expect(r.deps.rollFire).toHaveBeenCalledWith("20d6");
    warn.mockRestore();
  });
  it("reads terrain with the token's centre (a 2x2 token) and tolerates a terrainAt that returns Array kinds", async () => {
    const seen = [];
    const { deps } = depsOf({ terrainAt: (scene, point) => { seen.push(point); return { kinds: ["lava"] }; } });
    const c = combatantOf(plain());
    c.token = { ...c.token, x: 200, y: 300, width: 2, height: 2, elevation: 5 };
    await onLavaTurnStart(c, deps);
    expect(seen[0]).toEqual({ x: 300, y: 400, elevation: 5 });
    expect(deps.applyDamage).toHaveBeenCalled();
  });
});

// Each LIQUID_PASSIVES pin must be a pack text that says "other liquids" (skips without the pinned pf2e checkout).
const data = checkPf2eDataDir();
describe("LIQUID_PASSIVES are pack texts that say 'other liquids' (#3472)", () => {
  it.skipIf(data.missing)("Bog Strider, Ore Louse and Quoppopak texts contain 'other liquids' and hash to the pins", () => {
    const pack = (file) => JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8"));
    const hashes = [];
    for (const [file, name] of [["pathfinder-bestiary-2/bog-strider.json", "Water Stride"], ["rage-of-elements-bestiary/ore-louse.json", "Water Stride"], ["pathfinder-bestiary-2/quoppopak.json", "Water Glide"]]) {
      const item = pack(file).items.find((i) => i.name === name);
      expect(item.system.description.value, file).toMatch(/water or other liquids/);
      hashes.push(descriptionHash(item.system.description.value));
    }
    expect(hashes.sort()).toEqual(LIQUID_PASSIVES.map((p) => p.descriptionHash).sort());
  });
});

// module.mjs wiring (source pin: the module cannot be loaded here): the two settings, the GM-gated startTurn hook, full damage through the shared applier.
describe("module.mjs wires lava damage (#3472)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers both world settings with the defaults and the hook is active-GM gated", () => {
    expect(src).toMatch(/game\.settings\.register\(MODULE_ID, LAVA_HEAT_SETTING,[^]*?scope: "world"[^]*?default: DEFAULT_HEAT_DICE/);
    expect(src).toMatch(/game\.settings\.register\(MODULE_ID, LAVA_IMMERSION_SETTING,[^]*?scope: "world"[^]*?default: DEFAULT_IMMERSION_DICE/);
    expect(src).toMatch(/Hooks\.on\("pf2e\.startTurn", function lavaStartTurn\(combatant\) \{\s*if \(!isActiveGmForRegeneration\(\)\) return null;\s*return onLavaTurnStart\(/);
  });
  it("applies full fire damage ('failure') with no skipIWR or bypass, marked not-area", () => {
    const line = src.split("\n").find((l) => l.includes('applyBasicSaveDamage(roll, "failure", target, attacker ?? null)'));
    expect(line).toBeTruthy();
    expect(line).toMatch(/\/\/ not-area: surface heat\/immersion, no area text \(#3472\)/);
    expect(line).not.toMatch(/skipIWR|bypass/);
    expect(src).toMatch(/new DamageRollClass\(`\(\$\{formula\}\)\[fire\]`\)/);
  });
});

describe("fly Speed live shape (#3694)", () => {
  const dice = { heat: "2d6", immersion: "20d6" };
  it("a flier (movement.speeds.fly.value 60, a Harpy-like NPC) takes heat, a walker immersion, a liquid-walker heat", () => {
    expect(lavaDamageFor({ type: "npc", system: { movement: { speeds: { land: { value: 20 }, fly: { value: 60 } } } } }, ["lava"], dice)).toEqual({ formula: "2d6", kind: "heat" });
    expect(lavaDamageFor(plain(), ["lava"], dice)).toEqual({ formula: "20d6", kind: "immersion" });
    expect(lavaDamageFor(waterWalker(), ["lava"], dice)).toEqual({ formula: "2d6", kind: "heat" });
  });
  it("a character-shaped actor with a fly Speed takes heat; fly 0 or the old otherSpeeds-only shape does not count", () => {
    expect(lavaDamageFor({ type: "character", system: { movement: { speeds: { land: { value: 25 }, fly: { value: 30 } } } } }, ["lava"], dice).kind).toBe("heat");
    expect(lavaDamageFor({ type: "npc", system: { movement: { speeds: { land: { value: 25 }, fly: { value: 0 } } } } }, ["lava"], dice).kind).toBe("immersion");
    expect(lavaDamageFor({ type: "npc", system: { attributes: { speed: { value: 25, otherSpeeds: [{ type: "fly", value: 40 }] } } } }, ["lava"], dice).kind).toBe("immersion");
  });
});
