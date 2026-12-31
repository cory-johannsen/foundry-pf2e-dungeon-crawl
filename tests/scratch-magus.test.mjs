// #4473: module.api.testing.buildScratchMagus. Live shapes (tests/scratch-kineticist.test.mjs and the #4473 probe): a scene with flags + getFlag, a `zz-scratch` name, `scene.tokens` Collection-like; pack lookups
// return `{ uuid, source }` (the document's `toObject()`); the magus class document's `system.items` is a plain object keyed by id (`{ uuid, name, level }`, name-based uuids); a weapon's
// `system.usage.value` is "held-in-one-hand" / "held-in-two-hands"; a spell's `system.level.value` is its rank and `system.traits.value` an Array; slots are `{ prepared: [{ id }], value, max }`.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchMagusApi, magusFeatureSpecs, DEFAULT_HYBRID_STUDY, HYBRID_STUDIES, MAGUS_MAX_PER_SCENE, HYBRID_STUDY_FLAG } from "../scripts/scratch-magus.mjs";
import { removeScratchClassActorsOnScene } from "../scripts/scratch-class-builder.mjs";

const MODULE = "pf2e-dungeon-crawl";
const coll = (items = []) => ({ contents: items, get: (id) => items.find((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
const scene = (over = {}) => {
  const flags = { holdAi: true, scratch: { runId: "run1", createdAt: 1, actorIds: [] } };
  return { id: "S1", name: "zz-scratch run1", width: 3000, height: 2000, grid: { size: 100, distance: 5 }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: { [MODULE]: flags }, tokens: coll([]),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `tok${i}`, ...d }))), ...over };
};
const CLASS_ITEMS = {
  a: { uuid: "Compendium.pf2e.classfeatures.Item.Spellstrike", name: "Spellstrike", level: 1 },
  b: { uuid: "Compendium.pf2e.classfeatures.Item.Hybrid Study", name: "Hybrid Study", level: 1 },
  c: { uuid: "Compendium.pf2e.classfeatures.Item.Weapon Expertise", name: "Weapon Expertise", level: 5 },
  d: { uuid: "Compendium.pf2e.classfeatures.Item.Twofold Will", name: "Twofold Will", level: 9 },
  e: { uuid: "Compendium.pf2e.classfeatures.Item.Double Spellstrike", name: "Double Spellstrike", level: 19 },
};
const doc = (type, name, system = {}, extra = {}) => ({ _id: `id-${name}`, name, type, system: { rules: [], traits: { value: [] }, ...system }, flags: {}, ...extra });
const longsword = doc("weapon", "Longsword", { usage: { value: "held-in-one-hand" }, group: "sword", range: null, equipped: { carryType: "worn" } });
const TABLE = {
  "classes:magus": doc("class", "Magus", { items: CLASS_ITEMS }),
  "classfeatures:spellstrike": doc("feat", "Spellstrike"), "classfeatures:hybrid-study": doc("feat", "Hybrid Study", {}, { flags: { pf2e: { rulesSelections: { own: 1 } } } }),
  "classfeatures:weapon-expertise": doc("feat", "Weapon Expertise"), "classfeatures:twofold-will": doc("feat", "Twofold Will"), "classfeatures:double-spellstrike": doc("feat", "Double Spellstrike"),
  ...Object.fromEntries(HYBRID_STUDIES.map((s) => [`classfeatures:${s}`, doc("feat", s)])),
  "feats:split-spellstrike": doc("feat", "Split Spellstrike", { category: "class", level: { value: 10 }, traits: { value: ["magus"] } }),
  "feats:whirlwind-spell": doc("feat", "Whirlwind Spell", { category: "class", level: { value: 20 }, traits: { value: ["magus"] } }),
  "feats:power-attack": doc("feat", "Power Attack", { category: "class", level: { value: 1 }, traits: { value: ["fighter"] } }),
  "equipment:longsword": longsword, "equipment:dagger": doc("weapon", "Dagger", { usage: { value: "held-in-one-hand" }, range: null, group: "knife" }),
  "equipment:greatsword": doc("weapon", "Greatsword", { usage: { value: "held-in-two-hands" }, range: null, group: "sword" }), "equipment:javelin": doc("weapon", "Javelin", { usage: { value: "held-in-one-hand" }, range: 30, group: "dart" }), "equipment:longbow": doc("weapon", "Longbow", { usage: { value: "held-in-two-hands" }, range: 100, group: "bow" }),
  "spells:shocking-grasp": doc("spell", "Shocking Grasp", { level: { value: 1 }, traits: { value: ["electricity"] } }), "spells:fireball": doc("spell", "Fireball", { level: { value: 3 }, traits: { value: ["fire"] } }),
  "spells:electric-arc": doc("spell", "Electric Arc", { level: { value: 1 }, traits: { value: ["cantrip", "electricity"] } }), "spells:spoon": doc("item", "Spoon"),
};

