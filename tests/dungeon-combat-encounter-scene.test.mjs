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
    chat: vi.fn(async () => order.push("chat")),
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
  };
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

describe("resolveCombat on an encounter scene (#1296)", () => {
  it("victory: xp, loot, delete tokens, return last", async () => {
    setup(true);
    await run("victory");
    expect(api.grantPartyXp).toHaveBeenCalled();
    expect(party.createEmbeddedDocuments).toHaveBeenCalled();
    expect(Actor.createDocuments).not.toHaveBeenCalled();
    expect(api.chat).toHaveBeenCalledWith("PF2EDC.Encounter.LootToParty", expect.objectContaining({ items: 1, coins: "3 gp" }));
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
