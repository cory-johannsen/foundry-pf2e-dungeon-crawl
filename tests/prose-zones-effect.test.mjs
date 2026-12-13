import { describe, it, expect, vi } from "vitest";
import {
  createZone, removeZone, removeAllZones, sweepExpiredZones, removeZonesOfDefeatedSource, buildZoneRegionData,
  onZoneEffectEvent, whoMatches, ZONE_EFFECT_BEHAVIOR_TYPE, TERRAIN_BEHAVIOR_TYPE, ZONE_EFFECT_WHO,
} from "../scripts/prose-zones.mjs";
import { readFileSync } from "node:fs";

const MODULE_ID = "pf2e-dungeon-crawl";
const EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.weakness";

/** A scene with regions and tokens; `inside` lists the token ids a region contains. */
function fakeScene(tokenDefs = []) {
  const regions = [];
  const inside = new Set();
  let n = 0;
  const tokens = tokenDefs.map((t, i) => ({ id: t.id, x: i * 1000, y: 0, width: 1, height: 1, elevation: 0, actor: { id: `a-${t.id}`, items: [] }, parent: null, ...t }));
  const scene = {
    grid: { size: 100, distance: 5 },
    tokens: { contents: tokens },
    regions: { get contents() { return regions; }, get: (id) => regions.find((r) => r.id === id) },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => {
      const region = {
        id: `r${++n}`, ...d,
        getFlag: (ns, key) => region.flags?.[ns]?.[key],
        testPoint: (p) => tokens.some((t) => inside.has(t.id) && t.x + 50 === p.x),
        update: vi.fn(),
      };
      regions.push(region);
      return region;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const id of ids) regions.splice(regions.findIndex((r) => r.id === id), 1); }),
  };
  for (const t of tokens) t.parent = scene;
  return { scene, regions, tokens, inside };
}

