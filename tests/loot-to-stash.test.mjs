// tests/loot-to-stash.test.mjs -- #1067
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  isLootableCorpseActor,
  corpseHasLoot,
  lootCorpseToStash,
  renderLootStashButton,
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

describe("renderLootStashButton", () => {
  function fakeDom() {
    const made = [];
    globalThis.document = {
      createElement: () => {
        const b = { dataset: {}, listeners: {}, disabled: false, addEventListener(t, f) { this.listeners[t] = f; } };
        made.push(b);
        return b;
      },
    };
    const header = { append: vi.fn() };
    const root = { querySelector: (sel) => (sel.includes("sheet-header") ? header : null) };
    return { made, header, root };
  }
  const click = (b) => b.listeners.click({ preventDefault: vi.fn() });

  it("adds a localized button for a corpse with loot (jQuery-style html too)", () => {
    const { made, header, root } = fakeDom();
    expect(renderLootStashButton({ actor: lootActor() }, [root])).toBe(true);
    expect(made[0]).toMatchObject({ type: "button", textContent: "PF2EDC.Encounter.LootToStashButton" });
    expect(made[0].dataset.action).toBe("loot-to-stash");
    expect(header.append).toHaveBeenCalledWith(made[0]);
  });

  it("adds nothing for a chest, a character, an empty corpse or a repeat render", () => {
    const { made, root } = fakeDom();
    expect(renderLootStashButton({ actor: lootActor({ record: null }) }, root)).toBe(false);
    expect(renderLootStashButton({ actor: lootActor({ type: "character" }) }, root)).toBe(false);
    expect(renderLootStashButton({ actor: lootActor({ items: [] }) }, root)).toBe(false);
    expect(renderLootStashButton({ actor: null }, root)).toBe(false);
    const dup = { querySelector: () => ({}) };
    expect(renderLootStashButton({ actor: lootActor() }, dup)).toBe(false);
    expect(made).toHaveLength(0);
  });

  it("GM click loots directly", async () => {
    const { made, root } = fakeDom();
    globalThis.game.user = { isGM: true };
    const lootNow = vi.fn(async () => {});
    const relay = vi.fn();
    const actor = lootActor();
    renderLootStashButton({ actor }, root, { lootNow, relay });
    await click(made[0]);
    expect(lootNow).toHaveBeenCalledWith(actor.uuid);
    expect(relay).not.toHaveBeenCalled();
  });

  it("non-GM click relays lootToStash with scene and actor uuid, disabled in flight", async () => {
    const { made, root } = fakeDom();
    globalThis.game.user = { isGM: false };
    const lootNow = vi.fn();
    let release;
    const relay = vi.fn(() => new Promise((r) => (release = r)));
    const actor = lootActor();
    actor.token.parent = { id: "sceneA" };
    renderLootStashButton({ actor }, root, { lootNow, relay, refuse: async () => false });
    const p = click(made[0]);
    expect(made[0].disabled).toBe(true);
    await click(made[0]);
    expect(relay).toHaveBeenCalledTimes(1);
    release(true);
    await p;
    expect(relay).toHaveBeenCalledWith("lootToStash", { sceneId: "sceneA", actorUuid: actor.uuid });
    expect(lootNow).not.toHaveBeenCalled();
    expect(made[0].disabled).toBe(false);
  });
});

describe("renderLootStashButton refusal notice (#4378)", () => {
  function btn() {
    const made = [];
    globalThis.document = { createElement: () => { const b = { dataset: {}, listeners: {}, disabled: false, addEventListener(t, f) { this.listeners[t] = f; } }; made.push(b); return b; } };
    return { made, root: { querySelector: (sel) => (sel.includes("sheet-header") ? { append: vi.fn() } : null) } };
  }
  it("a refused player click relays nothing and the button re-enables; an allowed one relays", async () => {
    const { made, root } = btn();
    globalThis.game.user = { isGM: false };
    const actor = lootActor();
    actor.token.parent = { id: "sceneA" };
    const relay = vi.fn(async () => true);
    const refuse = vi.fn(async () => true);
    renderLootStashButton({ actor }, root, { lootNow: vi.fn(), relay, refuse });
    await made[0].listeners.click({ preventDefault: vi.fn() });
    expect(refuse).toHaveBeenCalledWith("lootToStash", { sceneId: "sceneA", actorUuid: actor.uuid });
    expect(relay).not.toHaveBeenCalled();
    expect(made[0].disabled).toBe(false);
    refuse.mockResolvedValue(false);
    await made[0].listeners.click({ preventDefault: vi.fn() });
    expect(relay).toHaveBeenCalledTimes(1);
  });
  it("a GM click never asks", async () => {
    const { made, root } = btn();
    globalThis.game.user = { isGM: true };
    const refuse = vi.fn();
    renderLootStashButton({ actor: lootActor() }, root, { lootNow: vi.fn(async () => {}), relay: vi.fn(), refuse });
    await made[0].listeners.click({ preventDefault: vi.fn() });
    expect(refuse).not.toHaveBeenCalled();
  });
});

describe("wiring (#1067)", () => {
  it("module.mjs hooks the loot sheet render and the lang keys exist", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("renderLootSheetPF2e", \(sheet, html\) => renderLootStashButton\(sheet, html\)\)/);
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    expect(lang["PF2EDC.Encounter.LootToStashButton"]).toBeTruthy();
    expect(lang["PF2EDC.Encounter.LootToStashDone"]).toContain("{items}");
  });
});
