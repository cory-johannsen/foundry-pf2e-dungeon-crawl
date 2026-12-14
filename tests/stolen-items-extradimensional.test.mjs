// #2355: Claim Wealth -- "If the demon ... consumes an extradimensional space (such as a bag of holding), they vomit up
// all the items." Reading (owner-accepted): the demon swallows what it claims, so claiming an item with the
// `extradimensional` trait (or one nested in a claimed container) makes it vomit everything, the new item included.
// The pf2e pack items are real: the remaster's "bag of holding" is the Spacious Pouch (Type I), a plain backpack and a chest are
// the containers without the trait. The claims run through the real runClaimWealth, claimItems and releaseStolenItems.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { isExtradimensional, claimItems, collectFlaggedItems, releaseStolenItems, releaseSelected } from "../scripts/stolen-items.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MID = "pf2e-dungeon-crawl";
const NOW = 5000;
const data = checkPf2eDataDir();
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const HTML = "<p>The nalfeshnee steals all unattended items glowing with its Light of Avarice into an extradimensional space. The demon can @UUID[Compendium.pf2e.actionspf2e.Item.Interact] to regurgitate any number of these items into their hand or onto the ground. If the demon dies, is affected by a teleportation effect, or consumes an extradimensional space (such as a bag of holding), they vomit up all the items.</p>";

const pack = (file) => JSON.parse(readFileSync(`${data.packsDir}/equipment/${file}.json`, "utf8"));
const BAG = "spacious-pouch-type-i";
const skip = data.missing;

class FakeCollection extends Map {
  constructor(docs = []) { super(docs.map((d, i) => [d.id ?? `k${i}`, d])); }
  [Symbol.iterator]() { return this.values(); }
}
const glow = () => ({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60 });

/**
 * A loot-actor item. `shape` "live": traits a Set AND system.traits.value an Array (as a prepared pf2e item);
 * "set": only the Set; "array": only the Array (as the stored data / a plain object).
 */
function makeItem(id, name, { type = "equipment", flag = glow(), containerId = null, traits = [], shape = "live" } = {}) {
  const flags = flag === undefined ? {} : { [MID]: { lightOfAvarice: flag } };
  const system = { containerId, quantity: 1, equipped: { carryType: "dropped" } };
  if (shape !== "set") system.traits = { rarity: "common", value: [...traits] };
  const d = { _id: id, name, type, flags, system: structuredClone(system) };
  const item = { id, name, type, flags, system, getFlag: (s, k) => flags?.[s]?.[k], toObject: () => structuredClone(d) };
  if (shape !== "array") item.traits = new Set(traits);
  return item;
}
/** The same, from a real pack file (its own system data, traits as the pack writes them). */
function fromPack(id, file, opts = {}) {
  const src = pack(file);
  const item = makeItem(id, src.name, { type: src.type, traits: src.system.traits.value, ...opts });
  item.system = { ...structuredClone(src.system), containerId: opts.containerId ?? null };
  item.toObject = () => ({ _id: id, name: src.name, type: src.type, flags: item.flags, system: structuredClone(item.system) });
  if (opts.shape === "array") delete item.traits;
  if (opts.shape === "set") delete item.system.traits;
  return item;
}
function makeLoot(actorId, name, items) {
  const coll = new FakeCollection(items);
  return { id: actorId, name, type: "loot", flags: {}, items: coll, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) coll.delete(i); return ids; }) };
}
const tokenAt = (id, gx, gy, actor) => ({ id, x: gx * 100, y: gy * 100, width: 1, height: 1, actor, flags: {} });

