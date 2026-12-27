import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Ajv from "ajv";
import { validateSwarmingBitesTable, setSwarmingBitesTable, enemiesInOwnSpace, swarmingBitesEntries, swarmingBitesEntryFor, executeSwarmingBites, describeSwarmingBitesOffer } from "../scripts/swarming-bites.mjs";
import { handleHpRise, untilHealedOn } from "../scripts/until-healed.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { swarmItem } from "./helpers/swarm-pack.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #2993 Task 2: the optional Swarming Bites row fields (damage list, audience, per-degree results, tempHpFromDamage, untilHealed, gmNote).
// Rows here are synthetic (their item text carries the enrichers the matcher reads, the hash is computed, never typed); Mandragora and Flea are the REAL pack items.
// DEPS STUBS (disclosed, as tests/swarming-bites.test.mjs): opponents is a disposition filter, rollSave answers a scripted degree, applyBasicSaveDamage scales a
// fake HP pool, applyDegree records the conditions it was handed, addPersistentDamage records the persistent writes. The live shape of the world: the swarm is an
// NPC on an UNLINKED token and so are the enemy and the ally (actor.isToken, token.actorLink false, hp { value, max, temp }, immunities as { type } objects).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const GRID = 100;
const ROLLS = [];
const GM = { isActiveGm: () => true };

beforeEach(() => {
  ROLLS.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.CONFIG = { Dice: { rolls: [class DamageRoll {
    constructor(formula) { this.formula = formula; ROLLS.push(formula); }
    async evaluate() { this.total = 20; return this; }
    async toMessage() {}
  }] } };
});
afterEach(() => { setSwarmingBitesTable(null); vi.restoreAllMocks(); });

const itemHtml = (who, damage) => `<p>Each ${who} in the swarm's space takes @Damage[${damage}|options:area-damage] damage (@Check[reflex|dc:18|basic|options:area-effect] save).</p>`;
const DEFAULT_ITEM_DAMAGE = "(1d8)[piercing]";
/** A reviewed row over a synthetic item: `item` overrides the damage enrichers' text, `row` the row's fields. */
function rowAndItem({ who = "enemy", itemDamage = DEFAULT_ITEM_DAMAGE, extraHtml = "", row = {} } = {}) {
  const html = itemHtml(who, itemDamage) + extraHtml;
  const hash = descriptionHash(html);
  const entry = {
    key: "swarming-bites|test-swarm", name: "Swarming Bites", descriptionHash: hash, cost: 1, heldBy: ["Test Swarm"],
    damage: { formula: "1d8", type: "piercing" }, save: { type: "reflex", dc: 18 }, reviewer: "test row", fixture: { name: "Swarming Bites", descriptionHash: hash }, ...row,
  };
  return { entry, html };
}

class Coll { constructor(l) { this.contents = l; } [Symbol.iterator]() { return this.contents[Symbol.iterator](); } find(f) { return this.contents.find(f); } filter(f) { return this.contents.filter(f); } }
function actorOf(id, { hp = 100, temp = 0, type = "character", immune = [] } = {}) {
  const pool = { value: hp, max: 100, temp };
  const actor = {
    id: `actor-${id}`, name: id, type, isToken: true, items: new Coll([]), itemTypes: { effect: [], condition: [] },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id)); }),
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map((d, i) => ({ ...d, id: `eff-${id}-${actor.itemTypes.effect.length + i}`, type: d.type })); actor.itemTypes.effect.push(...made); return made; }),
    system: { attributes: { hp: pool, immunities: immune }, traits: { value: [] } },
    update: vi.fn(async (changes) => { if ("system.attributes.hp.temp" in changes) pool.temp = changes["system.attributes.hp.temp"]; }),
    statuses: new Set(), getCondition: () => null, conditions: [],
  };
  return actor;
}

