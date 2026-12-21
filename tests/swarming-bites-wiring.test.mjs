import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateSwarmingBitesTable, setSwarmingBitesTable } from "../scripts/swarming-bites.mjs";
import { validateGrabSaveTable, setGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { validateEventTable, setEventTable } from "../scripts/npc-event-history.mjs";
import { buildEvent, appendEvent, getCreatureLog, setCreatureLog } from "../scripts/creature-events.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { swarmDoc } from "./helpers/swarm-pack.mjs";

// #2799 Task 4: Swarming Bites, Blood Drain and Suck Blood through the REAL offer and execution path: the real pf2e 8.7.2 swarm items, the three
// reviewed tables, computeNpcSelfEntries (the vocabulary source), buildNpcSelfVocabulary / buildNpcSelfCandidates, executeNpcSelfCandidate, the real
// executor, the real affliction pipeline, the real Blood Drain apply, the real creature event builder and the real event-history offer.
// STUBS (disclosed): dice (every DamageRoll totals a scripted number), the victims' saves (a scripted degree through the saves' roll chat message) and
// the actors' HP arithmetic (applyDamage lowers temp HP then HP by the roll's total, a negative total heals) and the heal Roll (a flat number). Foundry itself is not present.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const BITES = validateSwarmingBitesTable(load("data/npc-swarming-bites.json")).entries;
const GRAB = validateGrabSaveTable(load("data/npc-grab-save-abilities.json")).entries;
const EVENTS = validateEventTable(load("data/npc-event-history-abilities.json")).entries;
const AFFLICTIONS = load("data/npc-afflictions.json");
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;
const TOTALS = { "7d8": 40, "(2d4+7)": 12, "9d6": 31 };
const ROLLS = [];

beforeEach(() => {
  installGlobals();
  setSwarmingBitesTable(BITES);
  setGrabSaveTable(GRAB);
  setEventTable(EVENTS);
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => AFFLICTIONS }));
  ROLLS.length = 0;
  class DamageRoll {
    constructor(formula, total = null) { this.formula = formula; this.total = total; if (total === null) ROLLS.push(formula); }
    async evaluate() { const key = Object.keys(TOTALS).find((k) => this.formula.includes(k)); this.total = TOTALS[key] ?? 7; return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, Math.floor(this.total * mult)); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  globalThis.Roll = class { constructor(formula) { this.formula = formula; } async evaluate() { this.total = Number(this.formula) || 0; return this; } async toMessage() {} }; // the system's heal roll (a flat number)
});
afterEach(() => { setSwarmingBitesTable(null); setGrabSaveTable(null); setEventTable(null); });

class Coll {
  constructor(list) { this.contents = list; }
  [Symbol.iterator]() { return this.contents[Symbol.iterator](); }
  find(fn) { return this.contents.find(fn); }
  get(id) { return this.contents.find((i) => i.id === id); }
  filter(fn) { return this.contents.filter(fn); }
}

/** A live-shaped creature: `traits` a Set, `system.traits.value` an Array, derived `attributes`, a Collection of items, scripted saves. */
function creature(id, { hp = 100, max = 100, type = "character", traits = [], cls = null, reflex = "failure", fort = "failure", immune = [], conds = {} } = {}) {
  const pool = { value: hp, max, temp: 0 };
  const held = Object.entries(conds).map(([slug, value]) => ({ slug, value, id: `c-${id}-${slug}`, active: true }));
  const roll = (outcomeOf) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomeOf() } } } }); return { total: 15, dice: [] }; });
  const actor = {
    id: `actor-${id}`, name: id, uuid: `Actor.actor-${id}`, type, flags: {}, items: new Coll([]), itemTypes: { action: [], effect: [], condition: [] },
    traits: new Set(traits), class: cls ? { slug: cls } : null,
    system: { attributes: { hp: pool, immunities: immune }, traits: { value: traits, size: { value: "med" } } },
    attributes: { hp: pool, resistances: [], weaknesses: [], immunities: immune },
    conditions: held, getRollData: () => ({}), getCondition: (slug) => held.find((c) => c.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug, { value = 1 } = {}) => { const c = held.find((x) => x.slug === slug); if (c) { c.value += value; return c; } const n = { slug, value, id: `c-${id}-${slug}`, active: true }; held.push(n); return n; }),
    decreaseCondition: vi.fn(async (slug) => { const i = held.findIndex((c) => c.slug === slug); if (i >= 0) held.splice(i, 1); }),
    deleteEmbeddedDocuments: vi.fn(async () => []),
    applyDamage: vi.fn(async ({ damage }) => { const t = Number(damage?.total ?? damage) || 0; if (t < 0) { pool.value = Math.min(pool.max, pool.value - t); return; } const fromTemp = Math.min(pool.temp, t); pool.temp -= fromTemp; pool.value = Math.max(0, pool.value - (t - fromTemp)); }),
    update: vi.fn(async (changes) => { if ("system.attributes.hp.temp" in changes) pool.temp = changes["system.attributes.hp.temp"]; if ("system.attributes.hp.value" in changes) pool.value = changes["system.attributes.hp.value"]; }),
    saves: { reflex: { dc: { value: 20 }, roll: roll(() => reflex) }, fortitude: { dc: { value: 20 }, roll: roll(() => fort) } },
  };
  let made = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => { const doc = { ...d, id: `doc-${id}-${++made}`, flags: structuredClone(d.flags ?? {}), update: vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) { if (k.startsWith("flags.")) { const [, mod, key] = k.split("."); doc.flags[mod] ??= {}; doc.flags[mod][key] = structuredClone(v); } } }) }; actor.itemTypes.effect.push(doc); return doc; }));
  return actor;
}

