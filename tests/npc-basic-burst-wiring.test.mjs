// tests/npc-basic-burst-wiring.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { validateBasicBurstTable, setBasicBurstTable } from '../scripts/npc-basic-burst.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #3481: Sacred Salvo through the real vocabulary builder, dispatcher, executor and applyBasicSaveDamage, from the REAL pf2e 8.7.2 Orc Skullcrushers
// (read from the pack) and the shipped table. The fake scene's burst templates are real circles; saves roll through the real save path.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const PACK = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-npc-core/ancestry-npcs/orc/orc-skullcrushers.json`, 'utf8'));
const TABLE = validateBasicBurstTable(load('data/npc-basic-burst-saves.json')).entries;
const THRESHOLDS = [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }]; // pf2e's derived system.attributes.hp.thresholds

let degrees; // target id -> PF2e degreeOfSuccess (0 critical failure .. 3 critical success)
let hits; // [{ id, formula, mult, rollOptions, outcome }] one per applyDamage call
beforeEach(() => {
  installGlobals();
  setBasicBurstTable(TABLE);
  degrees = {};
  hits = [];
  class DamageRoll {
    constructor(formula, mult = 1) { this.formula = formula; this.mult = mult; this.options = {}; }
    async evaluate() { this.instances = [...String(this.formula).matchAll(/\(([^)]*)\)\[(\w+)\]/g)].map((m) => ({ type: m[2], total: 12, formula: m[1] })); this.total = 12 * (this.instances.length || 1); return this; }
    async toMessage() {}
    async alter(mult) { return new DamageRoll(this.formula, this.mult * mult); }
  }
  globalThis.CONFIG.Dice.rolls = [DamageRoll];
});
afterEach(() => setBasicBurstTable(null));

const NAMES = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const CELL = 100;
function sceneWith(templates = new Map()) {
  const scene = {
    id: 's1', grid: { size: CELL, distance: 5 },
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d, i) => { const id = `t${templates.size + i}`; templates.set(id, d); return { id }; })),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  globalThis.game.scenes = { viewed: { id: 's1' } };
  globalThis.canvas = { templates: { get: (id) => {
    const d = templates.get(id);
    if (!d) return undefined;
    const reach = (d.distance / 5) * CELL; // a circle of `distance` feet
    return { shape: { contains: (dx, dy) => Math.hypot(dx, dy) <= reach } };
  } } };
  return scene;
}
function actorOf(id, { type = 'npc', traits = [], hp = 100, max = 100 } = {}) {
  const store = new Map();
  return {
    id, uuid: `Actor.${id}`, type, flags: {}, items: [], itemTypes: { action: [], effect: [], melee: [] },
    system: { attributes: { hp: { value: hp, max, temp: 0 } }, traits: { value: traits } },
    get conditions() { return [...store.values()]; },
    getCondition: (slug) => store.get(slug) ?? null,
    applyDamage: vi.fn(async ({ damage, rollOptions, outcome }) => { hits.push({ id, formula: damage.formula, mult: damage.mult, rollOptions, outcome }); }),
    update: vi.fn(async () => {}), getRollData: () => ({}), createEmbeddedDocuments: vi.fn(async () => []),
    saves: { reflex: { dc: { value: 20 }, roll: vi.fn(async () => {
      const outcome = NAMES[degrees[id] ?? 1];
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } });
      return { total: 20, dice: [{ total: 10 }], degreeOfSuccess: degrees[id] ?? 1 };
    }) } },
  };
}
const salvo = () => ({ ...structuredClone(PACK.items.find((i) => i.name === 'Sacred Salvo')), uuid: 'Actor.troop.Item.salvo', slug: null, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }) });

