// #3735 WIRING (lesson #2663): Dance, Puppets, Dance! through the REAL entry points: Laruhao's computeNpcSelfEntries offers the command from the troop's own
// ready abilities (the real Seiya! Soiya! basic-burst row, real pack items), executeNpcSelfCandidate runs it, the troop's own executor resolves the burst through
// the real save and applyBasicSaveDamage path, and only the troop's reaction is spent: its own turn state is never written. Pack items: Laruhao and the Dancing Night Parade.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate } from "../scripts/dungeon-combat.mjs";
import { validateBasicBurstTable, setBasicBurstTable } from "../scripts/npc-basic-burst.mjs";
import { setGrantTable, validateGrantTable } from "../scripts/ally-reaction-grants.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { packActor, packItem } from "./helpers/ally-reaction-grants-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const BURSTS = validateBasicBurstTable(load("data/npc-basic-burst-saves.json")).entries;
const GRANTS = validateGrantTable(load("data/npc-ally-reaction-grants.json")).entries;
const PARADE = packActor("dancing-night-parade");
const MODULE_ID = "pf2e-dungeon-crawl";
const CELL = 100;
const NAMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

let degrees, hits, flagWrites;
beforeEach(() => {
  installGlobals();
  setBasicBurstTable(BURSTS);
  setGrantTable(GRANTS);
  degrees = {};
  hits = [];
  flagWrites = [];
  class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; this.options = {}; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 12, formula: m[1] })); this.total = 12 * (this.instances.length || 1); return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, this.mult * mult); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { setBasicBurstTable(null); setGrantTable(null); vi.restoreAllMocks(); });

function actorOf(id, { name = id, type = "npc", traits = [], items = [], languages = ["common"], level = 5 } = {}) {
  const store = new Map();
  return {
    id, name, uuid: `Actor.${id}`, type, flags: {}, items, itemTypes: { action: items, effect: [], melee: [], condition: [] },
    system: { attributes: { hp: { value: 100, max: 100, temp: 0 } }, traits: { value: traits }, details: { level: { value: level }, languages: { value: languages } }, movement: { speeds: { land: { value: 30 } } } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    applyDamage: vi.fn(async ({ damage, rollOptions, outcome }) => { hits.push({ id, formula: damage.formula, mult: damage.mult, rollOptions, outcome }); }),
    update: vi.fn(async () => {}), getRollData: () => ({}), createEmbeddedDocuments: vi.fn(async () => []),
    saves: {
      will: { dc: { value: 20 }, roll: vi.fn(async () => { const d = degrees[id] ?? 1; globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: NAMES[d] } } } }); return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: d }; }) },
      reflex: { dc: { value: 20 }, roll: vi.fn(async () => ({ total: 20, dice: [{ total: 10 }], degreeOfSuccess: 1 })) },
    },
  };
}
const withIds = (item, id) => ({ ...item, id, uuid: `Actor.troop.Item.${id}`, slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) });

