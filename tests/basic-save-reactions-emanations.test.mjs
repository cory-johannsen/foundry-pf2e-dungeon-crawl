// tests/basic-save-reactions-emanations.test.mjs
// #4328 group B: the wired emanation / aura / area callers of applyBasicSaveDamage (#4318), each driven through its REAL function with the real funnel behind it. The
// damaged creature's reaction is asked once with the real attacker and target, its applyDamage runs once, and a same-side creature never takes the reaction path.
// Executors that pick only OPPONENTS (Blood Spray, Mandible Frenzy, ...) never damage an ally: their "same-side" case asserts the ally was neither damaged nor offered.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { executeNpcSelfCandidate, computeNpcSelfEntries } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { validateBloodSprayTable, setBloodSprayTable } from "../scripts/blood-engorged.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { actorOf, liveItem, packItem, worldOf, MODULE, pack } from "./helpers/drain-riders-world.mjs";
import { installReactionSpies, uninstallReactionSpies, expectOfferedOnce, expectPlainOnce } from "./helpers/basic-save-reaction-world.mjs";
import { readFileSync } from "node:fs";
import { validateAuraSaveTable, setAuraSaveTable, runAuraEndTurnSaves } from "../scripts/npc-aura-save.mjs";
import { auraSaveDeps } from "../scripts/combat-spell-executors.mjs";
import { validateTriggerTable, matchTriggerEntry } from "../scripts/npc-trigger-abilities.mjs";
import { executeUnleashPsyche } from "../scripts/unleash-psyche.mjs";
import { UNLEASH_PSYCHE_CORE } from "../scripts/combat-spell-executors.mjs";
import { validatePleromaTable, setPleromaTable, buildSphereRegionData, executePropelSphere, PROPEL_FAMILY, DIRECTIONS, PROPEL_IMMUNITY_BYPASS } from "../scripts/pleroma-spheres.mjs";
import { applyBasicSaveDamage } from "../scripts/combat-spell-executors.mjs";
import { makeWorld, makeDeps, installDamageRoll, GRID } from "./helpers/pleroma-world.mjs";
import { runWallTurnStart, buildWallRegionData } from "../scripts/wall-of-fire-execute.mjs";
import { setWallTable } from "../scripts/wall-of-fire.mjs";
import { clearArrivals } from "../scripts/token-destination.mjs";
import { realWallSpell, wallWorld, wallCore, WALL_TABLE } from "./helpers/wall-of-fire-fixture.mjs";
import { executeConflagrationFeat } from "../scripts/conflagration-walk-feat.mjs";
import { makeCombatant, makeCombat, makeStrike, makeWeapon, G } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { validateCostScaledTable, setCostScaledTable } from "../scripts/npc-cost-scaled-area-save.mjs";
import { foundrySetFlag } from "./helpers/foundry-flag-store.mjs";

export const COVERS = ["blood-engorged.mjs 1", "mandible-frenzy.mjs 1", "npc-aura-save.mjs 1", "combat-spell-executors.mjs 1", "pleroma-spheres.mjs 1", "wall-of-fire-execute.mjs 1", "conflagration-walk-feat.mjs 1"];

const H = 3600;
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
let spies;
// The mutation seam (test side only, the source is never edited): while `globalThis.__suppressOffer` is set the funnel's offer rule answers false, as if the offer were removed.
vi.mock("../scripts/basic-save-reactions.mjs", async (orig) => {
  const real = await orig();
  return { ...real, offersBasicSaveReactions: (args) => (globalThis.__suppressOffer ? false : real.offersBasicSaveReactions(args)) };
});
let outcomes;
beforeEach(() => {
  installGlobals();
  spies = installReactionSpies();
  globalThis.__suppressOffer = false;
  outcomes = {};
  globalThis.game.time.worldTime = 1000;
  globalThis.CONFIG.Dice.rolls = [class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; this.instances = []; }
    async evaluate() { this.total = 20; return this; }
    async alter(m) { const r = new DamageRoll(this.formula, m); r.total = Math.floor(this.total * m); return r; }
    async toMessage() {}
  }];
});
afterEach(() => { globalThis.__suppressOffer = false; uninstallReactionSpies(); setBloodSprayTable(null); vi.restoreAllMocks(); });

