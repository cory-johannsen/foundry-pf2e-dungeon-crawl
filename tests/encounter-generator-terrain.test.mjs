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

const { generateEncounter } = await import(
  "../scripts/encounter-generator.mjs"
);

const MODULE_ID = "pf2e-dungeon-crawl";
const foe = { pack: "p", id: "x", name: "Goblin", level: 1, count: 1 };
const roster = (extra = {}) => ({
  foes: [foe], friend: null, twins: null, lurker: null,
  appliedFilters: ["levelRange", "rarity", "xpCapOverride"], ...extra,
});
const force = (id, environments = []) => ({
  id, name: id.toUpperCase(), hostility: "players", share: 50,
  filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments },
  placement: { mode: "nearParty" },
});

function install() {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${d?.name ?? ""}` },
    actors: { party: { members: [{ id: "a0", type: "character" }] } },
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

const terrainOf = (call) => call[1].extraFlags?.[MODULE_ID]?.terrain;

describe("single-force encounter terrain (#1393)", () => {
  it("swamp supplies mud and keeps the room's own flags", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({
      skipThemeDialog: true, scene: { id: "scene1" }, environment: "swamp",
      extraFlags: { [MODULE_ID]: { dungeonSlot: 4 } },
    });
    const flags = spawnCreatures.mock.calls[0][1].extraFlags[MODULE_ID];
    expect(flags.terrain).toBe("mud");
    expect(flags.dungeonSlot).toBe(4);
  });
  it("forest supplies none", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ skipThemeDialog: true, scene: { id: "scene1" }, environment: "forest" });
    expect(terrainOf(spawnCreatures.mock.calls[0])).toBeUndefined();
  });
  it("no environment supplies none", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({ skipThemeDialog: true, scene: { id: "scene1" } });
    expect(terrainOf(spawnCreatures.mock.calls[0])).toBeUndefined();
  });
  it("an explicit terrain flag is kept", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await generateEncounter({
      skipThemeDialog: true, scene: { id: "scene1" }, environment: "swamp",
      extraFlags: { [MODULE_ID]: { terrain: "peat" } },
    });
    expect(terrainOf(spawnCreatures.mock.calls[0])).toBe("peat");
  });
});

describe("multi-force encounter terrain (#1393)", () => {
  it("each force gets the terrain of its own environment list; the Friend keeps no force identity", async () => {
    install();
    chooseEncounterForces.mockResolvedValue({
      difficulty: "moderate",
      forces: [force("f1", ["forest", "swamp"]), force("f2", ["forest"])],
    });
    generateEncounterRoster.mockResolvedValue(
      roster({ friend: { pack: "p", id: "fr", name: "Fr", level: 1 } }),
    );
    spawnCreatures.mockResolvedValue([{ name: "Fr" }]);
    await generateEncounter({ scene: { id: "scene1" } });
    spawnCreatures.mockResolvedValue([]);
    const calls = spawnCreatures.mock.calls.map((c) => c[1]);
    const foes = calls.filter((o) => o.disposition === -1);
    expect(foes.map((o) => o.extraFlags[MODULE_ID].terrain)).toEqual(["mud", undefined]);
    const friend = calls.find((o) => o.disposition === 1);
    expect(friend.extraFlags[MODULE_ID]).not.toHaveProperty("forceId");
    expect(friend.extraFlags[MODULE_ID]).toHaveProperty("encounterId");
  });
});
