// tests/loot-to-stash.test.mjs -- #1067
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  isLootableCorpseActor,
  corpseHasLoot,
  lootCorpseToStash,
} from "../scripts/loot-to-stash.mjs";

const MODULE = "pf2e-dungeon-crawl";

/** A loot actor with a live item list; deleteEmbeddedDocuments mutates it. */
function lootActor({ items, coins = {}, record = { diedAtWorldTime: 5 }, type = "loot", uuid = "Actor.loot1" } = {}) {
  const list = items ?? [
    { id: "i1", type: "weapon", name: "Sword", system: {} },
    { id: "i2", type: "effect", name: "Fx", system: {} },
  ];
  const actor = {
    id: "loot1",
    uuid,
    type,
    items: list,
    inventory: { coins: { pp: 0, gp: 0, sp: 0, cp: 0, ...coins } },
    toObject: () => ({ items: list.map((i) => ({ ...i })) }),
    deleteEmbeddedDocuments: vi.fn(async (_n, ids) => {
      for (const id of ids) {
        const idx = list.findIndex((i) => i.id === id);
        if (idx >= 0) list.splice(idx, 1);
      }
      // Coin treasure items back the coin totals.
      if (!list.some((i) => i.system?.stackGroup === "coins")) {
        for (const k of Object.keys(actor.inventory.coins)) actor.inventory.coins[k] = 0;
      }
    }),
  };
  const token = {
    id: "t1",
    actor,
    getFlag: (m, k) => (m === MODULE && k === "corpse" ? record : undefined),
  };
  actor.token = record === null ? null : token;
  actor.getActiveTokens = () => [];
  return actor;
}

const coinItem = (gp = 3) => ({ id: "c1", type: "treasure", name: "Gold", system: { stackGroup: "coins", quantity: gp } });

