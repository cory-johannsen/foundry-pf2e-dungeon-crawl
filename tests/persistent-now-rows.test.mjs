import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3600: the persistent-damage-now abilities through executeNpcSelfCandidate: the real pack items and the shipped grab-save table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);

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
function actorOf(id, { type = "npc", hp = 20, max = 50, temp = 0, conds = {}, resist = [], willing = false } = {}) {
  const store = new Map(Object.entries(conds).map(([slug, value]) => [slug, { slug, value, system: {} }]));
  const seenResist = [];
  const actor = {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: hp, max, temp } }, traits: { value: [] } },
    attributes: { resistances: resist.map((r) => ({ ...r })), weaknesses: [], immunities: [] },
    seenResist,
    getFlag: (scope, key) => (scope === MODULE && key === "willing" && willing ? true : undefined),
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = store.get(slug) ?? { slug, value: 0, system: {}, setFlag: async () => {} }; c.value += value; store.set(slug, c); return c; }),
    applyDamage: vi.fn(async ({ damage }) => {
      seenResist.push(actor.attributes.resistances.map((r) => ({ type: r.type, value: r.value })));
      const h = actor.system.attributes.hp;
      const amount = typeof damage === "object" ? damage.total : damage; // a number is a heal when negative
      h.value = Math.max(0, Math.min(h.max, h.value - amount));
    }),
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) { if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; if (k === "system.attributes.hp.temp") actor.system.attributes.hp.temp = v; } }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { will: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) }, reflex: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) }, fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

let nextId = 0;
function realItem(file, name) {
  const f = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8")).items.find((i) => i.name === name);
  const id = `item${nextId++}`;
  const item = structuredClone(f);
  return { ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}
const tissueItem = () => realItem("lost-omens-bestiary/impossible-lands/fleshforged-conformer.json", "Tissue Siphon");

function world(item, { npcActor = {}, victims = [], grabs = null } = {}) {
  const actor = actorOf("c1", npcActor);
  actor.items = [item]; actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { x: (c.square ?? 1) * 100, y: 0, width: 1, height: 1, disposition: c.disposition ?? 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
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



const target = (o = {}) => ({ id: "v1", actor: actorOf("v1", { type: "character", hp: 60, max: 60, willing: true, ...o }) });
const noGrabs = { c1: { targets: [] } };
const worldOf = (item, victims, extra = {}) => world(item, { victims, grabs: noGrabs, ...extra });

/** A live-shaped persistent bleed condition: onEndTurn posts the system's tick message (origin uuid = the condition's), applies no HP. */
function addBleed(actor, roll) {
  const uuid = `Actor.${actor.id}.Item.pd-bleed`;
  const c = { id: "pd-bleed", uuid, slug: "persistent-damage", type: "condition", active: true, system: { slug: "persistent-damage", persistent: { formula: "1d6", damageType: "bleed", dc: 15 } },
    onEndTurn: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { origin: { uuid } } }, rolls: [{ total: roll, options: { evaluatePersistent: true } }] }); }), rollRecovery: vi.fn() };
  actor.itemTypes.condition.push(c);
  return c;
}

