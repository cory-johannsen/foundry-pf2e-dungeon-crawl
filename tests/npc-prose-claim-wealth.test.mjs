// #1979: Claim Wealth (Nalfeshnee) -- the prose entry, its offer gate and its execution.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, matchProseEntry, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { collectFlaggedItems, claimItems, readReachFeet } from "../scripts/stolen-items.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const MID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const shipped = table.find((e) => e.key === "claim-wealth|nalfeshnee");
const data = checkPf2eDataDir();
const NOW = 5000;

// The pf2e 8.7.2 Nalfeshnee item text, verbatim (the pack test below checks it against the real file).
const HTML = "<p>The nalfeshnee steals all unattended items glowing with its Light of Avarice into an extradimensional space. The demon can @UUID[Compendium.pf2e.actionspf2e.Item.Interact] to regurgitate any number of these items into their hand or onto the ground. If the demon dies, is affected by a teleportation effect, or consumes an extradimensional space (such as a bag of holding), they vomit up all the items.</p>";
const sliceShapeItem = () => ({ type: "action", name: "Claim Wealth", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["divine", "extradimensional", "teleportation"] }, frequency: null, selfEffect: null, description: { value: HTML } } });

describe("Claim Wealth entry", () => {
  it("is shipped, valid and pinned to the real Nalfeshnee text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(shipped).toMatchObject({ name: "Claim Wealth", cost: 1, requirements: [], source: "pathfinder-bestiary-2" });
    expect(shipped.fixture).toEqual({ name: "Claim Wealth", cost: 1, descriptionHash: "0ecc70724abe1b" });
    expect(shipped.steps).toEqual([{ op: "claimWealth" }]);
    expect(shipped.toggleVia).toBeUndefined();
  });

  it("states what it does not model and names the left-out tickets", () => {
    const text = shipped.limitations.join(" | ");
    expect(text).toMatch(/#2353/);
    expect(text).toMatch(/#2354/);
    expect(text).toMatch(/#2355/);
    expect(text).toMatch(/flag/i);
  });

  it("the table as a whole still validates", () => {
    expect(validateProseTable(table).problems).toEqual([]);
  });

  it("matches the item text and not a drifted copy", () => {
    expect(matchProseEntry(table, sliceShapeItem()).entry?.key).toBe("claim-wealth|nalfeshnee");
    const drifted = sliceShapeItem();
    drifted.system.description.value = drifted.system.description.value.replace("all unattended", "one unattended");
    const r = matchProseEntry(table, drifted);
    expect(r.entry).toBeNull();
    expect(r.stale?.name).toBe("Claim Wealth");
  });

  it.skipIf(data.missing)("matches the real pack item (hash, cost, traits)", () => {
    requirePf2eDataDir();
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary-2/nalfeshnee.json`, "utf8")).items.find((i) => i.name === "Claim Wealth");
    expect(matchProseEntry(table, real).entry?.key).toBe("claim-wealth|nalfeshnee");
    expect(descriptionHash(real.system.description.value)).toBe(shipped.fixture.descriptionHash);
    expect(real.system.actions.value).toBe(shipped.cost);
    expect(real.system.traits.value).toEqual(["divine", "extradimensional", "teleportation"]);
    expect(real.system.description.value).toBe(HTML);
    expect(shipped.reviewer).toContain("nalfeshnee");
  });
});

// ---- fixtures: the live shape of a scene, loot actors and items ----------------------------------------------
/** Foundry's Collection: iterates VALUES. */
class FakeCollection extends Map {
  constructor(docs = []) { super(docs.map((d, i) => [d.id ?? `k${i}`, d])); }
  get contents() { return Array.from(this.values()); }
  [Symbol.iterator]() { return this.values(); }
}
const glow = (over = {}) => ({ sourceTokenId: "demonTok", expiresAtWorldTime: NOW + 60, ...over });
function makeItem(id, name, { type = "equipment", flag, containerId = null } = {}) {
  const flags = flag === undefined ? {} : { [MID]: { lightOfAvarice: flag } };
  const d = { _id: id, name, type, flags, system: { containerId, quantity: 1, equipped: { carryType: "dropped" } } };
  return { id, name, type, flags, system: d.system, getFlag: (s, k) => flags?.[s]?.[k], toObject: () => structuredClone(d) };
}
function makeLoot(actorId, name, items, type = "loot") {
  const coll = new FakeCollection(items);
  return { id: actorId, name, type, flags: {}, items: coll, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) coll.delete(i); return ids; }) };
}
const tokenAt = (id, gx, gy, actor) => ({ id, x: gx * 100, y: gy * 100, width: 1, height: 1, actor, flags: {} });

function setup({ lootTokens = [], actions = 1 } = {}) {
  const store = {};
  const meleeTraits = ["magical", "reach-15", "unarmed", "unholy"];
  const actor = {
    name: "Nalfeshnee", uuid: "Actor.demon", id: "demonActor", type: "npc", level: 11, system: {},
    items: new Map(), itemTypes: { effect: [], melee: [{ type: "melee", system: { traits: { value: meleeTraits } } }] },
    getFlag: (s, k) => (s === MID ? store[k] : undefined),
    setFlag: vi.fn(async (s, k, v) => { store[k] = structuredClone(v); }),
  };
  const token = { id: "demonTok", x: 0, y: 0, width: 1, height: 1, actor };
  const item = { id: "i1", name: "Claim Wealth", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const combatant = { id: "c1", actor, token, name: "Nalfeshnee" };
  const combat = { round: 2, scene: { id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FakeCollection([token, ...lootTokens]) } };
  const deps = {
    table,
    actorActionItems: () => [item],
    actionItemSlug: () => "claim-wealth",
    isAbilityRecharged: () => true,
    flaggedItemsInReach: vi.fn((c, cb) => collectFlaggedItems(c, cb, { reachSquares: readReachFeet(cb.actor) / 5, now: NOW })),
    claimItems: (a, entries) => claimItems(a, entries, { now: NOW }),
    worldTime: () => NOW,
  };
  return { item, actor, combatant, combat, deps, actions, store, token };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const cand = { type: "npcSelf", family: "prose", itemId: "i1", entryKey: "claim-wealth|nalfeshnee", mode: "on", cost: 1 };
const run = (s) => executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
const lootWith = (...items) => makeLoot("L1", "Corpse of Gorn", items);

describe("Claim Wealth offer gate", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("is offered once, with the live count and names, when a flagged item is in reach", () => {
    const loot = lootWith(makeItem("a", "Gold Ring", { flag: glow() }), makeItem("b", "Plain Dagger"));
    const out = vocab(setup({ lootTokens: [tokenAt("t1", 2, 0, loot)] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "prose", entryKey: "claim-wealth|nalfeshnee", mode: "on", cost: 1 });
    expect(out[0].summary).toMatch(/1 item/);
    expect(out[0].summary).toContain("Gold Ring");
  });

  it("counts several items, across loot tokens", () => {
    const a = lootWith(makeItem("a", "Ring", { flag: glow() }));
    const b = makeLoot("L2", "Chest", [makeItem("b", "Cup", { flag: glow() }), makeItem("c", "Bowl", { flag: glow() })]);
    const out = vocab(setup({ lootTokens: [tokenAt("t1", 1, 0, a), tokenAt("t2", 0, 2, b)] }));
    expect(out).toHaveLength(1);
    expect(out[0].summary).toMatch(/3 items/);
  });

  it("is not offered with no flagged item, an expired flag, another demon's flag, or no loot at all", () => {
    expect(vocab(setup())).toEqual([]);
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("a", "Ring")))] }))).toEqual([]);
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("a", "Ring", { flag: glow({ expiresAtWorldTime: NOW - 1 }) })))] }))).toEqual([]);
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("a", "Ring", { flag: glow({ sourceTokenId: "other" }) })))] }))).toEqual([]);
  });

  it("is not offered for an item on a creature's actor (held or worn) or beyond reach", () => {
    const worn = makeLoot("pc", "Hero", [makeItem("a", "Ring", { flag: glow() })], "character");
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 1, 0, worn)] }))).toEqual([]);
    const far = lootWith(makeItem("a", "Ring", { flag: glow() }));
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 4, 0, far)] }))).toEqual([]);
    expect(vocab(setup({ lootTokens: [tokenAt("t1", 3, 0, far)] }))).toHaveLength(1);
  });

  it("is not offered once the item is already claimed (it left the loot actor), nor with too few actions or blind deps", async () => {
    const loot = lootWith(makeItem("a", "Ring", { flag: glow() }));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, loot)] });
    expect(vocab(s)).toHaveLength(1);
    await run(s);
    expect(vocab(s)).toEqual([]);
    expect(vocab({ ...setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("a", "Ring", { flag: glow() })))], actions: 0 }) })).toEqual([]);
    const blind = setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("a", "Ring", { flag: glow() })))] });
    delete blind.deps.flaggedItemsInReach;
    expect(vocab(blind)).toEqual([]);
  });
});

describe("Claim Wealth execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("claims every flagged item in reach: the loot actors lose them and the record holds them", async () => {
    const a = lootWith(makeItem("a", "Gold Ring", { flag: glow() }), makeItem("keep", "Dagger"));
    const b = makeLoot("L2", "Chest", [makeItem("b", "Silver Cup", { flag: glow() })]);
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a), tokenAt("t2", 0, 3, b)] });
    const res = await run(s);
    expect(res).toMatchObject({ performed: true, tone: "success", attacks: 0 });
    expect(res.text).toMatch(/claims 2 items: Gold Ring, Silver Cup/);
    expect(Array.from(a.items).map((i) => i.id)).toEqual(["keep"]);
    expect(Array.from(b.items)).toEqual([]);
    expect(s.store.stolenItems.map((r) => [r.item.name, r.from.name, r.from.tokenId, r.claimedAt])).toEqual([["Gold Ring", "Corpse of Gorn", "t1", NOW], ["Silver Cup", "Chest", "t2", NOW]]);
    expect(s.item.toMessage).toHaveBeenCalled();
  });

  it("names the loot actors the items came from in the GM note", async () => {
    const a = lootWith(makeItem("a", "Gold Ring", { flag: glow() }));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a)] });
    const res = await run(s);
    expect(res.gmNote).toMatch(/Corpse of Gorn/);
    expect(res.gmNote).toMatch(/#2353/);
  });

  it("leaves expired, foreign and unflagged items and creature-held items alone", async () => {
    const a = lootWith(makeItem("x", "Expired", { flag: glow({ expiresAtWorldTime: NOW }) }), makeItem("y", "Foreign", { flag: glow({ sourceTokenId: "q" }) }), makeItem("good", "Good", { flag: glow() }));
    const worn = makeLoot("pc", "Hero", [makeItem("w", "Worn", { flag: glow() })], "character");
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a), tokenAt("t2", 1, 1, worn)] });
    await run(s);
    expect(Array.from(a.items).map((i) => i.id).sort()).toEqual(["x", "y"]);
    expect(worn.items.has("w")).toBe(true);
    expect(s.store.stolenItems.map((r) => r.item.name)).toEqual(["Good"]);
  });

  it("a failed item is named in the card and left in place; the rest are claimed", async () => {
    const a = lootWith(makeItem("a", "Bad Ring", { flag: glow() }));
    const b = makeLoot("L2", "Chest", [makeItem("b", "Good Cup", { flag: glow() })]);
    a.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a), tokenAt("t2", 1, 1, b)] });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(res.text).toMatch(/claims 1 item: Good Cup/);
    expect(res.gmNote).toMatch(/Bad Ring/);
    expect(a.items.has("a")).toBe(true);
    expect(s.store.stolenItems.map((r) => r.item.name)).toEqual(["Good Cup"]);
  });

  it("an item that vanished between the offer and the execution is skipped; with none left nothing is spent", async () => {
    const a = lootWith(makeItem("a", "Ring", { flag: glow() }), makeItem("b", "Cup", { flag: glow() }));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a)] });
    expect(vocab(s)[0].summary).toMatch(/2 items/);
    a.items.delete("a");
    const res = await run(s);
    expect(res.text).toMatch(/claims 1 item: Cup/);
    const none = setup({ lootTokens: [tokenAt("t1", 1, 0, lootWith(makeItem("p", "Plain")))] });
    expect(await run(none)).toEqual({ performed: false });
    expect(none.item.toMessage).not.toHaveBeenCalled();
    expect(none.actor.setFlag).not.toHaveBeenCalled();
  });

  it("when every item fails nothing is spent", async () => {
    const a = lootWith(makeItem("a", "Ring", { flag: glow() }));
    a.deleteEmbeddedDocuments.mockRejectedValue(new Error("nope"));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a)] });
    expect(await run(s)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("a drifted item text is never run", async () => {
    const a = lootWith(makeItem("a", "Ring", { flag: glow() }));
    const s = setup({ lootTokens: [tokenAt("t1", 1, 0, a)] });
    s.item.system.description.value = HTML.replace("all unattended", "one unattended");
    expect(await run(s)).toEqual({ performed: false });
    expect(a.items.has("a")).toBe(true);
  });
});
