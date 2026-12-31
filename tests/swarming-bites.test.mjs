import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  validateSwarmingBitesTable, setSwarmingBitesTable, enemiesInOwnSpace, swarmingBitesEntries, executeSwarmingBites,
} from "../scripts/swarming-bites.mjs";
import { loadAfflictionTable } from "../scripts/afflictions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildEvent } from "../scripts/creature-events.mjs";
import { swarmItem } from "./helpers/swarm-pack.mjs";

// #2799: Swarming Bites against the swarm's own space. Real pf2e 8.7.2 items and the real reviewed tables; the combat machinery comes in through the
// deps bag, so these tests stand in for it (DEPS STUBS, disclosed): `opponents` is a disposition filter, `rollSave` answers a scripted degree per
// creature, `applyBasicSaveDamage` scales a fake HP pool like the module's own (half on a success, double on a critical failure, none on a
// critical success) so the executor's HP measurement is real, and the afflictions deps carry the real table with a scripted Fortitude degree.
// #3248: the damage call passes the roll option `area-damage` (pf2e tests a weakness of type `area-damage` against that literal option;
// from pf2e source, not live: applyDamage's `rollOptions` is spread into a Set, so an Array works). The fake below applies a live-shaped
// weakness ({ type, value } objects in system.attributes.weaknesses) only when that option is passed, as pf2e's applyIWR does.
// #3249, from pf2e source and module code, not live (the ops-verifier checks live): applyDefeatIfReducedToZero (dungeon-combat.mjs) toggles
// `isDefeated` for an NPC at 0 HP (so an NPC at 0 HP is defeated, and gets pf2e's `dead` status through toggleDefeated), but for a character
// it only raises `dying` and leaves `isDefeated` false ("a downed PC deliberately never gets isDefeated", combat-leaves.mjs); a character
// is dead when `actor.statuses` (a live Set of slugs) has `dead` (pf2e's base `isDead`), or it holds the `dead` condition. A character whose
// combatant is flagged defeated while still dying is NOT dead (combat-primitives isDyingDefeatedCharacter), so only the `dead` status counts.
// The REAL pipeline (computeNpcSelfEntries / executeNpcSelfCandidate, the real afflictions and Blood Drain) is tests/swarming-bites-wiring.test.mjs.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLE = validateSwarmingBitesTable(load("data/npc-swarming-bites.json")).entries;
const AFFLICTIONS = loadAfflictionTable(load("data/npc-afflictions.json"), { hashOf: descriptionHash });
const GRID = 100;
const MAND = "Mandragora Swarm";

beforeEach(() => {
  setSwarmingBitesTable(TABLE);
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; ROLLS.push(formula); }
    async evaluate() { this.total = 40; return this; }
    async toMessage() {}
  }] } };
});
afterEach(() => setSwarmingBitesTable(null));
const ROLLS = [];

class Coll { constructor(l) { this.contents = l; } [Symbol.iterator]() { return this.contents[Symbol.iterator](); } find(f) { return this.contents.find(f); } filter(f) { return this.contents.filter(f); } }

function actorOf(id, { hp = 100, immune = [], type = "character", traits = [], shape = "live", conds = [], statuses = [], weaknesses = [] } = {}) {
  const pool = { value: hp, max: 100, temp: 0 };
  return {
    id: `actor-${id}`, name: id, type, items: new Coll([]), itemTypes: { effect: [] },
    deleteEmbeddedDocuments: vi.fn(async () => []),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d) => ({ ...d, id: "m1", flags: structuredClone(d.flags ?? {}), update: vi.fn(async () => {}) }))),
    system: { attributes: { hp: pool, immunities: immune }, traits: { value: traits } },
    attributes: { hp: pool, immunities: immune },
    ...(shape === "live" ? { traits: new Set(traits) } : {}),
    getCondition: (slug) => (conds.includes(slug) ? { slug } : null),
    conditions: { [Symbol.iterator]: () => conds.map((slug) => ({ slug }))[Symbol.iterator]() },
    statuses: new Set(statuses),
  };
}

