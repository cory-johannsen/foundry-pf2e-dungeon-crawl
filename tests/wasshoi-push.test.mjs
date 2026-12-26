import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";

const pushSpy = vi.hoisted(() => ({ fn: null }));
vi.mock("../scripts/combat-leaves-4.mjs", async (orig) => ({ ...(await orig()), pushTokenAwayWithSteps: (...a) => pushSpy.fn(...a) }));

import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateCostScaledTable, setCostScaledTable } from "../scripts/npc-cost-scaled-area-save.mjs";
import { pushFailed } from "../scripts/cost-scaled-push.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

// #3840: the Dancing Night Parade's Wasshoi! Wasshoi! (a once-per-round cost-scaled adjacent-creature basic Reflex save, DC 41) pushes each creature
// that FAILS its save 10 feet. "In any direction": the module ships straight away from the parade, one of the allowed directions (a named limit).
// Live shapes as tests/orc-skullcrusher-area.test.mjs: a troop with three unlinked 2x2 segment tokens, derived frequency.value on the item,
// `combatant.tokens` repeating the combatant's own token first. pushTokenAwayWithSteps takes SQUARES (combat-leaves-4.mjs).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const WASSHOI = load("tests/fixtures/dancing-night-parade-wasshoi.json");
const raw = load("data/npc-cost-scaled-area-saves.json");
const TABLE = validateCostScaledTable(raw).entries;
const ENTRY = TABLE.find((e) => e.name === "Wasshoi! Wasshoi!");
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

let outcomes; let total; let rolled; let pushes; let pushImpl;
beforeEach(() => {
  installGlobals();
  setCostScaledTable(TABLE);
  outcomes = {}; total = 10; rolled = []; pushes = [];
  pushImpl = async () => [{ gx: 0, gy: 0 }, { gx: 0, gy: 1 }];
  pushSpy.fn = vi.fn(async (...a) => { pushes.push(a); return pushImpl(...a); });
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; rolled.push(formula); }
    async evaluate() { this.total = total; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); rolled.pop(); return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setCostScaledTable(null); vi.restoreAllMocks(); });

