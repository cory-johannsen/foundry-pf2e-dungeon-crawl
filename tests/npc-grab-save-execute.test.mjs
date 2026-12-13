import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #2023 Task 3: the executor wired into dungeon-combat, against the real pf2e 8.7.2 items and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-grab-save-slice.json").entries;
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

let outcome; // the save's outcome slug the stubbed Fortitude roll reports
let total; // the DamageRoll's total
let rolled;
beforeEach(() => {
  installGlobals();
  setGrabSaveTable(TABLE);
  outcome = "failure";
  total = 10;
  rolled = [];
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = Number(this.f) || 1; return this; } async toMessage() {} };
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; rolled.push(formula); }
    async evaluate() { this.total = total; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setGrabSaveTable(null); });

/** `resist`: the actor's prepared resistances (the live IWR shape: arrays of { type, value } under actor.attributes). */
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, resist = [] } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const seenResist = [];
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    attributes: { resistances: resist.map((r) => ({ ...r })), weaknesses: [], immunities: [] },
    seenResist,
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async ({ damage }) => {
      seenResist.push(actor.attributes.resistances.map((r) => ({ type: r.type, value: r.value })));
      const h = actor.system.attributes.hp;
      const amount = typeof damage === "object" ? damage.total : damage; // a number is a heal when negative
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

let nextId = 0;
function realItem(name, actorName) {
  const f = SLICE.find((e) => e.name === name && e.actor === actorName);
  const id = `item${nextId++}`;
  const item = structuredClone(f.item);
  return { ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async function (c) { if ("system.frequency.value" in c) this.system.frequency.value = c["system.frequency.value"]; }), getOriginData: () => ({ rollOptions: [] }) };
}

