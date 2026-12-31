// #4474 (spareAmmo): the same fixtures as tests/scratch-gunslinger.test.mjs. Live shapes (the #4474 probe, firearm-state.mjs header, pf2e 8.7.2): the class document's `system.items` is a keyed object of
// { uuid, name, level } with name-based uuids; a pack firearm has `system.ammo` { baseType, builtIn, capacity }, `system.usage.value` "held-in-one-hand" and NO subitems; a loaded firearm holds ammo items in
// `system.subitems` (read back as `weapon.subitems`, a Collection of items with `quantity`); a pack ammunition item is type "ammo" with `system.baseItem` and `system.quantity`.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchGunslingerApi, gunslingerFeatureSpecs, isRecordedFirearm, WAYS, DEFAULT_WAY, WAY_FLAG, GUNSLINGER_MAX_PER_SCENE } from "../scripts/scratch-gunslinger.mjs";
import { removeScratchClassActorsOnScene } from "../scripts/scratch-class-builder.mjs";
import { isLoadable, loadedRounds } from "../scripts/firearm-state.mjs";

const MODULE = "pf2e-dungeon-crawl";
const coll = (items = []) => ({ contents: items, get: (id) => items.find((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
const scene = () => {
  const flags = { holdAi: true, scratch: { runId: "run1", createdAt: 1, actorIds: [] } };
  return { id: "S1", name: "zz-scratch run1", width: 3000, height: 2000, grid: { size: 100, distance: 5 }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: { [MODULE]: flags }, tokens: coll([]),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `tok${i}`, ...d }))) };
};
const CLASS_ITEMS = {
  a: { uuid: "Compendium.pf2e.classfeatures.Item.Gunslinger's Way", name: "Gunslinger's Way", level: 1 },
  b: { uuid: "Compendium.pf2e.classfeatures.Item.Slinger's Precision", name: "Slinger's Precision", level: 1 },
  c: { uuid: "Compendium.pf2e.classfeatures.Item.Stubborn", name: "Stubborn", level: 3 },
  d: { uuid: "Compendium.pf2e.classfeatures.Item.Advanced Deed", name: "Advanced Deed", level: 9 },
  e: { uuid: "Compendium.pf2e.classfeatures.Item.Greater Weapon Specialization", name: "Greater Weapon Specialization (Level 15)", level: 15 },
};
const doc = (type, name, system = {}, extra = {}) => ({ _id: `id-${name}`, name, type, system: { rules: [], traits: { value: [] }, ...system }, flags: {}, ...extra });
const firearm = (name, system) => doc("weapon", name, { group: "firearm", usage: { value: "held-in-one-hand" }, ammo: { baseType: "rounds-flintlock-pistol", builtIn: false, capacity: 1 }, reload: { value: "1" }, ...system });
const TABLE = {
  "classes:gunslinger": doc("class", "Gunslinger", { items: CLASS_ITEMS }),
  "classfeatures:gunslingers-way": doc("feat", "Gunslinger's Way", {}, { flags: { pf2e: { rulesSelections: { own: 1 } } } }), "classfeatures:slingers-precision": doc("feat", "Slinger's Precision"),
  "classfeatures:stubborn": doc("feat", "Stubborn"), "classfeatures:advanced-deed": doc("feat", "Advanced Deed"), "classfeatures:greater-weapon-specialization": doc("feat", "Greater Weapon Specialization"),
  ...Object.fromEntries(WAYS.map((w) => [`classfeatures:way-of-the-${w}`, doc("feat", `Way of the ${w}`)])),
  "feats:running-reload": doc("feat", "Running Reload", { category: "class", level: { value: 2 }, traits: { value: ["gunslinger"] } }),
  "feats:ricochet-stance": doc("feat", "Ricochet Stance", { category: "class", level: { value: 10 }, traits: { value: ["gunslinger"] } }),
  "feats:power-attack": doc("feat", "Power Attack", { category: "class", level: { value: 1 }, traits: { value: ["fighter"] } }),
  "equipment:flintlock-pistol": firearm("Flintlock Pistol"), "equipment:dueling-pistol": firearm("Dueling Pistol"),
  "equipment:flintlock-musket": firearm("Flintlock Musket", { usage: { value: "held-in-two-hands" }, ammo: { baseType: "rounds-flintlock-musket", builtIn: false, capacity: 1 } }),
  "equipment:double-barreled-pistol": firearm("Double-Barreled Pistol", { ammo: { baseType: "rounds-flintlock-pistol", builtIn: false, capacity: 2 } }),
  "equipment:hand-cannon": firearm("Hand Cannon", { ammo: { baseType: "rounds-hand-cannon", builtIn: true, capacity: 1 } }),
  "equipment:longsword": doc("weapon", "Longsword", { group: "sword", usage: { value: "held-in-one-hand" }, ammo: null }),
  "equipment:rounds-flintlock-pistol": doc("ammo", "Rounds (Flintlock Pistol)", { baseItem: "rounds-flintlock-pistol", quantity: 10, uses: { value: 1, max: 1, autoDestroy: true } }),
  "equipment:rounds-flintlock-musket": doc("ammo", "Rounds (Flintlock Musket)", { baseItem: "rounds-flintlock-musket", quantity: 10 }),
  "equipment:spoon": doc("equipment", "Spoon"),
};

