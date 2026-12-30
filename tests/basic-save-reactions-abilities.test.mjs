// #4328 group C: the creature-ability callers of applyBasicSaveDamage, driven through their REAL executors with the shared harness.
// Each entry asserts the damaged creature's damage reaction is asked ONCE with the enemy attacker and that target, and its applyDamage ran once (never vacuous);
// an area-ish entry also shows a same-side target staying plain. Rows are the nth caller in docs/basic-save-damage-reaction-inventory.md.
// Test-side seams only: a deps wrapper forces `reactions: false` for the mutation check; nothing under scripts/ is edited.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs"; // also registers the combat seams applyBasicSaveDamage reaches
import { applyBasicSaveDamage, applyAuraBasicDamage, detonateBlast } from "../scripts/combat-spell-executors.mjs";
import { setCarryTable } from "../scripts/npc-carry.mjs";
import { executeSwarmingBites, setSwarmingBitesTable } from "../scripts/swarming-bites.mjs";
import { basicBurstEntryFor, setBasicBurstTable, validateBasicBurstTable } from "../scripts/npc-basic-burst.mjs";
import { basicBurstEntries, executeBasicBurst } from "../scripts/npc-basic-burst-execute.mjs";
import { onLavaTurnStart } from "../scripts/lava-surface.mjs";
import { terrainAt, TERRAIN_BEHAVIOR_TYPE } from "../scripts/terrain.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { installWorld, state, world as impaleWorld, pick } from "./helpers/diabolic-impalement-world.mjs";
import { installReactionSpies, uninstallReactionSpies, expectOfferedOnce, expectPlainOnce, makeReactionWorld } from "./helpers/basic-save-reaction-world.mjs";

export const COVERS = ["diabolic-impalement.mjs 1", "swarming-bites.mjs 1", "swarming-bites.mjs 2", "npc-basic-burst-execute.mjs 1", "npc-basic-burst-execute.mjs 2", "combat-spell-executors.mjs 4", "combat-spell-executors.mjs 15", "module.mjs 1"];

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
let spies;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  spies = installReactionSpies();
});
afterEach(() => { uninstallReactionSpies(); setCarryTable(null); setSwarmingBitesTable(null); setBasicBurstTable(null); vi.restoreAllMocks(); });

const rolls = () => { globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; this.total = 10; this.instances = []; } async evaluate() { return this; } async toMessage() {} async alter() { return this; } }] } }; };

// ---------------------------------------------------------------- diabolic-impalement.mjs 1
describe("Diabolic Impalement (diabolic-impalement.mjs 1)", () => {
  beforeEach(() => { installWorld(); vi.spyOn(console, "error").mockImplementation(() => {}); });
  it("the impaled creature is offered its reactions once (opposite side only: a held victim is always an enemy), damage lands once", async () => {
    const board = await impaleWorld({ victims: [{ id: "pc", limb: "claws" }] });
    for (const c of board.combat.combatants) c.combat = board.combat; // live: a Combatant knows its Combat
    state.degree = 2;
    const r = await executeNpcSelfCandidate(board.combat, board.dragon, pick("pc"));
    expect(r).toMatchObject({ performed: true, text: "impales pc" });
    expectOfferedOnce(spies, { attacker: board.dragon, target: board.who("pc"), args: { outcome: "failure" } });
  });
  it("a critical hit doubles through the same single offer", async () => {
    const board = await impaleWorld({ victims: [{ id: "pc", limb: "claws" }] });
    for (const c of board.combat.combatants) c.combat = board.combat;
    state.degree = 3;
    await executeNpcSelfCandidate(board.combat, board.dragon, pick("pc"));
    expectOfferedOnce(spies, { attacker: board.dragon, target: board.who("pc"), args: { outcome: "criticalFailure" } });
  });
});

