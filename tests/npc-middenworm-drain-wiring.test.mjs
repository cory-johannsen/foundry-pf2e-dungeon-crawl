import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { executeNpcSelfCandidate, grabSaveCandidates, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { seedRestrictedExtraActions } from "../scripts/combat-leaves.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { bloodDrainPackItems } from "./helpers/blood-drain-pack.mjs";

// #2370 wiring: the REAL pf2e 8.7.2 Middenworm Blood Drain item through the real offer (computeNpcSelfEntries / grabSaveCandidates), the
// real executor (executeNpcSelfCandidate), the real condition seam and the real restricted-Quickened seeding. Only Foundry itself is faked
// (actors, dice, the save roll). Written BEFORE the implementation (red first).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const MIDDENWORM = "19783141553804";
const LOSS_PER_DRAINED = 6;

let outcomes;
let saveRolls;
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  outcomes = {};
  saveRolls = [];
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 9; return this; } async toMessage() {} };
});
afterEach(() => { setGrabSaveTable(null); });

/** A stateful actor in the LIVE shape: hp { value, max, temp }, `traits` a Set beside `system.traits.value` an Array, conditions a list of items. */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, traits = [], melee = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const actor = {
    id, uuid: `Actor.${id}`, type, name: id, flags: {},
    items: [], itemTypes: { action: [], effect: [], melee, condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [...traits] } },
    traits: new Set(traits),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => {
      const c = store.get(slug) ?? { slug, value: 0, system: {} };
      c.value += value;
      store.set(slug, c);
      if (slug === "drained") actor.system.attributes.hp.value = Math.max(0, actor.system.attributes.hp.value - LOSS_PER_DRAINED * value);
      return c;
    }),
    update: vi.fn(async () => {}),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => { for (const s of sources) actor.itemTypes.effect.push({ ...structuredClone(s), type: "effect" }); return []; }),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { saveRolls.push(id); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[id] ?? "failure" } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

/** The real Middenworm's own items: its Blood Drain and its melee Strikes with their real traits (the tails carry reach-10). */
const TAILS = { type: "melee", name: "Tails", system: { traits: { value: ["agile", "reach-10", "unarmed"] } } };
const JAWS = { type: "melee", name: "Jaws", system: { traits: { value: ["unarmed"] } } };