/** The swarm (token 2x2 at the origin) with its real Swarming Bites, and creatures `{ id, gx, gy, disposition?, defeated?, hp?, ... }`. */
function world({ swarm = MAND, creatures = [], withItem = true, round = 2 } = {}) {
  const item = { ...structuredClone(swarmItem(swarm, "Swarming Bites")), id: "bites", toMessage: vi.fn(async () => {}) };
  const actor = { ...actorOf("swarm", { type: "npc" }), name: swarm, items: new Coll(withItem ? [item] : []) };
  const swarmC = { id: "swarm", name: swarm, isDefeated: false, actor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1 } };
  const mk = (c) => ({ id: c.id, name: c.id, isDefeated: c.defeated ?? false, actor: c.noActor ? null : actorOf(c.id, c), token: c.noToken ? null : { id: `t-${c.id}`, x: c.gx * GRID, y: c.gy * GRID, width: c.w ?? 1, height: c.h ?? 1, disposition: c.disposition ?? 1 } });
  const combatants = [swarmC, ...creatures.map(mk)];
  const combat = { id: "combat1", round, turn: 0, scene: { grid: { size: GRID, distance: 5 } }, combatants };
  return { combat, swarm: swarmC, item, who: (id) => combatants.find((c) => c.id === id) };
}

const DEGREES = {};
const fortDegrees = {};
const postedHtml = [];
function makeDeps(w, { saveAs = {}, exposures = null, bloodDrain = null } = {}) {
  const calls = { saves: [], applied: [], exposed: [], drains: [] };
  const deps = {
    opponents: (combat, c) => combat.combatants.filter((o) => o.id !== c.id && o.token && o.token.disposition !== c.token.disposition),
    rollSave: vi.fn(async (_c, victim, _item, descriptor) => { calls.saves.push({ id: victim.id, descriptor }); return saveAs[victim.id] ?? "failure"; }),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, victim, _attacker, options = {}) => {
      calls.applied.push({ id: victim.id, outcome });
      if (outcome === "criticalSuccess") return;
      const mult = { success: 0.5, failure: 1, criticalFailure: 2 }[outcome];
      const hp = victim.actor.system.attributes.hp;
      const opts = new Set(options?.rollOptions ?? []);
      const weak = (victim.actor.system.attributes.weaknesses ?? []).filter((w) => opts.has(w.type)).reduce((n, w) => n + w.value, 0);
      hp.value = Math.max(0, hp.value - Math.floor(roll.total * mult) - weak);
      if (hp.value === 0 && victim.actor.type !== "character") victim.isDefeated = true; // as applyDefeatIfReducedToZero: an NPC is defeated, a character goes dying
    }),
    afflictions: async () => ({
      table: AFFLICTIONS, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
      rollSave: async (target) => fortDegrees[target.id] ?? "criticalSuccess",
      applyCondition: async () => true, removeCondition: async () => {}, applyDamage: async () => {},
      post: async (html) => { postedHtml.push(html); }, whisper: async () => {},
    }),
    applyBloodDrain: bloodDrain ?? vi.fn(async (_followUp, victim) => { calls.drains.push(victim.id); return { performed: true, text: `${victim.id} is drained`, tone: "success" }; }),
  };
  return { deps, calls };
}

describe("enemiesInOwnSpace: the squares the swarm's token covers", () => {
  const places = [
    ["inside the swarm's 2x2 footprint", 1, 1, true],
    ["on the swarm's first square", 0, 0, true],
    ["on the far corner square", 1, 0, true],
    ["adjacent, outside the footprint (x)", 2, 0, false],
    ["adjacent, outside the footprint (y)", 0, 2, false],
    ["diagonal outside", 2, 2, false],
    ["far away", 8, 8, false],
  ];
  it.each(places)("an enemy %s: in the space = %s", (_l, gx, gy, inside) => {
    const w = world({ creatures: [{ id: "e", gx, gy }] });
    const { deps } = makeDeps(w);
    expect(enemiesInOwnSpace(w.combat, w.swarm, deps).map((c) => c.id)).toEqual(inside ? ["e"] : []);
  });
  it("a large enemy overlapping only by one corner square is in the space", () => {
    const w = world({ creatures: [{ id: "big", gx: 1, gy: 1, w: 2, h: 2 }] });
    expect(enemiesInOwnSpace(w.combat, w.swarm, makeDeps(w).deps).map((c) => c.id)).toEqual(["big"]);
  });
  it("an ally in the space, a defeated enemy, one with no actor or no token never count", () => {
    const w = world({ creatures: [
      { id: "ally", gx: 0, gy: 0, disposition: -1 }, { id: "dead", gx: 1, gy: 0, defeated: true }, { id: "ghost", gx: 0, gy: 1, noActor: true }, { id: "notoken", gx: 1, gy: 1, noToken: true }, { id: "foe", gx: 1, gy: 1 },
    ] });
    expect(enemiesInOwnSpace(w.combat, w.swarm, makeDeps(w).deps).map((c) => c.id)).toEqual(["foe"]);
  });
  it("a throwing or missing opponents reader is no enemies (fail closed)", () => {
    const w = world({ creatures: [{ id: "e", gx: 0, gy: 0 }] });
    expect(enemiesInOwnSpace(w.combat, w.swarm, { opponents: () => { throw new Error("x"); } })).toEqual([]);
    expect(enemiesInOwnSpace(w.combat, w.swarm, {})).toEqual([]);
    expect(enemiesInOwnSpace(w.combat, { id: "swarm", token: null }, makeDeps(w).deps)).toEqual([]);
  });
});

