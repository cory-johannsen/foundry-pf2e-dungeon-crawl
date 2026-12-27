import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateSwarmingBitesTable, setSwarmingBitesTable, executeSwarmingBites, swarmingBitesEntries } from "../scripts/swarming-bites.mjs";
import { loadAfflictionTable } from "../scripts/afflictions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { swarmDoc } from "./helpers/swarm-pack.mjs";
import { BATCHES } from "./fixtures/swarming-bites-shapes.mjs";

// #2993: every reviewed row of the other swarms, run through executeSwarmingBites with the REAL pack actor's own items and the shipped row, one creature per save degree
// (and an ally in the space). What each degree must do is read from the shape file (typed from the pack text), not from the row: damage rolled once, "each creature" hits the
// ally and "each enemy" does not, per-degree conditions / persistent damage / extra damage as written (list persistent entries scaled by the save), the exposure at its degrees,
// the temporary HP equal to the damage dealt, the GM note. DEPS STUBS (disclosed, as tests/swarming-bites-fields.test.mjs): rollSave answers the scripted degree,
// applyBasicSaveDamage scales a fake HP pool (crit success none, success half, failure full, crit failure double of a 20 roll), applyDegree / addPersistentDamage /
// applyUntilHealed / writeTempHp record what they were handed; the afflictions are the REAL shipped table with a recording marker. The live shape: the swarm and its victims are
// NPC/character actors on UNLINKED tokens (actor.isToken, token.actorLink false, hp { value, max, temp }, immunities as { type } objects).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateSwarmingBitesTable(load("data/npc-swarming-bites.json")).entries;
const AFFLICTIONS = loadAfflictionTable(load("data/npc-afflictions.json"), { hashOf: descriptionHash });
const GRID = 100;
const OUTCOMES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const LOST = { criticalSuccess: 0, success: 10, failure: 20, criticalFailure: 40 }; // of a 20 roll
const SCALE = { criticalSuccess: null, success: "0.5 * ", failure: "", criticalFailure: "2 * " };
const ROLLS = [];

beforeEach(() => {
  ROLLS.length = 0;
  setSwarmingBitesTable(TABLE);
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; ROLLS.push(formula); }
    async evaluate() { this.total = 20; return this; }
    async toMessage() {}
  }] } };
});
afterEach(() => { setSwarmingBitesTable(null); vi.restoreAllMocks(); });

class Coll { constructor(l) { this.contents = l; } [Symbol.iterator]() { return this.contents[Symbol.iterator](); } find(f) { return this.contents.find(f); } filter(f) { return this.contents.filter(f); } }
function actorOf(id, { type = "character", name = id } = {}) {
  const pool = { value: 100, max: 100, temp: 0 };
  const actor = {
    id: `actor-${id}`, name, type, isToken: true, items: new Coll([]), itemTypes: { effect: [], condition: [] },
    deleteEmbeddedDocuments: vi.fn(async () => []),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ ...d, id: `m-${id}-${i}`, flags: structuredClone(d.flags ?? {}), update: vi.fn(async () => {}) }))),
    system: { attributes: { hp: pool, immunities: [] }, traits: { value: [] } }, attributes: { hp: pool, immunities: [] },
    traits: new Set(), statuses: new Set(), getCondition: () => null, conditions: [],
  };
  return actor;
}

async function cast(carrier) {
  const doc = swarmDoc(carrier);
  const items = doc.items.map((i, n) => ({ ...structuredClone(i), id: i.name === "Swarming Bites" ? "bites" : `i${n}`, toMessage: vi.fn(async () => {}) }));
  const item = items.find((i) => i.name === "Swarming Bites");
  const swarmActor = { ...actorOf("swarm", { type: "npc", name: carrier }), items: new Coll(items) };
  const swarm = { id: "swarm", name: carrier, isDefeated: false, actor: swarmActor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1, actorLink: false } };
  const place = (id, gx, gy, disposition) => ({ id, name: id, isDefeated: false, actor: actorOf(id), token: { id: `t-${id}`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition, actorLink: false } });
  const combatants = [swarm, ...OUTCOMES.map((o, i) => place(o, i % 2, Math.floor(i / 2), 1)), place("ally", 2, 0, -1)];
  combatants.find((c) => c.id === "ally").token.x = 100; combatants.find((c) => c.id === "ally").token.y = 100; // inside the 2x2 space, beside the foes
  const combat = { id: "c1", round: 2, turn: 0, scene: { grid: { size: GRID, distance: 5 } }, combatants };
  const calls = { applied: [], degree: [], persistent: [], healed: [], tempHp: [] };
  const deps = {
    opponents: (_c, c) => combat.combatants.filter((o) => o.id !== c.id && o.token && o.token.disposition !== c.token.disposition),
    rollSave: vi.fn(async (_c, victim) => (victim.id === "ally" ? "failure" : victim.id)),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, victim) => {
      calls.applied.push({ id: victim.id, outcome, formula: roll.formula });
      if (roll.formula.startsWith("(1d4)[bleed]") && calls.applied.some((c) => c.id === victim.id && c !== calls.applied.at(-1))) return; // an as-written extra roll (no HP bookkeeping)
      if (outcome === "criticalSuccess") return;
      if (calls.applied.filter((c) => c.id === victim.id).length > 1) return; // only the first (basic-save) roll moves the fake pool
      victim.actor.system.attributes.hp.value -= LOST[outcome] ?? 20;
    }),
    afflictions: async () => ({ table: AFFLICTIONS, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2, rollSave: async () => "criticalSuccess", applyCondition: async () => true, removeCondition: async () => {}, applyDamage: async () => {}, post: async () => {}, whisper: async () => {} }),
    applyDegree: vi.fn(async (_c, _s, _i, victim, degree) => { calls.degree.push({ id: victim.id, conditions: structuredClone(degree.conditions) }); return degree.conditions.map((c) => c.slug).join(", "); }),
    addPersistentDamage: vi.fn(async (actor, p) => { calls.persistent.push({ id: actor.name, ...p }); }),
    applyUntilHealed: vi.fn(async (victim, args) => { calls.healed.push({ id: victim.id, ...args }); return "applied"; }),
    writeTempHp: vi.fn(async (actor, amount) => { calls.tempHp.push({ id: actor.name, amount }); }),
  };
  const candidate = { type: "npcSelf", family: "swarmingBites", name: "Swarming Bites", itemId: "bites", affectedIds: [] };
  const result = await executeSwarmingBites(combat, swarm, candidate, item, deps);
  const offer = await swarmingBitesEntries(combat, swarm, item, 3, deps);
  return { result, calls, offer, combat, victimOf: (id) => combatants.find((c) => c.id === id) };
}