function world(over = {}) {
  const state = { scene: over.scene ?? scene(), actors: [], created: [] };
  const findPackItem = vi.fn(async (pack, slug) => { const s = TABLE[`${pack}:${slug}`]; return s ? { uuid: `Compendium.pf2e.${pack}.Item.${s._id}`, source: structuredClone(s) } : null; });
  const createActor = vi.fn(async (data) => {
    const actor = { id: `A${state.created.length + 1}`, name: data.name, flags: data.flags, items: coll(data.items.map((it, i) => ({ id: it._id ?? `i${i}`, ...it }))), getFlag: (m, k) => data.flags?.[m]?.[k], delete: vi.fn(async () => {}),
      getTokenDocument: vi.fn(async (pos) => ({ toObject: () => ({ x: pos.x, y: pos.y }) })) };
    state.created.push(actor);
    return actor;
  });
  let n = 0;
  const deps = { isGm: () => true, getScene: (id) => (id === state.scene.id ? state.scene : null), partyMemberIds: () => [], actorNameTaken: (name) => state.actors.includes(name), findPackItem, createActor, runId: () => "run1",
    magusFeatSlugs: async () => ["split-spellstrike", "whirlwind-spell"], randomId: () => `rid${++n}`, ...(over.deps ?? {}) };
  return { state, deps, createActor, findPackItem, api: createScratchMagusApi(deps) };
}
const itemsOf = (w) => w.createActor.mock.calls[0][0].items;
const OK = { name: "zz Magus", weapons: ["longsword"], spells: [], feats: [] };

beforeEach(async () => {
  globalThis.game = { actors: { get: () => null } };
  await removeScratchClassActorsOnScene("S1");
});

describe("magusFeatureSpecs", () => {
  const classDoc = { system: { items: CLASS_ITEMS } };
  it("the class document's own map filtered to level <= the build level, in level order, uuid to pack key and slug", () => {
    expect(magusFeatureSpecs(classDoc, 1)).toEqual([{ pack: "classfeatures", slug: "hybrid-study" }, { pack: "classfeatures", slug: "spellstrike" }]);
    expect(magusFeatureSpecs(classDoc, 9).map((s) => s.slug)).toEqual(["hybrid-study", "spellstrike", "weapon-expertise", "twofold-will"]);
    expect(magusFeatureSpecs(classDoc, 20)).toHaveLength(5);
  });
  it("an entry that is not a compendium uuid or has no name is skipped; no map gives nothing", () => {
    expect(magusFeatureSpecs({ system: { items: { x: { uuid: "Actor.zz", name: "N", level: 1 }, y: { uuid: "Compendium.pf2e.classfeatures.Item.A", level: 1 } } } }, 20)).toEqual([]);
    expect(magusFeatureSpecs({}, 5)).toEqual([]);
  });
});

