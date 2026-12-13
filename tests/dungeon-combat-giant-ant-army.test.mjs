import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyOverwhelmTurnStart } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateCostScaledTable, setCostScaledTable } from "../scripts/npc-cost-scaled-area-save.mjs";
import { validateArmyGrabTable, setArmyGrabTable } from "../scripts/npc-army-grab-table.mjs";
import { recordMandibleFrenzyFailures } from "../scripts/mandible-frenzy-record.mjs";
import { buildEvent, appendEvent, getCreatureLog, setCreatureLog } from "../scripts/creature-events.mjs";
import { grabEntriesOf, currentGrabTargets, recordGrab } from "../scripts/dungeon-strike-riders.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

// #2229: the Giant Ant Army's Grasping Mandibles and Overwhelm through the REAL pipeline: the real pf2e 8.7.2 items
// (tests/fixtures/giant-ant-army-slice.json), the reviewed tables, computeNpcSelfEntries (the vocabulary source),
// buildNpcSelfVocabulary / buildNpcSelfCandidates (agent-candidates.mjs), executeNpcSelfCandidate, the real troop
// segments, grab store and creature event log, and (turn start) the real afflictions pipeline.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/giant-ant-army-slice.json");
const ARMY_TABLE = validateArmyGrabTable(load("data/npc-army-grab-abilities.json")).entries;
const COST_TABLE = validateCostScaledTable(load("data/npc-cost-scaled-area-saves.json")).entries;
const AFFLICTIONS = load("data/npc-afflictions.json");
const MODULE = "pf2e-dungeon-crawl";
const GRID = 100;

beforeEach(() => {
  installGlobals();
  setArmyGrabTable(ARMY_TABLE);
  setCostScaledTable(COST_TABLE);
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => AFFLICTIONS }));
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula) { this.formula = formula; DAMAGE_ROLLS.push(formula); }
    async evaluate() { this.total = 7; return this; }
    async toMessage() {}
    async alter() { return this; }
  }];
  DAMAGE_ROLLS.length = 0;
});
afterEach(() => { setArmyGrabTable(null); setCostScaledTable(null); });
const DAMAGE_ROLLS = [];

/** A pf2e Collection-like: iterates its values and has find/get/contents (the live `actor.items` shape). */
class Coll {
  constructor(list) { this.contents = list; }
  [Symbol.iterator]() { return this.contents[Symbol.iterator](); }
  find(fn) { return this.contents.find(fn); }
  get(id) { return this.contents.find((i) => i.id === id); }
  filter(fn) { return this.contents.filter(fn); }
}

/** One real Giant Ant Army item from the slice: ids, the usage card and (Frenzy) a per-round frequency. */
function armyItem(name, { text = null, actions = null, live = true } = {}) {
  const src = SLICE.items.find((i) => i.name === name);
  const item = structuredClone({ name: src.name, type: "action", system: src.system });
  if (text) item.system.description.value = text;
  if (actions !== null) item.system.actions = { value: actions };
  if (live && item.system.frequency) item.system.frequency.value = item.system.frequency.max; // pf2e prepareBaseData: frequency.value ??= max
  const id = `ant-${name.replace(/\W+/g, "-").toLowerCase()}`;
  return {
    ...item, id, uuid: `Actor.army.Item.${id}`, slug: live ? id.replace(/^ant-/, "") : null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) if (k === "system.frequency.value") this.system.frequency.value = v; }),
  };
}

let athleticsRolls; // [{ total, natural }] the next Athletics check returns, or a function
function victimActor(id, { size = "lg", fortDc = 20, conditions = [], reflexOutcome = "failure", fortOutcome = "failure", sizeShape = "system" } = {}) {
  const hp = { value: 100, max: 100, temp: 0 };
  let n = 0;
  const held = conditions.map((slug) => ({ slug, id: `c-${id}-${++n}`, active: true }));
  const roll = (outcomeOf) => vi.fn(async () => {
    globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomeOf() } } } });
    return { total: 15, dice: [] };
  });
  const actor = {
    id: `actor-${id}`, name: id, uuid: `Actor.actor-${id}`, type: "character", flags: {}, items: new Coll([]), itemTypes: { action: [], effect: [], condition: [] },
    system: { attributes: { hp, immunities: [] }, traits: sizeShape === "system" ? { value: [], size: { value: size } } : { value: [] } },
    ...(sizeShape === "system" ? {} : { size }),
    attributes: { resistances: [], weaknesses: [], immunities: [] },
    conditions: held, getRollData: () => ({}), getCondition: (slug) => held.find((c) => c.slug === slug) ?? null,
    increaseCondition: vi.fn(async (slug) => { const c = { slug, id: `c-${id}-${++n}`, active: true }; held.push(c); return c; }),
    decreaseCondition: vi.fn(async (slug) => { const i = held.findIndex((c) => c.slug === slug); if (i >= 0) held.splice(i, 1); }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { for (const cid of ids) { const i = held.findIndex((c) => c.id === cid); if (i >= 0) held.splice(i, 1); } }),
    applyDamage: vi.fn(async ({ damage }) => { hp.value = Math.max(0, hp.value - damage.total); }),
    saves: {
      reflex: { dc: { value: 20 }, roll: roll(() => reflexOutcome) },
      fortitude: { dc: { value: fortDc }, roll: roll(() => fortOutcome) },
    },
  };
  let created = 0;
  actor.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d) => { const doc = { ...d, id: `marker-${id}-${++created}`, update: vi.fn(async () => {}) }; actor.itemTypes.effect.push(doc); return doc; }));
  return actor;
}