function world({ html, entry, creatures = [] }) {
  const item = { id: "bites", name: "Swarming Bites", type: "action", img: "x.png", system: { description: { value: html }, traits: { value: [] } }, toMessage: vi.fn(async () => {}) };
  const actor = { ...actorOf("swarm", { type: "npc" }), name: "Test Swarm", items: new Coll([item]) };
  const swarm = { id: "swarm", name: "Test Swarm", isDefeated: false, actor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1, actorLink: false } };
  const mk = (c) => ({ id: c.id, name: c.id, isDefeated: false, actor: actorOf(c.id, c), token: { id: `t-${c.id}`, x: c.gx * GRID, y: c.gy * GRID, width: 1, height: 1, disposition: c.disposition ?? 1, actorLink: false } });
  const combatants = [swarm, ...creatures.map(mk)];
  setSwarmingBitesTable([entry]);
  return { combat: { id: "c1", round: 2, turn: 0, scene: { grid: { size: GRID, distance: 5 } }, combatants }, swarm, item, who: (id) => combatants.find((c) => c.id === id) };
}

function makeDeps(w, saveAs = {}) {
  const calls = { degree: [], persistent: [], applied: [], tempHp: [] };
  const deps = {
    opponents: (combat, c) => combat.combatants.filter((o) => o.id !== c.id && o.token && o.token.disposition !== c.token.disposition),
    rollSave: vi.fn(async (_c, victim) => saveAs[victim.id] ?? "failure"),
    applyBasicSaveDamage: vi.fn(async (roll, outcome, victim) => {
      calls.applied.push({ id: victim.id, outcome, formula: roll.formula });
      if (outcome === "criticalSuccess") return;
      const mult = { success: 0.5, failure: 1, criticalFailure: 2 }[outcome];
      victim.actor.system.attributes.hp.value -= Math.floor(roll.total * mult);
    }),
    afflictions: async () => ({ table: [], hashOf: descriptionHash, worldTime: () => 1000, round: () => 2, rollSave: async () => "criticalSuccess", applyCondition: async () => true, removeCondition: async () => {}, applyDamage: async () => {}, post: async () => {}, whisper: async () => {} }),
    applyDegree: vi.fn(async (_combat, _c, _item, victim, degree) => { calls.degree.push({ id: victim.id, conditions: structuredClone(degree.conditions) }); return degree.conditions.map((c) => (c.value != null ? `${c.slug} ${c.value}` : c.slug)).join(", "); }),
    addPersistentDamage: vi.fn(async (actor, p) => { calls.persistent.push({ id: actor.name, ...p }); }),
    writeTempHp: vi.fn(async (actor, amount) => { calls.tempHp.push({ id: actor.name, amount }); actor.system.attributes.hp.temp = amount; }),
  };
  return { deps, calls };
}
const candidate = { type: "npcSelf", family: "swarmingBites", name: "Swarming Bites", itemId: "bites", affectedIds: [] };
async function run(setup, saveAs = {}, creatures = [{ id: "foe", gx: 0, gy: 0 }]) {
  const w = world({ ...setup, creatures });
  const made = makeDeps(w, saveAs);
  const result = await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, made.deps);
  return { w, result, ...made };
}

