import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  deployAura, recallAura, deployedAuraSource, recallAllAuras, recallAuraOfDefeated, recallAuraOfDeletedToken,
} from "../scripts/aura-source.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { ZONE_EFFECT_BEHAVIOR_TYPE, TERRAIN_BEHAVIOR_TYPE } from "../scripts/prose-zones.mjs";
import { readFileSync } from "node:fs";

// #1593: the halo carries a zone with Inspiring Presence's +1 status bonus.
const MODULE_ID = "pf2e-dungeon-crawl";
const GRID = 100;
const FX = "Compendium.pf2e.bestiary-effects.Item.tgF8r8uXyw3IFWBp";
const effect = { uuid: FX, who: "notSource" };
const zoneOf = (radiusFeet = 40, extra = {}) => ({ radiusFeet, effect, sourceTokenId: "tk", name: "Direct Halo", ...extra });

function makeActor() {
  const store = {};
  return {
    id: "a1", name: "Dragon", store,
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
  };
}
function makeScene({ failRegion = false } = {}) {
  const lights = new Map();
  const regions = new Map();
  let n = 0;
  const scene = {
    id: "s1", grid: { size: GRID, distance: 5 }, lights, tokens: { contents: [] },
    regions: { get contents() { return [...regions.values()]; }, get: (id) => regions.get(id) },
    createEmbeddedDocuments: vi.fn(async (type, data) => {
      if (type === "Region" && failRegion) throw new Error("boom");
      return data.map((d) => {
        const doc = { id: `${type[0]}${++n}`, ...d, getFlag: (ns, key) => d.flags?.[ns]?.[key] };
        (type === "Region" ? regions : lights).set(doc.id, doc);
        return doc;
      });
    }),
    deleteEmbeddedDocuments: vi.fn(async (type, ids) => { for (const id of ids) (type === "Region" ? regions : lights).delete(id); return []; }),
  };
  return { scene, regions };
}

