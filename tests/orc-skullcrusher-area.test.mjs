import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateCostScaledTable, setCostScaledTable, usedThisRound } from "../scripts/npc-cost-scaled-area-save.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

// #3270 Task 2: the Orc Skullcrushers' Crush Skulls through the REAL pipeline (computeNpcSelfEntries -> the vocabulary and
// candidate builders -> executeNpcSelfCandidate), with the real pf2e 8.7.2 item (tests/fixtures/orc-skullcrushers-crush-skulls.json).
//
// LIVE STEP SETTLED FROM CODE AND PACK DATA (UNVERIFIED LIVE; the ops-verifier's zz probe is still owed):
//   - The Orc Skullcrushers (pathfinder-npc-core, pf2e 8.7.2) hold NO Strike item: only Troop Defenses, Troop Movement, Chant of
//     Dominance, Crush Skulls and Sacred Salvo (all `action` items). HP 120; the segment count comes from the derived
//     `system.attributes.hp.thresholds` (Thresholds 80 (3 segments), 40 (2 segments) in the pack text), read by troop-segments.mjs.
//   - No function on the offer path (computeNpcSelfEntries -> costScaledAreaSaveEntries, buildNpcSelfVocabulary,
//     buildNpcSelfCandidates) reads a Strike item or `system.actions`: grep of scripts/ found no gate that withholds an area
//     action from a creature without a Strike. The area action was missing because Crush Skulls was in NO reviewed table, so
//     nothing recognised it (no gate was changed). The one geometry gap on that path was enemiesInEmanation measuring the
//     emanation from the combatant's single token; a troop emanates from every segment (#2530), now done there.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const SKULL = load("tests/fixtures/orc-skullcrushers-crush-skulls.json");
const TABLE = validateCostScaledTable(load("data/npc-cost-scaled-area-saves.json")).entries;
const MODULE = "pf2e-dungeon-crawl";
const G = 100;

let outcomes;
let total;
let rolled;
beforeEach(() => {
  installGlobals();
  setCostScaledTable(TABLE);
  outcomes = {};
  total = 10;
  rolled = [];
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; rolled.push(formula); }
    async evaluate() { this.total = total; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); rolled.pop(); return r; }
    async toMessage() {}
  }];
});
afterEach(() => { setCostScaledTable(null); vi.restoreAllMocks(); });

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