/** The Orc Skullcrushers troop at (0, 0) (ONE combatant with three segment tokens); `foes`/`allies`: id -> [cell x, cell y]; `undead`: foe ids. */
function world({ foes = {}, allies = {}, undead = [], hp = 120, item = salvo() } = {}) {
  const scene = sceneWith();
  const actor = actorOf('troop', { traits: PACK.system.traits.value, hp, max: 120 });
  actor.system.attributes.hp.thresholds = THRESHOLDS;
  item.id = item.id ?? 'salvo';
  actor.items = [item];
  actor.itemTypes.action = [item];
  const tok = (id, [x, y], disposition) => ({ id: `tok-${id}`, x: x * CELL, y: y * CELL, width: 1, height: 1, disposition, uuid: `Scene.s1.Token.${id}`, setFlag: vi.fn(async () => {}), getFlag: () => undefined });
  const mk = (id, sq, disposition, type, traits) => ({ id, name: id, isDefeated: false, actor: actorOf(id, { type, traits }), token: tok(id, sq, disposition) });
  const troop = { id: 'troop', name: 'Orc Skullcrushers', isDefeated: false, actor, token: tok('troop', [0, 0], -1) };
  troop.tokens = [troop.token, tok('seg2', [0, 1], -1), tok('seg3', [1, 0], -1)];
  const foeCs = Object.entries(foes).map(([id, sq]) => mk(id, sq, 1, 'character', undead.includes(id) ? ['undead'] : ['humanoid']));
  const friends = Object.entries(allies).map(([id, sq]) => mk(id, sq, -1, 'npc', ['humanoid']));
  const flags = { agentTurnState: { combatantId: 'troop', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { id: 'cb', round: 2, turn: 0, scene, combatants: [troop, ...foeCs, ...friends], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  return { combat, troop, actor, item, who: (id) => combat.combatants.find((c) => c.id === id) };
}
const offered = (w, remaining = 3) => computeNpcSelfEntries(w.combat, w.troop, remaining);
const run = async (w, entry) => executeNpcSelfCandidate(w.combat, w.troop, { type: 'npcSelf', family: entry.family, itemId: entry.itemId, targetId: entry.targetId });

describe('Sacred Salvo is offered by the real vocabulary builder (#3481)', () => {
  it('is the real pack item, hash-pinned to the shipped row', () => {
    expect(PACK.type).toBe('npc');
    expect(PACK.system.traits.value).toContain('troop');
    expect(TABLE.find((r) => r.name === 'Sacred Salvo').rangeFeet).toBe(50);
  });
  it('is offered once, at the centre catching the most foes, with the troop as the caster', async () => {
    const w = world({ foes: { e1: [5, 0], e2: [6, 0], e3: [5, 6] } });
    const out = await offered(w);
    expect(out).toEqual([expect.objectContaining({ family: 'basicBurst', name: 'Sacred Salvo', cost: 2, itemId: 'salvo' })]);
    expect(out[0].affectedIds.sort()).toEqual(['e1', 'e2']);
    expect(out[0].summary).toMatch(/10-foot burst within 50 feet, reflex DC 22 basic/);
  });
  it('the burst is 5 feet below 40 HP (2 segments), 10 feet above', async () => {
    const full = await offered(world({ foes: { e1: [5, 0], e2: [6, 0] } }));
    expect(full[0].affectedIds.sort()).toEqual(['e1', 'e2']);
    const hurt = await offered(world({ foes: { e1: [5, 0], e2: [6, 0] }, hp: 30 })); // 5 feet: one square, e1 and e2 are adjacent so they share a 1-square-radius burst
    expect(hurt[0].summary).toMatch(/5-foot burst/);
    const apart = await offered(world({ foes: { e1: [5, 0], e2: [7, 0] }, hp: 30 })); // two squares apart: a 5-foot burst cannot catch both
    expect(apart[0].affectedIds).toHaveLength(1);
    const apart10 = await offered(world({ foes: { e1: [5, 0], e2: [7, 0] } }));
    expect(apart10[0].affectedIds.sort()).toEqual(['e1', 'e2']);
  });
  it('is not offered with nobody within 50 feet, with too few actions, or when its text has changed', async () => {
    expect(await offered(world({ foes: { far: [12, 0] } }))).toEqual([]);
    expect(await offered(world({ foes: { e1: [5, 0] } }), 1)).toEqual([]);
    const item = salvo();
    item.system.description.value = item.system.description.value.replace('dc:22', 'dc:21');
    expect(await offered(world({ foes: { e1: [5, 0] }, item }))).toEqual([]);
  });
  it('is not offered when the only centre would catch an ally', async () => {
    expect(await offered(world({ foes: { e1: [5, 0] }, allies: { friend: [6, 0] } }))).toEqual([]);
  });
});

describe('Sacred Salvo resolves through the real executor and applyBasicSaveDamage (#3481)', () => {
  it('each line is scaled by the target\'s own save: critical success none, success half, failure full, critical failure double', async () => {
    const w = world({ foes: { e1: [5, 0], e2: [6, 0], e3: [5, 1], e4: [6, 1] } });
    degrees = { e1: 3, e2: 2, e3: 1, e4: 0 };
    const [entry] = await offered(w);
    const result = await run(w, entry);
    expect(result).toMatchObject({ performed: true });
    for (const id of ['e1', 'e2', 'e3', 'e4']) expect(w.who(id).actor.saves.reflex.roll, id).toHaveBeenCalledTimes(1);
    expect(hits.map((h) => [h.id, h.formula, h.mult])).toEqual([['e2', '(12)[bludgeoning]', 0.5], ['e3', '(12)[bludgeoning]', 1], ['e4', '(12)[bludgeoning]', 2]]); // #3651: a living creature takes a roll of the bludgeoning's evaluated total);
    expect(result.damagedIds.sort()).toEqual(['e2', 'e3', 'e4']);
    expect(w.item.toMessage).toHaveBeenCalledTimes(1);
  });
  it('an undead target takes 3d6 bludgeoning plus 1d6 vitality, a living target only the 3d6, each halved or doubled by its save', async () => {
    const w = world({ foes: { living: [5, 0], dead: [6, 0], dead2: [5, 1] }, undead: ['dead', 'dead2'] });
    degrees = { living: 2, dead: 2, dead2: 0 };
    const [entry] = await offered(w);
    await run(w, entry);
    expect(hits.map((h) => [h.id, h.formula, h.mult])).toEqual([
      ['living', '(12)[bludgeoning]', 0.5],
      ['dead', '(3d6)[bludgeoning],(1d6)[vitality]', 0.5], // #3651: one application of both lines
      ['dead2', '(3d6)[bludgeoning],(1d6)[vitality]', 2],
    ]);
  });
  it('the area-damage option reaches applyDamage as a Set on every line (a swarm with an area-damage weakness takes it)', async () => {
    const w = world({ foes: { dead: [5, 0] }, undead: ['dead'] });
    const [entry] = await offered(w);
    await run(w, entry);
    expect(hits).toHaveLength(1); // one application, both lines (#3651)
    for (const h of hits) {
      expect(h.rollOptions).toBeInstanceOf(Set);
      expect([...h.rollOptions]).toEqual(['area-damage']);
    }
  });
  it('the save is Reflex DC 22 from the troop (one creature): the caster of every save is the troop combatant, not a segment', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    await run(w, entry);
    const [options] = w.who('e1').actor.saves.reflex.roll.mock.calls[0];
    expect(JSON.stringify(options)).toContain('22');
  });
  it('an ally who walked into the burst after the offer is rolled too', async () => {
    const w = world({ foes: { e1: [5, 0] }, allies: { friend: [5, 8] } });
    const [entry] = await offered(w);
    expect(entry.affectedIds).toEqual(['e1']);
    w.who('friend').token.x = 6 * CELL; w.who('friend').token.y = 0;
    degrees = { friend: 1 };
    const result = await run(w, entry);
    expect(result.performed).toBe(true);
    expect(hits.map((h) => h.id).sort()).toEqual(['e1', 'friend']);
  });
  it('a creature the damage takes to 0 HP is defeated', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const foe = w.who('e1');
    foe.actor.type = 'npc'; // an NPC at 0 HP is defeated (a character would be dying)
    foe.toggleDefeated = vi.fn(async () => { foe.isDefeated = true; });
    foe.actor.applyDamage = vi.fn(async () => { foe.actor.system.attributes.hp.value = 0; });
    const [entry] = await offered(w);
    expect((await run(w, entry)).performed).toBe(true);
    expect(foe.toggleDefeated).toHaveBeenCalledTimes(1);
  });
  it('loads the shipped table itself when it is not cached yet (offer and dispatch)', async () => {
    setBasicBurstTable(null);
    const body = JSON.stringify(load('data/npc-basic-burst-saves.json'));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => JSON.parse(body) })));
    try {
      const w = world({ foes: { e1: [5, 0] } });
      const out = await offered(w);
      expect(out).toHaveLength(1);
      setBasicBurstTable(null);
      expect((await run(w, out[0])).performed).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('spends nothing when the centre creature is gone', async () => {
    const w = world({ foes: { e1: [5, 0] } });
    const [entry] = await offered(w);
    w.who('e1').isDefeated = true;
    expect(await run(w, entry)).toMatchObject({ performed: false });
    expect(hits).toEqual([]);
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
});
