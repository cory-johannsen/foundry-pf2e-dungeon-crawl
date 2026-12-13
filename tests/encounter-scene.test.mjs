import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createEncounterScene,
  encounterSceneOptions,
  playabilityWarning,
  enterEncounterScene,
  returnFromEncounterScene,
  markResolving,
  clearResolving,
  isResolving,
} from "../scripts/encounter-scene.mjs";
import { makeFoundryApi } from "../scripts/foundry-api.mjs";

const MOD = "pf2e-dungeon-crawl";
let calls;
let origin;

const encScene = (over = {}) => ({
  id: "enc",
  flags: { [MOD]: { encounterScene: { originSceneId: "orig", encounterId: "e1", mapId: "m1" } } },
  delete: vi.fn(async () => calls.push("delete")),
  ...over,
});

beforeEach(() => {
  calls = [];
  origin = { id: "orig", activate: vi.fn(async () => calls.push("activate")) };
  globalThis.game = {
    scenes: { get: (id) => (id === "orig" ? origin : undefined) },
    combats: [],
    i18n: { localize: (k) => k },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new" })) };
});

describe("createEncounterScene", () => {
  it("passes the exact payload to Scene.create", async () => {
    const map = { id: "m1", label: "Mossy Glade", file: "assets/encounter-maps/m1.webp" };
    await createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest" });
    expect(Scene.create).toHaveBeenCalledWith({
      name: "Encounter: Mossy Glade",
      levels: [{ name: "Level", background: { src: "modules/pf2e-dungeon-crawl/assets/encounter-maps/m1.webp", color: "#000000" } }],
      width: 1920,
      height: 1024,
      grid: { size: 64, distance: 5, units: "ft" },
      padding: 0,
      backgroundColor: "#000000",
      tokenVision: false,
      fog: { exploration: false },
      environment: { globalLight: { enabled: true } },
      flags: { [MOD]: { encounterScene: { originSceneId: "orig", encounterId: "e1", mapId: "m1", environment: "forest" } } },
    });
  });

  it("creates the scene with a black background (#1713)", async () => {
    const map = { id: "m1", label: "Mossy Glade", file: "a.webp" };
    await createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest" });
    expect(Scene.create.mock.calls[0][0].levels[0].background.color).toBe("#000000");
  });

  it("keeps the black background with outdoor lighting options (#1713/#1459)", async () => {
    const map = { id: "m1", label: "Mossy Glade", file: "a.webp", environments: ["forest"] };
    await createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest", outdoorTimeLighting: true });
    expect(Scene.create.mock.calls[0][0].levels[0].background.color).toBe("#000000");
  });
});

describe("enterEncounterScene", () => {
  it("activates the scene", async () => {
    const s = { activate: vi.fn(async () => {}) };
    await enterEncounterScene(s);
    expect(s.activate).toHaveBeenCalled();
  });
});

describe("returnFromEncounterScene", () => {
  it("activates origin then deletes", async () => {
    expect(await returnFromEncounterScene(encScene())).toBe("returned");
    expect(calls).toEqual(["activate", "delete"]);
  });
  it("keeps and warns when origin missing", async () => {
    globalThis.game.scenes.get = () => undefined;
    const s = encScene();
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.ReturnOriginMissing");
  });
  it("keeps when flag absent", async () => {
    const s = encScene({ flags: {} });
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("keeps when scene is the origin", async () => {
    const s = encScene({ id: "orig" });
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("keeps when another combat runs on it", async () => {
    globalThis.game.combats = [{ scene: { id: "enc" } }];
    const s = encScene();
    expect(await returnFromEncounterScene(s)).toBe("kept");
    expect(s.delete).not.toHaveBeenCalled();
  });
  it("ignores the combat id passed as ignoreCombatId, other combats still block", async () => {
    globalThis.game.combats = [{ id: "c1", scene: { id: "enc" } }];
    const s = encScene();
    expect(await returnFromEncounterScene(s, { ignoreCombatId: "c1" })).toBe("returned");
    globalThis.game.combats = [{ id: "c1", scene: { id: "enc" } }, { id: "c2", scene: { id: "enc" } }];
    const s2 = encScene();
    expect(await returnFromEncounterScene(s2, { ignoreCombatId: "c1" })).toBe("kept");
    expect(s2.delete).not.toHaveBeenCalled();
  });
  describe("orphan NPC actors", () => {
    const tok = (id, actor) => ({ id: `t-${id}`, actor });
    beforeEach(() => {
      globalThis.Actor = { deleteDocuments: vi.fn(async () => calls.push("actors")) };
      globalThis.game.actors = { party: { members: [{ id: "pc" }] } };
    });
    it("deletes non-party non-character actors once, before the scene delete", async () => {
      const s = encScene({
        tokens: [
          tok(1, { id: "n1", type: "npc", hasPlayerOwner: false }),
          tok(2, { id: "n1", type: "npc", hasPlayerOwner: false }),
          tok(3, { id: "pc", type: "character", hasPlayerOwner: true }),
          tok(4, { id: "pl", type: "character", hasPlayerOwner: false }),
          tok(5, { id: "ow", type: "npc", hasPlayerOwner: true }),
        ],
      });
      expect(await returnFromEncounterScene(s)).toBe("returned");
      expect(Actor.deleteDocuments).toHaveBeenCalledTimes(1);
      expect(Actor.deleteDocuments).toHaveBeenCalledWith(["n1"]);
      expect(calls).toEqual(["activate", "actors", "delete"]);
    });
    it("is a no-op when nothing is left", async () => {
      expect(await returnFromEncounterScene(encScene({ tokens: [] }))).toBe("returned");
      expect(Actor.deleteDocuments).not.toHaveBeenCalled();
    });
    it("a sweep failure cannot block the scene delete", async () => {
      Actor.deleteDocuments = vi.fn(async () => { throw new Error("x"); });
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const s = encScene({ tokens: [tok(1, { id: "n1", type: "npc" })] });
      expect(await returnFromEncounterScene(s)).toBe("returned");
      expect(s.delete).toHaveBeenCalled();
      err.mockRestore();
    });
  });
  it("returns kept instead of throwing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    origin.activate = vi.fn(async () => {
      throw new Error("boom");
    });
    expect(await returnFromEncounterScene(encScene())).toBe("kept");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("resolving set", () => {
  it("tracks mark/clear", () => {
    expect(isResolving("a")).toBe(false);
    markResolving("a");
    expect(isResolving("a")).toBe(true);
    clearResolving("a");
    expect(isResolving("a")).toBe(false);
  });
});

describe("spawnPartyTokens", () => {
  it("places tokens inside the area and tolerates empty members", async () => {
    const created = [];
    const scene = {
      grid: { size: 64 },
      tokens: [],
      createEmbeddedDocuments: vi.fn(async (_t, docs) => {
        created.push(...docs);
        return docs.map((d, i) => ({ id: `t${i}` }));
      }),
    };
    const api = makeFoundryApi(scene);
    expect(await api.spawnPartyTokens([], { area: { x: 0, y: 0, width: 192, height: 192 } })).toEqual([]);
    const actor = (id) => ({
      id,
      name: id,
      prototypeToken: { width: 1, height: 1 },
      getTokenDocument: async (d) => ({ toObject: () => ({ ...d }) }),
    });
    await api.spawnPartyTokens([actor("a"), actor("b")], { area: { x: 64, y: 64, width: 192, height: 192 } });
    expect(created).toHaveLength(2);
    for (const t of created) {
      expect(t.disposition).toBe(1);
      expect(t.hidden).toBe(false);
      expect(t.actorLink).toBe(true);
      expect(t.x).toBeGreaterThanOrEqual(64);
      expect(t.x).toBeLessThan(256);
    }
    expect(created[0].x === created[1].x && created[0].y === created[1].y).toBe(false);
  });

  it("falls back to freeSpot when the rect is full", async () => {
    const created = [];
    const scene = {
      grid: { size: 64 },
      tokens: [{ x: 64, y: 64, width: 1, height: 1 }],
      createEmbeddedDocuments: vi.fn(async (_t, docs) => {
        created.push(...docs);
        return docs.map(() => ({ id: "t" }));
      }),
    };
    const api = makeFoundryApi(scene);
    const actor = {
      id: "a",
      name: "a",
      prototypeToken: { width: 1, height: 1 },
      getTokenDocument: async (d) => ({ toObject: () => ({ ...d }) }),
    };
    await api.spawnPartyTokens([actor], { area: { x: 64, y: 64, width: 64, height: 64 } });
    expect(created).toHaveLength(1);
    expect(created[0].x === 64 && created[0].y === 64).toBe(false);
  });
});

describe("encounterSceneOptions (#1459)", () => {
  const forest = { id: "m1", environments: ["forest"] };
  it("returns the vision/darkness/flag fragment for an outdoor map when enabled", () => {
    expect(encounterSceneOptions(forest, { enabled: true })).toEqual({
      tokenVision: true,
      environment: { globalLight: { enabled: false } },
      flags: { pf2e: { syncDarkness: "enabled" } },
    });
  });
  it("is null when disabled, indoor, or malformed", () => {
    expect(encounterSceneOptions(forest, { enabled: false })).toBeNull();
    expect(encounterSceneOptions(forest)).toBeNull();
    expect(encounterSceneOptions({ environments: ["cave"] }, { enabled: true })).toBeNull();
    expect(encounterSceneOptions(null, { enabled: true })).toBeNull();
  });
});

describe("playabilityWarning (#1459)", () => {
  it("warns only in the dark with nobody able to see", () => {
    expect(playabilityWarning({ darkness: 0.75, partyCanSee: false })).toBe(true);
    expect(playabilityWarning({ darkness: 0.9, partyCanSee: true })).toBe(false);
    expect(playabilityWarning({ darkness: 0.5, partyCanSee: false })).toBe(false);
    expect(playabilityWarning({ darkness: undefined, partyCanSee: false })).toBe(false);
  });
});

describe("createEncounterScene outdoor time lighting (#1459)", () => {
  const base = (map) => ({
    name: "Encounter: Mossy Glade",
    levels: [{ name: "Level", background: { src: `modules/${MOD}/${map.file}`, color: "#000000" } }],
    width: 1920, height: 1024,
    grid: { size: 64, distance: 5, units: "ft" },
    padding: 0, backgroundColor: "#000000", tokenVision: false, fog: { exploration: false },
    environment: { globalLight: { enabled: true } },
    flags: { [MOD]: { encounterScene: { originSceneId: "orig", encounterId: "e1", mapId: map.id, environment: "forest" } } },
  });
  const args = (map, extra = {}) => ({ map, originSceneId: "orig", encounterId: "e1", environment: "forest", ...extra });
  const outdoor = { id: "m1", label: "Mossy Glade", file: "a.webp", environments: ["forest"] };
  let whispers;
  const party = (members) => { game.actors = { party: { members } }; };
  beforeEach(() => {
    whispers = [];
    globalThis.ChatMessage = {
      getWhisperRecipients: () => [{ id: "gm1" }],
      create: vi.fn(async (d) => whispers.push(d)),
    };
    globalThis.game.pf2e = { settings: { worldClock: { syncDarkness: true } } };
    party([]);
  });

  it("outdoor map + enabled: merges the fragment and keeps the module flags", async () => {
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    const arg = Scene.create.mock.calls[0][0];
    expect(arg.tokenVision).toBe(true);
    expect(arg.environment).toEqual({ globalLight: { enabled: false } });
    expect(arg.flags.pf2e).toEqual({ syncDarkness: "enabled" });
    expect(arg.flags[MOD]).toEqual(base(outdoor).flags[MOD]);
    expect(arg.levels).toEqual(base(outdoor).levels);
  });

  it("setting off, indoor map, or non-outdoor map: argument deep-equals today's", async () => {
    await createEncounterScene(args(outdoor));
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: false }));
    const cave = { ...outdoor, environments: ["cave"] };
    await createEncounterScene(args(cave, { outdoorTimeLighting: true }));
    const none = { id: "m1", label: "Mossy Glade", file: "a.webp" };
    await createEncounterScene(args(none, { outdoorTimeLighting: true }));
    for (const [i, m] of [outdoor, outdoor, cave, none].entries()) {
      expect(Scene.create.mock.calls[i][0]).toEqual(base(m));
    }
    expect(whispers).toEqual([]);
  });

  it("a create rejection retries once with today's exact arguments and whispers", async () => {
    Scene.create.mockRejectedValueOnce(new Error("bad option"));
    const scene = await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(Scene.create).toHaveBeenCalledTimes(2);
    expect(Scene.create.mock.calls[1][0]).toEqual(base(outdoor));
    expect(scene.id).toBe("new");
    expect(whispers).toHaveLength(1);
    expect(whispers[0].content).toBe("PF2EDC.Encounter.OutdoorLighting.Skipped");
    expect(whispers[0].whisper).toEqual(["gm1"]);
  });

  it("a second failure propagates as today", async () => {
    Scene.create.mockRejectedValue(new Error("boom"));
    await expect(createEncounterScene(args(outdoor, { outdoorTimeLighting: true }))).rejects.toThrow("boom");
    expect(Scene.create).toHaveBeenCalledTimes(2);
  });

  it("a plain (non-outdoor) failure is not retried", async () => {
    Scene.create.mockRejectedValue(new Error("boom"));
    await expect(createEncounterScene(args(outdoor))).rejects.toThrow("boom");
    expect(Scene.create).toHaveBeenCalledTimes(1);
  });

  it("world-clock sync off whispers but still creates with the scene flag", async () => {
    game.pf2e.settings.worldClock.syncDarkness = false;
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(Scene.create.mock.calls[0][0].flags.pf2e.syncDarkness).toBe("enabled");
    expect(whispers.map((w) => w.content)).toEqual(["PF2EDC.Encounter.OutdoorLighting.SyncOff"]);
  });

  const dark = (over = {}) => {
    Scene.create = vi.fn(async (d) => ({ ...d, id: "new", environment: { ...d.environment, darknessLevel: 0.9 }, ...over }));
  };
  const actor = (senses, light = { bright: 0, dim: 0 }) => ({
    system: { perception: { senses } },
    prototypeToken: { light },
  });

  it("dark scene and nobody can see: whispers NoLight", async () => {
    dark();
    party([actor([{ type: "hearing" }])]);
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(whispers.map((w) => w.content)).toEqual(["PF2EDC.Encounter.OutdoorLighting.NoLight"]);
  });

  it("dark but a member has darkvision or a light: no whisper", async () => {
    dark();
    party([actor([{ type: "darkvision" }])]);
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    party([actor([], { bright: 20, dim: 40 })]);
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(whispers).toEqual([]);
  });

  it("day scene: no playability whisper", async () => {
    Scene.create = vi.fn(async (d) => ({ ...d, id: "new", environment: { ...d.environment, darknessLevel: 0 } }));
    party([actor([])]);
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(whispers).toEqual([]);
  });

  it("unreadable actor counts as able to see", async () => {
    dark();
    party([{ get system() { throw new Error("nope"); } }]);
    await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(whispers).toEqual([]);
  });

  it("a failing whisper is ignored and never blocks creation", async () => {
    game.pf2e.settings.worldClock.syncDarkness = false;
    ChatMessage.create = vi.fn(async () => { throw new Error("chat down"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const scene = await createEncounterScene(args(outdoor, { outdoorTimeLighting: true }));
    expect(scene.id).toBe("new");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

// #1928: the encounter scene gets one forbidden Region per authored zone.
import { createForbiddenRegions, createZoneWalls } from "../scripts/encounter-scene.mjs";
import { parseCatalogue } from "../scripts/encounter-maps.mjs";

describe("forbidden-zone Regions on the encounter scene (#1928)", () => {
  const zoned = (zones, over = {}) => parseCatalogue([{ id: "m1", label: "Mossy Glade", file: "a.webp", environments: ["forest"], forbiddenZones: zones, ...over }])[0];
  const twoZones = [{ x: 2, y: 3, w: 4, h: 2, note: "pillar" }, { points: [[1, 1], [5, 1], [3, 4]] }];
  let created;
  beforeEach(() => {
    created = [];
    globalThis.CONFIG = { RegionBehavior: { dataModels: { "pf2e-dungeon-crawl.terrain": class {} } } };
    // The live scene: embedded creation resolves to the created documents.
    globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new", createEmbeddedDocuments: vi.fn(async (type, docs) => { created.push([type, docs]); return docs.map((x, i) => ({ id: `r${i}`, ...x })); }) })) };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const run = (map, extra = {}) => createEncounterScene({ map, originSceneId: "orig", encounterId: "e1", environment: "forest", ...extra });

  it("a map with two zones makes one Region creation call with both, the Terrain behavior at forbidden", async () => {
    const scene = await run(zoned(twoZones));
    expect(scene.id).toBe("new");
    expect(created.map((c) => c[0])).toEqual(["Region", "Wall"]);
    const [type, docs] = created[0];
    expect(type).toBe("Region");
    expect(docs).toHaveLength(2);
    expect(docs[0].behaviors[0]).toMatchObject({ type: "pf2e-dungeon-crawl.terrain", system: { kind: "forbidden" } });
    expect(docs[0].name).toBe("Forbidden: pillar");
    expect(docs[0].shapes[0]).toMatchObject({ type: "rectangle", x: 128, y: 192, width: 256, height: 128 });
  });
  it("a map without zones, or an older map object without the field, makes no Region call", async () => {
    await run(zoned(undefined));
    await run({ id: "m1", label: "Old", file: "a.webp" });
    expect(created).toEqual([]);
  });
  it("the outdoor-lighting path creates the zones exactly once", async () => {
    await run(zoned(twoZones), { outdoorTimeLighting: true });
    expect(Scene.create).toHaveBeenCalledTimes(1);
    expect(created.map((c) => c[0])).toEqual(["Region", "Wall"]);
  });
  it("the retry path (the outdoor options are rejected) creates the zones exactly once, on the retried scene", async () => {
    let first = true;
    const make = (d) => ({ ...d, id: first ? "x" : "retried", createEmbeddedDocuments: vi.fn(async (type, docs) => { created.push([type, docs, first ? "x" : "retried"]); return docs; }) });
    globalThis.Scene = { create: vi.fn(async (d) => { if (first) { first = false; throw new Error("rejected"); } return make(d); }) };
    const scene = await run(zoned(twoZones), { outdoorTimeLighting: true });
    expect(scene.id).toBe("retried");
    expect(Scene.create).toHaveBeenCalledTimes(2);
    expect(created.map((c) => c[0])).toEqual(["Region", "Wall"]);
    expect(created.every((c) => c[2] === "retried")).toBe(true);
  });
  it("a Region creation that throws is logged and the scene is still returned", async () => {
    globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new", createEmbeddedDocuments: vi.fn(async () => { throw new Error("boom"); }) })) };
    const scene = await run(zoned(twoZones));
    expect(scene.id).toBe("new");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("#1928"), expect.anything());
    expect(String(console.error.mock.calls.at(-1)[0])).toContain("m1");
  });
  it("an unregistered Terrain behavior type creates nothing and is logged", async () => {
    globalThis.CONFIG = { RegionBehavior: { dataModels: {} } };
    const scene = await run(zoned(twoZones));
    expect(scene.id).toBe("new");
    expect(created.filter((c) => c[0] === "Region")).toEqual([]); // #2414: the walls are still made
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("not registered"));
  });
  it("createForbiddenRegions returns the count and never throws", async () => {
    const s = { createEmbeddedDocuments: vi.fn(async (_t, docs) => docs) };
    expect(await createForbiddenRegions(s, zoned(twoZones), { behaviorRegistered: true })).toBe(2);
    expect(await createForbiddenRegions(s, zoned(undefined))).toBe(0);
    expect(await createForbiddenRegions(null, zoned(twoZones), { behaviorRegistered: true })).toBe(0);
    expect(await createForbiddenRegions({}, zoned(twoZones), { behaviorRegistered: true })).toBe(0);
  });

  // #2414: walls beside the Regions.
  describe("zone walls (#2414)", () => {
    beforeEach(() => {
      globalThis.CONST = { WALL_MOVEMENT_TYPES: { NORMAL: 20 }, WALL_SENSE_TYPES: { NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { CLOSED: 0 } };
    });
    it("a mixed map makes one Wall batch and one Region batch; walls: false adds none but keeps its Region", async () => {
      await run(zoned([{ x: 2, y: 3, w: 4, h: 2 }, { points: [[1, 1], [5, 1], [3, 4]] }, { x: 9, y: 9, w: 2, h: 2, walls: false, note: "pond" }]));
      const regions = created.filter((c) => c[0] === "Region");
      const walls = created.filter((c) => c[0] === "Wall");
      expect(regions).toHaveLength(1);
      expect(regions[0][1]).toHaveLength(3);
      expect(walls).toHaveLength(1);
      expect(walls[0][1]).toHaveLength(7);
      expect(walls[0][1].every((d) => d.flags["pf2e-dungeon-crawl"].encounterZoneWall.mapId === "m1")).toBe(true);
      expect(walls[0][1].some((d) => d.flags["pf2e-dungeon-crawl"].encounterZoneWall.index === 2)).toBe(false);
    });
    it("a map whose zones all opt out makes no Wall call, still its Regions", async () => {
      await run(zoned([{ x: 9, y: 9, w: 2, h: 2, walls: false }]));
      expect(created.map((c) => c[0])).toEqual(["Region"]);
    });
    it("a throwing Wall creation is logged and the scene and the Regions are still made", async () => {
      globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new", createEmbeddedDocuments: vi.fn(async (type, docs) => { if (type === "Wall") throw new Error("boom"); created.push([type, docs]); return docs; }) })) };
      const scene = await run(zoned(twoZones));
      expect(scene.id).toBe("new");
      expect(created.map((c) => c[0])).toEqual(["Region"]);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining("#2414"), expect.anything());
      expect(String(console.error.mock.calls.at(-1)[0])).toContain("m1");
    });
    it("a failing Region creation does not stop the walls", async () => {
      globalThis.Scene = { create: vi.fn(async (d) => ({ ...d, id: "new", createEmbeddedDocuments: vi.fn(async (type, docs) => { if (type === "Region") throw new Error("boom"); created.push([type, docs]); return docs; }) })) };
      await run(zoned(twoZones));
      expect(created.map((c) => c[0])).toEqual(["Wall"]);
    });
    it("walls do not depend on the Terrain behavior being registered", async () => {
      globalThis.CONFIG = { RegionBehavior: { dataModels: {} } };
      await run(zoned(twoZones));
      expect(created.map((c) => c[0])).toEqual(["Wall"]);
    });
    it("createZoneWalls returns the count (live: the call resolves to an Array of documents, or a Map-like collection with .contents) and never throws", async () => {
      const arr = { createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `w${i}`, ...d }))) };
      expect(await createZoneWalls(arr, zoned(twoZones))).toBe(7);
      const coll = { createEmbeddedDocuments: vi.fn(async (_t, docs) => Object.assign(new Map(docs.map((d, i) => [`w${i}`, d])), { contents: docs })) };
      expect(await createZoneWalls(coll, zoned(twoZones))).toBe(7);
      expect(await createZoneWalls(arr, zoned(undefined))).toBe(0);
      expect(await createZoneWalls(null, zoned(twoZones))).toBe(0);
      expect(await createZoneWalls({}, zoned(twoZones))).toBe(0);
    });
  });
});
