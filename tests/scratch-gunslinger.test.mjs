// #4474: module.api.testing.{buildScratchGunslinger, setScratchFirearmLoaded}. Live shapes (the #4474 probe, firearm-state.mjs header, pf2e 8.7.2): the class document's `system.items` is a keyed object of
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
const weaponOf = (w, id) => w.state.created[0].items.get(id);

beforeEach(async () => {
  globalThis.game = { actors: { get: () => null } };
  await removeScratchClassActorsOnScene("S1");
});

describe("gunslingerFeatureSpecs", () => {
  const classDoc = { system: { items: CLASS_ITEMS } };
  it("the class map filtered to level <= the build level in level order; uuid to pack key and slug", () => {
    expect(gunslingerFeatureSpecs(classDoc, 1)).toEqual([{ pack: "classfeatures", slug: "gunslingers-way" }, { pack: "classfeatures", slug: "slingers-precision" }]);
    expect(gunslingerFeatureSpecs(classDoc, 4).map((s) => s.slug)).toEqual(["gunslingers-way", "slingers-precision", "stubborn"]);
    expect(gunslingerFeatureSpecs(classDoc, 20)).toHaveLength(5);
    expect(gunslingerFeatureSpecs(classDoc, 20).at(-1)).toEqual({ pack: "classfeatures", slug: "greater-weapon-specialization" }); // the uuid tail is the pack name, the entry name a display name
  });
  it("an entry that is not a compendium uuid or has no name is skipped", () => {
    expect(gunslingerFeatureSpecs({ system: { items: { x: { uuid: "Actor.z", name: "N", level: 1 }, y: { uuid: "Compendium.pf2e.classfeatures.Item.A", level: 1 } } } }, 20)).toEqual([]);
    expect(gunslingerFeatureSpecs({}, 5)).toEqual([]);
  });
});