const outcomeRoll = (id) => vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[id] ?? "failure" } } } }); return { total: 18, dice: [] }; });
const foe = (id, square, disposition = 1) => {
  const actor = actorOf(id, { type: "character", hp: 60, max: 60 });
  actor.saves.reflex.roll = outcomeRoll(id);
  return { id, square, actor, disposition };
};

describe.runIf(pack.ok)("blood-engorged.mjs 1: Strangleroot's Blood Spray (executeBloodSpray)", () => {
  async function sprayWorld() {
    setBloodSprayTable(validateBloodSprayTable(load("data/npc-blood-spray.json")).entries);
    const spray = liveItem(packItem("Strangleroot", "Blood Spray"));
    const actor = actorOf("root", { name: "Strangleroot", hp: 20, max: 100, items: [spray] });
    actor.addEffect({ name: "Blood Engorged", type: "effect", system: {}, flags: { [MODULE]: { bloodEngorged: { expiresAtWorldTime: 1000 + H } } } });
    const enemy = foe("e1", 2);
    const ally = foe("ally", 3, -1);
    const w = worldOf(actor, { victims: [enemy, ally], grabbed: [] });
    w.who("ally").token.disposition = -1; // the Strangleroot's own side
    w.npc.combat = w.combat; // live: a Combatant knows its Combat
    for (const c of w.combat.combatants) c.combat = w.combat;
    const entries = await computeNpcSelfEntries(w.combat, w.npc, 3);
    const candidate = buildNpcSelfCandidates({ npcSelfVocabulary: buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null }), picks: [{ type: "npcSelf", slug: "blood-spray" }] }).find((c) => c.family === "bloodSpray");
    expect(candidate, "Blood Spray is offered before it runs").toBeTruthy();
    return { w, candidate, enemy, ally };
  }
  it("the enemy in the emanation is offered its damage reaction once (attacker = the Strangleroot's combatant), the damage lands once with the area-damage Set", async () => {
    const { w, candidate, enemy } = await sprayWorld();
    const r = await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(r.performed).toBe(true);
    expectOfferedOnce(spies, { attacker: w.npc, target: w.who("e1"), args: { outcome: "failure" } });
    expect(enemy.actor.applyDamage.mock.calls[0][0].rollOptions).toBeInstanceOf(Set);
    expect([...enemy.actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual(["area-damage"]);
  });
  it("MUTATION: with the offer suppressed the damage still lands once but the offered assertion THROWS (a vacuous table row is caught)", async () => {
    const { w, candidate, enemy } = await sprayWorld();
    globalThis.__suppressOffer = true;
    await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(enemy.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.npc, target: w.who("e1") })).toThrow();
  });
  it("a same-side creature in the emanation is neither damaged nor offered a reaction (the executor picks opponents only)", async () => {
    const { w, candidate, ally } = await sprayWorld();
    await executeNpcSelfCandidate(w.combat, w.npc, candidate);
    expect(ally.actor.applyDamage).not.toHaveBeenCalled();
    expect(spies.resolveAllyProtection.mock.calls.map((c) => c[2].id)).toEqual(["e1"]);
  });
});