describe("Tissue Siphon, through executeNpcSelfCandidate (#3600)", () => {
  it("a failed save makes a bleeding PC Drained 1 AND take its persistent bleed now: the system's own tick is applied, the condition stays", async () => {
    const item = tissueItem();
    const v = target();
    const bleed = addBleed(v.actor, 5);
    const w = worldOf(item, [v]);
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(v.actor.getCondition("drained").value).toBe(1);
    expect(bleed.onEndTurn).toHaveBeenCalledTimes(1);
    expect(v.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(v.actor.system.attributes.hp.value).toBe(55);
    expect(v.actor.itemTypes.condition).toContain(bleed);
    expect(bleed.rollRecovery).not.toHaveBeenCalled();
  });
  it("a success takes nothing; a flagged-willing PC with no bleed gets Drained 1 and no tick", async () => {
    outcome = "success";
    let item = tissueItem();
    const bleeding = target();
    const bleed = addBleed(bleeding.actor, 5);
    await run(worldOf(item, [bleeding]), item);
    expect(bleed.onEndTurn).not.toHaveBeenCalled();
    outcome = "failure";
    item = tissueItem();
    const clean = target();
    const w = worldOf(item, [clean]);
    await run(w, item);
    expect(clean.actor.getCondition("drained").value).toBe(1);
    expect(clean.actor.applyDamage).not.toHaveBeenCalled();
  });
});

const bushItem = () => realItem("fall-of-plaguestone/bloodlash-bush.json", "Blood Siphon");
const thiefItem = () => realItem("pathfinder-monster-core-2/hārakasura.json", "Wound Thief");

describe("Blood Siphon, through executeNpcSelfCandidate (#3600)", () => {
  it("a failed basic Reflex save: the victim takes the roll of its bleed at once, the bush regains double the damage dealt; the bleed stays", async () => {
    const item = bushItem();
    const v = target();
    const bleed = addBleed(v.actor, 5);
    const w = worldOf(item, [v], { npcActor: { hp: 5, max: 100 } });
    total = 4; // the persistent amount's evaluated roll
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(rolled).toContain("(1d6)[persistent,bleed]".replace("1d6", rolled.find((f) => /persistent,bleed/.test(f))?.match(/\((\d+)\)/)?.[1] ?? "x"));
    expect(hpOf(v.actor).value).toBe(56); // 60 - 4
    expect(hpOf(w.actor).value).toBe(13); // 5 + 2 * 4
    expect(v.actor.itemTypes.condition).toContain(bleed);
    expect(bleed.onEndTurn).not.toHaveBeenCalled(); // not a tick
  });
  it("a success halves it; a victim with no bleed is not offered; one beyond 20 feet is not offered", async () => {
    outcome = "success";
    total = 4;
    let item = bushItem();
    const v = target();
    addBleed(v.actor, 5);
    const w = worldOf(item, [v], { npcActor: { hp: 5, max: 100 } });
    await run(w, item);
    expect(hpOf(v.actor).value).toBe(58);
    expect(hpOf(w.actor).value).toBe(9);
    item = bushItem();
    const clean = target();
    const w2 = worldOf(item, [clean]);
    expect((await grabSaveCandidates(w2.combat, w2.npc, item)).map((c) => c.target.id)).toEqual([]);
    item = bushItem();
    const far = { ...target(), square: 6 }; // 30 feet
    addBleed(far.actor, 5);
    const w3 = worldOf(item, [far]);
    expect((await grabSaveCandidates(w3.combat, w3.npc, item)).map((c) => c.target.id)).toEqual([]);
  });
});

describe("Wound Thief, through executeNpcSelfCandidate (#3600)", () => {
  it("an unholy harakasura: the adjacent bleeding target takes its bleed now (the system's tick), the harakasura gains that many temporary Hit Points", async () => {
    const item = thiefItem();
    const v = target();
    const bleed = addBleed(v.actor, 6);
    const w = worldOf(item, [v]);
    w.actor.system.traits.value = ["unholy"];
    w.actor.traits = new Set(["unholy"]);
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(bleed.onEndTurn).toHaveBeenCalledTimes(1);
    expect(hpOf(v.actor).value).toBe(54);
    expect(hpOf(w.actor).temp).toBe(6);
    expect(v.actor.itemTypes.condition).toContain(bleed);
  });
  it("a harakasura without the unholy trait is not offered the ability", async () => {
    const item = thiefItem();
    const v = target();
    addBleed(v.actor, 6);
    const w = worldOf(item, [v]);
    w.actor.traits = new Set(["holy"]);
    w.actor.system.traits.value = ["holy"];
    expect((await grabSaveCandidates(w.combat, w.npc, item)).map((c) => c.target.id)).toEqual([]);
  });
});