function world(item, { npcActor = {}, victims = [], grabs = null } = {}) {
  const actor = actorOf("c1", npcActor);
  actor.items = [item]; actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "c1", isDefeated: false, actor, token: { x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const flags = { agentTurnState: { combatantId: "c1", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, grabs: grabs ?? Object.fromEntries([["c1", { targets: victims.map((v) => ({ targetId: v.id, round: 1 })) }]]), abilityRecharge: {} };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 } }, combatants: [npc, ...victims.map(tok)], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const pc = (o = {}) => ({ id: "v1", actor: actorOf("v1", { type: "character", hp: 60, max: 60, conds: { grabbed: 1 }, ...o }) });
const run = async (w, item, targetId = "v1") => {
  const live = await grabSaveCandidates(w.combat, w.npc, item);
  expect(live.map((l) => l.target.id), "the ability must be offered before executing").toContain(targetId);
  return executeNpcSelfCandidate(w.combat, w.npc, { type: "npcSelf", family: "grabSave", itemId: item.id, targetId });
};
const hpOf = (a) => a.system.attributes.hp;

describe("Take Root, through executeNpcSelfCandidate", () => {
  it("a failed save: damage, Drained 1, the user regains 10, the usage card posted and the recharge set for the round", async () => {
    const item = realItem("Take Root", "Corpseroot");
    const w = world(item, { npcActor: { hp: 20, max: 50 }, victims: [pc()] });
    const r = await run(w, item);
    expect(r).toMatchObject({ performed: true, attacks: 0, healed: 10 });
    expect(rolled).toEqual(["(1d6+11)[piercing]"]);
    expect(hpOf(w.who("v1").actor).value).toBe(50);
    expect(w.who("v1").actor.getCondition("drained").value).toBe(1);
    expect(hpOf(w.actor).value).toBe(30);
    expect(w.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(w.who("v1").actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(30);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(w.flags.abilityRecharge.c1["take-root"]).toEqual({ availableAtRound: 3 });
  });
  it("once used it is not offered again this round, and is offered the next", async () => {
    const item = realItem("Take Root", "Corpseroot");
    const w = world(item, { victims: [pc()] });
    await run(w, item);
    expect(await grabSaveCandidates(w.combat, w.npc, item)).toEqual([]);
    w.combat.round = 3;
    expect((await grabSaveCandidates(w.combat, w.npc, item)).length).toBe(1);
  });
  it("a critical failure doubles the damage; a success halves it and drains nothing", async () => {
    let item = realItem("Take Root", "Corpseroot");
    let w = world(item, { victims: [pc()] });
    outcome = "criticalFailure";
    await run(w, item);
    expect(hpOf(w.who("v1").actor).value).toBe(40);
    item = realItem("Take Root", "Corpseroot");
    w = world(item, { victims: [pc()] });
    outcome = "success";
    const r = await run(w, item);
    expect(hpOf(w.who("v1").actor).value).toBe(55);
    expect(w.who("v1").actor.getCondition("drained")).toBeNull();
    expect(r.healed ?? 0).toBe(0);
  });
  it("Drained 4 failing kills the target (no heal)", async () => {
    const item = realItem("Take Root", "Corpseroot");
    const w = world(item, { npcActor: { hp: 20, max: 50 }, victims: [pc({ conds: { grabbed: 1, drained: 4 } })] });
    const r = await run(w, item);
    expect(r.died).toBe(true);
    expect(hpOf(w.actor).value).toBe(20);
  });
  it("the Blood-Pear Tree enfeebles and heals 15", async () => {
    const item = realItem("Take Root", "Blood-Pear Tree");
    const w = world(item, { npcActor: { hp: 10, max: 50 }, victims: [pc()] });
    const r = await run(w, item);
    expect(w.who("v1").actor.getCondition("enfeebled").value).toBe(1);
    expect(r.healed).toBe(15);
  });
});

describe("Crush Chitin, through executeNpcSelfCandidate", () => {
  it("ignores the first 5 of resistance for the one application and restores it, and a failure applies the -2 AC effect", async () => {
    const item = realItem("Crush Chitin", "Khravgodon");
    globalThis.fromUuid = vi.fn(async () => ({ toObject: () => ({ type: "effect", name: "Effect: Crush Chitin", flags: {}, system: { rules: [], duration: { value: 1, unit: "rounds", expiry: "turn-start" } } }), slug: "effect-crush-chitin", system: { rules: [] } }));
    const v = pc({ resist: [{ type: "piercing", value: 8 }, { type: "fire", value: 5 }] });
    const w = world(item, { victims: [v] });
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(v.actor.seenResist[0]).toEqual([{ type: "piercing", value: 3 }, { type: "fire", value: 5 }]);
    expect(v.actor.attributes.resistances).toEqual([{ type: "piercing", value: 8 }, { type: "fire", value: 5 }]);
    expect(globalThis.fromUuid).toHaveBeenCalledWith("Compendium.pf2e.bestiary-effects.Item.7OJrBAEah6YFLzcK");
    expect(v.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a success applies no effect", async () => {
    const item = realItem("Crush Chitin", "Khravgodon");
    outcome = "success";
    const v = pc();
    await run(world(item, { victims: [v] }), item);
    expect(v.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("Suck Innards, through executeNpcSelfCandidate", () => {
  it("heals 10 when the creature takes at least 12; not when the roll is under 12", async () => {
    let item = realItem("Suck Innards", "Rakkatak");
    total = 15;
    let w = world(item, { npcActor: { hp: 10, max: 50 }, victims: [pc({ conds: { paralyzed: 1 } })], grabs: {} });
    expect((await run(w, item)).healed).toBe(10);
    item = realItem("Suck Innards", "Rakkatak");
    total = 11;
    w = world(item, { npcActor: { hp: 10, max: 50 }, victims: [pc({ conds: { paralyzed: 1 } })], grabs: {} });
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(hpOf(w.actor).value).toBe(10);
  });
  it("a hit that takes the target to 0 counts its full rolled damage (overkill)", async () => {
    const item = realItem("Suck Innards", "Rakkatak");
    total = 15;
    const w = world(item, { npcActor: { hp: 10, max: 50 }, victims: [pc({ hp: 5, max: 60, conds: { unconscious: 1 } })], grabs: {} });
    expect((await run(w, item)).healed).toBe(10);
  });
});