/** The swarm world: a 2x2 token at the origin carrying its real items (Collection shape), plus creatures `{ id, gx, gy, ally?, defeated?, ...creature opts }`. */
function world({ swarm = "Mandragora Swarm", creatures = [], actions = 3, hp = null, round = 2 } = {}) {
  const doc = swarmDoc(swarm);
  const items = doc.items.filter((i) => i.type === "action").map((src, n) => ({
    ...structuredClone(src), id: `it${n}`, uuid: `Actor.swarm.Item.it${n}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  }));
  const actor = creature("swarm", { type: "npc", hp: hp ?? doc.system.attributes.hp.value, max: doc.system.attributes.hp.max });
  actor.name = swarm;
  actor.items = new Coll(items);
  actor.itemTypes.action = items;
  actor.system.attributes.hp.max = doc.system.attributes.hp.max;
  const swarmC = { id: "swarm", name: swarm, isDefeated: false, actor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1, elevation: 0 } };
  const mk = (c) => ({ id: c.id, name: c.id, isDefeated: c.defeated ?? false, actor: creature(c.id, c), token: { id: `t-${c.id}`, x: c.gx * GRID, y: c.gy * GRID, width: 1, height: 1, disposition: c.ally ? -1 : 1, elevation: 0, getFlag: () => undefined } });
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "swarm", round, turn: 0, mapIncrement: 0, actionsRemaining: actions, lastAction: null }, abilityRecharge: {} };
  const combatants = [swarmC, ...creatures.map(mk)];
  const combat = {
    id: "combat1", round, turn: 0, scene: { grid: { size: GRID, distance: 5 }, walls: { contents: [] } }, combatants, turns: combatants, flags, started: true,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
  };
  for (const c of combatants) c.combat = combat;
  Object.defineProperty(combat, "combatant", { get: () => combatants.find((c) => c.id === "swarm") });
  return { combat, swarm: swarmC, actor, items, who: (id) => combatants.find((c) => c.id === id), item: (n) => items.find((i) => i.name === n) };
}

async function offered(w, remaining = 3, slug = "swarming-bites") {
  const entries = await computeNpcSelfEntries(w.combat, w.swarm, remaining);
  const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
  const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: vocabulary.filter((v) => v.slug === slug).map(() => ({ type: "npcSelf", slug })) });
  return { entries, vocabulary, candidates };
}
const bitesOf = (list) => list.filter((e) => e.family === "swarmingBites");
/** What the funnel (applyAgentDecision -> recordCreatureEvent) writes into the creature log for an ability the swarm just used. */
async function logResult(w, candidate, result) {
  const log = getCreatureLog(w.combat, "swarm");
  await setCreatureLog(w.combat, "swarm", appendEvent(log, buildEvent(candidate, result, { round: w.combat.round, index: log.current.length, worldTime: 1000, name: candidate.name })));
}
const effectFlags = (w, id, key) => w.who(id).actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.[key]);
const HP = (w, id) => w.who(id).actor.system.attributes.hp.value;

describe("the offer through the real vocabulary", () => {
  it.each([["Mandragora Swarm"], ["Flea Swarm"]])("%s: Swarming Bites is offered, one entry naming the creatures in its space, and a creature outside, an ally and a defeated one are not in it", async (name) => {
    const w = world({ swarm: name, creatures: [{ id: "a", gx: 1, gy: 1 }, { id: "b", gx: 0, gy: 0 }, { id: "far", gx: 5, gy: 5 }, { id: "ally", gx: 1, gy: 0, ally: true }, { id: "dead", gx: 0, gy: 1, defeated: true }] });
    const { entries, candidates } = await offered(w);
    expect(bitesOf(entries)).toHaveLength(1);
    expect(bitesOf(entries)[0]).toMatchObject({ name: "Swarming Bites", cost: 1, affectedIds: ["a", "b"], itemId: w.item("Swarming Bites").id });
    expect(bitesOf(candidates)).toHaveLength(1);
    expect(bitesOf(candidates)[0]).toMatchObject({ type: "npcSelf", family: "swarmingBites" });
  });
  it("is not offered with nobody in the space, and nothing else is offered in its place; Blood Drain is never offered on its own", async () => {
    const w = world({ creatures: [{ id: "far", gx: 5, gy: 5 }] });
    const { entries } = await offered(w);
    expect(entries.filter((e) => /bites|blood drain/i.test(e.name))).toEqual([]);
    const w2 = world({ creatures: [{ id: "a", gx: 0, gy: 0, traits: ["demon"] }] });
    expect((await offered(w2)).entries.filter((e) => /blood drain/i.test(e.name))).toEqual([]);
  });
  it("is not offered when the text changed or the table did not load, and the item never falls through to the parser", async () => {
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    w.item("Swarming Bites").system.description.value = w.item("Swarming Bites").system.description.value.replace("7d8", "8d8");
    expect(bitesOf((await offered(w)).entries)).toEqual([]);
    setSwarmingBitesTable([]);
    const w2 = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    expect(bitesOf((await offered(w2)).entries)).toEqual([]);
  });
  it("is not offered with no action left", async () => {
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    expect(bitesOf((await offered(w, 0)).entries)).toEqual([]);
  });
});

describe("the Mandragora Swarm end to end", () => {
  async function bite(w) {
    const { candidates } = await offered(w);
    const candidate = bitesOf(candidates)[0];
    const result = await executeNpcSelfCandidate(w.combat, w.swarm, candidate);
    return { candidate, result };
  }
  const POISON_MARKERS = (w, id) => effectFlags(w, id, "affliction").map((e) => e.flags[MODULE].affliction.slug);

  it("each enemy in the space saves once; damage 7d8 by degree; the exposure follows the save; Blood Drain fires once per damaged enemy", async () => {
    const w = world({ hp: 100, creatures: [
      { id: "demon", gx: 0, gy: 0, traits: ["demon"], reflex: "failure", fort: "failure" },
      { id: "human", gx: 1, gy: 1, traits: ["humanoid"], reflex: "success" },
      { id: "lucky", gx: 1, gy: 0, reflex: "criticalSuccess" },
      { id: "out", gx: 4, gy: 4 }, { id: "ally", gx: 0, gy: 1, ally: true },
    ] });
    const { result } = await bite(w);
    expect(result).toMatchObject({ performed: true, attacks: 0, damagedIds: ["demon", "human"] });
    expect(ROLLS.filter((f) => f.includes("7d8"))).toHaveLength(1); // rolled once
    // 7d8 = 40: failure full, success half, critical success none; outside and ally untouched. The demon then takes Blood Drain's 31 and the
    // venom's stage 1 (4d6, stubbed to 7) on its failed Fortitude save.
    expect([HP(w, "demon"), HP(w, "human"), HP(w, "lucky"), HP(w, "out"), HP(w, "ally")]).toEqual([100 - 40 - 31 - 7, 80 - 31, 100, 100, 100]);
    // exposure: only the failure
    expect(POISON_MARKERS(w, "demon")).toEqual(["mandragora-swarm-venom"]);
    expect(POISON_MARKERS(w, "human")).toEqual([]);
    expect(POISON_MARKERS(w, "lucky")).toEqual([]);
    // Blood Drain: 9d6 untyped (31) once per damaged enemy; Drained 2 until healed on each
    expect(ROLLS.filter((f) => f.includes("9d6"))).toHaveLength(2);
    expect(effectFlags(w, "demon", "untilHealed")).toHaveLength(1);
    expect(effectFlags(w, "demon", "untilHealed")[0].flags[MODULE].untilHealed).toMatchObject({ conditionSlug: "drained", value: 2 });
    expect(effectFlags(w, "human", "untilHealed")).toHaveLength(1);
    expect(effectFlags(w, "lucky", "untilHealed")).toEqual([]);
    expect(effectFlags(w, "out", "untilHealed")).toEqual([]);
    // temp HP only from the demon (31); the humanoid gives none
    expect(w.actor.system.attributes.hp.temp).toBe(31);
    expect(w.item("Swarming Bites").toMessage).toHaveBeenCalledTimes(1);
  });
  it("a fey and a sorcerer (a PC's class) each give temp HP; the larger-of rule keeps the biggest, never summing", async () => {
    const w = world({ creatures: [{ id: "fey", gx: 0, gy: 0, traits: ["fey"] }, { id: "sorc", gx: 1, gy: 0, cls: "sorcerer" }] });
    await bite(w);
    expect(w.actor.system.attributes.hp.temp).toBe(31);
  });
  it("the swarm's Blood Drain does not fire for an enemy that took no damage (a critical success), and the log's damagedIds says who", async () => {
    const w = world({ creatures: [{ id: "lucky", gx: 0, gy: 0, reflex: "criticalSuccess" }] });
    const { candidate, result } = await bite(w);
    expect(result.damagedIds).toEqual([]);
    expect(ROLLS.filter((f) => f.includes("9d6"))).toHaveLength(0);
    await logResult(w, candidate, result);
    expect(getCreatureLog(w.combat, "swarm").current.at(-1)).toMatchObject({ name: "Swarming Bites", targetIds: ["lucky"], damagedIds: [] });
  });
  it("#3249: a player character the bite drops to 0 HP (dying) is still exposed and Blood Drained, and the temp HP is the plain larger-of write", async () => {
    const w = world({ creatures: [{ id: "pc", gx: 0, gy: 0, hp: 30, traits: ["demon"], reflex: "failure", fort: "failure" }] });
    const { result } = await bite(w);
    expect(result.damagedIds).toEqual(["pc"]);
    expect(w.who("pc").isDefeated).toBe(false);
    expect(w.who("pc").actor.getCondition("dying")).toBeTruthy();
    expect(POISON_MARKERS(w, "pc")).toEqual(["mandragora-swarm-venom"]);
    expect(effectFlags(w, "pc", "untilHealed")).toHaveLength(1);
    expect(w.actor.system.attributes.hp.temp).toBe(31);
    expect(result.gmNote ?? "").not.toMatch(/by hand/);
  });
  it("an immune creature (poison) takes the damage but is not exposed", async () => {
    const w = world({ creatures: [{ id: "golem", gx: 0, gy: 0, immune: [{ type: "poison" }] }] });
    const { result } = await bite(w);
    expect(result.damagedIds).toEqual(["golem"]);
    expect(POISON_MARKERS(w, "golem")).toEqual([]);
  });
});

describe("the Flea Swarm end to end: Swarming Bites, then Suck Blood", () => {
  it("bites everyone in its space, exposes failures to flea fever, then Suck Blood drains each damaged victim by 1 and heals 3 per victim", async () => {
    const w = world({ swarm: "Flea Swarm", hp: 20, creatures: [{ id: "a", gx: 0, gy: 0, reflex: "failure" }, { id: "b", gx: 1, gy: 1, reflex: "success" }, { id: "c", gx: 1, gy: 0, reflex: "criticalSuccess" }, { id: "out", gx: 4, gy: 0 }] });
    const { candidates } = await offered(w);
    const candidate = bitesOf(candidates)[0];
    const result = await executeNpcSelfCandidate(w.combat, w.swarm, candidate);
    expect(ROLLS.filter((f) => f.includes("(2d4+7)"))).toHaveLength(1);
    expect(result.damagedIds).toEqual(["a", "b"]);
    expect([HP(w, "a"), HP(w, "b"), HP(w, "c"), HP(w, "out")]).toEqual([88, 94, 100, 100]);
    expect(effectFlags(w, "a", "affliction").map((e) => e.flags[MODULE].affliction.slug)).toEqual(["flea-fever"]);
    expect(effectFlags(w, "b", "affliction")).toEqual([]); // a success: no exposure
    await logResult(w, candidate, result);

    const after = await computeNpcSelfEntries(w.combat, w.swarm, 2);
    const suck = after.filter((e) => e.name === "Suck Blood");
    expect(suck).toHaveLength(1);
    expect(suck[0].summary).toMatch(/regains 6 HP/);
    const vocab = buildNpcSelfVocabulary({ npcSelfEntries: after, turnState: null });
    const picked = buildNpcSelfCandidates({ npcSelfVocabulary: vocab, picks: [{ type: "npcSelf", slug: "suck-blood" }] });
    const sucked = await executeNpcSelfCandidate(w.combat, w.swarm, picked.find((c) => c.family === "eventHistory"));
    expect(sucked).toMatchObject({ performed: true, healed: 6 });
    expect(HP(w, "swarm")).toBe(26);
    expect(w.who("a").actor.getCondition("drained").value).toBe(1);
    expect(w.who("b").actor.getCondition("drained").value).toBe(1);
    expect(w.who("c").actor.getCondition("drained")).toBeNull();
  });
  it("Suck Blood is not offered when the Swarming Bites damaged nobody", async () => {
    const w = world({ swarm: "Flea Swarm", hp: 20, creatures: [{ id: "c", gx: 0, gy: 0, reflex: "criticalSuccess" }] });
    const { candidates } = await offered(w);
    const candidate = bitesOf(candidates)[0];
    await logResult(w, candidate, await executeNpcSelfCandidate(w.combat, w.swarm, candidate));
    expect((await computeNpcSelfEntries(w.combat, w.swarm, 2)).filter((e) => e.name === "Suck Blood")).toEqual([]);
  });
});
