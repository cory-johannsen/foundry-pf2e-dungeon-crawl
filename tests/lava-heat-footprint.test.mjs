// #3668 + #3669: lava heat before contact, a flier by token ELEVATION (not fly Speed), a Large token's whole footprint.
// Written FIRST (red captured before scripts/lava-surface.mjs changed). Live shapes (plan table): token elevation a number on the TokenDocument;
// a prepared Speed is system.movement.speeds.<kind>.value (#3694); terrainAt returns { kinds: Set }; footprint = width/height squares at x/y px.
// UNVERIFIED LIVE until the ops-verifier's probe lands on #3668: the elevation type, region.testPoint at a square centre, the proximity measure.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { terrainAt, TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";
import {
  lavaSquaresUnder, nearLava, isAirborne, lavaDamageFor, lavaHeatFeetFrom, onLavaTurnStart, DEFAULT_HEAT_FEET,
} from "../scripts/lava-surface.mjs";

const MOD = "pf2e-dungeon-crawl";
const G = 100;
const dice = { heat: "2d6", immersion: "20d6" };

/** A scene whose one lava Region contains exactly the given {gx,gy} squares (testPoint takes the object form {x, y, elevation}). */
const sceneOf = (cells, over = {}) => {
  const keys = new Set(cells.map((c) => `${c.gx},${c.gy}`));
  return {
    id: "s1", grid: { size: G, distance: 5 },
    regions: [{ id: "r1", behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, disabled: false, system: { kind: "lava" } }], testPoint: (p) => keys.has(`${Math.floor(p.x / G)},${Math.floor(p.y / G)}`) }],
    ...over,
  };
};
const block = (gx0, gy0, w, h) => Array.from({ length: w * h }, (_, i) => ({ gx: gx0 + (i % w), gy: gy0 + Math.floor(i / w) }));
const LAVA3 = block(5, 5, 3, 3); // a 3x3 lava region at squares 5..7
const tokenAt = (gx, gy, { size = 1, elevation = 0 } = {}) => ({ id: "t1", x: gx * G, y: gy * G, width: size, height: size, elevation });
const actorOf = ({ fly = 0, walker = false } = {}) => ({
  name: "Test", type: "npc",
  items: { contents: walker ? [{ name: "Water Walk (Constant)", type: "spell", slug: "water-walk", system: { slug: "water-walk" } }] : [] },
  system: { attributes: { immunities: [], resistances: [] }, movement: { speeds: { land: { value: 25 }, ...(fly ? { fly: { value: fly } } : {}) } } },
  getFlag: () => undefined,
});

describe("lavaSquaresUnder (#3669): the whole footprint, read at each square's centre", () => {
  it("counts a 1x1 on lava, a 1x1 off lava, and a 2x2 with 4, 3, 2, 1 and 0 of its squares in lava", () => {
    const s = sceneOf(LAVA3);
    expect(lavaSquaresUnder(s, tokenAt(6, 6), terrainAt)).toEqual({ total: 1, inLava: 1 });
    expect(lavaSquaresUnder(s, tokenAt(2, 2), terrainAt)).toEqual({ total: 1, inLava: 0 });
    expect(lavaSquaresUnder(s, tokenAt(6, 6, { size: 2 }), terrainAt)).toEqual({ total: 4, inLava: 4 });
    expect(lavaSquaresUnder(sceneOf(block(5, 5, 2, 2).concat([{ gx: 6, gy: 6 }]).filter((c) => !(c.gx === 6 && c.gy === 5))), tokenAt(5, 5, { size: 2 }), terrainAt)).toEqual({ total: 4, inLava: 3 });
    expect(lavaSquaresUnder(s, tokenAt(7, 6, { size: 2 }), terrainAt)).toEqual({ total: 4, inLava: 2 });
    expect(lavaSquaresUnder(s, tokenAt(7, 7, { size: 2 }), terrainAt)).toEqual({ total: 4, inLava: 1 });
    expect(lavaSquaresUnder(s, tokenAt(8, 8, { size: 2 }), terrainAt)).toEqual({ total: 4, inLava: 0 });
  });
  it("reads the ground: a token at elevation 10 over the lava still has its squares in lava", () => {
    expect(lavaSquaresUnder(sceneOf(LAVA3), tokenAt(6, 6, { elevation: 10 }), terrainAt)).toEqual({ total: 1, inLava: 1 });
  });
  it("never throws: a missing scene, token or terrainAt reads as no lava squares", () => {
    expect(lavaSquaresUnder(null, tokenAt(6, 6), terrainAt)).toEqual({ total: 0, inLava: 0 });
    expect(lavaSquaresUnder(sceneOf(LAVA3), null, terrainAt)).toEqual({ total: 0, inLava: 0 });
    expect(lavaSquaresUnder(sceneOf(LAVA3), tokenAt(6, 6), () => { throw new Error("x"); })).toEqual({ total: 0, inLava: 0 });
  });
});

