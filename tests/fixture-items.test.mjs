// #4191: module.api.testing.grantFixtureItem copies a REAL pack item onto a scratch combatant's actor; every guard creates nothing when it fails. Made-up names for fixtures; the pack items are read from ~/pf2e-data at run time.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createFixtureItemApi, removeFixtureItems, removeFixtureItemsOnScene, MAX_FIXTURE_ITEMS } from "../scripts/fixture-items.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const M = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
const pack = (rel) => JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8"));
const fake = (name, type, extra = {}) => ({ _id: `src-${name}`, name, type, system: { description: { value: `<p>${name} text</p>` } }, flags: {}, ...extra });
const asItem = (src) => ({ documentName: "Item", type: src.type, name: src.name, toObject: () => structuredClone(src) });

let W;
function actorOf(id, { token = false, player = false } = {}) {
  const items = new Map();
  const a = {
    id, isToken: token, hasPlayerOwner: player, items,
    createEmbeddedDocuments: vi.fn(async (_t, [src]) => { const d = { id: `new${items.size}`, ...src, flags: src.flags, getFlag: (m, k) => src.flags?.[m]?.[k] }; items.set(d.id, d); return [d]; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const i of ids) items.delete(i); }),
  };
  return a;
}
function setup({ sceneFlags = { scratch: { runId: "r1", actorIds: ["made"] } }, name = "zz-scratch r1", actor = actorOf("made") } = {}) {
  const scene = { id: "S1", name, flags: { [M]: sceneFlags }, getFlag: (m, k) => sceneFlags[k] };
  const combatant = { id: "cm", actor };
  const combat = { id: "c1", scene, combatants: { get: (id) => (id === "cm" ? combatant : undefined) } };
  W = { scene, combat, combatant, actor, uuids: new Map() };
  globalThis.game = { user: { isGM: true }, combats: { contents: [combat] }, scenes: { get: () => scene } };
  const api = createFixtureItemApi({ fromUuid: async (u) => W.uuids.get(u) ?? null });
  return { api, ...W };
}
beforeEach(async () => { await removeFixtureItemsOnScene("S1"); });
const put = (uuid, src) => W.uuids.set(uuid, asItem(src));

