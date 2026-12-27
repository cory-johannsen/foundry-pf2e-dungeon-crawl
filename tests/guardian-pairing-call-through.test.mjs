import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// #2012: the ONE call-through (encounter-generator.mjs spawnEncounterTokens) pairs each placed roster's guardian after its tokens
// exist, and revealSlotTokens (dungeon-scene.mjs) leaves a bonded guardian hidden on its host. The guardian is the real pf2e
// 8.7.2 actor (unlinked token, synthetic actor flags through getFlag/setFlag).
const spawnCreatures = vi.fn();
const postChatCard = vi.fn(async () => {});
vi.mock("../scripts/foundry-api.mjs", () => ({
  makeFoundryApi: vi.fn(() => ({ partyLevel: vi.fn(async () => 3), postChatCard, spawnCreatures, spawnCoverItems: vi.fn(async () => {}), listCreatureTraits: vi.fn(async () => []) })),
}));
vi.mock("../scripts/encounter-deck.mjs", () => ({ buildEncounterDeck: vi.fn(() => []), dealEncounter: vi.fn(() => ({ resolved: [] })) }));
const generateEncounterRoster = vi.fn();
vi.mock("../scripts/generator-registry.mjs", () => ({ getGenerator: vi.fn(() => ({ generateEncounterRoster })) }));
vi.mock("../scripts/data-loader.mjs", () => ({ loadCreatureArt: vi.fn(async () => []), loadCreatureEnvironments: vi.fn(async () => ({ creatures: {} })), loadEncounterMaps: vi.fn(async () => []) }));
vi.mock("../scripts/creature-art.mjs", () => ({ findCreatureArt: vi.fn(() => null), creatureArtPath: vi.fn((f) => f) }));
vi.mock("../scripts/trait-picker.mjs", () => ({ traitFieldHtml: vi.fn(() => ""), wireTraitPickerButtons: vi.fn(), readTraitField: vi.fn(() => []) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({ startCombatForEncounterId: vi.fn(async () => {}), stageCombatForEncounterId: vi.fn(async () => {}) }));
vi.mock("../scripts/cover-items.mjs", () => ({ chooseCoverItemTypes: vi.fn(() => []) }));

const { generateEncounter } = await import("../scripts/encounter-generator.mjs");
const { setBondTable, validateBondTable } = await import("../scripts/bond-lifecycle.mjs");
const { havePack, packGuardian } = await import("./helpers/guardian-pack.mjs");
const { revealSlotTokens } = await import("../scripts/dungeon-scene.mjs");

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const TABLE = validateBondTable(JSON.parse(readFileSync(new URL("../data/npc-bond-abilities.json", import.meta.url), "utf8"))).entries;

function actorOf(name, items = [], flags = {}) {
  const a = { name, type: "npc", isToken: true, items, system: { details: { level: { value: 1 } } }, flags: { ...flags } };
  a.getFlag = (m, k) => (m === MODULE ? a.flags[k] : undefined);
  a.setFlag = vi.fn(async (m, k, v) => { a.flags[k] = structuredClone(v); });
  a.unsetFlag = vi.fn(async (m, k) => { delete a.flags[k]; });
  return a;
}
function tokenOf(scene, id, name, gx, gy, actor, extra = {}) {
  const t = { id, name, x: gx * G, y: gy * G, width: 1, height: 1, hidden: false, actorLink: false, actor, parent: scene, ...extra };
  t.update = vi.fn(async (d) => { Object.assign(t, d); });
  t.move = vi.fn(async ({ x, y }) => { t.x = x; t.y = y; });
  t.getFlag = (m, k) => extra.flags?.[k];
  return t;
}
const collection = (tokens) => { const m = new Map(tokens.map((t) => [t.id, t])); return { get: (id) => m.get(id) ?? null, contents: tokens, [Symbol.iterator]: () => m.values() }; };

beforeEach(() => {
  setBondTable(TABLE);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.renderTemplate = vi.fn(async () => "<div></div>");
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => k, format: (k) => k }, actors: { party: { members: [{ id: "pc1", type: "character" }] } } };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.foundry = { utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
});
afterEach(() => { setBondTable(null); vi.restoreAllMocks(); vi.clearAllMocks(); delete globalThis.canvas; });

describe.skipIf(!havePack)("generateEncounter call-through (#2012)", () => {
  it("pairs the guardian of the placed roster with its group once the tokens exist, and still places everything", async () => {
    const items = packGuardian("Tattoo Guardian").json.items.map((i) => ({ id: i._id, name: i.name, type: i.type, system: i.system }));
    const scene = { id: "scene1", grid: { size: G } };
    const tokens = [
      tokenOf(scene, "g", "Tattoo Guardian", 2, 2, actorOf("Tattoo Guardian", items)),
      tokenOf(scene, "w", "Goblin Warrior", 4, 2, actorOf("Goblin Warrior")),
    ];
    scene.tokens = collection(tokens);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "a" }, { pack: "p", id: "b" }], friend: null, twins: null, lurker: null });
    spawnCreatures.mockResolvedValue([{ name: "Tattoo Guardian", actorId: "a1", tokenId: "g" }, { name: "Goblin Warrior", actorId: "a2", tokenId: "w" }]);
    await generateEncounter({ skipThemeDialog: true, scene });
    expect(spawnCreatures).toHaveBeenCalledTimes(1);
    expect(tokens[0].actor.flags.bond).toEqual({ hostTokenId: "w", state: "bonded" });
    expect(tokens[0].hidden).toBe(true);
    expect([tokens[0].x, tokens[0].y]).toEqual([4 * G, 2 * G]);
  });
  it("a roster with no guardian places exactly as before (no flag, no move, no extra chat)", async () => {
    const scene = { id: "scene1", grid: { size: G } };
    const tokens = [tokenOf(scene, "a", "Goblin", 2, 2, actorOf("Goblin")), tokenOf(scene, "b", "Goblin", 3, 2, actorOf("Goblin"))];
    scene.tokens = collection(tokens);
    globalThis.canvas = { scene, tokens: { placeables: [] } };
    generateEncounterRoster.mockResolvedValue({ foes: [{ pack: "p", id: "a" }], friend: null, twins: null, lurker: null });
    spawnCreatures.mockResolvedValue([{ name: "Goblin", actorId: "a1", tokenId: "a" }, { name: "Goblin", actorId: "a2", tokenId: "b" }]);
    await generateEncounter({ skipThemeDialog: true, scene });
    expect(tokens.every((t) => t.move.mock.calls.length === 0 && t.update.mock.calls.length === 0)).toBe(true);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
});