describe("nearLava (#3668): some footprint square within `feet` of a lava square", () => {
  const s = sceneOf(LAVA3);
  it("5 ft reaches the adjacent square (orthogonal and diagonal), not 10 ft; 10 ft reaches 10 ft; 0 reaches nothing", () => {
    expect(nearLava(s, tokenAt(4, 6), terrainAt, 5)).toBe(true);
    expect(nearLava(s, tokenAt(4, 4), terrainAt, 5)).toBe(true);
    expect(nearLava(s, tokenAt(3, 6), terrainAt, 5)).toBe(false);
    expect(nearLava(s, tokenAt(3, 6), terrainAt, 10)).toBe(true);
    expect(nearLava(s, tokenAt(4, 6), terrainAt, 0)).toBe(false);
  });
  it("a Large token is near when ANY of its squares is: 2x2 at (3,6) has a square at 4,6 (adjacent)", () => {
    expect(nearLava(s, tokenAt(3, 6, { size: 2 }), terrainAt, 5)).toBe(true);
    expect(nearLava(s, tokenAt(2, 6, { size: 2 }), terrainAt, 5)).toBe(false);
  });
  it("a creature far above the lava is still near it (vertical reach is not modelled: elevation does not escape the heat)", () => {
    expect(nearLava(s, tokenAt(4, 6, { elevation: 10 }), terrainAt, 5)).toBe(true);
  });
  it("never throws on unreadable input", () => {
    expect(nearLava(null, tokenAt(4, 6), terrainAt, 5)).toBe(false);
    expect(nearLava(s, tokenAt(4, 6), () => { throw new Error("x"); }, 5)).toBe(false);
    expect(nearLava(s, tokenAt(4, 6), terrainAt, NaN)).toBe(false);
  });
});

describe("isAirborne (#3669): by token elevation, never by fly Speed", () => {
  it("is true above 0 on a token or its document; false at 0, negative, missing or unreadable", () => {
    expect(isAirborne(tokenAt(1, 1, { elevation: 10 }))).toBe(true);
    expect(isAirborne({ document: { elevation: 5 } })).toBe(true);
    for (const e of [0, -5, undefined, null, "x", NaN]) expect(isAirborne(tokenAt(1, 1, { elevation: e }))).toBe(false);
    expect(isAirborne(null)).toBe(false);
  });
});

