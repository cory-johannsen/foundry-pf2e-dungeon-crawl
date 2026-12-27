import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #2012: the multi-force path (generateForces -> spawnEncounterTokens with the force's scene) pairs each force's guardian with
// ITS OWN force's creatures: a nearer creature of the other force is not a candidate (the group is the placed roster).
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
const { setBondTable, validateBondTable } = await import("../scripts/bond-lifecycle.mjs");
const { havePack, packGuardian } = await import("./helpers/guardian-pack.mjs");

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const TABLE = validateBondTable(JSON.parse(readFileSync(new URL("../data/npc-bond-abilities.json", import.meta.url), "utf8"))).entries;
const force = (id) => ({ id, name: id, hostility: "players", share: 50, filters: { traits: [], excludeTraits: [], levelOffsetMin: null, levelOffsetMax: null, rarity: "", environments: [] }, placement: { mode: "nearParty" } });

function actorOf(name, items = []) {
  const a = { name, type: "npc", isToken: true, items, system: { details: { level: { value: 1 } } }, flags: {} };
  a.getFlag = (m, k) => (m === MODULE ? a.flags[k] : undefined);
  a.setFlag = vi.fn(async (m, k, v) => { a.flags[k] = structuredClone(v); });
  a.unsetFlag = vi.fn(async (m, k) => { delete a.flags[k]; });
  return a;
}
function tokenOf(scene, id, name, gx, gy, actor) {
  const t = { id, name, x: gx * G, y: gy * G, width: 1, height: 1, hidden: false, actorLink: false, actor, parent: scene };
  t.update = vi.fn(async (d) => { Object.assign(t, d); });
  t.move = vi.fn(async ({ x, y }) => { t.x = x; t.y = y; });
  return t;
}

beforeEach(() => {
  setBondTable(TABLE);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k, format: (k) => k }, actors: { party: { members: [{ id: "a0", type: "character" }] } } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = { applications: { api: { DialogV2: { wait: vi.fn() } } }, utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
});
afterEach(() => { setBondTable(null); vi.restoreAllMocks(); vi.clearAllMocks(); generateEncounterRoster.mockReset(); spawnCreatures.mockReset(); for (const k of ["renderTemplate", "game", "canvas", "ui", "foundry", "ChatMessage"]) delete globalThis[k]; });

describe.skipIf(!havePack)("generateEncounter multi-force pairing (#2012)", () => {
  it("pairs each force's guardian with a creature of its own force, not a nearer one of the other", async () => {
    const items = packGuardian("Tattoo Guardian").json.items.map((i) => ({ id: i._id, name: i.name, type: i.type, system: i.system }));
    const scene = { id: "scene1", grid: { size: G } };
    const tokens = [
      tokenOf(scene, "g1", "Tattoo Guardian", 2, 2, actorOf("Tattoo Guardian", items)),
      tokenOf(scene, "w1", "Goblin Warrior", 9, 2, actorOf("Goblin Warrior")),
      tokenOf(scene, "w2", "Orc Brute", 3, 2, actorOf("Orc Brute")),
      tokenOf(scene, "o2", "Orc Scout", 3, 3, actorOf("Orc Scout")),
    ];
    const byId = new Map(tokens.map((t) => [t.id, t]));
    scene.tokens = { get: (id) => byId.get(id) ?? null, contents: tokens, find: (f) => tokens.find(f), map: (f) => tokens.map(f), [Symbol.iterator]: () => byId.values() };
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    chooseEncounterForces.mockResolvedValue({ difficulty: "moderate", forces: [force("f1"), force("f2")] });
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "x", name: "x", level: 1, count: 1 }], friend: null, twins: null, lurker: null, appliedFilters: ["levelRange", "rarity", "xpCapOverride"] });
    spawnCreatures
      .mockResolvedValueOnce([{ name: "Tattoo Guardian", actorId: "x1", tokenId: "g1" }, { name: "Goblin Warrior", actorId: "x2", tokenId: "w1" }])
      .mockResolvedValueOnce([{ name: "Orc Brute", actorId: "x3", tokenId: "w2" }, { name: "Orc Scout", actorId: "x4", tokenId: "o2" }]);
    await generateEncounter({ scene });
    expect(tokens[0].actor.flags.bond).toEqual({ hostTokenId: "w1", state: "bonded" });
    expect([tokens[0].x, tokens[0].y, tokens[0].hidden]).toEqual([9 * G, 2 * G, true]);
  });
});