let party, post, actors;
beforeEach(() => {
  party = {
    createEmbeddedDocuments: vi.fn(async () => {}),
    inventory: { addCoins: vi.fn(async () => {}) },
  };
  post = vi.fn(async () => {});
  actors = {};
  globalThis.fromUuid = vi.fn(async (u) => actors[u] ?? null);
  globalThis.ui = { notifications: { warn: vi.fn(), info: vi.fn() } };
  globalThis.game = {
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${d.items}|${d.coins}` },
    actors: { party },
  };
});

describe("isLootableCorpseActor / corpseHasLoot", () => {
  it("accepts a loot actor whose token carries a non-PC corpse record", () => {
    expect(isLootableCorpseActor(lootActor())).toBe(true);
  });
  it("rejects a chest (no record), a PC corpse, a non-loot actor and null", () => {
    expect(isLootableCorpseActor(lootActor({ record: null }))).toBe(false);
    expect(isLootableCorpseActor(lootActor({ record: { diedAtWorldTime: 1, pc: true } }))).toBe(false);
    expect(isLootableCorpseActor(lootActor({ type: "character" }))).toBe(false);
    expect(isLootableCorpseActor(null)).toBe(false);
  });
  it("finds the token through the viewed scene when the actor has none", () => {
    const a = lootActor();
    const token = a.token;
    a.token = null;
    globalThis.game.scenes = { viewed: { tokens: [token] } };
    expect(isLootableCorpseActor(a)).toBe(true);
  });
  it("corpseHasLoot reflects items and coins", () => {
    expect(corpseHasLoot(lootActor())).toBe(true);
    expect(corpseHasLoot(lootActor({ items: [{ id: "x", type: "effect", system: {} }] }))).toBe(false);
    expect(corpseHasLoot(lootActor({ items: [], coins: { gp: 2 } }))).toBe(true);
  });
});

describe("lootCorpseToStash", () => {
  it("moves items and coins, empties the corpse, posts the card and notifies", async () => {
    const a = lootActor({ items: [{ id: "i1", type: "weapon", system: {} }, coinItem(3)], coins: { gp: 3 } });
    actors[a.uuid] = a;
    const r = await lootCorpseToStash(a.uuid, { party, postChatCard: post });
    expect(r).toEqual({ items: 1, coins: true, coinText: "3 gp" });
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(party.inventory.addCoins).toHaveBeenCalledWith({ gp: 3 });
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["i1", "c1"]);
    expect(corpseHasLoot(a)).toBe(false);
    expect(post).toHaveBeenCalledWith({ content: "PF2EDC.Encounter.LootToParty|1|3 gp" });
    expect(ui.notifications.info).toHaveBeenCalledWith("PF2EDC.Encounter.LootToStashDone|1|3 gp");
  });

  it("a partly looted corpse moves only what remains", async () => {
    const a = lootActor({ items: [{ id: "i2", type: "armor", system: {} }] });
    actors[a.uuid] = a;
    const r = await lootCorpseToStash(a.uuid, { party, postChatCard: post });
    expect(r.items).toBe(1);
    expect(party.createEmbeddedDocuments.mock.calls[0][1]).toHaveLength(1);
  });

  it("a second call finds the corpse empty: null, no duplicate party items", async () => {
    const a = lootActor();
    actors[a.uuid] = a;
    await lootCorpseToStash(a.uuid, { party, postChatCard: post });
    expect(await lootCorpseToStash(a.uuid, { party, postChatCard: post })).toBeNull();
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("two simultaneous calls move the loot once", async () => {
    const a = lootActor();
    actors[a.uuid] = a;
    const [r1, r2] = await Promise.all([
      lootCorpseToStash(a.uuid, { party, postChatCard: post }),
      lootCorpseToStash(a.uuid, { party, postChatCard: post }),
    ]);
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    expect(party.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("refuses a chest, a PC corpse and an unknown uuid", async () => {
    const chest = lootActor({ record: null, uuid: "Actor.chest" });
    const pc = lootActor({ record: { diedAtWorldTime: 1, pc: true }, uuid: "Actor.pc" });
    actors[chest.uuid] = chest;
    actors[pc.uuid] = pc;
    for (const u of ["Actor.chest", "Actor.pc", "Actor.none"]) {
      expect(await lootCorpseToStash(u, { party, postChatCard: post })).toBeNull();
    }
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(chest.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a relayed request for a corpse on a different scene is refused", async () => {
    const a = lootActor();
    a.token.parent = { id: "sceneA" };
    actors[a.uuid] = a;
    expect(await lootCorpseToStash(a.uuid, { party, postChatCard: post, sceneId: "sceneB" })).toBeNull();
    expect(party.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await lootCorpseToStash(a.uuid, { party, postChatCard: post, sceneId: "sceneA" })).not.toBeNull();
  });

  it("a party write failure leaves the corpse intact, warns, posts nothing", async () => {
    const a = lootActor({ items: [{ id: "i1", type: "weapon", system: {} }, coinItem(3)], coins: { gp: 3 } });
    actors[a.uuid] = a;
    party.createEmbeddedDocuments.mockRejectedValue(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await lootCorpseToStash(a.uuid, { party, postChatCard: post });
    err.mockRestore();
    expect(r).toBeNull();
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(corpseHasLoot(a)).toBe(true);
    expect(ui.notifications.warn).toHaveBeenCalledWith("PF2EDC.Encounter.LootFailed");
    expect(post).not.toHaveBeenCalled();
  });

  it("no party: nothing removed, null", async () => {
    const a = lootActor();
    actors[a.uuid] = a;
    globalThis.game.actors = {};
    expect(await lootCorpseToStash(a.uuid, { postChatCard: post })).toBeNull();
    expect(a.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a chat card failure does not undo the transfer", async () => {
    const a = lootActor();
    actors[a.uuid] = a;
    post.mockRejectedValue(new Error("chat"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await lootCorpseToStash(a.uuid, { party, postChatCard: post });
    err.mockRestore();
    expect(r.items).toBe(1);
    expect(corpseHasLoot(a)).toBe(false);
  });
});