describe("the live class document: feature uuids end in the item id (#4473, live check on 0.134.815)", () => {
  const IDS = { "Spellstrike": "09il38czzea0q0mt", "Hybrid Study": "Hy8rid0Study0001", "Weapon Expertise": "WeaponExpertise1", "Twofold Will": "TwofoldWill00001", "Double Spellstrike": "DoubleSpellstr001" };
  const liveItems = Object.fromEntries(Object.values(CLASS_ITEMS).map((e, i) => [`k${i}`, { ...e, uuid: `Compendium.pf2e.classfeatures.Item.${IDS[e.name]}` }]));
  const liveTable = { ...TABLE, "classes:magus": doc("class", "Magus", { items: liveItems }) };
  const byId = (id) => Object.entries(IDS).find(([, v]) => v === id)?.[0];
  const findPackItem = vi.fn(async (pack, slug, id) => {
    const hit = id ? (byId(id) ? liveTable[`${pack}:${byId(id).toLowerCase().replace(/ /g, "-")}`] : null) : liveTable[`${pack}:${slug}`];
    return hit ? { uuid: `Compendium.pf2e.${pack}.Item.${id ?? hit._id}`, source: structuredClone(hit) } : null;
  });
  it("builds the class features from id-tailed uuids (the old slug-from-tail lookup threw: the classfeatures pack item \"09il38czzea0q0mt\" was not found)", async () => {
    const w = world({ deps: { findPackItem } });
    await w.api.buildScratchMagus("S1", { ...OK, level: 10 });
    const names = itemsOf(w).map((i) => i.name);
    expect(names.slice(0, 3)).toEqual(["Magus", "Hybrid Study", "Spellstrike"]);
    expect(names).toEqual(expect.arrayContaining(["Weapon Expertise", "Twofold Will"]));
    expect(findPackItem).toHaveBeenCalledWith("classfeatures", "spellstrike", "09il38czzea0q0mt");
  });
});

describe("the build: the class first, features, one create", () => {
  it("the class is first and every feature at or below the level follows; level 10 has more than level 1; one Actor.create", async () => {
    const w = world();
    await w.api.buildScratchMagus("S1", { ...OK, level: 1 });
    expect(itemsOf(w).map((i) => i.name).slice(0, 3)).toEqual(["Magus", "Hybrid Study", "Spellstrike"]);
    expect(w.createActor).toHaveBeenCalledTimes(1);
    const w10 = world();
    await w10.api.buildScratchMagus("S1", { ...OK, name: "zz Ten", level: 10 });
    expect(itemsOf(w10).map((i) => i.name)).toEqual(expect.arrayContaining(["Weapon Expertise", "Twofold Will"]));
    expect(itemsOf(w10).length).toBeGreaterThan(itemsOf(w).length);
    expect(itemsOf(w10).map((i) => i.name)).not.toContain("Double Spellstrike");
  });
  it("Hybrid Study carries the preset selection under the probe's flag (the chosen study's uuid) and keeps the pack's own selections", async () => {
    const w = world();
    await w.api.buildScratchMagus("S1", { ...OK, hybridStudy: "sparkling-targe" });
    const hs = itemsOf(w).find((i) => i.name === "Hybrid Study");
    expect(HYBRID_STUDY_FLAG).toBe("hybridStudy");
    expect(hs.flags.pf2e.rulesSelections).toEqual({ own: 1, hybridStudy: "Compendium.pf2e.classfeatures.Item.id-sparkling-targe" });
    const w2 = world();
    await w2.api.buildScratchMagus("S1", OK);
    expect(itemsOf(w2).find((i) => i.name === "Hybrid Study").flags.pf2e.rulesSelections.hybridStudy).toContain(`id-${DEFAULT_HYBRID_STUDY}`);
  });
  it("the actor is a character at the level with the scratch flag; a cell places the token, none does not", async () => {
    const w = world();
    const r = await w.api.buildScratchMagus("S1", { ...OK, level: 4, cell: { col: 3, row: 2 } });
    expect(w.createActor.mock.calls[0][0]).toMatchObject({ type: "character", name: "zz Magus", system: { details: { level: { value: 4 } } } });
    expect(r).toEqual({ actorId: "A1", tokenId: "tok0" });
    expect(w.state.scene.createEmbeddedDocuments.mock.calls[0][1][0]).toEqual({ x: 300, y: 200 });
  });
});