function world() {
  const state = { scene: scene(), created: [] };
  const findPackItem = vi.fn(async (pack, slug) => { const s = TABLE[`${pack}:${slug}`]; return s ? { uuid: `Compendium.pf2e.${pack}.Item.${s._id}`, source: structuredClone(s) } : null; });
  const createActor = vi.fn(async (data) => {
    const items = data.items.map((it, i) => {
      const item = { id: it._id ?? `i${i}`, ...structuredClone(it) };
      if (item.type === "weapon") {
        item.update = vi.fn(async (patch) => { item.system.subitems = structuredClone(patch["system.subitems"]); });
        Object.defineProperty(item, "subitems", { get: () => coll((item.system.subitems ?? []).map((s) => ({ ...s, id: s._id, quantity: s.system.quantity }))), configurable: true });
      }
      return item;
    });
    const actor = { id: `A${state.created.length + 1}`, name: data.name, flags: data.flags, items: coll(items), getFlag: (m, k) => data.flags?.[m]?.[k], delete: vi.fn(async () => {}),
      getTokenDocument: vi.fn(async (pos) => ({ toObject: () => ({ x: pos.x, y: pos.y }) })) };
    state.created.push(actor);
    return actor;
  });
  let n = 0;
  const deps = { isGm: () => true, getScene: (id) => (id === state.scene.id ? state.scene : null), partyMemberIds: () => [], actorNameTaken: () => false, findPackItem, createActor, runId: () => "run1",
    gunslingerFeatSlugs: async () => ["ricochet-stance", "running-reload"], randomId: () => `rid${++n}`, getActor: (id) => state.created.find((a) => a.id === id) ?? null };
  return { state, deps, createActor, findPackItem, api: createScratchGunslingerApi(deps) };
}

const itemsOf = (w) => w.createActor.mock.calls[0][0].items;
const OK = { name: "zz Gun", firearms: [{ slug: "flintlock-pistol", loaded: true }], ammo: { slug: "rounds-flintlock-pistol", quantity: 1 } };

beforeEach(async () => {
  globalThis.game = { actors: { get: () => null } };
  await removeScratchClassActorsOnScene("S1");
});

// LIVE shape (firearm-state.mjs findReloadAmmo): Reload needs an item in actor.itemTypes.ammo with quantity > 0, not stowed (no container), that isAmmoFor the pistol (baseItem = the pistol's
// ammo.baseType); the ammo attached to the pistol as a SUBITEM is a different thing and is never in itemTypes.ammo. Live check on 0.134.822: nothing in the inventory, so Reload was not offered.
describe("spareAmmo: an inventory stack for Reload", () => {
  const inventoryAmmo = (w) => itemsOf(w).filter((i) => i.type === "ammo");
  it("by default (no spareAmmo) the build has NO inventory ammo item (unchanged)", async () => {
    const w = world();
    await w.api.buildScratchGunslinger("S1", OK);
    expect(inventoryAmmo(w)).toEqual([]);
  });
  it("one stack when asked: type ammo, the requested quantity, worn (not stowed, no container), the pistol's ammo base type, flagged and without the pack _id", async () => {
    const w = world();
    await w.api.buildScratchGunslinger("S1", { ...OK, spareAmmo: { slug: "rounds-flintlock-pistol", quantity: 5 } });
    const stacks = inventoryAmmo(w);
    expect(stacks).toHaveLength(1);
    expect(stacks[0].system.quantity).toBe(5);
    expect(stacks[0].system.baseItem).toBe("rounds-flintlock-pistol");
    expect(stacks[0].system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
    expect(stacks[0].system.containerId ?? null).toBeNull();
    expect(stacks[0]._id).toBeUndefined();
    expect(stacks[0].flags[MODULE].testFixture).toBeTruthy();
  });
  it("it is separate from the attached subitem: the loaded pistol still carries its own ammo, the stack is a top-level item", async () => {
    const w = world();
    await w.api.buildScratchGunslinger("S1", { ...OK, spareAmmo: { slug: "rounds-flintlock-pistol", quantity: 3 } });
    const pistol = itemsOf(w).find((i) => i.type === "weapon");
    expect(pistol.system.subitems).toHaveLength(1);
    expect(pistol.system.subitems[0].system.quantity).toBe(1);
    expect(inventoryAmmo(w)[0].system.quantity).toBe(3);
  });
  it("works for a build with an UNLOADED pistol and no `ammo` option at all (the Reload recipe)", async () => {
    const w = world();
    await w.api.buildScratchGunslinger("S1", { name: "zz Gun", firearms: [{ slug: "flintlock-pistol", loaded: false }], spareAmmo: { slug: "rounds-flintlock-pistol", quantity: 2 } });
    expect(inventoryAmmo(w)).toHaveLength(1);
    expect(itemsOf(w).find((i) => i.type === "weapon").system.subitems).toEqual([]);
  });
  const refusals = [
    ["a quantity that is not a whole number of at least 1", { slug: "rounds-flintlock-pistol", quantity: 0 }, /spareAmmo must be/],
    ["a fractional quantity", { slug: "rounds-flintlock-pistol", quantity: 1.5 }, /spareAmmo must be/],
    ["a quantity above the cap", { slug: "rounds-flintlock-pistol", quantity: 1000 }, /at most/],
    ["no slug", { quantity: 2 }, /spareAmmo must be/],
    ["an item that is not ammunition", { slug: "spoon", quantity: 2 }, /not an ammunition item/],
    ["ammunition none of the built firearms takes", { slug: "rounds-flintlock-musket", quantity: 2 }, /is not ammunition for any/],
    ["an unknown slug", { slug: "nope", quantity: 2 }, /not an ammunition item/],
  ];
  for (const [label, spareAmmo, re] of refusals) {
    it(`refuses ${label}, creating nothing`, async () => {
      const w = world();
      await expect(w.api.buildScratchGunslinger("S1", { ...OK, spareAmmo })).rejects.toThrow(re);
      await expect(w.api.buildScratchGunslinger("S1", { ...OK, spareAmmo })).rejects.toThrow(/nothing created/);
      expect(w.createActor).not.toHaveBeenCalled();
    });
  }
});

