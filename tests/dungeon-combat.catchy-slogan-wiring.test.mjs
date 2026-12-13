import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

// #1966: the dungeon-combat.mjs wiring of Catchy Slogan -- the real crowd item text and the shipped table, the scene's own
// hazard tokens (a Foundry Collection), the opposing side from the combat, the pack's effect and the world clock.
// The crowd actor is `type: "hazard"`, as in pf2e (compendium and live world); this test first built it as an npc, which hid #1966's live failure.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const real = JSON.parse(readFileSync(`${PACKS}/pfs-season-7-bestiary/7-04/violent-crowd.json`, "utf8")).items.find((i) => i.name === "Catchy Slogan");
const packEffect = JSON.parse(readFileSync(`${PACKS}/bestiary-effects/effect-catchy-slogan.json`, "utf8"));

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

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  // Live: game.packs.get(id).getIndex() is an index Collection; getDocument(id) a document with toObject().
  const index = new FoundryCollection([{ id: packEffect._id, _id: packEffect._id, name: packEffect.name }]);
  globalThis.game = { ...(globalThis.game ?? {}), time: { worldTime: 7000 }, packs: { get: (id) => (id === "pf2e.bestiary-effects" ? { getIndex: async () => index, getDocument: async (id) => (id === packEffect._id ? { toObject: () => structuredClone(packEffect) } : null) } : null) } };
});
afterEach(() => vi.restoreAllMocks());

/** A hazard token in the live shape: Array system.actions, itemTypes.effect Array, getFlag, createEmbeddedDocuments. */
function hazardToken(id, gx, { flags = {}, actions } = {}) {
  const effects = [];
  const actor = {
    id: `a-${id}`, type: "hazard", name: id,
    system: { actions: actions ?? [{ type: "strike", ready: true, variants: [{ roll: vi.fn() }] }] },
    items: [], itemTypes: { effect: effects }, getFlag: (_m, k) => flags[k],
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => { const doc = { ...d, delete: vi.fn(async () => effects.splice(effects.indexOf(doc), 1)) }; effects.push(doc); return doc; })),
  };
  return { id, name: id, x: gx * 100, y: 500, width: 1, height: 1, actor, getFlag: () => undefined };
}

function setup({ hazards = [hazardToken("trap", 10)], partySpeed = 60, partyGx = 20 } = {}) {
  const item = { ...structuredClone(real), id: "i1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Violent Crowd", uuid: "Actor.crowd1", type: "hazard", level: 9, items: [item], itemTypes: { action: [item], effect: [] }, rollOptions: {}, system: { details: { level: { value: 9 } } }, getFlag: () => undefined, setFlag: vi.fn(), unsetFlag: vi.fn(), hasCondition: () => false };
  const scene = { id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection(hazards), tiles: new FoundryCollection([]), regions: new FoundryCollection([]), getFlag: () => undefined, setFlag: vi.fn(), update: vi.fn() };
  const crowdToken = { id: "crowdTok", x: 500, y: 500, width: 1, height: 1, disposition: -1 };
  const combatant = { id: "cb1", name: "Violent Crowd", actor, token: crowdToken, isDefeated: false };
  // The party member: prepared (live) Speed shape.
  const hero = { id: "cb2", name: "Hero", actor: { uuid: "Actor.hero1", system: { movement: { speeds: { land: { value: partySpeed } } } } }, token: { id: "heroTok", x: partyGx * 100, y: 500, width: 1, height: 1, disposition: 1 }, isDefeated: false };
  const combat = { id: "c1", round: 2, turn: 0, getFlag: () => undefined, combatants: [combatant, hero], scene };
  combatant.parent = combat;
  return { item, combatant, combat, scene, hazards };
}

describe("Catchy Slogan wiring in dungeon-combat (#1966)", () => {
  it("offers it with the real crowd text when a trap is 25 ft away and the hero's Speed reaches it", async () => {
    const s = setup();
    const entries = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    expect(entries).toEqual([expect.objectContaining({ family: "prose", entryKey: "catchy-slogan|crowd", mode: "on", cost: 1 })]);
    expect(entries[0].summary).toContain("1 hazard within 30 ft");
  });

  it("is not offered when the hero is too far to reach the trap, the trap is 35 ft away, or it has fired", async () => {
    expect(await combatApi.computeNpcProseEntries(...(() => { const s = setup({ partySpeed: 25 }); return [s.combat, s.combatant, 3]; })())).toEqual([]);
    expect(await combatApi.computeNpcProseEntries(...(() => { const s = setup({ hazards: [hazardToken("far", 12)] }); return [s.combat, s.combatant, 3]; })())).toEqual([]);
    expect(await combatApi.computeNpcProseEntries(...(() => { const s = setup({ hazards: [hazardToken("fired", 10, { flags: { trapTriggered: true } })] }); return [s.combat, s.combatant, 3]; })())).toEqual([]);
  });

  it("using it creates the pack's effect on the trap with a world-time clock", async () => {
    const s = setup();
    const [candidate] = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    const out = await combatApi.executeNpcSelfCandidate(s.combat, s.combatant, candidate);
    expect(out.performed).toBe(true);
    const [effect] = s.hazards[0].actor.itemTypes.effect;
    expect(effect.name).toBe("Effect: Catchy Slogan");
    expect(effect.system.rules).toEqual(packEffect.system.rules);
    expect(effect.system.duration).toMatchObject({ value: 6, unit: "seconds" });
    expect(effect.flags[MID].hazardBuff).toMatchObject({ expiresAtWorldTime: 7006, sourceActorUuid: "Actor.crowd1" });
  });
});
