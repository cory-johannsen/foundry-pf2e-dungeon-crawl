import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #2181: the ONE call-through beside pairGuardians (encounter-generator.mjs spawnEncounterTokens) gives a placed Barghest its
// goblinoid form flag through BOTH generators (generateEncounter, generateForces), keyed by the encounter's own id and the
// creature's name and ordinal in the placed roster. The creatures are the real pf2e 8.7.2 actors (unlinked synthetic actors).
const spawnCreatures = vi.fn();
const api = { partyLevel: vi.fn(async () => 3), postChatCard: vi.fn(async () => {}), spawnCreatures, spawnCoverItems: vi.fn(async () => {}), listCreatureTraits: vi.fn(async () => []) };
vi.mock("../scripts/foundry-api.mjs", () => ({ makeFoundryApi: vi.fn(() => api) }));
vi.mock("../scripts/encounter-deck.mjs", () => ({ buildEncounterDeck: vi.fn(() => []), dealEncounter: vi.fn((_s, { seed }) => ({ resolved: [seed] })) }));
const generateEncounterRoster = vi.fn();
vi.mock("../scripts/generator-registry.mjs", () => ({ getGenerator: vi.fn(() => ({ generateEncounterRoster })) }));
vi.mock("../scripts/data-loader.mjs", () => ({ loadCreatureArt: vi.fn(async () => []), loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })), loadEncounterMaps: vi.fn(async () => []) }));
vi.mock("../scripts/creature-art.mjs", () => ({ findCreatureArt: vi.fn(() => null), creatureArtPath: vi.fn((f) => f) }));
vi.mock("../scripts/trait-picker.mjs", () => ({ traitFieldHtml: vi.fn(() => ""), wireTraitPickerButtons: vi.fn(), readTraitField: vi.fn(() => []) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({ startCombatForEncounterId: vi.fn(async () => {}), stageCombatForEncounterId: vi.fn(async () => {}) }));
vi.mock("../scripts/cover-items.mjs", () => ({ chooseCoverItemTypes: vi.fn(() => []) }));
const chooseEncounterForces = vi.fn();
vi.mock("../scripts/encounter-forces-dialog.mjs", () => ({ chooseEncounterForces }));

const { generateEncounter } = await import("../scripts/encounter-generator.mjs");
const { pickGoblinoid } = await import("../scripts/generated-form-flags.mjs");
const { checkPf2eDataDir } = await import("../tools/lib/pf2e-data-dir.mjs");

const MODULE = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
const haveData = data.ok;
const VALUES = ["goblin", "hobgoblin", "bugbear"];
const TABLE_JSON = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const force = (id) => ({ id, name: id, hostility: "players", share: 50, filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [] }, placement: { mode: "nearParty" } });

class Items extends Map { get contents() { return [...this.values()]; } [Symbol.iterator]() { return this.values(); } }
function barghestActor(rel) {
  const json = JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));
  const a = { name: json.name, type: "npc", isToken: true, items: new Items(json.items.map((i) => [i._id, { id: i._id, name: i.name, type: i.type, system: i.system }])), flags: {} };
  a.getFlag = (m, k) => (m === MODULE ? a.flags[k] : undefined);
  a.setFlag = vi.fn(async (m, k, v) => { a.flags[k] = v; });
  return a;
}
const sceneWith = (tokens) => {
  const m = new Map(tokens.map((t) => [t.id, t]));
  return { id: "scene1", grid: { size: 100 }, tokens: { get: (id) => m.get(id) ?? null, contents: tokens, [Symbol.iterator]: () => m.values() } };
};

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => JSON.parse(TABLE_JSON) })));
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k, format: (k) => k }, actors: { party: { members: [{ id: "pc1", type: "character" }] } } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = { applications: { api: { DialogV2: { wait: vi.fn() } } }, utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks(); generateEncounterRoster.mockReset(); spawnCreatures.mockReset(); for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry", "ChatMessage"]) delete globalThis[k]; });

const encounterIdOf = (call) => call[1].extraFlags[MODULE].encounterId;

describe.skipIf(!haveData)("generateEncounter call-through (#2181)", () => {
  it("a placed Barghest gets its goblinoid flag from the encounter id and its roster ordinal; the chat line posts", async () => {
    const b = { id: "b", name: "Barghest", actor: barghestActor("pathfinder-bestiary/barghest.json") };
    const g = { id: "g", name: "Greater Barghest", actor: barghestActor("pathfinder-bestiary/greater-barghest.json") };
    const scene = sceneWith([b, g]);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "a" }], friend: null, twins: null, lurker: null });
    spawnCreatures.mockResolvedValue([{ name: "Barghest", actorId: "x1", tokenId: "b" }, { name: "Greater Barghest", actorId: "x2", tokenId: "g" }]);
    await generateEncounter({ skipThemeDialog: true, scene });
    const seed = encounterIdOf(spawnCreatures.mock.calls[0]);
    expect(seed).toBeTruthy();
    expect(b.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid(seed, "Barghest#0"));
    expect(g.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid(seed, "Greater Barghest#0"));
    expect(VALUES).toContain(b.actor.flags.changeShapeGoblinoid);
    const posted = globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content);
    expect(posted).toContain(`<p>Barghest&#39;s goblinoid form is ${b.actor.flags.changeShapeGoblinoid}.</p>`);
  });
  it("a Monster Core barghest in the roster places exactly as before (no flag write, no chat)", async () => {
    const t = { id: "a", name: "Barghest", actor: barghestActor("pathfinder-monster-core/barghest.json") };
    const scene = sceneWith([t]);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "a" }], friend: null, twins: null, lurker: null });
    spawnCreatures.mockResolvedValue([{ name: "Barghest", actorId: "x1", tokenId: "a" }]);
    await generateEncounter({ skipThemeDialog: true, scene });
    expect(t.actor.setFlag).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it("a spawnCreatures-independent failure in the leaf never stops the encounter placing", async () => {
    const b = { id: "b", name: "Barghest", actor: barghestActor("pathfinder-bestiary/barghest.json") };
    b.actor.setFlag = vi.fn(async () => { throw new Error("boom"); });
    const scene = sceneWith([b]);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "a" }], friend: null, twins: null, lurker: null });
    spawnCreatures.mockResolvedValue([{ name: "Barghest", actorId: "x1", tokenId: "b" }]);
    await expect(generateEncounter({ skipThemeDialog: true, scene })).resolves.not.toThrow();
    expect(spawnCreatures).toHaveBeenCalledTimes(1);
  });
});