/** Injected deps: effects live in `actor.items` as `{ flags }`. */
function makeDeps(disposition = {}) {
  return {
    fromUuid: vi.fn(async (uuid) => ({ toObject: () => ({ name: "Weakness", type: "effect", flags: { pf2e: { x: 1 } }, uuid }) })),
    createEffectOn: vi.fn(async (actor, source) => { actor.items.push(source); }),
    holdsEffect: (actor, regionId) => actor.items.some((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId === regionId),
    removeEffectFrom: vi.fn(async (actor, regionId) => { actor.items = actor.items.filter((i) => i.flags?.[MODULE_ID]?.zoneEffect?.regionId !== regionId); }),
    dispositionOf: (id) => disposition[id] ?? 0,
  };
}

const params = (extra = {}) => ({
  name: "Conductive Downpour", shape: "emanation", distanceFeet: 60, center: { x: 250, y: 250 }, tokenRadiusPx: 50,
  terrain: { kind: "rubble", levels: { fly: 2, land: 1, climb: 1 }, exemptIfSpeed: "swim" }, durationSeconds: 60, followsSource: true,
  sourceTokenId: "src", itemKey: "conductive-downpour|npc", effect: { uuid: EFFECT_UUID, who: "any" }, ...extra,
});
const opts = (deps) => ({ worldTime: 0, behaviorRegistered: true, zoneEffectRegistered: true, zoneEffectDeps: deps });

describe("zone effect creation (#1762)", () => {
  it("carries both the terrain and the zone-effect behavior, and the effect in the zone flag", () => {
    const data = buildZoneRegionData({ ...params(), behaviorRegistered: true });
    expect(data.behaviors.map((b) => b.type)).toEqual([TERRAIN_BEHAVIOR_TYPE, ZONE_EFFECT_BEHAVIOR_TYPE]);
    expect(data.flags[MODULE_ID].zone.effect).toEqual({ uuid: EFFECT_UUID, who: "any" });
  });
  it("an effect-only zone (no terrain) carries just the zone-effect behavior", () => {
    const data = buildZoneRegionData({ ...params(), terrain: undefined, behaviorRegistered: true });
    expect(data.behaviors.map((b) => b.type)).toEqual([ZONE_EFFECT_BEHAVIOR_TYPE]);
  });
  it("a zone without an effect is unchanged", () => {
    const { effect, ...rest } = params();
    const data = buildZoneRegionData({ ...rest, behaviorRegistered: true });
    expect(data.behaviors.map((b) => b.type)).toEqual([TERRAIN_BEHAVIOR_TYPE]);
    expect(data.flags[MODULE_ID].zone).not.toHaveProperty("effect");
  });
  it("rejects an unknown who and an unregistered zone-effect behavior", async () => {
    const { scene } = fakeScene();
    await expect(createZone(scene, params({ effect: { uuid: EFFECT_UUID, who: "everyone" } }), opts(makeDeps()))).rejects.toThrow(/who/);
    await expect(createZone(scene, params(), { ...opts(makeDeps()), zoneEffectRegistered: false })).rejects.toThrow(/not registered/);
  });
  it("applies the effect to every token already inside, once, flagged with the region id and NOT agentSelfEffect", async () => {
    const { scene, tokens, inside } = fakeScene([{ id: "src" }, { id: "a" }, { id: "far" }]);
    inside.add("src"); inside.add("a");
    const deps = makeDeps();
    const { regionId } = await createZone(scene, params(), opts(deps));
    expect(tokens[0].actor.items).toHaveLength(1);
    expect(tokens[1].actor.items).toHaveLength(1);
    expect(tokens[2].actor.items).toHaveLength(0);
    const flags = tokens[1].actor.items[0].flags[MODULE_ID];
    expect(flags).toEqual({ zoneEffect: { regionId } });
    expect(flags.agentSelfEffect).toBeUndefined();
    expect(tokens[1].actor.items[0]).not.toHaveProperty("_id");
  });
});

describe("onZoneEffectEvent (#1762)", () => {
  async function setup(who = "any", disposition = {}) {
    const f = fakeScene([{ id: "src" }, { id: "a" }]);
    const deps = makeDeps(disposition);
    const { regionId } = await createZone(f.scene, params({ effect: { uuid: EFFECT_UUID, who } }), opts(deps));
    return { ...f, deps, region: f.regions[0], regionId };
  }
  it("enter gives the effect once (a second entry does not stack), exit removes it", async () => {
    const { tokens, deps, region, regionId } = await setup();
    const a = tokens[1];
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: a }, deps);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: a }, deps);
    expect(a.actor.items).toHaveLength(1);
    expect(a.actor.items[0].flags[MODULE_ID].zoneEffect.regionId).toBe(regionId);
    await onZoneEffectEvent({ event: "exit", region, tokenDocument: a }, deps);
    expect(a.actor.items).toHaveLength(0);
  });
  it("#1593: two concurrent enters (creation sweep + enter event) give the effect once", async () => {
    const { tokens, deps, region } = await setup();
    const a = tokens[1];
    await Promise.all([
      onZoneEffectEvent({ event: "enter", region, tokenDocument: a }, deps),
      onZoneEffectEvent({ event: "enter", region, tokenDocument: a }, deps),
      onZoneEffectEvent({ event: "enter", region, tokenDocument: a }, deps),
    ]);
    expect(a.actor.items).toHaveLength(1);
    expect(deps.createEffectOn).toHaveBeenCalledTimes(1);
  });
  it("#1593: the creation sweep racing an enter event gives each occupant one copy", async () => {
    const f = fakeScene([{ id: "src" }, { id: "a" }]);
    f.inside.add("a");
    const deps = makeDeps();
    const zoneP = createZone(f.scene, params(), opts(deps));
    await Promise.resolve();
    const region = f.regions[0];
    const enter = region ? onZoneEffectEvent({ event: "enter", region, tokenDocument: f.tokens[1] }, deps) : null;
    await Promise.all([zoneP, enter]);
    expect(f.tokens[1].actor.items).toHaveLength(1);
  });
  it("ignores a region with no zone effect and a token with no actor", async () => {
    const { tokens, deps } = await setup();
    await onZoneEffectEvent({ event: "enter", region: { id: "x", getFlag: () => ({ itemKey: "k" }) }, tokenDocument: tokens[1] }, deps);
    expect(tokens[1].actor.items).toHaveLength(0);
    const { region } = await setup();
    await expect(onZoneEffectEvent({ event: "enter", region, tokenDocument: { id: "z", actor: null } }, deps)).resolves.toBeUndefined();
  });
  it("who notSource skips the source token", async () => {
    const { tokens, deps, region } = await setup("notSource");
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[0] }, deps);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[1] }, deps);
    expect(tokens[0].actor.items).toHaveLength(0);
    expect(tokens[1].actor.items).toHaveLength(1);
  });
  it("who foes gives it only to a different disposition", async () => {
    const { tokens, deps, region } = await setup("foes", { src: -1, a: 1 });
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[1] }, deps);
    expect(tokens[1].actor.items).toHaveLength(1);
  });
  it("a failing effect lookup never throws", async () => {
    const { tokens, deps, region } = await setup();
    deps.fromUuid = vi.fn(async () => null);
    await expect(onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[1] }, deps)).resolves.toBeUndefined();
    expect(tokens[1].actor.items).toHaveLength(0);
  });
});