let nextId = 0;
function realItem() {
  const r = bloodDrainPackItems().find((x) => x.hash === MIDDENWORM);
  const id = `item${nextId++}`;
  return { ...structuredClone(r.item), id, uuid: `Actor.c1.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) };
}

function world(item, { melee = [JAWS, TAILS], victims = [], grabbed = [], round = 2, actionsRemaining = 3, npcActor = {} } = {}) {
  const actor = actorOf("npc1", { melee: structuredClone(melee), ...npcActor });
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: c.disposition ?? 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "Middenworm", tokenId: "tokM", actorId: "npc1", isDefeated: false, actor, token: { id: "tokM", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round, turn: 0, mapIncrement: 0, actionsRemaining, lastAction: null }, grabs: { c1: { targets: grabbed.map((id) => ({ targetId: id, round: 1 })) } }, abilityRecharge: {} };
  const combat = { round, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const pc = (id = "v1", o = {}) => ({ id, square: o.square, disposition: o.disposition, actor: actorOf(id, { type: "character", hp: 60, max: 60, conds: { grabbed: 1 }, traits: ["human", "humanoid"], ...o }) });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);
const run = async (w, item, targetId = "v1") => {
  expect(await offeredIds(w, item), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const drained = (a) => a.getCondition("drained")?.value ?? 0;
const quickenedFlags = (a) => a.itemTypes.effect.map((e) => e.flags?.[MODULE]?.restrictedQuickened).filter(Boolean);

describe("Middenworm Blood Drain (L5): offered against a Grabbed, Paralyzed, Restrained or Unconscious opponent within its tails' reach", () => {
  it("each of the four conditions is offered within 10 ft (held or not); a free creature, a 15 ft one and a plain one are not", async () => {
    const it1 = realItem();
    const w = world(it1, { victims: [pc("g", { conds: { grabbed: 1 }, square: 2 }), pc("p", { conds: { paralyzed: 1 } }), pc("r", { conds: { restrained: 1 }, square: 2 }), pc("u", { conds: { unconscious: 1 } }), pc("far", { conds: { grabbed: 1 }, square: 3 }), pc("free", { conds: {} })], grabbed: [] });
    expect((await offeredIds(w, it1)).sort()).toEqual(["g", "p", "r", "u"]);
  });
  it("the reach comes from the tails: without the reach-10 Strike a creature 10 ft away is not offered, an adjacent one is", async () => {
    const it1 = realItem();
    const w = world(it1, { melee: [JAWS], victims: [pc("near", { square: 1 }), pc("two", { square: 2 })] });
    expect(await offeredIds(w, it1)).toEqual(["near"]);
  });
  it("an ally (same side) is never offered", async () => {
    const it1 = realItem();
    const w = world(it1, { victims: [pc("ally", { disposition: -1 }), pc("foe")] });
    expect(await offeredIds(w, it1)).toEqual(["foe"]);
  });
  it("the offer is a 1-action npcSelf entry whose summary names the save, the Drained and the restricted Quickened", async () => {
    const it1 = realItem();
    const w = world(it1, { victims: [pc("g")] });
    const entries = (await computeNpcSelfEntries(w.combat, w.npc, 1)).filter((e) => e.family === "grabSave");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ cost: 1, name: "Blood Drain", targetId: "g" });
    expect(entries[0].summary).toMatch(/Fortitude DC 22.*Drained 1.*Quickened.*Strike or Stride only/);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 0)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
});

describe("Middenworm Blood Drain: the real resolution", () => {
  it("a failure: DC 22 rolled, Drained 1, the card is posted, and the Quickened effect is created for round + 1", async () => {
    const it1 = realItem();
    const v = pc();
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(22);
    expect(drained(v.actor)).toBe(1);
    expect(it1.toMessage).toHaveBeenCalledTimes(1);
    expect(quickenedFlags(w.actor)).toEqual([{ restrictTo: ["strike", "stride"], round: 3 }]);
  });
  it("the effect seeds exactly one restricted extra action (Strike or Stride only) on the worm's NEXT turn and none this turn", async () => {
    const it1 = realItem();
    const w = world(it1, { victims: [pc()] });
    await run(w, it1);
    const seed = (round) => seedRestrictedExtraActions({ ...w.combat, round }, "c1", { extraActions: [] });
    expect(seed(2).extraActions ?? []).toEqual([]);
    expect(seed(3).extraActions).toEqual([expect.objectContaining({ count: 1, restrictTo: ["strike", "stride"] })]);
    expect(seed(4).extraActions ?? []).toEqual([]);
  });
  it("a critical failure is Drained 1, not 2", async () => {
    outcomes.v1 = "criticalFailure";
    const it1 = realItem();
    const v = pc();
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
  });
  it.each(["success", "criticalSuccess"])("a %s leaves a drained victim untouched, but the Quickened is created", async (o) => {
    outcomes.v1 = o;
    const it1 = realItem();
    const v = pc("v1", { conds: { grabbed: 1, drained: 2 } });
    const w = world(it1, { victims: [v] });
    const r = await run(w, it1);
    expect(r.performed).toBe(true);
    expect(drained(v.actor)).toBe(2);
    expect(v.actor.increaseCondition).not.toHaveBeenCalled();
    expect(quickenedFlags(w.actor)).toHaveLength(1);
  });
  it.each([[1, 2], [2, 3], [3, 4]])("a victim already Drained %i becomes Drained %i", async (from, to) => {
    const it1 = realItem();
    const v = pc("v1", { conds: { grabbed: 1, drained: from } });
    await run(world(it1, { victims: [v] }), it1);
    expect(drained(v.actor)).toBe(to);
  });
  it("a victim at Drained 4 stays at 4 and does not die", async () => {
    const it1 = realItem();
    const v = pc("v1", { conds: { grabbed: 1, drained: 4 } });
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(4);
    expect(v.actor.toggleStatusEffect).not.toHaveBeenCalled();
    expect(quickenedFlags(w.actor)).toHaveLength(1);
  });
  it("an unconscious, non-held victim is drained too (no grab record needed)", async () => {
    const it1 = realItem();
    const v = pc("v1", { conds: { unconscious: 1 } });
    const w = world(it1, { victims: [v], grabbed: [] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
  });
  it("two uses in one turn on two captives drain both and grant ONE extra action: #3972 two identical effects exist and the seeding merges them into one entry", async () => {
    const it1 = realItem();
    const [a, b] = [pc("a"), pc("b")];
    const w = world(it1, { victims: [a, b], grabbed: ["a", "b"] });
    await run(w, it1, "a");
    await run(w, it1, "b");
    expect(drained(a.actor)).toBe(1);
    expect(drained(b.actor)).toBe(1);
    const flags = quickenedFlags(w.actor);
    expect(flags).toHaveLength(2);
    const combat = { round: 3, turn: 0, combatants: [{ id: "n", actor: { itemTypes: { effect: flags.map((f) => ({ flags: { [MODULE]: { restrictedQuickened: f } } })) } } }] };
    const seeded = seedRestrictedExtraActions(combat, "n", { extraActions: [] });
    expect(seeded.extraActions).toHaveLength(1);
    expect(seeded.extraActions[0].count).toBe(1);
  });
  it("repeated drains of the same victim escalate Drained 1 then 2", async () => {
    const it1 = realItem();
    const v = pc();
    const w = world(it1, { victims: [v] });
    await run(w, it1);
    expect(drained(v.actor)).toBe(1);
    await run(w, it1);
    expect(drained(v.actor)).toBe(2);
  });
});

describe("a changed Blood Drain text is not offered at all", () => {
  it("one word changed offers nothing", async () => {
    const it1 = realItem();
    it1.system.description.value = it1.system.description.value.replace("drains blood", "drinks blood");
    const w = world(it1, { victims: [pc()] });
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).filter((e) => e.family === "grabSave")).toEqual([]);
  });
  it("a changed DC offers nothing", async () => {
    const it1 = realItem();
    it1.system.description.value = it1.system.description.value.replace("dc:22", "dc:21");
    const w = world(it1, { victims: [pc()] });
    expect(await offeredIds(w, it1)).toEqual([]);
  });
});
