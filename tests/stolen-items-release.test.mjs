// #1979: Claim Wealth -- vomiting the stolen items up: the release itself, the death hook body and the teleport seam.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { releaseStolenItems } from "../scripts/stolen-items.mjs";
import { handleStolenItemsOnDefeat, placeReturningToken } from "../scripts/dungeon-combat.mjs";

const MID = "pf2e-dungeon-crawl";
const glow = { sourceTokenId: "demonTok", expiresAtWorldTime: 9999 };

/** The stored record, in the shape claimItems writes (item data as toObject gives it, flags included). */
const stored = (id, name, over = {}) => ({
  item: { _id: id, name, type: "equipment", flags: { [MID]: { lightOfAvarice: glow } }, system: { containerId: null, quantity: 3 }, ...over },
  contents: [],
  from: { actorId: "L1", tokenId: "t1", name: "Corpse of Gorn" },
  claimedAt: 1000,
});

let created;
beforeEach(() => {
  created = { actors: [], tokenDocs: [] };
  globalThis.game = { ...(globalThis.game ?? {}), users: { activeGM: { isSelf: true } }, user: { isGM: true }, time: { worldTime: 2000 }, folders: [] };
  globalThis.Folder = { create: vi.fn(async () => null) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([data]) => {
      const actor = { id: "vomitActor", ...data, getTokenDocument: vi.fn(async (over) => ({ toObject: () => ({ name: data.name, actorId: "vomitActor", ...over }) })), delete: vi.fn(async () => {}) };
      created.actors.push(actor);
      return [actor];
    }),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function makeDemon(records) {
  const store = { stolenItems: records };
  const scene = { id: "sc1", tokens: [], createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.tokenDocs.push(...docs); return docs.map((d, i) => ({ id: `new${i}`, ...d })); }) };
  const actor = {
    id: "demonActor", name: "Nalfeshnee", type: "npc",
    getFlag: (s, k) => (s === MID ? store[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete store[k]; }),
  };
  const token = { id: "demonTok", name: "Nalfeshnee", x: 700, y: 300, width: 2, height: 2, elevation: 0, parent: scene, actor, update: vi.fn(async () => {}) };
  const combatant = { id: "c1", name: "Nalfeshnee", actor, token, parent: { id: "combat1" } };
  return { store, scene, actor, token, combatant };
}

describe("releaseStolenItems", () => {
  it("drops every stored item, data unchanged, as one loot actor and a token on the demon's square, then clears the record", async () => {
    const bag = stored("bag", "Pack", { type: "backpack" });
    bag.contents = [{ _id: "rope", name: "Rope", type: "equipment", flags: {}, system: { containerId: "bag", quantity: 1 } }];
    const d = makeDemon([stored("a", "Gold Ring"), bag, stored("c", "Cup")]);
    const r = await releaseStolenItems(d.actor, d.token, { reason: "death" });
    expect(r).toMatchObject({ dropped: 4, tokenId: "new0" });
    const [actor] = created.actors;
    expect(actor).toMatchObject({ type: "loot", name: "Nalfeshnee's vomit", ownership: { default: 3 } });
    expect(actor.items).toEqual([
      stored("a", "Gold Ring").item,
      bag.item,
      bag.contents[0],
      stored("c", "Cup").item,
    ]);
    expect(actor.items[0].flags[MID].lightOfAvarice).toEqual(glow);
    expect(actor.items[0].system.quantity).toBe(3);
    expect(created.tokenDocs).toEqual([expect.objectContaining({ x: 700, y: 300, actorId: "vomitActor" })]);
    expect(d.store.stolenItems).toBeUndefined();
    expect(d.actor.unsetFlag).toHaveBeenCalledWith(MID, "stolenItems");
  });

  it("a second call with the record cleared drops nothing", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    await releaseStolenItems(d.actor, d.token, { reason: "death" });
    const again = await releaseStolenItems(d.actor, d.token, { reason: "death" });
    expect(again).toEqual({ dropped: 0, tokenId: null });
    expect(globalThis.Actor.createDocuments).toHaveBeenCalledTimes(1);
  });

  it("an empty or missing record does nothing at all", async () => {
    for (const rec of [[], undefined]) {
      const d = makeDemon(rec);
      expect(await releaseStolenItems(d.actor, d.token, { reason: "death" })).toEqual({ dropped: 0, tokenId: null });
    }
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });

  it("a failed actor creation leaves the record intact and reports the error", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    globalThis.Actor.createDocuments.mockRejectedValueOnce(new Error("no actor"));
    const r = await releaseStolenItems(d.actor, d.token, { reason: "death" });
    expect(r).toMatchObject({ dropped: 0, tokenId: null, error: expect.stringContaining("no actor") });
    expect(d.store.stolenItems).toHaveLength(1);
    expect(d.actor.unsetFlag).not.toHaveBeenCalled();
  });

  it("a failed token creation removes the new actor, leaves the record and reports the error", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    d.scene.createEmbeddedDocuments.mockRejectedValueOnce(new Error("no token"));
    const r = await releaseStolenItems(d.actor, d.token, { reason: "teleport" });
    expect(r).toMatchObject({ dropped: 0, error: expect.stringContaining("no token") });
    expect(created.actors[0].delete).toHaveBeenCalled();
    expect(d.store.stolenItems).toHaveLength(1);
  });

  it("names the reason and the items in the chat line and the GM whisper", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    await releaseStolenItems(d.actor, d.token, { reason: "death" });
    const calls = globalThis.ChatMessage.create.mock.calls.map((c) => c[0]);
    const pub = calls.find((c) => !c.whisper);
    const gm = calls.find((c) => c.whisper);
    expect(pub.content).toMatch(/Nalfeshnee/);
    expect(pub.content).toMatch(/dies|death|slain|defeated/i);
    expect(gm.content).toContain("Gold Ring");
    expect(gm.content).toContain("Corpse of Gorn");
    const d2 = makeDemon([stored("a", "Gold Ring")]);
    globalThis.ChatMessage.create.mockClear();
    await releaseStolenItems(d2.actor, d2.token, { reason: "teleport" });
    expect(globalThis.ChatMessage.create.mock.calls.map((c) => c[0]).find((c) => !c.whisper).content).toMatch(/teleport/i);
  });

  it("drops at an explicit square when given one (the teleport destination)", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    await releaseStolenItems(d.actor, d.token, { reason: "teleport", at: { x: 1200, y: 400 } });
    expect(created.tokenDocs[0]).toMatchObject({ x: 1200, y: 400 });
  });

  it("two overlapping releases for the same creature drop once", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    const [r1, r2] = await Promise.all([releaseStolenItems(d.actor, d.token, { reason: "death" }), releaseStolenItems(d.actor, d.token, { reason: "teleport" })]);
    expect(r1.dropped + r2.dropped).toBe(1);
    expect(globalThis.Actor.createDocuments).toHaveBeenCalledTimes(1);
  });

  it("never throws on bad input", async () => {
    expect(await releaseStolenItems(null, null, {})).toEqual({ dropped: 0, tokenId: null });
  });
});

