import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";

// #1979: the dungeon-combat.mjs wiring of Claim Wealth -- the real Nalfeshnee item text and the shipped table, the scene's own
// loot tokens (a Foundry Collection of tokens whose actors hold a Collection of items), the actor's reach-N traits and the world clock.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const raw = readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8");
const nalfeshnee = JSON.parse(readFileSync(`${PACKS}/pathfinder-bestiary-2/nalfeshnee.json`, "utf8"));
const real = nalfeshnee.items.find((i) => i.name === "Claim Wealth");
const realMelee = nalfeshnee.items.filter((i) => i.type === "melee");

let combatApi;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  combatApi = await import("../scripts/dungeon-combat.mjs");
});

class FoundryCollection extends Map {
  constructor(docs) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game = { ...(globalThis.game ?? {}), time: { worldTime: 7000 } };
});
afterEach(() => vi.restoreAllMocks());

const glow = (over = {}) => ({ sourceTokenId: "demonTok", expiresAtWorldTime: 7060, ...over });
function lootToken(id, gx, items, { type = "loot" } = {}) {
  const coll = new FoundryCollection(items);
  const actor = { id: `a-${id}`, name: `Loot ${id}`, type, flags: {}, items: coll, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) coll.delete(i); }) };
  return { id, name: `Loot ${id}`, x: gx * 100, y: 500, width: 1, height: 1, actor, flags: {} };
}
function item(id, name, flag) {
  const flags = flag === undefined ? {} : { [MID]: { lightOfAvarice: flag } };
  const data = { _id: id, name, type: "equipment", flags, system: { containerId: null } };
  return { id, name, type: "equipment", flags, system: data.system, getFlag: (s, k) => flags?.[s]?.[k], toObject: () => structuredClone(data) };
}

function setup({ loot = [] } = {}) {
  const claim = { ...structuredClone(real), id: "i1", type: "action", toMessage: vi.fn(async () => {}), update: vi.fn() };
  const store = {};
  // Live: itemTypes.melee is an Array of items whose system.traits.value is an Array.
  const actor = {
    id: "demon", name: "Nalfeshnee", uuid: "Actor.demon", type: "npc", level: 11, items: [claim], itemTypes: { action: [claim], effect: [], melee: structuredClone(realMelee) },
    rollOptions: {}, system: { details: { level: { value: 11 } } }, hasCondition: () => false,
    getFlag: (s, k) => (s === MID ? store[k] : undefined), setFlag: vi.fn(async (s, k, v) => { store[k] = structuredClone(v); }), unsetFlag: vi.fn(),
  };
  const scene = { id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection(loot), tiles: new FoundryCollection([]), regions: new FoundryCollection([]), getFlag: () => undefined, setFlag: vi.fn(), update: vi.fn() };
  const token = { id: "demonTok", x: 500, y: 500, width: 1, height: 1, disposition: -1, actor };
  scene.tokens.set(token.id, token);
  const combatant = { id: "cb1", name: "Nalfeshnee", actor, token, isDefeated: false };
  const combat = { id: "c1", round: 2, turn: 0, getFlag: () => undefined, combatants: [combatant], scene };
  combatant.parent = combat;
  return { claim, combatant, combat, store, actor };
}

describe("Claim Wealth wiring in dungeon-combat (#1979)", () => {
  it("the real melee items carry reach-15", () => {
    expect(realMelee.length).toBeGreaterThan(0);
    for (const m of realMelee) expect(m.system.traits.value).toContain("reach-15");
  });

  it("offers it with the real item text when a flagged item is 3 squares away (its 15-foot reach), not at 4", async () => {
    const near = setup({ loot: [lootToken("t1", 8, [item("a", "Gold Ring", glow())])] });
    const entries = await combatApi.computeNpcProseEntries(near.combat, near.combatant, 3);
    expect(entries).toEqual([expect.objectContaining({ family: "prose", entryKey: "claim-wealth|nalfeshnee", mode: "on", cost: 1 })]);
    expect(entries[0].summary).toContain("Gold Ring");
    const far = setup({ loot: [lootToken("t1", 9, [item("a", "Gold Ring", glow())])] });
    expect(await combatApi.computeNpcProseEntries(far.combat, far.combatant, 3)).toEqual([]);
  });

  it("is not offered for an expired glow or an item on a creature token", async () => {
    const expired = setup({ loot: [lootToken("t1", 6, [item("a", "Ring", glow({ expiresAtWorldTime: 7000 }))])] });
    expect(await combatApi.computeNpcProseEntries(expired.combat, expired.combatant, 3)).toEqual([]);
    const held = setup({ loot: [lootToken("t1", 6, [item("a", "Ring", glow())], { type: "character" })] });
    expect(await combatApi.computeNpcProseEntries(held.combat, held.combatant, 3)).toEqual([]);
  });

  it("using it moves the item off the loot actor into the demon's stolenItems at the world time", async () => {
    const loot = lootToken("t1", 6, [item("a", "Gold Ring", glow()), item("b", "Dagger")]);
    const s = setup({ loot: [loot] });
    const [candidate] = await combatApi.computeNpcProseEntries(s.combat, s.combatant, 3);
    const out = await combatApi.executeNpcSelfCandidate(s.combat, s.combatant, candidate);
    expect(out.performed).toBe(true);
    expect(Array.from(loot.actor.items).map((i) => i.id)).toEqual(["b"]);
    expect(s.store.stolenItems).toHaveLength(1);
    expect(s.store.stolenItems[0]).toMatchObject({ item: { _id: "a", name: "Gold Ring" }, from: { actorId: "a-t1", tokenId: "t1" }, claimedAt: 7000 });
  });
});