describe("swarmingBitesEntries: the offer", () => {
  const entriesOf = (w, remaining = 3, deps = makeDeps(w).deps) => swarmingBitesEntries(w.combat, w.swarm, w.item, remaining, deps);
  it("is null for an item that is not a reviewed row (the caller treats it as any other)", async () => {
    const w = world({ creatures: [{ id: "e", gx: 0, gy: 0 }] });
    expect(await swarmingBitesEntries(w.combat, w.swarm, { ...w.item, name: "Other" }, 3, makeDeps(w).deps)).toBeNull();
    setSwarmingBitesTable([]);
    expect(await entriesOf(w)).toBeNull();
  });
  it("offers one 1-action entry naming the creatures in the space and their ids, as the swarmingBites family", async () => {
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 1 }, { id: "c", gx: 5, gy: 5 }, { id: "ally", gx: 1, gy: 0, disposition: -1 }] });
    const out = await entriesOf(w);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ itemId: "bites", name: "Swarming Bites", family: "swarmingBites", cost: 1, affectedIds: ["a", "b"], targetId: null });
    expect(out[0].summary).toMatch(/a, b/);
  });
  it("is reviewed but not offered ([]) with no enemy in the space or no action left", async () => {
    const w = world({ creatures: [{ id: "c", gx: 5, gy: 5 }] });
    expect(await entriesOf(w)).toEqual([]);
    const w2 = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    expect(await entriesOf(w2, 0)).toEqual([]);
    expect(await entriesOf(w2, 1)).toHaveLength(1);
  });
  it("the Flea Swarm's own row is offered for the Flea Swarm", async () => {
    const w = world({ swarm: "Flea Swarm", creatures: [{ id: "a", gx: 0, gy: 0 }] });
    const out = await entriesOf(w);
    expect(out[0].summary).toMatch(/2d4\+7 piercing/);
  });
});