const cases = BATCHES.flatMap((b) => b.rows.map((r) => [b.shape, r.slug, r]));
describe("each other-swarm row, executed from its real pack item", () => {
  it.each(cases)("%s: %s", async (_shape, _slug, shape) => {
    const { row } = shape;
    const { result, calls, offer, victimOf } = await cast(shape.heldBy[0]);
    expect(result.performed).toBe(true);
    const list = Array.isArray(row.damage) ? row.damage : [row.damage];
    expect(ROLLS[0], "the immediate damage is ONE roll").toBe(list.filter((d) => !d.persistent).map((d) => `(${d.formula})[${d.type}]`).join(","));
    const mainRolls = calls.applied.filter((c) => c.formula === ROLLS[0]);
    const hit = mainRolls.map((c) => c.id).sort();
    expect(hit, row.audience === "all" ? "each creature: the ally too" : "each enemy: not the ally").toEqual(row.audience === "all" ? [...OUTCOMES, "ally"].sort() : [...OUTCOMES].sort());
    expect(offer[0].affectedIds.includes("ally")).toBe(row.audience === "all");
    for (const o of OUTCOMES) {
      const degree = row.degrees?.[o];
      const conds = (degree?.conditions ?? []).filter((c) => !c.untilHealed).map((c) => ({ slug: c.slug, ...(c.value != null ? { value: c.value } : {}), ...(c.durationSeconds != null ? { durationSeconds: c.durationSeconds } : {}) }));
      expect(calls.degree.filter((d) => d.id === o).map((d) => d.conditions), `${o} conditions`).toEqual(conds.length ? [conds] : []);
      const healing = (degree?.conditions ?? []).filter((c) => c.untilHealed && LOST[o] > 0);
      expect(calls.healed.filter((h) => h.id === o).map((h) => [h.conditionSlug, h.value]), `${o} until healed`).toEqual(healing.map((c) => [c.slug, c.value]));
      const persistent = [
        ...(SCALE[o] === null ? [] : list.filter((d) => d.persistent).map((d) => ({ id: o, formula: `${SCALE[o]}${d.formula}`, type: d.type }))),
        ...(degree?.persistent ? [{ id: o, ...degree.persistent }] : []),
      ];
      expect(calls.persistent.filter((p) => p.id === o), `${o} persistent`).toEqual(persistent);
      const extra = calls.applied.filter((c) => c.id === o && c.formula !== ROLLS[0]);
      expect(extra, `${o} extra damage`).toEqual(degree?.damage ? [{ id: o, outcome: "failure", formula: `(${degree.damage.formula})[${degree.damage.type}]` }] : []);
      const exposed = result.results.find((r) => r.targetId === o).exposure;
      const markers = victimOf(o).actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs).map((d) => d.flags?.["pf2e-dungeon-crawl"]?.affliction?.slug);
      if (row.exposure?.on.includes(o)) {
        expect(exposed, `${o} exposure`).toMatch(new RegExp(row.exposure.affliction.split("-")[0], "i"));
        expect(markers, `${o}: the affliction marker recorded on the creature`).toEqual([row.exposure.affliction]);
      } else {
        expect(exposed, `${o} no exposure`).toBeUndefined();
        expect(markers, `${o}: no marker`).toEqual([]);
      }
    }
    if (row.tempHpFromDamage) expect(calls.tempHp).toEqual([{ id: shape.heldBy[0], amount: 70 }]);
    else expect(calls.tempHp).toEqual([]);
    if (row.gmNote) expect(result.gmNote).toContain(row.gmNote);
    else expect(result.gmNote).toBeUndefined();
  });
});
