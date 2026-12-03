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
const budgetOverride = { caps: null };
vi.mock("../scripts/force-budget.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, perForceCaps: (t, n) => budgetOverride.caps ?? actual.perForceCaps(t, n) };
});
const chooseEncounterForces = vi.fn();
vi.mock("../scripts/encounter-forces-dialog.mjs", () => ({ chooseEncounterForces }));
const { generateEncounter } = await import("../scripts/encounter-generator.mjs");
const { xpBudget, xpFor } = await import("../scripts/encounter-roster.mjs");
const { splitBudget, perForceCaps } = await import("../scripts/force-budget.mjs");


const foe = { pack: "p", id: "x", name: "Goblin", level: 1, count: 1 };
const ogre = { pack: "pf2e.b1", id: "ogre", name: "Ogre", level: 2, count: 1 };
const roster = (extra = {}) => ({
  foes: [foe], friend: null, twins: null, lurker: null,
  appliedFilters: ["levelRange", "rarity", "xpCapOverride"], ...extra,
});
const force = (id, over = {}) => ({
  id, name: over.name ?? id.toUpperCase(), hostility: "players",
  share: over.share ?? 50, tier: over.tier,
  filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [] },
  placement: { mode: "nearParty" },
  ...(over.pinned ? { pinned: over.pinned } : {}),
});
function install(members = 4) {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: {
      localize: (k) => k,
      format: (k, d) => `${k}:${d?.name ?? ""}:${d?.tier ?? ""}:${d?.cap ?? ""}:${d?.total ?? ""}:${d?.position ?? ""}`,
    },
    actors: { party: { members: Array.from({ length: members }, (_, i) => ({ id: `a${i}`, type: "character" })) } },
    packs: { get: (pack) => ({ getDocument: async (id) => ({ id }) }) },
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
  budgetOverride.caps = null;
  for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry"]) delete globalThis[k];
});
const run = (chosen) => {
  chooseEncounterForces.mockResolvedValue(chosen);
  return generateEncounter({ scene: { id: "scene1" } });
};
const capArgs = () => generateEncounterRoster.mock.calls.map((c) => c[0].xpCapOverride);
const cards = () => globalThis.renderTemplate.mock.calls.map(([, d]) => d);

describe("budgetMode in generateForces (#1226)", () => {
  it("perForce: each force's own tier budget reaches xpCapOverride", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run({ difficulty: "trivial", budgetMode: "perForce", forces: [force("f1", { tier: "moderate" }), force("f2", { tier: "severe" })] });
    expect(capArgs()).toEqual([xpBudget("moderate", 4), xpBudget("severe", 4)]);
  });
  it("perForce skips validateShares: shares totalling != 100 neither warn nor abort", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run({ difficulty: "moderate", budgetMode: "perForce", forces: [force("f1", { share: 7, tier: "low" }), force("f2", { share: 7, tier: "low" })] });
    expect(globalThis.ui.notifications.warn).not.toHaveBeenCalled();
    expect(generateEncounterRoster).toHaveBeenCalledTimes(2);
  });
  it("split (explicit and missing budgetMode) keeps today's caps and the shares gate", async () => {
    for (const budgetMode of ["split", undefined, "bogus"]) {
      install();
      generateEncounterRoster.mockResolvedValue(roster());
      await run({ difficulty: "moderate", budgetMode, forces: [force("f1", { tier: "extreme" }), force("f2", { tier: "extreme" })] });
      expect(capArgs()).toEqual(splitBudget(xpBudget("moderate", 4), [50, 50]));
      generateEncounterRoster.mockReset();
      await run({ difficulty: "moderate", budgetMode, forces: [force("f1", { share: 10 }), force("f2", { share: 10 })] });
      expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("PF2EDC.Encounter.ForceSharesInvalid"));
      expect(generateEncounterRoster).not.toHaveBeenCalled();
      vi.clearAllMocks();
    }
  });
  it("pinned XP subtracts from the per-force cap too", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run({ difficulty: "moderate", budgetMode: "perForce", forces: [force("f1", { tier: "severe", pinned: [ogre] }), force("f2", { tier: "low" })] });
    const pxp = xpFor(ogre.level - 3);
    expect(capArgs()).toEqual([xpBudget("severe", 4) - pxp, xpBudget("low", 4)]);
  });
  it("a cap-0 force is skipped as empty (ForceEmpty) while the others proceed", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    budgetOverride.caps = [0, 60];
    await run({ difficulty: "moderate", budgetMode: "perForce", forces: [force("f1", { tier: "trivial" }), force("f2", { tier: "low" })] });
    expect(generateEncounterRoster).toHaveBeenCalledTimes(1);
    expect(capArgs()).toEqual([60]);
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith(expect.stringContaining("PF2EDC.Encounter.ForceEmpty"));
    expect(cards()).toHaveLength(1);
  });
  it("perForce chat cards carry each force's tier/cap and one combined line", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run({ difficulty: "moderate", budgetMode: "perForce", forces: [force("f1", { tier: "moderate" }), force("f2", { tier: "severe" })] });
    const [c1, c2] = cards();
    expect(c1.budget).toEqual({ tier: "moderate", cap: 80 });
    expect(c2.budget).toEqual({ tier: "severe", cap: 120 });
    expect(c1.combinedLine).toContain("PF2EDC.Encounter.CombinedLine");
    expect(c1.combinedLine).toContain("200");
    expect(c2.combinedLine).toBeUndefined();
  });
  it("split chat cards are unchanged (no budget/combined data)", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run({ difficulty: "moderate", forces: [force("f1"), force("f2")] });
    for (const c of cards()) {
      expect(c.budget).toBeUndefined();
      expect(c.combinedLine).toBeUndefined();
    }
  });
});