describe("mandible-frenzy.mjs 1: the Giant Ant Army's Mandible Frenzy (executeCostScaledAreaSave)", () => {
  const SLICE = load("tests/fixtures/npc-cost-scaled-area-save-slice.json").entries;
  afterEach(() => setCostScaledTable(null));
  function armyWorld() {
    setCostScaledTable(validateCostScaledTable(load("data/npc-cost-scaled-area-saves.json")).entries);
    const item = { ...structuredClone(SLICE.find((e) => e.actor === "Giant Ant Army").item), id: "mf1", uuid: "Actor.army.Item.mf1", slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async function (changes) { for (const [k, v] of Object.entries(changes)) if (k === "system.frequency.value") this.system.frequency.value = v; }) };
    item.system.frequency.value = 1; // pf2e prepareBaseData: the derived count on an owned item
    const army = { id: "army", name: "Giant Ant Army", isDefeated: false, token: { x: 0, y: 0, width: 4, height: 4, disposition: -1 }, combat: null };
    army.actor = { id: "army", name: "Giant Ant Army", type: "npc", flags: {}, items: [item], itemTypes: { action: [item], effect: [], condition: [] }, system: { attributes: { hp: { value: 90, max: 90 } }, traits: { value: ["troop"] } }, getRollData: () => ({}), getCondition: () => null };
    const mk = (id, gx, gy, disposition) => { const f = foe(id, 0, disposition); return { id, name: id, isDefeated: false, actor: f.actor, token: { id: `t-${id}`, x: gx * 100, y: gy * 100, width: 1, height: 1, disposition, getFlag: () => undefined } }; };
    const enemy = mk("e1", 4, 1, 1);
    const ally = mk("ally", 4, 2, -1);
    const flags = { agentTurnState: { combatantId: "army", round: 2, turn: 1, mapIncrement: 0, actionsRemaining: 3, lastAction: null }, abilityRecharge: {} };
    const combat = { id: "combat1", round: 2, turn: 1, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [army, enemy, ally], flags, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { if (m === MODULE) foundrySetFlag(flags, k, v); }) };
    combat.turns = combat.combatants;
    for (const c of combat.combatants) c.combat = combat;
    return { combat, army, enemy, ally };
  }
  const candidateFor = async (w) => {
    const entries = await computeNpcSelfEntries(w.combat, w.army, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const found = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks: [{ type: "npcSelf", slug: "mandible-frenzy" }] }).filter((c) => c.family === "costScaledAreaSave");
    expect(found.length, "Mandible Frenzy is offered before it runs").toBeGreaterThan(0);
    return found.find((c) => c.cost === 1);
  };
  it("the enemy in the emanation is offered its damage reaction once (attacker = the army's combatant) and takes the damage once", async () => {
    const w = armyWorld();
    const r = await executeNpcSelfCandidate(w.combat, w.army, await candidateFor(w));
    expect(r.performed).toBe(true);
    expectOfferedOnce(spies, { attacker: w.army, target: w.enemy, args: { outcome: "failure" } });
    expect([...w.enemy.actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual(["area-damage"]);
  });
  it("a same-side creature next to it is neither damaged nor offered a reaction (opponents only)", async () => {
    const w = armyWorld();
    await executeNpcSelfCandidate(w.combat, w.army, await candidateFor(w));
    expect(w.ally.actor.applyDamage).not.toHaveBeenCalled();
    expect(spies.resolveAllyProtection.mock.calls.map((c) => c[2].id)).toEqual(["e1"]);
  });
});