/**
 * The world: the army (Gargantuan troop token 4x4 at the origin), its real items, and victims
 * `{ id, gx, gy, size?, fortDc?, conditions?, defeated?, ... }`. `shape` "live" gives the army the system's derived
 * `hp.thresholds` and an Array `traits.value`; "pack" the compendium shape (thresholds absent, Troop Defenses text only).
 */
function world({ hp = 120, shape = "live", victims = [], actions = 3, itemOverrides = {}, map = 0, turnId = "army", actorName = "Giant Ant Army", round = 2, turn = 0 } = {}) {
  const items = ["Troop Defenses", "Giant Ant Venom", "Grasping Mandibles", "Mandible Frenzy", "Haul Away", "Overwhelm"].map((n) => armyItem(n, { live: shape === "live", ...(itemOverrides[n] ?? {}) }));
  const athletics = { roll: vi.fn(async () => {
    const next = typeof athleticsRolls === "function" ? athleticsRolls() : athleticsRolls;
    if (next === "throw") throw new Error("roll blew up");
    if (!next) return null;
    return { total: next.total, dice: [{ faces: 20, results: [{ result: next.natural ?? 10, active: true }] }] };
  }) };
  const hpBlock = { value: hp, max: 120, temp: 0, details: "(4 segments); Thresholds 80 (3 segments), 40 (2 segments)", ...(shape === "live" ? { thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } : {}) };
  const actor = {
    id: "army-actor", name: actorName, uuid: "Actor.army-actor", type: "npc", flags: {}, items: shape === "live" ? new Coll(items) : items, itemTypes: { action: items, effect: [], condition: [] },
    system: { attributes: { hp: hpBlock }, traits: { value: ["animal", "troop"], size: { value: "grg" } }, details: { level: { value: 7 } } },
    skills: { athletics }, saves: {}, conditions: [], getRollData: () => ({}), getCondition: () => null,
    increaseCondition: vi.fn(async () => null), decreaseCondition: vi.fn(async () => {}),
  };
  const army = { id: "army", name: actorName, isDefeated: false, actor, token: { id: "t-army", x: 0, y: 0, width: 4, height: 4, disposition: -1, elevation: 0 } };
  const mk = (v) => ({
    id: v.id, name: v.id, isDefeated: v.defeated ?? false,
    actor: v.actor ?? victimActor(v.id, v),
    token: { id: `t-${v.id}`, x: v.gx * GRID, y: v.gy * GRID, width: 1, height: 1, disposition: 1, elevation: 0, getFlag: () => undefined },
  });
  const flags = { dungeonSlot: "slot-1", agentTurnState: { combatantId: "army", round, turn, mapIncrement: map, actionsRemaining: actions, lastAction: null }, abilityRecharge: {} };
  const combatants = [army, ...victims.map(mk)];
  const combat = {
    id: "combat1", round, turn, scene: { grid: { size: GRID, distance: 5 }, walls: { contents: [] } }, combatants, turns: combatants, flags, started: true,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
  };
  for (const c of combatants) c.combat = combat;
  Object.defineProperty(combat, "combatant", { get: () => combatants.find((c) => c.id === turnId) });
  return { combat, army, actor, flags, items, athletics, who: (id) => combatants.find((c) => c.id === id), item: (n) => items.find((i) => i.name === n) };
}

/** What the funnel (applyAgentDecision -> recordCreatureEvent) leaves in the creature's log for an ability used this turn. */
async function logAbility(w, name, { kind = "ability" } = {}) {
  const log = getCreatureLog(w.combat, "army");
  const candidate = { type: "npcSelf", family: "costScaledAreaSave", name, itemId: w.item(name).id, affectedIds: [] };
  const event = buildEvent(candidate, { performed: true }, { round: w.combat.round, index: log.current.length, worldTime: 1000, name });
  await setCreatureLog(w.combat, "army", appendEvent(log, kind === "ability" ? event : { ...event, kind }));
}
/** The state after a Mandible Frenzy that `failedIds` failed the save against. */
async function afterFrenzy(w, failedIds) {
  await recordMandibleFrenzyFailures(w.combat, "army", failedIds);
  await logAbility(w, "Mandible Frenzy");
}

async function candidatesFor(w, remaining = 3, slug = "grasping-mandibles") {
  const entries = await computeNpcSelfEntries(w.combat, w.army, remaining);
  const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
  // a pick names the creature when the entry is for one (Overwhelm): one pick per offered creature
  const picks = vocabulary.filter((v) => v.slug === slug && v.targetId).map((v) => ({ type: "npcSelf", slug, targetId: v.targetId }));
  const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: picks.length ? picks : [{ type: "npcSelf", slug }] });
  return { entries, vocabulary, candidates };
}
const ours = (list) => list.filter((e) => e.family === "armyGrab");
const hold = (w, id, { condition = "grabbed" } = {}) => w.who(id).actor.increaseCondition(condition).then(() => recordGrab(w.combat, w.army, w.who(id), { single: false }));
const has = (w, id, slug) => Array.from(w.who(id).actor.conditions).some((c) => c.slug === slug);
const FOUR = [
  { id: "a", gx: 4, gy: 0, fortDc: 18 }, { id: "b", gx: 4, gy: 1, fortDc: 22 }, { id: "c", gx: 4, gy: 2, fortDc: 15 }, { id: "d", gx: 4, gy: 3, fortDc: 30 }, { id: "e", gx: 2, gy: 4, fortDc: 12 },
];

