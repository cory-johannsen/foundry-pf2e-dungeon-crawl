// #2208 Task 2: the victory path of resolveSlotCombat pays per-force lists through the real planner.
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../scripts/encounter-scene.mjs", async (orig) => {
  const actual = await orig();
  return { ...actual, returnFromEncounterScene: vi.fn(async () => {}) };
});

import { resolveSlotCombat } from "../scripts/dungeon-combat.mjs";

const M = "pf2e-dungeon-crawl";
const ROPE = { name: "Rope", type: "equipment", uuid: "Item.r", system: {} };
const GEM = { name: "Gem", type: "treasure", uuid: "Item.g", system: {} };
const L = (gp, items = [], gear = false) => ({ items, coins: { gp }, includeNpcGear: gear });

// A combatant in the live shape: a hostile token with the forceId token flag, hp 0 or alive, own gear + 3 gp.
let k = 0;
function foe(forceId, { alive = false, gear = "Sword" } = {}) {
  const id = `n${++k}`;
  const flags = { [M]: { forceId } };
  return {
    id,
    tokenId: `tok-${id}`,
    isDefeated: !alive,
    token: { id: `tok-${id}`, disposition: -1, flags, getFlag: (m, key) => flags[m]?.[key], update: async () => {} },
    actor: {
      id: `a-${id}`,
      system: { attributes: { hp: { value: alive ? 5 : 0 } }, details: { level: { value: 2 } } },
      toObject: () => ({ items: [{ type: "weapon", name: gear }] }),
      inventory: { coins: { gp: 3 } },
    },
    getFlag: () => undefined,
  };
}

let party, api, combat, flags;
function setup(combatants, flagBag, { dungeonRun = false } = {}) {
  flags = { ...flagBag };
  party = { members: [{ id: "pc" }], createEmbeddedDocuments: vi.fn(async () => {}), inventory: { addCoins: vi.fn(async () => {}) } };
  api = { partyLevel: async () => 1, grantPartyXp: vi.fn(async () => {}), postChatCard: vi.fn(async () => {}) };
  const scene = { id: "s1", tokens: [], getFlag: () => undefined, deleteEmbeddedDocuments: vi.fn(async () => {}) };
  let lookedUp = false;
  combat = {
    id: "c1",
    combatants,
    scene,
    getFlag: (_m, key) => {
      if (key === "dungeonSlot") {
        if (dungeonRun) return 1;
        if (!lookedUp) { lookedUp = true; return 1; } // the room-slot lookup finds it, then it reads as standalone
        return undefined;
      }
      return flags[key];
    },
    delete: async () => {},
  };
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.game = {
    user: { isGM: true },
    actors: { party },
    combats: { find: (fn) => [combat].find(fn) },
    i18n: { localize: (key) => key, format: (key, d) => `${key}|${d.items}|${d.coins}` },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
const run = (outcome) => resolveSlotCombat({ id: "s1" }, 1, outcome, api);
const T = (extra = {}) => ({ hostility: "players", hostileTo: [], retaliation: "force", ...extra });
const paidNames = () => party.createEmbeddedDocuments.mock.calls.flatMap((c) => c[1].map((i) => i.name)).sort();

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));

describe("victory pays per-force lists (#2208)", () => {
  it("a fully defeated force pays its list in its own transfer; one card with the combined totals", async () => {
    setup([foe("f1"), foe("f2")], { loot: L(1), forces: { f1: T({ loot: L(2, [{ source: ROPE, quantity: 1 }]) }), f2: T({ loot: L(3, [{ source: GEM, quantity: 2 }]) }) } });
    await run("victory");
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(2); // global has no items: its coins only
    expect(paidNames()).toEqual(["Gem", "Rope"]);
    expect(party.inventory.addCoins.mock.calls.map((c) => c[0].gp)).toEqual([1, 2, 3]);
    expect(api.postChatCard).toHaveBeenCalledTimes(1);
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|2|6 gp" });
  });
  it("a force with a survivor pays nothing (the other force and the encounter list still pay)", async () => {
    setup([foe("f1"), foe("f1", { alive: true }), foe("f2")], { loot: L(1), forces: { f1: T({ loot: L(20, [{ source: ROPE, quantity: 1 }]) }), f2: T({ loot: L(3) }) } });
    await run("victory");
    expect(paidNames()).toEqual([]);
    expect(party.inventory.addCoins.mock.calls.map((c) => c[0].gp)).toEqual([1, 3]);
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|0|4 gp" });
  });
  it("an allied force pays nothing", async () => {
    setup([foe("f1"), foe("f2")], { forces: { f1: T({ allied: true, flipped: {}, loot: L(20) }), f2: T({ loot: L(3) }) } });
    await run("victory");
    expect(party.inventory.addCoins.mock.calls.map((c) => c[0].gp)).toEqual([3]);
  });
  it("gear: a list-owning force pays its members' gear only through its own checkbox", async () => {
    setup([foe("f1", { gear: "A" }), foe("f2", { gear: "B" })], { forces: { f1: T({ loot: L(2, [], true) }), f2: T({ loot: L(3, [], false) }) } });
    await run("victory");
    expect(paidNames()).toEqual(["A"]);
  });
  it("the encounter checkbox pays only list-less forces' gear, not a listed force's", async () => {
    setup([foe("f1", { gear: "A" }), foe("f2", { gear: "B" })], { loot: L(1, [], true), forces: { f1: T({ loot: L(2) }), f2: T() } });
    await run("victory");
    expect(paidNames()).toEqual(["B"]);
  });
  it("no force list: today's single transfer and card", async () => {
    setup([foe("f1")], { forces: { f1: T() } });
    await run("victory");
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|3 gp" });
  });
  it("a flee or a wipe pays nothing", async () => {
    for (const outcome of ["defeat", "fled"]) {
      setup([foe("f1")], { loot: L(1), forces: { f1: T({ loot: L(2) }) } });
      await run(outcome);
      expect(party.inventory.addCoins).not.toHaveBeenCalled();
      expect(api.postChatCard).not.toHaveBeenCalled();
    }
  });
  it("a dungeon-run combat is unaffected by a force list", async () => {
    setup([foe("f1")], { forces: { f1: T({ loot: L(2) }) } }, { dungeonRun: true });
    await run("victory");
    expect(party.inventory.addCoins).not.toHaveBeenCalled();
  });
  it("a failed transfer warns once, the other list still pays and combat resolves", async () => {
    setup([foe("f1"), foe("f2")], { forces: { f1: T({ loot: L(2, [{ source: ROPE, quantity: 1 }]) }), f2: T({ loot: L(3) }) } });
    party.createEmbeddedDocuments = vi.fn(async () => { throw new Error("x"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run("victory");
    err.mockRestore();
    expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.LootFailed");
    expect(party.inventory.addCoins.mock.calls.map((c) => c[0].gp)).toEqual([3]);
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|0|3 gp" });
  });
});
