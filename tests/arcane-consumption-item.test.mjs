import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  MUNDANE_ITEM_FLAG, MUNDANE_ITEM_SECONDS, isMagicalItem, magicalItemsOn, pickMagicalItem, itemCounteractNumbers,
  stripPatch, restorePatch, isMundaneNow, adjacentMagicalItem,
} from "../scripts/arcane-consumption-item.mjs";

// #2334: Arcane Consumption on an unattended magic item. Live shape (read-only live query, Foundry 14 / pf2e 8.7.2):
// `item.traits` is a Set, `item.system.traits.value` an Array, `item.level` a number, a world actor's `items` a Collection.
const MID = "pf2e-dungeon-crawl";
const FLAG_PATH = `flags.${MID}.${MUNDANE_ITEM_FLAG}`;
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const { packsDir } = resolvePf2eDataDir();
const havePack = checkPf2eDataDir().ok;
const pack = (name) => JSON.parse(readFileSync(`${packsDir}/equipment/${name}.json`, "utf8"));
const realAction = (file) => JSON.parse(readFileSync(`${packsDir}/howl-of-the-wild-bestiary/${file}.json`, "utf8")).items.find((i) => i.name === "Arcane Consumption");

// ---- item shapes -------------------------------------------------------------------------------------------------
/** The live prepared item: `traits` a Set and `system.traits.value` an Array. */
const liveItem = (id, name, level, traits, over = {}) => ({ id, name, level, type: "equipment", traits: new Set(traits), system: { level: { value: level }, traits: { value: [...traits] } }, update: vi.fn(async () => {}), ...over });
/** Only a Set (no system traits). */
const setOnly = (id, name, level, traits) => ({ id, name, level, traits: new Set(traits), system: {}, update: vi.fn() });
/** Only the Array (a plain compendium/source shape: no `traits` Set, level only in system). */
const arrayOnly = (id, name, level, traits) => ({ id, name, system: { level: { value: level }, traits: { value: [...traits] } }, update: vi.fn() });
const withFlag = (item, flag) => Object.assign(item, { getFlag: (m, k) => (m === MID && k === MUNDANE_ITEM_FLAG ? flag : undefined) });

class Coll extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
}

describe("isMagicalItem / magicalItemsOn: the trait read is shape-agnostic", () => {
  it("reads a Set-only item, an Array-only item, and one with both", () => {
    expect(isMagicalItem(setOnly("a", "A", 1, ["magical"]))).toBe(true);
    expect(isMagicalItem(arrayOnly("b", "B", 1, ["magical"]))).toBe(true);
    expect(isMagicalItem(liveItem("c", "C", 1, ["magical", "invested"]))).toBe(true);
    expect(isMagicalItem(setOnly("a", "A", 1, ["invested"]))).toBe(false);
    expect(isMagicalItem(arrayOnly("b", "B", 1, []))).toBe(false);
    expect(isMagicalItem({ id: "z", system: {} })).toBe(false);
  });
  it("returns the magical items only, from an Array and from a Collection of items, skipping one already mundane", () => {
    const items = [liveItem("m1", "Wand", 3, ["magical"]), liveItem("p1", "Rope", 0, []), arrayOnly("m2", "Ring", 5, ["magical"]), withFlag(liveItem("m3", "Dull", 2, []), { originalTraits: ["magical"], restoreAtWorldTime: 10 })];
    expect(magicalItemsOn({ items }).map((i) => i.id)).toEqual(["m1", "m2"]);
    expect(magicalItemsOn({ items: new Coll(items) }).map((i) => i.id)).toEqual(["m1", "m2"]);
    expect(magicalItemsOn({ items: [] })).toEqual([]);
    expect(magicalItemsOn(null)).toEqual([]);
  });
  it("skips an item whose flag is present even if its trait was put back by hand", () => {
    const back = withFlag(liveItem("m4", "Back", 2, ["magical"]), { originalTraits: ["magical"], restoreAtWorldTime: 10 });
    expect(isMundaneNow(back)).toBe(true);
    expect(magicalItemsOn({ items: [back] })).toEqual([]);
    expect(isMundaneNow(liveItem("n", "N", 1, ["magical"]))).toBe(false);
    expect(isMundaneNow({ id: "p", flags: { [MID]: { [MUNDANE_ITEM_FLAG]: { originalTraits: ["magical"], restoreAtWorldTime: 6 } } } })).toBe(true);
  });
  it.skipIf(!havePack)("real pack items: a magical item is read as magical and a mundane one is not", () => {
    const magical = pack("rope-of-climbing-lesser");
    const mundane = pack("rope");
    expect(magical.system.traits.value).toContain("magical");
    expect(mundane.system.traits.value).not.toContain("magical");
    expect(isMagicalItem(magical)).toBe(true);
    expect(isMagicalItem(mundane)).toBe(false);
    expect(isMagicalItem({ ...magical, traits: new Set(magical.system.traits.value) })).toBe(true);
    expect(magicalItemsOn({ items: [mundane, magical] })).toHaveLength(1);
  });
});

