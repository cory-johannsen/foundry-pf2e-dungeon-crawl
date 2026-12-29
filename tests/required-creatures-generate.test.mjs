// #4147: generateEncounter requiredCreatures (dungeon-room path). Harness copied from encounter-generator-pins.test.mjs; made-up creature names.
import { describe, it, expect, vi, afterEach } from "vitest";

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
const { generateEncounter } = await import("../scripts/encounter-generator.mjs");
const { xpBudget, xpFor } = await import("../scripts/encounter-roster.mjs");
const { splitBudget } = await import("../scripts/force-budget.mjs");
const { readFileSync } = await import("node:fs");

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
  hostility: "players",
  share: over.share ?? 50,
  filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [], ...(over.filters ?? {}) },
  placement: { mode: "nearParty" },
  ...(over.pinned ? { pinned: over.pinned } : {}),
});
const troll = { pack: "pf2e.b1", id: "troll", name: "Troll", level: 5, count: 1 };
const ogre = { pack: "pf2e.b1", id: "ogre", name: "Ogre", level: 2, count: 1 };

// party level 3, 4 PCs, moderate => budget 80? computed via the module, not hard-coded.
const PARTY_LEVEL = 3;
function install(resolvable = new Set(["pf2e.b1|troll", "pf2e.b1|ogre"])) {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${d?.name ?? ""}` },
    actors: { party: { members: Array.from({ length: 4 }, (_, i) => ({ id: `a${i}`, type: "character" })) } },
    packs: { get: (pack) => ({ getDocument: async (id) => (resolvable.has(`${pack}|${id}`) ? { id } : null) }) },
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


// #4147: the single-force (dungeon room) path of generateEncounter takes `requiredCreatures` and charges them to the room's cap.
const { xpCeilingTierForDepth } = await import("../scripts/encounter-roster.mjs");
const BIAS = 1; // Moderate
const roomCap = () => xpBudget(xpCeilingTierForDepth(BIAS), 4);
const room = (over = {}) => generateEncounter({ skipThemeDialog: true, scene: { id: "scene1" }, depthBias: BIAS, levelOffsetBias: BIAS, originArea: { x: 0, y: 0, width: 500, height: 500 }, ...over });
const spawnedEntries = () => spawnCreatures.mock.calls.flatMap((c) => c[0]);
const cards = () => globalThis.renderTemplate.mock.calls.map(([, d]) => d);

describe("generateEncounter requiredCreatures on the dungeon-room path (#4147)", () => {
  it("charges the pins to the room cap and hands the generator only the filler", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room({ requiredCreatures: [ogre] });
    const pxp = xpFor(ogre.level - PARTY_LEVEL);
    expect(generateEncounterRoster.mock.calls[0][0].xpCapOverride).toBe(roomCap() - pxp);
    expect(spawnedEntries().some((e) => e.id === "ogre")).toBe(true);
    expect(cards()[0].roster.foes).toContainEqual({ ...ogre, pinned: true });
  });
  it("the charge uses the level-adjusted party level when partyLevelOverride is given", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room({ requiredCreatures: [ogre], partyLevelOverride: 5 });
    expect(generateEncounterRoster.mock.calls[0][0].xpCapOverride).toBe(roomCap() - xpFor(ogre.level - 5));
  });
  it("an over-budget pin spawns, skips the generator, and posts the EXISTING PinOverBudget warning", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room({ requiredCreatures: [{ ...troll, count: 20 }] });
    expect(generateEncounterRoster).not.toHaveBeenCalled();
    expect(spawnedEntries().filter((e) => e.id === "troll")).toHaveLength(20);
    const warnings = cards()[0].roster.warnings;
    expect(warnings.some((w) => w.includes("PF2EDC.Encounter.PinOverBudget"))).toBe(true);
    expect(warnings.some((w) => !/PinOverBudget|PinUnresolved/.test(w))).toBe(false); // nothing new
  });
  it("an unresolvable pin is skipped with the existing PinUnresolved warning; the rest of the room stands", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room({ requiredCreatures: [ogre, { pack: "gone", id: "x", name: "Ghost", level: 2, count: 1 }] });
    const card = cards()[0];
    expect(card.roster.foes.some((f) => f.name === "Ghost")).toBe(false);
    expect(card.roster.foes.some((f) => f.name === "Ogre")).toBe(true);
    expect(card.roster.warnings.some((w) => w.includes("PF2EDC.Encounter.PinUnresolved") && w.includes("Ghost"))).toBe(true);
  });
  it("REGRESSION: no requiredCreatures leaves the generator args and roster exactly as before (no xpCapOverride)", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room();
    expect("xpCapOverride" in generateEncounterRoster.mock.calls[0][0]).toBe(false);
    expect(cards()[0].roster.foes).toEqual([foe]);
    expect(cards()[0].roster.warnings).toBeUndefined();
  });
  it("garbage requiredCreatures (non-array, bad rows) is treated as none and never throws", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await room({ requiredCreatures: "ogre" });
    await room({ requiredCreatures: [null, 3, { id: "x" }] });
    expect(generateEncounterRoster).toHaveBeenCalledTimes(2);
    expect("xpCapOverride" in generateEncounterRoster.mock.calls[1][0]).toBe(false);
  });
  it("the builder dialog's bare single-force result ignores requiredCreatures too (the list is a dungeon-room input)", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    chooseEncounterForces.mockResolvedValue({ traits: [], excludeTraits: [], difficulty: "moderate" });
    await generateEncounter({ scene: { id: "scene1" }, requiredCreatures: [ogre] });
    expect(spawnedEntries().some((e) => e.id === "ogre")).toBe(false);
    expect("xpCapOverride" in generateEncounterRoster.mock.calls[0][0]).toBe(false);
  });
  it("the standalone builder dialog path ignores requiredCreatures (it has forces)", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces: [force("f1", { share: 100 })] });
    await generateEncounter({ scene: { id: "scene1" }, requiredCreatures: [ogre] });
    expect(spawnedEntries().some((e) => e.id === "ogre")).toBe(false);
  });
});
