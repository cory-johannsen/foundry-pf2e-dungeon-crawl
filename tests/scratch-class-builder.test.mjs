// #4473: the shared scratch class-builder core (moved out of scratch-kineticist.mjs, #4420). Live shapes as tests/scratch-kineticist.test.mjs: a scene with flags + getFlag (scratch = { runId }), a `zz-scratch` name,
// `scene.tokens` a Collection-like, `scene.grid.size`; an actor with `items` a Collection-like, `getFlag`, `delete`; pack lookups return `{ uuid, source }`.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchClassCore, removeScratchClassActorsOnScene, PACKS } from "../scripts/scratch-class-builder.mjs";

const MODULE = "pf2e-dungeon-crawl";
const coll = (items = []) => ({ contents: items, get: (id) => items.find((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
function mkScene(over = {}) {
  const flags = { holdAi: true, scratch: { runId: "run1", createdAt: 1, actorIds: [] }, ...(over.flags ?? {}) };
  return {
    id: over.id ?? "S1", name: over.name ?? "zz-scratch run1", width: 3000, height: 2000, grid: { size: 100, distance: 5 },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: { [MODULE]: flags }, tokens: coll(over.tokens ?? []),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `tok${i}`, ...d }))),
  };
}
function world({ scenes = [mkScene()], actors = [], party = [], dropItems = 0 } = {}) {
  const state = { scenes: new Map(scenes.map((s) => [s.id, s])), actors: [...actors], created: [] };
  const createActor = vi.fn(async (data) => {
    const items = data.items.slice(0, data.items.length - dropItems).map((it, i) => ({ id: `i${i}`, ...it }));
    const actor = { id: `A${state.created.length + 1}`, name: data.name, type: data.type, flags: data.flags, items: coll(items), getFlag: (m, k) => data.flags?.[m]?.[k],
      delete: vi.fn(async () => { state.actors = state.actors.filter((a) => a !== actor); }), getTokenDocument: vi.fn(async (pos) => ({ toObject: () => ({ x: pos.x, y: pos.y }) })) };
    state.created.push(actor);
    state.actors.push(actor);
    return actor;
  });
  const findPackItem = vi.fn(async (pack, slug) => (slug === "missing" ? null : { uuid: `Compendium.pf2e.${pack}.Item.id-${slug}`, source: { name: slug, type: "feat", system: { rules: [] }, flags: { pf2e: { rulesSelections: { own: 1 } } }, _id: `id-${slug}` } }));
  const deps = { isGm: () => true, getScene: (id) => state.scenes.get(id) ?? null, partyMemberIds: () => party, actorNameTaken: (n) => state.actors.some((a) => a.name === n), findPackItem, createActor, runId: () => "run1" };
  return { state, deps, createActor, findPackItem, core: createScratchClassCore(deps) };
}
const cell = { col: 4, row: 3 };
const spec = [{ pack: "classes", slug: "magus" }, { pack: "classfeatures", slug: "spellstrike" }];
async function build(w, over = {}) {
  const scene = w.state.scenes.get("S1");
  const found = await w.core.resolveItems(over.specs ?? spec);
  const items = (over.specs ?? spec).map(({ pack, slug }) => w.core.copyItem({ source: found.get(`${pack}:${slug}`).source, uuid: found.get(`${pack}:${slug}`).uuid, sceneId: scene.id, selections: over.selections?.[slug] }));
  return w.core.buildCharacter({ scene, name: over.name ?? "zz Mage", level: 10, cell: over.cell, classKey: over.classKey ?? "magus", items });
}

beforeEach(async () => {
  globalThis.game = { actors: { get: () => null } };
  for (const id of ["S1", "S2"]) await removeScratchClassActorsOnScene(id);
});