describe.runIf(pack.ok)("npc-aura-save.mjs 1: the Solar Flare aura's end-of-turn save (runOne via runAuraEndTurnSaves)", () => {
  afterEach(() => setAuraSaveTable(null));
  function auraWorld({ creatureSide = 1 } = {}) {
    setAuraSaveTable(validateAuraSaveTable(load("data/npc-aura-save-table.json")).entries);
    const data = checkPf2eDataDir();
    const raw = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/anguished-flame.json`, "utf8")).items.find((i) => i.name === "Solar Flare");
    const item = { ...structuredClone(raw), id: "sf1", uuid: "Actor.bearer.Item.sf1", slug: null, toMessage: vi.fn(async () => {}) };
    const bearerActor = actorOf("bearer", { name: "Anguished Flame", items: [item] });
    bearerActor.rollOptions = { all: { "solar-flare": true } }; // live: the toggle's roll option
    const bearer = { id: "bearer", name: "Anguished Flame", isDefeated: false, actor: bearerActor, token: { id: "t-bearer", x: 0, y: 0, width: 1, height: 1, disposition: -1, getFlag: () => undefined } };
    const f = foe("creature", 0, creatureSide);
    f.actor.saves.fortitude.roll = outcomeRoll("creature");
    const creature = { id: "creature", name: "creature", isDefeated: false, actor: f.actor, token: { id: "t-creature", x: 200, y: 0, width: 1, height: 1, disposition: creatureSide, getFlag: () => undefined } };
    const flags = { dungeonSlot: 0 };
    const combat = { id: "cb", round: 2, turn: 1, scene: { grid: { size: 100, distance: 5 } }, combatants: [bearer, creature], getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async () => {}) };
    for (const c of combat.combatants) c.combat = combat;
    return { combat, bearer, creature };
  }
  it("an enemy creature in the aura is offered its damage reaction once (attacker = the bearer) and takes the damage once", async () => {
    const w = auraWorld();
    await runAuraEndTurnSaves(w.combat, w.creature, auraSaveDeps(w.combat));
    expectOfferedOnce(spies, { attacker: w.bearer, target: w.creature, args: { outcome: "failure" } });
  });
  it("a same-side creature in the aura takes the damage plainly: the reaction is never asked", async () => {
    const w = auraWorld({ creatureSide: -1 });
    await runAuraEndTurnSaves(w.combat, w.creature, auraSaveDeps(w.combat));
    expectPlainOnce(spies, { target: w.creature });
  });
});

describe("combat-spell-executors.mjs 1: Tisbah's Unleash Psyche emanation (executeUnleashPsyche with UNLEASH_PSYCHE_CORE.applyFullDamage)", () => {
  const FOUR = load("tests/fixtures/unleash-psyche-slice.json").entries[0];
  function psycheWorld() {
    const table = validateTriggerTable(load("data/npc-trigger-abilities.json")).entries;
    const item = structuredClone(FOUR.item);
    const entry = matchTriggerEntry(table, item);
    expect(entry, "the real Unleash Psyche text matches its reviewed row").toBeTruthy();
    const mk = (id, square, disposition, hp = 60, max = 60) => {
      const f = foe(id, square, disposition);
      f.actor.system.attributes.hp = { value: hp, max, temp: 0 };
      f.actor.saves.reflex.roll = outcomeRoll(id);
      return { id, name: id, isDefeated: false, actor: f.actor, token: { id: `t-${id}`, x: square * 100, y: 0, width: 1, height: 1, disposition, getFlag: () => undefined } };
    };
    const reactor = mk("tisbah", 0, -1, 20, 100); // at or below half: the gate holds
    const enemy = mk("enemy", 2, 1);
    const ally = mk("ally", 1, -1);
    const combat = { id: "cb", round: 2, turn: 1, scene: { grid: { size: 100, distance: 5 } }, combatants: [reactor, enemy, ally], getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
    for (const c of combat.combatants) c.combat = combat;
    const deps = { ...UNLEASH_PSYCHE_CORE, applyCondition: vi.fn(async () => true), postUsage: vi.fn(async () => {}) }; // the funnel (applyFullDamage), the emanation and the save are the real ones
    return { combat, reactor, enemy, ally, item, entry, deps };
  }
  it("the enemy in the emanation is offered its damage reaction once (attacker = Tisbah's combatant) and takes the damage once", async () => {
    const w = psycheWorld();
    const r = await executeUnleashPsyche({ combat: w.combat, reactor: w.reactor, item: w.item, entry: w.entry }, w.deps);
    expect(r.performed).toBe(true);
    const asked = spies.resolveAllyProtection.mock.calls.filter((c) => c[2] === w.enemy);
    expect(asked).toHaveLength(1);
    expect(asked[0][1]).toBe(w.reactor);
    expect(w.enemy.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(w.enemy.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "failure", token: w.enemy.token });
  });
  it("the same-side creature in the emanation takes the damage plainly once: the reaction is never asked about it", async () => {
    const w = psycheWorld();
    await executeUnleashPsyche({ combat: w.combat, reactor: w.reactor, item: w.item, entry: w.entry }, w.deps);
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection.mock.calls.some((c) => c[2] === w.ally)).toBe(false);
  });
});

describe.runIf(pack.ok)("pleroma-spheres.mjs 1: Propel Sphere's damage to a creature it enters (resolveEntered via executePropelSphere)", () => {
  const EAST = DIRECTIONS.findIndex((d) => d.name === "east");
  beforeEach(() => { setPleromaTable(validatePleromaTable(load("data/npc-pleroma-spheres.json")).entries); installDamageRoll(70); });
  afterEach(() => setPleromaTable(null));
  async function propel(creatures) {
    const w = makeWorld({ creatures });
    const [region] = await w.scene.createEmbeddedDocuments("Region", [buildSphereRegionData({ kind: "oblivion", cell: { gx: 12, gy: 9 }, gridSize: GRID, worldTime: 1000, combatant: w.pleroma })]);
    expect(region).toBeTruthy();
    for (const id of creatures.map((c) => c.id)) w.who(id).actor.applyDamage = vi.fn(async () => {}); // the system's applyDamage: the spy the funnel reaches
    const deps = makeDeps(w);
    deps.applyBasicSaveDamage = applyBasicSaveDamage; // the REAL funnel (the helper's stub bypasses it)
    await executePropelSphere(w.combat, w.pleroma, { effect: "oblivion", direction: EAST, family: PROPEL_FAMILY }, w.item("Propel Sphere"), deps);
    return w;
  }
  it("an enemy the sphere enters is offered its damage reaction once (attacker = the Pleroma), the damage lands once carrying the immunity-bypass key unchanged", async () => {
    const w = await propel([{ id: "mid", gx: 13, gy: 9 }]);
    expectOfferedOnce(spies, { attacker: w.pleroma, target: w.who("mid"), args: { outcome: "failure", pf2edcIwr: PROPEL_IMMUNITY_BYPASS } });
  });
  it("a same-side creature the sphere enters takes the damage plainly once: the reaction is never asked", async () => {
    const w = await propel([{ id: "mid", gx: 13, gy: 9, ally: true }]);
    expectPlainOnce(spies, { target: w.who("mid") });
  });
});

describe.runIf(pack.ok)("wall-of-fire-execute.mjs 1: a creature starting its turn inside a Wall of Fire (hurt via runWallTurnStart)", () => {
  const WALL = { a: { x: 750, y: 0 }, b: { x: 750, y: 1200 }, polygon: [{ x: 700, y: 0 }, { x: 800, y: 0 }, { x: 800, y: 1200 }, { x: 700, y: 1200 }] };
  beforeEach(() => { setWallTable(WALL_TABLE); clearArrivals(); });
  afterEach(() => setWallTable(null));
  async function wallInWorld({ enemies = [], allies = [] }) {
    const w = wallWorld({ enemies, allies, spell: realWallSpell({ rank: 4, live: true }) });
    w.combat.round = 2;
    w.combat.turn = 1;
    const data = buildWallRegionData({ spell: w.spell, wall: WALL, entry: WALL_TABLE[0], rank: 4, castKey: "k0", worldTime: 1000, casterToken: w.caster.token, casterId: "caster", itemId: "wf1" });
    await w.scene.createEmbeddedDocuments("Region", [data]);
    w.core = wallCore(w, { applyBasicSaveDamage }); // the REAL funnel behind the wall's own hit
    return w;
  }
  it("an enemy that starts its turn in the wall is offered its damage reaction once (attacker = the caster), the 4d6 fire lands once", async () => {
    const w = await wallInWorld({ enemies: [["in", 7, 3]] });
    await runWallTurnStart(w.combat, w.foes[0], w.core);
    expectOfferedOnce(spies, { attacker: w.caster, target: w.foes[0], args: { outcome: "failure" } });
    expect(w.foes[0].actor.applyDamage.mock.calls[0][0].damage.formula).toBe("(4d6)[fire]");
  });
  it("MUTATION: with the offer suppressed the offered assertion THROWS", async () => {
    const w = await wallInWorld({ enemies: [["in", 7, 3]] });
    globalThis.__suppressOffer = true;
    await runWallTurnStart(w.combat, w.foes[0], w.core);
    expect(w.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.caster, target: w.foes[0] })).toThrow();
  });
  it("a same-side creature that starts its turn in the wall takes the damage plainly once: the reaction is never asked", async () => {
    const w = await wallInWorld({ allies: [["pal", 7, 3]] });
    await runWallTurnStart(w.combat, w.friends[0], w.core);
    expectPlainOnce(spies, { target: w.friends[0] });
  });
});

describe.runIf(pack.ok)("conflagration-walk-feat.mjs 1: Walk Through the Conflagration's whorl (runWhorl via executeConflagrationFeat)", () => {
  const data = checkPf2eDataDir();
  const SLUG = "walk-through-the-conflagration";
  const slugItem = (slug, type = "feat") => ({ type, slug, name: slug, system: { slug }, flags: { pf2e: { rulesSelections: {} } } });
  function featItem() {
    const doc = JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/level-14/walk-through-the-conflagration.json`, "utf8"));
    const sys = doc.system;
    return { id: "cf1", type: "feat", slug: SLUG, name: doc.name, uuid: "Actor.k.Item.cf1", img: "x.webp", traits: new Set(sys.traits.value), system: { slug: SLUG, actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value }, frequency: null, selfEffect: null, rules: [], description: { value: sys.description.value } }, flags: { pf2e: { rulesSelections: {} } }, toMessage: vi.fn(async () => {}) };
  }
  function conflagrationWorld() {
    globalThis.game.settings = { get: () => undefined };
    const feat = featItem();
    const feats = [...["kinetic-gate", "kinetic-aura", "fire-gate"].map((x) => slugItem(x)), feat];
    const effects = [slugItem("effect-kinetic-aura", "effect")];
    const attacker = makeCombatant({ id: "atk", gx: 2, gy: 5, disposition: -1, type: "character", actions: [makeStrike(makeWeapon({ id: "w", slug: "fist" }))] });
    attacker.initiative = 17;
    const a = attacker.actor;
    Object.assign(a, { items: [...feats, ...effects], flags: { pf2e: { kineticist: { elements: ["fire"] } } }, rollOptions: { all: { "kinetic-gate:initial:single-gate": true } }, level: 14, getActiveTokens: () => [{}] });
    a.itemTypes.feat = feats;
    a.itemTypes.effect = effects;
    a.classDC = { dc: { value: 34 } };
    a.system.attributes = { ...a.system.attributes, classDC: { dc: 34 } };
    a.getFlag = () => undefined; a.setFlag = vi.fn(async () => {}); a.unsetFlag = vi.fn(async () => {});
    const foeAt = (id, gx, gy, disposition) => {
      const f = makeCombatant({ id, gx, gy, disposition });
      Object.assign(f.actor, { conditions: [], getCondition: () => null, armorClass: { value: 18 }, size: "med", isImmuneTo: () => false, saves: { reflex: { mod: 5, roll: vi.fn(async () => ({ degreeOfSuccess: 1, total: 20, dice: [{ total: 10 }] })) } } });
      return f;
    };
    const enemy = foeAt("foeA", 3, 5, 1); // beside the kineticist: inside the 5-foot whorl
    const ally = foeAt("ally", 1, 5, -1); // its own side, also beside it
    const others = [enemy, ally];
    a.saves = { reflex: { mod: 5, roll: vi.fn(async () => ({ degreeOfSuccess: 1, total: 20, dice: [{ total: 10 }] })) } };
    const combat = makeCombat(attacker, others, { picks: [], actionsRemaining: 3, width: 40 });
    combat.scene.height = 12 * G;
    combat.scene.tokens = [{ id: "torch1", x: 10 * G, y: 5 * G, width: 1, height: 1, flags: { [MODULE]: { fireSource: { kind: "torch", lit: true } } }, getFlag: () => undefined }];
    combat.scene.tiles = [];
    combat.scene.walls = { contents: [] };
    combat.turns = [attacker, ...others];
    for (const c of [attacker, ...others]) { c.parent = combat; c.combat = combat; }
    a.combat = combat;
    attacker.token.move.mockImplementation(async function ({ x, y }) { Object.assign(this, { x, y }); });
    return { combat, attacker, enemy, ally };
  }
  const run = (w) => executeConflagrationFeat(w.combat, w.attacker, { itemId: "cf1", choice: { value: "depart" } }, { rollNpcAbilitySave: vi.fn(async () => "failure"), applyBasicSaveDamage }); // the save is scripted; the funnel is the real one
  it("an enemy beside the kineticist is offered its damage reaction once (attacker = the kineticist's combatant) and the whorl's fire lands once", async () => {
    const w = conflagrationWorld();
    expect(await run(w)).toMatchObject({ performed: true });
    expectOfferedOnce(spies, { attacker: w.attacker, target: w.enemy, args: { outcome: "failure" } });
    expect(w.enemy.actor.applyDamage.mock.calls[0][0].damage.formula).toBe("4d6[fire]");
  });
  it("MUTATION: with the offer suppressed the offered assertion THROWS", async () => {
    const w = conflagrationWorld();
    globalThis.__suppressOffer = true;
    await run(w);
    expect(w.enemy.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(() => expectOfferedOnce(spies, { attacker: w.attacker, target: w.enemy })).toThrow();
  });
  it("the same-side creature beside it takes the whorl plainly once: the reaction is never asked about it", async () => {
    const w = conflagrationWorld();
    await run(w);
    expect(w.ally.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(spies.resolveAllyProtection.mock.calls.some((c) => c[2] === w.ally)).toBe(false);
  });
});
