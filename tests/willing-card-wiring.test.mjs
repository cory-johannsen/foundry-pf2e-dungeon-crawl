import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, grabSaveCandidates, getNpcAbilityImmunityUntil } from "../scripts/dungeon-combat.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3377: the Vargouille's Kiss and Implant through executeNpcSelfCandidate: the real pack items, the shipped grab-save and affliction tables.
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
function realItem(file, name) {
  const f = JSON.parse(readFileSync(`${data.packsDir}/${file}`, "utf8")).items.find((i) => i.name === name);
  const id = `item${nextId++}`;
  const item = structuredClone(f);
  return { ...item, id, uuid: `Actor.c1.Item.${id}`, slug: null, system: { ...item.system }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
}
const kissItem = () => realItem("crown-of-the-kobold-king-bestiary/vargouille.json", "Vargouille's Kiss");
const shiftItem = () => realItem("pathfinder-npc-core/courtier/knight.json", "Warding Shift");
const implantItem = () => realItem("pathfinder-bestiary-2/xill.json", "Implant");

function world(item, { npcActor = {}, victims = [], grabs = null } = {}) {
  const actor = actorOf("c1", npcActor);
  actor.items = [item]; actor.itemTypes.action = [item];
  const tok = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: c.actor, toggleDefeated: vi.fn(async () => {}), token: { id: `t-${c.id}`, x: (c.square ?? 1) * 100, y: (c.row ?? 0) * 100, width: 1, height: 1, update: vi.fn(async function (changes) { Object.assign(this, changes); }), disposition: c.disposition ?? 1, setFlag: vi.fn(async () => {}), getFlag: () => undefined } });
  const npc = { id: "c1", name: "c1", isDefeated: false, actor, token: { id: "t-c1", x: 0, y: 0, width: 1, height: 1, disposition: -1, update: vi.fn(async function (changes) { Object.assign(this, changes); }) } };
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

describe("Implant, through executeNpcSelfCandidate", () => {
  it("an adjacent flagged-willing PC is offered; running it posts the card, a GM note, and keeps the same PC from being offered again", async () => {
    const item = implantItem();
    const w = worldOf(item, [willingPc()]);
    expect(await offeredIds(w, item)).toEqual(["v1"]);
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(getNpcAbilityImmunityUntil(w.combat, item.id, "v1")).toBeGreaterThan(0);
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a conscious unflagged PC and a willing one that is out of reach are not offered", async () => {
    const item = implantItem();
    expect(await offeredIds(worldOf(item, [willingPc({ willing: false })]), item)).toEqual([]);
    expect(await offeredIds(worldOf(item, [willingPc({ square: 4 })]), item)).toEqual([]);
  });
});