describe("pickMagicalItem", () => {
  const row = (id, name, level) => ({ token: { id: `t-${id}` }, item: liveItem(id, name, level, ["magical"]) });
  it("takes the highest level, ties by name", () => {
    expect(pickMagicalItem([row("a", "Zed", 3), row("b", "Amulet", 7), row("c", "Bell", 7)]).item.id).toBe("b");
    expect(pickMagicalItem([row("a", "Zed", 3), row("c", "Bell", 3)]).item.id).toBe("c");
  });
  it("is null when empty or missing", () => {
    expect(pickMagicalItem([])).toBeNull();
    expect(pickMagicalItem(undefined)).toBeNull();
  });
  it("an item with no level counts as level 0", () => {
    expect(pickMagicalItem([{ token: {}, item: { id: "x", name: "X", system: {} } }, row("a", "A", 1)]).item.id).toBe("a");
  });
});

describe("itemCounteractNumbers", () => {
  it("level 0, 1, 7, 8: rank 0, 1, 4, 4 and DC 14, 15, 23, 24", () => {
    const out = [0, 1, 7, 8].map((l) => itemCounteractNumbers(liveItem("i", "I", l, ["magical"])));
    expect(out).toEqual([{ dc: 14, rank: 0 }, { dc: 15, rank: 1 }, { dc: 23, rank: 4 }, { dc: 24, rank: 4 }]);
  });
  it("reads the level from system when item.level is absent, and defaults to 0", () => {
    expect(itemCounteractNumbers(arrayOnly("i", "I", 8, ["magical"]))).toEqual({ dc: 24, rank: 4 });
    expect(itemCounteractNumbers({ id: "n", system: {} })).toEqual({ dc: 14, rank: 0 });
  });
});