describe.skipIf(!havePack)("revealSlotTokens (#2012)", () => {
  it("un-hides the room's tokens but leaves a bonded guardian hidden on its host", async () => {
    const scene = { id: "s", grid: { size: G }, updateEmbeddedDocuments: vi.fn(async () => {}) };
    const mk = (id, bonded) => tokenOf(scene, id, id, 1, 1, actorOf(id, [], bonded ? { bond: { hostTokenId: "host", state: "bonded" } } : {}), { hidden: true, flags: { dungeonSlot: 2 } });
    const tokens = [mk("host"), mk("guardian", true), mk("other")];
    tokens.filter = Array.prototype.filter.bind(tokens);
    scene.tokens = tokens;
    expect(await revealSlotTokens(scene, 2)).toEqual(["host", "other"]);
    expect(scene.updateEmbeddedDocuments).toHaveBeenCalledWith("Token", [{ _id: "host", hidden: false }, { _id: "other", hidden: false }]);
  });
  it("a free-state guardian (not bonded) is revealed like any token", async () => {
    const scene = { id: "s", updateEmbeddedDocuments: vi.fn(async () => {}) };
    const t = tokenOf(scene, "g", "g", 1, 1, actorOf("g", [], { bond: { hostTokenId: "host", state: "free" } }), { hidden: true, flags: { dungeonSlot: 2 } });
    const tokens = [t];
    tokens.filter = Array.prototype.filter.bind(tokens);
    scene.tokens = tokens;
    expect(await revealSlotTokens(scene, 2)).toEqual(["g"]);
  });
});