describe("damage as a list", () => {
  const list = [{ formula: "1d8", type: "piercing" }, { formula: "1d4", type: "bleed" }];
  const setup = () => rowAndItem({ itemDamage: "(1d8)[piercing],(1d4)[bleed]", row: { damage: list } });
  it("is rolled ONCE (every entry a term of the one roll) and applied once per victim", async () => {
    const { calls, result } = await run(setup(), { a: "failure", b: "success" }, [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 1 }]);
    expect(ROLLS).toEqual(["(1d8)[piercing],(1d4)[bleed]"]);
    expect(calls.applied.map((c) => c.id)).toEqual(["a", "b"]);
    expect(result.damagedIds).toEqual(["a", "b"]);
  });
  it("a persistent entry is not part of the immediate roll: it becomes persistent damage scaled by the save (crit fail x2, failure x1, success half, crit success none)", async () => {
    const s = rowAndItem({ itemDamage: "(1d8)[piercing],(2d4)[persistent,bleed]", row: { damage: [{ formula: "1d8", type: "piercing" }, { formula: "2d4", type: "bleed", persistent: true }] } });
    const { calls } = await run(s, { cf: "criticalFailure", f: "failure", s: "success", cs: "criticalSuccess" }, [{ id: "cf", gx: 0, gy: 0 }, { id: "f", gx: 1, gy: 0 }, { id: "s", gx: 0, gy: 1 }, { id: "cs", gx: 1, gy: 1 }]);
    expect(ROLLS).toEqual(["(1d8)[piercing]"]);
    expect(calls.persistent).toEqual([
      { id: "cf", formula: "2 * 2d4", type: "bleed" }, { id: "f", formula: "2d4", type: "bleed" }, { id: "s", formula: "0.5 * 2d4", type: "bleed" },
    ]);
  });
  it("a creature immune to the persistent type takes none of it", async () => {
    const s = rowAndItem({ itemDamage: "(1d8)[piercing],(2d4)[persistent,bleed]", row: { damage: [{ formula: "1d8", type: "piercing" }, { formula: "2d4", type: "bleed", persistent: true }] } });
    const { calls } = await run(s, {}, [{ id: "ghost", gx: 0, gy: 0, immune: [{ type: "bleed" }] }]);
    expect(calls.persistent).toEqual([]);
  });
  it("the matcher checks every extra entry against the item's own enrichers: a changed second term drops the row", () => {
    const s = setup();
    const changed = { ...s.html.replace("(1d4)[bleed]", "(1d6)[bleed]") };
    const item = (html) => ({ name: "Swarming Bites", system: { description: { value: html } } });
    expect(swarmingBitesEntryFor({ name: "Test Swarm" }, item(s.html), [s.entry])).not.toBeNull();
    const row = { ...s.entry, descriptionHash: descriptionHash(changed) };
    expect(swarmingBitesEntryFor({ name: "Test Swarm" }, item(changed), [row])).toBeNull();
  });
  it("a flat bleed and a minus modifier are formulas (Young Bloodseeker `1[bleed]`, Weak Spider `(1d4-1)`)", () => {
    const flat = rowAndItem({ itemDamage: "(1d8)[piercing],1[bleed]", row: { damage: [{ formula: "1d8", type: "piercing" }, { formula: "1", type: "bleed" }] } });
    const minus = rowAndItem({ itemDamage: "(1d4-1)[piercing]", row: { damage: { formula: "1d4-1", type: "piercing" } } });
    for (const s of [flat, minus]) {
      expect(validateSwarmingBitesTable({ entries: [s.entry] }).problems).toEqual([]);
      expect(swarmingBitesEntryFor({ name: "Test Swarm" }, { name: "Swarming Bites", system: { description: { value: s.html } } }, [s.entry])).not.toBeNull();
    }
  });
});

describe("the offer line", () => {
  it("names the whole damage list (persistent entries marked) and, for an 'all' row, the creatures rather than the enemies", async () => {
    const s = rowAndItem({ who: "creature", itemDamage: "(1d8)[piercing],(2d4)[persistent,bleed]", row: { audience: "all", damage: [{ formula: "1d8", type: "piercing" }, { formula: "2d4", type: "bleed", persistent: true }] } });
    const w = world({ ...s, creatures: [{ id: "foe", gx: 0, gy: 0 }, { id: "ally", gx: 1, gy: 0, disposition: -1 }] });
    const [offer] = await swarmingBitesEntries(w.combat, w.swarm, w.item, 3, makeDeps(w).deps);
    expect(offer.summary).toBe("Swarming Bites: each of 2 creatures in its space (foe, ally) makes a basic Reflex save (DC 18) against 1d8 piercing + 2d4 persistent bleed damage");
  });
});

describe("the offer line, one creature or none named", () => {
  it("says creature for an 'all' row and enemy for the default", () => {
    const all = rowAndItem({ row: { audience: "all" } }).entry;
    const foes = rowAndItem().entry;
    expect(describeSwarmingBitesOffer(all, ["a"])).toMatch(/each of 1 creature in its space/);
    expect(describeSwarmingBitesOffer(all, [])).toMatch(/each of each creature in its space/);
    expect(describeSwarmingBitesOffer(foes, ["a"])).toMatch(/each of 1 enemy in its space/);
  });
});

