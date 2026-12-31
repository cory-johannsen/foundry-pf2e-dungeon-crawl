// #4474 / #4473: a builder-made character must be able to PLAY a turn. Live check on 0.134.819: the built gunslinger had HP 0 of 40 and alliance "opposition", so its turn context listed no opponents
// and offered only endTurn. LIVE shape: a character created with no `system.attributes.hp.value` has value 0 and a derived max (40 at level 5) once its class items are in; with no
// `system.details.alliance` the system derives "party" only for a player-owned actor (`hasPlayerOwner ? party : opposition`), so a scratch character needs the SOURCE field set.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createScratchClassCore } from "../scripts/scratch-class-builder.mjs";

const MODULE = "pf2e-dungeon-crawl";
const coll = (items = []) => ({ contents: items, get: (id) => items.find((i) => i.id === id), [Symbol.iterator]: () => items[Symbol.iterator]() });
const scene = () => {
  const flags = { holdAi: true, scratch: { runId: "run1", createdAt: 1, actorIds: [] } };
  return { id: "S1", name: "zz-scratch run1", width: 3000, height: 2000, grid: { size: 100, distance: 5 }, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), flags: { [MODULE]: flags }, tokens: coll([]),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `tok${i}`, ...d }))) };
};

function world({ max = 40, updateThrows = false, hp = {} } = {}) {
  const sc = scene();
  const log = [];
  const createActor = vi.fn(async (data) => {
    log.push("create");
    const items = data.items.map((it, i) => ({ id: `i${i}`, ...it }));
    const actor = {
      id: "A1", name: data.name, type: data.type, flags: data.flags, items: coll(items), getFlag: () => undefined,
      system: { details: { alliance: data.system?.details?.alliance ?? "opposition" }, attributes: { hp: { value: 0, max, ...hp } } }, // the live shape after creation
      update: vi.fn(async (changes) => { log.push("update"); if (updateThrows) throw new Error("denied"); if ("system.attributes.hp.value" in changes) actor.system.attributes.hp.value = changes["system.attributes.hp.value"]; }),
      delete: vi.fn(async () => { log.push("delete"); }), getTokenDocument: vi.fn(async (pos) => ({ toObject: () => ({ x: pos.x, y: pos.y }) })),
    };
    world.actor = actor;
    return actor;
  });
  const core = createScratchClassCore({ isGm: () => true, getScene: () => sc, partyMemberIds: () => [], actorNameTaken: () => false, findPackItem: async () => null, createActor, runId: () => "run1" });
  return { sc, core, createActor, log };
}
const build = (w) => w.core.buildCharacter({ scene: w.sc, name: "zz Gun", level: 5, cell: { col: 1, row: 1 }, classKey: "gunslinger", items: [{ name: "Gunslinger", type: "class" }] });

beforeEach(() => { globalThis.game = { actors: { get: () => null } }; });

describe("a built character is playable", () => {
  it("is created with the party alliance in its SOURCE data (the derived default for a non-owned actor is opposition)", async () => {
    const w = world();
    await build(w);
    expect(w.createActor.mock.calls[0][0].system.details.alliance).toBe("party");
    expect(world.actor.system.details.alliance).toBe("party");
  });
  it("is healed to its derived max HP AFTER the class items landed (the max is only known then), before the token is placed", async () => {
    const w = world({ max: 40 });
    await build(w);
    expect(world.actor.update).toHaveBeenCalledWith({ "system.attributes.hp.value": 40 });
    expect(world.actor.system.attributes.hp.value).toBe(40);
    expect(w.log).toEqual(["create", "update"]);
    expect(w.sc.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("keeps the level in the create data as before", async () => {
    const w = world();
    await build(w);
    expect(w.createActor.mock.calls[0][0].system.details.level).toEqual({ value: 5 });
  });
  it("an unreadable max (null, 0, NaN or a string) writes nothing and still builds (a named limit: the builder cannot heal what it cannot read)", async () => {
    for (const max of [null, 0, NaN, "40"]) {
      const w = world({ max });
      await expect(build(w)).resolves.toMatchObject({ actorId: "A1" });
      expect(world.actor.update).not.toHaveBeenCalled();
    }
  });
  it("a refused heal removes the half-built actor and refuses (nothing left behind)", async () => {
    const w = world({ updateThrows: true });
    await expect(build(w)).rejects.toThrow(/nothing created|refusing|healing/);
    expect(world.actor.delete).toHaveBeenCalled();
    expect(w.sc.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