describe("Grasping Mandibles: the offer", () => {
  it.each([["live shape", "live"], ["compendium shape", "pack"]])("is offered once after a Mandible Frenzy that creatures failed, with the real items, %s", async (_l, shape) => {
    const w = world({ shape, victims: FOUR });
    await afterFrenzy(w, ["a", "b"]);
    const { entries, candidates } = await candidatesFor(w);
    const [entry] = ours(entries);
    expect(ours(entries)).toHaveLength(1);
    expect(entry).toMatchObject({ name: "Grasping Mandibles", cost: 1, targetId: null, effect: "grapple", affectedIds: ["a", "b"], itemId: w.item("Grasping Mandibles").id });
    expect(entry.summary).toMatch(/Athletics/);
    expect(entry.summary).toMatch(/Fortitude DC/);
    expect(ours(candidates)).toHaveLength(1);
    expect(ours(candidates)[0]).toMatchObject({ type: "npcSelf", family: "armyGrab", effect: "grapple" });
  });
  it("is not offered with no Mandible Frenzy failures and nothing held, and nothing else is offered in its place", async () => {
    const w = world({ victims: FOUR });
    const { entries } = await candidatesFor(w);
    expect(ours(entries)).toEqual([]);
    expect(entries.filter((e) => /mandibles|overwhelm/i.test(e.name))).toEqual([]);
  });
  it("a Frenzy nobody failed (an empty record) offers nothing", async () => {
    const w = world({ victims: FOUR });
    await afterFrenzy(w, []);
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
  });
  it("extend mode stays off: a held creature alone does not offer Grasping Mandibles, and with a Frenzy failure only the grapple entry is offered", async () => {
    const w = world({ victims: FOUR });
    const graspOnly = async () => (await candidatesFor(w)).entries.filter((e) => e.name === "Grasping Mandibles");
    await hold(w, "a");
    expect(await graspOnly()).toEqual([]);
    await afterFrenzy(w, ["b"]);
    expect((await graspOnly()).map((e) => e.effect)).toEqual(["grapple"]);
  });
  // #2735: a segment is lost only when the HP drops BELOW a threshold, so exactly 80 and exactly 40 are still the tier above.
  it.each([[120, 4], [81, 4], [80, 4], [79, 3], [41, 3], [40, 3], [39, 2], [1, 2]])("at %i HP the army grapples at most %i of the creatures that failed, the lowest Fortitude DC first", async (hp, cap) => {
    const w = world({ hp, victims: FOUR });
    await afterFrenzy(w, ["a", "b", "c", "d", "e"]);
    const [entry] = ours((await candidatesFor(w)).entries);
    const byDc = ["e", "c", "a", "b", "d"]; // DCs 12, 15, 18, 22, 30
    expect(entry.affectedIds).toEqual(byDc.slice(0, cap));
  });
  it("the cap counts from HP in the compendium shape too (no derived thresholds: the pinned Troop Defenses text)", async () => {
    for (const [hp, cap] of [[120, 4], [80, 4], [79, 3], [40, 3], [39, 2]]) {
      const w = world({ hp, shape: "pack", victims: FOUR });
      await afterFrenzy(w, ["a", "b", "c", "d", "e"]);
      expect(ours((await candidatesFor(w)).entries)[0].affectedIds, `${hp} HP`).toHaveLength(cap);
    }
  });
  it("breaks equal Fortitude DCs by id, deterministically", async () => {
    const w = world({ hp: 79, victims: ["z", "m", "q", "k"].map((id, i) => ({ id, gx: 4, gy: i, fortDc: 20 })) });
    await afterFrenzy(w, ["z", "m", "q", "k"]);
    expect(ours((await candidatesFor(w)).entries)[0].affectedIds).toEqual(["k", "m", "q"]);
  });
  it("an unreadable troop (the system gave no thresholds and the text drifted) is not offered", async () => {
    const w = world({ shape: "pack", victims: FOUR, itemOverrides: { "Troop Defenses": { text: "<p>HP 120 (5 segments)</p>" } } });
    await afterFrenzy(w, ["a"]);
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
  });
  it("a defeated or 0 HP army does nothing", async () => {
    const w = world({ victims: FOUR });
    await afterFrenzy(w, ["a"]);
    w.army.isDefeated = true;
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
    const dead = world({ hp: 0, victims: FOUR });
    await afterFrenzy(dead, ["a"]);
    expect(ours((await candidatesFor(dead)).entries)).toEqual([]);
  });
  it("needs the Frenzy to be the army's LAST action: another action in between, or a record from another turn, offers nothing", async () => {
    const w = world({ victims: FOUR });
    await afterFrenzy(w, ["a"]);
    await logAbility(w, "Haul Away", { kind: "move" });
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
    const stale = world({ victims: FOUR });
    await afterFrenzy(stale, ["a"]);
    stale.combat.turn = 3; // the record is valid only in the round and turn it was written
    expect(ours((await candidatesFor(stale)).entries)).toEqual([]);
    const noLog = world({ victims: FOUR });
    await recordMandibleFrenzyFailures(noLog.combat, "army", ["a"]);
    expect(ours((await candidatesFor(noLog)).entries)).toEqual([]);
  });
  it("leaves out creatures that are defeated, gone from the combat or have no readable Fortitude DC", async () => {
    const w = world({ victims: [{ id: "a", gx: 4, gy: 0 }, { id: "dead", gx: 4, gy: 1, defeated: true }, { id: "nodc", gx: 4, gy: 2 }] });
    delete w.who("nodc").actor.saves.fortitude;
    await afterFrenzy(w, ["a", "dead", "nodc", "ghost"]);
    expect(ours((await candidatesFor(w)).entries)[0].affectedIds).toEqual(["a"]);
  });
  it("the cost is read from system.actions and an unaffordable action is not offered", async () => {
    const w = world({ victims: FOUR, itemOverrides: { "Grasping Mandibles": { actions: 2 } } });
    await afterFrenzy(w, ["a"]);
    expect(ours((await candidatesFor(w, 3)).entries)[0].cost).toBe(2);
    expect(ours((await candidatesFor(w, 1)).entries)).toEqual([]);
    expect(ours((await candidatesFor(world({ victims: FOUR }), 0)).entries)).toEqual([]);
  });
  it("a changed text, another holder or a missing Athletics statistic is not offered", async () => {
    const text = SLICE.items.find((i) => i.name === "Grasping Mandibles").system.description.value;
    const drifted = world({ victims: FOUR, itemOverrides: { "Grasping Mandibles": { text: text.replace("If used after Grasping Mandibles", "If used after Mandible Frenzy") } } });
    await afterFrenzy(drifted, ["a"]);
    const { entries } = await candidatesFor(drifted);
    expect(ours(entries)).toEqual([]);
    expect(entries.filter((e) => /mandibles/i.test(e.name))).toEqual([]);
    const other = world({ victims: FOUR, actorName: "Giant Ant" });
    await afterFrenzy(other, ["a"]);
    expect(ours((await candidatesFor(other)).entries)).toEqual([]);
    const mute = world({ victims: FOUR });
    await afterFrenzy(mute, ["a"]);
    delete mute.actor.skills.athletics;
    expect(ours((await candidatesFor(mute)).entries)).toEqual([]);
  });
  it("a Frenzy whose own text drifted unlocks nothing (the follow-up pins the Frenzy item too)", async () => {
    const text = SLICE.items.find((i) => i.name === "Mandible Frenzy").system.description.value;
    const w = world({ victims: FOUR, itemOverrides: { "Mandible Frenzy": { text: text.replace("dc:22", "dc:23") } } });
    await afterFrenzy(w, ["a"]);
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
  });
  it("is not offered when the table did not load", async () => {
    setArmyGrabTable([]);
    const w = world({ victims: FOUR });
    await afterFrenzy(w, ["a"]);
    expect(ours((await candidatesFor(w)).entries)).toEqual([]);
  });
  it("end to end: the real Mandible Frenzy executes, records its failures and its event, and Grasping Mandibles is then offered for exactly those creatures", async () => {
    const w = world({ victims: [{ id: "a", gx: 4, gy: 0, fortDc: 18, reflexOutcome: "failure" }, { id: "b", gx: 4, gy: 1, fortDc: 22, reflexOutcome: "success" }, { id: "c", gx: 4, gy: 2, fortDc: 15, reflexOutcome: "criticalFailure" }] });
    const frenzy = (await candidatesFor(w, 3, "mandible-frenzy")).candidates.find((c) => c.family === "costScaledAreaSave" && c.cost === 1);
    const result = await executeNpcSelfCandidate(w.combat, w.army, frenzy);
    expect(result).toMatchObject({ performed: true, failedIds: ["a", "c"] });
    // the funnel's event for it (applyAgentDecision -> recordCreatureEvent), written through the real builder
    const log = getCreatureLog(w.combat, "army");
    await setCreatureLog(w.combat, "army", appendEvent(log, buildEvent(frenzy, result, { round: 2, index: 0, worldTime: 1000, name: w.item("Mandible Frenzy").name })));
    expect(ours((await candidatesFor(w, 2)).entries)[0]).toMatchObject({ affectedIds: ["c", "a"], effect: "grapple" });
  });
});