describe("the row", () => {
  it("is the reviewed Wasshoi! Wasshoi! row: DC 41, 5 ft, once per round, three bludgeoning costs, push 10 ft, held by the Dancing Night Parade", () => {
    expect(validateCostScaledTable(raw).problems).toEqual([]);
    expect(ENTRY).toMatchObject({ descriptionHash: descriptionHash(WASSHOI.item.system.description.value), emanationFeet: 5, save: "reflex", dc: 41, oncePerRound: true, heldBy: ["Dancing Night Parade"], pushOnFailure: { feet: 10 } });
    expect(ENTRY.costs.map((c) => [c.actions, c.formula, c.type, c.recordsFailures])).toEqual([[1, "1d10+7", "bludgeoning", false], [2, "4d10+14", "bludgeoning", false], [3, "6d10+14", "bludgeoning", false]]);
  });
  it("the shipped table still validates against the schema, which knows pushOnFailure", () => {
    const ajv = new Ajv({ allErrors: true });
    const validate = ajv.compile(load("data/schema/npc-cost-scaled-area-saves.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    for (const bad of [{ feet: 0 }, { feet: 7 }, { feet: "10" }, {}, { feet: 10, dir: "up" }]) {
      const copy = structuredClone(raw);
      copy.entries.find((e) => e.name === "Wasshoi! Wasshoi!").pushOnFailure = bad;
      expect(ajv.compile(load("data/schema/npc-cost-scaled-area-saves.schema.json"))(copy), JSON.stringify(bad)).toBe(false);
    }
  });
  it("the validator accepts pushOnFailure { feet: 10 } and rejects 0, 7, a string, a missing feet and an extra key; other rows carry none", () => {
    const withPush = (v) => validateCostScaledTable({ version: 1, entries: [{ ...ENTRY, pushOnFailure: v }] });
    expect(withPush({ feet: 10 }).problems).toEqual([]);
    expect(withPush({ feet: 5 }).problems).toEqual([]);
    for (const bad of [{ feet: 0 }, { feet: 7 }, { feet: "10" }, {}, { feet: 10, dir: "up" }, 10, null]) {
      const r = withPush(bad);
      expect(r.entries, JSON.stringify(bad)).toEqual([]);
      expect(r.problems.join("|"), JSON.stringify(bad)).toMatch(/pushOnFailure/);
    }
    expect(TABLE.filter((e) => e.name !== "Wasshoi! Wasshoi!").every((e) => e.pushOnFailure === undefined)).toBe(true);
  });
  const data = checkPf2eDataDir();
  it.skipIf(data.missing)("its hash is the real pack item's, and the pack text says the failure push is 10 feet", () => {
    const actor = JSON.parse(readFileSync(`${data.packsDir}/fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain/dancing-night-parade.json`, "utf8"));
    const item = actor.items.find((i) => i.name === "Wasshoi! Wasshoi!");
    expect(item.system.description.value).toBe(WASSHOI.item.system.description.value);
    expect(descriptionHash(item.system.description.value)).toBe(ENTRY.descriptionHash);
    expect(item.system.description.value).toMatch(/fails its save is pushed 10 feet in any direction/);
  });
});

describe("pushFailed (the leaf)", () => {
  const tok = (id, x, y) => ({ id, x: x * G, y: y * G, width: 2, height: 2 });
  const view = (id, x, y) => ({ id, name: id, token: { id: `t-${id}`, x: x * G, y: y * G, width: 1, height: 1 }, actor: { name: id } });
  const troop = () => ({ id: "p", name: "Dancing Night Parade", token: tok("s0", 0, 0), tokens: [tok("s0", 0, 0), tok("s1", 4, 0)], actor: { name: "Dancing Night Parade", type: "npc", system: { traits: { value: ["troop"] } }, traits: new Set(["troop"]) } });
  const combatOf = (distance = 5) => ({ scene: { grid: { size: G, distance } } });

  it("pushes every victim straight away, converting the 10 feet to squares by the scene grid", async () => {
    for (const [distance, squares] of [[5, 2], [10, 1], [2.5, 4]]) {
      const push = vi.fn(async () => [{ gx: 1, gy: 1 }]);
      const r = await pushFailed(combatOf(distance), troop(), ENTRY, [view("a", 0, 2), view("b", 1, 2)], { pushTokenAwayWithSteps: push });
      expect(push).toHaveBeenCalledTimes(2);
      expect(push.mock.calls.map((c) => c[3]), `grid ${distance}`).toEqual([squares, squares]);
      expect(r.pushed).toEqual(["a", "b"]);
      expect(r.blocked).toEqual([]);
    }
  });
  it("pushes away from the NEAREST segment of a troop caster, and names the direction in the line", async () => {
    const push = vi.fn(async () => [{ gx: 1, gy: 1 }]);
    const r = await pushFailed(combatOf(), troop(), ENTRY, [view("far", 7, 0), view("near", 0, 2)], { pushTokenAwayWithSteps: push });
    expect(push.mock.calls[0][1].token.id).toBe("s1");
    expect(push.mock.calls[1][1].token.id).toBe("s0");
    expect(r.text).toMatch(/far is pushed 10 feet, straight away from the parade/);
  });
  it("a blocked push leaves the victim and says so; a throwing push does not stop the next victim", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const push = vi.fn(async (_c, _a, target) => { if (target.id === "a") return []; if (target.id === "b") throw new Error("boom"); return [{ gx: 1, gy: 1 }]; });
    const r = await pushFailed(combatOf(), troop(), ENTRY, [view("a", 0, 2), view("b", 1, 2), view("c", 0, 3)], { pushTokenAwayWithSteps: push });
    spy.mockRestore();
    expect(push).toHaveBeenCalledTimes(3);
    expect(r.pushed).toEqual(["c"]);
    expect(r.blocked).toEqual(["a", "b"]);
    expect(r.text).toMatch(/a could not be pushed/);
    expect(r.text).toMatch(/b could not be pushed/);
  });
  it("an entry with no pushOnFailure, or no victims, pushes nothing", async () => {
    const push = vi.fn();
    expect(await pushFailed(combatOf(), troop(), { ...ENTRY, pushOnFailure: undefined }, [view("a", 0, 2)], { pushTokenAwayWithSteps: push })).toEqual({ pushed: [], blocked: [], text: "" });
    expect(await pushFailed(combatOf(), troop(), ENTRY, [], { pushTokenAwayWithSteps: push })).toEqual({ pushed: [], blocked: [], text: "" });
    expect(push).not.toHaveBeenCalled();
  });
});