describe("lavaDamageFor (#3668, #3669): the rules", () => {
  const dmg = (actor, token, squares, near) => lavaDamageFor(actor, token, squares, near, dice);
  const g = tokenAt(6, 6);
  it("a creature on lava takes immersion (a flier at elevation 0 included: a fly Speed no longer decides)", () => {
    expect(dmg(actorOf(), g, { total: 1, inLava: 1 }, false)).toEqual({ formula: "20d6", kind: "immersion" });
    expect(dmg(actorOf({ fly: 60 }), g, { total: 1, inLava: 1 }, false)).toEqual({ formula: "20d6", kind: "immersion" });
  });
  it("an airborne creature above lava takes heat only, with or without a fly Speed", () => {
    const up = tokenAt(6, 6, { elevation: 10 });
    expect(dmg(actorOf({ fly: 60 }), up, { total: 1, inLava: 1 }, true)).toEqual({ formula: "2d6", kind: "heat" });
    expect(dmg(actorOf(), up, { total: 1, inLava: 1 }, true)).toEqual({ formula: "2d6", kind: "heat" });
  });
  it("a liquid-walker on lava takes heat", () => {
    expect(dmg(actorOf({ walker: true }), g, { total: 1, inLava: 1 }, false)).toEqual({ formula: "2d6", kind: "heat" });
  });
  it("a Large token: half or more of its squares in lava is immersion (4/4, 3/4, 2/4), fewer is contact heat (1/4)", () => {
    for (const n of [4, 3, 2]) expect(dmg(actorOf(), g, { total: 4, inLava: n }, true).kind, `${n}/4`).toBe("immersion");
    expect(dmg(actorOf(), g, { total: 4, inLava: 1 }, true)).toEqual({ formula: "2d6", kind: "contact" });
  });
  it("a Large liquid-walker or flier with most squares in lava takes heat, not immersion", () => {
    expect(dmg(actorOf({ walker: true }), g, { total: 4, inLava: 3 }, true).kind).toBe("heat");
    expect(dmg(actorOf(), tokenAt(6, 6, { size: 2, elevation: 5 }), { total: 4, inLava: 3 }, true).kind).toBe("heat");
  });
  it("off the lava but near it: proximity heat; off and not near: nothing", () => {
    expect(dmg(actorOf(), g, { total: 1, inLava: 0 }, true)).toEqual({ formula: "2d6", kind: "proximity" });
    expect(dmg(actorOf(), g, { total: 1, inLava: 0 }, false)).toBeNull();
  });
  it("never both: a creature on lava gets exactly one result", () => {
    expect(dmg(actorOf(), g, { total: 1, inLava: 1 }, true).kind).toBe("immersion");
  });
  it("never throws on a missing actor or squares", () => {
    expect(dmg(null, g, { total: 1, inLava: 1 }, false)).toBeNull();
    expect(dmg(actorOf(), g, null, false)).toBeNull();
  });
});

describe("lavaHeatFeetFrom (#3668): the world setting", () => {
  it("accepts 0, 5, 10 (a number or a numeric string) and falls back to 5 with a warning on a negative, NaN or text", () => {
    expect(DEFAULT_HEAT_FEET).toBe(5);
    expect(lavaHeatFeetFrom(0)).toBe(0);
    expect(lavaHeatFeetFrom(5)).toBe(5);
    expect(lavaHeatFeetFrom(10)).toBe(10);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const bad of ["x", -5, NaN, undefined, null, Infinity]) expect(lavaHeatFeetFrom(bad), String(bad)).toBe(5);
    expect(warn).toHaveBeenCalledTimes(6);
    warn.mockRestore();
  });
});