describe("Grasping Mandibles: the execution", () => {
  const run = async (w, remaining = 3) => {
    const { candidates } = await candidatesFor(w, remaining);
    const candidate = ours(candidates)[0];
    expect(candidate, "a candidate must be offered before executing").toBeTruthy();
    return executeNpcSelfCandidate(w.combat, w.army, candidate);
  };
  it("posts the usage card first, makes ONE Athletics check and compares it to each creature's own Fortitude DC", async () => {
    athleticsRolls = { total: 20, natural: 10 }; // a success against DC 18, a failure against DC 22
    const w = world({ victims: FOUR });
    const order = [];
    w.item("Grasping Mandibles").toMessage.mockImplementation(async () => { order.push("card"); });
    w.athletics.roll.mockImplementation(async () => { order.push("roll"); return { total: 20, dice: [{ faces: 20, results: [{ result: 10, active: true }] }] }; });
    await afterFrenzy(w, ["a", "b"]);
    const r = await run(w);
    expect(order).toEqual(["card", "roll"]);
    expect(w.athletics.roll).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ performed: true, attacks: 1 });
    expect(r.results.map((x) => [x.targetId, x.outcome])).toEqual([["a", "success"], ["b", "failure"]]);
    expect(has(w, "a", "grabbed")).toBe(true);
    expect(has(w, "b", "grabbed")).toBe(false);
  });
  it("a success adds Grabbed and a list-form record entry (single: false); a critical success Restrains; a failure and a critical failure add nothing", async () => {
    for (const [total, natural, expected] of [[40, 10, "restrained"], [20, 10, "grabbed"], [10, 10, null], [5, 1, null]]) {
      athleticsRolls = { total, natural };
      const w = world({ victims: [{ id: "a", gx: 4, gy: 0, fortDc: 18 }] });
      await afterFrenzy(w, ["a"]);
      await run(w);
      expect(has(w, "a", "restrained"), `${total}`).toBe(expected === "restrained");
      expect(has(w, "a", "grabbed"), `${total}`).toBe(expected === "grabbed");
      expect(grabEntriesOf(w.combat, "army").map((e) => e.targetId), `${total}`).toEqual(expected ? ["a"] : []);
      if (expected) expect(w.flags.grabs.army).toEqual({ targets: [expect.objectContaining({ targetId: "a", limb: null, round: 2 })] });
    }
  });
  it("a natural 20 / 1 shifts the degree as the module's check degrees do", async () => {
    athleticsRolls = { total: 16, natural: 20 }; // 2 below DC 18: failure, raised one step by the natural 20 to a... success needs total >= DC; failure +1 = success
    const w = world({ victims: [{ id: "a", gx: 4, gy: 0, fortDc: 18 }] });
    await afterFrenzy(w, ["a"]);
    const r = await run(w);
    expect(r.results[0].outcome).toBe("success");
  });
  it("records several grabs side by side and keeps an old flat-form record of another held creature", async () => {
    athleticsRolls = { total: 40, natural: 10 };
    const w = world({ victims: [...FOUR.slice(0, 2), { id: "old", gx: 2, gy: 4, size: "lg" }] });
    w.flags.grabs = { army: { targetId: "old", targetActorUuid: "Actor.actor-old", limb: null, round: 1 } }; // the pre-#1865 flat form
    await w.who("old").actor.increaseCondition("grabbed");
    await afterFrenzy(w, ["a", "b"]);
    await run(w);
    expect(grabEntriesOf(w.combat, "army").map((e) => e.targetId).sort()).toEqual(["a", "b", "old"]);
    expect(currentGrabTargets(w.combat, w.army).map((g) => g.target.id).sort()).toEqual(["a", "b", "old"]);
  });
  it("a creature the army already holds keeps its one condition; a failed check releases it (Grapple: the held creature is freed)", async () => {
    athleticsRolls = { total: 20, natural: 10 }; // a success against DC 18
    const held = world({ victims: [{ id: "a", gx: 4, gy: 0, fortDc: 18, conditions: ["grabbed"] }] });
    await recordGrab(held.combat, held.army, held.who("a"), { single: false });
    await afterFrenzy(held, ["a"]);
    await run(held);
    expect(held.who("a").actor.increaseCondition).not.toHaveBeenCalledWith("grabbed");
    expect(Array.from(held.who("a").actor.conditions).filter((c) => c.slug === "grabbed")).toHaveLength(1);
    expect(grabEntriesOf(held.combat, "army").map((e) => e.targetId)).toEqual(["a"]);
    athleticsRolls = { total: 5, natural: 5 };
    const failed = world({ victims: [{ id: "a", gx: 4, gy: 0, fortDc: 18, conditions: ["grabbed"] }] });
    await recordGrab(failed.combat, failed.army, failed.who("a"), { single: false });
    await afterFrenzy(failed, ["a"]);
    await run(failed);
    expect(grabEntriesOf(failed.combat, "army")).toEqual([]);
    expect(has(failed, "a", "grabbed")).toBe(false);
  });
  it("applies the turn's multiple attack penalty to the check and counts as an attack", async () => {
    athleticsRolls = { total: 30, natural: 10 };
    const w = world({ victims: FOUR.slice(0, 1), map: 1 });
    await afterFrenzy(w, ["a"]);
    const r = await run(w);
    expect(r.attacks).toBe(1);
    const args = w.athletics.roll.mock.calls[0][0];
    expect(args.modifiers).toEqual([expect.objectContaining({ slug: "multiple-attack-penalty", modifier: -5 })]);
    expect(args.dc).toBeUndefined(); // one check against each DC in turn, so no single DC goes into the roll
    const first = world({ victims: FOUR.slice(0, 1), map: 0 });
    await afterFrenzy(first, ["a"]);
    await run(first);
    expect(first.athletics.roll.mock.calls[0][0].modifiers ?? []).toEqual([]);
  });
  it("one creature failing to take the condition never stops the others", async () => {
    athleticsRolls = { total: 40, natural: 10 };
    const w = world({ victims: FOUR.slice(0, 3) });
    w.who("a").actor.increaseCondition.mockRejectedValueOnce(new Error("boom"));
    await afterFrenzy(w, ["a", "b", "c"]);
    const r = await run(w);
    expect(r.performed).toBe(true);
    expect(has(w, "b", "restrained")).toBe(true);
    expect(has(w, "c", "restrained")).toBe(true);
    expect(r.gmNote ?? "").toMatch(/a/);
  });
  it("an Athletics check that returns nothing or throws still spends the action and tells the GM to resolve it by hand", async () => {
    for (const roll of [null, "throw"]) {
      athleticsRolls = roll;
      const w = world({ victims: FOUR.slice(0, 1) });
      await afterFrenzy(w, ["a"]);
      const r = await run(w);
      expect(r.performed, String(roll)).toBe(true);
      expect(r.gmNote, String(roll)).toMatch(/by hand/);
      expect(grabEntriesOf(w.combat, "army")).toEqual([]);
    }
  });
  it("is re-resolved live: a candidate whose failures record is gone performs nothing and rolls nothing", async () => {
    athleticsRolls = { total: 40, natural: 10 };
    const w = world({ victims: FOUR.slice(0, 1) });
    await afterFrenzy(w, ["a"]);
    const { candidates } = await candidatesFor(w);
    const candidate = ours(candidates)[0];
    w.flags.mandibleFrenzy = {};
    expect(await executeNpcSelfCandidate(w.combat, w.army, candidate)).toEqual({ performed: false });
    expect(w.athletics.roll).not.toHaveBeenCalled();
  });
});

