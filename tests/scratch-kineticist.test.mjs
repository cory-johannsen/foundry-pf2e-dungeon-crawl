// #4420: module.api.testing.{buildScratchKineticist, placeScratchFire}. Live shapes: a scene with flags + getFlag (scratch = { runId, createdAt, actorIds }), a `zz-scratch` name,
// `scene.tokens` a Collection-like (`contents`, `get`), `scene.grid.size`, `scene.dimensions.sceneRect`; an actor with `items` a Collection-like, `getFlag`, `delete`;
// pack lookups return `{ uuid, source }` (the pack document's `toObject()` plus its uuid). Strategy B (the verifier's probe on #4420): ONE Actor.create with every item; the class's grants do not run.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchKineticistApi, removeScratchKineticistsOnScene, KINETICIST_ITEMS, MAX_BUILDS_PER_SCENE } from "../scripts/scratch-kineticist.mjs";

const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const coll = (items = []) => ({ contents: items, get: (id) => items.find((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
function mkScene(over = {}) {
  const flags = { holdAi: true, scratch: { runId: "run1", createdAt: 1, actorIds: [] }, ...(over.flags ?? {}) };
  return {
    id: over.id ?? "S1", name: over.name ?? "zz-scratch run1", width: 3000, height: 2000, grid: { size: G, distance: 5 }, dimensions: { sceneRect: { x: 0, y: 0, width: 3000, height: 2000 } },
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: { [MODULE]: flags }, tokens: coll(over.tokens ?? []),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `tok${i}`, ...d }))),
  };
}
const packSource = (pack, slug, extra = {}) => ({ name: slug, type: "feat", system: { rules: [], description: { value: "x" } }, flags: {}, _id: `id-${slug}`, ...extra });

function world({ scenes = [mkScene()], actors = [], party = [] } = {}) {
  const state = { scenes: new Map(scenes.map((s) => [s.id, s])), actors: [...actors], created: [], deleted: [] };
  const findPackItem = vi.fn(async (pack, slug) => ({ uuid: `Compendium.pf2e.${pack}.Item.id-${slug}`, source: structuredClone(packSource(pack, slug)) }));
  const createActor = vi.fn(async (data) => {
    const actor = { id: `A${state.created.length + 1}`, name: data.name, type: data.type, flags: data.flags, items: coll(data.items.map((it, i) => ({ id: `i${i}`, ...it }))), getFlag: (m, k) => data.flags?.[m]?.[k], delete: vi.fn(async () => { state.deleted.push(data.name); }), getTokenDocument: vi.fn(async (pos) => ({ toObject: () => ({ name: data.name, ...pos }) })) };
    state.created.push(actor);
    state.actors.push(actor);
    return actor;
  });
  const registerFire = vi.fn(async (_scene, src) => ({ id: "spell:f1", ...src }));
  const deps = {
    isGm: () => true, getScene: (id) => state.scenes.get(id) ?? null, partyMemberIds: () => party, actorNameTaken: (n) => state.actors.some((a) => a.name === n),
    findPackItem, createActor, registerFire, runId: () => "run1",
  };
  return { state, deps, findPackItem, createActor, registerFire, api: createScratchKineticistApi(deps) };
}
const cell = { col: 4, row: 3 };

beforeEach(async () => {
  globalThis.game = { settings: { set: vi.fn(async () => { throw new Error("settings must not be written"); }) }, actors: { get: () => null } };
  for (const id of ["S1", "S2"]) await removeScratchKineticistsOnScene(id); // the records are module-level: forget the last test's
});

