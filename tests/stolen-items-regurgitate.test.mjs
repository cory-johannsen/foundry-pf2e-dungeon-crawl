// #2354: Claim Wealth -- the demon "can Interact to regurgitate any number of these items into their hand or onto the
// ground". releaseSelected releases only the chosen entries of the `stolenItems` record. The code is flag/record driven
// (it never reads the Claim Wealth item), so the real pf2e pack is used for the item shapes (weapon / shield / backpack
// usage) and for pinning the ability text.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { releaseSelected, releaseStolenItems, canHold, handsNeeded } from "../scripts/stolen-items.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MID = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();

/** A stored record entry in the shape claimItems writes: item.toObject() SOURCE data (equipped has no handsHeld unless held). */
const stored = (id, name, over = {}, contents = []) => ({
  item: { _id: id, name, type: "equipment", flags: {}, system: { containerId: null, quantity: 1, equipped: { carryType: "carried", invested: null }, ...(over.system ?? {}) }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "system")) },
  contents,
  from: { actorId: "L1", tokenId: "t1", name: "Corpse of Gorn" },
  claimedAt: 1000,
});
const sword = (id = "sword") => stored(id, "Longsword", { type: "weapon", system: { usage: { value: "held-in-one-hand", canBeAmmo: false }, equipped: { carryType: "carried", invested: null } } });
const greatsword = (id = "gs") => stored(id, "Greatsword", { type: "weapon", system: { usage: { value: "held-in-two-hands" }, equipped: { carryType: "carried", invested: null } } });
const shield = (id = "shield") => stored(id, "Steel Shield", { type: "shield", system: { equipped: { carryType: "carried", invested: null } } });
const armor = (id = "armor") => stored(id, "Leather Armor", { type: "armor", system: { equipped: { carryType: "worn", invested: null } } });
const bag = () =>
  stored("bag", "Pack", { type: "backpack", system: { usage: { value: "wornbackpack" } } }, [
    { _id: "rope", name: "Rope", type: "equipment", flags: {}, system: { containerId: "bag", quantity: 1, equipped: { carryType: "carried", invested: null } } },
    { _id: "coin", name: "Coin", type: "treasure", flags: {}, system: { containerId: "bag", quantity: 4 } },
  ]);