describe("audience", () => {
  const creatures = [{ id: "foe", gx: 0, gy: 0 }, { id: "ally", gx: 1, gy: 0, disposition: -1 }, { id: "far", gx: 6, gy: 6, disposition: -1 }];
  it("'all' (each creature) hits an ally in the space as well as the enemy; the swarm never bites itself, and an ally outside is not hit", async () => {
    const { calls, w } = await run(rowAndItem({ who: "creature", row: { audience: "all" } }), {}, creatures);
    expect(calls.applied.map((c) => c.id)).toEqual(["foe", "ally"]);
    expect(w.swarm.actor.system.attributes.hp.value).toBe(100);
    expect(w.who("far").actor.system.attributes.hp.value).toBe(100);
  });
  it("'enemies' (and the default) never hits an ally", async () => {
    for (const row of [{ audience: "enemies" }, {}]) {
      const { calls } = await run(rowAndItem({ row }), {}, creatures);
      expect(calls.applied.map((c) => c.id)).toEqual(["foe"]);
    }
  });
  it("an 'all' row is still offered only with an enemy in the space, and names the allies it also hits", async () => {
    const s = rowAndItem({ who: "creature", row: { audience: "all" } });
    const w = world({ ...s, creatures: [{ id: "ally", gx: 0, gy: 0, disposition: -1 }] });
    const { deps } = makeDeps(w);
    expect(await swarmingBitesEntries(w.combat, w.swarm, w.item, 3, deps)).toEqual([]);
    const w2 = world({ ...s, creatures });
    const offer = await swarmingBitesEntries(w2.combat, w2.swarm, w2.item, 3, makeDeps(w2).deps);
    expect(offer[0].affectedIds).toEqual(["foe", "ally"]);
  });
});

describe("per-degree results", () => {
  const degrees = { failure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: 6 }], persistent: { formula: "1d4", type: "acid" } }, criticalFailure: { conditions: [{ slug: "clumsy", value: 2, durationSeconds: 60 }], persistent: { formula: "1d6", type: "bleed" } } };
  const setup = () => rowAndItem({ extraHtml: "<p>@Damage[1d4[persistent,acid]] @Damage[1d6[persistent,bleed]]</p>", row: { degrees } });
  it("a failure and a critical failure each apply their own conditions and persistent damage (as written); success and critical success apply none", async () => {
    const { calls, result } = await run(setup(), { f: "failure", cf: "criticalFailure", s: "success", cs: "criticalSuccess" }, [{ id: "f", gx: 0, gy: 0 }, { id: "cf", gx: 1, gy: 0 }, { id: "s", gx: 0, gy: 1 }, { id: "cs", gx: 1, gy: 1 }]);
    expect(calls.degree).toEqual([{ id: "f", conditions: [{ slug: "clumsy", value: 1, durationSeconds: 6 }] }, { id: "cf", conditions: [{ slug: "clumsy", value: 2, durationSeconds: 60 }] }]);
    expect(calls.persistent).toEqual([{ id: "f", formula: "1d4", type: "acid" }, { id: "cf", formula: "1d6", type: "bleed" }]);
    expect(result.results.find((r) => r.targetId === "s").text).not.toMatch(/clumsy|persistent/i);
    expect(result.results.find((r) => r.targetId === "f").text).toMatch(/clumsy 1/);
  });
  it("a degree the row does not list applies nothing (only a critical failure carries a result)", async () => {
    const s = rowAndItem({ extraHtml: "<p>@Damage[1d6[persistent,bleed]]</p>", row: { degrees: { criticalFailure: degrees.criticalFailure } } });
    const { calls } = await run(s, { f: "failure" });
    expect(calls.degree).toEqual([]);
    expect(calls.persistent).toEqual([]);
  });
  it("the matcher drops a row whose degree persistent damage is not in the item's text", async () => {
    const s = rowAndItem({ row: { degrees } });
    expect(swarmingBitesEntryFor({ name: "Test Swarm" }, { name: "Swarming Bites", system: { description: { value: s.html } } }, [s.entry])).toBeNull();
  });
  it("an NPC the damage defeated gets no conditions or persistent damage: a note for the GM instead", async () => {
    const s = setup();
    const w = world({ ...s, creatures: [{ id: "npc", gx: 0, gy: 0, hp: 20, type: "npc" }] });
    const { deps, calls } = makeDeps(w);
    const base = deps.applyBasicSaveDamage.getMockImplementation();
    deps.applyBasicSaveDamage = vi.fn(async (roll, outcome, victim, ...rest) => { await base(roll, outcome, victim, ...rest); if (victim.actor.system.attributes.hp.value <= 0) victim.isDefeated = true; });
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, deps);
    expect(calls.degree).toEqual([]);
    expect(calls.persistent).toEqual([]);
    expect(result.gmNote).toMatch(/npc was reduced to 0 HP by Swarming Bites; if it is still alive, apply 1d4 persistent acid, clumsy 1 by hand/);
  });
  it("a missing applyDegree dep is a note for the GM, never a throw", async () => {
    const s = setup();
    const w = world({ ...s, creatures: [{ id: "f", gx: 0, gy: 0 }] });
    const { deps } = makeDeps(w);
    delete deps.applyDegree;
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, deps);
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/clumsy/i);
  });
});