beforeEach(() => {
  globalThis.CONFIG = { RegionBehavior: { dataModels: { [ZONE_EFFECT_BEHAVIOR_TYPE]: {}, [TERRAIN_BEHAVIOR_TYPE]: {} } } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { delete globalThis.CONFIG; vi.restoreAllMocks(); });

describe("deployAura with a zone (#1593)", () => {
  it("creates one zone at the square's center with the aura radius and the effect, and stores its id", async () => {
    const actor = makeActor();
    const { scene, regions } = makeScene();
    const out = await deployAura(actor, scene, { x: 500, y: 300 }, { zone: zoneOf() });
    expect(regions.size).toBe(1);
    const region = [...regions.values()][0];
    expect(out).toEqual({ x: 500, y: 300, markerId: "A1", zoneRegionId: region.id });
    // An emanation from a 1x1 square: half a square plus 40 ft (8 squares), the native aura's reach.
    expect(region.shapes[0]).toMatchObject({ type: "circle", x: 550, y: 350, radius: 50 + 800 });
    expect(region.behaviors.map((b) => b.type)).toEqual([ZONE_EFFECT_BEHAVIOR_TYPE]);
    expect(region.flags[MODULE_ID].zone).toMatchObject({ itemKey: "direct-halo", sourceTokenId: "tk", followsSource: false, expiresAtWorldTime: null, effect });
    expect(actor.store.auraSource).toMatchObject({ type: "point", x: 500, y: 300, markerId: "A1", zoneRegionId: region.id });
    expect(deployedAuraSource(actor, scene)).toEqual({ x: 500, y: 300, markerId: "A1" });
  });

  it("a second toss moves the zone: the first is removed and exactly one remains", async () => {
    const actor = makeActor();
    const { scene, regions } = makeScene();
    const first = await deployAura(actor, scene, { x: 500, y: 300 }, { zone: zoneOf() });
    const second = await deployAura(actor, scene, { x: 900, y: 300 }, { zone: zoneOf() });
    expect(regions.size).toBe(1);
    expect(regions.has(first.zoneRegionId)).toBe(false);
    expect([...regions.values()][0].shapes[0]).toMatchObject({ x: 950 });
    expect(actor.store.auraSource.zoneRegionId).toBe(second.zoneRegionId);
  });

  it("without a zone it behaves as before (no Region, no zoneRegionId)", async () => {
    const actor = makeActor();
    const { scene, regions } = makeScene();
    const out = await deployAura(actor, scene, { x: 500, y: 300 });
    expect(out).toEqual({ x: 500, y: 300, markerId: "A1" });
    expect(regions.size).toBe(0);
    expect(actor.store.auraSource).not.toHaveProperty("zoneRegionId");
  });

  it("a zone that cannot be created leaves the halo out with zoneRegionId null", async () => {
    const actor = makeActor();
    const { scene } = makeScene({ failRegion: true });
    const out = await deployAura(actor, scene, { x: 500, y: 300 }, { zone: zoneOf() });
    expect(out.zoneRegionId).toBeNull();
    expect(deployedAuraSource(actor, scene)).toMatchObject({ x: 500, y: 300 });
    expect(actor.store.auraDisplaced).toBe(true);
  });

  it("removes the new zone again when the flag write fails", async () => {
    const actor = makeActor();
    actor.setFlag = vi.fn(async () => { throw new Error("flag"); });
    const { scene, regions } = makeScene();
    await expect(deployAura(actor, scene, { x: 500, y: 300 }, { zone: zoneOf() })).rejects.toThrow("flag");
    expect(regions.size).toBe(0);
    expect(scene.lights.size).toBe(0);
  });
});

describe("every halo teardown removes the zone (#1593)", () => {
  const deployed = async () => {
    const actor = makeActor();
    const { scene, regions } = makeScene();
    await deployAura(actor, scene, { x: 500, y: 300 }, { zone: zoneOf() });
    return { actor, scene, regions };
  };

  it("recallAura removes the zone with the marker and flags; a second recall is a no-op", async () => {
    const { actor, scene, regions } = await deployed();
    expect(await recallAura(actor, scene)).toBe(true);
    expect(regions.size).toBe(0);
    expect(scene.lights.size).toBe(0);
    expect(actor.store.auraSource).toBeUndefined();
    const deletes = scene.deleteEmbeddedDocuments.mock.calls.length;
    expect(await recallAura(actor, scene)).toBe(false);
    expect(scene.deleteEmbeddedDocuments.mock.calls.length).toBe(deletes);
  });

  it("recall of a halo whose marker was deleted by hand still removes the zone", async () => {
    const { actor, scene, regions } = await deployed();
    scene.lights.clear();
    await recallAura(actor, scene);
    expect(regions.size).toBe(0);
  });

  it("recallAuraOfDefeated, recallAuraOfDeletedToken and recallAllAuras each remove it", async () => {
    let s = await deployed();
    await recallAuraOfDefeated({ actor: s.actor, combat: { scene: s.scene } }, { defeated: true });
    expect(s.regions.size).toBe(0);
    s = await deployed();
    await recallAuraOfDeletedToken({ actor: s.actor, parent: s.scene });
    expect(s.regions.size).toBe(0);
    s = await deployed();
    await recallAllAuras({ scene: s.scene, combatants: [{ actor: s.actor }] });
    expect(s.regions.size).toBe(0);
  });
});

describe("Direct Halo executor builds the zone from the step (#1593)", () => {
  const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
  const base = table.find((e) => e.name === "Direct Halo");
  const HTML = "<p>placeholder</p>";
  const withEffect = (on) => ({
    ...base, fixture: { ...base.fixture, descriptionHash: descriptionHash(HTML) },
    steps: base.steps.map((s) => (s.op === "deployAuraSource" ? { ...s, ...(on ? { effect } : { effect: undefined }) } : s)),
  });

  function setup({ entry = withEffect(true), radius = 40, failRegion = false } = {}) {
    const store = {};
    const rollOn = { value: false };
    const { scene, regions } = makeScene({ failRegion });
    const presence = radius == null ? [] : [{ name: "Inspiring Presence", system: { rules: [{ key: "Aura", radius }], description: { value: "" } } }];
    const actor = {
      id: "a1", name: "Solara", type: "npc", items: presence,
      get rollOptions() { return { all: { "direct-halo": rollOn.value } }; },
      toggleRollOption: vi.fn(async (d, o, id, v) => { rollOn.value = v; }),
      getFlag: (m, k) => store[k],
      setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
      unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
      hasCondition: () => false,
    };
    const item = { id: "i1", name: "Direct Halo", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
    const combatant = { id: "c1", actor, token: { id: "tk", x: 1000, y: 1000 } };
    const deps = {
      table: [entry], actorActionItems: () => [item], actionItemSlug: () => "direct-halo", isAbilityRecharged: () => true,
      haloSquares: vi.fn(() => []), haloSquareLegal: vi.fn(() => true), announce: vi.fn(async () => {}),
    };
    return { actor, combatant, deps, scene, regions, store, combat: { scene, round: 1, turn: 0 } };
  }
  const on = (point) => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: base.key, mode: "on", point });
  const run = (s) => executeNpcProseCandidate(s.combat, s.combatant, on({ x: 1500, y: 1000 }), s.deps);

  it("creates the zone with the dragon's own aura radius, excluding the dragon", async () => {
    const s = setup();
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.regions.size).toBe(1);
    const region = [...s.regions.values()][0];
    expect(region.shapes[0]).toMatchObject({ x: 1550, y: 1050, radius: 50 + 800 });
    expect(region.name).toBe("Direct Halo");
    expect(region.flags[MODULE_ID].zone).toMatchObject({ sourceTokenId: "tk", effect });
    expect(s.store.auraSource.zoneRegionId).toBe(region.id);
  });

  it("a zone that fails still tosses the halo, spends the action and notes the missing bonus", async () => {
    const s = setup({ failRegion: true });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.store.auraSource).toMatchObject({ x: 1500, y: 1000, zoneRegionId: null });
    expect(res.gmNote).toMatch(/\+1 status bonus is not applied/);
  });

  it("no effect on the step, or no readable aura radius, creates no zone", async () => {
    for (const s of [setup({ entry: withEffect(false) }), setup({ radius: null })]) {
      const res = await run(s);
      expect(res.performed).toBe(true);
      expect(s.regions.size).toBe(0);
      expect(s.store.auraSource.markerId).toBeTruthy();
    }
  });
});