let created;
let store;
function makeDemon(records, held = []) {
  store = { stolenItems: records };
  const scene = { id: "sc1", createEmbeddedDocuments: vi.fn(async (_t, docs) => { created.tokenDocs.push(...docs); return docs.map((d, i) => ({ id: `new${i}`, ...d })); }) };
  const items = held.map((h, i) => ({ id: `h${i}`, type: "weapon", system: { equipped: { carryType: "held", handsHeld: h } } }));
  const actor = {
    id: "demonActor", name: "Nalfeshnee", type: "npc", items,
    getFlag: (s, k) => (s === MID ? store[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (s, k) => { delete store[k]; }),
    createEmbeddedDocuments: vi.fn(async (type, docs, opts) => { created.onActor.push({ type, docs, opts }); return docs; }),
  };
  const token = { id: "demonTok", name: "Nalfeshnee", x: 700, y: 300, width: 2, height: 2, elevation: 0, parent: scene, actor };
  return { actor, token, scene };
}

beforeEach(() => {
  created = { actors: [], tokenDocs: [], onActor: [] };
  globalThis.game = { ...(globalThis.game ?? {}), user: { isGM: true }, time: { worldTime: 2000 }, folders: [] };
  globalThis.Folder = { create: vi.fn(async () => null) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([d]) => {
      const actor = { id: "vomitActor", ...d, getTokenDocument: vi.fn(async (over) => ({ toObject: () => ({ name: d.name, actorId: "vomitActor", ...over }) })), delete: vi.fn(async () => {}) };
      created.actors.push(actor);
      return [actor];
    }),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("canHold / handsNeeded", () => {
  it("weapons, shields and held equipment can be held; armor, worn gear and treasure cannot", () => {
    expect(canHold(sword().item)).toBe(true);
    expect(canHold(greatsword().item)).toBe(true);
    expect(canHold(shield().item)).toBe(true);
    expect(canHold(stored("w", "Wand", { system: { usage: { value: "held-in-one-hand" } } }).item)).toBe(true);
    expect(canHold(armor().item)).toBe(false);
    expect(canHold(bag().item)).toBe(false);
    expect(canHold(stored("g", "Gem", { type: "treasure" }).item)).toBe(false);
    expect(canHold(stored("e", "Cloak", { system: { usage: { value: "worn-cloak" } } }).item)).toBe(false);
  });
  it("a weapon with no usage is held; equipment with no usage is not", () => {
    expect(canHold({ type: "weapon", system: {} })).toBe(true);
    expect(canHold({ type: "equipment", system: {} })).toBe(false);
    expect(canHold(null)).toBe(false);
  });
  it("a two-hands usage needs 2, everything else holdable needs 1", () => {
    expect(handsNeeded(greatsword().item)).toBe(2);
    expect(handsNeeded(sword().item)).toBe(1);
    expect(handsNeeded(shield().item)).toBe(1);
    expect(handsNeeded(stored("r", "Rope", { system: { usage: { value: "held-in-two-hands" } } }).item)).toBe(2);
  });
  it.skipIf(data.missing)("agrees with the real pf2e 8.7.2 pack items", () => {
    requirePf2eDataDir();
    const read = (n) => JSON.parse(readFileSync(`${data.packsDir}/equipment/${n}.json`, "utf8"));
    expect([canHold(read("longsword")), handsNeeded(read("longsword"))]).toEqual([true, 1]);
    expect([canHold(read("greatsword")), handsNeeded(read("greatsword"))]).toEqual([true, 2]);
    expect(canHold(read("steel-shield"))).toBe(true);
    expect(canHold(read("leather-armor"))).toBe(false);
    expect(canHold(read("backpack"))).toBe(false);
  });
  it.skipIf(data.missing)("the ability text still says Interact / any number / hand or ground", () => {
    requirePf2eDataDir();
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary-2/nalfeshnee.json`, "utf8")).items.find((i) => i.name === "Claim Wealth");
    expect(real.system.description.value).toMatch(/Interact\]? to regurgitate any number of these items into their hand or onto the ground/);
  });
});

describe("releaseSelected: partial record rewrite", () => {
  it("releasing two of three leaves exactly the third in the flag", async () => {
    const d = makeDemon([sword("a"), shield("b"), armor("c")], []);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }, { itemId: "c", to: "ground" }]);
    expect(r.ground).toEqual(["Longsword", "Leather Armor"]);
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["b"]);
    expect(d.actor.setFlag).toHaveBeenCalledWith(MID, "stolenItems", [expect.objectContaining({ item: expect.objectContaining({ _id: "b" }) })]);
    expect(d.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("releasing the last unsets the flag", async () => {
    const d = makeDemon([sword("a")]);
    await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    expect(store.stolenItems).toBeUndefined();
    expect(d.actor.unsetFlag).toHaveBeenCalledWith(MID, "stolenItems");
  });
  it("an Array record is required; a non-array record reads as empty and releases nothing", async () => {
    const d = makeDemon({ not: "an array" });
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    expect(r).toMatchObject({ ground: [], hand: [], skipped: ["a"], tokenId: null });
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
  });
  it("an unknown id is skipped and named; the record is untouched", async () => {
    const d = makeDemon([sword("a")]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "gone", to: "ground" }]);
    expect(r.skipped).toEqual(["gone"]);
    expect(store.stolenItems).toHaveLength(1);
    expect(d.actor.setFlag).not.toHaveBeenCalled();
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
  });
  it("a duplicated selection releases the entry once", async () => {
    const d = makeDemon([sword("a")]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }, { itemId: "a", to: "hand" }]);
    expect(r.ground).toEqual(["Longsword"]);
    expect(r.hand).toEqual([]);
    expect(created.onActor).toEqual([]);
  });
});

describe("releaseSelected: onto the ground", () => {
  it("one loot actor holds the stored data unchanged (ids, containerIds) and a token sits on the demon's square", async () => {
    const d = makeDemon([sword("a"), bag(), shield("b")]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }, { itemId: "bag", to: "ground" }]);
    expect(r.tokenId).toBe("new0");
    expect(created.actors).toHaveLength(1);
    expect(created.actors[0]).toMatchObject({ type: "loot", name: "Nalfeshnee's vomit", ownership: { default: 3 }, prototypeToken: { actorLink: true } });
    expect(created.actors[0].items).toEqual([sword("a").item, bag().item, ...bag().contents]);
    expect(created.actors[0].items.filter((i) => i.system.containerId === "bag").map((i) => i._id)).toEqual(["rope", "coin"]);
    expect(created.tokenDocs).toEqual([expect.objectContaining({ x: 700, y: 300, actorId: "vomitActor" })]);
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["b"]);
  });
  it("a failed loot-actor creation leaves the record intact and returns the error", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    globalThis.Actor.createDocuments = vi.fn(async () => { throw new Error("no actor"); });
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }, { itemId: "b", to: "hand" }]);
    expect(r.error).toMatch(/no actor/);
    expect(r.ground).toEqual([]);
    expect(store.stolenItems).toHaveLength(2);
    expect(d.actor.setFlag).not.toHaveBeenCalled();
    expect(created.onActor).toEqual([]);
  });
  it("a failed token creation removes the loot actor and leaves the record intact", async () => {
    const d = makeDemon([sword("a")]);
    d.scene.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no token"); });
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    expect(r.error).toMatch(/no token/);
    expect(created.actors[0].delete).toHaveBeenCalled();
    expect(store.stolenItems).toHaveLength(1);
  });
  it("makes no loot actor when nothing goes to the ground", async () => {
    const d = makeDemon([sword("a")], []);
    await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }]);
    expect(globalThis.Actor.createDocuments).not.toHaveBeenCalled();
    expect(d.scene.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("releaseSelected: into hand", () => {
  it("a holdable item with a free hand is created on the actor with keepId and held with the right handsHeld", async () => {
    const d = makeDemon([sword("a"), greatsword("gs"), shield("b")], []);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "gs", to: "hand" }]);
    expect(r.hand).toEqual(["Greatsword"]);
    expect(created.onActor).toHaveLength(1);
    expect(created.onActor[0].type).toBe("Item");
    expect(created.onActor[0].opts).toEqual({ keepId: true });
    const [doc] = created.onActor[0].docs;
    expect(doc._id).toBe("gs");
    expect(doc.system.equipped).toMatchObject({ carryType: "held", handsHeld: 2 });
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["a", "b"]);
  });
  it("a one-hander gets handsHeld 1", async () => {
    const d = makeDemon([sword("a")], []);
    await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }]);
    expect(created.onActor[0].docs[0].system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
  });
  it("two one-handers with one hand free: the first is held, the second falls to the ground and is named", async () => {
    const d = makeDemon([sword("a"), shield("b")], [1]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }, { itemId: "b", to: "hand" }]);
    expect(r.hand).toEqual(["Longsword"]);
    expect(r.fellToGround).toEqual(["Steel Shield"]);
    expect(r.ground).toEqual(["Steel Shield"]);
    expect(created.actors[0].items.map((i) => i._id)).toEqual(["b"]);
    expect(store.stolenItems).toBeUndefined();
  });
  it("a two-hander with one hand free falls to the ground and is named", async () => {
    const d = makeDemon([greatsword("gs")], [1]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "gs", to: "hand" }]);
    expect(r.hand).toEqual([]);
    expect(r.fellToGround).toEqual(["Greatsword"]);
    expect(created.onActor).toEqual([]);
    expect(created.actors[0].items[0]._id).toBe("gs");
  });
  it("both hands full: everything holdable falls to the ground", async () => {
    const d = makeDemon([sword("a")], [1, 1]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }]);
    expect(r.fellToGround).toEqual(["Longsword"]);
  });
  it("a non-holdable item is added carried, not held, and not counted as a fall", async () => {
    const d = makeDemon([armor("c")], [1, 1]);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "c", to: "hand" }]);
    expect(r.hand).toEqual(["Leather Armor"]);
    expect(r.fellToGround).toEqual([]);
    const [doc] = created.onActor[0].docs;
    expect(doc.system.equipped.carryType).toBe("carried");
    expect(doc.system.equipped.handsHeld ?? 0).toBe(0);
  });
  it("a container keeps its contents and their containerIds, with keepId", async () => {
    const d = makeDemon([bag()], []);
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "bag", to: "hand" }]);
    expect(r.hand).toEqual(["Pack"]);
    const docs = created.onActor[0].docs;
    expect(docs.map((x) => x._id)).toEqual(["bag", "rope", "coin"]);
    expect(docs.filter((x) => x.system.containerId === "bag")).toHaveLength(2);
    expect(created.onActor[0].opts).toEqual({ keepId: true });
  });
  it("a top-level item whose container is left behind loses the dangling containerId when it goes to hand", async () => {
    const e = sword("a");
    e.item.system.containerId = "left-behind";
    const d = makeDemon([e], []);
    await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }]);
    expect(created.onActor[0].docs[0].system.containerId).toBeNull();
  });
  it("the stored record entry is not mutated by the equip", async () => {
    const entry = sword("a");
    const d = makeDemon([entry], []);
    await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }]);
    expect(entry.item.system.equipped).toEqual({ carryType: "carried", invested: null });
    expect(created.onActor[0].docs[0]).not.toBe(entry.item);
  });
  it("a failed hand creation leaves that entry in the record, and the ground entries still go", async () => {
    const d = makeDemon([sword("a"), shield("b")], []);
    d.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no item"); });
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }, { itemId: "b", to: "ground" }]);
    expect(r.hand).toEqual([]);
    expect(r.failed).toEqual(["Longsword"]);
    expect(r.ground).toEqual(["Steel Shield"]);
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["a"]);
  });
});

describe("releaseSelected: a failed record rewrite", () => {
  it("the items are out; the error is returned and the lists still name them", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    d.actor.setFlag = vi.fn(async () => { throw new Error("flag write"); });
    const r = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    expect(r.ground).toEqual(["Longsword"]);
    expect(r.error).toMatch(/could not be rewritten.*flag write/);
  });
});

describe("releaseSelected: guards, and death / teleport unchanged", () => {
  it("never throws on a missing actor, token or an empty selection", async () => {
    await expect(releaseSelected(null, null, [])).resolves.toMatchObject({ ground: [], hand: [] });
    const d = makeDemon([sword("a")]);
    await expect(releaseSelected(d.actor, d.token, [])).resolves.toMatchObject({ ground: [], hand: [], skipped: [] });
    expect(store.stolenItems).toHaveLength(1);
  });
  it("a concurrent second release of the same demon is refused", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    const first = releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    const second = await releaseSelected(d.actor, d.token, [{ itemId: "b", to: "ground" }]);
    expect(second.error).toBeTruthy();
    await first;
    expect(store.stolenItems.map((e) => e.item._id)).toEqual(["b"]);
  });
  it("death still releases everything exactly as before: one loot actor, all data unchanged, flag unset", async () => {
    const d = makeDemon([sword("a"), bag(), shield("b")]);
    const r = await releaseStolenItems(d.actor, d.token, { reason: "death" });
    expect(r).toMatchObject({ dropped: 5, tokenId: "new0" });
    expect(created.actors[0]).toMatchObject({ type: "loot", name: "Nalfeshnee's vomit", ownership: { default: 3 } });
    expect(created.actors[0].items.map((i) => i._id)).toEqual(["a", "bag", "rope", "coin", "b"]);
    expect(store.stolenItems).toBeUndefined();
  });
  it("a teleport still places the vomit token at the destination", async () => {
    const d = makeDemon([sword("a")]);
    await releaseStolenItems(d.actor, d.token, { reason: "teleport", at: { x: 1200, y: 400 } });
    expect(created.tokenDocs).toEqual([expect.objectContaining({ x: 1200, y: 400 })]);
  });
  it("a failed creation in the death path still leaves the record intact", async () => {
    const d = makeDemon([sword("a")]);
    globalThis.Actor.createDocuments = vi.fn(async () => { throw new Error("boom"); });
    const r = await releaseStolenItems(d.actor, d.token, { reason: "death" });
    expect(r.error).toMatch(/boom/);
    expect(store.stolenItems).toHaveLength(1);
  });
});

// Interleaving (dispatcher review of #2354): RAW "If the demon dies, is affected by a teleportation effect, or consumes
// an extradimensional space, they vomit up all the items" holds even mid-regurgitate. Semantics under test: a death or
// teleport that lands while a regurgitate is awaiting a creation waits for it to settle, then vomits whatever is left in
// the record at that moment. Entries the regurgitate released are out of the record by then (never released twice);
// entries it failed to release are still in it (so they are vomited, not lost).
describe("death / teleport while a regurgitate is awaiting a creation", () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const vomitedIds = () => created.actors.flatMap((a) => a.items.map((i) => i._id));

  it("a hand creation in flight: death still vomits every other item, the chosen one is not released twice, the record ends empty", async () => {
    const d = makeDemon([sword("a"), shield("b"), armor("c")]);
    const gate = deferred();
    const first = releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }], { createOnActor: async (_a, docs) => { await gate.promise; return docs; } });
    await Promise.resolve();
    const death = releaseStolenItems(d.actor, d.token, { reason: "death" });
    gate.resolve();
    const [res, dead] = await Promise.all([first, death]);
    expect(res.hand).toEqual(["Longsword"]);
    expect(dead.dropped).toBe(2);
    expect(vomitedIds().sort()).toEqual(["b", "c"]);
    expect(store.stolenItems).toBeUndefined();
  });
  it("a ground creation in flight: the chosen item is in the first vomit pile, death vomits only the rest", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    const gate = deferred();
    const realCreate = globalThis.Actor.createDocuments;
    globalThis.Actor.createDocuments = vi.fn(async (docs) => { if (created.actors.length === 0) await gate.promise; return realCreate(docs); });
    const first = releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    await Promise.resolve();
    const death = releaseStolenItems(d.actor, d.token, { reason: "death" });
    gate.resolve();
    await Promise.all([first, death]);
    expect(created.actors.map((a) => a.items.map((i) => i._id))).toEqual([["a"], ["b"]]);
    expect(store.stolenItems).toBeUndefined();
  });
  it("a teleport in flight vomits the rest at the destination", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    const gate = deferred();
    const first = releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }], { createOnActor: async (_a, docs) => { await gate.promise; return docs; } });
    await Promise.resolve();
    const tp = releaseStolenItems(d.actor, d.token, { reason: "teleport", at: { x: 1200, y: 400 } });
    gate.resolve();
    await Promise.all([first, tp]);
    expect(created.tokenDocs).toEqual([expect.objectContaining({ x: 1200, y: 400 })]);
    expect(vomitedIds()).toEqual(["b"]);
  });
  it("a regurgitate whose creation fails leaves its entry in the record, and the waiting death vomits it too (nothing lost)", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    const gate = deferred();
    const first = releaseSelected(d.actor, d.token, [{ itemId: "a", to: "hand" }], { createOnActor: async () => { await gate.promise; throw new Error("nope"); } });
    await Promise.resolve();
    const death = releaseStolenItems(d.actor, d.token, { reason: "death" });
    gate.resolve();
    const [res] = await Promise.all([first, death]);
    expect(res.failed).toEqual(["Longsword"]);
    expect(vomitedIds().sort()).toEqual(["a", "b"]);
    expect(store.stolenItems).toBeUndefined();
  });
  it("a regurgitate started after a death is in progress is still refused, and two deaths still drop once", async () => {
    const d = makeDemon([sword("a"), shield("b")]);
    const death = releaseStolenItems(d.actor, d.token, { reason: "death" });
    const late = await releaseSelected(d.actor, d.token, [{ itemId: "a", to: "ground" }]);
    const again = await releaseStolenItems(d.actor, d.token, { reason: "teleport" });
    await death;
    expect(late.error).toBeTruthy();
    expect(again.dropped).toBe(0);
    expect(created.actors).toHaveLength(1);
  });
});