describe("guards refuse before anything is created (both hooks)", () => {
  const cases = [
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["an unknown scene", (w) => { w.state.scenes.clear(); }, /scratch/],
    ["a scene without the scratch flag", (w) => { w.state.scenes.set("S1", mkScene({ flags: { scratch: undefined } })); }, /scratch/],
    ["a scene without the zz-scratch prefix", (w) => { w.state.scenes.set("S1", mkScene({ name: "Dungeon" })); }, /scratch/],
    ["a Party member's token on the scene (by actor id)", (w) => { w.state.scenes.set("S1", mkScene({ tokens: [{ id: "t1", actorId: "pcA", actor: { type: "character" } }] })); w.deps.partyMemberIds = () => ["pcA"]; }, /Party/],
    ["a party-type actor's token on the scene", (w) => { w.state.scenes.set("S1", mkScene({ tokens: [{ id: "t1", actorId: "p", actor: { type: "party" } }] })); }, /Party/],
    ["a cell outside the scene", () => {}, /cell/, { cell: { col: 99, row: 1 } }],
    ["a non-integer cell", () => {}, /cell/, { cell: { col: 1.5, row: 1 } }],
    ["a cell missing its row", () => {}, /cell/, { cell: { col: 1 } }],
  ];
  for (const [name, arrange, re, opts] of cases) {
    it(`${name}`, async () => {
      const w = world();
      arrange(w);
      const api = createScratchKineticistApi(w.deps);
      await expect(api.buildScratchKineticist("S1", { name: "zz Kine", ...(opts ?? {}) })).rejects.toThrow(/nothing created/);
      await expect(api.buildScratchKineticist("S1", { name: "zz Kine", ...(opts ?? {}) })).rejects.toThrow(re);
      await expect(api.placeScratchFire("S1", { cell: opts?.cell ?? cell })).rejects.toThrow(/nothing created/);
      expect(w.createActor).not.toHaveBeenCalled();
      expect(w.registerFire).not.toHaveBeenCalled();
      expect(globalThis.game.settings.set).not.toHaveBeenCalled();
    });
  }
  it.each([
    ["a name not starting zz", { name: "Kine" }, /zz/],
    ["no name", {}, /name/],
    ["level 13", { name: "zz K", level: 13 }, /level/],
    ["level 21", { name: "zz K", level: 21 }, /level/],
    ["level 14.5", { name: "zz K", level: 14.5 }, /level/],
    ["a string level", { name: "zz K", level: "14" }, /level/],
  ])("the build refuses %s", async (_n, opts, re) => {
    const w = world();
    await expect(w.api.buildScratchKineticist("S1", opts)).rejects.toThrow(re);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it("an existing actor of that name, even a real actor's, refuses", async () => {
    const w = world({ actors: [{ id: "real", name: "zz Kine" }] });
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kine" })).rejects.toThrow(/exists/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it(`the ${MAX_BUILDS_PER_SCENE + 1}th build on one scene refuses`, async () => {
    const w = world();
    for (let i = 0; i < MAX_BUILDS_PER_SCENE; i++) await w.api.buildScratchKineticist("S1", { name: `zz K${i}` });
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kfour" })).rejects.toThrow(/at most/);
    expect(w.createActor).toHaveBeenCalledTimes(MAX_BUILDS_PER_SCENE);
  });
});

describe("placeScratchFire", () => {
  it("registers a magical spell fire at the cell's top-left pixel, once, and never a token", async () => {
    const w = world();
    const r = await w.api.placeScratchFire("S1", { cell });
    expect(w.registerFire).toHaveBeenCalledTimes(1);
    expect(w.registerFire).toHaveBeenCalledWith(expect.objectContaining({ id: "S1" }), { position: { x: 4 * G, y: 3 * G }, magical: true });
    expect(r).toMatchObject({ ok: true, sourceId: "spell:f1", cell });
    expect(w.state.scenes.get("S1").createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("buildScratchKineticist (strategy B: ONE Actor.create with every item)", () => {
  it("creates one character named as asked, level 14 by default, flagged zzScratch with the run id, with every item in the table", async () => {
    const w = world();
    const r = await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    expect(w.createActor).toHaveBeenCalledTimes(1);
    const data = w.createActor.mock.calls[0][0];
    expect(data).toMatchObject({ name: "zz Kine", type: "character" });
    expect(data.system.details.level.value).toBe(14);
    expect(data.flags[MODULE].zzScratch).toBe("run1");
    expect(data.items).toHaveLength(KINETICIST_ITEMS.length);
    expect(r).toEqual({ actorId: "A1", tokenId: null });
  });
  it("the class is created in the SAME call as its features and never alone (a lone class would grant and open dialogs)", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    const data = w.createActor.mock.calls[0][0];
    expect(data.items.length).toBeGreaterThan(1);
    expect(KINETICIST_ITEMS[0]).toMatchObject({ pack: "classes", slug: "kineticist" });
  });
  it("every item is a pack copy: no _id, flagged testFixture with the scene id, compendiumSource set to its uuid", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    for (const it of w.createActor.mock.calls[0][0].items) {
      expect(it._id).toBeUndefined();
      expect(it.flags[MODULE].testFixture).toEqual({ sceneId: "S1" });
      expect(it._stats.compendiumSource).toMatch(/^Compendium\.pf2e\./);
      expect(it.flags.core?.sourceId).toBe(it._stats.compendiumSource);
    }
  });
  it("the Kinetic Gate carries the preset selections: single gate and the Fire Gate's uuid as elementOne (the probe's flag names); the aura effect its radius", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    const items = w.createActor.mock.calls[0][0].items;
    const gate = items.find((i) => i.name === "kinetic-gate");
    expect(gate.flags.pf2e.rulesSelections).toEqual({ kineticGate: "single-gate", elementOne: "Compendium.pf2e.classfeatures.Item.id-fire-gate" });
    const aura = items.find((i) => i.name === "effect-kinetic-aura");
    expect(aura.flags.pf2e.rulesSelections.auraRadius).toBe(10);
  });
  it("a pack copy's own flags survive the preset (merged, not replaced)", async () => {
    const w = world();
    w.findPackItem.mockImplementation(async (pack, slug) => ({ uuid: `Compendium.pf2e.${pack}.Item.id-${slug}`, source: { ...packSource(pack, slug), flags: { pf2e: { keep: 1 }, other: { a: 1 } } } }));
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    const gate = w.createActor.mock.calls[0][0].items.find((i) => i.name === "kinetic-gate");
    expect(gate.flags.pf2e.keep).toBe(1);
    expect(gate.flags.other).toEqual({ a: 1 });
  });
  it("a pack item that cannot be found refuses before the actor is created", async () => {
    const w = world();
    w.findPackItem.mockImplementation(async (pack, slug) => (slug === "kinetic-aura" ? null : { uuid: `Compendium.pf2e.${pack}.Item.${slug}`, source: packSource(pack, slug) }));
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kine" })).rejects.toThrow(/kinetic-aura.*nothing created/);
    expect(w.createActor).not.toHaveBeenCalled();
  });
  it("a dropped item (the actor ends with fewer items) deletes the half-built actor and throws", async () => {
    const w = world();
    w.createActor.mockImplementationOnce(async (data) => {
      const actor = { id: "A9", name: data.name, flags: data.flags, items: coll(data.items.slice(1).map((it, i) => ({ id: `i${i}`, ...it }))), getFlag: () => "run1", delete: vi.fn(async () => { w.state.deleted.push(data.name); }) };
      w.state.created.push(actor);
      return actor;
    });
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kine" })).rejects.toThrow(/nothing created/);
    expect(w.state.deleted).toEqual(["zz Kine"]);
  });
  it("a throwing Actor.create is reported as nothing created", async () => {
    const w = world();
    w.createActor.mockRejectedValueOnce(new Error("boom"));
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kine" })).rejects.toThrow(/boom.*nothing created|nothing created.*boom/);
  });
  it("with a cell: a token is created at col*size,row*size from actor.getTokenDocument; without one, none", async () => {
    const w = world();
    const r = await w.api.buildScratchKineticist("S1", { name: "zz Kine", cell });
    const scene = w.state.scenes.get("S1");
    expect(w.state.created[0].getTokenDocument).toHaveBeenCalledWith({ x: 4 * G, y: 3 * G });
    expect(scene.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    expect(scene.createEmbeddedDocuments.mock.calls[0][0]).toBe("Token");
    expect(r.tokenId).toBe("tok0");
    const w2 = world();
    await w2.api.buildScratchKineticist("S1", { name: "zz Kine" });
    expect(w2.state.scenes.get("S1").createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a failed token creation deletes the actor and throws", async () => {
    const w = world();
    w.state.scenes.get("S1").createEmbeddedDocuments.mockResolvedValueOnce([]);
    await expect(w.api.buildScratchKineticist("S1", { name: "zz Kine", cell })).rejects.toThrow(/nothing created/);
    expect(w.state.deleted).toEqual(["zz Kine"]);
  });
  it("writes no setting and touches no existing actor", async () => {
    const w = world({ actors: [{ id: "real", name: "Real NPC", delete: vi.fn() }] });
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    expect(globalThis.game.settings.set).not.toHaveBeenCalled();
    expect(w.state.actors[0].delete).not.toHaveBeenCalled();
  });
});

describe("removeScratchKineticistsOnScene", () => {
  it("deletes the recorded actor when its zzScratch flag and zz name still match, and forgets it", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    globalThis.game.actors = { get: (id) => w.state.actors.find((a) => a.id === id) };
    await removeScratchKineticistsOnScene("S1");
    expect(w.state.deleted).toEqual(["zz Kine"]);
    await removeScratchKineticistsOnScene("S1");
    expect(w.state.deleted).toEqual(["zz Kine"]);
  });
  it("leaves a same-named REAL actor alone (no zzScratch flag now)", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    const mine = w.state.created[0];
    const impostor = { id: mine.id, name: "zz Kine", getFlag: () => undefined, delete: vi.fn() };
    globalThis.game.actors = { get: () => impostor };
    await removeScratchKineticistsOnScene("S1");
    expect(impostor.delete).not.toHaveBeenCalled();
  });
  it("leaves an actor renamed away from zz alone even with the flag still set", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz Kine" });
    const renamed = { id: w.state.created[0].id, name: "Aragorn", getFlag: () => "run1", delete: vi.fn() };
    globalThis.game.actors = { get: () => renamed };
    await removeScratchKineticistsOnScene("S1");
    expect(renamed.delete).not.toHaveBeenCalled();
  });
  it("a throwing delete does not stop the others and does not throw", async () => {
    const w = world();
    await w.api.buildScratchKineticist("S1", { name: "zz A" });
    await w.api.buildScratchKineticist("S1", { name: "zz B" });
    const [a, b] = w.state.created;
    a.delete.mockRejectedValueOnce(new Error("x"));
    globalThis.game.actors = { get: (id) => (id === a.id ? a : id === b.id ? b : null) };
    await expect(removeScratchKineticistsOnScene("S1")).resolves.toBeUndefined();
    expect(b.delete).toHaveBeenCalledTimes(1);
  });
  it("another scene's records are untouched", async () => {
    const w = world({ scenes: [mkScene({ id: "S1" }), mkScene({ id: "S2" })] });
    await w.api.buildScratchKineticist("S2", { name: "zz Other" });
    globalThis.game.actors = { get: (id) => w.state.actors.find((x) => x.id === id) };
    await removeScratchKineticistsOnScene("S1");
    expect(w.state.deleted).toEqual([]);
  });
});