describe("guardScene / checkName / preflight refuse before anything is created", () => {
  it.each([
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["an unknown scene", (w) => { w.state.scenes.clear(); }, /scratch/],
    ["a scene without the scratch flag", (w) => { w.state.scenes.set("S1", mkScene({ flags: { scratch: undefined } })); }, /scratch/],
    ["a scene without the zz-scratch prefix", (w) => { w.state.scenes.set("S1", mkScene({ name: "Dungeon" })); }, /scratch/],
    ["a Party member's token (by actor id)", (w) => { w.state.scenes.set("S1", mkScene({ tokens: [{ id: "t1", actorId: "pcA", actor: { type: "character" } }] })); w.deps.partyMemberIds = () => ["pcA"]; }, /Party/],
    ["a party-type actor's token", (w) => { w.state.scenes.set("S1", mkScene({ tokens: [{ id: "t1", actorId: "p", actor: { type: "party" } }] })); }, /Party/],
  ])("%s", (_n, arrange, re) => {
    const w = world();
    arrange(w);
    const core = createScratchClassCore(w.deps);
    expect(() => core.guardScene("S1", undefined, { cellRequired: false })).toThrow(/nothing created/);
    expect(() => core.guardScene("S1", undefined, { cellRequired: false })).toThrow(re);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it("a bad cell refuses; a cell inside the scene and no cell (when optional) pass", () => {
    const w = world();
    for (const bad of [{ col: 99, row: 1 }, { col: 1.5, row: 1 }, { col: 1 }, { col: -1, row: 0 }]) expect(() => w.core.guardScene("S1", bad, { cellRequired: false })).toThrow(/cell/);
    expect(() => w.core.guardScene("S1", undefined, { cellRequired: true })).toThrow(/cell/);
    expect(w.core.guardScene("S1", cell, { cellRequired: true }).id).toBe("S1");
    expect(w.core.guardScene("S1", undefined, { cellRequired: false }).id).toBe("S1");
  });
  it("a name must exist and start with zz; a taken name (even a real actor's) refuses", () => {
    const w = world({ actors: [{ name: "zz Taken" }] });
    expect(() => w.core.checkName(undefined)).toThrow(/name is required/);
    expect(() => w.core.checkName("")).toThrow(/name is required/);
    expect(() => w.core.checkName("Mage")).toThrow(/zz/);
    expect(() => w.core.checkName("zz Mage")).not.toThrow();
    expect(() => w.core.preflight({ scene: mkScene(), name: "zz Taken", classKey: "magus", cap: 3, label: "magi" })).toThrow(/already exists/);
  });
  it("an unresolvable pack item refuses with its pack and slug and creates nothing", async () => {
    const w = world();
    await expect(w.core.resolveItems([{ pack: "classes", slug: "magus" }, { pack: "feats", slug: "missing" }])).rejects.toThrow(/feats pack item "missing" was not found.*nothing created/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
});

describe("the per-scene cap is per class", () => {
  it("a class at its cap refuses with its own label; another class on the same scene is unaffected", async () => {
    const w = world();
    for (let i = 0; i < 2; i += 1) await build(w, { name: `zz M${i}` });
    expect(() => w.core.preflight({ scene: w.state.scenes.get("S1"), name: "zz New", classKey: "magus", cap: 2, label: "magi" })).toThrow(/at most 2 magi per scene; nothing created/);
    expect(() => w.core.preflight({ scene: w.state.scenes.get("S1"), name: "zz New", classKey: "kineticist", cap: 2, label: "kineticists" })).not.toThrow();
  });
});

describe("buildCharacter makes one actor in one create call", () => {
  it("one Actor.create holds every item with _id dropped, the testFixture flag, core.sourceId and _stats.compendiumSource", async () => {
    const w = world();
    const r = await build(w, { cell });
    expect(w.createActor).toHaveBeenCalledTimes(1);
    const data = w.createActor.mock.calls[0][0];
    expect(data.type).toBe("character");
    expect(data.name).toBe("zz Mage");
    expect(data.flags[MODULE].zzScratch).toBe("run1");
    expect(data.items.map((i) => i.name)).toEqual(["magus", "spellstrike"]);
    for (const it of data.items) {
      expect(it._id).toBeUndefined();
      expect(it.flags[MODULE].testFixture).toEqual({ sceneId: "S1" });
      expect(it.flags.core.sourceId).toBe(it._stats.compendiumSource);
    }
    expect(r).toEqual({ actorId: "A1", tokenId: "tok0" });
  });
  it("selections merge into rulesSelections without replacing the copy's own flags", async () => {
    const w = world();
    await build(w, { selections: { magus: { hybridStudy: "x" } } });
    expect(w.createActor.mock.calls[0][0].items[0].flags.pf2e.rulesSelections).toEqual({ own: 1, hybridStudy: "x" });
    expect(w.createActor.mock.calls[0][0].items[1].flags.pf2e.rulesSelections).toEqual({ own: 1 });
  });
  it("copyItem never mutates the pack source", () => {
    const w = world();
    const source = { _id: "k", name: "n", flags: {} };
    w.core.copyItem({ source, uuid: "u", sceneId: "S1", selections: { a: 1 } });
    expect(source).toEqual({ _id: "k", name: "n", flags: {} });
  });
  it("a throwing createActor refuses; a dropped item deletes the half-built actor and refuses; a failed token deletes it too", async () => {
    const t = world();
    t.deps.createActor = vi.fn(async () => { throw new Error("boom"); });
    await expect(build({ ...t, core: createScratchClassCore(t.deps) })).rejects.toThrow(/creating the actor failed: boom.*nothing created/);
    const d = world({ dropItems: 1 });
    await expect(build(d)).rejects.toThrow(/dropped 1 of 2 items.*nothing created/);
    expect(d.state.created[0].delete).toHaveBeenCalledTimes(1);
    const k = world();
    k.state.scenes.get("S1").createEmbeddedDocuments = vi.fn(async () => { throw new Error("no room"); });
    await expect(build(k, { cell })).rejects.toThrow(/placing the token failed: no room.*nothing created/);
    expect(k.state.created[0].delete).toHaveBeenCalledTimes(1);
    const n = world();
    n.state.scenes.get("S1").createEmbeddedDocuments = vi.fn(async () => []);
    await expect(build(n, { cell })).rejects.toThrow(/token was not created/);
    expect(n.state.created[0].delete).toHaveBeenCalledTimes(1);
  });
  it("no cell: no token; a failed undo is only warned", async () => {
    const w = world({ dropItems: 1 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(build(w)).rejects.toThrow(/dropped/);
    expect(w.state.scenes.get("S1").createEmbeddedDocuments).not.toHaveBeenCalled();
    const ok = world();
    expect((await build(ok)).tokenId).toBeNull();
  });
});

describe("removeScratchClassActorsOnScene (the shared cleanup)", () => {
  const install = (w, flagOf = (a) => a.getFlag(MODULE, "zzScratch")) => {
    globalThis.game = { actors: { get: (id) => { const a = w.state.created.find((x) => x.id === id); return a ? { ...a, getFlag: (m, k) => (k === "zzScratch" ? flagOf(a) : undefined), delete: a.delete, name: a.name } : null; } } };
  };
  it("deletes every class's characters on the scene; another scene's records are left", async () => {
    const w = world({ scenes: [mkScene(), mkScene({ id: "S2" })] });
    const a = await build(w, { name: "zz A", classKey: "magus" });
    await build(w, { name: "zz B", classKey: "kineticist" });
    install(w);
    await removeScratchClassActorsOnScene("S1");
    expect(w.state.created[0].delete).toHaveBeenCalledTimes(1);
    expect(w.state.created[1].delete).toHaveBeenCalledTimes(1);
    expect(a.actorId).toBe("A1");
  });
  it("leaves an actor whose zzScratch flag is empty or not a string, or that was renamed away from zz; a throwing delete does not stop the rest", async () => {
    const w = world();
    await build(w, { name: "zz A" });
    await build(w, { name: "zz B" });
    await build(w, { name: "zz C" });
    w.state.created[0].name = "Real Hero";
    w.state.created[1].delete = vi.fn(async () => { throw new Error("gone"); });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    install(w, (a) => (a === w.state.created[2] ? "" : "run1"));
    await removeScratchClassActorsOnScene("S1");
    expect(w.state.created[0].delete).not.toHaveBeenCalled(); // renamed away
    expect(w.state.created[1].delete).toHaveBeenCalledTimes(1); // threw, logged
    expect(w.state.created[2].delete).not.toHaveBeenCalled(); // empty flag
  });
  it("a second cleanup finds nothing (the record is forgotten)", async () => {
    const w = world();
    await build(w);
    install(w);
    await removeScratchClassActorsOnScene("S1");
    await removeScratchClassActorsOnScene("S1");
    expect(w.state.created[0].delete).toHaveBeenCalledTimes(1);
  });
});

describe("PACKS", () => {
  it("keeps the kineticist's keys and adds equipment and spells", () => {
    expect(PACKS.classes).toBe("pf2e.classes");
    expect(PACKS.feats).toBe("pf2e.feats-srd");
    expect(PACKS.equipment).toBe("pf2e.equipment-srd");
    expect(PACKS.spells).toBe("pf2e.spells-srd");
  });
});