describe("weapons are held", () => {
  it("one weapon and two weapons both build; each is held with one hand", async () => {
    const one = world();
    await one.api.buildScratchMagus("S1", OK);
    expect(itemsOf(one).filter((i) => i.type === "weapon").map((i) => i.system.equipped)).toEqual([{ carryType: "held", handsHeld: 1 }]);
    const two = world();
    await two.api.buildScratchMagus("S1", { ...OK, weapons: ["longsword", "dagger"] });
    expect(itemsOf(two).filter((i) => i.type === "weapon").map((i) => `${i.name}:${i.system.equipped.carryType}:${i.system.equipped.handsHeld}`)).toEqual(["Longsword:held:1", "Dagger:held:1"]);
  });
  it("a two-handed weapon is held in two hands; with another weapon, three weapons, no weapon, a ranged weapon and an unknown slug each refuse and create nothing", async () => {
    const g = world();
    await g.api.buildScratchMagus("S1", { ...OK, weapons: ["greatsword"] });
    expect(itemsOf(g).find((i) => i.type === "weapon").system.equipped.handsHeld).toBe(2);
    for (const weapons of [["greatsword", "dagger"], ["longsword", "dagger", "longsword"], [], undefined, ["longbow"], ["javelin"], ["nope"], ["spoon"]]) {
      const w = world();
      await expect(w.api.buildScratchMagus("S1", { ...OK, weapons }), JSON.stringify(weapons)).rejects.toThrow(/nothing created/);
      expect(w.createActor).not.toHaveBeenCalled();
    }
  });
});

describe("spells are prepared", () => {
  it("the entry is prepared arcane, each spell's id is in a slot of its rank and its location is the entry; a spell with no rank takes its own; a cantrip is in slot0", async () => {
    const w = world();
    await w.api.buildScratchMagus("S1", { ...OK, level: 5, spells: [{ slug: "fireball" }, { slug: "shocking-grasp" }, { slug: "electric-arc" }] });
    const items = itemsOf(w);
    const entry = items.find((i) => i.type === "spellcastingEntry");
    expect(entry.system).toMatchObject({ prepared: { value: "prepared" }, tradition: { value: "arcane" }, ability: { value: "int" } });
    const byName = (n) => items.find((i) => i.name === n);
    for (const [n, slot] of [["Fireball", 3], ["Shocking Grasp", 1], ["Electric Arc", 0]]) {
      expect(byName(n).system.location.value).toBe(entry._id);
      expect(entry.system.slots[`slot${slot}`].prepared).toEqual([{ id: byName(n)._id }]);
      expect(entry.system.slots[`slot${slot}`].max).toBe(1);
    }
    expect(entry.system.slots.slot2.prepared).toEqual([]);
    expect(entry._id).not.toBe(byName("Fireball")._id);
  });
  it("a spell heightened above its own rank is in that slot with heightenedLevel; two spells of one rank share a slot list; a rank below the spell's own refuses", async () => {
    const w = world();
    await w.api.buildScratchMagus("S1", { ...OK, spells: [{ slug: "shocking-grasp", rank: 3 }, { slug: "shocking-grasp", rank: 3 }] });
    const entry = itemsOf(w).find((i) => i.type === "spellcastingEntry");
    const spells = itemsOf(w).filter((i) => i.type === "spell");
    expect(spells.map((s) => s.system.location.heightenedLevel)).toEqual([3, 3]);
    expect(entry.system.slots.slot3.prepared.map((p) => p.id)).toEqual(spells.map((s) => s._id));
    expect(entry.system.slots.slot3.max).toBe(2);
    expect(new Set(spells.map((s) => s._id)).size).toBe(2);
    const low = world();
    await expect(low.api.buildScratchMagus("S1", { ...OK, spells: [{ slug: "fireball", rank: 2 }] })).rejects.toThrow(/rank 3 spell.*rank 2.*nothing created/);
    expect(low.createActor).not.toHaveBeenCalled();
  });
  it("an unknown spell, a non-spell item and a bad rank each refuse", async () => {
    for (const spells of [[{ slug: "nope" }], [{ slug: "spoon" }], [{ slug: "fireball", rank: 11 }], [{ slug: "fireball", rank: 1.5 }], [{}], "fireball"]) {
      const w = world();
      await expect(w.api.buildScratchMagus("S1", { ...OK, spells }), JSON.stringify(spells)).rejects.toThrow(/nothing created/);
      expect(w.createActor).not.toHaveBeenCalled();
    }
  });
  it("no spells still builds the (empty) prepared entry", async () => {
    const w = world();
    await w.api.buildScratchMagus("S1", OK);
    expect(itemsOf(w).filter((i) => i.type === "spellcastingEntry")).toHaveLength(1);
  });
});