describe("executeSwarmingBites", () => {
  const candidate = (w) => ({ type: "npcSelf", family: "swarmingBites", name: "Swarming Bites", itemId: "bites", affectedIds: [] });
  const run = (w, opts = {}) => {
    const made = makeDeps(w, opts);
    return executeSwarmingBites(w.combat, w.swarm, candidate(w), w.item, made.deps).then((result) => ({ result, ...made }));
  };
  it("rolls the damage ONCE and each enemy in the space rolls its own basic Reflex save at the item's DC; one outside is not rolled", async () => {
    ROLLS.length = 0;
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 1 }, { id: "out", gx: 3, gy: 3 }] });
    const { result, calls } = await run(w, { saveAs: { a: "failure", b: "success" } });
    expect(ROLLS).toEqual(["(7d8)[piercing]"]);
    expect(calls.saves.map((s) => s.id)).toEqual(["a", "b"]);
    expect(calls.saves[0].descriptor).toMatchObject({ save: "reflex", dc: 40, rollOptions: ["area-effect"] });
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
    expect(w.who("out").actor.system.attributes.hp.value).toBe(100);
  });
  it("#3248: the damage call carries the area-damage roll option and the save descriptor keeps area-effect", async () => {
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    const { calls, deps } = await run(w, { saveAs: { a: "failure" } });
    expect(deps.applyBasicSaveDamage).toHaveBeenCalledTimes(1);
    expect(deps.applyBasicSaveDamage.mock.calls[0][4]).toEqual({ rollOptions: ["area-damage"] });
    expect(calls.saves[0].descriptor.rollOptions).toEqual(["area-effect"]);
  });
  it("#3248: a creature with an area-damage weakness (live shape, Mandragora Swarm 15) takes it extra; one without takes the same as before", async () => {
    const w = world({ creatures: [{ id: "plain", gx: 0, gy: 0 }, { id: "swarm2", gx: 1, gy: 0, type: "npc" }, { id: "fire", gx: 0, gy: 1 }] });
    w.who("swarm2").actor.system.attributes.weaknesses = [{ type: "area-damage", value: 15 }];
    w.who("fire").actor.system.attributes.weaknesses = [{ type: "fire", value: 15 }];
    await run(w, { saveAs: { plain: "failure", swarm2: "failure", fire: "failure" } });
    const hp = (id) => w.who(id).actor.system.attributes.hp.value;
    expect([hp("plain"), hp("swarm2"), hp("fire")]).toEqual([60, 45, 60]);
  });
  it("each save degree: critical success none, success half, failure full, critical failure double", async () => {
    const w = world({ creatures: [{ id: "cs", gx: 0, gy: 0 }, { id: "s", gx: 1, gy: 0 }, { id: "f", gx: 0, gy: 1 }, { id: "cf", gx: 1, gy: 1 }] });
    await run(w, { saveAs: { cs: "criticalSuccess", s: "success", f: "failure", cf: "criticalFailure" } });
    const hp = (id) => w.who(id).actor.system.attributes.hp.value;
    expect([hp("cs"), hp("s"), hp("f"), hp("cf")]).toEqual([100, 80, 60, 20]);
  });
  it("returns damagedIds: those that lost HP and did not critically succeed; an ally in the space and a critical success are not in it", async () => {
    const w = world({ creatures: [{ id: "cs", gx: 0, gy: 0 }, { id: "f", gx: 1, gy: 0 }, { id: "ally", gx: 0, gy: 1, disposition: -1 }] });
    const { result } = await run(w, { saveAs: { cs: "criticalSuccess", f: "failure" } });
    expect(result.damagedIds).toEqual(["f"]);
    expect(result.results.map((r) => r.targetId)).toEqual(["cs", "f"]);
  });
  it("a hit fully absorbed (no HP lost) is not damage taken: not in damagedIds", async () => {
    const w = world({ creatures: [{ id: "tough", gx: 0, gy: 0 }, { id: "f", gx: 1, gy: 0 }] });
    const { deps } = makeDeps(w);
    deps.applyBasicSaveDamage = vi.fn(async (_r, _o, victim) => { if (victim.id === "f") victim.actor.system.attributes.hp.value -= 5; });
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate(w), w.item, deps);
    expect(result.damagedIds).toEqual(["f"]);
  });
  it("temporary HP lost counts as damage taken (hp + temp is the measure)", async () => {
    const w = world({ creatures: [{ id: "t", gx: 0, gy: 0 }] });
    const { deps } = makeDeps(w);
    deps.applyBasicSaveDamage = vi.fn(async (_r, _o, victim) => { victim.actor.system.attributes.hp.temp = 0; });
    w.who("t").actor.system.attributes.hp.temp = 12;
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate(w), w.item, deps);
    expect(result.damagedIds).toEqual(["t"]);
  });
  it("Mandragora: a failure or critical failure exposes to Mandragora Swarm Venom; a success or critical success negates the exposure", async () => {
    const w = world({ creatures: [{ id: "cs", gx: 0, gy: 0 }, { id: "s", gx: 1, gy: 0 }, { id: "f", gx: 0, gy: 1 }, { id: "cf", gx: 1, gy: 1 }] });
    postedHtml.length = 0;
    const { result } = await run(w, { saveAs: { cs: "criticalSuccess", s: "success", f: "failure", cf: "criticalFailure" } });
    const exposed = (id) => result.results.find((r) => r.targetId === id).exposure;
    expect(exposed("cs")).toBeUndefined();
    expect(exposed("s")).toBeUndefined();
    expect(exposed("f")).toMatch(/Mandragora Swarm Venom/);
    expect(exposed("cf")).toMatch(/Mandragora Swarm Venom/);
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("Flea: the exposure follows a failed save only, to flea fever", async () => {
    const w = world({ swarm: "Flea Swarm", creatures: [{ id: "s", gx: 0, gy: 0 }, { id: "f", gx: 1, gy: 0 }] });
    const { result, calls } = await run(w, { saveAs: { s: "success", f: "failure" } });
    expect(result.results.find((r) => r.targetId === "s").exposure).toBeUndefined();
    expect(result.results.find((r) => r.targetId === "f").exposure).toMatch(/flea fever/i);
    expect(calls.applied).toEqual([{ id: "s", outcome: "success" }, { id: "f", outcome: "failure" }]);
  });
  it("#2993: a row whose exposure lists every degree exposes at a critical success and a success too (the Flea row's own exposure is unchanged)", async () => {
    const w = world({ swarm: "Flea Swarm", creatures: [{ id: "cs", gx: 0, gy: 0 }, { id: "s", gx: 1, gy: 0 }, { id: "f", gx: 0, gy: 1 }, { id: "cf", gx: 1, gy: 1 }] });
    const row = structuredClone(TABLE.find((e) => e.heldBy.includes("Flea Swarm")));
    row.exposure.on = ["criticalSuccess", "success", "failure", "criticalFailure"];
    setSwarmingBitesTable([row]);
    const { result } = await run(w, { saveAs: { cs: "criticalSuccess", s: "success", f: "failure", cf: "criticalFailure" } });
    for (const id of ["cs", "s", "f", "cf"]) expect(result.results.find((r) => r.targetId === id).exposure, id).toMatch(/flea fever/i);
  });
  it("an immune creature is reported unaffected; an NPC reduced to 0 HP (defeated) is not exposed", async () => {
    const w = world({ creatures: [{ id: "imm", gx: 0, gy: 0, immune: [{ type: "poison" }] }, { id: "weak", gx: 1, gy: 0, hp: 10, type: "npc" }] });
    const { result } = await run(w, { saveAs: { imm: "failure", weak: "failure" } });
    expect(result.results.find((r) => r.targetId === "imm").exposure).toMatch(/unaffected/i);
    expect(result.results.find((r) => r.targetId === "weak").exposure).toBeUndefined();
  });
  describe("#3249: a victim at 0 HP", () => {
    const dyingPc = { id: "pc", gx: 0, gy: 0, hp: 10, conds: ["dying", "unconscious"] };
    it("a dying player character that fails the save is exposed and Blood Drained, with no by-hand note", async () => {
      const w = world({ creatures: [dyingPc] });
      const { result, calls } = await run(w, { saveAs: { pc: "failure" } });
      expect(w.who("pc").isDefeated).toBe(false);
      expect(w.who("pc").actor.system.attributes.hp.value).toBe(0);
      expect(result.results[0].exposure).toMatch(/Mandragora Swarm Venom/);
      expect(calls.drains).toEqual(["pc"]);
      expect(result.gmNote).toBeUndefined();
    });
    it("the same when the PC's combatant is flagged defeated but is only dying (no dead status): still alive", async () => {
      const w = world({ creatures: [dyingPc] });
      const { deps, calls } = makeDeps(w);
      w.who("pc").isDefeated = false;
      const base = deps.applyBasicSaveDamage.getMockImplementation();
      deps.applyBasicSaveDamage = vi.fn(async (...args) => { await base(...args); w.who("pc").isDefeated = true; });
      const result = await executeSwarmingBites(w.combat, w.swarm, candidate(w), w.item, deps);
      expect(result.results[0].exposure).toMatch(/Mandragora Swarm Venom/);
      expect(calls.drains).toEqual(["pc"]);
      expect(result.gmNote).toBeUndefined();
    });
    it("a defeated NPC keeps the GM note and neither the exposure nor Blood Drain runs", async () => {
      const w = world({ creatures: [{ id: "npc", gx: 0, gy: 0, hp: 10, type: "npc" }] });
      const { result, calls } = await run(w, { saveAs: { npc: "failure" } });
      expect(w.who("npc").isDefeated).toBe(true);
      expect(result.results[0].exposure).toBeUndefined();
      expect(calls.drains).toEqual([]);
      expect(result.gmNote).toMatch(/npc was reduced to 0 HP; if it is still alive, expose it to .* by hand/);
      expect(result.gmNote).toMatch(/Blood Drain triggers for it; resolve it by hand/);
    });
    it.each([
      ["statuses Set (live)", { statuses: ["dead"] }],
      ["the dead condition in actor.conditions only", { conds: ["dead"], noGetCondition: true }],
      ["the dead condition via getCondition only", { conds: ["dead"], noIterable: true }],
    ])("a dead player character (%s) is treated like a defeated NPC: noted, neither runs", async (_l, { noGetCondition, noIterable, ...extra }) => {
      const w = world({ creatures: [{ id: "pc", gx: 0, gy: 0, hp: 10, ...extra }] });
      if (noGetCondition) w.who("pc").actor.getCondition = () => null;
      if (noIterable) w.who("pc").actor.conditions = [];
      const { result, calls } = await run(w, { saveAs: { pc: "failure" } });
      expect(result.results[0].exposure).toBeUndefined();
      expect(calls.drains).toEqual([]);
      expect(result.gmNote).toMatch(/pc was reduced to 0 HP/);
    });
    it("living victims are unchanged: a PC with HP left is exposed and drained", async () => {
      const w = world({ creatures: [{ id: "pc", gx: 0, gy: 0 }] });
      const { result, calls } = await run(w, { saveAs: { pc: "failure" } });
      expect(result.results[0].exposure).toMatch(/Mandragora Swarm Venom/);
      expect(calls.drains).toEqual(["pc"]);
      expect(result.gmNote).toBeUndefined();
    });
  });
  it("a failing step for one enemy never stops the others (a throwing save, a null save)", async () => {
    const w = world({ creatures: [{ id: "boom", gx: 0, gy: 0 }, { id: "none", gx: 1, gy: 0 }, { id: "ok", gx: 0, gy: 1 }] });
    const made = makeDeps(w);
    made.deps.rollSave = vi.fn(async (_c, victim) => { if (victim.id === "boom") throw new Error("save blew up"); return victim.id === "none" ? null : "failure"; });
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate(w), w.item, made.deps);
    expect(result.damagedIds).toEqual(["ok"]);
    expect(result.gmNote).toMatch(/boom/);
    expect(result.gmNote).toMatch(/none/);
  });
  it("a damage roll that cannot be made leaves the GM a note and nobody saves", async () => {
    globalThis.CONFIG = { Dice: { rolls: [] } };
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    const { result, calls } = await run(w);
    expect(result).toMatchObject({ performed: true, damagedIds: [] });
    expect(result.gmNote).toMatch(/by hand/);
    expect(calls.saves).toEqual([]);
  });
  it("is not performed (nothing spent) when the row is gone, the item changed or no enemy is in the space", async () => {
    const w = world({ creatures: [{ id: "far", gx: 6, gy: 6 }] });
    expect((await run(w)).result).toEqual({ performed: false });
    const w2 = world({ creatures: [{ id: "a", gx: 0, gy: 0 }] });
    setSwarmingBitesTable([]);
    expect((await run(w2)).result).toEqual({ performed: false });
    expect(w2.item.toMessage).not.toHaveBeenCalled();
  });
  it("Blood Drain (the follow-up) fires once for EACH damaged enemy, never for a critical success or an unharmed one, and after the bites", async () => {
    const w = world({ creatures: [{ id: "cs", gx: 0, gy: 0 }, { id: "s", gx: 1, gy: 0 }, { id: "f", gx: 0, gy: 1 }, { id: "ally", gx: 1, gy: 1, disposition: -1 }] });
    const { result, calls } = await run(w, { saveAs: { cs: "criticalSuccess", s: "success", f: "failure" } });
    expect(calls.drains).toEqual(["s", "f"]);
    expect(result.damagedIds).toEqual(["s", "f"]);
    expect(result.text).toMatch(/s is drained/);
  });
  it("the Flea Swarm has no follow-up: nothing is drained", async () => {
    const w = world({ swarm: "Flea Swarm", creatures: [{ id: "f", gx: 0, gy: 0 }] });
    const { calls } = await run(w, { saveAs: { f: "failure" } });
    expect(calls.drains).toEqual([]);
  });
  it("a Blood Drain that throws or is not performed for one enemy never stops the next", async () => {
    const w = world({ creatures: [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 0 }] });
    const seen = [];
    const bloodDrain = vi.fn(async (_followUp, victim) => { seen.push(victim.id); if (victim.id === "a") throw new Error("drain blew up"); return { performed: true, text: "ok", tone: "success" }; });
    const { result } = await run(w, { bloodDrain });
    expect(seen).toEqual(["a", "b"]);
    expect(result.gmNote).toMatch(/Blood Drain/);
  });
  it("the returned event shape reaches the creature log: damagedIds recorded, targetIds are the creatures in the space", () => {
    const event = buildEvent({ type: "npcSelf", family: "swarmingBites", name: "Swarming Bites", affectedIds: ["a", "b"] }, { performed: true, damagedIds: ["a"] }, { round: 2, index: 0, worldTime: 1000, name: "Swarming Bites" });
    expect(event).toMatchObject({ name: "Swarming Bites", targetIds: ["a", "b"], damagedIds: ["a"] });
  });
});