describe("whoMatches (#1762)", () => {
  const d = { src: -1, ally: -1, foe: 1 };
  const disp = (id) => d[id];
  const tok = (id) => ({ id });
  it("any matches everyone", () => expect(whoMatches("any", "src", tok("foe"), disp)).toBe(true));
  it("undefined who defaults to any", () => expect(whoMatches(undefined, "src", tok("foe"), disp)).toBe(true));
  it("notSource excludes only the source", () => {
    expect(whoMatches("notSource", "src", tok("src"), disp)).toBe(false);
    expect(whoMatches("notSource", "src", tok("foe"), disp)).toBe(true);
  });
  it("foes / allies are relative to the source", () => {
    expect(whoMatches("foes", "src", tok("foe"), disp)).toBe(true);
    expect(whoMatches("foes", "src", tok("ally"), disp)).toBe(false);
    expect(whoMatches("allies", "src", tok("ally"), disp)).toBe(true);
    expect(whoMatches("allies", "src", tok("foe"), disp)).toBe(false);
    expect(whoMatches("allies", "src", tok("src"), disp)).toBe(false);
  });
  it("an unknown who matches nobody", () => expect(whoMatches("bogus", "src", tok("foe"), disp)).toBe(false));
});

describe("removing the zone removes the effect from every holder (#1762)", () => {
  async function held() {
    const f = fakeScene([{ id: "src" }, { id: "a" }, { id: "b" }]);
    f.inside.add("src"); f.inside.add("a"); f.inside.add("b");
    const deps = makeDeps();
    const { regionId } = await createZone(f.scene, params(), opts(deps));
    return { ...f, deps, regionId };
  }
  const holders = (tokens) => tokens.map((t) => t.actor.items.length);

  it("removeZone", async () => {
    const { scene, tokens, deps, regionId } = await held();
    expect(holders(tokens)).toEqual([1, 1, 1]);
    expect(await removeZone(scene, regionId, deps)).toBe(true);
    expect(holders(tokens)).toEqual([0, 0, 0]);
  });
  it("expiry sweep, source defeat and combat-end removeAllZones all go through it", async () => {
    // module-level deps, as module.mjs configures them
    const { configureZoneEffects } = await import("../scripts/prose-zones.mjs");
    let f = await held();
    configureZoneEffects(f.deps);
    await sweepExpiredZones(f.scene, 61);
    expect(holders(f.tokens)).toEqual([0, 0, 0]);
    f = await held(); configureZoneEffects(f.deps);
    await removeZonesOfDefeatedSource({ tokenId: "src", combat: { scene: f.scene } }, { defeated: true });
    expect(holders(f.tokens)).toEqual([0, 0, 0]);
    f = await held(); configureZoneEffects(f.deps);
    await removeAllZones(f.scene);
    expect(holders(f.tokens)).toEqual([0, 0, 0]);
    configureZoneEffects(null);
  });
  it("a zone without an effect never touches actors", async () => {
    const f = fakeScene([{ id: "src" }]);
    const deps = makeDeps();
    const { effect, ...rest } = params();
    const { regionId } = await createZone(f.scene, rest, opts(deps));
    await removeZone(f.scene, regionId, deps);
    expect(deps.removeEffectFrom).not.toHaveBeenCalled();
  });
});

