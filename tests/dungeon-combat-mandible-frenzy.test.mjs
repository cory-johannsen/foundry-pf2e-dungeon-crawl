import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, applyBasicSaveDamage } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateCostScaledTable, setCostScaledTable } from "../scripts/npc-cost-scaled-area-save.mjs";
import { mandibleFrenzyFailures } from "../scripts/mandible-frenzy-record.mjs";
import { clearMandibleFrenzyOnTurnEnd } from "../scripts/mandible-frenzy.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";
import { makeTroopUser } from "./helpers/make-troop-user.mjs"; // #4306

// #2230 Task 2: the Giant Ant Army's Mandible Frenzy through the REAL pipeline: the real pf2e 8.7.2 item
// (tests/fixtures/npc-cost-scaled-area-save-slice.json), the reviewed table, computeNpcSelfEntries (the vocabulary
// source), buildNpcSelfVocabulary and buildNpcSelfCandidates (agent-candidates.mjs) and executeNpcSelfCandidate.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SLICE = load("tests/fixtures/npc-cost-scaled-area-save-slice.json").entries;
const TABLE = validateCostScaledTable(load("data/npc-cost-scaled-area-saves.json")).entries;
const MODULE = "pf2e-dungeon-crawl";

let outcomes; // victim id -> the outcome its Reflex save reports (string), or "throw" / "none"
let total; // the DamageRoll's total
let rolled; // every DamageRoll formula created
let liveRoll; // true: the save roll is the live CheckRoll shape (numeric degreeOfSuccess, no message)
beforeEach(() => {
  installGlobals();
  setCostScaledTable(TABLE);
  outcomes = {};
  total = 10;
  rolled = [];
  liveRoll = false;
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; rolled.push(formula); }
    async evaluate() { this.total = total; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); rolled.pop(); return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setCostScaledTable(null); });

const DEGREE = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };
function victimActor(id, { type = "character" } = {}) {
  const hp = { value: 100, max: 100, temp: 0 };
  const actor = {
    id, type, flags: {}, items: [], itemTypes: { action: [], effect: [], condition: [] }, system: { attributes: { hp }, traits: { value: [] } }, attributes: { resistances: [], weaknesses: [], immunities: [] },
    getRollData: () => ({}), getCondition: () => null,
    applyDamage: vi.fn(async ({ damage }) => { hp.value = Math.max(0, hp.value - (typeof damage === "object" ? damage.total : damage)); }),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async (args) => {
      const o = outcomes[id] ?? "failure";
      if (o === "throw") throw new Error("roll blew up");
      if (o === "none") return { total: 15, dice: [], degreeOfSuccess: undefined };
      if (liveRoll) return { total: 15, dice: [], degreeOfSuccess: DEGREE[o], options: args };
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: o } } } });
      return { total: 15, dice: [] };
    }) } },
  };
  return actor;
}

