import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

const spawnCreatures = vi.fn(async () => []);
const api = {
  partyLevel: vi.fn(async () => 3),
  postChatCard: vi.fn(async () => {}),
  spawnCreatures,
  spawnCoverItems: vi.fn(async () => {}),
  listCreatureTraits: vi.fn(async () => []),
};
vi.mock("../scripts/foundry-api.mjs", () => ({ makeFoundryApi: vi.fn(() => api) }));
vi.mock("../scripts/encounter-deck.mjs", () => ({
  buildEncounterDeck: vi.fn(() => []),
  dealEncounter: vi.fn((_slots, { seed }) => ({ resolved: [seed] })),
}));
const generateEncounterRoster = vi.fn();
vi.mock("../scripts/generator-registry.mjs", () => ({
  getGenerator: vi.fn(() => ({ generateEncounterRoster })),
}));
const loadEncounterMaps = vi.fn(async () => []);
vi.mock("../scripts/data-loader.mjs", () => ({ loadCreatureArt: vi.fn(async () => []), loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })), loadEncounterMaps }));
vi.mock("../scripts/creature-art.mjs", () => ({
  findCreatureArt: vi.fn(() => null),
  creatureArtPath: vi.fn((f) => f),
}));
vi.mock("../scripts/trait-picker.mjs", () => ({
  traitFieldHtml: vi.fn(() => ""),
  wireTraitPickerButtons: vi.fn(),
  readTraitField: vi.fn(() => []),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  startCombatForEncounterId: vi.fn(async () => {}),
  stageCombatForEncounterId: vi.fn(async () => {}),
}));
const sceneApi = {
  ...api,
  spawnPartyTokens: vi.fn(async () => []),
  spawnCreatures: vi.fn(async () => []),
  postChatCard: vi.fn(async () => {}),
};
const newScene = { id: "tmp1", width: 2000, height: 1000, grid: { size: 100 } };
const createEncounterScene = vi.fn(async () => newScene);
const enterEncounterScene = vi.fn(async () => {});
const returnFromEncounterScene = vi.fn(async () => "returned");
vi.mock("../scripts/encounter-scene.mjs", () => ({ createEncounterScene, enterEncounterScene, returnFromEncounterScene }));
const mapsMock = { chooseSceneMap: null, chooseEdges: null };
vi.mock("../scripts/encounter-maps.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  mapsMock.chooseSceneMap = vi.fn(actual.chooseSceneMap);
  mapsMock.chooseEdges = vi.fn(actual.chooseEdges);
  return { ...actual, chooseSceneMap: mapsMock.chooseSceneMap, chooseEdges: mapsMock.chooseEdges };
});
vi.mock("../scripts/cover-items.mjs", () => ({ chooseCoverItemTypes: vi.fn(() => []) }));
const chooseEncounterForces = vi.fn();
vi.mock("../scripts/encounter-forces-dialog.mjs", () => ({ chooseEncounterForces }));

