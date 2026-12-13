import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable, grabSaveTargets } from "../scripts/npc-grab-save.mjs";

// #2023 Task 2: Take Root, Crush Chitin and Suck Innards are offered exactly against a legal target in reach,
// against the real pf2e 8.7.2 items (tests/fixtures/npc-grab-save-slice.json) and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-grab-save-slice.json").entries;
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

let nextId = 0;
function realItem(name, actorName, patch = {}) {
  const f = SLICE.find((e) => e.name === name && e.actor === actorName);
  if (!f) throw new Error(`fixture has no ${name} of ${actorName}`);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.npc1.Item.${id}`, slug: null, system: { ...item.system, ...patch } };
}
beforeEach(() => { nextId = 0; setGrabSaveTable(TABLE); globalThis.game = { time: { worldTime: 1000 } }; });
afterEach(() => { setGrabSaveTable(null); delete globalThis.game; });

/** The live shape: `actor.conditions` iterates its condition items (a Foundry Collection yields values, not entries). */
class LiveConditions { constructor(items) { this.items = items; } [Symbol.iterator]() { return this.items[Symbol.iterator](); } }
const cond = (slug) => ({ slug, system: {} });
const npc = (items) => ({
  type: "npc", items, flags: {}, itemTypes: { action: items, effect: [], melee: [], condition: [] }, conditions: [],
  system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: [] } },
});
const victim = (conditions = [], liveShape = false) => ({
  type: "character", conditions: liveShape ? new LiveConditions(conditions) : conditions, itemTypes: { effect: [], condition: conditions }, flags: {}, items: [],
  saves: { fortitude: { dc: { value: 20 } } }, system: { attributes: { hp: { value: 30, max: 30 } }, traits: { value: [] } },
});
const at = (id, square, actor, extra = {}) => ({ id, square, actor, ...extra });

/** grabs: { v1: "c1" } records c1 as the grabber of v1 in the live flag shape ({ grabberId: { targets: [{ targetId }] } }). */
function setup(actor, { others = [], grabs = {}, round = 2 } = {}) {
  const combatant = { id: "c1", actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 }, isDefeated: false };
  const tok = (c) => ({ id: c.id, actor: c.actor, name: c.name ?? c.id, isDefeated: c.defeated ?? false, token: { x: c.square * 100, y: 0, width: 1, height: 1, disposition: c.enemy === false ? -1 : 1 } });
  const grabFlag = {};
  for (const [targetId, grabberId] of Object.entries(grabs)) (grabFlag[grabberId] ??= { targets: [] }).targets.push({ targetId, round });
  const flags = { agentTurnState: { combatantId: "c1", round, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: grabFlag };
  const combat = { round, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [combatant, ...others.map(tok)], getFlag: (m, key) => (m === MODULE ? flags[key] : undefined) };
  return { combat, combatant };
}
const offered = async (actor, opts, remaining = 3) => { const { combat, combatant } = setup(actor, opts); return computeNpcSelfEntries(combat, combatant, remaining); };
const grabSaves = (out) => out.filter((e) => e.family === "grabSave");
const root = () => npc([realItem("Take Root", "Corpseroot")]);

describe("Take Root (#2023)", () => {
  it.each([["grabbed"], ["restrained"]])("is offered against a %s creature the user holds, one entry for that target", async (slug) => {
    const actor = root();
    const out = await offered(actor, { others: [at("v1", 1, victim([cond(slug)]))], grabs: { v1: "c1" } });
    expect(grabSaves(out)).toEqual([expect.objectContaining({ family: "grabSave", name: "Take Root", cost: 1, targetId: "v1", affectedIds: ["v1"], itemId: actor.itemTypes.action[0].id })]);
    expect(grabSaves(out)[0].summary).toMatch(/Fortitude DC 30/);
  });
  it("reads a live-shaped conditions collection too", async () => {
    const out = await offered(root(), { others: [at("v1", 1, victim([cond("grabbed")], true))], grabs: { v1: "c1" } });
    expect(grabSaves(out)).toHaveLength(1);
  });
  it("is not offered against a creature Grabbed by someone else, an unrecorded holder, an ungrabbed creature, one out of reach, a friend or a defeated one", async () => {
    const g = [cond("grabbed")];
    const cases = [
      { others: [at("v1", 1, victim(g)), at("o1", 3, npc([]))], grabs: { v1: "o1" } },
      { others: [at("v1", 1, victim(g))], grabs: {} },
      { others: [at("v1", 1, victim([]))], grabs: { v1: "c1" } },
      { others: [at("v1", 4, victim(g))], grabs: { v1: "c1" } },
      { others: [at("v1", 1, victim(g), { enemy: false })], grabs: { v1: "c1" } },
      { others: [at("v1", 1, victim(g), { defeated: true })], grabs: { v1: "c1" } },
    ];
    for (const c of cases) expect(grabSaves(await offered(root(), c)), JSON.stringify(Object.keys(c.grabs))).toEqual([]);
  });
  it("is offered once per round: not while its recharge is running, back the next round", async () => {
    const actor = root();
    const { combat, combatant } = setup(actor, { others: [at("v1", 1, victim([cond("grabbed")]))], grabs: { v1: "c1" }, round: 2 });
    const base = combat.getFlag;
    const slug = "take-root";
    combat.getFlag = (m, key) => (key === "abilityRecharge" ? { c1: { [slug]: { availableAtRound: 3 } } } : base(m, key));
    // the use count of a per-round item is never restored: a spent count must not hide it
    actor.itemTypes.action[0].system.frequency = { max: 1, per: "round", value: 0 };
    expect(grabSaves(await computeNpcSelfEntries(combat, combatant, 3))).toEqual([]);
    combat.round = 3;
    expect(grabSaves(await computeNpcSelfEntries(combat, combatant, 3))).toHaveLength(0 + 1);
  });
  it("needs an action", async () => {
    expect(grabSaves(await offered(root(), { others: [at("v1", 1, victim([cond("grabbed")]))], grabs: { v1: "c1" } }, 0))).toEqual([]);
  });
  it("is not offered for the Gardener's different Take Root text", async () => {
    const actor = npc([realItem("Take Root", "Ardande Gardener")]);
    expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([cond("grabbed")]))], grabs: { v1: "c1" } }))).toEqual([]);
  });
});

describe("Crush Chitin and Suck Innards (#2023)", () => {
  it("Crush Chitin needs a held Grabbed or Restrained creature, like Take Root", async () => {
    const actor = npc([realItem("Crush Chitin", "Khravgodon")]);
    expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([cond("restrained")]))], grabs: { v1: "c1" } }))).toHaveLength(1);
    expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([cond("restrained")]))], grabs: {} }))).toEqual([]);
  });
  it("Suck Innards is offered against a Grabbed, Paralyzed, Restrained or Unconscious enemy whoever holds it, not a free one", async () => {
    for (const slug of ["grabbed", "paralyzed", "restrained", "unconscious"]) {
      const actor = npc([realItem("Suck Innards", "Rakkatak")]);
      expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([cond(slug)]))] })), slug).toHaveLength(1);
    }
    const actor = npc([realItem("Suck Innards", "Rakkatak")]);
    expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([]))] }))).toEqual([]);
    expect(grabSaves(await offered(actor, { others: [at("v1", 1, victim([cond("unconscious")]), { enemy: false })] }))).toEqual([]);
  });
});

describe("grabSaveTargets (pure)", () => {
  const entry = TABLE.find((e) => e.ability === "takeRoot");
  const t = (id, conds = []) => ({ id, actor: { conds }, isDefeated: false });
  const deps = (heldIds, near = () => true) => ({ heldIds: () => heldIds, hasCondition: (a, s) => a.conds.includes(s), inReach: (_c, target) => near(target) });
  it("keeps only held, still-grabbed creatures in reach", () => {
    const pool = [t("a", ["grabbed"]), t("b", ["grabbed"]), t("c", [])];
    expect(grabSaveTargets({ combatant: { id: "me" }, entry, pool, deps: deps(["a", "c"]) }).map((x) => x.id)).toEqual(["a"]);
    expect(grabSaveTargets({ combatant: { id: "me" }, entry, pool, deps: deps(["a"], (x) => x.id !== "a") })).toEqual([]);
  });
  it("fails closed with no entry or an unreadable holder", () => {
    expect(grabSaveTargets({ combatant: { id: "me" }, entry: null, pool: [t("a", ["grabbed"])], deps: deps(["a"]) })).toEqual([]);
    expect(grabSaveTargets({ combatant: { id: "me" }, entry, pool: [t("a", ["grabbed"])], deps: { ...deps([]), heldIds: () => undefined } })).toEqual([]);
  });
});
