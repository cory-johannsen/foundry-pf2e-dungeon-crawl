import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";

// #3377: Siphon Mind through executeNpcSelfCandidate: the Will save slug and the ability traits reach rollSaveWithReactions; the real Ilakni item and the shipped table.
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
    update: vi.fn(async (changes) => { for (const [k, v] of Object.entries(changes)) if (k === "system.attributes.hp.value") actor.system.attributes.hp.value = v; }),
    toggleStatusEffect: vi.fn(async () => {}),
    getRollData: () => ({}),
    createEmbeddedDocuments: vi.fn(async () => []),
    saves: { will: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) }, fortitude: { dc: { value: 20 }, roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); return { total: 18, dice: [] }; }) } },
  };
  return actor;
}

let nextId = 0;
function realItem() {
  const f = JSON.parse(readFileSync(`${data.packsDir}/gatewalkers-bestiary/book-3-dreamers-of-the-nameless-spires/ilakni.json`, "utf8")).items.find((i) => i.name === "Siphon Mind");
  const id = `item${nextId++}`;
  const item = structuredClone(f);
  return { ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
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

const willingPc = (o = {}) => ({ id: "v1", ...(o.square ? { square: o.square } : {}), actor: actorOf("v1", { type: "character", hp: 60, max: 60, willing: true, ...o }) });
const noGrabs = { c1: { targets: [] } };
const worldOf = (item, victims, extra = {}) => world(item, { victims, grabs: noGrabs, ...extra });
const offeredIds = async (w, item) => (await grabSaveCandidates(w.combat, w.npc, item)).map((l) => l.target.id);

describe("Siphon Mind, through executeNpcSelfCandidate", () => {
  it("a flagged-willing adjacent PC is offered; the same PC one square too far, or unflagged and conscious, is not", async () => {
    const item = realItem();
    expect(await offeredIds(worldOf(item, [willingPc()]), item)).toEqual(["v1"]);
    expect(await offeredIds(worldOf(item, [willingPc({ square: 4 })]), item)).toEqual([]);
    expect(await offeredIds(worldOf(item, [willingPc({ willing: false })]), item)).toEqual([]);
  });
  it("a failure rolls a WILL save at DC 30 (never Fortitude), 6d6 mental damage and Stupefied 1", async () => {
    const item = realItem();
    const w = worldOf(item, [willingPc()]);
    const r = await run(w, item);
    const victim = w.who("v1").actor;
    expect(r.performed).toBe(true);
    expect(victim.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(victim.saves.will.roll.mock.calls[0][0].dc.value).toBe(30);
    expect(victim.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(victim.saves.will.roll.mock.calls[0][0].extraRollOptions).toEqual(expect.arrayContaining(["mental", "occult", "damaging-effect", "inflicts:stupefied"])); // the ability's traits and the @Check's own options
    expect(rolled).toEqual(["(6d6)[mental]"]);
    expect(victim.getCondition("stupefied").value).toBe(1);
  });
  it("a critical failure: 12d6 and Stupefied 2; an existing Stupefied 3 rises to the cap of 4", async () => {
    outcome = "criticalFailure";
    let item = realItem();
    let w = worldOf(item, [willingPc()]);
    await run(w, item);
    expect(rolled).toEqual(["(12d6)[mental]"]);
    expect(w.who("v1").actor.getCondition("stupefied").value).toBe(2);
    item = realItem();
    w = worldOf(item, [willingPc({ conds: { stupefied: 3 } })]);
    await run(w, item);
    expect(w.who("v1").actor.getCondition("stupefied").value).toBe(4);
  });
  it("a critical success deals nothing and records the 24-hour window for that target only", async () => {
    outcome = "criticalSuccess";
    const item = realItem();
    const w = worldOf(item, [willingPc(), { ...willingPc(), id: "v2", actor: actorOf("v2", { type: "character", hp: 60, max: 60, willing: true }) }]);
    const first = await run(w, item, "v1");
    expect(first.performed).toBe(true);
    expect(rolled).toEqual([]);
    expect(getNpcAbilityImmunityUntil(w.combat, item.id, "v1")).toBeGreaterThan(0);
    expect(getNpcAbilityImmunityUntil(w.combat, item.id, "v2")).toBe(0);
    expect(await offeredIds(w, item)).toEqual(["v2"]);
  });
});