describe("tempHpFromDamage", () => {
  const s = () => rowAndItem({ row: { tempHpFromDamage: true } });
  it("the swarm gains temporary HP equal to the damage actually dealt (summed over the creatures that lost HP)", async () => {
    const { calls, w, result } = await run(s(), { a: "failure", b: "success", c: "criticalSuccess" }, [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 0 }, { id: "c", gx: 0, gy: 1 }]);
    expect(calls.tempHp).toEqual([{ id: "Test Swarm", amount: 30 }]); // 20 + 10 + 0
    expect(w.swarm.actor.system.attributes.hp.temp).toBe(30);
    expect(result.text).toMatch(/30 temporary/);
  });
  it("no damage dealt, no temporary HP", async () => {
    const { calls } = await run(s(), { a: "criticalSuccess" }, [{ id: "a", gx: 0, gy: 0 }]);
    expect(calls.tempHp).toEqual([]);
  });
  it("the default writer never lowers a larger pool (writeLargerTempHp)", async () => {
    const w = world({ ...s(), creatures: [{ id: "a", gx: 0, gy: 0 }] });
    w.swarm.actor.system.attributes.hp.temp = 50;
    const { deps } = makeDeps(w);
    delete deps.writeTempHp;
    await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, deps);
    expect(w.swarm.actor.update).not.toHaveBeenCalled();
    expect(w.swarm.actor.system.attributes.hp.temp).toBe(50);
  });
});

describe("untilHealed", () => {
  const drained = { conditions: [{ slug: "drained", value: 1, untilHealed: true }] };
  const s = () => rowAndItem({ row: { degrees: { success: drained, failure: drained, criticalFailure: drained } } });
  it("a creature that takes damage is Drained 1 until healed (the module's effect), and healing it removes the effect", async () => {
    const { w, calls } = await run(s(), { a: "failure", b: "criticalSuccess" }, [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 0 }]);
    const a = w.who("a").actor;
    expect(untilHealedOn(a).map((e) => e.flags["pf2e-dungeon-crawl"].untilHealed)).toEqual([{ sourceActorId: "actor-swarm", sourceTokenId: "t-swarm", conditionSlug: "drained", value: 1 }]);
    expect(untilHealedOn(w.who("b").actor)).toEqual([]);
    expect(calls.degree).toEqual([]); // not through the timed-condition applier
    a.system.attributes.hp.value += 5;
    const out = await handleHpRise({ actor: a, changes: { system: { attributes: { hp: { value: a.system.attributes.hp.value } } } }, options: { damageTaken: -5 }, deps: GM });
    expect(out).toEqual({ removed: 1 });
    expect(untilHealedOn(a)).toEqual([]);
  });
  it("a hit that dealt no damage (fully resisted) leaves no Drained", async () => {
    const w = world({ ...s(), creatures: [{ id: "a", gx: 0, gy: 0 }] });
    const { deps } = makeDeps(w);
    deps.applyBasicSaveDamage = vi.fn(async () => {});
    await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, deps);
    expect(untilHealedOn(w.who("a").actor)).toEqual([]);
  });
});

describe("gmNote", () => {
  const s = () => rowAndItem({ row: { gmNote: "Flat DC 5 on concentrate or manipulate or the action is lost." } });
  it("is in the cast's gmNote ONCE however many creatures are bitten", async () => {
    const { result } = await run(s(), {}, [{ id: "a", gx: 0, gy: 0 }, { id: "b", gx: 1, gy: 0 }, { id: "c", gx: 0, gy: 1 }]);
    expect(result.gmNote.split("Flat DC 5").length - 1).toBe(1);
  });
  it("is kept when the damage roll fails", async () => {
    globalThis.CONFIG = { Dice: { rolls: [] } };
    const { result } = await run(s());
    expect(result.gmNote).toMatch(/Flat DC 5/);
  });
  it("a row without one adds no gmNote", async () => {
    const { result } = await run(rowAndItem());
    expect(result.gmNote).toBeUndefined();
  });
});

