import { describe, it, expect, vi, afterEach } from "vitest";

// #903: generateEncounter hands each force's roster call a time-of-day
// weigher only when the setting is on and the phase is day/night; otherwise
// the call is identical to before (no activityWeight key at all).
const api = {
  partyLevel: vi.fn(async () => 3),
  postChatCard: vi.fn(async () => {}),
  spawnCreatures: vi.fn(async () => []),
  spawnCoverItems: vi.fn(async () => {}),
  listCreatureTraits: vi.fn(async () => []),
};
vi.mock("../scripts/foundry-api.mjs", () => ({ makeFoundryApi: vi.fn(() => api) }));
vi.mock("../scripts/encounter-deck.mjs", () => ({
  buildEncounterDeck: vi.fn(() => []),
  dealEncounter: vi.fn((_s, { seed }) => ({ resolved: [seed] })),
}));
const generateEncounterRoster = vi.fn();
vi.mock("../scripts/generator-registry.mjs", () => ({
  getGenerator: vi.fn(() => ({ generateEncounterRoster })),
}));
const loadCreatureActivity = vi.fn(async () => ({ ghoul: "nocturnal" }));
vi.mock("../scripts/data-loader.mjs", () => ({
  loadCreatureArt: vi.fn(async () => []),
  loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })),
  loadEncounterMaps: vi.fn(async () => []),
  loadCreatureActivity,
}));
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
vi.mock("../scripts/cover-items.mjs", () => ({ chooseCoverItemTypes: vi.fn(() => []) }));
const chooseEncounterForces = vi.fn();
vi.mock("../scripts/encounter-forces-dialog.mjs", () => ({ chooseEncounterForces }));

const { generateEncounter } = await import("../scripts/encounter-generator.mjs");

const forceOf = (id) => ({
  id, name: id, hostility: "players", share: 50,
  filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [] },
  placement: { mode: "nearParty" },
});

function install({ enabled = true, hour = 22, clock = true } = {}) {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: { localize: (k) => k, format: (k) => k },
    actors: { party: { members: [{ id: "a1", type: "character" }] } },
    settings: { get: vi.fn((m, k) => (k === "timeOfDayAffectsEncounters" ? enabled : undefined)) },
    ...(clock ? { pf2e: { worldClock: { worldTime: { hour, minute: 0 } } } } : {}),
  };
  globalThis.canvas = { scene: { id: "scene1" }, tokens: { placeables: [] } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: vi.fn() } } },
    utils: { mergeObject: (a, b) => ({ ...a, ...b }) },
  };
  generateEncounterRoster.mockResolvedValue({ foes: [], friend: null, twins: null, lurker: null, appliedFilters: [] });
}
afterEach(() => {
  vi.clearAllMocks();
  generateEncounterRoster.mockReset();
  for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry"]) delete globalThis[k];
});

const single = () => generateEncounter({ skipThemeDialog: true, scene: { id: "scene1" } });
const forces = async () => {
  chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces: [forceOf("f1"), forceOf("f2")] });
  await generateEncounter({ scene: { id: "scene1" } });
};

describe("time-of-day weigher passed to the roster generator (#903)", () => {
  it("single path at night: a biased weigher", async () => {
    install({ hour: 22 });
    await single();
    const w = generateEncounterRoster.mock.calls[0][0].activityWeight;
    expect(typeof w).toBe("function");
    expect(w({ slug: "ghoul" })).toBe(3);
    expect(w({ slug: "goblin" })).toBe(1);
  });
  it("forces path: every force gets a weigher", async () => {
    install({ hour: 22 });
    await forces();
    expect(generateEncounterRoster).toHaveBeenCalledTimes(2);
    for (const [arg] of generateEncounterRoster.mock.calls) expect(typeof arg.activityWeight).toBe("function");
  });
  it.each([
    ["the setting is off", { enabled: false, hour: 22 }],
    ["dawn", { hour: 6 }],
    ["dusk", { hour: 19 }],
    ["the clock is unreadable", { clock: false }],
  ])("passes no activityWeight key when %s", async (_n, opts) => {
    install(opts);
    await single();
    expect("activityWeight" in generateEncounterRoster.mock.calls[0][0]).toBe(false);
    generateEncounterRoster.mockClear();
    install(opts);
    await forces();
    for (const [arg] of generateEncounterRoster.mock.calls) expect("activityWeight" in arg).toBe(false);
  });
  it("a failing activity load never blocks generation", async () => {
    install({ hour: 22 });
    loadCreatureActivity.mockRejectedValueOnce(new Error("x"));
    await single();
    expect(generateEncounterRoster).toHaveBeenCalledTimes(1);
    expect("activityWeight" in generateEncounterRoster.mock.calls[0][0]).toBe(false);
  });
});