// The Kiss starts the reviewed disease: afflictions.mjs rolls the save and writes the marker through the module's own affliction deps.
function withMarkerStore(actor) {
  const made = [];
  actor.createEmbeddedDocuments = vi.fn(async (_type, sources) => sources.map((src, i) => {
    const doc = { id: `aff${made.length + i}`, type: "effect", name: src.name, flags: structuredClone(src.flags ?? {}), system: structuredClone(src.system ?? {}), update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) { if (k.startsWith(`flags.${MODULE}.`)) { this.flags[MODULE] ??= {}; this.flags[MODULE][k.slice(`flags.${MODULE}.`.length)] = v; } else if (k === "name") this.name = v; } }), delete: vi.fn(async () => {}) };
    made.push(doc);
    actor.itemTypes.effect.push(doc);
    return doc;
  }));
  return made;
}
describe("the Vargouille's Kiss, through executeNpcSelfCandidate", () => {
  beforeEach(() => {
    const table = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
    globalThis.fetch = vi.fn(async (url) => ({ ok: true, json: async () => (String(url).includes("npc-afflictions") ? table : {}) }));
  });
  it("offers a flagged-willing adjacent humanoid; a failed Fortitude DC 18 save starts the disease marker on it", async () => {
    const item = kissItem();
    const v = willingPc();
    v.actor.system.traits.value = ["humanoid"];
    v.actor.traits = new Set(["humanoid"]);
    const made = withMarkerStore(v.actor);
    const w = worldOf(item, [v]);
    expect(await offeredIds(w, item)).toEqual(["v1"]);
    outcome = "failure";
    const r = await run(w, item);
    expect(r.performed).toBe(true);
    expect(v.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(v.actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(18);
    expect(made).toHaveLength(1);
    expect(made[0].flags[MODULE].affliction).toMatchObject({ slug: "vargouilles-kiss" });
    // already carrying it: no longer offered
    expect(await offeredIds(w, item)).toEqual([]);
  });
  it("a non-humanoid willing creature and a conscious unflagged humanoid are not offered", async () => {
    const item = kissItem();
    const animal = willingPc();
    animal.actor.system.traits.value = ["animal"];
    animal.actor.traits = new Set(["animal"]);
    expect(await offeredIds(worldOf(item, [animal]), item)).toEqual([]);
    const awake = willingPc({ willing: false });
    awake.actor.traits = new Set(["humanoid"]);
    expect(await offeredIds(worldOf(item, [awake]), item)).toEqual([]);
  });
});

describe("Warding Shift, through grabSaveCandidates", () => {
  const ally = (o = {}) => ({ id: "al", disposition: -1, actor: actorOf("al", { type: "npc", hp: 30, max: 30, ...o }), ...(o.square ? { square: o.square } : {}) });
  const enemy = (o = {}) => ({ id: "v1", actor: actorOf("v1", { type: "character", hp: 60, max: 60, ...o }) });
  it("offers an adjacent ally on the user's own side (the pool is its allies, not its opponents); an opponent next to it is not a target", async () => {
    const item = shiftItem();
    expect(await offeredIds(worldOf(item, [ally(), enemy({ willing: true })]), item)).toEqual(["al"]);
  });
  it("an ally two squares away, and a player character on its side without the flag, are not offered; with the flag it is", async () => {
    const item = shiftItem();
    expect(await offeredIds(worldOf(item, [ally({ square: 4 })]), item)).toEqual([]);
    const pcAlly = (willing) => ({ id: "pa", disposition: -1, actor: actorOf("pa", { type: "character", hp: 60, max: 60, willing }) });
    expect(await offeredIds(worldOf(item, [pcAlly(false)]), item)).toEqual([]);
    expect(await offeredIds(worldOf(item, [pcAlly(true)]), item)).toEqual(["pa"]);
  });
  const at = (w, id) => [w.who(id).token.x / 100, w.who(id).token.y / 100];
  it("running it moves the ally 5 ft to the first legal cell and Steps the user into the square it left (#3671); one card, no GM note", async () => {
    const item = shiftItem();
    const w = worldOf(item, [ally()]);
    const r = await run(w, item, "al");
    expect(r.performed).toBe(true);
    expect(at(w, "al")).toEqual([2, 0]); // east: the first free cell in row-major order (north row is off the scene, west is the user)
    expect(at(w, "c1")).toEqual([1, 0]); // the user Stepped into the vacated square
    expect(r.text).toMatch(/moves al 5 ft east and Steps/);
    expect(r.gmNote ?? "").not.toMatch(/by hand/);
    expect(w.who("al").token.update).toHaveBeenCalledTimes(1);
    expect(w.npc.token.update).toHaveBeenCalledTimes(1);
  });
  it("a foe that reaches the vacated square but not the user's own: the ally goes where no foe reaches it and the user stays put", async () => {
    const item = shiftItem();
    const foe = { ...enemy({ type: "npc" }), id: "foe", square: 2, row: 1 };
    const w = worldOf(item, [ally(), foe]);
    const r = await run(w, item, "al");
    expect(r.performed).toBe(true);
    expect(at(w, "al")).toEqual([0, 1]); // the first cell out of the foe's reach
    expect(at(w, "c1")).toEqual([0, 0]); // the vacated square is in the foe's reach and the user's is not: it stays
    expect(r.text).toMatch(/stays put/);
    expect(w.npc.token.update).not.toHaveBeenCalled();
  });
  it("no legal cell, no offer: every neighbour of the ally occupied", async () => {
    const item = shiftItem();
    const fill = ([square, row], i) => ({ ...ally(), id: `f${i}`, square, row });
    const w = worldOf(item, [ally(), ...[[2, 0], [0, 1], [1, 1], [2, 1]].map(fill)]);
    expect(await offeredIds(w, item)).not.toContain("al"); // no free neighbour: the ally cannot be moved, so it is not a target
  });
  it("a hazard Region on the first cell sends the ally to the next legal one (never into a hazard)", async () => {
    const item = shiftItem();
    const w = worldOf(item, [ally()]);
    w.combat.scene.regions = [{ id: "h", getFlag: (m, k) => (m === MODULE && k === "hazardous" ? true : undefined), testPoint: (p) => p.x >= 200 && p.x < 300 && p.y >= 0 && p.y < 100 }];
    await run(w, item, "al");
    expect(at(w, "al")).toEqual([0, 1]); // east (2,0) is a hazard cell: the next free one
  });
  it("a throwing write posts a GM note naming what did not move; the action is spent", async () => {
    const item = shiftItem();
    const w = worldOf(item, [ally()]);
    w.who("al").token.update = vi.fn(async () => { throw new Error("locked"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await run(w, item, "al");
    warn.mockRestore();
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/al.*could not be moved/);
    expect(at(w, "c1")).toEqual([0, 0]); // the user does not Step into a square the ally never left
  });
});
