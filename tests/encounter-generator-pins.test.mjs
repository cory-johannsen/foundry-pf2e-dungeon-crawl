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

const caps = (shares) => splitBudget(xpBudget("moderate", 4), shares);
const run = (forces) => {
  chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces });
  return generateEncounter({ scene: { id: "scene1" } });
};
const spawnedEntries = () => spawnCreatures.mock.calls.flatMap((c) => c[0]);
const cards = () => globalThis.renderTemplate.mock.calls.map(([, d]) => d);

describe("pinned creatures in generateForces (#1222)", () => {
  it("passes xpCapOverride = cap - pinned XP and merges pinned foes tagged pinned", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    const forces = [force("f1", { pinned: [ogre] }), force("f2")];
    await run(forces);
    const [cap1, cap2] = caps([50, 50]);
    const pxp = xpFor(ogre.level - PARTY_LEVEL);
    expect(generateEncounterRoster.mock.calls[0][0].xpCapOverride).toBe(cap1 - pxp);
    expect(generateEncounterRoster.mock.calls[1][0].xpCapOverride).toBe(cap2);
    const card = cards()[0];
    expect(card.roster.foes).toContainEqual({ ...ogre, pinned: true });
    expect(card.roster.foes).toContainEqual(foe);
  });
  it("spawns count copies of the pinned creature with the force's forceId", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster({ foes: [] }));
    await run([force("f1", { share: 100, pinned: [{ ...troll, count: 2 }] })]);
    const call = spawnCreatures.mock.calls.find((c) => c[0].some((e) => e.id === "troll"));
    expect(call[0].filter((e) => e.id === "troll")).toHaveLength(2);
    expect(call[1].extraFlags[MODULE_ID].forceId).toBe("f1");
  });
  it("skips the generator when the filler cap is 0 and still spawns, with an over-budget warning", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    const big = { ...troll, count: 20 };
    await run([force("f1", { share: 100, pinned: [big] })]);
    expect(generateEncounterRoster).not.toHaveBeenCalled();
    expect(globalThis.ui.notifications.warn).not.toHaveBeenCalled(); // no ForceEmpty
    expect(spawnedEntries().filter((e) => e.id === "troll")).toHaveLength(20);
    expect(cards()[0].roster.warnings.some((w) => w.includes("PF2EDC.Encounter.PinOverBudget"))).toBe(true);
  });
  it("filler cap is never negative and generator is skipped when pins exactly use the cap", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    const [cap] = caps([100]);
    const per = xpFor(troll.level - PARTY_LEVEL);
    const n = Math.round(cap / per);
    // find a pin set whose xp >= cap
    await run([force("f1", { share: 100, pinned: [{ ...troll, count: n + 1 }] })]);
    expect(generateEncounterRoster).not.toHaveBeenCalled();
  });
  it("an unresolvable pin is skipped with a warning naming it; the rest still spawns", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run([
      force("f1", { share: 100, pinned: [troll, { pack: "gone", id: "x", name: "Ghost", level: 2, count: 1 }] }),
    ]);
    const card = cards()[0];
    expect(card.roster.foes.some((f) => f.name === "Ghost")).toBe(false);
    expect(card.roster.foes.some((f) => f.name === "Troll")).toBe(true);
    expect(card.roster.warnings.some((w) => w.includes("PF2EDC.Encounter.PinUnresolved") && w.includes("Ghost"))).toBe(true);
  });
  it("a pinned force whose only pin is unresolvable and whose filler is skipped follows ForceEmpty", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run([
      force("f1", { share: 100, pinned: [{ pack: "gone", id: "x", name: "Ghost", level: 20, count: 20 }] }),
    ]);
    expect(globalThis.ui.notifications.warn).toHaveBeenCalled();
    expect(spawnCreatures).not.toHaveBeenCalled();
  });
  it("pins bypass filters: the generator still receives the force's filters unchanged", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run([force("f1", { share: 100, pinned: [ogre], filters: { traits: ["undead"], rarity: "rare" } })]);
    const args = generateEncounterRoster.mock.calls[0][0];
    expect(args.traits).toEqual(["undead"]);
    expect(args.rarity).toBe("rare");
  });
  it("Friend/Twins/Lurker stay with force 1 only", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster({ friend: { pack: "p", id: "fr", name: "Fr", level: 1 } }));
    await run([force("f1", { pinned: [ogre] }), force("f2", { pinned: [ogre] })]);
    const [c1, c2] = cards();
    expect(c1.roster.friend).toBeTruthy();
    expect(c2.roster.friend).toBeNull();
    expect(c2.roster.foes.some((f) => f.pinned)).toBe(true);
  });
  it("aborts with no spawn when every force is empty", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster({ foes: [] }));
    await run([force("f1"), force("f2")]);
    expect(spawnCreatures).not.toHaveBeenCalled();
  });
  it("REGRESSION: a force with no pins yields identical generator args and roster", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster());
    await run([force("f1"), force("f2")]);
    const [c1, c2] = caps([50, 50]);
    expect(generateEncounterRoster.mock.calls[0][0].xpCapOverride).toBe(c1);
    expect(generateEncounterRoster.mock.calls[1][0].xpCapOverride).toBe(c2);
    expect(cards()[0].roster.foes).toEqual([foe]);
    expect(cards()[0].roster.warnings).toBeUndefined();
  });
  it("REGRESSION: a force with no pins and an empty roster is still ForceEmpty", async () => {
    install();
    generateEncounterRoster.mockResolvedValue(roster({ foes: [] }));
    await run([force("f1", { share: 100 })]);
    expect(globalThis.ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.ForceEmpty:F1");
  });
});

describe("chat card (#1222)", () => {
  it("template marks pinned foes as required", () => {
    const hbs = readFileSync(new URL("../templates/encounter-chat.hbs", import.meta.url), "utf8");
    expect(hbs).toMatch(/this\.pinned/);
    expect(hbs).toContain("PF2EDC.Encounter.PinRequired");
  });
  it("lang has the generation strings", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (const k of ["PinOverBudget", "PinUnresolved", "PinRequired"]) expect(lang[`PF2EDC.Encounter.${k}`]).toBeTruthy();
  });
});