describe("stripPatch / restorePatch", () => {
  it("removes only magical, keeps the other traits in order, records the originals and worldTime + 6", () => {
    const patch = stripPatch(liveItem("i", "I", 3, ["invested", "magical", "necromancy"]), 1000);
    expect(patch).toEqual({
      "system.traits.value": ["invested", "necromancy"],
      [FLAG_PATH]: { originalTraits: ["invested", "magical", "necromancy"], restoreAtWorldTime: 1006 },
    });
    expect(MUNDANE_ITEM_SECONDS).toBe(6);
  });
  it("works for a Set-only item (order of the Set) and an Array-only item", () => {
    expect(stripPatch(setOnly("a", "A", 1, ["magical", "evocation"]), 0)["system.traits.value"]).toEqual(["evocation"]);
    expect(stripPatch(arrayOnly("b", "B", 1, ["evocation", "magical"]), 0)[FLAG_PATH].originalTraits).toEqual(["evocation", "magical"]);
  });
  it("the Array in system wins when Set and Array disagree order-wise (the source of truth for writes)", () => {
    const item = liveItem("i", "I", 1, ["magical"]);
    item.traits = new Set(["magical", "zzz"]);
    item.system.traits.value = ["aaa", "magical"];
    expect(stripPatch(item, 0)[FLAG_PATH].originalTraits).toEqual(["aaa", "magical"]);
  });
  it("restorePatch writes originalTraits back exactly and unsets the flag", () => {
    const item = withFlag(liveItem("i", "I", 3, ["invested"]), { originalTraits: ["necromancy", "magical", "invested"], restoreAtWorldTime: 1006 });
    expect(restorePatch(item)).toEqual({ "system.traits.value": ["necromancy", "magical", "invested"], [`flags.${MID}.-=${MUNDANE_ITEM_FLAG}`]: null });
  });
  it("restorePatch reads a plain flags object too, and is null without a record", () => {
    expect(restorePatch({ flags: { [MID]: { [MUNDANE_ITEM_FLAG]: { originalTraits: ["magical"], restoreAtWorldTime: 6 } } } })["system.traits.value"]).toEqual(["magical"]);
    expect(restorePatch({ system: {} })).toBeNull();
  });
});

// ---- the finder --------------------------------------------------------------------------------------------------
const lootToken = (id, items, { x = 100, y = 0, type = "loot", ...rest } = {}) => ({ id, name: `Loot ${id}`, x, y, width: 1, height: 1, actor: { type, items }, ...rest });
const sceneOf = (tokens, { asColl = false } = {}) => ({ grid: { size: 100, distance: 5 }, tokens: asColl ? new Coll(tokens) : tokens });
const me = () => ({ id: "c1", token: { id: "tk", x: 0, y: 0, width: 1, height: 1 } });

describe("adjacentMagicalItem (the live dep)", () => {
  it("finds the highest-level magical item on an adjacent loot token (diagonals included), Array or Collection of tokens and items", () => {
    const low = lootToken("l1", [liveItem("a", "Low", 1, ["magical"])]);
    const high = lootToken("l2", new Coll([liveItem("b", "High", 6, ["magical"]), liveItem("r", "Rope", 0, [])]), { x: 100, y: 100 });
    for (const asColl of [false, true]) {
      const found = adjacentMagicalItem({ scene: sceneOf([low, high], { asColl }) }, me());
      expect(found).toMatchObject({ item: { id: "b" }, token: { id: "l2" } });
      expect(found.holderName).toBe("Loot l2");
    }
  });
  it("ignores a token two squares away, a non-loot actor, a mundane-only loot actor and an already-mundane item", () => {
    const far = lootToken("far", [liveItem("a", "Far", 9, ["magical"])], { x: 200 });
    const npc = lootToken("npc", [liveItem("b", "Npc", 9, ["magical"])], { type: "npc" });
    const mundaneOnly = lootToken("m", [liveItem("c", "Rope", 0, [])]);
    const stripped = lootToken("s", [withFlag(liveItem("d", "Stripped", 9, []), { originalTraits: ["magical"], restoreAtWorldTime: 6 })]);
    expect(adjacentMagicalItem({ scene: sceneOf([far, npc, mundaneOnly, stripped]) }, me())).toBeNull();
  });
  it("is null with no scene, no token or no tokens", () => {
    expect(adjacentMagicalItem({}, me())).toBeNull();
    expect(adjacentMagicalItem({ scene: sceneOf([]) }, me())).toBeNull();
    expect(adjacentMagicalItem({ scene: sceneOf([lootToken("l", [])]) }, { id: "x" })).toBeNull();
  });
});

// ---- the offer and the execution (real shipped table, real pack texts) -------------------------------------------
const realHtml = (file) => realAction(file).system.description.value;
const hasPack = havePack;

