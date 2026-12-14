import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

// #1978: the dungeon-combat.mjs wiring of Manipulate Flames -- the real red dragon item text and the shipped table, the
// scene's own fire registry, the dragon's side from combatantAllies, the controller flag on the scene, and the GM whisper.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const real = JSON.parse(readFileSync(`${PACKS}/pathfinder-bestiary/red-dragon-ancient.json`, "utf8")).items.find((i) => i.name === "Manipulate Flames");

let combatApi;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  combatApi = await import("../scripts/dungeon-combat.mjs");
});

// A Foundry Collection: iterates values and has `contents`, as scene.tokens does.
class FoundryCollection extends Map {
  constructor(docs) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
}

let whispers;
beforeEach(() => {
  whispers = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(Math, "random").mockReturnValue(0.5); // roll 11 + 32 = 43: a critical success against DC 30
  globalThis.ChatMessage = { create: vi.fn(async (d) => { whispers.push(d); }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), escapeHTML: (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;") } };
});
afterEach(() => vi.restoreAllMocks());

function setup({ casterActorUuid } = {}) {
  const item = { ...structuredClone(real), id: "i1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn() };
  const flags = {};
  const actor = { name: "Red Dragon", uuid: "Actor.dragon1", type: "npc", level: 19, items: [item], itemTypes: { action: [item], effect: [] }, rollOptions: {}, system: { details: { level: { value: 19 } } }, getFlag: () => undefined, setFlag: vi.fn(), unsetFlag: vi.fn(), hasCondition: () => false };
  const tag = { kind: "brazier", magical: true, spellRank: 5, casterDc: 30, ...(casterActorUuid ? { casterActorUuid } : {}) };
  const fireToken = { id: "bz", x: 1300, y: 500, width: 1, height: 1, flags: { [MID]: { fireSource: tag } }, light: { dim: 0, bright: 0 }, update: vi.fn() };
  const sceneFlags = {};
  const scene = {
    id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection([fireToken]), tiles: new FoundryCollection([]), regions: new FoundryCollection([]),
    getFlag: (m, k) => sceneFlags[m]?.[k],
    setFlag: vi.fn(async (m, k, v) => { sceneFlags[m] = { ...(sceneFlags[m] ?? {}), [k]: { ...(sceneFlags[m]?.[k] ?? {}), ...v } }; }),
    update: vi.fn(async () => {}),
  };
  const dragonToken = { id: "dragonTok", x: 500, y: 500, width: 2, height: 2, disposition: -1 };
  const combatant = { id: "cb1", name: "Red Dragon", actor, token: dragonToken };
  const ally = { id: "cb2", name: "Goblin", actor: { uuid: "Actor.gob1" }, token: { id: "gobTok", disposition: -1 }, isDefeated: false };
  const combat = { id: "c1", round: 3, turn: 0, getFlag: () => undefined, combatants: [combatant, ally], scene };
  combatant.parent = combat;
  return { item, combatant, combat, scene };
}

describe("Manipulate Flames wiring in dungeon-combat (#1978)", () => {
  it("offers a magical brazier 80 ft away as a control when no caster is recorded, using the real item text", async () => {
    const s = setup();
    const entries = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    expect(entries).toEqual([expect.objectContaining({ family: "prose", entryKey: "manipulate-flames|red-dragon-ancient", fireId: "token:bz", outcome: "control", cost: 1 })]);
  });
  it("offers it as an end for an enemy's recorded caster, and not at all for the goblin ally's (read from combatantAllies)", async () => {
    expect((await combatApi.computeNpcProseEntries(...(() => { const s = setup({ casterActorUuid: "Actor.mage1" }); return [s.combat, s.combatant, 3]; })()))[0]).toMatchObject({ outcome: "end" });
    const s = setup({ casterActorUuid: "Actor.gob1" });
    expect(await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3)).toEqual([]);
  });
  it("taking control writes the fireControllers flag on the scene and whispers the GM once, escaped", async () => {
    const s = setup();
    const [candidate] = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    const out = await combatApi.executeNpcSelfCandidate(s.combat, s.combatant, candidate);
    expect(out.performed).toBe(true);
    // #2346: the controller is a spell-in-play record now (the older fireControllers flag is only read, never written).
    expect(s.scene.getFlag(MID, "fireControllers")).toBeUndefined();
    expect(s.scene.getFlag(MID, "spellsInPlay")["token:bz"]).toMatchObject({
      sourceId: "token:bz", controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon1", sustainedRound: 3, until: { round: 4, turn: 1 }, takenFromEnemy: false, since: 3,
    });
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toMatchObject({ whisper: ["gm1"], content: expect.stringContaining("Red Dragon now controls brazier") });
    // the next turn no longer offers the controlled fire
    expect(await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3)).toEqual([]);
  });
});
