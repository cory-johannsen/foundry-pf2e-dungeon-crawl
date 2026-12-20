// #3078: generateEncounter / generateForces build for the chosen party subset.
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
const dealEncounter = vi.fn((_slots, { seed }) => ({ resolved: [seed] }));
vi.mock("../scripts/encounter-deck.mjs", () => ({ buildEncounterDeck: vi.fn(() => []), dealEncounter }));
const generateEncounterRoster = vi.fn();
vi.mock("../scripts/generator-registry.mjs", () => ({ getGenerator: vi.fn(() => ({ generateEncounterRoster })) }));
const loadEncounterMaps = vi.fn(async () => []);
vi.mock("../scripts/data-loader.mjs", () => ({ loadCreatureArt: vi.fn(async () => []), loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })), loadEncounterMaps }));
vi.mock("../scripts/creature-art.mjs", () => ({ findCreatureArt: vi.fn(() => null), creatureArtPath: vi.fn((f) => f) }));
vi.mock("../scripts/trait-picker.mjs", () => ({ traitFieldHtml: vi.fn(() => ""), wireTraitPickerButtons: vi.fn(), readTraitField: vi.fn(() => []) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  startCombatForEncounterId: vi.fn(async () => {}),
  stageCombatForEncounterId: vi.fn(async () => {}),
}));
const sceneApi = { ...api, spawnPartyTokens: vi.fn(async () => []), spawnCreatures: vi.fn(async () => []), postChatCard: vi.fn(async () => {}) };
const newScene = { id: "tmp1", width: 2000, height: 1000, grid: { size: 64 } };
const createEncounterScene = vi.fn(async () => newScene);
vi.mock("../scripts/encounter-scene.mjs", () => ({
  createEncounterScene,
  enterEncounterScene: vi.fn(async () => {}),
  returnFromEncounterScene: vi.fn(async () => "returned"),
}));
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
const { startCombatForEncounterId, stageCombatForEncounterId } = await import("../scripts/dungeon-combat.mjs");
const { makeFoundryApi } = await import("../scripts/foundry-api.mjs");
const { xpBudget } = await import("../scripts/encounter-roster.mjs");
const { splitBudget, perForceCaps } = await import("../scripts/force-budget.mjs");

// Live shape (#3078): party.members is a plain Array of character Actors with string ids.
const MEMBER_IDS = ["JXoEHUzeuuvD5m75", "fUaNXbus5YNqdHAD", "pIf0edwhMXJ9uPXw", "zaUAHAh9M0LJcHuX"];
const foe = { pack: "p", id: "x", name: "Goblin", level: 1, count: 1 };
const roster = () => ({ foes: [foe], friend: null, twins: null, lurker: null, appliedFilters: ["levelRange", "rarity", "xpCapOverride"] });
const force = (id, share = 50, tier) => ({
  id, name: id.toUpperCase(), hostility: "players", share, ...(tier ? { tier } : {}),
  filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [] },
  placement: { mode: "nearParty" },
});