describe("handleStolenItemsOnDefeat", () => {
  it("a defeat drops the items (an encounter scene and a dungeon room alike: it reads only the combatant)", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    await handleStolenItemsOnDefeat(d.combatant, { defeated: true });
    expect(created.actors).toHaveLength(1);
    expect(d.store.stolenItems).toBeUndefined();
  });

  it("defeated: false, an unrelated change and a creature with no record do nothing", async () => {
    const a = makeDemon([stored("a", "Gold Ring")]);
    await handleStolenItemsOnDefeat(a.combatant, { defeated: false });
    await handleStolenItemsOnDefeat(a.combatant, { initiative: 12 });
    await handleStolenItemsOnDefeat(a.combatant, {});
    expect(created.actors).toHaveLength(0);
    expect(a.store.stolenItems).toHaveLength(1);
    const b = makeDemon(undefined);
    await handleStolenItemsOnDefeat(b.combatant, { defeated: true });
    expect(created.actors).toHaveLength(0);
  });

  it("a non-GM client, or a GM who is not the active one, does nothing", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    globalThis.game.users = { activeGM: { isSelf: false } };
    await handleStolenItemsOnDefeat(d.combatant, { defeated: true });
    expect(created.actors).toHaveLength(0);
    globalThis.game.users = undefined;
    globalThis.game.user = { isGM: false };
    await handleStolenItemsOnDefeat(d.combatant, { defeated: true });
    expect(created.actors).toHaveLength(0);
  });

  it("a throwing release does not escape the hook", async () => {
    const d = makeDemon([stored("a", "Gold Ring")]);
    d.actor.getFlag = () => { throw new Error("boom"); };
    await expect(handleStolenItemsOnDefeat(d.combatant, { defeated: true })).resolves.toBeUndefined();
    await expect(handleStolenItemsOnDefeat(null, { defeated: true })).resolves.toBeUndefined();
  });
});

describe("the teleport seam: placeReturningToken", () => {
  function returning(records) {
    const d = makeDemon(records);
    d.scene.grid = { size: 100 };
    d.scene.dimensions = {};
    d.scene.tokens = [];
    d.token.x = 0;
    d.token.y = 0;
    d.token.width = 1;
    d.token.height = 1;
    d.token.update = vi.fn(async (changes) => { Object.assign(d.token, changes); });
    return d;
  }
  it("a returning creature with stolen items drops them at the new square, once", async () => {
    const d = returning([stored("a", "Gold Ring")]);
    const r = await placeReturningToken(d.token, { x: 500, y: 300 });
    expect(r.moved).toBe(true);
    expect(created.actors).toHaveLength(1);
    expect(created.tokenDocs[0]).toMatchObject({ x: 500, y: 300 });
    expect(d.store.stolenItems).toBeUndefined();
    await placeReturningToken(d.token, { x: 900, y: 300 });
    expect(created.actors).toHaveLength(1);
  });

  it("one without stolen items behaves as before and drops nothing", async () => {
    const d = returning(undefined);
    const r = await placeReturningToken(d.token, { x: 500, y: 300 });
    expect(r).toEqual({ moved: true });
    expect(d.token.update).toHaveBeenCalledWith({ x: 500, y: 300 }, { pf2edcScripted: true });
    expect(created.actors).toHaveLength(0);
  });

  it("a creature that did not move drops nothing", async () => {
    const d = returning([stored("a", "Gold Ring")]);
    const r = await placeReturningToken(d.token, { x: 0, y: 0 });
    expect(r).toEqual({ moved: false });
    expect(created.actors).toHaveLength(0);
  });

  it("a release that fails does not break the return", async () => {
    const d = returning([stored("a", "Gold Ring")]);
    globalThis.Actor.createDocuments.mockRejectedValueOnce(new Error("no actor"));
    const r = await placeReturningToken(d.token, { x: 500, y: 300 });
    expect(r.moved).toBe(true);
  });
});

describe("registration", () => {
  it("module.mjs registers the defeat hook beside the #1421 one", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/Hooks\.on\("updateCombatant", \(combatant, changes\) => handleStolenItemsOnDefeat\(combatant, changes \?\? \{\}\)\)/);
    expect(src).toMatch(/handleStolenItemsOnDefeat,/);
  });
});