describe("Overwhelm: the offer and the execution", () => {
  const overwhelm = (entries) => ours(entries).filter((e) => e.effect === "overwhelm");
  const heldWorld = async (victims, remaining = 3) => {
    const w = world({ victims });
    for (const v of victims) if (v.holdIt !== false) await recordGrab(w.combat, w.army, w.who(v.id), { single: false });
    return w;
  };
  it("is offered once per Grabbed Large-or-larger creature the army holds, at the cost the item states", async () => {
    const w = await heldWorld([{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }, { id: "huge", gx: 4, gy: 1, size: "huge", conditions: ["grabbed"] }]);
    const { entries, candidates } = await candidatesFor(w, 3, "overwhelm");
    expect(overwhelm(entries).map((e) => [e.targetId, e.cost, e.name])).toEqual([["big", 2, "Overwhelm"], ["huge", 2, "Overwhelm"]]);
    expect(overwhelm(candidates).map((c) => c.targetId)).toEqual(["big", "huge"]);
    expect(overwhelm((await candidatesFor(w, 1, "overwhelm")).entries)).toEqual([]);
    const gargantuan = await heldWorld([{ id: "g", gx: 4, gy: 0, size: "grg", conditions: ["grabbed"] }]);
    expect(overwhelm((await candidatesFor(gargantuan, 3, "overwhelm")).entries)).toHaveLength(1);
  });
  it("never offers a Medium creature, one already Restrained, one not held by this army or one with no readable size", async () => {
    const medium = await heldWorld([{ id: "m", gx: 4, gy: 0, size: "med", conditions: ["grabbed"] }, { id: "s", gx: 4, gy: 1, size: "sm", conditions: ["grabbed"] }]);
    expect(overwhelm((await candidatesFor(medium, 3, "overwhelm")).entries)).toEqual([]);
    const restrained = await heldWorld([{ id: "r", gx: 4, gy: 0, size: "lg", conditions: ["grabbed", "restrained"] }]);
    expect(overwhelm((await candidatesFor(restrained, 3, "overwhelm")).entries)).toEqual([]);
    const unheld = world({ victims: [{ id: "u", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }] });
    expect(overwhelm((await candidatesFor(unheld, 3, "overwhelm")).entries)).toEqual([]);
    const other = world({ victims: [{ id: "o", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }] });
    await recordGrab(other.combat, { id: "someone-else", actor: { uuid: "x" } }, other.who("o"), { single: false });
    expect(overwhelm((await candidatesFor(other, 3, "overwhelm")).entries)).toEqual([]);
    const unreadable = await heldWorld([{ id: "n", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }]);
    unreadable.who("n").actor.system.traits = { value: [] };
    expect(overwhelm((await candidatesFor(unreadable, 3, "overwhelm")).entries)).toEqual([]);
  });
  it("reads the size from the system's derived traits.size and from actor.size alike; a Restrained-only (no Grabbed) creature is not Overwhelmed", async () => {
    const a = await heldWorld([{ id: "x", gx: 4, gy: 0, size: "huge", sizeShape: "actor", conditions: ["grabbed"] }]);
    expect(overwhelm((await candidatesFor(a, 3, "overwhelm")).entries)).toHaveLength(1);
    const b = await heldWorld([{ id: "y", gx: 4, gy: 0, size: "lg", conditions: ["restrained"] }]);
    expect(overwhelm((await candidatesFor(b, 3, "overwhelm")).entries)).toEqual([]);
  });
  it("a changed text, another holder or a defeated army is not offered", async () => {
    const text = SLICE.items.find((i) => i.name === "Overwhelm").system.description.value;
    const victims = [{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }];
    const drifted = world({ victims, itemOverrides: { Overwhelm: { text: text.replace("2d6", "3d6") } } });
    await recordGrab(drifted.combat, drifted.army, drifted.who("big"), { single: false });
    const { entries } = await candidatesFor(drifted, 3, "overwhelm");
    expect(overwhelm(entries)).toEqual([]);
    expect(entries.filter((e) => /overwhelm/i.test(e.name))).toEqual([]);
    const other = world({ victims, actorName: "Giant Ant" });
    await recordGrab(other.combat, other.army, other.who("big"), { single: false });
    expect(overwhelm((await candidatesFor(other, 3, "overwhelm")).entries)).toEqual([]);
    const dead = await heldWorld(victims);
    dead.army.isDefeated = true;
    expect(overwhelm((await candidatesFor(dead, 3, "overwhelm")).entries)).toEqual([]);
  });
  it("Restrains the creature (Grabbed kept), posts the card first, records the pin and spends no attack", async () => {
    const w = await heldWorld([{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }]);
    const order = [];
    w.item("Overwhelm").toMessage.mockImplementation(async () => { order.push("card"); });
    w.who("big").actor.increaseCondition.mockImplementation(async (slug) => { order.push(slug); return { slug, id: "restrained-item", active: true }; });
    const { candidates } = await candidatesFor(w, 3, "overwhelm");
    const r = await executeNpcSelfCandidate(w.combat, w.army, overwhelm(candidates)[0]);
    expect(order).toEqual(["card", "restrained"]);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.who("big").actor.increaseCondition).toHaveBeenCalledWith("restrained");
    expect(has(w, "big", "grabbed")).toBe(true);
    expect(w.flags.antArmyOverwhelm).toEqual({ army: { big: { round: 2, turn: 0, conditionId: "restrained-item" } } });
    expect(grabEntriesOf(w.combat, "army").map((e) => e.targetId)).toEqual(["big"]);
    // once pinned it is not offered again
    expect(overwhelm((await candidatesFor(w, 3, "overwhelm")).entries)).toEqual([]);
  });
  it("is re-resolved live: a creature that is no longer Grabbed, or no longer held, is not Restrained", async () => {
    const w = await heldWorld([{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }]);
    const { candidates } = await candidatesFor(w, 3, "overwhelm");
    await w.who("big").actor.decreaseCondition("grabbed");
    expect(await executeNpcSelfCandidate(w.combat, w.army, overwhelm(candidates)[0])).toEqual({ performed: false });
    expect(w.who("big").actor.increaseCondition).not.toHaveBeenCalledWith("restrained");
  });
  it("a Restrained that cannot be applied still spends the action and tells the GM", async () => {
    const w = await heldWorld([{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["grabbed"] }]);
    w.who("big").actor.increaseCondition.mockRejectedValueOnce(new Error("boom"));
    const { candidates } = await candidatesFor(w, 3, "overwhelm");
    const r = await executeNpcSelfCandidate(w.combat, w.army, overwhelm(candidates)[0]);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/by hand/);
    expect(w.flags.antArmyOverwhelm).toBeUndefined();
  });
});