// ---------------------------------------------------------------- swarming-bites.mjs 1 and 2
const GRID = 100;
class Coll { constructor(l) { this.contents = l; } [Symbol.iterator]() { return this.contents[Symbol.iterator](); } find(f) { return this.contents.find(f); } filter(f) { return this.contents.filter(f); } }
function swarmActor(id, { type = "character" } = {}) {
  const pool = { value: 100, max: 100, temp: 0 };
  return { id: `actor-${id}`, name: id, type, isToken: true, items: new Coll([]), itemTypes: { effect: [], condition: [] }, system: { attributes: { hp: pool, immunities: [] }, traits: { value: [] } }, update: vi.fn(async () => {}), statuses: new Set(), getCondition: () => null, conditions: [], applyDamage: vi.fn(async () => {}) };
}
function swarmWorld({ row, html, creatures }) {
  const item = { id: "bites", name: "Swarming Bites", type: "action", img: "x.png", system: { description: { value: html }, traits: { value: [] } }, toMessage: vi.fn(async () => {}) };
  const actor = { ...swarmActor("swarm", { type: "npc" }), name: "Test Swarm", items: new Coll([item]) };
  const swarm = { id: "swarm", name: "Test Swarm", isDefeated: false, actor, token: { id: "t-swarm", x: 0, y: 0, width: 2, height: 2, disposition: -1, actorLink: false }, getFlag: () => undefined };
  const made = creatures.map((c) => ({ id: c.id, name: c.id, isDefeated: false, actor: swarmActor(c.id, c), token: { id: `t-${c.id}`, x: c.gx * GRID, y: c.gy * GRID, width: 1, height: 1, disposition: c.disposition ?? 1, actorLink: false }, getFlag: () => undefined }));
  const combatants = [swarm, ...made];
  const combat = { id: "c1", round: 2, turn: 0, scene: { grid: { size: GRID, distance: 5 } }, combatants, getFlag: () => undefined };
  for (const c of combatants) c.combat = combat;
  setSwarmingBitesTable([row]);
  return { combat, swarm, item, who: (id) => combatants.find((c) => c.id === id) };
}
const swarmRow = (row = {}, extraHtml = "") => {
  const html = `<p>Each creature in the swarm's space takes @Damage[(1d8)[piercing]|options:area-damage] damage (@Check[reflex|dc:18|basic|options:area-effect] save).</p>${extraHtml}`;
  return { html, row: { key: "swarming-bites|test", name: "Swarming Bites", descriptionHash: descriptionHash(html), cost: 1, heldBy: ["Test Swarm"], damage: { formula: "1d8", type: "piercing" }, save: { type: "reflex", dc: 18 }, reviewer: "test row", fixture: { name: "Swarming Bites", descriptionHash: descriptionHash(html) }, audience: "all", ...row } };
};
/** Real funnel as the deps' applyBasicSaveDamage; `force` adds options (the mutation seam). */
const swarmDeps = (w, saveAs, force = {}) => ({
  opponents: (combat, c) => combat.combatants.filter((o) => o.id !== c.id && o.token && o.token.disposition !== c.token.disposition),
  rollSave: vi.fn(async (_c, victim) => saveAs[victim.id] ?? "failure"),
  applyBasicSaveDamage: (roll, outcome, victim, attacker, opts) => applyBasicSaveDamage(roll, outcome, victim, attacker, { ...(opts ?? {}), ...force }),
  afflictions: async () => ({ table: [], hashOf: descriptionHash, worldTime: () => 1000, round: () => 2, rollSave: async () => "criticalSuccess", applyCondition: async () => true, removeCondition: async () => {}, applyDegree: async () => [] }),
  applyDegree: vi.fn(async (_combat, _c, _item, _victim, degree) => (degree.conditions ?? []).map((c) => c.slug)),
  addPersistentDamage: vi.fn(async () => {}),
  writeTempHp: vi.fn(async () => {}),
});
const candidate = { type: "npcSelf", family: "swarmingBites", name: "Swarming Bites", itemId: "bites", affectedIds: [] };