describe("onLavaTurnStart (#3668, #3669): the flow", () => {
  const combatantOf = (actor, token, scene) => ({ id: "c1", name: "Test", isDefeated: false, actor, token: { ...token, parent: scene } });
  const depsOf = (over = {}) => {
    const applied = [];
    const posts = [];
    return {
      applied, posts,
      deps: {
        terrainAt, settings: { heat: "2d6", immersion: "20d6", heatFeet: 5 },
        rollFire: vi.fn(async (formula) => ({ formula, fake: true })),
        applyFire: vi.fn(async (...args) => { applied.push(args); }),
        post: vi.fn(async (html) => { posts.push(html); }),
        ...over,
      },
    };
  };
  const run = async (actor, token, settings) => {
    const r = depsOf(settings ? { settings: { heat: "2d6", immersion: "20d6", ...settings } } : {});
    await onLavaTurnStart(combatantOf(actor, token, sceneOf(LAVA3)), r.deps);
    return r;
  };
  it("a creature 5 ft from the lava takes 2d6 heat with the emanation area option; 10 ft takes none; heatFeet 10 reaches it; 0 turns the reach off", async () => {
    let r = await run(actorOf(), tokenAt(4, 6));
    expect(r.deps.rollFire).toHaveBeenCalledWith("2d6");
    expect(r.applied[0][3]).toEqual({ rollOptions: ["area-damage"], reactions: false }); // #4318: environment, no reaction
    expect(r.posts[0]).toMatch(/nearby|heat/i);
    r = await run(actorOf(), tokenAt(3, 6));
    expect(r.deps.applyFire).not.toHaveBeenCalled();
    r = await run(actorOf(), tokenAt(3, 6), { heatFeet: 10 });
    expect(r.deps.applyFire).toHaveBeenCalledTimes(1);
    r = await run(actorOf(), tokenAt(4, 6), { heatFeet: 0 });
    expect(r.deps.applyFire).not.toHaveBeenCalled();
  });
  it("heatFeet 0 leaves on-lava damage unchanged (immersion, no area option)", async () => {
    const r = await run(actorOf(), tokenAt(6, 6), { heatFeet: 0 });
    expect(r.deps.rollFire).toHaveBeenCalledWith("20d6");
    expect(r.applied[0][3]).toEqual({ rollOptions: [], reactions: false });
    expect(r.posts[0]).toMatch(/immers/i);
  });
  it("immersion carries no area option; contact heat (1 of 4 squares) carries it; the card names what applied", async () => {
    let r = await run(actorOf(), tokenAt(7, 6, { size: 2 }));
    expect(r.deps.rollFire).toHaveBeenCalledWith("20d6");
    expect(r.applied[0][3]).toEqual({ rollOptions: [], reactions: false });
    r = await run(actorOf(), tokenAt(7, 7, { size: 2 }));
    expect(r.deps.rollFire).toHaveBeenCalledWith("2d6");
    expect(r.applied[0][3]).toEqual({ rollOptions: ["area-damage"], reactions: false }); // #4318: environment, no reaction
    expect(r.posts[0]).toMatch(/contact/i);
  });
  it("a flier at elevation 0 on lava takes immersion; at elevation 10 above it only heat; a creature takes one hit only", async () => {
    let r = await run(actorOf({ fly: 60 }), tokenAt(6, 6));
    expect(r.deps.rollFire).toHaveBeenCalledWith("20d6");
    r = await run(actorOf({ fly: 60 }), tokenAt(6, 6, { elevation: 10 }));
    expect(r.deps.rollFire).toHaveBeenCalledWith("2d6");
    expect(r.applied).toHaveLength(1);
    expect(r.applied[0][3]).toEqual({ rollOptions: ["area-damage"], reactions: false }); // #4318: environment, no reaction
  });
  it("fire immunity is not bypassed (the applier gets no bypass option); a bad scene, token or setting never throws", async () => {
    const r = await run(actorOf(), tokenAt(4, 6));
    expect(JSON.stringify(r.applied[0].slice(2))).not.toMatch(/skipIWR|bypass/);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r2 = await run(actorOf(), tokenAt(4, 6), { heatFeet: "x" });
    expect(r2.deps.applyFire).toHaveBeenCalledTimes(1); // the default 5 ft
    warn.mockRestore();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = depsOf({ applyFire: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(onLavaTurnStart(combatantOf(actorOf(), tokenAt(6, 6), sceneOf(LAVA3)), d.deps)).resolves.toBeUndefined();
    err.mockRestore();
  });
});

describe("module.mjs registers lavaHeatFeet (#3668)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  it("is a world, restricted Number setting defaulting to 5 with a name and hint, read into the lava hook", () => {
    expect(src).toMatch(/game\.settings\.register\(MODULE_ID, LAVA_HEAT_FEET_SETTING,[^]*?scope: "world"[^]*?type: Number[^]*?default: DEFAULT_HEAT_FEET/);
    expect(src).toMatch(/restricted: true/);
    expect(src).toMatch(/heatFeet: game\.settings\.get\(MODULE_ID, LAVA_HEAT_FEET_SETTING\)/);
    expect(typeof lang["PF2EDC.Settings.LavaHeatFeet.Name"]).toBe("string");
    expect(lang["PF2EDC.Settings.LavaHeatFeet.Hint"]).toMatch(/0/);
  });
  it("forwards rollOptions to the shared applier and no longer claims the heat is not area damage", () => {
    expect(src).toMatch(/applyFire: \(roll, target, attacker, opts\) => applyBasicSaveDamage\(roll, "failure", target, attacker \?\? null, opts \?\? \{\}\)/);
    expect(src).not.toMatch(/not-area: surface heat\/immersion/);
  });
  it("the old 'flies' wording is gone from the two lava hints", () => {
    expect(lang["PF2EDC.Settings.LavaHeatDice.Hint"]).not.toMatch(/flies/);
    expect(lang["PF2EDC.Region.Terrain.KindHint"] ?? "").not.toMatch(/flies/);
  });
});