function setup({ base = "arcane-consumption|hexmoth", file = "hexmoth", level = 8, hp = { value: 10, max: 60 }, rows = [], tokens = [lootToken("l1", [liveItem("it1", "Rope of Climbing", 3, ["magical"])])], rng = () => 0.99, rolls = {}, html } = {}) {
  const text = html ?? (hasPack ? realHtml(file) : "<p>The hexmoth attempts to consume the magic.</p>");
  const entry = { ...structuredClone(table.find((e) => e.key === base)), fixture: { ...table.find((e) => e.key === base).fixture, descriptionHash: descriptionHash(text) } };
  const item = { id: "i1", name: "Arcane Consumption", system: { description: { value: text }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Hexmoth", type: "npc", level, system: { attributes: { hp }, details: { level: { value: level } } }, getFlag: () => undefined, items: new Map() };
  const combatant = { id: "c1", actor, token: { id: "tk", x: 0, y: 0, width: 1, height: 1 } };
  const strip = vi.fn(async () => {});
  const deps = {
    table: [entry], actorActionItems: () => [item], actionItemSlug: () => "arcane-consumption", isAbilityRecharged: () => true,
    adjacentRecordedEffects: vi.fn(() => rows), endRecordedEffect: vi.fn(async () => ({ removed: true })),
    rollTotal: vi.fn(async (f) => rolls[f] ?? 9), healActor: vi.fn(async () => {}), stripMagicalItem: strip,
    worldTime: () => 5000, rng,
  };
  return { item, actor, combatant, deps, strip, combat: { round: 3, scene: sceneOf(tokens) } };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, 3, s.deps);
/** vocabulary -> the model's pick -> buildNpcSelfCandidates (never a hand-built candidate). */
const candidates = (s) => { const v = vocab(s); return buildNpcSelfCandidates({ npcSelfVocabulary: v, picks: v.map((x) => ({ type: "npcSelf", slug: x.slug, itemId: x.itemId, targetId: null, rationale: "r" })) }); };
const run = (s, c) => {
  const cand = c ?? candidates(s)[0];
  expect(cand, "an item candidate is offered through the vocabulary and buildNpcSelfCandidates").toBeDefined();
  return executeNpcProseCandidate(s.combat, s.combatant, cand, s.deps);
};

describe("the item half is offered", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("to a hurt creature with no effect in range and a magical item adjacent: one candidate that carries the token and item", () => {
    const [c] = candidates(setup());
    expect(c).toMatchObject({ family: "prose", entryKey: "arcane-consumption|hexmoth", mode: "on", cost: 1, lootTokenId: "l1", itemRefId: "it1" });
  });
  it("only one candidate even with several magical items (the highest level)", () => {
    const s = setup({ tokens: [lootToken("l1", [liveItem("lo", "Low", 1, ["magical"]), liveItem("hi", "High", 7, ["magical"])]), lootToken("l2", [liveItem("mid", "Mid", 3, ["magical"])], { y: 100 })] });
    const out = candidates(s);
    expect(out).toHaveLength(1);
    expect(out[0].itemRefId).toBe("hi");
  });
  it("the Hexworm's entry offers it too", () => {
    expect(candidates(setup({ base: "arcane-consumption|hexworm", file: "hexworm", level: 4 }))).toHaveLength(1);
  });
  it("not at full HP", () => {
    expect(vocab(setup({ hp: { value: 60, max: 60 } }))).toEqual([]);
  });
  it("not when a recorded effect is in range (the effect half is offered instead)", () => {
    const eff = { id: "e1", name: "Charm" };
    const out = vocab(setup({ rows: [{ effect: eff, dc: 21, rank: 1, holderCombatantId: "h1", holderName: "Hero" }] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ effectId: "e1" });
    expect(out[0].itemRefId).toBeUndefined();
  });
  it("not with no magical item adjacent, one beyond 1 square, or only an already-mundane one", () => {
    expect(vocab(setup({ tokens: [lootToken("l1", [liveItem("r", "Rope", 0, [])])] }))).toEqual([]);
    expect(vocab(setup({ tokens: [lootToken("l1", [liveItem("it1", "Far", 3, ["magical"])], { x: 200 })] }))).toEqual([]);
    expect(vocab(setup({ tokens: [lootToken("l1", [withFlag(liveItem("it1", "Done", 3, []), { originalTraits: ["magical"], restoreAtWorldTime: 6 })])] }))).toEqual([]);
  });
  it("a changed text still disables the entry", () => {
    const s = setup();
    s.item.system.description.value += "<p>edited</p>";
    expect(vocab(s)).toEqual([]);
  });
  it("no creature hp reads as not hurt (fail closed)", () => {
    expect(vocab(setup({ hp: {} }))).toEqual([]);
  });
});

describe("the item half executes (rng forced: 0.99 = natural 20 -> critical success)", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const DC_RANK3 = 18; // level 3: standard DC 18, counteract rank 2
  it("a success strips the trait with the patch, records the flag at worldTime + 6 and heals 2d8", async () => {
    const s = setup({ rng: () => 0.99, rolls: { "2d8": 9 } });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.strip).toHaveBeenCalledTimes(1);
    const [item, patch] = s.strip.mock.calls[0];
    expect(item.id).toBe("it1");
    expect(patch).toEqual({ "system.traits.value": [], [FLAG_PATH]: { originalTraits: ["magical"], restoreAtWorldTime: 5006 } });
    expect(s.deps.rollTotal).toHaveBeenCalledWith("2d8");
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
    expect(res.gmNote).toMatch(/counteract/);
    expect(JSON.stringify(res)).toMatch(/Rope of Climbing/);
    expect(JSON.stringify(res)).toMatch(/round 4/);
  });
  it("rolls at the entry's modifier against the item's DC: Hexmoth +16 (natural 10 = 26) and Hexworm +11 (21) vs DC 18", async () => {
    const a = setup({ rng: () => 9 / 20 });
    expect((await run(a)).gmNote).toMatch(new RegExp(`counteract 26 vs DC ${DC_RANK3} \\(success\\)`));
    const b = setup({ base: "arcane-consumption|hexworm", file: "hexworm", level: 4, rng: () => 9 / 20 });
    expect((await run(b)).gmNote).toMatch(new RegExp(`counteract 21 vs DC ${DC_RANK3} \\(success\\)`));
  });
  // RAW (dispatcher ruling): "The hexmoth gains 2d8 healing Hit Points" is its own sentence, so it heals on every outcome.
  // DC 18 (level 3 item, rank 2). Hexmoth +16: natural 1 = 17 (failure, downgraded to critical failure), natural 10 = 26
  // (success), natural 20 = 36 (critical success); Hexworm +11, natural 6 = 17 (failure).
  const outcomes = [
    ["critical failure", "hexmoth", 0 / 20, "criticalFailure", false],
    ["failure", "hexworm", 5 / 20, "failure", false],
    ["success", "hexmoth", 9 / 20, "success", true],
    ["critical success", "hexmoth", 0.99, "criticalSuccess", true],
  ];
  for (const [name, who, rngv, degree, strips] of outcomes) {
    it(`${name}: heals 2d8${strips ? " and strips the trait" : ", changes nothing on the item"}`, async () => {
      const s = setup(who === "hexworm" ? { base: "arcane-consumption|hexworm", file: "hexworm", level: 4, rng: () => rngv, rolls: { "2d8": 9 } } : { rng: () => rngv, rolls: { "2d8": 9 } });
      const res = await run(s);
      expect(res.performed).toBe(true);
      expect(res.gmNote).toMatch(new RegExp(`\\(${degree}\\)`));
      expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
      expect(s.strip).toHaveBeenCalledTimes(strips ? 1 : 0);
    });
  }
  it("healing is capped at maximum Hit Points on every outcome", async () => {
    for (const rng of [() => 0, () => 0.99]) {
      const s = setup({ rng, rolls: { "2d8": 12 }, hp: { value: 55, max: 60 } });
      await run(s);
      expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 5);
    }
  });
  it("a counteract rank too high for the creature does not strip on a success but still heals (Hexworm rank 2 vs a level-8 item, rank 4)", async () => {
    const s = setup({ base: "arcane-consumption|hexworm", file: "hexworm", level: 4, tokens: [lootToken("l1", [liveItem("it1", "Big", 8, ["magical"])])], rng: () => 9 / 20, rolls: { "2d8": 9 } });
    const res = await run(s);
    expect(res.gmNote).toMatch(/counteract 21 vs DC 24 \(failure\)/);
    expect(s.strip).not.toHaveBeenCalled();
    expect(s.deps.healActor).toHaveBeenCalled();
  });
  it("a stale candidate (item gone, or its trait already gone) throws 'that item is gone' with no write and no heal", async () => {
    const s = setup();
    const [c] = candidates(s);
    expect(c).toBeDefined();
    s.combat.scene = sceneOf([lootToken("l1", [liveItem("it1", "Rope", 3, [])])]);
    const res = await run(s, c);
    expect(res).toEqual({ performed: false });
    expect(s.strip).not.toHaveBeenCalled();
    expect(s.deps.healActor).not.toHaveBeenCalled();
    expect(s.item.toMessage).not.toHaveBeenCalled();
    const gone = setup();
    const [c2] = candidates(gone);
    expect(c2).toBeDefined();
    gone.combat.scene = sceneOf([]);
    expect(await run(gone, c2)).toEqual({ performed: false });
    expect(gone.strip).not.toHaveBeenCalled();
  });
  // written after the code (mutation survivor): the candidate names one item; a better one appearing must not be consumed in its place.
  it("a candidate whose item is no longer the best adjacent one (a higher-level item arrived) is not executed against the other item", async () => {
    const s = setup();
    const [c] = candidates(s);
    expect(c).toBeDefined();
    s.combat.scene = sceneOf([lootToken("l1", [liveItem("it1", "Rope of Climbing", 3, ["magical"]), liveItem("big", "Big", 9, ["magical"])])]);
    expect(await run(s, c)).toEqual({ performed: false });
    expect(s.strip).not.toHaveBeenCalled();
    s.combat.scene = sceneOf([lootToken("other", [liveItem("it1", "Rope of Climbing", 3, ["magical"])])]);
    expect(await run(s, c)).toEqual({ performed: false });
    expect(s.strip).not.toHaveBeenCalled();
  });
  it("an item stripped by a first Hexmoth is not offered to a second one", async () => {
    const live = liveItem("it1", "Rope", 3, ["magical"]);
    const s = setup({ tokens: [lootToken("l1", [live])], rng: () => 0.99 });
    s.deps.stripMagicalItem = vi.fn(async (item, patch) => { item.getFlag = (m, k) => (k === MUNDANE_ITEM_FLAG ? patch[FLAG_PATH] : undefined); });
    await run(s);
    expect(vocab(s)).toEqual([]);
  });
  it("the write goes through deps.stripMagicalItem; a failed write is a GM note, never a throw, and the heal still happens", async () => {
    const s = setup({ rng: () => 0.99 });
    s.deps.stripMagicalItem = vi.fn(async () => { throw new Error("denied"); });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(res.gmNote).toMatch(/denied/);
    expect(s.deps.healActor).toHaveBeenCalled();
  });
  it("an unreadable world clock aborts before any roll or write", async () => {
    const s = setup();
    s.deps.worldTime = () => undefined;
    expect(await run(s)).toEqual({ performed: false });
    expect(s.strip).not.toHaveBeenCalled();
  });
  it("the default item write is item.update(patch)", async () => {
    const live = liveItem("it1", "Rope", 3, ["magical"]);
    const s = setup({ tokens: [lootToken("l1", [live])], rng: () => 0.99 });
    delete s.deps.stripMagicalItem;
    await run(s);
    expect(live.update).toHaveBeenCalledWith(expect.objectContaining({ "system.traits.value": [] }));
  });
});