describe("the Mandragora Swarm and Flea Swarm rows are byte-identical", () => {
  const TABLE = validateSwarmingBitesTable(load("data/npc-swarming-bites.json")).entries.filter((e) => ["160ab60252af83", "131c347161efa6"].includes(e.descriptionHash)); // #2993: the other swarms' rows sit beside them
  it("neither real row carries any new field", () => {
    for (const e of TABLE) for (const k of ["audience", "degrees", "tempHpFromDamage", "gmNote"]) expect(e[k]).toBeUndefined();
    expect(Array.isArray(TABLE[0].damage)).toBe(false);
    expect(TABLE.map((e) => e.descriptionHash)).toEqual(["160ab60252af83", "131c347161efa6"]);
  });
  it.each([["Mandragora Swarm", "(7d8)[piercing]", 40], ["Flea Swarm", "(2d4+7)[piercing]", 22]])("%s: the same roll, saves, damage calls and results as the old shape", async (name, formula, dc) => {
    setSwarmingBitesTable(TABLE);
    const item = { ...structuredClone(swarmItem(name, "Swarming Bites")), id: "bites", toMessage: vi.fn(async () => {}) };
    const actor = { ...actorOf("swarm", { type: "npc" }), name, items: new Coll([item]) };
    const swarm = { id: "swarm", name, isDefeated: false, actor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1 } };
    const foe = { id: "foe", name: "foe", isDefeated: false, actor: actorOf("foe"), token: { id: "t-foe", x: 0, y: 0, width: 1, height: 1, disposition: 1 } };
    const ally = { id: "ally", name: "ally", isDefeated: false, actor: actorOf("ally"), token: { id: "t-ally", x: 100, y: 0, width: 1, height: 1, disposition: -1 } };
    const combat = { id: "c", round: 2, turn: 0, scene: { grid: { size: GRID, distance: 5 } }, combatants: [swarm, foe, ally] };
    const saves = [];
    const damage = [];
    const deps = {
      opponents: (c, me) => c.combatants.filter((o) => o.id !== me.id && o.token.disposition !== me.token.disposition),
      rollSave: vi.fn(async (_c, v, _i, d) => { saves.push([v.id, d]); return "success"; }),
      applyBasicSaveDamage: vi.fn(async (r, o, v, _a, opts) => { damage.push([v.id, r.formula, o, opts]); v.actor.system.attributes.hp.value -= 10; }),
      afflictions: async () => ({ table: [], hashOf: descriptionHash, worldTime: () => 1, round: () => 1, rollSave: async () => "criticalSuccess", applyCondition: async () => true, removeCondition: async () => {}, applyDamage: async () => {}, post: async () => {}, whisper: async () => {} }),
    };
    const result = await executeSwarmingBites(combat, swarm, candidate, item, deps);
    expect(ROLLS).toEqual([formula]);
    expect(saves).toEqual([["foe", { save: "reflex", dc, traits: [], rollOptions: ["area-effect"] }]]);
    expect(damage).toEqual([["foe", formula, "success", { rollOptions: ["area-damage"] }]]);
    expect(result).toEqual({ performed: true, attacks: 0, text: `Swarming Bites (1 action): foe successs the save, takes 10 damage`, tone: "success", results: [{ targetId: "foe", outcome: "success", text: "foe successs the save, takes 10 damage", tone: "success" }], damagedIds: ["foe"] });
  });
});