/** The real Giant Ant Army item from the slice, with the live shape (derived frequency.value) when asked. */
let nextId = 0;
function antItem({ live = false, uses = 1, text = null, actorName = "Giant Ant Army" } = {}) {
  const f = SLICE.find((e) => e.actor === actorName);
  const item = structuredClone(f.item);
  if (text) item.system.description.value = text;
  if (live) item.system.frequency.value = uses; // pf2e prepareBaseData: frequency.value ??= max (derived on an owned item)
  const id = `mf${nextId++}`;
  return {
    ...item, id, uuid: `Actor.army.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) if (k === "system.frequency.value") this.system.frequency.value = v; }),
  };
}

/** victims: [{ id, gx, gy, disposition?, defeated?, forceId? }]. The army is a Gargantuan token at the origin (4x4 squares). */
function world(item, { victims = [], actorName = "Giant Ant Army", forces = null, actions = 3, walls = [] } = {}) {
  const actor = { id: "army", name: actorName, type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], condition: [] }, system: { attributes: { hp: { value: 90, max: 90 } }, traits: { value: ["troop"] } }, getRollData: () => ({}), getCondition: () => null };
  const army = { id: "army", name: actorName, isDefeated: false, actor, token: { x: 0, y: 0, width: 4, height: 4, disposition: -1 }, combat: null };
  const mk = (v) => ({ id: v.id, name: v.id, isDefeated: v.defeated ?? false, actor: victimActor(v.id), token: { id: `t-${v.id}`, x: v.gx * 100, y: v.gy * 100, width: 1, height: 1, disposition: v.disposition ?? 1, getFlag: (m, k) => (k === "forceId" ? v.forceId : undefined) } });
  const flags = { agentTurnState: { combatantId: "army", round: 2, turn: 1, mapIncrement: 0, actionsRemaining: actions, lastAction: null }, abilityRecharge: {}, ...(forces ? { forces } : {}) };
  const combat = {
    id: "combat1", round: 2, turn: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } }, combatants: [army, ...victims.map(mk)], flags,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
  };
  army.combat = combat;
  combat.turns = combat.combatants;
  return { combat, army, actor, flags, who: (id) => combat.combatants.find((c) => c.id === id) };
}

/** The real vocabulary and candidate builders, as the turn runs them. */
async function candidatesFor(w, remaining = 3) {
  const entries = await computeNpcSelfEntries(w.combat, w.army, remaining);
  const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
  const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "mandible-frenzy" }] });
  return { entries, vocabulary, candidates };
}
const frenzy = (list) => list.filter((e) => e.family === "costScaledAreaSave");
const byCost = (candidates, cost) => candidates.find((c) => c.cost === cost);
const run = async (w, cost) => {
  const { candidates } = await candidatesFor(w);
  const candidate = byCost(frenzy(candidates), cost);
  expect(candidate, `a ${cost}-action candidate must be offered before executing`).toBeTruthy();
  return executeNpcSelfCandidate(w.combat, w.army, candidate);
};
const hp = (w, id) => w.who(id).actor.system.attributes.hp.value;
const enemyRow = [{ id: "e1", gx: 4, gy: 1 }, { id: "e2", gx: 2, gy: 4 }];

describe("Mandible Frenzy: the offer", () => {
  it.each([["compendium shape", false], ["live shape (derived frequency.value)", true]])("offers one candidate per affordable action count, %s", async (_label, live) => {
    for (const [remaining, costs] of [[3, [1, 2, 3]], [2, [1, 2]], [1, [1]], [0, []]]) {
      const w = world(antItem({ live }), { victims: enemyRow });
      const { entries, candidates } = await candidatesFor(w, remaining);
      expect(frenzy(entries).map((e) => e.cost), `${remaining} actions`).toEqual(costs);
      expect(frenzy(candidates).map((c) => c.cost).sort(), `${remaining} actions`).toEqual(costs);
    }
  });
  it("names the damage and the Reflex DC in each summary and carries the action count as the candidate's effect", async () => {
    const w = world(antItem(), { victims: enemyRow });
    const { candidates, entries } = await candidatesFor(w);
    expect(frenzy(entries).map((e) => e.summary)).toEqual([
      expect.stringContaining("1d8 slashing"), expect.stringContaining("2d8+6 slashing"), expect.stringContaining("2d8+11 slashing"),
    ]);
    for (const e of frenzy(entries)) { expect(e.summary).toMatch(/basic Reflex save \(DC 22\)/); expect(e).toMatchObject({ name: "Mandible Frenzy", targetId: null, affectedIds: ["e1", "e2"], frequencyLabel: "1/round" }); }
    const found = frenzy(candidates);
    expect(found.map((c) => c.effect)).toEqual(["1", "2", "3"]);
    expect(new Set(found.map((c) => c.id)).size).toBe(3);
    expect(found.every((c) => c.type === "npcSelf" && c.itemId === w.actor.items[0].id)).toBe(true);
  });
  it("is not offered when the use is spent (stored 0, or derived 0), and is offered again once the count is restored", async () => {
    for (const live of [false, true]) {
      const item = antItem({ live, uses: 0 });
      if (!live) item.system.frequency.value = 0; // a stored 0 on a compendium-shaped item
      expect(frenzy((await candidatesFor(world(item, { victims: enemyRow }))).entries), `live ${live}`).toEqual([]);
    }
    const item = antItem({ live: true, uses: 0 });
    const w = world(item, { victims: enemyRow });
    item.system.frequency.value = 1; // pf2e refreshes a per-round frequency at the creature's turn start
    expect(frenzy((await candidatesFor(w)).entries)).toHaveLength(3);
  });
  it("is offered only while an enemy is in the 5-foot emanation measured from the Gargantuan token's edge", async () => {
    const ids = async (victims) => frenzy((await candidatesFor(world(antItem(), { victims }), 1)).entries).flatMap((e) => e.affectedIds);
    expect(await ids([{ id: "adjacent", gx: 4, gy: 0 }])).toEqual(["adjacent"]); // next to the east edge
    expect(await ids([{ id: "diag", gx: 4, gy: 4 }])).toEqual(["diag"]); // the corner square
    expect(await ids([{ id: "far", gx: 5, gy: 0 }])).toEqual([]); // one empty square beyond the edge
    expect(await ids([{ id: "south", gx: 1, gy: 5 }])).toEqual([]);
    expect(await ids([])).toEqual([]);
    for (const victims of [[], [{ id: "far", gx: 5, gy: 0 }]]) expect(frenzy((await candidatesFor(world(antItem(), { victims }), 3)).entries), "nothing is offered without an enemy in the emanation").toEqual([]);
  });
  it("needs a clear line to the enemy: a wall between hides it, the same enemy with no wall is hit", async () => {
    const wall = { c: [200, 0, 200, 100], door: 0, ds: 0, move: 20 };
    const victims = [{ id: "behind", gx: 4, gy: 0 }];
    expect(frenzy((await candidatesFor(world(antItem(), { victims, walls: [wall] }))).entries)).toEqual([]);
    expect(frenzy((await candidatesFor(world(antItem(), { victims }))).entries)).toHaveLength(3);
  });
  it("counts only living enemies: allies, defeated creatures and creatures outside are not affected", async () => {
    const w = world(antItem(), { victims: [
      { id: "enemy", gx: 4, gy: 0 }, { id: "ally", gx: 4, gy: 1, disposition: -1 }, { id: "dead", gx: 4, gy: 2, defeated: true }, { id: "far", gx: 7, gy: 0 },
    ] });
    expect(frenzy((await candidatesFor(w)).entries).map((e) => e.affectedIds)).toEqual([["enemy"], ["enemy"], ["enemy"]]);
  });
  it("in a combat with forces, a different non-party force that is not hostile is not an enemy", async () => {
    const forces = { default: { hostility: "players", hostileTo: [] }, rivals: { hostility: "players", hostileTo: [] } };
    const w = world(antItem(), { forces, victims: [{ id: "pc", gx: 4, gy: 0 }, { id: "rival", gx: 4, gy: 1, disposition: -1, forceId: "rivals" }] });
    expect(frenzy((await candidatesFor(w)).entries).map((e) => e.affectedIds)).toEqual([["pc"], ["pc"], ["pc"]]);
  });
  it("is not offered for a changed text, another holder or the Zecui Horde's different text, and nothing else is offered in its place", async () => {
    const text = SLICE[0].item.system.description.value;
    const drifted = world(antItem({ text: text.replace("dc:22", "dc:23") }), { victims: enemyRow });
    const { entries } = await candidatesFor(drifted);
    expect(entries.filter((e) => /mandible/i.test(e.name))).toEqual([]);
    expect(frenzy((await candidatesFor(world(antItem(), { victims: enemyRow, actorName: "Giant Ant" }))).entries)).toEqual([]);
    expect(frenzy((await candidatesFor(world(antItem({ actorName: "Zecui Horde" }), { victims: enemyRow }))).entries)).toEqual([]);
    expect(frenzy((await candidatesFor(world(antItem({ actorName: "Zecui Horde" }), { victims: enemyRow, actorName: "Zecui Horde" }))).entries)).toEqual([]);
  });
  it("an item that is not a reviewed cost-scaled save is left to the rest of the vocabulary (null, never an empty offer)", async () => {
    const { costScaledAreaSaveEntries } = await import("../scripts/mandible-frenzy.mjs");
    const other = { id: "x1", name: "Frightful Presence", system: { description: { value: "<p>Anything else.</p>" }, traits: { value: [] } } };
    const w = world(antItem(), { victims: enemyRow });
    expect(await costScaledAreaSaveEntries(w.combat, w.army, other, 3, { opponents: () => [], lineOfSight: () => true })).toBeNull();
  });
  it("is not offered when the table did not load", async () => {
    setCostScaledTable([]);
    expect(frenzy((await candidatesFor(world(antItem(), { victims: enemyRow }))).entries)).toEqual([]);
  });
});

describe("Mandible Frenzy: the execution", () => {
  it("rolls the damage once, spends the use once, posts the card first and each enemy saves at DC 22 with the area-effect option", async () => {
    const item = antItem({ live: true });
    const w = world(item, { victims: enemyRow });
    const order = [];
    item.toMessage.mockImplementation(async () => { order.push("card"); });
    for (const id of ["e1", "e2"]) w.who(id).actor.saves.reflex.roll.mockImplementation(async () => { order.push(`save:${id}`); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: "failure" } } } }); return { total: 15, dice: [] }; });
    const r = await run(w, 1);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(rolled).toEqual(["(1d8)[slashing]"]);
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(item.update).toHaveBeenCalledTimes(1);
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    expect(order).toEqual(["card", "save:e1", "save:e2"]);
    for (const id of ["e1", "e2"]) {
      const args = w.who(id).actor.saves.reflex.roll.mock.calls[0][0];
      expect(args.dc.value).toBe(22);
      expect(args.extraRollOptions).toContain("area-effect");
    }
  });
  it("#3385: the burst is area damage: a swarm with area-damage weakness 15 takes 15 more, and a single-target caller (no rollOptions) takes none", async () => {
    // pf2e's applyDamage tests a weakness against the roll option: it receives rollOptions as a Set (#3249). Model that here.
    const model = (actor) => { actor.attributes.weaknesses = [{ type: "area-damage", value: 15 }]; actor.applyDamage = vi.fn(async ({ damage, rollOptions }) => {
      const extra = (actor.attributes.weaknesses ?? []).some((x) => rollOptions?.has?.(x.type)) ? 15 : 0;
      actor.system.attributes.hp.value -= damage.total + extra;
    }); };
    const w = world(antItem({ live: true }), { victims: [{ id: "e1", gx: 4, gy: 1 }, { id: "e2", gx: 2, gy: 4 }] });
    model(w.who("e1").actor);
    model(w.who("e2").actor);
    await run(w, 1); // total 10, both fail
    expect(hp(w, "e1")).toBe(100 - 10 - 15);
    const opts = w.who("e1").actor.applyDamage.mock.calls[0][0].rollOptions;
    expect(opts).toBeInstanceOf(Set);
    expect([...opts]).toEqual(["area-damage"]);
    // the contrast: a caller that passes no options (a single-target hit) takes the plain 10
    const roll = await new globalThis.CONFIG.Dice.rolls[0]("(1d8)[slashing]").evaluate();
    await applyBasicSaveDamage(roll, "failure", w.who("e2"), w.army);
    expect(hp(w, "e2")).toBe(100 - 10 - 15 - 10);
  });
  it("applies basic-save damage by degree: none, half, full, double", async () => {
    const victims = ["cs", "su", "fa", "cf"].map((id, i) => ({ id, gx: 4, gy: i }));
    const w = world(antItem(), { victims });
    outcomes = { cs: "criticalSuccess", su: "success", fa: "failure", cf: "criticalFailure" };
    total = 11;
    const r = await run(w, 2);
    expect(rolled).toEqual(["(2d8+6)[slashing]"]);
    expect(hp(w, "cs")).toBe(100);
    expect(hp(w, "su")).toBe(100 - 5);
    expect(hp(w, "fa")).toBe(100 - 11);
    expect(hp(w, "cf")).toBe(100 - 22);
    expect(r.results.map((x) => [x.targetId, x.outcome])).toEqual([["cs", "criticalSuccess"], ["su", "success"], ["fa", "failure"], ["cf", "criticalFailure"]]);
  });
  it("reads a live-shaped save roll (numeric degreeOfSuccess, no chat message) the same way", async () => {
    liveRoll = true;
    const w = world(antItem({ live: true }), { victims: [{ id: "e1", gx: 4, gy: 0 }, { id: "e2", gx: 4, gy: 1 }] });
    outcomes = { e1: "success", e2: "criticalFailure" };
    await run(w, 1);
    expect(hp(w, "e1")).toBe(95);
    expect(hp(w, "e2")).toBe(80);
  });
  it("the card names the action count, each creature with its degree and damage, and who failed", async () => {
    const w = world(antItem(), { victims: [{ id: "e1", gx: 4, gy: 0 }, { id: "e2", gx: 4, gy: 1 }, { id: "e3", gx: 4, gy: 2 }] });
    outcomes = { e1: "failure", e2: "success", e3: "criticalFailure" };
    const r = await run(w, 2);
    expect(r.text).toContain("Mandible Frenzy (2 actions)");
    expect(r.text).toContain("e1 10 damage (full, failure)");
    expect(r.text).toContain("e2 5 damage (half, success)");
    expect(r.text).toContain("e3 20 damage (double, critical failure)");
    expect(r.text).toContain("Failed the save: e1, e3");
    expect(r.tone).toBe("success");
  });
  it("the 1- and 2-action uses record exactly the failure and critical failure ids; the 3-action use records an empty list", async () => {
    const victims = ["cs", "su", "fa", "cf"].map((id, i) => ({ id, gx: 4, gy: i }));
    outcomes = { cs: "criticalSuccess", su: "success", fa: "failure", cf: "criticalFailure" };
    for (const [cost, expected] of [[1, ["fa", "cf"]], [2, ["fa", "cf"]], [3, []]]) {
      const w = world(antItem(), { victims });
      const r = await run(w, cost);
      expect(r.performed, `${cost}`).toBe(true);
      expect(mandibleFrenzyFailures(w.combat, "army"), `${cost}`).toEqual(expected);
      expect(w.flags.mandibleFrenzy.army, `${cost}`).toEqual({ round: 2, turn: 1, failedIds: expected });
    }
  });
  it("the record is the army's alone and reads empty once the turn moves on", async () => {
    const w = world(antItem(), { victims: [{ id: "e1", gx: 4, gy: 0 }] });
    await run(w, 1);
    expect(mandibleFrenzyFailures(w.combat, "army")).toEqual(["e1"]);
    w.combat.turn = 2;
    expect(mandibleFrenzyFailures(w.combat, "army")).toEqual([]);
  });
  it("one enemy's failing save roll does not stop the others: it becomes a resolve-by-hand line", async () => {
    const w = world(antItem(), { victims: [{ id: "e1", gx: 4, gy: 0 }, { id: "e2", gx: 4, gy: 1 }, { id: "e3", gx: 4, gy: 2 }] });
    outcomes = { e1: "throw", e2: "none", e3: "failure" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await run(w, 1);
    expect(r.performed).toBe(true);
    expect(hp(w, "e1")).toBe(100);
    expect(hp(w, "e2")).toBe(100);
    expect(hp(w, "e3")).toBe(90);
    expect(r.gmNote).toMatch(/e1.*resolve by hand/);
    expect(r.gmNote).toMatch(/e2.*resolve by hand/);
    expect(mandibleFrenzyFailures(w.combat, "army")).toEqual(["e3"]);
  });
  it("allies, defeated creatures and creatures outside the emanation are never saved or damaged", async () => {
    const w = world(antItem(), { victims: [{ id: "enemy", gx: 4, gy: 0 }, { id: "ally", gx: 4, gy: 1, disposition: -1 }, { id: "dead", gx: 4, gy: 2, defeated: true }, { id: "beyond", gx: 5, gy: 0 }] });
    await run(w, 3);
    for (const id of ["ally", "dead", "beyond"]) {
      expect(w.who(id).actor.saves.reflex.roll, id).not.toHaveBeenCalled();
      expect(w.who(id).actor.applyDamage, id).not.toHaveBeenCalled();
    }
    expect(w.who("enemy").actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
  });
  it("a second use in the same round is refused with a card naming the return, spending nothing", async () => {
    const item = antItem({ live: true });
    const w = world(item, { victims: enemyRow });
    const { candidates } = await candidatesFor(w);
    const candidate = byCost(frenzy(candidates), 1);
    await executeNpcSelfCandidate(w.combat, w.army, candidate);
    expect(item.system.frequency.value).toBe(0);
    rolled.length = 0;
    item.toMessage.mockClear(); item.update.mockClear(); globalThis.ChatMessage.create.mockClear();
    const again = await executeNpcSelfCandidate(w.combat, w.army, candidate);
    expect(again).toEqual({ performed: false });
    expect(rolled).toEqual([]);
    expect(item.toMessage).not.toHaveBeenCalled();
    expect(item.update).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toBe("<p>Mandible Frenzy: already used this round (once per round); it is available again at the start of Giant Ant Army's next turn.</p>");
  });
  it("refuses, spending nothing, when no enemy is in the emanation any more", async () => {
    const w = world(antItem(), { victims: enemyRow });
    const { candidates } = await candidatesFor(w);
    w.who("e1").token.x = 900; w.who("e2").token.x = 900;
    const r = await executeNpcSelfCandidate(w.combat, w.army, byCost(frenzy(candidates), 1));
    expect(r).toEqual({ performed: false });
    expect(w.actor.items[0].update).not.toHaveBeenCalled();
    expect(w.actor.items[0].toMessage).not.toHaveBeenCalled();
    expect(rolled).toEqual([]);
    expect(w.flags.mandibleFrenzy).toBeUndefined();
  });
  it("refuses, spending nothing, when the item's text changed after the offer, or the candidate's cost is not a table row", async () => {
    const w = world(antItem(), { victims: enemyRow });
    const { candidates } = await candidatesFor(w);
    const item = w.actor.items[0];
    expect(await executeNpcSelfCandidate(w.combat, w.army, { ...byCost(frenzy(candidates), 1), effect: "4", cost: 4 })).toEqual({ performed: false });
    expect(await executeNpcSelfCandidate(w.combat, w.army, { ...byCost(frenzy(candidates), 1), effect: "2" })).toEqual({ performed: false }); // effect and cost disagree
    item.system.description.value = item.system.description.value.replace("1d8", "1d10");
    expect(await executeNpcSelfCandidate(w.combat, w.army, byCost(frenzy(candidates), 1))).toEqual({ performed: false });
    expect(item.update).not.toHaveBeenCalled();
    expect(rolled).toEqual([]);
  });
  it("a damage roll that cannot be made leaves the use spent, rolls no saves and tells the GM to resolve it by hand", async () => {
    const w = world(antItem(), { victims: enemyRow });
    const { candidates } = await candidatesFor(w);
    globalThis.CONFIG.Dice.rolls = [];
    const r = await executeNpcSelfCandidate(w.combat, w.army, byCost(frenzy(candidates), 1));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/resolve it by hand/);
    expect(w.who("e1").actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
});

describe("Mandible Frenzy: the end-of-turn clear", () => {
  it("clears the army's record when its turn ends, on the active GM only, and leaves other records", async () => {
    const w = world(antItem(), { victims: [{ id: "e1", gx: 4, gy: 0 }] });
    await run(w, 1);
    foundrySetFlag(w.flags, "mandibleFrenzy", { other: { round: 2, turn: 1, failedIds: ["z"] } });
    w.combat.previous = { combatantId: "army" };
    w.combat.turn = 2;
    await clearMandibleFrenzyOnTurnEnd(w.combat, { turn: 2 }, { isActiveGm: () => false });
    expect(w.flags.mandibleFrenzy.army).toBeDefined();
    await clearMandibleFrenzyOnTurnEnd(w.combat, { name: "irrelevant" }, { isActiveGm: () => true });
    expect(w.flags.mandibleFrenzy.army).toBeDefined(); // not a turn or round change
    await clearMandibleFrenzyOnTurnEnd(w.combat, { turn: 2 }, { isActiveGm: () => true });
    expect(w.flags.mandibleFrenzy).toEqual({ other: { round: 2, turn: 1, failedIds: ["z"] } });
  });
  it("does nothing without a previous combatant and never throws", async () => {
    const w = world(antItem(), { victims: [] });
    await expect(clearMandibleFrenzyOnTurnEnd(w.combat, { turn: 2 }, { isActiveGm: () => true })).resolves.toBeUndefined();
    await expect(clearMandibleFrenzyOnTurnEnd(null, { turn: 2 }, { isActiveGm: () => true })).resolves.toBeUndefined();
  });
});

describe("module wiring (#2230)", () => {
  it("the updateCombat hook clears the record of the turn that ended before auto-play starts the next one", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const at = src.indexOf("clearMandibleFrenzyOnTurnEnd(combat, changes)");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(src.indexOf("autoPlayCombatantTurnIfDue(combat);", at));
  });
});

// ---- #4306 (added after the wiring: the Frightful Chorus test was the behavioural red; this one is checked by a reverted-source mutant): the cost-scaled executor prints the #4190 troop geometry, GM-only ----
describe("Mandible Frenzy (executeCostScaledAreaSave) prints the troop geometry note (#4306)", () => {
  it("a troop user: the GM note carries the emanation heading and the nearest segment; the result text does not", async () => {
    const w = world(antItem(), { victims: enemyRow });
    makeTroopUser(w.army, [[0, 0], [0, 12]], { size: 4 });
    const r = await run(w, 3);
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/emanation from/);
    expect(r.gmNote).toMatch(/segment/);
    expect(r.text).not.toMatch(/emanation from/);
  });
  it("a troop user whose damage roll cannot be made still gets the geometry in the GM note (added late: mutant W4 survived)", async () => {
    const w = world(antItem(), { victims: enemyRow });
    makeTroopUser(w.army, [[0, 0], [0, 12]], { size: 4 });
    globalThis.CONFIG.Dice.rolls = [];
    const r = await run(w, 3);
    expect(r.gmNote).toMatch(/resolve it by hand/);
    expect(r.gmNote).toMatch(/emanation from/);
  });
  it("no troop on either side: no geometry line", async () => {
    const w = world(antItem(), { victims: enemyRow });
    const r = await run(w, 3);
    expect(r.gmNote ?? "").not.toMatch(/emanation from/);
  });
});