describe("Swarming Bites (swarming-bites.mjs 2: the bite's basic-save damage)", () => {
  beforeEach(rolls);
  const creatures = [{ id: "foe", gx: 0, gy: 0 }, { id: "ally", gx: 1, gy: 0, disposition: -1 }];
  it("the enemy in the space is offered its reactions once and takes its damage once; a same-side creature the 'all' audience also bites stays plain", async () => {
    const { row, html } = swarmRow();
    const w = swarmWorld({ row, html, creatures });
    const result = await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, swarmDeps(w, { foe: "failure", ally: "failure" }));
    expect(result.performed).toBe(true);
    expectOfferedOnce(spies, { attacker: w.swarm, target: w.who("foe"), args: { outcome: "failure" } });
    expect(spies.resolveAllyProtection).toHaveBeenCalledTimes(1); // the same-side ally was never asked
    expect(w.who("ally").actor.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("MUTATION: with the offer suppressed (reactions: false through the deps seam) the offered assertion throws", async () => {
    const { row, html } = swarmRow();
    const w = swarmWorld({ row, html, creatures: [creatures[0]] });
    await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, swarmDeps(w, {}, { reactions: false }));
    expect(() => expectOfferedOnce(spies, { attacker: w.swarm, target: w.who("foe") })).toThrow();
  });
});

describe("Swarming Bites (swarming-bites.mjs 1: a degree's extra damage)", () => {
  beforeEach(rolls);
  it("a failure's own extra damage line is offered once to the victim, in addition to the bite's", async () => {
    const { row, html } = swarmRow({ audience: "enemies", degrees: { failure: { damage: { formula: "1d6", type: "poison" } } } }, "<p>@Damage[1d6[poison]]</p>");
    const w = swarmWorld({ row, html, creatures: [{ id: "foe", gx: 0, gy: 0 }] });
    await executeSwarmingBites(w.combat, w.swarm, candidate, w.item, swarmDeps(w, { foe: "failure" }));
    const asked = spies.resolveAllyProtection.mock.calls;
    expect(asked, "bite damage and the extra damage line, one offer each").toHaveLength(2);
    for (const c of asked) { expect(c[1]).toBe(w.swarm); expect(c[2]).toBe(w.who("foe")); }
    expect(w.who("foe").actor.applyDamage).toHaveBeenCalledTimes(2);
    expect(w.who("foe").actor.applyDamage.mock.calls.map((c) => c[0].damage.formula)).toContain("(1d6)[poison]");
  });
});

// ---------------------------------------------------------------- npc-basic-burst-execute.mjs 1 and 2 (Rain of Fire: a burst with a splash ring)
describe("Rain of Fire (npc-basic-burst-execute.mjs 1: the burst, 2: the splash ring)", () => {
  const SLICE = load("tests/fixtures/npc-basic-burst-slice.json").entries;
  const TABLE = validateBasicBurstTable(load("data/npc-basic-burst-saves.json")).entries;
  const sliceItem = (actor, name) => structuredClone(SLICE.find((e) => e.actor === actor && e.name === name).item);
  const feetBetween = (a, b) => (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / GRID) * 5;
  const mk = (id, gx, gy, disposition) => {
    const actor = { id, name: id, type: "npc", system: { traits: { value: ["humanoid"] }, attributes: { hp: { value: 80, max: 80 } } }, saves: { reflex: {} }, applyDamage: vi.fn(async () => {}) };
    return { id, name: id, isDefeated: false, actor, token: { id: `t-${id}`, x: gx * GRID, y: gy * GRID, width: 1, height: 1, disposition }, getFlag: () => undefined };
  };
  beforeEach(() => {
    setBasicBurstTable(TABLE);
    globalThis.CONFIG = { Dice: { rolls: [class DamageRoll { constructor(f) { this.formula = f; } async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 10, formula: m[1] })); this.total = 10 * (this.instances.length || 1); return this; } async toMessage() {} async alter() { return this; } }] } };
    globalThis.game = { pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } }, user: { isGM: true }, messages: { contents: [] } };
  });
  function burstWorld({ foes, allies = {} }) {
    const item = { ...sliceItem("Oprak Firestorm Battalion", "Rain of Fire"), id: "burst", slug: "rain-of-fire", uuid: "Actor.user.Item.burst", toMessage: vi.fn(async () => {}) };
    const user = mk("user", 0, 0, -1);
    user.actor.items = [item];
    const foeCs = Object.entries(foes).map(([id, [gx, gy]]) => mk(id, gx, gy, 1));
    const allyCs = Object.entries(allies).map(([id, [gx, gy]]) => mk(id, gx, gy, -1));
    const combat = { id: "cb", round: 3, scene: { grid: { size: GRID, distance: 5 } }, combatants: [user, ...foeCs, ...allyCs], getFlag: () => undefined };
    for (const c of combat.combatants) c.combat = combat;
    const core = {
      combatantTargets: vi.fn(() => foeCs), combatantAllies: vi.fn(() => allyCs), pf2eDistanceFeet: vi.fn((a, b) => feetBetween(a, b)),
      computeAreaPlacements: vi.fn(async (_c, centers, foes2, allies2, radius) => centers.map((c) => ({ centerType: c.centerType, centerId: c.centerId, affected: foes2.filter((f) => feetBetween(c.originToken, f.token) <= radius), affectedAllies: (allies2 ?? []).filter((f) => feetBetween(c.originToken, f.token) <= radius) }))),
      rollSaveWithReactions: vi.fn(async () => "failure"), saveAreaFor: vi.fn((_c, _caster, shape) => ({ shape })),
      addPersistentDamage: vi.fn(async () => {}),
      applyBasicSaveDamage, // the REAL funnel
      actionItemSlug: (i) => i.slug, featGatingTraits: () => [], isAbilityRecharged: vi.fn(() => true), setAbilityRecharge: vi.fn(), whisperGmContent: vi.fn(), strideByPosture: vi.fn(), applyDegree: vi.fn(),
    };
    return { combat, user, item, core, who: (id) => combat.combatants.find((c) => c.id === id) };
  }
  // a 10-ft burst on in1 holds in1; edge (15 ft from it) and edgeAlly are inside the 5-ft splash ring only; far is beyond it
  const layout = { foes: { in1: [6, 0], edge: [9, 0], far: [14, 0] }, allies: { edgeAlly: [9, 1] } };
  it("the burst's damaged foe is offered once (row 1); the splash ring's foe is offered once (row 2); the ring's same-side creature takes plain damage", async () => {
    const w = burstWorld(layout);
    const [c] = await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);
    const r = await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(r.text).toMatch(/splash 1d4 fire/);
    const asked = spies.resolveAllyProtection.mock.calls;
    expect(asked.map((x) => x[2].id).sort(), "one offer per opposing creature: the burst foe and the ring foe").toEqual(["edge", "in1"]);
    for (const x of asked) expect(x[1]).toBe(w.user);
    expect(w.who("in1").actor.applyDamage).toHaveBeenCalledTimes(1); // row 1
    expect(w.who("in1").actor.applyDamage.mock.calls[0][0].damage.formula).toMatch(/3d8/);
    expect(w.who("edge").actor.applyDamage).toHaveBeenCalledTimes(1); // row 2
    expect(w.who("edge").actor.applyDamage.mock.calls[0][0].damage.formula).toMatch(/1d4/);
    expect(w.who("edgeAlly").actor.applyDamage, "the same-side creature in the ring is damaged plainly, once, with no reaction").toHaveBeenCalledTimes(1);
    expect(w.who("far").actor.applyDamage).not.toHaveBeenCalled();
  });
  it("MUTATION: with the offer suppressed (the funnel wrapped to force reactions: false) the one-offer assertion fails", async () => {
    const w = burstWorld(layout);
    w.core.applyBasicSaveDamage = (roll, outcome, t, a, opts) => applyBasicSaveDamage(roll, outcome, t, a, { ...(opts ?? {}), reactions: false });
    const [c] = await basicBurstEntries(w.combat, w.user, w.item, basicBurstEntryFor(w.item, TABLE), 3, w.core);
    await executeBasicBurst(w.combat, w.user, w.item, c, w.core);
    expect(() => expectOfferedOnce(spies, { attacker: w.user, target: w.who("in1") })).toThrow();
  });
});

