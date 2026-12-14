import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { sweepMundaneItems, registerMundaneItemHooks } from "../scripts/mundane-item-restore.mjs";

// #2334: a stripped item gets its `magical` trait back exactly once: on world time (+6 s), on the combat's round change,
// or when the combat is deleted, whichever comes first; the active GM only.
const MID = "pf2e-dungeon-crawl";
const FLAG = "mundaneItem";
const ORIG = ["necromancy", "magical", "invested"]; // deliberately not sorted: the restore must keep the recorded order

/** A stripped item. Live shape: a document with getFlag and update(patch) (the patch's flag path and trait array). */
function stripped(id, { at = 106, original = ORIG, live = true, magicalNow = false } = {}) {
  const state = { traits: magicalNow ? [...original] : original.filter((t) => t !== "magical"), flag: { originalTraits: original, restoreAtWorldTime: at } };
  const item = {
    id, name: id, state,
    get traits() { return new Set(state.traits); },
    get system() { return { traits: { value: state.traits } }; },
    update: vi.fn(async (patch) => {
      if ("system.traits.value" in patch) state.traits = patch["system.traits.value"];
      if (`flags.${MID}.-=${FLAG}` in patch) state.flag = undefined;
    }),
  };
  if (live) item.getFlag = (m, k) => (m === MID && k === FLAG ? state.flag : undefined);
  else Object.defineProperty(item, "flags", { get: () => ({ [MID]: state.flag ? { [FLAG]: state.flag } : {} }) });
  return item;
}
class Coll extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return Array.from(this.values()); }
}
const holder = (id, items, { asColl = false, type = "loot" } = {}) => ({ id, actor: { type, items: asColl ? new Coll(items) : items } });
const sceneOf = (tokens) => ({ id: "s1", tokens });

describe("sweepMundaneItems", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("restores an item whose time has come: originalTraits written back exactly, flag removed", async () => {
    const it = stripped("a");
    expect(await sweepMundaneItems([sceneOf([holder("t", [it])])], 106)).toBe(1);
    expect(it.update).toHaveBeenCalledWith({ "system.traits.value": ORIG, [`flags.${MID}.-=${FLAG}`]: null });
    expect(it.state.traits).toEqual(ORIG);
    expect(it.state.flag).toBeUndefined();
  });
  it("leaves one that is not yet due, and an item with no flag", async () => {
    const due = stripped("later", { at: 107 });
    const plain = { id: "p", update: vi.fn(), getFlag: () => undefined };
    expect(await sweepMundaneItems([sceneOf([holder("t", [due, plain])])], 106)).toBe(0);
    expect(due.update).not.toHaveBeenCalled();
    expect(plain.update).not.toHaveBeenCalled();
  });
  it("force restores every flagged item whatever its time (the round change and deleteCombat path)", async () => {
    const it = stripped("far", { at: 99999 });
    expect(await sweepMundaneItems([sceneOf([holder("t", [it])])], 0, { force: true })).toBe(1);
    expect(it.state.traits).toEqual(ORIG);
  });
  it("a second sweep restores nothing: no double write", async () => {
    const it = stripped("a");
    const scenes = [sceneOf([holder("t", [it])])];
    await sweepMundaneItems(scenes, 200);
    expect(await sweepMundaneItems(scenes, 200)).toBe(0);
    expect(await sweepMundaneItems(scenes, 200, { force: true })).toBe(0);
    expect(it.update).toHaveBeenCalledTimes(1);
  });
  it("an item a GM already restored by hand (trait back, flag gone) is never written again", async () => {
    const it = stripped("hand", { magicalNow: true });
    it.state.flag = undefined;
    expect(await sweepMundaneItems([sceneOf([holder("t", [it])])], 500, { force: true })).toBe(0);
    expect(it.update).not.toHaveBeenCalled();
  });
  it("a GM who put the trait back by hand but left the flag only has the flag cleared (the trait is not rewritten)", async () => {
    const it = stripped("half", { magicalNow: true });
    expect(await sweepMundaneItems([sceneOf([holder("t", [it])])], 500)).toBe(1);
    expect(it.update).toHaveBeenCalledWith({ [`flags.${MID}.-=${FLAG}`]: null });
  });
  it("reads a plain flags object (no getFlag), a Collection of items and any actor type on the scene", async () => {
    const plain = stripped("plain", { live: false });
    const inColl = stripped("coll");
    const onPc = stripped("pc");
    const n = await sweepMundaneItems([sceneOf([holder("a", [plain]), holder("b", [inColl], { asColl: true }), holder("c", [onPc], { type: "character" })])], 106);
    expect(n).toBe(3);
    expect([plain, inColl, onPc].every((i) => i.state.traits.includes("magical"))).toBe(true);
  });
  it("an item picked up by a character that is only a world actor is restored through the `actors` option", async () => {
    const it = stripped("held");
    const n = await sweepMundaneItems([sceneOf([])], 106, { actors: [{ type: "character", items: [it] }] });
    expect(n).toBe(1);
  });
  it("a deleted item or token does not throw the sweep, and the others are still restored", async () => {
    const good = stripped("good");
    const gone = stripped("gone");
    gone.update = vi.fn(async () => { throw new Error("does not exist"); });
    const same = stripped("same-actor");
    const tokens = [holder("a", [gone, same]), { id: "no-actor", actor: null }, null, { id: "t", get actor() { throw new Error("boom"); } }, holder("b", [good])];
    await expect(sweepMundaneItems([sceneOf(tokens), null], 106)).resolves.toBe(2);
    expect(good.state.traits).toEqual(ORIG);
    expect(same.state.traits).toEqual(ORIG); // the item after the failing one on the same actor is still restored
  });
  it("a flag with no recorded originals only clears the flag (nothing to write back)", async () => {
    const it = stripped("odd");
    it.state.flag = { restoreAtWorldTime: 1 };
    expect(await sweepMundaneItems([sceneOf([holder("t", [it])])], 106)).toBe(0);
    expect(it.update).not.toHaveBeenCalledWith(expect.objectContaining({ "system.traits.value": expect.anything() }));
  });
});