/** Laruhao ("user", gx 0) with the Dancing Night Parade ("troop", gx 2) and foes at the given cells. */
function world({ foes = { foe: [5, 0] }, spent = false, parade = {} } = {}) {
  const scene = {
    id: "s1", grid: { size: CELL, distance: 5 }, tokens: [], regions: [],
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((_d, i) => ({ id: `t${i}` }))), deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  const made = [];
  scene.createEmbeddedDocuments = vi.fn(async (_t, data) => data.map((d, i) => { const id = `t${made.length + i}`; made.push([id, d]); return { id }; }));
  globalThis.game.scenes = { viewed: { id: "s1" } };
  globalThis.canvas = { templates: { get: (id) => { const d = made.find(([k]) => k === id)?.[1]; if (!d) return undefined; const reach = (d.distance / 5) * CELL; return { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= reach } }; } } };
  const tok = (id, [x, y], disposition) => ({ id: `tok-${id}`, x: x * CELL, y: y * CELL, width: 1, height: 1, elevation: 0, disposition, uuid: `Scene.s1.Token.${id}`, setFlag: vi.fn(async () => {}), getFlag: () => undefined });
  const laruhaoItem = withIds(packItem("laruhao", "Dance, Puppets, Dance!"), "dance");
  const seiya = withIds(packItem("dancing-night-parade", "Seiya! Soiya!"), "seiya");
  const wass = withIds(packItem("dancing-night-parade", "Wasshoi! Wasshoi!"), "wass");
  const leaderActor = actorOf("user", { name: "Laruhao", traits: ["humanoid"], items: [laruhaoItem], level: 19 });
  const paradeActor = actorOf("troop", { name: "Dancing Night Parade", traits: PARADE.system.traits.value, items: [seiya, wass], level: 19, ...parade });
  paradeActor.system.attributes.hp = { value: 450, max: 450, temp: 0, thresholds: [{ hp: 450, segments: 4 }, { hp: 300, segments: 3 }, { hp: 150, segments: 2 }] }; // pf2e's derived thresholds (Thresholds 300 (3 segments), 150 (2 segments))
  const leader = { id: "user", name: "Laruhao", isDefeated: false, actor: leaderActor, token: tok("user", [0, 0], -1), getFlag: (_m, k) => (k === "agentControlled" ? true : undefined) };
  const troop = { id: "troop", name: "Dancing Night Parade", isDefeated: false, actor: paradeActor, token: tok("troop", [2, 0], -1), getFlag: (_m, k) => (k === "agentControlled" ? true : undefined) };
  troop.tokens = [troop.token];
  const foeCs = Object.entries(foes).map(([id, sq]) => ({ id, name: id, isDefeated: false, actor: actorOf(id, { type: "character", traits: ["humanoid"] }), token: tok(id, sq, 1) }));
  const turnState = { combatantId: "user", round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null };
  const flags = { agentTurnState: turnState, ...(spent ? { reactionUsed: { troop: 2 } } : {}) };
  const combat = {
    id: "cb", round: 2, turn: 0, scene, combatants: [leader, troop, ...foeCs], getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flagWrites.push(k); flags[k] = v; }),
  };
  combat.turns = combat.combatants;
  return { combat, leader, troop, seiya, flags, turnState, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const offered = (w) => computeNpcSelfEntries(w.combat, w.leader, 3);
const grantOf = (list) => list.find((e) => e.family === "allyReactionGrant");

describe("the real turn builder offers Dance, Puppets, Dance! (#3735)", () => {
  it("is offered while a foe is within 20 feet of the troop and outside its own 10-foot burst's reach of it (Seiya! Soiya! can run), naming the troop and the ability", async () => {
    const w = world();
    const g = grantOf(await offered(w));
    expect(g).toMatchObject({ name: "Dance, Puppets, Dance!", cost: 2, affectedIds: ["troop"] });
    expect(g.summary).toBe("Dance, Puppets, Dance!: Dancing Night Parade uses Seiya! Soiya! as a reaction");
  });
  it("is not offered with no foe in reach of Seiya! Soiya!, with the troop's reaction spent, or with fewer than two actions", async () => {
    expect(grantOf(await offered(world({ foes: { far: [30, 0] } })))).toBeUndefined();
    expect(grantOf(await offered(world({ spent: true })))).toBeUndefined();
    expect(grantOf(await computeNpcSelfEntries(world().combat, world().leader, 1))).toBeUndefined();
  });
  it("Wasshoi! Wasshoi! has no runnable row (#3840): with only a foe adjacent and Seiya! Soiya! not runnable the command is not offered", async () => {
    const w = world({ foes: { adj: [5, 0] } });
    w.seiya.system.description.value = w.seiya.system.description.value.replace("dc:41", "dc:40"); // a changed text disables Seiya!
    expect(grantOf(await offered(w))).toBeUndefined();
  });
});

describe("the real executor runs the troop's ability as a reaction (#3735)", () => {
  const run = async (w) => {
    const g = grantOf(await offered(w));
    return executeNpcSelfCandidate(w.combat, w.leader, { type: "npcSelf", family: g.family, itemId: g.itemId, affectedIds: g.affectedIds });
  };
  it("Seiya! Soiya! resolves through the troop's own executor: its save and damage, and the troop's reaction is the only thing spent", async () => {
    const w = world({ foes: { foe: [5, 0], foe2: [6, 0] } });
    degrees = { foe: 1, foe2: 0 };
    const r = await run(w);
    expect(r).toMatchObject({ performed: true });
    expect(r.text).toMatch(/^Dancing Night Parade uses Seiya! Soiya! as a reaction: /);
    expect(w.who("foe").actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(hits.length).toBeGreaterThan(0);
    expect(w.seiya.toMessage).toHaveBeenCalledTimes(1);
    expect(w.flags.reactionUsed).toEqual({ troop: 2 });
    expect([...new Set(flagWrites)]).toEqual(["reactionUsed"]); // never the troop's (or anyone's) agentTurnState
    expect(w.flags.agentTurnState).toBe(w.turnState);
    expect(w.turnState).toMatchObject({ actionsRemaining: 3, mapIncrement: 0 });
  });
  it("a second command the same round is not offered (the troop's reaction is spent)", async () => {
    const w = world();
    await run(w);
    expect(grantOf(await offered(w))).toBeUndefined();
  });
});