let created;
let chat;
function setup({ lootTokens = [], record = [], withRelease = true } = {}) {
  const store = record.length ? { stolenItems: structuredClone(record) } : {};
  const created_ = created;
  const sceneDocs = created_.tokenDocs;
  const scene = {
    id: "sc1", grid: { size: 100, distance: 5 }, tokens: null,
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { sceneDocs.push(...docs); return docs.map((d, i) => ({ id: `new${i}`, ...d })); }),
  };
  const actor = {
    name: "Nalfeshnee", uuid: "Actor.demon", id: "demonActor", type: "npc", level: 11, system: {},
    items: new Map(), itemTypes: { effect: [], melee: [{ type: "melee", system: { traits: { value: ["reach-15"] } } }] },
    getFlag: (s, k) => (s === MID ? store[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { store[k] = structuredClone(v); }),
    unsetFlag: vi.fn(async (s, k) => { delete store[k]; }),
  };
  const token = { id: "demonTok", name: "Nalfeshnee", x: 700, y: 300, width: 1, height: 1, elevation: 0, parent: scene, actor };
  scene.tokens = new FakeCollection([token, ...lootTokens]);
  const item = { id: "i1", name: "Claim Wealth", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const combatant = { id: "c1", actor, token, name: "Nalfeshnee" };
  const combat = { round: 2, scene };
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: () => "claim-wealth",
    isAbilityRecharged: () => true,
    flaggedItemsInReach: (c, cb) => collectFlaggedItems(c, cb, { reachSquares: 3, now: NOW, distanceSquares: () => 1 }),
    claimItems: (a, entries) => claimItems(a, entries, { now: NOW }),
    ...(withRelease ? { releaseStolenItems: (a, t, o) => releaseStolenItems(a, t, o) } : {}),
    worldTime: () => NOW,
  };
  return { item, actor, token, combatant, combat, deps, store, scene };
}
const cand = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "claim-wealth|nalfeshnee", mode: "on", cost: 1 };
const run = (s) => executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
const stored = (id, name) => ({ item: { _id: id, name, type: "equipment", flags: {}, system: { containerId: null, quantity: 1 } }, contents: [], from: { actorId: "L0", tokenId: "t0", name: "Old Corpse" }, claimedAt: 1 });
const vomitedIds = () => created.actors.flatMap((a) => a.items.map((i) => i._id));
const chatText = () => chat.mock.calls.map(([m]) => m.content);
const whisperText = () => chat.mock.calls.filter(([m]) => m.whisper).map(([m]) => m.content).join(" ");
const publicText = () => chat.mock.calls.filter(([m]) => !m.whisper).map(([m]) => m.content).join(" ");

