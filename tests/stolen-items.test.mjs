// #1979: Claim Wealth -- the flagged items, the reach and the claim into the nalfeshnee's stolenItems record.
import { describe, it, expect, vi } from "vitest";
import { readLightOfAvarice, readReachFeet, collectFlaggedItems, claimItems, STOLEN_ITEMS_FLAG, LIGHT_OF_AVARICE_FLAG } from "../scripts/stolen-items.mjs";

const MID = "pf2e-dungeon-crawl";
const NOW = 1000;
const glow = (over = {}) => ({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60, ...over });

describe("readLightOfAvarice", () => {
  const item = (flag) => ({ flags: { [MID]: { lightOfAvarice: flag } } });
  it("is true for an unexpired flag set by this demon's token", () => {
    expect(readLightOfAvarice(item(glow()), { sourceTokenId: "demonTok", now: NOW })).toBe(true);
  });
  it("is false for an expired flag (at the moment of expiry too)", () => {
    expect(readLightOfAvarice(item(glow({ expiresAtWorldTime: NOW - 1 })), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice(item(glow({ expiresAtWorldTime: NOW })), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
  });
  it("is false for another demon's flag, a missing flag and a non-object flag", () => {
    expect(readLightOfAvarice(item(glow({ sourceTokenId: "other" })), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice({ flags: {} }, { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice(item(true), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice(item("glow"), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice(null, { sourceTokenId: "demonTok", now: NOW })).toBe(false);
  });
  it("is false when the expiry is not a number or the claimant is unknown", () => {
    expect(readLightOfAvarice(item(glow({ expiresAtWorldTime: "9999" })), { sourceTokenId: "demonTok", now: NOW })).toBe(false);
    expect(readLightOfAvarice(item(glow()), { sourceTokenId: undefined, now: NOW })).toBe(false);
    expect(readLightOfAvarice(item(glow()), { sourceTokenId: "demonTok", now: undefined })).toBe(false);
  });
  it("reads the live shape: a document whose getFlag returns the same object", () => {
    const doc = { flags: { [MID]: { lightOfAvarice: glow() } }, getFlag: vi.fn((scope, key) => (scope === MID && key === "lightOfAvarice" ? glow() : undefined)) };
    expect(readLightOfAvarice(doc, { sourceTokenId: "demonTok", now: NOW })).toBe(true);
    const onlyGetFlag = { getFlag: (scope, key) => (scope === MID && key === "lightOfAvarice" ? glow() : undefined) };
    expect(readLightOfAvarice(onlyGetFlag, { sourceTokenId: "demonTok", now: NOW })).toBe(true);
  });
  it("is false (never throws) when getFlag throws", () => {
    expect(readLightOfAvarice({ getFlag: () => { throw new Error("scope"); } }, { sourceTokenId: "demonTok", now: NOW })).toBe(false);
  });
  it("names its flag keys", () => {
    expect(LIGHT_OF_AVARICE_FLAG).toBe("lightOfAvarice");
    expect(STOLEN_ITEMS_FLAG).toBe("stolenItems");
  });
});

describe("readReachFeet", () => {
  const melee = (...traits) => ({ system: { traits: { value: traits } } });
  it("is the greatest reach-N trait of the melee items", () => {
    expect(readReachFeet({ itemTypes: { melee: [melee("magical", "reach-15", "unholy"), melee("agile", "reach-15"), melee("reach-10")] } })).toBe(15);
  });
  it("defaults to 5 with no reach trait, no melee item or no actor", () => {
    expect(readReachFeet({ itemTypes: { melee: [melee("agile")] } })).toBe(5);
    expect(readReachFeet({ itemTypes: { melee: [] } })).toBe(5);
    expect(readReachFeet({})).toBe(5);
    expect(readReachFeet(null)).toBe(5);
  });
  it("reads a Set of traits (the live item.traits shape) when system.traits.value is absent", () => {
    expect(readReachFeet({ itemTypes: { melee: [{ traits: new Set(["reach-20"]) }] } })).toBe(20);
  });
  it("reads the live Collection-like items of an actor with no itemTypes", () => {
    const items = new FakeCollection([{ type: "melee", system: { traits: { value: ["reach-15"] } } }, { type: "action", system: { traits: { value: ["reach-30"] } } }]);
    expect(readReachFeet({ items })).toBe(15);
  });
});

// ---- fixtures -------------------------------------------------------------------------------------------
/** Foundry's Collection: iterates VALUES, with `.contents`, `.get`, `.has`. */
class FakeCollection extends Map {
  constructor(docs = []) {
    super(docs.map((d, i) => [d.id ?? `k${i}`, d]));
  }
  get contents() { return Array.from(this.values()); }
  [Symbol.iterator]() { return this.values(); }
}

/** A live-shaped physical item: a document with `toObject`, `delete`, flags both ways. */
function makeItem(id, name, { type = "equipment", containerId = null, flag, carryType = "dropped" } = {}) {
  const flags = flag === undefined ? {} : { [MID]: { lightOfAvarice: flag } };
  const data = { _id: id, name, type, flags, system: { containerId, quantity: 1, equipped: { carryType, handsHeld: 0 } } };
  return { id, name, type, flags, system: data.system, getFlag: (s, k) => flags?.[s]?.[k], toObject: () => structuredClone(data) };
}

function makeLoot(actorId, name, items, { actorFlags = {} } = {}) {
  const coll = new FakeCollection(items);
  return {
    id: actorId, name, type: "loot", flags: actorFlags, items: coll,
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) coll.delete(i); return ids; }),
  };
}
const tokenAt = (id, gx, gy, actor, extra = {}) => ({ id, x: gx * 100, y: gy * 100, width: 1, height: 1, actor, flags: {}, ...extra });
const sceneOf = (tokens) => ({ grid: { size: 100, distance: 5 }, tokens: new FakeCollection(tokens) });

function makeDemon() {
  const store = {};
  const actor = {
    id: "demonActor", name: "Nalfeshnee", type: "npc",
    getFlag: vi.fn((s, k) => (s === MID ? store[k] : undefined)),
    setFlag: vi.fn(async (s, k, v) => { store[k] = structuredClone(v); }),
    unsetFlag: vi.fn(async (s, k) => { delete store[k]; }),
  };
  const token = { id: "demonTok", x: 0, y: 0, width: 1, height: 1, actor };
  return { actor, token, store, combatant: { id: "c1", token, actor, name: "Nalfeshnee" } };
}

describe("collectFlaggedItems", () => {
  const ctx = (tokens, demon = makeDemon()) => ({ demon, combat: { scene: sceneOf([demon.token, ...tokens]) } });
  const run = ({ combat, demon }, over = {}) => collectFlaggedItems(combat, demon.combatant, { reachSquares: 3, now: NOW, ...over });

  it("returns a flagged item on a loot token 2 squares away with reach 3, and not with reach 1", () => {
    const gold = makeItem("i1", "Gold Ring", { flag: glow() });
    const loot = makeLoot("L1", "Corpse", [gold, makeItem("i2", "Plain Dagger")]);
    const c = ctx([tokenAt("t1", 2, 0, loot)]);
    const found = run(c);
    expect(found.map((f) => [f.item.id, f.lootActor.id, f.tokenId])).toEqual([["i1", "L1", "t1"]]);
    expect(run(c, { reachSquares: 1 })).toEqual([]);
  });

  it("measures reach from the demon's square: 3 squares away is in a 15-foot reach, 4 is not, adjacent is 1", () => {
    const at = (gx) => ctx([tokenAt("t1", gx, 0, makeLoot("L1", "Corpse", [makeItem("i1", "Ring", { flag: glow() })]))]);
    expect(run(at(3))).toHaveLength(1);
    expect(run(at(4))).toEqual([]);
    expect(run(at(1), { reachSquares: 1 })).toHaveLength(1);
  });

  it("works on the compendium shape too: plain-object items array, flags only", () => {
    const plain = { id: "p1", name: "Ring", type: "equipment", flags: { [MID]: { lightOfAvarice: glow() } }, system: { containerId: null } };
    const loot = { id: "L2", name: "Chest", type: "loot", flags: {}, items: [plain] };
    const found = run(ctx([tokenAt("t2", 1, 0, loot)]));
    expect(found.map((f) => f.item.id)).toEqual(["p1"]);
  });

  it("skips expired and foreign flags and unflagged items", () => {
    const loot = makeLoot("L1", "Corpse", [makeItem("a", "Expired", { flag: glow({ expiresAtWorldTime: NOW }) }), makeItem("b", "Foreign", { flag: glow({ sourceTokenId: "x" }) }), makeItem("c", "Plain")]);
    expect(run(ctx([tokenAt("t1", 1, 0, loot)]))).toEqual([]);
  });

  it("skips an item on a creature token's actor (held or worn), a non-physical item and the demon's own token", () => {
    const creature = { id: "pc", name: "Hero", type: "character", flags: {}, items: new FakeCollection([makeItem("w", "Worn Ring", { flag: glow(), carryType: "worn" })]) };
    const loot = makeLoot("L1", "Corpse", [makeItem("s", "Spell", { type: "spell", flag: glow() })]);
    const self = makeLoot("L9", "Self", [makeItem("z", "Own", { flag: glow() })]);
    const demon = makeDemon();
    demon.token.actor = self;
    const found = run(ctx([tokenAt("t1", 1, 0, creature), tokenAt("t2", 1, 1, loot)], demon), {});
    expect(found).toEqual([]);
  });

  it("skips room-feature props and web props (actor flags and token flags)", () => {
    const prop = makeLoot("L1", "Altar", [makeItem("a", "Ring", { flag: glow() })], { actorFlags: { [MID]: { roomFeatureKind: "altar" } } });
    const web = makeLoot("L2", "Web", [makeItem("b", "Ring", { flag: glow() })], { actorFlags: { [MID]: { webFeature: true } } });
    const tokenFlagged = makeLoot("L3", "Prop", [makeItem("c", "Ring", { flag: glow() })]);
    const t3 = tokenAt("t3", 1, 2, tokenFlagged, { flags: { [MID]: { roomFeatureKind: "chest" } } });
    expect(run(ctx([tokenAt("t1", 1, 0, prop), tokenAt("t2", 1, 1, web), t3]))).toEqual([]);
  });

  it("returns a flagged container once, with its contents (nested too); an inner item is not listed twice", () => {
    const bag = makeItem("bag", "Backpack", { type: "backpack", flag: glow() });
    const inner = makeItem("in", "Rope", { containerId: "bag", flag: glow() });
    const deep = makeItem("deep", "Pouch", { type: "backpack", containerId: "bag" });
    const deeper = makeItem("deeper", "Coin", { containerId: "deep" });
    const loot = makeLoot("L1", "Corpse", [bag, inner, deep, deeper]);
    const found = run(ctx([tokenAt("t1", 1, 0, loot)]));
    expect(found).toHaveLength(1);
    expect(found[0].item.id).toBe("bag");
    expect(found[0].contents.map((c) => c.id).sort()).toEqual(["deep", "deeper", "in"]);
  });

  it("lists a flagged item inside an UNflagged container on its own", () => {
    const bag = makeItem("bag", "Backpack", { type: "backpack" });
    const inner = makeItem("in", "Rope", { containerId: "bag", flag: glow() });
    const found = run(ctx([tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [bag, inner]))]));
    expect(found.map((f) => f.item.id)).toEqual(["in"]);
    expect(found[0].contents).toEqual([]);
  });

  it("returns nothing without a scene or a token", () => {
    expect(collectFlaggedItems({}, { token: null }, { reachSquares: 3, now: NOW })).toEqual([]);
    expect(collectFlaggedItems(null, null, {})).toEqual([]);
  });
});

describe("claimItems", () => {
  const demonSetup = (itemsSpec) => {
    const demon = makeDemon();
    const items = itemsSpec.map((s) => makeItem(...s));
    const loot = makeLoot("L1", "Corpse of Gorn", items);
    const entry = (id, contents = []) => ({ lootActor: loot, tokenId: "t1", item: items.find((i) => i.id === id), contents: contents.map((c) => items.find((i) => i.id === c)) });
    return { demon, loot, items, entry };
  };

  it("stores the item data with its source and removes it from the loot actor", async () => {
    const { demon, loot, entry } = demonSetup([["i1", "Ring", { flag: glow() }], ["i2", "Dagger"]]);
    const r = await claimItems(demon.actor, [entry("i1")], { now: NOW });
    expect(r).toEqual({ claimed: ["Ring"], failed: [], extradimensional: [] });
    expect(demon.store.stolenItems).toHaveLength(1);
    expect(demon.store.stolenItems[0]).toMatchObject({ item: { _id: "i1", name: "Ring" }, from: { actorId: "L1", tokenId: "t1", name: "Corpse of Gorn" }, claimedAt: NOW });
    expect(loot.items.has("i1")).toBe(false);
    expect(loot.items.has("i2")).toBe(true);
  });

  it("stores the flag on the item data unchanged (the glow rides along)", async () => {
    const { demon, entry } = demonSetup([["i1", "Ring", { flag: glow() }]]);
    await claimItems(demon.actor, [entry("i1")], { now: NOW });
    expect(demon.store.stolenItems[0].item.flags[MID].lightOfAvarice).toEqual(glow());
  });

  it("claims a container with its contents and removes them all from the loot actor", async () => {
    const { demon, loot, entry } = demonSetup([["bag", "Pack", { type: "backpack", flag: glow() }], ["in", "Rope", { containerId: "bag" }], ["keep", "Keep"]]);
    const r = await claimItems(demon.actor, [entry("bag", ["in"])], { now: NOW });
    expect(r.claimed).toEqual(["Pack"]);
    expect(demon.store.stolenItems[0].contents.map((c) => c._id)).toEqual(["in"]);
    expect(Array.from(loot.items).map((i) => i.id)).toEqual(["keep"]);
  });

  it("a deletion that throws leaves the loot actor intact, adds nothing to the record and reports failed", async () => {
    const { demon, loot, entry } = demonSetup([["i1", "Ring", { flag: glow() }]]);
    loot.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await claimItems(demon.actor, [entry("i1")], { now: NOW });
    expect(r).toEqual({ claimed: [], failed: ["Ring"], extradimensional: [] });
    expect(loot.items.has("i1")).toBe(true);
    expect(demon.store.stolenItems ?? []).toEqual([]);
    spy.mockRestore();
  });

  it("a failed record write deletes nothing and reports failed", async () => {
    const { demon, loot, entry } = demonSetup([["i1", "Ring", { flag: glow() }]]);
    demon.actor.setFlag.mockRejectedValueOnce(new Error("flag"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await claimItems(demon.actor, [entry("i1")], { now: NOW });
    expect(r).toEqual({ claimed: [], failed: ["Ring"], extradimensional: [] });
    expect(loot.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("one failing item never stops the next", async () => {
    const { demon, loot, entry } = demonSetup([["a", "A", { flag: glow() }], ["b", "B", { flag: glow() }]]);
    loot.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await claimItems(demon.actor, [entry("a"), entry("b")], { now: NOW });
    expect(r).toEqual({ claimed: ["B"], failed: ["A"], extradimensional: [] });
    expect(demon.store.stolenItems.map((s) => s.item._id)).toEqual(["b"]);
    spy.mockRestore();
  });

  it("a second claim appends rather than replaces", async () => {
    const { demon, entry } = demonSetup([["a", "A", { flag: glow() }], ["b", "B", { flag: glow() }]]);
    await claimItems(demon.actor, [entry("a")], { now: NOW });
    await claimItems(demon.actor, [entry("b")], { now: NOW + 6 });
    expect(demon.store.stolenItems.map((s) => s.item._id)).toEqual(["a", "b"]);
    expect(demon.store.stolenItems[1].claimedAt).toBe(NOW + 6);
  });

  it("never throws on bad input", async () => {
    expect(await claimItems(null, [])).toEqual({ claimed: [], failed: [], extradimensional: [] });
    expect(await claimItems(makeDemon().actor, [null, {}])).toEqual({ claimed: [], failed: [], extradimensional: [] });
  });
});