describe("Overwhelm: the sting and the venom at the start of turns", () => {
  const MARKER = (w, id) => w.who(id).actor.itemTypes.effect.filter((e) => e.flags?.[MODULE]?.affliction);
  /** The army has Overwhelmed `big` (Grabbed + module-applied Restrained, the record written); `turnId` is whose turn starts. */
  async function pinned({ turnId = "big", fortOutcome = "failure", size = "lg", extra = {} } = {}) {
    const w = world({ turnId, round: 3, turn: 1, victims: [{ id: "big", gx: 4, gy: 0, size, conditions: ["grabbed"], fortOutcome, fortDc: 24, ...extra }, { id: "bystander", gx: 4, gy: 2, size: "lg" }] });
    await recordGrab(w.combat, w.army, w.who("big"), { single: false });
    athleticsRolls = null;
    const { candidates } = await candidatesFor(w, 3, "overwhelm");
    const r = await executeNpcSelfCandidate(w.combat, w.army, candidates.find((c) => c.effect === "overwhelm"));
    expect(r.performed).toBe(true);
    DAMAGE_ROLLS.length = 0;
    globalThis.ChatMessage.create.mockClear();
    return w;
  }
  it("a creature that begins its turn Restrained by the army takes 2d6 piercing automatically and is exposed to Giant Ant Venom (DC 24 Fortitude)", async () => {
    const w = await pinned();
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS[0]).toBe("2d6[piercing]");
    expect(w.who("big").actor.applyDamage).toHaveBeenCalledTimes(2); // the sting, then venom stage 1 damage
    expect(w.who("big").actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
    expect(w.who("big").actor.saves.fortitude.roll.mock.calls[0][0].dc.value).toBe(24);
    const [marker] = MARKER(w, "big");
    expect(marker.flags[MODULE].affliction).toMatchObject({ slug: "giant-ant-venom", name: "Giant Ant Venom" });
    expect(marker.update.mock.calls.some(([u]) => u[`flags.${MODULE}.affliction`]?.stage === 1)).toBe(true); // the failed save started stage 1
    expect(w.who("big").actor.increaseCondition).toHaveBeenCalledWith("enfeebled", { value: 1 });
    expect(DAMAGE_ROLLS).toEqual(["2d6[piercing]", "2d8[poison]"]);
  });
  it("a passed save leaves no affliction but the sting still lands", async () => {
    const w = await pinned({ fortOutcome: "success" });
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS).toEqual(["2d6[piercing]"]);
    const [marker] = MARKER(w, "big");
    expect(w.who("big").actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", [marker.id]); // the exposure ended: the save passed
    expect(w.who("big").actor.increaseCondition).not.toHaveBeenCalledWith("enfeebled", expect.anything());
  });
  it("applies once per creature per turn start (the stamp), and independently of Erosion Aura's stamp", async () => {
    const w = await pinned();
    w.flags.erosionAuraLast = "3:1:big";
    await applyOverwhelmTurnStart(w.combat);
    await applyOverwhelmTurnStart(w.combat);
    expect(w.who("big").actor.applyDamage).toHaveBeenCalledTimes(2);
    expect(w.flags.antArmyOverwhelmLast).toBe("3:1:big");
    expect(w.flags.erosionAuraLast).toBe("3:1:big");
    w.combat.turn = 4; // a later turn start of the same creature stings again
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS.filter((f) => f === "2d6[piercing]")).toHaveLength(2);
  });
  it("does nothing for a non-GM client, a combat that is not the module's, or a creature the army does not hold", async () => {
    const nonGm = await pinned();
    globalThis.game.users = { activeGM: { isSelf: false } };
    await applyOverwhelmTurnStart(nonGm.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    globalThis.game.users = { activeGM: { isSelf: true } };
    const foreign = await pinned();
    delete foreign.flags.dungeonSlot;
    await applyOverwhelmTurnStart(foreign.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    const bystander = await pinned({ turnId: "bystander" });
    await applyOverwhelmTurnStart(bystander.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    expect(bystander.who("bystander").actor.applyDamage).not.toHaveBeenCalled();
  });
  it("does nothing for a creature that is Restrained by something else (no Overwhelm record)", async () => {
    const w = world({ turnId: "big", victims: [{ id: "big", gx: 4, gy: 0, size: "lg", conditions: ["restrained"] }] });
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
  });
  it("stops when the creature Escaped (no Restrained left): no sting, and the record is cleared", async () => {
    const w = await pinned();
    for (const slug of ["restrained", "grabbed"]) await w.who("big").actor.decreaseCondition(slug);
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    expect(w.flags.antArmyOverwhelm?.army?.big).toBeUndefined();
  });
  it("stops when the army released the creature or was defeated, and takes off the Restrained it applied", async () => {
    const released = await pinned();
    released.flags.grabs = { army: { targets: [] } };
    await applyOverwhelmTurnStart(released.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    expect(has(released, "big", "restrained")).toBe(false);
    const dead = await pinned();
    dead.army.isDefeated = true;
    await applyOverwhelmTurnStart(dead.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
    expect(has(dead, "big", "restrained")).toBe(false);
    expect(dead.flags.antArmyOverwhelm?.army?.big).toBeUndefined();
  });
  it("at the start of the army's next turn the pin ends: the Restrained it applied is removed, Grabbed stays and the army is not stung", async () => {
    const w = await pinned({ turnId: "army" });
    expect(has(w, "big", "restrained")).toBe(true);
    await applyOverwhelmTurnStart(w.combat);
    expect(has(w, "big", "restrained")).toBe(false);
    expect(has(w, "big", "grabbed")).toBe(true);
    expect(grabEntriesOf(w.combat, "army").map((e) => e.targetId)).toEqual(["big"]);
    expect(w.flags.antArmyOverwhelm?.army?.big).toBeUndefined();
    expect(DAMAGE_ROLLS).toEqual([]);
    // and it can be Overwhelmed again on that turn
    expect((await candidatesFor(w, 3, "overwhelm")).entries.filter((e) => e.effect === "overwhelm")).toHaveLength(1);
  });
  it("removes only the Restrained item the module applied (a Restrained from another source stays)", async () => {
    const w = await pinned({ turnId: "army" });
    const applied = w.who("big").actor.conditions.find((c) => c.slug === "restrained");
    w.who("big").actor.conditions.splice(w.who("big").actor.conditions.indexOf(applied), 1); // it ended some other way...
    w.who("big").actor.conditions.push({ slug: "restrained", id: "from-a-spell", active: true }); // ...and a spell restrained it since
    await applyOverwhelmTurnStart(w.combat);
    expect(has(w, "big", "restrained")).toBe(true);
    expect(w.who("big").actor.conditions.map((c) => c.id)).toContain("from-a-spell");
  });
  it("an immune creature still takes the sting (the venom is reported as having no effect)", async () => {
    const w = await pinned();
    w.who("big").actor.system.attributes.immunities = [{ type: "poison" }];
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS).toEqual(["2d6[piercing]"]);
    expect(MARKER(w, "big")).toEqual([]);
  });
  it("a creature the sting drops to 0 HP is not exposed to the venom", async () => {
    const w = await pinned();
    w.who("big").actor.system.attributes.hp.value = 5; // the 2d6 roll totals 7
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS[0]).toBe("2d6[piercing]");
    expect(w.who("big").actor.saves.fortitude.roll).not.toHaveBeenCalled();
    expect(MARKER(w, "big")).toEqual([]);
  });
  it("a failing damage application is logged and never thrown", async () => {
    const w = await pinned();
    w.who("big").actor.applyDamage.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(applyOverwhelmTurnStart(w.combat)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
  it("with the Overwhelm text changed since review there is no sting (the pin disables it)", async () => {
    const w = await pinned();
    const text = w.item("Overwhelm").system.description.value;
    w.item("Overwhelm").system.description.value = text.replace("2d6", "3d6");
    await applyOverwhelmTurnStart(w.combat);
    expect(DAMAGE_ROLLS).toEqual([]);
  });
});