describe("buildScratchGunslinger", () => {
  it("the class is first, features follow, one create; the Way is preset with the default and the chosen Way's uuid, keeping the pack's own selections", async () => {
    const w = world();
    await w.api.buildScratchGunslinger("S1", { ...OK, level: 3 });
    expect(w.createActor).toHaveBeenCalledTimes(1);
    expect(itemsOf(w).slice(0, 4).map((i) => i.name)).toEqual(["Gunslinger", "Gunslinger's Way", "Slinger's Precision", "Stubborn"]);
    expect(WAY_FLAG).toBe("way");
    expect(DEFAULT_WAY).toBe("pistolero");
    expect(itemsOf(w)[1].flags.pf2e.rulesSelections).toEqual({ own: 1, way: "Compendium.pf2e.classfeatures.Item.id-Way of the pistolero" });
    const s = world();
    await s.api.buildScratchGunslinger("S1", { ...OK, way: "sniper" });
    expect(itemsOf(s)[1].flags.pf2e.rulesSelections.way).toContain("Way of the sniper");
  });
  it("a loaded pistol is held and reads loaded through the production isLoadable / loadedRounds; an unloaded one reads 0", async () => {
    const w = world();
    const r = await w.api.buildScratchGunslinger("S1", { ...OK, firearms: [{ slug: "flintlock-pistol", loaded: true }, { slug: "dueling-pistol", loaded: false }] });
    expect(r.weaponIds).toHaveLength(2);
    const [a, b] = r.weaponIds.map((id) => weaponOf(w, id));
    expect(a.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(isLoadable(a)).toBe(true);
    expect(loadedRounds(a)).toBe(1);
    expect(loadedRounds(b)).toBe(0);
    expect(a.system.subitems[0]).toMatchObject({ type: "ammo", system: { quantity: 1, equipped: { carryType: "attached", handsHeld: 0 } } });
    expect(a.system.subitems[0]._id).toBeTruthy();
    expect(r.weaponIds.every((id) => isRecordedFirearm(r.actorId, id))).toBe(true);
  });
  it("a double-barrelled pistol takes 2 rounds; level defaults to the highest feat's, min 1; feats are added", async () => {
    const w = world();
    const r = await w.api.buildScratchGunslinger("S1", { ...OK, firearms: [{ slug: "double-barreled-pistol", loaded: true }], ammo: { slug: "rounds-flintlock-pistol", quantity: 2 }, feats: ["running-reload", "ricochet-stance"] });
    expect(loadedRounds(weaponOf(w, r.weaponIds[0]))).toBe(2);
    expect(w.createActor.mock.calls[0][0].system.details.level.value).toBe(10);
    expect(itemsOf(w).map((i) => i.name)).toEqual(expect.arrayContaining(["Running Reload", "Ricochet Stance"]));
    const c = world();
    await c.api.buildScratchGunslinger("S1", OK);
    expect(c.createActor.mock.calls[0][0].system.details.level.value).toBe(1);
  });
  it("a cell places the token; a two-handed firearm is held in two hands and cannot pair with another", async () => {
    const w = world();
    const r = await w.api.buildScratchGunslinger("S1", { name: "zz G", firearms: [{ slug: "flintlock-musket", loaded: false }], cell: { col: 2, row: 1 } });
    expect(r.tokenId).toBe("tok0");
    expect(weaponOf(w, r.weaponIds[0]).system.equipped.handsHeld).toBe(2);
    const x = world();
    await expect(x.api.buildScratchGunslinger("S1", { name: "zz G", firearms: [{ slug: "flintlock-musket", loaded: false }, { slug: "flintlock-pistol", loaded: false }] })).rejects.toThrow(/more than two hands.*nothing created/);
  });
  it.each([
    ["three firearms", { firearms: [1, 2, 3].map(() => ({ slug: "flintlock-pistol", loaded: false })) }, /firearms must be/],
    ["no firearms", { firearms: [] }, /firearms must be/],
    ["loaded not a boolean", { firearms: [{ slug: "flintlock-pistol", loaded: "yes" }] }, /firearms must be/],
    ["loaded without ammo", { firearms: [{ slug: "flintlock-pistol", loaded: true }], ammo: undefined }, /needs ammo/],
    ["ammo above capacity", { ammo: { slug: "rounds-flintlock-pistol", quantity: 2 } }, /at most 1 rounds/],
    ["ammo that does not fit", { ammo: { slug: "rounds-flintlock-musket", quantity: 1 } }, /not ammunition for/],
    ["a built-in firearm", { firearms: [{ slug: "hand-cannon", loaded: false }] }, /not a loadable firearm/],
    ["a non-firearm weapon", { firearms: [{ slug: "longsword", loaded: false }] }, /not a loadable firearm/],
    ["a non-weapon", { firearms: [{ slug: "spoon", loaded: false }] }, /not a weapon/],
    ["an unknown firearm", { firearms: [{ slug: "nope", loaded: false }] }, /not a weapon/],
    ["an unknown ammo", { ammo: { slug: "nope", quantity: 1 } }, /not an ammunition item/],
    ["a bad ammo quantity", { ammo: { slug: "rounds-flintlock-pistol", quantity: 0 } }, /ammo must be/],
    ["an unknown way", { way: "gunner" }, /unknown Way "gunner" \(allowed: drifter, pistolero/],
    ["a non-gunslinger feat", { feats: ["power-attack"] }, /not a gunslinger class feat \(allowed: ricochet-stance, running-reload\)/],
    ["an unknown feat", { feats: ["nope"] }, /not a gunslinger class feat/],
    ["a feat above the level", { level: 5, feats: ["ricochet-stance"] }, /level 10.*build level 5/],
    ["a feat one level above", { level: 9, feats: ["ricochet-stance"] }, /level 10.*build level 9/],
    ["level 0", { level: 0 }, /level must be/],
    ["level 21", { level: 21 }, /level must be/],
    ["a fractional level", { level: 1.5 }, /level must be/],
  ])("refuses %s and creates nothing", async (_n, over, re) => {
    const w = world();
    await expect(w.api.buildScratchGunslinger("S1", { ...OK, ...over })).rejects.toThrow(re);
    await expect(w.api.buildScratchGunslinger("S1", { ...OK, ...over })).rejects.toThrow(/nothing created/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it("the guards run first (not the GM, a name without zz) and the cap is 3", async () => {
    const g = world();
    g.deps.isGm = () => false;
    await expect(createScratchGunslingerApi(g.deps).buildScratchGunslinger("S1", OK)).rejects.toThrow(/GM only/);
    const w = world();
    await expect(w.api.buildScratchGunslinger("S1", { ...OK, name: "Gun" })).rejects.toThrow(/zz/);
    expect(w.findPackItem).not.toHaveBeenCalled();
    for (let i = 0; i < GUNSLINGER_MAX_PER_SCENE; i += 1) await w.api.buildScratchGunslinger("S1", { ...OK, name: `zz G${i}` });
    await expect(w.api.buildScratchGunslinger("S1", { ...OK, name: "zz G9" })).rejects.toThrow(/at most 3 gunslingers per scene; nothing created/);
  });
  it("an unresolvable class feature refuses and creates nothing", async () => {
    const w = world();
    w.deps.findPackItem = vi.fn(async (pack, slug) => (slug === "stubborn" ? null : { uuid: `u.${slug}`, source: structuredClone(TABLE[`${pack}:${slug}`] ?? doc("feat", slug)) }));
    await expect(createScratchGunslingerApi(w.deps).buildScratchGunslinger("S1", { ...OK, level: 3 })).rejects.toThrow(/stubborn.*not found.*nothing created/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
});

describe("setScratchFirearmLoaded", () => {
  async function built(over = {}) {
    const w = world();
    const r = await w.api.buildScratchGunslinger("S1", { ...OK, firearms: [{ slug: "flintlock-pistol", loaded: false }, { slug: "dueling-pistol", loaded: false }], ...over });
    const actor = w.state.created[0];
    actor.items.get(r.weaponIds[0]).flags = { [MODULE]: { testFixture: { sceneId: "S1" } } };
    actor.items.get(r.weaponIds[1]).flags = { [MODULE]: { testFixture: { sceneId: "S1" } } };
    return { w, r, actor };
  }
  it("loading an unloaded firearm reads loaded (1 round), reports was false; unloading reports was true; a repeat changes nothing", async () => {
    const { w, r, actor } = await built();
    const [id] = r.weaponIds;
    const weapon = actor.items.get(id);
    expect(await w.api.setScratchFirearmLoaded(r.actorId, id, true)).toEqual({ ok: true, actorId: r.actorId, weaponId: id, loaded: true, was: false });
    expect(loadedRounds(weapon)).toBe(1);
    expect(weapon.update).toHaveBeenCalledTimes(1);
    expect(await w.api.setScratchFirearmLoaded(r.actorId, id, true)).toMatchObject({ loaded: true, was: true });
    expect(weapon.update).toHaveBeenCalledTimes(1);
    expect(await w.api.setScratchFirearmLoaded(r.actorId, id, false)).toMatchObject({ loaded: false, was: true });
    expect(loadedRounds(weapon)).toBe(0);
    expect(await w.api.setScratchFirearmLoaded(r.actorId, id, false)).toMatchObject({ loaded: false, was: false });
    expect(weapon.update).toHaveBeenCalledTimes(2);
  });
  it("only that weapon changes: the other firearm and the actor's other items are deep-equal before and after", async () => {
    const { w, r, actor } = await built();
    const snap = () => JSON.stringify(Array.from(actor.items).filter((i) => i.id !== r.weaponIds[0]).map((i) => ({ id: i.id, system: i.system })));
    const before = snap();
    await w.api.setScratchFirearmLoaded(r.actorId, r.weaponIds[0], true);
    expect(snap()).toBe(before);
  });
  it("refuses a non-boolean, an unrecorded weapon or actor, a weapon that is gone, a non-scratch actor, a non-fixture weapon and not-the-GM, writing nothing", async () => {
    const { w, r, actor } = await built();
    const [id] = r.weaponIds;
    const weapon = actor.items.get(id);
    for (const bad of ["true", 1, undefined, null]) await expect(w.api.setScratchFirearmLoaded(r.actorId, id, bad)).rejects.toThrow(/loaded must be true or false.*nothing changed/);
    await expect(w.api.setScratchFirearmLoaded(r.actorId, "nope", true)).rejects.toThrow(/not built by buildScratchGunslinger.*nothing changed/);
    await expect(w.api.setScratchFirearmLoaded("other", id, true)).rejects.toThrow(/not built by/);
    actor.name = "Real Hero";
    await expect(w.api.setScratchFirearmLoaded(r.actorId, id, true)).rejects.toThrow(/not a scratch \(zz\) character/);
    actor.name = "zz Gun";
    weapon.flags = {};
    await expect(w.api.setScratchFirearmLoaded(r.actorId, id, true)).rejects.toThrow(/not a scratch fixture item/);
    weapon.flags = { [MODULE]: { testFixture: {} } };
    const off = createScratchGunslingerApi({ ...w.deps, isGm: () => false });
    await expect(off.setScratchFirearmLoaded(r.actorId, id, true)).rejects.toThrow(/GM only/);
    expect(weapon.update).not.toHaveBeenCalled();
  });
  it("a firearm built without ammo cannot be loaded and says so", async () => {
    const w = world();
    const r = await w.api.buildScratchGunslinger("S1", { name: "zz G", firearms: [{ slug: "flintlock-pistol", loaded: false }] });
    const weapon = w.state.created[0].items.get(r.weaponIds[0]);
    weapon.flags = { [MODULE]: { testFixture: {} } };
    await expect(w.api.setScratchFirearmLoaded(r.actorId, r.weaponIds[0], true)).rejects.toThrow(/built without ammo.*nothing changed/);
    expect(weapon.update).not.toHaveBeenCalled();
  });
});