/** The real Crush Skulls item with the live shape (derived frequency.value) when asked. */
let nextId = 0;
function crushItem({ live = true, text = null } = {}) {
  const item = structuredClone(SKULL.item);
  if (text) item.system.description.value = text;
  if (live) item.system.frequency.value = item.system.frequency.max; // pf2e derives frequency.value on an owned item
  const id = `cs${nextId++}`;
  return { ...item, id, uuid: `Actor.troop.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) if (k === "system.frequency.value") this.system.frequency.value = v; }) };
}

/**
 * The live troop: a type-npc actor with the troop trait and derived hp.thresholds, NO Strike (items are actions only),
 * three unlinked segment tokens each with its own synthetic actor, `combatant.tokens` repeating the combatant's own token
 * first (CombatantPF2e#tokens, pf2e.mjs ~27356). Segments are 2x2 squares in a row: x 0-2, 2-4, 4-6.
 */
function world(item, { victims = [], actorName = "Orc Skullcrushers", round = 2, segments = 3 } = {}) {
  const actorFlags = {};
  const mkActor = (id) => ({
    id, name: actorName, type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], condition: [] },
    system: { actions: [], attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } }, traits: { value: ["humanoid", "orc", "troop"] } },
    getRollData: () => ({}), getCondition: () => null,
    getFlag: (m, k) => (m === MODULE ? actorFlags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) actorFlags[k] = v; }),
  });
  const actor = mkActor("troop-a");
  const tokens = Array.from({ length: segments }, (_v, i) => {
    const own = i === 0;
    const a = own ? actor : mkActor(`troop-a-s${i}`);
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
  const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "crush-skulls" }] });
  return { entries, vocabulary, candidates };
}
const crush = (list) => list.filter((e) => e.family === "costScaledAreaSave");
const run = async (w, cost) => {
  const { candidates } = await candidatesFor(w);
  const candidate = crush(candidates).find((c) => c.cost === cost);
  expect(candidate, `a ${cost}-action candidate must be offered before executing`).toBeTruthy();
  return executeNpcSelfCandidate(w.combat, w.troop, candidate);
};
const hp = (w, id) => w.who(id).actor.system.attributes.hp.value;
const adjacentToFirst = [{ id: "e1", gx: 0, gy: 2 }];

describe("the pack", () => {
  it("the Orc Skullcrushers' own Crush Skulls is the reviewed text, the troop has no Strike and its segment thresholds are 80 (3) and 40 (2)", () => {
    const { packsDir } = requirePf2eDataDir();
    const actor = JSON.parse(readFileSync(`${packsDir}/pathfinder-npc-core/ancestry-npcs/orc/orc-skullcrushers.json`, "utf8"));
    const item = actor.items.find((i) => i.name === "Crush Skulls");
    expect(descriptionHash(item.system.description.value)).toBe(TABLE.find((e) => e.name === "Crush Skulls").descriptionHash);
    expect(item.system.description.value).toBe(SKULL.item.system.description.value);
    expect(actor.system.attributes.ac.details).toContain("Thresholds 80 (3 segments), 40 (2 segments)");
    expect(actor.items.filter((i) => i.type === "melee" || i.type === "weapon")).toEqual([]);
  });
});

describe("Crush Skulls: the offer for a troop with no Strike", () => {
  it.each([["compendium shape", false], ["live shape (derived frequency.value)", true]])("is offered at every affordable action count with the table's damage and DC 22, %s", async (_l, live) => {
    for (const [remaining, costs] of [[3, [1, 2, 3]], [2, [1, 2]], [1, [1]], [0, []]]) {
      const w = world(crushItem({ live }), { victims: adjacentToFirst });
      expect(w.actor.system.actions, "the troop has no Strike").toEqual([]);
      const { entries, candidates } = await candidatesFor(w, remaining);
      expect(crush(entries).map((e) => e.cost), `${remaining} actions`).toEqual(costs);
      expect(crush(candidates).map((c) => c.cost).sort(), `${remaining} actions`).toEqual(costs);
    }
    const w = world(crushItem({ live }), { victims: adjacentToFirst });
    const { entries } = await candidatesFor(w);
    expect(crush(entries).map((e) => e.summary)).toEqual([
      expect.stringContaining("1d12 bludgeoning"), expect.stringContaining("1d12+8 bludgeoning"), expect.stringContaining("2d12+8 bludgeoning"),
    ]);
    for (const e of crush(entries)) { expect(e.summary).toMatch(/5-foot emanation.*basic Reflex save \(DC 22\)/); expect(e).toMatchObject({ name: "Crush Skulls", affectedIds: ["e1"], frequencyLabel: "1/round" }); }
  });
  it("measures the 5-foot emanation from every segment token, not only the combatant's own", async () => {
    const ids = async (victims) => crush((await candidatesFor(world(crushItem(), { victims }), 1)).entries).flatMap((e) => e.affectedIds);
    expect(await ids([{ id: "east", gx: 6, gy: 0 }]), "next to the THIRD segment only").toEqual(["east"]);
    expect(await ids([{ id: "mid", gx: 2, gy: 2 }]), "below the second segment").toEqual(["mid"]);
    expect(await ids([{ id: "far", gx: 7, gy: 0 }]), "one square past the third segment").toEqual([]);
    expect(await ids([{ id: "far2", gx: 0, gy: 3 }]), "one square below the first segment").toEqual([]);
    expect(await ids([])).toEqual([]);
  });
  it("is not offered for a changed text or another holder, and nothing else is offered in its place", async () => {
    const text = SKULL.item.system.description.value;
    const drifted = await candidatesFor(world(crushItem({ text: text.replace("dc:22", "dc:23") }), { victims: adjacentToFirst }));
    expect(drifted.entries.filter((e) => /crush/i.test(e.name))).toEqual([]);
    expect(crush((await candidatesFor(world(crushItem(), { victims: adjacentToFirst, actorName: "Orc Warchief" }))).entries)).toEqual([]);
  });
});

describe("Crush Skulls: once per round", () => {
  it("after one use it is not offered again that round at any cost, and is offered next round", async () => {
    const w = world(crushItem(), { victims: adjacentToFirst, round: 2 });
    const r = await run(w, 2);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(w.actorFlags.areaUsedRound).toBe(2);
    expect(usedThisRound(w.actor, 2)).toBe(true);
    for (const remaining of [3, 2, 1]) expect(crush((await candidatesFor(w, remaining)).entries), `${remaining} actions, same round`).toEqual([]);
    w.combat.round = 3;
    w.item = w.actor.items[0];
    w.item.system.frequency.value = 1; // pf2e refreshes the per-round frequency on the creature's turn
    expect(crush((await candidatesFor(w)).entries).map((e) => e.cost)).toEqual([1, 2, 3]);
  });
  it("holds even when the item's own frequency count was not spent (the stamp, not the count, is the gate)", async () => {
    const w = world(crushItem(), { victims: adjacentToFirst, round: 2 });
    await run(w, 1);
    w.actor.items[0].system.frequency.value = 1;
    expect(crush((await candidatesFor(w)).entries)).toEqual([]);
  });
  it("a candidate built before the use refuses to run a second time that round (nothing spent, nothing rolled)", async () => {
    const w = world(crushItem(), { victims: adjacentToFirst, round: 2 });
    const { candidates } = await candidatesFor(w);
    const candidate = crush(candidates).find((c) => c.cost === 1);
    await executeNpcSelfCandidate(w.combat, w.troop, candidate);
    const damaged = rolled.length;
    w.actor.items[0].system.frequency.value = 1; // the item's own count is back: only the round stamp can refuse
    const again = await executeNpcSelfCandidate(w.combat, w.troop, candidate);
    expect(again.performed).toBe(false);
    expect(rolled.length).toBe(damaged);
  });
  it("is stamped only by a use that happened: a use with no enemy in the emanation leaves it offered", async () => {
    const w = world(crushItem(), { victims: [{ id: "far", gx: 9, gy: 0 }], round: 2 });
    expect((await candidatesFor(w)).candidates).toEqual([]);
    expect(w.actorFlags.areaUsedRound).toBeUndefined();
  });
});

describe("Crush Skulls: the execution", () => {
  it.each([[1, "(1d12)[bludgeoning]"], [2, "(1d12+8)[bludgeoning]"], [3, "(2d12+8)[bludgeoning]"]])("a %i-action use rolls %s once and each enemy saves against Reflex DC 22 with the area-effect option", async (cost, formula) => {
    const victims = [{ id: "e1", gx: 0, gy: 2 }, { id: "e2", gx: 6, gy: 1 }];
    const item = crushItem();
    const w = world(item, { victims });
    const r = await run(w, cost);
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(rolled).toEqual([formula]);
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    for (const id of ["e1", "e2"]) {
      const args = w.who(id).actor.saves.reflex.roll.mock.calls[0][0];
      expect(args.dc.value).toBe(22);
      expect(args.extraRollOptions).toContain("area-effect");
    }
    expect(r.results.map((x) => x.targetId)).toEqual(["e1", "e2"]);
  });
  it("applies basic-save damage by degree and records nothing for Grasping Mandibles", async () => {
    const victims = ["cs", "su", "fa", "cf"].map((id, i) => ({ id, gx: i, gy: 2 }));
    outcomes = { cs: "criticalSuccess", su: "success", fa: "failure", cf: "criticalFailure" };
    total = 12;
    const w = world(crushItem(), { victims });
    await run(w, 2);
    expect(hp(w, "cs")).toBe(100);
    expect(hp(w, "su")).toBe(100 - 6);
    expect(hp(w, "fa")).toBe(100 - 12);
    expect(hp(w, "cf")).toBe(100 - 24);
    expect(w.combat.flags.mandibleFrenzy).toBeUndefined();
  });
});