// ---------------------------------------------------------------- combat-spell-executors.mjs 4 (detonateBlast) and 15 (applyAuraBasicDamage)
describe("Self-Destruct blast (combat-spell-executors.mjs 4)", () => {
  it("the self-destructing creature's Combatant is the attacker: a creature in the blast is offered once, a same-side one is plain; a creature gone from the combat falls back to plain", async () => {
    rolls();
    installGlobals();
    rolls();
    globalThis.foundry = { utils: { escapeHTML: (s) => s } };
    const w = makeReactionWorld();
    w.defender.token.x = 100; w.ally.token.x = 100; w.ally.token.y = 0;
    for (const c of [w.defender, w.ally]) c.actor.saves = { reflex: { roll: vi.fn(async () => ({ degreeOfSuccess: 1 })) } };
    const blast = { reactorId: "attacker", reactorName: "Attacker", rect: { x: 0, y: 0, w: 1, h: 1 }, feetPerSquare: 5, params: { damageFormula: "2d6", damageType: "fire", save: "reflex", dc: 20, distanceFeet: 10 } };
    await detonateBlast(w.combat, blast);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    expect(w.ally.actor.applyDamage, "the same-side creature in the blast is damaged plainly").toHaveBeenCalledTimes(1);
    spies.resolveAllyProtection.mockClear(); w.defender.actor.applyDamage.mockClear();
    await detonateBlast(w.combat, { ...blast, reactorId: "gone" });
    expect(spies.resolveAllyProtection, "no source creature in the combat, so plain").not.toHaveBeenCalled();
    expect(w.defender.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

describe("Aura-linked basic damage (combat-spell-executors.mjs 15)", () => {
  it("the aura's bearer is the attacker: the damaged foe is offered once; a same-side target is plain; no attacker is plain", async () => {
    rolls();
    const w = makeReactionWorld();
    await applyAuraBasicDamage({ formula: "2d6", damageType: "fire" }, "failure", w.defender, w.attacker);
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.defender, args: { outcome: "failure" } });
    spies.resolveAllyProtection.mockClear();
    await applyAuraBasicDamage({ formula: "2d6", damageType: "fire" }, "failure", w.ally, w.attacker);
    expectPlainOnce(spies, { target: w.ally });
    await applyAuraBasicDamage({ formula: "2d6", damageType: "fire" }, "failure", w.reactor);
    expect(spies.resolveAllyProtection).not.toHaveBeenCalled();
    expect(w.reactor.actor.applyDamage).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------- module.mjs 1 (the lava forwarder `applyFire`): STAYS PLAIN
describe("Lava forwarder (module.mjs 1) stays plain", () => {
  const G = 100;
  it("module.mjs still forwards applyFire to the funnel with a null attacker (source pin of the one line this test reproduces)", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('applyFire: (roll, target, attacker, opts) => applyBasicSaveDamage(roll, "failure", target, attacker ?? null, opts ?? {})');
    expect(readFileSync(new URL("../scripts/lava-surface.mjs", import.meta.url), "utf8")).toMatch(/deps\.applyFire\(roll, combatant, undefined, \{ rollOptions, reactions: false \}\)/);
  });
  it("onLavaTurnStart's damage reaches the real funnel with no attacker and reactions: false: the creature on lava is damaged once and no reaction is asked", async () => {
    rolls();
    const w = makeReactionWorld();
    const keys = new Set(["1,0"]);
    const scene = { id: "s1", grid: { size: G, distance: 5 }, regions: [{ id: "r1", behaviors: [{ type: TERRAIN_BEHAVIOR_TYPE, disabled: false, system: { kind: "lava" } }], testPoint: (p) => keys.has(`${Math.floor(p.x / G)},${Math.floor(p.y / G)}`) }] };
    w.combat.scene = scene;
    w.defender.token.parent = scene; w.defender.token.elevation = 0;
    Object.assign(w.defender.actor, { items: { contents: [] }, system: { attributes: { hp: { value: 60, max: 60 }, immunities: [], resistances: [] }, movement: { speeds: { land: { value: 25 } } }, traits: { value: [] } } });
    await onLavaTurnStart(w.defender, {
      terrainAt, settings: { heat: "2d6", immersion: "20d6", heatFeet: 0 },
      rollFire: async (formula) => { const R = globalThis.CONFIG.Dice.rolls[0]; const roll = new R(`(${formula})[fire]`); await roll.evaluate(); return roll; },
      applyFire: (roll, target, attacker, opts) => applyBasicSaveDamage(roll, "failure", target, attacker ?? null, opts ?? {}), // the module.mjs forwarder, verbatim (pinned above)
      post: vi.fn(),
    });
    expectPlainOnce(spies, { target: w.defender });
  });
});