describe("grantFixtureItem", () => {
  it("copies the item intact, flags it testFixture, and returns the created id", async () => {
    const { api, actor } = setup();
    const src = fake("Made-Up Feat", "feat");
    put("U1", src);
    const id = await api.grantFixtureItem("cm", { uuid: "U1" });
    const copy = actor.items.get(id);
    expect(copy.name).toBe("Made-Up Feat");
    expect(copy.type).toBe("feat");
    expect(descriptionHash(copy.system.description.value)).toBe(descriptionHash(src.system.description.value));
    expect(copy._id).toBeUndefined();
    expect(copy.flags[M].testFixture).toEqual({ combatId: "c1" });
  });
  it.skipIf(data.missing)("a real Flash of Grandeur (action) and Cover Fire (feat) copy with the pack's own description hash", async () => {
    const { api, actor } = setup();
    for (const [rel, type] of [["actions/class/champion/flash-of-grandeur.json", "action"], ["feats/class/gunslinger/level-1/cover-fire.json", "feat"]]) {
      const real = pack(rel);
      put(`U-${type}`, real);
      const id = await api.grantFixtureItem("cm", { uuid: `U-${type}` });
      expect(actor.items.get(id).type).toBe(type);
      expect(descriptionHash(actor.items.get(id).system.description.value)).toBe(descriptionHash(real.system.description.value));
    }
  });
  it("accepts feat, action and spell; rejects effect, weapon, a non-Item and an unresolvable uuid", async () => {
    const { api, actor } = setup();
    for (const t of ["feat", "action", "spell"]) put(`U-${t}`, fake(`F-${t}`, t));
    for (const t of ["feat", "action", "spell"]) await removeFixtureItems("c1"), await api.grantFixtureItem("cm", { uuid: `U-${t}` });
    for (const t of ["effect", "weapon"]) { put(`U-${t}`, fake(`F-${t}`, t)); await expect(api.grantFixtureItem("cm", { uuid: `U-${t}` })).rejects.toThrow(/only feat, action, spell/); }
    W.uuids.set("U-actor", { documentName: "Actor", type: "npc", toObject: () => ({}) });
    await expect(api.grantFixtureItem("cm", { uuid: "U-actor" })).rejects.toThrow(/not an Item/);
    await expect(api.grantFixtureItem("cm", { uuid: "nope" })).rejects.toThrow(/not an Item/);
    await expect(api.grantFixtureItem("cm", {})).rejects.toThrow(/uuid/);
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(3);
  });
  it("rejects a non-GM and an unknown combatant", async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    await expect(api.grantFixtureItem("nobody", { uuid: "U1" })).rejects.toThrow(/not a combatant/);
    globalThis.game.user.isGM = false;
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/GM only/);
    expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("rejects a real-play scene and a non-scratch scene", async () => {
    for (const opts of [{ sceneFlags: { scratch: null }, name: "Some Dungeon" }, { sceneFlags: { encounterScene: true, noRewards: true }, name: "Some Dungeon" }]) {
      const { api, actor } = setup(opts);
      put("U1", fake("A", "feat"));
      await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/not on a scratch scene/);
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("rejects a player-owned actor and an actor outside the scratch record", async () => {
    for (const actor of [actorOf("made", { player: true }), actorOf("world")]) {
      const { api } = setup({ actor });
      put("U1", fake("A", "feat"));
      await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/not a scratch actor/);
      expect(actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it("accepts an unlinked token's synthetic actor on a scratch scene, but not a player-owned one", async () => {
    const { api, actor } = setup({ actor: actorOf("troopBase", { token: true }) });
    put("U1", fake("A", "feat"));
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).resolves.toBeTruthy();
    expect(actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const p = setup({ actor: actorOf("pcTok", { token: true, player: true }) });
    put("U1", fake("A", "feat"));
    await expect(p.api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/not a scratch actor/);
  });
  it("accepts a noRewards scene that is not real play for a synthetic actor", async () => {
    const { api } = setup({ sceneFlags: { noRewards: true }, name: "Plain Scratch", actor: actorOf("troopBase", { token: true }) });
    put("U1", fake("A", "feat"));
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).resolves.toBeTruthy();
  });
  it(`the ${MAX_FIXTURE_ITEMS + 1}th item on a combat throws; a failed create does not count`, async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    actor.createEmbeddedDocuments.mockRejectedValueOnce(new Error("boom"));
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow("boom");
    const real = actor.createEmbeddedDocuments.getMockImplementation();
    for (let i = 0; i < MAX_FIXTURE_ITEMS; i++) await api.grantFixtureItem("cm", { uuid: "U1" });
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/at most 5/);
    expect(real).toBeTypeOf("function");
  });
  it("a dropped item (createEmbeddedDocuments resolves []) throws and is not counted", async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    actor.createEmbeddedDocuments.mockResolvedValueOnce([]);
    await expect(api.grantFixtureItem("cm", { uuid: "U1" })).rejects.toThrow(/dropped/);
    for (let i = 0; i < MAX_FIXTURE_ITEMS; i++) await api.grantFixtureItem("cm", { uuid: "U1" });
  });
});

describe("cleanup", () => {
  it("removeFixtureItems deletes only the flagged copies and leaves the actor's own items", async () => {
    const { api, actor } = setup();
    actor.items.set("own", { id: "own", flags: {}, getFlag: () => undefined });
    put("U1", fake("A", "feat"));
    const id = await api.grantFixtureItem("cm", { uuid: "U1" });
    await removeFixtureItems("c1");
    expect(actor.items.has(id)).toBe(false);
    expect(actor.items.has("own")).toBe(true);
  });
  it("a copy that lost its flag is left alone", async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    const id = await api.grantFixtureItem("cm", { uuid: "U1" });
    const copy = actor.items.get(id);
    copy.flags = {}; copy.getFlag = () => undefined;
    await removeFixtureItems("c1");
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("removeFixtureItemsOnScene removes the scene's combats' copies only", async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    const id = await api.grantFixtureItem("cm", { uuid: "U1" });
    await removeFixtureItemsOnScene("other");
    expect(actor.items.has(id)).toBe(true);
    await removeFixtureItemsOnScene("S1");
    expect(actor.items.has(id)).toBe(false);
  });
  it("a failing delete is swallowed and logged, and the next copy is still removed", async () => {
    const { api, actor } = setup();
    put("U1", fake("A", "feat"));
    const a = await api.grantFixtureItem("cm", { uuid: "U1" });
    const b = await api.grantFixtureItem("cm", { uuid: "U1" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    actor.deleteEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    await expect(removeFixtureItems("c1")).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(actor.items.has(b)).toBe(false);
    expect(actor.items.has(a)).toBe(true);
    warn.mockRestore();
  });
  it("nothing recorded is a no-op", async () => {
    await expect(removeFixtureItems("none")).resolves.toBeUndefined();
    await expect(removeFixtureItemsOnScene("none")).resolves.toBeUndefined();
  });
});
