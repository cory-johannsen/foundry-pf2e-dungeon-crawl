import { describe, it, expect, beforeEach, vi } from "vitest";

const order = [];
let returnImpl = async () => order.push("return");
vi.mock("../scripts/encounter-scene.mjs", async (orig) => {
  const actual = await orig();
  return {
    ...actual,
    returnFromEncounterScene: vi.fn((...a) => returnImpl(...a)),
  };
});

import { resolveSlotCombat, moveLootToParty } from "../scripts/dungeon-combat.mjs";
import { returnFromEncounterScene, isResolving, returnAfterHandDeletedCombat } from "../scripts/encounter-scene.mjs";

function npc(id, items = [{ type: "weapon", name: "Sword" }, { type: "effect", name: "Fx" }], coins = { gp: 3 }) {
  return {
    id,
    tokenId: `tok-${id}`,
    isDefeated: true,
    token: { disposition: -1, update: async () => {} },
    actor: {
      id: `a-${id}`,
      system: { attributes: { hp: { value: 0 } }, details: { level: { value: 2 } } },
      toObject: () => ({ items }),
      inventory: { coins },
    },
  };
}

let party, api, scene, combat;
function setup(flagged) {
  party = {
    members: [{ id: "pc" }],
    createEmbeddedDocuments: vi.fn(async () => order.push("items")),
    inventory: { addCoins: vi.fn(async () => order.push("coins")) },
  };
  api = {
    partyLevel: async () => 1,
    grantPartyXp: vi.fn(async () => order.push("xp")),
    postChatCard: vi.fn(async () => order.push("chat")),
  };
  scene = {
    id: "s1",
    tokens: [],
    getFlag: (_m, k) => (flagged && k === "encounterScene" ? { originSceneId: "o" } : undefined),
    deleteEmbeddedDocuments: vi.fn(async () => order.push("tokens")),
  };
  combat = {
    id: "c1",
    combatants: [npc("n1")],
    scene,
    getFlag: (_m, k) => (k === "dungeonSlot" ? 1 : undefined),
    delete: async () => order.push("delete"),
  };
  globalThis.foundry = { audio: { AudioHelper: { play: () => ({ catch: () => {} }) } } };
  globalThis.Actor = { deleteDocuments: vi.fn(async () => {}), createDocuments: vi.fn(async () => [{ id: "loot1" }]) };
  globalThis.game = {
    user: { isGM: true },
    actors: { party },
    combats: { find: (fn) => [combat].find(fn) },
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${d.items}|${d.coins}` },
  };
  globalThis.ui = { notifications: { warn: vi.fn() } };
}
const run = (outcome) => resolveSlotCombat({ id: "s1" }, 1, outcome, api);

beforeEach(() => {
  order.length = 0;
  returnFromEncounterScene.mockClear();
  returnImpl = async () => order.push("return");
});

describe("moveLootToParty (#1296)", () => {
  it("creates lootable items, sums coins, returns counts", async () => {
    setup(true);
    const r = await moveLootToParty([npc("a"), npc("b", [{ type: "armor" }], { gp: 2, sp: 5 })], party);
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [, data] = party.createEmbeddedDocuments.mock.calls[0];
    expect(data.map((d) => d.type)).toEqual(["weapon", "armor"]);
    expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 5, sp: 5 });
    expect(r.coinText).toBe("5 gp, 5 sp");
    expect(r).toMatchObject({ items: 2, coins: true });
  });
  it("skips safely with no party or nothing to move", async () => {
    setup(true);
    expect(await moveLootToParty([npc("a")], null)).toMatchObject({ items: 0, coins: false });
    const r = await moveLootToParty([npc("a", [{ type: "effect" }], { gp: 0 })], party);
    expect(r).toMatchObject({ items: 0, coins: false });
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("coins are paid once (#1296)", () => {
  it("does not copy coin treasure items; addCoins pays them", async () => {
    setup(true);
    const coinItem = { type: "treasure", name: "Gold Pieces", system: { stackGroup: "coins" } };
    const gem = { type: "treasure", name: "Gem", system: {} };
    const r = await moveLootToParty([npc("a", [coinItem, gem], { gp: 3 })], party);
    const [, data] = party.createEmbeddedDocuments.mock.calls[0];
    expect(data.map((d) => d.name)).toEqual(["Gem"]);
    expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 3 });
    expect(r).toMatchObject({ items: 1, coins: true, coinText: "3 gp" });
  });
  it("skips the real compendium Gold Pieces shape (category coin, no stackGroup) (#1598)", async () => {
    setup(true);
    // equipment-srd "Gold Pieces": type treasure, system.category "coin", stackGroup null.
    const gold = { type: "treasure", name: "Gold Pieces", system: { category: "coin", stackGroup: null, quantity: 15 } };
    const dagger = { type: "weapon", name: "Dagger", system: {} };
    const r = await moveLootToParty([npc("a", [dagger, gold], { gp: 15 })], party);
    const [, data] = party.createEmbeddedDocuments.mock.calls[0];
    expect(data.map((d) => d.name)).toEqual(["Dagger"]);
    expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 15 });
    expect(r).toMatchObject({ items: 1, coins: true });
  });
  it("coin-only loot still counts as loot without creating items", async () => {
    setup(true);
    const coinItem = { type: "treasure", system: { stackGroup: "coins" } };
    const r = await moveLootToParty([npc("a", [coinItem], { gp: 3 })], party);
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(r).toMatchObject({ items: 0, coins: true });
  });
});

describe("resolveCombat on an encounter scene (#1296)", () => {
  it("a loot transfer failure warns and a chat failure does not log it", async () => {
    setup(true);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    party.createEmbeddedDocuments = vi.fn(async () => { throw new Error("x"); });
    await run("victory");
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.LootFailed");
    expect(err.mock.calls.some((c) => String(c[0]).includes("loot transfer failed"))).toBe(true);
    err.mockClear();
    ui.notifications.warn.mockClear();
    setup(true);
    api.postChatCard = vi.fn(async () => { throw new Error("chat"); });
    await run("victory");
    expect(ui.notifications.warn).not.toHaveBeenCalled();
    expect(err.mock.calls.some((c) => String(c[0]).includes("loot transfer failed"))).toBe(false);
    err.mockRestore();
  });
  it("victory: xp, loot, delete tokens, return last", async () => {
    setup(true);
    await run("victory");
    expect(api.grantPartyXp).toHaveBeenCalled();
    expect(party.createEmbeddedDocuments).toHaveBeenCalled();
    expect(Actor.createDocuments).not.toHaveBeenCalled();
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|3 gp" });
    expect(order.at(-1)).toBe("return");
    expect(order.indexOf("tokens")).toBeGreaterThan(order.indexOf("items"));
    expect(isResolving("s1")).toBe(false);
  });
  it("defeat: no xp, no loot, still returns", async () => {
    setup(true);
    await run("defeat");
    expect(api.grantPartyXp).not.toHaveBeenCalled();
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(returnFromEncounterScene).toHaveBeenCalledWith(scene);
  });
  it("non-scene combat never touches the scene helpers or party loot", async () => {
    setup(false);
    await run("victory");
    expect(returnFromEncounterScene).not.toHaveBeenCalled();
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(Actor.createDocuments).toHaveBeenCalled();
  });

  it("keeps the resolving flag during the return; a hook-style call then does nothing", async () => {
    setup(true);
    let release;
    let seen;
    returnImpl = () =>
      new Promise((res) => {
        release = res;
      });
    const p = run("victory");
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    seen = isResolving("s1");
    scene.delete = vi.fn();
    scene.flags = { "pf2e-dungeon-crawl": { encounterScene: { originSceneId: "o" } } };
    expect(await returnAfterHandDeletedCombat({ scene })).toBe("kept");
    expect(scene.delete).not.toHaveBeenCalled();
    release();
    await p;
    expect(seen).toBe(true);
    expect(isResolving("s1")).toBe(false);
  });
  it("a throwing loot transfer still deletes tokens and returns", async () => {
    setup(true);
    party.createEmbeddedDocuments = vi.fn(async () => {
      throw new Error("boom");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await run("victory");
    err.mockRestore();
    expect(scene.deleteEmbeddedDocuments).toHaveBeenCalled();
    expect(returnFromEncounterScene).toHaveBeenCalledWith(scene);
  });
  it("a throw mid-resolution still clears the flag and returns", async () => {
    setup(true);
    combat.delete = async () => {
      throw new Error("mid");
    };
    await expect(run("victory")).rejects.toThrow("mid");
    expect(returnFromEncounterScene).toHaveBeenCalledWith(scene);
    expect(isResolving("s1")).toBe(false);
  });
});

describe("resolveCombat on a standalone encounter (#1309)", () => {
  function setupStandalone() {
    setup(false);
    // The room-slot lookup (first getFlag call) must find the combat; after
    // that the combat reports no dungeonSlot, i.e. a standalone fight.
    let lookedUp = false;
    combat.getFlag = () => {
      if (lookedUp) return undefined;
      lookedUp = true;
      return 1;
    };
  }
  it("victory pays the party stash and posts the card", async () => {
    setupStandalone();
    await run("victory");
    expect(party.createEmbeddedDocuments).toHaveBeenCalled();
    expect(party.inventory.addCoins).toHaveBeenCalled();
    expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|3 gp" });
    expect(Actor.createDocuments).not.toHaveBeenCalled();
    expect(returnFromEncounterScene).not.toHaveBeenCalled();
  });
  it("defeat pays nothing", async () => {
    setupStandalone();
    await run("defeat");
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(api.postChatCard).not.toHaveBeenCalled();
  });
  it("a transfer failure warns and combat still resolves", async () => {
    setupStandalone();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    party.createEmbeddedDocuments = vi.fn(async () => {
      throw new Error("x");
    });
    await run("victory");
    err.mockRestore();
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.LootFailed");
    expect(order).toContain("delete");
  });
  it("a standalone victory with nothing carried posts no card and no warning", async () => {
    setupStandalone();
    combat.combatants = [npc("n1", [{ type: "effect" }], { gp: 0 })];
    await run("victory");
    expect(api.postChatCard).not.toHaveBeenCalled();
    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });
  it("a flagged scene on a dungeon-run combat pays only once", async () => {
    setup(true);
    await run("victory");
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(api.postChatCard).toHaveBeenCalledTimes(1);
  });
});

describe("GM-specified encounter loot (#1562)", () => {
  const rope = { name: "Rope", type: "equipment", uuid: "Item.r", system: { quantity: 1 } };
  const LOOT = { items: [{ source: rope, quantity: 2 }], coins: { pp: 0, gp: 5, sp: 0, cp: 0 }, includeNpcGear: false };

  describe("moveLootToParty", () => {
    it("replace: pays only the listed items and coins, not the NPC's own gear or coins", async () => {
      setup(true);
      const r = await moveLootToParty([npc("a", [{ type: "weapon", name: "Sword" }], { gp: 3 })], party, { loot: LOOT, includeNpcGear: false });
      const paid = party.createEmbeddedDocuments.mock.calls[0][1];
      expect(paid.map((i) => i.name)).toEqual(["Rope"]);
      expect(paid[0].system.quantity).toBe(2);
      expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 5 });
      expect(r).toMatchObject({ items: 1, coins: true, coinText: "5 gp" });
    });
    it("also pay NPC gear: both, coins summed", async () => {
      setup(true);
      const r = await moveLootToParty([npc("a", [{ type: "weapon", name: "Sword" }], { gp: 3 })], party, { loot: LOOT, includeNpcGear: true });
      expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name).sort()).toEqual(["Rope", "Sword"]);
      expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 8 });
      expect(r.coinText).toBe("8 gp");
    });
    it("no list, an empty list or no options behaves exactly as #1309", async () => {
      for (const opts of [undefined, {}, { loot: null }, { loot: { items: [], coins: { gp: 0 }, includeNpcGear: false }, includeNpcGear: true }]) {
        setup(true);
        const r = await moveLootToParty([npc("a")], party, opts);
        expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name)).toEqual(["Sword"]);
        expect(r).toMatchObject({ items: 1, coins: true, coinText: "3 gp" });
      }
    });
    it("pays from the stored source doc after the original item is gone, without mutating the record", async () => {
      setup(true);
      const record = JSON.parse(JSON.stringify(LOOT));
      await moveLootToParty([], party, { loot: record, includeNpcGear: false });
      expect(record).toEqual(LOOT);
      expect(party.createEmbeddedDocuments.mock.calls[0][1][0]).toMatchObject({ name: "Rope", type: "equipment" });
    });
  });

  describe("resolving the combat", () => {
    function setupStandaloneLoot(flag) {
      setup(false);
      let lookedUp = false;
      combat.getFlag = (_m, k) => {
        if (k === "loot") return flag;
        if (lookedUp) return undefined;
        lookedUp = true;
        return 1;
      };
    }
    it("a victory with the flag and the checkbox off replaces the NPC's gear; one card with the counts", async () => {
      setupStandaloneLoot(LOOT);
      await run("victory");
      expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name)).toEqual(["Rope"]);
      expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 5 });
      expect(api.postChatCard).toHaveBeenCalledTimes(1);
      expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|5 gp" });
    });
    it("with the checkbox on it adds to the NPC's gear", async () => {
      setupStandaloneLoot({ ...LOOT, includeNpcGear: true });
      await run("victory");
      expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name).sort()).toEqual(["Rope", "Sword"]);
      expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|2|8 gp" });
    });
    it("an empty flag, no flag, or a malformed flag pays the #1309 loot", async () => {
      for (const flag of [undefined, { items: [], coins: { gp: 0 }, includeNpcGear: true }, "junk", 7]) {
        setupStandaloneLoot(flag);
        await run("victory");
        expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name)).toEqual(["Sword"]);
        expect(api.postChatCard).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|3 gp" });
      }
    });
    it("a defeat (flee or wipe) pays nothing", async () => {
      setupStandaloneLoot(LOOT);
      await run("defeat");
      expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(party.inventory.addCoins).not.toHaveBeenCalled();
    });
    it("a dungeon-run combat (dungeonSlot) is unaffected by the flag", async () => {
      setup(false);
      combat.getFlag = (_m, k) => (k === "loot" ? LOOT : k === "dungeonSlot" ? 1 : undefined);
      await run("victory");
      expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("a throwing transfer warns and the combat still resolves", async () => {
      setupStandaloneLoot(LOOT);
      party.createEmbeddedDocuments = vi.fn(async () => { throw new Error("x"); });
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      await run("victory");
      err.mockRestore();
      expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.LootFailed");
      expect(order).toContain("delete");
    });
    it("replace with nobody carrying anything still pays the list", async () => {
      setupStandaloneLoot(LOOT);
      combat.combatants = [npc("n1", [{ type: "effect" }], { gp: 0 })];
      await run("victory");
      expect(party.createEmbeddedDocuments.mock.calls[0][1].map((i) => i.name)).toEqual(["Rope"]);
    });
  });
});