describe("the validator and the JSON schema agree on the new fields", () => {
  const schema = load("data/schema/npc-swarming-bites.schema.json");
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const base = () => rowAndItem().entry;
  const cases = [
    ["a damage list", (e) => { e.damage = [{ formula: "1d8", type: "piercing" }, { formula: "1d4", type: "bleed", persistent: true }]; }, true],
    ["a flat and a minus formula", (e) => { e.damage = [{ formula: "1d4-1", type: "piercing" }, { formula: "1", type: "bleed" }]; }, true],
    ["audience all", (e) => { e.audience = "all"; }, true],
    ["audience enemies", (e) => { e.audience = "enemies"; }, true],
    ["degrees with conditions, persistent and untilHealed", (e) => { e.degrees = { success: { conditions: [{ slug: "drained", value: 1, untilHealed: true }] }, criticalFailure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: 60 }], persistent: { formula: "1d6", type: "bleed" } } }; }, true],
    ["tempHpFromDamage and gmNote", (e) => { e.tempHpFromDamage = true; e.gmNote = "note"; }, true],
    ["no exposure at all", (e) => { delete e.exposure; }, true],
    ["an empty damage list", (e) => { e.damage = []; }, false],
    ["a persistent first entry", (e) => { e.damage = [{ formula: "1d4", type: "bleed", persistent: true }]; }, false],
    ["a list entry with an extra key", (e) => { e.damage = [{ formula: "1d8", type: "piercing", x: 1 }]; }, false],
    ["a non-boolean persistent flag", (e) => { e.damage = [{ formula: "1d8", type: "piercing" }, { formula: "1d4", type: "bleed", persistent: "yes" }]; }, false],
    ["an unknown audience", (e) => { e.audience = "allies"; }, false],
    ["a degree key that is not a degree", (e) => { e.degrees = { criticalSuccess: { conditions: [{ slug: "clumsy", value: 1 }] } }; }, false],
    ["an empty degree", (e) => { e.degrees = { failure: {} }; }, false],
    ["a condition without a slug", (e) => { e.degrees = { failure: { conditions: [{ value: 1 }] } }; }, false],
    ["a condition with a zero value", (e) => { e.degrees = { failure: { conditions: [{ slug: "clumsy", value: 0 }] } }; }, false],
    ["an untilHealed condition without a value", (e) => { e.degrees = { failure: { conditions: [{ slug: "drained", untilHealed: true }] } }; }, false],
    ["a persistent result with a bad formula", (e) => { e.degrees = { failure: { persistent: { formula: "lots", type: "bleed" } } }; }, false],
    ["a persistent result with an extra key", (e) => { e.degrees = { failure: { persistent: { formula: "1d4", type: "bleed", dc: 15 } } }; }, false],
    ["a non-boolean tempHpFromDamage", (e) => { e.tempHpFromDamage = "yes"; }, false],
    ["an empty gmNote", (e) => { e.gmNote = ""; }, false],
    ["an exposure that is present but malformed", (e) => { e.exposure = { affliction: "flea-fever", on: ["banana"] }; }, false],
    ["an exposure at every degree (the text attaches it to the bite, not to the save)", (e) => { e.exposure = { affliction: "flea-fever", on: ["criticalSuccess", "success", "failure", "criticalFailure"] }; }, true],
    ["an exposure at a critical success alone", (e) => { e.exposure = { affliction: "flea-fever", on: ["criticalSuccess"] }; }, true],
    ["a degree with immediate damage only", (e) => { e.degrees = { failure: { damage: { formula: "1d4", type: "bleed" } }, criticalFailure: { damage: { formula: "1d4", type: "bleed" } } }; }, true],
    ["a degree damage that is persistent (that is the persistent field)", (e) => { e.degrees = { failure: { damage: { formula: "1d4", type: "bleed", persistent: true } } }; }, false],
    ["a degree damage with a bad formula", (e) => { e.degrees = { failure: { damage: { formula: "lots", type: "bleed" } } }; }, false],
    ["an exposure with a duplicate degree", (e) => { e.exposure = { affliction: "flea-fever", on: ["success", "success"] }; }, false],
  ];
  it.each(cases)("%s", (_l, mutate, ok) => {
    const e = { ...base(), exposure: { affliction: "flea-fever", on: ["failure"] } };
    mutate(e);
    const runtime = validateSwarmingBitesTable({ entries: [e] }).problems.length === 0;
    const schematic = validate({ version: 1, entries: [e] });
    expect(runtime, `validator: ${JSON.stringify(validateSwarmingBitesTable({ entries: [e] }).problems)}`).toBe(ok);
    expect(schematic, `schema: ${JSON.stringify(validate.errors)}`).toBe(ok);
  });
});