function install() {
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.game = {
    user: { isGM: true },
    i18n: { localize: (k) => k, format: (k, d) => `${k}:${d?.name ?? ""}` },
    actors: { party: { members: MEMBER_IDS.map((id) => ({ id, type: "character" })) } },
  };
  globalThis.canvas = { scene: { id: "scene1" }, tokens: { placeables: [] } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = { applications: { api: { DialogV2: { wait: vi.fn() } } }, utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
}
afterEach(() => {
  vi.clearAllMocks();
  generateEncounterRoster.mockReset();
  for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry"]) delete globalThis[k];
});
const go = async (chosen) => {
  install();
  generateEncounterRoster.mockResolvedValue(roster());
  chooseEncounterForces.mockResolvedValue(chosen);
  await generateEncounter({ scene: { id: "scene1" } });
};
const forcesChosen = (over = {}) => ({ difficulty: "moderate", forces: [force("f1", 50), force("f2", 50)], ...over });
const partySizes = () => generateEncounterRoster.mock.calls.map((c) => c[0].partySize);
const capArgs = () => generateEncounterRoster.mock.calls.map((c) => c[0].xpCapOverride);

describe("the dialog is given the whole party's members and size", () => {
  it("chooseEncounterForces gets members (the character Actors) and the full partySize", async () => {
    await go(forcesChosen());
    const arg = chooseEncounterForces.mock.calls[0][0];
    expect(arg.partySize).toBe(4);
    expect(arg.members.map((m) => m.id)).toEqual(MEMBER_IDS);
  });
});

describe("generateForces with a subset", () => {
  it("split budget and dealEncounter use the subset's size", async () => {
    await go(forcesChosen({ participants: [MEMBER_IDS[0], MEMBER_IDS[2]] }));
    expect(capArgs()).toEqual(splitBudget(xpBudget("moderate", 2), [50, 50]));
    expect(partySizes()).toEqual([2, 2]);
    expect(dealEncounter.mock.calls.map((c) => c[1].partySize)).toEqual([2, 2]);
  });
  it("perForce caps use the subset's size", async () => {
    await go(forcesChosen({ budgetMode: "perForce", forces: [force("f1", 50, "moderate"), force("f2", 50, "severe")], participants: [MEMBER_IDS[1]] }));
    expect(capArgs()).toEqual(perForceCaps(["moderate", "severe"], 1));
    expect(partySizes()).toEqual([1, 1]);
  });
  it("a single checked member is legal and carries the participants to the combat call", async () => {
    await go(forcesChosen({ participants: [MEMBER_IDS[3]] }));
    expect(startCombatForEncounterId).toHaveBeenCalledTimes(1);
    expect(startCombatForEncounterId.mock.calls[0][2].participants).toEqual([MEMBER_IDS[3]]);
  });
  it("participants are normalized against the party: unknown ids dropped, all members = whole party (no key)", async () => {
    await go(forcesChosen({ participants: [MEMBER_IDS[1], "ghost", MEMBER_IDS[1]] }));
    expect(startCombatForEncounterId.mock.calls[0][2].participants).toEqual([MEMBER_IDS[1]]);
    startCombatForEncounterId.mockClear();
    generateEncounterRoster.mockClear();
    await go(forcesChosen({ participants: [...MEMBER_IDS].reverse() }));
    expect(startCombatForEncounterId.mock.calls[0][2]).not.toHaveProperty("participants");
    expect(partySizes()).toEqual([4, 4]);
  });
  it("the default (no participants key, or null) is today's call: size 4, no participants option", async () => {
    for (const chosen of [forcesChosen(), forcesChosen({ participants: null })]) {
      startCombatForEncounterId.mockClear();
      await go(chosen);
      expect(partySizes().slice(-2)).toEqual([4, 4]);
      expect(Object.keys(startCombatForEncounterId.mock.calls[0][2])).toEqual(["forces"]);
    }
  });
  it("nothing checked is refused before anything is generated or spawned", async () => {
    await go(forcesChosen({ participants: [] }));
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.NoParticipants");
    expect(generateEncounterRoster).not.toHaveBeenCalled();
    expect(createEncounterScene).not.toHaveBeenCalled();
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
    expect(stageCombatForEncounterId).not.toHaveBeenCalled();
    expect(sceneApi.spawnPartyTokens).not.toHaveBeenCalled();
  });
  it("all-unknown ids count as nothing checked", async () => {
    await go(forcesChosen({ participants: ["ghost"] }));
    expect(generateEncounterRoster).not.toHaveBeenCalled();
  });
});

describe("a new encounter scene spawns only the checked members' tokens", () => {
  const catalogue = [{ id: "m1", label: "M1", file: "m1.webp", environments: ["forest"], axis: null }];
  const sceneGo = async (participants, start = "auto") => {
    install();
    createEncounterScene.mockResolvedValue(newScene);
    loadEncounterMaps.mockResolvedValue(catalogue);
    makeFoundryApi.mockReturnValueOnce(api).mockReturnValue(sceneApi);
    mapsMock.chooseSceneMap.mockImplementation(() => ({ map: catalogue[0], environment: "forest" }));
    mapsMock.chooseEdges.mockImplementation(() => ({ party: "left", enemy: "right" }));
    generateEncounterRoster.mockResolvedValue(roster());
    chooseEncounterForces.mockResolvedValue({
      difficulty: "moderate", environments: ["forest"], scene: { enabled: true, mapId: "", start },
      forces: [force("f1", 100)], ...(participants ? { participants } : {}),
    });
    await generateEncounter({ scene: { id: "origin" } });
  };
  it("spawnPartyTokens gets only the subset; the start call carries participants", async () => {
    await sceneGo([MEMBER_IDS[0], MEMBER_IDS[3]]);
    expect(sceneApi.spawnPartyTokens.mock.calls[0][0].map((m) => m.id)).toEqual([MEMBER_IDS[0], MEMBER_IDS[3]]);
    expect(startCombatForEncounterId.mock.calls[0][2].participants).toEqual([MEMBER_IDS[0], MEMBER_IDS[3]]);
  });
  it("the staged path carries participants too", async () => {
    await sceneGo([MEMBER_IDS[2]], "manual");
    expect(stageCombatForEncounterId.mock.calls[0][2].participants).toEqual([MEMBER_IDS[2]]);
    expect(startCombatForEncounterId).not.toHaveBeenCalled();
  });
  it("with no participants the whole party is spawned (today's call)", async () => {
    await sceneGo(null);
    expect(sceneApi.spawnPartyTokens.mock.calls[0][0].map((m) => m.id)).toEqual(MEMBER_IDS);
    expect(startCombatForEncounterId.mock.calls[0][2]).not.toHaveProperty("participants");
  });
});

describe("the bare-result path (no forces array)", () => {
  const bare = (over = {}) => ({ difficulty: "moderate", traits: [], excludeTraits: [], ...over });
  it("uses the subset's size and passes participants to the start call", async () => {
    await go(bare({ participants: [MEMBER_IDS[0], MEMBER_IDS[1]] }));
    expect(partySizes()).toEqual([2]);
    expect(dealEncounter.mock.calls[0][1].partySize).toBe(2);
    expect(startCombatForEncounterId.mock.calls[0][2]).toEqual({ participants: [MEMBER_IDS[0], MEMBER_IDS[1]] });
  });
  it("the default is today's call: size 4 and no options argument", async () => {
    await go(bare());
    expect(partySizes()).toEqual([4]);
    expect(startCombatForEncounterId.mock.calls[0]).toHaveLength(2);
  });
  it("nothing checked is refused", async () => {
    await go(bare({ participants: [] }));
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.NoParticipants");
    expect(generateEncounterRoster).not.toHaveBeenCalled();
  });
});
