import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateFireTable, setFireTable } from "../scripts/npc-fire-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #1591: the ravener's Manipulate Flames (the real item): "Every foe within 60 feet taking persistent fire
// damage takes 5d6 fire damage", through the reviewed table and the self-ability entry and executor.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-fire-abilities-slice.json").entries;
const TABLE = validateFireTable(load("data/npc-fire-abilities.json")).entries;

let nextId = 0;
const itemFrom = (data) => {
  const id = `item${nextId++}`;
  return { ...structuredClone(data), id, uuid: `Actor.a1.Item.${id}`, slug: data.system?.slug ?? null, type: "action", toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
};
const manipulate = () => itemFrom(SLICE.find((e) => e.name === "Manipulate Flames").item);

let applied;
beforeEach(() => {
  installGlobals();
  nextId = 0;
  setFireTable(TABLE);
  applied = [];
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 17; return this; }
    async toMessage() {}
  }];
});
afterEach(() => { setFireTable(null); });

const persistent = (type) => [{ slug: "persistent-damage", system: { persistent: { damageType: type } } }];
function foe(id, squares, { conditions = persistent("fire"), disposition = 1, hp = 50, throwOnDamage = false } = {}) {
  const actor = {
    id, uuid: `Actor.${id}`, type: "npc", flags: {}, items: [], conditions: [], itemTypes: { effect: [], condition: conditions },
    system: { attributes: { hp: { value: hp, max: 50 } }, traits: { value: [] } },
    applyDamage: vi.fn(async ({ damage }) => { if (throwOnDamage) throw new Error("immune"); applied.push({ id, formula: damage.formula }); }),
  };
  return { id, name: id, isDefeated: false, actor, token: { x: squares * 100, y: 0, width: 1, height: 1, disposition, uuid: `Token.${id}` } };
}

function world({ foes = [foe("f1", 12)], items = [manipulate()], remaining = 3 } = {}) {
  const flags = {
    agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: remaining, lastAction: null },
    creatureEvents: { c1: { current: [], previous: [], heldHpAtTurnEnd: {} } },
  };
  const actor = {
    id: "a1", uuid: "Actor.a1", type: "npc", flags: {}, items, conditions: [], itemTypes: { action: items, effect: [] },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] }, actions: [] },
    createEmbeddedDocuments: vi.fn(async () => []),
  };
  actor.items.get = (id) => items.find((i) => i.id === id);
  const npc = { id: "c1", name: "Ravener", isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1, uuid: "Token.t1" } };
  const scene = { id: "scene1", grid: { size: 100, distance: 5 }, createEmbeddedDocuments: vi.fn(async () => []), deleteEmbeddedDocuments: vi.fn(async () => {}) };
  globalThis.game.scenes = { viewed: { id: "scene1" } };
  const combat = {
    id: "combat1", round: 2, turn: 0, scene, combatants: [npc, ...foes],
    getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }), unsetFlag: vi.fn(async (_m, k) => { delete flags[k]; }),
  };
  combat.turns = combat.combatants;
  return { combat, npc, actor, items, flags, foes };
}
const offered = async (w, remaining = 3) => (await computeNpcSelfEntries(w.combat, w.npc, remaining)).filter((e) => e.family === "foeAreaDamage");
const candidateOf = (w, entry) => ({ type: "npcSelf", family: "foeAreaDamage", itemId: w.items[0].id, targetId: null, affectedIds: entry?.affectedIds ?? [] });

describe("Manipulate Flames is offered only with a foe taking persistent fire in 60 ft (#1591)", () => {
  it("is offered as a 1-action entry listing both qualifying foes", async () => {
    const w = world({ foes: [foe("f1", 6), foe("f2", 12)] });
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: "foeAreaDamage", name: "Manipulate Flames", cost: 1, itemId: w.items[0].id, affectedIds: ["f1", "f2"] })]);
    expect(out[0].summary).toMatch(/5d6 fire/);
  });
  it("hits a foe at exactly 60 ft and not at 65 ft", async () => {
    expect((await offered(world({ foes: [foe("f1", 12)] })))[0].affectedIds).toEqual(["f1"]);
    expect(await offered(world({ foes: [foe("f1", 13)] }))).toEqual([]);
  });
  it("is not offered with no foe, only persistent acid, or only an ally with persistent fire", async () => {
    expect(await offered(world({ foes: [] }))).toEqual([]);
    expect(await offered(world({ foes: [foe("f1", 3, { conditions: persistent("acid") })] }))).toEqual([]);
    expect(await offered(world({ foes: [foe("f1", 3, { conditions: [] })] }))).toEqual([]);
    expect(await offered(world({ foes: [foe("ally", 3, { disposition: -1 })] }))).toEqual([]);
  });
  it("is not offered without the action, or for a changed description", async () => {
    expect(await offered(world(), 0)).toEqual([]);
    const items = [manipulate()];
    items[0].system.description = { value: items[0].system.description.value.replace("60 feet", "70 feet") };
    expect(await offered(world({ items }))).toEqual([]);
  });
  it("is not offered when the table did not load", async () => {
    setFireTable([]);
    expect(await offered(world())).toEqual([]);
  });
});

describe("using Manipulate Flames (#1591)", () => {
  it("rolls 5d6 fire once per foe and applies it through applyDamage, posts the card", async () => {
    const w = world({ foes: [foe("f1", 6), foe("f2", 12)] });
    const [entry] = await offered(w);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry));
    expect(result).toMatchObject({ performed: true });
    expect(applied).toEqual([{ id: "f1", formula: "5d6[fire]" }, { id: "f2", formula: "5d6[fire]" }]);
    expect(w.items[0].toMessage).toHaveBeenCalledTimes(1);
  });
  it("a changed description returns performed false and damages nothing", async () => {
    const w = world();
    const [entry] = await offered(w);
    w.items[0].system.description = { value: w.items[0].system.description.value.replace("60 feet", "70 feet") };
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry))).toMatchObject({ performed: false });
    expect(applied).toEqual([]);
  });
  it("a foe that lost its persistent fire between offer and use is skipped (re-read live)", async () => {
    const w = world({ foes: [foe("f1", 6), foe("f2", 12)] });
    const [entry] = await offered(w);
    w.foes[1].actor.itemTypes.condition = [];
    await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry));
    expect(applied.map((a) => a.id)).toEqual(["f1"]);
  });
  it("with no foe qualifying any more it does nothing", async () => {
    const w = world();
    const [entry] = await offered(w);
    w.foes[0].actor.itemTypes.condition = [];
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry))).toMatchObject({ performed: false });
  });
  it("a fire-immune foe (applyDamage throws or takes 0) does not stop the others, and the ability is still spent", async () => {
    const w = world({ foes: [foe("f1", 6, { throwOnDamage: true }), foe("f2", 12)] });
    const [entry] = await offered(w);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(w, entry));
    expect(result).toMatchObject({ performed: true });
    expect(applied.map((a) => a.id)).toEqual(["f2"]);
  });
});