function victimActor(id) {
  const hp = { value: 100, max: 100, temp: 0 };
  return {
    id, type: "character", flags: {}, items: [], itemTypes: { action: [], effect: [], condition: [] }, system: { attributes: { hp }, traits: { value: [] } }, attributes: { resistances: [], weaknesses: [], immunities: [] },
    getRollData: () => ({}), getCondition: () => null,
    applyDamage: vi.fn(async ({ damage }) => { hp.value = Math.max(0, hp.value - (typeof damage === "object" ? damage.total : damage)); }),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async (args) => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[id] ?? "failure" } } } });
      return { total: 15, dice: [], options: args };
    }) } },
  };
}
let nextId = 0;
function wasshoiItem({ text = null } = {}) {
  const item = structuredClone(WASSHOI.item);
  if (text) item.system.description.value = text;
  item.system.frequency.value = item.system.frequency.max; // pf2e derives frequency.value on an owned item
  const id = `ww${nextId++}`;
  return { ...item, id, uuid: `Actor.parade.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) if (k === "system.frequency.value") this.system.frequency.value = v; }) };
}
function world(item, { victims = [], actorName = "Dancing Night Parade", round = 2, segments = 3 } = {}) {
  const actorFlags = {};
  const mkActor = (id) => ({
    id, name: actorName, type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], condition: [] },
    system: { actions: [], attributes: { hp: { value: 450, max: 450, thresholds: [{ hp: 450, segments: 4 }, { hp: 300, segments: 3 }, { hp: 150, segments: 2 }] } }, traits: { value: ["chaotic", "spirit", "troop"] } },
    getRollData: () => ({}), getCondition: () => null,
    getFlag: (m, k) => (m === MODULE ? actorFlags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) actorFlags[k] = v; }),
  });
  const actor = mkActor("troop-a");
  const tokens = Array.from({ length: segments }, (_v, i) => {
    const a = i === 0 ? actor : mkActor(`troop-a-s${i}`);
    return { id: `seg${i}`, x: i * 2 * G, y: 0, width: 2, height: 2, disposition: -1, actor: a, flags: { pf2e: { troop: { id: "troop-1", linked: false } } } };
  });
  const troop = { id: "troop", name: actorName, isDefeated: false, actor, token: tokens[0], combat: null, flags: { pf2e: { troop: "troop-1" } } };
  Object.defineProperty(troop, "tokens", { get: () => [tokens[0], ...tokens] });
  const mk = (v) => ({ id: v.id, name: v.id, isDefeated: false, actor: victimActor(v.id), token: { id: `t-${v.id}`, x: v.gx * G, y: v.gy * G, width: 1, height: 1, disposition: 1, getFlag: () => undefined } });
  const flags = { agentTurnState: { combatantId: "troop", round, turn: 1, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, abilityRecharge: {} };
  const combat = {
    id: "combat1", round, turn: 1, scene: { grid: { size: G, distance: 5 }, walls: { contents: [] } }, combatants: [troop, ...victims.map(mk)], flags,
    getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }),
  };
  troop.combat = combat;
  combat.turns = combat.combatants;
  return { combat, troop, actor, actorFlags, tokens, who: (id) => combat.combatants.find((c) => c.id === id) };
}
async function candidatesFor(w, remaining = 3) {
  const entries = await computeNpcSelfEntries(w.combat, w.troop, remaining);
  const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
  const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "wasshoi-wasshoi" }] });
  return { entries, candidates };
}
const wasshoi = (list) => list.filter((e) => e.family === "costScaledAreaSave");
const run = async (w, cost) => {
  const { candidates } = await candidatesFor(w);
  const candidate = wasshoi(candidates).find((c) => c.cost === cost);
  expect(candidate, `a ${cost}-action candidate must be offered before executing`).toBeTruthy();
  return executeNpcSelfCandidate(w.combat, w.troop, candidate);
};
const hp = (w, id) => w.who(id).actor.system.attributes.hp.value;
const two = [{ id: "e1", gx: 0, gy: 2 }, { id: "e2", gx: 3, gy: 2 }];

describe("Wasshoi! Wasshoi!: the offer", () => {
  it("is offered at every affordable action count with the table's damage and DC 41", async () => {
    for (const [remaining, costs] of [[3, [1, 2, 3]], [2, [1, 2]], [1, [1]], [0, []]]) {
      const { entries } = await candidatesFor(world(wasshoiItem(), { victims: two }), remaining);
      expect(wasshoi(entries).map((e) => e.cost), `${remaining} actions`).toEqual(costs);
    }
    const { entries } = await candidatesFor(world(wasshoiItem(), { victims: two }));
    expect(wasshoi(entries).map((e) => e.summary)).toEqual([expect.stringContaining("1d10+7 bludgeoning"), expect.stringContaining("4d10+14 bludgeoning"), expect.stringContaining("6d10+14 bludgeoning")]);
    for (const e of wasshoi(entries)) expect(e.summary).toMatch(/basic Reflex save \(DC 41\)/);
  });
  it("a changed text, or another holder, switches it off", async () => {
    const text = WASSHOI.item.system.description.value;
    expect(wasshoi((await candidatesFor(world(wasshoiItem({ text: text.replace("10 feet", "15 feet") }), { victims: two }))).entries)).toEqual([]);
    expect(wasshoi((await candidatesFor(world(wasshoiItem(), { victims: two, actorName: "Orc Warchief" }))).entries)).toEqual([]);
  });
});

describe("Wasshoi! Wasshoi!: the push", () => {
  it("pushes a creature that fails and one that critically fails 10 feet (2 squares) straight away from the nearest segment; a success and a critical success stay", async () => {
    const w = world(wasshoiItem(), { victims: [{ id: "f", gx: 0, gy: 2 }, { id: "cf", gx: 3, gy: 2 }, { id: "s", gx: 5, gy: 2 }, { id: "cs", gx: 6, gy: 2 }] });
    outcomes = { f: "failure", cf: "criticalFailure", s: "success", cs: "criticalSuccess" };
    const r = await run(w, 2);
    expect(r).toMatchObject({ performed: true });
    expect(pushes.map((p) => p[2].id)).toEqual(["f", "cf"]);
    expect(pushes.every((p) => p[3] === 2)).toBe(true);
    expect(pushes.map((p) => p[1].token.id)).toEqual(["seg0", "seg1"]);
    expect(r.text).toMatch(/f is pushed 10 feet, straight away from the parade/);
    expect(r.text).toMatch(/cf is pushed 10 feet/);
    expect(r.text).not.toMatch(/\bs is pushed|\bcs is pushed/);
    expect(rolled).toEqual(["(4d10+14)[bludgeoning]"]);
  });
  it("nobody fails: nothing is pushed, and the damage still applies once", async () => {
    const w = world(wasshoiItem(), { victims: two });
    outcomes = { e1: "success", e2: "criticalSuccess" };
    await run(w, 1);
    expect(pushes).toEqual([]);
    expect(rolled).toEqual(["(1d10+7)[bludgeoning]"]);
  });
  it("a blocked push leaves the victim in place with a note and the next victim is still pushed", async () => {
    const w = world(wasshoiItem(), { victims: two });
    pushImpl = async (_c, _a, target) => (target.id === "e1" ? [] : [{ gx: 1, gy: 1 }]);
    const r = await run(w, 3);
    expect(pushes).toHaveLength(2);
    expect(r.text).toMatch(/e1 could not be pushed/);
    expect(r.text).toMatch(/e2 is pushed 10 feet/);
  });
  it("is not offered again the same round (once per round), and is offered next round", async () => {
    const w = world(wasshoiItem(), { victims: two, round: 2 });
    await run(w, 2);
    for (const remaining of [3, 2, 1]) expect(wasshoi((await candidatesFor(w, remaining)).entries), `${remaining} actions`).toEqual([]);
    w.combat.round = 3;
    w.actor.items[0].system.frequency.value = 1;
    expect(wasshoi((await candidatesFor(w)).entries).map((e) => e.cost)).toEqual([1, 2, 3]);
  });
});