beforeEach(() => {
  created = { actors: [], tokenDocs: [] };
  globalThis.game = { ...(globalThis.game ?? {}), users: { activeGM: { isSelf: true } }, user: { isGM: true }, time: { worldTime: NOW }, folders: [] };
  globalThis.Folder = { create: vi.fn(async () => null) };
  chat = vi.fn(async () => {});
  globalThis.ChatMessage = { create: chat, getWhisperRecipients: () => [{ id: "gm1" }] };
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

describe("isExtradimensional (the trait read)", () => {
  it("reads a live item's traits Set", () => {
    expect(isExtradimensional(makeItem("a", "X", { traits: ["magical", "extradimensional"], shape: "set" }))).toBe(true);
    expect(isExtradimensional(makeItem("a", "X", { traits: ["magical"], shape: "set" }))).toBe(false);
  });
  it("reads the system.traits.value Array when there is no Set (a plain / stored item)", () => {
    expect(isExtradimensional(makeItem("a", "X", { traits: ["extradimensional"], shape: "array" }))).toBe(true);
    expect(isExtradimensional(makeItem("a", "X", { traits: ["magical"], shape: "array" }))).toBe(false);
    expect(isExtradimensional({ system: { traits: { value: ["extradimensional"] } } })).toBe(true);
  });
  it("a live item with both shapes reads true", () => {
    expect(isExtradimensional(makeItem("a", "X", { traits: ["extradimensional"], shape: "live" }))).toBe(true);
  });
  it("is false for no traits, null, a missing trait list, and never throws", () => {
    expect(isExtradimensional(makeItem("a", "X"))).toBe(false);
    expect(isExtradimensional(null)).toBe(false);
    expect(isExtradimensional({})).toBe(false);
    expect(isExtradimensional({ traits: { has() { throw new Error("boom"); } }, system: { traits: { value: ["extradimensional"] } } })).toBe(true);
    expect(isExtradimensional({ traits: { has() { throw new Error("boom"); } } })).toBe(false);
  });
  it.skipIf(skip)("real pack items: the bag of holding (Spacious Pouch) carries the trait, a backpack and a chest do not", () => {
    requirePf2eDataDir();
    expect(pack(BAG).system.traits.value).toContain("extradimensional");
    expect(pack("backpack").system.traits.value).not.toContain("extradimensional");
    expect(pack("chest").system.traits.value).not.toContain("extradimensional");
    for (const shape of ["live", "set", "array"]) {
      expect(isExtradimensional(fromPack("b", BAG, { shape }))).toBe(true);
      expect(isExtradimensional(fromPack("p", "backpack", { shape }))).toBe(false);
      expect(isExtradimensional(fromPack("c", "chest", { shape }))).toBe(false);
    }
  });
});

describe.skipIf(skip)("Claim Wealth claiming an extradimensional item (real runClaimWealth)", () => {
  it("vomits everything at the demon's square: old record and the bag, data unchanged, one token, record cleared, chat and GM whisper", async () => {
    const bag = fromPack("bag", BAG);
    const loot = makeLoot("L1", "Corpse of Gorn", [bag]);
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, loot)], record: [stored("old", "Old Ring")] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(created.actors).toHaveLength(1);
    expect(created.actors[0]).toMatchObject({ type: "loot", name: "Nalfeshnee's vomit" });
    expect(created.actors[0].items).toEqual([stored("old", "Old Ring").item, bag.toObject()]);
    expect(created.tokenDocs).toEqual([expect.objectContaining({ x: 700, y: 300, actorId: "vomitActor" })]);
    expect(s.store.stolenItems).toBeUndefined();
    expect(Array.from(loot.items)).toEqual([]);
    expect(publicText()).toContain("Nalfeshnee");
    expect(publicText()).toContain("consumes an extradimensional space and vomits up everything it stole");
    expect(publicText()).toContain(bag.name);
    expect(publicText()).toContain("Old Ring");
    expect(whisperText()).toContain(`triggered by ${bag.name}`);
    expect(whisperText()).toContain("extradimensional");
  });

  it("the report text says the demon vomited", async () => {
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [fromPack("bag", BAG)]))] });
    const res = await run(s);
    expect(res.text).toMatch(/claims 1 item: Spacious Pouch/);
    expect(res.text).toMatch(/vomits up everything/);
  });

  it.each(["live", "set", "array"])("a %s-shaped trait item triggers the vomit", async (shape) => {
    const bag = fromPack("bag", BAG, { shape });
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [bag]))] });
    await run(s);
    expect(vomitedIds()).toEqual(["bag"]);
    expect(s.store.stolenItems).toBeUndefined();
  });

  it("a plain item and a real backpack without the trait are stored and nothing is vomited", async () => {
    const pack_ = fromPack("pk", "backpack");
    const ring = makeItem("ring", "Gold Ring");
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [pack_, ring]))] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(created.actors).toHaveLength(0);
    expect(s.store.stolenItems.map((r) => r.item.name)).toEqual(["Backpack", "Gold Ring"]);
    expect(chat).not.toHaveBeenCalled();
    expect(res.text).not.toMatch(/vomit/);
  });

  it("a failed claim of the trait item stores nothing and vomits nothing (and nothing is spent)", async () => {
    const bag = fromPack("bag", BAG);
    const loot = makeLoot("L1", "Corpse", [bag]);
    loot.deleteEmbeddedDocuments.mockRejectedValue(new Error("nope"));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, loot)], record: [stored("old", "Old Ring")] });
    expect(await run(s)).toEqual({ performed: false });
    expect(created.actors).toHaveLength(0);
    expect(s.store.stolenItems.map((r) => r.item._id)).toEqual(["old"]);
  });

  it("a failed trait claim beside a plain item that was claimed vomits nothing", async () => {
    const bagLoot = makeLoot("L1", "Chest", [fromPack("bag", BAG)]);
    bagLoot.deleteEmbeddedDocuments.mockRejectedValue(new Error("nope"));
    const ringLoot = makeLoot("L2", "Corpse", [makeItem("ring", "Gold Ring")]);
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, bagLoot), tokenAt("t2", 1, 1, ringLoot)] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(created.actors).toHaveLength(0);
    expect(s.store.stolenItems.map((r) => r.item.name)).toEqual(["Gold Ring"]);
  });

  it("a trait item nested in a claimed (trait-less) container triggers the vomit", async () => {
    const chest = fromPack("chest", "chest");
    const inner = fromPack("bag", BAG, { containerId: "chest", flag: undefined });
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [chest, inner]))] });
    await run(s);
    expect(vomitedIds().sort()).toEqual(["bag", "chest"]);
    expect(s.store.stolenItems).toBeUndefined();
    expect(whisperText()).toContain(`triggered by ${inner.name}`);
  });

  it("two trait items in one claim release once, naming the first", async () => {
    const a = fromPack("bagA", BAG);
    const b = fromPack("bagB", "spacious-pouch-type-ii");
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [a])), tokenAt("t2", 1, 1, makeLoot("L2", "Corpse 2", [b]))] });
    const spy = vi.spyOn(s.deps, "releaseStolenItems");
    await run(s);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][2]).toEqual({ reason: "extradimensional", triggeredBy: a.name });
    expect(globalThis.Actor.createDocuments).toHaveBeenCalledTimes(1);
    expect(vomitedIds().sort()).toEqual(["bagA", "bagB"]);
    expect(whisperText()).toContain(`triggered by ${a.name}`);
    expect(whisperText()).not.toContain(`triggered by ${b.name}`);
  });

  it("a failed release leaves the record, notes it for the GM, and never throws", async () => {
    globalThis.Actor.createDocuments = vi.fn(async () => { throw new Error("no actor"); });
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [fromPack("bag", BAG)]))] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.store.stolenItems.map((r) => r.item._id)).toEqual(["bag"]);
    expect(res.gmNote).toMatch(/could not vomit/);
    expect(res.gmNote).toMatch(/Regurgitate all/);
    expect(res.text).not.toMatch(/vomits up everything/);
  });

  it("without the release dependency the claim still stores the item and says so in a GM note", async () => {
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [fromPack("bag", BAG)]))], withRelease: false });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.store.stolenItems).toHaveLength(1);
    expect(res.gmNote).toMatch(/could not vomit/);
  });

  it("claimItems reports the names of the trait items, nested ones by the container's trait item", async () => {
    const bag = fromPack("bag", BAG);
    const loot = makeLoot("L1", "Corpse", [bag]);
    const s = setup({});
    const r = await claimItems(s.actor, [{ lootActor: loot, tokenId: "t1", item: bag, contents: [] }], { now: NOW });
    expect(r).toEqual({ claimed: ["Spacious Pouch (Type I)"], failed: [], extradimensional: ["Spacious Pouch (Type I)"] });
  });
});