describe("registerMundaneItemHooks", () => {
  function setup({ gm = true, at = 106 } = {}) {
    const handlers = {};
    const Hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
    const it = stripped("a", { at });
    const sc = sceneOf([holder("t", [it])]);
    registerMundaneItemHooks(Hooks, () => gm, { scenes: () => [sc], actors: () => [], worldTime: () => 100 });
    return { handlers, it, sc };
  }
  it("registers updateWorldTime, updateCombat and deleteCombat", () => {
    expect(Object.keys(setup().handlers).sort()).toEqual(["deleteCombat", "updateCombat", "updateWorldTime"]);
  });
  it("updateWorldTime restores at the new time and not before", async () => {
    const { handlers, it } = setup();
    await handlers.updateWorldTime(105, 1);
    expect(it.state.traits).not.toContain("magical");
    await handlers.updateWorldTime(106, 1);
    expect(it.state.traits).toEqual(ORIG);
  });
  it("updateCombat restores on a round change only (a turn change or other update does not)", async () => {
    const { handlers, it, sc } = setup({ at: 99999 });
    await handlers.updateCombat({ scene: sc }, { turn: 2 });
    await handlers.updateCombat({ scene: sc }, { flags: {} });
    await handlers.updateCombat({ scene: sc }, undefined);
    expect(it.update).not.toHaveBeenCalled();
    await handlers.updateCombat({ scene: sc }, { round: 4 });
    expect(it.state.traits).toEqual(ORIG);
  });
  it("deleteCombat restores every flagged item on the combat's scene", async () => {
    const { handlers, it, sc } = setup({ at: 99999 });
    await handlers.deleteCombat({ scene: sc });
    expect(it.state.traits).toEqual(ORIG);
  });
  it("each trigger restores exactly once: world time then round change then deleteCombat writes once", async () => {
    const { handlers, it, sc } = setup();
    await handlers.updateWorldTime(106, 1);
    await handlers.updateCombat({ scene: sc }, { round: 4 });
    await handlers.deleteCombat({ scene: sc });
    expect(it.update).toHaveBeenCalledTimes(1);
  });
  it("a round change first, then the clock: still once", async () => {
    const { handlers, it, sc } = setup();
    await handlers.updateCombat({ scene: sc }, { round: 4 });
    await handlers.updateWorldTime(106, 1);
    expect(it.update).toHaveBeenCalledTimes(1);
  });
  // written after the code (mutation survivor): the hooks hand the world actors to the sweep on every trigger
  it("each trigger also restores an item held by a world actor (picked up in the meantime)", async () => {
    for (const fire of [(h, sc) => h.updateWorldTime(106, 1), (h, sc) => h.updateCombat({ scene: sc }, { round: 4 }), (h, sc) => h.deleteCombat({ scene: sc })]) {
      const handlers = {};
      const Hooks = { on: vi.fn((name, fn) => { handlers[name] = fn; }) };
      const held = stripped("held");
      registerMundaneItemHooks(Hooks, () => true, { scenes: () => [sceneOf([])], actors: () => [{ type: "character", items: [held] }], worldTime: () => 106 });
      await fire(handlers, sceneOf([]));
      expect(held.state.traits).toEqual(ORIG);
    }
  });
  it("a client that is not the active GM does nothing on any trigger", async () => {
    const { handlers, it, sc } = setup({ gm: false });
    await handlers.updateWorldTime(500, 1);
    await handlers.updateCombat({ scene: sc }, { round: 4 });
    await handlers.deleteCombat({ scene: sc });
    expect(it.update).not.toHaveBeenCalled();
  });
});

describe("module wiring (#2334)", () => {
  it("module.mjs imports and registers the mundane-item hooks once", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/import \{ registerMundaneItemHooks \} from "\.\/mundane-item-restore\.mjs";/g)).toHaveLength(1);
    expect(src.match(/registerMundaneItemHooks\(Hooks/g)).toHaveLength(1);
  });
});