// #4393: a troop enemy is bitten SEGMENT by segment: each segment token sharing a square with the swarm saves and takes the damage on its own (NPC Core p. 231, Troop Defenses).
describe("Swarming Bites against a troop (#4393)", () => {
  /** `e` turned into a live-shaped troop: its own token (in the swarm's space), a second segment also in the space, a third one square outside; each segment its own actor. */
  function troopify(w, id) {
    const c = w.who(id);
    const own = c.token;
    const seg = (sid, gx, gy, actor) => ({ id: sid, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition: own.disposition, actor, flags: { pf2e: { troop: { id: "tr", linked: false } } } });
    c.actor.type = "npc";
    c.actor.system.traits.value = ["troop"];
    const a2 = { ...actorOf(`${id}-2`, { type: "npc", traits: ["troop"] }) };
    const a3 = { ...actorOf(`${id}-3`, { type: "npc", traits: ["troop"] }) };
    own.flags = { pf2e: { troop: { id: "tr", linked: false } } };
    const s2 = seg(`${id}-s2`, 1, 1, a2);
    const s3 = seg(`${id}-s3`, 4, 4, a3);
    c.flags = { pf2e: { troop: "tr" } };
    Object.defineProperty(c, "tokens", { get: () => [own, own, s2, s3] });
    c.actor.otherSegments = [a2, a3];
    return { own, s2, s3 };
  }
  it("the offer and the saves: the two segments in the swarm's space each save, the segment outside does not", async () => {
    const w = world({ creatures: [{ id: "e", gx: 0, gy: 0 }] });
    const t = troopify(w, "e");
    const { deps, calls } = makeDeps(w);
    const offer = (await swarmingBitesEntries(w.combat, w.swarm, w.item, 3, deps))[0];
    expect(offer.affectedIds).toEqual(["e", "e"]); // one entry per segment in the space
    await executeSwarmingBites(w.combat, w.swarm, { itemId: "bites" }, w.item, deps);
    expect(deps.rollSave.mock.calls.map((c) => c[1].segmentTokenId)).toEqual([t.own.id, t.s2.id]);
    expect(calls.applied).toHaveLength(2);
    expect(offer.summary).toMatch(/segment 1 of 3: .*segment 2 of 3: /);
  });
  it("the follow-up (Blood Drain) runs once per DAMAGED segment, each on its own segment", async () => {
    const w = world({ creatures: [{ id: "e", gx: 0, gy: 0 }] });
    const t = troopify(w, "e");
    const drained = [];
    const { deps } = makeDeps(w, { bloodDrain: vi.fn(async (_f, victim) => { drained.push(victim.segmentTokenId); return { performed: true, text: "d", tone: "success" }; }) });
    const r = await executeSwarmingBites(w.combat, w.swarm, { itemId: "bites" }, w.item, deps);
    expect(r.performed).toBe(true);
    expect(drained).toEqual([t.own.id, t.s2.id]); // the Mandragora row has the Blood Drain follow-up
  });
});