describe("release reasons", () => {
  it("extradimensional, death and teleport each read their own text", async () => {
    for (const [reason, text] of [["extradimensional", "consumes an extradimensional space"], ["death", "dies"], ["teleport", "is teleported"]]) {
      chat.mockClear();
      const s = setup({ record: [stored("a", "Ring")] });
      await releaseStolenItems(s.actor, s.token, { reason });
      expect(publicText()).toContain(`<strong>Nalfeshnee</strong> ${text} and vomits up everything it stole: Ring.`);
    }
  });
  it("triggeredBy is named in the whisper only when given; death's whisper is unchanged", async () => {
    const s = setup({ record: [stored("a", "Ring")] });
    await releaseStolenItems(s.actor, s.token, { reason: "death" });
    expect(whisperText()).toBe("<p>Nalfeshnee's Claim Wealth (death): Ring (from Old Corpse).</p>");
  });
});

describe("interplay with a regurgitate in flight (#2354)", () => {
  it.skipIf(skip)("a claim-triggered vomit waits for the regurgitate; nothing is released twice and nothing is lost", async () => {
    let open;
    const gate = new Promise((res) => { open = res; });
    const sword = { ...stored("sw", "Longsword"), item: { _id: "sw", name: "Longsword", type: "weapon", flags: {}, system: { containerId: null, usage: { value: "held-in-one-hand" } } } };
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, makeLoot("L1", "Corpse", [fromPack("bag", BAG)]))], record: [sword, stored("old", "Old Ring")] });
    const first = releaseSelected(s.actor, s.token, [{ itemId: "sw", to: "hand" }], { createOnActor: async (_a, docs) => { await gate; return docs; } });
    await Promise.resolve();
    const claim = run(s);
    await new Promise((r) => setTimeout(r, 0));
    expect(created.actors).toHaveLength(0);
    open();
    const [reg, res] = await Promise.all([first, claim]);
    expect(reg.hand).toEqual(["Longsword"]);
    expect(res.performed).toBe(true);
    expect(vomitedIds().sort()).toEqual(["bag", "old"]);
    expect(s.store.stolenItems).toBeUndefined();
  });
});

describe("source wiring", () => {
  it("the combat deps hand runClaimWealth releaseStolenItems", () => {
    const src = readFileSync(new URL("../scripts/combat-leaves-4.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/releaseStolenItems: \(actor, token, opts\) => releaseStolenItems\(actor, token, opts\)/);
    expect(src).toMatch(/import \{[^}]*\breleaseStolenItems\b[^}]*\} from "\.\/stolen-items\.mjs"/);
  });
});

describe("entry limitations and README", () => {
  it("say plainly that any other way of consuming an extradimensional space is not modelled", () => {
    const entry = table.find((e) => e.key === "claim-wealth|nalfeshnee");
    expect(entry.limitations.join(" | ")).toMatch(/any other way of consuming an extradimensional space is not modelled/);
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toMatch(/any other way of consuming an\s+extradimensional space[^.]*NOT modelled/);
  });
});