describe("a degree's immediate damage (Fen Mosquito's 1d4 bleed on a failed save, Skin Beetle's)", () => {
  const degrees = { failure: { damage: { formula: "1d4", type: "bleed" } }, criticalFailure: { damage: { formula: "1d4", type: "bleed" } } };
  const setup = () => rowAndItem({ extraHtml: "<p>Creatures that fail also take @Damage[1d4[bleed]].</p>", row: { degrees } });
  it("is rolled and applied AS WRITTEN (no basic-save scaling: a critical failure takes it once) only on the listed degrees", async () => {
    const { calls } = await run(setup(), { f: "failure", cf: "criticalFailure", s: "success", cs: "criticalSuccess" }, [{ id: "f", gx: 0, gy: 0 }, { id: "cf", gx: 1, gy: 0 }, { id: "s", gx: 0, gy: 1 }, { id: "cs", gx: 1, gy: 1 }]);
    expect(ROLLS).toEqual(["(1d8)[piercing]", "(1d4)[bleed]", "(1d4)[bleed]"]);
    const extra = calls.applied.filter((c) => c.formula === "(1d4)[bleed]");
    expect(extra).toEqual([{ id: "f", outcome: "failure", formula: "(1d4)[bleed]" }, { id: "cf", outcome: "failure", formula: "(1d4)[bleed]" }]);
  });
  it("the matcher drops a row whose degree damage is not a non-persistent term of the item's text", () => {
    const s = rowAndItem({ extraHtml: "<p>@Damage[1d4[persistent,bleed]]</p>", row: { degrees } });
    expect(swarmingBitesEntryFor({ name: "Test Swarm" }, { name: "Swarming Bites", system: { description: { value: s.html } } }, [s.entry])).toBeNull();
    const ok = setup();
    expect(swarmingBitesEntryFor({ name: "Test Swarm" }, { name: "Swarming Bites", system: { description: { value: ok.html } } }, [ok.entry])).not.toBeNull();
  });
  it("an NPC the bite defeated gets a note instead of the extra damage", async () => {
    const s = setup();
    const w = world({ ...s, creatures: [{ id: "npc", gx: 0, gy: 0, hp: 20, type: "npc" }] });
    const { deps, calls } = makeDeps(w);
    const base = deps.applyBasicSaveDamage.getMockImplementation();
    deps.applyBasicSaveDamage = vi.fn(async (roll, outcome, victim, ...rest) => { await base(roll, outcome, victim, ...rest); if (victim.actor.system.attributes.hp.value <= 0) victim.isDefeated = true; });
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, deps);
    expect(calls.applied.filter((c) => c.formula === "(1d4)[bleed]")).toEqual([]);
    expect(result.gmNote).toMatch(/npc was reduced to 0 HP by Swarming Bites; if it is still alive, apply 1d4 bleed by hand/);
  });
});

describe("the offer line names when the exposure applies", () => {
  it("a failure-only row says a failure, a failure/critical failure row says so, an every-degree row says any save result", () => {
    const row = (on) => ({ ...rowAndItem().entry, exposure: { affliction: "flea-fever", on } });
    expect(describeSwarmingBitesOffer(row(["failure"]), [])).toMatch(/; a failure also exposes it to Flea Fever/);
    expect(describeSwarmingBitesOffer(row(["failure", "criticalFailure"]), [])).toMatch(/; a failure or critical failure also exposes/);
    expect(describeSwarmingBitesOffer(row(["criticalSuccess", "success", "failure", "criticalFailure"]), [])).toMatch(/; any save result also exposes/);
  });
});

describe("dungeon-combat.mjs wires the one new dep (source pin)", () => {
  it("swarmingBitesDeps hands the executor the NPC-ability degree applier", () => {
    const src = readCombatSource();
    const body = src.slice(src.indexOf("function swarmingBitesDeps("), src.indexOf("\n}\n", src.indexOf("function swarmingBitesDeps(")));
    // #2728 PR 10: swarmingBitesDeps moved to combat-self-and-casts.mjs, which follows fatedDuelDeps in the combined source; the body now ends at its own closing brace
    expect(body.length).toBeGreaterThan(20);
    expect(body).toMatch(/applyDegree: applyNpcAbilityDegree/);
  });
});