describe("module wiring (#1762)", () => {
  it("module.mjs registers the behavior and wires the handler", () => {
    const src = readFileSync("scripts/module.mjs", "utf8");
    expect(src).toMatch(/registerZoneEffectRegionBehavior\(\)/);
    expect(src).toMatch(/setZoneEffectHandler\(/);
    expect(src).toMatch(/configureZoneEffects\(/);
  });
  it("prose-zones.mjs and the behavior file import no combat code", () => {
    for (const f of ["scripts/prose-zones.mjs", "scripts/zone-effect-region-behavior.mjs"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/from "\.\/dungeon-combat\.mjs"/);
    }
  });
});

// #1965: Sanguine Rain: a flag-only zone (no terrain), concealment and bleed lock flags, and the benefitsFromBlood who.
describe("zone flags and the benefitsFromBlood who (#1965)", () => {
  const rainParams = (extra = {}) => params({ name: "Sanguine Rain", terrain: undefined, concealsWithin: true, bleedLock: true, effect: { uuid: EFFECT_UUID, who: "benefitsFromBlood" }, itemKey: "sanguine-rain|vitalia", followsSource: false, ...extra });
  const bloodActor = () => ({ id: "ba", items: [], system: { traits: { value: ["vampire"] } } });
  const goblinActor = () => ({ id: "ga", items: [], system: { traits: { value: ["goblin"] } } });

  it("the who vocabulary gains benefitsFromBlood", () => {
    expect([...ZONE_EFFECT_WHO]).toEqual(["any", "notSource", "foes", "allies", "benefitsFromBlood"]);
  });
  it("concealsWithin and bleedLock reach the zone flag only when asked", () => {
    const on = buildZoneRegionData({ ...rainParams(), behaviorRegistered: true }).flags[MODULE_ID].zone;
    expect(on).toMatchObject({ concealsWithin: true, bleedLock: true, effect: { uuid: EFFECT_UUID, who: "benefitsFromBlood" } });
    const off = buildZoneRegionData({ ...params(), behaviorRegistered: true }).flags[MODULE_ID].zone;
    expect(off).not.toHaveProperty("concealsWithin");
    expect(off).not.toHaveProperty("bleedLock");
    const onlyLock = buildZoneRegionData({ ...rainParams({ concealsWithin: undefined }), behaviorRegistered: true }).flags[MODULE_ID].zone;
    expect(onlyLock).toMatchObject({ bleedLock: true });
    expect(onlyLock).not.toHaveProperty("concealsWithin");
  });
  it("a flag-only zone carries just the zone-effect behavior (no terrain)", () => {
    expect(buildZoneRegionData({ ...rainParams(), behaviorRegistered: true }).behaviors.map((b) => b.type)).toEqual([ZONE_EFFECT_BEHAVIOR_TYPE]);
  });
  it("whoMatches: benefitsFromBlood matches a vampire token and not a goblin, plain or live-shaped (Set traits)", () => {
    const disp = () => 0;
    const tok = (actor) => ({ id: actor.id, actor, parent: {} });
    expect(whoMatches("benefitsFromBlood", "src", tok(bloodActor()), disp)).toBe(true);
    expect(whoMatches("benefitsFromBlood", "src", tok(goblinActor()), disp)).toBe(false);
    const liveVamp = { id: "lv", traits: new Set(["vampire"]), items: { contents: [] }, system: { traits: { value: ["vampire"] } } };
    expect(whoMatches("benefitsFromBlood", "src", tok(liveVamp), disp)).toBe(true);
    expect(whoMatches("benefitsFromBlood", "src", { id: "x", actor: null, parent: {} }, disp)).toBe(false);
  });
  it("creation gives the effect to a vampire inside, not the goblin, and exit removes it", async () => {
    const f = fakeScene([{ id: "src" }, { id: "v", actor: bloodActor() }, { id: "g", actor: goblinActor() }]);
    f.inside.add("v"); f.inside.add("g");
    const deps = makeDeps();
    const { regionId } = await createZone(f.scene, rainParams(), opts(deps));
    expect(f.tokens[1].actor.items.map((i) => i.flags[MODULE_ID].zoneEffect.regionId)).toEqual([regionId]);
    expect(f.tokens[2].actor.items).toEqual([]);
    await onZoneEffectEvent({ event: "exit", region: f.regions[0], tokenDocument: f.tokens[1] }, deps);
    expect(f.tokens[1].actor.items).toEqual([]);
  });
  it("an enter event gives it to a vampire and not to a goblin", async () => {
    const f = fakeScene([{ id: "src" }, { id: "v", actor: bloodActor() }, { id: "g", actor: goblinActor() }]);
    const deps = makeDeps();
    await createZone(f.scene, rainParams(), opts(deps));
    await onZoneEffectEvent({ event: "enter", region: f.regions[0], tokenDocument: f.tokens[1] }, deps);
    await onZoneEffectEvent({ event: "enter", region: f.regions[0], tokenDocument: f.tokens[2] }, deps);
    expect(f.tokens[1].actor.items).toHaveLength(1);
    expect(f.tokens[2].actor.items).toHaveLength(0);
  });
});

// #2285: an inline effect source (`effect.source`) for a zone effect no pack effect provides (Smoke Curtain's Concealed).
describe("an inline zone effect source (#2285)", () => {
  const SOURCE = { name: "Effect: Smoke Curtain (Concealed)", type: "effect", system: { duration: { value: -1, unit: "unlimited" }, rules: [{ key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.DmAIPqOBomZ7H95W", inMemoryOnly: true }] }, flags: { pf2e: { x: 1 } } };

  it("buildZoneRegionData stores { source, who } in the zone flag and the uuid form is unchanged", () => {
    const inline = buildZoneRegionData({ ...params({ effect: { source: SOURCE, who: "foes" } }), terrain: null, itemKey: "k" });
    expect(inline.flags[MODULE_ID].zone.effect).toEqual({ source: SOURCE, who: "foes" });
    expect(inline.behaviors.map((b) => b.type)).toEqual([ZONE_EFFECT_BEHAVIOR_TYPE]);
    const byUuid = buildZoneRegionData({ ...params({ effect: { uuid: EFFECT_UUID, who: "foes" } }), itemKey: "k" });
    expect(byUuid.flags[MODULE_ID].zone.effect).toEqual({ uuid: EFFECT_UUID, who: "foes" });
    expect("source" in byUuid.flags[MODULE_ID].zone.effect).toBe(false);
  });
  it("an occupant is given the effect from the inline source without a uuid lookup, with its regionId flag, and loses it on exit", async () => {
    const { scene, regions, tokens, inside } = fakeScene([{ id: "t1" }]);
    const deps = makeDeps();
    const { regionId } = await createZone(scene, { ...params({ effect: { source: SOURCE, who: "any" } }), terrain: null, itemKey: "k" }, { zoneEffectDeps: deps, behaviorRegistered: true, zoneEffectRegistered: true });
    const region = regions.find((r) => r.id === regionId);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[0] }, deps);
    expect(deps.fromUuid).not.toHaveBeenCalled();
    const given = tokens[0].actor.items;
    expect(given).toHaveLength(1);
    expect(given[0]).toMatchObject({ name: SOURCE.name, type: "effect", flags: { pf2e: { x: 1 }, [MODULE_ID]: { zoneEffect: { regionId } } } });
    expect(given[0].system.rules).toEqual(SOURCE.system.rules);
    await onZoneEffectEvent({ event: "enter", region, tokenDocument: tokens[0] }, deps);
    expect(tokens[0].actor.items).toHaveLength(1); // never twice
    await onZoneEffectEvent({ event: "exit", region, tokenDocument: tokens[0] }, deps);
    expect(tokens[0].actor.items).toHaveLength(0);
    expect(inside.size).toBe(0);
  });
  it("two occupants get independent copies of the inline source (one's edits never reach the other or the flag)", async () => {
    const { scene, regions, tokens } = fakeScene([{ id: "a" }, { id: "b" }]);
    const deps = makeDeps();
    const { regionId } = await createZone(scene, { ...params({ effect: { source: SOURCE, who: "any" } }), terrain: null, itemKey: "k" }, { zoneEffectDeps: deps, behaviorRegistered: true, zoneEffectRegistered: true });
    const region = regions.find((r) => r.id === regionId);
    for (const t of tokens) await onZoneEffectEvent({ event: "enter", region, tokenDocument: t }, deps);
    tokens[0].actor.items[0].system.rules.push({ key: "x" });
    expect(tokens[1].actor.items[0].system.rules).toHaveLength(1);
    expect(SOURCE.system.rules).toHaveLength(1);
  });
  it("an effect with neither a uuid nor a source is refused", async () => {
    const { scene } = fakeScene([]);
    await expect(createZone(scene, { ...params({ effect: { who: "any" } }), itemKey: "k" }, { behaviorRegistered: true, zoneEffectRegistered: true })).rejects.toThrow(/uuid or an inline source/);
  });
});