describe.skipIf(!haveData)("generateForces call-through (#2181)", () => {
  it("each force's Barghest gets its flag, keyed by that encounter's id (the forces path passes its scene)", async () => {
    const b1 = { id: "b1", name: "Barghest", actor: barghestActor("pathfinder-bestiary/barghest.json") };
    const b2 = { id: "b2", name: "Barghest", actor: barghestActor("pathfinder-bestiary/barghest.json") };
    const scene = sceneWith([b1, b2]);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces: [force("f1"), force("f2")] });
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "x", name: "x", level: 1, count: 1 }], friend: null, twins: null, lurker: null, appliedFilters: ["levelRange", "rarity", "xpCapOverride"] });
    spawnCreatures
      .mockResolvedValueOnce([{ name: "Barghest", actorId: "x1", tokenId: "b1" }])
      .mockResolvedValueOnce([{ name: "Barghest", actorId: "x2", tokenId: "b2" }]);
    await generateEncounter({ scene });
    expect(spawnCreatures).toHaveBeenCalledTimes(2);
    const seed = encounterIdOf(spawnCreatures.mock.calls[0]);
    expect(b1.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid(seed, "Barghest#0"));
    expect(b2.actor.flags.changeShapeGoblinoid).toBe(pickGoblinoid(encounterIdOf(spawnCreatures.mock.calls[1]), "Barghest#0"));
    expect(VALUES).toContain(b1.actor.flags.changeShapeGoblinoid);
  });
});