describe("feats and the level", () => {
  it("Split Spellstrike is level 10 and Whirlwind Spell level 20; an omitted level is the highest feat's level, minimum 1", async () => {
    const a = world();
    await a.api.buildScratchMagus("S1", { ...OK, feats: ["split-spellstrike"] });
    expect(a.createActor.mock.calls[0][0].system.details.level.value).toBe(10);
    expect(itemsOf(a).map((i) => i.name)).toContain("Split Spellstrike");
    const b = world();
    await b.api.buildScratchMagus("S1", { ...OK, feats: ["split-spellstrike", "whirlwind-spell"] });
    expect(b.createActor.mock.calls[0][0].system.details.level.value).toBe(20);
    const c = world();
    await c.api.buildScratchMagus("S1", OK);
    expect(c.createActor.mock.calls[0][0].system.details.level.value).toBe(1);
  });
  it("a feat above an explicit level, a non-magus feat, an unknown slug each refuse (the allowed list is named) and create nothing", async () => {
    const w = world();
    await expect(w.api.buildScratchMagus("S1", { ...OK, level: 9, feats: ["split-spellstrike"] })).rejects.toThrow(/split-spellstrike.*level 10.*build level 9.*nothing created/);
    await expect(w.api.buildScratchMagus("S1", { ...OK, feats: ["power-attack"] })).rejects.toThrow(/not a magus class feat \(allowed: split-spellstrike, whirlwind-spell\)/);
    await expect(w.api.buildScratchMagus("S1", { ...OK, feats: ["nope"] })).rejects.toThrow(/not a magus class feat/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it("an explicit level of 0, 21 or 1.5 or a string refuses; 1 and 20 build", async () => {
    for (const level of [0, 21, 1.5, "10"]) {
      const w = world();
      await expect(w.api.buildScratchMagus("S1", { ...OK, level })).rejects.toThrow(/level must be a whole number from 1 to 20/);
      expect(w.createActor).not.toHaveBeenCalled();
    }
    for (const level of [1, 20]) await expect(world().api.buildScratchMagus("S1", { ...OK, level })).resolves.toMatchObject({ actorId: "A1" });
  });
  it("an unknown Hybrid Study refuses with the ten studies", async () => {
    const w = world();
    await expect(w.api.buildScratchMagus("S1", { ...OK, hybridStudy: "nope" })).rejects.toThrow(/unknown Hybrid Study "nope" \(allowed: laughing-shadow/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
});

describe("guards and the cap", () => {
  it("not the GM, a non-scratch scene, a name without zz and a taken name refuse before any lookup", async () => {
    const w = world({ deps: { isGm: () => false } });
    await expect(w.api.buildScratchMagus("S1", OK)).rejects.toThrow(/GM only/);
    const n = world();
    await expect(n.api.buildScratchMagus("S1", { ...OK, name: "Mage" })).rejects.toThrow(/zz/);
    const t = world();
    t.state.actors.push("zz Magus");
    await expect(t.api.buildScratchMagus("S1", OK)).rejects.toThrow(/already exists/);
    for (const x of [w, n, t]) { expect(x.findPackItem).not.toHaveBeenCalled(); expect(x.createActor).not.toHaveBeenCalled(); }
  });
  it(`at most ${MAGUS_MAX_PER_SCENE} per scene; the cleanup removes them`, async () => {
    const w = world();
    for (let i = 0; i < MAGUS_MAX_PER_SCENE; i += 1) await w.api.buildScratchMagus("S1", { ...OK, name: `zz M${i}` });
    await expect(w.api.buildScratchMagus("S1", { ...OK, name: "zz M9" })).rejects.toThrow(/at most 3 magi per scene; nothing created/);
    globalThis.game = { actors: { get: (id) => w.state.created.find((a) => a.id === id) } };
    await removeScratchClassActorsOnScene("S1");
    for (const a of w.state.created) expect(a.delete).toHaveBeenCalledTimes(1);
  });
  it("an unresolvable class or feature refuses and creates nothing", async () => {
    const w = world({ deps: { findPackItem: vi.fn(async (pack, slug) => (slug === "spellstrike" ? null : { uuid: `u.${slug}`, source: structuredClone(TABLE[`${pack}:${slug}`] ?? doc("feat", slug)) })) } });
    await expect(w.api.buildScratchMagus("S1", OK)).rejects.toThrow(/spellstrike.*not found.*nothing created/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
});