const { generateEncounter, buildForceTable, FORCE_RING_COLORS, forceRingColor, regionBoundsFromShapes } = await import(
  "../scripts/encounter-generator.mjs"
);
const { startCombatForEncounterId, stageCombatForEncounterId } = await import("../scripts/dungeon-combat.mjs");
const { makeFoundryApi } = await import("../scripts/foundry-api.mjs");
const { edgeStrip } = await import("../scripts/encounter-maps.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";
const foe = { pack: "p", id: "x", name: "Goblin", level: 1, count: 1 };
const roster = (extra = {}) => ({
  foes: [foe],
  friend: null,
  twins: null,
  lurker: null,
  appliedFilters: ["levelRange", "rarity", "xpCapOverride"],
  ...extra,
});
const force = (id, over = {}) => ({
  id,
  name: over.name ?? id.toUpperCase(),
  hostility: over.hostility ?? "players",
  ...(over.retaliation !== undefined ? { retaliation: over.retaliation } : {}),
  ...(over.allied ? { allied: true } : {}),
  ...(over.loot ? { loot: over.loot } : {}),
  share: over.share ?? 50,
  filters: {
    traits: [],
    excludeTraits: [],
    levelOffsetMin: null,
    levelOffsetMax: null,
    rarity: "",
    environments: [],
    ...(over.filters ?? {}),
  },
  placement: over.placement ?? { mode: "nearParty" },
});

function install(members = 4) {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${d?.name ?? ""}` },
    actors: {
      party: {
        members: Array.from({ length: members }, (_, i) => ({ id: `a${i}`, type: "character" })),
      },
    },
  };
  globalThis.canvas = { scene: { id: "scene1" }, tokens: { placeables: [] } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: vi.fn() } } },
    utils: { mergeObject: (a, b) => ({ ...a, ...b }) },
  };
}

afterEach(() => {
  vi.clearAllMocks();
  generateEncounterRoster.mockReset();
  for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry"]) delete globalThis[k];
});

const twoForces = () => ({
  difficulty: "moderate",
  forces: [
    force("f1", { filters: { traits: ["undead"], rarity: "rare" } }),
    force("f2", { hostility: "all" }),
  ],
});

describe("buildForceTable / ring colors", () => {
  it("maps forces to hostility entries", () => {
    expect(
      buildForceTable([force("f1", { hostility: "all" }), force("f2", { hostility: "players" })]),
    ).toEqual({
      f1: { hostility: "all", hostileTo: [], retaliation: "force" },
      f2: { hostility: "players", hostileTo: [], retaliation: "force" },
    });
  });
  it("copies a force's retaliation setting (#1225)", () => {
    expect(
      buildForceTable([force("f1", { retaliation: "victimOnly" }), force("f2", { retaliation: "attackerOnly" }), force("f3", { retaliation: "bogus" })]),
    ).toMatchObject({ f1: { retaliation: "victimOnly" }, f2: { retaliation: "attackerOnly" }, f3: { retaliation: "force" } });
  });
  it("#2208: stores a force's non-empty loot list on its entry, omits an empty one", () => {
    const list = { items: [{ source: { name: "Rope", type: "equipment" }, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: true };
    const empty = { items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: true };
    const t = buildForceTable([force("f1", { loot: list }), force("f2", { loot: empty }), force("f3")]);
    expect(t.f1.loot).toEqual(list);
    expect(t.f2).toEqual({ hostility: "players", hostileTo: [], retaliation: "force" });
    expect(t.f3).toEqual({ hostility: "players", hostileTo: [], retaliation: "force" });
  });
  it("#2208: an allied force keeps its list in the table beside allied/flipped", () => {
    const list = { items: [], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };
    const t = buildForceTable([force("f1", { allied: true, loot: list })], { f1: { tk: -1 } });
    expect(t.f1).toMatchObject({ allied: true, flipped: { tk: -1 }, loot: list });
  });
  it("has at least six ring colors and wraps", () => {
    expect(FORCE_RING_COLORS.length).toBeGreaterThanOrEqual(6);
    expect(forceRingColor(0)).toBe(FORCE_RING_COLORS[0]);
    expect(forceRingColor(FORCE_RING_COLORS.length)).toBe(FORCE_RING_COLORS[0]);
  });
});

describe("regionBoundsFromShapes", () => {
  it("handles rectangle, ellipse (center), circle and polygon points; unions them", () => {
    expect(regionBoundsFromShapes([{ type: "rectangle", x: 10, y: 20, width: 100, height: 50 }])).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    expect(regionBoundsFromShapes([{ type: "ellipse", x: 100, y: 100, radiusX: 30, radiusY: 10 }])).toEqual({ x: 70, y: 90, width: 60, height: 20 });
    expect(regionBoundsFromShapes([{ type: "circle", x: 50, y: 50, radius: 5 }])).toEqual({ x: 45, y: 45, width: 10, height: 10 });
    expect(regionBoundsFromShapes([{ type: "polygon", points: [0, 0, 40, 10, 20, 60] }])).toEqual({ x: 0, y: 0, width: 40, height: 60 });
    expect(
      regionBoundsFromShapes([
        { type: "rectangle", x: 0, y: 0, width: 10, height: 10 },
        { type: "rectangle", x: 20, y: 20, width: 10, height: 10 },
      ]),
    ).toEqual({ x: 0, y: 0, width: 30, height: 30 });
  });
  it("returns null for nothing usable", () => {
    expect(regionBoundsFromShapes([])).toBeNull();
    expect(regionBoundsFromShapes(undefined)).toBeNull();
    expect(regionBoundsFromShapes([{ type: "polygon", points: [] }])).toBeNull();
  });
});

describe("force region placement (#1083)", () => {
  const regionForces = () => ({
    difficulty: "moderate",
    forces: [force("f1", { placement: { mode: "region:r1" } }), force("f2", { placement: { mode: "region:r1" } })],
  });
  it("derives the area from shapes when bounds is absent", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(regionForces());
    generateEncounterRoster.mockResolvedValue(roster());
    const scene = {
      id: "scene1",
      regions: { get: () => ({ shapes: [{ type: "rectangle", x: 100, y: 200, width: 300, height: 400 }] }) },
    };
    await generateEncounter({ scene });
    const o = spawnCreatures.mock.calls[0][1];
    expect(o.originArea).toEqual({ x: 100, y: 200, width: 300, height: 400 });
  });
  it("falls back to near-party WITH the per-force offset and warns when unresolvable", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(regionForces());
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1", regions: { get: () => undefined } } });
    const calls = spawnCreatures.mock.calls.map((c) => c[1]);
    expect(calls[0].originOffsetCells).toBeTruthy();
    expect(calls[0].originOffsetCells).not.toEqual(calls[1].originOffsetCells);
    expect(globalThis.renderTemplate.mock.calls.some(([, d]) =>
      d.roster.warnings?.some((w) => w.includes("PF2EDC.Encounter.ForceRegionUnresolved")),
    )).toBe(true);
  });
});

describe("Friend spawn is not part of the force (#1083)", () => {
  it("spawns the Friend without forceId/forceName flags, ring or nameSuffix", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(
      roster({ friend: { pack: "p", id: "fr", name: "Fr", level: 1 } }),
    );
    spawnCreatures.mockResolvedValue([{ name: "Fr" }]);
    await generateEncounter({ scene: { id: "scene1" } });
    spawnCreatures.mockResolvedValue([]);
    const friendCall = spawnCreatures.mock.calls.map((c) => c[1]).find((o) => o.disposition === 1);
    expect(friendCall.extraFlags[MODULE_ID]).not.toHaveProperty("forceId");
    expect(friendCall.extraFlags[MODULE_ID]).not.toHaveProperty("forceName");
    expect(friendCall.extraFlags[MODULE_ID]).toHaveProperty("encounterId");
    expect(friendCall).not.toHaveProperty("ringColor");
    expect(friendCall).not.toHaveProperty("tint");
    expect(friendCall).not.toHaveProperty("nameSuffix");
    const foeCalls = spawnCreatures.mock.calls.map((c) => c[1]).filter((o) => o.disposition === -1);
    expect(foeCalls[0].extraFlags[MODULE_ID].forceId).toBe("f1");
    expect(foeCalls[0].ringColor).toBe(FORCE_RING_COLORS[0]);
    expect(foeCalls[0]).not.toHaveProperty("tint");
  });
});

describe("generateEncounter multi-force (#1083)", () => {
  it("generates per force with split budget, own seed, and filters", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    expect(chooseEncounterForces).toHaveBeenCalledWith(expect.objectContaining({ partySize: 4 }));
    expect(generateEncounterRoster).toHaveBeenCalledTimes(2);
    const [a, b] = generateEncounterRoster.mock.calls.map((c) => c[0]);
    expect(a.xpCapOverride).toBe(40);
    expect(b.xpCapOverride).toBe(40);
    expect(a.resolved).not.toEqual(b.resolved);
    expect(a.traits).toEqual(["undead"]);
    expect(a).not.toHaveProperty("family");
    expect(a.depthBias).toBeNull();
  });

  it("#1562: a non-empty loot list rides with the forces into the started combat; an empty one leaves the call unchanged", async () => {
    const loot = { items: [{ source: { name: "Rope", type: "equipment" }, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };
    install(4);
    chooseEncounterForces.mockResolvedValue({ ...twoForces(), loot });
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    expect(startCombatForEncounterId.mock.calls[0][2].loot).toEqual(loot);
    expect(Object.keys(startCombatForEncounterId.mock.calls[0][2].forces)).toEqual(["f1", "f2"]);
    startCombatForEncounterId.mockClear();
    chooseEncounterForces.mockResolvedValue({ ...twoForces(), loot: { items: [], coins: { pp: 0, gp: 0, sp: 0, cp: 0 }, includeNpcGear: true } });
    await generateEncounter({ scene: { id: "scene1" } });
    expect(startCombatForEncounterId.mock.calls[0][2]).not.toHaveProperty("loot");
  });

  it("#2208: a force's list reaches the started combat's forces table through generateEncounter", async () => {
    const list = { items: [{ source: { name: "Rope", type: "equipment" }, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };
    install(4);
    const two = twoForces();
    two.forces[1] = { ...two.forces[1], loot: list };
    chooseEncounterForces.mockResolvedValue(two);
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    const table = startCombatForEncounterId.mock.calls[0][2].forces;
    expect(table.f2.loot).toEqual(list);
    expect(table.f1).not.toHaveProperty("loot");
  });

  it("spawns each force hostile with forceId flag, offset and ring color, then starts combat once with the table", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    const calls = spawnCreatures.mock.calls.map((c) => c[1]);
    expect(calls).toHaveLength(2);
    expect(calls.map((o) => o.extraFlags[MODULE_ID].forceId)).toEqual(["f1", "f2"]);
    expect(calls.map((o) => o.disposition)).toEqual([-1, -1]);
    expect(calls[0].originOffsetCells).not.toEqual(calls[1].originOffsetCells);
    expect(calls[0].ringColor).not.toBe(calls[1].ringColor);
    for (const c of calls) expect(c).not.toHaveProperty("tint");
    expect(calls[0].nameSuffix).toBe("F1");
    expect(startCombatForEncounterId).toHaveBeenCalledTimes(1);
    expect(startCombatForEncounterId.mock.calls[0][2]).toEqual({
      forces: {
        f1: { hostility: "players", hostileTo: [], retaliation: "force" },
        f2: { hostility: "all", hostileTo: [], retaliation: "force" },
      },
    });
  });

  it("drops an empty force with a warning; all empty means no spawn and no combat", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster
      .mockResolvedValueOnce(roster())
      .mockResolvedValueOnce(roster({ foes: [] }));
    await generateEncounter({ scene: { id: "scene1" } });
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.ForceEmpty:F2");
    expect(spawnCreatures).toHaveBeenCalledTimes(1);
    expect(Object.keys(startCombatForEncounterId.mock.calls[0][2].forces)).toEqual(["f1"]);

    vi.clearAllMocks();
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(roster({ foes: [] }));
    await generateEncounter({ scene: { id: "scene1" } });
    expect(spawnCreatures).not.toHaveBeenCalled();
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
  });

  it("warns when a requested filter is not reported applied", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(roster({ appliedFilters: undefined }));
    await generateEncounter({ scene: { id: "scene1" } });
    const posted = api.postChatCard.mock.calls.length;
    expect(posted).toBe(2);
    expect(globalThis.renderTemplate.mock.calls.some(([, d]) =>
      d.roster.warnings?.some((w) => w.includes("PF2EDC.Encounter.ForceFilterUnsupported")),
    )).toBe(true);
  });

  it("keeps friend/twins/lurker on force 1 only", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(twoForces());
    const extras = {
      friend: { pack: "p", id: "fr", name: "Fr", level: 1 },
      twins: [{ pack: "p", id: "t", name: "T", level: 1 }],
      lurker: { pack: "p", id: "l", name: "L", level: 1 },
    };
    generateEncounterRoster.mockResolvedValue(roster(extras));
    await generateEncounter({ scene: { id: "scene1" } });
    const dispositions = spawnCreatures.mock.calls.map(
      (c) => `${c[1].extraFlags[MODULE_ID].forceId}:${c[1].disposition}`,
    );
    expect(dispositions.filter((d) => d.startsWith("f2"))).toEqual(["f2:-1"]);
    // The Friend (disposition 1) is the party's ally and carries no forceId.
    expect(dispositions.filter((d) => d.startsWith("f1")).length).toBe(3);
    expect(dispositions.filter((d) => d.endsWith(":1"))).toEqual(["undefined:1"]);
  });

  it("uses the real party size", async () => {
    install(2);
    chooseEncounterForces.mockResolvedValue(twoForces());
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    expect(chooseEncounterForces).toHaveBeenCalledWith(expect.objectContaining({ partySize: 2 }));
    expect(generateEncounterRoster.mock.calls[0][0].partySize).toBe(2);
  });

  it("cancelled dialog does nothing", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue(null);
    await generateEncounter({ scene: { id: "scene1" } });
    expect(generateEncounterRoster).not.toHaveBeenCalled();
  });

  it("skipThemeDialog stays the legacy single-force path", async () => {
    install(4);
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ skipThemeDialog: true, scene: { id: "scene1" } });
    expect(chooseEncounterForces).not.toHaveBeenCalled();
    expect(generateEncounterRoster).toHaveBeenCalledTimes(1);
    expect(generateEncounterRoster.mock.calls[0][0]).not.toHaveProperty("xpCapOverride");
    const o = spawnCreatures.mock.calls[0][1];
    expect(o.extraFlags[MODULE_ID]).not.toHaveProperty("forceId");
    expect(o).not.toHaveProperty("tint");
    expect(o).not.toHaveProperty("ringColor");
    expect(startCombatForEncounterId.mock.calls[0]).toHaveLength(2);
  });
});

describe("environment lists in multi-force (#1296)", () => {
  const run = async (environments, perForce, appliedFilters, scene = { enabled: false }) => {
    install();
    chooseEncounterForces.mockResolvedValue({
      difficulty: "moderate",
      environments,
      scene,
      forces: perForce.map((e, i) => force(`f${i + 1}`, { share: 100 / perForce.length, filters: { environments: e } })),
    });
    generateEncounterRoster.mockResolvedValue(roster(appliedFilters ? { appliedFilters } : {}));
    await generateEncounter();
  };
  const call = (i) => generateEncounterRoster.mock.calls[i][0];

  it("inherits the ticked list and lets a force override it", async () => {
    await run(["forest", "swamp"], [[], ["cave"]], ["levelRange", "rarity", "environment"]);
    expect(call(0).environment).toEqual(["forest", "swamp"]);
    expect(call(0).environmentLookup).toBeInstanceOf(Map);
    expect(call(1).environment).toEqual(["cave"]);
    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });
  it("passes no environment and no lookup when none is set", async () => {
    await run([], [[], []]);
    expect(call(0)).not.toHaveProperty("environment");
    expect(call(0)).not.toHaveProperty("environmentLookup");
  });
  it("warns when the generator does not apply a requested environment", async () => {
    await run(["forest"], [["cave"], []], ["levelRange", "rarity"]);
    expect(globalThis.renderTemplate.mock.calls.some(([, d]) =>
      d.roster.warnings?.some((w) => w === "PF2EDC.Encounter.ForceFilterUnsupported:environment"),
    )).toBe(true);
  });
  it("a force with a non-empty environments list requests the environment filter", async () => {
    await run([], [["cave"]], ["levelRange", "rarity"]);
    expect(globalThis.renderTemplate.mock.calls.some(([, d]) =>
      d.roster.warnings?.some((w) => w.includes("environment")),
    )).toBe(true);
  });
});

describe("battle-map scene (#1296)", () => {
  const catalogue = [
    { id: "m1", label: "M1", file: "m1.webp", environments: ["forest", "swamp"], axis: null },
  ];
  const sceneDims = { id: "tmp1", width: 2000, height: 1000, grid: { size: 64 } };
  const rect = (edge) => edgeStrip({ edge, sceneWidth: 2000, sceneHeight: 1000, gridSize: 64 });
  const go = async (scene, { maps = catalogue, forces = [force("f1", { share: 100 })], environments = ["forest", "swamp"], rosters } = {}) => {
    install();
    createEncounterScene.mockResolvedValue(sceneDims);
    loadEncounterMaps.mockResolvedValue(maps);
    makeFoundryApi.mockReturnValueOnce(api).mockReturnValue(sceneApi);
    mapsMock.chooseSceneMap.mockImplementation(() => ({ map: catalogue[0], environment: "swamp" }));
    if (!maps.length) mapsMock.chooseSceneMap.mockImplementation(() => null);
    mapsMock.chooseEdges.mockImplementation(() => ({ party: "left", enemy: "right" }));
    chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", environments, scene, forces });
    if (rosters) rosters.forEach((r) => generateEncounterRoster.mockResolvedValueOnce(r));
    else generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "origin" } });
  };
  const auto = { enabled: true, mapId: "", start: "auto" };

  it("single force draws from the map's Environment only, not the ticked list", async () => {
    await go(auto);
    expect(generateEncounterRoster.mock.calls[0][0].environment).toEqual(["swamp"]);
    expect(mapsMock.chooseSceneMap).toHaveBeenCalledWith(
      expect.objectContaining({ environments: ["forest", "swamp"], mapId: null }),
    );
    expect(createEncounterScene).toHaveBeenCalledWith(
      expect.objectContaining({ map: catalogue[0], originSceneId: "origin", environment: "swamp" }),
    );
  });
  it("multi-force: first un-overridden force gets [E], others their override or the ticked list", async () => {
    await go(auto, {
      forces: [
        force("f1", { share: 25, filters: { environments: ["cave"] } }),
        force("f2", { share: 25 }),
        force("f3", { share: 25 }),
        force("f4", { share: 25, filters: { environments: ["desert"] } }),
      ],
    });
    const envs = generateEncounterRoster.mock.calls.map((c) => c[0].environment);
    expect(envs).toEqual([["cave"], ["swamp"], ["forest", "swamp"], ["desert"]]);
  });
  it("places party left and enemies right, party first, and starts combat on the new scene", async () => {
    await go(auto);
    expect(sceneApi.spawnPartyTokens).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: "a0" })]),
      { area: rect("left") },
    );
    expect(sceneApi.spawnCreatures.mock.calls[0][1].originArea).toEqual(rect("right"));
    expect(sceneApi.spawnPartyTokens.mock.invocationCallOrder[0]).toBeLessThan(
      sceneApi.spawnCreatures.mock.invocationCallOrder[0],
    );
    expect(spawnCreatures).not.toHaveBeenCalled();
    const seed = createEncounterScene.mock.calls[0][0].encounterId;
    expect(seed).toBeTruthy();
    expect(startCombatForEncounterId.mock.calls[0][0]).toBe(sceneDims);
    expect(startCombatForEncounterId.mock.calls[0][1]).toBe(seed);
    expect(stageCombatForEncounterId).not.toHaveBeenCalled();
  });
  it("places the Friend in the party strip, foes in the enemy strip", async () => {
    await go(auto, { rosters: [roster({ friend: { pack: "p", id: "fr", name: "Fr", level: 1 } })] });
    const calls = sceneApi.spawnCreatures.mock.calls.map((c) => c[1]);
    expect(calls.find((o) => o.disposition === 1).originArea).toEqual(rect("left"));
    expect(calls.find((o) => o.disposition === -1).originArea).toEqual(rect("right"));
  });
  it("manual start stages combat instead", async () => {
    await go({ enabled: true, mapId: "", start: "manual" });
    expect(stageCombatForEncounterId.mock.calls[0][0]).toBe(sceneDims);
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
  });
  it("warns and creates nothing when no map fits", async () => {
    await go(auto, { maps: [] });
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.NoMapsAvailable");
    expect(createEncounterScene).not.toHaveBeenCalled();
    expect(generateEncounterRoster).not.toHaveBeenCalled();
  });
  it("creates no scene when every roster is empty", async () => {
    await go(auto, { rosters: [roster({ foes: [] })] });
    expect(createEncounterScene).not.toHaveBeenCalled();
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
  });
  it("returns from the scene and rethrows when entering it fails", async () => {
    enterEncounterScene.mockRejectedValueOnce(new Error("boom"));
    await expect(go(auto)).rejects.toThrow("boom");
    expect(returnFromEncounterScene).toHaveBeenCalledTimes(1);
    expect(returnFromEncounterScene).toHaveBeenCalledWith(sceneDims);
  });
});

describe("allied forces at build time (#1443)", () => {
  // earlier scene-mode tests leave makeFoundryApi returning the scene api
  beforeEach(() => makeFoundryApi.mockReturnValue(api));
  it("buildForceTable writes allied: true (and the recorded flipped map) only for allied forces", () => {
    expect(buildForceTable([force("f1", { allied: true }), force("f2")])).toEqual({
      f1: { hostility: "players", hostileTo: [], retaliation: "force", allied: true, flipped: {} },
      f2: { hostility: "players", hostileTo: [], retaliation: "force" },
    });
    expect(buildForceTable([force("f1", { allied: true })], { f1: { tk1: -1 } }).f1.flipped).toEqual({ tk1: -1 });
  });

  it("spawns an allied force friendly (disposition 1) and records its tokens as flipped from -1", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue({
      difficulty: "moderate",
      forces: [force("f1"), force("f2", { allied: true })],
    });
    generateEncounterRoster.mockResolvedValue(roster());
    spawnCreatures.mockImplementation(async (_e, o) => [{ name: "x", tokenId: `tok-${o.extraFlags[MODULE_ID].forceId}` }]);
    await generateEncounter({ scene: { id: "scene1" } });
    spawnCreatures.mockReset();
    spawnCreatures.mockResolvedValue([]);
    expect(startCombatForEncounterId.mock.calls[0][2].forces).toEqual({
      f1: { hostility: "players", hostileTo: [], retaliation: "force" },
      f2: { hostility: "players", hostileTo: [], retaliation: "force", allied: true, flipped: { "tok-f2": -1 } },
    });
  });

  it("an allied force's tokens are created friendly; other forces stay hostile", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue({
      difficulty: "moderate",
      forces: [force("f1"), force("f2", { allied: true })],
    });
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    const calls = spawnCreatures.mock.calls.map((c) => c[1]);
    expect(calls.map((o) => [o.extraFlags[MODULE_ID].forceId, o.disposition])).toEqual([["f1", -1], ["f2", 1]]);
  });

  it("refuses to build when every force is allied (no opposition)", async () => {
    install(4);
    chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces: [force("f1", { allied: true, share: 100 })] });
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ scene: { id: "scene1" } });
    expect(spawnCreatures).not.toHaveBeenCalled();
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.warn).toHaveBeenCalled();
  });
});
